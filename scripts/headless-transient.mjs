import { readCatalogModel } from '../server/catalog-model-store.mjs';
import { compileInstrumentBench } from './headless-instruments.mjs';
import { measurementLimitsForModels } from '../server/simulation-model-evidence.mjs';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulationSpiceNets } from '../plugins/spice-simulation/host/spice-format.mjs';
import { headlessTransientDeck } from './headless-transient-deck.mjs';
import { readNativeSpiceRows } from '../plugins/spice-simulation/host/spice-raw.mjs';
import { runSimulation } from '../plugins/spice-simulation/host/spice.mjs';
import { emcFlybackModelLock } from '../server/example-models-lock.mjs';
import {
  readProjectModelFile,
  verifyProjectModelBytes,
  writeProjectModelFile,
} from '../server/project-model-files.mjs';
import {
  simulationModelDefinitions,
  validateSimulationModels,
} from '../server/simulation-model-format.mjs';
import { createTiModelStore, readCachedTiModel } from '../server/ti-models.mjs';

const preparedModels = fileURLToPath(
  new URL('../resources/example-catalog/simulation/models/', import.meta.url),
);
const bundledEmcProject = fileURLToPath(
  new URL('../examples/project/emc-flyback/emc-flyback.kicad_pro', import.meta.url),
);
const modelLimit = 128 * 1024;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

class HeadlessTransientError extends Error {
  constructor(code, cause) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.code = code;
  }
}

/**
 * @typedef {{
 *   sourceRef: string, loadRef: string, voltage: number, loadOhms: number,
 *   stop: number, step: number, riseTime?: number
 * }} TransientBench
 * @typedef {{
 *   signal?: AbortSignal, fetcher?: typeof fetch, resourceRoot?: string, projectFile?: string,
 *   modelCacheDirectory?: string, modelSearchDirectories?: readonly string[],
 *   allowModelDownload?: boolean, requireProjectModels?: boolean, packedSamples?: boolean,
 *   convergenceProfile?: string
 * }} HostOptions
 * @typedef {{id: string, sha256: string, file: string}} ModelReference
 */

async function readPreparedModel(directory, reference) {
  const filename = path.join(directory, `${reference.id}-${reference.sha256}.lib`);
  const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
    (error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    },
  );
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > modelLimit)
      throw new Error(`Invalid prepared simulation model ${reference.id}.`);
    const bytes = Buffer.alloc(stat.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error(`Incomplete prepared simulation model ${reference.id}.`);
      offset += bytesRead;
    }
    return verifyProjectModelBytes(reference, bytes);
  } finally {
    await handle.close();
  }
}

/** @param {ModelReference} reference @param {HostOptions} options @param {AbortSignal} signal */
async function resolveModel(reference, options, signal) {
  signal.throwIfAborted();
  if (options.requireProjectModels && !options.projectFile)
    throw new HeadlessTransientError(
      'HEADLESS_TRANSIENT_INFRASTRUCTURE',
      'Project-only simulation models require a host-authorized native project path.',
    );
  if (options.projectFile) {
    try {
      const local = await readProjectModelFile(options.projectFile, reference);
      signal.throwIfAborted();
      if (local) return local;
    } catch (error) {
      signal.throwIfAborted();
      if (typeof error?.errno === 'number' && error.code !== 'ENOENT')
        throw new HeadlessTransientError('HEADLESS_TRANSIENT_INFRASTRUCTURE', error);
      throw new HeadlessTransientError('HEADLESS_TRANSIENT_MODEL_UNAVAILABLE', error);
    }
  }
  if (options.requireProjectModels)
    throw new HeadlessTransientError(
      'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE',
      `Missing project simulation model ${reference.file} (expected SHA-256 ${reference.sha256}).`,
    );

  try {
    for (const directory of [...(options.modelSearchDirectories ?? []), preparedModels]) {
      signal.throwIfAborted();
      const bytes = await readPreparedModel(directory, reference);
      if (bytes) return bytes;
    }
    const emc = emcFlybackModelLock.models.some(({ id }) => id === reference.id);
    const cache = options.modelCacheDirectory;
    const bytes = reference.id.startsWith('catalog-')
      ? await readCatalogModel(
          reference.id,
          cache,
          signal,
          options.fetcher ?? fetch,
          options.allowModelDownload === true,
        )
      : emc
        ? await readProjectModelFile(bundledEmcProject, reference)
        : cache &&
          (options.allowModelDownload
            ? await createTiModelStore(cache, options.fetcher)(reference.id, signal)
            : await readCachedTiModel(cache, reference.id));
    signal.throwIfAborted();
    if (!bytes) throw new Error(`Verified simulation model ${reference.id} is unavailable.`);
    return verifyProjectModelBytes(reference, bytes);
  } catch (error) {
    signal.throwIfAborted();
    throw new HeadlessTransientError('HEADLESS_TRANSIENT_INFRASTRUCTURE', error);
  }
}

