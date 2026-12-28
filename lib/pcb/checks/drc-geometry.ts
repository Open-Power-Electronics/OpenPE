import type { Point } from '../../circuit';
import {
  edgeBounds,
  indexedBodyEdges,
  makeBoundsIndex,
  pointSegmentDistance,
  queryBoundsIndex,
  segmentDistance,
  squaredDistance,
  type BoundsIndex,
  type IndexedEdge,
} from '../collision';
import type { Polygon } from '../polygons';
import type { GeometryBounds as Bounds } from '../../point-bounds';

export type DistanceBody = Bounds & {
  points: Point[];
  edges: readonly IndexedEdge['line'][];
  polygon?: Polygon;
  radius: number;
  disk?: { at: Point; outer: number; inner: number };
};

export const drcEpsilon = 0.00001;

/** A single read-only DRC run owns the lazy edge indexes and point tests.
 * Nested queries share the checker's work counter, including rejected bounds. */
export function createDRCGeometry(clearance: number, spend: () => void) {
  const indexes = new WeakMap<DistanceBody, BoundsIndex<IndexedEdge>>();
  const index = (value: DistanceBody) => {
    let prepared = indexes.get(value);
    if (!prepared) {
      prepared = makeBoundsIndex(indexedBodyEdges(value.edges, value.polygon));
      indexes.set(value, prepared);
    }
    return prepared;
  };
  // Distance queries accept tracks, holes, edges or a whole tree. Pass just
  // the four search coordinates through every level of the index.
  const query = <T extends Bounds>(
    node: BoundsIndex<T>,
    { minX, minY, maxX, maxY }: Bounds,
    margin: number,
    visit: (item: T) => void,
  ) => queryBoundsIndex(node, { minX, minY, maxX, maxY }, margin, visit, spend);
  // The same ray-cast as insidePolygon, visiting only possible ray crossings.
  // Ring tags preserve outer-minus-holes semantics, including offset drill holes.
  const containment = new WeakMap<DistanceBody, Map<string, boolean>>();
  const insideBody = (p: Point, value: DistanceBody) => {
    if (
      !value.polygon ||
      p.x < value.minX ||
      p.x > value.maxX ||
      p.y < value.minY ||
      p.y > value.maxY
    )
      return false;
    // A track endpoint, via centre and circular drill can ask exactly the
    // same pour question. Cache only within this read-only check.
    let cache = containment.get(value);
    if (!cache && value.edges.length > 128) containment.set(value, (cache = new Map()));
    const key = cache ? p.x + ',' + p.y : '';
    const known = cache?.get(key);
    if (known !== undefined) return known;
    // Closed rings cross the full scan line an even number of times. Cast
    // towards the closer side and put exact ties on the complementary ray.
    // The full index includes offset drill outlines outside the pad body.
    const tree = index(value);
    const left = p.x - tree.minX < tree.maxX - p.x;
    const rings: boolean[] = [];
    query(
      tree,
      { minX: left ? tree.minX : p.x, maxX: left ? p.x : tree.maxX, minY: p.y, maxY: p.y },
      0,
      ({ line: [a, b], ring }) => {
        if (
          a.y > p.y !== b.y > p.y &&
          p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x !== left
        )
          rings[ring] = !rings[ring];
      },
    );
    const inside = Boolean(rings[0]) && !rings.slice(1).some(Boolean);
    cache?.set(key, inside);
    return inside;
  };
  const distance = (a: DistanceBody, b: DistanceBody, threshold = clearance): number => {
    // Circular pads and vias use their exact radial intervals, including drills.
    if (a.disk || b.disk) {
      const disk = (a.disk ? a : b).disk!;
      const other = a.disk ? b : a;
      if (other.disk) {
        const between = Math.sqrt(squaredDistance(disk.at, other.disk.at));
        return Math.max(
          0,
          between - disk.outer - other.disk.outer,
          disk.inner - between - other.disk.outer,
          other.disk.inner - between - disk.outer,
        );
      }
      if (disk.inner) {
        let farthest = 0;
        for (const point of other.points) {
          spend();
          farthest = Math.max(farthest, Math.sqrt(squaredDistance(disk.at, point)) + other.radius);
          if (farthest >= disk.inner) break;
        }
        if (farthest < disk.inner) return disk.inner - farthest;
      }
      if (insideBody(disk.at, other)) return 0;
      let nearest = Infinity;
      const margin = disk.outer + other.radius + threshold + drcEpsilon;
      query(
        index(other),
        { minX: disk.at.x, maxX: disk.at.x, minY: disk.at.y, maxY: disk.at.y },
        margin,
        ({ line: [p, q] }) => {
          nearest = Math.min(nearest, Math.sqrt(pointSegmentDistance(disk.at, p, q)));
        },
      );
      return Math.max(0, nearest - other.radius - disk.outer);
    }
    // Without a boundary crossing, containment is constant along each connected
    // outer contour. Partial overlaps are found by the exact edge queries below.
    if (insideBody(b.points[0], a) || insideBody(a.points[0], b)) return 0;
    let squared = Infinity;
    const outer = a.edges.length <= b.edges.length ? a : b;
    const target = outer === a ? b : a;
    const margin = a.radius + b.radius + threshold + drcEpsilon;
    // Narrow a long pour to the package or track bounds once. Repeating a
    // full tree descent for every short pad edge exhausts the work limit on
    // dense multilayer boards. The final distances still use the same lines.
    if (outer.edges.length > 1 && target.edges.length > outer.edges.length * 4) {
      query(index(target), index(outer), margin, ({ line: [r, s] }) => {
        if (squared === 0) return;
        query(index(outer), edgeBounds([r, s]), margin, ({ line: [p, q] }) => {
          squared = Math.min(squared, segmentDistance(p, q, r, s));
        });
      });
      return Math.max(0, Math.sqrt(squared) - a.radius - b.radius);
    }
    for (const line of outer.edges) {
      query(index(target), edgeBounds(line), margin, ({ line: [r, s] }) => {
        squared = Math.min(squared, segmentDistance(line[0], line[1], r, s));
      });
      if (squared === 0) return 0;
    }
    return Math.max(0, Math.sqrt(squared) - a.radius - b.radius);
  };
  return { index, query, insideBody, distance };
}
