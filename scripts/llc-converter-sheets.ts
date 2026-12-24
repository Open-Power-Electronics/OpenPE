import assert from 'node:assert/strict';
import { child, children, copySExpr, num, quote, type SExpr, val } from '../lib/sexpr';
import { emptyCircuit, materializedCircuitTree } from '../lib/circuit';
import { nativeIdentity } from '../lib/kicad-project-identity';
import { field, print, ref, uuid } from './example-kicad';
import { coord, moveElement, nodes, point, textAt, vertices, type Page } from './power-drawings';
import { addLabeledPowerFlag } from './example-power-flags';
import { projectLibrary } from './power-example-design';

export const llc = 'llc-converter';
export const llcLibrary = 'OpenPE_LLC';
export const rectifier = 'Synchronous Rectification.kicad_sch';
const stable = (key: string) => nativeIdentity(llc + ':' + key);

function joinFlag(sheet: SExpr, name: string, x: number, y: number) {
  const segments = children(sheet, 'wire');
  const ends = (wire: SExpr) => children(child(wire, 'pts')!, 'xy');
  if (segments.some((w) => ends(w).some((p) => num(p) === x && num(p, 2) === y))) return;
  const between = (a: number, b: number, q: number) => q > Math.min(a, b) && q < Math.max(a, b);
  const hits = segments.filter((w) => {
    const [a, b] = ends(w);
    return (
      (num(a) === x && num(b) === x && between(num(a, 2), num(b, 2), y)) ||
      (num(a, 2) === y && num(b, 2) === y && between(num(a), num(b), x))
    );
  });
  assert.equal(hits.length, 1, name);
  const [wire] = hits,
    tail = copySExpr(wire);
  for (const p of [ends(wire)[1], ends(tail)[0]]) p.splice(1, 2, String(x), String(y));
  child(tail, 'uuid')![1] = quote(stable('flag:split:' + name));
  sheet.push(tail, [
    'junction',
    ['at', String(x), String(y)],
    ['diameter', '0'],
    ['color', '0', '0', '0', '0'],
    ['uuid', quote(stable('flag:join:' + name))],
  ]);
}

// Anchor flags on existing source, bias and return wires. The
// bootstrap returns and Kelvin grounds must never be merged by labels.
function supplyFlags(
  sheet: SExpr,
  path: string,
  rails: [string, number, number, number?][],
  offset: number,
) {
  const circuit = emptyCircuit();
  circuit.id = uuid(sheet);
  for (const [i, [name, x, y]] of rails.entries()) {
    const flag = addLabeledPowerFlag(circuit, name, { x, y }, stable);
    flag.ref = '#FLG0' + (101 + offset + i);
  }
  const tree = materializedCircuitTree(circuit);
  child(sheet, 'lib_symbols')!.push(...children(child(tree, 'lib_symbols')!, 'symbol'));
  for (const [i, flag] of children(tree, 'symbol').entries()) {
    const [name, x, y, angle = 0] = rails[i];
    joinFlag(sheet, name, x, y);
    child(flag, 'at')![3] = String(angle);
    for (const n of [flag, ...children(flag, 'property')]) {
      const position = child(n, 'at')!;
      position[1] = String(x);
      position[2] = String(y);
    }
    const project = child(child(flag, 'instances')!, 'project')!;
    project[1] = quote(llc);
    child(project, 'path')![1] = quote(path);
    sheet.push(flag);
  }
}