/**
 * Materialize the reported model references beside a host-owned native destination.
 * Set Project.simulationModels before exporting the native project to persist its references.
 * @param {string} destination Native .kicad_pro path selected by the host.
 * @param {ModelReference[]} references
 * @param {HostOptions} [options]
 */
export async function materializeHeadlessModels(destination, references, options = {}) {
  validateSimulationModels(references);
  const signal = options.signal ?? new AbortController().signal;
  const models = await Promise.all(
    references.map(async (reference) => ({
      reference,
      bytes: await resolveModel(reference, options, signal),
    })),
  );
  for (const { reference, bytes } of models) {
    signal.throwIfAborted();
    try {
      await writeProjectModelFile(destination, reference, bytes);
    } catch (error) {
      const code =
        typeof error?.errno === 'number'
          ? 'HEADLESS_TRANSIENT_INFRASTRUCTURE'
          : 'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE';
      throw new HeadlessTransientError(code, error);
    }
  }
}

/** @param {import('../lib/project').Project} project @param {TransientBench} bench */
function compileBench(project, bench) {
  const { sourceRef, loadRef, voltage, loadOhms, stop, step, riseTime } = bench;
  if (
    [voltage, loadOhms, stop, step].some((value) => !Number.isFinite(value) || value <= 0) ||
    (riseTime !== undefined && (!Number.isFinite(riseTime) || riseTime <= 0 || riseTime >= stop))
  )
    throw new HeadlessTransientError(
      'HEADLESS_TRANSIENT_INFRASTRUCTURE',
      'Invalid bench settings.',
    );

  const circuit = project.schematic;
  const source = circuit.parts.find(({ ref }) => ref === sourceRef);
  const load = circuit.parts.find(({ ref }) => ref === loadRef);
  if (
    !source ||
    !['Simulation_SPICE:VDC', 'Simulation_SPICE:VPULSE'].includes(source.libId) ||
    (source.unit ?? 1) !== 1 ||
    source.excludeFromSimulation ||
    !load ||
    !['Device:R', 'Device:R_Small'].includes(load.libId) ||
    (load.unit ?? 1) !== 1 ||
    load.excludeFromSimulation
  )
    throw new Error('The bench requires a participating native voltage source and resistor load.');

  const type = riseTime === undefined ? 'DC' : 'PULSE';
  const sourceParams =
    riseTime === undefined
      ? `dc=${voltage}`
      : `y1=0 y2=${voltage} td=0 tr=${riseTime} tf=${riseTime} tw=${stop} per=${4 * stop}`;
  const schematic = {
    ...circuit,
    parts: circuit.parts.map((part) => {
      if (part === source)
        return {
          ...part,
          fields: {
            ...part.fields,
            'OpenPE.ModelSource': 'basic',
            'OpenPE.SourceType': type,
            'Sim.Params': sourceParams,
          },
        };
      if (part === load)
        return {
          ...part,
          value: String(loadOhms),
          fields: {
            ...part.fields,
            'OpenPE.ModelSource': 'basic',
            'OpenPE.PassiveModel': 'R',
          },
        };
      return part;
    }),
  };
  const { config, deck } = headlessTransientDeck(schematic, stop, step);
  const { node, probeNodes } = simulationSpiceNets(schematic);
  const sourceNode = node(source, '1');
  const loadNode = node(load, '1');
  if (
    node(source, '2') !== '0' ||
    node(load, '2') !== '0' ||
    sourceNode === '0' ||
    loadNode === '0' ||
    sourceNode === loadNode
  )
    throw new Error(
      'The source and load must share ground and connect to distinct non-ground nodes.',
    );
  const currentTrace = (id) =>
    deck.traces.find(
      (trace) =>
        trace.unit === 'A' &&
        trace.targets?.some((target) => target.kind === 'current' && target.id === id),
    );
  const sourceBranch = currentTrace(source.id);
  const loadBranch = currentTrace(load.id);
  // Node names depend on the compiler's traversal. Match voltages by native pin target.
  const probes = probeNodes();
  const voltageVector = (id, terminalNode) => {
    const probe = probes.find(({ node, target }) => node === terminalNode && target.id === id);
    if (!probe) return undefined;
    return deck.traces.find(
      (trace) =>
        trace.unit === 'V' &&
        trace.targets?.some((target) => target.id === id && target.pin === probe.target.pin),
    )?.vector;
  };
  const sourceVoltage = voltageVector(source.id, sourceNode);
  const outputVoltage = voltageVector(load.id, loadNode);
  if (
    !sourceVoltage ||
    !outputVoltage ||
    !sourceBranch?.vector.startsWith('i(v') ||
    loadBranch?.dissipation?.method !== 'resistor' ||
    loadBranch.dissipation.positivePin !== '1' ||
    loadBranch.dissipation.negativePin !== '2' ||
    `v(${loadBranch.dissipation.positiveNode})` !== outputVoltage ||
    loadBranch.dissipation.negativeNode !== '0'
  )
    throw new Error('Could not bind the bench voltage-source and resistor branch currents.');

  const vectors = {
    sourceVoltage,
    sourceCurrent: sourceBranch.vector,
    outputVoltage,
    loadCurrent: loadBranch.vector,
  };
  const measurement = {
    sourceRef,
    sourceId: source.id,
    loadRef,
    loadId: load.id,
    ground: '0',
    sourcePins: ['1', '2'],
    loadPins: ['1', '2'],
    vectors,
    sourceCurrentMultiplier: -1,
    loadCurrentMultiplier: 1,
  };
  return { deck, config, measurement };
}

