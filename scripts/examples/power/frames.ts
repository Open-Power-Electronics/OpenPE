import { routePanel } from '../shared/routing';
import assert from 'node:assert/strict';
import { child, children, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, ref, uuid } from '../shared/kicad';
import {
  bounds,
  branch,
  coord,
  inside,
  section,
  mm,
  moveElement,
  nodes,
  point,
  signal,
  textAt,
  vertices,
  type Page,
  type Box,
  type XY,
} from './drawings';
import { plans } from './sheet-plans';
import { inlineBench } from './testbench';

// Keep net names off the conductors. The source and case tap each get a
// short branch. Their original horizontal runs are split at the junction.
function flybackTaps(root: SExpr) {
  for (const [name, x, y] of [
    ['CSRAW', 234.95, 109.22],
    ['HS', 288.29, 104.14],
    ['SW', 241.3, 76.2],
    ['GATE', 220.98, 106.68],
  ] as const) {
    const label = children(root, 'label').find(
      (n) => val(n) === name && point(n)[0] === x && point(n)[1] === y,
    )!;
    const pos = child(label, 'at')!;
    const gate = name === 'GATE';
    pos[3] = gate ? '0' : '180';
    child(child(label, 'effects')!, 'justify')![1] = gate ? 'left' : 'right';
    if (gate) {
      pos[2] = '96.52';
      continue;
    }
    if (name === 'SW') continue;
    branch(root, [x, y], [0, 6.35]);
    pos[2] = mm(y + 6.35);
  }
}

// Preserve the net names and attach their text on clear sides of the pins.
export function flybackSheet(sheet: SExpr) {
  flybackTaps(sheet);
  for (const t of children(sheet, 'label')) {
    const name = val(t);
    const [x, y] = point(t);
    const a = child(t, 'at')!;
    const place = (px: number, py: number, left: boolean) => {
      a.splice(1, 3, mm(px), mm(py), left ? '180' : '0');
      child(child(t, 'effects')!, 'justify')![1] = left ? 'right' : 'left';
    };
    if ((name === 'VIN_P' || name === 'VIN_N') && y > 22 && x < 52) {
      const dy = name === 'VIN_P' ? -7.62 : 7.62;
      branch(sheet, [30.48, y], [0, dy]);
      place(30.48, y + dy, false);
    } else if (['LEDP', 'LEDS', 'FBC'].includes(name)) {
      branch(sheet, [x, y], [-3.81, 0]);
      place(x - 3.81, y, true);
    } else if (name === 'SNB') {
      const tap = children(sheet, 'wire').find((t) => {
        const [p, q] = vertices(t).map(coord);
        return p[0] === x && p[1] === 99.06 && q[0] === x && q[1] === y;
      })!;
      vertices(tap)[1].splice(1, 2, '266.7', '99.06');
      place(266.7, 99.06, false);
    } else if (name === 'ISENSE' || name === 'CLAMP') place(x, y, true);
    else if (name === 'RG2') place(x + 1.27, y, false);
  }
  // Match the native inter-panel badges to the controller and test-point
  // rails. Give the vertical test-point badges the depth of a full label.
  const shared = new Set(
    'PGND SGND CHASSIS VBUS VIN_P VIN_N VOUT DRV COMP CSRAW GATE SW HS'.split(' '),
  );
  for (const item of children(sheet, 'label')) {
    if (!shared.has(val(item))) continue;
    item[0] = 'global_label';
    item.push(['shape', 'passive']);
    child(child(item, 'effects')!, 'justify')?.splice(2);
  }
  for (const item of nodes(sheet)) {
    if (item[0] === 'polyline') {
      const points = vertices(item);
      const [, startY] = coord(points[0]);
      if (startY === 101.6) for (const v of points) if (num(v, 2) === 121.92) v[2] = '129.54';
      if (startY === 124.46) moveElement(item, 0, 7.62);
      continue;
    }
    const [x, y] = item[0] === 'wire' ? coord(vertices(item)[0]) : point(item);
    if (y >= 124.46) moveElement(item, 0, 7.62);
    if (x < 180 && y > 100 && y < 124 && item[0] !== 'text') moveElement(item, -3.81, 2.54);
    if (item[0] === 'text' && /^\d\. /.test(val(item))) moveElement(item, 0, -0.762);
  }
  const offsets: Record<string, [string, number, number]> = {
    R19: ['Reference', 0.635, 0.381],
    '#PWR102': ['Value', 1.905, 0],
    F1: ['Value', 0, 0.635],
    C15: ['Value', -1.27, 0.635],
    YCAP: ['Value', 0, 2.54],
    CM1: ['Reference', -8.89, 2.54],
    DM: ['Reference', -3.81, 0],
  };
  for (const part of children(sheet, 'symbol')) {
    const adjust = offsets[ref(part)];
    if (adjust) moveElement(field(part, adjust[0]), adjust[1], adjust[2]);
    if (ref(part) === 'R19') moveElement(field(part, 'Value'), 0.635, 0.762);
    if (point(part)[1] > 20.32) continue;
    const value = field(part, 'Value');
    if (ref(part).startsWith('#')) moveElement(value, 0, 2.54);
    else {
      child(part, 'in_bom')![1] = 'no';
      child(part, 'on_board')![1] = 'no';
      if (ref(part) === 'I1') child(value, 'at')!.splice(1, 2, '370.84', '-20.32');
    }
  }
  for (const item of nodes(sheet)) moveElement(item, 0, 76.2);
  // Group by the original borders before moving any shared wire tracks.
  const drawing = nodes(sheet);
  const borders = drawing.filter((t) => t[0] === 'polyline' && vertices(t).length === 5);
  const targets: Box[] = [
    [10, 44, 115, 101],
    [10, 103, 115, 122],
    [10, 124, 115, 182],
    [117, 44, 276, 122],
    [117, 124, 191, 182],
    [193, 124, 276, 182],
    [10, 10, 276, 42],
  ];
  assert.equal(borders.length, targets.length);
  const panels = borders.map((border) => {
    const [lo, , hi] = vertices(border).map(coord);
    const items = drawing.filter((t) =>
      inside(child(t, 'pts') ? coord(vertices(t)[0]) : point(t), [...lo, ...hi]),
    );
    return { lo, items, border };
  });
  for (const [i, { lo, items, border }] of panels.entries()) {
    const [x, y, r, b] = targets[i];
    routePanel('emc-' + i, items, x - lo[0] / 1.27, y - lo[1] / 1.27);
    const corners = [
      [x, y],
      [r, y],
      [r, b],
      [x, b],
      [x, y],
    ];
    for (const [j, v] of vertices(border).entries())
      v.splice(1, 2, ...corners[j].map((n) => mm(n * 1.27)));
  }
  return [];
}

