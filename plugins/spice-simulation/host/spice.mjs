import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, stat, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseProject, projectSchematicPages } from '../../../server/project-format.mjs';
import {
  buildSpiceDeck,
  spiceCircuitForPages,
  validatedSimulationResult,
  validateSpiceAnalysisInput,
} from './spice-format.mjs';
import { validateSpiceConfig } from '../../../server/project-spice-files.mjs';
import { createSimulationModelStore } from '../../../server/example-models.mjs';
import { spiceRuntime } from './spice-runtime.mjs';
import { projectSimulationModels } from '../../../server/project-models.mjs';
import { verifyProjectModelBytes } from '../../../server/project-model-files.mjs';
import { controllerModelSources } from '../../../server/reference-model-format.mjs';
import { simulationModelDefinitions } from '../../../server/simulation-model-format.mjs';
import { spiceModelDeclarations } from './spice-model-declarations.cjs';
import { searchTiModels, tiProductNumber } from './ti-model-search.mjs';
import { importTiModelArchive, TiEncryptedModelError } from './ti-model-import.mjs';
import { createSpiceResultCache } from './spice-cache.mjs';
import { createSpiceRawReader, liveSpiceNetlist, readNativeSpiceRows } from './spice-raw.mjs';
import { sendSpiceEvent } from './spice-events.mjs';
import { readNativeSpiceDissipation, readWaveforms } from './spice-waveforms.mjs';
import {
  createSpiceMeasurementCache,
  measurementDeck,
  measurementTrace,
  readSpiceMeasurements,
} from './spice-measurement.mjs';
import { createSpiceSettleMonitor, validateSpiceSettleWindow } from './spice-settle.mjs';
import {
  captureSpiceCheckpoint,
  checkpointSupportError,
  createSpiceCheckpoints,
  resumeSpiceCheckpoint,
} from './spice-checkpoint.mjs';
import { adaptSpiceModels } from './spice-model-adapters.mjs';
export { parseWaveforms } from './spice-waveforms.mjs';
import { spiceFailure, publicSpiceFailure } from './spice-errors.mjs';
import {
  spiceConvergenceDecks,
  runSpiceAttempts,
  convergenceProgress,
  convergencePolicy,
  referenceDecks,
  referenceTransient,
} from './spice-convergence.mjs';

const exec = promisify(execFile);
const completedResults = createSpiceResultCache();
const analysisOperations = ['measure', 'measure-batch', 'settle', 'checkpoint', 'resume'];
export const spiceAnalysisRoutes = analysisOperations.map(
  (operation) => `/api/simulation/${operation}`,
);
const installMessage =
  'The bundled ngspice solver is missing or cannot start. Repair the OpenPE installation, or run npm run simulation:prepare in a development checkout, then restart OpenPE.';

export async function detectSpice(signal, root) {
  let runtime;
  try {
    runtime = spiceRuntime(root);
  } catch (error) {
    return { available: false, error: error.message };
  }
  const candidates = [runtime.executable];
  for (const executable of candidates) {
    if (signal?.aborted) throw new Error('Simulation cancelled.');
    try {
      const { stdout, stderr } = await exec(executable, ['-n', '--version'], {
        windowsHide: true,
        timeout: 4000,
        maxBuffer: 64000,
        signal,
        env: runtime.env,
      });
      const version = `${stdout}\n${stderr}`.match(/ngspice-\d+[^\r\n*]*/i)?.[0]?.trim();
      if (version) return { available: true, version, executable };
    } catch {
      /* Try the next console executable; never launch a shell. */
    }
  }
  if (signal?.aborted) throw new Error('Simulation cancelled.');
  return { available: false, error: installMessage };
}

