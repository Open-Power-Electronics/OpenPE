import { api } from '../bridge';
import {
  libraryRequirements,
  matchesSymbolRequirements,
  onlineSearchTarget,
  type LibraryEntry,
  type LibraryRequirements,
} from './catalog';

export const symbolAssetColumns = ['footprint', 'model', 'datasheet', 'inStock'] as const;
export const symbolSortDirections = ['descending', 'ascending'] as const;
type SymbolAssetColumn = (typeof symbolAssetColumns)[number];
export type SymbolSortDirection = (typeof symbolSortDirections)[number];

export function symbolAssetValue(entry: LibraryEntry, column: SymbolAssetColumn) {
  if (column === 'datasheet') return entry.hasDatasheet;
  if (column === 'inStock') return entry.inStock;
  switch (entry.footprintPreview) {
    case '2d-and-3d':
      return true;
    case '2d':
      return column === 'footprint';
    case 'unavailable':
      return false;
    default:
      return null;
  }
}

export function compareSymbolAssets(
  first: LibraryEntry,
  second: LibraryEntry,
  column: SymbolAssetColumn,
  direction: SymbolSortDirection = 'descending',
) {
  const a = symbolAssetValue(first, column);
  const b = symbolAssetValue(second, column);
  if (a == null || b == null) return Number(a == null) - Number(b == null);
  return direction === 'ascending' ? Number(a) - Number(b) : Number(b) - Number(a);
}

export type LibrarySearchProgress = { completed: number; total: number };
type LibrarySearchEntry = { type: 'entry'; entry: LibraryEntry };
type LibraryCatalogPage = { type: 'catalog'; ids: string[]; nextOffset: number };

export function isLibraryCatalogPage(value: unknown, offset: number): value is LibraryCatalogPage {
  const page = value as Partial<LibraryCatalogPage> | null;
  return (
    page?.type === 'catalog' &&
    typeof page.nextOffset === 'number' &&
    Number.isSafeInteger(page.nextOffset) &&
    page.nextOffset > offset && page.nextOffset <= 999999 &&
    Array.isArray(page.ids) &&
    page.ids.length > 0 && page.ids.length <= onlineSearchTarget &&
    page.ids.every((id) => typeof id === 'string' && id.length <= 500) &&
    new Set(page.ids).size === page.ids.length
  );
}

export function isLibrarySearchEntry(value: unknown, library: string): value is LibrarySearchEntry {
  const frame = value as Partial<LibrarySearchEntry> | null;
  const entry = frame?.entry;
  return (
    frame?.type === 'entry' &&
    (library === 'JLCPCB' || library === 'NextPCB') &&
    entry?.library === library &&
    typeof entry.id === 'string' &&
    entry.id.startsWith(library + ':') &&
    entry.id.length <= 500 &&
    typeof entry.name === 'string' &&
    typeof entry.description === 'string' &&
    typeof entry.keywords === 'string'
  );
}

export type LibrarySearchPage = {
  entries: LibraryEntry[];
  libraries: string[];
  total: number;
  nextOffset?: number | null;
};

export function isLibrarySearchProgress(value: unknown): value is LibrarySearchProgress {
  if (!value || typeof value !== 'object') return false;
  const { completed, total } = value as Partial<LibrarySearchProgress>;
  return (
    typeof completed === 'number' &&
    typeof total === 'number' &&
    Number.isSafeInteger(completed) &&
    Number.isSafeInteger(total) &&
    total > 0 &&
    completed >= 0 &&
    completed <= total
  );
}

