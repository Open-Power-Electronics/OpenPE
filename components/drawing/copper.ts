import type { BoardZone, PCB } from '@/lib/pcb/board';
import { analyzePCBConnectivity } from '@/lib/pcb/connectivity';
import {
  borrowFilledCopperPolygons,
  filledZonePolygons,
  worldZones,
  type Polygon,
} from '@/lib/pcb/polygons';
import {
  copperGeometryKey,
  exceedsCopperDisplayLimit,
  type CalculatedDisplay,
} from '../layout/pcb-presentation-analysis';
import { triangulateDrawing } from './batch';

/** Initial display reads the accepted board. A fill transaction computes
 * the same derivatives after solving. Neither calculation edits the input. */
export function calculateDisplay(input: PCB | BoardZone[]): CalculatedDisplay {
  const display: CalculatedDisplay = {};
  try {
    if (!Array.isArray(input)) display.connectivity = analyzePCBConnectivity(input);
  } catch {
    // Let the view report or retry the exact calculation.
  }
  try {
    if (!exceedsCopperDisplayLimit(Array.isArray(input) ? input : worldZones(input))) {
      display.copper = Array.isArray(input)
        ? filledZonePolygons(input)
        : borrowFilledCopperPolygons(input);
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
