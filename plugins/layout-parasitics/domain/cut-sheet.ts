import type { GeometryBounds } from '../../../lib/point-bounds';
import type { Point } from '../../../lib/circuit';
import {
  edgeBounds,
  segmentDistance,
  overlapsBounds,
  makeBoundsIndex,
  polygonEdges,
  queryBoundsIndex,
} from '../../../lib/pcb/collision';
import {
  intersectPolygons,
  polygonArea,
  polygonResolution,
  subtractPolygons,
  unionCopperPolygons,
  type Polygon,
} from '../../../lib/pcb/polygons';

type Spend = (amount?: number) => void;
type Electrode = GeometryBounds & { polygon: Polygon; node: number; via: boolean };
type Grid = { x: number; y: number; pitch: number; rows: number; cols: number };
type Cut = { a: Point; b: Point; node: number; target: number };
type Fragment = { node: number; center: Point };
type Face = Fragment & { lo: number; hi: number };
type Seam = { before: Face[]; after: Face[] };
type Connect = (
  a: number,
  b: number,
  length: number,
  width: number,
  face?: { start: Point; end: Point },
) => void;
const mm = (x: number) => x * polygonResolution;
const grid = (x: number) => Math.round(x / polygonResolution);
const snap = ({ x, y }: Point) => ({ x: mm(grid(x)), y: mm(grid(y)) });
const rectangle = (left: number, top: number, right: number, bottom: number): Polygon => ({
  outer: [
    { x: mm(left), y: mm(top) },
    { x: mm(right), y: mm(top) },
    { x: mm(right), y: mm(bottom) },
    { x: mm(left), y: mm(bottom) },
  ],
  holes: [],
});
const vertices = (p: Polygon) => p.holes.reduce((n, h) => n + h.length, p.outer.length);

// The area centroid is computed relative to a local origin so thin cuts
// retain precision even on boards a long way from (0,0).
function centroid(edges: [Point, Point][]): Point {
  const o = edges[0][0];
  let area = 0,
    x = 0,
    y = 0;
  for (const [a, b] of edges) {
    const u = a.x - o.x,
      v = a.y - o.y,
      s = b.x - o.x,
      t = b.y - o.y;
    const cross = u * t - v * s;
    area += cross;
    x += (u + s) * cross;
    y += (v + t) * cross;
  }
  if (!area) throw Error('A cut copper cell has no usable area.');
  return { x: o.x + x / (3 * area), y: o.y + y / (3 * area) };
}

// Clip one boundary span to the other. The clipping library rounds
// intersections to integer coordinates. Require a positive common span,
// never a vertex or merely two nearby parallel boundaries.
function commonSpan(a: Point, b: Point, c: Point, d: Point, tol: number) {
  const x = b.x - a.x,
    y = b.y - a.y,
    len = Math.hypot(x, y);
  if (!len) return;
  const u = x / len,
    v = y / len;
  const start = u * (c.x - a.x) + v * (c.y - a.y),
    end = u * (d.x - a.x) + v * (d.y - a.y);
  const lo = Math.max(0, Math.min(start, end)),
    hi = Math.min(len, Math.max(start, end));
  if (hi - lo < polygonResolution * 0.25) return;
  const normal = (p: Point) => u * (p.y - a.y) - v * (p.x - a.x);
  const da = normal(c),
    db = normal(d);
  const distance = (s: number) => Math.abs(da + ((db - da) * (s - start)) / (end - start));
  if (distance(lo) > tol || distance(hi) > tol) return;
  if (Math.abs(db - da) > Math.abs(end - start) * 0.35) return;
  return { a: { x: a.x + u * lo, y: a.y + v * lo }, b: { x: a.x + u * hi, y: a.y + v * hi } };
}

function join(seams: Map<number, Seam>, axis: 'x' | 'y', connect: Connect, spend: Spend) {
  const order = (a: Face, b: Face) => a.lo - b.lo;
  for (const { before, after } of seams.values()) {
    before.sort(order);
    after.sort(order);
    let i = 0,
      j = 0;
    while (i < before.length && j < after.length) {
      spend();
      const a = before[i],
        b = after[j];
      const lo = Math.max(a.lo, b.lo),
        hi = Math.min(a.hi, b.hi);
      if (hi > lo && a.node !== b.node) {
        const mid = mm((lo + hi) / 2);
        const tangent = axis === 'x' ? 'y' : 'x';
        const start = { ...a.center, [tangent]: mid },
          end = { ...b.center, [tangent]: mid };
        connect(a.node, b.node, end[axis] - start[axis], mm(hi - lo), { start, end });
      }
      if (a.hi <= b.hi) i++;
      if (b.hi <= a.hi) j++;
    }
  }
}

