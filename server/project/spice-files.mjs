import { spiceProjectDirectory } from '../generated/plugin-project-format.cjs';
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { validatedSimulationResult } from '../../plugins/spice-simulation/host/spice-format.mjs';
import {
  analysisFilename,
  createAnalysisStaging,
  discardAnalysisStaging,
  publishAnalysisFiles,
  withAnalysisFiles,
} from './flat-analysis-files.mjs';
import { logicalSuffixOfCanonical } from '../host-path.cjs';

const normalize = (file) => (process.platform === 'win32' ? file.toLowerCase() : file);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxResultBytes = 32 * 1024 * 1024;
const full = {
  format: 'openpe-spice-v2',
  outputs: ['circuit.cir', 'waveforms.raw', 'waveforms.txt', 'solver.log'],
  payload: 'result.json',
};
const compact = {
  format: 'openpe-spice-compact-v1',
  outputs: ['circuit.cir', 'solver.log'],
  payload: 'result.json.gz',
};

function storageOf(format) {
  if (format === full.format) return full;
  if (format === compact.format) return compact;
  throw new Error('Invalid saved simulation manifest.');
}

const configIds = ['inputId', 'pwmId', 'outputId', 'switchId', 'currentId'];
const configNumbers = ['voltage', 'frequency', 'duty', 'stop', 'step'];
/** Validate persisted settings before using them to compile a current-source deck. */
export function validateSpiceConfig(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== configIds.length + configNumbers.length ||
    Object.keys(value).some((name) => ![...configIds, ...configNumbers].includes(name)) ||
    configIds.some((name) => typeof value[name] !== 'string' || value[name].length > 256) ||
    configNumbers.some(
      (name) => typeof value[name] !== 'number' || !Number.isFinite(value[name]),
    ) ||
    value.stop <= 0 ||
    value.step <= 0
  )
    throw new Error('Invalid or unknown transient settings.');
  return Object.fromEntries([...configIds, ...configNumbers].map((name) => [name, value[name]]));
}
function validateManifest(manifest, key) {
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest) ||
    Object.keys(manifest).some(
      (name) =>
        ![
          'format',
          'key',
          'resultSha256',
          'solverVersion',
          'compatibility',
          'config',
          'identityVersion',
          'solverSha256',
          'project',
          'files',
        ].includes(name),
    ) ||
    typeof key !== 'string' ||
    !/^[a-f0-9]{64}$/.test(key) ||
    manifest.key !== key ||
    typeof manifest.resultSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.resultSha256) ||
    typeof manifest.solverVersion !== 'string' ||
    !manifest.solverVersion ||
    manifest.solverVersion.length > 4096 ||
    ![null, 'ps', 'psa'].includes(manifest.compatibility) ||
    manifest.identityVersion !== 2 ||
    typeof manifest.solverSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.solverSha256)
  )
    throw new Error('Invalid saved simulation manifest.');
  const { outputs, payload } = storageOf(manifest.format);
  const required = [...outputs, payload];
  if (
    typeof manifest.project !== 'string' ||
    path.basename(manifest.project) !== manifest.project ||
    !/\.kicad_pro$/i.test(manifest.project) ||
    !Array.isArray(manifest.files) ||
    manifest.files.length < required.length ||
    manifest.files.length > required.length + 33 ||
    new Set(manifest.files.map((entry) => entry?.name)).size !== manifest.files.length ||
    required.some((name) => !manifest.files.some((entry) => entry?.name === name)) ||
    manifest.files.some(
      (entry) =>
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        Object.keys(entry).sort().join(',') !== 'file,name' ||
        (!required.includes(entry.name) &&
          !/^(?:ti-model|example-model-\d+)\.lib$/.test(entry.name)) ||
        entry.file !==
          analysisFilename(
            path.basename(manifest.project, path.extname(manifest.project)),
            entry.name,
          ),
    )
  )
    throw new Error('Invalid flat simulation artifact manifest.');
  return validateSpiceConfig(manifest.config);
}
const modelNames = (deck) => [
  ...(deck.modelId ? ['ti-model.lib'] : []),
  ...(deck.modelIds || []).map((_id, index) => `example-model-${index}.lib`),
];
const missing = async (file) =>
  lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

