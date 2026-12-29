import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { assertContainedPath, canonicalDirectory } from './host-path.cjs';
import { Worker } from 'node:worker_threads';
import { datasheetRecord } from './generated/datasheet-format.mjs';
import homeManifest from '../resources/example-catalog/home-manifest.json' with { type: 'json' };

const exampleDirectories = new Map(
  [...homeManifest.examples, ...homeManifest.references].map(({ id, directory }) => [id, directory]),
);

function verify(bytes, record) {
  const expected = record.datasheet;
  if (
    bytes.length !== expected.bytes ||
    bytes.subarray(0, 5).toString() !== '%PDF-' ||
    createHash('sha256').update(bytes).digest('hex') !== expected.sha256
  )
    throw new Error(
      'The PDF differs from the reviewed datasheet revision. It was not used or replaced.',
    );
  return bytes;
}

async function localPdf(file, record) {
  let before;
  try {
    before = await lstat(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1 ||
    before.size !== record.datasheet.bytes
  )
    throw new Error('The local datasheet must be the reviewed regular PDF without links.');
  const rooted = await canonicalDirectory(path.dirname(file), {
    message: 'The local datasheet must be the reviewed regular PDF without links.',
  });
  await assertContainedPath(rooted, file, {
    message: 'The local datasheet must be the reviewed regular PDF without links.',
    kind: 'file',
  });
  const handle = await open(file, 'r');
  try {
    const bytes = Buffer.alloc(before.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = await handle.read(bytes, length, bytes.length - length, length);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    const after = await handle.stat(),
      current = await lstat(file);
    if (
      ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(
        (key) => before[key] !== after[key] || before[key] !== current[key],
      )
    )
      throw new Error('The datasheet changed while reading. Try again.');
    return verify(bytes.subarray(0, length), record);
  } finally {
    await handle.close();
  }
}

export async function fetchDatasheet(record, request, signal) {
  const source = new URL(record.datasheet.source_url);
  let url = source;
  for (let redirects = 0; redirects <= 3; redirects++) {
    signal.throwIfAborted();
    const prefix = source.hostname === 'www.ti.com' ? '/lit/' : '/resource/en/datasheet/';
    if (
      url.protocol !== 'https:' ||
      url.origin !== source.origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(prefix)
    )
      throw new Error('Datasheet redirects must stay within the pinned vendor literature origin.');
    const response = await request(url.href, { redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || redirects === 3) throw new Error('Invalid datasheet redirect.');
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body)
      throw new Error(`Datasheet download returned HTTP ${response.status}.`);
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > record.datasheet.bytes)
          throw new Error('Datasheet exceeds its reviewed byte count.');
        chunks.push(value);
      }
      return verify(Buffer.concat(chunks), record);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  throw new Error('Invalid datasheet redirect.');
}

/** The worker can initialize while a catalog transfer is still being validated. */
export function renderDatasheetPage(
  bytes, page, image, pageCount, signal,
  { includeText = true, operation = 'page', query = '' } = {},
) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./datasheet-worker.mjs', import.meta.url), {
      workerData: { page, image, pageCount, includeText, operation, query },
      execArgv: [],
      ...(includeText && operation !== 'attachment'
        ? {}
        : { resourceLimits: { maxOldGenerationSizeMb: 160 } }),
    });
    let settled = false;
    let response;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      error ? reject(error) : resolve(result);
    };
    const stop = (error) => {
      if (settled) return;
      void worker.terminate();
      finish(error);
    };
    const abort = () => stop(signal.reason ?? new Error('Datasheet read cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
    // The worker posts before PDF.js cleanup. Keep the preview slot and cancellation
    // active until the one-shot worker has released its resources.
    worker.once('message', (result) => {
      response = result;
    });
    worker.once('error', (error) => finish(error));
    worker.once('exit', (code) => {
      if (settled) return;
      if (code !== 0 || !response)
        return finish(new Error('The datasheet reader stopped before completing the page.'));
      if (response.error) finish(new Error(response.error));
      else finish(null, response);
    });
    if (signal.aborted) abort();
    // Transfer only a private copy. The verified source remains available for
    // other pages, downloads and reviewed documents.
    Promise.resolve(bytes).then((source) => {
      if (settled) return;
      const data = new Uint8Array(source);
      worker.postMessage(data, [data.buffer]);
    }).catch(stop);
  });
}

/** @param {{request?: typeof fetch, roots?: {examples?: string, project?: string}, render?: typeof renderDatasheetPage, resolveRecord?: typeof datasheetRecord}} [options] */
export function createDatasheetService({
  request = fetch,
  roots,
  render = renderDatasheetPage,
  resolveRecord = datasheetRecord,
} = {}) {
  const cache = new Map();
  const lifetime = new AbortController();
  async function read(exampleId, page, image, signal) {
    signal = AbortSignal.any([signal, lifetime.signal]);
    const record = resolveRecord(exampleId);
    if (!record || page > record.datasheet.page_count)
      throw new Error('Unknown datasheet or PDF page.');
    signal.throwIfAborted();
    let bytes = cache.get(record.example.id);
    if (!bytes) {
      const root = roots?.examples;
      const directory = exampleDirectories.get(record.example.id);
      if (root && !directory) throw new Error('Unknown example project.');
      bytes = root
        ? await localPdf(
            path.join(root, directory, 'datasheets', record.datasheet.filename),
            record,
          )
        : null;
      signal.throwIfAborted();
      bytes ??= await fetchDatasheet(record, request, signal);
      signal.throwIfAborted();
      cache.set(record.example.id, bytes);
      while (cache.size > 2) cache.delete(cache.keys().next().value);
    }
    const result = await render(bytes, page, image, record.datasheet.page_count, signal);
    signal.throwIfAborted();
    return { exampleId: record.example.id, document: record.datasheet, ...result };
  }
  return {
    close() {
      lifetime.abort(new Error('The datasheet service closed.'));
      cache.clear();
    },
    async page(input, signal) {
      if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Object.keys(input).some((key) => !['exampleId', 'page', 'image'].includes(key)) ||
        typeof input.exampleId !== 'string' ||
        !Number.isInteger(input.page) ||
        input.page < 1 ||
        (input.image !== undefined && typeof input.image !== 'boolean')
      )
        throw new Error('Choose a reviewed datasheet ID and one-based PDF page.');
      return read(input.exampleId, input.page, input.image ?? true, signal);
    },
  };
}

export function registerDatasheets(app, service) {
  app.post('/api/datasheets/page', async (req, res) => {
    const control = new AbortController();
    const closed = () => {
      if (!res.writableEnded) control.abort();
    };
    res.on('close', closed);
    try {
      const signal = AbortSignal.any([control.signal, AbortSignal.timeout(45000)]);
      const result = await service.page(req.body, signal);
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: String(error.message).slice(0, 1000) });
    } finally {
      res.off('close', closed);
    }
  });
}
