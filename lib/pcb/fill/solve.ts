import { nativeZoneLayerId } from '../../kicad/project-identity';
import { layoutKernel } from '../../kernel/runtime';
import { refillArtwork, refillRegion } from './native';
import { emptyBounds, type GeometryBounds, includePoint, pointBounds } from '../../point-bounds';
import type { Point } from '../../circuit';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from '../../project/immutable';
import {
  type BoardLine,
  type BoardZone,
  type CopperLayer,
  invalidatePCBFill,
  isUnassignedSavedCopperZone,
  type Pad,
  type PCB,
  pcbFillInputsChanged,
  requireSupportedPCBCopper,
  samePCBTrackCopper,
} from '../board';
import { type PCBFillRuleContext, samePCBFillRules } from '../clearance-sources';
import { makeBoundsIndex, queryBoundsIndex } from '../collision';
import { resolvePCBPrunedCopper } from '../checks/pruned-copper';
import { padCopperLayers, partitionPCBRoutingCopper } from '../connectivity';
import { type Spoke, reliefObstacles, thermalSpokes } from './thermal';
import { projectFillClearance, preparePCBFillRules, teardropQueryMargin } from './rules';
import { footprintPoint, padPosition } from '../layout';
import { borrowPCBPadCopperContour } from '../pad-contour';
import {
  prepareBoardOutline,
  circlePolygon,
  circularClearance,
  clearanceOffset,
  clipCopperZone,
  sameCopperZoneClip,
  copperFillContour,
  type CopperZoneClip,
  filledCopperPolygons,
  filledZonePolygons,
  intersectPolygons,
  offsetPolygons,
  padCornerChordLoss,
  simplePadClearance,
  padDrillPolygon,
  padPolygon,
  type Polygon,
  polygonArea,
  pourKeepoutPolygons,
  subtractPolygons,
  trackClearancePolygons,
  worldZones,
  zonePolygon,
  nativeCustomPadCopperPolygons,
  nativeCustomPadCopperTolerance,
} from '../polygons';
import {
  defaultPCBIslandAreaMin,
  pcbPadCopperClearance,
  pcbPadZoneConnection,
} from '../zone-settings';
import { MAX_SAVED_PCB_FILL_VERTICES } from '../../project/size-limits';

type CopperFillPolygon = Polygon & { island?: true };

/** A complete, pure solve input. The committing Core retains the board and
 * write set separately from any structured clone sent for computation. */
export type PCBFillPlan = {
  board: PCB;
  minimumClearance: number;
  affectedLayers?: ReadonlySet<CopperLayer>;
  targets?: ReadonlySet<string>;
  /** A private batch of solid tapers, never ordinary native pours. */
  teardropClips?: true;
  rules?: PCBFillRuleContext;
};

/** Enable/fill one board zone and its affected accepted neighbours in one edit.
 * Unfilled peers stay unfilled; changed participation refreshes existing pours.
 */
export function planCopperFill(
  board: PCB,
  zoneId?: string,
  clearance?: number,
  rules?: PCBFillRuleContext,
): PCBFillPlan {
  clearance ??= projectFillClearance(rules);
  if (zoneId === undefined) {
    requireFillNets(board);
    return { board, minimumClearance: clearance, rules };
  }
  const zone = board.zones.find((item) => item.id === zoneId);
  if (zone?.teardrop) throw new Error('Use Teardrops to update generated copper.');
  if (!zone || zone.keepout || !zone.layer.endsWith('.Cu'))
    throw new Error('Select an existing board copper zone to fill.');
  if (!zone.outline.length) throw new Error('A zone needs an outline before it can be filled.');
  const enabled = invalidatePCBFill(board, {
    ...board,
    zones: board.zones.map((item) =>
      item.id === zoneId
        ? { ...item, fillEnabled: true, clearance: Math.max(item.clearance, clearance) }
        : item,
    ),
  });
  requireFillNets(enabled);
  const changed = pcbFillInputsChanged(board, enabled);
  // A newly solved zone can expand into a neighbour's previously accepted gap.
  // Re-solve the existing same-layer pours together, never enabling unfilled peers.
  const targets = new Set([
    zoneId,
    ...worldZones(board)
      .filter(
        (item) =>
          !item.keepout &&
          item.fillEnabled !== false &&
          item.filledPolygons !== undefined &&
          (changed || item.layer === zone.layer),
      )
      .map((item) => item.id),
  ]);
  return {
    board: enabled,
    minimumClearance: clearance,
    affectedLayers: changed ? undefined : new Set([zone.layer as CopperLayer]),
    targets,
    rules,
  };
}

export function fillCopperZone(
  board: PCB,
  zoneId: string,
  clearance?: number,
  rules?: PCBFillRuleContext,
): PCB {
  return solveCopperFill(planCopperFill(board, zoneId, clearance, rules));
}

/** Bounded manual fill calculation. Persist only after the entire operation succeeds. */
export function copperPolygons(
  board: PCB,
  minimumClearance?: number,
  rules?: PCBFillRuleContext,
): Map<string, Polygon[]> {
  const { finish } = prepareCopperPolygons(
    board,
    minimumClearance ?? projectFillClearance(rules),
    undefined,
    undefined,
    false,
    rules,
  );
  return finish().polygons;
}

const strokedTrackObstacles = new WeakMap<object, Map<number, Polygon[]>>();

function foreignTrackObstacle(track: PCB['tracks'][number], clearance: number): Polygon[] {
  if (!isOwnedProjectNode(track)) return trackClearancePolygons(track, clearance);
  const bucket = strokedTrackObstacles.get(track) ?? new Map<number, Polygon[]>();
  const saved = bucket.get(clearance);
  if (saved) return saved;
  const polygons = trackClearancePolygons(track, clearance);
  if (bucket.size >= 64) bucket.delete(bucket.keys().next().value!);
  bucket.set(clearance, polygons);
  strokedTrackObstacles.set(track, bucket);
  return polygons;
}

// The whole-board record needs only saved contours. An untargeted zone
// participated in the calculation but has no contours to restore.
type FillMemory = {
  fingerprint: string;
  zones: Map<string, BoardZone['filledPolygons']>;
};
const zoneFillMemory = new WeakMap<object, FillMemory>();

function fillNumber(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Copper fill input is not finite.');
  return Object.is(value, -0) ? 0 : value;
}
const fillPoint = (point: Point) => [fillNumber(point.x), fillNumber(point.y)];

function fillEdge(graphic: BoardLine) {
  if (graphic.layer !== 'Edge.Cuts') return [];
  return [
    {
      kind: graphic.kind ?? 'line',
      start: fillPoint(graphic.start),
      end: fillPoint(graphic.end),
      mid: graphic.mid ? fillPoint(graphic.mid) : null,
      points: graphic.points ? graphic.points.map(fillPoint) : null,
      roundedRectRadius: graphic.roundedRectRadius ?? null,
      polygonArcs: graphic.polygonArcs?.map(({ vertex, mid }) => [vertex, fillPoint(mid)]),
    },
  ];
}

