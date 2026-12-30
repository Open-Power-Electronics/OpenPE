import { memo } from 'react';
import type { Point } from '@/lib/circuit';
import type { BoardLine, Footprint } from '@/lib/pcb/board';
import { pcbLayerColor, type PCBDisplay } from '@/lib/pcb/display';
import { pcbArc, pcbGraphicPath } from '@/lib/pcb/geometry';
import { graphicVertices, polygonPath } from '@/lib/pcb/polygons';
import PCBGraphic from './PCBGraphic';

const endpoint = (p: Point) => p.x + ',' + p.y;

// Package drawings often mix several closed shapes with disconnected leads.
// Only follow unambiguous joins. Never close a gap or fill a selection box.
function bodyArtwork(graphics: BoardLine[]) {
  const joins = new Map<string, BoardLine[]>();
  const remaining = new Set<BoardLine>();
  const paths: string[] = [];
  const contours: Point[][] = [];
  const strokes: BoardLine[] = [];
  for (const g of graphics) {
    if (g.kind === 'polygon') {
      paths.push(pcbGraphicPath(g));
      continue;
    }
    if (g.kind === 'circle') {
      contours.push(graphicVertices(g));
      continue;
    }
    if (g.kind === 'arc' && !pcbArc(g)) {
      strokes.push(g);
      continue;
    }
    remaining.add(g);
    for (const p of [g.start, g.end]) {
      const key = endpoint(p);
      const at = joins.get(key);
      if (at) at.push(g);
      else joins.set(key, [g]);
    }
  }
  for (const first of remaining) {
    const start = endpoint(first.start);
    const chain = [first];
    const points = graphicVertices(first);
    remaining.delete(first);
    let end = endpoint(first.end);
    while (end !== start) {
      const at = joins.get(end)!;
      if (at.length !== 2) break;
      const next = at.find((edge) => remaining.has(edge));
      if (!next) break;
      remaining.delete(next);
      chain.push(next);
      const vertices = graphicVertices(next);
      if (endpoint(next.start) !== end) vertices.reverse();
      for (let i = 1; i < vertices.length; i++) points.push(vertices[i]);
      end = endpoint(vertices[vertices.length - 1]);
    }
    if (end === start && joins.get(start)!.length === 2 && points.length > 3) contours.push(points);
    else for (const g of chain) strokes.push(g);
  }
  if (contours.length) paths.push(polygonPath(contours.map((outer) => ({ outer, holes: [] }))));
  return { path: paths.join(' '), strokes };
}

export const LayoutHighlightBody = memo(function LayoutHighlightBody({
  footprint: f,
  layers,
  color,
}: {
  footprint: Footprint;
  layers: PCBDisplay;
  color?: string;
}) {
  const art = f.graphics.filter(
    (g) =>
      layers[g.layer] &&
      g.kind !== 'text' &&
      g.kind !== 'dimension' &&
      g.kind !== 'point' &&
      /\.(Fab|SilkS)$/.test(g.layer),
  );
  if (!art.length) return null;
  const fab = art.filter((g) => g.layer.endsWith('.Fab'));
  // Front and back artwork must never close or cancel each other's contours.
  const byLayer = Map.groupBy(fab.length ? fab : art, (g) => g.layer);
  return (
    <g
      data-highlight-body={f.id}
      transform={`translate(${f.x} ${f.y}) rotate(${-f.rotation})`}
      stroke="none"
      pointerEvents="none"
      aria-hidden
    >
      {Array.from(byLayer, ([layer, graphics]) => {
        const { path, strokes } = bodyArtwork(graphics);
        const ink = color ?? pcbLayerColor(layer);
        return (
          <g key={layer}>
            {path && (
              <path d={path} fill={ink} fillRule="evenodd" fillOpacity={color ? 0.58 : 0.32} />
            )}
            {strokes.map((g) => (
              <PCBGraphic key={g.id} graphic={g} color={ink} />
            ))}
          </g>
        );
      })}
    </g>
  );
});
