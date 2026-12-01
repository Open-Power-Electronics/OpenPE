export const placementDistanceDirections = [
  ['minimumMm', 'minimumRoutedMm'],
  ['maximumMm', 'maximumRoutedMm'],
] as const;

export const placementDistanceKeys = placementDistanceDirections.flat();

export type PlacementDistances = Partial<
  Record<(typeof placementDistanceKeys)[number], number | null>
>;

export function hasConflictingPlacementDistances(rule: Record<string, unknown>) {
  return placementDistanceDirections.some((keys) => keys.every((key) => Object.hasOwn(rule, key)));
}
