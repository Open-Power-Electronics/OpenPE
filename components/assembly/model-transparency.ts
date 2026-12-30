/** Display percentages. Zero retains the authored opacity. */
export const defaultModelTransparency = Object.freeze({ highlighted: 28, other: 60, copper: 10 });
export type ModelTransparency = Readonly<Record<keyof typeof defaultModelTransparency, number>>;

export function isModelTransparency(value: unknown): value is ModelTransparency {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length === Object.keys(defaultModelTransparency).length &&
    entries.every(
      ([key, n]) =>
        Object.hasOwn(defaultModelTransparency, key) && Number.isInteger(n) && n >= 0 && n <= 100,
    )
  );
}
