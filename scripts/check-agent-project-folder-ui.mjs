// Real workspace, local service and project folder host, with a scripted Agent and folder dialog.
// No Electron, installed provider or external service is launched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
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

const output = 'test-results/agent-project-folder';
await mkdir(output, { recursive: true });
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpe-folder-ui-')));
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
  '## Gate drive',
  '',
  'Gate resistors stay between 10 Ω and 22 Ω. Below 10 Ω the switch node rings',
  'above the 80 V rating of Q1.',
  '',
  'Keep the gate loop under 15 mm. Place the resistor beside the gate pin.',
  '',
  '## Probe access',
  '',
  'Leave 8 mm free around the regulator for the test clip.',
  ...Array.from({ length: 30 }, (_, index) => `Checked in review ${index + 1}.`),
];
const longName =
  'Requirements and layout guidelines for the modem tracker power stage, revision C, shared with the test team';
const decisions = [1, 2, 3, 4, 5, 6].map((number) => `docs/decisions/000${number}.md`);
const deepName = `released/${'power-stage-requirements-and-test-evidence/'.repeat(3)}thermal-limits-for-the-switching-devices.md`;
await write({
  'work/modem-tracker/docs/layout-guidelines.md': guidelines.join('\n') + '\n',
  'work/modem-tracker/docs/gate-drive-review.pdf': pdfDocument([
    'Scope',
    'Measured with 15 ohm gate resistors',
    'Open points',
  ]),
  'work/modem-tracker/docs/test-plan.docx': wordDocument(
    paragraph('Repeat the gate resistor test'),
  ),
  'work/modem-tracker/purchasing/bom-rev-c.xlsx': workbook([
    { name: 'BOM', rows: row(1, 'Ref', 'Part') + row(2, 'R1', '15R 0805') + row(3, 'Q1', 'FET') },
    { name: 'Limits', rows: row(1, 'Part', 'Limit') + row(2, 'Gate resistor', '0.25 W') },
  ]),
  'work/modem-tracker/hardware/buck/buck.kicad_pro': '{}',
  'work/modem-tracker/hardware/buck/notes.md': 'The fan starts at 40 °C.\n',
  'work/modem-tracker/hardware/buck/quotes.md': 'Prices for the prototype.\n',
  'work/modem-tracker/.gitignore': 'quotes.md\n',
  ...Object.fromEntries(
    decisions.map((name, index) => [`work/modem-tracker/${name}`, `Decision ${index + 1}\n`]),
  ),
  [`work/${longName}/${deepName}`]: 'Limit the case of Q1 to 100 °C.\n',
});

