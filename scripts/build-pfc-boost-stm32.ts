import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { emptyCircuit, materializedCircuitTree } from '../lib/circuit';
import { projectFromNativeFiles, setProjectComponentTags } from '../lib/kicad-project';
import { nativeIdentity } from '../lib/kicad-project-identity';
import { ProjectCore } from '../core/project-core';
import type { RuleCheckResult } from '../lib/design-rule-checks';
import {
  child,
  children,
  copySExpr,
  parseSExpr,
  quote,
  type SExpr,
  val,
  writeSExpr,
} from '../lib/sexpr';
import manifest from '../resources/example-catalog/sources/pfc-boost-stm32/manifest.json';
import { pfcEnclosure } from './pfc-boost-stm32-model-cad';
import { withModelCad } from '../lib/model-cad';
import { serializeProject, projectNativeFiles } from '../lib/project';
import { runModelCadStep } from '../server/model-cad-kernel.mjs';
import { bluePillStep, moduleName } from './blue-pill-step';
import { writeHomeExampleNativeFiles, writeExampleFile } from './example-native-files';
import { addLabeledPowerFlag } from './example-power-flags';
import { pfcModelName, portableModelCatalog, moduleHash } from './pfc-boost-stm32-models';

const stem = 'pfc-boost-stm32';
const source = 'resources/example-catalog/sources/' + stem;
const target = 'examples/' + stem;
const scratch = path.resolve('test-results', stem, 'build');
const licenses = 'public/licenses/' + stem;
const entry = stem + '.kicad_pro';
const stable = (key: string) => nativeIdentity(stem + ':' + key);
const field = (n: SExpr, name: string) => children(n, 'property').find((p) => val(p) === name)!;
const ref = (n: SExpr) => val(field(n, 'Reference'), 2);
const uuid = (n: SExpr) => val(child(n, 'uuid'));
const omit = (n: SExpr, names: string[]) =>
  n.filter((x) => !Array.isArray(x) || !names.includes(String(x[0])));
const print = (n: SExpr) => writeSExpr(n) + '\n';
const pinned = new Map<string, Buffer>();
for (const [file, hash] of Object.entries(manifest.files)) {
  const bytes = await readFile(path.join(source, file));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, file);
  pinned.set(file, bytes);
}
const hardware = (name: string) => pinned.get('hardware/' + name)!.toString('utf8');
const read = (name: string) => parseSExpr(hardware(name));
const data = new Map<string, string>();
const assets = new Map<string, Buffer>();
const localSignals = new Set(['ENABLE', 'RESET_OC']);
const unpopulated = new Set(['C3', 'C20', 'C21', 'C22', 'C27', 'R2', 'R22', 'R37']);

// Keep the two sides of each native link identical, including the original DNP choices.
function describe(n: SExpr) {
  const id = ref(n),
    value = field(n, 'Value'),
    old = val(value, 2);
  const pcb = n[0] === 'footprint';
  const dnp = pcb ? !!child(n, 'attr')?.includes('dnp') : val(child(n, 'dnp')) === 'yes';
  assert.equal(dnp, unpopulated.has(id), id);
  const [nominal, rating] = old.split('/');
  const ratings =
    rating ||
    (['K1', 'K2'].includes(id) ? 'Upstream: Rele 5V. Coil wired to +12V. Verify before use.' : '');
  if (dnp) value[2] = quote('DNP');
  else if (['K1', 'K2'].includes(id)) value[2] = quote('SPDT');
  else if (/^([RCL])\d+$/.test(id))
    value[2] = quote(
      nominal
        .replace(' ', '')
        .replace(/^(\d+)k(\d+)$/, '$1.$2k')
        .replace('0R1', '0.1R'),
    );
  if (ratings) {
    const spec = copySExpr(value);
    spec[1] = quote('Specifications');
    spec[2] = quote(ratings);
    if (pcb) child(spec, 'uuid')![1] = quote(stable(id + ':spec'));
    if (!child(spec, 'hide')) spec.push(['hide', 'yes']);
    n.push(spec);
  }
}

function annotation(n: SExpr, label: string, x: number, y: number, size = 1.5) {
  n.push([
    'text',
    quote(label),
    ['exclude_from_sim', 'no'],
    ['at', String(x), String(y), '0'],
    ['effects', ['font', ['size', String(size), String(size)]], ['justify', 'left', 'top']],
    ['uuid', quote(stable('note:' + x + ':' + y))],
  ]);
}

