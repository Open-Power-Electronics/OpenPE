// Exercise the mounted project, real composer and schematic with in-memory recovery and chat.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';
import {
  agentPromptContext,
  validateAgentWorkspaceContext,
} from '../server/agent-context-format.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';

const { switchingStageFixture } = await tsImport(
  '../tests/fixtures/switching-stage.ts',
  import.meta.url,
);
const { createProject, projectSchematicPages, serializeProject } = await tsImport(
  '../lib/project.ts',
  import.meta.url,
);
const { createPart, emptyCircuit } = await tsImport('../lib/circuit.ts', import.meta.url);
const { children, quote, val } = await tsImport('../lib/sexpr.ts', import.meta.url);
const { ProjectCore } = await tsImport('../core/project-core.ts', import.meta.url);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const stage = switchingStageFixture();
stage.title = 'Power stage';
const part = stage.parts.find(({ ref }) => ref === 'Q1');
const q2 = createPart(stage, 'NMOS', 50.8, 25.4);
stage.parts.push(q2);
const q3 = createPart(stage, 'NMOS', 76.2, 25.4);
stage.parts.push(q3);
const core = new ProjectCore(createProject(stage));
const [, child] = [1, 2].map((number) =>
  core.execute('schematic.sheet.create', {
    schematicId: stage.id,
    name: 'Feedback',
    fileName: 'fb' + number + '.kicad_sch',
    pins: [],
    position: { x: 180, y: 40 * number },
  }),
);
const sense = core.execute('schematic.label', {
  schematicId: child.schematicId,
  text: 'SENSE',
  position: { x: 330.2, y: 152.4 },
});
const output = core.execute('schematic.label', {
  schematicId: stage.id,
  text: 'SW-OUT',
  position: { x: 124.46, y: 55.88 },
});
const projectId = crypto.randomUUID();
const backgroundId = crypto.randomUUID();
const state = {
  version: 2,
  documents: [
    {
      id: projectId,
      source: serializeProject(core.getSnapshot().project),
      sourceDraft: null,
      dirty: false,
      filename: 'power.kicad_pro',
      sessions: [{ id: 'first', name: 'Gate drive', messages: [], draft: '' }],
      activeSessionId: 'first',
    },
    {
      id: backgroundId,
      source: serializeProject(createProject()),
      sourceDraft: null,
      dirty: false,
      filename: 'background.kicad_pro',
      sessions: [{ id: 'other', messages: [], draft: '' }],
      activeSessionId: 'other',
    },
  ],
  activeDocumentId: projectId,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: defaultAgentPreferences.models,
};

function resistorBanks() {
  const project = createProject();
  const banks = new ProjectCore(project);
  for (const number of [1, 2]) {
    const { schematicId } = banks.execute('schematic.sheet.create', {
      schematicId: project.schematic.id,
      name: 'Bank ' + number,
      fileName: 'bank' + number + '.kicad_sch',
      pins: [],
      position: { x: 50 * number, y: 50 },
    });
    const page = projectSchematicPages(banks.getSnapshot().project).find(
      ({ circuit }) => circuit.id === schematicId,
    );
    const circuit = structuredClone(page.circuit);
    const resistor = createPart(circuit, 'R', 25.4, 25.4);
    circuit.parts = Array.from({ length: 1001 }, (_, i) => ({
      ...resistor,
      id: crypto.randomUUID(),
      ref: 'R' + ((number - 1) * 1001 + i + 1),
      x: 12.7 * (1 + (i % 50)),
      y: 12.7 * (1 + Math.floor(i / 50)),
    }));
    assert.ok(banks.replaceSchematic(circuit));
  }
  return serializeProject(banks.getSnapshot().project);
}

