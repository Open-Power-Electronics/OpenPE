import type { Vector3 } from 'three';
import type { Circuit, Point } from '@/lib/circuit';
import type { PCB } from '@/lib/pcb/board';
import { padDrillPosition } from '@/lib/pcb/layout';

export type SketchPointer = Point & { snapLabel?: string; gridStep?: number | null };
export type SketchTargets = { centers: readonly Point[]; vertices: readonly Point[] };

/** Keep attraction metadata in the cursor only. Geometry receives two numbers. */
export function sketchPoint(point: SketchPointer): Point {
  if (point.snapLabel || point.gridStep === null) return { x: point.x, y: point.y };
  const step = point.gridStep ?? 0.5;
  const snap = (n: number) => Number((Math.round(n / step) * step).toFixed(10));
  return { x: snap(point.x), y: snap(point.y) };
}

export function sketchBoardDrills(board: PCB, schematic?: Circuit) {
  const references = new Map(schematic?.parts.map(({ id, ref }) => [id, ref]));
  return board.footprints.flatMap((footprint) =>
    footprint.pads.flatMap((pad) => {
      if (!pad.drill) return [];
      return [
        {
          ...padDrillPosition(footprint, pad),
          snapLabel:
            ((footprint.symbolId && references.get(footprint.symbolId)) ||
              footprint.reference ||
              'PCB') + (pad.drillSlot ? ' · Slot' : ' · Ø' + pad.drill + ' mm'),
        },
      ];
    }),
  );
}

export function snapDrill(
  point: Vector3,
  frame: { center: Vector3; u: Vector3; v: Vector3; normal: Vector3 },
  drills: readonly SketchPointer[],
  tolerance: number,
): SketchPointer | null {
  if (Math.abs(frame.normal.z) < 1 - 1e-10) return null;
  let best = tolerance * tolerance;
  let hit: SketchPointer | undefined;
  for (const entry of drills) {
    const dx = entry.x - point.x,
      dy = -entry.y - point.y;
    const distance = dx * dx + dy * dy;
    if (distance <= best) {
      best = distance;
      hit = entry;
    }
  }
  if (!hit) return null;
  const delta = point.clone().set(hit.x, -hit.y, frame.center.z).sub(frame.center);
  return {
    x: Number(delta.dot(frame.u).toFixed(9)),
    y: Number(delta.dot(frame.v).toFixed(9)),
    snapLabel: hit.snapLabel,
  };
}

/** Free distances are never quantized to the drawing grid or to sampled arc points. */
export function snapSketchTarget(
  point: Point,
  tolerance: number,
  outlines: readonly { targets: SketchTargets }[],
): SketchPointer {
  let closest: SketchPointer = point;
  let limit = tolerance ** 2;
  function consider(p: Point, snapLabel: string) {
    const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
    if (d > limit) return;
    limit = d;
    closest = { x: p.x, y: p.y, snapLabel };
  }
  for (const { targets } of outlines) {
    for (const p of targets.vertices) consider(p, 'Vertex');
    for (const p of targets.centers) consider(p, 'Center');
  }
  return closest;
}
