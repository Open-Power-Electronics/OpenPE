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
const { createProject, serializeProject } = await tsImport('../lib/project.ts', import.meta.url);
const { ProjectCore } = await tsImport('../core/project-core.ts', import.meta.url);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const stage = switchingStageFixture();
stage.title = 'Power stage';
const part = stage.parts.find(({ ref }) => ref === 'Q1');
const core = new ProjectCore(createProject(stage));
const child = core.execute('schematic.sheet.create', {
  schematicId: stage.id,
  name: 'Feedback',
  fileName: 'feedback.kicad_sch',
  pins: [],
  position: { x: 180, y: 40 },
});
const projectId = crypto.randomUUID();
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
  ],
  activeDocumentId: projectId,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: defaultAgentPreferences.models,
};
const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      import {ProjectCore} from './core/project-core';
      const query = ProjectCore.prototype.query;
      ProjectCore.prototype.query = function(...args) {
        if (args[0] === 'project.get') window.core = this;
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
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const chat = page.locator('.chat-panel:visible');
  const input = chat.getByRole('textbox', { name: 'Message your agent' });
  const button = (name) => chat.getByRole('button', { name, exact: true });
  const list = page.getByRole('listbox', { name: 'Design references' });
  const commands = page.getByRole('listbox', { name: 'Conversation commands' });
  const canvas = page.getByTestId('schematic-canvas');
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
  const link = button('Locate component Q1');
  await link.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await canvas.locator('.part.is-selected').count(), 0);
  await link.click();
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
  await list.getByRole('option', { name: /SW.*Net/ }).click();
  assert.equal(await input.inputValue(), 'Trace @SW ');
  await type('on @Fee');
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
  await button('Locate sheet Feedback').press('Enter');
  await page.locator('.sheet-path [aria-current=page]').filter({ hasText: 'Feedback' }).waitFor();
  await button('Locate net SW').click();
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
  const removePart = () =>
    page.evaluate(
      ({ schematicId, id }) => {
        window.core.execute('schematic.delete', { schematicId, ids: [id] });
      },
      { schematicId: stage.id, id: part.id },
    );
  await removePart();
  await input.press('Enter');
  const stale = chat.getByRole('alert').filter({ hasText: /@Q1.*no longer available/ });
  await stale.waitFor();
  assert.equal((await requests()).length, 2);
  assert.equal(await input.inputValue(), retained);
  await page.evaluate(() => window.core.undo());
  await input.press('Enter');
  await waitForRequests(3);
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
  await input.press('Enter');
  await chat.getByRole('heading', { name: 'New session' }).waitFor();
  assert.equal(await input.inputValue(), '');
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
  await input.fill('Check the gate voltage');
  await input.press('Enter');
  await waitForRequests(6);
  await button('Stop generation').click();
  await chat.getByText('Generation stopped', { exact: true }).waitFor();
  await page.locator('.project-folder').click({ button: 'right' });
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
  assert.deepEqual(errors, []);
  console.log('Agent design references and conversation commands passed.');
} finally {
  await browser.close();
}
