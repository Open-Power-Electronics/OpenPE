import { layoutKernel } from '../kernel/runtime';
import type { Point } from '../circuit';
import type { Polygon } from './polygons';
import type { GeometryBounds } from '../point-bounds';

export type BoundsIndex<T> = GeometryBounds & {
  items?: T[];
  left?: BoundsIndex<T>;
  right?: BoundsIndex<T>;
};

/** Closed copper includes every hole. A point has a zero-length edge, while
 * open tracks and tessellated arcs have no implicit closing segment. */
export function bodyEdges(points: readonly Point[], polygon?: Polygon): [Point, Point][] {
  if (polygon) return polygonEdges(polygon);
  if (points.length === 1) return [[points[0], points[0]]];
  const edges: [Point, Point][] = [];
  for (let i = 1; i < points.length; i++) edges.push([points[i - 1], points[i]]);
  return edges;
}

export const overlapsBounds = (a: GeometryBounds, b: GeometryBounds, margin: number) =>
  a.minX <= b.maxX + margin &&
  b.minX <= a.maxX + margin &&
  a.minY <= b.maxY + margin &&
  b.minY <= a.maxY + margin;

export const edgeBounds = ([a, b]: readonly [Point, Point]): GeometryBounds => ({
  minX: Math.min(a.x, b.x),
  minY: Math.min(a.y, b.y),
  maxX: Math.max(a.x, b.x),
  maxY: Math.max(a.y, b.y),
});

export type IndexedEdge = GeometryBounds & { line: readonly [Point, Point]; ring: number };

/** Closed contours arrive outer ring first, followed by every hole in order.
 * A track or point has only ring zero. Connectivity charges each edge. */
export function indexedBodyEdges(
  edges: readonly (readonly [Point, Point])[],
  polygon?: Polygon,
  spend?: () => void,
): IndexedEdge[] {
  let ring = 0;
  let end = polygon?.outer.length ?? edges.length;
  return edges.map((line, index) => {
    spend?.();
    while (polygon && index >= end && ring < polygon.holes.length)
      end += polygon.holes[ring++].length;
    const { minX, minY, maxX, maxY } = edgeBounds(line);
    return { line, ring, minX, minY, maxX, maxY };
  });
}

/** Sort the supplied array in place. Connectivity charges each scan and comparison. */
export function makeBoundsIndex<T extends GeometryBounds>(
  items: T[],
  spend?: () => void,
): BoundsIndex<T> {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const item of items) {
    spend?.();
    minX = Math.min(minX, item.minX);
    maxX = Math.max(maxX, item.maxX);
    minY = Math.min(minY, item.minY);
    maxY = Math.max(maxY, item.maxY);
  }
  if (items.length <= 8) return { minX, minY, maxX, maxY, items };
  const horizontal = maxX - minX >= maxY - minY;
  items.sort((a, b) => {
    spend?.();
    return horizontal ? a.minX + a.maxX - b.minX - b.maxX : a.minY + a.maxY - b.minY - b.maxY;
  });
  const middle = Math.floor(items.length / 2);
  return {
    minX,
    minY,
    maxX,
    maxY,
    left: makeBoundsIndex(items.slice(0, middle), spend),
    right: makeBoundsIndex(items.slice(middle), spend),
  };
}

/** Polygon edges already arrive in contour order. Group adjacent edges and
 * combine their bounds bottom-up, without sorting whole pours at each level. */
export function makeContourIndex<T extends GeometryBounds>(
  items: T[],
  spend: () => void,
): BoundsIndex<T> {
  // Keep the spatial sort and its work accounting for the small pad trees
  // that can also be prepared during speculative footprint placement.
  if (items.length <= 512) return makeBoundsIndex(items, spend);
  const build = (from: number, to: number): BoundsIndex<T> => {
    spend();
    if (to - from <= 8) return makeBoundsIndex(items.slice(from, to), spend);
    const mid = (from + to) >>> 1;
    const left = build(from, mid),
      right = build(mid, to);
    return {
      minX: Math.min(left.minX, right.minX),
      minY: Math.min(left.minY, right.minY),
      maxX: Math.max(left.maxX, right.maxX),
      maxY: Math.max(left.maxY, right.maxY),
      left,
      right,
    };
  };
  return build(0, items.length);
}

export function queryBoundsIndex<T extends GeometryBounds>(
  node: BoundsIndex<T>,
  bounds: GeometryBounds,
  margin: number,
  visit: (item: T) => void,
  spend: () => void,
): void {
  spend();
  if (!overlapsBounds(node, bounds, margin)) return;
  if (node.items) {
    for (const item of node.items) {
      spend();
      if (overlapsBounds(item, bounds, margin)) visit(item);
    }
  } else {
    queryBoundsIndex(node.left!, bounds, margin, visit, spend);
    queryBoundsIndex(node.right!, bounds, margin, visit, spend);
  }
}

export const squaredDistance = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export function pointSegmentDistance(p: Point, a: Point, b: Point): number {
  const length = squaredDistance(a, b);
  const t = length
    ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length))
    : 0;
  const x = a.x + t * (b.x - a.x),
    y = a.y + t * (b.y - a.y);
  return (p.x - x) ** 2 + (p.y - y) ** 2;
}
const cross = (p: Point, q: Point, r: Point) =>
  (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(
    pointSegmentDistance(a, c, d),
    pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b),
    pointSegmentDistance(d, a, b),
  );
}
/** Squared distance for checked routing and connectivity in the current realm. */
export function pcbSegmentDistance(a: Point, b: Point, c: Point, d: Point) {
  return layoutKernel
    ? layoutKernel.segmentDistance(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)
    : segmentDistance(a, b, c, d);
}

function insideRing(p: Point, ring: Point[], spend: () => void = () => {}): boolean {
  let result = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    spend();
    const a = ring[i],
      b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      result = !result;
  }
  return result;
}
export const insidePolygon = (p: Point, polygon: Polygon, spend?: () => void) =>
  insideRing(p, polygon.outer, spend) && !polygon.holes.some((hole) => insideRing(p, hole, spend));

export function polygonEdges(polygon: Polygon): [Point, Point][] {
  const edges: [Point, Point][] = [];
  for (const ring of [polygon.outer, ...polygon.holes])
    for (let i = 0; i < ring.length; i++) edges.push([ring[i], ring[(i + 1) % ring.length]]);
  return edges;
}

/** Copper contact includes the track radius and charges polygon work to its caller. */
export function trackTouchesPolygon(
  track: { start: Point; end: Point; width: number },
  polygon: Polygon,
  spend: () => void,
): boolean {
  if (insidePolygon(track.start, polygon, spend) || insidePolygon(track.end, polygon, spend))
    return true;
  for (let ringIndex = 0; ringIndex <= polygon.holes.length; ringIndex++) {
    const ring = ringIndex ? polygon.holes[ringIndex - 1] : polygon.outer;
    for (let index = 0; index < ring.length; index++) {
      spend();
      if (
        segmentDistance(track.start, track.end, ring[index], ring[(index + 1) % ring.length]) <=
        (track.width / 2 + 0.000001) ** 2
      )
        return true;
    }
  }
  return false;
}
