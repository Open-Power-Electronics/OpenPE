import { prepareBoardRoutes } from '../shared/board-routes';
import { organizeDrawing } from './sheet-layout';
import { routeMonitorInputs } from './battery-balancer-sheets';
import { routePanel } from '../shared/routing';
import { featuredFinish } from '../shared/finishes';
import assert from 'node:assert/strict';
import { child, children, parseSExpr, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, print, ref, uuid } from '../shared/kicad';
import {
  bounds,
  coord,
  featuredId,
  linkDrawing,
  moveElement,
  newPage,
  nodes,
  section,
  point,
  setPageGeometry,
  signal,
  trimSymbols,
  vertices,
  wire,
  type Page,
  type Ports,
  type XY,
} from './drawings';
import { bindPowerModels } from './spice-bindings';
import { assignPowerParts } from './sourcing';
import { stackBench, benchNetNames } from './testbench';
import { plans } from './sheet-plans';
import { flybackSheet, mountingPanel, pfcSheet } from './frames';
import { portsFor, splitSheets } from './subsheets';

type Sheets = Map<string, SExpr>;
const clear = (tree: SExpr) => {
  for (const t of nodes(tree)) tree.splice(tree.indexOf(t), 1);
};
const remove = (tree: SExpr, t: SExpr) => {
  assert.ok(tree.includes(t));
  tree.splice(tree.indexOf(t), 1);
};
function takeSheet(owner: SExpr, page: Page) {
  const existing = children(owner, 'sheet').find(
    (n) => val(field(n, 'Sheetfile'), 2) === page.file,
  )!;
  assert.ok(existing, page.file);
  child(page.block, 'uuid')![1] = quote(uuid(existing));
  return existing;
}
function position(page: Page) {
  const [x, y] = bounds(page.drawing);
  const dx = 1.27 * Math.round((25.4 - x) / 1.27),
    dy = 1.27 * Math.round((59.69 - y) / 1.27);
  for (const t of nodes(page.drawing)) moveElement(t, dx, dy);
}