function flags(n: SExpr, instance: string, rails: [string, number, number][]) {
  const circuit = emptyCircuit();
  circuit.id = instance;
  for (const [rail, x, y] of rails) {
    const flag = addLabeledPowerFlag(circuit, rail, { x, y }, stable);
    flag.ref = '#FLG0' + (rail === 'L' ? '101' : rail === 'N' ? '102' : '103');
  }
  const tree = materializedCircuitTree(circuit);
  child(n, 'lib_symbols')!.push(...children(child(tree, 'lib_symbols')!, 'symbol'));
  for (const flag of children(tree, 'symbol')) {
    const position = child(flag, 'at')!;
    child(field(flag, 'Value'), 'at')![2] = String(+(Number(position[2]) - 4.445).toFixed(3));
  }
  for (const label of children(tree, 'label')) {
    if (val(label) === 'driver') continue;
    const position = child(label, 'at')!;
    const end = position.slice(1, 3);
    position[1] = String(+(Number(position[1]) - 5.08).toFixed(2));
    n.push(label, [
      'wire',
      ['pts', ['xy', ...position.slice(1, 3)], ['xy', ...end]],
      ['stroke', ['width', '0'], ['type', 'default']],
      ['uuid', quote(stable('flag-wire:' + val(label)))],
    ]);
  }
  n.push(...children(tree, 'symbol'));
}

const root = read('power-supply.kicad_sch');
const sheets = children(root, 'sheet');
const block = (name: string) => sheets.find((n) => val(children(n, 'property')[0], 2) === name)!;
const mcu = block('MCU');
for (const [i, name] of ['Low Frequency Rectifier', 'PFC', 'MCU'].entries()) {
  const project = child(child(block(name), 'instances')!, 'project')!;
  child(child(project, 'path')!, 'page')![1] = quote(String(i + 2));
}
child(mcu, 'size')![2] = '25.4';
child(children(mcu, 'property')[1], 'at')![2] = '104.7246';
for (const pin of children(mcu, 'pin'))
  if (localSignals.has(val(pin)) || val(pin).endsWith('_80V')) mcu.splice(mcu.indexOf(pin), 1);

// J15 and its 80 V port pair have no corresponding PCB or controller connections.
const overview = root.filter((n) => {
  if (!Array.isArray(n)) return true;
  if (n[0] === 'wire') return children(child(n, 'pts')!, 'xy').every((p) => Number(p[2]) < 125);
  return n[0] !== 'symbol' || !['J15', '#PWR014', '#PWR019'].includes(ref(n));
});
const library = child(overview, 'lib_symbols')!;
library.splice(
  library.indexOf(
    children(library, 'symbol').find((s) => val(s) === 'Connector_Generic:Conn_01x04')!,
  ),
  1,
);
flags(overview, uuid(root), [
  ['L', 82.55, 53.34],
  ['N', 96.52, 53.34],
]);
annotation(overview, 'PFC BOOST   /   STM32', 71.12, 19.05, 3);
annotation(overview, '01    AC INPUT & BIAS', 71.12, 33.02);
annotation(overview, '02    BOOST OUTPUT', 184.15, 49.53);
annotation(overview, '03    CONTROL & FEEDBACK', 71.12, 116.84);
annotation(
  overview,
  'J5 / J7    STM32 module sockets     |     J2    Encoder     |     J14    I2C     |     J11    Fan',
  71.12,
  123.19,
  1.27,
);
annotation(overview, 'DESIGN REVIEW    /    NON-ISOLATED HIGH VOLTAGE', 71.12, 137.16, 1.8);
annotation(
  overview,
  'Controller ground is tied to the rectifier return. Do not connect grounded instruments.\nK1 / K2 coil ratings conflict with the +12 V rail. Check ratings and protection before use.\nENABLE and RESET_OC are local to the PFC logic. No controller firmware is supplied.',
  71.12,
  144.78,
  1.27,
);

