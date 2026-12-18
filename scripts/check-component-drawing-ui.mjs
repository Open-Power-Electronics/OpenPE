import { observeGraphicsContexts, verifyGraphicsContexts, verifyPreviewCanvas } from './webgpu-test-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { assertTabStripDivider } from './visualization-test-helpers.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';
import { assertIconAction } from './footer-test-helpers.mjs';

// Isolated renderer with actual Core/capability/native-file implementations.
// The optional Model workflow uses the local CAD service. Neither path launches Electron.
const modelCad = process.argv.includes('--model-cad');
const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState,useSyncExternalStore}from'react';
import{createRoot}from'react-dom/client';
import Editor from'./components/ComponentDrawingEditor';
import{editorGridSettings}from'./components/GridDensityControl';
import{defaultAppearance}from'./lib/appearance';
import{ProjectCore}from'./core/project-core';
import{registerProjectCapabilities}from'./core/register-project';
import{registerLibraryCapabilities}from'./lib/library-capabilities';
import{createCapabilityHost}from'./api/capabilities';
import{createProject,projectNativeFiles,projectFromNativeFiles}from'./lib/project';
import{createEmptyPCB}from'./lib/pcb-layout';
import{readFootprintDrawing}from'./lib/footprint-drawing';
let project;
if(window.componentFixture) project=projectFromNativeFiles(window.componentFixture.native);
else {project=createProject();project.pcb=createEmptyPCB();}
const core=new ProjectCore(project),host=createCapabilityHost({revision:()=>String(core.getSnapshot().revision)});
registerProjectCapabilities(host,core);
window.openpe={connection:async()=>({base:'http://localhost',token:'fixture'})};
registerLibraryCapabilities(host,core);
function Harness(){const snapshot=useSyncExternalStore(listener=>core.subscribe(listener),()=>core.getSnapshot());
const[opened,setOpened]=useState({tab:'symbol',key:0}),[shown,setShown]=useState(true);
const drawingEditor=useRef(null);
const[appearance,setAppearance]=useState(defaultAppearance);
const grid=view=>editorGridSettings(view,appearance,setAppearance);
window.componentDrawing={core,host,save:()=>drawingEditor.current.prepareProjectSave(),open:tab=>{setOpened(old=>({tab,key:old.key+1}));setShown(true);},
state:()=>({project:core.getSnapshot().project,revision:core.getSnapshot().revision,undo:core.getSnapshot().undoDepth}),
native:()=>projectNativeFiles(core.getSnapshot().project).files,
reopened:()=>projectFromNativeFiles(projectNativeFiles(core.getSnapshot().project)),
change:()=>core.execute('project.rename',{name:'External change'}),
changeTarget:()=>{const board=core.getSnapshot().project.pcb,target=board.footprints[0],drawing=readFootprintDrawing(target);
drawing.graphics[0].width=0.23;return core.execute('layout.footprint.draw',{boardId:board.id,footprintId:target.id,name:'Existing',drawing});},
applied:window.componentDrawing?.applied??[]};
return shown?<Editor fileId={window.componentFixture?.fileId} ref={drawingEditor} key={opened.key} project={snapshot.project} schematic={snapshot.project.schematic}
capabilityHost={host} revision={String(snapshot.revision)} initialTab={opened.tab}
onSaveProject={()=>drawingEditor.current.prepareProjectSave()}
gridSettings={{canvas:grid('canvas'),layout:grid('layout'),'3d':grid('3d')}}
onClose={()=>setShown(false)} onApplied={(kind,id)=>{window.componentDrawing.applied.push({kind,id});setShown(false);}}
/>:<button onClick={()=>setShown(true)}>Reopen editor</button>;}
createRoot(document.getElementById('root')).render(<Harness/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outfile: 'test-results/component-drawing-ui.js',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
await mkdir('test-results', { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
checks: try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/', async (route) => {
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><div id="root" style="display:flex;flex-direction:column;width:min(1000px, 100vw);height:min(720px, 100dvh);margin:auto"></div></body></html>',
    });
  });
  const catalogQueries = [];
  let importCompanions = false;
  const companionId = 'NextPCB:CatalogPackage';
  const portablePath = '${KIPRJMOD}/models/' + 'a'.repeat(64) + '.step';
  const libraryPath = 'NextPCB:CatalogPackage.step';
  function footprintDetail(entry, path) {
    return {
      ...entry,
      models: path ? [{ path }] : [],
      pads: ['1', '2'],
      footprint: ['footprint', '"CatalogPackage"', ['layer', '"F.Cu"'],
        ['fp_rect', ['start', '-3', '-1'], ['end', '3', '1'],
          ['stroke', ['width', '0.2'], ['type', 'default']], ['fill', 'none'], ['layer', '"F.SilkS"']],
        ...[-2, 2].map((x, index) => ['pad', JSON.stringify(String(index + 1)), 'smd', 'rect',
          ['at', String(x), '0'], ['size', '1', '1'], ['layers', '"F.Cu"', '"F.Paste"', '"F.Mask"']]),
        ...(path ? [['model', JSON.stringify(path), ['offset', ['xyz', '1.25', '-2', '0.5']],
          ['scale', ['xyz', '1', '1', '1']], ['rotate', ['xyz', '0', '0', '90']]]] : [])],
    };
  }
  await page.route('http://localhost/api/library-package', async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { id: companionId });
    await route.fulfill({ json: footprintDetail({ id: companionId, projectAssets: true }, portablePath) });
  });
  await page.route((url) => url.pathname === '/api/library-model' || url.pathname === '/api/component-model',
    (route) => route.fulfill({
      json: {
        meshes: [{
          attributes: { position: { array: [0, 0, 0, 2, 0, 0, 0, 2, 1] } },
          index: { array: [0, 1, 2] },
        }],
      },
    }));
  await page.route('http://localhost/api/libraries/**', async (route) => {
    const url = new URL(route.request().url());
    const kind = url.pathname.endsWith('/symbols') ? 'symbols' : 'footprints';
    const id = url.searchParams.get('id');
    const library = id?.split(':')[0] || url.searchParams.get('library') || 'Device';
    const categorySource = url.searchParams.get('categories');
    if (categorySource) return route.fulfill({ json: { categories: [] } });
    const name = kind === 'symbols' ? 'CatalogSymbol' : 'CatalogPackage';
    const linked = importCompanions && library === 'NextPCB';
    const identity =
      kind !== 'symbols' || library === 'Device'
        ? name
        : library === 'JLCPCB'
          ? 'C25804'
          : '8475_CatalogSymbol';
    const entry = {
      id: `${library}:${identity}`,
      library,
      name,
      description: 'Drawing catalog fixture',
      keywords: 'drawing',
      ...(kind === 'symbols' && (linked
        ? { footprint: companionId, footprintPreview: '2d-and-3d' }
        : { footprintPreview: 'unavailable' })),
    };
    if (!id) {
      catalogQueries.push({ kind, library });
      const phrase = url.searchParams.get('q')?.toLowerCase();
      const entries = !phrase || name.toLowerCase().includes(phrase) ? [entry] : [];
      const page = { entries, libraries: [library], total: entries.length, nextOffset: null };
      return route.request().headers().accept === 'application/x-ndjson'
        ? route.fulfill({
            contentType: 'application/x-ndjson',
            body: JSON.stringify({ type: 'result', result: page }) + '\n',
          })
        : route.fulfill({ json: page });
    }
    if (kind === 'symbols') {
      return route.fulfill({ json: {
        ...entry,
        units: 1,
        symbol: ['symbol', JSON.stringify(entry.id),
          ['property', '"Reference"', '"U"'],
          ['symbol', '"CatalogSymbol_1_1"',
            ['rectangle', ['start', '-1', '1'], ['end', '1', '-1'],
              ['stroke', ['width', '0.254'], ['type', 'default']], ['fill', ['type', 'none']]],
            ['pin', 'passive', 'line', ['at', '-3.54', '0', '0'], ['length', '2.54'],
              ['name', '"IN"'], ['number', '"1"']],
            ...(linked ? [['pin', 'passive', 'line', ['at', '3.54', '0', '180'], ['length', '2.54'],
              ['name', '"OUT"'], ['number', '"2"']]] : [])]],
      } });
    }
    return route.fulfill({ json: footprintDetail(entry, linked ? libraryPath : undefined) });
  });
  await page.addInitScript(observeGraphicsContexts);
  await page.goto('http://localhost');
  if (modelCad) await (await import('./component-cad-ui.mjs')).loadModelExample(page);
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const drawing = page.getByRole('region', { name: 'Draw component', exact: true });
  const button = (name) => drawing.getByRole('button', { name, exact: true });
  const combo = (name) => drawing.getByRole('combobox', { name, exact: true });
  const listbox = (name) => page.getByRole('listbox', { name, exact: true });
  const selected = (name) => combo(name).getAttribute('aria-description');
  const setupButton = () => button('Import drawing');
  const setupValue = (model = false) => setupButton(model).getAttribute('aria-description');
  const setupDialog = page.getByRole('dialog', {
    name: /^Choose (symbol|footprint|model) source$/,
  });
  const drawingResults = setupDialog.locator('.library-results');
  const drawingSource = (name) => drawingResults.getByRole('button', { name });
  async function checkSetupComposition(model = false) {
    for (const key of ['Enter', ' ']) {
      const consumed = await setupButton(model).evaluate((element, key) => {
        const event = new KeyboardEvent('keydown', {
          key,
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        });
        element.dispatchEvent(event);
        return event.defaultPrevented;
      }, key);
      assert.equal(consumed, true, 'IME cannot open drawing setup.');
    }
    assert.equal(await setupDialog.isVisible(), false);
  }
  async function openSetup(model = false) {
    await setupButton(model).click();
    await setupDialog.waitFor();
  }
  async function setupOption(name, option) {
    const trigger = setupDialog.getByRole('combobox', { name, exact: true });
    await trigger.click();
    const menu = setupDialog.getByRole('listbox', { name, exact: true });
    await menu.waitFor();
    const [field, popup] = await Promise.all([trigger.boundingBox(), menu.boundingBox()]);
    assert.ok(Math.abs(field.width - popup.width) < 2, `${name} matches its field width.`);
    await menu.getByRole('option', { name: option, exact: typeof option === 'string' }).click();
    await menu.waitFor({ state: 'hidden' });
  }
  async function finishSetup(label = 'Continue') {
    await setupDialog.getByRole('button', { name: label, exact: true }).click();
    await setupDialog.waitFor({ state: 'hidden' });
  }
  async function chooseProjectDrawing(source, finish = 'Load drawing') {
    await openSetup();
    await setupOption('Library source', 'Project');
    await drawingSource(source).click();
    await finishSetup(finish);
  }
  async function loadModelFootprint(footprint) {
    await chooseProjectDrawing(footprint, /^(Load drawing|Replace draft)$/);
  }
  const openFootprintFromModel = () => typeTab('Footprint').click();
  const linkedSymbol = drawing.getByRole('status', { name: 'Linked symbol', exact: true });
  async function openMenu(name) {
    const trigger = combo(name);
    await trigger.scrollIntoViewIfNeeded();
    await trigger.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await trigger.click();
    const menu = listbox(name);
    await menu.waitFor();
    return menu;
  }
  async function choose(name, option) {
    const menu = await openMenu(name);
    await menu.getByRole('option', { name: option, exact: typeof option === 'string' }).click();
    await menu.waitFor({ state: 'hidden' });
  }
  async function escapeMenu(name) {
    const trigger = combo(name);
    const previous = await selected(name);
    const menu = await openMenu(name);
    assert.equal(await menu.getByRole('option', { selected: true }).innerText(), previous);
    await trigger.press('ArrowDown');
    await trigger.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await selected(name), previous, `Escape retains the ${name} selection.`);
    assert.equal(await drawing.isVisible(), true);
  }
  const typeTab = (name) => drawing.getByRole('tab', { name, exact: true });
  const activeDrawingTab = (name) => drawing.getByRole('tab', { name, exact: true, selected: true });
  async function checkDrawingTabs() {
    const header = drawing.locator('header.editor-mode-bar');
    const tab = header.getByRole('tab', { selected: true });
    const colors = await tab.evaluate(async (element) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
      return {
        tab: getComputedStyle(element).backgroundColor,
        strip: getComputedStyle(element.closest('header')).backgroundColor,
        surface: getComputedStyle(
          element.closest('section').querySelector('.editor-drawing-region'),
        ).backgroundColor,
      };
    });
    assert.notEqual(colors.tab, colors.strip, 'The selected tab contrasts with its strip.');
    assert.equal(colors.tab, colors.surface, 'The selected tab matches the drawing surface.');
    await assertTabStripDivider(header);
  }
  const drawer = (name) => drawing.getByRole('group', { name, exact: true });
  const visibility = (name) => drawer('Visualization').getByRole('checkbox', { name, exact: true });
  const inspector = drawing
    .getByRole('complementary', { name: 'Drawing properties', exact: true })
    .getByRole('group', { name: 'Properties', exact: true });
  const drawingName = drawing.getByRole('textbox', { name: 'Component name', exact: true });
  const placement = drawing
    .locator('details')
    .filter({ has: page.locator('summary[aria-label="Placement"]') });
  const canvas = drawing.locator('svg[aria-label$="drawing canvas"]');
  const objects = (kind) => canvas.locator(`[data-drawing-kind="${kind}"]`);
  const viewBox = () => canvas.getAttribute('viewBox');
  const state = () => page.evaluate(() => window.componentDrawing.state());
  const canvasRects = new Map();
  async function assertGeometryGroup(labels, { stacked = false, unitsBelow = false } = {}) {
    const properties = drawing.getByRole('complementary').getByRole('group', { name: 'Properties', exact: true });
    const { fields, dockWidth } = await properties.getByLabel(labels[0], { exact: true }).evaluate((input) => {
      const fields = [...input.closest('.layout-property-grid').querySelectorAll('input')].map((control) => {
        const quantity = control.closest('.quantity-input');
        const { x, y, width } = quantity.getBoundingClientRect();
        return {
          label: control.getAttribute('aria-label'),
          x,
          y,
          width,
          unitsBelow: getComputedStyle(quantity).flexDirection === 'column',
        };
      });
      return { fields, dockWidth: input.closest('aside').clientWidth };
    });
    assert.deepEqual(fields.map((field) => field.label), labels);
    const first = fields[0];
    for (const [index, field] of fields.slice(1).entries()) {
      assert.ok(Math.abs(field.width - first.width) <= 1, `${field.label} uses an equal column.`);
      if (stacked) {
        assert.ok(
          Math.abs(field.x - first.x) <= 1 && field.y > fields[index].y,
          `${field.label} stacks at ${dockWidth}px.`,
        );
      } else {
        assert.ok(Math.abs(field.y - first.y) <= 1 && field.x > fields[index].x);
      }
    }
    if (unitsBelow) assert.ok(fields.every((field) => field.unitsBelow));
  }
  async function compareCanvas(surface, tab, hasSelection) {
    assert.match(await drawingName.getAttribute('placeholder'), /^Comp[1-9]\d*$/);
    assert.equal(await drawingName.getAttribute('aria-description'), null);
    assert.equal(await button('Drawing').count(), 0);
    assert.equal(await button('Model setup').count(), 0);
    assert.equal(await combo('Schematic component').count(), 0);
    assert.equal(
      await drawing.getByRole('group', { name: 'Drawing view', exact: true }).count(),
      0,
      `${tab} has no floating zoom toolbar.`,
    );
    assert.equal(
      await drawing.getByRole('button', { name: /^Delete (selected|solid)$/ }).count(),
      0,
      `${tab} uses the Delete key for drawing deletion.`,
    );
    assert.equal(await button('Select').count(), 0, `${tab} uses selection as the idle tool.`);
    assert.equal(await combo('Selected drawing object').count(), 0);
    const original = page.viewportSize();
    for (const [width, height, size] of [
      [540, 760, ''],
      [820, 880, 'extra-large'],
      [original.width, original.height, ''],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((value) => {
        if (value) document.documentElement.dataset.textSize = value;
        else delete document.documentElement.dataset.textSize;
      }, size);
      await measureCanvas(surface, tab, hasSelection, width);
      await assertSettingsRows();
      if (hasSelection) {
        const labels = {
          Symbol: ['Pin X', 'Pin Y'],
          Footprint: ['Center X', 'Center Y'],
          Model: ['Center X', 'Center Y', 'Center Z'],
        }[tab];
        await assertGeometryGroup(labels, {
          stacked: width === 540 && tab !== 'Model',
          unitsBelow: width === 540 && tab === 'Model',
        });
      }
    }
  }
  async function assertSettingsRows() {
    const position = await drawingName.evaluate((input) => {
      const row = input.parentElement;
      const bounds = row.getBoundingClientRect();
      const actions = row.parentElement;
      const newButton = actions.querySelector('[aria-label="New drawing"]');
      const group = actions.getBoundingClientRect();
      const dock = actions.closest('section').querySelector('aside.drawing-properties').getBoundingClientRect();
      const name = input.getBoundingClientRect();
      return {
        inHeader: actions.matches('header .editor-mode-actions'),
        afterNew: Math.abs(bounds.left - newButton.getBoundingClientRect().right - 8) < 0.5,
        plainNew: getComputedStyle(newButton).borderTopWidth === '0px' &&
          !!newButton.querySelector('svg.lucide-plus'),
        newTooltip: newButton.title === 'New component',
        dockWidth: Math.abs(group.width - dock.width) <= 1,
        dockEdge: Math.abs(group.x - dock.x) <= 1,
        suffixFree: !input.nextElementSibling,
        fitsWidth: name.right <= bounds.right && name.width > 0,
      };
    });
    assert.ok(Object.values(position).every(Boolean), JSON.stringify(position));
  }
  async function measureCanvas(surface, tab, hasSelection, width) {
    await surface.waitFor();
    const rect = await surface.evaluate(async (element) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    });
    const mode = width + ' ' + (hasSelection ? 'selected' : 'unselected');
    const undo = await button('Undo drawing').boundingBox();
    rect.undoY = undo.y;
    if (!hasSelection && width >= 820) rect.propertiesY = (await button('Properties').boundingBox()).y;
    if (width >= 820) {
      const { height, projectHeight } = await drawing.locator('[data-drawing-toolbar]').evaluate((node) => ({
        height: node.getBoundingClientRect().height,
        projectHeight: Number.parseFloat(getComputedStyle(node).getPropertyValue('--editor-dock-header-height')),
      }));
      assert.equal(height, projectHeight, `${tab} uses the Project toolbar height.`);
    }
    assert.equal(await drawing.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    assert.ok(rect.width > 0 && rect.height > 0);
    assert.equal(await drawing.locator('select').count(), 0, `${tab} uses shared selectors.`);
    assert.equal(await drawing.getByRole('complementary').count(), 1);
    assert.deepEqual(
      await drawing.getByRole('complementary').locator('.editor-display-disclosure').allTextContents(),
      ['Properties', 'Visualization'],
    );
    if (tab === 'Symbol') canvasRects.set(mode, rect);
    else {
      const expected = canvasRects.get(mode);
      for (const key of Object.keys(rect))
        assert.ok(
          Math.abs(rect[key] - expected[key]) < 0.5,
          `${tab} ${mode} canvas ${key} (${rect[key]}) matches Symbol (${expected[key]}).`,
        );
    }
  }
  async function checkModelZoom(preview) {
    const rect = await preview.boundingBox();
    // Sample the model and grid clear of the orientation buttons.
    const clip = {
      x: rect.x + rect.width * 0.15,
      y: rect.y + rect.height * 0.15,
      width: rect.width * 0.7,
      height: rect.height * 0.7,
    };
    const pixels = async () =>
      sharp(await page.screenshot({ clip }))
        .resize(96, 96)
        .greyscale()
        .raw()
        .toBuffer();
    await preview.press('Home');
    const fitted = await pixels();
    const change = (image) =>
      image.reduce((total, value, i) => total + Math.abs(value - fitted[i]), 0) / image.length;
    await preview.dispatchEvent('keydown', { key: '=', keyCode: 229, isComposing: true });
    assert.ok(change(await pixels()) < 0.1, 'IME input leaves the model view unchanged.');
    await preview.press('=');
    const zoomed = change(await pixels());
    assert.ok(zoomed > 1, '3D zoom in changes the rendered geometry.');
    await preview.press('-');
    assert.ok(change(await pixels()) < zoomed * 0.1, '3D zoom out restores the original scale.');
    await preview.dispatchEvent('wheel', {
      clientX: rect.x + rect.width / 2,
      clientY: rect.y + rect.height / 2,
      deltaY: -240,
      bubbles: true,
      cancelable: true,
    });
    assert.ok(change(await pixels()) > 1, 'Wheel zoom changes the rendered model.');
    await preview.press('Space');
    assert.ok(change(await pixels()) < zoomed * 0.1, 'Fit returns to the original 3D view.');
  }
  const open = async (tab) => {
    await page.evaluate((tab) => window.componentDrawing.open(tab), tab);
    await drawing.waitFor();
  };
  const leaveDrawing = () => button('Toggle right sidebar').press('Escape');
  const reopen = async (tab) => {
    await leaveDrawing();
    await drawing.waitFor({ state: 'hidden' });
    await open(tab);
  };
  async function screenPoint(x, y) {
    return canvas.evaluate(
      (svg, point) => {
        const target = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM());
        return { x: target.x, y: target.y };
      },
      { x, y },
    );
  }
  async function clickDrawing(x, y) {
    const coordinate = await screenPoint(x, y);
    await page.mouse.click(coordinate.x, coordinate.y);
  }
  async function dragDrawing(from, to) {
    const start = await screenPoint(...from),
      end = await screenPoint(...to);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
  }
  async function panDrawing(mouseButton = 'middle') {
    const box = await canvas.boundingBox();
    const start = { x: box.x + box.width * 0.45, y: box.y + box.height * 0.45 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down({ button: mouseButton });
    await page.mouse.move(start.x + 45, start.y + 25, { steps: 5 });
    await page.mouse.up({ button: mouseButton });
    // Let React commit the final pointer move before sampling the camera.
    await canvas.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }
  async function wheelZoom(deltaY) {
    const bounds = await canvas.boundingBox();
    await canvas.dispatchEvent('wheel', {
      deltaY,
      clientX: bounds.x + bounds.width * 0.6,
      clientY: bounds.y + bounds.height * 0.4,
    });
  }
  async function assertZoomScale(action, factor, label) {
    const before = (await viewBox()).split(' ').map(Number);
    await action();
    await canvas.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    const after = (await viewBox()).split(' ').map(Number);
    assert.ok(Math.abs(after[2] / before[2] - factor) < 0.000001, label);
    if (factor === 1) assert.deepEqual(after, before, `${label}: no camera drift at the limit.`);
  }
  async function assertViewport(label) {
    await waitForAsync(page, () => {
      const svg = document.querySelector('svg[aria-label$="drawing canvas"]');
      const box = svg.getBoundingClientRect(),
        [x, y, width, height] = svg.getAttribute('viewBox').trim().split(/\s+/).map(Number),
        view = { x, y, width, height };
      return (
        box.width > 0 &&
        box.height > 0 &&
        Math.abs(view.width / view.height - box.width / box.height) < 0.001
      );
    });
    const metrics = await canvas.evaluate((svg) => {
      const box = svg.getBoundingClientRect(),
        [x, y, width, height] = svg.getAttribute('viewBox').trim().split(/\s+/).map(Number),
        view = { x, y, width, height };
      const matrix = svg.getScreenCTM();
      const project = (x, y) => {
        const point = new DOMPoint(x, y).matrixTransform(matrix);
        return { x: point.x, y: point.y };
      };
      const background = svg.querySelector('[data-drawing-background]');
      const pattern = svg.querySelector('[data-drawing-grid]');
      const dot = pattern.querySelector('circle');
      const origin = svg.querySelector('[data-drawing-origin]');
      const backgroundBox = background.getBBox();
      const scale = Math.hypot(matrix.a, matrix.b);
      const axisStart = origin.getPointAtLength(0);
      // Stay on the horizontal subpath: browser path-length rounding can make
      // the exact join sample jump to the next Move's vertical-axis origin.
      const axisRight = origin.getPointAtLength(view.width * (1 - 0.00001));
      const axisBottom = origin.getPointAtLength(origin.getTotalLength());
      return {
        viewport: { x: box.x, y: box.y, width: box.width, height: box.height },
        view: { x: view.x, y: view.y, width: view.width, height: view.height },
        scaleX: scale,
        scaleY: Math.hypot(matrix.c, matrix.d),
        topLeft: project(view.x, view.y),
        bottomRight: project(view.x + view.width, view.y + view.height),
        backgroundTopLeft: project(backgroundBox.x, backgroundBox.y),
        backgroundBottomRight: project(
          backgroundBox.x + backgroundBox.width,
          backgroundBox.y + backgroundBox.height,
        ),
        axisStart: project(axisStart.x, axisStart.y),
        axisRight: project(axisRight.x, axisRight.y),
        axisBottom: project(axisBottom.x, axisBottom.y),
        axisLength: origin.getTotalLength(),
        axisStroke: Number(getComputedStyle(origin).strokeWidth.replace('px', '')),
        axisEffect: getComputedStyle(origin).vectorEffect,
        grid: {
          spacing: pattern.width.baseVal.value,
          pixels: pattern.width.baseVal.value * scale,
          radiusPixels: dot.r.baseVal.value * scale,
          radius: dot.r.baseVal.value,
          x: pattern.x.baseVal.value,
          y: pattern.y.baseVal.value,
          cx: dot.cx.baseVal.value,
          cy: dot.cy.baseVal.value,
          height: pattern.height.baseVal.value,
        },
      };
    });
    const near = (actual, expected, message, tolerance = 0.1) =>
      assert.ok(
        Math.abs(actual - expected) <= tolerance,
        `${label}: ${message} (${actual} versus ${expected})`,
      );
    const { viewport, view, grid } = metrics;
    near(metrics.scaleX, metrics.scaleY, 'world X/Y have the same scale', 0.000001);
    for (const point of [metrics.topLeft, metrics.backgroundTopLeft]) {
      near(point.x, viewport.x, 'drawing/grid reaches the left edge');
      near(point.y, viewport.y, 'drawing/grid reaches the top edge');
    }
    for (const point of [metrics.bottomRight, metrics.backgroundBottomRight]) {
      near(point.x, viewport.x + viewport.width, 'drawing/grid reaches the right edge');
      near(point.y, viewport.y + viewport.height, 'drawing/grid reaches the bottom edge');
    }
    near(metrics.axisStart.x, viewport.x, 'horizontal origin axis starts at the viewport edge');
    near(
      metrics.axisRight.x,
      viewport.x + viewport.width,
      'horizontal origin axis ends at the viewport edge',
    );
    near(
      metrics.axisBottom.y,
      viewport.y + viewport.height,
      'vertical origin axis ends at the viewport edge',
    );
    near(
      metrics.axisLength,
      view.width + view.height,
      'origin axes cover both viewport spans',
      (view.width + view.height) * 0.000001,
    );
    assert.equal(
      metrics.axisEffect,
      'non-scaling-stroke',
      `${label}: origin strokes stay in screen pixels`,
    );
    near(metrics.axisStroke, 1, 'origin stroke stays one pixel');
    assert.ok(
      grid.radiusPixels > 0 && grid.radiusPixels <= 0.81,
      `${label}: bounded grid dots (${grid.radiusPixels}px)`,
    );
    assert.ok(
      grid.pixels >= 5.99,
      `${label}: zooming out thins displayed grid dots (${grid.pixels}px)`,
    );
    assert.ok(
      grid.cx > grid.radius &&
        grid.cy > grid.radius &&
        grid.cx + grid.radius < grid.spacing &&
        grid.cy + grid.radius < grid.height,
      `${label}: dots stay inside pattern cells instead of being clipped into quarter circles`,
    );
    near(grid.x + grid.cx, 0, 'grid remains anchored to world X = 0', 0.000001);
    near(grid.y + grid.cy, 0, 'grid remains anchored to world Y = 0', 0.000001);
    return metrics;
  }
  const apply = async () => {
    await button('Place drawing').click();
    await drawing.waitFor({ state: 'hidden' });
  };
  const saveDrawing = async () => {
    await page.evaluate(() => window.componentDrawing.save());
    await page.waitForFunction(() =>
      document.querySelector('section[aria-label="Draw component"]')?.getAttribute('aria-busy') === 'false',
    );
  };
  await drawing.waitFor();
  const initialState = await state();
  if (modelCad) {
    await (
      await import('./component-cad-ui.mjs')
    ).verifyComponentCad({
      page,
      drawing,
      button,
      combo,
      selected,
      typeTab,
      choose,
      drawingName,
      loadModelFootprint,
      clickDrawing,
      open,
      apply,
      state,
      initialState,
      errors,
    });
    await verifyGraphicsContexts(page);
    break checks;
  }
  assert.equal(await drawing.locator('header').getByRole('tab').count(), 3);
  await activeDrawingTab('Symbol').waitFor();
  const drawingActions = async () => {
    assert.equal(await button('Reset drawing').count(), 0);
    assert.equal(await button('Cancel').count(), 0);
    const header = drawing.locator('header.editor-mode-bar');
    const apply = header.getByRole('button', { name: 'Place drawing', exact: true });
    await assertIconAction(apply, 'Place drawing', { icons: [19] });
    assert.equal(await apply.locator('.lucide-place-drawing').count(), 1);
    await assertIconAction(button('Save project'), 'Save project', { icons: [17] });
    await assertIconAction(button('New drawing'), 'New drawing', { title: 'New component', icons: [17] });
    assert.deepEqual(
      await header.locator('.editor-mode-actions button').evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')),
      ),
      ['New drawing', 'Save project', 'Place drawing', 'Toggle right sidebar'],
    );
    const actions = await header.locator('.editor-mode-actions > .tool-button').evaluateAll(
      (buttons) => buttons.map((button) => {
        const { width, height, top, left, right } = button.getBoundingClientRect();
        return { width, height, top, left, right };
      }),
    );
    for (const [index, action] of actions.entries()) {
      assert.deepEqual([action.width, action.height, action.top], [30, 30, actions[0].top]);
      if (index > 1) assert.equal(action.left - actions[index - 1].right, 4);
    }
  };
  await drawingActions();
  await assertIconAction(setupButton(), 'Import drawing', { icons: [17] });
  assert.equal(await setupButton().locator('.lucide-import-drawing').count(), 1);
  await assertIconAction(button('Pin'), 'Pin', { icons: [17] });
  assert.equal(await button('Pin').locator('.lucide-symbol-pin').count(), 1);
  for (const name of ['Rectangle', 'Circle', 'Line', 'Pin']) {
    assert.equal((await button(name).textContent()).trim(), '');
    assert.equal(
      await button(name).getAttribute('title'),
      name,
      `${name} remains identifiable on hover.`,
    );
  }
  assert.ok(await inspector.getByText('Select an object to view its properties.').isVisible());
  assert.equal(await placement.count(), 0, 'Placement is not a prerequisite for drawing.');
  assert.equal(await drawing.getByLabel('Placement X', { exact: true }).isVisible(), false);
  const initialNative = await page.evaluate(() => window.componentDrawing.native());
  const wideViewport = await assertViewport('Wide empty canvas');
  await compareCanvas(canvas, 'Symbol', false);
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp1');
  assert.equal(await drawingName.inputValue(), '');
  const drawingTools = drawing.getByRole('group', { name: 'Drawing tools', exact: true });
  assert.equal(
    await drawingTools.getByRole('button').first().getAttribute('aria-label'),
    'Import drawing',
  );
  assert.equal(await setupValue(), 'Blank drawing');
  await checkSetupComposition();
  await openSetup();
  const setupWindow = await setupDialog.boundingBox();
  const setupDimensions = ({ width, height }) => ({ width, height });
  await page.keyboard.press('Escape');
  await setupDialog.waitFor({ state: 'hidden' });
  assert.equal(await setupButton().evaluate((node) => node === document.activeElement), true);
  await typeTab('Footprint').click();
  assert.equal(
    await drawingTools.getByRole('button').first().getAttribute('aria-label'),
    'Import drawing',
  );
  await openSetup();
  assert.deepEqual(setupDimensions(await setupDialog.boundingBox()), setupDimensions(setupWindow));
  await finishSetup('Cancel');
  await typeTab('Symbol').click();
  assert.ok(wideViewport.viewport.width > wideViewport.viewport.height);
  await panDrawing('right');
  await assertViewport('Panned empty canvas');
  const frame = page.locator('#root');
  const originalFrameStyle = await frame.getAttribute('style');
  for (let index = 0; index < 16; index++) await canvas.press('=');
  await assertViewport('Maximum zoom in');
  await frame.evaluate((element) => {
    element.style.height = '500px';
  });
  const shrunkViewport = await assertViewport('Shrunk canvas beyond the zoom-in limit');
  assert.ok(Math.min(shrunkViewport.view.width, shrunkViewport.view.height) / 2 < 1);
  await assertZoomScale(
    () => canvas.press('='),
    1,
    'Zoom in does not reverse after shrinking at the limit',
  );
  await assertZoomScale(
    () => wheelZoom(-100),
    1,
    'Wheel zoom in does not reverse after shrinking at the limit',
  );
  await assertZoomScale(
    () => canvas.press('-'),
    1.5,
    'Zoom out remains smooth below the normal lower extent limit',
  );
  await assertZoomScale(
    () => wheelZoom(100),
    Math.exp(0.2),
    'Wheel zoom out remains smooth below the normal lower extent limit',
  );
  for (let index = 0; index < 64; index++) await canvas.press('-');
  await assertViewport('Maximum zoom out');
  await frame.evaluate((element, style) => {
    if (style === null) element.removeAttribute('style');
    else element.setAttribute('style', style);
  }, originalFrameStyle);
  const enlargedViewport = await assertViewport('Enlarged canvas beyond the zoom-out limit');
  assert.ok(Math.min(enlargedViewport.view.width, enlargedViewport.view.height) / 2 > 100000);
  await assertZoomScale(
    () => canvas.press('-'),
    1,
    'Zoom out does not reverse after enlarging at the limit',
  );
  await assertZoomScale(
    () => wheelZoom(100),
    1,
    'Wheel zoom out does not reverse after enlarging at the limit',
  );
  await assertZoomScale(
    () => canvas.press('='),
    1 / 1.5,
    'Zoom in remains smooth above the normal upper extent limit',
  );
  await assertZoomScale(
    () => wheelZoom(-100),
    Math.exp(-0.2),
    'Wheel zoom in remains smooth above the normal upper extent limit',
  );
  await canvas.press('Home');
  await checkDrawingTabs();
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await page.locator('html').evaluate((element) => element.setAttribute('data-theme', 'dark'));
  await checkDrawingTabs();
  for (let index = 0; index < 3; index++) await canvas.press('=');
  await panDrawing('right');
  await assertViewport('Dark zoomed and panned canvas');
  await drawing.screenshot({ path: 'test-results/component-drawing-dark-zoom-ui.png' });
  await page.locator('html').evaluate((element, theme) => {
    if (theme === null) element.removeAttribute('data-theme');
    else element.setAttribute('data-theme', theme);
  }, originalTheme);
  await canvas.press('Home');
  await frame.evaluate((element) => {
    element.style.width = '420px';
    element.style.height = '900px';
  });
  const portraitViewport = await assertViewport('Portrait empty canvas');
  assert.ok(portraitViewport.viewport.height > portraitViewport.viewport.width);
  await checkDrawingTabs();
  await panDrawing();
  await assertViewport('Panned portrait canvas');
  await drawing.screenshot({ path: 'test-results/component-drawing-portrait-ui.png' });
  await frame.evaluate((element, style) => {
    if (style === null) element.removeAttribute('style');
    else element.setAttribute('style', style);
  }, originalFrameStyle);
  await canvas.press('Home');
  await assertViewport('Restored wide canvas');
  assert.deepEqual(await state(), initialState, 'Zoom, pan and resize never change Core.');
  assert.deepEqual(
    await page.evaluate(() => window.componentDrawing.native()),
    initialNative,
    'Viewport changes preserve native bytes.',
  );
  await drawing.screenshot({ path: 'test-results/component-drawing-empty-ui.png' });
  await typeTab('Symbol').focus();
  await typeTab('Symbol').press('ArrowRight');
  assert.equal(await typeTab('Footprint').getAttribute('aria-selected'), 'true');
  await typeTab('Footprint').press('ArrowRight');
  assert.equal(await typeTab('Model').getAttribute('aria-selected'), 'true');
  await drawing.locator('canvas[aria-label="3D model preview"]').waitFor();
  await drawing.screenshot({ path: 'test-results/component-drawing-new-model.png' });
  await checkSetupComposition(true);
  await openSetup(true);
  assert.deepEqual(setupDimensions(await setupDialog.boundingBox()), setupDimensions(setupWindow));
  await finishSetup('Cancel');
  assert.equal(await button('Estimate contacts from pads').isDisabled(), true);
  await button('Add box').click();
  await button('Duplicate solid').click();
  assert.equal(await selected('Selected solid'), 'Box 2');
  await choose('Selected solid', 'Select solid');
  await choose('Selected solid', 'Box 2');
  await button('Undo drawing').click();
  await button('Mirror X').click();
  await button('Seat on Z = 0').click();
  assert.equal(await button('Place drawing').isDisabled(), true);
  await openFootprintFromModel();
  await typeTab('Footprint').press('ArrowRight');
  assert.equal(await selected('Selected solid'), 'Box');
  await reopen('step');
  assert.deepEqual(await state(), initialState);
  await typeTab('Model').press('ArrowRight');
  assert.equal(await typeTab('Symbol').getAttribute('aria-selected'), 'true');
  await typeTab('Symbol').press('End');
  assert.equal(await typeTab('Model').getAttribute('aria-selected'), 'true');
  await typeTab('Model').press('Home');
  assert.equal(await typeTab('Symbol').getAttribute('aria-selected'), 'true');
  const tabImeConsumed = await typeTab('Symbol').evaluate((element) => {
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      keyCode: 229,
      which: 229,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(tabImeConsumed, true);
  assert.equal(
    await activeDrawingTab('Symbol').isVisible(),
    true,
    'IME cannot switch drawing types.',
  );
  assert.deepEqual(await state(), initialState, 'Type navigation never changes Core.');
  assert.equal(await button('Place drawing').isDisabled(), true, 'Empty drawings cannot apply.');
  await panDrawing('right');
  const beforeInspector = await assertViewport('Off-center canvas before selection');
  await button('Rectangle').click();
  await dragDrawing([-5.08, -3.81], [5.08, 3.81]);
  assert.equal(await objects('graphic').count(), 1, 'Dragging creates one shape.');
  assert.equal(await inspector.isVisible(), true, 'An accepted selection opens its properties.');
  const afterInspector = await assertViewport('Selected drawing with inspector');
  assert.ok(
    Math.abs(beforeInspector.scaleX - afterInspector.scaleX) < 0.000001,
    'Opening properties preserves the drawing scale.',
  );
  for (const [offset, size] of [
    ['x', 'width'],
    ['y', 'height'],
  ]) {
    assert.ok(
      Math.abs(
        beforeInspector.view[offset] +
          beforeInspector.view[size] / 2 -
          (afterInspector.view[offset] + afterInspector.view[size] / 2),
      ) < 0.000001,
      `Opening properties preserves the off-center ${offset} camera position.`,
    );
  }
  assert.equal(
    await placement.count(),
    1,
    'New drawings expose optional placement after geometry exists.',
  );
  assert.equal(await drawing.getByLabel('Placement X', { exact: true }).isVisible(), false);
  await assertIconAction(placement.locator('summary'), 'Placement');
  assert.equal(await placement.locator('.lucide-placement-origin').count(), 1);
  await placement.locator('summary').click();
  const placementX = drawing.getByLabel('Placement X', { exact: true });
  await placementX.fill('-');
  assert.equal(
    await button('Place drawing').isDisabled(),
    true,
    'Invalid optional placement remains retryable.',
  );
  await placement.locator('summary').click();
  await placementX.waitFor({ state: 'visible' });
  assert.equal(await placementX.inputValue(), '-', 'Invalid placement cannot be hidden.');
  await placementX.dispatchEvent('compositionstart');
  await placementX.dispatchEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
    bubbles: true,
  });
  assert.equal(await drawing.isVisible(), true, 'Footer composition cannot apply the draft.');
  assert.deepEqual(await state(), initialState);
  await placementX.dispatchEvent('compositionend');
  await placementX.press('Escape');
  assert.equal(Number(await placementX.inputValue()), 50);
  await placement.locator('summary').focus();
  await placement.locator('summary').press('Escape');
  assert.equal(await placementX.isVisible(), false, 'Escape closes optional placement first.');
  assert.equal(await drawing.isVisible(), true);
  assert.equal(await button('Place drawing').isEnabled(), true, 'Drag release leaves no anchor.');
  await canvas.press('Control+z');
  assert.equal(await objects('graphic').count(), 0);
  assert.equal(await typeTab('Footprint').isEnabled(), true, 'Undo to the baseline unlocks tabs.');
  assert.ok(await inspector.getByText('Select an object to view its properties.').isVisible());
  assert.equal(await placement.count(), 0, 'Undo to empty hides optional placement.');
  assert.equal(await setupButton().isEnabled(), true);
  await canvas.press('Control+y');
  assert.equal(await objects('graphic').count(), 1);
  await button('Undo drawing').click();
  await canvas.focus();
  await canvas.press('Control+Shift+z');
  assert.equal(await objects('graphic').count(), 1);
  await reopen('symbol');
  assert.equal(await objects('graphic').count(), 0);
  assert.equal(await button('Redo drawing').isDisabled(), true);
  const draftName = drawingName;
  await draftName.fill('Unsaved name');
  assert.equal(await draftName.inputValue(), 'Unsaved name');
  await button('Properties').click();
  assert.equal(await button('Properties').getAttribute('aria-expanded'), 'false');
  assert.equal(await draftName.inputValue(), 'Unsaved name');
  await assertSettingsRows();
  await button('Properties').click();
  const toggleProperties = button('Toggle right sidebar');
  await toggleProperties.click();
  assert.equal(await inspector.count(), 0);
  assert.equal(await drawingName.isVisible(), true);
  await setupButton().press('Enter');
  await setupDialog.waitFor();
  await page.keyboard.press('Escape');
  await setupDialog.waitFor({ state: 'hidden' });
  assert.equal(await setupButton().evaluate((node) => node === document.activeElement), true);
  await toggleProperties.click();
  assert.equal(await draftName.inputValue(), 'Unsaved name');
  assert.equal(await typeTab('Footprint').isEnabled(), true);
  await typeTab('Footprint').click();
  assert.equal(await activeDrawingTab('Footprint').isVisible(), true);
  await typeTab('Symbol').click();
  assert.equal(await draftName.inputValue(), 'Unsaved name', 'Keyboard tabs retain an unapplied draft.');
  await reopen('symbol');
  assert.equal(await typeTab('Footprint').isEnabled(), true);

  await button('Line').click();
  await clickDrawing(-5.08, 0);
  assert.equal(await button('Undo drawing').isEnabled(), true, 'First click starts a stroke.');
  await canvas.press('Escape');
  assert.equal(await button('Line').getAttribute('aria-pressed'), 'true');
  assert.equal(await objects('graphic').count(), 0);
  await canvas.press('Escape');
  assert.equal(await button('Line').getAttribute('aria-pressed'), 'false');
  assert.equal(
    await drawing.isVisible(),
    true,
    'Escape cancels the tool before closing the editor.',
  );
  const repeatEscapeConsumed = await canvas.evaluate((element) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(repeatEscapeConsumed, true, 'Held Escape cannot close the drawing editor.');
  assert.equal(await drawing.isVisible(), true);
  await button('Circle').click();
  await dragDrawing([0, 0], [3.81, 0]);
  assert.equal(await objects('graphic').count(), 1);
  assert.equal(Number(await drawing.getByLabel('Radius', { exact: true }).inputValue()), 3.81);
  await canvas.dispatchEvent('keydown', { key: 'Delete', keyCode: 229, isComposing: true });
  assert.equal(await objects('graphic').count(), 1);
  await canvas.press('Delete');
  assert.equal(await objects('graphic').count(), 0);
  assert.equal(
    await typeTab('Footprint').isEnabled(),
    true,
    'Deleting back to the baseline is clean.',
  );
  await dragDrawing([0, 0], [3.81, 0]);
  await drawing.getByLabel('Radius', { exact: true }).fill('1e308');
  await drawing.getByLabel('Center X', { exact: true }).fill('1e308');
  const beforeOverflowFit = await viewBox();
  await canvas.press('Home');
  await drawing.getByRole('alert').filter({ hasText: 'The drawing is too large to fit' }).waitFor();
  assert.equal(
    await viewBox(),
    beforeOverflowFit,
    'Overflowing Fit retains the previous viewport.',
  );
  assert.ok((await viewBox()).split(' ').map(Number).every(Number.isFinite));
  assert.equal(Number(await drawing.getByLabel('Radius', { exact: true }).inputValue()), 1e308);
  assert.equal(Number(await drawing.getByLabel('Center X', { exact: true }).inputValue()), 1e308);
  assert.equal(await drawing.getByLabel('Radius', { exact: true }).isEditable(), true);
  await reopen('symbol');
  assert.equal(await objects('graphic').count(), 0);
  assert.equal(
    await drawing.getByRole('alert').count(),
    0,
    'A new draft has no previous Fit error.',
  );
  assert.equal(await typeTab('Footprint').isEnabled(), true);
  await button('Line').click();
  const cancelledStart = await screenPoint(-5.08, 0),
    cancelledEnd = await screenPoint(5.08, 0);
  await page.mouse.move(cancelledStart.x, cancelledStart.y);
  await page.mouse.down();
  await page.mouse.move(cancelledEnd.x, cancelledEnd.y, { steps: 4 });
  await canvas.press('Escape');
  await page.mouse.up();
  assert.equal(await objects('graphic').count(), 0, 'Releasing an escaped drag cannot commit it.');
  assert.equal(await button('Place drawing').isDisabled(), true);
  await canvas.press('Escape');
  assert.equal(
    await button('Line').getAttribute('aria-pressed'),
    'false',
    'Escaped drag leaves no new anchor.',
  );
  assert.deepEqual(await state(), initialState, 'Local drawing history never changes Core.');

  await button('Line').click();
  const resizedStart = await screenPoint(-5.08, 0),
    resizedEnd = await screenPoint(5.08, 0);
  await page.mouse.move(resizedStart.x, resizedStart.y);
  await page.mouse.down();
  await page.mouse.move(resizedEnd.x, resizedEnd.y, { steps: 4 });
  await frame.evaluate((element) => {
    element.style.width = '900px';
  });
  await assertViewport('Resize during a held drawing gesture');
  await page.mouse.up();
  assert.equal(await objects('graphic').count(), 0, 'Resize cancels a held drawing gesture.');
  assert.equal(await button('Place drawing').isDisabled(), true);
  assert.equal(await button('Undo drawing').isDisabled(), true, 'Resize creates no history entry.');
  await frame.evaluate((element, style) => {
    if (style === null) element.removeAttribute('style');
    else element.setAttribute('style', style);
  }, originalFrameStyle);
  await assertViewport('Restored canvas after a cancelled drawing gesture');

  await drawingName.fill('UICustom');
  await button('Rectangle').click();
  await dragDrawing([-5.08, -3.81], [5.08, 3.81]);
  await button('Rectangle').click();
  await clickDrawing(0, -3.81);
  const rectangleStartX = inspector.getByLabel('Start X', { exact: true });
  assert.equal(await rectangleStartX.isEditable(), true);
  assert.equal(Number(await rectangleStartX.inputValue()), -5.08);
  await assertGeometryGroup(['Start X', 'Start Y']);
  await assertGeometryGroup(['End X', 'End Y']);
  assert.equal(await combo('Selected drawing object').count(), 0);
  await button('Pin').click();
  await clickDrawing(-7.62, 0);
  await clickDrawing(7.62, 0);
  await compareCanvas(canvas, 'Symbol', true);
  await visibility('Pin numbers').uncheck();
  assert.equal(await canvas.locator('[data-drawing-pin-number]').count(), 0);
  assert.equal(await objects('pin').count(), 2);
  await visibility('Pin numbers').check();
  await visibility('Pins').uncheck();
  assert.equal(await inspector.getByLabel('Pin number').count(), 0);
  await button('Pin').click();
  assert.equal(await button('Pin').getAttribute('aria-pressed'), 'false');
  await clickDrawing(7.62, 0);
  assert.equal(await inspector.getByLabel('Pin number').count(), 0);
  assert.equal(await objects('pin').count(), 0, 'Hidden pins cannot be selected.');
  await visibility('Pins').check();
  await clickDrawing(7.62, 0);
  await visibility('Pins').press('Escape');
  assert.equal(await button('Visualization').getAttribute('aria-expanded'), 'false');
  assert.equal(await inspector.getByLabel('Pin number').inputValue(), '2');
  assert.equal(await objects('pin').last().locator('[data-drawing-pin-number]').getAttribute('fill'), 'var(--schematic-pin-number)');
  assert.equal(await objects('pin').last().locator('[data-drawing-pin-name]').getAttribute('fill'), 'var(--schematic-pin-name)');
  assert.equal(await inspector.getByRole('button', { name: 'Rotate 90°', exact: true }).count(), 1);
  assert.equal(await inspector.getByRole('button', { name: 'Duplicate', exact: true }).count(), 0);
  await button('Visualization').click();
  await choose('Pin shape', 'Inverted clock');
  assert.equal(await objects('pin').last().locator('path').count(), 1);
  await button('Rotate 90°').click();
  assert.equal(await selected('Pin direction (°)'), '90°');
  await canvas.press('ArrowUp');
  assert.equal(Number(await drawing.getByLabel('Pin Y', { exact: true }).inputValue()), -1.27);
  await canvas.dispatchEvent('keydown', { key: 'r', keyCode: 229, isComposing: true });
  assert.equal(await selected('Pin direction (°)'), '90°');
  await inspector.getByRole('heading', { name: 'Linear array', exact: true }).waitFor();
  const copyCount = inspector.getByLabel('Copies', { exact: true });
  await copyCount.fill('1.5');
  assert.equal(await button('Add copies').isDisabled(), true);
  await copyCount.fill('3');
  await button('Add copies').click();
  assert.equal(await objects('pin').count(), 5);
  assert.equal(await inspector.getByLabel('Pin number').inputValue(), '5');
  assert.equal(Number(await inspector.getByLabel('Pin Y', { exact: true }).inputValue()), 6.35);
  await canvas.press('Control+z');
  assert.equal(await objects('pin').count(), 2, 'All copies share one local undo step.');
  for (let i = 0; i < 3; i++) await canvas.press('Control+z');
  assert.deepEqual(await state(), initialState, 'Draft actions cannot mutate Core.');
  const heldStart = await screenPoint(7.62, 0),
    heldEnd = await screenPoint(10.16, 1.27);
  await page.mouse.move(heldStart.x, heldStart.y);
  await page.mouse.down();
  await page.mouse.move(heldEnd.x, heldEnd.y, { steps: 6 });
  const heldView = await viewBox();
  for (const key of ['=', '-', 'Home']) {
    await page.keyboard.press(key);
    assert.equal(await viewBox(), heldView, `${key} cannot change a held gesture's camera.`);
  }
  await page.mouse.wheel(0, -240);
  assert.equal(await viewBox(), heldView, 'Wheel zoom cannot change a held gesture camera.');
  await button('Place drawing').evaluate((element) => {
    element.focus();
    element.click();
  });
  assert.equal(
    await drawing.isVisible(),
    true,
    'Apply cannot commit an unfinished selection drag.',
  );
  assert.deepEqual(await state(), initialState, 'Applying a held drag cannot mutate Core.');
  await page.mouse.up();
  assert.equal(await button('Place drawing').isEnabled(), true, 'Releasing the drag allows Apply.');
  assert.equal(Number(await drawing.getByLabel('Pin X', { exact: true }).inputValue()), 10.16);
  assert.equal(Number(await drawing.getByLabel('Pin Y', { exact: true }).inputValue()), 1.27);
  await canvas.press('Control+z');
  assert.equal(await objects('pin').count(), 2);
  await canvas.press('Home');
  const fittedView = await viewBox();
  const zoomScreen = await screenPoint(2.54, 1.27);
  const zoomPoint = { x: Math.round(zoomScreen.x), y: Math.round(zoomScreen.y) };
  const worldAt = () =>
    canvas.evaluate((svg, screen) => {
      const point = new DOMPoint(screen.x, screen.y).matrixTransform(svg.getScreenCTM().inverse());
      return { x: point.x, y: point.y };
    }, zoomPoint);
  const worldBefore = await worldAt();
  await page.mouse.move(zoomPoint.x, zoomPoint.y);
  await page.mouse.wheel(0, -240);
  await waitForAsync(
    page,
    (previous) =>
      document.querySelector('svg[aria-label$="drawing canvas"]').getAttribute('viewBox') !==
      previous,
    fittedView,
  );
  const worldAfter = await worldAt();
  assert.ok(
    Math.hypot(worldAfter.x - worldBefore.x, worldAfter.y - worldBefore.y) < 0.001,
    `Wheel zoom preserves the world point beneath the cursor: ${JSON.stringify({ worldBefore, worldAfter })}`,
  );
  await assertViewport('Cursor-anchored wheel zoom');
  for (const mouseButton of ['middle', 'right']) {
    const beforePan = await viewBox();
    await panDrawing(mouseButton);
    assert.notEqual(await viewBox(), beforePan, `${mouseButton} drag pans the canvas.`);
    await assertViewport(`${mouseButton} pan with geometry`);
  }
  await canvas.press('Home');
  assert.equal(await viewBox(), fittedView, 'Fit restores the drawing bounds after pan and zoom.');
  await canvas.press('+');
  assert.notEqual(await viewBox(), fittedView);
  await canvas.press('Space');
  assert.equal(await viewBox(), fittedView);
  assert.deepEqual(
    await state(),
    initialState,
    'Navigation and local edits preserve Core until Apply.',
  );
  await placement.locator('summary').click();
  await drawing.getByLabel('Placement X', { exact: true }).fill('60.96');
  await drawing.getByLabel('Placement Y', { exact: true }).fill('71.12');
  await placement.locator('summary').click();
  await drawing.screenshot({ path: 'test-results/component-drawing-wide-ui.png' });
  await canvas.press('Enter');
  await drawing.waitFor({ state: 'hidden' });
  let snapshot = await state();
  assert.equal(snapshot.project.schematic.parts.length, 1);
  assert.equal(snapshot.project.schematic.parts[0].x, 60.96);
  assert.equal(snapshot.project.schematic.parts[0].y, 71.12);
  assert.equal(snapshot.undo, 1);
  const partId = snapshot.project.schematic.parts[0].id;
  const nativeSymbol = await page.evaluate(() => window.componentDrawing.native());
  assert.ok(
    nativeSymbol.some(
      (file) => file.name.endsWith('.kicad_sch') && file.source.includes('UICustom'),
    ),
  );
  assert.equal(
    (await page.evaluate(() => window.componentDrawing.reopened())).schematic.parts.length,
    1,
  );

  const beforeSymbolCopy = await state();
  await open('symbol');
  await openSetup();
  const sourceSearch = setupDialog.getByLabel('Search components', { exact: true });
  const sourceRow = drawingSource(/CatalogSymbol/);
  await sourceRow.waitFor();
  assert.ok(await sourceSearch.evaluate((input) => document.activeElement === input));
  for (const removed of ['Blank drawing', 'Edit existing', 'Copy existing']) {
    assert.equal(await setupDialog.getByRole('button', { name: removed, exact: true }).count(), 0);
  }
  await setupOption('Library source', 'Project');
  const projectSource = setupDialog.getByRole('textbox', { name: 'Search project drawings' });
  const originalSymbol = beforeSymbolCopy.project.schematic.parts[0];
  await projectSource.fill(`${originalSymbol.ref} UICUSTOM`);
  await projectSource.press('Enter');
  await drawingSource(/UICustom/).waitFor();
  await setupOption('Library source', 'KiCad');
  await sourceSearch.fill('no matching source');
  await sourceSearch.press('Enter');
  await drawingResults.getByText('No matching symbols.', { exact: true }).waitFor();
  assert.ok(await setupDialog.getByRole('button', { name: 'Load drawing', exact: true }).isDisabled());
  for (const provider of ['NextPCB', 'JLCPCB', 'KiCad']) {
    const sources = { NextPCB: 'HQ Online · NextPCB', JLCPCB: 'JLCPCB · EasyEDA' };
    await setupOption('Library source', sources[provider] ?? provider);
    await sourceSearch.fill('CatalogSymbol');
    await sourceSearch.press('Enter');
    await sourceRow.waitFor();
    const symbolPreview = setupDialog.getByRole('img', { name: 'Symbol preview', exact: true });
    await symbolPreview.locator('.symbol-graphic').waitFor();
    assert.deepEqual(await state(), beforeSymbolCopy, 'Previewing a library source preserves Core.');
    if (provider === 'KiCad')
      await setupDialog.screenshot({ path: 'test-results/component-drawing-source-preview.png' });
    await finishSetup(provider === 'NextPCB' ? 'Load drawing' : 'Replace draft');
    assert.match(await setupValue(), new RegExp(`^${provider}.*CatalogSymbol`));
    assert.equal(await drawingName.inputValue(), 'CatalogSymbol_Copy');
    assert.ok(await objects('pin').count());
    if (provider !== 'KiCad') await openSetup();
  }
  assert.ok(['Device', 'NextPCB', 'JLCPCB'].every((library) =>
    catalogQueries.some((query) => query.kind === 'symbols' && query.library === library)));
  assert.equal(await drawingName.inputValue(), 'CatalogSymbol_Copy');
  assert.ok(await objects('pin').count());
  assert.deepEqual(await state(), beforeSymbolCopy, 'Copy creates a local draft.');
  await apply();
  const symbolCopy = await state();
  assert.equal(symbolCopy.undo, beforeSymbolCopy.undo + 1);
  assert.equal(symbolCopy.project.schematic.parts.length, 2);
  assert.deepEqual(symbolCopy.project.schematic.parts[0], beforeSymbolCopy.project.schematic.parts[0]);
  assert.notEqual(symbolCopy.project.schematic.parts[1].id, partId);
  await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeSymbolCopy.project);

  importCompanions = true;
  const beforeCompanions = await state();
  await open('symbol');
  await openSetup();
  await setupOption('Library source', 'HQ Online · NextPCB');
  await drawingSource(/CatalogSymbol/).click();
  await finishSetup('Load drawing');
  assert.equal(await objects('pin').count(), 2);
  await typeTab('Footprint').click();
  assert.equal(await objects('pad').count(), 2);
  await typeTab('Model').click();
  await drawing.getByText('Loading imported models…').waitFor({ state: 'hidden' });
  assert.equal(await button('Retry imported models').count(), 0);
  assert.deepEqual(await state(), beforeCompanions, 'Linked drawings stay local until saving.');
  await saveDrawing();
  assert.equal(await drawing.getByRole('alert').count(), 0, await drawing.getByRole('alert').allTextContents());
  const withCompanions = await state();
  const savedFootprint = withCompanions.project.pcb.footprints[0];
  assert.equal(savedFootprint.symbolId, withCompanions.project.schematic.parts.at(-1).id);
  assert.equal(savedFootprint.models[0].path, portablePath);
  assert.deepEqual(savedFootprint.models[0].offset, { x: 1.25, y: -2, z: 0.5 });
  assert.equal(withCompanions.undo, beforeCompanions.undo + 1);
  await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeCompanions.project);
  await open('step');
  await openSetup();
  await setupOption('Library source', 'HQ Online · NextPCB');
  await drawingSource(/CatalogPackage/).click();
  await finishSetup('Load drawing');
  await typeTab('Footprint').click();
  assert.equal(await objects('pad').count(), 2);
  assert.deepEqual((await state()).project, beforeCompanions.project);
  importCompanions = false;

  const beforeStandalone = await state();
  await open('footprint');
  await compareCanvas(canvas, 'Footprint', false);
  const fpGrid = combo('Footprint grid');
  await choose('Footprint grid', '0.25 mm');
  await button('Arc').click();
  await clickDrawing(-3, 0);
  const arcGuidePoint = await screenPoint(0, -3);
  await page.mouse.move(arcGuidePoint.x, arcGuidePoint.y);
  const arcGuide = canvas.locator('[data-drawing-arc-preview] polyline');
  assert.equal(await arcGuide.getAttribute('stroke-width'), '0.8');
  assert.equal(await arcGuide.getAttribute('stroke-dasharray'), '2 1.5');
  assert.equal(await arcGuide.getAttribute('vector-effect'), 'non-scaling-stroke');
  await clickDrawing(0, -3);
  assert.equal(await fpGrid.isDisabled(), true);
  await clickDrawing(3, 0);
  const midpoint = inspector.getByLabel('Arc midpoint Y', { exact: true });
  assert.equal(Number(await midpoint.inputValue()), -3);
  await choose('Footprint grid', '0.01 mm');
  await canvas.press('ArrowUp');
  assert.equal(Number(await midpoint.inputValue()), -3.01);
  await choose('Footprint grid', '0.25 mm');
  await button('Circle').click();
  await clickDrawing(0, 0);
  await clickDrawing(1, 0);
  await inspector.getByLabel('Radius', { exact: true }).fill('1.275');
  await inspector.getByLabel('Center X', { exact: true }).fill('0.0125');
  assert.equal(Number(await inspector.getByLabel('Radius', { exact: true }).inputValue()), 1.275);
  await choose('Layer', 'B.Paste');
  assert.equal(await selected('Layer'), 'B.Paste');
  await choose('Layer', 'F.SilkS');
  await compareCanvas(canvas, 'Footprint', true);
  await escapeMenu('Layer');
  await assertZoomScale(() => canvas.press('='), 1 / 1.5, 'Footprint zoom in');
  await assertZoomScale(() => canvas.press('-'), 1.5, 'Footprint zoom out');
  await canvas.press('Home');
  await assertViewport('Fitted Footprint artwork');
  await drawing.screenshot({ path: 'test-results/component-drawing-footprint-ui.png' });
  await canvas.press('Delete');
  assert.equal(await objects('graphic').count(), 1);
  await canvas.press('Control+z');
  assert.equal(await objects('graphic').count(), 2);
  await leaveDrawing();
  await drawing.waitFor({ state: 'hidden' });
  assert.deepEqual(await state(), beforeStandalone);
  const reopenedBeforeStandalone = await page.evaluate(() => window.componentDrawing.reopened());
  await open('footprint');
  assert.equal(await linkedSymbol.count(), 0);
  await drawingName.fill('StandalonePackage');
  await button('Pad').click();
  await clickDrawing(-2.5, 0);
  assert.equal(await inspector.getByRole('button', { name: 'Rotate 90°', exact: true }).count(), 1);
  assert.equal(await inspector.getByRole('button', { name: 'Duplicate', exact: true }).count(), 0);
  await choose('Pad shape', 'Circle');
  await inspector.getByLabel('Diameter', { exact: true }).fill('2');
  await choose('Pad type', 'Through-hole');
  await choose('Drill shape', 'Slot');
  await inspector.getByLabel('Slot length', { exact: true }).fill('1.4');
  const offsetX = inspector.getByLabel('Drill offset X', { exact: true });
  await offsetX.fill('0.025');
  await offsetX.blur();
  assert.equal(Number(await offsetX.inputValue()), 0.025);
  await offsetX.fill('0');
  await inspector.getByRole('heading', { name: 'Linear array', exact: true }).waitFor();
  await inspector.getByLabel('Spacing X', { exact: true }).fill('5');
  await canvas.press('Control+d');
  assert.equal(await objects('pad').count(), 2);
  assert.equal(await inspector.getByLabel('Pad number').inputValue(), '2');
  assert.equal(Number(await inspector.getByLabel('Pad X', { exact: true }).inputValue()), 2.5);
  await button('Rotate 90°').click();
  await button('Rectangle').click();
  await dragDrawing([-4, -2], [4, 2]);
  assert.equal(await linkedSymbol.count(), 0, 'Drawing never selects a component.');
  assert.equal(await button('Place drawing').isEnabled(), true);
  await apply();
  snapshot = await state();
  assert.equal(snapshot.undo, beforeStandalone.undo + 1);
  assert.equal(snapshot.project.pcb.footprints.length, 1);
  const standalone = snapshot.project.pcb.footprints[0];
  assert.equal(standalone.symbolId, null);
  assert.equal(standalone.pads.length, 2);
  assert.deepEqual(snapshot.project.schematic, beforeStandalone.project.schematic);
  const standaloneNative = await page.evaluate(() => window.componentDrawing.native());
  assert.ok(
    standaloneNative.some(
      (file) => file.name.endsWith('.kicad_pcb') && file.source.includes('StandalonePackage'),
    ),
  );
  const reopenedStandalone = await page.evaluate(() => window.componentDrawing.reopened());
  assert.equal(reopenedStandalone.pcb.footprints[0].id, standalone.id);
  assert.equal(reopenedStandalone.pcb.footprints[0].symbolId, null);
  const copied = reopenedStandalone.pcb.footprints[0].pads[1];
  assert.deepEqual(copied.size, { x: 2, y: 2 });
  assert.deepEqual(copied.drillSlot, { axis: 'x', length: 1.4 });
  assert.equal(copied.rotation, 90);
  assert.notEqual(copied.id, reopenedStandalone.pcb.footprints[0].pads[0].id);
  assert.deepEqual(reopenedStandalone.schematic, reopenedBeforeStandalone.schematic);
  await page.evaluate(() =>
    window.componentDrawing.host.execute('history.undo', {}, { actor: 'human' }),
  );
  snapshot = await state();
  assert.equal(snapshot.undo, beforeStandalone.undo);
  assert.deepEqual(snapshot.project, beforeStandalone.project);
  assert.deepEqual(await page.evaluate(() => window.componentDrawing.native()), nativeSymbol);

  await open('footprint');
  await drawingName.fill('UIPackage');
  await button('Pad').click();
  await clickDrawing(-2.5, 0);
  await clickDrawing(2.5, 0);
  await button('Rectangle').click();
  await clickDrawing(-4, -2);
  await clickDrawing(4, 2);
  await page.setViewportSize({ width: 540, height: 760 });
  await placement.locator('summary').click();
  const placementBounds = await placement.locator('div').first().boundingBox();
  assert.ok(placementBounds && placementBounds.x >= 0 && placementBounds.y >= 0);
  assert.ok(placementBounds.x + placementBounds.width <= 540);
  assert.ok(placementBounds.y + placementBounds.height <= 760);
  assert.equal(await drawing.getByLabel('Placement X', { exact: true }).isEditable(), true);
  await drawing.screenshot({ path: 'test-results/component-drawing-placement-ui.png' });
  await placement.locator('summary').click();
  await page.setViewportSize({ width: 1280, height: 1000 });
  await apply();
  snapshot = await state();
  assert.equal(snapshot.undo, 2);
  assert.equal(snapshot.project.pcb.footprints.length, 1);
  let footprint = snapshot.project.pcb.footprints[0];
  const footprintId = footprint.id;
  const padIds = footprint.pads.map((pad) => pad.id);
  assert.equal(footprint.symbolId, null);
  assert.equal(footprint.pads.length, 2);
  assert.equal(footprint.graphics.length, 4);
  assert.equal(
    (await page.evaluate(() => window.componentDrawing.reopened())).pcb.footprints[0].id,
    footprintId,
  );

  const beforeFootprintCopy = await state();
  await open('footprint');
  await openSetup();
  await setupOption('Library source', 'JLCPCB · EasyEDA');
  await drawingSource(/CatalogPackage/).click();
  await setupDialog.getByRole('img', { name: 'Footprint preview', exact: true }).waitFor();
  assert.deepEqual(await state(), beforeFootprintCopy, 'Footprint preview preserves Core.');
  await finishSetup('Load drawing');
  assert.equal(await drawingName.inputValue(), 'CatalogPackage_Copy');
  assert.equal(await linkedSymbol.count(), 0);
  assert.equal(await objects('pad').count(), footprint.pads.length);
  assert.deepEqual((await state()).project, beforeFootprintCopy.project);
  await openSetup();
  await drawingSource(/CatalogPackage/).click();
  assert.equal(await setupDialog.getByRole('button', { name: 'Replace draft', exact: true }).isEnabled(), true);
  await finishSetup('Cancel');
  assert.equal(await objects('pad').count(), footprint.pads.length, 'Cancel retains the copy draft.');
  await apply();
  const footprintCopy = await state();
  assert.equal(footprintCopy.undo, beforeFootprintCopy.undo + 1);
  assert.deepEqual(footprintCopy.project.pcb.footprints[0], footprint);
  const duplicate = footprintCopy.project.pcb.footprints[1];
  assert.equal(duplicate.symbolId, null);
  assert.ok(duplicate.pads.every((pad) => !padIds.includes(pad.id) && !pad.netId));
  await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeFootprintCopy.project);

  await open('footprint');
  await chooseProjectDrawing(/UIPackage/);
  assert.match(await setupValue(), /^Edit.*UIPackage/);
  await openSetup();
  assert.equal(await setupDialog.getByRole('combobox', { name: 'Schematic component', exact: true }).count(), 0);
  await finishSetup('Cancel');
  assert.equal(
    await placement.count(),
    0,
    'Editing an existing package does not ask for new placement.',
  );
  assert.equal(
    await button('Place drawing').isDisabled(),
    true,
    'An unchanged target cannot apply.',
  );
  for (const layer of ['B.SilkS', 'F.Mask', 'B.Paste', 'Edge.Cuts', 'User.45']) {
    assert.equal(await visibility(layer).count(), 1);
  }
  assert.equal(await visibility('Other artwork').count(), 0);
  assert.equal(await visibility('In1.Cu').count(), 0);
  assert.equal(await objects('graphic').first().locator('[stroke]').first().getAttribute('stroke'), 'var(--pcb-silk-front)');
  await visibility('F.SilkS').uncheck();
  assert.equal(await visibility('B.SilkS').isChecked(), true);
  assert.equal(await objects('graphic').count(), 0);
  assert.equal(await objects('pad').count(), 2);
  await visibility('F.SilkS').check();
  await visibility('F.Cu').uncheck();
  await visibility('B.Cu').uncheck();
  assert.equal(await objects('pad').count(), 0);
  await visibility('F.Cu').check();
  await visibility('B.Cu').check();
  await typeTab('Layers').press('ArrowRight');
  assert.equal(await typeTab('Objects').getAttribute('aria-selected'), 'true');
  await visibility('Pad numbers').uncheck();
  assert.equal(await canvas.locator('[data-drawing-pad-number]').count(), 0);
  await visibility('Pad numbers').check();
  await visibility('Pads').uncheck();
  await dragDrawing([-2.5, 0], [-2, 0.75]);
  assert.equal(await inspector.getByLabel('Pad X', { exact: true }).count(), 0);
  assert.equal(await button('Place drawing').isDisabled(), true);
  assert.equal(await button('Undo drawing').isDisabled(), true);
  await visibility('Pads').check();
  assert.equal((await state()).undo, 2);
  await dragDrawing([-2.5, 0], [-2, 0.75]);
  assert.equal(Number(await drawing.getByLabel('Pad X', { exact: true }).inputValue()), -2);
  assert.equal(Number(await drawing.getByLabel('Pad Y', { exact: true }).inputValue()), 0.75);
  await canvas.press('Control+z');
  assert.equal(await button('Place drawing').isDisabled(), true);
  await clickDrawing(0, -2);
  await drawing.getByLabel('Stroke width', { exact: true }).fill('0.2');
  await apply();
  snapshot = await state();
  footprint = snapshot.project.pcb.footprints[0];
  assert.equal(snapshot.undo, 3);
  assert.deepEqual(
    footprint.pads.map((pad) => pad.id),
    padIds,
  );
  assert.equal(footprint.graphics[0].width, 0.2);

  await open('footprint');
  await chooseProjectDrawing(/UIPackage/);
  await clickDrawing(-2.5, 0);
  const width = drawing.getByLabel('Size X', { exact: true });
  await canvas.press('Home');
  await drawing.screenshot({ path: 'test-results/component-drawing-pad-ui.png' });
  await width.fill('-');
  assert.equal(await button('Place drawing').isDisabled(), true);
  assert.equal(await button('Rectangle').isDisabled(), true);
  await typeTab('Model').click();
  assert.equal(await setupButton(true).isEnabled(), true, 'An invalid Footprint field does not block Model import.');
  await typeTab('Footprint').click();
  assert.equal(await width.inputValue(), '-', 'Tab switching retains an invalid draft field.');
  await clickDrawing(0, -2);
  assert.equal(await width.inputValue(), '-', 'Selecting another shape retains an invalid field.');
  const beforeInvalidPan = await viewBox();
  await panDrawing();
  assert.notEqual(
    await viewBox(),
    beforeInvalidPan,
    'Invalid fields do not block view navigation.',
  );
  assert.equal(await width.inputValue(), '-');
  await width.press('Escape');
  assert.equal(Number(await width.inputValue()), 1.5, 'Escape restores the focused field value.');
  assert.equal(await drawing.isVisible(), true);
  assert.equal(await button('Place drawing').isDisabled(), true);
  await width.fill('-');
  const beforeIme = await state();
  await width.dispatchEvent('compositionstart');
  for (const key of ['Enter', 'Escape'])
    await width.evaluate(
      (element, key) =>
        element.dispatchEvent(
          new KeyboardEvent('keydown', {
            key,
            code: key,
            keyCode: 229,
            which: 229,
            isComposing: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
      key,
    );
  assert.equal(await drawing.isVisible(), true);
  assert.deepEqual(await state(), beforeIme);
  await width.dispatchEvent('compositionend');
  await width.fill('1.75');
  await width.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 229,
        which: 229,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  assert.equal(await drawing.isVisible(), true);
  assert.equal(await button('Place drawing').isEnabled(), true);
  await page.setViewportSize({ width: 540, height: 760 });
  await width.scrollIntoViewIfNeeded();
  await assertViewport('Compact footprint canvas');
  const compactLayout = await drawing.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const apply = element
      .querySelector('button[aria-label="Place drawing"]')
      .getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      applyBottom: apply.bottom,
      applyRight: apply.right,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    };
  });
  assert.ok(compactLayout.left >= 0 && compactLayout.right <= compactLayout.viewportWidth);
  assert.ok(compactLayout.bottom <= compactLayout.viewportHeight);
  assert.ok(
    compactLayout.scrollWidth <= compactLayout.clientWidth + 1,
    'Compact editor has no horizontal overflow.',
  );
  assert.ok(
    compactLayout.applyBottom <= compactLayout.viewportHeight &&
      compactLayout.applyRight <= compactLayout.viewportWidth,
    'Apply remains reachable in the compact editor.',
  );
  assert.equal(await width.inputValue(), '1.75');
  await drawing.screenshot({ path: 'test-results/component-drawing-narrow-ui.png' });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await apply();
  assert.equal((await state()).undo, 4);

  await open('footprint');
  await chooseProjectDrawing(/UIPackage/);
  await clickDrawing(0, -2);
  await drawing.getByLabel('Stroke width', { exact: true }).fill('0.22');
  await page.evaluate(() => window.componentDrawing.change());
  await drawing.getByRole('alert').filter({ hasText: 'Your draft is retained' }).waitFor();
  assert.equal(await button('Place drawing').isDisabled(), true);
  assert.equal(await drawing.getByLabel('Stroke width', { exact: true }).inputValue(), '0.22');
  await drawing.screenshot({ path: 'test-results/component-drawing-stale-ui.png' });
  const beforeRefresh = await state();
  await button('Refresh revision').click();
  await drawing
    .getByRole('alert')
    .filter({ hasText: 'Your draft is retained' })
    .waitFor({ state: 'hidden' });
  assert.equal(await drawing.getByLabel('Stroke width', { exact: true }).inputValue(), '0.22');
  assert.equal(await button('Place drawing').isEnabled(), true);
  assert.deepEqual(await state(), beforeRefresh, 'Refreshing only adopts the current revision.');
  await apply();
  snapshot = await state();
  assert.equal(snapshot.undo, beforeRefresh.undo + 1);
  assert.equal(snapshot.project.name, 'External change');
  assert.equal(snapshot.project.pcb.footprints[0].graphics[0].width, 0.22);

  await open('footprint');
  await chooseProjectDrawing(/UIPackage/);
  await clickDrawing(0, -2);
  await drawing.getByLabel('Stroke width', { exact: true }).fill('0.24');
  await page.evaluate(() => window.componentDrawing.changeTarget());
  await drawing.getByRole('alert').filter({ hasText: 'Your draft is retained' }).waitFor();
  const beforeConflict = await state();
  await button('Refresh revision').click();
  await drawing.getByRole('alert').filter({ hasText: 'The target footprint changed' }).waitFor();
  assert.equal(await button('Place drawing').isDisabled(), true);
  assert.equal(await drawing.getByLabel('Stroke width', { exact: true }).inputValue(), '0.24');
  assert.deepEqual(await state(), beforeConflict, 'A target conflict cannot mutate the document.');
  await drawing.screenshot({ path: 'test-results/component-drawing-target-conflict-ui.png' });
  await leaveDrawing();
  await drawing.waitFor({ state: 'hidden' });

  const path = '${KIPRJMOD}/models/' + 'c'.repeat(64) + '.step';
  const staged = [];
  await page.route('http://localhost/api/component-model/draw', async (route) => {
    const request = route.request().postDataJSON();
    staged.push(request);
    await route.fulfill({ json: { path: path.replace('/models/', '/models/' + request.name + '-') } });
  });
  const beforeStep = await state();
  await open('step');
  const preview = drawing.locator('canvas[aria-label="3D model preview"]');
  await verifyPreviewCanvas(page,preview);
  await button('Isometric view').click();
  await typeTab('Objects').click();
  assert.equal(await visibility('Origin axes').count(), 0);
  const plane = visibility('Reference plane');
  assert.equal(await plane.isChecked(), true, 'An unlinked empty Model has a reference plane.');
  const gridSpacing = await selected('Model grid');
  const framedScale = await drawing.locator('.model-scale-value').textContent();
  const planeWithGrid = await preview.screenshot();
  await choose('Model grid', 'Off');
  const planeWithoutGrid = await preview.screenshot();
  assert.ok(!planeWithoutGrid.equals(planeWithGrid), 'Grid Off hides the reference grid.');
  await plane.uncheck();
  assert.ok(!(await preview.screenshot()).equals(planeWithoutGrid), 'Grid Off retains the surface.');
  const modelBounds = await preview.boundingBox();
  const emptyCenter = await page.screenshot({
    clip: {
      x: modelBounds.x + modelBounds.width / 4,
      y: modelBounds.y + modelBounds.height / 4,
      width: modelBounds.width / 2,
      height: modelBounds.height / 2,
    },
  });
  const { channels } = await sharp(emptyCenter).stats();
  assert.ok(channels.every(({ min, max }) => min === max), 'The empty model has no origin axes.');
  await preview.press('Home');
  assert.equal(await drawing.locator('.model-scale-value').textContent(), framedScale);
  await plane.check();
  assert.ok((await preview.screenshot()).equals(planeWithoutGrid), 'Showing the plane restores the view.');
  await choose('Model grid', gridSpacing);
  await typeTab('Objects').press('ArrowLeft');
  await drawingName.fill('PanelModel');
  await button('Add cylinder').click();
  await drawing.getByLabel('Height', { exact: true }).fill('3.25');
  await verifyPreviewCanvas(page,preview,{loss:true});
  assert.equal(await drawing.getByLabel('Height', { exact: true }).inputValue(),'3.25');
  assert.equal(await button('Place drawing').isDisabled(), true);
  await loadModelFootprint(/UIPackage/);
  assert.equal(await selected('Selected solid'), 'Cylinder');
  assert.equal(Number(await drawing.getByLabel('Height', { exact: true }).inputValue()), 3.25);
  assert.equal(await button('Place drawing').isEnabled(), true);
  await button('Undo drawing').click();
  await button('Undo drawing').click();
  await preview.waitFor();
  await compareCanvas(preview, 'Model', false);
  await button('Add box').click();
  await drawing.getByLabel('Width', { exact: true }).fill('5');
  await typeTab('Objects').click();
  const visibleModel = await preview.screenshot();
  await visibility('Solids').uncheck();
  assert.equal(await selected('Selected solid'), 'Select solid');
  await preview.click();
  await preview.press('Delete');
  assert.equal(await selected('Selected solid'), 'Select solid');
  assert.equal(await button('Place drawing').isEnabled(), true);
  assert.notDeepEqual(await preview.screenshot(), visibleModel);
  await visibility('Solids').check();
  await choose('Selected solid', 'Box');
  assert.deepEqual(await preview.screenshot(), visibleModel);
  await typeTab('Objects').press('ArrowLeft');
  assert.equal(Number(await drawing.getByLabel('Width', { exact: true }).inputValue()), 5);
  const stage = await preview.boundingBox();
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 + 55, stage.y + stage.height / 2);
  await page.mouse.up();
  const centerX = drawing.getByLabel('Center X', { exact: true });
  assert.notEqual(Number(await centerX.inputValue()), 0);
  await button('Undo drawing').click();
  assert.equal(Number(await centerX.inputValue()), 0);
  await choose('Model grid', '0.01 mm');
  const solidField = (name) => drawing.getByLabel(name, { exact: true });
  await button('Front view').click();
  await preview.press('ArrowUp');
  assert.equal(Number(await solidField('Center Z').inputValue()), 1.01);
  await button('Undo drawing').click();
  await button('Right view').click();
  await preview.press('ArrowRight');
  assert.equal(Number(await solidField('Center Y').inputValue()), 0.01);
  await button('Undo drawing').click();
  await button('Top view').click();
  await button('Isometric view').click();
  await choose('Align to pad', 'Pad 1 · 1');
  assert.equal(Number(await centerX.inputValue()), -2.5);
  await button('Undo drawing').click();
  await button('Estimate contacts from pads').click();
  await button('Add cylinder').click();
  await compareCanvas(preview, 'Model', true);
  await escapeMenu('Selected solid');
  assert.equal(await selected('Selected solid'), 'Cylinder 4');
  await checkModelZoom(preview);
  assert.equal(await typeTab('Footprint').isEnabled(), true);
  const diameter = drawing.getByLabel('Diameter', { exact: true });
  await diameter.fill('-1');
  assert.equal(await button('Place drawing').isDisabled(), true);
  await diameter.press('Escape');
  await diameter.fill('0.75');
  await button('Duplicate solid').click();
  await button('Undo drawing').click();
  await preview.press('Control+y');
  assert.equal(await selected('Selected solid'), 'Cylinder 5');
  await preview.dispatchEvent('keydown', { key: 'Delete', keyCode: 229, isComposing: true });
  assert.equal(await selected('Selected solid'), 'Cylinder 5');
  await preview.press('Delete');
  assert.equal(await selected('Selected solid'), 'Cylinder 4');
  await preview.press('Control+z');
  assert.equal(await selected('Selected solid'), 'Cylinder 5');
  await preview.press('Control+y');
  assert.equal(await selected('Selected solid'), 'Cylinder 4');
  await drawing.getByLabel('Center X', { exact: true }).fill('1.5');
  await drawing.getByLabel('Center Z', { exact: true }).fill('2.25');
  await solidField('Bore').fill('0.74');
  assert.equal(await button('Place drawing').isDisabled(), true);
  await solidField('Bore').fill('0.35');
  await solidField('Rotation X').fill('30');
  await solidField('Rotation Y').fill('15');
  await button('Mirror X').click();
  assert.equal(Number(await centerX.inputValue()), -1.5);
  assert.equal(Number(await solidField('Rotation Y').inputValue()), -15);
  await button('Undo drawing').click();
  await button('Seat on Z = 0').click();
  assert.ok(Number(await solidField('Center Z').inputValue()) < 1.2);
  await button('Undo drawing').click();
  await drawing.getByRole('heading', { name: 'Linear array', exact: true }).waitFor();
  await solidField('Copies').fill('2');
  await solidField('Spacing X').fill('-1.5');
  await solidField('Spacing Z').fill('0.125');
  await button('Add copies').click();
  assert.equal(await selected('Selected solid'), 'Cylinder 6');
  assert.equal(Number(await centerX.inputValue()), -1.5);
  assert.equal(Number(await solidField('Center Z').inputValue()), 2.5);
  await preview.dispatchEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
    bubbles: true,
  });
  assert.equal(await drawing.isVisible(), true);
  assert.equal(await button('Retry preview').count(), 0);
  await drawing.screenshot({ path: 'test-results/component-drawing-step-ui.png' });
  assert.deepEqual(await state(), beforeStep);
  await apply();
  assert.equal(staged.length, 1);
  assert.equal(staged[0].bodies.length, 6);
  assert.equal(staged[0].bodies[0].size.x, 5);
  assert.deepEqual(staged[0].bodies[3], {
    kind: 'cylinder',
    position: { x: 1.5, y: 0, z: 2.25 },
    size: { x: 0.75, y: 0.75, z: 2 },
    bore: 0.35,
    rotationX: 30,
    rotationY: 15,
    rotation: 0,
  });
  assert.equal((await state()).undo, beforeStep.undo + 1);
  assert.equal(
    (await page.evaluate(() => window.componentDrawing.reopened())).pcb.footprints[0].models[0]
      .path,
    path.replace('/models/', '/models/PanelModel-'),
  );
  await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeStep.project);
  await open('step');
  await button('Add box').click();
  await openFootprintFromModel();
  await drawingName.fill('ModelParent');
  await button('Pad').click();
  await clickDrawing(0, 0);
  await saveDrawing();
  await typeTab('Model').click();
  await preview.waitFor();
  assert.equal(await selected('Selected solid'), 'Box');
  const modelParent = (await state()).project.pcb.footprints.find((f) => f.libraryId === 'OpenPE:ModelParent');
  assert.equal(modelParent.models.length, 1, 'Project Save attaches the model to the new footprint.');
  await leaveDrawing();
  for (let i = 0; i < 2; i++)
    await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeStep.project);

  await open('symbol');
  await drawingName.fill('Flow Draft');
  await button('Pin').click();
  await clickDrawing(0, 0);
  assert.equal(await button('Save drawing').count(), 0);
  await drawingActions();
  await page.locator('html').evaluate((element) => element.setAttribute('data-theme', 'dark'));
  await drawingActions();
  await page.locator('html').evaluate((element, theme) => {
    if (theme === null) element.removeAttribute('data-theme');
    else element.setAttribute('data-theme', theme);
  }, originalTheme);
  await typeTab('Footprint').click();
  assert.equal(await drawingName.inputValue(), 'Flow Draft');
  await drawingName.fill('Flow Component');
  await button('Pad').click();
  await clickDrawing(0, 0);
  await typeTab('Symbol').click();
  assert.equal(await objects('pin').count(), 1, 'Switching tabs retains uncommitted geometry.');
  assert.equal(await drawingName.inputValue(), 'Flow Component');
  await typeTab('Model').click();
  assert.equal(await drawingName.inputValue(), 'Flow Component');
  await button('Add cylinder').click();
  await saveDrawing();
  assert.equal(await activeDrawingTab('Model').isVisible(), true);
  const chain = await state();
  const parent = chain.project.pcb.footprints.find((f) => f.libraryId === 'OpenPE:Flow_Component');
  assert.equal(parent.symbolId, chain.project.schematic.parts.at(-1).id);
  assert.equal(chain.project.schematic.parts.at(-1).value, 'Flow Component');
  assert.equal(parent.models[0].path, path.replace('/models/', '/models/Flow_Component-'));
  assert.equal(chain.undo, beforeStep.undo + 2);
  await apply();
  assert.deepEqual(await state(), chain, 'Placing a saved drawing never commits it twice.');
  for (let i = 0; i < 2; i++)
    await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  assert.deepEqual((await state()).project, beforeStep.project);
  await open('symbol');
  await drawingName.fill('Discardable');
  await button('Pin').click();
  await clickDrawing(0, 0);
  await button('New drawing').click();
  const newDrawing = page.getByRole('dialog', { name: 'Start a new drawing?' });
  await newDrawing.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp1');
  assert.equal(await drawingName.inputValue(), 'Discardable');
  await button('New drawing').click();
  await newDrawing.getByRole('button', { name: 'New drawing', exact: true }).click();
  assert.equal(await drawingName.inputValue(), '');
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp2');
  assert.equal(await objects('pin').count(), 0);
  assert.deepEqual((await state()).project, beforeStep.project);

  await button('Pin').click();
  await clickDrawing(0, 0);
  await typeTab('Footprint').click();
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp2');
  await button('Pad').click();
  await clickDrawing(0, 0);
  await typeTab('Model').click();
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp2');
  await button('Add box').click();
  await saveDrawing();
  assert.equal(await drawingName.inputValue(), 'Comp2');
  const numbered = await page.evaluate(() => window.componentDrawing.reopened());
  assert.equal(numbered.schematic.parts.at(-1).value, 'Comp2');
  const numberedFootprint = numbered.pcb.footprints.find((f) => f.libraryId === 'OpenPE:Comp2');
  assert.equal(numberedFootprint.symbolId, numbered.schematic.parts.at(-1).id);
  assert.equal(numberedFootprint.models[0].path, path.replace('/models/', '/models/Comp2-'));
  await open('symbol');
  assert.equal(await drawingName.getAttribute('placeholder'), 'Comp3');
  for (let i = 0; i < 2; i++)
    await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
  await open('symbol');
  await chooseProjectDrawing(/UICustom/);
  await clickDrawing(-7.62, 0);
  await inspector.getByLabel('Pin number').waitFor();
  await canvas.press('Home');
  await drawing.screenshot({ path: 'test-results/component-drawing-schematic-ui.png' });
  await leaveDrawing();
  await drawing.waitFor({ state: 'hidden' });
  assert.deepEqual((await state()).project, beforeStep.project);
  console.log('STEP editor',await verifyGraphicsContexts(page));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Symbol → Footprint → Model, unlinked drafts, parent creation, matching canvas bounds, shared dropdowns and view controls, arcs, precision grids, tilted bores, pad alignment, keyboard navigation, arrays, local history, placement, compact layout, invalid/IME/stale draft retention, native undo and mocked STEP preparation.',
  );
} finally {
  await browser.close();
}
