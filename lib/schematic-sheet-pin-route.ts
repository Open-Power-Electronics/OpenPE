import { fmt, type Point } from './circuit';
import type { SheetBlock, SheetPin } from './schematic-hierarchy';
import { orthogonalRouteCost, tidyOrthogonalRoute, wireRoute } from './wiring';

type Frame = Pick<SheetBlock, 'x' | 'y' | 'width' | 'height'>;
type PinPosition = Point & Pick<SheetPin, 'angle'>;
export type SheetPinRoute = {
  frame: Frame;
  from: PinPosition;
  to: PinPosition;
  keepBends?: boolean;
};

const grid = 1.27;
const tolerance = 1e-5;
const outward: Readonly<Record<number, Point>> = {
  0: { x: 1, y: 0 },
  90: { x: 0, y: -1 },
  180: { x: -1, y: 0 },
  270: { x: 0, y: 1 },
};

function sheetPinLeadIsOutward(pin: PinPosition, point: Point) {
  const normal = outward[pin.angle];
  return normal.x
    ? point.y === pin.y && (point.x - pin.x) * normal.x > 0
    : point.x === pin.x && (point.y - pin.y) * normal.y > 0;
}

function frameOverlapsSegment(frame: Frame, a: Point, b: Point) {
  // Keep the new lead off the outline, allowing its endpoint to approach from outside.
  const [along, across] = a.x === b.x ? ['y', 'x'] as const : ['x', 'y'] as const;
  const extent = { x: frame.x + frame.width, y: frame.y + frame.height };
  return a[across] >= frame[across] - tolerance && a[across] <= extent[across] + tolerance &&
    Math.min(a[along], b[along]) < extent[along] - tolerance &&
    Math.max(a[along], b[along]) > frame[along] + tolerance;
}

export function sheetPinLeadClearsFrame({ frame, to }: SheetPinRoute, points: Point[]) {
  return points.length > 1 && sheetPinLeadIsOutward(to, points[1]) &&
    points.slice(1).every((point, index) => !frameOverlapsSegment(frame, points[index], point));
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

/** Compare routes to the fixed contact and to a retained tail on the old lead. */
export function routeSchematicSheetPinLead(
  request: SheetPinRoute,
  contact: Point,
  clear: (points: Point[]) => boolean,
): Point[] | undefined {
  const { frame, from, to } = request;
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

  const candidates: { points: Point[]; cost: number }[] = [];
  const seen = new Set<string>();
  const offer = (candidate: Point[]) => {
    const points = tidyOrthogonalRoute(candidate);
    if (!points || !sheetPinLeadClearsFrame(request, points)) return;
    const key = points.map(({ x, y }) => `${x},${y}`).join(';');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ points, cost: orthogonalRouteCost(points, grid) });
  };
  for (const { point, tail } of targets) {
    offer([...wireRoute(pin, point, normal.y !== 0), ...tail]);
    for (const gap of [grid, grid / 2, 2 * grid]) {
      const exit = {
        x: normal.x ? Number(fmt(to.x + gap * normal.x)) : to.x,
        y: normal.y ? Number(fmt(to.y + gap * normal.y)) : to.y,
      };
      for (const candidate of outsideCandidates(exit, point, frame))
        offer([pin, ...candidate, ...tail]);
    }
  }
  candidates.sort((a, b) => a.cost - b.cost || a.points.length - b.points.length);
  return candidates.find(({ points }) => clear(points))?.points;
}
