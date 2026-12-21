import type { Point } from '../../../lib/circuit';
import { requireSupportedPCBCopper, type CopperLayer, type PCB } from '../../../lib/pcb';
import {
  insidePolygon,
  pointSegmentDistance,
  polygonEdges,
  segmentDistance,
  squaredDistance,
} from '../../../lib/pcb-collision';
import { intersectPolygons, polygonArea, type Polygon } from '../../../lib/pcb-polygons';
import {
  preparePCBTrackAnchors,
  type CenteredPCBTrackAnchor,
} from '../../../lib/pcb-track-anchors';
import { segmentSelfPartialInductanceNh } from '../../../lib/pcb-partial-inductance';
import { copperBranchImpedance, copperResistivityOhmMm } from './copper-impedance';
import { copperSheetZones, fineMeshLimits, prepareCopperSheets } from './copper-sheet';
import { seriesPartialInductanceNh, type CopperInductanceSegment } from './path-inductance';

export const PARASITICS_DEFAULTS = {
  copperThicknessMm: 0.035,
  viaPlatingMm: 0.025,
  frequencyHz: 0,
} as const;
export const PARASITICS_THICKNESS_RANGE = { min: 0.001, max: 1 } as const;
export const PARASITICS_FREQUENCY_RANGE = { min: 0, max: 1e9 } as const;

export const PARASITICS_PITCH_RANGE = { min: 0.01, max: 10 } as const;

export type ParasiticsGeometry = {
  meshPitchMm?: number;
  copperThicknessMm?: number;
  viaPlatingMm?: number;
  frequencyHz?: number;
};

export type CopperGraphOptions = {
  includeFieldGeometry?: boolean;
  meshPitchMm?: number;
};

type Track = PCB['tracks'][number];
type CopperSource = { id: string; kind: 'track' | 'via' } | { id: null; kind: 'zone' };
type Edge = CopperSource & {
  to: number;
  length: number;
  resistance: number;
  selfPartialInductanceNh: number;
  inductanceNh: number;
  segment?: CopperInductanceSegment;
  layers: [CopperLayer, CopperLayer];
};
export type CopperGraph = Edge[][];
export type CopperJunction = Point & { layer: CopperLayer };
type CopperFieldBranch = {
  from: number;
  to: number;
  resistanceOhm: number;
  areaMm2: number;
};
export type CopperFieldGeometry = {
  cells: { layer: CopperLayer; node: number; polygon: Polygon }[];
  faces: CopperFieldBranch[];
  tracks: (CopperFieldBranch & {
    layer: CopperLayer;
    start: Point;
    end: Point;
    widthMm: number;
  })[];
};
type TrackContact = { t: number; point: Point; anchor: CenteredPCBTrackAnchor };
const coordinateTolerance = 0.000001; // Millimetres.
const maxAnchors = 256;
const maxTracks = 512;
const maxNodes = 4096;
const maxEdges = 8192;
const maxFieldVerticesPerNet = 60_000;
const maxSeriesInductanceWork = 2_000_000;
const limitMessage = 'The selected net exceeds the Layout Parasitics analysis limit.';
function pointsMatch(a: Point, b: Point) {
  const rounding =
    Number.EPSILON * Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y));
  return squaredDistance(a, b) <= (coordinateTolerance + rounding) ** 2;
}

function bounds(points: readonly Point[], radius = 0) {
  return {
    left: Math.min(...points.map(({ x }) => x)) - radius,
    right: Math.max(...points.map(({ x }) => x)) + radius,
    top: Math.min(...points.map(({ y }) => y)) - radius,
    bottom: Math.max(...points.map(({ y }) => y)) + radius,
  };
}

function mayTouch(a: ReturnType<typeof bounds>, b: ReturnType<typeof bounds>) {
  return (
    a.left <= b.right + coordinateTolerance &&
    b.left <= a.right + coordinateTolerance &&
    a.top <= b.bottom + coordinateTolerance &&
    b.top <= a.bottom + coordinateTolerance
  );
}

