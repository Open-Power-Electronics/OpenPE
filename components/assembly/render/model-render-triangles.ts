import { packStudioGeometry, type ModelGeometryInput } from './model-render-geometry';
import { studioTree } from './model-render-tree';

export type StudioTriangles = {
  nodes: Float32Array<ArrayBuffer>;
  triangles: Float32Array<ArrayBuffer>;
  vertices: Float32Array<ArrayBuffer>;
};
export function packStudioTriangles(instances: ModelGeometryInput): StudioTriangles {
  const { positions, index, vertices } = packStudioGeometry(instances);
  const { nodes, order } = studioTree(positions, index);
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
