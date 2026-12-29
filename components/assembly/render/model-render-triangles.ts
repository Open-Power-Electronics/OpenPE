import { packStudioGeometry, type ModelGeometryInput } from './model-render-geometry';
import { studioTree } from './model-render-tree';

export type StudioTriangles = {
  nodes: Float32Array<ArrayBuffer>;
  triangles: Float32Array<ArrayBuffer>;
  vertices: Float32Array<ArrayBuffer>;
};

// Add a second, right-first walk to the worker's private preorder. Both
// walks share the bounds and triangle order. No stack or new GPU buffer.
export function threadStudioNodes(nodes: Float32Array) {
  const words = new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const total = words.length / 8;
  // A full binary tree has odd size. The 128 MiB binding holds at most
  // 2^22 - 1 nodes, so even the end sentinel fits in two 11-bit halves.
  if (total > 0x3fffff) throw new Error('Assembly tree exceeds the traversal link range.');
  function visit(i: number, back: number): number {
    const at = i * 8;
    const skip = words[at + 3];
    const count = words[at + 7];
    let a: number, b: number;
    if (count) {
      // Leaf: a < b. Store a 22-bit triangle offset and the 16-bit count.
      a = skip & 0xfffff;
      b = 0x100000 | ((skip >>> 20) << 16) | count;
    } else {
      // Reverse traversal finishes the right subtree at the left child,
      // then inherits the parent's escape. Each subtree has odd size, so
      // the two distances fit in 21 bits and a > b, even for two leaves.
      const left = i + 1;
      const right = visit(left, back);
      visit(right, left);
      a = (skip - i - 1) >>> 1;
      b = (right - i - 2) >>> 1;
    }
    words[at + 3] = (a << 11) | (back & 0x7ff);
    words[at + 7] = (b << 11) | (back >>> 11);
    return count ? i + 1 : skip;
  }
  visit(0, total);
}

export function packStudioTriangles(instances: ModelGeometryInput): StudioTriangles {
  const { positions, index, vertices } = packStudioGeometry(instances);
  const { nodes, order } = studioTree(positions, index);
  threadStudioNodes(nodes);
  const triangles = new Float32Array(order.length * 12);
  const corners = new Uint32Array(triangles.buffer);
  for (let i = 0; i < order.length; i++) {
    const start = order[i] * 3,
      at = i * 12;
    const a = index[start],
      b = index[start + 1],
      c = index[start + 2];
    const x = positions[a * 3],
      y = positions[a * 3 + 1],
      z = positions[a * 3 + 2];
    triangles[at] = x;
    triangles[at + 1] = y;
    triangles[at + 2] = z;
    corners[at + 3] = a;
    triangles[at + 4] = positions[b * 3] - x;
    triangles[at + 5] = positions[b * 3 + 1] - y;
    triangles[at + 6] = positions[b * 3 + 2] - z;
    corners[at + 7] = b;
    triangles[at + 8] = positions[c * 3] - x;
    triangles[at + 9] = positions[c * 3 + 1] - y;
    triangles[at + 10] = positions[c * 3 + 2] - z;
    corners[at + 11] = c;
  }
  return { nodes, triangles, vertices };
}
