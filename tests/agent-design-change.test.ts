import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilityHost } from '../api/capabilities';
import { ProjectCore } from '../core/project-core';
import { registerProjectCapabilities } from '../core/register-project';
import {
  agentDesignChange,
  locateAgentChange,
  type AgentDesignChange,
} from '../lib/agent-design-change';
import { agentCapabilitiesForHost } from '../lib/chat-stream';
import { createBlankProject } from '../lib/create-blank-project';
import { newModelCadObject } from '../lib/model-cad';
import { createProject } from '../lib/project';
import { schematicSheetBlocks } from '../lib/schematic-hierarchy';
import { switchingStageFixture } from './fixtures/switching-stage';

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

test('an earlier change follows its symbol through sheet extraction, deletion and undo', async (t) => {
  const sheet = switchingStageFixture();
  const { core, host, changes, execute, locate } = fixture(createProject(sheet));
  t.after(() => host.dispose());
  const partId = sheet.parts.find(({ ref }) => ref === 'R1')!.id;
  await execute('part.properties', { schematicId: sheet.id, partId, value: '33k' });
  const { schematicId } = (await execute('schematic.sheet.extract', {
    schematicId: sheet.id,
    ids: [partId],
  })) as { schematicId: string };
  const entry = changes[0];
  assert.equal(locate(entry)?.sheetId, schematicId);
  assert.deepEqual(locate(entry)?.objectIds, [partId]);
  await execute('schematic.delete', { schematicId, ids: [partId] });
  assert.equal(locate(entry), undefined);
  core.undo();
  assert.equal(locate(entry)?.sheetId, schematicId);
  core.undo();
  assert.equal(locate(entry)?.sheetId, sheet.id);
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
  assert.deepEqual(locate(changes[0]), { objectIds: [graphicId], location: { x: 5, y: 5 } });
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
