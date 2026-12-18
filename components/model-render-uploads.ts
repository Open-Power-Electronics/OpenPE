/// <reference types="@webgpu/types" />

import * as THREE from 'three';
import { studioEnvironmentPixels } from './model-render-environment';
import { modelRenderFloorScale } from './model-render-floor';

export const frameWords = 100;

function writeMap(
  record: Float32Array,
  offset: number,
  texture: THREE.Texture | null,
  bank: THREE.Texture[],
  color: boolean,
) {
  if (!texture) {
    record[offset + 3] = -1;
    return;
  }
  const image = texture.image as { width: number; height: number };
  const data = texture instanceof THREE.DataTexture;
  if (
    !image ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width < 1 ||
    image.height < 1 ||
    image.width > 2048 ||
    image.height > 2048 ||
    texture.channel !== 0 ||
    texture.mapping !== THREE.UVMapping ||
    texture.wrapS !== THREE.ClampToEdgeWrapping ||
    texture.wrapT !== THREE.ClampToEdgeWrapping ||
    texture.type !== THREE.UnsignedByteType ||
    texture.format !== THREE.RGBAFormat ||
    texture.colorSpace !== (color ? THREE.SRGBColorSpace : THREE.NoColorSpace) ||
    (data
      ? texture.flipY || !(texture.image.data instanceof Uint8Array)
      : !(texture instanceof THREE.CanvasTexture))
  )
    throw new Error('Unsupported Assembly texture for WebGPU.');
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  const m = texture.matrix.elements;
  let index = bank.indexOf(texture);
  if (index === -1) index = bank.push(texture) - 1;
  record.set(
    [m[0], m[3], m[6], index, m[1], m[4], m[7], image.width * 4096 + image.height],
    offset,
  );
}

/** Reject unsupported paint before submitting the physical scene. */
export function packStudioMaterials(materials: THREE.Material[]) {
  const records = new Float32Array(materials.length * 40);
  const colors: THREE.Texture[] = [],
    normals: THREE.Texture[] = [];
  for (const [index, paint] of materials.entries()) {
    if (
      !(paint instanceof THREE.MeshPhysicalMaterial) ||
      paint.alphaMap ||
      paint.roughnessMap ||
      paint.metalnessMap ||
      paint.bumpMap ||
      paint.emissiveMap ||
      paint.aoMap ||
      paint.clearcoatMap ||
      paint.clearcoatRoughnessMap ||
      paint.transmissionMap ||
      paint.thicknessMap ||
      (paint.clearcoatNormalMap && paint.clearcoatNormalMap !== paint.normalMap) ||
      paint.normalMapType !== THREE.TangentSpaceNormalMap ||
      Number.isFinite(paint.attenuationDistance) ||
      paint.thickness !== 0
    )
      throw new Error('Unsupported Assembly finish for WebGPU.');
    const at = index * 40;
    records.set(
      [
        ...paint.color.toArray(),
        paint.opacity,
        paint.roughness,
        paint.metalness,
        paint.clearcoat,
        paint.clearcoatRoughness,
        paint.transmission,
        paint.ior,
        paint.specularIntensity,
        paint.alphaTest,
        paint.side,
        Number(paint.vertexColors),
        Number(paint.flatShading),
        paint.userData.modelRenderAcrylic ? 2 : Number(paint.name === 'OpenPE Render mask'),
        ...paint.emissive.clone().multiplyScalar(paint.emissiveIntensity).toArray(),
        paint.normalScale.x,
        ...paint.specularColor.toArray(),
        paint.normalScale.y,
      ],
      at,
    );
    writeMap(records, at + 24, paint.map, colors, true);
    writeMap(records, at + 32, paint.normalMap, normals, false);
  }
  if (!records.every(Number.isFinite)) throw new Error('Non-finite Assembly paint.');
  return { records, colors, normals };
}

