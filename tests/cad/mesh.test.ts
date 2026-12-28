import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createModelCadAcrylicRims,
  modelCadKernelMesh,
  modelCadMesh,
} from '../../components/assembly/cad/model-cad-mesh';
import { modelDraws, writeModelPaint } from '../../components/assembly/gpu/model-gpu-scene';
import { modelPaintWords } from '../../components/assembly/gpu/model-gpu-shader';
import { uid } from '../../lib/circuit';
import {
  validateModelCadObject,
  type ModelCadObject,
  type ModelCadVector,
} from '../../lib/assembly/cad/geometry';
import { disposeModelGroup } from '../../components/assembly/model-mesh';
import { createModelSelection } from '../../components/assembly/model-selection';

const body = (kind: ModelCadObject['kind'] = 'box'): ModelCadObject =>
  validateModelCadObject({
    id: uid(),
    name: 'Mount',
    kind,
    position: { x: 100, y: 88, z: 20 },
    rotation: { x: 0, y: 0, z: 0 },
    size: { x: 20, y: kind === 'box' ? 16 : 20, z: 10 },
    material: 'aluminium',
    opacity: 1,
  });

test('translucent PMMA uses the same acrylic optics on primitives and prepared solids', () => {
  const acrylic = validateModelCadObject({ ...body(), material: 'pmma', opacity: 0.3 });
  const face = {
    attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
    index: { array: [0, 1, 2] },
  };
  const group = new THREE.Group();
  group.add(modelCadMesh(acrylic), modelCadKernelMesh(acrylic, [face]));
  let count = 0;
  try {
    group.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) return;
      count++;
      assert.ok(mesh.material instanceof THREE.MeshPhysicalMaterial);
      assert.equal(mesh.material.ior, 1.49);
      assert.equal(mesh.material.transmission, 0.92);
      assert.equal(mesh.material.opacity, 0.3);
      assert.equal(mesh.material.depthWrite, false);
      assert.equal(mesh.material.transparent, true);
    });
    assert.equal(count, 2);
    const scene = new THREE.Scene();
    scene.add(group);
    const camera = new THREE.OrthographicCamera(-30, 30, 30, -30, 0.01, 200);
    camera.position.set(100, -88, 100);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld();
    const draws = modelDraws(scene, camera, 'edit');
    assert.equal(draws.length, 2);
    for (const draw of draws) {
      const packet = new Float32Array(modelPaintWords);
      writeModelPaint(packet, 0, draw, new THREE.Matrix3());
      assert.equal(packet[31], Math.fround(0.3));
      assert.equal(packet[40], Math.fround(((1.49 - 1) / (1.49 + 1)) ** 2));
      assert.equal(packet[41], Math.fround(0.92));
    }
    for (const sample of [
      { ...acrylic, opacity: 1 },
      { ...acrylic, material: 'plastic' as const },
    ]) {
      const mesh = modelCadMesh(sample);
      group.add(mesh);
      assert.equal(mesh.material instanceof THREE.MeshPhysicalMaterial, false);
    }
  } finally {
    disposeModelGroup(group);
  }
});

