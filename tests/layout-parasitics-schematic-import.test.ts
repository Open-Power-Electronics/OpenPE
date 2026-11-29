import assert from 'node:assert/strict';
import test from 'node:test';
import { ProjectCore } from '../core/project-core';
import { pcbPinKey, schematicPCBNets } from '../lib/pcb-sync';
import {
  findSchematic,
  parseProject,
  projectFromNativeFiles,
  projectNativeFiles,
  type Project,
} from '../lib/project';
import sources from '../lib/reference-examples.json';
import { child, val } from '../lib/sexpr';
import { measureLayoutParasitics } from '../plugins/layout-parasitics/domain/measurement';
import { extractLayoutParasiticsNetwork } from '../plugins/layout-parasitics/domain/network';
import {
  PARASITICS_SCHEMATIC_BRANCH_LIMIT,
  prepareParasiticsSchematicImport,
} from '../plugins/layout-parasitics/domain/schematic-import';

const fixture = 'reference-lm2596-to220-5-buck';

function nativePad(project: Project, ref: string, number: string) {
  const part = project.schematic.parts.find((part) => part.ref === ref)!;
  return project
    .pcb!.footprints.find(({ symbolId }) => symbolId === part.id)!
    .pads.find((pad) => pad.number === number)!;
}

test('the imported native sheet retains all extracted R/L and pad topology and undoes in one step', () => {
  const core = new ProjectCore(parseProject(sources[fixture]));
  const before = core.getSnapshot().project!;
  const originalFiles = projectNativeFiles(before);
  const pcb = before.pcb!;
  const net = pcb.nets.find(({ name }) => name === '/VOUT')!;
  const input = { boardId: pcb.id, netId: net.id };
  const network = extractLayoutParasiticsNetwork(pcb, before.schematic, input);
  const prepared = prepareParasiticsSchematicImport(before, input);
  assert.equal(prepared.branchCount, 8);
  assert.equal(prepared.portCount, 4);
  assert.equal(prepared.frequencyHz, 0);
  assert.equal(prepared.schematicTitle, 'Copper R-L · /VOUT');
  assert.equal(prepared.project.schematic, before.schematic);
  assert.equal(prepared.project.pcb, pcb);
  assert.equal(core.commitProject(prepared.project), true);
  assert.equal(core.getSnapshot().undoDepth, 1);
  const native = projectNativeFiles(core.getSnapshot().project!);
  assert.equal(native.files.length, originalFiles.files.length + 1);
  for (const original of originalFiles.files)
    assert.deepEqual(
      native.files.find(({ name }) => name === original.name),
      original,
    );

  const restored = projectFromNativeFiles(native);
  const sheet = findSchematic(restored, prepared.schematicId)!;
  assert.equal(sheet.parts.length, network.branches.length * 2);
  assert.equal(sheet.wires.length, network.branches.length * 3);
  assert.ok(sheet.labels.every(({ scope }) => scope === undefined));
  const byPin = new Map(
    schematicPCBNets(sheet).flatMap((net) => net.pins.map((pin) => [pin, net] as const)),
  );
  for (const [index, branch] of network.branches.entries()) {
    const [resistor, inductor] = sheet.parts.slice(index * 2, index * 2 + 2);
    assert.equal(resistor.libId, 'Device:R');
    assert.equal(inductor.libId, 'Device:L');
    assert.equal(val(child(resistor.raw!, 'on_board')), 'no');
    assert.equal(val(child(inductor.raw!, 'on_board')), 'no');
    assert.equal(Number(resistor.value.slice(0, -1)), branch.resistanceOhm);
    assert.equal(Number(inductor.value.slice(0, -1)), branch.inductanceNh * 1e-9);
    const resistorNets = ['1', '2'].map((number) => byPin.get(pcbPinKey(resistor.ref, number)));
    const inductorNets = ['1', '2'].map((number) => byPin.get(pcbPinKey(inductor.ref, number)));
    const junction = resistorNets.find((net) => net && inductorNets.includes(net));
    assert.ok(junction);
    assert.equal(junction.pins.length, 2);
    assert.match(junction.name, /^Net-/);
    assert.equal(resistorNets.find((net) => net !== junction)?.name.split('_')[0], branch.from);
    assert.equal(inductorNets.find((net) => net !== junction)?.name.split('_')[0], branch.to);
  }
  assert.equal(byPin.size, network.branches.length * 4);
  assert.ok(sheet.labels.some(({ text }) => /_J2_1$/.test(text)));
  const originalRefs = new Set(before.schematic.parts.map(({ ref }) => ref));
  assert.ok(sheet.parts.every(({ ref }) => !originalRefs.has(ref)));
  const again = prepareParasiticsSchematicImport(core.getSnapshot().project!, input);
  assert.equal(again.schematicTitle, 'Copper R-L · /VOUT 2');
  assert.notEqual(again.schematicId, prepared.schematicId);
  core.execute('history.undo');
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalFiles);
});

