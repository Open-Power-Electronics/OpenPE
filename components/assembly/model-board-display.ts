import type { Group } from 'three';

/** The material palette and independently visible physical surfaces in Model. */
export const modelBoardDisplayLayers = [
  { key: 'substrate', label: 'Board body', color: 0xb6ad7b, order: 0 },
  { key: 'copper', label: 'Copper', color: 0xc3a15f, order: 0 },
  { key: 'mask', label: 'Solder mask', color: 0x418c7c, order: 1 },
  { key: 'silkscreen', label: 'Silkscreen', color: 0xf2f2f0, order: 2 },
] as const;
type ModelBoardDisplayKey = (typeof modelBoardDisplayLayers)[number]['key'];
export type ModelBoardDisplay = Record<ModelBoardDisplayKey, boolean>;
export type ModelBoardDisplayGroups = Record<ModelBoardDisplayKey, Group>;
export const modelBoardDisplayColors = Object.fromEntries(
  modelBoardDisplayLayers.map(({ key, color }) => [key, color]),
) as Record<ModelBoardDisplayKey, number>;
export const defaultModelSolderMaskColor = `#${modelBoardDisplayColors.mask.toString(16).padStart(6, '0')}`;
export const componentModelEstimateColor = 0x666b72;
export const modelEdgeColors = { light: 0x646a70, dark: 0x989da3 };

export function defaultModelBoardDisplay(): ModelBoardDisplay {
  return {
    substrate: true,
    copper: true,
    mask: true,
    silkscreen: true,
  };
}
