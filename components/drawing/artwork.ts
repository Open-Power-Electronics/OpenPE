import type { BoardLayer, BoardLine, Footprint } from '@/lib/pcb';
import { pcbArc } from '@/lib/pcb-geometry';
import { boardOutlineMinWidth, pcbLayerColor, type PCBDisplay } from '@/lib/pcb-display';
import { footprintPoint } from '@/lib/pcb-layout';
import type { LayoutFootprintLayerPass } from '../layoutLayerPasses';
import { pcbDisplayInk } from '../PCBSelectionPaint';
import {
  drawingArcFits,
  fade,
  triangulateDrawing,
  type DrawingBatch,
  type Ink,
  type PlanePaint,
} from './geometry';

const artworkLayers = new Set<BoardLayer>([
  'F.SilkS',
  'B.SilkS',
  'F.Fab',
  'B.Fab',
  'F.CrtYd',
  'B.CrtYd',
  'Edge.Cuts',
]);

export function acceleratedGraphic(g: BoardLine) {
  if (!artworkLayers.has(g.layer) || g.polygonArcs || g.roundedRectRadius !== undefined)
    return false;
  if (g.stroke && g.stroke !== 'default' && g.stroke !== 'solid') return false;
  if (g.kind === 'arc' && !g.fill) {
    const arc = pcbArc(g);
    return !arc || drawingArcFits(arc.radius, g.width);
  }
  return !g.kind || g.kind === 'circle' || g.kind === 'polygon';
}

type Graphic = { graphic: BoardLine; footprint?: Footprint };

function paintGraphic(batch: DrawingBatch, { graphic: g, footprint }: Graphic, ink: Ink) {
  const width = g.nativeNoStroke
    ? 0
    : g.layer === 'Edge.Cuts'
      ? Math.max(g.width, boardOutlineMinWidth)
      : g.width;
  const project = (point: BoardLine['start']) =>
    footprint ? footprintPoint(footprint, point) : point;
  const start = project(g.start),
    end = project(g.end);
  if (g.kind === 'circle') {
    const radius = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y);
    if (g.fill) batch.disk(start, radius + width / 2, ink);
    else if (width > 0) batch.disk(start, radius, ink, width);
    return;
  }
  if (g.kind === 'polygon') {
    const points = [start, ...(g.points ?? []).map(project), end];
    if (g.fill) batch.triangles(triangulateDrawing(points), ink);
    batch.path([...points, start], width, ink);
    return;
  }
  if (g.kind === 'arc') {
    const arc = pcbArc(g);
    if (arc) {
      batch.arc(
        project(arc.center),
        arc.radius,
        arc.start - ((footprint?.rotation ?? 0) * Math.PI) / 180,
        arc.delta,
        width,
        ink,
      );
      return;
    }
  }
  batch.segment(start, end, width, ink);
}

/** Keep artwork in its native layer, beneath captions. The SVG hit paths use
 * their original widths, independently of the visible outline minimum. */
export function artworkPlanes(
  footprints: readonly LayoutFootprintLayerPass[],
  graphics: readonly BoardLine[],
  display: PCBDisplay,
  selected: ReadonlySet<string>,
  hidden?: ReadonlySet<string>,
  placementId?: string,
) {
  const records = new Map<BoardLayer, Graphic[]>();
  function add(graphic: BoardLine, footprint?: Footprint) {
    if (!acceleratedGraphic(graphic)) return;
    const record = { graphic, footprint };
    const group = records.get(graphic.layer);
    if (group) group.push(record);
    else records.set(graphic.layer, [record]);
  }
  for (const { footprint, layer } of footprints) {
    if (!artworkLayers.has(layer) || hidden?.has(footprint.id)) continue;
    for (const graphic of footprint.graphics) if (graphic.layer === layer) add(graphic, footprint);
  }
  for (const graphic of graphics) {
    if (display[graphic.layer] && (display.footprints || graphic.layer === 'Edge.Cuts'))
      add(graphic);
  }
  const passes = new Map<string, PlanePaint>();
  for (const [layer, entries] of records) {
    const base = pcbLayerColor(layer);
    passes.set('art-' + layer, (batch) => {
      for (const entry of entries) {
        const { graphic, footprint } = entry;
        const color = batch.color(
          pcbDisplayInk(
            base,
            selected.has(footprint?.id ?? graphic.id),
            footprint?.locked || graphic.locked,
          ),
        );
        paintGraphic(
          batch,
          entry,
          footprint && footprint.id === placementId ? fade(color, 0.65) : color,
        );
      }
    });
  }
  return passes;
}
