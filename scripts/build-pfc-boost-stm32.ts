import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectFromNativeFiles, setProjectComponentTags } from '../lib/kicad/project';
import { nativeIdentity } from '../lib/kicad/project-identity';
import { ProjectCore } from '../core/project-core';
import type { RuleCheckResult } from '../lib/design-rule-checks';
import { child, children, copySExpr, parseSExpr, quote, type SExpr, val } from '../lib/kicad/sexpr';
import manifest from '../resources/example-catalog/sources/pfc-boost-stm32/manifest.json';
import { pfcEnclosure } from './examples/pfc-boost-stm32/model-cad';
import { withModelCad } from '../lib/assembly/cad/geometry';
import { homeExamples } from '../lib/home-examples';
import { projectNativeFiles } from '../lib/project/model';
import { runModelCadStep } from '../server/model-cad-kernel.mjs';
import { addPfcController, controllerPinout } from './examples/pfc-boost-stm32/controller';
import { pfcModuleStep, moduleName } from './pfc-module-step';
import { writeHomeExampleNativeFiles, writeExampleFile } from './examples/shared/native-files';
import {
  exampleKiCad,
  placePowerAnnotations,
  field,
  ref,
  uuid,
  print,
} from './examples/shared/kicad';
import { addSheetPowerFlags } from './examples/shared/power-flags';
import { plans } from './examples/power/sheet-plans';
import { portableModelName } from './examples/shared/model-name';
import { portableModelCatalog, moduleHash } from './examples/pfc-boost-stm32/models';
import { publishPowerGuides } from './examples/power/project-guides';
import { preparePowerDesign } from './examples/power/overviews';
import {
  fitPfcParts,
  pfcLibrary,
  pfcModels,
  pfcPackages,
  relaySheet,
} from './examples/pfc-boost-stm32/layout';
import { makePfcFit } from './examples/pfc-boost-stm32/package-models';

const projectId = 'pfc-boost-stm32';
const { file: stem, title: projectTitle } = homeExamples.find((entry) => entry.id === projectId)!;
const source = 'resources/example-catalog/sources/' + projectId;
const target = 'examples/' + stem;
const scratch = path.resolve('test-results', stem, 'build');
const licenses = 'public/licenses/' + projectId;
const entry = stem + '.kicad_pro';
const stable = (key: string) => nativeIdentity(projectId + ':' + key);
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
  // A1 supplies the logic rail from J7.18. Keep the alternate regulator
  // footprint and order code without paralleling its output with the module.
  if (id === 'U7') {
    assert.equal(old, 'AMS1117-3.3');
    if (pcb) child(n, 'attr')!.push('dnp');
    else child(n, 'dnp')![1] = 'yes';
  }
  const [nominal, rating] = old.split('/');
  const ratings = rating;
  if (dnp) value[2] = quote('DNP');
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

