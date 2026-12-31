import { runCanvasAction } from '../../test-support/canvas-menu.mjs';
import { layoutCanvas } from '../support/layout-canvas.mjs';
import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import {
  openDisplayDrawer,
  closeDisplayDrawer,
  assertEditorViewControls,
  assertTabStripDivider,
  assertToolbarSidebarPlacement,
  assertProjectActionReveal,
  selectCanvasMode,
} from '../../test-support/visualization.mjs';
import {
  applySourceEdits,
  canApplySourceEdits,
  readSource,
  readNativeProject,
  readNativeFiles,
  fillNativeProject,
  fillSource,
  selectSourceFile,
} from '../../source-editor-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Full workspace, isolated browser, in-memory service/native bridge. No Electron,
// user profiles, downloads, providers or project writes.
const { createProject, serializeProject, projectNativeFiles, projectFromNativeFiles } =
  await tsImport('../../../lib/project/model.ts', import.meta.url);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { appearanceVariables, defaultAppearance } = await tsImport(
  '../../../lib/appearance.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);
const projects = ['First board', 'Second board'].map((name, index) => {
  const project = createProject();
  project.name = name;
  project.pcb = createEmptyPCB();
  const corners = [
    [0, 0],
    [30, 0],
    [30, 20],
    [0, 20],
  ];
  project.pcb.graphics = corners.map(([x, y], i) => ({
    id: crypto.randomUUID(),
    layer: 'Edge.Cuts',
    width: 0.1,
    start: { x, y },
    end: { x: corners[(i + 1) % 4][0], y: corners[(i + 1) % 4][1] },
  }));
  project.pcb.footprints = ['Part', 'Other'].map((part, i) => ({
    id: crypto.randomUUID(),
    symbolId: null,
    libraryId: `Fixture:${part}`,
    reference: `J${i + 1}`,
    value: part,
    x: 10 + i * 10,
    y: 10,
    rotation: 0,
    side: 'front',
    graphics: [],
    pads: [
      {
        id: crypto.randomUUID(),
        number: '1',
        x: 0,
        y: 0,
        rotation: 0,
        size: { x: 1, y: 1 },
        shape: 'rect',
        type: 'smd',
        netId: null,
      },
    ],
    models: [
      {
        path: 'Fixture.step',
        offset: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        rotation: { x: 0, y: 0, z: 0 },
      },
    ],
  }));
  const native = projectFromNativeFiles(projectNativeFiles(project, `board-${index}.kicad_pro`));
  native.name = name;
  return native;
});
const ids = projects.map(() => crypto.randomUUID());
const focusedLayoutComplete = Symbol('focused-layout-complete');
let recovery = {
  ...defaultAgentPreferences,
  version: 2,
  documents: projects.map((project, i) => ({
    id: ids[i],
    source: serializeProject(project),
    sourceDraft: null,
    dirty: false,
    filename: `board-${i}.kicad_pro`,
    sessions: [{ id: `session-${i}`, messages: [], draft: '' }],
    activeSessionId: `session-${i}`,
  })),
  activeDocumentId: ids[0],
};
const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {EditorView} from '@codemirror/view';
      import {undoDepth, redoDepth} from '@codemirror/commands';
      import Workspace from './components/DesktopWorkspace';
      window.inspectSource = () => {
        const view = EditorView.findFromDOM(document.querySelector('.source-editor-code .cm-editor'));
        return {text:view.state.doc.toString(), selection:view.state.selection.toJSON(),
          undo:undoDepth(view.state), redo:redoDepth(view.state)};
      };
      createRoot(document.getElementById('root')).render(<Workspace/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/object-retention-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'inspect-object-lifecycle',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async ({ path: file }) => {
          const contents = await readFile(file, 'utf8');
          assert.ok(
            contents.includes('renderer.dispose();'),
            'Observe the live renderer disposal path.',
          );
          assert.ok(
            contents.includes('          updateScale.current();'),
            'Observe the current Assembly render callback.',
          );
          return {
            contents: contents
              .replace(
                'host.current.appendChild(renderer.domElement);',
                'window.created++; host.current.appendChild(renderer.domElement);',
              )
              .replace(
                '          updateScale.current();',
                `
              const span = (depth) => {
                const center = orbit.target.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), depth);
                const above = center.clone().add(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion));
                return above.project(camera).y - center.project(camera).y;
              };
              window.cameras[board.id] = {position:camera.position.toArray(), target:orbit.target.toArray(),
                up:camera.up.toArray(), zoom:camera.zoom, type:camera.type, span:span(0), depths:[span(-5), span(5)]};
              window.scenes[board.id] = scene;
          updateScale.current();`,
              )
              .replace('renderer.dispose();', 'window.disposed++; renderer.dispose();'),
            loader: 'tsx',
            resolveDir: path.dirname(file),
          };
        });
      },
    },
  ],
});
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  await page.addInitScript(observeGraphicsContexts);
  page.setDefaultTimeout(15000);
  const errors = [],
    requests = { models: 0, details: 0 };
  const mixedPackages = process.argv.includes('--local-packages');
  const modelReads = [], detailReads = [];
  let rejectNextModel = false;
  let releaseFirstModel, firstModelStarted;
  const firstModelGate = new Promise((resolve) => {
    releaseFirstModel = resolve;
  });
  const firstRequest = new Promise((resolve) => {
    firstModelStarted = resolve;
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.created = 0;
    window.disposed = 0;
    window.cameras = {};
    window.scenes = {};
    window.openpe = {
      titleBarOverlay: false,
      projectDirectory: async () => ({ entries: [], truncated: false }),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      newFile: async () => crypto.randomUUID(),
      releaseFile: async () => {},
      setDirty: async () => {},
      save: async (request) => {
        window.savedProject = JSON.parse(request.source);
        return { name: request.name };
      },
      onCloseRequested: () => () => {},
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') recovery = route.request().postDataJSON();
      return route.fulfill({ json: recovery });
    }
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: defaultAppearance });
    if (url.pathname === '/api/workbench-plugins' && process.argv.includes('--project-actions'))
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/libraries/footprints') {
      requests.details++;
      detailReads.push(url.searchParams.get('id'));
      return route.fulfill({
        json: {
          footprint: ['footprint', '"Part"', ['model', '"Fixture.step"']],
          models: [{ path: 'Fixture.step' }],
        },
      });
    }
    if (url.pathname === '/api/library-model') {
      requests.models++;
      const id = url.searchParams.get('id');
      const local = url.searchParams.get('local');
      modelReads.push([id, local]);
      if (mixedPackages) {
        if (id === 'Fixture:Part' && local) return route.fulfill({ status: 204 });
        if (id === 'Fixture:Other') firstModelStarted(local);
      } else if (requests.models === 1) {
        firstModelStarted(local);
        await firstModelGate;
      }
      if (rejectNextModel) {
        rejectNextModel = false;
        return route.fulfill({ status: 422, json: { error: 'Fixture model unavailable. Retry.' } });
      }
      return route.fulfill({
        json: {
          meshes: [
            {
              attributes: { position: { array: [0, 0, 0, 2, 0, 0, 0, 2, 2] } },
              index: { array: [0, 1, 2] },
            },
          ],
        },
      });
    }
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
  const button = (name) => page.getByRole('button', { name, exact: true });
  const checkbox = (name) => page.getByRole('checkbox', { name, exact: true });
  const partsList = page.getByRole('dialog', { name: 'List', exact: true });
  const selectionFilters = page
    .getByRole('group', { name: 'Selection', exact: true })
    .locator('.editor-display-drawer-body');
  const visualization = page
    .getByRole('group', { name: 'Visualization', exact: true })
    .locator('.editor-display-drawer-body');
  const openSelectionFilters = async () => {
    await openDisplayDrawer(page, 'Selection');
    await selectionFilters.waitFor();
    assert.equal(
      await page.getByRole('dialog', { name: 'Selection', exact: true }).count(),
      0,
      'Selection remains in the retained sidebar.',
    );
  };
  const closeSelectionFilters = async () => {
    await selectionFilters.getByRole('checkbox').first().focus();
    await page.keyboard.press('Escape');
    await selectionFilters.waitFor({ state: 'hidden' });
    assert.equal(
      await button('Selection').evaluate((element) => element === document.activeElement),
      true,
      'Escape restores focus to the Selection trigger.',
    );
  };
  const openVisualization = async (tab) => {
    await openDisplayDrawer(page, 'Visualization');
    await visualization.waitFor();
    if (tab) await visualization.getByRole('tab', { name: tab, exact: true }).click();
    assert.equal(
      await page.getByRole('dialog', { name: 'Visualization', exact: true }).count(),
      0,
      'Visualization remains in the retained display drawer.',
    );
  };
  const closeVisualization = async () => {
    await visualization
      .locator('[role="tab"][aria-selected="true"], input[type="checkbox"]')
      .first()
      .focus();
    await page.keyboard.press('Escape');
    await visualization.waitFor({ state: 'hidden' });
    assert.equal(
      await button('Visualization').evaluate((element) => element === document.activeElement),
      true,
      'Escape restores focus to the Visualization trigger.',
    );
  };
  const inspectSource = () => page.evaluate(() => window.inspectSource());
  const assertToolbarOrder = async (mode) => {
    const toolbar = page.locator('.editor-mode-actions:visible');
    assert.equal(await toolbar.count(), 1, `${mode} has one visible document-action toolbar.`);
    const labels = await toolbar
      .locator('button:visible')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label')));
    const expected = [
      'List',
      'Rules',
      'Draw component',
      'Split editor',
      ...(mode === 'Source' ? [] : ['Toggle right sidebar']),
    ];
    assert.deepEqual(
      labels,
      expected,
      `${mode} keeps Rules between List and the split control.`,
    );
    const rules = page.getByRole('button', { name: 'Rule', exact: true });
    assert.equal(
      await page.getByRole('button', { name: 'Rule', exact: true }).count(),
      1,
      `${mode} has one shared footer rule-count trigger.`,
    );
    assert.equal(await toolbar.getByRole('button', { name: 'Rule', exact: true }).count(), 0);
    assert.equal(await rules.evaluate((element) => !!element.closest('.status-bar')), true);
    assert.equal(await rules.locator('[data-rule-errors], [data-rule-warnings]').count(), 2);
    assert.equal(await rules.getAttribute('aria-haspopup'), 'dialog');
    for (const name of ['Rule', 'Electrical rules (ERC)', 'Design rules (DRC)'])
      assert.equal(
        await page
          .locator('.editor-toolbar:visible')
          .locator(`button[aria-label="${name}"]`)
          .count(),
        0,
        `${mode} has no separate drawing-toolbar rule control.`,
      );
    if (mode === 'Source') assert.equal(labels.includes('Toggle right sidebar'), false);
    else
      await assertToolbarSidebarPlacement(
        page.locator('.editor-drawing-region:visible .editor-toolbar'),
      );
    assert.equal(labels.filter((label) => label === 'List').length, 1);
    assert.equal(labels.filter((label) => label === 'Selection').length, 0);
    assert.equal(labels.filter((label) => label === 'Visualization').length, 0);
    for (const name of ['Selection', 'Visualization']) {
      if (mode === 'Source') {
        assert.equal(await button(name).count(), 0, `Source has no ${name} disclosure.`);
      } else {
        assert.equal(
          await button(name).evaluate((element) => !!element.closest('.editor-display-drawers')),
          true,
          `${mode} keeps ${name} in the bottom display drawers.`,
        );
      }
    }
  };
  const projectButton = (i) =>
    page.locator(`.project-navigation [data-project-id="${ids[i]}"] .project-folder button:visible`);
  const selectProject = (i) => projectButton(i).click();
  const ready = () =>
    page.waitForFunction(() => {
      const preview = document.querySelector('.pcb-model-preview');
      const canvas = preview?.querySelector('.pcb-model-canvas canvas');
      return (
        canvas?.checkVisibility({ visibilityProperty: true }) &&
        !preview.querySelector('.pcb-model-status') &&
        window.graphicsContexts.attached.get(canvas)?.frames > 0
      );
    });
  const camera = () => page.evaluate((id) => window.cameras[id], projects[0].pcb.id);
  const samePose = (actual, expected) => {
    for (const key of ['position', 'target', 'up'])
      actual[key].forEach((value, i) =>
        assert.ok(
          Math.abs(value - expected[key][i]) < 1e-8,
          `Retained camera ${key}[${i}] delta ${value - expected[key][i]}: ${JSON.stringify({ actual, expected })}`,
        ),
      );
  };
  const sameCamera = (actual, expected) => {
    samePose(actual, expected);
    assert.equal(actual.type, expected.type);
    assert.ok(
      Math.abs(actual.zoom - expected.zoom) < 1e-8,
      `Retained camera zoom delta ${actual.zoom - expected.zoom}: ${JSON.stringify({ actual, expected })}`,
    );
    assert.ok(
      Math.abs(actual.span - expected.span) < 1e-8,
      `Retained camera span delta ${actual.span - expected.span}: ${JSON.stringify({ actual, expected })}`,
    );
  };
  const visibilityStyle = (drawer) =>
    drawer
      .locator('.editor-visibility-row')
      .first()
      .evaluate((row) => {
        const style = getComputedStyle(row);
        const swatch = row.querySelector('.editor-visibility-swatch').getBoundingClientRect();
        const eye = row.querySelector('.editor-visibility-toggle').getBoundingClientRect();
        return {
          font: [style.fontFamily, style.fontSize, style.lineHeight],
          row: [style.minHeight, style.borderRadius],
          swatch: [swatch.width, swatch.height],
          eye: [eye.width, eye.height],
        };
      });
  const filterStyle = () =>
    selectionFilters.locator('.editor-filter-grid').evaluate((grid) => {
      const style = getComputedStyle(grid);
      const label = grid.querySelector('label');
      const rowStyle = getComputedStyle(label);
      const inputStyle = getComputedStyle(label.querySelector('input'));
      return {
        columns: style.gridTemplateColumns.split(' ').length,
        grid: [style.columnGap, style.padding, style.fontSize],
        row: [rowStyle.minHeight, rowStyle.gap, rowStyle.lineHeight],
        checkbox: [inputStyle.width, inputStyle.height, inputStyle.margin],
      };
    });
  await page.getByTestId('schematic-canvas').waitFor();
  if (mixedPackages) {
    await page.locator('.pcb-model-canvas canvas').waitFor({ state: 'attached' });
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(
      (entry) => entry.name.includes('library-model?id=Fixture%3AOther'),
    ));
    assert.equal(await firstRequest, '1');
    assert.deepEqual(modelReads, [['Fixture:Part', '1'], ['Fixture:Other', '1']]);
    await button('Assembly').click();
    await ready();
    assert.deepEqual(modelReads, [
      ['Fixture:Part', '1'], ['Fixture:Other', '1'], ['Fixture:Part', null],
    ]);
    assert.equal(await page.locator('.pcb-model-canvas').getAttribute('data-model-instances'), '2');
    assert.deepEqual(errors, []);
    console.log('Opening skips online reads, prepares subsequent local models and resumes missing models on reveal.');
    throw focusedLayoutComplete;
  }
  const assertDrawingLabels = async (root) => {
    const tabs = root.getByRole('tablist', { name: 'Component drawing type' });
    const names = await tabs.locator('.reveal-button-label').evaluateAll((labels) =>
      labels.map((label) => {
        const text = label.firstElementChild;
        const box = text.getBoundingClientRect();
        const bar = label.closest('header').getBoundingClientRect();
        const visible =
          getComputedStyle(label).opacity === '1' &&
          text.clientWidth > 0 &&
          text.scrollWidth <= text.clientWidth + 1 &&
          box.left >= bar.left &&
          box.right <= bar.right;
        return visible ? text.textContent : null;
      }),
    );
    assert.deepEqual(names, ['Symbol', 'Footprint', 'Model']);
  };
  const assertGridValue = async (trigger, expected) => {
    const value = await trigger.getAttribute('aria-description');
    if (expected !== undefined) assert.equal(value, expected);
    assert.match(value, /^(?:Off|\d+(?:\.\d+)? mm)$/);
    const label = trigger.locator('.select-value');
    assert.equal(await label.innerText(), value);
    assert.ok(await label.evaluate((node) => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1));
    return value;
  };
  if (process.argv.includes('--drawing-split')) {
    await page.setViewportSize({ width: 1500, height: 850 });
    await button('Draw component').click();
    const drawing = page.getByRole('region', { name: 'Draw component', exact: true });
    const pane = (side) => drawing.locator(`[data-side="${side}"]`);
    const tab = (side, name) => pane(side).getByRole('tab', { name, exact: true });
    const sidebar = (side) => pane(side).getByRole('button', { name: 'Toggle right sidebar' });
    const divider = drawing.getByRole('separator', { name: 'Resize editor panes' });
    const name = drawing.getByRole('textbox', { name: 'Component name' });
    const splitButton = drawing.getByRole('button', { name: 'Split editor', exact: true });
    const assertNameOrder = async () => {
      const field = await name.locator('..').boundingBox();
      const add = await drawing.getByRole('button', { name: 'New drawing' }).boundingBox();
      const save = await drawing.getByRole('button', { name: 'Save project' }).boundingBox();
      assert.equal(add.x - field.x - field.width, 8);
      assert.equal(save.x - add.x - add.width, 4);
    };
    await name.fill('SplitDraft');
    await assertNameOrder();
    for (const event of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
      await splitButton.dispatchEvent('keydown', { key: 'Enter', ...event });
      await name.dispatchEvent('keydown', { key: '\\', code: 'Backslash', ctrlKey: true, ...event });
      assert.equal(await divider.count(), 0);
    }
    await splitButton.click();
    await divider.waitFor();
    await assertNameOrder();
    assert.equal(await tab('left', 'Symbol').getAttribute('aria-selected'), 'true');
    assert.equal(await tab('right', 'Footprint').getAttribute('aria-selected'), 'true');
    const assertPaneGrid = async (side, kind) => {
      await assertDrawingLabels(pane(side));
      const footer = pane(side).locator('footer.status-bar:visible');
      const label = { name: `${kind} grid`, exact: true };
      const trigger = footer.getByRole('combobox', label);
      await assertGridValue(trigger, '0.5 mm');
      await trigger.click();
      const menu = page.getByRole('listbox', label);
      await menu.waitFor();
      const bar = await footer.boundingBox();
      const control = await trigger.boundingBox();
      const popup = await menu.boundingBox();
      assert.ok(Math.abs(bar.x + bar.width - control.x - control.width - 4) <= 1);
      assert.ok(popup.x >= bar.x && popup.x + popup.width <= bar.x + bar.width);
      assert.ok(Math.abs(popup.y + popup.height + 8 - bar.y) <= 1);
      await trigger.press('Escape');
    };
    await assertPaneGrid('left', 'Symbol');
    await assertPaneGrid('right', 'Footprint');
    const start = (await divider.boundingBox()).x;
    await divider.press('ArrowRight');
    assert.equal((await divider.boundingBox()).x, start + 16);
    await divider.press('End');
    await assertDrawingLabels(pane('right'));
    await page.evaluate(() => document.documentElement.style.setProperty('--font-step', '4px'));
    await page.screenshot({ path: `${uiOutput}/drawing-split-large-text.png`, animations: 'disabled' });
    await assertDrawingLabels(pane('right'));
    await page.evaluate(() => document.documentElement.style.removeProperty('--font-step'));
    await divider.press('Home');
    await sidebar('left').click();
    assert.equal(await sidebar('left').getAttribute('aria-pressed'), 'true');
    assert.equal(await sidebar('right').getAttribute('aria-pressed'), 'false');
    await sidebar('left').press('Control+Shift+b');
    assert.equal(await sidebar('left').getAttribute('aria-pressed'), 'false');
    const pin = drawing.locator('[data-drawing-kind="pin"]');
    const pad = drawing.locator('[data-drawing-kind="pad"]');
    for (const [side, tool, canvas] of [
      ['left', 'Pin', 'Symbol'], ['right', 'Pad', 'Footprint'],
    ]) {
      await pane(side).getByRole('button', { name: tool, exact: true }).click();
      await pane(side).locator(`svg[aria-label="${canvas} drawing canvas"]`).click();
    }
    assert.equal(await pin.count(), 1);
    assert.equal(await pad.count(), 1);
    await page.screenshot({ path: `${uiOutput}/drawing-split.png`, animations: 'disabled' });
    await tab('right', 'Symbol').click();
    assert.equal(await tab('left', 'Footprint').getAttribute('aria-selected'), 'true');
    await pane('right').getByRole('button', { name: 'Undo drawing' }).click();
    assert.equal(await pin.count(), 0);
    assert.equal(await pad.count(), 1);
    await tab('right', 'Model').click();
    await pane('right').locator('canvas[aria-label="3D model preview"]').waitFor();
    assert.equal(await name.inputValue(), 'SplitDraft');
    await page.setViewportSize({ width: 1120, height: 800 });
    await assertDrawingLabels(pane('left'));
    await assertPaneGrid('right', 'Model');
    await page.screenshot({ path: `${uiOutput}/drawing-split-compact.png`, animations: 'disabled' });
    await button('Close right pane').click();
    assert.equal(await divider.count(), 0);
    assert.equal(await pad.count(), 1);
    await tab('left', 'Footprint').press('Control+Backslash');
    await divider.waitFor();
    await tab('right', 'Symbol').press('Control+Backslash');
    assert.equal(await divider.count(), 0);
    assert.equal(await pad.count(), 1);
    assert.equal(await name.inputValue(), 'SplitDraft');
    assert.deepEqual(errors, []);
    console.log('PASS: component split, draft editing, undo, resizing, sidebar, tab swaps and shortcuts.');
    throw focusedLayoutComplete;
  }
  if (process.argv.includes('--mode-tabs')) {
    const customDarkAppearance = structuredClone(defaultAppearance);
    customDarkAppearance.profiles.shared.background = '#202020';
    customDarkAppearance.profiles.shared.foreground = '#f0f0f0';
    const editorModes = page.getByRole('group', { name: 'Editor view', exact: true });
    const bar = page.locator('.editor > .editor-mode-bar:visible');
    const drawing = page.getByRole('region', { name: 'Draw component', exact: true });
    const drawingHeader = drawing.locator('header.editor-mode-bar');
    const modeColors = (header, selected) =>
      header.evaluate((element, selector) => {
        const tab = element.querySelector(selector);
        return [
          getComputedStyle(element).backgroundColor,
          getComputedStyle(element).borderBottomColor,
          getComputedStyle(tab).backgroundColor,
          getComputedStyle(tab).color,
        ];
      }, selected);
    await page.setViewportSize({ width: 1120, height: 800 });
    for (const [theme, appearance] of [
      ['dark', customDarkAppearance],
      ['light', defaultAppearance],
      ['dark', defaultAppearance],
    ]) {
      await page.evaluate(
        ({ theme, variables }) => {
          const root = document.documentElement;
          root.removeAttribute('style');
          root.dataset.theme = theme;
          for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
        },
        { theme, variables: appearanceVariables(appearance, theme) },
      );
      const tabPositions = () =>
        editorModes.getByRole('button').evaluateAll((buttons) =>
          buttons.map((button) => {
            const { x, width } = button.getBoundingClientRect();
            return [x - button.parentElement.getBoundingClientRect().x, width];
          }),
        );
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const positions = await tabPositions();
      for (const mode of ['Layout', 'Schematic', 'Assembly', 'Source']) {
        await editorModes.getByRole('button', { name: mode, exact: true }).press('Enter');
        await assertEditorViewControls(page, mode);
        assert.deepEqual(await tabPositions(), positions, 'Switching views keeps all labels fixed.');
        await assertTabStripDivider(bar);
      }
      await bar.screenshot({ path: `${uiOutput}/editor-views-${theme}.png`, animations: 'disabled' });
      const projectColors = await modeColors(bar, '[aria-pressed="true"]');
      await button('Draw component').click();
      const symbolTab = drawing.getByRole('tab', { name: 'Symbol', selected: true });
      await symbolTab.waitFor();
      assert.deepEqual(await modeColors(drawingHeader, '[aria-selected="true"]'), projectColors);
      await assertTabStripDivider(drawingHeader);
      assert.deepEqual(
        await drawingHeader.locator('.editor-mode-actions button').evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
        ['New drawing', 'Save project', 'Place drawing', 'Draw component', 'Split editor', 'Toggle right sidebar'],
      );
      for (const [label, icon] of [
        ['Import drawing', 'import-drawing'],
        ['Pin', 'symbol-pin'],
        ['Place drawing', 'place-drawing'],
      ]) {
        const glyph = drawing.getByRole('button', { name: label, exact: true }).locator(`svg.lucide-${icon}`);
        assert.ok(await glyph.isVisible(), `${label} uses its toolbar icon.`);
      }
      await symbolTab.press('Escape');
      await drawing.waitFor({ state: 'hidden' });
      await page.mouse.move(0, 0);
      await editorModes.getByRole('button', { name: 'Source', pressed: true }).focus();
      assert.equal(await button('Draw component').getAttribute('aria-pressed'), 'false');
    }

    await editorModes.getByRole('button', { name: 'Layout', exact: true }).click();
    await button('Draw component').click();
    await drawing.getByRole('tab', { name: 'Footprint', selected: true }).waitFor();
    const name = drawing.getByRole('textbox', { name: 'Component name', exact: true });
    assert.equal(await name.getAttribute('placeholder'), 'Comp1');
    await name.fill('PlacementNavigation');
    await drawing.getByRole('button', { name: 'Pad', exact: true }).click();
    await drawing.locator('svg[aria-label="Footprint drawing canvas"]').click();
    await drawing.locator('summary[aria-label="Placement"]').click();
    await drawing.getByLabel('Placement X', { exact: true }).fill('15');
    await drawing.getByLabel('Placement Y', { exact: true }).fill('5');
    await drawing.locator('summary[aria-label="Placement"]').click();
    await button('Draw component').click();
    await drawing.waitFor({ state: 'hidden' });
    await button('Draw component').click();
    await name.waitFor();
    assert.equal(await name.inputValue(), 'PlacementNavigation');
    await drawing.getByRole('button', { name: 'New drawing', exact: true }).click();
    await page.getByRole('dialog', { name: 'Start a new drawing?' }).getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await name.inputValue(), 'PlacementNavigation');
    await drawing.getByRole('button', { name: 'Save project', exact: true }).click();
    await page.waitForFunction(() => !!window.savedProject);
    const savedProject = await page.evaluate(() => window.savedProject);
    assert.equal(savedProject.pcb.footprints.filter(
      (footprint) => footprint.libraryId === 'OpenPE:PlacementNavigation',
    ).length, 1, 'File Save includes the retained drawing.');
    assert.equal(await drawing.getByRole('tab', { name: 'Footprint', selected: true }).isVisible(), true);
    await drawing.getByRole('button', { name: 'Place drawing', exact: true }).click();
    const placementError = drawing.getByRole('alert').filter({
      has: drawing.getByRole('button', { name: 'Dismiss error', exact: true }),
    });
    await Promise.race([drawing.waitFor({ state: 'hidden' }), placementError.waitFor()]);
    assert.deepEqual(await placementError.allTextContents(), []);
    await editorModes.getByRole('button', { name: 'Schematic', pressed: true }).waitFor();
    await page.getByTestId('schematic-canvas').waitFor();
    await editorModes.getByRole('button', { name: 'Source', exact: true }).click();
    const placed = (await readNativeProject(page)).pcb.footprints.filter(
      (footprint) => footprint.libraryId === 'OpenPE:PlacementNavigation',
    );
    assert.equal(placed.length, 1, 'Save followed by Place creates one footprint.');
    assert.equal(placed[0].pads.length, 1, 'The footprint is committed before returning to Schematic.');
    assert.deepEqual(errors, []);
    console.log('PASS: project and drawing tabs share colors and dividers; placement returns to Schematic.');
    throw focusedLayoutComplete;
  }
  const assertGridLabels = async (menu) => {
    const clipped = await menu
      .locator('.select-option strong')
      .evaluateAll((labels) =>
        labels
          .filter((label) => label.scrollWidth > label.clientWidth)
          .map((label) => label.textContent),
      );
    assert.deepEqual(clipped, [], 'Every grid option shows its full number and unit.');
  };
  if (process.argv.includes('--project-actions')) {
    const pluginAndGridPosition = async (view) => {
      const tools = body.getByRole('group', { name: `${view} tools`, exact: true });
      const plugin = tools
        .getByRole('group', { name: 'Plugins', exact: true })
        .getByRole('button')
        .last();
      const grid = body.getByRole('combobox', { name: 'Grid density', exact: true });
      await Promise.all([plugin.waitFor(), grid.waitFor()]);
      await tools.evaluate((row) => { row.scrollLeft = row.scrollWidth; });
      await grid.evaluate((button) => {
        const footer = button.closest('footer');
        footer.scrollLeft = footer.scrollWidth;
      });
      const [pluginBox, gridBox] = await Promise.all([plugin.boundingBox(), grid.boundingBox()]);
      const right = gridBox.x + gridBox.width;
      assert.ok(
        Math.abs(pluginBox.x + pluginBox.width - right) <= 1,
        `${view} plugin right ${pluginBox.x + pluginBox.width} differs from Grid right ${right}.`,
      );
      return { right, pluginTop: pluginBox.y };
    };
    const assertStablePluginPosition = async (view, previous) => {
      const current = await pluginAndGridPosition(view);
      assert.ok(Math.abs(current.right - previous.right) <= 1, `${view} right edge stays fixed.`);
      assert.ok(
        Math.abs(current.pluginTop - previous.pluginTop) <= 1,
        `${view} plugin row stays fixed.`,
      );
    };
    const draw = page.getByRole('button', { name: 'Draw component', exact: true });
    const drawing = page.getByRole('region', { name: 'Draw component', exact: true });
    const editor = page.locator('.editor:visible');
    const body = editor.locator(':scope > .editor-body');
    const host = editor.locator(':scope > .component-drawing-host');
    const assertHistoryAlignment = async (toolbar, expected) => {
      const history = toolbar.getByRole('group', { name: 'History', exact: true });
      const placement = await history.evaluate((group) => {
        const row = group.parentElement;
        const previous = [...group.previousElementSibling.querySelectorAll('button')].at(-1);
        const previousBounds = previous.getBoundingClientRect();
        const first = group.getBoundingClientRect();
        const rowStart =
          row.getBoundingClientRect().left + parseFloat(getComputedStyle(row).paddingLeft);
        const controls = [...group.querySelectorAll('button')];
        const bounds = controls.map((control) => control.getBoundingClientRect());
        return {
          actions: controls.map((control) => control.getAttribute('aria-label')),
          gap:
            first.left -
            (Math.abs(first.y - previousBounds.y) <= 1 ? previousBounds.right : rowStart),
          rowOffset: Math.max(...bounds.map((control) => Math.abs(control.y - bounds[0].y))),
        };
      });
      assert.deepEqual(placement.actions, expected);
      assert.ok(
        placement.rowOffset <= 1 && placement.gap >= -1 && placement.gap <= 17,
        JSON.stringify(placement),
      );
    };
    const dockPalette = (dock) =>
      dock.evaluate((element) => {
        const drawer = element.querySelector('.editor-properties-drawer');
        return [
          ...['properties', 'visualization'].flatMap((name) => {
            const header = element.querySelector(`.editor-${name}-drawer > .editor-dock-header`);
            return [
              getComputedStyle(header).backgroundColor,
              getComputedStyle(header).color,
              getComputedStyle(header.querySelector('.editor-display-disclosure > svg')).color,
            ];
          }),
          ...['--field-surface', '--field-border'].map((key) =>
            getComputedStyle(drawer).getPropertyValue(key),
          ),
        ];
      });
    await page.evaluate(() => {
      document.addEventListener('transitionstart', (event) => {
        const host = event.target;
        if (event.propertyName !== 'opacity' || !host.matches('.component-drawing-host')) return;
        const editor = host.parentElement;
        const direction = editor.dataset.drawingTransition;
        window.drawingMotion.push(direction);
        if (window.captureDrawingFade) {
          const reveal = host.getAnimations().find((a) => a.transitionProperty === 'opacity');
          reveal.pause();
          reveal.currentTime = reveal.effect.getTiming().duration / 2;
          window.drawingFade = reveal;
        }
      });
    });
    const checkFade = async (direction) => {
      await page.waitForFunction(() => window.drawingFade?.playState === 'paused');
      const { width } = await host.boundingBox();
      const opacity = await host.evaluate((element) => Number(getComputedStyle(element).opacity));
      assert.ok(opacity > 0 && opacity < 1);
      assert.ok(Math.abs((await body.boundingBox()).width - width) < 1);
      await page.screenshot({ path: `${uiOutput}/workspace-drawing-${direction}.png` });
      await page.evaluate(() => {
        window.drawingFade.play();
        window.drawingFade = null;
      });
    };
    releaseFirstModel();
    for (const [view, tab, theme, width] of [
      ['Schematic', 'Symbol', 'light', 1280],
      ['Layout', 'Footprint', 'dark', 1120],
      ['Assembly', 'Model', 'dark', 1280],
    ]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(
        ({ theme, capture }) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.motion = 'full';
          window.drawingMotion = [];
          window.captureDrawingFade = capture;
        },
        { theme, capture: view === 'Layout' },
      );
      await button(view).click();
      const tools = page.getByRole('group', { name: `${view} tools`, exact: true });
      await tools.waitFor();
      await page.waitForFunction(() => {
        const label = document.querySelector('.header-project-close .reveal-button-label');
        return label && label.getBoundingClientRect().width < 1;
      });
      await assertEditorViewControls(page, view);
      await assertToolbarSidebarPlacement(tools);
      if (view !== 'Assembly') {
        const pluginGroup = tools.getByRole('group', { name: 'Plugins', exact: true });
        await pluginGroup.waitFor();
        await tools.evaluate((row) => { row.scrollLeft = row.scrollWidth; });
        const pluginPlacement = await pluginGroup.evaluate((element) => ({
          previous: element.previousElementSibling?.lastElementChild?.getAttribute('aria-label'),
          last: !element.nextElementSibling,
          inset:
            element.parentElement.getBoundingClientRect().right -
            element.getBoundingClientRect().right,
        }));
        assert.deepEqual(pluginPlacement, { previous: 'History', last: true, inset: 4 });
        await pluginAndGridPosition(view);
      }
      await assertHistoryAlignment(tools, ['Revert project to last save', 'Undo', 'Redo']);
      const mainDockLocator = body.getByRole('complementary', {
        name: `${view} sidebar`,
        exact: true,
      });
      const mainResizeLabel = {
        Schematic: 'Resize properties width',
        Layout: 'Resize layout sidebar width',
        Assembly: 'Resize assembly properties width',
      }[view];
      const mainResize = body.getByRole('button', { name: mainResizeLabel, exact: true });
      const defaultDock = await mainDockLocator.boundingBox();
      await mainResize.press('ArrowLeft');
      const mainDock = await mainDockLocator.boundingBox();
      assert.ok(Math.abs(mainDock.width - defaultDock.width - 16) < 1);
      const mainFooter = await body
        .locator('footer[aria-label="Editor status"]:visible')
        .boundingBox();
      const scaleSelector = view === 'Assembly' ? '.model-spatial-scale' : '.canvas-planar-scale';
      const projectScale = body.locator(`${scaleSelector}:visible`);
      await projectScale.waitFor();
      const projectScaleBox = await projectScale.boundingBox();
      const mainGrid = body.getByRole('combobox', { name: 'Grid density', exact: true });
      await assertGridValue(mainGrid, '0.5 mm');
      await mainGrid.press('Enter');
      const mainGridMenu = page.getByRole('listbox', { name: 'Grid density', exact: true });
      await mainGridMenu.getByRole('option', { name: '1 mm', exact: true }).click();
      const restoreTestAppearance = () =>
        page.evaluate(
          ({ theme, motion }) => Object.assign(document.documentElement.dataset, { theme, motion }),
          { theme, motion: view === 'Assembly' ? 'reduced' : 'full' },
        );
      await page.waitForFunction(() => document.documentElement.dataset.motion === 'system');
      await restoreTestAppearance();
      if (view !== 'Assembly') await assertProjectActionReveal(page, theme, uiOutput);
      const projectPalette = await dockPalette(mainDockLocator);
      const anchors = ['Draw component', 'Split editor', 'Toggle right sidebar'];
      const mainIcon = await page
        .locator('.editor-view-switch:visible > button > svg')
        .first()
        .boundingBox();
      const positions = await Promise.all(anchors.map((name) => button(name).boundingBox()));
      if (view === 'Schematic') await draw.press('Enter');
      else await draw.click();
      const selected = drawing.getByRole('tab', { name: tab, exact: true, selected: true });
      await selected.waitFor();
      assert.equal(await draw.getAttribute('aria-pressed'), 'true');
      assert.equal(await draw.getAttribute('title'), 'Edit project');
      assert.equal(await draw.locator('svg.lucide-pencil-ruler').count(), 1);
      assert.equal(
        await host.getByRole('region', { name: 'Draw component', exact: true }).count(),
        1,
      );
      assert.equal(await page.locator('dialog[open]').count(), 0);
      assert.equal(await page.locator('.chat-panel:visible').count(), 1);
      assert.equal(await selected.evaluate((element) => element === document.activeElement), true);
      assert.equal(await drawing.locator('header h2').count(), 0);
      assert.equal(await drawing.locator('header .lucide-pencil-ruler').count(), 1);
      for (const [i, name] of anchors.entries()) {
        const bounds = await drawing.getByRole('button', { name, exact: true }).boundingBox();
        assert.ok(Math.abs(bounds.x - positions[i].x) <= 1 && Math.abs(bounds.y - positions[i].y) <= 1,
          name + ' stays aligned across the project and component editors.');
      }
      if (view === 'Layout') await checkFade('opening');
      await page.waitForFunction(() => {
        const host = document.querySelector('.component-drawing-host');
        return host && !host.parentElement.hasAttribute('data-drawing-transition');
      });
      assert.equal(await body.isVisible(), false);
      assert.equal(await host.evaluate((node) => getComputedStyle(node).clipPath), 'none');
      assert.deepEqual(
        await page.evaluate(() => window.drawingMotion),
        view === 'Assembly' ? [] : ['opening'],
      );
      const drawingTools = drawing.getByRole('group', {
        name: tab === 'Model' ? '3D model tools' : 'Drawing tools',
        exact: true,
      });
      await assertHistoryAlignment(drawingTools, [
        'Revert project to last save',
        'Undo drawing',
        'Redo drawing',
      ]);
      await page.mouse.move(0, 0);
      await assertDrawingLabels(drawing);
      const firstIcon = await drawing.locator('[data-drawing-tab="symbol"] > svg').boundingBox();
      assert.deepEqual(firstIcon, mainIcon, 'Component and main tabs share icon size and position.');
      const returnStyle = await draw.evaluate(async (element) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--profile-accent)';
        element.append(probe);
        const green = getComputedStyle(probe).color;
        probe.remove();
        await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
        const style = getComputedStyle(element);
        return { green: style.color === green, background: style.backgroundColor };
      });
      assert.equal(returnStyle.green, true);
      assert.notEqual(returnStyle.background, 'rgba(0, 0, 0, 0)');
      const dock = drawing.getByRole('complementary');
      assert.deepEqual(await dockPalette(dock), projectPalette, `${tab} shares the ${view} palette.`);
      const footer = drawing.locator('footer[aria-label="Editor status"]');
      const [dockBox, footerBox] = await Promise.all([dock.boundingBox(), footer.boundingBox()]);
      const drawingScale = drawing.locator(scaleSelector);
      const readout = footer.locator(':scope > .status-center .status-coordinate');
      const grid = footer.locator(':scope > .status-trailing .grid-density');
      const [readoutBox, gridBox] = await Promise.all([readout.boundingBox(), grid.boundingBox()]);
      assert.ok(
        Math.abs(readoutBox.x + readoutBox.width / 2 - footerBox.x - footerBox.width / 2) < 1,
      );
      assert.ok(Math.abs(footerBox.x + footerBox.width - gridBox.x - gridBox.width - 4) < 1);
      assert.equal(await grid.locator('svg.lucide-grid3x3').count(), 1);
      const drawingGrid = grid.getByRole('combobox', { name: `${tab} grid`, exact: true });
      await assertGridValue(drawingGrid, '1 mm');
      const drawingGridMenu = page.getByRole('listbox', { name: `${tab} grid`, exact: true });
      for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
        await drawingGrid.dispatchEvent('keydown', { key: 'Enter', ...event });
        assert.equal(await drawingGrid.getAttribute('aria-expanded'), 'false');
      }
      await drawingGrid.press('Enter');
      await drawingGridMenu.waitFor();
      await assertGridLabels(drawingGridMenu);
      if (view === 'Layout') {
        await drawingGridMenu.screenshot({ path: `${uiOutput}/drawing-grid-layout.png` });
      }
      await drawingGrid.press('Escape');
      assert.equal(
        await drawingGrid.evaluate((element) => element === document.activeElement),
        true,
      );
      await drawingGrid.press('Enter');
      await drawingGridMenu.getByRole('option', { name: 'Off', exact: true }).click();
      await assertGridValue(drawingGrid, 'Off');
      assert.equal(await drawingScale.isVisible(), true);
      if (tab !== 'Model') {
        assert.equal(
          await drawing.locator('[data-drawing-background]').getAttribute('fill'),
          'transparent',
        );
      }
      await drawingGrid.press('Enter');
      const newSpacing = tab === 'Footprint' ? '0.2 mm' : '2 mm';
      await drawingGridMenu.getByRole('option', { name: newSpacing, exact: true }).click();
      await assertGridValue(drawingGrid, newSpacing);
      await page.waitForFunction(() => document.documentElement.dataset.motion === 'system');
      await restoreTestAppearance();
      const initialReadout = await readout.textContent();
      const canvas = drawing.locator(
        'svg[aria-label$="drawing canvas"], canvas[aria-label="3D model preview"]',
      );
      await canvas.waitFor();
      await drawingScale.waitFor();
      const alignedScale = async () => {
        const bounds = await drawingScale.boundingBox();
        assert.ok(Math.abs(bounds.x - projectScaleBox.x) < 1, `${tab} scale shares the left edge.`);
        assert.ok(
          Math.abs(bounds.y + bounds.height - projectScaleBox.y - projectScaleBox.height) < 1,
          `${tab} scale sits at the same height as ${view}.`,
        );
      };
      await alignedScale();
      const scaleValue = tab === 'Model' ? drawingScale.locator('.model-scale-value') : drawingScale;
      const originalScale = Number.parseFloat(await scaleValue.textContent());
      for (let step = 0; step < 3; step++) await canvas.press('=');
      assert.ok(
        Number.parseFloat(await scaleValue.textContent()) < originalScale,
        `${tab} scale updates with zoom.`,
      );
      if (tab !== 'Model') {
        const pixelsPerMm = await canvas.evaluate((svg) => svg.getScreenCTM().a);
        const millimetres = Number.parseFloat(await scaleValue.textContent());
        const line = await drawingScale.locator('.canvas-planar-scale-line').boundingBox();
        assert.ok(Math.abs(line.width - millimetres * pixelsPerMm) < 1);
      } else {
        const zAxis = drawingScale.locator('.model-scale-axis-2 line');
        await drawing.getByRole('button', { name: 'Top view', exact: true }).click();
        assert.ok(Math.abs(Number(await zAxis.getAttribute('y2'))) < 0.01);
        await drawing.getByRole('button', { name: 'Isometric view', exact: true }).click();
        assert.ok(Math.abs(Number(await zAxis.getAttribute('y2'))) > 1);
      }
      await alignedScale();
      for (let step = 0; step < 3; step++) await canvas.press('-');
      const canvasBox = await canvas.boundingBox();
      await page.mouse.move(
        canvasBox.x + canvasBox.width * 0.6,
        canvasBox.y + canvasBox.height * 0.58,
      );
      await page.waitForFunction(
        (before) =>
          document.querySelector('.component-drawing-host .status-coordinate')?.textContent !==
          before,
        initialReadout,
      );
      assert.match(await readout.textContent(), /X -?\d+\.\d{2} Y -?\d+\.\d{2} mm/);
      const apply = drawing.locator('.editor-mode-actions button[aria-label="Place drawing"]');
      assert.equal(
        await apply.locator('xpath=following-sibling::button[1]').getAttribute('aria-label'),
        'Draw component',
      );
      const actions = drawing.locator('.editor-mode-actions');
      const name = actions.getByRole('textbox', { name: 'Component name', exact: true });
      assert.equal(await name.getAttribute('aria-description'), null);
      assert.equal(await name.getAttribute('placeholder'), 'Comp1');
      assert.equal(await dock.getByRole('textbox', { name: 'Component name', exact: true }).count(), 0);
      const assertActionWidth = async () => {
        const [headerActions, sidebar] = await Promise.all([actions.boundingBox(), dock.boundingBox()]);
        assert.ok(Math.abs(headerActions.width - sidebar.width) < 1, `${tab} actions match the dock width.`);
        assert.ok(Math.abs(headerActions.x - sidebar.x) <= 1, `${tab} actions align to the dock.`);
      };
      await assertActionWidth();
      assert.equal(await dock.getByRole('button', { name: 'Drawing', exact: true }).count(), 0);
      assert.equal(
        await dock.getByRole('button', { name: 'Properties', exact: true }).isVisible(),
        true,
      );
      assert.ok(
        Math.abs(footerBox.y - mainFooter.y) < 1,
        `${tab} footer starts at the main footer height.`,
      );
      assert.ok(Math.abs(footerBox.height - mainFooter.height) < 1);
      assert.ok(
        Math.abs(footerBox.y + footerBox.height - dockBox.y - dockBox.height) <= 1,
        `${tab} footer ends at the dock's bottom frame.`,
      );
      assert.ok(
        Math.abs(dockBox.x - mainDock.x) < 1 && Math.abs(dockBox.y - mainDock.y) < 1,
        `${tab} Properties matches the main dock: ${JSON.stringify({ dockBox, mainDock })}`,
      );
      assert.ok(Math.abs(dockBox.x - footerBox.x - footerBox.width - 9) <= 1);
      const drawingResize = drawing.getByRole('button', {
        name: 'Resize drawing properties width',
        exact: true,
      });
      const grip = await drawingResize.boundingBox();
      assert.equal(grip.width, 8);
      await drawingResize.dispatchEvent('keydown', { key: 'ArrowLeft', isComposing: true });
      assert.equal((await dock.boundingBox()).width, dockBox.width);
      const startX = grip.x + grip.width / 2;
      const startY = grip.y + grip.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX - 24, startY, { steps: 4 });
      const draggedDock = await dock.boundingBox();
      assert.ok(Math.abs(draggedDock.width - dockBox.width - 24) < 1);
      await assertActionWidth();
      assert.ok(
        Math.abs(draggedDock.x - (await footer.boundingBox()).width - footerBox.x - 9) <= 1,
      );
      await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal((await dock.boundingBox()).width, dockBox.width);
      await drawingResize.press('ArrowRight');
      const resizedFooter = await footer.boundingBox();
      const resizedDock = await dock.boundingBox();
      assert.ok(Math.abs(resizedDock.width - dockBox.width + 16) < 1);
      await assertActionWidth();
      const toggleDock = drawing.getByRole('button', { name: 'Toggle right sidebar', exact: true });
      const workspace = drawing.locator('[data-properties-visible]');
      const toggleDockWithMotion = () =>
        toggleDock.evaluate(async (button) => {
          const workspace = button.closest('section').querySelector('[data-properties-visible]');
          const region = workspace.querySelector('.editor-drawing-region');
          const dock = workspace.querySelector('aside');
          const width = () => region.clientWidth;
          const start = width();
          button.click();
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const transition = workspace
            .getAnimations()
            .find((animation) => animation.transitionProperty === '--drawing-dock-progress');
          if (!transition) return { duration: 0, start, end: width() };
          transition.pause();
          const duration = transition.effect.getTiming().duration;
          transition.currentTime = duration / 2;
          const middle = width();
          const gap = dock.getBoundingClientRect().left - region.getBoundingClientRect().right;
          transition.finish();
          await transition.finished;
          return { duration, start, middle, end: width(), gap };
        });
      const openingMotion = view === 'Assembly' ? 0 : 180;
      const closing = await toggleDockWithMotion();
      assert.equal(closing.duration, openingMotion);
      if (closing.duration) {
        assert.ok(closing.start < closing.middle && closing.middle < closing.end);
        assert.ok(Math.abs(closing.gap - 8) < 1);
      }
      assert.equal(await toggleDock.getAttribute('aria-pressed'), 'false');
      assert.equal(await dock.isVisible(), false);
      assert.ok((await footer.boundingBox()).width > resizedFooter.width);
      const opening = await toggleDockWithMotion();
      assert.equal(opening.duration, openingMotion);
      if (opening.duration) {
        assert.ok(opening.start > opening.middle && opening.middle > opening.end);
        assert.ok(Math.abs(opening.gap - 8) < 1);
      }
      assert.equal(await dock.isVisible(), true);
      const adjacent = view === 'Layout' ? 'Symbol' : 'Footprint';
      const key = view === 'Schematic' ? 'ArrowRight' : 'ArrowLeft';
      const opposite = key === 'ArrowRight' ? 'ArrowLeft' : 'ArrowRight';
      await selected.press(key);
      const adjacentTab = drawing.getByRole('tab', { name: adjacent, exact: true, selected: true });
      await adjacentTab.waitFor();
      assert.equal(await draw.getAttribute('title'), 'Edit project');
      assert.equal(await draw.locator('svg.lucide-pencil-ruler').count(), 1);
      const fade = drawing.locator('[data-drawing-tab-fade]');
      assert.equal(
        await fade.evaluate((element) => getComputedStyle(element).animationDuration),
        openingMotion ? '0.18s' : '0s',
      );
      await adjacentTab.press(opposite);
      await selected.waitFor();
      assert.equal(await workspace.getAttribute('data-properties-visible'), 'true');
      assert.equal((await dock.boundingBox()).width, resizedDock.width);
      if (view !== 'Assembly') {
        await page.waitForFunction(() => {
          const svg = document.querySelector(
            '.component-drawing-host svg[aria-label$="drawing canvas"]',
          );
          const { width, height } = svg.getBoundingClientRect();
          return (
            Math.abs(svg.viewBox.baseVal.width / svg.viewBox.baseVal.height - width / height) <
            0.001
          );
        });
      }
      await page.screenshot({
        path: `${uiOutput}/workspace-drawing-${tab.toLowerCase()}.png`,
        animations: 'disabled',
      });
      if (view === 'Schematic') await selected.press('Escape');
      else await draw.click();
      if (view === 'Layout') await checkFade('closing');
      await host.waitFor({ state: 'detached' });
      await tools.waitFor();
      await assertGridValue(mainGrid, newSpacing);
      assert.ok(Math.abs((await mainDockLocator.boundingBox()).x - resizedDock.x) < 1);
      assert.deepEqual(
        await page.evaluate(() => window.drawingMotion),
        view === 'Assembly' ? [] : ['opening', 'closing'],
      );
      assert.equal(await draw.getAttribute('aria-pressed'), 'false');
      assert.equal(await draw.getAttribute('aria-label'), 'Draw component');
      assert.equal(await draw.locator('svg.lucide-pencil-ruler').count(), 1);
      assert.equal(await draw.evaluate((element) => element === document.activeElement), true);
      await mainResize.press('Home');
    }
    await button('Schematic').click();
    const schematicResize = body.getByRole('button', {
      name: 'Resize properties width',
      exact: true,
    });
    const defaultPosition = await pluginAndGridPosition('Schematic');
    await button('Layout').click();
    await assertStablePluginPosition('Layout', defaultPosition);
    const layoutResize = body.getByRole('button', {
      name: 'Resize layout sidebar width',
      exact: true,
    });
    await layoutResize.press('ArrowLeft');
    const resizedPosition = await pluginAndGridPosition('Layout');
    assert.ok(Math.abs(defaultPosition.right - resizedPosition.right - 16) <= 1);
    await button('Schematic').click();
    await assertStablePluginPosition('Schematic', resizedPosition);
    await schematicResize.press('Home');
    await button('Layout').click();
    await assertStablePluginPosition('Layout', defaultPosition);
    await page.setViewportSize({ width: 1000, height: 800 });
    await layoutResize.press('ArrowLeft');
    await layoutResize.press('ArrowLeft');
    const compactPosition = await pluginAndGridPosition('Layout');
    await button('Schematic').click();
    await assertStablePluginPosition('Schematic', compactPosition);
    for (let index = 0; index < 12; index++) await schematicResize.press('ArrowLeft');
    const narrowPosition = await pluginAndGridPosition('Schematic');
    assert.ok(narrowPosition.right < compactPosition.right);
    await button('Layout').click();
    await assertStablePluginPosition('Layout', narrowPosition);
    await button('Schematic').click();
    await schematicResize.press('Home');
    await page.setViewportSize({ width: 1280, height: 800 });
    const mainToggle = editor
      .locator(':scope > .editor-mode-bar')
      .getByRole('button', { name: 'Toggle right sidebar', exact: true });
    await mainToggle.click();
    await draw.click();
    await drawing.waitFor();
    assert.equal(await drawing.getByRole('complementary').count(), 0);
    await drawing.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click();
    await draw.click();
    await host.waitFor({ state: 'detached' });
    assert.equal(await mainToggle.getAttribute('aria-pressed'), 'true');
    await button('Schematic').click();
    await draw.click();
    await drawing.getByRole('tab', { name: 'Footprint', exact: true }).click();
    assert.equal(await draw.getAttribute('title'), 'Edit project');
    await draw.click();
    await host.waitFor({ state: 'detached' });
    assert.equal(await button('Layout').getAttribute('aria-pressed'), 'true');
    assert.equal(await draw.getAttribute('aria-label'), 'Draw component');
    assert.equal(await body.getByRole('combobox', { name: 'Edit layout', exact: true }).count(), 0);
    await runCanvasAction(page, 'Fit board');
    const footprintBody = body.locator(
      `[data-footprint-body="${projects[0].pcb.footprints[0].id}"]`,
    );
    const originalPose = await footprintBody.getAttribute('transform');
    const layout = layoutCanvas(page, page.getByTestId('layout-canvas'));
    const point = await layout.point(projects[0].pcb.footprints[0], true);
    await page.getByRole('menu', { name: 'Choose layout object' })
      .getByRole('menuitem', { name: /^Footprint · J1/ }).click();
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await page.getByRole('menu', { name: 'Canvas actions' }).getByRole('menuitem', { name: 'Rotate', exact: true }).click();
    assert.notEqual(await footprintBody.getAttribute('transform'), originalPose);
    await body.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await footprintBody.getAttribute('transform'), originalPose);
    await button('Source').click();
    await selectSourceFile(page, 'board-0.kicad_pro');
    assert.equal(await draw.isEnabled(), true);
    assert.equal(await draw.getAttribute('aria-label'), 'Draw component');
    await draw.click();
    await drawing.waitFor();
    assert.equal(await draw.getAttribute('title'), 'Edit project');
    assert.equal(await draw.locator('svg.lucide-pencil-ruler').count(), 1);
    const visualization = drawing.getByRole('group', { name: 'Visualization', exact: true });
    const visualizationToggle = visualization.getByRole('button', { name: 'Visualization', exact: true });
    const pinNames = visualization.getByRole('checkbox', { name: 'Pin names', exact: true });
    await pinNames.uncheck();
    await visualizationToggle.click();
    await drawing.getByRole('tab', { name: 'Footprint', exact: true }).click();
    assert.equal(await visualizationToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await visualization.getByRole('tab', { name: 'Layers', exact: true }).isVisible(), true);
    await drawing.getByRole('tab', { name: 'Symbol', exact: true }).click();
    assert.equal(await visualizationToggle.getAttribute('aria-expanded'), 'false');
    await draw.click();
    await host.waitFor({ state: 'detached' });
    assert.equal(await button('Schematic').getAttribute('aria-pressed'), 'true');
    await draw.click();
    await drawing.waitFor();
    assert.equal(await visualizationToggle.getAttribute('aria-expanded'), 'false');
    await visualizationToggle.click();
    assert.equal(await pinNames.isChecked(), false);
    await draw.click();
    await host.waitFor({ state: 'detached' });
    await button('Source').click();
    await fillSource(page, '{');
    await page.locator('.drawing-toggle:disabled').waitFor();
    assert.equal(await draw.isDisabled(), true, 'A pending Source draft blocks drawing.');
    assert.deepEqual(errors, []);
    console.log(
      'PASS: scale ruler, plugin and Grid alignment across views, inline drawing, motion, focus and Source gating.',
    );
    throw focusedLayoutComplete;
  }
  const assertGridPopup = async (grid, screenshot) => {
    const spacing = await assertGridValue(grid);
    assert.equal(await grid.locator('svg.lucide-grid3x3').count(), 1);
    await grid.press('Enter');
    const list = page.getByRole('listbox', { name: 'Grid density', exact: true });
    await list.waitFor();
    assert.equal(
      await list.getByRole('option', { name: spacing, exact: true }).getAttribute('aria-selected'),
      'true',
    );
    await assertGridLabels(list);
    const region = grid.locator(
      'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " editor-drawing-region ")][1]',
    );
    const [menu, trigger, drawing] = await Promise.all([
      list.boundingBox(),
      grid.boundingBox(),
      region.boundingBox(),
    ]);
    assert.ok(menu.x >= drawing.x && menu.x + menu.width <= drawing.x + drawing.width);
    const footer = await grid.locator('xpath=ancestor::footer').boundingBox();
    assert.ok(Math.abs(menu.y + menu.height + 8 - footer.y) <= 1);
    assert.ok(menu.width >= 88, 'Grid retains its compact minimum width.');
    assert.ok(menu.x <= trigger.x + 1 && menu.x + menu.width > trigger.x);
    if (screenshot) await list.screenshot({ path: screenshot });
    await grid.press('Escape');
    await list.waitFor({ state: 'detached' });
    assert.equal(await grid.evaluate((element) => document.activeElement === element), true);
  };
  if (process.argv.includes('--grid-popup')) {
    await page.setViewportSize({ width: 1600, height: 850 });
    const grid = page.getByRole('combobox', { name: 'Grid density', exact: true });
    const rule = page.getByRole('dialog', { name: 'Rule', exact: true });
    const assertFooterGrid = async (view) => {
      const toolbar = page.getByRole('group', { name: view + ' tools', exact: true });
      const footer = page.locator('.status-bar:visible');
      assert.equal(await footer.locator('.grid-density').count(), 1);
      assert.equal(await toolbar.locator('.grid-density').count(), 0);
      const [bar, modes, counts, bounds] = await Promise.all([
        footer.boundingBox(),
        footer.locator('.canvas-mode-switch').boundingBox(),
        button('Rule').boundingBox(),
        grid.boundingBox(),
      ]);
      assert.ok(Math.abs(counts.x - modes.x - modes.width - 4) <= 1);
      assert.ok(Math.abs(bounds.x + bounds.width - bar.x - bar.width + 4) <= 1);
      assert.equal(bounds.y, counts.y);
      const previous = await grid.getAttribute('aria-description');
      await grid.click();
      const list = page.getByRole('listbox', { name: 'Grid density', exact: true });
      await list.getByRole('option', { name: 'Off', exact: true }).click();
      await assertGridValue(grid, 'Off');
      await grid.click();
      await list.getByRole('option', { name: previous, exact: true }).click();
      await assertGridValue(grid, previous);
    };
    releaseFirstModel();
    for (const view of ['Schematic', 'Layout', 'Assembly']) {
      await button(view).click();
      if (view === 'Assembly') await ready();
      await assertFooterGrid(view);
      await button('Rule').click();
      await rule.waitFor();
      const bar = await page.locator('.status-bar:visible').boundingBox();
      assert.ok(Math.abs((await rule.boundingBox()).x - bar.x - 4) <= 1);
      await assertGridPopup(grid);
      await button('Close Rule').click();
      if (view !== 'Assembly') {
        const coordinate = page.locator('.status-bar:visible .status-center .status-coordinate');
        assert.equal(
          await coordinate.evaluate((element) => {
            const coordinateStyle = getComputedStyle(element);
            const footerStyle = getComputedStyle(element.closest('footer'));
            const first = element.firstElementChild.getBoundingClientRect();
            const second = element
              .querySelector('.status-coordinate-next-axis')
              .getBoundingClientRect();
            return (
              coordinateStyle.fontFamily === footerStyle.fontFamily &&
              coordinateStyle.fontSize === footerStyle.fontSize &&
              coordinateStyle.fontWeight === '500' &&
              coordinateStyle.fontVariantNumeric === 'tabular-nums' &&
              second.left - first.right >= 8
            );
          }),
          true,
        );
      }
    }
    await button('Layout').click();
    await page.setViewportSize({ width: 1120, height: 620 });
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      document.activeElement?.blur();
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.style.setProperty('--font-step', '5px');
    });
    await assertGridPopup(grid, `${uiOutput}/layout-grid-options.png`);
    await page.setViewportSize({ width: 1500, height: 850 });
    await button('Schematic').click();
    await button('Split editor').click();
    await page.getByRole('separator', { name: 'Resize editor panes' }).waitFor();
    assert.equal(await button('Rule').count(), 0);
    const footers = page.locator('.file-editor-surface .status-bar:visible');
    assert.equal(await footers.count(), 2);
    for (const footer of await footers.all()) {
      await assertGridPopup(footer.getByRole('combobox', { name: 'Grid density', exact: true }));
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS: footer Grid and Rule placement, visibility and menu selection in Schematic, Layout and Assembly.',
    );
    throw focusedLayoutComplete;
  }
  const statusRowOnly = process.argv.includes('--status-row');
  if (statusRowOnly || process.argv.includes('--status-layout')) {
    await button('Source').click();
    const originalNative = await readNativeFiles(page);
    await button('Schematic').click();
    const assertStatusRuleControls = async (view) => {
      const rules = page.getByRole('button', { name: 'Rule', exact: true });
      const grid = page.getByRole('combobox', { name: 'Grid density', exact: true });
      assert.equal(await grid.evaluate((el) => !!el.closest('.status-bar')), true);
      assert.equal(
        await page.getByRole('combobox', { name: 'Editor mode', exact: true }).count(),
        0,
      );
      assert.equal(await rules.locator('[data-rule-errors], [data-rule-warnings]').count(), 2);
      assert.equal(await rules.getAttribute('aria-haspopup'), 'dialog');
      if (view !== 'Assembly') {
        const coordinate = page.locator('.status-bar:visible .status-center .status-coordinate');
        await coordinate.waitFor();
        const footer = coordinate.locator('xpath=ancestor::footer');
        const [readout, bounds] = await Promise.all([
          coordinate.boundingBox(),
          footer.boundingBox(),
        ]);
        assert.ok(
          Math.abs(readout.x + readout.width / 2 - bounds.x - bounds.width / 2) <= 3,
          `${view} live coordinates are centered on the drawing footer.`,
        );
        const drawing = page.getByTestId(
          view === 'Schematic' ? 'schematic-canvas' : 'layout-canvas',
        );
        await drawing.hover({ position: { x: 40, y: 40 } });
        const before = await coordinate.textContent();
        await drawing.hover({ position: { x: 90, y: 80 } });
        await page.waitForFunction(
          (before) =>
            document.querySelector('.status-center .status-coordinate')?.textContent !== before,
          before,
        );
        assert.match(await coordinate.textContent(), /X .+ Y .+ mm/);
        await rules.locator('[data-rule-errors]:not([data-rule-errors="unknown"])').waitFor();
        await page.screenshot({
          path: `${uiOutput}/status-coordinates-${view.toLowerCase()}.png`,
          animations: 'disabled',
        });
        const originalViewport = page.viewportSize();
        await page.setViewportSize({ width: 1120, height: originalViewport.height });
        const [compact, compactFooter, compactRule, compactModes, compactGrid] = await Promise.all([
          coordinate.boundingBox(),
          footer.boundingBox(),
          rules.boundingBox(),
          footer.locator('.canvas-mode-switch').boundingBox(),
          grid.boundingBox(),
        ]);
        assert.ok(compactFooter.width <= 480, `${view} exercises a narrow drawing footer.`);
        for (const control of [compactRule, compactModes, compactGrid]) {
          assert.ok(
            Math.abs(compact.y + compact.height / 2 - control.y - control.height / 2) <= 1,
            `${view} coordinates and footer controls stay on one row.`,
          );
        }
        assert.ok(
          compactRule.x >= compactModes.x + compactModes.width &&
            compact.x >= compactRule.x + compactRule.width &&
            compact.x + compact.width <= compactGrid.x,
          `${view} coordinates fit between the footer controls.`,
        );
        const [textWidth, visibleWidth] = await coordinate.evaluate((element) => [
          element.scrollWidth,
          element.clientWidth,
        ]);
        assert.ok(
          textWidth <= visibleWidth + 1,
          `${view} coordinates fit in the compact footer (${textWidth} px of ${visibleWidth} px).`,
        );
        assert.ok(
          Math.abs(compactGrid.x + compactGrid.width - compactFooter.x - compactFooter.width + 4) <=
            1,
          `${view} Grid stays at the right edge of the single row.`,
        );
        if (view === 'Layout') {
          await footer.evaluate((element) => (element.style.inlineSize = '160px'));
          await button('Review mode').press('Tab');
          assert.equal(await rules.evaluate((node) => document.activeElement === node), true);
          await rules.press('Tab');
          assert.equal(
            await grid.evaluate((control) => {
              const footer = control.closest('footer');
              const bounds = footer.getBoundingClientRect();
              const trigger = control.getBoundingClientRect();
              return (
                document.activeElement === control &&
                footer.scrollLeft > 0 &&
                trigger.left >= bounds.left &&
                trigger.right <= bounds.left + footer.clientWidth
              );
            }),
            true,
            'Grid remains reachable by keyboard when the footer overflows.',
          );
          await footer.evaluate((element) => element.style.removeProperty('inline-size'));
        }
        await page.setViewportSize(originalViewport);
      }
      await assertGridValue(grid);
      assert.equal(await grid.locator('svg.lucide-grid3x3').count(), 1);
      for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
        await rules.dispatchEvent('keydown', { key: 'Enter', ...event });
        assert.equal(await rules.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.getByRole('dialog', { name: 'Rule', exact: true }).count(), 0);
      }
      await selectCanvasMode(page, 'Annotation');
      assert.equal(await button('Annotation mode').getAttribute('aria-pressed'), 'true');
      await button('Interaction mode').focus();
      await page.keyboard.press('Enter');
      assert.equal(await button('Interaction mode').getAttribute('aria-pressed'), 'true');
    };
    const assertSidebarDragResize = async (view) => {
      const sidebar = page.locator('.editor-sidebar-sections:visible');
      const handle = sidebar.locator('..').locator(':scope > .inspector-resize-gutter:visible');
      const original = await sidebar.boundingBox();
      const hit = await handle.boundingBox();
      assert.equal(hit.width, 8, `${view} exposes the full gap as its resize target.`);
      assert.ok(Math.abs(hit.height - original.height) <= 1);
      const grip = await handle.evaluate((element) => {
        const style = getComputedStyle(element, '::after');
        return { opacity: Number(style.opacity), width: style.width, height: style.height };
      });
      assert.ok(grip.opacity > 0 && grip.opacity < 0.5);
      assert.deepEqual([grip.width, grip.height], ['2px', '32px']);
      for (const fraction of [0.15, 0.5, 0.85]) {
        const edge = await handle.boundingBox();
        const start = { x: edge.x + edge.width / 2, y: edge.y + edge.height * fraction };
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x - 48, start.y, { steps: 6 });
        assert.ok(
          Math.abs((await sidebar.boundingBox()).width - original.width - 48) <= 1,
          `${view} resizes from the full-height left edge.`,
        );
        await page.keyboard.press('Escape');
        await page.mouse.up();
        assert.ok(
          Math.abs((await sidebar.boundingBox()).width - original.width) <= 1,
          `${view} Escape restores the width before dragging.`,
        );
      }
      await handle.focus();
      for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
        await handle.dispatchEvent('keydown', { key: 'ArrowLeft', ...event });
        assert.equal(
          (await sidebar.boundingBox()).width,
          original.width,
          `${view} IME navigation leaves the sidebar width unchanged.`,
        );
      }
      const edge = await handle.boundingBox();
      const start = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x - 64, start.y, { steps: 6 });
      await page.mouse.up();
      const resized = (await sidebar.boundingBox()).width;
      assert.ok(Math.abs(resized - original.width - 64) <= 1);
      await button('Toggle right sidebar').click();
      await button('Toggle right sidebar').click();
      assert.equal(
        (await sidebar.boundingBox()).width,
        resized,
        `${view} keeps its dragged width while hidden.`,
      );
      await handle.dblclick();
      assert.equal(
        (await sidebar.boundingBox()).width,
        original.width,
        `${view} double-click resets the sidebar width.`,
      );
    };
    const assertDrawingRegions = async (view) => {
      await assertEditorViewControls(page, view);
      const region = page.locator('.editor-drawing-region:visible');
      assert.equal(await region.locator('.zoom-controls').count(), 0);
      const dock = page.locator('.editor-sidebar-sections:visible');
      const geometry = await region.evaluate((element) => {
        const bounds = element.getBoundingClientRect(),
          status = element.querySelector('.status-bar').getBoundingClientRect(),
          grid = element.querySelector('.grid-density').getBoundingClientRect();
        return {
          left: bounds.left,
          right: bounds.right,
          bottom: bounds.bottom,
          statusRight: status.right,
          gridRight: grid.right,
        };
      });
      const sidebar = await dock.boundingBox();
      assert.ok(Math.abs(sidebar.x - geometry.right - 8) <= 1);
      assert.ok(Math.abs(sidebar.y + sidebar.height - geometry.bottom) <= 1);
      assert.ok(geometry.gridRight <= geometry.statusRight && geometry.statusRight < sidebar.x);
      await assertToolbarSidebarPlacement(region.locator('.editor-toolbar'));
      const rule = region.getByRole('button', { name: 'Rule', exact: true });
      assert.equal(await rule.count(), 1);
      assert.equal(await rule.evaluate((element) => !!element.closest('.status-bar')), true);
      assert.equal(await region.locator('.editor-tool-group-end').count(), 0);
      for (const name of ['Electrical rules (ERC)', 'Design rules (DRC)'])
        assert.equal(await region.locator(`button[aria-label="${name}"]`).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'List', exact: true }).count(), 1);
      await page.screenshot({
        path: `${uiOutput}/editor-regions-` + view.toLowerCase() + '.png',
        animations: 'disabled',
      });
    };
    for (const view of ['Schematic', 'Layout']) {
      await button(view).click();
      await page.getByTestId(view === 'Layout' ? 'layout-canvas' : 'schematic-canvas').waitFor();
      if (!statusRowOnly) await assertDrawingRegions(view);
      await assertStatusRuleControls(view);
      if (statusRowOnly) continue;
      await assertSidebarDragResize(view);
      {
        const canvasId = view === 'Layout' ? 'layout-canvas' : 'schematic-canvas';
        const canvas = page.getByTestId(canvasId);
        await button('Source').click();
        const native = await readNativeFiles(page);
        await button(view).click();
        const width = () =>
          canvas.evaluate((svg) => {
            const matrix = svg.getScreenCTM();
            return svg.closest('.canvas-wrap').clientWidth / Math.hypot(matrix.a, matrix.b);
          });
        await runCanvasAction(page, view === 'Layout' ? 'Fit board' : 'Fit to canvas');
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const fittedWidth = await width();
        const before = await width();
        await runCanvasAction(page, 'Zoom in');
        await waitForAsync(
          page,
          ([id, value]) => {
            const svg = document.querySelector(`[data-testid="${id}"]`);
            const matrix = svg.getScreenCTM();
            return svg.closest('.canvas-wrap').clientWidth / Math.hypot(matrix.a, matrix.b) < value;
          },
          [canvasId, before],
        );
        await canvas.hover();
        const zoomed = await width();
        await page.mouse.wheel(0, 100);
        await page.waitForFunction(
          ([id, value]) => {
            const svg = document.querySelector(`[data-testid="${id}"]`);
            const matrix = svg.getScreenCTM();
            return svg.closest('.canvas-wrap').clientWidth / Math.hypot(matrix.a, matrix.b) > value;
          },
          [canvasId, zoomed],
        );
        await canvas.focus();
        await canvas.press('Space');
        await page.waitForFunction(
          ([id, value]) => {
            const svg = document.querySelector(`[data-testid="${id}"]`);
            const matrix = svg.getScreenCTM();
            const current =
              svg.closest('.canvas-wrap').clientWidth / Math.hypot(matrix.a, matrix.b);
            return Math.abs(current - value) < value * 1e-6;
          },
          [canvasId, fittedWidth],
        );
        await button('Source').click();
        assert.deepEqual(
          await readNativeFiles(page),
          native,
          'Camera navigation leaves native design unchanged.',
        );
        await button(view).click();
      }
      await button('Toggle right sidebar').click();
      assert.equal(await page.locator('.editor-sidebar-sections:visible').count(), 0);
      await assertToolbarSidebarPlacement(
        page.locator('.editor-drawing-region:visible .editor-toolbar'),
      );
      await button('Toggle right sidebar').click();
      await assertDrawingRegions(view);
    }
    if (statusRowOnly) {
      assert.deepEqual(errors, []);
      console.log('PASS: Schematic and Layout keep modes, coordinates and Rule on one narrow row.');
      throw focusedLayoutComplete;
    }
    await button('Assembly').click();
    await firstRequest;
    const loadingFooter = page.locator('footer[aria-label="Editor status"]:visible');
    const loadingNotice = page.locator('.pcb-object-stage > .model-loading-notice:visible');
    const loadingStatus = loadingNotice.getByRole('status');
    assert.match(await loadingStatus.innerText(), /^Loading components\n\d+\/\d+ · J1$/);
    assert.equal(await loadingFooter.locator('.pcb-model-status').count(), 0);
    const loadingGeometry = await loadingNotice.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      const notice = element.getBoundingClientRect();
      const stage = element.parentElement.getBoundingClientRect();
      const style = getComputedStyle(element);
      const [r, g, b] = style.backgroundColor.match(/\d+/g);
      return {
        right: Math.round(stage.right - notice.right),
        bottom: Math.round(stage.bottom - notice.bottom),
        gray: r === g && g === b,
        pointerEvents: style.pointerEvents,
      };
    });
    assert.deepEqual(loadingGeometry, {
      right: 8,
      bottom: 8,
      gray: true,
      pointerEvents: 'none',
    });
    await page.screenshot({
      path: `${uiOutput}/model-loading-notice.png`,
      animations: 'disabled',
    });
    releaseFirstModel();
    await ready();
    const footer = page.locator('footer[aria-label="Editor status"]:visible');
    const dock = page.getByRole('complementary', { name: 'Assembly sidebar', exact: true });
    const canvas = page.locator('.pcb-model-canvas:visible');
    const grid = page.getByRole('combobox', { name: 'Grid density', exact: true });
    assert.equal(
      await grid.getAttribute('aria-description'),
      '0.5 mm',
      'Assembly shares the default 0.5 mm grid spacing.',
    );
    const assertStatusLayout = async () => {
      const [status, properties, drawing] = await Promise.all([
        footer.boundingBox(),
        dock.boundingBox(),
        canvas.boundingBox(),
      ]);
      assert.equal(await page.locator('.status-bar:visible').count(), 1);
      assert.ok(Math.abs(status.x - drawing.x) <= 1);
      assert.ok(
        Math.abs(status.x + status.width - drawing.x - drawing.width) <= 1,
        'Status spans only the drawing region, leaving the inspector independent.',
      );
      assert.ok(Math.abs(status.y - drawing.y - drawing.height) <= 1);
      assert.ok(
        Math.abs(properties.x - drawing.x - drawing.width - 10) <= 1,
        'The bordered regions retain an 8 px gap.',
      );
      assert.ok(
        Math.abs(properties.y + properties.height - status.y - status.height - 1) <= 1,
        'Properties extends to the drawing region bottom, beside its status row.',
      );
      if (await footer.evaluate((node) => node.scrollWidth > node.clientWidth)) {
        await button('Review mode').press('Tab');
        assert.equal(await button('Rule').evaluate((node) => document.activeElement === node), true);
        await button('Rule').press('Tab');
        assert.equal(await grid.evaluate((node) => document.activeElement === node), true);
      }
      const control = await grid.boundingBox();
      assert.equal(
        await button('Rule').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        true,
        'Both Rule counters fit inside the button.',
      );
      assert.equal(await page.locator('.pcb-model-preview .zoom-controls').count(), 0);
      assert.ok(
        Math.abs(control.x + control.width - status.x - status.width + 4) <= 1,
        `Grid has a 4 px right inset, got ${status.x + status.width - control.x - control.width} px.`,
      );
    };
    await footer.waitFor();
    await assertDrawingRegions('Assembly');
    await assertStatusRuleControls('Assembly');
    await assertSidebarDragResize('Assembly');
    await assertStatusLayout();
    // The final sidebar resize can queue a frame of its own. Observe Fit
    // after that frame and wait for the requested zoom before wheeling.
    const settled = () => page.evaluate(
      () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await settled();
    const beforeFitRender = Number(await canvas.getAttribute('data-render-count'));
    await runCanvasAction(page, 'Fit 3D board');
    await waitForAsync(
      page,
      (before) => Number(document.querySelector('.pcb-model-canvas')?.dataset.renderCount) > before,
      beforeFitRender,
    );
    await settled();
    const fittedCamera = await camera();
    await runCanvasAction(page, 'Zoom in');
    await waitForAsync(page, ([id, span]) => Math.abs(window.cameras[id].span / span - 1.2) < 1e-8, [
      projects[0].pcb.id,
      fittedCamera.span,
    ]);
    const zoomedCamera = await camera();
    await canvas.hover();
    await page.mouse.wheel(0, 100);
    await waitForAsync(page, ([id, span]) => window.cameras[id].span < span, [
      projects[0].pcb.id,
      zoomedCamera.span,
    ]);
    await canvas.focus();
    await canvas.press('Space');
    await waitForAsync(page, ([id, span]) => Math.abs(window.cameras[id].span - span) < 1e-8, [
      projects[0].pcb.id,
      fittedCamera.span,
    ]);
    sameCamera(await camera(), fittedCamera);
    const before = await camera();
    const resize = button('Resize assembly properties width');
    await resize.press('ArrowLeft');
    await assertStatusLayout();
    await resize.press('Home');
    await button('Toggle right sidebar').click();
    await dock.waitFor({ state: 'hidden' });
    assert.ok(
      Math.abs((await footer.boundingBox()).width - (await canvas.boundingBox()).width) <= 1,
    );
    await button('Toggle right sidebar').click();
    await assertStatusLayout();
    sameCamera(await camera(), before);
    await grid.focus();
    for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
      await grid.dispatchEvent('keydown', { key: 'Enter', ...event });
      assert.equal(
        await grid.getAttribute('aria-expanded'),
        'false',
        'IME Enter cannot open Grid.',
      );
    }
    await grid.press('Enter');
    await page.getByRole('listbox', { name: 'Grid density', exact: true }).waitFor();
    await grid.press('Escape');
    assert.equal(await grid.evaluate((node) => node === document.activeElement), true);
    const numberStyle = (element) => {
      const style = getComputedStyle(element);
      return [style.fontSize, style.fontFamily, style.fontWeight, style.fontStyle];
    };
    const modelNumberStyle = await page.locator('.model-scale-value:visible').evaluate(numberStyle);
    await button('Layout').click();
    await page.getByTestId('layout-canvas').waitFor();
    assert.deepEqual(
      await page.getByRole('img', { name: /^Layout scale: [\d.]+ mm$/ }).evaluate(numberStyle),
      modelNumberStyle,
      'Assembly and Layout scale numbers share typography.',
    );
    await button('Schematic').click();
    await page.getByTestId('schematic-canvas').waitFor();
    await button('Assembly').click();
    await ready();
    await assertStatusLayout();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (theme) => document.documentElement.setAttribute('data-theme', theme),
        theme,
      );
      await page.screenshot({
        path: `${uiOutput}/model-status-layout-${theme}.png`,
        animations: 'disabled',
      });
      await assertProjectActionReveal(page, theme, uiOutput);
    }
    await page.setViewportSize({ width: 1120, height: 740 });
    await assertStatusLayout();
    await page.screenshot({
      path: `${uiOutput}/model-status-layout-compact.png`,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1000, height: 740 });
    for (let step = 0; step < 16; step++) await resize.press('ArrowLeft');
    await assertStatusLayout();
    await page.screenshot({
      path: `${uiOutput}/model-status-layout-narrow.png`,
      animations: 'disabled',
    });
    assert.deepEqual(errors, []);
    await button('Source').click();
    assert.deepEqual(
      await readNativeFiles(page),
      originalNative,
      'Status mode selection and Grid presentation preserve all native files.',
    );
    console.log(
      'PASS: Assembly drawing-only footer beside independent Properties, control insets, Grid/IME/focus, resize, hidden sidebar and retained view switching.',
    );
    throw focusedLayoutComplete;
  }
  await openVisualization();
  const schematicVisibilityStyle = await visibilityStyle(visualization);
  await closeVisualization();
  await openSelectionFilters();
  const schematicFilterStyle = await filterStyle();
  await closeSelectionFilters();
  const sidebarWidth = (selector) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().width);
  const schematicDefaultWidth = await sidebarWidth('.schematic-properties-dock:visible');
  assert.ok(
    Math.abs(schematicDefaultWidth - 300) <= 1,
    'Schematic starts with the shared 300 px sidebar width.',
  );
  await page.locator('.pcb-model-canvas canvas').waitFor({ state: 'attached' });
  assert.equal(await firstRequest, '1', 'Project opening may read only local package models.');
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(
    (entry) => entry.name.includes('libraries/footprints?id=Fixture%3AOther'),
  ));
  assert.deepEqual([...detailReads].sort(), ['Fixture:Other', 'Fixture:Part']);
  assert.deepEqual(modelReads, [['Fixture:Part', '1']], 'Only the catalog lookup runs ahead.');
  const prepared = await page.evaluate(() => {
    window.loadingCanvas = document.querySelector('.pcb-model-canvas canvas');
    return {
      count: window.created,
      visible: window.loadingCanvas.checkVisibility(),
      frames: window.graphicsContexts.attached.get(window.loadingCanvas)?.frames,
    };
  });
  assert.deepEqual(prepared, { count: 1, visible: false, frames: 0 });
  await button('Assembly').click();
  const modelDefaultWidth = await sidebarWidth('.model-properties-dock:visible');
  assert.equal(await page.locator('[data-editor-mode-loading]').count(), 0);
  await button('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  const layoutDefaultWidth = await sidebarWidth('.layout-sidebar:visible');
  for (const [mode, width] of [
    ['Assembly', modelDefaultWidth],
    ['Layout', layoutDefaultWidth],
  ])
    assert.ok(
      Math.abs(width - schematicDefaultWidth) <= 1,
      `${mode} starts with the same default sidebar width as Schematic.`,
    );
  releaseFirstModel();
  await page.waitForTimeout(200);
  assert.deepEqual(
    requests,
    { models: 1, details: 2 },
    'Hidden Assembly finishes in-flight work and pauses further requests.',
  );
  await button('Assembly').click();
  await ready();
  assert.ok(
    await page.evaluate(
      () => window.loadingCanvas === document.querySelector('.pcb-model-canvas canvas'),
    ),
    'Switching during loading retains the canvas and in-flight conversion.',
  );
  assert.deepEqual(requests, { models: 2, details: 2 });
  assert.deepEqual(modelReads, [['Fixture:Part', '1'], ['Fixture:Other', null]]);
  assert.equal(await page.locator('.pcb-model-issues').count(), 0);
  await page.evaluate(() => {
    window.originalCanvas = document.querySelector('.pcb-model-canvas canvas');
    window.originalGPU = window.graphicsContexts.attached.get(window.originalCanvas);
    window.originalScene = Object.values(window.scenes)[0];
  });
  assert.ok(await page.evaluate(() => window.originalGPU?.frames && !window.originalGPU.lost));
  const projection = button('Orthographic projection');
  const waitProjection = (type) =>
    page.waitForFunction(
      ([id, type]) => window.cameras[id]?.type === type,
      [projects[0].pcb.id, type],
    );
  await openVisualization();
  await visualization
    .getByRole('tablist', { name: 'Assembly visualization', exact: true })
    .waitFor();
  assert.deepEqual(await visualization.getByRole('tab').allTextContents(), [
    'Views',
    'Objects',
    'Nets',
    'Tags',
  ]);
  const beforeTabCamera = await camera();
  const viewsTab = visualization.getByRole('tab', { name: 'Views', exact: true });
  const objectsTab = visualization.getByRole('tab', { name: 'Objects', exact: true });
  const netsTab = visualization.getByRole('tab', { name: 'Nets', exact: true });
  assert.equal(await viewsTab.getAttribute('aria-selected'), 'true');
  assert.equal(await projection.isVisible(), true, 'Views contains the projection control.');
  assert.equal(await projection.getAttribute('aria-label'), 'Orthographic projection');
  assert.equal(await projection.getAttribute('title'), 'Orthographic projection');
  assert.equal(
    (await projection.textContent()).trim(),
    'Ortho',
    'Projection retains its short visible label.',
  );
  assert.equal(await projection.locator('svg').count(), 1);
  assert.equal(await button('Render settings').count(), 0);
  const renderToggle = button('Render');
  const explosionToggle = button('Explosion');
  assert.equal(await renderToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await explosionToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await visualization.locator('.model-exploded-controls').isVisible(), false);
  for (const control of [projection, renderToggle, explosionToggle]) {
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      assert.equal(
        await control.evaluate(
          (el, flags) =>
            el.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
                ...flags,
              }),
            ),
          composition,
        ),
        false,
      );
    }
  }
  assert.equal(await renderToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await renderToggle.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await camera(), beforeTabCamera);
  const presetViews = [
    ['Top view', [0, 0, 1]],
    ['Bottom view', [0, 0, -1]],
    ['Front view', [0, -1, 0]],
    ['Back view', [0, 1, 0]],
    ['Left view', [-1, 0, 0]],
    ['Right view', [1, 0, 0]],
    ['Isometric view', [1, -1, 1]],
  ];
  assert.deepEqual(
    await visualization.locator('.model-view-controls > button').allTextContents(),
    ['Top', 'Left', 'Back', 'Isometric', 'Front', 'Right', 'Bottom'],
    'Keyboard order follows the presets from top to bottom and left to right.',
  );
  const projectionBounds = await projection.boundingBox();
  const viewBounds = await Promise.all(presetViews.map(([label]) => button(label).boundingBox()));
  assert.ok(projectionBounds && viewBounds.every(Boolean));
  const [topView, bottomView, frontView, backView, leftView, rightView, iso] = viewBounds;
  assert.ok(
    viewBounds.every(
      (box) =>
        Math.abs(box.width - iso.width) <= 1 &&
        Math.abs(box.height - iso.height) <= 1 &&
        box.y + box.height <= projectionBounds.y,
    ),
    'All seven targets have the same size above the projection control.',
  );
  assert.ok(
    Math.abs(topView.x - iso.x) <= 1 &&
      topView.y + iso.height <= iso.y &&
      iso.y + iso.height <= bottomView.y &&
      leftView.x + iso.width <= iso.x &&
      iso.x + iso.width <= backView.x &&
      leftView.y + iso.height <= frontView.y &&
      backView.y + iso.height <= rightView.y,
    'Top and Bottom surround Isometric, with Left and Back above Front and Right.',
  );
  for (let index = 0; index < 6; index += 2) {
    const [a, b] = viewBounds.slice(index, index + 2);
    assert.ok(
      Math.abs((a.x + b.x) / 2 - iso.x) <= 1 && Math.abs((a.y + b.y) / 2 - iso.y) <= 1,
      'Opposite views mirror each other across Isometric.',
    );
  }
  const columns = await Promise.all(
    presetViews.map(([name]) => button(name)).map(
      async (control) => ({
        icon: await control.locator('svg').boundingBox(),
        label: await control.locator('span').boundingBox(),
      }),
    ),
  );
  assert.ok(columns.every(({ icon, label }) => icon && label));
  assert.ok(
    columns.every(
      ({ icon, label }) =>
        icon.width === 20 &&
        label.width > 0 &&
        (label.x >= icon.x + icon.width || label.y >= icon.y + icon.height),
    ),
    'Each preset has a visible label beside or below its cube.',
  );
  const viewsHeight = await visualization.evaluate((element) => {
    const body = element;
    const tabs = element.querySelector('.model-visualization-tabs');
    const controls = element.querySelector('.model-view-controls');
    const projection = element.querySelector('.model-projection-controls');
    const outerHeight = (target) => {
      const style = getComputedStyle(target);
      return (
        target.getBoundingClientRect().height +
        parseFloat(style.marginTop) +
        parseFloat(style.marginBottom)
      );
    };
    return {
      actual: body.getBoundingClientRect().height,
      content: outerHeight(tabs) + outerHeight(controls) + outerHeight(projection),
      bottom: body.getBoundingClientRect().bottom,
      lastControlBottom: projection.getBoundingClientRect().bottom,
    };
  });
  assert.ok(
    viewsHeight.actual <= viewsHeight.content + 2 &&
      viewsHeight.lastControlBottom <= viewsHeight.bottom + 1,
    'Assembly Visualization fits its view controls without stretching into unused sidebar space.',
  );
  await visualization.screenshot({ path: `${uiOutput}/model-views-projection.png` });
  for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
    await viewsTab.dispatchEvent('keydown', { key: 'ArrowRight', ...event });
    assert.equal(await viewsTab.getAttribute('aria-selected'), 'true');
  }
  await viewsTab.press('ArrowRight');
  assert.equal(await objectsTab.getAttribute('aria-selected'), 'true');
  assert.equal(await projection.count(), 0, 'Only the active visualization panel is exposed.');
  assert.equal(await button('Top view').count(), 0);
  assert.equal(await checkbox('Show components').isVisible(), true);
  await objectsTab.press('Home');
  assert.equal(await viewsTab.getAttribute('aria-selected'), 'true');
  const tagsTab = visualization.getByRole('tab', { name: 'Tags', exact: true });
  await viewsTab.press('ArrowLeft');
  assert.equal(await tagsTab.getAttribute('aria-selected'), 'true');
  await tagsTab.press('ArrowRight');
  assert.equal(await viewsTab.getAttribute('aria-selected'), 'true');
  await viewsTab.press('End');
  assert.equal(await tagsTab.getAttribute('aria-selected'), 'true');
  await tagsTab.press('ArrowLeft');
  assert.equal(await netsTab.getAttribute('aria-selected'), 'true');
  await netsTab.press('ArrowLeft');
  assert.equal(await objectsTab.getAttribute('aria-selected'), 'true');
  await closeVisualization();
  await openVisualization();
  assert.equal(
    await visualization
      .getByRole('tab', { name: 'Objects', exact: true })
      .getAttribute('aria-selected'),
    'true',
    'Reopening retains the chosen visualization tab.',
  );
  sameCamera(await camera(), beforeTabCamera);
  assert.deepEqual(
    await visibilityStyle(visualization),
    schematicVisibilityStyle,
    'Assembly uses the same visibility typography, row corners, swatches and eye targets as Schematic.',
  );
  await openVisualization('Views');
  assert.equal(await projection.getAttribute('aria-pressed'), 'true');
  await closeVisualization();
  const initialCamera = await camera();
  assert.equal(initialCamera.type, 'OrthographicCamera');
  assert.ok(Math.abs(initialCamera.depths[0] - initialCamera.depths[1]) < 1e-8);
  await runCanvasAction(page, 'Zoom in');
  await page.waitForFunction(
    ([id, span]) => window.cameras[id].span > span,
    [projects[0].pcb.id, initialCamera.span],
  );
  const orthographicZoomed = await camera();
  assert.equal(await page.locator('.pcb-model-preview .zoom-controls').count(), 0);
  await page.screenshot({ path: `${uiOutput}/model-orthographic.png` });
  await openVisualization('Views');
  await projection.click();
  await waitProjection('PerspectiveCamera');
  const perspective = await camera();
  samePose(perspective, orthographicZoomed);
  assert.ok(
    Math.abs(perspective.span - orthographicZoomed.span) < 1e-8,
    'Projection keeps target scale.',
  );
  assert.ok(
    perspective.depths[0] > perspective.depths[1],
    'Perspective gives nearer geometry a larger scale.',
  );
  assert.equal(await projection.getAttribute('aria-pressed'), 'false');
  await closeVisualization();
  assert.equal(await page.locator('.pcb-model-preview .zoom-controls').count(), 0);
  await page.screenshot({ path: `${uiOutput}/model-perspective.png` });
  await openVisualization('Views');
  await projection.click();
  await waitProjection('OrthographicCamera');
  sameCamera(await camera(), orthographicZoomed);
  await projection.focus();
  await page.keyboard.press('Space');
  await waitProjection('PerspectiveCamera');
  await closeVisualization();
  const beforeZoom = await camera();
  await runCanvasAction(page, 'Zoom in');
  await page.waitForFunction(
    ([id, span]) => window.cameras[id].span > span,
    [projects[0].pcb.id, beforeZoom.span],
  );
  assert.ok(Math.abs((await camera()).span / beforeZoom.span - 1.2) < 1e-8);
  await runCanvasAction(page, 'Zoom out');
  await page.waitForFunction(
    ([id, span]) => Math.abs(window.cameras[id].span - span) < 1e-8,
    [projects[0].pcb.id, beforeZoom.span],
  );
  await page.locator('.pcb-model-canvas').hover();
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(
    ([id, span]) => window.cameras[id].span > span,
    [projects[0].pcb.id, beforeZoom.span],
  );
  await runCanvasAction(page, 'Actual size');
  await page.waitForFunction(
    ([id, height]) => Math.abs((window.cameras[id].span * height) / 2 - 96 / 25.4) < 1e-8,
    [
      projects[0].pcb.id,
      await page.locator('.pcb-model-canvas').evaluate((node) => node.clientHeight),
    ],
  );
  const beforeTop = await camera();
  await openVisualization('Views');
  const orbitCanvas = page.locator('.pcb-model-canvas canvas');
  const orbitBounds = await orbitCanvas.boundingBox();
  const orbitStart = {
    x: orbitBounds.x + orbitBounds.width * 0.4,
    y: orbitBounds.y + orbitBounds.height * 0.45,
  };
  await page.mouse.move(orbitStart.x, orbitStart.y);
  await page.mouse.down();
  await page.mouse.move(orbitStart.x + 40, orbitStart.y + 24, { steps: 4 });
  await page.mouse.up();
  await waitForAsync(
    page,
    async ({ id, position }) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return (
        Math.hypot(...window.cameras[id].position.map((value, axis) => value - position[axis])) >
        0.001
      );
    },
    { id: projects[0].pcb.id, position: beforeTop.position },
  );
  const presetRequests = { ...requests };
  const waitPreset = (type, direction) =>
    waitForAsync(
      page,
      async ({ id, type, direction }) => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const current = window.cameras[id];
        if (current?.type !== type) return false;
        const offset = current.position.map((value, axis) => value - current.target[axis]);
        const distance = Math.hypot(...offset);
        const length = Math.hypot(...direction);
        return offset.every(
          (value, axis) => Math.abs(value / distance - direction[axis] / length) < 1e-5,
        );
      },
      { id: projects[0].pcb.id, type, direction },
    );
  const viewPixels = [];
  const captureViewPixels = async (stage, label) => {
    const path = `${uiOutput}/model-view-${stage}-${label.toLowerCase().replaceAll(' ', '-')}.png`;
    const bounds = await orbitCanvas.boundingBox();
    const clip = {
      x: bounds.x + bounds.width * 0.1,
      y: bounds.y + bounds.height * 0.1,
      width: bounds.width * 0.8,
      height: bounds.height * 0.7,
    };
    const image = await page.screenshot({ path, clip });
    const sample = {
      stage,
      label,
      path,
      clip,
      bytes: image.length,
      hash: createHash('sha256').update(image).digest('hex'),
      frame: await orbitCanvas.evaluate((canvas) =>
        Number(canvas.parentElement.dataset.renderCount),
      ),
    };
    viewPixels.push(sample);
    await writeFile(`${uiOutput}/model-view-pixels.json`, JSON.stringify(viewPixels, null, 2));
    return sample;
  };
  const assertDifferentViewPixels = (samples, stage) => {
    assert.equal(samples.length, 3);
    assert.equal(
      new Set(samples.map((sample) => sample.hash)).size,
      3,
      `${stage}: Top, Front and Isometric produce different rendered WebGPU canvas pixels.`,
    );
  };
  for (const type of ['PerspectiveCamera', 'OrthographicCamera']) {
    if ((await camera()).type !== type) {
      await projection.click();
      await waitProjection(type);
    }
    const baseline = await camera();
    const distance = Math.hypot(
      ...baseline.position.map((value, axis) => value - baseline.target[axis]),
    );
    const pixelSamples = [];
    for (const [label, direction] of presetViews) {
      const frame = await orbitCanvas.evaluate((canvas) =>
        Number(canvas.parentElement.dataset.renderCount),
      );
      await button(label).click();
      await waitPreset(type, direction);
      await waitForAsync(
        page,
        async (previous) => {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          return Number(document.querySelector('.pcb-model-canvas').dataset.renderCount) > previous;
        },
        frame,
      );
      const current = await camera();
      assert.equal(await visualization.isVisible(), true, `${label} keeps Visualization expanded.`);
      assert.equal(await button('Visualization').getAttribute('aria-expanded'), 'true');
      assert.equal(await visualization.locator('.model-view-controls > button:visible').count(), 7);
      assert.equal(current.type, type, `${label} retains its projection.`);
      assert.ok(Math.abs(current.zoom - baseline.zoom) < 1e-8, `${label} retains zoom.`);
      assert.ok(
        Math.abs(current.span - baseline.span) < 1e-8,
        `${label} retains target-plane scale.`,
      );
      for (let axis = 0; axis < 3; axis++)
        assert.ok(
          Math.abs(current.target[axis] - baseline.target[axis]) < 1e-8,
          `${label} retains its orbit target.`,
        );
      assert.ok(
        Math.abs(
          Math.hypot(...current.position.map((value, axis) => value - current.target[axis])) -
            distance,
        ) < 1e-8,
        `${label} retains the camera distance.`,
      );
      assert.deepEqual(
        current.up,
        label === 'Top view' || label === 'Bottom view' ? [0, 1, 0] : [0, 0, 1],
      );
      if (['Top view', 'Front view', 'Isometric view'].includes(label))
        pixelSamples.push(await captureViewPixels(type, label));
    }
    assertDifferentViewPixels(pixelSamples, type);
  }
  await projection.click();
  await waitProjection('PerspectiveCamera');
  await button('Top view').click();
  await waitPreset('PerspectiveCamera', [0, 0, 1]);
  assert.deepEqual(
    requests,
    presetRequests,
    'View presets reuse all loaded models and footprint details.',
  );
  assert.ok(
    Math.abs((await camera()).span - beforeTop.span) < 1e-8,
    'Top view keeps perspective zoom.',
  );
  assert.equal(
    await page.evaluate(() => window.created),
    1,
    'Projection toggles retain the renderer.',
  );
  assert.ok(await page.evaluate(() => window.originalScene === Object.values(window.scenes)[0]));
  assert.deepEqual(
    requests,
    { models: 2, details: 2 },
    'Projection changes make no model requests.',
  );
  const beforeFilterCamera = await camera();
  await openSelectionFilters();
  assert.deepEqual(
    await filterStyle(),
    schematicFilterStyle,
    'Assembly uses the shared compact two-column Selection grid and leading checkboxes.',
  );
  const allModelItems = selectionFilters.getByRole('checkbox', { name: 'All items', exact: true });
  const modelCategories = ['Solids', 'Faces', 'Edges'];
  assert.equal(await allModelItems.isChecked(), true);
  await allModelItems.uncheck();
  for (const name of modelCategories) assert.equal(await checkbox(name).isChecked(), false);
  assert.equal(await allModelItems.evaluate((input) => input.indeterminate), false);
  assert.equal(
    await page.locator('.pcb-model-canvas').getAttribute('data-models-visible'),
    'true',
    'All items changes eligibility without hiding displayed components.',
  );
  await checkbox('Solids').check();
  assert.equal(await allModelItems.isChecked(), false);
  assert.equal(await allModelItems.evaluate((input) => input.indeterminate), true);
  assert.equal(await checkbox('Faces').isChecked(), false);
  await allModelItems.check();
  for (const name of modelCategories) assert.equal(await checkbox(name).isChecked(), true);
  assert.equal(await allModelItems.evaluate((input) => input.indeterminate), false);
  assert.equal(await checkbox('Solids').isChecked(), true);
  await checkbox('Solids').uncheck();
  assert.equal(await allModelItems.evaluate((input) => input.indeterminate), true);
  await closeSelectionFilters();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.modelsSelectable === 'false',
  );
  sameCamera(await camera(), beforeFilterCamera);
  assert.equal(
    await page.locator('.pcb-model-canvas').getAttribute('data-models-visible'),
    'true',
    'Disabling Assembly selection retains displayed component models.',
  );
  assert.equal(await page.evaluate(() => window.created), 1);
  assert.ok(await page.evaluate(() => window.originalScene === Object.values(window.scenes)[0]));
  assert.deepEqual(requests, { models: 2, details: 2 });
  await openVisualization('Objects');
  await checkbox('Show components').click();
  await checkbox('Show silkscreen').click();
  assert.equal(await visualization.isVisible(), true, 'Visibility toggles retain their drawer.');
  await closeVisualization();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.modelsVisible === 'false',
  );
  const savedCamera = await camera();
  const warmRequests = { ...requests };
  await button('Layout').click();
  await page.getByTestId('layout-canvas').waitFor();
  const paused = await page.locator('.pcb-model-canvas').getAttribute('data-render-count');
  await page.waitForTimeout(200);
  assert.equal(
    await page.locator('.pcb-model-canvas').getAttribute('data-render-count'),
    paused,
    'Hidden Assembly stops rendering.',
  );
  await button('Assembly').click();
  await ready();
  assert.ok(
    await page.evaluate(
      () => window.originalCanvas === document.querySelector('.pcb-model-canvas canvas'),
    ),
    'Layout round trip retains the WebGPU canvas.',
  );
  assert.equal(await page.evaluate(() => window.created), 1);
  sameCamera(await camera(), savedCamera);
  assert.deepEqual(requests, warmRequests, 'Layout round trip makes no model/detail requests.');
  await openSelectionFilters();
  assert.equal(
    await checkbox('Solids').isChecked(),
    false,
    'The current project retains Assembly selection filters across view switches.',
  );
  await closeSelectionFilters();
  await openVisualization();
  assert.equal(
    await visualization
      .getByRole('tab', { name: 'Objects', exact: true })
      .getAttribute('aria-selected'),
    'true',
    'View switches retain the Assembly visualization tab.',
  );
  assert.equal(await checkbox('Show components').isChecked(), false);
  assert.equal(await checkbox('Show silkscreen').isChecked(), false);
  await openVisualization('Views');
  assert.equal(await projection.getAttribute('aria-pressed'), 'false');
  await closeVisualization();
  await button('Source').click();
  await selectSourceFile(page, 'board-0.kicad_pcb');
  const originalNativeSource = await readSource(page);
  assert.match(originalNativeSource, /^\(kicad_pcb\b/);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  const sourcePanel = page.getByRole('region', { name: 'Project source', exact: true });
  await sourcePanel.locator('.cm-editor').evaluate((element) => {
    window.retainedSourceEditor = element;
  });
  const assertSourceWithoutDrawers = async () => {
    for (const name of ['Visualization', 'Selection']) {
      assert.equal(await sourcePanel.getByRole('button', { name, exact: true }).count(), 0);
      assert.equal(await sourcePanel.getByRole('group', { name, exact: true }).count(), 0);
    }
    assert.equal(await sourcePanel.locator('.editor-display-drawers').count(), 0);
    assert.equal(
      await sourcePanel
        .locator('.cm-editor')
        .evaluate((element) => element === window.retainedSourceEditor),
      true,
      'Source retains the same editor across view switches without display drawers.',
    );
  };

  // Every mode keeps List and Git actions. Drawing modes keep display drawers.
  // Exercise their bounds at both sizes and surface themes.
  const screenshotSidebar = async (mode, width, theme) => {
    const dock = page.locator(
      {
        Schematic: '.schematic-properties-dock:visible',
        Layout: '.layout-sidebar:visible',
        Assembly: '.model-properties-dock:visible',
      }[mode],
    );
    const disclosures = ['Properties', 'Visualization', 'Selection'].map((name) =>
      dock.getByRole('button', { name, exact: true }),
    );
    const expanded = await Promise.all(
      disclosures.map(async (control) => (await control.getAttribute('aria-expanded')) === 'true'),
    );
    for (let index = 0; index < disclosures.length; index++)
      if (!expanded[index]) await disclosures[index].click();
    await dock.screenshot({
      path: `${uiOutput}/sidebar-${mode.toLowerCase()}-${width}-${theme}.png`,
    });
    for (let index = 0; index < disclosures.length; index++)
      if (!expanded[index]) await disclosures[index].click();
  };
  for (const viewport of [
    { width: 1120, height: 760 },
    { width: 1480, height: 920 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
      for (const mode of ['Schematic', 'Layout', 'Assembly', 'Source']) {
        await button(mode).click();
        if (mode === 'Assembly') await ready();
        if (mode === 'Source')
          await page.getByRole('textbox', { name: 'Project file source', exact: true }).waitFor();
        await assertEditorViewControls(page, mode);
        await assertToolbarOrder(mode);
        await button('List').click();
        await partsList.waitFor();
        const listBounds = await partsList.boundingBox();
        assert.ok(listBounds.x >= 24 && listBounds.y >= 24);
        assert.ok(Math.abs(listBounds.x + listBounds.width / 2 - viewport.width / 2) < 2);
        assert.ok(listBounds.x + listBounds.width <= viewport.width);
        assert.ok(listBounds.y + listBounds.height <= viewport.height);
        await partsList.getByText('No components', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await partsList.waitFor({ state: 'hidden' });
        assert.equal(
          await button('List').evaluate((element) => element === document.activeElement),
          true,
          `${mode} restores focus to the List trigger.`,
        );
        if (mode === 'Layout') {
          const sidebar = page.getByRole('complementary', { name: 'Layout sidebar', exact: true });
          await openSelectionFilters();
          const filters = sidebar.getByRole('group', { name: 'Selection', exact: true });
          assert.equal(
            await filters.evaluate((element) => !!element.closest('.layout-sidebar')),
            true,
            'Layout filters remain in their dock.',
          );
          assert.deepEqual(
            await filters
              .getByRole('checkbox')
              .evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label'))),
            [
              'All items',
              'Locked items',
              'Footprints',
              'Text',
              'Tracks',
              'Vias',
              'Pads',
              'Graphics',
              'Zones',
              'Rules',
            ],
            'Layout retains its selection categories in row-major order.',
          );
          assert.equal(
            await filters.getByRole('checkbox', { name: 'Other items', exact: true }).count(),
            0,
          );
          await page.screenshot({
            path: `${uiOutput}/selection-filters-layout-${viewport.width}-${theme}.png`,
          });
          await closeDisplayDrawer(page, 'Selection');
          await openVisualization();
          assert.equal(
            await visualization.evaluate((element) => !!element.closest('.layout-sidebar')),
            true,
            'Layout appearance remains in its dock.',
          );
          assert.deepEqual(await sidebar.getByRole('tab').allTextContents(), [
            'Layers',
            'Objects',
            'Nets',
            'Tags',
          ]);
          const [bounds, drawing] = await Promise.all([
            sidebar.boundingBox(),
            page.getByTestId('layout-canvas').boundingBox(),
          ]);
          assert.ok(
            bounds.x >= drawing.x + drawing.width - 1 && bounds.x + bounds.width <= viewport.width,
          );
          assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height);
          await sidebar.getByRole('tab', { name: 'Objects', exact: true }).click();
          const colors = await sidebar
            .locator('.layout-layer-swatch')
            .first()
            .evaluate((swatch) => {
              const board = document.querySelector('.layout-editor');
              const token = getComputedStyle(board).getPropertyValue('--pcb-silk-front').trim();
              const expected = document.createElement('span');
              expected.style.backgroundColor = token;
              document.body.append(expected);
              const expectedColor = getComputedStyle(expected).backgroundColor;
              expected.remove();
              return { actual: getComputedStyle(swatch).backgroundColor, expected: expectedColor };
            });
          assert.notEqual(colors.actual, 'rgba(0, 0, 0, 0)');
          assert.equal(
            colors.actual,
            colors.expected,
            'Docked appearance swatches match the board palette.',
          );
          await page.screenshot({
            path: `${uiOutput}/visualization-layout-${viewport.width}-${theme}.png`,
          });
          await screenshotSidebar(mode, viewport.width, theme);
          await page.getByTestId('layout-canvas').focus();
          continue;
        }
        if (mode === 'Source') {
          await assertSourceWithoutDrawers();
          await page.screenshot({
            path: `${uiOutput}/source-editor-${viewport.width}-${theme}.png`,
          });
          continue;
        } else {
          assert.equal(await button('Selection').isEnabled(), true);
          await openSelectionFilters();
          const filterTriggerBounds = await button('Selection').boundingBox();
          const filterBounds = await selectionFilters.boundingBox();
          assert.ok(
            filterBounds.x >= 0 &&
              filterBounds.y >= 0 &&
              filterBounds.y >= filterTriggerBounds.y + filterTriggerBounds.height - 1,
            'Selection keeps its disclosure above its content.',
          );
          assert.ok(filterBounds.x + filterBounds.width <= viewport.width);
          assert.ok(filterBounds.y + filterBounds.height <= viewport.height);
          assert.ok(filterBounds.width >= 224, `${mode} retains readable filter rows.`);
          assert.deepEqual(
            await selectionFilters
              .getByRole('checkbox')
              .evaluateAll((inputs) =>
                inputs.map(
                  (input) =>
                    input.getAttribute('aria-label') || input.closest('label').textContent.trim(),
                ),
              ),
            {
              Schematic: ['All', 'Symbols', 'Wires', 'Labels', 'Text', 'Sheets'],
              Assembly: ['All items', 'Solids', 'Faces', 'Edges'],
            }[mode],
            `${mode} exposes only its own selectable object categories.`,
          );
          await page.screenshot({
            path: `${uiOutput}/selection-filters-${mode.toLowerCase()}-${viewport.width}-${theme}.png`,
          });
          await closeSelectionFilters();
          await openSelectionFilters();
          await closeDisplayDrawer(page, 'Selection');
          await selectionFilters.waitFor({ state: 'hidden' });
        }
        await openVisualization(mode === 'Assembly' ? 'Objects' : undefined);
        const bounds = await visualization.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.y >= 0);
        assert.ok(bounds.x + bounds.width <= viewport.width);
        assert.ok(bounds.y + bounds.height <= viewport.height);
        assert.ok(bounds.width >= 224, `${mode} retains readable display rows.`);
        assert.deepEqual(
          await visualization.getByRole('tab').allTextContents(),
          {
            Schematic: ['Objects', 'Nets', 'Tags'],
            Assembly: ['Views', 'Objects', 'Nets', 'Tags'],
          }[mode],
          `${mode} exposes its visualization tabs in the drawer.`,
        );
        const rows = await visualization.locator('.editor-visibility-row').evaluateAll((elements) =>
          elements.map((element) => {
            const row = element.getBoundingClientRect();
            const checkbox = element
              .querySelector('input[type="checkbox"]')
              ?.getBoundingClientRect();
            return {
              height: row.height,
              checkboxRight: checkbox ? row.right - checkbox.right : null,
            };
          }),
        );
        assert.ok(rows.length > 0);
        for (const row of rows) {
          assert.ok(row.height >= 26, `${mode} retains a 26 px display row target.`);
          if (row.checkboxRight !== null)
            assert.ok(
              row.checkboxRight >= 0 && row.checkboxRight <= 10,
              `${mode} aligns each display checkbox at its row's right edge.`,
            );
        }
        await page.screenshot({
          path: `${uiOutput}/visualization-${mode.toLowerCase()}-${viewport.width}-${theme}.png`,
        });
        await screenshotSidebar(mode, viewport.width, theme);
        await closeVisualization();
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  assert.equal(await readSource(page), originalNativeSource);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);

  // Source retains its editor, default presentation, draft, selection and local
  // undo/redo history without reserving room for drawing controls.
  const sourceEditor = page.getByRole('textbox', { name: 'Project file source', exact: true });
  await sourceEditor.focus();
  await sourceEditor.press('ControlOrMeta+End');
  await page.keyboard.insertText(' ');
  await sourceEditor.press('ControlOrMeta+Home');
  await sourceEditor.press('ArrowRight');
  const pendingSource = await inspectSource();
  assert.equal(pendingSource.text, originalNativeSource + ' ');
  assert.equal(pendingSource.undo, 1);
  assert.equal(await canApplySourceEdits(page), true);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  await assertSourceWithoutDrawers();
  assert.deepEqual(await inspectSource(), pendingSource);
  assert.equal(await sourcePanel.locator('.cm-lineNumbers').count(), 1);
  assert.ok((await sourcePanel.locator('.cm-highlightSpace').count()) > 0);
  assert.equal(await sourcePanel.locator('.cm-lineWrapping').count(), 0);
  assert.equal(await canApplySourceEdits(page), true);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  await sourceEditor.focus();
  await sourceEditor.press('ControlOrMeta+z');
  assert.equal((await inspectSource()).text, originalNativeSource);
  await sourceEditor.press('ControlOrMeta+Shift+z');
  assert.equal((await inspectSource()).text, pendingSource.text);
  await sourceEditor.press('ControlOrMeta+z');
  assert.equal(await canApplySourceEdits(page), false);
  await page.locator('.project-navigation .dirty-dot').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);

  // Opening List shares Source's existing validated-transaction boundary.
  // An invalid draft remains editable in Source instead of opening the list.
  await sourceEditor.press('ControlOrMeta+End');
  await page.keyboard.insertText(' invalid');
  const invalidSource = await inspectSource();
  await button('List').click();
  await page.locator('.source-editor-error').waitFor();
  assert.equal(await sourceEditor.isVisible(), true);
  assert.equal(await partsList.count(), 0);
  assert.equal((await inspectSource()).text, invalidSource.text);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  await assertSourceWithoutDrawers();
  assert.deepEqual(await inspectSource(), invalidSource);
  const invalidNotice = page.locator('.workbench-operation-notice');
  await invalidNotice.getByText('Unexpected trailing file content.', { exact: true }).waitFor();
  await invalidNotice.getByRole('button', { name: 'Dismiss message' }).click();
  await invalidNotice.waitFor({ state: 'hidden' });
  await sourceEditor.focus();
  await sourceEditor.press('ControlOrMeta+z');
  assert.equal((await inspectSource()).text, originalNativeSource);
  assert.equal(await canApplySourceEdits(page), false);
  await page.locator('.project-navigation .dirty-dot').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await button('Assembly').click();
  await ready();
  await openVisualization('Views');
  assert.equal(await projection.getAttribute('aria-pressed'), 'false');
  await closeVisualization();
  await selectProject(1);
  await button('Assembly').click();
  await ready();
  await openVisualization('Views');
  assert.equal(
    await projection.getAttribute('aria-pressed'),
    'true',
    'Each project starts with its own projection.',
  );
  await closeVisualization();
  assert.deepEqual(requests, warmRequests, 'A second board reuses the shared CPU model cache.');
  await selectProject(0);
  await ready();
  assert.ok(
    await page.evaluate(
      () => window.originalCanvas === document.querySelector('.pcb-model-canvas canvas'),
    ),
    'Project switching retains the original canvas.',
  );
  sameCamera(await camera(), savedCamera);
  await openVisualization('Views');
  assert.equal(await projection.getAttribute('aria-pressed'), 'false');
  const resumedPixels = [];
  assert.ok(
    await page.evaluate(() =>
      window.graphicsContexts.attached.get(window.originalCanvas) === window.originalGPU &&
      !window.originalGPU.lost
    ),
    'Switching projects retains the configured WebGPU surface.',
  );
  for (const [label, direction] of presetViews.filter(([label]) =>
    ['Top view', 'Front view', 'Isometric view'].includes(label),
  )) {
    await button(label).click();
    await waitPreset('PerspectiveCamera', direction);
    assert.equal(await visualization.isVisible(), true);
    resumedPixels.push(await captureViewPixels('resumed-project', label));
  }
  assertDifferentViewPixels(resumedPixels, 'Retained project after Assembly and project switching');
  await button('Top view').click();
  await waitPreset('PerspectiveCamera', [0, 0, 1]);
  const idleTop = await captureViewPixels('idle-before-repeat', 'Top view');
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await button('Top view').click();
  await waitPreset('PerspectiveCamera', [0, 0, 1]);
  await waitForAsync(
    page,
    async (previous) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return Number(document.querySelector('.pcb-model-canvas').dataset.renderCount) > previous;
    },
    idleTop.frame,
  );
  const repeatedTop = await captureViewPixels('idle-after-repeat', 'Top view');
  assert.equal(
    repeatedTop.hash,
    idleTop.hash,
    'Selecting the already-current idle view retains the complete rendered picture.',
  );
  sameCamera(await camera(), savedCamera);
  await closeVisualization();
  await button('Home').click();
  await selectProject(0);
  await ready();
  assert.equal(await page.evaluate(() => window.created), 2);
  assert.deepEqual(requests, warmRequests);

  // Hidden edits are coalesced, then placed from cached meshes on return.
  await button('Source').click();
  const changed = await readNativeProject(page);
  changed.pcb.footprints[0].x += 3;
  await fillNativeProject(page, changed);
  await applySourceEdits(page);
  changed.pcb.footprints[0].x += 2;
  await fillNativeProject(page, changed);
  await applySourceEdits(page);
  assert.equal(
    await page.evaluate(() => window.created),
    2,
    'Hidden board edits defer rebuilding.',
  );
  await button('Assembly').click();
  await ready();
  assert.equal(await page.evaluate(() => window.created), 3);
  assert.deepEqual(
    requests,
    warmRequests,
    'Board edits reuse completed meshes and footprint metadata.',
  );
  sameCamera(await camera(), savedCamera);
  const placed = await page.evaluate(
    (id) =>
      window.scenes[id].children[0].children
        .flatMap((group) => group.children)
        .filter((object) => object.type === 'Group')
        .map((object) => object.position.x),
    projects[0].pcb.id,
  );
  assert.ok(placed.includes(15), 'Assembly uses the latest board placement.');
  await page.keyboard.press('ControlOrMeta+z');
  await ready();
  assert.deepEqual(requests, warmRequests, 'Undo reuses models too.');

  // A later board edit retries failed requests while reusing successful models.
  await button('Source').click();
  const failing = await readNativeProject(page);
  failing.pcb.footprints[0].libraryId = 'Fixture:Retry';
  rejectNextModel = true;
  await fillNativeProject(page, failing);
  await applySourceEdits(page);
  await button('Assembly').click();
  await ready();
  await button('Rule').click();
  await page.getByRole('heading', { name: 'ARC', exact: true }).waitFor();
  const failedModel = button('Locate J1: Fixture model unavailable. Retry.');
  await failedModel.waitFor();
  assert.equal(await failedModel.getAttribute('data-severity'), 'error');
  assert.equal(rejectNextModel, false, 'The fixture rejected the uncached model request.');
  await button('Close Rule').click();
  const failedRequests = requests.models;
  await button('Source').click();
  failing.pcb.footprints[0].x += 1;
  await fillNativeProject(page, failing);
  await applySourceEdits(page);
  await button('Assembly').click();
  await ready();
  assert.equal(requests.models, failedRequests + 1);
  await button('Rule').click();
  await page.getByRole('heading', { name: 'ARC', exact: true }).waitFor();
  await button('Recheck ARC').waitFor();
  assert.equal(await failedModel.count(), 0, 'A successful retry clears the ARC error.');
  await button('Close Rule').click();

  // Closing a clean project releases its retained renderer.
  await selectProject(1);
  const disposed = await page.evaluate(() => window.disposed);
  await projectButton(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await page.waitForFunction((before) => window.disposed > before, disposed);
  assert.deepEqual(errors, []);
  console.log('Retained views', await verifyGraphicsContexts(page));
  console.log(
    'Selection and Visualization: four-mode project toolbar order, retained drawing-mode display drawers, current-mode filter categories, window/drawer bounds at 1120/1480 px in light/dark themes, Escape/focus restoration, Source without display drawers and retained editor/text/selection/undo/dirty invariants passed. Assembly: orthographic/perspective projection, preserved camera/scale, context-menu/wheel zoom without floating controls, retained scenes/camera/display/selection filters, paused hidden rendering, project/Home/Layout/Source round trips, shared model cache, deferred edits, undo, retry and renderer disposal passed.',
  );
} catch (cause) {
  if (cause !== focusedLayoutComplete) {
    if (process.argv.includes('--status-layout')) {
      const failedPage = browser.contexts()[0]?.pages()[0];
      await failedPage?.screenshot({ path: `${uiOutput}/model-status-layout-failure.png` });
      console.error((await failedPage?.locator('body').innerText())?.slice(-3000));
    }
    throw cause;
  }
} finally {
  await browser.close();
}
