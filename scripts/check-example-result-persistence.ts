// Opt-in maintenance: publish real native-example analyses, then verify load-only HTTP restoration.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pairedSimulationExamples } from './home-simulation-verification';
import { homeExampleCatalog, homeExampleNativePath } from '../lib/home-examples';
import { projectFromNativeFiles, serializeProject } from '../lib/project/model';
import { spiceProjectDirectory } from '../plugins/runtime/project-data.mjs';
import { projectSchematicPages } from '../lib/kicad/project';
import {
  buildSpiceDeck,
  defaultTransient,
  spiceCircuitForPages,
} from '../plugins/spice-simulation/domain/spice';
import {
  defaultThermalConfig,
  prepareThermalModel,
} from '../plugins/layout-thermal/domain/thermal';
import { validatedSimulationResult } from '../plugins/spice-simulation/domain/waveform';
import {
  prepareSimulation,
  runSimulation,
  findSimulationResult,
} from '../plugins/spice-simulation/host/spice.mjs';
import { runThermalSimulation } from '../plugins/layout-thermal/host/thermal-runtime.mjs';
import { createProjectSpiceStore } from '../server/project/spice-files.mjs';
import { createProjectThermalStore } from '../server/project/thermal-files.mjs';
import { readProjectModelFile } from '../server/project/model-files.mjs';
import { projectSimulationModels } from '../server/project/models.mjs';
import { startServer } from '../server/index.mjs';

const launchServer = startServer as unknown as (
  options: Record<string, unknown>,
) => ReturnType<typeof startServer>;
const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const args = process.argv.slice(2);
const panel = args.includes('--panel');
const compact = args.includes('--compact');
const loadOnly = panel || args.includes('--load-only');
const spiceOnly = compact || panel || args.includes('--spice-only');
const filters = args
  .filter((arg) => !['--panel', '--load-only', '--spice-only', '--compact'].includes(arg))
  .flatMap((arg) => arg.split(','));
if (compact) {
  assert.ok(
    !loadOnly && filters.length,
    'Use --compact with exact project names and no load-only flags.',
  );
}
const eligible = spiceOnly ? homeExampleCatalog.filter((e) => e.bench) : pairedSimulationExamples;
const matches = (file: string, filter: string) =>
  compact ? file === filter : file.includes(filter);
