import type { MachiningShape, MachiningCut } from '../../../lib/assembly/cad/machining';
import { cutPatternPlacements, wallProfileEdges } from '../../../lib/assembly/cad/cut-layout';
import type { PanelLabel } from '../../../lib/assembly/panel-labels';

// Presentation colors never change the stock material or its geometry.
export const caseFinish = {
  trim: '#555555',
  silver: '#C2C2C2',
  coverOpacity: 0.28,
  window: '#E9E9E9',
  rubber: '#1C1C1C',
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

// Extend one end past the case perimeter. Use the same plan on each tier
// so the lid cannot bridge the wire or plug path through the wall.
export function edgeBay(left: number, rear: number, right: number, front: number, radius: number) {
  return (bottom: number, top: number) =>
    place(
      roundedStock(right - left, front - rear, top - bottom, radius),
      (left + right) / 2,
      (rear + front) / 2,
      (bottom + top) / 2,
    );
}

export function bevelStock(x: number, y: number, z: number, chamfer: number): MachiningShape {
  return cornerStock(x, y, z, 'chamfer', chamfer);
}

// A flush 2 mm insert in a 3 mm lid. The through opening leaves a 2 mm
// bearing surface under the insert. The pocket clears each side by 0.2 mm.
export function insetWindow(
  lid: MachiningCut[],
  x: number,
  y: number,
  z: number,
  width: number,
  depth: number,
) {
  lid.push(
    place(bevelStock(width - 4, depth - 4, 6, 2), x, y, z),
    place(bevelStock(width + 0.4, depth + 0.4, 3, 3), x, y, z + 1),
  );
  return place(bevelStock(width, depth, 2, 3), x, y, z + 0.5);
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
