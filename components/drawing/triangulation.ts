import { Earcut } from 'three/src/extras/Earcut.js';
import { layoutKernel } from '../../lib/kernel/runtime';

// Shared by the 2D copper display and the planar faces of the Assembly board.
// Keep each caller's coordinates, winding and hole starts intact.
export function displayTriangleIndices(xy: number[], offsets: number[]) {
  return layoutKernel?.triangulate(xy, offsets) ?? Earcut.triangulate(xy, offsets);
}
