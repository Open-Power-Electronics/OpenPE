import type { MachiningCut } from './model-cad-machining';
import type { ModelCadPoint, ModelCadVector } from './model-cad';

export type CutPattern =
  | { kind: 'linear'; count: number; stepX: number; stepY: number }
  | { kind: 'circular'; count: number; centerX: number; centerY: number };

// On a side elevation the four edges parallel to the cutter axis belong
// to the top and bottom rims of the original box.
export function wallProfileEdges(plane: 'XZ' | 'YZ', allCorners: boolean) {
  const ids = plane === 'XZ' ? [1, 3] : [0, 2];
  return ids.flatMap((id) =>
    allCorners ? ['profile:bottom:' + id, 'profile:top:' + id] : ['profile:bottom:' + id],
  );
}

// Positive angles turn from the first sketch axis towards the second. Keep
// quarter turns exact so a vertical slot stays on its dimensioned centreline.
export function rotateCutPoint({ x, y }: ModelCadPoint, degrees: number): ModelCadPoint {
  const radians = (degrees * Math.PI) / 180;
  const c = degrees % 90 ? Math.cos(radians) : Math.round(Math.cos(radians));
  const s = degrees % 90 ? Math.sin(radians) : Math.round(Math.sin(radians));
  return { x: c * x - s * y, y: s * x + c * y };
}

// X and Y here are the first and second axes in the drawing plane.
// Draft operation only. Emit independent placements, including the original.
// Native machining, preview and STEP all receive the same explicit cutters.
export function cutPatternPlacements(seed: ModelCadPoint, pattern: CutPattern) {
  const { count } = pattern;
  if (!Number.isInteger(count) || count < 2 || count > 31)
    throw new Error('Use 2 to 31 instances including the original.');
  const linear = pattern.kind === 'linear';
  const dx = linear ? pattern.stepX : seed.x - pattern.centerX;
  const dy = linear ? pattern.stepY : seed.y - pattern.centerY;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1e-6)
    throw new Error(linear ? 'Enter a nonzero step.' : 'Move the pattern center off the cut.');
  return Array.from({ length: count }, (_, i) => {
    if (!i) return { x: seed.x, y: seed.y, turn: 0 };
    if (linear) return { x: seed.x + i * dx, y: seed.y + i * dy, turn: 0 };
    const turn = (360 * i) / count;
    const p = rotateCutPoint({ x: dx, y: dy }, turn);
    return { x: pattern.centerX + p.x, y: pattern.centerY + p.y, turn };
  });
}

export function slotEnds(center: ModelCadPoint, span: number, angle: number) {
  const { x, y } = rotateCutPoint({ x: span / 2, y: 0 }, angle);
  return [
    { x: center.x - x, y: center.y - y },
    { x: center.x + x, y: center.y + y },
  ];
}

/** Overall length includes both round ends. The cutter order is editable in Assembly. */
export function roundSlotCuts(
  center: ModelCadVector,
  length: number,
  width: number,
  depth: number,
  angle = 0,
): MachiningCut[] {
  const span = length - width;
  if (span < 0.5) throw new Error('Slot length must exceed width by at least 0.5 mm.');
  return [
    {
      shape: { kind: 'box', size: { x: span, y: width, z: depth } },
      center,
      rotation: { x: 0, y: 0, z: angle },
    },
    ...slotEnds(center, span, angle).map(({ x, y }) => ({
      shape: { kind: 'cylinder' as const, diameterMm: width, heightMm: depth },
      center: { x, y, z: center.z },
      rotation: { x: 0, y: 0, z: 0 },
    })),
  ];
}
