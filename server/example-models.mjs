import path from 'node:path';
import { fileURLToPath } from 'node:url';
import homeManifest from '../resources/example-catalog/home-manifest.json' with { type: 'json' };
import { emcFlybackModelLock, powerModelLock } from './example-models-lock.mjs';
import { readProjectModelFile } from './project-model-files.mjs';
import { createTiModelStore } from './ti-models.mjs';

const bundled = new Map(
  [
    ...emcFlybackModelLock.models.map((model) => ['emc-flyback', model]),
    ...Object.entries(powerModelLock.projects),
  ].map(([stem, model]) => [model.id, { stem, model }]),
);

export function createSimulationModelStore(
  dataDir,
  fetcher = fetch,
  examplesRoot = fileURLToPath(new URL(`../${homeManifest.sourceRoots.examples}/`, import.meta.url)),
) {
  const ti = createTiModelStore(dataDir, fetcher);
  return async (id, signal) => {
    const entry = bundled.get(id);
    if (!entry) return ti(id, signal);
    const { stem, model } = entry;
    signal.throwIfAborted();
    const bytes = await readProjectModelFile(
      path.join(examplesRoot, stem, stem + '.kicad_pro'),
      model,
    );
    signal.throwIfAborted();
    if (!bytes) throw new Error(`Missing bundled model ${model.file}. Repair OpenPE.`);
    return bytes;
  };
}
