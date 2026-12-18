import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createCapabilityHost } from '../api/capabilities';
import { compileCapabilitySchema } from '../api/capability-schema';
import { ProjectCore } from '../core/project-core';
import { registerProjectCapabilities } from '../core/register-project';
import { emptyCircuit, pinPositions, uid } from '../lib/circuit';
import { createEmptyPCB, flipPCBFootprint } from '../lib/pcb-layout';
import { partFields } from '../lib/library';
import { updatePCBFromSchematic } from '../lib/pcb-sync';
import { createProject, projectFromNativeFiles, type Project } from '../lib/project';
import {
  prepareSymbolDrawing,
  readSymbolDrawing,
  type SymbolDrawingInput,
} from '../lib/symbol-drawing';
import {
  copyFootprintDrawing,
  readFootprintDrawing,
  readLibraryFootprintDrawing,
  type FootprintDrawingInput,
} from '../lib/footprint-drawing';
import { transformComponentModel } from '../lib/component-model-edit';
import { parseSExpr } from '../lib/sexpr';
import type { ComponentStepBody } from '../lib/component-step';

async function stableIds<T>(operation: () => T | Promise<T>): Promise<T> {
  let sequence = 0;
  const replacement = mock.method(
    crypto,
    'randomUUID',
    () =>
      `10000000-0000-4000-8000-${(++sequence).toString(16).padStart(12, '0')}` as ReturnType<
        typeof crypto.randomUUID
      >,
  );
  try {
    return await operation();
  } finally {
    replacement.mock.restore();
  }
}

function symbolInput(): SymbolDrawingInput {
  return {
    name: 'Controller',
    referencePrefix: 'U',
    value: 'Controller',
    position: { x: 25.4, y: 25.4 },
    drawing: {
      graphics: [
        {
          type: 'rectangle',
          start: { x: -2.54, y: -2.54 },
          end: { x: 2.54, y: 2.54 },
          fill: 'background',
          width: 0.254,
        },
      ],
      pins: [
        {
          number: '1',
          name: 'IN',
          x: -5.08,
          y: 0,
          rotation: 0,
          length: 2.54,
          type: 'input',
          shape: 'line',
        },
        {
          number: '2',
          name: 'OUT',
          x: 5.08,
          y: 0,
          rotation: 180,
          length: 2.54,
          type: 'output',
          shape: 'line',
        },
      ],
    },
  };
}
function footprintInput(): FootprintDrawingInput {
  return {
    name: 'Controller',
    position: { x: 50, y: 50 },
    drawing: {
      pads: [
        { number: '1', x: -2, y: 0, rotation: 0, type: 'smd', shape: 'rect', size: { x: 2, y: 2 } },
        { number: '2', x: 2, y: 0, rotation: 0, type: 'smd', shape: 'rect', size: { x: 2, y: 2 } },
      ],
      graphics: [{ start: { x: -3, y: -2 }, end: { x: 3, y: -2 }, layer: 'F.SilkS', width: 0.15 }],
    },
  };
}
function fixture(linked = false) {
  const project = createProject(emptyCircuit());
  project.pcb = createEmptyPCB();
  if (linked) {
    project.schematic = prepareSymbolDrawing(project.schematic, symbolInput()).circuit;
    const part = project.schematic.parts[0];
    part.fields = { Manufacturer: 'Retained evidence' };
    const pins = pinPositions(part, project.schematic.libraries[part.libId]);
    project.schematic.labels = pins.map((point, i) => ({
      id: uid(),
      ...point,
      text: i === 0 ? 'INPUT' : 'OUTPUT',
    }));
    project.schematic.wires = pins.map((point, i) => ({
      id: uid(),
      a: point,
      b: { x: point.x + (i ? 5.08 : -5.08), y: point.y },
    }));
  }
  return project;
}
function coreFor(project: Project) {
  return new ProjectCore(project, {
    prepare: (next) => {
      if (!next.pcb) return next;
      const synchronized = updatePCBFromSchematic(next.schematic, next.pcb, new Map());
      return synchronized.board === next.pcb ? next : { ...next, pcb: synchronized.board };
    },
  });
}
function harness(project: Project) {
  const core = coreFor(project);
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const unregister = registerProjectCapabilities(host, core);
  return {
    core,
    host,
    dispose: () => {
      unregister();
      host.dispose();
    },
  };
}
test('a companion footprint, reference points and model links save and undo with the drawn symbol', async (t) => {
  const project = fixture();
  const gui = harness(project);
  const agent = harness(project);
  t.after(gui.dispose);
  t.after(agent.dispose);
  const models = [{
    path: '${KIPRJMOD}/models/' + 'a'.repeat(64) + '.step',
    offset: { x: 1.25, y: -2, z: 0.5 },
    scale: { x: 1, y: 1, z: 2 },
    rotation: { x: 0, y: 0, z: 90 },
    hidden: true,
    opacity: 0.5,
  }];
  const imported = readLibraryFootprintDrawing({
    id: 'Test:Controller',
    footprint: parseSExpr(`(footprint "Controller" (layer "F.Cu")
      (point (at 3.81 11.43) (size 1.27) (layer "F.Fab"))
      (pad "1" smd rect (at -2 0) (size 2 2) (layers "F.Cu" "F.Paste" "F.Mask"))
      (pad "2" smd rect (at 2 0) (size 2 2) (layers "F.Cu" "F.Paste" "F.Mask")))`),
  });
  const input = {
    schematicId: project.schematic.id,
    ...symbolInput(),
    footprint: { boardId: project.pcb!.id, ...footprintInput(), ...imported, models },
  };
  const baseline = agent.core.getNativeFiles();
  await assert.rejects(
    agent.host.execute('schematic.symbol.draw', {
      ...input,
      footprint: { ...input.footprint, name: 'Invalid footprint name' },
    }, { actor: 'agent', expectedRevision: '0' }),
    /package name/,
  );
  assert.deepEqual(agent.core.getNativeFiles(), baseline);
  assert.equal(agent.core.getSnapshot().undoDepth, 0);
  await stableIds(() => gui.host.execute('schematic.symbol.draw', input, { actor: 'human' }));
  const result = await stableIds(() =>
    agent.host.execute('schematic.symbol.draw', input, { actor: 'agent' }),
  ) as { selection: string[]; footprintId: string };
  const accepted = agent.core.getSnapshot().project!;
  const footprint = accepted.pcb!.footprints[0];
  assert.equal(footprint.id, result.footprintId);
  assert.equal(footprint.symbolId, result.selection[0]);
  assert.equal(partFields(accepted.schematic.parts[0]).Footprint, footprint.libraryId);
  assert.deepEqual(footprint.models, models);
  const [referencePoint] = footprint.referencePoints!;
  assert.deepEqual(referencePoint, { ...imported.referencePoints![0], id: referencePoint.id });
  const native = agent.core.getNativeFiles();
  assert.deepEqual(native, gui.core.getNativeFiles());
  const reopened = projectFromNativeFiles(native).pcb!.footprints[0];
  assert.deepEqual(reopened.models, models);
  assert.deepEqual(reopened.referencePoints, footprint.referencePoints);
  assert.equal(agent.core.getSnapshot().undoDepth, 1);
  await agent.host.execute('history.undo');
  assert.deepEqual(agent.core.getNativeFiles(), baseline);
});

