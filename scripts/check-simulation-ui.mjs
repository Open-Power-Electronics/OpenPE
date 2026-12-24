import { selectCanvasMode } from './visualization-test-helpers.mjs';
import { runCanvasAction } from './canvas-context-menu-test-helpers.mjs';
import { assertFooterActions } from './footer-test-helpers.mjs';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';

import { tsImport } from 'tsx/esm/api';
import { readSource, fillSource } from './source-editor-test-helpers.mjs';
const { switchingStageFixture } = await tsImport(
  '../tests/fixtures/switching-stage.ts',
  import.meta.url,
);
const { createProject, serializeProject, parseProject } = await tsImport(
  '../lib/project.ts',
  import.meta.url,
);
const { buildSpiceDeck } = await tsImport(
  '../plugins/spice-simulation/domain/spice.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { projectNativeFiles } = await tsImport('../lib/kicad-project.ts', import.meta.url);
const { children, parseSExpr, quote, val, writeSExpr } = await tsImport(
  '../lib/sexpr.ts',
  import.meta.url,
);
function editNativePart(text, reference, changes) {
  const root = parseSExpr(text);
  const symbol = children(root, 'symbol').find((node) =>
    children(node, 'property').some(
      (field) => val(field) === 'Reference' && val(field, 2) === reference,
    ),
  );
  assert.ok(symbol, `Native schematic contains ${reference}.`);
  for (const [name, value] of Object.entries(changes)) {
    const field = children(symbol, 'property').find((field) => val(field) === name);
    assert.ok(field, `${reference} contains native ${name}.`);
    field[2] = quote(value);
  }
  return writeSExpr(root) + '\n';
}
const { appearanceVariables, defaultAppearance } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
// Isolated renderer with deterministic solver fixtures. Only the explicit
// OPENPE_TEST_PULSIM opt-in below runs a native Pulsim transient.
await mkdir('test-results', { recursive: true });
const bridgeCheck = process.argv.includes('--pulsim-bridge');
const powerFixture = bridgeCheck
  ? (await tsImport('../tests/fixtures/pulsim.ts', import.meta.url)).bridgeExample()
  : process.argv.includes('--pulsim')
    ? (await tsImport('../tests/fixtures/pulsim.ts', import.meta.url)).buckExample()
    : undefined;
const circuit = powerFixture?.circuit ?? switchingStageFixture();
const source = serializeProject(powerFixture ? (await tsImport('../tests/fixtures/pulsim.ts', import.meta.url)).powerProject(circuit) : createProject(circuit));
let expectedSource = source;
const workbench = bundledWorkbenchCatalog();
let state = {
  version: 2,
  documents: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'buck.kicad_pro',
      sessions: [{ id: 'session-one', messages: [], draft: '' }],
      activeSessionId: 'session-one',
    },
  ],
  activeDocumentId: '00000000-0000-4000-8000-000000000001',
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: { ...defaultAgentPreferences.models },
};
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react'; import {createRoot} from 'react-dom/client'; import Workspace from './components/DesktopWorkspace'; createRoot(document.getElementById('root')).render(<Workspace/>);",
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/simulation-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'observe-simulation-fixture-core',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]components[\\/]Workbench\.tsx$/ }, async ({ path: file }) => {
          const original = await readFile(file, 'utf8');
          const marker = 'const { project, sourceDraft, sourceError } = coreSnapshot;';
          const hostMarker = 'const resourcePorts = useRef<LibraryCapabilityPorts>({});';
          assert.ok(
            original.includes(marker) && original.includes(hostMarker),
            'Observe the real Workbench Core and capability host.',
          );
          return {
            contents: original
              .replace(marker, marker + '\nwindow.simulationTestCore = core;')
              .replace(hostMarker, 'window.simulationTestHost = capabilityHost;\n' + hostMarker),
            resolveDir: path.dirname(file),
            loader: 'tsx',
          };
        });
      },
    },
  ],
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});

