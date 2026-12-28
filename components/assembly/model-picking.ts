import { Box3, Mesh, Vector3, type Intersection, type Object3D, type Raycaster } from 'three';

export type ModelPickOptions = { cad: boolean; components: boolean; board?: boolean };
export type ModelPickResult = {
  cad: {
    id: string;
    local: { x: number; y: number; z: number };
    normal?: { x: number; y: number; z: number };
    surface?: { meshIndex: number; triangle: number };
  } | null;
  footprint: string | null;
  board: boolean;
};

/** Only the first visible surface and (for CAD) the first non-preview
 * surface can affect a point pick. Check nearby objects first and retain
 * traversal order for equal-depth hits. Measurements still use every hit. */
export function pickModelRay(root: Object3D, caster: Raycaster, options: ModelPickOptions) {
  const bounds = new Box3(),
    entry = new Vector3();
  const candidates: { object: Object3D; near: number; order: number; preview: boolean }[] = [];
  function visit(object: Object3D, preview: boolean) {
    if (!object.visible) return;
    preview ||= Boolean(object.userData.modelCadPreview);
    if (object.layers.test(caster.layers)) {
      let near = 0;
      // The exact mesh raycast already uses this local box. Its world AABB
      // is conservative for mirrored and non-uniform package transforms.
      // Lines, points and custom helpers keep their own hit tolerances.
      if (
        object instanceof Mesh &&
        object.raycast === Mesh.prototype.raycast &&
        object.geometry.boundingBox &&
        !object.morphTargetInfluences?.length
      ) {
        bounds.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
        bounds.expandByScalar(1e-6);
        if (!bounds.containsPoint(caster.ray.origin)) {
          near = caster.ray.intersectBox(bounds, entry)
            ? caster.ray.origin.distanceTo(entry)
            : Infinity;
        }
      }
      if (near !== Infinity) candidates.push({ object, near, order: candidates.length, preview });
    }
    for (const child of object.children) visit(child, preview);
  }
  visit(root, false);
  candidates.sort((a, b) => a.near - b.near);
  let frontier = Infinity;
  const hits: { hit: Intersection; order: number }[] = [];
  const current: Intersection[] = [];
  for (const { object, near, order, preview } of candidates) {
    if (near > frontier + 1e-6) break;
    current.length = 0;
    object.raycast(caster, current);
    for (const hit of current) {
      if (!options.cad || !preview) frontier = Math.min(frontier, hit.distance);
      hits.push({ hit, order });
    }
  }
  hits.sort((a, b) => a.hit.distance - b.hit.distance || a.order - b.order);
  return modelPickResult(
    hits.map((item) => item.hit),
    options,
  );
}

/** Interpret one depth-ordered ray without picking through opaque objects.
 * Transient CAD previews never become saved CAD picks. */
export function modelPickResult(
  intersections: readonly Intersection<Object3D>[],
  options: ModelPickOptions,
): ModelPickResult {
  const result: ModelPickResult = { cad: null, footprint: null, board: false };
  let cadDone = !options.cad,
    componentDone = !options.components,
    boardDone = !options.board;
  for (const hit of intersections) {
    if (cadDone && componentDone && boardDone) break;
    let visible = true,
      preview = false;
    for (let node: Object3D | null = hit.object; node; node = node.parent) {
      if (!node.visible) visible = false;
      if (node.userData.modelCadPreview) preview = true;
    }
    if (!visible) continue;
    if (!boardDone) {
      boardDone = true;
      if (!preview)
        for (let node: Object3D | null = hit.object; node; node = node.parent)
          if (node.userData.modelBoard) {
            result.board = true;
            break;
          }
    }
    if (!cadDone && !preview) {
      cadDone = true;
      if (hit.object.userData.modelCadId) {
        const local = hit.object.worldToLocal(hit.point.clone());
        result.cad = {
          id: hit.object.userData.modelCadId,
          local: { x: local.x, y: -local.y, z: local.z },
          ...(hit.faceIndex != null && Number.isInteger(hit.object.userData.modelCadMeshIndex)
            ? {surface:{meshIndex:hit.object.userData.modelCadMeshIndex,triangle:hit.faceIndex}}
            : {}),
          ...(hit.face
            ? { normal: { x: hit.face.normal.x, y: -hit.face.normal.y, z: hit.face.normal.z } }
            : {}),
        };
      }
    }
    if (!componentDone) {
      componentDone = true;
      for (let node: Object3D | null = hit.object; node; node = node.parent)
        if (node.userData.footprintId) {
          result.footprint = node.userData.footprintId as string;
          break;
        }
    }
  }
  return result;
}