async function assertGates(h: ReturnType<typeof harness>, id: string, input: unknown) {
  const baseline = h.core.getSnapshot(),
    files = h.core.getNativeFiles();
  await assert.rejects(
    h.host.execute(id, input, { actor: 'agent', expectedRevision: '-1' }),
    /changed/,
  );
  assert.equal(h.core.getSnapshot().revision, baseline.revision);
  assert.deepEqual(h.core.getNativeFiles(), files);
  h.core.updateSource(baseline.source + '\n');
  const pending = h.core.getSnapshot(),
    draft = pending.sourceDraft;
  await assert.rejects(h.host.execute(id, input, { actor: 'agent' }), /Source/);
  assert.equal(h.core.getSnapshot().sourceDraft, draft);
  assert.equal(h.core.getSnapshot().revision, pending.revision);
  assert.equal(h.core.getSnapshot().undoDepth, baseline.undoDepth);
  h.core.discardSource();
  h.core.setEditingBlocked('This project is closing.');
  await assert.rejects(h.host.execute(id, input, { actor: 'agent' }), /closing/);
  assert.deepEqual(h.core.getNativeFiles(), files);
  assert.equal(h.core.getSnapshot().undoDepth, baseline.undoDepth);
  h.core.setEditingBlocked(null);
}