const controllerSource = read('mcu.kicad_sch');
const labels = children(controllerSource, 'label');
// A GPIO name printed only once identifies a spare socket pin, not a net.
// Keep its legend and mark that pin explicitly unused.
const unused = new Set(
  labels.filter((l) => labels.filter((a) => val(a) === val(l)).length === 1).map((l) => val(l)),
);
assert.equal(unused.size, 21);
const removed = new Set<SExpr>();
for (const label of labels.filter((l) => unused.has(val(l)))) {
  const [x, y] = child(label, 'at')!.slice(1) as string[];
  const pinX = x === '59.69' ? '66.04' : '34.29';
  const wire = children(controllerSource, 'wire').find((w) => {
    const ends = children(child(w, 'pts')!, 'xy');
    return ends[0][1] === x && ends[0][2] === y && ends[1][1] === pinX && ends[1][2] === y;
  });
  assert.ok(wire, val(label));
  removed.add(wire);
  controllerSource.push([
    'no_connect',
    ['at', pinX, y],
    ['uuid', quote(stable('nc:' + val(label)))],
  ]);
  label[0] = 'text';
  child(child(label, 'effects')!, 'justify')!.pop();
}
// Match port names to existing routed GPIO nets. Retain the function at the
// opposite sheet pin and in the MCU map beside the breakout.
for (const port of children(controllerSource, 'hierarchical_label')) {
  const signal = val(port);
  if (localSignals.has(signal)) continue;
  const at = child(port, 'at')!;
  const gpio = labels.find(
    (l) => val(child(l, 'at')) === '34.29' && val(child(l, 'at'), 2) === val(at, 2),
  )!;
  const pin = children(mcu, 'pin').find((p) => val(p) === signal)!;
  port[1] = pin[1] = gpio[1];
  annotation(controllerSource, signal, 60.96, +(Number(at[2]) - 0.9).toFixed(2), 1.27);
}
const controller = controllerSource.filter(
  (n) =>
    !Array.isArray(n) ||
    !(
      removed.has(n) ||
      (n[0] === 'hierarchical_label' && localSignals.has(val(n))) ||
      (n[0] === 'text' && /Isolamento|->/.test(val(n))) ||
      (n[0] === 'wire' &&
        ['0b032212-b780-473b-8e86-aabad85a9cbe', '69b34e3f-b31b-4913-b717-1a41c098c78c'].includes(
          uuid(n),
        ))
    ),
);
annotation(controller, 'GPIO    /    FUNCTION', 34.29, 17.78, 1.5);
annotation(controller, 'LINEAR REGULATORS', 153.67, 16.51, 1.5);