for (const filter of filters) {
  assert.ok(
    filter && !filter.startsWith('--') && eligible.some((entry) => matches(entry.file, filter)),
    'Unknown analysis filter ' + filter,
  );
}
const entries = eligible.filter(
  (entry) => !filters.length || filters.some((filter) => matches(entry.file, filter)),
);
assert.ok(entries.length);
const signal = new AbortController().signal;
const fileId = '00000000-0000-4000-8000-000000000001';
const digest = (data: string) => createHash('sha256').update(data).digest('hex');
let failures = 0;
for (const entry of entries) {
  const folder = path.resolve('test-results/example-result-persistence', entry.file);
  await mkdir(folder, { recursive: true });
  const report: Record<string, unknown> = {
    project: entry.file,
    analyses: spiceOnly ? ['spice'] : ['spice', 'thermal'],
    checkedAt: new Date().toISOString(),
    passed: false,
    mode: compact ? 'compact-and-load' : loadOnly ? 'load-only' : 'publish-and-load',
  };
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  const started = performance.now();
  const progress = setInterval(
    () => console.log(`${entry.file}: ${Math.round((performance.now() - started) / 1000)} s`),
    30000,
  );
  try {
    const filename = path.resolve(homeExampleNativePath(entry.id));
    const native = await readNativeProject(filename);
    const project = projectFromNativeFiles(native);
    const source = serializeProject(project);
    const d = spiceCircuitForPages(projectSchematicPages(project));
    const config = defaultTransient(d);
    const deck = buildSpiceDeck(d, config);
    report.nativeSha256 = digest(JSON.stringify(native));
    report.deckSha256 = digest(deck.netlist);
    const modelFiles = {
      read: (_grant: string, model: { id: string; sha256: string; file: string }) =>
        readProjectModelFile(filename, model),
      write: async (
        _grant: string,
        model: { id: string; sha256: string; file: string },
        bytes: Buffer,
      ) => {
        assert.deepEqual(
          bytes,
          await readProjectModelFile(filename, model),
          'Models must already be local.',
        );
      },
    };
    const offline = async () => {
      throw new Error('Persistence verification must not download models.');
    };
    const modelStore = projectSimulationModels(project, offline, modelFiles, fileId).store;
    const spiceFiles = () => createProjectSpiceStore(() => filename);
    const thermalFiles = () => createProjectThermalStore(() => filename);
    const serverOptions = {
      dataDir: path.join(folder, 'isolated-host'),
      simulationModelFiles: modelFiles,
      simulationModelFetcher: offline,
      simulationResultFiles: {
        forProject: (id: string) => (id === fileId ? spiceFiles() : null),
      },
      thermalResultFiles: {
        forProject: (id: string) => (id === fileId ? thermalFiles() : null),
      },
      simulationRunner: async () => {
        throw new Error('Load-only verification attempted a SPICE solve.');
      },
      thermalRunner: async () => {
        throw new Error('Load-only verification attempted a thermal solve.');
      },
    };
    async function post(route: string, body: object) {
      const response = await fetch(server!.base + '/api/' + route, {
        method: 'POST',
        headers: { 'X-OpenPE-Token': server!.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, fileId, ...body }),
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(route + ' ' + response.status + ' ' + JSON.stringify(value).slice(0, 2048));
      assert.equal(response.status, 200);
      return value;
    }
    const spiceStarted = performance.now();
    const saved = await (loadOnly || compact
      ? findSimulationResult(deck, signal, modelStore, undefined, spiceFiles())
      : runSimulation(deck, signal, modelStore, undefined, undefined, spiceFiles(), config));
    assert.ok(saved, 'A matching saved SPICE result is required.');
    const spice = validatedSimulationResult(saved, deck);
    assert.ok(Math.abs(spice.time.at(-1)! - config.stop) < 1e-12);
    if (compact) {
      const prepared = await prepareSimulation(deck, signal, modelStore);
      const reduced = await spiceFiles().compact(prepared.key, prepared.deck, signal, {
        ...prepared.identity,
        solverVersion: prepared.solver.version,
      });
      assert.deepEqual(reduced, spice);
    }
    report.spiceMs = performance.now() - spiceStarted;
    if (!spiceOnly) {
      server = await launchServer(serverOptions);
      const imported = await post('thermal/spice-sources', {});
      const thermalConfig = {
        ...defaultThermalConfig(project.pcb!),
        heatSources: imported.heatSources,
        spiceSource: imported.spiceSource,
      };
      const prepared = prepareThermalModel(project.pcb!, thermalConfig);
      const savedThermal = await thermalFiles().read(signal);
      let thermal;
      const thermalStarted = performance.now();
      if (savedThermal && JSON.stringify(savedThermal.model) === JSON.stringify(prepared)) {
        const restored = await post('thermal/result', { config: thermalConfig });
        thermal = restored.result;
      }
      if (!thermal && loadOnly) throw new Error('A matching saved thermal result is required.');
      if (!thermal)
        thermal = await runThermalSimulation(
          prepared,
          signal,
          undefined,
          undefined,
          async ({
            directory,
            result,
            solver,
          }: {
            directory: string;
            result: unknown;
            solver: unknown;
          }) => {
            await thermalFiles().write(directory, prepared, result, solver, signal);
          },
        );
      report.thermalMs = performance.now() - thermalStarted;
      server.close();
      server = await launchServer(serverOptions);
      const loadedThermal = await post('thermal/result', {});
      assert.deepEqual(loadedThermal.config, thermalConfig);
      assert.deepEqual(loadedThermal.result, thermal);
      report.thermalLoadedWithoutSolving = true;
      report.thermalManifest = path.join(
        path.dirname(filename),
        'layout-thermal',
        entry.file + '.manifest.json',
      );
      report.thermalStatistics = thermal.statistics;
    } else {
      server = await launchServer(serverOptions);
    }
    const loadedSpice = await post('simulation/result', {});
    assert.ok(
      loadedSpice.result,
      'The authenticated service did not find the saved simulation for this snapshot.',
    );
    assert.equal(typeof loadedSpice.keepFullWaveforms, 'boolean');
    if (compact) assert.equal(loadedSpice.keepFullWaveforms, false);
    report.keepFullWaveforms = loadedSpice.keepFullWaveforms;
    assert.deepEqual(loadedSpice.config, config);
    assert.deepEqual(loadedSpice.result, spice);
    if (panel) {
      const { checkSavedPanel } = await import('./test-support/saved-spice-panel.mjs');
      const output =
        spice.traces.find(
          (t) =>
            t.unit === 'V' &&
            t.targets?.some((target) => target.kind === 'voltage' && target.id === config.outputId),
        ) ??
        spice.traces.find((t) => t.unit === 'V') ??
        spice.traces[0];
      const libraries = (project.simulationModels ?? []).filter(
        (model) => model.id === deck.modelId || deck.modelIds?.includes(model.id),
      );
      await checkSavedPanel(
        server,
        entry,
        { id: randomUUID(), fileId, source, filename: path.basename(filename) },
        libraries,
        config,
        output.label,
        loadedSpice.keepFullWaveforms,
        path.join(folder, 'spice-panel.png'),
      );
      report.panelSignal = output.label;
    }
    assert.deepEqual(await readNativeProject(filename), native);
    report.spiceLoadedWithoutSolving = true;
    report.spiceManifest = path.join(
      path.dirname(filename),
      spiceProjectDirectory,
      entry.file + '.manifest.json',
    );
    report.spiceConfig = config;
    report.models = project.simulationModels?.map(({ file }) => file);
    report.solver = spice.version;
    report.traces = spice.traces.length;
    report.endS = spice.time.at(-1);
    report.passed = true;
  } catch (error) {
    failures++;
    report.error = String(error);
  } finally {
    server?.close();
    clearInterval(progress);
  }
  await writeFile(
    path.join(
      folder,
      compact
        ? 'spice-compact.json'
        : panel
          ? 'spice-panel.json'
          : (spiceOnly ? 'spice-' : '') + (loadOnly ? 'load-report.json' : 'report.json'),
    ),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
}
if (failures) process.exitCode = 1;