test('drawing discovery exposes editable geometry and rejects native data/connectivity injection', (t) => {
  const h = harness(fixture());
  t.after(h.dispose);
  const symbol = h.host.catalog().find((entry) => entry.id === 'schematic.symbol.draw')!;
  const footprint = h.host.catalog().find((entry) => entry.id === 'layout.footprint.draw')!;
  const getter = h.host.catalog().find((entry) => entry.id === 'schematic.symbol.get')!;
  for (const command of [symbol, footprint]) {
    assert.equal(command.owner, 'core');
    assert.equal(command.level, 'object');
    assert.equal(command.mutation, 'document');
    assert.equal(command.available, true);
  }
  assert.equal(getter.kind, 'query');
  assert.equal(getter.mutation, false);
  const shape = symbol.inputSchema as any;
  assert.ok(
    shape.properties.drawing.properties.graphics.items.oneOf.some(
      (item: any) => item.properties.type.const === 'polyline',
    ),
  );
  assert.ok(
    shape.properties.drawing.properties.pins.items.properties.type.enum.includes('power_in'),
  );
  const checkSymbol = compileCapabilitySchema(symbol.inputSchema);
  const args = { schematicId: h.core.getSnapshot().project!.schematic.id, ...symbolInput() };
  assert.equal(checkSymbol(args).valid, true);
  assert.equal(checkSymbol({ ...args, raw: ['symbol'] }).valid, false);
  const checkFootprint = compileCapabilitySchema(footprint.inputSchema);
  const packageArgs = { boardId: h.core.getSnapshot().project!.pcb!.id, ...footprintInput() };
  assert.equal(checkFootprint(packageArgs).valid, true);
  const injected = structuredClone(packageArgs) as any;
  injected.drawing.pads[0].netId = uid();
  assert.equal(checkFootprint(injected).valid, false);
  injected.drawing.pads[0].locked = true;
  delete injected.drawing.pads[0].netId;
  assert.equal(checkFootprint(injected).valid, false);
});

test('GUI and Agent symbol drawing share native bytes, queries, undo and document gates', async (t) => {
  const project = fixture(),
    gui = harness(project),
    h = harness(project);
  t.after(h.dispose);
  t.after(gui.dispose);
  const baseline = h.core.getNativeFiles(),
    args = { schematicId: project.schematic.id, ...symbolInput() };
  await stableIds(() =>
    gui.host.execute('schematic.symbol.draw', args, { actor: 'human', expectedRevision: '0' }),
  );
  const result = (await stableIds(() =>
    h.host.execute('schematic.symbol.draw', args, { actor: 'agent', expectedRevision: '0' }),
  )) as any;
  assert.deepEqual(h.core.getNativeFiles(), gui.core.getNativeFiles());
  assert.equal(h.core.getSnapshot().undoDepth, 1);
  assert.equal(gui.core.getSnapshot().undoDepth, 1);
  const partId = result.selection[0];
  assert.deepEqual(
    await h.host.query(
      'schematic.symbol.get',
      { schematicId: project.schematic.id, partId },
      { actor: 'agent' },
    ),
    { schematicId: project.schematic.id, partId, ...symbolInput() },
  );
  const reopened = projectFromNativeFiles(h.core.getNativeFiles());
  assert.deepEqual(readSymbolDrawing(reopened.schematic, partId), symbolInput());
  const accepted = h.core.getNativeFiles();
  await h.host.execute('history.undo', {}, { actor: 'human' });
  assert.deepEqual(h.core.getNativeFiles(), baseline);
  await h.host.execute('history.redo', {}, { actor: 'agent' });
  assert.deepEqual(h.core.getNativeFiles(), accepted);
  await assertGates(h, 'schematic.symbol.draw', args);
});

