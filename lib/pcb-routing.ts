import type { Point } from './circuit';
import {
  requireSupportedPCBCopper,
  type BoardLine,
  type CopperLayer,
  type Footprint,
  type Pad,
  type PCB,
} from './pcb';
import { pcbPadCopperClearance } from './pcb-zone-settings';
import { isOwnedProjectNode } from './immutable-project';
import { padCopperLayers } from './pcb-connectivity';
import {
  footprintPoint,
  padDrillLine,
  padDrillPosition,
  padPosition,
  routePoints,
} from './pcb-layout';
import { pcbArc, transformPCBGraphic } from './pcb-geometry';
import { pcbGeometry, pcbSegmentDistance } from './pcb-geometry-kernel';
import { pcbDimensionStrokes } from './pcb-routing-artwork';
import { borrowPCBPadOutline } from './pcb-pad-contour';
import {
  boardPolygons,
  graphicVertices,
  offsetPolygons,
  worldZones,
  type Polygon,
} from './pcb-polygons';
import {
  insidePolygon,
  makeBoundsIndex,
  polygonEdges,
  squaredDistance,
  type BoundsIndex,
} from './pcb-collision';

export type RoutingOptions = {
  layer: CopperLayer;
  netId: string | null;
  width: number;
  clearance: number;
  /** Tracks, vias and pad placement use their respective keepout rules. */
  obstacleType?: 'track' | 'via' | 'pad';
  /** Preserve an exact width captured from an existing validated track. */
  allowInheritedWidth?: boolean;
  /** Disable automatic detours for manually placed, collision-checked routing. */
  walkAround?: boolean;
};
export type RouteResult = { points: Point[]; blocked: boolean; message: string };
type Obstacle = {
  polygon?: Polygon;
  edges: [Point, Point][];
  cornerBounds: CornerBounds;
  corners?: Point[];
  radius: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};
type Bounds = Pick<Obstacle, 'minX' | 'minY' | 'maxX' | 'maxY'>;
type CornerBounds = Bounds & {
  minSum: number;
  maxSum: number;
  minDifference: number;
  maxDifference: number;
};
type ObstacleTree = BoundsIndex<Obstacle>;
type CheckedSegment = {
  station: symbol;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ok: boolean;
  work: number;
};
type RouteBoundary = {
  boundary: Polygon[];
  boundaryEdges: [Point, Point][];
  edgeCount: number;
  kernel?: ReturnType<NonNullable<typeof pcbGeometry>['outline']>;
};
type PreparedRouter = RouteBoundary & {
  obstacles: readonly Obstacle[];
  tree?: ObstacleTree;
  sources?: WeakSet<object>;
  vertices: number;
  edgeMargin: number;
  boundaryNodes?: Point[];
  identity: symbol;
};
/** One gesture owns a complete stationary index per clearance setting.
 * Each dynamic router indexes only the moved geometry and discards it with the pose. */
type PCBRouterSession = {
  prepared: Map<string, PreparedRouter>;
  segments: Map<number, CheckedSegment>;
  outlines: Map<string, RouteBoundary>;
  identities: WeakMap<object, number>;
  nextIdentity: number;
};
export function createPCBRouterSession(): PCBRouterSession {
  return {
    prepared: new Map(),
    segments: new Map(),
    outlines: new Map(),
    identities: new WeakMap(),
    nextIdentity: 1,
  };
}
const safety = 0.002;

// Bound all stationary segment results in a single gesture to 32,768 slots.
// The hash just selects a slot. Even a sub-nanometre change or replacement of
// the stationary geometry requires an exact check before a result can be used.
function segmentSlot(a: Point, b: Point) {
  const hash =
    Math.imul(Math.round(a.x * 1e6), 0x1e35a7bd) ^
    Math.imul(Math.round(a.y * 1e6), 0x9e3779b1) ^
    Math.imul(Math.round(b.x * 1e6), 0x7f4a7c15) ^
    Math.imul(Math.round(b.y * 1e6), 0x43f34219);
  return (hash ^ (hash >>> 16)) & 0x7fff;
}

// A polygon's bounding box often covers a segment even when most of its
// individual edges are distant. Keep a rounding fringe and charge every edge.
function tooClose(a: Point, b: Point, c: Point, d: Point, margin: number) {
  const reach = margin + 0.000002;
  if (
    Math.max(a.x, b.x) + reach < Math.min(c.x, d.x) ||
    Math.max(c.x, d.x) + reach < Math.min(a.x, b.x) ||
    Math.max(a.y, b.y) + reach < Math.min(c.y, d.y) ||
    Math.max(c.y, d.y) + reach < Math.min(a.y, b.y)
  )
    return false;
  return pcbSegmentDistance(a, b, c, d) < margin ** 2;
}

