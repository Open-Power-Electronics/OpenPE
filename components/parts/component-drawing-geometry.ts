import { localPadDrillLine } from '../../lib/pcb/drill';
import type { Point } from '@/lib/circuit';
import type { FootprintDrawing } from '@/lib/footprint-drawing';
import type { BoardLine } from '@/lib/pcb/board';
import { pcbArcBoundsPoints, pcbGraphicPoints, transformPCBGraphic } from '@/lib/pcb/geometry';
import { padHasElectricalPin } from '@/lib/pcb/pad-role';
import type { SymbolDrawing } from '@/lib/schematic/symbol-drawing';

type DrawingBounds = { minX: number; minY: number; maxX: number; maxY: number };
type DrawingSelection = { kind: 'graphic' | 'pin' | 'pad'; index: number };
type DrawingKind = 'symbol' | 'footprint';
type Drawing = SymbolDrawing | FootprintDrawing;
type Terminal = SymbolDrawing['pins'][number] | FootprintDrawing['pads'][number];

/** Each step is measured from the original. Core assigns fresh native IDs on Apply. */
export function repeatedTerminals<T extends Terminal>(
  terminals: readonly T[],
  index: number,
  count: number,
  step: Point,
): T[] {
  const source = terminals[index];
  if (!source) throw new Error('Select a pin or pad to copy.');
  const pad = 'size' in source;
  const precision = pad ? 6 : 4;
  const remaining = (pad ? 2000 : 256) - terminals.length;
  if (remaining <= 0) throw new Error('This drawing has reached its pin or pad limit.');
  if (!Number.isInteger(count) || count < 1 || count > remaining)
    throw new Error(`Enter a whole number of copies between 1 and ${remaining}.`);
  if (
    (!step.x && !step.y) ||
    ![step.x, step.y].every((n) => Number.isFinite(n) && Number(n.toFixed(precision)) === n)
  )
    throw new Error(`Use a nonzero spacing with at most ${precision} decimal places in mm.`);
  const used = new Set(terminals.map((entry) => entry.number));
  const start = Number(source.number);
  let next =
    /^\d+$/.test(source.number) && Number.isSafeInteger(start + terminals.length + count)
      ? start + 1
      : 1;
  return Array.from({ length: count }, (_, i) => {
    const copy = structuredClone(source);
    copy.x = Number((source.x + (i + 1) * step.x).toFixed(precision));
    copy.y = Number((source.y + (i + 1) * step.y).toFixed(precision));
    if (Math.max(Math.abs(copy.x), Math.abs(copy.y)) > 100000)
      throw new Error('All copies must stay within ±100,000 mm of the drawing origin.');
    if ('size' in copy) {
      delete copy.id;
      if (!padHasElectricalPin(copy)) return copy;
    }
    while (used.has(String(next))) next++;
    copy.number = String(next++);
    if ('name' in copy && copy.name === `Pin_${source.number}`) copy.name = `Pin_${copy.number}`;
    return copy;
  });
}

