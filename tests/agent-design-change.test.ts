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
import { schematicSheetBlocks } from '../lib/schematic-hierarchy';

function fixture() {
  const project = createBlankProject();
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
    objectIds: [pin.id],
    location: { x: moved.x, y: moved.y },
  });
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