function outlineIdentity(session: PCBRouterSession, board: PCB) {
  const id = (value: object) => {
    let saved = session.identities.get(value);
    if (saved === undefined) session.identities.set(value, (saved = session.nextIdentity++));
    return saved;
  };
  let key = '';
  for (const graphic of board.graphics)
    if (graphic.layer === 'Edge.Cuts') {
      if (!isOwnedProjectNode(graphic)) return;
      key += `g${id(graphic)};`;
    }
  for (const footprint of board.footprints) {
    let edges = '';
    for (const graphic of footprint.graphics)
      if (graphic.layer === 'Edge.Cuts') {
        if (!isOwnedProjectNode(graphic)) return;
        edges += `g${id(graphic)};`;
      }
    if (edges)
      key += `@${footprint.x},${footprint.y},${footprint.rotation},${footprint.side}:${edges}`;
  }
  return key;
}

function boardOutline(board: PCB, session?: PCBRouterSession): RouteBoundary {
  const key = session && outlineIdentity(session, board);
  const saved = key === undefined ? undefined : session?.outlines.get(key);
  if (saved) return saved;
  const boundary = boardPolygons(board);
  let edgeCount = 0;
  for (const shape of boundary) {
    edgeCount += shape.outer.length;
    for (const hole of shape.holes) edgeCount += hole.length;
  }
  if (edgeCount > 120_000) throw new Error(limitMessage);
  // The margin is supplied at query time. Layers and widths in the same
  // gesture can use one exact board snapshot, including footprint cutouts.
  const kernel = pcbGeometry?.outline(boundary);
  const boundaryEdges = kernel ? [] : boundary.flatMap(polygonEdges);
  const result = { boundary, boundaryEdges, edgeCount, kernel };
  if (key !== undefined) session?.outlines.set(key, result);
  return result;
}
const blockedMessage =
  'Route blocked. Move around the obstacle or reduce the track width or clearance.';
const limitMessage =
  'Routing exceeds the geometry limit. Use shorter waypoints or simplify the board.';
const workLimit = 2_000_000;
const counters = new WeakSet<() => void>();

/** Only these counters can consume a whole run of visits in one call.
 * Arbitrary callbacks may stop at any vertex and must run individually. */
export function createPCBRouteBudget(message: string) {
  let work = 0;
  const spend = (units = 1) => {
    work += units;
    if (work > workLimit) throw new Error(message);
  };
  counters.add(spend);
  return {
    spend,
    reset() {
      work = 0;
    },
  };
}

function length(points: Point[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++)
    total += Math.sqrt(squaredDistance(points[i - 1], points[i]));
  return total;
}
const octileDistance = (a: Point, b: Point) => {
  const dx = Math.abs(a.x - b.x),
    dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
};
const overlaps = (a: Bounds, b: Bounds) =>
  a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;

/** Unexpanded H/V/45 support planes. The same translation applies to every
 * value on one axis, so take the extrema before applying the routing margin. */
function supportBounds(points: Point[]): CornerBounds {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    minSum = Infinity,
    maxSum = -Infinity,
    minDifference = Infinity,
    maxDifference = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
    minSum = Math.min(minSum, point.x + point.y);
    maxSum = Math.max(maxSum, point.x + point.y);
    minDifference = Math.min(minDifference, point.x - point.y);
    maxDifference = Math.max(maxDifference, point.x - point.y);
  }
  return { minX, minY, maxX, maxY, minSum, maxSum, minDifference, maxDifference };
}

// Keep only the geometry of the private, frozen solid outline. A changed
// width, net, layer, clearance or drill must still run its own routing rules.
const padProfiles = new WeakMap<Polygon, { bounds: CornerBounds; edges: Obstacle['edges'] }>();
export function preparePCBRouterPad(footprint: Footprint, pad: Pad) {
  const outline = borrowPCBPadOutline(footprint, pad);
  if (
    !padProfiles.has(outline) &&
    isOwnedProjectNode(footprint) &&
    isOwnedProjectNode(pad) &&
    footprint.pads.includes(pad) &&
    outline.outer.length + outline.holes.reduce((n, ring) => n + ring.length, 0) <= 120000
  ) {
    padProfiles.set(outline, {
      bounds: supportBounds(outline.outer),
      edges: polygonEdges(outline),
    });
  }
  return outline;
}

function obstacleCorners(bounds: CornerBounds): Point[] {
  let ring = [
    { x: bounds.minX - safety, y: bounds.minY - safety },
    { x: bounds.maxX + safety, y: bounds.minY - safety },
    { x: bounds.maxX + safety, y: bounds.maxY + safety },
    { x: bounds.minX - safety, y: bounds.maxY + safety },
  ];
  for (const [x, y, limit] of [
    [1, 1, bounds.maxSum],
    [-1, -1, -bounds.minSum],
    [1, -1, bounds.maxDifference],
    [-1, 1, -bounds.minDifference],
  ]) {
    const result: Point[] = [];
    const distance = (p: Point) => x * p.x + y * p.y - limit;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length],
        da = distance(a),
        db = distance(b);
      if (da <= 0) result.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    ring = result;
  }
  return ring;
}

function obstacleTree(items: Obstacle[]) {
  // Index construction sorts in place. Preserve scan order for detour ties.
  if (items.length) return makeBoundsIndex(items.slice());
}

