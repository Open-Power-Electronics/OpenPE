import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, stat, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseProject, projectSchematicPages } from '../../../server/generated/project-format.mjs';
import {
  buildSpiceDeck,
  spiceCircuitForPages,
  validatedSimulationResult,
} from './spice-format.mjs';
import { validateSpiceConfig } from '../../../server/project/spice-files.mjs';
import { createSimulationModelStore } from '../../../server/example-models.mjs';
import { spiceRuntime } from './spice-runtime.mjs';
import { projectSimulationModels } from '../../../server/project/models.mjs';
import { verifyProjectModelBytes } from '../../../server/project/model-files.mjs';
import { controllerModelSources } from '../../../server/generated/reference-model-format.mjs';
import { simulationModelDefinitions } from '../../../server/generated/simulation-model-format.mjs';
import { spiceModelDeclarations } from './spice-model-declarations.cjs';
import { searchTiModels, tiProductNumber } from './ti-model-search.mjs';
import { importTiModelArchive, TiEncryptedModelError } from './ti-model-import.mjs';
import { createSpiceResultCache } from './spice-cache.mjs';
import { createSpiceRawReader, liveSpiceNetlist } from './spice-raw.mjs';
import { sendSpiceEvent } from './spice-events.mjs';
import { readNativeSpiceDissipation, readWaveforms } from './spice-waveforms.mjs';
import { adaptSpiceModels } from './spice-model-adapters.mjs';
export { parseWaveforms } from './spice-waveforms.mjs';
import { spiceFailure, publicSpiceFailure } from './spice-errors.mjs';
import {
  spiceConvergenceDecks,
  runSpiceAttempts,
  convergenceProgress,
  convergencePolicy,
} from './spice-convergence.mjs';

const exec = promisify(execFile);
const completedResults = createSpiceResultCache();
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
export async function prepareSimulation(deck, signal, modelStore, root) {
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
  const decks = spiceConvergenceDecks(deck);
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
          convergencePolicy,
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

function solverIdentity(prepared) {
  return { ...prepared.identity, solverVersion: prepared.solver.version };
}
async function readPreparedResult(prepared, resultFiles, signal, onStorage = undefined) {
  return resultFiles.read(prepared.key, prepared.deck, signal, solverIdentity(prepared), onStorage);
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

function launchSpice(deck, solver, runtime, directory, signal, samples) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      solver.executable,
      [
        '-n',
        ...(deck.modelId || deck.compatibility
          ? ['-D', `ngbehavior=${deck.compatibility || 'ps'}`]
          : []),
        '-b',
        'circuit.cir',
      ],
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
    const samplePoll = samples
      ? setInterval(() => {
          void samples.poll().catch((error) => stop(error.message, error.code));
        }, 200)
      : undefined;
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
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
    child.on('close', async (code) => {
      clearInterval(samplePoll);
      signal.removeEventListener('abort', cancel);
      try {
        await samples?.close();
      } catch (error) {
        failure ||= error.message;
      }
      if (failure || solverFailed || code !== 0)
        reject(
          Object.assign(spiceFailure(output, failure), failureCode ? { code: failureCode } : {}),
        );
      else resolve(output);
    });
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
  keepFullWaveforms = true,
) {
  if (typeof keepFullWaveforms !== 'boolean') throw new Error('Invalid SPICE storage setting.');
  const prepared = await prepareSimulation(deck, signal, modelStore, root);
  const { solver, key } = prepared;
  deck = prepared.deck;
  let hasFullWaveforms = false;
  const cached = resultFiles
    ? await readPreparedResult(prepared, resultFiles, signal, (full) => {
        hasFullWaveforms = full;
      })
    : completedResults.get(key);
  if (cached && (!deck.traces.some((trace) => trace.dissipation) || cached.dissipation)) {
    if (!resultFiles || keepFullWaveforms === hasFullWaveforms)
      return validatedSimulationResult(cached, deck);
    if (!keepFullWaveforms) return resultFiles.compact(key, deck, signal, solverIdentity(prepared));
    // Full native samples can only be regenerated by a successful new solve.
  }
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
          index === 0 && prepared.decks.length > 1 ? convergenceProgress(candidate) : undefined;
        const samples =
          onSamples || inspect
            ? createSpiceRawReader(
                path.join(directory, 'waveforms.raw'),
                candidate,
                onSamples || (async () => {}),
                inspect,
              )
            : undefined;
        return launchSpice(candidate, solver, runtime, directory, signal, samples);
      },
      () => onSamples?.({ reset: true }),
    );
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
          prepared.identity,
          keepFullWaveforms,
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
  const unsubscribe = plugins?.subscribe((_id, state) => {
    if (_id !== 'spice-simulation@openpe') return;
    if (state.installed && state.enabled) return;
    active?.abort();
    for (const control of detections) control.abort();
    for (const control of lookups) control.abort();
    for (const control of modelSelections.values()) control.abort();
    modelSearches.clear();
  });
  function prepareRequest(body, mode = 'run') {
    const loadOnly = mode === 'load';
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) =>
          !['source', 'config', 'fileId'].includes(key) &&
          (loadOnly || key !== 'keepFullWaveforms'),
      ) ||
      (Object.hasOwn(body, 'keepFullWaveforms') && typeof body.keepFullWaveforms !== 'boolean') ||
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
      (loadOnly || project.simulationModels?.some((model) => model.id === id)
        ? offlineModelStore
        : modelStore)?.(id, signal);
    const files =
      loadOnly && modelFiles ? { read: modelFiles.read, write: async () => {} } : modelFiles;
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
    const original = prepared.projectResults;
    if (!original) return { result: null };
    let savedKey, waveform, keepFullWaveforms;
    if (config === undefined) {
      const saved = await original.readSettings(signal);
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
    const files = {
      ...original,
      async read(key, current, requestSignal, identity) {
        if (savedKey && key !== savedKey) return null;
        if (!consumeWaveform)
          return original.read(key, current, requestSignal, identity, (full) => {
            keepFullWaveforms = full;
          });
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
    const result = await resultLoader(deck, signal, prepared.projectModels.store, files);
    signal.throwIfAborted();
    await plugins?.require('spice-simulation@openpe');
    return {
      result: result ? validatedSimulationResult(result, deck) : null,
      config,
      deck,
      ...(waveform !== undefined && { waveform }),
      keepFullWaveforms,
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
      const { result, config, keepFullWaveforms } = await loadCompleted(prepared, control.signal);
      if (!res.destroyed) {
        if (control.signal.aborted)
          res.status(409).json({ error: 'Simulation result lookup cancelled.' });
        else res.json({ result, ...(result ? { config, keepFullWaveforms } : {}) });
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
          error: 'Simulation cancelled. Check SPICE in Plugins > Marketplace.',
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
        req.body.keepFullWaveforms,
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
          error: 'Simulation cancelled. Check SPICE in Plugins > Marketplace.',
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
    },
  };
}
