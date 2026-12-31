export const partsColumns = [
  { id: 'ref', label: 'Ref.', width: 108 },
  { id: 'sheet', label: 'Sheet', width: 148 },
  { id: 'value', label: 'Value', width: 140 },
  { id: 'footprint', label: 'Footprint', width: 220 },
  { id: 'model', label: 'Model', width: 208 },
  { id: 'price', label: 'Price', width: 118 },
  { id: 'source', label: 'Source', width: 148 },
  { id: 'manufacturer', label: 'Manufacturer', width: 162 },
  { id: 'mpn', label: 'MPN', width: 170 },
  { id: 'library', label: 'Library', width: 150 },
  { id: 'side', label: 'Side', width: 100 },
  { id: 'datasheet', label: 'Datasheet', width: 210 },
] as const;
export type PartsColumn = (typeof partsColumns)[number]['id'];
export type PartsWidths = Partial<Record<PartsColumn, number>>;
export const partsColumnChoices = partsColumns.filter(({ id }) => id !== 'ref' && id !== 'sheet');

export type PartsListPreferences = {
  order: PartsColumn[];
  columns: PartsColumn[];
  widths: PartsWidths;
};

export const defaultPartsList: PartsListPreferences = {
  order: partsColumns.map(({ id }) => id),
  columns: ['value', 'footprint', 'model'],
  widths: {},
};
export const minPartsWidth = 72;
export const maxPartsWidth = 4096;
const maxProjects = 64;
const projectKeyPattern = /^(?:recent:[0-9a-f]{64}|drawing:[A-Za-z0-9._:-]{1,128})$/;

export type PartsLists = Record<string, PartsListPreferences>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validColumns(value: unknown, choices: readonly { id: PartsColumn }[]) {
  return (
    Array.isArray(value) &&
    value.length <= choices.length &&
    new Set(value).size === value.length &&
    value.every((key) => choices.some(({ id }) => id === key))
  );
}

export function isPartsLists(value: unknown): value is PartsLists {
  if (!record(value) || Object.keys(value).length > maxProjects) return false;
  return Object.entries(value).every(([key, item]) => {
    if (!projectKeyPattern.test(key) || !record(item) || Object.keys(item).length !== 3)
      return false;
    const { order, columns, widths } = item;
    return (
      Array.isArray(order) &&
      order.length === partsColumns.length &&
      validColumns(order, partsColumns) &&
      validColumns(columns, partsColumnChoices) &&
      record(widths) &&
      Object.entries(widths).every(
        ([name, width]) =>
          partsColumns.some(({ id }) => id === name) &&
          typeof width === 'number' &&
          Number.isInteger(width) &&
          width >= minPartsWidth &&
          width <= maxPartsWidth,
      )
    );
  });
}

export function rememberPartsList(
  saved: PartsLists | undefined,
  key: string,
  preferences: PartsListPreferences,
) {
  const entries = Object.entries(saved ?? {}).filter(([id]) => id !== key);
  if (preferences !== defaultPartsList) entries.push([key, preferences]);
  return Object.fromEntries(entries.slice(-maxProjects));
}
