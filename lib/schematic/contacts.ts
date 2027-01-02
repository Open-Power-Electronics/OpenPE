import { schematicKernel } from '../kernel/runtime';
import type { Point, Wire } from '../circuit';

export const schematicCoordinate = (p: Point) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
const cell = 10;
const tolerance = 0.00005;
const empty: readonly number[] = [];

/** Callers decide which contacts join. Keep root choice and anchor order
 * stable for node naming. Single-sheet SPICE has its own search budget. */
export function schematicAnchors(limitError: string | null) {
  const points: Point[] = [];
  const parents: number[] = [];
  const add = (point: Point) => {
    if (limitError !== null && points.length >= 30_000) throw new Error(limitError);
    const index = points.length;
    points.push(point);
    parents.push(index);
    return index;
  };
  return { points, add, ...schematicJoins(parents) };
}

/** A caller can start with a private copy of an existing partition. */
export function schematicJoins(parents: number[]) {
  const root = (i: number): number => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  };
  const join = (a: number, b: number) => {
    parents[root(a)] = root(b);
  };
  return { root, join };
}

/** A cell filters candidates only. Long spans stay in wire order without
 * allocating an entry for every cell they cross. ERC charges each insertion. */
export function indexSchematicWires(
  wires: readonly Wire[],
  margin = tolerance,
  spend?: () => void,
  checkPoint?: (point: Point) => void,
) {
  const columns = new Map<number, Map<number, number[]>>();
  const long: number[] = [];
  const segments = wires.map(({ a, b }, index) => {
    checkPoint?.(a);
    checkPoint?.(b);
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const lowX = Math.min(a.x, b.x),
      highX = Math.max(a.x, b.x),
      lowY = Math.min(a.y, b.y),
      highY = Math.max(a.y, b.y);
    const minX = Math.floor((lowX - margin) / cell),
      maxX = Math.floor((highX + margin) / cell),
      minY = Math.floor((lowY - margin) / cell),
      maxY = Math.floor((highY + margin) / cell);
    if (
      (maxX - minX + 1) * (maxY - minY + 1) > 256 ||
      !Number.isSafeInteger(minX) ||
      !Number.isSafeInteger(maxX) ||
      !Number.isSafeInteger(minY) ||
      !Number.isSafeInteger(maxY)
    ) {
      long.push(index);
    } else {
      for (let x = minX; x <= maxX; x++) {
        let rows = columns.get(x);
        if (!rows) columns.set(x, (rows = new Map()));
        for (let y = minY; y <= maxY; y++) {
          spend?.();
          const bucket = rows.get(y);
          if (bucket) bucket.push(index);
          else rows.set(y, [index]);
        }
      }
    }
    return {
      ax: a.x,
      ay: a.y,
      dx,
      dy,
      length: Math.hypot(dx, dy),
      minX: lowX - tolerance,
      maxX: highX + tolerance,
      minY: lowY - tolerance,
      maxY: highY + tolerance,
    };
  });
  const nearby = (p: Point) =>
    columns.get(Math.floor(p.x / cell))?.get(Math.floor(p.y / cell)) ?? empty;
  return { nearby, long, segments };
}

type Segment = ReturnType<typeof indexSchematicWires>['segments'][number];

export function touchesSegment(x: number, y: number, s: Segment) {
  return (
    x >= s.minX &&
    x <= s.maxX &&
    y >= s.minY &&
    y <= s.maxY &&
    s.length > 0 &&
    Math.abs((x - s.ax) * s.dy - (y - s.ay) * s.dx) / s.length < tolerance
  );
}

/** Optional contact detail for read-only schematic inspection. */
export type ContactTrace = {
  coincident: (index: number, previous: number) => void;
  contact: (wire: Wire, index: number) => void;
  link: (a: number, b: number, signal?: string) => void;
};

/** Grouping tests the first anchor per coordinate. Project connectivity
 * charges and traces every anchor on the current sheet, including repeats. */
export function joinSchematicContacts(
  wires: readonly Wire[],
  points: readonly Point[],
  wireAnchors: readonly number[],
  join: (a: number, b: number) => void,
  budget: { remaining: number; message: string },
  scan: 'unique' | { firstPoint: number; trace?: ContactTrace },
) {
  const unique = scan === 'unique';
  const first = unique ? 0 : scan.firstPoint;
  const trace = unique ? undefined : scan.trace;
  const coincident = (index: number, previous: number) => {
    join(index, previous);
    trace?.coincident(index, previous);
  };
  const contact = (index: number, wire: number) => {
    join(index, wireAnchors[wire]);
    trace?.contact(wires[wire], index);
  };
  const spend = (count: number) => {
    if (count > budget.remaining) throw new Error(budget.message);
    budget.remaining -= count;
  };
  if (
    schematicKernel?.contacts(wires, points, first, unique, budget.remaining, {
      coincident,
      contact,
      spend,
    })
  )
    return;

  const { nearby, long, segments } = indexSchematicWires(wires);
  const coordinates = new Map<string, number>();
  for (let i = first; i < points.length; i++) {
    const p = points[i];
    const key = schematicCoordinate(p);
    const previous = coordinates.get(key);
    if (previous !== undefined) {
      coincident(i, previous);
      if (unique) continue;
    }
    coordinates.set(key, i);
    const local = nearby(p);
    const { x, y } = p;
    spend(local.length + long.length);
    // Merge both candidate lists to preserve native contact order.
    let a = 0,
      b = 0;
    while (a < local.length || b < long.length) {
      const j =
        b === long.length || (a < local.length && local[a] < long[b]) ? local[a++] : long[b++];
      if (touchesSegment(x, y, segments[j])) contact(i, j);
    }
  }
}