/** Every file below the work folder with its content. */
async function contents() {
  const entries = await readdir(at('work'), { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  const read = async ({ parentPath, name }) => {
    const file = path.join(parentPath, name);
    return [path.relative(root, file), await readFile(file, 'base64')];
  };
  return Object.fromEntries((await Promise.all(files.map(read))).sort());
}
const original = await contents();

const project = createProject(switchingStageFixture());
project.name = 'Buck stage';
const schematicId = project.schematic.id;
const partId = project.schematic.parts.find((part) => part.ref === 'R1').id;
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
const saves = [];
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
      shown.push(folder);
      return '';
    },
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
const requests = [];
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
    requests.push(request);
    const call = (tool) => (name, input) =>
      options.capabilities.call(tool, { name, ...(input && { input }) });
    const query = call('openpe_query');
    try {
      const reply = await turns.get(request.prompt)({
        query,
        execute: call('openpe_execute'),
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
handlers.set('openpe:save', (_event, options) => {
  saves.push(options);
  return { name: 'buck.kicad_pro' };
});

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
  await page.exposeFunction('hostCall', async (channel, ...args) => {
    const inspect = (answer) => {
      if (answer?.includes(root)) failures.push(new Error(`${channel} gave the window a path.`));
    };
    try {
      const result = await handlers.get(`openpe:${channel}`)(trusted, ...args);
      inspect(JSON.stringify(result));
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
      titleBarOverlay: false,
      connection: invoke('connection'),
      newFile: invoke('new'),
      save: invoke('save'),
      writeWorkspaceRecovery: invoke('recovery'),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: invoke('project-directory'),
      projectFilePreview: invoke('project-file-preview'),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      projectFolder: invoke('project-folder'),
      chooseProjectFolder: invoke('choose-project-folder'),
      showProjectFolder: invoke('show-project-folder'),
      clearProjectFolder: invoke('clear-project-folder'),
      queryProjectFolder: invoke('query-project-folder'),
      withheldProjectFiles: invoke('withheld-project-files'),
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
  const clear = scope.getByRole('button', { name: 'Stop using project folder', exact: true });
  const replies = chat.locator('.message.assistant');
  const evidence = chat.locator('.agent-turn-reads');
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
  /** Each row is a file name followed by its places. */
  const listed = (reply) =>
    reply
      .locator('.agent-turn-reads li')
      .evaluateAll((rows) =>
        rows.map(({ children: [name, places] }) => [
          name.textContent,
          ...[...places.children].map((place) => place.textContent),
        ]),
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

  // Nothing about a folder appears before the user chooses one.
  await send('List the parts.', async ({ query }) => {
    assert.deepEqual(await query('capabilities.list', { prefix: 'project.folder' }), []);
    return 'R1, Q1, L1 and C1.';
  });
  await ended('R1, Q1, L1 and C1.');
  assert.equal(await scope.count(), 0);
  assert.equal(await evidence.count(), 0);
  assert.equal(requests[0].context.workspace.projectFolder, undefined);

  await openMenu('Buck stage');
  for (const name of ['Show project folder', 'Stop using project folder'])
    assert.equal(await item(name).count(), 0);
  picked.push(at('work/modem-tracker'));
  await item('Choose project folder…').press('Enter');
  await scope.waitFor();
  assert.equal(await scope.innerText(), 'Reads\nmodem-tracker');
  await openMenu('Buck stage');
  await capture('menu', menu);
  await item('Show project folder').press('Enter');
  await menu.waitFor({ state: 'detached' });
  await until(() => shown.length === 1);
  assert.deepEqual(shown, [at('work/modem-tracker')]);
  await capture('scope', chat.locator('.composer-area'));

  // The evidence stands above the change it supports, while the turn still runs.
  const adjusting = Promise.withResolvers();
  await send('Can R1 go up to 15 Ω?', async ({ query, read, execute }) => {
    const { matches, complete } = await query('project.folder.search', { query: 'gate resistor' });
    assert.equal(complete, true);
    assert.deepEqual(
      matches.map(({ name, line, page, sheet, row }) => [name, line ?? page ?? `${sheet} ${row}`]),
      [
        ['docs/gate-drive-review.pdf', 2],
        ['docs/layout-guidelines.md', 5],
        ['docs/test-plan.docx', 1],
        ['purchasing/bom-rev-c.xlsx', 'Limits 2'],
      ],
    );
    const { text } = await read('docs/layout-guidelines.md', { start: 3, end: 8 });
    assert.match(text, /^5\tGate resistors stay between 10 Ω and 22 Ω\./m);
    await read('docs/layout-guidelines.md', { start: 9, end: 12 });
    await read('docs/layout-guidelines.md', { start: 40 });
    await read('docs/gate-drive-review.pdf', { start: 2, end: 2 });
    await read('purchasing/bom-rev-c.xlsx', { sheet: 'BOM', start: 1, end: 3 });
    await read('purchasing/bom-rev-c.xlsx', { sheet: 'Limits', start: 2, end: 2 });
    const change = await execute('part.properties', { schematicId, partId, value: '15 Ω' });
    assert.equal(change.status, 'review-required');
    await reached(adjusting);
    return 'Yes. The layout guidelines allow 10 Ω to 22 Ω, and the gate drive was measured with 15 Ω.';
  });
  const answer = replies.nth(1);
  const apply = answer.getByRole('button', { name: 'Apply part.properties', exact: true });
  await apply.waitFor();
  const relied = [
    ['docs/layout-guidelines.md', 'Lines 3–12, 40–42'],
    ['docs/gate-drive-review.pdf', 'Page 2'],
    ['purchasing/bom-rev-c.xlsx', 'BOM, rows 1–3', 'Limits, row 2'],
  ];
  assert.ok(await chat.getByRole('button', { name: 'Stop generation', exact: true }).isVisible());
  assert.deepEqual(await listed(answer), relied);
  const besideChange = () =>
    answer
      .locator('.agent-turn-reads')
      .evaluate((element) => element.nextElementSibling?.dataset.toolStatus === 'review');
  assert.equal(await besideChange(), true);
  adjusting.resolve();
  await ended(
    'Yes. The layout guidelines allow 10 Ω to 22 Ω, and the gate drive was measured with 15 Ω.',
  );
  assert.deepEqual(await listed(answer), relied);
  assert.equal(await besideChange(), true);
  await capture('evidence', chat);
  await apply.click();
  await answer.getByText('1 change applied this turn', { exact: true }).waitFor();
  assert.deepEqual(await listed(answer), relied, 'Applying the change keeps its evidence.');
  await capture('evidence-applied', chat);

  // Finding a file is not reading it.
  await send('Is there a rule for a snubber or a clip?', async ({ query }) => {
    const { matches } = await query('project.folder.search', { query: 'test clip' });
    assert.equal(matches.length, 1);
    return 'I found a note about a test clip.';
  });
  await ended('I found a note about a test clip.');
  assert.equal(await replies.last().locator('.agent-turn-reads').count(), 0);
  assert.equal(await evidence.count(), 1);
  assert.equal(requests.at(-1).context.workspace.projectFolder, 'modem-tracker');

  // Two conversations read at the same time and keep their own evidence.
  const testing = Promise.withResolvers();
  const read = Promise.withResolvers();
  await send('Check the test plan.', async (agent) => {
    await agent.read('docs/test-plan.docx');
    read.resolve();
    await reached(testing);
    return 'The test plan repeats the test.';
  });
  await reached(read);
  await chat.getByRole('button', { name: 'New session', exact: true }).click();
  await chat.getByText('Can R1 go up to 15 Ω?').waitFor({ state: 'detached' });
  // The answer can overtake the receipt for the last result.
  const receipt = Promise.withResolvers();
  const results = service.base + '/api/chat/tool-result';
  await page.route(results, async (route) => {
    const headers = { ...(await route.request().allHeaders()), origin: service.base };
    const response = await route.fetch({ headers });
    await reached(receipt);
    await route.fulfill({ response });
  });
  const stream = page.waitForResponse(service.base + '/api/chat');
  await send('Check the part list.', async (agent) => {
    await assert.rejects(agent.read('docs/absent.md'), /"docs\/absent.md" was not found/);
    await agent.read('purchasing/bom-rev-c.xlsx', { sheet: 'BOM', start: 2, end: 2 });
    return 'R1 is an 0805 part.';
  });
  await (await stream).finished();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
  receipt.resolve();
  await ended('R1 is an 0805 part.');
  await page.unroute(results);
  assert.equal(await evidence.count(), 1);
  assert.deepEqual(await listed(replies.last()), [['purchasing/bom-rev-c.xlsx', 'BOM, row 2']]);
  await rail.getByRole('button', { name: 'List the parts.', exact: true }).click();
  await chat.getByRole('button', { name: 'Stop generation', exact: true }).waitFor();
  assert.equal(await evidence.count(), 1, 'A turn without a change lists its files at the end.');
  testing.resolve();
  await ended('The test plan repeats the test.');
  assert.deepEqual(await listed(replies.last()), [['docs/test-plan.docx', 'Line 1']]);
  assert.deepEqual(await listed(answer), relied);

  // A folder that moved away stays named, and comes back with its files.
  await rename(at('work/modem-tracker/docs'), at('work/modem-tracker/moved'));
  await rename(at('work/modem-tracker'), at('work/away'));
  await refocus();
  await scope.getByText('Folder not found', { exact: true }).waitFor();
  assert.match(await scope.innerText(), /modem-tracker/);
  await capture('scope-missing', chat.locator('.composer-area'));
  await openMenu('Buck stage');
  await item('Show project folder').click();
  await page
    .getByRole('alert')
    .getByText(
      'The project folder was not found. It may have been moved, renamed or disconnected. Choose it again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(shown.length, 1);
  await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
  await send('Read the guidelines again.', async (agent) => {
    await assert.rejects(
      agent.read('docs/layout-guidelines.md'),
      /^Error: The project folder was not found\. It may have been moved, renamed or disconnected\.$/,
    );
    return 'I cannot reach the project folder.';
  });
  await ended('I cannot reach the project folder.');
  assert.equal(await replies.last().locator('.agent-turn-reads').count(), 0);
  await rename(at('work/away'), at('work/modem-tracker'));
  await rename(at('work/modem-tracker/moved'), at('work/modem-tracker/docs'));
  await refocus();
  await scope.getByText('Folder not found', { exact: true }).waitFor({ state: 'detached' });

  // Files that Git may ignore stay private while it cannot be asked.
  const { PATH } = process.env;
  execFileSync('git', ['init', '-q'], { cwd: at('work/modem-tracker') });
  process.env.PATH = at('nowhere');
  await refocus();
  await scope.getByText('Git not found', { exact: true }).waitFor();
  await capture('scope-no-git', chat.locator('.composer-area'));
  await send('Search the guidelines.', async ({ query, read }) => {
    const reason =
      /^Error: The project folder is in a Git repository, but Git was not found\..* Install Git and restart OpenPE, or choose another folder\.$/;
    await assert.rejects(query('project.folder.search', { query: 'gate resistor' }), reason);
    await assert.rejects(query('project.folder.list'), reason);
    await assert.rejects(read('docs/layout-guidelines.md'), reason);
    return 'I need Git to read the project folder.';
  });
  await ended('I need Git to read the project folder.');
  assert.equal(await replies.last().locator('.agent-turn-reads').count(), 0);
  process.env.PATH = PATH;
  // The next answer clears the state, without another choice of the folder.
  await send('Search the guidelines again.', async ({ read }) => {
    await read('docs/layout-guidelines.md', { start: 5, end: 5 });
    return 'The guidelines are back.';
  });
  await ended('The guidelines are back.');
  await scope.getByText('Git not found', { exact: true }).waitFor({ state: 'detached' });
  assert.deepEqual(await listed(replies.last()), [['docs/layout-guidelines.md', 'Line 5']]);
  // Git cannot read a damaged repository. Repairing it is enough.
  await rename(at('work/modem-tracker/.git/HEAD'), at('work/modem-tracker/.git/lost'));
  await refocus();
  await scope.getByText('Git cannot read it', { exact: true }).waitFor();
  await capture('scope-unreadable', chat.locator('.composer-area'));
  await rename(at('work/modem-tracker/.git/lost'), at('work/modem-tracker/.git/HEAD'));
  await refocus();
  await scope.getByText('Git cannot read it', { exact: true }).waitFor({ state: 'detached' });

  // The board folder can be the project folder. An ignored file in it then stays
  // private from the older file queries too, but not from the user.
  const boardFiles = async (query) =>
    (await query('project.files.list')).entries.map(({ name }) => name);
  await openMenu('Buck stage');
  picked.push(at('work/modem-tracker/hardware/buck'));
  await item('Choose project folder…').click();
  await scope.getByText('buck', { exact: true }).waitFor();
  await send('When does the fan start?', async ({ query, read }) => {
    assert.deepEqual(await boardFiles(query), ['buck.kicad_pro', 'notes.md']);
    assert.match((await query('project.files.read', { name: 'notes.md' })).source, /40 °C/);
    for (const id of ['project.files.read', 'project.folder.read'])
      await assert.rejects(
        query(id, { name: 'quotes.md' }),
        /^Error: "quotes\.md" is excluded by Git ignore rules\.$/,
      );
    await read('notes.md');
    return 'The fan starts at 40 °C.';
  });
  await ended('The fan starts at 40 °C.');
  assert.deepEqual(await listed(replies.last()), [['notes.md', 'Line 1']]);
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Project files', exact: true })
    .getByRole('button', { name: 'quotes.md', exact: true })
    .click();
  await page.getByText('Prices for the prototype.').waitFor();
  await openMenu('Buck stage');
  await item('Stop using project folder').click();
  await scope.waitFor({ state: 'detached' });
  await send('Which files are next to the board?', async ({ query }) => {
    assert.deepEqual(await boardFiles(query), ['buck.kicad_pro', 'notes.md', 'quotes.md']);
    assert.match((await query('project.files.read', { name: 'quotes.md' })).source, /Prices/);
    return 'There are notes and quotes.';
  });
  await ended('There are notes and quotes.');
  await rm(at('work/modem-tracker/.git'), { recursive: true });
  await openMenu('Buck stage');
  picked.push(at('work/modem-tracker'));
  await item('Choose project folder…').click();
  await scope.getByText('modem-tracker', { exact: true }).waitFor();

  // A longer list starts folded and opens from the keyboard.
  await send('Which decisions apply?', async (agent) => {
    for (const name of decisions) await agent.read(name);
    return 'All six decisions apply.';
  });
  await ended('All six decisions apply.');
  const long = replies.last().locator('.agent-turn-reads');
  const heading = long.locator('summary');
  assert.equal(await heading.innerText(), '6 files read from the project folder');
  const unfolded = () => long.evaluate((element) => element.open);
  assert.equal(await unfolded(), false);
  await heading.focus();
  assert.equal(await composing(heading, 'keydown'), false);
  await composer.dispatchEvent('compositionstart');
  await heading.click();
  await composer.dispatchEvent('compositionend');
  assert.equal(await unfolded(), false);
  await heading.press('Enter');
  assert.equal(await unfolded(), true);
  assert.deepEqual(
    await listed(replies.last()),
    decisions.map((name) => [name, 'Line 1']),
  );

  // A second choice replaces the first. Long names stay inside the conversation.
  await openMenu('Buck stage');
  picked.push(at(`work/${longName}`));
  await item('Choose project folder…').click();
  await scope.getByText(longName, { exact: true }).waitFor();
  assert.equal(await scope.count(), 1);
  await send('What limits the case temperature?', async (agent) => {
    await assert.rejects(agent.read('docs/layout-guidelines.md'), /was not found/);
    await agent.read(deepName);
    return 'The case of Q1 stays below 100 °C.';
  });
  await ended('The case of Q1 stays below 100 °C.');
  assert.deepEqual(await listed(replies.last()), [[deepName, 'Line 1']]);
  await page
    .getByRole('separator', { name: 'Resize conversation and schematic', exact: true })
    .press('Home');
  assert.deepEqual(
    await scope.evaluate((element) => {
      const [name, button] = ['strong', 'button'].map((tag) => element.querySelector(tag));
      const composer = element.closest('.composer').getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return {
        title: name.title,
        lines: name.getClientRects().length,
        cut: name.scrollWidth > name.clientWidth,
        inside: box.width > 0 && box.right <= composer.right && box.bottom <= composer.bottom,
      };
    }),
    { title: longName, lines: 1, cut: true, inside: true },
  );
  assert.equal(
    await replies
      .last()
      .evaluate((element) =>
        [element, ...element.querySelectorAll('.agent-turn-reads, .agent-turn-reads *')].some(
          (part) =>
            part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline',
        ),
      ),
    false,
    'A long file name wraps inside its reply.',
  );
  await capture('long-names', chat);

  // Composition and a held key cannot give the folder up. A new press can, during a turn too.
  const clearing = Promise.withResolvers();
  const reading = Promise.withResolvers();
  await send('Read the limit once more.', async (agent) => {
    await agent.read(deepName);
    reading.resolve();
    await reached(clearing);
    await assert.rejects(agent.read(deepName), /Unknown query/);
    return 'The limit is 100 °C.';
  });
  await reached(reading);
  await composer.fill('Keep this draft Ω.');
  await composer.dispatchEvent('compositionstart');
  await clear.click();
  assert.equal(await focused(composer), true);
  await composer.dispatchEvent('compositionend');
  await clear.focus();
  for (const type of ['keydown', 'keyup']) assert.equal(await composing(clear, type), false);
  await evidence.last().locator('summary').focus();
  await page.keyboard.down('Enter');
  await clear.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  assert.equal(await focused(clear), true, 'The folder is still chosen.');
  await clear.press('Enter');
  await scope.waitFor({ state: 'detached' });
  assert.equal(await focused(composer), true);
  assert.equal(await composer.inputValue(), 'Keep this draft Ω.');
  clearing.resolve();
  await ended('The limit is 100 °C.');
  assert.deepEqual(await listed(replies.last()), [[deepName, 'Line 1']]);
  await openMenu('Buck stage');
  await item('Choose project folder…').waitFor();
  assert.equal(await item('Stop using project folder').count(), 0);

  // Both conversations lose the row, and the hidden one leaves the focus alone.
  picked.push(at('work/modem-tracker'));
  await item('Choose project folder…').click();
  await clear.focus();
  await rail.getByRole('button', { name: 'Check the part list.', exact: true }).click();
  await scope.waitFor();
  await openMenu('Buck stage');
  await item('Stop using project folder').press('Enter');
  await scope.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => Boolean(document.activeElement.closest('[hidden]'))),
    false,
  );
  assert.deepEqual(await listed(replies.last()), [['purchasing/bom-rev-c.xlsx', 'BOM, row 2']]);

  // The choice and the evidence stay out of everything that is saved or sent.
  await openMenu('Buck stage');
  await item('Save').first().click();
  await until(() => saves.length === 1 && recovery.at(-1)?.includes('The limit is 100 °C.'));
  const kept = JSON.stringify([saves, recovery, requests.map(({ history }) => history)]);
  for (const text of ['modem-tracker', 'gate-drive-review', 'bom-rev-c', longName])
    assert.equal(kept.includes(text), false, text);
  assert.deepEqual(await contents(), original);

  // A project without a location cannot have a folder yet.
  await page.getByRole('button', { name: 'New project', exact: true }).first().click();
  const unsaved = rail.getByRole('button', { name: /, Project 2/ });
  await unsaved.click({ button: 'right' });
  const choose = item(/^Choose project folder…/);
  assert.equal(await choose.innerText(), 'Choose project folder…\nSave this project first.');
  assert.equal(await choose.isDisabled(), true);
  assert.equal(await item('Show project folder').count(), 0);
  await capture('menu-unsaved', menu);
  await page.keyboard.press('Escape');
  assert.equal(await scope.count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
  console.log(
    'Agent project folder passed: choice, search and reads, evidence beside its change, two conversations, a missing folder, a missing or failing Git, long names, keyboard and composition.',
  );
} finally {
  halt(new Error('The check has ended.'));
  await browser?.close();
  await service.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
