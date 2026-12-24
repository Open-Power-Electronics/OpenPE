import { flybackInspector } from './flyback-edit-helpers.mjs';
import { startSketchProfiles, extrudeProfile } from './model-tool-test-helpers.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { createLibraryService } from '../server/libraries.mjs';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

import { prepareExampleFootprints } from '../server/example-footprints.mjs';
import { prepareProjectModelFiles } from '../server/project-model-files.mjs';
import { createSimulationModelStore } from '../server/example-models.mjs';
import { createEnclosureStep } from '../server/enclosure-step.mjs';
import { createModelCadPreviewService } from '../server/model-cad-kernel.mjs';
import { atomicWrite } from '../server/atomic-write.mjs';
import {
  fillSource,
  readNativeFiles,
  readNativeProject,
  readSource,
  selectSourceFile,
} from './source-editor-test-helpers.mjs';

// One real EMC project through DesktopWorkspace, Core and native Source. Library
// ports use pinned offline files. The picker is fixed to a fresh test folder;
// Save, native reopening and STEP use the real host implementations. No Electron,
// user destinations, provider, solver or network download is involved.
const { modelCadFromProject } = await tsImport(
  '../lib/model-cad.ts',
  import.meta.url,
);
const { modelCadMachining } = await tsImport(
  '../lib/model-cad-machining.ts',
  import.meta.url,
);
const { padDrillPosition } = await tsImport('../lib/pcb-layout.ts', import.meta.url);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../lib/appearance.ts',
  import.meta.url,
);
const { parseProject, serializeProject } = await tsImport('../lib/project.ts', import.meta.url);
const { defaultAgentPreferences, restoreWorkspace } = await tsImport(
  '../lib/workspace-state.ts',
  import.meta.url,
);
const { projectNetGroups } = await tsImport('../lib/project-net-groups.ts', import.meta.url);
const electricalTopology = (circuit) =>
  projectNetGroups(circuit)
    .map((group) => ({
      pins: [...group.pins].sort(),
      labels: group.labels
        .map((index) => [circuit.labels[index].id, circuit.labels[index].text])
        .sort((a, b) => a[0].localeCompare(b[0])),
    }))
    .filter((group) => group.pins.length || group.labels.length)
    .map((group) => JSON.stringify(group))
    .sort();
