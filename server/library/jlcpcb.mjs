import { setTimeout as delay } from 'node:timers/promises';
import { convertJlcpcbComponent } from './jlcpcb-cad.mjs';
import {
  libraryPackageQuery,
  matchesLibraryPackage,
  matchesSupply,
} from '../generated/library-format.mjs';
import { CatalogHttpError, readCatalogBytes, shareCatalogRead } from './online-fetch.mjs';
import { LibraryAssetUnavailable } from './asset-error.mjs';
import { createDrawingCache, createModelKey } from './drawing-cache.mjs';
import { matchesPricePart } from './prices.mjs';
import { catalogPdfUrl } from './catalog-pdf-url.mjs';

const catalogUrl =
  'https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2';
const cadOrigin = 'https://easyeda.com';
const cadProvider = 'EasyEDA CAD';
const stepProvider = 'EasyEDA STEP';
const pageSize = 100;
const partCode = /^C[1-9]\d{0,11}$/;
const categoryId = /^[1-9]\d{0,9}$/;
const catalogLifetime = 5 * 60_000;
const cadReadIntervalMs = 1_000;
const optionalCadLimit = 4;
const optionalCadWindowMs = 60_000;
const selectedStepWindowMs = 300;
const recoveryIntervalMs = 2_000;
const recoveryDurationMs = 60_000;
const defaultCooldownMs = 60_000;
const maximumCadCooldownMs = 5 * 60_000;

export class EasyEdaCheckPause extends Error {}

function cadRetryError(status, remaining, paused = false) {
  const seconds = Math.ceil(remaining / 1000);
  const message = paused
    ? 'requests are paused'
    : status === 403 ? 'denied the request' : 'is rate-limiting requests';
  return new EasyEdaCheckPause(
    `${cadProvider} ${message} (HTTP ${status}). Retry in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`,
  );
}

async function waitForRead(read, signal) {
  signal.throwIfAborted();
  const { promise, resolve } = Promise.withResolvers();
  signal.addEventListener('abort', resolve, { once: true });
  try {
    await Promise.race([read, promise]);
  } finally {
    signal.removeEventListener('abort', resolve);
  }
}

export function isOmittableJlcpcbStep(error) {
  return (
    error instanceof CatalogHttpError &&
    error.provider === stepProvider &&
    (error.status === 403 || error.status === 404)
  );
}

function remember(cache, key, value, limit) {
  cache.delete(key);
  cache.set(key, { value, expires: Date.now() + catalogLifetime });
  if (cache.size > limit) cache.delete(cache.keys().next().value);
}

function recall(cache, key) {
  const saved = cache.get(key);
  if (saved?.expires > Date.now()) return saved.value;
  cache.delete(key);
}

function catalogText(value, maximum) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f]/.test(value))
    throw new Error('JLCPCB returned invalid catalog metadata.');
  return value;
}

function entryFor(row) {
  if (typeof row?.componentCode !== 'string' || !partCode.test(row.componentCode))
    throw new Error('JLCPCB returned an invalid component identity.');
  const name = catalogText(row.componentModelEn, 200);
  if (!name.trim()) throw new Error('JLCPCB returned an unnamed component.');
  return {
    id: `JLCPCB:${row.componentCode}`,
    name,
    library: 'JLCPCB',
    description: catalogText(row.describe ?? '', 4096),
    keywords: [row.componentCode, catalogText(row.componentTypeEn ?? '', 200)].join(' '),
    ...(row.componentBrandEn != null
      ? { manufacturer: catalogText(row.componentBrandEn, 200) }
      : {}),
    ...(row.componentSpecificationEn != null
      ? { package: catalogText(row.componentSpecificationEn, 200) }
      : {}),
  };
}

function catalogStock(row) {
  return Number.isSafeInteger(row.stockCount) && row.stockCount >= 0 ? row.stockCount : undefined;
}

function verifyCatalogIdentity(entry, other) {
  if (entry.name !== other.name || entry.manufacturer !== other.manufacturer)
    throw new Error('The JLCPCB component identity changed. Search again.');
}

