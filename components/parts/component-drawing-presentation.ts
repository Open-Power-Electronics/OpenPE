import { pcbBoardLayers } from '@/lib/pcb/layer-stack';
import { pcbLayerColor } from '@/lib/pcb/display';
import {
  componentModelEstimateColor,
  modelBoardDisplayColors,
  modelEdgeColors,
} from '../assembly/model-board-display';

export const symbolVisibility = [
  { id: 'graphics', label: 'Graphics', color: 'var(--symbol-physical)' },
  { id: 'pins', label: 'Pins', color: 'var(--symbol-physical)' },
  { id: 'pinNames', label: 'Pin names', color: 'var(--schematic-pin-name)' },
  { id: 'pinNumbers', label: 'Pin numbers', color: 'var(--schematic-pin-number)' },
  { id: 'origin', label: 'Origin', color: 'var(--line)' },
] as const;

export const footprintLayers = pcbBoardLayers.map((layer) => ({
  id: layer,
  label: layer,
  color: pcbLayerColor(layer),
}));

export const footprintObjects = [
  { id: 'pads', label: 'Pads', color: pcbLayerColor('F.Cu') },
  { id: 'padNumbers', label: 'Pad numbers', color: 'var(--pcb-pad-label)' },
  { id: 'drills', label: 'Drill holes', color: 'var(--canvas)' },
  { id: 'origin', label: 'Origin', color: 'var(--line)' },
] as const;

const hexColor = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

export const modelVisibility = [
  { id: 'references', label: 'Imported models', color: 'var(--muted)' },
  { id: 'solids', label: 'Solids', color: hexColor(componentModelEstimateColor) },
  {
    id: 'edges',
    label: 'Edges',
    color: `light-dark(${hexColor(modelEdgeColors.light)}, ${hexColor(modelEdgeColors.dark)})`,
  },
  { id: 'footprint', label: 'Footprint pads', color: hexColor(modelBoardDisplayColors.copper) },
  { id: 'referencePlane', label: 'Reference plane', color: 'var(--muted)' },
] as const;

function enabled<K extends string>(rows: readonly { id: K }[]) {
  return Object.fromEntries(rows.map(({ id }) => [id, true])) as Record<K, boolean>;
}

const openDrawers = { properties: true, visualization: true };

export const defaultDrawingPresentation = {
  symbol: {
    visible: enabled(symbolVisibility),
    drawers: openDrawers,
  },
  footprint: {
    visible: enabled([...footprintLayers, ...footprintObjects]),
    drawers: openDrawers,
    visualizationTab: 'Layers' as 'Layers' | 'Objects',
  },
  step: {
    visible: enabled(modelVisibility),
    orthographic: true,
    drawers: openDrawers,
    visualizationTab: 'Views' as 'Views' | 'Objects',
  },
};

export type DrawingPresentation = typeof defaultDrawingPresentation;
