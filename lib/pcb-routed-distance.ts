import type { Point } from './circuit';
import type { Footprint, Pad, PCB } from './pcb';
import {
  insidePolygon,
  makeBoundsIndex,
  queryBoundsIndex,
  segmentDistance,
  squaredDistance,
  type GeometryBounds,
} from './pcb-collision';
import { padCopperLayers } from './pcb-connectivity';
import { pcbArc, pcbArcBoundsPoints } from './pcb-geometry';
import { padPosition } from './pcb-layout';
import { borrowPCBPadCopperContour } from './pcb-pad-contour';
import { pcbViaLayerSections } from './pcb-padstack';
import { circlePolygon, pcbPadCopperPolygonTolerance, type Polygon } from './pcb-polygons';

type Track = PCB['tracks'][number] & { mid?: Point };
type Layer = Track['layer'];
type Arc = NonNullable<ReturnType<typeof pcbArc>>;
type Cut = { at: number; node: number };
type Trace = Track &
  GeometryBounds & {
    arc: Arc | null;
    length: number;
    chords: Point[];
    cuts: Cut[];
    index: number;
  };
type Land = GeometryBounds & {
  node: number;
  center: Point;
  polygon: Polygon;
  tolerance: number;
};
type Edge = { node: number; length: number };
type NetGraph = { edges: Edge[][]; terminals: Map<string, number> };
type NetInput = {
  tracks: Track[];
  pads: { footprint: Footprint; pad: Pad }[];
  vias: PCB['vias'];
};
type Unavailable = { reason: string };
type Result = { distanceMm: number } | Unavailable;
type Spend = (units?: number) => void;

const coordinateTolerance = 0.000001;
const curveTolerance = 0.001;
const tau = 2 * Math.PI;
const workLimit = Symbol('routed distance work limit');
const unsupported = Symbol('unmeasurable copper geometry');
const noRoute = 'No existing trace path connects distinct same-net pads.';
const limited = 'The routed distance exceeds the trace analysis work limit.';
const unmeasurable = 'The routed distance includes unsupported or ambiguous copper contacts.';

const clamp = (parameter: number) => Math.min(1, Math.max(0, parameter));
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

