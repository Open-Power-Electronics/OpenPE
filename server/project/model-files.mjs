import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, realpath, open, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  simulationModelDefinitions,
  validateSimulationModels,
} from '../generated/simulation-model-format.mjs';
import { projectBoundModels } from '../generated/project-format.mjs';
import { readCachedTiModel } from '../ti-models.mjs';
import {
  readCachedModelLibrary,
  readImportedModel,
  verifyModelLibrary,
} from '../../plugins/spice-simulation/host/model-library.mjs';
import reviewedLibraries from '../../plugins/spice-simulation/resources/reviewed-libraries.json' with { type: 'json' };
import {
  importedModelPath,
  modelByteLimit,
} from '../../plugins/spice-simulation/host/spice-model-declarations.cjs';
export { readCachedModelLibrary };

const vendorLibraries = new Map(reviewedLibraries.map((entry) => [entry.file, entry]));
const maxProjectBytes = (file) => (vendorLibraries.has(file) ? modelByteLimit(file) : 128 * 1024);

export function verifyProjectModelBytes(model, bytes) {
  validateSimulationModels([model]);
  if (
    !bytes.length ||
    bytes.length > maxProjectBytes(model.file) ||
    createHash('sha256').update(bytes).digest('hex') !== model.sha256
  )
    throw new Error(
      `Simulation model ${model.id} failed its integrity check. Download the verified model again.`,
    );
  return bytes;
}
async function modelPath(projectFile, model, create) {
  validateSimulationModels([model]);
  if (!projectFile) return null;
  const root = await realpath(path.dirname(path.resolve(projectFile)));
  let directory = root;
  for (const component of model.file.split('/').slice(0, -1)) {
    directory = path.join(directory, component);
    if (create)
      await mkdir(directory).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
    const info = await lstat(directory).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!info) return null;
    const resolved = await realpath(directory);
    const normalize = (file) => (process.platform === 'win32' ? file.toLowerCase() : file);
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      normalize(resolved) !== normalize(directory)
    )
      throw new Error(
        'The shared project model folder must be a real directory beside the project file.',
      );
  }
  const file = path.join(directory, path.basename(model.file));
  const existing = await lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing && (!existing.isFile() || existing.isSymbolicLink()))
    throw new Error(
      'A referenced simulation model must be a regular file in the project model folder.',
    );
  return { file, existing };
}
export async function readProjectModelFile(projectFile, model) {
  const target = await modelPath(projectFile, model, false);
  if (!target?.existing) return null;
  const limit = maxProjectBytes(model.file);
  const oversized = () => new Error(`A simulation model file exceeds ${limit / 1024} KB.`);
  if (target.existing.size > limit) throw oversized();
  const handle = await open(target.file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Choose a regular simulation model file.');
    if (info.size > limit) throw oversized();
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const chunk = await handle.read(bytes, size, bytes.length - size, null);
      if (!chunk.bytesRead) break;
      size += chunk.bytesRead;
    }
    if (size !== info.size) throw new Error('The simulation model file changed while reading.');
    return verifyProjectModelBytes(model, bytes.subarray(0, size));
  } finally {
    await handle.close();
  }
}
export async function writeProjectModelFile(projectFile, model, bytes) {
  verifyProjectModelBytes(model, bytes);
  if (!projectFile) return;
  const existing = await readProjectModelFile(projectFile, model);
  if (existing) return;
  const target = await modelPath(projectFile, model, true);
  const temporary = `${target.file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await modelPath(projectFile, model, false);
    await rename(temporary, target.file);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
export async function prepareProjectModelFiles(project, destination, sourceFile, store, signal) {
  validateSimulationModels(project.simulationModels);
  for (const model of project.simulationModels ?? []) {
    signal.throwIfAborted();
    const sourceBytes = await readProjectModelFile(sourceFile, model);
    const bytes =
      sourceBytes ??
      (await readProjectModelFile(destination, model)) ??
      (await store(model.id, signal));
    signal.throwIfAborted();
    await writeProjectModelFile(destination, model, bytes);
  }
}

/** Carry explicit SPICE library bindings through native Save without adding run references. */
export async function prepareBoundModelFiles(project, bundle, destination, sourceFile, dataDir) {
  const existing = new Map(bundle.files.map((entry) => [entry.name.toLowerCase(), entry]));
  const { reviewedIds, libraries } = projectBoundModels(project);
  for (const file of libraries) {
    const vendor = vendorLibraries.get(file);
    if (vendor) reviewedIds.add(vendor.id);
  }
  for (const id of reviewedIds) {
    const model = simulationModelDefinitions.find((entry) => entry.id === id);
    const entry = existing.get(model.file.toLowerCase());
    const vendor = vendorLibraries.has(model.file);
    if (entry) {
      if (vendor)
        verifyProjectModelBytes(model, Buffer.from(entry.source, entry.encoding ?? 'utf8'));
      continue;
    }
    const bytes =
      (await readProjectModelFile(destination, model)) ??
      (sourceFile !== destination ? await readProjectModelFile(sourceFile, model) : null) ??
      (await readCachedModelLibrary(dataDir, model.file)) ??
      (vendor ? null : await readCachedTiModel(dataDir, id));
    if (vendor && !bytes)
      throw new Error(`Missing verified SPICE library ${model.file}. Download the package again.`);
    if (bytes)
      bundle.files.push({ name: model.file, source: bytes.toString('latin1'), encoding: 'latin1' });
  }
  for (const file of libraries) {
    if (!importedModelPath(file)) continue;
    const entry = existing.get(file.toLowerCase());
    const current = await readImportedModel(file, path.dirname(destination));
    if (entry) {
      verifyModelLibrary(file, Buffer.from(entry.source, entry.encoding ?? 'utf8'));
      continue;
    }
    const bytes =
      current ??
      (sourceFile && sourceFile !== destination
        ? await readImportedModel(file, path.dirname(sourceFile))
        : null) ??
      (await readCachedModelLibrary(dataDir, file));
    if (!bytes)
      throw new Error(
        `The SPICE library ${path.posix.basename(file)} is missing. Download the package again before saving.`,
      );
    bundle.files.push({ name: file, source: bytes.toString('latin1'), encoding: 'latin1' });
  }
}
