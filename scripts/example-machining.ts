import type { MachiningShape, MachiningCut } from '../lib/model-cad-machining';
import { cutPatternPlacements, wallProfileEdges } from '../lib/model-cad-cut-layout';
import type { PanelLabel } from '../lib/panel-labels';

// Presentation colors never change the stock material or its geometry.
export const caseFinish = {
  dark: '#24364D',
  trim: '#4F7286',
  silver: '#B5C3CF',
  cover: '#BEE5EC',
  coverOpacity: 0.28,
  rubber: '#202733',
};

export function legend(
  text: string,
  x: number,
  y: number,
  heightMm = 1.5,
  rotation: PanelLabel['rotation'] = 0,
): PanelLabel {
  return { text, x, y, heightMm, rotation };
}

export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });

export function roundedStock(x: number, y: number, z: number, r: number): MachiningShape {
  return cornerStock(x, y, z, 'fillet', r);
}

export function bevelStock(x: number, y: number, z: number, chamfer: number): MachiningShape {
  return cornerStock(x, y, z, 'chamfer', chamfer);
}

function cornerStock(
  x: number,
  y: number,
  z: number,
  kind: 'fillet' | 'chamfer',
  distanceMm: number,
): MachiningShape {
  return {
    ...box(x, y, z),
    edgeTreatment: {
      kind,
      distanceMm,
      edges: ['side:0', 'side:1', 'side:2', 'side:3'],
    },
  };
}

export const line = (x: number, y: number, count: number, stepX: number, stepY: number) =>
  cutPatternPlacements({ x, y }, { kind: 'linear', count, stepX, stepY });

export function ring(centerX: number, centerY: number, radius: number, count: number) {
  return cutPatternPlacements(
    { x: centerX + radius, y: centerY },
    { kind: 'circular', count, centerX, centerY },
  );
}

export const place = (shape: MachiningShape, x: number, y: number, z: number): MachiningCut => ({
  shape,
  center: vec(x, y, z),
  rotation: vec(),
});
export const box = (x: number, y: number, z: number, bend?: number): MachiningShape => ({
  kind: 'box',
  size: vec(x, y, z),
  ...(bend
    ? {
        edgeTreatment: {
          kind: 'fillet',
          distanceMm: bend,
          edges: wallProfileEdges('XZ', false),
        },
      }
    : {}),
});
export const round = (
  diameterMm: number,
  heightMm: number,
  topDiameterMm?: number,
): MachiningShape => ({
  kind: 'cylinder',
  diameterMm,
  heightMm,
  ...(topDiameterMm === undefined ? {} : { topDiameterMm }),
});

// Cut a window through a wall with cylindrical corner faces along the wall normal.
export function wallWindow(
  plane: 'XZ' | 'YZ',
  width: number,
  height: number,
  depth: number,
  radius: number,
): MachiningShape {
  return {
    ...(plane === 'XZ' ? box(width, depth, height) : box(depth, width, height)),
    edgeTreatment: {
      kind: 'fillet',
      distanceMm: radius,
      edges: wallProfileEdges(plane, true),
    },
  };
}
