import type { Point } from './circuit';
import type { CopperLayer, PCB } from './pcb';
import {
  edgeBounds,
  makeBoundsIndex,
  polygonEdges,
  queryBoundsIndex,
  squaredDistance,
  segmentDistance,
  trackTouchesPolygon,
  insidePolygon,
} from './pcb-collision';
import { padCopperLayers } from './pcb-connectivity';
import { closestTrackPoints, padPosition, projectPointToTrack } from './pcb-layout';
import { borrowPCBPadOutline } from './pcb-pad-contour';
import { PCBPathQueue } from './pcb-path-queue';
import { circlePolygon, unionCopperPolygons, type Polygon } from './pcb-polygons';

type Track = PCB['tracks'][number];
export type CopperStep = { layer: CopperLayer } & (
  | { start: Point; end: Point; trackId: string; width: number; plane?: never }
  | { start?: never; end?: never; trackId?: never; plane: Polygon }
);
type Spend = (units?: number) => void;
const eps = 1e-8;
const distance = (a: Point, b: Point) => Math.sqrt(squaredDistance(a, b));
const cross = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const interpolate = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

// Split traces wherever they cross the fill boundary, including interior voids.
function boundary(polygon: Polygon, spend: Spend) {
  const edges = polygonEdges(polygon).map((pair) => ({ ...edgeBounds(pair), pair }));
  spend(edges.length * Math.ceil(Math.log2(edges.length + 1)));
  const index = makeBoundsIndex(edges);
  function contains(p: Point) {
    let inside = false,
      onEdge = false;
    queryBoundsIndex(
      index,
      { minX: p.x, minY: p.y, maxX: index.maxX, maxY: p.y },
      eps,
      ({ pair: [a, b], minX, maxX }) => {
        if (p.x >= minX - eps && p.x <= maxX + eps && Math.abs(cross(a, b, p)) <= eps)
          onEdge = true;
        if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y))
          inside = !inside;
      },
      spend,
    );
    return onEdge || inside;
  }
  function cuts(a: Point, b: Point, points: number[]) {
    const length = squaredDistance(a, b);
    if (!length) return;
    queryBoundsIndex(
      index,
      edgeBounds([a, b]),
      eps,
      ({ pair: [c, d] }) => {
        const u = cross(a, b, c),
          v = cross(a, b, d);
        if ((u > eps && v > eps) || (u < -eps && v < -eps)) return;
        if (Math.abs(u - v) <= eps) {
          for (const p of [c, d]) {
            const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length;
            if (t > 0 && t < 1) points.push(t);
          }
        } else {
          const t = cross(c, d, a) / (v - u);
          if (t > 0 && t < 1) points.push(t);
        }
      },
      spend,
    );
  }
  function nearestContact(track: Pick<Track, 'start' | 'end' | 'width'>) {
    let best: [Point, Point] | undefined;
    let limit = (track.width / 2 + 0.000001) ** 2;
    queryBoundsIndex(
      index,
      edgeBounds([track.start, track.end]),
      track.width / 2 + 0.000001,
      ({ pair: [start, end] }) => {
        const d = segmentDistance(track.start, track.end, start, end);
        if (d <= limit) {
          limit = d;
          best = closestTrackPoints(track, { start, end });
        }
      },
      spend,
    );
    return best;
  }
  return { contains, cuts, nearestContact, bounds: index };
}
type Boundary = ReturnType<typeof boundary>;
type Edge = { node: Node; track?: Track; layer: CopperLayer; overlap: boolean; cover?: Region };
type Node = {
  point: Point;
  regions: Region[];
  edges: Edge[];
  covered?: Edge[];
  padId?: string;
  viaId?: string;
};
type Region = { layer: CopperLayer; boundary: Boundary; members: Node[]; polygon: Polygon };
type Arrival = {
  node: Node;
  from?: Arrival;
  region?: Region;
  edge?: Edge;
  distance: number;
  length: number;
  offset: number;
  sheets: number;
};

