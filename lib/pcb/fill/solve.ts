import { nativeZoneLayerId } from '../../kicad/project-identity';
import { refillArtwork, refillRegion } from './native';
import { type GeometryBounds, pointBounds } from '../../point-bounds';
import type { Point } from '../../circuit';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from '../../project/immutable';
import {
  type BoardLine,
  type BoardZone,
  type CopperLayer,
  hasNativePCBTeardrops,
  invalidatePCBFill,
  isUnassignedSavedCopperZone,
  type Pad,
  type PCB,
  pcbFillInputsChanged,
  requireSupportedPCBCopper,
  samePCBTrackCopper,
} from '../board';
import { type PCBFillRuleContext, samePCBFillRules } from '../clearance-sources';
import { padCopperLayers, partitionPCBRoutingCopper } from '../connectivity';
import { type Spoke, reliefObstacles, thermalSpokes } from './thermal';
import { projectFillClearance, preparePCBFillRules } from './rules';
import { footprintPoint, padPosition } from '../layout';
import { borrowPCBPadCopperContour } from '../pad-contour';
import {
  prepareBoardOutline,
  circlePolygon,
  circularClearance,
  clearanceOffset,
  clipCopperZone,
  copperFillContour,
  type CopperZoneClip,
  filledCopperPolygons,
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

const strokedTrackObstacles = new WeakMap<object, Map<string, Polygon[]>>();

function foreignTrackObstacle(track: PCB['tracks'][number], clearance: number): Polygon[] {
  const key = String(clearance);
  if (isOwnedProjectNode(track)) {
    const saved = strokedTrackObstacles.get(track)?.get(key);
    if (saved) return saved;
  }
  const polygons = trackClearancePolygons(track, clearance);
  if (isOwnedProjectNode(track)) {
    const bucket = strokedTrackObstacles.get(track) ?? new Map<string, Polygon[]>();
    if (bucket.size >= 64) bucket.delete(bucket.keys().next().value!);
    bucket.set(key, polygons);
    strokedTrackObstacles.set(track, bucket);
  }
  return polygons;
}

type ZoneFillRecord = {
  polygons: CopperFillPolygon[];
  contours?: NonNullable<BoardZone['filledPolygons']>;
};
type FillMemory = { fingerprint: string; zones: Map<string, ZoneFillRecord> };
// Anchored on the owned input arrays. A matching fingerprint is the exact record
// below, so a later refresh may reuse these polygons only for that same record.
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
) {
  const targets = zones.filter(
    (zone) => (!selected || selected.has(zone.id)) && fills.get(zone.id)?.length,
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
  const vias = board.vias.flatMap((via) =>
    via.netId && nets.has(via.netId)
      ? [
          {
            id: via.id,
            netId: via.netId,
            layers: board.layers,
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

function priorityClipWeight(job: CopperZoneClip) {
  const count = (polygons: Polygon[]) =>
    polygons.reduce((n, p) => n + p.outer.length + p.holes.reduce((s, h) => s + h.length, 0), 0);
  let total = 0;
  let largest = 0;
  for (const source of job.priority) {
    const points = count(Array.isArray(source) ? source : source.polygons);
    if (!Array.isArray(source)) largest = Math.max(largest, points);
    total += points;
  }
  // Limit the extra structured clone, independently of admission limits.
  const inputs = total + count(job.region) + count(job.obstacles);
  // Tangent caps make priority offsets smaller even on a busy copper layer.
  // Count that layer's other clipping work independently.
  const dense = inputs >= 16_384 && largest >= 512;
  if (inputs > 100_000 || (!dense && largest < 1024)) return;
  return { weight: largest, dense };
}

type CopperCalculation = {
  polygons: Map<string, CopperFillPolygon[]>;
  reusedContours: Map<string, NonNullable<BoardZone['filledPolygons']>>;
  stored?: Map<string, ZoneFillRecord>;
};

function prepareCopperPolygons(
  board: PCB,
  minimumClearance: number,
  affectedLayers?: ReadonlySet<CopperLayer>,
  targets?: ReadonlySet<string>,
  reuse = false,
  rules?: PCBFillRuleContext,
  parallel = false,
): {
  pair?: [CopperZoneClip, CopperZoneClip];
  finish: (reply?: [Polygon[], Polygon[]]) => CopperCalculation;
} {
  if (hasNativePCBTeardrops(board))
    throw new Error('Copper refill on boards with native teardrops requires KiCad.');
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
  const result = new Map<string, CopperFillPolygon[]>();
  const reusedContours = new Map<string, NonNullable<BoardZone['filledPolygons']>>();
  const independent: { id: string; job: CopperZoneClip; weight: number; dense: boolean }[] = [];
  const fresh = new Set<string>();
  const active = (zone: BoardZone) =>
    !affectedLayers || affectedLayers.has(zone.layer as CopperLayer);
  // KiCad compares the original UUID for equal priorities. Match the exact
  // layer IDs produced by native expansion, even after a save and reload.
  const ordered = fills.filter(active);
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
  if (!ordered.length) return { finish: () => empty };
  const fingerprint = reuse ? copperFillFingerprint(board, minimumClearance, rules) : undefined;
  const remembered = fingerprint ? recallFill(board, fingerprint) : undefined;
  const reusable =
    remembered &&
    ordered.every((zone) => {
      const record = remembered.zones.get(zone.id);
      const restores = !targets || targets.has(zone.id);
      return !!record && (!restores || !!record.contours);
    })
      ? remembered
      : undefined;
  if (reusable) {
    for (const zone of ordered) {
      if (targets && !targets.has(zone.id)) continue;
      const record = reusable.zones.get(zone.id);
      if (!record?.contours) throw new Error('Copper fill reuse is missing its saved contours.');
      reusedContours.set(zone.id, record.contours);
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
  let work = ordered.reduce(
    (total, z) => total + scans + (zoneWork.get(z.layer as CopperLayer) ?? 0),
    0,
  );
  function charge(units: number) {
    work += units;
    if (work > 1_500_000)
      throw new Error('Copper fill exceeds its geometry work limit. Refill the board in KiCad.');
  }
  charge(0);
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
  const stored = fingerprint
    ? { fingerprint, zones: new Map<string, ZoneFillRecord>() }
    : undefined;
  for (const z of ordered) {
    if (fingerprint && (!targets || targets.has(z.id))) fresh.add(z.id);
    // Explicit zone minima remain floors; native rules apply to each foreign pair.
    const clearance = Math.max(z.clearance, minimumClearance);
    const zoneOperand = ruleLimits.zone(z);
    const peers = layers.get(z.layer as CopperLayer) ?? [];
    const outline = refillRegion(z, peers, ruleLimits.externalFillets, charge);
    const region = intersectPolygons(
      outline,
      inset ?? offsetPolygons(boundary, -Math.max(clearance, ruleLimits.edge)),
    );
    const priority: CopperZoneClip['priority'] = [];
    for (const other of peers) {
      if (other.id === z.id) continue;
      if (other.keepout?.copperpour) priority.push(pourKeepoutPolygons(other));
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
    const envelope = pointBounds(outline.flatMap((p) => p.outer));
    // Keep every lateral scanline that can affect rounding in this zone.
    const reaches = (bounds: GeometryBounds, margin: number) =>
      bounds.minY <= envelope.maxY + margin && bounds.maxY >= envelope.minY - margin;
    for (const { layer, shape, operand, connected } of artwork)
      if (layer === z.layer && !(z.netId && connected.has(z.netId))) {
        charge(shape.outer.length);
        if (operand)
          blocked.push(...obstacle(shape, ruleLimits.gap(zoneOperand, operand, clearance)));
        else blocked.push(shape);
      }
    for (const { track, operand, bounds } of tracks)
      if (track.layer === z.layer && track.netId !== z.netId) {
        const gap = ruleLimits.gap(zoneOperand, operand, clearance);
        if (!reaches(bounds, gap + 0.02)) continue;
        charge(8);
        blocked.push(...foreignTrackObstacle(track, gap));
      }
    for (const { via, operand, bounds } of vias)
      if (via.netId !== z.netId) {
        const gap = ruleLimits.gap(zoneOperand, operand, clearance);
        if (!reaches(bounds, gap + 0.02)) continue;
        charge(24);
        blocked.push(circularClearance(via, via.diameter / 2 + gap));
      }
    const thermal: Polygon[] = [];
    const bores: Polygon[] = [];
    const spokes: Spoke[] = [];
    for (const { f, p, shapes, bounds, operand } of pads) {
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
    const holes = drills
      .filter(({ netId }) => !netId || netId !== z.netId)
      .flatMap(({ polygon }) =>
        ruleLimits.hole > 0 ? obstacle(polygon, ruleLimits.hole) : [polygon],
      )
      .concat(mechanical);
    const job = {
      region,
      priority,
      obstacles: [...blocked, ...holes],
      thickness: z.minThickness,
    };
    if (thermal.length)
      job.obstacles = blocked.concat(reliefObstacles(job, thermal, spokes, charge), holes, bores);
    // Only the last pour on a layer has no dependent clipping left. Preserve
    // its slot in the global priority order while planning other layers.
    if (lastByLayer?.get(z.layer) === z && independent.length < 2) {
      const size = priorityClipWeight(job);
      if (size) {
        independent.push({ id: z.id, job, ...size });
        result.set(z.id, []);
        continue;
      }
    }
    const polygons = clipCopperZone(job);
    result.set(z.id, polygons);
    stored?.zones.set(z.id, { polygons });
  }
  // Keep the larger offset on the already warm clipping engine. A single
  // dense layer never pays for a second worker or a structured clone.
  const [local, second] = independent.sort((a, b) => b.weight - a.weight);
  const remote =
    second &&
    ((local.dense && second.dense) ||
      (second.weight >= 1024 && local.weight + second.weight >= 4096))
      ? second
      : undefined;
  if (!remote) for (const { id, job } of independent) result.set(id, clipCopperZone(job));
  return {
    pair: remote ? [local.job, remote.job] : undefined,
    finish(reply) {
      if (remote) {
        if (!reply?.[0] || !reply[1]) throw new Error('Missing copper zone calculation.');
        result.set(local.id, reply[0]);
        result.set(remote.id, reply[1]);
      }
      applyCopperIslandPolicy(board, fills, result, physical, reuse ? fresh : targets);
      const polygons = reuse
        ? new Map([...fresh].map((id) => [id, result.get(id)!] as const))
        : result;
      if (stored) retainFill(board, stored);
      return { polygons, reusedContours, stored: stored?.zones };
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
  { board, minimumClearance, affectedLayers, targets, rules }: PCBFillPlan,
  parallel = false,
) {
  const { pair, finish } = prepareCopperPolygons(
    board,
    minimumClearance,
    affectedLayers,
    targets,
    false,
    rules,
    parallel && !targets && !affectedLayers && isOwnedPCB(board),
  );
  return {
    pair,
    finish: (reply?: [Polygon[], Polygon[]]) =>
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
    const polygons = !targets || targets.has(z.id) ? calculated.get(z.id) : undefined;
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
function changedTrackLayers(previous: PCB, next: PCB): ReadonlySet<CopperLayer> | undefined {
  if (
    !isOwnedPCB(previous) ||
    !isOwnedPCB(next) ||
    pcbFillInputsChanged({ ...previous, tracks: next.tracks }, next)
  )
    return undefined;
  const remaining = new Map(previous.tracks.map((track) => [track.id, track]));
  const changed = new Set<CopperLayer>();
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

/** Refresh active saved pours for a copper edit, without enabling other zones.
 * Geometry, effective rules and contours form one complete board candidate.
 * Explicit native contour edits with unchanged copper inputs stay authoritative. */
export function planPCBFillRefresh(
  previous: PCB,
  next: PCB,
  rules?: PCBFillRuleContext,
  previousRules = rules,
): PCB | PCBFillPlan {
  const rulesChanged =
    !samePCBFillRules(previousRules, rules) ||
    (!!rules?.projectSource && JSON.stringify(previous.nets) !== JSON.stringify(next.nets)) ||
    (!!rules?.rulesSource &&
      JSON.stringify(previous.footprints.map((f) => f.reference)) !==
        JSON.stringify(next.footprints.map((f) => f.reference)));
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
      !zone.keepout &&
      zone.fillEnabled !== false &&
      (previouslyFilled.has(zone.id) || zone.filledPolygons !== undefined),
  );
  if (targets.some((zone) => !zone.netId))
    throw new Error('Assign a net to each active copper zone before updating its fill.');
  const invalidated = invalidatePCBFill(previous, next);
  if (!targets.length) return invalidated;
  const targetIds = new Set(targets.map((zone) => zone.id));
  const affectedLayers = rulesChanged ? undefined : changedTrackLayers(previous, next);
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
  if (reuse && calculated.stored)
    for (const zone of localZones(owned)) {
      const record = calculated.stored.get(zone.id);
      if (!record || !calculated.polygons.has(zone.id) || !zone.filledPolygons) continue;
      record.contours = zone.filledPolygons;
    }
  refreshedFillBases.set(owned, {
    basis: new WeakSet([previous]),
    rules: rules ? { ...rules } : undefined,
  });
  return owned;
}
