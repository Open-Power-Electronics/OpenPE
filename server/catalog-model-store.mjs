import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fetchModelResponse } from './model-download.mjs';
import models from '../resources/catalog-models-lock.json' with { type: 'json' };
import { decodeTiModel, downloadTiModelArchive } from './ti-models.mjs';

export async function readCatalogModel(id, directory, signal, fetcher = fetch, download = true) {
  const model = models.find((m) => m.id === id);
  if (!model) throw new Error('Unknown catalog model ' + id);
  if (model.bundled) {
    const bytes = await readFile(
      new URL('../resources/catalog-compact-models/' + model.file, import.meta.url),
      { signal },
    );
    if (createHash('sha256').update(bytes).digest('hex') !== model.modelSha256)
      throw new Error('Bundled catalog model integrity failure at ' + id);
    return bytes;
  }
  if (!directory) return null;
  const filename = path.join(directory, 'catalog-models', model.modelSha256 + '.lib');
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  try {
    const bytes = await readFile(filename, { signal });
    if (hash(bytes) !== model.modelSha256) throw new Error('Invalid cached catalog model ' + id);
    return bytes;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!download) return null;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  let bytes;
  if (model.archive)
    bytes = decodeTiModel(await downloadTiModelArchive(model.archive, bounded, fetcher), model);
  else {
    const source = new URL(model.source);
    let target = source,
      response;
    for (let redirect = 0; redirect < 5; redirect++) {
      if (
        target.origin !== source.origin ||
        target.protocol !== 'https:' ||
        target.username ||
        target.password
      )
        throw new Error(id + ' model redirect left its approved manufacturer origin.');
      response = await fetchModelResponse(
        fetcher,
        target.href,
        {
          signal: bounded,
          redirect: 'manual',
          credentials: 'omit',
          headers: { 'User-Agent': 'OpenPE model compatibility check' },
        },
        model.manufacturer,
      );
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error(id + ' model redirect is missing its target.');
      target = new URL(location, target);
    }
    if (!response?.ok || !response.body) {
      await response?.body?.cancel();
      throw new Error(id + ' model HTTP ' + response?.status);
    }
    const chunks = [];
    let size = 0;
    for await (const block of response.body) {
      size += block.length;
      if (size > 128 * 1024) throw new Error('Oversized catalog model');
      chunks.push(block);
    }
    bytes = Buffer.concat(chunks);
  }
  if (hash(bytes) !== model.modelSha256)
    throw new Error('Manufacturer model digest differs for ' + id);
  bounded.throwIfAborted();
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = filename + '.' + randomUUID();
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    bounded.throwIfAborted();
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return bytes;
}
