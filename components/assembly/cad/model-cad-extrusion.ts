import type { Point } from '@/lib/circuit';
import type { ModelCadSketchExtrusion } from '@/lib/assembly/cad/sketch';
import type { ModelCadSketchPlane } from './ModelCadSketchPanel';

/** The movable end, measured along the native axis perpendicular to the sketch. */
export type ExtrusionHandle = {
  center: Point;
  offset: number;
  factor: number;
  depth: number;
};

// A positive sketch on XZ extends towards negative native Y.
export const normalSign = (plane: ModelCadSketchPlane) => (plane === 'XZ' ? -1 : 1);

export function sectionSegments(
  path: readonly Point[],
  lower: number,
  upper: number,
  taper?: { center: Point; ratio: number },
) {
  const base = path.map(({ x, y }) => ({ x, y, z: lower }));
  const top = path.map(({ x, y }) => ({
    x: taper ? taper.center.x + (x - taper.center.x) * taper.ratio : x,
    y: taper ? taper.center.y + (y - taper.center.y) * taper.ratio : y,
    z: upper,
  }));
  // Dense fillet arcs can occupy almost all samples on one side of a
  // rectangle. Join its extremities instead of every fourth of the vertices.
  const joins = new Set<number>();
  if (base.length > 8) {
    for (const x of [-1, 1])
      for (const y of [-1, 1]) {
        const score = (p: Point) => x * p.x + y * p.y;
        joins.add(base.reduce((best, p, i) => (score(p) > score(base[best]) ? i : best), 0));
      }
  }
  const vertices = [];
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    vertices.push(base[i], base[j], top[i], top[j]);
    if (base.length <= 8 || joins.has(i)) vertices.push(base[i], top[i]);
  }
  return vertices;
}

export function sketchExtrusion(
  input: ModelCadSketchExtrusion,
  paths: readonly Point[][],
  depth: number,
  topDiameter?: number,
) {
  const { direction, plane, contours } = input;
  const factor =
    normalSign(plane) * (direction === 'symmetric' ? 0.5 : direction === 'positive' ? 1 : -1);
  const end = depth * factor;
  const start = direction === 'symmetric' ? -end : 0;
  const center = contours[0].position;
  const taper =
    topDiameter === undefined ? undefined : { center, ratio: topDiameter / contours[0].size.x };
  return {
    extrusion: { center, offset: 0, depth, factor },
    guides: paths.flatMap((path) => sectionSegments(path, start, end, taper)),
  };
}

export type DepthProjection = Point & { dx: number; dy: number; perspective: number };

/** Invert the projected line, including perspective foreshortening. */
export function draggedDepth(view: DepthProjection, start: number, delta: Point, fine: boolean) {
  const { dx, dy, perspective } = view;
  const k = (delta.x * dx + delta.y * dy) / (dx * dx + dy * dy);
  const denominator = 1 - k * perspective;
  const depth = denominator > 0 ? start + k / denominator : k < 0 ? 0.5 : 1000;
  const steps = fine ? 10 : 2;
  return Math.max(0.5, Math.min(1000, Math.round(depth * steps) / steps));
}
