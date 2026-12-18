import { formatTestProjectSource } from './format-test-project.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { parseProject, serializeProject } from '../server/project-format.mjs';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

import { waitForAsync } from './async-browser-test-helpers.mjs';
import { assertFooterActions } from './footer-test-helpers.mjs';

// Real workspace and analysis docks with isolated services; no Electron,
// user files, providers, native grants or solver execution.
const project = parseProject(formatTestProjectSource());
for (const footprint of project.pcb.footprints) {
  const part = project.schematic.parts.find((part) => part.id === footprint.symbolId);
  (part.fields ??= {}).Footprint = footprint.libraryId;
}
const source = serializeProject(project);
const { defaultAgentPreferences, restoreWorkspace } = await tsImport(
  '../lib/workspace-state.ts',
  import.meta.url,
);
let state = {
  version: 2,
  documents: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'sidebar-resize.kicad_pro',
      sessions: [{ id: 'sidebar-resize-session', messages: [], draft: '' }],
      activeSessionId: 'sidebar-resize-session',
    },
  ],
  activeDocumentId: '00000000-0000-4000-8000-000000000001',
  ...defaultAgentPreferences,
};
state = restoreWorkspace(state);
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react';import {createRoot} from 'react-dom/client';import Workspace from './components/DesktopWorkspace';createRoot(document.getElementById('root')).render(<Workspace/>);",
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/analysis-sidebar-resize/bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'observe-sidebar-resize-core',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]components[\\/]Workbench\.tsx$/ }, async ({ path: file }) => {
          const contents = await readFile(file, 'utf8');
          const marker = 'const { project, sourceDraft, sourceError } = coreSnapshot;';
          assert.ok(contents.includes(marker), 'Observe the real Workbench Core.');
          return {
            contents: contents.replace(marker, marker + '\nwindow.sidebarResizeCore = core;'),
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
try {
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  const executionRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      connection: async () => ({ base: 'http://localhost', token: 'fixture' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      releaseFile: async () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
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
    if (pathname === '/api/appearance') return route.fulfill({ json: null });
    if (pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (pathname === '/api/agents') return route.fulfill({ json: [] });
    if (pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (pathname === '/api/plugins')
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
    if (pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'isolated fixture' } });
    if (pathname === '/api/thermal/status')
      return route.fulfill({
        json: { available: true, gmsh: 'isolated fixture', elmer: 'isolated fixture' },
      });
    if (['/api/simulation/result', '/api/thermal/result'].includes(pathname))
      return route.fulfill({ json: { result: null } });
    if (['/api/simulation/transient', '/api/thermal/run'].includes(pathname)) {
      executionRequests.push(pathname);
      return route.fulfill({
        status: 500,
        json: { error: 'This resize check must not run solvers.' },
      });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + pathname),
      });
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="root"></div>',
    });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const output of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: output.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  try {
    await page.getByTestId('schematic-canvas').waitFor();
  } catch (error) {
    const startup = await page.locator('body').innerText();
    throw new Error(`The Schematic fixture did not open. ${[...errors, startup].join('\n')}`, {
      cause: error,
    });
  }
  const button = (name) => page.getByRole('button', { name, exact: true });
  const snapshot = () =>
    page.evaluate(() => {
      const core = window.sidebarResizeCore;
      const { source, sourceDraft, undoDepth, redoDepth } = core.getSnapshot();
      return { source, sourceDraft, undoDepth, redoDepth, native: core.getNativeFiles() };
    });
  const baseline = await snapshot();
  const frame = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  async function assertGutter(panel, handleName, name) {
    await panel.waitFor();
    const split = panel.locator('..');
    const handle = split.getByRole('button', { name: handleName, exact: true });
    const drawing = split.locator(':scope > .editor-drawing-region');
    await frame();
    const [panelBox, drawingBox, handleBox] = await Promise.all([
      panel.boundingBox(),
      drawing.boundingBox(),
      handle.boundingBox(),
    ]);
    const near = (actual, expected, message) =>
      assert.ok(
        Math.abs(actual - expected) < 1.5,
        `${name}: ${message} (${actual} vs ${expected}).`,
      );
    near(panelBox.x - drawingBox.x - drawingBox.width, 8, 'The drawing and dock retain an 8px gap');
    near(handleBox.width, 8, 'The resize target fills the gap');
    near(
      handleBox.x,
      drawingBox.x + drawingBox.width,
      'The resize target starts after the drawing',
    );
    near(handleBox.x + handleBox.width, panelBox.x, 'The resize target ends before the dock');
    near(handleBox.y, panelBox.y, 'The resize target aligns with the dock top');
    near(handleBox.height, panelBox.height, 'The resize target spans the dock height');
    const grip = await handle.evaluate((element) => {
      const style = getComputedStyle(element);
      const mark = getComputedStyle(element, '::after');
      return {
        cursor: style.cursor,
        x: parseFloat(mark.left) + parseFloat(mark.width) / 2,
        y: parseFloat(mark.top) + parseFloat(mark.height) / 2,
      };
    });
    assert.ok(
      grip.cursor.includes('/cursors/resize-horizontal.svg'),
      `${name} uses the compact custom horizontal resize cursor.`,
    );
    assert.match(grip.cursor, /12 12,\s*col-resize$/, `${name} keeps the cursor hotspot centered.`);
    near(grip.x, handleBox.width / 2, 'The visible grip is centered horizontally in the gap');
    near(grip.y, handleBox.height / 2, 'The visible grip is centered vertically');
    return handle;
  }
  async function assertTitleHeight(sidebar, panel, name) {
    const toolbar = sidebar
      .locator('..')
      .locator(':scope > .editor-drawing-region > .editor-toolbar');
    const [pluginHeader, pluginFooter, editorHeader, toolbarBounds, toolbarMinimum] =
      await Promise.all([
        panel.locator('header').first().boundingBox(),
        panel.locator('.simulation-settings-footer, .editor-analysis-footer').boundingBox(),
        sidebar.locator('.editor-properties-drawer > .editor-dock-header').boundingBox(),
        toolbar.boundingBox(),
        toolbar.evaluate((element) => parseFloat(getComputedStyle(element).minHeight)),
      ]);
    assert.equal(toolbarMinimum, 36);
    assert.ok(
      Math.abs(pluginHeader.height - editorHeader.height) < 1 &&
        Math.abs(pluginHeader.height - toolbarMinimum) < 1,
      `${name} uses the editor dock and toolbar header height.`,
    );
    assert.equal(
      pluginFooter.height,
      pluginHeader.height,
      `${name} uses the same height for its idle footer and title row.`,
    );
    if (Math.abs(toolbarBounds.height - toolbarMinimum) < 1) {
      assert.ok(
        Math.abs(pluginHeader.y + pluginHeader.height - toolbarBounds.y - toolbarBounds.height) < 1,
        `${name} aligns with the single-row drawing toolbar.`,
      );
    }
  }
  async function exercise({
    selector,
    canvasId,
    sidebar,
    handleName,
    openName,
    closeName,
    minimum,
  }) {
    await sidebar.waitFor();
    await assertGutter(sidebar, handleName, 'Editor sidebar');
    const initial = (await sidebar.boundingBox()).width;
    const labels = ['Properties', 'Visualization', 'Selection'];
    const disclosures = labels.map((name) => sidebar.getByRole('button', { name, exact: true }));
    const expansion = () =>
      Promise.all(disclosures.map((disclosure) => disclosure.getAttribute('aria-expanded')));
    const ordinaryExpansion = await expansion();
    const toggle = button('Toggle right sidebar');
    await button(openName).click();
    const panel = sidebar.locator(selector);
    await panel.waitFor();
    await panel.locator('header').first().waitFor();
    const handle = await assertGutter(sidebar, handleName, openName);
    assert.equal(
      await sidebar.locator('..').locator('.inspector-resize-gutter:visible').count(),
      1,
    );
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await expansion(), ['false', 'false', 'false']);
    await assertTitleHeight(sidebar, panel, openName);
    const [sidebarBox, panelBox, ...headerBoxes] = await Promise.all([
      sidebar.boundingBox(),
      panel.boundingBox(),
      ...disclosures.map((disclosure) => disclosure.boundingBox()),
    ]);
    assert.ok(Math.abs(panelBox.y - sidebarBox.y) <= 2, `${openName} starts at the sidebar top.`);
    let previousBottom = panelBox.y + panelBox.height;
    for (const headerBox of headerBoxes) {
      assert.ok(
        Math.abs(headerBox.y - previousBottom) <= 2,
        `${openName} and editor section headers form a continuous stack.`,
      );
      previousBottom = headerBox.y + headerBox.height;
    }
    assert.ok(
      Math.abs(sidebarBox.y + sidebarBox.height - previousBottom) <= 2,
      'Selection ends at the sidebar bottom.',
    );
    const [properties, visualization, selection] = disclosures;
    await properties.press('Enter');
    await visualization.press('Space');
    await selection.click();
    assert.deepEqual(await expansion(), ['true', 'true', 'true']);
    assert.equal(await panel.isVisible(), true);
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      await selection.evaluate((element, composition) => {
        element.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...composition }),
        );
      }, composition);
      assert.equal(await selection.getAttribute('aria-expanded'), 'true');
    }
    await selection.press('Escape');
    assert.deepEqual(await expansion(), ['true', 'true', 'false']);
    assert.equal(await selection.evaluate((element) => document.activeElement === element), true);
    await toggle.click();
    assert.equal(await sidebar.isVisible(), false);
    assert.equal(await handle.isVisible(), false);
    assert.equal(await button(openName).getAttribute('aria-pressed'), 'true');
    await toggle.click();
    await panel.waitFor();
    assert.deepEqual(await expansion(), ['true', 'true', 'false']);
    await properties.click();
    await visualization.click();
    assert.deepEqual(await expansion(), ['false', 'false', 'false']);
    const canvas = page.getByTestId(canvasId);
    await frame();
    const scale = await canvas.evaluate((svg) => {
      const { a, b, c, d } = svg.getScreenCTM();
      return [a, b, c, d];
    });
    const expectWidth = async (width) => {
      await waitForAsync(
        page,
        ({ selector, canvasId, width, scale }) => {
          const panel = document.querySelector(selector);
          const dock = panel?.closest('.editor-sidebar-sections');
          const svg = document.querySelector(`[data-testid="${canvasId}"]`);
          if (!dock || !svg) return false;
          const { a, b, c, d } = svg.getScreenCTM();
          return (
            Math.abs(dock.getBoundingClientRect().width - width) < 1.5 &&
            Math.abs(panel.getBoundingClientRect().width - width) < 2.5 &&
            [a, b, c, d].every((value, i) => Math.abs(value - scale[i]) < 0.001)
          );
        },
        { selector, canvasId, width, scale },
        { timeout: 15000 },
      );
    };
    const drag = async (dx, release = true) => {
      const box = await handle.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + Math.min(80, box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 6 });
      if (release) await page.mouse.up();
      await frame();
    };
    await expectWidth(initial);
    await drag(-48);
    await expectWidth(initial + 48);
    await handle.press('ArrowLeft');
    await expectWidth(initial + 64);
    await handle.press('ArrowRight');
    await expectWidth(initial + 48);
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      await handle.evaluate((element, composition) => {
        element.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, ...composition }),
        );
      }, composition);
      await frame();
      await expectWidth(initial + 48);
    }
    await drag(-40, false);
    await expectWidth(initial + 88);
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }));
    });
    await frame();
    await expectWidth(initial + 88);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expectWidth(initial + 48);
    await button(closeName).click();
    await panel.waitFor({ state: 'hidden' });
    await assertGutter(sidebar, handleName, 'Editor sidebar after plugin close');
    assert.deepEqual(await expansion(), ordinaryExpansion);
    assert.ok(Math.abs((await sidebar.boundingBox()).width - initial - 48) < 1.5);
    await toggle.click();
    assert.equal(await sidebar.isVisible(), false);
    await button(openName).click();
    await panel.waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await expectWidth(initial + 48);
    const maximum = await sidebar.evaluate((element) =>
      Math.min(480, element.parentElement.clientWidth - 172),
    );
    await drag(-1000);
    await expectWidth(maximum);
    assert.ok((await canvas.boundingBox()).width >= 159, `${openName} retains drawing space.`);
    await drag(1000);
    await expectWidth(Math.min(minimum, maximum));
    await handle.dblclick();
    await expectWidth(initial);
    await handle.press('ArrowLeft');
    await handle.press('Home');
    await expectWidth(initial);
    await button(closeName).click();
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(await expansion(), ordinaryExpansion);
  }
  await exercise({
    selector: '.simulation-settings-host:not([hidden])',
    canvasId: 'schematic-canvas',
    sidebar: page.getByTestId('schematic-properties-panel'),
    handleName: 'Resize properties width',
    openName: 'SPICE Simulation',
    closeName: 'Close simulation settings',
    minimum: 280,
  });
  await button('SPICE Simulation').click();
  const spiceSettings = page.getByRole('region', { name: 'Simulation settings', exact: true });
  await spiceSettings.waitFor();
  const schematicSidebar = page.getByTestId('schematic-properties-panel');
  const schematicProperties = schematicSidebar.locator('aside[aria-label="Object properties"]');
  const schematicDisclosure = schematicSidebar.getByRole('button', {
    name: 'Properties',
    exact: true,
  });
  const resistor = page.getByTestId(`symbol-hit-${project.schematic.parts[0].ref}`);
  await resistor.dispatchEvent('dblclick');
  await schematicProperties.waitFor();
  assert.equal(await spiceSettings.isVisible(), true);
  await schematicDisclosure.click();
  await resistor.hover();
  await page.getByTestId('schematic-canvas').press('e');
  await schematicProperties.waitFor();
  assert.equal(await spiceSettings.isVisible(), true);
  await button('Close simulation settings').click();
  await button('Layout').click();
  const layoutCanvas = page.getByTestId('layout-canvas');
  const layoutSidebar = page.getByRole('complementary', { name: 'Layout sidebar', exact: true });
  await layoutCanvas.waitFor();
  await exercise({
    selector: '.layout-analysis-dock:not([hidden])',
    canvasId: 'layout-canvas',
    sidebar: layoutSidebar,
    handleName: 'Resize layout sidebar width',
    openName: 'Layout Thermal',
    closeName: 'Close Layout Thermal',
    minimum: 280,
  });
  const parasitics = layoutSidebar.getByRole('region', { name: 'Layout Parasitics', exact: true });
  const emc = layoutSidebar.getByRole('region', { name: 'EMC Analysis', exact: true });
  const power = layoutSidebar.getByRole('region', { name: 'Power Integrity', exact: true });
  await button('Layout Parasitics').click();
  await parasitics.waitFor();
  await assertTitleHeight(layoutSidebar, parasitics, 'Layout Parasitics');
  assert.equal(await layoutCanvas.getAttribute('data-layout-net-pick'), 'true');
  await button('EMC Analysis').click();
  await emc.waitFor();
  await assertTitleHeight(layoutSidebar, emc, 'EMC Analysis');
  await parasitics.waitFor({ state: 'hidden' });
  assert.equal(await layoutCanvas.getAttribute('data-layout-net-pick'), null);
  const track = project.pcb.tracks[0];
  const at = await layoutCanvas.evaluate((svg, { start, end }) => {
    const midpoint = new DOMPoint((start.x + end.x) / 2, (start.y + end.y) / 2);
    const { x, y } = midpoint.matrixTransform(svg.getScreenCTM());
    return { x, y };
  }, track);
  await page.mouse.dblclick(at.x, at.y);
  await layoutSidebar.getByRole('complementary', { name: 'Layout properties' }).waitFor();
  assert.equal(await emc.isVisible(), true, 'Inspecting a route retains the active EMC panel.');
  await button('Power Integrity').click();
  await power.waitFor();
  await emc.waitFor({ state: 'hidden' });
  await assertTitleHeight(layoutSidebar, power, 'Power Integrity');
  await assertFooterActions(power.locator('footer'), [{ label: 'Run', iconOnly: true }]);
  assert.equal(await power.getByRole('button', { name: 'Run', exact: true }).isDisabled(), true);
  await button('Close Power Integrity').click();
  await power.waitFor({ state: 'hidden' });
  assert.ok(
    await button('Power Integrity').evaluate((element) => document.activeElement === element),
    'Closing Power Integrity restores focus to its toolbar action.',
  );
  await button('Assembly').click();
  const modelSidebar = page.getByRole('complementary', { name: 'Assembly sidebar', exact: true });
  const modelHandle = await assertGutter(modelSidebar, 'Resize assembly properties width', 'Assembly');
  const modelWidth = (await modelSidebar.boundingBox()).width;
  await modelHandle.press('ArrowLeft');
  await frame();
  assert.ok(Math.abs((await modelSidebar.boundingBox()).width - modelWidth - 16) < 1.5);
  await assertGutter(modelSidebar, 'Resize assembly properties width', 'Resized Assembly');
  await modelHandle.press('Home');
  await button('Toggle right sidebar').click();
  assert.equal(await modelSidebar.isVisible(), false, 'Hiding Assembly removes its dock.');
  assert.equal(await modelHandle.isVisible(), false, 'Hiding Assembly removes the gap and grip.');
  await button('Toggle right sidebar').click();
  await assertGutter(modelSidebar, 'Resize assembly properties width', 'Reopened Assembly');
  assert.deepEqual(
    await snapshot(),
    baseline,
    'Resizing never changes native files or Core history.',
  );
  assert.deepEqual(executionRequests, [], 'Resizing and reopening never execute a solver.');
  assert.deepEqual(errors, [], 'The analysis docks remain free of renderer errors.');
  console.log(
    'Editor and analysis sidebars passed: shared title height and resize gutter, compact bottom sections, keyboard and IME guards, retained panel state, resize bounds and rollback, camera scale and native cleanliness.',
  );
} finally {
  await browser.close();
}
