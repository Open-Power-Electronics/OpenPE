import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

export async function prepareFolderWorkspace(
  service,
  output,
  { documentId, source, session, models },
) {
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
      models,
    }),
  });
  assert.ok(saved.ok, await saved.text());
  return bundle;
}

// Keep the two scripted surfaces distinct. Only the source fixture opens
// cited documents, and only the folder fixture offers project Save.
export async function mountFolderWorkspace(page, base, bundle, mode) {
  assert.ok(mode === 'open-source' || mode === 'project-folder');
  await page.addInitScript((openSource) => {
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
      titleBarOverlay: openSource,
      ...(openSource ? { titleBarInset: true } : {}),
      connection: invoke('connection'),
      newFile: invoke('new'),
      ...(openSource ? {} : { save: invoke('save') }),
      writeWorkspaceRecovery: invoke('recovery'),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: invoke('project-directory'),
      projectFilePreview: invoke('project-file-preview'),
      ...(openSource ? { projectFileWrite: invoke('project-file-write') } : {}),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      projectFolder: invoke('project-folder'),
      chooseProjectFolder: invoke('choose-project-folder'),
      showProjectFolder: invoke('show-project-folder'),
      clearProjectFolder: invoke('clear-project-folder'),
      queryProjectFolder: invoke('query-project-folder'),
      withheldProjectFiles: invoke('withheld-project-files'),
      ...(openSource
        ? {
            openProjectFolderFile: invoke('open-project-folder-file'),
            showProjectFolderFile: invoke('show-project-folder-file'),
          }
        : {}),
      cancelProjectFolderQuery: invoke('cancel-project-folder-query'),
      onProjectFolderChanged: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }, mode === 'open-source');
  await page.route(base + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.route(base + '/api/agents', (route) =>
    route.fulfill({ json: [{ id: 'codex', available: true, supportsEffort: true }] }),
  );
  await page.route(/\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/, async (route) => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({
      body: await readFile('public' + pathname),
      contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
    });
  });
  await page.goto(base + '/');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
}

export function folderControls(page, output, turns, failures) {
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
  return {
    chat,
    composer,
    scope,
    replies,
    rail,
    menu,
    item,
    openMenu,
    focused,
    capture,
    refocus,
    until,
    composing,
    send,
    ended,
  };
}