test('editor acrylic edges follow solid and preview poses without entering picks or export', () => {
  const acrylic = validateModelCadObject({ ...body(), material: 'pmma', opacity: 0.3 });
  const box = modelCadMesh(acrylic);
  const face = modelCadKernelMesh(
    acrylic,
    [
      {
        attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
        index: { array: [0, 1, 2] },
      },
    ],
    true,
  );
  const solids = new THREE.Group().add(
    box,
    modelCadMesh({ ...acrylic, opacity: 1 }),
    modelCadMesh({ ...body(), opacity: 0.3 }),
  );
  const previews = new THREE.Group().add(face);
  const rims = createModelCadAcrylicRims(solids, previews);
  const scene = new THREE.Scene().add(solids, previews, rims.group);
  try {
    rims.sync();
    assert.equal(rims.group.visible, false);
    assert.equal(rims.group.children.length, 2);
    const [rim, preview] = rims.group.children;
    assert.ok(rim instanceof THREE.LineSegments && preview instanceof THREE.LineSegments);
    assert.equal(rim.geometry.attributes.position.count, 24, 'no diagonals across flat faces');
    assert.equal(preview.geometry.attributes.position.count, 6);
    assert.equal(rim.material.depthTest, true);
    assert.equal(rim.material.depthWrite, false);
    assert.equal(rim.userData.modelCadId, undefined);
    let disposed = 0;
    rim.geometry.addEventListener('dispose', () => disposed++);
    rim.material.addEventListener('dispose', () => disposed++);
    rims.draw(false, [], () => {
      scene.updateMatrixWorld();
      assert.equal(rims.group.visible, true);
      assert.equal(rim.material.opacity, 0.6);
      assert.equal(localRay(acrylic, 10, 8).intersectObject(rims.group).length, 0);
    });
    assert.equal(rims.group.visible, false);
    solids.position.x = 12;
    box.rotation.x = 0.5;
    previews.visible = false;
    rims.sync();
    assert.equal(rims.group.children[0], rim);
    assert.equal(preview.visible, false);
    assert.throws(
      () =>
        rims.draw(true, [acrylic.id], () => {
          scene.updateMatrixWorld();
          assert.deepEqual(rim.matrixWorld, box.matrixWorld);
          assert.equal(rim.material.color.getHex(), 0xffffff);
          assert.ok(rim.material.opacity > 0.8);
          assert.equal(box.material.opacity, 0.3);
          throw new Error('viewport test');
        }),
      /viewport test/,
    );
    assert.equal(rims.group.visible, false);
    box.visible = false;
    previews.visible = true;
    rims.sync();
    assert.equal(rim.visible, false);
    assert.equal(preview.visible, true);
    solids.remove(box);
    rims.sync();
    assert.equal(disposed, 2);
    rims.dispose();
    assert.equal(disposed, 2);
    assert.equal(rims.group.children.length, 0);
    assert.equal(rims.group.parent, null);
  } finally {
    rims.dispose();
    disposeModelGroup(box);
    disposeModelGroup(scene);
  }
});

test('custom colors reach primitive, kernel and translucent preview materials and survive selection', () => {
  const colored = validateModelCadObject({ ...body(), color: '#d94838', opacity: 0.8 });
  const face = {
    attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
    index: { array: [0, 1, 2] },
  };
  const root = new THREE.Group();
  const selection = createModelSelection(root, 'modelCadId');
  const surfaces = [
    modelCadMesh(colored),
    modelCadMesh(colored, true),
    modelCadKernelMesh(colored, [face]),
    modelCadKernelMesh(colored, [face], true),
  ];
  root.add(...surfaces);
  try {
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      assert.equal(node.material.color.getHexString(), 'd94838');
      assert.equal(node.material.opacity, node.userData.modelCadPreview ? 0.45 : 0.8);
    });
    selection.update(new Set([colored.id]), true);
    selection.withoutSelection(() =>
      root.traverse((node) => {
        if (node instanceof THREE.Mesh) assert.equal(node.material.color.getHexString(), 'd94838');
      }),
    );
    selection.dispose();
    root.traverse((node) => {
      if (node instanceof THREE.Mesh) assert.equal(node.material.color.getHexString(), 'd94838');
    });
  } finally {
    selection.dispose();
    disposeModelGroup(root);
  }
});

// Independent native-axis Rx * Ry * Rz transform, followed by the scene's Y
// reflection. This deliberately does not use the mesh's Three transform.
function scenePoint(object: ModelCadObject, point: ModelCadVector) {
  const radians = (angle: number) => (angle * Math.PI) / 180;
  const [sx, sy, sz] = [object.rotation.x, object.rotation.y, object.rotation.z].map((a) =>
    Math.sin(radians(a)),
  );
  const [cx, cy, cz] = [object.rotation.x, object.rotation.y, object.rotation.z].map((a) =>
    Math.cos(radians(a)),
  );
  const zx = cz * point.x - sz * point.y,
    zy = sz * point.x + cz * point.y;
  const yx = cy * zx + sy * point.z,
    yz = -sy * zx + cy * point.z;
  return new THREE.Vector3(
    yx + object.position.x,
    -(cx * zy - sx * yz + object.position.y),
    sx * zy + cx * yz + object.position.z,
  );
}
function localRay(object: ModelCadObject, x: number, y: number, direction = -1) {
  const start = scenePoint(object, { x, y, z: direction * -30 });
  const end = scenePoint(object, { x, y, z: direction * 30 });
  return new THREE.Raycaster(start, end.sub(start).normalize());
}

test('box and cylinder meshes retain solid caps and native-axis bounds', () => {
  for (const kind of ['box', 'cylinder'] as const) {
    const object = body(kind),
      mesh = modelCadMesh(object);
    mesh.updateMatrixWorld(true);
    try {
      for (const direction of [-1, 1]) {
        assert.ok(
          localRay(object, 0, 0, direction).intersectObject(mesh).length >= 1,
          `${kind} material outside the cut must remain solid`,
        );
      }
    } finally {
      disposeModelGroup(mesh);
    }
  }
});

