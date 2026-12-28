import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  componentPadGuides,
  componentRingGeometry,
  componentStepPlacement,
  setComponentStepPose,
  stepDragPoint,
  stepDragPosition,
  stepNudge,
} from '../../components/parts/component-step-scene';
import type { Footprint } from '../../lib/pcb/board';
import { flipPCBFootprint } from '../../lib/pcb/layout';

test('STEP guides use local Y-up pad and drill contours on either mounting side', () => {
  const footprint: Footprint = {
    id: 'f',
    libraryId: 'Package',
    symbolId: null,
    side: 'front',
    x: 20,
    y: 33,
    rotation: 45,
    graphics: [],
    pads: [
      {
        id: 'p',
        number: '1',
        netId: null,
        type: 'thru_hole',
        shape: 'rect',
        x: 3,
        y: -4,
        rotation: 90,
        size: { x: 4, y: 2 },
        drill: 0.8,
      },
    ],
  };
  for (const target of [footprint, flipPCBFootprint(footprint)]) {
    const vertices = componentPadGuides(target);
    const box = new THREE.Box3().setFromArray(vertices);
    assert.ok(box.min.distanceTo(new THREE.Vector3(2, 2, 0)) < 1e-10);
    assert.ok(box.max.distanceTo(new THREE.Vector3(4, 6, 0)) < 1e-10);
    const drill = vertices.slice(4 * 6);
    assert.ok(drill.length);
    for (let i = 0; i < drill.length; i += 3) {
      assert.ok(Math.abs(Math.hypot(drill[i] - 3, drill[i + 1] - 4) - 0.4) < 1e-6);
      assert.equal(drill[i + 2], 0);
    }
  }
});

test('STEP solids apply centered dimensions and positive local Z rotation before slot placement', () => {
  const group = componentStepPlacement({
    path: 'part.step',
    scale: { x: 2, y: 3, z: 4 },
    rotation: { x: 90, y: 0, z: 90 },
    offset: { x: 7, y: 11, z: 13 },
  });
  const mesh = new THREE.Object3D();
  setComponentStepPose(mesh, {
    kind: 'box',
    position: { x: 1, y: 2, z: 3 },
    size: { x: 2, y: 4, z: 6 },
    rotation: 90,
  });
  group.add(mesh);
  group.updateMatrixWorld();
  const point = mesh.localToWorld(new THREE.Vector3(0.5, 0, 0));
  assert.ok(point.distanceTo(new THREE.Vector3(19, 9, 4)) < 1e-10);
  const inverse = group.matrixWorld.clone().invert();
  const pick = stepDragPoint(
    new THREE.Ray(new THREE.Vector3(30, 9, 4), new THREE.Vector3(-1, 0, 0)),
    inverse,
    3,
    'z',
  );
  assert.ok(pick && pick.distanceTo(new THREE.Vector3(1, 3, 3)) < 1e-10);
  assert.equal(
    stepDragPoint(new THREE.Ray(point, new THREE.Vector3(0, 0, 1)), inverse, 3, 'z'),
    null,
  );
});

test('fine drag snaps the active plane only and never reuses an out-of-bounds pose', () => {
  const start = new THREE.Vector3(1.012, 2.018, 3.017);
  const delta = new THREE.Vector3(0.1, 0.2, 0.3);
  assert.deepEqual(stepDragPosition(start, delta, 'y', 0.01).toArray(), [1.11, 2.018, 3.32]);
  assert.deepEqual(stepDragPosition(start, delta, 'x', 0.05).toArray(), [1.012, 2.2, 3.3]);
  assert.deepEqual(stepDragPosition(start, delta, 'z', 0.25).toArray(), [1, 2.25, 3.017]);
  assert.equal(stepDragPosition(start, new THREE.Vector3(1001, 0, 0), 'y', 0.1), start);
  assert.deepEqual(stepNudge({ x: 0, y: 0.1, z: 3 }, 'ArrowRight', 'x', 0.05), {
    x: 0,
    y: 0.15,
    z: 3,
  });
  assert.deepEqual(stepNudge({ x: 0, y: 0, z: 3 }, 'ArrowUp', 'y', 0.1), { x: 0, y: 0, z: 3.1 });
  assert.deepEqual(stepNudge({ x: 0, y: 0, z: 3 }, 'PageDown', 'z', 1), { x: 0, y: 0, z: 2 });
  const ray = new THREE.Ray(new THREE.Vector3(1, -10, 3), new THREE.Vector3(0, 1, 0));
  assert.deepEqual(stepDragPoint(ray, new THREE.Matrix4(), 2, 'y')?.toArray(), [1, 2, 3]);
  assert.equal(stepDragPoint(ray, new THREE.Matrix4(), 1, 'x'), null);
});

test('a tilted hollow cylinder keeps its local through bore after Z, Y, X rotations', () => {
  const geometry = componentRingGeometry(0.5);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  try {
    setComponentStepPose(mesh, {
      kind: 'cylinder',
      size: { x: 8, y: 8, z: 2 },
      bore: 4,
      position: { x: 1, y: 2, z: 3 },
      rotation: 90,
      rotationY: 90,
      rotationX: 90,
    });
    mesh.updateMatrixWorld();
    const point = mesh.localToWorld(new THREE.Vector3(0.5, 0, 0.5));
    assert.ok(point.distanceTo(new THREE.Vector3(2, 2, 7)) < 1e-10);
    const hits = (dz: number) =>
      new THREE.Raycaster(
        new THREE.Vector3(10, 2, 3 + dz),
        new THREE.Vector3(-1, 0, 0),
      ).intersectObject(mesh);
    assert.equal(hits(0).length, 0);
    assert.equal(hits(1.99).length, 0);
    assert.ok(hits(2.01).length);
    assert.equal(hits(4.01).length, 0);
  } finally {
    geometry.dispose();
    mesh.material.dispose();
  }
});
