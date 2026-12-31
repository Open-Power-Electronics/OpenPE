import { exampleWorkspaceSource } from '../../test-support/project-source.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { defaultAgentPreferences } from '../../../server/generated/workspace-format.mjs';
import { parseProject, projectNativeFiles } from '../../../server/generated/project-format.mjs';
import { fileMenuAction } from '../../test-support/file-menu.mjs';
import {
  fillSource,
  readNativeFiles,
  readSource,
  selectSourceFile,
} from '../../source-editor-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Real development Strict Mode workspace/Core with in-memory native/service
// adapters. No desktop profile, provider, solver or project file is touched.
const source = exampleWorkspaceSource('emc-flyback-demo');
const project = parseProject(source);
const projectName = project.name ?? project.schematic.title;
const native = projectNativeFiles(project, 'project.kicad_pro');
// Source tree display order is presentation; compare exact filenames and bytes.
const byName = (bundle) => ({
  ...bundle,
  files: [...bundle.files].sort((a, b) => a.name.localeCompare(b.name)),
});
const id = '00000000-0000-4000-8000-000000000023';
const secondId = '00000000-0000-4000-8000-000000000024';
const bundle = await build({
  stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      window.admissionMetrics={imports:0,stages:0,reads:0,hits:0,releases:0,fallbacks:0};
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/project-admission-ui-bundle',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'admission-boundary-counts',
      setup(builder) {
        builder.onLoad(
          {
            filter:
              /[\\/](lib[\\/]project[\\/]admission\.ts|DesktopWorkspace\.tsx|Workbench\.tsx)$/,
          },
          async ({ path: file }) => {
            let code = await readFile(file, 'utf8');
            const replace = (marker, replacement) => {
              assert.ok(code.includes(marker), `Instrumentation stays attached: ${marker}`);
              code = code.replace(marker, replacement);
            };
            if (file.endsWith('admission.ts')) {
              replace(
                'stage(id: string, input: Project): string {',
                'stage(id: string, input: Project): string { window.admissionMetrics.stages++;',
              );
              replace(
                'const entry = pending.get(id);',
                'const entry = pending.get(id); window.admissionMetrics.reads++; if(entry?.source===source)window.admissionMetrics.hits++;',
              );
              replace(
                'pending.delete(id);',
                'if(pending.has(id))window.admissionMetrics.releases++; pending.delete(id);',
              );
            } else if (file.endsWith('DesktopWorkspace.tsx')) {
              replace(
                'serializeProject(input);',
                `{
                  if (window.failNativeEncoding) throw new Error('Native encoding failed.');
                  serializeProject(input);
                  window.nativeEncoded = true;
                }`,
              );
              replace(
                'const checked = importDocumentForAdmission(source);',
                'window.admissionMetrics.imports++; const checked = importDocumentForAdmission(source);',
              );
            } else {
              replace(
                'importDocumentForAdmission(initialState.source)',
                '(window.admissionMetrics.fallbacks++, importDocumentForAdmission(initialState.source))',
              );
            }
            return {
              contents: code,
              loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
              resolveDir: path.dirname(file),
            };
          },
        );
      },
    },
  ],
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
const errors = [];
const preferences = {
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: { ...defaultAgentPreferences.models },
};
async function mount(recover, chrome = 'overlay') {
  const page = await browser.newPage({
    viewport: { width: 1480, height: 920 },
    colorScheme: recover === 'example' ? 'dark' : 'light',
  });
  page.setDefaultTimeout(45000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ source, id, recover, chrome }) => {
      window.releasedFiles = [];
      window.openpe = {
        titleBarOverlay: chrome !== null,
        titleBarInset: chrome === 'inset',
        writeWorkspaceRecovery: async (content) => {
          window.lastRecovery = content && JSON.parse(content);
          await fetch('http://localhost/api/state', {
            method: content === null ? 'DELETE' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: content ?? undefined,
          });
        },
        connection: async () => ({ base: 'http://localhost', token: 'test' }),
        newFile: async () => {
          if (recover === 'saved')
            await new Promise((resolve) => {
              window.finishRecoveredOpen = resolve;
            });
          return crypto.randomUUID();
        },
        listExamples: async () => ({ entries: [], warnings: [] }),
        listRecent: async () => ({
          initialized: true,
          entries: [
            {
              id: 'emc-flyback-demo',
              title: 'EMC Flyback',
              description: '/fixture/examples/emc-flyback/emc-flyback.kicad_pro',
              pinned: true,
            },
          ],
          warnings: [],
        }),
        onRecentChanged: () => () => {},
        projectDirectory: async () => ({ entries: [], truncated: false }),
        releaseFile: async (fileId) => { window.releasedFiles.push(fileId); },
        acceptOpen: () => new Promise((resolve) => {
          window.nativeEncoded = false;
          window.finishAccept = (fileId = 'accepted-after-close') => {
            delete window.finishAccept;
            resolve(fileId);
          };
        }),
        setDirty: async () => {},
        onCloseRequested: () => () => {},
        open: (onProgress) =>
          new Promise((resolve) => {
            window.emitNativeOpenProgress = onProgress;
            window.cancelNativeOpen = (accept = false) => {
              delete window.emitNativeOpenProgress;
              delete window.cancelNativeOpen;
              resolve(accept ? { name: 'power-stage.kicad_pro', source, openId: 7 } : null);
            };
          }),
        openDefaultExample: async (key, onProgress, onSnapshot) => {
          if (key !== 'example:emc-flyback-demo') throw new Error('Unexpected example.');
          await new Promise((resolve, reject) => {
            window.reportExampleRead = onProgress;
            window.reportExampleSnapshot = () => onSnapshot(source);
            window.finishExampleOpen = (failure) => {
              delete window.reportExampleRead;
              delete window.reportExampleSnapshot;
              delete window.finishExampleOpen;
              if (failure) reject(new Error(failure));
              else resolve();
            };
          });
          return { id, source, fileId: 'native-admission-emc', filename: 'project.kicad_pro' };
        },
      };
    },
    { source, id, recover, chrome },
  );
  const state = {
    version: 2,
    documents: recover
      ? [
          {
            id,
            source,
            sourceDraft: null,
            dirty: false,
            filename: 'project.kicad_pro',
            ...((recover === 'example' || recover === 'multiple') && {
              exampleKey: 'example:emc-flyback-demo',
              localExample: true,
            }),
            sessions: [{ id: 'first', messages: [], draft: '' }],
            activeSessionId: 'first',
          },
        ]
      : [],
    activeDocumentId: recover ? id : null,
    ...preferences,
  };
  if (recover === 'multiple') {
    state.documents.push({
      id: secondId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'second.kicad_pro',
      sessions: [{ id: 'second', messages: [], draft: 'Keep this conversation' }],
      activeSessionId: 'second',
    });
  }
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') return route.fulfill({ json: state });
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: null });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  return page;
}
async function expectWorkspaceLoading(loading, stage, detail, chrome = 'overlay') {
  const lines = loading.locator('.loading-message > .loading-caption');
  const detailLine = lines.nth(1);
  await detailLine.waitFor();
  const page = loading.page();
  const { width, height } = page.viewportSize();
  const top = chrome ? 30 : 0;
  const caption = page.locator('.desktop-titlebar');
  if (chrome) {
    assert.equal(await caption.getAttribute('data-chrome'), chrome);
    assert.deepEqual(await caption.boundingBox(), { x: 0, y: 0, width, height: top });
    assert.deepEqual(await caption.locator('.caption-menus button').allInnerTexts(), [
      'File',
      'Edit',
      'View',
      'Help',
    ]);
    assert.equal(await caption.locator('.caption-navigation button:visible').count(), 2);
    assert.equal(await caption.locator('.caption-menus button:enabled').count(), 4);
    const row = await caption.locator('.desktop-titlebar-content').boundingBox();
    assert.ok(chrome === 'inset' ? row.x >= 78 : row.x + row.width < width);
  } else {
    assert.equal(await caption.count(), 0);
  }
  const header = await page.locator('.app-header:visible').boundingBox();
  const rail = await page.locator('.home-sidebar:visible, .nav-rail:visible').boundingBox();
  assert.ok(header && rail && header.y === top && header.width === width);
  assert.equal(await page.locator('.header-project-title').textContent(), detail);
  assert.equal(await page.locator('.header-project-title').getAttribute('title'), detail);
  assert.ok(rail.width > 0 && rail.y === header.y + header.height);
  const homeIcon = page.locator(':is(.home-sidebar, .nav-rail) > [aria-label="Home"]:visible');
  assert.equal(await homeIcon.count(), 1);
  assert.equal(await homeIcon.evaluate((el) => Boolean(el.closest('[inert]'))), false);
  assert.equal(await page.locator('.app-header:visible').evaluate((el) => el.inert), false);
  const target = page.locator('.home-surface:visible, .editor-body:visible, .plugins-page:visible');
  const area = await target.boundingBox();
  const box = await loading.boundingBox();
  assert.ok(area && box && box.x >= rail.x + rail.width && box.y >= rail.y);
  assert.ok(box.width > 0 && box.height > 0 && box.y + box.height <= height);
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(box[key] - area[key]) <= 2, JSON.stringify({ stage, box, area }));
  }
  assert.equal(await loading.evaluate((node) => Boolean(node.closest('[inert]'))), false);
  const content = await loading.locator('.loading-content').boundingBox();
  assert.ok(Math.abs(content.x + content.width / 2 - (box.x + box.width / 2)) < 1);
  assert.ok(Math.abs(content.y + content.height / 2 - (box.y + box.height / 2)) < 1);
  assert.deepEqual(await lines.allInnerTexts(), [stage, detail]);
  assert.equal(await lines.first().getAttribute('title'), stage);
  assert.equal(await detailLine.getAttribute('title'), detail);
  assert.equal(await loading.getAttribute('aria-description'), detail);
  const [first, second] = await Promise.all([
    lines.first().boundingBox(),
    detailLine.boundingBox(),
  ]);
  assert.ok(first && second && first.y + first.height <= second.y);
  const [headingStyle, detailStyle] = await lines.evaluateAll((elements) =>
    elements.map((element) => {
      const { color, fontSize, fontWeight } = getComputedStyle(element);
      return { color, size: parseFloat(fontSize), weight: Number(fontWeight) };
    }),
  );
  assert.ok(headingStyle.size > detailStyle.size);
  assert.ok(headingStyle.weight > detailStyle.weight);
  assert.notEqual(headingStyle.color, detailStyle.color);
}

