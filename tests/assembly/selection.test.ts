import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createModelSelection } from '../../components/assembly/model-selection';
import {
  defaultModelTransparency,
  isModelTransparency,
} from '../../components/assembly/model-transparency';

test('Assembly transparency validates all three independent integer percentages', () => {
  const saved = { highlighted: 0, other: 100, copper: 35 };
  assert.ok(isModelTransparency(defaultModelTransparency));
  assert.ok(isModelTransparency(saved));
  for (const copper of [-1, 101, 2.5, '40', undefined, Infinity])
    assert.ok(!isModelTransparency({ ...saved, copper }));
  assert.ok(!isModelTransparency({ ...saved, extra: 0 }));
  assert.ok(!isModelTransparency({ highlighted: 55, other: 90 }));
});

function fixture() {
  const root = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: '#387a42',
    opacity: 0.6,
    transparent: true,
  });
  const geometry = new THREE.BoxGeometry();
  const meshes = ['a', 'b'].map((id) => {
    const instance = new THREE.Group();
    instance.userData.footprintId = id;
    const mesh = new THREE.Mesh(geometry, material);
    instance.add(mesh);
    root.add(instance);
    return mesh;
  });
  return { root, material, geometry, meshes, selection: createModelSelection(root) };
}

test('Assembly tag paint follows visibility, coexists with selection and stays out of capture', () => {
  const { root, material, geometry, meshes, selection } = fixture();
  const tags = new Map([['a', '#ff0000']]);
  selection.update(new Set(), false, tags);
  const tint = meshes[0].material.color.clone();
  assert.ok(tint.r > tint.g);
  assert.equal(meshes[0].material.opacity, material.opacity * 0.72);
  assert.equal(meshes[0].material.depthWrite, false);
  const faded = meshes[1].material;
  assert.notEqual(faded, material);
  assert.ok(faded.color.g > material.color.g * 0.5 && faded.color.g < material.color.g);
  assert.equal(faded.opacity, material.opacity * 0.4);
  assert.equal(faded.transparent, true);
  assert.equal(faded.depthWrite, false);
  selection.withoutSelection(() => {
    assert.equal(meshes[0].material, material);
    assert.equal(meshes[1].material, material);
  });
  assert.equal(meshes[1].material, faded);
  const before = faded.color.clone();
  selection.update(new Set(['a']), false, tags);
  assert.ok(meshes[0].material.color.r < tint.r);
  assert.equal(meshes[0].material.opacity, material.opacity * 0.72);
  assert.deepEqual(faded.color, before);
  selection.update(new Set(), false, tags);
  assert.deepEqual(meshes[0].material.color, tint);
  root.visible = false;
  selection.update(new Set(), false, tags);
  assert.equal(meshes[0].material, material);
  assert.equal(meshes[1].material, material);
  root.visible = true;
  selection.update(new Set(), false, tags);
  assert.deepEqual(meshes[0].material.color, tint);
  selection.update(new Set(), false);
  assert.equal(meshes[0].material, material);
  assert.equal(meshes[1].material, material);
  selection.dispose();
  material.dispose();
  geometry.dispose();
});

test('Net focus keeps original materials and fades the board independently of tags', () => {
  const { material, geometry, meshes, selection } = fixture();
  const copper = new THREE.Group();
  const layer = new THREE.Mesh(geometry, material);
  copper.add(layer);
  const tags = new Map([['a', '#ff0000']]);
  selection.update(new Set(), false, tags);
  const tinted = meshes[0].material.color.clone();
  const net = new Set(['a']);
  selection.update(new Set(), false, net);
  selection.setContextOpacity([copper], 0.2);
  assert.deepEqual(meshes[0].material.color, material.color);
  assert.ok(meshes[1].material.color.g < material.color.g);
  assert.equal(meshes[0].material.opacity, material.opacity * 0.72);
  assert.equal(meshes[1].material.opacity, material.opacity * 0.4);
  const background = layer.material;
  assert.equal(background.opacity, material.opacity * 0.2);
  assert.equal(background.depthWrite, material.depthWrite);
  selection.withoutSelection(() => {
    assert.equal(layer.material, material);
    assert.equal(meshes[0].material, material);
  });
  selection.setContextOpacity([copper], 0.2);
  assert.equal(layer.material, background);
  assert.equal(background.opacity, material.opacity * 0.2);
  selection.setContextOpacity([copper], 1);
  selection.update(new Set(), false, tags);
  assert.equal(layer.material, material);
  assert.deepEqual(meshes[0].material.color, tinted);
  selection.dispose();
  material.dispose();
  geometry.dispose();
});

