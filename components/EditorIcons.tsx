import { Icon, createLucideIcon, type LucideProps } from 'lucide-react';
import { useId, type SVGProps } from 'react';
export { Cpu as FootprintIcon } from 'lucide-react';

export const AnnotationAreaIcon = createLucideIcon('AnnotationArea', [
  [
    'rect',
    {
      x: '3',
      y: '5',
      width: '18',
      height: '14',
      rx: '1',
      fill: 'currentColor',
      fillOpacity: '0.12',
      key: 'area',
    },
  ],
  [
    'path',
    { d: 'M1 3h5v5H1zM18 16h5v5h-5z', fill: 'currentColor', stroke: 'none', key: 'handles' },
  ],
]);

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

export const ReviewModeIcon = createLucideIcon('ReviewMode', [
  ['circle', { cx: '10.5', cy: '10.5', r: '8', key: 'lens' }],
  ['path', { d: 'M10.5 6v4.5l3 2M16.2 16.2l5.3 5.3', key: 'clock-handle' }],
]);

export const CommitHistoryIcon = createLucideIcon('CommitHistory', [
  ['path', { d: 'M5.5 9v6M12 6.5h9M12 17.5h7', key: 'log' }],
  ['circle', { cx: '5.5', cy: '6.5', r: '2.5', key: 'head' }],
  ['circle', { cx: '5.5', cy: '17.5', r: '2.5', key: 'parent' }],
]);

export const CompareVersionsIcon = createLucideIcon('CompareVersions', [
  ['rect', { x: '2', y: '4', width: '20', height: '16', rx: '2', key: 'frame' }],
  ['path', { d: 'M12 4v16M5 10h4M15 14h4M17 12v4', key: 'diff' }],
]);

export const RunIcon = createLucideIcon('Run', [
  [
    'path',
    {
      d: 'M7 5.5Q7 3.2 9 4.4l11 6.7q1.5 0.9 0 1.8L9 19.6Q7 20.8 7 18.5Z',
      fill: 'currentColor',
      stroke: 'none',
      key: 'play',
    },
  ],
]);

// KiCad 10 add_line.svg (Draw Wires), adapted to the shared monochrome palette.
// Attribution and source: public/licenses/kicad-icons.txt (CC BY-SA 4.0).
export const WireIcon = createLucideIcon('Wire', [['path', { d: 'M21 3 3 21', key: 'wire' }]]);

export const SpiceModelIcon = createLucideIcon('SpiceModel', [
  ['circle', { cx: '12', cy: '12', r: '10', key: 'source' }],
  ['path', { d: 'M6 12c2-5.3 4-5.3 6 0s4 5.3 6 0', key: 'sine' }],
]);

export const GroundIcon = createLucideIcon('Ground', [
  ['path', { d: 'M12 3v10M5 13h14l-7 8Z', key: 'ground' }],
]);

export const NetLabelIcon = createLucideIcon('NetLabel', [
  ['path', { d: 'M3 18h18M6 6h14M6 11h8', key: 'label' }],
  ['circle', { cx: '5', cy: '18', r: '2.5', fill: 'currentColor', stroke: 'none', key: 'anchor' }],
]);

export const GlobalLabelIcon = createLucideIcon('GlobalLabel', [
  ['path', { d: 'M2 12l6-7h13v14H8ZM10 12h6', key: 'flag' }],
]);

export const NoConnectIcon = createLucideIcon('NoConnect', [
  ['path', { d: 'M2 12h12m-6-6 12 12M8 18 20 6', key: 'pin' }],
]);

export const TrackIcon = createLucideIcon('Track', [
  ['circle', { cx: '4.5', cy: '18', r: '2.5', key: 'start' }],
  ['path', { d: 'M7 18h3l9.5-9.5', key: 'trace' }],
  ['circle', { cx: '19.5', cy: '6', r: '2.5', key: 'end' }],
]);

