import test from 'node:test';
import assert from 'node:assert/strict';
import {
  modelCadFaceAtPoint,
  modelCadFaceEdgeIds,
  modelCadSelectableFaces,
} from '../../components/assembly/cad/model-cad-faces';
import { assemblyDocument, assemblyModel } from '../../lib/assembly/freecad/document';
import { validateComponentStepBodies } from '../../lib/assembly/component-step';
import { createBlankProject } from '../../lib/project/blank';
import {
  modelCadGeometryKey,
  modelCadOperandBounds,
  modelCadSelectableEdges,
  modelCadShape,
  newModelCadBooleanObject,
  newModelCadObject,
  validateModelCadObject,
} from '../../lib/assembly/cad/geometry';
import { exportModelCadScad } from '../../lib/assembly/cad/scad';

const board = createBlankProject().pcb!;
const position = { x: 10, y: -3, z: 2 };
const sphere = { ...newModelCadObject(board, 'sphere'), position };
const cone = { ...newModelCadObject(board, 'cone'), position, size: { x: 10, y: 10, z: 12 } };
const operand = (body: typeof cone) => ({
  shape: modelCadShape(body),
  position,
  rotation: body.rotation,
});

test('a sphere has one continuous selectable face, one diameter and no artificial seam', () => {
  assert.deepEqual(
    modelCadSelectableFaces(sphere).map((face) => face.kind),
    ['sphere'],
  );
  assert.deepEqual(modelCadSelectableEdges(sphere), []);
  assert.equal(modelCadFaceAtPoint(sphere, { x: 3, y: 4, z: 0 })?.kind, 'sphere');
  assert.equal(modelCadFaceAtPoint(sphere, { x: 0, y: 0, z: 0 }), null);
  const turned = { ...sphere, rotation: { x: 18, y: 23, z: -64 } };
  assert.deepEqual(modelCadOperandBounds(operand(turned)), {
    min: { x: 5, y: -8, z: -3 },
    max: { x: 15, y: 2, z: 7 },
  });
  assert.equal(modelCadGeometryKey(turned), modelCadGeometryKey(sphere));
  assert.notEqual(modelCadGeometryKey(sphere), modelCadGeometryKey({ ...sphere, kind: 'cone' }));
  assert.throws(
    () => validateModelCadObject({ ...sphere, size: { ...sphere.size, z: 11 } }),
    /diameters/,
  );
  assert.throws(
    () =>
      validateModelCadObject({
        ...sphere,
        edgeTreatment: {
          kind: 'fillet',
          distanceMm: 0.1,
          edges: ['profile:top:0'],
        },
      }),
    /no edges/,
  );
});

test('a cone has a planar base and one shared rim, with a true apex and tight rotated bounds', () => {
  assert.deepEqual(
    modelCadSelectableFaces(cone).map((face) => face.kind),
    ['cap', 'cone'],
  );
  const edges = ['profile:bottom:0'];
  assert.deepEqual(
    modelCadSelectableEdges(cone).map((edge) => edge.id),
    edges,
  );
  assert.deepEqual(modelCadFaceEdgeIds(cone, 'profile:wall'), edges);
  assert.deepEqual(modelCadFaceEdgeIds(cone, 'profile:bottom'), edges);
  assert.equal(modelCadFaceAtPoint(cone, { x: 2.5, y: 0, z: 0 })?.kind, 'cone');
  assert.equal(modelCadFaceAtPoint(cone, { x: 1, y: 0, z: -6 })?.kind, 'cap');
  assert.equal(modelCadFaceAtPoint(cone, { x: 1, y: 0, z: 6 }), null);
  const rotated = modelCadOperandBounds(operand({ ...cone, rotation: { x: 0, y: 30, z: 0 } }));
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8);
  near(rotated.min.x, 10 - 3 - 5 * Math.sqrt(0.75));
  near(rotated.max.x, 13);
  near(rotated.max.z, 2 + 6 * Math.sqrt(0.75));
  near(rotated.min.z, 2 - 6 * Math.sqrt(0.75) - 2.5);
  assert.throws(
    () => validateModelCadObject({ ...cone, size: { ...cone.size, y: 9 } }),
    /diameters/,
  );
  assert.throws(() => validateModelCadObject({ ...cone, topDiameterMm: 2 }), /taper/);
  assert.throws(() => validateModelCadObject({ ...cone, profile: { kind: 'rectangle' } }));
  assert.throws(
    () =>
      validateModelCadObject({
        ...cone,
        edgeTreatment: {
          kind: 'chamfer',
          distanceMm: 1,
          edges: ['profile:top:0'],
        },
      }),
    /unavailable/,
  );
  assert.ok(
    validateModelCadObject({
      ...cone,
      edgeTreatment: { kind: 'chamfer', distanceMm: 0.25, edges },
    }),
  );
});

test('sphere and cone operations round-trip through Assembly, without expanding component STEP inputs', () => {
  const shape = newModelCadBooleanObject(sphere, cone, 'intersection');
  const model = { version: 1 as const, objects: [shape] };
  assert.deepEqual(assemblyModel(assemblyDocument(model)), model);
  const scad = exportModelCadScad(model);
  assert.match(scad, /intersection\(\)/);
  assert.match(scad, /sphere\(d = 10\)/);
  assert.match(scad, /cylinder\(h = 12, d1 = 10, d2 = 0, center = true\)/);
  for (const body of [sphere, cone, shape])
    assert.throws(
      () => validateComponentStepBodies([{ ...modelCadShape(body), position, rotation: 0 }]),
      /Invalid component STEP bodies/,
    );
});
