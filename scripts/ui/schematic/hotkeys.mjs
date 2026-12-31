import assert from 'node:assert/strict';
import { assertContextMenuGroups, runCanvasAction } from '../../test-support/canvas-menu.mjs';
import { readdir, readFile } from 'node:fs/promises';
import { buildRendererFixture, fixtureResponse } from '../../test-support/renderer.mjs';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';

import {
  fillSource,
  readNativeFiles,
  readNativeProject,
  readSource,
  selectSourceFile,
} from '../../source-editor-test-helpers.mjs';
import { keyDownPrevented } from '../support/keyboard.mjs';
import { openSchematicPanel } from '../../test-support/schematic-display.mjs';
import { selectCanvasMode, closeDisplayDrawer } from '../../test-support/visualization.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';

const { emptyCircuit, createPart, libraries, pinPositions, serializeCircuit, snap, uid } =
  await tsImport('../../../lib/circuit.ts', import.meta.url);
const { createProject, projectFromNativeFiles, serializeProject, parseProject } = await tsImport(
  '../../../lib/project/model.ts',
  import.meta.url,
);
const { partFields } = await tsImport('../../../lib/library/catalog.ts', import.meta.url);
const { projectNativeFiles } = await tsImport('../../../lib/kicad/project.ts', import.meta.url);
const { fieldId, objectPosition } = await tsImport(
  '../../../lib/schematic/edit.ts',
  import.meta.url,
);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { defaultAppearance } = await tsImport('../../../lib/appearance.ts', import.meta.url);
const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);
const { child, children, num, parseSExpr, val, writeSExpr } = await tsImport(
  '../../../lib/kicad/sexpr.ts',
  import.meta.url,
);

// Full DesktopWorkspace, with in-memory recovery/native/API fixtures only.
// No Electron, real service, Agent, library download, solver or user file is opened.
const seed = emptyCircuit();
seed.title = 'Hotkey regression';
seed.parts.push(createPart(seed, 'R', 25.4, 25.4));
seed.parts.push(createPart(seed, 'R', 76.2, 25.4));
seed.parts[0].fields = { ...seed.parts[0].fields, Footprint: 'Fixture:R', 'Sim.Params': 'temp=25' };
const [leftPin, rightPin] = seed.parts.map(
  (part) => pinPositions(part, seed.libraries[part.libId])[1],
);
seed.wires = [
  { id: uid(), a: leftPin, b: { x: leftPin.x, y: 45.72 } },
  { id: uid(), a: { x: leftPin.x, y: 45.72 }, b: { x: rightPin.x, y: 45.72 } },
  { id: uid(), a: { x: rightPin.x, y: 45.72 }, b: rightPin },
];
seed.labels = [
  { id: uid(), x: 50.8, y: 45.72, text: 'SIGNAL' },
  { id: uid(), x: 15.24, y: 60.96, text: 'TEST' },
];
seed.noConnects = seed.parts.map((part) => ({
  id: uid(),
  ...pinPositions(part, seed.libraries[part.libId])[0],
}));
const noteId = uid();
const note = [
  'text',
  '"Editable note"',
  ['at', '85.09', '66.04', '0'],
  ['effects', ['font', ['size', '1.27', '1.27']]],
  ['uuid', JSON.stringify(noteId)],
];
const rectangleId = uid();
const rectangle = parseSExpr(`(rectangle (start 48 51) (end 63.24 62.6)
  (stroke (width 0.2) (type dash)) (fill (type none)) (uuid "${rectangleId}"))`);
const polyline = parseSExpr(`(polyline (pts (xy 71 51) (xy 79 51) (xy 79 58) (xy 71 58) (xy 71 51))
  (stroke (width 0.2) (type dash)) (fill (type none)) (uuid "${uid()}"))`);
const textBoxId = uid();
const textBox = parseSExpr(`(text_box "Boxed note" (at 24.5 50.8 0) (size 20 10.5)
  (margins 1 1 1 1) (stroke (width 0.15) (type dash)) (fill (type none))
  (effects (font (size 1.27 1.27)) (justify left top)) (uuid "${textBoxId}"))`);
const native = parseSExpr(serializeCircuit(seed));
for (const [index, part] of seed.parts.entries()) {
  part.raw = children(native, 'symbol').find((symbol) => val(child(symbol, 'uuid')) === part.id);
  for (const name of ['Reference', 'Value', ...(index ? [] : ['Sim.Params'])]) {
    const property = children(part.raw, 'property').find((item) => val(item) === name);
    const at = child(property, 'at');
    at[1] = String(index ? 85.09 : 40.64);
    at[2] = name === 'Reference' ? '11.43' : name === 'Value' ? '17.78' : '24.13';
    if (name === 'Sim.Params') {
      for (const node of [property, child(property, 'effects')])
        if (node)
          for (let i = node.length - 1; i > 0; i--)
            if (node[i] === 'hide' || (Array.isArray(node[i]) && node[i][0] === 'hide'))
              node.splice(i, 1);
    }
  }
}
seed.original = [...parseSExpr(serializeCircuit(seed)), note, rectangle, polyline, textBox];
const fixture = createProject(seed);
fixture.extensions = { 'fixture:hotkeys': { retained: true, numbers: [1, 2, 3] } };
fixture.pcb = createEmptyPCB();
const copperNetId = uid();
const signalNetId = uid();
fixture.pcb.nets = [
  { id: copperNetId, name: 'RETAINED' },
  { id: signalNetId, name: 'SIGNAL' },
];
fixture.pcb.footprints = [
  {
    id: uid(),
    symbolId: seed.parts[0].id,
    libraryId: 'Fixture:R',
    x: 10,
    y: 10,
    rotation: 0,
    side: 'front',
    graphics: [],
    pads: ['1', '2'].map((number, i) => ({
      id: uid(),
      number,
      x: i * 2.54,
      y: 0,
      rotation: 0,
      type: 'smd',
      shape: 'rect',
      size: { x: 1, y: 1 },
      netId: number === '2' ? signalNetId : null,
    })),
  },
];
fixture.pcb.tracks = [
  {
    id: uid(),
    start: { x: 10, y: 15 },
    end: { x: 20, y: 15 },
    width: 0.4,
    layer: 'F.Cu',
    netId: copperNetId,
  },
];
const source = serializeProject(fixture);
const baseline = parseProject(source);
const doc = baseline.schematic;
const [first, second] = doc.parts;
const documentId = uid();
const recovery = (initialSource) => ({
  version: 2,
  documents: [
    {
      id: documentId,
      source: initialSource,
      sourceDraft: null,
      dirty: false,
      filename: 'project.kicad_pro',
      sessions: [{ id: 'hotkey-session', messages: [], draft: '' }],
      activeSessionId: 'hotkey-session',
    },
  ],
  activeDocumentId: documentId,
  ...defaultAgentPreferences,
});
const mountWorkspace = await buildRendererFixture({
  plugins: [
    {
      name: 'inspect-schematic-properties-core',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]components[\\/]Workbench\.tsx$/ }, async ({ path }) => {
          const contents = await readFile(path, 'utf8');
          const anchor = 'const { project, sourceDraft, sourceError } = coreSnapshot;';
          assert.ok(
            contents.includes(anchor),
            'The Properties fixture captures the real Workbench Core.',
          );
          return {
            contents: contents.replace(anchor, anchor + ' window.schematicHotkeysCore = core;'),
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
const hasEndpoint = (circuit, p) =>
  circuit.wires.some((wire) =>
    [wire.a, wire.b].some((at) => Math.hypot(at.x - p.x, at.y - p.y) < 1e-6),
  );
const visibleWires = (canvas) => canvas.locator('[data-selection-id] line[stroke="var(--wire)"]').evaluateAll(
  (lines) => lines.map((line) => [1, 2].map((end) => ({
    x: Number(line.getAttribute(`x${end}`)),
    y: Number(line.getAttribute(`y${end}`)),
  }))),
);
const wireEndsAt = (wires, target) => wires.some((ends) =>
  ends.some((end) => Math.hypot(end.x - target.x, end.y - target.y) < 1e-6),
);
const drawingCenter = (locator) => locator.evaluate((node) => {
  const { x, y, width, height } = node.getBoundingClientRect();
  const point = new DOMPoint(x + width / 2, y + height / 2)
    .matrixTransform(node.ownerSVGElement.getScreenCTM().inverse());
  return { x: point.x, y: point.y };
});
// An optional case-name expression keeps a focused investigation isolated.
const casePattern = process.argv[2] ? new RegExp(process.argv[2]) : null;
let completed = 0;

async function run(name, check, appearance = defaultAppearance, initialSource = source, desktopCaption = false) {
  if (casePattern && !casePattern.test(name)) return;
  const initialProject = initialSource === source ? baseline : parseProject(initialSource);
  const page = await browser.newPage({ viewport: { width: 1600, height: 1040 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let state = recovery(initialSource);
  await page.addInitScript((desktopCaption) => {
    window.dirtyWrites = [];
    window.recoveryWrites = [];
    window.hotkeySaveRequests = [];
    const realFetch = window.fetch;
    window.fetch = (input, options) => {
      if (String(input).includes('/api/state') && options?.method === 'POST')
        window.recoveryWrites.push(JSON.parse(options.body));
      return realFetch(input, options);
    };
    window.openpe = {
      titleBarOverlay: desktopCaption,
      titleBarInset: false,
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      releaseFile: async () => {},
      setDirty: async (value) => {
        window.dirtyWrites.push(Boolean(value));
      },
      onCloseRequested: () => () => {},
      save: async (request) => {
        window.hotkeySaveRequests.push(request);
        return { name: request.name };
      },
    };
  }, desktopCaption);
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      return route.fulfill({ json: state });
    }
    if (url.pathname === '/api/appearance') {
      if (route.request().method() === 'POST') appearance = route.request().postDataJSON();
      return route.fulfill({ json: appearance });
    }
    const response = fixtureResponse(url.pathname);
    if (response !== undefined) return route.fulfill({ json: response });
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (
      url.pathname === '/api/libraries/footprints' &&
      route.request().method() === 'GET' &&
      url.searchParams.get('id') === 'Fixture:R'
    )
      return route.fulfill({ json: { footprint: ['footprint', '"R"'], models: [] } });
    if (url.pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'fixture only' } });
    if (url.pathname === '/api/simulation/result') return route.fulfill({ json: { result: null } });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname.startsWith('/api/')) throw new Error(`Unexpected API call: ${url.pathname}`);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await mountWorkspace(page);
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  const canvas = page.getByTestId('schematic-canvas');
  await canvas.waitFor().catch(async (error) => {
    const body = await page
      .locator('body')
      .innerText({ timeout: 2000 })
      .catch(() => 'Unavailable');
    throw new Error(
      `${name}: Workspace did not mount a canvas. ${JSON.stringify({ errors: errors.slice(0, 8), body: body.slice(0, 2500) })}`,
      { cause: error },
    );
  });
  try {
    await page.waitForFunction(
      () => document.querySelector('[data-testid="schematic-canvas"]')?.viewBox.baseVal.x !== 0,
    );
  } catch (error) {
    const diagnostic = await page
      .evaluate(() => {
        const svg = document.querySelector('[data-testid="schematic-canvas"]');
        const rect = svg?.getBoundingClientRect();
        const view = svg?.viewBox.baseVal;
        const style = svg ? getComputedStyle(svg) : null;
        let matrix = null;
        let matrixError = null;
        try {
          const current = svg?.getCTM();
          if (current)
            matrix = Object.fromEntries(
              ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => [key, current[key]]),
            );
        } catch (failure) {
          matrixError = String(failure);
        }
        const snapshot = window.schematicHotkeysCore?.getSnapshot();
        const schematic = snapshot?.project?.schematic;
        const firstPart = schematic?.parts[0];
        return {
          readyState: document.readyState,
          pageVisibility: document.visibilityState,
          fonts: document.fonts.status,
          rawViewBox: svg?.getAttribute('viewBox') ?? null,
          viewBox: view ? [view.x, view.y, view.width, view.height] : null,
          rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
          clientDimensions: svg ? [svg.clientWidth, svg.clientHeight] : null,
          isConnected: svg?.isConnected ?? false,
          display: style?.display ?? null,
          visibility: style?.visibility ?? null,
          hiddenAncestor: svg?.closest('[hidden]')?.className ?? null,
          matrix,
          matrixError,
          activeView: svg?.closest('.editor-body')?.getAttribute('data-view') ?? null,
          activeSheet:
            document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null,
          core: snapshot
            ? {
                revision: snapshot.revision,
                undoDepth: snapshot.undoDepth,
                sourceDraftPending: snapshot.sourceDraft !== null,
                sourceDraftLength: snapshot.sourceDraft?.length ?? 0,
                schematicId: schematic?.id ?? null,
                partCount: schematic?.parts.length ?? 0,
                firstPart: firstPart
                  ? { id: firstPart.id, ref: firstPart.ref, x: firstPart.x, y: firstPart.y }
                  : null,
              }
            : null,
        };
      })
      .catch((failure) => ({ diagnosticError: String(failure) }));
    console.error(
      'Schematic hotkeys setup diagnostic: ' +
        JSON.stringify({ name, pageErrors: errors, diagnostic }),
    );
    throw error;
  }
  await page.waitForFunction(() => window.dirtyWrites.length > 0);
  await canvas.focus().catch(async (error) => {
    const body = await page
      .locator('body')
      .innerText({ timeout: 2000 })
      .catch(() => 'Unavailable');
    throw new Error(
      `${name}: Workspace lost its canvas during setup. ${JSON.stringify({ errors: errors.slice(0, 8), body: body.slice(0, 2500) })}`,
      { cause: error },
    );
  });
  const screen = (point) =>
    canvas.evaluate((svg, p) => {
      const at = new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM());
      return { x: at.x, y: at.y };
    }, point);
  const move = async (point) => {
    const at = await screen(point);
    await page.mouse.move(at.x, at.y, { steps: 4 });
  };
  const click = async (point) => {
    const at = await screen(point);
    await page.mouse.click(at.x, at.y);
  };
  const doubleClick = async (point) => {
    const at = await screen(point);
    await page.mouse.dblclick(at.x, at.y);
  };
  const glyph = (testId) =>
    canvas.getByTestId(testId).evaluate((node) => {
      const b = node.getBoundingClientRect();
      const p = new DOMPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2).matrixTransform(
        node.ownerSVGElement.getScreenCTM().inverse(),
      );
      return { x: p.x, y: p.y };
    });
  const inspector = () => page.locator('[aria-label="Object properties"]');
  const draft = () => canvas.getByTestId('schematic-wire-preview');
  const expectClean = async () => {
    assert.equal(
      await page
        .getByRole('group', { name: 'Schematic tools', exact: true, includeHidden: true })
        .getByRole('button', { name: 'Undo', exact: true, includeHidden: true })
        .isDisabled(),
      true,
      `${name}: no undo edit`,
    );
    assert.equal(
      await page.locator('.project-navigation .dirty-dot').count(),
      0,
      `${name}: design remains clean`,
    );
    const snapshots = await page.evaluate(() => ({
      dirty: window.dirtyWrites.at(-1),
      writes: window.recoveryWrites,
    }));
    assert.equal(snapshots.dirty, false);
    for (const write of snapshots.writes)
      for (const item of write.documents)
        if (item.id === documentId) {
          assert.equal(
            item.source,
            initialSource,
            'Recovery never receives provisional drawing geometry.',
          );
          assert.equal(item.dirty, false);
        }
  };
  const currentProject = async () => {
    await button('Source').click();
    const next = await readNativeProject(page);
    // Native Source omits private provenance; recovery owns that assertion.
    const recovered = state.documents.find((item) => item.id === documentId);
    assert.deepEqual(parseProject(recovered.source).extensions, initialProject.extensions);
    await button('Schematic').click();
    await canvas.waitFor({ state: 'visible' });
    await canvas.focus();
    return next;
  };
  const currentNativeFiles = async () => {
    await button('Source').click();
    const files = await readNativeFiles(page);
    const recovered = state.documents.find((item) => item.id === documentId);
    assert.deepEqual(parseProject(recovered.source).extensions, initialProject.extensions);
    await button('Schematic').click();
    await canvas.waitFor({ state: 'visible' });
    await canvas.focus();
    return files;
  };
  const nativeBaseline = await currentProject();
  const nativeBaselineSource = serializeProject(nativeBaseline);
  const undo = async () => {
    // The submitted pose remains visible while Core prepares the native edit.
    await page.locator('[data-testid="schematic-canvas"][data-motion-pending]').waitFor({
      state: 'detached',
    });
    assert.equal(await button('Undo').isEnabled(), true, 'Completed action creates an undo edit.');
    await button('Undo').click();
    assert.equal(await button('Undo').isDisabled(), true, 'One undo restores the entire action.');
    assert.equal(
      serializeProject(await currentProject()),
      nativeBaselineSource,
      'Undo restores all native PCB and schematic content.',
    );
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  };
  const startWire = async (point) => {
    await move(point);
    await canvas.focus();
    await canvas.press('w');
    await draft().waitFor({ state: 'attached' });
  };
  const draftStart = async () => {
    const path = await draft().getAttribute('d');
    const match = path.match(/^M\s+([-\d.]+)[ ,]+([-\d.]+)/);
    assert.ok(match, `Wire preview has a real start: ${path}`);
    return { x: Number(match[1]), y: Number(match[2]) };
  };
  const selectedPart = (part) => canvas.getByTestId(`part-${part.ref}`);
  try {
    await check({
      page,
      canvas,
      button,
      move,
      click,
      doubleClick,
      glyph,
      inspector,
      draft,
      expectClean,
      currentProject,
      currentNativeFiles,
      undo,
      startWire,
      draftStart,
      selectedPart,
      nativeBaselineSource,
      nativeBaseline,
    });
    assert.deepEqual(errors, [], `${name}: no renderer errors`);
    completed++;
    console.log(`Schematic hotkeys: ${name}.`);
  } finally {
    await page.close();
  }
}

const settleInspection = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
const inspectionView = (canvas) =>
  canvas.evaluate((svg) => {
    const view = svg.viewBox.baseVal;
    return [view.x, view.y, view.width, view.height];
  });
function expectInspectionViewUnchanged(actual, expected, message) {
  assert.ok(
    actual.every((value, index) => Math.abs(value - expected[index]) < 1e-9),
    message,
  );
}
const inspectionNativeFileSet = (bundle) => ({
  entry: bundle.entry,
  files: bundle.files.toSorted((a, b) => a.name.localeCompare(b.name)),
});

async function panInspectionTargetAway(t) {
  const bounds = await t.canvas.boundingBox();
  assert.ok(bounds, 'The active schematic has a measurable drawing viewport.');
  for (let i = 0; i < 2; i++) {
    await t.page.mouse.move(bounds.x + bounds.width * 0.1, bounds.y + bounds.height * 0.5);
    await t.page.mouse.down({ button: 'middle' });
    await t.page.mouse.move(bounds.x + bounds.width * 0.9, bounds.y + bounds.height * 0.5, {
      steps: 6,
    });
    await t.page.mouse.up({ button: 'middle' });
  }
  const visible = await t.canvas.evaluate((svg, target) => {
    const point = new DOMPoint(target.x, target.y).matrixTransform(svg.getScreenCTM());
    const bounds = svg.getBoundingClientRect();
    return (
      point.x >= bounds.left &&
      point.x <= bounds.right &&
      point.y >= bounds.top &&
      point.y <= bounds.bottom
    );
  }, first);
  assert.equal(visible, false, 'The Locate target starts outside the current view.');
}

async function locateInspectionTarget(t, expectPickupCancelled = false) {
  const panel = await openSchematicPanel(t.page, 'List');
  if (expectPickupCancelled)
    assert.equal(
      await t.canvas.getAttribute('data-move-preview'),
      null,
      'Opening List transfers focus and cancels the pickup before Locate measures the committed symbol.',
    );
  await panel.getByRole('button', { name: `Locate ${first.ref}`, exact: true }).click();
  await panel.getByRole('button', { name: `Locate ${first.ref} in Schematic`, exact: true }).click();
  await panel.waitFor({ state: 'detached' });
  await t.canvas.waitFor({ state: 'visible' });
  await settleInspection(t.page);
  const located = await t.canvas.evaluate((svg, target) => {
    const point = new DOMPoint(target.x, target.y).matrixTransform(svg.getScreenCTM());
    const bounds = svg.getBoundingClientRect();
    return {
      visible:
        point.x >= bounds.left &&
        point.x <= bounds.right &&
        point.y >= bounds.top &&
        point.y <= bounds.bottom,
      dx: point.x - (bounds.left + bounds.width / 2),
      dy: point.y - (bounds.top + bounds.height / 2),
      focused: document.activeElement === svg,
      interaction: svg.parentElement.classList.contains('tool-select'),
    };
  }, first);
  assert.equal(
    located.visible,
    true,
    'Locate reveals the component even after it was panned offscreen.',
  );
  assert.ok(
    Math.abs(located.dx) <= 2 && Math.abs(located.dy) <= 2,
    'Locate centers the target in the schematic viewport.',
  );
  assert.equal(
    located.interaction,
    true,
    'Locate returns to Interaction before the next pointer or keyboard action.',
  );
  assert.equal(located.focused, true, 'Locate restores canvas focus after the List dialog closes.');
  assert.equal(
    await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
    true,
  );
  await t.expectClean();
}

const partsSearchState = (t) =>
  t.page.evaluate(() => {
    const snapshot = window.schematicHotkeysCore.getSnapshot();
    return { source: snapshot.source, revision: snapshot.revision, undoDepth: snapshot.undoDepth };
  });
async function openPartsSearch(t) {
  const panel = await openSchematicPanel(t.page, 'List');
  const input = panel.getByLabel('Search parts', { exact: true });
  await input.waitFor();
  assert.equal(
    await input.evaluate((node) => document.activeElement === node),
    true,
    'Search starts focused even when a component is selected.',
  );
  return { panel, input };
}
async function expectPartsSearchRows(panel, references) {
  assert.deepEqual(
    await panel
      .getByRole('button', { name: /^Edit / })
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    references.map((reference) => `Edit ${reference}`),
    'Filtered rows retain their original order and actions.',
  );
}
async function expectPartsSearchUnchanged(t, before) {
  assert.deepEqual(await partsSearchState(t), before, 'Searching never changes Core or undo.');
  await t.expectClean();
}

