// Opens the files listed under an answer, in the real workspace with the project folder host.
// The Agent, the folder dialog and the system file browser are scripted.
// No Electron, installed provider or external service is launched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { atomicWrite } from '../server/atomic-write.mjs';
import { startServer } from '../server/index.mjs';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../electron/file-grants.cjs');
const { registerProjectDirectory } = require('../electron/project-directory.cjs');
const { registerProjectFolder } = require('../electron/project-folder.cjs');
const load = (file) => tsImport(file, import.meta.url);
const { switchingStageFixture } = await load('../tests/fixtures/switching-stage.ts');
const { paragraph, pdfDocument, wordDocument, workbook } = await load(
  '../tests/fixtures/office-files.ts',
);
const { createProject, serializeProject } = await load('../lib/project.ts');
const { defaultAgentPreferences } = await load('../lib/workspace-state.ts');

const output = 'test-results/agent-open-source';
await mkdir(output, { recursive: true });
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpe-source-ui-')));
const at = (name) => path.join(root, ...name.split('/'));
async function write(files) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(at(name)), { recursive: true });
    await writeFile(at(name), content);
  }
}
const cell = (text) => `<c t="inlineStr"><is><t>${text}</t></is></c>`;
const row = (number, ...texts) => `<row r="${number}">${texts.map(cell).join('')}</row>`;
const guidelines = [
  '# Layout guidelines',
  '',
  ...Array.from({ length: 296 }, (_, index) => `Rule ${index + 3} holds for every revision.`),
  'Gate resistors stay between 10 Ω and 22 Ω. Below 10 Ω the switch node rings above the 80 V rating of Q1.',
  'Keep the gate loop under 15 mm.',
  ...Array.from({ length: 100 }, (_, index) => `Checked in review ${index + 1}.`),
];
const guide = 'docs/layout-guidelines.md';
const deepName = `released/${'power-stage-requirements-and-test-evidence/'.repeat(3)}thermal-limits-for-the-switching-devices-of-the-modem-tracker-power-stage.md`;
await write({
  [`work/modem-tracker/${guide}`]: guidelines.join('\n') + '\n',
  'work/modem-tracker/docs/gate-drive-review.pdf': pdfDocument([
    'Scope',
    'Measured with 15 ohm gate resistors',
    'Open points',
  ]),
  'work/modem-tracker/docs/test-plan.docx': wordDocument(
    paragraph('Bring-up') + paragraph('Repeat the gate resistor test'),
  ),
  'work/modem-tracker/purchasing/bom-rev-c.xlsx': workbook([
    { name: 'BOM', rows: row(1, 'Ref', 'Part') },
    { name: 'Limits', rows: row(1, 'Part', 'Limit') + row(40, 'Gate resistor', '0.25 W') },
  ]),
  [`work/modem-tracker/${deepName}`]: 'Limit the case of Q1 to 100 °C.\n',
  'work/modem-tracker/hardware/buck/buck.kicad_pro': '{}',
  // The project's own file of the same name must never stand in for the cited one.
  [`work/modem-tracker/hardware/buck/${guide}`]: 'Copy beside the board.\n',
  [`work/other-tracker/${guide}`]: 'Guidelines of another product.\n',
});

const project = createProject(switchingStageFixture());
project.name = 'Buck stage';
const source = serializeProject(project);
const session = 'folder-session';
const documentId = '00000000-0000-4000-8000-000000000001';

const handlers = new Map();
const trusted = {};
const grants = new FileGrants();
const boardFile = grants.create(at('work/modem-tracker/hardware/buck/buck.kicad_pro'));
const picked = [];
const shown = [];
const recovery = [];
let restored = false;
let folderChanged = () => {};
const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
const authorize = (event) => assert.equal(event, trusted);
registerProjectDirectory({ ipcMain, authorize, grants });
registerProjectFolder({
  ipcMain,
  dialog: {
    showOpenDialog: async () => {
      const folder = picked.shift();
      return { canceled: !folder, filePaths: folder ? [folder] : [] };
    },
  },
  shell: {
    openPath: async (folder) => {
      throw new Error(`Opened ${folder}`);
    },
    showItemInFolder: (file) => void shown.push(file),
  },
  authorize,
  getWindow: () => null,
  grants,
  dataDir: root,
  atomicWrite,
  changed: () => folderChanged(),
  home: at('home'),
});