const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      import {ProjectCore} from './core/project-core';
      const query = ProjectCore.prototype.query;
      ProjectCore.prototype.query = function(...args) {
        if (args[0] === 'project.get' && this.getSnapshot().project?.schematic.id === '${stage.id}')
          window.core = this;
        return query.apply(this,args);
      };
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/agent-references-bundle',
  define: { 'process.env.NODE_ENV': '"development"' },
  logLevel: 'error',
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.stack));
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      writeWorkspaceRecovery: async (content) => {
        window.recovery = JSON.parse(content);
        if (window.delayClose && window.recovery.documents.length === 1)
          await new Promise((resolve) => (window.finishClose = resolve));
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
    window.requests = [];
    const fetch = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname !== '/api/chat') return fetch(url, options);
      const request = JSON.parse(options.body);
      window.requests.push(request);
      return new Response(
        new ReadableStream({
          start(controller) {
            const emit = (event) =>
              controller.enqueue(
                new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'),
              );
            emit({
              type: 'input-ready',
              sessionId: request.sessionId,
              runId: 'fixture',
              token: 'input',
            });
            window.complete = () => {
              emit({ type: 'text', text: 'I found the switch on the power stage.' });
              emit({ type: 'done', outcome: 'completed' });
              controller.close();
            };
            options.signal.addEventListener('abort', () => controller.error(options.signal.reason));
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
  });
  const responses = {
    state,
    appearance: defaultAppearance,
    'layout-preferences': defaultLayoutPreferences,
    'agent-settings': { followUpMode: 'steer' },
    'workbench-plugins': bundledWorkbenchCatalog(),
    agents: [{ id: 'codex', available: true, supportsCapabilities: true }],
    models: {
      models: [{ id: 'fixture-model', label: 'Fixture model', efforts: ['low'] }],
      defaultModel: 'fixture-model',
    },
  };
  await page.route('http://localhost/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.startsWith('/api/')) {
      const json = responses[pathname.slice(5)];
      assert.ok(json, 'Unexpected API ' + pathname);
      return route.fulfill({ json });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        body: await readFile('public' + pathname),
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  const openWorkspace = async () => {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
      await page.addStyleTag({ content: file.text });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
  };
  await openWorkspace();
  const chat = page.locator('.chat-panel:visible');
  const input = chat.getByRole('textbox', { name: 'Message your agent' });
  const button = (name) => chat.getByRole('button', { name, exact: true });
  const list = page.getByRole('listbox', { name: 'Design references' });
  const commands = page.getByRole('listbox', { name: 'Conversation commands' });
  const canvas = page.getByTestId('schematic-canvas');
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement);
  const type = (text) => input.pressSequentially(text);
  const requests = () => page.evaluate(() => window.requests);
  const waitForRequests = (count) => waitForAsync(page, (n) => window.requests.length === n, count);
  const shots = async (name) => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await chat.screenshot({
        path: path.join(
          process.argv[2] ?? 'test-results/agent-references',
          name + '-' + theme + '.png',
        ),
        animations: 'disabled',
      });
    }
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  };
  await canvas.getByTestId('part-Q1').waitFor();
  await input.fill('Check ');
  await type('@');
  await list.waitFor();
  const selected = list.locator('[aria-selected=true]');
  const first = await selected.textContent();
  await input.press('ArrowDown');
  assert.notEqual(await selected.textContent(), first);
  await input.press('ArrowUp');
  assert.equal(await selected.textContent(), first);
  await type('Q1');
  assert.equal(await list.getByRole('option').count(), 1);
  assert.match(await selected.textContent(), /Q1/);
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.ok(await list.isVisible());
  await input.press('Enter');
  assert.ok(await list.isHidden());
  assert.equal(await input.inputValue(), 'Check @Q1 ');
  assert.deepEqual(await requests(), []);
  await input.press('Enter');
  await waitForRequests(1);
  const [request] = await requests();
  assert.equal(request.prompt, 'Check @Q1');
  const { context } = request;
  const validated = validateAgentWorkspaceContext(context.workspace, context.id, context.basis);
  const expected = [
    {
      kind: 'component',
      id: part.id,
      label: 'Q1',
      sheetId: stage.id,
      sheetName: 'Power stage',
      value: part.value,
    },
  ];
  assert.deepEqual(context.workspace.references, expected);
  assert.deepEqual(agentPromptContext(context, true, validated).workspace.references, expected);
  const link = button('Locate component Q1 · Power stage');
  for (const phase of ['keydown', 'keyup']) {
    assert.equal(
      await link.evaluate(
        (element, type) =>
          element.dispatchEvent(
            new KeyboardEvent(type, {
              key: 'Enter',
              keyCode: 229,
              bubbles: true,
              cancelable: true,
            }),
          ),
        phase,
      ),
      false,
    );
  }
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await link.click();
  assert.ok(await focused(input));
  assert.equal(await canvas.locator('.part.is-selected').count(), 0);
  await input.dispatchEvent('compositionend');
  await link.press('Enter');
  await canvas.locator('[data-testid="part-Q1"].is-selected').waitFor();
  assert.equal(await page.evaluate(() => window.core.getSnapshot().undoDepth), 0);
  for (const symbol of ['@', '/']) {
    await input.fill('');
    await input.dispatchEvent('keydown', { key: 'Process', keyCode: 229 });
    await page.keyboard.insertText(symbol);
    assert.ok((await list.isHidden()) && (await commands.isHidden()));
    await input.dispatchEvent('keyup', { key: 'Process', keyCode: 229 });
    await input.fill('');
    await input.dispatchEvent('compositionstart');
    await type(symbol);
    assert.ok((await list.isHidden()) && (await commands.isHidden()));
    await input.dispatchEvent('keydown', { key: 'Escape', keyCode: 27 });
    await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 13 });
    assert.equal(await input.inputValue(), symbol);
    await input.dispatchEvent('compositionend');
    assert.ok(await button('Stop generation').isVisible());
  }
  await input.fill('');
  await type('@');
  await input.press('Escape');
  assert.ok((await list.isHidden()) && (await button('Stop generation').isVisible()));
  assert.equal(await input.inputValue(), '@');
  await input.fill('/');
  await commands.waitFor();
  await shots('conversation-commands');
  await input.press('Escape');
  await input.fill('Trace ');
  await button('Steer current run').waitFor();
  await type('@SW');
  await list.getByRole('option', { name: /^SW Net/ }).click();
  assert.equal(await input.inputValue(), 'Trace @SW ');
  await type('on @Feed');
  assert.equal(await list.getByRole('option', { name: /^Feedback Sheet/ }).count(), 2);
  assert.ok(
    await list
      .getByRole('option', { name: /^Feedback Sheet · Home › Feedback · fb1\.kicad_sch/ })
      .isVisible(),
  );
  await shots('matching-sheet-names');
  await input.press('ArrowDown');
  assert.match(await selected.innerText(), /Home › Feedback · fb2\.kicad_sch/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), 'Trace @SW on @Feedback ');
  await button('Queue message').click();
  const queue = chat.getByRole('region', { name: 'Queued messages' });
  assert.ok(await queue.getByRole('button', { name: 'Steer', exact: true }).isDisabled());
  await page.evaluate(() => window.complete());
  await waitForRequests(2);
  const second = (await requests())[1].context;
  validateAgentWorkspaceContext(second.workspace, second.id, second.basis);
  assert.deepEqual(
    second.workspace.references.map(({ kind, label, sheetId }) => [kind, label, sheetId]),
    [
      ['net', 'SW', stage.id],
      ['sheet', 'Feedback', child.schematicId],
    ],
  );
  assert.equal(second.workspace.references[1].id, child.schematicId);
  const sheetLink = button('Locate sheet Feedback · Home › Feedback · fb2.kicad_sch');
  assert.equal(await sheetLink.getAttribute('title'), 'Home › Feedback · fb2.kicad_sch');
  await sheetLink.press('Enter');
  await page.locator('.sheet-path [aria-current=page]').filter({ hasText: 'Feedback' }).waitFor();
  // The target lies outside a fresh canvas's default camera. Verify its real bounds
  // on the chosen sheet, excluding miniatures shown in the parent sheet.
  const waitForSense = (visible) =>
    waitForAsync(
      page,
      ({ id, visible }) => {
        const svg = document.querySelector('[data-testid="schematic-canvas"]');
        const label = svg?.querySelector(
          `[data-selection-id="${id}"]:not([data-schematic-sheet-preview] *)`,
        );
        if (!label || document.activeElement !== svg) return false;
        const bounds = svg.getBoundingClientRect();
        const rect = label.getBoundingClientRect();
        const inside =
          rect.left >= bounds.left &&
          rect.right <= bounds.right &&
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom;
        const pannedRight =
          rect.left >= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        return visible ? inside : pannedRight;
      },
      { id: sense.selection[0], visible },
    );
  await waitForSense(true);
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2);
  await page.mouse.up({ button: 'middle' });
  await waitForSense(false);
  const home = page
    .getByRole('navigation', { name: 'Sheet path' })
    .getByRole('button', { name: 'Home' });
  await home.click();
  await canvas.locator(`[data-schematic-sheet-block="${child.blockId}"]`).press('Enter');
  await waitForSense(false);
  await home.click();
  await canvas.getByTestId('part-Q1').waitFor();
  await sheetLink.click();
  await waitForSense(true);
  await button('Locate net SW · Power stage').click();
  await canvas.locator('[data-testid="label-SW"].is-selected').waitFor();
  await page.evaluate(() => window.complete());
  await button('Send message').waitFor();
  await input.fill('Compare ');
  await type('@Q1');
  await input.press('Enter');
  await type('with @');
  await list.waitFor();
  await shots('reference-picker');
  await input.press('Escape');
  await input.press('Backspace');
  const retained = await input.inputValue();
  const removePart = (id = part.id) =>
    page.evaluate(
      ({ schematicId, id }) => {
        window.core.execute('schematic.delete', { schematicId, ids: [id] });
      },
      { schematicId: stage.id, id },
    );
  await removePart();
  await input.press('Enter');
  const stale = chat.getByRole('alert').filter({ hasText: /@Q1.*no longer available/ });
  await stale.waitFor();
  assert.equal((await requests()).length, 2);
  assert.equal(await input.inputValue(), retained);
  await page.evaluate(() => window.core.undo());
  await sheetLink.click();
  await waitForSense(true);
  await input.press('Enter');
  await waitForRequests(3);
  assert.equal((await requests())[2].context.workspace.ui.activeSchematicId, child.schematicId);
  await type('@Q1');
  await input.press('Enter');
  await button('Queue message').click();
  await removePart();
  await page.evaluate(() => window.complete());
  await queue.getByText('Queue paused').waitFor();
  await stale.waitFor();
  assert.equal((await requests()).length, 3);
  await page.evaluate(() => window.core.undo());
  await queue.getByRole('button', { name: 'Resume queue' }).click();
  await waitForRequests(4);
  await page.evaluate(() => window.complete());
  await button('Send message').waitFor();
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), '@Q1');
  await removePart();
  await input.press('Enter');
  await stale.waitFor();
  assert.equal((await requests()).length, 4);
  await page.evaluate(() => window.core.undo());
  await input.press('Enter');
  await waitForRequests(5);
  await input.fill('Keep this draft\n');
  await type('/');
  await commands.waitFor();
  const command = (label) => commands.getByRole('option').filter({ hasText: label });
  assert.ok(await command('/stop').isEnabled());
  assert.ok(await command('/compact').isDisabled());
  assert.match(await command('/compact').innerText(), /Manual compaction is unavailable/);
  await command('/compact').dispatchEvent('click');
  assert.equal(await input.inputValue(), 'Keep this draft\n/');
  await input.press('Escape');
  assert.ok((await commands.isHidden()) && (await button('Stop generation').isVisible()));
  await input.press('Backspace');
  await type('/stop');
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.ok((await commands.isVisible()) && (await button('Stop generation').isVisible()));
  await input.press('Enter');
  await chat.getByText('Generation stopped', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Keep this draft\n');
  assert.equal((await requests()).length, 5);
  await type('/');
  assert.ok(await command('/stop').isDisabled());
  assert.match(await command('/stop').innerText(), /No generation is running/);
  await input.press('ArrowDown');
  await input.press('Enter');
  assert.equal(await input.inputValue(), 'Keep this draft\n/');
  await input.press('ArrowUp');
  assert.equal(await command('/new').getAttribute('aria-selected'), 'true');
  const folder = (id) => page.locator(`[data-project-id="${id}"] .project-folder`);
  await page.evaluate(() => (window.delayClose = true));
  await folder(backgroundId).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await waitForAsync(page, () => Boolean(window.finishClose));
  await input.press('End');
  await type('new');
  assert.ok(await command('/new').isDisabled());
  assert.match(await command('/new').innerText(), /Wait for the project to finish closing/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), 'Keep this draft\n/new');
  assert.ok(await commands.isVisible());
  assert.equal((await requests()).length, 5);
  await page.evaluate(() => {
    window.delayClose = false;
    window.finishClose();
  });
  await folder(backgroundId).waitFor({ state: 'detached' });
  assert.ok(await command('/new').isEnabled());
  await input.press('Enter');
  await chat.getByRole('heading', { name: 'New session' }).waitFor();
  assert.equal(await input.inputValue(), '');
  await page.keyboard.type('Ready');
  assert.equal(await input.inputValue(), 'Ready');
  const sessions = page.locator('.project-session');
  assert.equal(await sessions.count(), 2);
  const original = page.locator('[data-session-id="first"]');
  const returnToOriginal = async () => {
    await original.click();
    // The navigation rail restores its button focus on the next frame.
    await waitForAsync(page, async () => {
      await new Promise(requestAnimationFrame);
      return document.activeElement.matches('[data-session-id="first"][aria-current=true]');
    });
  };
  await returnToOriginal();
  assert.equal(await input.inputValue(), 'Keep this draft\n');
  await type('@');
  await list.waitFor();
  await page.locator('.project-session:not([data-session-id="first"])').click();
  await waitForAsync(page, async () => {
    await new Promise(requestAnimationFrame);
    return document.activeElement.matches(
      '.project-session[aria-current=true]:not([data-session-id="first"])',
    );
  });
  assert.ok(await list.isHidden());
  await returnToOriginal();
  assert.equal(await input.inputValue(), 'Keep this draft\n@');
  assert.ok(await list.isHidden());
  await input.fill('');
  await type('/new');
  await command('/new').click();
  await chat.getByRole('heading', { name: 'New session' }).waitFor();
  assert.equal(
    await sessions.count(),
    2,
    'Reuse the vacant session just like New session from the project menu.',
  );
  assert.ok(await focused(input));
  assert.equal(await input.inputValue(), 'Ready');
  await input.fill('Check the gate voltage');
  await input.press('Enter');
  await waitForRequests(6);
  await button('Stop generation').click();
  await chat.getByText('Generation stopped', { exact: true }).waitFor();
  await folder(projectId).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New session', exact: true }).click();
  await chat.getByRole('heading', { name: 'New session' }).waitFor();
  assert.equal(await sessions.count(), 3);
  assert.equal((await requests()).length, 6);
  await input.focus();
  // Verify that adding to an already saved draft preserves each repeated occurrence.
  for (const count of [4, 8]) {
    for (let i = count - 4; i < count; i++) {
      await type('@Q1');
      await input.press('Enter');
      assert.equal(await input.inputValue(), '@Q1 '.repeat(i + 1));
    }
    await waitForAsync(
      page,
      (n) => {
        const doc = window.recovery?.documents[0];
        const session = doc?.sessions.find((item) => item.id === doc.activeSessionId);
        return (
          session?.draft === '@Q1 '.repeat(n) &&
          session.references?.length === n &&
          session.references.every((ref, i) => ref.label === 'Q1' && ref.start === 4 * i)
        );
      },
      count,
    );
  }
  await type('@Q1');
  assert.match(await list.innerText(), /up to 8 objects/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), '@Q1 '.repeat(8) + '@Q1');
  await input.press('Escape');
  await input.fill('Email eng@example.org, ratio 1/2');
  assert.ok((await list.isHidden()) && (await commands.isHidden()));
  await input.fill('  Review the gate.');
  await input.evaluate((element) => element.setSelectionRange(9, 9));
  await type('@Q1');
  await input.press('Enter');
  assert.equal(await input.inputValue(), '  Review @Q1 the gate.');
  await type('and ');
  await input.press('Enter');
  await waitForRequests(7);
  const last = (await requests()).at(-1);
  assert.equal(last.prompt, 'Review @Q1 and the gate.');
  assert.deepEqual(last.context.workspace.references, expected);
  await page.evaluate(() => window.complete());
  await button('Edit').click();
  assert.equal(await input.inputValue(), last.prompt);
  await removePart();
  await button('Send message').click();
  await stale.waitFor();
  assert.equal((await requests()).length, 7);
  assert.equal(await input.inputValue(), last.prompt);
  await page.evaluate(() => window.core.undo());
  await link.click();
  await canvas.locator('[data-testid="part-Q1"].is-selected').waitFor();

  // Editing a selected net must not silently send the original or the newly typed net.
  const extendNet = async () => {
    await input.fill('Trace ');
    await type('@SW');
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'Trace @SW ');
    await input.press('Backspace');
    await type('-OUT');
    assert.equal(await input.inputValue(), 'Trace @SW-OUT');
    assert.ok(await list.isVisible());
    assert.match(await selected.innerText(), /^SW-OUT/);
  };
  await extendNet();
  await input.press('Escape');
  await input.press('Enter');
  await waitForRequests(8);
  const plain = (await requests()).at(-1);
  assert.equal(plain.prompt, 'Trace @SW-OUT');
  assert.equal(plain.context.workspace.references, undefined);
  const sent = chat.locator('.agent-user-content').last();
  assert.equal(await sent.textContent(), plain.prompt);
  assert.equal(await sent.getByRole('button').count(), 0);
  await page.evaluate(() => window.complete());
  await button('Send message').waitFor();
  await extendNet();
  await input.press('Enter');
  await input.press('Backspace');
  await type('.');
  assert.ok(await list.isHidden());
  await input.press('Enter');
  await waitForRequests(9);
  const reselected = (await requests()).at(-1);
  assert.equal(reselected.prompt, 'Trace @SW-OUT.');
  const net = reselected.context.workspace.references;
  assert.equal(net.length, 1);
  assert.equal(net[0].id, output.selection[0]);
  assert.equal(net[0].label, 'SW-OUT');
  validateAgentWorkspaceContext(reselected.context.workspace, stage.id, reselected.context.basis);
  await button('Locate net SW-OUT · Power stage').click();
  await canvas.locator('[data-testid="label-SW-OUT"].is-selected').waitFor();
  assert.equal(await button('Locate net SW · Power stage').count(), 0);

  // A new label precedes the original GND junction in the connectivity index.
  await input.fill('Check ');
  await type('@GND');
  await input.press('Enter');
  await button('Queue message').click();
  await page.evaluate((schematicId) => {
    window.core.execute('schematic.label', {
      schematicId,
      text: 'GND',
      position: { x: 40.64, y: 96.52 },
    });
    window.complete();
  }, stage.id);
  await waitForRequests(10);
  const ground = (await requests()).at(-1).context;
  validateAgentWorkspaceContext(ground.workspace, ground.id, ground.basis);
  const junction = stage.junctions.find(({ y }) => y === 96.52);
  assert.equal(ground.workspace.references[0].id, junction.id);
  assert.equal(ground.workspace.references[0].wireCount, 7);
  await button('Locate net GND · Power stage').click();
  await canvas.locator('[data-testid="label-GND"].is-selected').waitFor();
  await page.evaluate(() => window.complete());
  await button('Send message').waitFor();
  await input.press('ArrowUp');
  await page.evaluate(
    ({ schematicId, id }) => {
      window.core.execute('schematic.delete', { schematicId, ids: [id] });
    },
    { schematicId: stage.id, id: junction.id },
  );
  await input.press('Enter');
  await chat
    .getByRole('alert')
    .filter({ hasText: /@GND.*no longer available/ })
    .waitFor();
  assert.equal(await input.inputValue(), 'Check @GND');
  assert.equal((await requests()).length, 10);

  const submitted = async (count, { stop = false } = {}) => {
    await waitForRequests(count);
    const { prompt, context } = (await requests()).at(-1);
    const checked = validateAgentWorkspaceContext(context.workspace, context.id, context.basis);
    const { references } = agentPromptContext(context, true, checked).workspace;
    assert.deepEqual(references, context.workspace.references);
    if (stop) await button('Stop generation').click();
    else await page.evaluate(() => window.complete());
    await button('Send message').waitFor();
    return { prompt, references, ids: references?.map((ref) => ref.id) };
  };

  // Return to the original junction and label order.
  await page.evaluate(() => {
    window.core.undo();
    window.core.undo();
  });
  // Updating the project between ArrowDown and Enter cannot change the chosen symbol.
  await input.fill('');
  await type('@Q');
  await input.press('ArrowDown');
  assert.match(await selected.innerText(), /^Q2\b/);
  await removePart();
  await list.getByRole('option', { name: /^Q1 Component/ }).waitFor({ state: 'detached' });
  assert.equal(await selected.count(), 1);
  assert.match(await selected.innerText(), /^Q2\b/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), '@Q2 ');
  await input.press('Enter');
  assert.deepEqual((await submitted(11)).ids, [q2.id]);
  await page.evaluate(() => window.core.undo());
  await type('@Q');
  await input.press('ArrowDown');
  assert.match(await selected.innerText(), /^Q2\b/);
  await removePart(q2.id);
  await list.getByRole('option', { name: /^Q2 Component/ }).waitFor({ state: 'detached' });
  assert.equal(await selected.count(), 0);
  assert.match(await list.innerText(), /choose again/i);
  await input.press('Enter');
  assert.equal(await input.inputValue(), '@Q');
  assert.ok(await list.isVisible());
  assert.equal((await requests()).length, 11);
  await input.press('ArrowUp');
  assert.match(await selected.innerText(), /^Q3\b/);
  await input.press('Enter');
  await input.press('Enter');
  assert.deepEqual((await submitted(12)).ids, [q3.id]);

  // Copy from a plain field and paste through Chromium's native selection and input events.
  const paste = async (text, start, end) => {
    await page.evaluate((value) => {
      const source = document.createElement('textarea');
      source.id = 'copy-source';
      source.value = value;
      document.body.append(source);
      source.select();
    }, text);
    await page.keyboard.press('ControlOrMeta+c');
    await page.locator('#copy-source').evaluate((source) => source.remove());
    await input.focus();
    if (start === undefined) await input.selectText();
    else await input.evaluate((el, range) => el.setSelectionRange(...range), [start, end]);
    await input.press('ControlOrMeta+v');
  };
  await type('@Feed');
  assert.match(await selected.innerText(), /fb1\.kicad_sch/);
  await input.press('Enter');
  await type('check fb1');
  assert.equal(await input.inputValue(), '@Feedback check fb1');
  await paste('@Feedback check fb2');
  assert.equal(await input.inputValue(), '@Feedback check fb2');
  await input.press('Enter');
  const pasted = await submitted(13);
  assert.equal(pasted.prompt, '@Feedback check fb2');
  assert.equal(pasted.references, undefined);
  assert.equal(await sent.getByRole('button').count(), 0);
  await input.press('ArrowUp');
  await input.evaluate((el) => el.setSelectionRange(0, '@Feedback'.length));
  await type('@Feed');
  await input.press('ArrowDown');
  assert.match(await selected.innerText(), /fb2\.kicad_sch/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), pasted.prompt);
  await input.press('Enter');
  assert.deepEqual((await submitted(14)).ids, [child.schematicId]);
  for (const token of ['@Q3', '@Feed', '@SW']) {
    await type(token);
    await input.press('Enter');
  }
  const repeated = '@Q3 @Feedback @SW ';
  assert.equal(await input.inputValue(), repeated);
  await paste('@Feedback', 4, 13);
  assert.equal(await input.inputValue(), repeated);
  await button('Send message').click();
  assert.deepEqual((await submitted(15)).ids, [q3.id, stage.labels[0].id]);

  // A new first member must not replace the highlighted net's original member.
  await type('@GND');
  assert.match(await selected.innerText(), /^GND\b/);
  await page.evaluate((schematicId) => {
    window.core.execute('schematic.label', {
      schematicId,
      text: 'GND',
      position: { x: 40.64, y: 96.52 },
    });
  }, stage.id);
  await canvas.getByTestId('label-GND').waitFor();
  assert.match(await selected.innerText(), /^GND\b/);
  await input.press('Enter');
  await input.press('Enter');
  assert.deepEqual((await submitted(16)).ids, [junction.id]);

  const startGateVoltageRequest = async () => {
    await openWorkspace();
    await canvas.getByTestId('part-Q1').waitFor();
    await input.fill('Check the gate voltage');
    await input.press('Enter');
    await waitForRequests(1);
  };
  const chooseQ1WithoutSpace = async () => {
    await input.fill('Check ');
    await type('@Q1');
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'Check @Q1 ');
    await input.press('Backspace');
  };
  const checkPunctuation = async (keys, text, shot, queued = false) => {
    await chooseQ1WithoutSpace();
    await type(keys);
    assert.equal(await input.inputValue(), text);
    await removePart();
    await input.press('Enter');
    await waitForAsync(
      page,
      () =>
        window.requests.length > 1 ||
        !!document.querySelector('.agent-message-queue, .chat-panel [role=alert]'),
    );
    assert.equal((await requests()).length, 1, text);
    assert.equal(await queue.count(), 0, text);
    assert.ok(await stale.isVisible());
    assert.equal(await input.inputValue(), text);
    await shots(shot);
    await page.evaluate(() => window.core.undo());
    await input.press('Enter');
    if (queued) {
      assert.equal(await queue.getByRole('listitem').count(), 1);
      assert.equal(await button('Preview queued message').innerText(), text);
      assert.equal((await requests()).length, 1);
      await page.evaluate(() => window.complete());
    }
    const originalRequest = await submitted(2, { stop: !queued });
    assert.equal(originalRequest.prompt, text);
    assert.deepEqual(originalRequest.references, expected);
    assert.equal(await link.textContent(), '@Q1');
    await link.click();
    await canvas.locator(`.part.is-selected[data-selection-id="${part.id}"]`).waitFor();
  };

  await startGateVoltageRequest();
  await submitted(1);
  const dashText = 'Check @Q1—please explain';
  await checkPunctuation('—please explain', dashText, 'dash-stale');

  responses.appearance = { ...defaultAppearance, smartPunctuation: true };
  responses['agent-settings'] = { followUpMode: 'queue' };
  await startGateVoltageRequest();
  await checkPunctuation('--please explain', dashText, 'smart-dash-queue', true);
  responses['agent-settings'] = { followUpMode: 'steer' };

  const interruptions = [
    () => paste('Check @Q1-'),
    async () => {
      await type('x');
      await input.press('Backspace');
    },
    async () => {
      await input.press('ArrowLeft');
      await input.press('ArrowRight');
    },
    async () => {
      await input.blur();
      await input.focus();
    },
    async () => {
      await folder(projectId).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'New session', exact: true }).click();
      await chat.getByRole('heading', { name: 'New session' }).waitFor();
      await returnToOriginal();
      await input.focus();
    },
    async () => {
      await input.dispatchEvent('compositionstart');
      await input.dispatchEvent('compositionend');
    },
    async () => {
      await input.dispatchEvent('keydown', { key: 'Process', keyCode: 229 });
      await input.dispatchEvent('keyup', { key: 'Process', keyCode: 229 });
    },
  ];
  for (const interrupt of interruptions) {
    await chooseQ1WithoutSpace();
    await type('-');
    assert.equal(await input.inputValue(), 'Check @Q1-');
    await interrupt();
    await type('-please explain');
    assert.equal(await input.inputValue(), dashText);
    const count = (await requests()).length;
    await input.press('Enter');
    const plain = await submitted(count + 1);
    assert.equal(plain.prompt, dashText);
    assert.equal(plain.references, undefined);
    assert.equal(await sent.getByRole('button').count(), 0);
  }
  await chooseQ1WithoutSpace();
  await type('-');
  await button('Send message').click();
  const single = await submitted(3 + interruptions.length);
  assert.equal(single.prompt, 'Check @Q1-');
  assert.equal(single.references, undefined);

  // Smart punctuation replaces three periods next to a chosen reference.
  await startGateVoltageRequest();
  const unbound = await submitted(1, { stop: true });
  assert.equal(unbound.references, undefined);
  const punctuated = 'Check @Q1… please';
  await checkPunctuation('... please', punctuated, 'ellipsis-stale');

  // Retry checks the original selection against the current project and leaves the draft alone.
  await type('@Q2');
  await input.press('Enter');
  assert.equal(await input.inputValue(), '@Q2 ');
  const retry = button('Retry');
  assert.equal(await retry.count(), 2);
  await retry.last().click();
  const retried = await submitted(3);
  assert.equal(retried.prompt, punctuated);
  assert.deepEqual(retried.references, expected);
  assert.equal(await input.inputValue(), '@Q2 ');
  await shots('retry-draft');
  await removePart();
  await retry.last().click();
  await stale.waitFor();
  assert.equal((await requests()).length, 3);
  assert.equal(await input.inputValue(), '@Q2 ');
  await retry.first().click();
  assert.deepEqual(await submitted(4), unbound);
  assert.equal(await input.inputValue(), '@Q2 ');
  await input.press('Enter');
  assert.deepEqual((await submitted(5)).ids, [q2.id]);
  responses.appearance = defaultAppearance;

  // Two units share a reference and library. Two sheet occurrences share a global net name.
  const board = emptyCircuit();
  board.title = 'Board';
  const a = { ...createPart(board, 'R', 25.4, 25.4), ref: 'U1' };
  const b = { ...a, id: crypto.randomUUID(), unit: 2, x: 50.8 };
  const library = board.libraries[a.libId];
  const extra = structuredClone(children(library, 'symbol').find((s) => /_1_1$/.test(val(s))));
  extra[1] = quote(val(extra).replace(/_1_1$/, '_2_1'));
  library.push(extra);
  board.parts.push(a, b);
  const shared = new ProjectCore(createProject(board));
  const feedback = shared.execute('schematic.sheet.create', {
    schematicId: board.id,
    name: 'Feedback',
    fileName: 'feedback.kicad_sch',
    pins: [],
    position: { x: 101.6, y: 50.8 },
  });
  const sheets = [board.id, feedback.schematicId];
  const grounds = sheets.map(
    (schematicId) =>
      shared.execute('schematic.label', {
        schematicId,
        text: 'GND',
        scope: 'global',
        position: { x: 25.4, y: 50.8 },
      }).selection[0],
  );
  state.documents = [
    { ...state.documents[0], source: serializeProject(shared.getSnapshot().project) },
  ];
  await openWorkspace();
  const annotations = canvas.getByTestId('annotation-ref-U1');
  await annotations.first().waitFor();
  assert.deepEqual(await annotations.allTextContents(), ['U1A', 'U1B']);
  await type('@U1');
  assert.deepEqual(await list.locator('[role=option] span').allTextContents(), ['U1A', 'U1B']);
  await shots('component-units');
  await type('B');
  assert.equal(await list.getByRole('option').count(), 1);
  assert.match(await selected.innerText(), /^U1B\b/);
  await input.press('Enter');
  assert.equal(await input.inputValue(), '@U1B ');
  await input.press('Enter');
  const unit = await submitted(1);
  assert.deepEqual(unit.ids, [b.id]);
  assert.equal(unit.references[0].label, 'U1B');
  const unitLink = button('Locate component U1B · Board');
  assert.equal(await unitLink.textContent(), '@U1B');
  await unitLink.click();
  await canvas.locator(`.part.is-selected[data-selection-id="${b.id}"]`).waitFor();
  assert.equal(await canvas.locator(`.part.is-selected[data-selection-id="${a.id}"]`).count(), 0);
  for (const name of ['Board', 'Feedback']) {
    await type('@GND');
    const option = list.getByRole('option', { name: 'GND Net · ' + name, exact: true });
    assert.ok(await option.isVisible());
    if (name === 'Feedback') await shots('net-sheets');
    await option.click();
  }
  await input.press('Enter');
  const namesakes = await submitted(2);
  assert.deepEqual(
    namesakes.references.map((r) => r.sheetId),
    sheets,
  );
  assert.deepEqual(namesakes.ids, grounds);
  for (const [i, name] of [
    [1, 'Feedback'],
    [0, 'Board'],
  ]) {
    const link = button('Locate net GND · ' + name);
    assert.equal(await link.getAttribute('title'), name);
    await link.click();
    await canvas.locator(`[data-selection-id="${grounds[i]}"].is-selected`).waitFor();
  }

  // The project is accepted, but its two sheets exceed the shared connectivity limit.
  state.documents = [{ ...state.documents[0], source: resistorBanks() }];
  await openWorkspace();
  await input.fill('Check ');
  await type('@R1');
  assert.match(
    await list.innerText(),
    /Net references unavailable.*2,000 symbols and 10,000 wires/,
  );
  assert.match(await selected.innerText(), /^R1\b/);
  await input.press('Enter');
  await type('on @Bank 1');
  assert.match(await selected.innerText(), /^Bank 1\b/);
  await input.press('Enter');
  await input.press('Enter');
  await waitForRequests(1);
  const large = (await requests())[0].context;
  validateAgentWorkspaceContext(large.workspace, large.id, large.basis);
  assert.deepEqual(
    large.workspace.references.map(({ kind, label }) => [kind, label]),
    [
      ['component', 'R1'],
      ['sheet', 'Bank 1'],
    ],
  );
  await page.evaluate(() => window.complete());
  await button('Send message').waitFor();
  assert.deepEqual(errors, []);
  console.log('Agent design references and conversation commands passed.');
} finally {
  await browser.close();
}
