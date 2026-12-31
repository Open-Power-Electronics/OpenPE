import { Worker } from 'node:worker_threads';
import { mkdir, readFile, writeFile, rename, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendExampleFootprintModels,
  exampleFootprintDetail,
  exampleModelBytes,
} from '../example-footprints.mjs';
import { createNextPcbLibrary } from './nextpcb.mjs';
import { hqPageSize } from './hq-catalog.mjs';
import { createJlcpcbLibrary, EasyEdaCheckPause } from './jlcpcb.mjs';
import { LibraryAssetUnavailable } from './asset-error.mjs';
import { createModelPreviewCache } from './drawing-cache.mjs';
import { createLibraryDatasheetReader } from './datasheets.mjs';
import { isLibraryPriceRequest, kiCadDatasheetPart, readLcscPrices } from './prices.mjs';
import {
  CatalogHttpError, fileProgress, isCatalogConnectionFailure, shareCatalogRead,
} from './online-fetch.mjs';
import {
  footprintPadCount,
  isOnlineLibrary,
  libraryRequirements,
  librarySources,
  matchesSupply,
  matchesSymbolRequirements,
  onlineFootprintLibrary,
  onlineSearchTarget,
  propertyValue,
  supportsLibraryRequirement,
  symbolPinCount,
} from '../generated/library-format.mjs';
import { officialModelRelativePath, validateOfficialModelPath } from './model-reference.mjs';

const LIBRARY_VERSION = '10.0.0';
const statusBatchSize = 16;
const missingFootprintStatus = 'Could not verify the footprint. Try again.';

function needsNativeCheck(message) {
  return message.requireFootprint || message.requireModel || message.requireDatasheet;
}

function onlinePageSize(message) {
  // Keep a complete NextPCB filter window within the native worker pool.
  // Optional drawing checks can time out, required checks must get a turn.
  if (message.library === 'NextPCB')
    return needsNativeCheck(message) || message.terminalCount !== undefined || message.matchFootprintPads
      ? 4 : statusBatchSize;
  // A component-code lookup can include unrelated storefront suggestions.
  // Finish the ranked first row independently of their required CAD checks.
  if (
    !message.offset &&
    (message.requireFootprint || message.requireModel || message.kind === 'footprints' ||
      message.terminalCount !== undefined || message.matchFootprintPads) &&
    typeof message.query === 'string' && /^C[1-9]\d{0,11}$/i.test(message.query.trim())
  )
    return 1;
  // Count and standalone package checks share a single 20 s deadline, with
  // EasyEDA spacing each drawing by at least 1 s. Return small groups early.
  if (message.kind === 'footprints' || message.terminalCount !== undefined || message.matchFootprintPads)
    return 4;
  // JLCPCB already supplied all of these fields. Publish the entire window
  // before serial CAD reads start, including matches beyond the first 16.
  if (
    !message.requireFootprint &&
    !message.requireModel &&
    (message.requireStock || message.requirePrice || message.requireDatasheet)
  )
    return onlineSearchTarget;
  return statusBatchSize;
}

async function readOnlineStatusPage(adapter, message, signal, onMatch, pendingChecks) {
  const started = performance.now();
  const offset = message.offset ?? 0;
  const limit = onlinePageSize(message);
  const readAhead = pendingChecks && message.library === 'NextPCB' && offset && !message.query &&
    !libraryRequirements.some((key) => message[key])
    ? { offset: offset + limit, pendingChecks }
    : undefined;
  // A required, uncached EasyEDA drawing occupies the serialized CAD
  // queue. Count only those reads against the window, including across pages.
  let drawingSlots = message.library === 'JLCPCB' && message.kind === 'symbols' &&
    (message.requireFootprint || message.requireModel) ? 4 : undefined;
  const read = (offset, scanLimit) =>
    adapter.request({ ...message, offset, scanLimit, drawingSlots, signal }, { onMatch, readAhead });
  const first = await read(offset, limit);
  if (drawingSlots !== undefined)
    drawingSlots -= first.entries.filter((entry) => !entry.footprintPreview).length;
  const cursor = first.nextOffset;
  let page = first;
  if (
    cursor !== null &&
    cursor - offset < limit &&
    drawingSlots !== 0 &&
    (message.library !== 'NextPCB' || (cursor % hqPageSize === 0 && performance.now() - started < 2_000))
  ) {
    // NextPCB already streams its matches during the join. Release the
    // validated JLCPCB tail too, before waiting for another storefront page.
    if (message.library === 'JLCPCB' && onMatch) first.entries.forEach(onMatch);
    const second = await read(cursor, limit - (cursor - offset));
    const seen = new Set(first.entries.map((entry) => entry.id));
    page = {
      ...second,
      entries: [...first.entries, ...second.entries.filter((entry) => !seen.has(entry.id))],
    };
  }
  return page;
}

