import { type GeometryBounds, pointBounds } from '../../../lib/point-bounds';
import type { Point } from '../../../lib/circuit';
import type { CopperLayer, PCB } from '../../../lib/pcb/board';
import {
  edgeBounds,
  insidePolygon,
  makeBoundsIndex,
  pointSegmentDistance,
  polygonEdges,
  queryBoundsIndex,
  squaredDistance,
  type BoundsIndex,
} from '../../../lib/pcb/collision';
import {
  borrowFilledCopperPolygons,
  circlePolygon,
  intersectPolygons,
  padDrillPolygon,
  polygonArea,
  polygonResolution,
  prepareCopperSweep,
  strokePolygon,
  subtractPolygons,
  unionCopperPolygons,
  worldZones,
  type Polygon,
} from '../../../lib/pcb/polygons';
import type { CenteredPCBTrackAnchor } from '../../../lib/pcb/routing/track-anchors';

import { appendCutSheet } from './cut-sheet';

const meshCellLimit = 1536;
const fieldCellLimit = 3072;
// Only manual Layout Parasitics requests opt in to fine mesh work.
export const fineMeshLimits = { cells: 24_576, nodes: 24_576, branches: 49_152 } as const;
const meshVertexLimit = 120_000;
const meshWorkLimit = 8_000_000;
const limitMessage = 'The selected net exceeds the Layout Parasitics copper mesh limit.';
const junctionToleranceMm = 0.000001;
const grid = (value: number) => Math.round(value / polygonResolution);
const mm = (value: number) => value * polygonResolution;
const rings = ({ outer, holes }: Polygon) => [outer, ...holes];

type IndexedPolygon = GeometryBounds & { polygon: Polygon; vertices: number };
type JunctionPoint = IndexedPolygon & { point: Point };
type Land = IndexedPolygon & { anchor: CenteredPCBTrackAnchor };
type Interval = [start: number, end: number];
type Cell = { node: number; faces: [Interval[], Interval[], Interval[], Interval[]] };

export type CopperMeshLayer = {
  layer: CopperLayer;
  pitchMm: number;
  zoneIds: string[];
  trackIds: string[];
};
type Sheet = Omit<CopperMeshLayer, 'pitchMm'> & {
  parts: (IndexedPolygon & { source: Polygon[] })[];
  landIndex: BoundsIndex<Land>;
  junctionIndex?: BoundsIndex<JunctionPoint>;
};

function interiorTrackCrossing(a: PCB['tracks'][number], b: PCB['tracks'][number]): Point | null {
  const ax = a.end.x - a.start.x;
  const ay = a.end.y - a.start.y;
  const bx = b.end.x - b.start.x;
  const by = b.end.y - b.start.y;
  const aLength = Math.hypot(ax, ay);
  const bLength = Math.hypot(bx, by);
  const determinant = ax * by - ay * bx;
  if (Math.abs(determinant) <= 1e-10 * aLength * bLength) return null;
  const dx = b.start.x - a.start.x;
  const dy = b.start.y - a.start.y;
  const t = (dx * by - dy * bx) / determinant;
  const u = (dx * ay - dy * ax) / determinant;
  const aMargin = junctionToleranceMm / aLength;
  const bMargin = junctionToleranceMm / bLength;
  if (!(t > aMargin && t < 1 - aMargin && u > bMargin && u < 1 - bMargin)) return null;
  return { x: a.start.x + t * ax, y: a.start.y + t * ay };
}

/** A native endpoint needs at least three distinct rays in drawn centerlines.
 * An uninterrupted trunk supplies both directions at an exact T. A proven
 * interior crossing already supplies four rays. */