// A selection's fresh quote can already contain the exact OSS document.
// Only reuse a dated link with a full minute left for the 45-second preview.
// Keep the signed query byte-for-byte and leave all other formats to a fresh read.
function quotePdf(row, checkedAt) {
  const code = row.componentCode;
  const value = catalogPdfUrl({ value: row.dataManualFileAccessIdUrl, code }, 'jlcpcb');
  if (!value) return;
  const params = new URL(value).searchParams;
  const dates = params.getAll('x-oss-date');
  const durations = params.getAll('x-oss-expires');
  if (dates.length !== 1 || durations.length !== 1 || !/^[1-9]\d{0,5}$/.test(durations[0])) return;
  const time = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(dates[0]);
  if (!time) return;
  const iso = `${time[1]}-${time[2]}-${time[3]}T${time[4]}:${time[5]}:${time[6]}.000Z`;
  const start = Date.parse(iso);
  if (!Number.isFinite(start) || start > checkedAt || new Date(start).toISOString() !== iso) return;
  const expires = Math.min(checkedAt + 30_000, start + Number(durations[0]) * 1000 - 60_000);
  if (checkedAt < expires) return { value, checkedAt, expires };
}

// International assembly prices only. Reel purchase and internal cost fields
// have different terms and cannot establish a unit price for assembly.
function assemblyOffer(row) {
  const prices = row.componentPrices;
  if (
    row.shopShowPriceFlag === false ||
    row.shopShowForeignPriceFlag === false ||
    row.shopRealPriceFlag === false ||
    !Array.isArray(prices) ||
    !prices.length ||
    prices.length > 32
  )
    return null;
  const tiers = [];
  for (const tier of prices) {
    const quantity = tier?.startNumber;
    const unitPrice = tier?.productPrice;
    if (
      !Number.isSafeInteger(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(unitPrice) ||
      unitPrice <= 0 ||
      unitPrice > 1_000_000_000
    )
      return null;
    tiers.push({ quantity, unitPrice });
  }
  tiers.sort((a, b) => a.quantity - b.quantity);
  if (tiers.some(({ quantity }, i) => i > 0 && tiers[i - 1].quantity === quantity)) return null;
  const stock = catalogStock(row);
  return {
    sku: row.componentCode,
    manufacturer: catalogText(row.componentBrandEn ?? '', 200).trim() || null,
    ...(stock !== undefined && { stock }),
    tiers,
  };
}

function categoryTree(rows) {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 2000)
    throw new Error('JLCPCB returned an invalid category catalog.');
  const filters = new Map();
  let seen = 0;

  function entry(row, parent) {
    if (
      ++seen > 2000 ||
      !Number.isSafeInteger(row?.componentSortKeyId) ||
      !categoryId.test(String(row.componentSortKeyId)) ||
      row.grade !== (parent ? 2 : 1) ||
      row.parentId !== (parent ? Number(parent.id) : 0) ||
      (row.childSortList !== null && !Array.isArray(row.childSortList)) ||
      (parent && row.childSortList?.length)
    )
      throw new Error('JLCPCB returned an invalid category hierarchy.');
    const id = String(row.componentSortKeyId);
    const name = catalogText(row.sortName, 200);
    if (!name.trim()) throw new Error('JLCPCB returned an unnamed category.');
    const filter = parent
      ? { firstSortName: parent.name, secondSortName: name }
      : { firstSortName: name };
    const previous = filters.get(id);
    if (previous) {
      // The provider catalog can repeat a leaf in the same parent.
      if (parent && previous.parentId === parent.id && previous.filter.secondSortName === name)
        return null;
      throw new Error('JLCPCB returned a conflicting category identity.');
    }
    filters.set(id, { parentId: parent?.id, filter });
    const node = { id, name, children: [] };
    for (const child of row.childSortList ?? []) {
      const category = entry(child, node);
      if (category) node.children.push(category);
    }
    return node;
  }

  return { categories: rows.map((row) => entry(row)), filters };
}