annotation(controller, 'STM32 interface   /   non-isolated', 184.15, 139.7, 1.8);
annotation(
  controller,
  'J5.1 = GND and J7.1 = PB12 at the USB end.\nFit model assumes the component face down.\nVerify header orientation. GND_311V is live.',
  184.15,
  146.05,
  1.27,
);
// Preserve UUIDs for moved symbols and route them through one new native block.
const ioId = stable('peripherals');
const ioFile = 'peripherals.kicad_sch';
const ioName = 'Peripherals';
const controllerPath = '/' + uuid(root) + '/' + uuid(mcu);
const ioPath = controllerPath + '/' + ioId;
const ioRefs = new Set<string>();
const peripherals: SExpr = [
  'kicad_sch',
  ...['version', 'generator', 'generator_version'].map((k) => copySExpr(child(controller, k)!)),
  ['uuid', quote(stable('peripherals-page'))],
  ['paper', quote('A4')],
  copySExpr(child(controller, 'lib_symbols')!),
];
const controlDrawing: SExpr = [];
const offset = (node: SExpr, dx: number, dy: number) => {
  for (const point of [...children(node, 'at'), ...children(node, 'xy')]) {
    point[1] = String(+(Number(point[1]) + dx).toFixed(5));
    point[2] = String(+(Number(point[2]) + dy).toFixed(5));
  }
  for (const item of [...children(node, 'pts'), ...children(node, 'property')])
    offset(item, dx, dy);
};
const connections = ['PB12', 'PB8', 'PB9', 'PB5', 'PB4', 'PB3', 'PA15'];
const ioBlock: SExpr = [
  'sheet',
  ['at', '158.75', '87.63'],
  ['size', '53.34', '48.26'],
  ['stroke', ['width', '0.1524'], ['type', 'solid']],
  ['fill', ['color', '0', '0', '0', '0']],
  ['uuid', quote(ioId)],
  ...children(mcu, 'property').map((n) => copySExpr(n)),
  ['instances', ['project', quote(stem), ['path', quote(controllerPath), ['page', quote('5')]]]],
];
field(ioBlock, 'Sheetname')[2] = quote(ioName);
field(ioBlock, 'Sheetfile')[2] = quote(ioFile);
const signalEffects = (alignment: string): SExpr => [
  'effects',
  ['font', ['size', '1.27', '1.27']],
  ['justify', alignment],
];
for (const node of controller) {
  if (
    !Array.isArray(node) ||
    ![
      'symbol',
      'junction',
      'wire',
      'text',
      'hierarchical_label',
      'label',
      'no_connect',
      'rectangle',
      'polyline',
    ].includes(String(node[0]))
  ) {
    controlDrawing.push(node);
    continue;
  }
  if (
    ['rectangle', 'polyline'].includes(String(node[0])) ||
    (node[0] === 'text' && /Blue pill|Fan On|Encoder with/.test(val(node)))
  )
    continue;
  const point = child(node, 'at') ?? child(child(node, 'pts')!, 'xy')!;
  const x = Number(point[1]),
    y = Number(point[2]);
  const fan = x < 90 && y > 65 && y < 120;
  const encoder = x > 90 && x < 170 && y > 120;
  const i2c = x > 205 && y > 65;
  if (fan || encoder || i2c) {
    if (node[0] === 'symbol') {
      ioRefs.add(ref(node));
      const inst = child(child(child(node, 'instances')!, 'project')!, 'path')!;
      assert.equal(val(inst), controllerPath);
      inst[1] = quote(ioPath);
    }
    if (node[0] === 'label') {
      const name = val(node),
        i = connections.indexOf(name);
      assert.ok(i >= 0);
      const shape = i === 0 ? 'input' : i < 3 ? 'bidirectional' : 'output';
      node[0] = 'hierarchical_label';
      node.splice(2, 0, ['shape', shape]);
      child(node, 'at')![3] = '180';
      node[node.indexOf(child(node, 'effects')!)] = signalEffects('right');
      const ypos = String(+(93.98 + i * 5.08 + (i > 0 ? 2.54 : 0) + (i > 2 ? 2.54 : 0)).toFixed(2));
      ioBlock.push([
        'pin',
        quote(name),
        shape,
        ['at', '158.75', ypos, '180'],
        ['uuid', quote(stable('pin:' + name))],
        signalEffects('left'),
      ]);
      controlDrawing.push(
        [
          'wire',
          ['pts', ['xy', '143.51', ypos], ['xy', '158.75', ypos]],
          ['stroke', ['width', '0'], ['type', 'default']],
          ['uuid', quote(stable('link:' + name))],
        ],
        [
          'label',
          quote(name),
          ['at', '143.51', ypos, '0'],
          ['effects', ['font', ['size', '1.27', '1.27']], ['justify', 'left', 'bottom']],
          ['uuid', quote(stable('link-label:' + name))],
        ],
      );
    }
    if (fan) offset(node, 31.75, 0);
    if (encoder) offset(node, 21.59, -68.58);
    if (i2c) offset(node, -7.62, -10.16);
    peripherals.push(node);
  } else {
    if (x < 90) offset(node, 38.1, y > 110 ? -46.99 : 17.78);
    else if (y < 55) offset(node, -19.05, 19.05);
    else offset(node, -50.8, 12.7);
    controlDrawing.push(node);
  }
}
annotation(controlDrawing, 'BLUE PILL    /    J7 + J5', 63.5, 73.66, 1.8);
annotation(controlDrawing, 'FAN', 120.65, 92.71, 1.27);
annotation(controlDrawing, 'I2C', 120.65, 100.33, 1.27);
annotation(controlDrawing, 'ENCODER', 120.65, 113.03, 1.27);
annotation(peripherals, 'I2C   /   J14', 203.2, 54.61, 1.8);
annotation(peripherals, 'FAN SWITCH   /   J11', 49.53, 54.61, 1.8);
annotation(peripherals, 'ENCODER   /   J2', 127, 54.61, 1.8);
controlDrawing.push(ioBlock);
assert.equal(children(ioBlock, 'pin').length, connections.length);
for (const page of [controlDrawing, peripherals]) {
  const used = new Set(children(page, 'symbol').map((item) => val(child(item, 'lib_id'))));
  const lib = child(page, 'lib_symbols')!;
  lib.splice(1, lib.length - 1, ...children(lib, 'symbol').filter((item) => used.has(val(item))));
}
// KiCad and OpenPE use the same explicit centre. Keep imported/manual positions
// untouched outside this example.
for (const sheet of [...sheets, ioBlock]) {
  const at = child(sheet, 'at')!,
    size = child(sheet, 'size')!;
  const auto = child(sheet, 'fields_autoplaced');
  if (auto) sheet.splice(sheet.indexOf(auto), 1);
  for (const name of ['Sheetname', 'Sheetfile']) {
    const property = field(sheet, name),
      title = name === 'Sheetname';
    property[property.indexOf(child(property, 'at')!)] = [
      'at',
      String(+(Number(at[1]) + Number(size[1]) / 2).toFixed(4)),
      String(+(Number(at[2]) + (title ? -2.54 : Number(size[2]) + 2.54)).toFixed(4)),
      '0',
    ];
    child(property, 'do_not_autoplace')![1] = 'yes';
    const effects = child(property, 'effects')!;
    effects.splice(effects.indexOf(child(effects, 'justify')!), 1);
  }
}