function describe(arrival: Arrival, spend: Spend) {
  const steps: CopperStep[] = [];
  const vias: { id: string; point: Point }[] = [];
  const throughPads: string[] = [];
  let last: CopperStep | undefined;
  function stroke(track: Track, start: Point, end: Point) {
    if (squaredDistance(start, end) <= eps ** 2) return;
    if (last && last.trackId === track.id && squaredDistance(end, last.start) < eps ** 2)
      last.start = start;
    else {
      last = { layer: track.layer, start, end, trackId: track.id, width: track.width };
      steps.push(last);
    }
  }
  function contact(from: Arrival, end: Point, after: CopperLayer) {
    const before = from.region?.layer ?? from.edge?.layer;
    // A land used only as a coincident junction should not light a spare pad.
    if (from.from && (before !== after || squaredDistance(from.from.node.point, end) > eps ** 2)) {
      if (from.node.viaId) vias.push({ id: from.node.viaId, point: from.node.point });
      if (from.node.padId) throughPads.push(from.node.padId);
    }
  }
  let current = arrival;
  let outgoing: Track | undefined;
  while (current.from) {
    const { edge, region, from } = current;
    const start = from.node.point,
      end = current.node.point;
    if (edge?.track) stroke(edge.track, start, end);
    if (region) {
      // The sheet has already selected its two contacts. Recover real copper
      // between them without changing the terminal tree or charging sheet length.
      const route = routedPath([from.node], [current.node], spend, region);
      if (route) {
        for (let at = route; at.from; at = at.from) {
          if (at.edge?.track) stroke(at.edge.track, at.from.node.point, at.node.point);
          contact(at.from, at.node.point, region.layer);
        }
      } else {
        // A pour alone may bridge the ends of two traces. Only extend those
        // native segments inside this sheet, never draw a line across the gap.
        if (outgoing) stroke(outgoing, continuation(current.node, outgoing, region, spend), end);
        const incoming = from.edge?.track;
        if (incoming) stroke(incoming, start, continuation(from.node, incoming, region, spend));
      }
      steps.push({ layer: region.layer, plane: region.polygon });
    }
    contact(from, end, region?.layer ?? edge!.layer);
    outgoing = edge?.track;
    current = from;
  }
  return {
    startPadId: current.node.padId!,
    endPadId: arrival.node.padId!,
    length: arrival.sheets ? undefined : arrival.distance,
    steps: steps.reverse(),
    vias,
    throughPads,
  };
}

function continuation(start: Node, track: Track, region: Region, spend: Spend) {
  let here = start,
    previous: Node | undefined;
  while (here.covered) {
    spend(here.covered.length);
    const next = here.covered.find(
      (e) => e.cover === region && e.track === track && e.node !== previous,
    );
    if (!next) break;
    previous = here;
    here = next.node;
  }
  return here.point;
}

type Scope = 'traces' | 'board' | Region;
function routedPath(sources: Node[], targets: Node[], spend: Spend, scope: Scope) {
  return (
    shortest(sources, targets, spend, 'routed', scope) ??
    shortest(sources, targets, spend, 'overlap', scope)
  );
}

// Each connected sheet is one junction in the board search. For the trace
// search inside one sheet there are no free transfers across its surface.
function shortest(
  sources: Node[],
  targets: Node[],
  spend: Spend,
  mode: 'routed' | 'overlap',
  scope: Scope,
) {
  const within = typeof scope === 'object' ? scope : undefined;
  const goals = new Set(targets);
  const expanded = new Set<Region>();
  const estimates = new Map<Node, number>();
  function estimate(n: Node) {
    if (scope === 'board') return 0;
    let best = estimates.get(n);
    if (best !== undefined) return best;
    spend(targets.length);
    best = Infinity;
    for (const target of targets) best = Math.min(best, distance(n.point, target.point));
    estimates.set(n, best);
    return best;
  }
  // On equal cost prefer real trace intervals over land offsets, then avoid
  // unnecessary transitions through other sheets on the same net.
  const queue = new PCBPathQueue<Arrival>(
    scope === 'traces' ? undefined : (a, b) => a.offset - b.offset || a.sheets - b.sheets,
  );
  for (const node of sources)
    queue.add({ node, distance: 0, length: estimate(node), offset: 0, sheets: 0 });
  const settled = new Set<Node>();
  let offers = 0;
  for (let here = queue.take(); here; here = queue.take()) {
    spend();
    const { node } = here;
    if (settled.has(node)) continue;
    if (goals.has(node)) return here;
    settled.add(node);
    const offer = (next: Node, edge?: Edge, viaRegion?: Region) => {
      if (++offers > 150000) throw new Error('Too many candidate copper paths.');
      const interval = viaRegion ? 0 : distance(node.point, next.point);
      const d = here.distance + interval;
      queue.add({
        node: next,
        from: here,
        edge,
        region: viaRegion,
        distance: d,
        length: d + estimate(next),
        offset: here.offset + (edge?.track ? 0 : interval),
        sheets: here.sheets + (viaRegion ? 1 : 0),
      });
    };
    spend(node.edges.length);
    for (const edge of node.edges) {
      if (mode === 'routed' && edge.overlap) continue;
      if (within) {
        // Keep land-to-trace contacts and routed junctions. Overlapping lands
        // alone (e.g. a via in a pad) must not bypass a real trace in the pour.
        if (edge.layer !== within.layer || !edge.node.regions.includes(within)) continue;
        if ((node.viaId || node.padId) && (edge.node.viaId || edge.node.padId)) continue;
      }
      if (!settled.has(edge.node)) offer(edge.node, edge);
    }
    if (within) {
      spend(node.covered?.length ?? 0);
      for (const edge of node.covered ?? [])
        if (edge.cover === within && !settled.has(edge.node)) offer(edge.node, edge);
      continue;
    }
    for (const nextRegion of node.regions) {
      if (expanded.has(nextRegion)) continue;
      expanded.add(nextRegion);
      spend(nextRegion.members.length);
      for (const next of nextRegion.members) {
        if (settled.has(next)) continue;
        if (!goals.has(next) && !next.edges.length && next.regions.length === 1) continue;
        offer(next, undefined, nextRegion);
      }
    }
  }
}

