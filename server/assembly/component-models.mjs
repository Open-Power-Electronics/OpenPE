import path from 'node:path';
import { createHash } from 'node:crypto';
import { lstat, realpath, mkdir, open } from 'node:fs/promises';
import { atomicWrite } from '../atomic-write.mjs';
import { logicalSuffixOfCanonical } from '../host-path.cjs';
import {
  footprintModels,
  parseProject,
  projectFootprintSource,
  projectPackageModelPaths,
} from '../generated/project-format.mjs';
import { children, onlineFootprintLibrary, quote, val } from '../generated/library-format.mjs';
import { isOmittableJlcpcbStep } from '../library/jlcpcb.mjs';
import { LibraryAssetUnavailable } from '../library/asset-error.mjs';
import { CatalogHttpError } from '../library/online-fetch.mjs';
import { portableExampleModelBytes } from '../example-footprints.mjs';
import { componentStepGeometry } from '../model-cad-kernel.mjs';
import { componentStepNamePattern } from '../generated/component-step-format.mjs';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const local = /^\$\{KIPRJMOD\}\/models\/(?:[A-Za-z0-9][A-Za-z0-9_-]{0,47}-)?([a-f0-9]{64})\.step$/;
const relative = /^\$\{KIPRJMOD\}\/((?:[\w .()+,-]+\/)*[\w .()+,-]+\.(?:step|stp))$/i;
async function bytesAt(file) {
  const before = await lstat(file);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink > 1 ||
    before.size > 32 * 1024 * 1024 ||
    !logicalSuffixOfCanonical(path.resolve(file), await realpath(file))
  )
    throw new Error('Choose a regular STEP file up to 32 MiB without links.');
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(before.size + 1, 32 * 1024 * 1024 + 1));
    let length = 0;
    while (length < buffer.length) {
      const read = await handle.read(buffer, length, buffer.length - length, length);
      if (!read.bytesRead) break;
      length += read.bytesRead;
    }
    if (length > 32 * 1024 * 1024) throw new Error('The STEP file exceeds 32 MiB.');
    const bytes = buffer.subarray(0, length);
    const after = await handle.stat(),
      current = await lstat(file);
    if (
      ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(
        (k) => before[k] !== after[k] || before[k] !== current[k],
      ) ||
      bytes.length !== before.size
    )
      throw new Error('The STEP file changed while reading.');
    if (!/^\s*ISO-10303-21;/i.test(bytes.subarray(0, 128).toString()))
      throw new Error('The selected file is not STEP data.');
    return bytes;
  } finally {
    await handle.close();
  }
}
async function directory(file) {
  let current = path.parse(path.resolve(file)).root;
  for (const part of path.relative(current, path.resolve(file)).split(path.sep)) {
    current = path.join(current, part);
    let info = await lstat(current).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) {
      await mkdir(current);
      info = await lstat(current);
    }
    const canonical = await realpath(current);
    if (info.isSymbolicLink()) {
      const target = await lstat(canonical);
      if (!target.isDirectory() || !logicalSuffixOfCanonical(path.resolve(current), canonical))
        throw new Error('Model folders cannot contain links.');
      continue;
    }
    if (!info.isDirectory() || !logicalSuffixOfCanonical(path.resolve(current), canonical))
      throw new Error('Model folders cannot contain links.');
  }
}

