import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { edgeBoundary, modelCadTopology } from '../../components/assembly/cad/model-cad-boundaries';
import {
  createModelCadFaceHighlight,
  disposeModelCadFaceHighlight,
} from '../../components/assembly/cad/model-cad-faces';
import { modelCadKernelMesh } from '../../components/assembly/cad/model-cad-mesh';
import { pickModelRay } from '../../components/assembly/model-picking';
import { disposeModelGroup, type MeshData } from '../../components/assembly/model-mesh';
import {
  modelCadGeometryKey,
  validateModelCadObject,
  type ModelCadObject,
} from '../../lib/assembly/cad/geometry';
import { modelCadStepGeometry } from '../../server/model-cad-kernel.mjs';

const block: ModelCadObject = {
  id: '78866d1a-9436-425a-820d-39982e7b2468',
  name: 'Backing',
  kind: 'box',
  size: { x: 10, y: 8, z: 6 },
  position: { x: 11, y: 7, z: 3 },
  rotation: { x: 0, y: 0, z: 0 },
  material: 'aluminium',
  opacity: 1,
};

function indexedBlock(): MeshData {
  // Like the STEP converter, use separate indices for adjacent surface patches.
  const box = new THREE.BoxGeometry(10, 8, 6);
  const mesh = {
    attributes: { position: { array: Array.from(box.attributes.position.array) } },
    index: { array: Array.from(box.index!.array) },
  };
  box.dispose();
  return mesh;
}

test('result hits identify one trimmed face without painting a whole solid or a triangle diagonal', () => {
  const mesh = indexedBlock();
  const { edges, faces } = modelCadTopology([mesh]);
  assert.equal(edges.length, 12);
  assert.equal(faces.length, 6);
  assert.deepEqual(
    faces.map((face) => face.areaMm2),
    [48, 48, 60, 60, 80, 80],
  );
  const scene = modelCadKernelMesh(block, [mesh]);
  scene.updateMatrixWorld(true);
  for (const x of [9, 13]) {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, -7, 14), new THREE.Vector3(0, 0, -1));
    const hit = pickModelRay(scene, ray, { cad: true, components: false }).cad!;
    const surface = hit.surface!;
    const face = faces.find(
      (f) =>
        f.meshIndex === surface.meshIndex &&
        f.first <= surface.triangle &&
        f.last >= surface.triangle,
    )!;
    assert.equal(face.normal?.z, 1);
    const overlay = createModelCadFaceHighlight(block, [face.id], undefined, faces);
    assert.equal(overlay.children.length, 1);
    const painted = overlay.children[0] as THREE.Mesh;
    assert.equal(painted.geometry.attributes.position.count, 6);
    assert.deepEqual(ray.intersectObject(overlay, true), []);
    disposeModelCadFaceHighlight(overlay);
  }
  disposeModelGroup(scene);
  const second = modelCadTopology([mesh, mesh]);
  assert.equal(second.edges.length, 24);
  assert.equal(new Set(second.faces.map((f) => f.id)).size, 12);
  assert.equal(second.faces.at(-1)?.meshIndex, 1);
});

test('result chamfers use geometry, not a transient edge index, and reject out-of-envelope references', () => {
  const { edges } = modelCadTopology([indexedBlock()]);
  const boundary = edgeBoundary(edges[0]);
  const shape = validateModelCadObject({
    ...block,
    finishes: [{ kind: 'chamfer', distanceMm: 0.6, edges: [boundary] }],
  });
  const key = modelCadGeometryKey(shape);
  assert.notEqual(key, modelCadGeometryKey(block));
  assert.doesNotMatch(key, /result:/);
  const source = modelCadStepGeometry(shape);
  assert.match(source, /Mass Curve/);
  assert.match(source, /Chamfer\{/);
  const changed = structuredClone(shape);
  changed.finishes![0].distanceMm = 0.8;
  assert.notEqual(modelCadGeometryKey(changed), key);
  assert.notEqual(modelCadStepGeometry(changed), source);
  changed.finishes![0].edges[0].max.z = 100;
  assert.throws(() => validateModelCadObject(changed), /within its solid/);
  assert.equal(modelCadGeometryKey(shape), key);
});

test('arc envelopes include extrema between tessellation samples, on any plane', () => {
  const edge = {
    kind: 'arc' as const,
    id: 'result:9',
    label: 'Arc',
    start: { x: 0, y: 4, z: 1 },
    center: { x: 0, y: 2, z: 1 },
    axis: { x: 1, y: 0, z: 0 },
    radiusMm: 2,
    sweep: Math.PI,
  };
  assert.deepEqual(edgeBoundary(edge), {
    min: { x: 0, y: 0, z: 1 },
    max: { x: 0, y: 4, z: 3 },
    lengthMm: 6.2831853,
  });
  assert.deepEqual(edgeBoundary({ ...edge, sweep: 2 * Math.PI }), {
    min: { x: 0, y: 0, z: -1 },
    max: { x: 0, y: 4, z: 3 },
    lengthMm: 12.5663706,
  });
  assert.throws(
    () => edgeBoundary({ kind: 'curve', id: 'result:1', label: 'Curve', points: [], lengthMm: 2 }),
    /straight or circular/,
  );
});
