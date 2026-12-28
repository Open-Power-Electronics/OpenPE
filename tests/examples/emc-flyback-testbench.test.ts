import {
  spiceCircuitForPages,
  defaultTransient,
  buildSpiceDeck,
  spiceNets,
} from '../../plugins/spice-simulation/domain/spice';
import { circuitFor, deckFor, sheetFor } from '../fixtures/power-examples';
import { projectSchematicPages } from '../../lib/kicad/project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ProjectCore } from '../../core/project-core';
import { parseCircuit, pinPositions } from '../../lib/circuit';
import { projectFromNativeFiles, projectNativeFiles } from '../../lib/project/model';
import { displayPartValue, partFields } from '../../lib/library/catalog';
import { preparePartProperties, simulationSourceProperties } from '../../lib/part-properties';
import { prepareSourceConversion } from '../../lib/simulation/source-conversion';
import { schematicPCBNets, pcbPinKey } from '../../lib/pcb/sync';
import { children, val } from '../../lib/kicad/sexpr';
import { onWire, samePoint } from '../../lib/schematic/wiring';
import { prepareEmcFlybackTestbench } from '../../scripts/examples/emc-flyback/testbench';

const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
const filename = 'examples/emc-flyback/emc-flyback.kicad_pro';
const refs = ['V1', 'R21', 'V2', 'R22', 'I1'];

test('the actual native EMC testbench has explicit virtual supplies/loads and preserves ground isolation', async () => {
  const project = projectFromNativeFiles(await readNativeProject(filename));
  const d = sheetFor(project, 'V1');
  assert.ok(!children(d.original!, 'text').some((text) => /^7\./.test(val(text))));
  assert.ok(
    children(d.original!, 'text').some((item) => val(item) === 'SIMULATION TESTBENCH (virtual)'),
  );
  const bench = refs.map((ref) => d.parts.find((part) => part.ref === ref)!);
  const x = bench.map((part) => part.x).sort((a, b) => a - b);
  for (let i = 2; i < x.length; i++) assert.ok(Math.abs(x[i] - x[i - 1] - (x[1] - x[0])) < 1e-8);
  assert.ok(bench.every((part) => part.y === bench[0].y && part.y > 32));
  const halfPitch = (x[1] - x[0]) / 2;
  const flagRails = d.parts
    .filter((part) => part.libId === 'power:PWR_FLAG')
    .map((flag) => {
      const [pin] = pinPositions(flag, d.libraries[flag.libId]);
      assert.equal(pin.y, bench[0].y);
      assert.ok(x.some((supplyX) => Math.abs(pin.x - supplyX - halfPitch) < 1e-8));
      assert.ok(!d.wires.some((wire) => onWire(pin, wire)));
      const labels = d.labels.filter((label) => samePoint(label, pin));
      assert.equal(labels.length, 1);
      return labels[0].text;
    });
  assert.deepEqual(flagRails.sort(), ['CHASSIS', 'PGND', 'SGND', 'VBUS', 'VOUT']);
  const native = schematicPCBNets(project.schematic, projectSchematicPages(project));
  const electrical = (ref: string, pin: string) =>
    native.findIndex((net) => net.pins.includes(pcbPinKey(ref, pin)));
  for (const [a, b] of [
    [
      ['V1', '1'],
      ['R21', '1'],
    ],
    [
      ['R21', '2'],
      ['J1', '1'],
    ],
    [
      ['V1', '2'],
      ['J2', '1'],
    ],
    [
      ['V2', '1'],
      ['J5', '1'],
    ],
    [
      ['V2', '2'],
      ['U1', '5'],
    ],
    [
      ['R22', '1'],
      ['D3', '1'],
    ],
    [
      ['I1', '1'],
      ['D3', '1'],
    ],
    [
      ['R22', '2'],
      ['U3', '3'],
    ],
    [
      ['I1', '2'],
      ['U3', '3'],
    ],
  ]) {
    assert.notEqual(electrical(a[0], a[1]), -1);
    assert.equal(electrical(a[0], a[1]), electrical(b[0], b[1]), `${a} must connect to ${b}`);
  }
  assert.notEqual(
    electrical('V1', '2'),
    electrical('R22', '2'),
    'Native PGND/SGND remain distinct.',
  );
  const circuit = circuitFor(project);
  const sim = spiceNets(circuit, ['PGND']);
  for (const ref of refs) {
    const part = d.parts.find((part) => part.ref === ref)!;
    assert.equal((partFields(part).Footprint || '').trim(), '');
    assert.notEqual(part.excludeFromSimulation, true);
    assert.ok(!project.pcb!.footprints.some((footprint) => footprint.symbolId === part.id));
    if (ref === 'V2') assert.equal(sim.node(part, '2'), '0');
    else assert.notEqual(sim.node(part, '2'), '0');
  }
  const deck = deckFor(project);
  assert.match(deck.netlist, /^V1 \w+ n\d+ DC 24$/m);
  assert.match(deck.netlist, /^V2 \w+ 0 DC 0$/m);
  assert.doesNotMatch(deck.netlist, /^(?:VVIN|VVCC|RVIN|RLOAD|ILOAD)\s/m);
  assert.equal(deck.traces.filter((trace) => trace.dissipation).length, 26);
  for (const ref of ['R21', 'R22'])
    assert.equal(
      deck.traces.find((trace) => trace.vector === `@${ref.toLowerCase()}[i]`)?.dissipation,
      undefined,
    );
});

