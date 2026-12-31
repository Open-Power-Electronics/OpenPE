import express from 'express';
import { renderDatasheetPage } from '../datasheets.mjs';
import { sendLibraryPreview } from './preview-response.mjs';
import { isLibraryDatasheetSource } from '../generated/library-format.mjs';
import { catalogPdfUrl } from './catalog-pdf-url.mjs';
import { readCatalogBytes, shareCatalogRead } from './online-fetch.mjs';

const maximumPdfBytes = 32 * 1024 * 1024;

function isPreviewRequest(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    typeof input.id !== 'string' ||
    input.id.length > 500 ||
    !/^[^:\u0000-\u001f\u007f]+:[^\u0000-\u001f\u007f]+$/.test(input.id) ||
    !['symbols', 'footprints'].includes(input.kind) ||
    !isLibraryDatasheetSource(input.id, input.kind, input.source)
  )
    return false;
  const keys = Object.keys(input).sort().join(',');
  if (input.operation === 'outline' || input.operation === 'download')
    return keys === 'id,kind,operation,source';
  if (!Number.isInteger(input.page) || input.page < 1 || input.page > 10_000) return false;
  if (input.operation === 'thumbnail') return keys === 'id,kind,operation,page,source';
  if (input.operation === 'search')
    return (
      keys === 'id,kind,operation,page,query,source' &&
      typeof input.query === 'string' &&
      input.query.trim().length > 0 &&
      input.query.length <= 160 &&
      !/[\u0000-\u001f\u007f]/.test(input.query)
    );
  return keys === 'id,kind,page,source';
}

/** Preview data is private to this service and scoped to the resolved catalog ID. */
export function createLibraryDatasheetReader({ reference, fetcher, shutdown }) {
  const cache = new Map();
  const references = new Map();
  const downloads = new Map();
  shutdown.addEventListener('abort', () => cache.clear(), { once: true });
  async function download(url, signal, onProgress) {
    const bytes = await readCatalogBytes(
      'Datasheet',
      fetcher,
      url,
      { headers: { Accept: 'application/pdf' }, cache: 'no-store' },
      maximumPdfBytes,
      signal,
      { onProgress, retryStall: 'pdf' },
    );
    if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
      throw new Error('The catalog did not return a PDF.');
    return bytes;
  }
  let active = 0;
  return async (input, requestSignal, onProgress) => {
    if (!isPreviewRequest(input)) throw new Error('Invalid catalog PDF request.');
    const done = new AbortController();
    const signal = AbortSignal.any([shutdown, requestSignal, done.signal, AbortSignal.timeout(45_000)]);
    signal.throwIfAborted();
    if (active >= 2) throw new Error('Datasheet previews are busy. Try again shortly.');
    const { id, kind, source, page = 1, operation = 'page', query } = input;
    const key = JSON.stringify([kind, id, source]);
    active++;
    try {
      const saved = cache.get(key);
      let document = saved?.expires > Date.now() ? saved.bytes : undefined;
      if (document) {
        cache.delete(key);
        cache.set(key, saved);
      } else {
        cache.delete(key);
        // Join a transfer without spending another single-use catalog locator.
        // Resolve the identity before starting the one-shot PDF worker.
        let url;
        if (!downloads.has(key)) {
          const match = await shareCatalogRead(references, key, signal, (work) => reference(input, work));
          url = match && catalogPdfUrl(match, source);
          if (!url) return null;
        }
        signal.throwIfAborted();
        document = shareCatalogRead(
          downloads, key, signal, (work, notify) => download(url, work, notify), onProgress,
        );
      }
      const image = operation === 'page' || operation === 'thumbnail';
      const [bytes, result] = await Promise.all([
        document,
        operation === 'download' && saved?.bytes === document
          ? null
          : renderDatasheetPage(document, page, image, undefined, signal, {
              includeText: false,
              operation,
              query: query?.trim(),
            }),
      ]);
      signal.throwIfAborted();
      if (!saved || saved.bytes !== bytes) {
        cache.set(key, { bytes, expires: Date.now() + 5 * 60_000 });
        while (cache.size > 2) cache.delete(cache.keys().next().value);
      }
      return operation === 'download' ? bytes : result;
    } catch {
      throw new Error('Could not load the datasheet. Try again.');
    } finally {
      done.abort();
      active--;
    }
  };
}

export function registerLibraryDatasheetPreview(app, route, libraries) {
  app.post(route, express.json({ limit: '2kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isPreviewRequest(req.body))
      return res
        .status(400)
        .json({ error: 'Send a component ID, library kind, PDF source and page.' });
    return sendLibraryPreview(
      req, res,
      (signal, report) => libraries.datasheet(req.body, signal, report),
      { download: req.body.operation === 'download' },
    );
  });
}
