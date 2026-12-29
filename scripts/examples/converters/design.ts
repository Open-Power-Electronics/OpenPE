import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, ref, uuid } from '../shared/kicad';
import {
  bounds,
  featuredId,
  moveElement,
  nodes,
  point,
  section,
  signal,
  textAt,
} from '../power/drawings';
import { setProperty } from '../power/sourcing';
import { titleBlock } from '../power/design';
import { inlineBench } from '../power/testbench';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { addSheetPowerFlags } from '../shared/power-flags';
import { repairBuck, repairSepic } from './repairs';
import { forwardTransformerOutline } from './forward-transformer';
import { localSymbols } from '../shared/local-libraries';

export const groups: Record<string, string[][]> = {
  BUCK: [
    ['Input protection', 'J1 F1 C1 C2 C3 C4'],
    ['Buck commutation', 'C2 Q1 Q3 R5 L1 C11 C12 C13 C14 J2'],
    ['Gate and feedback', 'U1 R11 R12 Q1 Q3 R7 R8 R10 C16 C17'],
  ],
  ACF: [
    ['Primary clamp', 'J1 C3 T1 Q2 R5 C10 Q3'],
    ['Forward rectifier', 'T1 Q1 Q4 L2 C6 C7 J2'],
    ['Isolated feedback', 'R17 R18 U1 R24 C21 C22'],
  ],
  SEPIC: [
    ['Coupled inductor', 'J1 F1 L1 Q1 R3'],
    ['Energy transfer', 'C1 C7 C8 L1 Q2 R4 C11 J2'],
    ['Output trim', 'J2 RV2 R5 U1 R10 C25'],
  ],
};
function remove(owner: SExpr, item: SExpr) {
  assert.ok(owner.includes(item));
  owner.splice(owner.indexOf(item), 1);
}