function boostPfc(root: SExpr, sheets: Sheets) {
  const stem = 'boost-pfc',
    id = featuredId(stem),
    plan = plans[stem];
  const pages = plan.pages.map((item, k) =>
    newPage(root, stem, k + 2, item.title, item.filename, item.ports),
  );
  const [ac, rect, boost, sense, mcu, io] = pages;
  for (const p of [rect, boost, mcu, io]) {
    p.drawing = sheets.get(p.file)!;
    assert.ok(p.drawing, p.file);
  }

  // The original AC input also supplied the two sheet pins and the return symbol.
  // Keep the tap junctions at J1. The final join turns each port into a net label.
  const j10 = children(root, 'symbol').find((s) => ref(s) === 'J10')!;
  for (const t of nodes(root)) {
    if (t[0] === 'text' || t[0] === 'sheet' || t === j10) continue;
    if (t[0] === 'label' && ['L', 'N'].includes(val(t))) {
      // The line terminal and the flag share one sheet port. A label in
      // the middle of the adjacent J1 leads would cover its neighbour.
      if (point(t)[1] > 60) continue;
      t[0] = 'hierarchical_label';
      t.push(['shape', 'output']);
      child(child(t, 'effects')!, 'justify')!.splice(2);
      child(t, 'at')![3] = '180';
      child(child(t, 'effects')!, 'justify')![1] = 'right';
    }
    if (t[0] === 'junction' && point(t)[1] === 72.39 && point(t)[0] === 147.32) continue;
    if (t[0] === 'wire') {
      const [a, b] = vertices(t).map(coord);
      if (Math.max(a[1], b[1]) >= 80 || Math.max(a[0], b[0]) > 160) continue;
      if (a[1] === b[1] && a[1] === 72.39 && Math.min(a[0], b[0]) > 130) continue;
    }
    ac.drawing.push(t);
  }
  for (const [name, y] of [
    ['L', 72.39],
    ['N', 69.85],
  ] as const)
    ac.drawing.push(
      signal(id + ':line:' + name, 'hierarchical_label', name, 114.3, y, 1, 'output'),
    );
  ac.drawing.push(
    wire(id + ':return', 147.32, 72.39, 152.4, 72.39),
    wire(id + ':ref', 152.4, 72.39, 158.75, 72.39),
    signal(id + ':return', 'hierarchical_label', 'GND_311V', 158.75, 72.39, 1, 'input'),
  );
  for (const pin of children(rect.drawing, 'hierarchical_label')) {
    const rename: Record<string, string> = { AC1_IN: 'L', AC2_IN: 'N' };
    if (rename[val(pin)]) pin[1] = quote(rename[val(pin)]);
  }

  // Isolate only electrically disjoint drawing regions. Gate and divider
  // labels must connect across the two frames.
  const area = ([x, y]: XY) =>
    x < 224 && y < 86 ? 'power' : x > 233 && y < 102 ? 'support' : 'feedback';
  for (const t of nodes(boost.drawing)) {
    const xy = t[0] === 'wire' ? vertices(t).map(coord) : [point(t)];
    const role = area(xy[0]);
    assert.ok(xy.every((p) => area(p) === role));
    const power = role === 'power';
    if (!power) {
      remove(boost.drawing, t);
      if (role === 'support') moveElement(t, -38.1, 151.13);
      sense.drawing.push(t);
    }
    if (t[0] === 'label' && ['VIN_RAW', 'VOUT_RAW', 'GATE_BOOST'].includes(val(t))) {
      t[0] = 'hierarchical_label';
      t.push(['shape', (val(t) === 'GATE_BOOST') === power ? 'input' : 'output']);
      const at = child(t, 'at')!;
      at[3] = at[3] === '180' ? '0' : '180';
      child(child(t, 'effects')!, 'justify')!.splice(1, 2, at[3] === '0' ? 'left' : 'right');
    }
    if (t[0] === 'hierarchical_label' && val(t) === 'GND_380V' && !power)
      child(t, 'shape')![1] = 'input';
  }
  // End the two short signal leads before the neighbouring dividers.
  for (const [name, dx] of [
    ['GATE_BOOST', 12.7],
    ['VIN_RAW', -5.08],
  ] as const) {
    const port = children(boost.drawing, 'hierarchical_label').find((t) => val(t) === name)!;
    const [x, y] = point(port);
    const ends = children(boost.drawing, 'wire')
      .flatMap(vertices)
      .filter((a) => coord(a)[0] === x && coord(a)[1] === y);
    assert.equal(ends.length, 1, name);
    moveElement(port, dx, 0);
    ends[0][1] = child(port, 'at')![1];
  }
  // Keep the original left/right alignment and a full 2.67 mm line pitch.
  for (const symbol of children(sense.drawing, 'symbol')) {
    if (!['R7', 'R8', 'U2', 'C4', 'C5', 'C6', 'C7', 'C8'].includes(ref(symbol))) continue;
    const at = child(field(symbol, 'Reference'), 'at')!;
    at[2] = (Number(at[2]) - 0.635).toFixed(3);
  }
  // Bring J10 next to the bus. Both wires use the existing pin ends of
  // the terminal rather than a second alias of the high-voltage output.
  moveElement(j10, 44.45, -16.51);
  boost.drawing.push(
    j10,
    wire(id + ':out+', 236.22, 53.34, 248.92, 53.34),
    wire(id + ':out-', 236.22, 55.88, 248.92, 55.88),
    signal(id + ':out+', 'hierarchical_label', 'DC_380V', 236.22, 53.34, 0, 'output'),
    signal(id + ':out-', 'hierarchical_label', 'GND_380V', 236.22, 55.88, 0, 'output'),
  );

  // The two socket rows retain their GPIO names. The six controller
  // links use the same net labels in both frames.
  const prev = child(mcu.drawing, 'sheet')!;
  for (const pin of children(prev, 'pin')) {
    const gpio = children(mcu.drawing, 'label').find((l) => val(l) === val(pin))!;
    const [x, y] = point(gpio);
    remove(mcu.drawing, gpio);
    const kind = pin[2] === 'input' ? 'output' : pin[2] === 'output' ? 'input' : 'bidirectional';
    mcu.drawing.push(signal(uuid(pin), 'hierarchical_label', val(pin), x, y, 0, kind));
  }
  remove(mcu.drawing, prev);
  const lib = (sheet: SExpr) => children(child(sheet, 'lib_symbols')!, 'symbol');
  const supply = lib(root),
    stage = lib(boost.drawing);
  trimSymbols(ac.drawing, supply);
  trimSymbols(sense.drawing, stage);
  const jack = val(child(j10, 'lib_id'));
  trimSymbols(boost.drawing, [...stage, ...supply.filter((t) => val(t) === jack)]);
  clear(root);
  trimSymbols(root, []);
  return pfcSheet(root, pages);
}

