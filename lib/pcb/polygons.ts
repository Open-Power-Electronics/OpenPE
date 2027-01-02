import Clipper from 'clipper-lib';
import type { Point } from '../circuit';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from '../project/immutable';
import type { BoardLine, BoardZone, Footprint, Pad, PCB } from './board';
import { clipPaths, offsetCopper, type ClipOptions } from './clipper';
import {
  edgeBounds,
  makeBoundsIndex,
  pointSegmentDistance,
  polygonEdges,
  queryBoundsIndex,
  segmentDistance,
  squaredDistance,
} from './collision';
import {
  pcbArc,
  pcbArcBoundsPoints,
  pcbBezierIsStationary,
  pcbBezierVertices,
  pcbCurvedPolygonPath,
  pcbGraphicPoints,
  pcbPadChamferEndpoints,
  pcbPadCorners,
  pcbPadTrapezoid,
  pcbRoundedRectArcs,
  pcbZoneCircle,
  transformPCBGraphic,
  transformPCBZone,
} from './geometry';
import { layoutKernel } from '../kernel/runtime';
import { footprintPoint, padDrillLine, padDrillPosition, padPosition, padRotation } from './layout';
import { nativeCustomPadAnchor, nativeCustomPadGraphics } from './native-custom-pad';
import { pcbPadCopperSections } from './padstack';
import { pcbZoneLayerActive } from './zone-settings';
import { type GeometryBounds, pointBounds } from '../point-bounds';
import { MAX_SAVED_PCB_FILL_VERTICES } from '../project/size-limits';

export type Polygon = { outer: Point[]; holes: Point[][] };

export const polygonResolution = 0.0001; // Millimetres per integer clipping coordinate.
const scale = 1 / polygonResolution;
const maxContourVertices = 20_000;
const integer = (points: Point[]) =>
  points.map((p) => ({ X: Math.round(p.x * scale), Y: Math.round(p.y * scale) }));
const decimal = (points: Clipper.Path) => points.map((p) => ({ x: p.X / scale, y: p.Y / scale }));
function oriented(points: Point[], positive = true) {
  const path = integer(points);
  return Clipper.Clipper.Orientation(path) === positive ? path : path.reverse();
}
const paths = (polygons: Polygon[]): Clipper.Paths =>
  polygons.flatMap((p) => [oriented(p.outer), ...p.holes.map((h) => oriented(h, false))]);
const fromRegions = (regions: Clipper.ExPolygons) =>
  regions.map((p) => ({
    outer: decimal(p.outer),
    holes: p.holes.map(decimal),
  }));
const fromTree = (tree: Clipper.PolyTree) => fromRegions(Clipper.JS.PolyTreeToExPolygons(tree));

function operation(
  subject: Polygon[],
  clip: Polygon[],
  type: Clipper.ClipType,
  options?: ClipOptions,
): Polygon[] {
  if (!subject.length) return [];
  return fromRegions(clipPaths(paths(subject), paths(clip), type, options));
}

/** Clip one Assembly display layer. Include every drill and edge, since even
 * a disjoint path may introduce a row that affects integer rounding. */
export function clipBoardSurface(
  kind: 'intersect' | 'subtract',
  layer: Polygon[],
  mask: Polygon[],
) {
  const operationType =
    kind === 'intersect' ? Clipper.ClipType.ctIntersection : Clipper.ClipType.ctDifference;
  return operation(layer, mask, operationType, { mode: 'surface' });
}

export const subtractPolygons = (a: Polygon[], b: Polygon[]) =>
  operation(a, b, Clipper.ClipType.ctDifference);
export const intersectPolygons = (a: Polygon[], b: Polygon[], strictlySimple = false) =>
  operation(a, b, Clipper.ClipType.ctIntersection, { strictlySimple });

/** DRC only. On the integer clipping grid, collapse a run strictly outside
 * the same side of the keepout window to its chord. The entire detour and
 * chord lie in that exterior half-plane, so the winding at every point of
 * the clip is unchanged. Orient BEFORE reducing, including negative holes.
 * No modified path escapes this intersection or reaches a saved pour. */
export function pourIntersectsKeepout(
  subject: Polygon,
  clip: Polygon[],
  bounds: GeometryBounds,
  edgeCount: number,
  spend: (count: number) => void,
) {
  const minX = Math.floor(bounds.minX * scale) - 2,
    maxX = Math.ceil(bounds.maxX * scale) + 2;
  const minY = Math.floor(bounds.minY * scale) - 2,
    maxY = Math.ceil(bounds.maxY * scale) + 2;
  const rings = paths([subject]);
  for (const ring of rings) {
    spend(ring.length);
    let before = 0,
      previous = 0,
      next = 0;
    for (const point of ring) {
      const side =
        (point.X < minX ? 1 : point.X > maxX ? 2 : 0) |
        (point.Y < minY ? 4 : point.Y > maxY ? 8 : 0);
      if (before & previous & side) next--;
      else before = previous;
      ring[next++] = point;
      previous = side;
    }
    ring.length = next;
    spend(next * edgeCount);
  }
  return clipPaths(rings, paths(clip), Clipper.ClipType.ctIntersection).length > 0;
}
/** Use positive overlap or a common edge to merge copper, keeping point contacts separate. */
export const unionCopperPolygons = (polygons: Polygon[]) =>
  operation(polygons, [], Clipper.ClipType.ctUnion, { strictlySimple: true });

function prepareOffset(polygons: Polygon[], arcTolerance: number, chamfer = false) {
  const engine = new Clipper.ClipperOffset(2, arcTolerance * scale);
  engine.AddPaths(
    paths(polygons),
    chamfer ? Clipper.JoinType.jtSquare : Clipper.JoinType.jtRound,
    Clipper.EndType.etClosedPolygon,
  );
  return engine;
}
export function offsetPolygons(
  polygons: Polygon[],
  amount: number,
  arcTolerance = 0.01,
): Polygon[] {
  if (!amount) return polygons;
  const tree = new Clipper.PolyTree();
  prepareOffset(polygons, arcTolerance).Execute(tree, amount * scale);
  return fromTree(tree);
}