test('frequency-specific SPICE and native schematic retain the evaluated branch values', () => {
  const project = parseProject(sources[fixture]);
  const pcb = project.pcb!;
  const { id: netId } = pcb.nets.find(({ name }) => name === '/VOUT')!;
  const input = { boardId: pcb.id, netId, frequencyHz: 100_000_000 };
  const network = extractLayoutParasiticsNetwork(pcb, project.schematic, input);
  const prepared = prepareParasiticsSchematicImport(project, input);
  const restored = projectFromNativeFiles(projectNativeFiles(prepared.project));
  const sheet = findSchematic(restored, prepared.schematicId)!;
  assert.equal(prepared.frequencyHz, input.frequencyHz);
  assert.equal(sheet.title, 'Copper R-L · /VOUT · 100000000 Hz');
  assert.match(network.spice, /^\* R\/L values evaluated at 100000000 Hz$/m);
  for (const [index, { id, from, to, resistanceOhm, inductanceNh }] of network.branches.entries()) {
    const inductanceH = inductanceNh * 1e-9;
    const [resistor, inductor] = sheet.parts.slice(index * 2, index * 2 + 2);
    assert.equal(Number(resistor.value.slice(0, -1)), resistanceOhm);
    assert.equal(Number(inductor.value.slice(0, -1)), inductanceH);
    assert.ok(network.spice.includes(`R${id} ${from} rl${id} ${resistanceOhm}\n`));
    assert.ok(network.spice.includes(`L${id} rl${id} ${to} ${inductanceH}\n`));
  }
});

