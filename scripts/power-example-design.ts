import assert from 'node:assert/strict';
import { child, children, copySExpr, parseSExpr, quote, type SExpr, val } from '../lib/sexpr';
import { nativeIdentity } from '../lib/kicad-project-identity';
import { customPackage, field, print, ref, uuid } from './example-kicad';
import { addSheetPowerFlags } from './example-power-flags';

type Guide = { groups: [string, string[]][] };
export const guides: Record<string, Guide> = {
  'llc-converter': {
    groups: [
      ['Input and precharge', ['J1', 'F1', 'Q3', 'Q4', 'R6', 'D13', 'C1']],
      [
        'Resonant half bridge',
        ['U12', 'U11', 'R56', 'R58', 'Q10', 'Q11', 'C1', 'T1', 'C34', 'C35', 'C36', 'C37'],
      ],
      [
        'Synchronous rectifier',
        [
          'T1',
          'U5',
          'R32',
          'Q8',
          'NT1',
          'U8',
          'R42',
          'Q9',
          'NT2',
          'C20',
          'C21',
          'C22',
          'C23',
          'C24',
          'L2',
          'C11',
          'C13',
          'F3',
          'J5',
        ],
      ],
    ],
  },
  'usb-c-buck-boost': {
    groups: [
      ['PD input', ['J1', 'D1', 'R8', 'C1', 'U1', 'R4', 'R3', 'Q1']],
      [
        'Four-switch bridge',
        [
          'U5',
          'C24',
          'C25',
          'C26',
          'C27',
          'Q2',
          'Q3',
          'L2',
          'Q4',
          'Q5',
          'R25',
          'C29',
          'C30',
          'C31',
          'C32',
        ],
      ],
      ['Output monitor', ['U7', 'R22', 'R23', 'R28', 'R27', 'Q6', 'C38', 'J2']],
    ],
  },
  'bldc-inverter': {
    groups: [
      ['Phase U', ['U4', 'C19', 'C20', 'Q1', 'Q2', 'R3']],
      ['Phase V', ['U5', 'C24', 'C25', 'Q3', 'Q4', 'R6']],
      ['Phase W', ['U6', 'C29', 'C30', 'Q5', 'Q6', 'R9']],
    ],
  },
  'battery-balancer': {
    groups: [
      [
        'Cell inputs',
        [
          'J401',
          'F401',
          'F402',
          'R307',
          'R316',
          'C306',
          'R313',
          'R320',
          'C305',
          'U201',
          'F417',
          'R357',
        ],
      ],
      [
        'Auxiliary converter',
        ['R601', 'C603', 'C604', 'C605', 'U601', 'L601', 'C601', 'C602', 'F601', 'D601'],
      ],
      [
        'Isolated communication',
        ['U201', 'R501', 'R503', 'T501', 'J501', 'R504', 'R506', 'T502', 'J502'],
      ],
    ],
  },
  'dc-electronic-load': {
    groups: [
      ['Load 1', ['J2', 'Q1', 'U1', 'R4', 'R10']],
      ['Load 2', ['J3', 'Q2', 'U3', 'R14', 'R20']],
      ['Control supply', ['J1', 'C1', 'U2']],
    ],
  },
};

const load = 'dc-electronic-load';
const bms = 'battery-balancer';
export const balancerLibrary = 'OpenPE_Balancer';
const mounting = balancerLibrary + ':MountingHole_3.2mm_M3_Pad_Via_0.26';

