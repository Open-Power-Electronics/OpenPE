export const modelPreviewBudgetRanges = {
  surfaceVertices: { min: 100_000, max: 200_000 },
  componentInstances: { min: 128, max: 512 },
  componentCoordinates: { min: 2_000_000, max: 6_000_000 },
} as const;

export type ModelPreviewBudgetField = keyof typeof modelPreviewBudgetRanges;
export type ModelPreviewBudget = Record<ModelPreviewBudgetField, number>;

export const defaultModelPreviewBudget: Readonly<ModelPreviewBudget> = Object.freeze({
  surfaceVertices: modelPreviewBudgetRanges.surfaceVertices.max,
  componentInstances: modelPreviewBudgetRanges.componentInstances.max,
  componentCoordinates: modelPreviewBudgetRanges.componentCoordinates.max,
});

export function isModelPreviewBudgetValue(
  field: ModelPreviewBudgetField,
  value: unknown,
): value is number {
  const { min, max } = modelPreviewBudgetRanges[field];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