/** Internal host preparation shared with offline maintenance; never a renderer capability. */
export async function prepareSimulation(deck, signal, modelStore, root, profile) {
  const solver = await detectSpice(signal, root);
  if (!solver.available) throw new Error(solver.error);
  const executable = await stat(solver.executable);
  const solverSha256 = createHash('sha256')
    .update(await readFile(solver.executable))
    .digest('hex');
  const checkedExecutable = await stat(solver.executable);
  if (['size', 'mtimeMs', 'ctimeMs'].some((name) => executable[name] !== checkedExecutable[name]))
    throw new Error('The bundled solver changed during verification. Retry the simulation.');
  const original = deck;
  signal.throwIfAborted();
  const modelBytes = new Map();
  if (deck.modelId) {
    if (!modelStore) throw new Error('TI model storage is unavailable. Restart the local service.');
    const bytes = await modelStore(deck.modelId, signal);
    modelBytes.set(deck.modelId, bytes);
    if (signal.aborted) throw new Error('Simulation cancelled.');
  }
  for (const id of deck.modelIds || []) {
    if (!modelStore)
      throw new Error('Example model storage is unavailable. Restart the local service.');
    const bytes = await modelStore(id, signal);
    modelBytes.set(id, bytes);
    signal.throwIfAborted();
  }
  // Adapt only verified, pinned vendor models in this private solver deck.
  // Include the derived deck in the identity before looking up completed results.
  deck = adaptSpiceModels(deck, modelBytes);
  const decks = profile ? referenceDecks(deck, profile) : spiceConvergenceDecks(deck);
  // Revalidate model files before reuse, including missing/changed files beside a grant.
  // Probe targets are rebound through the current compiler after loading. They
  // describe editor objects, not solver inputs, and must not invalidate samples
  // after a wire split or an equivalent template refresh.
  signal.throwIfAborted();
  const finishIdentity = (identity) => {
    for (const id of [
      ...(original.modelId ? [original.modelId] : []),
      ...(original.modelIds || []),
    ])
      identity.update(id).update(modelBytes.get(id));
    return identity
      .update(
        JSON.stringify([
          profile ? referenceTransient : convergencePolicy,
          decks.map(({ netlist }) => netlist),
          deck.compatibility,
        ]),
      )
      .digest('hex');
  };
  const key = finishIdentity(
    createHash('sha256').update(
      JSON.stringify([
        'openpe-spice-v2',
        solverSha256,
        solver.version,
        original.netlist,
        original.stop,
        original.traces.map(({ unit, vector }) => [unit, vector]),
        original.compatibility,
        ...(original.traces.some((trace) => trace.dissipation)
          ? [
              [
                'full-resolution-dissipation-v2-native-raw',
                original.traces
                  .filter((trace) => trace.dissipation)
                  .map((trace) => [
                    trace.vector,
                    trace.dissipation.positiveNode,
                    trace.dissipation.negativeNode,
                  ]),
              ],
            ]
          : []),
      ]),
    ),
  );
  return {
    solver,
    deck,
    decks,
    modelBytes,
    key,
    identity: { identityVersion: 2, solverSha256 },
  };
}

async function readPreparedResult(prepared, resultFiles, signal) {
  return resultFiles.read(prepared.key, prepared.deck, signal, {
    ...prepared.identity,
    solverVersion: prepared.solver.version,
  });
}