// Group the accessories before extracting the harness sheet.
// Their only pins carry explicit no-connects. Move each cross from its exact
// pin, preserving the original symbol, footprint state and pin identities.
function placeAccessories(sheet: SExpr) {
  const nc = children(sheet, 'no_connect').map((n) => child(n, 'at')!);
  const items = children(sheet, 'symbol').filter(
    (n) => val(child(n, 'on_board')) === 'no' && !ref(n).startsWith('#'),
  );
  const round = (n: number) => Number(n.toFixed(5));
  const parts: [string, number, number][] = [
    ['T1.1', 341.63, 193.04],
    ['T1.2', 383.54, 195.58],
    ['T1.3', 337.82, 210.82],
    ['T1.4', 337.82, 220.345],
    ['T1.5', 337.82, 229.87],
    ['F1.1', 289.56, 247.65],
    ['F1.2', 304.8, 247.65],
    ['TH1', 331.47, 247.65],
    ['M1', 358.14, 248.92],
    ['J5.1', 384.81, 246.38],
    ['J1.1', 294.64, 267.97],
    ['J1.2', 304.8, 270.51],
    ['J1.3', 322.58, 270.51],
    ['J1.4', 340.36, 270.51],
    ['J3.1', 358.14, 271.78],
    ['J3.2', 375.92, 270.51],
    ['J3.3', 393.7, 270.51],
  ];
  assert.equal(items.length, parts.length);
  for (const [name, x, y] of parts) {
    const symbol = items.find((n) => ref(n) === name)!;
    const at = child(symbol, 'at')!;
    const dx = x - num(at),
      dy = y - num(at, 2);
    const id = val(child(symbol, 'lib_name') ?? child(symbol, 'lib_id'));
    const lib = children(child(sheet, 'lib_symbols')!, 'symbol').find((n) => val(n) === id)!;
    const direction = num(at, 3) === 180 ? -1 : 1;
    const mirror = val(child(symbol, 'mirror')) === 'y' ? -1 : 1;
    const points = [at, ...children(symbol, 'property').map((n) => child(n, 'at')!)];
    for (const unit of children(lib, 'symbol'))
      for (const pin of children(unit, 'pin')) {
        const local = child(pin, 'at')!;
        const px = round(num(at) + mirror * direction * num(local));
        const py = round(num(at, 2) - direction * num(local, 2));
        const cross = nc.findIndex((p) => num(p) === px && num(p, 2) === py);
        assert.ok(cross >= 0, name + ' off-board pin');
        points.push(nc.splice(cross, 1)[0]);
      }
    for (const point of points) {
      point[1] = String(round(num(point) + dx));
      point[2] = String(round(num(point, 2) + dy));
    }
  }
  for (const note of children(sheet, 'text')) {
    if (val(note).startsWith('Additional parts')) {
      note[1] = quote('T1    /    CUSTOM ETD39');
      child(note, 'at')!.splice(1, 2, '363.22', '181.61');
    }
    if (val(note).startsWith('Crimp for molex')) {
      note[1] = quote('Micro-Fit crimp contacts');
      const at = child(note, 'at')!;
      at.splice(1, 2, num(at) < 350 ? '325.12' : '387.35', '279.4');
    }
  }
}

export function prepareLLCSheets(root: SExpr, aux: SExpr) {
  placeAccessories(root);
  // Channel tables and guide strokes are graphical only. The driver
  // circuits, net ties and native interlock labels stay together.
  assert.equal(children(aux, 'image').length, 0);
  for (const kind of ['text', 'polyline'])
    for (const note of children(aux, kind)) aux.splice(aux.indexOf(note), 1);
  const path = '/' + uuid(root);
  supplyFlags(
    root,
    path,
    [
      ['HV return', 26.67, 163.83, 180],
      ['GND', 205.74, 226.06],
      ['3.7 V', 135.89, 204.47],
      ['Switched 12 V', 36.195, 48.26, 180],
      ['12 V input', 88.9, 147.32],
      ['Low-side return', 124.46, 162.56],
      ['24 V', 402.59, 116.84, 180],
      ['Fan switch', 36.195, 58.42],
      ['Fused HV', 320.04, 28.575, 90],
      ['Bootstrap', 86.36, 122.555],
      ['Filtered supply', 32.385, 197.485],
      ['High-side return', 125.73, 137.16],
    ],
    0,
  );
  supplyFlags(
    aux,
    path + '/' + uuid(child(root, 'sheet')!),
    [
      ['U5 Kelvin', 106.68, 135.255],
      ['U8 Kelvin', 106.68, 85.725],
    ],
    12,
  );
  for (const sheet of [root, aux]) {
    for (const line of children(sheet, 'polyline')) {
      const stroke = child(line, 'stroke')!,
        color = child(stroke, 'color');
      if (color) stroke.splice(stroke.indexOf(color), 1);
    }
    // The per-sheet tables supersede the vertical callouts.
    for (const t of children(sheet, 'text'))
      if (num(child(t, 'at'), 3) === 90) sheet.splice(sheet.indexOf(t), 1);
    for (const symbol of children(sheet, 'symbol')) {
      if (['F1.1', 'F1.2'].includes(ref(symbol))) field(symbol, 'Value')[2] = quote('Fuse clip');
    }
  }
}

