import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { studioEnvironmentPixels } from '../../components/assembly/render/model-render-environment';
import { createModelRenderScene } from '../../components/assembly/render/model-render-scene';

function texture(width: number, height: number, data: number[] | Float32Array) {
  const source = new THREE.DataTexture(
    Float32Array.from(data),
    width,
    height,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.wrapS = THREE.RepeatWrapping;
  source.wrapT = THREE.ClampToEdgeWrapping;
  source.minFilter = source.magFilter = THREE.LinearFilter;
  source.needsUpdate = true;
  return source;
}
function state(source: THREE.DataTexture) {
  assert.ok(source.image.data);
  return {
    data: Array.from(source.image.data),
    image: source.image,
    source: source.source,
    sourceVersion: source.source.version,
    version: source.version,
    matrix: source.matrix.toArray(),
    flipY: source.flipY,
    type: source.type,
    colorSpace: source.colorSpace,
  };
}

test('owned studio environment packs independent linear half-float pixels without changing its source', () => {
  const generated = createModelRenderScene(new THREE.Group());
  generated.sync(new THREE.Box3(), false);
  assert.ok(generated.prepareImages());
  const fixtures = [
    texture(3, 2, [0, 0, 0, 1, 0.1, 0.3, 0.8, 1, 9, 4, 2, 1, 1, 0, 0, 1, 0, 3, 0, 1, 0, 0, 0, 1]),
    texture(2, 3, new Array(24).fill(0)),
    texture(2, 2, [65504, 0.00001, 0, 1, 0, 200, 0, 1, 0.001, 0, 60000, 0.5, 0, 0, 0, 1]),
    generated.scene.environment as THREE.DataTexture,
  ];
  for (const source of fixtures) {
    const before = state(source);
    const pixels = studioEnvironmentPixels(source);
    assert.deepEqual(
      pixels,
      Uint16Array.from(before.data, (value) => THREE.DataUtils.toHalfFloat(value)),
    );
    const copy = studioEnvironmentPixels(source);
    pixels.fill(17);
    assert.notDeepEqual(pixels, copy);
    assert.deepEqual(state(source), before);
    if (source !== generated.scene.environment) source.dispose();
  }
  generated.dispose();
});

test('unsupported or unbounded environment inputs fail before changing source data', () => {
  const cases: ((source: THREE.DataTexture) => void)[] = [
    (source) => (source.type = THREE.HalfFloatType),
    (source) => (source.format = THREE.RedFormat),
    (source) => (source.colorSpace = THREE.SRGBColorSpace),
    (source) => (source.mapping = THREE.UVMapping),
    (source) => (source.flipY = true),
    (source) => (source.image.width = 513),
    (source) => (source.image.height = 257),
    (source) => (source.image.width = 0),
    (source) => (source.image.width = 1.5),
    (source) => (source.image.data = new Uint8Array(4)),
    (source) => (source.image.data = new Float32Array(3)),
    (source) => ((source.image.data as Float32Array)[0] = NaN),
    (source) => ((source.image.data as Float32Array)[1] = Infinity),
    (source) => ((source.image.data as Float32Array)[2] = -0.1),
    (source) => ((source.image.data as Float32Array)[0] = 65505),
    (source) => ((source.image.data as Float32Array)[3] = 1.01),
  ];
  for (const change of cases) {
    const source = texture(1, 1, [0.2, 0.3, 0.4, 1]);
    change(source);
    const before = state(source);
    assert.throws(() => studioEnvironmentPixels(source), /Model environment/);
    assert.deepEqual(state(source), before);
    source.dispose();
  }
});
