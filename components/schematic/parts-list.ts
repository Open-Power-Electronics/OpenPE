import { displayPartValue, partFields } from '@/lib/library/catalog';
import type { Footprint } from '@/lib/pcb/board';
import type { SheetPage } from '@/lib/schematic/hierarchy';
import type { EditorView } from '../EditorViewSwitch';
import { readQuantity } from '../quantity-units';
import { schematicPageLabel } from './sheet-path';

import {
  defaultPartsList,
  partsColumns,
  minPartsWidth,
  maxPartsWidth,
  type PartsColumn,
  type PartsWidths,
} from '@/lib/parts-list-preferences';
export type PartsSort = { id: PartsColumn; direction: 'ascending' | 'descending' };
export type PartsFilters = Partial<Record<PartsColumn, string>>;
export type PartsTarget = { sheetId: string; id: string };
export type PartsRow = {
  target: PartsTarget;
  boardBlock: string;
  cells: Record<PartsColumn, string>;
};

export function partsLocationBlock(row: PartsRow, mode: EditorView, blocked: string) {
  if (mode === 'canvas') return '';
  return blocked || (mode === 'source' ? '' : row.boardBlock);
}

export function visiblePartsColumns(
  columns: PartsColumn[],
  multipleSheets: boolean,
  order = defaultPartsList.order,
) {
  return partsColumns
    .filter(({ id }) => (id === 'sheet' ? multipleSheets : id === 'ref' || columns.includes(id)))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

export function movePartsColumn(
  order: PartsColumn[],
  from: PartsColumn,
  over: PartsColumn,
  after: boolean,
) {
  if (from === over) return order;
  const next = order.filter((id) => id !== from);
  next.splice(next.indexOf(over) + Number(after), 0, from);
  return next.every((id, index) => id === order[index]) ? order : next;
}

// Untouched columns share spare room. Resizing one column never moves its left edge.
export function partsTableLayout(
  visible: ReturnType<typeof visiblePartsColumns>,
  widths: PartsWidths,
  available: number,
) {
  const preferred = visible.reduce((total, column) => total + column.width, 0);
  const extra = Math.max(0, available - preferred) / Math.max(1, visible.length - 1);
  let total = 0;
  const sizes = visible.map(({ id, label, width }, index) => {
    const automatic =
      index === visible.length - 1
        ? Math.max(width, available - total)
        : width + (id !== 'ref' ? Math.floor(extra) : 0);
    const size = Math.min(maxPartsWidth, Math.max(minPartsWidth, widths[id] ?? automatic));
    total += size;
    return { id, label, min: minPartsWidth, max: maxPartsWidth, width: size };
  });
  return { sizes, total };
}

export function partsRows(pages: readonly SheetPage[], footprints: Footprint[] = []): PartsRow[] {
  // Index once across all instances. Duplicate links cannot provide a unique model or target.
  const linked = new Map<string, Footprint | null>();
  for (const footprint of footprints) {
    const id = footprint.symbolId;
    if (id) linked.set(id, linked.has(id) ? null : footprint);
  }
  const rows: PartsRow[] = [];
  for (const page of pages) {
    const sheet = schematicPageLabel(pages, page);
    for (const part of page.circuit.parts) {
      if (part.ref.startsWith('#')) continue;
      const footprint = linked.get(part.id);
      const fields = partFields(part);
      rows.push({
        target: { sheetId: page.circuit.id, id: part.id },
        boardBlock:
          footprint === null
            ? 'The component has more than one linked footprint.'
            : footprint
              ? ''
              : 'The component has no linked PCB footprint.',
        cells: {
          ref: part.ref,
          sheet,
          value: displayPartValue(part),
          footprint: fields.Footprint ?? '',
          model: (footprint?.models ?? []).map(({ path }) => path.split(/[\\/]/).at(-1)).join(', '),
          price: fields.Price ?? '',
          source: fields.Source ?? '',
          manufacturer: fields.Manufacturer ?? '',
          mpn: fields.MPN ?? '',
          library: part.libId.includes(':') ? part.libId.split(':', 1)[0] : '',
          side: footprint ? (footprint.side === 'front' ? 'Front' : 'Back') : '',
          datasheet: fields.Datasheet ?? '',
        },
      });
    }
  }
  return rows;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

// Preserve the original text for display. Compare like units without converting currencies.
function numericCell(id: PartsColumn, text: string) {
  if (id === 'value') {
    const unit = text.trim().match(/(Hz|Ω|F|H|V|A|W)$/)?.[1] ?? '';
    const value = readQuantity(text, unit || 'Ω');
    return Number.isFinite(value) ? { unit, value } : null;
  }
  if (id !== 'price') return null;
  const match = /^([$€£¥]|USD|EUR|GBP|CNY)?\s*(\d+\.?\d*|\.\d+)$/i.exec(text.trim());
  if (!match || !Number.isFinite(Number(match[2]))) return null;
  return { unit: match[1]?.toUpperCase() ?? '', value: Number(match[2]) };
}

function columnFilter(id: PartsColumn, text: string) {
  const query = text.trim();
  const comparison = /^(>=|<=|>|<)(.+)$/.exec(query);
  const number = comparison && numericCell(id, comparison[2]);
  if (comparison && number) {
    return (value: string) => {
      const cell = numericCell(id, value);
      if (!cell || (number.unit && cell.unit !== number.unit)) return false;
      switch (comparison[1]) {
        case '>':
          return cell.value > number.value;
        case '<':
          return cell.value < number.value;
        case '>=':
          return cell.value >= number.value;
        default:
          return cell.value <= number.value;
      }
    };
  }
  const term = query.toLowerCase();
  if (term.startsWith('='))
    return (value: string) => value.trim().toLowerCase() === term.slice(1).trim();
  return (value: string) => value.toLowerCase().includes(term);
}

export function visibleParts(
  rows: PartsRow[],
  columns: readonly { id: PartsColumn }[],
  search: string,
  filters: PartsFilters,
  sort: PartsSort | null,
) {
  const query = search.trim().toLowerCase();
  const tests = columns.flatMap(({ id }) => {
    const filter = filters[id]?.trim();
    if (!filter) return [];
    const matches = columnFilter(id, filter);
    return [(row: PartsRow) => matches(row.cells[id])];
  });
  const result = rows.filter(
    (row) =>
      tests.every((test) => test(row)) &&
      (!query || columns.some(({ id }) => row.cells[id].toLowerCase().includes(query))),
  );
  if (!sort || !columns.some(({ id }) => id === sort.id)) return result;
  const direction = sort.direction === 'ascending' ? 1 : -1;
  return result
    .map((row) => {
      const text = row.cells[sort.id].trim();
      return { row, text, number: numericCell(sort.id, text) };
    })
    .sort((a, b) => {
      if (!a.text || !b.text) return Number(!!b.text) - Number(!!a.text);
      const x = a.number;
      const y = b.number;
      if (x && y) return direction * (collator.compare(x.unit, y.unit) || x.value - y.value);
      if (x || y) return x ? -direction : direction;
      return direction * collator.compare(a.text, b.text);
    })
    .map(({ row }) => row);
}
