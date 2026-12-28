import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { uid } from '../../lib/circuit';
import { modelCadGeometryKey, type ModelCadShape } from '../../lib/assembly/cad/geometry';
import { extrudeModelCadSketch } from '../../lib/assembly/cad/sketch';
import {
  type ComponentStepBody,
  validateComponentStepBodies,
} from '../../lib/assembly/component-step';
import { transformComponentModel } from '../../lib/assembly/component-model-edit';
import { componentStepGeometry } from '../../server/model-cad-kernel.mjs';
import {
  componentCadFrame,
  componentSketchCamera,
  componentWorkplane,
  componentViewSpan,
  setComponentViewSpan,
} from '../../components/parts/component-cad-view';
import { componentStepPlacement } from '../../components/parts/component-step-scene';
import {
  applyComponentCad,
  componentBodyFromCad,
  componentCadObject,
  componentCadSeed,
} from '../../components/parts/component-cad';
import { sketchPoint } from '../../components/assembly/cad/model-cad-sketch-snaps';

const zero = { x: 0, y: 0, z: 0 };
const section: ModelCadShape = {
  kind: 'extrusion',
  profile: {
    kind: 'polygon',
    points: [
      { x: -3, y: -2 },
      { x: 3, y: -2 },
      { x: 3, y: 2 },
    ],
  },
  size: { x: 6, y: 4, z: 2 },
};
const cut: ComponentStepBody = {
  kind: 'boolean',
  rotation: 30,
  rotationY: 15,
  position: { x: 1, y: 2, z: 3 },
  size: section.size,
  boolean: {
    operation: 'difference',
    operands: [
      { shape: section, position: zero, rotation: zero },
      {
        shape: { kind: 'cylinder', size: { x: 1, y: 1, z: 6 } },
        position: { x: 1, y: -1, z: 0 },
        rotation: { x: 5, y: 6, z: -13 },
      },
    ],
  },
};

test('Model uses the same asymmetric profile, cutter and edge recipe for preview and STEP', () => {
  const part = componentCadObject(cut, uid(), 0)!;
  assert.equal(modelCadGeometryKey(part), modelCadGeometryKey(cut));
  assert.deepEqual(componentBodyFromCad(part), cut);
  const corners: ComponentStepBody = {
    ...section,
    position: zero,
    rotation: 0,
    edgeTreatment: { kind: 'fillet', distanceMm: 0.3, edges: ['side:1'] },
  };
  const geometry = componentStepGeometry([cut, corners]);
  assert.match(geometry, /BooleanDifference/);
  assert.match(geometry, /Fillet/);
  assert.match(geometry, /Translate \{1,2,3\}/);
  assert.ok(geometry.indexOf('BooleanDifference') < geometry.indexOf('Translate {1,2,3}'));
  for (const invalid of [
    { ...cut, size: { ...cut.size, x: 2 } },
    { ...cut, kind: 'box' },
    { ...cut, profile: section.profile },
    { ...cut, bore: 0.5 },
    { ...cut, material: 'plastic' },
    { ...corners, profile: { kind: 'circle' } },
    { ...corners, profile: undefined },
    { ...corners, size: { ...section.size, z: 0.2 } },
    { ...corners, edgeTreatment: { ...corners.edgeTreatment, edges: ['side:4'] } },
    { ...corners, edgeTreatment: { ...corners.edgeTreatment, distanceMm: 10 } },
    { ...corners, kind: 'cylinder', size: { x: 5, y: 5, z: 5 }, profile: undefined, bore: 1 },
  ]) {
    assert.throws(() => validateComponentStepBodies([invalid]));
    assert.throws(() => componentStepGeometry([invalid]));
  }
});

test('Model mirror reflects nested operands and all selected rectangle edges without aliasing the draft', () => {
  const mirror = (body: ComponentStepBody) =>
    transformComponentModel(undefined, [body], 0, { kind: 'mirrorX' }).bodies[0];
  const reflected = mirror(cut);
  assert.deepEqual(mirror(reflected), cut);
  assert.equal(cut.boolean!.operands[1].position.x, 1);
  assert.equal(reflected.boolean!.operands[1].position.x, -1);
  assert.deepEqual(reflected.boolean!.operands[1].rotation, { x: 5, y: -6, z: 13 });
  assert.deepEqual(reflected.boolean!.operands[0].shape.profile, {
    kind: 'polygon',
    points: [
      { x: 3, y: -2 },
      { x: -3, y: -2 },
      { x: -3, y: 2 },
    ],
  });
  const box: ComponentStepBody = {
    kind: 'box',
    size: section.size,
    position: zero,
    rotation: 0,
    edgeTreatment: { kind: 'chamfer', distanceMm: 0.3, edges: ['profile:top:1', 'side:0'] },
  };
  assert.deepEqual(mirror(box).edgeTreatment!.edges, ['profile:top:3', 'side:1']);
  const seat = (body: ComponentStepBody) =>
    transformComponentModel(undefined, [body], 0, { kind: 'seat' }).bodies[0].position.z;
  assert.throws(() => seat(cut), /Center Z/);
  assert.throws(() => seat(box), /Center Z/);
  const triangle = { ...section, position: zero, rotation: 45, rotationX: 90 };
  assert.ok(Math.abs(seat(triangle) - 5 / Math.SQRT2) < 1e-10);
  assert.ok(Math.abs(seat(mirror(triangle)) - seat(triangle)) < 1e-10);
});

