import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';
import { defaultAgentPreferences } from '../server/workspace-format.mjs';
import { parseProject, projectNativeFiles } from '../server/project-format.mjs';
import { fileMenuAction } from './file-menu-test-helpers.mjs';
import {
  fillSource,
  readNativeFiles,
  readSource,
  selectSourceFile,
} from './source-editor-test-helpers.mjs';

// Real development Strict Mode workspace/Core with in-memory native/service
// adapters. No desktop profile, provider, solver or project file is touched.
const source = await readFile('lib/emc-flyback-example.json', 'utf8');
const project = parseProject(source);
const projectName = project.name ?? project.schematic.title;
const native = projectNativeFiles(project, 'project.kicad_pro');
// Source tree display order is presentation; compare exact filenames and bytes.
const byName = (bundle) => ({
  ...bundle,
  files: [...bundle.files].sort((a, b) => a.name.localeCompare(b.name)),
});
const id = '00000000-0000-4000-8000-000000000023';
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
          { filter: /[\\/](project-admission\.ts|DesktopWorkspace\.tsx|Workbench\.tsx)$/ },
          async ({ path: file }) => {
            let code = await readFile(file, 'utf8');
            const replace = (marker, replacement) => {
              assert.ok(code.includes(marker), `Instrumentation stays attached: ${marker}`);
              code = code.replace(marker, replacement);
            };
            if (file.endsWith('project-admission.ts')) {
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
                'project = importDocument(local.source);',
                'window.admissionMetrics.imports++; project = importDocument(local.source);',
              );
            } else {
              replace(
                'importDocument(initialState.source)',
                '(window.admissionMetrics.fallbacks++, importDocument(initialState.source))',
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
async function mount(recover) {
  const page = await browser.newPage({
    viewport: { width: 1480, height: 920 },
    colorScheme: recover === 'example' ? 'dark' : 'light',
  });
  page.setDefaultTimeout(45000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ source, id, recover }) => {
      window.openpe = {
        titleBarOverlay: true,
        titleBarInset: false,
        writeWorkspaceRecovery: async (content) => {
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
              description: '/fixture/examples/project/emc-flyback/emc-flyback.kicad_pro',
              pinned: true,
            },
          ],
          warnings: [],
        }),
        onRecentChanged: () => () => {},
        projectDirectory: async () => ({ entries: [], truncated: false }),
        releaseFile: async () => {},
        setDirty: async () => {},
        onCloseRequested: () => () => {},
        open: (onProgress) =>
          new Promise((resolve) => {
            window.emitNativeOpenProgress = onProgress;
            window.cancelNativeOpen = () => {
              delete window.emitNativeOpenProgress;
              delete window.cancelNativeOpen;
              resolve(null);
            };
          }),
        openDefaultExample: async (key) => {
          if (key !== 'example:emc-flyback-demo') throw new Error('Unexpected example.');
          await new Promise((resolve, reject) => {
            window.finishExampleOpen = (failure) => {
              delete window.finishExampleOpen;
              if (failure) reject(new Error(failure));
              else resolve();
            };
          });
          return { id, source, fileId: 'native-admission-emc', filename: 'project.kicad_pro' };
        },
      };
    },
    { source, id, recover },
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
            ...(recover === 'example' && {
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
      return route.fulfill({ body: await readFile('public' + url.pathname) });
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
async function expectLoadingLines(loading, stage, detail) {
  const lines = loading.locator('.loading-message > .loading-caption');
  const detailLine = lines.nth(1);
  await detailLine.waitFor();
  assert.deepEqual(await lines.allInnerTexts(), [stage, detail]);
  assert.equal(await lines.first().getAttribute('title'), stage);
  assert.equal(await detailLine.getAttribute('title'), detail);
  assert.equal(await loading.getAttribute('aria-description'), detail);
  const [first, second] = await Promise.all([lines.first().boundingBox(), detailLine.boundingBox()]);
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
  await expectLoadingLines(
    recovered.getByRole('status', { name: restoreStage, exact: true }),
    restoreStage,
    'project.kicad_pro',
  );
  await recovered.evaluate(() => window.finishRecoveredOpen());
  await recovered.getByTestId('schematic-canvas').waitFor();
  const fallback = await recovered.evaluate(() => window.admissionMetrics);
  assert.equal(fallback.imports, 0);
  assert.equal(fallback.stages, 0);
  assert.equal(fallback.reads, 2);
  assert.equal(fallback.hits, 0);
  assert.equal(fallback.fallbacks, 2);
  assert.equal(await recovered.locator('.project-navigation .dirty-dot').count(), 0);
  await recovered.close();

  const reopened = await mount('example');
  const reopenStage = 'Reopening project 1 of 1';
  await expectLoadingLines(
    reopened.getByRole('status', { name: reopenStage, exact: true }),
    reopenStage,
    'project.kicad_pro',
  );
  await reopened.evaluate(() => window.finishExampleOpen());
  await reopened.getByTestId('schematic-canvas').waitFor();
  await reopened.close();
  console.log('Saved and bundled project recovery shows separate status and filename lines.');

  const page = await mount(false);
  const example = page.getByRole('button', { name: 'Open EMC Flyback example', exact: true });
  const loading = page.locator('.loading-screen[role="status"]');
  const canvas = page.getByTestId('schematic-canvas');
  const nativeOpen = page.getByRole('button', { name: 'Open project', exact: true });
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
  const homeBackdrop = await readBackdrop(page.locator('.home-surface .home-backdrop'));
  assert.equal(homeBackdrop.hidden, 'true');
  assert.equal(homeBackdrop.pointerEvents, 'none');
  assert.match(homeBackdrop.mask, /\/brand\/site-circuit\.svg/);
  assert.equal(homeBackdrop.routes.length, 4);
  const expectOpeningBackdrop = async (stage, target) => {
    await loading.waitFor();
    const header = page.locator('.app-header:visible');
    const titlebar = page.locator('.desktop-titlebar[data-loading]:visible');
    assert.equal(await header.locator('.brand strong').innerText(), 'OpenPE');
    const [titlebarBox, headerBox, loadingBox] = await Promise.all([
      titlebar.boundingBox(),
      header.boundingBox(),
      loading.boundingBox(),
    ]);
    assert.ok(titlebarBox && headerBox && loadingBox);
    assert.deepEqual(await titlebar.locator('.caption-menus button').allTextContents(), [
      'File',
      'Edit',
      'View',
      'Help',
    ]);
    assert.ok(
      Math.abs(titlebarBox.y + titlebarBox.height - headerBox.y) <= 1 &&
        Math.abs(titlebarBox.width - headerBox.width) <= 1,
      'The complete desktop caption stays above the branded application header.',
    );
    assert.ok(
      Math.abs(headerBox.y + headerBox.height - loadingBox.y) <= 1 &&
        Math.abs(headerBox.width - loadingBox.width) <= 1,
      'The full application header stays visible above the project loader.',
    );
    await expectLoadingLines(loading, stage, target);
    const backdrop = loading.locator('.home-backdrop');
    await backdrop.waitFor();
    assert.deepEqual(
      await readBackdrop(backdrop),
      homeBackdrop,
      'Project opening uses the same decorative circuit backdrop as Home.',
    );
  };
  const nativeFilename = 'power-stage.kicad_pro';
  await nativeOpen.click();
  await page.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
  assert.equal(await loading.isVisible(), false, 'The native picker owns the selection step.');
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'reading', name }),
    nativeFilename,
  );
  await expectOpeningBackdrop('Reading project files', nativeFilename);
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'validating', name }),
    nativeFilename,
  );
  await expectOpeningBackdrop('Validating project files', nativeFilename);
  const narrowWidth = 360;
  await page.setViewportSize({ width: narrowWidth, height: 920 });
  const longFilename = `${'long-project-name-'.repeat(10)}.kicad_pro`;
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'validating', name }),
    longFilename,
  );
  const longCaption = loading.locator('.loading-caption').filter({ hasText: longFilename });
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
    'Long filenames ellipsize without wrapping in a narrow loader.',
  );
  assert.equal(await longCaption.getAttribute('title'), longFilename);
  await page.setViewportSize({ width: 1480, height: 920 });
  assert.ok(await nativeOpen.evaluate((button) => button.closest('[inert]') !== null));
  await page.evaluate(() => window.cancelNativeOpen());
  await loading.waitFor({ state: 'hidden' });
  await nativeOpen.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Open project',
  );
  assert.equal(await canvas.isVisible(), false);
  const beginExampleOpen = async () => {
    await example.click();
    await page.waitForFunction(() => typeof window.finishExampleOpen === 'function');
    await expectOpeningBackdrop('Opening project', 'EMC Flyback');
    assert.equal(await canvas.isVisible(), false);
  };
  const failure = 'Example temporarily unavailable.';
  await beginExampleOpen();
  await page.evaluate((message) => window.finishExampleOpen(message), failure);
  await loading.waitFor({ state: 'hidden' });
  await example.waitFor();
  await page.getByText(failure, { exact: true }).waitFor();
  assert.equal(await canvas.isVisible(), false);

  await beginExampleOpen();
  await page.evaluate(() => window.finishExampleOpen());
  await canvas.waitFor();
  await loading.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => window.admissionMetrics.releases === 1);
  const admitted = await page.evaluate(() => window.admissionMetrics);
  assert.deepEqual(admitted, {
    imports: 1,
    stages: 1,
    reads: 2,
    hits: 2,
    releases: 1,
    fallbacks: 0,
  });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  const editorMode = (name) =>
    page.locator('.editor-mode-bar').getByRole('button', { name, exact: true });
  await editorMode('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  await editorMode('Schematic').click();
  await canvas.waitFor();
  const stageSelector = '.editor-body [data-editor-mode-loading]';
  const expectModeLoading = async (mode, view) => {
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
      assert.ok(
        stages.some(
          ({ status, detail, mask, visible }) =>
            visible &&
            status === `Preparing the ${mode} editor` &&
            detail === projectName &&
            mask === homeBackdrop.mask,
        ),
        `Switching to the ${mode} editor shows the named circuit-texture loader.`,
      );
    } finally {
      await capture.evaluate(({ observer }) => observer.disconnect());
      await capture.dispose();
    }
  };
  await expectModeLoading('Layout', 'layout');
  await expectModeLoading('Schematic', 'canvas');
  await expectModeLoading('Assembly', '3d');
  await expectModeLoading('Schematic', 'canvas');
  assert.equal(
    await editorMode('Layout').evaluate((button) =>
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
    'An IME key cannot activate an editor mode.',
  );
  await page.getByRole('button', { name: 'Source', exact: true }).click();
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
  await nativeSource.evaluate((element) => {
    window.sourceBeforeOpen = element;
  });
  await fileMenuAction(page, 'Open project');
  await page.waitForFunction(() => typeof window.emitNativeOpenProgress === 'function');
  assert.equal(await loading.isVisible(), false);
  assert.ok(await nativeSource.evaluate((region) => region.closest('[inert]') !== null));
  await page.evaluate(
    (name) => window.emitNativeOpenProgress({ stage: 'reading', name }),
    nativeFilename,
  );
  await expectOpeningBackdrop('Reading project files', nativeFilename);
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
  console.log(JSON.stringify({ admitted, fallback }));
  console.log(
    'Project admission passed: named loading stages, complete caption and header, editor switching, cancellation from Home and Source, failure and retry, exact Source handoff through Strict Mode, native bytes/undo and independent recovery fallback.',
  );
} finally {
  await browser.close();
}
