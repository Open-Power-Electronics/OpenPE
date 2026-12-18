import type { PCB, BoardZone } from '@/lib/pcb';
import { invalidatePCBFill } from '@/lib/pcb';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from '@/lib/immutable-project';
import {
  analyzePCBConnectivity,
  padCopperLayers,
  preparePCBPadContacts,
  type Airwire,
} from '@/lib/pcb-connectivity';
import { borrowPCBPadCopperContour } from '@/lib/pcb-pad-contour';
import { preparePCBRouterPad } from '@/lib/pcb-routing';
import {
  borrowFilledCopperPolygons,
  pcbZoneOutlineDisplayPath,
  polygonPath,
  worldZones,
  type Polygon,
} from '@/lib/pcb-polygons';
import type { PCBTrackDragPreview } from '@/lib/pcb-track-drag';
import type { Point } from '@/lib/circuit';
import { triangulateDrawing } from './drawing/geometry';

type Connectivity = ReturnType<typeof analyzePCBConnectivity>;
export type CalculatedDisplay = {
  connectivity?: Connectivity;
  copper?: Map<string, Polygon[]>;
  triangles?: Map<string, Float64Array<ArrayBuffer>[]>;
};

/** Without package-local zones, ordered board zones are the entire input
 * to saved copper display. Local zones additionally depend on the package
 * transforms and active layer stack. Never share across mutable boards. */
export function copperDisplayKey(board: PCB) {
  return isOwnedPCB(board) && !board.footprints.some((fp) => fp.zones?.length)
    ? board.zones
    : board;
}

export function exceedsCopperDisplayLimit(zones: readonly BoardZone[]) {
  let count = 0;
  for (const zone of zones) {
    if (!zone.layer.endsWith('.Cu')) continue;
    for (const polygon of zone.filledPolygons ?? []) {
      count += polygon.points.length;
      if (count > 60000) return true;
    }
  }
  return false;
}

/** Initial display reads the accepted board. A fill transaction computes
 * the same derivatives after solving. Neither calculation edits the input. */
export function calculateDisplay(board: PCB): CalculatedDisplay {
  const display: CalculatedDisplay = {};
  try {
    display.connectivity = analyzePCBConnectivity(board);
  } catch {
    // Let the view report or retry the exact calculation.
  }
  try {
    if (!exceedsCopperDisplayLimit(worldZones(board))) {
      display.copper = borrowFilledCopperPolygons(board);
      display.triangles = new Map(
        [...display.copper].map(([id, polygons]) => [
          id,
          polygons.map(({ outer, holes }) => triangulateDrawing(outer, holes)),
        ]),
      );
    }
  } catch {
    // A missing derivative does not invalidate an accepted contour.
  }
  return display;
}

export function displayTransfers(display?: CalculatedDisplay) {
  const buffers: ArrayBuffer[] = [];
  for (const triangles of display?.triangles?.values() ?? []) {
    for (const triangle of triangles) buffers.push(triangle.buffer);
  }
  return buffers;
}

type SavedConnectivity = {
  edges: readonly Airwire[];
  padCount: number;
  warnings: readonly string[];
};
type SavedCopper = readonly (readonly [string, Polygon[]])[];

const preparedConnectivity = new WeakMap<PCB, SavedConnectivity>();
export function hasPreparedConnectivity(board: PCB) {
  return preparedConnectivity.has(board);
}
const preparedCopper = new WeakMap<PCB, SavedCopper>();
type GeometryKey = { transfer?: Float64Array[] };
const preparedGeometry = new WeakMap<Polygon[], GeometryKey>();
const copperPaths = new WeakMap<Polygon[], string>();

/** Reuse only the renderer's private, recursively frozen display copy. Keep
 * the SVG string off the triangle LRU key so an evicted board can release it. */
export function displayedCopperPath(polygons: Polygon[]) {
  if (!preparedGeometry.has(polygons)) return polygonPath(polygons);
  const saved = copperPaths.get(polygons);
  if (saved !== undefined) return saved;
  const path = polygonPath(polygons);
  copperPaths.set(polygons, path);
  return path;
}