test('Model keeps fine leads distinct and consumes just the two selected operands in one draft', () => {
  const lead: ComponentStepBody = {
    kind: 'box',
    rotation: 0,
    position: zero,
    size: { x: 1, y: 0.2, z: 2 },
  };
  const fine = uid();
  assert.equal(componentCadObject(lead, fine, 0), null);
  const a = componentCadSeed('box');
  const b = componentCadSeed('cylinder');
  const initial = {
    ids: [a.id, fine, b.id],
    bodies: [componentBodyFromCad(a), lead, componentBodyFromCad(b)],
    selected: 2,
  };
  const result = componentCadObject(cut, uid(), 1)!;
  const next = applyComponentCad(initial, result, [b.id, a.id]);
  assert.deepEqual(next.ids, [fine, result.id]);
  assert.equal(next.selected, 1);
  assert.strictEqual(next.bodies[0], lead);
  assert.equal(initial.bodies.length, 3);
  assert.throws(() => applyComponentCad(next, result, [b.id]), /changed/);
  assert.throws(() =>
    applyComponentCad(next, { ...result, position: { ...zero, x: 1001 } }, [result.id]),
  );
});

test('XY, XZ and YZ sketch projection stays in the STEP frame through a rotated and scaled model slot', () => {
  const slot = {
    path: 'part.step',
    scale: { x: 2, y: 3, z: 4 },
    rotation: { x: 13, y: -19, z: 90 },
    offset: { x: 7, y: 11, z: 13 },
  };
  const native = componentStepPlacement(slot);
  const frame = componentCadFrame(slot);
  const origin = { x: 1, y: 2, z: 3 };
  const camera = new THREE.OrthographicCamera(-12, 12, 10, -10, 0.01, 100);
  for (const plane of ['XY', 'XZ', 'YZ'] as const) {
    const { center, direction, u, v } = componentWorkplane(frame, { plane, origin });
    assert.ok(center.distanceTo(native.localToWorld(new THREE.Vector3().copy(origin))) < 1e-10);
    camera.up.copy(v).normalize();
    camera.position.copy(center).addScaledVector(direction, 20);
    camera.lookAt(center);
    const local = componentSketchCamera(camera, frame, new THREE.OrthographicCamera());
    const sketch = extrudeModelCadSketch({
      id: uid(),
      name: 'test',
      origin,
      plane,
      direction: 'symmetric',
      distance: 2,
      material: 'plastic',
      opacity: 1,
      contours: [
        {
          profile: { kind: 'rectangle' },
          size: { x: 2, y: 1 },
          position: { x: 2, y: -1 },
          operation: 'union',
        },
      ],
    });
    const pos = new THREE.Vector3().copy(sketch.position);
    const physical = native.localToWorld(pos.clone());
    assert.ok(physical.distanceTo(center.addScaledVector(u, 2).sub(v)) < 1e-10);
    const painted = physical.clone().project(camera);
    pos.y *= -1;
    assert.ok(pos.project(local).distanceTo(painted) < 1e-10);
    assert.ok(painted.x > 0 && painted.y < 0);
  }
  assert.deepEqual(sketchPoint({ x: 1.034, y: -0.756, gridStep: 0.01 }), { x: 1.03, y: -0.76 });
  assert.deepEqual(sketchPoint({ x: 1.034, y: -0.756 }), { x: 1, y: -1 });
  assert.deepEqual(sketchPoint({ x: 1.034, y: -0.756, gridStep: null }), { x: 1.034, y: -0.756 });
});

test('switching Model projection keeps the size and axes through the orbit target', () => {
  const target = new THREE.Vector3(-3, 5, 6);
  const flat = new THREE.OrthographicCamera(-12, 12, 8, -8, 0.001, 1500);
  flat.zoom = 2.5;
  flat.position.set(45, 37, 62);
  flat.up.set(0, 0, 1);
  flat.lookAt(target);
  flat.updateProjectionMatrix();
  flat.updateMatrixWorld(true);
  const eye = new THREE.PerspectiveCamera(40, 1.5, 0.001, 1500);
  eye.position.copy(flat.position);
  eye.quaternion.copy(flat.quaternion);
  const span = componentViewSpan(flat, target);
  setComponentViewSpan(eye, target, span);
  assert.ok(Math.abs(componentViewSpan(eye, target) - span) < 1e-10);
  const planar = new THREE.Vector3(1, -2, 0).applyQuaternion(flat.quaternion).add(target);
  const a = planar.clone().project(flat),
    b = planar.clone().project(eye);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-10);
  setComponentViewSpan(flat, target, span / 2);
  assert.equal(flat.zoom, 5);
});
