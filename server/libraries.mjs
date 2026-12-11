import { Worker } from 'node:worker_threads';
import { mkdir, readFile, writeFile, rename, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exampleFootprintDetail, exampleModelBytes } from './example-footprints.mjs';
import { appendEmcFootprintModels } from './emc-flyback-assets.mjs';
import { createNextPcbLibrary } from './nextpcb-library.mjs';
import { createJlcpcbLibrary } from './jlcpcb-library.mjs';
import { LibraryAssetUnavailable } from './library-asset-error.mjs';
import { createLibraryDatasheetReader } from './library-datasheets.mjs';
import { isLibraryPriceRequest, kiCadPricePart, readLcscPrices } from './library-prices.mjs';
import { CatalogHttpError } from './online-library-fetch.mjs';
import {
  footprintPadCount,
  isOnlineLibrary,
  librarySources,
  onlineFootprintLibrary,
  propertyValue,
  symbolPinCount,
} from './library-format.mjs';
import {
  officialModelRelativePath,
  validateOfficialModelPath,
} from './library-model-reference.mjs';

const LIBRARY_VERSION = '10.0.0';
const statusBatchSize = 16;

async function readOnlineStatusPage(adapter, message, signal) {
  const offset = message.offset ?? 0;
  const read = (offset, scanLimit) => adapter.request({ ...message, offset, scanLimit, signal });
  const first = await read(offset, statusBatchSize);
  const cursor = first.nextOffset;
  if (cursor === null || cursor - offset >= statusBatchSize) return first;
  const second = await read(cursor, statusBatchSize - (cursor - offset));
  const seen = new Set(first.entries.map((entry) => entry.id));
  return {
    ...second,
    entries: [...first.entries, ...second.entries.filter((entry) => !seen.has(entry.id))],
  };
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
  result,
  check,
  signal,
  checkSignal,
  onProgress,
  requireComplete = false,
) {
  const entries = [...result.entries];
  const unchecked = [];
  let nextIndex = 0;
  let completed = 0;
  signal.throwIfAborted();
  const report = () => onProgress?.({ completed, total: entries.length });
  if (entries.length) report();
  for (const [index, entry] of entries.entries()) {
    if (entry.footprintPreview) {
      completed++;
      report();
    } else unchecked.push(index);
  }
  await Promise.all(
    Array.from({ length: Math.min(requireComplete ? 1 : 4, unchecked.length) }, async () => {
      while (nextIndex < unchecked.length && !checkSignal.aborted) {
        signal.throwIfAborted();
        const index = unchecked[nextIndex++];
        const entry = entries[index];
        let footprintPreview;
        try {
          footprintPreview = await check(entry, checkSignal);
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof LibraryAssetUnavailable) footprintPreview = 'unavailable';
          else if (requireComplete)
            throw new Error(`${entry.id} — ${error.message}`, { cause: error });
        }
        if (!checkSignal.aborted && footprintPreview) {
          entries[index] = { ...entry, footprintPreview };
          completed++;
          report();
        }
      }
    }),
  );
  signal.throwIfAborted();
  return { ...result, entries };
}

