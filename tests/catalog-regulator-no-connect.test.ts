import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogModelFor, catalogSimulationFields } from '../lib/catalog-models';
import { emptyCircuit, pinPositions, uid } from '../lib/circuit';
import { createLibraryPart } from '../lib/library';
import { parseSExpr } from '../lib/sexpr';
import { referenceTemplate } from '../scripts/headless-components.mjs';
import { createHeadlessProject } from '../scripts/headless-project.mjs';
import { buildSpiceDeck, defaultTransient } from '../plugins/spice-simulation/domain/spice';
import { buildSpiceDeck as serviceDeck } from '../plugins/spice-simulation/host/spice-format.mjs';

test('TPS7A1650 explicit floating pins keep the complete model netlist in both compilers', () => {
  const model = catalogModelFor('TPS7A1650DGNR', 'Texas Instruments (TI)')!;
  const names = ['OUT', 'DNC', 'PG', 'GND', 'EN', 'NC', 'DELAY', 'IN', 'EP'];
  const pins = names
    .map(
      (name, i) =>
        '(pin passive line (at 0 ' +
        i * 5.08 +
        ' 0) (length 2.54) (name "' +
        name +
        '") (number "' +
        (i + 1) +
        '"))',
    )
    .join(' ');
  const library = parseSExpr(
    '(symbol "Test:Regulator" (property "Reference" "U") (property "Value" "TPS7A1650") (symbol "Regulator_1_1" ' +
      pins +
      '))',
  );
  const part = createLibraryPart(emptyCircuit(), library, 0, 0);
  part.fields = {
    ...part.fields,
    MPN: model.mpns[0],
    Manufacturer: model.manufacturer,
    ...catalogSimulationFields(model),
  };
  const example = 'reference-lm2596-to220-5-buck';
  const session = createHeadlessProject({
    templates: [
      { id: 'regulator', part, library },
      referenceTemplate(example, 'V1', 'source'),
      referenceTemplate(example, 'R3', 'load'),
      referenceTemplate(example, '#PWR01', 'ground'),
    ],
  });
  session.applyDesign([
    { ref: 'V1', template: 'source', value: '12', x: 20, y: 60, nets: { 1: 'VIN', 2: 'GND' } },
    { ref: 'R1', template: 'load', value: '1000', x: 40, y: 60, nets: { 1: 'VOUT', 2: 'GND' } },
    { ref: '#PWR01', template: 'ground', x: 60, y: 70, nets: { 1: 'GND' } },
    {
      ref: 'U1',
      template: 'regulator',
      x: 90,
      y: 100,
      nets: {
        1: 'VOUT',
        2: null,
        3: null,
        4: 'GND',
        5: null,
        6: null,
        7: null,
        8: 'VIN',
        9: 'GND',
      },
    },
  ]);
  const circuit = session.project().schematic;
  const chip = circuit.parts.find((p) => p.ref === 'U1')!;
  const positions = pinPositions(chip, circuit.libraries[chip.libId]);
  const point = (pin: number) => ({ id: uid(), ...positions[pin - 1] });
  const marked = (...pins: number[]) => ({ ...circuit, noConnects: pins.map(point) });
  const open = marked(),
    allowed = marked(2, 3, 6, 7);
  const config = defaultTransient(open);
  for (const build of [buildSpiceDeck, serviceDeck]) {
    const full = build(open, config);
    assert.ok(full.modelIds?.includes(model.id));
    const stamp = full.netlist
      .split('\n')
      .find((line) => line.startsWith('X') && line.trimEnd().endsWith(' ' + model.subcircuit));
    assert.equal(stamp?.trim().split(/\s+/).length, model.pins.length + 2);
    assert.equal(build(allowed, config).netlist, full.netlist);
    assert.throws(() => build(marked(5), config), /no-connect marker at U1\.5/);
    assert.throws(() => build(marked(8), config), /no-connect marker at U1\.8/);
    assert.throws(
      () =>
        build(
          { ...allowed, labels: [...allowed.labels, { ...point(3), text: 'CONNECTED' }] },
          config,
        ),
      /no-connect marker at U1\.3/,
    );
    assert.throws(
      () =>
        build(
          {
            ...allowed,
            wires: [
              ...allowed.wires,
              { id: uid(), a: point(7), b: { x: positions[6].x + 5.08, y: positions[6].y } },
            ],
          },
          config,
        ),
      /no-connect marker at U1\.7/,
    );
  }
});