function circleSideCount(radius: number): number {
  return Math.min(128, Math.max(24, Math.ceil(Math.PI * Math.sqrt(Math.max(radius, 0.01) / 0.01))));
}

// Share only the unit directions for bounded subdivisions. Every contour has
// its own points, with the original angle and coordinate evaluation order.
const circleDirections = new Map<number, Point[]>();
function unitCircle(count: number) {
  let directions = circleDirections.get(count);
  if (!directions) {
    directions = Array.from({ length: count }, (_, i) => ({
      x: Math.cos((i * Math.PI * 2) / count),
      y: Math.sin((i * Math.PI * 2) / count),
    }));
    circleDirections.set(count, directions);
  }
  return directions;
}

function boundedArcSegments(sweep: number, radius: number, tolerance: number): number {
  // The sagitta of one chord is 2r sin²(sweep / 4).
  if (!(radius > 0)) throw new Error('A circular contour has a degenerate radius.');
  const segmentAngle = 4 * Math.asin(Math.sqrt(Math.min(0.5, tolerance / (2 * radius))));
  const count = Math.ceil(Math.abs(sweep) / segmentAngle);
  if (!Number.isSafeInteger(count) || count >= maxContourVertices)
    throw new Error('Arc subdivision exceeds the contour vertex limit.');
  return Math.max(1, count);
}
export function circlePolygon(at: Point, radius: number, tolerance?: number): Point[] {
  const count =
    tolerance === undefined
      ? circleSideCount(radius)
      : Math.max(3, boundedArcSegments(2 * Math.PI, radius, tolerance));
  if (count <= 128)
    return unitCircle(count).map((direction) => ({
      x: at.x + radius * direction.x,
      y: at.y + radius * direction.y,
    }));
  return Array.from({ length: count }, (_, i) => ({
    x: at.x + radius * Math.cos((i * Math.PI * 2) / count),
    y: at.y + radius * Math.sin((i * Math.PI * 2) / count),
  }));
}
export function padDrillPolygon(footprint: Footprint, pad: Pad): Point[] {
  const radius = pad.drill! / 2;
  if (!pad.drillSlot) return circlePolygon(padDrillPosition(footprint, pad), radius);
  const [start, end] = padDrillLine(footprint, pad);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const steps = Math.ceil(circleSideCount(radius) / 2);
  return [end, start].flatMap((point, i) =>
    Array.from({ length: steps + 1 }, (_, j) => {
      const theta = angle + (i - 0.5 + j / steps) * Math.PI;
      return { x: point.x + radius * Math.cos(theta), y: point.y + radius * Math.sin(theta) };
    }),
  );
}
function strokedPath(
  points: Point[],
  width: number,
  closed: boolean,
  arcTolerance = 0.01,
): Polygon[] {
  if (points.length < 2 || width <= 0) return [];
  const engine = new Clipper.ClipperOffset(2, arcTolerance * scale),
    tree = new Clipper.PolyTree();
  engine.AddPath(
    integer(points),
    Clipper.JoinType.jtRound,
    closed ? Clipper.EndType.etClosedLine : Clipper.EndType.etOpenRound,
  );
  engine.Execute(tree, (width * scale) / 2);
  return fromTree(tree);
}
export function strokePolygon(points: Point[], width: number): Polygon[] {
  return strokedPath(points, width, false);
}
export function graphicVertices(g: BoardLine, curveTolerance?: number): Point[] {
  if (g.roundedRectRadius !== undefined) {
    const radius = g.roundedRectRadius;
    const count =
      curveTolerance === undefined
        ? Math.min(512, Math.max(8, Math.ceil((Math.PI / 2) * Math.sqrt(radius / 0.01))))
        : boundedArcSegments(Math.PI / 2, radius, curveTolerance);
    if (count * 4 + 4 > maxContourVertices)
      throw new Error('Rounded rectangle subdivision exceeds the contour vertex limit.');
    return pcbRoundedRectArcs(g).flatMap((arc) => {
      const angle = Math.atan2(arc.start.y - arc.center.y, arc.start.x - arc.center.x);
      const step = ((arc.clockwise ? 1 : -1) * Math.PI) / (2 * count);
      return [
        arc.start,
        ...Array.from({ length: count - 1 }, (_, index) => ({
          x: arc.center.x + radius * Math.cos(angle + step * (index + 1)),
          y: arc.center.y + radius * Math.sin(angle + step * (index + 1)),
        })),
        arc.end,
      ];
    });
  }
  if (g.kind === 'circle')
    return circlePolygon(
      g.start,
      Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y),
      curveTolerance,
    );
  const arcVertices = (segment: Pick<BoardLine, 'start' | 'mid' | 'end'>) => {
    const arc = pcbArc(segment);
    if (!arc) throw new Error('The board outline contains a degenerate arc.');
    const count =
      curveTolerance === undefined
        ? Math.min(512, Math.max(8, Math.ceil(Math.abs(arc.delta) * Math.sqrt(arc.radius / 0.01))))
        : boundedArcSegments(arc.delta, arc.radius, curveTolerance);
    return [
      segment.start,
      ...Array.from({ length: count - 1 }, (_, i) => ({
        x: arc.center.x + arc.radius * Math.cos(arc.start + (arc.delta * (i + 1)) / count),
        y: arc.center.y + arc.radius * Math.sin(arc.start + (arc.delta * (i + 1)) / count),
      })),
      segment.end,
    ];
  };
  if (g.kind === 'arc') return arcVertices(g);
  if (g.kind === 'curve') return pcbBezierVertices(g, curveTolerance);
  if (g.polygonArcs) {
    const vertices = [g.start, ...(g.points ?? []), g.end];
    const arcs = new Map(g.polygonArcs.map(({ vertex, mid }) => [vertex, mid]));
    const points: Point[] = [];
    for (let vertex = 0; vertex < vertices.length; vertex++) {
      const start = vertices[vertex];
      const mid = arcs.get(vertex);
      points.push(
        ...(mid ? arcVertices({ start, mid, end: vertices[vertex + 1] }).slice(0, -1) : [start]),
      );
      if (curveTolerance !== undefined && points.length > maxContourVertices)
        throw new Error('Arc subdivision exceeds the contour vertex limit.');
    }
    return points;
  }
  return [g.start, ...(g.points ?? []), g.end];
}
/** Native physical artwork includes both filled interiors and their stroke.
 * Text/dimensions have separate presentation paths; zero-width open artwork
 * contributes no physical area. Returned points never alias native records.
 */
