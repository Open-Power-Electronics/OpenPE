import type { Point } from './circuit';
import type { CopperLayer, PCB } from './pcb';
import { padCopperLayers } from './pcb-connectivity';
import { padPosition } from './pcb-layout';
import { circlePolygon, type Polygon } from './pcb-polygons';
import { borrowPCBPadCopperContour, copyPCBPadCopperContour } from './pcb-pad-contour';
import { isOwnedPCB, isOwnedProjectNode } from './immutable-project';
import { pcbViaCopperLayers } from './pcb-native-via';
import {
  edgeBounds,
  overlapsBounds,
  trackTouchesPolygon,
  type GeometryBounds,
} from './pcb-collision';

export type PCBTrackAnchor = { id: string; netId: string; layers: CopperLayer[]; polygon: Polygon };
export type CenteredPCBTrackAnchor = PCBTrackAnchor & { center: Point };
type Options = { limitMessage: string; netId?: string; layer?: CopperLayer };

export type BoundedPCBTrackAnchor = PCBTrackAnchor & {
  bounds: GeometryBounds;
  missWork: number;
};
export type PCBDragAnchor = CenteredPCBTrackAnchor & BoundedPCBTrackAnchor;

/** Capture all rings, including the drill, on the same snapshot used for
 * exact tests. Footprint drag only needs these bounds for the moving pads. */
export function boundPCBTrackAnchor<T extends PCBTrackAnchor>(anchor: T) {
  const { outer, holes } = anchor.polygon;
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let missWork = 2 * outer.length;
  for (const ring of [outer, ...holes]) {
    missWork += ring.length;
    for (const point of ring) {
      bounds.minX = Math.min(bounds.minX, point.x);
      bounds.minY = Math.min(bounds.minY, point.y);
      bounds.maxX = Math.max(bounds.maxX, point.x);
      bounds.maxY = Math.max(bounds.maxY, point.y);
    }
  }
  return { ...anchor, bounds, missWork };
}

export function preparePCBDragAnchors(board: PCB, options: Options): PCBDragAnchor[] {
  return preparePCBTrackAnchors(board, { ...options, centers: true }).map(boundPCBTrackAnchor);
}

export function trackTouchesAnchor(
  track: Pick<PCB['tracks'][number], 'start' | 'end' | 'width'>,
  anchor: BoundedPCBTrackAnchor,
  spend: (units?: number) => void,
): boolean {
  // Leave the contact tolerance plus a rounding margin for the exact path.
  if (
    !overlapsBounds(edgeBounds([track.start, track.end]), anchor.bounds, track.width / 2 + 0.000002)
  ) {
    // Both endpoints miss the outer ring. The original query charges two
    // outer scans and one pass over every edge, including all holes.
    spend(anchor.missWork);
    return false;
  }
  return trackTouchesPolygon(track, anchor.polygon, spend);
}

export function preparePCBTrackAnchors(
  board: PCB,
  options: Options & { centers: true },
): CenteredPCBTrackAnchor[];
export function preparePCBTrackAnchors(
  board: PCB,
  options: Options & { centers?: false },
): PCBTrackAnchor[];
/** Fixed physical contacts, filtered before geometry and the shared vertex bound. */
export function preparePCBTrackAnchors(
  board: PCB,
  options: Options & { centers?: boolean },
): (PCBTrackAnchor & { center?: Point })[] {
  return fixedTrackAnchors(board, options, false);
}

/** Internal read-only contacts for Shove and footprint drag. Public anchors remain independent;
 * only owned pads on an owned basis can lend their frozen private contours. */
export function borrowPCBTrackAnchors(board: PCB, options: Options): PCBTrackAnchor[] {
  return fixedTrackAnchors(board, options, true);
}

function fixedTrackAnchors(
  board: PCB,
  options: Options & { centers?: boolean },
  borrowOwned: boolean,
): (PCBTrackAnchor & { center?: Point })[] {
  const canBorrow = borrowOwned && isOwnedPCB(board);
  const anchors: (PCBTrackAnchor & { center?: Point })[] = [];
  let vertices = 0;
  const add = (anchor: PCBTrackAnchor & { center?: Point }) => {
    vertices +=
      anchor.polygon.outer.length + anchor.polygon.holes.reduce((n, ring) => n + ring.length, 0);
    if (vertices > 120000) throw new Error(options.limitMessage);
    anchors.push(anchor);
  };
  for (const footprint of board.footprints)
    for (const pad of footprint.pads) {
      if (!pad.netId || (options.netId !== undefined && pad.netId !== options.netId)) continue;
      const layers = padCopperLayers(board, footprint, pad);
      if (!layers.length || (options.layer !== undefined && !layers.includes(options.layer)))
        continue;
      const polygon =
        canBorrow && isOwnedProjectNode(footprint) && isOwnedProjectNode(pad)
          ? borrowPCBPadCopperContour(footprint, pad)
          : copyPCBPadCopperContour(footprint, pad);
      add({
        id: pad.id,
        netId: pad.netId,
        layers,
        polygon,
        ...(options.centers && { center: padPosition(footprint, pad) }),
      });
    }
  for (const via of board.vias) {
    if (!via.netId || (options.netId !== undefined && via.netId !== options.netId)) continue;
    const layers = pcbViaCopperLayers(board.layers, via);
    if (options.layer === undefined || layers.includes(options.layer))
      add({
        id: via.id,
        netId: via.netId,
        layers: [...layers],
        polygon: {
          outer: circlePolygon(via, via.diameter / 2),
          holes: [circlePolygon(via, via.drill / 2)],
        },
        ...(options.centers && { center: { x: via.x, y: via.y } }),
      });
  }
  return anchors;
}
