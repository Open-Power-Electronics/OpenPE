import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogRules, catalogSimulationFields, catalogPinsMatch } from '../lib/catalog-models';
import { bindParameters, parameterModels, reopenParameterModel } from '../lib/catalog-rules';
import { child, children, num, parseSExpr, val } from '../lib/sexpr';
import { catalogParameters } from '../scripts/catalog-parameters.mjs';
import { checkedCatalogBinding } from '../scripts/headless-components.mjs';
import { packageSymbol } from '../scripts/catalog-package-symbol.mjs';
import { adaptSpiceModels } from '../plugins/spice-simulation/host/spice-model-adapters.mjs';

const row = (attribute_name_en: string, attribute_value_name: string) => ({
  attribute_name_en,
  attribute_value_name,
});
const gate = [
  row('Voltage - Supply', '1.8V~5.5V'),
  row('Logic Type', 'AND Gate'),
  row('Number of Gates', '1'),
  row('Inputs per Gates', '2'),
  row('Quiescent Current', '12µA'),
  row('Propagation Delay', '5ns@3.3V,15pF'),
  row('Current - Output Low(IOL)', '8mA'),
  row('Current - Output High(IOH)', '−8mA'),
];
const params = catalogParameters('Logic Gates', gate)!;
const product = {
  id: 'JLCPCB:C1234',
  manufacturer: 'Example',
  mpn: 'ExampleA',
  package: 'SOT-23-5',
  parameter_model: params,
};
const terminals = { 1: 'A', 2: 'B', 3: 'GND', 4: 'Y', 5: 'VCC' };

test('a parameter selection needs one complete typed catalog row', () => {
  assert.deepEqual(params, {
    rules: ['and'],
    values: { uvmin: 1.8, ulimit: 5.5, iqnom: 0.000012, iol: 0.008, tpd: 5e-9 },
  });
  assert.equal(catalogParameters('Inverters', gate), undefined);
  assert.equal(catalogParameters('Logic Gates', gate.slice(1)), undefined);
  assert.equal(catalogParameters('Logic Gates', [...gate, gate[0]]), undefined);
  for (const text of ['open drain', 'configurable', 'tri-state']) {
    assert.equal(catalogParameters('Logic Gates', [...gate, row('Features', text)]), undefined);
  }
  for (const value of ['-5uA', '8V', '8mA\n.dc V1 0 1 0.1']) {
    assert.equal(
      catalogParameters('Logic Gates', [
        ...gate.slice(0, -1),
        row('Current - Output High(IOH)', value),
      ]),
      undefined,
    );
  }
  assert.deepEqual(parameterModels({ ...product, id: 'C1234' }), []);
  assert.deepEqual(parameterModels({ ...product, manufacturer: '' }), []);
  assert.deepEqual(parameterModels({ ...product, package: '' }), []);
});

test('physical roles, not package position, choose an unambiguous terminal map', () => {
  const m = checkedCatalogBinding(product, terminals).model!;
  assert.equal(m.id, 'catalog-rule-and');
  assert.deepEqual(m.pins, ['1', '2', '5', '3', '4']);
  assert.equal(m.roles.output, '4');
  assert.equal(m.roles.ground, '3');
  assert(catalogPinsMatch(m, terminals));
  const variants = [
    { ...terminals, 1: '1' },
    { ...terminals, 4: 'A' },
    { ...terminals, 6: 'EN' },
    { ...terminals, 6: 'A' },
    { ...terminals, '01': 'NC' },
  ];
  for (const pins of variants) assert.equal(checkedCatalogBinding(product, pins).model, null);
  const spare = checkedCatalogBinding(
    { ...product, package: 'SOT-23-6' },
    { ...terminals, 6: 'NC' },
  ).model!;
  assert.deepEqual(spare.unusedPins, { '6': ['NC'] });
  const candidates = parameterModels(product);
  assert.equal(bindParameters([...candidates, ...candidates], params.values, terminals), undefined);
  const exact = { ...product, mpn: 'INA240A1PWR', manufacturer: 'Texas Instruments (TI)' };
  assert.equal(checkedCatalogBinding(exact, terminals).code, 'PACKAGE_UNVERIFIED');
});

test('re-opening accepts only the fixed template, known physical pins and bounded numeric properties', () => {
  const m = checkedCatalogBinding(product, terminals).model!;
  const fields = {
    ...catalogSimulationFields(m),
    Manufacturer: product.manufacturer,
    MPN: product.mpn,
  };
  const reopened = reopenParameterModel(fields, terminals);
  assert.deepEqual(reopened, m);
  const original = fields['Sim.Params']!;
  for (const text of [
    original + ' foo=0',
    original + ' iol=1',
    original.replace('iol=0.008', 'iol=0'),
    original + '\n.include other.lib',
    original.replace('ulimit=5.5', 'ulimit=1'),
    original.replace('tpd=5e-9', 'tpd=NaN'),
    '',
  ]) {
    assert.throws(() => reopenParameterModel({ ...fields, 'Sim.Params': text }, terminals));
  }
  assert.equal(
    reopenParameterModel({ ...fields, 'Sim.Library': 'other.lib' }, terminals),
    undefined,
  );
  assert.throws(() => reopenParameterModel(fields, { ...terminals, 5: 'IN' }));
});