export const ThroughViaIcon = createLucideIcon('ThroughVia', [
  ['path', { d: 'M2 18.5h3.5l2-2M16.5 7.5l2-2H22', key: 'traces' }],
  ['circle', { cx: '12', cy: '12', r: '6.4', key: 'annulus' }],
  ['circle', { cx: '12', cy: '12', r: '2', key: 'drill' }],
]);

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

export function SheetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.05"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M3.25 1.75h6l3.5 3.5v9h-9.5zM9.25 1.75v3.5h3.5" />
      <path d="M8 7v2.25m-2.25 2v-2h4.5v2" />
      <circle cx="5.75" cy="11.5" r=".65" fill="currentColor" stroke="none" />
      <circle cx="10.25" cy="11.5" r=".65" fill="currentColor" stroke="none" />
    </svg>
  );
}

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

export const ImportDrawingIcon = createLucideIcon('ImportDrawing', [
  ['path', { d: 'M3.5 5h4.2v11H3.5zM10.8 5v3.5M3.5 19h8.1', key: 'library' }],
  ['circle', { cx: '15.9', cy: '12.2', r: '3.75', key: 'lens' }],
  ['path', { d: 'm18.6 14.9 3.2 3.2', key: 'handle' }],
]);

export const SymbolPinIcon = createLucideIcon('SymbolPin', [
  ['circle', { cx: '4.75', cy: '12', r: '2.75', key: 'connection' }],
  ['path', { d: 'M7.5 12H20m0-7v14', key: 'lead-and-body' }],
]);

export function PlaceDrawingIcon({ className = '', ...props }: LucideProps) {
  const maskId = useId();
  const arrowOutline = 'M14.4 12.75h4.25v3.6h2.85l-4.98 4.9-4.98-4.9h2.86Z';

  return (
    <Icon
      strokeWidth={1.85}
      {...props}
      className={`lucide-place-drawing ${className}`}
      iconNode={[
        [
          'path',
          {
            d: 'M6 4v15l12.5-7.5Z M2.8 7.7H6M2.8 15.3H6M18.5 11.5h2.6',
            mask: `url(#${maskId})`,
            key: 'amplifier',
          },
        ],
        [
          'path',
          { d: arrowOutline, fill: 'none', strokeWidth: '1.65', strokeLinejoin: 'miter', key: 'arrow' },
        ],
      ]}
    >
      <defs key="clearance">
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="white" stroke="none" />
          <path d={arrowOutline} fill="black" stroke="black" strokeWidth="3.1" />
        </mask>
      </defs>
    </Icon>
  );
}

export const PlacementOriginIcon = createLucideIcon('PlacementOrigin', [
  ['path', { d: 'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4', key: 'brackets' }],
  ['circle', { cx: '12', cy: '12', r: '2', key: 'origin' }],
]);

export const ModelIcon = createLucideIcon('Model', [
  ['path', { d: 'M3 8h7v8h5v5H3Z', key: 'profile' }],
  ['path', { d: 'm3 8 6-5h7v8h5v5l-6 5', key: 'extrusion' }],
  ['path', { d: 'm10 8 6-5m-6 13 6-5m-1 5 6-5', key: 'edges' }],
]);

export const AssemblyIcon = createLucideIcon('Assembly', [
  ['path', { d: 'm5 5.5 7-3.5 7 3.5L12 9Z', key: 'top' }],
  ['path', { d: 'M5 5.5v5l7 3.5 7-3.5v-5M12 9v5', key: 'body' }],
  ['path', { d: 'm6 14-4 2 10 5 10-5-4-2', key: 'board' }],
]);

export const ExtrudeIcon = createLucideIcon('Extrude', [
  ['path', { d: 'm3 13 9-5 9 5-9 5Z', key: 'profile' }],
  ['path', { d: 'M3 13v5l9 5 9-5v-5m-9 5v5', key: 'depth' }],
  ['path', { d: 'M12 11V2m-4 4 4-4 4 4', key: 'direction' }],
]);
