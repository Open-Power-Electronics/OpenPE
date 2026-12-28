import type { Point } from '../../circuit';
import type { BoardLine, BoardZone, PCB, Footprint } from '../board';
import { transformPCBGraphic } from '../geometry';
import { footprintPoint } from '../layout';
import {
  graphicPolygons,
  intersectPolygons,
  type Polygon,
  unionCopperPolygons,
  zonePolygon,
} from '../polygons';
import { pointBounds } from '../../point-bounds';
import { overlapsBounds } from '../collision';
import { pcbStrokeText } from '../stroke-text';

// Subtract the lettering itself. KiCad leaves the backing and inter-glyph
// copper in the zone and does not apply the foreign-net clearance to ink.
function knockoutStrokes({ text, start }: BoardLine, charge: (work: number) => void): Polygon[] {
  if (
    !text ||
    text.italic ||
    text.bold ||
    text.value.includes('\n') ||
    !text.justify?.includes('bottom') ||
    text.size.x !== text.size.y ||
    !(text.size.y > 0) ||
    text.thickness > text.size.y / 5
  )
    throw new Error('Unsupported knockout text metrics for copper refill.');
  const mirror = text.justify.includes('mirror');
  if (!text.justify.includes(mirror ? 'right' : 'left'))
    throw new Error('Unsupported knockout text alignment for copper refill.');
  const strokes = pcbStrokeText({ ...text, rotation: 0, knockout: undefined }, { x: 0, y: 0 });
  if ('unsupported' in strokes || !strokes.paths.length)
    throw new Error('Unsupported knockout text glyphs for copper refill.');
  const { width, paths } = strokes;
  // Stroke-font baseline and side bearing in local, unrotated coordinates.
  // Calibrated against KiCad 10 regular stroke text, including mirrored labels.
  const dx = width * 0.658;
  const dy = -text.size.y * 0.17 - width * 0.052;
  const angle = (-text.rotation * Math.PI) / 180;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const point = (x: number, y: number) => ({
    x: start.x + (x + dx) * cos - (y + dy) * sin,
    y: start.y + (x + dx) * sin + (y + dy) * cos,
  });
  // Native stroke text is a collection of round-ended segments. Centre
  // each arc facet on its angular interval and retain the two tangencies.
  const radius = width / 2;
  const steps = Math.max(8, Math.ceil(Math.PI / (2 * Math.acos(1 - Math.min(1, 0.005 / radius)))));
  if (!Number.isFinite(steps) || steps > 128)
    throw new Error('Knockout stroke exceeds the geometry limit.');
  const count = paths.reduce((sum, path) => sum + Math.max(0, path.length - 1), 0);
  if (!count || radius < 0.0001) throw new Error('Empty knockout stroke contour.');
  charge(count * 2 * (steps + 2));
  return paths.flatMap((path) =>
    path.slice(1).map((b, i) => {
      const a = path[i];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const outer: Point[] = [];
      for (const [centre, base] of [
        [b, angle - Math.PI / 2],
        [a, angle + Math.PI / 2],
      ] as const) {
        for (let j = -1; j <= steps; j++) {
          const t = base + Math.PI * Math.max(0, Math.min(1, (j + 0.5) / steps));
          outer.push(point(centre.x + radius * Math.cos(t), centre.y + radius * Math.sin(t)));
        }
      }
      return { outer, holes: [] };
    }),
  );
}

export function refillArtwork(board: PCB, charge: (work: number) => void) {
  const artwork: { layer: string; shape: Polygon; tie?: Footprint }[] = [];
  for (const graphic of board.graphics)
    if (graphic.layer.endsWith('.Cu') && graphic.text?.knockout && !graphic.text.hidden)
      for (const shape of knockoutStrokes(graphic, charge))
        artwork.push({ layer: graphic.layer, shape });
  for (const f of board.footprints) {
    if (!f.netTiePadGroups?.length) continue;
    for (const g of f.graphics) {
      if (!g.layer.endsWith('.Cu')) continue;
      if (g.kind !== 'polygon' || !g.fill || (g.stroke && !['default', 'solid'].includes(g.stroke)))
        throw new Error('Copper refill requires solid polygon net-tie bridges.');
      const shapes = graphicPolygons(transformPCBGraphic(g, (p) => footprintPoint(f, p)));
      if (!shapes.length) throw new Error('Empty net-tie bridge.');
      for (const shape of shapes) artwork.push({ layer: g.layer, shape, tie: f });
    }
  }
  return artwork;
}