function checkPowerIntegrityContacts(
  tracks: Track[],
  anchors: CenteredPCBTrackAnchor[],
  meshedLayers: Set<CopperLayer>,
  spend: (amount?: number) => void,
) {
  const trackBounds = tracks.map(({ start, end, width }) => bounds([start, end], width / 2));
  const anchorBounds = anchors.map(({ polygon }) => bounds(polygon.outer));
  const contours = anchors.map(({ polygon }) => polygonEdges(polygon));
  const holes = anchors.map(({ polygon }) =>
    polygon.holes.map((outer) => ({
      polygon: { outer, holes: [] },
      edges: polygonEdges({ outer, holes: [] }),
    })),
  );
  const contacts = new Map<string, TrackContact[]>();
  const erased = new Set<string>();
  const project = (track: Track, point: Point) => {
    const dx = track.end.x - track.start.x,
      dy = track.end.y - track.start.y;
    const length = dx * dx + dy * dy;
    const t = length
      ? Math.max(
          0,
          Math.min(1, ((point.x - track.start.x) * dx + (point.y - track.start.y) * dy) / length),
        )
      : 0;
    return { t, point: { x: track.start.x + t * dx, y: track.start.y + t * dy } };
  };
  for (const [index, track] of tracks.entries()) {
    if (meshedLayers.has(track.layer)) continue;
    let containedInHole = false;
    for (const [anchorIndex, anchor] of anchors.entries()) {
      if (meshedLayers.has(track.layer)) break;
      spend();
      if (!anchor.layers.includes(track.layer)) continue;
      const joinsCenter =
        pointsMatch(track.start, anchor.center) || pointsMatch(track.end, anchor.center);
      if (!joinsCenter && !mayTouch(trackBounds[index], anchorBounds[anchorIndex])) continue;
      const capRadius = Math.max(0, track.width / 2 - coordinateTolerance);
      const ends = (['start', 'end'] as const).filter(
        (end) =>
          pointsMatch(track[end], anchor.center) ||
          insidePolygon(track[end], anchor.polygon, spend) ||
          contours[anchorIndex].some(([a, b]) => {
            spend();
            return pointSegmentDistance(track[end], a, b) < capRadius ** 2;
          }),
      );
      // The broad collision predicate includes tangency and tolerance. A
      // conducting contact needs a point in copper or strict swept-area overlap.
      const actualContact =
        insidePolygon(track.start, anchor.polygon, spend) ||
        insidePolygon(track.end, anchor.polygon, spend) ||
        contours[anchorIndex].some(([a, b]) => {
          spend();
          return segmentDistance(track.start, track.end, a, b) < capRadius ** 2;
        });
      if (!actualContact) {
        const removedByDrill = holes[anchorIndex].some(({ polygon, edges }) => {
          return (
            insidePolygon(track.start, polygon, spend) &&
            insidePolygon(track.end, polygon, spend) &&
            edges.every(([a, b]) => {
              spend();
              return (
                segmentDistance(track.start, track.end, a, b) >
                (track.width / 2 + coordinateTolerance) ** 2
              );
            })
          );
        });
        if (removedByDrill) {
          // Drilling removes this entire capsule. It supplies no node, edge or
          // track-to-track contact, even when a native endpoint names the center.
          containedInHole = true;
          continue;
        }
        // Tangency does not conduct. A centerline endpoint naming a land
        // without reaching copper needs the actual drilled sheet geometry.
        if (ends.length) meshedLayers.add(track.layer);
        continue;
      }
      const contact = contacts.get(track.id) ?? [];
      // Pads are ideal nodes in this centerline model. Preserve accepted native
      // endpoint lengths; new body contacts use a clamped center projection only
      // after actual copper contact was proved, including annulus-entry routes.
      const points = ends.length
        ? ends.map((end) => ({ t: end === 'start' ? 0 : 1, point: track[end] }))
        : [project(track, anchor.center)];
      for (const point of points) {
        const same = contact.find((previous) => {
          spend();
          return pointsMatch(previous.point, point.point);
        });
        if (same && same.anchor !== anchor) {
          meshedLayers.add(track.layer);
          break;
        }
        if (!same) contact.push({ ...point, anchor });
      }
      contacts.set(track.id, contact);
    }
    if (containedInHole && !contacts.has(track.id)) erased.add(track.id);
  }
  for (const [index, track] of tracks.entries()) {
    if (erased.has(track.id) || meshedLayers.has(track.layer)) continue;
    for (let next = index + 1; next < tracks.length; next++) {
      spend();
      const other = tracks[next];
      if (erased.has(other.id)) continue;
      const a = trackBounds[index];
      const b = trackBounds[next];
      if (track.layer !== other.layer || !mayTouch(a, b)) continue;
      const distance = segmentDistance(track.start, track.end, other.start, other.end);
      const reach = Math.max(0, (track.width + other.width) / 2 - coordinateTolerance);
      if (distance >= reach ** 2) continue;
      const sharedStart =
        pointsMatch(track.start, other.start) || pointsMatch(track.start, other.end);
      const sharedEnd = pointsMatch(track.end, other.start) || pointsMatch(track.end, other.end);
      if (!sharedStart && !sharedEnd) {
        const first = contacts.get(track.id);
        const second = contacts.get(other.id);
        const left = Math.max(a.left, b.left) - coordinateTolerance;
        const right = Math.min(a.right, b.right) + coordinateTolerance;
        const top = Math.max(a.top, b.top) - coordinateTolerance;
        const bottom = Math.min(a.bottom, b.bottom) + coordinateTolerance;
        // The convex land contains the entire overlap bound if it contains its
        // four corners. The accepted contacts already share its ideal node.
        if (
          first?.some(({ anchor }) => {
            spend();
            if (
              !second?.some((contact) => {
                spend();
                return contact.anchor === anchor;
              })
            )
              return false;
            const land = { outer: anchor.polygon.outer, holes: [] };
            return [
              { x: left, y: top },
              { x: right, y: top },
              { x: right, y: bottom },
              { x: left, y: bottom },
            ].every((point) => insidePolygon(point, land, spend));
          })
        )
          continue;
        meshedLayers.add(track.layer);
        break;
      }
      const freeEnd = sharedStart ? track.end : track.start;
      const joint = sharedStart ? track.start : track.end;
      const otherFree = pointsMatch(joint, other.start) ? other.end : other.start;
      if (
        (sharedStart && sharedEnd) ||
        Math.min(
          pointSegmentDistance(freeEnd, other.start, other.end),
          pointSegmentDistance(otherFree, track.start, track.end),
        ) <=
          coordinateTolerance ** 2
      ) {
        meshedLayers.add(track.layer);
        break;
      }
    }
  }
  for (const [index, anchor] of anchors.entries()) {
    for (let next = index + 1; next < anchors.length; next++) {
      spend();
      const other = anchors[next];
      const analytic = anchor.layers.filter(
        (layer) => !meshedLayers.has(layer) && other.layers.includes(layer),
      );
      if (!analytic.length || !mayTouch(anchorBounds[index], anchorBounds[next])) continue;
      spend(contours[index].length * contours[next].length);
      // A coincident center cannot safely name two analytic nodes, even if
      // their drilled lands do not overlap. Mesh contact still needs area.
      if (
        pointsMatch(anchor.center, other.center) ||
        intersectPolygons([anchor.polygon], [other.polygon]).some((piece) => polygonArea(piece) > 0)
      )
        for (const layer of analytic) meshedLayers.add(layer);
    }
  }
  return { contacts, erased };
}

