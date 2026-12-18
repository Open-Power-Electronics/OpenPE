import express from 'express';
import { renderDatasheetPage } from './datasheets.mjs';
import { libraryAssetFailure } from './library-asset-error.mjs';
import { isLibraryDatasheetSource } from './library-format.mjs';
import { catalogPdfUrl } from './catalog-pdf-url.mjs';
import { readCatalogBytes } from './online-library-fetch.mjs';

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
export function createLibraryDatasheetReader({ reference, fetcher, shutdown, textOnly = false }) {
  const cache = new Map();
  shutdown.addEventListener('abort', () => cache.clear(), { once: true });
  let active = 0;
  return async (input, requestSignal) => {
    if (!isPreviewRequest(input)) throw new Error('Invalid catalog PDF request.');
    const signal = AbortSignal.any([shutdown, requestSignal, AbortSignal.timeout(45_000)]);
    signal.throwIfAborted();
    if (active >= 2) throw new Error('Datasheet previews are busy. Try again shortly.');
    const { id, kind, source, page = 1, operation = 'page', query } = input;
    const key = JSON.stringify([kind, id, source]);
    active++;
    try {
      const saved = cache.get(key);
      let bytes = saved?.expires > Date.now() ? saved.bytes : undefined;
      if (bytes) {
        cache.delete(key);
        cache.set(key, saved);
      } else {
        cache.delete(key);
        const match = await reference(input, signal);
        signal.throwIfAborted();
        const url = match && catalogPdfUrl(match, source);
        if (!url) return null;
        bytes = await readCatalogBytes(
          'Datasheet',
          fetcher,
          url,
          { headers: { Accept: 'application/pdf' }, cache: 'no-store' },
          maximumPdfBytes,
          signal,
        );
        if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
          throw new Error('The catalog did not return a PDF.');
      }
      const image = !textOnly && (operation === 'page' || operation === 'thumbnail');
      const result =
        operation === 'download' && saved?.bytes === bytes
          ? null
          : await renderDatasheetPage(bytes, page, image, undefined, signal, {
              includeText: textOnly,
              operation,
              query: query?.trim(),
            });
      signal.throwIfAborted();
      if (!saved || saved.bytes !== bytes) {
        cache.set(key, { bytes, expires: Date.now() + 5 * 60_000 });
        while (cache.size > 2) cache.delete(cache.keys().next().value);
      }
      return operation === 'download' ? bytes : result;
    } catch (cause) {
      signal.throwIfAborted();
      throw new Error('Could not load the datasheet. Try again.', { cause });
    } finally {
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
    const control = new AbortController();
    res.once('close', () => control.abort());
    try {
      const preview = await libraries.datasheet(req.body, control.signal);
      if (!res.destroyed) {
        if (Buffer.isBuffer(preview)) res.type('application/pdf').send(preview);
        else res.json(preview);
      }
    } catch (error) {
      if (!res.destroyed) res.status(422).json(libraryAssetFailure(error));
    }
  });
}
