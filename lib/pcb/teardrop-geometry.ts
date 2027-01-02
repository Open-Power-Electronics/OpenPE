import type { Point } from '../circuit';
import { nativeIdentity } from '../kicad/project-identity';
import { pointBounds, type GeometryBounds } from '../point-bounds';
import type { BoardZone, CopperLayer, PCB } from './board';
import { resolvePCBPrunedCopper } from './checks/pruned-copper';
import {
  type BoundsIndex,
  insidePolygon,
  makeBoundsIndex,
  queryBoundsIndex,
  segmentDistance,
} from './collision';
import { padCopperLayers } from './connectivity';
import { borrowPCBPadOutline } from './pad-contour';
import {
  borrowFilledCopperPolygons,
  circlePolygon,
  nativeCustomPadCopperPolygons,
  type Polygon,
  worldZones,
} from './polygons';
import { defaultPCBTeardropThermal } from './teardrop-settings';
import type { PCBTeardropSettings } from './teardrops';

export const teardropTargets = ['pth', 'smd', 'via', 'track_end'] as const;
export type TeardropTarget = (typeof teardropTargets)[number];
export type TeardropParameters = Required<Omit<PCBTeardropSettings, 'enabled'>>;
export const defaultTeardropParameters: Readonly<TeardropParameters> = Object.freeze({
  bestLengthRatio: 0.5,
  maxLength: 1,
  bestWidthRatio: 0.9,
  maxWidth: 2,
  filterRatio: 0.9,
  curvedEdges: true,
  allowTwoSegments: true,
  preferZoneConnections: true,
});

type Track = PCB['tracks'][number];
type End = { track: Track; at: Point; to: Point };
type Land = GeometryBounds & {
  id: string;
  type: TeardropTarget;
  netId: string;
  layers: CopperLayer[];
  shape: Polygon;
  size: number;
  round: boolean;
  locked: boolean;
};
export type TeardropSite = {
  zone: BoardZone;
  target: TeardropTarget;
  ownerId: string;
  track: Track;
  land: Polygon;
  root: Point;
  tip: Point;
};
const grid = (x: number) => Math.round(x * 1e6) / 1e6;
const joint = (track: Track, at: Point) => JSON.stringify([track.netId, track.layer, at.x, at.y]);
const length = ({ at, to }: End) => Math.hypot(to.x - at.x, to.y - at.y);