function fillZone(zone: BoardZone) {
  return {
    id: zone.id,
    netId: zone.netId,
    layer: zone.layer,
    outline: zone.outline.map(fillPoint),
    holes: (zone.holes ?? []).map((hole) => hole.map(fillPoint)),
    clearance: fillNumber(zone.clearance),
    minThickness: fillNumber(zone.minThickness),
    thermalGap: fillNumber(zone.thermalGap),
    thermalBridge: fillNumber(zone.thermalBridge),
    cornerSmoothing: zone.cornerSmoothing,
    priority: zone.priority ?? 0,
    padConnection: zone.padConnection ?? null,
    islandRemovalMode: zone.islandRemovalMode ?? 0,
    islandAreaMin: zone.islandAreaMin ?? defaultPCBIslandAreaMin,
    fillEnabled: zone.fillEnabled !== false,
    keepout: zone.keepout ? { copperpour: zone.keepout.copperpour } : null,
  };
}

function fillPad(pad: Pad) {
  const offset = pad.drillOffset ?? { x: 0, y: 0 };
  return {
    number: pad.number,
    x: fillNumber(pad.x),
    y: fillNumber(pad.y),
    rotation: fillNumber(pad.rotation),
    type: pad.type,
    shape: pad.shape,
    size: fillPoint(pad.size),
    nativeCustomPad: pad.nativeCustomPad,
    customAnchor: pad.customAnchor,
    outline: pad.outline?.map(fillPoint),
    trapezoidDelta: pad.trapezoidDelta && fillPoint(pad.trapezoidDelta),
    drill: pad.drill === undefined ? null : fillNumber(pad.drill),
    drillSlot: pad.drillSlot ? [pad.drillSlot.axis, fillNumber(pad.drillSlot.length)] : null,
    netId: pad.netId,
    layers: pad.layers ?? null,
    drillOffset: [fillNumber(offset.x), fillNumber(offset.y)],
    roundrectRatio: pad.shape === 'roundrect' ? (pad.roundrectRatio ?? 0) : null,
    chamferRatio: pad.chamferRatio === undefined ? null : fillNumber(pad.chamferRatio),
    chamfer: pad.chamfer ?? null,
    thermalBridgeAngle: pad.thermalBridgeAngle ?? null,
    zoneConnect: pad.zoneConnect === undefined ? null : pad.zoneConnect,
    copperClearance: pad.copperClearance,
    thermalGap: pad.thermalGap,
    thermalBridge: pad.thermalBridge,
  };
}

/** Exact inputs of the pour and its island classification. Numbers keep their
 * full values; matching records are identical, not a hash of those values. */
function copperFillFingerprint(
  board: PCB,
  minimumClearance: number,
  rules?: PCBFillRuleContext,
): string {
  return JSON.stringify({
    clearance: fillNumber(minimumClearance),
    rules,
    nets: board.nets,
    layers: board.layers,
    artwork: board.graphics.filter((g) => g.text?.knockout && g.layer.endsWith('.Cu')),
    edges: board.graphics.flatMap(fillEdge),
    zones: board.zones.map(fillZone),
    footprints: board.footprints.map((footprint) => ({
      reference: footprint.reference,
      x: fillNumber(footprint.x),
      y: fillNumber(footprint.y),
      rotation: fillNumber(footprint.rotation),
      side: footprint.side,
      zoneConnect: footprint.zoneConnect,
      copperClearance: footprint.copperClearance,
      netTiePadGroups: footprint.netTiePadGroups,
      bridges: footprint.netTiePadGroups?.length
        ? footprint.graphics.filter((g) => g.layer.endsWith('.Cu'))
        : undefined,
      edges: footprint.graphics.flatMap(fillEdge),
      pads: footprint.pads.map(fillPad),
      zones: (footprint.zones ?? []).map(fillZone),
    })),
    tracks: board.tracks.map((track) => ({
      netId: track.netId,
      layer: track.layer,
      width: fillNumber(track.width),
      start: fillPoint(track.start),
      end: fillPoint(track.end),
    })),
    vias: board.vias.map((via) => ({
      netId: via.netId,
      x: fillNumber(via.x),
      y: fillNumber(via.y),
      diameter: fillNumber(via.diameter),
      drill: fillNumber(via.drill),
    })),
  });
}

function fillAnchors(board: PCB): object[] {
  return [board.tracks, board.vias, board.graphics, board.zones, board.footprints, board.layers];
}

function recallFill(board: PCB, fingerprint: string): FillMemory | undefined {
  for (const anchor of fillAnchors(board)) {
    const memory = zoneFillMemory.get(anchor);
    if (memory?.fingerprint === fingerprint) return memory;
  }
  return undefined;
}

function retainFill(board: PCB, memory: FillMemory) {
  for (const anchor of fillAnchors(board)) zoneFillMemory.set(anchor, memory);
}