/** Move a whole electrical region together. A root label replaces each boundary
 * pin, retaining its native identity and its exact point of attachment. */
function joinPanel(root: SExpr, stem: string, panel: SExpr, dx: number, dy: number) {
  const symbols = child(root, 'lib_symbols')!;
  for (const def of children(child(panel, 'lib_symbols')!, 'symbol')) {
    const found = children(symbols, 'symbol').find((node) => val(node) === val(def));
    if (found) assert.deepEqual(def, found, val(def));
    else symbols.push(def);
  }
  for (const t of nodes(panel)) {
    moveElement(t, dx, dy);
    if (t[0] !== 'hierarchical_label') {
      root.push(t);
      continue;
    }
    const name = plans[stem].functions?.[val(t)] ?? val(t);
    const side = num(child(t, 'at'), 3);
    assert.ok(side === 0 || side === 180);
    const net = signal(uuid(t), 'global_label', name, ...point(t), side === 0 ? 1 : 0);
    child(net, 'uuid')![1] = quote(uuid(t));
    root.push(net);
  }
}

export function mountingPanel(root: SExpr, holes: SExpr) {
  const key = uuid(holes);
  const items = children(holes, 'symbol');
  assert.equal(items.length, 4);
  root.push(...section(key, '3. M3 MOUNTING', 197 * 1.27, 88 * 1.27, 245 * 1.27, 109 * 1.27));
  for (const item of items) {
    const i = Number(ref(item).slice(1)) - 1;
    const [x, y] = point(item);
    const terminal = children(holes, 'no_connect').find(
      (n) => point(n)[0] === x && mm(point(n)[1]) === mm(y + 2.54),
    );
    assert.ok(terminal);
    const centre = (204 + 22 * (i % 2)) * 1.27;
    const row = (96 + 8 * Math.floor(i / 2)) * 1.27;
    moveElement(terminal, centre - x, row - y);
    moveElement(item, centre - x, row - y);
    child(field(item, 'Reference'), 'at')!.splice(1, 2, mm(centre - 6.35), mm(row));
  }
  joinPanel(root, 'battery-balancer', holes, 0, 0);
}