// Intersect the actual rotated land with a line parallel to the track.
// The two shoulders can start at different distances from the track end.
function section(points: Point[], y: number) {
  let left = Infinity,
    right = -Infinity;
  let a = points[points.length - 1];
  for (const b of points) {
    if (a.y > y !== b.y > y) {
      const x = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    a = b;
  }
  return { left, right };
}

function taper(
  end: End,
  land: Land,
  settings: TeardropParameters,
  lands: BoundsIndex<Land>,
  spend: (work?: number) => void,
  continuation?: End,
): TeardropSite | undefined {
  const { track, at, to } = end;
  const span = length(end);
  if (!(span > 0) || track.width < 0.05 || track.width >= land.size * settings.filterRatio) return;
  const dx = (to.x - at.x) / span,
    dy = (to.y - at.y) / span;
  const place = (x: number, y: number): Point => ({
    x: grid(at.x + dx * x - dy * y),
    y: grid(at.y + dy * x + dx * y),
  });
  const project = (p: Point) => ({
    x: (p.x - at.x) * dx + (p.y - at.y) * dy,
    y: (p.y - at.y) * dx - (p.x - at.x) * dy,
  });
  spend(land.shape.outer.length);
  const points = land.shape.outer.map(project);
  const { left, right: exit } = section(points, 0);
  // A buried segment cannot own the flare of the next exiting segment.
  if (!(exit > 0 && span > exit && exit - left > 0.002)) return;
  let available = span;
  if (continuation && !continuation.track.locked && continuation.track.width === track.width) {
    const x = continuation.to.x - to.x,
      y = continuation.to.y - to.y;
    if (Math.abs(dx * y - dy * x) <= 0.000001 && dx * x + dy * y > 0)
      available += length(continuation);
  }
  let run = Math.min(available - exit, settings.maxLength, land.size * settings.bestLengthRatio);
  if (run < 0.0254) return;
  // Do not flare across a second same-net terminal, including one on the
  // interior of this segment. Share a short exposed gap between facing ends.
  const path = pointBounds([place(exit, 0), place(exit + run * 2, 0)]);
  queryBoundsIndex(
    lands,
    path,
    0.000001,
    (other) => {
      if (other === land || other.netId !== track.netId || !other.layers.includes(track.layer))
        return;
      spend(other.shape.outer.length);
      const range = section(other.shape.outer.map(project), 0);
      if (range.right > exit) run = Math.min(run, (range.left - exit) / 2);
    },
    spend,
  );
  if (run < 0.0254) return;
  const tip = exit + run;
  const neck = track.width / 2;
  let width = Math.min(settings.maxWidth, land.size * settings.bestWidthRatio) / 2;
  // Off-centre contacts and diagonal approaches can offer less land on one
  // side. Restrict both shoulders to the part that overlaps solid copper.
  for (let attempt = 0; attempt < 12 && width > neck + 0.005; attempt++, width *= 0.9) {
    spend(2 * points.length);
    const shoulders = [section(points, width), section(points, -width)];
    if (shoulders.some((s) => !(s.right - s.left > 0.002 && s.right < tip - 0.01))) continue;
    const edge = (side: number, x: number) => {
      const steps = settings.curvedEdges ? 8 : 1;
      const path: Point[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const radius = neck + (width - neck) * (1 - t) ** 2;
        path.push(place(x + (tip - x) * t, side * radius));
      }
      return path;
    };
    const [upper, lower] = shoulders.map((s) => s.right - Math.min(0.01, (s.right - s.left) / 4));
    const ahead = Math.min(upper, lower, exit);
    if (ahead - left < 0.002) continue;
    const back = ahead - Math.min(0.04, (ahead - left) / 2, land.size / 8);
    const outline = [place(back, 0), ...edge(1, upper), ...edge(-1, lower).reverse()];
    const teardrop = land.type === 'track_end' ? 'track_end' : 'padvia';
    return {
      target: land.type,
      ownerId: land.id,
      track,
      land: land.shape,
      root: place(exit - Math.min(0.01, exit / 2), 0),
      tip: place(tip - Math.min(0.02, run / 3), 0),
      zone: {
        id: nativeIdentity(
          JSON.stringify(['OpenPE teardrop', teardrop, land.id, track.id, track.layer]),
        ),
        layer: track.layer,
        netId: track.netId,
        outline,
        teardrop,
        clearance: 0,
        minThickness: 0.0254,
        thermalGap: defaultPCBTeardropThermal,
        thermalBridge: defaultPCBTeardropThermal,
        padConnection: 'yes',
        fillEnabled: true,
        priority: 30000,
        islandRemovalMode: 1,
      },
    };
  }
}

// Endpoints on opposite sides of a thermal gap can belong to the same
// polygon. Only continuous copper across the track width covers the joint.
function coveredByPour(
  shape: Polygon,
  { root, tip }: TeardropSite,
  radius: number,
  spend: () => void,
) {
  if (!insidePolygon(root, shape, spend) || !insidePolygon(tip, shape, spend)) return false;
  for (const ring of [shape.outer, ...shape.holes]) {
    let a = ring[ring.length - 1];
    for (const b of ring) {
      spend();
      if (segmentDistance(root, tip, a, b) < radius) return false;
      a = b;
    }
  }
  return true;
}

// Use exact net and copper layer membership. A route end buried inside a
// large land is a valid candidate only if the segment actually exits it.
export function findTeardropSites(
  board: PCB,
  netId: string | undefined,
  targets: ReadonlySet<TeardropTarget>,
  roundOnly: boolean,
  settings: Readonly<TeardropParameters>,
  // When refreshing known connections, use only those owners' complete
  // native settings. Existing pours may be stale during a gesture.
  owners?: ReadonlyMap<string, TeardropParameters>,
) {
  let work = 0;
  const spend = (units = 1) => {
    work += units;
    if (work > 5_000_000)
      throw new Error('Teardrop geometry exceeds its work limit. Choose a smaller net.');
  };
  const relevant = (id: string | null): id is string => !!id && (!netId || id === netId);
  const lands: Land[] = [];
  for (const f of board.footprints)
    for (const pad of f.pads) {
      if (!pad.netId || pad.type === 'np_thru_hole') continue;
      const shapes = pad.nativeCustomPad
        ? nativeCustomPadCopperPolygons(f, pad)
        : [borrowPCBPadOutline(f, pad)];
      const size = pad.shape === 'circle' ? pad.size.x : Math.min(pad.size.x, pad.size.y);
      for (const shape of shapes)
        lands.push({
          ...pointBounds(shape.outer),
          id: pad.id,
          type: pad.type === 'smd' ? 'smd' : 'pth',
          netId: pad.netId,
          layers: padCopperLayers(board, f, pad),
          shape,
          size:
            pad.nativeCustomPad ||
            pad.outline ||
            pad.shape === 'custom' ||
            pad.shape === 'trapezoid' ||
            pad.chamfer?.length
              ? 0
              : size,
          locked: !!(f.locked || pad.locked),
          round: pad.shape === 'circle',
        });
    }
  const pruned = board.vias.some((v) => v.removeUnusedLayers)
    ? resolvePCBPrunedCopper(board, spend)
    : undefined;
  if (pruned?.unresolved.length)
    throw new Error('Teardrops cannot resolve every conditional via connection.');
  for (const via of board.vias) {
    if (!via.netId) continue;
    const flashed = pruned?.vias.get(via);
    if (via.removeUnusedLayers && !flashed)
      throw new Error('Missing conditional via copper layers.');
    lands.push({
      ...pointBounds([via], via.diameter / 2),
      id: via.id,
      type: 'via',
      netId: via.netId,
      layers: flashed ? [...flashed] : board.layers,
      shape: { outer: circlePolygon(via, via.diameter / 2), holes: [] },
      size: via.diameter,
      round: true,
      locked: !!via.locked,
    });
  }
  const index = makeBoundsIndex(lands, spend);
  const nodes = new Map<string, End[]>();
  for (const track of board.tracks) {
    if (!relevant(track.netId)) continue;
    for (const [at, to] of [
      [track.start, track.end],
      [track.end, track.start],
    ]) {
      const key = joint(track, at);
      const node = nodes.get(key) ?? [];
      node.push({ track, at, to });
      nodes.set(key, node);
    }
  }
  const planes =
    !owners && settings.preferZoneConnections
      ? worldZones(board).filter(
          (z) => !z.teardrop && relevant(z.netId) && z.filledPolygons?.length,
        )
      : [];
  const contours = planes.length
    ? borrowFilledCopperPolygons(board, netId)
    : new Map<string, Polygon[]>();
  const pours = makeBoundsIndex(
    planes.flatMap((z) =>
      (contours.get(z.id) ?? []).map((shape) => ({
        ...pointBounds(shape.outer),
        shape,
        layer: z.layer,
        netId: z.netId,
      })),
    ),
    spend,
  );
  const sites: TeardropSite[] = [];
  let covered = 0;
  for (const node of nodes.values()) {
    const { at, track } = node[0];
    const contacts: Land[] = [];
    queryBoundsIndex(
      index,
      pointBounds([at]),
      0,
      (land) => {
        if (land.layers.includes(track.layer) && insidePolygon(at, land.shape, spend))
          contacts.push(land);
      },
      spend,
    );
    if (contacts.length > 1 || (contacts.length && contacts[0].netId !== track.netId)) continue;
    let land = contacts[0],
      approaches = node;
    if (!land) {
      if (
        !targets.has('track_end') ||
        node.length !== 2 ||
        node[0].track.width === node[1].track.width
      )
        continue;
      const [wide, thin] = node[0].track.width > node[1].track.width ? node : [node[1], node[0]];
      // A perpendicular exit still leaves the larger end cap. Account for
      // roundoff in subtracting translated coordinates and taking the dot
      // product. The common endpoint above must still match exactly.
      const wx = wide.to.x - at.x,
        wy = wide.to.y - at.y;
      const tx = thin.to.x - at.x,
        ty = thin.to.y - at.y;
      const scale = Math.max(Math.abs(at.x), Math.abs(at.y), length(wide), length(thin));
      const roundoff =
        8 * Number.EPSILON * scale * (Math.abs(wx) + Math.abs(wy) + Math.abs(tx) + Math.abs(ty));
      if (wx * tx + wy * ty > roundoff) continue;
      const size = wide.track.width;
      land = {
        ...pointBounds([at], size / 2),
        id: wide.track.id,
        type: 'track_end',
        netId: track.netId,
        layers: [track.layer],
        size,
        locked: !!wide.track.locked,
        round: true,
        shape: { outer: circlePolygon(at, size / 2), holes: [] },
      };
      approaches = [thin];
    }
    const params = owners ? owners.get(land.id) : settings;
    if (
      !params ||
      !targets.has(land.type) ||
      !land.size ||
      (!owners && land.locked) ||
      (roundOnly && !land.round)
    )
      continue;
    for (const approach of approaches) {
      if (!owners && approach.track.locked) continue;
      const next = params.allowTwoSegments
        ? nodes.get(joint(approach.track, approach.to))
        : undefined;
      let continuation =
        next?.length === 2 ? next.find((e) => e.track !== approach.track) : undefined;
      if (continuation)
        queryBoundsIndex(
          index,
          pointBounds([approach.to]),
          0,
          (other) => {
            if (
              other.layers.includes(track.layer) &&
              insidePolygon(approach.to, other.shape, spend)
            )
              continuation = undefined;
          },
          spend,
        );
      const site = taper(approach, land, params, index, spend, continuation);
      if (!site) continue;
      let solid = false;
      queryBoundsIndex(
        pours,
        pointBounds([site.root]),
        0,
        (piece) => {
          if (!solid && piece.netId === track.netId && piece.layer === track.layer)
            solid = coveredByPour(piece.shape, site, approach.track.width / 2, spend);
        },
        spend,
      );
      if (solid) covered++;
      else sites.push(site);
    }
  }
  return { sites, covered };
}