const root = read('power-supply.kicad_sch');
const sheets = children(root, 'sheet');
const block = (name: string) => sheets.find((n) => val(children(n, 'property')[0], 2) === name)!;
const mcu = block('MCU');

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
addSheetPowerFlags(stable, overview, uuid(root), [
  ['L', 82.55, 53.34],
  ['N', 96.52, 53.34],
]);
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
// Put each sheet port on its actual socket lead. Keep a separate GPIO key
// so the signal descriptions never sit across the 2.54 mm header rows.
for (const port of children(controllerSource, 'hierarchical_label')) {
  const signal = val(port);
  if (localSignals.has(signal)) continue;
  const at = child(port, 'at')!;
  const gpio = labels.find(
    (l) => val(child(l, 'at')) === '34.29' && val(child(l, 'at'), 2) === val(at, 2),
  )!;
  const pin = children(mcu, 'pin').find((p) => val(p) === signal)!;
  port[1] = pin[1] = gpio[1];
  const role = plans[stem].functions![val(gpio)];
  assert.ok(role);
  const y = +(Number(at[2]) - 0.9).toFixed(2);
  annotation(controllerSource, val(gpio), 34.29, y, 1.27);
  annotation(controllerSource, role, 50.8, y, 1.27);
  const socket = labels.find((l) => l !== gpio && val(l) === val(gpio))!;
  const link = children(controllerSource, 'wire').find((w) => {
    const [a, b] = children(child(w, 'pts')!, 'xy');
    return (
      val(a) === '34.29' &&
      val(a, 2) === val(at, 2) &&
      val(b) === val(at) &&
      val(b, 2) === val(at, 2)
    );
  });
  assert.ok(link && socket);
  for (const item of [link, gpio, socket]) removed.add(item);
  at.splice(1, 3, ...child(socket, 'at')!.slice(1, 3), '180');
  child(child(port, 'effects')!, 'justify')![1] = 'right';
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
annotation(controller, 'LINEAR REGULATORS    /    U7 DNP WITH A1', 153.67, 16.51, 1.5);

annotation(controller, 'STM32 interface   /   non-isolated', 184.15, 139.7, 1.8);
annotation(
  controller,
  'A1 faces down. J5.1 = GND and J7.1 = PB12 at the USB-C end.\nJ7.18 supplies 5 V. A1 supplies 3.3 V. Leave U7 unpopulated.\nGND_311V is live. Keep USB and SWD disconnected.',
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
    if (
      node[0] === 'text' &&
      /^(?:SDA|SCL|YELLOW|RED|WHITE|BLACK|ENC_A|ENC_B|BUTTON|ENABLE)$/.test(val(node))
    )
      continue;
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
      annotation(controlDrawing, name, 133.35, +(Number(ypos) - 0.9).toFixed(2), 1.27);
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
addPfcController(controlDrawing, controllerPath, stable('external-dkx'));
annotation(controlDrawing, 'PLUG-IN MODULE    /    J5 + J7', 171.45, 81.28);
annotation(controlDrawing, 'C22396880   /   2 × 20 pins', 171.45, 121.92);
annotation(controlDrawing, 'A1 SOCKETS    /    J7 + J5', 63.5, 73.66, 1.8);
annotation(controlDrawing, 'GPIO    /    PERIPHERALS', 133.35, 81.28, 1.5);
for (const [i, role] of [
  'Fan',
  'I²C  SDA',
  'I²C  SCL',
  'Encoder  A',
  'Encoder  B',
  'Pushbutton',
  'Enable',
].entries()) {
  annotation(
    controlDrawing,
    role,
    149.86,
    +(93.08 + i * 5.08 + (i > 0 ? 2.54 : 0) + (i > 2 ? 2.54 : 0)).toFixed(2),
    1.27,
  );
}
annotation(peripherals, 'I2C   /   J14', 203.2, 54.61, 1.8);
annotation(peripherals, 'FAN SWITCH   /   J11', 49.53, 54.61, 1.8);
annotation(peripherals, 'ENCODER   /   J2', 127, 54.61, 1.8);
annotation(peripherals, 'PB12    /    Fan enable', 49.53, 121.92);
annotation(
  peripherals,
  '1    PB5   Encoder A\n2    PB4   Encoder B\n3    PB3   Pushbutton\n4    GND_311V\n5    PA15   Enable',
  127,
  121.92,
);
annotation(
  peripherals,
  '1    Black    GND_311V\n2    Red       +5 V\n3    White   PB9   SCL\n4    Yellow  PB8   SDA',
  203.2,
  121.92,
);
controlDrawing.push(ioBlock);
assert.equal(children(ioBlock, 'pin').length, connections.length);
for (const page of [controlDrawing, peripherals]) {
  const used = new Set(children(page, 'symbol').map((item) => val(child(item, 'lib_id'))));
  const lib = child(page, 'lib_symbols')!;
  lib.splice(1, lib.length - 1, ...children(lib, 'symbol').filter((item) => used.has(val(item))));
}
const boost = read('pfc.kicad_sch').filter((n) => !Array.isArray(n) || n[0] !== 'text');
for (const port of children(boost, 'hierarchical_label'))
  if (localSignals.has(val(port))) {
    port[0] = 'label';
    port.splice(port.indexOf(child(port, 'shape')!), 1);
  }
// V+ is supplied through R23. The flag sits on C29's wire, downstream of R23.
addSheetPowerFlags(stable, boost, uuid(root) + '/' + uuid(block('PFC')), [
  ['driver', 213.36, 110.49],
]);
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
annotation(rectifier, 'RELAY COILS   /   12 V DC', 60.96, 128.27, 1.8);
annotation(
  rectifier,
  'K1 and K2 use 12 V coils on the auxiliary supply.\nReview contact voltage, inrush and fault interruption before use.',
  60.96,
  135.89,
  1.5,
);

function title(n: SExpr, name: string) {
  // OpenPE's editable schematics use an infinite canvas.
  const schematic = n[0] === 'kicad_sch';
  n.splice(n.indexOf(child(n, 'paper')!) + (schematic ? 0 : 1), schematic ? 1 : 0, [
    'title_block',
    ['title', quote('Boost PFC | ' + name)],
    ['date', quote('2026-12-22')],
    ['rev', quote('OpenPE 2')],
    [
      'comment',
      '1',
      quote(
        'Modified from gabrielfbdiniz/PFC-Boost-STM32 | CERN-OHL-S-2.0 | See LICENSES/NOTICE.txt',
      ),
    ],
  ]);
}
// Pin the embedded variants that differ from KiCad's release libraries.
const variants = new Set([
  'PFC_Boost:DKX_F103',
  'Converter_ACDC:HLK-PM12',
  'Transistor_BJT:MMBT3904',
  'Driver_FET:MIC4427',
  'Relay:SANYOU_SRD_Form_C',
]);
const symbols = new Map<string, SExpr>();
function preserveVariant(item: SExpr) {
  const id = val(item);
  if (!variants.has(id)) return;
  const relay = id === 'Relay:SANYOU_SRD_Form_C';
  const name = relay ? 'SRD-12VDC-SL-C' : id.split(':')[1];
  if (relay && item[0] === 'symbol') {
    field(item, 'Value')[2] = quote('SRD-12V');
    field(item, 'Footprint')[2] = quote(pfcLibrary + ':' + pfcPackages.K1);
    field(item, 'Description')[2] = quote('Songle SRD-12VDC-SL-C, SPDT');
    field(item, 'Datasheet')[2] = quote(relaySheet);
    for (const g of children(item, 'symbol'))
      g[1] = quote(val(g).replace('SANYOU_SRD_Form_C', name));
    const filters = field(item, 'ki_fp_filters');
    if (filters) filters[2] = quote(pfcLibrary + ':Songle_SRD*');
  }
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
    if (n[0] === 'symbol') {
      describe(n);
      const pkg = pfcPackages[ref(n)];
      if (pkg) field(n, 'Footprint')[2] = quote(pfcLibrary + ':' + pkg);
    }
    for (const project of children(child(n, 'instances')!, 'project')) project[1] = quote(stem);
  }
  placePowerAnnotations(page, stem, file);
  data.set(file + '.kicad_sch', print(page));
}

assert.equal(symbols.size, 5);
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
      ['descr', quote('Boost PFC embedded variants')],
    ],
  ]),
);

