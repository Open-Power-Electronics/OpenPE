import type { Circuit } from './circuit';
import { fieldId, selectedField } from './schematic-edit';
import type { SchematicLayers } from './schematic-layers';
import { schematicOutlineIds, visibleSchematicIds } from './schematic-view';
import type { SchematicSectionView } from './schematic-section';
import { schematicSheetBlocks, schematicSheetPorts } from './schematic-hierarchy';

export const schematicSelectionFilterOptions = [
  { id: 'symbols', label: 'Symbols' },
  { id: 'wires', label: 'Wires' },
  { id: 'labels', label: 'Labels' },
  { id: 'text', label: 'Text' },
  { id: 'sheets', label: 'Sheets' },
] as const;
export type SchematicSelectionFilter = (typeof schematicSelectionFilterOptions)[number]['id'];
export type SchematicSelectionFilters = Record<SchematicSelectionFilter, boolean>;
export const defaultSchematicSelectionFilters: SchematicSelectionFilters = {
  symbols: true,
  wires: true,
  labels: true,
  text: true,
  sheets: true,
};

export function selectableSchematicOutlineIds(
  doc: Circuit,
  layers: SchematicLayers,
  filters: SchematicSelectionFilters,
): Set<string> {
  return layers.notes && filters.text ? schematicOutlineIds(doc.original) : new Set();
}

/** Selection eligibility is local view state, independent of drawing and wire targets. */
export function selectableSchematicIds(
  doc: Circuit,
  layers: SchematicLayers,
  filters: SchematicSelectionFilters = defaultSchematicSelectionFilters,
  sectionView: SchematicSectionView = 'all',
): Set<string> {
  const visible = visibleSchematicIds(doc, layers, sectionView);
  const ports = layers.labels ? schematicSheetPorts(doc) : [];
  for (const { id } of ports) visible.add(id);
  const sheets = layers.symbols ? schematicSheetBlocks(doc) : [];
  for (const { id } of sheets) {
    visible.add(id);
    if (filters.sheets && filters.text) visible.add(fieldId(id, 'Sheetname'));
  }
  if (schematicSelectionFilterOptions.every(({ id }) => filters[id])) return visible;
  const symbols = new Set([...doc.parts, ...(doc.noConnects ?? [])].map(({ id }) => id));
  const sheetIds = new Set(sheets.map(({ id }) => id));
  const wires = new Set([...doc.wires, ...doc.junctions].map((item) => item.id));
  const labels = new Set([...doc.labels, ...ports].map(({ id }) => id));
  return new Set(
    [...visible].filter((id) => {
      if (selectedField(id)) return filters.text;
      if (symbols.has(id)) return filters.symbols;
      if (wires.has(id)) return filters.wires;
      if (labels.has(id)) return filters.labels;
      if (sheetIds.has(id)) return filters.sheets;
      return filters.text;
    }),
  );
}
