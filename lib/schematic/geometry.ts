import type { Point } from '../circuit';

export type Rectangle = { minX: number; minY: number; maxX: number; maxY: number };

// Clip the actual line rather than its axis-aligned bounding box. Edge contact counts.
export function segmentTouchesRectangle(a: Point, b: Point, rectangle: Rectangle) {
  const epsilon = 1e-8;
  let enter = 0,
    leave = 1;
  for (const [origin, delta, min, max] of [
    [a.x, b.x - a.x, rectangle.minX, rectangle.maxX],
    [a.y, b.y - a.y, rectangle.minY, rectangle.maxY],
  ]) {
    if (Math.abs(delta) <= epsilon) {
      if (origin < min - epsilon || origin > max + epsilon) return false;
    } else {
      const t1 = (min - origin) / delta,
        t2 = (max - origin) / delta;
      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));
      if (enter > leave + epsilon) return false;
    }
  }
  return true;
}
