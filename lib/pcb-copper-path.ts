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
  | { start: Point; end: Point; trackId: string; width: number; plane?: Polygon }
  | { start: Point; end: Point; trackId?: never; plane: Polygon }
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

// A line can touch a concave corner or travel along an edge. Test every open
// interval between boundary crossings, including the edges of interior voids.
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
type Node = {
  point: Point;
  regions: Region[];
  edges: { node: Node; track?: Track; plane?: Polygon; layer: CopperLayer; overlap: boolean }[];
  padId?: string;
  viaId?: string;
  corner?: [Point, Point];
};
type Region = { layer: CopperLayer; boundary: Boundary; members: Node[]; polygon: Polygon };
type Arrival = {
  node: Node;
  from?: Arrival;
  region?: Region;
  edge?: Node['edges'][number];
  distance: number;
  length: number;
  offset: number;
  sheets: number;
};

function visible(region: Region, a: Point, b: Point) {
  const cuts = [0, 1];
  region.boundary.cuts(a, b, cuts);
  cuts.sort((x, y) => x - y);
  return cuts.every(
    (t, i) =>
      !i ||
      t - cuts[i - 1] < 1e-10 ||
      region.boundary.contains(interpolate(a, b, (t + cuts[i - 1]) / 2)),
  );
}

function describe(arrival: Arrival, areas: boolean) {
  const steps: CopperStep[] = [];
  const vias: { id: string; point: Point }[] = [];
  const throughPads: string[] = [];
  let current = arrival;
  while (current.from) {
    const { edge, region, from } = current;
    const start = from.node.point,
      end = current.node.point;
    const track = edge?.track;
    if (track && squaredDistance(start, end) > eps ** 2) {
      const last = steps.at(-1);
      if (
        last &&
        last.trackId === track.id &&
        last.plane === edge.plane &&
        squaredDistance(end, last.start) < eps ** 2
      )
        last.start = start;
      else
        steps.push({
          layer: track.layer,
          start,
          end,
          trackId: track.id,
          width: track.width,
          plane: edge.plane,
        });
    } else if (region && areas) {
      steps.push({ layer: region.layer, plane: region.polygon });
    } else if (region && squaredDistance(start, end) > eps ** 2) {
      steps.push({ layer: region.layer, start, end, plane: region.polygon });
    }
    const before = from.region?.layer ?? from.edge?.layer;
    const after = region?.layer ?? edge!.layer;
    // A land used only as a coincident junction should not light a spare pad.
    if (from.from && (before !== after || squaredDistance(from.from.node.point, end) > eps ** 2)) {
      if (from.node.viaId) vias.push({ id: from.node.viaId, point: from.node.point });
      if (from.node.padId) throughPads.push(from.node.padId);
    }
    current = from;
  }
  return {
    startPadId: current.node.padId!,
    endPadId: arrival.node.padId!,
    length: steps.some((s) => !s.start) ? undefined : arrival.distance,
    steps: steps.reverse(),
    vias,
    throughPads,
  };
}