// Tangent circular arcs, limited to half of each adjoining segment so that
// the two neighbouring corners cannot overlap on short edges.
function fillet(loop: Point[], radius: number) {
  const points: Point[] = [];
  for (let i = 0; i < loop.length; i++) {
    const vertex = loop[i],
      prev = loop[(i + loop.length - 1) % loop.length],
      next = loop[(i + 1) % loop.length];
    const a = Math.atan2(prev.y - vertex.y, prev.x - vertex.x);
    const b = Math.atan2(next.y - vertex.y, next.x - vertex.x);
    const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
    const half = Math.abs(turn) / 2;
    if (Math.abs(Math.sin(turn)) < 1e-8) {
      points.push(vertex);
      continue;
    }
    const length = Math.min(
      Math.hypot(prev.x - vertex.x, prev.y - vertex.y),
      Math.hypot(next.x - vertex.x, next.y - vertex.y),
    );
    const r = Math.min(radius, (length / 2) * Math.tan(half));
    const distance = r / Math.sin(half);
    const x = vertex.x + distance * Math.cos(a + turn / 2),
      y = vertex.y + distance * Math.sin(a + turn / 2);
    const sweep = turn - Math.sign(turn) * Math.PI;
    const steps = Math.max(
      1,
      Math.round(Math.abs(sweep) / (2 * Math.acos(1 - Math.min(1, 0.005 / r)))),
    );
    if (!Number.isFinite(steps) || points.length + steps > 100000)
      throw new Error('Zone fillet exceeds the geometry limit.');
    for (let j = 0; j <= steps; j++) {
      const t = a - (Math.sign(turn) * Math.PI) / 2 + (sweep * j) / steps;
      points.push({ x: x + r * Math.cos(t), y: y + r * Math.sin(t) });
    }
  }
  return points;
}

export function refillRegion(
  zone: BoardZone,
  peers: BoardZone[],
  external: boolean,
  charge: (n: number) => void,
): Polygon[] {
  const raw = zonePolygon(zone);
  const radius = zone.cornerSmoothing?.radius;
  if (!radius) return [raw];
  const smooth = (p: Polygon) => {
    const shape = { outer: fillet(p.outer, radius), holes: p.holes.map((h) => fillet(h, radius)) };
    charge(shape.outer.length + shape.holes.reduce((n, h) => n + h.length, 0));
    return shape;
  };
  // An edge inside overlapping same-net copper is not an outside corner.
  // Smooth the joined boundary, then restrict each owner to its own extent.
  const box = pointBounds(raw.outer);
  const neighbors = peers.filter(
    (p) =>
      p !== zone &&
      !p.keepout &&
      p.fillEnabled !== false &&
      p.netId === zone.netId &&
      overlapsBounds(box, pointBounds(p.outline), 0),
  );
  if (!neighbors.length) {
    const shape = smooth(raw);
    return external ? [shape] : intersectPolygons([shape], [raw]);
  }
  const joined = unionCopperPolygons([raw, ...neighbors.map(zonePolygon)]);
  // Bounding boxes can also overlap for disjoint or nested shapes. A separate
  // component must not change this area's corners, even at a point contact.
  const connected =
    joined.length <= 1
      ? joined
      : joined.filter((p) => {
          charge(raw.outer.length + p.outer.length);
          return intersectPolygons([raw], [p]).length > 0;
        });
  const extent = external ? unionCopperPolygons([raw, smooth(raw)]) : [raw];
  return intersectPolygons(connected.map(smooth), extent);
}