// File, trace vectors and signal signs are supplied by the trusted bench compiler.
// Validated count allows large measurements to use exact-size, off-heap storage.
/**
 * @param {string} file
 * @param {import('../plugins/spice-simulation/domain/spice').SpiceDeck} deck
 * @param {{vectors: Record<string,string>, signs?: Record<string,number>}} measurement
 * @param {{signal?: AbortSignal, packedSamples?: boolean}} [options]
 */
export async function readHeadlessBenchSamples(
  file,
  deck,
  measurement,
  { signal, packedSamples = false } = {},
) {
  const names = Object.keys(measurement.vectors);
  const columns = names.map(
    (name) => 1 + deck.traces.findIndex((t) => t.vector === measurement.vectors[name]),
  );
  if (columns.includes(0)) throw new Error('Executed solver deck is missing a bench waveform.');
  const signs = names.map((name) => (measurement.signs ?? { sourceCurrent: -1 })[name] ?? 1);
  const time = [],
    channels = names.map(() => []);
  let packedTime,
    packedChannels,
    index = 0;
  await readNativeSpiceRows(
    file,
    deck,
    (row) => {
      if (packedTime) {
        packedTime[index] = row[0];
        for (let i = 0; i < names.length; i++)
          packedChannels[i][index] = signs[i] * row[columns[i]];
      } else {
        time.push(row[0]);
        for (let i = 0; i < names.length; i++) channels[i].push(signs[i] * row[columns[i]]);
      }
      index++;
    },
    signal,
    undefined,
    undefined,
    (size) => {
      if (!packedSamples) return;
      try {
        packedTime = new Float64Array(size);
        packedChannels = names.map(() => new Float64Array(size));
      } catch (cause) {
        throw new HeadlessTransientError('HEADLESS_TRANSIENT_INFRASTRUCTURE', cause);
      }
    },
  );
  return {
    time: packedTime ?? time,
    signals: Object.fromEntries(names.map((name, i) => [name, (packedChannels ?? channels)[i]])),
  };
}

/**
 * Runs on a validated private Project. Bench settings and paths are host inputs.
 * Currents are positive when the source supplies power or the load draws current.
 * @param {import('../lib/project').Project} project
 * @param {TransientBench} bench
 * @param {HostOptions} [options]
 */