// The two upstream projects use library names differing only in case.
// Scope the copied packages and point the two generic symbol defaults to
// the same minimal-silkscreen variants already fitted on this board.
export function balancerPackages(root: SExpr) {
  const embedded = child(root, 'lib_symbols');
  const nodes = [
    ...children(root, 'footprint'),
    ...children(root, 'symbol'),
    ...(embedded ? children(embedded, 'symbol') : []),
  ];
  for (const node of nodes) {
    const isFootprint = node[0] === 'footprint';
    const target = isFootprint ? node : field(node, 'Footprint');
    if (!target) continue;
    const index = isFootprint ? 1 : 2;
    const id = val(target, index);
    if (!id.startsWith('custom_footprints:')) continue;
    const name = id.slice('custom_footprints:'.length);
    const useFitted = name === 'L_Wuerth_WE-PD-Robust-7332' || name === 'LTC3639_MSE16-12';
    if (useFitted) assert.ok(!isFootprint, 'Review fitted balancer footprint ' + id);
    target[index] = quote(balancerLibrary + ':' + name + (useFitted ? '_MinimalSilkscreen' : ''));
  }
}
// Keep the exact legacy library drawings and board-specific variations as
// editable project libraries instead of substituting current stock parts.
export function preserveVariants(
  stem: string,
  root: SExpr,
  board: SExpr,
  data: Map<string, string>,
) {
  const library =
    stem === load
      ? 'OpenPE_Load'
      : stem === 'bldc-inverter'
        ? 'OpenPE_Inverter'
        : 'OpenPE_BuckBoost';
  const variants = stem === 'bldc-inverter' ? ['SW1', 'J3', 'J1'] : ['J2', 'J1', 'U4'];
  data.set('fp-lib-table', projectLibrary('fp', library, stem));
  for (const fp of children(board, 'footprint')) {
    if (stem === load ? /^H/.test(ref(fp)) : !variants.includes(ref(fp))) continue;
    const name = val(fp).split(':')[1];
    fp[1] = quote(library + ':' + name);
    for (const n of children(root, 'symbol').filter((n) => ref(n) === ref(fp)))
      field(n, 'Footprint')[2] = fp[1];
    if (!data.has('footprints/' + stem + '.pretty/' + name + '.kicad_mod'))
      customPackage(data, stem, fp);
  }
  if (stem !== load) return;
  const selected = new Set([
    'power:GND',
    'power:VCC',
    'Device:Q_NMOS_GDS',
    'Device:R_Potentiometer',
    'Reference_Voltage:TL431LP',
  ]);
  const symbols: SExpr[] = [];
  for (const item of children(child(root, 'lib_symbols')!, 'symbol')) {
    const id = val(item);
    if (!selected.has(id)) continue;
    const name = id.split(':')[1];
    const source = copySExpr(item);
    source[1] = quote(name);
    symbols.push(source);
    item[1] = quote('Load:' + name);
    for (const n of children(root, 'symbol')) {
      const link = child(n, 'lib_id')!;
      if (val(link) === id) link[1] = item[1];
    }
  }
  assert.equal(symbols.length, selected.size);
  data.set('sym-lib-table', projectLibrary('sym', 'Load', stem));
  data.set(
    'symbols/' + stem + '.kicad_sym',
    print([
      'kicad_symbol_lib',
      ['version', '20251024'],
      ['generator', quote('openpe')],
      ...symbols,
    ]),
  );
}
export function projectLibrary(kind: 'sym' | 'fp', library: string, stem: string) {
  return print([
    kind + '_lib_table',
    ['version', '7'],
    [
      'lib',
      ['name', quote(library)],
      ['type', quote('KiCad')],
      [
        'uri',
        quote(
          '${KIPRJMOD}/' +
            (kind === 'sym' ? 'symbols/' + stem + '.kicad_sym' : 'footprints/' + stem + '.pretty'),
        ),
      ],
      ['options', '""'],
      ['descr', quote('Project library')],
    ],
  ]);
}

export function titleBlock(n: SExpr, title: string) {
  const block = child(n, 'title_block');
  if (block) {
    const field = child(block, 'title');
    if (field && val(field) !== '${BOARD_TITLE}') field[1] = quote(title);
  } else n.splice(n.indexOf(child(n, 'paper')!) + 1, 0, ['title_block', ['title', quote(title)]]);
}