test('3D model draft operations share the footprint frame without changing project history', async (t) => {
  const h = harness(fixture());
  t.after(h.dispose);
  const boardId = h.core.getSnapshot().project!.pcb!.id;
  await h.host.execute('layout.footprint.draw', { boardId, ...footprintInput() });
  const fp = h.core.getSnapshot().project!.pcb!.footprints[0];
  const before = h.core.getNativeFiles();
  const body: ComponentStepBody = {
    kind: 'box',
    position: { x: 1.1, y: -0.25, z: 0 },
    size: { x: 10, y: 2, z: 3 },
    rotation: 90,
    rotationX: 90,
    rotationY: 0,
  };
  const args = { boardId, footprintId: fp.id, bodies: [body], selected: 0 };
  const query = async (operation: unknown) =>
    (await h.host.query('layout.model.transform', { ...args, operation }, { actor: 'agent' })) as {
      bodies: ComponentStepBody[];
      selected: number;
    };
  const seat = await query({ kind: 'seat' });
  assert.equal(seat.bodies[0].position.z, 5);
  assert.deepEqual(transformComponentModel(undefined, [body], 0, { kind: 'seat' }), seat);
  assert.throws(
    () => transformComponentModel(undefined, [body], 0, { kind: 'alignPad', padId: fp.pads[0].id }),
    /Choose a pad/,
  );
  const tube: ComponentStepBody = {
    ...body,
    kind: 'cylinder',
    size: { x: 2, y: 2, z: 6 },
    bore: 1,
    rotationX: 45,
  };
  const seated = transformComponentModel(fp, [tube], 0, { kind: 'seat' });
  assert.ok(Math.abs(seated.bodies[0].position.z - Math.sqrt(8)) < 1e-10);
  const mirror = await query({ kind: 'mirrorY' });
  assert.deepEqual(mirror.bodies[0], {
    ...body,
    position: { ...body.position, y: 0.25 },
    rotationX: -90,
    rotation: -90,
  });
  const aligned = await query({ kind: 'alignPad', padId: fp.pads[0].id });
  assert.deepEqual(aligned.bodies[0].position, { x: -2, y: 0, z: 0 });
  const array = { kind: 'array', copies: 3, spacing: { x: -0.125, y: 0.3, z: -0.1 } } as const;
  const result = await query(array);
  assert.deepEqual(result, transformComponentModel(fp, [body], 0, array));
  assert.deepEqual(result, transformComponentModel(undefined, [body], 0, array));
  assert.equal(result.selected, 3);
  assert.deepEqual(result.bodies[3].position, { x: 0.725, y: 0.65, z: -0.3 });
  assert.equal(result.bodies[0].position.x, 1.1);
  for (const invalid of [
    { kind: 'seat', id: 'injected' },
    { kind: 'alignPad', padId: uid() },
    { ...array, copies: 64 },
    { ...array, spacing: { x: 0, y: 0, z: 0 } },
    { ...array, spacing: { x: 900, y: 0, z: 0 } },
  ])
    await assert.rejects(query(invalid));
  assert.equal(h.core.getSnapshot().undoDepth, 1);
  assert.deepEqual(h.core.getNativeFiles(), before);
});

test('GUI and Agent standalone footprint drawing share native geometry and one undo edit', async (t) => {
  const project = fixture(),
    gui = harness(project),
    h = harness(project);
  t.after(h.dispose);
  t.after(gui.dispose);
  const baseline = h.core.getNativeFiles(),
    args = { boardId: project.pcb!.id, ...footprintInput() };
  await stableIds(() =>
    gui.host.execute('layout.footprint.draw', args, { actor: 'human', expectedRevision: '0' }),
  );
  const result = (await stableIds(() =>
    h.host.execute('layout.footprint.draw', args, { actor: 'agent', expectedRevision: '0' }),
  )) as any;
  assert.deepEqual(h.core.getNativeFiles(), gui.core.getNativeFiles());
  assert.equal(h.core.getSnapshot().undoDepth, 1);
  assert.equal(gui.core.getSnapshot().undoDepth, 1);
  const reopened = projectFromNativeFiles(h.core.getNativeFiles());
  assert.equal(reopened.pcb!.footprints[0].id, result.footprintId);
  assert.equal(reopened.pcb!.footprints[0].symbolId, null);
  assert.equal(reopened.pcb!.footprints[0].pads.length, 2);
  assert.ok(
    reopened.pcb!.footprints[0].graphics.some(
      (graphic) =>
        graphic.id === h.core.getSnapshot().project!.pcb!.footprints[0].graphics[0].id &&
        graphic.kind === undefined,
    ),
  );
  await h.host.execute('history.undo', {}, { actor: 'agent' });
  assert.deepEqual(h.core.getNativeFiles(), baseline);
  await assertGates(h, 'layout.footprint.draw', args);
});

test('a locked back-side footprint supplies detached front-side geometry to the creation command', async (t) => {
  const project = fixture(true);
  const h = harness(project);
  t.after(h.dispose);
  const boardId = project.pcb!.id;
  await h.host.execute('layout.footprint.draw', {
    boardId,
    ...footprintInput(),
    partId: project.schematic.parts[0].id,
  });
  const original = h.core.getSnapshot().project!.pcb!.footprints[0];
  const source = { ...flipPCBFootprint(original), locked: true as const };
  const before = structuredClone(source);
  const drawing = copyFootprintDrawing(source);
  assert.deepEqual(source, before);
  assert.ok(drawing.pads.every((pad) => pad.id === undefined && !('netId' in pad)));
  assert.equal(drawing.graphics[0].layer, 'F.SilkS');
  assert.deepEqual(drawing.graphics[0].start, original.graphics[0].start);
  assert.ok(drawing.graphics.every((graphic) => graphic.id === undefined));
  const native = h.core.getNativeFiles();
  await h.host.execute('layout.footprint.draw', {
    boardId,
    name: 'Controller_Copy',
    position: { x: 80, y: 50 },
    drawing,
  });
  const [retained, copy] = h.core.getSnapshot().project!.pcb!.footprints;
  assert.deepEqual(retained, original);
  assert.equal(copy.side, 'front');
  assert.equal(copy.symbolId, null);
  assert.ok(copy.pads.every((pad, index) => pad.id !== retained.pads[index].id && pad.netId === null));
  assert.equal(h.core.getSnapshot().undoDepth, 2);
  await h.host.execute('history.undo', {});
  assert.deepEqual(h.core.getNativeFiles(), native);
});

