import type { PCB } from '@/lib/pcb';
import { analyzePCBConnectivity } from '@/lib/pcb-connectivity';
import { borrowFilledCopperPolygons, worldZones, type Polygon } from '@/lib/pcb-polygons';
import {
  copperGeometryKey,
  exceedsCopperDisplayLimit,
  type CalculatedDisplay,
} from '../pcbPresentationAnalysis';
import { triangulateDrawing } from './batch';

/** Initial display reads the accepted board. A fill transaction computes
 * the same derivatives after solving. Neither calculation edits the input. */
export function calculateDisplay(board: PCB): CalculatedDisplay {
  const display: CalculatedDisplay = {};
  try {
    display.connectivity = analyzePCBConnectivity(board);
  } catch {
    // Let the view report or retry the exact calculation.
  }
  try {
    if (!exceedsCopperDisplayLimit(worldZones(board))) {
      display.copper = borrowFilledCopperPolygons(board);
      display.triangles = new Map(
        [...display.copper].map(([id, polygons]) => [
          id,
          polygons.map(({ outer, holes }) => triangulateDrawing(outer, holes)),
        ]),
      );
    }
  } catch {
    // A missing derivative does not invalidate an accepted contour.
  }
  return display;
}

export function displayTransfers(display?: CalculatedDisplay) {
  const buffers: ArrayBuffer[] = [];
  for (const triangles of display?.triangles?.values() ?? []) {
    for (const triangle of triangles) buffers.push(triangle.buffer);
  }
  return buffers;
}

/** Revisit recent tessellations on Undo without retaining an undo board or
 * its polygons. Only the private frozen copies below have an identity key. */
export function createCopperTriangles(byteLimit = 8 * 1024 * 1024) {
  const recent = new Map<object, { data: Float64Array[]; bytes: number }>();
  let retained = 0;
  return (polygons: Polygon[]) => {
    const key = copperGeometryKey(polygons);
    const cached = key && recent.get(key);
    if (key && cached) {
      recent.delete(key);
      recent.set(key, cached);
      return cached.data;
    }
    const data =
      key?.transfer ?? polygons.map(({ outer, holes }) => triangulateDrawing(outer, holes));
    if (!key) return data;
    delete key.transfer;
    const bytes = data.reduce((sum, triangle) => sum + triangle.byteLength, 0);
    if (bytes > 0 && bytes <= byteLimit) {
      while (recent.size && (retained + bytes > byteLimit || recent.size >= 256)) {
        const oldest = recent.keys().next().value!;
        retained -= recent.get(oldest)!.bytes;
        recent.delete(oldest);
      }
      recent.set(key, { data, bytes });
      retained += bytes;
    }
    return data;
  };
}
