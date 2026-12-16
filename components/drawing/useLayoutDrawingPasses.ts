import { useMemo, useState } from 'react';
import { createCopperTriangles, type ZoneOutlineDrawing } from '../pcbPresentationAnalysis';
import type { BoardLayer, BoardZone, CopperLayer, Footprint, PCB } from '@/lib/pcb';
import type { PCBDisplay } from '@/lib/pcb-display';
import type { Polygon } from '@/lib/pcb-polygons';
import type { layoutFootprintLayerPasses } from '../layoutLayerPasses';
import { artworkPlanes } from './artwork';
import { zoomCaptionPlanes, zoomDrillPlane, zoomOutlinePlanes } from './layoutZoom';
import type { DrawingMask, PlanePaint, PlanePass } from './geometry';
import {
  createFillGeometry,
  fillPlanes,
  padPlanes,
  trackPlanes,
  type DrawingSelection,
  type viaPasses,
} from './layout';

// An empty pass releases the masked texture and restores vector ink. Retain its
// pixel budget so a transient mask never reallocates the other copper layers.
const maskedFill: PlanePaint = () => {};

type Options = DrawingSelection & {
  layers: PCBDisplay;
  copper: readonly CopperLayer[];
  board: Pick<PCB, 'tracks' | 'arcTracks' | 'graphics' | 'layers' | 'zones'>;
  partsById: Parameters<typeof zoomCaptionPlanes>[1];
  boardCaptions: Parameters<typeof zoomCaptionPlanes>[3];
  drillFootprints: readonly Footprint[];
  zoneOutlinePaths: ReadonlyMap<string, ZoneOutlineDrawing>;
  footprints: ReturnType<typeof layoutFootprintLayerPasses>;
  netNames: ReadonlyMap<string, string>;
  placementId?: string;
  inspectedPadId: string;
  viaLayer?: BoardLayer;
  vias: ReturnType<typeof viaPasses>;
  zones: readonly BoardZone[];
  owners: ReadonlyMap<string, string>;
  locked: ReadonlySet<string>;
  fills: ReadonlyMap<string, Polygon[]>;
  paintFills: boolean;
  vectorFills?: ReadonlySet<BoardLayer>;
  trackMasks?: ReadonlyMap<BoardLayer, DrawingMask>;
};

const none: ReadonlySet<string> = new Set();

function relevant(ids: ReadonlySet<string>, selected: ReadonlySet<string>) {
  for (const id of selected) if (ids.has(id)) return selected;
  return none;
}

/** Keep track-coordinate previews independent of pads, artwork and especially
 * static pours. These keys refer only to the current editor's display inputs. */
export function useLayoutDrawingPasses({
  board: { tracks, arcTracks, graphics, layers: boardLayers, zones: boardZones },
  footprints: { pads, graphics: bodies, captions },
  partsById,
  boardCaptions,
  drillFootprints,
  zoneOutlinePaths,
  netNames,
  layers,
  copper,
  vias,
  viaLayer,
  placementId,
  inspectedPadId,
  selected,
  highlighted,
  hidden,
  zones,
  fills,
  paintFills,
  vectorFills,
  trackMasks,
  owners,
  locked,
}: Options) {
  const fillIds = useMemo(
    () => new Set([...zones.map((zone) => zone.id), ...owners.values()]),
    [zones, owners],
  );
  const padIds = useMemo(
    () => new Set([...pads.map((pass) => pass.footprint.id), ...vias.map((pass) => pass.via.id)]),
    [pads, vias],
  );
  const artworkIds = useMemo(
    () => new Set([...bodies.map((pass) => pass.footprint.id), ...graphics.map((g) => g.id)]),
    [bodies, graphics],
  );
  const detailIds = useMemo(() => {
    const ids = new Set(boardZones.map((zone) => zone.id));
    for (const { footprint, layer } of captions) {
      ids.add(footprint.id);
      for (const g of footprint.graphics) if (g.kind === 'text' && g.layer === layer) ids.add(g.id);
    }
    for (const run of boardCaptions.values()) for (const g of run) ids.add(g.id);
    for (const f of drillFootprints) ids.add(f.id);
    for (const { via } of vias) ids.add(via.id);
    return ids;
  }, [captions, boardCaptions, drillFootprints, vias, boardZones]);
  const markedDetails = relevant(detailIds, selected);
  const markedFills = relevant(fillIds, selected);
  const markedPads = relevant(padIds, selected);
  const markedArtwork = relevant(artworkIds, selected);
  const [tessellate] = useState(() => createCopperTriangles());
  const fillGeometry = useMemo(() => createFillGeometry(fills, tessellate), [fills, tessellate]);
  const fillInk = useMemo(
    () =>
      paintFills &&
      fillPlanes(zones, fillGeometry, owners, locked, {
        selected: markedFills,
        highlighted,
        hidden,
      }),
    [paintFills, zones, fillGeometry, owners, locked, markedFills, highlighted, hidden],
  );
  const trackInk = useMemo(
    () => trackPlanes({ layers, copper, tracks, arcTracks, selected, highlighted, hidden }),
    [layers, copper, tracks, arcTracks, selected, highlighted, hidden],
  );
  const padInk = useMemo(
    () =>
      padPlanes({
        layers,
        copper,
        pads,
        netNames,
        placementId,
        inspectedPadId,
        viaLayer,
        vias,
        selected: markedPads,
        highlighted,
        hidden,
      }),
    [
      layers,
      copper,
      pads,
      netNames,
      placementId,
      inspectedPadId,
      viaLayer,
      vias,
      markedPads,
      highlighted,
      hidden,
    ],
  );
  const artworkInk = useMemo(
    () => artworkPlanes(bodies, graphics, layers, markedArtwork, hidden?.footprints, placementId),
    [bodies, graphics, layers, markedArtwork, hidden?.footprints, placementId],
  );
  const zoomInk = useMemo(() => {
    // Moved or temporarily hidden footprints have independent vector overlays.
    if (placementId || hidden) return [];
    const passes = zoomCaptionPlanes(captions, partsById, markedDetails, boardCaptions);
    for (const [name, paint] of zoomOutlinePlanes(
      copper,
      boardZones,
      zoneOutlinePaths,
      layers,
      markedDetails,
    ))
      passes.set(name, paint);
    if (drillFootprints.length || vias.length)
      passes.set(
        'drills',
        zoomDrillPlane(
          { layers: boardLayers },
          drillFootprints,
          vias,
          layers,
          markedDetails,
          highlighted,
          inspectedPadId,
        ),
      );
    return passes;
  }, [
    placementId,
    hidden,
    captions,
    boardCaptions,
    partsById,
    markedDetails,
    copper,
    boardZones,
    zoneOutlinePaths,
    layers,
    boardLayers,
    drillFootprints,
    vias,
    highlighted,
    inspectedPadId,
  ]);
  return useMemo(() => {
    const passes = new Map<string, PlanePass>([...trackInk, ...padInk, ...artworkInk, ...zoomInk]);
    if (fillInk)
      for (const [layer, paint] of fillInk) {
        const mask = trackMasks?.get(layer);
        passes.set(
          'fill-' + layer,
          mask ? { paint, mask } : vectorFills?.has(layer) ? maskedFill : paint,
        );
      }
    return passes;
  }, [trackInk, padInk, artworkInk, zoomInk, fillInk, vectorFills, trackMasks]);
}