// Integrate the normal over the portion of a land exposed in a cell.
// Use the dominant projected face for its rectilinear filament. Its width
// and normal distance have the same projection factor on a straight cut.
function contact(cell: Fragment, arcs: Map<number, Cut[]>, connect: Connect) {
  for (const [node, cuts] of arcs) {
    let x = 0,
      y = 0,
      nx = 0,
      ny = 0,
      sum = 0;
    for (const { a, b } of cuts) {
      const dx = b.x - a.x,
        dy = b.y - a.y,
        w = Math.hypot(dx, dy);
      x += ((a.x + b.x) * w) / 2;
      y += ((a.y + b.y) * w) / 2;
      sum += w;
      nx += dy;
      ny -= dx;
    }
    const mid = { x: x / sum, y: y / sum };
    const axis = Math.abs(nx) >= Math.abs(ny) ? 'x' : 'y';
    const width = Math.abs(axis === 'x' ? nx : ny);
    const delta = mid[axis] - cell.center[axis];
    if (width < 1e-10 || Math.abs(delta) < 1e-10) {
      if (cuts.length === 1) throw Error('A copper contact has no resolvable separation.');
      for (const cut of cuts) contact(cell, new Map([[node, [cut]]]), connect);
      continue;
    }
    const start = { ...mid, [axis]: cell.center[axis] };
    connect(cell.node, node, Math.abs(delta), width, { start, end: mid });
  }
}

/** Subtract equipotential interiors before cutting the sheet. Label only
 * exposed copper/land interfaces, including those exactly on a grid line.
 * Coarse and fine neighbours exchange flux across the same physical seam. */