async function filterCatalogPage(result, matches, signal, parallelism, onProgress) {
  const { entries } = result;
  if (!entries.length) return result;
  const control = new AbortController();
  const scanSignal = AbortSignal.any([signal, control.signal]);
  const accepted = new Array(entries.length);
  let cursor = 0;
  let completed = 0;
  const report = () => onProgress?.({ completed, total: entries.length });
  report();
  try {
    await Promise.all(
      Array.from({ length: Math.min(parallelism, entries.length) }, async () => {
        while (cursor < entries.length) {
          scanSignal.throwIfAborted();
          const index = cursor++;
          const entry = entries[index];
          try {
            if (await matches(entry, scanSignal)) accepted[index] = entry;
          } catch (error) {
            if (
              !(error instanceof LibraryAssetUnavailable) &&
              error.code !== 'OPENPE_UNKNOWN_LIBRARY_ENTRY'
            )
              throw new Error(`${entry.id} — ${error.message}`, { cause: error });
          }
          scanSignal.throwIfAborted();
          completed++;
          report();
        }
      }),
    );
    return { ...result, entries: accepted.filter(Boolean) };
  } finally {
    control.abort();
  }
}

async function withAssetStatus(
  readPage,
  check,
  signal,
  onProgress,
  {
    requireComplete = false,
    requireDrawing = false,
    allowCadPause = false,
    parallelism = 4,
    onEntry = undefined,
    onCatalog = undefined,
    optionalChecks = false,
  } = {},
) {
  const control = new AbortController();
  const work = AbortSignal.any([signal, control.signal]);
  const entries = new Map();
  const queue = [];
  const tasks = [];
  let active = 0;
  let total, timer, failure;
  let stopStartingAt = Infinity;
  let paused = false;
  let completed = 0;
  const report = () => {
    if (total) onProgress?.({ completed, total });
  };
  async function worker() {
    active++;
    try {
      while (queue.length && !work.aborted && !paused && performance.now() < stopStartingAt)
        await checkNext();
    } catch (error) {
      failure ??= error;
      control.abort();
    } finally {
      active--;
    }
  }
  async function checkNext() {
    const entry = queue.shift();
    let status;
    try {
      status = await check(entry, work);
    } catch (error) {
      if (work.aborted) return;
      const interrupted = isCatalogConnectionFailure(error) || isCatalogConnectionFailure(error?.cause);
      const httpStatus = error instanceof CatalogHttpError ? error.status : undefined;
      const retryable = [403, 408, 500, 502, 503, 504].includes(httpStatus);
      if (error instanceof LibraryAssetUnavailable) status = 'unavailable';
      else if (interrupted && (allowCadPause || optionalChecks)) {
        // Stop this page's optional reads without cancelling an independent
        // preview. Already verified storefront rows and their cursor survive.
        control.abort();
        return;
      } else if (allowCadPause && error instanceof EasyEdaCheckPause) {
        paused = true;
        return;
      } else if (allowCadPause && retryable) {
        // A denied individual STEP or a transient HTTP failure is not proof
        // of a missing asset. Continue checking other, independent rows.
        return;
      } else if (requireComplete || (requireDrawing && (interrupted || retryable || httpStatus === 429))) {
        throw new Error(`${entry.id} — ${error.message}`, { cause: error });
      } else return;
    }
    if (work.aborted) return;
    if (typeof status === 'string') status = { footprintPreview: status };
    // A NextPCB symbol may be valid while its package transfer failed.
    // Never advance a required drawing filter past this unresolved row.
    if (requireDrawing && !status?.footprintPreview)
      throw new Error(`${entry.id} — ${missingFootprintStatus}`);
    if (status?.footprintPreview) {
      const updated = { ...entry, ...status };
      entries.set(entry.id, updated);
      completed++;
      onEntry?.(updated);
      report();
    }
  }
  // NextPCB can start native checks while other order numbers are still
  // resolving. Each ID enters the queue only once, including across pages.
  function enqueue(entry) {
    signal.throwIfAborted();
    if (entries.has(entry.id)) return;
    entries.set(entry.id, entry);
    onEntry?.(entry);
    if (entry.footprintPreview) {
      completed++;
      report();
    } else if (!work.aborted && !paused) {
      queue.push(entry);
      // Cold symbol/footprint transfers can take longer than the launch
      // window. Give work already in progress time to finish and be reused.
      if (optionalChecks && !timer) {
        stopStartingAt = performance.now() + 10_000;
        timer = setTimeout(() => control.abort(), 20_000);
      }
      if (active < parallelism) tasks.push(worker());
    }
  }
  try {
    signal.throwIfAborted();
    // Index lookups can get a head start only while a streamed page still
    // has outstanding drawings. They share its cancellation and deadline.
    const pendingChecks = () => !work.aborted && completed < entries.size ? work : undefined;
    const result = await readPage(enqueue, onCatalog ? pendingChecks : undefined);
    total = result.entries.length;
    report();
    for (const entry of result.entries) enqueue(entry);
    // Membership and ordering are now final for catalog-only filters. A
    // chooser near the end can start the next page while drawings resolve.
    if (onCatalog && result.nextOffset != null && completed < total) {
      onCatalog({ ids: result.entries.map((entry) => entry.id), nextOffset: result.nextOffset });
    }
    await Promise.all(tasks);
    signal.throwIfAborted();
    if (failure) throw failure;
    return { ...result, entries: result.entries.map((entry) => entries.get(entry.id)) };
  } finally {
    clearTimeout(timer);
    control.abort();
  }
}

