// Isolated headless renderer with mocked Agent and solver responses.
// Never launches Electron, installed providers, or a real solver.
import assert from 'node:assert/strict';
import { selectCanvasMode } from './visualization-test-helpers.mjs';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

import { validateAgentWorkspaceContext } from '../server/agent-context-format.mjs';
import { fillSource, selectSourceFile } from './source-editor-test-helpers.mjs';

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
const { pinPositions } = await tsImport('../lib/circuit.ts', import.meta.url);
const { createEmptyPCB } = await tsImport('../lib/pcb-layout.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const project = createProject(switchingStageFixture());
project.pcb = createEmptyPCB();
const source = serializeProject(project);
const id = '00000000-0000-4000-8000-000000000001';
let state = {
  version: 2,
  documents: [
    {
      id,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'context.kicad_pro',
      sessions: [{ id: 'context-session', messages: [], draft: '' }],
      activeSessionId: 'context-session',
    },
  ],
  activeDocumentId: id,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: defaultAgentPreferences.models,
};
const workbench = bundledWorkbenchCatalog();
const chats = [];
let runs = 0;
const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      import {ProjectCore} from './core/project-core';
      import {captureAgentPresentation} from './context/agent-presentation';
      window.captureAgentPresentation = captureAgentPresentation;
      window.agentProjectReads = [];
      const query = ProjectCore.prototype.query;
      ProjectCore.prototype.query = function(id, ...args) {
        const result = query.call(this, id, ...args);
        if (id === 'project.get') window.agentProjectReads.push(result?.project.id);
        return result;
      };
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/agent-context-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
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
      connection: async () => ({ base: 'http://localhost', token: 'fixture' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
    const fetch = window.fetch.bind(window);
    const encoder = new TextEncoder();
    let deliverResult;
    window.workspaceObservations = [];
    window.fetch = async (input, options) => {
      const pathname = new URL(String(input), location.href).pathname;
      if (pathname === '/api/chat/tool-result') {
        const response = JSON.parse(options.body);
        window.workspaceObservations.push(response);
        deliverResult();
        return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
      }
      const response = await fetch(input, options);
      if (pathname !== '/api/chat' || !window.observeWorkspace) return response;
      window.observeWorkspace = false;
      const tail = await response.text();
      const { sessionId } = JSON.parse(options.body);
      const event = {
        type: 'capability-request',
        sessionId,
        runId: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        token: crypto.randomUUID(),
        tool: 'openpe_query',
        arguments: { name: 'workbench.state' },
      };
      return new Response(
        new ReadableStream({
          start(controller) {
            deliverResult = () => {
              controller.enqueue(encoder.encode(tail));
              controller.close();
            };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          },
        }),
        { headers: response.headers },
      );
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      return route.fulfill({ json: state });
    }
    if (pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (pathname === '/api/appearance') return route.fulfill({ json: defaultAppearance });
    if (pathname === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (pathname === '/api/agents')
      return route.fulfill({ json: [{ id: 'codex', available: true, supportsEffort: true }] });
    if (pathname === '/api/models')
      return route.fulfill({
        json: {
          models: [
            { id: 'fixture-model', label: 'Fixture model', efforts: ['low', 'medium', 'high'] },
          ],
          defaultModel: 'fixture-model',
        },
      });
    if (pathname === '/api/workbench-plugins')
      return route.fulfill({ json: { ...workbench, updatedAt: Date.now() } });
    if (pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'private-version' } });
    if (pathname === '/api/simulation/result') return route.fulfill({ json: { result: null } });
    if (pathname === '/api/simulation/transient') {
      runs++;
      const payload = route.request().postDataJSON();
      const deck = buildSpiceDeck(parseProject(payload.source).schematic, payload.config);
      const time = Array.from({ length: 801 }, (_, i) => (i * payload.config.stop) / 800);
      return route.fulfill({
        json: {
          version: 'private-version',
          log: 'private-log',
          time,
          traces: deck.traces.map((trace, n) => ({
            ...trace,
            values: time.map((_, i) => (i === 473 ? 100 + n : i / 800 + n)),
          })),
        },
      });
    }
    if (pathname === '/api/chat') {
      const payload = route.request().postDataJSON();
      validateAgentWorkspaceContext(
        payload.context.workspace,
        payload.context.id,
        payload.context.basis,
      );
      chats.push(payload);
      return route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"type":"text","text":"Controlled reply"}\n\ndata: {"type":"done","outcome":"completed"}\n\n',
      });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({ body: await readFile('public' + pathname) });
    if (pathname.startsWith('/api/')) throw new Error(`Unexpected API call: ${pathname}`);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const canvas = page.getByTestId('schematic-canvas');
  await canvas.waitFor().catch(async (error) => {
    throw new Error(
      `${error.message}\n${errors.join('\n')}\n${(await page.locator('body').innerText()).slice(0, 4000)}`,
    );
  });
  await page.waitForFunction((id) => window.agentProjectReads.includes(id), project.id);
  assert.equal(chats.length, 0, 'Opening prepares project context without starting a turn.');
  const preparedReads = await page.evaluate(() => window.agentProjectReads.length);
  const presentation = await page.evaluate(() => {
    const host = document.createElement('section');
    host.style.cssText = 'position:fixed;left:10px;top:10px;width:240px;height:160px';
    host.innerHTML =
      '<label>Visible draft<input value="12.7"></label><label>Selected<input type="checkbox" checked></label>' +
      '<input type="password" value="credential-secret"><div hidden>hidden-secret</div>' +
      '<div class="chat-panel">conversation-secret</div><div style="overflow:hidden;height:10px"><div style="margin-top:100px">clipped-secret</div></div>';
    document.body.append(host);
    const capture = window.captureAgentPresentation(host);
    host.remove();
    return capture;
  });
  assert.ok(presentation.controls.some((control) => control.value === '12.7'));
  assert.ok(presentation.controls.some((control) => control.checked));
  assert.doesNotMatch(
    JSON.stringify(presentation),
    /credential-secret|hidden-secret|conversation-secret|clipped-secret/,
  );
  async function send(text, observe = false) {
    const count = chats.length;
    const replies = await page.locator('.agent-markdown').count();
    const observations = await page.evaluate((observe) => {
      window.observeWorkspace = observe;
      return window.workspaceObservations.length;
    }, observe);
    await page.getByRole('textbox', { name: 'Message your agent' }).fill(text);
    await button('Send message').click();
    await page.waitForFunction(
      (count) => document.querySelectorAll('.agent-markdown').length > count,
      replies,
    );
    await button('Send message').waitFor();
    assert.equal(chats.length, count + 1);
    const overview = chats.at(-1).context.workspace;
    assert.deepEqual(Object.keys(overview.ui).sort(), [
      'active',
      'activeSchematicId',
      'selection',
      'view',
    ]);
    if (!observe) return overview;
    const { result, error } = await page.evaluate(
      (index) => window.workspaceObservations[index],
      observations,
    );
    assert.equal(error, undefined);
    assert.equal(overview.simulation.status, result.simulation.status);
    assert.equal(overview.simulation.result ?? null, null);
    assert.ok(
      Buffer.byteLength(JSON.stringify(overview)) < Buffer.byteLength(JSON.stringify(result)),
    );
    return result;
  }
  let context = await send('Before simulation');
  assert.equal(
    await page.evaluate(() => window.agentProjectReads.length),
    preparedReads,
    'The first Send reuses the prepared project context.',
  );
  assert.deepEqual(context.project, JSON.parse(source));
  assert.equal(context.simulation.status, 'not-opened');
  assert.equal(runs, 0);
  context = await send('Read live controls', true);
  assert.equal(context.ui.mode, 'interaction');
  assert.ok(
    context.ui.presentation.controls.some((control) => control.label === 'SPICE Simulation'),
  );
  const observedReads = await page.evaluate(() => window.agentProjectReads.length);
  // Keep the submitted draft unchanged while editing: the retained conversation
  // must obtain the live design at Send, even without another composer render.
  const composer = page.getByRole('textbox', { name: 'Message your agent' });
  await composer.fill('Read the edit made after this draft');
  await page.getByTestId('symbol-hit-R1').click();
  await canvas.press('ArrowRight');
  await page.locator('.dirty-dot').first().waitFor();
  await page.waitForFunction((count) => window.agentProjectReads.length > count, observedReads);
  const editedReads = await page.evaluate(() => window.agentProjectReads.length);
  const editedChat = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/api/chat',
  );
  await button('Send message').click();
  const editedPayload = (await editedChat).postDataJSON();
  assert.equal(await page.evaluate(() => window.agentProjectReads.length), editedReads);
  assert.equal(
    editedPayload.context.workspace.project.schematic.components.find(
      (part) => part.reference === 'R1',
    ).position.x,
    Number((project.schematic.parts.find((part) => part.ref === 'R1').x + 1.27).toFixed(4)),
  );
  assert.equal(editedPayload.context.parts, undefined);
  assert.notEqual(editedPayload.context.basis, chats[0].context.basis);
  await page.waitForFunction(() => document.querySelectorAll('.agent-markdown').length >= 3);
  await button('Stop generation').waitFor({ state: 'hidden' });
  await canvas.press('Control+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  await button('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  context = await send('Inspect Layout presentation', true);
  assert.equal(context.ui.view, 'layout');
  assert.equal(context.ui.layoutView.boardId, project.pcb.id);
  assert.ok(context.ui.layoutView.viewport.width > 0);
  assert.ok(
    context.ui.presentation.drawings.some((drawing) => drawing.label === 'PCB layout editor'),
  );
  await button('Schematic').click();
  await button('SPICE Simulation').click();
  await button('Run').click();
  await button('Stop').waitFor({ state: 'hidden' });
  const target = project.schematic.parts.find((part) => part.ref === 'J3');
  const position = pinPositions(target, project.schematic.libraries[target.libId])[0];
  const point = await canvas.evaluate((svg, p) => {
    const screen = new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  }, position);
  await page.mouse.click(point.x, point.y);
  await page.locator('.simulation-waveform').first().waitFor();
  const cursorA = page.getByRole('slider', { name: /cursor A$/ }).first();
  const cursorB = page.getByRole('slider', { name: /cursor B$/ }).first();
  assert.equal(await cursorA.count(), 1);
  assert.equal(await cursorB.count(), 0);
  await button('Add second cursor').click();
  await cursorA.press('Home');
  await cursorB.press('End');
  context = await send('Read the simulation and cursor measurements', true);
  assert.equal(context.simulation.status, 'completed');
  assert.equal(context.simulation.waveformsVisible, true);
  const { icDatasheet: _icDatasheet, ...fullSubmission } = context;
  const submittedOverview = chats.at(-1).context.workspace;
  const fullBytes = Buffer.byteLength(JSON.stringify(fullSubmission));
  const overviewBytes = Buffer.byteLength(JSON.stringify(submittedOverview));
  const curvePoints = context.simulation.result.traces.reduce(
    (total, trace) => total + trace.samples.length + (trace.visibleWindow?.samples.length ?? 0),
    0,
  );
  assert.ok(curvePoints > 0 && overviewBytes < fullBytes);
  console.log(
    `SPICE fixture workspace payload: ${fullBytes} bytes with ${curvePoints} curve points; ${overviewBytes} bytes on bridged Send.`,
  );
  const trace = context.simulation.result.traces.find((trace) => trace.selected);
  assert.ok(trace.visibleWindow);
  assert.equal(
    trace.visibleWindow.cursors[0].time,
    Number(await cursorA.getAttribute('aria-valuenow')),
  );
  assert.equal(
    trace.visibleWindow.cursors[1].time,
    Number(await cursorB.getAttribute('aria-valuenow')),
  );
  assert.doesNotMatch(JSON.stringify(context), /private-version|private-log/);
  assert.equal(
    context.simulation.result.traces.length,
    buildSpiceDeck(project.schematic, context.simulation.config).traces.length,
  );
  await selectCanvasMode(page, 'Annotation');
  context = await send('Same result in Annotation mode', true);
  assert.equal(context.ui.mode, 'annotation');
  assert.equal(context.simulation.result.status, 'completed');
  await button('Close simulation settings').click();
  context = await send('Closed settings keep completed results', true);
  assert.equal(context.simulation.settingsVisible, false);
  assert.equal(context.simulation.waveformsVisible, false);
  assert.equal(context.simulation.result.status, 'completed');
  const completedConfig = context.simulation.config;
  await button('SPICE Simulation').click();
  await page.getByLabel('Input voltage (V)', { exact: true }).fill('18');
  context = await send('Edited setup keeps the previous result configuration', true);
  assert.equal(context.simulation.config.voltage, 18);
  assert.deepEqual(context.simulation.resultConfig, completedConfig);
  assert.equal(context.simulation.result.status, 'completed');
  await page.getByLabel('Duration (ms)', { exact: true }).fill('invalid');
  context = await send('Invalid timing', true);
  assert.equal(
    context.simulation.result.status,
    'completed',
    'Invalid timing drafts retain the displayed completed result.',
  );
  assert.equal(context.simulation.result.sampleCount, 801);
  assert.equal(context.simulation.waveformsVisible, true);
  assert.equal(context.simulation.status, 'completed');
  assert.equal(context.simulation.config, null);
  assert.deepEqual(context.simulation.resultConfig, completedConfig);
  assert.ok(context.simulation.errors.length);
  await button('Source').click();
  await selectSourceFile(page, 'context.kicad_pro');
  await fillSource(page, '{invalid source');
  context = await send('Review my unapplied Source draft');
  assert.equal(context.source.pending, true);
  assert.equal(
    context.source.draft,
    null,
    'Agent context cannot expose pending native draft bytes.',
  );
  assert.ok(context.source.draftCharacters > 0);
  assert.doesNotMatch(JSON.stringify(context), /\{invalid source/);
  assert.deepEqual(context.project, JSON.parse(source));
  assert.equal(context.simulation.result, null);
  const previousReads = await page.evaluate(() => window.agentProjectReads.length);
  const previousChats = chats.length;
  await button('New project').click();
  await page.waitForFunction((count) => window.agentProjectReads.length > count, previousReads);
  const newProjectId = await page.evaluate(() => window.agentProjectReads.at(-1));
  assert.notEqual(newProjectId, project.id);
  assert.equal(chats.length, previousChats, 'Creating a project prepares context locally.');
  context = await send('New project must not inherit results');
  assert.equal(context.project.project.id, newProjectId);
  assert.notEqual(context.ui.activeSchematicId, project.schematic.id);
  assert.equal(context.simulation.status, 'not-opened');
  assert.equal(context.source.pending, false);
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log('Agent workspace context UI checks passed.');
} finally {
  await browser.close();
}
