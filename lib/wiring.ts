import { type Circuit, type Point, type Wire, pinPositions, uid } from './circuit';
import { child, quote } from './sexpr';
import { schematicInterfaceAnchors } from './schematic-hierarchy';
export function samePoint(a: Point, b: Point) {
  const dx = a.x - b.x,
    dy = a.y - b.y;
  // Most grid contacts are exactly aligned or clearly separate. Keep the
  // Euclidean boundary for near-diagonal endpoints, including off-grid pins.
  return (
    dx > -0.0001 &&
    dx < 0.0001 &&
    dy > -0.0001 &&
    dy < 0.0001 &&
    (dx === 0 || dy === 0 || Math.hypot(dx, dy) < 0.0001)
  );
}
export function onWire(p: Point, w: Wire) {
  const dx = w.b.x - w.a.x,
    dy = w.b.y - w.a.y;
  return (
    Math.abs((p.x - w.a.x) * dy - (p.y - w.a.y) * dx) < 0.0001 &&
    p.x >= Math.min(w.a.x, w.b.x) - 0.0001 &&
    p.x <= Math.max(w.a.x, w.b.x) + 0.0001 &&
    p.y >= Math.min(w.a.y, w.b.y) - 0.0001 &&
    p.y <= Math.max(w.a.y, w.b.y) + 0.0001
  );
}
export function wireRoute(start: Point, end: Point, vertical = false): Point[] {
  const corner = vertical ? { x: start.x, y: end.y } : { x: end.x, y: start.y };
  return [start, corner, end].filter((p, i, a) => !i || !samePoint(p, a[i - 1]));
}

/** Remove redundant vertices and reject routes that double back or cross themselves. */
export function tidyOrthogonalRoute(points: readonly Point[]): Point[] | null {
  const result: Point[] = [];
  for (const point of points) {
    const last = result.at(-1);
    if (last && samePoint(point, last)) continue;
    if (last && last.x !== point.x && last.y !== point.y) return null;
    const previous = result.at(-2);
    if (last && previous) {
      const axis = previous.x === last.x && last.x === point.x ? 'y' :
        previous.y === last.y && last.y === point.y ? 'x' : null;
      if (axis) {
        if ((last[axis] - previous[axis]) * (point[axis] - last[axis]) < 0) return null;
        result.pop();
      }
    }
    result.push(point);
  }
  for (let i = 3; i < result.length; i++) {
    const [a, b] = [result[i - 1], result[i]];
    for (let j = 1; j < i - 1; j++) {
      const [c, d] = [result[j - 1], result[j]];
      if (Math.max(a.x, b.x) >= Math.min(c.x, d.x) &&
        Math.max(c.x, d.x) >= Math.min(a.x, b.x) &&
        Math.max(a.y, b.y) >= Math.min(c.y, d.y) &&
        Math.max(c.y, d.y) >= Math.min(a.y, b.y))
        return null;
    }
  }
  return result;
}

export function orthogonalRouteCost(points: readonly Point[], turnCost: number) {
  let cost = (points.length - 2) * turnCost;
  for (let i = 1; i < points.length; i++)
    cost += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  return Number(cost.toFixed(4));
}

/** Detect shared length, allowing an endpoint contact or an incidental crossing. */
export function orthogonalWiresOverlap({ a, b }: Wire, { a: c, b: d }: Wire) {
  const axis = a.x === b.x && a.x === c.x && a.x === d.x ? 'y' :
    a.y === b.y && a.y === c.y && a.y === d.y ? 'x' : null;
  return axis !== null &&
    Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
      Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) > 0.0001;
}

/** Explicit independent polylines, using the same ordered preparation as canvas
 * wire gestures. The caller publishes the complete candidate once. */
export function commitWireRoutes(source: Circuit, routes: Point[][]): Circuit {
  if (!Array.isArray(routes) || routes.length < 1 || routes.length > 100)
    throw new Error('Provide between 1 and 100 explicit wire routes.');
  let points = 0;
  for (const route of routes) {
    if (!Array.isArray(route) || route.length < 2)
      throw new Error('Each wire route needs at least two points.');
    points += route.length;
    if (points > 30000) throw new Error('Wire routes exceed the 30,000-point limit.');
    if (
      route.some(
        (point) =>
          !point ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y) ||
          Math.abs(point.x) > 100000 ||
          Math.abs(point.y) > 100000,
      )
    )
      throw new Error('Wire route coordinates must be finite and within ±100,000 mm.');
  }
  return routes.reduce((circuit, route) => commitWireRoute(circuit, route), source);
}

/** Split only at route endpoints and pins, never at incidental wire crossings. */
export function commitWireRoute(source: Circuit, points: Point[]): Circuit {
  const d = structuredClone(source);
  const route: Wire[] = points
    .slice(1)
    .flatMap((p, i) => (samePoint(p, points[i]) ? [] : [{ id: uid(), a: points[i], b: p }]));
  if (!route.length) return d;
  const originalIds = new Set(source.wires.map((wire) => wire.id));
  const splitPoints = [
    ...points,
    ...[
      ...source.parts.flatMap((p) => pinPositions(p, source.libraries[p.libId])),
      ...schematicInterfaceAnchors(source),
    ].filter((p) => route.some((w) => onWire(p, w))),
  ];
  const all = [...d.wires, ...route];
  d.wires = [];
  for (const w of all) {
    const original = originalIds.has(w.id);
    if (original && samePoint(w.a, w.b)) {
      d.wires.push(w);
      continue;
    }
    const splits = [
      w.a,
      ...splitPoints.filter((p) => onWire(p, w) && !samePoint(p, w.a) && !samePoint(p, w.b)),
      w.b,
    ]
      .sort((a, b) => Math.hypot(a.x - w.a.x, a.y - w.a.y) - Math.hypot(b.x - w.a.x, b.y - w.a.y))
      .filter((p, i, a) => !i || !samePoint(p, a[i - 1]));
    for (let i = 1; i < splits.length; i++) {
      const a = splits[i - 1],
        b = splits[i];
      if (
        !original &&
        d.wires.some(
          (other) =>
            (samePoint(other.a, a) && samePoint(other.b, b)) ||
            (samePoint(other.a, b) && samePoint(other.b, a)),
        )
      )
        continue;
      // Array position owns native order. Every derivative keeps its style, with
      // only the first retaining the source identity and subsequent IDs fresh.
      const segment = { ...w, id: i === 1 ? w.id : uid(), a, b };
      if (i > 1 && w.raw) {
        segment.raw = structuredClone(w.raw);
        const uuid = child(segment.raw, 'uuid');
        if (uuid) uuid[1] = quote(segment.id);
        else segment.raw.push(['uuid', quote(segment.id)]);
      }
      d.wires.push(segment);
    }
  }
  for (const p of splitPoints) {
    const degree = d.wires.filter((w) => samePoint(w.a, p) || samePoint(w.b, p)).length;
    if (degree >= 3 && !d.junctions.some((j) => samePoint(j, p)))
      d.junctions.push({ id: uid(), ...p });
  }
  return d;
}