// Save the drawings actually used in this revision. The three stored
// lib_name overrides have different graphics from the default thermistor.
export function llcSymbolLibrary(sheets: SExpr[], data: Map<string, string>) {
  const library = new Map<string, SExpr>();
  for (const sheet of sheets) {
    for (const symbol of children(child(sheet, 'lib_symbols')!, 'symbol')) {
      const id = val(symbol);
      if (id === 'power:PWR_FLAG') continue;
      const name = id
        .split(':')
        .at(-1)!
        .replace(/[^a-zA-Z0-9+_.-]+/g, '_')
        .replace(/_+$/, '')
        .replace(/^XT60_Male_output$/, 'XT60_pair');
      const local = llcLibrary + ':' + name;
      const instances = children(sheet, 'symbol').filter(
        (item) => val(child(item, 'lib_name') ?? child(item, 'lib_id')) === id,
      );
      for (const item of instances) {
        child(item, 'lib_id')![1] = quote(local);
        const custom = child(item, 'lib_name');
        if (custom) item.splice(item.indexOf(custom), 1);
      }
      for (const unit of children(symbol, 'symbol')) {
        const suffix = val(unit).match(/_\d+_\d+$/);
        assert.ok(suffix, id);
        unit[1] = quote(name + suffix[0]);
      }
      const footprint = field(symbol, 'Footprint');
      if (footprint) {
        const fitted = new Set(instances.map((n) => val(field(n, 'Footprint'), 2)).filter(Boolean));
        footprint[2] = quote(fitted.size === 1 ? [...fitted][0] : '');
      }
      const copy = copySExpr(symbol);
      symbol[1] = quote(local);
      copy[1] = quote(name);
      const existing = library.get(name);
      if (existing) assert.equal(print(copy), print(existing), id);
      else library.set(name, copy);
    }
  }
  data.set('sym-lib-table', projectLibrary('sym', llcLibrary, llc));
  data.set(
    'symbols/' + llc + '.kicad_sym',
    print([
      'kicad_symbol_lib',
      ['version', '20251024'],
      ['generator', quote('openpe')],
      ...library.values(),
    ]),
  );
}

export function prepareLLCLeads(page: Page) {
  const sheet = page.drawing;
  if (page.file === 'Synchronous Rectification.kicad_sch') {
    // Identify each winding on its circuit instead of a separate table.
    for (const [pin, pair, y] of [
      [3, 'U8 and Q9', 41.91],
      [5, 'U5 and Q8', 92.075],
    ] as const) {
      sheet.push(
        textAt(
          uuid(sheet) + ':pin:' + pin,
          'T1 pin ' + pin + '   /   ' + pair,
          20.32,
          y,
          1.5,
          true,
        ),
      );
    }
  }
  if (page.file === 'harness.kicad_sch') {
    const key = uuid(sheet) + ':winding:';
    const rows = [
      'Winding    /    Terminals',
      '29 turns      1 to 2',
      '  2 turns      3 to 4',
      '  2 turns      4 to 5',
      'Pin 4 is the centre tap.',
    ];
    for (const [i, row] of rows.entries())
      sheet.push(textAt(key + i, row, 24.13, 88.9 + i * 5.08, i === 0 ? 1.8 : 1.5, i === 0));
  }
  if (page.file === 'resonant-stage.kicad_sch') {
    // Open a lane between C46 and the driver. Shift every junction and
    // conductor end in this rail with the capacitor and power symbol.
    for (const t of nodes(sheet)) {
      if (t[0] === 'wire') {
        for (const v of vertices(t)) if (coord(v)[0] === 72.39) v[1] = '67.31';
      } else if (point(t)[0] === 72.39) moveElement(t, -5.08, 0);
    }
    for (const t of children(sheet, 'label')) {
      if (!['HS', 'LS'].includes(val(t))) continue;
      t[0] = 'hierarchical_label';
      t.push(['shape', 'input']);
      child(t, 'at')![3] = '180';
      child(child(t, 'effects')!, 'justify')!.splice(1, 2, 'right');
    }
  }
  if (page.file === 'bias-protection.kicad_sch') {
    const fan = children(sheet, 'label').find((t) => val(t) === 'OTP_FAN' && point(t)[0] > 200)!;
    const [x, y] = point(fan);
    const lead = children(sheet, 'wire')
      .flatMap(vertices)
      .find((v) => coord(v)[0] === x && coord(v)[1] === y)!;
    moveElement(fan, -1.27, 0);
    lead[1] = child(fan, 'at')![1];
  }
}
