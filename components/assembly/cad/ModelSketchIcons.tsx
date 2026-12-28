import { createLucideIcon, type IconNode } from 'lucide-react';

// Use the same 24-unit grid as the editor. The points are solid so they survive
// reduction to the 16 px feature list and remain distinct from circle profiles.
function point(x: number, y: number): IconNode[number] {
  return [
    'circle',
    {
      cx: String(x),
      cy: String(y),
      r: '2.35',
      stroke: 'none',
      fill: 'currentColor',
      key: x + '-' + y,
    },
  ];
}

// The filled area is the material retained by the operation.
function booleanIcon(name: string, region: string) {
  return createLucideIcon(name, [
    ['path', { d: region, fill: 'currentColor', stroke: 'none', key: 'material' }],
    ['circle', { cx: '9', cy: '12', r: '7', strokeWidth: '1.5', key: 'target' }],
    ['circle', { cx: '15', cy: '12', r: '7', strokeWidth: '1.5', key: 'tool' }],
  ]);
}
export const booleanIcons = {
  union: booleanIcon('Union', 'M12 5.675a7 7 0 1 0 0 12.65a7 7 0 1 0 0-12.65Z'),
  difference: booleanIcon('Difference', 'M12 5.675a7 7 0 1 0 0 12.65a7 7 0 0 1 0-12.65Z'),
  intersection: booleanIcon('Intersection', 'M12 5.675a7 7 0 0 0 0 12.65a7 7 0 0 0 0-12.65Z'),
};

export const SketchIcon = createLucideIcon('Sketch', [
  ['path', { d: 'M12 4H4v16h16v-7', key: 'wire' }],
  point(4, 4),
  point(4, 20),
  point(20, 20),
  [
    'path',
    { d: 'm9 15 1.1-4L18.6 2.5a1 1 0 0 1 1.4 0L21.5 4a1 1 0 0 1 0 1.4L13 13.9Z', key: 'pen' },
  ],
]);

export const SketchSelectIcon = createLucideIcon('SketchSelect', [
  ['path', { d: 'M3.5 13V3.5H14', key: 'edge' }],
  point(3.5, 3.5),
  ['path', { d: 'm8 8 13.5 5.2-5.8 2.3-2.5 6Z', key: 'cursor' }],
]);

export const RectangleProfileIcon = createLucideIcon('RectangleProfile', [
  ['path', { d: 'M3.5 5.5h17v13h-17Z', key: 'profile' }],
  point(3.5, 5.5),
  point(20.5, 18.5),
]);

export const CircleProfileIcon = createLucideIcon('CircleProfile', [
  ['circle', { cx: '12', cy: '12', r: '9', key: 'profile' }],
  ['path', { d: 'm12 12 6.35-6.35', key: 'radius' }],
  point(12, 12),
]);

export const PolylineProfileIcon = createLucideIcon('PolylineProfile', [
  ['path', { d: 'm3 17 6.5-12 5 10 6.5-6', key: 'edges' }],
  point(3, 17),
  point(9.5, 5),
  point(14.5, 15),
  point(21, 9),
]);

export const HexagonProfileIcon = createLucideIcon('HexagonProfile', [
  ['path', { d: 'M2 12 7 3.5h10l5 8.5-5 8.5H7Z', key: 'profile' }],
  ['path', { d: 'M8.5 12h7M12 8.5v7', strokeWidth: '1.65', key: 'center' }],
]);

export const SlotProfileIcon = createLucideIcon('SlotProfile', [
  ['path', { d: 'M7.5 6.5h9a5.5 5.5 0 0 1 0 11h-9a5.5 5.5 0 0 1 0-11Z', key: 'slot' }],
  ['path', { d: 'M6 12h3m6 0h3', key: 'centers' }],
]);

export const OpenSlotProfileIcon = createLucideIcon('OpenSlotProfile', [
  ['path', { d: 'M2 4h4v10a6 6 0 0 0 12 0V4h4', key: 'opening' }],
  ['path', { d: 'M12 4v5m0 4v2', strokeWidth: '1.7', key: 'centerline' }],
]);

export const CountersinkProfileIcon = createLucideIcon('CountersinkProfile', [
  ['circle', { cx: '12', cy: '12', r: '9.25', key: 'rim' }],
  ['circle', { cx: '12', cy: '12', r: '4', key: 'bore' }],
]);