try {
  await run('header logo and rail open Home by pointer or keyboard and retain Source', async (t) => {
    const header = t.page.locator('.app-header');
    const logo = header.getByRole('button', { name: 'Open Home', exact: true });
    const railHome = t.page
      .locator('.nav-rail:visible, .home-sidebar:visible')
      .getByRole('button', { name: 'Home', exact: true });
    const home = t.page.getByRole('region', { name: 'Welcome to OpenPE', exact: true });
    const reopen = t.page
      .getByRole('navigation', { name: 'Home navigation', exact: true })
      .locator(`[data-project-id="${documentId}"] button:visible`);
    await logo.locator('.openpe-logo').waitFor();
    assert.equal(await header.getByText('OpenPE', { exact: true }).count(), 0);
    assert.equal(
      await header.locator('.header-project-title').innerText(),
      t.nativeBaseline.name ?? t.nativeBaseline.schematic.title,
    );
    assert.equal(await railHome.getAttribute('aria-current'), null);
    await logo.click();
    await home.waitFor();
    assert.equal(await logo.getAttribute('aria-current'), 'page');
    assert.equal(await header.locator('.header-project-title').count(), 0);
    assert.equal(await railHome.getAttribute('aria-current'), 'page');
    await t.page.route('http://localhost/api/plugins?*', (route) =>
      route.fulfill({
        json: {
          controlsVersion: 1,
          plugins: [],
          browse: true,
          actions: [],
          warning: '',
          updatedAt: Date.now(),
        },
      }),
    );
    await t.button('Plugins').click();
    await t.page.getByRole('navigation', { name: 'Plugin page navigation' }).waitFor();
    assert.equal(await railHome.getAttribute('aria-current'), null);
    await railHome.click();
    await home.waitFor();
    await reopen.click();
    await t.canvas.waitFor();
    await logo.press('Space');
    await home.waitFor();
    await reopen.click();
    await t.canvas.waitFor();

    await t.button('Source').click();
    await selectSourceFile(t.page, projectNativeFiles(t.nativeBaseline).entry);
    const draft = '{unfinished';
    await fillSource(t.page, draft);
    assert.equal(
      await logo.evaluate((button) => {
        const key = new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        });
        return button.dispatchEvent(key);
      }),
      false,
      'A composing Enter is cancelled before button activation.',
    );
    assert.equal(await home.count(), 0);
    await railHome.press('Enter');
    await home.waitFor();
    await reopen.click();
    assert.equal(await readSource(t.page), draft);
  });

  await run('Create subsheet is available for one or more boxed components', async (t) => {
    const toolbar = t.page.getByRole('group', { name: 'Schematic tools', exact: true });
    const menu = t.page.getByRole('menu', { name: 'Canvas actions', exact: true });
    const create = menu.getByRole('menuitem', { name: 'Create subsheet', exact: true });
    const properties = t.inspector();
    const filters = t.page.getByRole('group', { name: 'Selection', exact: true });
    const sheetsFilter = filters.getByRole('checkbox', { name: 'Sheets', exact: true });
    assert.equal(await sheetsFilter.isChecked(), true, 'Sheets are selectable on first open.');
    assert.equal(
      await toolbar.getByRole('button', { name: /New sheet|Create subsheet/ }).count(),
      0,
    );

    const openMenu = async () => {
      await t.move({ x: 50.8, y: 38.1 });
      await t.page.mouse.down({ button: 'right' });
      await t.page.mouse.up({ button: 'right' });
      await menu.waitFor();
    };
    await openMenu();
    assert.equal(await create.count(), 0, 'An empty selection omits the action.');
    await t.page.keyboard.press('Escape');
    const propertyMetrics = () => properties.evaluate((panel) => {
      const input = getComputedStyle(panel.querySelector('.property-primary input'));
      const preview = panel.querySelector('.inspector-symbol .component-preview').getBoundingClientRect();
      const fieldset = getComputedStyle(panel.querySelector('.property-tab-fields'));
      return {
        controlHeight: input.minHeight,
        controlRadius: input.borderRadius,
        controlFont: input.fontFamily,
        controlSurface: input.backgroundColor,
        previewWidth: preview.width,
        previewHeight: preview.height,
        groupGap: fieldset.gap,
      };
    });
    await t.click(first);
    await properties.getByLabel('Component reference', { exact: true }).waitFor();
    const componentMetrics = await propertyMetrics();
    const stroke = (locator) =>
      locator.evaluate((node) => {
        const style = getComputedStyle(node);
        return { width: style.strokeWidth, colour: style.stroke };
      });
    const componentSelection = await stroke(
      t.selectedPart(first).locator('[data-selection-only] .symbol-graphic'),
    );
    await t.canvas.press('Escape');

    for (const last of [first, second]) {
      await t.move({ x: first.x - 4, y: first.y - 5 });
      await t.page.mouse.down();
      await t.move({ x: last.x + 4, y: last.y + 5 });
      await t.page.mouse.up();
      assert.equal(await t.canvas.locator('.part.is-selected').count(), last === first ? 1 : 2);

      await openMenu();
      assert.equal(await create.isEnabled(), true);
      await create.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
      assert.equal(await menu.isVisible(), true);
      await create.click();
      const sheetButton = t.canvas.getByRole('button', { name: 'Open sheet Subsheet 1', exact: true });
      await sheetButton.waitFor();
      const blockId = await sheetButton.getAttribute('data-schematic-sheet-block');
      const block = t.canvas.locator(`[data-schematic-sheet-block="${blockId}"]`);
      const captions = t.canvas.locator(`[data-schematic-sheet-caption-owner="${blockId}"]`);
      assert.equal(await captions.locator('.schematic-sheet-heading svg').count(), 0);
      assert.equal(await t.page.getByRole('dialog').count(), 0);
      if (last === first) {
        const frame = block.locator(':scope > .schematic-sheet-frame');
        const clickFrame = async (options) => {
          // Returning from Layout can reveal a retained SVG before its first hit test.
          const position = await waitForAsync(t.page, (id) => {
            const rect = document.querySelector(
              `[data-testid="schematic-canvas"] [data-schematic-sheet-block="${CSS.escape(id)}"] > .schematic-sheet-frame`,
            );
            if (!rect) return null;
            const bounds = rect.getBoundingClientRect();
            for (const row of [0.5, 0.35, 0.65])
              for (const column of [0.5, 0.65, 0.35]) {
                const x = bounds.width * column, y = bounds.height * row;
                if (document.elementFromPoint(bounds.left + x, bounds.top + y) === rect) return { x, y };
              }
            return null;
          }, blockId, { timeout: 5000, polling: 16 });
          assert.ok(position, 'The frame has a clickable area outside its pins and handles.');
          await frame.click({ ...options, position });
        };
        const frameX = Number(await frame.getAttribute('x'));
        const frameWidth = Number(await frame.getAttribute('width'));
        assert.ok(frameWidth < 17.78);
        assert.ok(Math.abs(frameX + frameWidth / 2 - first.x) < 10.16);
        const extracted = await t.currentNativeFiles();
        const sheetFile = extracted.files.find(({ name }) => name.startsWith('sheets/subsheet-1-'));
        const rootFile = extracted.files.find(({ name }) => name === extracted.entry.replace(/\.kicad_pro$/, '.kicad_sch'));
        const diagram = parseSExpr(rootFile.source);
        const childDiagram = parseSExpr(sheetFile.source);
        const [pinRecord] = children(children(diagram, 'sheet')[0], 'pin');
        const [portRecord] = children(childDiagram, 'hierarchical_label');
        assert.equal(val(pinRecord), 'Pin 1');
        assert.equal(val(portRecord), 'Pin 1');
        assert.deepEqual(children(diagram, 'label').map((label) => val(label)),
          t.nativeBaseline.schematic.labels.map(({ text }) => text));
        assert.equal(children(childDiagram, 'label').length, 0);
        const pinAt = child(pinRecord, 'at');
        const portAt = child(portRecord, 'at');
        const hasWireAt = (sheet, at) => children(sheet, 'wire').some((wire) =>
          children(child(wire, 'pts'), 'xy').some((point) => num(point) === num(at) && num(point, 2) === num(at, 2)));
        assert.ok(hasWireAt(diagram, pinAt), 'The parent sheet pin has a native wire.');
        assert.ok(hasWireAt(childDiagram, portAt), 'The child port has a native wire.');
        assert.ok(Math.hypot(num(portAt) - leftPin.x, num(portAt, 2) - leftPin.y) >= 5.0799);
        const preview = block.locator(':scope > [data-schematic-sheet-preview]');
        const zoomUntil = async (deltaY, visible) => {
          const { x, y, width, height } = await frame.boundingBox();
          for (let step = 0; step < 24 && Boolean(await preview.count()) !== visible; step++) {
            await t.canvas.dispatchEvent('wheel', { clientX: x + width / 2, clientY: y + height / 2, deltaY });
            const largeEnough = await frame.evaluate((rect) => {
              const bounds = rect.getBoundingClientRect();
              return bounds.width * 0.7 >= 24 && bounds.height * 0.7 >= 16;
            });
            assert.equal(Boolean(await preview.count()), largeEnough,
              'The inset preview follows the current zoom without waiting for a viewBox rebase.');
          }
          assert.equal(Boolean(await preview.count()), visible);
        };
        await zoomUntil(-100, true);
        await zoomUntil(100, false);
        assert.ok(await frame.isVisible());
        assert.equal(await captions.locator(':scope > .schematic-sheet-terminal').count(), 1);
        await t.canvas.press('Space');
        await t.canvas.press('Escape');
        assert.equal(await block.getAttribute('data-selected'), null);
        const baseStroke = await stroke(frame);
        const selectionPaint = block.locator(':scope > [data-selection-only]');
        assert.equal(await selectionPaint.isVisible(), false);
        const handle = (side) => block.locator(`[data-schematic-sheet-resize-handle="${side}"]`);
        for (const [side, cursor] of Object.entries({
          nw: 'nwse', n: 'ns', ne: 'nesw', e: 'ew', se: 'nwse', s: 'ns', sw: 'nesw', w: 'ew',
        })) {
          assert.equal(await handle(side).locator('path').count(), 0);
          assert.equal(await handle(side).locator('rect').getAttribute('fill'), 'transparent');
          assert.equal(await handle(side).evaluate((node) => getComputedStyle(node).cursor), `${cursor}-resize`);
        }
        await clickFrame();
        assert.equal(await block.getAttribute('data-selected'), 'true');
        assert.equal(await selectionPaint.isVisible(), true);
        assert.deepEqual(await stroke(selectionPaint), componentSelection);
        assert.deepEqual(await stroke(frame), baseStroke);
        await t.canvas.press('Escape');
        const frameSize = () => frame.evaluate((rect) =>
          ['x', 'y', 'width', 'height'].map((key) => Number(rect.getAttribute(key))));
        const initialFrame = await frameSize();
        const revisionBeforeResize = (await partsSearchState(t)).revision;
        const resize = async () => {
          const start = { x: initialFrame[0] + initialFrame[2], y: initialFrame[1] + initialFrame[3] };
          await t.move(start);
          await t.page.mouse.down();
          await t.move({ x: start.x + 5.08, y: start.y + 5.08 });
          const shown = await frameSize();
          assert.deepEqual(shown.slice(0, 2), initialFrame.slice(0, 2));
          assert.ok(shown[2] > initialFrame[2] && shown[3] > initialFrame[3]);
          assert.equal((await partsSearchState(t)).revision, revisionBeforeResize);
          return shown;
        };
        await resize();
        await t.canvas.press('Escape');
        await t.page.mouse.up();
        assert.deepEqual(await frameSize(), initialFrame);
        const [x, y, width, height] = initialFrame;
        await t.move({ x: x + width * 0.3, y });
        await t.page.mouse.down();
        await t.move({ x: x + width * 0.3 - 3.81, y: y - 3.81 });
        const topResize = await frameSize();
        assert.deepEqual([topResize[0], topResize[2]], [x, width]);
        assert.ok(topResize[1] < y && Math.abs(topResize[1] + topResize[3] - y - height) < 1e-6);
        await t.canvas.press('Escape');
        await t.page.mouse.up();
        await t.canvas.press('Escape');
        assert.equal(await block.getAttribute('data-selected'), null);
        const shown = await resize();
        await t.page.mouse.up();
        assert.equal(await block.getAttribute('data-selected'), 'true');
        assert.deepEqual(await frameSize(), shown);
        const resizedFiles = await t.currentNativeFiles();
        const resizedParent = parseSExpr(resizedFiles.files.find(({ name }) => name === rootFile.name).source);
        const resizedBlock = children(resizedParent, 'sheet')[0];
        assert.deepEqual([num(child(resizedBlock, 'size')), num(child(resizedBlock, 'size'), 2)], shown.slice(2));
        const resizedPin = child(children(resizedBlock, 'pin')[0], 'at');
        assert.ok(hasWireAt(resizedParent, resizedPin));
        assert.deepEqual(resizedFiles.files.find(({ name }) => name === sheetFile.name), sheetFile);
        await t.button('Undo').click();
        assert.deepEqual(await frameSize(), initialFrame);
        assert.deepEqual(await t.currentNativeFiles(), extracted);
        if (!(await block.getAttribute('data-selected'))) await clickFrame();
        await clickFrame({ modifiers: ['ControlOrMeta'] });
        assert.equal(await block.getAttribute('data-selected'), null);
        assert.equal(await selectionPaint.isVisible(), false);
        const title = captions.locator('.schematic-sheet-heading text[data-selection-id]');
        const titleSelection = captions.locator('.schematic-sheet-heading [data-selection-only]');
        await title.click();
        assert.equal(await block.getAttribute('data-selected'), null);
        assert.equal(await titleSelection.isVisible(), true);
        const titleBox = await title.boundingBox();
        const titleCenter = { x: titleBox.x + titleBox.width / 2, y: titleBox.y + titleBox.height / 2 };
        const dragTitle = async () => {
          await t.page.mouse.move(titleCenter.x, titleCenter.y);
          await t.page.mouse.down();
          await t.page.mouse.move(titleCenter.x + 36, titleCenter.y - 24, { steps: 4 });
          assert.ok((await title.boundingBox()).x > titleBox.x, 'The selected name previews its new position.');
          assert.deepEqual(await frameSize(), initialFrame);
          const guide = t.canvas.getByTestId('field-owner-guide');
          await guide.waitFor({ state: 'attached' });
          const [frameEnd, nameEnd] = await guide.evaluate((line) => {
            const matrix = line.getScreenCTM();
            return [[line.x1, line.y1], [line.x2, line.y2]].map(([x, y]) => {
              const screen = new DOMPoint(x.baseVal.value, y.baseVal.value).matrixTransform(matrix);
              return { x: screen.x, y: screen.y };
            });
          });
          const borderDistance = (point, box) => Math.min(
            Math.hypot(point.x - box.x, point.y - Math.max(box.y, Math.min(box.y + box.height, point.y))),
            Math.hypot(point.x - box.x - box.width, point.y - Math.max(box.y, Math.min(box.y + box.height, point.y))),
            Math.hypot(point.x - Math.max(box.x, Math.min(box.x + box.width, point.x)), point.y - box.y),
            Math.hypot(point.x - Math.max(box.x, Math.min(box.x + box.width, point.x)), point.y - box.y - box.height),
          );
          const glyphBounds = (locator) => locator.evaluate((node) => {
            const box = node.getBBox();
            const matrix = node.getScreenCTM();
            const topLeft = new DOMPoint(box.x, box.y).matrixTransform(matrix);
            return { x: topLeft.x, y: topLeft.y, width: box.width * matrix.a, height: box.height * matrix.d };
          });
          const frameBox = await glyphBounds(frame);
          const nameBox = await glyphBounds(title);
          assert.ok(Math.hypot(
            frameEnd.x - (frameBox.x + frameBox.width / 2),
            frameEnd.y - (frameBox.y + frameBox.height / 2),
          ) < 0.1, JSON.stringify({ frameEnd, frameBox }));
          assert.ok(borderDistance(nameEnd, nameBox) < 0.1, JSON.stringify({ nameEnd, nameBox }));
        };
        await dragTitle();
        await t.canvas.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
        assert.equal(await t.canvas.getByTestId('field-owner-guide').count(), 1);
        await t.canvas.press('Escape');
        await t.page.mouse.up();
        assert.deepEqual(await title.boundingBox(), titleBox);
        assert.deepEqual(await t.currentNativeFiles(), extracted);
        await t.canvas.press('Escape');
        const bounds = await frame.boundingBox();
        assert.ok(titleBox.y + titleBox.height < bounds.y, 'The title is above the frame.');
        assert.ok(Math.abs(titleBox.x + titleBox.width / 2 - (bounds.x + bounds.width / 2)) < 0.1);
        await t.page.mouse.move(titleBox.x - 3, titleBox.y - 2);
        await t.page.mouse.down();
        await t.page.mouse.move(titleBox.x + titleBox.width + 3, titleBox.y + titleBox.height + 2, { steps: 4 });
        await t.page.mouse.up();
        assert.equal(await block.getAttribute('data-selected'), null);
        assert.ok(await titleSelection.isVisible(), 'A name-only marquee selects the text.');
        await dragTitle();
        await t.page.mouse.up();
        const movedNameFiles = await t.currentNativeFiles();
        const movedDiagram = parseSExpr(movedNameFiles.files.find(({ name }) => name === rootFile.name).source);
        const nameAt = (sheet) =>
          child(children(children(sheet, 'sheet')[0], 'property').find((field) => val(field) === 'Sheetname'), 'at');
        assert.notDeepEqual(nameAt(movedDiagram), nameAt(diagram));
        assert.deepEqual(children(movedDiagram, 'wire'), children(diagram, 'wire'));
        assert.deepEqual(movedNameFiles.files.find(({ name }) => name === sheetFile.name), sheetFile);
        await t.button('Undo').click();
        assert.deepEqual(await t.currentNativeFiles(), extracted);
        assert.deepEqual(await title.boundingBox(), titleBox);
        const leadPoints = children(diagram, 'wire')
          .map((wire) => children(child(wire, 'pts'), 'xy'))
          .find((points) => points.some((point) => num(point) === num(pinAt) && num(point, 2) === num(pinAt, 2)));
        assert.ok(leadPoints, 'The fixture has a wire attached to the sheet pin.');
        const junctionId = uid();
        const [leadStart, leadEnd] = leadPoints;
        const junction = [(num(leadStart) + num(leadEnd)) / 2, (num(leadStart, 2) + num(leadEnd, 2)) / 2]
          .map((coordinate) => String(Number(coordinate.toFixed(4))));
        const withJunction = [...diagram, ['junction', ['at', ...junction],
          ['diameter', '0'], ['color', '0', '0', '0', '0'], ['uuid', JSON.stringify(junctionId)]]];
        await t.button('Source').click();
        await selectSourceFile(t.page, rootFile.name);
        await fillSource(t.page, writeSExpr(withJunction) + '\n');
        await t.button('Schematic').click();
        await t.canvas.waitFor();
        const beforePinFiles = await t.currentNativeFiles();
        const originalPin = { x: num(pinAt), y: num(pinAt, 2) };
        await t.button('SPICE').click();
        const simulation = t.page.getByRole('region', { name: 'Simulation settings', exact: true });
        await simulation.waitFor();
        await settleInspection(t.page);
        await t.canvas.press('Escape');
        const terminal = captions.locator(':scope > [data-schematic-sheet-pin]');
        assert.ok(await simulation.isVisible());
        assert.equal(await t.canvas.locator('[data-schematic-sheet-pin-owner]').count(), 1);
        await t.click(originalPin);
        assert.equal(await block.getAttribute('data-selected'), null);
        assert.equal(await terminal.getAttribute('data-selected'), 'true');
        const terminalId = await terminal.getAttribute('data-schematic-sheet-pin');
        assert.ok(await t.canvas.locator(`[data-schematic-sheet-pin-mark="${terminalId}"][data-selection-only]`).isVisible());
        const terminalAt = () => terminal.evaluate((node) => {
          const [, x, y] = node.getAttribute('transform').match(/^translate\(([^ ]+) ([^)]+)\)/);
          return { x: Number(x), y: Number(y) };
        });
        const angle = num(pinAt, 3);
        const tangent = angle === 90 || angle === 270 ? 'x' : 'y';
        const middle = tangent === 'x' ? x + width / 2 : y + height / 2;
        const target = { ...originalPin, [tangent]: originalPin[tangent] + (originalPin[tangent] < middle ? 2.54 : -2.54) };
        const revisionBeforePinDrag = (await partsSearchState(t)).revision;
        const dragPin = async (destination = target) => {
          await t.move(originalPin);
          await t.page.mouse.down();
          await t.move(destination);
          assert.notDeepEqual(await terminalAt(), originalPin);
          assert.deepEqual(await frameSize(), initialFrame);
          assert.equal((await partsSearchState(t)).revision, revisionBeforePinDrag);
        };
        await dragPin();
        await t.canvas.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
        assert.notDeepEqual(await terminalAt(), originalPin);
        await t.canvas.press('Escape');
        await t.page.mouse.up();
        assert.deepEqual(await terminalAt(), originalPin);
        await simulation.getByRole('button', { name: 'Close simulation settings' }).click();
        await simulation.waitFor({ state: 'hidden' });
        await t.canvas.press('Escape');
        assert.equal(await terminal.getAttribute('data-selected'), null);
        await runCanvasAction(t.page, 'Drag with connections');
        assert.ok(await t.page.locator('.canvas-wrap.tool-drag').isVisible());
        await terminal.locator('text:not([data-selection-only] *)').click();
        assert.equal(await terminal.getAttribute('data-selected'), 'true');
        const opposite = {
          x: angle === 0 ? x : angle === 180 ? x + width : originalPin.x,
          y: angle === 270 ? y : angle === 90 ? y + height : originalPin.y,
        };
        await dragPin(opposite);
        const acceptedPin = await terminalAt();
        await t.page.mouse.up();
        const movedPinFiles = await t.currentNativeFiles();
        const movedPinDiagram = parseSExpr(movedPinFiles.files.find(({ name }) => name === rootFile.name).source);
        const savedPin = child(children(children(movedPinDiagram, 'sheet')[0], 'pin')[0], 'at');
        assert.deepEqual({ x: num(savedPin), y: num(savedPin, 2) }, acceptedPin);
        assert.equal(num(savedPin, 3), (angle + 180) % 360);
        assert.ok(hasWireAt(movedPinDiagram, savedPin), 'The native parent wire follows the moved pin.');
        const retainedJunction = children(movedPinDiagram, 'junction')
          .find((node) => val(child(node, 'uuid')) === junctionId);
        assert.deepEqual(child(retainedJunction, 'at').slice(1), junction);
        assert.ok(hasWireAt(movedPinDiagram, child(retainedJunction, 'at')));
        for (const wire of children(movedPinDiagram, 'wire')) {
          const [a, b] = children(child(wire, 'pts'), 'xy').map((p) => ({ x: num(p), y: num(p, 2) }));
          if (a.x === b.x && a.x >= x - 1e-5 && a.x <= x + width + 1e-5)
            assert.ok(Math.max(a.y, b.y) <= y + 1e-5 || Math.min(a.y, b.y) >= y + height - 1e-5);
          else if (a.y === b.y && a.y >= y - 1e-5 && a.y <= y + height + 1e-5)
            assert.ok(Math.max(a.x, b.x) <= x + 1e-5 || Math.min(a.x, b.x) >= x + width - 1e-5);
        }
        assert.deepEqual(movedPinFiles.files.find(({ name }) => name === sheetFile.name), sheetFile);
        await t.button('Undo').click();
        assert.deepEqual(await t.currentNativeFiles(), beforePinFiles);
        await t.button('Undo').click();
        assert.deepEqual(await t.currentNativeFiles(), extracted);
        await t.canvas.press('v');
        assert.deepEqual(await terminalAt(), originalPin);
        await t.canvas.press('Escape');
        const marqueeBounds = await frame.boundingBox();
        await t.page.mouse.move(marqueeBounds.x - 4, marqueeBounds.y - 4);
        await t.page.mouse.down();
        await t.page.mouse.move(marqueeBounds.x + marqueeBounds.width + 4, marqueeBounds.y + marqueeBounds.height + 4, { steps: 4 });
        await t.page.mouse.up();
        assert.equal(await block.getAttribute('data-selected'), 'true');
        assert.deepEqual(await frameSize(), initialFrame, 'A nearby marquee leaves the frame in place.');
        await t.canvas.press('ControlOrMeta+x');
        assert.equal(await block.getAttribute('data-selected'), 'true', 'Cut preserves the selected branch.');
        await openSchematicPanel(t.page, 'Selection');
        await sheetsFilter.uncheck();
        await t.page.keyboard.press('Escape');
        assert.equal(await handle('se').count(), 0);
        await clickFrame();
        assert.equal(await block.getAttribute('data-selected'), null);
        await openSchematicPanel(t.page, 'Selection');
        await sheetsFilter.click({ button: 'right' });
        assert.equal(await filters.getByRole('checkbox', { name: 'Symbols', exact: true }).isChecked(), false);
        await t.page.keyboard.press('Escape');
        await t.click(second);
        assert.equal(await t.selectedPart(second).evaluate((node) => node.classList.contains('is-selected')), false);
        await clickFrame();
        assert.equal(await block.getAttribute('data-selected'), 'true');
        await openSchematicPanel(t.page, 'Selection');
        await filters.getByRole('checkbox', { name: 'All', exact: true }).check();
        await t.page.keyboard.press('Escape');
        const action = (name) => menu.getByRole('menuitem', { name, exact: true });
        await clickFrame({ button: 'right' });
        await assertContextMenuGroups(menu, [
          ['Highlight'],
          ['Move', 'Drag with connections', 'Rotate selection', 'Mirror horizontally', 'Mirror vertically'],
          ['Delete selection'],
        ]);
        for (const name of [
          'Highlight', 'Move', 'Drag with connections',
          'Rotate selection', 'Mirror horizontally', 'Mirror vertically', 'Delete selection',
        ]) assert.equal(await action(name).isEnabled(), true, name);
        await action('Highlight').press('ArrowRight');
        for (const name of ['Layout', 'Assembly', 'Source']) assert.ok(await action(name).isEnabled());
        await action('Layout').click();
        await t.page.locator('[data-testid="layout-canvas"][data-layout-selection-count="1"]').waitFor();
        await t.button('Schematic').click();
        await clickFrame({ button: 'right' });
        for (const [name, mode] of [['Move', 'move'], ['Drag with connections', 'drag']]) {
          await action(name).click();
          assert.equal(await t.canvas.getAttribute('data-move-preview'), mode);
          await t.move({ x: first.x + 10.16, y: first.y + 5.08 });
          assert.notEqual(Number(await frame.getAttribute('x')), frameX);
          await t.canvas.press('Escape');
          await t.page.locator('[data-testid="schematic-canvas"]:not([data-move-preview])').waitFor();
          assert.equal(Number(await frame.getAttribute('x')), frameX);
          await clickFrame({ button: 'right' });
        }
        await action('Rotate selection').click();
        assert.notEqual(Number(await frame.getAttribute('width')), frameWidth);
        await t.button('Undo').click();
        await clickFrame();
        await t.canvas.press('Delete');
        await block.waitFor({ state: 'detached' });
        assert.equal((await t.currentProject()).pcb.footprints.length, t.nativeBaseline.pcb.footprints.length - 1);
        await t.button('Undo').click();
        await clickFrame({ button: 'right' });
        await menu.waitFor();
        assert.equal(await action('Properties').count(), 0);
        assert.equal(await action('Move').isEnabled(), true);
        await t.page.keyboard.press('Escape');
        await properties.getByLabel('Reference', { exact: true }).waitFor();
        await t.canvas.press('e');
        assert.equal(await t.page.getByRole('dialog').count(), 0);
        assert.deepEqual(await propertyMetrics(), componentMetrics);
        assert.equal(await properties.getByRole('tab', { name: 'General', exact: true }).getAttribute('aria-selected'), 'true');
        const removeSheet = properties.getByRole('button', { name: 'Delete object', exact: true });
        assert.equal(await removeSheet.locator('xpath=..').getAttribute('class'), 'property-tabs-action');
        assert.equal(await properties.getByRole('tabpanel', { name: 'General' }).getByRole('combobox').count(), 1);
        const name = properties.getByLabel('Reference', { exact: true });
        assert.equal(await name.evaluate((input) => input === document.activeElement), true);
        await name.fill('Power stage');
        await name.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
        assert.equal(await block.isVisible(), true);
        await name.press('Enter');
        const edited = t.canvas.getByRole('button', { name: 'Open sheet Power stage' });
        await edited.waitFor();
        await properties.getByRole('button', { name: 'Add pin', exact: true }).click();
        const pin = properties.getByLabel('Pin name', { exact: true });
        const type = properties.getByRole('combobox', { name: 'Pin type', exact: true });
        const apply = properties.getByRole('button', { name: 'Apply', exact: true });
        assert.equal(await pin.inputValue(), 'Pin 2');
        assert.equal(await type.textContent(), 'Input');
        await pin.fill('Spare');
        await type.click();
        await t.page.getByRole('option', { name: 'Output', exact: true }).click();
        await pin.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
        await t.button('Toggle right sidebar').click();
        await properties.waitFor({ state: 'hidden' });
        await t.button('Toggle right sidebar').click();
        assert.equal(await pin.inputValue(), 'Spare');
        assert.equal(await type.textContent(), 'Output');
        await apply.click();
        await captions.locator(':scope > [data-schematic-sheet-pin]')
          .locator('text:not([data-selection-only] *)').getByText('Spare', { exact: true }).waitFor();
        const after = await t.currentProject();
        assert.deepEqual(after.schematic.parts.map(({ id }) => id), [second.id]);
        assert.deepEqual(after.pcb.footprints.map(({ id, symbolId }) => ({ id, symbolId })),
          t.nativeBaseline.pcb.footprints.map(({ id, symbolId }) => ({ id, symbolId })));
        await t.button('Undo').click();
        await t.button('Undo').click();
        await t.button('Undo').click();
        await t.undo();
      }
    }

    const files = await t.currentNativeFiles();
    const childFile = files.files.find(({ name }) => /^sheets\/subsheet-1-[0-9a-f]{12}\.kicad_sch$/.test(name));
    assert.ok(childFile, 'The command creates a native child schematic immediately.');
    assert.equal(children(parseSExpr(childFile.source), 'symbol').length, 2);

    const path = t.page.getByRole('navigation', { name: 'Sheet path', exact: true });
    assert.equal(await path.count(), 0, 'Home leaves the space below the toolbar to the canvas.');
    await t.canvas.getByRole('button', { name: 'Open sheet Subsheet 1', exact: true }).press('Enter');
    await path.getByText('Subsheet 1', { exact: true }).waitFor();
    const pathBounds = await path.boundingBox();
    const toolbarBounds = await toolbar.boundingBox();
    assert.ok(Math.abs(pathBounds.height - toolbarBounds.height) < 1);
    const ancestor = path.getByRole('button', { name: 'Home', exact: true });
    const ancestorBounds = await ancestor.boundingBox();
    assert.ok(
      Math.abs(ancestorBounds.y + ancestorBounds.height / 2 - pathBounds.y - pathBounds.height / 2) <= 1,
      'Breadcrumb controls are vertically centred.',
    );
    await ancestor.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    assert.equal(await path.isVisible(), true);
    await ancestor.press('Enter');
    await path.waitFor({ state: 'detached' });
    assert.equal(await t.canvas.evaluate((canvas) => canvas === document.activeElement), true);
    await t.canvas.getByRole('button', { name: 'Open sheet Subsheet 1', exact: true })
      .locator(':scope > .schematic-sheet-frame').dblclick();
    await path.getByText('Subsheet 1', { exact: true }).waitFor();
    await ancestor.press('Enter');
    await path.waitFor({ state: 'detached' });
    await t.undo();
  });

  await run('Place subsheet previews and creates an empty frame from the schematic toolbar', async (t) => {
    const toolbar = t.page.getByRole('group', { name: 'Schematic tools', exact: true });
    const placeTools = toolbar.getByRole('group', { name: 'Place and connect', exact: true });
    const place = placeTools.getByRole('button', { name: 'Place subsheet', exact: true });
    await placeTools.getByRole('button', { name: 'Wire', exact: true }).waitFor();
    await placeTools.getByRole('combobox', { name: 'Place electrical marker' }).waitFor();
    const preview = t.canvas.getByTestId('schematic-sheet-placement-preview');
    const geometry = (frame) => frame.evaluate((node) =>
      ['x', 'y', 'width', 'height'].map((name) => Number(node.getAttribute(name))),
    );
    const at = { x: 41, y: 51 };
    await place.press('Enter');
    assert.equal(await place.getAttribute('aria-pressed'), 'true');
    await t.move(at);
    const shown = await geometry(preview);
    assert.deepEqual(shown.slice(0, 2), [snap(at.x), snap(at.y)]);
    await t.canvas.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
    assert.equal(await place.getAttribute('aria-pressed'), 'true');
    await t.canvas.press('Escape');
    await preview.waitFor({ state: 'detached' });
    await t.expectClean();

    await place.click();
    await t.move(at);
    assert.deepEqual(await geometry(preview), shown);
    await t.click(at);
    const frame = t.canvas.getByRole('button', { name: 'Open sheet Subsheet 1', exact: true });
    assert.deepEqual(await geometry(frame.locator('.schematic-sheet-frame')), shown);
    assert.equal(await frame.getAttribute('data-selected'), 'true');
    assert.equal(await place.getAttribute('aria-pressed'), 'false');
    const general = t.inspector().getByRole('tabpanel', { name: 'General', exact: true });
    await general.getByRole('button', { name: 'Add pin', exact: true }).waitFor();
    const placed = await t.currentNativeFiles();
    const sheetFile = placed.files.find(({ name }) => /^sheets\/subsheet-1-[0-9a-f]{12}\.kicad_sch$/.test(name));
    const empty = parseSExpr(sheetFile.source);
    for (const kind of ['symbol', 'wire', 'hierarchical_label'])
      assert.deepEqual(children(empty, kind), []);

    const view = t.page.getByRole('combobox', { name: 'View', exact: true });
    await view.click();
    await t.page.getByRole('option', { name: 'Sheet hierarchy', exact: true }).click();
    const hierarchy = t.page.getByRole('listbox', { name: 'Sheet hierarchy', exact: true });
    assert.deepEqual(await hierarchy.getByRole('option').allTextContents(), ['Home', 'Subsheet 1']);
    await hierarchy.getByRole('option', { name: 'Subsheet 1', exact: true }).click();
    const path = t.page.getByRole('navigation', { name: 'Sheet path', exact: true });
    await path.getByText('Subsheet 1', { exact: true }).waitFor();
    assert.equal(await t.canvas.evaluate((canvas) => canvas === document.activeElement), true);

    await place.click();
    const nestedAt = await t.canvas.evaluate(({ viewBox }) => {
      const { x, y, width, height } = viewBox.baseVal;
      return { x: x + width / 3, y: y + height / 3 };
    });
    await t.move(nestedAt);
    const nestedPreview = await geometry(preview);
    await t.click(nestedAt);
    assert.deepEqual(await geometry(frame.locator('.schematic-sheet-frame')), nestedPreview);
    const nested = await t.currentNativeFiles();
    assert.equal(children(parseSExpr(nested.files.find(({ name }) => name === sheetFile.name).source), 'sheet').length, 1);
    await t.button('Undo').click();
    assert.deepEqual(await t.currentNativeFiles(), placed);

    await path.getByRole('button', { name: 'Home', exact: true }).click();
    await path.waitFor({ state: 'detached' });
    await t.undo();
  }, defaultAppearance, source, true);

  const blockedSheetCase = 'Connected sheet drag holds the nearest valid preview at a blocked position';
  if (!casePattern || casePattern.test(blockedSheetCase)) {
    const { createBlankProject } = await tsImport('../../../lib/project/blank.ts', import.meta.url);
    const { ProjectCore } = await tsImport('../../../core/project-core.ts', import.meta.url);
    const { schematicSheetBlocks } = await tsImport('../../../lib/schematic/hierarchy.ts', import.meta.url);
    const base = createBlankProject();
    const core = new ProjectCore(base);
    const schematicId = base.schematic.id;
    core.execute('schematic.sheet.create', {
      schematicId,
      name: 'Stage',
      fileName: 'stage.kicad_sch',
      position: { x: 25.4, y: 38.1 },
      pins: [{ name: 'OUT', shape: 'output' }],
    });
    const [frame] = schematicSheetBlocks(core.getSnapshot().project.schematic);
    const [pin] = frame.pins;
    const x = snap(pin.x + 2.54);
    core.execute('schematic.wires', {
      schematicId,
      routes: [
        [{ x: pin.x, y: pin.y }, { x: snap(pin.x + 12.7), y: pin.y }],
        [{ x, y: snap(pin.y + 1.27) }, { x, y: snap(pin.y + 7.62) }],
      ],
    });
    await run(blockedSheetCase, async (t) => {
      const notice = t.page.locator('.workbench-operation-notice');
      const anchor = { x: snap(frame.x + frame.width / 2), y: snap(frame.y + frame.height / 2) };
      const approach = { x: anchor.x, y: snap(anchor.y + 2.54) };
      const blocked = { x: snap(anchor.x + 2.54), y: snap(anchor.y + 2.54) };
      const accepted = { x: snap(anchor.x + 5.08), y: snap(anchor.y + 2.54) };
      const boundary = { x: snap(frame.x + 1.27), y: snap(frame.y + 2.54) };
      const jumpTo = async (position) => {
        const client = await t.canvas.evaluate((svg, point) => {
          const at = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM());
          return { x: at.x, y: at.y };
        }, position);
        await t.page.mouse.move(client.x, client.y);
      };
      const framePose = () => t.canvas.locator('.schematic-sheet-frame').evaluate((node) => ({
        x: Number(node.getAttribute('x')), y: Number(node.getAttribute('y')),
      }));
      const checkCursor = (expected) => waitForAsync(t.page, (expected) => {
        const surface = document.querySelector('[data-testid="schematic-canvas"]')?.parentElement;
        return surface && (getComputedStyle(surface).cursor === 'not-allowed') === expected;
      }, expected);
      const baseline = await t.currentNativeFiles();

      await t.click(anchor);
      await t.page.mouse.down();
      await t.move(approach);
      await jumpTo(blocked);
      await checkCursor(true);
      assert.deepEqual(await framePose(), boundary);
      assert.equal(await notice.count(), 0);
      await t.page.mouse.up();
      assert.deepEqual(await framePose(), boundary);
      assert.equal(await notice.count(), 0);
      await t.undo();
      assert.deepEqual(await t.currentNativeFiles(), baseline);

      await t.click(anchor);
      await t.canvas.press('g');
      await t.move(approach);
      await jumpTo(blocked);
      await checkCursor(true);
      assert.deepEqual(await framePose(), boundary);
      await t.click(blocked);
      assert.deepEqual(await framePose(), boundary);
      assert.equal(await notice.count(), 0);
      assert.equal(await t.canvas.getAttribute('data-move-preview'), null);
      await t.undo();
      assert.deepEqual(await t.currentNativeFiles(), baseline);

      await t.click(anchor);
      await t.page.mouse.down();
      await t.move(approach);
      await jumpTo(blocked);
      await checkCursor(true);
      assert.deepEqual(await framePose(), boundary);
      await t.move(accepted);
      await checkCursor(false);
      await t.page.mouse.up();
      assert.equal(await notice.count(), 0);
      const [dragged] = schematicSheetBlocks((await t.currentProject()).schematic);
      assert.equal(dragged.x, snap(frame.x + 5.08));
      assert.equal(dragged.y, boundary.y);
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), baseline);
    }, defaultAppearance, serializeProject(core.getSnapshot().project));
  }

  const dividerCase = 'The extracted LM2596 divider paints captions above wires and drags connected pins by name';
  if (!casePattern || casePattern.test(dividerCase)) {
    const stem = 'lm2596-to220-5-buck';
    const entry = stem + '.kicad_pro';
    const directory = new URL(`../../../examples/references/${stem}/`, import.meta.url);
    const files = await Promise.all(['pro', 'sch', 'pcb'].map(async (type) => {
      const name = `${stem}.kicad_${type}`;
      return { name, source: await readFile(new URL(name, directory), 'utf8') };
    }));
    const fixture = projectFromNativeFiles({ entry, files });
    await run(dividerCase, async (t) => {
      const [upper, lower] = ['R1', 'R2'].map((ref) => fixture.schematic.parts.find((part) => part.ref === ref));
      await t.canvas.press('Space');
      await t.click(upper);
      await t.page.keyboard.down('Shift');
      await t.click(lower);
      await t.page.keyboard.up('Shift');
      await runCanvasAction(t.page, 'Create subsheet');
      const sheet = t.canvas.getByRole('button', { name: 'Open sheet Subsheet 1', exact: true });
      const id = await sheet.getAttribute('data-schematic-sheet-block');
      const captions = t.canvas.locator(`[data-schematic-sheet-caption-owner="${id}"]`);
      const title = captions.locator('.schematic-sheet-heading text[data-selection-id]');
      const originalFiles = await t.currentNativeFiles();
      const rootFile = originalFiles.entry.replace(/\.kicad_pro$/, '.kicad_sch');
      const diagram = parseSExpr(originalFiles.files.find(({ name }) => name === rootFile).source);
      const block = children(diagram, 'sheet').find((node) => val(child(node, 'uuid')) === id);
      const pin = children(block, 'pin').find((node) => val(node) === 'Pin 1');
      const point = (at) => ({ x: num(at), y: num(at, 2) });
      const origin = point(child(pin, 'at'));
      assert.equal(num(child(pin, 'at'), 3), 90);
      const pinId = val(child(pin, 'uuid'));
      const terminal = captions.locator(`[data-schematic-sheet-pin="${pinId}"]`);
      const label = terminal.locator('text:not([data-selection-only] *)');
      const lead = children(diagram, 'wire').find((wire) =>
        wireEndsAt([children(child(wire, 'pts'), 'xy').map(point)], origin),
      );
      const [contact] = children(child(lead, 'pts'), 'xy').map(point).filter((end) => !wireEndsAt([[end]], origin));
      const leadId = val(child(lead, 'uuid'));
      const paintOrder = await captions.evaluate((node, id) => {
        const wire = node.ownerSVGElement.querySelector(`[data-selection-id="${id}"]`);
        return Boolean(wire.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
      }, leadId);
      assert.ok(paintOrder, 'Both the title and pin text paint after the parent wires.');
      const titleCenter = await drawingCenter(title);
      assert.ok(titleCenter.y > contact.y && titleCenter.y < origin.y);
      assert.ok(await title.evaluate((node, { x, y }) => {
        const p = new DOMPoint(x, y).matrixTransform(node.ownerSVGElement.getScreenCTM());
        return document.elementFromPoint(p.x, p.y)?.closest('.schematic-sheet-heading')
          === node.closest('.schematic-sheet-heading');
      }, { x: origin.x, y: titleCenter.y }), 'The title can be picked where the wire crosses it.');

      const frame = point(child(block, 'at'));
      const right = snap(frame.x + num(child(block, 'size')));
      for (const { target, angle, direction } of [
        { target: { x: snap(origin.x - 2.54), y: origin.y }, angle: 90, direction: 'top' },
        { target: { x: right, y: snap(frame.y + 7.62) }, angle: 0, direction: 'right' },
      ]) {
        const press = await drawingCenter(label);
        await t.move(press);
        await t.page.mouse.down();
        await t.move({ x: press.x + target.x - origin.x, y: press.y + target.y - origin.y });
        const rotation = angle === 90 ? 90 : 0;
        assert.equal(await terminal.getAttribute('transform'), `translate(${target.x} ${target.y}) rotate(${rotation})`);
        const preview = await visibleWires(t.canvas);
        assert.ok(wireEndsAt(preview, contact), 'The lead retains its original fixed contact.');
        assert.ok(preview.some((ends) => {
          if (!wireEndsAt([ends], target)) return false;
          const other = ends.find((end) => !wireEndsAt([[end]], target));
          return direction === 'top'
            ? other.x === target.x && other.y < target.y
            : other.y === target.y && other.x > target.x;
        }), 'The visible lead exits the new pin position before release.');
        await t.page.mouse.up();
        assert.deepEqual(await visibleWires(t.canvas), preview);
        await t.button('Undo').click();
        assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      }
    }, defaultAppearance, serializeProject(fixture));
  }

  const vinCase = 'A wired VIN selects independently and moves to each frame edge';
  const projectListCase = 'List locates nested parts from Home and opens Properties on another sheet';
  if (!casePattern || casePattern.test(vinCase) || casePattern.test(projectListCase)) {
    const fixture = new URL('../../../tests/fixtures/schematic-hierarchy/', import.meta.url);
    const entry = 'hierarchy.kicad_pro';
    const files = await Promise.all(
      (await readdir(fixture)).filter((name) => name === entry || name.endsWith('.kicad_sch'))
        .map(async (name) => ({ name, source: await readFile(new URL(name, fixture), 'utf8') })),
    );
    const fixtureSource = serializeProject(projectFromNativeFiles({ entry, files }));
    await run(projectListCase, async (t) => {
      const before = await partsSearchState(t);
      const { panel, input } = await openPartsSearch(t);
      await expectPartsSearchRows(panel, ['R1', 'C1', 'R2', 'R3', 'R4']);
      await panel.getByRole('button', { name: 'Filters', exact: true }).click();
      await panel.getByLabel('Filter Sheet', { exact: true }).fill('sense');
      await expectPartsSearchRows(panel, ['R3', 'R4']);
      await input.fill('R3');
      await input.press('Enter');
      await panel.waitFor({ state: 'detached' });
      const path = t.page.getByRole('navigation', { name: 'Sheet path', exact: true });
      await path.getByText('Sense Divider', { exact: true }).waitFor();
      await t.canvas.locator('[data-testid="part-R3"].is-selected').waitFor();
      await settleInspection(t.page);
      assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), true);

      const reopened = await openPartsSearch(t);
      await expectPartsSearchRows(reopened.panel, ['R1', 'C1', 'R2', 'R3', 'R4']);
      await reopened.panel.getByRole('button', { name: 'Edit C1', exact: true }).click();
      await path.getByText('Input Filter', { exact: true }).waitFor();
      const reference = t.inspector().getByLabel('Component reference', { exact: true });
      await reference.waitFor();
      assert.equal(await reference.inputValue(), 'C1');
      assert.equal(await reference.evaluate((node) => document.activeElement === node), true);
      await expectPartsSearchUnchanged(t, before);
    }, defaultAppearance, fixtureSource);
    await run(vinCase, async (t) => {
      const sheet = t.canvas.getByRole('button', { name: 'Open sheet Input Filter', exact: true });
      const thumbnail = sheet.locator(':scope > [data-schematic-sheet-preview]');
      await thumbnail.waitFor();
      const thumbnailGeometry = () => thumbnail.evaluate((node) => [
        ...['x', 'y', 'width', 'height'].map((name) => node.getAttribute(name)),
        node.querySelector(':scope > svg').getAttribute('viewBox'),
      ]);
      const thumbnailWires = thumbnail.locator(':scope > svg > path[stroke-linecap="square"]');
      const originalThumbnail = await thumbnailGeometry();
      const filesBeforeSettings = await t.currentNativeFiles();
      await t.button('Settings').click();
      const preferences = t.page.getByRole('dialog', { name: 'Settings', exact: true });
      await preferences.getByRole('tab', { name: 'Workspace' }).click();
      const previews = preferences.getByRole('switch', { name: 'Show subsheet previews' });
      assert.ok(await previews.isChecked());
      await previews.click();
      await thumbnail.waitFor({ state: 'detached' });
      assert.ok(await sheet.locator(':scope > .schematic-sheet-frame').isVisible());
      await preferences.getByRole('button', { name: 'Reset schematic settings' }).click();
      await preferences.getByRole('button', { name: 'Done' }).click();
      await thumbnail.waitFor();
      assert.deepEqual(await thumbnailGeometry(), originalThumbnail);
      assert.deepEqual(await t.currentNativeFiles(), filesBeforeSettings);
      const originalThumbnailWires = await thumbnailWires.getAttribute('d');
      assert.equal(await thumbnail.evaluate((node) => getComputedStyle(node).opacity), '0.3');
      assert.equal(await thumbnail.locator('.schematic-sheet-terminal').count(), 0);
      const thumbnailInk = await thumbnailWires.evaluate((node) => getComputedStyle(node).stroke);
      assert.match(thumbnailInk, /^rgb\((\d+), \1, \1\)$/);
      assert.equal(
        await thumbnail.locator(':scope > svg > circle').first().evaluate((node) => getComputedStyle(node).fill),
        thumbnailInk,
      );
      const frameInk = await sheet.locator(':scope > .schematic-sheet-frame')
        .evaluate((node) => getComputedStyle(node).stroke);
      assert.notEqual(thumbnailInk, frameInk);
      const originalFiles = await t.currentNativeFiles();
      const parentFile = originalFiles.entry.replace(/\.kicad_pro$/, '.kicad_sch');
      const root = (bundle) => parseSExpr(bundle.files.find(({ name }) => name === parentFile).source);
      const originalParent = root(originalFiles);
      const blockId = await sheet.getAttribute('data-schematic-sheet-block');
      const block = (diagram) => children(diagram, 'sheet')
        .find((record) => val(child(record, 'uuid')) === blockId);
      const vin = (record) => children(record, 'pin').find((node) => val(node) === 'VIN');
      const before = block(originalParent);
      const frame = child(before, 'at');
      const size = child(before, 'size');
      const x = num(frame), y = num(frame, 2);
      const right = snap(x + num(size)), bottom = snap(y + num(size, 2));
      const { x: nextX } = await t.canvas.getByRole('button', { name: 'Open sheet Load Stage' })
        .locator(':scope > .schematic-sheet-frame').evaluate((node) => ({ x: Number(node.getAttribute('x')) }));
      const frameSize = () => sheet.locator(':scope > .schematic-sheet-frame').evaluate((node) =>
        ['x', 'y', 'width', 'height'].map((name) => Number(node.getAttribute(name))),
      );
      await t.move({ x: right, y: bottom });
      await t.page.mouse.down();
      await t.move({ x: nextX, y: bottom + 5.08 });
      const limited = [x, y, snap(nextX - x - 1.27), snap(bottom + 5.08 - y)];
      assert.deepEqual(await frameSize(), limited);
      await t.move({ x: nextX + 5.08, y: bottom + 7.62 });
      limited[3] = snap(bottom + 7.62 - y);
      assert.deepEqual(await frameSize(), limited);
      assert.equal(await t.page.locator('.workbench-operation-notice').count(), 0);
      await t.page.mouse.up();
      assert.deepEqual(await frameSize(), limited);
      assert.equal(await t.page.locator('.workbench-operation-notice').count(), 0);
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      const oldAt = child(vin(before), 'at');
      const topHandleX = x + num(size) * 0.3;
      const limitedTop = Number((num(oldAt, 2) - 1.905).toFixed(4));
      const limitedHeight = Number((bottom - limitedTop).toFixed(4));
      await t.move({ x: topHandleX, y });
      await t.page.mouse.down();
      await t.move({ x: topHandleX, y: y + 8.89 });
      assert.deepEqual(await frameSize(), [x, limitedTop, num(size), limitedHeight]);
      await t.page.mouse.up();
      assert.deepEqual(await frameSize(), [x, limitedTop, num(size), limitedHeight]);
      assert.equal(await t.page.locator('.workbench-operation-notice').count(), 0);
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      const pinId = val(child(vin(before), 'uuid'));
      const pin = t.canvas.locator(`[data-schematic-sheet-pin="${pinId}"].schematic-sheet-terminal`);
      const caption = pin.locator('text:not([data-selection-only] *)');
      assert.equal(await pin.locator('rect').count(), 0);
      const selectedCaption = pin.locator('[data-selection-only] text');
      const selectedSquare = t.canvas.locator(`[data-schematic-sheet-pin-mark="${pinId}"][data-selection-only]`);
      const pinColor = await caption.evaluate((node) => getComputedStyle(node).fill);
      const pinSquare = t.canvas.locator(`[data-schematic-sheet-pin-mark="${pinId}"]:not([data-selection-only])`);
      assert.notEqual(pinColor, frameInk);
      assert.equal(await pinSquare.evaluate((node) => getComputedStyle(node).fill), pinColor);
      const wire = t.canvas.locator('[data-selection-id] line[stroke="var(--wire)"]').first();
      const wireInk = await wire.evaluate((node) => getComputedStyle(node).stroke);
      assert.notEqual(wireInk, frameInk);
      assert.notEqual(wireInk, pinColor);
      const views = [
        { target: { x, y: 38.1 }, angle: 180, input: 'label' },
        { target: { x: 50.8, y }, angle: 90, input: 'mouse' },
        { target: { x: right, y: 38.1 }, angle: 0, input: 'keyboard' },
        { target: { x: 63.5, y: bottom }, angle: 270, input: 'menu' },
      ];
      for (const { target, angle, input } of views) {
        if (input === 'label') await caption.click();
        else await t.click({ x: num(oldAt), y: num(oldAt, 2) });
        assert.equal(await pin.getAttribute('data-selected'), 'true');
        assert.equal(await pin.getAttribute('data-selection-id'), pinId);
        assert.equal(await sheet.getAttribute('data-selected'), null);
        const selectedColor = await selectedCaption.evaluate((node) => getComputedStyle(node).fill);
        assert.notEqual(selectedColor, pinColor);
        assert.deepEqual(await selectedSquare.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.fill, style.stroke];
        }), [selectedColor, 'none']);
        if (input === 'label') {
          await t.canvas.press('Delete');
          assert.equal(await t.button('Undo').isDisabled(), true);
          assert.equal(await pin.getAttribute('data-selected'), 'true');
        }
        let pointerTarget = target;
        if (input === 'keyboard') {
          await t.canvas.dispatchEvent('keydown', { key: 'm', isComposing: true });
          assert.equal(await t.canvas.getAttribute('data-move-preview'), null);
          await t.canvas.press('m');
        } else if (input === 'menu') {
          await caption.click({ button: 'right' });
          const menu = t.page.getByRole('menu', { name: 'Canvas actions', exact: true });
          assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Move']);
          await menu.getByRole('menuitem', { name: 'Move', exact: true }).click();
        } else {
          const origin = { x: num(oldAt), y: num(oldAt, 2) };
          if (input === 'label') {
            const start = await drawingCenter(caption);
            await t.move(start);
            pointerTarget = { x: start.x + target.x - origin.x, y: start.y + target.y - origin.y };
          } else await t.move(origin);
          await t.page.mouse.down();
        }
        await t.move(pointerTarget);
        const shown = await pin.getAttribute('transform');
        assert.ok(shown.startsWith(`translate(${target.x} ${target.y})`), shown);
        const previewWires = await visibleWires(t.canvas);
        assert.ok(wireEndsAt(previewWires, target), 'The visible lead follows VIN before release.');
        assert.equal(await pin.getAttribute('data-selected'), 'true');
        assert.equal(await sheet.getAttribute('data-selected'), null);
        assert.deepEqual(await thumbnailGeometry(), originalThumbnail);
        assert.equal(await thumbnailWires.getAttribute('d'), originalThumbnailWires);
        if (input === 'menu' || input === 'keyboard') await t.click(target);
        else await t.page.mouse.up();
        assert.deepEqual(await visibleWires(t.canvas), previewWires);
        assert.deepEqual(await thumbnailGeometry(), originalThumbnail);

        const moved = await t.currentNativeFiles();
        const parent = root(moved);
        const actual = block(parent);
        assert.deepEqual(child(actual, 'at'), frame);
        assert.deepEqual(child(actual, 'size'), size);
        assert.deepEqual(children(actual, 'pin').filter((node) => val(node) !== 'VIN'),
          children(before, 'pin').filter((node) => val(node) !== 'VIN'));
        const afterPin = vin(actual);
        const at = child(afterPin, 'at');
        assert.deepEqual([num(at), num(at, 2), num(at, 3)], [target.x, target.y, angle]);
        assert.equal(val(child(afterPin, 'uuid')), pinId);
        assert.ok(children(parent, 'wire').some((wire) => {
          const [a, b] = children(child(wire, 'pts'), 'xy');
          const atPin = (p) => num(p) === target.x && num(p, 2) === target.y;
          if (!atPin(a) && !atPin(b)) return false;
          const outside = atPin(a) ? b : a;
          if (angle === 0 || angle === 180)
            return num(outside, 2) === target.y && (angle === 0 ? num(outside) > right : num(outside) < x);
          return num(outside) === target.x && (angle === 90 ? num(outside, 2) < y : num(outside, 2) > bottom);
        }), 'The lead follows the pin out of its new edge.');
        assert.deepEqual(moved.files.filter(({ name }) => name !== parentFile),
          originalFiles.files.filter(({ name }) => name !== parentFile));
        await t.button('Undo').click();
        assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      }

      await caption.click();
      const properties = t.inspector();
      const name = properties.getByLabel('Pin name', { exact: true });
      const type = properties.getByRole('combobox', { name: 'Pin type', exact: true });
      const apply = properties.getByRole('button', { name: 'Apply', exact: true });
      assert.equal(await name.inputValue(), 'VIN');
      assert.equal(await type.textContent(), 'Input');
      assert.equal(await properties.getByLabel('Reference', { exact: true }).count(), 0);
      assert.equal(await apply.isDisabled(), true);
      await t.canvas.press('e');
      assert.equal(await name.evaluate((node) => node === document.activeElement), true);
      await name.fill('PGND');
      await apply.click();
      await properties.getByRole('alert').getByText('Enter distinct names for the sheet pins.').waitFor();
      assert.equal(await t.button('Undo').isDisabled(), true);

      await name.fill('VIN_IN');
      await type.click();
      await t.page.getByRole('option', { name: 'Bidirectional', exact: true }).click();
      await name.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
      assert.equal(await t.button('Undo').isDisabled(), true);
      await t.button('Toggle right sidebar').click();
      await properties.waitFor({ state: 'hidden' });
      await t.button('Toggle right sidebar').click();
      assert.equal(await name.inputValue(), 'VIN_IN');
      assert.equal(await type.textContent(), 'Bidirectional');
      await apply.click();
      assert.equal(await caption.textContent(), 'VIN_IN');
      assert.equal(await selectedCaption.textContent(), 'VIN_IN');
      const editedFiles = await t.currentNativeFiles();
      const editedParent = root(editedFiles);
      const editedPins = children(block(editedParent), 'pin');
      const editedPin = editedPins.find((item) => val(child(item, 'uuid')) === pinId);
      assert.equal(val(editedPin), 'VIN_IN');
      assert.equal(val(editedPin, 2), 'bidirectional');
      assert.deepEqual(child(editedPin, 'at'), oldAt);
      assert.deepEqual(editedPins.filter((item) => item !== editedPin),
        children(before, 'pin').filter((item) => val(item) !== 'VIN'));
      assert.deepEqual(children(editedParent, 'wire'), children(originalParent, 'wire'));
      const childFile = editedFiles.files.find(({ name }) => name === 'input-filter.kicad_sch');
      const editedPort = children(parseSExpr(childFile.source), 'hierarchical_label')
        .find((item) => val(item) === 'VIN_IN');
      assert.equal(val(child(editedPort, 'shape')), 'bidirectional');
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);

      await t.click({ x: (x + right) / 2, y: (y + bottom) / 2 });
      const generalTab = properties.getByRole('tab', { name: 'General', exact: true });
      assert.deepEqual(await properties.getByRole('tab').allTextContents(), ['General']);
      const general = properties.getByRole('tabpanel', { name: 'General', exact: true });
      const vinName = general.getByRole('textbox', { name: 'VIN pin name', exact: true });
      const groundName = general.getByRole('textbox', { name: 'PGND pin name', exact: true });
      const vinType = general.getByRole('combobox', { name: 'VIN pin type', exact: true });
      assert.equal(await vinName.inputValue(), 'VIN');
      assert.equal(await vinType.textContent(), 'Input');
      await t.canvas.press('e');
      assert.equal(await general.getByLabel('Reference', { exact: true }).evaluate((node) => node === document.activeElement), true);

      await vinName.fill('PGND');
      await apply.click();
      await properties.getByRole('alert').getByText('Enter distinct names for the sheet pins.').waitFor();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      await vinName.press('Escape');
      assert.equal(await vinName.inputValue(), 'VIN');

      await vinName.fill('VIN_IN');
      await groundName.fill('RETURN');
      await vinType.click();
      await t.page.getByRole('option', { name: 'Bidirectional', exact: true }).click();
      await vinName.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);
      await t.button('Toggle right sidebar').click();
      await properties.waitFor({ state: 'hidden' });
      await t.button('Toggle right sidebar').click();
      assert.equal(await vinName.inputValue(), 'VIN_IN');
      assert.equal(await groundName.inputValue(), 'RETURN');
      assert.equal(await vinType.textContent(), 'Bidirectional');
      await apply.click();

      const batchEdit = await t.currentNativeFiles();
      const batchParent = root(batchEdit);
      const batchPins = children(block(batchParent), 'pin');
      const childPins = (bundle) => {
        const source = bundle.files.find(({ name }) => name === 'input-filter.kicad_sch').source;
        return children(parseSExpr(source), 'hierarchical_label');
      };
      for (const [oldName, newName, shape] of [
        ['VIN', 'VIN_IN', 'bidirectional'],
        ['PGND', 'RETURN', 'passive'],
      ]) {
        const previous = children(before, 'pin').find((item) => val(item) === oldName);
        const edited = batchPins.find((item) => val(item) === newName);
        assert.equal(val(edited, 2), shape);
        assert.deepEqual(child(edited, 'uuid'), child(previous, 'uuid'));
        assert.deepEqual(child(edited, 'at'), child(previous, 'at'));
        const port = childPins(batchEdit).find((item) => val(item) === newName);
        assert.equal(val(child(port, 'shape')), shape);
      }
      assert.deepEqual(children(batchParent, 'wire'), children(originalParent, 'wire'));
      assert.deepEqual(await thumbnailGeometry(), originalThumbnail);
      assert.equal(await thumbnailWires.getAttribute('d'), originalThumbnailWires);
      await caption.click();
      assert.equal(await name.inputValue(), 'VIN_IN');
      assert.equal(await type.textContent(), 'Bidirectional');
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);

      await t.click({ x: (x + right) / 2, y: (y + bottom) / 2 });
      await properties.getByRole('button', { name: 'Add pin', exact: true }).click();
      assert.equal(await name.inputValue(), 'Pin 1');
      assert.deepEqual(await thumbnailGeometry(), originalThumbnail);
      assert.equal(await thumbnailWires.getAttribute('d'), originalThumbnailWires);
      assert.equal(await thumbnail.locator('.schematic-sheet-terminal').count(), 0);
      await t.button('Undo').click();

      await t.click({ x: (x + right) / 2, y: (y + bottom) / 2 });
      const deleteVIN = properties.getByRole('button', { name: 'Delete pin VIN', exact: true });
      await vinName.fill('Draft');
      assert.equal(await deleteVIN.isDisabled(), true);
      await vinName.press('Escape');
      await deleteVIN.press('Enter');
      await vinName.waitFor({ state: 'detached' });
      assert.equal(await groundName.inputValue(), 'PGND');
      assert.equal(await generalTab.getAttribute('aria-selected'), 'true');
      const afterPinDeletion = await t.currentNativeFiles();
      assert.deepEqual(children(block(root(afterPinDeletion)), 'pin'),
        children(before, 'pin').filter((item) => val(item) !== 'VIN'));
      assert.deepEqual(childPins(afterPinDeletion),
        childPins(originalFiles).filter((item) => val(item) !== 'VIN'));
      assert.deepEqual(await thumbnailGeometry(), originalThumbnail);
      assert.notEqual(await thumbnailWires.getAttribute('d'), originalThumbnailWires);
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);

      await t.click({ x: (x + right) / 2, y: (y + bottom) / 2 });
      await properties.getByRole('button', { name: 'Delete object', exact: true }).click();
      await sheet.waitFor({ state: 'detached' });
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);

      const filters = await openSchematicPanel(t.page, 'Selection');
      const labelsFilter = filters.getByRole('checkbox', { name: 'Labels', exact: true });
      const sheetsFilter = filters.getByRole('checkbox', { name: 'Sheets', exact: true });
      await sheetsFilter.uncheck();
      await t.page.keyboard.press('Escape');
      await caption.click();
      assert.equal(await pin.getAttribute('data-selected'), 'true');
      assert.equal(await sheet.getAttribute('data-selected'), null);
      await openSchematicPanel(t.page, 'Selection');
      await sheetsFilter.check();
      await t.page.keyboard.press('Escape');

      await sheet.press('Enter');
      const portId = val(child(childPins(originalFiles).find((item) => val(item) === 'VIN'), 'uuid'));
      const childPort = t.canvas.locator(`[data-schematic-sheet-port="${portId}"]`);
      const portCaption = childPort.locator('text:not([data-selection-only] *)');
      const portMarker = childPort.locator('path:not([data-selection-only] *)');
      await portCaption.click();
      assert.equal(await childPort.getAttribute('data-selected'), 'true');
      assert.equal(await childPort.locator('[data-selection-only] path').count(), 1);
      await t.canvas.press('Escape');
      await portMarker.click();
      assert.equal(await childPort.getAttribute('data-selected'), 'true');

      await openSchematicPanel(t.page, 'Selection');
      await labelsFilter.uncheck();
      await t.page.keyboard.press('Escape');
      assert.equal(await childPort.getAttribute('data-selected'), null);
      assert.equal(await childPort.getAttribute('data-selection-id'), null);
      assert.equal(await portCaption.isVisible(), true);
      await openSchematicPanel(t.page, 'Selection');
      await labelsFilter.check();
      await t.page.keyboard.press('Escape');
      await t.canvas.press('Escape');
      const portBounds = await childPort.boundingBox();
      await t.page.mouse.move(portBounds.x - 4, portBounds.y - 4);
      await t.page.mouse.down();
      await t.page.mouse.move(portBounds.x + portBounds.width + 4, portBounds.y + portBounds.height + 4, { steps: 4 });
      await t.page.mouse.up();
      assert.equal(await childPort.getAttribute('data-selected'), 'true');
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);

      const target = { x: 29.21, y: 38.1 };
      const oldPortAt = { x: 25.4, y: 31.75 };
      const resistorContact = { x: 49.53, y: 31.75 };
      const childBeforeDrag = await visibleWires(t.canvas);
      assert.ok(wireEndsAt(childBeforeDrag, oldPortAt));
      await portCaption.hover();
      const captionBounds = await portCaption.boundingBox();
      const screenDelta = await t.canvas.evaluate((canvas, { x, y }) => {
        const point = new DOMPoint(x, y, 0, 0).matrixTransform(canvas.getScreenCTM());
        return { x: point.x, y: point.y };
      }, { x: target.x - oldPortAt.x, y: target.y - oldPortAt.y });
      await t.page.mouse.down();
      await t.page.mouse.move(
        captionBounds.x + captionBounds.width / 2 + screenDelta.x,
        captionBounds.y + captionBounds.height / 2 + screenDelta.y,
        { steps: 4 },
      );
      assert.match(await childPort.getAttribute('transform'), /^translate\(29\.21 38\.1\)/);
      const previewWires = await visibleWires(t.canvas);
      assert.ok(wireEndsAt(previewWires, target), 'The child lead moves before release.');
      assert.ok(wireEndsAt(previewWires, resistorContact), 'The fixed resistor contact stays connected.');
      assert.ok(!wireEndsAt(previewWires, oldPortAt));
      await t.page.mouse.up();
      assert.deepEqual(await visibleWires(t.canvas), previewWires);
      const movedChild = await t.currentNativeFiles();
      const movedPort = childPins(movedChild).find((port) => val(child(port, 'uuid')) === portId);
      assert.deepEqual(child(movedPort, 'at'), ['at', '29.21', '38.1', '180']);
      assert.deepEqual(
        movedChild.files.filter(({ name }) => name !== 'input-filter.kicad_sch'),
        originalFiles.files.filter(({ name }) => name !== 'input-filter.kicad_sch'),
      );
      await t.button('Undo').click();
      assert.deepEqual(await t.currentNativeFiles(), originalFiles);
    }, defaultAppearance, fixtureSource);
  }

  await run(
    'selection filters All restores mixed and empty categories without edits',
    async (t) => {
      const before = await partsSearchState(t);
      const nativeBefore = await t.currentNativeFiles();
      await t.click(first);
      const panel = await openSchematicPanel(t.page, 'Selection');
      const all = panel.getByRole('checkbox', { name: 'All', exact: true });
      // Labels supply the checkbox names; assert the master separately from each category.
      const names = ['Symbols', 'Wires', 'Labels', 'Text', 'Sheets'];
      assert.equal(await panel.getByRole('checkbox').count(), 6);
      assert.equal(await all.isChecked(), true);
      await panel.getByRole('checkbox', { name: 'Symbols', exact: true }).uncheck();
      assert.equal(await all.evaluate((node) => node.indeterminate), true);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        false,
      );
      await all.check();
      for (const name of names)
        assert.equal(await panel.getByRole('checkbox', { name, exact: true }).isChecked(), true);
      assert.equal(await all.evaluate((node) => node.indeterminate), false);
      await all.uncheck();
      for (const name of names)
        assert.equal(await panel.getByRole('checkbox', { name, exact: true }).isChecked(), false);
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      await t.click(first);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        false,
      );
      await openSchematicPanel(t.page, 'Selection');
      await all.focus();
      await all.press('Space');
      assert.equal(await all.isChecked(), true, 'Keyboard restores all categories from empty.');
      await t.page.keyboard.press('Escape');
      await t.click(first);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      assert.deepEqual(
        await t.currentNativeFiles(),
        nativeBefore,
        'Filters preserve every native file byte.',
      );
      assert.deepEqual(
        await partsSearchState(t),
        before,
        'Filters create no Core revision or undo.',
      );
      await t.expectClean();
    },
  );

  await run(
    'selection filters isolate one category and retain it across editor visits',
    async (t) => {
      const before = await partsSearchState(t);
      const panel = await openSchematicPanel(t.page, 'Selection');
      const names = ['Symbols', 'Wires', 'Labels', 'Text', 'Sheets'];
      for (const only of names) {
        await panel.getByRole('checkbox', { name: only, exact: true }).click({ button: 'right' });
        for (const name of names)
          assert.equal(
            await panel.getByRole('checkbox', { name, exact: true }).isChecked(),
            name === only,
          );
        assert.equal(
          await panel
            .getByRole('checkbox', { name: 'All', exact: true })
            .evaluate((node) => node.indeterminate),
          true,
        );
        assert.equal(
          await panel.isVisible(),
          true,
          'Isolating a category keeps the filter panel open.',
        );
      }
      await panel.getByText('Wires', { exact: true }).click({ button: 'right' });
      await t.page.keyboard.press('Escape');
      await t.click(first);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        false,
      );
      const wire = doc.wires[1];
      await t.click({ x: 35.56, y: 45.72 });
      assert.equal(
        await t.canvas.locator(`[data-schematic-wire-highlight="${wire.id}"]`).count(),
        1,
        'The isolated wire category remains selectable.',
      );
      await t.button('Layout').click();
      await t.page.getByTestId('layout-canvas').waitFor({ state: 'visible' });
      await t.button('Source').click();
      await t.button('Schematic').click();
      await t.canvas.waitFor({ state: 'visible' });
      await openSchematicPanel(t.page, 'Selection');
      for (const name of names)
        assert.equal(
          await panel.getByRole('checkbox', { name, exact: true }).isChecked(),
          name === 'Wires',
        );
      await panel.getByRole('checkbox', { name: 'All', exact: true }).check();
      await t.page.keyboard.press('Escape');
      assert.deepEqual(await partsSearchState(t), before);
      await t.expectClean();
    },
  );

  await run(
    'parts search matches reference display Value and actual Footprint in original order',
    async (t) => {
      const before = await partsSearchState(t);
      const { panel, input } = await openPartsSearch(t);
      await expectPartsSearchRows(panel, [first.ref, second.ref]);
      assert.equal(
        await panel.getByRole('button', { name: 'Clear parts search', exact: true }).count(),
        0,
      );
      for (const [query, references] of [
        [`  ${first.ref.toLowerCase()}  `, [first.ref]],
        [first.value.toUpperCase(), [first.ref, second.ref]],
        ['fIXture:r', [first.ref]],
        ['   ', [first.ref, second.ref]],
      ]) {
        await input.fill(query);
        await expectPartsSearchRows(panel, references);
      }
      await input.fill('No footprint');
      await panel.getByText('No matching components', { exact: true }).waitFor();
      await expectPartsSearchRows(panel, []);
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      await expectPartsSearchUnchanged(t, before);
    },
  );

  await run(
    'List columns survive reopening while sorting and filters stay local to the dialog',
    async (t) => {
      const before = await partsSearchState(t);
      const { panel, input } = await openPartsSearch(t);
      const button = (name) => panel.getByRole('button', { name, exact: true });
      const chooser = t.page.getByRole('dialog', { name: 'List columns', exact: true });
      await button('Columns').click();
      await chooser.waitFor();
      assert.equal(await chooser.getByRole('checkbox').count(), 10);
      for (const name of ['Price', 'Source'])
        await chooser.getByRole('checkbox', { name, exact: true }).check();
      await chooser.getByRole('button', { name: 'Done' }).click();
      await button('Sort by Price').waitFor();
      const sort = button('Sort by Ref.');
      await sort.press('Enter');
      await expectPartsSearchRows(panel, [first.ref, second.ref]);
      await sort.press('Enter');
      await expectPartsSearchRows(panel, [second.ref, first.ref]);
      await button('Filters').click();
      await panel.getByLabel('Filter Footprint', { exact: true }).fill('fixture');
      await input.fill('r');
      await expectPartsSearchRows(panel, [first.ref]);
      await panel.getByLabel('Filter Ref.', { exact: true }).fill('=' + second.ref);
      await expectPartsSearchRows(panel, []);
      await button('Clear column filters').click();
      assert.equal(await input.inputValue(), 'r');
      await expectPartsSearchRows(panel, [second.ref, first.ref]);
      await button('Close dialog').click();
      await openPartsSearch(t);
      await button('Sort by Source').waitFor();
      await expectPartsSearchRows(panel, [first.ref, second.ref]);
      await button('Columns').click();
      await chooser.getByRole('button', { name: 'Reset' }).click();
      await chooser.getByRole('button', { name: 'Done' }).click();
      assert.equal(await button('Sort by Price').count(), 0);
      await button('Close dialog').click();
      await expectPartsSearchUnchanged(t, before);
    },
  );

  await run(
    'parts search matches a resolved simulation Value instead of its native placeholder',
    async (t) => {
      await t.click(first);
      const value = t.inspector().getByLabel('Component value', { exact: true });
      await value.waitFor();
      await value.fill('${SIM.PARAMS}');
      await value.press('Enter');
      const before = await partsSearchState(t);
      assert.equal(
        before.undoDepth,
        1,
        'Only the explicit Value edit creates an undo transaction.',
      );
      assert.equal(
        await t.page.evaluate(
          (id) =>
            window.schematicHotkeysCore
              .getSnapshot()
              .project.schematic.parts.find((part) => part.id === id).value,
          first.id,
        ),
        '${SIM.PARAMS}',
      );
      const { panel, input } = await openPartsSearch(t);
      await input.fill('25');
      await expectPartsSearchRows(panel, [first.ref]);
      await panel.getByRole('cell', { name: '25', exact: true }).waitFor();
      await input.fill('${SIM.PARAMS}');
      await panel.getByText('No matching components', { exact: true }).waitFor();
      await expectPartsSearchRows(panel, []);
      assert.deepEqual(
        await partsSearchState(t),
        before,
        'Filtering adds no edit after the Value change.',
      );
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      await t.undo();
      await t.expectClean();
    },
  );

  await run(
    'parts search no results remain inert and Clear search restores rows and input focus',
    async (t) => {
      const before = await partsSearchState(t);
      const view = await inspectionView(t.canvas);
      const { panel, input } = await openPartsSearch(t);
      await input.fill('missing-search-component');
      await panel.getByText('No matching components', { exact: true }).waitFor();
      assert.equal(await panel.locator('.parts-match-count').textContent(), '0 of 2');
      await expectPartsSearchRows(panel, []);
      await t.page.keyboard.press('Enter');
      assert.equal(await panel.isVisible(), true);
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      expectInspectionViewUnchanged(
        await inspectionView(t.canvas),
        view,
        'An empty result cannot locate a component.',
      );
      await panel.getByRole('button', { name: 'Clear parts search', exact: true }).click();
      assert.equal(await input.inputValue(), '');
      assert.equal(await panel.locator('.parts-match-count').textContent(), '');
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      assert.equal(
        await panel.getByRole('button', { name: 'Clear parts search', exact: true }).count(),
        0,
      );
      await expectPartsSearchRows(panel, [first.ref, second.ref]);
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      assert.equal(
        await t.button('List').evaluate((node) => document.activeElement === node),
        true,
      );
      await expectPartsSearchUnchanged(t, before);
    },
  );

  await run(
    'parts search unique Enter locates an offscreen component and restores Interaction focus',
    async (t) => {
      await panInspectionTargetAway(t);
      await t.button('Wire').click();
      const before = await partsSearchState(t);
      const { panel, input } = await openPartsSearch(t);
      await input.fill(first.ref);
      await expectPartsSearchRows(panel, [first.ref]);
      await t.page.keyboard.press('Enter');
      await panel.waitFor({ state: 'detached' });
      await settleInspection(t.page);
      const located = await t.canvas.evaluate((svg, target) => {
        const point = new DOMPoint(target.x, target.y).matrixTransform(svg.getScreenCTM());
        const bounds = svg.getBoundingClientRect();
        return {
          dx: point.x - (bounds.left + bounds.width / 2),
          dy: point.y - (bounds.top + bounds.height / 2),
          focused: document.activeElement === svg,
          interaction: svg.parentElement.classList.contains('tool-select'),
        };
      }, first);
      assert.ok(
        Math.abs(located.dx) <= 2 && Math.abs(located.dy) <= 2,
        'Enter centers the unique result.',
      );
      assert.equal(located.focused, true);
      assert.equal(located.interaction, true);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      await expectPartsSearchUnchanged(t, before);
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
    },
  );

  await run(
    'parts search multiple results Enter retains search selection tool and camera',
    async (t) => {
      await t.click(second);
      await t.button('Wire').click();
      const before = await partsSearchState(t);
      const view = await inspectionView(t.canvas);
      const { panel, input } = await openPartsSearch(t);
      for (const query of ['', 'r', first.value.toUpperCase()]) {
        await input.fill(query);
        await expectPartsSearchRows(panel, [first.ref, second.ref]);
        await t.page.keyboard.press('Enter');
        assert.equal(await panel.isVisible(), true);
        assert.equal(await input.inputValue(), query);
        assert.equal(await input.evaluate((node) => document.activeElement === node), true);
        assert.equal(
          await t.canvas.evaluate((svg) => svg.parentElement.classList.contains('tool-wire')),
          true,
        );
        assert.equal(
          await t.selectedPart(second).evaluate((node) => node.classList.contains('is-selected')),
          true,
        );
        expectInspectionViewUnchanged(
          await inspectionView(t.canvas),
          view,
          'Ambiguous Enter cannot locate the first result.',
        );
      }
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      assert.equal(
        await t.button('List').evaluate((node) => document.activeElement === node),
        true,
      );
      assert.equal(
        await t.canvas.evaluate((svg) => svg.parentElement.classList.contains('tool-wire')),
        true,
      );
      assert.equal(
        await t.selectedPart(second).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      await expectPartsSearchUnchanged(t, before);
    },
  );

  await run(
    'parts search Tab reaches view controls and a row opens three locations',
    async (t) => {
      const before = await partsSearchState(t);
      const { panel, input } = await openPartsSearch(t);
      await input.fill('Fixture:R');
      const clear = panel.getByRole('button', { name: 'Clear parts search', exact: true });
      const edit = panel.getByRole('button', { name: `Edit ${first.ref}`, exact: true });
      const actions = ['Columns', 'Filters'].map((name) =>
        panel.getByRole('button', { name, exact: true }),
      );
      const sort = panel.getByRole('button', { name: 'Sort by Ref.', exact: true });
      for (const target of [clear, ...actions, sort]) {
        await t.page.keyboard.press('Tab');
        assert.equal(await target.evaluate((node) => document.activeElement === node), true);
      }
      const locations = panel.getByRole('group', { name: 'Locate ' + first.ref, exact: true });
      assert.equal(await locations.count(), 0);
      await panel.getByRole('button', { name: 'Locate ' + first.ref, exact: true }).press('Enter');
      assert.deepEqual(
        await locations.getByRole('button').evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
        ['Schematic', 'Layout', 'Assembly'].map((mode) => `Locate ${first.ref} in ${mode}`),
      );
      await t.page.keyboard.press('Escape');
      await locations.waitFor({ state: 'detached' });
      await edit.press('Enter');
      await panel.waitFor({ state: 'detached' });
      const reference = t.inspector().getByLabel('Component reference', { exact: true });
      await reference.waitFor();
      assert.equal(await reference.inputValue(), first.ref);
      assert.equal(await reference.evaluate((node) => document.activeElement === node), true);
      await expectPartsSearchUnchanged(t, before);
    },
  );

  for (const composing of [{ isComposing: true }, { keyCode: 229 }])
    await run(
      `parts search IME ${composing.isComposing ? 'composition' : 'legacy 229'} Enter and Escape retain search`,
      async (t) => {
        await t.click(first);
        await t.button('Wire').click();
        const before = await partsSearchState(t);
        const view = await inspectionView(t.canvas);
        const { panel, input } = await openPartsSearch(t);
        await input.fill(first.ref);
        await expectPartsSearchRows(panel, [first.ref]);
        for (const key of ['Enter', 'Escape']) {
          assert.equal(
            await input.evaluate(keyDownPrevented, { key, ...composing }),
            true,
            'IME keys prevent native dismissal and unique-result navigation.',
          );
          assert.equal(await panel.isVisible(), true);
          assert.equal(await input.inputValue(), first.ref);
          assert.equal(await input.evaluate((node) => document.activeElement === node), true);
          expectInspectionViewUnchanged(
            await inspectionView(t.canvas),
            view,
            'IME keys cannot change the camera.',
          );
        }
        await t.page.keyboard.press('Escape');
        await panel.waitFor({ state: 'detached' });
        assert.equal(
          await t.button('List').evaluate((node) => document.activeElement === node),
          true,
        );
        assert.equal(
          await t.canvas.evaluate((svg) => svg.parentElement.classList.contains('tool-wire')),
          true,
        );
        assert.equal(
          await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
          true,
        );
        await expectPartsSearchUnchanged(t, before);
      },
    );

  await run(
    'parts search fresh reopen resets the query',
    async (t) => {
      let { panel, input } = await openPartsSearch(t);
      await input.fill(first.ref);
      await expectPartsSearchRows(panel, [first.ref]);
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      ({ panel, input } = await openPartsSearch(t));
      assert.equal(await input.inputValue(), '');
      await expectPartsSearchRows(panel, [first.ref, second.ref]);
      await t.page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      await t.expectClean();
    },
  );

  await run(
    'saved hidden geometry preferences leave components and connections visible and editable',
    async (t) => {
      for (const part of doc.parts) await t.selectedPart(part).waitFor();
      for (const wire of doc.wires)
        await t.canvas.locator(`[data-selection-id="${wire.id}"]`).waitFor({ state: 'attached' });
      for (const label of doc.labels) await t.canvas.getByTestId(`label-${label.text}`).waitFor();
      for (const marker of doc.noConnects)
        await t.canvas.getByTestId(`no-connect-${marker.id}`).waitFor();
      assert.equal(await t.canvas.getByTestId(`annotation-ref-${first.ref}`).count(), 0);
      assert.equal(await t.canvas.getByTestId(`annotation-value-${first.ref}`).isVisible(), false);
      await t.expectClean();
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
      await t.move(first);
      await t.canvas.press('e');
      const input = t.inspector().getByLabel('Component reference', { exact: true });
      await input.waitFor();
      assert.equal(await input.inputValue(), first.ref);
      await t.expectClean();
    },
    {
      ...defaultAppearance,
      schematicLayers: {
        ...defaultAppearance.schematicLayers,
        symbols: false,
        wires: false,
        labels: false,
        noConnects: false,
        references: false,
        values: false,
      },
    },
  );

  for (const entry of ['E', 'double-click', 'List Edit'])
    await run(
      `inspection continuity collapsed sidebar ${entry} reveals and focuses Properties without editing`,
      async (t) => {
        const sidebar = t.page.getByTestId('schematic-properties-panel');
        await t.button('Toggle right sidebar').click();
        await sidebar.waitFor({ state: 'hidden' });
        if (entry === 'E') {
          await t.click(first);
          await t.canvas.press('Shift+F10');
          const menu = t.page.getByRole('menu', { name: 'Canvas actions', exact: true });
          await menu.getByRole('menuitem', { name: 'Move', exact: true }).waitFor();
          assert.equal(await menu.getByRole('menuitem', { name: 'Properties', exact: true }).count(), 0);
          await t.page.keyboard.press('Escape');
          await t.page.keyboard.press('e');
        } else if (entry === 'double-click') await t.doubleClick(first);
        else {
          const panel = await openSchematicPanel(t.page, 'List');
          await panel.getByRole('button', { name: `Edit ${first.ref}`, exact: true }).click();
          await panel.waitFor({ state: 'detached' });
        }
        await settleInspection(t.page);
        assert.equal(
          await sidebar.isVisible(),
          true,
          'An explicit inspection request reveals the collapsed Properties dock.',
        );
        const input = t.inspector().getByLabel('Component reference', { exact: true });
        assert.equal(await input.isVisible(), true);
        assert.equal(await input.inputValue(), first.ref);
        assert.equal(
          await input.evaluate((node) => document.activeElement === node),
          true,
          'Inspection focuses the requested object after sidebar/dialog transitions.',
        );
        await t.expectClean();
        assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
      },
    );

  await run(
    'inspection continuity ordinary selection keeps the Schematic sidebar collapsed',
    async (t) => {
      const sidebar = t.page.getByTestId('schematic-properties-panel');
      await t.button('Toggle right sidebar').click();
      await sidebar.waitFor({ state: 'hidden' });
      for (const part of [first, second]) {
        await t.click(part);
        await settleInspection(t.page);
        assert.equal(
          await sidebar.isVisible(),
          false,
          'Ordinary object selection preserves the chosen dock visibility.',
        );
        assert.equal(
          await t.selectedPart(part).evaluate((node) => node.classList.contains('is-selected')),
          true,
        );
        await t.expectClean();
      }
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
    },
  );

  await run(
    'inspection continuity drawing toolbar and empty-selection Drag hand off canvas focus',
    async (t) => {
      for (const tool of ['Wire', 'Interaction mode', 'Annotation mode', 'Drag with connections']) {
        if (tool === 'Drag with connections') {
          await runCanvasAction(t.page, tool);
        } else if (tool === 'Annotation mode') {
          await selectCanvasMode(t.page, 'Annotation');
        } else await t.button(tool).click();
        await settleInspection(t.page);
        assert.equal(
          await t.canvas.evaluate((node) => document.activeElement === node),
          true,
          `${tool} returns keyboard focus to its drawing.`,
        );
        await t.page.keyboard.press('Escape');
        await t.expectClean();
      }
    },
  );

  await run(
    'inspection continuity Interaction cancels a same-tool M or G pickup before Enter',
    async (t) => {
      for (const key of ['m', 'g']) {
        await t.click(first);
        await t.page.keyboard.press(key);
        await t.move({ x: snap(first.x + 5.08), y: snap(first.y + 2.54) });
        assert.equal(
          await t.canvas.getAttribute('data-move-preview'),
          key === 'g' ? 'drag' : 'move',
        );
        await t.button('Interaction mode').click();
        await settleInspection(t.page);
        assert.equal(await t.canvas.getAttribute('data-move-preview'), null);
        assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), true);
        assert.equal(
          await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
          true,
        );
        await t.page.keyboard.press('Enter');
        await t.expectClean();
      }
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
    },
  );

  await run(
    'inspection continuity repeated Wire activation retains its route and restores keyboard focus',
    async (t) => {
      await t.startWire({ x: 10.16, y: 10.16 });
      await t.click({ x: 20.32, y: 10.16 });
      await t.move({ x: 30.48, y: 25.4 });
      const route = await t.draft().getAttribute('d');
      await t.button('Wire').click();
      await settleInspection(t.page);
      assert.equal(
        await t.draft().getAttribute('d'),
        route,
        'A same-tool focus request preserves every uncommitted wire leg.',
      );
      assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), true);
      await t.page.keyboard.press('Escape');
      assert.equal(await t.draft().count(), 0);
      assert.equal(
        await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-wire')),
        true,
      );
      await t.page.keyboard.press('Escape');
      await t.expectClean();
    },
  );

  await run('the dedicated power and ground tool opens the power library and places GND', async (t) => {
    const ground = {
      id: 'power:GND',
      name: 'GND',
      library: 'power',
      description: 'Ground',
      keywords: 'ground',
      symbol: libraries['power:GND'],
      units: 1,
    };
    const searches = [];
    await t.page.route('http://localhost/api/libraries/symbols?*', (route) => {
      const { searchParams } = new URL(route.request().url());
      if (searchParams.has('categories'))
        return route.fulfill({ json: { categories: [{ id: 'power', name: 'power', children: [] }] } });
      if (searchParams.has('id')) {
        assert.equal(searchParams.get('id'), ground.id);
        return route.fulfill({ json: ground });
      }
      searches.push(searchParams.get('library'));
      const result = { entries: [ground], libraries: ['power'], total: 1, nextOffset: null };
      return route.request().headers().accept === 'application/x-ndjson'
        ? route.fulfill({
            contentType: 'application/x-ndjson',
            body: JSON.stringify({ type: 'result', result }) + '\n',
          })
        : route.fulfill({ json: result });
    });

    const tools = t.page.getByRole('group', { name: 'Place and connect', exact: true });
    const markers = tools.getByRole('combobox', { name: 'Place electrical marker', exact: true });
    await markers.click();
    assert.deepEqual(
      await t.page.getByRole('listbox', { name: 'Place electrical marker' }).getByRole('option').allTextContents(),
      ['Net label', 'Global label', 'No-connect marker'],
    );
    await t.page.keyboard.press('Escape');

    const power = tools.getByRole('button', { name: 'Power and ground', exact: true });
    await power.press('Enter');
    const chooser = t.page.getByRole('dialog', { name: 'Components', exact: true });
    await chooser.getByRole('combobox', { name: 'Category level 1' }).getByText('power', { exact: true }).waitFor();
    await chooser.getByRole('button', { name: 'Place', exact: true }).click();
    await chooser.waitFor({ state: 'hidden' });
    assert.deepEqual(searches, ['power']);
    const at = { x: 41, y: 58 };
    await t.move(at);
    await t.click(at);
    const placed = (await t.currentProject()).schematic.parts.find(({ libId }) => libId === ground.id);
    assert.deepEqual({ x: placed.x, y: placed.y, value: placed.value },
      { x: snap(at.x), y: snap(at.y), value: 'GND' });
    await t.undo();
  });

  await run('online symbol preparation finishes before the first left click places it', async (t) => {
    const id = 'NextPCB:123_fixture';
    const symbol = structuredClone(libraries['Device:R']);
    symbol[1] = JSON.stringify(id);
    for (const graphic of children(symbol, 'symbol'))
      graphic[1] = JSON.stringify(val(graphic).replace(/^R/, '123_fixture'));
    const field = children(symbol, 'property').find((item) => val(item) === 'Footprint');
    if (field) field[2] = JSON.stringify(id);
    else symbol.push(parseSExpr(`(property "Footprint" "${id}" (at 0 0 0) (effects (font (size 1.27 1.27))))`));
    const entry = {
      id, name: 'Online fixture', library: 'NextPCB', description: 'Resistor',
      keywords: 'resistor', footprint: id, footprintPreview: '2d-and-3d',
    };
    const preparedPackage = {
      ...entry,
      projectAssets: true,
      pads: ['1', '2'],
      models: [],
      footprint: parseSExpr(`(footprint "123_fixture" (layer "F.Cu")
        (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask"))
        (pad "2" smd rect (at 2.54 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`),
    };
    await t.page.route('http://localhost/api/libraries/symbols?*', (route) => {
      const { searchParams } = new URL(route.request().url());
      if (searchParams.has('categories'))
        return route.fulfill({ json: { categories: [{ id: '1737', name: 'Amplifiers', children: [] }] } });
      if (searchParams.has('id'))
        return route.fulfill({ json: { ...entry, symbol, units: 1 } });
      const entries = searchParams.get('library') === 'NextPCB' ? [entry] : [];
      const result = { entries, libraries: [], total: entries.length, nextOffset: null };
      return route.request().headers().accept === 'application/x-ndjson'
        ? route.fulfill({
            contentType: 'application/x-ndjson',
            body: JSON.stringify({ type: 'result', result }) + '\n',
          })
        : route.fulfill({ json: result });
    });
    await t.page.route('http://localhost/api/library-price?*', (route) => {
      const { searchParams } = new URL(route.request().url());
      assert.deepEqual(Object.fromEntries(searchParams), { id, kind: 'symbols', source: 'huaqiu' });
      return route.fulfill({
        json: { source: 'huaqiu', currency: 'USD', checkedAt: 1_760_000_000_000, offers: [] },
      });
    });
    let attempts = 0;
    const release = Promise.withResolvers();
    await t.page.route('http://localhost/api/library-package', async (route) => {
      assert.deepEqual(route.request().postDataJSON(), { id });
      if (++attempts === 1)
        return route.fulfill({ status: 422, json: { error: 'Catalog temporarily unavailable.' } });
      if (attempts === 2) {
        await release.promise;
        await route.fulfill({ json: preparedPackage }).catch(() => {});
        return;
      }
      return route.fulfill({ json: preparedPackage });
    });

    const chooser = t.page.getByRole('dialog', { name: 'Components', exact: true });
    const openOnlineChooser = async () => {
      await t.button('Add component').click();
      await chooser.getByRole('combobox', { name: 'Library source' }).click();
      await chooser.getByRole('option', { name: 'HQ Online · NextPCB', exact: true }).click();
      const row = chooser.locator('.library-results button[data-index]').first();
      await row.getByTitle('Footprint: Available').waitFor();
      await row.getByTitle('Model: Available').waitFor();
    };
    await openOnlineChooser();
    assert.equal(attempts, 0, 'Browsing does not prepare project assets.');
    const place = chooser.getByRole('button', { name: 'Place', exact: true });
    await place.click();
    await chooser.getByRole('alert').filter({ hasText: 'Catalog temporarily unavailable.' }).waitFor();
    await t.expectClean();
    const preparing = t.page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/api/library-package',
    );
    await place.click();
    await preparing;
    assert.equal(await place.getAttribute('aria-busy'), 'true');
    await t.expectClean();
    const cancelled = t.page.waitForEvent('requestfailed', {
      predicate: (request) => new URL(request.url()).pathname === '/api/library-package',
    });
    await chooser.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await cancelled;
    await chooser.waitFor({ state: 'hidden' });
    release.resolve();
    await t.expectClean();

    await openOnlineChooser();
    await place.click();
    await chooser.waitFor({ state: 'hidden' });
    const at = { x: 41, y: 58 };
    await t.move(at);
    await t.click(at);
    const placed = (await t.currentProject()).schematic.parts.find(({ libId }) => libId === id);
    assert.deepEqual({ x: placed.x, y: placed.y, footprint: partFields(placed).Footprint },
      { x: snap(at.x), y: snap(at.y), footprint: id });
    assert.equal(attempts, 3, 'The canvas click commits prepared assets without fetching again.');
    const { files } = await t.currentNativeFiles();
    assert.ok(files.some(({ name }) => name === 'footprints/NextPCB.pretty/123_fixture.kicad_mod'));
    assert.ok(files.some(({ name }) => name === 'fp-lib-table'));
    await t.undo();
  });

  await run('electrical marker placement snaps the shape without affecting Fit', async (t) => {
    const menu = t.page.getByRole('combobox', { name: 'Place electrical marker', exact: true });
    const choose = async (label) => {
      await menu.click();
      await t.page.getByRole('option', { name: label, exact: true }).click();
    };
    const preview = t.canvas.getByTestId('schematic-marker-preview');
    const origin = { x: 41, y: 58 };
    const target = { x: 47.2, y: 63.7 };
    const transform = ({ x, y }) => `translate(${snap(x)} ${snap(y)})`;
    const fitted = await inspectionView(t.canvas);
    for (const [label, global] of [
      ['Net label', false],
      ['Global label', true],
    ]) {
      if (global) {
        await choose(label);
        await t.move(origin);
      } else {
        await t.move(origin);
        await menu.press('Enter');
        await t.page.getByRole('option', { name: label, exact: true }).waitFor();
        await t.page.keyboard.press('Enter');
      }
      assert.equal(await preview.getAttribute('transform'), transform(origin));
      assert.equal(await menu.getAttribute('aria-description'), label);
      assert.equal(
        await menu.locator(global ? '.lucide-global-label' : '.lucide-net-label').count(),
        1,
      );
      assert.equal(await preview.locator('text').textContent(), 'NET');
      assert.equal(await preview.locator('path, polygon').count(), 0);
      assert.equal(await preview.locator('circle').count(), 1);
      assert.equal(await preview.locator('.global-net-label').count(), global ? 1 : 0);
      if (global) assert.equal(await preview.locator('rect').getAttribute('stroke'), 'none');
      assert.equal(await preview.getAttribute('pointer-events'), 'none');
      assert.equal(await preview.getAttribute('data-export-exclude'), 'true');
      // Move NET outside the sheet's lettering, then fit while still placing it.
      const { x, y, width, height } = await t.canvas.boundingBox();
      await t.page.mouse.move(x + width / 2, y + height / 2);
      await t.page.mouse.wheel(0, 100);
      await t.page.waitForFunction(
        (initial) =>
          document.querySelector('[data-testid="schematic-canvas"]').viewBox.baseVal.width >
          initial * 1.05,
        fitted[2],
      );
      await t.page.mouse.move(x + 6, y + 6);
      await t.canvas.press('Space');
      await t.page.waitForFunction((expected) => {
        const view = document.querySelector('[data-testid="schematic-canvas"]').viewBox.baseVal;
        return [view.x, view.y, view.width, view.height].every(
          (n, i) => Math.abs(n - expected[i]) < 0.5,
        );
      }, fitted);
      await preview.waitFor();
      await t.move(target);
      assert.equal(await preview.getAttribute('transform'), transform(target));
      await t.expectClean();
      await t.click(target);
      const placed = t.canvas.getByTestId('label-NET');
      assert.equal(await placed.getAttribute('transform'), transform(target) + ' rotate(0)');
      assert.equal(await placed.locator('path, polygon, rect:not([stroke="none"])').count(), 0);
      assert.equal(await placed.locator('circle:not([data-selection-only] *)').count(), 1);
      assert.equal(
        await placed.locator('.global-net-label:not([data-selection-only] *)').count(),
        global ? 1 : 0,
      );
      await preview.waitFor({ state: 'detached' });
      await t.undo();
    }

    await choose('No-connect marker');
    await t.move(origin);
    await menu.locator('.lucide-no-connect').waitFor();
    assert.equal(await menu.getAttribute('aria-description'), 'No-connect marker');
    await menu.click();
    await t.page.getByRole('option', { name: 'No-connect marker', selected: true }).waitFor();
    await t.page.keyboard.press('Escape');
    assert.equal(await preview.count(), 0, 'Blank space is ineligible for a no-connect marker.');
    await t.move(leftPin);
    assert.equal(await preview.getAttribute('transform'), transform(leftPin));
    assert.equal(await preview.locator('path').count(), 1);
    assert.equal(await preview.locator('text').count(), 0);
    await t.expectClean();
    await t.canvas.press('Escape');
    await preview.waitFor({ state: 'detached' });
    await t.expectClean();
  });

  for (const action of ['Escape', 'Ctrl+S'])
    await run(
      `inspection continuity marker menu restores keyboard ${action} without placing a label`,
      async (t) => {
        await t.page
          .getByRole('combobox', { name: 'Place electrical marker', exact: true })
          .click();
        await t.page.getByRole('option', { name: 'Net label', exact: true }).click();
        await t.move({ x: 45.72, y: 66.04 });
        assert.equal(
          await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-label')),
          true,
        );
        // Keyboard targets the real focus left by the menu. canvas.press() or
        // canvas.focus() here would hide the missing menu-to-editor handoff.
        await t.page.keyboard.press(action === 'Escape' ? 'Escape' : 'ControlOrMeta+s');
        if (action === 'Escape') {
          await settleInspection(t.page);
          assert.equal(
            await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-select')),
            true,
            'Escape cancels the marker tool immediately after menu activation.',
          );
          await t.expectClean();
          assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
        } else {
          await t.page.waitForFunction(() => window.hotkeySaveRequests.length > 0);
          const requests = await t.page.evaluate(() => window.hotkeySaveRequests);
          assert.equal(
            requests.length,
            1,
            'Save reaches the native boundary once after marker menu activation.',
          );
          assert.equal(requests[0].saveAs, false);
          const expectedNative = inspectionNativeFileSet(
            projectNativeFiles(t.nativeBaseline, requests[0].name),
          );
          const savedNative = inspectionNativeFileSet(
            projectNativeFiles(parseProject(requests[0].source), requests[0].name),
          );
          assert.deepEqual(
            savedNative,
            expectedNative,
            'Hover and Save retain every native filename, encoding and source byte without placing a marker.',
          );
          await t.page.waitForFunction(
            () => !document.querySelector('.project-navigation .dirty-dot'),
          );
          assert.equal(
            await t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().undoDepth),
            0,
          );
          const currentNative = inspectionNativeFileSet(await t.currentNativeFiles());
          assert.deepEqual(
            currentNative,
            expectedNative,
            'The saved destination retains the original native file set byte-for-byte.',
          );
          assert.deepEqual(
            currentNative,
            savedNative,
            'Source reads the exact native file set sent through Save.',
          );
          assert.equal(
            await t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().undoDepth),
            0,
          );
          assert.equal(await t.page.locator('.project-navigation .dirty-dot').count(), 0);
        }
      },
    );

  await run(
    'inspection continuity List Locate recenters an offscreen target and repeats for the same selection',
    async (t) => {
      await t.click(first);
      for (let attempt = 0; attempt < 2; attempt++) {
        await panInspectionTargetAway(t);
        assert.equal(
          await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
          true,
          'Navigation retains the same target selection.',
        );
        await t.button('Wire').click();
        await locateInspectionTarget(t);
      }
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
    },
  );

  for (const key of ['m', 'g'])
    await run(
      `inspection continuity List Locate from pending ${key === 'g' ? 'Drag' : 'Move'} ignores uncommitted preview bounds`,
      async (t) => {
        await t.click(first);
        await t.page.keyboard.press(key);
        const distant = await t.canvas.evaluate((svg) => {
          const view = svg.viewBox.baseVal;
          return { x: view.x + view.width * 0.88, y: view.y + view.height * 0.85 };
        });
        await t.move({ x: snap(distant.x), y: snap(distant.y) });
        assert.equal(
          await t.canvas.getAttribute('data-move-preview'),
          key === 'g' ? 'drag' : 'move',
        );
        await locateInspectionTarget(t, true);
        assert.equal(
          await t.canvas.getAttribute('data-move-preview'),
          null,
          'Locate cancels the uncommitted pickup.',
        );
        const view = await inspectionView(t.canvas);
        assert.ok(
          view[2] <= 80 + 1e-9,
          'The small committed symbol stays readable regardless of the distant pickup preview.',
        );
        assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
      },
    );

  for (const view of ['Layout', 'Assembly'])
    await run(
      `inspection continuity List Locate from ${view} returns to the visible schematic target`,
      async (t) => {
        await panInspectionTargetAway(t);
        await t.button('Wire').click();
        await t.button(view).click();
        if (view === 'Layout')
          await t.page.getByTestId('layout-canvas').waitFor({ state: 'visible' });
        else await t.page.locator('.pcb-model-canvas').waitFor({ state: 'visible' });
        await locateInspectionTarget(t);
        assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
      },
    );

  async function interruptListLocate(panel, stage, sourceButton = null) {
    await panel.getByRole('button', { name: `Locate ${first.ref}`, exact: true }).click();
    await panel
      .getByRole('button', { name: `Locate ${first.ref} in Schematic`, exact: true })
      .evaluate(
        async (button, { sourceButton, stage }) => {
          if (stage === 'opening') {
            button.click();
            await Promise.resolve();
            sourceButton.click();
            return;
          }
          // List closes once navigation is queued. Intervene before the
          // canvas processes it on the next frame, without a timer race.
          const dialog = button.closest('dialog');
          const observer = new MutationObserver(() => {
            if (dialog.isConnected) return;
            observer.disconnect();
            if (sourceButton) sourceButton.click();
            else {
              const core = window.schematicHotkeysCore;
              const file = core.getNativeFiles().files.find((file) => file.name.endsWith('.kicad_sch'));
              core.execute('source.updateFile', { name: file.name, source: '(' });
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
          button.click();
        },
        { sourceButton, stage },
      );
  }

  await run(
    'inspection continuity pending Source rejects Locate without a deferred camera or focus replay',
    async (t) => {
      await panInspectionTargetAway(t);
      const before = await inspectionView(t.canvas);
      const panel = await openSchematicPanel(t.page, 'List');
      await interruptListLocate(panel, 'queued');
      await panel.waitFor({ state: 'detached' });
      await settleInspection(t.page);
      assert.ok(
        await t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().sourceDraft !== null),
      );
      expectInspectionViewUnchanged(
        await inspectionView(t.canvas),
        before,
        'Pending Source rejects the queued navigation before it changes the view.',
      );
      assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), false);
      await t.page.evaluate(() => window.schematicHotkeysCore.discardSource());
      await settleInspection(t.page);
      expectInspectionViewUnchanged(
        await inspectionView(t.canvas),
        before,
        'Discarding Source cannot replay an already rejected Locate.',
      );
      assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), false);
      await t.expectClean();
    },
  );

  for (const stage of ['opening', 'queued'])
    await run(
      `inspection continuity hiding Schematic rejects a Locate during ${stage} navigation`,
      async (t) => {
        await panInspectionTargetAway(t);
        const before = await inspectionView(t.canvas);
        const sourceButton = await t.button('Source').elementHandle();
        const panel = await openSchematicPanel(t.page, 'List');
        await interruptListLocate(panel, stage, sourceButton);
        await t.page
          .getByRole('region', { name: 'Project source', exact: true })
          .waitFor({ state: 'visible' });
        await settleInspection(t.page);
        await t.button('Schematic').click();
        await t.canvas.waitFor({ state: 'visible' });
        await settleInspection(t.page);
        expectInspectionViewUnchanged(
          await inspectionView(t.canvas),
          before,
          'A rejected request stays consumed after the editor becomes visible again.',
        );
        assert.equal(await t.canvas.evaluate((node) => document.activeElement === node), false);
        await t.expectClean();
        await locateInspectionTarget(t);
      },
    );

  await run('E targets the hovered component and focuses its stable properties', async (t) => {
    await t.move(first);
    await t.canvas.press('e');
    const input = t.inspector().getByLabel('Component reference', { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), first.ref);
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    await t.expectClean();
    const value = t.inspector().getByLabel('Component value', { exact: true });
    await value.fill('22k');
    await value.press('Enter');
    const next = await t.currentProject();
    assert.equal(next.schematic.parts.find((part) => part.id === first.id).value, '22k');
    assert.deepEqual(
      next.schematic.parts.find((part) => part.id === second.id),
      t.nativeBaseline.schematic.parts.find((part) => part.id === second.id),
    );
    await t.undo();
  });

  await run(
    'E gives an existing selection priority over a different hovered component',
    async (t) => {
      await t.click(first);
      await t.move(second);
      await t.canvas.press('e');
      const input = t.inspector().getByLabel('Component reference', { exact: true });
      assert.equal(await input.inputValue(), first.ref);
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      await t.expectClean();
    },
  );

  for (const field of [
    { name: 'Reference', testId: `annotation-ref-${first.ref}`, value: first.ref, next: 'R9' },
    { name: 'Value', testId: `annotation-value-${first.ref}`, value: first.value, next: '33k' },
    {
      name: 'Sim.Params',
      testId: `annotation-field-${first.ref}-Sim.Params`,
      value: 'temp=25',
      next: 'temp=35',
    },
  ])
    await run(`E opens and edits the independent hovered ${field.name} inspector`, async (t) => {
      await t.move(await t.glyph(field.testId));
      await t.canvas.press('e');
      const input = t.inspector().getByLabel(`${field.name} text`, { exact: true });
      await input.waitFor();
      assert.equal(await input.inputValue(), field.value);
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      assert.equal(
        await t.inspector().getByLabel('Component X position', { exact: true }).count(),
        0,
      );
      await t.expectClean();
      await input.fill(field.next);
      await input.press('Enter');
      const next = await t.currentProject();
      const part = next.schematic.parts.find((part) => part.id === first.id);
      assert.equal(
        field.name === 'Reference'
          ? part.ref
          : field.name === 'Value'
            ? part.value
            : partFields(part)['Sim.Params'],
        field.next,
      );
      assert.equal(part.x, first.x);
      assert.equal(part.y, first.y);
      assert.deepEqual(
        next.schematic.parts.find((part) => part.id === second.id),
        t.nativeBaseline.schematic.parts.find((part) => part.id === second.id),
      );
      await t.undo();
    });

  await run('E opens the hovered label name without targeting a component', async (t) => {
    await t.move(await t.glyph('label-TEST'));
    await t.canvas.press('e');
    const input = t.inspector().getByLabel('Net name', { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), 'TEST');
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    await t.expectClean();
    await input.fill('RENAMED');
    await input.press('Tab');
    assert.equal(
      (await t.currentProject()).schematic.labels.find((label) => label.id === doc.labels[1].id)
        .text,
      'RENAMED',
    );
    await t.undo();
  });

  await run('Properties regression Net name Escape cancels and Enter commits once', async (t) => {
    await t.move(await t.glyph('label-TEST'));
    await t.canvas.press('e');
    const input = t.inspector().getByLabel('Net name', { exact: true });
    await input.waitFor();
    await input.fill('CANCELLED_NET');
    await input.press('Escape');
    assert.equal(await input.inputValue(), 'TEST', 'Escape discards the local net-name draft.');
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    assert.equal(
      await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-select')),
      true,
    );
    await input.press('Tab');
    await t.expectClean();
    await input.fill('RENAMED_NET');
    await input.press('Enter');
    assert.equal(await input.evaluate((node) => document.activeElement === node), false);
    assert.equal(
      await t.button('Undo').isEnabled(),
      true,
      'Enter commits before another control receives focus.',
    );
    assert.equal(
      (await t.currentProject()).schematic.labels.find((label) => label.id === doc.labels[1].id)
        .text,
      'RENAMED_NET',
    );
    await t.undo();
  });

  await run('Properties regression Net name observes undo before the next blur', async (t) => {
    await t.move(await t.glyph('label-TEST'));
    await t.canvas.press('e');
    const input = t.inspector().getByLabel('Net name', { exact: true });
    await input.fill('RENAMED_NET');
    await input.press('Tab');
    assert.equal(await t.button('Undo').isEnabled(), true);
    await t.button('Undo').click();
    await t.move(await t.glyph('label-TEST'));
    await t.canvas.press('e');
    await input.waitFor({ state: 'visible' });
    assert.equal(
      await input.inputValue(),
      'TEST',
      'A newer document revision refreshes the net-name field rather than retaining stale DOM text.',
    );
    await input.focus();
    await input.press('Tab');
    await t.expectClean();
    assert.equal(
      (await t.currentProject()).schematic.labels.find((label) => label.id === doc.labels[1].id)
        .text,
      'TEST',
      'An unchanged blur cannot write the pre-undo label back into the project.',
    );
  });

  for (const surface of [
    { name: 'component Value', target: 'component', input: 'Component value', draft: '22k' },
    { name: 'component X', target: 'component', input: 'Component X position', draft: '31.75' },
    { name: 'component Y', target: 'component', input: 'Component Y position', draft: '31.75' },
    { name: 'component rotation', target: 'component', input: 'Component rotation', draft: '90' },
    { name: 'Reference text', target: 'field', input: 'Reference text', draft: 'RX1' },
    { name: 'text X', target: 'field', input: 'Text X position', draft: '43.18' },
    { name: 'text Y', target: 'field', input: 'Text Y position', draft: '43.18' },
    { name: 'Net name', target: 'label', input: 'Net name', draft: 'RENAMED_NET' },
  ])
    for (const composing of [{ isComposing: true }, { keyCode: 229 }])
      await run(
        'Properties regression IME ' +
          surface.name +
          (composing.isComposing ? ' composition' : ' legacy 229'),
        async (t) => {
          if (surface.target === 'component') await t.click(first);
          else {
            await t.move(
              await t.glyph(
                surface.target === 'field' ? `annotation-ref-${first.ref}` : 'label-TEST',
              ),
            );
            await t.canvas.press('e');
          }
          const input = t.inspector().getByLabel(surface.input, { exact: true });
          await input.waitFor();
          const originalValue = await input.inputValue();
          await input.fill(surface.draft);
          for (const key of ['Enter', 'Escape']) {
            await input.dispatchEvent('keydown', {
              key,
              bubbles: true,
              cancelable: true,
              ...composing,
            });
            assert.equal(
              await input.evaluate((node) => document.activeElement === node),
              true,
              'The input method retains focus.',
            );
            assert.equal(
              await input.inputValue(),
              surface.draft,
              'Candidate confirmation/cancellation leaves the local property draft intact.',
            );
            await t.expectClean();
          }
          await input.press('Escape');
          assert.equal(
            await input.inputValue(),
            originalValue,
            'Ordinary Escape still discards the draft.',
          );
          await input.press('Tab');
          await t.expectClean();
          await input.fill(surface.draft);
          await input.press('Enter');
          assert.equal(
            await t.button('Undo').isEnabled(),
            true,
            'Ordinary Enter still commits one edit.',
          );
          await t.undo();
        },
      );

  for (const view of ['Layout', 'Assembly'])
    for (const surface of [
      { name: 'component Value', target: 'component', input: 'Component value' },
      { name: 'text X', target: 'field', input: 'Text X position' },
    ])
      await run(
        'Properties regression invalid ' + surface.name + ' survives ' + view + ' roundtrip',
        async (t) => {
          if (surface.target === 'component') await t.click(first);
          else {
            await t.move(await t.glyph(`annotation-ref-${first.ref}`));
            await t.canvas.press('e');
          }
          const input = t.inspector().getByLabel(surface.input, { exact: true });
          const originalValue = await input.inputValue();
          await input.fill('');
          await input.press('Tab');
          if (surface.target === 'field') {
            // Text X has a unit selector. Its first Tab stays inside the
            // quantity control, so validation waits for the second Tab.
            assert.ok(
              await input.evaluate((node) =>
                node.closest('.quantity-input')?.contains(document.activeElement),
              ),
            );
            assert.equal(await t.inspector().getByRole('alert').count(), 0);
            await t.page.keyboard.press('Tab');
          }
          assert.equal(await input.inputValue(), '');
          const message = await t.inspector().getByRole('alert').innerText();
          assert.ok(message.length > 0, 'The invalid property has an actionable error.');
          await t.expectClean();
          await t.button(view).click();
          if (view === 'Layout')
            await t.page.getByTestId('layout-canvas').waitFor({ state: 'visible' });
          else await t.page.locator('.pcb-model-canvas').waitFor({ state: 'visible' });
          assert.equal(
            await input.isVisible(),
            false,
            'Hidden properties cannot be interacted with.',
          );
          await t.button('Schematic').click();
          await input.waitFor({ state: 'visible' });
          assert.equal(await input.inputValue(), '', 'Returning restores the same invalid draft.');
          assert.equal(await t.inspector().getByRole('alert').innerText(), message);
          await t.expectClean();
          await input.press('Escape');
          assert.equal(await input.inputValue(), originalValue);
          await input.press('Tab');
          await t.expectClean();
        },
      );

  await run(
    'Properties regression pending Source keeps sidebar toggle available and properties read-only',
    async (t) => {
      await t.click(first);
      const properties = t.inspector();
      const sidebar = t.page.getByTestId('schematic-properties-panel');
      const value = properties.getByLabel('Component value', { exact: true });
      await value.fill('');
      await value.press('Tab');
      const message = await properties.getByRole('alert').innerText();
      // Use the same real Core command as an Agent Source update, without
      // changing views or exposing a production renderer API for the fixture.
      await t.page.evaluate(() => {
        const core = window.schematicHotkeysCore;
        const file = core.getNativeFiles().files.find((file) => file.name.endsWith('.kicad_sch'));
        core.execute('source.updateFile', { name: file.name, source: '(' });
      });
      await t.page.waitForFunction(
        () =>
          document.querySelector(
            '[aria-label="Object properties"] input[aria-label="Component value"]',
          )?.disabled === true,
      );
      assert.equal(await properties.evaluate((node) => node.inert), false);
      assert.equal(
        await properties
          .locator('input')
          .evaluateAll((inputs) => inputs.every((input) => input.disabled)),
        true,
        'Both part fields and component geometry visibly disable while Source is pending.',
      );
      assert.equal(
        await properties.getByRole('switch', { name: /^Include .*in SPICE simulation$/ }).count(),
        0,
      );
      for (const name of ['Browse footprints', 'Add field', 'Delete object'])
        assert.equal(
          await properties.getByRole('button', { name, exact: true }).isDisabled(),
          true,
        );
      const toggle = t.button('Toggle right sidebar');
      await toggle.click();
      await sidebar.waitFor({ state: 'hidden' });
      await toggle.click();
      await sidebar.waitFor({ state: 'visible' });
      assert.equal(
        await value.inputValue(),
        '',
        'Read-only collapse retains the local invalid draft.',
      );
      assert.equal(await value.isDisabled(), true);
      assert.equal(await properties.getByRole('alert').innerText(), message);
      const pending = await t.page.evaluate(() => {
        const snapshot = window.schematicHotkeysCore.getSnapshot();
        return { pending: snapshot.sourceDraft !== null, undoDepth: snapshot.undoDepth };
      });
      assert.deepEqual(
        pending,
        { pending: true, undoDepth: 0 },
        'Toggling never applies Source or creates a design edit.',
      );
      await t.page.evaluate(() => window.schematicHotkeysCore.discardSource());
      await t.page.waitForFunction(
        () =>
          document.querySelector(
            '[aria-label="Object properties"] input[aria-label="Component value"]',
          )?.disabled === false,
      );
      assert.equal(await value.inputValue(), '');
      await value.press('Escape');
      await value.press('Tab');
      await t.expectClean();
    },
  );

  await run('Properties regression hidden draft refreshes after an object undo', async (t) => {
    await t.click(first);
    const input = t.inspector().getByLabel('Component value', { exact: true });
    await input.fill('22k');
    await input.press('Enter');
    assert.equal(await t.button('Undo').isEnabled(), true);
    await input.fill('');
    await input.press('Tab');
    assert.equal(await input.inputValue(), '');
    await t.button('Layout').click();
    await t.page.getByTestId('layout-canvas').waitFor({ state: 'visible' });
    await t.button('Undo').click();
    await t.button('Schematic').click();
    await t.canvas.waitFor({ state: 'visible' });
    await t.click(first);
    await input.waitFor({ state: 'visible' });
    assert.equal(
      await input.inputValue(),
      first.value,
      'A changed underlying component refreshes its old invalid draft.',
    );
    assert.equal(await t.inspector().getByRole('alert').count(), 0);
    await input.focus();
    await input.press('Tab');
    await t.expectClean();
    assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
  });

  const propertySaveSurfaces = [
    {
      name: 'component Value',
      target: 'component',
      input: 'Component value',
      valid: '22k',
      invalid: '',
      expected: '22k',
      error: /value|non-empty/i,
      read: (project) => project.schematic.parts.find((part) => part.id === first.id).value,
    },
    {
      name: 'component X',
      target: 'component',
      input: 'Component X position',
      valid: '31.75',
      invalid: '',
      expected: 31.75,
      error: /position|between|range|enter a number/i,
      read: (project) => project.schematic.parts.find((part) => part.id === first.id).x,
    },
    {
      name: 'component rotation',
      target: 'component',
      input: 'Component rotation',
      valid: '90',
      invalid: '361',
      expected: 90,
      error: /rotation|between|range|enter a number/i,
      read: (project) => project.schematic.parts.find((part) => part.id === first.id).rotation,
    },
    {
      name: 'Reference text',
      target: 'field',
      input: 'Reference text',
      valid: 'RX1',
      invalid: '',
      expected: 'RX1',
      error: /reference/i,
      read: (project) => project.schematic.parts.find((part) => part.id === first.id).ref,
    },
    {
      name: 'text X',
      target: 'field',
      input: 'Text X position',
      valid: '43.18',
      invalid: '',
      expected: 43.18,
      error: /position|between|range|enter a number/i,
      read: (project) => objectPosition(project.schematic, fieldId(first.id, 'Reference')).x,
    },
    {
      name: 'Net name',
      target: 'label',
      input: 'Net name',
      valid: 'RENAMED_NET',
      invalid: '',
      expected: 'RENAMED_NET',
      error: /net|label|name/i,
      read: (project) =>
        project.schematic.labels.find((label) => label.id === doc.labels[1].id).text,
    },
  ];
  for (const surface of propertySaveSurfaces)
    await run(`Properties direct save IME guard ${surface.name}`, async (t) => {
      if (surface.target === 'component') await t.click(first);
      else {
        await t.move(
          await t.glyph(surface.target === 'field' ? `annotation-ref-${first.ref}` : 'label-TEST'),
        );
        await t.canvas.press('e');
      }
      const input = t.inspector().getByLabel(surface.input, { exact: true });
      await input.waitFor();
      const originalValue = await input.inputValue();
      await input.fill(surface.valid);
      await t.page.evaluate(() => {
        window.escapedPropertySaveKeys = [];
        window.addEventListener('keydown', (event) => {
          if (event.key === 'F12' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's'))
            window.escapedPropertySaveKeys.push({
              composing: event.isComposing,
              keyCode: event.keyCode,
              key: event.key,
            });
        });
      });
      for (const composing of [{ isComposing: true }, { keyCode: 229 }])
        for (const key of ['s', 'F12']) {
          await input.dispatchEvent('keydown', {
            key,
            code: key === 's' ? 'KeyS' : 'F12',
            ctrlKey: key === 's',
            bubbles: true,
            cancelable: true,
            ...composing,
          });
          assert.deepEqual(
            await t.page.evaluate(() => window.escapedPropertySaveKeys),
            [],
            'IME Save keys cannot reach the global file shortcut handler.',
          );
          assert.equal(await t.page.evaluate(() => window.hotkeySaveRequests.length), 0);
          assert.equal(await input.inputValue(), surface.valid);
          assert.equal(await input.evaluate((node) => document.activeElement === node), true);
          await t.expectClean();
        }
      await input.press('Escape');
      assert.equal(await input.inputValue(), originalValue);
      await input.press('Tab');
      await t.expectClean();
    });
  for (const surface of propertySaveSurfaces)
    for (const shortcut of [
      { name: 'Ctrl+S', key: 'ControlOrMeta+s', saveAs: false },
      { name: 'F12', key: 'F12', saveAs: true },
    ])
      for (const valid of [true, false])
        await run(
          `Properties direct save ${shortcut.name} ${valid ? 'valid' : 'invalid'} ${surface.name} ${valid ? 'commits before saving' : 'blocks saving'}`,
          async (t) => {
            if (surface.target === 'component') await t.click(first);
            else {
              await t.move(
                await t.glyph(
                  surface.target === 'field' ? `annotation-ref-${first.ref}` : 'label-TEST',
                ),
              );
              await t.canvas.press('e');
            }
            const input = t.inspector().getByLabel(surface.input, { exact: true });
            await input.waitFor();
            const before = await t.page.evaluate(
              () => window.schematicHotkeysCore.getSnapshot().source,
            );
            const operationAlert = t.page.locator('.workbench-operation-notice').getByRole('alert');
            const previousMessage = (await operationAlert.allTextContents())[0] ?? '';
            await input.fill(valid ? surface.valid : surface.invalid);
            assert.equal(await input.evaluate((node) => document.activeElement === node), true);
            await input.press(shortcut.key);
            // Do not navigate, click or blur before inspecting the save request:
            // those actions would commit the draft and conceal the shortcut bug.
            if (valid) {
              await t.page.waitForFunction(() => window.hotkeySaveRequests.length > 0);
              const requests = await t.page.evaluate(() => window.hotkeySaveRequests);
              assert.equal(
                requests.length,
                1,
                'The shortcut calls the native Save boundary exactly once.',
              );
              assert.equal(requests[0].saveAs, shortcut.saveAs);
              assert.equal(
                surface.read(parseProject(requests[0].source)),
                surface.expected,
                'Save includes the current focused property draft.',
              );
              assert.equal(
                await t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().undoDepth),
                1,
                'Saving commits the property as one whole-project undo transaction.',
              );
              await t.page.waitForFunction(
                () => !document.querySelector('.project-navigation .dirty-dot'),
              );
              await t.button('Undo').click();
              assert.equal(await t.button('Undo').isDisabled(), true);
              assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
              assert.equal(
                await t.page.locator('.project-navigation .dirty-dot').count(),
                1,
                'Undo differs from the newly saved baseline.',
              );
            } else {
              await t.page.waitForFunction((previousMessage) => {
                const message = document.querySelector(
                  '.workbench-operation-notice [role="alert"]',
                );
                return (
                  window.hotkeySaveRequests.length > 0 ||
                  document.querySelector('[aria-label="Object properties"] [role="alert"]') ||
                  document.activeElement?.matches('[aria-invalid="true"][aria-description]') ||
                  (message && message.textContent !== previousMessage)
                );
              }, previousMessage);
              assert.equal(
                await t.page.evaluate(() => window.hotkeySaveRequests.length),
                0,
                'An invalid property never reaches native Save.',
              );
              assert.equal(
                await input.inputValue(),
                surface.invalid,
                'The rejected local draft remains available for correction.',
              );
              assert.equal(await input.evaluate((node) => document.activeElement === node), true);
              const errors = await t.inspector().getByRole('alert').allTextContents();
              const message = (await operationAlert.allTextContents())[0] ?? '';
              const fieldError =
                (await input.getAttribute('aria-invalid')) === 'true'
                  ? await input.getAttribute('aria-description')
                  : null;
              assert.match(
                [...errors, fieldError, message === previousMessage ? '' : message].join('\n'),
                surface.error,
              );
              const unchanged = await t.page.evaluate(() => {
                const snapshot = window.schematicHotkeysCore.getSnapshot();
                return { source: snapshot.source, undoDepth: snapshot.undoDepth };
              });
              assert.deepEqual(unchanged, { source: before, undoDepth: 0 });
              await input.press('Escape');
              await input.press('Tab');
              await t.expectClean();
            }
          },
        );

  await run('native note Properties edits multiline annotation text in the dock', async (t) => {
    const point = await t.glyph(`schematic-text-${noteId}`);
    const undoDepth = () =>
      t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().undoDepth);
    await t.click(point);
    const input = t.inspector().getByLabel('Annotation text', { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), 'Editable note');
    await t.canvas.press('e');
    await t.page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'Annotation text',
    );
    assert.equal(await t.page.getByRole('dialog').count(), 0);
    assert.equal(
      await t.inspector().getByRole('button', { name: 'Apply', exact: true }).count(),
      0,
    );
    await t.expectClean();

    await input.fill('   ');
    const toggle = t.button('Toggle right sidebar');
    await toggle.click();
    await input.waitFor({ state: 'hidden' });
    await toggle.click();
    await input.waitFor();
    assert.equal(await input.inputValue(), '   ', 'Hiding Properties retains an invalid draft.');
    await t.click({ x: 53.5, y: 56 });
    await input.waitFor({ state: 'hidden' });
    await t.click(point);
    await input.waitFor();
    assert.equal(await input.inputValue(), '   ', 'Reselecting a note restores its invalid draft.');
    await t.expectClean();

    await input.fill('Edited note');
    await input.press('End');
    await input.press('Enter');
    await t.page.keyboard.insertText('Second line');
    const nextText = 'Edited note\nSecond line';
    assert.equal(await input.inputValue(), nextText);
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ['Escape', 'Enter', 's'])
        await input.dispatchEvent('keydown', {
          key,
          ctrlKey: key !== 'Escape',
          bubbles: true,
          cancelable: true,
          ...composing,
        });
      assert.equal(await input.inputValue(), nextText);
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      assert.equal(await t.page.evaluate(() => window.hotkeySaveRequests.length), 0);
      await t.expectClean();
    }
    await input.press('ControlOrMeta+Enter');
    assert.equal(await undoDepth(), 1);

    const x = t.inspector().getByLabel('X', { exact: true });
    const size = t.inspector().getByLabel('Text size', { exact: true });
    assert.equal(Number(await x.inputValue()), 85.09);
    assert.equal(Number(await size.inputValue()), 1.27);
    await x.focus();
    await x.fill('87.15');
    await size.focus();
    await size.fill('1.5');
    await size.press('Enter');
    assert.equal(await undoDepth(), 3);
    const next = await t.currentProject();
    const readNote = (project) =>
      children(project.schematic.original, 'text').find(
        (node) => val(child(node, 'uuid')) === noteId,
      );
    const editedNote = readNote(next);
    const originalNote = readNote(t.nativeBaseline);
    assert.equal(val(editedNote), nextText);
    assert.equal(num(child(editedNote, 'at')), 87.15);
    assert.deepEqual(child(editedNote, 'at').slice(2), child(originalNote, 'at').slice(2));
    const font = child(child(editedNote, 'effects'), 'font');
    assert.deepEqual(child(font, 'size').slice(1).map(Number), [1.5, 1.5]);
    assert.deepEqual(child(editedNote, 'uuid'), child(originalNote, 'uuid'));
    await t.button('Undo').click();
    await t.button('Undo').click();
    await t.undo();
  });

  await run('dashed drawing Properties edits rectangle and text box values inline', async (t) => {
    const edge = { x: 53.5, y: 51 };
    const boxEdge = { x: 33, y: 50.8 };
    const inspector = t.inspector();
    const field = (name) => inspector.getByLabel(name, { exact: true });
    const undoDepth = () =>
      t.page.evaluate(() => window.schematicHotkeysCore.getSnapshot().undoDepth);
    const expectField = async (name, value) =>
      assert.equal(Number(await field(name).inputValue()), value);
    const fillField = async (name, value) => {
      const input = field(name);
      // The shared quantity control can reformat the number on initial focus.
      await input.focus();
      await input.fill(value);
    };
    const readDrawing = (project, kind, id) =>
      children(project.schematic.original, kind).find((node) => val(child(node, 'uuid')) === id);
    const style = inspector.getByRole('combobox', { name: 'Line style', exact: true });
    const expectOutlineColumns = async () => {
      const [styleBox, stroke, width, height, x, y] = await Promise.all(
        [style, ...['Stroke thickness', 'Width', 'Height', 'X', 'Y'].map(field)].map((control) =>
          control.boundingBox(),
        ),
      );
      assert.ok(styleBox && stroke && width && height && x && y);
      assert.ok(styleBox.y + styleBox.height <= stroke.y, 'Stroke thickness follows Line style.');
      assert.ok(stroke.y + stroke.height <= width.y, 'Dimensions follow the stroke settings.');
      assert.ok(Math.abs(width.y - height.y) < 1 && width.x < height.x);
      assert.ok(width.y + width.height <= x.y, 'Position follows dimensions.');
      assert.ok(Math.abs(x.y - y.y) < 1 && x.x < y.x);
    };
    await t.click(edge);
    const rectangleHeading = inspector.getByRole('heading', { name: 'Rectangle', exact: true });
    await rectangleHeading.waitFor();
    assert.equal(await inspector.getByRole('button', { name: 'Apply', exact: true }).count(), 0);
    await expectField('X', 48);
    await expectField('Y', 51);
    await expectField('Width', 15.24);
    await expectField('Height', 11.6);
    await expectField('Stroke thickness', 0.2);
    assert.match(await style.innerText(), /\bDash\b/);
    await expectOutlineColumns();
    const fontSize = (control) => control.evaluate((node) => getComputedStyle(node).fontSize);
    const widthFontSize = await fontSize(field('Width'));
    assert.deepEqual(
      await Promise.all([
        fontSize(rectangleHeading),
        fontSize(inspector.getByText('Line style', { exact: true })),
        fontSize(style),
        field('Width').evaluate((node) => getComputedStyle(node.labels[0]).fontSize),
        fontSize(inspector.getByRole('combobox', { name: 'Width unit', exact: true })),
      ]),
      Array(5).fill(widthFontSize),
      'The heading, captions, controls, and unit use the same font size.',
    );
    await t.canvas.press('Shift+F10');
    assert.equal(await t.page.getByRole('menu', { name: 'Canvas actions', exact: true }).count(), 0);
    await t.canvas.press('e');
    await inspector.getByText('Rectangle', { exact: true }).waitFor();
    assert.equal(await t.page.getByRole('dialog').count(), 0);
    await t.canvas.press('Delete');
    await t.canvas.press('ArrowRight');
    await t.expectClean();

    await fillField('Width', '-2');
    await field('Width').press('Enter');
    await inspector.getByRole('alert').waitFor();
    await expectField('Width', -2);
    await t.expectClean();
    await fillField('Width', '16.75');
    await field('Width').press('Enter');
    await expectField('Width', 16.75);
    assert.equal(await undoDepth(), 1, 'Enter commits a corrected width.');
    await fillField('X', '49.5');
    await fillField('Stroke thickness', '0.4');
    await style.click();
    const dashDot = t.page.getByRole('option', { name: 'Dash dot', exact: true });
    await dashDot.click();
    await dashDot.waitFor({ state: 'hidden' });
    assert.equal(await undoDepth(), 4, 'Selecting a line style commits it immediately.');
    const rectangleProject = await t.currentProject();
    const editedRectangle = readDrawing(rectangleProject, 'rectangle', rectangleId);
    const originalRectangle = readDrawing(t.nativeBaseline, 'rectangle', rectangleId);
    assert.deepEqual(child(editedRectangle, 'start').slice(1).map(Number), [49.5, 51]);
    assert.deepEqual(child(editedRectangle, 'end').slice(1).map(Number), [66.25, 62.6]);
    assert.equal(num(child(child(editedRectangle, 'stroke'), 'width')), 0.4);
    assert.equal(val(child(child(editedRectangle, 'stroke'), 'type')), 'dash_dot');
    assert.deepEqual(child(editedRectangle, 'fill'), child(originalRectangle, 'fill'));
    for (let edit = 0; edit < 3; edit++) await t.button('Undo').click();
    await t.undo();

    await t.click({ x: 75, y: 51 });
    await inspector.getByRole('heading', { name: 'Polyline' }).waitFor();
    await expectField('Width', 8);
    await expectOutlineColumns();

    await t.click({ x: 53.5, y: 56 });
    await inspector.waitFor({ state: 'hidden' });
    await t.doubleClick(boxEdge);
    await inspector.getByText('Text box', { exact: true }).waitFor();
    const boxText = field('Text box text');
    assert.equal(await boxText.inputValue(), 'Boxed note');
    assert.equal(await t.page.getByRole('dialog').count(), 0);
    await boxText.fill('Edited boxed note');
    await fillField('Height', '12.15');
    await field('Width').focus();
    assert.equal(await undoDepth(), 2, 'Each edited text-box field commits on blur.');
    const boxProject = await t.currentProject();
    const editedBox = readDrawing(boxProject, 'text_box', textBoxId);
    const originalBox = readDrawing(t.nativeBaseline, 'text_box', textBoxId);
    assert.equal(val(editedBox), 'Edited boxed note');
    assert.deepEqual(child(editedBox, 'size').slice(1).map(Number), [20, 12.15]);
    for (const record of ['margins', 'stroke', 'fill', 'effects'])
      assert.deepEqual(child(editedBox, record), child(originalBox, record));
    await t.button('Undo').click();
    await t.undo();

    await t.click(edge);
    const filters = await openSchematicPanel(t.page, 'Selection');
    const text = filters.getByRole('checkbox', { name: 'Text', exact: true });
    await text.uncheck();
    await inspector.waitFor({ state: 'hidden' });
    await t.click(edge);
    assert.equal(await inspector.isVisible(), false);
    assert.equal(await t.canvas.getByTestId(`schematic-polyline-${rectangleId}`).isVisible(), true);
    await text.check();

    const layers = await openSchematicPanel(t.page, 'Visualization');
    await layers.getByRole('checkbox', { name: 'Notes', exact: true }).uncheck();
    await t.canvas.getByTestId(`schematic-polyline-${rectangleId}`).waitFor({ state: 'hidden' });
    await t.click(edge);
    assert.equal(await inspector.isVisible(), false);
    assert.equal(await t.button('Undo').isDisabled(), true);
    assert.equal(await t.page.locator('.project-navigation .dirty-dot').count(), 0);
    assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
  });

  await run(
    'Delete uses hover removal and restores schematic PCB and extensions with one undo',
    async (t) => {
      await t.move(first);
      await t.canvas.press('Delete');
      const next = await t.currentProject();
      assert.equal(
        next.schematic.parts.some((part) => part.id === first.id),
        false,
      );
      assert.equal(
        next.schematic.parts.some((part) => part.id === second.id),
        true,
      );
      assert.equal(
        next.schematic.noConnects.some((item) => item.id === doc.noConnects[0].id),
        false,
      );
      assert.equal(
        next.pcb.footprints.some((item) => item.symbolId === first.id),
        false,
      );
      assert.deepEqual(next.pcb.tracks, t.nativeBaseline.pcb.tracks);
      assert.ok(next.schematic.labels.some((label) => label.id === doc.labels[1].id));
      await t.undo();
    },
  );

  await run('Delete uses existing selection before the hovered object', async (t) => {
    await t.click(second);
    await t.move(first);
    await t.canvas.press('Delete');
    const next = await t.currentProject();
    assert.equal(
      next.schematic.parts.some((part) => part.id === first.id),
      true,
    );
    assert.equal(
      next.schematic.parts.some((part) => part.id === second.id),
      false,
    );
    await t.undo();
  });

  for (const item of [
    { name: 'note', testId: `schematic-text-${noteId}`, id: noteId },
    { name: 'label', testId: 'label-TEST', id: doc.labels[1].id },
  ])
    await run(`Delete removes the hovered ${item.name} as one transaction`, async (t) => {
      await t.move(await t.glyph(item.testId));
      await t.canvas.press('Delete');
      const next = await t.currentProject();
      assert.equal(
        item.name === 'note'
          ? children(next.schematic.original, 'text').some(
              (node) => val(child(node, 'uuid')) === item.id,
            )
          : next.schematic.labels.some((label) => label.id === item.id),
        false,
      );
      assert.deepEqual(next.schematic.parts, t.nativeBaseline.schematic.parts);
      await t.undo();
    });

  await run('Delete on independent field text never removes its component', async (t) => {
    await t.move(await t.glyph(`annotation-value-${first.ref}`));
    await t.canvas.press('Delete');
    await t.expectClean();
    assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
  });

  await run('repeat composing and modified E Delete W cannot edit or start tools', async (t) => {
    await t.move(first);
    for (const key of ['e', 'Delete', 'w']) {
      for (const property of ['repeat', 'isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey'])
        await t.canvas.dispatchEvent('keydown', { key, [property]: true });
    }
    assert.equal(await t.inspector().count(), 0);
    assert.equal(await t.draft().count(), 0);
    assert.equal(await t.page.locator('.canvas-wrap.tool-wire').count(), 0);
    await t.expectClean();
  });

  await run('text inputs and display drawers own their keys', async (t) => {
    await t.click(first);
    const input = t.inspector().getByLabel('Component value', { exact: true });
    await input.focus();
    await t.move(second);
    for (const key of ['e', 'Delete', 'w']) await input.dispatchEvent('keydown', { key });
    assert.equal(await input.inputValue(), first.value);
    assert.equal(await t.draft().count(), 0);
    await t.expectClean();
    const display = await openSchematicPanel(t.page, 'Visualization');
    for (const key of ['e', 'Delete', 'w'])
      await display.getByRole('checkbox').first().dispatchEvent('keydown', { key });
    assert.equal(await t.draft().count(), 0);
    await t.expectClean();
    await closeDisplayDrawer(t.page, 'Visualization');
    assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
  });

  await run(
    'hidden text and a pointer outside the canvas cannot create hover actions',
    async (t) => {
      await t.move(first);
      await t.page.mouse.move(0, 0);
      await t.canvas.focus();
      await t.canvas.press('e');
      await t.canvas.press('Delete');
      assert.equal(await t.inspector().count(), 0);
      await t.expectClean();
      const hiddenText = await Promise.all(
        [
          `annotation-ref-${first.ref}`,
          `annotation-value-${first.ref}`,
          `schematic-text-${noteId}`,
        ].map((testId) => t.glyph(testId)),
      );
      const dialog = await openSchematicPanel(t.page, 'Visualization');
      for (const label of ['References', 'Values', 'Notes'])
        await dialog.getByRole('checkbox', { name: label, exact: true }).uncheck();
      await closeDisplayDrawer(t.page, 'Visualization');
      for (const point of hiddenText) {
        await t.move(point);
        await t.canvas.focus();
        await t.canvas.press('e');
        await t.canvas.press('Delete');
        assert.equal(await t.inspector().count(), 0);
      }
      assert.equal(await t.selectedPart(first).count(), 1);
      await t.expectClean();
      assert.equal(serializeProject(await t.currentProject()), t.nativeBaselineSource);
    },
  );

  for (const connected of [false, true])
    await run(
      (connected ? 'Drag' : 'Move') +
        ' menu pickup retains the selected pose before pointer re-entry',
      async (t) => {
        await t.click(first);
        const symbol = t.canvas.getByTestId(`symbol-hit-${first.ref}`);
        const originalTransform = await symbol.getAttribute('transform');
        const begin = async () => {
          await runCanvasAction(t.page, connected ? 'Drag with connections' : 'Move');
          await t.page.waitForFunction(
            (mode) =>
              document
                .querySelector('[data-testid="schematic-canvas"]')
                ?.getAttribute('data-move-preview') === mode,
            connected ? 'drag' : 'move',
          );
          assert.equal(await symbol.getAttribute('transform'), originalTransform);
          await t.expectClean();
        };
        await begin();
        await t.canvas.press('Enter');
        assert.equal(await t.canvas.getAttribute('data-move-preview'), null);
        await t.expectClean();

        await begin();
        const target = { x: snap(first.x + 5.08), y: snap(first.y + 2.54) };
        await t.move(target);
        await t.canvas.press('Enter');
        const next = await t.currentProject();
        const moved = next.schematic.parts.find((part) => part.id === first.id);
        assert.equal(moved.x, target.x);
        assert.equal(moved.y, target.y);
        if (connected) assert.deepEqual(next.pcb, t.nativeBaseline.pcb);
        else {
          assert.deepEqual(next.schematic.wires, t.nativeBaseline.schematic.wires);
          const physicalBoard = ({ nets: _nets, footprints, ...board }) => ({
            ...board,
            footprints: footprints.map((footprint) => ({
              ...footprint,
              pads: footprint.pads.map(({ netId: _netId, ...pad }) => pad),
            })),
          });
          assert.deepEqual(
            physicalBoard(next.pcb),
            physicalBoard(t.nativeBaseline.pcb),
            'Move retains package poses, pad geometry, copper and saved fills.',
          );
          assert.ok(next.pcb.footprints[0].pads.every((pad) => pad.netId === null));
          for (const net of t.nativeBaseline.pcb.nets)
            assert.deepEqual(
              next.pcb.nets.find((item) => item.id === net.id),
              net,
            );
          const retained = next.pcb.nets.filter(
            (net) => !t.nativeBaseline.pcb.nets.some((item) => item.id === net.id),
          );
          assert.equal(retained.length, 1);
          assert.match(retained[0].name, /^SIGNAL \(retained \d+\)$/);
        }
        await t.undo();
      },
    );

  for (const start of [
    {
      name: 'snapped free pointer',
      pointer: { x: 11, y: 13 },
      expected: { x: snap(11), y: snap(13) },
    },
    { name: 'exact component pin', pointer: leftPin, expected: leftPin },
    {
      name: 'existing wire interior',
      pointer: { x: 38.1, y: 45.72 },
      expected: { x: 38.1, y: 45.72 },
    },
  ])
    await run(`W begins at the ${start.name} without a document edit`, async (t) => {
      await t.startWire(start.pointer);
      assert.deepEqual(await t.draftStart(), start.expected);
      await t.expectClean();
      const end =
        start.name === 'existing wire interior'
          ? { x: start.expected.x, y: start.expected.y + 10.16 }
          : { x: start.expected.x + 10.16, y: start.expected.y + 5.08 };
      await t.move(end);
      await t.canvas.press('Enter');
      assert.equal(await t.draft().count(), 0);
      const next = await t.currentProject();
      assert.ok(
        hasEndpoint(next.schematic, start.expected),
        `Committed start ${JSON.stringify(start.expected)} is retained: ${JSON.stringify(next.schematic.wires)}`,
      );
      assert.ok(
        hasEndpoint(next.schematic, end),
        `Committed head ${JSON.stringify(end)} is retained: ${JSON.stringify(next.schematic.wires)}`,
      );
      if (start.name === 'existing wire interior') {
        assert.equal(
          next.schematic.wires.filter((wire) =>
            [wire.a, wire.b].some((p) => p.x === start.expected.x && p.y === start.expected.y),
          ).length,
          3,
        );
        assert.ok(
          next.schematic.junctions.some(
            (p) => p.x === start.expected.x && p.y === start.expected.y,
          ),
        );
      }
      await t.undo();
    });

  await run(
    'W retains an active route and Delete Backspace only roll back its draft',
    async (t) => {
      await t.click(first);
      const start = { x: 10.16, y: 10.16 };
      await t.startWire(start);
      await t.click({ x: 20.32, y: 10.16 });
      await t.click({ x: 20.32, y: 20.32 });
      await t.move({ x: 30.48, y: 25.4 });
      const original = await t.draft().getAttribute('d');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '2');
      await t.canvas.press('w');
      assert.equal(
        await t.draft().getAttribute('d'),
        original,
        'W does not reset an active route.',
      );
      await t.canvas.press('Backspace');
      const once = await t.draft().getAttribute('d');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '1');
      assert.notEqual(once, original);
      assert.deepEqual(await t.draftStart(), start);
      await t.canvas.press('Delete');
      assert.notEqual(await t.draft().getAttribute('d'), once);
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '0');
      await t.canvas.press('Delete');
      await t.canvas.press('Delete');
      assert.equal(await t.draft().count(), 0, 'Backtracking the initial point cancels the route.');
      await t.expectClean();
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      await t.canvas.press('Escape');
      assert.equal(await t.draft().count(), 0);
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      await t.expectClean();
    },
  );

  await run(
    'Enter commits every waypoint and the live head in one whole-project edit',
    async (t) => {
      const points = [
        { x: 10.16, y: 10.16 },
        { x: 20.32, y: 10.16 },
        { x: 20.32, y: 20.32 },
        { x: 30.48, y: 25.4 },
      ];
      await t.startWire(points[0]);
      await t.click(points[1]);
      await t.click(points[2]);
      await t.move(points[3]);
      await t.expectClean();
      assert.match(await t.draft().getAttribute('d'), /L 30\.48 25\.4$/);
      await t.canvas.press('Enter');
      const next = await t.currentProject();
      for (const point of points) assert.ok(hasEndpoint(next.schematic, point));
      assert.deepEqual(next.pcb, t.nativeBaseline.pcb);
      await t.undo();
    },
  );

  await run(
    'Escape cancels the route before leaving Wire and preserves selection until Interaction',
    async (t) => {
      await t.click(first);
      await t.startWire({ x: 10.16, y: 10.16 });
      await t.click({ x: 20.32, y: 10.16 });
      await t.move({ x: 30.48, y: 25.4 });
      await t.canvas.press('Escape');
      assert.equal(await t.draft().count(), 0);
      assert.equal(
        await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-wire')),
        true,
        'Workbench background Escape cannot exit the drawing tool after route cancellation.',
      );
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
      );
      await t.canvas.dispatchEvent('keydown', { key: 'Escape', repeat: true });
      assert.equal(
        await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-wire')),
        true,
        'A held Escape does not turn route cancellation into tool exit.',
      );
      await t.expectClean();

      const restart = { x: 12.7, y: 20.32 };
      await t.click(restart);
      assert.deepEqual(await t.draftStart(), restart, 'A click immediately starts the next route.');
      await t.canvas.press('Escape');
      assert.equal(await t.draft().count(), 0);
      await t.canvas.press('Escape');
      assert.equal(
        await t.canvas.locator('..').evaluate((wrap) => wrap.classList.contains('tool-select')),
        true,
      );
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        true,
        'Leaving Wire retains the existing selection.',
      );
      await t.canvas.press('Escape');
      assert.equal(
        await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
        false,
        'Interaction Escape clears selection.',
      );
      await t.expectClean();
    },
  );

  await run(
    'Escape and switching tools cancel wire drafts while retaining selection',
    async (t) => {
      await t.click(first);
      for (const key of ['Escape', 'v']) {
        await t.startWire({ x: 10.16, y: 10.16 });
        await t.click({ x: 20.32, y: 10.16 });
        await t.move({ x: 30.48, y: 25.4 });
        await t.canvas.press(key);
        await t.draft().waitFor({ state: 'detached' });
        assert.equal(await t.draft().count(), 0, `${key} cancels the draft.`);
        assert.equal(
          await t.selectedPart(first).evaluate((node) => node.classList.contains('is-selected')),
          true,
        );
        await t.expectClean();
      }
    },
  );

  for (const end of [
    { name: 'free point', point: { x: 20.32, y: 20.32 } },
    { name: 'existing pin', point: rightPin },
    { name: 'existing wire', point: { x: 38.1, y: 45.72 } },
  ])
    await run(
      `double-click finishes at a ${end.name} once without a new zero-length draft`,
      async (t) => {
        const start = { x: 10.16, y: 10.16 };
        await t.startWire(start);
        await t.move(end.point);
        await t.doubleClick(end.point);
        assert.equal(await t.draft().count(), 0);
        const next = await t.currentProject();
        assert.ok(hasEndpoint(next.schematic, start));
        assert.ok(hasEndpoint(next.schematic, end.point));
        await t.undo();
      },
    );

  await run('Wire clicks never add transient probes', async (t) => {
    await t.button('SPICE').click();
    await t.page.getByRole('region', { name: 'Simulation settings', exact: true }).waitFor();
    // Opening the analysis panel requests a deferred fit before editing starts.
    await t.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    const dock = t.page.getByRole('region', { name: 'Simulation waveforms', exact: true });
    assert.equal(await dock.count(), 0);
    await t.startWire(leftPin);
    await t.click({ x: 35.56, y: 35.56 });
    await t.move({ x: 45.72, y: 40.64 });
    assert.equal(await dock.count(), 0);
    await t.expectClean();
    await t.canvas.press('Escape');
    assert.equal(await dock.count(), 0);
    await t.expectClean();
  });

  await run('Enter then immediate W reuses the live pointer without a mouse move', async (t) => {
    const start = { x: 10.16, y: 10.16 };
    const end = { x: 20.32, y: 20.32 };
    await t.startWire(start);
    await t.move(end);
    await t.canvas.press('Enter');
    assert.equal(await t.draft().count(), 0);
    await t.canvas.press('w');
    await t.draft().waitFor({ state: 'attached' });
    assert.deepEqual(await t.draftStart(), end);
    await t.canvas.press('Escape');
    const next = await t.currentProject();
    assert.ok(hasEndpoint(next.schematic, start));
    assert.ok(hasEndpoint(next.schematic, end));
    await t.undo();
  });

  await run('Backspace then immediate Enter commits only the retained waypoint', async (t) => {
    const start = { x: 10.16, y: 10.16 };
    const retained = { x: 20.32, y: 10.16 };
    const removed = { x: 20.32, y: 20.32 };
    await t.startWire(start);
    await t.click(retained);
    await t.click(removed);
    await t.canvas.press('Backspace');
    assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '1');
    await t.expectClean();
    await t.canvas.press('Enter');
    const next = await t.currentProject();
    assert.ok(hasEndpoint(next.schematic, start));
    assert.ok(hasEndpoint(next.schematic, retained));
    assert.equal(
      hasEndpoint(next.schematic, removed),
      false,
      'A stale live cursor cannot restore the removed leg.',
    );
    const newWires = next.schematic.wires.filter(
      (wire) => !doc.wires.some((old) => old.id === wire.id),
    );
    assert.equal(newWires.length, 1);
    assert.equal(newWires[0].a.y, start.y);
    assert.equal(newWires[0].b.y, start.y);
    await t.undo();
  });

  await run('Backspace and Delete restore the posture saved before each waypoint', async (t) => {
    await t.startWire({ x: 10.16, y: 10.16 });
    await t.click({ x: 20.32, y: 20.32 });
    await t.canvas.press('/');
    await t.click({ x: 30.48, y: 30.48 });
    await t.canvas.press('/');
    await t.canvas.press('Backspace');
    await t.move({ x: 35.56, y: 35.56 });
    assert.match(await t.draft().getAttribute('d'), /L 20\.32 35\.56 L 35\.56 35\.56$/);
    await t.canvas.press('Delete');
    await t.move({ x: 35.56, y: 35.56 });
    assert.match(
      await t.draft().getAttribute('d'),
      /^M 10\.16 10\.16 L 35\.56 10\.16 L 35\.56 35\.56$/,
    );
    await t.expectClean();
    await t.canvas.press('Escape');
  });

  await run(
    'wire draft undo redo owns checkpoints and preserves the previous validated edit',
    async (t) => {
      await t.click(first);
      const value = t.inspector().getByLabel('Component value', { exact: true });
      await value.fill('22k');
      await value.press('Enter');
      assert.equal(await t.button('Undo').isEnabled(), true);
      await t.startWire({ x: 10.16, y: 10.16 });
      await t.click({ x: 20.32, y: 10.16 });
      await t.click({ x: 20.32, y: 20.32 });
      await t.canvas.press('Control+z');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '1');
      await t.canvas.press('Control+Shift+z');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '2');
      for (const key of ['Backspace', 'Delete']) {
        await t.canvas.press(key);
        assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '1');
        await t.canvas.press('Control+Shift+z');
        assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '2');
      }
      await t.canvas.dispatchEvent('keydown', { key: 'z', ctrlKey: true, repeat: true });
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '2');
      await t.canvas.press('Control+z');
      await t.canvas.press('Control+z');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '0');
      await t.canvas.press('Control+z');
      assert.equal(await t.draft().count(), 0);
      await t.canvas.press('Control+Shift+z');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '0');
      await t.canvas.press('Control+Shift+z');
      assert.equal(await t.draft().getAttribute('data-wire-waypoints'), '1');
      assert.equal(
        await t.canvas.getByTestId(`annotation-value-${first.ref}`).textContent(),
        '22k',
      );
      await t.canvas.press('Escape');
      await t.canvas.press('Escape');
      await t.canvas.press('Control+Shift+z');
      assert.equal(await t.draft().count(), 0, 'Leaving Wire clears its local redo stack.');
      const next = await t.currentProject();
      assert.equal(next.schematic.parts.find((part) => part.id === first.id).value, '22k');
      assert.deepEqual(next.schematic.wires, t.nativeBaseline.schematic.wires);
      await t.undo();
    },
  );

  await run(
    'Explicit Sim.Params inspection opens Properties below Simulation settings',
    async (t) => {
      await t.click(await t.glyph(`annotation-field-${first.ref}-Sim.Params`));
      await t.button('SPICE').click();
      const settings = t.page.getByRole('region', { name: 'Simulation settings', exact: true });
      await settings.waitFor();
      await t.canvas.focus();
      await t.canvas.press('e');
      const input = t.inspector().getByLabel('Sim.Params text', { exact: true });
      await input.waitFor();
      assert.equal(await input.inputValue(), 'temp=25');
      assert.equal(await input.evaluate((node) => document.activeElement === node), true);
      assert.equal(await settings.isVisible(), true, 'Inspection retains Simulation settings.');
      assert.equal(
        await t.page.getByTestId('schematic-properties-panel').isVisible(),
        true,
        'The ordinary Properties sidebar contains the field inspector.',
      );
      assert.equal(await t.button('SPICE').getAttribute('aria-pressed'), 'true');
      await t.expectClean();
      await input.click();
      await input.fill('temp=40');
      await input.press('Enter');
      const next = await t.currentProject();
      assert.equal(
        partFields(next.schematic.parts.find((part) => part.id === first.id))['Sim.Params'],
        'temp=40',
      );
      await t.undo();
    },
  );

  await run('Simulation shares the sidebar with ordinary component Properties', async (t) => {
    await t.click(first);
    await t.button('SPICE').click();
    const settings = t.page.getByRole('region', { name: 'Simulation settings', exact: true });
    await settings.waitFor();
    await t.canvas.focus();
    await t.canvas.press('e');
    const input = t.inspector().getByLabel('Component reference', { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), first.ref);
    assert.equal(await input.evaluate((node) => document.activeElement === node), true);
    assert.equal(await settings.isVisible(), true);
    assert.equal(await t.button('SPICE').getAttribute('aria-pressed'), 'true');
    await t.expectClean();
  });

  await run(
    'a component with hidden reference and value remains editable through its stable inspector',
    async (t) => {
      const layers = await openSchematicPanel(t.page, 'Visualization');
      for (const name of ['References', 'Values'])
        await layers.getByRole('checkbox', { name, exact: true }).uncheck();
      await closeDisplayDrawer(t.page, 'Visualization');
      assert.equal(await t.selectedPart(first).count(), 1);
      assert.equal(await t.canvas.getByTestId(`annotation-ref-${first.ref}`).count(), 0);
      await t.expectClean();
      await openSchematicPanel(t.page, 'List');
      await t.page
        .getByRole('dialog', { name: 'List', exact: true })
        .getByRole('button', { name: `Edit ${first.ref}`, exact: true })
        .click();
      const input = t.inspector().getByLabel('Component reference', { exact: true });
      await input.waitFor();
      assert.equal(await input.inputValue(), first.ref);
      await t
        .inspector()
        .getByRole('button', { name: 'Delete object', exact: true })
        .press('Enter');
      const next = await t.currentProject();
      assert.equal(
        next.schematic.parts.some((part) => part.id === first.id),
        false,
      );
      assert.equal(
        next.schematic.parts.some((part) => part.id === second.id),
        true,
      );
      assert.deepEqual(next.pcb.tracks, t.nativeBaseline.pcb.tracks);
      await t.undo();
    },
  );
} finally {
  await browser.close();
}
assert.ok(
  completed > 0,
  `No schematic hotkey cases matched ${JSON.stringify(process.argv[2] ?? '')}.`,
);
console.log(`Schematic hotkeys: ${completed} full Workspace cases passed.`);