/** Revisit recent tessellations on Undo without retaining an undo board or
 * its polygons. Only the private frozen copies below have an identity key. */
export function createCopperTriangles(byteLimit = 8 * 1024 * 1024) {
  const recent = new Map<GeometryKey, { data: Float64Array[]; bytes: number }>();
  let retained = 0;
  return (polygons: Polygon[]) => {
    const key = preparedGeometry.get(polygons);
    const cached = key && recent.get(key);
    if (key && cached) {
      recent.delete(key);
      recent.set(key, cached);
      return cached.data;
    }
    const data =
      key?.transfer ?? polygons.map(({ outer, holes }) => triangulateDrawing(outer, holes));
    if (!key) return data;
    delete key.transfer;
    const bytes = data.reduce((sum, triangle) => sum + triangle.byteLength, 0);
    if (bytes > 0 && bytes <= byteLimit) {
      while (recent.size && (retained + bytes > byteLimit || recent.size >= 256)) {
        const oldest = recent.keys().next().value!;
        retained -= recent.get(oldest)!.bytes;
        recent.delete(oldest);
      }
      recent.set(key, { data, bytes });
      retained += bytes;
    }
    return data;
  };
}

function saveConnectivity(result: Connectivity): SavedConnectivity {
  return {
    edges: Object.freeze(
      result.edges.map((edge) =>
        Object.freeze({
          ...edge,
          start: Object.freeze({ ...edge.start }),
          end: Object.freeze({ ...edge.end }),
        }),
      ),
    ),
    padCount: result.padCount,
    warnings: Object.freeze([...result.warnings]),
  };
}

function saveCopper(
  result: Map<string, Polygon[]>,
  triangles?: CalculatedDisplay['triangles'],
): SavedCopper {
  const ring = (points: Polygon['outer']) =>
    Object.freeze(points.map((point) => Object.freeze({ ...point })));
  const saved = Object.freeze(
    [...result].map(
      ([id, polygons]) =>
        [
          id,
          Object.freeze(
            polygons.map((polygon) =>
              Object.freeze({
                outer: ring(polygon.outer),
                holes: Object.freeze(polygon.holes.map(ring)),
              }),
            ),
          ) as unknown as Polygon[],
        ] as const,
    ),
  );
  for (const [id, polygons] of saved)
    preparedGeometry.set(polygons, { transfer: triangles?.get(id) });
  return saved;
}

/** A suspended mount can discard its local caches before any plane is drawn.
 * Share only the immutable worker derivatives across attempts on this exact board. */
export function prepareCalculatedDisplay(board: PCB, display: CalculatedDisplay) {
  if (!isOwnedPCB(board)) return;
  if (display.connectivity) preparedConnectivity.set(board, saveConnectivity(display.connectivity));
  if (display.copper) preparedCopper.set(board, saveCopper(display.copper, display.triangles));
}

type ZoneOutlinePath = Pick<
  BoardZone,
  'outline' | 'holes' | 'nativeCircularOutline' | 'nativeOutlineArcs'
> & { path: string };
export type ZoneOutlineDrawing =
  | { path: string; target?: undefined; strokes?: undefined }
  | { path: string; target: string; strokes: Point[][] };
type OutlineEdge = { start: Point; end: Point; visible?: [Point, Point] | null };
type OutlineLine = { axis: 'x' | 'y'; slope: number; edges: OutlineEdge[] };

function edgeOnOutlineLine(edge: OutlineEdge, { axis, slope, edges }: OutlineLine) {
  const other = axis === 'x' ? 'y' : 'x';
  const start = edges[0].start;
  return [edge.start, edge.end].every((point) => {
    const delta = (point[axis] - start[axis]) * slope;
    const scale = Math.max(1, Math.abs(start[other]), Math.abs(point[other]), Math.abs(delta));
    return Math.abs(point[other] - start[other] - delta) <= 8 * Number.EPSILON * scale;
  });
}

