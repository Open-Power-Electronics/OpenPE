import { copyNativeExample, exampleNativeFiles } from './example-copy';
import { inflateHomeBytes } from './home-bytes';
import { loaders } from './home-project-data/loaders.mjs';
import type { HomeExampleId } from './home-examples';
import type { LoadingProgress } from './loading-progress';

/** Literal imports select one native pack without exposing paths to callers. */
export async function openBrowserExample(
  id: HomeExampleId,
  mapIdentifier?: (sourceId: string) => string,
  onProgress?: (progress?: LoadingProgress) => void,
) {
  const load = loaders.get(id);
  if (!load) throw new Error('Unknown example project.');
  const { default: data } = await load();
  if (data.id !== id) throw new Error('Invalid bundled example.');
  const raw = await inflateHomeBytes(data, onProgress);
  onProgress?.();
  let offset = 0;
  const files = data.files.map(({ name, length }: { name: string; length: number }) => {
    if (!Number.isSafeInteger(length) || length < 0 || length > raw.length - offset)
      throw new Error('Invalid bundled example file.');
    const bytes = raw.subarray(offset, offset + length);
    offset += length;
    return { name, bytes };
  });
  if (offset !== raw.length) throw new Error('Unexpected bundled example data.');
  return copyNativeExample(
    exampleNativeFiles({ entry: data.entry, files }),
    mapIdentifier,
    data.provenance,
    'admission',
  );
}
