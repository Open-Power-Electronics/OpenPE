import type { Part, Point } from '@/lib/circuit';
import { unitGraphics } from '@/lib/library/catalog';
import { pcbArc } from '@/lib/pcb/geometry';
import { child, children, num, val, type SExpr } from '@/lib/kicad/sexpr';
import { symbolPointOnSheet } from '@/lib/schematic/symbol-bounds';
import { symbolRole, symbolRoles } from '@/lib/schematic/symbol-role';
import {
  schematicStrokeDasharray,
  schematicSymbolStrokeWidth,
} from '../schematic/schematic-stroke';
import { schematicSelectionTone } from '../schematic/SchematicSelectionPaint';
import type { DrawingBatch } from './batch';
import { drawingArcFits, fade } from './geometry';

export const hiddenGraphic = (node: SExpr | undefined) =>
  !!node && (node.includes('hide') || val(child(node, 'hide')) === 'yes');

export const pinInverted = (shape: string) => shape === 'inverted' || shape === 'inverted_clock';
export const pinStrokeLength = (shape: string, length: number) =>
  Math.max(0, length - (pinInverted(shape) ? 1.2 : 0));

const point = (entry?: SExpr) => ({ x: num(entry), y: -num(entry, 2) });

export function symbolArc(node: SExpr) {
  const start = point(child(node, 'start'));
  const mid = point(child(node, 'mid'));
  const end = point(child(node, 'end'));
  const determinant =
    2 * ((mid.x - start.x) * (end.y - start.y) - (mid.y - start.y) * (end.x - start.x));
  const arc = Math.abs(determinant) < 1e-8 ? null : pcbArc({ start, mid, end });
  const path = arc
    ? `M ${start.x} ${start.y} A ${arc.radius} ${arc.radius} 0 ${Math.abs(arc.delta) > Math.PI ? 1 : 0} ${arc.delta > 0 ? 1 : 0} ${end.x} ${end.y}`
    : `M ${start.x} ${start.y} L ${mid.x} ${mid.y} L ${end.x} ${end.y}`;
  return { kind: 'arc' as const, arc, path, start };
}

function symbolShape(node: SExpr) {
  switch (node[0]) {
    case 'arc':
      return symbolArc(node);
    case 'polyline':
      return {
        kind: 'polyline' as const,
        points: children(child(node, 'pts') || [], 'xy').map(point),
      };
    case 'rectangle':
      return {
        kind: 'rectangle' as const,
        a: point(child(node, 'start')),
        b: point(child(node, 'end')),
      };
    case 'circle':
      return {
        kind: 'circle' as const,
        center: point(child(node, 'center')),
        radius: num(child(node, 'radius')),
      };
    case 'pin': {
      if (hiddenGraphic(node)) return;
      const at = child(node, 'at');
      return {
        kind: 'pin' as const,
        ...point(at),
        labelAngle: num(at, 3),
        length: num(child(node, 'length')),
        shape: String(node[2]),
      };
    }
  }
}

/** SVG text, hit/export vectors and GPU bodies all use the same local geometry.
 * Draw background bodies before KiCad's common-unit foreground. */
export function symbolArtwork(library: SExpr, unit = 1) {
  const graphics = unitGraphics(library, unit).flatMap((s) =>
    s.filter((n): n is SExpr => Array.isArray(n)),
  );
  const sourceCircle = graphics.find((n) => n[0] === 'circle');
  const parts = graphics.map((node) => {
    const fillType = val(child(child(node, 'fill') || [], 'type'));
    const fill =
      fillType === 'background'
        ? 'var(--canvas)'
        : fillType === 'outline'
          ? 'currentColor'
          : 'none';
    const strokeDasharray = schematicStrokeDasharray(
      val(child(child(node, 'stroke') || [], 'type')),
    );
    const shape = symbolShape(node);
    // Keep dashed circumferences, degenerate arcs and pin decorations in SVG.
    const accelerated =
      !!shape &&
      !(
        shape.kind === 'arc' &&
        (!shape.arc || !drawingArcFits(shape.arc.radius, schematicSymbolStrokeWidth))
      ) &&
      !((shape.kind === 'arc' || shape.kind === 'circle') && strokeDasharray);
    return { node, shape, fill, strokeDasharray, accelerated };
  });
  parts.sort((a, b) => Number(b.fill === 'var(--canvas)') - Number(a.fill === 'var(--canvas)'));
  return { sourceCircle, parts };
}

export function paintSymbol(
  batch: DrawingBatch,
  part: Part,
  library: SExpr,
  artwork: ReturnType<typeof symbolArtwork>,
  selected: boolean,
  opacity: number,
  tagColor?: string,
) {
  const role = symbolRole(library, part);
  const token = 'var(' + symbolRoles[role].color + ')';
  const color = selected
    ? role === 'virtual'
      ? schematicSelectionTone(token)
      : 'var(--schematic-selection-ink)'
    : (tagColor ?? token);
  const stroke = fade(batch.color(color), opacity);
  const width = schematicSymbolStrokeWidth;
  const project = (point: Point) => symbolPointOnSheet(part, point);
  for (const { shape, accelerated, fill, strokeDasharray } of artwork.parts) {
    if (!shape || !accelerated) continue;
    if (shape.kind === 'arc') {
      if (!shape.arc) continue;
      const { radius, delta } = shape.arc;
      const center = project(shape.arc.center);
      const first = project(shape.start);
      batch.arc(
        center,
        radius,
        Math.atan2(first.y - center.y, first.x - center.x),
        part.mirror ? -delta : delta,
        width,
        stroke,
      );
      continue;
    }
    if (shape.kind === 'pin') {
      const { x, y, labelAngle, length, shape: kind } = shape;
      const angle = (-labelAngle * Math.PI) / 180;
      const at = (distance: number) =>
        project({
          x: x + distance * Math.cos(angle),
          y: y + distance * Math.sin(angle),
        });
      batch.segment(at(0), at(pinStrokeLength(kind, length)), width, stroke);
      if (pinInverted(kind)) batch.disk(at(length - 0.6), 0.6, stroke, width);
      continue;
    }
    const body =
      fill === 'none'
        ? undefined
        : fill === 'currentColor'
          ? stroke
          : fade(batch.color(fill), opacity);
    if (shape.kind === 'circle') {
      const center = project(shape.center);
      if (body) batch.disk(center, shape.radius, body);
      batch.disk(center, shape.radius, stroke, width);
      continue;
    }
    let points;
    if (shape.kind === 'rectangle') {
      const { a, b } = shape;
      const x = Math.min(a.x, b.x),
        y = Math.min(a.y, b.y);
      const right = Math.max(a.x, b.x),
        bottom = Math.max(a.y, b.y);
      if (x === right || y === bottom) continue;
      points = [
        { x, y },
        { x: right, y },
        { x: right, y: bottom },
        { x, y: bottom },
        { x, y },
      ].map(project);
    } else {
      points = shape.points.map(project);
    }
    if (body && points.length >= 3) batch.polygon(points, body);
    batch.path(points, width, stroke, strokeDasharray?.split(' ').map(Number));
  }
}
