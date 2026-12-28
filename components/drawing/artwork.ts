import type { BoardLayer, BoardLine, Footprint } from '@/lib/pcb/board';
import { pcbArc } from '@/lib/pcb/geometry';
import { boardOutlineMinWidth, pcbLayerColor, type PCBDisplay } from '@/lib/pcb/display';
import { footprintPoint } from '@/lib/pcb/layout';
import type { LayoutFootprintLayerPass } from '../layout/layout-layer-passes';
import { pcbDisplayInk } from '../layout/PCBSelectionPaint';
import type { DrawingBatch } from './batch';
import { drawingArcFits, fade, type Ink, type PlanePaint } from './geometry';

const artworkLayers = new Set<BoardLayer>([
  'F.SilkS',
  'B.SilkS',
  'F.Fab',
  'B.Fab',
  'F.CrtYd',
  'B.CrtYd',
  'Edge.Cuts',
]);

function strokeWidth(g: BoardLine) {
  if (g.nativeNoStroke) return 0;
  return g.layer === 'Edge.Cuts' ? Math.max(g.width, boardOutlineMinWidth) : g.width;
}

// KiCad rectangles list the horizontal neighbour first. A single distance
// field avoids four separate edges and double-blending at their joins. Limit
// the empty area covered by the quad when zooming inside a hollow frame.
function boxCorner(g: BoardLine) {
  if (g.kind !== 'polygon' || g.points?.length !== 2) return;
  const [adjacent, opposite] = g.points;
  if (
    adjacent.x !== opposite.x ||
    adjacent.y !== g.start.y ||
    g.end.x !== g.start.x ||
    g.end.y !== opposite.y ||
    opposite.x === g.start.x ||
    opposite.y === g.start.y
  )
    return;
  if (!g.fill) {
    const w = Math.abs(opposite.x - g.start.x);
    const h = Math.abs(opposite.y - g.start.y);
    const stroke = strokeWidth(g);
    if (Math.min(w, h) > 16 * stroke || Math.max(w, h) > 64 * stroke) return;
  }
  return opposite;
}

export function acceleratedGraphic(g: BoardLine) {
  if (!artworkLayers.has(g.layer) || g.polygonArcs) return false;
  if (g.stroke && g.stroke !== 'default' && g.stroke !== 'solid') return false;
  if (g.roundedRectRadius !== undefined) return !!boxCorner(g);
  if (g.kind === 'arc' && !g.fill) {
    const arc = pcbArc(g);
    return !arc || drawingArcFits(arc.radius, g.width);
  }
  return !g.kind || g.kind === 'circle' || g.kind === 'polygon';
}

type Graphic = { graphic: BoardLine; footprint?: Footprint };

function paintGraphic(batch: DrawingBatch, { graphic: g, footprint }: Graphic, ink: Ink) {
  const width = strokeWidth(g);
  const project = (point: BoardLine['start']) =>
    footprint ? footprintPoint(footprint, point) : point;
  const opposite = boxCorner(g);
  if (opposite) {
    // Solid boxes include the outer stroke. Hollow boxes use the physical
    // centreline and let the shader offset both sides of the boundary.
    const { x, y } = g.start;
    const border = g.fill ? width : 0;
    batch.box(
      project({ x: (x + opposite.x) / 2, y: (y + opposite.y) / 2 }),
      Math.abs(opposite.x - x) + border,
      Math.abs(opposite.y - y) + border,
      (g.roundedRectRadius ?? 0) + border / 2,
      ink,
      (-(footprint?.rotation ?? 0) * Math.PI) / 180,
      g.fill ? 0 : width,
    );
    return;
  }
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
    if (g.fill) batch.polygon(points, ink);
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
    if (!artworkLayers.has(layer)) continue;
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
      batch.reserve(entries.length);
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
