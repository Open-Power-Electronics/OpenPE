import assert from 'node:assert/strict';
import { homeExamples } from '../../../lib/home-examples';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { child, children, copySExpr, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, uuid } from '../shared/kicad';

// Use the permanent Home identity for generated UUIDs. The file stem is
// reserved for the native project, library paths and KiCad instances.
export function featuredId(stem: string) {
  const example = homeExamples.find((entry) => entry.file === stem);
  assert.ok(example, stem);
  return example.id;
}

export type Box = [left: number, top: number, right: number, bottom: number];
export type XY = [number, number];
export type Ports = [left: string[], right: string[]];
export type Page = {
  title: string;
  file: string;
  index: number;
  drawing: SExpr;
  block: SExpr;
  ports: Ports;
};
export const mm = (x: number) => String(+x.toFixed(5));
export const coord = (o: SExpr): XY => [num(o), num(o, 2)];
export const point = (o: SExpr): XY => coord(child(o, 'at')!);
export const vertices = (o: SExpr) => children(child(o, 'pts')!, 'xy');
export const inside = ([x, y]: XY, [x1, y1, x2, y2]: Box) =>
  x >= x1 && x <= x2 && y >= y1 && y <= y2;
export const stroke = (width: number, style = 'solid') => [
  'stroke',
  ['width', mm(width)],
  ['type', style],
];
const ink = (size: number, align: string, bold = false): SExpr => [
  'effects',
  ['font', ['size', mm(size), mm(size)], ...(bold ? [['bold', 'yes']] : [])],
  ...(align ? [['justify', ...align.split(' ')]] : []),
];
export const at = (x: number, y: number, angle = 0) => ['at', mm(x), mm(y), mm(angle)];
export const identity = (name: string) => ['uuid', quote(nativeIdentity('power-drawing:' + name))];
export const diagrams = [
  'wire',
  'junction',
  'symbol',
  'no_connect',
  'label',
  'global_label',
  'hierarchical_label',
  'text',
  'rectangle',
  'polyline',
  'sheet',
  'text_box',
];
export const nodes = (tree: SExpr) =>
  tree.filter((t): t is SExpr => Array.isArray(t) && diagrams.includes(String(t[0])));

export function moveElement(t: SExpr, dx: number, dy: number) {
  const move = (a: SExpr | undefined) => {
    if (!a) return;
    a[1] = mm(num(a) + dx);
    a[2] = mm(num(a, 2) + dy);
  };
  move(child(t, 'at'));
  for (const key of ['start', 'end']) move(child(t, key));
  if (child(t, 'pts')) for (const v of vertices(t)) move(v);
  for (const a of children(t, 'property')) move(child(a, 'at'));
  if (t[0] === 'sheet') for (const pin of children(t, 'pin')) move(child(pin, 'at'));
}

