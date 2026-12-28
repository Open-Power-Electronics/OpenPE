import * as THREE from 'three';
import { modelCadSelectableEdges, type ModelCadObject } from '../../../lib/assembly/cad/geometry';
import type { ModelCadDisplayEdge } from './model-cad-boundaries';
import { setModelCadPose } from './model-cad-mesh';

type ModelCadEdgePath = { edge: ModelCadDisplayEdge; points: THREE.Vector3[] };
type Viewport = { width: number; height: number };
type ScreenPoint = { x: number; y: number };
const circleSegments = 64;

/** Reflect after sampling so a positive sweep keeps its native orientation. */
export function modelCadEdgePaths(
  object: ModelCadObject,
  edges: readonly ModelCadDisplayEdge[] = modelCadSelectableEdges(object),
): ModelCadEdgePath[] {
  return edges.map((edge) => {
    if (edge.kind === 'line' || edge.kind === 'curve')
      return {
        edge,
        points: (edge.kind === 'line' ? [edge.start, edge.end] : edge.points).map(
          (p) => new THREE.Vector3(p.x, -p.y, p.z),
        ),
      };
    const center = new THREE.Vector3().copy(edge.center);
    const start =
      edge.kind === 'arc'
        ? new THREE.Vector3().copy(edge.start).sub(center)
        : new THREE.Vector3(edge.radiusMm, 0, 0);
    const axis =
      edge.kind === 'arc'
        ? new THREE.Vector3().copy(edge.axis).normalize()
        : new THREE.Vector3(0, 0, 1);
    const sweep = edge.kind === 'arc' ? edge.sweep : Math.PI * 2;
    const steps = Math.max(4, Math.ceil((circleSegments * sweep) / (2 * Math.PI)));
    const points = Array.from({ length: steps + 1 }, (_, i) => {
      const p = start
        .clone()
        .applyAxisAngle(axis, (sweep * i) / steps)
        .add(center);
      p.y = -p.y;
      return p;
    });
    return { edge, points };
  });
}

function edgeTube({ edge, points }: ModelCadEdgePath, radius: number) {
  if (edge.kind === 'line')
    return new THREE.TubeGeometry(new THREE.LineCurve3(points[0], points[1]), 1, radius, 8);
  if (edge.kind === 'circle')
    return new THREE.TorusGeometry(edge.radiusMm, radius, 8, circleSegments).translate(
      edge.center.x,
      -edge.center.y,
      edge.center.z,
    );
  const closed =
    edge.kind === 'arc' ? edge.sweep === 2 * Math.PI : points[0].equals(points[points.length - 1]);
  const path = new THREE.CatmullRomCurve3(closed ? points.slice(0, -1) : points, closed);
  return new THREE.TubeGeometry(path, points.length - 1, radius, 8, closed);
}

// Width is measured in CSS pixels. A fixed world-space tube gets wider
// each time the user zooms after picking an edge. Keep its centreline
// immutable and update only the radial offset, never the pick tolerance.
const strokes = new WeakMap<
  THREE.BufferGeometry,
  {
    centers: Float32Array;
    limit: number;
    radius: number;
  }
>();
function strokeGeometry(path: ModelCadEdgePath, limit: number) {
  const radius = Math.min(limit, 0.01);
  const geometry = edgeTube(path, radius);
  const { position, normal } = geometry.attributes;
  const centers = Float32Array.from(position.array, (v, i) => v - radius * normal.array[i]);
  if (position instanceof THREE.BufferAttribute) position.setUsage(THREE.DynamicDrawUsage);
  strokes.set(geometry, { centers, limit, radius });
  return geometry;
}

export function sizeModelCadEdgeHighlights(group: THREE.Group, unitsPerPixel: number) {
  if (!(unitsPerPixel > 0) || !Number.isFinite(unitsPerPixel)) return;
  group.traverseVisible((node) => {
    if (!(node instanceof THREE.Mesh) || !node.userData.modelCadEdgeId) return;
    const geometry: THREE.BufferGeometry = node.geometry;
    const stroke = strokes.get(geometry);
    if (!stroke) return;
    const radius = Math.min(stroke.limit, unitsPerPixel * 0.8);
    if (stroke.radius === radius) return;
    stroke.radius = radius;
    const { position, normal } = geometry.attributes;
    for (let i = 0; i < stroke.centers.length; i++)
      position.array[i] = stroke.centers[i] + radius * normal.array[i];
    position.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  });
}