function arrangePfcSensing(root: SExpr, items: SExpr[], key: string) {
  // Offsets on the routed 50 mil grid. Move each pin group as a unit,
  // including the unused NAND's three no-connects and both supply returns.
  function offset([px, py]: XY): XY {
    const x = Math.round(px / 1.27);
    const y = Math.round(py / 1.27);
    if (y >= 201) return [-120, 5]; // C6–C8
    if (y >= 175) return [-57, 28]; // U1B and U1E
    if (x >= 140 && y >= 150) return y < 164 ? [-18, 53] : [25, 45]; // U5D and U5E
    if (x >= 155 && y <= 121) return [0, 11]; // Driver supply
    if (x >= 130 && y >= 118) return [x <= 158 ? 6 : 0, 36]; // U6 and U3
    if (y >= 130) return x < 75 ? [1, 13] : [4, 15]; // Current and voltage sense
    return [0, 6]; // Comparator and latch
  }
  const captions: Record<string, XY> = {
    'OVERCURRENT COMPARATOR': [16, 92],
    'LOCAL RESET LATCH': [77, 92],
    'GATE DRIVER': [144, 139],
    'CURRENT SENSE': [16, 139],
  };
  for (const item of items) {
    const caption = item[0] === 'text' && captions[val(item)];
    if (caption) {
      child(item, 'at')!.splice(1, 2, ...caption.map((v) => mm(v * 1.27)));
      child(child(item, 'effects')!, 'justify')!.splice(2);
      continue;
    }
    if (item[0] === 'wire') {
      // Extend the driver supply lead and shorten the U6 to U3 connection.
      for (const vertex of vertices(item)) {
        const [x, y] = coord(vertex);
        const [dx, dy] = offset([x, y]);
        vertex.splice(1, 2, mm(x + dx * 1.27), mm(y + dy * 1.27));
      }
    } else {
      const [dx, dy] = offset(point(item));
      moveElement(item, dx * 1.27, dy * 1.27);
    }
  }
  root.push(
    textAt(key + ':driver-supply', 'DRIVER SUPPLY', 144 * 1.27, 92 * 1.27),
    textAt(key + ':voltage', 'VOLTAGE SENSE', 77 * 1.27, 139 * 1.27),
    textAt(key + ':bypass', 'LOCAL BYPASS', 16 * 1.27, 195 * 1.27),
    textAt(key + ':supply', 'U1 SUPPLY', 77 * 1.27, 195 * 1.27),
    textAt(key + ':logic-supply', 'U5 SUPPLY', 144 * 1.27, 195 * 1.27),
    textAt(key + ':unused-gate', 'Unused gate', 149 * 1.27, 221 * 1.27, 1.27),
  );
}