function trackJunctionPoints(
  tracks: PCB['tracks'],
  strokes: Polygon[][],
  spend: (amount?: number) => void,
) {
  const entries = tracks.map((track, index) => ({
    ...edgeBounds([track.start, track.end]),
    track,
    index,
  }));
  const trackIndex = makeBoundsIndex(entries);
  const points = new Map<string, Point>();
  for (const { start, end } of tracks)
    for (const point of [start, end]) points.set(`${point.x}:${point.y}`, point);
  const junctions = new Map<string, JunctionPoint>();
  const remember = (point: Point) => {
    const { x, y } = point;
    const key = `${Math.round(x / junctionToleranceMm)}:${Math.round(y / junctionToleranceMm)}`;
    if (junctions.has(key)) return;
    // At a T or crossing the shared stroke extends into the corners
    // beyond the central disk. Include that overlap in the electrode so
    // a grid face cannot route around the junction. Collect collinear
    // pieces together to make the contact independent of native cuts.
    const axes: { dx: number; dy: number; pieces: Polygon[] }[] = [];
    let radius = 0;
    for (const [i, { start, end, width }] of tracks.entries()) {
      spend();
      const length = Math.hypot(end.x - start.x, end.y - start.y);
      if (length <= junctionToleranceMm) continue;
      const dx = (end.x - start.x) / length,
        dy = (end.y - start.y) / length;
      if (Math.abs(dx * (y - start.y) - dy * (x - start.x)) > junctionToleranceMm) continue;
      const axis = axes.find((a) => {
        spend();
        return Math.abs(a.dx * dy - a.dy * dx) <= 1e-8;
      });
      if (axis) axis.pieces.push(...strokes[i]);
      else axes.push({ dx, dy, pieces: [...strokes[i]] });
      if (pointSegmentDistance(point, start, end) <= junctionToleranceMm ** 2)
        radius = Math.max(radius, width / 2);
    }
    const incident: Polygon[] = [];
    const contact: Polygon[] = [{ outer: circlePolygon(point, radius), holes: [] }];
    let vertices = contact[0].outer.length;
    for (const { pieces } of axes) {
      spend(pieces.reduce((n, p) => n + p.outer.length, 0));
      const stroke = unionCopperPolygons(pieces).find((p) => insidePolygon(point, p, spend));
      if (!stroke) continue;
      for (const other of incident) {
        spend(stroke.outer.length + other.outer.length);
        for (const piece of intersectPolygons([stroke], [other])) {
          vertices += piece.outer.length;
          if (vertices > meshVertexLimit) throw new Error(limitMessage);
          contact.push(piece);
        }
      }
      incident.push(stroke);
    }
    spend(vertices);
    const copper = intersectPolygons(unionCopperPolygons(contact), unionCopperPolygons(incident));
    const electrode = copper.find((p) => insidePolygon(point, p, spend));
    if (electrode) junctions.set(key, { ...indexedPolygon(electrode), point });
  };
  for (const point of points.values()) {
    const { x, y } = point;
    const bounds = { minX: x, minY: y, maxX: x, maxY: y };
    const rays: Point[] = [];
    queryBoundsIndex(
      trackIndex,
      bounds,
      junctionToleranceMm,
      ({ track: { start, end } }) => {
        if (rays.length >= 3 || pointSegmentDistance(point, start, end) > junctionToleranceMm ** 2)
          return;
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const length = Math.hypot(dx, dy);
        if (length <= junctionToleranceMm) return;
        for (const [target, sign] of [
          [start, -1],
          [end, 1],
        ] as const) {
          if (squaredDistance(point, target) <= junctionToleranceMm ** 2) continue;
          const ray = { x: (sign * dx) / length, y: (sign * dy) / length };
          if (
            !rays.some(
              (other) =>
                Math.abs(other.x * ray.y - other.y * ray.x) <= 1e-8 &&
                other.x * ray.x + other.y * ray.y > 0,
            )
          )
            rays.push(ray);
        }
      },
      spend,
    );
    if (rays.length >= 3) remember(point);
  }
  for (const entry of entries)
    queryBoundsIndex(
      trackIndex,
      entry,
      0,
      (other) => {
        if (other.index <= entry.index) return;
        const point = interiorTrackCrossing(entry.track, other.track);
        if (point) remember(point);
      },
      spend,
    );
  return [...junctions.values()];
}

function onPolygonBoundary(point: Point, polygon: Polygon, spend: () => void) {
  for (const ring of rings(polygon))
    for (let index = 0; index < ring.length; index++) {
      spend();
      if (
        pointSegmentDistance(point, ring[index], ring[(index + 1) % ring.length]) <=
        (polygonResolution / 2) ** 2
      )
        return true;
    }
  return false;
}