// The balanced index splits at the median. Visit the right branch first to
// preserve the first hit and its work charge without a stack per segment.
function visitTree(
  node: ObstacleTree,
  bounds: Bounds,
  visit: (obstacle: Obstacle) => boolean,
  spend: () => void,
): boolean {
  spend();
  if (!overlaps(bounds, node)) return true;
  if (!node.items)
    return (
      visitTree(node.right!, bounds, visit, spend) && visitTree(node.left!, bounds, visit, spend)
    );
  for (const obstacle of node.items) {
    spend();
    if (overlaps(bounds, obstacle) && !visit(obstacle)) return false;
  }
  return true;
}

/** Extra escape points for concave filled obstacles and their free holes.
 * These are only bounded search hints; the original polygon remains authoritative.
 * Complex or acute passages can still require shorter explicit waypoints.
 */
function polygonDetourNodes(
  obstacles: Obstacle[],
  bounds: Bounds,
  clear: (points: Point[]) => boolean,
  spend: () => void,
): Point[] {
  const nodes: Point[] = [],
    seen = new Set<string>();
  let seeds = 0;
  for (const obstacle of obstacles) {
    const polygon = obstacle.polygon;
    if (!polygon) continue;
    const rings = [...polygon.holes, polygon.outer].map((source) => {
      const ring: Point[] = [];
      for (const point of source) {
        spend();
        if (!ring.length || squaredDistance(ring[ring.length - 1], point) > 1e-18) ring.push(point);
      }
      if (ring.length > 1 && squaredDistance(ring[0], ring[ring.length - 1]) <= 1e-18) ring.pop();
      return ring;
    });
    if (!polygon.holes.length) {
      let turn = 0,
        concave = false;
      const ring = rings[0];
      for (let i = 0; i < ring.length; i++) {
        spend();
        const a = ring[(i + ring.length - 1) % ring.length],
          b = ring[i],
          c = ring[(i + 1) % ring.length],
          cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if (
          Math.abs(cross) <=
          1e-8 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y)
        )
          continue;
        if (turn && Math.sign(cross) !== turn) {
          concave = true;
          break;
        }
        turn = Math.sign(cross);
      }
      if (!concave) continue;
    }
    const radius = obstacle.radius + safety;
    for (const ring of rings) {
      if (ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) {
        spend();
        const a = ring[(i + ring.length - 1) % ring.length],
          b = ring[i],
          c = ring[(i + 1) % ring.length],
          before = Math.hypot(b.x - a.x, b.y - a.y),
          after = Math.hypot(c.x - b.x, c.y - b.y);
        if (before <= 1e-9 || after <= 1e-9) continue;
        const ux = (b.x - a.x) / before,
          uy = (b.y - a.y) / before,
          vx = (c.x - b.x) / after,
          vy = (c.y - b.y) / after,
          cross = ux * vy - uy * vx;
        if (
          Math.abs(cross) <= 1e-8 ||
          b.x < bounds.minX - radius * 4 ||
          b.x > bounds.maxX + radius * 4 ||
          b.y < bounds.minY - radius * 4 ||
          b.y > bounds.maxY + radius * 4
        )
          continue;
        if (seeds++ >= 128) return nodes;
        for (const first of [-1, 1])
          for (const second of [-1, 1]) {
            spend();
            const ax = b.x - uy * radius * first,
              ay = b.y + ux * radius * first,
              bx = b.x - vy * radius * second,
              by = b.y + vx * radius * second,
              distance = ((bx - ax) * vy - (by - ay) * vx) / cross,
              point = {
                x: Number((ax + distance * ux).toFixed(6)),
                y: Number((ay + distance * uy).toFixed(6)),
              };
            if (
              !Number.isFinite(point.x) ||
              !Number.isFinite(point.y) ||
              Math.abs(point.x) > 100000 ||
              Math.abs(point.y) > 100000 ||
              squaredDistance(point, b) > (radius * 4) ** 2 ||
              point.x < bounds.minX ||
              point.x > bounds.maxX ||
              point.y < bounds.minY ||
              point.y > bounds.maxY
            )
              continue;
            const key = `${point.x},${point.y}`;
            if (seen.has(key) || !clear([point])) continue;
            nodes.push(point);
            seen.add(key);
            if (nodes.length >= 64) return nodes;
          }
      }
    }
  }
  return nodes;
}

const compact = (points: Point[]) => {
  const result: Point[] = [];
  for (const p of points) {
    if (result.length && squaredDistance(result[result.length - 1], p) < 1e-12) continue;
    while (result.length > 1) {
      const a = result[result.length - 2],
        b = result[result.length - 1];
      if (
        Math.abs((b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x)) > 1e-7 ||
        (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) < 0
      )
        break;
      result.pop();
    }
    result.push(p);
  }
  return result;
};

/** Immutable, layer-aware routing geometry with optional Walk Around detours.
 * Existing copper never moves. Both previews and commits use these same checks.
 * A gesture prepares its stationary geometry once per clearance setting. */