function applyCopperIslandPolicy(
  board: PCB,
  zones: readonly BoardZone[],
  fills: Map<string, CopperFillPolygon[]>,
  physical: Map<Pad, Polygon[]>,
  selected?: ReadonlySet<string>,
  flashed?: ReturnType<typeof resolvePCBPrunedCopper>['vias'],
) {
  const targets = zones.filter(
    (zone) => !zone.teardrop && (!selected || selected.has(zone.id)) && fills.get(zone.id)?.length,
  );
  if (!targets.length) return;
  const nets = new Set(targets.map((zone) => zone.netId));
  const pads = board.footprints.flatMap((footprint) =>
    footprint.pads.flatMap((pad) => {
      if (!pad.netId || !nets.has(pad.netId)) return [];
      const layers = padCopperLayers(board, footprint, pad);
      const copper = physical.get(pad);
      if (copper && layers.length) {
        const netId = pad.netId;
        const lands = pad.drill
          ? subtractPolygons(copper, [{ outer: padDrillPolygon(footprint, pad), holes: [] }])
          : copper;
        return lands.map((polygon, i) => ({
          id: 'land:' + pad.id + ':' + i,
          netId,
          layers,
          polygon,
        }));
      }
      return layers.length
        ? [
            {
              id: pad.id,
              netId: pad.netId,
              layers,
              polygon: borrowPCBPadCopperContour(footprint, pad),
            },
          ]
        : [];
    }),
  );
  if (!pads.length) return;
  function viaLayers(via: PCB['vias'][number]) {
    if (!via.removeUnusedLayers) return board.layers;
    const layers = flashed?.get(via);
    if (!layers) throw new Error('Missing conditional via copper layers.');
    return [...layers];
  }
  const vias = board.vias.flatMap((via) =>
    via.netId && nets.has(via.netId)
      ? [
          {
            id: via.id,
            netId: via.netId,
            layers: viaLayers(via),
            polygon: {
              outer: circlePolygon(via, via.diameter / 2),
              holes: [circlePolygon(via, via.drill / 2)],
            },
          },
        ]
      : [],
  );
  const saved = selected ? filledCopperPolygons(board) : undefined;
  const piecesByZone = new Map(
    zones.flatMap((zone) => {
      const netId = zone.netId;
      if (!netId || !nets.has(netId)) return [];
      const polygons =
        !selected || selected.has(zone.id)
          ? (fills.get(zone.id) ?? saved?.get(zone.id))
          : saved?.get(zone.id);
      return [
        [
          zone.id,
          (polygons ?? []).map((polygon, index) => ({
            id: `fill:${zone.id}:${index}`,
            netId,
            layers: [zone.layer],
            polygon,
          })),
        ] as const,
      ];
    }),
  );
  let work = 0;
  const partition = partitionPCBRoutingCopper(
    board.tracks.filter((track) => nets.has(track.netId)),
    [...pads, ...vias, ...[...piecesByZone.values()].flat()],
    (units = 1) => {
      work += units;
      if (work > 2_000_000) throw new Error('Copper island detection exceeds the geometry limit.');
    },
  );
  const connected = new Set(pads.map((pad) => partition.get(pad.id)));
  for (const zone of targets) {
    const pieces = piecesByZone.get(zone.id)!;
    if (!pieces.some((piece) => connected.has(partition.get(piece.id)))) continue;
    fills.set(
      zone.id,
      pieces.flatMap((piece) => {
        if (connected.has(partition.get(piece.id))) return [piece.polygon];
        const retain =
          zone.islandRemovalMode === 1 ||
          (zone.islandRemovalMode === 2 &&
            polygonArea(piece.polygon) >= (zone.islandAreaMin ?? defaultPCBIslandAreaMin));
        return retain ? [{ ...piece.polygon, island: true }] : [];
      }),
    );
  }
}

function clipVertices(polygons: Polygon[]) {
  return polygons.reduce(
    (n, p) => n + p.outer.length + p.holes.reduce((s, h) => s + h.length, 0),
    0,
  );
}

function clipSize(job: CopperZoneClip) {
  let total = 0;
  let largest = 0;
  for (const source of job.priority) {
    const points = clipVertices(Array.isArray(source) ? source : source.polygons);
    if (!Array.isArray(source)) largest = Math.max(largest, points);
    total += points;
  }
  return { inputs: total + clipVertices(job.region) + clipVertices(job.obstacles), largest };
}

type FinalClip = { id: string; job: CopperZoneClip; inputs: number; largest: number };
type Batches<T> = [T[], T[]];
export type CopperClipBatches = Batches<CopperZoneClip>;
export type CopperClipResults = Batches<Polygon[]>;

const denseClip = 16_384;
const maxClipTransfer = 100_000;

function splitFinalClips(clips: FinalClip[], inputs: number): Batches<FinalClip> | undefined {
  if (clips.length < 2) return;
  if (
    clips.length >= 4 &&
    inputs >= maxClipTransfer &&
    clips.every((clip) => clip.inputs >= denseClip)
  ) {
    // Busy inner layers can have very small priority offsets. Balance the
    // whole inputs, keeping the larger group on the warm engine. The smaller
    // group fits in one transfer since we deferred at most twice that much.
    const groups: Batches<FinalClip> = [[], []];
    const sizes = [0, 0];
    for (const clip of clips.toSorted((a, b) => b.inputs - a.inputs)) {
      const side = sizes[0] <= sizes[1] ? 0 : 1;
      groups[side].push(clip);
      sizes[side] += clip.inputs;
    }
    return sizes[0] >= sizes[1] ? groups : [groups[1], groups[0]];
  }
  const [a, b] = clips
    .filter(({ largest }) => largest >= 512)
    .slice(0, 2)
    .sort((a, b) => b.largest - a.largest);
  if (
    b &&
    ((a.inputs >= denseClip && b.inputs >= denseClip) ||
      (b.largest >= 1024 && a.largest + b.largest >= 4096))
  )
    return [[a], [b]];
}

// A higher pour can block many lower pours at the same clearance, including
// their thermal probes. Only the private pre-island results of this solve
// are keys. Keep the unexpanded jobs for worker budgets and exact comparison.
function preparePriorityOffsets() {
  const offsets = new Map<Polygon[], Map<number, Polygon[]>>();
  let remaining = 100_000;
  const vertical = new Map<Polygon[], GeometryBounds>();
  function bounds(polygons: Polygon[]) {
    const value = emptyBounds();
    for (const { outer } of polygons) for (const point of outer) includePoint(value, point);
    return value;
  }
  return (job: CopperZoneClip): CopperZoneClip => {
    if (!job.priority.length) return job;
    const region = bounds(job.region);
    const priority = job.priority.map((source) => {
      if (Array.isArray(source)) return source;
      const { polygons, gap } = source;
      // A round offset wholly above or below the pour cannot introduce a
      // scanline. Allow for the arc guard, sweep margin and grid rounding.
      let sourceBounds = vertical.get(polygons);
      if (!sourceBounds) {
        sourceBounds = bounds(polygons);
        vertical.set(polygons, sourceBounds);
      }
      if (
        sourceBounds.maxY + gap + 0.02 < region.minY ||
        sourceBounds.minY - gap - 0.02 > region.maxY
      )
        return [];
      const byGap = offsets.get(polygons);
      const previous = byGap?.get(gap);
      if (previous) return previous;
      const expanded = clearanceOffset(polygons, gap);
      // Charge even empty offsets so the number of entries is bounded too.
      const size = Math.max(16, clipVertices(expanded));
      if (size <= remaining) {
        remaining -= size;
        if (byGap) byGap.set(gap, expanded);
        else offsets.set(polygons, new Map([[gap, expanded]]));
      }
      return expanded;
    });
    return { ...job, priority };
  };
}

// A front-side edit can leave the entire back-side clipping job intact.
// Keep one bounded set per owned net list, separate from the per-revision
// contours. These private results precede the board-wide island calculation.
type ClipMemory = {
  kernel: typeof layoutKernel;
  zones: Map<string, { job: CopperZoneClip; polygons: Polygon[] }>;
  remaining: number;
};
const recentClips = new WeakMap<PCB['nets'], ClipMemory>();

function rememberClip(id: string, job: CopperZoneClip, polygons: Polygon[], next: ClipMemory) {
  const output = clipVertices(polygons);
  if (output >= 512 && output <= next.remaining) {
    const size = clipSize(job).inputs + output;
    if (size <= next.remaining) {
      next.remaining -= size;
      next.zones.set(id, { job, polygons });
    }
  }
}

