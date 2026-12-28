import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { registerProjectCapabilities } from '../../core/register-project';
import { ProjectCore } from '../../core/project-core';
import { emptyCircuit, uid } from '../../lib/circuit';
import { projectNativeFiles, projectFromNativeFiles } from '../../lib/kicad/project';
import { createProject } from '../../lib/project/model';
import { createEmptyPCB } from '../../lib/pcb/layout';
import {
  modelCadGeometryKey,
  modelCadFromProject,
  newModelCadBooleanObject,
  newModelCadObject,
  validateModelCadObject,
  withModelCad,
} from '../../lib/assembly/cad/geometry';
import { panelLegend } from '../../lib/assembly/panel-labels';
import {
  machineModelCadSolid,
  modelCadMachining,
  updateMachinedSolid,
  type MachiningPart,
} from '../../lib/assembly/cad/machining';
import {
  box,
  legend,
  place,
  round,
  roundedStock,
  vec,
} from '../../scripts/examples/shared/machining';

function cover(): MachiningPart {
  return {
    id: uid(),
    name: 'Service cover',
    material: 'pmma',
    opacity: 0.28,
    origin: vec(23, 48, 18),
    rotation: vec(),
    stock: { shape: roundedStock(44, 30, 3, 4), center: vec() },
    cuts: [
      place(round(5, 6), 0, 0, 0),
      place(box(9, 3, 6), -10, 0, 0),
      place(box(9, 3, 6), 10, 0, 0),
    ],
    labels: [legend('J1  VIN+', -10, 6), legend('OUT-', 10, 6), legend('120 Ω', 0, -7, 1.3, 90)],
  };
}

test('printed names require a usable local face and avoid each other, vents and finished edges', () => {
  const part = cover(),
    body = machineModelCadSolid(part);
  const mark = part.labels![0];
  const wide = panelLegend(mark),
    rotated = panelLegend({ ...mark, rotation: 90 });
  assert.ok(Math.abs(rotated.height - wide.width) < 1e-6);
  assert.ok(Math.abs(rotated.width - wide.height) < 1e-6);
  for (const labels of [
    [],
    [{ ...mark, text: ' ' }],
    [{ ...mark, text: 'a\nb' }],
    [{ ...mark, text: '${VCC}' }],
    [{ ...mark, text: '🚦' }],
    [{ ...mark, text: 'a'.repeat(41) }],
    [{ ...mark, rotation: 45 }],
    [{ ...mark, heightMm: 0.49 }],
    [{ ...mark, x: Infinity }],
    [{ ...mark, y: NaN }],
    [{ ...mark, net: 'GND' }],
    [mark, mark],
    [legend('OUT', 0, 0)],
    [legend('R', 10, 0)],
    [legend('L', -10, 0)],
    [legend('X', 20, -13, 0.6)],
    [legend('X', 22, 0)],
  ])
    assert.throws(() => validateModelCadObject({ ...body, labels }));
  const cylinder = newModelCadObject(createEmptyPCB(), 'cylinder');
  assert.throws(
    () => validateModelCadObject({ ...cylinder, labels: [legend('P', 0, 0)] }),
    /rectangular stock/,
  );
});

test('a panel admits up to 64 separate pin names', () => {
  const body = {
    ...newModelCadObject(createEmptyPCB(), 'box'),
    size: vec(150, 20, 2),
    labels: Array.from({ length: 64 }, (_, i) => legend('+', 2 * i - 64, 0, 0.6)),
  };
  assert.equal(validateModelCadObject(body).labels!.length, 64);
  body.labels.push(legend('-', 64, 0, 0.6));
  assert.throws(() => validateModelCadObject(body));
});

test('machining and moved poses retain labels without changing the solid or allowing a cut through the print', () => {
  const base = cover(),
    body = machineModelCadSolid(base);
  const drawing = modelCadMachining(body)!;
  assert.deepEqual(drawing.labels, base.labels);
  drawing.labels![0].text = 'J1  DC+';
  drawing.rotation.y = 90;
  const edited = updateMachinedSolid(body, drawing);
  assert.equal(edited.labels![0].text, 'J1  DC+');
  assert.equal(body.labels![0].text, 'J1  VIN+');
  assert.equal(modelCadGeometryKey(edited), modelCadGeometryKey(body));
  drawing.cuts.push(place(round(2, 7), -10, 6, 0));
  assert.throws(() => updateMachinedSolid(edited, drawing), /away from the cut/);
  drawing.cuts[3] = place(round(2, 2), -10, 6, -1.2);
  assert.ok(updateMachinedSolid(edited, drawing).labels);
  const tool = newModelCadObject(createEmptyPCB(), 'box');
  tool.position = vec(23, 58, 18);
  tool.size = vec(1, 1, 6);
  const solid = machineModelCadSolid({ ...base, cuts: [] });
  assert.deepEqual(newModelCadBooleanObject(solid, tool, 'difference').labels, solid.labels);
  assert.throws(() => newModelCadBooleanObject(solid, tool, 'union'), /Remove panel labels/);
  assert.throws(() => newModelCadBooleanObject(tool, solid, 'difference'), /Remove panel labels/);
  delete drawing.labels;
  assert.ok(!updateMachinedSolid(edited, drawing).labels);
});

test('one panel edit round-trips through native Assembly, Agent and GUI with identical undo bytes', async () => {
  const project = createProject(emptyCircuit());
  project.pcb = createEmptyPCB();
  const boardId = project.pcb.id;
  const solid = newModelCadObject(project.pcb, 'box');
  const start = withModelCad(project, { version: 1, objects: [solid] });
  const core = new ProjectCore(start);
  const before = core.getNativeFiles();
  const host = createCapabilityHost();
  const dispose = registerProjectCapabilities(host, core);
  const object = { ...solid, labels: [legend('VIN+', -4, -3), legend('RTN', 4, -3)] };
  try {
    await assert.rejects(
      host.execute(
        'modelCad.update',
        { boardId, object: { ...object, labels: [{ ...object.labels[0], x: 20 }] } },
        { actor: 'agent' },
      ),
    );
    assert.deepEqual(core.getNativeFiles(), before);
    await host.execute('modelCad.update', { boardId, object }, { actor: 'human' });
    const saved = core.getNativeFiles();
    assert.equal(core.getSnapshot().undoDepth, 1);
    assert.deepEqual(
      saved.files.filter((f) => f.encoding !== 'fcstd'),
      before.files.filter((f) => f.encoding !== 'fcstd'),
    );
    const loaded = projectFromNativeFiles(saved);
    assert.deepEqual(modelCadFromProject(loaded)!.objects[0].labels, object.labels);
    assert.deepEqual(projectNativeFiles(loaded), saved);
    core.undo();
    assert.deepEqual(core.getNativeFiles(), before);
    await host.execute('modelCad.update', { boardId, object }, { actor: 'agent' });
    assert.deepEqual(core.getNativeFiles(), saved);
    core.undo();
    assert.deepEqual(core.getNativeFiles(), before);
    core.redo();
    assert.deepEqual(core.getNativeFiles(), saved);
  } finally {
    dispose();
  }
});
