import {
  createRuntimePlugins,
  registerRuntimePlugins,
  readPluginPackage,
} from '../plugins/runtime/host.mjs';
import express from 'express';
import {
  createComponentModelStore,
  registerComponentModels,
} from './assembly/component-models.mjs';
import { componentStepRequestBytes } from './generated/component-step-format.mjs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { atomicWrite } from './atomic-write.mjs';
import { createWorkspaceRecoveryStore } from './workspace-storage.mjs';
export { sessionTitle } from './generated/workspace-format.mjs';
import { MAX_PROJECT_REQUEST_BYTES } from './generated/project-format.mjs';
import {
  validateAnnotations,
  validateLayoutAnnotationContext,
} from './generated/annotation-format.mjs';
import { validateAgentFiles } from './generated/agent-file-format.mjs';
import { registerAgentPdf } from './agent/pdf.mjs';
import {
  agentPromptContext,
  validateAgentWorkspaceContext,
} from './generated/agent-context-format.mjs';
import { detectAgents, runAgent, runRawAgent } from './agent/service.mjs';
import {
  isAgentProvider,
  isProviderReasoningEffort,
  validAgentModelId,
  validModelDiscovery,
  validDeepSeekReasoningOverride,
} from './generated/agent-provider-format.mjs';
import { createAgentCapabilityBridge } from './agent/agent-capabilities.mjs';
import { createTurnEmitter } from './agent/events.mjs';
import { agentQuestions, createAgentQuestionBridge } from './agent/questions.mjs';
import { createAgentInputBridge } from './agent/input.mjs';
import { createAgentNativeSessions, validContinuation } from './agent/native-sessions.mjs';
import { listAgentModels } from './agent/models.mjs';
import { createPluginService, registerPlugins } from './plugins/providers.mjs';
import { createWorkbenchPlugins, registerWorkbenchPlugins } from './plugins/workbench.mjs';
import { PCB_DESIGN_PLUGIN_ID as pcbDesignPluginId } from '../plugins/catalog.mjs';
import {
  createPcbDesignGuidance,
  registerPcbDesignGuidance,
} from '../plugins/pe-layout-skill/host/guidance.mjs';
import { createLibraryService } from './library/service.mjs';
import { libraryAssetFailure } from './library/asset-error.mjs';
import { registerLibraryDatasheetPreview } from './library/datasheets.mjs';
import { sendLibraryPreview } from './library/preview-response.mjs';
import { isLibraryPriceRequest } from './library/prices.mjs';
import {
  isOnlineLibrary,
  libraryRequirements,
  librarySources,
  supportsLibraryRequirement,
} from './generated/library-format.mjs';
import { registerAppearance } from './appearance.mjs';
import { registerAgentSettings } from './agent/settings.mjs';
import { createAgentCliSettings } from './agent/cli-settings.mjs';
import { modelRequestPaths } from '../plugins/spice-simulation/host/model-service.mjs';
import {
  registerSpice,
  runSimulation,
  detectSpice,
  findSimulationResult,
} from '../plugins/spice-simulation/host/spice.mjs';
import { registerThermal } from '../plugins/layout-thermal/host/thermal.mjs';
import { registerPowerSimulation } from '../plugins/power-simulation/host/power.mjs';
import { detectPulsim, runPulsim } from '../plugins/power-simulation/host/pulsim-runtime.mjs';
import {
  powerIntegritySpiceInputsRoute,
  registerPowerIntegritySpice,
} from '../plugins/power-integrity/host/spice-import.mjs';
import {
  detectThermal,
  runThermalSimulation,
} from '../plugins/layout-thermal/host/thermal-runtime.mjs';
import { createModelCadPreviewService, runModelCadStep } from './model-cad-kernel.mjs';
import { createDatasheetService, registerDatasheets } from './datasheets.mjs';
import { createRawKiCadSession, rawKiCadExtensions } from './agent/raw-kicad-chat.mjs';
export async function startServer({
  dataDir,
  staticDir = /** @type {string | undefined} */ (undefined),
  port = 0,
  devOrigin = /** @type {string | undefined} */ (undefined),
  agentRunner = runAgent,
  rawAgentRunner = runRawAgent,
  agentDetector = detectAgents,
  modelLister = listAgentModels,
  pluginServiceFactory = createPluginService,
  libraryRoot = '',
  packedLibraries = false,
  nextpcbFetcher = fetch,
  jlcpcbFetcher = fetch,
  catalogConnections = {},
  libraryModelFetcher = fetch,
  priceFetcher = fetch,
  simulationRunner = runSimulation,
  simulationDetector = detectSpice,
  simulationResultLoader = findSimulationResult,
  simulationRoot = undefined,
  thermalRoot = undefined,
  powerSimulationRoot = undefined,
  powerRunner = runPulsim,
  powerDetector = detectPulsim,
  thermalRunner = runThermalSimulation,
  thermalDetector = detectThermal,
  modelCadPreviewFactory = createModelCadPreviewService,
  componentStepRunner = runModelCadStep,
  datasheetFetcher = fetch,
  datasheetRoots = undefined,
  datasheetServiceFactory = createDatasheetService,
  simulationModelFetcher = fetch,
  simulationModelFiles = /** @type {{
    location?: (fileId: string) => string | null,
    read: (fileId: string, model: { id: string, file: string, sha256: string }) => Promise<Buffer | null>,
    write: (fileId: string, model: { id: string, file: string, sha256: string }, bytes: Buffer) => Promise<void>,
  } | undefined} */ (undefined),
  componentModelFiles = /** @type {{resolve: (fileId: string) => string | null | undefined} | undefined} */ (
    undefined
  ),
  simulationProjectRoot = undefined,
  simulationResultFiles = /** @type {{ forProject(fileId: string): ReturnType<typeof import('./project/spice-files.mjs').createProjectSpiceStore> | null } | undefined} */ (
    undefined
  ),
  thermalResultFiles = /** @type {{ forProject(fileId: string): ReturnType<typeof import('./project/thermal-files.mjs').createProjectThermalStore> | null } | undefined} */ (
    undefined
  ),
  powerResultFiles = /** @type {{ forProject(fileId: string): ReturnType<typeof import('./project/power-files.mjs').createProjectPowerStore> | null } | undefined} */ (
    undefined
  ),
}) {
  await mkdir(dataDir, { recursive: true });
  const cwd = path.join(dataDir, 'agent-workspace');
  await mkdir(cwd, { recursive: true });
  const token = randomBytes(32).toString('hex');
  const app = express();
  const libraries = createLibraryService({
    root: libraryRoot || undefined,
    packed: packedLibraries,
    dataDir,
    nextpcbFetcher,
    jlcpcbFetcher,
    catalogConnections,
    modelFetcher: libraryModelFetcher,
    priceFetcher,
    datasheetFetcher,
  });
  const modelCadPreviews = modelCadPreviewFactory({ resourceRoot: thermalRoot });
  const componentModels = createComponentModelStore(dataDir, libraries.parseStep);
  let base = '';
  const active = new Map();
  const nativeSessions = createAgentNativeSessions();
  const nativeTurns = new Set();
  const resumedTurns = new Set();
  let closing;
  function resetAgentSessions() {
    nativeSessions.clear();
    for (const control of resumedTurns) control.abort();
  }
  function nativeSessionOwner(req, body) {
    return JSON.stringify([req.get('origin') ?? null, body.sessionId, body.nativeSessionOwner]);
  }
  const agentBridges = new Map();
  const questionBridges = new Map();
  const inputBridges = new Map();
  const apiResponses = new Set();
  const rawKiCad = createRawKiCadSession();
  const recovery = createWorkspaceRecoveryStore(dataDir);
  function openQuestionBridge(provider, sessionId, origin, emit, signal) {
    const bridge = createAgentQuestionBridge({ sessionId, origin, emit, signal });
    questionBridges.set(bridge.id, { ...bridge, provider });
    return {
      ...bridge,
      url: `${base}/api/agent-questions/${bridge.id}`,
      close() {
        bridge.close();
        questionBridges.delete(bridge.id);
      },
    };
  }
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!devOrigin && req.path === '/openpe-kernel-worker.js') res.vary('Sec-Fetch-Dest');
    if (!devOrigin)
      res.setHeader(
        'Content-Security-Policy',
        req.path === '/openpe-kernel-worker.js' && req.get('Sec-Fetch-Dest') === 'worker'
          ? "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
          : "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
      );
    next();
  });
  app.use((req, res, next) => {
    if (!['127.0.0.1', 'localhost'].includes(req.hostname))
      return res.status(403).json({ error: 'Invalid host.' });
    const origin = req.get('origin');
    if (origin && origin !== base && origin !== devOrigin)
      return res.status(403).json({ error: 'Cross-origin request rejected.' });
    if (origin && origin === devOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-OpenPE-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use('/api', (req, res, next) => {
    const isPost = req.method === 'POST';
    const isRawChat = isPost && req.path === '/raw-kicad/chat';
    const isQuestion =
      isPost && (req.path === '/chat/answer' || /^\/agent-questions\/[^/]+\/?$/i.test(req.path));
    const isAgentDiscovery = req.method === 'GET' && ['/agents', '/models'].includes(req.path);
    if (rawKiCad.active() ? !isRawChat && !isAgentDiscovery && !isQuestion : isRawChat) {
      if (req.get('x-openpe-token') !== token)
        return res.status(401).json({ error: 'Session expired. Restart OpenPE.' });
      return res.status(409).json({ error: 'This action is unavailable in the current mode.' });
    }
    apiResponses.add(res);
    res.once('close', () => apiResponses.delete(res));
    next();
  });
  // CLI adapters receive only a per-turn capability token, never the service token.
  app.post('/api/agent-tools/:bridgeId', express.json({ limit: '32mb' }), async (req, res) => {
    const bridge = agentBridges.get(req.params.bridgeId);
    if (!bridge?.authorized(req.get('x-openpe-agent-token')))
      return res.status(401).json({ error: 'Agent capability connection expired.' });
    try {
      const result = await bridge.call(req.body?.tool, req.body?.arguments);
      if (!res.destroyed) res.json({ result });
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: String(error.message).slice(0, 4000) });
    }
  });
  app.post('/api/agent-questions/:bridgeId', express.json({ limit: '256kb' }), async (req, res) => {
    const bridge = questionBridges.get(req.params.bridgeId);
    if (!bridge?.authorized(req.get('x-openpe-agent-token')))
      return res.status(401).json({ error: 'Agent question connection expired.' });
    const control = new AbortController();
    const disconnect = () => control.abort();
    res.once('close', disconnect);
    if (res.destroyed) control.abort();
    try {
      const questions = agentQuestions(bridge.provider, req.body?.questions);
      const answers = await bridge.ask(questions, control.signal);
      if (!res.destroyed) res.json({ answers });
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: String(error.message).slice(0, 4000) });
    } finally {
      res.off('close', disconnect);
    }
  });
  app.use('/api', (req, res, next) => {
    if (req.get('x-openpe-token') !== token)
      return res.status(401).json({ error: 'Session expired. Restart OpenPE.' });
    next();
  });
  registerLibraryDatasheetPreview(app, '/api/library-datasheet', libraries);
  const closeAgentPdf = registerAgentPdf(app);
  // Recovery envelopes JSON-escape an already bounded project source string.
  app.use('/api/state', express.json({ limit: '96mb' }));
  app.use('/api/component-model/library', express.json({ limit: '2kb' }));
  app.use('/api/component-model/draw', express.json({ limit: componentStepRequestBytes }));
  const projectRequest = express.json({ limit: MAX_PROJECT_REQUEST_BYTES });
  app.use(
    [
      '/api/simulation/transient',
      '/api/simulation/result',
      '/api/thermal/run',
      '/api/thermal/result',
      '/api/thermal/spice-sources',
      '/api/power-simulation/run',
      '/api/power-simulation/result',
      powerIntegritySpiceInputsRoute,
      '/api/component-model',
    ],
    projectRequest,
  );
  app.use(modelRequestPaths, express.json({ limit: '2kb' }), (error, _req, res, next) => {
    if (error.type === 'entity.too.large')
      return res.status(413).json({ error: 'SPICE model requests are limited to 2 KiB.' });
    if (error.type === 'entity.parse.failed')
      return res.status(400).json({ error: 'Invalid SPICE model request.' });
    next(error);
  });
  app.use('/api/chat/tool-result', express.json({ limit: '40mb' }));
  app.use(['/api/chat/steer', '/api/agent-settings'], express.json({ limit: '128kb' }));
  app.use('/api/raw-kicad/chat', express.json({ limit: '256kb' }));
  app.use('/api/chat', express.json({ limit: '32mb' }));
  app.use(['/api/model-cad/preview', '/api/model-cad/prepare'], express.json({ limit: '512kb' }));
  app.use('/api/runtime-plugins/run', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', (_req, res, next) => {
    if (!res.destroyed) next();
  });
  const closeComponentModels = registerComponentModels(
    app,
    componentModels,
    libraries,
    componentModelFiles,
    componentStepRunner,
    thermalRoot,
    packedLibraries,
  );
  registerAppearance(app, dataDir, atomicWrite);
  const agentNotificationsEnabled = registerAgentSettings(app, dataDir, atomicWrite);
  const datasheets = datasheetServiceFactory({ request: datasheetFetcher, roots: datasheetRoots });
  registerDatasheets(app, datasheets);
  const cli = await createAgentCliSettings(dataDir);
  const plugins = registerPlugins(app, cwd, {
    service: pluginServiceFactory(cwd, { dataDir, resolve: cli.resolve }),
    changing: cli.changing,
  });
  const runtimePlugins = createRuntimePlugins(dataDir);
  registerRuntimePlugins(app, runtimePlugins);
  const workbenchPlugins = createWorkbenchPlugins(dataDir, { runtime: runtimePlugins });
  registerWorkbenchPlugins(app, workbenchPlugins);
  const pcbDesign = createPcbDesignGuidance(workbenchPlugins);
  registerPcbDesignGuidance(app, pcbDesign, workbenchPlugins);
  const pcbDesignTurns = new Set();
  const unsubscribePcbDesign = workbenchPlugins.subscribe((id, state) => {
    resetAgentSessions();
    if (id === pcbDesignPluginId && (!state.installed || !state.enabled))
      for (const control of pcbDesignTurns) control.abort();
  });
  const powerSimulation = registerPowerSimulation(app, {
    plugins: workbenchPlugins,
    resourceRoot: powerSimulationRoot,
    runner: powerRunner,
    detector: powerDetector,
    resultFiles: powerResultFiles ?? { forProject: () => null },
  });
  const thermal = registerThermal(app, {
    plugins: workbenchPlugins,
    resourceRoot: thermalRoot,
    runner: thermalRunner,
    detector: thermalDetector,
    resultFiles: thermalResultFiles,
    readSpice: (body, signal) => simulations.readCompleted(body, signal),
  });
  const simulations = registerSpice(
    app,
    (deck, signal, store, onSamples, resultFiles, config, keepFullWaveforms) =>
      simulationRunner(
        deck,
        signal,
        store,
        simulationRoot,
        onSamples,
        resultFiles,
        config,
        keepFullWaveforms,
      ),
    (signal) => simulationDetector(signal, simulationRoot),
    dataDir,
    simulationModelFetcher,
    simulationModelFiles,
    workbenchPlugins,
    simulationResultFiles,
    (deck, signal, store, resultFiles) =>
      simulationResultLoader(deck, signal, store, simulationRoot, resultFiles),
    simulationProjectRoot,
  );
  const closePowerIntegritySpice = registerPowerIntegritySpice(app, {
    plugins: workbenchPlugins,
    prepareWaveform: simulations.prepareCompletedWaveform,
  });
  app.get('/api/libraries/:kind', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!['symbols', 'footprints'].includes(req.params.kind))
      return res.status(400).json({ error: 'Unknown library kind.' });
    const {
      q = '',
      library = '',
      id,
      offset = '0',
      categories,
      category = '',
      includeAssetStatus,
      terminalCount,
      matchFootprintPads,
    } = req.query;
    const stream = req.get('accept') === 'application/x-ndjson';
    const required = libraryRequirements.filter((key) => req.query[key] !== undefined);
    const filtered =
      terminalCount !== undefined || matchFootprintPads !== undefined || required.length > 0;
    if (
      typeof q !== 'string' ||
      q.length > 200 ||
      typeof library !== 'string' ||
      library.length > 200 ||
      typeof category !== 'string' ||
      (includeAssetStatus !== undefined &&
        (includeAssetStatus !== '1' ||
          req.params.kind !== 'symbols' ||
          id !== undefined ||
          categories !== undefined)) ||
      (terminalCount !== undefined &&
        (typeof terminalCount !== 'string' ||
          !/^\d{1,16}$/.test(terminalCount) ||
          !Number.isSafeInteger(Number(terminalCount)))) ||
      (matchFootprintPads !== undefined &&
        (matchFootprintPads !== '1' || req.params.kind !== 'symbols')) ||
      required.some((key) =>
        req.query[key] !== '1' || !supportsLibraryRequirement(key, req.params.kind, library)) ||
      (filtered && (id !== undefined || categories !== undefined)) ||
      (stream && includeAssetStatus !== '1' && !filtered) ||
      (category !== '' && (!/^[1-9]\d{0,9}$/.test(category) || !isOnlineLibrary(library))) ||
      (id !== undefined && !!category) ||
      (categories !== undefined &&
        (!librarySources.includes(categories) ||
          !!q ||
          !!library ||
          id !== undefined ||
          String(offset) !== '0' ||
          !!category)) ||
      (id !== undefined && (typeof id !== 'string' || id.length > 500)) ||
      !/^\d{1,6}$/.test(String(offset))
    )
      return res.status(400).json({ error: 'Invalid library query.' });
    const control = new AbortController();
    res.on('close', () => control.abort());
    if (stream) {
      res.type('application/x-ndjson');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();
    }
    try {
      const result = await libraries.request({
        action: categories ? 'categories' : id ? 'detail' : 'search',
        kind: req.params.kind,
        source: categories,
        id,
        query: q,
        library,
        category,
        offset: Number(offset),
        includeAssetStatus: includeAssetStatus === '1',
        ...(terminalCount !== undefined && { terminalCount: Number(terminalCount) }),
        matchFootprintPads: matchFootprintPads === '1',
        ...Object.fromEntries(required.map((key) => [key, true])),
        signal: control.signal,
        ...(stream && {
          onCatalog({ ids, nextOffset }) {
            if (!res.destroyed)
              res.write(JSON.stringify({ type: 'catalog', ids, nextOffset }) + '\n');
          },
          onEntry(entry) {
            if (!res.destroyed) res.write(JSON.stringify({ type: 'entry', entry }) + '\n');
          },
          onProgress(progress) {
            if (!res.destroyed) res.write(JSON.stringify({ type: 'progress', ...progress }) + '\n');
          },
        }),
      });
      if (res.destroyed) return;
      if (stream) res.end(JSON.stringify({ type: 'result', result }) + '\n');
      else res.json(result);
    } catch (e) {
      if (res.destroyed) return;
      const error = libraryAssetFailure(e);
      if (stream) res.end(JSON.stringify({ type: 'error', ...error }) + '\n');
      else res.status(422).json(error);
    }
  });
  app.get('/api/library-price', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isLibraryPriceRequest(req.query))
      return res.status(400).json({ error: 'Send a component ID, library kind and price source.' });
    const control = new AbortController();
    res.on('close', () => control.abort());
    try {
      const result = await libraries.price(req.query, control.signal);
      if (!res.destroyed) res.json(result);
    } catch (error) {
      if (!res.destroyed) res.status(422).json(libraryAssetFailure(error));
    }
  });
  app.get('/api/library-model', async (req, res) => {
    const { id, index = '0', local } = req.query;
    if (
      typeof id !== 'string' || id.length > 500 ||
      typeof index !== 'string' || !/^\d{1,2}$/.test(index) ||
      (local !== undefined && local !== '1') ||
      Object.keys(req.query).some((key) => !['id', 'index', 'local'].includes(key))
    )
      return res.status(400).json({ error: 'Invalid model request.' });
    const localModel = local === '1';
    return sendLibraryPreview(
      req,
      res,
      (signal, report) => libraries.modelResponse(id, Number(index), signal, report, localModel),
      { localModel },
    );
  });
  const discoveries = new Map();
  function discoverySignal(res, provider) {
    const control = new AbortController();
    discoveries.set(control, provider);
    res.setHeader('Cache-Control', 'no-store');
    const disconnect = () => res.destroy();
    control.signal.addEventListener('abort', disconnect, { once: true });
    res.once('close', () => {
      discoveries.delete(control);
      control.signal.removeEventListener('abort', disconnect);
      control.abort();
    });
    return control.signal;
  }
  app.get('/api/agents', async (req, res) => {
    if (Object.keys(req.query).length)
      return res.status(400).json({ error: 'Agent detection takes no options.' });
    if (closing) return res.status(503).json({ error: 'Agent discovery is closing.' });
    const signal = discoverySignal(res);
    const stream = req
      .get('accept')
      ?.split(',')
      .some((type) => type.trim() === 'application/x-ndjson');
    if (stream) res.type('application/x-ndjson');
    const agents = await agentDetector({
      ...cli,
      signal,
      onAgent: (agent) => {
        if (stream && !signal.aborted && !res.destroyed) res.write(JSON.stringify(agent) + '\n');
      },
    });
    if (res.destroyed) return;
    if (signal.aborted) return res.destroy();
    if (stream) res.end();
    else res.json(agents);
  });
  const cadRequest = (field, execute) => async (req, res) => {
    if (
      !req.body ||
      typeof req.body !== 'object' ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 1 ||
      !Object.hasOwn(req.body, field)
    )
      return res.status(400).json({
        error: field === 'objects'
          ? 'Send a bounded CAD object list.'
          : 'Send one bounded CAD object for preview.',
      });
    const control = new AbortController();
    res.on('close', () => control.abort());
    try {
      const result = await execute(req.body[field], control.signal);
      if (res.destroyed) return;
      if (field === 'objects') res.status(204).end();
      else res.json(result);
    } catch (error) {
      if (!res.destroyed) res.status(422).json({ error: String(error.message).slice(0, 4000) });
    }
  };
  app.post('/api/model-cad/preview', cadRequest('object', modelCadPreviews.preview));
  app.post('/api/model-cad/prepare', cadRequest('objects', modelCadPreviews.prepare));
  app.get('/api/models', async (req, res) => {
    const { provider, model, preferredModel } = req.query;
    if (!isAgentProvider(provider)) return res.status(400).json({ error: 'Unknown agent.' });
    if (
      Object.keys(req.query).some(
        (key) => !['provider', 'model', 'preferredModel'].includes(key),
      ) ||
      !validModelDiscovery(provider, model, preferredModel)
    )
      return res.status(400).json({ error: 'Invalid model discovery request.' });
    if (closing) return res.status(503).json({ error: 'Agent discovery is closing.' });
    if (cli.changing(provider))
      return res.status(409).json({ error: 'The Agent CLI selection is changing.' });
    const signal = discoverySignal(res, provider);
    try {
      const catalog = await modelLister(provider, cwd, signal, {
        resolve: cli.resolve,
        ...(model !== undefined && { model }),
        ...(preferredModel !== undefined && { preferredModel }),
        ...(rawKiCad.active() && { raw: true }),
      });
      if (res.destroyed) return;
      if (signal.aborted) return res.destroy();
      res.json(catalog);
    } catch (e) {
      if (res.destroyed) return;
      if (signal.aborted) return res.destroy();
      res.status(502).json({ error: e.message });
    }
  });
  app.get('/api/state', async (req, res) => {
    try {
      res.json(await recovery.read());
    } catch (e) {
      if (e.code === 'ENOENT') res.json(null);
      else
        res.status(500).json({
          error: 'Could not read the saved draft. The original recovery file was preserved.',
        });
    }
  });
  app.post('/api/state', async (req, res) => {
    let write;
    try {
      write = recovery.writeParsed(req.body);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    await write;
    res.json({ ok: true });
  });
  app.delete('/api/state', async (req, res) => {
    await recovery.clear();
    res.json({ ok: true });
  });
  app.post('/api/chat/steer', async (req, res) => {
    try {
      const bridge = inputBridges.get(req.body?.runId);
      if (!bridge) throw new Error('The originating Agent run is no longer active.');
      res.json(await bridge.submit(req.body, req.get('origin')));
    } catch (error) {
      res.status(409).json({
        error: error.message,
        ...(error.code === 'OPENPE_STEER_REJECTED' ? { code: error.code } : {}),
      });
    }
  });
  app.post('/api/chat/answer', (req, res) => {
    try {
      const bridge = questionBridges.get(req.body?.runId);
      if (!bridge) throw new Error('The originating Agent question is no longer active.');
      bridge.respond(req.body, req.get('origin'));
      res.json({ ok: true });
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  });
  app.post('/api/chat/tool-result', (req, res) => {
    try {
      const bridge = agentBridges.get(req.body?.runId);
      if (!bridge)
        return res
          .status(409)
          .json({ error: 'The originating Agent request is no longer active.' });
      bridge.respond(req.body, req.get('origin'));
      res.json({ ok: true });
    } catch (error) {
      res.status(409).json({ error: error.message });
    }
  });
  let rawTurn;
  app.post('/api/raw-kicad/chat', async (req, res) => {
    // Check again after asynchronous body parsing in case the mode changed.
    if (!rawKiCad.active())
      return res.status(409).json({ error: 'Enable Direct Mode before sending a message.' });
    const b = req.body;
    if (
      !b ||
      typeof b !== 'object' ||
      Array.isArray(b) ||
      Object.keys(b).some(
        (key) =>
          ![
            'selection',
            'provider',
            'prompt',
            'history',
            'model',
            'effort',
            'deepseekReasoningEffort',
          ].includes(key),
      ) ||
      typeof b.selection !== 'string' ||
      !isAgentProvider(b.provider) ||
      typeof b.prompt !== 'string' ||
      !b.prompt.trim() ||
      b.prompt.length > 16000 ||
      (b.model !== undefined && !validAgentModelId(b.provider, b.model)) ||
      (b.effort !== undefined && !isProviderReasoningEffort(b.provider, b.effort)) ||
      !validDeepSeekReasoningOverride(b.provider, b.model, b.deepseekReasoningEffort)
    )
      return res.status(400).json({ error: 'Invalid Direct Mode chat request.' });
    if (rawTurn) return res.status(409).json({ error: 'An agent is already responding.' });
    let prompt;
    try {
      prompt = rawKiCad.prompt(b.selection, b.prompt, b.history);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const control = new AbortController();
    rawTurn = control;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const writeEvent = (event) => {
      if (!res.destroyed && !control.signal.aborted)
        res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const emit = (event) => {
      if (['text-delta', 'text-replace', 'error', 'done'].includes(event.type)) writeEvent(event);
    };
    const questions = openQuestionBridge(
      b.provider,
      b.selection,
      req.get('origin'),
      writeEvent,
      control.signal,
    );
    const heartbeat = setInterval(() => {
      if (!res.destroyed) res.write(': keepalive\n\n');
    }, 15000);
    res.once('close', () => control.abort());
    let outcome = 'failed';
    try {
      const result = await rawAgentRunner(
        b.provider,
        {
          prompt,
          model: b.model,
          effort: b.effort,
          ...(b.deepseekReasoningEffort !== undefined && {
            deepseekReasoningEffort: b.deepseekReasoningEffort,
          }),
        },
        emit,
        control.signal,
        { questions, resolve: cli.resolve },
      );
      outcome = result?.outcome || 'failed';
    } catch (error) {
      emit({ type: 'error', text: error.message });
    } finally {
      if (rawTurn === control) rawTurn = undefined;
      clearInterval(heartbeat);
      questions.close();
      emit({ type: 'done', outcome });
      res.end();
    }
  });
  const validChatSession = (value) =>
    typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
  const validNativeSessionOwner = (value) =>
    typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
  app.post('/api/chat/continuation/close', (req, res) => {
    const b = req.body;
    if (
      !validChatSession(b?.sessionId) ||
      !validNativeSessionOwner(b.nativeSessionOwner) ||
      !validContinuation(b.continuation) ||
      Object.keys(b).length !== 3
    )
      return res.status(400).json({ error: 'Invalid Agent session release.' });
    nativeSessions.release(nativeSessionOwner(req, b), b.continuation);
    res.json({ ok: true });
  });
  app.post('/api/chat', async (req, res) => {
    if (closing) return res.status(503).json({ error: 'The local service is closing.' });
    if (rawKiCad.active())
      return res.status(409).json({ error: 'Workbench chat is unavailable in Direct Mode.' });
    const b = req.body;
    const circuitId = b?.context?.id;
    if (
      !isAgentProvider(b?.provider) ||
      Object.keys(b).some(
        (key) =>
          ![
            'provider',
            'prompt',
            'context',
            'history',
            'sessionId',
            'annotations',
            'files',
            'effort',
            'deepseekReasoningEffort',
            'model',
            'capabilities',
            'requestTitle',
            'nativeSessionOwner',
            'continuation',
          ].includes(key),
      ) ||
      typeof b.prompt !== 'string' ||
      !b.prompt.trim() ||
      b.prompt.length > 16000 ||
      (b.effort !== undefined && !isProviderReasoningEffort(b.provider, b.effort)) ||
      !validDeepSeekReasoningOverride(b.provider, b.model, b.deepseekReasoningEffort) ||
      (b.model !== undefined && !validAgentModelId(b.provider, b.model)) ||
      (b.capabilities !== undefined && typeof b.capabilities !== 'boolean') ||
      (b.requestTitle !== undefined && typeof b.requestTitle !== 'boolean') ||
      !validChatSession(b.sessionId) ||
      !b.context ||
      (b.nativeSessionOwner !== undefined &&
        (!validNativeSessionOwner(b.nativeSessionOwner) ||
          typeof circuitId !== 'string' ||
          !circuitId ||
          circuitId.length > 128)) ||
      (b.continuation !== undefined
        ? !validContinuation(b.continuation) || !b.nativeSessionOwner || b.history !== undefined
        : !Array.isArray(b.history))
    )
      return res.status(400).json({ error: 'Invalid chat request.' });
    let workspaceProject;
    try {
      validateAnnotations(b.annotations);
      validateAgentFiles(b.files);
      validateLayoutAnnotationContext(b.context.layout);
      workspaceProject = validateAgentWorkspaceContext(
        b.context.workspace,
        b.context.id,
        b.context.basis,
      );
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const sessionId = b.sessionId;
    if (cli.changing(b.provider))
      return res.status(409).json({ error: 'The Agent CLI selection is changing.' });
    if (active.has(sessionId))
      return res.status(409).json({ error: 'An agent is already running in this session.' });
    if (active.size >= 4)
      return res.status(429).json({
        error: 'Four sessions are running. Stop or finish a response before sending another.',
      });
    const owner = b.nativeSessionOwner && nativeSessionOwner(req, b);
    const scope =
      owner &&
      JSON.stringify([
        b.provider,
        b.model,
        b.effort,
        b.deepseekReasoningEffort,
        Boolean(b.capabilities),
        workspaceProject
          ? ['project', workspaceProject.id]
          : ['schematic', circuitId],
      ]);
    const previousSession = b.continuation && nativeSessions.claim(owner, scope, b.continuation);
    if (b.continuation && !previousSession)
      return res.status(409).json({
        error: 'The native Agent session is no longer available.',
        code: 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE',
      });
    if (owner && !previousSession) nativeSessions.discard(owner);
    const nativeSession = owner && {
      continuing: Boolean(previousSession),
      session: previousSession,
    };
    const startedGeneration = nativeSessions.generation;
    const control = new AbortController();
    active.set(sessionId, { control, provider: b.provider });
    const nativeTurn = nativeSession && Promise.withResolvers();
    if (nativeTurn) nativeTurns.add(nativeTurn.promise);
    if (previousSession) resumedTurns.add(control);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const emit = createTurnEmitter(b.provider, (event) => {
      if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
    });
    const bridge = b.capabilities
      ? createAgentCapabilityBridge({
          sessionId,
          emit,
          signal: control.signal,
          origin: req.get('origin'),
        })
      : null;
    if (bridge) agentBridges.set(bridge.id, bridge);
    const questions = openQuestionBridge(
      b.provider,
      sessionId,
      req.get('origin'),
      emit,
      control.signal,
    );
    const inputBridge = createAgentInputBridge({
      sessionId,
      emit,
      signal: control.signal,
      origin: req.get('origin'),
    });
    inputBridges.set(inputBridge.id, inputBridge);
    const heartbeat = setInterval(() => {
      if (!res.destroyed) res.write(': keepalive\n\n');
    }, 15000);
    res.on('close', () => {
      control.abort();
      if (active.get(sessionId)?.control === control) active.delete(sessionId);
    });
    let outcome = 'failed';
    emit({ type: 'status', stage: 'connected', text: 'Connected to local service…' });
    try {
      // The service owns plugin instructions; never trust a renderer-supplied copy.
      pcbDesignTurns.add(control);
      const pcbDesignInstructions = await pcbDesign.instructions(!!bridge, control.signal);
      if (!pcbDesignInstructions) pcbDesignTurns.delete(control);
      control.signal.throwIfAborted();
      const promptContext =
        workspaceProject && agentPromptContext(b.context, !!bridge, workspaceProject);
      workspaceProject = undefined;
      const result = await agentRunner(b.provider, b, cwd, emit, control.signal, {
        resolve: cli.resolve,
        promptContext,
        input: inputBridge,
        questions,
        pcbDesignInstructions,
        ...(nativeSession && { nativeSession }),
        ...(bridge
          ? {
              capabilities: {
                call: (tool, args) => bridge.call(tool, args),
                url: `${base}/api/agent-tools/${bridge.id}`,
                token: bridge.token,
              },
            }
          : {}),
      });
      outcome = result?.outcome || 'failed';
    } catch (e) {
      if (control.signal.aborted) outcome = 'cancelled';
      else emit({ type: 'error', text: e.message });
    } finally {
      resumedTurns.delete(control);
      pcbDesignTurns.delete(control);
      clearInterval(heartbeat);
      bridge?.close();
      questions.close();
      inputBridge.close();
      inputBridges.delete(inputBridge.id);
      if (bridge) agentBridges.delete(bridge.id);
      if (active.get(sessionId)?.control === control) active.delete(sessionId);
      const session = nativeSession?.session;
      if (previousSession && previousSession !== session) nativeSessions.dispose(previousSession);
      let continuation;
      if (session) {
        if (outcome === 'completed' && !control.signal.aborted && !res.destroyed)
          continuation = nativeSessions.remember(
            owner,
            scope,
            session,
            startedGeneration,
            b.provider,
          );
        else nativeSessions.dispose(session);
      }
      if (nativeTurn) {
        nativeTurns.delete(nativeTurn.promise);
        nativeTurn.resolve();
      }
      emit({ type: 'done', outcome, ...(continuation && { continuation }) });
      res.end();
    }
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown OpenPE API route.' }));
  if (staticDir) {
    app.use(express.static(staticDir));
    app.use((req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }
  app.use((err, req, res, next) => {
    if (!res.headersSent)
      res.status(500).json({ error: err.message || 'The local service encountered an error.' });
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    componentModels,
    spiceModels: simulations.models,
    describeAgentCli: cli.describe,
    async configureAgentCli(id, file, authorize) {
      await cli.change(id, file, () => {
        authorize();
        if (closing || rawKiCad.active()) throw new Error('Agent settings are unavailable.');
        if (plugins.busy(id) || [...active.values()].some((turn) => turn.provider === id))
          throw new Error('Wait for this Agent to finish before changing its CLI.');
      });
      nativeSessions.discardProvider(id);
      for (const [control, provider] of discoveries)
        if (!provider || provider === id) control.abort();
      plugins.invalidate(id);
    },
    installPluginPackage: (pkg) => runtimePlugins.install(pkg),
    previewPluginPackage: readPluginPackage,
    token,
    agentNotificationsEnabled,
    writeWorkspaceRecovery: (content, onValidated) =>
      content === null ? recovery.clear() : recovery.writeEncoded(content, onValidated),
    rawKiCadExtensions,
    selectRawKiCadFiles: rawKiCad.select,
    resetAgentSessions,
    setRawKiCadMode(value) {
      if (value === rawKiCad.active()) return;
      rawKiCad.setActive(value);
      simulations.models.cancel();
      resetAgentSessions();
      for (const { control } of active.values()) control.abort();
      rawTurn?.abort();
      for (const control of discoveries.keys()) control.abort();
      for (const response of apiResponses) response.destroy();
    },
    close: () => {
      if (closing) return closing;
      closing = Promise.all(nativeTurns).then(() => nativeSessions.drain());
      runtimePlugins.close();
      plugins.close();
      unsubscribePcbDesign();
      pcbDesign.close();
      closePowerIntegritySpice();
      simulations.close();
      thermal.close();
      powerSimulation.close();
      modelCadPreviews.close();
      closeComponentModels();
      closeAgentPdf();
      datasheets.close();
      libraries.close();
      resetAgentSessions();
      for (const { control } of active.values()) control.abort();
      rawTurn?.abort();
      for (const control of discoveries.keys()) control.abort();
      server.close();
      return closing;
    },
  };
}