test('terminal import writes the measured AC route as one virtual native R/L pair and one undo', () => {
  const core = new ProjectCore(parseProject(sources[fixture]));
  const before = core.getSnapshot().project!;
  const originalFiles = projectNativeFiles(before);
  const pcb = before.pcb!;
  const input = {
    boardId: pcb.id,
    startId: nativePad(before, 'J1', '2').id,
    endId: nativePad(before, 'J2', '2').id,
    frequencyHz: 100_000_000,
  };
  const measurement = measureLayoutParasitics(pcb, input);
  assert.notEqual(measurement.shortestResistanceOhm, measurement.equivalentResistanceOhm);
  const prepared = prepareParasiticsSchematicImport(before, input);
  assert.equal(prepared.branchCount, 1);
  assert.equal(prepared.portCount, 2);
  assert.equal(prepared.frequencyHz, input.frequencyHz);
  assert.equal(prepared.schematicTitle, 'Copper R-L · GND · Terminal · 100000000 Hz');
  assert.equal(prepared.project.schematic, before.schematic);
  assert.equal(prepared.project.pcb, pcb);
  assert.equal(core.commitProject(prepared.project), true);
  assert.equal(core.getSnapshot().undoDepth, 1);
  const native = projectNativeFiles(core.getSnapshot().project!);
  assert.equal(native.files.length, originalFiles.files.length + 1);
  assert.deepEqual(
    native.files.filter(({ name }) => originalFiles.files.some((file) => file.name === name)),
    originalFiles.files,
  );

  const sheet = findSchematic(projectFromNativeFiles(native), prepared.schematicId)!;
  const [resistor, inductor] = sheet.parts;
  assert.equal(sheet.parts.length, 2);
  assert.equal(sheet.wires.length, 3);
  assert.deepEqual(
    sheet.labels.map(({ text }) => text),
    ['J1.2', 'J2.2'],
  );
  assert.ok(sheet.labels.every(({ scope }) => scope === undefined));
  assert.equal(resistor.libId, 'Device:R');
  assert.equal(inductor.libId, 'Device:L');
  assert.equal(val(child(resistor.raw!, 'on_board')), 'no');
  assert.equal(val(child(inductor.raw!, 'on_board')), 'no');
  assert.equal(resistor.value, `${measurement.shortestResistanceOhm}Ω`);
  assert.equal(inductor.value, `${measurement.routeSelfInductanceNh * 1e-9}H`);
  const nets = schematicPCBNets(sheet);
  const pins = (ref: string) => ['1', '2'].map((number) => pcbPinKey(ref, number));
  const resistorPins = pins(resistor.ref);
  const inductorPins = pins(inductor.ref);
  assert.equal(nets.length, 3);
  assert.ok(
    nets.some(
      ({ name, pins }) => name === 'J1.2' && pins.length === 1 && resistorPins.includes(pins[0]),
    ),
  );
  assert.ok(
    nets.some(
      ({ name, pins }) => name === 'J2.2' && pins.length === 1 && inductorPins.includes(pins[0]),
    ),
  );
  assert.ok(
    nets.some(
      ({ pins }) =>
        pins.length === 2 &&
        resistorPins.some((pin) => pins.includes(pin)) &&
        inductorPins.some((pin) => pins.includes(pin)),
    ),
  );
  core.execute('history.undo');
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalFiles);
});

test('terminal import labels a via in board millimetres and defaults to DC', () => {
  const project = parseProject(sources[fixture]);
  const pcb = project.pcb!;
  const pad = nativePad(project, 'J2', '2');
  const via = pcb.vias.find(({ netId }) => netId === pad.netId)!;
  const prepared = prepareParasiticsSchematicImport(project, {
    boardId: pcb.id,
    startId: via.id,
    endId: pad.id,
  });
  assert.equal(prepared.frequencyHz, 0);
  assert.equal(prepared.schematicTitle, 'Copper R-L · GND · Terminal');
  const sheet = findSchematic(
    projectFromNativeFiles(projectNativeFiles(prepared.project)),
    prepared.schematicId,
  )!;
  assert.deepEqual(
    sheet.labels.map(({ text }) => text),
    [`Via_${via.x}_${via.y}`, 'J2.2'],
  );
});

test('oversized extraction and a stale PCB reject native import without changing the current project', () => {
  const core = new ProjectCore(parseProject(sources[fixture]));
  const before = core.getSnapshot();
  const project = before.project!;
  const pcb = project.pcb!;
  const ground = pcb.nets.find(({ name }) => name === 'GND')!;
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { boardId: pcb.id, netId: ground.id }),
    new RegExp(`up to ${PARASITICS_SCHEMATIC_BRANCH_LIMIT} R/L branches`),
  );
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { boardId: 'stale', netId: ground.id }),
    /no longer in the project/,
  );
  assert.equal(core.getSnapshot(), before);
});

test('invalid terminal pairs reject native import without adding a sheet', () => {
  const core = new ProjectCore(parseProject(sources[fixture]));
  const before = core.getSnapshot();
  const project = before.project!;
  const startId = nativePad(project, 'J2', '1').id;
  const input = { boardId: project.pcb!.id, startId };
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { ...input, boardId: 'stale', endId: 'stale' }),
    /no longer in the project/,
  );
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { ...input, endId: 'stale' }),
    /terminal no longer exists/,
  );
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { ...input, endId: startId }),
    /distinct terminals/,
  );
  assert.throws(
    () =>
      prepareParasiticsSchematicImport(project, {
        ...input,
        endId: nativePad(project, 'J2', '2').id,
      }),
    /same assigned net/,
  );
  assert.equal(core.getSnapshot(), before);
});