// Keep the parser warm between serialized board requests without retaining an
// unbounded WASM heap or occupying the chooser's second conversion slot.
export function createStepParserPool({
  createWorker = () =>
    new Worker(new URL('./step-worker.mjs', import.meta.url), {
      execArgv: [],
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
  function acquire() {
    const available = [...parsers].find((parser) => !parser.pending);
    if (available) return available;
    if (parsers.size >= 2) throw new Error('Two 3D previews are loading. Try again shortly.');
    const parser = {
      worker: createWorker(),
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
  return {
    run(bytes, signal) {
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
          else {
            parser.idleTimer = setTimeout(() => retire(parser), idleMs);
            parser.idleTimer.unref?.();
          }
          error ? reject(error) : resolve({ meshes: result.meshes });
        };
        const abort = () => finish(new Error('Preview cancelled.'));
        const timer = setTimeout(() => finish(new Error('3D preview timed out.')), timeoutMs);
        parser.pending = { requestId, finish };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) return abort();
        try {
          parser.worker.postMessage({ requestId, bytes });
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

/** @param {{root?: string, dataDir?: string, allowModelDownloads?: boolean,
 * stepParserPool?: ReturnType<typeof createStepParserPool>, nextpcbFetcher?: typeof fetch,
 * modelFetcher?: typeof fetch, jlcpcbFetcher?: typeof fetch, priceFetcher?: typeof fetch,
 * datasheetFetcher?: typeof fetch}} options */
export function createLibraryService({
  root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../resources/kicad',
    LIBRARY_VERSION,
  ),
  dataDir,
  allowModelDownloads = true,
  stepParserPool,
  nextpcbFetcher,
  jlcpcbFetcher,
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
  const stepParsers = stepParserPool ?? createStepParserPool();
  const shutdown = new AbortController();
  const nextpcb = createNextPcbLibrary({ fetcher: nextpcbFetcher });
  const jlcpcb = createJlcpcbLibrary({ fetcher: jlcpcbFetcher, allowModelDownloads });
  const online = { NextPCB: nextpcb, JLCPCB: jlcpcb };
  const datasheet = createLibraryDatasheetReader({
    shutdown: shutdown.signal,
    fetcher: datasheetFetcher,
    async reference({ id, kind, source }, signal) {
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
  /** @param {{signal?: AbortSignal, onProgress?: (progress: {completed: number, total: number}) => void, [key: string]: any}} input */
  function request({ signal, onProgress, ...message }) {
    if (closed) return Promise.reject(new Error('Library service closed.'));
    if (message.includeAssetStatus && (message.action !== 'search' || message.kind !== 'symbols'))
      return Promise.reject(new Error('Asset status applies only to symbol searches.'));
    const { terminalCount, matchFootprintPads, requireModel } = message;
    const filtered = terminalCount !== undefined || matchFootprintPads || requireModel;
    if (
      (terminalCount !== undefined && (!Number.isSafeInteger(terminalCount) || terminalCount < 0)) ||
      (matchFootprintPads && message.kind !== 'symbols') ||
      (requireModel && message.kind !== 'footprints') ||
      (filtered &&
        (message.action !== 'search' || !['symbols', 'footprints'].includes(message.kind)))
    )
      return Promise.reject(new Error('Invalid library count or model filter.'));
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
    if (provider && filtered) return searchFiltered(message, provider, signal, onProgress);
    if (!provider && (filtered || message.includeAssetStatus))
      return searchLocalChecked(message, filtered, signal, onProgress);
    if (message.includeAssetStatus) {
      const statusSignal = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
      const adapter = online[provider];
      const isJlcpcb = provider === 'JLCPCB';
      return readOnlineStatusPage(adapter, message, statusSignal).then((result) =>
        withAssetStatus(
          result,
          async ({ id }, signal) => {
            if (isJlcpcb) return jlcpcb.assetStatus(id, signal);
            const detail = await adapter.request({ action: 'detail', kind: 'symbols', id, signal });
            return detail.footprintPreview;
          },
          statusSignal,
          isJlcpcb ? statusSignal : AbortSignal.any([statusSignal, AbortSignal.timeout(10_000)]),
          onProgress,
          isJlcpcb,
        ),
      );
    }
    if (provider) return online[provider].request({ ...message, signal });
    if (message.action === 'detail' && message.kind === 'footprints')
      return readLocalFootprint(message, signal);
    return workerRequest(message, signal);
  }
  async function searchLocalChecked(message, filtered, signal, onProgress) {
    const requestSignal = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
    const result = await workerRequest(message, requestSignal, filtered ? onProgress : undefined);
    const entries = result.entries.slice(0, statusBatchSize);
    const next = (message.offset ?? 0) + entries.length;
    const page = {
      ...result,
      entries,
      nextOffset: entries.length && next < result.total ? next : null,
    };
    if (!message.includeAssetStatus) return page;
    const checkedFootprints = new Map();
    return withAssetStatus(
      page,
      async ({ footprint }, signal) => {
        const id = footprint?.trim();
        if (!id) return 'unavailable';
        if (!checkedFootprints.has(id))
          checkedFootprints.set(
            id,
            readLocalFootprint({ action: 'detail', kind: 'footprints', id }, signal),
          );
        const detail = await checkedFootprints.get(id);
        return detail.models.length ? '2d-and-3d' : '2d';
      },
      requestSignal,
      requestSignal,
      filtered ? undefined : onProgress,
    );
  }
  async function searchFiltered(message, provider, signal, onProgress) {
    const { kind, terminalCount, matchFootprintPads, requireModel, includeAssetStatus } = message;
    const adapter = online[provider];
    const isJlcpcb = provider === 'JLCPCB';
    const requestSignal = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]);
    const result = await readOnlineStatusPage(adapter, message, requestSignal);
    const readDetail = (kind, id, signal) => request({ action: 'detail', kind, id, signal });
    const symbols = new Map();
    const footprints = new Map();
    const readFootprint = (id, signal) => {
      if (!footprints.has(id)) footprints.set(id, readDetail('footprints', id, signal));
      return footprints.get(id);
    };
    const checkSignal = AbortSignal.any([requestSignal, AbortSignal.timeout(20_000)]);
    const filtered = await filterCatalogPage(
      result,
      async ({ id }, signal) => {
        if (kind === 'footprints') {
          const { footprint, models } = await readFootprint(id, signal);
          return (
            (terminalCount === undefined || terminalCount === footprintPadCount(footprint)) &&
            (!requireModel || models.length > 0)
          );
        }
        const detail = await readDetail('symbols', id, signal);
        if (detail.error) return false;
        const count = symbolPinCount(detail.symbol);
        if (terminalCount !== undefined && terminalCount !== count) return false;
        if (matchFootprintPads) {
          const linked = propertyValue(detail.symbol, 'Footprint').trim();
          if (!linked) return false;
          const { footprint } = await readFootprint(linked, signal);
          if (footprintPadCount(footprint) !== count) return false;
        }
        if (includeAssetStatus && !isJlcpcb) symbols.set(id, detail.footprintPreview);
        return true;
      },
      checkSignal,
      isJlcpcb ? 1 : 4,
      onProgress,
    );
    if (!includeAssetStatus) return filtered;
    return withAssetStatus(
      filtered,
      ({ id }, signal) => (isJlcpcb ? jlcpcb.assetStatus(id, signal) : symbols.get(id)),
      requestSignal,
      checkSignal,
      undefined,
      isJlcpcb,
    );
  }
  async function readLocalFootprint(message, signal) {
    const example = await exampleFootprintDetail(message.id);
    signal?.throwIfAborted();
    return appendEmcFootprintModels(message.id, example ?? (await workerRequest(message, signal)));
  }
  async function catalogPart(id, kind, catalog, signal) {
    if (catalog) return online[catalog].pricingPart(id, signal);
    const detail = await request({ action: 'detail', kind, id, signal });
    if (detail.symbol) return kiCadPricePart(detail);
  }
  /** @returns {Promise<import('../lib/library').LibraryPrice>} */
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
    const { id, kind, source } = input;
    priceJobs++;
    try {
      const catalog = onlineFootprintLibrary(id);
      if (source === 'huaqiu' && catalog === 'NextPCB') {
        const quote = await nextpcb.price(id, signal);
        signal.throwIfAborted();
        return { source, ...quote };
      }
      const part = await catalogPart(id, kind, catalog, signal);
      signal.throwIfAborted();
      let offers = [];
      if (part?.mpn) {
        if (source === 'lcsc') offers = await readLcscPrices(priceFetcher, part, signal);
        else offers = await nextpcb.searchPrices(part, signal);
      }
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
      worker = new Worker(new URL('./library-worker.mjs', import.meta.url), {
        workerData: { root },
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
  async function modelBytes(relative) {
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
    if (!allowModelDownloads || !cache)
      throw new Error('Prepare the bundled KiCad 3D models before previewing this package.');
    if (!downloads.has(relative))
      downloads.set(
        relative,
        (async () => {
          const url = `https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/${LIBRARY_VERSION}/${relative.split('/').map(encodeURIComponent).join('/')}`;
          const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(60000)]);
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
          const chunks = [];
          let length = 0;
          for await (const chunk of response.body) {
            length += chunk.length;
            if (length > 30_000_000) throw new LibraryAssetUnavailable('Model exceeds 30 MB.');
            chunks.push(chunk);
          }
          const bytes = Buffer.concat(chunks);
          if (!bytes.subarray(0, 100).toString().includes('ISO-10303-21'))
            throw new LibraryAssetUnavailable('The download is not a STEP model.');
          const dest = path.join(cache, relative);
          await mkdir(path.dirname(dest), { recursive: true });
          await writeFile(dest + '.tmp', bytes);
          await rename(dest + '.tmp', dest);
          return bytes;
        })().finally(() => downloads.delete(relative)),
      );
    return downloads.get(relative);
  }
  async function componentModelBytes(id, index, signal) {
    signal?.throwIfAborted();
    const detail = await request({ action: 'detail', kind: 'footprints', id, signal });
    const model = detail.models[index];
    if (!model) throw new Error('No model is assigned to this footprint.');
    if (id.startsWith('JLCPCB:')) return jlcpcb.modelBytes(model.path, signal);
    if (id.startsWith('NextPCB:') && allowModelDownloads) {
      const vendor = await nextpcb.modelBytes(id, index, signal);
      if (vendor) return vendor;
    }
    const relative = model.path
      .replace(/^\$\{KICAD\d+_3DMODEL_DIR\}\//, '')
      .replace(/^\$\{KIPRJMOD\}\/(?:(?:footprints\/)?models|footprints)\//, '')
      .replace(/\.wrl$/i, '.step');
    const bytes = (await exampleModelBytes(id, relative)) ?? (await modelBytes(relative));
    signal?.throwIfAborted();
    return bytes;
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
    async model(id, index, signal) {
      if (closed || signal?.aborted) throw new Error('Preview cancelled.');
      if (modelJobs >= 2) throw new Error('Two 3D previews are loading. Try again shortly.');
      modelJobs++;
      try {
        const detail = await request({ action: 'detail', kind: 'footprints', id, signal });
        const model = detail.models[index];
        if (!model) throw new LibraryAssetUnavailable('No model is assigned to this footprint.');
        const bytes = await componentModelBytes(id, index, signal);
        if (signal?.aborted || closed) throw new Error('Preview cancelled.');
        return { ...(await stepParsers.run(bytes, signal)), model };
      } catch (error) {
        if (error instanceof CatalogHttpError && error.status === 404)
          throw new LibraryAssetUnavailable(error.message);
        throw error;
      } finally {
        modelJobs--;
      }
    },
    close() {
      closed = true;
      shutdown.abort();
      for (const library of Object.values(online)) library.close();
      void worker?.terminate();
      for (const p of pending.values()) p.reject(new Error('Library service closed.'));
      if (!stepParserPool) stepParsers.close();
    },
  };
}
