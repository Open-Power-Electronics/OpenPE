import type { BoardLayer, BoardZone, CopperLayer, Pad, PCB } from '@/lib/pcb';
import { pcbLayerColor, copperFillOpacity, pcbPadLabels, type PCBDisplay } from '@/lib/pcb-display';
import { pcbArc, pcbPadTrapezoid } from '@/lib/pcb-geometry';
import { padPosition, padRotation } from '@/lib/pcb-layout';
import { pcbViaCopperLayers } from '@/lib/pcb-native-via';
import { pcbPadOnLayer, pcbViaDiameter } from '@/lib/pcb-padstack';
import type { Polygon } from '@/lib/pcb-polygons';
import { netOpacity, pcbDisplayInk } from '../PCBSelectionPaint';
import type { LayoutPadPass, layoutTrackLayerPasses } from '../layoutLayerPasses';
import { createCopperTriangles } from './copper';
import { padLabelBand } from './labels';
import type { DrawingBatch } from './batch';
import { drawingArcFits, fade, type PlanePaint } from './geometry';

export type DrawingSelection = {
  selected: ReadonlySet<string>;
  highlighted: ReadonlySet<string>;
  hidden?: { footprints: ReadonlySet<string>; leads: ReadonlySet<string> } | null;
};

export function viaPasses(
  vias: PCB['vias'],
  copper: readonly CopperLayer[],
  active: CopperLayer,
  layers: PCBDisplay,
) {
  return vias.flatMap((via) => {
    const viaLayers = pcbViaCopperLayers(copper, via);
    const paintLayer =
      viaLayers.find((candidate) => candidate === active && layers[candidate]) ??
      viaLayers.find((candidate) => layers[candidate]);
    return paintLayer ? [{ via, viaLayers, paintLayer }] : [];
  });
}

/** Machining, native custom primitives and mixed chamfers keep their exact paths. */
export const acceleratedPad = (pad: Pad) => !pad.nativeCustomPad && !pad.chamfer?.length;

export function acceleratedArc(track: NonNullable<PCB['arcTracks']>[number]) {
  const arc = pcbArc(track);
  return !arc || drawingArcFits(arc.radius, track.width);
}

export function padInk(pad: Pad, layer: BoardLayer) {
  return pad.type === 'np_thru_hole'
    ? 'var(--canvas)'
    : pad.type === 'thru_hole'
      ? 'var(--pcb-through)'
      : pcbLayerColor(layer);
}

function paintPad(batch: DrawingBatch, pass: LayoutPadPass, state: PadState) {
  const { footprint, layer } = pass;
  const pad = pcbPadOnLayer(pass.pad, layer);
  if (!acceleratedPad(pad)) return;
  const selected = state.selected.has(footprint.id) || state.inspectedPadId === pad.id;
  const opacity =
    netOpacity(pad.netId, state.highlighted, selected) *
    (state.placementId === footprint.id ? 0.65 : 1);
  const color = fade(
    batch.color(pcbDisplayInk(padInk(pad, layer), selected, footprint.locked || pad.locked)),
    opacity,
  );
  const center = padPosition(footprint, pad);
  const rotation = padRotation(footprint, pad);
  const radians = (-rotation * Math.PI) / 180;
  const labels = pcbPadLabels(
    pad,
    rotation,
    pad.netId ? state.netNames.get(pad.netId) : undefined,
    state.layers,
  );
  if (labels.lines.length) {
    const angle = radians + (labels.rotation * Math.PI) / 180;
    const ox = center.x + labels.origin.x * Math.cos(radians) - labels.origin.y * Math.sin(radians);
    const oy = center.y + labels.origin.x * Math.sin(radians) + labels.origin.y * Math.cos(radians);
    const ink = fade(batch.color('var(--pcb-pad-label)'), opacity);
    const band = padLabelBand(labels.lines);
    for (const line of labels.lines)
      batch.label(
        pad.id,
        line.text,
        { x: ox - Math.sin(angle) * line.y, y: oy + Math.cos(angle) * line.y },
        line.size,
        angle,
        ink,
        band,
      );
  }
  const { x, y } = pad.size;
  if (pad.shape === 'circle') {
    batch.disk(center, x / 2, color);
    return;
  }
  const outline = pad.shape === 'trapezoid' ? pcbPadTrapezoid(pad) : pad.outline;
  if (outline) {
    const c = Math.cos(radians),
      s = Math.sin(radians);
    const points = outline.map(({ x, y }) => ({
      x: center.x + x * c - y * s,
      y: center.y + x * s + y * c,
    }));
    batch.polygon(points, color);
    return;
  }
  const radius =
    Math.min(x, y) *
    (pad.shape === 'oval' ? 0.5 : pad.shape === 'roundrect' ? (pad.roundrectRatio ?? 0) : 0);
  batch.box(center, x, y, radius, color, radians);
}

type CopperState = DrawingSelection & {
  layers: PCBDisplay;
  copper: readonly CopperLayer[];
};

type PadState = Omit<CopperState, 'hidden'> & {
  pads: LayoutPadPass[];
  netNames: ReadonlyMap<string, string>;
  placementId?: string;
  inspectedPadId: string;
  viaLayer?: BoardLayer;
  vias: ReturnType<typeof viaPasses>;
};