/** Presentation bounds for Fit. They neither validate nor change native geometry. */
export function drawingBounds(kind: DrawingKind, drawing: Drawing): DrawingBounds | null {
  let bounds: DrawingBounds | null = null;
  const include = (point: Point, margin = 0) => {
    if (![point.x, point.y, margin].every(Number.isFinite)) return;
    const radius = Math.max(0, margin);
    if (!bounds) {
      bounds = {
        minX: point.x - radius,
        minY: point.y - radius,
        maxX: point.x + radius,
        maxY: point.y + radius,
      };
      return;
    }
    bounds.minX = Math.min(bounds.minX, point.x - radius);
    bounds.minY = Math.min(bounds.minY, point.y - radius);
    bounds.maxX = Math.max(bounds.maxX, point.x + radius);
    bounds.maxY = Math.max(bounds.maxY, point.y + radius);
  };
  if (kind === 'symbol') {
    const symbol = drawing as SymbolDrawing;
    for (const graphic of symbol.graphics) {
      const stroke = (graphic.width ?? 0.254) / 2;
      if (graphic.type === 'circle') include(graphic.center, Math.abs(graphic.radius) + stroke);
      else if (graphic.type === 'rectangle') {
        include(graphic.start, stroke);
        include(graphic.end, stroke);
      } else for (const point of graphic.points) include(point, stroke);
    }
    for (const pin of symbol.pins) {
      const angle = (pin.rotation * Math.PI) / 180;
      include(pin, 0.25);
      include(
        {
          x: pin.x + Math.cos(angle) * pin.length,
          y: pin.y - Math.sin(angle) * pin.length,
        },
        0.25,
      );
    }
  } else {
    const footprint = drawing as FootprintDrawing;
    for (const graphic of footprint.graphics) {
      const points =
        graphic.kind === 'arc'
          ? pcbArcBoundsPoints(graphic)
          : pcbGraphicPoints(graphic as BoardLine);
      for (const point of points) include(point, graphic.width / 2);
    }
    for (const pad of footprint.pads) {
      const angle = (-pad.rotation * Math.PI) / 180;
      const cosine = Math.cos(angle),
        sine = Math.sin(angle);
      const halfX = Math.abs(pad.size.x) / 2,
        halfY = Math.abs(pad.size.y) / 2;
      const extentX =
        pad.shape === 'circle' ? halfX : Math.abs(cosine) * halfX + Math.abs(sine) * halfY;
      const extentY =
        pad.shape === 'circle' ? halfY : Math.abs(sine) * halfX + Math.abs(cosine) * halfY;
      if (pad.outline) {
        for (const { x, y } of pad.outline)
          include({ x: pad.x + x * cosine - y * sine, y: pad.y + x * sine + y * cosine });
      } else {
        include({ x: pad.x - extentX, y: pad.y - extentY });
        include({ x: pad.x + extentX, y: pad.y + extentY });
      }
      if (pad.drill)
        for (const offset of localPadDrillLine(pad)) {
          include(
            {
              x: pad.x + offset.x * cosine - offset.y * sine,
              y: pad.y + offset.x * sine + offset.y * cosine,
            },
            Math.abs(pad.drill) / 2,
          );
        }
    }
  }
  return bounds;
}

export function translateDrawingSelection(
  kind: 'symbol',
  drawing: SymbolDrawing,
  selection: DrawingSelection,
  delta: Point,
): SymbolDrawing;
export function translateDrawingSelection(
  kind: 'footprint',
  drawing: FootprintDrawing,
  selection: DrawingSelection,
  delta: Point,
): FootprintDrawing;
export function translateDrawingSelection(
  kind: DrawingKind,
  drawing: Drawing,
  selection: DrawingSelection,
  delta: Point,
): Drawing;
/** Translate a local draft only. The ordinary drawing capability validates Apply. */
export function translateDrawingSelection(
  kind: DrawingKind,
  drawing: Drawing,
  selection: DrawingSelection,
  delta: Point,
): Drawing {
  if (![delta.x, delta.y].every(Number.isFinite))
    throw new Error('Drawing displacement must be finite.');
  const next = structuredClone(drawing);
  if ((!delta.x && !delta.y) || !Number.isInteger(selection.index) || selection.index < 0)
    return next;
  const precision = kind === 'symbol' ? 4 : 6;
  const point = (value: Point): Point => ({
    x: Number((value.x + delta.x).toFixed(precision)),
    y: Number((value.y + delta.y).toFixed(precision)),
  });
  if (kind === 'symbol') {
    const symbol = next as SymbolDrawing;
    if (selection.kind === 'pin') {
      const pin = symbol.pins[selection.index];
      if (pin) symbol.pins[selection.index] = { ...pin, ...point(pin) };
    } else if (selection.kind === 'graphic') {
      const graphic = symbol.graphics[selection.index];
      if (!graphic) return next;
      symbol.graphics[selection.index] =
        graphic.type === 'circle'
          ? { ...graphic, center: point(graphic.center) }
          : graphic.type === 'rectangle'
            ? { ...graphic, start: point(graphic.start), end: point(graphic.end) }
            : { ...graphic, points: graphic.points.map(point) };
    }
  } else {
    const footprint = next as FootprintDrawing;
    if (selection.kind === 'pad') {
      const pad = footprint.pads[selection.index];
      if (pad) footprint.pads[selection.index] = { ...pad, ...point(pad) };
    } else if (selection.kind === 'graphic') {
      const graphic = footprint.graphics[selection.index];
      if (graphic)
        footprint.graphics[selection.index] = transformPCBGraphic(graphic as BoardLine, point);
    }
  }
  return next;
}