export type CopperPath = ReturnType<typeof describe>;

function vertex(point: Point): Node {
  return { point, regions: [], edges: [] };
}
function join(
  a: Node,
  b: Node,
  layer: CopperLayer,
  { track, overlap = false, cover }: { track?: Track; overlap?: boolean; cover?: Region } = {},
) {
  if (a === b) return;
  const left = cover ? (a.covered ??= []) : a.edges;
  const right = cover ? (b.covered ??= []) : b.edges;
  left.push({ node: b, layer, track, overlap, cover });
  right.push({ node: a, layer, track, overlap, cover });
}

type Land = { node: Node; shape: Polygon };
type Trace = { track: Track; cuts: Node[] };
function cut(trace: Trace, point: Point) {
  const node = vertex(point);
  trace.cuts.push(node);
  return node;
}

// A wide track can enter a land off-center. Connect at an actual point of
// contact and leave the pad-to-centerline offset out of the painted trace.
function contact(track: Track, land: Land & { outline: Boundary }, spend: Spend) {
  const point = projectPointToTrack(track, land.node.point);
  if (trackTouchesPolygon({ ...track, start: point, end: point }, land.shape, spend)) return point;
  if (!trackTouchesPolygon(track, land.shape, spend)) return;
  return land.outline.nearestContact(track)?.[0];
}

function wireTraces(
  layer: CopperLayer,
  lands: Land[],
  traces: Trace[],
  regions: Region[],
  spend: Spend,
) {
  const items = traces.map((trace, i) => {
    const { start, end, width } = trace.track;
    const b = edgeBounds([start, end]);
    return {
      ...trace,
      i,
      minX: b.minX - width / 2,
      minY: b.minY - width / 2,
      maxX: b.maxX + width / 2,
      maxY: b.maxY + width / 2,
    };
  });
  spend(items.length * Math.ceil(Math.log2(items.length + 1)));
  const index = makeBoundsIndex(items);
  for (const trace of items) {
    queryBoundsIndex(
      index,
      trace,
      0.000001,
      (other) => {
        if (other.i <= trace.i) return;
        const a = trace.track,
          b = other.track;
        if (
          segmentDistance(a.start, a.end, b.start, b.end) >
          ((a.width + b.width) / 2 + 0.000001) ** 2
        )
          return;
        const [left, right] = closestTrackPoints(a, b);
        // Overlapping end caps must not bypass a native chamfer or bend.
        join(cut(trace, left), cut(other, right), layer, {
          overlap: squaredDistance(left, right) > 1e-12,
        });
      },
      spend,
    );
  }
  const contacts = lands.map((land, i) => {
    const outline = boundary(land.shape, spend);
    const { minX, minY, maxX, maxY } = outline.bounds;
    return { ...land, i, outline, minX, minY, maxX, maxY };
  });
  spend(contacts.length * Math.ceil(Math.log2(contacts.length + 1)));
  const landIndex = makeBoundsIndex(contacts);
  for (const land of contacts) {
    queryBoundsIndex(
      index,
      land.outline.bounds,
      0.000001,
      (trace) => {
        const point = contact(trace.track, land, spend);
        // A grazing stroke must not hide a routed elbow into the pad.
        if (point)
          join(land.node, cut(trace, point), layer, { overlap: !land.outline.contains(point) });
      },
      spend,
    );
    queryBoundsIndex(
      landIndex,
      land,
      0.000001,
      (other) => {
        if (other.i <= land.i) return;
        if (
          insidePolygon(land.shape.outer[0], other.shape, spend) ||
          insidePolygon(other.shape.outer[0], land.shape, spend) ||
          polygonEdges(land.shape).some(([start, end]) =>
            other.outline.nearestContact({ start, end, width: 0 }),
          )
        )
          join(land.node, other.node, layer);
      },
      spend,
    );
  }
  function attach(region: Region, n: Node) {
    if (n.regions.includes(region)) return;
    n.regions.push(region);
    region.members.push(n);
  }
  for (const region of regions) {
    const outline = region.boundary;
    queryBoundsIndex(
      landIndex,
      outline.bounds,
      0.000001,
      (land) => {
        // An off-center thermal spoke can meet the land only at its edge.
        if (
          outline.contains(land.node.point) ||
          polygonEdges(land.shape).some(
            ([start, end]) =>
              outline.contains(start) || outline.nearestContact({ start, end, width: 0 }),
          )
        )
          attach(region, land.node);
      },
      spend,
    );
    queryBoundsIndex(
      index,
      outline.bounds,
      0.000001,
      (trace) => {
        const { start, end } = trace.track;
        const points = [0, 1];
        outline.cuts(start, end, points);
        let connected = false;
        for (const t of new Set(points)) {
          const p = interpolate(start, end, t);
          if (!outline.contains(p)) continue;
          connected = true;
          attach(region, cut(trace, p));
        }
        if (!connected) {
          const touch = outline.nearestContact(trace.track);
          if (touch) attach(region, cut(trace, touch[0]));
        }
      },
      spend,
    );
  }
  for (const { track, cuts } of traces) {
    spend(cuts.length * Math.ceil(Math.log2(cuts.length + 1)));
    cuts.sort(
      (a, b) => squaredDistance(track.start, a.point) - squaredDistance(track.start, b.point),
    );
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1],
        b = cuts[i];
      const mid = interpolate(a.point, b.point, 0.5);
      spend(regions.length);
      // Cuts already split traces at the fill boundaries. Reuse the same island
      // object for every interval so the worker and both views share one contour.
      const cover = regions.find((r) => r.boundary.contains(mid));
      if (cover) {
        attach(cover, a);
        attach(cover, b);
      }
      join(a, b, layer, { track, cover });
    }
  }
}