try {
  const recovered = await mount('saved');
  const restoreStage = 'Restoring saved project 1 of 1';
  // The host has not issued a file ID yet. The initial title uses the saved filename.
  await expectWorkspaceLoading(
    recovered.getByRole('status', { name: restoreStage, exact: true }),
    restoreStage,
    'project',
  );
  assert.equal(await recovered.getByRole('progressbar').count(), 0);
  await recovered.screenshot({ path: `${uiOutput}/workspace-loading-recovery.png` });
  const railAction = (page, name) =>
    page.locator('.home-sidebar').getByRole('button', { name, exact: true });
  await railAction(recovered, 'Settings').click();
  const duringRestore = recovered.getByRole('dialog', { name: 'Settings', exact: true });
  await duringRestore.getByRole('tab', { name: 'Appearance', exact: true }).waitFor();
  await recovered.evaluate(() => window.finishRecoveredOpen());
  await recovered.waitForFunction(() => window.admissionMetrics.reads > 0);
  assert.equal(await duringRestore.isVisible(), true, 'Restoring the editor cannot close Settings.');
  await duringRestore.getByRole('button', { name: 'Done', exact: true }).click();
  await recovered.getByTestId('schematic-canvas').waitFor();
  const restored = await recovered.evaluate(() => window.admissionMetrics);
  assert.equal(restored.imports, 0);
  assert.equal(restored.stages, 0);
  assert.equal(restored.reads, 2);
  assert.equal(restored.hits, 2);
  assert.equal(restored.fallbacks, 0);
  assert.equal(await recovered.locator('.header-project-title').innerText(), projectName);
  assert.equal(await recovered.locator('.project-navigation .dirty-dot').count(), 0);
  await recovered.setViewportSize({ width: 1120, height: 760 });
  await recovered.screenshot({
    path: `${uiOutput}/workspace-header.png`,
    clip: { x: 0, y: 0, width: 1120, height: 240 },
  });
  const longName = 'EMC FLYBACK DESIGN REVIEW '.repeat(4) + 'HIGH VOLTAGE PCB';
  await recovered.locator('.project-folder > button').click({ button: 'right' });
  await recovered.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await recovered.getByRole('textbox', { name: 'Name', exact: true }).fill(longName);
  await recovered.getByRole('button', { name: 'Rename', exact: true }).click();
  const title = recovered.locator('.header-project-title');
  assert.equal(await title.innerText(), longName);
  assert.ok(
    await title.evaluate((node) => {
      const actions = document.querySelector('.app-header-actions').getBoundingClientRect();
      return (
        node.scrollWidth > node.clientWidth &&
        getComputedStyle(node).textOverflow === 'ellipsis' &&
        node.getBoundingClientRect().right <= actions.left &&
        actions.right <= window.innerWidth
      );
    }),
    'A long project name leaves both header actions in view.',
  );
  await title.dblclick();
  const rename = recovered.getByRole('dialog', { name: 'Rename project' });
  const nameInput = rename.getByRole('textbox', { name: 'Name' });
  assert.equal(await nameInput.inputValue(), longName);
  await nameInput.fill('New stage');
  await nameInput.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await rename.isVisible(), true);
  await rename.getByRole('checkbox', { name: 'Save and rename KiCad files' }).check();
  await recovered.evaluate(() => {
    window.openpe.save = async (request) => {
      if (!request.renameFiles || request.saveAs) throw Error('Unexpected save mode');
      if (!window.renamePacket) {
        window.renamePacket = request;
        throw Error('The destination already exists.');
      }
      return { name: 'New stage.kicad_pro', path: '/fixture/New stage.kicad_pro' };
    };
  });
  await nameInput.press('Enter');
  await rename.getByText('The destination already exists.').waitFor();
  assert.equal(await title.innerText(), longName);
  assert.equal(await nameInput.inputValue(), 'New stage');
  await nameInput.press('Enter');
  await rename.waitFor({ state: 'hidden' });
  assert.equal(await title.innerText(), 'New stage');
  assert.equal(parseProject(await recovered.evaluate(() => window.renamePacket.source)).name, 'New stage');
  await recovered.keyboard.press('Control+z');
  await recovered.waitForFunction((name) =>
    document.querySelector('.header-project-title')?.textContent === name, longName);
  await recovered.close();

  const reopened = await mount('example', 'inset');
  const reopenStage = 'Reopening project 1 of 1';
  await reopened.waitForFunction(() => typeof window.reportExampleRead === 'function');
  await reopened.evaluate(() => window.reportExampleRead({ completed: 8, total: 32 }));
  await reopened.locator('[role="progressbar"][aria-valuenow="8"][aria-valuemax="32"]').waitFor();
  await expectWorkspaceLoading(
    reopened.getByRole('status', { name: reopenStage, exact: true }),
    reopenStage,
    'EMC Flyback',
    'inset',
  );
  await railAction(reopened, 'Home').click();
  await reopened.locator('.project-opening-screen').waitFor({ state: 'hidden' });
  assert.equal(await reopened.locator('.header-project-title').count(), 0);
  await reopened.evaluate(() => window.finishExampleOpen());
  const restoredFolder = reopened.locator('.home-sidebar .project-folder > button');
  await restoredFolder.waitFor();
  assert.equal(await reopened.getByTestId('schematic-canvas').count(), 0);
  await reopened.waitForFunction(() => window.lastRecovery?.documents.length === 1);
  assert.equal(await reopened.evaluate(() => window.lastRecovery.activeDocumentId), id);
  await restoredFolder.click();
  await reopened.getByTestId('schematic-canvas').waitFor();
  const insetToggle = reopened.getByRole('button', { name: 'Toggle sidebar', exact: true });
  assert.ok((await insetToggle.boundingBox()).x >= 78);
  await reopened.close();

  // Hold the first (previously selected) project open while the second
  // becomes usable. A later arrival must not replace the live editor.
  const earlyEditor = async () => {
    const page = await mount('multiple');
    await page.waitForFunction(() => typeof window.finishExampleOpen === 'function');
    const folder = page.locator(`[data-project-id="${secondId}"] .project-folder > button`);
    await folder.waitFor();
    const recovery = page.getByRole('status', { name: 'Reopening project 1 of 2' });
    assert.ok(await recovery.isVisible());
    const meter = recovery.getByRole('progressbar');
    assert.equal(await meter.getAttribute('aria-valuenow'), '1');
    assert.equal(await meter.getAttribute('aria-valuemax'), '2');
    assert.doesNotMatch(await recovery.innerText(), /%/);
    assert.equal(await page.locator('.project-folder').count(), 1);
    await folder.click();
    await page.getByTestId('schematic-canvas').waitFor();
    assert.equal(
      await page.locator('[data-project-id][data-active]').getAttribute('data-project-id'),
      secondId,
    );
    assert.equal(await page.locator('.project-opening-screen').count(), 0);
    return page;
  };
  const progressive = await earlyEditor();
  await progressive.locator(`[data-project-id="${secondId}"]`).click({ button: 'right' });
  await progressive.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await progressive.evaluate(() => window.finishExampleOpen());
  await progressive.locator(`[data-project-id="${id}"]`).waitFor();
  await progressive.waitForFunction(() => window.lastRecovery?.documents.length === 2);
  assert.deepEqual(
    await progressive.evaluate(() => {
      const { documents, activeDocumentId } = window.lastRecovery;
      return [
        documents.map((doc) => doc.id),
        activeDocumentId,
        documents[1].pinned,
        documents[1].sessions[0].draft,
      ];
    }),
    [[id, secondId], secondId, true, 'Keep this conversation'],
  );
  assert.equal(
    await progressive.locator('[data-project-id][data-active]').getAttribute('data-project-id'),
    secondId,
  );
  await progressive.close();

  const closedEarly = await earlyEditor();
  await closedEarly.locator('.header-project-close').click();
  // This recovered project has a draft and no saved location to keep it with.
  await closedEarly
    .getByRole('dialog', { name: 'Save project', exact: true })
    .getByRole('button', { name: 'Discard', exact: true })
    .click();
  await closedEarly.waitForFunction(() => window.releasedFiles.length === 1);
  assert.deepEqual(
    await closedEarly.evaluate(() => window.lastRecovery.documents.map((doc) => doc.id)),
    [id],
  );
  await closedEarly.evaluate(() => window.finishExampleOpen());
  await closedEarly.locator(`.home-sidebar [data-project-id="${id}"]`).waitFor();
  assert.equal(await closedEarly.locator('.project-folder').count(), 1);
  assert.equal(await closedEarly.evaluate(() => window.releasedFiles.length), 1);
  await closedEarly.close();

  const partial = await earlyEditor();
  await partial.evaluate(() => window.finishExampleOpen('The first project is busy.'));
  await partial.waitForFunction(() => window.lastRecovery?.documents.length === 2);
  assert.deepEqual(await partial.evaluate(() => window.releasedFiles), []);
  assert.equal(await partial.evaluate(() => window.lastRecovery.activeDocumentId), secondId);
  await partial.getByRole('button', { name: 'Home', exact: true }).click();
  await partial.getByRole('button', { name: 'Open EMC Flyback example', exact: true }).click();
  await partial.waitForFunction(() => typeof window.finishExampleOpen === 'function');
  await partial.evaluate(() => window.finishExampleOpen());
  await partial.waitForFunction((id) => window.lastRecovery?.activeDocumentId === id, id);
  assert.deepEqual(
    await partial.evaluate(() => window.lastRecovery.documents.map((doc) => doc.activeSessionId).sort()),
    ['first', 'second'],
  );
  await partial.close();
  console.log('Out-of-order recovery keeps early selection, changes, close decisions and retry drafts.');

  const interrupted = await mount('example');
  await interrupted.getByRole('status', { name: reopenStage, exact: true }).waitFor();
  await interrupted.locator('.header-project-close').click();
  await interrupted.locator('.project-opening-screen').waitFor({ state: 'hidden' });
  await railAction(interrupted, 'Plugins').click();
  await interrupted.getByRole('button', { name: 'Return to workspace' }).waitFor();
  await interrupted.evaluate(() => window.finishExampleOpen());
  await interrupted.locator('.project-folder > button').waitFor();
  assert.ok(await interrupted.locator('.plugins-page').isVisible());
  await interrupted.close();
  const replacing = await mount('example');
  await replacing.getByRole('status', { name: reopenStage, exact: true }).waitFor();
  await railAction(replacing, 'Open project').click();
  await replacing.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
  await replacing.evaluate(() => window.cancelNativeOpen());
  await railAction(replacing, 'New project').click();
  await replacing.getByRole('status', { name: 'Creating an empty project' }).waitFor();
  await replacing.evaluate(() => window.finishExampleOpen());
  await replacing.getByTestId('schematic-canvas').waitFor();
  assert.equal(await replacing.locator('.header-project-title').innerText(), 'Untitled project');
  assert.equal(await replacing.locator('.project-folder').count(), 2);
  await replacing.waitForFunction(() => window.lastRecovery?.documents.length === 2);
  assert.equal(
    await replacing.evaluate(() => {
      const { documents, activeDocumentId } = window.lastRecovery;
      return documents.find((doc) => doc.id === activeDocumentId).filename;
    }),
    'untitled.kicad_pro',
  );
  await replacing.close();
  console.log('Recovery keeps navigation live, respects Home and dialogs and retains restored projects.');

  const expectHomePanel = async (target, captionHeight) => {
    const panel = target.locator('.home-surface');
    await panel.waitFor();
    assert.equal((await panel.boundingBox()).y, captionHeight + 12);
    assert.deepEqual(
      await panel.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.borderTopLeftRadius, style.borderTopRightRadius];
      }),
      ['10px', '10px'],
    );
  };
  const browserPage = await mount('saved', null);
  await expectWorkspaceLoading(
    browserPage.getByRole('status', { name: restoreStage, exact: true }),
    restoreStage,
    'project',
    null,
  );
  await browserPage.evaluate(() => window.finishRecoveredOpen());
  await browserPage.getByTestId('schematic-canvas').waitFor();
  const railToggle = browserPage.getByRole('button', { name: 'Toggle sidebar', exact: true });
  assert.ok(await railToggle.evaluate((el) => el.matches('.nav-rail > :first-child')));
  assert.equal(await railToggle.getAttribute('title'), null);
  await railToggle.hover();
  await browserPage
    .locator('.dock-name-popup[data-visible="true"]')
    .getByText('Toggle sidebar', { exact: true })
    .waitFor();
  assert.equal(await railToggle.evaluate((el) => el.nextElementSibling?.getAttribute('aria-label')), 'Home');
  await browserPage.locator('.nav-rail [aria-label="Home"]').click();
  await expectHomePanel(browserPage, 0);
  await fileMenuAction(browserPage, 'Open project');
  await browserPage.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
  await browserPage.evaluate(() =>
    window.emitNativeOpenProgress({ stage: 'reading', name: 'new.v2.KICAD_PRO' }),
  );
  await browserPage.getByText('new.v2', { exact: true }).first().waitFor();
  assert.equal(await browserPage.locator('.header-project-title').innerText(), 'new.v2');
  await browserPage.locator('.header-project-close').click();
  await browserPage.evaluate(() => window.cancelNativeOpen());
  await expectHomePanel(browserPage, 0);
  await browserPage.close();

  const recentPage = await mount(false);
  await recentPage.evaluate((source) => {
    window.openpe.listRecent = async () => ({
      initialized: true,
      entries: [{ id: 'recent:fixture', title: 'project.kicad_pro', description: '/fixture/project.kicad_pro' }],
      warnings: [],
    });
    window.openpe.previewRecent = async () => { throw new Error('Preview unavailable.'); };
    window.openpe.openRecent = async () => window.recentOpened
      ? { fileId: 'native-recent' }
      : { source, name: 'project.kicad_pro', openId: 3 };
    window.openpe.acceptOpen = async () => {
      window.recentOpened = true;
      return 'native-recent';
    };
    window.dispatchEvent(new Event('focus'));
  }, source);
  for (let attempt = 0; attempt < 2; attempt++) {
    await recentPage.getByRole('button', { name: 'Open project', exact: true })
      .and(recentPage.locator('.home-example')).click({ button: 'right' });
    await recentPage.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    const dialog = recentPage.getByRole('dialog', { name: 'Rename project' });
    assert.equal(await dialog.getByRole('textbox').inputValue(), projectName);
    assert.equal(await dialog.getByRole('checkbox').isChecked(), true);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await recentPage.locator('.project-folder').count(), 1);
    await recentPage.locator('.nav-rail [aria-label="Home"]').click();
  }
  await recentPage.close();

  const page = await mount(false);
  const example = page.getByRole('button', { name: 'Open EMC Flyback example', exact: true });
  const loading = page.locator('.loading-screen[role="status"]');
  const canvas = page.getByTestId('schematic-canvas');
  const nativeOpen = page
    .locator('.home-sidebar:visible, .nav-rail:visible')
    .getByRole('button', { name: 'Open project', exact: true });
  const readBackdrop = (backdrop) =>
    backdrop.evaluate((element) => {
      const texture = getComputedStyle(element, '::before');
      return {
        hidden: element.getAttribute('aria-hidden'),
        pointerEvents: getComputedStyle(element).pointerEvents,
        mask: texture.maskImage,
        color: texture.backgroundColor,
        routes: Array.from(element.querySelectorAll('.home-signal-current'), (route) =>
          route.getAttribute('d'),
        ),
      };
    });
  const homeTexture = page.locator('.home-surface > .home-backdrop');
  const expectCompactHome = async () => {
    await example.waitFor();
    await expectHomePanel(page, 30);
    assert.equal(await page.locator('.header-project-title').count(), 0);
    assert.equal(await page.locator('.header-project-close').count(), 0);
  };
  await expectCompactHome();
  const homeImage = await page.screenshot({ path: `${uiOutput}/workspace-home-compact.png` });
  const captionEdge = await sharp(homeImage)
    .extract({ left: 0, top: 30, width: 88, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer();
  assert.ok(
    captionEdge.every((channel) => channel === 32),
    'The charcoal caption edge stays continuous across the rail and Home panel.',
  );
  let homeBackdrop = await readBackdrop(homeTexture);
  assert.equal(homeBackdrop.hidden, 'true');
  assert.equal(homeBackdrop.pointerEvents, 'none');
  assert.match(homeBackdrop.mask, /\/brand\/site-circuit\.svg/);
  assert.equal(homeBackdrop.routes.length, 4);
  const expectOpeningBackdrop = async (stage, target) => {
    await expectWorkspaceLoading(loading, stage, target);
    const backdrop = loading.locator('.home-backdrop');
    await backdrop.waitFor();
    assert.deepEqual(
      await readBackdrop(backdrop),
      homeBackdrop,
      'Project opening uses the same decorative circuit backdrop as Home.',
    );
  };
  const nativeFilename = 'power-stage.kicad_pro';
  const beginRailOpen = async () => {
    await nativeOpen.click();
    await page.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
    assert.equal(await loading.isVisible(), false, 'The native picker owns the selection step.');
    await page.evaluate(
      (name) => window.emitNativeOpenProgress({ stage: 'reading', name }),
      nativeFilename,
    );
    await expectOpeningBackdrop('Reading project files', 'power-stage');
  };
  const cancelRailOpen = async () => {
    assert.ok(await nativeOpen.evaluate((button) => !button.closest('[inert]')));
    await page.evaluate(() => window.cancelNativeOpen());
    await loading.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'Open project',
    );
  };
  await beginRailOpen();
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({
      stage: 'reading', name, progress: { completed: 3, total: 5 },
    }),
    nativeFilename,
  );
  await loading.locator('[role="progressbar"][aria-valuenow="3"][aria-valuemax="5"]').waitFor();
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'validating', name }),
    nativeFilename,
  );
  await expectOpeningBackdrop('Validating project files', 'power-stage');
  assert.equal(await loading.getByRole('progressbar').count(), 0);
  const narrowWidth = 360;
  await page.setViewportSize({ width: narrowWidth, height: 920 });
  const longProjectName = 'long-project-name-'.repeat(10);
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'validating', name }),
    `${longProjectName}.kicad_pro`,
  );
  const longCaption = loading.locator('.loading-caption').filter({ hasText: longProjectName });
  await longCaption.waitFor();
  assert.ok(
    await longCaption.evaluate((element, width) => {
      const style = getComputedStyle(element);
      return (
        style.whiteSpace === 'nowrap' &&
        style.textOverflow === 'ellipsis' &&
        element.clientWidth <= width &&
        element.scrollWidth > element.clientWidth
      );
    }, narrowWidth),
    'Long project names ellipsize without wrapping in a narrow loader.',
  );
  assert.equal(await longCaption.getAttribute('title'), longProjectName);
  await page.setViewportSize({ width: 1480, height: 920 });
  await cancelRailOpen();
  assert.equal(await canvas.isVisible(), false);
  await expectCompactHome();
  const closePending = page.locator('.header-project-close');
  await beginRailOpen();
  await page.evaluate(() => window.cancelNativeOpen(true));
  await page.waitForFunction(() => typeof window.finishAccept === 'function');
  await expectOpeningBackdrop('Opening project', projectName);
  assert.equal(await page.evaluate(() => window.nativeEncoded), true);
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  await closePending.click();
  await expectCompactHome();
  await page.evaluate(() => window.finishAccept());
  await page.waitForFunction(() => window.releasedFiles.includes('accepted-after-close'));
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  await beginRailOpen();
  await page.evaluate(() => {
    window.failNativeEncoding = true;
    window.cancelNativeOpen(true);
  });
  await page.waitForFunction(() => typeof window.finishAccept === 'function');
  assert.equal(await page.evaluate(() => window.nativeEncoded), false);
  await page.evaluate(() => {
    window.failNativeEncoding = false;
    window.finishAccept('accepted-after-failure');
  });
  await page.getByText('Native encoding failed.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  assert.equal(await canvas.isVisible(), false);
  assert.deepEqual(await page.evaluate(() => window.releasedFiles), [
    'accepted-after-close',
    'accepted-after-failure',
  ]);
  await beginRailOpen();
  await page.locator('.home-sidebar [aria-label="Home"]').click();
  await expectCompactHome();
  await page.evaluate(() => {
    window.emitNativeOpenProgress({ stage: 'validating', name: 'cancelled.kicad_pro' });
    window.cancelNativeOpen(true);
  });
  assert.ok(!(await loading.isVisible()));
  await page.getByRole('button', { name: 'Plugins', exact: true }).click();
  await page.locator('.plugins-page').waitFor();
  await beginRailOpen();
  await cancelRailOpen();
  await page.getByRole('button', { name: 'Return to workspace' }).click();
  const beginExampleOpen = async () => {
    await example.click();
    await page.waitForFunction(() => typeof window.finishExampleOpen === 'function');
    await expectOpeningBackdrop('Opening project', 'EMC Flyback');
    assert.equal(await canvas.isVisible(), false);
  };
  const failure = 'Example temporarily unavailable.';
  await beginExampleOpen();
  await fileMenuAction(page, 'Close project');
  await expectCompactHome();
  await page.evaluate(() => window.reportExampleSnapshot());
  await page.evaluate(() => window.finishExampleOpen());
  await page.waitForFunction(() => window.releasedFiles.includes('native-admission-emc'));
  assert.equal(await page.evaluate(() => window.admissionMetrics.imports), 0);
  await beginExampleOpen();
  await page.screenshot({ path: `${uiOutput}/workspace-loading.png` });
  await page.evaluate((message) => window.finishExampleOpen(message), failure);
  await loading.waitFor({ state: 'hidden' });
  await example.waitFor();
  await page.getByText(failure, { exact: true }).waitFor();
  assert.equal(await canvas.isVisible(), false);

  const expectLogo = async (container, foreground) => {
    const colors = await page.locator(container + ' .openpe-logo').evaluate((mark) => {
      const body = mark.querySelector('.openpe-logo-body');
      return [
        getComputedStyle(body, '::before').backgroundColor,
        getComputedStyle(body).backgroundColor,
        getComputedStyle(mark.querySelector('.openpe-logo-signal')).backgroundColor,
      ];
    });
    assert.deepEqual(colors, [foreground, 'rgb(71, 147, 60)', 'rgb(119, 206, 81)'], container);
  };
  await expectLogo('.app-header', 'rgb(32, 32, 32)');
  const checkRail = async (rail, adjacent) => {
    const bounds = await page.locator(rail).boundingBox();
    assert.equal(bounds.width, 44);
    assert.equal((await page.locator(adjacent).boundingBox()).x, bounds.x + bounds.width);
    const icons = page.locator(
      `.app-header .openpe-logo, ${rail} :is(.rail-button > svg, .sidebar-toggle > svg, .agent-brand, .project-session)`,
    );
    for (const icon of await icons.all()) {
      const box = await icon.boundingBox();
      assert.ok(Math.abs(box.x + box.width / 2 - bounds.x - bounds.width / 2) < 0.6);
    }
  };
  await checkRail('.home-sidebar', '.home-surface');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('radio', { name: 'Dark', exact: true }).check();
  await settings.getByRole('combobox', { name: 'Theme', exact: true }).click();
  await page.getByRole('option', { name: 'Graphite', exact: true }).click();
  await settings.getByRole('textbox', { name: 'Accent color', exact: true }).fill('#b492ff');
  const ink = 'rgb(41, 41, 41)';
  await expectLogo('.home-brand', ink);
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--profile-accent').trim(),
  ), '#b492ff');
  await expectLogo('.app-header', ink);
  await expectLogo('.home-brand', ink);
  homeBackdrop = await readBackdrop(homeTexture);
  await beginExampleOpen();
  await expectLogo('.loading-screen', ink);
  await page.screenshot({ path: `${uiOutput}/workspace-loading-themed.png` });
  // Retry before the host returns. The new open owns the shared read.
  await page.evaluate(() => { window.pendingRead = window.finishExampleOpen; });
  await closePending.click();
  await expectCompactHome();
  await beginExampleOpen();
  assert.ok(await page.evaluate(() => window.pendingRead === window.finishExampleOpen));
  await page.evaluate(() => window.reportExampleRead({ completed: 4, total: 17 }));
  await loading.locator('[role="progressbar"][aria-valuenow="4"][aria-valuemax="17"]').waitFor();
  await page.evaluate(() => window.reportExampleRead());
  await expectOpeningBackdrop('Opening project', 'EMC Flyback');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings.waitFor();
  await page.evaluate(() => window.reportExampleSnapshot());
  await page.getByRole('status', { name: 'Validating project', includeHidden: true }).waitFor({ state: 'attached' });
  assert.ok(await settings.isVisible());
  assert.equal(await page.evaluate(() => window.admissionMetrics.imports), 0);
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForFunction(() => window.admissionMetrics.imports === 1);
  await expectOpeningBackdrop('Opening project', 'EMC Flyback');
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  assert.equal(await canvas.isVisible(), false, 'History must settle before publication.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settings.waitFor();
  await page.evaluate(() => window.finishExampleOpen());
  await page.waitForFunction(() => !window.finishExampleOpen);
  assert.equal(await page.evaluate(() => window.admissionMetrics.stages), 0);
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await canvas.waitFor();
  await loading.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.releasedFiles), [
    'accepted-after-close',
    'accepted-after-failure',
    'native-admission-emc',
  ]);
  await page.locator('.desktop-titlebar').waitFor();
  assert.ok(await page.locator('.desktop-titlebar [aria-label="Edit"]').isEnabled());
  assert.equal(await page.locator('.app-header .header-project-title').innerText(), projectName);
  await expectLogo('.app-header', ink);
  await page.screenshot({
    path: `${uiOutput}/workspace-header-themed.png`,
    clip: { x: 0, y: 0, width: 1480, height: 240 },
  });
  await page.waitForFunction(() => window.admissionMetrics.releases === 1);
  const admitted = await page.evaluate(() => window.admissionMetrics);
  assert.deepEqual(admitted, {
    imports: 1,
    stages: 1,
    // The opening jobs and both Strict Mode initializers take the same
    // validated, Source-bound object. None needs another parse.
    reads: 3,
    hits: 3,
    releases: 1,
    fallbacks: 0,
  });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  const checkImeEnter = async (control) => {
    assert.equal(
      await control.evaluate((button) =>
        button.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            keyCode: 229,
            bubbles: true,
            cancelable: true,
          }),
        ),
      ),
      false,
      'An IME key cannot activate the control.',
    );
  };
  const toggleChat = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
  assert.equal(await toggleChat.getAttribute('title'), 'Toggle sidebar');
  const railHome = page.locator('.nav-rail').getByRole('button', { name: 'Home', exact: true });
  const newProject = page.locator('.nav-rail').getByRole('button', { name: 'New project' });
  await checkRail('.nav-rail', '.chat-panel:visible');
  assert.ok(
    await toggleChat.evaluate((el) => el.matches('.desktop-titlebar-content > :first-child')),
  );
  assert.ok(await railHome.evaluate((el) => el.matches('.nav-rail > :first-child')));
  assert.ok(await newProject.evaluate((el) => el.matches('[aria-label="Home"] + button')));
  await checkImeEnter(railHome);
  const toggleBox = await toggleChat.boundingBox();
  const backBox = await page.getByRole('button', { name: 'Back', exact: true }).boundingBox();
  assert.ok(toggleBox.x + toggleBox.width <= backBox.x);
  assert.equal(toggleBox.y + toggleBox.height / 2, backBox.y + backBox.height / 2);
  const newProjectBox = await newProject.boundingBox();
  await checkImeEnter(toggleChat);
  await toggleChat.press('Enter');
  await page.locator('.chat-panel:visible').waitFor({ state: 'hidden' });
  await checkRail('.nav-rail', '.workspace > .editor');
  assert.equal(await toggleChat.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await toggleChat.boundingBox(), toggleBox);
  assert.deepEqual(await newProject.boundingBox(), newProjectBox);
  assert.ok(await toggleChat.evaluate((el) => el === document.activeElement));
  await page.screenshot({
    path: `${uiOutput}/workspace-rail.png`,
    clip: { x: 0, y: 30, width: 116, height: 890 },
  });
  await beginRailOpen();
  assert.equal(await page.locator('.chat-panel:visible').count(), 0);
  await toggleChat.click();
  await page.locator('.chat-panel:visible').waitFor();
  await toggleChat.click();
  await page.locator('.chat-panel:visible').waitFor({ state: 'hidden' });
  await nativeOpen.focus();
  await cancelRailOpen();
  await toggleChat.press('Space');
  await page.locator('.chat-panel:visible').waitFor();
  assert.equal(await toggleChat.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await toggleChat.boundingBox(), toggleBox);
  assert.ok(await toggleChat.evaluate((el) => el === document.activeElement));
  const editorMode = (name) =>
    page.locator('.editor-mode-bar').getByRole('button', { name, exact: true });
  await page.locator('[data-layout-drawing]').waitFor({ state: 'attached' });
  await page.locator('.cm-editor').waitFor({ state: 'attached' });
  await page.locator('.pcb-model-canvas').waitFor({ state: 'attached' });
  const stageSelector = '.editor-body [data-editor-mode-loading]';
  const switchEditor = async (mode, view, validate = false) => {
    const capture = await page.evaluateHandle((selector) => {
      const stages = [];
      const observer = new MutationObserver(() => {
        const stage = document.querySelector(selector);
        if (!stage) return;
        const bounds = stage.getBoundingClientRect();
        const backdrop = stage.querySelector('.home-backdrop');
        stages.push({
          status: stage.querySelector('.loading-status')?.textContent,
          detail: stage.querySelector('.loading-message > .loading-caption:nth-child(2)')
            ?.textContent,
          mask: backdrop && getComputedStyle(backdrop, '::before').maskImage,
          visible:
            bounds.width > 0 &&
            bounds.height > 0 &&
            getComputedStyle(stage).visibility === 'visible',
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
      return { observer, stages };
    }, stageSelector);
    try {
      await editorMode(mode).click();
      await page.locator(`.editor-body[data-view="${view}"]`).waitFor();
      await page.locator(stageSelector).waitFor({ state: 'hidden' });
      const stages = await capture.evaluate(({ stages }) => stages);
      if (!validate) {
        assert.deepEqual(stages.filter((stage) => stage.visible), [], mode + ' reuses the prepared editor.');
        return;
      }
      assert.ok(
        stages.some(
          ({ status, detail, mask, visible }) =>
            visible &&
            status === `Validating Source edits before opening ${mode}` &&
            detail === projectName &&
            mask === homeBackdrop.mask,
        ),
        'Pending Source validation still shows the named circuit-texture loader.',
      );
    } finally {
      await capture.evaluate(({ observer }) => observer.disconnect());
      await capture.dispose();
    }
  };
  await switchEditor('Layout', 'layout');
  await switchEditor('Schematic', 'canvas');
  await editorMode('Assembly').click();
  await page.locator('.editor-body[data-view="3d"]').waitFor();
  await page.locator(stageSelector).waitFor({ state: 'hidden' });
  await switchEditor('Schematic', 'canvas');
  await checkImeEnter(editorMode('Layout'));
  await switchEditor('Source', 'source');
  const opened = await readNativeFiles(page);
  assert.deepEqual(byName(opened), byName(native));
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await page.getByTestId('symbol-hit-R1').click();
  await canvas.focus();
  await canvas.press('ArrowRight');
  await page.locator('.dirty-dot').first().waitFor();
  await canvas.press('Control+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  assert.deepEqual(await readNativeFiles(page), opened);

  await selectSourceFile(page, opened.entry);
  const nativeSource = page.getByRole('region', { name: 'Project source', exact: true });
  const pendingSource = '{unfinished project settings';
  await fillSource(page, pendingSource);
  await page.locator('.project-navigation .dirty-dot').first().waitFor();
  await switchEditor('Assembly', 'source', true);
  assert.equal(await readSource(page), pendingSource, 'An already prepared Assembly cannot bypass Source.');
  await nativeSource.evaluate((element) => {
    window.sourceBeforeOpen = element;
  });
  const chatBounds = await page.locator('.chat-panel:visible').boundingBox();
  const modeBounds = await page.locator('.editor-mode-bar').boundingBox();
  await fileMenuAction(page, 'Open project');
  await page.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
  assert.equal(await loading.isVisible(), false);
  assert.ok(await nativeSource.evaluate((region) => !region.closest('[inert]')));
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'reading', name }),
    nativeFilename,
  );
  await expectOpeningBackdrop('Reading project files', 'power-stage');
  assert.ok(await nativeSource.evaluate((region) => region.closest('[inert]') !== null));
  assert.deepEqual(await page.locator('.chat-panel:visible').boundingBox(), chatBounds);
  assert.deepEqual(await page.locator('.editor-mode-bar').boundingBox(), modeBounds);
  assert.deepEqual(await toggleChat.boundingBox(), toggleBox);
  await page.screenshot({ path: `${uiOutput}/workspace-loading-editor.png` });
  await page.evaluate(() => window.cancelNativeOpen());
  await loading.waitFor({ state: 'hidden' });
  await nativeSource.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'File');
  const retainedSourceView = await nativeSource.evaluate((element) => {
    const retained = element === window.sourceBeforeOpen;
    delete window.sourceBeforeOpen;
    return retained;
  });
  assert.ok(retainedSourceView, 'Canceling Open project returns to the same Source editor.');
  assert.equal(await readSource(page), pendingSource);
  await fillSource(page, opened.files.find((file) => file.name === opened.entry).source);
  assert.deepEqual(await readNativeFiles(page), opened);
  await page.close();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ admitted, restored }));
  console.log(
    'Project admission passed: desktop caption and browser loading, editor switching, cancellation from Home and Source, failure and retry, exact Source handoff through Strict Mode, native bytes/undo and independent recovery.',
  );
} finally {
  await browser.close();
}
