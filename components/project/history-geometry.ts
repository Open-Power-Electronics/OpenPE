import type { Circuit, Point } from '../../lib/circuit';
import type { PCB } from '../../lib/pcb/board';
import { movePhase, travel } from './history-playback';

type Shape = { id: string } & Point;
type Lead = { id: string; a: Point; b: Point; width: number };
type Movement = { dx: number; dy: number };
type Route = { old?: Lead; next?: Lead; start: number; end: number };
type Document = Circuit | PCB;

function items(document: Document) {
  const anchors: Shape[] =
    'parts' in document
      ? [...document.parts, ...document.labels, ...document.junctions]
      : [...document.footprints, ...document.vias];
  const leads: Lead[] =
    'parts' in document
      ? document.wires.map(({ id, a, b }) => ({ id, a, b, width: 0 }))
      : document.tracks.map(({ id, start, end, width }) => ({ id, a: start, b: end, width }));
  return { anchors, leads };
}

const difference = (a: Point, b: Point) => a.x !== b.x || a.y !== b.y;

// Follow each leg in the stored order. Native segments may have either
// orientation. A disjoint run gets a pen-up move, never a joining stroke.
function schedule(routes: Route[], from: number, to: number) {
  const lengths = routes.map((route, i) => {
    const lead = (route.next ?? route.old)!;
    const previous = routes[i - 1];
    const last = previous?.next ?? previous?.old;
    const following = routes[i + 1];
    const next = following?.next ?? following?.old;
    const reverse = last
      ? !difference(last.b, lead.b)
      : next &&
        difference(lead.b, next.a) &&
        difference(lead.b, next.b) &&
        (!difference(lead.a, next.a) || !difference(lead.a, next.b));
    if (reverse) {
      const flipped = { ...lead, a: lead.b, b: lead.a };
      if (route.next) route.next = flipped;
      else route.old = flipped;
    }
    return Math.hypot(lead.b.x - lead.a.x, lead.b.y - lead.a.y);
  });
  const total = lengths.reduce((sum, n) => sum + n, 0);
  const pause = Math.min(0.06, ((to - from) * 0.25) / Math.max(1, routes.length - 1));
  const run = to - from - pause * (routes.length - 1);
  // Reserve some time for very short legs so the bend remains visible.
  let start = from;
  for (const [i, route] of routes.entries()) {
    const weight = total ? (0.8 * lengths[i]) / total + 0.2 / routes.length : 1 / routes.length;
    route.start = start;
    route.end = i === routes.length - 1 ? to : start + run * weight;
    start = route.end + pause;
  }
}

// The drawing uses IDs from accepted snapshots. The motion plan contains no
// edited project and cannot be fed back to connectivity, undo or restore.
export function planMotion(
  before: Document | undefined,
  after: Document | undefined,
  changes: ReadonlyMap<string, string>,
) {
  if (!before || !after || !changes.size || changes.size > 256) return;
  const old = items(before),
    next = items(after);
  const moves = new Map<string, Movement>();
  const from = new Map(old.anchors.map((item) => [item.id, item]));
  for (const item of next.anchors) {
    if (!changes.has(item.id)) continue;
    const origin = from.get(item.id);
    if (!origin || !difference(item, origin)) continue;
    moves.set(item.id, { dx: origin.x - item.x, dy: origin.y - item.y });
  }

  const routes = new Map<string, Route>();
  const previous = new Map(old.leads.map((lead) => [lead.id, lead]));
  const added: Route[] = [],
    removed: Route[] = [];
  for (const lead of next.leads) {
    if (!changes.has(lead.id)) continue;
    const initial = previous.get(lead.id);
    previous.delete(lead.id);
    if (initial && !difference(lead.a, initial.a) && !difference(lead.b, initial.b)) continue;
    const route = { old: initial, next: lead, start: 0, end: 1 };
    routes.set(lead.id, route);
    if (!initial) added.push(route);
  }
  for (const lead of previous.values()) {
    if (changes.get(lead.id) !== 'removed') continue;
    const route = { old: { ...lead, a: lead.b, b: lead.a }, start: 0, end: 1 };
    routes.set(lead.id, route);
    removed.push(route);
  }
  removed.reverse();
  schedule(removed, 0.2, added.length ? 0.39 : 0.84);
  schedule(added, removed.length ? 0.49 : 0.2, 0.84);

  function lineAt(route: Route, progress: number) {
    const { old, next, start, end } = route;
    if (old && next) {
      const f = travel(progress);
      return { a: between(old.a, next.a, f), b: between(old.b, next.b, f) };
    }
    const lead = (next ?? old)!;
    const fraction = travel(progress, start, end);
    if (next ? fraction === 0 : fraction === 1) return;
    const tip = between(lead.a, lead.b, fraction);
    return next ? { a: lead.a, b: tip } : { a: lead.b, b: tip };
  }
  function phase(progress: number) {
    if (progress === 1) return 'Done';
    if (moves.size) return movePhase(progress);
    for (const legs of [removed, added]) {
      if (!legs.length || progress > legs[legs.length - 1].end) continue;
      const i = legs.findIndex((leg) => progress <= leg.end);
      if (progress < legs[i].start) return i ? 'Next segment' : 'Ready';
      return (legs === removed ? 'Removing ' : 'Drawing ') + (i + 1) + '/' + legs.length;
    }
    return added.length || removed.length ? 'Finishing' : 'Updating';
  }

  return { moves, routes, lineAt, phase };
}

function between(a: Point, b: Point, t: number) {
  if (t === 0) return a;
  if (t === 1) return b;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