async function directory(parent, name, create) {
  const file = path.join(parent, name);
  if (create)
    await mkdir(file).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
  const info = await missing(file);
  if (!info) return null;
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    !logicalSuffixOfCanonical(path.resolve(file), await realpath(file))
  )
    throw new Error('The project spice folders must be real directories without links.');
  return file;
}

async function regular(file) {
  const info = await missing(file);
  if (
    !info?.isFile() ||
    info.isSymbolicLink() ||
    info.nlink > 1 ||
    !Number.isSafeInteger(info.size)
  )
    throw new Error('Saved SPICE files must be regular files without links.');
  return info;
}

const sameFile = (left, right) =>
  left.dev === right.dev &&
  left.ino === right.ino &&
  left.size === right.size &&
  left.mtimeMs === right.mtimeMs &&
  left.ctimeMs === right.ctimeMs;

async function boundedRead(file, limit) {
  const info = await regular(file);
  if (info.size > limit) throw new Error('The saved SPICE result is too large.');
  const handle = await open(file, 'r');
  try {
    if (!sameFile(info, await handle.stat()))
      throw new Error('The saved SPICE result changed while opening.');
    const bytes = Buffer.alloc(Math.min(info.size + 1, limit + 1));
    let size = 0;
    while (size < bytes.length) {
      const chunk = await handle.read(bytes, size, bytes.length - size, null);
      if (!chunk.bytesRead) break;
      size += chunk.bytesRead;
    }
    if (
      size !== info.size ||
      !sameFile(info, await handle.stat()) ||
      !sameFile(info, await regular(file))
    )
      throw new Error('The saved SPICE result changed while reading.');
    return bytes.subarray(0, size);
  } finally {
    await handle.close();
  }
}

function validateStoredResult(value, deck, config) {
  return validatedSimulationResult(value, deck || { stop: config.stop, traces: value.traces });
}

