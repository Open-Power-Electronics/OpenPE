import { fmt, type Point } from './circuit';
import type { SheetBlock, SheetPin } from './schematic-hierarchy';
import { samePoint, wireRoute } from './wiring';

type Frame = Pick<SheetBlock, 'x' | 'y' | 'width' | 'height'>;
type PinPosition = Point & Pick<SheetPin, 'angle'>;
export type SheetPinRoute = { frame: Frame; from: PinPosition; to: PinPosition };

const grid = 1.27;
const tolerance = 1e-5;
const outward: Readonly<Record<number, Point>> = {
  0: { x: 1, y: 0 },
  90: { x: 0, y: -1 },
  180: { x: -1, y: 0 },
  270: { x: 0, y: 1 },
};

function frameOverlapsSegment(frame: Frame, a: Point, b: Point) {
  // Keep the new lead off the outline, allowing its endpoint to approach from outside.
  const [along, across] = a.x === b.x ? ['y', 'x'] as const : ['x', 'y'] as const;
  const extent = { x: frame.x + frame.width, y: frame.y + frame.height };
  return a[across] >= frame[across] - tolerance && a[across] <= extent[across] + tolerance &&
    Math.min(a[along], b[along]) < extent[along] - tolerance &&
    Math.max(a[along], b[along]) > frame[along] + tolerance;
}

function* outsideCandidates(start: Point, end: Point, frame: Frame) {
  yield wireRoute(start, end);
  yield wireRoute(start, end, true);
  for (const gap of [grid, 2 * grid, 4 * grid, 8 * grid, 16 * grid]) {
    const horizontal = [frame.x - gap, frame.x + frame.width + gap].map((x) => Number(fmt(x)));
    const vertical = [frame.y - gap, frame.y + frame.height + gap].map((y) => Number(fmt(y)));
    for (const x of horizontal)
      yield [start, { x, y: start.y }, { x, y: end.y }, end];
    for (const y of vertical)
      yield [start, { x: start.x, y }, { x: end.x, y }, end];
    for (const x of horizontal)
      for (const y of vertical) {
        yield [start, { x, y: start.y }, { x, y }, { x: end.x, y }, end];
        yield [start, { x: start.x, y }, { x, y }, { x, y: end.y }, end];
      }
  }
}

function tidyLead(points: Point[]) {
  const result: Point[] = [];
  for (const point of points) {
    const last = result.at(-1);
    if (last && samePoint(point, last)) continue;
    const previous = result.at(-2);
    if (last && previous) {
      const axis =
        previous.x === last.x && last.x === point.x ? 'y' :
        previous.y === last.y && last.y === point.y ? 'x' : null;
      if (axis) {
        if ((last[axis] - previous[axis]) * (point[axis] - last[axis]) < 0) return null;
        result.pop();
      }
    }
    result.push(point);
  }
  // Avoid doubling back across an earlier leg when a detour wraps a corner.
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

const routeLength = (points: Point[]) =>
  points.slice(1).reduce((length, point, index) =>
    length + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);

/** Rejoin the existing lead near its old pin before falling back to its fixed contact. */
export function routeSchematicSheetPinLead(
  { frame, from, to }: SheetPinRoute,
  contact: Point,
  clear: (points: Point[]) => boolean,
): Point[] | undefined {
  const normal = outward[to.angle];
  const pin = { x: to.x, y: to.y };
  const dx = contact.x - from.x;
  const dy = contact.y - from.y;
  const length = Math.hypot(dx, dy);
  const targets: { point: Point; tail: Point[] }[] = [{ point: contact, tail: [] }];
  // Retain a straight section of the original lead whenever it lies outside.
  if (length > tolerance && (dx === 0 || dy === 0)) {
    const joinRatio = Math.min(grid, length / 2) / length;
    const splice = {
      x: dx ? Number((from.x + joinRatio * dx).toFixed(8)) : from.x,
      y: dy ? Number((from.y + joinRatio * dy).toFixed(8)) : from.y,
    };
    if (!frameOverlapsSegment(frame, splice, contact))
      targets.unshift({ point: splice, tail: [contact] });
  }

  for (const { point, tail } of targets) {
    const candidates: { points: Point[]; length: number }[] = [];
    const offer = (candidate: Point[]) => {
      const points = tidyLead(candidate);
      if (points && points.length > 1 &&
        points.slice(1).every((b, index) => !frameOverlapsSegment(frame, points[index], b)))
        candidates.push({ points, length: routeLength(points) });
    };
    // A close contact can sit directly ahead of the pin within a grid step.
    if ((normal.x && point.y === to.y && (point.x - to.x) * normal.x > 0) ||
      (normal.y && point.x === to.x && (point.y - to.y) * normal.y > 0))
      offer([pin, point, ...tail]);
    for (const gap of [grid, grid / 2, 2 * grid]) {
      const exit = {
        x: normal.x ? Number(fmt(to.x + gap * normal.x)) : to.x,
        y: normal.y ? Number(fmt(to.y + gap * normal.y)) : to.y,
      };
      for (const candidate of outsideCandidates(exit, point, frame))
        offer([pin, ...candidate, ...tail]);
    }
    candidates.sort((a, b) => a.length - b.length || a.points.length - b.points.length);
    const accepted = candidates.find(({ points }) => clear(points));
    if (accepted) return accepted.points;
  }
}