type CopperCalculation = {
  polygons: Map<string, CopperFillPolygon[]>;
  reusedContours: Map<string, NonNullable<BoardZone['filledPolygons']>>;
  stored?: FillMemory;
  clips?: ClipMemory;
};

function prepareCopperPolygons(
  board: PCB,
  minimumClearance: number,
  affectedLayers?: ReadonlySet<CopperLayer>,
  targets?: ReadonlySet<string>,
  reuse = false,
  rules?: PCBFillRuleContext,
  parallel = false,
  teardropClips = false,
): {
  pair?: CopperClipBatches;
  finish: (reply?: CopperClipResults) => CopperCalculation;
} {
  requireSupportedPCBCopper(board, 'Copper refill', 'refill');
  const nativeHatch = (zone: BoardZone) =>
    zone.outline.length && zone.fillEnabled !== false && (zone.hatchPosition || zone.hatchFill);
  if (
    board.zones.some(nativeHatch) ||
    board.footprints.some((footprint) => footprint.zones?.some(nativeHatch))
  )
    throw new Error('Copper refill for native hatch settings requires KiCad.');
  if (board.tuningPatterns?.length)
    throw new Error('Copper refill on boards with native tuning patterns requires KiCad.');
  const empty = {
    polygons: new Map<string, CopperFillPolygon[]>(),
    reusedContours: new Map<string, NonNullable<BoardZone['filledPolygons']>>(),
  };
  if (!Number.isFinite(minimumClearance) || minimumClearance < 0.0001 || minimumClearance > 1000)
    throw new Error('Copper fill clearance must be from 0.0001 to 1000 mm.');
  const zones = worldZones(board).filter((z) => z.layer.endsWith('.Cu'));
  const fills = zones.filter((z) => !z.keepout && z.fillEnabled !== false);
  // Generated copper already has a saved contour. It connects islands and
  // blocks foreign pours, but a normal refill must never reshape it.
  const fixed = fills.filter((z) => z.teardrop);
  const result: Map<string, CopperFillPolygon[]> = fixed.length
    ? filledZonePolygons(fixed)
    : new Map();
  for (const z of fixed)
    if (!result.get(z.id)?.length) throw new Error('A teardrop requires saved copper.');
  const pruned = board.vias.some((v) => v.removeUnusedLayers);
  if (fixed.length || pruned) reuse = false;
  const reusedContours = new Map<string, NonNullable<BoardZone['filledPolygons']>>();
  const independent: FinalClip[] = [];
  let deferredInputs = 0;
  const fresh = new Set<string>();
  const active = (zone: BoardZone) =>
    !affectedLayers || affectedLayers.has(zone.layer as CopperLayer);
  // KiCad compares the original UUID for equal priorities. Match the exact
  // layer IDs produced by native expansion, even after a save and reload.
  const ordered = fills.filter((z) => !z.teardrop && active(z));
  const keys = new Map(ordered.map((z) => [z.id, z.id.toLowerCase()]));
  const layersInUse = new Set(ordered.map((z) => z.layer));
  for (const z of zones)
    for (const layer of layersInUse) {
      if (layer === z.layer) continue;
      const id = nativeZoneLayerId(z.id, layer);
      if (keys.has(id)) keys.set(id, z.id.toLowerCase());
    }
  ordered.sort((a, b) => {
    const x = keys.get(a.id)!,
      y = keys.get(b.id)!;
    return (b.priority ?? 0) - (a.priority ?? 0) || (x < y ? 1 : x > y ? -1 : 0);
  });
  if (!ordered.length) return { finish: () => ({ ...empty, polygons: result }) };
  const fingerprint = reuse ? copperFillFingerprint(board, minimumClearance, rules) : undefined;
  const remembered = fingerprint ? recallFill(board, fingerprint) : undefined;
  const reusable =
    remembered &&
    ordered.every((zone) => {
      const restores = !targets || targets.has(zone.id);
      return restores ? !!remembered.zones.get(zone.id) : remembered.zones.has(zone.id);
    })
      ? remembered
      : undefined;
  if (reusable) {
    for (const zone of ordered) {
      if (targets && !targets.has(zone.id)) continue;
      const contours = reusable.zones.get(zone.id);
      if (!contours) throw new Error('Copper fill reuse is missing its saved contours.');
      reusedContours.set(zone.id, contours);
    }
    return { finish: () => ({ polygons: result, reusedContours }) };
  }
  const layers = new Map<CopperLayer, BoardZone[]>();
  const zoneWork = new Map<CopperLayer, number>();
  for (const zone of zones) {
    if (!active(zone)) continue;
    const layer = zone.layer as CopperLayer;
    const layerZones = layers.get(layer) ?? [];
    layerZones.push(zone);
    layers.set(layer, layerZones);
    zoneWork.set(
      layer,
      (zoneWork.get(layer) ?? 0) +
        zone.outline.length +
        (zone.holes ?? []).reduce((count, hole) => count + hole.length, 0),
    );
  }
  // Charge the broad phase once per candidate and the detailed work only
  // for obstacles that reach this zone's envelope.
  const scans =
    board.tracks.length +
    board.vias.length +
    board.footprints.reduce((n, f) => n + f.pads.length, 0);
  let work = teardropClips
    ? scans
    : ordered.reduce((total, z) => total + scans + (zoneWork.get(z.layer as CopperLayer) ?? 0), 0);
  function charge(units: number) {
    work += units;
    if (work > 1_500_000)
      throw new Error('Copper fill exceeds its geometry work limit. Refill the board in KiCad.');
  }
  charge(0);
  // The checked drill contacts and saved zone connections determine which
  // annuli exist. Do not create a new flash on a previously bare section.
  const pruning = pruned ? resolvePCBPrunedCopper(board, (n = 1) => charge(n)) : undefined;
  if (pruning?.unresolved.length)
    throw new Error('Copper refill cannot resolve every conditional via connection.');
  const priorityOrder = new Map(ordered.map((zone, index) => [zone, index]));
  const lastByLayer = parallel ? new Map(ordered.map((zone) => [zone.layer, zone])) : undefined;
  const ruleLimits = preparePCBFillRules(board, rules);
  // A declared zero edge clearance still needs a guard for chord and grid error.
  const tightEdge = rules?.projectSource !== undefined && ruleLimits.edge === 0;
  const boundary = prepareBoardOutline(board, tightEdge ? 0.001 : undefined).polygons;
  const inset =
    rules?.projectSource !== undefined
      ? offsetPolygons(boundary, -(tightEdge ? 0.002 : ruleLimits.edge))
      : undefined;
  const physical = new Map<Pad, Polygon[]>();
  const tracks = board.tracks.map((track) => ({
    track,
    bounds: pointBounds([track.start, track.end], track.width / 2),
    operand: ruleLimits.track(track),
  }));
  const vias = board.vias.map((via) => ({
    via,
    bounds: pointBounds([via], via.diameter / 2),
    operand: ruleLimits.via(via),
  }));
  // Mechanical openings have no copper land. Compute their all-layer
  // keepouts once, retaining local pad and footprint clearance overrides.
  const mechanical: Polygon[] = [];
  const pads = board.footprints.flatMap((f) =>
    f.pads.flatMap((p) => {
      if (p.type === 'np_thru_hole') {
        const hole = ruleLimits.mechanicalHole(f, p);
        charge(hole.outer.length);
        mechanical.push(hole);
        return [];
      }
      if (p.nativeCustomPad && !p.drill && !padCopperLayers(board, f, p).length) return [];
      if (p.nativeCustomPad && p.nativeCustomPad.clearance !== 'outline')
        throw new Error('Copper refill requires native custom pads with outline clearance.');
      const shapes = p.nativeCustomPad ? nativeCustomPadCopperPolygons(f, p) : [padPolygon(f, p)];
      if (p.nativeCustomPad) {
        physical.set(p, shapes);
        for (const shape of shapes)
          charge(shape.outer.length + shape.holes.reduce((n, h) => n + h.length, 0));
      }
      return [
        {
          f,
          p,
          shapes,
          bounds: pointBounds(shapes.flatMap((s) => s.outer)),
          operand: ruleLimits.pad(f, p, shapes),
        },
      ];
    }),
  );
  const artwork = refillArtwork(board, charge).map(({ layer, shape, tie }) => {
    const connected = new Set<string>();
    if (tie) {
      charge(pads.length);
      const contacts = pads.filter(({ f, p, shapes }) => {
        if (f !== tie || !padCopperLayers(board, f, p).some((l) => l === layer)) return false;
        charge(shape.outer.length + shapes.reduce((n, s) => n + s.outer.length, 0));
        return intersectPolygons([shape], shapes).length > 0;
      });
      if (
        new Set(contacts.map(({ p }) => p.number)).size >= 2 &&
        tie.netTiePadGroups?.some((group) => {
          const numbers = new Set(group.split(',').map((n) => n.trim()));
          return contacts.every(({ p }) => numbers.has(p.number));
        })
      )
        for (const { p } of contacts) if (p.netId) connected.add(p.netId);
    }
    return { layer, shape, connected, operand: tie ? ruleLimits.artwork(shape) : undefined };
  });
  const drills = [
    ...board.vias.map((v) => ({
      netId: v.netId,
      polygon: { outer: circlePolygon(v, v.drill / 2), holes: [] },
    })),
    ...pads
      .filter(({ p }) => p.drill)
      .map(({ f, p }) => ({
        netId: p.type === 'thru_hole' ? p.netId : null,
        polygon: { outer: padDrillPolygon(f, p), holes: [] },
      })),
  ];
  // These are private geometries derived above, never caller-owned contours.
  // Keep one effective offset per generated shape for this calculation only.
  const expandedPads = new Map<Pad, { gap: number; shape: Polygon }>();
  const inflated = new Map<Polygon, { gap: number; polygons: Polygon[] }>();
  const obstacle = (shape: Polygon, gap: number) => {
    const saved = inflated.get(shape);
    if (saved?.gap === gap) return saved.polygons;
    const polygons = clearanceOffset([shape], gap);
    inflated.set(shape, { gap, polygons });
    return polygons;
  };
  // Each new teardrop covers a tiny part of the PCB. Index physical
  // obstacles once per batch, including local clearances and drill spans.
  // Stable source order keeps the two clipping engines on identical inputs.
  // Ordinary pours retain every scanline, including distant obstacles.
  const spend = () => charge(1);
  function nearby<T>(items: T[], bounds: (item: T) => GeometryBounds) {
    if (!teardropClips || !items.length) return () => items;
    const index = makeBoundsIndex(
      items.map((item, i) => ({ ...bounds(item), i })),
      spend,
    );
    return (envelope: GeometryBounds, margin: number) => {
      const ids: number[] = [];
      queryBoundsIndex(index, envelope, margin, (hit) => ids.push(hit.i), spend);
      ids.sort((a, b) => {
        spend();
        return a - b;
      });
      return ids.map((i) => items[i]);
    };
  }
  const ceiling = teardropClips ? ruleLimits.maximumGap() : 0;
  const nearTracks = nearby(tracks, (t) => t.bounds);
  const nearVias = nearby(vias, (v) => v.bounds);
  const nearDrills = nearby(drills, (d) => pointBounds(d.polygon.outer));
  const nearMechanical = nearby(mechanical, (p) => pointBounds(p.outer));
  const nearArtwork = nearby(artwork, (a) => pointBounds(a.shape.outer));
  const nearPads = nearby(pads, ({ shapes, p, operand }) =>
    pointBounds(
      shapes.flatMap((s) => s.outer),
      Math.max(operand.localClearance ?? 0, p.thermalGap ?? 0) +
        (p.nativeCustomPad ? nativeCustomPadCopperTolerance : padCornerChordLoss(p)),
    ),
  );
  const nearZones = nearby(zones, (z) =>
    pointBounds(z.teardrop ? result.get(z.id)!.flatMap((p) => p.outer) : z.outline, z.clearance),
  );
  // These candidates all use the same clearance floor and edge inset.
  const localBoundary = teardropClips
    ? (inset ?? offsetPolygons(boundary, -Math.max(minimumClearance, ruleLimits.edge)))
    : undefined;
  const withOffsets = preparePriorityOffsets();
  const prior = reuse ? recentClips.get(board.nets) : undefined;
  const clips: ClipMemory | undefined = reuse
    ? { kernel: layoutKernel, zones: new Map(), remaining: 120_000 }
    : undefined;
  const stored: FillMemory | undefined = fingerprint
    ? { fingerprint, zones: new Map() }
    : undefined;
  for (const z of ordered) {
    if (fingerprint && (!targets || targets.has(z.id))) fresh.add(z.id);
    // Explicit zone minima remain floors; native rules apply to each foreign pair.
    const clearance = Math.max(z.clearance, minimumClearance);
    const zoneOperand = ruleLimits.zone(z);
    const outline = refillRegion(
      z,
      layers.get(z.layer as CopperLayer) ?? [],
      ruleLimits.externalFillets,
      charge,
    );
    const envelope = pointBounds(outline.flatMap((p) => p.outer));
    const margin = teardropQueryMargin(ceiling, clearance, z.thermalGap);
    const peers = teardropClips
      ? nearZones(envelope, margin).filter((other) => other.layer === z.layer)
      : (layers.get(z.layer as CopperLayer) ?? []);
    const region = intersectPolygons(
      outline,
      localBoundary ?? inset ?? offsetPolygons(boundary, -Math.max(clearance, ruleLimits.edge)),
    );
    const priority: CopperZoneClip['priority'] = [];
    for (const other of peers) {
      if (teardropClips)
        charge(other.outline.length + (other.holes ?? []).reduce((n, h) => n + h.length, 0));
      if (other.id === z.id) continue;
      if (other.teardrop) {
        if (other.netId !== z.netId) {
          const gap = ruleLimits.gap(
            zoneOperand,
            ruleLimits.zone(other),
            Math.max(clearance, other.clearance),
          );
          priority.push({ polygons: result.get(other.id)!, gap });
        }
      } else if (other.keepout?.copperpour) priority.push(pourKeepoutPolygons(other));
      else if (
        !other.keepout &&
        other.fillEnabled !== false &&
        other.netId === z.netId &&
        (other.priority ?? 0) > (z.priority ?? 0)
      ) {
        // The higher-priority outline owns its pad connection style even
        // where its reliefs leave gaps in the saved copper.
        priority.push([zonePolygon(other)]);
      } else if (
        !other.keepout &&
        other.fillEnabled !== false &&
        other.netId !== z.netId &&
        priorityOrder.get(other)! < priorityOrder.get(z)!
      ) {
        const polygons = result.get(other.id)!;
        const gap = ruleLimits.gap(
          zoneOperand,
          ruleLimits.zone(other),
          Math.max(clearance, other.clearance),
        );
        priority.push({ polygons, gap });
      }
    }
    const blocked: Polygon[] = [];
    // Keep every lateral scanline that can affect rounding in this zone.
    const reaches = (bounds: GeometryBounds, margin: number) =>
      bounds.minY <= envelope.maxY + margin && bounds.maxY >= envelope.minY - margin;
    for (const { layer, shape, operand, connected } of nearArtwork(envelope, margin))
      if (layer === z.layer && !(z.netId && connected.has(z.netId))) {
        charge(shape.outer.length);
        if (operand)
          blocked.push(...obstacle(shape, ruleLimits.gap(zoneOperand, operand, clearance)));
        else blocked.push(shape);
      }
    for (const { track, operand, bounds } of nearTracks(envelope, margin))
      if (track.layer === z.layer && track.netId !== z.netId) {
        const gap = ruleLimits.gap(zoneOperand, operand, clearance);
        if (!reaches(bounds, gap + 0.02)) continue;
        charge(8);
        blocked.push(...foreignTrackObstacle(track, gap));
      }
    for (const { via, operand, bounds } of nearVias(envelope, margin)) {
      const bare = pruning?.vias.get(via)?.has(z.layer as CopperLayer) === false;
      if (!bare && via.netId === z.netId) continue;
      const pairGap =
        via.netId === z.netId ? clearance : ruleLimits.gap(zoneOperand, operand, clearance);
      const gap = bare ? Math.max(ruleLimits.hole, pairGap) : pairGap;
      if (!reaches(bounds, gap + 0.02)) continue;
      charge(24);
      blocked.push(circularClearance(via, (bare ? via.drill : via.diameter) / 2 + gap));
    }
    const thermal: Polygon[] = [];
    const bores: Polygon[] = [];
    const spokes: Spoke[] = [];
    for (const { f, p, shapes, bounds, operand } of nearPads(envelope, margin)) {
      const present =
        (p.type !== 'smd' && !p.nativeCustomPad) ||
        (p.layers
          ? p.layers.includes('*.Cu') || p.layers.includes(z.layer)
          : z.layer === (f.side === 'front' ? 'F.Cu' : 'B.Cu'));
      if (!present) continue;
      const connection = pcbPadZoneConnection(f, p, z);
      if (!p.netId || p.netId !== z.netId || connection === 'none') {
        const padClearance =
          p.netId === z.netId
            ? Math.max(clearance, pcbPadCopperClearance(f, p) ?? 0)
            : ruleLimits.gap(zoneOperand, operand, clearance);
        if (!reaches(bounds, padClearance + 0.02 + padCornerChordLoss(p))) continue;
        charge(p.nativeCustomPad ? shapes.reduce((n, s) => n + s.outer.length, 0) : 36);
        if (!p.nativeCustomPad && p.shape === 'circle')
          blocked.push(circularClearance(padPosition(f, p), p.size.x / 2 + padClearance));
        else if (
          !p.nativeCustomPad &&
          !p.outline &&
          !p.chamfer?.length &&
          (p.shape === 'rect' || p.shape === 'roundrect' || p.shape === 'oval')
        ) {
          let saved = expandedPads.get(p);
          if (saved?.gap !== padClearance) {
            saved = { gap: padClearance, shape: simplePadClearance(f, p, padClearance) };
            expandedPads.set(p, saved);
          }
          blocked.push(saved.shape);
        } else {
          for (const shape of shapes)
            blocked.push(
              ...obstacle(
                shape,
                padClearance +
                  (p.nativeCustomPad ? nativeCustomPadCopperTolerance : padCornerChordLoss(p)),
              ),
            );
        }
      } else if (connection === 'thermal') {
        const thermalGap = p.thermalGap || z.thermalGap;
        const thermalBridge = Math.min(p.thermalBridge || z.thermalBridge, p.size.x, p.size.y);
        if (!reaches(bounds, thermalGap + 0.02)) continue;
        charge(36);
        if (p.drill) bores.push({ outer: padDrillPolygon(f, p), holes: [] });
        const gap = offsetPolygons(shapes, thermalGap);
        if (thermalBridge < z.minThickness) {
          thermal.push(...gap);
          continue;
        }
        thermal.push(...gap);
        spokes.push(...thermalSpokes(f, p, shapes, thermalGap, thermalBridge, z.minThickness));
      }
    }
    // A solid pad or same-net via retains copper over the drill. Thermal
    // spokes stop at the bore, without a foreign-hole clearance.
    const holes = nearDrills(envelope, margin)
      .filter(({ netId }) => !netId || netId !== z.netId)
      .flatMap(({ polygon }) =>
        ruleLimits.hole > 0 ? obstacle(polygon, ruleLimits.hole) : [polygon],
      )
      .concat(nearMechanical(envelope, margin));
    const job = {
      region,
      priority,
      obstacles: [...blocked, ...holes],
      thickness: z.minThickness,
    };
    // A thermal probe and its final clip use the same priority offsets,
    // including entries too large for the shared solve cache.
    const probe = spokes.length ? withOffsets(job) : undefined;
    if (thermal.length) {
      job.obstacles = blocked.concat(
        reliefObstacles(probe ?? job, thermal, spokes, charge),
        holes,
        bores,
      );
    }
    // Only the last pour on a layer has no dependent clipping left. Preserve
    // its slot in the global priority order while planning other layers.
    if (lastByLayer?.get(z.layer) === z) {
      const { inputs, largest } = clipSize(job);
      if (
        inputs <= maxClipTransfer &&
        deferredInputs + inputs <= 2 * maxClipTransfer &&
        (largest >= 1024 || (inputs >= denseClip && (largest >= 512 || lastByLayer.size >= 4)))
      ) {
        independent.push({ id: z.id, job, inputs, largest });
        deferredInputs += inputs;
        result.set(z.id, []);
        continue;
      }
    }
    const cached = prior && prior.kernel === layoutKernel ? prior.zones.get(z.id) : undefined;
    const polygons =
      cached && sameCopperZoneClip(job, cached.job)
        ? cached.polygons
        : clipCopperZone(probe ? { ...job, priority: probe.priority } : withOffsets(job));
    if (clips) rememberClip(z.id, job, polygons, clips);
    result.set(z.id, polygons);
    stored?.zones.set(z.id, undefined);
  }
  const groups = splitFinalClips(independent, deferredInputs);
  for (const clip of independent)
    if (!groups || (!groups[0].includes(clip) && !groups[1].includes(clip)))
      result.set(clip.id, clipCopperZone(withOffsets(clip.job)));
  return {
    pair: groups && [groups[0].map((c) => c.job), groups[1].map((c) => c.job)],
    finish(reply) {
      if (groups) {
        if (reply?.length !== 2) throw new Error('Missing copper zone calculation.');
        for (const [side, clips] of groups.entries()) {
          const batch = reply[side];
          if (!Array.isArray(batch) || batch.length !== clips.length)
            throw new Error('Missing copper zone calculation.');
          for (const [i, clip] of clips.entries()) {
            if (!Array.isArray(batch[i])) throw new Error('Missing copper zone calculation.');
            result.set(clip.id, batch[i]);
          }
        }
      }
      applyCopperIslandPolicy(
        board,
        fills,
        result,
        physical,
        reuse ? fresh : targets,
        pruning?.vias,
      );
      const polygons = reuse
        ? new Map([...fresh].map((id) => [id, result.get(id)!] as const))
        : result;
      return { polygons, reusedContours, stored, clips };
    },
  };
}

