import type { GeometryBounds } from '../../lib/point-bounds';
import type { BoardLayer, Footprint, Pad, PCB } from '../../lib/pcb/board';
import type { Point } from '../../lib/circuit';
import { footprintPoint } from '../../lib/pcb/layout';
import { padCopperLayers } from '../../lib/pcb/connectivity';
import { isOwnedProjectNode } from '../../lib/project/immutable';
import {
  pcbPadBodyLayers,
  pcbPadPaintLayer,
  pcbPadSilkscreenDisplayLayers,
  type PCBDisplay,
} from '../../lib/pcb/display';

export type LayoutFootprintLayerPass = {
  id: string;
  footprint: Footprint;
  layer: BoardLayer;
};

export type LayoutPadPass = { footprint: Footprint; pad: Pad; layer: BoardLayer };

/** SVG targets and GPU ink must visit each layer's records in the same order. */
export function layoutTrackLayerPasses({ tracks, arcTracks }: Pick<PCB, 'tracks' | 'arcTracks'>) {
  return {
    straight: Map.groupBy(tracks, (track) => track.layer),
    arcs: arcTracks && Map.groupBy(arcTracks, (track) => track.layer),
  };
}

export function visibleDrillPads(
  board: Pick<PCB, 'layers'>,
  footprint: Footprint,
  layers: PCBDisplay,
) {
  if (!layers.footprints) return [];
  return footprint.pads.filter(
    (pad) =>
      pad.drill &&
      (pad.removeUnusedLayers
        ? padCopperLayers(board, footprint, pad)
        : pcbPadBodyLayers(board, footprint, pad)
      ).some((layer) => layers[layer]),
  );
}

/** Sparse presentation records retain native objects while giving every layer pass its own key. */
export function layoutFootprintLayerPasses(
  board: Pick<PCB, 'layers' | 'footprints'>,
  display: PCBDisplay,
  paintOrder: readonly BoardLayer[],
): {
  graphics: LayoutFootprintLayerPass[];
  captions: LayoutFootprintLayerPass[];
  pads: LayoutPadPass[];
} {
  const graphics: LayoutFootprintLayerPass[] = [];
  const captions: LayoutFootprintLayerPass[] = [];
  const pads: LayoutPadPass[] = [];
  if (!display.footprints) return { graphics, captions, pads };
  const visibleOrder = [...new Set(paintOrder)].filter((layer) => display[layer]);
  const visible = new Set(visibleOrder);
  for (const footprint of board.footprints) {
    const graphicLayers = new Set<BoardLayer>();
    const captionLayers = new Set<BoardLayer>();
    for (const graphic of footprint.graphics) {
      if (!visible.has(graphic.layer)) continue;
      if (graphic.kind === 'text') {
        if (!graphic.text?.hidden) captionLayers.add(graphic.layer);
      } else graphicLayers.add(graphic.layer);
    }
    for (const point of footprint.referencePoints ?? [])
      if (visible.has(point.layer)) graphicLayers.add(point.layer);
    if (display.zoneOutlines)
      for (const zone of footprint.zones ?? [])
        if (visible.has(zone.layer)) graphicLayers.add(zone.layer);
    for (const pad of footprint.pads) {
      const padLayers = pcbPadBodyLayers(board, footprint, pad);
      const owner = pcbPadPaintLayer(padLayers, display, paintOrder);
      if (owner) {
        graphicLayers.add(owner);
        pads.push({ footprint, pad, layer: owner });
      }
      for (const layer of pcbPadSilkscreenDisplayLayers(pad))
        if (visible.has(layer)) graphicLayers.add(layer);
    }
    const referenceLayer = footprint.side === 'front' ? 'F.SilkS' : 'B.SilkS';
    if (
      visible.has(referenceLayer) &&
      !footprint.graphics.some((graphic) => graphic.text?.property === 'Reference')
    )
      captionLayers.add(referenceLayer);
    for (const layer of visibleOrder) {
      const body = graphicLayers.has(layer);
      const caption = captionLayers.has(layer);
      if (!body && !caption) continue;
      const pass = { id: `${footprint.id}:${layer}`, footprint, layer };
      if (body) graphics.push(pass);
      if (caption) captions.push(pass);
    }
  }
  return { graphics, captions, pads };
}

/** A selected package and nearby same-net endpoints can keep using their
 * exact SVG in the normal layer stack. Bounds only choose a paint surface.
 * They never establish contact. The drag engine still supplies the exact
 * lead IDs, including ones outside the visible package bounds. */