/** Share trimmed display strokes between SVG and WebGPU. Keep the original hit rings. */
function trimCoincidentZoneEdges(
  zones: readonly BoardZone[],
  paths: Map<string, ZoneOutlineDrawing>,
) {
  const ringsByZone = new Map<string, OutlineEdge[][]>();
  const buckets = new Map<string, OutlineLine[]>();
  for (const zone of zones) {
    if (zone.keepout || !zone.outline.length || !zone.layer.endsWith('.Cu')) continue;
    const rings = [zone.outline, ...(zone.holes ?? [])].map((ring) =>
      ring.map((start, index): OutlineEdge => ({ start, end: ring[(index + 1) % ring.length] })),
    );
    ringsByZone.set(zone.id, rings);
    for (const edge of rings.flat()) {
      const { start, end } = edge;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      if (!dx && !dy) continue;
      const axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      const other = axis === 'x' ? 'y' : 'x';
      const slope = axis === 'x' ? dy / dx : dx / dy;
      const offset = start[other] - slope * start[axis];
      const key = `${zone.layer}:${axis}:${Math.round(slope * 1e9)}:${Math.round(offset * 1e9)}`;
      let bucket = buckets.get(key);
      if (!bucket) buckets.set(key, (bucket = []));
      // The key only finds candidates. Separate nearby geometry stays visible.
      const line = bucket.find((candidate) => edgeOnOutlineLine(edge, candidate));
      if (line) line.edges.push(edge);
      else bucket.push({ axis, slope, edges: [edge] });
    }
  }
  for (const { axis, edges } of [...buckets.values()].flat()) {
    if (edges.length < 2) continue;
    const spans = edges.map((edge) =>
      edge.start[axis] < edge.end[axis]
        ? { edge, low: edge.start, high: edge.end }
        : { edge, low: edge.end, high: edge.start },
    );
    spans.sort((a, b) => a.low[axis] - b.low[axis] || b.high[axis] - a.high[axis]);
    let covered = spans[0].high;
    for (const { edge, low, high } of spans.slice(1)) {
      if (high[axis] <= covered[axis]) {
        edge.visible = null;
      } else if (low[axis] < covered[axis]) {
        edge.visible = edge.start === low ? [covered, high] : [high, covered];
      }
      if (high[axis] > covered[axis]) covered = high;
    }
  }
  const svgPoint = ({ x, y }: Point) => `${x} ${y}`;
  for (const [id, rings] of ringsByZone) {
    if (!rings.some((ring) => ring.some((edge) => edge.visible !== undefined))) continue;
    const target = paths.get(id)!.path;
    const strokes: Point[][] = [];
    for (const ring of rings) {
      let previousEnd: Point | undefined;
      for (const { start, end, visible } of ring) {
        if (visible === null) {
          previousEnd = undefined;
          continue;
        }
        const [from, to] = visible ?? [start, end];
        if (from !== previousEnd) strokes.push([from]);
        strokes.at(-1)!.push(to);
        previousEnd = to;
      }
    }
    const path = strokes.map((stroke) => 'M ' + stroke.map(svgPoint).join(' L ')).join(' ');
    paths.set(id, { path, target, strokes });
  }
}
/** Prepare from the last committed map. The caller publishes the new cache in
 * a layout effect; abandoned renders never replace committed entries. */
export function preparePCBZoneOutlinePaths(
  zones: readonly BoardZone[],
  previous: ReadonlyMap<string, ZoneOutlinePath>,
  render = polygonPath,
) {
  const paths = new Map<string, ZoneOutlineDrawing>();
  const cache = new Map<string, ZoneOutlinePath>();
  for (const zone of zones) {
    const owned =
      isOwnedProjectNode(zone.outline) &&
      (zone.holes === undefined || isOwnedProjectNode(zone.holes)) &&
      (zone.nativeOutlineArcs === undefined || isOwnedProjectNode(zone.nativeOutlineArcs));
    const saved = owned ? previous.get(zone.id) : undefined;
    const path =
      saved?.outline === zone.outline &&
      saved.holes === zone.holes &&
      saved.nativeCircularOutline === zone.nativeCircularOutline &&
      saved.nativeOutlineArcs === zone.nativeOutlineArcs
        ? saved.path
        : pcbZoneOutlineDisplayPath(zone, render);
    paths.set(zone.id, { path });
    if (owned)
      cache.set(zone.id, {
        outline: zone.outline,
        holes: zone.holes,
        nativeCircularOutline: zone.nativeCircularOutline,
        nativeOutlineArcs: zone.nativeOutlineArcs,
        path,
      });
  }
  trimCoincidentZoneEdges(zones, paths);
  return { paths, cache };
}

