import * as THREE from 'three';
import {
  hasNativePCBPadMachining,
  hasPCBGraphicMask,
  hasPCBTrackMask,
  type BoardLine,
  type PCB,
} from '@/lib/pcb';
import { pcbViaCopperLayers, pcbViaHasTreatment } from '@/lib/pcb-native-via';
import { pcbPadOnLayer, pcbViaDiameter } from '@/lib/pcb-padstack';
import { pcbPadDisplayLayers } from '@/lib/pcb-display';
import { pcbStrokeText } from '@/lib/pcb-stroke-text';
import { solderMaskOpenings } from '@/lib/pcb-solder-mask';
import {
  modelBoardPolygons,
  circlePolygon,
  padDrillPolygon,
  filledCopperPolygons,
  graphicPolygons,
  displayPadPolygons,
  strokePolygon,
  subtractPolygons,
  intersectPolygons,
  type Polygon,
} from '@/lib/pcb-polygons';
import type { ModelCheckIssue } from './model-checks';

export type BoardGeometryRequest = {
  board: PCB;
  silkGraphics: BoardLine[];
  surfaceVertices: number;
};

type BoardMesh = {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index?: Uint16Array | Uint32Array;
  groups: THREE.BufferGeometry['groups'];
};

type BoardSurface =
  | { kind: 'substrate'; z: number; mesh: BoardMesh }
  | { kind: 'mask'; z: number; layer: string; mesh: BoardMesh }
  | { kind: 'copper' | 'silkscreen'; z: number; layer: string; mesh: BoardMesh; pour: boolean }
  | { kind: 'labels'; z: number; layer: string; texts: BoardLine[]; body: Polygon[] };

export type BoardGeometry = {
  frame: { minX: number; minY: number; maxX: number; maxY: number };
  surfaces: BoardSurface[];
  issues: ModelCheckIssue[];
};

export type BoardGeometryReply =
  | { type: 'checkpoint' }
  | { type: 'complete'; result: BoardGeometry }
  | { type: 'error'; error: string };

// Transfer Three's original attribute arrays. Group order, index width and the
// unindexed laminate are significant to picking, rendering and the physical scene.
function describeMesh(geometry: THREE.BufferGeometry): BoardMesh {
  const { position, normal, uv } = geometry.attributes;
  const index = geometry.index?.array;
  if (
    !(position.array instanceof Float32Array) ||
    !(normal.array instanceof Float32Array) ||
    !(uv.array instanceof Float32Array) ||
    (index && !(index instanceof Uint16Array || index instanceof Uint32Array))
  )
    throw new Error('Unsupported Assembly surface attributes.');
  return {
    position: position.array,
    normal: normal.array,
    uv: uv.array,
    index,
    groups: geometry.groups,
  };
}

export function boardGeometryTransfers(result: BoardGeometry) {
  const buffers: Transferable[] = [];
  for (const surface of result.surfaces) {
    if (surface.kind === 'labels') continue;
    const { position, normal, uv, index } = surface.mesh;
    buffers.push(position.buffer, normal.buffer, uv.buffer);
    if (index) buffers.push(index.buffer);
  }
  return buffers;
}

export function restoreBoardMesh(mesh: BoardMesh) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
  if (mesh.index) geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  geometry.groups = mesh.groups;
  return geometry;
}

const modelSilkscreenGeometryLimit = 8192;

const verticesInPolygon = (polygon: Polygon) =>
  polygon.outer.length + polygon.holes.reduce((total, hole) => total + hole.length, 0);
const polygonVertices = (polygons: Polygon[]) =>
  polygons.reduce((count, polygon) => count + verticesInPolygon(polygon), 0);

function* previewTrackPolygons(board: PCB, layer: PCB['layers'][number]) {
  for (const track of board.tracks)
    if (track.layer === layer) yield* strokePolygon([track.start, track.end], track.width);
  for (const track of board.arcTracks ?? [])
    if (track.layer === layer) yield* graphicPolygons({ ...track, kind: 'arc' });
}

