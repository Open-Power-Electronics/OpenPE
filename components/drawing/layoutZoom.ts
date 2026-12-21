import type { Point } from '@/lib/circuit';
import type {
  BoardLayer,
  BoardLine,
  BoardText,
  BoardZone,
  CopperLayer,
  Footprint,
  PCB,
} from '@/lib/pcb';
import { resolvePCBGraphic } from '@/lib/pcb';
import { pcbFootprintTextRotation, pcbLayerColor, type PCBDisplay } from '@/lib/pcb-display';
import { pcbZoneCircle } from '@/lib/pcb-geometry';
import { footprintPoint, padPosition } from '@/lib/pcb-layout';
import { pcbTextDisplayValue } from '@/lib/pcb-text';
import { netOpacity, pcbDisplayInk } from '../PCBSelectionPaint';
import { visibleDrillPads, type LayoutFootprintLayerPass } from '../layoutLayerPasses';
import type { ZoneOutlineDrawing } from '../pcbPresentationAnalysis';
import { fade, type Ink, type PlanePaint } from './geometry';
import type { viaPasses } from './layout';

type Parts = ReadonlyMap<string, { ref: string; value: string }>;

function simpleText(t: BoardText) {
  return (
    !t.fontFace &&
    !t.bold &&
    !t.italic &&
    !t.knockout &&
    !t.justify?.some((alignment) => alignment !== 'mirror') &&
    t.size.x === t.size.y
  );
}

// Only the trailing run of board text can share the footprint caption
// plane. Preserve intervening graphics, barcodes and native polygon caches.
// These layers never carry the mask or Edge.Cuts technical zone pass.
export function boardCaptionRuns(
  visible: readonly BoardLine[],
  barcodes: readonly { layer: BoardLayer }[],
) {
  const groups = new Map<BoardLayer, BoardLine[]>();
  const blocked = new Set(barcodes.map((barcode) => barcode.layer));
  for (let i = visible.length - 1; i >= 0; i--) {
    const g = visible[i];
    const { layer, text } = g;
    if (blocked.has(layer) || !(layer.endsWith('.SilkS') || layer.endsWith('.Fab'))) continue;
    if (g.kind !== 'text' || g.textBox || !text || text.renderCache || !simpleText(text)) {
      blocked.add(layer);
      continue;
    }
    const group = groups.get(layer);
    if (group) group.push(g);
    else groups.set(layer, [g]);
  }
  for (const run of groups.values()) run.reverse();
  return groups;
}

// Each pass replaces just one set of SVG siblings at its original paint position.
// A caption with different shaping or a synthetic reference keeps its whole
// layer native. Never mix the stacking order of GPU and SVG runs on one layer.
export function zoomCaptionPlanes(
  captions: readonly LayoutFootprintLayerPass[],
  parts: Parts,
  selected: ReadonlySet<string>,
  board: ReadonlyMap<BoardLayer, readonly BoardLine[]>,
) {
  const groups = new Map<BoardLayer, Footprint[]>();
  for (const layer of board.keys()) groups.set(layer, []);
  for (const { footprint, layer } of captions) {
    const group = groups.get(layer);
    if (group) group.push(footprint);
    else groups.set(layer, [footprint]);
  }
  const planes = new Map<string, PlanePaint>();
  for (const [layer, footprints] of groups) {
    planes.set('captions-' + layer, (batch) => {
      for (const g of board.get(layer) ?? []) {
        const { text } = g;
        if (!text || text.hidden) continue;
        const ink = pcbDisplayInk(pcbLayerColor(layer), selected.has(g.id), g.locked);
        batch.label(
          g.id,
          pcbTextDisplayValue(text),
          g.start,
          text.size.x,
          (-text.rotation * Math.PI) / 180,
          batch.color(ink),
          0,
          text.justify?.includes('mirror'),
        );
      }
      for (const f of footprints) {
        const silk = f.side === 'front' ? 'F.SilkS' : 'B.SilkS';
        if (layer === silk && !f.graphics.some((g) => g.text?.property === 'Reference'))
          throw new Error('Synthetic reference requires native text.');
        const part = f.symbolId ? parts.get(f.symbolId) : undefined;
        for (const graphic of f.graphics) {
          if (graphic.layer !== layer || graphic.kind !== 'text' || graphic.text?.hidden) continue;
          const { text } = resolvePCBGraphic(
            graphic,
            part?.ref ?? f.reference ?? '',
            part?.value ?? f.value ?? '',
          );
          if (!text || graphic.textBox || !simpleText(text))
            throw new Error('Caption requires native text.');
          const rotation = pcbFootprintTextRotation(text.rotation, f.rotation, graphic.keepUpright);
          const ink = pcbDisplayInk(
            pcbLayerColor(layer),
            selected.has(f.id) || selected.has(graphic.id),
            f.locked || graphic.locked,
          );
          batch.label(
            graphic.id,
            pcbTextDisplayValue(text),
            footprintPoint(f, graphic.start),
            text.size.x,
            (-(f.rotation + rotation) * Math.PI) / 180,
            batch.color(ink),
            0,
            text.justify?.includes('mirror'),
          );
        }
      }
    });
  }
  return planes;
}