/** Presentation-only edge paint; it never becomes a surface, pick target or document field. */
export function createModelCadEdgeHighlight(
  object: ModelCadObject,
  ids: readonly string[],
  color: THREE.ColorRepresentation = 0x66b3ff,
  radius = 0,
  edges: readonly ModelCadDisplayEdge[] = modelCadSelectableEdges(object),
): THREE.Group {
  const group = new THREE.Group();
  group.userData.modelCadEdgeOverlay = true;
  if (radius) group.renderOrder = 20;
  const selected = new Set(ids);
  const paths = modelCadEdgePaths(
    object,
    edges.filter((edge) => selected.has(edge.id)),
  );
  if (paths.length) {
    // Depth testing keeps hidden edges behind the solid.
    const material = radius
      ? new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false })
      : new THREE.LineBasicMaterial({ color, depthWrite: false });
    for (const { edge, points } of paths) {
      const line =
        material instanceof THREE.LineBasicMaterial
          ? new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material)
          : new THREE.Mesh(strokeGeometry({ edge, points }, radius), material);
      line.name = edge.label;
      line.userData.modelCadEdgeId = edge.id;
      line.raycast = () => {};
      line.renderOrder = 20;
      group.add(line);
    }
  }
  setModelCadPose(group, object);
  return group;
}

export function disposeModelCadEdgeHighlight(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((node) => {
    if (!(node instanceof THREE.Line || node instanceof THREE.Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material])
      materials.add(material);
  });
  group.clear();
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

/** Reconstruct only the untampered analytic base profile for visibility. */
function basePickProxy(object: ModelCadObject): THREE.Mesh | null {
  if (object.kind === 'boolean') return null;
  const profile =
    object.kind === 'extrusion'
      ? object.profile!
      : object.kind === 'cylinder'
        ? { kind: 'circle' as const }
        : { kind: 'rectangle' as const };
  const shape = new THREE.Shape();
  if (profile.kind === 'circle') shape.absarc(0, 0, object.size.x / 2, 0, 2 * Math.PI, false);
  else {
    const points =
      profile.kind === 'polygon'
        ? profile.points
        : [
            { x: -object.size.x / 2, y: -object.size.y / 2 },
            { x: object.size.x / 2, y: -object.size.y / 2 },
            { x: object.size.x / 2, y: object.size.y / 2 },
            { x: -object.size.x / 2, y: object.size.y / 2 },
          ];
    shape.moveTo(points[0].x, -points[0].y);
    for (const point of points.slice(1)) shape.lineTo(point.x, -point.y);
    shape.closePath();
  }

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: object.size.z,
    bevelEnabled: false,
    curveSegments: circleSegments / 2,
  });
  geometry.translate(0, 0, -object.size.z / 2);
  const proxy = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  setModelCadPose(proxy, object);
  proxy.updateMatrixWorld(true);
  return proxy;
}

function visibleObstacle(hit: THREE.Intersection, objectId: string, target?: THREE.Object3D) {
  if (!(hit.object instanceof THREE.Mesh)) return false;
  for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) {
    if (
      !node.visible ||
      node === target ||
      node.userData.modelCadId === objectId ||
      node.userData.modelCadPreview ||
      node.userData.modelCadEdgeOverlay
    )
      return false;
  }
  return true;
}