function requireFillNets(board: PCB): void {
  const zones = worldZones(board).filter(
    (z) => z.layer.endsWith('.Cu') && !z.keepout && z.fillEnabled !== false,
  );
  if (zones.some(isUnassignedSavedCopperZone))
    throw new Error('Copper refill on boards with unassigned native copper fills requires KiCad.');
  if (zones.some((z) => !z.netId))
    throw new Error('Assign a net to each copper zone before filling.');
}

/** One atomic board replacement: native-style saved fills, in each owner's coordinates. */
export function fillCopperZones(
  board: PCB,
  minimumClearance?: number,
  rules?: PCBFillRuleContext,
): PCB {
  return solveCopperFill(planCopperFill(board, undefined, minimumClearance, rules));
}

export function prepareCopperFill(
  { board, minimumClearance, affectedLayers, targets, rules, teardropClips }: PCBFillPlan,
  parallel = false,
) {
  const { pair, finish } = prepareCopperPolygons(
    board,
    minimumClearance,
    affectedLayers,
    targets,
    false,
    rules,
    parallel &&
      !teardropClips &&
      isOwnedPCB(board) &&
      ((!targets && !affectedLayers) ||
        (!!affectedLayers && affectedLayers.size > 1 && board.zones.some((z) => z.teardrop))),
    teardropClips,
  );
  return {
    pair,
    finish: (reply?: CopperClipResults) =>
      withCopperFills(board, finish(reply).polygons, minimumClearance, targets),
  };
}