export function graphicPolygons(g: BoardLine): Polygon[] {
  return boundedGraphicPolygons(g);
}

function boundedGraphicPolygons(g: BoardLine, curveTolerance?: number): Polygon[] {
  if (g.text || g.dimension || g.kind === 'point') return [];
  if (curveTolerance !== undefined && g.kind === 'circle') {
    const radius = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y);
    const outer = circlePolygon(g.start, radius + g.width / 2, curveTolerance);
    const holeRadius = radius - g.width / 2;
    return [
      {
        outer,
        holes:
          !g.fill && holeRadius > 0 ? [circlePolygon(g.start, holeRadius, curveTolerance)] : [],
      },
    ];
  }
  const points = graphicVertices(g, curveTolerance);
  const closed = g.kind === 'circle' || g.kind === 'polygon';
  if (!closed || !g.fill) return strokedPath(points, g.width, closed, curveTolerance);
  const interior = [{ outer: points.map((point) => ({ ...point })), holes: [] }];
  return g.width > 0 ? offsetPolygons(interior, g.width / 2, curveTolerance) : interior;
}

function previewRectangle(left: number, top: number, right: number, bottom: number): Polygon[] {
  return [
    {
      outer: [
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ],
      holes: [],
    },
  ];
}

/** Assembly-only surface. Explicit board edges always go through normal outline validation. */
export function modelBoardPolygons(board: PCB): Polygon[] {
  if (board.graphics.some((g) => g.layer === 'Edge.Cuts')) return boardPolygons(board);
  if (!board.footprints.length) return previewRectangle(-5, -5, 5, 5);

  // Measure placed geometry, not captions, schematic positions or remote footprint origins.
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  let hasCutouts = false;
  for (const footprint of board.footprints) {
    let measured = false;
    const include = ({ x, y }: Point, radius = 0) => {
      measured = true;
      minX = Math.min(minX, x - radius);
      minY = Math.min(minY, y - radius);
      maxX = Math.max(maxX, x + radius);
      maxY = Math.max(maxY, y + radius);
    };
    for (const pad of footprint.pads) {
      for (const section of pcbPadCopperSections(pad, board.layers))
        for (const polygon of displayPadPolygons(footprint, section.pad))
          for (const point of polygon.outer) include(point);
      if (pad.drill)
        for (const point of padDrillLine(footprint, pad)) include(point, pad.drill / 2);
    }
    for (const graphic of footprint.graphics) {
      if (graphic.layer === 'Edge.Cuts') hasCutouts = true;
      if (graphic.kind === 'text' || graphic.kind === 'dimension' || graphic.kind === 'point')
        continue;
      const world = transformPCBGraphic(graphic, (point) => footprintPoint(footprint, point));
      const points = world.kind === 'arc' ? pcbArcBoundsPoints(world) : pcbGraphicPoints(world);
      for (const point of points) include(point, graphic.width / 2);
    }
    if (!measured) include(footprint);
  }
  const margin = 0.5;
  const surface = previewRectangle(minX - margin, minY - margin, maxX + margin, maxY + margin);
  return hasCutouts ? subtractPolygons(surface, boardPolygons(board)) : surface;
}

/** Closed Edge.Cuts loops, including footprint cutouts. Never invent a board rectangle. */
export function boardPolygons(board: PCB): Polygon[] {
  return prepareBoardOutline(board).polygons;
}

export function pcbOutlineGraphics(board: PCB): BoardLine[] {
  return [
    ...board.graphics.filter((graphic) => graphic.layer === 'Edge.Cuts'),
    ...board.footprints.flatMap((footprint) =>
      footprint.graphics
        .filter((graphic) => graphic.layer === 'Edge.Cuts')
        .map((graphic) =>
          transformPCBGraphic(graphic, (point) => footprintPoint(footprint, point)),
        ),
    ),
  ];
}

/** Keep exact world-space primitives beside the validated polygon approximation. */
export function prepareBoardOutline(
  board: PCB,
  curveTolerance?: number,
): {
  edges: readonly Readonly<BoardLine>[];
  polygons: Polygon[];
  contours: Point[][];
} {
  const edges = pcbOutlineGraphics(board);
  if (!edges.length) throw new Error('Draw a closed board outline before previewing copper or 3D.');
  const contours = closedGraphicContours(edges, 'board outline', curveTolerance);
  const polygons = polygonsFromContours(contours);
  if (!polygons.length) throw new Error('The board outline does not enclose a positive area.');
  return { edges, polygons, contours };
}

/** CAM centre lines must form closed loops at the exported coordinates. */
export function prepareFabricationOutline(board: PCB, format: 'DXF' | 'Gerber') {
  const tolerance = 0.0005;
  const outline = prepareBoardOutline(board, tolerance);
  const edges = outline.edges.filter(
    (edge) => edge.kind !== 'curve' || !pcbBezierIsStationary(edge),
  );
  const endpointCounts = new Map<string, number>();
  for (const edge of edges) {
    if (edge.kind && edge.kind !== 'arc' && edge.kind !== 'curve') continue;
    const { start, end } = edge;
    if (!edge.kind && start.x === end.x && start.y === end.y)
      throw new Error('The board outline contains a zero-length line.');
    for (const { x, y } of [start, end]) {
      const key = `${x},${y}`;
      endpointCounts.set(key, (endpointCounts.get(key) ?? 0) + 1);
    }
  }
  if ([...endpointCounts.values()].some((count) => count !== 2))
    throw new Error(`${format} export requires exact joins between board outline endpoints.`);
  let operations = 0;
  prepareBoardOutlineBoundary(outline, tolerance, () => {
    if (++operations > 2_000_000)
      throw new Error('The board outline exceeds the topology check limit.');
  });
  return edges;
}