export function createJlcpcbLibrary({ fetcher = fetch, allowModelDownloads = true, prepareSearch } = {}) {
  const shutdown = new AbortController();
  const pages = new Map();
  const pendingCatalog = new Map();
  const supplyUpdates = new Map();
  let supplySequence = 0;
  let latestQuote;
  const footprintEvidence = new Map();
  const stepAvailability = new Map();
  const stepDenials = new Map();
  const pendingSteps = new Map();
  const stepDownloads = new Set();
  let selectedStep;
  const modelKey = createModelKey();
  const pendingDrawings = new Map();
  const foregroundCad = new Map();
  const recentCadStarts = [];
  const details = createDrawingCache(catalogLifetime);
  let categories;
  let lastCadStart = -Infinity;
  let recoveryUntil = 0;
  let pendingCadRead;
  let pendingStatusCad;
  let cadCooldown;
  let stepCooldown;
  let cadBackoff = defaultCooldownMs;
  let active = 0;

  function optionalBudgetUsed(now) {
    return recentCadStarts.length === optionalCadLimit &&
      now - recentCadStarts[0] < optionalCadWindowMs;
  }

  function fetchCad(url, options) {
    lastCadStart = performance.now();
    if (recentCadStarts.length === optionalCadLimit) recentCadStarts.shift();
    recentCadStarts.push(lastCadStart);
    return fetcher(url, options);
  }

  async function readJson(provider, url, options, signal) {
    const bytes = await readCatalogBytes(
      provider,
      provider === cadProvider ? fetchCad : fetcher,
      url,
      options,
      2_000_000,
      signal,
      provider === cadProvider ? { spacing: cadReadIntervalMs } : { retryStall: 'headers' },
    );
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      throw new Error(`${provider} returned invalid JSON.`);
    }
  }

  function catalogRequest(body, signal) {
    const payload = JSON.stringify(body);
    return shareCatalogRead(pendingCatalog, payload, signal, (shared) =>
      readJson(
        'JLCPCB',
        catalogUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: payload,
        },
        shared,
      ),
    );
  }

  async function loadCategories(signal) {
    if (categories?.expires > Date.now()) return categories;
    const response = await catalogRequest({ searchType: 1, pageSize: 0 }, signal);
    if (response?.code !== 200) throw new Error('JLCPCB rejected the category request.');
    const catalog = categoryTree(response.data?.sortAndCountVoList);
    signal.throwIfAborted();
    categories = { ...catalog, expires: Date.now() + catalogLifetime };
    return categories;
  }

  async function readPage(keyword, currentPage, filter, signal) {
    const response = await catalogRequest({ keyword, currentPage, pageSize, ...filter }, signal);
    const data = response?.data?.componentPageInfo;
    const emptyPage =
      data?.list === null && data.pageSize === 0 && (currentPage - 1) * pageSize >= data.total;
    if (
      response?.code !== 200 ||
      !Number.isSafeInteger(data?.total) ||
      data.total < 0 ||
      data.pageNum !== currentPage ||
      (!emptyPage &&
        (!Array.isArray(data.list) ||
          data.list.length > pageSize ||
          data.total < (currentPage - 1) * pageSize + data.list.length ||
          data.pageSize !== pageSize))
    )
      throw new Error('JLCPCB returned an invalid search page.');
    return { rows: emptyPage ? [] : data.list, total: data.total };
  }

  async function loadPage(keyword, currentPage, filter, signal, checked = false) {
    signal.throwIfAborted();
    if (checked) prepareSearch?.();
    const key = JSON.stringify([keyword, currentPage, filter]);
    const saved = recall(pages, key);
    if (saved) return saved;
    const sequence = ++supplySequence;
    const { rows, total } = await readPage(keyword, currentPage, filter, signal);
    const entries = rows.map(entryFor);
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length)
      throw new Error('JLCPCB returned duplicate component identities.');
    const checkedAt = Date.now();
    const availability = rows.map((row, i) => {
      const hasDatasheet = Boolean(
        catalogPdfUrl({ value: row.dataManualFileAccessIdUrl, code: row.componentCode }, 'jlcpcb'),
      );
      // The exact quote can finish while this older search is still on the
      // wire. Order by request, even when both responses land in the same ms.
      const update = recall(supplyUpdates, entries[i].id);
      if (update?.sequence > sequence) {
        verifyCatalogIdentity(entries[i], update);
        return { hasDatasheet, ...update.availability };
      }
      return {
        hasDatasheet,
        inStock: catalogStock(row) === undefined ? null : row.stockCount > 0,
        hasPrice: !!assemblyOffer(row),
        supplyCheckedAt: checkedAt,
      };
    });
    // Rank the whole downloaded page once, before a drawing window can
    // split off an exact hit. Keep the provider's metadata paired by index.
    const order = entries.map((_, index) => index);
    if (keyword) {
      const term = keyword.toUpperCase();
      const rank = entries.map((entry) =>
        entry.id === 'JLCPCB:' + term ? 2 : Number(entry.name.trim().toUpperCase() === term),
      );
      order.sort((a, b) => rank[b] - rank[a]);
    }
    const page = { entries, total, availability, order, sequence };
    signal.throwIfAborted();
    if (latestQuote && sequence > latestQuote.sequence &&
        entries.some((entry) => entry.id === latestQuote.id))
      latestQuote = undefined;
    remember(pages, key, page, 16);
    return page;
  }

  async function search(
    {
      kind,
      query = '',
      category = '',
      offset = 0,
      scanLimit = pageSize,
      drawingSlots = Infinity,
      includeAssetStatus = false,
      terminalCount,
      requirePrice,
      requireStock,
      requireDatasheet,
    },
    signal,
  ) {
    if (
      typeof query !== 'string' ||
      query.length > 200 ||
      /[\u0000-\u001f]/.test(query) ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 999999 ||
      typeof category !== 'string' ||
      (category && !categoryId.test(category))
    )
      throw new Error('Invalid JLCPCB search.');
    const packageQuery = libraryPackageQuery(query);
    if (packageQuery === '')
      return { entries: [], total: 0, nextOffset: null, libraries: ['JLCPCB'] };
    const keyword = packageQuery ?? query.trim();
    const match = category ? (await loadCategories(signal)).filters.get(category) : undefined;
    if (category && !match) throw new Error('Choose an available JLCPCB category.');
    const currentPage = Math.floor(offset / pageSize) + 1;
    const { entries, total, availability, order } = await loadPage(
      keyword,
      currentPage,
      match?.filter,
      signal,
      includeAssetStatus,
    );
    const start = offset % pageSize;
    // Scan the already downloaded metadata before spending any EasyEDA slots.
    // The cursor still counts every raw row, including excluded products.
    const requirements = { requirePrice, requireStock };
    const narrow = packageQuery !== undefined || requirePrice || requireStock || requireDatasheet;
    const end = narrow ? pageSize : Math.min(pageSize, start + scanLimit);
    const matches = [];
    let cursor = start;
    while (cursor < end && matches.length < scanLimit) {
      const index = packageQuery === undefined ? order[cursor] : cursor;
      cursor++;
      const entry = entries[index];
      if (!entry) continue;
      const facts = availability[index];
      if (!matchesSupply(facts, requirements) || (requireDatasheet && !facts.hasDatasheet)) continue;
      const evidence = recall(footprintEvidence, entry.id);
      if (
        (includeAssetStatus ||
          evidence !== null ||
          (kind === 'symbols' && terminalCount !== undefined)) &&
        (packageQuery === undefined || matchesLibraryPackage(entry.package, packageQuery))
      ) {
        const footprintPreview = includeAssetStatus ? knownAssetStatus(evidence) : undefined;
        if (!footprintPreview) {
          if (!drawingSlots) {
            cursor--;
            break;
          }
          drawingSlots--;
        }
        matches.push(
          includeAssetStatus
            ? {
                ...entry,
                ...facts,
                ...(footprintPreview && { footprintPreview }),
              }
            : entry,
        );
      }
    }
    const next = offset - start + cursor;
    return {
      entries: matches,
      total,
      nextOffset: next < Math.min(total, 1_000_000) ? next : null,
      libraries: ['JLCPCB'],
    };
  }

  async function readCad(code, signal) {
    let response;
    try {
      response = await readJson(
        cadProvider,
        `${cadOrigin}/api/products/${code}/components`,
        { headers: { Accept: 'application/json' } },
        signal,
      );
    } catch (error) {
      if (error instanceof CatalogHttpError && error.status === 404) return;
      throw error;
    }
    if (response?.success === false && response.code === 404) return;
    if (response?.success !== true || response?.code !== 0)
      throw new Error('EasyEDA could not verify CAD availability. Retry shortly.');
    if (response.result?.lcsc?.number !== code || response.result?.docType !== 2)
      throw new Error('EasyEDA returned a different or unsupported component.');
    return response.result;
  }

  async function loadDetailCad(entry, code, signal, optional) {
    const { id } = entry;
    for (;;) {
      signal.throwIfAborted();
      const now = performance.now();
      if (cadCooldown && now < cadCooldown.until)
        throw cadRetryError(cadCooldown.status, cadCooldown.until - now, true);
      if (pendingCadRead) {
        await waitForRead(pendingCadRead, signal);
        continue;
      }
      // A preview can join a queued check for the same part. Recheck its
      // priority after every wait, without bypassing spacing or cooldown.
      const background = ![...foregroundCad.values()].includes(id);
      // Another selection can use the last spare start while this check
      // waits. A preview joining this same drawing can still proceed.
      // Only a selected or required drawing may test recovery after a denial.
      if (optional && background && (cadCooldown || optionalBudgetUsed(now))) return;
      if (background && foregroundCad.size) {
        await waitForRead(foregroundCad.keys().next().value, signal);
        continue;
      }
      // After a denial, ease background traffic back in. Foreground reads
      // retain their normal priority and still respect the shared pause.
      const interval = background && now < recoveryUntil ? recoveryIntervalMs : cadReadIntervalMs;
      const wait = lastCadStart + interval - now;
      if (wait > 0) {
        await delay(Math.ceil(wait), undefined, { signal });
        continue;
      }
      const { promise, resolve } = Promise.withResolvers();
      pendingCadRead = promise;
      try {
        const cad = await readCad(code, signal);
        cadCooldown = undefined;
        cadBackoff = defaultCooldownMs;
        return convertedDetail(entry, cad, signal);
      } catch (error) {
        if (!(error instanceof CatalogHttpError) || ![403, 429].includes(error.status)) throw error;
        // A 403 does not establish a rate limit or permission to replay.
        // Honour the server's delay if present, otherwise pause locally.
        const wait = error.retryAfterMs || cadBackoff;
        cadBackoff = Math.min(maximumCadCooldownMs, cadBackoff * 2);
        cadCooldown = { status: error.status, until: performance.now() + wait };
        recoveryUntil = cadCooldown.until + recoveryDurationMs;
        throw cadRetryError(error.status, wait);
      } finally {
        pendingCadRead = undefined;
        resolve();
      }
    }
  }

  async function catalogPart(id, signal) {
    const code = typeof id === 'string' && /^JLCPCB:(C[1-9]\d{0,11})$/.exec(id)?.[1];
    if (!code) throw new Error('Invalid JLCPCB component identity.');
    let entry;
    for (const { value, expires } of pages.values()) {
      if (expires <= Date.now()) continue;
      entry = value.entries.find((item) => item.id === id);
      if (entry) break;
    }
    if (!entry) {
      const { entries } = await loadPage(code, 1, undefined, signal);
      entry = entries.find((item) => item.id === id);
    }
    if (!entry) throw new Error('This component is unavailable in the JLCPCB catalog.');
    return { code, entry };
  }

  async function detail({ id, kind }, signal, { checking = false, optional = false } = {}) {
    let result = details.get(id)?.[kind];
    if (!result) {
      const { code, entry } = await catalogPart(id, signal);
      const ticket = checking ? undefined : Promise.withResolvers();
      if (ticket) foregroundCad.set(ticket.promise, id);
      try {
        // A single EasyEDA response contains both documents. Keep it alive
        // until the last preview or status check leaves, then release the slot.
        // A required filter can join an optional check that then yields
        // its slot. Only the required caller still needs to start a read.
        let drawing;
        do {
          drawing = await shareCatalogRead(pendingDrawings, id, signal, (shared) =>
            loadDetailCad(entry, code, shared, optional),
          );
        } while (!drawing && !optional);
        if (!drawing) return;
        result = drawing[kind];
        if (!result)
          throw new LibraryAssetUnavailable(
            kind === 'footprints'
              ? (drawing.footprintError ?? 'This JLCPCB component has no linked footprint.')
              : drawing.symbolError,
          );
      } finally {
        if (ticket) {
          foregroundCad.delete(ticket.promise);
          ticket.resolve();
        }
      }
    }
    if (!checking) details.retain(id);
    if (!checking && kind === 'symbols')
      selectedStep = { id, until: performance.now() + selectedStepWindowMs };
    if (
      kind === 'symbols' &&
      result.footprintPreview === '2d-and-3d' &&
      knownAssetStatus(recall(footprintEvidence, id)) === '2d'
    )
      return { ...result, footprintPreview: '2d' };
    return result;
  }

  function convertedDetail(entry, cad, signal) {
    signal.throwIfAborted();
    const { id } = entry;
    if (!cad) {
      remember(footprintEvidence, id, null, 1024);
      throw new LibraryAssetUnavailable(
        'No EasyEDA CAD data is available for this JLCPCB component.',
      );
    }
    const converted = convertJlcpcbComponent(entry, cad);
    signal.throwIfAborted();
    if (!converted.footprintError) details.set(id, converted);
    const models = converted.footprints?.models.map(({ path }) => path) ?? null;
    remember(footprintEvidence, id, models, 1024);
    return converted;
  }

  async function run(requestSignal, operation, background = false) {
    if (shutdown.signal.aborted) throw new Error('JLCPCB library service closed.');
    if (active >= 8) throw new Error('Too many JLCPCB requests. Try again shortly.');
    const deadline = () => AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(20_000),
      ...(requestSignal ? [requestSignal] : []),
    ]);
    let signal = deadline();
    let ticket;
    active++;
    try {
      signal.throwIfAborted();
      // Two status workers overlap STEP with CAD. Don't spend the second
      // drawing's transfer deadline waiting for the first drawing to finish.
      if (background) {
        if (pendingStatusCad) {
          while (pendingStatusCad) {
            await waitForRead(pendingStatusCad, signal);
            signal.throwIfAborted();
          }
          signal = deadline();
        }
        ticket = Promise.withResolvers();
        pendingStatusCad = ticket.promise;
      }
      const result = await operation(signal);
      signal.throwIfAborted();
      return structuredClone(result);
    } catch (error) {
      if (signal.aborted)
        throw new Error('JLCPCB request cancelled or timed out. Retry when online.', { cause: signal.reason });
      if (error instanceof TypeError)
        throw new Error('JLCPCB request failed. Check your internet connection and retry.', { cause: error });
      throw error;
    } finally {
      if (ticket) {
        pendingStatusCad = undefined;
        ticket.resolve();
      }
      active--;
    }
  }

  function knownAssetStatus(evidence) {
    if (evidence === null) return 'unavailable';
    if (evidence === undefined) return;
    let pending = false;
    for (const reference of evidence) {
      const available = recall(stepAvailability, reference);
      if (available === true) return '2d-and-3d';
      if (available === undefined) pending = true;
    }
    if (!pending) return '2d';
  }

  function stepPause() {
    const seconds = Math.max(1, Math.ceil((stepCooldown.until - performance.now()) / 1000));
    return new EasyEdaCheckPause(
      `${stepProvider} requests are paused (HTTP ${stepCooldown.status}). Retry in ${seconds}s.`,
    );
  }

  async function readStep(reference, signal, headerOnly, onProgress) {
    if (!allowModelDownloads) throw new Error('EasyEDA model downloads are disabled.');
    const uuid =
      typeof reference === 'string' && /^JLCPCB:([a-f0-9]{32})\.step$/.exec(reference)?.[1];
    if (!uuid) throw new Error('Invalid EasyEDA model reference.');
    if (active >= 8) throw new Error('Too many JLCPCB requests. Try again shortly.');
    const work = AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(20_000),
      ...(signal ? [signal] : []),
    ]);
    work.throwIfAborted();
    if (stepCooldown?.until > performance.now()) throw stepPause();
    const ticket = headerOnly ? undefined : Promise.withResolvers();
    if (ticket) stepDownloads.add(ticket.promise);
    active++;
    try {
      const bytes = await readCatalogBytes(
        stepProvider,
        fetcher,
        `https://modules.easyeda.com/qAxj6KHrDKw4blvCG8QJPs7Y/${uuid}`,
        headerOnly ? { headers: { Range: 'bytes=0-99' } } : {},
        32 * 1024 * 1024,
        work,
        { onProgress, retryStall: headerOnly ? undefined : 'step' },
      );
      work.throwIfAborted();
      if (!bytes.subarray(0, 100).toString('ascii').includes('ISO-10303-21'))
        throw new LibraryAssetUnavailable('EasyEDA returned an invalid STEP model.');
      stepDenials.delete(reference);
      if (!headerOnly) remember(stepAvailability, reference, true, 1024);
      return bytes;
    } catch (error) {
      // A refused download must not wake a queued probe for the same file.
      // Preserve the original HTTP error for preview and package preparation.
      if (error instanceof CatalogHttpError) {
        if (error.status === 429 || (error.status === 403 && error.retryAfterMs)) {
          const until = performance.now() + (error.retryAfterMs || defaultCooldownMs);
          if (!stepCooldown || until > stepCooldown.until) stepCooldown = { until, status: error.status };
          if (headerOnly) throw stepPause();
        } else if (error.status === 403) {
          remember(stepDenials, reference, performance.now() + defaultCooldownMs, 32);
        }
      }
      throw error;
    } finally {
      if (ticket) {
        stepDownloads.delete(ticket.promise);
        ticket.resolve();
      }
      active--;
    }
  }

  async function hasModel(reference, signal, optional) {
    // Keep new background probes off the STEP host during a full transfer.
    // A verified full file also answers the header check for that reference.
    for (;;) {
      signal.throwIfAborted();
      const cached = recall(stepAvailability, reference);
      if (cached !== undefined) return cached;
      if (!optional || !stepDownloads.size || pendingSteps.has(reference)) break;
      await waitForRead(stepDownloads.values().next().value, signal);
    }
    if (optional && recall(stepDenials, reference) > performance.now()) return;
    let available = true;
    try {
      await shareCatalogRead(pendingSteps, reference, signal, (shared) =>
        readStep(reference, shared, true),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (
        !(error instanceof LibraryAssetUnavailable) &&
        !(error instanceof CatalogHttpError && error.status === 404)
      )
        throw error;
      available = false;
    }
    signal.throwIfAborted();
    remember(stepAvailability, reference, available, 1024);
    return available;
  }

  return {
    async assetStatus(id, signal, optional = false) {
      signal.throwIfAborted();
      const evidence = recall(footprintEvidence, id);
      const cached = knownAssetStatus(evidence);
      if (cached) return cached;
      // Another preview or page may have verified the same part in the queue.
      // Return just the model references through run's cloning boundary.
      const paths = evidence ?? await run(signal, async (checked) => {
        const ready = recall(footprintEvidence, id);
        if (ready !== undefined) return ready;
        // Keep automatic scans from using every available slot while paging.
        // Count real starts, including retries, but still join pending drawings.
        if (
          optional &&
          optionalBudgetUsed(performance.now()) &&
          !pendingDrawings.has(id) &&
          !details.get(id)?.footprints
        ) return;
        const footprint = await detail({ id, kind: 'footprints' }, checked, { checking: true, optional });
        return footprint?.models.map(({ path }) => path);
      }, true);
      if (paths === undefined) return;
      if (paths === null) return 'unavailable';
      const modelSignal = AbortSignal.any([shutdown.signal, signal, AbortSignal.timeout(20_000)]);
      // On an immediate switch to Model, the real download answers this
      // optional check. Never hold the selection itself or required filters.
      if (optional && paths.length && !stepDownloads.size && selectedStep?.id === id) {
        const remaining = selectedStep.until - performance.now();
        if (remaining > 0) await delay(remaining, undefined, { signal: modelSignal });
      }
      for (const reference of new Set(paths)) {
        const available = await hasModel(reference, modelSignal, optional);
        if (available === undefined) return;
        if (available) return '2d-and-3d';
      }
      return '2d';
    },
    async request(message, { checking = false } = {}) {
      if (!['symbols', 'footprints'].includes(message.kind))
        throw new Error('Unsupported JLCPCB library kind.');
      if (!['categories', 'search', 'detail'].includes(message.action))
        throw new Error('Unsupported JLCPCB library operation.');
      return run(message.signal, async (signal) =>
        message.action === 'categories'
          ? { categories: (await loadCategories(signal)).categories }
          : message.action === 'search'
            ? search(message, signal)
            : detail(message, signal, { checking }),
      );
    },
    price(id, signal) {
      return run(signal, async (signal) => {
        const code = /^JLCPCB:(C[1-9]\d{0,11})$/.exec(id)?.[1];
        if (!code) throw new Error('Invalid JLCPCB component identity.');
        const sequence = ++supplySequence;
        const quote = { id, sequence };
        latestQuote = quote;
        const { rows } = await readPage(code, 1, undefined, signal);
        const matches = rows.filter((row) => row?.componentCode === code);
        if (matches.length !== 1) throw new Error('Could not verify the JLCPCB component code.');
        const row = matches[0];
        const entry = entryFor(row);
        const targets = [];
        for (const { value, expires } of pages.values()) {
          if (expires <= Date.now()) continue;
          const index = value.entries.findIndex((item) => item.id === id);
          if (index < 0) continue;
          verifyCatalogIdentity(value.entries[index], entry);
          if (value.sequence < sequence) targets.push(value.availability[index]);
        }
        const offer = assemblyOffer(row);
        const stock = catalogStock(row);
        const checkedAt = Date.now();
        const inStock = stock === undefined ? null : stock > 0;
        signal.throwIfAborted();
        if ((recall(supplyUpdates, id)?.sequence ?? 0) < sequence) {
          const availability = { hasPrice: !!offer, inStock, supplyCheckedAt: checkedAt };
          remember(supplyUpdates, id, {
            sequence, name: entry.name, manufacturer: entry.manufacturer, availability,
          }, 1024);
          for (const target of targets) Object.assign(target, availability);
          if (quote === latestQuote && targets.some((target) => target.hasDatasheet))
            quote.pdf = quotePdf(row, checkedAt);
        }
        return { currency: 'USD', checkedAt, inStock, offers: offer ? [offer] : [] };
      });
    },
    pricingPart(id, signal) {
      return run(signal, async (signal) => {
        const { entry, code } = await catalogPart(id, signal);
        return { mpn: entry.name, manufacturer: entry.manufacturer, lcscSku: code };
      });
    },
    /**
     * @param {{id: string, part?: never} | {part: {mpn: string, manufacturer?: string}, id?: never}} identity
     * @param {AbortSignal} [signal]
     */
    datasheetReference({ id, part }, signal) {
      return run(signal, async (signal) => {
        const code = id && /^JLCPCB:(C[1-9]\d{0,11})$/.exec(id)?.[1];
        if (id && !code) throw new Error('Invalid JLCPCB component identity.');
        if (code && latestQuote?.id === id && latestQuote.pdf) {
          const { pdf } = latestQuote;
          latestQuote = undefined;
          const now = Date.now();
          if (pdf.checkedAt <= now && now < pdf.expires) return { value: pdf.value, code };
        }
        const { rows } = await readPage(code || part.mpn, 1, undefined, signal);
        // Either caller can have joined this read. Consume the matching quote
        // even while its own continuation is pending, so a retry reads afresh.
        if (code && latestQuote?.id === id) latestQuote = undefined;
        const matches = rows.filter((row) =>
          code
            ? row?.componentCode === code
            : typeof row?.componentCode === 'string' &&
              partCode.test(row.componentCode) &&
              matchesPricePart(part, row.componentModelEn, row.componentBrandEn),
        );
        if (new Set(matches.map((row) => row.componentCode)).size !== matches.length)
          throw new Error('JLCPCB returned duplicate component identities.');
        const matched = matches[0];
        if (matches.length === 1)
          return { value: matched.dataManualFileAccessIdUrl, code: matched.componentCode };
      });
    },
    modelBytes: (reference, signal, onProgress) => readStep(reference, signal, false, onProgress),
    modelPreviewKey(id, index, model) {
      return modelKey(details.get(id)?.footprints?.models[index], model);
    },
    close() {
      shutdown.abort();
      pages.clear();
      supplyUpdates.clear();
      latestQuote = undefined;
      footprintEvidence.clear();
      stepAvailability.clear();
      stepDenials.clear();
      details.clear();
      categories = undefined;
    },
  };
}
