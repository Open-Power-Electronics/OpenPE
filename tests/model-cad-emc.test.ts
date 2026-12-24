import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ProjectCore } from '../core/project-core';
import { uid } from '../lib/circuit';
import { createCapabilityHost } from '../api/capabilities';
import { registerProjectCapabilities } from '../core/register-project';
import { flybackMachiningSteps } from '../scripts/emc-flyback-model-cad';
import {
  machineModelCadSolid,
  modelCadMachining,
  updateMachinedSolid,
  type MachiningPart,
} from '../lib/model-cad-machining';
import { projectFromNativeFiles, projectSchematicSymbols } from '../lib/kicad-project';
import { modelCadFromProject, modelCadGeometryKey, withModelCad } from '../lib/model-cad';
import { parseProject } from '../lib/project';
import { enclosureStepGeometry } from '../server/enclosure-step.mjs';

test('EMC enclosure rebuilds through general CAD commands, edits and native save with exact undo', () => {
  const example = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const assembly = modelCadFromProject(example)!;
  assert.equal(Object.hasOwn(example.extensions, 'org.openpe.enclosure'), false);
  assert.equal(assembly.objects.length, 33);
  const core = new ProjectCore(withModelCad(example, null));
  const initialProject = core.getSnapshot().project!;
  const initial = core.getNativeFiles();
  const boardId = example.pcb!.id;
  const symbols = projectSchematicSymbols(example);
  const steps = flybackMachiningSteps(
    { x: 100, y: 88 },
    1.6,
    'openpe',
    () => uid(),
    (ref) =>
      example.pcb!.footprints.find(
        (fp) => (fp.reference ?? symbols.parts.find((p) => p.id === fp.symbolId)?.ref) === ref,
      )!.id,
  );
  const rebuilt = steps.map(machineModelCadSolid);
  assert.deepEqual(
    rebuilt,
    assembly.objects.map((object, i) => ({ ...object, id: steps[i].id })),
  );
  for (const [i, part] of steps.entries()) {
    core.acceptPreparedModelCadGeometry(rebuilt[i], modelCadGeometryKey(rebuilt[i]));
    core.execute('modelCad.machine', { boardId, mode: 'add', part });
  }
  assert.equal(core.getSnapshot().undoDepth, rebuilt.length);
  assert.deepEqual(modelCadFromProject(core.getSnapshot().project!)!.objects, rebuilt);
  assert.equal(core.getSnapshot().project!.pcb, initialProject.pcb);
  assert.equal(core.getSnapshot().project!.schematic, initialProject.schematic);

  const cover = rebuilt.find((object) => object.material === 'pmma')!;
  const edited = {
    ...cover,
    opacity: 0.4,
  };
  core.execute('modelCad.update', { boardId, object: edited });
  const saved = core.getNativeFiles();
  const projectFile = saved.files.find((file) => file.name.endsWith('.kicad_pro'))!;
  const variables = JSON.parse(projectFile.source).text_variables;
  assert.equal(variables.OPENPE_ENCLOSURE, undefined);
  assert.equal(variables.OPENPE_MODEL_CAD, undefined);
  assert.equal(saved.files.find((file) => file.encoding === 'fcstd')!.name, 'emc-flyback.FCStd');
  const reopened = projectFromNativeFiles(saved);
  assert.deepEqual(modelCadFromProject(reopened), modelCadFromProject(core.getSnapshot().project!));
  for (const file of saved.files.filter((file) => file.encoding !== 'fcstd'))
    assert.equal(file.source, initial.files.find((before) => before.name === file.name)!.source);
  const step = enclosureStepGeometry(reopened);
  assert.equal(step.match(/Cone\(/g)?.length, 18);
  assert.equal(step.match(/Fillet\{/g)?.length, 11);
  assert.match(step, /BooleanUnion/);

  core.undo();
  assert.deepEqual(modelCadFromProject(core.getSnapshot().project!)!.objects, rebuilt);
  for (let i = 0; i < rebuilt.length; i++) core.undo();
  assert.deepEqual(core.getNativeFiles(), initial);
  for (let i = 0; i < rebuilt.length + 1; i++) core.redo();
  assert.deepEqual(core.getNativeFiles(), saved);
});

test('human and Agent machine the enclosure from dimensions, edit cuts and undo identically', async () => {
  const example = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const boardId = example.pcb!.id;
  const core = new ProjectCore(withModelCad(example, null));
  const before = core.getNativeFiles();
  const host = createCapabilityHost();
  const dispose = registerProjectCapabilities(host, core, {
    prepareModelCad: async (objects) => {
      for (const body of objects)
        core.acceptPreparedModelCadGeometry(body, modelCadGeometryKey(body));
    },
  });
  const steps = flybackMachiningSteps({ x: 100, y: 88 }, 1.6, 'openpe', () => uid());
  const command = 'modelCad.machine';
  const first = { boardId, mode: 'add', part: steps[0] };
  try {
    assert.throws(() => core.execute(command, first), /Prepare CAD geometry/);
    assert.equal(first.part.cuts.length, 30);
    assert.equal(steps[1].cuts.length, 19);
    for (const patch of [
      { mode: 'update' },
      { mode: 'unknown' },
      { path: 'case.step' },
      { part: { ...steps[0], cuts: Array(32).fill(steps[0].cuts[0]) } },
      { part: { ...steps[0], stock: { ...steps[0].stock, shape: { kind: 'mesh' } } } },
      { part: { ...steps[0], cuts: [{ ...steps[0].cuts[1], rotation: { x: 0, y: 361, z: 0 } }] } },
      {
        part: {
          ...steps[0],
          cuts: [
            {
              ...steps[0].cuts[1],
              shape: { kind: 'cylinder', diameterMm: 3, topDiameterMm: 4, heightMm: 5 },
            },
          ],
        },
      },
    ])
      await assert.rejects(host.execute(command, { ...first, ...patch }, { actor: 'agent' }));
    assert.deepEqual(core.getNativeFiles(), before);
    for (const part of steps)
      await host.execute(command, { boardId, mode: 'add', part }, { actor: 'human' });
    const inserted = core.getNativeFiles();
    assert.equal(core.getSnapshot().undoDepth, 33);
    await assert.rejects(host.execute(command, first, { actor: 'agent' }), /already exists/);
    assert.deepEqual(core.getNativeFiles(), inserted);
    for (const _ of steps) core.undo();
    assert.deepEqual(core.getNativeFiles(), before);
    for (const part of steps)
      await host.execute(command, { boardId, mode: 'add', part }, { actor: 'agent' });
    assert.deepEqual(core.getNativeFiles(), inserted);
    const reopened = projectFromNativeFiles(inserted);
    for (const body of modelCadFromProject(reopened)!.objects) {
      const params = modelCadMachining(body)!;
      const roundTrip = machineModelCadSolid(params);
      const rounded = (value: unknown) =>
        JSON.parse(
          JSON.stringify(value, (_, v) => (typeof v === 'number' ? Number(v.toFixed(9)) : v)),
        );
      assert.deepEqual(rounded(roundTrip), rounded(body));
    }
    const { part } = (await host.query(
      'modelCad.machining',
      { boardId, objectId: steps[0].id },
      { actor: 'agent' },
    )) as { part: MachiningPart };
    assert.equal(part.cuts.length, 30);
    assert.equal(part.cuts[29].shape.kind, 'cylinder');
    await host.execute(command, { boardId, mode: 'update', part }, { actor: 'agent' });
    assert.deepEqual(core.getNativeFiles(), inserted);
    assert.equal(core.getSnapshot().undoDepth, 33);
    part.cuts[29].center.y += 1;
    assert.deepEqual(core.getNativeFiles(), inserted);
    const edit = { boardId, mode: 'update', part };
    await host.execute(command, edit, { actor: 'agent' });
    const edited = core.getNativeFiles();
    assert.notDeepEqual(edited, inserted);
    const editedBodies = modelCadFromProject(projectFromNativeFiles(edited))!.objects;
    assert.equal(editedBodies[0].id, steps[0].id);
    assert.deepEqual(editedBodies.slice(1), modelCadFromProject(reopened)!.objects.slice(1));
    core.undo();
    assert.deepEqual(core.getNativeFiles(), inserted);
    await host.execute(command, edit, { actor: 'human' });
    assert.deepEqual(core.getNativeFiles(), edited);
  } finally {
    dispose();
    host.dispose();
  }
});

test('resizing an EMC channel preserves the exact saved cutter frames and unaffected groups', () => {
  const example = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const channel = modelCadFromProject(example)!.objects[0];
  const before = structuredClone(channel);
  const part = modelCadMachining(channel)!;
  if (part.stock.shape.kind !== 'box') assert.fail('Expected a box stock.');
  part.stock.shape.size.y = 96;
  const longer = updateMachinedSolid(channel, part);
  assert.deepEqual(longer.size, { x: 112, y: 96, z: 33 });
  assert.deepEqual(modelCadMachining(longer), part);
  const first = part.cuts[0];
  first.center.y = 0.125;
  const edited = updateMachinedSolid(longer, part);
  assert.deepEqual(edited.boolean!.operands[1], channel.boolean!.operands[1]);
  assert.deepEqual(modelCadMachining(edited), part);
  const [bore, opening] = part.cuts.slice(19, 21);
  if (bore.shape.kind !== 'cylinder' || opening.shape.kind !== 'box') assert.fail();
  bore.shape.diameterMm = 12.5;
  opening.shape.size.y = 12.5;
  const wider = updateMachinedSolid(edited, part);
  assert.deepEqual(modelCadMachining(wider), part, 'Other socket centers remain bit-exact.');
  assert.deepEqual(channel, before);
});

test('machining supports independent dimensions up to 31 cuts without flattening arbitrary Boolean trees', () => {
  const part: MachiningPart = {
    id: uid(),
    name: 'Bracket',
    material: 'aluminium',
    opacity: 1,
    origin: { x: 11, y: 7, z: 3 },
    rotation: { x: 0, y: 90, z: 0 },
    stock: { shape: { kind: 'box', size: { x: 80, y: 8, z: 2 } }, center: { x: 45, y: 10, z: 0 } },
    cuts: Array.from({ length: 31 }, (_, i) => ({
      shape: { kind: 'cylinder', diameterMm: 1, heightMm: 4 },
      center: { x: 15 + 2 * i, y: 10, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
    })),
  };
  const solid = machineModelCadSolid(part);
  assert.deepEqual(solid.position, { x: 56, y: 17, z: 3 });
  assert.equal(modelCadMachining(solid)!.cuts.length, 31);
  assert.deepEqual(machineModelCadSolid(modelCadMachining(solid)), solid);
  solid.boolean!.operation = 'union';
  assert.equal(modelCadMachining(solid), null);
});