const boost = read('pfc.kicad_sch').filter((n) => !Array.isArray(n) || n[0] !== 'text');
for (const port of children(boost, 'hierarchical_label'))
  if (localSignals.has(val(port))) {
    port[0] = 'label';
    port.splice(port.indexOf(child(port, 'shape')!), 1);
  }
// V+ is supplied through R23. The flag sits on C29's wire, downstream of R23.
flags(boost, uuid(root) + '/' + uuid(block('PFC')), [['driver', 213.36, 110.49]]);
annotation(boost, 'BOOST POWER STAGE', 19.05, 16.51);
annotation(boost, 'OVERCURRENT COMPARATOR', 19.05, 95.25);
annotation(boost, 'LOCAL RESET LATCH', 100.33, 90.17);
annotation(boost, 'GATE DRIVER', 203.2, 93.98);
annotation(boost, 'CURRENT SENSE', 19.05, 144.78);
annotation(boost, 'Unused amplifier', 242.57, 67.31, 1.27);
const rectifier = read('lf_rectifier.kicad_sch');
annotation(rectifier, 'INPUT RECTIFIER   /   INRUSH CONTROL', 60.96, 25.4, 2.54);
annotation(rectifier, 'D16    Bridge rectifier', 60.96, 55.88);
annotation(rectifier, 'K1    DC feed', 114.3, 44.45);
annotation(rectifier, 'K2    R1 bypass', 172.72, 35.56);
annotation(rectifier, 'RELAY COILS   /   REVIEW REQUIRED', 60.96, 128.27, 1.8);
annotation(
  rectifier,
  'K1 and K2 connect to +12 V. The source specifies 5 V coils.\nResolve the voltage mismatch before selecting parts.',
  60.96,
  135.89,
  1.5,
);

function title(n: SExpr, name: string) {
  // OpenPE's editable schematics use an infinite canvas.
  const schematic = n[0] === 'kicad_sch';
  n.splice(n.indexOf(child(n, 'paper')!) + (schematic ? 0 : 1), schematic ? 1 : 0, [
    'title_block',
    ['title', quote('PFC Boost STM32 | ' + name)],
    ['date', quote('2026-12-22')],
    ['rev', quote('OpenPE 2')],
    [
      'comment',
      '1',
      quote('Modified from gabrielfbdiniz/PFC-Boost-STM32 | CERN-OHL-S-2.0 | See NOTICE.txt'),
    ],
  ]);
}
// Pin the embedded variants that differ from KiCad's release libraries.
const variants = new Set([
  'Converter_ACDC:HLK-PM12',
  'Transistor_BJT:MMBT3904',
  'Driver_FET:MIC4427',
]);
const symbols = new Map<string, SExpr>();
function preserveVariant(item: SExpr) {
  const id = val(item);
  if (!variants.has(id)) return;
  const name = id.split(':')[1];
  if (item[0] === 'symbol') {
    const symbol = copySExpr(item);
    symbol[1] = quote(name);
    if (symbols.has(name)) assert.deepEqual(symbols.get(name), symbol);
    symbols.set(name, symbol);
  }
  item[1] = quote('PFC_Boost:' + name);
}
for (const [file, name, page] of [
  [stem, 'System overview', overview],
  ['mcu', 'Controller interface', controlDrawing],
  ['peripherals', 'Fan, encoder and I2C', peripherals],
  ['pfc', 'Boost and protection', boost],
  ['lf_rectifier', 'Rectifier and inrush control', rectifier],
] as const) {
  title(page, name);
  for (const item of children(child(page, 'lib_symbols')!, 'symbol')) preserveVariant(item);
  for (const item of children(page, 'symbol')) preserveVariant(child(item, 'lib_id')!);
  for (const n of [...children(page, 'sheet'), ...children(page, 'symbol')]) {
    if (n[0] === 'symbol') describe(n);
    for (const project of children(child(n, 'instances')!, 'project')) project[1] = quote(stem);
  }
  data.set(file + '.kicad_sch', print(page));
}

