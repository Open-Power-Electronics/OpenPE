import path from 'node:path';
import { fileURLToPath } from 'node:url';
import homeManifest from '../resources/example-catalog/home-manifest.json' with { type: 'json' };
import { powerModelLock } from './generated/example-models-lock.mjs';
import reviewedLibraries from '../plugins/spice-simulation/resources/reviewed-libraries.json' with { type: 'json' };
import { readCachedModelLibrary, readProjectModelFile } from './project/model-files.mjs';
import { createTiModelStore } from './ti-models.mjs';

const bundled = new Map(
  Object.entries(powerModelLock.projects).map(([stem, model]) => [model.id, { stem, model }]),
);

export function createSimulationModelStore(
  dataDir,
  fetcher = fetch,
  examplesRoot = fileURLToPath(
    new URL(`../${homeManifest.sourceRoots.examples}/`, import.meta.url),
  ),
) {
  const ti = createTiModelStore(dataDir, fetcher);
  return async (id, signal) => {
    const vendor = reviewedLibraries.find((entry) => entry.id === id);
    if (vendor) {
      signal.throwIfAborted();
      const bytes = await readCachedModelLibrary(dataDir, vendor.file);
      signal.throwIfAborted();
      if (!bytes)
        throw new Error(
          `Missing verified SPICE library ${vendor.file}. Download the package again.`,
        );
      return bytes;
    }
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
