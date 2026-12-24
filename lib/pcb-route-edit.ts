import { uid, type Point } from './circuit';
import type { CopperLayer, PCB } from './pcb';
import { createPCBRouter } from './pcb-routing';
import { createPCBViaValidator } from './pcb-via-routing';

type RouteVia = { id?: string; diameter: number; drill: number };
export type PCBRouteLeg = { layer: CopperLayer; points: Point[]; via?: RouteVia };
import { adCheckRouteSize, type AdRules } from './altium-rules';
type RouteOptions = { netId: string; width: number; clearance: number; ad?: AdRules };
type RouteValidators = {
  track(layer: CopperLayer, points: Point[], spend: () => void): string;
  via(index: number, at: Point, spend: () => void): string;
};

const samePoint = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.000001;
const limitMessage = 'Routing exceeds the geometry limit. Finish a shorter route.';

export function pcbRouteIssue(legs: readonly PCBRouteLeg[], validators: RouteValidators): string {
  if (legs.reduce((count, leg) => count + leg.points.length, 0) > 15000) return limitMessage;
  for (const [index, leg] of legs.entries()) {
    const following = legs[index + 1];
    if (following) {
      if (
        !leg.via ||
        leg.layer === following.layer ||
        !samePoint(leg.points.at(-1)!, following.points[0])
      )
        return 'Each route layer transition needs a through via at the shared leg endpoint.';
    } else if (leg.via) return 'The final route leg cannot contain an unfinished layer transition.';
  }
  let work = 0;
  const spend = () => {
    if (++work > 2_000_000) throw new Error(limitMessage);
  };
  for (const { layer, points } of legs) {
    const issue = validators.track(layer, points, spend);
    if (issue) return issue;
  }
  for (const [index, leg] of legs.entries()) {
    if (!leg.via) continue;
    const issue = validators.via(index, leg.points.at(-1)!, spend);
    if (issue) return issue;
  }
  return '';
}

export function preparePCBRoute(
  board: PCB,
  options: RouteOptions,
  legs: readonly PCBRouteLeg[],
  validators?: RouteValidators,
) {
  if (options.ad)
    for (const leg of legs)
      adCheckRouteSize(options.ad, board, options.netId, leg.layer, options.width, leg.via);
  const vias = legs.flatMap(({ points, via }) =>
    via
      ? [
          {
            id: via.id ?? uid(),
            x: points.at(-1)!.x,
            y: points.at(-1)!.y,
            diameter: via.diameter,
            drill: via.drill,
            netId: options.netId,
          },
        ]
      : [],
  );
  const issue = pcbRouteIssue(
    legs,
    validators ?? {
      track: (layer, points, spend) =>
        createPCBRouter(board, { ...options, layer }).validate(points, spend),
      via: (index, at, spend) => {
        const via = vias[index];
        return createPCBViaValidator(
          { ...board, vias: [...board.vias, ...vias.filter((other) => other !== via)] },
          { ...options, diameter: via.diameter, drill: via.drill },
        ).validate(at, spend);
      },
    },
  );
  if (issue) throw new Error(issue);
  const tracks = legs.flatMap(({ layer, points }) =>
    points.slice(1).flatMap((end, index) =>
      samePoint(points[index], end)
        ? []
        : [
            {
              id: uid(),
              start: { x: points[index].x, y: points[index].y },
              end: { x: end.x, y: end.y },
              layer,
              width: options.width,
              netId: options.netId,
            },
          ],
    ),
  );
  return {
    board:
      tracks.length || vias.length
        ? { ...board, tracks: [...board.tracks, ...tracks], vias: [...board.vias, ...vias] }
        : board,
    trackIds: tracks.map(({ id }) => id),
    viaIds: vias.map(({ id }) => id),
  };
}