test('compound XYZ poses match independently transformed native geometry', () => {
  const object = body();
  object.position = { x: 10, y: 20, z: 30 };
  object.size = { x: 12, y: 8, z: 6 };
  object.rotation = { x: 17, y: 31, z: 43 };
  const mesh = modelCadMesh(validateModelCadObject(object));
  mesh.updateMatrixWorld(true);
  try {
    const corners: THREE.Vector3[] = [];
    for (const x of [-6, 6])
      for (const y of [-4, 4])
        for (const z of [-3, 3]) corners.push(scenePoint(object, { x, y, z }));
    const expected = new THREE.Box3().setFromPoints(corners),
      actual = new THREE.Box3().setFromObject(mesh, true);
    assert.ok(actual.min.distanceTo(expected.min) < 1e-6);
    assert.ok(actual.max.distanceTo(expected.max) < 1e-6);
    assert.ok(actual.max.y < 0, 'The complete native world pose must be reflected across scene Y');
    assert.equal(
      localRay(object, 2, 1).intersectObject(mesh).length >= 1,
      true,
      'The primitive surface rotates and translates with its body',
    );
    assert.ok(localRay(object, -2, -1).intersectObject(mesh).length >= 1);
  } finally {
    disposeModelGroup(mesh);
  }
});

test('preview opacity belongs to independent presentation materials and never changes CAD parameters', () => {
  for (const opacity of [0.2, 0.8, 1]) {
    const object = body();
    object.opacity = opacity;
    object.material = 'pmma';
    const before = JSON.stringify(object);
    Object.freeze(object.position);
    Object.freeze(object.rotation);
    Object.freeze(object.size);
    Object.freeze(object);
    const original = modelCadMesh(object),
      preview = modelCadMesh(object, true);
    try {
      assert.notEqual(original.material, preview.material);
      assert.equal(original.material.opacity, opacity);
      assert.equal(preview.material.opacity, Math.min(opacity, 0.45));
      assert.equal(preview.material.transparent, true);
      assert.equal(preview.material.depthWrite, false);
      assert.equal(original.material.depthWrite, opacity === 1);
      assert.equal(original.material.side, THREE.FrontSide);
      assert.equal(preview.material.side, THREE.FrontSide);
      assert.equal(original.userData.modelCadId, object.id);
      assert.equal(preview.userData.modelCadPreview, true);
      assert.equal(JSON.stringify(object), before);
    } finally {
      disposeModelGroup(original);
      disposeModelGroup(preview);
    }
  }
});

test('CAD selection uses its own identity and material copies while preserving hue, opacity and other bodies', () => {
  const object = body();
  object.opacity = 0.3;
  const mesh = modelCadMesh(object),
    other = modelCadMesh({ ...object, id: uid() }),
    group = new THREE.Group();
  group.add(mesh, other);
  const original = mesh.material,
    otherMaterial = other.material,
    originalColor = original.color.clone(),
    otherColor = otherMaterial.color.clone(),
    selection = createModelSelection(group, 'modelCadId');
  try {
    selection.update(new Set([object.id]), true);
    assert.notEqual(mesh.material, original);
    assert.equal(other.material, otherMaterial);
    assert.deepEqual(other.material.color, otherColor);
    assert.deepEqual(original.color, originalColor);
    assert.equal(mesh.material.opacity, 0.3);
    assert.equal(mesh.material.depthWrite, false);
    assert.equal(mesh.material.side, THREE.FrontSide);
    assert.equal(mesh.material.metalness, original.metalness);
    assert.ok(
      mesh.material.color.r > originalColor.r,
      'Dark-scene selection brightens the source paint',
    );
    assert.ok(
      mesh.material.color.b > mesh.material.color.g &&
        mesh.material.color.g > mesh.material.color.r,
      'Selection retains the source blue-gray hue',
    );
    selection.update(new Set([object.id]), false);
    assert.ok(
      mesh.material.color.r < originalColor.r,
      'Light-scene selection darkens the same source paint',
    );
    assert.equal(mesh.material.opacity, 0.3);
    selection.withoutSelection(() => assert.equal(mesh.material, original));
    let disposed = 0;
    mesh.material.addEventListener('dispose', () => disposed++);
    selection.dispose();
    assert.equal(mesh.material, original);
    assert.equal(disposed, 1);
    assert.equal(other.material, otherMaterial);
  } finally {
    selection.dispose();
    disposeModelGroup(group);
  }
});