/** Check original contours independently of polygon repair and return their boundary for DRC. */
export function prepareBoardOutlineBoundary(
  outline: ReturnType<typeof prepareBoardOutline>,
  tolerance: number,
  spend: () => void,
) {
  const epsilon = 0.00001;
  const curved = outline.edges.some(
    (edge) =>
      edge.kind === 'curve' ||
      edge.kind === 'arc' ||
      edge.kind === 'circle' ||
      edge.roundedRectRadius !== undefined ||
      Boolean(edge.polygonArcs),
  );
  const precision = curved ? tolerance + polygonResolution : 0;
  const margin = Math.max(epsilon, 2 * precision);
  let order = 0;
  const edges = outline.contours.flatMap((contour, ring) => {
    const points = contour.filter((point, i) => !i || squaredDistance(point, contour[i - 1]) > 0);
    if (points.length > 1 && squaredDistance(points[0], points.at(-1)!) === 0) points.pop();
    if (points.length < 3) throw new Error('The board outline contains a degenerate contour.');
    return polygonEdges({ outer: points, holes: [] }).map((line, position) => ({
      line,
      ring,
      position,
      order: order++,
      size: points.length,
      ...edgeBounds(line),
    }));
  });
  const index = makeBoundsIndex([...edges]);
  const intersects = () =>
    new Error('The board outline intersects itself or another Edge.Cuts contour.');
  for (const edge of edges) {
    queryBoundsIndex(
      index,
      edge,
      margin,
      (other) => {
        if (other.order <= edge.order) return;
        if (edge.ring === other.ring) {
          const steps = other.position - edge.position;
          if (steps === 1 || steps === edge.size - 1) {
            const [previous, following] =
              steps === 1 ? [edge.line, other.line] : [other.line, edge.line];
            if (
              pointSegmentDistance(previous[0], ...following) === 0 ||
              pointSegmentDistance(following[1], ...previous) === 0
            )
              throw intersects();
            return;
          }
        }
        const distance = segmentDistance(...edge.line, ...other.line);
        if (distance < epsilon ** 2) throw intersects();
        if (precision && distance < margin ** 2)
          throw new Error(
            'The separation of nearby board edges cannot be resolved at the curved outline precision.',
          );
      },
      spend,
    );
  }
  return { index, precision };
}

/** Join open stroke endpoints; native circles and polygons are already closed. */
export function closedGraphicContours(
  edges: BoardLine[],
  context: string,
  curveTolerance?: number,
): Point[][] {
  if (edges.length > 5000) throw new Error(`The ${context} exceeds the graphic limit.`);
  const loops: Point[][] = [],
    segments: Point[][] = [];
  let vertexCount = 0;
  for (const g of edges) {
    if (g.kind === 'text' || g.kind === 'dimension')
      throw new Error(`Unsupported ${context} geometry.`);
    const pts = graphicVertices(g, curveTolerance);
    // KiCad retains point-sized curves in native records but adds no material edge.
    if (g.kind === 'curve' && pts.length === 2 && squaredDistance(pts[0], pts[1]) === 0) continue;
    vertexCount += pts.length;
    if (vertexCount > maxContourVertices)
      throw new Error(`The ${context} exceeds the geometry limit.`);
    if (g.kind === 'circle' || g.kind === 'polygon') loops.push(pts);
    else segments.push(pts);
  }
  const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.00011;
  while (segments.length) {
    const loop = segments.shift()!;
    while (!same(loop[0], loop[loop.length - 1])) {
      const end = loop[loop.length - 1];
      const matching = segments
        .map((s, i) => (same(s[0], end) || same(s[s.length - 1], end) ? i : -1))
        .filter((i) => i >= 0);
      if (matching.length !== 1)
        throw new Error(`The ${context} is open or ambiguous. Join its endpoints.`);
      const next = segments.splice(matching[0], 1)[0];
      loop.push(...(same(next[0], end) ? next : next.reverse()).slice(1));
    }
    loops.push(loop.slice(0, -1));
  }
  return loops;
}

/** Even-odd nesting preserves cutouts and independent solid contours. */
export function polygonsFromContours(loops: Point[][]): Polygon[] {
  const engine = new Clipper.Clipper(),
    tree = new Clipper.PolyTree();
  engine.AddPaths(loops.map(integer), Clipper.PolyType.ptSubject, true);
  engine.Execute(
    Clipper.ClipType.ctUnion,
    tree,
    Clipper.PolyFillType.pftEvenOdd,
    Clipper.PolyFillType.pftEvenOdd,
  );
  return fromTree(tree);
}
const padCornerSegments = 8;
const padCornerStep = Math.PI / 2 / padCornerSegments;
const padCornerDirections = pcbPadCorners.map((_, i) => {
  const start = Math.PI + (i * Math.PI) / 2;
  return Array.from({ length: padCornerSegments + 1 }, (_, j) => ({
    x: Math.cos(start + j * padCornerStep),
    y: Math.sin(start + j * padCornerStep),
  }));
});

function padCornerRadius(p: Pad): number {
  const side = Math.min(p.size.x, p.size.y);
  if (p.shape === 'oval') return side / 2;
  if (p.shape === 'roundrect') return side * (p.roundrectRatio ?? 0);
  return 0;
}

export function padCornerChordLoss(pad: Pad) {
  return padCornerRadius(pad) * (1 - Math.cos(padCornerStep / 2));
}

/** Error bounds for the regular pad and drill contours used by PCB inspection. */
export function pcbPadCopperPolygonTolerance(pad: Pad): number {
  const sagitta = (radius: number, sides: number) => radius * (1 - Math.cos(Math.PI / sides));
  const radius = pad.size.x / 2;
  const outline = pad.outline
    ? 0
    : pad.shape === 'circle'
      ? sagitta(radius, circleSideCount(radius))
      : padCornerChordLoss(pad);
  const bore = (pad.drill ?? 0) / 2;
  return outline + (bore ? sagitta(bore, circleSideCount(bore)) : 0);
}

