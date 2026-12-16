import * as THREE from 'three';

// Snapshot the storage layout without flattening normalized or interleaved attributes.
type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
export type PackedAttribute = {
  array: THREE.TypedArray;
  size: number;
  normalized: boolean;
  half: boolean;
  stride?: number;
  offset?: number;
};

export function packAttribute(attribute: Attribute): PackedAttribute {
  return {
    array: attribute.array,
    size: attribute.itemSize,
    normalized: attribute.normalized,
    half: attribute instanceof THREE.Float16BufferAttribute,
    ...(attribute instanceof THREE.InterleavedBufferAttribute
      ? { stride: attribute.data.stride, offset: attribute.offset }
      : {}),
  };
}

export function unpackAttribute({
  array,
  size,
  normalized,
  half,
  stride,
  offset,
}: PackedAttribute) {
  if (stride !== undefined)
    return new THREE.InterleavedBufferAttribute(
      new THREE.InterleavedBuffer(array, stride),
      size,
      offset!,
      normalized,
    );
  return half
    ? new THREE.Float16BufferAttribute(array, size, normalized)
    : new THREE.BufferAttribute(array, size, normalized);
}
