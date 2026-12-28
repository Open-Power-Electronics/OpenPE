import * as THREE from 'three';
import { bakeModelCopperRelief } from '../model-copper-relief';
import { packAttribute, unpackAttribute } from './model-render-attributes';

/** Floating-point generated softboxes provide actual broad metal reflections without downloads. */
function studioSoftboxes() {
  const width = 512,
    height = 256;
  const pixels = new Float32Array(width * height * 4);
  const panels = [
    {
      direction: new THREE.Vector3(-1.3, -0.48, 1.4).normalize(),
      width: 0.31,
      height: 0.3,
      radiance: [1.8, 1.72, 1.6],
    },
    {
      direction: new THREE.Vector3(1.05, -0.55, 1.15).normalize(),
      width: 0.32,
      height: 0.5,
      radiance: [0.32, 0.4, 0.52],
    },
    {
      direction: new THREE.Vector3(0.3, 1.15, 0.8).normalize(),
      width: 0.17,
      height: 0.52,
      radiance: [1.1, 1.25, 1.5],
    },
  ].map((panel) => ({
    ...panel,
    right: new THREE.Vector3()
      .crossVectors(panel.direction, new THREE.Vector3(0, 0, 1))
      .normalize(),
    up: new THREE.Vector3(),
  }));
  for (const panel of panels) panel.up.crossVectors(panel.right, panel.direction).normalize();
  const direction = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    const phi = (1 - (y + 0.5) / height) * Math.PI;
    for (let x = 0; x < width; x++) {
      const theta = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      direction.set(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      );
      const base = 0.015 + 0.08 * Math.max(0, direction.z);
      let red = base * 0.95,
        green = base,
        blue = base * 1.05;
      for (const panel of panels) {
        const forward = direction.dot(panel.direction);
        if (forward <= 0) continue;
        const horizontal = Math.abs(direction.dot(panel.right) / forward) / panel.width;
        const vertical = Math.abs(direction.dot(panel.up) / forward) / panel.height;
        const edge = Math.max(horizontal, vertical);
        const strength =
          (1 - THREE.MathUtils.smoothstep(edge, 0.85, 1.08)) *
          (0.65 + 0.35 * Math.max(0, 1 - vertical));
        red += panel.radiance[0] * strength;
        green += panel.radiance[1] * strength;
        blue += panel.radiance[2] * strength;
      }
      const offset = (y * width + x) * 4;
      pixels[offset] = red;
      pixels[offset + 1] = green;
      pixels[offset + 2] = blue;
      pixels[offset + 3] = 1;
    }
  }
  return { pixels, width, height };
}

export function studioEnvironment({ pixels, width, height }: ReturnType<typeof studioSoftboxes>) {
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.name = 'OpenPE generated studio softboxes';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

type Surface = THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;

// Only selected copper and mask triangles from the visible scene are needed.
// Leave the source attributes attached and keep draw ranges and UV orientation.
function describeLayer(mesh: Surface) {
  const { geometry, matrixWorld, userData } = mesh;
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  return {
    matrix: matrixWorld.toArray(),
    layer: userData.modelExplosionLayer as string | undefined,
    position: position && packAttribute(position),
    uv: uv && packAttribute(uv),
    index: geometry.index?.array,
    range: { ...geometry.drawRange },
  };
}

function layerSurface(description: ReturnType<typeof describeLayer>) {
  const geometry = new THREE.BufferGeometry();
  if (description.position)
    geometry.setAttribute('position', unpackAttribute(description.position));
  if (description.uv) geometry.setAttribute('uv', unpackAttribute(description.uv));
  if (description.index) geometry.setIndex(new THREE.BufferAttribute(description.index, 1));
  geometry.setDrawRange(description.range.start, description.range.count);
  const surface = new THREE.Mesh(geometry, []);
  surface.matrixWorld.fromArray(description.matrix);
  surface.userData.modelExplosionLayer = description.layer;
  return surface;
}

export function describeRenderImages(sky: boolean, masks: Surface[], copper: Surface[]) {
  return {
    sky,
    masks: masks.map(describeLayer),
    copper: masks.length ? copper.map(describeLayer) : [],
  };
}

export type ModelImagesRequest = ReturnType<typeof describeRenderImages>;
export function bakeRenderImages(input: ModelImagesRequest) {
  const copper = input.copper.map(layerSurface);
  return {
    sky: input.sky ? studioSoftboxes() : undefined,
    maps: input.masks.map((mask) => bakeModelCopperRelief(layerSurface(mask), copper)),
  };
}

export type ModelImagesResult = ReturnType<typeof bakeRenderImages>;
