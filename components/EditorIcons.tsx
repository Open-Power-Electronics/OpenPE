import { createLucideIcon } from 'lucide-react';
export { Cpu as FootprintIcon } from 'lucide-react';

// Adapted from Microsoft VS Code Codicons source-control.svg.
// Round nodes and balanced branch spacing use the shared 2-unit stroke.
// Attribution and pinned source: public/licenses/vscode-codicons.txt (CC BY 4.0).
export const GitIcon = createLucideIcon('Git', [
  ['path', { d: 'M5.5 8v8', key: 'stem' }],
  ['path', { d: 'M5.5 16a2.5 2.5 0 0 1 2.5-2.5h8a2.5 2.5 0 0 0 2.5-2.5', key: 'branch' }],
  ['circle', { cx: '5.5', cy: '5.5', r: '2.5', key: 'head' }],
  ['circle', { cx: '5.5', cy: '18.5', r: '2.5', key: 'base' }],
  ['circle', { cx: '18.5', cy: '8.5', r: '2.5', key: 'fork' }],
]);

// KiCad 10 add_line.svg (Draw Wires), adapted to the shared monochrome palette.
// Attribution and source: public/licenses/kicad-icons.txt (CC BY-SA 4.0).
export const WireIcon = createLucideIcon('Wire', [['path', { d: 'M21 3 3 21', key: 'wire' }]]);

export const EuclideanDistanceIcon = createLucideIcon('EuclideanDistance', [
  ['line', { x1: '6.8', y1: '17.2', x2: '17.2', y2: '6.8', key: 'distance' }],
  ['circle', { cx: '5', cy: '19', r: '2.5', key: 'start' }],
  ['circle', { cx: '19', cy: '5', r: '2.5', key: 'end' }],
]);

export const SchematicIcon = createLucideIcon('Schematic', [
  ['path', { d: 'M5 3h8v6H5z', key: 'resistor' }],
  ['path', { d: 'M2 6h3m8 0h9m-4 0v6m-4 0h8m-8 4h8m-4 0v4', key: 'circuit' }],
  ['path', { d: 'M14 20h8l-4 3Z', key: 'ground' }],
]);

// A broad IEC resistor body and two leads stay legible at toolbar sizes.
export const SymbolIcon = createLucideIcon('Symbol', [
  ['rect', { x: '6', y: '7', width: '12', height: '10', key: 'resistor' }],
  ['path', { d: 'M2 12h4m12 0h4', key: 'terminals' }],
]);

export const NumericalLimitsIcon = createLucideIcon('NumericalLimits', [
  ['rect', { x: '2', y: '5', width: '20', height: '14', rx: '2', key: 'input' }],
  ['path', { d: 'M6 10l2-2v8m-2 0h4', key: 'digit' }],
  ['path', { d: 'm15 10 2-2 2 2m-4 4 2 2 2-2', key: 'arrows' }],
]);

// Original cross-view glyph: a component lead points into the destination view.
// The solid node identifies the highlighted target without implying a design edit.
export const ComponentHighlightIcon = createLucideIcon('ComponentHighlight', [
  ['rect', { x: '3', y: '9', width: '5', height: '6', rx: '1', key: 'component' }],
  ['path', { d: 'M1 12h2m5 0h6m-3-3 3 3-3 3', key: 'association' }],
  ['path', { d: 'M12 7V4h9v16h-9v-3', key: 'destination' }],
  [
    'circle',
    { cx: '17.5', cy: '12', r: '1.5', fill: 'currentColor', stroke: 'none', key: 'target' },
  ],
]);

export const ModelIcon = createLucideIcon('Model', [
  ['path', { d: 'M3 8h7v8h5v5H3Z', key: 'profile' }],
  ['path', { d: 'm3 8 6-5h7v8h5v5l-6 5', key: 'extrusion' }],
  ['path', { d: 'm10 8 6-5m-6 13 6-5m-1 5 6-5', key: 'edges' }],
]);

export const ExtrudeIcon = createLucideIcon('Extrude', [
  ['path', { d: 'm3 13 9-5 9 5-9 5Z', key: 'profile' }],
  ['path', { d: 'M3 13v5l9 5 9-5v-5m-9 5v5', key: 'depth' }],
  ['path', { d: 'M12 11V2m-4 4 4-4 4 4', key: 'direction' }],
]);