function bounds(points: Point[], margin = 0): GeometryBounds {
  return points.reduce(
    (box, point) => ({
      minX: Math.min(box.minX, point.x - margin),
      minY: Math.min(box.minY, point.y - margin),
      maxX: Math.max(box.maxX, point.x + margin),
      maxY: Math.max(box.maxY, point.y + margin),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
}

function tracePoint(trace: Pick<Trace, 'arc' | 'start' | 'end'>, at: number): Point {
  if (at === 0) return trace.start;
  if (at === 1) return trace.end;
  const arc = trace.arc;
  if (arc) {
    const angle = arc.start + at * arc.delta;
    return {
      x: arc.center.x + arc.radius * Math.cos(angle),
      y: arc.center.y + arc.radius * Math.sin(angle),
    };
  }
  return {
    x: trace.start.x + at * (trace.end.x - trace.start.x),
    y: trace.start.y + at * (trace.end.y - trace.start.y),
  };
}

function closestParameter(trace: Trace, point: Point): number {
  const arc = trace.arc;
  if (!arc) {
    const direction = subtract(trace.end, trace.start);
    return clamp(dot(subtract(point, trace.start), direction) / (trace.length * trace.length));
  }
  if (squaredDistance(point, trace.start) <= coordinateTolerance ** 2) return 0;
  if (squaredDistance(point, trace.end) <= coordinateTolerance ** 2) return 1;
  const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x);
  const sweep = (Math.sign(arc.delta) * (angle - arc.start) + 2 * tau) % tau;
  if (sweep <= Math.abs(arc.delta)) return sweep / Math.abs(arc.delta);
  return squaredDistance(trace.start, point) < squaredDistance(trace.end, point) ? 0 : 1;
}

function circleLineIntersections(circle: Arc, segment: Trace): Point[] {
  const direction = subtract(segment.end, segment.start);
  const toCenter = subtract(circle.center, segment.start);
  const closest = dot(toCenter, direction) / (segment.length * segment.length);
  const normalDistance = cross(toCenter, direction) / segment.length;
  const spanSquared =
    (circle.radius - Math.abs(normalDistance)) * (circle.radius + Math.abs(normalDistance));
  if (spanSquared < -(coordinateTolerance * coordinateTolerance)) return [];
  const span = Math.sqrt(Math.max(0, spanSquared)) / segment.length;
  return [closest - span, closest + span]
    .filter((at) => at >= 0 && at <= 1)
    .map((at) => tracePoint(segment, at));
}

function centerlineIntersections(a: Trace, b: Trace): Point[] {
  if (a.arc && b.arc) {
    const direction = subtract(b.arc.center, a.arc.center);
    const distance = Math.hypot(direction.x, direction.y);
    if (!(distance > coordinateTolerance)) return [];
    const aRadius = a.arc.radius;
    const bRadius = b.arc.radius;
    if (distance > aRadius + bRadius || distance < Math.abs(aRadius - bRadius)) return [];
    const along = ((aRadius - bRadius) * (aRadius + bRadius) + distance ** 2) / (2 * distance);
    const across = Math.sqrt(Math.max(0, (aRadius - along) * (aRadius + along)));
    const x = direction.x / distance;
    const y = direction.y / distance;
    return [
      { x: a.arc.center.x + along * x + across * y, y: a.arc.center.y + along * y - across * x },
      { x: a.arc.center.x + along * x - across * y, y: a.arc.center.y + along * y + across * x },
    ];
  }
  if (a.arc) return circleLineIntersections(a.arc, b);
  if (b.arc) return circleLineIntersections(b.arc, a);
  const first = subtract(a.end, a.start);
  const second = subtract(b.end, b.start);
  const determinant = cross(first, second);
  if (!determinant) return [];
  const at = cross(subtract(b.start, a.start), second) / determinant;
  return at >= 0 && at <= 1 ? [tracePoint(a, at)] : [];
}

function touchesTraces(a: Trace, b: Trace, spend: Spend): boolean {
  const radius =
    (a.width + b.width) / 2 +
    (a.arc ? curveTolerance : 0) +
    (b.arc ? curveTolerance : 0) +
    coordinateTolerance;
  for (let i = 1; i < a.chords.length; i++) {
    const start = a.chords[i - 1];
    const end = a.chords[i];
    for (let j = 1; j < b.chords.length; j++) {
      spend();
      if (segmentDistance(start, end, b.chords[j - 1], b.chords[j]) <= radius ** 2) return true;
    }
  }
  return false;
}

function touchesLand(a: Point, b: Point, land: Land, radius: number, spend: Spend): boolean {
  if (radius < 0) return false;
  if (insidePolygon(a, land.polygon, spend) || insidePolygon(b, land.polygon, spend)) return true;
  for (const ring of [land.polygon.outer, ...land.polygon.holes]) {
    for (let i = 0; i < ring.length; i++) {
      spend();
      if (segmentDistance(a, b, ring[i], ring[(i + 1) % ring.length]) <= radius ** 2) return true;
    }
  }
  return false;
}

function landContact(trace: Trace, land: Land, spend: Spend): number | undefined {
  const nearest = closestParameter(trace, land.center);
  const radius = trace.width / 2;
  const tolerance = land.tolerance;
  // Use the projected anchor or a native endpoint that actually touches its land.
  const point = tracePoint(trace, nearest);
  if (touchesLand(point, point, land, radius - tolerance, spend)) return nearest;
  // A plated drill can contain the anchor center. Its trace still needs to reach copper.
  const centeredOnBore =
    land.polygon.holes.length > 0 &&
    squaredDistance(land.center, point) <= coordinateTolerance ** 2;
  if (!centeredOnBore) {
    for (const endpoint of [0, 1]) {
      const end = tracePoint(trace, endpoint);
      if (touchesLand(end, end, land, radius - tolerance, spend)) return endpoint;
    }
  }
  const chordTolerance = tolerance + (trace.arc ? curveTolerance : 0);
  let possibleContact = false;
  for (let i = 1; i < trace.chords.length; i++) {
    const a = trace.chords[i - 1];
    const b = trace.chords[i];
    if (centeredOnBore && touchesLand(a, b, land, radius - chordTolerance, spend)) return nearest;
    possibleContact ||= touchesLand(a, b, land, radius + chordTolerance, spend);
  }
  if (possibleContact) throw unsupported;
  return undefined;
}

function prepareGraph(board: PCB, net: NetInput, spend: Spend): NetGraph {
  const edges: Edge[][] = [];
  const terminals = new Map<string, number>();
  const newNode = () => {
    spend();
    return edges.push([]) - 1;
  };
  const join = (a: number, b: number, length: number) => {
    spend();
    if (a === b) return;
    edges[a].push({ node: b, length });
    edges[b].push({ node: a, length });
  };
  const lands = new Map<Layer, Land[]>();
  const addLand = (
    layers: readonly Layer[],
    node: number,
    center: Point,
    polygon: Polygon,
    tolerance: number,
  ) => {
    spend(polygon.outer.length + polygon.holes.reduce((count, ring) => count + ring.length, 0));
    const land = { ...bounds(polygon.outer, tolerance), center, node, polygon, tolerance };
    for (const layer of layers) {
      spend();
      const entries = lands.get(layer) ?? [];
      entries.push(land);
      lands.set(layer, entries);
    }
  };
  for (const { footprint, pad } of net.pads) {
    if (
      pad.nativeCustomPad ||
      pad.padstack ||
      pad.postMachining ||
      pad.removeUnusedLayers ||
      pad.drillOffset ||
      pad.drillSlot
    )
      throw unsupported;
    const layers = padCopperLayers(board, footprint, pad);
    if (layers.length > 1 && (pad.type !== 'thru_hole' || !pad.drill)) throw unsupported;
    const node = newNode();
    terminals.set(pad.id, node);
    const polygon = borrowPCBPadCopperContour(footprint, pad);
    // A drill that runs outside its land needs clipped copper topology.
    const outline = { outer: polygon.outer, holes: [] };
    if (polygon.holes.some((ring) => ring.some((point) => !insidePolygon(point, outline, spend))))
      throw unsupported;
    addLand(layers, node, padPosition(footprint, pad), polygon, pcbPadCopperPolygonTolerance(pad));
  }
  for (const via of net.vias) {
    if (via.backdrills || via.removeUnusedLayers) throw unsupported;
    const node = newNode();
    for (const { layer, diameter, drill } of pcbViaLayerSections(board.layers, via)) {
      if (diameter <= drill) continue;
      addLand(
        [layer],
        node,
        via,
        {
          outer: circlePolygon(via, diameter / 2, curveTolerance),
          holes: [circlePolygon(via, drill / 2, curveTolerance)],
        },
        2 * curveTolerance,
      );
    }
  }

  const tracks = new Map<Layer, Trace[]>();
  for (const track of net.tracks) {
    const arc = track.mid ? pcbArc(track) : null;
    if (track.mid && !arc) throw unsupported;
    const length = arc
      ? Math.abs(arc.delta) * arc.radius
      : Math.sqrt(squaredDistance(track.start, track.end));
    if (!(length > 0) || !Number.isFinite(length)) throw unsupported;
    const segments = arc
      ? Math.ceil(
          Math.abs(arc.delta) /
            (4 * Math.asin(Math.sqrt(Math.min(0.5, curveTolerance / (2 * arc.radius))))),
        )
      : 1;
    if (!Number.isSafeInteger(segments) || segments > 2048) throw workLimit;
    spend(segments + 1);
    const chords = Array.from({ length: segments + 1 }, (_, index) =>
      tracePoint({ ...track, arc }, index / segments),
    );
    const entries = tracks.get(track.layer) ?? [];
    entries.push({
      ...track,
      ...bounds(
        track.mid ? pcbArcBoundsPoints(track) : chords,
        track.width / 2 + coordinateTolerance,
      ),
      arc,
      length,
      chords,
      cuts: [
        { at: 0, node: newNode() },
        { at: 1, node: newNode() },
      ],
      index: entries.length,
    });
    tracks.set(track.layer, entries);
  }
  for (const [layer, entries] of tracks) {
    spend(entries.length * Math.ceil(Math.log2(entries.length + 1)));
    const traceIndex = makeBoundsIndex(entries);
    const layerLands = lands.get(layer) ?? [];
    spend(layerLands.length * Math.ceil(Math.log2(layerLands.length + 1)));
    const landIndex = makeBoundsIndex(layerLands);
    for (const trace of entries) {
      queryBoundsIndex(
        traceIndex,
        trace,
        2 * curveTolerance,
        (other) => {
          if (other.index <= trace.index) return;
          let connected = false;
          for (const point of [
            trace.start,
            trace.end,
            other.start,
            other.end,
            ...centerlineIntersections(trace, other),
          ]) {
            spend();
            const first = closestParameter(trace, point);
            const second = closestParameter(other, point);
            if (
              squaredDistance(tracePoint(trace, first), point) > coordinateTolerance ** 2 ||
              squaredDistance(tracePoint(other, second), point) > coordinateTolerance ** 2
            )
              continue;
            const node = newNode();
            trace.cuts.push({ at: first, node });
            other.cuts.push({ at: second, node });
            connected = true;
          }
          if (!connected && touchesTraces(trace, other, spend)) throw unsupported;
        },
        spend,
      );
      queryBoundsIndex(
        landIndex,
        trace,
        0,
        (land) => {
          const at = landContact(trace, land, spend);
          if (at !== undefined) trace.cuts.push({ at, node: land.node });
        },
        spend,
      );
    }
    for (const trace of entries) {
      spend(trace.cuts.length * Math.ceil(Math.log2(trace.cuts.length + 1)));
      trace.cuts.sort((a, b) => a.at - b.at);
      for (let i = 1; i < trace.cuts.length; i++) {
        const a = trace.cuts[i - 1];
        const b = trace.cuts[i];
        join(a.node, b.node, (b.at - a.at) * trace.length);
      }
    }
  }
  return { terminals, edges };
}

type Arrival = { node: number; source: string; length: number };
class Arrivals {
  private readonly entries: Arrival[] = [];

  add(value: Arrival) {
    let i = this.entries.push(value) - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.entries[parent].length <= value.length) break;
      this.entries[i] = this.entries[parent];
      i = parent;
    }
    this.entries[i] = value;
  }

  take(): Arrival | undefined {
    const first = this.entries[0];
    const last = this.entries.pop();
    if (!last || !this.entries.length) return first;
    let i = 0;
    while (2 * i + 1 < this.entries.length) {
      let child = 2 * i + 1;
      if (this.entries[child + 1]?.length < this.entries[child].length) child++;
      if (last.length <= this.entries[child].length) break;
      this.entries[i] = this.entries[child];
      i = child;
    }
    this.entries[i] = last;
    return first;
  }
}