test('Assembly transparency changes reuse tinted and shared materials without compounding alpha', () => {
  const { material, geometry, meshes, selection } = fixture();
  const tags = new Map([['a', '#ff8020']]);
  const adjust = (highlighted: number, other: number, ids: string[] = []) =>
    selection.update(new Set(ids), false, tags, undefined, { highlighted, other, copper: 40 });
  adjust(50, 25);
  const [tint, background] = meshes.map((mesh) => mesh.material);
  assert.equal(tint.opacity, 0.3);
  assert.equal(background.opacity, material.opacity * 0.75);
  adjust(100, 0);
  assert.equal(meshes[0].material, tint);
  assert.equal(meshes[1].material, background);
  assert.equal(tint.opacity, 0);
  assert.equal(tint.depthWrite, false);
  assert.equal(background.opacity, material.opacity);
  assert.deepEqual(background.color, material.color);
  assert.equal(background.transparent, material.transparent);
  assert.equal(background.depthWrite, material.depthWrite);
  adjust(0, 100, ['b']);
  assert.equal(tint.opacity, material.opacity);
  assert.equal(meshes[1].material.opacity, 0);
  adjust(50, 25);
  assert.equal(meshes[1].material, background);
  assert.equal(tint.opacity, 0.3);
  assert.equal(background.opacity, material.opacity * 0.75);
  selection.withoutSelection(() => {
    for (const mesh of meshes) assert.equal(mesh.material, material);
  });
  selection.dispose();
  material.dispose();
  geometry.dispose();
});

test('Assembly shares only background materials, restores selection and releases each variant once', () => {
  const { root, geometry, material, meshes, selection } = fixture();
  const tags = new Map([['other', '#ff8020']]);
  selection.update(new Set(), true, tags);
  const background = meshes[0].material;
  assert.equal(meshes[1].material, background);
  assert.notEqual(background, material);
  let disposed = 0;
  background.addEventListener('dispose', () => disposed++);
  selection.update(new Set(['a']), true, tags);
  assert.notEqual(meshes[0].material, background);
  assert.ok(meshes[1].material.color.g < material.color.g);
  selection.update(new Set(), true);
  assert.equal(meshes[0].material, material);
  assert.equal(meshes[1].material, material);
  selection.update(new Set(), true, new Map([['b', '#ff8020']]));
  assert.equal(meshes[0].material, background);
  assert.notEqual(meshes[1].material, background);
  assert.equal(disposed, 0);
  selection.dispose();
  assert.equal(disposed, 1);
  assert.equal(meshes[0].material, material);
  assert.equal(meshes[1].material, material);
  root.clear();
  material.dispose();
  geometry.dispose();
});

