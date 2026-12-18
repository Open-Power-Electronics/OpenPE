import type { EditorView } from './EditorViewSwitch';

export const drawingModes = {
  symbol: { label: 'Symbol', editor: 'canvas' },
  footprint: { label: 'Footprint', editor: 'layout' },
  step: { label: 'Model', editor: '3d' },
} as const;

export type DrawingTab = keyof typeof drawingModes;

export const drawingTabForView: Record<EditorView, DrawingTab> = {
  canvas: 'symbol',
  layout: 'footprint',
  '3d': 'step',
  source: 'symbol',
};