export function padPolygon(f: Footprint, p: Pad): Polygon {
  const w = p.size.x,
    h = p.size.y;
  let local: Point[];
  if (p.outline) local = p.outline;
  else if (p.shape === 'trapezoid') local = pcbPadTrapezoid(p);
  else if (p.shape === 'circle') local = circlePolygon({ x: 0, y: 0 }, w / 2);
  else {
    const radius = padCornerRadius(p);
    local = pcbPadCorners.flatMap((c, i) => {
      const cut = p.chamfer?.includes(c.name) ? Math.min(w, h) * (p.chamferRatio ?? 0) : 0;
      if (p.chamfer?.includes(c.name))
        return cut
          ? pcbPadChamferEndpoints(c, p.size, cut)
          : [{ x: (c.x * w) / 2, y: (c.y * h) / 2 }];
      if (!radius) return [{ x: (c.x * w) / 2, y: (c.y * h) / 2 }];
      return padCornerDirections[i].map((direction) => ({
        x: c.x * (w / 2 - radius) + radius * direction.x,
        y: c.y * (h / 2 - radius) + radius * direction.y,
      }));
    });
    if (p.chamfer?.length)
      local = local.filter((point, i) => {
        const previous = local[(i + local.length - 1) % local.length];
        return point.x !== previous.x || point.y !== previous.y;
      });
  }
  return worldPadPolygon(f, p, local);
}

// Tangents enclose the rounded corners without moving the straight edges
// out by the arc approximation error, which can close a narrow channel.
export function simplePadClearance(f: Footprint, p: Pad, gap: number): Polygon {
  const r = padCornerRadius(p);
  const expanded = (r + gap + 4 * polygonResolution) / Math.cos(padCornerStep / 2);
  const local = pcbPadCorners.flatMap((c, i) =>
    Array.from({ length: padCornerSegments }, (_, j) => {
      const angle = Math.PI + (i * Math.PI) / 2 + (j + 0.5) * padCornerStep;
      return {
        x: c.x * (p.size.x / 2 - r) + expanded * Math.cos(angle),
        y: c.y * (p.size.y / 2 - r) + expanded * Math.sin(angle),
      };
    }),
  );
  return worldPadPolygon(f, p, local);
}

function worldPadPolygon(f: Footprint, p: Pad, local: Point[]): Polygon {
  const at = padPosition(f, p),
    radians = (-padRotation(f, p) * Math.PI) / 180,
    cos = Math.cos(radians),
    sin = Math.sin(radians);
  return {
    outer: local.map((v) => ({
      x: at.x + v.x * cos - v.y * sin,
      y: at.y + v.x * sin + v.y * cos,
    })),
    holes: [],
  };
}

/** Model/picking polygons for native primitives. Native records remain the
 * Save authority, and copper rules never consume these tessellated contours. */
export function displayPadPolygons(footprint: Footprint, pad: Pad): Polygon[] {
  if (!pad.nativeCustomPad) return [padPolygon(footprint, pad)];
  return nativePadPolygons(footprint, pad);
}

function nativePadPolygons(footprint: Footprint, pad: Pad, curveTolerance?: number): Polygon[] {
  const anchor = nativeCustomPadAnchor(pad);
  const placement = { ...padPosition(footprint, pad), rotation: padRotation(footprint, pad) };
  const geometry: Polygon[] = [];
  let vertices = 0;
  for (const shape of nativeCustomPadGraphics(pad)) {
    const polygons = boundedGraphicPolygons(
      transformPCBGraphic(shape, (point) => footprintPoint(placement, point)),
      curveTolerance,
    );
    if (curveTolerance !== undefined && !polygons.length)
      throw new Error('A native custom pad primitive is below the DRC clipping resolution.');
    for (const polygon of polygons) {
      vertices += polygon.outer.length + polygon.holes.reduce((n, hole) => n + hole.length, 0);
      if (curveTolerance !== undefined && vertices > maxContourVertices)
        throw new Error('Native custom pad exceeds the contour vertex limit.');
      geometry.push(polygon);
    }
  }
  if (anchor && anchor.shape === 'circle' && curveTolerance !== undefined) {
    geometry.push({
      outer: circlePolygon(placement, anchor.size.x / 2, curveTolerance),
      holes: [],
    });
  } else if (anchor) geometry.push(padPolygon(footprint, anchor));
  if (
    curveTolerance !== undefined &&
    geometry.some(({ outer }) => !Clipper.Clipper.Area(integer(outer)))
  )
    throw new Error('A native custom pad contour is below the DRC clipping resolution.');
  // Use the shared Rust crossing sweep for physical compound lands. Display
  // meshes retain their separate, coarser tessellation.
  return operation(
    geometry,
    [],
    Clipper.ClipType.ctUnion,
    curveTolerance === undefined ? undefined : { mode: 'pour' },
  );
}

const nativePadChordTolerance = 0.0005;
export const nativeCustomPadCopperTolerance = 2 * (nativePadChordTolerance + polygonResolution);
/** The physical union in world space. Drill geometry is handled by the caller. */
export function nativeCustomPadCopperPolygons(footprint: Footprint, pad: Pad): Polygon[] {
  const copper = nativePadPolygons(footprint, pad, nativePadChordTolerance);
  if (!copper.length) throw new Error('Native custom pad has no measurable copper contour.');
  return copper;
}