assert.equal(symbols.size, 3);
data.set(
  'symbols/' + stem + '.kicad_sym',
  print([
    'kicad_symbol_lib',
    ['version', '20251024'],
    ['generator', quote('openpe')],
    ...symbols.values(),
  ]),
);
data.set(
  'sym-lib-table',
  print([
    'sym_lib_table',
    ['version', '7'],
    [
      'lib',
      ['name', quote('PFC_Boost')],
      ['type', quote('KiCad')],
      ['uri', quote('${KIPRJMOD}/symbols/' + stem + '.kicad_sym')],
      ['options', '""'],
      ['descr', quote('PFC Boost STM32 embedded variants')],
    ],
  ]),
);

// Extract the two custom packages in local coordinates. KiCad stores pad and
// text angles in board coordinates, but graphics and model poses are local.
function customPackage(fp: SExpr) {
  const name = val(fp).split(':')[1],
    angle = Number(val(child(fp, 'at'), 3));
  const pkg = omit(copySExpr(fp), ['uuid', 'at', 'path', 'sheetname', 'sheetfile']);
  pkg[1] = quote(name);
  pkg.splice(2, 0, ['version', '20260206'], ['generator', quote('openpe')]);
  for (const item of pkg.filter(Array.isArray)) {
    const at = child(item, 'at');
    if (at) at[3] = String(Number(val(at, 3)) - angle);
    if (item[0] === 'pad')
      item.splice(0, item.length, ...omit(item, ['net', 'pinfunction', 'pintype']));
    for (const id of children(item, 'uuid')) item.splice(item.indexOf(id), 1);
  }
  field(pkg, 'Reference')[2] = quote('REF**');
  field(pkg, 'Value')[2] = quote(name);
  data.set('footprints/' + stem + '.pretty/' + name + '.kicad_mod', print(pkg));
}

