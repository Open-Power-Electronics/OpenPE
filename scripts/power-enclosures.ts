import assert from 'node:assert/strict';
import { modelCadBoardBounds, type ModelCAD } from '../lib/model-cad';
import { roundSlotCuts } from '../lib/model-cad-cut-layout';
import {
  machineModelCadSolid,
  type MachiningCut,
  type MachiningPart,
  type MachiningShape,
} from '../lib/model-cad-machining';
import type { PanelLabel } from '../lib/panel-labels';
import type { Project } from '../lib/project';
import {
  bevelStock,
  box,
  caseFinish,
  legend,
  line,
  place,
  ring,
  round,
  roundedStock,
  vec,
  wallWindow,
} from './example-machining';

// All drawing dimensions are mm from the top left of Edge.Cuts, PCB mid-plane.
// The cover lifts off the board posts. Slots provide wiring and driver
// access, not electrical protection or a qualified thermal design.
export function powerEnclosure(
  project: Project,
  stem: string,
  title: string,
  byRef: Map<string, string>,
  stable: (key: string) => string,
): ModelCAD {
  const pcb = project.pcb!,
    bounds = modelCadBoardBounds(pcb);
  const mm = (x: number) => +x.toFixed(6);
  const width = mm(bounds.maxX - bounds.minX),
    depth = mm(bounds.maxY - bounds.minY);
  const cx = width / 2,
    cy = depth / 2,
    half = pcb.thickness / 2;
  const fromRef = (ref: string) => {
    const fp = pcb.footprints.find((f) => f.id === byRef.get(ref))!;
    assert.ok(fp, ref);
    return {
      x: mm(fp.x - bounds.minX),
      y: mm(fp.y - bounds.minY),
      rotation: fp.rotation,
      footprintId: fp.id,
    };
  };
  const at = (ref: string, x: number, y: number, rotation = 0) => {
    const fp = fromRef(ref);
    assert.ok(
      Math.hypot(x - fp.x, y - fp.y) < 1e-5 && rotation === fp.rotation,
      'Review case alignment at ' + ref,
    );
  };
  const converter = stem === 'llc-converter';
  const floor = stem === 'dc-electronic-load' ? -11.5 : stem === 'battery-balancer' ? -5 : -8;
  const ceiling = converter
    ? 43
    : stem === 'dc-electronic-load'
      ? 23
      : stem === 'battery-balancer'
        ? 11
        : stem === 'bldc-inverter'
          ? 14
          : 16;
  const z = ceiling + 1.5;
  const mounts = Array.from({ length: converter ? 5 : 4 }, (_, i) => fromRef('H' + (i + 1)));
  const bores = (height: number) => mounts.map(({ x, y }) => place(round(3.4, 6), x, y, height));
  const parts: MachiningPart[] = [];
  function add(
    name: string,
    stock: MachiningCut,
    cuts: MachiningCut[],
    color: string,
    material: MachiningPart['material'] = 'plastic',
    footprintId?: string,
  ) {
    parts.push({
      id: stable('case:' + name),
      name,
      material,
      color,
      opacity: material === 'pmma' ? caseFinish.coverOpacity : 1,
      origin: vec(bounds.minX, bounds.minY, 0),
      rotation: stock.rotation,
      stock: { shape: stock.shape, center: stock.center },
      cuts,
      ...(footprintId && { footprintId }),
    });
  }
  const baseBores = bores(floor - 1.5);
  const cuts = bores(z);
  const slot = (x: number, y: number, w: number, d: number) =>
    cuts.push(place(box(w, d, 6), x, y, z));
  const hole = (x: number, y: number, d: number) => cuts.push(place(round(d, 6), x, y, z));
  const vent = (x: number, y: number, length: number, w: number, angle: number) =>
    cuts.push(...roundSlotCuts(vec(x, y, z), length, w, 6, angle));
  const cover = (stock: MachiningShape, color: string) =>
    add('Clear service cover', place(stock, cx, cy, z), cuts, color, 'pmma');
  let spacerColor = caseFinish.trim;
  let postColor = caseFinish.silver;
  switch (stem) {
    case 'llc-converter': {
      assert.deepEqual([width, depth, pcb.thickness], [85.6, 54, 1.599999]);
      at('J1', 18.005, 4.39575);
      at('J2', 60.01, 12.34, 180);
      at('J3', 68.588427, 11.21868, 180);
      at('J4', 76.8, 49.525);
      at('J5', 80.696574, 42.216573, 90);
      at('J6', 20.4, 1.95, 90);
      at('J7', 12.335, 1.95, 90);
      at('J8', 68.585, 16.11, 90);
      // J1 numbers from right to left. The two rear DNP headers are
      // alternate lands under J1 and do not receive a live opening.
      slot(15, 3.72, 15, 8.6);
      for (const name of ['RV1', 'RV2']) {
        const { x, y } = fromRef(name);
        hole(x, y, 3.8);
      }
      // J2 is isolated from the combined switch and sensor aperture.
      slot(59.36, 11.045, 4.25, 7.3);
      slot(67.65, 13.25, 11.35, 10.9);
      // J5 pin 1 is downstream of F3. J4 taps 24V_TP ahead of F3.
      slot(80.7, 38.57, 10.2, 17.8);
      slot(76.8, 50.63, 4.75, 7.25);
      // Short lower pan and cap surround a tall perforated sleeve. The
      // inspection opening looks across the 39.7 mm transformer envelope.
      const copper = '#CD7041';
      const shell = (height: number) => roundedStock(99.6, 68, height, 5);
      const hollow = (mid: number, height: number) =>
        place(roundedStock(91.6, 60, height, 2), cx, cy, mid);
      add(
        'Insulating tray',
        place(shell(15), cx, cy, -3.5),
        [hollow(-1, 14), ...baseBores],
        copper,
      );
      for (const [i, length] of [14, 21, 28, 28, 21, 14].entries())
        vent(21 + 6 * i, 33, length, 2.8, 90);
      cover(shell(3), '#EDE4D9');
      const openings = [hollow(21, 36), place(wallWindow('XZ', 52, 25, 12, 5), cx, 59, 21)];
      for (const x of [6.8, 78.8]) openings.push(place(wallWindow('XZ', 6, 25, 8, 2.5), x, 59, 21));
      for (const { x, y } of line(7.8, -5, 8, 10, 0))
        openings.push(place(wallWindow('XZ', 6, 25, 8, 2.5), x, y, 21));
      for (const x of [-5, 90.6])
        for (const { y } of line(x, 9, 5, 0, 9))
          openings.push(place(wallWindow('YZ', 5.5, 25, 8, 2.5), x, y, 21));
      add('Windowed tower sleeve', place(shell(34), cx, cy, 21), openings, '#485265');
      add('Upper collar', place(shell(5), cx, cy, 40.5), [hollow(40.5, 7)], copper);
      postColor = '#E5B98A';
      break;
    }
    case 'usb-c-buck-boost': {
      assert.deepEqual([width, depth, pcb.thickness], [100, 80, 1.6]);
      at('J1', 3.1, 38, -90);
      at('J2', 94.75, 36.96, -90);
      at('J3', 67, 2.35);
      at('SW1', 47.5, 4.5);
      at('SW2', 3, 24.5, 90);
      at('SW3', 75.75, 12);
      at('U4', 20, 6.75);
      // A recessed waist separates the two shells below the USB opening.
      const shell = (height: number) => roundedStock(116, 96, height, 13);
      const hollow = (mid: number, height: number) =>
        place(roundedStock(108, 88, height, 9), cx, cy, mid);
      const teal = '#167F85';
      add('Insulating tray', place(shell(5.5), cx, cy, -8.25), [hollow(-6, 4), ...baseBores], teal);
      // J2 faces inwards. Open the cover over the wire entry as well as both screws.
      slot(92, 39.5, 18, 14);
      slot(67, 6.16, 6.5, 13.4);
      hole(47.5, 4.5, 5);
      hole(3, 24.5, 5);
      // The EC11 shaft is 7.5 mm right and 2.5 mm down from the pad datum.
      const shaft = { x: 83.25, y: 14.5 };
      hole(shaft.x, shaft.y, 8);
      for (const { x, y } of line(30, 60, 6, 8, 0)) vent(x, y, 20, 2.6, -55);
      cover(shell(3), '#BBEAE4');
      add(
        'Recessed waist',
        place(roundedStock(114, 94, 2.5, 12), cx, cy, -4.25),
        [hollow(-4.25, 5)],
        '#66D2C0',
      );
      add(
        'USB shell',
        place(shell(19), cx, cy, 6.5),
        [
          hollow(6.5, 21),
          place(wallWindow('YZ', 15, 8, 10, 2.2), -6, 38, 2.5),
          // The WROOM antenna projects 6 mm beyond Edge.Cuts at the rear.
          place(wallWindow('XZ', 23, 9, 10, 2.5), 20, -6, 3),
        ],
        '#C4E4DF',
      );
      // The sleeve starts above the encoder bush. Neither it nor the dial
      // replaces the fitted STEP instance or the cover's shaft clearance.
      const dial = (d: number, h: number, mid: number) => place(round(d, h), shaft.x, shaft.y, mid);
      add('Encoder sleeve', dial(7.5, 5, 17), [dial(6.25, 7, 17)], teal);
      const flutes = ring(shaft.x, shaft.y, 8.2, 16).map(({ x, y }) =>
        place(round(1.7, 10), x, y, 23.5),
      );
      add(
        'Fluted encoder dial',
        dial(16, 8, 23.5),
        [dial(6.25, 3.5, 19.5), ...flutes, place(box(1.1, 4, 1.5), shaft.x, shaft.y - 4.5, 27.5)],
        teal,
      );
      spacerColor = teal;
      postColor = '#5AAEA8';
      break;
    }
    case 'bldc-inverter': {
      assert.deepEqual([width, depth, pcb.thickness], [84, 66, 1.6]);
      at('J1', 38.25, 61.95, 180);
      at('J2', 14, 4.6);
      at('J3', 79.95, 28.25, -90);
      at('J4', 3.6, 27, -90);
      at('J5', 3.6, 37.5, -90);
      at('SW1', 2.6, 47, -90);
      // The two CAN receptacles share one side aperture. The slide switch
      // has independent access below it. Both terminal blocks face inwards.
      const tray = [
        place(bevelStock(90, 72, 24, 4), cx, cy, 4),
        ...baseBores,
        place(box(8, 20, 8), -5, 32.25, 3),
        place(box(8, 10, 5), -5, 47.8, 1.5),
      ];
      // Shallow horizontal reliefs leave a continuous wall on the motor side.
      for (const z of [-5, 0, 5, 10]) tray.push(place(box(3, 46, 2), 90.75, cy, z));
      add('Insulating tray', place(bevelStock(98, 80, 25, 9), cx, cy, 1.5), tray, '#343C48');
      slot(35.75, 58, 14, 16);
      slot(14, 4.6, 8, 9);
      slot(76.5, 33.25, 16, 19);
      for (const { y } of line(30, 20, 3, 0, 9)) {
        vent(30, y, 20, 3, 26);
        vent(51, y, 20, 3, -26);
      }
      cover(bevelStock(98, 80, 3, 9), '#D3DFED');
      // Each rib bank is one machined rail. A 3 mm web remains at the case.
      const orange = '#E56830';
      for (const sign of [-1, 1]) {
        const y = cy + sign * 45;
        const grooves = line(12, y + sign * 2.5, 11, 6, 0).map(({ x, y }) =>
          place(box(3.5, 9, 24), x, y, 1.5),
        );
        add(
          sign < 0 ? 'Rear fin rail' : 'Front fin rail',
          place(box(72, 10, 20), cx, y, 1.5),
          grooves,
          orange,
          'aluminium',
        );
      }
      postColor = orange;
      break;
    }
    case 'battery-balancer': {
      assert.deepEqual([width, depth, pcb.thickness], [99, 61, 1.708]);
      at('J401', 6.3, 31, 90);
      at('J201', 56.6, 4.3);
      at('J501', 94.7, 23.15, -90);
      at('J502', 94.69, 38.62, -90);
      // The loom enters from either end. Projecting lugs on the lower plate
      // take two transverse straps, outside both the rails and the board.
      const base = [...baseBores];
      for (const y of [-8.5, 69.5]) {
        for (const x of [20, 79]) base.push(...roundSlotCuts(vec(x, y, floor - 1.5), 17, 4, 6));
        for (const [x, w] of [
          [0, 15],
          [cx, 34],
          [99, 15],
        ])
          base.push(place(roundedStock(w, 12, 6, 2), x, y < 0 ? -11 : 72, floor - 1.5));
      }
      add(
        'Insulating tray',
        place(bevelStock(109, 87, 3, 9), cx, cy, floor - 1.5),
        base,
        '#246552',
      );
      cuts.push(place(roundedStock(18, 34, 6, 3), 2.3, 31, z));
      slot(56.6, 4.3, 30, 9);
      cuts.push(place(roundedStock(18, 33, 6, 3), 98.7, 30.885, z));
      // Flat-top hexagons in a staggered 3-4-5-4-3 field above the cell bank.
      for (const [row, count] of [3, 4, 5, 4, 3].entries())
        for (const { x, y } of line(30 - (count - 1) * 3.5, 18.5 + row * 6, count, 7, 0))
          cuts.push(place({ kind: 'hexagon', acrossFlatsMm: 4.8, heightMm: 6 }, x, y, z));
      cover(bevelStock(109, 71, 3, 6), '#CAF0D5');
      for (const y of [-3, 64]) {
        add(
          y < 0 ? 'Rear bridge' : 'Front bridge',
          place(roundedStock(95, 4, 16, 1.5), cx, y, 3),
          line(19.5, y, 3, 30, 0).map(({ x, y }) =>
            place(wallWindow('XZ', 25, 10, 8, 2.7), x, y, 3),
          ),
          '#92B749',
        );
      }
      spacerColor = '#246552';
      postColor = '#92B749';
      break;
    }
    case 'dc-electronic-load': {
      const labels: PanelLabel[] = [];
      const mark = (text: string, x: number, y: number, height = 1.5) =>
        labels.push(legend(text, mm(x - cx), mm(y - cy), height));
      assert.deepEqual([width, depth, pcb.thickness], [49.0728, 51.1048, 1.6]);
      at('J2', 11.8364, 43.7642);
      at('J1', 22.0218, 43.7642);
      at('J3', 32.1564, 43.7642);
      at('R4', 4.2164, 34.6964, -90);
      at('R14', 44.8564, 34.6964, -90);
      const tray = [
        place(
          roundedStock(width + 6, depth + 6, ceiling - floor + 2, 2),
          cx,
          cy,
          (ceiling + floor + 2) / 2,
        ),
        ...baseBores,
        place(box(34, 8, 11), cx, depth + 4.5, 5.5),
      ];
      for (const x of [width * 0.28, width * 0.72])
        tray.push(place(box(width * 0.24, 7, 2.5), x, -4.5, floor + 3.5));
      add(
        'Insulating tray',
        place(
          roundedStock(width + 12, depth + 12, ceiling - floor + 3, 5),
          cx,
          cy,
          (ceiling + floor - 3) / 2,
        ),
        tray,
        caseFinish.dark,
      );
      slot(cx, 43.7642, 32, 7.2);
      for (const [ref, name] of [
        ['J2', 'CH1'],
        ['J1', 'AUX'],
        ['J3', 'CH2'],
      ]) {
        const { x } = fromRef(ref);
        mark(ref + ' ' + name, x + 2.54, 37.4, 1.16);
        mark('+', x, 50.2, 1.4);
        mark('-', x + 5.08, 50.2, 1.4);
      }
      for (const [ref, name] of [
        ['R4', 'I1'],
        ['R14', 'I2'],
      ]) {
        const { x, y } = fromRef(ref);
        slot(x, y - 2.54, 5.8, 11.2);
        mark(name, x, 23.5);
      }
      mark(title.toUpperCase(), cx, -0.5, 1.55);
      for (const x of [14.4, 34.7]) for (const y of [7, 12, 17]) vent(x, y, 12.4, 2.4, 0);
      cover(roundedStock(width + 12, depth + 12, 3, 5), caseFinish.cover);
      parts[1].labels = labels;
      break;
    }
    default:
      throw new Error('No enclosure drawing for ' + stem);
  }
  for (const [i, { x, y, footprintId }] of mounts.entries()) {
    const name = 'H' + (i + 1) + ' ';
    const spacer = (label: string, base: number, end: number, color: string) => {
      const h = end - base,
        mid = (base + end) / 2;
      add(
        name + label,
        place(
          { kind: 'hexagon', acrossFlatsMm: converter && i === 2 ? 4.7 : 5.5, heightMm: h },
          x,
          y,
          mid,
        ),
        [place(round(3.4, h + 2), x, y, mid)],
        color,
        'plastic',
        footprintId,
      );
    };
    spacer('board spacer', floor, -half, spacerColor);
    spacer('cover post', half, ceiling, postColor);
    add(
      name + 'through bolt',
      place(round(2.95, ceiling - floor + 6), x, y, (ceiling + floor) / 2),
      [],
      caseFinish.silver,
      'aluminium',
      footprintId,
    );
    add(
      name + 'socket head',
      place(round(5.8, 1.8), x, y, ceiling + 3.9),
      [place({ kind: 'hexagon', acrossFlatsMm: 2.5, heightMm: 2 }, x, y, ceiling + 4.8)],
      caseFinish.silver,
      'aluminium',
      footprintId,
    );
    add(
      name + 'foot',
      place(round(8, 3), x, y, floor - 4.5),
      [place(round(5.8, 2.4), x, y, floor - 5.2)],
      caseFinish.rubber,
      'plastic',
      footprintId,
    );
  }
  return { version: 1, objects: parts.map(machineModelCadSolid) };
}
