import * as THREE from 'three';

/** Prepare only the owned procedural studio map, without modifying its texture source. */
export function studioEnvironmentPixels(source: THREE.DataTexture) {
  const { width, height, data } = source.image;
  if (
    !source.isDataTexture ||
    source.type !== THREE.FloatType ||
    source.format !== THREE.RGBAFormat ||
    source.colorSpace !== THREE.LinearSRGBColorSpace ||
    source.mapping !== THREE.EquirectangularReflectionMapping ||
    source.flipY ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 512 ||
    height > 256 ||
    !(data instanceof Float32Array) ||
    data.length !== width * height * 4
  )
    throw new Error('The Model environment must be a bounded linear RGBA float studio texture.');

  const pixels = new Uint16Array(data.length);
  for (let index = 0; index < data.length; index++) {
    const value = data[index];
    if (!Number.isFinite(value) || value < 0 || value > (index % 4 === 3 ? 1 : 65504))
      throw new Error('The Model environment contains unsupported radiance or opacity.');
    pixels[index] = THREE.DataUtils.toHalfFloat(value);
  }

  return pixels;
}
