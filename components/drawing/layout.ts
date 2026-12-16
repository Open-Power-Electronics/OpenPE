import type { BoardLayer, BoardZone, CopperLayer, Pad, PCB } from '@/lib/pcb';
import { pcbLayerColor, copperFillOpacity, pcbPadLabels, type PCBDisplay } from '@/lib/pcb-display';
import { pcbArc, pcbPadTrapezoid } from '@/lib/pcb-geometry';
import { padPosition, padRotation } from '@/lib/pcb-layout';
import { pcbViaCopperLayers } from '@/lib/pcb-native-via';
import { pcbPadOnLayer, pcbViaDiameter } from '@/lib/pcb-padstack';
import type { Polygon } from '@/lib/pcb-polygons';
import { netOpacity, pcbDisplayInk } from '../PCBSelectionPaint';
import type { LayoutPadPass } from '../layoutLayerPasses';
import { createCopperTriangles } from '../pcbPresentationAnalysis';
import { padLabelBand } from './labels';
import {
  drawingArcFits,
  fade,
  triangulateDrawing,
  type DrawingBatch,
  type PlanePaint,
} from './geometry';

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
  if (state.hidden?.footprints.has(footprint.id)) return;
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
    batch.triangles(triangulateDrawing(points), color);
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

type PadState = CopperState & {
  pads: LayoutPadPass[];
  netNames: ReadonlyMap<string, string>;
  placementId?: string;
  inspectedPadId: string;
  viaLayer?: BoardLayer;
  vias: ReturnType<typeof viaPasses>;
};

export function trackPlanes(state: CopperState & Pick<PCB, 'tracks' | 'arcTracks'>) {
  const passes = new Map<string, PlanePaint>();
  for (const layer of state.copper) {
    if (!state.layers[layer]) continue;
    const tracks = state.tracks.filter((track) => track.layer === layer);
    const arcs =
      state.arcTracks?.filter((track) => track.layer === layer && acceleratedArc(track)) ?? [];
    if (tracks.length || arcs.length)
      passes.set(layer, (batch) => {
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

/** Consume the same sparse pad and via passes as the hit tree. A moving footprint
 * has its own live overlay, so leave its original body and leads out of this pass. */
export function padPlanes(state: PadState) {
  const passes = new Map<string, PlanePaint>();
  for (const layer of state.copper) {
    if (!state.layers[layer]) continue;
    const pads = state.pads.filter((pass) => pass.layer === layer);
    const vias = state.viaLayer === layer ? state.vias : [];
    if (pads.length || vias.length)
      passes.set('pads-' + layer, (batch) => {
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
  const layers = new Map<BoardLayer, BoardZone[]>();
  for (const zone of zones) {
    if (!zone.layer.endsWith('.Cu')) continue;
    const entries = layers.get(zone.layer);
    if (entries) entries.push(zone);
    else layers.set(zone.layer, [zone]);
  }
  const passes = new Map<BoardLayer, PlanePaint>();
  for (const [layer, entries] of layers) {
    passes.set(layer, (batch) => {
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
        for (const triangles of geometry(zone.id)) batch.triangles(triangles, ink, index + 1);
      }
    });
  }
  return passes;
}