function* previewPadPolygons(board: PCB, layer: PCB['layers'][number]) {
  for (const footprint of board.footprints)
    for (const pad of footprint.pads)
      if (pcbPadDisplayLayers(board, footprint, pad).includes(layer))
        yield* displayPadPolygons(footprint, pcbPadOnLayer(pad, layer));
}

function shape(p: Polygon) {
  const outline = new THREE.Shape(p.outer.map((v) => new THREE.Vector2(v.x, -v.y)));
  outline.holes = p.holes.map(
    (hole) => new THREE.Path(hole.map((v) => new THREE.Vector2(v.x, -v.y))),
  );
  return outline;
}

/** One bounded board build shared by the module Worker and the local scene.
 * A checkpoint separates every independent clipping or triangulation phase.
 * Saved copper is read verbatim. This job never fills a zone or modifies a board. */
export async function buildModelBoard(
  { board, silkGraphics, surfaceVertices }: BoardGeometryRequest,
  checkpoint: () => Promise<void>,
): Promise<BoardGeometry> {
  const surfaces: BoardSurface[] = [];
  const issues: ModelCheckIssue[] = [];
  const omittedLayers = new Set<string>();
  const omitSurface = (layer: string) => {
    if (omittedLayers.has(layer)) return;
    omittedLayers.add(layer);
    issues.push({
      code: 'surface-preview-budget',
      message: `${layer}: some surface detail exceeds the Assembly preview budget.`,
      subject: layer,
      severity: 'warning',
    });
  };
  const boundary = modelBoardPolygons(board);

  const frame = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const polygon of boundary)
    for (const { x, y } of polygon.outer) {
      frame.minX = Math.min(frame.minX, x);
      frame.minY = Math.min(frame.minY, y);
      frame.maxX = Math.max(frame.maxX, x);
      frame.maxY = Math.max(frame.maxY, y);
    }
  const boardVertices = polygonVertices(boundary);
  let drillVertices = boardVertices;
  const padHoles: Polygon[] = [];
  drillPreparation: for (const footprint of board.footprints) {
    for (const pad of footprint.pads) {
      if (!pad.drill) continue;
      const outer = padDrillPolygon(footprint, pad);
      drillVertices += outer.length;
      if (drillVertices > surfaceVertices) break drillPreparation;
      padHoles.push({ outer, holes: [] });
    }
  }
  const viaGeometry: { via: PCB['vias'][number]; layers: readonly string[]; hole: Polygon }[] = [];
  for (const via of board.vias) {
    if (drillVertices > surfaceVertices) break;
    const outer = circlePolygon(via, via.drill / 2);
    drillVertices += outer.length;
    if (drillVertices > surfaceVertices) break;
    viaGeometry.push({
      via,
      layers: pcbViaCopperLayers(board.layers, via),
      hole: { outer, holes: [] },
    });
  }
  const throughHoles = padHoles.concat(
    viaGeometry
      .filter(({ layers }) => layers.length === board.layers.length)
      .map(({ hole }) => hole),
  );
  const drilled =
    drillVertices <= surfaceVertices ? subtractPolygons(boundary, throughHoles) : null;
  const showHoles = drilled !== null && polygonVertices(drilled) <= surfaceVertices;
  if (!showHoles)
    issues.push({
      code: 'drill-preview-budget',
      message: 'Drill holes and board surface detail exceed the Assembly preview budget.',
      severity: 'warning',
    });
  const layerHoles = new Map<string, Polygon[]>(
    (showHoles ? board.layers : []).map((layer) => [
      layer,
      padHoles.concat(
        viaGeometry.filter(({ layers }) => layers.includes(layer)).map(({ hole }) => hole),
      ),
    ]),
  );
  const body = showHoles ? drilled : boundary;
  await checkpoint();
  if (body.length) {
    surfaces.push({
      kind: 'substrate',
      z: -board.thickness / 2,
      mesh: describeMesh(
        new THREE.ExtrudeGeometry(body.map(shape), {
          depth: board.thickness,
          bevelEnabled: false,
        }),
      ),
    });
  }
  await checkpoint();
  const surface = async (
    kind: 'copper' | 'silkscreen',
    polygons: Iterable<Polygon>,
    z: number,
    physicalLayer: string,
    pour = false,
  ) => {
    const physicalHoles =
      layerHoles.get(physicalLayer) ??
      layerHoles.get(physicalLayer.startsWith('B.') ? 'B.Cu' : 'F.Cu') ??
      throughHoles;
    const holes = polygonVertices(physicalHoles);
    const bounded: Polygon[] = [];
    let vertices = boardVertices + holes;
    for (const polygon of polygons) {
      vertices += verticesInPolygon(polygon);
      if (vertices > surfaceVertices) {
        omitSurface(physicalLayer);
        return;
      }
      bounded.push(polygon);
    }
    if (!bounded.length) return;
    await checkpoint();
    const inside = intersectPolygons(bounded, boundary);
    if (polygonVertices(inside) + holes > surfaceVertices) {
      omitSurface(physicalLayer);
      return;
    }
    await checkpoint();
    const clipped = subtractPolygons(inside, physicalHoles);
    // A short routed stub can lie wholly inside a via drill. There is
    // no surface to transfer once clipping has removed its last polygon.
    if (!clipped.length) return;
    if (polygonVertices(clipped) > surfaceVertices) {
      omitSurface(physicalLayer);
      return;
    }
    await checkpoint();

    surfaces.push({
      kind,
      z,
      pour,
      layer: physicalLayer,
      mesh: describeMesh(new THREE.ShapeGeometry(clipped.map(shape))),
    });
    await checkpoint();
  };
  if (hasPCBTrackMask(board))
    issues.push({
      code: 'track-mask',
      message:
        'Assembly omits native track mask openings. Layout shows openings from explicit margins.',
      severity: 'warning',
    });
  if (hasPCBGraphicMask(board))
    issues.push({
      code: 'graphic-mask',
      message: 'Assembly omits native copper graphic mask openings. Source retains these openings.',
      severity: 'warning',
    });
  if (hasNativePCBPadMachining(board))
    issues.push({
      code: 'pad-machining',
      message:
        'Assembly shows the primary drill geometry for pads with machining or press-fit settings. Open the native board in KiCad for depth cuts.',
      severity: 'warning',
    });
  if (board.vias.some((via) => via.span || via.backdrills || pcbViaHasTreatment(via.treatment)))
    issues.push({
      code: 'via-treatment',
      message:
        'Assembly shows via rings on their native copper layers. It omits partial-depth bores and via treatments from the substrate.',
      severity: 'warning',
    });
  if (board.vias.some((via) => via.removeUnusedLayers))
    issues.push({
      code: 'via-rings',
      message:
        'Assembly shows retained end and saved zone rings on vias with unused-layer removal. Verify additional connected rings in KiCad.',
      severity: 'warning',
    });
  let fills = new Map<string, Polygon[]>();
  try {
    if (showHoles) fills = filledCopperPolygons(board);
  } catch (e) {
    issues.push({ code: 'copper-preview', message: (e as Error).message, severity: 'error' });
  }
  await checkpoint();
  for (const [layerIndex, layer] of board.layers.entries()) {
    if (!boundary.length || !showHoles) break;
    const side = layer === 'F.Cu' ? 'front' : layer === 'B.Cu' ? 'back' : null;
    const z = side
      ? (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.015)
      : board.thickness / 2 - (board.thickness * layerIndex) / (board.layers.length - 1);
    await surface(
      'copper',
      previewTrackPolygons(board, layer),
      z,

      layer,
    );
    await surface(
      'copper',
      viaGeometry.flatMap(({ via, layers }) => {
        const diameter = pcbViaDiameter(via, layer);
        return diameter > 0 && layers.includes(layer)
          ? [{ outer: circlePolygon(via, diameter / 2), holes: [] }]
          : [];
      }),
      z,

      layer,
    );
    await surface(
      'copper',
      previewPadPolygons(board, layer),
      z,

      layer,
    );
    const zones = [...board.zones, ...board.footprints.flatMap((f) => f.zones ?? [])]
      .filter((zone) => zone.layer === layer)
      .flatMap((zone) => fills.get(zone.id) ?? []);
    await surface(
      'copper',
      zones,
      side ? (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.01) : z,

      layer,
      true,
    );
    if (!side) continue;
    const maskLayer = side === 'front' ? 'F.Mask' : 'B.Mask';
    let mask: ReturnType<typeof solderMaskOpenings> | undefined;
    try {
      mask = solderMaskOpenings(board, side);
    } catch (error) {
      issues.push({
        code: 'mask-preview',
        message: `${maskLayer}: ${(error as Error).message}`,
        subject: maskLayer,
        severity: 'warning',
      });
    }
    if (mask?.omittedText)
      issues.push({
        code: 'solder-mask-artwork',
        message: `${side === 'front' ? 'Front' : 'Back'} solder mask text and dimensions are not shown in 3D. Check the native export in KiCad.`,
        subject: maskLayer,
        severity: 'warning',
      });
    if (mask && polygonVertices(body) + polygonVertices(mask.openings) <= surfaceVertices) {
      const maskShape = subtractPolygons(body, mask.openings);
      await checkpoint();
      if (polygonVertices(maskShape) > surfaceVertices) omitSurface(maskLayer);
      else if (maskShape.length) {
        surfaces.push({
          kind: 'mask',
          z: (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.02),
          layer: maskLayer,
          mesh: describeMesh(new THREE.ShapeGeometry(maskShape.map(shape))),
        });
      }
    } else if (mask) omitSurface(maskLayer);
    await checkpoint();
    const silk = silkGraphics.filter((g) => g.layer === (side === 'front' ? 'F.SilkS' : 'B.SilkS'));
    await surface(
      'silkscreen',
      silk.filter((g) => !g.text && !g.dimension).flatMap(graphicPolygons),
      (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.025),

      side === 'front' ? 'F.SilkS' : 'B.SilkS',
    );
    const inkPolygons: Polygon[] = [];
    const texts: typeof silk = [];
    let remainingCharacters = modelSilkscreenGeometryLimit;
    let remainingSegments = modelSilkscreenGeometryLimit;
    for (const graphic of silk) {
      const text = graphic.text;
      if (!text || text.hidden) continue;
      if (!graphic.textBox && remainingSegments > 0 && text.value.length <= remainingCharacters) {
        remainingCharacters -= text.value.length;
        const ink = pcbStrokeText(text, graphic.start);
        if ('paths' in ink) {
          const segments = ink.paths.reduce((total, path) => total + path.length - 1, 0);
          if (segments <= remainingSegments) {
            remainingSegments -= segments;
            for (const path of ink.paths) inkPolygons.push(...strokePolygon(path, ink.width));
            continue;
          }
        }
      }
      texts.push(graphic);
    }
    await surface(
      'silkscreen',
      inkPolygons,
      (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.03),

      side === 'front' ? 'F.SilkS' : 'B.SilkS',
    );

    if (texts.length)
      surfaces.push({
        kind: 'labels',
        texts,
        body,
        z: (side === 'front' ? 1 : -1) * (board.thickness / 2 + 0.035),
        layer: side === 'front' ? 'F.SilkS' : 'B.SilkS',
      });
    await checkpoint();
  }
  return { frame, surfaces, issues };
}
