import type { GeometryBounds } from '../../../lib/point-bounds';
import type { Point } from '../../../lib/circuit';
import {
  edgeBounds,
  insidePolygon,
  makeBoundsIndex,
  pointSegmentDistance,
  queryBoundsIndex,
} from '../../../lib/pcb/collision';
import type { CopperLayer, PCB } from '../../../lib/pcb/board';
import { padDrillLine } from '../../../lib/pcb/layout';
import { pcbViaLayerSections } from '../../../lib/pcb/padstack';
import type { Polygon } from '../../../lib/pcb/polygons';

type Cell = { polygon: Polygon; value: number };
type Track = {
  segment: { start: Point; end: Point; widthMm: number };
  start: number;
  end: number;
};
type Entry = GeometryBounds & { order: number } & (Cell | Track);
type Drill = { line: [Point, Point]; radius: number };
const ignoreCost = () => {};

function trackValue(point: Point, { segment, start, end }: Track) {
  const { start: a, end: b, widthMm } = segment;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx ** 2 + dy ** 2;
  const along = lengthSquared
    ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
    : 0;
  const distanceSquared = (point.x - a.x - along * dx) ** 2 + (point.y - a.y - along * dy) ** 2;
  return distanceSquared <= (widthMm / 2) ** 2 ? start + along * (end - start) : undefined;
}

function expandedBounds(line: [Point, Point], radius: number) {
  const { minX, minY, maxX, maxY } = edgeBounds(line);
  return {
    minX: minX - radius,
    minY: minY - radius,
    maxX: maxX + radius,
    maxY: maxY + radius,
  };
}

export function fieldProbeDrills(board: PCB, layer: CopperLayer): Drill[] {
  const drills: Drill[] = [];
  for (const footprint of board.footprints)
    for (const pad of footprint.pads)
      if (pad.drill && pad.drill > 0) {
        drills.push({ line: padDrillLine(footprint, pad), radius: pad.drill / 2 });
      }
  for (const via of board.vias) {
    const section = pcbViaLayerSections(board.layers, via).find(
      (section) => section.layer === layer,
    );
    if (section) drills.push({ line: [via, via], radius: section.drill / 2 });
  }
  return drills;
}

export function createFieldProbe(
  cells: readonly Cell[],
  tracks: readonly Track[],
  drills: readonly Drill[] = [],
) {
  const items: Entry[] = cells.map((cell, order) => ({
    ...cell,
    order,
    ...cell.polygon.outer.reduce(
      (bounds, { x, y }) => ({
        minX: Math.min(bounds.minX, x),
        minY: Math.min(bounds.minY, y),
        maxX: Math.max(bounds.maxX, x),
        maxY: Math.max(bounds.maxY, y),
      }),
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
    ),
  }));
  for (const track of tracks) {
    const { start, end, widthMm } = track.segment;
    items.push({
      ...track,
      order: items.length,
      ...expandedBounds([start, end], widthMm / 2),
    });
  }
  const index = makeBoundsIndex(items);
  const apertures = drills.length
    ? makeBoundsIndex(
        drills.map((drill) => ({ ...drill, ...expandedBounds(drill.line, drill.radius) })),
      )
    : null;
  return (point: Point) => {
    const bounds = edgeBounds([point, point]);
    if (apertures) {
      let blocked = false;
      queryBoundsIndex(
        apertures,
        bounds,
        0,
        ({ line, radius }) => {
          blocked ||= pointSegmentDistance(point, ...line) <= radius ** 2;
        },
        ignoreCost,
      );
      if (blocked) return;
    }
    let order = -1;
    let value: number | undefined;
    queryBoundsIndex(
      index,
      bounds,
      0,
      (item) => {
        if (item.order <= order) return;
        const hit =
          'segment' in item
            ? trackValue(point, item)
            : insidePolygon(point, item.polygon)
              ? item.value
              : undefined;
        if (hit === undefined) return;
        order = item.order;
        value = hit;
      },
      ignoreCost,
    );
    return value;
  };
}