// Keep the parser warm between serialized board requests without retaining an
// unbounded WASM heap or occupying the chooser's second conversion slot.
export function createStepParserPool({
  createWorker = (preload = false) =>
    new Worker(new URL('../step-worker.mjs', import.meta.url), {
      execArgv: [],
      workerData: preload ? { preload: true } : undefined,
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    }),
  timeoutMs = 45000,
  idleMs = 30000,
  maxJobs = 32,
  maxHeapBytes = 128 * 1024 * 1024,
} = {}) {
  const parsers = new Set();
  let closed = false,
    serial = 0;
  function retire(parser) {
    if (parser.retired) return;
    parser.retired = true;
    clearTimeout(parser.idleTimer);
    parsers.delete(parser);
    void parser.worker.terminate();
  }
  function acquire(preload = false) {
    const available = [...parsers].find((parser) => !parser.pending);
    if (available && !preload) return available;
    if (parsers.size >= 2) throw new Error('Two 3D previews are loading. Try again shortly.');
    const parser = {
      worker: createWorker(preload),
      pending: null,
      idleTimer: undefined,
      jobs: 0,
      retired: false,
    };
    parsers.add(parser);
    parser.worker.on('message', (result) => {
      const pending = parser.pending;
      if (!pending || result.requestId !== pending.requestId) {
        pending?.finish(new Error('The STEP parser returned an unexpected result.'));
        retire(parser);
        return;
      }
      const ErrorType = result.unavailable === true ? LibraryAssetUnavailable : Error;
      pending.finish(result.error ? new ErrorType(result.error) : null, result);
    });
    parser.worker.on('error', (error) => {
      parser.pending?.finish(error);
      retire(parser);
    });
    parser.worker.on('exit', () => {
      parser.pending?.finish(new Error('The STEP parser stopped before conversion completed.'));
      retire(parser);
    });
    return parser;
  }
  function idle(parser) {
    parser.idleTimer = setTimeout(() => retire(parser), idleMs);
    parser.idleTimer.unref?.();
  }
  return {
    // Overlap a STEP transfer or local CAD generation with cold OCCT setup.
    // An idle worker remains available to other requests.
    prepare(capacity = 1) {
      if (closed || parsers.size >= capacity) return;
      const started = [];
      const release = () => {
        for (const parser of started)
          if (!parser.pending && !parser.jobs) retire(parser);
      };
      try {
        while (parsers.size < Math.min(capacity, 2)) {
          const parser = acquire(true);
          started.push(parser);
          idle(parser);
        }
        return release;
      } catch (error) {
        release();
        throw error;
      }
    },
    /**
     * @param {Uint8Array} bytes
     * @param {AbortSignal} [signal]
     * @param {{ usePrepared?: boolean, responseModel?: object }} [options]
     */
    run(bytes, signal, options = {}) {
      const { usePrepared = false, responseModel } = options;
      if (closed || signal?.aborted) return Promise.reject(new Error('Preview cancelled.'));
      let parser;
      try {
        parser = acquire();
      } catch (error) {
        return Promise.reject(error);
      }
      clearTimeout(parser.idleTimer);
      return new Promise((resolve, reject) => {
        const requestId = ++serial;
        const finish = (error, result) => {
          if (parser.pending?.requestId !== requestId) return;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          parser.pending = null;
          parser.jobs++;
          if (error || parser.jobs >= maxJobs || result.heapBytes > maxHeapBytes) retire(parser);
          else idle(parser);
          if (error) reject(error);
          else if (responseModel === undefined) resolve({ meshes: result.meshes });
          else if (result.body instanceof Uint8Array)
            resolve(Buffer.from(result.body.buffer, result.body.byteOffset, result.body.byteLength));
          else reject(new Error('Missing encoded STEP response.'));
        };
        const abort = () => finish(new Error('Preview cancelled.'));
        const timer = setTimeout(() => finish(new Error('3D preview timed out.')), timeoutMs);
        parser.pending = { requestId, finish };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) return abort();
        try {
          parser.worker.postMessage({ requestId, bytes, usePrepared, responseModel });
        } catch (error) {
          finish(error);
        }
      });
    },
    close() {
      closed = true;
      for (const parser of parsers) {
        parser.pending?.finish(new Error('Preview cancelled.'));
        retire(parser);
      }
    },
  };
}

