// Check every referenced model. Only explicit preparation writes project sidecars.
import { readExampleProject } from './read-example-project';
import { referenceExamples } from '../lib/reference-catalog';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Project } from '../lib/project';
import { homeExampleNativePath } from '../lib/home-examples';
import { buildSpiceDeck, defaultTransient } from '../plugins/spice-simulation/domain/spice';
import { simulationModelDefinitions } from '../lib/simulation-models';
import { createSimulationModelStore } from '../server/example-models.mjs';
import {
  prepareProjectModelFiles,
  verifyProjectModelBytes,
} from '../server/project-model-files.mjs';
import { verifyEmcFlybackModels } from './verify-emc-flyback-models';

// Resource preparation is a build operation, separate from live desktop data.
const dataDir = path.resolve('.openpe/example-model-preparation');
const download = createSimulationModelStore(dataDir);
const store = async (id: string, signal: AbortSignal) => {
  const model = simulationModelDefinitions.find((entry) => entry.id === id);
  if (!model) throw new Error('Unsupported simulation model identity.');
  // Shared build resources use pinned identity/hash names, independently of project paths.
  const directory = path.resolve('resources/example-catalog/simulation/models');
  const file = path.join(directory, `${id}-${model.sha256}.lib`);
  const existing = await readFile(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  signal.throwIfAborted();
  if (existing) return verifyProjectModelBytes(model, existing);
  const verified = verifyProjectModelBytes(model, await download(id, signal));
  await mkdir(directory, { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, verified, { flag: 'wx' });
    signal.throwIfAborted();
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  return verified;
};

export async function prepareReferenceModels(
  project: Project,
  exampleId: string,
  sidecars: boolean,
) {
  const deck = buildSpiceDeck(project.schematic, defaultTransient(project.schematic));
  const ids = new Set([...(deck.modelIds ?? []), ...(deck.modelId ? [deck.modelId] : [])]);
  if (
    ids.size !== project.simulationModels?.length ||
    project.simulationModels.some((model) => !ids.has(model.id))
  )
    throw new Error(`${exampleId}: the model references and compiled deck disagree.`);
  const signal = new AbortController().signal;
  for (const id of ids) await store(id, signal);
  if (sidecars) {
    const nativeFile = path.resolve(homeExampleNativePath(exampleId));
    await prepareProjectModelFiles(project, nativeFile, nativeFile, store, signal);
  }
  console.log(`${exampleId}: ${ids.size} verified separate model files.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2)
    throw new Error('Usage: node --import tsx scripts/download-example-models.ts');
  for (const entry of referenceExamples)
    await prepareReferenceModels(readExampleProject(entry.id), entry.id, true);
  await verifyEmcFlybackModels();
}
