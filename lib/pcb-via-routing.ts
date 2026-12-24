import type { Point } from './circuit';
import type { PCB } from './pcb';
import { padDrillLine } from './pcb-layout';
import {
  edgeBounds,
  makeBoundsIndex,
  pointSegmentDistance,
  queryBoundsIndex,
  squaredDistance,
} from './pcb-collision';
import { createPCBRouter } from './pcb-routing';
import { preparePCBArtworkObstacles } from './pcb-routing-artwork';

import { adCheckViaSize, type AdRules } from './altium-rules';
type PCBViaOptions = {
  ad?: AdRules;
  netId: string;
  diameter: number;
  drill: number;
  clearance: number;
};
type Hole = { radius: number } & (
  { line: [Point, Point]; owner: 'pad' } | { at: Point; copperRadius: number; owner: 'via' }
);
const safety = 0.002;
const limitMessage =
  'Via placement exceeds the geometry limit. Simplify the board before placing a via.';
const invalidMessage =
  'Choose a board net, a positive via diameter up to 20 mm, a smaller positive drill and clearance from 0.05 to 20 mm.';

/** Prepare bounded all-layer disc checks once for a pointer placement session.
 * Same-net copper can connect, but creating a hole on an existing hole is blocked.
 * Saved pours never obstruct placement; explicit via keepouts remain authoritative.
 * Invalid settings or unavailable geometry return errors through validate.
 */
export function createPCBViaValidator(
  board: PCB,
  options: PCBViaOptions,
): {
  validate: (at: Point, budget?: () => void) => string;
} {
  try {
    const { netId, diameter, drill, clearance } = options;
    if (options.ad) adCheckViaSize(options.ad, board, netId, options);
    if (
      !board.nets.some((net) => net.id === netId) ||
      !Number.isFinite(diameter) ||
      diameter <= 0 ||
      diameter > 20 ||
      !Number.isFinite(drill) ||
      drill <= 0 ||
      drill >= diameter ||
      !Number.isFinite(clearance) ||
      clearance < 0.05 ||
      clearance > 20
    )
      return { validate: () => invalidMessage };
    const holes: Hole[] = [];
    for (const footprint of board.footprints)
      for (const pad of footprint.pads)
        if (pad.drill)
          holes.push({ line: padDrillLine(footprint, pad), radius: pad.drill / 2, owner: 'pad' });
    for (const via of board.vias)
      holes.push({
        at: via,
        radius: via.drill / 2,
        copperRadius: via.diameter / 2,
        owner: 'via',
      });
    const holeIndex = makeBoundsIndex(
      holes.map((hole, order) => {
        const bounds = edgeBounds(hole.owner === 'via' ? [hole.at, hole.at] : hole.line);
        const reach = hole.owner === 'via' ? Math.max(hole.radius, hole.copperRadius) : hole.radius;
        return {
          hole,
          order,
          minX: bounds.minX - reach,
          minY: bounds.minY - reach,
          maxX: bounds.maxX + reach,
          maxY: bounds.maxY + reach,
        };
      }),
    );
    const obstacleBoard = preparePCBArtworkObstacles(board);
    const engines = board.layers.map((layer) =>
      createPCBRouter(obstacleBoard, {
        layer,
        netId,
        width: diameter,
        clearance,
        obstacleType: 'via',
        ad: options.ad,
      }),
    );
    const radius = diameter / 2 + clearance + safety;
    return {
      validate(at, budget) {
        if (
          !Number.isFinite(at.x) ||
          !Number.isFinite(at.y) ||
          Math.abs(at.x) > 100000 ||
          Math.abs(at.y) > 100000
        )
          return 'Via coordinates must be within ±100000 mm.';
        let work = 0;
        const spend = () => {
          if (++work > 2_000_000) throw new Error(limitMessage);
          budget?.();
        };
        try {
          const nearby: NonNullable<typeof holeIndex.items> = [];
          queryBoundsIndex(
            holeIndex,
            edgeBounds([at, at]),
            radius,
            (item) => nearby.push(item),
            spend,
          );
          nearby.sort((a, b) => a.order - b.order);
          for (const { hole } of nearby) {
            const separation =
              hole.owner === 'via'
                ? Math.max(radius + hole.radius, hole.copperRadius + drill / 2 + clearance + safety)
                : radius + hole.radius;
            const distance =
              hole.owner === 'via'
                ? squaredDistance(at, hole.at)
                : pointSegmentDistance(at, ...hole.line);
            if (distance < separation ** 2)
              return `Via blocked by an existing ${hole.owner} hole. Move away from the hole or connect to its existing copper.`;
          }
          for (const engine of engines) {
            const issue = engine.validate([at], spend);
            if (issue)
              return issue.startsWith('Route blocked')
                ? 'Via blocked. Move away from copper, keepouts or board edges, or reduce its diameter or clearance.'
                : issue;
          }
          return '';
        } catch (error) {
          return (error as Error).message;
        }
      },
    };
  } catch (error) {
    return { validate: () => (error as Error).message };
  }
}

export function validatePCBVia(
  board: PCB,
  via: Pick<PCB['vias'][number], 'x' | 'y' | 'netId' | 'diameter' | 'drill'>,
  clearance: number,
): string {
  return createPCBViaValidator(board, { ...via, clearance }).validate(via);
}
