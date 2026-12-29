import { createHomeExample } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilityHost } from '../../api/capabilities';
import { resolveDesignTargets } from '../../context/agent-reference-context';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import {
  agentDesignChange,
  locateAgentChange,
  type AgentDesignChange,
} from '../../lib/agent/design-change';
import { agentCapabilitiesForHost } from '../../lib/agent/chat-stream';
import { createBlankProject } from '../../lib/project/blank';
import { partFields, partFootprint } from '../../lib/library/catalog';
import { registerLibraryCapabilities } from '../../lib/library-capabilities';
import { newModelCadObject } from '../../lib/assembly/cad/geometry';
import { createProject, projectSchematicPages } from '../../lib/project/model';
import { fieldId, objectPosition } from '../../lib/schematic/edit';
import { schematicSheetBlocks } from '../../lib/schematic/hierarchy';
import { parameterizedHomeProject } from '../fixtures/model-parameters';
import { switchingStageFixture } from '../fixtures/switching-stage';
import { twoUnitSymbol } from '../fixtures/two-unit-symbol';

function fixture(project = createBlankProject()) {
  const core = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  registerProjectCapabilities(host, core);
  const runtime = agentCapabilitiesForHost(host, core.getSnapshot);
  const changes: AgentDesignChange[] = [];
  const execute = (name: string, input: unknown) =>
    runtime.execute(name, input, { onApplied: (entry) => changes.push(entry) });
  const locate = (entry: AgentDesignChange) =>
    locateAgentChange(core.getSnapshot().project!, entry.target);
  return { project, core, host, changes, execute, locate };
}

test('child-sheet objects use committed IDs and resolve live geometry, even after undo', async (t) => {
  const { project, core, host, execute, changes, locate } = fixture();
  t.after(() => host.dispose());
  const { schematicId, blockId } = (await execute('schematic.sheet.create', {
    schematicId: project.schematic.id,
    name: 'Filter',
    fileName: 'filter.kicad_sch',
    pins: [],
    position: { x: 25.4, y: 25.4 },
  })) as { schematicId: string; blockId: string };
  assert.deepEqual(locate(changes[0])?.objectIds, [blockId]);
  assert.equal(
    schematicSheetBlocks(core.getSnapshot().project!.schematic)[0].file,
    'sheets/filter.kicad_sch',
  );
  const position = { x: 12.7, y: 25.4 };
  const text = 'Measurement point '.repeat(100);
  await execute('schematic.annotation', { schematicId, position, text });
  const note = changes[1];
  assert.equal(note.target.documentId, schematicId);
  assert.ok(note.label.length <= 80 && !JSON.stringify(changes).includes(text));
  assert.deepEqual(locate(note)?.location, position);
  await execute('schematic.wire', { schematicId, points: [position, { x: 25.4, y: 25.4 }] });
  assert.equal(locate(changes[2])?.objectIds.length, 1);
  const ids = note.target.ids;
  await execute('schematic.move', { schematicId, ids, delta: { x: 12.7, y: 0 } });
  assert.deepEqual(locate(note)?.location, { x: 25.4, y: 25.4 });
  await execute('schematic.delete', { schematicId, ids });
  assert.equal(locate(note), undefined);
  assert.equal(changes[4].label, note.label);
  core.undo();
  assert.deepEqual(locate(changes[4])?.location, { x: 25.4, y: 25.4 });
});