export function createComponentModelStore(dataDir, parse) {
  const cache = path.join(dataDir, 'component-models');
  const store = {
    async importFile(file, signal) {
      if (
        typeof file !== 'string' ||
        file.length > 4096 ||
        /[\0\r\n]/.test(file) ||
        !path.isAbsolute(file) ||
        !/\.(step|stp)$/i.test(file)
      )
        throw new Error('Choose a STEP file.');
      return store.importBytes(await bytesAt(file), signal);
    },
    async importBytes(bytes, signal) {
      if (
        bytes.length > 32 * 1024 * 1024 ||
        !/^\s*ISO-10303-21;/i.test(bytes.subarray(0, 128).toString())
      )
        throw new Error('Invalid bounded STEP model.');
      await parse(bytes, signal);
      signal?.throwIfAborted();
      const hash = digest(bytes);
      await directory(cache);
      const target = path.join(cache, hash + '.step');
      const previous = await bytesAt(target).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (previous && !previous.equals(bytes))
        throw new Error('The cached model failed its integrity check.');
      if (!previous)
        await atomicWrite(target, bytes, async () => {
          await directory(path.dirname(target));
          const current = await bytesAt(target).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (current && !current.equals(bytes)) throw new Error('The model destination changed.');
        });
      return { path: '${KIPRJMOD}/models/' + hash + '.step' };
    },
    async read(reference, projectFile) {
      if (typeof reference !== 'string' || reference.length > 4096)
        throw new Error('Invalid STEP reference.');
      const match = relative.exec(reference);
      if (!match || match[1].split('/').some((part) => part.startsWith('.')))
        throw new Error('Use a project-relative STEP model or a supported library model.');
      const hash = local.exec(reference)?.[1];
      let bytes;
      if (projectFile)
        bytes = await bytesAt(path.join(path.dirname(projectFile), match[1])).catch((error) => {
          if (error.code === 'ENOENT' && hash) return null;
          throw error;
        });
      if (!bytes && hash) bytes = await bytesAt(path.join(cache, hash + '.step'));
      if (!bytes) throw new Error('Save the project before reading its STEP models.');
      if (hash && digest(bytes) !== hash)
        throw new Error('The STEP model failed its integrity check.');
      return bytes;
    },
    async prepare(project, destination, source) {
      const plans = new Map();
      const references = new Set(projectPackageModelPaths(project));
      for (const footprint of project.pcb?.footprints ?? [])
        for (const model of footprint.models ?? []) references.add(model.path);
      for (const reference of references) {
        const match = relative.exec(reference);
        if (!match) continue;
        const name = match[1];
        // Existing pinned Home assets are prepared by their owning asset store.
        let bytes;
        try {
          bytes = await store.read(reference, source || destination);
        } catch (error) {
          if (error.code === 'ENOENT' && !local.test(reference)) continue;
          throw error;
        }
        const target = path.join(path.dirname(destination), name);
        const previous = await bytesAt(target).catch((error) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (previous && !previous.equals(bytes))
          throw new Error('Preserve the existing changed STEP file: ' + name);
        if (!previous) plans.set(target, bytes);
      }
      for (const [target, bytes] of plans) {
        await directory(path.dirname(target));
        await atomicWrite(target, bytes, async () => {
          await directory(path.dirname(target));
          const current = await bytesAt(target).catch((error) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          });
          if (current && !current.equals(bytes)) throw new Error('The model destination changed.');
        });
      }
    },
  };
  return store;
}
/** Prepare an adopted online package; project publication remains a Core/Save operation. */
export async function prepareLibraryPackage(libraries, store, id, signal) {
  const library = typeof id === 'string' && onlineFootprintLibrary(id);
  const name = library && id.slice(library.length + 1);
  if (!name || name.length > 150)
    throw new Error('Choose a NextPCB or JLCPCB package with a supported native filename.');
  signal.throwIfAborted();
  const detail = await libraries.request({ action: 'detail', kind: 'footprints', id, signal });
  signal.throwIfAborted();
  const prepared = structuredClone(detail);
  const models = children(prepared.footprint, 'model');
  if (detail.id !== id || val(prepared.footprint) !== name)
    throw new Error('The prepared package does not match the selected component.');
  if (models.length !== detail.models.length)
    throw new Error('The package model records do not match its native footprint.');
  const missing = new Set();
  for (let index = 0; index < models.length; index++) {
    let bytes;
    try {
      bytes = await libraries.componentModelBytes(id, index, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof LibraryAssetUnavailable ||
        (error instanceof CatalogHttpError && error.status === 404) ||
        (library === 'JLCPCB' && isOmittableJlcpcbStep(error))
      ) {
        missing.add(models[index]);
        continue;
      }
      throw error;
    }
    signal.throwIfAborted();
    const selected = await store.importBytes(bytes, signal);
    signal.throwIfAborted();
    if (!local.test(selected.path)) throw new Error('The prepared STEP reference is invalid.');
    models[index][1] = quote(selected.path);
    prepared.models[index].path = selected.path;
  }
  if (missing.size) {
    prepared.footprint = prepared.footprint.filter((node) => !missing.has(node));
    prepared.models = prepared.models.filter((_, index) => !missing.has(models[index]));
  }
  return { ...prepared, projectAssets: true };
}

// OCC stamps every export. Pin just that header field so identical generated
// solids can share the same hash and replacing an unchanged drawing is clean.
function stableComponentStep(bytes) {
  const end = bytes.indexOf('DATA;');
  if (end < 0 || end > 8192) throw new Error('Invalid analytical STEP header.');
  const header = bytes
    .subarray(0, end)
    .toString('latin1')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?/g, '2000-01-01T00:00:00');
  return Buffer.concat([Buffer.from(header, 'latin1'), bytes.subarray(end)]);
}

