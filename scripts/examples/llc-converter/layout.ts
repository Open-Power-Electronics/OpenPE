import assert from 'node:assert/strict';
import { child, children, copySExpr, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { field, ref, uuid } from '../shared/kicad';

type XY = [number, number];
const stable = (key: string) => nativeIdentity('llc-converter:' + key);
const set = (p: SExpr, [x, y]: XY) => p.splice(1, 2, String(x), String(y));
const at = (p: SExpr): XY => [num(p), num(p, 2)];
const layer = (n: SExpr) => val(child(n, 'layer'));
type Lookup = (reference: string) => SExpr;

// This is a fixed edit list for the v9-4 board. Endpoints shared by adjacent
// traces and vias move together. No automatic placement or routing is involved.
function separateTracks(board: SExpr, fp: Lookup) {
  const moves = new Map<string, XY>();
  const move = (x: number, y: number, X: number, Y: number) => moves.set([x, y].join(), [X, Y]);
  const place = (name: string, x: number, y: number) => set(child(fp(name), 'at')!, [x, y]);

  // Make space for Q4's 1.2 mm pad clearance and the D11 via at R47.
  place('Q4', 135.21, 82.555);
  place('R6', 129.88, 76.865);
  place('R48', 133.455, 85.444075);
  place('R45', 136.46, 85.985);
  place('R47', 134.99593, 85.983797);
  move(135.71, 77.725, 135.21, 77.475);
  move(134.85, 76.865, 134.6, 76.865);
  move(134.87, 76.885, 134.62, 76.885);
  move(133.71, 80.285, 133.21, 80.285);
  move(135.065, 83.11, 135.21, 82.555);
  move(136.505026, 84.241072, 137.68, 84.241072);
  move(135.327301, 85.418797, 135.821072, 86.1);
  move(134.648797, 85.418797, 134.56, 86.1);
  move(133.9, 84.67, 133.13, 84.67);
  move(134.99593, 84.618797, 134.99593, 85.158797);
  move(135.002133, 84.625, 135.002133, 85.165);
  move(136.5, 84.625, 136.5, 85.165);
  move(136.5275, 84.625, 136.5275, 85.165);
  move(138.34, 82.8125, 138.34, 83.3525);
  move(129.911203, 84.618797, 129.371203, 85.158797);
  move(132.735925, 85.47, 132.655925, 85.47);
  move(133.535, 86.269075, 133.455, 86.269075);
  move(134.335278, 85.468797, 133.715278, 86.008797);
  move(135.693797, 85.468797, 135.693797, 86.008797);
  move(136.5, 86.275, 136.5, 86.815);
  move(134.195652, 87.069075, 134.735652, 87.069075);
  move(134.99593, 86.268797, 134.99593, 86.808797);

  // Carry the timing network below C4. The inner 12 V trace follows the
  // space between U1 and C4 with a short 0.8 mm section between 1 mm runs.
  place('R44', 142.125, 88.055);
  move(142.8035, 85.877, 142.125, 87.23);
  move(142.5755, 86.105, 141.935, 87.04);
  move(138.045, 86.105, 137.11, 87.04);
  move(142.8035, 87.527, 142.125, 88.88);
  move(138.84, 85.35, 138.345, 85.35);
  move(138.84, 83.491295, 138.345, 83.265);
  move(136.385, 87.805, 135.89, 87.805);
  move(141.94, 80.391295, 141.94, 80.51);

  // Clear the slot at T1.3 and the traces alongside U6.8.
  move(153.09, 121, 153.09, 121.02);
  move(164.198875, 80.934262, 164.224875, 80.934262);
  move(164.198875, 82.851125, 164.224875, 82.825125);
  move(164.129613, 80.865, 164.155613, 80.865);
  const segments = children(board, 'segment');
  const unmatched = new Set(moves.keys());
  for (const item of [...children(board, 'via'), ...segments]) {
    for (const key of item[0] === 'via' ? ['at'] : ['start', 'end']) {
      const point = child(item, key)!;
      const name = at(point).join();
      const position = moves.get(name);
      if (position) {
        set(point, position);
        unmatched.delete(name);
      }
    }
  }
  assert.equal(unmatched.size, 0);
  const bend = (net: string, start: XY, points: XY[]) => {
    const candidates = segments.filter(
      (n) => val(child(n, 'net')) === net && at(child(n, 'start')!).join() === start.join(),
    );
    assert.equal(candidates.length, 1, net);
    const [trace] = candidates;
    for (const [i, point] of points.entries()) {
      const leg = copySExpr(trace);
      child(leg, 'uuid')![1] = quote(stable('track:' + net + ':' + i));
      set(child(leg, 'end')!, point);
      set(child(trace, 'start')!, point);
      if (net === '+12V_IN' && i === 1) child(leg, 'width')![1] = '0.8';
      board.push(leg);
    }
  };
  bend('Net-(Q4-G)', [133.64762, 83.11], [[134.655, 83.11]]);
  bend(
    '+12V_IN',
    [138.345, 83.265],
    [
      [139.27, 82.34],
      [140.95, 81.5],
    ],
  );
  bend(
    '/Opc+',
    [142.125, 88.88],
    [
      [143.19, 87.815],
      [143.19, 87.1405],
    ],
  );
}

// Preserve the 1 mm native fillets. At these three corners the release
// relies on a pad's smaller local clearance. Keep the larger pour spacing
// too, without relaxing a pad, a net class or any of the board minima.
function spacePours(board: SExpr) {
  function outline(id: string, net: string) {
    const zone = children(board, 'zone').find((n) => uuid(n) === id)!;
    assert.equal(val(child(zone, 'net')), net);
    return child(child(zone, 'polygon')!, 'pts')!;
  }
  const hv = outline('a9b23fa0-dc54-408a-89b6-e033feb83e0f', '+HV');
  assert.deepEqual(at(child(hv, 'xy')!), [107.34, 110.005]);
  assert.deepEqual(at(hv.at(-1) as SExpr), [100.29, 110.005]);
  // Step the +HV boundary beneath R72.2.
  hv.splice(
    -1,
    1,
    ['xy', '100.29', '110.75'],
    ['xy', '102.6', '110.75'],
    ['xy', '103.345', '110.005'],
  );
  const net = '/Synchronous Rectification/5';
  const low = outline('7027a932-8bf3-4970-a2d2-fe71bba44516', net);
  for (const p of children(low, 'xy')) if (num(p) === 173.2) p[1] = '173.1'; // NT1
  const high = outline('c0794dc9-2cbc-4084-93b3-c9531274f721', net);
  for (const p of children(high, 'xy')) {
    if (num(p) === 174.035) p[1] = '173.76'; // F2.2
    if (num(p, 2) === 91.235) p[2] = '91.5';
  }
}

// Vishay VY1332M59Y5UQ63V0, VY1 data sheet, 15 x 5 mm maximum.
// Keep the 10 mm lead pitch and open space between R9 and U2.
function fitSafetyCapacitor(board: SExpr, fp: Lookup) {
  const disc = fp('C4');
  assert.ok(val(disc).endsWith('C_Disc_D12.5mm_W5.0mm_P10.00mm'));
  disc[1] = quote('OpenPE_LLC:C_Disc_D15.0mm_W5.0mm_P10.00mm');
  child(disc, 'descr')![1] = quote('Vishay VY1, 15 x 5 mm disc, 10 mm lead spacing');
  child(disc, 'tags')![1] = quote('VY1 disc P10mm');
  for (const line of children(disc, 'fp_line')) {
    for (const end of ['start', 'end']) {
      const point = child(line, end)!;
      const [x, y] = at(point);
      set(point, [+(x + (x < 5 ? -1.25 : 1.25)).toFixed(3), y]);
    }
  }
  set(child(disc, 'at')!, [141.341, 84.275]);
  set(child(fp('R9'), 'at')!, [137.85, 83.416072]);
  set(child(fp('U2'), 'at')!, [156.023, 83.240949]);
  set(child(fp('R12'), 'at')!, [159.435, 82.219444]);
  set(child(fp('J2'), 'at')!, [160, 87.345]);
  const changes = new Map<string, XY>([
    ['138.525279,82.591072', [137.85, 82.591072]],
    ['138.525279,80.919721', [137.85, 81.595]],
    ['138.525279,84.241072', [137.85, 84.241072]],
    ['156.135926,83.240949', [156.9605, 83.240949]],
    ['155.655,82.760023', [157.38, 82.821449]],
    ['155.655,81', [157.38, 81.4]],
  ]);
  changes.set('157.536852,84.566853', [157.596852, 84.566853]);
  changes.set('159.884261,82.219444', [159.944261, 82.219444]);
  changes.set('151.424899,86.145', [151.486899, 86.145]);
  changes.set('159.422233,83.53', [159.482233, 83.53]);
  changes.set('157.385,85.567233', [157.385, 85.627233]);
  const pending = new Set(changes.keys());
  for (const seg of children(board, 'segment')) {
    if (
      layer(seg) === 'F.Cu' &&
      at(child(seg, 'end')!).join() === '154.65,79.995' &&
      val(child(seg, 'net')) === '+12V_sw'
    ) {
      const knee = copySExpr(seg);
      child(knee, 'uuid')![1] = quote(stable('track:regulator-input'));
      set(child(knee, 'start')!, [155.975, 79.995]);
      set(child(seg, 'end')!, [155.975, 79.995]);
      board.push(knee);
    }
    if (layer(seg) === 'B.Cu' && at(child(seg, 'start')!).join() === '153.641473,83.928426') {
      const knee = copySExpr(seg);
      child(knee, 'uuid')![1] = quote(stable('track:regulator-bend'));
      set(child(knee, 'end')!, [153.641473, 83.990426]);
      set(child(seg, 'start')!, [153.641473, 83.990426]);
      board.push(knee);
    }
    for (const end of ['start', 'end']) {
      const p = child(seg, end)!;
      const key = at(p).join(),
        target = changes.get(key);
      if (target) {
        set(p, target);
        pending.delete(key);
      }
    }
  }
  assert.equal(pending.size, 0);
  const trace = children(board, 'segment').find(
    (n) =>
      layer(n) === 'F.Cu' &&
      val(child(n, 'net')) === '+9V' &&
      at(child(n, 'start')!).join() === '153.675,83.961953',
  )!;
  const bridge = copySExpr(trace);
  child(bridge, 'uuid')![1] = quote(stable('track:regulator'));
  set(child(bridge, 'start')!, [155.0855, 84.190949]);
  set(child(bridge, 'end')!, [153.675, 84.190949]);
  board.push(bridge);
}

export function prepareLLCBoard(board: SExpr) {
  const footprints = children(board, 'footprint');
  const fp = (name: string) => footprints.find((t) => ref(t) === name)!;
  // The drawing dimensions are already in board coordinates. Keep their
  // anchors and IDs on Dwgs.User, independent of the T1 library package.
  const transformer = fp('T1');
  const dimensions = children(transformer, 'dimension');
  assert.equal(dimensions.length, 12);
  for (const dim of dimensions) {
    transformer.splice(transformer.indexOf(dim), 1);
    board.push(dim);
  }
  for (const name of ['NT1', 'NT2']) {
    const tie = fp(name);
    assert.deepEqual(
      children(tie, 'pad').map((n) => val(n)),
      ['1', '2'],
    );
    tie.push(['net_tie_pad_groups', quote('1,2')]);
  }
  const ground = children(board, 'zone').filter(
    (n) => layer(n) === 'B.Cu' && val(child(n, 'net')) === 'GND',
  );
  assert.equal(ground.length, 1);
  ground[0].push(['priority', '1']);
  separateTracks(board, fp);
  fitSafetyCapacitor(board, fp);
  spacePours(board);
  // Solid connections at one-spoke pads and both via rings that otherwise
  // strand four bores apiece inside isolated thermal reliefs.
  for (const [name, number] of Object.entries({
    R58: 1,
    C8: 1,
    R57: 1,
    D16: 1,
    U14: 4,
    F2: 1,
    NT1: 2,
    R13: 2,
    D8: 2,
    Q10: 1,
    Q8: 1,
    C1: 1,
    U7: 3,
    T1: 1,
    J5: 2,
  })) {
    const pads = children(fp(name), 'pad').filter((n) => val(n) === String(number));
    assert.equal(pads.length, 1);
    const connect = child(pads[0], 'zone_connect');
    if (connect) connect[1] = '2';
    else pads[0].push(['zone_connect', '2']);
  }
  assemblyContours(fp);
  boardLegends(board);
  let logo = 0;
  for (const item of footprints) {
    if (['G***', 'HV_Logo_1', 'QR_Coode_1'].includes(ref(item))) {
      field(item, 'Reference')[2] = quote('LOGO' + ++logo);
      const attributes = child(item, 'attr')!;
      if (!attributes.includes('allow_missing_courtyard'))
        attributes.push('allow_missing_courtyard');
      // Keep the author's artwork on the legend, away from exposed copper.
      for (const path of children(item, 'fp_poly'))
        if (layer(path) === 'F.Mask') child(path, 'layer')![1] = quote('F.SilkS');
    }
  }
  assert.equal(logo, 7);
  const holes = footprints
    .filter((n) => ref(n) === 'REF**')
    .sort((a, b) => {
      const [x, y] = at(child(a, 'at')!),
        [x2, y2] = at(child(b, 'at')!);
      return y - y2 || x - x2;
    });
  assert.equal(holes.length, 5);
  holes.forEach((n, i) => (field(n, 'Reference')[2] = quote('H' + (i + 1))));
}

// Tight assembly contours follow the bodies and staggered lead rows. Retain
// the full fabrication outlines, including the raised parts over the board.
function assemblyContours(fp: Lookup) {
  type Box = [number, number, number, number];
  const rect = ([x1, y1, x2, y2]: Box): XY[] => [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ];
  const outline = (reference: string, ...paths: XY[][]) => {
    const part = fp(reference);
    const lines = children(part, 'fp_line').filter((n) => layer(n).endsWith('.CrtYd'));
    assert.equal(lines.length, 4, reference);
    let count = 0;
    for (const points of paths) {
      for (const [i, p] of points.entries()) {
        const line = lines[count] ?? copySExpr(lines[0]);
        if (count >= lines.length) {
          child(line, 'uuid')![1] = quote(stable('court:' + reference + ':' + count));
          part.push(line);
        }
        set(child(line, 'start')!, p);
        set(child(line, 'end')!, points[(i + 1) % points.length]);
        count++;
      }
    }
  };
  const box = (names: string[], x: number, y: number) =>
    names.forEach((n) => outline(n, rect([-x, -y, x, y])));
  // Clip feet below the elevated cartridge. The two optional underside
  // headers share the overhang of J1, outside its board-contact area.
  outline('F1', rect([-3.2, -3.65, 10, 3.65]), rect([24.3, -3.65, 37.4, 3.65]));
  outline('J1', rect([-9.8, -1.45, 3.8, 2.85]));
  outline('J3', [
    [-3.75, -2.8],
    [6.75, -2.8],
    [6.75, 3.37],
    [-3.39, 3.37],
    [-3.75, 2.7],
  ]);
  const can = children(fp('C_start1'), 'fp_circle').find((n) => layer(n) === 'F.CrtYd')!;
  set(child(can, 'end')!, [5.78, 0]);
  outline('C3', rect([-1.5, -5, 16.5, 5]));
  box(['C5'], 1.58, 0.76);
  box(['C54'], 1.7, 0.86);
  box(['R17', 'R48', 'R50', 'R55'], 1.46, 0.63);
  box(['R45', 'R47'], 1.35, 0.72);
  box(['D15'], 1.52, 0.83);
  box(['R56', 'R58', 'R6'], 2.08, 0.96);
  box(['RV1'], 1.98, 2.5);
  box(['Q1'], 1.73, 1.66);
  for (const name of ['Q3', 'Q4']) outline(name, rect([-2.55, -3.17, 7.56, 1.3]));
  for (const name of ['Q8', 'Q9']) outline(name, rect([-2.59, -3.48, 2.59, 3.52]));
  for (const name of ['Q10', 'Q11'])
    outline(name, [
      [-8.15, -4.32],
      [-3.1, -4.32],
      [-3.1, -5.52],
      [8.2, -5.52],
      [8.2, 5.52],
      [-3.1, 5.52],
      [-3.1, 4.32],
      [-8.15, 4.32],
    ]);
  // Individual paste and mask lands for the five closely spaced capacitors.
  for (const name of ['C20', 'C21', 'C22', 'C23', 'C24']) {
    box([name], 2.2, 1.253);
    for (const pad of children(fp(name), 'pad')) {
      const size = child(pad, 'size')!;
      assert.equal(num(size, 2), 2.7);
      size[2] = '2.35';
    }
  }
  // Mutually exclusive population options have no installed body. Keep
  // their outlines with the fabrication drawing of the alternate part.
  for (const name of ['C55', 'R3']) {
    const option = fp(name),
      attr = child(option, 'attr')!;
    assert.ok(attr.includes('dnp'));
    attr.push('allow_missing_courtyard');
    for (const line of children(option, 'fp_line'))
      if (layer(line) === 'F.CrtYd') child(line, 'layer')![1] = quote('F.Fab');
  }
}

function boardLegends(board: SExpr) {
  // Move the type-size sampler to the rear fabrication drawing. Two mirrored
  // vector arrows mark the isolation lane without relying on a host font.
  for (const note of children(board, 'gr_text')) {
    if (layer(note) !== 'B.SilkS') continue;
    if (/^0\.\d+\/0\.\d+ mm$/.test(val(note))) {
      child(note, 'layer')![1] = quote('B.Fab');
    } else if (['→', '←'].includes(val(note).trim())) {
      const sign = val(note).trim() === '→' ? 1 : -1;
      const x = sign === 1 ? 145.26 : 150.42;
      const y = 127.72;
      board.splice(board.indexOf(note), 1);
      for (const [i, [dx, dy]] of [
        [-1.42, 0],
        [-0.57, 0.48],
        [-0.57, -0.48],
      ].entries()) {
        board.push([
          'gr_line',
          ['start', String(+(x + sign * dx).toFixed(3)), String(+(y + dy).toFixed(3))],
          ['end', String(x), String(y)],
          ['stroke', ['width', '0.17'], ['type', 'solid']],
          ['layer', quote('B.SilkS')],
          ['uuid', quote(i === 0 ? uuid(note) : stable('arrow:' + sign + ':' + i))],
        ]);
      }
    }
  }
  for (const item of children(board, 'footprint')) {
    const name = ref(item);
    const reference = field(item, 'Reference');
    if (layer(reference).endsWith('.SilkS') && val(child(reference, 'hide')) !== 'yes') {
      const font = child(child(reference, 'effects')!, 'font')!;
      const size = child(font, 'size')!;
      if (num(size, 2) < 0.6) set(size, [0.6, 0.6]);
      const stroke = child(font, 'thickness');
      if (stroke && num(stroke) < 0.1) stroke[1] = '0.1';
      // Dense passives have no space for a readable legend between their pads.
      if (
        [
          'D3',
          'D10',
          'D12',
          'D13',
          'D15',
          'D16',
          'C18',
          'C27',
          'C33',
          'C40',
          'C41',
          'C46',
          'C54',
          'R72',
        ].includes(name)
      )
        child(reference, 'layer')![1] = quote(layer(reference).replace('SilkS', 'Fab'));
      if (name === 'U5' || name === 'U8') set(child(reference, 'at')!, [1.69, -1.03]);
      if (name === 'U9') set(child(reference, 'at')!, [3.55, -2.03]);
    }
    for (const line of children(item, 'fp_line')) {
      if (!layer(line).endsWith('.SilkS')) continue;
      const start = child(line, 'start')!,
        end = child(line, 'end')!;
      const [x, y] = at(start),
        [ex, ey] = at(end);
      // Keep auxiliary outlines that cross board slots, openings, pads or
      // the mask-free isolation strip on the corresponding fab layer.
      if (
        (name === 'C1' && y === -4.5 && ey === y) ||
        (name === 'T1' && (y === ey || x === -7.703173)) ||
        (name === 'U1' && y === ey) ||
        (name === 'C4' && y === ey) ||
        (name === 'RV1' && x === 0.6 && ex === -0.6) ||
        (name === 'U11' && x === 0 && ex > 0) ||
        (['Q3', 'Q4'].includes(name) && y === -1.76 && ey === y) ||
        (name === 'Q4' && ((ey === -3.27 && ey === y) || x === 7.66)) ||
        (name === 'J1' && (x >= 4 || ex >= 4)) ||
        ['C34', 'C35', 'C36', 'C37', 'U9'].includes(name)
      ) {
        child(line, 'layer')![1] = quote(layer(line).replace('SilkS', 'Fab'));
      } else if (name === 'Q4' && ex === 7.66) end[1] = '7.35';
    }
  }
}
