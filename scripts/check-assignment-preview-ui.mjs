import { exampleWorkspaceSource } from './format-test-project.mjs';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { startServer } from '../server/index.mjs';
import { parseProject as parseHostProject } from '../server/project-format.mjs';
import { assertFooterActions } from './footer-test-helpers.mjs';
import {
  observeGraphicsContexts,
  verifyGraphicsContexts,
  verifyPreviewCanvas,
} from './webgpu-test-helpers.mjs';
const root = await mkdtemp(path.resolve('test-results/assignment-preview-'));
const grant = '00000000-0000-4000-8000-000000000001';
const server = await startServer({
  dataDir: path.join(root, 'profile'),
  componentModelFiles: {
    resolve: (id) => (id === grant ? null : undefined),
  },
});
const source = exampleWorkspaceSource('emc-flyback-demo');
const originalProject = parseHostProject(source);
const selectedFootprint = originalProject.pcb.footprints.find(
  (f) => f.symbolId && f.models?.length,
);
const modelFile = path.resolve(
  'examples/emc-flyback',
  selectedFootprint.models[0].path.slice('${KIPRJMOD}/'.length),
);
const imported = await server.componentModels.importFile(modelFile, new AbortController().signal);
const modelHash = imported.path.split('/').at(-1).slice(0, -5);
const bundle = await build({
  stdin: {
    contents: `
import React,{useState,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
import ComponentProperties from './components/ComponentProperties';import {ProjectCore} from './core/project-core';import {parseProject,projectNativeFiles} from './lib/project';
import {attachOnlineFootprint} from './lib/library-project-assets';
import {parseSExpr,quote} from './lib/sexpr';
const core=new ProjectCore(parseProject(${JSON.stringify(source)}));const original=core.getSnapshot().project.pcb.footprints.find(f=>f.symbolId&&f.models?.length);const id=original.id;
window.openpe={connection:async()=>({base:'http://localhost',token:${JSON.stringify(server.token)}}),chooseComponentModel:async()=>({path:${JSON.stringify(imported.path)}}),inspectSpiceModel:async()=>null};
window.current=()=>core.getSnapshot().project;window.historyDepth=()=>core.getSnapshot().undoDepth;
window.undoFixture=()=>core.undo();
window.nativePCB=()=>projectNativeFiles(core.getSnapshot().project).files.find(f=>f.name.endsWith('.kicad_pcb')).source;
window.setOnlinePackage=(libraryId)=>{
  const {project}=core.getSnapshot();
  const path=${JSON.stringify(imported.path)};
  const name=libraryId.split(':')[1];
  const footprint=parseSExpr('(footprint '+quote(name)+' (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")) (model '+quote(path)+'))');
  const {nativeFiles}=attachOnlineFootprint(project,{id:libraryId,footprint,projectAssets:true});
  const footprints=project.pcb.footprints.map(f=>f.id===id?{...f,libraryId,models:[{...f.models[0],path}]}:f);
  core.replaceBoard({...project.pcb,footprints},nativeFiles);
};
function Fixture(){const snapshot=useSyncExternalStore(core.subscribe,core.getSnapshot);const [view,setView]=useState('Schematic');const project=snapshot.project;return <><nav>{['Schematic','Layout','Assembly'].map(v=><button key={v} onClick={()=>setView(v)}>{v}</button>)}<button onClick={()=>core.undo()}>Undo</button></nav><div className="layout-properties" data-mode={view}><ComponentProperties key={view} footprint={project.pcb.footprints.find(f=>f.id===id)} schematic={project.schematic} projectSource={snapshot.source} active resetKey snap={v=>v} fileId="00000000-0000-4000-8000-000000000001" getRevision={()=>core.getSnapshot().revision} onFootprint={next=>core.replaceBoard({...project.pcb,footprints:project.pcb.footprints.map(f=>f.id===id?next:f)})} onSavePartProperties={()=>true}/></div></>;}createRoot(document.getElementById('root')).render(<Fixture/>);
`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 900 } });
  await page.addInitScript(observeGraphicsContexts);
  const errors = [];
  let previewRequests = 0;
  let failNextPreview = false;
  let failNextLibraryImport = true;
  const libraryImports = [];
  let offlineCatalog = false;
  const offlineCatalogRequests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://localhost/**', async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.startsWith('/api/')) {
      if (offlineCatalog && ['/api/libraries/footprints', '/api/library-model'].includes(url.pathname)) {
        if (url.searchParams.has('categories')) return r.fulfill({ json: { categories: [] } });
        offlineCatalogRequests.push(url.pathname + url.search);
        return r.fulfill({ status: 503, json: { error: 'Catalog unavailable' } });
      }
      if (url.pathname === '/api/component-model') previewRequests++;
      if (url.pathname === '/api/component-model' && failNextPreview) {
        failNextPreview = false;
        return r.fulfill({ status: 503, json: { error: 'Temporary preview failure' } });
      }
      if (url.pathname === '/api/component-model/library') {
        libraryImports.push(JSON.parse(r.request().postData()));
        if (failNextLibraryImport) {
          failNextLibraryImport = false;
          return r.fulfill({ status: 503, json: { error: 'Temporary assignment failure' } });
        }
      }
      const response = await fetch(server.base + url.pathname + url.search, {
        method: r.request().method(),
        headers: {
          'X-OpenPE-Token': server.token,
          'Content-Type': 'application/json',
          Accept: r.request().headers().accept ?? '*/*',
        },
        body: r.request().postData() ?? undefined,
      });
      return r.fulfill({
        status: response.status,
        contentType: response.headers.get('content-type') ?? 'application/json',
        body: await response.text(),
      });
    }
    return r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({ content: '#root{padding:20px}.layout-properties{width:340px}*{transition:none!important}' });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const browse = () => page.getByRole('button', { name: 'Browse models', exact: true });
  const manage = () => page.getByRole('button', { name: 'Manage assigned models', exact: true });
  const chooserLayout = (dialog) =>
    dialog.evaluate((element) => {
      const frame = element.getBoundingClientRect();
      return [
        '.dialog-header', '.library-filter', '.library-search-row', '.assignment-browser',
        '.library-results', '.assignment-detail', '.library-detail-heading',
        '.assignment-preview-stage', '.library-detail-sections',
        '.dialog-footer', '.dialog-footer .primary',
      ].map((selector) => {
        const node = element.querySelector(selector);
        const box = node.getBoundingClientRect();
        // A multi-model package has an additional model selector below the
        // drawing. Cards grow with their fields and share the same insets.
        if (selector === '.library-detail-sections') {
          const previous = node.previousElementSibling.getBoundingClientRect();
          if (box.height <= 0 || box.top <= previous.bottom)
            throw new Error('Expected separate detail cards below the preview controls.');
          return [box.x - frame.x, box.y - previous.bottom, box.width];
        }
        return selector === '.dialog-footer .primary'
          ? [frame.right - box.right, box.y - frame.y, box.height]
          : [box.x - frame.x, box.y - frame.y, box.width, box.height];
      });
    });
  await browse().waitFor();
  const before = await page.evaluate(() => window.nativePCB());
  for (const view of ['Schematic', 'Layout', 'Assembly']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await browse().waitFor();
    const model = manage(),
      footprint = page.getByRole('button', { name: 'Browse footprints', exact: true });
    assert.equal(await footprint.count(), 1);
    assert.equal(await model.count(), 1);
    assert.equal(
      (await model.textContent()).includes('${KIPRJMOD}'),
      false,
      'The main Model field displays filenames, retaining paths in the secondary dialog.',
    );
    const resourceStyles = await page.locator('.property-resource-field').evaluateAll((rows) =>
      rows.map((row) => {
        const input = row.querySelector('.property-field-value'),
          name = row.querySelector('.property-field-name'),
          icon = row.querySelector('button svg');
        const box = input.getBoundingClientRect(),
          nameBox = name.getBoundingClientRect(),
          iconBox = icon.getBoundingClientRect(),
          style = getComputedStyle(input);
        return {
          x: box.x,
          width: box.width,
          height: box.height,
          labelX: nameBox.x,
          labelWidth: nameBox.width,
          font: style.fontFamily,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          iconWidth: iconBox.width,
          iconHeight: iconBox.height,
        };
      }),
    );
    assert.deepEqual(
      resourceStyles[0],
      resourceStyles[1],
      'Footprint and Model fields use the same geometry and typography.',
    );
    assert.equal(await page.getByRole('button', { name: 'Add STEP file', exact: true }).count(), 0);
    assert.equal(
      await page.locator('.property-field').evaluateAll((rows) => {
        const i = rows.findIndex((r) => r.querySelector('[aria-label="Browse footprints"]'));
        return rows[i + 1]?.querySelector('[aria-label="Browse models"]') !== null;
      }),
      true,
    );
  }
  await page.getByRole('button', { name: 'Browse footprints', exact: true }).click();
  const footprintDialog = page.locator('.library-chooser');
  await footprintDialog.locator('.footprint-preview').waitFor({ timeout: 60000 });
  await footprintDialog.getByRole('region', { name: 'Package', exact: true }).waitFor();
  assert.equal(await footprintDialog.getByText('Pads', { exact: true }).count(), 0);
  await page.screenshot({ path: 'test-results/assignment-preview-footprint-2d.png' });
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');
  await page.screenshot({path:'test-results/assignment-preview-footprint-dark.png'});
  await page.evaluate(()=>delete document.documentElement.dataset.theme);
  assert.equal(await footprintDialog.locator('.preview-tabs, .library-pricing').count(), 0);
  const footprintLayout = await chooserLayout(footprintDialog);
  await assertFooterActions(footprintDialog.locator('.dialog-footer'), ['Assign']);
  await footprintDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(
    await page.evaluate(() => window.nativePCB()),
    before,
    'Browsing does not change native data.',
  );
  await browse().click();
  const modelChooser = page.getByRole('dialog', { name: 'Choose component model', exact: true });
  await modelChooser.getByRole('textbox', { name: 'Search models', exact: true }).waitFor();
  await modelChooser.getByRole('button', { name: 'Fit model preview', exact: true }).waitFor({ timeout: 60000 });
  await verifyPreviewCanvas(page, modelChooser.locator('.model-preview canvas'));
  assert.deepEqual(
    await chooserLayout(modelChooser),
    footprintLayout,
    'Both choosers align the header, filters, results, details, preview, card insets and footer.',
  );
  await assertFooterActions(modelChooser.locator('.dialog-footer'), ['Update']);
  assert.equal(await modelChooser.locator('.preview-tabs, .footprint-preview, .library-pricing').count(), 0);
  await page.screenshot({ path: 'test-results/assignment-preview-dialog.png' });
  const corner = await modelChooser
    .locator('.dialog-resize-edge[data-direction="se"]')
    .boundingBox();
  const cornerX = corner.x + corner.width / 2;
  const cornerY = corner.y + corner.height / 2;
  await page.mouse.move(cornerX, cornerY);
  await page.mouse.down();
  await page.mouse.move(cornerX - 470, cornerY - 360, { steps: 5 });
  await page.mouse.up();
  const stacked = await modelChooser.locator('.assignment-browser').evaluate((browser) => {
    const results = browser.querySelector('.library-results');
    const details = browser.querySelector('.assignment-detail');
    return {
      columns: getComputedStyle(browser).gridTemplateColumns.split(' ').length,
      stacked: results.getBoundingClientRect().bottom <= details.getBoundingClientRect().top,
    };
  });
  assert.deepEqual(stacked, { columns: 1, stacked: true });
  await modelChooser.getByRole('button', { name: 'Fit model preview', exact: true }).click();
  const compactPreview = modelChooser.locator('.assignment-preview-stage');
  await compactPreview.evaluate((preview) => preview.scrollIntoView({ block: 'center' }));
  const compactBody = modelChooser.locator('.dialog-content');
  assert.ok(
    await compactBody.evaluate((body) => body.scrollTop > 0 && body.scrollWidth <= body.clientWidth),
  );
  const bodyBounds = await compactBody.boundingBox();
  const previewBounds = await compactPreview.boundingBox();
  assert.ok(
    previewBounds.y >= bodyBounds.y - 1 &&
      previewBounds.y + previewBounds.height <= bodyBounds.y + bodyBounds.height + 1,
    `The preview fits in the scrolled dialog body. ${JSON.stringify({ bodyBounds, previewBounds })}`,
  );
  const compactAction = await modelChooser
    .getByRole('button', { name: 'Update', exact: true })
    .boundingBox();
  assert.ok(compactAction.y >= bodyBounds.y + bodyBounds.height);
  await page.screenshot({ path: 'test-results/assignment-preview-compact.png' });
  await modelChooser.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await manage().press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Component models', exact: true });
  await dialog
    .getByRole('button', { name: 'Fit model preview', exact: true })
    .waitFor({ timeout: 60000 });
  assert.equal(await dialog.locator('canvas').count(), 1);
  await verifyPreviewCanvas(page, dialog.locator('canvas'), { loss: true });
  assert.equal(await page.evaluate(() => window.nativePCB()), before);
  await page.screenshot({ path: 'test-results/assignment-preview-model.png' });
  const requestsBefore = previewRequests;
  await page.evaluate(() => {
    window.originalPreviewCanvas = document.querySelector('.component-model-preview canvas');
  });
  await dialog.getByText('Placement', { exact: true }).click();
  const opacity = dialog.getByRole('spinbutton', { name: 'Opacity (%)', exact: true });
  await opacity.fill('45');
  await opacity.press('Enter');
  await page.waitForFunction(
    (id) => window.current().pcb.footprints.find((f) => f.id === id).models[0].opacity === 0.45,
    selectedFootprint.id,
  );
  await dialog.getByRole('button', { name: 'Fit model preview', exact: true }).click();
  assert.equal(
    await page.evaluate(
      () =>
        window.originalPreviewCanvas === document.querySelector('.component-model-preview canvas'),
    ),
    true,
    'Accepted placement settings retain the scene and camera.',
  );
  assert.equal(previewRequests, requestsBefore, 'Placement does not reparse model geometry.');
  const offset = dialog.getByRole('spinbutton', { name: 'Offset X (mm)', exact: true });
  await offset.dispatchEvent('compositionstart');
  await offset.fill('5');
  await offset.press('Enter');
  assert.equal(
    await page.evaluate(() => window.historyDepth()),
    1,
    'Composing Enter cannot apply placement.',
  );
  await offset.dispatchEvent('compositionend');
  await offset.press('Escape');
  await page.evaluate(() => window.undoFixture());
  await page.waitForFunction(() => window.historyDepth() === 0);
  assert.equal(await page.evaluate(() => window.nativePCB()), before);
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.screenshot({ path: 'test-results/assignment-preview-model-dark.png' });
  await page.setViewportSize({ width: 560, height: 800 });
  const fits = await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  assert.equal(fits, true, 'The model browser fits a narrow window.');
  await page.screenshot({ path: 'test-results/assignment-preview-model-narrow.png' });
  await page.setViewportSize({ width: 1120, height: 900 });
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await dialog.getByRole('button', { name: 'Choose library model 1', exact: true }).click();
  await footprintDialog
    .getByRole('button', { name: 'Fit model preview', exact: true })
    .waitFor({ timeout: 60000 });
  assert.equal(await modelChooser.locator('.dialog-footer button').count(), 1);
  const modelSelect = footprintDialog.getByRole('combobox', { name: '3D model', exact: true });
  await modelSelect.click();
  await modelSelect.press('End');
  await modelSelect.press('Enter');
  await footprintDialog
    .getByRole('button', { name: 'Fit model preview', exact: true })
    .waitFor({ timeout: 60000 });
  await footprintDialog.getByRole('button', { name: 'Update', exact: true }).click();
  await modelChooser.getByText('Temporary assignment failure', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.nativePCB()), before);
  await modelChooser.getByRole('button', { name: 'Update', exact: true }).click();
  await page.waitForFunction(() => window.historyDepth() === 1);
  assert.equal(
    libraryImports.at(-1).index,
    1,
    'Library assignment uses the model currently selected in the preview.',
  );
  await page.evaluate(() => window.undoFixture());
  await page.waitForFunction(() => window.historyDepth() === 0);
  failNextPreview = true;
  await dialog.getByRole('button', { name: 'Browse STEP for model 1', exact: true }).click();
  await page.waitForFunction((hash) => window.nativePCB().includes(hash + '.step'), modelHash);
  await dialog.getByRole('button', { name: 'Retry preview', exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Retry preview', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Fit model preview', exact: true })
    .waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => window.historyDepth()), 1);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  for (const view of ['Schematic', 'Layout', 'Assembly']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    assert.ok((await manage().textContent()).includes(modelHash));
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await page.evaluate(() => window.nativePCB()), before);
  await manage().click();
  await page.evaluate(() => {
    window.openpe.chooseComponentModel = () =>
      new Promise((resolve) => {
        window.finishModelPick = resolve;
      });
  });
  await dialog.getByRole('button', { name: 'Browse STEP for model 1', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.evaluate(() =>
    window.finishModelPick({ path: '${KIPRJMOD}/models/' + 'c'.repeat(64) + '.step' }),
  );
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await page.evaluate(() => window.nativePCB()),
    before,
    'Closing the model browser rejects a late picker result.',
  );
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/assignment-preview-main.png' });
  await page.getByRole('button', { name: 'Browse footprints', exact: true }).click();
  const wurth = 'Inductor_SMD_Wurth:L_Wurth_WE-DD-7345straight';
  await footprintDialog.getByRole('combobox', { name: 'Library source', exact: true }).click();
  const sources = page.getByRole('listbox', { name: 'Library source', exact: true });
  const kicad = sources.getByRole('option', { name: 'KiCad', exact: true, selected: true });
  await kicad.waitFor();
  assert.deepEqual(await sources.getByRole('option').allTextContents(), ['KiCad', 'HQ Online · NextPCB', 'JLCPCB · EasyEDA']);
  await kicad.click();
  await footprintDialog.getByRole('textbox', { name: 'Search footprints', exact: true }).fill(wurth);
  await footprintDialog.getByRole('button', { name: 'Search', exact: true }).click();
  await footprintDialog.locator('.library-detail-id').filter({ hasText: wurth }).waitFor();
  await footprintDialog.locator('.footprint-preview').waitFor();
  await footprintDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await browse().click();
  const modelSearch = modelChooser.getByRole('textbox', { name: 'Search models', exact: true });
  const wurthPreview = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/library-model' && url.searchParams.get('id') === wurth;
  });
  await modelSearch.fill(wurth);
  await modelChooser.getByRole('button', { name: 'Search', exact: true }).click();
  const { meshes: wurthMeshes } = await (await wurthPreview).json();
  assert.equal(
    new Set(
      wurthMeshes
        .flatMap((mesh) => [mesh.color, ...mesh.brep_faces.map((face) => face.color)])
        .filter(Boolean)
        .map((color) => JSON.stringify(color)),
    ).size,
    4,
  );
  await modelChooser.getByRole('button', { name: 'Fit model preview', exact: true }).waitFor();
  await modelSearch.fill('T_EFD25_SMD.step');
  await modelChooser.getByRole('button', { name: 'Search', exact: true }).click();
  await modelChooser
    .locator('.library-detail-id')
    .filter({ hasText: 'EMC_Demo:Wurth_750311591_EFD25' })
    .waitFor();
  await modelChooser.getByRole('button', { name: 'Fit model preview', exact: true }).waitFor();

  const modelFile = 'Jack_4mm_RA_green.step';
  await modelSearch.fill(modelFile);
  await modelChooser.getByRole('button', { name: 'Search', exact: true }).click();
  const exampleModelSelect = modelChooser.getByRole('combobox', { name: '3D model', exact: true });
  await exampleModelSelect.getByText(modelFile, { exact: true }).waitFor();
  await modelChooser.getByRole('button', { name: 'Fit model preview', exact: true }).waitFor();
  await modelChooser.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(await page.evaluate(() => window.nativePCB()), before);

  offlineCatalog = true;
  const importsBefore = libraryImports.length;
  for (const id of ['NextPCB:123_fixture', 'JLCPCB:C7593']) {
    await page.evaluate((id) => window.setOnlinePackage(id), id);
    await page.getByRole('button', { name: 'Browse footprints', exact: true }).click();
    assert.equal(await footprintDialog.locator('.library-detail-id').textContent(), id);
    await footprintDialog.locator('.footprint-preview').waitFor();
    await footprintDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await browse().click();
    assert.equal(await modelChooser.locator('.library-detail-id').textContent(), id);
    await modelChooser.getByRole('button', { name: 'Update', exact: true }).click();
    await modelChooser.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(offlineCatalogRequests, []);
  assert.equal(libraryImports.length, importsBefore, 'Already verified project models need no catalog import.');
  assert.deepEqual(errors, []);
  console.log('Assignment preview', await verifyGraphicsContexts(page));
  console.log(
    'PASS: standalone footprint and STEP previews, placement scene retention, IME guard, responsive layout, shared fields, native model assignment and undo.',
  );
} finally {
  await browser.close();
  server.close();
}
