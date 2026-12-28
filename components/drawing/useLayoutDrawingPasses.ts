import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ZoneOutlineDrawing } from '../layout/pcb-presentation-analysis';
import { createCopperTriangles } from './copper';
import type { BoardLayer, BoardZone, CopperLayer, Footprint, PCB } from '@/lib/pcb/board';
import type { PCBDisplay } from '@/lib/pcb/display';
import type { Polygon } from '@/lib/pcb/polygons';
import {
  stationaryExclusions,
  stationaryFootprintPasses,
  type layoutFootprintLayerPasses,
  type layoutTrackLayerPasses,
} from '../layout/layout-layer-passes';
import { artworkPlanes } from './artwork';
import { zoomCaptionPlanes, zoomDrillPlane, zoomOutlinePlanes } from './layout-zoom';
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
  pickup: DrawingSelection['hidden'];
  layers: PCBDisplay;
  copper: readonly CopperLayer[];
  board: Pick<PCB, 'graphics' | 'layers' | 'zones'>;
  tracks: ReturnType<typeof layoutTrackLayerPasses>;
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
  board: { graphics, layers: boardLayers, zones: boardZones },
  tracks,
  footprints: { pads: allPads, graphics: allBodies, captions },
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
  pickup,
  hidden,
  zones,
  fills,
  paintFills,
  vectorFills,
  trackMasks,
  owners,
  locked,
}: Options) {
  const separate = useMemo(() => stationaryExclusions(pickup, hidden), [pickup, hidden]);
  const excluded = separate?.footprints;
  const committed = useRef<{ pads: typeof allPads; bodies: typeof allBodies } | null>(null);
  const pads = useMemo(
    () => stationaryFootprintPasses(allPads, excluded, committed.current?.pads),
    [allPads, excluded],
  );
  const bodies = useMemo(
    () => stationaryFootprintPasses(allBodies, excluded, committed.current?.bodies),
    [allBodies, excluded],
  );
  useLayoutEffect(() => {
    committed.current = { pads, bodies };
  }, [pads, bodies]);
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
  const hiddenFills = hidden && relevant(fillIds, hidden.footprints) !== none ? hidden : null;
  const hiddenTracks = separate?.leads.size ? separate : null;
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
        hidden: hiddenFills,
      }),
    [paintFills, zones, fillGeometry, owners, locked, markedFills, highlighted, hiddenFills],
  );
  const trackInk = useMemo(
    () => trackPlanes({ layers, copper, tracks, selected, highlighted, hidden: hiddenTracks }),
    [layers, copper, tracks, selected, highlighted, hiddenTracks],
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
    ],
  );
  const artworkInk = useMemo(
    () => artworkPlanes(bodies, graphics, layers, markedArtwork, placementId),
    [bodies, graphics, layers, markedArtwork, placementId],
  );
  const outlines = useMemo(
    () => zoomOutlinePlanes(copper, boardZones, zoneOutlinePaths, layers, markedDetails),
    [copper, boardZones, zoneOutlinePaths, layers, markedDetails],
  );
  const drills = useMemo(
    () =>
      drillFootprints.length || vias.length
        ? zoomDrillPlane(
            { layers: boardLayers },
            drillFootprints,
            vias,
            layers,
            markedDetails,
            highlighted,
            inspectedPadId,
          )
        : undefined,
    [boardLayers, drillFootprints, vias, layers, markedDetails, highlighted, inspectedPadId],
  );
  const zoomInk = useMemo(() => {
    // Keep the parked GPU surfaces through pickup and cancellation. The
    // controller leaves their exact vectors visible while packages move.
    if (placementId) return [];
    const passes = zoomCaptionPlanes(captions, partsById, markedDetails, boardCaptions);
    for (const [name, paint] of outlines) passes.set(name, paint);
    if (drills) passes.set('drills', drills);
    return passes;
  }, [placementId, captions, partsById, markedDetails, boardCaptions, outlines, drills]);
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