test('native source/current edits change the solver stamps through Core and preserve PCB bytes and undo', async () => {
  const project = projectFromNativeFiles(await readNativeProject(filename));
  const core = new ProjectCore(project);
  const board = () =>
    projectNativeFiles(core.getSnapshot().project!).files.find((file) =>
      file.name.endsWith('.kicad_pcb'),
    )!.source;
  const before = core.getSnapshot().source;
  const boardBefore = board();
  const edit = (ref: string, key: string, value: string) => {
    const project = core.getSnapshot().project!,
      part = sheetFor(project, 'V1').parts.find((part) => part.ref === ref)!;
    const source = simulationSourceProperties(part)!;
    const rows = [
      ...Object.entries(partFields(part))
        .filter(([name]) => name !== 'Sim.Params')
        .map(([name, value]) => ({ name, value })),
      ...source.rows.map((row) => (row.sourceKey === key ? { ...row, value } : row)),
    ];
    const change = preparePartProperties(part, part.ref, displayPartValue(part), rows)!;
    core.execute('part.properties', {
      schematicId: sheetFor(project, 'V1').id,
      partId: part.id,
      reference: change.ref,
      value: change.value,
      fields: Object.entries(change.fields).map(([name, value]) => ({ name, value })),
    });
  };
  edit('V1', 'dc', '30');
  edit('V2', 'dc', '13');
  edit('I1', 'y1', '0.75');
  const current = core.getSnapshot().project!;
  const deck = deckFor(current);
  assert.match(deck.netlist, /^V1 \w+ n\d+ DC 30$/m);
  assert.match(deck.netlist, /^V2 \w+ 0 DC 13$/m);
  assert.match(deck.netlist, /^I1 emc_load n\d+ PULSE\(0\.75 /m);
  assert.equal(
    simulationSourceProperties(sheetFor(current, 'I1').parts.find((part) => part.ref === 'I1')!)!
      .rows[0].label,
    'Initial current (A)',
  );
  assert.equal(board(), boardBefore);
  const reopened = projectFromNativeFiles(projectNativeFiles(current));
  assert.equal(deckFor(reopened).netlist, deck.netlist);
  for (let i = 0; i < 3; i++) core.undo();
  assert.equal(core.getSnapshot().source, before);
});

test('current-source waveform conversion stays in its family; missing or malformed bench devices never use injected defaults', async () => {
  const project = projectFromNativeFiles(await readNativeProject(filename));
  const pages = projectSchematicPages(project);
  const bench = pages.find(({ circuit }) =>
    circuit.parts.some((part) => part.ref === 'I1'),
  )!.circuit;
  const compile = () => {
    const circuit = spiceCircuitForPages(pages);
    return buildSpiceDeck(circuit, defaultTransient(circuit));
  };
  const part = bench.parts.find((part) => part.ref === 'I1')!;
  const rows = [
    ...Object.entries(partFields(part))
      .filter(([name]) => name !== 'Sim.Params')
      .map(([name, value]) => ({ name, value })),
    ...simulationSourceProperties(part)!.rows,
  ];
  const change = prepareSourceConversion(part, part.ref, displayPartValue(part), rows, 'SIN')!;
  Object.assign(part, change);
  assert.equal(
    simulationSourceProperties(part)!.rows.find((row) => row.sourceKey === 'ampl')!.unit,
    'A',
  );
  assert.match(compile().netlist, /^I1 emc_load n\d+ SIN\(/m);
  part.fields!['Sim.Params'] = 'ampl=1 f=100\n.control';
  assert.throws(() => compile(), /simulation parameter/i);
  Object.assign(part, change);
  part.fields = { ...part.fields, 'Sim.Params': 'dc=0 ampl=1 f=100' };
  bench.parts = bench.parts.filter((part) => part.ref !== 'V2');
  assert.throws(() => compile(), /complete bundled/);
});

test('native testbench generation is idempotent and retains electrical records while removing section 7 notes', () => {
  const source = readFileSync(
    'resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_sch',
    'utf8',
  );
  const d = parseCircuit(source);
  const original = structuredClone(d.parts),
    wires = structuredClone(d.wires),
    labels = structuredClone(d.labels);
  prepareEmcFlybackTestbench(d);
  assert.deepEqual(d.parts.slice(0, original.length), original);
  assert.deepEqual(d.wires.slice(0, wires.length), wires);
  assert.deepEqual(d.labels.slice(0, labels.length), labels);
  assert.equal(d.parts.length, original.length + 5);
  assert.equal(d.wires.length, wires.length + 10);
  assert.equal(d.labels.length, labels.length + 10);
  assert.ok(!children(d.original!, 'text').some((item) => /^7\./.test(val(item))));
  const once = JSON.stringify(d);
  prepareEmcFlybackTestbench(d);
  assert.equal(JSON.stringify(d), once);
});