export function bounds(sheet: SExpr): Box {
  const points: XY[] = [];
  for (const node of nodes(sheet)) {
    const a = child(node, 'at');
    if (a) points.push(coord(a));
    if (a && child(node, 'size'))
      points.push([num(a) + num(child(node, 'size')), num(a, 2) + num(child(node, 'size'), 2)]);
    for (const tag of ['start', 'end']) if (child(node, tag)) points.push(coord(child(node, tag)!));
    if (child(node, 'pts')) points.push(...vertices(node).map(coord));
    for (const item of children(node, 'property'))
      if (child(item, 'at') && val(child(item, 'hide')) !== 'yes') points.push(point(item));
  }
  assert.ok(points.length);
  const xs = points.map((t) => t[0]),
    ys = points.map((t) => t[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function textAt(
  key: string,
  value: string,
  x: number,
  y: number,
  size = 1.5,
  bold = false,
  align = 'left',
): SExpr {
  return [
    'text',
    quote(value),
    ['exclude_from_sim', 'no'],
    at(x, y),
    ink(size, align, bold),
    identity(key + ':text'),
  ];
}
// Match the native dashed frames and inset headings of EMC Flyback.
export function frame(key: string, x1: number, y1: number, x2: number, y2: number): SExpr {
  return [
    'rectangle',
    ['start', mm(x1), mm(y1)],
    ['end', mm(x2), mm(y2)],
    stroke(0.15, 'dash'),
    ['fill', ['type', 'none']],
    identity(key + ':frame'),
  ];
}

export function section(
  key: string,
  title: string,
  left: number,
  top: number,
  right: number,
  bottom: number,
) {
  return [
    frame(key, left, top, right, bottom),
    textAt(key, title, left + 2.54, top + 3.81, 2.3, true),
  ];
}

export function wire(key: string, x1: number, y1: number, x2: number, y2: number): SExpr {
  assert.ok((x1 === x2) !== (y1 === y2), key);
  return [
    'wire',
    ['pts', ['xy', mm(x1), mm(y1)], ['xy', mm(x2), mm(y2)]],
    stroke(0, 'default'),
    identity(key + ':wire'),
  ];
}
export function junction(key: string, x: number, y: number): SExpr {
  return [
    'junction',
    at(x, y).slice(0, 3),
    ['diameter', '0'],
    ['color', '0', '0', '0', '0'],
    identity(key + ':junction'),
  ];
}

// Split the original conductor at the tap so there is no coincident copper
// or implicit T connection in the native schematic.
export function branch(sheet: SExpr, [x, y]: XY, [dx, dy]: XY) {
  const within = (n: number, a: number, b: number) => n > Math.min(a, b) && n < Math.max(a, b);
  const conductors = children(sheet, 'wire').filter((t) => {
    const [[a, b], [c, d]] = vertices(t).map(coord);
    return dx ? a === x && c === x && within(y, b, d) : b === y && d === y && within(x, a, c);
  });
  assert.equal(conductors.length, 1, 'Expected one conductor at ' + [x, y]);
  const [original] = conductors,
    key = uuid(original);
  const end = vertices(original)[1];
  sheet.push(
    wire(key + ':end', x, y, ...coord(end)),
    wire(key + ':tap', x, y, x + dx, y + dy),
    junction(key, x, y),
  );
  end.splice(1, 2, mm(x), mm(y));
}

export function signal(
  key: string,
  kind: 'label' | 'global_label' | 'hierarchical_label',
  name: string,
  x: number,
  y: number,
  side: number,
  shape = 'passive',
): SExpr {
  const local = kind === 'label';
  return [
    kind,
    quote(name),
    ...(!local ? [['shape', shape]] : []),
    at(x, y, side ? 0 : 180),
    ink(1.27, (side ? 'left' : 'right') + (local ? ' bottom' : '')),
    identity(key + ':' + kind),
  ];
}

export function newPage(
  root: SExpr,
  stem: string,
  index: number,
  title: string,
  file: string,
  ports: Ports,
): Page {
  const id = featuredId(stem) + ':' + file;
  const block: SExpr = [
    'sheet',
    at(0, 0).slice(0, 3),
    ['size', '60.96', '40.64'],
    ['exclude_from_sim', 'no'],
    ['in_bom', 'yes'],
    ['on_board', 'yes'],
    ['dnp', 'no'],
    stroke(0.254),
    ['fill', ['color', '0', '0', '0', '0']],
    identity(id + ':sheet'),
    ...[
      ['Sheetname', title],
      ['Sheetfile', file],
    ].map(([k, v]) => [
      'property',
      quote(k),
      quote(v),
      at(0, 0),
      ['show_name', 'no'],
      ['do_not_autoplace', 'yes'],
      ink(k === 'Sheetfile' ? 1.1 : 1.75, '', k === 'Sheetname'),
    ]),
    [
      'instances',
      ['project', quote(stem), ['path', quote('/' + uuid(root)), ['page', quote(String(index))]]],
    ],
  ];
  const drawing: SExpr = [
    'kicad_sch',
    ...['version', 'generator', 'generator_version'].flatMap((k) =>
      children(root, k).map(copySExpr),
    ),
    identity(id + ':drawing'),
    [
      'title_block',
      ['title', quote(title)],
      ...['company', 'date', 'rev'].flatMap((k) =>
        children(child(root, 'title_block') ?? [], k).map(copySExpr),
      ),
    ],
    ['lib_symbols'],
    ['embedded_fonts', 'no'],
  ];
  return { title, file, index, block, drawing, ports };
}

export function setPageGeometry(
  page: Page,
  x: number,
  y: number,
  width: number,
  height: number,
  pitch = 3.81,
  rows?: (name: string, side: number, i: number) => number,
) {
  const block = page.block;
  child(block, 'at')!.splice(1, 2, mm(x), mm(y));
  child(block, 'size')!.splice(1, 2, mm(width), mm(height));
  for (const [key, yp] of [
    ['Sheetname', y - 3.81],
    ['Sheetfile', y + height + 3.175],
  ] as const) {
    const prop = field(block, key);
    child(prop, 'at')!.splice(1, 2, mm(x + width / 2), mm(yp));
    child(prop, 'effects')!.splice(
      0,
      Infinity,
      ...ink(key === 'Sheetfile' ? 1.1 : 1.75, '', key === 'Sheetname'),
    );
  }
  const previous = children(block, 'pin');
  for (const [side, names] of page.ports.entries()) {
    for (const [i, name] of names.entries()) {
      if (!name) continue;
      const px = x + side * width,
        py = y + (rows ? rows(name, side, i) : 5.08 + i * pitch);
      assert.ok(py > y && py < y + height, name + ' ' + page.title);
      const pin = previous.find((t) => val(t) === name);
      const pos = at(px, py, side ? 0 : 180);
      if (pin) {
        child(pin, 'at')!.splice(0, Infinity, ...pos);
        child(pin, 'effects')!.splice(0, Infinity, ...ink(1.27, side ? 'right' : 'left'));
      } else {
        assert.equal(previous.length, 0, name);
        const port = children(page.drawing, 'hierarchical_label').find((t) => val(t) === name);
        assert.ok(port, page.title + ' port ' + name);
        block.push([
          'pin',
          quote(name),
          val(child(port, 'shape')),
          pos,
          identity(uuid(block) + ':pin:' + name),
          ink(1.27, side ? 'right' : 'left'),
        ]);
      }
    }
  }
  assert.equal(children(block, 'pin').length, page.ports.flat().filter(Boolean).length);
}

export function trimSymbols(sheet: SExpr, definitions: SExpr[]) {
  const used = new Set(
    children(sheet, 'symbol').map((t) => val(child(t, 'lib_name') ?? child(t, 'lib_id'))),
  );
  const keep = definitions.filter((d) => used.has(val(d)));
  assert.equal(keep.length, used.size);
  child(sheet, 'lib_symbols')!.splice(1, Infinity, ...keep);
}

// A region can live on the root or on one direct child. Resolve both the
// schematic instance and the matching PCB metadata from that same choice.
export function linkDrawing(root: SExpr, drawing: SExpr, board: SExpr, file: string, page?: Page) {
  const parent = page ? '/' + uuid(page.block) : '';
  const path = '/' + uuid(root) + parent;
  const name = page ? '/' + page.title + '/' : '/';
  const pageSymbols = new Set<string>();
  for (const sym of children(drawing, 'symbol')) {
    const project = child(child(sym, 'instances')!, 'project')!;
    const instance = child(project, 'path')!;
    assert.ok(val(instance).startsWith('/' + uuid(root)));
    instance[1] = quote(path);
    pageSymbols.add(uuid(sym));
  }
  for (const fp of children(board, 'footprint')) {
    const link = child(fp, 'path');
    if (!link || !pageSymbols.has(val(link).split('/').at(-1)!)) continue;
    const symbolId = val(link).split('/').at(-1)!;
    link[1] = quote(parent + '/' + symbolId);
    const property = child(fp, 'sheetname');
    if (property) property[1] = quote(name);
    else fp.push(['sheetname', quote(name)]);
    const sheetfile = child(fp, 'sheetfile');
    if (sheetfile) sheetfile[1] = quote(file);
    else fp.push(['sheetfile', quote(file)]);
  }
}