/** @param {{root?: string, packed?: boolean, dataDir?: string, allowModelDownloads?: boolean,
 * stepParserPool?: ReturnType<typeof createStepParserPool>, nextpcbFetcher?: typeof fetch,
 * catalogConnections?: { NextPCB?: () => void, JLCPCB?: () => void },
 * modelFetcher?: typeof fetch, jlcpcbFetcher?: typeof fetch, priceFetcher?: typeof fetch,
 * datasheetFetcher?: typeof fetch}} options */
export function createLibraryService({
  root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../resources/kicad',
    LIBRARY_VERSION,
  ),
  packed = false,
  dataDir,
  allowModelDownloads = true,
  stepParserPool,
  nextpcbFetcher,
  jlcpcbFetcher,
  catalogConnections = {},
  modelFetcher = fetch,
  priceFetcher = fetch,
  datasheetFetcher = fetch,
}) {
  let worker,
    serial = 0,
    closed = false,
    modelJobs = 0,
    priceJobs = 0;
  const pending = new Map(),
    downloads = new Map();
  const bundledParts = new Map();
  const readingParts = new Map();
  const stepParsers = stepParserPool ?? createStepParserPool();
  const modelPreviews = createModelPreviewCache();
  const shutdown = new AbortController();
  const nextpcb = createNextPcbLibrary({
    fetcher: nextpcbFetcher,
    prepareSearch: catalogConnections.NextPCB,
  });
  const jlcpcb = createJlcpcbLibrary({
    fetcher: jlcpcbFetcher,
    allowModelDownloads,
    prepareSearch: catalogConnections.JLCPCB,
  });
  const online = { NextPCB: nextpcb, JLCPCB: jlcpcb };
  const datasheet = createLibraryDatasheetReader({
    shutdown: shutdown.signal,
    fetcher: datasheetFetcher,
    async reference({ id, kind, source }, signal) {
      if (source === 'kicad') {
        const detail = await request({ action: 'detail', kind, id, signal });
        return { value: propertyValue(detail.symbol, 'Datasheet').trim() };
      }
      const catalog = onlineFootprintLibrary(id);
      if (catalog === 'NextPCB' && source === 'huaqiu')
        return { value: await nextpcb.datasheetReference(id, signal) };
      if (catalog === 'JLCPCB' && source === 'jlcpcb')
        return jlcpcb.datasheetReference({ id }, signal);
      const part = await catalogPart(id, kind, catalog, signal);
      if (!part?.mpn) return undefined;
      return source === 'huaqiu'
        ? { value: await nextpcb.searchDatasheet(part, signal) }
        : jlcpcb.datasheetReference({ part }, signal);
    },
  });
  /** @param {{signal?: AbortSignal, onProgress?: (progress: {completed: number, total: number}) => void,
   * onEntry?: (entry: import('../../lib/library/catalog').LibraryEntry) => void,
   * onCatalog?: (page: {ids: string[], nextOffset: number}) => void, [key: string]: any}} input */
  function request({ signal, onProgress, onEntry, onCatalog, ...message }) {
    if (closed) return Promise.reject(new Error('Library service closed.'));
    if (message.includeAssetStatus && (message.action !== 'search' || message.kind !== 'symbols'))
      return Promise.reject(new Error('Asset status applies only to symbol searches.'));
    const { terminalCount, matchFootprintPads, kind, library } = message;
    const required = libraryRequirements.filter((key) => message[key]);
    const filtered = terminalCount !== undefined || matchFootprintPads || required.length > 0;
    if (
      (terminalCount !== undefined &&
        (!Number.isSafeInteger(terminalCount) || terminalCount < 0)) ||
      (matchFootprintPads && message.kind !== 'symbols') ||
      libraryRequirements.some(
        (key) => message[key] !== undefined && typeof message[key] !== 'boolean',
      ) ||
      required.some((key) => !supportsLibraryRequirement(key, kind, library)) ||
      (filtered &&
        (message.action !== 'search' || !['symbols', 'footprints'].includes(message.kind)))
    )
      return Promise.reject(new Error('Invalid library search filter.'));
    if (message.action === 'categories') {
      if (
        !librarySources.includes(message.source) ||
        !['symbols', 'footprints'].includes(message.kind)
      )
        return Promise.reject(new Error('Choose a supported library source and kind.'));
      if (isOnlineLibrary(message.source))
        return online[message.source].request({ ...message, signal });
      return workerRequest({ action: 'search', kind: message.kind }).then(({ libraries }) => ({
        categories: libraries.map((name) => ({ id: name, name, children: [] })),
      }));
    }
    if (message.category && !isOnlineLibrary(message.library))
      return Promise.reject(new Error('Category IDs apply only to online library searches.'));
    const provider =
      message.action === 'detail'
        ? onlineFootprintLibrary(message.id ?? '')
        : message.action === 'search' && isOnlineLibrary(message.library) && message.library;
    if (filtered || message.includeAssetStatus)
      return searchChecked(message, provider, signal, onProgress, onEntry, onCatalog);
    if (provider) return online[provider].request({ ...message, signal });
    if (message.action === 'detail' && message.kind === 'footprints')
      return readLocalFootprint(message, signal);
    if (message.action === 'detail' && message.kind === 'symbols')
      return workerRequest(message, signal).then((detail) => {
        // Keep only the identity for explicit supplier datasheet requests.
        const part = kiCadDatasheetPart(detail);
        bundledParts.set(detail.id, part);
        if (bundledParts.size > 64) bundledParts.delete(bundledParts.keys().next().value);
        return detail;
      });
    return workerRequest(message, signal);
  }
  async function searchChecked(message, provider, signal, onProgress, onEntry, onCatalog) {
    const { kind, terminalCount, matchFootprintPads, requireDatasheet } = message;
    const work = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
    if (kind === 'symbols' && libraryRequirements.some((key) => message[key]))
      message.includeAssetStatus = true;
    let page;
    if (!provider) {
      page = await searchLocalChecked(message, work, onProgress);
    } else if (kind === 'footprints' || terminalCount !== undefined || matchFootprintPads) {
      page = await searchFiltered(message, provider, work, onProgress);
    } else {
      const adapter = online[provider];
      const isJlcpcb = provider === 'JLCPCB';
      const allowCadPause = isJlcpcb && !message.requireFootprint && !message.requireModel;
      const optionalChecks = !isJlcpcb && !needsNativeCheck(message);
      const publish = onEntry && ((entry) => {
        if (matchesSymbolRequirements(entry, message)) onEntry(entry);
      });
      page = await withAssetStatus(
        (enqueue, pendingChecks) => readOnlineStatusPage(adapter, message, work, enqueue, pendingChecks),
        ({ id }, signal) => adapter.assetStatus(id, signal, allowCadPause || optionalChecks),
        work,
        onProgress,
        {
          requireComplete: isJlcpcb,
          requireDrawing: message.requireFootprint || message.requireModel,
          allowCadPause,
          parallelism: isJlcpcb ? 2 : 4,
          optionalChecks,
          onEntry: publish,
          onCatalog: publish && !message.requireFootprint && !message.requireModel &&
            (!message.requireDatasheet || isJlcpcb) ? onCatalog : undefined,
        },
      );
    }
    work.throwIfAborted();
    if (!libraryRequirements.some((key) => message[key])) return page;
    // Keep the catalog cursor even when every candidate in this batch was excluded.
    page.entries = page.entries.filter((entry) =>
      kind === 'symbols'
        ? matchesSymbolRequirements(entry, message)
        : matchesSupply(entry, message) && (!requireDatasheet || entry.hasDatasheet === true),
    );
    return page;
  }
  async function searchLocalChecked(message, signal, onProgress) {
    const requestSignal = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
    const result = await workerRequest(message, requestSignal, onProgress);
    const entries = result.entries.slice(0, statusBatchSize);
    const next = (message.offset ?? 0) + entries.length;
    return {
      ...result,
      entries,
      nextOffset: entries.length && next < result.total ? next : null,
    };
  }
  async function searchFiltered(message, provider, signal, onProgress) {
    const { kind, terminalCount, matchFootprintPads, requireModel, includeAssetStatus } = message;
    const adapter = online[provider];
    const isJlcpcb = provider === 'JLCPCB';
    const requestSignal = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
    const checkCatalog =
      kind === 'footprints' &&
      (message.requirePrice || message.requireStock || message.requireDatasheet);
    const result = await readOnlineStatusPage(
      adapter,
      isJlcpcb && checkCatalog ? { ...message, includeAssetStatus: true } : message,
      requestSignal,
    );
    // Filtering inspects many drawings without selecting any of them.
    const readDetail = (kind, id, signal) =>
      adapter.request({ action: 'detail', kind, id, signal }, { checking: true });
    const footprints = new Map();
    const readFootprint = (id, signal) => {
      if (!footprints.has(id)) footprints.set(id, readDetail('footprints', id, signal));
      return footprints.get(id);
    };
    const checkSignal = AbortSignal.any([requestSignal, AbortSignal.timeout(20_000)]);
    const filtered = await filterCatalogPage(
      result,
      async (entry, signal) => {
        const { id } = entry;
        if (kind === 'footprints') {
          const { footprint, models, hasDatasheet } = await readFootprint(id, signal);
          if (message.requireDatasheet && !isJlcpcb) entry.hasDatasheet = hasDatasheet;
          return (
            (terminalCount === undefined || terminalCount === footprintPadCount(footprint)) &&
            (!requireModel || models.length > 0)
          );
        }
        const detail = await readDetail('symbols', id, signal);
        if (detail.error) return false;
        const count = symbolPinCount(detail.symbol);
        if (terminalCount !== undefined && terminalCount !== count) return false;
        // The validated NextPCB symbol already carries both checks. A failed
        // package transfer cannot establish that a required footprint is absent.
        if (includeAssetStatus && !isJlcpcb) {
          if ((message.requireFootprint || requireModel) && !detail.footprintPreview)
            throw new Error(missingFootprintStatus);
          entry.hasDatasheet = detail.hasDatasheet;
          entry.footprintPreview = detail.footprintPreview;
        }
        if (matchFootprintPads) {
          const linked = propertyValue(detail.symbol, 'Footprint').trim();
          if (!linked) return false;
          const { footprint } = await readFootprint(linked, signal);
          if (footprintPadCount(footprint) !== count) return false;
        }
        return true;
      },
      checkSignal,
      isJlcpcb ? 1 : 4,
      onProgress,
    );
    if (!includeAssetStatus || !isJlcpcb) return filtered;
    return withAssetStatus(
      () => filtered,
      ({ id }, signal) => jlcpcb.assetStatus(id, signal),
      checkSignal,
      undefined,
      { requireComplete: true, parallelism: 2 },
    );
  }
  async function readLocalFootprint(message, signal) {
    const example = await exampleFootprintDetail(message.id);
    signal?.throwIfAborted();
    return appendExampleFootprintModels(message.id, example ?? (await workerRequest(message, signal)));
  }
  async function catalogPart(id, kind, catalog, signal) {
    if (catalog) return online[catalog].pricingPart(id, signal);
    if (kind === 'symbols' && bundledParts.has(id)) return bundledParts.get(id);
    return shareCatalogRead(readingParts, `${kind}:${id}`, signal, async (shared) => {
      const detail = await request({ action: 'detail', kind, id, signal: shared });
      if (detail.symbol) return bundledParts.get(id);
    });
  }
  /** @returns {Promise<import('../../lib/library/catalog').LibraryPrice>} */
  async function price(input, requestSignal) {
    if (!isLibraryPriceRequest(input)) throw new Error('Invalid component price request.');
    if (closed) throw new Error('Library service closed.');
    if (priceJobs >= 4) throw new Error('Too many price checks. Try again shortly.');
    const signal = AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(20_000),
      ...(requestSignal ? [requestSignal] : []),
    ]);
    signal.throwIfAborted();
    const { id, source } = input;
    priceJobs++;
    try {
      if (source !== 'lcsc') {
        const adapter = source === 'jlcpcb' ? jlcpcb : nextpcb;
        const quote = await adapter.price(id, signal);
        signal.throwIfAborted();
        return { source, ...quote };
      }
      const part = await jlcpcb.pricingPart(id, signal);
      const offers = await readLcscPrices(priceFetcher, part, signal);
      signal.throwIfAborted();
      return { source, currency: 'USD', checkedAt: Date.now(), offers };
    } catch (error) {
      if (signal.aborted) throw new Error('Price check cancelled or timed out. Try again.');
      throw error;
    } finally {
      priceJobs--;
    }
  }
  function workerRequest(message, signal, onProgress) {
    if (closed) return Promise.reject(new Error('Library service closed.'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (pending.size >= 64)
      return Promise.reject(new Error('Too many library requests. Try again shortly.'));
    if (!worker) {
      worker = new Worker(new URL('./catalog-worker.mjs', import.meta.url), {
        workerData: { root, packed },
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
      worker.on('message', ({ requestId, result, error, code, progress }) => {
        const p = pending.get(requestId);
        if (!p) return;
        if (progress) {
          try {
            p.onProgress?.(progress);
          } catch (error) {
            p.cancel(error);
          }
          return;
        }
        const ErrorType = code === LibraryAssetUnavailable.code ? LibraryAssetUnavailable : Error;
        error ? p.reject(Object.assign(new ErrorType(error), { code })) : p.resolve(result);
      });
      worker.on('error', (error) => {
        for (const p of pending.values()) p.reject(error);
        worker = undefined;
      });
    }
    const target = worker;
    return new Promise((resolve, reject) => {
      const requestId = ++serial;
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        pending.delete(requestId);
      };
      const fail = (error) => {
        finish();
        reject(error);
      };
      const cancel = (error) => {
        try {
          target.postMessage({ action: 'cancel', requestId });
        } catch {
          // A terminated worker has no scan left to cancel.
        }
        fail(error);
      };
      const abort = () => cancel(signal.reason);
      const timer = setTimeout(
        () => cancel(new Error('Library indexing timed out. Try again.')),
        120000,
      );
      pending.set(requestId, {
        onProgress,
        cancel,
        resolve(result) {
          finish();
          resolve(result);
        },
        reject: fail,
      });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        target.postMessage({ ...message, requestId });
      } catch (error) {
        fail(error);
      }
    });
  }
  async function modelBytes(relative, onProgress, localOnly = false) {
    // Only validated official resource references, never renderer paths or URLs.
    validateOfficialModelPath(relative);
    const cache = dataDir ? path.join(dataDir, 'library-models', LIBRARY_VERSION) : undefined;
    for (const dir of [path.join(root, 'models'), ...(cache ? [cache] : [])]) {
      const file = path.join(dir, relative);
      try {
        const actual = await realpath(file),
          rel = path.relative(await realpath(dir), actual);
        if (rel.startsWith('..') || path.isAbsolute(rel))
          throw new Error('Model escapes its resource directory.');
        if ((await stat(actual)).size > 30_000_000) throw new Error('Model exceeds 30 MB.');
        return await readFile(actual);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }
    if (localOnly) return null;
    if (!allowModelDownloads || !cache)
      throw new Error('Prepare the bundled KiCad 3D models before previewing this package.');
    // The host owns the official library cache write even after a preview closes.
    return shareCatalogRead(
      downloads, relative, shutdown.signal,
      async (shared, notify) => {
        const url = `https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/${LIBRARY_VERSION}/${relative.split('/').map(encodeURIComponent).join('/')}`;
        const signal = AbortSignal.any([shared, AbortSignal.timeout(60000)]);
        let response;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            response = await modelFetcher(url, {
              signal,
              redirect: 'error',
              credentials: 'omit',
            });
            break;
          } catch {
            if (shutdown.signal.aborted) throw new Error('Preview cancelled.');
            if (signal.aborted)
              throw new Error(
                '3D model download timed out. Check your internet connection and retry. The 2D footprint can still be used.',
              );
            if (attempt === 1)
              throw new Error(
                '3D model download failed. Check your internet connection and retry. The 2D footprint can still be used.',
              );
          }
        }
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 404)
            throw new LibraryAssetUnavailable(
              `The linked 3D model ${relative} is not available in the official KiCad ${LIBRARY_VERSION} library. The 2D footprint can still be used.`,
            );
          throw new Error(`3D model download failed (${response.status}). Retry when online.`);
        }
        const report = fileProgress(response, 30_000_000, notify);
        const chunks = [];
        let length = 0;
        for await (const chunk of response.body) {
          length += chunk.length;
          if (length > 30_000_000) throw new LibraryAssetUnavailable('Model exceeds 30 MB.');
          chunks.push(chunk);
          report?.(length);
        }
        if (report) {
          notify(undefined);
          if (length !== Number(response.headers.get('content-length')))
            throw new Error('The model download was incomplete. Retry when online.');
        }
        const bytes = Buffer.concat(chunks);
        if (!bytes.subarray(0, 100).toString().includes('ISO-10303-21'))
          throw new LibraryAssetUnavailable('The download is not a STEP model.');
        const dest = path.join(cache, relative);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest + '.tmp', bytes);
        await rename(dest + '.tmp', dest);
        return bytes;
      },
      onProgress,
    );
  }
  async function componentModelBytes(id, index, signal) {
    signal?.throwIfAborted();
    const detail = await request({ action: 'detail', kind: 'footprints', id, signal });
    const model = detail.models[index];
    if (!model) throw new Error('No model is assigned to this footprint.');
    return resolveModelBytes(id, index, model, signal);
  }
  async function resolveModelBytes(id, index, model, signal, onProgress, localOnly = false) {
    signal?.throwIfAborted();
    if (id.startsWith('JLCPCB:')) return jlcpcb.modelBytes(model.path, signal, onProgress);
    if (id.startsWith('NextPCB:') && allowModelDownloads) {
      const vendor = await nextpcb.modelBytes(id, index, signal, onProgress);
      if (vendor) return vendor;
    }
    const relative = model.path
      .replace(/^\$\{KICAD\d+_3DMODEL_DIR\}\//, '')
      .replace(/^\$\{KIPRJMOD\}\/(?:(?:footprints\/)?models|footprints)\//, '')
      .replace(/\.wrl$/i, '.step');
    const bytes = (await exampleModelBytes(id, relative, packed)) ??
      (await modelBytes(relative, onProgress, localOnly));
    signal?.throwIfAborted();
    return bytes;
  }
  async function loadModel(id, index, signal, encode, onProgress, localOnly = false) {
    if (closed || signal?.aborted) throw new Error('Preview cancelled.');
    // A project open may warm local geometry. Even looking up a vendor
    // footprint can require a network request, so stop before its detail read.
    if (localOnly && onlineFootprintLibrary(id)) return null;
    if (modelJobs >= 2) throw new Error('Two 3D previews are loading. Try again shortly.');
    modelJobs++;
    try {
      const detail = await request({ action: 'detail', kind: 'footprints', id, signal });
      const model = detail.models[index];
      if (!model) throw new LibraryAssetUnavailable('No model is assigned to this footprint.');
      const render = async (work, notify) => {
        const release = encode && allowModelDownloads && id.startsWith('JLCPCB:')
          ? stepParsers.prepare()
          : undefined;
        try {
          const bytes = await resolveModelBytes(id, index, model, work, notify, localOnly);
          if (work?.aborted || closed) throw new Error('Preview cancelled.');
          if (localOnly && bytes === null) return null;
          const result = await stepParsers.run(bytes, work, {
            usePrepared: true,
            responseModel: encode ? model : undefined,
          });
          if (work?.aborted || closed) throw new Error('Preview cancelled.');
          return result;
        } finally {
          release?.();
        }
      };
      const adapter = encode && allowModelDownloads && online[onlineFootprintLibrary(id)];
      if (adapter) {
        const work = signal ? AbortSignal.any([signal, shutdown.signal]) : shutdown.signal;
        return await modelPreviews.read(
          () => adapter.modelPreviewKey(id, index, model), work, render, onProgress,
        );
      }
      const result = await render(signal, onProgress);
      return encode ? result : { ...result, model };
    } catch (error) {
      if (error instanceof CatalogHttpError && error.status === 404)
        throw new LibraryAssetUnavailable(error.message);
      throw error;
    } finally {
      modelJobs--;
    }
  }
  return {
    request,
    price,
    datasheet,
    componentModelBytes,
    parseStep: (bytes, signal) => stepParsers.run(bytes, signal),
    async modelPath(reference, signal) {
      const relative = officialModelRelativePath(reference);
      return stepParsers.run(await modelBytes(relative), signal);
    },
    model: (id, index, signal) => loadModel(id, index, signal, false),
    modelResponse: (id, index, signal, onProgress, localOnly) =>
      loadModel(id, index, signal, true, onProgress, localOnly),
    close() {
      closed = true;
      shutdown.abort();
      bundledParts.clear();
      modelPreviews.clear();
      for (const library of Object.values(online)) library.close();
      void worker?.terminate();
      for (const p of pending.values()) p.reject(new Error('Library service closed.'));
      if (!stepParserPool) stepParsers.close();
    },
  };
}