/** Private renderer calculations, independent of Core validation and queries.
 * Successful exact owned boards qualify; mutable/caller-frozen inputs and
 * failures always run the complete calculation. Public containers are fresh. */
export function createPCBPresentationAnalysis(
  calculations = { connectivity: analyzePCBConnectivity, copper: borrowFilledCopperPolygons },
) {
  const connectivity = new WeakMap<PCB, SavedConnectivity>();
  const copper = new WeakMap<PCB, SavedCopper>();
  // With no package-local zones, saved copper depends only on the complete
  // owned zone array. Its identity includes order, enabled state and fills.
  // Local zones depend on transformed package poses and keep the board key.
  const boardZones = new WeakMap<PCB['zones'], SavedCopper>();
  return {
    connectivity(board: PCB): Connectivity {
      if (!isOwnedPCB(board)) return calculations.connectivity(board);
      let saved = connectivity.get(board) ?? preparedConnectivity.get(board);
      if (!saved) {
        saved = saveConnectivity(calculations.connectivity(board));
        connectivity.set(board, saved);
      }
      return { edges: [...saved.edges], padCount: saved.padCount, warnings: [...saved.warnings] };
    },
    copper(board: PCB): Map<string, Polygon[]> {
      if (!isOwnedPCB(board)) return calculations.copper(board);
      let saved = copper.get(board);
      if (!saved) {
        const boardOnly =
          calculations.copper === borrowFilledCopperPolygons &&
          copperDisplayKey(board) === board.zones;
        saved =
          preparedCopper.get(board) ??
          (boardOnly ? boardZones.get(board.zones) : undefined) ??
          saveCopper(calculations.copper(board));
        copper.set(board, saved);
        if (boardOnly) boardZones.set(board.zones, saved);
      }
      return new Map(saved);
    },
  };
}

// One comparison board derives only from the immutable basis, retaining its
// original tracks. It never retains a preview pose or semantic acceptance.
const trackFillFreeComparisons = new WeakMap<PCB, PCB>();

/** Only the exact immutable, fill-free stationary fields can be reconstructed
 * from a worker's basis. Include optional fields and reject additions/removals. */
export function isTrackOnlyPreview(basis: PCB, candidate: PCB): boolean {
  const reference = trackFillFreeComparisons.get(basis);
  if (!reference || !isOwnedPCB(candidate)) return false;
  const fields = Object.keys(candidate) as (keyof PCB)[];
  return (
    fields.length === Object.keys(reference).length &&
    fields.every(
      (key) =>
        Object.hasOwn(reference, key) && (key === 'tracks' || candidate[key] === reference[key]),
    )
  );
}

function sameStationarySources(candidate: PCB, basis: PCB): boolean {
  // This is only an eligibility hint. Candidate contents always come from the
  // invalidator and are compared by ownProjectData, including Proxy reads.
  try {
    return (
      ['id', 'thickness', 'zones', 'footprints', 'layers', 'vias', 'graphics', 'nets'] as const
    ).every((key) => {
      const property = Object.getOwnPropertyDescriptor(candidate, key);
      return (
        property?.enumerable && Object.hasOwn(property, 'value') && property.value === basis[key]
      );
    });
  } catch {
    return false;
  }
}

function fillFreeComparison(basis: PCB): PCB {
  const clear = (zone: BoardZone): BoardZone => {
    if (zone.filledPolygons === undefined) return zone;
    const { filledPolygons: _filled, ...rest } = zone;
    return rest;
  };
  return ownProjectData(
    {
      ...basis,
      zones: basis.zones.map(clear),
      footprints: basis.footprints.map((footprint) =>
        footprint.zones?.some((zone) => zone.filledPolygons !== undefined)
          ? { ...footprint, zones: footprint.zones.map(clear) }
          : footprint,
      ),
    },
    basis,
  );
}

