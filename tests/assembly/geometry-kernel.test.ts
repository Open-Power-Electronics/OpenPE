import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { assemblyKernel, installOpenPEKernel } from '../../lib/kernel/runtime';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { defaultModelBoardDisplay } from '../../components/assembly/model-board-display';
import { createModelBoardDisplayGroups } from '../../components/assembly/model-board-surfaces';
import { createModelExplodedView } from '../../components/assembly/model-exploded-view';
import { describeModelGeometry } from '../../components/assembly/render/model-render-geometry';
import { studioTree } from '../../components/assembly/render/model-render-tree';
import { packStudioTriangles } from '../../components/assembly/render/model-render-triangles';
import { kernel } from '../fixtures/kernel';

function explosion() {
  const pcb = createEmptyPCB();
  pcb.footprints = Array.from({ length: 2 }, (_, i) => ({
    id: 'part-' + i,
    symbolId: null,
    libraryId: 'Test:Package',
    x: 0,
    y: 0,
    rotation: 0,
    side: 'back',
    pads: [],
    graphics: [],
  }));
  const rack = new THREE.Group();
  const components = new THREE.Group();
  rack.add(components);
  const surfaces = createModelBoardDisplayGroups(rack, defaultModelBoardDisplay());
  const material = new THREE.MeshBasicMaterial();
  const front = new THREE.PlaneGeometry(1, 1, 8, 8);
  const back = front.toNonIndexed();
  const before = structuredClone(pcb);
  for (const [i, footprint] of pcb.footprints.entries()) {
    const group = new THREE.Group();
    group.userData.footprintId = footprint.id;
    const top = new THREE.Mesh(front, material);
    top.scale.set(3 + i, -1, 1);
    top.position.z = 2;
    const bottom = new THREE.Mesh(back, material);
    bottom.position.z = -2;
    group.add(top, bottom);
    components.add(group);
  }
  const view = createModelExplodedView(pcb, components, surfaces);
  view.apply({ distance: 2 });
  const result = components.children.map((item) => item.position.z);
  view.apply({ distance: 0 });
  assert.ok(components.children.every((item) => item.position.z === 0));
  assert.deepEqual(pcb, before);
  front.dispose();
  back.dispose();
  material.dispose();
  return result;
}

test('Assembly keeps BVH and triangle bytes, winding and strict exploded-side thresholds', (t) => {
  const geometry = new THREE.TorusGeometry(4, 1, 12, 72);
  const scene = new THREE.Scene();
  const paint = new THREE.MeshPhysicalMaterial();
  const a = new THREE.Mesh(geometry, paint);
  const b = a.clone();
  b.rotation.y = Math.PI / 3;
  b.position.x = 8;
  b.scale.set(1, 2, -1);
  scene.add(a, b);
  scene.updateMatrixWorld(true);
  const { instances } = describeModelGeometry(scene);
  const original = structuredClone(instances);
  const positions = Float32Array.from(geometry.getAttribute('position').array);
  const ids = Uint16Array.from(geometry.getIndex()!.array);
  const output = packStudioTriangles(instances);
  const expected = studioTree(positions, ids);
  const sides = explosion();
  assert.ok(sides[0] < 0 && sides[1] > 0);
  installOpenPEKernel(kernel);
  const tree = t.mock.method(assemblyKernel!, 'tree');
  const surface = t.mock.method(assemblyKernel!, 'surface');
  const next = packStudioTriangles(instances);
  for (const name of ['nodes', 'triangles', 'vertices'] as const)
    assert.deepEqual(new Uint8Array(next[name].buffer), new Uint8Array(output[name].buffer));
  for (const index of [ids, Uint32Array.from(ids)])
    assert.deepEqual(Object.entries(studioTree(positions, index)), Object.entries(expected));
  assert.equal(tree.mock.callCount(), 3);
  assert.deepEqual(explosion(), sides);
  assert.equal(surface.mock.callCount(), 4);
  assert.deepEqual(instances, original);
  assert.deepEqual(next.nodes, output.nodes);
  geometry.dispose();
  paint.dispose();
});

test('bad mesh indices, overflowing bounds and oversized coincident leaves fail before transfer', () => {
  installOpenPEKernel(kernel);
  const points = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0);
  const triangles = Uint32Array.from({ length: 3 * 65536 }, (_, i) => i % 3);
  const first = triangles.subarray(0, 3 * 128);
  assert.throws(() => studioTree(points, first.with(31, 3)), /triangle bounds/);
  assert.throws(() => studioTree(points.with(4, Infinity), first), /triangle bounds/);
  assert.throws(() => studioTree(points.with(4, 3.40282346e38), first), /triangle bounds/);
  assert.throws(() => studioTree(points, triangles), /too many coincident triangles/);
  const valid = studioTree(points, triangles.subarray(0, triangles.length - 3));
  assert.equal(valid.nodes.length, 8);
  assert.equal(valid.order.length, 65535);
  const previous = valid.order.slice();
  assert.equal(studioTree(points, first).order.length, 128);
  assert.deepEqual(valid.order, previous);
  assert.equal(new Uint32Array(valid.nodes.buffer)[7], 65535);
});
