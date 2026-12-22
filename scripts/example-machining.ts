import type { MachiningShape, MachiningCut } from '../lib/model-cad-machining';

export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });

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
          edges: ['profile:bottom:1', 'profile:bottom:3'],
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
