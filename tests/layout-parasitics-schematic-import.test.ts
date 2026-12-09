import assert from 'node:assert/strict';
import test from 'node:test';
import { ProjectCore } from '../core/project-core';
import { pinPositions, uid } from '../lib/circuit';
import { PCBProjectSync } from '../lib/pcb-project-sync';
import { pcbPinKey, schematicPCBNets } from '../lib/pcb-sync';
import {
  findSchematic,
  parseProject,
  projectSchematicPages,
  projectFromNativeFiles,
  projectNativeFiles,
  type Project,
} from '../lib/project';
import sources from '../lib/reference-examples.json';
import { schematicSheetBlocks } from '../lib/schematic-hierarchy';
import { schematicLabelPose } from '../lib/schematic-view';
import { child, val } from '../lib/sexpr';
import { reduceCopperNetwork } from '../plugins/layout-parasitics/domain/connection-simplification';
import { measureLayoutParasitics } from '../plugins/layout-parasitics/domain/measurement';
import { extractLayoutParasiticsNetwork } from '../plugins/layout-parasitics/domain/network';
import {
  parasiticsSchematicBranchCapacity,
  prepareParasiticsSchematicImport,
} from '../plugins/layout-parasitics/domain/schematic-import';
import { passiveValue } from '../plugins/spice-simulation/domain/spice';

const fixture = 'reference-lm2596-to220-5-buck';

function nativePad(project: Project, ref: string, number: string) {
  const part = project.schematic.parts.find((part) => part.ref === ref)!;
  return project
    .pcb!.footprints.find(({ symbolId }) => symbolId === part.id)!
    .pads.find((pad) => pad.number === number)!;
}

function expectRoundedValue(actual: string, modeled: number, kind: 'R' | 'L') {
  const rounded = Number(modeled.toPrecision(2));
  assert.ok(Math.abs(passiveValue(actual, kind) / rounded - 1) < 1e-12, `${actual} at ${modeled}`);
}