// Move can expose contacts on any net when it invalidates a saved fill.
// Shove can hit other nets. Prepare one owned pad at a time in either case.
const preparedMoveContours = new WeakSet<PCB>();
export function* preparePickupContours(basis: PCB, tool: 'move' | 'shove'): Generator<void, void> {
  if (!isOwnedPCB(basis)) return;
  if (tool === 'move' ? preparedMoveContours.has(basis) : trackFillFreeComparisons.has(basis))
    return;
  let remaining = 60_000;
  for (const footprint of basis.footprints) {
    for (const pad of footprint.pads) {
      if (pad.netId && padCopperLayers(basis, footprint, pad).length) {
        const polygon = borrowPCBPadCopperContour(footprint, pad);
        remaining -= polygon.outer.length;
        for (const hole of polygon.holes) remaining -= hole.length;
        if (remaining <= 0) return;
        if (tool === 'move') preparePCBPadContacts(footprint, pad);
        else if (pad.shape !== 'circle') preparePCBRouterPad(footprint, pad);
      }
      yield;
    }
  }
  if (tool === 'move') preparedMoveContours.add(basis);
}

/** Bound speculative whole-board work after the interruptible contour pass.
 * The gesture itself always uses the normal geometry limits. */
export function canPrepareFootprintPickup(basis: PCB) {
  if (!preparedMoveContours.has(basis)) return false;
  let contacts = basis.tracks.length + basis.vias.length;
  for (const footprint of basis.footprints) contacts += footprint.pads.length;
  return contacts <= 2048;
}

/** Prepare only the unchanged copper of an armed gesture. This keeps
 * owned pad geometry and per-net partitions warm in the renderer even if the
 * initial display was prepared in a worker. No worker mask participates. */
export function preparePickupAirwires(basis: PCB) {
  if (!isOwnedPCB(basis) || trackFillFreeComparisons.has(basis)) return;
  const filled = (zone: BoardZone) => zone.filledPolygons !== undefined;
  if (!basis.zones.some(filled) && !basis.footprints.some((fp) => fp.zones?.some(filled))) return;
  const comparison = fillFreeComparison(basis);
  analyzePCBConnectivity(comparison);
  trackFillFreeComparisons.set(basis, comparison);
}

/** Detach a local successful track proposal once, with its final saved-fill
 * invalidation. Ownership certifies immutable input, never semantic acceptance:
 * Core still validates this complete board before any document publication. */
export function preparePCBTrackPresentation(basis: PCB, preview: PCBTrackDragPreview) {
  if (preview.error || preview.board === basis || !isOwnedPCB(basis)) return preview;
  return { ...preview, board: preparePCBTrackCandidate(basis, preview.board) };
}

/** Properties and drag share the fill-free pose. Keeping the unchanged
 * footprint array allows the same per-net connectivity work to be reused. */
export function preparePCBTrackCandidate(basis: PCB, candidate: PCB): PCB {
  if (candidate === basis || !isOwnedPCB(basis)) return candidate;
  const invalidated = invalidatePCBFill(basis, candidate);
  // The original invalidator decides whether anything is stale. In particular,
  // no-op, lock-only and already fill-free candidates never adopt cleared data.
  const stationary =
    invalidated !== candidate &&
    sameStationarySources(candidate, basis) &&
    !invalidated.zones.some((zone) => zone.filledPolygons !== undefined) &&
    !invalidated.footprints.some((footprint) =>
      footprint.zones?.some((zone) => zone.filledPolygons !== undefined),
    );
  let comparison = stationary ? trackFillFreeComparisons.get(basis) : undefined;
  if (stationary && !comparison) {
    try {
      comparison = fillFreeComparison(basis);
    } catch {
      // Deriving a comparison must not add an acceptance gate or alter the
      // original candidate's nesting/count errors. Retry the normal copy.
    }
  }
  const board = ownProjectData(invalidated, comparison ?? basis);
  // Failed candidate detachment cannot publish a comparison. Actual candidate
  // contents are never replaced by the comparison, even for untrusted drafts.
  if (comparison) trackFillFreeComparisons.set(basis, comparison);
  return board;
}