// Retain the original pins and adjust the changed package landings.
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
  model[1] = quote('${KIPRJMOD}/models/' + portableModelName(relative, hash));
  if (ref(fp) === 'J5') {
    // One rigid add-on carried by the two sockets. Keep both socket bodies.
    const plug = copySExpr(model);
    plug[1] = quote('${KIPRJMOD}/models/' + moduleName);
    const shift = child(child(plug, 'offset')!, 'xyz')!;
    shift[1] = '7.62';
    shift[3] = '7.4';
    fp.push(plug);
  }
  describe(fp);
}
fitPfcParts(pcb, data);
data.set(
  'fp-lib-table',
  print([
    'fp_lib_table',
    ['version', '7'],
    [
      'lib',
      ['name', quote(pfcLibrary)],
      ['type', quote('KiCad')],
      ['uri', quote('${KIPRJMOD}/footprints/' + stem + '.pretty')],
      ['options', '""'],
      ['descr', quote(projectTitle)],
    ],
  ]),
);
const settings = JSON.parse(hardware('power-supply.kicad_pro'));
settings.meta.filename = entry;
settings.text_variables = { ...settings.text_variables, OPENPE_PROJECT_NAME: projectTitle };
settings.schematic.top_level_sheets[0].filename = stem + '.kicad_sch';
settings.schematic.top_level_sheets[0].name = stem;
data.set(entry, JSON.stringify(settings, null, 2) + '\n');
const board = stem + '.kicad_pcb';
const sourcing = preparePowerDesign(stem, projectTitle, data, pcb);
assets.set('docs/A1-PINOUT.csv', controllerPinout(pcb));
data.set(board, print(pcb));
await mkdir(scratch, { recursive: true });
const { cli, stage, partitions, configure } = exampleKiCad(scratch);
await configure(data, board);
await stage(data);
cli('pcb', 'drc', '--refill-zones', '--save-board', '--format', 'json', '-o', 'refill.json', board);
const filled = parseSExpr(await readFile(path.join(scratch, board), 'utf8'));
for (const zone of children(pcb, 'zone')) {
  const updated = children(filled, 'zone').find((n) => uuid(n) === uuid(zone));
  assert.ok(updated);
  for (const polygon of children(zone, 'filled_polygon')) zone.splice(zone.indexOf(polygon), 1);
  zone.push(...children(updated, 'filled_polygon'));
}
data.set(board, print(pcb));
const native = () => ({ entry, files: [...data].map(([name, source]) => ({ name, source })) });
const project = projectFromNativeFiles(native());
const tags = [
  ['commutation', 'Boost commutation', '#ffac35', ['Q3', 'D15', 'C11', 'C12', 'C17']],
  ['drive', 'Gate drive', '#60a5fa', ['U3', 'R23', 'C26', 'C29', 'R26', 'C28', 'Q3', 'R20']],
  ['inrush', 'Rectifier and inrush', '#34d399', ['J1', 'D16', 'K1', 'R1', 'K2', 'C19']],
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
await stage(data);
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
const original = path.join(scratch, 'original');
await mkdir(original, { recursive: true });
for (const [name, bytes] of pinned)
  if (name.endsWith('.kicad_sch') || name.endsWith('.kicad_pro'))
    await writeFile(path.join(original, path.basename(name)), bytes);
const convertedPins = await partitions(stem + '.kicad_sch', 'converted.net', 'J15');
assert.ok(convertedPins.length > 50);
assert.deepEqual(
  convertedPins,
  await partitions('original/power-supply.kicad_sch', 'source.net', 'J15'),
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
  assets.set('LICENSES/' + name, await readFile(path.join(licenses, name)));
for (const name of ['pfc-module-step.ts', 'example-step-style.ts'])
  assets.set('sources/' + name, await readFile('scripts/' + name));
assets.set('LICENSES/UPSTREAM-LICENSE.txt', pinned.get('LICENSE')!);
assets.set('LICENSES/KICAD-LIBRARIES.txt', await readFile('public/licenses/kicad-libraries.txt'));
assets.set(
  'LICENSES/KICAD-CREDITS.txt',
  await readFile('resources/example-catalog/footprints/CREDITS.md'),
);
const controllerModel = await pfcModuleStep(runModelCadStep);
assert.equal(createHash('sha256').update(controllerModel).digest('hex'), moduleHash);
await writeExampleFile(
  'resources/example-catalog/footprints/models/' + moduleName,
  controllerModel,
);
const finished = withModelCad(tagged, pfcEnclosure(tagged, stable));
finished.name = projectTitle;
finished.nativeFiles = projectNativeFiles(finished);
const fits = new Map<string, string>();
for (const name of pfcModels) {
  const { source, bytes } = await makePfcFit(name);
  const file = name + '.step';
  await writeExampleFile('resources/example-catalog/footprints/models/' + file, bytes);
  assets.set('sources/' + name + '.geo', Buffer.from(source));
  fits.set(file, createHash('sha256').update(bytes).digest('hex'));
}
await writeExampleFile(
  'resources/example-catalog/pfc-boost-stm32-assets.json',
  JSON.stringify(portableModelCatalog(pcb, data, fits), null, 2) + '\n',
);
await writeHomeExampleNativeFiles(finished, projectId);
await publishPowerGuides(finished, stem, sourcing);
for (const [name, bytes] of assets) {
  await mkdir(path.dirname(path.join(target, name)), { recursive: true });
  await writeExampleFile(path.join(target, name), bytes);
}
console.log('Generated ' + target);
