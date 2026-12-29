import { createHash } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from '../../../server/atomic-write.mjs';
import {
  assertCanonicalParent,
  assertContainedPath,
  canonicalDirectory,
} from '../../../server/host-path.cjs';
import { controllerModelSources } from '../../../server/generated/reference-model-format.mjs';
import { simulationModelDefinitions } from '../../../server/generated/simulation-model-format.mjs';
import reviewedLibraries from '../resources/reviewed-libraries.json' with { type: 'json' };
import {
  modelByteLimit,
  importedModelPath,
  inspectSpiceModelLibrary,
} from './spice-model-declarations.cjs';
import { inspectModelPackage } from './model-import.mjs';

const message = 'Use a regular SPICE library file without links.';
const indexName = 'spice-model-library.json';
const indexLimit = 512;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const reviewed = new Map(
  simulationModelDefinitions
    .filter((model) => controllerModelSources.some(({ id }) => id === model.id))
    .map((model) => [model.file, { source: 'ti', hash: model.sha256 }]),
);

for (const { file, source, sha256 } of reviewedLibraries)
  reviewed.set(file, { source, hash: sha256 });

// Only canonical library references can resolve private bytes. The local index
// is a list of names for the picker, never an authorization or a solver lock.
const identity = (file) => reviewed.get(file) ?? importedModelPath(file);
const cacheRoot = (dataDir, source) => path.join(dataDir, `${source}-model-imports`);

async function readFileInside(directory, relative, limit) {
  try {
    const root = await canonicalDirectory(directory, { message });
    const full = await assertContainedPath(root, path.join(root.canonical, relative), {
      message,
      kind: 'file',
    });
    const handle = await open(full, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || !info.size || info.size > limit)
        throw new Error('Empty or oversized SPICE library data.');
      const bytes = Buffer.alloc(info.size + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      await assertContainedPath(root, full, { message, kind: 'file' });
      if (length !== info.size) throw new Error('The local SPICE library changed. Try again.');
      return bytes.subarray(0, length);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function verifyModelLibrary(file, bytes) {
  if (
    !bytes.length ||
    bytes.length > modelByteLimit(file) ||
    digest(bytes) !== identity(file)?.hash
  )
    throw new Error(
      `The SPICE model file ${path.posix.basename(file)} has changed. Restore its original bytes.`,
    );
  return bytes;
}

export async function readImportedModel(file, directory) {
  if (!importedModelPath(file)) return null;
  const bytes = await readFileInside(directory, file, modelByteLimit(file));
  return bytes && verifyModelLibrary(file, bytes);
}

export async function readCachedModelLibrary(dataDir, file) {
  const match = identity(file);
  if (!match) return null;
  const bytes = await readFileInside(
    cacheRoot(dataDir, match.source),
    `${match.hash}.lib`,
    modelByteLimit(file),
  );
  return bytes && verifyModelLibrary(file, bytes);
}

async function stage(dataDir, { path: file, bytes }, signal) {
  verifyModelLibrary(file, bytes);
  const { source, hash } = identity(file);
  const directory = cacheRoot(dataDir, source);
  signal.throwIfAborted();
  await mkdir(directory, { recursive: true });
  if (await readCachedModelLibrary(dataDir, file)) return;
  const root = await canonicalDirectory(directory, { message });
  const target = path.join(root.canonical, `${hash}.lib`);
  await atomicWrite(
    target,
    bytes,
    async () => {
      signal.throwIfAborted();
      await assertContainedPath(root, target, { message, kind: 'file', allowMissing: true });
      await readCachedModelLibrary(dataDir, file);
      signal.throwIfAborted();
    },
    { parentCanonical: root.canonical, message },
  );
}

export function createModelLibrary(dataDir) {
  let pending = Promise.resolve();
  async function list() {
    const bytes = await readFileInside(dataDir, indexName, 128 * 1024);
    if (!bytes) return [];
    let files;
    try {
      files = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new Error('The local SPICE model index is damaged.');
    }
    if (
      !Array.isArray(files) ||
      files.length > indexLimit ||
      new Set(files).size !== files.length ||
      files.some((file) => !identity(file))
    )
      throw new Error('Invalid local SPICE model index.');
    return files;
  }
  // Serialize publication across project grants. A cancelled download can leave
  // verified bytes in cache but cannot publish a partially inspected package.
  function add(entries, signal, check) {
    const write = pending.then(async () => {
      await check();
      const previous = await list();
      for (const entry of entries) await stage(dataDir, entry, signal);
      const files = [...new Set([...entries.map((entry) => entry.path), ...previous])].slice(
        0,
        indexLimit,
      );
      const root = await canonicalDirectory(dataDir, { message });
      const target = path.join(root.canonical, indexName);
      await atomicWrite(target, JSON.stringify(files), async () => {
        await assertContainedPath(root, target, { message, kind: 'file', allowMissing: true });
        if (JSON.stringify(await list()) !== JSON.stringify(previous))
          throw new Error('The local SPICE model index changed. Try again.');
        await assertCanonicalParent(dataDir, root.canonical, message);
        await check();
      });
      return { libraries: entries.map(({ path, models, issues }) => ({ path, models, issues })) };
    });
    pending = write.catch(() => {});
    return write;
  }
  async function prepareFile(filename, bytes, signal, check) {
    // A verified library retains its canonical identity even after a rename.
    const hash = digest(bytes);
    const file = [...reviewed].find(([, model]) => model.hash === hash)?.[0];
    // Keep a portable leaf for native filenames outside the managed ASCII set.
    const stem = path
      .parse(filename)
      .name.replace(/[^A-Za-z0-9_.-]+/g, '_')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 96);
    const entry = file
      ? { path: file, bytes, ...inspectSpiceModelLibrary(bytes, file) }
      : (await inspectModelPackage('local', `${stem || 'model'}.lib`, bytes, signal))[0];
    await check();
    await stage(dataDir, entry, signal);
    return { path: entry.path, models: entry.models, issues: entry.issues };
  }
  return { list, add, prepareFile };
}