export type ParasiticsSettings = ReturnType<typeof parasiticsGeometry>;

export function parasiticsGeometry(input: ParasiticsGeometry) {
  const {
    copperThicknessMm = PARASITICS_DEFAULTS.copperThicknessMm,
    viaPlatingMm = PARASITICS_DEFAULTS.viaPlatingMm,
    frequencyHz = PARASITICS_DEFAULTS.frequencyHz,
  } = input;
  const { min, max } = PARASITICS_THICKNESS_RANGE;
  if (
    ![copperThicknessMm, viaPlatingMm].every(
      (value) => Number.isFinite(value) && value >= min && value <= max,
    )
  )
    throw new Error(`Copper thickness and via plating must be between ${min} and ${max} mm.`);
  if (
    !Number.isFinite(frequencyHz) ||
    frequencyHz < PARASITICS_FREQUENCY_RANGE.min ||
    frequencyHz > PARASITICS_FREQUENCY_RANGE.max
  )
    throw new Error(`Frequency must be between 0 and ${PARASITICS_FREQUENCY_RANGE.max} Hz.`);
  const { meshPitchMm } = input;
  const pitch = PARASITICS_PITCH_RANGE;
  if (
    meshPitchMm !== undefined &&
    (!Number.isFinite(meshPitchMm) || meshPitchMm < pitch.min || meshPitchMm > pitch.max)
  )
    throw new Error(`Mesh pitch must be between ${pitch.min} and ${pitch.max} mm.`);
  return {
    copperThicknessMm,
    viaPlatingMm,
    frequencyHz: frequencyHz === 0 ? 0 : frequencyHz,
    ...(meshPitchMm !== undefined && { meshPitchMm }),
  };
}

