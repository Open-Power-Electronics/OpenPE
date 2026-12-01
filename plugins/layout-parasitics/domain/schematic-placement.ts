import {
  fmt,
  materializedCircuitTree,
  pinPositions,
  snap,
  uid,
  type Circuit,
  type Point,
} from '../../../lib/circuit';
import { extraSymbolAnnotations, symbolAnnotation } from '../../../lib/library';
import { schematicImageCorners } from '../../../lib/schematic-image';
import {
  schematicNoteBoxCorners,
  schematicPolylines,
  schematicTexts,
} from '../../../lib/schematic-text';
import { quote, type SExpr } from '../../../lib/sexpr';
import { symbolBodyBounds } from '../../../lib/symbol-bounds';

export const parasiticBlockInset = 2.54;

function occupiedBounds(circuit: Circuit) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  function include({ x, y }: Point, xExtent = 0, yExtent = xExtent) {
    minX = Math.min(minX, x - xExtent);
    minY = Math.min(minY, y - yExtent);
    maxX = Math.max(maxX, x + xExtent);
    maxY = Math.max(maxY, y + yExtent);
  }
  function includeText(at: Point, text: string, size: number) {
    const lines = text.split('\n');
    include(at, size * Math.max(...lines.map((line) => line.length)), size * lines.length);
  }
  for (const part of circuit.parts) {
    const library = circuit.libraries[part.libId];
    const body = symbolBodyBounds(library, part.unit);
    // Use a rotation- and mirror-independent envelope for the symbol body.
    include(
      part,
      body
        ? Math.hypot(
            Math.max(Math.abs(body.x), Math.abs(body.x + body.width)),
            Math.max(Math.abs(body.y), Math.abs(body.y + body.height)),
          )
        : 0,
    );
    for (const pin of pinPositions(part, library)) include(pin);
    for (const [field, text] of [
      ['Reference', part.ref],
      ['Value', part.value],
    ] as const) {
      const at = symbolAnnotation(part, library, field);
      if (at) includeText(at, text, 1.6);
    }
    for (const annotation of extraSymbolAnnotations(part))
      includeText(annotation, annotation.text, 1.6);
  }
  for (const { a, b } of circuit.wires) {
    include(a);
    include(b);
  }
  for (const point of circuit.junctions) include(point);
  for (const point of circuit.noConnects ?? []) include(point);
  for (const label of circuit.labels) {
    const extent = Math.max(9, label.text.length * 1.6 + 5);
    include(label, extent, label.rotation ? extent : 2.54);
  }
  for (const { points, width } of schematicPolylines(circuit.original))
    for (const point of points) include(point, width / 2);
  for (const note of schematicTexts(circuit.original)) includeText(note, note.text, note.size);
  for (const point of schematicNoteBoxCorners(circuit.original)) include(point);
  for (const point of schematicImageCorners(circuit.original)) include(point);
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

/** Fit the complete block next to the drawing, including any earlier imports. */
export function parasiticBlockOrigin(
  circuit: Circuit,
  { width, height }: { width: number; height: number },
): Point {
  const bounds = occupiedBounds(circuit);
  const gap = 10.16;
  const limit = 100000;
  const grid = snap(1);
  const lastGrid = (value: number) => snap(Math.floor(value / grid) * grid);
  const atEdge = (value: number, extent: number) =>
    Math.max(-lastGrid(limit), Math.min(snap(value), lastGrid(limit - extent)));
  const boundsX = atEdge(bounds?.minX ?? 6.35, width);
  const boundsY = atEdge(bounds?.minY ?? 6.35, height);
  const candidates = bounds
    ? [
        { x: snap(bounds.maxX + gap), y: boundsY },
        { x: boundsX, y: snap(bounds.maxY + gap) },
        { x: snap(bounds.minX - gap - width), y: boundsY },
        { x: boundsX, y: snap(bounds.minY - gap - height) },
      ]
    : [{ x: boundsX, y: boundsY }];
  for (const { x, y } of candidates) {
    if (x >= -limit && y >= -limit && x + width <= limit && y + height <= limit) return { x, y };
  }
  throw new Error(
    'The copper R-L network does not fit beside the schematic within the supported coordinates.',
  );
}

export function frameParasiticBlock(circuit: Circuit, start: Point, end: Point, title: string) {
  const original =
    circuit.original ??
    materializedCircuitTree({
      ...circuit,
      parts: [],
      wires: [],
      junctions: [],
      labels: [],
      noConnects: [],
      libraries: {},
    });
  const blockId = uid();
  const rectangle: SExpr = [
    'rectangle',
    ['start', fmt(start.x), fmt(start.y)],
    ['end', fmt(end.x), fmt(end.y)],
    ['stroke', ['width', '0.254'], ['type', 'dash']],
    ['fill', ['type', 'none']],
    ['uuid', quote(blockId)],
  ];
  const caption: SExpr = [
    'text',
    quote(title),
    ['at', fmt(start.x + parasiticBlockInset), fmt(start.y + parasiticBlockInset), '0'],
    ['effects', ['font', ['size', '1.27', '1.27']], ['justify', 'left', 'top']],
    ['uuid', quote(uid())],
  ];
  return { circuit: { ...circuit, original: [...original, rectangle, caption] }, blockId };
}