export function prepareSheet(sheet: SExpr, stem: string, title: string, isRoot: boolean) {
  const stable = (key: string) => nativeIdentity(stem + ':' + key);
  if (stem === bms) balancerPackages(sheet);
  if (isRoot) titleBlock(sheet, title);
  const paper = child(sheet, 'paper');
  if (paper) sheet.splice(sheet.indexOf(paper), 1);
  for (const node of [...children(sheet, 'symbol'), ...children(sheet, 'sheet')]) {
    const instance = child(node, 'instances');
    if (instance) for (const project of children(instance, 'project')) project[1] = quote(stem);
    if (stem === bms && node[0] === 'symbol' && /^H[1-4]$/.test(ref(node)))
      field(node, 'Footprint')[2] = quote(mounting);
  }
  if (!isRoot) return;
  const note = (text: string, x: number, y: number, size: number) => {
    sheet.push([
      'text',
      quote(text),
      ['exclude_from_sim', 'no'],
      ['at', String(x), String(y), '0'],
      [
        'effects',
        ['font', ['size', String(size), String(size)], ['bold', 'yes']],
        ['justify', 'left'],
      ],
      ['uuid', quote(stable('note:' + text))],
    ]);
  };
  if (stem === load) {
    for (const [name, x1, y1, x2, y2] of [
      ['01   LOAD 1', 20.32, 27.94, 118.11, 76.2],
      ['02   LOAD 2', 20.32, 77.47, 118.11, 124.46],
      ['03   TERMINALS', 127, 27.94, 177.8, 76.2],
      ['04   CONTROL SUPPLY', 127, 77.47, 177.8, 124.46],
      ['05   MOUNTING', 186.69, 27.94, 226.06, 76.2],
    ] as const) {
      note(name, +(x1 + 2.54).toFixed(2), +(y1 + 2.54).toFixed(2), 1.27);
      sheet.push([
        'rectangle',
        ['start', String(x1), String(y1)],
        ['end', String(x2), String(y2)],
        ['stroke', ['width', '0.2'], ['type', 'dash']],
        ['fill', ['type', 'none']],
        ['uuid', quote(stable('frame:' + name))],
      ]);
    }
    note('R4 and R14 set independent currents.', 20.32, 132.08, 1.52);
    note('Verify MOSFET safe operating area and cooling before use.', 20.32, 138.43, 1.27);
  } else if (stem !== bms && stem !== 'llc-converter') {
    // The pinned sheets use a grey custom stroke. Retain the actual section
    // geometry, dash and weight using the editor's theme-aware stroke.
    for (const shape of children(sheet, 'rectangle')) {
      const stroke = child(shape, 'stroke')!,
        color = child(stroke, 'color');
      if (color) {
        assert.deepEqual(color.slice(1), ['72', '72', '72', '1']);
        stroke.splice(stroke.indexOf(color), 1);
      }
    }
  }
}

// KiCad 6 stored unit numbers in the root symbol_instances table. Its native
// upgrade can emit unit 1 for every LM358 section and omit the instance paths.
export function restoreLoadUnits(sheet: SExpr, original: string) {
  const instances = child(parseSExpr(original), 'symbol_instances')!;
  const byId = new Map(children(instances, 'path').map((n) => [val(n).slice(1), n]));
  assert.equal(byId.size, children(sheet, 'symbol').length);
  for (const symbol of children(sheet, 'symbol')) {
    const info = byId.get(uuid(symbol))!;
    assert.equal(val(child(info, 'reference')), ref(symbol));
    const unit = val(child(info, 'unit'));
    child(symbol, 'unit')![1] = unit;
    const previous = child(symbol, 'instances');
    if (previous) symbol.splice(symbol.indexOf(previous), 1);
    symbol.push([
      'instances',
      [
        'project',
        quote(load),
        ['path', quote('/' + uuid(sheet)), ['reference', quote(ref(symbol))], ['unit', unit]],
      ],
    ]);
  }
  if (!child(sheet, 'sheet_instances'))
    sheet.push(['sheet_instances', ['path', '"/"', ['page', '"1"']]]);
  addSheetPowerFlags((key) => nativeIdentity(load + ':' + key), sheet, uuid(sheet), [
    ['VCC', 196.85, 93.98],
    ['GND', 218.44, 93.98],
  ]);
}

// Replace only UUIDs created during the native upgrade. Group membership must
// be rewritten with the same map as its graphics.
export function stableUpgrade(source: string, upgraded: string, kind: string, stem: string) {
  const old = new Set(source.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g));
  const map = new Map<string, string>();
  for (const [, id] of upgraded.matchAll(/\(uuid "([0-9a-f-]+)"\)/g))
    if (!old.has(id) && !map.has(id))
      map.set(id, nativeIdentity(stem + ':upgrade:' + kind + ':' + map.size));
  return upgraded.replace(
    /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g,
    (id) => map.get(id) ?? id,
  );
}