test('every default template has disjoint terminal names, valid bounds and a unique subcircuit', () => {
  const unique = new Set<string>();
  for (const r of catalogRules) {
    assert(!unique.has(r.subcircuit));
    unique.add(r.subcircuit);
    const pins = Object.fromEntries(r.pins.map((n) => [n, r.pinNames[n]![0]]));
    const values = Object.fromEntries(
      Object.entries(r.rule!.defaults).map(([key, value]) => {
        assert.equal(typeof value, 'number');
        return [key, Number(value)];
      }),
    );
    const mapped = bindParameters([r], values, pins);
    assert.deepEqual(mapped?.pins, r.pins, r.id);
    assert.equal(bindParameters([r], { ...values, untrusted: 1 }, pins), undefined);
    assert.equal(
      bindParameters([r], { ...values, [Object.keys(values)[0]]: Infinity }, pins),
      undefined,
    );
    assert(!r.mpns.length && !!r.bundled);
  }
  assert(unique.size > 0);
});

test('two parameterized instances keep their own values alongside a privately scoped supplier file', () => {
  const id = 'catalog-rule-and',
    subcircuit = 'OPE_RULE_AND';
  const calls = [
    'X1 a b v 0 y ' + subcircuit + ' iol=0.02',
    'X2 a b v 0 z ' + subcircuit + ' iol=0.04',
  ];
  const deck = {
    netlist: [
      'test',
      '.include example-model-0.lib',
      '.include example-model-1.lib',
      ...calls,
      'X3 1 0 DIODE',
      '.save v(y) v(z)',
    ].join('\n'),
    assumptions: [],
    modelIds: [id, 'catalog-other'],
    modelInstances: [
      ...['X1', 'X2'].map((element) => ({ element, id, subcircuit, ports: 5 })),
      { element: 'X3', id: 'catalog-other', subcircuit: 'DIODE', ports: 2 },
    ],
  };
  const result = adaptSpiceModels(deck, () => assert.fail());
  for (const line of calls) assert(result.netlist.includes(line));
  assert.equal(result.netlist.match(/\.include example-model-0\.lib/g)?.length, 1);
  assert.match(result.netlist, /X3 1 0 OPENPE_SCOPED_0/);
});

test('disjoint supplier units form one physical package without merging terminals or modifying CAD', () => {
  const id = 'JLCPCB:C1234';
  const source =
    '(symbol "JLCPCB:C1234" (symbol "C1234_1_1" (pin input line (at 0 2.54 0) (name "A") (number "1"))) (symbol "C1234_2_1" (pin output line (at 0 2.54 0) (name "B") (number "2")) (rectangle (start -1 -1) (end 1 1))))';
  const symbol = parseSExpr(source),
    detail = { symbol, id, units: 2 };
  const actual = children(packageSymbol(detail, id), 'symbol');
  assert.deepEqual(symbol, parseSExpr(source));
  assert.equal(actual.length, 1);
  const pins = children(actual[0], 'pin');
  assert.deepEqual(
    pins.map((p) => val(child(p, 'number'))),
    ['1', '2'],
  );
  const dx = num(child(pins[1], 'at'));
  assert(dx > 0 && Math.abs(dx / 2.54 - Math.round(dx / 2.54)) < 1e-8);
  assert.equal(num(child(child(actual[0], 'rectangle')!, 'end')), dx + 1);
  assert.throws(() => packageSymbol(detail, 'JLCPCB:C9'));
  assert.throws(() => packageSymbol({ ...detail, units: 3 }, id));
  assert.throws(() =>
    packageSymbol({ ...detail, symbol: parseSExpr(source.replace('"2"', '"1"')) }, id),
  );
});

test('explicit catalog package sizes and physical numbering must agree', () => {
  for (const pkg of ['SOT-23-6', 'SC-70-6', 'SOIC-8', 'VSSOP-8', 'DIP-8', 'TSOP-6-1.5mm']) {
    assert.equal(
      checkedCatalogBinding({ ...product, package: pkg }, terminals).code,
      'PACKAGE_UNVERIFIED',
    );
  }
  assert(!checkedCatalogBinding({ ...product, package: '-' }, terminals).model);
  assert(!checkedCatalogBinding(product, { 1: 'A', 2: 'B', 3: 'GND', 4: 'Y', 6: 'VCC' }).model);
  for (const text of ['5ns@.V', '5ns@3.3V)', '5ns@(3.3V', '5ns@3..3V']) {
    const a = gate.map((x) =>
      x.attribute_name_en === 'Propagation Delay' ? row('Propagation Delay', text) : x,
    );
    assert.equal(catalogParameters('Logic Gates', a), undefined);
  }
});

test('an analog NC pad is a live switch contact only for an explicit SPDT mapping', () => {
  const attrs = [
    row('Switch Circuit', '2:1'),
    row('Number of Channels', '1'),
    row('Features', 'Bidirectional analog channel'),
    row('Ron', '5Ω'),
    row('Turn-on time', '30ns'),
    row('Turn-off time', '15ns'),
    row('Voltage - Supply', '1.8V~5.5V'),
    row('Con', '15pF'),
  ];
  const parameter_model = catalogParameters('Analog Switches, Multiplexers', attrs);
  const p = { ...product, package: 'SOT-23-6', parameter_model };
  const pins = { 1: 'NO', 2: 'GND', 3: 'NC', 4: 'COM', 5: 'VCC', 6: 'IN' };
  const selected = checkedCatalogBinding(p, pins).model;
  assert.equal(selected?.id, 'catalog-rule-spdt');
  assert.deepEqual(selected?.pins, ['4', '3', '1', '6', '5', '2']);
  assert.deepEqual(selected?.unusedPins, {});
  assert(!checkedCatalogBinding(p, { ...pins, 3: 'S1' }).model);
  assert(!checkedCatalogBinding(p, { ...pins, 6: 'IN#' }).model);
  assert(!catalogParameters('Analog Switches, Multiplexers', attrs.slice(0, -1)));
});