test('parent sheet navigation distinguishes a new block from a moved pin', async (t) => {
  const { project, core, host, execute, changes, locate } = fixture();
  t.after(() => host.dispose());
  const before = core.getSnapshot();
  const schematicId = project.schematic.id;
  await execute('schematic.sheet.create', {
    schematicId,
    name: 'Network',
    fileName: 'network.kicad_sch',
    pins: [{ name: 'Input', shape: 'input' }],
    position: { x: 25.4, y: 25.4 },
  });
  const after = core.getSnapshot();
  const [block] = schematicSheetBlocks(after.project!.schematic);
  // Parasitics publishes the numeric revision and the new block on its parent.
  const imported = agentDesignChange(
    'parasitics.importSchematic',
    { parentSchematicId: schematicId },
    { revision: after.revision, blockId: block.id },
    before,
    after,
  );
  assert.deepEqual(imported?.target, changes[0].target);
  const [pin] = block.pins;
  await execute('schematic.sheet.pin.move', {
    schematicId,
    blockId: block.id,
    pinId: pin.id,
    position: { x: pin.x, y: pin.y + 2.54 },
  });
  const [moved] = schematicSheetBlocks(core.getSnapshot().project!.schematic)[0].pins;
  assert.deepEqual(locate(changes[1]), {
    sheetId: schematicId,
    objectIds: [pin.id],
    location: { x: moved.x, y: moved.y },
  });
});

test('component operations count changed parameters and literal values by symbol ID', async (t) => {
  const { project, core, host, changes, execute, locate } = fixture(
    createHomeExample('reference-lm2596-to220-5-buck'),
  );
  t.after(() => host.dispose());
  const schematicId = project.schematic.id;
  const part = (ref: string) =>
    core.getSnapshot().project!.schematic.parts.find((item) => item.ref === ref)!;
  const set = (ref: string, value: string) => ({ type: 'setValue', ref, value });
  const source = part('V1');
  assert.equal(source.value, '${SIM.PARAMS}');
  assert.equal(partFields(source)['Sim.Params'], 'dc=12');
  await execute('schematic.operations', { schematicId, operations: [set('V1', '18')] });
  assert.equal(part('V1').value, source.value);
  assert.equal(partFields(part('V1'))['Sim.Params'], 'dc=18');
  assert.equal(changes[0].label, 'V1');
  assert.deepEqual(locate(changes[0])?.objectIds, [source.id]);
  await execute('schematic.operations', {
    schematicId,
    operations: [set('R1', part('R1').value), set('V1', '15'), set('R3', '120')],
  });
  assert.equal(changes.length, 2);
  assert.equal(changes[1].label, 'V1 + 1 more');
  assert.deepEqual(changes[1].target.ids, [source.id, part('R3').id]);
  const removed = part('R3').id;
  await execute('schematic.operations', {
    schematicId,
    operations: [
      { type: 'removePart', ref: 'R3' },
      { type: 'addPart', kind: 'R', x: 10, y: 10, value: '120' },
    ],
  });
  const added = core.getSnapshot().project!.schematic.parts.at(-1)!;
  assert.notEqual(added.id, removed);
  assert.deepEqual(changes[2].target.ids, [added.id, removed]);
});

test('footprint assignment and clearing both point to the component', async (t) => {
  const { project, core, host, changes, execute, locate } = fixture(
    createProject(switchingStageFixture()),
  );
  t.after(() => host.dispose());
  const libraryId = 'Resistor_SMD:R_0603_1608Metric';
  const previous = globalThis.window;
  Object.assign(globalThis, {
    window: { openpe: { connection: async () => ({ base: 'http://fixture', token: 'test' }) } },
  });
  t.after(() => {
    globalThis.window = previous;
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(new URL(url).searchParams.get('id'), libraryId);
    return Response.json({ id: libraryId, footprint: ['footprint', '"R_0603_1608Metric"'] });
  });
  const dispose = registerLibraryCapabilities(host, core);
  t.after(dispose);
  const r1 = () => core.getSnapshot().project!.schematic.parts.find((item) => item.ref === 'R1')!;
  const args = { schematicId: project.schematic.id, partId: r1().id };
  await execute('part.footprint', { ...args, libraryId });
  assert.equal(partFootprint(r1()), libraryId);
  await execute('part.footprint', { ...args, libraryId: '' });
  assert.equal(partFootprint(r1()), '');
  assert.deepEqual(
    changes.map((entry) => entry.operation),
    ['Assigned footprint', 'Cleared footprint'],
  );
  for (const entry of changes) {
    assert.equal(entry.label, 'R1');
    assert.deepEqual(locate(entry)?.objectIds, [args.partId]);
  }
});