/** Uniform mask/paste apertures for straight chamfers follow KiCad's plot geometry. */
export function offsetPadPolygons(f: Footprint, pad: Pad, margin: number): Polygon[] {
  if (pad.nativeCustomPad) return offsetPolygons(displayPadPolygons(f, pad), margin);
  if (pad.outline) {
    const polygon = padPolygon(f, pad);
    return margin ? offsetPolygons([polygon], margin, 0.0005) : [polygon];
  }
  const straightChamfers = pad.chamfer?.length && !pad.roundrectRatio;
  if (straightChamfers && margin < 0) {
    const size = { x: pad.size.x + 2 * margin, y: pad.size.y + 2 * margin };
    return size.x > 0 && size.y > 0 ? [padPolygon(f, { ...pad, size })] : [];
  }
  return offsetPolygons([padPolygon(f, pad)], margin, straightChamfers ? 0.0005 : undefined);
}
export function worldZones(board: PCB): BoardZone[] {
  return [
    ...board.zones.filter((zone) => zone.outline.length),
    ...board.footprints.flatMap((f) =>
      (f.zones ?? [])
        .filter((zone) => zone.outline.length && pcbZoneLayerActive(board, zone.layer))
        .map((z) => transformPCBZone(z, (p) => footprintPoint(f, p))),
    ),
  ];
}
export const zonePolygon = (z: BoardZone): Polygon => ({ outer: z.outline, holes: z.holes ?? [] });
/** The native boundary represented with bounded chords for read-only rule checks. */
export function ruleAreaPolygon(zone: BoardZone, curveTolerance: number): Polygon {
  const polygon = zonePolygon(zone);
  const circle = pcbZoneCircle(zone);
  if (circle)
    return { ...polygon, outer: circlePolygon(circle.center, circle.radius, curveTolerance) };
  if (!zone.nativeOutlineArcs) return polygon;
  const [start, ...vertices] = zone.outline;
  const outer = graphicVertices(
    {
      id: zone.id,
      layer: zone.layer,
      kind: 'polygon',
      width: 0,
      start,
      points: vertices.slice(0, -1),
      end: vertices.at(-1)!,
      polygonArcs: zone.nativeOutlineArcs,
    },
    curveTolerance,
  );
  return { ...polygon, outer };
}
export const pourKeepoutPolygons = (zone: BoardZone): Polygon[] =>
  offsetPolygons([zonePolygon(zone)], zone.clearance);
export const polygonPath = (polygons: Polygon[]) =>
  polygons
    .flatMap((p) => [p.outer, ...p.holes])
    .map((pts) => `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`)
    .join(' ');

export function pcbZoneOutlineDisplayPath(zone: BoardZone, polygon = polygonPath): string {
  const circle = pcbZoneCircle(zone);
  if (circle) {
    const [{ x, y }, opposite] = zone.outline;
    const { radius } = circle;
    return `M ${x} ${y} A ${radius} ${radius} 0 1 0 ${opposite.x} ${opposite.y} A ${radius} ${radius} 0 1 0 ${x} ${y} Z`;
  }
  if (zone.nativeOutlineArcs) return pcbCurvedPolygonPath(zone.outline, zone.nativeOutlineArcs);
  return zone.outline.length ? polygon([{ outer: zone.outline, holes: zone.holes ?? [] }]) : '';
}

/** A native fill contains its own zero-width bridges around cutouts. SVG
 * even-odd painting preserves them without Boolean analysis or refilling. */
export function pcbSavedZoneDisplayPath(zone: BoardZone): string {
  return polygonPath(
    (zone.filledPolygons ?? []).map(({ points }) => ({ outer: points, holes: [] })),
  );
}

const clearanceArcTolerance = 0.001;
// Clipper rounds the arc step count, so the final chord can span 1.5 steps.
// Reserve its sagitta and coordinate rounding before subtracting copper obstacles.
const clearanceArcGuard = 3 * clearanceArcTolerance + 4 * polygonResolution;

export function trackClearancePolygons(track: PCB['tracks'][number], clearance: number) {
  return [enclosingStroke(track.start, track.end, track.width / 2 + clearance)];
}

export function clearanceOffset(polygons: Polygon[], gap: number): Polygon[] {
  return pourOffset(polygons, gap + clearanceArcGuard, clearanceArcTolerance);
}

// Use one sweep for dense clearances and for both passes that remove narrow webs.
function pourOffset(
  polygons: Polygon[],
  amount: number,
  arcTolerance = 0.01,
  chamfer = false,
): Polygon[] {
  if (!amount) return polygons;
  const engine = prepareOffset(polygons, arcTolerance, chamfer);
  if (polygons.some((p) => p.outer.length >= 512 || p.holes.length))
    return fromRegions(offsetCopper(engine, amount * scale));
  const tree = new Clipper.PolyTree();
  engine.Execute(tree, amount * scale);
  return fromTree(tree);
}

const sweepMargin = 8 * polygonResolution;

/** Repeated local clips within one calculation. Keep every scanline at
 * the probe's height, even for holes far to its left or right. */
export function prepareCopperSweep(polygons: Polygon[]) {
  if (!polygons.some((polygon) => polygon.holes.length)) return () => polygons;
  const bounds = polygons.map(({ holes }) => holes.map((hole) => pointBounds(hole)));
  return ({ minY, maxY }: Pick<GeometryBounds, 'minY' | 'maxY'>) =>
    polygons.map((polygon, i) => {
      if (!polygon.holes.length) return polygon;
      const holes = polygon.holes.filter((_, j) => {
        const range = bounds[i][j];
        return range.maxY >= minY - sweepMargin && range.minY <= maxY + sweepMargin;
      });
      return { outer: polygon.outer, holes };
    });
}

/** Normalized polygons use integer clipping coordinates. Retain the entire
 * horizontal sweep, including obstacles at distant X positions. Even a
 * disjoint offset can add intermediate scanlines and change the rounding of
 * intersecting tracks. Only discard obstacles beyond the whole vertical span. */
function pourObstacles(region: Polygon[], obstacles: Polygon[]) {
  if (!region.length) return [];
  let minY = Infinity,
    maxY = -Infinity;
  for (const { outer } of region) {
    const bounds = pointBounds(outer);
    minY = Math.min(minY, bounds.minY - sweepMargin);
    maxY = Math.max(maxY, bounds.maxY + sweepMargin);
  }
  if (layoutKernel) return layoutKernel.filter(obstacles, minY, maxY, 0);
  return obstacles.filter(({ outer }) => {
    const bounds = pointBounds(outer);
    return bounds.maxY >= minY && bounds.minY <= maxY;
  });
}