export function studioFrame(scene: THREE.Scene, floor: THREE.Mesh, lights: THREE.RectAreaLight[]) {
  if (
    !(floor.material instanceof THREE.MeshPhysicalMaterial) ||
    !(scene.background instanceof THREE.Color) ||
    lights.length !== 3 ||
    !scene.environmentRotation.equals(new THREE.Euler()) ||
    scene.environmentIntensity < 0
  )
    throw new Error('Unsupported Assembly lighting.');
  const packet = new Float32Array(frameWords);
  packet.set(
    [
      ...scene.background.clone().multiplyScalar(scene.backgroundIntensity).toArray(),
      scene.environmentIntensity,
      ...floor.position.toArray(),
      modelRenderFloorScale / floor.scale.x,
      ...floor.material.color.toArray(),
      0,
    ],
    40,
  );
  for (const [index, light] of lights.entries()) {
    const u = new THREE.Vector3()
      .setFromMatrixColumn(light.matrixWorld, 0)
      .multiplyScalar(light.width);
    const v = new THREE.Vector3()
      .setFromMatrixColumn(light.matrixWorld, 1)
      .multiplyScalar(light.height);
    packet.set(
      [
        ...light.position.toArray(),
        0,
        ...u.toArray(),
        0,
        ...v.toArray(),
        0,
        ...light.color.clone().multiplyScalar(light.intensity).toArray(),
        u.length() * v.length(),
      ],
      52 + index * 16,
    );
  }
  if (!packet.every(Number.isFinite)) throw new Error('Non-finite Assembly lighting.');
  return packet;
}

export function poseStudioFrame(
  packet: Float32Array,
  camera: THREE.Camera,
  width: number,
  height: number,
  sample: number,
  row: number,
  batch: number,
  rows: number,
) {
  camera.matrixWorld.toArray(packet, 0);
  camera.projectionMatrixInverse.toArray(packet, 16);
  new Uint32Array(packet.buffer, packet.byteOffset, frameWords).set(
    [
      width,
      height,
      sample,
      row,
      batch,
      rows,
      Number(camera instanceof THREE.OrthographicCamera),
      0,
    ],
    32,
  );
}

export function uploadEnvironment(device: GPUDevice, scene: THREE.Scene) {
  if (!(scene.environment instanceof THREE.DataTexture))
    throw new Error('Missing Assembly lighting.');
  const pixels = studioEnvironmentPixels(scene.environment);
  const { width, height } = scene.environment.image;
  const target = device.createTexture({
    label: 'Assembly softboxes',
    size: [width, height],
    format: 'rgba16float',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  device.queue.writeTexture({ texture: target }, pixels, { bytesPerRow: width * 8 }, [
    width,
    height,
  ]);
  return target;
}

export function uploadStudioMaps(device: GPUDevice, bank: THREE.Texture[], color: boolean) {
  let width = 1,
    height = 1;
  for (const entry of bank) {
    const image = entry.image as { width: number; height: number };
    width = Math.max(width, image.width);
    height = Math.max(height, image.height);
  }
  if (
    width * height * bank.length > 16 * 1024 * 1024 ||
    bank.length > device.limits.maxTextureArrayLayers
  )
    throw new Error('Assembly texture array exceeds the WebGPU budget.');
  const target = device.createTexture({
    label: color ? 'Assembly paint' : 'Assembly normal maps',
    size: [width, height, Math.max(1, bank.length)],
    format: color ? 'rgba8unorm-srgb' : 'rgba8unorm',
    usage:
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
  try {
    for (const [index, entry] of bank.entries()) {
      const dst = { texture: target, origin: { x: 0, y: 0, z: index } };
      if (entry instanceof THREE.DataTexture) {
        const { data, width, height } = entry.image;
        if (!(data instanceof Uint8Array) || !(data.buffer instanceof ArrayBuffer))
          throw new Error('Invalid Assembly texture.');
        device.queue.writeTexture(
          dst,
          new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          { bytesPerRow: width * 4 },
          [width, height, 1],
        );
      } else {
        const source = entry.image as HTMLCanvasElement;
        device.queue.copyExternalImageToTexture({ source, flipY: entry.flipY }, dst, [
          source.width,
          source.height,
        ]);
      }
    }
    return target;
  } catch (error) {
    target.destroy();
    throw error;
  }
}