function indexedPolygon(polygon: Polygon): IndexedPolygon {
  return {
    ...pointBounds(polygon.outer),
    polygon,
    vertices: rings(polygon).reduce((sum, ring) => sum + ring.length, 0),
  };
}

function rectangle(left: number, top: number, right: number, bottom: number): Polygon {
  return {
    outer: [
      { x: mm(left), y: mm(top) },
      { x: mm(right), y: mm(top) },
      { x: mm(right), y: mm(bottom) },
      { x: mm(left), y: mm(bottom) },
    ],
    holes: [],
  };
}

function cellFaces(polygon: Polygon, left: number, top: number, right: number, bottom: number) {
  const faces: Cell['faces'] = [[], [], [], []];
  for (const [a, b] of polygonEdges(polygon)) {
    const ax = grid(a.x),
      ay = grid(a.y),
      bx = grid(b.x),
      by = grid(b.y);
    if (ax === bx && ax === left) faces[0].push([Math.min(ay, by), Math.max(ay, by)]);
    if (ax === bx && ax === right) faces[1].push([Math.min(ay, by), Math.max(ay, by)]);
    if (ay === by && ay === top) faces[2].push([Math.min(ax, bx), Math.max(ax, bx)]);
    if (ay === by && ay === bottom) faces[3].push([Math.min(ax, bx), Math.max(ax, bx)]);
  }
  return faces;
}

function sharedWidth(a: Interval[], b: Interval[], spend: (amount?: number) => void) {
  spend(1 + a.length * b.length);
  let width = 0;
  for (const [low, high] of a)
    for (const [start, end] of b) width += Math.max(0, Math.min(high, end) - Math.max(low, start));
  return mm(width);
}

function gridFor(part: IndexedPolygon, nominal: number, centered: boolean) {
  const x = grid(part.minX),
    y = grid(part.minY),
    w = grid(part.maxX) - x,
    h = grid(part.maxY) - y;
  const pitch = Math.min(nominal, Math.max(1, Math.ceil(Math.max(w, h) / 2)));
  const cols = Math.ceil(w / pitch),
    rows = Math.ceil(h / pitch);
  return {
    x: centered ? x - Math.floor((cols * pitch - w) / 2) : x,
    y: centered ? y - Math.floor((rows * pitch - h) / 2) : y,
    pitch,
    cols,
    rows,
  };
}

export function copperSheetZones(board: PCB, netId: string) {
  return worldZones(board).filter(
    (zone) =>
      zone.netId === netId &&
      !zone.keepout &&
      zone.fillEnabled !== false &&
      zone.filledPolygons?.length &&
      board.layers.includes(zone.layer as CopperLayer),
  );
}

/** Clip saved physical copper without refilling it. Track capsules and ideal
 * lands are unioned before gridding so coincident metal supplies one sheet. */