export function pfcSheet(root: SExpr, pages: Page[]) {
  const stem = 'boost-pfc';
  // Three equal baselines for the AC input, rectifier and DC bus. The
  // measurement chains sit below the bus, alongside the controller sockets.
  const cells: Box[] = [
    [12.7, 48.26, 142.24, 193.04],
    [151.13, 48.26, 330.2, 193.04],
    [339.09, 48.26, 617.22, 193.04],
    [12.7, 209.55, 321.31, 407.67],
    [330.2, 209.55, 617.22, 369.57],
    [330.2, 386.08, 617.22, 487.68],
  ];
  // Section bounds and routing origins in 50 mil grid units.
  const layout = [
    [10, 10, 86, 80, 10, 14],
    [88, 10, 186, 80, 85, 5],
    [188, 10, 350, 80, 195, 10],
    [10, 82, 216, 234, 7, 85],
    [218, 82, 350, 178, 211, 85],
    [218, 180, 350, 234, 211, 181],
  ];
  for (const [i, page] of pages.entries()) {
    const start = root.length;
    const [l, t, r, b] = cells[i];
    for (const part of children(page.drawing, 'symbol')) {
      const id = ref(part);
      const unit = val(child(part, 'unit'));
      const label = field(part, 'Reference'),
        value = field(part, 'Value');
      if (id === '#PWR018') moveElement(value, -1.27, 0);
      if (id === 'Q5') {
        moveElement(label, -1.27, 0);
        moveElement(value, 2.54, 0.635);
      }
      if (id === 'C17' || id === 'C19') {
        moveElement(label, 1.27, -0.635);
        moveElement(value, 1.27, 0);
      }
      if (id === 'U1' && unit === '5') {
        moveElement(label, 1.905, -0.254);
        moveElement(value, 1.905, 0.254);
      }
      if (id === 'D15' || id === 'C28' || (id === 'U5' && unit === '2'))
        moveElement(label, 0, 0.635);
    }
    const [x, y, x2, y2] = bounds(page.drawing);
    const snap = (n: number) => 1.27 * Math.round(n / 1.27);
    const key = uuid(page.block);
    joinPanel(root, stem, page.drawing, snap((l + r - x - x2) / 2), snap((t + b - y - y2) / 2));
    const [left, top, right, bottom, originX, originY] = layout[i];
    const items = nodes(root.slice(start));
    routePanel('pfc-' + i, items, originX - l / 1.27, originY - t / 1.27);
    if (i === 3) arrangePfcSensing(root, items, key);
    // Keep connector assignments, the non-isolated interface warning and
    // individual sense/drive captions. The section title identifies the power stages.
    for (const note of children(root.slice(start), 'text')) {
      if (i < 3) root.splice(root.indexOf(note), 1);
    }
    root.push(
      ...section(
        key + ':name',
        i + 1 + '. ' + page.title.toUpperCase(),
        left * 1.27,
        top * 1.27,
        right * 1.27,
        bottom * 1.27,
      ),
    );
    // J2 has five closely pitched leads. End the sideways ground symbol
    // inside its row, clear of PA15 on the row immediately below it.
    const ground = children(page.drawing, 'symbol').find((part) => ref(part) === '#PWR015');
    if (ground) {
      const [x, y] = point(ground);
      const end = children(page.drawing, 'wire')
        .flatMap(vertices)
        .find((v) => num(v) === x && num(v, 2) === y);
      assert.ok(end);
      end[1] = mm(x + 3.81);
      moveElement(ground, 3.81, 0);
      moveElement(field(ground, 'Value'), -5.715, 0);
    }
  }
  topBench(root, stem, 350, 42);
  return [];
}

// Each block has already been wired on its own grid. Its local route plan
// shortens the wires. Place the complete circuit, including every port, with
// a single translation so adjacent panels cannot capture one another's leads.
type Placement = [left: number, top: number, right: number, bottom: number, dx: number, dy: number];

function arrange(items: SExpr[], layout: Placement[], numbers?: number[]) {
  const regions = children(items, 'rectangle');
  const titles = children(items, 'text');
  if (numbers) assert.equal(numbers.length, layout.length);
  assert.equal(regions.length, layout.length);
  assert.equal(titles.length, layout.length);
  const groups = regions.map((outline) => {
    const area: Box = [...coord(child(outline, 'start')!), ...coord(child(outline, 'end')!)];
    return items.filter(
      (t) =>
        t[0] !== 'rectangle' &&
        t[0] !== 'text' &&
        inside(t[0] === 'wire' ? coord(vertices(t)[0]) : point(t), area),
    );
  });
  assert.equal(groups.flat().length, items.length - 2 * regions.length);
  assert.equal(new Set(groups.flat()).size, items.length - 2 * regions.length, val(titles[0]));
  for (const [i, [l, t, r, b, dx, dy]] of layout.entries()) {
    const outline = regions[i],
      title = titles[i];
    child(outline, 'start')!.splice(1, 2, mm(l * 1.27), mm(t * 1.27));
    child(outline, 'end')!.splice(1, 2, mm(r * 1.27), mm(b * 1.27));
    title[1] = quote((numbers ? numbers[i] : i + 1) + '. ' + val(title).toUpperCase());
    child(title, 'at')!.splice(1, 2, mm((l + 2) * 1.27), mm((t + 3) * 1.27));
    for (const item of groups[i]) moveElement(item, dx * 1.27, dy * 1.27);
  }
}

