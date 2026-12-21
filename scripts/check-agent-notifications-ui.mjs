// Real workspace, chat and settings. All streams, persistence and native calls are controlled.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';
import { createWorkspaceRecoveryStore } from '../server/workspace-storage.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';

const { createProject, parseProject, serializeProject } = await tsImport(
  '../lib/project.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport('../lib/workspace-state.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const documents = ['first', 'second'].map((id) => ({
  id: crypto.randomUUID(),
  source: serializeProject(createProject()),
  sourceDraft: null,
  filename: id + '.kicad_pro',
  dirty: false,
  activeSessionId: id,
  sessions: [{ id, messages: [], draft: '' }],
}));
documents[1].sessions.push({ id: 'other', messages: [], draft: '' });
const state = {
  version: 2,
  documents,
  activeDocumentId: documents[0].id,
  ...defaultAgentPreferences,
};
const shots = process.env.OPENPE_SCREENSHOT_DIR || 'test-results/agent-notifications';
const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/agent-notifications-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors = [];
  const shown = [];
  const handlers = new Map();
  const store = createWorkspaceRecoveryStore('unused', { write: async () => {} });
  let host;
  await page.exposeFunction('saveRecovery', (content) =>
    store.writeEncoded(content, host?.capture),
  );
  await page.exposeFunction('notifyTurn', (...args) =>
    handlers.get('openpe:notify-agent-turn')({}, ...args),
  );
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.requests = [];
    window.appearanceWrites = [];
    window.toolResults = [];
    window.notices = [];
    window.notificationStatus = 'unknown';
    window.statusChecks = 0;
    Object.defineProperty(Notification, 'permission', {
      get: () => window.permission ?? 'default',
    });
    Notification.requestPermission = () => {
      throw Error('Unexpected permission prompt');
    };
    window.openpe = {
      titleBarOverlay: false,
      connection: async () => ({ base: location.origin, token: 'fixture' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      onCloseRequested: (listener) => {
        window.requestQuit = listener;
        return () => {
          window.requestQuit = null;
        };
      },
      resolveClose: async (approved) => {
        window.quitApproved = approved;
      },
      releaseFile: async () => {},
      setDirty: async () => {},
      setRawKiCadMode: async () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      writeWorkspaceRecovery: async (content) => {
        if (window.hold)
          await new Promise((resolve) => {
            window.release = resolve;
          });
        await window.saveRecovery(content);
        window.recovery = JSON.parse(content);
      },
      agentNotificationStatus: async () => {
        window.statusChecks++;
        await window.pendingStatus;
        return window.notificationStatus;
      },
      setPresentedAgentSession: async (id) => {
        window.presented = id;
      },
      notifyAgentTurn: async (...args) => {
        await window.notifyTurn(...args);
        window.notices.push(args);
      },
      onAgentNotification: (listener) => {
        window.activate = listener;
        return () => {
          window.activate = null;
        };
      },
    };
    const nativeFetch = fetch;
    window.fetch = async (url, options = {}) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/api/appearance' && options.method === 'POST')
        window.appearanceWrites.push(JSON.parse(options.body));
      if (path === '/api/agent-settings') {
        if (options.method === 'POST') localStorage.setItem('settings', options.body);
        return Response.json(
          JSON.parse(localStorage.getItem('settings')) ?? { followUpMode: 'steer' },
        );
      }
      if (path === '/api/chat') {
        const { sessionId } = JSON.parse(options.body);
        return new Response(
          new ReadableStream({
            start(controller) {
              window.requests.push((event) => {
                const encoded = JSON.stringify({ sessionId, ...event });
                controller.enqueue(new TextEncoder().encode('data: ' + encoded + '\n\n'));
                if (event.type === 'done') controller.close();
              });
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      if (path === '/api/chat/tool-result') {
        window.toolResults.push(JSON.parse(options.body));
        return Response.json({ ok: true });
      }
      return nativeFetch(url, options);
    };
  });
  let theme = 'light';
  await page.route('http://localhost/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/state') return route.fulfill({ json: state });
    if (path === '/api/appearance') return route.fulfill({ json: { ...defaultAppearance, theme } });
    if (path === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (path === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (path === '/api/agents')
      return route.fulfill({ json: [{ id: 'codex', available: true, supportsEffort: true }] });
    if (path === '/api/models')
      return route.fulfill({
        json: {
          models: [{ id: 'fixture', label: 'Fixture', efforts: ['low', 'medium'] }],
          defaultModel: 'fixture',
        },
      });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(path))
      return route.fulfill({
        body: await readFile('public' + path),
        contentType: path.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
      });
    if (path.startsWith('/api/')) throw Error('Unexpected request: ' + path);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const toggle = dialog.getByRole('switch', { name: 'Agent notifications' });
  const input = page.getByRole('textbox', { name: 'Message your agent' });
  const settings = async () => {
    await button('Settings').click();
    await dialog.getByRole('tab', { name: 'Workspace' }).click();
    assert.equal(await toggle.count(), 1, 'Workspace must expose the Agent notifications switch.');
    await waitForAsync(
      page,
      () => !document.querySelector('[aria-label="Agent notifications"]').disabled,
    );
  };
  const mount = async () => {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await input.waitFor();
  };
  const presented = (id) => waitForAsync(page, (id) => window.presented === id, id);
  const session = async (id) => {
    await page.locator(`button[data-session-id="${id}"]:visible`).click();
    // The rail restores focus on the next frame after switching projects.
    await waitForAsync(
      page,
      (id) => window.presented === id && document.activeElement?.dataset.sessionId === id,
      id,
    );
  };
  const sendDraft = async () => {
    const index = await page.evaluate(() => window.requests.length);
    await button('Send message').click();
    await waitForAsync(page, (index) => window.requests.length > index, index);
  };
  const send = async (text) => {
    await input.fill(text);
    await sendDraft();
  };
  const emit = (event) => page.evaluate((event) => window.requests.at(-1)(event), event);
  const clickAlert = (id) =>
    page.evaluate(async (id) => {
      window.activate(id);
      // Let a project switch render and run its dialog cleanup before checking focus.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, id);
  const finish = async (outcome = 'completed', text = 'Private reply') => {
    await emit({ type: 'text', text });
    await emit({ type: 'done', outcome });
  };
  const expectNotices = async (expected) => {
    await waitForAsync(page, (count) => window.notices.length >= count, expected.length);
    assert.deepEqual(await page.evaluate(() => window.notices), expected);
    assert.equal(shown.length, expected.length, 'Each eligible turn shows one native alert.');
  };
  await mount();
  await settings();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await page.evaluate(() => window.statusChecks), 0);
  // Exercise the real host lookup and deduplication after checking that the switch exists.
  const { registerAgentNotifications } = await import('../electron/agent-notifications.cjs');
  const { sessionTitle } = await import('../server/workspace-format.mjs');
  host = registerAgentNotifications({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    authorize: () => {},
    win: { isFocused: () => true, isVisible: () => true, isMinimized: () => false },
    enabled: () => true,
    sessionTitle,
    Notification: class extends EventEmitter {
      static isSupported() {
        return true;
      }
      constructor(options) {
        super();
        this.options = options;
      }
      show() {
        shown.push(this.options);
      }
      close() {
        this.emit('close');
      }
    },
  });
  await toggle.focus();
  await toggle.dispatchEvent('compositionstart');
  await toggle.press('Space');
  await toggle.click();
  await toggle.dispatchEvent('compositionend');
  for (const fields of [{ isComposing: true }, { keyCode: 229 }])
    assert.equal(
      await toggle.evaluate(
        (el, fields) =>
          el.dispatchEvent(
            new KeyboardEvent('keydown', {
              bubbles: true,
              cancelable: true,
              key: 'Enter',
              ...fields,
            }),
          ),
        fields,
      ),
      false,
    );
  assert.equal(await toggle.isChecked(), false);
  await toggle.press('Space');
  await waitForAsync(page, () => JSON.parse(localStorage.getItem('settings'))?.turnNotifications);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('settings'))), {
    followUpMode: 'steer',
    turnNotifications: true,
  });
  await mkdir(shots, { recursive: true });
  for (theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await mount();
      await settings();
    }
    assert.equal(await toggle.isChecked(), true);
    await dialog.getByText(/confirm notification access/).waitFor();
    await toggle.focus();
    await dialog.screenshot({ path: `${shots}/agent-notifications-enabled-${theme}.png` });
  }
  await page.keyboard.press('Escape');
  await send('Check gain');
  await finish();
  await button('Send message').waitFor();
  await session('second');
  await send('Check voltage');
  await session('first');
  await input.fill('Keep this draft Ω');
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await finish('completed', '```openpe_session\n{"title":"Output voltage"}\n```\nPrivate reply');
  const notices = [['second', 'completed']];
  await expectNotices(notices);
  assert.deepEqual(shown[0], { title: 'Output voltage', body: 'Turn completed.' });
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  assert.equal(await input.inputValue(), 'Keep this draft Ω');
  assert.equal(
    await page.evaluate(() => window.recovery.documents[1].sessions[0].name),
    'Output voltage',
  );
  await page.evaluate(() => window.activate('second'));
  await page.getByRole('heading', { name: 'Output voltage' }).waitFor();
  await send('Ask me');
  await session('first');
  await emit({
    type: 'question-request',
    runId: 'run',
    requestId: 'ask',
    token: 'token',
    questions: [
      { id: 'q', header: 'Load', question: 'Load current?', options: [], multiSelect: false },
    ],
  });
  notices.push(['second', 'question']);
  await expectNotices(notices);
  await finish();
  await session('second');
  await send('Review an edit');
  await button('Toggle sidebar').click();
  await emit({
    type: 'capability-request',
    tool: 'openpe_execute',
    runId: 'run',
    requestId: 'edit',
    token: 'token',
    arguments: { name: 'part.properties', input: { ref: 'R1', value: '10k' } },
  });
  notices.push(['second', 'review']);
  await expectNotices(notices);
  await finish();
  await page.evaluate(() => window.activate('second'));
  await input.waitFor();
  // Keep the original review live while the first project owns a separate rename dialog.
  await send('Review while renaming another project');
  // Leave a linked draft behind when /new reuses the idle conversation.
  const { id: sheetId, title: label } = parseProject(documents[1].source).schematic;
  const sheet = { kind: 'sheet', id: sheetId, sheetId, label, start: 'Check '.length };
  await input.fill('Check ');
  await input.pressSequentially('@');
  const picker = page.getByRole('listbox', { name: 'Design references' });
  assert.equal(await picker.getByRole('option').count(), 1, 'Choose the project sheet.');
  await input.press('Enter');
  const draft = `Check @${label} \n`;
  await input.press('Shift+Enter');
  await input.pressSequentially('/new');
  await input.press('Enter');
  await presented('other');
  assert.equal(await input.inputValue(), '');
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await button('Toggle sidebar').click();
  await session('first');
  await emit({
    type: 'capability-request',
    tool: 'openpe_execute',
    runId: 'review',
    requestId: 'change',
    token: 'change-token',
    arguments: { name: 'part.properties', input: { ref: 'R1', value: '20k' } },
  });
  notices.push(['second', 'review']);
  await expectNotices(notices);
  assert.deepEqual(shown.at(-1), { title: 'Output voltage', body: 'Waiting for your approval.' });
  const saved = await page.evaluate(() => window.recovery.documents[1].sessions[0]);
  assert.equal(saved.draft, draft);
  assert.deepEqual(saved.references, [sheet]);
  const toolResult = (requestId) =>
    waitForAsync(
      page,
      (id) =>
        window.toolResults.find(
          (r) => r.sessionId === 'second' && r.runId === 'review' && r.requestId === id,
        ),
      requestId,
    );
  assert.equal((await toolResult('change')).result.status, 'review-required');
  const rename = page.getByRole('dialog', { name: 'Rename project' });
  const name = rename.getByRole('textbox', { name: 'Name' });
  const editProjectName = async (draft) => {
    await page
      .locator('.project-folder button[aria-current="page"]:visible')
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await name.fill(draft);
  };
  await editProjectName('A-name-draft');
  await clickAlert('second');
  await emit({
    type: 'capability-request',
    tool: 'openpe_query',
    runId: 'review',
    requestId: 'inspect',
    token: 'inspect-token',
    arguments: { name: 'workbench.state' },
  });
  const observation = await toolResult('inspect');
  assert.equal(observation.error, undefined);
  assert.equal(observation.result.ui.filename, 'second.kicad_pro');
  assert.deepEqual(
    {
      session: await page.evaluate(() => window.presented),
      active: observation.result.ui.active,
      hasDraft: JSON.stringify(observation.result).includes('A-name-draft'),
    },
    { session: 'first', active: false, hasDraft: false },
    'The reviewing project must stay inactive and cannot read the rename draft.',
  );
  assert.ok(await name.evaluate((el) => document.activeElement === el));
  await page.keyboard.type('-more');
  assert.equal(await name.inputValue(), 'A-name-draft-more');
  await rename.getByRole('button', { name: 'Cancel' }).click();
  await presented('second');
  await page.getByRole('heading', { name: 'Output voltage' }).waitFor();
  assert.equal(await input.inputValue(), draft);
  await finish();
  await expectNotices(notices);
  await sendDraft();
  await session('first');
  await finish('failed');
  notices.push(['second', 'failed']);
  await expectNotices(notices);
  await clickAlert('second');
  await presented('second');
  await button(`Locate sheet ${label}`).waitFor();
  const beforeRetry = await page.evaluate(() => window.requests.length);
  await button('Retry').click();
  await waitForAsync(page, (count) => window.requests.length > count, beforeRetry);
  await session('first');
  await finish();
  notices.push(['second', 'completed']);
  await expectNotices(notices);
  const messages = await page.evaluate(() => window.recovery.documents[1].sessions[0].messages);
  const attempts = messages.filter((m) => m.role === 'user' && m.text === draft.trim());
  assert.equal(attempts.length, 2);
  for (const attempt of attempts) assert.deepEqual(attempt.references, [sheet]);
  await send('Return before delivery');
  await session('second');
  await page.evaluate(() => {
    window.hold = true;
  });
  await finish();
  await waitForAsync(page, () => !!window.release);
  await session('first');
  await page.evaluate(() => {
    window.hold = false;
    window.release();
  });
  await button('Send message').waitFor();
  await session('second');
  await expectNotices(notices);
  await send('Analyze the first stage');
  await input.fill('Analyze the next stage');
  await button('Queue message').click();
  await input.fill('Check the final stage');
  await button('Queue message').click();
  const queued = await page.evaluate(() => window.requests.length);
  await session('first');
  await finish();
  await waitForAsync(page, (count) => window.requests.length > count, queued);
  notices.push(['second', 'completed']);
  await expectNotices(notices);
  // Let the next queued request start before the proposal alert can reach the host.
  await page.evaluate(() => {
    window.release = undefined;
    window.hold = true;
  });
  await finish('completed', '```openpe\n[{"type":"removePart","ref":"R1"}]\n```');
  await waitForAsync(
    page,
    (count) => window.requests.length > count && !!window.release,
    queued + 1,
  );
  await page.evaluate(() => {
    window.hold = false;
    window.release();
  });
  notices.push(['second', 'completed-review']);
  await expectNotices(notices);
  await finish();
  notices.push(['second', 'completed']);
  await expectNotices(notices);
  await session('other');
  await send('Check the other conversation');
  await session('second');
  await finish();
  notices.push(['other', 'completed']);
  await expectNotices(notices);
  // Finish both turns while Settings is still checking system support.
  await send('Propose a change');
  await input.fill('Check the proposal');
  await button('Queue message').click();
  const beforeFollowUp = await page.evaluate(() => window.requests.length);
  await session('first');
  const checks = await page.evaluate(() => {
    window.pendingStatus = new Promise((resolve) => {
      window.releaseStatus = resolve;
    });
    return window.statusChecks;
  });
  await settings();
  await waitForAsync(page, (count) => window.statusChecks > count, checks);
  await finish('completed', '```openpe\n[{"type":"removePart","ref":"R1"}]\n```');
  await waitForAsync(page, (count) => window.requests.length > count, beforeFollowUp);
  await finish('completed', 'Follow-up finished');
  await waitForAsync(
    page,
    () => window.recovery.documents[1].sessions[0].messages.at(-1)?.text === 'Follow-up finished',
  );
  await page.evaluate(() => window.releaseStatus());
  notices.push(['second', 'completed-review'], ['second', 'completed']);
  await expectNotices(notices);
  assert.deepEqual(shown.slice(-2), [
    { title: 'Output voltage', body: 'Waiting for your approval.' },
    { title: 'Output voltage', body: 'Turn completed.' },
  ]);
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  const accent = dialog.getByRole('textbox', { name: 'Accent color', exact: true });
  await accent.fill('#123456');
  // Only the most recent valid click should take effect after Done.
  await clickAlert('other');
  await clickAlert('second');
  await clickAlert('missing');
  assert.deepEqual(
    await page.evaluate(() => ({
      session: window.presented,
      accent: document.activeElement?.value,
      writes: window.appearanceWrites.length,
    })),
    { session: 'first', accent: '#123456', writes: 0 },
    'An alert must leave Settings open with the unsaved accent focused in the first project.',
  );
  await page.keyboard.press('Backspace');
  await page.keyboard.type('7');
  assert.equal(await accent.inputValue(), '#123457');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await waitForAsync(page, () => window.appearanceWrites.length > 0);
  assert.deepEqual(
    await page.evaluate(() => window.appearanceWrites.map((value) => value.profiles.shared.accent)),
    ['#123457'],
  );
  assert.equal(await page.evaluate(() => window.presented), 'first');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await presented('second');
  await page.getByRole('heading', { name: 'Output voltage' }).waitFor();

  const clickWhileInSettings = async (prompt) => {
    await send(prompt);
    await session('first');
    await finish();
    notices.push(['second', 'completed']);
    await expectNotices(notices);
    await settings();
    await clickAlert('second');
    assert.equal(await page.evaluate(() => window.presented), 'first');
  };
  await clickWhileInSettings('Disable alerts before leaving Settings');
  await toggle.click();
  await waitForAsync(page, () => !JSON.parse(localStorage.getItem('settings')).turnNotifications);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await page
      .locator('button[data-session-id][aria-current="true"]:visible')
      .getAttribute('data-session-id'),
    'first',
  );
  await settings();
  await toggle.click();
  await page.keyboard.press('Escape');
  await presented('first');
  await session('second');
  await clickWhileInSettings('Enter Raw KiCad before leaving Settings');
  const harness = page.getByRole('switch', { name: 'OpenPE harness' });
  await harness.click();
  await page.getByRole('heading', { name: 'Raw KiCad' }).waitFor();
  await harness.click();
  await presented('first');
  // Quit replaces Settings with a save review. Cancelling quit cannot replay the click.
  await editProjectName('Unsaved project');
  await name.press('Enter');
  await rename.waitFor({ state: 'hidden' });
  await session('second');
  await clickWhileInSettings('Cancel quit while an alert is waiting');
  await page.evaluate(() => window.requestQuit());
  const saveChanges = page.getByRole('dialog', { name: 'Save changes' });
  await saveChanges.getByText('Unsaved project').waitFor();
  await page.keyboard.press('Escape');
  await waitForAsync(page, () => window.quitApproved === false);
  await saveChanges.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.presented), 'first');
  await session('second');
  await send('Blocked by the system');
  await session('first');
  await page.evaluate(() => {
    window.permission = 'denied';
  });
  await finish('completed', 'Finished without permission');
  await waitForAsync(
    page,
    () =>
      window.recovery.documents[1].sessions[0].messages.at(-1)?.text ===
      'Finished without permission',
  );
  await expectNotices(notices);
  await session('second');
  await page.evaluate(() => {
    window.permission = 'default';
    window.notificationStatus = 'denied';
  });
  await settings();
  await dialog.getByText(/blocked.*system settings/i).waitFor();
  await dialog.screenshot({ path: `${shots}/agent-notifications-blocked-dark.png` });
  await toggle.press('Enter');
  await waitForAsync(page, () => !JSON.parse(localStorage.getItem('settings')).turnNotifications);
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    window.notificationStatus = 'unknown';
  });
  await send('Disabled in this session');
  await page.locator('button[data-session-id="first"]:visible').click();
  await finish('completed', 'Completed while disabled');
  await waitForAsync(
    page,
    () =>
      window.recovery.documents[1].sessions[0].messages.at(-1)?.text === 'Completed while disabled',
  );
  await settings();
  await toggle.click();
  await dialog.getByText(/confirm notification access/).waitFor();
  await page.keyboard.press('Escape');
  await expectNotices(notices);
  assert.deepEqual(errors, []);
  console.log(
    'Agent notifications passed for settings, visibility, outcomes, questions, reviews, /new, design references, Retry, queued turns, activation, modal drafts, project isolation, cancellation and IME.',
  );
} finally {
  await browser.close();
}
