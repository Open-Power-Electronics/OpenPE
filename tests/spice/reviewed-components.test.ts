import assert from 'node:assert/strict';
import test from 'node:test';
import { ProjectCore } from '../../core/project-core';
import type { Circuit } from '../../lib/circuit';
import { parseSExpr } from '../../lib/kicad/sexpr';
import { partFields } from '../../lib/library/catalog';
import {
  prepareSimulationLibrarySelection,
  prepareSimulationModelSelection,
} from '../../lib/library/model-selection';
import { createProject, projectFromNativeFiles } from '../../lib/project/model';
import type { ExternalModelDeclaration } from '../../lib/simulation/model-binding';
import { simulationModelReferenceForFile } from '../../lib/simulation/models';
import {
  buildSpiceDeck,
  defaultTransient,
  simulationSupportError,
} from '../../plugins/spice-simulation/domain/spice';
import { prepareComponentLibrary } from '../../plugins/spice-simulation/host/spice-model-adapters.mjs';
import reviewed from '../../plugins/spice-simulation/resources/reviewed-libraries.json';
import { verifyProjectModelBytes } from '../../server/project/model-files.mjs';
import { switchingStageFixture } from '../fixtures/switching-stage';
import { followerFixture } from '../fixtures/spice-follower';

function select(d: Circuit, source: string) {
  const item = reviewed.find((model) => model.source === source)!;
  const part = d.parts.find((p) => p.libId === item.symbol)!;
  const declarations: ExternalModelDeclaration[] = [
    {
      name: item.name,
      kind: item.device === 'SUBCKT' ? 'subcircuit' : 'model',
      ...(item.device !== 'SUBCKT' && { device: item.device }),
      pins: [...item.terminals],
    },
  ];
  const current = prepareSimulationLibrarySelection(
    part,
    partFields(part),
    item.file,
    declarations,
  );
  const fields = prepareSimulationModelSelection(d, part, current, {
    source: 'external',
    name: item.name,
    declarations,
  });
  return { item, part, fields };
}

test('reviewed Buck declarations retain manufacturer terminal order across native Save and undo', () => {
  const pins: Record<string, string> = {
    infineon: '2=1 1=2 3=3',
    vishay: '2=1 1=2 3=3',
    onsemi: '2=1 1=2 3=3',
    st: '2=A 1=K',
    nexperia: '2=1 1=2',
    coilcraft: '1=1 2=2',
    wurth: '1=1 2=2',
  };
  for (const [source, order] of Object.entries(pins)) {
    const d = switchingStageFixture();
    const { item, part, fields } = select(d, source);
    assert.equal(fields['Sim.Pins'], order, source);
    const core = new ProjectCore(createProject(d));
    const before = core.getNativeFiles();
    core.execute('part.properties', {
      partId: part.id,
      schematicId: d.id,
      reference: part.ref,
      value: part.value,
      fields: Object.entries(fields).map(([name, value]) => ({ name, value })),
    });
    const project = projectFromNativeFiles(core.getNativeFiles());
    assert.equal(project.simulationModels, undefined);
    const reopened = project.schematic;
    assert.equal(partFields(reopened.parts.find((p) => p.ref === part.ref)!)['Sim.Pins'], order);
    const deck = buildSpiceDeck(reopened, defaultTransient(reopened));
    assert.deepEqual(deck.modelIds, [item.id]);
    assert.match(deck.netlist, /^\.include example-model-0\.lib$/m);
    assert.ok(deck.netlist.includes(' ' + item.name + '\n'));
    const current = deck.traces.find((t) =>
      t.targets?.some((target) => target.id === part.id && target.kind === 'current'),
    );
    assert.match(current!.vector, /^i\(vsense(?:sw|\d+)\)$/);
    assert.equal(current!.dissipation, undefined);
    assert.equal(core.getSnapshot().undoDepth, 1);
    core.undo();
    assert.deepEqual(core.getNativeFiles(), before);
  }
});