// Imported vendor symbols describe even resistors as unspecified and
// ADP1074 ground contacts as competing outputs. Type the local copies only.
function pinRoles(s: SExpr, code: string) {
  if (code !== 'BUCK' && code !== 'ACF') return;
  const controller = val(
    child(
      children(s, 'symbol').find((t) => ref(t) === 'U1')!,
      'lib_id',
    ),
  );
  const buck: Record<string, string> = {
    '1': 'power_in',
    '10': 'input',
    '16': 'power_out',
    '17': 'input',
    '18': 'input',
    '20': 'passive',
  };
  const forward: Record<string, string> = {
    '1': 'output',
    '2': 'output',
    '3': 'power_in',
    '4': 'power_in',
    '5': 'power_out',
    '6': 'power_in',
    '7': 'input',
    '8': 'input',
    '9': 'passive',
    '10': 'input',
    '12': 'input',
    '13': 'input',
    '14': 'open_collector',
    '16': 'output',
    '17': 'input',
    '18': 'input',
    '20': 'power_out',
    '21': 'power_in',
    '22': 'power_in',
    '23': 'output',
    '24': 'output',
    '25': 'power_in',
    '26': 'power_in',
  };
  for (const sym of children(child(s, 'lib_symbols')!, 'symbol')) {
    for (const unit of children(sym, 'symbol'))
      for (const pin of children(unit, 'pin')) {
        const num = val(child(pin, 'number'));
        if (val(sym) === controller) pin[1] = (code === 'BUCK' ? buck : forward)[num] ?? pin[1];
        else if (val(pin) === 'unspecified') {
          assert.match(field(sym, 'Reference')[2].toString(), /[CLDRFJQT]/);
          pin[1] = 'passive';
        }
      }
  }
}
export function prepareCircuit(s: SExpr, b: SExpr, stem: string, code: string, title: string) {
  const fs = children(b, 'footprint');
  const parts = children(s, 'symbol');
  for (const n of [s, b]) titleBlock(n, title);
  if (code === 'ACF') forwardTransformerOutline(b);
  if (code === 'BUCK') {
    repairBuck(b);
    // The common source uses a single drain tab for pins 5 through 8.
    for (const node of [...parts, ...fs]) {
      if (ref(node) === '33UH1') {
        setProperty(node, 'Reference', 'L1');
        const instances = child(node, 'instances');
        if (instances)
          for (const p of children(instances, 'project'))
            child(child(p, 'path')!, 'reference')![1] = quote('L1');
      }
    }
    const tab = (node: SExpr) => {
      if (val(node) === '5-6-7-8' && ['number', 'pin', 'pad'].includes(String(node[0])))
        node[1] = quote('5');
      for (const sub of node.filter(Array.isArray)) tab(sub);
    };
    tab(s);
    tab(b);
    for (const note of children(s, 'text')) remove(s, note);
    for (const note of children(s, 'text_box')) {
      const [x, y] = point(note);
      s.push(textAt(uuid(note), val(note).trim(), x + 1.27, y + 2.54, 1.5, true));
      remove(s, note);
    }
  }
  if (code === 'SEPIC') {
    repairSepic(b);
    for (const [index, name] of ['G***', 'REF**'].entries()) {
      const fp = fs.find((f) => ref(f) === name)!;
      setProperty(fp, 'Reference', 'LOGO' + (index + 1));
      const attr = child(fp, 'attr')!;
      if (!attr.includes('board_only')) attr.push('board_only');
    }
  }
  for (const sym of parts) {
    const r = ref(sym);
    for (const p of children(child(sym, 'instances')!, 'project')) p[1] = quote(stem);
    if (r.startsWith('#')) continue;
    const fp = fs.find((f) => ref(f) === r)!;
    assert.ok(fp, r);
    if (child(fp, 'attr')?.includes('exclude_from_bom')) child(sym, 'in_bom')![1] = 'no';
    if (!child(fp, 'attr'))
      fp.push([
        'attr',
        children(fp, 'pad').some((p) => child(p, 'drill')) ? 'through_hole' : 'smd',
      ]);
    for (const [key, value] of [
      ['path', '/' + uuid(sym)],
      ['sheetfile', stem + '.kicad_sch'],
      ['sheetname', '/'],
    ]) {
      const f = child(fp, key);
      if (f) f[1] = quote(value);
      else fp.push([key, quote(value)]);
    }
    let value = val(field(sym, 'Value'), 2);
    if (code === 'BUCK') {
      if (r === 'L1') value = '33uH';
      else if (r === 'C5') value = '0.68uF';
      else if (r === 'R5') value = '10m';
      else if (/^C\d/.test(r))
        value = value.replace('UF', 'uF').replace('NF', 'nF').replace('PF', 'pF');
    } else if (code === 'SEPIC' && r === 'R1') {
      child(sym, 'dnp')![1] = 'yes';
      child(fp, 'attr')!.push('dnp');
    }
    const sourceSymbol = val(field(sym, 'Value'), 2),
      sourceBoard = val(field(fp, 'Value'), 2);
    for (const n of [sym, fp]) {
      if (sourceSymbol !== value) setProperty(n, 'Source value', sourceSymbol);
      if (sourceBoard !== sourceSymbol) setProperty(n, 'Source PCB value', sourceBoard);
      for (const key of ['Datasheet', 'Description'])
        if (field(sym, key) || field(fp, key)) {
          const text = val(field(sym, key), 2);
          setProperty(n, key, text === '~' ? '' : text);
        }
      setProperty(n, 'Value', value);
      for (const entry of children(n, 'property'))
        if (val(entry).startsWith('Sim.') || val(entry) === 'LCSC Part #') remove(n, entry);
    }
  }
  pinRoles(s, code);
  if (code === 'SEPIC') s.push(signal(code + 'SUPPLY', 'global_label', 'SUPPLY', 21.59, 36.83, 0));
}
export function finishSheet(s: SExpr, stem: string, code: string, files: Map<string, string>) {
  if (code === 'SEPIC') {
    // Keep KiCad 5 power graphics with their own library, including the flag.
    for (const n of [...children(child(s, 'lib_symbols')!, 'symbol'), ...children(s, 'symbol')]) {
      const key = child(n, 'lib_id') ?? n;
      if (val(key).startsWith('power:')) key[1] = quote(val(key).replace('power:', 'Legacy:'));
    }
  }
  localSymbols(stem, 'OpenPE_' + code, [s], files);
  const [x0, y0, x1, y1] = bounds(s);
  const width = Math.max(300, x1 - x0 + 36);
  const dx = 1.27 * Math.round(((width - x1 + x0) / 2 - x0) / 1.27),
    dy = 1.27 * Math.ceil((96 - y0) / 1.27);
  for (const n of nodes(s)) moveElement(n, dx, dy);
  const right = Math.floor((width - 12) / 1.27);
  const bottom = Math.ceil((y1 + dy + 9) / 1.27) * 1.27;
  remove(s, child(s, 'paper')!);
  const id = featuredId(stem);
  s.push(...section(id, 'POWER STAGE + CONTROL', 12.7, 80.01, right * 1.27, bottom));
  if (code === 'ACF' || code === 'BUCK') {
    const rails = code === 'ACF' ? ['GND', 'GNDA', 'VIN', 'VDD2'] : ['GND'];
    addSheetPowerFlags(
      (key) => nativeIdentity(id + ':' + key),
      s,
      uuid(s),
      rails.map((rail, i) => [rail, 35.56 + 30.48 * i, 91.44, '#FLG0' + (501 + i)]),
    );
  }
  const before = s.length;
  inlineBench(s, stem, 10, 10, right, 52);
  for (const label of children(s.slice(before), 'global_label')) {
    const name = val(label);
    if (children(s, 'label').some((t) => val(t) === name))
      label.splice(0, label.length, ...signal(uuid(label), 'label', name, ...point(label), 1));
  }
  const names: Record<string, string[]> = {
    BUCK: ['IN', 'VOUT'],
    ACF: ['V_IN', 'VOUT'],
    SEPIC: ['SUPPLY', 'SEPIC_out'],
  };
  if (names[code])
    for (const label of children(s.slice(before), 'global_label')) {
      const i = ['SUPPLY', 'LOAD'].indexOf(val(label));
      if (i < 0) continue;
      const name = names[code][i];
      label[1] = quote(name);
      if (name === 'SUPPLY') continue;
      // Existing named wires are local to the same sheet.
      label.splice(0, label.length, ...signal(uuid(label), 'label', name, ...point(label), 1));
    }
}