function applySeriesInductance(
  graph: CopperGraph,
  reverseEdges: ReadonlyMap<Edge, Edge>,
  terminals: ReadonlySet<number>,
  frequencyHz: number,
) {
  const visited = new Set<Edge>();
  let work = 0;
  const spend = (units: number) => {
    work += units;
    if (work > maxSeriesInductanceWork)
      throw new Error('Copper series inductance exceeds the Layout Parasitics work limit.');
  };
  const isBoundary = (node: number) =>
    terminals.has(node) || graph[node].length !== 2 || graph[node].some((edge) => !edge.segment);

  function correctFrom(first: Edge) {
    if (!first.segment || visited.has(first)) return;
    const run: Edge[] = [];
    let edge = first;
    while (!visited.has(edge)) {
      run.push(edge);
      const reverse = reverseEdges.get(edge)!;
      visited.add(edge);
      visited.add(reverse);
      if (isBoundary(edge.to)) break;
      const [a, b] = graph[edge.to];
      edge = a === reverse ? b : a;
    }
    if (run.length < 2) return;
    const self = run.reduce((total, item) => total + item.selfPartialInductanceNh, 0);
    const corrected = seriesPartialInductanceNh(run, frequencyHz, spend);
    // Every interval in a run carries one current. Allocate the total by the
    // original positive self terms so plain series R/L exports retain it.
    for (const item of run) {
      const inductance = (item.selfPartialInductanceNh / self) * corrected;
      if (!Number.isFinite(inductance) || inductance <= 0)
        throw new Error('A copper branch exceeds the Layout Parasitics inductance range.');
      item.inductanceNh = inductance;
      reverseEdges.get(item)!.inductanceNh = inductance;
    }
  }

  for (const [node, edges] of graph.entries()) if (isBoundary(node)) edges.forEach(correctFrom);
  // An unported degree-two cycle also has a single loop current. Traversing
  // an unvisited edge supplies its orientation and each interval exactly once.
  for (const edges of graph) edges.forEach(correctFrom);
}

/** All planar conductors in Layout Parasitics use the same copper surface.
 * Power Integrity requests native trace samples for its loss/field overlay. */
export function prepareCopperGraph(
  board: PCB,
  netId: string,
  settings: ParasiticsSettings,
  phase?: Point,
) {
  return assembleCopperGraph(board, netId, settings, undefined, phase);
}

export function preparePowerIntegrityGraph(
  board: PCB,
  netId: string,
  settings: ParasiticsSettings,
  field: CopperGraphOptions,
) {
  return assembleCopperGraph(board, netId, settings, field);
}

