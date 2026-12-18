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
} from './library-format.mjs';
import { createEmptyPCB, createPCBFootprint, readLibraryFootprint } from './pcb-layout-format.mjs';
import { officialModelRelativePath } from './library-model-reference.mjs';
import { CatalogHttpError, readCatalogBytes, shareCatalogRead } from './online-library-fetch.mjs';
import { LibraryAssetUnavailable } from './library-asset-error.mjs';
import { hqCategories, hqPage, hqPageSize, hqQuote, matchesHqProduct } from './hq-catalog.mjs';
import { matchesPricePart } from './library-prices.mjs';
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
  cache.delete(key);
  cache.set(key, { time: Date.now(), value: structuredClone(value) });
  while (cache.size > limit) cache.delete(cache.keys().next().value);
}

function cached(cache, key) {
  const entry = cache.get(key);
  if (!entry) return;
  if (Date.now() - entry.time > CACHE_LIFETIME) {
    cache.delete(key);
    return;
  }
  return structuredClone(entry.value);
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
export function createNextPcbLibrary({ fetcher = fetch } = {}) {
  const shutdown = new AbortController();
  const pages = new Map();
  const shopPages = new Map();
  const cadMatches = new Map();
  const waitingChecks = new Set();
  let activeChecks = 0;
  const metadata = new Map();
  // Keep one full 16-row checked page warm. A package must not evict its own symbol.
  const details = { symbols: new Map(), footprints: new Map() };
  const pendingReads = new Map();
  const pendingSymbols = new Map();
  const symbolStatus = new Map();
  const categoryCache = new Map();
  const supplyIndex = new Map();
  let supplySequence = 0;
  let active = 0;

  async function read(url, options, maximum, signal) {
    const key = options.body ? url + '\n' + options.body : url;
    return shareCatalogRead(pendingReads, key, signal, async (shared) =>
      new TextDecoder('utf-8', { fatal: true }).decode(
        await readCatalogBytes(
          url.startsWith('https://www.hqonline.com/') ? 'HQ Online' : 'NextPCB',
          fetcher,
          url,
          options,
          maximum,
          shared,
        ),
      ),
    );
  }

  async function api(path, body, signal) {
    const source = await read(
      ORIGIN + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      },
      MAX_JSON_BYTES,
      signal,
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

  async function componentRecord(id, signal) {
    const key = decodeIdentity(id);
    const { result } = await api('/api/chiplet/kicad/productDetail', key, signal);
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

  async function product(id, signal) {
    const saved = cached(metadata, id);
    if (saved) return saved;
    const result = await componentRecord(id, signal);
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
    const entry = {
      id,
      name: text(result.mpn, 200),
      hasDatasheet: Boolean(catalogPdfUrl({ value: result.datasheet }, 'huaqiu')),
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
    if (!Object.keys(assetErrors).length) put(metadata, id, value, 32);
    return structuredClone(value);
  }

  async function categories(signal) {
    const saved = cached(categoryCache, 'tree');
    if (saved) return saved;
    const value = await hqCategories(read, signal);
    signal.throwIfAborted();
    put(categoryCache, 'tree', value, 2);
    return structuredClone(value);
  }

  async function cadCategories(signal) {
    const saved = cached(categoryCache, 'cad');
    if (saved) return saved;
    const { result } = await api('/api/chiplet/products/cateTree', {}, signal);
    if (!Array.isArray(result) || result.length > 2000)
      throw new Error('NextPCB returned an invalid category catalog.');
    const records = new Map();
    for (const row of result) {
      if (
        !row ||
        !Number.isSafeInteger(row.cateId) ||
        row.cateId <= 0 ||
        row.cateId > 9999999999 ||
        !Number.isSafeInteger(row.parentId) ||
        row.parentId < 0 ||
        row.parentId > 9999999999 ||
        !Number.isInteger(row.level) ||
        row.level < 1 ||
        row.level > 8 ||
        records.has(row.cateId)
      )
        throw new Error('NextPCB returned invalid or duplicate category identities.');
      const name = text(row.cateDisplayName, 200).trim();
      if (!name) throw new Error('NextPCB returned an unnamed category.');
      records.set(row.cateId, {
        parent: row.parentId,
        level: row.level,
        node: { id: String(row.cateId), name, children: [] },
      });
    }
    const roots = [];
    for (const [id, record] of records) {
      const seen = new Set([id]);
      let ancestor = record;
      while (ancestor.parent !== 0 && records.has(ancestor.parent)) {
        if (seen.has(ancestor.parent)) throw new Error('NextPCB returned cyclic categories.');
        seen.add(ancestor.parent);
        if (seen.size > 8) throw new Error('NextPCB category nesting exceeds its supported limit.');
        const parent = records.get(ancestor.parent);
        if (parent.level !== ancestor.level - 1)
          throw new Error('NextPCB returned inconsistent category levels.');
        ancestor = parent;
      }
      if (ancestor.parent === 0 && ancestor.level !== 1)
        throw new Error('NextPCB returned an invalid category root.');
      if (record.parent === 0) roots.push(record.node);
      else records.get(record.parent)?.node.children.push(record.node);
    }
    const ids = [];
    function order(nodes) {
      nodes.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
      for (const node of nodes) {
        ids.push(node.id);
        order(node.children);
      }
    }
    // Match the provider's tree: records whose parent is absent are not roots.
    // Never invent missing categories or promote disconnected branches.
    order(roots);
    const value = { categories: roots, ids };
    signal.throwIfAborted();
    put(categoryCache, 'cad', value, 2);
    return structuredClone(value);
  }

  async function cadPage(keyword, signal, pageNum = 1, catalogCategory = '') {
    const key = JSON.stringify([keyword, pageNum, catalogCategory]);
    let page = cached(pages, key);
    if (!page) {
      const result = await api(
        '/api/chiplet/products/kicad/queryPage',
        {
          pageNum,
          pageSize: PAGE_SIZE,
          haveEdaModel: 1,
          have3dModel: 0,
          haveSimModel: 0,
          haveSupplierModel: 0,
          ...(keyword ? { desc: keyword } : {}),
          ...(catalogCategory ? { cateId: Number(catalogCategory) } : {}),
        },
        signal,
      );
      if (
        !Array.isArray(result.result) ||
        result.result.length > PAGE_SIZE ||
        !Number.isSafeInteger(result.total) ||
        result.total < 0
      )
        throw new Error('NextPCB returned an invalid search page.');
      page = {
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
            ...(row.category ? { category: text(row.category, 200) } : {}),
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
      put(pages, key, page, 128);
    }
    return page;
  }

  // A storefront brand ID is not a NextPCB manufacturer ID. Only a unique
  // full order number and maker match can authorize a native CAD lookup.
  function matchKey(goods) {
    return JSON.stringify([goods.sku, goods.number, goods.name, goods.manufacturer, goods.package]);
  }

  async function matchCad(goods, candidates, kind, signal) {
    const key = matchKey(goods);
    let entry = cached(cadMatches, key);
    if (!entry) {
      const find = (rows) => rows.filter((item) => matchesHqProduct(item, goods));
      let matches = find(candidates);
      if (!matches.length) matches = find((await cadPage(goods.name, signal)).entries);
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

  async function storefront(key, keyword, scope, current, signal) {
    const saved = cached(shopPages, key);
    if (saved) return saved;
    const sequence = ++supplySequence;
    const data = await hqPage(read, keyword, scope, current, signal);
    signal.throwIfAborted();
    const page = { ...data, sequence, checkedAt: Date.now() };
    put(shopPages, key, page, 16);
    return page;
  }

  async function search(message, onMatch) {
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
        storefront(key, keyword, scope, current, signal),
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
        resolveProducts(message, page, keyword, packageQuery, scope, signal, onMatch, index),
      );
    } finally {
      control.abort();
    }
  }

  async function resolveProducts(message, page, keyword, packageQuery, scope, signal, onMatch, index) {
    const started = performance.now();
    const { kind, offset = 0, scanLimit = hqPageSize } = message;
    // HQ ignores catId in text search. When scoped, retain its category
    // cursor and match the submitted terms against actual product fields.
    const terms = scope && packageQuery === undefined ? keyword.toUpperCase().split(/\s+/) : [];
    const start = offset % hqPageSize;
    const goods = [];
    const positions = [];
    let cursor = start;
    while (cursor < hqPageSize && goods.length < scanLimit) {
      const row = page.rows[cursor++];
      if (!row || !matchesSupply(row, message)) continue;
      if (packageQuery !== undefined && !matchesLibraryPackage(row.package, packageQuery)) continue;
      const text = [row.number, row.name, row.manufacturer, row.package, row.description]
        .join(' ')
        .toUpperCase();
      if (terms.every((term) => text.includes(term))) {
        positions.push(cursor - 1);
        goods.push(row);
      }
    }
    // A broad keyword often joins many storefront rows with a single CAD read.
    // Resolve the remaining order numbers individually, sharing duplicate reads.
    const missing = goods.filter((item) => !cached(cadMatches, matchKey(item)));
    const broad =
      missing.length > 1 && !scope && packageQuery === undefined &&
      missing.some((item) => item.name.toUpperCase().includes(keyword.toUpperCase()));
    let candidates = [];
    if (index && (broad || missing.some((item) => item.name.toUpperCase() === keyword.toUpperCase()))) {
      const result = await index;
      signal.throwIfAborted();
      if (result.error) throw result.error;
      candidates = result.entries;
    } else if (broad) candidates = (await cadPage(keyword, signal)).entries;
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
    const control = new AbortController();
    const work = AbortSignal.any([signal, control.signal]);
    const resolved = new Map();
    let issued = 0;
    let committed = 0;
    let stopAt = Infinity;
    let timer;
    async function worker() {
      while (issued < goods.length && !work.aborted && performance.now() < stopAt) {
        const i = issued++;
        let match;
        try {
          match = await matchCad(goods[i], candidates, kind, work);
        } catch (error) {
          if (control.signal.aborted) return;
          throw error;
        }
        if (work.aborted) return;
        resolved.set(i, match);
        while (resolved.has(committed)) {
          accept(resolved.get(committed), goods[committed]);
          committed++;
        }
        if (committed && !timer) {
          // Allow a short burst over warm connections after cold setup.
          // Reserve time before the operation deadline to return completed work.
          const now = performance.now();
          stopAt = Math.min(started + 15_000, now + 2_000);
          timer = setTimeout(() => control.abort(), Math.max(0, stopAt + 1_000 - now));
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(4, goods.length) }, worker));
    } finally {
      clearTimeout(timer);
      control.abort();
    }
    signal.throwIfAborted();
    const next = offset - start + (positions[committed] ?? cursor);
    const rank = (entry) =>
      (entry.name.toUpperCase() === keyword.toUpperCase() ? 2 : 0) +
      Number(entry.hasPrice === true);
    return {
      entries: [...entries.values()].sort((a, b) => rank(b) - rank(a)),
      total: page.total,
      nextOffset: next < Math.min(page.total, 1_000_000) ? next : null,
      libraries: ['NextPCB'],
    };
  }

  async function detail({ kind, id }, signal) {
    decodeIdentity(id);
    const saved = cached(details[kind], id);
    if (saved) return saved;
    const { entry, urls, assetErrors } = await product(id, signal);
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
      put(details.footprints, id, packageDetail, 16);
      return packageDetail;
    }
    if (!urls.symbol)
      throw new LibraryAssetUnavailable(
        assetErrors.symbol ?? 'This NextPCB component has no native KiCad symbol.',
      );
    const [symbolRead, footprintRead] = await Promise.allSettled([
      read(urls.symbol, {}, MAX_NATIVE_BYTES, signal),
      urls.footprint
        ? read(urls.footprint, {}, MAX_NATIVE_BYTES, signal)
        : Promise.resolve(undefined),
    ]);
    if (symbolRead.status === 'rejected') throw symbolRead.reason;
    const symbols = parseLibrary(symbolRead.value);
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
    if (urls.footprint) {
      try {
        if (footprintRead.status === 'rejected') throw footprintRead.reason;
        packageDetail = readPackage(entry, footprintRead.value);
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
          footprintRead.status === 'fulfilled' ||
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
      put(details.symbols, id, symbolDetail, 16);
      put(symbolStatus, id, { footprintPreview, hasDatasheet: entry.hasDatasheet }, 1024);
    }
    if (packageDetail) put(details.footprints, id, packageDetail, 16);
    return symbolDetail;
  }

  function readSymbol(id, signal) {
    return shareCatalogRead(pendingSymbols, id, signal, (shared) =>
      detail({ kind: 'symbols', id }, shared),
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
  async function assetStatus(id, signal) {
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
      const { footprintPreview, hasDatasheet } = await run(work, (signal) => readSymbol(id, signal));
      return { footprintPreview, hasDatasheet };
    } finally {
      const next = waitingChecks.values().next().value;
      if (next) {
        waitingChecks.delete(next);
        next.resolve();
      } else activeChecks--;
    }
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
    async componentInfo(id, signal) {
      return run(signal, async (signal) => {
        const source = await componentRecord(id, signal);
        return {
          id,
          ...decodeIdentity(id),
          manufacturer: text(source.mfg ?? '', 200),
          description: description(source.description ?? ''),
          package: text(source.mfPackageCode ?? '', 200),
        };
      });
    },
    // Trusted Node hosts can enumerate the CAD index before selecting a supplier.
    // The desktop chooser has separate HQ category IDs and a storefront cursor.
    cadCategories: (signal) => run(signal, async (work) => ({
      categories: (await cadCategories(work)).categories,
    })),
    cadSearch({ query = '', category = '', offset = 0, signal }) {
      if (
        typeof query !== 'string' ||
        query.length > 200 ||
        /[\u0000-\u001f]/.test(query) ||
        typeof category !== 'string' ||
        (category && !/^[1-9]\d{0,9}$/.test(category)) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset >= 1_000_000
      )
        throw new Error('Invalid NextPCB search.');
      return run(signal, async (work) => {
        if (category && !(await cadCategories(work)).ids.includes(category))
          throw new Error('Choose an available NextPCB category.');
        const page = await cadPage(query.trim(), work, Math.floor(offset / PAGE_SIZE) + 1, category);
        const next = offset - (offset % PAGE_SIZE) + PAGE_SIZE;
        return {
          entries: page.entries.slice(offset % PAGE_SIZE),
          total: page.total,
          nextOffset: next < Math.min(page.total, 1_000_000) ? next : null,
        };
      });
    },
    pricingPart: (id, signal) => run(signal, (signal) => pricingPart(id, signal)),
    datasheetReference: (id, signal) =>
      run(signal, async (signal) => (await componentRecord(id, signal)).datasheet),
    searchDatasheet(part, signal) {
      return run(signal, async (signal) => {
        const matches = await matchingParts(part, signal);
        if (matches.length !== 1) return undefined;
        const result = await componentRecord(matches[0].id, signal);
        if (matchesPricePart(part, result.mpn, result.mfg)) return result.datasheet;
      });
    },
    async request(message, onMatch = undefined) {
      if (
        !['symbols', 'footprints'].includes(message.kind) ||
        !['search', 'detail', 'categories'].includes(message.action)
      )
        throw new Error('Unsupported NextPCB library operation.');
      if (message.action === 'search') return search(message, onMatch);
      if (message.action === 'categories')
        return run(message.signal, async (signal) => ({
          categories: (await categories(signal)).categories,
        }), 'HQ Online');
      return run(message.signal, async (signal) =>
        message.kind === 'symbols'
          ? structuredClone(await readSymbol(message.id, signal))
          : detail(message, signal),
      );
    },
    async modelBytes(id, index, signal) {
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
        const bytes = await readCatalogBytes('NextPCB', fetcher, url, {}, MAX_MODEL_BYTES, signal);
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
