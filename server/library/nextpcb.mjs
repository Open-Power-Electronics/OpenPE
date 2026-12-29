import {
  parseLibrary,
  resolveSymbol,
  symbolUnits,
  parseSExpr,
  propertyValue,
  children,
  child,
  num,
  val,
  quote,
  createProject,
  createLibraryPart,
  libraryPackageQuery,
  matchesLibraryPackage,
  matchesSupply,
  validateProject,
} from '../generated/library-format.mjs';
import {
  createEmptyPCB,
  createPCBFootprint,
  readLibraryFootprint,
} from '../generated/pcb-layout-format.mjs';
import { officialModelRelativePath } from './model-reference.mjs';
import { CatalogHttpError, readCatalogBytes, shareCatalogRead } from './online-fetch.mjs';
import { LibraryAssetUnavailable } from './asset-error.mjs';
import { createDrawingCache, createModelKey } from './drawing-cache.mjs';
import { hqCategories, hqPage, hqPageSize, hqQuote, matchesHqProduct } from './hq-catalog.mjs';
import { matchesPricePart } from './prices.mjs';
import { catalogPdfUrl } from './catalog-pdf-url.mjs';

const ORIGIN = 'https://library.nextpcb.com';
const PAGE_SIZE = 50;
const SUGGESTED_CATEGORY = '1737';
const MAX_NATIVE_BYTES = 2_000_000;
const MAX_JSON_BYTES = 2_000_000;
const MAX_MODEL_BYTES = 32 * 1024 * 1024;
const CACHE_LIFETIME = 5 * 60_000;

function text(value, maximum = 4096) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f]/.test(value))
    throw new Error('NextPCB returned invalid component metadata.');
  return value;
}

function description(value) {
  if (typeof value !== 'string' || value.length > 4096)
    throw new Error('NextPCB returned invalid component metadata.');
  return text(value.replace(/[\t\r\n]+/g, ' '));
}

function identity(manufacturer, mpn) {
  const number = String(manufacturer);
  if (!/^[1-9]\d{0,18}$/.test(number) || !text(mpn, 200))
    throw new Error('NextPCB returned an invalid component identity.');
  const id = `NextPCB:${number}_${encodeURIComponent(mpn)}`;
  if (id.length > 500) throw new Error('NextPCB component identity exceeds its supported limit.');
  return id;
}

function decodeIdentity(id) {
  if (typeof id !== 'string' || id.length > 500)
    throw new Error('Invalid NextPCB component identity.');
  const match = /^NextPCB:([1-9]\d{0,18})_(.+)$/.exec(id);
  if (!match) throw new Error('Invalid NextPCB component identity.');
  let mpn;
  try {
    mpn = decodeURIComponent(match[2]);
    if (identity(match[1], mpn) !== id) throw new Error();
  } catch {
    throw new Error('Invalid NextPCB component identity.');
  }
  return { manufacturer_id: match[1], mpn };
}