// Each prompt names the scripted turn that answers it.
const turns = new Map();
const failures = [];
const { promise: halted, reject: halt } = Promise.withResolvers();
halted.catch(() => {});
/** Wait for a gate, but not past a failure anywhere else. */
const reached = ({ promise }) => Promise.race([promise, halted]);
const service = await startServer({
  dataDir: at('service'),
  modelLister: async () => ({
    models: [{ id: 'fixture-model', label: 'Fixture model', efforts: ['low'] }],
    defaultModel: 'fixture-model',
  }),
  agentRunner: async (_provider, request, _cwd, emit, _signal, options) => {
    const query = (name, input) =>
      options.capabilities.call('openpe_query', { name, ...(input && { input }) });
    try {
      const reply = await turns.get(request.prompt)({
        query,
        read: (name, place) => query('project.folder.read', { name, ...place }),
      });
      emit({ type: 'text', text: reply });
      return { outcome: 'completed' };
    } catch (error) {
      failures.push(error);
      halt(error);
      throw error;
    }
  },
});
handlers.set('openpe:connection', () => ({ base: service.base, token: service.token }));
handlers.set('openpe:new', () => {
  // The recovered project has a location. Every later one has never been saved.
  if (restored) return grants.create();
  return boardFile;
});
handlers.set('openpe:recovery', (_event, content) => void recovery.push(content));

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `import React from 'react'; import { createRoot } from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);`,
  },
  bundle: true,
  write: false,
  outdir: output,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  logLevel: 'error',
});