/** A single net's accepted copper, private to this visualization request.
 * Plated holes are represented by their land and a zero-length center transfer. */
export function copperPathFinder(
  board: PCB,
  netId: string,
  fills: Map<string, Polygon[]>,
  spend: Spend,
) {
  const scope = fills.size ? 'board' : 'traces';
  const pads = new Map<string, Node>();
  const layers = new Map(
    board.layers.map((layer) => [layer, { lands: [] as Land[], traces: [] as Trace[] }]),
  );
  for (const f of board.footprints)
    for (const pad of f.pads) {
      spend();
      if (pad.netId !== netId) continue;
      const copper = padCopperLayers(board, f, pad);
      if (!copper.length) continue;
      if (copper.length > 1 && (pad.type !== 'thru_hole' || !pad.drill))
        throw new Error('Ambiguous pad layer transition.');
      const node = vertex(padPosition(f, pad));
      node.padId = pad.id;
      pads.set(pad.id, node);
      const shape = borrowPCBPadOutline(f, pad);
      for (const layer of copper) layers.get(layer)!.lands.push({ shape, node });
    }
  for (const via of board.vias) {
    spend();
    if (via.netId !== netId) continue;
    const node = vertex({ x: via.x, y: via.y });
    node.viaId = via.id;
    const shape = { outer: circlePolygon(via, via.diameter / 2), holes: [] };
    for (const layer of board.layers) layers.get(layer)!.lands.push({ shape, node });
  }
  for (const track of board.tracks) {
    spend();
    if (track.netId === netId) layers.get(track.layer)!.traces.push({ track, cuts: [] });
  }
  for (const [layer, { lands, traces }] of layers) {
    const planes = fills.get(layer) ?? [];
    for (const shape of planes)
      spend(shape.outer.length + shape.holes.reduce((n, h) => n + h.length, 0));
    const regions = unionCopperPolygons(planes).map((polygon) => ({
      layer,
      boundary: boundary(polygon, spend),
      members: [] as Node[],
      polygon,
    }));
    wireTraces(layer, lands, traces, regions, spend);
  }
  return (start: string[], end: string[]) => {
    const sources = start.map((id) => pads.get(id)!);
    const targets = end.map((id) => pads.get(id)!);
    const path = routedPath(sources, targets, spend, scope);
    if (!path) throw new Error('A connected path could not be resolved at polygon precision.');
    return describe(path, spend);
  };
}