function battery(root: SExpr, sheets: Sheets) {
  const stem = 'battery-balancer';
  const cells = Array.from({ length: 15 }, (_, i) => 'cell' + (15 - i));
  const bank = Array.from({ length: 17 }, (_, i) => ['VC' + (16 - i), 'CB' + (16 - i)]).flat();
  const com = ['COMHP', 'COMHN', 'COMLP', 'COMLN'];
  const overview: [string, string, Ports][] = [
    ['Cell inputs', 'cells', [['+BATT'], cells]],
    ['Balancing', 'balance', [cells, bank]],
    ['Battery monitor', 'bq79616', [bank, [...com, '+8V8']]],
    ['Isolated link', 'com', [com, []]],
    ['Auxiliary supply', 'batterypositive_to_8V8', [['+BATT'], ['+8V8']]],
  ];
  const pages = overview.map(([name, file, ports], i) => {
    const page = newPage(root, stem, i + 2, name, file + '.kicad_sch', ports);
    page.drawing = sheets.get(page.file)!;
    const previous = takeSheet(root, page);
    const pins = children(previous, 'pin')
      .map((t) => val(t))
      .sort();
    assert.deepEqual(
      pins,
      ports
        .flat()
        .filter((name) => !name.startsWith('+'))
        .sort(),
    );
    position(page);
    if (file !== 'cells') routePanel(file, nodes(page.drawing));
    if (file === 'com') {
      for (const note of children(page.drawing, 'text'))
        if (/^COM[HL] interface/.test(val(note))) remove(page.drawing, note);
    }
    if (file === 'batterypositive_to_8V8') {
      const [note] = children(page.drawing, 'text');
      note[1] = quote('OTP only   /   11.1 V\n180 kΩ ∥ 620 kΩ');
    }
    if (file === 'bq79616') routeMonitorInputs(page.drawing);
    portsFor(stem, page);
    return page;
  });
  clear(root);
  root.push(
    ...section(stem, '1. CELL INPUTS + MONITORING', 6 * 1.27, 8 * 1.27, 247 * 1.27, 111 * 1.27),
  );
  const layout = [
    [30.48, 22.86, 52.07, 53.34],
    [100.33, 22.86, 54.61, 107.95],
    [177.8, 22.86, 54.61, 107.95],
    [252.73, 22.86, 53.34, 33.02],
    [30.48, 97.79, 52.07, 33.02],
  ];
  // The two wires in each pair always pass through the same horizontal band.
  // Leave a larger gap at the 8/9 boundary so the banks remain easy to trace.
  const grouped = new Map<string, SExpr[]>();
  for (const [i, page] of pages.entries()) {
    const [x, y, width, height] = layout[i];
    const offset = (name: string, _side: number, j: number) => {
      if (name.startsWith('cell')) return 5.08 + 2.54 * j + (j >= 7 ? 3.81 : 0);
      if (bank.includes(name))
        return 5.08 + j * 2.54 + Math.floor(j / 4) * 1.27 + (j >= 16 ? 3.81 : 0);
      if (com.includes(name)) return 7.62 + j * 5.08 + (j >= 2 ? 5.08 : 0);
      if (name === '+8V8' && i === 2) return 83.82;
      return 11.43;
    };
    setPageGeometry(page, x, y, width, height, 3.81, offset);
    root.push(page.block);
    for (const pin of children(page.block, 'pin')) {
      const name = val(pin),
        [px, py] = point(pin);
      if (name.startsWith('+')) {
        const dir = px === x ? -1 : 1;
        root.push(
          wire(uuid(pin), px, py, px + dir * 6.35, py),
          signal(uuid(pin), 'global_label', name, px + dir * 6.35, py, dir === 1 ? 1 : 0),
        );
      } else grouped.set(name, [...(grouped.get(name) ?? []), pin]);
    }
  }
  for (const [key, pins] of grouped) {
    assert.equal(pins.length, 2, key);
    const [[x, y], [end, y2]] = pins.map(point);
    assert.equal(y, y2);
    root.push(wire(uuid(pins[0]), x, y, end, y));
  }
  assert.equal(grouped.size, 53);
  mountingPanel(root, sheets.get('mechanical.kicad_sch')!);
  stackBench(root, pages);
  return pages;
}