export function solveCopperFill(plan: PCBFillPlan): PCB {
  return prepareCopperFill(plan).finish();
}

function withCopperFills(
  board: PCB,
  calculated: ReadonlyMap<string, CopperFillPolygon[]>,
  minimumClearance: number,
  targets?: ReadonlySet<string>,
): PCB {
  let vertices = 0;
  const fill = (z: BoardZone, local = (p: Point) => p): BoardZone => {
    const polygons =
      !z.teardrop && (!targets || targets.has(z.id)) ? calculated.get(z.id) : undefined;
    const result = polygons
      ? {
          ...z,
          clearance: Math.max(z.clearance, minimumClearance),
          filledPolygons: polygons.map((p) => ({
            points: copperFillContour(p).map(local),
            ...(p.island ? { island: true as const } : {}),
          })),
        }
      : z;
    vertices += (result.filledPolygons ?? []).reduce((n, p) => n + p.points.length, 0);
    if (vertices > MAX_SAVED_PCB_FILL_VERTICES)
      throw new Error('Copper fill exceeds the 400,000-vertex board limit.');
    return result;
  };
  return {
    ...board,
    zones: board.zones.map((z) => fill(z)),
    footprints: board.footprints.map((f) => {
      if (!f.zones) return f;
      const zones = f.zones.map((z) =>
        fill(z, (p) =>
          footprintPoint(
            { ...f, x: 0, y: 0, rotation: -f.rotation },
            { x: p.x - f.x, y: p.y - f.y },
          ),
        ),
      );
      return zones.every((zone, index) => zone === f.zones![index]) ? f : { ...f, zones };
    }),
  };
}

