import type { BoardZone, CopperLayer, PCB } from './pcb';
import { type PCBFillPlan, solveCopperFill } from './pcb-polygons';
import { MAX_SAVED_PCB_FILL_VERTICES } from './project-size-limits';

/** Internal calculation port. No project, revisions, UI masks, preview paths
 * or file data cross this boundary. Each contour begins with its vertex count
 * (negative for an island), followed by full-precision local x,y pairs. */
export type PCBFillContours = { id: string; data: Float64Array<ArrayBuffer> }[];
export type PCBFillSolver = (plan: PCBFillPlan, signal: AbortSignal) => Promise<PCBFillContours>;

function writable(plan: PCBFillPlan, zone: BoardZone) {
  return (
    zone.layer.endsWith('.Cu') &&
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
    const length = zone.filledPolygons.reduce((n, p) => n + 1 + p.points.length * 2, 0);
    const data = new Float64Array(length);
    let at = 0;
    for (const { points, island } of zone.filledPolygons) {
      data[at++] = island ? -points.length : points.length;
      for (const point of points) {
        data[at++] = point.x;
        data[at++] = point.y;
      }
    }
    output.push({ id: zone.id, data });
  }
  board.zones.forEach(record);
  for (const f of board.footprints) f.zones?.forEach(record);
  return output;
}

/** Rebuild only the exact, ordered write set on Core's retained candidate.
 * The normal project validator still checks all native/global geometry limits. */
export function applyPCBFillContours(plan: PCBFillPlan, contours: PCBFillContours): PCB {
  const invalid = () => new Error('Calculated copper contours do not match the pending edit.');
  if (!Array.isArray(contours)) throw invalid();
  let index = 0,
    vertices = 0;
  function replace(zone: BoardZone): BoardZone {
    if (!writable(plan, zone)) {
      for (const p of zone.filledPolygons ?? []) vertices += p.points.length;
      if (vertices > MAX_SAVED_PCB_FILL_VERTICES) throw invalid();
      return zone;
    }
    const result = contours[index++];
    if (result?.id !== zone.id || !(result.data instanceof Float64Array)) throw invalid();
    const data = result.data;
    const filledPolygons: NonNullable<BoardZone['filledPolygons']> = [];
    for (let at = 0; at < data.length;) {
      const header = data[at++];
      const count = Math.abs(header);
      vertices += count;
      if (
        !Number.isSafeInteger(header) ||
        count < 3 ||
        vertices > MAX_SAVED_PCB_FILL_VERTICES ||
        at + 2 * count > data.length
      )
        throw invalid();
      const points = [];
      for (let i = 0; i < count; i++) {
        const x = data[at++],
          y = data[at++];
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw invalid();
        points.push({ x, y });
      }
      filledPolygons.push(header < 0 ? { points, island: true } : { points });
    }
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
