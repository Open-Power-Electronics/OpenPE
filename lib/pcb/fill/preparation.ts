import type { BoardZone, CopperLayer, PCB } from '../board';
import { type PCBFillPlan, solveCopperFill } from './solve';
import { readOwnedContour } from '../../project/immutable';
import { MAX_SAVED_PCB_FILL_VERTICES } from '../../project/size-limits';

/** Internal calculation port. No project, revisions, UI masks, preview paths
 * or file data cross this boundary. Each contour begins with its vertex count
 * (negative for an island), followed by full-precision local x,y pairs. */
export type PCBFillContours = { id: string; data: Float64Array<ArrayBuffer> }[];
export type PCBFillSolver = (plan: PCBFillPlan, signal: AbortSignal) => Promise<PCBFillContours>;
type Contours = NonNullable<BoardZone['filledPolygons']>;
const invalid = () => new Error('Calculated copper contours do not match the pending edit.');

/** Both saved-display input and calculated-fill output use fresh buffers.
 * The sign preserves island membership, including footprint-local rings. */
export function encodeZoneContours(polygons: Contours) {
  const length = polygons.reduce((n, p) => n + 1 + p.points.length * 2, 0);
  const data = new Float64Array(length);
  let at = 0;
  for (const { points, island } of polygons) {
    data[at++] = island ? -points.length : points.length;
    for (const point of points) {
      data[at++] = point.x;
      data[at++] = point.y;
    }
  }
  return data;
}

export function decodeZoneContours(data: Float64Array, budget: { vertices: number }): Contours {
  if (!(data instanceof Float64Array)) throw invalid();
  const polygons: Contours = [];
  for (let at = 0; at < data.length;) {
    const header = data[at++];
    const count = Math.abs(header);
    budget.vertices += count;
    if (!Number.isSafeInteger(header) || budget.vertices > MAX_SAVED_PCB_FILL_VERTICES)
      throw invalid();
    const points = readOwnedContour(data, at, count);
    if (!points) throw invalid();
    at += 2 * count;
    polygons.push(header < 0 ? { points, island: true } : { points });
  }
  return polygons;
}

function writable(plan: PCBFillPlan, zone: BoardZone) {
  return (
    zone.layer.endsWith('.Cu') &&
    !zone.teardrop &&
    !zone.keepout &&
    zone.fillEnabled !== false &&
    (!plan.targets || plan.targets.has(zone.id)) &&
    (!plan.affectedLayers || plan.affectedLayers.has(zone.layer as CopperLayer))
  );
}

export function calculatePCBFillContours(plan: PCBFillPlan): PCBFillContours {
  return packPCBFillContours(plan, solveCopperFill(plan));
}

export function packPCBFillContours(plan: PCBFillPlan, board: PCB): PCBFillContours {
  const output: PCBFillContours = [];
  function record(zone: BoardZone) {
    if (!writable(plan, zone)) return;
    if (!zone.filledPolygons) throw new Error('Missing calculated copper contours.');
    output.push({ id: zone.id, data: encodeZoneContours(zone.filledPolygons) });
  }
  board.zones.forEach(record);
  for (const f of board.footprints) f.zones?.forEach(record);
  return output;
}

/** Rebuild only the exact, ordered write set on Core's retained candidate.
 * The normal project validator still checks all native/global geometry limits. */
export function applyPCBFillContours(plan: PCBFillPlan, contours: PCBFillContours): PCB {
  if (!Array.isArray(contours)) throw invalid();
  let index = 0;
  const budget = { vertices: 0 };
  function replace(zone: BoardZone): BoardZone {
    if (!writable(plan, zone)) {
      for (const p of zone.filledPolygons ?? []) budget.vertices += p.points.length;
      if (budget.vertices > MAX_SAVED_PCB_FILL_VERTICES) throw invalid();
      return zone;
    }
    const result = contours[index++];
    if (result?.id !== zone.id) throw invalid();
    const filledPolygons = decodeZoneContours(result.data, budget);
    return { ...zone, clearance: Math.max(zone.clearance, plan.minimumClearance), filledPolygons };
  }
  const board = plan.board;
  const zones = board.zones.map(replace);
  const footprints = board.footprints.map((f) => {
    if (!f.zones) return f;
    const next = f.zones.map(replace);
    return next.every((z, i) => z === f.zones![i]) ? f : { ...f, zones: next };
  });
  if (index !== contours.length) throw invalid();
  return { ...board, zones, footprints };
}