// A refreshed immutable preview can pass through Core without calculating the
// same contours twice. Test the one matching basis without keeping abandoned
// poses or older undo bases alive for the rest of the batch.
const refreshedFillBases = new WeakMap<PCB, { basis: WeakSet<PCB>; rules?: PCBFillRuleContext }>();
const localZones = (board: PCB) => [
  ...board.zones,
  ...board.footprints.flatMap((footprint) => footprint.zones ?? []),
];

/** Other-layer pours are independent of a track-only edit. This shortcut is
 * private to internally owned boards; external candidates use the full fill. */
function changedCopperLayers(previous: PCB, next: PCB): ReadonlySet<CopperLayer> | undefined {
  if (!isOwnedPCB(previous) || !isOwnedPCB(next)) return undefined;
  const changed = new Set<CopperLayer>();
  const fixed = (zone: BoardZone) => zone.teardrop !== undefined;
  if (previous.zones.some(fixed) || next.zones.some(fixed)) {
    // Only the saved teardrops have a physical layer. Updating their owner
    // options does not change the padstack or drill on the other layers.
    const ordinary = (board: PCB): PCB => ({
      ...board,
      tracks: next.tracks,
      zones: board.zones.filter((z) => !z.teardrop),
      vias: board.vias.map(({ teardrops: _settings, ...via }) => via),
      footprints: board.footprints.map((f) => ({
        ...f,
        pads: f.pads.map(({ teardrops: _settings, ...pad }) => pad),
      })),
    });
    if (pcbFillInputsChanged(ordinary(previous), ordinary(next))) return undefined;
    const before = new Map(previous.zones.filter(fixed).map((z) => [z.id, z]));
    for (const zone of next.zones) {
      if (!zone.teardrop) continue;
      const old = before.get(zone.id);
      before.delete(zone.id);
      if (zone === old) continue;
      changed.add(zone.layer as CopperLayer);
      if (old) changed.add(old.layer as CopperLayer);
    }
    for (const z of before.values()) changed.add(z.layer as CopperLayer);
  } else if (pcbFillInputsChanged({ ...previous, tracks: next.tracks }, next)) return undefined;
  const remaining = new Map(previous.tracks.map((track) => [track.id, track]));
  for (const track of next.tracks) {
    const prior = remaining.get(track.id);
    remaining.delete(track.id);
    if (prior && samePCBTrackCopper(prior, track)) continue;
    changed.add(track.layer);
    if (prior) changed.add(prior.layer);
  }
  for (const track of remaining.values()) changed.add(track.layer);
  return changed;
}