test('Assembly makes late instances translucent and restores depth as tag membership changes', () => {
  const { root, material, geometry, meshes, selection } = fixture();
  material.transparent = false;
  material.opacity = 1;
  const tags = new Map([['a', '#ff0000']]);
  const ids = new Set<string>();
  const estimate = root.children[1];
  selection.update(ids, true, tags);
  const subdued = meshes[1].material.color.clone();
  estimate.visible = false;
  const detail = new THREE.Group();
  detail.userData.footprintId = 'b';
  const instance = new THREE.Mesh(geometry, material);
  detail.add(instance);
  root.add(detail);
  selection.update(ids, true, tags, [estimate, detail]);
  assert.equal(meshes[1].material, material);
  assert.deepEqual(instance.material.color, subdued);
  assert.equal(instance.material.opacity, 0.4);
  assert.equal(instance.material.depthWrite, false);
  assert.equal(instance.material.transparent, true);
  tags.set('b', '#00ff00');
  selection.update(ids, true, tags);
  assert.ok(instance.material.color.g > material.color.g);
  assert.equal(instance.material.opacity, 0.72);
  assert.equal(instance.material.transparent, true);
  assert.equal(instance.material.depthWrite, false);
  tags.delete('a');
  selection.update(ids, true, tags);
  assert.deepEqual(meshes[0].material.color, subdued);
  tags.clear();
  selection.update(new Set(['b']), true, tags);
  assert.equal(instance.material.opacity, 1);
  assert.equal(instance.material.transparent, false);
  assert.equal(instance.material.depthWrite, true);
  selection.update(ids, true, tags);
  assert.equal(meshes[0].material, material);
  assert.equal(instance.material, material);
  selection.dispose();
  material.dispose();
  geometry.dispose();
});

test('selected 3D instances keep their own paint without changing shared templates, geometry or opacity', () => {
  const { root, material, geometry, meshes, selection } = fixture();
  const before = material.color.clone();
  selection.update(new Set(['a']), true);
  assert.notEqual(meshes[0].material, material);
  assert.equal(meshes[1].material, material);
  assert.deepEqual(material.color, before);
  assert.equal(meshes[0].geometry, geometry);
  assert.equal(meshes[0].material.opacity, material.opacity);
  assert.equal(meshes[0].material.transparent, material.transparent);
  const dark = meshes[0].material.color.clone();
  selection.update(new Set(['a']), true);
  assert.deepEqual(
    meshes[0].material.color,
    dark,
    'Repeated redraw does not accumulate brightness.',
  );
  selection.update(new Set(['a']), false);
  assert.ok(meshes[0].material.color.g < before.g);
  assert.ok(dark.g > before.g);
  assert.ok(
    meshes[0].material.color.g > meshes[0].material.color.r,
    'The source green hue remains.',
  );
  let disposed = 0;
  meshes[0].material.addEventListener('dispose', () => disposed++);
  root.children[0].visible = false;
  selection.update(new Set(['a']), false);
  assert.equal(meshes[0].material, material);
  assert.equal(disposed, 1);
  selection.dispose();
  material.dispose();
  geometry.dispose();
});

test('per-face materials restore exactly for image export, including a failed capture, then dispose their copies', () => {
  const { root, material, geometry, meshes, selection } = fixture();
  const second = new THREE.MeshStandardMaterial({ color: '#ad5538', metalness: 0.7 });
  const original = [material, second];
  (meshes[0] as THREE.Mesh).material = original;
  selection.update(new Set(['a']), true);
  const painted = (meshes[0] as THREE.Mesh).material as THREE.MeshStandardMaterial[];
  assert.equal(painted.length, 2);
  assert.equal(painted[1].metalness, second.metalness);
  assert.ok(painted[1].color.r > painted[1].color.g);
  assert.equal(
    selection.withoutSelection(() => {
      assert.equal((meshes[0] as THREE.Mesh).material, original);
      return 'image';
    }),
    'image',
  );
  assert.equal((meshes[0] as THREE.Mesh).material, painted);
  assert.throws(
    () =>
      selection.withoutSelection(() => {
        throw new Error('capture');
      }),
    /capture/,
  );
  assert.equal((meshes[0] as THREE.Mesh).material, painted);
  let disposed = 0;
  for (const copy of painted) copy.addEventListener('dispose', () => disposed++);
  selection.dispose();
  assert.equal((meshes[0] as THREE.Mesh).material, original);
  assert.equal(meshes[1].material, material);
  assert.equal(disposed, 2);
  assert.equal(root.children.length, 2);
  material.dispose();
  second.dispose();
  geometry.dispose();
});