// Every renamed path below is a KiCad net name, including the leading '/'.
// Scope changes must follow the pads into every track, via, saved fill and
// net-class selector. No change to a physical pin group is permitted.
export function scopeNets(
  stem: string,
  board: SExpr,
  settings: { net_settings?: { netclass_patterns?: { pattern: string }[] } },
) {
  const exact = benchNetNames(stem);
  const prefixes: Record<string, string> = {};
  switch (stem) {
    case 'emc-flyback':
      for (const name of 'FP VF YN LEDP VD RG1 RG2 RG3 SEC CLAMP SNA SNS HSY SNB LEDS OPTA FBK REF FBC RTCT ISENSE VREF PSY1 PSY2'.split(
        ' ',
      ))
        exact[name] = '/' + name;
      exact.AUX_A = 'unconnected-(T1-AUX_dot-Pad5)';
      exact.AUX_B = 'unconnected-(T1-AUX-Pad6)';
      break;
    case 'llc-converter':
      for (const ref of ['D8', 'D15', 'D16']) {
        exact['Net-(' + ref + '-A1)'] = 'Net-(' + ref + '-K)';
        if (ref !== 'D8') exact['Net-(' + ref + '-A2)'] = 'Net-(' + ref + '-A)';
      }
      Object.assign(exact, {
        '/Synchronous Rectification/3': '/SEC_3',
        '/Synchronous Rectification/5': '/SEC_5',
        '/HB_out': '/Resonant stage/HB_out',
        '/UVP': '/LLC control/UVP',
        '/OVP': '/LLC control/OVP',
        '/OTP_OFF': '/Bias and protection/OTP_OFF',
        '/OTP_FAN': '/Bias and protection/OTP_FAN',
      });
      break;
    case 'battery-balancer':
      Object.assign(prefixes, {
        '/balance/': '/Balancing/',
        '/bq79616/': '/Battery monitor/',
        '/com/': '/Isolated link/',
      });
      break;
    case 'boost-pfc':
      Object.assign(exact, {
        '/PFC/ENABLE': '/ENABLE',
        '/PFC/RESET_OC': '/RESET_OC',
        '/PFC/INDUCTOR_OUT': '/INDUCTOR_OUT',
        '/PFC/DC_380V': 'DC_380V',
        '/L': 'L',
        '/N': 'N',
        '/Low Frequency Rectifier/DC_311V': 'DC_311V',
      });
      for (const key of ['VIN_RAW', 'VOUT_RAW', 'GATE_BOOST', 'GND_380V'])
        exact['/PFC/' + key] = key;
      for (const [gpio, name] of Object.entries(plans[stem].functions!))
        exact['/MCU/' + gpio] = name;
      for (const name of plans[stem].pages[5].ports[0]) exact['/MCU/' + name] = name;
      break;
    default:
      return;
  }
  const keys = Object.keys(prefixes);
  const update = (name: string) => {
    const prefix = keys.find((k) => name.startsWith(k));
    return exact[name] ?? (prefix ? prefixes[prefix] + name.slice(prefix.length) : name);
  };
  const changed = new Set<string>();
  const visit = (node: SExpr) => {
    if (node[0] === 'net') {
      const name = val(node),
        next = update(name);
      if (name !== next) {
        changed.add(name);
        node[1] = quote(next);
      }
    }
    for (const item of node) if (Array.isArray(item)) visit(item);
  };
  visit(board);
  for (const key of Object.keys(exact)) assert.ok(changed.has(key), key);
  for (const k of keys)
    assert.ok(
      [...changed].some((n) => n.startsWith(k)),
      k,
    );
  for (const selector of settings.net_settings?.netclass_patterns ?? [])
    selector.pattern = update(selector.pattern);
}