test('linked drawing assigns package and pin nets in the same native undo; artwork edits retain them', async (t) => {
  const project = fixture(true),
    gui = harness(project),
    h = harness(project);
  t.after(h.dispose);
  t.after(gui.dispose);
  const partId = project.schematic.parts[0].id;
  const drawingArgs = { ...footprintInput(), partId };
  const args = { boardId: project.pcb!.id, ...drawingArgs };
  const baseline = h.core.getNativeFiles();
  await stableIds(() =>
    gui.host.execute('layout.footprint.draw', args, { actor: 'human', expectedRevision: '0' }),
  );
  const result = (await stableIds(() =>
    h.host.execute('layout.footprint.draw', args, { actor: 'agent', expectedRevision: '0' }),
  )) as any;
  assert.deepEqual(h.core.getNativeFiles(), gui.core.getNativeFiles());
  const accepted = h.core.getSnapshot().project!,
    footprint = accepted.pcb!.footprints[0];
  assert.equal(footprint.symbolId, partId);
  assert.equal(footprint.id, result.footprintId);
  assert.equal(partFields(accepted.schematic.parts[0]).Footprint, 'OpenPE:Controller');
  assert.equal(partFields(accepted.schematic.parts[0]).Manufacturer, 'Retained evidence');
  assert.deepEqual(
    footprint.pads.map((pad) => accepted.pcb!.nets.find((net) => net.id === pad.netId)!.name),
    ['INPUT', 'OUTPUT'],
  );
  assert.equal(h.core.getSnapshot().undoDepth, 1);
  const native = h.core.getNativeFiles();
  const reopened = projectFromNativeFiles(native);
  assert.equal(partFields(reopened.schematic.parts[0]).Footprint, 'OpenPE:Controller');
  assert.deepEqual(
    reopened.pcb!.footprints[0].pads.map(
      (pad) => reopened.pcb!.nets.find((net) => net.id === pad.netId)!.name,
    ),
    ['INPUT', 'OUTPUT'],
  );
  const edit = readFootprintDrawing(footprint);
  const guides = (await h.host.query(
    'layout.footprint.get',
    { boardId: accepted.pcb!.id, footprintId: footprint.id, estimateContacts: true },
    { actor: 'agent' },
  )) as { contacts: unknown[] };
  assert.deepEqual(
    guides.contacts,
    [-2, 2].map((x) => ({
      kind: 'box',
      position: { x, y: 0, z: 0.1 },
      size: { x: 2, y: 2, z: 0.2 },
      rotation: 0,
    })),
  );
  const read = await h.host.query(
    'layout.footprint.get',
    { boardId: accepted.pcb!.id, footprintId: footprint.id },
    { actor: 'agent' },
  );
  assert.deepEqual(read, {
    boardId: accepted.pcb!.id,
    footprintId: footprint.id,
    name: 'Controller',
    side: 'front',
    modelCount: 0,
    drawing: edit,
  });
  await assert.rejects(
    h.host.query('layout.footprint.get', { boardId: accepted.pcb!.id, footprintId: uid() }),
    /footprint/,
  );
  edit.graphics[0].end.x += 1;
  const editArgs = {
    boardId: accepted.pcb!.id,
    footprintId: footprint.id,
    name: 'Controller',
    drawing: edit,
  };
  await stableIds(() =>
    gui.host.execute('layout.footprint.draw', editArgs, {
      actor: 'human',
      expectedRevision: String(gui.core.getSnapshot().revision),
    }),
  );
  await stableIds(() =>
    h.host.execute('layout.footprint.draw', editArgs, {
      actor: 'agent',
      expectedRevision: String(h.core.getSnapshot().revision),
    }),
  );
  assert.deepEqual(h.core.getNativeFiles(), gui.core.getNativeFiles());
  assert.deepEqual(h.core.getSnapshot().project!.pcb!.footprints[0].pads, footprint.pads);
  assert.equal(h.core.getSnapshot().undoDepth, 2);
  await h.host.execute('history.undo');
  assert.deepEqual(h.core.getNativeFiles(), native);
  await h.host.execute('history.undo');
  assert.deepEqual(h.core.getNativeFiles(), baseline);
  await assertGates(h, 'layout.footprint.draw', args);
});