function assembleCopperGraph(
  board: PCB,
  netId: string,
  { copperThicknessMm, viaPlatingMm, frequencyHz, meshPitchMm: requestedPitch }: ParasiticsSettings,
  field: CopperGraphOptions | undefined,
  phase?: Point,
) {
  const { includeFieldGeometry = false, meshPitchMm = requestedPitch } = field ?? {};
  const fine = !field && meshPitchMm !== undefined;
  const nodeLimit = fine ? fineMeshLimits.nodes : maxNodes;
  const edgeLimit = fine ? fineMeshLimits.branches : maxEdges;
  requireSupportedPCBCopper(board, 'PCB parasitics analysis');
  for (const { graphics } of [board, ...board.footprints])
    if (graphics.some(({ layer }) => layer.endsWith('.Cu')))
      throw new Error('Copper artwork is outside the Layout Parasitics model.');
  const tracks = board.tracks.filter((track) => track.netId === netId);
  const vias = board.vias.filter((via) => via.netId === netId);
  if (tracks.length > maxTracks || vias.length * board.layers.length > maxNodes)
    throw new Error(limitMessage);
  const anchors = preparePCBTrackAnchors(board, { netId, centers: true, limitMessage });
  if (anchors.length > maxAnchors) throw new Error(limitMessage);
  const zones = copperSheetZones(board, netId);
  const meshedLayers = new Set(zones.map(({ layer }) => layer as CopperLayer));
  if (!field) {
    for (const track of tracks) meshedLayers.add(track.layer);
    for (const anchor of anchors) for (const layer of anchor.layers) meshedLayers.add(layer);
  }
  let operations = 0;
  const spend = (amount = 1) => {
    operations += amount;
    if (operations > (fine ? 24_000_000 : 2_000_000)) throw new Error(limitMessage);
  };
  const routes = field
    ? checkPowerIntegrityContacts(tracks, anchors, meshedLayers, spend)
    : undefined;
  const sheets = prepareCopperSheets(
    board,
    netId,
    tracks,
    anchors,
    zones,
    meshedLayers,
    meshPitchMm,
    !field,
    copperThicknessMm,
    phase,
  );

  let fieldGeometry: CopperFieldGeometry | undefined = includeFieldGeometry
    ? { cells: [], faces: [], tracks: [] }
    : undefined;
  let fieldVertexCount = 0;

  const graph: CopperGraph = [];
  const nodesByLayer = new Map<CopperLayer, { point: Point; node: number }[]>(
    board.layers.map((layer) => [layer, []]),
  );
  const graphLimitMessage =
    meshPitchMm === undefined
      ? limitMessage
      : 'The copper mesh exceeds the analysis graph limit. Increase the mesh pitch or choose smaller nets.';
  const addNode = () => {
    if (graph.length === nodeLimit) throw new Error(graphLimitMessage);
    return graph.push([]) - 1;
  };
  const nodeAt = (layer: CopperLayer, point: Point, anchorNode?: number) => {
    const locations = nodesByLayer.get(layer)!;
    const matches = locations.filter((entry) => {
      spend();
      return pointsMatch(entry.point, point);
    });
    if (
      matches.length > 1 ||
      (matches.length && anchorNode !== undefined && matches[0].node !== anchorNode)
    )
      throw new Error('Copper junction coordinates are ambiguous.');
    if (matches.length) return matches[0].node;
    const node = anchorNode ?? addNode();
    locations.push({ point, node });
    return node;
  };
  let edgeCount = 0;
  const reverseEdges = new Map<Edge, Edge>();
  const addEdge = (
    from: number,
    to: number,
    length: number,
    area: number,
    item: CopperSource,
    radius: number,
    diffusionDepthMm: number,
    layers: Edge['layers'],
    geometry?: Pick<CopperInductanceSegment, 'start' | 'end'>,
  ) => {
    const dcResistance = (copperResistivityOhmMm * length) / area;
    if (from === to || !Number.isFinite(dcResistance) || dcResistance <= 0)
      throw new Error('A copper segment has unusable dimensions.');
    if (++edgeCount > edgeLimit) throw new Error(graphLimitMessage);
    const dcInductanceNh = segmentSelfPartialInductanceNh(length, radius);
    if (dcInductanceNh === null)
      throw new Error('A copper branch exceeds the Layout Parasitics inductance range.');
    const values = copperBranchImpedance(
      dcResistance,
      dcInductanceNh,
      diffusionDepthMm,
      frequencyHz,
    );
    if (
      !Number.isFinite(values.resistance) ||
      !Number.isFinite(values.selfPartialInductanceNh) ||
      values.selfPartialInductanceNh <= 0
    )
      throw new Error('A copper branch exceeds the Layout Parasitics impedance range.');
    const segment = geometry && {
      ...geometry,
      radiusMm: radius,
      diffusionDepthMm,
      dcResistanceOhm: dcResistance,
    };
    const forward: Edge = {
      ...item,
      ...values,
      to,
      length,
      layers,
      inductanceNh: values.selfPartialInductanceNh,
      segment,
    };
    const reverse: Edge = {
      ...item,
      ...values,
      to: from,
      length,
      layers: [layers[1], layers[0]],
      inductanceNh: values.selfPartialInductanceNh,
      segment: segment && { ...segment, start: segment.end, end: segment.start },
    };
    graph[from].push(forward);
    graph[to].push(reverse);
    if (segment) {
      reverseEdges.set(forward, reverse);
      reverseEdges.set(reverse, forward);
    }
    return forward.resistance;
  };
  const planarEdge = (
    layer: CopperLayer,
    from: number,
    to: number,
    length: number,
    width: number,
    source: CopperSource,
    geometry?: Pick<CopperInductanceSegment, 'start' | 'end'>,
  ) =>
    addEdge(
      from,
      to,
      length,
      width * copperThicknessMm,
      source,
      Math.exp(-1.5) * (width + copperThicknessMm),
      Math.min(width, copperThicknessMm) / 2,
      [layer, layer],
      geometry,
    );
  const padNodes = new Map<string, number>();
  const anchorNodes = new Map<string, Map<CopperLayer, number>>();
  const terminals = new Set<number>();
  const viaById = new Map(vias.map((via) => [via.id, via]));
  const layerGap = board.thickness / (board.layers.length - 1);
  const elevations = new Map(board.layers.map((layer, index) => [layer, index * layerGap]));
  const onLayer = (point: Point, layer: CopperLayer) => ({ ...point, z: elevations.get(layer)! });
  for (const { id, center, layers } of anchors) {
    const via = viaById.get(id);
    const nodesForAnchor = new Map<CopperLayer, number>();
    anchorNodes.set(id, nodesForAnchor);
    if (via) {
      if (viaPlatingMm > (via.diameter - via.drill) / 2)
        throw new Error('Via plating thickness must fit the selected net’s via annuli.');
      const area = Math.PI * viaPlatingMm * (via.drill + viaPlatingMm);
      const nodes = layers.map((layer) => {
        const node = meshedLayers.has(layer) ? addNode() : nodeAt(layer, center);
        nodesForAnchor.set(layer, node);
        return node;
      });
      if (nodes.length) terminals.add(nodes[0]);
      for (let index = 1; index < nodes.length; index++)
        addEdge(
          nodes[index - 1],
          nodes[index],
          layerGap,
          area,
          { id, kind: 'via' },
          (via.drill + viaPlatingMm) / 2,
          viaPlatingMm,
          [layers[index - 1], layers[index]],
          { start: onLayer(center, layers[index - 1]), end: onLayer(center, layers[index]) },
        );
    } else {
      const node = addNode();
      padNodes.set(id, node);
      terminals.add(node);
      for (const layer of layers) {
        nodesForAnchor.set(layer, node);
        if (!meshedLayers.has(layer)) nodeAt(layer, center, node);
      }
    }
  }
  const junctions = new Map<number, CopperJunction>();
  if (routes) {
    const { contacts, erased } = routes;
    const centerlineTracks = tracks.filter((t) => !meshedLayers.has(t.layer) && !erased.has(t.id));
    // Every track at the same physical junction shares an accepted pad contact,
    // including a narrower track whose own cap stops short of the pad copper.
    for (const { id, layer } of centerlineTracks) {
      for (const contact of contacts.get(id) ?? [])
        nodeAt(layer, contact.point, anchorNodes.get(contact.anchor.id)!.get(layer)!);
    }
    for (const { id, start, end, width, layer } of centerlineTracks) {
      // Virtual graph cuts never rewrite native track geometry. Neighboring cuts
      // are coalesced by world distance, independent of the segment's total length.
      const cuts = [{ t: 0, point: start }, ...(contacts.get(id) ?? []), { t: 1, point: end }]
        .sort((a, b) => {
          spend();
          return a.t - b.t;
        })
        .filter((cut, index, list) => {
          spend();
          return !index || !pointsMatch(cut.point, list[index - 1].point);
        });
      if (cuts.length < 2) throw new Error('A copper segment has unusable dimensions.');
      for (let index = 1; index < cuts.length; index++) {
        const start = cuts[index - 1].point,
          end = cuts[index].point;
        const from = nodeAt(layer, start);
        const to = nodeAt(layer, end);
        // An ideal pad or annulus already connects both ends of this track.
        if (from === to && !pointsMatch(start, end)) continue;
        const resistanceOhm = planarEdge(
          layer,
          from,
          to,
          Math.sqrt(squaredDistance(start, end)),
          width,
          { id, kind: 'track' },
          { start: onLayer(start, layer), end: onLayer(end, layer) },
        );
        fieldGeometry?.tracks.push({
          layer,
          from,
          to,
          start,
          end,
          widthMm: width,
          resistanceOhm,
          areaMm2: width * copperThicknessMm,
        });
      }
    }
  }
  const firstMeshNode = graph.length;
  sheets.append({
    addNode,
    landNode: (layer, anchor) => anchorNodes.get(anchor.id)!.get(layer)!,
    connect: (layer, from, to, length, width, face) => {
      const direction =
        face && !field
          ? { start: onLayer(face.start, layer), end: onLayer(face.end, layer) }
          : undefined;
      const resistanceOhm = planarEdge(
        layer,
        from,
        to,
        length,
        width,
        { id: null, kind: 'zone' },
        direction,
      );
      if (face)
        fieldGeometry?.faces.push({ from, to, resistanceOhm, areaMm2: width * copperThicknessMm });
    },
    recordCell: includeFieldGeometry
      ? (layer, node, polygon) => {
          if (!fieldGeometry) return;
          fieldVertexCount += polygon.holes.reduce(
            (count, hole) => count + hole.length,
            polygon.outer.length,
          );
          if (fieldVertexCount > maxFieldVerticesPerNet) {
            fieldGeometry = undefined;
            return;
          }
          fieldGeometry.cells.push({ layer, node, polygon });
        }
      : undefined,
    markJunction: (layer, node, point) => {
      if (new Set(graph[node].map(({ to }) => to)).size >= 3)
        junctions.set(node, { ...point, layer });
    },
  });
  for (let node = firstMeshNode; node < graph.length; node++)
    if (!graph[node].length)
      throw new Error('A copper mesh fragment is too small to form a modeled branch.');
  if (!field) {
    const pads = new Set(padNodes.values());
    // Barrel contacts embedded in a plane can have high degree even if all
    // pads still communicate around the via. Only a separating contact with
    // three independently routed pad groups is a physical fork.
    function separatesArms(node: number) {
      const seen = new Set([node]);
      let arms = 0;
      for (const { to } of graph[node]) {
        if (seen.has(to)) continue;
        let hasPad = false;
        const pending = [to];
        seen.add(to);
        for (const current of pending) {
          hasPad ||= pads.has(current);
          for (const edge of graph[current]) {
            spend();
            if (seen.has(edge.to)) continue;
            seen.add(edge.to);
            pending.push(edge.to);
          }
        }
        if (hasPad && ++arms === 3) return true;
      }
      return false;
    }
    // Retain a layer transition that also branches to two routed arms.
    // Mesh face degree alone would turn every ordinary via into a junction.
    for (const via of vias) {
      const layers = anchorNodes.get(via.id);
      if (!layers) continue;
      for (const [layer, node] of layers) {
        const exits = graph[node].filter(
          (e) => e.kind === 'via' && graph[e.to].some((b) => b.kind === 'zone'),
        ).length;
        if (!exits) continue;
        const directions: Point[] = [];
        for (const t of tracks) {
          if (
            t.layer !== layer ||
            pointSegmentDistance(via, t.start, t.end) > coordinateTolerance ** 2
          )
            continue;
          for (const endpoint of [t.start, t.end]) {
            const length = Math.sqrt(squaredDistance(via, endpoint));
            if (length <= coordinateTolerance) continue;
            const ray = { x: (endpoint.x - via.x) / length, y: (endpoint.y - via.y) / length };
            if (!directions.some((d) => squaredDistance(d, ray) < 1e-14)) directions.push(ray);
          }
        }
        if (directions.length + exits >= 3 && separatesArms(node))
          junctions.set(node, { x: via.x, y: via.y, layer });
      }
    }
  }
  if (field) applySeriesInductance(graph, reverseEdges, terminals, frequencyHz);
  return {
    graph,
    padNodes,
    anchorNodes,
    junctions,
    meshLayers: sheets.layers,
    ...(includeFieldGeometry && { fieldGeometry: fieldGeometry ?? null }),
  };
}
