import type { Point } from './circuit';

export type GeometryBounds = { minX: number; minY: number; maxX: number; maxY: number };

/** Accumulate a private envelope without collecting a second copy of the points.
 * The caller decides how to handle an empty drawing. */
export function emptyBounds(): GeometryBounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function includePoint(bounds: GeometryBounds, { x, y }: Point, radius = 0) {
  bounds.minX = Math.min(bounds.minX, x - radius);
  bounds.minY = Math.min(bounds.minY, y - radius);
  bounds.maxX = Math.max(bounds.maxX, x + radius);
  bounds.maxY = Math.max(bounds.maxY, y + radius);
}

/** A saved contour can exceed the engine's function argument limit. */
export function pointBounds(points: readonly Point[], radius = 0): GeometryBounds {
  const bounds = emptyBounds();
  for (const point of points) includePoint(bounds, point, radius);
  return bounds;
}

export function boundsRect({ minX: x, minY: y, maxX, maxY }: GeometryBounds) {
  return { x, y, width: maxX - x, height: maxY - y };
}