// Load the same adapted model bytes as Run, then ask ngspice to list the circuit.
// The trusted control block performs no operating-point or transient analysis.
export async function checkSpiceLoad(deck, signal, modelStore, root) {
  const prepared = await prepareSimulation(deck, signal, modelStore, root);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-load-'));
  try {
    const live = prepared.deck,
      runtime = spiceRuntime(root);
    if (live.modelId)
      await writeFile(path.join(dir, 'ti-model.lib'), prepared.modelBytes.get(live.modelId));
    for (const [i, id] of (live.modelIds ?? []).entries())
      await writeFile(path.join(dir, 'example-model-' + i + '.lib'), prepared.modelBytes.get(id));
    const split = live.netlist.indexOf('.control\n');
    if (split < 0) throw new Error('Missing trusted analysis block');
    const body =
      live.netlist.slice(0, split) +
      '.control\nlisting e > loaded.txt\necho OPENPE_LOADED\nquit\n.endc\n.end\n';
    await writeFile(path.join(dir, 'load.cir'), body);
    const { stdout, stderr } = await exec(
      prepared.solver.executable,
      [
        '-n',
        ...(live.modelId || live.compatibility
          ? ['-D', 'ngbehavior=' + (live.compatibility || 'ps')]
          : []),
        '-b',
        'load.cir',
      ],
      {
        cwd: dir,
        env: runtime.env,
        signal,
        timeout: 15000,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      },
    ).catch((error) => {
      signal.throwIfAborted();
      if (
        typeof error.code === 'number' &&
        /(?:^|\n)\s*(?:fatal|error)\b/im.test((error.stdout ?? '') + '\n' + (error.stderr ?? ''))
      )
        throw Object.assign(new Error('ngspice rejected the compiled circuit.'), {
          code: 'SPICE_LOAD_REJECTED',
        });
      throw error;
    });
    if (
      !stdout.includes('OPENPE_LOADED') ||
      /(?:^|\n)\s*(?:fatal|error)\b/im.test(stdout + '\n' + stderr) ||
      (await stat(path.join(dir, 'loaded.txt'))).size === 0
    )
      throw Object.assign(new Error('ngspice could not load the compiled circuit.'), {
        code: 'SPICE_LOAD_REJECTED',
      });
    return {
      loaded: true,
      solverSha256: prepared.identity.solverSha256,
      deckSha256: createHash('sha256').update(body).digest('hex'),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A lookup verifies the same inputs as Run and can never start a transient analysis. */
export async function findSimulationResult(deck, signal, modelStore, root, resultFiles) {
  if (!resultFiles) return null;
  const prepared = await prepareSimulation(deck, signal, modelStore, root);
  return readPreparedResult(prepared, resultFiles, signal);
}

async function withSpiceDirectory(prepared, signal, run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-'));
  const { deck, modelBytes } = prepared;
  try {
    signal.throwIfAborted();
    if (deck.modelId)
      await writeFile(path.join(directory, 'ti-model.lib'), modelBytes.get(deck.modelId));
    for (const [index, id] of (deck.modelIds || []).entries())
      await writeFile(path.join(directory, `example-model-${index}.lib`), modelBytes.get(id));
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function launchSpice(deck, solver, runtime, directory, signal, samples, earlyStop, profile) {
  return new Promise((resolve, reject) => {
    const solverArgs = [
      '-n',
      ...(deck.modelId || deck.compatibility
        ? ['-D', `ngbehavior=${deck.compatibility || 'ps'}`]
        : []),
      '-b',
      'circuit.cir',
    ];
    if (profile && process.platform === 'win32')
      throw new Error('Reference transient requires a host with per-process CPU accounting.');
    const child = spawn(
      profile ? '/bin/sh' : solver.executable,
      profile
        ? [
            '-c',
            'ulimit -S -t "$1" && ulimit -H -t "$2" || exit 125; shift 2; exec "$@"',
            'spice',
            String(referenceTransient.cpuSecondsPerAttempt),
            String(referenceTransient.cpuSecondsPerAttempt + 1),
            solver.executable,
            ...solverArgs,
          ]
        : solverArgs,
      {
        cwd: directory,
        env: runtime.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '',
      failure = '',
      failureCode,
      solverFailed = false;
    const stop = (reason, code) => {
      failureCode ||= code;
      failure ||= reason;
      child.kill();
    };
    const cancel = () => stop('Simulation cancelled.');
    const finish = () => {
      if (!failure && child.exitCode === null && child.signalCode === null)
        earlyStop.stopped = child.kill();
    };
    const samplePoll = samples
      ? setInterval(() => {
          void samples.poll().catch((error) => stop(error.message, error.code));
        }, 200)
      : undefined;
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    earlyStop?.signal.addEventListener('abort', finish, { once: true });
    const capture = (chunk) => {
      solverFailed ||= /simulation\(s\) aborted|timestep too small|fatal error|error on line/i.test(
        output.slice(-256) + chunk.toString(),
      );
      output += chunk.toString();
      if (output.length > 128000) {
        output = output.slice(-128000);
      }
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('error', (error) => {
      failure ||= error.message;
    });
    child.on('close', async (code, term) => {
      clearInterval(samplePoll);
      signal.removeEventListener('abort', cancel);
      earlyStop?.signal.removeEventListener('abort', finish);
      try {
        if (profile && code === 0 && !failure && !solverFailed && !signal.aborted) {
          // Finish any in-flight read, then account for the final bytes after exit.
          await samples.poll();
          await samples.poll();
        }
      } catch (error) {
        failure ||= error.message;
        failureCode ||= error.code;
      } finally {
        try {
          await samples?.close();
        } catch (error) {
          failure ||= error.message;
        }
      }
      if (profile && term === 'SIGXCPU' && !failure) {
        failure = 'Transient solver exhausted its per-attempt CPU budget.';
        failureCode = 'OPENPE_SPICE_WORK_LIMIT';
      }
      if (failure || solverFailed || (code !== 0 && !earlyStop?.stopped))
        reject(
          Object.assign(spiceFailure(output, failure), failureCode ? { code: failureCode } : {}),
        );
      else resolve(output);
    });
  });
}

/** @returns {Promise<import('../domain/spice').SpiceMeasurement>} */
export async function runSpiceMeasurement(deck, input, signal, modelStore, root) {
  const { measurements } = await runSpiceMeasurementBatch(
    deck,
    { points: [input] },
    signal,
    modelStore,
    root,
  );
  return measurements[0];
}

/** @returns {Promise<import('../domain/spice-analysis').SpiceMeasurementBatch>} */
export async function runSpiceMeasurementBatch(deck, input, signal, modelStore, root, cache) {
  validateSpiceAnalysisInput('measure-batch', input);
  const points = input.points.map((point) => ({
    time: point.time,
    trace: measurementTrace(deck, point),
  }));
  const prepared = await prepareSimulation(deck, signal, modelStore, root);
  const hit = cache?.store.get(cache.scope, prepared.key, points);
  if (hit) return { measurements: hit, cached: true };
  const { solver } = prepared;
  const runtime = spiceRuntime(root);
  const traces = [...new Map(points.map(({ trace }) => [trace.vector, trace])).values()];
  const times = points.map(({ time }) => time);
  const measurements = await withSpiceDirectory(prepared, signal, async (directory) => {
    const raw = path.join(directory, 'waveforms.raw');
    const { deck: accepted } = await runSpiceAttempts(
      prepared.decks.map((candidate) =>
        measurementDeck(candidate, traces, Math.min(...times), Math.max(...times)),
      ),
      signal,
      async (candidate, index) => {
        if (index) await rm(raw, { force: true });
        await writeFile(path.join(directory, 'circuit.cir'), candidate.netlist, 'utf8');
        return launchSpice(candidate, solver, runtime, directory, signal);
      },
    );
    await stat(raw).catch(() => {
      throw new Error('ngspice produced no measurement samples.');
    });
    const results = await readSpiceMeasurements(raw, accepted, points, signal);
    return results.map((result) => ({ ...result, version: solver.version }));
  });
  signal.throwIfAborted();
  cache?.store.set(cache.scope, prepared.key, measurements);
  return { measurements, cached: false };
}

/** @returns {Promise<import('../domain/spice-analysis').SpiceSettlingResult>} */
export async function runSpiceSettle(deck, input, signal, modelStore, root) {
  validateSpiceAnalysisInput('settle', input);
  validateSpiceSettleWindow(input, deck.stop);
  const trace = measurementTrace(deck, { target: input.target, time: input.startTime });
  const prepared = await prepareSimulation(deck, signal, modelStore, root);
  const { solver } = prepared;
  const runtime = spiceRuntime(root);
  return withSpiceDirectory(prepared, signal, async (directory) => {
    const raw = path.join(directory, 'waveforms.raw');
    let result;
    let stoppedEarly = false;
    const candidates = prepared.decks.map((candidate) =>
      measurementDeck(candidate, [trace], input.startTime, candidate.stop),
    );
    await runSpiceAttempts(candidates, signal, async (candidate, index) => {
      if (index) await rm(raw, { force: true });
      await writeFile(path.join(directory, 'circuit.cir'), candidate.netlist, 'utf8');
      const finish = new AbortController();
      const earlyStop = { signal: finish.signal, stopped: false };
      const monitor = createSpiceSettleMonitor(input);
      const inspect =
        index === 0 && candidates.length > 1
          ? convergenceProgress(prepared.decks[index])
          : undefined;
      const samples = createSpiceRawReader(raw, candidate, undefined, (time, row) => {
        if (finish.signal.aborted) return;
        inspect?.(time);
        if (monitor.accept(row)) finish.abort();
      });
      const log = await launchSpice(
        candidate,
        solver,
        runtime,
        directory,
        signal,
        samples,
        earlyStop,
      );
      stoppedEarly = earlyStop.stopped;
      signal.throwIfAborted();
      if (monitor.result.settled) result = monitor.result;
      else {
        // A short run may finish before the first live poll.
        const complete = createSpiceSettleMonitor(input);
        await readNativeSpiceRows(raw, candidate, (row) => complete.accept(row), signal, null);
        result = complete.result;
      }
      return log;
    });
    const { label, unit } = trace;
    return { ...result, stoppedEarly, label, unit, version: solver.version };
  });
}

/** @returns {Promise<import('../domain/spice').SimulationResult>} */
export async function runSimulation(
  deck,
  signal,
  modelStore,
  root,
  onSamples,
  resultFiles,
  config,
  profile,
) {
  const prepared = await prepareSimulation(deck, signal, modelStore, root, profile);
  const { solver, key } = prepared;
  deck = prepared.deck;
  const cached = resultFiles
    ? await readPreparedResult(prepared, resultFiles, signal)
    : completedResults.get(key);
  if (cached && (!deck.traces.some((trace) => trace.dissipation) || cached.dissipation))
    return validatedSimulationResult(cached, deck);
  return withSpiceDirectory(prepared, signal, async (directory) => {
    const runtime = spiceRuntime(root);
    const attempt = await runSpiceAttempts(
      prepared.decks,
      signal,
      async (candidate, index) => {
        if (index) {
          for (const name of ['waveforms.raw', 'waveforms.txt'])
            await rm(path.join(directory, name), { force: true });
        }
        await writeFile(path.join(directory, 'circuit.cir'), liveSpiceNetlist(candidate), 'utf8');
        const inspect =
          profile || (index === 0 && prepared.decks.length > 1)
            ? convergenceProgress(candidate, Boolean(profile))
            : undefined;
        const samples =
          onSamples || inspect
            ? createSpiceRawReader(
                path.join(directory, 'waveforms.raw'),
                candidate,
                onSamples || (async () => {}),
                inspect,
              )
            : undefined;
        return launchSpice(candidate, solver, runtime, directory, signal, samples, undefined, profile);
      },
      () => onSamples?.({ reset: true }),
      profile,
    ).catch((error) => {
      if (error.code === 'OPENPE_SPICE_POLICY_EXHAUSTED')
        error.solverSha256 = prepared.identity.solverSha256;
      throw error;
    });
    deck = attempt.deck;
    const log = attempt.log;
    if (signal.aborted) throw new Error('Simulation cancelled.');
    const file = path.join(directory, 'waveforms.txt');
    await stat(file).catch(() => {
      throw new Error(`ngspice produced no waveforms.\n${String(log).slice(-6000)}`);
    });
    let data;
    try {
      data = await readWaveforms(file, deck, signal);
      const dissipation = await readNativeSpiceDissipation(
        path.join(directory, 'waveforms.raw'),
        deck,
        signal,
      );
      if (dissipation) data.dissipation = dissipation;
    } catch (error) {
      throw new Error(`${error.message}\n${String(log).slice(-6000)}`);
    }
    signal.throwIfAborted();
    const result = { ...data, version: solver.version, log: String(log).slice(-16000) };
    if (resultFiles) {
      await writeFile(path.join(directory, 'solver.log'), String(log), 'utf8');
      try {
        await resultFiles.write(
          key,
          directory,
          result,
          signal,
          deck,
          config,
          profile
            ? { ...prepared.identity, solverPolicy: profile, attempts: attempt.attempts }
            : prepared.identity,
        );
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(
          `Could not save the completed SPICE run. Check the project spice folder and available disk space. ${error.message}`,
        );
      }
    }
    if (!resultFiles) completedResults.set(key, result);
    return result;
  });
}

export function registerSpice(
  app,
  runner = runSimulation,
  detector = detectSpice,
  dataDir,
  modelFetcher = fetch,
  modelFiles,
  plugins,
  resultFiles,
  resultLoader = findSimulationResult,
  projectRoot,
  preparedModelRoot,
  measure,
  analysisRoot,
) {
  const modelStore = dataDir
    ? createSimulationModelStore(dataDir, modelFetcher, projectRoot, preparedModelRoot)
    : undefined;
  const offlineModelStore = dataDir
    ? createSimulationModelStore(
        dataDir,
        async () => {
          const error = new Error(
            'The referenced simulation model file is missing. Restore the referenced model folder, or prepare the example files with npm run simulation:download-examples. Run does not download referenced models.',
          );
          error.code = 'OPENPE_MODEL_FILES_MISSING';
          throw error;
        },
        projectRoot,
        preparedModelRoot,
      )
    : undefined;
  let active = null;
  const detections = new Set();
  const lookups = new Set();
  const modelSelections = new Map();
  const modelSearches = new Map();
  const encryptedTiImports = new Set();
  const measurements = createSpiceMeasurementCache();
  const checkpoints = createSpiceCheckpoints();
  const unsubscribe = plugins?.subscribe((_id, state) => {
    if (_id !== 'spice-simulation@openpe') return;
    if (state.installed && state.enabled) return;
    active?.abort();
    for (const control of detections) control.abort();
    for (const control of lookups) control.abort();
    for (const control of modelSelections.values()) control.abort();
    modelSearches.clear();
    measurements.clear();
    checkpoints.clear();
  });
  function prepareRequest(body, mode = 'run', inputField) {
    const loadOnly = mode === 'load';
    const readOnly = mode !== 'run';
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) => !['source', 'config', 'fileId'].includes(key) && key !== inputField,
      ) ||
      typeof body.source !== 'string' ||
      (body.fileId !== undefined &&
        (typeof body.fileId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.fileId)))
    )
      throw new Error('Send a project source and transient settings.');
    const project = parseProject(body.source);
    const config =
      body.config === undefined && loadOnly ? undefined : validateSpiceConfig(body.config);
    const deck =
      config === undefined
        ? undefined
        : buildSpiceDeck(spiceCircuitForPages(projectSchematicPages(project)), config);
    const store = (id, signal) =>
      (readOnly || project.simulationModels?.some((model) => model.id === id)
        ? offlineModelStore
        : modelStore)?.(id, signal);
    const files =
      readOnly && modelFiles ? { read: modelFiles.read, write: async () => {} } : modelFiles;
    const projectModels = projectSimulationModels(project, store, files, body.fileId);
    let projectResults;
    if (resultFiles) {
      if (body.fileId) projectResults = resultFiles.forProject(body.fileId);
      if (!projectResults && !loadOnly)
        throw new Error('Save the project before running a simulation.');
    }
    return { project, config, deck, projectModels, projectResults };
  }
  async function loadCompleted(prepared, signal, consumeWaveform = undefined) {
    let { config, deck } = prepared;
    let files = prepared.projectResults;
    if (!files) return { result: null };
    let savedKey, waveform;
    if (config === undefined) {
      const saved = await files.readSettings(signal);
      signal.throwIfAborted();
      if (!saved) return { result: null };
      config = saved.config;
      try {
        deck = buildSpiceDeck(
          spiceCircuitForPages(projectSchematicPages(prepared.project)),
          config,
        );
      } catch {
        return { result: null };
      }
      savedKey = saved.key;
    }
    if (savedKey || consumeWaveform) {
      const original = files;
      files = {
        ...original,
        async read(key, current, requestSignal, identity) {
          if (savedKey && key !== savedKey) return null;
          if (!consumeWaveform) return original.read(key, current, requestSignal, identity);
          const completed = await original.readWithWaveform(
            key,
            current,
            requestSignal,
            identity,
            (nativeRecord) => consumeWaveform(current, nativeRecord, requestSignal),
          );
          if (!completed) return null;
          waveform = completed.waveform;
          return completed.result;
        },
      };
    }
    const result = await resultLoader(deck, signal, prepared.projectModels.store, files);
    signal.throwIfAborted();
    await plugins?.require('spice-simulation@openpe');
    return {
      result: result ? validatedSimulationResult(result, deck) : null,
      config,
      deck,
      ...(waveform !== undefined && { waveform }),
    };
  }
  app.post('/api/simulation/result', async (req, res) => {
    const control = new AbortController();
    try {
      await plugins?.require('spice-simulation@openpe');
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    let prepared;
    try {
      prepared = prepareRequest(req.body, 'load');
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    lookups.add(control);
    res.on('close', () => control.abort());
    try {
      const { result, config } = await loadCompleted(prepared, control.signal);
      if (!res.destroyed) {
        if (control.signal.aborted)
          res.status(409).json({ error: 'Simulation result lookup cancelled.' });
        else res.json({ result, ...(result ? { config } : {}) });
      }
    } catch (error) {
      if (!res.destroyed)
        res.status(control.signal.aborted ? 409 : 422).json({
          error: control.signal.aborted
            ? 'Simulation result lookup cancelled.'
            : publicSpiceFailure(error).message,
        });
    } finally {
      lookups.delete(control);
    }
  });
  const tiModelRequest = (field, parse, prepare) => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await plugins?.require('spice-simulation@openpe');
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    const { fileId, [field]: input } = req.body ?? {};
    const value = parse(input);
    if (
      !value ||
      typeof fileId !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(fileId) ||
      Object.keys(req.body).length !== 2
    )
      return res.status(400).json({
        error: 'Enter a TI product number or choose a reviewed TI model for an open project.',
      });
    if (!modelStore || !modelFiles?.location)
      return res.status(403).json({ error: 'Use the desktop app to choose TI models.' });
    if (modelSelections.has(fileId))
      return res.status(409).json({ error: 'Wait for the current TI model request to finish.' });
    const control = new AbortController();
    modelSelections.set(fileId, control);
    res.on('close', () => control.abort());
    try {
      const location = modelFiles.location(fileId);
      const result = await prepare(value, fileId, control.signal);
      control.signal.throwIfAborted();
      await plugins?.require('spice-simulation@openpe');
      control.signal.throwIfAborted();
      if (modelFiles.location(fileId) !== location)
        throw new Error('The project location changed. Choose the TI model again.');
      if (field === 'partNumber') {
        modelSearches.delete(fileId);
        modelSearches.set(fileId, { models: result.models, expires: Date.now() + 600000 });
        if (modelSearches.size > 12) modelSearches.delete(modelSearches.keys().next().value);
      }
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed)
        res.status(control.signal.aborted ? 409 : 422).json({
          error: control.signal.aborted ? 'TI model selection cancelled.' : error.message,
          ...(!control.signal.aborted && error instanceof TiEncryptedModelError
            ? { code: error.code }
            : {}),
        });
    } finally {
      modelSelections.delete(fileId);
    }
  };
  app.post(
    '/api/simulation/ti-model-search',
    tiModelRequest('partNumber', tiProductNumber, async (part, _fileId, signal) => {
      const result = await searchTiModels(part, modelFetcher, signal);
      for (const model of result.models)
        if (!model.modelId && encryptedTiImports.has(model.archive)) model.encryption = 'encrypted';
      return result;
    }),
  );
  app.post(
    '/api/simulation/ti-model',
    tiModelRequest(
      'archive',
      (archive) => typeof archive === 'string' && /^[A-Z0-9]{6,16}$/.test(archive) && archive,
      async (archive, fileId, signal) => {
        const search = modelSearches.get(fileId);
        const choice = search?.models.find((model) => model.archive === archive);
        if (!choice || search.expires <= Date.now())
          throw new Error('Search TI again and select a package from the current results.');
        if (
          choice.encryption === 'encrypted' ||
          (!choice.modelId && encryptedTiImports.has(archive))
        )
          throw new TiEncryptedModelError();
        if (!choice.modelId) {
          try {
            return {
              libraries: await importTiModelArchive(dataDir, archive, modelFetcher, signal),
            };
          } catch (error) {
            if (error instanceof TiEncryptedModelError) {
              choice.encryption = 'encrypted';
              encryptedTiImports.add(archive);
              if (encryptedTiImports.size > 64)
                encryptedTiImports.delete(encryptedTiImports.values().next().value);
            }
            throw error;
          }
        }
        const source = controllerModelSources.find((model) => model.id === choice.modelId);
        const model = simulationModelDefinitions.find((entry) => entry.id === source.id);
        const bytes =
          (await modelFiles.read(fileId, model)) ?? (await modelStore(model.id, signal));
        signal.throwIfAborted();
        const { models, issues } = spiceModelDeclarations(verifyProjectModelBytes(model, bytes));
        const declaration = models.find(({ name }) => name === source.subcircuit);
        if (!declaration) throw new Error('The verified TI model declaration is unavailable.');
        return { libraries: [{ path: model.file, models: [declaration], issues }] };
      },
    ),
  );
  app.get('/api/simulation/status', async (_req, res) => {
    try {
      await plugins?.require('spice-simulation@openpe');
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    const control = new AbortController();
    detections.add(control);
    res.on('close', () => control.abort());
    try {
      const status = await detector(control.signal);
      if (control.signal.aborted)
        return res.status(409).json({
          error: 'Simulation cancelled. Check SPICE Simulation in Plugins > Marketplace.',
        });
      res.json(
        status.available
          ? { available: true, version: status.version }
          : { available: false, error: status.error },
      );
    } catch (error) {
      if (!res.destroyed) res.status(500).json({ error: error.message });
    } finally {
      detections.delete(control);
    }
  });
  async function runAnalysis(operation, deck, input, signal, store, scope) {
    if (operation === 'measure' && measure) return measure(deck, input, signal, store);
    if (operation === 'measure' || operation === 'measure-batch') {
      const batch = operation === 'measure' ? { points: [input] } : input;
      const result = await runSpiceMeasurementBatch(deck, batch, signal, store, analysisRoot, {
        store: measurements,
        scope,
      });
      return operation === 'measure' ? result.measurements[0] : result;
    }
    if (operation === 'settle') return runSpiceSettle(deck, input, signal, store, analysisRoot);
    const unsupported = checkpointSupportError(deck);
    if (unsupported) throw new Error(unsupported);
    const prepared = await prepareSimulation(deck, signal, store, analysisRoot);
    const runtime = spiceRuntime(analysisRoot);
    const launch = async (directory, netlist) => {
      await writeFile(path.join(directory, 'circuit.cir'), netlist, { encoding: 'utf8', signal });
      return launchSpice(prepared.deck, prepared.solver, runtime, directory, signal);
    };
    if (operation === 'checkpoint') {
      const traces = input.probes.map((target) =>
        measurementTrace(deck, { target, time: input.time }),
      );
      let checkpoint;
      await runSpiceAttempts(prepared.decks, signal, async (candidate) => {
        checkpoint = await captureSpiceCheckpoint(
          { ...prepared, deck: candidate },
          { traces, time: input.time },
          signal,
          launch,
        );
        return '';
      });
      signal.throwIfAborted();
      return checkpoints.save(scope, prepared.key, checkpoint, input.probes);
    }
    const checkpoint = checkpoints.read(scope, input.id, prepared.key);
    const points = input.points.map((point) => ({
      time: point.time,
      trace: measurementTrace(deck, point),
    }));
    const result = await resumeSpiceCheckpoint(
      checkpoint,
      { points, end: Math.max(...points.map(({ time }) => time)) },
      signal,
      launch,
    );
    return { ...result, cached: false };
  }
  async function analysisRequest(operation, req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await plugins?.require('spice-simulation@openpe');
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    if (active)
      return res
        .status(409)
        .json({ error: 'A simulation is already running. Stop it or wait for it to finish.' });
    let prepared, input, location;
    const inputField = operation === 'measure' ? 'measurement' : 'input';
    try {
      input = validateSpiceAnalysisInput(operation, req.body?.[inputField]);
      prepared = prepareRequest(req.body, 'analysis', inputField);
      if (operation === 'measure') measurementTrace(prepared.deck, input);
      location = req.body.fileId && modelFiles?.location?.(req.body.fileId);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const control = new AbortController();
    active = control;
    res.once('close', () => control.abort());
    if (res.destroyed) control.abort();
    try {
      const scope = JSON.stringify([
        req.body.fileId ?? null,
        location ?? null,
        prepared.project.id,
      ]);
      const result = await runAnalysis(
        operation,
        prepared.deck,
        input,
        control.signal,
        prepared.projectModels.store,
        scope,
      );
      control.signal.throwIfAborted();
      await plugins?.require('spice-simulation@openpe');
      control.signal.throwIfAborted();
      if (
        (resultFiles && !resultFiles.forProject(req.body.fileId)) ||
        (req.body.fileId && modelFiles?.location?.(req.body.fileId) !== location)
      )
        throw new Error('The saved project destination changed. Start the analysis again.');
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed) {
        const { message, ...details } = publicSpiceFailure(error);
        res.status(control.signal.aborted ? 409 : 422).json({ error: message, ...details });
      }
    } finally {
      if (active === control) active = null;
    }
  }
  for (const [index, route] of spiceAnalysisRoutes.entries()) {
    app.post(route, (req, res) => analysisRequest(analysisOperations[index], req, res));
  }
  app.post('/api/simulation/transient', async (req, res) => {
    try {
      await plugins?.require('spice-simulation@openpe');
    } catch (error) {
      return res.status(403).json({ error: error.message });
    }
    if (active)
      return res
        .status(409)
        .json({ error: 'A simulation is already running. Stop it or wait for it to finish.' });
    let deck, config, projectModels, projectResults;
    try {
      ({ deck, config, projectModels, projectResults } = prepareRequest(req.body));
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const control = new AbortController();
    active = control;
    res.on('close', () => control.abort());
    const streaming = /(?:^|,)\s*text\/event-stream(?:\s*;|\s*$)/i.test(req.get('accept') || '');
    if (streaming) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.flushHeaders();
    }
    try {
      if (streaming) await sendSpiceEvent(res, { type: 'started' }, control.signal);
      const result = await runner(
        deck,
        control.signal,
        projectModels.store,
        streaming
          ? (samples) =>
              sendSpiceEvent(
                res,
                samples.reset ? { type: 'retry' } : { type: 'samples', ...samples },
                control.signal,
              )
          : undefined,
        projectResults,
        config,
      );
      if (!control.signal.aborted) {
        const completed = {
          ...result,
          ...(projectModels.models.length ? { simulationModels: projectModels.models } : {}),
        };
        if (streaming) {
          await sendSpiceEvent(res, { type: 'result', result: completed }, control.signal);
          res.end();
        } else res.json(completed);
      } else if (!res.destroyed && streaming) {
        res.end(`data: ${JSON.stringify({ type: 'error', message: 'Simulation cancelled.' })}\n\n`);
      } else if (!res.destroyed)
        res.status(409).json({
          error: 'Simulation cancelled. Check SPICE Simulation in Plugins > Marketplace.',
        });
    } catch (error) {
      if (!res.destroyed) {
        const { message, ...details } = publicSpiceFailure(error);
        if (streaming)
          res.end(`data: ${JSON.stringify({ type: 'error', message, ...details })}\n\n`);
        else res.status(422).json({ error: message, ...details });
      }
    } finally {
      if (active === control) active = null;
    }
  });
  return {
    /** Prepare a PCB project's current, granted completed-waveform read. */
    prepareCompletedWaveform(body) {
      let prepared;
      try {
        prepared = prepareRequest(body, 'load');
      } catch {
        throw new Error('Send valid current project source and a saved project file ID.');
      }
      if (!prepared.project.pcb) throw new Error('Open a PCB to import SPICE inputs.');
      if (!prepared.projectResults) throw new Error('Save the project to import SPICE inputs.');
      return {
        async read(signal, consume) {
          const { result, waveform } = await loadCompleted(prepared, signal, consume);
          return result ? (waveform ?? null) : null;
        },
        assertDestination: () => prepared.projectResults.assertDestination(),
      };
    },
    /** Shared read-only completed-result port. It never launches a solver or downloads. */
    async readCompleted(body, signal) {
      await plugins?.require('spice-simulation@openpe');
      const control = new AbortController();
      const abort = () => control.abort();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) control.abort();
      lookups.add(control);
      try {
        return await loadCompleted(prepareRequest(body, 'load'), control.signal);
      } finally {
        lookups.delete(control);
        signal.removeEventListener('abort', abort);
      }
    },
    close() {
      unsubscribe?.();
      active?.abort();
      for (const c of detections) c.abort();
      for (const c of lookups) c.abort();
      for (const c of modelSelections.values()) c.abort();
      measurements.clear();
      checkpoints.clear();
    },
  };
}