test('three reviewed Buck models can coexist without reviving inactive bindings or generic device calls', () => {
  const d = switchingStageFixture();
  const inputs = ['onsemi', 'st', 'wurth'].map((source) => {
    const choice = select(d, source);
    choice.part.fields = choice.fields;
    return choice;
  });
  const settings = defaultTransient(d);
  const deck = buildSpiceDeck(d, settings);
  assert.deepEqual(
    deck.modelIds,
    inputs.map(({ item }) => item.id),
  );
  assert.equal((deck.netlist.match(/^\.include/gm) || []).length, 3);
  assert.doesNotMatch(deck.netlist, /OPENPE_SWITCH|OPENPE_DIODE/);
  const [mos, diode, inductor] = inputs;
  diode.part.fields = { ...diode.fields, 'Sim.Pins': '1=A 2=K' };
  assert.throws(() => buildSpiceDeck(d, settings), /restore the reviewed/);
  diode.part.fields = diode.fields;
  inductor.part.fields = { ...inductor.fields, 'OpenPE.InitialCurrent': '1' };
  assert.throws(() => buildSpiceDeck(d, settings), /restore the reviewed/);
  inductor.part.fields = inductor.fields;
  mos.part.fields = { ...mos.fields, 'Sim.Params': 'untrusted' };
  assert.match(simulationSupportError(d), /restore the reviewed/);
  mos.part.fields = { ...mos.fields, 'Sim.Name': '2n7000\n.control' };
  assert.throws(() => buildSpiceDeck(d, settings), /not included or supported/);
  mos.part.fields = { ...mos.fields, 'Sim.Library': 'models/local.lib' };
  assert.throws(() => buildSpiceDeck(d, settings), /not included or supported/);
  for (const { part, fields } of inputs) {
    part.fields = prepareSimulationModelSelection(d, part, fields, { source: 'basic' });
    assert.equal(partFields(part)['Sim.Library'], fields['Sim.Library']);
  }
  const basic = buildSpiceDeck(d, settings);
  assert.equal(basic.modelIds?.length ?? 0, 0);
  assert.match(basic.netlist, /SMAIN .*OPENPE_SWITCH/);
  assert.match(basic.netlist, /^D\d+ .*OPENPE_DIODE$/m);
  assert.doesNotMatch(basic.netlist, /\.include/);
});

test('supplied model metadata cannot replace the original library bytes before private preparation', () => {
  for (const { id, sha256, file } of reviewed) {
    const definition = simulationModelReferenceForFile(file)!;
    assert.deepEqual(definition, { id, sha256, file });
    const bytes = Buffer.from('.subckt altered A B\nR1 A B 100\n.ends\n');
    assert.throws(() => verifyProjectModelBytes(definition, bytes), /integrity/);
    assert.throws(() => prepareComponentLibrary(id, bytes), /integrity/);
  }
});

// Deliberately minimal pin fixture for the offline compiler checks. The live
// desktop check separately resolves the upstream MCP6001-OT symbol and parent.
const amplifier = () =>
  parseSExpr(`(symbol "Amplifier_Operational:MCP6001-OT"
  (property "Reference" "U") (property "Value" "MCP6001-OT")
  (symbol "MCP6001-OT_1_1"
    (pin output line (at 7.62 0 180) (length 2.54) (name "") (number "1"))
    (pin power_in line (at -2.54 -7.62 90) (length 3.81) (name "V-") (number "2"))
    (pin input line (at -7.62 2.54 0) (length 2.54) (name "+") (number "3"))
    (pin input line (at -7.62 -2.54 0) (length 2.54) (name "-") (number "4"))
    (pin power_in line (at -2.54 7.62 270) (length 3.81) (name "V+") (number "5"))))`);

test('the MCP6001 follower compiles actual connectivity, checked sources and a passive load', () => {
  const d = followerFixture(amplifier());
  const { item, part, fields } = select(d, 'microchip');
  const settings = defaultTransient(d);
  assert.match(simulationSupportError(d), /verified MCP6001/);
  assert.equal(fields['Sim.Pins'], '3=1 4=2 5=3 2=4 1=5');
  part.fields = fields;
  const deck = buildSpiceDeck(d, settings);
  assert.deepEqual(deck.modelIds, [item.id]);
  assert.match(deck.netlist, /^XAMP n\d+ n\d+ n\d+ 0 outputpin MCP6001$/m);
  assert.match(deck.netlist, /^VIN n\d+ 0 PULSE\(0\.5 2\.5 /m);
  assert.match(deck.netlist, /^RLOAD n\d+ 0 10000$/m);
  assert.equal(deck.traces[0].label, 'V(OUT)');
  assert.throws(() => buildSpiceDeck(d, { ...settings, voltage: 3 }), /Only Duration/);
  const supply = d.parts.find((p) => p.ref === 'V1')!;
  supply.value = '1';
  assert.throws(() => buildSpiceDeck(d, settings), /supply/);
  supply.value = '5';
  const stimulus = d.parts.find((p) => p.ref === 'V2')!;
  const original = stimulus.fields;
  stimulus.fields = { ...original, 'OpenPE.ModelSource': 'basic', 'OpenPE.SourceType': 'PULSE' };
  assert.deepEqual(buildSpiceDeck(d, settings), deck);
  stimulus.fields = { ...original, 'OpenPE.ModelSource': 'basic', 'OpenPE.SourceType': 'SIN' };
  assert.throws(() => buildSpiceDeck(d, settings), /unsupported voltage follower/);
  stimulus.fields = {
    ...original,
    'Sim.Params': 'y1=0 y2=1 td=1u tr=1u tf=1u tw=1u per=10u\n.shell',
  };
  assert.throws(() => buildSpiceDeck(d, settings));
  stimulus.fields = original;
  d.wires.pop();
  assert.throws(() => buildSpiceDeck(d, settings), /Connect output/);
});
