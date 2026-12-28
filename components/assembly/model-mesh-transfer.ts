import type { MeshData } from './model-mesh';

export type MeshReply = { meshes: MeshData[] } | { error: string };

// The response contains the same doubles as the host preview. Only the
// Three.js adapter rounds them to GPU precision. Keep material ranges intact.
export function decodeModelBuffers(text: string) {
  const { meshes }: { meshes: MeshData[] } = JSON.parse(text);
  const transfer: ArrayBuffer[] = [];
  for (const { attributes, index } of meshes) {
    for (const attribute of [attributes.position, attributes.normal]) {
      if (!attribute) continue;
      const values = new Float64Array(attribute.array);
      attribute.array = values;
      transfer.push(values.buffer);
    }
    // Match Three's reserved primitive restart index.
    const values = index.array.some((value) => value >= 65535)
      ? new Uint32Array(index.array)
      : new Uint16Array(index.array);
    index.array = values;
    transfer.push(values.buffer);
  }
  return { meshes, transfer };
}