test('a removed parameter annotation cannot resolve to its surviving symbol', async (t) => {
  const { project, core, host, changes, execute, locate } = fixture(
    parameterizedHomeProject('PULSE'),
  );
  t.after(() => host.dispose());
  const schematicId = project.schematic.id;
  const source = project.schematic.parts.find((part) => part.ref === 'V1')!;
  const id = fieldId(source.id, 'Sim.Params');
  await execute('schematic.text.position', { schematicId, id, position: { x: 40, y: 50 } });
  const { x, y } = objectPosition(core.getSnapshot().project!.schematic, id)!;
  const entry = changes[0];
  assert.equal(entry.label, 'V1 · Sim.Params');
  assert.deepEqual(locate(entry)?.location, { x, y });
  await execute('part.properties', {
    schematicId,
    partId: source.id,
    value: '12',
    fields: Object.entries(partFields(source))
      .filter(([name]) => !name.startsWith('Sim.'))
      .map(([name, value]) => ({ name, value })),
  });
  assert.deepEqual(locate(changes[1])?.objectIds, [source.id]);
  assert.equal(objectPosition(core.getSnapshot().project!.schematic, id), null);
  assert.equal(locate(entry), undefined);
  const group = { ...entry.target, ids: [id, source.id] };
  assert.deepEqual(locateAgentChange(core.getSnapshot().project!, group)?.objectIds, [source.id]);
  core.undo();
  assert.deepEqual(locate(entry), { sheetId: schematicId, objectIds: [id], location: { x, y } });
});

test('batch captions and locations skip prior memberships and absent selections', async (t) => {
  const sheet = switchingStageFixture();
  const { host, changes, execute, locate } = fixture(createProject(sheet));
  t.after(() => host.dispose());
  const schematicId = sheet.id;
  const [j1, c1] = sheet.parts;
  const r1 = sheet.parts.find(({ ref }) => ref === 'R1')!;
  const tagId = 'loop';
  await execute('part.tags', {
    partId: r1.id,
    tagId,
    assigned: true,
    name: 'Loop',
    color: '#113355',
  });
  await execute('schematic.tags.assign', {
    schematicId,
    assignments: [{ tagId, partIds: [r1.id, c1.id] }],
  });
  assert.equal(changes[1].label, 'C1');
  assert.deepEqual(changes[1].target.ids, [c1.id]);
  assert.deepEqual(locate(changes[1])?.location, { x: c1.x, y: c1.y });
  await execute('schematic.delete', { schematicId, ids: [j1.id] });
  const ids = [j1.id, c1.id];
  await execute('schematic.move', { schematicId, ids, delta: { x: 1.27, y: 0 } });
  assert.equal(changes[3].label, 'C1');
  assert.deepEqual(changes[3].target.ids, [c1.id]);
  assert.deepEqual(locate(changes[3])?.location, { x: 41.91, y: c1.y });
  await execute('schematic.delete', { schematicId, ids });
  assert.equal(changes[4].label, 'C1');
  assert.deepEqual(changes[4].target.ids, [c1.id]);
});

test('change captions identify the same symbol units as sent references', async (t) => {
  const { board, a, b } = twoUnitSymbol();
  const { core, host, execute, changes, locate } = fixture(createProject(board));
  t.after(() => host.dispose());
  const schematicId = board.id;
  for (const unit of [a, b]) {
    await execute('schematic.move', { schematicId, ids: [unit.id], delta: { x: 1.27, y: 0 } });
    const entry = changes.at(-1)!;
    const [target] = resolveDesignTargets(projectSchematicPages(core.getSnapshot().project!), [
      { kind: 'component', sheetId: schematicId, id: unit.id, label: entry.label },
    ]);
    assert.deepEqual(locate(entry)?.objectIds, target.objectIds);
  }
  assert.deepEqual(
    changes.map((entry) => entry.label),
    ['U1A', 'U1B'],
  );
  await execute('part.properties', { schematicId, partId: b.id, value: '33k' });
  assert.equal(changes[2].label, 'U1B · 33k');
});