let browser;
try {
  const saved = await fetch(service.base + '/api/state', {
    method: 'POST',
    headers: { 'X-OpenPE-Token': service.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: 2,
      documents: [
        {
          id: documentId,
          source,
          sourceDraft: null,
          dirty: false,
          filename: 'buck.kicad_pro',
          sessions: [{ id: session, messages: [], draft: '' }],
          activeSessionId: session,
        },
      ],
      activeDocumentId: documentId,
      provider: 'codex',
      effort: 'low',
      approvalMode: 'review',
      models: defaultAgentPreferences.models,
    }),
  });
  assert.ok(saved.ok, await saved.text());
  browser = await chromium.launch({
    channel:
      process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Holds the next opened file back, once the host has read it.
  let slow;
  await page.exposeFunction('hostCall', async (channel, ...args) => {
    const inspect = (answer) => {
      if (answer?.includes(root)) failures.push(new Error(`${channel} gave the window a path.`));
    };
    try {
      const result = await handlers.get(`openpe:${channel}`)(trusted, ...args);
      inspect(JSON.stringify(result));
      if (slow && channel === 'open-project-folder-file') {
        const { read, release } = slow;
        slow = undefined;
        read.resolve();
        await reached(release);
      }
      return result;
    } catch (error) {
      inspect(error.message);
      throw error;
    }
  });
  await page.addInitScript(() => {
    const invoke = (channel) =>
      async function (...args) {
        try {
          return await window.hostCall(channel, ...args);
        } catch (error) {
          throw new Error(
            `Error invoking remote method 'openpe:${channel}': Error: ${error.message}`,
          );
        }
      };
    const listeners = new Set();
    window.folderChanged = () => listeners.forEach((listener) => listener());
    window.openpe = {
      titleBarOverlay: true,
      titleBarInset: true,
      connection: invoke('connection'),
      newFile: invoke('new'),
      writeWorkspaceRecovery: invoke('recovery'),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: invoke('project-directory'),
      projectFilePreview: invoke('project-file-preview'),
      projectFileWrite: invoke('project-file-write'),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      projectFolder: invoke('project-folder'),
      chooseProjectFolder: invoke('choose-project-folder'),
      showProjectFolder: invoke('show-project-folder'),
      clearProjectFolder: invoke('clear-project-folder'),
      queryProjectFolder: invoke('query-project-folder'),
      withheldProjectFiles: invoke('withheld-project-files'),
      openProjectFolderFile: invoke('open-project-folder-file'),
      showProjectFolderFile: invoke('show-project-folder-file'),
      cancelProjectFolderQuery: invoke('cancel-project-folder-query'),
      onProjectFolderChanged: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  await page.route(service.base + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.route(service.base + '/api/agents', (route) =>
    route.fulfill({ json: [{ id: 'codex', available: true, supportsEffort: true }] }),
  );
  await page.route(/\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/, async (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({
      body: await readFile('public' + pathname),
      contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
    });
  });
  await page.goto(service.base + '/');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  folderChanged = () => void page.evaluate(() => window.folderChanged());

  const chat = page.locator('.chat-panel:visible');
  const composer = chat.getByRole('textbox', { name: 'Message your agent', exact: true });
  const scope = chat.getByRole('group', { name: 'Project folder', exact: true });
  const replies = chat.locator('.message.assistant');
  const rail = page.getByRole('group', { name: 'Open projects', exact: true });
  const menu = page.getByRole('menu', { name: 'Project file actions', exact: true });
  const item = (name) => menu.getByRole('menuitem', { name });
  const folder = (name) => rail.getByRole('button', { name: new RegExp(`^${name}, Project`) });
  const openMenu = (name) => folder(name).click({ button: 'right' });
  const focused = (target) => target.evaluate((element) => element === document.activeElement);
  const capture = async (name, target) => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await target.screenshot({ path: `${output}/${name}-${theme}.png`, animations: 'disabled' });
    }
    await page.evaluate(() => delete document.documentElement.dataset.theme);
  };
  const refocus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const until = async (condition) => {
    for (const end = Date.now() + 15000; !(await condition()); await page.waitForTimeout(20))
      assert.ok(Date.now() < end, `Timed out: ${condition}`);
  };
  const composing = (target, type) =>
    target.evaluate(
      (element, phase) =>
        element.dispatchEvent(
          new KeyboardEvent(phase, { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }),
        ),
      type,
    );
  async function send(prompt, turn) {
    turns.set(prompt, turn);
    await composer.fill(prompt);
    await chat.getByRole('button', { name: 'Send message', exact: true }).click();
  }
  async function ended(reply) {
    await chat.getByText(reply, { exact: true }).waitFor();
    await chat.getByRole('button', { name: 'Stop generation', exact: true }).waitFor({
      state: 'detached',
    });
    assert.deepEqual(failures, []);
  }
  await composer.waitFor();
  restored = true;

  const file = page.getByRole('region', { name: 'Project folder file', exact: true });
  const projectSource = page.getByRole('region', { name: 'Project source', exact: true });
  const code = file.locator('.cm-content');
  const place = (label) =>
    replies.last().getByRole('button', { name: `Open ${label}`, exact: true });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const forward = page.getByRole('button', { name: 'Forward', exact: true });
  const reveal = file.getByRole('button', { name: 'Show in file browser', exact: true });
  const view = () => page.locator('.editor').getAttribute('data-editor-view');
  const title = () => file.locator('.source-editor-title').getAttribute('title');
  const choose = async (folder) => {
    picked.push(at(folder));
    await openMenu('Buck stage');
    await item('Choose project folder…').click();
  };
  /** The text of a line that is on screen, inside the scrolled area. */
  const inView = (text) =>
    file.locator('.cm-line', { hasText: text }).evaluateAll((lines) =>
      lines.some((line) => {
        const area = line.closest('.cm-scroller').getBoundingClientRect();
        const box = line.getBoundingClientRect();
        return box.top >= area.top && box.top < area.bottom;
      }),
    );
  const marked = () => file.locator('.source-cited-line').allTextContents();

  await choose('work/modem-tracker');
  await scope.waitFor();
  await send('Can R1 go up to 15 Ω?', async ({ read }) => {
    const result = await read(guide, { start: 299, end: 300 });
    assert.match(result.text, /^299\tGate resistors/);
    for (const field of ['folderId', 'version'])
      assert.equal(field in result, false, `The Agent has no use for ${field}.`);
    await read(guide, { start: 3, end: 3 });
    await read('docs/gate-drive-review.pdf', { start: 2, end: 2 });
    await read('docs/test-plan.docx', { start: 2, end: 2 });
    await read('purchasing/bom-rev-c.xlsx', { sheet: 'Limits', start: 40, end: 40 });
    await read(deepName);
    return 'Yes, up to 22 Ω.';
  });
  await ended('Yes, up to 22 Ω.');
  await capture('evidence', chat);

  // Composition cannot open a file. Enter can, and the file opens at the lines that were read.
  const gate = place(`${guide}, Lines 299–300`);
  await gate.focus();
  assert.equal(await composing(gate, 'keydown'), false);
  await composer.dispatchEvent('compositionstart');
  await gate.click();
  await composer.dispatchEvent('compositionend');
  assert.equal(await view(), 'canvas');
  await gate.press('Enter');
  await until(() => inView('Gate resistors stay between'));
  assert.equal(await view(), 'source');
  assert.equal(await title(), guide);
  assert.equal(await focused(gate), true, 'The next place is one Tab away.');
  assert.equal((await marked()).length, 2);
  assert.match(await file.locator('.status-bar').innerText(), /Lines 299–300[\s\S]*Read-only file/);
  assert.equal(await projectSource.isVisible(), false);
  await capture('text', page);
  // A second place in the same file.
  await place(`${guide}, Line 3`).click();
  await until(() => inView('Rule 3 holds'));
  assert.deepEqual(await marked(), ['Rule 3 holds for every revision.']);

  // Nothing can be typed, saved or undone.
  assert.equal(await file.getByRole('button', { name: /Save|Apply/ }).count(), 0);
  await code.focus();
  await page.keyboard.type('changed');
  await page.keyboard.press('Backspace');
  assert.deepEqual(await marked(), ['Rule 3 holds for every revision.']);
  assert.equal(await page.locator('.unsaved-dot, [data-unsaved="true"]').count(), 0);

  // Back and Forward walk through the places and end where the user was.
  await back.click();
  await until(() => inView('Gate resistors stay between'));
  await forward.click();
  await until(() => inView('Rule 3 holds'));
  await back.click();
  await back.click();
  await until(async () => (await view()) === 'canvas');
  assert.equal(await file.count(), 0);

  // Word and Excel files show their text, and a line there is a row of the sheet.
  await place('docs/test-plan.docx, Line 2').click();
  await until(async () => (await marked())[0] === 'Repeat the gate resistor test');
  await file.getByText('Extracted text', { exact: true }).waitFor();
  await place('purchasing/bom-rev-c.xlsx, Limits, row 40').click();
  await until(async () => (await marked())[0] === 'A: Gate resistor | B: 0.25 W');
  assert.equal(await file.locator('.cm-activeLineGutter').first().innerText(), '40');
  await capture('sheet', page);

  // A PDF opens in the PDF viewer at its page.
  await place('docs/gate-drive-review.pdf, Page 2').click();
  const pdf = file.locator('iframe');
  await pdf.waitFor();
  assert.match(await pdf.getAttribute('src'), /^blob:.*#page=2$/);
  assert.equal(await code.count(), 0);

  // The system file browser shows the file that the host found.
  await reveal.press('Enter');
  await until(() => shown.length === 1);
  assert.deepEqual(shown, [at('work/modem-tracker/docs/gate-drive-review.pdf')]);

  // A draft in Source survives a look at a cited file.
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await projectSource.waitFor();
  assert.equal(await file.count(), 0);
  const files = projectSource.getByRole('navigation', { name: 'Project files', exact: true });
  await files.getByRole('button', { name: 'docs', exact: true }).click();
  await files.getByRole('button', { name: guide, exact: true }).click();
  const draft = projectSource.locator('.cm-content');
  await draft.getByText('Copy beside the board.').click();
  await page.keyboard.press('Home');
  await page.keyboard.type('Draft Ω. ');
  await gate.click();
  await until(() => inView('Gate resistors stay between'));
  assert.equal(await file.getByText('Draft Ω.').count(), 0);
  await back.click();
  await draft.getByText('Draft Ω. Copy beside the board.').waitFor();
  assert.equal(await file.count(), 0);
  assert.equal(
    await readFile(at(`work/modem-tracker/hardware/buck/${guide}`), 'utf8'),
    'Copy beside the board.\n',
  );
  await draft.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await draft.getByText(/^Copy beside the board\.$/).waitFor();

  // A pending edit of a design file waits in Source as well, even one that is not valid.
  await files.getByRole('button', { name: 'buck.kicad_pro', exact: true }).click();
  await draft.click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('broken ');
  await gate.click();
  await until(() => inView('Gate resistors stay between'));
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await projectSource.getByRole('alert').first().waitFor();
  assert.equal(await view(), 'source', 'Leaving Source still validates the draft.');
  assert.equal(await file.count(), 0);
  assert.match(await draft.innerText(), /^broken /);
  await draft.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await until(async () => !(await draft.innerText()).startsWith('b'));

  // A file that changed says so, shows what it holds now and marks no lines.
  await gate.click();
  await until(() => inView('Gate resistors stay between'));
  // It keeps its length, so the cited lines still exist. An earlier look that ends late is dropped.
  const late = { read: Promise.withResolvers(), release: Promise.withResolvers() };
  slow = late;
  await refocus();
  await reached(late.read);
  await write({
    [`work/modem-tracker/${guide}`]: guidelines
      .with(298, 'Gate resistors stay at 10 Ω.')
      .join('\n'),
  });
  await refocus();
  await file.getByText('Gate resistors stay at 10 Ω.', { exact: true }).waitFor();
  await file
    .getByText('This file changed after the Agent read it. The lines it read may have moved.', {
      exact: true,
    })
    .waitFor();
  late.release.resolve();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  assert.equal(await file.getByText('Gate resistors stay between').count(), 0);
  assert.equal(await inView('Gate resistors stay at 10 Ω.'), true);
  assert.deepEqual(await marked(), []);
  await capture('changed', page);

  // What the host refuses leaves the screen, and nothing takes its place.
  const refuses = async (reason) => {
    await file.getByRole('alert').getByText(reason, { exact: true }).waitFor();
    assert.equal(await code.count(), 0);
    await reveal.click();
    await page.locator('.workbench-operation-notice').getByText(reason, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
    assert.equal(shown.length, 1);
  };
  execFileSync('git', ['init', '-q'], { cwd: at('work/modem-tracker') });
  await write({ 'work/modem-tracker/.gitignore': '/docs/layout-guidelines.md\n' });
  await refocus();
  await refuses(`"${guide}" is excluded by Git ignore rules.`);
  await rm(at('work/modem-tracker/.gitignore'));
  await rename(at(`work/modem-tracker/${guide}`), at('work/modem-tracker/docs/away.md'));
  await gate.click();
  await refuses(`"${guide}" was not found in the project folder.`);
  await capture('missing', page);
  await rename(at('work/modem-tracker/docs/away.md'), at(`work/modem-tracker/${guide}`));
  await gate.click();
  await file.getByText('Gate resistors stay at 10 Ω.', { exact: true }).waitFor();
  await choose('work/other-tracker');
  await refuses(
    'The Agent read this file in another project folder. Choose that folder again to open it.',
  );
  assert.equal(await page.getByText('Guidelines of another product.').count(), 0);
  await openMenu('Buck stage');
  await item('Stop using project folder').click();
  await refuses('This project has no project folder. Choose the folder again to open this file.');
  await choose('work/modem-tracker');
  await file.getByText('Gate resistors stay at 10 Ω.', { exact: true }).waitFor();

  // Long names and a narrow window keep the file name and the action in reach.
  await page.setViewportSize({ width: 820, height: 640 });
  const long = place(`${deepName}, Line 1`);
  await long.scrollIntoViewIfNeeded();
  await long.click();
  await file.getByText('Limit the case of Q1 to 100 °C.', { exact: true }).waitFor();
  assert.equal(await title(), deepName);
  assert.deepEqual(
    await file.evaluate((element) => {
      const area = element.getBoundingClientRect();
      const [name, folderName] = element.querySelectorAll('.source-editor-title > span');
      const button = element.querySelector('.source-editor-actions button').getBoundingClientRect();
      return {
        inside: button.width > 0 && button.right <= area.right,
        overflow: element.scrollWidth > element.clientWidth,
        nameFirst: name.clientWidth > folderName.clientWidth,
      };
    }),
    { inside: true, overflow: false, nameFirst: true },
  );
  await capture('long-name-narrow', page);

  // Files under an answer stay out of recovery, and no answer from the host named a path.
  await until(() => recovery.length > 0);
  for (const text of ['Gate resistors stay', 'modem-tracker', 'layout-guidelines'])
    assert.equal(JSON.stringify(recovery).includes(text), false, text);
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log(
    'Agent open source passed: lines, rows and pages, Back and Forward, drafts, a changed, ignored, missing or foreign file, the system file browser, long names, a narrow window, keyboard and composition.',
  );
} finally {
  halt(new Error('The check has ended.'));
  await browser?.close();
  await service.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
