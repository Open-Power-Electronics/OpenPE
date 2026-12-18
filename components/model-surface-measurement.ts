import { Vector3, type Camera, type Intersection, type Object3D } from 'three';
import type { MeasurementPoint } from '@/lib/canvas-measurement';
import { modelMeasurementPoint } from '@/lib/model-measurement';

type Pixel = { x: number; y: number };

/** Ray hits and projected locations use CSS pixels, independent of canvas resolution. */
export function projectSurfacePoint(
  world: Vector3,
  camera: Camera,
  viewport: Pick<HTMLElement, 'clientWidth' | 'clientHeight'>,
) {
  camera.updateMatrixWorld(true);
  const projected = world.project(camera);
  if (
    ![projected.x, projected.y, projected.z].every(Number.isFinite) ||
    projected.z < -1 ||
    projected.z > 1
  )
    return null;
  return {
    x: ((projected.x + 1) * viewport.clientWidth) / 2,
    y: ((1 - projected.y) * viewport.clientHeight) / 2,
  };
}

export function pickSurfacePoint(
  pointer: Pixel,
  snap: boolean,
  intersect: (pixel: Pixel) => Intersection<Object3D>[],
  project: (at: MeasurementPoint) => Pixel | null,
) {
  const hits = intersect(pointer);
  if (!snap) return modelMeasurementPoint(hits);
  return modelMeasurementPoint(hits, {
    pointer,
    project,
    tolerance: 8,
    visible(at, component) {
      const projected = project(at);
      if (!projected) return false;
      const candidates = intersect(projected);
      const hit = modelMeasurementPoint(candidates);
      if (!hit) return false;
      if (!component) return Math.hypot(hit.x - at.x, hit.y - at.y, hit.z - at.z) < 0.0001;
      // A component centre is inside its mesh. Only snap if it is the first
      // visible component under the projected centre.
      const surface = candidates.find(
        ({ point }) => Math.hypot(point.x - hit.x, point.y + hit.y, point.z - hit.z) < 0.0001,
      );
      for (let node: Object3D | null = surface?.object ?? null; node; node = node.parent)
        if (node === component) return true;
      return false;
    },
  });
}