export function trackPlanes(
  state: CopperState & { tracks: ReturnType<typeof layoutTrackLayerPasses> },
) {
  const passes = new Map<string, PlanePaint>();
  for (const layer of state.copper) {
    if (!state.layers[layer]) continue;
    const tracks = state.tracks.straight.get(layer) ?? [];
    const arcs = state.tracks.arcs?.get(layer)?.filter(acceleratedArc) ?? [];
    if (tracks.length || arcs.length)
      passes.set(layer, (batch) => {
        batch.reserve(tracks.length + arcs.length);
        for (const { id, start, end, width, netId, locked } of tracks) {
          if (state.hidden?.leads.has(id)) continue;
          const selected = state.selected.has(id);
          const color = batch.color(pcbDisplayInk(pcbLayerColor(layer), selected, locked));
          batch.segment(
            start,
            end,
            width,
            fade(color, netOpacity(netId, state.highlighted, selected)),
          );
        }
        for (const track of arcs) {
          const color = fade(
            batch.color(pcbLayerColor(layer)),
            netOpacity(track.netId, state.highlighted),
          );
          const arc = pcbArc(track);
          if (arc) batch.arc(arc.center, arc.radius, arc.start, arc.delta, track.width, color);
          else batch.segment(track.start, track.end, track.width, color);
        }
      });
  }
  return passes;
}

/** The layer planner has already excluded pads with independent vector paint. */
export function padPlanes(state: PadState) {
  const passes = new Map<string, PlanePaint>();
  const padsByLayer = Map.groupBy(state.pads, (pass) => pass.layer);
  for (const layer of state.copper) {
    if (!state.layers[layer]) continue;
    const pads = padsByLayer.get(layer) ?? [];
    const vias = state.viaLayer === layer ? state.vias : [];
    if (pads.length || vias.length)
      passes.set('pads-' + layer, (batch) => {
        batch.reserve(pads.length + vias.length);
        for (const pad of pads) paintPad(batch, pad, state);
        for (const { via, paintLayer } of vias) {
          const diameter = pcbViaDiameter(via, paintLayer);
          if (diameter <= 0) continue;
          const selected = state.selected.has(via.id);
          const fill = via.span || via.padstack ? pcbLayerColor(paintLayer) : 'var(--pcb-through)';
          const color = batch.color(pcbDisplayInk(fill, selected, via.locked));
          batch.disk(
            via,
            diameter / 2,
            fade(color, netOpacity(via.netId, state.highlighted, selected)),
          );
        }
      });
  }
  return passes;
}

type DisplayZone = Pick<BoardZone, 'id' | 'layer' | 'netId'> & { needsMask?: boolean };

/** A mask or replacement contour affects its complete fill pass in paint
 * order. Keep the existing GPU pass for every other exact layer, including
 * when a worker supplies new paths for just one side of the board. */
export function vectorFillLayers(
  accepted: readonly DisplayZone[],
  current: readonly DisplayZone[],
  original: ReadonlyMap<string, string>,
  displayed: ReadonlyMap<string, string>,
) {
  const vector = new Set<BoardLayer>();
  const saved = new Map<BoardLayer, DisplayZone[]>();
  for (const zone of accepted) {
    if (!original.get(zone.id)) continue;
    const stack = saved.get(zone.layer);
    if (stack) stack.push(zone);
    else saved.set(zone.layer, [zone]);
  }
  // Match from the end so zones on different layers can be interleaved.
  for (let index = current.length - 1; index >= 0; index--) {
    const zone = current[index];
    const path = displayed.get(zone.id);
    if (!path) continue;
    const before = saved.get(zone.layer)?.pop();
    if (
      zone.needsMask ||
      before?.id !== zone.id ||
      before.netId !== zone.netId ||
      original.get(zone.id) !== path
    )
      vector.add(zone.layer);
  }
  for (const [layer, stack] of saved) if (stack.length) vector.add(layer);
  return vector;
}

/** One tessellation per current accepted polygon set. An exact transaction
 * can supply its triangles. Masked previews never enter this adapter. */
export function createFillGeometry(
  fills: ReadonlyMap<string, Polygon[]>,
  tessellate = createCopperTriangles(),
) {
  const triangles = new Map<string, Float64Array[]>();
  return (id: string) => {
    let result = triangles.get(id);
    if (!result) {
      const polygons = fills.get(id) ?? [];
      result = tessellate(polygons);
      triangles.set(id, result);
    }
    return result;
  };
}

export function fillPlanes(
  zones: readonly BoardZone[],
  geometry: ReturnType<typeof createFillGeometry>,
  owners: ReadonlyMap<string, string>,
  locked: ReadonlySet<string>,
  state: DrawingSelection,
) {
  const passes = new Map<BoardLayer, PlanePaint>();
  for (const [layer, entries] of Map.groupBy(zones, (zone) => zone.layer)) {
    if (!layer.endsWith('.Cu')) continue;
    passes.set(layer, (batch) => {
      const runs = [];
      let count = 0;
      for (const [index, zone] of entries.entries()) {
        const owner = owners.get(zone.id) ?? zone.id;
        if (state.hidden?.footprints.has(owner)) continue;
        const selected = state.selected.has(zone.id) || state.selected.has(owner);
        const color = batch.color(
          pcbDisplayInk(pcbLayerColor(layer, true), selected, zone.locked || locked.has(zone.id)),
        );
        const ink = fade(
          color,
          copperFillOpacity * netOpacity(zone.netId, state.highlighted, selected),
        );
        const contours = geometry(zone.id);
        for (const triangles of contours) count += triangles.length / 6;
        // A hidden zone still owns its original slot in the ordered mask.
        runs.push({ contours, ink, slot: index + 1 });
      }
      batch.reserve(count);
      for (const { contours, ink, slot } of runs)
        for (const triangles of contours) batch.triangles(triangles, ink, slot);
    });
  }
  return passes;
}