export async function runHeadlessTransient(project, bench, options = {}) {
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  let compiled;
  try {
    compiled = bench.instruments
      ? compileInstrumentBench(project, bench)
      : compileBench(project, bench);
  } catch (error) {
    if (error instanceof HeadlessTransientError) throw error;
    throw new HeadlessTransientError('HEADLESS_TRANSIENT_DESIGN', error);
  }
  const { deck, config, measurement } = compiled;
  const models = new Map();
  const projectModelBytes = new Map();
  const modelStore = async (id, modelSignal) => {
    if (projectModelBytes.has(id)) return projectModelBytes.get(id);
    const reference = simulationModelDefinitions.find((model) => model.id === id);
    if (!reference)
      throw new HeadlessTransientError(
        'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE',
        `Unsupported simulation model ${id}.`,
      );
    const bytes = await resolveModel(reference, options, modelSignal);
    models.set(id, { ...reference });
    return bytes;
  };
  if (options.requireProjectModels) {
    const ids = new Set([...(deck.modelId ? [deck.modelId] : []), ...(deck.modelIds ?? [])]);
    for (const id of ids) projectModelBytes.set(id, await modelStore(id, signal));
  }
  let captured;
  try {
    await runSimulation(
      deck,
      signal,
      modelStore,
      options.resourceRoot,
      undefined,
      {
        read: async () => null,
        async write(key, directory, result, runSignal, executedDeck, _config, identity) {
          const { time, signals } = await readHeadlessBenchSamples(
            path.join(directory, 'waveforms.raw'),
            executedDeck,
            measurement,
            { signal: runSignal, packedSamples: options.packedSamples === true },
          );
          let timing;
          if (identity.solverPolicy) {
            const tran = /^tran\s+(\S+)\s+\S+\s+0\s+(\S+)/m.exec(executedDeck.netlist);
            if (!tran || !(Number(tran[1]) > 0 && Number(tran[2]) > 0))
              throw new Error('Missing reference transient timing.');
            timing = { output_step_s: Number(tran[1]), max_internal_step_s: Number(tran[2]) };
          }
          captured = {
            time,
            ...(timing && { timing }),
            ...(bench.instruments ? { signals } : signals),
            solverVersion: result.version,
            solverSha256: identity.solverSha256,
            ...(identity.solverPolicy && {
              solverPolicy: identity.solverPolicy,
              attempts: identity.attempts,
            }),
            deckSha256: sha256(await readFile(path.join(directory, 'circuit.cir'))),
            executionKey: key,
          };
        },
      },
      config,
      options.convergenceProfile,
    );
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof HeadlessTransientError) throw error;
    if (error.code === 'OPENPE_SPICE_POLICY_EXHAUSTED' && options.convergenceProfile)
      throw Object.assign(new HeadlessTransientError(error.code, error), {
        attempts: error.attempts,
        solverSha256: error.solverSha256,
      });
    const message = String(error?.message);
    const infrastructure =
      typeof error?.errno === 'number' ||
      /bundled ngspice solver is missing|solver changed during verification|unsupported OpenPE solver platform|could not save the completed SPICE run/i.test(
        message,
      ) ||
      /\b(?:EACCES|EAGAIN|EBADF|EBUSY|EDQUOT|EFBIG|EIO|EMFILE|ENFILE|ENOENT|ENOEXEC|ENOMEM|ENOSPC|ENOTDIR|EPERM|EROFS)\b|permission denied|no such file or directory|no space left on device|disk quota exceeded|read-only file system|too many open files|(?:input\/output|i\/o) error/i.test(
        message,
      );
    throw new HeadlessTransientError(
      infrastructure ? 'HEADLESS_TRANSIENT_INFRASTRUCTURE' : 'HEADLESS_TRANSIENT_SOLVER_FAILED',
      error,
    );
  }
  if (!captured)
    throw new HeadlessTransientError(
      'HEADLESS_TRANSIENT_INFRASTRUCTURE',
      'Native waveforms are missing.',
    );
  const resolvedModels = [...models.values()];
  const measurementLimits = measurementLimitsForModels(resolvedModels);
  return {
    ...captured,
    models: resolvedModels,
    measurement: {
      ...measurement,
      requestedMaxStepSeconds: bench.step,
      appliedMaxStepSeconds: config.step,
    },
    ...(measurementLimits.length && { measurementLimits }),
  };
}