export function adaptLoad(board: SExpr, sheet: SExpr) {
  const names: Record<string, string> = {
    'C2-Pad2': 'U1-K',
    'C3-Pad1': 'U2A--',
    'C4-Pad2': 'U3-K',
    'C5-Pad1': 'U2B--',
    'Q1-Pad1': 'Q1-G',
    'Q1-Pad3': 'Q1-S',
    'Q2-Pad1': 'Q2-G',
    'Q2-Pad3': 'Q2-S',
    'R5-Pad2': 'U2A-+',
    'R15-Pad2': 'U2B-+',
  };
  const symbols = new Map(children(sheet, 'symbol').map((s) => [ref(s), s]));
  for (const fp of children(board, 'footprint')) {
    const reference = ref(fp),
      symbol = symbols.get(reference)!;
    for (const key of ['Value', 'Datasheet']) field(fp, key)[2] = field(symbol, key)[2];
    for (const item of [...children(fp, 'fp_rect'), ...children(fp, 'fp_line')]) {
      const layer = val(child(item, 'layer'));
      for (const pt of [child(item, 'start')!, child(item, 'end')!]) {
        if (['U1', 'U3'].includes(reference) && layer === 'F.CrtYd' && pt[1] === '-1.45')
          pt[1] = '-1.46';
        if (!reference.startsWith('J')) continue;
        // J2, J1 and J3 abut. The assembled fab outlines are disjoint.
        if (layer === 'F.CrtYd') {
          if (pt[1] === '-2.794') pt[1] = '-2.52';
          if (pt[1] === '7.8232') pt[1] = '7.57';
        }
        if (layer === 'F.SilkS') {
          if (pt[1] === '-2.52') pt[1] = '-2.32';
          if (pt[1] === '7.56') pt[1] = '7.36';
        }
      }
    }
  }
  function visit(n: SExpr) {
    if (n[0] === 'net') {
      const key = val(n).match(/^Net-\(([^)]+)\)$/)?.[1];
      if (key && names[key]) n[1] = quote('Net-(' + names[key] + ')');
    }
    for (const item of n) if (Array.isArray(item)) visit(item);
  }
  visit(board);
  for (const text of children(board, 'gr_text')) {
    if (!/^L[+-]/.test(val(text))) continue;
    const channel = Number(val(child(text, 'at'))) < 95 ? '1' : '2';
    text[1] = quote('L' + channel + val(text).trim().slice(-1));
  }
}

// Both the installed board and the portable project library use the
// manufacturer's finished-hole diameter. All pad centres and copper stay put.
export function fitDatamateContacts(fp: SExpr) {
  const name = val(fp).split(':').at(-1)!;
  if (!name.startsWith('Harwin_Datamate_M80-')) return;
  const count = /^Harwin_Datamate_M80-(5001642|5002042|5T10442MC)_2x(08|10|02)_/.exec(name);
  assert.ok(count, name);
  const contacts = children(fp, 'pad');
  assert.equal(contacts.length, 2 * Number(count[2]));
  for (const contact of contacts) {
    const drill = child(contact, 'drill')!;
    assert.equal(val(drill), '0.9');
    drill[1] = '0.7';
  }
  const description = child(fp, 'descr')!;
  assert.match(val(description), /Contact holes 0\.90mm/);
  description[1] = quote(val(description).replace('Contact holes 0.90mm', 'Contact holes 0.70mm'));
}

export function adaptMount(fp: SExpr) {
  fp[1] = quote(mounting);
  assert.equal(children(fp, 'pad').length, 9);
  for (const pad of children(fp, 'pad')) {
    assert.equal(val(pad), '1');
    // Nine pads share the one plated annulus and are one isolated node.
    child(pad, 'net')![1] = quote('unconnected-(' + ref(fp) + '-Pad1)');
    const size = child(pad, 'size')!;
    if (val(child(pad, 'drill')) === '0.5') {
      assert.equal(val(size), '0.8');
      size[1] = size[2] = '1.02';
    }
  }
}