// A single-frame child already has its page number and sheet name in the
// header. Identify the circuit inside the frame by its parts or signal path.
const childCaptions: Record<string, string> = {
  'Cell inputs': 'CELL CONNECTORS + FUSE BANKS',
  Balancing: '16 PASSIVE BALANCING CHANNELS',
  'Battery monitor': 'U201 CELL SENSE + TEMPERATURE INPUTS',
  'Isolated link': 'J501 / J502   /   ISOLATED DIFFERENTIAL PAIRS',
  'Auxiliary supply': 'U601 + L601   /   8.8 V SUPPLY',
  'Input and precharge': 'J1 + F1   /   PRECHARGE AND BYPASS',
  'Resonant stage': 'HALF BRIDGE + RESONANT TANK + OUTPUT FILTER',
  'Synchronous Rectification': 'T1 SECONDARY   /   Q8 + Q9',
  'LLC control': 'U12 OSCILLATOR + FEEDBACK',
  'Bias and protection': 'AUXILIARY RAILS + TEMPERATURE PROTECTION',
  'Harness and winding': 'CABLE ASSEMBLIES + T1 WINDING DATA',
};

// All six project generators enter here after pin, model and package changes.
// Page names, the hierarchy table, board paths and copper net names are a unit.
export function preparePowerDesign(
  stem: string,
  title: string,
  data: Map<string, string>,
  board: SExpr,
) {
  const design = stem + '.kicad_sch',
    entry = stem + '.kicad_pro';
  const root = parseSExpr(data.get(design)!);
  child(child(root, 'title_block')!, 'title')![1] = quote(title);
  const sheets = new Map(
    [...data]
      .filter(([name]) => name.endsWith('.kicad_sch') && name !== design)
      .map(([name, value]) => [name, parseSExpr(value)]),
  );
  const pages =
    stem === 'emc-flyback'
      ? flybackSheet(root)
      : stem === 'boost-pfc'
        ? boostPfc(root, sheets)
        : stem === 'battery-balancer'
          ? battery(root, sheets)
          : splitSheets(stem, title, root, sheets.get('Synchronous Rectification.kicad_sch'));
  // Bind after the final placement. A framed circuit has only root paths,
  // and a retained child must use the same path rules as a new one.
  linkDrawing(root, root, board, design);
  for (const page of pages) {
    const file = 'sheets/' + page.file;
    field(page.block, 'Sheetfile')[2] = quote(file);
    linkDrawing(root, page.drawing, board, file, page);
  }
  const settings = JSON.parse(data.get(entry)!);
  settings.text_variables.OPENPE_ASSEMBLY_MASK_COLOR = featuredFinish(stem).mask;
  scopeNets(stem, board, settings);
  settings.sheets = [[uuid(root), stem], ...pages.map((t) => [uuid(t.block), t.title])];
  // Keep the hierarchy electrical. Group each child circuit in an editable
  // frame, including its port leads. The USB sheets already have local sections.
  for (const page of pages) {
    const block = child(page.drawing, 'title_block')!;
    const name = child(block, 'title');
    if (name) name[1] = quote(page.title);
    else block.push(['title', quote(page.title)]);
    if (children(page.drawing, 'rectangle').length) continue;
    assert.ok(Object.hasOwn(childCaptions, page.title), page.file);
    const [left, top, right, bottom] = bounds(page.drawing);
    const floor = (value: number) => Math.floor(value / 1.27 + 1e-6) * 1.27;
    page.drawing.push(
      ...section(
        uuid(page.drawing),
        childCaptions[page.title],
        floor(left) - (page.file === 'precharge.kicad_sch' ? 19.05 : 12.7),
        floor(top) - 10.16,
        right + 12.7,
        bottom + 6.35,
      ),
    );
  }
  prepareBoardRoutes(board, stem);
  organizeDrawing(stem, title, root, pages);
  const drawings = [{ title, drawing: root }, ...pages];
  const sourcing = assignPowerParts(stem, drawings, board);
  if (stem !== 'emc-flyback') bindPowerModels(stem, drawings, board, settings);
  data.set(entry, JSON.stringify(settings, null, 2) + '\n');
  data.set(design, print(root));
  for (const name of sheets.keys()) {
    assert.ok(
      pages.some((t) => t.file === name) ||
        stem === 'boost-pfc' ||
        (stem === 'battery-balancer' && name === 'mechanical.kicad_sch'),
      name,
    );
    data.delete(name);
  }
  for (const page of pages) data.set('sheets/' + page.file, print(page.drawing));
  return sourcing;
}