test('an edit follows an extracted symbol while a reference stays on its sheet', async (t) => {
  const sheet = switchingStageFixture();
  const { core, host, changes, execute, locate } = fixture(createProject(sheet));
  t.after(() => host.dispose());
  const partId = sheet.parts.find(({ ref }) => ref === 'R1')!.id;
  const ref = { kind: 'component' as const, sheetId: sheet.id, id: partId, label: 'R1' };
  const reference = () =>
    resolveDesignTargets(projectSchematicPages(core.getSnapshot().project!), [ref])[0];
  assert.deepEqual(reference().objectIds, [partId]);
  await execute('part.properties', { schematicId: sheet.id, partId, value: '33k' });
  const { schematicId } = (await execute('schematic.sheet.extract', {
    schematicId: sheet.id,
    ids: [partId],
  })) as { schematicId: string };
  const child = projectSchematicPages(core.getSnapshot().project!)[1];
  assert.match(child.fileName!, /^sheets\/subsheet-1-[0-9a-f]{12}\.kicad_sch$/);
  const entry = changes[0];
  assert.equal(locate(entry)?.sheetId, schematicId);
  assert.deepEqual(locate(entry)?.objectIds, [partId]);
  assert.throws(reference, /@R1 is no longer available on this sheet/);
  await execute('schematic.delete', { schematicId, ids: [partId] });
  assert.equal(locate(entry), undefined);
  core.undo();
  assert.equal(locate(entry)?.sheetId, schematicId);
  core.undo();
  assert.equal(locate(entry)?.sheetId, sheet.id);
  assert.deepEqual(reference().objectIds, locate(entry)?.objectIds);
});

test('a long group keeps its count and distinguishes missing recorded members from the entire group', async (t) => {
  const sheet = switchingStageFixture();
  const { core, host, changes, execute, locate } = fixture(createProject(sheet));
  t.after(() => host.dispose());
  const ids = sheet.parts.map(({ id }) => id);
  const schematicId = sheet.id;
  await execute('schematic.move', { schematicId, ids, delta: { x: 1.27, y: 0 } });
  const entry = changes[0];
  assert.equal(entry.label, 'J1 + 10 more');
  assert.equal(entry.target.truncated, true);
  assert.deepEqual(entry.target.ids, ids.slice(0, 8));
  await execute('schematic.delete', { schematicId, ids: [ids[0]] });
  assert.deepEqual(locate(entry)?.objectIds, [ids[1]]);
  await execute('schematic.delete', { schematicId, ids: ids.slice(1, 8) });
  assert.equal(locate(entry), undefined);
  assert.equal(core.getSnapshot().project!.schematic.parts.length, 3);
});

const frame = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 30 },
  { x: 0, y: 30 },
];
const resized = { minX: 0, minY: 0, maxX: 40, maxY: 45 };

for (const command of ['layout.rectangle.resize', 'layout.rectangle.properties']) {
  test(`${command} follows changed edges of a frame identified by one edge`, async (t) => {
    const { project, core, host, changes, execute, locate } = fixture();
    t.after(() => host.dispose());
    const boardId = project.pcb!.id;
    for (const [i, start] of frame.entries())
      await execute('layout.graphic', {
        boardId,
        graphic: { start, end: frame[(i + 1) % 4], layer: 'Edge.Cuts', width: 0.1 },
      });
    const before = core.getSnapshot().project!.pcb!.graphics;
    const resize = command === 'layout.rectangle.resize';
    await execute(command, {
      boardId,
      selection: [{ kind: 'graphic', id: before[0].id }],
      ...(resize ? { bounds: resized } : { width: 0.3 }),
    });
    const after = core.getSnapshot().project!.pcb!.graphics;
    assert.deepEqual(
      after.map((edge) => edge.width),
      Array(4).fill(resize ? 0.1 : 0.3),
    );
    assert.equal(after[1].end.y, resize ? 45 : 30);
    const ids = before.slice(resize ? 1 : 0).map((edge) => edge.id);
    assert.equal(changes.length, 5);
    const entry = changes[4];
    assert.equal(
      entry.label,
      resize ? 'Graphic (40, 22.5 mm) + 2 more' : 'Graphic (20, 0 mm) + 3 more',
    );
    assert.deepEqual(entry.target.ids, ids);
    assert.deepEqual(locate(entry)?.objectIds, [ids[0]]);
    await execute('layout.delete', { boardId, selection: [{ kind: 'graphic', id: ids[0] }] });
    assert.deepEqual(locate(entry)?.objectIds, [ids[1]]);
  });
}