// Slots, offsets, machined openings and backdrill markings stay in their
// existing SVG pass. A zoom must never substitute a plain circle for them.
export function zoomDrillPlane(
  board: Pick<PCB, 'layers'>,
  footprints: readonly Footprint[],
  vias: ReturnType<typeof viaPasses>,
  layers: PCBDisplay,
  selected: ReadonlySet<string>,
  highlighted: ReadonlySet<string>,
  inspectedPadId: string,
): PlanePaint {
  return (batch) => {
    const hole = batch.color('var(--pcb-hole)');
    for (const f of footprints) {
      for (const pad of visibleDrillPads(board, f, layers)) {
        if (pad.drillOffset || pad.drillSlot || pad.postMachining)
          throw new Error('Machined opening requires native geometry.');
        const focused = selected.has(f.id) || inspectedPadId === pad.id;
        const alpha = netOpacity(pad.netId, highlighted, focused);
        // SVG applies opacity to the composited outline and void together.
        if (alpha < 1 && pad.type === 'np_thru_hole')
          throw new Error('Dimmed outline requires group opacity.');
        const at = padPosition(f, pad);
        const radius = pad.drill! / 2;
        batch.disk(at, radius, fade(hole, alpha));
        if (pad.type === 'np_thru_hole') {
          const outline = pcbDisplayInk('var(--pcb-outline)', focused, f.locked || pad.locked);
          batch.disk(at, radius, fade(batch.color(outline), alpha), 0.08);
        }
      }
    }
    for (const { via } of vias) {
      if (via.backdrills) throw new Error('Backdrill indicators require native geometry.');
      batch.disk(
        via,
        via.drill / 2,
        fade(hole, netOpacity(via.netId, highlighted, selected.has(via.id))),
      );
    }
  };
}

// A trimmed edge starts a new dash sequence exactly where the SVG starts
// a new subpath. The complete outline remains the target for picking.
export function zoomOutlinePlanes(
  copper: readonly CopperLayer[],
  zones: readonly BoardZone[],
  outlines: ReadonlyMap<string, ZoneOutlineDrawing>,
  layers: PCBDisplay,
  selected: ReadonlySet<string>,
) {
  const planes = new Map<string, PlanePaint>();
  if (!layers.zoneOutlines) return planes;
  const zonesByLayer = Map.groupBy(zones, (zone) => zone.layer);
  for (const layer of copper) {
    if (!layers[layer]) continue;
    const visible = zonesByLayer.get(layer);
    if (!visible || visible.some((zone) => zone.nativeOutlineArcs || pcbZoneCircle(zone))) continue;
    planes.set('outlines-' + layer, (batch) => {
      // Bound the expansion of a single extremely long dashed edge before
      // packing it. Each edge can intersect one extra dash at a corner.
      let remaining = 65_536;
      const draw = (points: readonly Point[], ink: Ink, closed = false) => {
        if (points.length < 2) return;
        const end = closed ? points.length : points.length - 1;
        for (let i = 0; i < end; i++) {
          const a = points[i],
            b = points[(i + 1) % points.length];
          remaining -= 1 + Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.85);
          if (remaining < 0) throw new RangeError('Excessive outline dashes.');
        }
        batch.path(closed ? [...points, points[0]] : points, 0.08, ink, [0.5, 0.35], 'butt');
      };
      for (const zone of visible) {
        const drawing = outlines.get(zone.id);
        if (!drawing) throw new Error('Missing zone outline.');
        const ink = batch.color(
          pcbDisplayInk(pcbLayerColor(layer), selected.has(zone.id), zone.locked),
        );
        if (drawing.strokes) {
          for (const stroke of drawing.strokes) draw(stroke, ink);
        } else {
          for (const ring of [zone.outline, ...(zone.holes ?? [])]) draw(ring, ink, true);
        }
      }
    });
  }
  return planes;
}