async function checkSimulationUi() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      releaseFile: async () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  });
  let requests = 0;
  const powerRequests = [];
  let holdPower = false;
  let releasePower;
  let constantValue = null;
  let holdRun = false;
  let heldRoute;
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/workbench-plugins') {
      if (route.request().method() === 'POST') {
        const { action } = route.request().postDataJSON();
        workbench.plugins[0].installed = action !== 'uninstall';
        workbench.plugins[0].enabled = action === 'install' || action === 'enable';
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { ...workbench, updatedAt: Date.now() } });
    }
    if (url.pathname === '/api/plugins')
      return route.fulfill({
        json: {
          controlsVersion: 1,
          plugins: [],
          actions: [],
          browse: true,
          warning: '',
          updatedAt: Date.now(),
        },
      });
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      return route.fulfill({ json: state });
    }
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: null });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (url.pathname === '/api/power-simulation/status')
      return route.fulfill({ json: { available: true, version: 'fixture' } });
    if (url.pathname === '/api/power-simulation/result')
      return route.fulfill({ json: { result: null } });
    if (url.pathname === '/api/power-simulation/run') {
      const { source: snapshot, config, fileId } = route.request().postDataJSON();
      assert.equal(typeof fileId, 'string');
      assert.deepEqual(JSON.parse(snapshot), JSON.parse(expectedSource));
      powerRequests.push(config);
      const { compilePowerPlan, powerCircuit, validatePowerConfig } =
        await import('../plugins/power-simulation/host/power-format.mjs');
      const plan = compilePowerPlan(
        powerCircuit(parseProject(snapshot)),
        validatePowerConfig(config),
      );
      if (holdPower) {
        await new Promise((resolve) => {
          releasePower = resolve;
        });
      } else if (process.env.OPENPE_TEST_PULSIM === '1') {
        const { runPulsim } = await import('../plugins/power-simulation/host/pulsim-runtime.mjs');
        const { result } = await runPulsim(plan, config, new AbortController().signal);
        return route.fulfill({ json: { config, result } });
      }
      const count = config.cycles * config.stepsPerCycle + 1;
      const result = {
        values: config.probes.map((key) =>
          Array(count).fill(key.startsWith('v:') ? 12 : key.startsWith('duty:') ? 0.5 : 1),
        ),
        outputs: config.blocks.map((b) => Array(config.cycles).fill(b.kind === 'adc' ? 12 : 0.5)),
        clipped: config.blocks.map(() => 0),
      };
      return route.fulfill({ json: { config, result } });
    }
    if (url.pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'fixture ngspice' } });
    if (url.pathname === '/api/simulation/result') return route.fulfill({ json: { result: null } });
    if (url.pathname === '/api/simulation/transient') {
      const payload = route.request().postDataJSON();
      assert.deepEqual(JSON.parse(payload.source), JSON.parse(expectedSource));
      requests++;
      if (holdRun) {
        heldRoute = route;
        return;
      }
      const deck = buildSpiceDeck(parseProject(payload.source).schematic, payload.config);
      return route.fulfill({
        json: {
          version: 'fixture ngspice',
          log: 'Controlled fixture, not solver output.',
          time: Array.from({ length: 801 }, (_, i) => (i * deck.stop) / 800),
          traces: deck.traces.map((t) => ({
            ...t,
            values: Array.from({ length: 801 }, (_, i) => {
              if (constantValue !== null) return constantValue;
              const time = (i * deck.stop) / 800;
              const rise = 1 - Math.exp(-time / 0.00022);
              return (
                rise *
                (t.unit === 'V'
                  ? 12 + 0.35 * Math.sin(time * 2 * Math.PI * 20000)
                  : 1.2 + 0.25 * (2 * ((time * 20000) % 1) - 1))
              );
            }),
          })),
        },
      });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await page.addStyleTag({ content: await readFile('app/globals.css', 'utf8') });
  await page.addStyleTag({ content: await readFile('app/workspace.css', 'utf8') });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const canvas = page.getByTestId('schematic-canvas');
  await canvas.waitFor();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('region', { name: 'Simulation settings' });
  const dock = page.getByRole('region', { name: 'Simulation waveforms' });
  const settingsHost = page.locator('.simulation-settings-host');
  const propertiesSidebar = page.getByTestId('schematic-properties-panel');
  const propertiesDisclosure = propertiesSidebar.getByRole('button', {
    name: 'Properties',
    exact: true,
  });
  const rightSidebarToggle = button('Toggle right sidebar');
  const chat = page.locator('.chat-panel:visible');
  const originalChat = await chat.boundingBox();
  const composer = page.getByPlaceholder('Work with Codex', { exact: true });
  await composer.fill('Keep this Agent draft while probing.');
  async function openSimulation() {
    if (!(await settings.isVisible())) await button('SPICE').click();
  }
  const sourceSnapshot = () =>
    page.evaluate(() => {
      const core = window.simulationTestCore,
        snapshot = core.getSnapshot();
      return {
        source: snapshot.source,
        sourceDraft: snapshot.sourceDraft,
        undoDepth: snapshot.undoDepth,
        redoDepth: snapshot.redoDepth,
        native: core.getNativeFiles(),
      };
    });
  const primarySimulationSource = () =>
    page.evaluate(() => {
      const core = window.simulationTestCore;
      return JSON.stringify(
        core.query('schematic.get', { schematicId: core.getSnapshot().project.schematic.id }),
      );
    });
  async function selectSchematicSource() {
    const snapshot = await sourceSnapshot();
    const name = snapshot.native.entry.replace(/\.kicad_pro$/i, '.kicad_sch');
    assert.ok(snapshot.native.files.some((file) => file.name === name));
    await page
      .getByRole('navigation', { name: 'Project files', exact: true })
      .getByRole('button', { name, exact: true })
      .click();
    return name;
  }
  if (powerFixture) {
    async function switchSettings(ref) {
      const part = circuit.parts.find(p => p.ref === ref);
      await page.getByTestId('schematic-canvas').locator('[data-selection-id="' + part.id + '"]').first().dblclick();
      await page.getByRole('tab',{ name: 'Pulsim', exact: true }).click();
      return page.getByRole('group',{ name: ref + ' output', exact:true });
    }
    const power = page.getByRole('region', { name: 'Pulsim settings' });
    const run = power.getByRole('button', { name: 'Run', exact: true });
    const status = () =>
      page.evaluate(() => window.simulationTestHost.query('powerSimulation.status'));
    const action = (name, args = {}) =>
      page.evaluate(
        ([name, args]) =>
          window.simulationTestHost.execute('powerSimulation.' + name, args, { actor: 'agent' }),
        [name, args],
      );
    const ready = () =>
      waitForAsync(page, async () => {
        const state = await window.simulationTestHost.query('powerSimulation.status');
        return state.settingsVisible && !state.loading && !state.running;
      });
    const before = await sourceSnapshot();
    await button('Pulsim').click();
    await power.waitFor();
    await ready();
    const choose = async (label, name, scope = power) => {
      const combo = scope.getByRole('combobox', { name: label, exact: true });
      await combo.scrollIntoViewIfNeeded();
      await combo.click();
      try {
        await page.getByRole('option', { name }).click({ timeout: 5000 });
      } catch (error) {
        console.error(
          label,
          await page.getByRole('option').allTextContents(),
          (await status()).config,
          errors,
        );
        await page.screenshot({ path: 'test-results/pulsim-menu-diagnostic.png' });
        throw error;
      }
    };
    const numberField = (name) => power.getByRole('textbox', { name, exact: true });
    const tool = (name) => power.getByRole('button', { name, exact: true });
    await page.setViewportSize({ width: 1720, height: 1050 });
    const start = await status();
    const capture = async (name) => {
      if (process.env.OPENPE_TEST_PULSIM !== '1') return;
      await power.locator('.simulation-settings-body').evaluate((el) => (el.scrollTop = 0));
      await button('Toggle sidebar').click();
      await chat.waitFor({ state: 'hidden' });
      await runCanvasAction(page, 'Fit to canvas');
      await page.screenshot({
        path: 'test-results/pulsim-' + name + '.png',
        animations: 'disabled',
      });
    };
    if (bridgeCheck) {
      assert.deepEqual(
        start.circuit.gates.map((g) => g.id),
        ['Q1', 'Q2', 'Q3', 'Q4'],
      );
      const config = powerFixture.config;
      await action('configure', {
        config: { ...config, pairs: [], pwm: start.config.pwm, probes: ['i:L1'] },
      });
      await power.getByRole('button', { name: /Differential voltages/ }).click();
      await tool('Add voltage pair').click();
      const pair = power.getByRole('group', { name: 'V1 voltage pair' });
      await choose('Negative', /^B\s*D3\.2/, pair);
      await choose('Positive', /^A\s*D1\.2/, pair);
      assert.deepEqual((await status()).config.pairs, config.pairs);
      for (const [gate, partner, drive] of [
        ['Q1', 'Q2', 'B1'],
        ['Q3', 'Q4', 'B2'],
      ]) {
        const row = await switchSettings(gate);
        await choose('Complement', new RegExp('^' + partner), row);
        await choose('Drive', new RegExp('^' + drive), row);
        await row.getByRole('textbox', { name: 'Initial duty', exact: true }).fill('0.5');
        await row.getByRole('textbox', { name: 'Dead time', exact: true }).fill('2e-6');
      }
      assert.deepEqual((await status()).config.pwm, config.pwm);
      await action('configure', {
        config: { probes: config.probes },
        selected: ['i:L1', 'duty:Q1', 'duty:Q3', 'B2', 'v:V1'],
      });
      await run.click();
      await power.getByText('Completed run').waitFor();
      const last = await status();
      assert.equal(last.summary.samples, 40001);
      if (process.env.OPENPE_TEST_PULSIM === '1') {
        assert.ok(Math.abs(last.summary.traces[0].rms - 1.5862) < 0.001);
        assert.ok(last.summary.traces[0].min < -2 && last.summary.traces[0].max > 2);
      }
      await dock.getByLabel('B2 · MATH waveform', { exact: true }).waitFor();
      await dock.getByLabel('V(A − B) · V1 waveform', { exact: true }).waitFor();
      await action('presentation', {
        linked: true,
        cursor: { vector: 'i:L1', which: 0, time: 0.025 },
      });
      await capture('bridge');
      const row = await switchSettings('Q1');
      await choose('Complement', 'None', row);
      const unpaired = await status();
      assert.equal(unpaired.summary, null);
      assert.equal(unpaired.config.pwm.find((p) => p.gate === 'Q1').deadTime, 0);
      assert.equal(unpaired.config.pwm.find((p) => p.gate === 'Q2').duty, 0);
      assert.deepEqual(await sourceSnapshot(), before);
      assert.equal(requests, 0);
      assert.deepEqual(errors, []);
      console.log(
        'Pulsim bridge pairing, gate timing, multi-channel traces, unitless controls and split outputs passed.',
      );
      return;
    }
    assert.deepEqual(
      start.circuit.nodes.map((n) => n.id),
      ['C1.1', 'C2.1', 'D1.1'],
    );
    assert.equal(start.circuit.gates[0].id, 'Q1');
    assert.equal(start.config.sources.length, 0);
    assert.equal(await run.isEnabled(), false);
    await tool('Add source').click();
    const field = numberField('Value');
    await field.fill('-');
    assert.equal(await run.isEnabled(), false);
    await openSimulation();
    await settings.waitFor();
    assert.equal(await power.isVisible(), false);
    await action('show');
    await ready();
    assert.equal(await field.inputValue(), '-');
    await field.fill('24');
    assert.equal(await run.isEnabled(), true);
    await choose('Add control block', 'ADC');
    await choose('Input', /V\(VOUT/);
    await choose('Add control block', 'PI controller');
    await numberField('Proportional gain').fill('');
    await numberField('Proportional gain').pressSequentially('0.02');
    assert.equal(await numberField('Proportional gain').inputValue(), '0.02');
    await numberField('Reference ramp').fill('300');
    await choose('Drive', /B2 · PI/, await switchSettings('Q1'));
    await tool('Remove probe v:C1.1').click();
    assert.equal(await run.isEnabled(), false);
    await choose('Add probe', /V\(VOUT/);
    await choose('Add probe', /I\(L1/);
    await choose('Add probe', /PWM duty/);
    const setup = await status();
    assert.equal(setup.config.blocks[0].input, 'v:C2.1');
    assert.equal(setup.config.blocks[1].input, 'B1');
    assert.equal(setup.config.pwm[0].drive, 'B2');
    assert.deepEqual(setup.config.probes, ['v:C2.1', 'i:L1', 'duty:Q1']);
    await action('configure', {
      config: { cycles: 1500, loads: powerFixture.config.loads },
      selected: [...setup.config.probes, 'B1'],
    });
    await assert.rejects(action('configure', { config: { probes: ['i:orphan'] } }));
    await assert.rejects(action('configure', { draft: setup.config }));
    assert.equal((await status()).config.cycles, 1500);
    assert.equal(
      await run.evaluate(
        (element) =>
          !element.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              keyCode: 229,
              bubbles: true,
              cancelable: true,
            }),
          ),
      ),
      true,
    );
    assert.equal(powerRequests.length, 0);
    await run.click();
    await power.getByText('Completed run').waitFor();
    assert.equal(await run.isEnabled(), true);
    const completed = await status();
    assert.equal(completed.summary.samples, 48001);
    assert.ok(Math.abs(completed.summary.traces[0].mean - 12) < 0.04);
    assert.equal(powerRequests[0].cycles, 1500);
    assert.equal(powerRequests[0].sources[0].value, 24);
    await dock.getByLabel('PWM duty · Q1 waveform', { exact: true }).waitFor();
    await action('presentation', {
      linked: true,
      cursor: { vector: 'duty:Q1', which: 0, time: 0.0075 },
    });
    const measured = await page.evaluate(() =>
      window.simulationTestHost.query('powerSimulation.measure', { times: [0.015] }),
    );
    assert.ok(Math.abs(measured[0]['duty:Q1'] - 50) < 3);
    assert.ok(Math.abs(measured[0].B1 - 12) < 0.2);
    await choose('Measured signal', /I\(L1/);
    await capture('network');
    holdPower = true;
    await run.click();
    await power.getByRole('button', { name: 'Stop' }).click();
    await ready();
    releasePower();
    assert.deepEqual((await status()).summary, completed.summary);
    await action('hide');
    await power.waitFor({ state: 'hidden' });
    assert.equal((await status()).summary, null);
    await action('show');
    await ready();
    await action('configure', { config: { frequency: 90000 } });
    assert.equal((await status()).summary, null);
    await action('configure', { config: { frequency: 100000 } });
    assert.deepEqual((await status()).summary, completed.summary);
    await tool('Remove B1').click();
    assert.equal(await run.isEnabled(), false);
    assert.equal((await status()).config.blocks[0].input, 'B1');
    assert.equal((await status()).summary, null);
    await choose('Add control block', 'Sine generator');
    assert.equal((await status()).config.blocks[1].id, 'B3');
    assert.equal(await run.isEnabled(), false);
    assert.equal(requests, 0);
    assert.deepEqual(await sourceSnapshot(), before);
    assert.deepEqual(errors, []);
    console.log(
      'Pulsim source, ADC, PI, PWM, probes, measurements, hidden drafts, IME, Stop and native state passed.',
    );
    return;
  }
  assert.equal(
    await page
      .getByRole('group', { name: 'Canvas modes', exact: true })
      .getByRole('button')
      .count(),
    2,
  );
  assert.equal(await button('Simulation mode').count(), 0);
  assert.equal(
    await page
      .getByRole('group', { name: 'Analysis and display', exact: true })
      .getByRole('button', { name: 'Component properties', exact: true })
      .count(),
    0,
  );
  await propertiesSidebar.waitFor();
  const ordinarySidebarWidth = (await propertiesSidebar.boundingBox()).width;
  const cameraTransform = () =>
    canvas.evaluate((svg) => {
      const { a, b, c, d, e, f } = svg.getScreenCTM();
      return { a, b, c, d, e, f };
    });
  async function assertCameraRetained(expected, message) {
    // Catch delayed automatic Fit as well as the immediate panel transition.
    await page.waitForTimeout(120);
    const actual = await cameraTransform();
    for (const key of Object.keys(expected))
      assert.ok(Math.abs(actual[key] - expected[key]) < 0.01, `${message} (${key}).`);
  }
  async function assertSidebarWidth(expected, message) {
    await settings.waitFor();
    assert.ok(Math.abs((await propertiesSidebar.boundingBox()).width - expected) < 1, message);
    assert.ok(Math.abs((await settingsHost.boundingBox()).width - expected) <= 2, message);
  }
  await canvas.press('Space');
  await page.waitForTimeout(120);
  const fittedCamera = await cameraTransform();
  await runCanvasAction(page, 'Zoom in');
  const zoomedCamera = await cameraTransform();
  assert.ok(zoomedCamera.a > fittedCamera.a, 'The camera fixture starts with a custom zoom.');
  const panBounds = await canvas.boundingBox();
  const panStart = { x: panBounds.x + panBounds.width / 3, y: panBounds.y + panBounds.height / 3 };
  await page.mouse.move(panStart.x, panStart.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(panStart.x + 37, panStart.y + 23, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  const retainedCamera = await cameraTransform();
  assert.ok(
    Math.abs(retainedCamera.e - zoomedCamera.e) > 30 &&
      Math.abs(retainedCamera.f - zoomedCamera.f) > 20,
    'The camera fixture starts with a custom pan.',
  );
  await openSimulation();
  await assertSidebarWidth(ordinarySidebarWidth, 'Simulation keeps the ordinary sidebar width.');
  await assertCameraRetained(retainedCamera, 'Opening SPICE preserves the current camera');
  await button('SPICE').click();
  await assertCameraRetained(
    retainedCamera,
    'Clicking Simulation again preserves the current camera',
  );
  await button('Close simulation settings').click();
  await propertiesSidebar.waitFor();
  await assertCameraRetained(retainedCamera, 'Closing Simulation preserves the current camera');
  await openSimulation();
  await assertCameraRetained(retainedCamera, 'Reopening Simulation preserves the current camera');
  await button('Close simulation settings').click();
  await propertiesSidebar.waitFor();
  const sidebarResize = propertiesSidebar.locator('..').getByRole('button', {
    name: 'Resize properties width',
    exact: true,
  });
  await sidebarResize.press('ArrowLeft');
  await sidebarResize.press('ArrowLeft');
  const resizedSidebarWidth = (await propertiesSidebar.boundingBox()).width;
  assert.ok(resizedSidebarWidth > ordinarySidebarWidth + 16, 'Resize the ordinary sidebar first.');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const resizedCamera = await cameraTransform();
  await openSimulation();
  await assertSidebarWidth(
    resizedSidebarWidth,
    'Simulation keeps the resized ordinary sidebar width.',
  );
  await assertCameraRetained(
    resizedCamera,
    'Opening SPICE after resizing preserves the camera',
  );
  await button('Close simulation settings').click();
  await propertiesSidebar.waitFor();
  await page.evaluate(() =>
    window.simulationTestHost.execute('simulation.show', {}, { actor: 'agent' }),
  );
  await assertSidebarWidth(
    resizedSidebarWidth,
    'The Simulation capability keeps the sidebar width.',
  );
  await assertCameraRetained(
    resizedCamera,
    'The Simulation capability preserves the current camera',
  );
  await button('Close simulation settings').click();
  await propertiesSidebar.waitFor();
  await sidebarResize.press('Home');
  console.log('Simulation sidebar width and camera retention passed for toolbar and Agent entry.');
  await openSimulation();
  await canvas.press('Space');
  await page.waitForTimeout(120);
  assert.equal(await dock.count(), 0, 'Waveforms stay hidden until a canvas probe.');
  assert.equal(
    await page.locator('.simulation-host:visible').count(),
    0,
    'Hidden dock reserves no canvas space.',
  );
  assert.equal(requests, 0, 'Opening simulation never starts a solver.');
  assert.equal(await settings.getByText('Models and netlist', { exact: true }).count(), 0);
  assert.equal(await settings.getByText('Ideal switching · Buck', { exact: true }).count(), 0);
  assert.equal(await button('Check bundled ngspice').count(), 0);
  await settings.waitFor();
  await assertFooterActions(settings.locator('.simulation-settings-footer'), [
    { label: 'Run', iconOnly: true },
  ]);
  assert.equal(
    await button('Simulate').count(),
    0,
    'No duplicate start action in the upper-right toolbar.',
  );
  assert.equal(await page.getByRole('dialog').count(), 0, 'Settings are nonmodal.');
  const settingsBox = await settings.boundingBox(),
    canvasBox = await canvas.boundingBox(),
    sidebarBox = await propertiesSidebar.boundingBox(),
    propertiesBox = await propertiesDisclosure.boundingBox();
  assert.ok(settingsBox.x >= canvasBox.x + canvasBox.width, 'Settings sit beside the drawing.');
  assert.ok(
    Math.abs(settingsBox.y - sidebarBox.y) <= 2 &&
      Math.abs(settingsBox.y + settingsBox.height - propertiesBox.y) <= 2,
    'Settings fill the upper sidebar above the compact Properties header.',
  );
  await assertSidebarWidth(
    ordinarySidebarWidth,
    'Resetting Properties restores the shared sidebar width.',
  );
  assert.equal(await propertiesSidebar.isVisible(), true);
  assert.equal(await propertiesDisclosure.getAttribute('aria-expanded'), 'false');
  const settingRows = await settings
    .locator('.simulation-settings-body > .simulation-fields > .simulation-field')
    .evaluateAll((rows) =>
      rows.map((row) => {
        const bounds = row.getBoundingClientRect();
        const label = row.querySelector(':scope > span').getBoundingClientRect();
        const control = row
          .querySelector(':scope > :is(.quantity-input, .select-trigger)')
          .getBoundingClientRect();
        return {
          x: bounds.x,
          top: bounds.top,
          bottom: bounds.bottom,
          labelRight: label.right,
          controlLeft: control.left,
        };
      }),
    );
  assert.ok(settingRows.length > 1);
  assert.ok(
    settingRows.every(
      (row, index) =>
        row.labelRight <= row.controlLeft &&
        Math.abs(row.x - settingRows[0].x) < 1 &&
        (!index || settingRows[index - 1].bottom <= row.top),
    ),
    'Settings use one labeled control row per field.',
  );
  const chatBox = await chat.boundingBox();
  assert.equal(chatBox.width, originalChat.width, 'Simulation preserves the Agent panel width.');
  assert.ok(chatBox.x + chatBox.width <= settingsBox.x, 'Settings sit to the right of Agent.');
  assert.equal(await composer.inputValue(), 'Keep this Agent draft while probing.');
  assert.equal(
    await page.getByRole('separator', { name: 'Resize simulation settings' }).count(),
    0,
  );
  const waveformResize = page.getByRole('separator', { name: 'Resize waveform panel' });
  async function dragDivider(handle, dx, dy, cancel = false) {
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 6 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  async function clickCanvasTarget(target, { modifiers = [], clickCount = 1 } = {}) {
    await target.waitFor({ state: 'visible' });
    for (let attempt = 0; attempt < 4; attempt++) {
      const point = await target.evaluate((element) => {
        const svg = element.closest('[data-testid="schematic-canvas"]');
        const bounds = element.getBoundingClientRect();
        const canvas = svg.getBoundingClientRect();
        const owner = element.closest('[data-selection-id]')?.getAttribute('data-selection-id');
        const pin = element.closest('[data-probe-pin]');
        const matches = (hit) =>
          hit &&
          svg.contains(hit) &&
          !hit.closest('.simulation-settings-host') &&
          (pin
            ? hit.closest('[data-probe-pin]') === pin
            : owner &&
              hit.closest('[data-selection-id]')?.getAttribute('data-selection-id') === owner);
        for (const [x, y] of [
          [0.5, 0.5],
          [0.25, 0.5],
          [0.75, 0.5],
          [0.5, 0.25],
          [0.5, 0.75],
        ]) {
          const at = { x: bounds.x + bounds.width * x, y: bounds.y + bounds.height * y };
          if (
            at.x > canvas.left + 4 &&
            at.x < canvas.right - 4 &&
            at.y > canvas.top + 4 &&
            at.y < canvas.bottom - 4 &&
            matches(document.elementFromPoint(at.x, at.y))
          )
            return { click: at };
        }
        const panel = document.querySelector('.simulation-settings-host:not([hidden])');
        const panelBounds = panel?.getBoundingClientRect();
        const clearRight = panelBounds?.width ? panelBounds.left : canvas.right;
        const destination = {
          x: canvas.x + Math.max(20, Math.min(90, (clearRight - canvas.x) / 2)),
          y: canvas.y + canvas.height / 2,
        };
        const start = [0.5, 0.75, 0.25]
          .map((fraction) => ({ x: destination.x, y: canvas.y + canvas.height * fraction }))
          .find((at) => svg.contains(document.elementFromPoint(at.x, at.y)));
        return {
          start,
          dx: Math.max(
            -canvas.width * 0.7,
            Math.min(canvas.width * 0.7, destination.x - bounds.x - bounds.width / 2),
          ),
          dy: Math.max(
            -canvas.height * 0.7,
            Math.min(canvas.height * 0.7, destination.y - bounds.y - bounds.height / 2),
          ),
          viewBox: svg.getAttribute('viewBox'),
        };
      });
      if (point.click) {
        for (const modifier of modifiers) await page.keyboard.down(modifier);
        try {
          // Use the visible symbol or pin after the drawing viewport settles.
          await page.mouse.click(point.click.x, point.click.y, { clickCount });
        } finally {
          for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
        }
        return;
      }
      assert.ok(point.start && attempt < 3, 'Canvas target must be reachable outside settings.');
      await page.mouse.move(point.start.x, point.start.y);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(point.start.x + point.dx, point.start.y + point.dy, { steps: 6 });
      await page.mouse.up({ button: 'middle' });
      await page.waitForFunction(
        (previous) =>
          document.querySelector('[data-testid="schematic-canvas"]').getAttribute('viewBox') !==
          previous,
        point.viewBox,
      );
    }
  }
  await button('Interaction mode').click();
  assert.equal(
    (await canvas.boundingBox()).width,
    canvasBox.width,
    'Interaction mode preserves the docked drawing width.',
  );
  await openSimulation();
  assert.ok(Math.abs((await settings.boundingBox()).width - settingsBox.width) < 2);
  await openSimulation();
  await button('Run').click();
  await page.locator('.simulation-result-controls').waitFor({ state: 'attached' });
  assert.equal(await settings.isVisible(), true, 'Settings stay usable after running.');
  assert.equal(await dock.count(), 0, 'Completing a run does not open the dock.');
  assert.equal(await page.locator('.simulation-host:visible').count(), 0);
  assert.ok((await canvas.boundingBox()).height >= canvasBox.height - 1);
  assert.equal(await page.getByText('Solver log', { exact: true }).count(), 0);
  assert.equal(await page.getByText('fixture ngspice', { exact: true }).count(), 0);
  assert.equal(requests, 1);
  const inductor = page.getByTestId('symbol-hit-L1');
  await clickCanvasTarget(inductor);
  await dock.getByText('I(L1)', { exact: true }).waitFor();
  assert.equal(
    await dock.locator('.simulation-waveform').count(),
    1,
    'First probe selects only the requested trace.',
  );
  const originalDock = await dock.boundingBox();
  await dragDivider(waveformResize, 0, -96);
  assert.ok(Math.abs((await dock.boundingBox()).height - originalDock.height - 96) < 2);
  assert.ok((await canvas.boundingBox()).height >= 120);
  await waveformResize.press('ArrowDown');
  assert.ok(Math.abs((await dock.boundingBox()).height - originalDock.height - 80) < 2);
  await dragDivider(waveformResize, 0, -1000);
  assert.ok((await canvas.boundingBox()).height >= 120, 'Dock cannot consume entire canvas.');
  await waveformResize.press('Home');
  assert.ok(Math.abs((await dock.boundingBox()).height - originalDock.height) < 2);
  assert.equal(
    await page.locator('.project-navigation .dirty-dot').count(),
    0,
    'Resizing is presentation only.',
  );

  const properties = page.getByRole('complementary', { name: 'Object properties' });
  assert.equal(
    await page.getByTestId('part-L1').evaluate((el) => el.classList.contains('is-selected')),
    true,
  );
  assert.equal(await properties.isVisible(), false, 'Probing never opens Properties.');
  await canvas.press('e');
  await properties.waitFor();
  assert.equal(await settings.isVisible(), true, 'The shortcut opens Properties below Settings.');
  await propertiesDisclosure.click();
  await clickCanvasTarget(inductor, { clickCount: 2 });
  await properties.waitFor();
  assert.equal(await settings.isVisible(), true, 'Simulation settings remain resident.');
  await propertiesDisclosure.click();
  await button('SPICE').click();
  assert.equal(
    await settings.isVisible(),
    true,
    'The Simulation action keeps the resident sidebar open.',
  );
  const tracesBeforeSidebar = await dock.locator('.simulation-waveform').count();
  const durationBeforeSidebar = await settings
    .getByLabel('Duration (ms)', { exact: true })
    .inputValue();
  const requestsBeforeSidebar = requests;
  await rightSidebarToggle.click();
  await propertiesSidebar.waitFor({ state: 'hidden' });
  assert.equal(
    await settings.isVisible(),
    false,
    'The sidebar action hides Settings and Properties.',
  );
  assert.equal(
    await dock.locator('.simulation-waveform').count(),
    tracesBeforeSidebar,
    'Hiding the sidebar preserves the waveform dock below the drawing.',
  );
  assert.equal(await button('SPICE').getAttribute('aria-pressed'), 'true');
  await rightSidebarToggle.click();
  await settings.waitFor();
  await dock.getByText('I(L1)', { exact: true }).waitFor();
  assert.equal(await propertiesSidebar.isVisible(), true);
  assert.equal(await propertiesDisclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(
    await settings.getByLabel('Duration (ms)', { exact: true }).inputValue(),
    durationBeforeSidebar,
    'Reopening the sidebar retains simulation settings.',
  );
  assert.equal(await dock.locator('.simulation-waveform').count(), tracesBeforeSidebar);
  assert.equal(requests, requestsBeforeSidebar, 'Restoring the simulation sidebar never reruns.');
  const count = await dock.locator('.simulation-waveform').count();
  await clickCanvasTarget(inductor);
  assert.equal(
    await dock.locator('.simulation-waveform').count(),
    count,
    'Repeated probing does not duplicate traces.',
  );
  assert.equal(await properties.isVisible(), false);
  const pin = page.locator(
    '[data-probe-part="' + circuit.parts.find((p) => p.ref === 'L1').id + '"][data-probe-pin="0"]',
  );
  await clickCanvasTarget(pin);
  assert.equal(
    await dock.locator('.simulation-waveform').count(),
    count + 1,
    'Pin click selects voltage, not component current.',
  );
  assert.equal(
    await page.getByTestId('part-L1').evaluate((el) => el.classList.contains('is-selected')),
    true,
  );
  assert.equal(await properties.isVisible(), false);
  await canvas.press('Space');
  await clickCanvasTarget(page.getByTestId('symbol-hit-C1'), { modifiers: ['Shift'] });
  assert.equal(
    await page.locator('.part.is-selected').count(),
    2,
    'Shift-click extends selection while simulation is available.',
  );
  assert.equal(await properties.isVisible(), false);
  await clickCanvasTarget(page.getByTestId('annotation-value-L1'));
  assert.equal(await properties.isVisible(), false);
  assert.equal(await settings.isVisible(), true);
  assert.equal(await properties.isVisible(), false);
  await canvas.click({ position: { x: 15, y: 15 } });
  assert.equal(
    await properties.isVisible(),
    false,
    'Clicking empty canvas keeps Properties hidden.',
  );
  assert.equal(await page.locator('.part.is-selected').count(), 0);
  await clickCanvasTarget(inductor);
  assert.equal(await properties.isVisible(), false);
  await canvas.focus();
  await selectCanvasMode(page, 'Annotation');
  await openSimulation();
  assert.equal(
    await page.locator('.canvas-wrap.tool-annotate').count(),
    1,
    'Opening simulation preserves Annotation mode.',
  );
  assert.equal(await settings.isVisible(), true, 'Annotation keeps simulation settings open.');
  await clickCanvasTarget(inductor);
  await dock.getByText('I(L1)', { exact: true }).waitFor();
  await canvas.focus();
  await canvas.press('Delete');
  await canvas.press('r');
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  assert.equal(await properties.isVisible(), false);
  assert.equal(await page.getByTestId('part-L1').count(), 1);
  const cursor = dock.getByRole('slider', { name: /cursor A$/ }).first();
  const cursorB = dock.getByRole('slider', { name: /cursor B$/ }).first();
  assert.equal(await cursor.count(), 1);
  assert.equal(await cursorB.count(), 0);
  await dock.getByRole('button', { name: 'Add second cursor', exact: true }).click();
  await cursor.focus();
  await cursor.press('End');
  assert.equal(await cursor.getAttribute('aria-valuenow'), '0.002');
  await cursorB.press('Home');
  assert.equal(await cursorB.getAttribute('aria-valuenow'), '0');
  assert.equal(await cursor.getAttribute('aria-valuenow'), '0.002');
  await cursorB.press('End');
  await dock
    .locator('.simulation-waveform > svg')
    .first()
    .click({ position: { x: 60, y: 45 } });
  assert.equal(await cursor.getAttribute('aria-valuenow'), '0');
  assert.equal(await cursorB.getAttribute('aria-valuenow'), '0.002');
  assert.equal(
    await page.locator('.canvas-wrap.tool-annotate').count(),
    1,
    'Waveform cursor interactions preserve Annotation mode.',
  );
  await page.screenshot({ path: 'test-results/simulation-probes-light.png' });
  await selectCanvasMode(page, 'Interaction');
  assert.equal(await properties.isVisible(), false);
  const cb = await canvas.boundingBox(),
    db = await dock.boundingBox();
  assert.ok(cb.height > 100 && db.height <= 340 && cb.y + cb.height <= db.y + 1);
  await page.setViewportSize({ width: 1100, height: 740 });
  await page.evaluate(
    (variables) => {
      document.documentElement.dataset.theme = 'dark';
      for (const [key, value] of Object.entries(variables))
        document.documentElement.style.setProperty(key, value);
    },
    appearanceVariables(defaultAppearance, 'dark'),
  );
  await canvas.press('Space');
  const plotBox = await dock.locator('.simulation-plots').boundingBox();
  const firstChart = await dock.locator('.simulation-waveform > svg').first().boundingBox();
  assert.ok(
    firstChart.y + firstChart.height <= plotBox.y + plotBox.height + 1,
    'Compact dock shows the entire first chart, including time ticks.',
  );
  await page.screenshot({ path: 'test-results/simulation-probes-dark.png' });
  await dragDivider(waveformResize, 0, -130);
  const cursorHit = cursor.locator('.simulation-cursor-hit');
  await cursor.press('Home');
  const cursorStart = await cursorHit.boundingBox();
  await cursor.press('End');
  const cursorEnd = await cursorHit.boundingBox();
  await cursor.press('Home');
  const cursorHome = await cursorHit.boundingBox();
  assert.ok(cursorStart && cursorEnd && cursorHome);
  assert.ok(cursorEnd.x > cursorStart.x, 'Home and End expose distinct native time positions.');
  const midpoint = (cursorStart.x + cursorStart.width / 2 + cursorEnd.x + cursorEnd.width / 2) / 2;
  const cursorPoint = {
    x: cursorHome.x + cursorHome.width / 2,
    y: cursorHome.y + cursorHome.height / 2,
  };
  assert.equal(
    await page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest('[data-waveform-cursor]')
          ?.getAttribute('data-waveform-cursor'),
      cursorPoint,
    ),
    '0',
    'Cursor A handle is reachable without a covering control or cursor.',
  );
  await page.mouse.move(cursorPoint.x, cursorPoint.y);
  await page.mouse.down();
  await page.mouse.move(midpoint, cursorPoint.y, { steps: 4 });
  await page.mouse.up();
  assert.ok(
    Math.abs(Number(await cursor.getAttribute('aria-valuenow')) - 0.001) < 0.00002,
    'Dragging Cursor A to its measured midpoint follows native sample time after resize.',
  );
  await page.screenshot({ path: 'test-results/simulation-resized-dark.png' });
  await waveformResize.press('Home');
  assert.equal(await dock.evaluate((el) => el.scrollWidth > el.clientWidth), false);
  assert.equal(await settings.evaluate((el) => el.scrollWidth > el.clientWidth), false);
  assert.equal(await composer.isEditable(), true);
  const compactChat = await chat.boundingBox(),
    compactSettings = await settings.boundingBox();
  assert.ok(compactChat.x + compactChat.width <= compactSettings.x);
  assert.ok(await button('Run').isVisible());
  await page.setViewportSize({ width: 1280, height: 850 });
  await button('Interaction mode').click();
  assert.equal(await dock.count(), 1, 'Mode switching keeps waveforms visible.');
  await button('Close simulation settings').click();
  assert.equal(await dock.count(), 0, 'Closing the window exits simulation and hides waveforms.');
  assert.equal(await button('SPICE').getAttribute('aria-pressed'), 'false');
  await canvas.press('Space');
  // Fit is intentionally deferred until canvas resize settles.
  await page.waitForTimeout(120);
  await clickCanvasTarget(inductor);
  await properties.waitFor();
  assert.equal(
    await properties.getByLabel('Component reference', { exact: true }).inputValue(),
    'L1',
    'Ordinary component properties return after exiting simulation.',
  );
  assert.equal(await dock.count(), 0, 'Clicks outside simulation do not reopen waveforms.');
  const beforePropertiesDraft = await sourceSnapshot();
  const referenceDraft = properties.getByLabel('Component reference', { exact: true });
  await referenceDraft.fill('');
  await openSimulation();
  await settings.waitFor();
  assert.equal(await propertiesDisclosure.getAttribute('aria-expanded'), 'false');
  await propertiesDisclosure.click();
  assert.equal(await referenceDraft.inputValue(), '');
  assert.equal(await settings.isVisible(), true);
  await button('Close simulation settings').click();
  await properties.waitFor();
  assert.equal(
    await referenceDraft.inputValue(),
    '',
    'An invalid Properties draft survives opening and closing the Simulation sidebar.',
  );
  assert.deepEqual(await sourceSnapshot(), beforePropertiesDraft);
  await referenceDraft.press('Escape');
  assert.equal(await referenceDraft.inputValue(), 'L1');
  await openSimulation();
  await dock.getByText('I(L1)', { exact: true }).waitFor();
  await openSimulation();
  const displayedWaveforms = async () => ({
    paths: await dock
      .locator('.simulation-trace')
      .evaluateAll((paths) => paths.map((p) => p.getAttribute('d'))),
    cursors: await dock
      .getByRole('slider')
      .evaluateAll((sliders) => sliders.map((s) => s.getAttribute('aria-valuenow'))),
  });
  const completedWaveforms = await displayedWaveforms();
  assert.ok(completedWaveforms.paths.length && completedWaveforms.cursors.length);
  const completedRequests = requests;
  await settings.getByLabel('Input voltage (V)', { exact: true }).fill('18');
  assert.deepEqual(
    await displayedWaveforms(),
    completedWaveforms,
    'Electrical parameter edits retain completed samples, view and cursors.',
  );
  await settings.getByLabel('Input voltage (V)', { exact: true }).fill('24');
  const inputSelection = settings.getByRole('combobox', { name: 'DC input', exact: true });
  // Finish scrolling the settings pane before opening its scroll-dismissed menu.
  await inputSelection.scrollIntoViewIfNeeded();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await inputSelection.click();
  await page.getByRole('option', { name: /^J2 ·/ }).click();
  assert.deepEqual(
    await displayedWaveforms(),
    completedWaveforms,
    'Terminal selection edits retain the displayed result.',
  );
  await inputSelection.click();
  await page.getByRole('option', { name: /^J1 ·/ }).click();
  await page.getByLabel('Duty cycle (%)', { exact: true }).fill('0');
  assert.equal(await button('Run').isDisabled(), true);
  assert.deepEqual(
    await displayedWaveforms(),
    completedWaveforms,
    'Invalid parameter drafts leave completed waveforms visible.',
  );
  assert.equal(requests, completedRequests, 'Editing setup parameters never starts a solver.');
  const validationAlert = settings.getByRole('alert');
  await validationAlert.waitFor();
  assert.equal(await settings.locator('.simulation-settings-footer [role="alert"]').count(), 1);
  const validationBox = await validationAlert.boundingBox();
  const runBox = await button('Run').boundingBox();
  assert.ok(
    validationBox.y + validationBox.height <= runBox.y,
    'Validation errors wrap above Run in the fixed footer.',
  );
  await button('Interaction mode').click();
  assert.equal(await settings.isVisible(), true);
  await button('Close simulation settings').click();
  assert.equal(await settings.count(), 0);
  assert.equal(await page.locator('.chat-panel:visible').count(), 1);
  assert.equal(await cursor.count(), 0, 'Closing simulation settings hides waveform cursors.');
  await openSimulation();
  assert.equal(
    await page.getByLabel('Duty cycle (%)', { exact: true }).inputValue(),
    '0',
    'Closing simulation settings preserves settings.',
  );
  await page.getByLabel('Duty cycle (%)', { exact: true }).fill('50');
  await openSimulation();
  await button('Run').click();
  await dock.getByRole('group', { name: 'Waveform controls' }).waitFor();
  assert.equal(await settings.isVisible(), true, 'Settings stay usable after running.');
  await button('Source').click();
  const beforeDraft = await sourceSnapshot();
  const nativeEntry = beforeDraft.native.files.find(
    (file) => file.name === beforeDraft.native.entry,
  );
  assert.ok(nativeEntry);
  assert.equal(
    await readSource(page),
    nativeEntry.source,
    'Source shows the native project file, not a private snapshot.',
  );
  assert.deepEqual(JSON.parse(beforeDraft.source), JSON.parse(source));
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await fillSource(page, '{invalid');
  await button('Schematic').click();
  await page.locator('.source-editor-error[role="alert"]').waitFor();
  assert.equal(await readSource(page), '{invalid');
  assert.equal(await canvas.isVisible(), false, 'Invalid Source blocks canvas entry.');
  const pendingDraft = await sourceSnapshot();
  assert.equal(
    pendingDraft.source,
    beforeDraft.source,
    'An invalid native draft does not change validated content.',
  );
  assert.equal(pendingDraft.undoDepth, beforeDraft.undoDepth);
  assert.notEqual(pendingDraft.sourceDraft, null);
  await fillSource(page, nativeEntry.source);
  await button('Schematic').click();
  assert.deepEqual(
    await sourceSnapshot(),
    beforeDraft,
    'Restoring the native text leaves design, undo and source files unchanged.',
  );
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  assert.equal(await cursor.count(), 0, 'Pending Source discards prior results.');
  assert.equal(await dock.count(), 0, 'Pending Source clears the old probe intent.');
  await openSimulation();
  await canvas.press('Space');
  await clickCanvasTarget(inductor);
  await dock.getByText('Run the simulation to inspect this point.', { exact: true }).waitFor();
  assert.equal(await properties.isVisible(), false);
  holdRun = true;
  await openSimulation();
  const requested = page.waitForRequest('**/api/simulation/transient');
  await openSimulation();
  await button('Run').click();
  await button('Stop').waitFor();
  await requested;
  await assertFooterActions(settings.locator('.simulation-settings-footer'), [
    { label: 'Stop', iconOnly: true },
  ]);
  await button('Stop').click();
  await button('Run').waitFor();
  await button('Interaction mode').click();
  if (heldRoute) await heldRoute.abort().catch(() => {});
  assert.equal(await cursor.count(), 0, 'Cancelled runs never expose waveforms.');
  await openSimulation();
  const abandoned = page.waitForRequest('**/api/simulation/transient');
  await openSimulation();
  await button('Run').click();
  await abandoned;
  await button('Stop').waitFor();
  await selectCanvasMode(page, 'Annotation');
  assert.equal(await button('Stop').isVisible(), true, 'Switching modes keeps the solver running.');
  await selectCanvasMode(page, 'Interaction');
  assert.equal(await button('Stop').isVisible(), true);
  await button('Close simulation settings').click();
  await openSimulation();
  await button('Run').waitFor();
  await settings.getByRole('alert').filter({ hasText: 'Simulation cancelled.' }).waitFor();
  if (heldRoute) await heldRoute.abort().catch(() => {});
  const leavingSchematic = page.waitForRequest('**/api/simulation/transient');
  await button('Run').click();
  await leavingSchematic;
  await button('Stop').waitFor();
  await button('Source').click();
  await button('Schematic').click();
  await openSimulation();
  await button('Run').waitFor();
  await settings.getByRole('alert').filter({ hasText: 'Simulation cancelled.' }).waitFor();
  if (heldRoute) await heldRoute.abort().catch(() => {});
  assert.equal(await cursor.count(), 0, 'Leaving the schematic cancels an active run.');
  holdRun = false;
  await openSimulation();
  await button('Run').click();
  await dock.getByRole('group', { name: 'Waveform controls' }).waitFor();
  assert.equal(await settings.isVisible(), true, 'Settings stay usable after running.');
  await button('Source').click();
  await page.getByRole('navigation', { name: 'Project files', exact: true }).waitFor();
  await dock.waitFor({ state: 'hidden' });
  await button('Schematic').click();
  await openSimulation();
  await cursor.waitFor({ state: 'visible' });
  await button('Source').click();
  const schematicName = await selectSchematicSource();
  const buckNative = projectNativeFiles(
    parseProject(await readFile('tests/fixtures/reference/lm2598-to220-7-buck.json', 'utf8')),
    'buck.kicad_pro',
  );
  const buckSchematic = buckNative.files.find((file) => file.name === 'buck.kicad_sch');
  assert.ok(buckSchematic);
  await fillSource(page, buckSchematic.source);
  await button('Apply').click();
  assert.equal(
    await readSource(page),
    buckSchematic.source,
    `Apply commits ${schematicName} as native schematic text.`,
  );
  expectedSource = await primarySimulationSource();
  await button('Schematic').click();
  await openSimulation();
  await settings.getByLabel('Duration (ms)', { exact: true }).waitFor();
  async function probeBuckOutput() {
    const capacitor = parseProject(expectedSource).schematic.parts.find(
      (part) => part.ref === 'C6',
    );
    await clickCanvasTarget(
      page.locator('[data-probe-part="' + capacitor.id + '"][data-probe-pin="0"]'),
    );
    assert.equal(await properties.isVisible(), false);
  }

  for (const name of [
    'Input voltage (V)',
    'PWM frequency (kHz)',
    'Duty cycle (%)',
    'DC input',
    'PWM terminal',
    'Output terminal',
    'Switch',
    'Output inductor',
  ])
    assert.equal(
      await settings.getByLabel(name, { exact: true }).count(),
      0,
      name + ' is derived from the schematic.',
    );
  assert.deepEqual(
    await settings
      .locator('.simulation-settings-body > .simulation-fields input')
      .evaluateAll((fields) => fields.map((field) => field.getAttribute('aria-label'))),
    ['Duration (ms)', 'Max. time step (µs)'],
  );
  await button('Run').click();
  await page.locator('.simulation-result-controls').waitFor({ state: 'attached' });
  assert.equal(await dock.count(), 0, 'New circuits require a fresh probe even after running.');
  await probeBuckOutput();
  await dock.getByRole('group', { name: 'Waveform controls' }).waitFor();
  assert.equal(
    await dock
      .getByText('No current trace for this object. Probe a connected pin or wire for voltage.', {
        exact: true,
      })
      .count(),
    0,
    'Stale probes cannot leak across project replacements.',
  );
  await page.screenshot({ path: 'test-results/simulation-bundled-buck.png' });
  await button('Source').click();
  await selectSchematicSource();
  const edited = editNativePart(
    editNativePart(await readSource(page), 'V1', { 'Sim.Params': 'dc=18' }),
    'C3',
    { 'OpenPE.InitialVoltage': '0' },
  );
  await fillSource(page, edited);
  await button('Apply').click();
  expectedSource = await primarySimulationSource();
  await button('Schematic').click();
  await openSimulation();
  assert.equal(await cursor.count(), 0, 'Circuit changes invalidate prior results.');
  constantValue = 0;
  const rerun = page.waitForRequest('**/api/simulation/transient');
  await openSimulation();
  await button('Run').click();
  const payload = (await rerun).postDataJSON();
  // The LM2598 fixture takes its voltage and soft-start condition from native fields.
  const editedDeck = buildSpiceDeck(parseProject(payload.source).schematic, payload.config);
  assert.match(editedDeck.netlist, /^V\d+ \S+ 0 DC 18$/m);
  assert.match(editedDeck.netlist, /^C\d+ \S+ \S+ \S+ IC=0$/m);
  assert.equal(await dock.count(), 0);
  await probeBuckOutput();
  await dock.getByRole('group', { name: 'Waveform controls' }).waitFor();
  assert.match(
    await dock
      .getByRole('slider', { name: /cursor A$/ })
      .first()
      .getAttribute('aria-valuetext'),
    /, 0 V$/,
  );
  assert.doesNotMatch(
    await dock.locator('.simulation-trace').first().getAttribute('d'),
    /NaN|Infinity/,
    'Zero-valued traces retain valid scales.',
  );
  constantValue = -0.00042;
  await openSimulation();
  await button('Run').click();
  await dock
    .getByRole('slider', { name: /cursor A$/ })
    .first()
    .filter({ has: page.locator('.simulation-cursor-value') })
    .waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="slider"]')].some((el) =>
      el.getAttribute('aria-valuetext')?.endsWith(', -420 µV'),
    ),
  );
  assert.doesNotMatch(
    await dock.locator('.simulation-trace').first().getAttribute('d'),
    /NaN|Infinity/,
    'Constant negative signals use finite engineering scales.',
  );
  await button('Source').click();
  await selectSchematicSource();
  const unsupported = editNativePart(await readSource(page), 'U1', {
    'Sim.Library': 'unavailable.mod',
  });
  await fillSource(page, unsupported);
  const unsupportedRecovered = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/state') &&
      response.request().method() === 'POST' &&
      response
        .request()
        .postDataJSON()
        .documents.some((document) => document.source.includes('unavailable.mod')),
  );
  await button('Apply').click();
  await button('Schematic').click();
  await openSimulation();
  await settings.getByRole('alert').waitFor();
  assert.match(await settings.getByRole('alert').innerText(), /U1: unsupported model identity/);
  assert.equal(await button('Run').isDisabled(), true);
  await unsupportedRecovered;
  const beforePluginEdit = state.documents.map(({ source, sourceDraft, dirty }) => ({
    source,
    sourceDraft,
    dirty,
  }));
  await button('Plugins').click();
  const spiceSwitch = page
    .getByRole('region', { name: 'OpenPE plugins' })
    .getByRole('switch', { name: 'SPICE enabled' });
  await spiceSwitch.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="SPICE enabled"]')
        ?.getAttribute('aria-checked') === 'false',
  );
  await button('Return to workspace').click();
  assert.equal(await button('SPICE').count(), 0);
  assert.equal(await settings.count(), 0);
  assert.equal(await dock.count(), 0);
  assert.deepEqual(
    state.documents.map(({ source, sourceDraft, dirty }) => ({ source, sourceDraft, dirty })),
    beforePluginEdit,
    'Plugin changes preserve complete design data and dirty state.',
  );
  await button('Plugins').click();
  await spiceSwitch.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="SPICE enabled"]')
        ?.getAttribute('aria-checked') === 'true',
  );
  await button('Return to workspace').click();
  await button('SPICE').waitFor();
  await openSimulation();
  await settings.waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'Simulation renderer: shared sidebar with retained Properties and settings, waveform pointer/keyboard resize, clamping, cancellation/reset, responsive themed plots, zero/negative scales, shared cursor, probing, setup-edit result retention, footer validation errors, settings persistence and Source invalidation passed.',
  );
}

try {
  await checkSimulationUi();
} finally {
  await browser.close();
}