function assetUrl(value, extension) {
  if (typeof value !== 'string' || value.length > 2048)
    throw new LibraryAssetUnavailable('NextPCB returned an invalid native asset URL.');
  const source = value.startsWith('//') ? `https:${value}` : value;
  const basename = /^https:\/\/file\.eda\.cn\/web[12]\/M00\/(?:[A-Za-z0-9_-]+\/)*([^/\\?#]+)$/.exec(
    source,
  )?.[1];
  let filename = '';
  try {
    if (basename) filename = decodeURIComponent(basename);
  } catch {
    throw new LibraryAssetUnavailable('NextPCB returned an invalid native asset URL.');
  }
  if (
    /[\u0000-\u001f\u007f]/.test(filename) ||
    !new RegExp(`^[\\p{L}\\p{N}_-][\\p{L}\\p{N} _().+-]*\\.${extension}$`, 'u').test(filename)
  )
    throw new LibraryAssetUnavailable(
      'NextPCB native asset is outside its supported HTTPS source.',
    );
  return new URL(source).href;
}

function footprintWarning(message) {
  const reason = String(message)
    .replace(/[\u0000-\u001f]/g, ' ')
    .slice(0, 300);
  return `Footprint unavailable: ${reason} Choose a supported footprint in Properties.`;
}

function put(cache, key, value, limit) {
  const record = { time: Date.now(), value: structuredClone(value) };
  cache.delete(key);
  cache.set(key, record);
  while (cache.size > limit) cache.delete(cache.keys().next().value);
  return record;
}

function liveRecord(cache, key) {
  const entry = cache.get(key);
  if (!entry) return;
  if (Date.now() - entry.time > CACHE_LIFETIME) {
    cache.delete(key);
    return;
  }
  return entry;
}

function cached(cache, key) {
  const entry = liveRecord(cache, key);
  if (entry) return structuredClone(entry.value);
}

function setProperty(symbol, name, value) {
  const existing = children(symbol, 'property').find((node) => val(node) === name);
  if (existing) existing[2] = quote(value);
  else
    symbol.push([
      'property',
      quote(name),
      quote(value),
      ['at', '0', '0', '0'],
      ['effects', ['font', ['size', '1.27', '1.27']], ['hide', 'yes']],
    ]);
}

function readPackage(entry, source) {
  const footprint = parseSExpr(source, MAX_NATIVE_BYTES);
  const version = child(footprint, 'version');
  if (footprint[0] !== 'footprint' || num(version) > 20260206)
    throw new Error('Unsupported NextPCB footprint version.');
  const models = children(footprint, 'model').map((model) => {
    const path = val(model);
    try {
      officialModelRelativePath(path);
    } catch {
      throw new Error('NextPCB model references must use the supported KiCad 3D library.');
    }
    const inchOffsets = children(model, 'at');
    if (inchOffsets.length) {
      const [at] = inchOffsets;
      const xyz = child(at, 'xyz');
      if (
        val(version) !== '20210108' ||
        inchOffsets.length !== 1 ||
        child(model, 'offset') ||
        at.length !== 2 ||
        xyz?.length !== 4
      )
        throw new Error('Unsupported NextPCB 3D model offset.');
      const millimetres = xyz.slice(1).map((coordinate) => {
        if (
          typeof coordinate !== 'string' ||
          !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(coordinate)
        )
          throw new Error('Invalid NextPCB 3D model offset.');
        const mm = Number(coordinate) * 25.4;
        const native = Number(mm.toFixed(6));
        if (!Number.isFinite(mm) || Math.abs(mm) > 100000 || Math.abs(mm - native) > 1e-9)
          throw new Error('NextPCB 3D model offset exceeds native coordinate bounds or precision.');
        return String(native);
      });
      model[model.indexOf(at)] = ['offset', ['xyz', ...millimetres]];
    }
    const offset = child(model, 'offset'),
      scale = child(model, 'scale'),
      rotate = child(model, 'rotate');
    return {
      path,
      ...(offset ? { offset } : {}),
      ...(scale ? { scale } : {}),
      ...(rotate ? { rotate } : {}),
    };
  });
  footprint[1] = quote(entry.id.slice('NextPCB:'.length));
  return {
    ...entry,
    footprint,
    pads: [
      ...new Set(
        children(footprint, 'pad')
          .map((pad) => val(pad))
          .filter(Boolean),
      ),
    ],
    models,
  };
}

/** Read-only public NextPCB catalog; all returned documents still require Core admission. */
export function createNextPcbLibrary({ fetcher = fetch, prepareSearch } = {}) {
  const shutdown = new AbortController();
  const pages = new Map();
  const shopPages = new Map();
  const cadMatches = new Map();
  const waitingChecks = new Set();
  let activeChecks = 0;
  const metadata = new Map();
  const pdfReferences = new WeakMap();
  const modelKey = createModelKey();
  // Keep one full 16-row checked page warm. A package must not evict its own symbol.
  const details = {
    symbols: createDrawingCache(CACHE_LIFETIME),
    footprints: createDrawingCache(CACHE_LIFETIME),
  };
  const pendingReads = new Map();
  const pendingIndexes = new Map();
  const pendingSymbols = new Map();
  const symbolStatus = new Map();
  const categoryCache = new Map();
  const supplyIndex = new Map();
  let preparingPage = false;
  let prepareAfter = 0;
  let supplySequence = 0;
  let active = 0;

  async function readText(url, options, maximum, signal, retryHeaders = false) {
    const storefront = url.startsWith('https://www.hqonline.com/');
    return new TextDecoder('utf-8', { fatal: true }).decode(
      await readCatalogBytes(
        storefront ? 'HQ Online' : 'NextPCB',
        fetcher,
        url,
        options,
        maximum,
        signal,
        { retryStall: storefront || retryHeaders ? 'headers' : undefined },
      ),
    );
  }

  function read(url, options, maximum, signal, retryHeaders = false) {
    const key = options.body ? url + '\n' + options.body : url;
    return shareCatalogRead(pendingReads, key, signal, (shared) =>
      readText(url, options, maximum, shared, retryHeaders),
    );
  }

  async function api(path, body, signal, { request = read, optional = false } = {}) {
    const source = await request(
      ORIGIN + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      },
      MAX_JSON_BYTES,
      signal,
      !optional,
    );
    let result;
    try {
      result = JSON.parse(source);
    } catch {
      throw new Error('NextPCB returned invalid catalog JSON.');
    }
    if (!Number.isSafeInteger(result?.code))
      throw new Error('NextPCB returned an invalid catalog response.');
    if (result.code !== 200000)
      throw new Error(`NextPCB rejected the catalog request (code ${result.code}).`);
    if (!Object.hasOwn(result, 'result'))
      throw new Error('NextPCB returned an invalid catalog response.');
    return result;
  }

  async function componentRecord(id, signal, optional = false) {
    const key = decodeIdentity(id);
    const { result } = await api('/api/chiplet/kicad/productDetail', key, signal, { optional });
    if (!result || identity(result.mfgId, result.mpn) !== id)
      throw new Error('NextPCB returned a different or invalid component.');
    return result;
  }

  async function pricingPart(id, signal) {
    const key = decodeIdentity(id);
    const { entry } = cached(metadata, id) ?? {};
    const manufacturer = entry
      ? entry.manufacturer
      : text((await componentRecord(id, signal)).mfg ?? '', 200);
    return { ...key, manufacturer };
  }

  async function product(id, signal, optional = false) {
    const saved = cached(metadata, id);
    if (saved) return saved;
    const result = await componentRecord(id, signal, optional);
    if (!Array.isArray(result.cadUrlList))
      throw new Error('NextPCB returned a different or invalid component.');
    if (result.cadUrlList.length > 32) throw new Error('NextPCB returned too many native assets.');
    const urls = {};
    const assetErrors = {};
    for (const [type, extension] of [
      ['symbol', 'kicad_sym'],
      ['footprint', 'kicad_mod'],
    ]) {
      const assets = result.cadUrlList.filter((entry) => entry?.type === type);
      if (assets.length > 1) {
        assetErrors[type] = `NextPCB returned ambiguous ${type} assets.`;
        continue;
      }
      if (!assets.length) continue;
      try {
        urls[type] = assetUrl(assets[0].fileUrl, extension);
      } catch (error) {
        if (!(error instanceof LibraryAssetUnavailable)) throw error;
        assetErrors[type] = error.message;
      }
    }
    const datasheet = catalogPdfUrl({ value: result.datasheet }, 'huaqiu');
    const entry = {
      id,
      name: text(result.mpn, 200),
      hasDatasheet: Boolean(datasheet),
      library: 'NextPCB',
      description: description(result.description ?? ''),
      keywords: [text(result.mfg ?? '', 200), text(result.mfPackageCode ?? '', 200)].join(' '),
      ...(result.mfg != null ? { manufacturer: text(result.mfg, 200) } : {}),
      ...(result.mfPackageCode != null ? { package: text(result.mfPackageCode, 200) } : {}),
      ...(urls.footprint || assetErrors.footprint ? { footprint: id } : {}),
    };
    const value = { entry, urls, assetErrors };
    const modelAssets = result.cadUrlList.filter((asset) => asset?.type === '3d');
    value.modelAssets = modelAssets.map((asset) => ({ fileUrl: asset.fileUrl }));
    signal.throwIfAborted();
    if (!Object.keys(assetErrors).length) {
      const record = put(metadata, id, value, 32);
      if (datasheet) pdfReferences.set(record, datasheet);
    }
    return structuredClone(value);
  }

  async function categories(signal) {
    const saved = cached(categoryCache, 'tree');
    if (saved) return saved;
    const value = await hqCategories(read, signal);
    signal.throwIfAborted();
    put(categoryCache, 'tree', value, 1);
    return structuredClone(value);
  }

  async function cadPage(keyword, signal) {
    const saved = cached(pages, keyword);
    if (saved) return saved;
    // Share the validated page itself, with one cancellation owner per transfer.
    return shareCatalogRead(pendingIndexes, keyword, signal, async (shared) => {
      const result = await api(
        '/api/chiplet/products/kicad/queryPage',
        {
          pageNum: 1,
          pageSize: PAGE_SIZE,
          haveEdaModel: 1,
          have3dModel: 0,
          haveSimModel: 0,
          haveSupplierModel: 0,
          desc: keyword,
        },
        shared,
        { request: readText },
      );
      if (
        !Array.isArray(result.result) ||
        result.result.length > PAGE_SIZE ||
        !Number.isSafeInteger(result.total) ||
        result.total < 0
      )
        throw new Error('NextPCB returned an invalid search page.');
      const page = {
        total: result.total,
        entries: result.result.map((row) => {
          let hasFootprint = false;
          try {
            assetUrl(row?.footprintFileUrl, 'kicad_mod');
            hasFootprint = true;
          } catch (error) {
            if (!(error instanceof LibraryAssetUnavailable)) throw error;
          }
          const id = identity(row.manufacturer_id, row.mpn);
          return {
            id,
            name: text(row.mpn, 200),
            hasDatasheet: Boolean(catalogPdfUrl({ value: row.Datasheet }, 'huaqiu')),
            library: 'NextPCB',
            description: description(row.Description ?? ''),
            keywords: [
              text(row.manufacturer ?? '', 200),
              text(row.category ?? '', 200),
              text(row.package ?? '', 200),
            ].join(' '),
            ...(row.manufacturer != null ? { manufacturer: text(row.manufacturer, 200) } : {}),
            ...(row.package != null ? { package: text(row.package, 200) } : {}),
            ...(hasFootprint ? { footprint: id } : {}),
          };
        }),
      };
      const ids = page.entries.map((entry) => entry.id);
      if (new Set(ids).size !== ids.length)
        throw new Error('NextPCB returned duplicate component identities.');
      shared.throwIfAborted();
      put(pages, keyword, page, 128);
      return page;
    });
  }

  // A storefront brand ID is not a NextPCB manufacturer ID. Only a unique
  // full order number and maker match can authorize a native CAD lookup.
  function matchKey(goods) {
    return JSON.stringify([goods.sku, goods.number, goods.name, goods.manufacturer, goods.package]);
  }

  async function matchCad({ row, key, entry }, readCandidates, kind, signal) {
    if (!entry) {
      const find = (rows) => rows.filter((item) => matchesHqProduct(item, row));
      let matches = find(await readCandidates());
      signal.throwIfAborted();
      if (!matches.length) matches = find((await cadPage(row.name, signal)).entries);
      if (matches.length !== 1) return;
      signal.throwIfAborted();
      entry = matches[0];
      // Reuse a verified join across keyword, category and package searches.
      // Stock, USD tiers and native drawing evidence have separate lifetimes.
      put(cadMatches, key, entry, 1024);
    }
    if (kind === 'footprints' && !entry.footprint) {
      // The CAD search index can omit a link present in the component record.
      const { urls } = await product(entry.id, signal);
      if (!urls.footprint) return;
      return { ...entry, footprint: entry.id };
    }
    return entry;
  }

  async function storefront(key, keyword, scope, current, signal, checked) {
    signal.throwIfAborted();
    if (checked) prepareSearch?.();
    const saved = cached(shopPages, key);
    if (saved) return saved;
    const sequence = ++supplySequence;
    const data = await hqPage(read, keyword, scope, current, signal);
    signal.throwIfAborted();
    const page = { ...data, sequence, checkedAt: Date.now() };
    put(shopPages, key, page, 16);
    return page;
  }

  async function search(message, stream) {
    const {
      query = '',
      library = 'NextPCB',
      category = '',
      offset = 0,
    } = message;
    if (
      library !== 'NextPCB' ||
      typeof query !== 'string' ||
      query.length > 200 ||
      /[\u0000-\u001f]/.test(query) ||
      typeof category !== 'string' ||
      (category !== '' && !/^[1-9]\d{0,9}$/.test(category)) ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 999999
    )
      throw new Error('Invalid NextPCB search.');
    const packageQuery = libraryPackageQuery(query);
    if (packageQuery === '')
      return { entries: [], total: 0, nextOffset: null, libraries: ['NextPCB'] };
    const keyword = packageQuery ?? query.trim();
    const scope = category || (keyword ? '' : SUGGESTED_CATEGORY);
    const current = Math.floor(offset / hqPageSize) + 1;
    const key = JSON.stringify([scope, scope ? '' : keyword, current]);
    const storefrontRead = run(message.signal, async (signal) => {
      async function validateCategory() {
        if (!(await categories(signal)).ids.includes(scope))
          throw new Error('Choose an available HQ Online category.');
      }
      // Only the host's fixed suggestion can start alongside tree validation.
      // Never submit an unverified caller-supplied category to HQ.
      if (category) await validateCategory();
      const [products] = await Promise.all([
        storefront(key, keyword, scope, current, signal, message.includeAssetStatus),
        !category && scope && validateCategory(),
      ]);
      return products;
    }, 'HQ Online');
    // HQ owns every result. For a submitted part number, overlap only the
    // public metadata index with the first storefront read. No seller filter,
    // free text, package or category triggers an early index request.
    const control = new AbortController();
    let index;
    if (
      message.includeAssetStatus && !offset && !scope && packageQuery === undefined &&
      !message.requirePrice && !message.requireStock && !shopPages.has(key) &&
      active < 7 && /^[A-Z]{1,10}\d[A-Z0-9.+#-]{2,61}$/i.test(keyword)
    ) {
      const work = message.signal
        ? AbortSignal.any([control.signal, message.signal])
        : control.signal;
      index = run(work, (signal) => cadPage(keyword, signal)).then(
        ({ entries }) => ({ entries }),
        (error) => ({ error }),
      );
    }
    try {
      const page = await storefrontRead;
      return await run(message.signal, (signal) =>
        resolveProducts(message, page, { keyword, packageQuery, scope, index, control }, signal, stream),
      );
    } finally {
      control.abort();
    }
  }

  async function resolveProducts(message, page, lookup, signal, { onMatch, readAhead }) {
    const started = performance.now();
    const { kind, offset = 0, scanLimit = hqPageSize } = message;
    const { keyword, packageQuery, scope, index, control } = lookup;
    const term = keyword.toUpperCase();
    // HQ ignores catId in text search. When scoped, retain its category
    // cursor and match the submitted terms against actual product fields.
    const terms = scope && term && packageQuery === undefined ? term.split(/\s+/) : [];
    const start = offset % hqPageSize;
    const goods = [];
    const missing = [];
    let cursor = start;
    while (cursor < hqPageSize && goods.length < scanLimit) {
      const row = page.rows[cursor++];
      if (!row || (packageQuery !== undefined && !matchesLibraryPackage(row.package, packageQuery))) continue;
      if (terms.length) {
        const text = [row.number, row.name, row.manufacturer, row.package, row.description]
          .join(' ')
          .toUpperCase();
        if (!terms.every((word) => text.includes(word))) continue;
      }
      const key = matchKey(row);
      const entry = cached(cadMatches, key);
      if (message.requireStock || message.requirePrice) {
        // Only a verified storefront binding can supersede an older page,
        // including a positive refresh after the product was out of stock.
        const update = entry && cached(supplyIndex, entry.id);
        const current = update?.sequence > page.sequence &&
          update.sku === row.sku && update.number === row.number ? update : row;
        if (!matchesSupply(current, message)) continue;
      }
      goods.push({ row, key, entry, position: cursor - 1 });
      if (!entry) missing.push(row);
    }
    // A broad keyword often joins many storefront rows with a single CAD read.
    // Resolve the remaining order numbers individually, sharing duplicate reads.
    const broad =
      missing.length > 1 && !scope && packageQuery === undefined &&
      missing.some((item) => item.name.toUpperCase().includes(term));
    const work = AbortSignal.any([signal, control.signal]);
    // A verified prefix can stream and start its native reads while the other
    // workers wait for the same keyword lookup. Cancel that lookup on a short page.
    const useIndex = index && (broad || missing.some((item) => item.name.toUpperCase() === term));
    let batch;
    async function readCandidates() {
      if (useIndex) {
        const result = await index;
        if (result.error) throw result.error;
        return result.entries;
      }
      if (!broad) return [];
      batch ??= cadPage(keyword, work);
      return (await batch).entries;
    }
    const entries = new Map();
    function accept(entry, row) {
      if (!entry || entries.has(entry.id)) return;
      const saved = rememberSupply(entry.id, {
        sequence: page.sequence,
        manufacturer: entry.manufacturer,
        sku: row.sku,
        number: row.number,
        hasPrice: row.hasPrice,
        inStock: row.inStock,
        supplyCheckedAt: page.checkedAt,
      });
      if (!matchesSupply(saved, message)) return;
      const status = cached(symbolStatus, entry.id);
      entries.set(entry.id, {
        ...entry,
        ...(row.package && { package: row.package }),
        ...(message.includeAssetStatus && status),
        hasPrice: saved.hasPrice,
        inStock: saved.inStock,
        supplyCheckedAt: saved.supplyCheckedAt,
      });
      onMatch?.(entries.get(entry.id));
    }

    // Only commit a contiguous prefix. Fast replies behind a stalled lookup
    // stay in the CAD cache, so the next request can resume at that exact row.
    const resolved = new Map();
    let issued = 0;
    let committed = 0;
    let stopAt = Infinity;
    let timer;
    function finishBatch() {
      // Join only existing transfers before releasing the match workers.
      // A scrolling successor can take over at the exact short-page cursor.
      const pending = readAhead?.pendingChecks();
      if (pending && !work.aborted) {
        const unfinished = goods.slice(committed, issued)
          .filter((_, i) => !resolved.has(committed + i))
          .map(({ row }) => row);
        prepareIndexes(unfinished, pending);
      }
      control.abort();
    }
    async function worker() {
      while (issued < goods.length && !work.aborted && performance.now() < stopAt) {
        const i = issued++;
        let match;
        try {
          match = await matchCad(goods[i], readCandidates, kind, work);
        } catch (error) {
          if (control.signal.aborted) return;
          throw error;
        }
        if (work.aborted) return;
        resolved.set(i, match);
        while (resolved.has(committed)) {
          accept(resolved.get(committed), goods[committed].row);
          committed++;
        }
        if (committed && !timer) {
          // Allow a short burst over warm connections after cold setup.
          // Reserve time before the operation deadline to return completed work.
          const now = performance.now();
          stopAt = Math.min(started + 15_000, now + 2_000);
          timer = setTimeout(finishBatch, Math.max(0, stopAt + 1_000 - now));
        }
      }
    }
    try {
      const workers = Array.from({ length: Math.min(4, goods.length) }, worker);
      if (readAhead && readAhead.offset === offset - start + cursor && workers.length) {
        await Promise.race(workers);
        if (issued === goods.length && !work.aborted && performance.now() < stopAt) {
          const pending = readAhead.pendingChecks();
          if (pending) prepareIndexes(page.rows.slice(cursor, cursor + 4), pending, workers);
        }
      }
      await Promise.all(workers);
    } finally {
      clearTimeout(timer);
    }
    signal.throwIfAborted();
    const next = offset - start + (goods[committed]?.position ?? cursor);
    const rank = (entry) =>
      (entry.name.toUpperCase() === term ? 2 : 0) + Number(entry.hasPrice === true);
    return {
      entries: [...entries.values()].sort((a, b) => rank(b) - rank(a)),
      total: page.total,
      nextOffset: next < Math.min(page.total, 1_000_000) ? next : null,
      libraries: ['NextPCB'],
    };
  }

  async function detail({ kind, id }, signal, optional = false) {
    decodeIdentity(id);
    const saved = details[kind].get(id);
    if (saved) return saved;
    const { entry, urls, assetErrors } = await product(id, signal, optional);
    if (kind === 'footprints') {
      if (assetErrors.footprint || !urls.footprint)
        throw new LibraryAssetUnavailable(
          assetErrors.footprint ?? 'This NextPCB component has no native KiCad footprint.',
        );
      const source = await read(urls.footprint, {}, MAX_NATIVE_BYTES, signal).catch((error) => {
        if (error instanceof CatalogHttpError && error.status === 404)
          throw new LibraryAssetUnavailable(error.message);
        throw error;
      });
      let packageDetail;
      try {
        packageDetail = readPackage(entry, source);
        const project = createProject();
        project.pcb = createEmptyPCB();
        project.pcb.footprints = [
          {
            id: crypto.randomUUID(),
            libraryId: id,
            symbolId: null,
            reference: 'U1',
            value: entry.name,
            side: 'front',
            x: 0,
            y: 0,
            rotation: 0,
            ...readLibraryFootprint(packageDetail),
          },
        ];
        validateProject(project);
      } catch (error) {
        throw new LibraryAssetUnavailable(error.message);
      }
      signal.throwIfAborted();
      details.footprints.set(id, packageDetail);
      return packageDetail;
    }
    if (!urls.symbol)
      throw new LibraryAssetUnavailable(
        assetErrors.symbol ?? 'This NextPCB component has no native KiCad symbol.',
      );
    // A bad symbol cannot be rescued by its package. Start both transfers,
    // but wait for the package only after the symbol passes validation.
    const symbolRead = read(urls.symbol, {}, MAX_NATIVE_BYTES, signal);
    const packageRead = urls.footprint && read(urls.footprint, {}, MAX_NATIVE_BYTES, signal)
      .then((source) => ({ source }), (error) => ({ error }));
    const symbols = parseLibrary(await symbolRead);
    if (symbols.length !== 1)
      throw new Error('NextPCB symbol libraries must contain exactly one component.');
    const symbol = resolveSymbol(symbols, val(symbols[0]), 'NextPCB');
    symbol[1] = quote(id);
    for (const unit of children(symbol, 'symbol')) {
      const suffix = val(unit).match(/_\d+_\d+$/)?.[0];
      if (!suffix) throw new Error('NextPCB returned an unsupported symbol unit name.');
      unit[1] = quote(id.slice('NextPCB:'.length) + suffix);
    }
    setProperty(symbol, 'Value', entry.name);
    setProperty(symbol, 'Footprint', entry.footprint ?? '');
    const reference = propertyValue(symbol, 'Reference').replace(/\?+$/, '');
    if (!reference || !/^[A-Za-z#][A-Za-z0-9_]*$/.test(reference))
      throw new Error('NextPCB symbol has an unsupported reference prefix.');
    setProperty(symbol, 'Reference', reference);
    const project = createProject();
    project.schematic.libraries = { [id]: symbol };
    project.schematic.parts = [createLibraryPart(project.schematic, symbol, 0, 0)];
    validateProject(project);
    let packageDetail;
    let warning = assetErrors.footprint ? footprintWarning(assetErrors.footprint) : undefined;
    let footprintUnavailable = !!assetErrors.footprint;
    // Preflight the linked package with the shared converter. A valid schematic
    // symbol retains its exact assignment when bounded PCB geometry is unavailable.
    if (packageRead) {
      const footprintRead = await packageRead;
      signal.throwIfAborted();
      try {
        if ('error' in footprintRead) throw footprintRead.error;
        packageDetail = readPackage(entry, footprintRead.source);
        project.pcb = createEmptyPCB();
        project.pcb.footprints = [
          createPCBFootprint(packageDetail, project.schematic, project.schematic.parts[0].id, {
            x: 0,
            y: 0,
          }),
        ];
        validateProject(project);
      } catch (error) {
        signal.throwIfAborted();
        footprintUnavailable =
          'source' in footprintRead ||
          (error instanceof CatalogHttpError && error.status === 404);
        packageDetail = undefined;
        warning = footprintWarning(error.message);
      }
    }
    signal.throwIfAborted();
    const footprintPreview =
      footprintUnavailable || !urls.footprint
        ? 'unavailable'
        : packageDetail && (packageDetail.models.length ? '2d-and-3d' : '2d');
    const symbolDetail = {
      ...entry,
      symbol,
      units: symbolUnits(symbol),
      ...(warning ? { warning } : {}),
      ...(footprintPreview ? { footprintPreview } : {}),
    };
    if (!warning) {
      details.symbols.set(id, symbolDetail);
      put(symbolStatus, id, { footprintPreview, hasDatasheet: entry.hasDatasheet }, 1024);
    }
    if (packageDetail) details.footprints.set(id, packageDetail);
    return symbolDetail;
  }

  function readSymbol(id, signal, optional = false) {
    // Let slow background records finish within the page budget. Replaying all
    // four at the ten-second cutoff would start a second wave of requests.
    return shareCatalogRead(pendingSymbols, id, signal, (shared) =>
      detail({ kind: 'symbols', id }, shared, optional),
    );
  }

  async function run(signal, operation, provider = 'NextPCB') {
    if (shutdown.signal.aborted) throw new Error('NextPCB library service closed.');
    if (active >= 8) throw new Error('Too many NextPCB requests. Try again shortly.');
    const control = new AbortController();
    const deadline = AbortSignal.timeout(20_000);
    signal = AbortSignal.any([
      shutdown.signal,
      control.signal,
      deadline,
      ...(signal ? [signal] : []),
    ]);
    signal.throwIfAborted();
    active++;
    try {
      const result = await operation(signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (deadline.aborted)
        throw new Error(`${provider} request timed out. Try again.`, { cause: deadline.reason });
      if (signal.aborted) throw new Error(`${provider} request cancelled.`);
      if (error instanceof TypeError)
        throw new Error(`${provider} request failed. Check your internet connection and retry.`, { cause: error });
      throw error;
    } finally {
      control.abort();
      active--;
    }
  }
  async function matchingParts(part, signal) {
    const { entries } = await cadPage(part.mpn, signal);
    return entries.filter(({ name, manufacturer }) => matchesPricePart(part, name, manufacturer));
  }

  function rememberSupply(id, observation) {
    const previous = cached(supplyIndex, id);
    if (previous && previous.sequence >= observation.sequence) return previous;
    put(supplyIndex, id, observation, 2048);
    return observation;
  }

  // The current page and a scrolling predecessor share four native workers.
  // Leave the remaining operation slots for search, preview, quote and tree.
  async function assetStatus(id, signal, optional = false) {
    const saved = cached(symbolStatus, id);
    if (saved) return saved;
    const work = AbortSignal.any([shutdown.signal, signal]);
    work.throwIfAborted();
    if (activeChecks >= 4) {
      if (waitingChecks.size >= 4) throw new Error('Too many NextPCB checks. Try again shortly.');
      const ticket = Promise.withResolvers();
      const cancel = () => {
        if (waitingChecks.delete(ticket)) ticket.reject(work.reason);
      };
      waitingChecks.add(ticket);
      work.addEventListener('abort', cancel, { once: true });
      try {
        await ticket.promise;
      } finally {
        work.removeEventListener('abort', cancel);
      }
    } else activeChecks++;
    try {
      work.throwIfAborted();
      const checked = cached(symbolStatus, id);
      if (checked) return checked;
      const { footprintPreview, hasDatasheet } = await run(work, (signal) =>
        readSymbol(id, signal, optional),
      );
      return { footprintPreview, hasDatasheet };
    } finally {
      const next = waitingChecks.values().next().value;
      if (next) {
        waitingChecks.delete(next);
        next.resolve();
      } else activeChecks--;
    }
  }

  // A free worker may start one lookup on the validated HQ page. At the
  // cutoff there are no free workers, so only join existing index reads.
  function prepareIndexes(rows, signal, workers) {
    // The current search is still active. Leave two slots for explicit work.
    if (preparingPage || active > 5 || performance.now() < prepareAfter) return;
    const names = new Set();
    for (const row of rows)
      if (row && (workers || pendingIndexes.has(row.name)) &&
          !liveRecord(cadMatches, matchKey(row)) && !liveRecord(pages, row.name))
        names.add(row.name);
    if (!names.size) return;
    preparingPage = true;
    const budget = AbortSignal.any([signal, AbortSignal.timeout(2_000)]);
    void run(budget, (work) => {
      if (!workers) return Promise.all([...names].map((name) => cadPage(name, work)));
      const queue = names.values();
      return Promise.all(workers.map(async (idle) => {
        await idle;
        work.throwIfAborted();
        const next = queue.next();
        if (!next.done) await cadPage(next.value, work);
      }));
    })
      .catch((error) => {
        // A speculative failure cannot invalidate the page or its cursor.
        if (!signal.aborted)
          prepareAfter = performance.now() + Math.max(60_000, error?.retryAfterMs || 0);
      })
      .finally(() => { preparingPage = false; });
  }

  return {
    assetStatus,
    async price(id, signal) {
      return run(signal, async (signal) => {
        const sequence = ++supplySequence;
        const saved = cached(supplyIndex, id);
        const part = saved
          ? { ...decodeIdentity(id), manufacturer: saved.manufacturer }
          : await pricingPart(id, signal);
        const quote = await hqQuote(read, part, saved?.number ? saved : undefined, signal);
        signal.throwIfAborted();
        rememberSupply(id, {
          ...saved,
          sequence,
          manufacturer: part.manufacturer,
          hasPrice: quote.offers.length > 0,
          inStock: quote.inStock,
          supplyCheckedAt: quote.checkedAt,
        });
        return quote;
      });
    },
    pricingPart: (id, signal) => run(signal, (signal) => pricingPart(id, signal)),
    datasheetReference(id, signal) {
      return run(signal, async (signal) => {
        // Consume the validated link once. A failed download or parse must
        // let the next request get a new link without discarding the drawing.
        const record = liveRecord(metadata, id);
        const url = record && pdfReferences.get(record);
        if (!url) return (await componentRecord(id, signal)).datasheet;
        pdfReferences.delete(record);
        return url;
      });
    },
    searchDatasheet(part, signal) {
      return run(signal, async (signal) => {
        const matches = await matchingParts(part, signal);
        if (matches.length !== 1) return undefined;
        const result = await componentRecord(matches[0].id, signal);
        if (matchesPricePart(part, result.mpn, result.mfg)) return result.datasheet;
      });
    },
    async request(message, { onMatch, readAhead, checking = false } = {}) {
      if (
        !['symbols', 'footprints'].includes(message.kind) ||
        !['search', 'detail', 'categories'].includes(message.action)
      )
        throw new Error('Unsupported NextPCB library operation.');
      if (message.action === 'search') return search(message, { onMatch, readAhead });
      if (message.action === 'categories')
        return run(message.signal, async (signal) => ({
          categories: (await categories(signal)).categories,
        }), 'HQ Online');
      return run(message.signal, async (signal) => {
        const drawing = message.kind === 'symbols'
          ? await readSymbol(message.id, signal)
          : await detail(message, signal);
        signal.throwIfAborted();
        if (!checking) {
          details.symbols.retain(message.id);
          details.footprints.retain(message.id);
        }
        return structuredClone(drawing);
      });
    },
    modelPreviewKey(id, index, model) {
      const record = liveRecord(metadata, id);
      if (index !== 0 || record?.value.modelAssets.length !== 1) return;
      const models = details.footprints.get(id)?.models;
      if (models?.length === 1) return modelKey(models[0], model, record);
    },
    async modelBytes(id, index, signal, onProgress) {
      decodeIdentity(id);
      if (!Number.isInteger(index) || index < 0 || index > 31)
        throw new Error('Invalid NextPCB model index.');
      return run(signal, async (signal) => {
        const { modelAssets } = await product(id, signal);
        if (!modelAssets.length) return undefined;
        if (modelAssets.length !== 1)
          throw new LibraryAssetUnavailable('NextPCB returned ambiguous 3D assets.');
        const url = assetUrl(modelAssets[0].fileUrl, '(?:step|stp)');
        const footprint = await detail({ kind: 'footprints', id }, signal);
        if (footprint.models.length !== 1 || index !== 0)
          throw new LibraryAssetUnavailable(
            'NextPCB STEP adoption requires exactly one native footprint model reference.',
          );
        const bytes = await readCatalogBytes(
          'NextPCB', fetcher, url, {}, MAX_MODEL_BYTES, signal, { onProgress, retryStall: 'step' },
        );
        if (!bytes.subarray(0, 100).toString('ascii').includes('ISO-10303-21'))
          throw new LibraryAssetUnavailable('NextPCB returned an invalid STEP model.');
        return bytes;
      });
    },
    close() {
      shutdown.abort();
      pages.clear();
      shopPages.clear();
      cadMatches.clear();
      metadata.clear();
      details.symbols.clear();
      details.footprints.clear();
      symbolStatus.clear();
      categoryCache.clear();
      supplyIndex.clear();
    },
  };
}