// For tags each island is a single junction. Its contacts are at equal cost,
// so straight-line distance is not a lower bound and each island expands once.
// Net inspection still resolves visible segments around holes and clearances.
function shortest(
  sources: Node[],
  targets: Node[],
  spend: Spend,
  mode: 'routed' | 'overlap' | 'fill',
  areas: boolean,
) {
  const goals = new Set(targets);
  const expanded = new Set<Region>();
  const estimates = new Map<Node, number>();
  function estimate(n: Node) {
    if (areas) return 0;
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
    areas ? (a, b) => a.offset - b.offset || a.sheets - b.sheets : undefined,
  );
  for (const node of sources)
    queue.add({ node, distance: 0, length: estimate(node), offset: 0, sheets: 0 });
  const settled = new Set<Node>();
  let offers = 0;
  for (let here = queue.take(); here; here = queue.take()) {
    spend();
    const { node, from, region } = here;
    if (settled.has(node)) continue;
    if (!areas && from && region && !visible(region, from.node.point, node.point)) continue;
    if (goals.has(node)) return describe(here, areas);
    settled.add(node);
    const offer = (next: Node, edge?: Node['edges'][number], viaRegion?: Region) => {
      if (++offers > 150000) throw new Error('Too many candidate copper paths.');
      const interval = areas && viaRegion ? 0 : distance(node.point, next.point);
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
      if (!settled.has(edge.node)) offer(edge.node, edge);
    }
    if (!areas && mode !== 'fill') continue;
    for (const nextRegion of node.regions) {
      if (areas) {
        if (expanded.has(nextRegion)) continue;
        expanded.add(nextRegion);
      }
      spend(nextRegion.members.length);
      for (const next of nextRegion.members) {
        if (settled.has(next)) continue;
        if (!goals.has(next) && !next.corner && !next.edges.length && next.regions.length === 1)
          continue;
        // A non-tangent line to a corner can always be shortened.
        if (
          next.corner &&
          cross(node.point, next.point, next.corner[0]) *
            cross(node.point, next.point, next.corner[1]) <
            -eps
        )
          continue;
        if (
          node.corner &&
          cross(node.point, next.point, node.corner[0]) *
            cross(node.point, next.point, node.corner[1]) <
            -eps
        )
          continue;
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
  { track, plane, overlap = false }: { track?: Track; plane?: Polygon; overlap?: boolean } = {},
) {
  if (a === b) return;
  a.edges.push({ node: b, layer, track, plane, overlap });
  b.edges.push({ node: a, layer, track, plane, overlap });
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
  areas: boolean,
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
        if (point) join(land.node, cut(trace, point), layer);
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
        if (outline.contains(land.node.point)) {
          attach(region, land.node);
          return;
        }
        // Connect an off-center thermal spoke where it actually meets the pad.
        let nearest: Point | undefined;
        const consider = (p: Point) => {
          if (
            !nearest ||
            squaredDistance(p, land.node.point) < squaredDistance(nearest, land.node.point)
          )
            nearest = p;
        };
        for (const [start, end] of polygonEdges(land.shape)) {
          if (outline.contains(start)) consider(start);
          const touch = outline.nearestContact({ start, end, width: 0 });
          if (touch) consider(touch[1]);
        }
        if (nearest && areas) {
          attach(region, land.node);
        } else if (nearest) {
          const n = vertex(nearest);
          join(land.node, n, layer);
          attach(region, n);
        }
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
          if (touch && areas) {
            attach(region, cut(trace, touch[0]));
          } else if (touch) {
            const n = vertex(touch[1]);
            join(cut(trace, touch[0]), n, layer);
            attach(region, n);
          }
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
      if (areas && cover) {
        attach(cover, a);
        attach(cover, b);
      } else join(a, b, layer, { track, plane: cover?.polygon });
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
  fillMode: 'areas' | 'paths',
) {
  const areas = fillMode === 'areas' && fills.size > 0;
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
    wireTraces(layer, lands, traces, regions, spend, areas);
    if (areas) continue;
    for (const region of regions) {
      if (!region.members.length) continue;
      const polygon = region.polygon;
      for (const ring of [polygon.outer, ...polygon.holes]) {
        const area = ring.reduce(
          (sum, p, i) =>
            sum + p.x * ring[(i + 1) % ring.length].y - p.y * ring[(i + 1) % ring.length].x,
          0,
        );
        const sign = (ring === polygon.outer ? 1 : -1) * Math.sign(area);
        for (let i = 0; i < ring.length; i++) {
          const a = ring[(i + ring.length - 1) % ring.length],
            b = ring[i],
            c = ring[(i + 1) % ring.length];
          if (sign * cross(a, b, c) < 0)
            region.members.push({ point: b, corner: [a, c], regions: [region], edges: [] });
        }
      }
    }
  }
  return (start: string[], end: string[]) => {
    const sources = start.map((id) => pads.get(id)!);
    const targets = end.map((id) => pads.get(id)!);
    const path =
      shortest(sources, targets, spend, 'routed', areas) ??
      shortest(sources, targets, spend, 'overlap', areas) ??
      (!areas && fills.size ? shortest(sources, targets, spend, 'fill', false) : undefined);
    if (!path) throw new Error('A connected path could not be resolved at polygon precision.');
    return path;
  };
}
