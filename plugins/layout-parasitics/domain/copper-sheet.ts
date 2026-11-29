import type { CopperLayer, PCB } from '../../../lib/pcb';
import {
  makeBoundsIndex,
  polygonEdges,
  queryBoundsIndex,
  type BoundsIndex,
  type GeometryBounds,
} from '../../../lib/pcb-collision';
import {
  circlePolygon,
  filledCopperPolygons,
  intersectPolygons,
  padDrillPolygon,
  polygonArea,
  polygonResolution,
  strokePolygon,
  subtractPolygons,
  unionCopperPolygons,
  worldZones,
  type Polygon,
} from '../../../lib/pcb-polygons';
import type { CenteredPCBTrackAnchor } from '../../../lib/pcb-track-anchors';

const meshCellLimit = 1536;
const meshVertexLimit = 120_000;
const meshWorkLimit = 8_000_000;
const limitMessage = 'The selected net exceeds the Layout Parasitics copper mesh limit.';
const grid = (value: number) => Math.round(value / polygonResolution);
const mm = (value: number) => value * polygonResolution;
const rings = ({ outer, holes }: Polygon) => [outer, ...holes];

type IndexedPolygon = GeometryBounds & { polygon: Polygon; vertices: number };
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
  parts: IndexedPolygon[];
  landIndex: BoundsIndex<Land>;
};

function indexedPolygon(polygon: Polygon): IndexedPolygon {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const { x, y } of polygon.outer) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return {
    ...bounds,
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

function gridFor(part: IndexedPolygon, nominal: number) {
  const x = grid(part.minX),
    y = grid(part.minY),
    w = grid(part.maxX) - x,
    h = grid(part.maxY) - y;
  const pitch = Math.min(nominal, Math.max(1, Math.ceil(Math.max(w, h) / 2)));
  return { x, y, pitch, cols: Math.ceil(w / pitch), rows: Math.ceil(h / pitch) };
}

/** Clip saved physical copper without refilling it. Track capsules and ideal
 * lands are unioned before gridding so coincident metal supplies one sheet. */
export function prepareCopperSheets(
  board: PCB,
  netId: string,
  tracks: PCB['tracks'],
  anchors: CenteredPCBTrackAnchor[],
) {
  const zones = worldZones(board).filter(
    (zone) =>
      zone.netId === netId &&
      !zone.keepout &&
      zone.fillEnabled !== false &&
      zone.filledPolygons?.length &&
      board.layers.includes(zone.layer as CopperLayer),
  );
  let work = 0;
  const spend = (amount = 1) => {
    work += amount;
    if (work > meshWorkLimit) throw new Error(limitMessage);
  };
  const sheets: Sheet[] = [];
  if (zones.length) {
    const fills = filledCopperPolygons(board, netId);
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
      if (!zoneIds.length) continue;
      const saved = zoneIds.flatMap((id) => fills.get(id) ?? []);
      if (zoneIds.some((id) => !fills.get(id)?.length))
        throw new Error('A saved copper fill has no usable area at PCB clipping resolution.');
      const layerTracks = tracks.filter((track) => track.layer === layer);
      const trackPolygons = layerTracks.flatMap((track) => {
        const stroke = strokePolygon([track.start, track.end], track.width);
        if (!stroke.length) throw new Error('A copper track has no usable planar area.');
        return stroke;
      });
      const sources = [...saved, ...trackPolygons].map(indexedPolygon);
      const lands = anchors
        .filter((anchor) => anchor.layers.includes(layer))
        .map((anchor): Land => ({ ...indexedPolygon(anchor.polygon), anchor }));
      const input = [...sources, ...lands];
      const vertices = input.reduce((sum, item) => sum + item.vertices, 0);
      if (vertices > meshVertexLimit) throw new Error(limitMessage);
      spend(vertices);
      const sourceIndex = makeBoundsIndex(sources);
      const landIndex = makeBoundsIndex(lands);
      const parts: IndexedPolygon[] = [];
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
          const physical = intersectPolygons([part.polygon], candidates).length > 0;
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
          if (physical || attachedLands >= 2) parts.push(part);
        }
      }
      sheets.push({ layer, zoneIds, trackIds: layerTracks.map(({ id }) => id), parts, landIndex });
    }
  }

  let nominal = grid(1);
  const parts = sheets.flatMap((sheet) => sheet.parts);
  const cellCount = (pitch: number) =>
    parts.reduce((total, part) => {
      const { rows, cols } = gridFor(part, pitch);
      return total + rows * cols;
    }, 0);
  if (cellCount(Infinity) > meshCellLimit) throw new Error(limitMessage);
  while (cellCount(nominal) > meshCellLimit) nominal *= 2;
  const layers: CopperMeshLayer[] = sheets.map(({ layer, zoneIds, trackIds }) => ({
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
    }: {
      addNode: () => number;
      landNode: (layer: CopperLayer, anchor: CenteredPCBTrackAnchor) => number;
      connect: (
        layer: CopperLayer,
        from: number,
        to: number,
        lengthMm: number,
        widthMm: number,
      ) => void;
    }) {
      for (const sheet of sheets) {
        for (const part of sheet.parts) {
          const { x, y, pitch, rows, cols } = gridFor(part, nominal);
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
                const node = addNode();
                const faces = cellFaces(polygon, left, top, right, bottom);
                for (const neighbor of current[col - 1] ?? []) {
                  const width = sharedWidth(faces[0], neighbor.faces[1], spend);
                  if (width > 0) connect(sheet.layer, neighbor.node, node, step, width);
                }
                for (const neighbor of above[col] ?? []) {
                  const width = sharedWidth(faces[2], neighbor.faces[3], spend);
                  if (width > 0) connect(sheet.layer, neighbor.node, node, step, width);
                }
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
                    connect(
                      sheet.layer,
                      landNode(sheet.layer, land.anchor),
                      node,
                      Math.max(step / 4, distance),
                      Math.sqrt(area),
                    );
                  },
                  spend,
                );
                return { node, faces };
              });
              current.push(cells);
            }
            above = current;
          }
        }
      }
    },
  };
}
