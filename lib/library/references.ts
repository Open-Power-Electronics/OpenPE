import { api } from '../bridge';
import { previewAccept, readPreviewResponse, type PreviewProgress } from './preview-response';
import {
  isLibraryDatasheetSource,
  isLibraryPriceSource,
  type LibraryDatasheetSource,
  type LibraryPrice,
  type LibraryPriceSource,
} from './catalog';

type LibraryKind = 'symbols' | 'footprints';

function isLibraryPrice(value: unknown, source: LibraryPriceSource): value is LibraryPrice {
  const quote = value as Partial<LibraryPrice> | null;
  return (
    quote?.source === source &&
    quote.currency === 'USD' &&
    typeof quote.checkedAt === 'number' &&
    Number.isSafeInteger(quote.checkedAt) &&
    quote.checkedAt > 0 &&
    quote.checkedAt <= 8.64e15 &&
    (quote.inStock === undefined || quote.inStock === null || typeof quote.inStock === 'boolean') &&
    Array.isArray(quote.offers) &&
    quote.offers.length <= 4 &&
    quote.offers.every(
      (offer) =>
        offer &&
        typeof offer.sku === 'string' &&
        /^[A-Za-z0-9_-]{1,64}$/.test(offer.sku) &&
        (offer.manufacturer === null ||
          (typeof offer.manufacturer === 'string' &&
            offer.manufacturer.trim().length > 0 &&
            offer.manufacturer.length <= 200)) &&
        (offer.stock === undefined || (Number.isSafeInteger(offer.stock) && offer.stock >= 0)) &&
        Array.isArray(offer.tiers) &&
        offer.tiers.length > 0 &&
        offer.tiers.length <= 32 &&
        offer.tiers.every(
          (tier: LibraryPrice['offers'][number]['tiers'][number]) =>
            tier &&
            Number.isSafeInteger(tier.quantity) &&
            tier.quantity > 0 &&
            Number.isFinite(tier.unitPrice) &&
            tier.unitPrice > 0,
        ),
    )
  );
}

export type DatasheetPage = {
  page: number;
  pageCount: number;
  image: { mimeType: 'image/png'; data: string; width: number; height: number };
};
export type CatalogPdf = { id: string; kind: LibraryKind; source: LibraryDatasheetSource };
export type PdfOutlineEntry = { title: string; page: number; depth: number };
export type PdfTextMatch = {
  page: number;
  text: string;
  boxes: [number, number, number, number][];
};
export type PdfSearchBatch = {
  matches: PdfTextMatch[];
  nextPage: number | null;
  truncated: boolean;
};

function isDatasheetPage(value: unknown, page: number): value is DatasheetPage {
  const result = value as DatasheetPage | null;
  const image = result?.image;
  return (
    result?.page === page &&
    Number.isInteger(result.pageCount) &&
    result.pageCount >= page &&
    result.pageCount <= 10_000 &&
    image?.mimeType === 'image/png' &&
    Number.isInteger(image.width) &&
    image.width >= 1 &&
    image.width <= 2400 &&
    Number.isInteger(image.height) &&
    image.height >= 1 &&
    image.height <= 2400 &&
    typeof image.data === 'string' &&
    image.data.length <= Math.ceil((8 * 1024 * 1024) / 3) * 4 &&
    image.data.startsWith('iVBORw0KGgo')
  );
}

export async function readLibraryPrice(
  input: { id: string; kind: LibraryKind; source: LibraryPriceSource },
  signal: AbortSignal,
): Promise<LibraryPrice> {
  if (!isLibraryPriceSource(input.id, input.source))
    throw new Error('Unsupported price source for this catalog.');
  const query = new URLSearchParams(input);
  const response = await api(`library-price?${query}`, { signal, cache: 'no-store' });
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json')
    throw Object.assign(new Error('The price service is unavailable.'), {
      code: 'LIBRARY_PRICE_SERVICE',
    });
  const value: unknown = await response.json();
  signal.throwIfAborted();
  if (!isLibraryPrice(value, input.source)) throw new Error('Invalid library price quote.');
  return value;
}

export async function readLibraryDatasheet(
  input: CatalogPdf & { page: number; operation?: 'thumbnail' },
  signal: AbortSignal,
  onProgress?: PreviewProgress,
): Promise<DatasheetPage | null> {
  if (!isLibraryDatasheetSource(input.id, input.kind, input.source))
    throw new Error('Unsupported datasheet source for this catalog.');
  const response = await api('library-datasheet', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: onProgress ? { Accept: previewAccept } : undefined,
    signal,
  });
  const value: unknown = await readPreviewResponse(response, signal, onProgress);
  signal.throwIfAborted();
  if (value !== null && !isDatasheetPage(value, input.page))
    throw new Error('Invalid datasheet preview.');
  return value;
}

function isPdfPageNumber(page: unknown): page is number {
  return typeof page === 'number' && Number.isInteger(page) && page >= 1 && page <= 10_000;
}

export async function readCatalogPdfOutline(input: CatalogPdf, signal: AbortSignal) {
  const response = await api('library-datasheet', {
    method: 'POST',
    body: JSON.stringify({ ...input, operation: 'outline' }),
    signal,
  });
  const value = (await response.json()) as { entries: PdfOutlineEntry[] } | null;
  signal.throwIfAborted();
  if (
    !Array.isArray(value?.entries) ||
    value.entries.length > 256 ||
    value.entries.some(
      (entry) =>
        !entry ||
        !isPdfPageNumber(entry.page) ||
        typeof entry.title !== 'string' ||
        entry.title.length > 240 ||
        !Number.isInteger(entry.depth) ||
        entry.depth < 0 ||
        entry.depth >= 12,
    )
  )
    throw new Error('Invalid PDF outline.');
  return value.entries;
}

export async function searchCatalogPdf(
  input: CatalogPdf,
  query: string,
  page: number,
  signal: AbortSignal,
) {
  const response = await api('library-datasheet', {
    method: 'POST',
    body: JSON.stringify({ ...input, operation: 'search', query, page }),
    signal,
  });
  const value = (await response.json()) as PdfSearchBatch | null;
  signal.throwIfAborted();
  if (
    !value ||
    typeof value.truncated !== 'boolean' ||
    (value.nextPage !== null && (!isPdfPageNumber(value.nextPage) || value.nextPage <= page)) ||
    !Array.isArray(value.matches) ||
    value.matches.length > 128 ||
    value.matches.some(
      (match) =>
        !match ||
        !isPdfPageNumber(match.page) ||
        match.page < page ||
        typeof match.text !== 'string' ||
        match.text.length > 240 ||
        !Array.isArray(match.boxes) ||
        match.boxes.length > 16 ||
        match.boxes.some(
          (box) =>
            !Array.isArray(box) ||
            box.length !== 4 ||
            box.some(
              (coordinate) => !Number.isFinite(coordinate) || coordinate < 0 || coordinate > 1,
            ),
        ),
    )
  )
    throw new Error('Invalid PDF search results.');
  return value;
}

export async function downloadCatalogPdf(input: CatalogPdf, signal: AbortSignal) {
  const response = await api('library-datasheet', {
    method: 'POST',
    body: JSON.stringify({ ...input, operation: 'download' }),
    signal,
  });
  const length = Number(response.headers.get('content-length'));
  const limit = 32 * 1024 * 1024;
  if (response.headers.get('content-type')?.split(';')[0] !== 'application/pdf' || length > limit)
    throw new Error('The PDF is unavailable.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  signal.throwIfAborted();
  if (bytes.length > limit || String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-')
    throw new Error('The PDF is unavailable.');
  return bytes;
}