export function createPCBRouter(
  board: PCB,
  options: RoutingOptions,
  session?: PCBRouterSession,
  reuseStation = false,
) {
  requireSupportedPCBCopper(board, 'Checked routing');
  if (board.tuningPatterns?.length)
    throw new Error('Checked routing is unavailable on boards with native tuning patterns.');
  const {
    layer,
    netId,
    width,
    clearance,
    obstacleType = 'track',
    allowInheritedWidth = false,
    walkAround = true,
  } = options;
  if (
    !board.layers.some((value) => value === layer) ||
    (!(obstacleType === 'pad' && netId === null) && !board.nets.some((n) => n.id === netId)) ||
    !Number.isFinite(width) ||
    (obstacleType === 'pad'
      ? width < 0
      : obstacleType === 'via' || allowInheritedWidth
        ? width <= 0
        : width < 0.05) ||
    width > (obstacleType === 'pad' || allowInheritedWidth ? 1000 : 20) ||
    !Number.isFinite(clearance) ||
    clearance < 0.05 ||
    clearance > 20
  )
    throw new Error('Choose a valid copper layer, net, track width and clearance before routing.');
  const margin = width / 2 + clearance + safety;
  // Local pad clearances can distinguish two settings with the same margin.
  const routingKey = JSON.stringify([layer, netId, width, clearance, obstacleType, board.layers]);
  const preparedStation = reuseStation ? session?.prepared.get(routingKey) : undefined;
  if (reuseStation && !preparedStation)
    throw new Error('Router station is not prepared for this clearance.');
  const obstacles: Obstacle[] = [];
  const sources = session && !preparedStation ? new WeakSet<object>() : undefined;
  let vertices = preparedStation?.vertices ?? 0;
  let edgeTolerance = 0;
  let edgeCuts = false;
  const add = (source: object, points: Point[], radius: number, polygon?: Polygon) => {
    vertices += points.length + (polygon?.holes.reduce((n, h) => n + h.length, 0) ?? 0);
    if (vertices > 120000) throw new Error(limitMessage);
    if (!points.length) return;
    if (preparedStation?.sources?.has(source))
      throw new Error('Dynamic routing included a stationary record.');
    if (sources && isOwnedProjectNode(source)) sources.add(source);
    const r = radius + margin;
    const profile = polygon && points === polygon.outer ? padProfiles.get(polygon) : undefined;
    const planes = profile?.bounds ?? supportBounds(points);
    const bounds = {
      minX: planes.minX - r,
      minY: planes.minY - r,
      maxX: planes.maxX + r,
      maxY: planes.maxY + r,
    };
    const diagonal = (r + safety) * Math.SQRT2;
    obstacles.push({
      ...bounds,
      polygon,
      radius: r,
      cornerBounds: {
        ...bounds,
        minSum: planes.minSum - diagonal,
        maxSum: planes.maxSum + diagonal,
        minDifference: planes.minDifference - diagonal,
        maxDifference: planes.maxDifference + diagonal,
      },
      edges: polygon
        ? (profile?.edges ?? polygonEdges(polygon))
        : points.length <= 2
          ? [[points[0], points[points.length - 1]]]
          : points.slice(1).map((p, i) => [points[i], p]),
    });
  };
  const contributeGraphic = (source: object, graphic: BoardLine) => {
    if (graphic.layer !== layer && graphic.layer !== 'Edge.Cuts') return;
    if (graphic.layer === 'Edge.Cuts') edgeCuts = true;
    if (graphic.kind === 'text') return;
    if (graphic.kind === 'dimension') {
      if (graphic.layer === layer)
        for (const stroke of pcbDimensionStrokes(graphic))
          add(source, [stroke.start, stroke.end], stroke.width / 2);
      return;
    }
    const points = graphicVertices(graphic);
    const arc = graphic.kind === 'arc' ? pcbArc(graphic) : null;
    const tolerance =
      graphic.kind === 'circle'
        ? Math.sqrt(squaredDistance(graphic.start, graphic.end)) *
          (1 - Math.cos(Math.PI / points.length))
        : arc
          ? arc.radius * (1 - Math.cos(Math.abs(arc.delta) / (2 * (points.length - 1))))
          : 0;
    if (graphic.layer === 'Edge.Cuts') {
      edgeTolerance = Math.max(edgeTolerance, tolerance);
      return;
    }
    if (graphic.fill && (graphic.kind === 'polygon' || graphic.kind === 'circle'))
      add(source, points, graphic.width / 2 + tolerance, { outer: points, holes: [] });
    else
      add(
        source,
        graphic.kind === 'polygon' || graphic.kind === 'circle' ? [...points, points[0]] : points,
        graphic.width / 2 + tolerance,
      );
  };
  for (const footprint of board.footprints)
    for (const pad of footprint.pads) {
      if (
        (netId === null || pad.netId !== netId) &&
        padCopperLayers(board, footprint, pad).includes(layer)
      ) {
        const extraClearance = Math.max(
          0,
          (pcbPadCopperClearance(footprint, pad) ?? 0) - clearance,
        );
        if (pad.shape === 'circle')
          add(footprint, [padPosition(footprint, pad)], pad.size.x / 2 + extraClearance);
        else {
          const shape = preparePCBRouterPad(footprint, pad);
          const radius =
            Math.min(pad.size.x, pad.size.y) *
            (pad.shape === 'oval'
              ? 0.5
              : pad.shape === 'roundrect'
                ? (pad.roundrectRatio ?? 0)
                : 0);
          // Cover the maximum sagitta of padPolygon's 9-point quarter arcs.
          add(
            footprint,
            shape.outer,
            radius * (1 - Math.cos(Math.PI / 32)) + extraClearance,
            shape,
          );
        }
      }
      // A plated same-net pad is a legal routing anchor, including its center.
      if (pad.drill && (netId === null || pad.netId !== netId || pad.type === 'np_thru_hole'))
        add(
          footprint,
          pad.drillSlot ? padDrillLine(footprint, pad) : [padDrillPosition(footprint, pad)],
          pad.drill / 2,
        );
    }
  for (const track of board.tracks)
    if (track.layer === layer && track.netId !== netId)
      add(track, [track.start, track.end], track.width / 2);
  for (const via of board.vias) if (via.netId !== netId) add(via, [via], via.diameter / 2);
  // New tracks invalidate saved pours; only explicit track keepouts block routing.
  for (const zone of worldZones(board)) {
    if (zone.layer !== layer) continue;
    if (
      zone.keepout?.[obstacleType === 'pad' ? 'pads' : obstacleType === 'via' ? 'vias' : 'tracks']
    ) {
      const shape = { outer: zone.outline, holes: zone.holes ?? [] };
      add(zone, shape.outer, 0, shape);
    }
  }
  for (const graphic of board.graphics) contributeGraphic(graphic, graphic);
  for (const footprint of board.footprints) {
    const point = (p: Point) => footprintPoint(footprint, p);
    for (const graphic of footprint.graphics) {
      if (graphic.layer !== layer && graphic.layer !== 'Edge.Cuts') continue;
      if (graphic.kind === 'dimension' && graphic.dimension && graphic.layer.endsWith('.Cu')) {
        // Match local artwork strokes before rounding transformed endpoints.
        for (const stroke of pcbDimensionStrokes(graphic))
          contributeGraphic(footprint, transformPCBGraphic(stroke, point));
      } else contributeGraphic(footprint, transformPCBGraphic(graphic, point));
    }
  }
  // No outline permits early layout work. An existing broken outline fails closed.
  if (preparedStation && edgeCuts)
    throw new Error('Dynamic routing cannot change the board outline.');
  const outline = preparedStation ?? (edgeCuts ? boardOutline(board, session) : undefined);
  const boundary = outline?.boundary ?? [];
  const edgeMargin = preparedStation?.edgeMargin ?? margin + edgeTolerance;
  const boundaryEdges = outline?.boundaryEdges ?? [];
  const edgeCount = outline?.edgeCount ?? 0;
  if (!preparedStation) vertices += edgeCount;
  if (vertices > 120000) throw new Error(limitMessage);

  const tree = obstacleTree(obstacles);
  const base: PreparedRouter = preparedStation ?? {
    obstacles,
    tree,
    sources,
    vertices,
    edgeMargin,
    boundary,
    boundaryEdges,
    edgeCount,
    kernel: outline?.kernel,
    identity: Symbol(),
  };
  if (session && !preparedStation) session.prepared.set(routingKey, base);
  const dynamicTree = preparedStation ? tree : undefined;
  function visitObstacles(
    bounds: Bounds,
    visit: (obstacle: Obstacle) => boolean,
    spend: () => void,
  ) {
    return (
      (!dynamicTree || visitTree(dynamicTree, bounds, visit, spend)) &&
      (!base.tree || visitTree(base.tree, bounds, visit, spend))
    );
  }

  // Direct paths need exact edges only. Keep successful offset hints scoped
  // to the same outline and clearance, never a previous preparation.
  const detourBoundaryNodes = () =>
    (base.boundaryNodes ??= boundary.length
      ? offsetPolygons(boundary, -edgeMargin - safety)
          .flatMap((p) => [p.outer, ...p.holes])
          .flat()
      : []);
  const detourCorners = (obstacle: Obstacle) =>
    (obstacle.corners ??= obstacleCorners(obstacle.cornerBounds));

  function checker(budget?: (units?: number) => void) {
    let work = 0;
    const individual = budget && !counters.has(budget);
    const spend = (units = 1) => {
      work += units;
      if (work > workLimit) throw new Error(limitMessage);
      budget?.(units);
    };
    const charge = (units: number) => {
      if (individual) {
        for (let i = 0; i < units; i++) spend();
      } else {
        // A gesture spanning multiple checks may run out before this router.
        // Charge its remaining visits before raising the local limit.
        const remaining = workLimit - work;
        if (units > remaining) {
          if (remaining) spend(remaining);
          throw new Error(limitMessage);
        }
        spend(units);
      }
    };
    const checkResult = (result: number) => {
      charge(Math.abs(result));
      return result > 0;
    };
    const segmentBounds = (a: Point, b: Point): Bounds => ({
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    });
    const hitsObstacle = (a: Point, b: Point) => (obstacle: Obstacle) => {
      if (
        obstacle.polygon &&
        (insidePolygon(a, obstacle.polygon, spend) || insidePolygon(b, obstacle.polygon, spend))
      )
        return false;
      for (const edge of obstacle.edges) {
        spend();
        if (tooClose(a, b, edge[0], edge[1], obstacle.radius)) return false;
      }
      return true;
    };
    const station = preparedStation?.identity;
    const cache = station && session?.segments;
    const inBoard = (p: Point) => {
      for (const shape of boundary) if (insidePolygon(p, shape, spend)) return true;
      return false;
    };
    const segmentClear = (a: Point, b: Point) => {
      // The first endpoint can reject a segment before the second is
      // examined. The exact work charge belongs to this direction only.
      const key = cache ? segmentSlot(a, b) : 0;
      const saved = cache?.get(key);
      if (
        !saved ||
        saved.station !== station ||
        saved.ax !== a.x ||
        saved.ay !== a.y ||
        saved.bx !== b.x ||
        saved.by !== b.y
      ) {
        const before = work;
        let ok = true;
        if (base.kernel) {
          ok = checkResult(base.kernel.segment(a, b, edgeMargin));
        } else if (boundary.length) {
          ok = inBoard(a) && inBoard(b);
          if (ok)
            for (const edge of boundaryEdges) {
              spend();
              if (tooClose(a, b, edge[0], edge[1], edgeMargin)) {
                ok = false;
                break;
              }
            }
        }
        if (
          ok &&
          base.tree &&
          !visitTree(base.tree, segmentBounds(a, b), hitsObstacle(a, b), spend)
        )
          ok = false;
        if (cache && station)
          cache.set(key, {
            station,
            ax: a.x,
            ay: a.y,
            bx: b.x,
            by: b.y,
            ok,
            work: work - before,
          });
        if (!ok) return false;
      } else {
        charge(saved.work);
        if (!saved.ok) return false;
      }
      if (!dynamicTree) return true;
      const box = segmentBounds(a, b);
      return !overlaps(box, dynamicTree) || visitTree(dynamicTree, box, hitsObstacle(a, b), spend);
    };
    const clear = (points: Point[]) => {
      if (points.length === 1) return segmentClear(points[0], points[0]);
      for (let i = 1; i < points.length; i++)
        if (!segmentClear(points[i - 1], points[i])) return false;
      return true;
    };
    return { clear, spend, checkResult };
  }
  const invalidCoordinates = (points: Point[]) =>
    !points.length ||
    points.length > 15000 ||
    points.some(
      (p) =>
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        Math.abs(p.x) > 100000 ||
        Math.abs(p.y) > 100000,
    );
  function validate(points: Point[], budget?: () => void): string {
    if (invalidCoordinates(points)) return 'Routing coordinates are outside the supported range.';
    try {
      return checker(budget).clear(points) ? '' : blockedMessage;
    } catch (error) {
      return (error as Error).message;
    }
  }
  /** Check a convex swept centreline region, including obstacles wholly inside it.
   * The ordinary routing margin still applies around every boundary segment. */
  function validateRegion(points: Point[], budget?: () => void): string {
    if (invalidCoordinates(points)) return 'Routing coordinates are outside the supported range.';
    try {
      const { clear, spend, checkResult } = checker(budget);
      if (!clear(points.length > 2 ? points.concat(points[0]) : points)) return blockedMessage;
      if (points.length < 3) return '';
      const shape = { outer: points, holes: [] };
      const contained = ([a, b]: [Point, Point]) => {
        spend();
        return insidePolygon(a, shape, spend) || insidePolygon(b, shape, spend);
      };
      if (
        !visitObstacles(supportBounds(points), (obstacle) => !obstacle.edges.some(contained), spend)
      )
        return blockedMessage;
      // A complete board cutout can fit inside the sweep without touching its edges.
      if (base.kernel ? !checkResult(base.kernel.region(points)) : boundaryEdges.some(contained))
        return blockedMessage;
      return '';
    } catch (error) {
      return (error as Error).message;
    }
  }
  function route(
    start: Point,
    end: Point,
    mode: '45' | 'straight' = '45',
    flip = false,
    budget?: () => void,
    blockedHead: 'clip' | 'omit' = 'clip',
  ): RouteResult {
    const blocked = (message = blockedMessage): RouteResult => {
      const points = [start];
      // Stop the head at the first obstacle, leaving fixed waypoints untouched.
      if (message === blockedMessage && blockedHead === 'clip')
        try {
          const { clear } = checker(budget);
          if (clear([start])) {
            const desired = flip
              ? routePoints(end, start, mode).reverse()
              : routePoints(start, end, mode);
            for (const b of desired.slice(1)) {
              const a = points[points.length - 1];
              if (clear([a, b])) {
                points.push(b);
                continue;
              }
              let low = 0,
                high = 1;
              for (let i = 0; i < 18; i++) {
                const t = (low + high) / 2;
                if (clear([a, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }])) low = t;
                else high = t;
              }
              if (low > 0) points.push({ x: a.x + (b.x - a.x) * low, y: a.y + (b.y - a.y) * low });
              break;
            }
          }
        } catch {
          /* A complexity failure must never become an unchecked route. */
        }
      return { points, blocked: true, message };
    };
    if (![start.x, start.y, end.x, end.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 100000))
      return blocked('Routing coordinates are outside the supported range.');
    try {
      const { clear, spend } = checker(budget);
      if (!clear([start]) || !clear([end])) return blocked();
      const candidates = (a: Point, b: Point) => {
        const first = routePoints(a, b, mode),
          second = routePoints(b, a, mode).reverse();
        return flip ? [second, first] : [first, second];
      };
      for (const path of candidates(start, end))
        if (clear(path)) return { points: path, blocked: false, message: '' };
      if (mode === 'straight' || !walkAround) return blocked();

      // A bounded local visibility graph. Every edge is checked against ALL
      // obstacles, including objects outside the candidate window and hidden layers.
      const padding = Math.max(6, margin * 8);
      const minX = Math.min(start.x, end.x) - padding,
        maxX = Math.max(start.x, end.x) + padding,
        minY = Math.min(start.y, end.y) - padding,
        maxY = Math.max(start.y, end.y) + padding;
      const nearby = (preparedStation ? preparedStation.obstacles.concat(obstacles) : obstacles)
        .filter((o) => o.maxX >= minX && o.minX <= maxX && o.maxY >= minY && o.minY <= maxY)
        .sort((a, b) => {
          const score = (o: Obstacle) =>
            Math.sqrt(
              squaredDistance(start, { x: (o.minX + o.maxX) / 2, y: (o.minY + o.maxY) / 2 }),
            );
          return score(a) - score(b);
        })
        .slice(0, 56);
      const search = (obstacleCount: number, extraNodes: Point[] = []): Point[] | undefined => {
        const nodes = [start, end];
        const seen = new Set([`${start.x},${start.y}`, `${end.x},${end.y}`]);
        const addNode = (p: Point) => {
          const rounded = { x: Number(p.x.toFixed(6)), y: Number(p.y.toFixed(6)) };
          if (
            !Number.isFinite(rounded.x) ||
            !Number.isFinite(rounded.y) ||
            Math.abs(rounded.x) > 100000 ||
            Math.abs(rounded.y) > 100000
          )
            return;
          const key = `${rounded.x},${rounded.y}`;
          if (!seen.has(key) && clear([rounded])) {
            nodes.push(rounded);
            seen.add(key);
          }
        };
        for (const o of nearby.slice(0, obstacleCount))
          for (const p of detourCorners(o)) addNode(p);
        for (const p of detourBoundaryNodes()
          .filter((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY)
          .slice(0, 64))
          addNode(p);
        for (const point of extraNodes) addNode(point);
        const costs = nodes.map(() => Infinity),
          closed = new Set<number>();
        const previous = new Map<number, { from: number; path: Point[] }>();
        costs[0] = 0;
        for (let step = 0; step < nodes.length; step++) {
          let next = -1,
            score = Infinity;
          for (let i = 0; i < nodes.length; i++) {
            // Near-45-degree native spans have a per-edge angle tolerance.
            // Euclidean distance stays admissible across any number of them.
            const estimate = costs[i] + Math.sqrt(squaredDistance(nodes[i], end));
            if (!closed.has(i) && estimate < score) {
              next = i;
              score = estimate;
            }
          }
          if (next < 0) break;
          if (next === 1) {
            const parts: Point[][] = [];
            for (let at = 1; at !== 0;) {
              const edge = previous.get(at)!;
              parts.unshift(edge.path.slice(1));
              at = edge.from;
            }
            const points = compact([start, ...parts.flat()]);
            return points;
          }
          closed.add(next);
          for (let i = 1; i < nodes.length; i++) {
            spend();
            if (closed.has(i)) continue;
            // Avoid allocating two rounded path variants when even their travel
            // lower bound cannot improve this node's already checked arrival.
            if (
              costs[next] + Math.max(0, octileDistance(nodes[next], nodes[i]) - 0.00005) >=
              costs[i]
            )
              continue;
            for (const path of candidates(nodes[next], nodes[i])) {
              const cost = costs[next] + length(path);
              if (cost >= costs[i] || !clear(path)) continue;
              costs[i] = cost;
              previous.set(i, { from: next, path });
              break;
            }
          }
        }
      };
      // Dense local artwork need not enter every preview's graph. Grow to the
      // complete bounded candidate set only when the nearby search cannot pass.
      const first = search(32);
      if (first) return { points: first, blocked: false, message: '' };
      const extraNodes = polygonDetourNodes(nearby, { minX, minY, maxX, maxY }, clear, spend);
      if (nearby.length > 32 || extraNodes.length) {
        const points = search(56, extraNodes);
        if (points) return { points, blocked: false, message: '' };
      }
      return blocked();
    } catch (error) {
      return blocked((error as Error).message);
    }
  }
  /** Keep the requested spine on either side of a local obstruction. Unlike an
   * endpoint-only search, a hull walk rejoins that spine as soon as possible. */
  function walk(points: Point[], flip = false, budget?: () => void): RouteResult {
    const blocked = (message = blockedMessage): RouteResult => ({
      points: [],
      blocked: true,
      message,
    });
    if (invalidCoordinates(points))
      return blocked('Routing coordinates are outside the supported range.');
    try {
      const { clear, spend } = checker(budget);
      if (clear(points)) return { points, blocked: false, message: '' };
      if (!walkAround || !clear([points[0]]) || !clear([points.at(-1)!])) return blocked();
      const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
      const difference = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
      const rounded = (p: Point) => ({ x: Number(p.x.toFixed(6)), y: Number(p.y.toFixed(6)) });
      const queue = [{ points, depth: 0 }];
      const seen = new Set<string>();
      for (let attempt = 0; queue.length && attempt < 64; attempt++) {
        queue.sort((a, b) => length(a.points) - length(b.points));
        const current = queue.shift()!;
        if (clear(current.points)) return { points: current.points, blocked: false, message: '' };
        if (current.depth >= 32) continue;
        type Hit = {
          startIndex: number;
          endIndex: number;
          hull: Point[];
          entry: Point;
          exit: Point;
          first: number;
          last: number;
        };
        const interval = (hull: Point[]): Hit | undefined => {
          let entry: { index: number; point: Point; edge: number } | undefined;
          for (let index = 0; index < current.points.length - 1; index++) {
            const a = current.points[index],
              b = current.points[index + 1],
              direction = difference(b, a);
            let lower = 0,
              upper = 1,
              first = -1,
              last = -1,
              miss = false;
            for (let edgeIndex = 0; edgeIndex < hull.length; edgeIndex++) {
              spend();
              const origin = hull[edgeIndex],
                edge = difference(hull[(edgeIndex + 1) % hull.length], origin);
              const offset = cross(edge, difference(a, origin)),
                slope = cross(edge, direction);
              if (Math.abs(slope) < 1e-12) {
                if (offset < -1e-9) miss = true;
                continue;
              }
              const t = -offset / slope;
              if (slope > 0 && t > lower) {
                lower = t;
                first = edgeIndex;
              }
              if (slope < 0 && t < upper) {
                upper = t;
                last = edgeIndex;
              }
            }
            if (miss || lower > upper + 1e-9 || upper < -1e-9 || lower > 1 + 1e-9) continue;
            const at = (t: number) =>
              rounded({ x: a.x + direction.x * t, y: a.y + direction.y * t });
            if (!entry && lower > 1e-9 && lower < 1 && first >= 0)
              entry = { index, point: at(lower), edge: first };
            if (entry && upper < 1 - 1e-9 && upper >= -1e-9 && last >= 0)
              return {
                startIndex: entry.index,
                endIndex: index,
                hull,
                entry: entry.point,
                exit: at(Math.max(0, upper)),
                first: entry.edge,
                last,
              };
          }
        };
        let hit: Hit | undefined;
        for (let index = 0; index < current.points.length - 1 && !hit; index++) {
          const a = current.points[index],
            b = current.points[index + 1];
          if (clear([a, b])) continue;
          visitObstacles(
            {
              minX: Math.min(a.x, b.x),
              maxX: Math.max(a.x, b.x),
              minY: Math.min(a.y, b.y),
              maxY: Math.max(a.y, b.y),
            },
            (obstacle) => {
              const collides =
                Boolean(
                  obstacle.polygon &&
                  (insidePolygon(a, obstacle.polygon, spend) ||
                    insidePolygon(b, obstacle.polygon, spend)),
                ) ||
                obstacle.edges.some(([c, d]) => {
                  spend();
                  return pcbSegmentDistance(a, b, c, d) < obstacle.radius ** 2;
                });
              if (!collides) return true;
              const candidate = interval(detourCorners(obstacle));
              if (
                candidate &&
                (!hit ||
                  candidate.startIndex < hit.startIndex ||
                  (candidate.startIndex === hit.startIndex &&
                    squaredDistance(current.points[candidate.startIndex], candidate.entry) <
                      squaredDistance(current.points[hit.startIndex], hit.entry)))
              )
                hit = candidate;
              return true;
            },
            spend,
          );
        }
        if (!hit) continue;
        const { startIndex, endIndex, hull, entry, exit, first, last } = hit;
        for (const step of flip ? [-1, 1] : [1, -1]) {
          const arc = [entry];
          let vertex = step === 1 ? (first + 1) % hull.length : first;
          const end = step === 1 ? (last + 1) % hull.length : last;
          for (let count = 0; vertex !== end && count < hull.length; count++) {
            arc.push(rounded(hull[vertex]));
            vertex = (vertex + step + hull.length) % hull.length;
          }
          arc.push(exit);
          const candidate = compact([
            ...current.points.slice(0, startIndex + 1),
            ...arc,
            ...current.points.slice(endIndex + 1),
          ]);
          if (candidate.length > 15000) return blocked(limitMessage);
          const key = JSON.stringify(candidate);
          if (seen.has(key)) continue;
          seen.add(key);
          queue.push({ points: candidate, depth: current.depth + 1 });
        }
      }
      return points.length === 2
        ? route(points[0], points.at(-1)!, '45', flip, budget, 'omit')
        : blocked();
    } catch (error) {
      return blocked((error as Error).message);
    }
  }
  return { route, walk, validate, validateRegion };
}

/** Clearance index for records added beside a station prepared by createPCBRouter.
 * The supplied board must contain only the moved records; stationary copper stays
 * in the session index. Missing preparation throws. */
export function createDynamicPCBRouter(
  board: PCB,
  options: RoutingOptions,
  session: PCBRouterSession,
) {
  return createPCBRouter(board, options, session, true);
}