export async function readLibrarySearch(
  {
    kind,
    query = '',
    library = '',
    category = '',
    offset = 0,
    sortBy,
    sortDirection,
    includeAssetStatus = sortBy !== undefined,
    terminalCount,
    matchFootprintPads = false,
    ...requirements
  }: LibraryRequirements & {
    kind: 'symbols' | 'footprints';
    query?: string;
    library?: string;
    category?: string;
    offset?: number;
    includeAssetStatus?: boolean;
    sortBy?: SymbolAssetColumn;
    sortDirection?: SymbolSortDirection;
    terminalCount?: number;
    matchFootprintPads?: boolean;
  },
  signal: AbortSignal,
  onProgress?: (value: LibrarySearchProgress | LibrarySearchEntry | LibraryCatalogPage) => void,
): Promise<LibrarySearchPage> {
  if (sortBy !== undefined && (kind !== 'symbols' || !includeAssetStatus))
    throw new Error('Asset sorting requires a symbol search with asset checks enabled.');
  if (sortDirection !== undefined && sortBy === undefined)
    throw new Error('Specify sortBy when providing sortDirection.');
  // Sort only the checked page, preserving its provider cursor and tie order.
  const ordered = (page: LibrarySearchPage) =>
    sortBy === undefined
      ? page
      : {
          ...page,
          entries: page.entries.toSorted((a, b) => compareSymbolAssets(a, b, sortBy, sortDirection)),
        };
  const params = new URLSearchParams({ q: query, library, offset: String(offset) });
  if (category) params.set('category', category);
  if (includeAssetStatus) params.set('includeAssetStatus', '1');
  if (terminalCount !== undefined) params.set('terminalCount', String(terminalCount));
  if (matchFootprintPads) params.set('matchFootprintPads', '1');
  for (const key of libraryRequirements) if (requirements[key]) params.set(key, '1');
  const stream =
    (includeAssetStatus ||
      terminalCount !== undefined ||
      matchFootprintPads ||
      libraryRequirements.some((key) => requirements[key])) &&
    onProgress;
  const response = await api(`libraries/${kind}?${params}`, {
    signal,
    ...(stream && { headers: { Accept: 'application/x-ndjson' } }),
  });
  if (!stream) return ordered(await response.json());
  if (
    !response.body ||
    response.headers.get('content-type')?.split(';')[0] !== 'application/x-ndjson'
  )
    throw new Error('Invalid library search response.');

  const reader = response.body
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))
    .getReader();
  const maxFrameLength = 512 * 1024;
  const previews = new Set<string>();
  let catalog: LibraryCatalogPage | undefined;
  let pending = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) throw new Error('Library search ended before the results arrived.');
      pending += value;
      let end = pending.indexOf('\n');
      while (end >= 0) {
        if (end > maxFrameLength) throw new Error('Library search response is too large.');
        const frame = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        signal.throwIfAborted();
        if (frame?.type === 'result') {
          if (catalog && (
            frame.result?.nextOffset !== catalog.nextOffset ||
            frame.result?.entries?.length !== catalog.ids.length ||
            catalog.ids.some((id, i) => frame.result.entries[i]?.id !== id)
          )) throw new Error('Library page changed during drawing checks.');
          return ordered(frame.result);
        }
        if (frame?.type === 'error' && typeof frame.error === 'string')
          throw Object.assign(new Error(frame.error), { code: frame.code });
        if (frame?.type === 'entry') {
          if (
            (!includeAssetStatus && !libraryRequirements.some((key) => requirements[key])) ||
            kind !== 'symbols' ||
            !isLibrarySearchEntry(frame, library) ||
            (catalog && !previews.has(frame.entry.id)) ||
            !matchesSymbolRequirements(frame.entry, requirements)
          )
            throw new Error('Invalid library preview entry.');
          previews.add(frame.entry.id);
          if (previews.size > onlineSearchTarget) throw new Error('Too many library preview entries.');
          stream({ type: 'entry', entry: frame.entry });
        } else if (frame?.type === 'catalog') {
          if (
            catalog || !isLibraryCatalogPage(frame, offset) ||
            terminalCount !== undefined || matchFootprintPads ||
            requirements.requireFootprint || requirements.requireModel ||
            (requirements.requireDatasheet && library !== 'JLCPCB') ||
            frame.ids.length !== previews.size || frame.ids.some((id) => !previews.has(id))
          ) throw new Error('Invalid library catalog page.');
          catalog = frame;
          stream(frame);
        } else {
          if (frame?.type !== 'progress' || !isLibrarySearchProgress(frame))
            throw new Error('Invalid library search progress.');
          stream({ completed: frame.completed, total: frame.total });
        }
        end = pending.indexOf('\n');
      }
      if (pending.length > maxFrameLength) throw new Error('Library search response is too large.');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