test('a shallow graphic arc uses the finite sweep for the caption and camera', async (t) => {
  const { project, host, execute, changes, locate } = fixture();
  t.after(() => host.dispose());
  const { graphicId } = (await execute('layout.graphic', {
    boardId: project.pcb!.id,
    graphic: {
      kind: 'arc',
      start: { x: 10, y: 0 },
      mid: { x: 20, y: 0.1 },
      end: { x: 30, y: 0 },
      width: 0.1,
      layer: 'F.SilkS',
    },
  })) as { graphicId: string };
  const focus = locate(changes[0]);
  assert.deepEqual(focus?.objectIds, [graphicId]);
  assert.equal(changes[0].label, 'Graphic (20, 0.05 mm)');
  assert.ok(focus?.location && Math.abs(focus.location.y - 0.05) < 1e-6);
  assert.ok(focus.bounds && focus.bounds.minY > -1 && focus.bounds.maxY < 1);
});

test('a hollow polygon and a zone each retain one target and their current extent', async (t) => {
  const { project, host, execute, changes, locate } = fixture();
  t.after(() => host.dispose());
  const boardId = project.pcb!.id;
  const { graphicId } = (await execute('layout.graphic', {
    boardId,
    graphic: {
      kind: 'polygon',
      layer: 'Edge.Cuts',
      start: frame[0],
      points: frame.slice(1, 3),
      end: frame[3],
      width: 0.1,
      fill: false,
    },
  })) as { graphicId: string };
  const { zoneId } = (await execute('layout.zone', {
    boardId,
    layer: 'F.Cu',
    netId: null,
    outline: frame,
    keepout: { tracks: false, vias: false, pads: false, copperpour: true, footprints: false },
  })) as { zoneId: string };
  for (const [i, id] of [graphicId, zoneId].entries()) {
    await execute('layout.rectangle.resize', {
      boardId,
      selection: [{ kind: i ? 'zone' : 'graphic', id }],
      bounds: resized,
    });
    assert.deepEqual(changes.at(-1)?.target.ids, [id]);
    const focus = locate(changes[i]);
    assert.deepEqual(focus?.objectIds, [id]);
    assert.deepEqual(focus?.location, { x: 20, y: 22.5 });
    assert.ok(focus.bounds && focus.bounds.minY <= 0 && focus.bounds.maxY >= 45);
  }
});

test('batch locks locate only the objects whose lock changed', async (t) => {
  const { project, host, changes, execute, locate } = fixture();
  t.after(() => host.dispose());
  const boardId = project.pcb!.id;
  const targets = [];
  for (const x of [0, 20]) {
    const { graphicId } = (await execute('layout.graphic', {
      boardId,
      graphic: { start: { x, y: 0 }, end: { x: x + 10, y: 10 }, layer: 'Dwgs.User', width: 0.1 },
    })) as { graphicId: string };
    targets.push({ kind: 'graphic', id: graphicId });
  }
  await execute('layout.lock', { boardId, targets: [targets[0]], locked: true });
  await execute('layout.lock', { boardId, targets, locked: true });
  assert.equal(changes[3].label, changes[1].label);
  assert.deepEqual(changes[3].target.ids, [targets[1].id]);
  assert.deepEqual(locate(changes[3])?.location, { x: 25, y: 5 });
});