const pcb = read('power-supply.kicad_pcb');
title(pcb, 'Power and control');
for (const fp of children(pcb, 'footprint')) {
  if (['J5', 'J7'].includes(ref(fp)))
    for (const pad of children(fp, 'pad')) {
      const net = child(pad, 'net')!;
      if (!unused.has(val(net).replace(/^\/MCU\//, ''))) continue;
      net[1] = quote('unconnected-(' + ref(fp) + '-Pin_' + val(pad) + '-Pad' + val(pad) + ')');
      child(pad, 'pintype')![1] = quote('passive+no_connect');
    }
  if (['Q3', 'D15'].includes(ref(fp)))
    for (const line of children(fp, 'fp_line')) {
      if (val(child(line, 'layer')) !== 'B.SilkS') continue;
      const start = child(line, 'start')!,
        end = child(line, 'end')!;
      // Leave the tab drills and C12's through-hole mask clear.
      if (start[2] === '-19.57' && ['1.75', '2.47', '3.19'].includes(String(start[1])))
        fp.splice(fp.indexOf(line), 1);
      if (ref(fp) === 'D15' && start[1] === '7.65' && end[2] === '-13.17') end[2] = '-11.4';
    }
  const sheet = child(fp, 'sheetfile')!;
  if (ioRefs.has(ref(fp))) {
    sheet[1] = quote(ioFile);
    child(fp, 'sheetname')![1] = quote('/MCU/' + ioName + '/');
    const link = child(fp, 'path')!;
    link[1] = quote(val(link).replace('/' + uuid(mcu) + '/', '/' + uuid(mcu) + '/' + ioId + '/'));
  }
  if (val(sheet) === 'power-supply.kicad_sch') sheet[1] = quote(stem + '.kicad_sch');
  const model = child(fp, 'model')!,
    original = val(model);
  const local = original.startsWith('${KIPRJMOD}/3d/');
  const relative = original.split('/').slice(1).join('/');
  if (local) assert.ok(pinned.has('hardware/' + relative), original);
  else
    assert.ok(
      original.startsWith('${KICAD10_3DMODEL_DIR}/') && Object.hasOwn(manifest.models, relative),
      original,
    );
  const hash = local
    ? manifest.files[('hardware/' + relative) as keyof typeof manifest.files]
    : manifest.models[relative as keyof typeof manifest.models];
  model[1] = quote('${KIPRJMOD}/models/' + pfcModelName(relative, hash));
  if (ref(fp) === 'J5') {
    // One rigid add-on carried by the two sockets. Keep both socket bodies.
    const plug = copySExpr(model);
    plug[1] = quote('${KIPRJMOD}/models/' + moduleName);
    const shift = child(child(plug, 'offset')!, 'xyz')!;
    shift[1] = '7.62';
    shift[3] = '7.4';
    fp.push(plug);
  }
  if (local && ref(fp) !== 'C12') customPackage(fp);
  describe(fp);
}
data.set(
  'fp-lib-table',
  print([
    'fp_lib_table',
    ['version', '7'],
    ...['MyCapacitors', 'MyInductors'].map((name) => [
      'lib',
      ['name', quote(name)],
      ['type', quote('KiCad')],
      ['uri', quote('${KIPRJMOD}/footprints/' + stem + '.pretty')],
      ['options', '""'],
      ['descr', quote('PFC Boost STM32')],
    ]),
  ]),
);
const settings = JSON.parse(hardware('power-supply.kicad_pro'));
settings.meta.filename = entry;
settings.schematic.top_level_sheets[0].filename = stem + '.kicad_sch';
settings.schematic.top_level_sheets[0].name = stem;
settings.sheets[0][1] = stem;
settings.sheets.push([ioId, ioName]);
data.set(entry, JSON.stringify(settings, null, 2) + '\n');
const board = stem + '.kicad_pcb';
data.set(board, print(pcb));
await mkdir(scratch, { recursive: true });
async function stage() {
  for (const [name, text] of data) {
    await mkdir(path.dirname(path.join(scratch, name)), { recursive: true });
    await writeFile(path.join(scratch, name), text);
  }
}
function cli(...args: string[]) {
  const result = spawnSync(process.env.KICAD_CLI || 'kicad-cli', args, {
    windowsHide: true,
    encoding: 'utf8',
    cwd: scratch,
    env: { ...process.env, KICAD_CONFIG_HOME: path.join(scratch, 'config') },
  });
  if (result.error || result.status !== 0)
    throw new Error(
      args.join(' ') + '\n' + (result.error?.message || result.stdout || result.stderr),
    );
  return result.stdout.trim();
}
assert.match(cli('version'), /^10\./);
// Use isolated build-only tables for the pinned standard libraries.
const config = path.join(scratch, 'config', '10.0');
await mkdir(config, { recursive: true });
for (const kind of ['sym', 'fp']) {
  const isSymbol = kind === 'sym';
  const names = new Set<string>();
  for (const [name, text] of data)
    if (isSymbol ? name.endsWith('.kicad_sch') : name === board) {
      const tree = parseSExpr(text);
      for (const n of children(
        isSymbol ? child(tree, 'lib_symbols')! : tree,
        isSymbol ? 'symbol' : 'footprint',
      )) {
        const lib = val(n).split(':')[0];
        if (!['PFC_Boost', 'MyCapacitors', 'MyInductors'].includes(lib)) names.add(lib);
      }
    }
  const libraries = Array.from(names, (lib) => {
    const location = path.resolve(
      'resources/kicad/10.0.0',
      isSymbol ? 'symbols' : 'footprints',
      lib + (isSymbol ? '.kicad_symdir' : '.pretty'),
    );
    return [
      'lib',
      ['name', quote(lib)],
      ['type', quote('KiCad')],
      ['uri', quote(location.replaceAll('\\', '/'))],
      ['options', '""'],
      ['descr', '""'],
    ];
  });
  await writeFile(
    path.join(config, kind + '-lib-table'),
    print([kind + '_lib_table', ['version', '7'], ...libraries]),
  );
}
const native = () => ({ entry, files: [...data].map(([name, source]) => ({ name, source })) });
const project = projectFromNativeFiles(native());
const tags = [
  ['commutation', 'Boost commutation', '#ffac35', ['Q3', 'D15', 'C11', 'C12', 'C17']],
  ['drive', 'Gate drive', '#60a5fa', ['U3', 'R23', 'C26', 'C29', 'R26', 'C28', 'Q3', 'R20']],
  ['inrush', 'Rectifier and inrush', '#34d399', ['D16', 'K1', 'K2', 'R1']],
] as const;
const tagged = setProjectComponentTags(
  project,
  tags.map(([id, name, color, refs]) => ({
    id: 'pfc-' + id,
    name,
    color,
    componentIds: refs.map((r) => {
      const fp = project.pcb!.footprints.find(
        (f) => f.id === uuid(children(pcb, 'footprint').find((item) => ref(item) === r)!),
      );
      assert.ok(fp?.symbolId, r);
      return fp.symbolId;
    }),
  })),
);
data.set(entry, tagged.nativeFiles!.files.find((f) => f.name === entry)!.source);
await stage();
const core = new ProjectCore(tagged);
for (const check of [
  await core.query('schematic.erc', { schematicId: tagged.schematic.id }),
  await core.query('layout.drc', { boardId: tagged.pcb!.id }),
] as RuleCheckResult[]) {
  assert.ok(check.complete);
  assert.deepEqual(
    check.issues.map((i) => i.message),
    [],
  );
}
// Compare pin partitions independently of net identifiers and isolated header
// legends. The only omitted physical reference is the schematic-only J15.
async function partitions(file: string, output: string) {
  cli('sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', output, file);
  const netlist = parseSExpr(await readFile(path.join(scratch, output), 'utf8'));
  const nets = children(child(netlist, 'nets')!, 'net');
  assert.ok(nets.length > 50);
  return nets
    .map((net) =>
      children(net, 'node')
        .flatMap((node) => {
          const ref = val(child(node, 'ref'));
          return ref === 'J15' || ref.startsWith('#') ? [] : [ref + '.' + val(child(node, 'pin'))];
        })
        .sort()
        .join(','),
    )
    .filter(Boolean)
    .sort();
}
const original = path.join(scratch, 'original');
await mkdir(original, { recursive: true });
for (const [name, bytes] of pinned)
  if (name.endsWith('.kicad_sch') || name.endsWith('.kicad_pro'))
    await writeFile(path.join(original, path.basename(name)), bytes);
assert.deepEqual(
  await partitions(stem + '.kicad_sch', 'converted.net'),
  await partitions('original/power-supply.kicad_sch', 'source.net'),
);
cli('sch', 'erc', '--format', 'json', '-o', 'erc.json', stem + '.kicad_sch');
cli('pcb', 'drc', '--schematic-parity', '--format', 'json', '-o', 'drc.json', board);
for (const name of ['erc', 'drc']) {
  const report = JSON.parse(await readFile(path.join(scratch, name + '.json'), 'utf8'));
  const issues =
    report.sheets?.flatMap((s: { violations: unknown[] }) => s.violations) ?? report.violations;
  console.log(name, Array.from(new Set(issues.map((v: { type: string }) => v.type))));
  assert.deepEqual(issues, []);
  if (name === 'drc') {
    assert.deepEqual(report.unconnected_items, []);
    assert.deepEqual(report.schematic_parity, []);
  }
}
for (const name of ['CERN-OHL-S-2.0.txt', 'GPL-3.0-only.txt', 'NOTICE.txt'])
  assets.set(name, await readFile(path.join(licenses, name)));
assets.set('sources/blue-pill-step.ts', await readFile('scripts/blue-pill-step.ts'));
assets.set('UPSTREAM-LICENSE.txt', pinned.get('LICENSE')!);
assets.set('KICAD-LIBRARIES.txt', await readFile('public/licenses/kicad-libraries.txt'));
assets.set('KICAD-CREDITS.txt', await readFile('resources/example-catalog/footprints/CREDITS.md'));
const controllerModel = await bluePillStep(runModelCadStep);
assert.equal(createHash('sha256').update(controllerModel).digest('hex'), moduleHash);
await writeExampleFile(
  'resources/example-catalog/footprints/models/' + moduleName,
  controllerModel,
);
const finished = withModelCad(tagged, pfcEnclosure(tagged, stable));
finished.name = 'PFC Boost STM32';
finished.nativeFiles = projectNativeFiles(finished);
await writeExampleFile(
  'resources/example-catalog/pfc-boost-stm32-assets.json',
  JSON.stringify(portableModelCatalog(pcb, data), null, 2) + '\n',
);
await writeHomeExampleNativeFiles(finished, stem);
for (const [name, bytes] of assets) {
  await mkdir(path.dirname(path.join(target, name)), { recursive: true });
  await writeExampleFile(path.join(target, name), bytes);
}
// Browser development reads a separate generated native data set. Desktop
// discovery and opening always use the files in the original folder.
await writeExampleFile('lib/pfc-boost-stm32-example.json', serializeProject(finished) + '\n');
console.log('Generated ' + target);