export function usbSections(page: Page) {
  const layouts: Record<string, Placement[]> = {
    'usb-input.kicad_sch': [
      [16, 41, 198, 122, 0, 0],
      [200, 41, 240, 122, -3, 0],
      [16, 124, 128, 172, -3, -4],
      [130, 124, 166, 172, -11, -4],
      [168, 124, 240, 172, -8, 8],
    ],
    'power-bridge.kicad_sch': [[16, 50, 222, 123, 0, 0]],
    'output-switch.kicad_sch': [
      [16, 42, 110, 106, 0, 0],
      [112, 42, 217, 106, 0, 0],
      [16, 108, 116, 164, 0, 0],
      [118, 108, 217, 164, -2, 0],
    ],
    'regulation.kicad_sch': [
      [16, 42, 148, 124, 0, 0],
      [150, 42, 217, 124, 1, 0],
      [16, 126, 116, 159, 0, 0],
      [118, 126, 217, 159, -2, 0],
    ],
    'digital-control.kicad_sch': [[16, 41, 128, 122, 0, 0]],
    'user-interface.kicad_sch': [
      [16, 41, 93, 95, 0, 0],
      [95, 41, 141, 95, 0, 4],
      [16, 97, 64, 136, 0, -3],
      [66, 97, 141, 136, -2, -1],
    ],
  };
  arrange(nodes(page.drawing), layouts[page.file]);
}

export function inverterSheet(root: SExpr, pages: Page[]) {
  const stem = 'bldc-inverter';
  // Keep the flags with the supplies at left. Three identical half bridges
  // span the bottom row with their gates, shunts and bypasses aligned.
  const layouts: Placement[][] = [
    [
      [10, 10, 147, 51, -5, -3],
      [10, 53, 117, 104, -7, -7],
      [119, 53, 147, 104, -8, -1],
      [10, 106, 147, 133, 27, 0],
      [10, 135, 147, 160, -56, 27],
    ],
    [
      [149, 10, 291, 85, -16, -2],
      [293, 10, 345, 69, -15, -14],
      [149, 87, 291, 160, -12, -1],
      [293, 122, 345, 160, -17, 17],
    ],
    [
      [347, 122, 416, 160, -24, 112],
      [347, 10, 416, 85, -78, 6],
      [293, 71, 345, 120, -75, 10],
      [347, 87, 416, 120, -78, 11],
    ],
  ];
  const numbers = [
    [1, 2, 3, 4, 5],
    [6, 8, 7, 10],
    [13, 11, 9, 12],
  ];
  const origins = [
    [0, 0],
    [254, 0],
    [589.28, 0],
    [0, 236.22],
  ];
  const offsets = [
    [0, -30],
    [-52, -30],
    [-108, -30],
    [0, -62],
  ];
  for (const [i, page] of pages.entries()) {
    const plan = Math.min(3, i);
    for (const part of children(page.drawing, 'symbol')) {
      if (/^C\d+$/.test(ref(part)) && num(child(part, 'at'), 3) === 0)
        for (const name of ['Reference', 'Value']) moveElement(field(part, name), 0.762, 0);
    }
    const start = root.length;
    joinPanel(root, stem, page.drawing, origins[plan][0], origins[plan][1]);
    const items = nodes(root.slice(start));
    routePanel('bldc-' + plan, items, offsets[plan][0], offsets[plan][1]);
    const x = 10 + (i - 3) * 136;
    if (i < 3) arrange(items, layouts[i], numbers[i]);
    else arrange(items, [[x, 162, x + 134, 241, x - 9, -8]], [i + 11]);
  }
  topBench(root, stem, 416, 54);
  return [];
}

// Both hardware drawings start at grid row 10. Move complete panels so
// the fixture spans the full width with the same two-grid gutter as EMC.
function topBench(root: SExpr, stem: string, right: number, height: number) {
  for (const item of nodes(root)) moveElement(item, 0, (height + 2) * 1.27);
  inlineBench(root, stem, 10, 10, right, 10 + height);
}