export const CornersIcon = createLucideIcon('Corners', [
  ['path', { d: 'M3 20v-8a9 9 0 0 1 9-9h9M9 21h5l7-7V9', key: 'cuts' }],
  ['path', { d: 'M3 6V3h3m12 18h3v-3', opacity: '.45', key: 'corners' }],
]);

export const ChamferProfileIcon = createLucideIcon('ChamferProfile', [
  ['path', { d: 'M4 21v-7L14 4h7', key: 'bevel' }],
  ['path', { d: 'M4 8V4h4', opacity: '.45', key: 'corner' }],
  point(4, 14),
  point(14, 4),
]);

export const FilletProfileIcon = createLucideIcon('FilletProfile', [
  ['path', { d: 'M4 21v-5A12 12 0 0 1 16 4h5', key: 'round' }],
  ['path', { d: 'M4 8V4h4', opacity: '.45', key: 'corner' }],
  point(4, 16),
  point(16, 4),
]);

export const BooleanProfileIcon = createLucideIcon('BooleanProfile', [
  ['path', { d: 'M10 15H3V3h12v7', key: 'first' }],
  ['circle', { cx: '15.5', cy: '15.5', r: '6.5', key: 'second' }],
  [
    'path',
    { d: 'M9 15h6V9a6.5 6.5 0 0 0-6 6Z', fill: 'currentColor', fillOpacity: '.4', key: 'region' },
  ],
]);

export const SketchMeasureIcon = createLucideIcon('SketchMeasure', [
  ['path', { d: 'M2.5 5v14m19-14v14M3 12h18m-14-3-3.5 3L7 15m10-6 3.5 3-3.5 3', key: 'dimension' }],
]);

export const SketchCutIcon = createLucideIcon('SketchCut', [
  ['path', { d: 'M2 9h5v7h10V9h5v12H2Z', key: 'section' }],
  ['path', { d: 'M12 2v10m-3-3 3 3 3-3', key: 'cut' }],
]);

export const ConeIcon = createLucideIcon('Cone', [
  ['path', { d: 'M3 17.5 12 2l9 15.5', key: 'sides' }],
  ['ellipse', { cx: '12', cy: '17.5', rx: '9', ry: '4', key: 'base' }],
]);

export const SphereIcon = createLucideIcon('Sphere', [
  ['circle', { cx: '12', cy: '12', r: '9.5', key: 'outline' }],
  ['path', { d: 'M2.5 12c0 4.7 19 4.7 19 0', key: 'equator' }],
  ['path', { d: 'M12 2.5c-6 0-6 19 0 19', key: 'meridian' }],
]);

export const MachineSolidIcon = createLucideIcon('MachineSolid', [
  ['path', { d: 'm2.5 7 9.5-5 9.5 5-9.5 5Zm0 0v10l9.5 5 9.5-5V7M12 12v10', key: 'stock' }],
  [
    'ellipse',
    {
      cx: '12',
      cy: '7',
      rx: '2.6',
      ry: '1.25',
      fill: 'currentColor',
      strokeWidth: '1.25',
      key: 'hole',
    },
  ],
  ['path', { d: 'M6 9v5.5l3 1.6v-5.6', key: 'notch' }],
]);

const faces = {
  XY: 'M2 7 12 2l10 5-10 5Z',
  XZ: 'M2 7l10 5v10L2 17Z',
  YZ: 'M12 12l10-5v10l-10 5Z',
};

export function PlaneIcon({ plane, size = 17 }: { plane: keyof typeof faces; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth="1.8"
    >
      <path d="M2 7 12 2l10 5v10l-10 5-10-5ZM2 7l10 5 10-5M12 12v10" opacity=".5" />
      <path d={faces[plane]} fill="currentColor" fillOpacity=".33" />
    </svg>
  );
}

export const profileIcons = {
  rectangle: RectangleProfileIcon,
  circle: CircleProfileIcon,
  polygon: PolylineProfileIcon,
  hexagon: HexagonProfileIcon,
  slot: SlotProfileIcon,
  notch: OpenSlotProfileIcon,
  countersink: CountersinkProfileIcon,
};