export function appendCutSheet(
  part: Polygon,
  source: Polygon[],
  electrodes: Electrode[],
  base: Grid,
  thickness: number,
  automatic: boolean,
  cellNode: (p: Polygon) => number,
  connect: Connect,
  spend: Spend,
) {
  const { x, y, pitch, rows, cols } = base;
  // A via in a pad (or coincident native lands with distinct IDs) can be
  // entirely enclosed by other ideal metal. Preserve both ports and use
  // one copper thickness through the actual shared area as a finite contact.
  const landIndex = makeBoundsIndex(electrodes);
  const joined = new Set<string>();
  for (const land of electrodes) {
    queryBoundsIndex(
      landIndex,
      land,
      0,
      (other) => {
        if (other.node <= land.node) return;
        spend(vertices(land.polygon) + vertices(other.polygon));
        const overlap = intersectPolygons([land.polygon], [other.polygon]);
        let area = 0,
          width = 0;
        if (overlap.length) {
          spend(vertices(part) + overlap.reduce((n, p) => n + vertices(p), 0));
          area = intersectPolygons([part], overlap).reduce((n, p) => n + polygonArea(p), 0);
        } else {
          // Clip before measuring a flush contact. A slot can remove part
          // of the common edge even when both lands survive.
          spend(2 * vertices(part));
          const a = intersectPolygons([part], [land.polygon]).flatMap(polygonEdges),
            b = intersectPolygons([part], [other.polygon]).flatMap(polygonEdges);
          spend(a.length * b.length);
          for (const [p, q] of a)
            for (const [r, s] of b) {
              const span = commonSpan(p, q, r, s, 1e-9);
              if (span) width += Math.hypot(span.b.x - span.a.x, span.b.y - span.a.y);
            }
        }
        if (area > 0 || width > 0) {
          connect(land.node, other.node, thickness, area > 0 ? area / thickness : width);
          joined.add(land.node + '/' + other.node);
        }
      },
      spend,
    );
  }

  const landEdges = makeBoundsIndex(
    electrodes.flatMap((land) => {
      const size = Math.min(land.maxX - land.minX, land.maxY - land.minY);
      const target = size * (land.via ? 1 : 0.4);
      return polygonEdges(land.polygon).map(([p, q]) => {
        const a = snap(p),
          b = snap(q);
        return { ...edgeBounds([a, b]), a, b, node: land.node, target };
      });
    }),
  );
  // Intersect with the original trace/fill copper before removing lands.
  // Subtracting from a rounded union alone leaves slivers at arc ends.
  spend(source.reduce((n, p) => n + vertices(p), 0));
  const exposed = electrodes.length
    ? unionCopperPolygons(
        subtractPolygons(
          source,
          electrodes.map((l) => l.polygon),
        ),
      )
    : [part];
  for (const piece of exposed) {
    const edges = polygonEdges(piece);
    spend(edges.length);
    const cuts: (GeometryBounds & Cut)[] = [];
    for (const [a, b] of edges) {
      queryBoundsIndex(
        landEdges,
        edgeBounds([a, b]),
        polygonResolution,
        (land) => {
          const span = commonSpan(a, b, land.a, land.b, polygonResolution * 0.8);
          if (span)
            cuts.push({
              ...edgeBounds([span.a, span.b]),
              ...span,
              node: land.node,
              target: land.target,
            });
        },
        spend,
      );
    }
    const boundaries = makeBoundsIndex(cuts);
    // A short exposed bridge needs several face intervals even if the lands
    // themselves are large. Refine both sides of the gap on this piece only.
    const bridges = new Set<Cut>();
    const perimeter = new Map<number, number>();
    for (const c of cuts)
      perimeter.set(
        c.node,
        (perimeter.get(c.node) ?? 0) + Math.hypot(c.a.x - c.b.x, c.a.y - c.b.y),
      );
    for (const cut of cuts)
      queryBoundsIndex(
        boundaries,
        cut,
        Math.min(0.35, mm(3 * pitch)),
        (other) => {
          if (other.node <= cut.node || joined.has(cut.node + '/' + other.node)) return;
          const gap = Math.sqrt(segmentDistance(cut.a, cut.b, other.a, other.b));
          if (gap <= polygonResolution || gap > 0.35 || gap >= mm(3 * pitch)) return;
          if (Math.min(perimeter.get(cut.node)!, perimeter.get(other.node)!) > 6 * gap) return;
          cut.target = Math.min(cut.target, gap / 3);
          other.target = Math.min(other.target, gap / 3);
          bridges.add(cut);
          bridges.add(other);
        },
        spend,
      );
    const vertical = new Map<number, Seam>(),
      horizontal = new Map<number, Seam>();
    function tile(
      polygons: Polygon[],
      left: number,
      top: number,
      right: number,
      bottom: number,
      depth: number,
      work: number,
    ) {
      const box = rectangle(left, top, right, bottom);
      const nearby: Cut[] = [];
      const h = mm(Math.max(right - left, bottom - top));
      const bounds = { minX: mm(left), minY: mm(top), maxX: mm(right), maxY: mm(bottom) };
      queryBoundsIndex(
        boundaries,
        bounds,
        bridges.size ? h * 0.6 + polygonResolution : polygonResolution,
        (c) => {
          if (bridges.has(c) || overlapsBounds(c, bounds, polygonResolution)) nearby.push(c);
        },
        spend,
      );
      if (depth < 3 && right - left >= 4 && bottom - top >= 4 && nearby.length) {
        const split = nearby.some(
          (c) =>
            depth < (automatic ? 1 : bridges.has(c) ? 3 : 2) &&
            (c.node !== nearby[0].node || c.target < h - 1e-9),
        );
        if (split) {
          const u = Math.floor((left + right) / 2),
            v = Math.floor((top + bottom) / 2);
          tile(polygons, left, top, u, v, depth + 1, work);
          tile(polygons, u, top, right, v, depth + 1, work);
          tile(polygons, left, v, u, bottom, depth + 1, work);
          tile(polygons, u, v, right, bottom, depth + 1, work);
          return;
        }
      }
      spend(work);
      for (const p of intersectPolygons(polygons, [box], true)) {
        const sides = polygonEdges(p);
        spend(sides.length);
        const cell = { node: cellNode(p), center: centroid(sides) };
        const arcs = new Map<number, Cut[]>();
        function face(map: Map<number, Seam>, key: number, side: keyof Seam, a: number, b: number) {
          let seam = map.get(key);
          if (!seam) map.set(key, (seam = { before: [], after: [] }));
          seam[side].push({ ...cell, lo: Math.min(a, b), hi: Math.max(a, b) });
        }
        for (const [a, b] of sides) {
          const ax = grid(a.x),
            ay = grid(a.y),
            bx = grid(b.x),
            by = grid(b.y);
          if (ax === bx && (ax === left || ax === right))
            face(vertical, ax, ax === left ? 'after' : 'before', ay, by);
          if (ay === by && (ay === top || ay === bottom))
            face(horizontal, ay, ay === top ? 'after' : 'before', ax, bx);
          if (nearby.length)
            queryBoundsIndex(
              boundaries,
              edgeBounds([a, b]),
              polygonResolution * 1.5,
              (c) => {
                if ((b.x - a.x) * (c.b.x - c.a.x) + (b.y - a.y) * (c.b.y - c.a.y) <= 0) return;
                const span = commonSpan(a, b, c.a, c.b, polygonResolution * 1.5);
                if (!span) return;
                let list = arcs.get(c.node);
                if (!list) arcs.set(c.node, (list = []));
                list.push({ ...c, ...span });
              },
              spend,
            );
        }
        contact(cell, arcs, connect);
      }
    }
    for (let row = 0; row < rows; row++) {
      const top = y + row * pitch;
      spend(edges.length);
      const band = intersectPolygons(
        [piece],
        [rectangle(x, top, x + cols * pitch, top + pitch)],
        true,
      );
      if (!band.length) continue;
      const work = band.reduce((n, p) => n + vertices(p), 0);
      for (let col = 0; col < cols; col++) {
        const left = x + col * pitch;
        tile(band, left, top, left + pitch, top + pitch, 0, work);
      }
    }
    join(vertical, 'x', connect, spend);
    join(horizontal, 'y', connect, spend);
  }
}
