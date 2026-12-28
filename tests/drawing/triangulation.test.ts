import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  laminateMesh,
  planeMesh,
  type BoardMesh,
} from '../../components/assembly/model-board-tessellation';
import { triangulateDrawing } from '../../components/drawing/batch';
import { installOpenPEKernel, layoutKernel } from '../../lib/kernel/runtime';
import type { Polygon } from '../../lib/pcb/polygons';
import { kernel } from '../fixtures/kernel';

function panel(): Polygon {
  const box = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 20 },
    { x: 0, y: 20 },
  ];
  const holes = Array.from({ length: 49 }, (_, i) => {
    const x = 4 + (i % 7) * 2,
      y = 4 + Math.floor(i / 7) * 2;
    const ring = [
      { x: x - 0.36, y },
      { x, y: y + 0.36 },
      { x: x + 0.36, y },
      { x, y: y - 0.36 },
    ];
    return i % 2 ? ring.reverse() : ring;
  });
  return { outer: box, holes };
}

function shape(polygon: Polygon) {
  const vectors = (ring: Polygon['outer']) => ring.map(({ x, y }) => new THREE.Vector2(x, -y));
  const result = new THREE.Shape(vectors(polygon.outer));
  result.holes = polygon.holes.map((ring) => new THREE.Path(vectors(ring)));
  return result;
}

function check(mesh: BoardMesh, reference: THREE.BufferGeometry) {
  assert.deepEqual(mesh.groups, reference.groups);
  assert.deepEqual(mesh.index, reference.index?.array);
  for (const name of ['position', 'normal', 'uv'] as const) {
    const original = reference.getAttribute(name).array;
    assert.equal(mesh[name].constructor, original.constructor);
    assert.deepEqual(new Uint8Array(mesh[name].buffer), new Uint8Array(original.buffer), name);
  }
  reference.dispose();
}

test('Layout and Assembly share the same ordered triangles without losing holes or wall groups', (t) => {
  const { outer, holes } = panel();
  const polygons = [
    { outer, holes },
    { outer: [...outer, outer[0]].reverse(), holes: [holes[0], holes[1]] },
  ];
  const original = structuredClone(polygons);
  const drawing = triangulateDrawing(outer, holes);
  const outside = [...holes, holes[0].map(({ x, y }) => ({ x: x - 30, y }))];
  const checkMeshes = () => {
    check(planeMesh(polygons), new THREE.ShapeGeometry(polygons.map(shape)));
    check(
      laminateMesh(polygons, 1.6),
      new THREE.ExtrudeGeometry(polygons.map(shape), {
        depth: 1.6,
        bevelEnabled: false,
      }),
    );
    assert.throws(() => triangulateDrawing(outer, outside), /filled area/);
  };
  checkMeshes();
  installOpenPEKernel(kernel);
  const tri = t.mock.method(layoutKernel!, 'triangulate');
  assert.deepEqual(triangulateDrawing(outer, holes), drawing);
  checkMeshes();
  assert.equal(tri.mock.calls.filter(({ result }) => result).length, 3);
  assert.deepEqual(polygons, original);
});

function circle(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * Math.PI * 2) / n;
    return { x: Math.cos(a), y: Math.sin(a) };
  });
}

test('display packing preserves the first reserved 16-bit index across draw groups', () => {
  installOpenPEKernel(kernel);
  const polygons = Array<Polygon>(256).fill({ outer: circle(256), holes: [] });
  assert.ok(planeMesh(polygons.slice(1)).index instanceof Uint16Array);
  const wide = planeMesh(polygons);
  assert.ok(wide.index instanceof Uint32Array);
  assert.ok(wide.index.includes(65535));
});

test('display results survive another Layout call and keep unsupported origins on the drawing path', () => {
  installOpenPEKernel(kernel);
  const pack = (n: number) => circle(n).flatMap(({ x, y }) => [x, y]);
  const tri = layoutKernel!.triangulate;
  assert.equal(tri(pack(127), []), undefined);
  const first = tri(pack(128), []);
  assert.equal(first?.length, 3 * 126);
  assert.ok(first);
  const copy = first.slice();
  assert.ok(tri(pack(200), []));
  assert.deepEqual(first, copy);
  assert.throws(() => tri(pack(128), [200]), /Invalid/);
  const shifted = circle(128).map(({ x, y }) => ({ x: x + 2e9, y }));
  assert.equal(
    tri(
      shifted.flatMap(({ x, y }) => [x, y]),
      [],
    ),
    undefined,
  );
  assert.equal(triangulateDrawing(shifted).length, 6 * 126);
});