const { projectNativeFiles, projectFromNativeFiles } = await tsImport(
  '../lib/kicad-project.ts',
  import.meta.url,
);
const require = createRequire(import.meta.url);
const { createNativeSave } = require('../electron/native-save.cjs');
const { FileGrants } = require('../electron/file-grants.cjs');
const { readNativeProject: readNativeProjectFile } = require('../electron/native-project.cjs');
const example = await readNativeProjectFile(
  path.resolve('examples/emc-flyback/emc-flyback.kicad_pro'),
);
const source = serializeProject(projectFromNativeFiles(example));
const fileGrants = new FileGrants();
const projectId = '00000000-0000-4000-8000-000000000024';
let recovery = restoreWorkspace({
  version: 2,
  documents: [
    {
      id: projectId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'emc-flyback.kicad_pro',
      exampleKey: null,
      localExample: false,
      sessions: [{ id: 'emc-editing', messages: [], draft: '' }],
      activeSessionId: 'emc-editing',
    },
  ],
  activeDocumentId: projectId,
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: defaultAgentPreferences.models,
});
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react';import{createRoot}from'react-dom/client';import Workspace from './components/DesktopWorkspace';createRoot(document.getElementById('root')).render(<Workspace/>);",
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/emc-editing-workflow/bundle',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href' },
  plugins: [
    {
      name: 'expose-workflow-capability-host',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]Workbench\.tsx$/ }, async (args) => {
          const source = await readFile(args.path, 'utf8');
          const marker = '  originRef.current = { active, fileId };';
          assert.ok(source.includes(marker));
          return {
            contents: source.replace(
              marker,
              '  if (active) window.workflowCapabilityHost = capabilityHost;\n' + marker,
            ),
            loader: 'tsx',
            resolveDir: path.dirname(args.path),
          };
        });
      },
    },
  ],
});
// Exercise the real Layout workers on the way into and out of Assembly.
const workers = await build({
  entryPoints: [
    'components/pcbRuleCheck.worker.ts',
    'components/pcbTagPaths.worker.ts',
    'components/pcbDisplay.worker.ts',
    'components/pcbFill.worker.ts',
    'components/pcbCommitFill.worker.ts',
    'components/pcbZoneClip.worker.ts',
  ],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'esm',
  outdir: 'test-results/emc-editing-workflow/bundle',
});
const workerFiles = new Map(
  workers.outputFiles.map((file) => ['/' + path.basename(file.path, '.js') + '.ts', file]),
);
await mkdir('test-results/emc-editing-workflow', { recursive: true });
const nativeDirectory = await mkdtemp(path.resolve('test-results/emc-editing-workflow/native-'));
const nativeFile = path.join(nativeDirectory, 'emc-flyback.kicad_pro');
const modelStore = createSimulationModelStore(nativeDirectory, async () => {
  throw new Error('Native EMC Save must use pinned offline models.');
});
const nativeSave = createNativeSave({
  parseProject,
  projectNativeFiles,
  fileGrants,
  atomicWrite,
  showSaveDialog: async () => ({ canceled: false, filePath: nativeFile }),
  prepareProjectFiles: async (project, file, sourceFile) => {
    await prepareExampleFootprints(project, file);
    await prepareProjectModelFiles(
      project,
      file,
      sourceFile,
      modelStore,
      new AbortController().signal,
    );
  },
});
const libraries = createLibraryService({ dataDir: '.openpe/emc-editing-workflow' });
const kernel = createModelCadPreviewService();
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('EMC editing must use pinned offline resources.');
};
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    channel:
      process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  });
  const page = await browser.newPage({ viewport: { width: 1520, height: 980 } });
  page.setDefaultTimeout(20000);
  const errors = [],
    requests = [],
    modelRequests = new Set();
  const previews = new WeakMap();
  page.on('requestfailed', (request) => previews.get(request)?.abort());
  let saves = 0,
    ignoreRecoveryWrites = false;
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.exposeFunction('workflowNewFile', () => fileGrants.create());
  await page.exposeFunction('workflowAcceptOpen', (openId) => {
    assert.equal(openId, 1);
    return fileGrants.create(nativeFile);
  });
  await page.exposeFunction('workflowOpen', async () => ({
    source: serializeProject(projectFromNativeFiles(await readNativeProjectFile(nativeFile))),
    name: path.basename(nativeFile),
    native: true,
    openId: 1,
  }));
  await page.exposeFunction('workflowSave', async (options) => {
    const result = await nativeSave(options);
    saves++;
    return result;
  });
  await page.exposeFunction('workflowExportStep', async (options) => {
    const bytes = await createEnclosureStep(parseProject(options.source));
    assert.ok(bytes.toString('ascii').includes('MANIFOLD_SOLID_BREP('));
    assert.ok(
      bytes.toString('ascii').includes('CYLINDRICAL_SURFACE('),
      'The exported plate retains analytical drilled holes.',
    );
    await writeFile(path.join(nativeDirectory, 'emc-assembly.step'), bytes);
    return { name: 'emc-assembly.step' };
  });
  await page.addInitScript(() => {
    window.workflowExports = [];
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
      connection: async () => ({ base: 'http://localhost', token: 'emc-workflow' }),
      newFile: () => window.workflowNewFile(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      open: () => window.workflowOpen(),
      acceptOpen: (openId) => window.workflowAcceptOpen(openId),
      save: (options) => window.workflowSave(options),
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
      historyList: async () => ({ version: '', commits: [], more: false, needsSave: true }),
      exportEnclosure: async (options) => {
        window.workflowExports.push(options);
        return window.workflowExportStep(options);
      },
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    const worker = workerFiles.get(url.pathname);
    if (worker) return route.fulfill({ contentType: 'text/javascript', body: worker.text });
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST' && !ignoreRecoveryWrites)
        recovery = route.request().postDataJSON();
      return route.fulfill({ json: recovery });
    }
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: defaultAppearance });
    if (url.pathname === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (url.pathname === '/api/model-cad/preview') {
      const request = route.request();
      const control = new AbortController();
      previews.set(request, control);
      try {
        const json = await kernel.preview(request.postDataJSON().object, control.signal);
        if (!control.signal.aborted) await route.fulfill({ json });
      } catch (error) {
        if (!control.signal.aborted) throw error;
      } finally {
        previews.delete(request);
      }
      return;
    }
    if (url.pathname === '/pcb-geometry-worker.js' || url.pathname === '/pcb-geometry.wasm')
      return route.fulfill({
        contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'application/wasm',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (url.pathname === '/api/libraries/footprints') {
      requests.push(url.searchParams.get('id'));
      return route.fulfill({
        json: await libraries.request({
          action: 'detail',
          kind: 'footprints',
          id: url.searchParams.get('id'),
        }),
      });
    }
    if (url.pathname === '/api/library-model') {
      const id = url.searchParams.get('id'),
        index = Number(url.searchParams.get('index'));
      modelRequests.add(`${id}:${index}`);
      return route.fulfill({ json: await libraries.model(id, index) });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname.startsWith('/api/'))
      throw new Error(`Unexpected workflow API: ${url.pathname}`);
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="root"></div>',
    });
  });
  const mount = async () => {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    for (const output of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
      await page.addStyleTag({ content: output.text });
    await page.addScriptTag({
      content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
    });
  };
  await mount();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const schematic = page.getByTestId('schematic-canvas');
  const layout = page.getByTestId('layout-canvas');
  const canvases = {
    Schematic: schematic,
    Layout: layout,
    Assembly: page.locator('.pcb-model-canvas'),
  };
  // Inactive editors stay mounted. Wait for the requested canvas before
  // measuring it or using a history action shared by all three toolbars.
  async function openEditor(editor) {
    await button(editor).click();
    await canvases[editor].waitFor({ state: 'visible' });
  }
  const historyButton = (editor, name) =>
    page
      .getByRole('group', { name: `${editor} tools`, exact: true })
      .getByRole('button', { name, exact: true });
  async function showAssembly(project) {
    await openEditor('Assembly');
    const count = modelCadFromProject(project).objects.length;
    await page.waitForFunction(
      (count) => {
        const view = document.querySelector('.pcb-model-canvas');
        return (
          view?.dataset.modelImport === 'ready' &&
          Number(view.dataset.modelInstances) > 0 &&
          Number(view.dataset.cadObjects) === count &&
          view.querySelector('canvas')?.width > 0 &&
          !document.querySelector('.model-loading-overlay, .pcb-model-status')
        );
      },
      count,
      { timeout: 90000 },
    );
  }
  const native = async () => {
    await button('Source').click();
    return readNativeFiles(page);
  };
  const nativeProject = async () => {
    await button('Source').click();
    return readNativeProject(page);
  };
  const clean = async () =>
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await schematic.waitFor();
  const original = await native();
  const byName = (bundle) => ({
    ...bundle,
    files: [...bundle.files].sort((a, b) => a.name.localeCompare(b.name)),
  });
  assert.deepEqual(byName(original), byName(example));
  const baseline = await readNativeProject(page);
  assert.equal(baseline.schematic.parts.length, 150);
  assert.equal(baseline.pcb.footprints.length, 88);
  assert.equal(baseline.pcb.tracks.length, 336);
  await clean();

  // Find a real resistor through the public list, edit it, visit both other
  // editors, then undo from Layout. All native files must recover exact bytes.
  await openEditor('Schematic');
  const resistor = schematic.getByTestId('part-R1');
  const drawingBounds = await schematic.boundingBox();
  assert.ok(drawingBounds);
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(
      drawingBounds.x + drawingBounds.width * 0.25,
      drawingBounds.y + drawingBounds.height * 0.5,
    );
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(
      drawingBounds.x + drawingBounds.width * 0.9,
      drawingBounds.y + drawingBounds.height * 0.5,
      { steps: 4 },
    );
    await page.mouse.up({ button: 'middle' });
  }
  const visibleResistor = () =>
    resistor.evaluate((node) => {
      const body = node.getBoundingClientRect();
      const drawing = node.ownerSVGElement.getBoundingClientRect();
      return (
        body.left >= drawing.left &&
        body.right <= drawing.right &&
        body.top >= drawing.top &&
        body.bottom <= drawing.bottom
      );
    });
  assert.equal(await visibleResistor(), false, 'The EMC resistor starts outside the panned view.');
  await button('List').click();
  const partsList = page.getByRole('dialog', { name: 'List', exact: true });
  const partsSearch = partsList.getByRole('textbox', { name: 'Search parts', exact: true });
  const listedParts = baseline.schematic.parts.filter((part) => !part.ref.startsWith('#'));
  assert.equal(listedParts.length, 93);
  assert.equal(await partsList.locator('.parts-panel-row').count(), listedParts.length);
  assert.equal(await partsSearch.evaluate((node) => document.activeElement === node), true);
  const partsWidth = partsList.getByRole('button', {
    name: 'Resize list left',
    exact: true,
  });
  const stepsToMinimum = Math.ceil(((await partsList.boundingBox()).width - 340) / 16);
  for (let i = 0; i < stepsToMinimum; i++) await partsWidth.press('ArrowRight');
  assert.ok(Math.abs((await partsList.boundingBox()).width - 340) < 1);
  const partsHeader = partsList.locator('.parts-panel-navigation');
  const headerBeforeScroll = await partsHeader.boundingBox();
  await partsList.locator('.dialog-content').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const compactList = await partsList.evaluate((dialog) => {
    const content = dialog.querySelector('.dialog-content');
    const search = dialog.querySelector('input');
    const heading = dialog.querySelector('.parts-panel-navigation');
    const lastLocate = [...dialog.querySelectorAll('.parts-panel-locate')].at(-1);
    const bounds = dialog.getBoundingClientRect();
    return {
      scrolled: content.scrollTop > 0,
      horizontalOverflow: content.scrollWidth - content.clientWidth,
      searchRight: search.getBoundingClientRect().right,
      locateRight: lastLocate.getBoundingClientRect().right,
      right: bounds.right,
      headingTop: heading.getBoundingClientRect().top,
    };
  });
  assert.equal(compactList.scrolled, true);
  assert.ok(
    compactList.horizontalOverflow <= 1,
    'Dense parts remain within the minimum panel width.',
  );
  assert.ok(
    compactList.searchRight < compactList.right && compactList.locateRight < compactList.right,
  );
  assert.ok(
    Math.abs(compactList.headingTop - headerBeforeScroll.y) <= 1,
    'Search and column headings remain visible while scrolling.',
  );
  await page.screenshot({ path: 'test-results/emc-editing-workflow/parts-search-compact.png' });
  await partsWidth.press('Home');
  await partsList.locator('.dialog-content').evaluate((node) => {
    node.scrollTop = 0;
  });
  await partsSearch.fill('no such EMC component');
  await partsList.getByText('No matching components', { exact: true }).waitFor();
  assert.equal(await partsList.locator('.parts-panel-row').count(), 0);
  await partsList.getByRole('button', { name: 'Clear parts search', exact: true }).click();
  assert.equal(await partsSearch.inputValue(), '');
  assert.equal(await partsSearch.evaluate((node) => document.activeElement === node), true);
  assert.equal(await partsList.locator('.parts-panel-row').count(), listedParts.length);
  await partsSearch.fill('r1');
  const matchingParts = await partsList.locator('.parts-panel-edit strong').allTextContents();
  assert.ok(matchingParts.length > 1 && matchingParts.length < listedParts.length);
  assert.ok(matchingParts.includes('R1'));
  await partsSearch.press('Enter');
  assert.equal(await partsList.isVisible(), true, 'Ambiguous searches never locate the first row.');
  await page.screenshot({ path: 'test-results/emc-editing-workflow/parts-search.png' });
  await partsList.getByRole('button', { name: 'Locate R1', exact: true }).click();
  await page.waitForFunction(() => {
    const drawing = document.querySelector('[data-testid="schematic-canvas"]');
    const node = drawing?.querySelector('[data-testid="part-R1"]');
    if (!drawing || !node || document.activeElement !== drawing) return false;
    const area = drawing.getBoundingClientRect(),
      body = node.getBoundingClientRect();
    return (
      body.left >= area.left &&
      body.right <= area.right &&
      body.top >= area.top &&
      body.bottom <= area.bottom
    );
  });
  assert.equal(await visibleResistor(), true, 'Locate reveals the real EMC component.');
  assert.deepEqual(await native(), original, 'Locating EMC content never edits native files.');
  await clean();
  await openEditor('Schematic');
  await button('List').click();
  assert.equal(await partsSearch.inputValue(), '', 'Reopening starts with all current components.');
  await partsSearch.fill('R1');
  await partsList.getByRole('button', { name: 'Edit R1', exact: true }).click();
  const properties = page.getByRole('complementary', { name: 'Object properties', exact: true });
  const value = properties.getByRole('textbox', { name: 'Component value', exact: true });
  const resistorValue = await value.inputValue();
  const nextValue = resistorValue === '100k' ? '110k' : '100k';
  await value.fill(nextValue);
  await value.press('Enter');
  let current = await nativeProject();
  assert.equal(current.schematic.parts.find((part) => part.ref === 'R1').value, nextValue);
  assert.deepEqual(current.pcb.tracks, baseline.pcb.tracks);
  await openEditor('Layout');
  await showAssembly(current);
  await page.screenshot({ path: 'test-results/emc-editing-workflow/model.png' });
  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  assert.deepEqual(
    await native(),
    original,
    'A cross-view schematic undo restores every original native file.',
  );
  await clean();
  console.log(
    'EMC workflow: component edit, Layout/Assembly navigation and cross-view undo retain all native files.',
  );

  // Exercise electrical geometry on the actual dense sheet. Include the short
  // LEDP lead collapsing into its moving endpoint, where pin-only checks miss
  // a stranded net label. Read the rendered wire identities before committing.
  const startR1 = baseline.schematic.parts.find((part) => part.ref === 'R1');
  assert.ok(startR1);
  for (const move of [
    { key: 'ArrowRight', x: +(startR1.x + 2.54).toFixed(4), y: startR1.y },
    { key: 'ArrowDown', x: startR1.x, y: +(startR1.y + 2.54).toFixed(4) },
  ]) {
    await openEditor('Schematic');
    await button('List').click();
    await partsSearch.fill('R1');
    await partsList.getByRole('button', { name: 'Locate R1', exact: true }).click();
    await page.waitForFunction(
      () => document.activeElement === document.querySelector('[data-testid="schematic-canvas"]'),
    );
    await resistor.hover();
    await page.keyboard.press('g');
    await page.keyboard.press(move.key);
    await page.keyboard.press(move.key);
    assert.equal(await schematic.getAttribute('data-move-preview'), 'drag');
    const previewPosition = await resistor.evaluate((node) => {
      const matrix = node
        .querySelector(':scope > g[transform]')
        .transform.baseVal.consolidate().matrix;
      return { x: matrix.e, y: matrix.f };
    });
    assert.ok(
      Math.abs(previewPosition.x - move.x) < 1e-4 && Math.abs(previewPosition.y - move.y) < 1e-4,
    );
    const previewWires = await schematic
      .locator('g[data-selection-id] > line[data-export-exclude]')
      .evaluateAll((lines) =>
        lines
          .map((line) => ({
            id: line.parentElement.dataset.selectionId,
            a: { x: Number(line.getAttribute('x1')), y: Number(line.getAttribute('y1')) },
            b: { x: Number(line.getAttribute('x2')), y: Number(line.getAttribute('y2')) },
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      );
    assert.ok(previewWires.length > 0);
    assert.equal(
      await historyButton('Schematic', 'Undo').isDisabled(),
      true,
      'The connected drag remains an uncommitted preview.',
    );
    await clean();
    await page.keyboard.press('Enter');
    assert.equal(await schematic.getAttribute('data-move-preview'), null);
    current = await nativeProject();
    const movedPart = current.schematic.parts.find((part) => part.ref === 'R1');
    assert.equal(movedPart.x, move.x);
    assert.equal(movedPart.y, move.y);
    assert.deepEqual(
      electricalTopology(current.schematic),
      electricalTopology(baseline.schematic),
      'Connected dragging preserves every pin and net-label association.',
    );
    assert.deepEqual(
      current.schematic.wires
        .map(({ id, a, b }) => ({ id, a, b }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      previewWires,
      'Native wires retain the exact rendered preview, including generated UUIDs.',
    );
    assert.deepEqual(current.pcb, baseline.pcb);
    const draggedFiles = await readNativeFiles(page);
    for (const file of original.files.filter((file) => !file.name.endsWith('.kicad_sch')))
      assert.deepEqual(
        draggedFiles.files.find((item) => item.name === file.name),
        file,
        'Schematic pose edits retain other native file bytes.',
      );
    await openEditor('Assembly');
    await openEditor('Layout');
    await historyButton('Layout', 'Undo').click();
    assert.equal(
      await historyButton('Layout', 'Undo').isDisabled(),
      true,
      'One cross-view undo restores the complete connected drag.',
    );
    assert.deepEqual(await native(), original);
    await clean();
  }
  console.log(
    'EMC workflow: connected drag previews commit exact wires and retain all pin/label nets, including a collapsed lead; cross-view undo restores native bytes.',
  );

  // Inspect existing copper beneath the source enclosure footprint; lock-only
  // Properties changes keep tracks/fills and Source intact and undo once.
  await openEditor('Layout');
  const boardPoint = (point) =>
    layout.evaluate((svg, at) => {
      const screen = new DOMPoint(at.x, at.y).matrixTransform(svg.getScreenCTM());
      return {
        x: screen.x,
        y: screen.y,
        onCanvas: svg.contains(document.elementFromPoint(screen.x, screen.y)),
      };
    }, point);
  async function startRouteAt(point) {
    await layout.focus();
    const pickup = await boardPoint(point);
    assert.ok(pickup.onCanvas, 'The track endpoint is outside floating controls.');
    await page.mouse.move(pickup.x, pickup.y);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await page.keyboard.press('x');
    await layout.locator('[data-route-preview]').waitFor({ state: 'attached' });
  }
  const track = baseline.pcb.tracks.find(
    (item) =>
      !item.locked &&
      Math.hypot(item.start.x - 64.8625, item.start.y - 53.8) < 0.00001 &&
      Math.hypot(item.end.x - 61, item.end.y - 57.6625) < 0.00001,
  );
  assert.ok(track, 'The pinned EMC copper fixture remains present.');
  const location = await boardPoint({
    x: (track.start.x + track.end.x) / 2,
    y: (track.start.y + track.end.y) / 2,
  });
  await page.mouse.click(location.x, location.y);
  const locked = page
    .getByRole('complementary', { name: 'Layout properties', exact: true })
    .getByRole('checkbox', { name: 'Locked', exact: true });
  await locked.check();
  current = await nativeProject();
  assert.equal(current.pcb.tracks.find((item) => item.id === track.id).locked, true);
  assert.deepEqual(
    current.pcb.zones,
    baseline.pcb.zones,
    'Locking retains saved copper fill geometry.',
  );
  assert.deepEqual(current.schematic, baseline.schematic);
  await openEditor('Assembly');
  await historyButton('Assembly', 'Undo').click();
  assert.deepEqual(
    await native(),
    original,
    'Assembly Undo restores a Layout edit without normalizing native files.',
  );
  await clean();
  console.log(
    'EMC workflow: exact copper picking, track Properties and cross-view undo retain source fills and schematic.',
  );

  await openEditor('Layout');
  await startRouteAt(track.start);
  const routePreview = layout.locator('[data-route-preview]');
  await page.keyboard.press('v');
  await layout.locator('[data-route-via-preview]').waitFor();
  await openEditor('Assembly');
  await routePreview.waitFor({ state: 'detached' });
  await openEditor('Layout');
  await layout.focus();
  await page.keyboard.press('Enter');
  assert.equal(await layout.locator('[data-route-preview], [data-route-via-preview]').count(), 0);
  assert.deepEqual(
    await native(),
    original,
    'EMC navigation cancels routing and its pending via without partial copper.',
  );
  await clean();
  console.log(
    'EMC workflow: routing starts on actual copper and view navigation cancels its entire pending via transaction.',
  );

  // Commit a real PGND detour between exact existing track endpoints, then undo
  // from Assembly. The locked source copper is an anchor and remains unchanged.
  {
    const pgndStart = baseline.pcb.tracks.find(
      (item) => item.id === '33cdc88b-d74e-4100-8239-7380156abb0b',
    );
    const pgndEnd = baseline.pcb.tracks.find(
      (item) => item.id === '21ecff59-f796-4cb9-8e5d-1f813b755424',
    );
    assert.ok(pgndStart && pgndEnd, 'The pinned PGND endpoint tracks remain present.');
    assert.deepEqual(pgndStart.start, { x: 77.78, y: 119 });
    assert.deepEqual(pgndEnd.start, { x: 81.7638, y: 124.0353 });
    assert.equal(pgndStart.locked, true);
    assert.equal(pgndStart.netId, pgndEnd.netId);
    assert.equal(baseline.pcb.nets.find((item) => item.id === pgndStart.netId).name, 'PGND');
    await openEditor('Layout');
    await startRouteAt(pgndStart.start);
    const pgndPreview = layout.locator('[data-route-preview]');
    const pgndSettings = page.getByRole('complementary', { name: 'Routing settings', exact: true });
    assert.deepEqual(
      await pgndSettings
        .getByRole('spinbutton')
        .evaluateAll((fields) => fields.map((field) => field.getAttribute('aria-label'))),
      ['Track width (mm)', 'Via diameter (mm)', 'Via drill (mm)'],
    );
    assert.deepEqual(await pgndSettings.getByRole('combobox').allTextContents(), [
      'mm',
      'mm',
      'mm',
    ]);
    assert.equal(
      Number(await pgndSettings.getByRole('spinbutton', { name: 'Track width (mm)' }).inputValue()),
      0.4,
    );
    const pgndDestination = await boardPoint(pgndEnd.start);
    assert.equal(
      pgndDestination.onCanvas,
      true,
      'The route destination is outside floating controls.',
    );
    await page.mouse.move(pgndDestination.x, pgndDestination.y);
    await page.waitForFunction(
      (end) =>
        document
          .querySelector('[data-testid="layout-canvas"] [data-route-preview]')
          ?.getAttribute('points')
          ?.trim()
          .split(/\s+/)
          .at(-1) === `${end.x},${end.y}`,
      pgndEnd.start,
    );
    const pgndPoints = (await pgndPreview.getAttribute('points'))
      .trim()
      .split(/\s+/)
      .map((point) => {
        const [x, y] = point.split(',').map(Number);
        return { x, y };
      });
    assert.equal(pgndPoints.length, 6, 'The real copper requires a five-segment detour.');
    assert.deepEqual(pgndPoints[0], pgndStart.start);
    assert.deepEqual(pgndPoints.at(-1), pgndEnd.start);
    assert.ok(pgndPoints.some((point) => point.x > pgndEnd.start.x + 0.5));
    assert.equal(await pgndPreview.getAttribute('data-route-blocked'), 'false');
    assert.equal(await layout.evaluate((svg) => document.activeElement === svg), true);
    await page.keyboard.press('Enter');
    await pgndPreview.waitFor({ state: 'detached' });
    // The preview retires while Core computes the new copper. Leaving before
    // acceptance would cancel the worker and keep the original tracks.
    await page.locator('.project-navigation .dirty-dot').waitFor({ timeout: 90000 });

    const pgndNative = await native();
    const pgndProject = await readNativeProject(page);
    const pgndOriginalIds = new Set(baseline.pcb.tracks.map((item) => item.id));
    const pgndAdded = pgndProject.pcb.tracks.filter((item) => !pgndOriginalIds.has(item.id));
    assert.equal(pgndProject.pcb.tracks.length, baseline.pcb.tracks.length + 5);
    assert.equal(pgndAdded.length, 5);
    assert.equal(
      new Set(pgndProject.pcb.tracks.map((item) => item.id)).size,
      pgndProject.pcb.tracks.length,
    );
    assert.deepEqual(
      pgndProject.pcb.tracks.filter((item) => pgndOriginalIds.has(item.id)),
      baseline.pcb.tracks,
      'The route retains every original track, including its lock metadata.',
    );
    assert.deepEqual(
      pgndAdded.map(({ start, end, width, layer, netId }) => ({ start, end, width, layer, netId })),
      pgndPoints.slice(1).map((end, index) => ({
        start: pgndPoints[index],
        end,
        width: 0.4,
        layer: 'F.Cu',
        netId: pgndStart.netId,
      })),
      'Source contains exactly the displayed route after one Enter.',
    );
    const pgndRules = (zones) =>
      zones.map((zone) => {
        const rule = { ...zone };
        delete rule.filledPolygons;
        return rule;
      });
    // Match the PCB writer's 12-decimal precision when native local pad offsets
    // are reconstructed from board poses (0.4374999999999998 becomes 0.4375).
    const pgndNativePrecision = (value) =>
      JSON.parse(
        JSON.stringify(value, (_key, item) =>
          typeof item === 'number' ? Number(item.toFixed(12)) : item,
        ),
      );
    assert.ok(baseline.pcb.zones.some((zone) => zone.filledPolygons !== undefined));
    assert.deepEqual(
      pgndProject.pcb.zones.map((zone) => zone.filledPolygons !== undefined),
      baseline.pcb.zones.map((zone) => zone.filledPolygons !== undefined),
    );
    assert.deepEqual(
      pgndProject.pcb.zones.filter((zone) => zone.layer === 'B.Cu'),
      baseline.pcb.zones.filter((zone) => zone.layer === 'B.Cu'),
    );
    assert.deepEqual(
      pgndNativePrecision({
        ...pgndProject.pcb,
        tracks: baseline.pcb.tracks,
        zones: pgndRules(pgndProject.pcb.zones),
      }),
      pgndNativePrecision({ ...baseline.pcb, zones: pgndRules(baseline.pcb.zones) }),
      'Only appended tracks and refreshed fills change the PCB. Zone rules and other objects stay intact.',
    );
    const pgndMetadata = (project) => {
      const metadata = { ...project };
      delete metadata.pcb;
      delete metadata.nativeFiles;
      return metadata;
    };
    assert.deepEqual(pgndMetadata(pgndProject), pgndMetadata(baseline));
    const pgndPCBFile = original.files.find((file) => file.name.endsWith('.kicad_pcb'));
    assert.ok(pgndPCBFile);
    const pgndPCBSource = pgndNative.files.find((file) => file.name === pgndPCBFile.name).source;
    assert.notEqual(pgndPCBSource, pgndPCBFile.source);
    assert.deepEqual(pgndNative, {
      ...original,
      files: original.files.map((file) =>
        file.name === pgndPCBFile.name ? { ...file, source: pgndPCBSource } : file,
      ),
    });
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
    await openEditor('Assembly');
    await historyButton('Assembly', 'Undo').click();
    assert.deepEqual(
      await native(),
      original,
      'One Assembly Undo restores every pre-route native byte.',
    );
    await clean();
    console.log(
      'EMC workflow: exact PGND endpoint routing commits its live detour once and Assembly Undo restores all native files.',
    );
  }

  // Modify the saved cover through Assembly. Source inspects the actual
  // document member but cannot replace its shape recipes.
  const originalAssembly = modelCadFromProject(baseline);
  assert.equal(originalAssembly.objects.length, 33);
  const originalCover = originalAssembly.objects.find((object) => object.material === 'pmma');
  assert.ok(originalCover, 'The pinned EMC project includes its editable generic CAD cover.');
  await showAssembly(baseline);
  const coverInspector = await flybackInspector(page);
  await coverInspector.select(originalCover.name);
  await coverInspector.commit(coverInspector.dimension('Height'),originalCover.size.z+1);
  current = await nativeProject();
  const thickened = modelCadFromProject(current).objects.find((o) => o.id === originalCover.id);
  assert.equal(thickened.size.z, originalCover.size.z + 1);
  assert.equal(modelCadMachining(thickened).stock.shape.size.z, originalCover.size.z + 1);
  assert.deepEqual(current.pcb, baseline.pcb);
  await openEditor('Assembly');
  const machining = page.getByRole('complementary', { name: 'Sketch features', exact: true });
  async function createPart(fields) {
    await startSketchProfiles(page);
    await extrudeProfile(page, {
      profile:fields.Diameter ? 'circle' : 'rectangle',
      dimensions:fields.Diameter ? {Diameter:fields.Diameter} : {Width:fields.Length, Height:fields.Width},
      depth:fields.Height,center:0,
    });
    await machining.getByRole('tab',{name:'General',exact:true}).click();
    for(const [name,value] of Object.entries(fields))
      if(name === 'Solid name' || /^(Origin|Rotation) [XYZ]$/.test(name))
        await machining.getByLabel(name,{exact:true}).fill(String(value));
    await machining.getByRole('button', { name: /^Create solid/ }).click();
    await machining.waitFor({ state: 'hidden' });
  }
  await createPart({
    'Solid name': 'EMC end plate',
    Length: 24,
    Width: 18,
    Height: 4,
    'Rotation Z': 90,
  });
  current = await nativeProject();
  const solids = modelCadFromProject(current).objects;
  const plate = solids.find((object) => object.name === 'EMC end plate');
  assert.equal(solids.length, originalAssembly.objects.length + 1);
  assert.ok(plate);
  assert.deepEqual(plate.size, { x: 24, y: 18, z: 4 });
  assert.equal(plate.rotation.z, 90);
  assert.deepEqual(current.pcb, baseline.pcb);
  const plateFiles = await readNativeFiles(page);
  await openEditor('Assembly');
  const plateProperties = page.getByRole('complementary', {
    name: 'Solid properties settings',
    exact: true,
  });
  const plateLength = plateProperties.getByLabel('Length (mm)', { exact: true });
  const sketchCut = plateProperties.getByRole('button', { name: 'Sketch cut', exact: true });
  const plateTab = (name) => plateProperties.getByRole('tab', { name, exact: true });
  await plateTab('Geometry').click();
  const machine = plateProperties.getByRole('button', {
    name: 'Machining parameters',
    exact: true,
  });
  await plateLength.focus();
  await plateLength.fill('26');
  assert.ok(await machine.isDisabled());
  assert.ok(await sketchCut.isHidden());
  assert.deepEqual(await native(), plateFiles, 'A local plate draft preserves every native file.');
  await openEditor('Assembly');
  assert.equal(Number(await plateLength.inputValue()), 26);
  assert.ok(await machine.isDisabled());

  // Apply a native project variable while Assembly retains a plate draft.
  // Keep the draft and mark it stale when Source advances the revision.
  await button('Source').click();
  assert.match(plateFiles.entry, /\.kicad_pro$/);
  await selectSourceFile(page, plateFiles.entry);
  const acceptedPlateSettings = await readSource(page);
  assert.equal(
    acceptedPlateSettings,
    plateFiles.files.find((file) => file.name === plateFiles.entry).source,
  );
  const settings = JSON.parse(acceptedPlateSettings);
  settings.text_variables = {...settings.text_variables, EMC_REVISION: 'Cross-view draft'};
  const editedPlateSettings = JSON.stringify(settings, null, 2) + '\n';
  await fillSource(page, editedPlateSettings);
  assert.equal(await readSource(page), editedPlateSettings);
  const sourceApply = page
    .getByRole('region', { name: 'Project source', exact: true })
    .getByRole('button', { name: 'Apply', exact: true });
  await sourceApply.click();
  assert.equal(await sourceApply.isDisabled(), true);
  const sourceEditedPlateFiles = await readNativeFiles(page);
  assert.deepEqual(sourceEditedPlateFiles, {
    ...plateFiles,
    files: plateFiles.files.map((file) =>
      file.name === plateFiles.entry ? { ...file, source: editedPlateSettings } : file,
    ),
  });
  assert.equal(
    modelCadFromProject(await readNativeProject(page)).objects.find(
      (object) => object.id === plate.id,
    ).size.x,
    24,
    'Source Apply leaves both the stored Assembly and the local draft independent.',
  );
  await openEditor('Assembly');
  await page.locator('.workbench-operation-notice').getByRole('alert').filter({ hasText: 'project changed' }).waitFor();
  assert.equal(Number(await plateLength.inputValue()), 26);
  assert.equal(
    await plateProperties.getByLabel('Solid name', { exact: true }).inputValue(),
    plate.name,
  );
  assert.equal(
    await plateLength.isDisabled(),
    true,
    'A retained EMC Properties draft cannot overwrite the newer Source revision.',
  );
  assert.ok(await machine.isDisabled());
  await plateTab('General').click();
  assert.ok(await plateLength.isVisible(), 'A stale draft keeps the affected fields in view.');
  await plateProperties
    .getByRole('button', { name: 'Reload solid parameters', exact: true })
    .click();
  assert.equal(Number(await plateLength.inputValue()), 24);
  assert.ok(await machine.isEnabled(), 'Reloading the accepted plate enables machining.');

  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  assert.deepEqual(
    await native(),
    plateFiles,
    'One cross-view Undo restores every native byte before the Source variable edit.',
  );
  await openEditor('Assembly');
  assert.equal(Number(await plateLength.inputValue()), 24);
  assert.equal(
    await plateProperties.getByLabel('Solid name', { exact: true }).inputValue(),
    plate.name,
  );
  await openEditor('Layout');
  await historyButton('Layout', 'Redo').click();
  assert.deepEqual(await native(), sourceEditedPlateFiles);
  await openEditor('Assembly');
  assert.equal(Number(await plateLength.inputValue()), 24);
  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  assert.deepEqual(await native(), plateFiles);
  await showAssembly(projectFromNativeFiles(plateFiles));
  assert.equal(Number(await plateLength.inputValue()), 24);
  // Cut the rotated plate in its local workplane. Measuring and navigating
  // with an open draft must leave the complete accepted project unchanged.
  await plateTab('General').click();
  assert.ok(await sketchCut.isEnabled());
  await sketchCut.click();
  const workspace = page.getByRole('region', { name: 'Sketch tools' });
  const sidebar = page.getByRole('complementary', { name: 'Assembly sidebar', exact: true });
  async function checkPlateTool(name) {
    const sheet = page.getByRole('region', { name, exact: true });
    await sheet.waitFor();
    assert.deepEqual(
      await sheet.evaluate((node) => [
        node.offsetParent?.classList.contains('pcb-object-stage'),
        node.offsetLeft,
        node.offsetTop,
      ]),
      [true, 12, 8],
      'The active tool stays at the upper left of the Assembly canvas.',
    );
    assert.equal(await sidebar.locator('.editor-tool-sheet').count(), 0);
    const identity = sidebar.getByLabel('Solid name', { exact: true });
    assert.ok(await identity.isVisible());
    assert.equal(await identity.inputValue(), plate.name);
    assert.ok(await sidebar.getByRole('img', { name: 'Property edits paused' }).isVisible());
  }
  const diameter = workspace.getByLabel('Feature Diameter (mm)', { exact: true });
  const outline = page.getByRole('group', { name: 'Sketch dimensions and references' });
  await diameter.focus();
  await diameter.fill('3.4');
  await checkPlateTool('Sketch tools');
  assert.equal(await outline.getByText('Ø3.4 mm').count(), 0);
  assert.equal(await button('Place box').count(), 0);
  await button('Measure sketch').click();
  await outline.getByText('Ø3.4 mm', { exact: true }).waitFor();
  await workspace.getByRole('region', { name: 'Sketch measurement' }).waitFor();
  assert.deepEqual(await native(), plateFiles);
  await openEditor('Assembly');
  await outline.getByText('Ø3.4 mm', { exact: true }).waitFor();
  await checkPlateTool('Sketch tools');
  await page.screenshot({
    path: path.join(nativeDirectory, 'restored-measurement.png'),
    animations: 'disabled',
  });
  await button('Done measuring').click();
  assert.equal(Number(await diameter.inputValue()), 3.4);
  await button('Finish sketch').click();
  await workspace.waitFor({ state: 'hidden' });
  await button('Extrude sketch').click();
  await checkPlateTool('Feature settings');
  await button('Apply cut').click();
  await workspace.waitFor({ state: 'hidden' });
  const drilled = modelCadFromProject(await nativeProject()).objects;
  const cut = drilled.find((object) => object.id === plate.id);
  assert.equal(cut.rotation.z, 90);
  assert.equal(cut.boolean.operation, 'difference');
  assert.equal(cut.boolean.operands[1].shape.kind, 'cylinder');
  assert.deepEqual(cut.boolean.operands[1].shape.size, { x: 3.4, y: 3.4, z: 6 });
  const drilledFiles = await readNativeFiles(page);
  await openEditor('Assembly');
  console.log('EMC workflow: the measured plate sketch survives Source and commits one cut.');

  const mountingHole = baseline.pcb.footprints.flatMap((footprint) =>
    footprint.pads
      .filter((pad) => pad.type === 'np_thru_hole' && pad.drill)
      .map((pad) => ({ position: padDrillPosition(footprint, pad), drill: pad.drill })),
  )[0];
  assert.ok(mountingHole, 'The real PCB supplies a non-plated mounting-hole location.');
  await createPart({
    'Solid name': 'EMC mounting standoff',
    Diameter: 6,
    Height: 12,
    'Origin X': mountingHole.position.x,
    'Origin Y': mountingHole.position.y,
    'Origin Z': -baseline.pcb.thickness / 2 - 6,
  });
  current = await nativeProject();
  const standoff = modelCadFromProject(current).objects.find(
    (object) => object.name === 'EMC mounting standoff',
  );
  assert.equal(standoff.kind, 'cylinder');
  assert.deepEqual(standoff.size, { x: 6, y: 6, z: 12 });
  assert.deepEqual(standoff.position, {
    ...mountingHole.position,
    z: -baseline.pcb.thickness / 2 - 6,
  });
  assert.deepEqual(current.pcb, baseline.pcb);
  const mechanicalFiles = await readNativeFiles(page);
  await openEditor('Assembly');
  assert.equal(
    await button('Export assembly STEP').count(),
    0,
    'Assembly has no STEP export toolbar action.',
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.workflowCapabilityHost.catalog().find((item) => item.id === 'enclosure.exportStep')
          ?.available,
    ),
    true,
  );
  await page.evaluate(() =>
    window.workflowCapabilityHost.execute('enclosure.exportStep', {}, { actor: 'human' }),
  );
  await page.waitForFunction(() => window.workflowExports.length === 1);
  const exported = parseProject(await page.evaluate(() => window.workflowExports[0].source));
  assert.deepEqual(modelCadFromProject(exported), modelCadFromProject(current));
  await historyButton('Assembly', 'Undo').click();
  current = await nativeProject();
  assert.equal(
    modelCadFromProject(current).objects.length,
    solids.length,
    'One undo removes the complete standoff.',
  );
  assert.deepEqual(modelCadFromProject(current).objects, drilled);
  assert.deepEqual(await readNativeFiles(page), drilledFiles);
  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  assert.deepEqual(await native(), plateFiles, 'One cross-view undo removes only the sketch cut.');
  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  current = await nativeProject();
  assert.equal(
    modelCadFromProject(current)?.objects.length ?? 0,
    originalAssembly.objects.length,
    'The next undo removes the plate.',
  );
  await openEditor('Layout');
  await historyButton('Layout', 'Undo').click();
  assert.deepEqual(
    await native(),
    original,
    'Four independent CAD undo transactions recover every original native byte.',
  );
  await clean();
  // Redo the four independent construction edits, save through the real native
  // writer/asset preparation and open the disk files in a fresh workspace.
  await openEditor('Assembly');
  await historyButton('Assembly', 'Redo').click();
  await historyButton('Assembly', 'Redo').click();
  await historyButton('Assembly', 'Redo').click();
  await historyButton('Assembly', 'Redo').click();
  assert.deepEqual(await native(), mechanicalFiles);
  await openEditor('Assembly');
  await page.locator('.pcb-model-canvas').focus();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('.project-navigation .dirty-dot'));
  assert.equal(saves, 1, 'One Save writes the complete native project.');
  const saved = await native();
  fileGrants.clear();
  const disk = await readNativeProjectFile(nativeFile);
  const diskProject = projectFromNativeFiles(disk);
  assert.deepEqual(byName(disk), byName(saved));
  // Verify the four portable model files against the pinned byte hashes too.
  const models = new Map(exported.simulationModels.map(({ file, sha256 }) => [file, sha256]));
  assert.equal(models.size, 4);
  assert.deepEqual(diskProject.simulationModels, exported.simulationModels);
  for (const [file, expected] of models) {
    assert.ok(disk.files.some((item) => item.name === file));
    const bytes = await readFile(path.join(nativeDirectory, file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file);
  }
  assert.deepEqual(modelCadFromProject(diskProject), modelCadFromProject(exported));
  ignoreRecoveryWrites = true;
  recovery = null;
  await mount();
  await button('Open project').click();
  await schematic.waitFor();
  assert.deepEqual(
    byName(await native()),
    byName(disk),
    'Reopening from disk retains native data without recovery.',
  );
  await showAssembly(diskProject);
  await clean();
  console.log(
    'EMC workflow: real native Save, pinned asset preparation, STEP export and fresh disk reopen retain the complete assembly.',
  );
  await page.screenshot({
    path: path.join(nativeDirectory, 'reopened-assembly.png'),
    animations: 'disabled',
  });
  assert.ok(
    requests.length > 0 && modelRequests.size > 0,
    'The full EMC Assembly uses real pinned offline component resources.',
  );
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      workflow: 'EMC Flyback',
      symbols: baseline.schematic.parts.length,
      footprints: baseline.pcb.footprints.length,
      tracks: baseline.pcb.tracks.length,
      offlineModels: modelRequests.size,
      covered: [
        'component Properties',
        'dense copper picking',
        'track lock Properties',
        'three-view navigation',
        'enclosure',
        'dimensioned drilled plate',
        'mounting-hole-aligned standoff',
        'rotation preview',
        'native Save/reopen',
        'STEP export',
        'native Source',
        'whole-project undo',
        'clean baseline',
      ],
    }),
  );
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  if (page && !page.isClosed())
    await page.screenshot({ path: path.join(nativeDirectory, 'workflow-failure.png') });
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    fileGrants.clear();
    kernel.close();
    libraries.close();
    globalThis.fetch = originalFetch;
  }
}