test('one native child sheet holds every R/L branch and undoes with its parent block', () => {
  const project = parseProject(sources[fixture]);
  const sync = new PCBProjectSync(project);
  const core = new ProjectCore(project, {
    prepare: (next, previous) => sync.prepare(next, previous)?.project ?? next,
  });
  const before = core.getSnapshot().project!;
  const originalFiles = projectNativeFiles(before);
  const pcb = before.pcb!;
  const net = pcb.nets.find(({ name }) => name === '/VOUT')!;
  const input = { boardId: pcb.id, netId: net.id };
  const network = extractLayoutParasiticsNetwork(pcb, before.schematic, input);
  const reduced = reduceCopperNetwork(network);
  const prepared = prepareParasiticsSchematicImport(before, input);
  assert.ok(reduced.branches.length < network.branches.length);
  assert.equal(prepared.branchCount, 3);
  assert.equal(prepared.branchCount, reduced.branches.length);
  assert.equal(prepared.portCount, 4);
  assert.equal(prepared.frequencyHz, 0);
  assert.equal(prepared.blockTitle, 'Inherited R/L · /VOUT');
  assert.notEqual(prepared.schematicId, before.schematic.id);
  assert.equal(prepared.project.schematic.title, before.schematic.title);
  assert.equal(prepared.project.pcb, pcb);
  assert.equal(core.commitProject(prepared.project), true);
  assert.equal(core.getSnapshot().undoDepth, 1);
  const native = projectNativeFiles(core.getSnapshot().project!);
  assert.deepEqual(
    native.files.map(({ name }) => name).sort(),
    [...originalFiles.files.map(({ name }) => name), 'copper-rl.kicad_sch'].sort(),
  );
  const otherFiles = (files: typeof native) =>
    files.files.filter(({ name }) => !name.endsWith('.kicad_sch'));
  assert.deepEqual(otherFiles(native), otherFiles(originalFiles));

  const restored = projectFromNativeFiles(native);
  assert.deepEqual(restored.schematic.parts, projectFromNativeFiles(originalFiles).schematic.parts);
  const parentBlock = schematicSheetBlocks(restored.schematic).find(
    ({ id }) => id === prepared.blockId,
  )!;
  assert.equal(parentBlock.file, 'copper-rl.kicad_sch');
  assert.equal(parentBlock.name, prepared.blockTitle);
  const sheet = findSchematic(restored, prepared.schematicId)!;
  const { parts: added, labels: appendedLabels, wires: appendedWires } = sheet;
  assert.equal(added.length, reduced.branches.length * 2);
  assert.deepEqual(
    added.map(({ value }) => value),
    ['3.2 mΩ', '3.1 nH', '5.6 mΩ', '5.9 nH', '49 mΩ', '21 nH'],
  );
  assert.equal(appendedWires.length, reduced.branches.length * 3);
  assert.ok(appendedLabels.every(({ scope }) => scope === undefined));
  assert.deepEqual(
    appendedLabels.map(({ text }) => text),
    ['L1.2', 'C2.1', 'J2.1', 'C2.1', 'C2.1', 'R1.1'],
  );
  const { x, y, width, height } = prepared.bounds;
  assert.ok(
    width < 49.53 && height <= 35,
    `Expected a compact frame, received ${width} × ${height} mm.`,
  );
  const inside = (point: { x: number; y: number }) =>
    point.x > x && point.x < x + width && point.y > y && point.y < y + height;
  assert.ok(added.every(inside));
  assert.ok(appendedLabels.every(inside));
  assert.ok(appendedWires.every(({ a, b }) => inside(a) && inside(b)));
  assert.ok(before.schematic.parts.every((part) => part.x < parentBlock.x));
  const byPin = new Map(
    schematicPCBNets(sheet).flatMap((net) => net.pins.map((pin) => [pin, net] as const)),
  );
  assert.deepEqual(schematicPCBNets(restored.schematic), schematicPCBNets(before.schematic));
  for (const [index] of reduced.branches.entries()) {
    const [resistor, inductor] = added.slice(index * 2, index * 2 + 2);
    const [start, end] = appendedLabels.slice(index * 2, index * 2 + 2);
    assert.equal(start.rotation, 180);
    assert.equal(end.rotation, 0);
    assert.ok(start.raw);
    const leftPosition = child(start.raw, 'at');
    const leftEffects = child(start.raw, 'effects');
    assert.ok(leftPosition && leftEffects);
    assert.ok(start.raw.indexOf(leftPosition) < start.raw.indexOf(leftEffects));
    assert.deepEqual(child(leftEffects, 'justify'), ['justify', 'right', 'bottom']);
    assert.deepEqual(child(child(end.raw!, 'effects')!, 'justify'), ['justify', 'left', 'bottom']);
    assert.deepEqual(schematicLabelPose(start), { rotation: 0, x: 0, y: -1.5, anchor: 'end' });
    const endPose = schematicLabelPose(end);
    assert.deepEqual(
      { ...endPose, rotation: Math.abs(endPose.rotation) },
      {
        rotation: 0,
        x: 0,
        y: -1.5,
        anchor: 'start',
      },
    );
    assert.ok(inside({ x: start.x - start.text.length, y: start.y - 3 }));
    assert.ok(inside({ x: end.x + end.text.length, y: end.y - 3 }));
    const left = appendedWires.find(({ a }) => a.x === start.x && a.y === start.y)!;
    const right = appendedWires.find(({ b }) => b.x === end.x && b.y === end.y)!;
    const leftLength = left.b.x - left.a.x;
    const rightLength = right.b.x - right.a.x;
    assert.equal(left.a.y, left.b.y);
    assert.equal(right.a.y, right.b.y);
    assert.ok(leftLength > 0 && Math.abs(leftLength - rightLength) < 1e-8);
    const resistorIn = pinPositions(resistor, sheet.libraries[resistor.libId]).sort(
      (a, b) => a.x - b.x,
    )[0];
    const inductorOut = pinPositions(inductor, sheet.libraries[inductor.libId]).sort(
      (a, b) => b.x - a.x,
    )[0];
    assert.deepEqual(left.b, { x: resistorIn.x, y: resistorIn.y });
    assert.deepEqual(right.a, { x: inductorOut.x, y: inductorOut.y });
    assert.equal(resistor.libId, 'Device:R');
    assert.equal(inductor.libId, 'Device:L');
    assert.equal(val(child(resistor.raw!, 'on_board')), 'no');
    assert.equal(val(child(inductor.raw!, 'on_board')), 'no');
    assert.equal(val(child(resistor.raw!, 'exclude_from_sim')), 'yes');
    assert.equal(val(child(inductor.raw!, 'exclude_from_sim')), 'yes');
    const resistorNets = ['1', '2'].map((number) => byPin.get(pcbPinKey(resistor.ref, number)));
    const inductorNets = ['1', '2'].map((number) => byPin.get(pcbPinKey(inductor.ref, number)));
    const junction = resistorNets.find((net) => net && inductorNets.includes(net));
    assert.ok(junction);
    assert.equal(junction.pins.length, 2);
    assert.match(junction.name, /^Net-/);
    assert.equal(resistorNets.find((net) => net !== junction)?.name, start.text);
    assert.equal(inductorNets.find((net) => net !== junction)?.name, end.text);
  }
  const originalRefs = new Set(before.schematic.parts.map(({ ref }) => ref));
  assert.ok(added.every(({ ref }) => !originalRefs.has(ref)));
  const again = prepareParasiticsSchematicImport(core.getSnapshot().project!, {
    ...input,
    parentSchematicId: prepared.schematicId,
  });
  assert.notEqual(again.schematicId, prepared.schematicId);
  assert.notEqual(again.blockId, prepared.blockId);
  const reopened = projectFromNativeFiles(projectNativeFiles(again.project, 'Renamed.kicad_pro'));
  const nested = projectSchematicPages(reopened).find(
    ({ circuit }) => circuit.id === again.schematicId,
  )!;
  assert.equal(nested.parentId, prepared.schematicId);
  assert.deepEqual(
    nested.circuit.labels.map(({ text }) => text),
    appendedLabels.map(({ text }) => text),
  );
  assert.ok(nested.circuit.parts.every(({ ref }) => !added.some((part) => part.ref === ref)));
  core.execute('history.undo');
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalFiles);
});