function pruneCopperCores(cores: Polygon[], thickness: number) {
  if (layoutKernel)
    return layoutKernel.filter(cores, -Number.MAX_VALUE, Number.MAX_VALUE, thickness);
  return cores.filter(({ outer }) => {
    const { minX, minY, maxX, maxY } = pointBounds(outer);
    return Math.max(maxX - minX, maxY - minY) + polygonResolution >= thickness;
  });
}

// At the supported 0.005 mm chord tolerance KiCad uses equal octants.
// Centre each facet on its tangent. This covers the true radius at the
// straight sides without pushing an entire track out by the arc tolerance.
const capDirections = new Map<number, Point[]>();
function enclosingStroke(a: Point, b: Point, radius: number): Polygon {
  if (!(radius > 0) || !Number.isFinite(radius))
    throw new Error('Invalid copper clearance radius.');
  const segments = Math.round(Math.PI / Math.acos(1 - Math.min(1, 0.005 / radius)));
  const count = Math.max(8, Math.min(128, 8 * Math.ceil(segments / 8)));
  let cap = capDirections.get(count);
  if (!cap) {
    const scale = 1 / Math.cos(Math.PI / count);
    cap = Array.from({ length: count / 2 }, (_, i) => {
      const t = Math.PI * ((2 * i + 1) / count - 0.5);
      return { x: Math.cos(t) * scale, y: Math.sin(t) * scale };
    });
    capDirections.set(count, cap);
  }
  const theta = Math.atan2(b.y - a.y, b.x - a.x);
  const expanded = radius + 2 * polygonResolution;
  const c = Math.cos(theta) * expanded,
    s = Math.sin(theta) * expanded;
  const outer: Point[] = new Array(count);
  for (let i = 0; i < cap.length; i++) {
    const q = cap[i],
      x = q.x * c - q.y * s,
      y = q.y * c + q.x * s;
    outer[i] = { x: b.x + x, y: b.y + y };
    outer[i + cap.length] = { x: a.x - x, y: a.y - y };
  }
  return { outer, holes: [] };
}

export function circularClearance(at: Point, radius: number): Polygon {
  return enclosingStroke(at, at, radius);
}

/** Enclose the actual tool path. An offset slot need not be concentric
 * with the mask opening. Keep its straight sides tangent to both caps. */
export function mechanicalHolePolygon(f: Footprint, p: Pad, gap: number): Polygon {
  if (!p.drill || p.drill <= 0)
    throw new Error('A mechanical hole requires a positive drill diameter.');
  const radius = p.drill / 2 + gap;
  const [a, b] = padDrillLine(f, p);
  return enclosingStroke(a, b, radius);
}

export function polygonArea(polygon: Polygon) {
  const area = (ring: Point[]) => Math.abs(Clipper.Clipper.Area(integer(ring))) / scale ** 2;
  return area(polygon.outer) - polygon.holes.reduce((total, hole) => total + area(hole), 0);
}

/** Independent clipping input. The planning pass still resolves rule
 * precedence, clearances, work limits and the original obstacle order. */
export type CopperZoneClip = {
  region: Polygon[];
  priority: (Polygon[] | { polygons: Polygon[]; gap: number })[];
  obstacles: Polygon[];
  thickness: number;
};

function sameRing(a: Point[], b: Point[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    if (!Object.is(a[i].x, b[i].x) || !Object.is(a[i].y, b[i].y)) return false;
  return true;
}

function samePolygons(a: Polygon[], b: Polygon[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.holes.length !== y.holes.length || !sameRing(x.outer, y.outer)) return false;
    for (let h = 0; h < x.holes.length; h++)
      if (!sameRing(x.holes[h], y.holes[h])) return false;
  }
  return true;
}

/** Exact inputs of clipCopperZone. Even distant obstacles and their order
 * affect the scanlines used for rounding. Compare before any filtering. */
export function sameCopperZoneClip(a: CopperZoneClip, b: CopperZoneClip): boolean {
  return (
    a.thickness === b.thickness &&
    a.priority.length === b.priority.length &&
    samePolygons(a.region, b.region) &&
    a.priority.every((x, i) => {
      const y = b.priority[i];
      if (Array.isArray(x)) return Array.isArray(y) && samePolygons(x, y);
      return !Array.isArray(y) && x.gap === y.gap && samePolygons(x.polygons, y.polygons);
    }) &&
    samePolygons(a.obstacles, b.obstacles)
  );
}

function copperRegion({ region, priority, obstacles }: CopperZoneClip): Polygon[] {
  const blocked: Polygon[] = [];
  for (const source of priority)
    blocked.push(
      ...(Array.isArray(source) ? source : clearanceOffset(source.polygons, source.gap)),
    );
  return operation(
    region,
    pourObstacles(region, blocked.concat(obstacles)),
    Clipper.ClipType.ctDifference,
    { mode: 'pour' },
  );
}

// Keep a minimum-width connection from collapsing into a line on the integer grid.
const webRadius = (thickness: number) => thickness / 2 - Math.min(0.001, thickness / 4);

/** Test all ends while each integer ring is resident in Rust scratch memory.
 * The signed point query returns -1 on the boundary and 1 in the interior. */
export function thermalContacts(
  job: CopperZoneClip,
  points: Point[],
  charge: (work: number) => void,
) {
  const radius = webRadius(job.thickness);
  const cores = pourOffset(copperRegion(job), -radius, 0.01, true);
  const body = pourOffset(cores, radius, 0.01, true);
  const hits = new Set<number>();
  const probes = integer(points);
  const spend = () => charge(1);
  const index = makeBoundsIndex(
    points.map(({ x, y }, i) => ({ minX: x, maxX: x, minY: y, maxY: y, i })),
    spend,
  );
  for (const p of body) {
    const active = new Set<number>();
    for (const ring of [p.outer, ...p.holes]) {
      charge(ring.length);
      const bounds = pointBounds(ring, polygonResolution);
      const candidates: number[] = [];
      queryBoundsIndex(
        index,
        bounds,
        0,
        ({ i }) => {
          if (!hits.has(i) && (ring === p.outer || active.has(i))) candidates.push(i);
        },
        spend,
      );
      if (!candidates.length) {
        if (ring === p.outer) break;
        continue;
      }
      const path = integer(ring);
      const locate =
        layoutKernel && ring.length >= 128 && ring.length <= MAX_SAVED_PCB_FILL_VERTICES
          ? layoutKernel.clipRing(path.flatMap(({ X, Y }) => [X, Y]))
          : undefined;
      for (const i of candidates) {
        const q = probes[i];
        const side = locate ? locate(q.X, q.Y) : Clipper.Clipper.PointInPolygon(q, path);
        if (ring === p.outer && side !== 0) active.add(i);
        else if (ring !== p.outer && side === 1) active.delete(i);
      }
      if (!active.size) break;
    }
    for (const i of active) hits.add(i);
  }
  return hits;
}

