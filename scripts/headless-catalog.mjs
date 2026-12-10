import { createNextPcbLibrary } from '../server/nextpcb-library.mjs';
import { readNextpcbSupplyEvidence, readNextpcbSupplyPrices } from '../server/nextpcb-prices.mjs';
import {
  searchTiModels,
  tiProductNumber,
} from '../plugins/spice-simulation/host/ti-model-search.mjs';

const nextPcbId = /^NextPCB:([1-9]\d{0,18})_(.+)$/;
const tiArchive = /^[A-Z0-9]{6,16}$/;
const defaultSearchPages = 20;

export class HeadlessCatalogError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, { cause });
    this.name = 'HeadlessCatalogError';
    this.code = code;
  }
}

function parseNextPcbIdentity(id) {
  if (typeof id !== 'string' || id.length > 500) return null;
  const match = nextPcbId.exec(id);
  if (!match) return null;
  try {
    const mpn = decodeURIComponent(match[2]);
    if (!mpn.trim() || encodeURIComponent(mpn) !== match[2]) return null;
    return { id, manufacturerId: match[1], mpn };
  } catch {
    return null;
  }
}

function exactEntry(entry, query, manufacturerId) {
  const identity = parseNextPcbIdentity(entry?.id);
  if (
    !identity ||
    identity.mpn.toUpperCase() !== query.toUpperCase() ||
    (manufacturerId && identity.manufacturerId !== manufacturerId)
  )
    return null;
  return {
    ...identity,
    name: typeof entry.name === 'string' ? entry.name : identity.mpn,
    manufacturer: typeof entry.manufacturer === 'string' ? entry.manufacturer : null,
    package: typeof entry.package === 'string' ? entry.package : null,
  };
}

function rateOffer(offer, quantity) {
  if (
    !offer ||
    typeof offer.sku !== 'string' ||
    !Array.isArray(offer.tiers) ||
    offer.tiers.some(
      (tier) =>
        !Number.isSafeInteger(tier?.quantity) ||
        tier.quantity <= 0 ||
        !Number.isFinite(tier?.unitPrice) ||
        tier.unitPrice <= 0,
    )
  )
    throw new HeadlessCatalogError('INVALID_RESPONSE', 'NextPCB returned an invalid price offer.');

  const tiers = [...offer.tiers].sort((a, b) => a.quantity - b.quantity);
  const applicableTier = tiers.filter((tier) => tier.quantity <= quantity).at(-1) ?? null;
  const availability =
    offer.stock === 0
      ? 'out_of_stock'
      : Number.isSafeInteger(offer.stock) && offer.stock > 0
        ? 'in_stock'
        : 'unknown';

  return {
    sku: offer.sku,
    manufacturer: typeof offer.manufacturer === 'string' ? offer.manufacturer : null,
    ...(Number.isSafeInteger(offer.stock) && offer.stock >= 0 ? { stock: offer.stock } : {}),
    availability,
    stockSufficient:
      Number.isSafeInteger(offer.stock) && offer.stock >= 0 ? offer.stock >= quantity : null,
    tiers,
    minimumOrderQuantity: tiers[0]?.quantity ?? null,
    quantityCovered: applicableTier !== null,
    applicableTier,
    applicableUnitPrice: applicableTier?.unitPrice ?? null,
  };
}

/**
 * Creates a standalone Node catalog client. Provider fetches are injected so callers
 * can use the normal network or an offline fixture; no desktop host or grant is used.
 *
 * @param {{fetcher?:typeof fetch,signal?:AbortSignal,dataDir?:string,maxSearchPages?:number}} options
 */