test('frequency-specific SPICE retains precision and native schematic values round to two digits', () => {
  const project = parseProject(sources[fixture]);
  const pcb = project.pcb!;
  const { id: netId } = pcb.nets.find(({ name }) => name === '/VOUT')!;
  const input = { boardId: pcb.id, netId, frequencyHz: 25_000_000 };
  const network = extractLayoutParasiticsNetwork(pcb, project.schematic, input);
  const prepared = prepareParasiticsSchematicImport(project, input);
  const schematic = findSchematic(
    projectFromNativeFiles(projectNativeFiles(prepared.project)),
    prepared.schematicId,
  )!;
  const added = schematic.parts;
  assert.equal(prepared.frequencyHz, input.frequencyHz);
  assert.equal(prepared.blockTitle, 'Inherited R/L · /VOUT · 25 MHz');
  assert.match(network.spice, /^\* R\/L values evaluated at 25000000 Hz$/m);
  assert.equal(added[0].value, '4.0 mΩ');
  for (const [index, { resistanceOhm, inductanceNh }] of reduceCopperNetwork(
    network,
  ).branches.entries()) {
    const [resistor, inductor] = added.slice(index * 2, index * 2 + 2);
    expectRoundedValue(resistor.value, resistanceOhm, 'R');
    expectRoundedValue(inductor.value, inductanceNh * 1e-9, 'L');
  }
  for (const { id, from, to, resistanceOhm, inductanceNh } of network.branches) {
    assert.ok(network.spice.includes(`R${id} ${from} rl${id} ${resistanceOhm}\n`));
    assert.ok(network.spice.includes(`L${id} rl${id} ${to} ${inductanceNh * 1e-9}\n`));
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
  assert.equal(prepared.blockTitle, 'Inherited R/L · GND · Terminal · 100 MHz');
  assert.notEqual(prepared.schematicId, before.schematic.id);
  assert.equal(prepared.project.pcb, pcb);
  assert.equal(core.commitProject(prepared.project), true);
  assert.equal(core.getSnapshot().undoDepth, 1);
  const native = projectNativeFiles(core.getSnapshot().project!);
  assert.equal(native.files.length, originalFiles.files.length + 1);
  assert.deepEqual(
    native.files.filter(({ name }) => !name.endsWith('.kicad_sch')),
    originalFiles.files.filter(({ name }) => !name.endsWith('.kicad_sch')),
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
  expectRoundedValue(resistor.value, measurement.shortestResistanceOhm, 'R');
  expectRoundedValue(inductor.value, measurement.routeSelfInductanceNh * 1e-9, 'L');
  const pins = (ref: string) => ['1', '2'].map((number) => pcbPinKey(ref, number));
  const resistorPins = pins(resistor.ref);
  const inductorPins = pins(inductor.ref);
  const addedPins = new Set([...resistorPins, ...inductorPins]);
  const nets = schematicPCBNets(sheet).filter(({ pins }) => pins.some((pin) => addedPins.has(pin)));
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
  assert.equal(prepared.blockTitle, 'Inherited R/L · GND · Terminal');
  const schematic = findSchematic(
    projectFromNativeFiles(projectNativeFiles(prepared.project)),
    prepared.schematicId,
  )!;
  assert.deepEqual(
    schematic.labels.map(({ text }) => text),
    [`Via_${via.x}_${via.y}`, 'J2.2'],
  );
});

test('both import modes reject exhausted schematic capacity without changing the current project', () => {
  const core = new ProjectCore(parseProject(sources[fixture]));
  const before = core.getSnapshot();
  const project = before.project!;
  const pcb = project.pcb!;
  const net = pcb.nets.find(({ name }) => name === '/VOUT')!;
  const limited: Project = {
    ...project,
    schematic: {
      ...project.schematic,
      wires: Array.from({ length: 9998 }, (_, i) => ({
        id: uid(),
        a: { x: 2 * i, y: -10 },
        b: { x: 2 * i + 1, y: -10 },
      })),
    },
  };
  assert.equal(parasiticsSchematicBranchCapacity(projectSchematicPages(limited)), 0);
  for (const selection of [
    { netId: net.id },
    { startId: nativePad(project, 'J1', '2').id, endId: nativePad(project, 'J2', '2').id },
  ])
    assert.throws(
      () => prepareParasiticsSchematicImport(limited, { boardId: pcb.id, ...selection }),
      /room for up to 0 more copper R\/L branches/,
    );
  assert.throws(
    () => prepareParasiticsSchematicImport(project, { boardId: 'stale', netId: net.id }),
    /no longer in the project/,
  );
  assert.equal(core.getSnapshot(), before);
});

test('invalid terminal pairs reject native import without changing the schematic', () => {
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