export function clipCopperZone(job: CopperZoneClip): Polygon[] {
  const region = copperRegion(job);
  const radius = webRadius(job.thickness);
  const cores = pruneCopperCores(pourOffset(region, -radius, 0.005, true), job.thickness);
  // Rounded offsets must never add copper outside the original constraints.
  return operation(pourOffset(cores, radius, 0.005), region, Clipper.ClipType.ctIntersection, {
    mode: 'pour',
  });
}

type SavedContours = NonNullable<BoardZone['filledPolygons']>;

function decodeSavedCopper(contours: SavedContours): Polygon[] {
  const subject = contours.map((p) => ({ outer: p.points, holes: [] }));
  return operation(subject, [], Clipper.ClipType.ctUnion, { mode: 'saved' });
}

function readSavedCopper(
  zones: readonly BoardZone[],
  decode: (contours: SavedContours) => Polygon[],
  netId?: string,
): Map<string, Polygon[]> {
  const result = new Map<string, Polygon[]>();
  let vertices = 0;
  for (const z of zones) {
    const contours = z.filledPolygons;
    if (
      (netId !== undefined && z.netId !== netId) ||
      !z.layer.endsWith('.Cu') ||
      z.keepout ||
      z.fillEnabled === false ||
      contours === undefined
    )
      continue;
    vertices += contours.reduce((n, p) => n + p.points.length, 0);
    if (vertices > MAX_SAVED_PCB_FILL_VERTICES)
      throw new Error('Saved copper fills exceed the 400,000-vertex board limit.');
    result.set(z.id, decode(contours));
  }
  return result;
}

/** Read saved contours, including KiCad's zero-width bridges around holes.
 * Public geometry remains independently mutable. */
export function filledCopperPolygons(board: PCB, netId?: string): Map<string, Polygon[]> {
  return filledZonePolygons(worldZones(board), netId);
}

/** An isolated display job can receive just the zones in board coordinates. */
export function filledZonePolygons(zones: readonly BoardZone[], netId?: string) {
  return readSavedCopper(zones, decodeSavedCopper, netId);
}

const ownedSavedCopper = new WeakMap<SavedContours, Polygon[]>();

/** Internal read-only geometry shared by DRC, connectivity and copper analysis. */
export function borrowFilledCopperPolygons(board: PCB, netId?: string): Map<string, Polygon[]> {
  if (!isOwnedPCB(board)) return filledCopperPolygons(board, netId);
  const pending = new Map<SavedContours, Polygon[]>();
  const decode = (contours: SavedContours) => {
    // Footprint-local contours are transformed for this call, which gives them
    // new arrays and keeps them out of the board-level cache.
    if (!isOwnedProjectNode(contours)) return decodeSavedCopper(contours);
    const saved = ownedSavedCopper.get(contours) ?? pending.get(contours);
    if (saved) return saved;
    const polygons = ownProjectData(decodeSavedCopper(contours));
    pending.set(contours, polygons);
    return polygons;
  };
  const result = readSavedCopper(worldZones(board), decode, netId);
  for (const [contours, polygons] of pending) ownedSavedCopper.set(contours, polygons);
  return result;
}

/** Fracture holes into a native-style weakly simple contour using doubled bridges.
 * A horizontal ray reaches the nearest already integrated boundary, never copper
 * across a hole. Clipper-normalized disjoint holes are joined left to right. */
export function copperFillContour(polygon: Polygon): Point[] {
  if (layoutKernel) return layoutKernel.contour(polygon);
  const positive = (points: Point[]) => Clipper.Clipper.Orientation(integer(points));
  let contour = positive(polygon.outer) ? [...polygon.outer] : [...polygon.outer].reverse();
  const holes = polygon.holes
    .map((ring) => {
      const points = positive(ring) ? [...ring].reverse() : [...ring];
      let first = 0;
      for (let i = 1; i < points.length; i++)
        if (
          points[i].x < points[first].x ||
          (points[i].x === points[first].x && points[i].y < points[first].y)
        )
          first = i;
      return [...points.slice(first), ...points.slice(0, first)];
    })
    .sort((a, b) => a[0].x - b[0].x || a[0].y - b[0].y);
  let work = 0;
  for (const hole of holes) {
    const h = hole[0];
    let bridge = -1,
      x = -Infinity;
    for (let i = 0; i < contour.length; i++) {
      if (++work > 3000000) throw new Error('Copper holes exceed the fill complexity limit.');
      const a = contour[i],
        b = contour[(i + 1) % contour.length];
      if (a.y > h.y === b.y > h.y) continue;
      const hit = a.x + ((h.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (hit <= h.x && hit > x) {
        x = hit;
        bridge = i;
      }
    }
    if (bridge < 0) throw new Error('Copper hole could not be joined to its boundary.');
    const at = { x: Number(x.toFixed(6)), y: h.y };
    const same = (p: Point) => p.x === at.x && p.y === at.y;
    if (same(contour[bridge])) {
      /* Reuse this vertex. */
    } else if (same(contour[(bridge + 1) % contour.length])) bridge = (bridge + 1) % contour.length;
    else {
      contour.splice(bridge + 1, 0, at);
      bridge++;
    }
    contour = [
      ...contour.slice(0, bridge + 1),
      ...hole,
      h,
      contour[bridge],
      ...contour.slice(bridge + 1),
    ];
  }
  return contour;
}
