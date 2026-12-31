import { libraryAssetFailure } from './asset-error.mjs';

// Keep ordinary JSON and original PDF downloads intact. Start a stream only
// for clients requesting progress and only when a file length is available.
export async function sendLibraryPreview(req, res, read, { download = false, localModel = false } = {}) {
  res.setHeader('Cache-Control', 'no-store');
  const control = new AbortController();
  res.once('close', () => control.abort());
  const progress = !download && req.get('accept')?.split(',').some(
    (type) => type.trim() === 'application/x-ndjson',
  );
  const report = (value) => {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) res.type('application/x-ndjson');
    res.write(JSON.stringify(value
      ? { type: 'progress', completed: value.completed, total: value.total }
      : { type: 'pending' }) + '\n');
  };
  try {
    const result = await read(control.signal, progress ? report : undefined);
    if (res.destroyed) return;
    // Datasheets use JSON null for an unavailable page. Only the local
    // model route can defer a download until the user shows Assembly.
    if (localModel && result === null) return res.status(204).end();
    if (res.headersSent) {
      // STEP already arrives as encoded JSON from the parser worker.
      res.write('{"type":"result","result":');
      res.write(result instanceof Uint8Array ? result : JSON.stringify(result));
      res.end('}\n');
    } else if (result instanceof Uint8Array) {
      res.type(download ? 'application/pdf' : 'application/json; charset=utf-8').send(result);
    } else res.json(result);
  } catch (error) {
    if (res.destroyed) return;
    const failure = libraryAssetFailure(error);
    if (res.headersSent) res.end(JSON.stringify({ type: 'error', ...failure }) + '\n');
    else res.status(422).json(failure);
  }
}
