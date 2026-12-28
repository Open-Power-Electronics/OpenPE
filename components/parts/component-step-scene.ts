import * as THREE from 'three';
import {
  componentStepBodiesSchema,
  type ComponentStepBody,
} from '../../lib/assembly/component-step';
import type { Point } from '../../lib/circuit';
import type { Footprint, FootprintModel } from '../../lib/pcb/board';
import { pcbPadOnLayer } from '../../lib/pcb/padstack';
import { displayPadPolygons, padDrillPolygon } from '../../lib/pcb/polygons';

/** Show the package looking at its mounting side. Native back pads are already mirrored. */
export function componentPadGuides(footprint: Footprint) {
  const local = { ...footprint, x: 0, y: 0, rotation: 0 };
  const sign = footprint.side === 'front' ? -1 : 1;
  const vertices: number[] = [];
  const outline = (points: Point[]) => {
    for (const [i, a] of points.entries()) {
      const b = points[(i + 1) % points.length];
      vertices.push(a.x, sign * a.y, 0, b.x, sign * b.y, 0);
    }
  };
  for (const pad of local.pads) {
    const land = pcbPadOnLayer(pad, footprint.side === 'front' ? 'F.Cu' : 'B.Cu');
    for (const polygon of displayPadPolygons(local, land)) {
      outline(polygon.outer);
      polygon.holes.forEach(outline);
    }
    if (pad.drill) outline(padDrillPolygon(local, pad));
  }
  return vertices;
}

/** The same scale, ZYX rotation and offset as a STEP instance in Model. */
export function componentStepPlacement(model?: FootprintModel) {
  const group = new THREE.Group();
  if (model) {
    group.position.copy(model.offset);
    group.scale.copy(model.scale);
    group.rotation.set(
      -THREE.MathUtils.degToRad(model.rotation.x),
      -THREE.MathUtils.degToRad(model.rotation.y),
      -THREE.MathUtils.degToRad(model.rotation.z),
      'ZYX',
    );
  }
  return group;
}

export function setComponentStepPose(mesh: THREE.Object3D, body: ComponentStepBody) {
  mesh.position.copy(body.position);
  mesh.scale.copy(body.size);
  mesh.rotation.set(
    THREE.MathUtils.degToRad(body.rotationX ?? 0),
    THREE.MathUtils.degToRad(body.rotationY ?? 0),
    THREE.MathUtils.degToRad(body.rotation),
    'XYZ',
  );
}

/** Unit cylinder with a real open bore. The mesh scale supplies diameter and height. */
export function componentRingGeometry(ratio: number) {
  const profile = new THREE.Shape();
  profile.absarc(0, 0, 0.5, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, ratio / 2, 0, Math.PI * 2, true);
  profile.holes.push(hole);
  return new THREE.ExtrudeGeometry(profile, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 48,
  }).translate(0, 0, -0.5);
}

export type StepAxis = 'x' | 'y' | 'z';

/** Drag on a plane in the source solid's coordinates even for a tilted, scaled slot. */
export function stepDragPoint(
  ray: THREE.Ray,
  inverse: THREE.Matrix4,
  offset: number,
  fixed: StepAxis,
) {
  const local = ray.clone().applyMatrix4(inverse);
  if (Math.abs(local.direction[fixed]) < 1e-6) return null;
  const normal = new THREE.Vector3();
  normal[fixed] = 1;
  return local.intersectPlane(new THREE.Plane(normal, -offset), new THREE.Vector3());
}

export function stepDragPosition(
  original: THREE.Vector3,
  delta: THREE.Vector3,
  fixed: StepAxis,
  snap: number,
) {
  const next = original.clone();
  const units = Math.round(1 / snap);
  const { minimum, maximum } = componentStepBodiesSchema.items.properties.position.properties.x;
  for (const axis of ['x', 'y', 'z'] as const) {
    if (axis === fixed) continue;
    const value = Math.round((original[axis] + delta[axis]) * units) / units;
    if (!Number.isFinite(value) || value < minimum || value > maximum) return original;
    next[axis] = value;
  }
  return next;
}

export function stepNudge(
  position: ComponentStepBody['position'],
  key: string,
  fixed: StepAxis,
  snap: number,
) {
  const horizontal = fixed === 'x' ? 'y' : 'x';
  const vertical = fixed === 'z' ? 'y' : 'z';
  const axis =
    key === 'ArrowLeft' || key === 'ArrowRight'
      ? horizontal
      : key === 'ArrowUp' || key === 'ArrowDown'
        ? vertical
        : key === 'PageUp' || key === 'PageDown'
          ? 'z'
          : null;
  if (!axis) return null;
  const sign = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(key) ? -1 : 1;
  const value = Number((position[axis] + sign * snap).toFixed(12));
  return { ...position, [axis]: value };
}