export function prepareCopperSheets(
  board: PCB,
  netId: string,
  tracks: PCB['tracks'],
  anchors: CenteredPCBTrackAnchor[],
  zones: ReturnType<typeof copperSheetZones>,
  meshedLayers: ReadonlySet<CopperLayer>,
  meshPitchMm: number | undefined,
  terminalBoundaries: boolean,
  thickness: number,
  phase?: Point,
) {
  if (
    phase &&
    (!terminalBoundaries || ![phase.x, phase.y].every((v) => v >= 0 && v < 1 && Number.isFinite(v)))
  )
    throw Error('Mesh shifts must be fractions of a cell in [0,1).');
  const viaIds = new Set(board.vias.map((v) => v.id));
  let work = 0;
  const requestedMeshCellLimit = terminalBoundaries ? fineMeshLimits.cells : fieldCellLimit;
  const workBudget = terminalBoundaries && meshPitchMm !== undefined ? 64_000_000 : meshWorkLimit;
  const workLimitMessage =
    meshPitchMm === undefined
      ? limitMessage
      : 'Copper meshing exceeds its work limit. Increase the mesh pitch or choose smaller nets.';
  const spend = (amount = 1) => {
    work += amount;
    if (work > workBudget) throw new Error(workLimitMessage);
  };
  const sheets: Sheet[] = [];
  let target = 1;
  if (meshedLayers.size) {
    const fills = borrowFilledCopperPolygons(board, netId);
    const drills = [
      ...board.vias.map((via) => circlePolygon(via, via.drill / 2)),
      ...board.footprints.flatMap((footprint) =>
        footprint.pads.flatMap((pad) => (pad.drill ? [padDrillPolygon(footprint, pad)] : [])),
      ),
    ].map((outer) => indexedPolygon({ outer, holes: [] }));
    if (drills.reduce((sum, drill) => sum + drill.vertices, 0) > meshVertexLimit)
      throw new Error(limitMessage);
    const drillIndex = makeBoundsIndex(drills);
    for (const layer of board.layers) {
      const zoneIds = zones.filter((zone) => zone.layer === layer).map((zone) => zone.id);
      if (!meshedLayers.has(layer)) continue;
      const saved = zoneIds.flatMap((id) => fills.get(id) ?? []);
      if (zoneIds.some((id) => !fills.get(id)?.length))
        throw new Error('A saved copper fill has no usable area at PCB clipping resolution.');
      const savedWork = saved.reduce((count, polygon) => count + polygon.outer.length, 0);
      const savedSweep = terminalBoundaries && saved.length ? prepareCopperSweep(saved) : undefined;
      const layerTracks = tracks.filter((track) => track.layer === layer);
      const strokes = layerTracks.map((track) => {
        const stroke = strokePolygon([track.start, track.end], track.width);
        if (!stroke.length) throw new Error('A copper track has no usable planar area.');
        if (terminalBoundaries && track.width / 2 < target) {
          // A redundant trace inside a pour must not change its discretization.
          spend(savedWork);
          const fill =
            savedSweep && stroke.length === 1 ? savedSweep(pointBounds(stroke[0].outer)) : saved;
          if (!fill.length || subtractPolygons(stroke, fill).length) target = track.width / 2;
        }
        return stroke;
      });
      const savedSources = saved.map(indexedPolygon);
      const sources = [...savedSources, ...strokes.flat().map(indexedPolygon)];
      const lands = anchors
        .filter((anchor) => anchor.layers.includes(layer))
        .map((anchor): Land => ({ ...indexedPolygon(anchor.polygon), anchor }));
      const input = [...sources, ...lands];
      const vertices = input.reduce((sum, item) => sum + item.vertices, 0);
      if (vertices > meshVertexLimit) throw new Error(limitMessage);
      spend(vertices);
      const sourceIndex = makeBoundsIndex(sources);
      const landIndex = makeBoundsIndex(lands);
      const fillIndex = makeBoundsIndex(savedSources);
      const junctions = terminalBoundaries
        ? trackJunctionPoints(layerTracks, strokes, spend).filter((candidate) => {
            let covered = false;
            const visit = ({ polygon }: IndexedPolygon, ignoreHoles = false) => {
              if (covered) return;
              const contour = ignoreHoles ? { outer: polygon.outer, holes: [] } : polygon;
              covered =
                insidePolygon(candidate.point, contour, spend) ||
                onPolygonBoundary(candidate.point, contour, spend);
            };
            queryBoundsIndex(fillIndex, candidate, polygonResolution / 2, visit, spend);
            queryBoundsIndex(
              landIndex,
              candidate,
              polygonResolution / 2,
              (land) => visit(land, true),
              spend,
            );
            // A drill through this overlap can split the putative contact.
            queryBoundsIndex(
              drillIndex,
              candidate,
              0,
              (drill) => {
                spend(candidate.vertices + drill.vertices);
                if (intersectPolygons([candidate.polygon], [drill.polygon]).length) covered = true;
              },
              spend,
            );
            return !covered;
          })
        : [];
      const parts: Sheet['parts'] = [];
      for (const polygon of unionCopperPolygons(input.map((item) => item.polygon))) {
        const basis = indexedPolygon(polygon);
        const holes: Polygon[] = [];
        queryBoundsIndex(
          drillIndex,
          basis,
          0,
          (drill) => {
            holes.push(drill.polygon);
            spend(drill.vertices);
          },
          spend,
        );
        const drilled = holes.length
          ? unionCopperPolygons(subtractPolygons([polygon], holes))
          : [polygon];
        for (const part of drilled.map(indexedPolygon)) {
          const candidates: Polygon[] = [];
          let cost = part.vertices;
          queryBoundsIndex(
            sourceIndex,
            part,
            0,
            (source) => {
              candidates.push(source.polygon);
              cost += source.vertices;
            },
            spend,
          );
          spend(cost);
          let attachedLands = 0;
          const source = intersectPolygons([part.polygon], candidates);
          const physical = source.length > 0;
          if (!physical)
            queryBoundsIndex(
              landIndex,
              part,
              0,
              (land) => {
                if (attachedLands >= 2) return;
                spend(part.vertices + land.vertices);
                if (intersectPolygons([part.polygon], [land.polygon]).length) attachedLands++;
              },
              spend,
            );
          if (physical || attachedLands >= 2) parts.push({ ...part, source });
        }
      }
      sheets.push({
        layer,
        zoneIds,
        trackIds: layerTracks.map(({ id }) => id),
        parts,
        landIndex,
        junctionIndex: junctions.length ? makeBoundsIndex(junctions) : undefined,
      });
    }
  }

  // Resolve trace cross sections with at least two cells when the work budget allows.
  let nominal = Math.max(1, grid(meshPitchMm ?? target));
  const parts = sheets.flatMap((sheet) => sheet.parts);
  const cellCount = (pitch: number) =>
    parts.reduce((total, part) => {
      const { rows, cols } = gridFor(part, pitch, terminalBoundaries);
      return total + rows * cols;
    }, 0);
  if (meshPitchMm === undefined) {
    if (cellCount(Infinity) > meshCellLimit) throw new Error(limitMessage);
    while (cellCount(nominal) > meshCellLimit)
      nominal = nominal < grid(1) ? Math.min(grid(1), nominal * 2) : nominal * 2;
  } else if (cellCount(nominal) > requestedMeshCellLimit)
    throw new Error(
      `The requested copper mesh exceeds ${requestedMeshCellLimit} grid cells per net. Increase the mesh pitch or choose smaller nets.`,
    );
  const layers: CopperMeshLayer[] = sheets
    .filter((s) => s.parts.length || s.zoneIds.length || s.trackIds.length)
    .map(({ layer, zoneIds, trackIds }) => ({
      layer,
      zoneIds,
      trackIds,
      pitchMm: mm(nominal),
    }));
  return {
    layers,
    append({
      addNode,
      landNode,
      connect,
      markJunction,
      recordCell,
    }: {
      addNode: () => number;
      landNode: (layer: CopperLayer, anchor: CenteredPCBTrackAnchor) => number;
      connect: (
        layer: CopperLayer,
        from: number,
        to: number,
        lengthMm: number,
        widthMm: number,
        face?: { start: Point; end: Point },
      ) => void;
      markJunction: (layer: CopperLayer, node: number, point: Point) => void;
      recordCell?: (layer: CopperLayer, node: number, polygon: Polygon) => void;
    }) {
      for (const sheet of sheets) {
        const junctionNodes = new Map<JunctionPoint, number>();
        for (const part of sheet.parts) {
          const base = gridFor(part, nominal, terminalBoundaries);
          if (terminalBoundaries) {
            if (phase) {
              base.x -= Math.floor(phase.x * base.pitch);
              base.y -= Math.floor(phase.y * base.pitch);
              base.cols = Math.ceil((grid(part.maxX) - base.x) / base.pitch);
              base.rows = Math.ceil((grid(part.maxY) - base.y) / base.pitch);
            }
            const partSweep = prepareCopperSweep([part.polygon]);
            const electrodes: (Land & { node: number; via: boolean })[] = [];
            queryBoundsIndex(
              sheet.landIndex,
              part,
              polygonResolution,
              (land) => {
                spend(part.vertices + land.vertices);
                if (intersectPolygons(partSweep(land), [land.polygon]).length)
                  electrodes.push({
                    ...land,
                    node: landNode(sheet.layer, land.anchor),
                    via: viaIds.has(land.anchor.id),
                  });
              },
              spend,
            );
            appendCutSheet(
              part.polygon,
              part.source,
              electrodes,
              base,
              thickness,
              meshPitchMm === undefined,
              (polygon) => {
                if (sheet.junctionIndex) {
                  const fragment = indexedPolygon(polygon);
                  const hits: JunctionPoint[] = [];
                  queryBoundsIndex(
                    sheet.junctionIndex,
                    fragment,
                    0,
                    (junction) => {
                      spend(junction.vertices + fragment.vertices);
                      if (intersectPolygons([junction.polygon], [polygon]).length)
                        hits.push(junction);
                    },
                    spend,
                  );
                  if (hits.length === 1) {
                    const junction = hits[0];
                    const node = junctionNodes.get(junction) ?? addNode();
                    junctionNodes.set(junction, node);
                    return node;
                  }
                }
                return addNode();
              },
              (from, to, length, width, face) =>
                connect(sheet.layer, from, to, length, width, face),
              spend,
            );
            continue;
          }
          const { x, y, pitch, rows, cols } = base;
          const step = mm(pitch);
          let above: Cell[][] = [];
          for (let row = 0; row < rows; row++) {
            const top = y + row * pitch;
            const bottom = top + pitch;
            spend(part.vertices);
            const band = intersectPolygons(
              [part.polygon],
              [rectangle(x, top, x + cols * pitch, bottom)],
              true,
            );
            const bandVertices = band.map(indexedPolygon).reduce((n, p) => n + p.vertices, 0);
            const current: Cell[][] = [];
            for (let col = 0; col < cols; col++) {
              const left = x + col * pitch;
              const right = left + pitch;
              spend(bandVertices);
              const fragments = intersectPolygons(
                band,
                [rectangle(left, top, right, bottom)],
                true,
              );
              const cells = fragments.map((polygon): Cell => {
                const fragment = indexedPolygon(polygon);
                spend(fragment.vertices);
                const contacts: { id: number; length: number; width: number }[] = [];
                queryBoundsIndex(
                  sheet.landIndex,
                  fragment,
                  0,
                  (land) => {
                    spend(fragment.vertices + land.vertices);
                    const contact = intersectPolygons([polygon], [land.polygon]);
                    const area = contact.reduce((sum, piece) => sum + polygonArea(piece), 0);
                    if (!(area > 0)) return;
                    const { x: cx, y: cy } = land.anchor.center;
                    const distance = Math.hypot(
                      cx - mm(left + pitch / 2),
                      cy - mm(top + pitch / 2),
                    );
                    contacts.push({
                      id: landNode(sheet.layer, land.anchor),
                      length: Math.max(step / 4, distance),
                      width: Math.sqrt(area),
                    });
                  },
                  spend,
                );
                const node = addNode();
                recordCell?.(sheet.layer, node, polygon);
                const faces = cellFaces(polygon, left, top, right, bottom);
                const end = { x: mm(left + pitch / 2), y: mm(top + pitch / 2) };
                for (const neighbor of current[col - 1] ?? []) {
                  const width = sharedWidth(faces[0], neighbor.faces[1], spend);
                  if (width > 0 && node !== neighbor.node)
                    connect(sheet.layer, neighbor.node, node, step, width, {
                      start: { x: end.x - step, y: end.y },
                      end,
                    });
                }
                for (const neighbor of above[col] ?? []) {
                  const width = sharedWidth(faces[2], neighbor.faces[3], spend);
                  if (width > 0 && node !== neighbor.node)
                    connect(sheet.layer, neighbor.node, node, step, width, {
                      start: { x: end.x, y: end.y - step },
                      end,
                    });
                }
                for (const c of contacts) connect(sheet.layer, c.id, node, c.length, c.width);
                return { node, faces };
              });
              current.push(cells);
            }
            above = current;
          }
        }
        for (const [junction, node] of junctionNodes)
          markJunction(sheet.layer, node, junction.point);
      }
    },
  };
}