export function registerComponentModels(
  app,
  store,
  libraries,
  files,
  createStep,
  resourceRoot,
  packed = false,
) {
  const drawings = new Set();
  let closed = false;
  app.post('/api/component-model/draw', async (req, res) => {
    if (
      !req.body ||
      !Object.hasOwn(req.body, 'bodies') ||
      Object.keys(req.body).some((key) => key !== 'bodies' && key !== 'name')
    )
      return res.status(422).json({ error: 'Send component STEP bodies and an optional name.' });
    const { name, bodies } = req.body;
    if (
      name !== undefined &&
      (typeof name !== 'string' || !new RegExp(componentStepNamePattern).test(name))
    )
      return res
        .status(422)
        .json({ error: 'Use a model name of 1–48 letters, digits, underscores or hyphens.' });
    if (closed || drawings.size >= 2)
      return res.status(422).json({ error: 'Component drawing is busy. Retry shortly.' });
    const control = new AbortController();
    const abort = () => control.abort();
    drawings.add(control);
    res.once('close', abort);
    let source;
    try {
      source = componentStepGeometry(bodies);
      const bytes = await createStep(source, control.signal, resourceRoot);
      control.signal.throwIfAborted();
      const selected = await store.importBytes(stableComponentStep(bytes), control.signal);
      if (!res.destroyed) {
        const path = name ? selected.path.replace('/models/', `/models/${name}-`) : selected.path;
        res.json({ path });
      }
    } catch (error) {
      // Kernel logs and filesystem paths stay private to the host.
      if (!res.destroyed)
        res.status(422).json({
          error: source ? 'The component STEP could not be generated or verified.' : error.message,
        });
    } finally {
      drawings.delete(control);
      res.off('close', abort);
    }
  });
  let packages = Promise.resolve();
  let packageRequests = 0;
  app.post('/api/library-package', async (req, res) => {
    const control = new AbortController();
    res.on('close', () => control.abort());
    const body = req.body;
    if (
      !body ||
      Array.isArray(body) ||
      Object.keys(body).join(',') !== 'id' ||
      typeof body.id !== 'string' ||
      body.id.length > 500
    )
      return res.status(422).json({ error: 'Send one NextPCB or JLCPCB component identity.' });
    if (packageRequests >= 8)
      return res
        .status(422)
        .json({ error: 'Too many packages are being prepared. Retry shortly.' });
    packageRequests++;
    // Serialize imports so a three-package sync does not exhaust the STEP pool.
    const prepared = packages.then(() => {
      control.signal.throwIfAborted();
      return prepareLibraryPackage(libraries, store, body.id, control.signal);
    });
    packages = prepared.then(
      () => {},
      () => {},
    );
    try {
      const result = await prepared;
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: error.message });
    } finally {
      packageRequests--;
    }
  });
  app.post('/api/component-model/library', async (req, res) => {
    const control = new AbortController();
    res.on('close', () => control.abort());
    try {
      const body = req.body;
      if (
        !body ||
        Object.keys(body).sort().join(',') !== 'id,index' ||
        typeof body.id !== 'string' ||
        body.id.length > 256 ||
        !Number.isSafeInteger(body.index) ||
        body.index < 0
      )
        throw new Error('Choose a library model index.');
      const bytes = await libraries.componentModelBytes(body.id, body.index, control.signal);
      control.signal.throwIfAborted();
      const selected = await store.importBytes(bytes, control.signal);
      if (!res.destroyed) res.json(selected);
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: error.message });
    }
  });
  app.post('/api/component-model', async (req, res) => {
    const control = new AbortController();
    res.on('close', () => control.abort());
    try {
      const body = req.body;
      if (
        !body ||
        Object.keys(body).some(
          (k) => !['source', 'fileId', 'footprintId', 'libraryId', 'index'].includes(k),
        ) ||
        typeof body.source !== 'string' ||
        !Number.isSafeInteger(body.index) ||
        body.index < 0 ||
        (body.libraryId === undefined
          ? typeof body.footprintId !== 'string'
          : body.footprintId !== undefined ||
            typeof body.libraryId !== 'string' ||
            body.libraryId.length > 500) ||
        (body.fileId !== undefined &&
          (typeof body.fileId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.fileId)))
      )
        throw new Error('Send the current project, component and model index.');
      const project = parseProject(body.source);
      const footprint = project.pcb?.footprints.find((f) => f.id === body.footprintId);
      const localPackage = body.libraryId && projectFootprintSource(project, body.libraryId);
      const model = localPackage
        ? footprintModels(localPackage.footprint)[body.index]
        : footprint?.models?.[body.index];
      if (!model) throw new Error('The component model is unavailable.');
      let result;
      if (model.path.startsWith('${KIPRJMOD}/')) {
        const file = body.fileId ? files?.resolve(body.fileId) : undefined;
        if (body.fileId && file === undefined)
          throw new Error('The project file grant is unavailable.');
        const pinned =
          file === null && footprint
            ? await portableExampleModelBytes(footprint.libraryId, model.path, packed)
            : null;
        const bytes = pinned || (await store.read(model.path, file));
        result = await libraries.parseStep(bytes, control.signal);
        if (body.fileId && files.resolve(body.fileId) !== file)
          throw new Error('The project location changed.');
      } else result = await libraries.modelPath(model.path, control.signal);
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: error.message });
    }
  });
  return () => {
    closed = true;
    for (const control of drawings) control.abort();
  };
}
