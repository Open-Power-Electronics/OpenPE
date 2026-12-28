// SPDX-License-Identifier: CERN-OHL-W-2.0
import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, ref } from '../shared/kicad';

// Infineon 2EDR8259X data sheet, pin configuration, DSO14-300mil.
// Positions 12 and 13 on the old 16-lead carrier were isolated NCs.
// Channel A has the same physical lead centres with new pin numbers.
const pinNames = [
  'INA',
  'INB',
  'VDDI',
  'GNDI',
  'DIS',
  'STP/DTC',
  'NC',
  'VDDI',
  'GNDB',
  'OUTB',
  'VDDB',
  'GNDA',
  'OUTA',
  'VDDA',
];
const pinMap = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 0, 12, 13, 14];
const dataSheet =
  'https://www.infineon.com/assets/row/public/documents/24/49/infineon-2edr8259x-datasheet-en.pdf';

function updatePins(owner: SExpr, kind: 'pin' | 'pad', library = false) {
  const items = children(owner, kind);
  assert.deepEqual(
    items.map((item) => Number(val(library ? child(item, 'number') : item))).sort((a, b) => a - b),
    pinMap.map((_, i) => i + 1),
  );
  for (const item of items) {
    const number = library ? child(item, 'number')! : item;
    const old = Number(val(number));
    const next = pinMap[old - 1];
    if (!next) {
      if (library) assert.equal(item[1], 'no_connect');
      if (kind === 'pad') {
        assert.equal(val(child(item, 'net')), 'unconnected-(U11-NC-Pad' + old + ')');
        assert.equal(val(child(item, 'pintype')), 'no_connect');
      }
      owner.splice(owner.indexOf(item), 1);
      continue;
    }
    number[1] = quote(String(next));
    const pinName = child(item, library ? 'name' : 'pinfunction');
    if (pinName) pinName[1] = quote(pinNames[next - 1]);
  }
}

export function assignLLCDriver(root: SExpr, board: SExpr) {
  const part = children(root, 'symbol').find((s) => ref(s) === 'U11')!;
  const fp = children(board, 'footprint').find((s) => ref(s) === 'U11')!;
  const libId = child(part, 'lib_id')!;
  assert.equal(val(libId), 'Driver_FET:UCC21520DW');
  assert.equal(val(field(part, 'Value'), 2), '2EDR8259XXUMA1');
  const definition = children(child(root, 'lib_symbols')!, 'symbol').find(
    (t) => val(t) === val(libId),
  )!;
  const pins = children(definition, 'symbol').filter((t) => child(t, 'pin'));
  assert.equal(pins.length, 1);
  updatePins(pins[0], 'pin', true);
  updatePins(part, 'pin');
  updatePins(fp, 'pad');
  libId[1] = definition[1] = quote('OpenPE_LLC:2EDR8259X');
  const name = 'OpenPE_LLC:PG-DSO-14_300mil_P1.27mm';
  field(part, 'Footprint')[2] = fp[1] = quote(name);
  field(definition, 'Value')[2] = quote('2EDR8259X');
  for (const item of [definition, part, fp]) {
    field(item, 'Datasheet')[2] = quote(dataSheet);
    field(item, 'Description')[2] = quote(
      'Isolated dual-channel gate driver, active-high disable, PG-DSO-14',
    );
    const filter = field(item, 'ki_fp_filters');
    if (filter) filter[2] = quote('PG-DSO-14*P1.27mm*');
  }
  child(fp, 'descr')![1] = quote('Infineon PG-DSO-14, 300 mil width with split output lead banks');
  child(fp, 'tags')![1] = quote('DSO14 isolated gate driver');
}

export function llcPinPartitions(original: string[]) {
  const removed: string[] = [];
  const result = original
    .map((row) =>
      row
        .split(',')
        .map((pin) => {
          const match = /^U11\.(\d+)$/.exec(pin);
          if (!match) return pin;
          const mapped = pinMap[Number(match[1]) - 1];
          assert.notEqual(mapped, undefined);
          if (mapped) return 'U11.' + mapped;
          assert.equal(row, pin, 'Only isolated U11 pads may be removed');
          removed.push(pin);
          return '';
        })
        .sort()
        .join(','),
    )
    .filter(Boolean)
    .sort();
  assert.deepEqual(removed.sort(), ['U11.12', 'U11.13']);
  return result;
}

// The upstream SM6T15A graphic is already unidirectional with the cathode
// on pin 1. Its A1/A2 captions, SMB filter and data sheet belong to the
// old library symbol. Use the actual BOM component on the SOD-323 lands.
export function fitLLCProtection(root: SExpr, board: SExpr) {
  const previous = 'Diode:SM6T15A',
    next = 'OpenPE_LLC:CDSOD323-T15';
  const spec = 'https://www.bourns.com/docs/Product-Datasheets/CDSOD323-TxxC.pdf';
  const definition = children(child(root, 'lib_symbols')!, 'symbol').find(
    (t) => val(t) === previous,
  )!;
  const symbols = children(root, 'symbol').filter((s) => val(child(s, 'lib_id')) === previous);
  assert.deepEqual(symbols.map(ref).sort(), ['D15', 'D16', 'D8']);
  const metadata = (owner: SExpr) => {
    field(owner, 'Datasheet')[2] = quote(spec);
    field(owner, 'Description')[2] = quote('Bourns 15 V unidirectional TVS, SOD-323');
  };
  definition[1] = quote(next);
  field(definition, 'Value')[2] = quote('CDSOD323-T15');
  field(definition, 'ki_fp_filters')[2] = quote('D*SOD-323*');
  metadata(definition);
  function polarity(number: string, part: SExpr) {
    assert.ok(number === '1' || number === '2');
    assert.equal(val(part), 'A' + number);
    part[1] = quote(number === '1' ? 'K' : 'A');
  }
  for (const unit of children(definition, 'symbol'))
    for (const pin of children(unit, 'pin'))
      polarity(val(child(pin, 'number')), child(pin, 'name')!);
  for (const symbol of symbols) {
    const fp = children(board, 'footprint').find((item) => ref(item) === ref(symbol))!;
    child(symbol, 'lib_id')![1] = quote(next);
    metadata(symbol);
    metadata(fp);
    for (const pad of children(fp, 'pad')) polarity(val(pad), child(pad, 'pinfunction')!);
  }
}