export function layoutPickupInk(
  footprint: Footprint,
  bounds: GeometryBounds,
  tracks: PCB['tracks'],
) {
  const corners = [bounds.minX, bounds.maxX].flatMap((x) =>
    [bounds.minY, bounds.maxY].map((y) => footprintPoint(footprint, { x, y })),
  );
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs);
  const minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const nearby = (point: Point, margin: number) =>
    point.x >= minX - margin &&
    point.x <= maxX + margin &&
    point.y >= minY - margin &&
    point.y <= maxY + margin;
  const nets = new Set(footprint.pads.map((pad) => pad.netId));
  const leads = new Set<string>();
  for (const track of tracks) {
    if (track.locked || !nets.has(track.netId)) continue;
    const margin = track.width / 2;
    if (nearby(track.start, margin) || nearby(track.end, margin)) leads.add(track.id);
    // Keep dense collections on WebGPU. A real connected drag already has
    // a separate 256-lead limit, which is enforced by geometry.
    if (leads.size > 256) {
      leads.clear();
      break;
    }
  }
  return {
    footprints: new Set([footprint.id]),
    leads,
    vectors: new Set([footprint.id, ...leads]),
  };
}

type Excluded = { footprints: ReadonlySet<string>; leads: ReadonlySet<string> };

/** Keep the same GPU inputs at pickup when all the moving objects already
 * have independent ink. Otherwise remove the missing objects as well. */
export function stationaryExclusions(pickup?: Excluded | null, moving?: Excluded | null) {
  if (!pickup) return moving;
  if (!moving) return pickup;
  const merge = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
    for (const id of b) if (!a.has(id)) return new Set([...a, ...b]);
    return a;
  };
  const footprints = merge(pickup.footprints, moving.footprints);
  const leads = merge(pickup.leads, moving.leads);
  return footprints === pickup.footprints && leads === pickup.leads
    ? pickup
    : { footprints, leads };
}

/** A selected package already has separate vector paint. Its translation
 * changes the hit tree but leaves the ordered GPU records for other packages
 * intact. Never retain a mutable owner, a different pad or a changed layer. */
export function stationaryFootprintPasses<T extends LayoutFootprintLayerPass | LayoutPadPass>(
  passes: T[],
  hidden?: ReadonlySet<string>,
  previous?: T[],
): T[] {
  if (!hidden?.size) return passes;
  const visible = passes.filter(({ footprint }) => !hidden.has(footprint.id));
  if (!previous || visible.length !== previous.length) return visible;
  for (let i = 0; i < visible.length; i++) {
    const current = visible[i];
    const old = previous[i];
    if (
      current.layer !== old.layer ||
      current.footprint !== old.footprint ||
      !isOwnedProjectNode(current.footprint) ||
      ('pad' in current && (!('pad' in old) || current.pad !== old.pad))
    )
      return visible;
  }
  return previous;
}

/** Draw each visible package pass once. A gesture selects a sparse set of the
 * same elements, in the same layer order, and only changes their translations. */
export function layoutFootprintInk<T>(
  passes: readonly LayoutFootprintLayerPass[],
  draw: (pass: LayoutFootprintLayerPass) => T,
) {
  const layers = new Map<BoardLayer, T[]>();
  const ink = passes.map((pass) => {
    const element = draw(pass);
    const run = layers.get(pass.layer);
    if (run) run.push(element);
    else layers.set(pass.layer, [element]);
    return element;
  });
  return {
    layers,
    moving(owners: ReadonlySet<string>) {
      const byLayer = new Map<BoardLayer, { footprint: Footprint; element: T }[]>();
      passes.forEach(({ footprint, layer }, i) => {
        if (!owners.has(footprint.id)) return;
        const entry = { footprint, element: ink[i] };
        const run = byLayer.get(layer);
        if (run) run.push(entry);
        else byLayer.set(layer, [entry]);
      });
      return byLayer;
    },
  };
}

/** A zero-displacement pickup has no replacements yet. Keep its original
 * attached leads visible until the first accepted set of replacement tracks. */
export function layoutMotionTracks(
  tracks: PCB['tracks'],
  moving: ReadonlySet<string>,
  layers: PCBDisplay,
) {
  const result = new Map<BoardLayer, PCB['tracks']>();
  if (!moving.size) return result;
  const add = (layer: BoardLayer, track: PCB['tracks'][number]) => {
    if (!layers[layer]) return;
    const run = result.get(layer);
    if (run) run.push(track);
    else result.set(layer, [track]);
  };
  for (const track of tracks) {
    if (!moving.has(track.id)) continue;
    add(track.layer, track);
    if (track.maskLayer) add(track.maskLayer, track);
  }
  return result;
}
