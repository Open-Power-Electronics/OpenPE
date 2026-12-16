import type { BoardLayer, Footprint, Pad, PCB } from '../lib/pcb';
import { padCopperLayers } from '../lib/pcb-connectivity';
import {
  pcbPadBodyLayers,
  pcbPadPaintLayer,
  pcbPadSilkscreenDisplayLayers,
  type PCBDisplay,
} from '../lib/pcb-display';

export type LayoutFootprintLayerPass = {
  id: string;
  footprint: Footprint;
  layer: BoardLayer;
};

export type LayoutPadPass = { footprint: Footprint; pad: Pad; layer: BoardLayer };

export function visibleDrillPads(
  board: Pick<PCB, 'layers'>,
  footprint: Footprint,
  layers: PCBDisplay,
) {
  if (!layers.footprints) return [];
  return footprint.pads.filter(
    (pad) =>
      pad.drill &&
      (pad.removeUnusedLayers
        ? padCopperLayers(board, footprint, pad)
        : pcbPadBodyLayers(board, footprint, pad)
      ).some((layer) => layers[layer]),
  );
}

/** Sparse presentation records retain native objects while giving every layer pass its own key. */
export function layoutFootprintLayerPasses(
  board: Pick<PCB, 'layers' | 'footprints'>,
  display: PCBDisplay,
  paintOrder: readonly BoardLayer[],
): {
  graphics: LayoutFootprintLayerPass[];
  captions: LayoutFootprintLayerPass[];
  pads: LayoutPadPass[];
} {
  const graphics: LayoutFootprintLayerPass[] = [];
  const captions: LayoutFootprintLayerPass[] = [];
  const pads: LayoutPadPass[] = [];
  if (!display.footprints) return { graphics, captions, pads };
  const visibleOrder = [...new Set(paintOrder)].filter((layer) => display[layer]);
  const visible = new Set(visibleOrder);
  for (const footprint of board.footprints) {
    const graphicLayers = new Set<BoardLayer>();
    const captionLayers = new Set<BoardLayer>();
    for (const graphic of footprint.graphics) {
      if (!visible.has(graphic.layer)) continue;
      if (graphic.kind === 'text') {
        if (!graphic.text?.hidden) captionLayers.add(graphic.layer);
      } else graphicLayers.add(graphic.layer);
    }
    for (const point of footprint.referencePoints ?? [])
      if (visible.has(point.layer)) graphicLayers.add(point.layer);
    if (display.zoneOutlines)
      for (const zone of footprint.zones ?? [])
        if (visible.has(zone.layer)) graphicLayers.add(zone.layer);
    for (const pad of footprint.pads) {
      const padLayers = pcbPadBodyLayers(board, footprint, pad);
      const owner = pcbPadPaintLayer(padLayers, display, paintOrder);
      if (owner) {
        graphicLayers.add(owner);
        pads.push({ footprint, pad, layer: owner });
      }
      for (const layer of pcbPadSilkscreenDisplayLayers(pad))
        if (visible.has(layer)) graphicLayers.add(layer);
    }
    const referenceLayer = footprint.side === 'front' ? 'F.SilkS' : 'B.SilkS';
    if (
      visible.has(referenceLayer) &&
      !footprint.graphics.some((graphic) => graphic.text?.property === 'Reference')
    )
      captionLayers.add(referenceLayer);
    for (const layer of visibleOrder) {
      const pass = { id: `${footprint.id}:${layer}`, footprint, layer };
      if (graphicLayers.has(layer)) graphics.push(pass);
      if (captionLayers.has(layer)) captions.push(pass);
    }
  }
  return { graphics, captions, pads };
}