/** Pick a visible edge within CSS pixels, independently of zoom or replacement preview. */
export function pickModelCadEdge({
  object,
  camera,
  viewport,
  point,
  scene,
  target,
  frame,
  tolerancePx = 8,
  resultEdges,
  replacing = false,
  onHit,
}: {
  object: ModelCadObject;
  camera: THREE.Camera;
  viewport: Viewport;
  point: ScreenPoint;
  scene: THREE.Object3D;
  /** The current treated mesh is excluded; visibility uses its original base shape. */
  target?: THREE.Object3D;
  /** Optional transform from CAD rendering coordinates to the mounting frame. */
  frame?: THREE.Matrix4;
  tolerancePx?: number;
  /** An installed result uses its own faces for visibility. Never substitute its bounding box. */
  resultEdges?: readonly ModelCadDisplayEdge[];
  replacing?: boolean;
  onHit?: (pixels: number, depth: number) => void;
}): string | null {
  if (
    ![viewport.width, viewport.height, point.x, point.y, tolerancePx].every(Number.isFinite) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    tolerancePx <= 0 ||
    tolerancePx > 32
  )
    return null;
  const catalog = resultEdges ?? modelCadSelectableEdges(object);
  const paths = modelCadEdgePaths(object, catalog);
  if (!paths.length) return null;
  const proxy = resultEdges ? undefined : basePickProxy(object);
  const surface = resultEdges ? target : proxy;
  if (!surface || (!surface.visible && !replacing) || surface.userData.modelCadPending) return null;
  if (frame && proxy) {
    proxy.matrixAutoUpdate = false;
    proxy.matrix.premultiply(frame);
    proxy.updateMatrixWorld(true);
  }
  camera.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);
  const candidates: { id: string; distance: number; world: THREE.Vector3 }[] = [];
  try {
    for (const { edge, points } of paths) {
      let closest: (typeof candidates)[number] | undefined;
      for (let index = 0; index < points.length - 1; index++) {
        const a = points[index].clone().applyMatrix4(surface.matrixWorld);
        const b = points[index + 1].clone().applyMatrix4(surface.matrixWorld);
        const projectedA = a.clone().project(camera);
        const projectedB = b.clone().project(camera);
        if (
          Math.abs(projectedA.z) > 1 ||
          Math.abs(projectedB.z) > 1 ||
          ![...projectedA.toArray(), ...projectedB.toArray()].every(Number.isFinite)
        )
          continue;
        const ax = ((projectedA.x + 1) * viewport.width) / 2;
        const ay = ((1 - projectedA.y) * viewport.height) / 2;
        const dx = ((projectedB.x - projectedA.x) * viewport.width) / 2;
        const dy = ((projectedA.y - projectedB.y) * viewport.height) / 2;
        const length = dx * dx + dy * dy;
        const t = length
          ? Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / length))
          : 0;
        const distance = Math.hypot(point.x - ax - t * dx, point.y - ay - t * dy);
        if (distance > tolerancePx || (closest && distance >= closest.distance)) continue;
        // Unproject the interpolated screen depth so perspective does not turn
        // a pixel fraction into an incorrect world-space edge location.
        const world = projectedA.clone().lerp(projectedB, t).unproject(camera);
        closest = { id: edge.id, distance, world };
      }
      if (closest) candidates.push(closest);
    }
    const raycaster = new THREE.Raycaster();
    const cameraPosition = new THREE.Vector3();
    camera.getWorldPosition(cameraPosition);
    candidates.sort(
      (a, b) =>
        a.distance - b.distance ||
        a.world.distanceToSquared(cameraPosition) - b.world.distanceToSquared(cameraPosition),
    );
    const epsilon = Math.max(
      resultEdges ? 0.01 : 0.0001,
      Math.max(object.size.x, object.size.y, object.size.z) * 0.000002,
    );
    for (const candidate of candidates) {
      const projected = candidate.world.clone().project(camera);
      raycaster.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
      const distance = raycaster.ray.origin.distanceTo(candidate.world);
      const hiddenByBase = raycaster
        .intersectObject(surface, !!resultEdges)
        .some((hit) => hit.distance < distance - epsilon);
      if (hiddenByBase) continue;
      const hiddenByScene = raycaster
        .intersectObject(scene, true)
        .some(
          (hit) => hit.distance < distance - epsilon && visibleObstacle(hit, object.id, target),
        );
      if (!hiddenByScene) {
        onHit?.(candidate.distance, distance);
        return candidate.id;
      }
    }
    return null;
  } finally {
    if (proxy) {
      proxy.geometry.dispose();
      (proxy.material as THREE.Material).dispose();
    }
  }
}
