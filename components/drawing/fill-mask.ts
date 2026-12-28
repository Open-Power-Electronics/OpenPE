import type { Point } from '@/lib/circuit';
import type { BoardLayer, BoardZone } from '@/lib/pcb/board';
import type { Polygon } from '@/lib/pcb/polygons';
import { acceptedZoneOutlinePath, type PCBFillPreview } from '../layout/pcb-fill-preview';
import { maskRows, type DrawingMask } from './geometry';

// Each plane uses a bounded vec4 table. Row zero describes the board. The
// next rows follow the accepted zone order, including empty and hidden zones.
// Polygon edges use one row each, round tracks use endpoints plus a radius.
type Preview = PCBFillPreview['zones'][number];

function layerMask(
  zones: readonly BoardZone[],
  current: readonly Preview[],
  original: ReadonlyMap<string, string>,
  regions: readonly Polygon[],
): DrawingMask | undefined {
  if (!zones.length || zones.length >= maskRows || !regions.length) return;
  const rows = new Float64Array(maskRows * 4);
  const segments: number[] = [];
  let row = zones.length + 1;
  function segment(x: number, y: number, x2: number, y2: number) {
    if (row >= maskRows) return false;
    segments.push(row * 4);
    rows.set([x, y, x2, y2], row++ * 4);
    return true;
  }
  function polygon(outer: Point[], holes?: Point[][]) {
    for (const ring of [outer, ...(holes ?? [])]) {
      if (ring.length < 3 || row + ring.length > maskRows) return false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
        if (!segment(ring[j].x, ring[j].y, ring[i].x, ring[i].y)) return false;
    }
    return true;
  }
  const board = row;
  for (const { outer, holes } of regions) if (!polygon(outer, holes)) return;
  rows.set([zones.length, board, row, 0]);
  let cursor = 0;
  let masked = false;
  for (const [index, zone] of zones.entries()) {
    if (!original.get(zone.id)) continue;
    const preview = current[cursor++];
    if (!preview || preview.id !== zone.id || preview.netId !== zone.netId) return;
    if (!preview.needsMask) continue;
    if (!preview.blockers.length || zone.nativeCircularOutline || zone.nativeOutlineArcs) return;
    const start = row;
    if (!polygon(zone.outline, zone.holes)) return;
    if (acceptedZoneOutlinePath(zone) !== preview.outline) return;
    const end = row;
    for (const blocker of preview.blockers) {
      if (!blocker.segment || row + 2 > maskRows || !(blocker.strokeWidth > 0)) return;
      if (!segment(...blocker.segment)) return;
      rows[4 * row++] = blocker.strokeWidth / 2;
    }
    rows.set([start, end, row, 0], (index + 1) * 4);
    masked = true;
  }
  if (!masked || cursor !== current.length || !rows.every(Number.isFinite)) return;
  // Match the triangles' local origin before narrowing to device precision.
  return (origin) => {
    const data = new Float32Array(rows.subarray(0, row * 4));
    for (const offset of segments) {
      data[offset] = rows[offset] - origin.x;
      data[offset + 1] = rows[offset + 1] - origin.y;
      data[offset + 2] = rows[offset + 2] - origin.x;
      data[offset + 3] = rows[offset + 3] - origin.y;
    }
    return data;
  };
}

/** A mask can be drawn against retained fill triangles only while the
 * complete ordered stack of visible contours still matches. Every other
 * affected layer uses its original SVG clip and mask. */
export function trackFillMasks(
  layers: ReadonlySet<BoardLayer>,
  accepted: readonly BoardZone[],
  preview: readonly Preview[],
  original: ReadonlyMap<string, string>,
  regions: readonly Polygon[],
) {
  const masks = new Map<BoardLayer, DrawingMask>();
  for (const layer of layers) {
    const mask = layerMask(
      accepted.filter((z) => z.layer === layer),
      preview.filter((z) => z.layer === layer && original.get(z.id)),
      original,
      regions,
    );
    if (mask) masks.set(layer, mask);
  }
  return masks;
}