/** Rule files can assign clearances by net name or footprint reference. */
export function pcbFillRuleInputsChanged(
  previous: PCB,
  next: PCB,
  previousRules?: PCBFillRuleContext,
  rules?: PCBFillRuleContext,
) {
  return (
    !samePCBFillRules(previousRules, rules) ||
    (!!rules?.projectSource &&
      previous.nets !== next.nets &&
      JSON.stringify(previous.nets) !== JSON.stringify(next.nets)) ||
    (!!rules?.rulesSource &&
      previous.footprints !== next.footprints &&
      (previous.footprints.length !== next.footprints.length ||
        previous.footprints.some((f, i) => f.reference !== next.footprints[i].reference)))
  );
}

/** Refresh active saved pours for a copper edit, without enabling other zones.
 * Geometry, effective rules and contours form one complete board candidate.
 * Explicit native contour edits with unchanged copper inputs stay authoritative. */
export function planPCBFillRefresh(
  previous: PCB,
  next: PCB,
  rules?: PCBFillRuleContext,
  previousRules = rules,
): PCB | PCBFillPlan {
  const rulesChanged = pcbFillRuleInputsChanged(previous, next, previousRules, rules);
  const prepared = refreshedFillBases.get(next);
  if (
    (!rulesChanged && previous === next) ||
    previous.id !== next.id ||
    (!rulesChanged && prepared?.basis.has(previous) && samePCBFillRules(prepared.rules, rules))
  )
    return next;
  const previousZones = localZones(previous);
  const nextZones = localZones(next);
  if (
    (!previousZones.some((zone) => zone.filledPolygons !== undefined) &&
      !nextZones.some((zone) => zone.filledPolygons !== undefined)) ||
    (!rulesChanged && !pcbFillInputsChanged(previous, next))
  )
    return next;
  const previouslyFilled = new Set(
    previousZones.filter((zone) => zone.filledPolygons !== undefined).map((zone) => zone.id),
  );
  const targets = nextZones.filter(
    (zone) =>
      zone.layer.endsWith('.Cu') &&
      !zone.teardrop &&
      !zone.keepout &&
      zone.fillEnabled !== false &&
      (previouslyFilled.has(zone.id) || zone.filledPolygons !== undefined),
  );
  if (targets.some((zone) => !zone.netId))
    throw new Error('Assign a net to each active copper zone before updating its fill.');
  const invalidated = invalidatePCBFill(previous, next);
  if (!targets.length) return invalidated;
  const targetIds = new Set(targets.map((zone) => zone.id));
  const affectedLayers = rulesChanged ? undefined : changedCopperLayers(previous, next);
  const previousById = new Map(previousZones.map((zone) => [zone.id, zone]));
  const nextById = new Map(nextZones.map((zone) => [zone.id, zone]));
  // Retain the default for native zero and positive fine-clearance zone values.
  // Project and pair-specific native minima are applied separately by the solver.
  const defaultMinimum = projectFillClearance(rules);
  const effectiveZone = (zone: BoardZone) => {
    if (!targetIds.has(zone.id)) return zone;
    if (affectedLayers && !affectedLayers.has(zone.layer as CopperLayer)) {
      // Pre-cleared previews retain their exact accepted contours on layers
      // whose copper inputs did not change. Current explicit contours win.
      const saved =
        nextById.get(zone.id)?.filledPolygons ?? previousById.get(zone.id)?.filledPolygons;
      return saved === undefined ? zone : { ...zone, filledPolygons: saved };
    }
    return zone.clearance === 0 ? { ...zone, clearance: defaultMinimum } : zone;
  };
  const effective = {
    ...invalidated,
    zones: invalidated.zones.map(effectiveZone),
    footprints: invalidated.footprints.map((footprint) => {
      if (!footprint.zones) return footprint;
      const zones = footprint.zones.map(effectiveZone);
      return zones.every((zone, index) => zone === footprint.zones![index])
        ? footprint
        : { ...footprint, zones };
    }),
  };
  return { board: effective, minimumClearance: 0.0001, affectedLayers, targets: targetIds, rules };
}

export function refreshPCBFill(
  previous: PCB,
  next: PCB,
  reuseOwned = true,
  rules?: PCBFillRuleContext,
  previousRules = rules,
): PCB {
  const plan = planPCBFillRefresh(previous, next, rules, previousRules);
  if (!('board' in plan)) return plan;
  const { board: effective, minimumClearance, affectedLayers, targets: targetIds } = plan;
  if (!targetIds) throw new Error('Missing copper refresh targets.');
  const reuse = reuseOwned && !affectedLayers && isOwnedPCB(previous) && isOwnedPCB(next);
  const { finish } = prepareCopperPolygons(
    effective,
    minimumClearance,
    affectedLayers,
    targetIds,
    reuse,
    rules,
  );
  const calculated = finish();
  if (reuse && calculated.reusedContours.size) {
    const restore = (zone: BoardZone) => {
      const contours = calculated.reusedContours.get(zone.id);
      return contours ? { ...zone, filledPolygons: contours } : zone;
    };
    effective.zones = effective.zones.map(restore);
    effective.footprints = effective.footprints.map((footprint) => {
      if (!footprint.zones) return footprint;
      const zones = footprint.zones.map(restore);
      return zones.every((zone, index) => zone === footprint.zones![index])
        ? footprint
        : { ...footprint, zones };
    });
  }
  const writeTargets = reuse
    ? new Set([...targetIds].filter((id) => !calculated.reusedContours.has(id)))
    : targetIds;
  const refreshed = withCopperFills(effective, calculated.polygons, minimumClearance, writeTargets);
  if (!isOwnedPCB(previous)) return refreshed;
  const owned = ownProjectData(refreshed, previous);
  if (calculated.stored) {
    for (const zone of localZones(owned)) {
      if (calculated.stored.zones.has(zone.id) && calculated.polygons.has(zone.id))
        calculated.stored.zones.set(zone.id, zone.filledPolygons);
    }
    retainFill(effective, calculated.stored);
  }
  if (calculated.clips) recentClips.set(effective.nets, calculated.clips);
  refreshedFillBases.set(owned, {
    basis: new WeakSet([previous]),
    rules: rules ? { ...rules } : undefined,
  });
  return owned;
}