export function createHeadlessCatalog({
  fetcher = fetch,
  signal: parentSignal,
  dataDir,
  maxSearchPages = defaultSearchPages,
} = {}) {
  if (typeof fetcher !== 'function') throw new TypeError('A fetch implementation is required.');
  if (!Number.isSafeInteger(maxSearchPages) || maxSearchPages < 1 || maxSearchPages > 100)
    throw new RangeError('NextPCB search page limit must be from 1 to 100.');

  const shutdown = new AbortController();
  const nextpcb = createNextPcbLibrary({ fetcher });
  let readPage;

  const requestSignal = (signal) => {
    const signals = [shutdown.signal];
    if (parentSignal) signals.push(parentSignal);
    if (signal) signals.push(signal);
    return signals.length === 1 ? signals[0] : AbortSignal.any(signals);
  };

  return Object.freeze({
    categories: (signal) =>
      nextpcb.request({ action: 'categories', kind: 'symbols', signal: requestSignal(signal) }),
    async searchPage({ query = '', category = '', offset = 0, signal }) {
      const page = await nextpcb.request({
        action: 'search',
        kind: 'symbols',
        query,
        category,
        offset,
        signal: requestSignal(signal),
      });
      return {
        items: page.entries.map((p) => ({ ...p, ...parseNextPcbIdentity(p.id) })),
        nextOffset: page.nextOffset,
        total: page.total,
      };
    },
    quoteEvidence: (products, signal) =>
      readNextpcbSupplyEvidence(fetcher, products, requestSignal(signal)),
    /** Read the live NextPCB product identified by a previously observed catalog ID.
     * @param {{identity:string,signal?:AbortSignal}} input */
    async describeNextPcb({ identity, signal }) {
      return nextpcb.componentInfo(identity, requestSignal(signal));
    },
    /** @param {{identity:string,signal?:AbortSignal}} input */
    async readNextPcbSymbol({ identity, signal }) {
      return nextpcb.request({
        action: 'detail',
        kind: 'symbols',
        id: identity,
        signal: requestSignal(signal),
      });
    },
    /** @param {{identity:string,signal?:AbortSignal}} input */
    async readNextPcbIdentity({ identity, signal }) {
      const parsed = parseNextPcbIdentity(identity);
      if (!parsed) throw new HeadlessCatalogError('INVALID_INPUT', 'Choose a NextPCB identity.');
      // pricingPart verifies the returned manufacturer ID and exact MPN against this product key.
      const part = await nextpcb.pricingPart(identity, requestSignal(signal));
      return { ...parsed, name: part.mpn, manufacturer: part.manufacturer };
    },
    /** @param {{mpn:string,manufacturerId?:string,signal?:AbortSignal}} input */
    async searchNextPcb({ mpn, manufacturerId, signal }) {
      const query = typeof mpn === 'string' ? mpn.trim() : '';
      if (
        !query ||
        query.length > 200 ||
        /[\u0000-\u001f]/.test(query) ||
        (manufacturerId !== undefined &&
          (typeof manufacturerId !== 'string' || !/^[1-9]\d{0,18}$/.test(manufacturerId)))
      )
        throw new HeadlessCatalogError('INVALID_INPUT', 'Enter a valid NextPCB MPN.');

      const matches = new Map();
      const offsets = new Set();
      const operationSignal = requestSignal(signal);
      let offset = 0;
      let pages = 0;
      let complete = false;
      while (pages < maxSearchPages) {
        operationSignal.throwIfAborted();
        if (offsets.has(offset))
          throw new HeadlessCatalogError('INVALID_RESPONSE', 'NextPCB repeated a search page.');
        offsets.add(offset);
        const page = await nextpcb.request({
          action: 'search',
          kind: 'symbols',
          library: 'NextPCB',
          query,
          offset,
          signal: operationSignal,
        });
        if (
          !Array.isArray(page?.entries) ||
          !(page.nextOffset === null || Number.isSafeInteger(page.nextOffset))
        )
          throw new HeadlessCatalogError(
            'INVALID_RESPONSE',
            'NextPCB returned an invalid search page.',
          );
        for (const entry of page.entries) {
          const identity = exactEntry(entry, query, manufacturerId);
          if (identity) matches.set(identity.id, identity);
        }
        pages++;
        if (page.nextOffset === null) {
          complete = true;
          break;
        }
        if (page.nextOffset <= offset)
          throw new HeadlessCatalogError(
            'INVALID_RESPONSE',
            'NextPCB returned an invalid page cursor.',
          );
        offset = page.nextOffset;
      }

      const identities = [...matches.values()];
      const status = !complete
        ? 'incomplete'
        : identities.length === 0
          ? 'not_found'
          : identities.length === 1
            ? 'found'
            : 'ambiguous';
      return { status, query, identities, pages, complete };
    },

    /** @param {{identity:string,quantity:number,signal?:AbortSignal}} input */
    async quoteNextPcb({ identity, quantity, signal }) {
      const part = parseNextPcbIdentity(identity);
      if (!part || !Number.isSafeInteger(quantity) || quantity <= 0)
        throw new HeadlessCatalogError(
          'INVALID_INPUT',
          'Choose a NextPCB identity and positive quantity.',
        );

      const [result] = await readNextpcbSupplyPrices(
        fetcher,
        [{ manufacturer_id: part.manufacturerId, mpn: part.mpn }],
        requestSignal(signal),
      );
      if (result.error) throw new HeadlessCatalogError('UPSTREAM_ERROR', result.error);
      const quote = result.quote;
      const offers = quote.offers.map((offer) => rateOffer(offer, quantity));
      const availability =
        offers.length === 0
          ? 'not_quoted'
          : offers.every((offer) => offer.availability === 'out_of_stock')
            ? 'out_of_stock'
            : offers.some((offer) => offer.availability === 'in_stock')
              ? 'in_stock'
              : 'unknown';
      return {
        status: offers.length ? 'quoted' : 'unquoted',
        availability,
        identity: part,
        quantity,
        currency: quote.currency,
        checkedAt: quote.checkedAt,
        offers,
      };
    },

    /** @param {{partNumber:string,signal?:AbortSignal}} input */
    async searchTiModels({ partNumber, signal }) {
      const product = tiProductNumber(partNumber);
      if (!product)
        throw new HeadlessCatalogError('INVALID_INPUT', 'Enter a valid TI product number.');
      const result = await searchTiModels(product, fetcher, requestSignal(signal));
      return { status: result.models.length ? 'found' : 'no_models', ...result };
    },

    /** @param {{archive:string,dataDir?:string,signal?:AbortSignal}} input */
    async importTiModel({ archive, dataDir: target = dataDir, signal }) {
      if (!tiArchive.test(archive))
        throw new HeadlessCatalogError('INVALID_INPUT', 'Choose a TI model archive ID.');
      if (typeof target !== 'string' || !target.trim())
        throw new HeadlessCatalogError('INVALID_INPUT', 'Provide a local model cache directory.');
      const { importTiModelArchive } =
        await import('../plugins/spice-simulation/host/ti-model-import.mjs');
      const libraries = await importTiModelArchive(target, archive, fetcher, requestSignal(signal));
      return { archive, libraries };
    },

    /** @param {{identity:string,signal?:AbortSignal}} input */
    nextPcbDatasheetReference({ identity, signal }) {
      if (!parseNextPcbIdentity(identity))
        throw new HeadlessCatalogError('INVALID_INPUT', 'Choose a NextPCB identity.');
      return nextpcb.datasheetReference(identity, requestSignal(signal));
    },

    /** Read a bounded text page through the same identity and PDF admission as the desktop. */
    async readNextPcbDatasheetPage({ identity, page, signal }) {
      if (
        !parseNextPcbIdentity(identity) ||
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page > 10000
      )
        throw new HeadlessCatalogError(
          'INVALID_INPUT',
          'Choose an exact NextPCB ID and a one-based datasheet page.',
        );
      const { createLibraryDatasheetReader } = await import('../server/library-datasheets.mjs');
      readPage ??= createLibraryDatasheetReader({
        shutdown: shutdown.signal,
        fetcher,
        textOnly: true,
        reference: async ({ id }, owner) => ({
          value: await nextpcb.datasheetReference(id, owner),
        }),
      });
      const result = await readPage(
        { id: identity, kind: 'symbols', source: 'huaqiu', page },
        requestSignal(signal),
      );
      return result
        ? { identity, page: result.page, pageCount: result.pageCount, text: result.text }
        : { identity, status: 'unavailable' };
    },

    close() {
      shutdown.abort();
      nextpcb.close();
    },
  });
}