/** Only Electron supplies this resolver; no renderer path enters the store. */
export function createProjectSpiceStore(resolveFile) {
  const granted = resolveFile();
  if (!granted) throw new Error('Save the project before running a simulation.');
  const projectFile = path.resolve(granted);
  const projectName = path.basename(projectFile);
  const stem = path.basename(projectFile, path.extname(projectFile));
  const manifestName = analysisFilename(stem, 'manifest.json');
  let nativeParent;
  function assertDestination() {
    const current = resolveFile();
    if (!current || normalize(path.resolve(current)) !== normalize(projectFile))
      throw new Error(
        'The simulation project destination changed. Run again for this destination.',
      );
  }
  async function root(create) {
    assertDestination();
    const logical = path.resolve(path.dirname(projectFile));
    const parent = await realpath(logical);
    if (nativeParent && normalize(parent) !== normalize(nativeParent))
      throw new Error('The simulation project directory changed. Save and retry.');
    if (!logicalSuffixOfCanonical(logical, parent))
      throw new Error('The project spice folders must be real directories without links.');
    nativeParent = parent;
    return directory(parent, spiceProjectDirectory, create);
  }
  async function locked(signal, operation) {
    signal.throwIfAborted();
    const parent = await root(false);
    return withAnalysisFiles(parent ?? path.join(nativeParent, spiceProjectDirectory), () => {
      signal.throwIfAborted();
      return operation();
    });
  }
  const validateKey = (key) => {
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
      throw new Error('Invalid saved simulation identity.');
  };
  async function flatManifest(parent) {
    const file = path.join(parent, manifestName);
    if (!(await missing(file))) return null;
    const bytes = await boundedRead(file, 16384);
    const value = JSON.parse(bytes);
    validateManifest(value, value?.key);
    if (normalize(value.project) !== normalize(projectName))
      throw new Error(
        'The saved SPICE manifest belongs to another project. Preserve it and retry.',
      );
    return { value, bytes };
  }
  async function latest(parent) {
    return (await flatManifest(parent))?.value.key ?? null;
  }
  async function checkRecordFiles(parent, identities, signal) {
    for (const [name, before] of identities) {
      signal.throwIfAborted();
      if (!sameFile(before, await regular(path.join(parent, name))))
        throw new Error('A saved SPICE artifact changed while validating its record.');
    }
    if ((await root(false)) !== parent)
      throw new Error('The saved SPICE result directory changed. Select the result again.');
    assertDestination();
    signal.throwIfAborted();
  }
  function checkSolverIdentity(manifest, identity) {
    if (
      identity &&
      (manifest.identityVersion !== identity.identityVersion ||
        manifest.solverSha256 !== identity.solverSha256 ||
        manifest.solverVersion !== identity.solverVersion)
    )
      throw new Error('The saved simulation solver identity does not match its verified inputs.');
  }
  async function record(key, signal, deck) {
    signal.throwIfAborted();
    const parent = await root(false);
    if (!parent) return null;
    const flat = await flatManifest(parent);
    if (!flat || flat.value.key !== key) return null;
    const manifest = flat.value;
    const paths = new Map(manifest.files.map((entry) => [entry.name, entry.file]));
    const file = (name) => {
      const physical = paths.get(name);
      if (!physical) throw new Error(`The saved SPICE artifact is missing: ${name}.`);
      return path.join(parent, physical);
    };
    const identities = new Map();
    for (const entry of manifest.files) identities.set(entry.file, await regular(file(entry.name)));
    identities.set(manifestName, await regular(path.join(parent, manifestName)));
    try {
      const config = validateManifest(manifest, key);
      const storage = storageOf(manifest.format);
      if (deck) for (const name of modelNames(deck)) file(name);
      const encoded = await boundedRead(
        file(storage.payload),
        storage === compact ? maxResultBytes + 1024 * 1024 : maxResultBytes,
      );
      if (digest(encoded) !== manifest.resultSha256)
        throw new Error('The saved simulation result failed its integrity check.');
      const bytes =
        storage === compact
          ? await decompress(encoded, { maxOutputLength: maxResultBytes })
          : encoded;
      const value = JSON.parse(bytes);
      const result = validateStoredResult(value, deck, config);
      if (result.version !== manifest.solverVersion)
        throw new Error('The saved simulation solver version does not match its manifest.');
      if ((result.traces.length + 1) * result.time.length > 1100000)
        throw new Error('The saved simulation exceeds the display budget.');
      await checkRecordFiles(parent, identities, signal);
      return {
        result,
        config,
        storage,
        bytes,
        manifest,
        identities,
        parent,
      };
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(
        `Could not load the saved SPICE result. Preserve the spice files for ${stem} and retry. ${error.message}`,
      );
    }
  }
  async function publish({ parent, saved, storage, models, source, bytes, metadata, signal }) {
    if (bytes.length > maxResultBytes) throw new Error('The saved SPICE result is too large.');
    const artifacts = [...storage.outputs, ...models];
    const files = [...artifacts, storage.payload].map((name) => ({
      name,
      file: analysisFilename(stem, name),
    }));
    const encoded = storage === compact ? await compress(bytes, { level: 4 }) : bytes;
    signal.throwIfAborted();
    const nextNames = [...files.map((entry) => entry.file), manifestName];
    const staging = await createAnalysisStaging(parent);
    try {
      for (const name of artifacts) {
        signal.throwIfAborted();
        const original = source(name);
        const before = await regular(original);
        await copyFile(original, path.join(staging, analysisFilename(stem, name)));
        if (!sameFile(before, await regular(original)))
          throw new Error('A completed SPICE artifact changed while copying.');
      }
      await writeFile(path.join(staging, analysisFilename(stem, storage.payload)), encoded, {
        flag: 'wx',
      });
      const manifest = {
        ...metadata,
        format: storage.format,
        project: projectName,
        files,
        resultSha256: digest(encoded),
      };
      validateManifest(manifest, metadata.key);
      await writeFile(path.join(staging, manifestName), JSON.stringify(manifest), {
        flag: 'wx',
      });
      await publishAnalysisFiles({
        directory: parent,
        staging,
        previousNames: saved
          ? [...saved.manifest.files.map((entry) => entry.file), manifestName]
          : [],
        previousIdentities: saved?.identities,
        nextNames,
        manifestName,
        signal,
        check: async () => {
          if ((await root(false)) !== parent)
            throw new Error('The simulation project directory changed.');
        },
      });
    } finally {
      await discardAnalysisStaging(staging, nextNames);
    }
  }
  return {
    assertDestination,
    async read(key, deck, signal, identity, onStorage = undefined) {
      validateKey(key);
      return locked(signal, async () => {
        const saved = await record(key, signal, deck);
        if (!saved) return null;
        checkSolverIdentity(saved.manifest, identity);
        onStorage?.(saved.storage === full);
        return saved.result;
      });
    },
    /** Consume native rows inside the same validated, destination-bound record read. */
    readWithWaveform(key, deck, signal, identity, consume) {
      validateKey(key);
      return locked(signal, async () => {
        const saved = await record(key, signal, deck);
        if (!saved) return null;
        if (!identity) throw new Error('A verified simulation identity is required.');
        checkSolverIdentity(saved.manifest, identity);
        if (saved.storage !== full)
          throw Object.assign(
            new Error(
              'Enable Keep full waveforms in SPICE and click Run before reading native samples.',
            ),
            {
              code: 'OPENPE_SPICE_FULL_WAVEFORMS_REQUIRED',
            },
          );
        const name = analysisFilename(stem, 'waveforms.raw');
        const expectedRaw = saved.identities.get(name);
        if (!expectedRaw) throw new Error('The completed run has no native waveforms.');
        const resultId = digest(
          JSON.stringify([
            normalize(projectFile),
            saved.manifest.key,
            saved.manifest.resultSha256,
            expectedRaw.dev,
            expectedRaw.ino,
            expectedRaw.size,
            expectedRaw.mtimeMs,
            expectedRaw.ctimeMs,
          ]),
        );
        const waveform = await consume({
          file: path.join(saved.parent, name),
          expectedRaw,
          resultId,
        });
        await checkRecordFiles(saved.parent, saved.identities, signal);
        return { result: saved.result, waveform };
      });
    },
    readSettings(signal) {
      return locked(signal, async () => {
        const parent = await root(false);
        const key = parent && (await latest(parent));
        if (!key) return null;
        const saved = await record(key, signal);
        if (!saved) return null;
        return { key, config: saved.config };
      });
    },
    /** Explicit compaction always rechecks the verified current run under the publication lock. */
    compact(key, deck, signal, identity) {
      validateKey(key);
      return locked(signal, async () => {
        const saved = await record(key, signal, deck);
        if (!saved) throw new Error('A matching saved SPICE result is required.');
        if (!identity) throw new Error('A verified simulation identity is required.');
        checkSolverIdentity(saved.manifest, identity);
        if (saved.storage === compact) return saved.result;
        await publish({
          parent: saved.parent,
          saved,
          storage: compact,
          models: saved.manifest.files
            .map(({ name }) => name)
            .filter((name) => name.endsWith('.lib')),
          source: (name) => path.join(saved.parent, analysisFilename(stem, name)),
          bytes: saved.bytes,
          metadata: saved.manifest,
          signal,
        });
        return saved.result;
      });
    },
    write(key, source, result, signal, deck, settings, identity, keepFullWaveforms = true) {
      return locked(signal, async () => {
        validateKey(key);
        const config = validateSpiceConfig(settings);
        if (
          !identity ||
          identity.identityVersion !== 2 ||
          Object.keys(identity).some(
            (name) => !['identityVersion', 'solverSha256'].includes(name),
          ) ||
          typeof identity.solverSha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(identity.solverSha256)
        )
          throw new Error('Invalid saved simulation solver identity.');
        validatedSimulationResult(result, deck);
        const parent = await root(true);
        const previous = await flatManifest(parent);
        const saved = previous ? await record(previous.value.key, signal) : null;
        if (typeof keepFullWaveforms !== 'boolean')
          throw new Error('Invalid SPICE storage setting.');
        if (previous?.value.key === key && !(saved?.storage === compact && keepFullWaveforms))
          throw new Error('A saved SPICE record already exists. Preserve or move it and retry.');
        await publish({
          parent,
          saved,
          storage: keepFullWaveforms ? full : compact,
          models: modelNames(deck),
          source: (name) => path.join(source, name),
          bytes: Buffer.from(JSON.stringify(result)),
          metadata: {
            key,
            solverVersion: result.version,
            compatibility: deck.compatibility || null,
            config,
            ...identity,
          },
          signal,
        });
      });
    },
  };
}