test('a net keeps its identity before routing, after routing and across deletion', async (t) => {
  const { project, core, host, changes, execute, locate } = fixture();
  t.after(() => host.dispose());
  const boardId = project.pcb!.id;
  const { netId } = (await execute('layout.net', { boardId, name: 'VIN' })) as { netId: string };
  const entry = changes[0];
  assert.deepEqual(locate(entry)?.objectIds, [netId]);
  assert.equal(locate(entry)?.location, undefined);
  await execute('layout.route', {
    boardId,
    netId,
    width: 0.25,
    clearance: 0.25,
    legs: [
      {
        layer: 'F.Cu',
        points: [
          { x: 20, y: 35 },
          { x: 40, y: 35 },
        ],
      },
    ],
  });
  assert.deepEqual(locate(entry)?.objectIds, [netId]);
  assert.deepEqual(locate(entry)?.location, { x: 30, y: 35 });
  core.execute('project.net.delete', { side: 'pcb', name: 'VIN' });
  assert.equal(locate(entry), undefined);
  core.undo();
  assert.deepEqual(locate(entry)?.objectIds, [netId]);
  core.execute('project.net.delete', { side: 'pcb', name: 'VIN' });
  await execute('layout.net', { boardId, name: 'VIN' });
  assert.equal(locate(entry), undefined, 'A reused name cannot identify a replacement net.');
});

test('locating a wide net fits the current route even when its center is empty', async (t) => {
  const { project, core, host, changes, execute, locate } = fixture();
  t.after(() => host.dispose());
  const boardId = project.pcb!.id;
  const { netId } = (await execute('layout.net', { boardId, name: 'OUT' })) as { netId: string };
  await execute('layout.route', {
    boardId,
    netId,
    width: 0.25,
    clearance: 0.25,
    legs: [
      {
        layer: 'F.Cu',
        points: [
          { x: 10, y: 10 },
          { x: 110, y: 10 },
          { x: 110, y: 110 },
        ],
      },
    ],
  });
  const focus = locate(changes[0]);
  assert.deepEqual(focus?.location, { x: 60, y: 60 });
  assert.deepEqual(focus?.bounds, { minX: 9.875, minY: 9.875, maxX: 110.125, maxY: 110.125 });
  core.undo();
  assert.equal(locate(changes[0])?.bounds, undefined);
});

test('Layout and Assembly copies resolve their own targets and never reuse a missing object', async (t) => {
  const { project, core, host, execute, changes, locate } = fixture();
  t.after(() => host.dispose());
  const board = project.pcb!;
  const boardId = board.id;
  const { graphicId } = (await execute('layout.graphic', {
    boardId,
    graphic: { start: { x: 0, y: 0 }, end: { x: 10, y: 10 }, layer: 'Dwgs.User', width: 0.1 },
  })) as { graphicId: string };
  assert.deepEqual(locate(changes[0]), {
    objectIds: [graphicId],
    location: { x: 5, y: 5 },
    bounds: { minX: -0.05, minY: -0.05, maxX: 10.05, maxY: 10.05 },
  });
  await execute('layout.duplicate', {
    boardId,
    selection: [{ id: graphicId, kind: 'graphic' }],
    delta: { x: 10, y: 0 },
  });
  assert.equal(changes[1].target.view, 'layout');
  assert.notEqual(changes[1].target.ids[0], graphicId);
  assert.deepEqual(locate(changes[1])?.location, { x: 15, y: 5 });
  const object = newModelCadObject(board, 'box');
  await execute('modelCad.add', { boardId, object });
  await execute('modelCad.duplicate', { boardId, ids: [object.id], offset: { x: 10, y: 0, z: 0 } });
  const copy = changes[3];
  assert.equal(copy.target.view, '3d');
  assert.notEqual(copy.target.ids[0], object.id);
  assert.deepEqual(locate(copy)?.objectIds, copy.target.ids);
  await execute('modelCad.remove', { boardId, ids: copy.target.ids });
  assert.equal(changes[4].label, copy.label);
  assert.equal(locate(copy), undefined);
  assert.deepEqual(locate(changes[2])?.objectIds, [object.id]);
  core.undo();
  assert.deepEqual(locate(copy)?.objectIds, copy.target.ids);
});