function shortestDistance(
  graph: NetGraph,
  start: string[],
  end: string[],
  shortest: number,
  spend: Spend,
): number {
  const targets = new Map(end.map((id) => [graph.terminals.get(id)!, id]));
  const queue = new Arrivals();
  for (const source of start) queue.add({ node: graph.terminals.get(source)!, source, length: 0 });
  const visited = new Map<number, string[]>();
  for (let arrival = queue.take(); arrival && arrival.length < shortest; arrival = queue.take()) {
    spend();
    const { node, source, length } = arrival;
    const target = targets.get(node);
    if (target !== undefined && target !== source) return length;
    const previous = visited.get(node) ?? [];
    // At most one source can be excluded by any destination pad.
    if (previous.length === 2 || previous.includes(source)) continue;
    previous.push(source);
    visited.set(node, previous);
    for (const edge of graph.edges[node]) {
      spend();
      queue.add({ node: edge.node, source, length: length + edge.length });
    }
  }
  return shortest;
}

/** Centerline millimetres on existing same-net traces for one board inspection.
 * Pads and vias connect routes across their copper lands without adding planar length. */
export function createPCBRoutedDistance(
  board: PCB,
): (startPadIds: readonly string[], endPadIds: readonly string[]) => Result {
  const padNets = new Map<string, string>();
  const nets = new Map<string, NetInput>();
  const graphs = new Map<string, NetGraph | string>();
  let remaining = 2_000_000;
  let indexed = false;
  const spend: Spend = (units = 1) => {
    if ((remaining -= units) < 0) throw workLimit;
  };
  const input = (netId: string) => {
    const existing = nets.get(netId);
    if (existing) return existing;
    const empty: NetInput = { tracks: [], pads: [], vias: [] };
    nets.set(netId, empty);
    return empty;
  };
  const indexBoard = () => {
    for (const footprint of board.footprints) {
      spend();
      for (const pad of footprint.pads) {
        spend();
        if (!pad.netId || !padCopperLayers(board, footprint, pad).length) continue;
        padNets.set(pad.id, pad.netId);
        input(pad.netId).pads.push({ footprint, pad });
      }
    }
    for (const tracks of [board.tracks, board.arcTracks ?? []])
      for (const track of tracks) {
        spend();
        if (track.netId) input(track.netId).tracks.push(track);
      }
    for (const via of board.vias) {
      spend();
      if (via.netId) input(via.netId).vias.push(via);
    }
    indexed = true;
  };
  const group = (ids: readonly string[]) => {
    const byNet = new Map<string, string[]>();
    spend(ids.length);
    for (const id of new Set(ids)) {
      const netId = padNets.get(id);
      if (netId === undefined) continue;
      const entries = byNet.get(netId) ?? [];
      entries.push(id);
      byNet.set(netId, entries);
    }
    return byNet;
  };
  return (startPadIds, endPadIds) => {
    try {
      if (!indexed) indexBoard();
      const start = group(startPadIds);
      const end = group(endPadIds);
      let distance = Infinity;
      let unavailable: string | undefined;
      for (const [netId, sources] of start) {
        const targets = end.get(netId);
        const net = nets.get(netId)!;
        if (
          !targets ||
          !net.tracks.length ||
          (sources.length === 1 && targets.length === 1 && sources[0] === targets[0])
        )
          continue;
        let graph = graphs.get(netId);
        if (!graph) {
          try {
            let work = 0;
            graph = prepareGraph(board, net, (units = 1) => {
              spend(units);
              if ((work += units) > 300_000) throw workLimit;
            });
          } catch (error) {
            if (error === unsupported) graph = unmeasurable;
            else if (error === workLimit && remaining >= 0) graph = limited;
            else throw error;
          }
          graphs.set(netId, graph);
        }
        if (typeof graph === 'string') unavailable ??= graph;
        else distance = shortestDistance(graph, sources, targets, distance, spend);
      }
      if (unavailable !== undefined) return { reason: unavailable };
      return Number.isFinite(distance) ? { distanceMm: distance } : { reason: noRoute };
    } catch (error) {
      if (error === workLimit) return { reason: limited };
      throw error;
    }
  };
}
