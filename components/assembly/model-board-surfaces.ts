import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MultiplyBlending,
  type BufferGeometry,
  type Object3D,
} from 'three';
import {
  modelBoardDisplayColors,
  modelBoardDisplayLayers,
  type ModelBoardDisplay,
  type ModelBoardDisplayGroups,
} from './model-board-display';

/** Keep the assembled lacquer/light response, with a matching backing for detached inspection. */
export function createModelSolderMaskSurface(geometry: BufferGeometry) {
  const material = new MeshBasicMaterial({
    color: modelBoardDisplayColors.mask,
    transparent: true,
    opacity: 0.9,
    blending: MultiplyBlending,
    premultipliedAlpha: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
  const coating = new Mesh(geometry, material);
  coating.userData.modelSolderMask = true;
  const backing = new Mesh(
    geometry,
    new MeshStandardMaterial({
      color: modelBoardDisplayColors.substrate,
      roughness: 0.8,
      side: DoubleSide,
    }),
  );
  backing.userData.modelSolderMaskBacking = true;
  backing.visible = false;
  // The coating owns picking; its backing only supplies opaque colour/depth.
  backing.raycast = () => {};
  coating.add(backing);
  return coating;
}

export function applyModelSolderMaskColor(group: Group, color: string) {
  for (const object of group.children)
    if (
      object instanceof Mesh &&
      object.userData.modelSolderMask &&
      object.material instanceof MeshBasicMaterial
    )
      object.material.color.set(color);
}

/** Retain the same lacquer shader and geometry across assembly/explosion, avoiding a colour jump. */
export function applyModelSolderMaskExplosion(group: Group, exploded: boolean) {
  group.traverse((object) => {
    if (object.userData.modelSolderMaskBacking) object.visible = exploded;
  });
}

/** Keep mask and silk compositing ahead of transparent component/CAD assemblies. */
export function createModelBoardDisplayGroups(
  root: Object3D,
  display: ModelBoardDisplay,
): ModelBoardDisplayGroups {
  return Object.fromEntries(
    modelBoardDisplayLayers.map(({ key, order }) => {
      const group = new Group();
      group.name = key;
      group.renderOrder = order;
      group.visible = display[key];
      group.userData.modelBoard = true;
      root.add(group);
      return [key, group];
    }),
  ) as ModelBoardDisplayGroups;
}

/** Presentation only: do not rebuild, recolour or move any accepted geometry. */
export function applyModelBoardDisplay(
  groups: ModelBoardDisplayGroups,
  display: ModelBoardDisplay,
) {
  for (const { key } of modelBoardDisplayLayers) groups[key].visible = display[key];
}
