import { openCanvasContextMenu, runCanvasAction } from '../../test-support/canvas-menu.mjs';
import { observeEditingBackend } from '../../test-support/model-viewport.mjs';
import assert from 'node:assert/strict';
import {
  chooseModelTool,
  chooseSolidOperation,
  startSketchProfiles,
  extrudeProfile,
  modelToolAvailable,
  setModelSelectionCategories,
} from '../support/model-tools.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { BoxGeometry } from 'three';
import { tsImport } from 'tsx/esm/api';
import {
  openDisplayDrawer,
  selectModelView,
  selectModelVisualizationTab,
  assertToolbarSidebarPlacement,
} from '../../test-support/visualization.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Real Core and Assembly viewport in an isolated browser, with mocked library/native ports.
// This never opens Electron or touches project destinations, providers or solvers.
const { createProject } = await tsImport('../../../lib/project/model.ts', import.meta.url);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { modelCadGeometryKey, modelCadColor } = await tsImport(
  '../../../lib/assembly/cad/geometry.ts',
  import.meta.url,
);
const inspectFlyback = process.argv.includes('--flyback-edges');
const flyback =
  inspectFlyback || process.argv.includes('--flyback')
    ? await (await import('../support/flyback-cad.mjs')).flybackFixture(inspectFlyback)
    : null;
const project = flyback?.project ?? createProject();
const boardTint = process.argv.includes('--board-color') ? '#245cca' : undefined;
if (!flyback) {
  project.name = 'Model CAD';
  project.pcb = createEmptyPCB();
  project.pcb.graphics = [
    {
      id: randomUUID(),
      kind: 'polygon',
      layer: 'Edge.Cuts',
      width: 0.05,
      start: { x: 0, y: 0 },
      points: [
        { x: 100, y: 0 },
        { x: 100, y: 76 },
      ],
      end: { x: 0, y: 76 },
    },
  ];
  project.pcb.footprints = [
    {
      id: randomUUID(),
      symbolId: null,
      libraryId: 'Fixture:Model',
      reference: 'J1',
      value: 'Fixture',
      x: 12,
      y: 12,
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [],
      models: [
        {
          path: 'Fixture.step',
          offset: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      ],
    },
  ];
}
const geometry = new BoxGeometry(8, 6, 3);
const model = {
  meshes: [
    {
      color: [0.6, 0.65, 0.7],
      attributes: {
        position: { array: Array.from(geometry.attributes.position.array) },
        normal: { array: Array.from(geometry.attributes.normal.array) },
      },
      index: { array: Array.from(geometry.index.array) },
    },
  ],
};
geometry.dispose();
const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState,useSyncExternalStore}from'react';
import{createRoot}from'react-dom/client';import*as THREE from'three';
import Preview from'./components/assembly/PCBModelPreview';
import {useCanvasModes} from './components/CanvasModeSwitch';
import SidebarToggle from'./components/SidebarToggle';
import{ProjectCore}from'./core/project-core';import{registerProjectCapabilities}from'./core/register-project';
import{createCapabilityHost}from'./api/capabilities';import{registerWorkbenchCapabilities}from'./lib/workbench-capabilities';
import{modelCadFromProject,newModelCadObject}from'./lib/assembly/cad/geometry';import{serializeProject}from'./lib/project/model';import{prepareModelCadObjects}from'./components/assembly/cad/model-cad-preparation';
const core=new ProjectCore(${JSON.stringify(project)}),host=createCapabilityHost({revision:()=>String(core.getSnapshot().revision)});
registerProjectCapabilities(host,core,{prepareModelCad:(objects,signal)=>prepareModelCadObjects(core,objects,signal)});let enabled=true;
registerWorkbenchCapabilities(host,()=>({revision:()=>String(core.getSnapshot().revision),state:()=>core.query('project.snapshot'),
enclosureExportAvailable:()=>core.getSnapshot().sourceDraft!==null?'Apply Source edits.':enabled||'Open Assembly.',
enclosureExport:async signal=>{signal.throwIfAborted();return window.openpe.exportEnclosure({source:serializeProject(core.getSnapshot().project)});}}));
function Harness(){const snapshot=useSyncExternalStore(listener=>core.subscribe(listener),()=>core.getSnapshot());
const modes=useCanvasModes();
const[active,setActive]=useState(true),[sidebarVisible,setSidebarVisible]=useState(true),view=useRef(null);
const[grid,setGrid]=useState(true),[gridSpacing,setGridSpacing]=useState(0.5);
window.cad={core,host,state:()=>({revision:snapshot.revision,undoDepth:snapshot.undoDepth,redoDepth:snapshot.redoDepth,
modelCad:modelCadFromProject(snapshot.project),source:snapshot.source,pcb:JSON.stringify(snapshot.project.pcb)}),
setActive:value=>{enabled=value;setActive(value);},setSidebarVisible,setGrid,setGridSpacing,camera:()=>view.current,
newObject:kind=>newModelCadObject(core.getSnapshot().project.pcb,kind)};window.THREE=THREE;
return <div className="editor" style={{position:'relative',display:'flex',flexDirection:'column',height:'calc(100vh - var(--workbench-gutter))'}}>
<div className="editor-mode-bar"><div className="editor-mode-actions" role="group" aria-label="Project actions"><button className="tool-button" aria-label="List">☷</button><button className="tool-button" aria-label="Git">⑂</button><SidebarToggle visible={sidebarVisible} onToggle={()=>setSidebarVisible(value=>!value)} className="editor-sidebar-toggle"/></div></div>
<div style={{position:'relative',flex:1,minHeight:0}}><Preview canvasModes={modes} board={snapshot.project.pcb} schematic={snapshot.project.schematic}
defaultMaskColor={${JSON.stringify(boardTint)}}
grid={grid} gridSpacing={gridSpacing}
modelCad={modelCadFromProject(snapshot.project)}
onModeChange={mode=>window.modelMode=mode}
revision={String(snapshot.revision)} undoDepth={snapshot.undoDepth} redoDepth={snapshot.redoDepth}
sourcePending={snapshot.sourceDraft!==null} capabilityHost={host} active={active} viewState={view}
sidebarVisible={sidebarVisible} onShowSidebar={()=>setSidebarVisible(true)}/></div></div>};
createRoot(document.getElementById('root')).render(<Harness/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outfile: 'test-results/model-cad-ui.js',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'inspect-model-scene',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]useModelCadTools\.tsx$/ }, async (args) => {
          const source = await readFile(args.path, 'utf8');
          const marker = '  const panel = (';
          assert.ok(source.includes(marker));
          return {
            contents: source.replace(
              marker,
              '  window.modelCadGui = { canvasClick, sketch };\n' + marker,
            ),
            loader: 'tsx',
            resolveDir: path.dirname(args.path),
          };
        });
        plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async (args) => {
          let source = await readFile(args.path, 'utf8');
          const renderMarker = '      const render = () => {';
          assert.ok(
            source.includes(renderMarker),
            'The scene inspection follows the current render callback.',
          );
          source = source.replace(
            renderMarker,
            renderMarker + '\nwindow.scene=scene;window.camera=camera;window.modelOrbit=orbit;',
          );
          const displayMarker = '        const view = displayCamera();';
          assert.ok(source.includes(displayMarker));
          source = source.replace(displayMarker, displayMarker + '\nwindow.renderedCamera=view;');
          return { contents: source, loader: 'tsx', resolveDir: path.dirname(args.path) };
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
const edgesOnly = process.argv.includes('--edges');
const sketchBooleanOnly = process.argv.includes('--sketch-boolean');
const cadKernel =
  flyback || ((edgesOnly || sketchBooleanOnly) && process.env.OPENPE_TEST_MODEL_CAD === '1')
    ? (await import('../../../server/model-cad-kernel.mjs')).createModelCadPreviewService()
    : null;
const colorOnly = process.argv.includes('--color');
const sketchInputOnly = process.argv.includes('--sketch-input');
const deleteActionsOnly = process.argv.includes('--delete-actions');
const sketchPlaneOnly = process.argv.includes('--sketch-plane') || colorOnly;
const sketchPlaneComplete = Symbol('sketch-plane-complete');
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const backend = await observeEditingBackend(page);
  page.setDefaultTimeout(cadKernel ? 45000 : 15000);
  const errors = [];
  const previewRequests = new WeakMap();
  page.on('requestfailed', (request) => previewRequests.get(request)?.abort());
  let requests = 0;
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.addInitScript(() => {
    window.exports = [];
    window.openpe = {
      connection: async () => ({ base: 'http://localhost', token: 'model-cad-test' }),
      exportEnclosure: async (options) => {
        window.exports.push(options);
        return window.cancelExport ? null : { name: 'model.step' };
      },
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/model-cad/preview') {
      const { object } = route.request().postDataJSON();
      if (cadKernel) {
        const control = new AbortController();
        previewRequests.set(route.request(), control);
        try {
          const result = await cadKernel.preview(object, control.signal);
          if (!control.signal.aborted) await route.fulfill({ json: result });
        } catch (error) {
          if (!control.signal.aborted) {
            console.error('CAD preview:', error.message);
            await route.fulfill({ status: 400, json: { error: error.message } });
          }
        } finally {
          previewRequests.delete(route.request());
        }
        return;
      }
      // The isolated GUI test substitutes only the fixed geometry service.
      // Native kernel regressions verify the resulting BREP/STEP surfaces.
      const geometry = new BoxGeometry(object.size.x, object.size.y, object.size.z);
      const meshes = [
        {
          attributes: {
            position: { array: Array.from(geometry.attributes.position.array) },
            normal: { array: Array.from(geometry.attributes.normal.array) },
          },
          index: { array: Array.from(geometry.index.array) },
        },
      ];
      geometry.dispose();
      return route.fulfill({ json: { shapeKey: modelCadGeometryKey(object), meshes } });
    }
    if (
      flyback &&
      (url.pathname === '/api/libraries/footprints' || url.pathname === '/api/library-model')
    )
      return flyback.route(route, url);
    if (url.pathname === '/api/libraries/footprints') {
      requests++;
      return route.fulfill({
        json: { footprint: ['footprint', '"Fixture"', ['model', '"Fixture.step"']] },
      });
    }
    if (url.pathname === '/api/library-model') {
      requests++;
      return route.fulfill({ json: model });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><div id="root"></div>',
    });
  });
  await page.goto('http://localhost');
  assert.equal(await page.evaluate(() => document.compatMode), 'CSS1Compat');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css'))) {
    // esbuild scopes named queries in CSS modules. Match the production
    // bundle's shared container declared in app/layout-editor.css.
    const content = file.text.replace(
      /@container [\w-]+_editor-tools\b/g,
      '@container editor-tools',
    );
    await page.addStyleTag({ content });
  }
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const preview = page.getByRole('region', { name: '3D board preview' });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const state = () => page.evaluate(() => window.cad.state());
  const activate = (active) =>
    page.evaluate((next) => {
      window.cad.setActive(next);
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, active);
  const solids = () => page.evaluate(() => window.cad.state().modelCad?.objects ?? []);
  const sidebar = page.getByRole('complementary', { name: 'Assembly sidebar', exact: true });
  const solidSection = async (name) => {
    await sidebar.getByRole('tab', { name, exact: true }).click();
    await sidebar.getByRole('tabpanel', { name, exact: true }).waitFor();
  };
  const canvas = page.locator('.pcb-model-canvas');
  async function assertDocked() {
    const [drawing, dock] = await Promise.all([canvas.boundingBox(), sidebar.boundingBox()]);
    assert.ok(drawing.width >= 160, 'The dock preserves a usable Assembly drawing area.');
    assert.ok(dock.width >= 224, 'Assembly properties remain readable.');
    assert.ok(
      dock.x >= drawing.x + drawing.width - 1,
      'Assembly properties do not overlay the drawing.',
    );
    assert.ok(dock.y + dock.height <= page.viewportSize().height + 1);
    assert.equal(
      await sidebar.evaluate((element) => element.scrollWidth > element.clientWidth),
      false,
    );
  }
  const cameraState = () =>
    page.evaluate(() => ({
      position: window.camera.position.toArray().map((value) => Number(value.toFixed(8))),
      quaternion: window.camera.quaternion.toArray().map((value) => Number(value.toFixed(8))),
      zoom: window.camera.zoom,
    }));
  async function screenPoint(point) {
    await page.waitForFunction(() => {
      const host = document.querySelector('.pcb-model-canvas');
      const canvas = host?.querySelector('canvas');
      const camera = window.camera;
      if (!host || !canvas || !camera || !host.clientWidth || !host.clientHeight) return false;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      // The renderer sizes its canvas from the host's integer client dimensions.
      // Wait for that resize before mixing its rect with a camera projection.
      if (
        Math.abs(rect.width - host.clientWidth) > 1e-7 ||
        Math.abs(rect.height - host.clientHeight) > 1e-7
      )
        return false;
      const aspect = camera.isOrthographicCamera
        ? (camera.right - camera.left) / (camera.top - camera.bottom)
        : camera.aspect;
      return Number.isFinite(aspect) && Math.abs(aspect - rect.width / rect.height) < 1e-7;
    });
    return page.evaluate(({ x, y, z = 0 }) => {
      const rect = document.querySelector('.pcb-model-canvas canvas').getBoundingClientRect();
      const vector = new window.THREE.Vector3(x, -y, z).project(window.camera);
      return {
        x: rect.left + ((vector.x + 1) * rect.width) / 2,
        y: rect.top + ((1 - vector.y) * rect.height) / 2,
      };
    }, point);
  }
  async function clickWorld(point) {
    const p = await screenPoint(point);
    await page.mouse.click(p.x, p.y);
    return p;
  }
  async function clickSolid(id, local = { x: 0, y: 0, z: null }) {
    const point = await page.evaluate(
      ({ id, local }) => {
        const body = window.cad.state().modelCad.objects.find((item) => item.id === id);
        let mesh;
        window.scene.traverse((node) => {
          if (node.userData.modelCadId === id && !node.userData.modelCadPreview) mesh = node;
        });
        if (!mesh) throw new Error(`Missing CAD mesh ${id}`);
        window.scene.updateMatrixWorld(true);
        const p = mesh.localToWorld(
          new window.THREE.Vector3(local.x, -local.y, local.z ?? body.size.z / 2),
        );
        return { x: p.x, y: -p.y, z: p.z };
      },
      { id, local },
    );
    return clickWorld(point);
  }
  async function sceneMeshState(userData) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    return page.evaluate((userData) => {
      let result = null;
      window.scene.traverse((node) => {
        if (!Object.entries(userData).every(([key, value]) => node.userData[key] === value)) return;
        node.geometry.computeBoundingBox();
        let visible = true;
        for (let ancestor = node; ancestor; ancestor = ancestor.parent)
          visible &&= ancestor.visible;
        result = {
          visible,
          position: node.position.toArray(),
          quaternion: node.quaternion.toArray(),
          bounds: [
            node.geometry.boundingBox.min.toArray(),
            node.geometry.boundingBox.max.toArray(),
          ],
          color: node.material.color.toArray(),
          opacity: node.material.opacity,
        };
      });
      return result;
    }, userData);
  }

  async function setModelFilter(name, checked) {
    await openDisplayDrawer(page, 'Selection');
    await page
      .getByRole('group', { name: 'Selection', exact: true })
      .getByRole('checkbox', { name, exact: true })
      .setChecked(checked);
    await page.keyboard.press('Escape');
  }
  async function waitObjects(count) {
    await page.waitForFunction(
      (count) => (window.cad.state().modelCad?.objects.length ?? 0) === count,
      count,
    );
  }
  async function meshCount() {
    return page.evaluate(() => {
      let count = 0;
      window.scene.traverse((node) => {
        if (node.userData.modelCadId && !node.userData.modelCadPreview) count++;
      });
      return count;
    });
  }
  await page.waitForFunction(
    () =>
      window.scene &&
      document.querySelector('.pcb-model-canvas canvas') &&
      !document.querySelector('.pcb-model-status'),
  );
  const initial = await page.evaluate(() => {
    window.originalCanvas = document.querySelector('.pcb-model-canvas canvas');
    window.originalCamera = window.camera;
    return window.cad.state();
  });
  const originalBackend = await backend();
  async function checkViewport() {
    assert.equal(await backend(), originalBackend);
    assert.equal(
      await page.evaluate(
        () => document.querySelector('.pcb-model-canvas canvas') === window.originalCanvas,
      ),
      true,
    );
    console.log('Retained Assembly viewport', originalBackend);
  }
  await sidebar.waitFor();
  await assertDocked();
  assert.ok(
    await page.evaluate(() => document.body.scrollHeight <= document.body.clientHeight),
    'The standalone editor fits its viewport including the Workbench gutter.',
  );
  const settleSketchCamera = () =>
    page.evaluate(async () => {
      let previous = '',
        stable = 0;
      for (let frame = 0; frame < 180 && stable < 3; frame++) {
        await new Promise(requestAnimationFrame);
        const current = [
          ...window.camera.position.toArray(),
          ...window.camera.quaternion.toArray(),
          ...window.modelOrbit.target.toArray(),
          window.camera.zoom,
        ]
          .map((value) => value.toFixed(7))
          .join(':');
        stable = current === previous ? stable + 1 : 0;
        previous = current;
      }
    });
  if (process.argv.includes('--labels')) {
    const native = () => page.evaluate(() => window.cad.core.getNativeFiles());
    await button('Place box').click();
    const placement = page.locator('.pcb-object-stage .model-tool-popup');
    await placement.getByLabel('Length (mm)', { exact: true }).fill('38');
    await placement.getByLabel('Width (mm)', { exact: true }).fill('24');
    await clickWorld({ x: 48, y: 44 });
    await waitObjects(1);
    await solidSection('Appearance');
    const before = await native();
    const add = button('Add panel label');
    const first = sidebar.getByLabel('Panel label 1 name', { exact: true });
    await add.click();
    assert.ok(await first.evaluate((el) => document.activeElement === el));
    await first.fill('J1  VIN+');
    for (const key of ['Enter', 'Escape', 's']) {
      for (const ime of [{ isComposing: true }, { keyCode: 229 }])
        await first.dispatchEvent('keydown', { key, ctrlKey: key === 's', ...ime });
    }
    assert.equal(await first.inputValue(), 'J1  VIN+');
    assert.deepEqual(await native(), before);
    const pick = button('Pick label position');
    await pick.click();
    assert.equal(await pick.getAttribute('aria-pressed'), 'true');
    await canvas.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
    assert.equal(await pick.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await pick.getAttribute('aria-pressed'), 'false');
    assert.equal(await first.inputValue(), 'J1  VIN+');
    assert.deepEqual(await native(), before);
    await first.focus();
    await pick.click();
    await settleSketchCamera();
    await canvas.click({ position: { x: 8, y: 8 } });
    assert.equal(await pick.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await native(), before);
    await clickSolid((await solids())[0].id, { x: -4, y: -2 });
    await page.waitForFunction(() => window.cad.state().modelCad.objects[0].labels?.length === 1);
    assert.equal(await pick.getAttribute('aria-pressed'), 'false');
    const label = (await solids())[0].labels[0];
    assert.ok(Math.abs(label.x + 4) < 0.4 && Math.abs(label.y + 2) < 0.4, JSON.stringify(label));
    await page.waitForFunction(
      () => window.scene.getObjectByName('Terminal labels')?.children.length === 2,
    );
    const printed = await native();
    assert.notDeepEqual(printed, before);
    await button('Undo').click();
    assert.deepEqual(await native(), before);
    await button('Redo').click();
    assert.deepEqual(await native(), printed);
    await solidSection('Appearance');
    await first.fill('Changed');
    await first.press('Escape');
    assert.equal(await first.inputValue(), 'J1  VIN+');
    await add.click();
    const second = sidebar.getByLabel('Panel label 2 name', { exact: true });
    await second.fill('J2  OUT-');
    await second.press('Enter');
    assert.equal(await second.inputValue(), 'J2  OUT-');
    assert.deepEqual(await native(), printed, 'Overlapping print remains a draft.');
    assert.ok(await button('Place box').isDisabled());
    const offset = sidebar.getByLabel('Panel label 2 Y (mm)', { exact: true });
    await offset.fill('6');
    await offset.blur();
    await page.waitForFunction(() => window.cad.state().modelCad.objects[0].labels?.length === 2);
    assert.deepEqual((await solids())[0].labels[1], {
      text: 'J2  OUT-',
      x: 0,
      y: 6,
      heightMm: 1.5,
      rotation: 0,
    });
    await page.screenshot({ path: `${uiOutput}/model-panel-labels.png`, animations: 'disabled' });
    await button('Remove panel label 2').click();
    await page.waitForFunction(() => window.cad.state().modelCad.objects[0].labels?.length === 1);
    assert.deepEqual(await native(), printed);
    await button('Remove panel label 1').click();
    await page.waitForFunction(() => !window.cad.state().modelCad.objects[0].labels);
    assert.deepEqual(await native(), before);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'Panel labels passed with IME guards, draft retention, undo, redo, face picking, positioning and removal.',
    );
    throw sketchPlaneComplete;
  }
  if (edgesOnly) {
    const waitForShape = (id, preview) =>
      page.waitForFunction(
        ({ id, preview }) => {
          let ready = false;
          window.scene.traverseVisible((node) => {
            // A primitive draft is a Mesh. Prepared geometry is a group of STEP faces.
            if (
              node.isMesh &&
              node.parent.userData.modelCadId === id &&
              node.userData.modelCadPreview === preview
            )
              ready = true;
          });
          return ready;
        },
        { id, preview },
      );
    const capture = async (name) => {
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await preview.screenshot({
        path: `${uiOutput}/model-edges-${name}.png`,
        animations: 'disabled',
      });
    };
    const native = () => page.evaluate(() => window.cad.core.getNativeFiles());
    const menu = page.getByRole('combobox', { name: 'Treat edges', exact: true });
    const sheet = page.getByRole('complementary', { name: 'Edge treatment settings' });
    const apply = button('Apply fillet');
    const radius = sheet.getByLabel('Fillet radius (mm)', { exact: true });
    const countEdges = () => canvas.getAttribute('data-cad-selected-edges');
    const option = (name) => page.getByRole('option', { name, exact: true });
    await button('Place box').click();
    const placement = page.locator('.pcb-object-stage .model-tool-popup');
    await placement.getByLabel('Length (mm)', { exact: true }).fill('30');
    await placement.getByLabel('Width (mm)', { exact: true }).fill('20');
    await placement.getByLabel('Height (mm)', { exact: true }).fill('14');
    await clickWorld({ x: 48, y: 44 });
    await waitObjects(1);
    const [box] = await solids();
    const before = await native();
    const topEdge = () => clickSolid(box.id, { x: 0, y: box.size.y / 2, z: box.size.z / 2 });
    await canvas.press('Escape');
    const filters = sidebar.getByRole('group', { name: 'Selection', exact: true });
    const category = (name) => filters.getByRole('checkbox', { name, exact: true });
    const only = (name) => category(name).click({ button: 'right' });
    assert.equal(await filters.getByRole('combobox').count(), 0);
    assert.deepEqual(await filters.locator('.editor-filter-grid label > span').allTextContents(), [
      'All items',
      'Solids',
      'Faces',
      'Edges',
    ]);
    const panelFor = (type) =>
      sidebar.getByRole('region', { name: `${type} properties`, exact: true });
    const selectAll = () => filters.getByRole('checkbox', { name: 'All items' }).check();
    const topFace = () => clickSolid(box.id, { x: 0, y: 0, z: box.size.z / 2 });
    await category('Faces').dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    assert.ok(await filters.getByRole('checkbox', { name: 'All items' }).isChecked());
    await only('Faces');
    assert.deepEqual(
      await filters.getByRole('checkbox').evaluateAll((fields) => fields.map((el) => el.checked)),
      [false, false, true, false],
    );
    const surface = await screenPoint({ ...box.position, z: box.position.z + box.size.z / 2 });
    await page.mouse.move(surface.x, surface.y);
    await page.waitForFunction(() => {
      let hovered = false;
      window.scene.traverseVisible((node) => {
        if (node.userData.modelCadFaceId === 'profile:top') hovered = true;
      });
      return hovered;
    });
    assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
    await topFace();
    await panelFor('Face').getByText('600.000 mm²', { exact: true }).waitFor();
    assert.deepEqual(await panelFor('Face').locator('td').allTextContents(), [
      '0.000',
      '0.000',
      '1.000',
    ]);
    await capture('face-properties');
    assert.equal(
      await panelFor('Face')
        .getByRole('button', { name: /^(Fillet|Chamfer)$/ })
        .count(),
      0,
    );
    await menu.click();
    await option('Chamfer').click();
    assert.equal(await countEdges(), '4');
    await sheet.getByLabel('Chamfer distance (mm)', { exact: true }).fill('0.8');
    await waitForShape(box.id, true);
    await capture('face-chamfer');
    await button('Apply chamfer').click();
    await sheet.waitFor({ state: 'hidden', timeout: 15000 });
    assert.deepEqual((await solids())[0].edgeTreatment, {
      kind: 'chamfer',
      distanceMm: 0.8,
      edges: [0, 1, 2, 3].map((i) => 'profile:top:' + i),
    });
    await button('Undo').click();
    assert.deepEqual(await native(), before);
    await only('Edges');
    await topEdge();
    await panelFor('Edge').getByText('30.000 mm', { exact: true }).waitFor();
    assert.deepEqual(
      await panelFor('Edge').locator('td').allTextContents(),
      [15, -15].flatMap((x) =>
        [box.position.x + x, box.position.y + 10, box.position.z + 7].map((n) => n.toFixed(3)),
      ),
    );
    await capture('line-properties');
    await only('Solids');
    await topEdge();
    await sidebar.getByLabel('Solid name', { exact: true }).waitFor();
    await only('Edges');
    await topFace();
    assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
    await topEdge();
    await panelFor('Edge').getByText('30.000 mm', { exact: true }).waitFor();
    await capture('edge-properties');
    await selectAll();
    await page.keyboard.down('Alt');
    await topEdge();
    await panelFor('Edge').waitFor();
    await topFace();
    await panelFor('Face').waitFor();
    await page.keyboard.up('Alt');
    await canvas.press('Escape');
    assert.deepEqual(await native(), before);
    const chrome = async () => ({
      tools: await preview
        .locator('.pcb-object-toolbar [aria-label]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
      tabs: await sidebar.getByRole('tab').allTextContents(),
      filters: await sidebar.getByRole('checkbox').count(),
    });
    const idle = await chrome();
    await menu.click();
    await option('Fillet').click();
    await sheet.waitFor();
    assert.deepEqual(await chrome(), idle);
    assert.equal(await sheet.locator('p:not([role="alert"])').count(), 0);
    await capture('start');
    assert.ok(await apply.isDisabled());
    const nearEdge = await screenPoint({
      x: box.position.x,
      y: box.position.y + box.size.y / 2 - 0.5,
      z: box.position.z + box.size.z / 2,
    });
    await page.mouse.move(nearEdge.x, nearEdge.y);
    await page.waitForFunction(
      () => {
        let hovered = false;
        window.scene.traverseVisible((node) => {
          if (node.isMesh && node.userData.modelCadEdgeId === 'profile:top:2') hovered = true;
        });
        return hovered;
      },
      undefined,
      { timeout: 5000 },
    );
    assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
    assert.ok(await apply.isDisabled());
    await capture('hover');
    await radius.fill('3');
    await topEdge();
    assert.equal(await countEdges(), '1');
    assert.equal(
      await sheet.locator('header, [aria-label="Add edge"], [aria-label="Selected edges"]').count(),
      0,
    );
    await panelFor('Edge').getByText('30.000 mm', { exact: true }).waitFor();
    assert.equal(await radius.inputValue(), '3');
    await radius.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    await radius.fill('99');
    assert.ok(await apply.isDisabled());
    const invalidFinish = preview.locator('.pcb-object-stage .workbench-operation-notice');
    await invalidFinish
      .getByRole('alert')
      .filter({ hasText: /fillet radius below .* mm/ })
      .waitFor();
    assert.equal(await sheet.getByRole('alert').count(), 0);
    await capture('size-error');
    await invalidFinish.getByRole('button', { name: 'Dismiss message', exact: true }).click();
    assert.equal(await radius.inputValue(), '99');
    assert.ok(await apply.isDisabled());
    assert.deepEqual(await native(), before);
    await radius.fill('3');
    await waitForShape(box.id, true);
    await capture('picked');
    await apply.click();
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual((await solids())[0].edgeTreatment, {
      kind: 'fillet',
      distanceMm: 3,
      edges: ['profile:top:2'],
    });
    assert.equal((await state()).undoDepth, initial.undoDepth + 2);
    await waitForShape(box.id, false);
    await capture('applied');
    await button('Undo').click();
    await page.waitForFunction(() => !window.cad.state().modelCad.objects[0].edgeTreatment);
    assert.deepEqual(await native(), before);
    await topEdge();
    const edgePanel = sidebar.getByRole('region', { name: 'Edge properties' });
    await edgePanel.waitFor();
    await capture('properties');
    assert.equal(await edgePanel.getByRole('button', { name: /^(Fillet|Chamfer)$/ }).count(), 0);
    await menu.click();
    await option('Fillet').click();
    await topEdge();
    assert.ok(await apply.isDisabled());
    await clickSolid(box.id, { x: box.size.x / 2, y: 0, z: box.size.z / 2 });
    assert.equal(await countEdges(), '1');
    assert.ok(await apply.isEnabled());
    await button('Cancel').click();
    assert.deepEqual(await native(), before);
    await runCanvasAction(page, 'Chamfer');
    await clickSolid(box.id, { x: box.size.x / 2, y: 0, z: box.size.z / 2 });
    assert.equal(await countEdges(), '2');
    await capture('multiple');
    await button('Cancel').click();
    assert.deepEqual(await native(), before);
    await canvas.press('Escape');
    assert.equal(await sidebar.getByRole('region', { name: 'CAD solids' }).count(), 0);
    await sidebar
      .getByRole('img', {
        name: 'Select the board, a component or a CAD solid to inspect its properties.',
      })
      .waitFor();
    await capture('idle');
    await clickSolid(box.id, { x: 0, y: 0, z: box.size.z / 2 });
    await sidebar.getByRole('button', { name: 'Move solid', exact: true }).click();
    const move = page.getByRole('complementary', { name: 'Move solid settings' });
    const x = move.getByLabel('Solid X position (mm)', { exact: true });
    await x.fill('-');
    assert.ok(await button('Apply move').isDisabled());
    await x.fill('52.25');
    await x.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    await x.dispatchEvent('keydown', { key: 'Enter', repeat: true });
    assert.deepEqual(await native(), before);
    await capture('move');
    await x.press('Enter');
    await move.waitFor({ state: 'hidden' });
    assert.deepEqual((await solids())[0].position, { ...box.position, x: 52.25 });
    await button('Undo').click();
    await page.waitForFunction(
      (x) => window.cad.state().modelCad.objects[0].position.x === x,
      box.position.x,
    );
    assert.deepEqual(await native(), before);
    await canvas.press('Escape');
    await clickSolid(box.id, { x: 0, y: 0, z: box.size.z / 2 });
    await sidebar.getByRole('button', { name: 'Move solid', exact: true }).click();
    const pointer = await screenPoint({ x: 60, y: 58 });
    await page.mouse.move(pointer.x, pointer.y);
    const y = move.getByLabel('Solid Y position (mm)', { exact: true });
    const pointerX = Number(await x.inputValue());
    const pointerY = Number(await y.inputValue());
    assert.notEqual(pointerX, box.position.x);
    await x.fill('18.25');
    await x.press('Escape');
    assert.equal(Number(await x.inputValue()), pointerX);
    await x.fill('64.25');
    await button('Apply move').click();
    await move.waitFor({ state: 'hidden' });
    assert.deepEqual((await solids())[0].position, { ...box.position, x: 64.25, y: pointerY });
    await button('Undo').click();
    await page.waitForFunction(
      (x) => window.cad.state().modelCad.objects[0].position.x === x,
      box.position.x,
    );
    assert.deepEqual(await native(), before);

    await button('Place cylinder').click();
    await placement.getByLabel('Diameter (mm)', { exact: true }).fill('8');
    await placement.getByLabel('Height (mm)', { exact: true }).fill('30');
    await clickWorld({ x: 47, y: 45 });
    await waitObjects(2);
    const cylinder = (await solids())[1];
    const pair = await native();
    await canvas.press('Escape');
    await only('Edges');
    await clickSolid(cylinder.id, { x: 0, y: 4, z: 15 });
    await panelFor('Edge').getByText('4.000 mm', { exact: true }).waitFor();
    await panelFor('Edge').getByText('25.133 mm', { exact: true }).waitFor();
    assert.deepEqual(
      await panelFor('Edge').locator('td').allTextContents(),
      [cylinder.position.x, cylinder.position.y, cylinder.position.z + 15].map((n) => n.toFixed(3)),
    );
    await capture('rim-properties');
    assert.equal(await canvas.getAttribute('data-cad-selection-count'), '1');
    await canvas.press('Escape');
    await selectAll();
    assert.deepEqual(await native(), pair);
    await menu.click();
    await option('Fillet').click();
    await clickSolid(cylinder.id, { x: 0, y: 4, z: 15 });
    assert.equal(await countEdges(), '1');
    await radius.fill('1');
    await waitForShape(cylinder.id, true);
    await apply.click();
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual((await solids())[1].edgeTreatment, {
      kind: 'fillet',
      distanceMm: 1,
      edges: ['profile:top:0'],
    });
    await button('Undo').click();
    await page.waitForFunction(() => !window.cad.state().modelCad.objects[1].edgeTreatment);
    assert.deepEqual(await native(), pair);

    await canvas.press('Escape');
    await chooseSolidOperation(page, 'Union');
    assert.deepEqual(await chrome(), idle);
    await page.getByRole('combobox', { name: 'Boolean operation', exact: true }).click();
    await option('Difference').click();
    await clickSolid(box.id, { x: 10, y: 2, z: 7 });
    const operands = page.getByRole('region', { name: 'Boolean operands' });
    const roles = () => operands.locator('.select-value').allTextContents();
    assert.ok(await button('Combine solids').isDisabled());
    await operands.getByRole('combobox', { name: 'Boolean tool' }).click();
    await page.getByRole('option').filter({ hasText: cylinder.name }).click();
    assert.deepEqual(await roles(), [box.name, cylinder.name]);
    await button('Swap operands').click();
    assert.deepEqual(await roles(), [cylinder.name, box.name]);
    await button('Swap operands').click();
    assert.deepEqual(await native(), pair);
    await page.waitForFunction(() => {
      let ghost = false;
      window.scene.traverseVisible((node) => {
        if (node.userData.modelCadOperandGhost) ghost = true;
      });
      return ghost;
    });
    await capture('cut');
    await button('Combine solids').click();
    await waitObjects(1);
    const [cut] = await solids();
    assert.equal(cut.boolean.operation, 'difference');
    assert.deepEqual(
      cut.boolean.operands.map(({ shape }) => shape.kind),
      ['box', 'cylinder'],
    );
    await waitForShape(cut.id, false);
    await capture('cut-applied');
    await button('Undo').click();
    await waitObjects(2);
    assert.deepEqual(await native(), pair);

    // Preselection order, not creation or tree order, defines Target and Tool.
    // These two cuts are intentionally different solids.
    await only('Solids');
    for (const reverse of [true, false]) {
      await canvas.press('Escape');
      const pickBox = () => clickSolid(box.id, { x: 10, y: 2, z: 7 });
      const pickCylinder = () => clickSolid(cylinder.id);
      await (reverse ? pickCylinder() : pickBox());
      await page.keyboard.down('Shift');
      try {
        await (reverse ? pickBox() : pickCylinder());
      } finally {
        await page.keyboard.up('Shift');
      }
      assert.equal(await canvas.getAttribute('data-cad-selection-count'), '2');
      await chooseSolidOperation(page, 'Difference');
      assert.deepEqual(
        await roles(),
        reverse ? [cylinder.name, box.name] : [box.name, cylinder.name],
      );
      await button('Combine solids').click();
      await waitObjects(1);
      const [difference] = await solids();
      assert.equal(difference.boolean.operation, 'difference');
      assert.deepEqual(
        difference.boolean.operands.map(({ shape }) => shape.kind),
        reverse ? ['cylinder', 'box'] : ['box', 'cylinder'],
      );
      await waitForShape(difference.id, false);
      await capture(reverse ? 'cylinder-minus-box' : 'box-minus-cylinder');
      await button('Undo').click();
      await waitObjects(2);
      assert.deepEqual(await native(), pair);
    }
    await selectAll();
    await canvas.press('Escape');
    assert.equal(await button('Stock and cuts').count(), 0);
    await button('Place sphere').click();
    await placement.getByLabel('Diameter (mm)', { exact: true }).fill('14');
    assert.equal(await placement.getByRole('textbox').count(), 1);
    await capture('sphere-placement');
    await clickWorld({ x: 17, y: 62 });
    await waitObjects(3);
    const sphere = (await solids())[2];
    assert.equal(sphere.kind, 'sphere');
    assert.deepEqual(sphere.size, { x: 14, y: 14, z: 14 });
    await solidSection('Geometry');
    const diameter = sidebar.getByLabel('Diameter (mm)', { exact: true });
    await diameter.fill('16');
    await diameter.press('Enter');
    await page.waitForFunction(() => window.cad.state().modelCad.objects[2].size.z === 16);
    assert.deepEqual((await solids())[2].size, { x: 16, y: 16, z: 16 });
    await button('Place cone').click();
    await placement.getByLabel('Base diameter (mm)', { exact: true }).fill('16');
    await placement.getByLabel('Height (mm)', { exact: true }).fill('9');
    await capture('cone-placement');
    await clickWorld({ x: 28, y: 62 });
    await waitObjects(4);
    const cone = (await solids())[3];
    assert.equal(cone.kind, 'cone');
    assert.deepEqual(cone.size, { x: 16, y: 16, z: 9 });
    await only('Faces');
    await clickSolid(sphere.id, { x: 0, y: 0, z: 8 });
    await panelFor('Face').getByText('Spherical face').waitFor({ timeout: 4000 });
    assert.equal(await panelFor('Face').getByRole('button', { name: 'Chamfer' }).count(), 0);
    await clickSolid(cone.id, { x: 4, y: 0, z: 0 });
    await panelFor('Face').getByText('Conical face').waitFor({ timeout: 4000 });
    await capture('conical-face');
    await only('Edges');
    await clickSolid(cone.id, { x: 8, y: 0, z: -4.5 });
    await panelFor('Edge').getByText('Base circular edge').waitFor({ timeout: 4000 });
    await capture('cone-edge');
    await only('Solids');
    await clickSolid(sphere.id, { x: 0, y: 0, z: 8 });
    await page.keyboard.down('Shift');
    try {
      await clickSolid(cone.id, { x: 4, y: 0, z: 0 });
    } finally {
      await page.keyboard.up('Shift');
    }
    await chooseSolidOperation(page, 'Union');
    assert.deepEqual(await roles(), [sphere.name, cone.name]);
    await button('Combine solids').click();
    await waitObjects(3);
    const union = (await solids())[2];
    assert.deepEqual(
      union.boolean.operands.map((o) => o.shape.kind),
      ['sphere', 'cone'],
    );
    await waitForShape(union.id, false);
    await capture('sphere-cone-union');
    for (const size of [4, 3, 3, 2]) {
      await button('Undo').click();
      await waitObjects(size);
    }
    assert.deepEqual(await native(), pair);
    await selectAll();
    await button('Create sketch').click();
    await button('Start sketch').click();
    await button('Draw rectangle').click();
    await settleSketchCamera();
    await clickWorld({ x: 18, y: 22 });
    await clickWorld({ x: 36, y: 36 });
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    await page.getByLabel('Extrusion distance (mm)', { exact: true }).fill('8');
    await button('Create solid').click();
    await waitObjects(3);
    assert.equal((await solids())[2].kind, 'extrusion');
    const extruded = await native();
    await menu.click();
    await option('Fillet').click();
    const extrusion = (await solids())[2];
    await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
    assert.equal(await countEdges(), '1');
    await radius.fill('2');
    await waitForShape((await solids())[2].id, true);
    await radius.press('Enter');
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual((await solids())[2].edgeTreatment, {
      kind: 'fillet',
      distanceMm: 2,
      edges: ['profile:top:0'],
    });
    await button('Undo').click();
    await page.waitForFunction(() => !window.cad.state().modelCad.objects[2].edgeTreatment);
    assert.deepEqual(await native(), extruded);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      `PASS: Assembly box, rim and extrusion fillets, face chamfer, dimension errors, sphere and cone, precise move, ordered cut and native undo (${cadKernel ? 'bundled CAD kernel' : 'mock geometry'}).`,
    );
    throw sketchPlaneComplete;
  }
  if (process.argv.includes('--profile')) {
    const native = () => page.evaluate(() => window.cad.core.getNativeFiles());
    const before = await native();
    const popup = page.locator('.pcb-object-stage .model-tool-popup');
    const tool = page.getByRole('region', { name: /^(Sketch tools|Feature settings)$/ });
    const toolbar = preview.getByRole('group', { name: 'Assembly tools', exact: true });
    assert.equal((await toolbar.innerText()).trim(), '', 'The Assembly toolbar uses icons only.');
    const measure = toolbar.getByRole('button', { name: 'Measure distance' });
    await measure.click();
    const readout = preview.locator('.measurement-distance');
    await readout.getByText('Select a start point').waitFor();
    await readout.getByRole('button', { name: 'Close measurement' }).click();
    await readout.waitFor({ state: 'hidden' });
    assert.deepEqual(await native(), before);
    const sketchStart = toolbar.getByRole('button', { name: 'Create sketch' });
    assert.equal(
      await sketchStart.locator('svg').evaluate((svg) => svg.getBoundingClientRect().width),
      17,
    );
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await toolbar.screenshot({
      path: `${uiOutput}/model-toolbar-dark.png`,
      animations: 'disabled',
    });
    assert.equal(
      await sketchStart.evaluate((node) => getComputedStyle(node).color),
      await button('Place box').evaluate((node) => getComputedStyle(node).color),
    );
    await page.evaluate((theme) => {
      if (theme) document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    }, theme);
    const menu = toolbar.getByRole('combobox', { name: 'Boolean operations', exact: true });
    await menu.focus();
    await menu.evaluate((trigger) =>
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 229 }),
      ),
    );
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await menu.press('ArrowDown');
    assert.ok(await page.getByRole('option', { name: 'Union', exact: true }).isDisabled());
    await preview.screenshot({ path: `${uiOutput}/model-boolean-menu.png` });
    await menu.press('Escape');
    assert.equal(await page.getByRole('combobox', { name: 'Modify solids' }).count(), 0);
    assert.equal(await button('Stock and cuts').count(), 0);
    for (const action of ['Place box', 'Place cylinder', 'Place sphere', 'Place cone']) {
      await button(action).click();
      await popup.waitFor();
      assert.equal(await sidebar.locator('.editor-tool-sheet').count(), 0);
      assert.equal(
        await popup.evaluate(
          (node) =>
            node.getBoundingClientRect().left - node.parentElement.getBoundingClientRect().left,
        ),
        12,
      );
      await button('Cancel').click();
    }
    await button('Create sketch').click();
    const preset = tool.getByRole('combobox', { name: 'Sketch profile', exact: true });
    await preset.press('ArrowDown');
    await preset.press('End');
    await preset.press('Enter');
    await tool.getByLabel('Bore diameter (mm)', { exact: true }).fill('5.5');
    assert.equal(await button('Use profile').isDisabled(), true);
    await tool.getByLabel('Bore diameter (mm)', { exact: true }).fill('2.5');
    await preview.screenshot({ path: `${uiOutput}/model-hexagon-preset.png` });
    await button('Use profile').click();
    await button('Extrude sketch').click();
    await tool.getByLabel('Extrusion distance (mm)', { exact: true }).fill('30');
    await tool.getByRole('button', { name: 'Create solid', exact: true }).click();
    await waitObjects(1);
    const original = (await solids())[0];
    assert.equal(original.boolean.operands[0].shape.profile.points.length, 6);
    assert.equal(original.boolean.operands[1].shape.profile.kind, 'circle');
    const saved = await native();
    await sidebar.getByRole('button', { name: 'Edit sketch', exact: true }).click();
    await page.waitForFunction(
      () =>
        window.modelCadGui.sketch?.phase === 'sketch' &&
        window.modelCadGui.sketch.placement?.length,
    );
    assert.deepEqual(await native(), saved);
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.contours.length), 2);
    await page.getByRole('group', { name: 'Sketch dimensions and references' }).waitFor();
    assert.equal(await page.locator('[data-outline="profile"]').count(), 2);
    assert.equal(await button('Select sketch contour').getAttribute('aria-pressed'), 'true');
    assert.equal(await button('Draw rectangle').getAttribute('aria-pressed'), 'false');
    const finishCommand = button('Finish sketch');
    assert.equal(await finishCommand.innerText(), 'Finish');
    assert.ok(await finishCommand.locator('svg').isHidden());
    const exitCommand = button('Exit sketch');
    assert.equal(await exitCommand.innerText(), 'Exit');
    await button('Close sketch settings').click();
    assert.ok(await button('Show sketch settings').isVisible());
    assert.ok(await finishCommand.isVisible());
    assert.equal(await page.locator('[data-outline="profile"]').count(), 2);
    await button('Show sketch settings').click();
    assert.ok(await popup.isVisible());
    const hole = await page.locator('[data-outline="profile"]').last().boundingBox();
    await page.mouse.click(hole.x + hole.width / 2, hole.y + hole.height / 2);
    const picked = tool.getByLabel('Sketch diameter (mm)', { exact: true });
    assert.equal(Number(await picked.inputValue()), 2.5);
    await picked.fill('3.5');
    await button('Cancel sketch operation').click();
    assert.equal(await button('Select sketch contour').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-outline="profile"]').count(), 2);
    assert.deepEqual(await native(), saved);
    assert.equal(await canvas.locator('canvas').count(), 1);
    const viewport = page.viewportSize();
    try {
      await page.setViewportSize({ width: 736, height: 600 });
      const tools = page.getByRole('group', { name: 'Sketch commands' });
      const refs = button('Visualization');
      const selection = sidebar.getByRole('group', { name: 'Selection', exact: true });
      const gridSnap = selection.getByRole('checkbox', { name: 'Grid snap' });
      await sidebar.getByRole('checkbox', { name: 'PCB layers in sketch' }).waitFor();
      assert.equal(await refs.getAttribute('aria-expanded'), 'true');
      assert.ok(await selection.getByRole('checkbox', { name: 'Drill snap' }).isChecked());
      assert.ok(await gridSnap.isChecked());
      await gridSnap.uncheck();
      assert.equal(await gridSnap.isChecked(), false);
      await gridSnap.check();
      assert.equal(await sidebar.getByRole('tab', { name: 'Views' }).count(), 0);
      await page.waitForFunction(() => {
        const outer = document.querySelector('[data-outline="profile"]');
        const frame = outer.ownerSVGElement.getBoundingClientRect();
        const outline = outer.getBoundingClientRect();
        return (
          frame.width <= 430 &&
          outline.left > frame.left &&
          outline.right < frame.right &&
          outline.top > frame.top &&
          outline.bottom < frame.bottom
        );
      });
      await preview.screenshot({ path: `${uiOutput}/model-sketch-compact.png` });
      assert.ok(await finishCommand.locator('svg').isVisible());
      assert.ok(await finishCommand.locator('span').isHidden());
      const layout = await tools.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const boxes = Array.from(el.querySelectorAll('button'), (b) =>
          b.getBoundingClientRect(),
        ).filter((b) => b.width);
        return {
          width: bounds.width,
          boxes: boxes.map((b) => [b.left - bounds.left, b.right - bounds.left]),
        };
      });
      assert.ok(
        layout.boxes.every(
          ([left, right], i) =>
            left >= 0 && right <= layout.width && (!i || layout.boxes[i - 1][1] <= left),
        ),
        'The compact sketch toolbar should fit without overlap. ' + JSON.stringify(layout),
      );
      const components = sidebar.getByRole('checkbox', { name: 'Components in sketch' });
      await components.uncheck();
      await refs.click();
      assert.ok(await components.isHidden());
      await refs.click();
      assert.equal(await components.isChecked(), false);
      await components.check();
      assert.ok(await components.isChecked());
      await page.setViewportSize({ width: 580, height: 600 });
      const strip = tools.locator('.editor-tool-scroll');
      const finish = button('Finish sketch');
      await strip.hover();
      await page.mouse.wheel(0, 480);
      await page.waitForFunction(
        () => document.querySelector('[data-sketch-tools] .editor-tool-scroll').scrollLeft > 0,
      );
      const [last, exit, pinned, frame] = await Promise.all([
        button('Align view to sketch').boundingBox(),
        exitCommand.boundingBox(),
        finish.boundingBox(),
        tools.boundingBox(),
      ]);
      assert.ok(
        last.x + last.width <= exit.x &&
          exit.x + exit.width <= pinned.x &&
          pinned.x + pinned.width <= frame.x + frame.width,
      );
      await button('Measure sketch').click();
      await button('Done measuring').click();
      const fitted = await cameraState();
      await canvas.hover();
      await page.mouse.wheel(0, -120);
      await page.waitForFunction((before) => window.camera.zoom !== before, fitted.zoom);
      const chosenZoom = (await cameraState()).zoom;
      await page.setViewportSize({ width: 820, height: 600 });
      await page.waitForFunction(
        () => document.querySelector('.pcb-model-canvas').clientWidth > 470,
      );
      assert.equal((await cameraState()).zoom, chosenZoom, 'Retain the user’s chosen sketch zoom.');
    } finally {
      await page.setViewportSize(viewport);
    }
    await button('Align view to sketch').click();
    await canvas.focus();
    const workplaneId = () =>
      page.evaluate(() => {
        let id;
        window.scene.traverse((node) => {
          if (node.userData.modelCadSketchPlane) id = node.uuid;
        });
        return id;
      });
    const sectionId = await workplaneId();
    assert.ok(sectionId);
    await canvas.hover();
    await page.waitForFunction(() => window.modelCadGui.sketch.cursor != null);
    await page.mouse.move(350, 240);
    assert.equal(
      await workplaneId(),
      sectionId,
      'The crosshair keeps the same workplane geometry.',
    );
    await canvas.dispatchEvent('keydown', {
      key: 'm',
      code: 'KeyM',
      isComposing: true,
      keyCode: 229,
      bubbles: true,
    });
    assert.equal(await button('Done measuring').count(), 0);
    await canvas.press('m');
    const reading = tool
      .getByRole('region', { name: 'Sketch measurement' })
      .getByText('2.5 mm', { exact: true });
    await reading.waitFor();
    const measuredView = await cameraState();
    await activate(false);
    await activate(true);
    await reading.waitFor();
    assert.deepEqual(await cameraState(), measuredView);
    assert.deepEqual(await native(), saved);
    const capture = () =>
      page.evaluate(async () => {
        let png;
        window.openpe.exportImage = async (image) => {
          png = image.dataUrl;
          return null;
        };
        try {
          await window.cad.host.execute('workbench.exportModelImage', {}, { actor: 'human' });
          if (!png?.startsWith('data:image/png;base64,')) throw new Error('Empty image');
          const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(png));
          return Array.from(new Uint8Array(bytes));
        } finally {
          delete window.openpe.exportImage;
        }
      });
    const visible = await capture();
    const opacity = sidebar.getByRole('slider', { name: 'Sketch reference opacity' });
    await opacity.press('Home');
    assert.equal(await opacity.inputValue(), '0');
    assert.deepEqual(await capture(), visible, 'Draft reference visibility stays out of PNG.');
    await opacity.fill('52');
    await canvas.press('m');
    await button('Finish sketch').waitFor();
    assert.equal(
      await page
        .getByRole('group', { name: 'Sketch dimensions and references' })
        .locator('text')
        .count(),
      0,
    );
    assert.deepEqual(await native(), saved);
    await button('Select sketch contour').click();
    const bore = tool.getByLabel('Sketch diameter (mm)', { exact: true });
    assert.equal(Number(await bore.inputValue()), 2.5);
    await preview.screenshot({ path: `${uiOutput}/model-hexagon-face.png` });
    await bore.fill('3');
    await button('Update contour').click();
    await button('Select sketch contour').click();
    const entries = sidebar.getByRole('group', { name: 'Draft profiles' }).getByRole('button');
    assert.equal(await tool.getByRole('combobox', { name: 'Sketch contour' }).count(), 0);
    await entries.last().press('Home');
    assert.ok(await entries.first().evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    const flats = tool.getByLabel('Sketch across flats (mm)', { exact: true });
    assert.equal(Number(await flats.inputValue()), 5.5);
    await flats.fill('6');
    await button('Update contour').click();
    await button('Finish sketch').click();
    assert.equal(await entries.count(), 0, 'Finished profiles leave the dock to Properties.');
    assert.equal(await page.getByRole('region', { name: 'Sketch tools' }).count(), 0);
    assert.equal(await button('Measure sketch').count(), 0);
    assert.equal(await button('Update solid').count(), 0);
    await button('Extrude sketch').click();
    assert.equal(
      Number(await tool.getByLabel('Extrusion distance (mm)', { exact: true }).inputValue()),
      30,
    );
    assert.deepEqual(await native(), saved);
    await tool.getByRole('button', { name: 'Update solid', exact: true }).click();
    await page.waitForFunction(
      () => window.cad.state().modelCad.objects[0].boolean.operands[1].shape.size.x === 3,
    );
    assert.equal((await solids())[0].size.y, 6);
    await solidSection('Geometry');
    const depth = sidebar.getByLabel('Extrusion distance (mm)', { exact: true });
    assert.equal(Number(await depth.inputValue()), 30);
    const stockSize = sidebar.getByLabel('Across flats (mm)', { exact: true });
    const boreSize = sidebar.getByLabel('Bore diameter (mm)', { exact: true });
    assert.equal(Number(await stockSize.inputValue()), 6);
    assert.equal(Number(await boreSize.inputValue()), 3);
    await boreSize.focus();
    await boreSize.fill('6');
    await boreSize.press('Enter');
    await preview
      .getByRole('alert')
      .filter({ hasText: /Bore diameter/ })
      .waitFor();
    assert.equal((await solids())[0].boolean.operands[1].shape.size.x, 3);
    await boreSize.press('Escape');
    await stockSize.focus();
    await stockSize.fill('7');
    await stockSize.press('Enter');
    await page.waitForFunction(() => window.cad.state().modelCad.objects[0].size.y === 7);
    await boreSize.focus();
    await boreSize.fill('3.4');
    await boreSize.press('Enter');
    await page.waitForFunction(
      () => window.cad.state().modelCad.objects[0].boolean.operands[1].shape.size.x === 3.4,
    );
    await preview.screenshot({ path: `${uiOutput}/model-pillar-geometry.png` });
    await depth.fill('36');
    await depth.press('Enter');
    await page.waitForFunction(() => window.cad.state().modelCad.objects[0].size.z === 36);
    assert.deepEqual(
      (await solids())[0].boolean.operands.map((o) => o.shape.size.z),
      [36, 36],
    );
    assert.equal((await solids())[0].id, original.id);
    for (let i = 0; i < 4; i++) await button('Undo').click();
    await page.waitForFunction(
      () => window.cad.state().modelCad.objects[0].boolean.operands[1].shape.size.x === 2.5,
    );
    assert.deepEqual(await native(), saved);
    await button('Undo').click();
    await waitObjects(0);
    assert.deepEqual(await native(), before);
    // An intervening revision must retire the preview and freeze this draft.
    await startSketchProfiles(page);
    const width = tool.getByLabel('Feature Width (mm)', { exact: true });
    await width.focus();
    await width.fill('22.35');
    await activate(false);
    await page.evaluate(async () => {
      const { core, host, newObject } = window.cad;
      const { project, revision } = core.getSnapshot();
      await host.execute(
        'modelCad.add',
        { boardId: project.pcb.id, object: newObject('cylinder') },
        { actor: 'human', expectedRevision: String(revision) },
      );
    });
    await activate(true);
    await preview.getByRole('alert').filter({ hasText: 'project changed' }).waitFor();
    assert.equal(Number(await width.inputValue()), 22.35);
    assert.ok(await width.isDisabled());
    assert.equal(await button('Finish sketch').count(), 0);
    assert.equal(
      await page.getByRole('group', { name: 'Sketch dimensions and references' }).count(),
      0,
    );
    await button('Cancel feature').click();
    await tool.waitFor({ state: 'hidden' });
    assert.equal((await solids()).length, 1);
    await button('Undo').click();
    await waitObjects(0);
    assert.deepEqual(await native(), before);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: retained sketch drafts and readings, stale guards, hexagonal section and bore, face/solid edits and byte-exact undo (kernel mocked).',
    );
    throw sketchPlaneComplete;
  }
  if (inspectFlyback) {
    const { checkFlybackEdges } = await import('../support/flyback-edges.mjs');
    await checkFlybackEdges({
      page,
      button,
      canvas,
      preview,
      sidebar,
      state,
      screenPoint,
      clickWorld,
      settleCamera: settleSketchCamera,
      dir: flyback.dir,
    });
    assert.deepEqual(errors, []);
    throw sketchPlaneComplete;
  }
  if (flyback) {
    const { drawEnclosure, checkSketchCut, checkAssemblyFrame } =
      await import('../support/flyback-cad.mjs');
    const { machineModelCadSolid, modelCadMachining } = await tsImport(
      '../../../lib/assembly/cad/machining.ts',
      import.meta.url,
    );
    const { steps, dir, links } = flyback;
    const capture = (name) =>
      preview.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
    const empty = await page.evaluate(() => window.cad.core.getNativeFiles());
    await checkSketchCut({ page, button, screenPoint, solids, waitObjects });
    const panel = page.getByRole('complementary', { name: /^(Sketch features|Stock and cuts)$/ });
    const featurePanel = sidebar.getByRole('region', { name: 'Stock and cuts', exact: true });
    const featurePicker = featurePanel.getByRole('combobox', { name: 'Solid feature' });
    const waitForFeatureGuide = (visible) =>
      page.waitForFunction((wanted) => {
        let found = false;
        window.scene.traverse((node) => {
          if (node.userData.modelCadSketch && node.isLineSegments) found = true;
        });
        return found === wanted;
      }, visible);
    const property = (name) =>
      featurePanel.getByLabel('Feature ' + name + ' (mm)', { exact: true });
    const values = (...names) =>
      Promise.all(names.map(async (name) => Number(await property(name).inputValue())));
    const field = (label) => panel.getByLabel(label, { exact: true });
    const fill = async (label, value) => {
      await field(label).focus();
      await field(label).fill(String(value));
    };
    const pick = async (label, option) => {
      const trigger = panel.getByRole('combobox', { name: label, exact: true });
      // The shared Select dismisses on ancestor scroll. Let the form finish
      // scrolling to the field before opening its popup.
      await trigger.scrollIntoViewIfNeeded();
      await trigger.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await trigger.click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    const create = panel.getByRole('button', { name: /^Create solid/ });
    assert.equal(await button('Stock and cuts').count(), 0);
    await startSketchProfiles(page, steps[0].origin);
    const width = page.getByLabel('Feature Width (mm)', { exact: true });
    await width.focus();
    await width.fill('');
    assert.ok(await button('Finish sketch').isDisabled());
    await width.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
    await width.press('Escape');
    await button('Exit sketch').click();
    assert.deepEqual(await solids(), []);
    assert.equal((await state()).undoDepth, initial.undoDepth);
    for (const [i, part] of steps.entries()) {
      await startSketchProfiles(page, part.origin, i === 0 ? 'XZ' : 'XY');
      if (i < 2) {
        try {
          await drawEnclosure({ page, button, part, capture, screenPoint });
        } catch (error) {
          await capture('failed');
          console.error(await page.locator('.model-tool-popup').allInnerTexts());
          throw error;
        }
      } else {
        const features = [part.stock, ...part.cuts];
        for (const [index, { shape, center }] of features.entries()) {
          const hex = shape.kind === 'hexagon';
          assert.ok(hex || shape.kind === 'cylinder');
          await extrudeProfile(page, {
            profile: hex ? 'hexagon' : 'circle',
            dimensions: {
              'Center X': center.x,
              'Center Y': center.y,
              ...(hex ? { 'Across flats': shape.acrossFlatsMm } : { Diameter: shape.diameterMm }),
            },
            center: center.z,
            depth: shape.heightMm,
            top: shape.topDiameterMm,
            radius: shape.edgeTreatment?.distanceMm,
            next: index < features.length - 1,
            cut: index > 0,
          });
        }
      }
      const tab = (name) => panel.getByRole('tab', { name, exact: true }).click();
      await tab('General');
      await fill('Solid name', part.name);
      for (const axis of ['x', 'y', 'z'])
        assert.equal(
          Number(await field('Origin ' + axis.toUpperCase()).inputValue()),
          part.origin[axis],
        );
      if (part.footprintId)
        await pick('Linked footprint', new RegExp('^' + links.get(part.footprintId) + '\\b'));
      if (i === 0) await capture('00a-new-general');
      await tab('Appearance');
      await fill('Opacity', Math.round(part.opacity * 100));
      if (part.material !== 'aluminium')
        await pick('Solid material', part.material === 'pmma' ? 'PMMA' : 'Plastic');
      if (part.color) await fill('Solid HEX color', part.color);
      if (i === 1) await capture('04c-new-appearance');
      await tab('Geometry');
      if (i === 2) await capture('06e-new-geometry');
      if (i === 0) {
        const rows = page.getByRole('group', { name: 'Draft profiles' });
        const q1 = rows.getByRole('button', { name: /^Circle / });
        await button('Undo profile edit').click();
        await q1.waitFor({ state: 'detached' });
        assert.equal(await rows.getByRole('button').count(), 16);
        await button('Redo profile edit').click();
        await q1.waitFor();
        assert.equal(await rows.getByRole('button').count(), 17);
        assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await page.waitForFunction(() => {
          let hit = false;
          window.scene.traverse((n) => {
            if (n.isMesh && n.userData.modelCadPreview) hit = true;
          });
          return hit;
        });
        await capture('04-channel-preview');
        const beforeInspect = await cameraState();
        const countersinks = rows.getByRole('button', { name: /Countersink/ });
        assert.equal(await countersinks.count(), 9);
        await countersinks.first().hover();
        await page.waitForFunction(() => window.modelCadGui.sketch?.guides?.length > 0);
        const guides = () => page.evaluate(() => window.modelCadGui.sketch?.guides);
        const firstHole = await guides();
        await countersinks.nth(1).hover();
        assert.notDeepEqual(await guides(), firstHole);
        await capture('04a-find-countersink');
        await create.hover();
        await page.waitForFunction(() => !window.modelCadGui.sketch);
        assert.deepEqual(await cameraState(), beforeInspect);
        assert.equal((await state()).undoDepth, initial.undoDepth);
        assert.equal(await q1.getAttribute('aria-current'), 'true');
        assert.equal(await q1.locator('strong').innerText(), 'Circle');
      }
      await create.click();
      await waitObjects(i + 1);
      const actual = (await solids())[i];
      assert.deepEqual(actual, { ...machineModelCadSolid(part), id: actual.id });
      console.log('GUI:', part.name, part.cuts.length, 'cuts');
      if (i === 1) {
        const beforeBrowse = await cameraState();
        const beforeEdit = (await state()).undoDepth;
        const general = sidebar.getByRole('tabpanel', { name: 'General', exact: true });
        await general.getByRole('button', { name: 'Sketch cut', exact: true }).waitFor();
        assert.equal(await button('Edit sketch').innerText(), 'Sketch');
        assert.equal(await button('Sketch cut').innerText(), 'Cut');
        await canvas.hover();
        await capture('05a-cover-properties');
        await solidSection('Geometry');
        await button('Machining parameters').waitFor();
        assert.deepEqual(await values('Length', 'Width', 'Height'), [112, 94, 3]);
        assert.equal(await general.locator('.layout-owner-action svg').count(), 0);
        assert.equal(await sidebar.locator('[role="tabpanel"] details').count(), 0);
        await canvas.hover();
        await capture('05d-cover-geometry');
        await button('Machining parameters').click();
        const geometryTab = sidebar.getByRole('tabpanel', { name: 'Geometry', exact: true });
        await geometryTab.getByRole('complementary', { name: 'Stock and cuts' }).waitFor();
        assert.equal(await preview.locator('.model-tool-popup:visible').count(), 0);
        assert.equal(await panel.getByLabel('Solid name').count(), 0);
        assert.equal(await panel.getByLabel('Solid material').count(), 0);
        await capture('05f-cover-parameters');
        await fill('Length', 110);
        await button('Sketch stock').click();
        await button('Exit sketch').click();
        assert.equal(Number(await field('Length').inputValue()), 110);
        assert.equal(await preview.locator('.model-tool-popup:visible').count(), 0);
        await button('Cancel machining').click();
        await featurePicker.waitFor();
        assert.deepEqual(await values('Length', 'Width', 'Height'), [112, 94, 3]);
        assert.equal((await state()).undoDepth, beforeEdit);
        await featurePicker.click();
        assert.equal(await page.getByRole('option', { name: /^Circle / }).count(), 4);
        assert.equal(await page.getByRole('option', { name: /^Round-ended slot / }).count(), 5);
        await page.getByRole('option', { name: /^Round-ended slot 1/ }).click();
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [20, 3, 5]);
        assert.deepEqual(await values('Center X', 'Center Y'), [-25, -35.5]);
        await waitForFeatureGuide(true);
        assert.equal((await state()).undoDepth, beforeEdit);
        assert.deepEqual(await cameraState(), beforeBrowse);
        await canvas.hover();
        await capture('05e-vent-properties');
        const ventLength = property('Length');
        await ventLength.fill('1');
        await ventLength.press('Enter');
        assert.ok(await featurePicker.isDisabled());
        await waitForFeatureGuide(false);
        assert.equal(Number(await ventLength.inputValue()), 1);
        // Refocusing restores the raw draft (1) from the formatted value (1.00).
        await ventLength.focus();
        await ventLength.press('ControlOrMeta+a');
        await ventLength.pressSequentially('21');
        assert.equal(await ventLength.inputValue(), '21');
        await ventLength.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
        assert.deepEqual((await solids())[1], actual);
        await ventLength.press('Enter');
        await page.waitForFunction(
          (depth) => window.cad.state().undoDepth === depth,
          beforeEdit + 1,
        );
        const adjusted = modelCadMachining((await solids())[1]);
        const expected = modelCadMachining(actual);
        expected.cuts[4].shape.size.x += 1;
        expected.cuts[5].center.x -= 0.5;
        expected.cuts[6].center.x += 0.5;
        assert.deepEqual(
          adjusted,
          expected,
          'Editing a slot moves both ends and preserves all other features.',
        );
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [21, 3, 5]);
        await button('Undo').click();
        assert.deepEqual((await solids())[1], actual);
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [20, 3, 5]);
        await waitForFeatureGuide(true);
        await featurePicker.click();
        await page.getByRole('option', { name: 'Result', exact: true }).click();
        await waitForFeatureGuide(false);
        await sidebar.getByRole('combobox', { name: 'Operation', exact: true }).waitFor();
        await featurePicker.click();
        await page.getByRole('option', { name: /^1 · Base · Difference/ }).click();
        await button('Edit operand sketch').waitFor();
        await featurePicker.click();
        await page.getByRole('option', { name: /^Stock ·/ }).click();
        assert.deepEqual(await values('Length', 'Width', 'Height'), [112, 94, 3]);
        assert.ok(await button('Machining parameters').isVisible());
        await solidSection('Appearance');
        assert.equal(
          Number(await sidebar.getByLabel('Opacity (%)', { exact: true }).inputValue()) / 100,
          part.opacity,
        );
        await solidSection('General');
        assert.deepEqual(await cameraState(), beforeBrowse);
        assert.equal((await state()).undoDepth, beforeEdit);
        await button('Edit sketch').click();
        const overlay = page.getByRole('group', { name: 'Sketch dimensions and references' });
        await overlay.waitFor();
        assert.equal(await overlay.locator('[data-outline="cut"]').count(), 9);
        const rows = page.getByRole('group', { name: 'Draft profiles' });
        const slots = rows.getByRole('button', { name: /Round-ended slot/ });
        await sidebar.getByText('Profiles', { exact: true }).waitFor();
        assert.equal(await slots.count(), 5);
        assert.equal(
          await slots.first().getAttribute('aria-label'),
          'Round-ended slot 1 20 × 3 mm',
        );
        assert.equal(await slots.first().locator('span').innerText(), '20 × 3 mm');
        assert.ok(
          await rows.evaluate((list) => list.scrollHeight <= list.clientHeight + 1),
          'Show every lid profile in the available sidebar height.',
        );
        assert.equal(
          await page.getByRole('combobox', { name: /Sketch feature|Profile shape/ }).count(),
          0,
        );
        const highlighted = overlay.locator('[data-outline="inspected"]');
        await slots.first().hover();
        await highlighted.waitFor();
        const topSlot = await highlighted.getAttribute('points');
        await slots.nth(1).hover();
        assert.notEqual(await highlighted.getAttribute('points'), topSlot);
        await capture('05c-find-vent');
        await button('Finish sketch').hover();
        await highlighted.waitFor({ state: 'hidden' });
        assert.match(await rows.locator('[aria-current=true]').innerText(), /Stock/);
        const slot = await screenPoint({ x: 75, y: 51, z: 22.7 });
        await page.mouse.click(slot.x, slot.y);
        const sheet = preview.locator('.model-tool-popup');
        const length = sheet.getByLabel('Feature Length (mm)', { exact: true });
        assert.equal(Number(await length.inputValue()), 20);
        await solidSection('Geometry');
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [20, 3, 5]);
        assert.deepEqual(await values('Center X', 'Center Y'), [-25, -35.5]);
        assert.ok(await property('Length').isDisabled());
        await slots.nth(2).click();
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [22, 3, 5]);
        await featurePicker.click();
        await page.getByRole('option', { name: /^Circle 1/ }).click();
        await canvas.hover();
        assert.ok(await property('Diameter').isVisible());
        assert.equal(Number(await length.inputValue()), 22);
        await slots.first().click();
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [20, 3, 5]);
        await solidSection('General');
        await button('Align view to sketch').click();
        const corner = await screenPoint({ x: 44, y: 41, z: 22.7 });
        const popup = await sheet.boundingBox();
        assert.ok(corner.y > popup.y + popup.height + 8, 'The entire cover clears the tool sheet.');
        await capture('06-edit-vent');
        await button('Measure sketch').click();
        const middle = await screenPoint({ x: 121, y: 69.5, z: 22.7 });
        await page.mouse.click(middle.x, middle.y);
        const label = overlay.getByText('22 mm', { exact: true });
        await label.waitFor();
        assert.ok(
          await label.evaluate((node) => {
            const text = node.getBoundingClientRect();
            const cuts = node.ownerSVGElement.querySelectorAll('[data-outline="cut"]');
            return Array.from(cuts).every((cut) => {
              const edge = cut.getBoundingClientRect();
              return (
                text.bottom < edge.top ||
                text.top > edge.bottom ||
                text.left > edge.right ||
                text.right < edge.left
              );
            });
          }),
          'The middle vent length should clear the adjacent slot outlines',
        );
        await capture('06b-middle-vent');
        await button('Done measuring').click();
        assert.equal(Number(await length.inputValue()), 20);
        await length.focus();
        await length.fill('');
        await page
          .getByRole('alert')
          .filter({ hasText: /Length: enter a finite number/ })
          .waitFor();
        await button('Measure sketch').click();
        await button('Toggle right sidebar').click();
        assert.ok(await page.locator('.pcb-object-stage .model-tool-popup').isVisible());
        await button('Toggle right sidebar').click();
        await button('Done measuring').click();
        assert.equal(await length.inputValue(), '');
        assert.ok(await button('Finish sketch').isDisabled());
        await length.focus();
        await length.fill('20');
        await length.blur();
        await length.focus();
        await length.fill('2');
        assert.equal(await button('Finish sketch').isDisabled(), true);
        assert.equal(await overlay.locator('[data-outline="cut"]').count(), 8);
        assert.equal(await overlay.locator('[data-outline="selected"]').count(), 0);
        await length.press('Escape');
        await length.fill('22');
        await solidSection('Geometry');
        assert.equal(Number(await property('Length').inputValue()), 20);
        assert.equal(Number(await length.inputValue()), 22);
        assert.equal(await slots.first().locator('span').innerText(), '22 × 3 mm');
        await capture('06c-vent-comparison');
        await button('Finish sketch').click();
        await button('Extrude sketch').click();
        assert.equal(await rows.count(), 0);
        assert.deepEqual(await values('Length', 'Width', 'Depth'), [20, 3, 5]);
        await button('Fit extrusion').click();
        await capture('06d-cut-extrusion');
        await solidSection('General');
        const depth = page.getByLabel('Feature Depth (mm)', { exact: true });
        await depth.focus();
        await depth.fill('');
        assert.ok(await button('Update solid').isDisabled());
        await button('Edit feature sketch').click();
        assert.equal(Number(await length.inputValue()), 22);
        assert.equal(await overlay.locator('[data-outline="selected"]').count(), 1);
        await button('Measure sketch').click();
        await overlay.getByText('22 mm', { exact: true }).waitFor();
        await button('Done measuring').click();
        await button('Finish sketch').click();
        await button('Extrude sketch').click();
        assert.equal(await depth.inputValue(), '');
        await depth.focus();
        await depth.fill('5');
        await button('Update solid').click();
        await button('Update solid').waitFor({ state: 'hidden' });
        await button('Edit sketch').waitFor();
        assert.equal((await state()).undoDepth, beforeEdit + 1);
        assert.notDeepEqual((await solids())[1], actual);
        await button('Undo').click();
        assert.equal((await state()).undoDepth, beforeEdit);
        assert.deepEqual((await solids())[1], actual);
      }
      if (i === 0) {
        await solidSection('Geometry');
        assert.deepEqual(await values('Length', 'Width', 'Height'), [112, 94, 33]);
        const stockWidth = property('Width');
        await stockWidth.focus();
        await stockWidth.fill('96');
        await stockWidth.press('Enter');
        await page.waitForFunction(() => window.cad.state().modelCad.objects[0].size.y === 96);
        const longer = modelCadMachining((await solids())[0]);
        const unchanged = modelCadMachining(actual);
        assert.deepEqual(longer.stock.shape.size, { x: 112, y: 96, z: 33 });
        assert.deepEqual(longer.cuts, unchanged.cuts);
        await button('Undo').click();
        assert.deepEqual((await solids())[0], actual);
        await featurePicker.click();
        assert.equal(await page.getByRole('option', { name: /^Countersink / }).count(), 9);
        assert.equal(await page.getByRole('option', { name: /^Open slot / }).count(), 5);
        await page.getByRole('option', { name: /^Countersink 1/ }).click();
        assert.ok(await property('Base Ø').isVisible());
        assert.ok(await property('Taper depth').isEditable());
        assert.ok(await property('Taper Z').isEditable());
        assert.deepEqual((await solids())[0], actual);
        await button('Machining parameters').click();
        const currentCut = panel.getByRole('combobox', { name: 'Stock and cuts', exact: true });
        assert.match(await currentCut.innerText(), /^Cut /);
        await pick('Stock and cuts', /^Cut 30 ·/);
        await fill('Center Y', 4);
        await panel.getByRole('button', { name: /^Apply machining/ }).click();
        await panel.waitFor({ state: 'hidden' });
        assert.notDeepEqual((await solids())[0], actual);
        await button('Undo').click();
        assert.deepEqual((await solids())[0], actual);
      }
    }
    const ready = async () =>
      page.waitForFunction(
        () => {
          const ids = new Set();
          window.scene.traverse((n) => {
            if (n.isMesh && n.userData.modelCadId && !n.userData.modelCadPreview)
              ids.add(n.userData.modelCadId);
          });
          return ids.size === 33;
        },
        undefined,
        { timeout: 60000 },
      );
    await ready();
    const fromGui = await solids();
    assert.ok(
      await page.evaluate(() => {
        let segments = 0;
        window.scene.traverse((node) => {
          if (node.userData.modelCadAcrylicRim && node.visible)
            segments += node.geometry.attributes.position.count / 2;
        });
        return segments > 12;
      }),
      'The acrylic lid shows cut edges as well as the outer box in the editing view',
    );
    const bytes = await page.evaluate(() => window.cad.core.getNativeFiles());
    assert.equal((await state()).undoDepth, initial.undoDepth + 33);
    assert.equal((await state()).pcb, initial.pcb);
    await canvas.press('Space');
    const lid = fromGui[1];
    await clickWorld({ ...lid.position, z: lid.position.z + lid.size.z / 2 });
    await solidSection('General');
    assert.equal(await sidebar.getByLabel('Solid name', { exact: true }).inputValue(), lid.name);
    await checkAssemblyFrame(page);
    await capture('07-assembly');
    await selectModelView(page, 'Top view');
    await solidSection('Geometry');
    await checkAssemblyFrame(page);
    await capture('07a-lid-plan');
    await selectModelView(page, 'Isometric view');
    await canvas.press('Space');
    const objects = await selectModelVisualizationTab(page, 'Objects');
    assert.equal(await objects.getByRole('button', { name: 'CAD solids' }).count(), 0);
    const eye = objects.getByRole('checkbox', { name: 'Show CAD solids', exact: true });
    await eye.uncheck();
    await eye.check();
    await capture('08-assembly-objects');
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), bytes);
    await flyback.verify(bytes, fromGui);
    for (let i = 33; i > 0; i--) {
      await button('Undo').click();
      await waitObjects(i - 1);
    }
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), empty);
    await page.evaluate(
      async ({ boardId, parts }) => {
        for (const part of parts)
          await window.cad.host.execute(
            'modelCad.machine',
            { boardId, mode: 'add', part },
            { actor: 'agent' },
          );
      },
      { boardId: project.pcb.id, parts: steps.map((part, i) => ({ ...part, id: fromGui[i].id })) },
    );
    await waitObjects(33);
    await ready();
    assert.deepEqual(await solids(), fromGui);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), bytes);
    assert.equal((await state()).pcb, initial.pcb);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: redrew the channel and lid from sketches and assembled all 33 solids on the EMC PCB, edited a buried cut, undid all solids and rebuilt identical native files through generic Agent operations.',
    );
    throw sketchPlaneComplete;
  }
  if (process.argv.includes('--board-color')) {
    const properties = sidebar.getByRole('region', { name: 'Board properties', exact: true });
    const swatch = properties.getByRole('button', { name: 'Solder mask color', exact: true });
    const palette = page.getByRole('dialog', { name: 'Solder mask color', exact: true });
    const blue = palette.getByRole('option', { name: 'Blue', exact: true });
    const hex = properties.getByRole('textbox', { name: 'HEX color', exact: true });
    const reset = palette.getByRole('button', { name: 'Reset', exact: true });
    const swatchColor = () =>
      swatch.locator('span').evaluate(
        (node) =>
          '#' +
          node.style.backgroundColor
            .match(/\d+/g)
            .map((value) => Number(value).toString(16).padStart(2, '0'))
            .join(''),
      );
    await swatch.waitFor({ state: 'hidden' });
    await selectModelView(page, 'Top view');
    await clickWorld({ x: 50, y: 38, z: 0.8 });
    await swatch.waitFor();
    const row = properties.getByRole('group', { name: 'Solder mask', exact: true });
    const colorField = row.locator('.color-field-value');
    const thicknessField = properties.locator('.quantity-input');
    async function assertAlignedColorRow() {
      const { centers, widths, overflow } = await row.evaluate((element) => {
        const parts = element.querySelectorAll('.model-board-mask-label, input, button');
        const bounds = [...parts].map((part) => part.getBoundingClientRect());
        return {
          centers: bounds.map(({ top, bottom }) => (top + bottom) / 2),
          widths: [element.clientWidth, ...bounds.map(({ width }) => width)],
          overflow: element.scrollWidth - element.clientWidth,
        };
      });
      assert.ok(
        Math.max(...centers) - Math.min(...centers) <= 1,
        JSON.stringify({ centers, widths }),
      );
      assert.ok(overflow <= 1);
      const colorBounds = await colorField.boundingBox();
      const thicknessBounds = await thicknessField.boundingBox();
      for (const dimension of ['x', 'width', 'height']) {
        assert.ok(
          Math.abs(colorBounds[dimension] - thicknessBounds[dimension]) <= 0.5,
          `Expected matching ${dimension}: ${JSON.stringify({ colorBounds, thicknessBounds })}`,
        );
      }
    }
    await assertAlignedColorRow();
    const grip = page.getByRole('button', {
      name: 'Resize assembly properties width',
      exact: true,
    });
    await grip.press('ArrowRight');
    await grip.press('ArrowRight');
    assert.ok(Math.abs((await sidebar.boundingBox()).width - 280) <= 1);
    await assertAlignedColorRow();
    assert.ok(
      await properties
        .locator('.layout-field > span:first-child')
        .evaluate(
          (label) =>
            label.getBoundingClientRect().height <=
            parseFloat(getComputedStyle(label).lineHeight) + 1,
        ),
      'Board thickness stays on one line at the minimum sidebar width.',
    );
    // Let the sidebar resize and its queued OrbitControls update finish before sampling the view.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const before = await state();
    const beforeCamera = await cameraState();
    const existing = await swatchColor();
    assert.equal(existing, boardTint);
    const maskMeshes = () =>
      page.evaluate(() =>
        window.scene.getObjectByName('mask').children.map(({ geometry, material }) => ({
          geometry: geometry.uuid,
          material: material.uuid,
          color: `#${material.color.getHexString()}`,
        })),
      );
    const original = await maskMeshes();
    assert.equal(original.length, 2);
    assert.ok(original.every(({ color }) => color === existing));
    assert.equal(await properties.getByRole('button', { name: /reset/i }).count(), 0);
    await swatch.press('Enter');
    await palette.waitFor();
    assert.equal(await reset.isDisabled(), true);
    await palette.getByRole('option', { name: 'Green', exact: true }).click();
    assert.equal(await swatchColor(), '#418c7c');
    await swatch.click();
    await reset.click();
    assert.equal(await swatchColor(), existing);
    assert.deepEqual(await maskMeshes(), original);
    await swatch.click();
    const nextColor = '#1d4ed8';
    await blue.click();
    assert.equal(await hex.inputValue(), '#1D4ED8');
    await palette.waitFor({ state: 'hidden' });
    assert.equal(await swatch.evaluate((node) => node === document.activeElement), true);
    assert.deepEqual(
      await maskMeshes(),
      original.map((mesh) => ({ ...mesh, color: nextColor })),
    );
    assert.deepEqual(await state(), before);
    assert.deepEqual(await cameraState(), beforeCamera);
    const display = await selectModelVisualizationTab(page, 'Objects');
    const maskSwatch = display
      .locator('.editor-visibility-row')
      .filter({ has: page.getByRole('checkbox', { name: 'Show solder mask', exact: true }) })
      .locator('.editor-visibility-swatch');
    assert.equal(
      await maskSwatch.evaluate((node) => node.style.backgroundColor),
      'rgb(29, 78, 216)',
    );
    await hex.fill('A1B2C3');
    await hex.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
    assert.equal(await swatchColor(), nextColor, 'IME Enter leaves the accepted color intact.');
    await hex.press('Enter');
    assert.equal(await swatchColor(), '#a1b2c3');
    assert.equal(await hex.inputValue(), '#A1B2C3');
    const hexColor = '#ff1e10';
    await hex.fill(hexColor);
    await hex.press('Tab');
    assert.equal(await swatchColor(), hexColor);
    assert.equal(await hex.inputValue(), '#FF1E10');
    assert.deepEqual(
      await maskMeshes(),
      original.map((mesh) => ({ ...mesh, color: hexColor })),
    );
    await hex.fill('#broken');
    await hex.press('Enter');
    assert.equal(await hex.getAttribute('aria-invalid'), 'true');
    assert.equal(await swatchColor(), hexColor);
    await hex.press('Escape');
    assert.equal(await hex.inputValue(), '#FF1E10');
    assert.equal(await hex.getAttribute('aria-invalid'), 'false');
    assert.deepEqual(await cameraState(), beforeCamera);
    await page.evaluate(() => window.cad.setSidebarVisible(false));
    await sidebar.waitFor({ state: 'hidden' });
    await page.evaluate(() => window.cad.setSidebarVisible(true));
    await swatch.waitFor();
    assert.equal(await swatchColor(), hexColor);
    await swatch.click();
    await palette.waitFor();
    await palette.screenshot({ path: `${uiOutput}/assembly-solder-mask-palette.png` });
    await reset.click();
    await palette.waitFor({ state: 'hidden' });
    assert.equal(await swatchColor(), existing);
    assert.equal(await hex.inputValue(), existing.toUpperCase());
    assert.deepEqual(await maskMeshes(), original);
    assert.deepEqual(await state(), before);
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
    await assertAlignedColorRow();
    await swatch.locator('svg').click();
    await palette.waitFor();
    await sidebar.screenshot({ path: `${uiOutput}/assembly-color-menu-dark.png` });
    await page.keyboard.press('Escape');
    await palette.waitFor({ state: 'hidden' });
    await properties.locator('.model-properties-body').screenshot({
      path: `${uiOutput}/assembly-solder-mask-hex.png`,
    });
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: aligned board fields, HEX and picker edits, validation, IME, reset, and retained Assembly camera and native data.',
    );
    throw sketchPlaneComplete;
  }
  if (process.argv.includes('--ground')) {
    const ruler = page.getByRole('img', { name: /^3D scale:/ });
    await ruler.waitFor();
    const before = await state();
    const floorFrame = () =>
      page.evaluate(() => {
        const surface = window.scene.getObjectByName('model-ground').children[0];
        return [
          ...surface.getWorldPosition(new window.THREE.Vector3()).toArray(),
          ...surface.scale.toArray(),
        ];
      });
    const originalFloor = await floorFrame();
    const groundState = () =>
      page.evaluate(() => {
        const root = window.scene.getObjectByName('model-ground');
        return { visible: root.visible, objects: root.children.length };
      });
    assert.deepEqual(await groundState(), { visible: true, objects: 5 });
    assert.deepEqual(
      await page.evaluate(() => {
        const floor = window.scene.getObjectByName('model-ground');
        return floor.children[3].getWorldPosition(new window.THREE.Vector3()).toArray().slice(0, 2);
      }),
      [50, -38],
      'Ground axes intersect at the PCB outline center.',
    );
    const rulerBox = await ruler.boundingBox();
    assert.ok(
      rulerBox.width <= 112 && rulerBox.height <= 116,
      'The corner ruler keeps a compact footprint.',
    );
    const captionAnchor = await ruler
      .locator('.model-scale-value')
      .evaluate((node) => [node.getAttribute('x'), node.getAttribute('y')]);
    assert.equal(
      await page.evaluate(() =>
        ['x', 'y'].every(
          (axis) => window.scene.getObjectByName(`model-ground-axis-${axis}`)?.isMesh === true,
        ),
      ),
      true,
      'The floor uses colored strips for both axes, without letter annotations.',
    );
    assert.equal(
      await page.evaluate(
        () =>
          window.scene
            .getObjectByName('model-ground')
            .children[0].getWorldPosition(new window.THREE.Vector3()).z,
      ),
      -JSON.parse(before.pcb).thickness / 2 - 0.05,
      'The ground sits directly below the PCB underside.',
    );
    const orbitPosition = await page.evaluate(() => {
      const { camera, modelOrbit, THREE } = window;
      const position = camera.position.toArray();
      camera.position.copy(modelOrbit.target).add(new THREE.Vector3(12, -12, 12));
      modelOrbit.update();
      return position;
    });
    await page.waitForFunction(() => {
      const { camera, renderedCamera, modelOrbit, scene, THREE } = window;
      if (!renderedCamera || renderedCamera === camera) return false;
      if (camera.position.distanceTo(modelOrbit.target) > 21) return false;
      const floor = scene.getObjectByName('model-ground').children[0];
      camera.updateMatrixWorld(true);
      return [-0.5, 0.5].every((x) =>
        [-0.5, 0.5].every((y) => {
          const corner = floor.localToWorld(new THREE.Vector3(x, y, 0));
          const orbit = corner.clone().project(camera);
          const rendered = corner.project(renderedCamera);
          return (
            rendered.z > -1 &&
            rendered.z < 1 &&
            Math.hypot(rendered.x - orbit.x, rendered.y - orbit.y) < 1e-8
          );
        }),
      );
    });
    await page.evaluate((position) => {
      window.camera.position.fromArray(position);
      window.modelOrbit.update();
    }, orbitPosition);
    assert.equal(
      await ruler.locator('.model-scale-axis line').count(),
      3,
      'Each 3D axis has one uncluttered baseline.',
    );
    const isometricAxes = await ruler
      .locator('.model-scale-axis line')
      .evaluateAll((lines) => lines.map((line) => line.outerHTML));
    assert.equal(
      await ruler.locator('.model-scale-endpoint').count(),
      3,
      'Each axis has one labelled endpoint marker.',
    );
    const originBefore = await ruler.locator('.model-scale-origin').boundingBox();
    const axisBeforeZoom = await ruler
      .locator('.model-scale-axis line')
      .first()
      .evaluate((line) => line.outerHTML);
    await runCanvasAction(page, 'Zoom in');
    await page.waitForFunction(
      (before) => document.querySelector('.model-scale-axis line').outerHTML !== before,
      axisBeforeZoom,
    );
    const originAfter = await ruler.locator('.model-scale-origin').boundingBox();
    assert.deepEqual(
      await floorFrame(),
      originalFloor,
      'Zoom keeps exact symmetric floor extents centered on the PCB.',
    );
    assert.ok(
      Math.abs(originAfter.x - originBefore.x) < 0.1 &&
        Math.abs(originAfter.y - originBefore.y) < 0.1,
      'The lower-left ruler scales around its fixed origin.',
    );
    await selectModelView(page, 'Top view');
    await page.waitForFunction(
      (previous) =>
        JSON.stringify(
          [...document.querySelectorAll('.model-scale-axis line')].map((line) => line.outerHTML),
        ) !== JSON.stringify(previous),
      isometricAxes,
    );
    await selectModelView(page, 'Isometric view');
    assert.deepEqual(
      await ruler
        .locator('.model-scale-value')
        .evaluate((node) => [node.getAttribute('x'), node.getAttribute('y')]),
      captionAnchor,
      'The scale number keeps its fixed position while the view rotates.',
    );
    const projection = page.getByRole('button', { name: 'Orthographic projection', exact: true });
    await projection.click();
    await page.waitForFunction(() => window.modelOrbit.object.isPerspectiveCamera);
    await ruler.waitFor();
    await projection.click();
    await page.waitForFunction(() => window.modelOrbit.object.isOrthographicCamera);
    await page.evaluate(() => window.cad.setGrid(false));
    await page.waitForFunction(() => {
      const floor = window.scene.getObjectByName('model-ground');
      return floor.visible && floor.children.slice(1, 3).every((line) => !line.visible);
    });
    await page.evaluate(() => {
      window.cad.setGridSpacing(2);
      window.cad.setGrid(true);
    });
    await page.waitForFunction(() => window.scene.getObjectByName('model-ground').visible);
    await selectModelVisualizationTab(page, 'Objects');
    const planeVisibility = page.getByRole('checkbox', {
      name: 'Show reference plane',
      exact: true,
    });
    assert.equal(
      await page.getByRole('combobox', { name: 'Reference plane', exact: true }).count(),
      0,
    );
    const beforePlaneCamera = await cameraState();
    const beforePlaneRequests = requests;
    await planeVisibility.focus();
    for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
      assert.equal(
        await planeVisibility.evaluate(
          (node, event) =>
            node.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: ' ',
                bubbles: true,
                cancelable: true,
                ...event,
              }),
            ),
          event,
        ),
        false,
        'IME cannot toggle reference plane visibility.',
      );
      assert.equal(await planeVisibility.isChecked(), true);
    }
    await planeVisibility.press('Space');
    await page.waitForFunction(() => !window.scene.getObjectByName('model-ground').visible);
    await preview.screenshot({ path: `${uiOutput}/model-reference-plane-off.png` });
    await page.evaluate(() => window.cad.setActive(false));
    await page.waitForFunction(() => !window.modelOrbit.enabled);
    await page.evaluate(() => window.cad.setActive(true));
    await page.waitForFunction(() => window.modelOrbit.enabled);
    assert.equal(
      await planeVisibility.isChecked(),
      false,
      'View switches retain plane visibility.',
    );
    await planeVisibility.check();
    await page.waitForFunction(() => window.scene.getObjectByName('model-ground').visible);
    assert.deepEqual(
      await cameraState(),
      beforePlaneCamera,
      'Plane visibility preserves the camera.',
    );
    assert.equal(requests, beforePlaneRequests, 'Plane visibility retains model resources.');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (theme) => document.documentElement.setAttribute('data-theme', theme),
        theme,
      );
      await page.waitForFunction(
        (theme) => document.querySelector('.pcb-model-preview').dataset.modelTheme === theme,
        theme,
      );
      await preview.screenshot({ path: `${uiOutput}/model-ground-${theme}.png` });
    }
    await button('Create sketch').click();
    const plane = page.getByRole('complementary', { name: 'Sketch plane settings', exact: true });
    await page.waitForFunction(() => !window.scene.getObjectByName('model-ground').visible);
    await plane.getByRole('button', { name: 'Start sketch', exact: true }).click();
    await page.waitForFunction(() => {
      let grid = false;
      window.scene.traverseVisible((node) => {
        if (node.userData.modelCadSketchGrid) grid = true;
      });
      return grid && !window.scene.getObjectByName('model-ground').visible;
    });
    await button('Exit sketch').click();
    await page.waitForFunction(() => window.scene.getObjectByName('model-ground').visible);
    assert.equal(
      await planeVisibility.isChecked(),
      true,
      'Sketch cancellation retains plane visibility.',
    );
    assert.deepEqual(
      await state(),
      before,
      'Ground and ruler display actions preserve the document and undo.',
    );
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: Assembly ground, Off/density, theme, camera-following 3D ruler and unchanged Core/native state.',
    );
    throw sketchPlaneComplete;
  }
  const rightToggle = button('Toggle right sidebar');
  assert.equal(await rightToggle.count(), 1);
  assert.equal(
    await rightToggle.evaluate(
      (element) =>
        element.classList.contains('editor-sidebar-toggle') &&
        !!element.closest('.editor-mode-actions'),
    ),
    true,
    'The Assembly toggle occupies the shared upper project-action group.',
  );
  await assertToolbarSidebarPlacement(
    preview.getByRole('group', { name: 'Assembly tools', exact: true }),
    ['List', 'Git', 'Toggle right sidebar'],
  );
  const originalDockWidth = (await sidebar.boundingBox()).width;
  const resize = sidebar.locator('..').getByRole('button', {
    name: 'Resize assembly properties width',
    exact: true,
  });
  await resize.press('ArrowLeft');
  assert.ok(Math.abs((await sidebar.boundingBox()).width - originalDockWidth - 16) < 2);
  await resize.press('Home');
  const beforeSidebar = await state();
  const beforeSidebarCamera = await cameraState();
  const fullWidth = (await canvas.boundingBox()).width;
  await rightToggle.click();
  await sidebar.waitFor({ state: 'hidden' });
  assert.ok((await canvas.boundingBox()).width > fullWidth, 'Hiding the dock expands the canvas.');
  assert.equal(await rightToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(
    await rightToggle.evaluate((element) => element.classList.contains('editor-sidebar-toggle')),
    true,
    'The collapsed dock retains the same toolbar toggle.',
  );
  await rightToggle.click();
  await sidebar.waitFor();
  await assertDocked();
  assert.deepEqual(
    await cameraState(),
    beforeSidebarCamera,
    'Toggling the dock preserves the camera pose and zoom.',
  );
  assert.deepEqual(
    await state(),
    beforeSidebar,
    'Toggling the dock does not change native content or undo.',
  );
  assert.ok(
    (await page.evaluate((id) => {
      const meshes = [];
      window.scene.traverse((node) => {
        if (node.userData.footprintId !== id || node.userData.estimated) return;
        node.traverse((child) => {
          if (child.isMesh) meshes.push({ mesh: child, material: child.material });
        });
      });
      window.originalComponentMaterials = meshes;
      return meshes.length;
    }, project.pcb.footprints[0].id)) > 0,
    'The fixture component has rendered model materials before inspection.',
  );
  await page.evaluate(() => window.cad.setSidebarVisible(false));
  await sidebar.waitFor({ state: 'hidden' });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await clickWorld({ x: 12, y: 12, z: project.pcb.thickness / 2 + 1 });
  await sidebar.waitFor();
  const componentProperties = sidebar.getByRole('region', {
    name: 'Component properties',
    exact: true,
  });
  await componentProperties.waitFor();
  await componentProperties.getByLabel('Reference', { exact: true }).waitFor();
  assert.equal(await componentProperties.getByRole('tab', { name: 'SPICE' }).count(), 0);
  await page.waitForFunction(() =>
    window.originalComponentMaterials.every(({ mesh, material }) => mesh.material !== material),
  );
  assert.equal(
    await componentProperties.getByLabel('Reference', { exact: true }).inputValue(),
    'J1',
  );
  assert.deepEqual(await state(), beforeSidebar, 'Inspecting a component is presentation state.');
  if (!deleteActionsOnly && !process.argv.includes('--sketch-boolean')) {
    await button('Create sketch').click();
    const settings = page.locator('.pcb-object-stage .model-tool-popup');
    await settings.getByRole('button', { name: 'Start sketch' }).click();
    await button('Finish sketch').waitFor();
    assert.equal(await sidebar.locator('.model-tool-popup').count(), 0);
    const retained = sidebar.locator('[aria-label="Component properties"]');
    const paused = sidebar.getByRole('img', { name: 'Property edits paused' });
    assert.ok(await retained.isVisible());
    const reference = retained.getByLabel('Reference', { exact: true });
    assert.equal(await reference.inputValue(), 'J1');
    assert.ok(await reference.isDisabled());
    assert.ok(await paused.isVisible());
    assert.equal(await reference.evaluate((field) => getComputedStyle(field).opacity), '1');
    const assigned = retained.getByRole('button', { name: 'Manage assigned models' });
    assert.ok(await assigned.isDisabled());
    assert.equal(await assigned.evaluate((field) => getComputedStyle(field).opacity), '1');
    await retained.getByRole('tab', { name: 'General' }).click();
    await preview.screenshot({ path: `${uiOutput}/model-sketch-with-properties.png` });
    await canvas.click();
    await canvas.press('Escape');
    assert.ok(await button('Finish sketch').isDisabled());
    assert.ok(await retained.isVisible(), 'Cancelling a stroke keeps the component inspected.');
    await button('Close sketch settings').click();
    assert.ok(await settings.getByRole('complementary').isHidden());
    assert.ok(await reference.isDisabled());
    await button('Exit sketch').click();
    await settings.waitFor({ state: 'hidden' });
    await componentProperties.waitFor();
    assert.ok(await reference.isEnabled());
    assert.equal(await paused.count(), 0);
    assert.deepEqual(await state(), beforeSidebar);
  }
  if (deleteActionsOnly) {
    await checkViewport();
    const boardReady = async (count) => {
      await page.waitForFunction((n) => {
        const host = document.querySelector('.pcb-model-canvas');
        return host?.dataset.modelImport === 'ready' && Number(host.dataset.modelInstances) === n;
      }, count);
      assert.equal(await backend(), originalBackend);
    };
    const componentMenu = await openCanvasContextMenu(page);
    await componentMenu.getByRole('menuitem', { name: 'Delete component', exact: true }).waitFor();
    assert.equal(
      await componentMenu.getByRole('menuitem', { name: 'Properties', exact: true }).count(),
      0,
    );
    await page.keyboard.press('Escape');
    await componentMenu.waitFor({ state: 'hidden' });
    const native = await page.evaluate(() => window.cad.core.getNativeFiles());
    const id = project.pcb.footprints[0].id;
    const removeComponent = componentProperties.getByRole('button', {
      name: 'Delete object',
      exact: true,
    });
    const componentActions = componentProperties.locator('.property-tabs-row');
    assert.equal(await componentActions.getByRole('button', { name: 'Delete object' }).count(), 1);
    assert.equal(await componentProperties.locator('footer').count(), 0);
    const [componentActionsBox, componentReferenceBox] = await Promise.all([
      componentActions.boundingBox(),
      componentProperties.getByLabel('Reference', { exact: true }).boundingBox(),
    ]);
    assert.ok(componentActionsBox.y + componentActionsBox.height <= componentReferenceBox.y);
    await componentProperties.dispatchEvent('compositionstart');
    await removeComponent.click();
    assert.deepEqual(await state(), beforeSidebar, 'IME composition cannot delete a component.');
    await componentProperties.dispatchEvent('compositionend');
    await page.evaluate(() => window.cad.core.updateSource('invalid source'));
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="Component properties"] .property-delete-action')
          .disabled,
    );
    await page.evaluate(() => window.cad.core.discardSource());
    await removeComponent.click();
    await page.waitForFunction(
      () => window.cad.core.getSnapshot().project.pcb.footprints.length === 0,
    );
    await boardReady(0);
    const manual = await page.evaluate(() => window.cad.core.getNativeFiles());
    assert.equal((await state()).undoDepth, beforeSidebar.undoDepth + 1);
    await button('Undo').click();
    await page.waitForFunction(
      () => window.cad.core.getSnapshot().project.pcb.footprints.length === 1,
    );
    await boardReady(1);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), native);
    await page.evaluate(async (id) => {
      await window.cad.host.execute(
        'layout.delete',
        {
          boardId: window.cad.core.getSnapshot().project.pcb.id,
          selection: [{ kind: 'footprint', id }],
        },
        { actor: 'agent', expectedRevision: String(window.cad.core.getSnapshot().revision) },
      );
    }, id);
    await boardReady(0);
    assert.deepEqual(
      await page.evaluate(() => window.cad.core.getNativeFiles()),
      manual,
      'Assembly component Delete and Agent layout.delete produce the same native files.',
    );
    await button('Undo').click();
    await boardReady(1);
    // Footprint edits replace the board. CAD-only edits must retain this new viewport.
    await page.evaluate(() => {
      window.originalCanvas = document.querySelector('.pcb-model-canvas canvas');
    });
    await button('Place box').click();
    await canvas.press('Enter');
    await waitObjects(1);
    const solidPanel = page.getByRole('complementary', {
      name: 'Solid properties settings',
      exact: true,
    });
    const removeSolid = solidPanel.getByRole('button', { name: 'Delete object', exact: true });
    await removeSolid.waitFor();
    const solidMenu = await openCanvasContextMenu(page);
    await solidMenu.getByRole('menuitem', { name: 'Delete solid', exact: true }).waitFor();
    assert.equal(
      await solidMenu.getByRole('menuitem', { name: 'Properties', exact: true }).count(),
      0,
    );
    await page.keyboard.press('Escape');
    await solidMenu.waitFor({ state: 'hidden' });
    const solidActions = solidPanel.locator('.property-tabs-row');
    assert.equal(await solidActions.getByRole('button', { name: 'Apply', exact: true }).count(), 0);
    await solidActions.getByRole('tab', { name: 'General', selected: true }).waitFor();
    assert.equal(await solidActions.getByRole('button', { name: 'Delete object' }).count(), 1);
    assert.equal(await solidPanel.locator('footer').count(), 0);
    const nativeSolid = await page.evaluate(() => window.cad.core.getNativeFiles());
    const name = solidPanel.getByLabel('Solid name', { exact: true });
    await name.fill('unapplied name');
    assert.equal(await removeSolid.isDisabled(), true);
    await name.press('Escape');
    await removeSolid.focus();
    await removeSolid.press('Enter');
    await waitObjects(0);
    await button('Undo').click();
    await waitObjects(1);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), nativeSolid);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: Upper Assembly Properties actions, component/CAD deletion, IME/Source/draft gates, Agent parity and native undo.',
    );
    throw sketchPlaneComplete;
  }
  if (sketchBooleanOnly) {
    const before = await state();
    const nativeBefore = await page.evaluate(() => window.cad.core.getNativeFiles());
    assert.equal(await button('Drill through hole').count(), 0);
    await button('Create sketch').click();
    const plane = page.getByRole('complementary', { name: 'Sketch plane settings', exact: true });
    await plane.getByRole('button', { name: 'Start sketch', exact: true }).click();
    await page.waitForFunction(() => window.modelCadGui.sketch?.phase === 'sketch');
    const point = (x, y) =>
      page.evaluate(
        ({ x, y }) => {
          const sketch = window.modelCadGui.sketch;
          const world = new window.THREE.Vector3(
            sketch.origin.x + x,
            -sketch.origin.y - (sketch.plane === 'XY' ? y : 0),
            sketch.origin.z + (sketch.plane === 'XZ' ? y : 0),
          ).project(window.camera);
          const rect = document.querySelector('.pcb-model-canvas canvas').getBoundingClientRect();
          return {
            x: rect.left + ((world.x + 1) * rect.width) / 2,
            y: rect.top + ((1 - world.y) * rect.height) / 2,
          };
        },
        { x, y },
      );
    const draw = async (a, b) => {
      const start = await point(...a),
        end = await point(...b);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(() => window.modelCadGui.sketch?.closed);
    };
    await draw([-14, -10], [14, 10]);
    assert.equal(await page.getByRole('group', { name: 'Draft profiles' }).count(), 0);
    const drawing = page.getByRole('complementary', { name: 'Sketch settings', exact: true });
    await drawing.getByRole('combobox', { name: 'Sketch Boolean operation', exact: true }).click();
    await page.getByRole('option', { name: 'Difference', exact: true }).click();
    await button('Draw circle').click();
    await page.waitForFunction(() => window.modelCadGui.sketch?.shape === 'circle');
    await draw([2, -1], [5, -1]);
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.contours.length), 2);
    const profiles = page.getByRole('group', { name: 'Draft profiles' });
    const firstProfile = profiles.getByRole('button', { name: /^Rectangle / });
    assert.equal(await firstProfile.locator('strong').innerText(), 'Rectangle');
    await firstProfile.focus();
    const inspection = preview.locator('[data-outline="inspected"]');
    await inspection.waitFor();
    assert.ok(await firstProfile.evaluate((el) => document.activeElement === el));
    assert.equal((await inspection.getAttribute('points')).split(' ').length, 4);
    await firstProfile.dispatchEvent('keydown', { key: 'ArrowDown', keyCode: 229 });
    assert.ok(await firstProfile.evaluate((el) => document.activeElement === el));
    await page.keyboard.press('ArrowDown');
    assert.ok((await inspection.getAttribute('points')).split(' ').length > 4);
    await canvas.focus();
    await inspection.waitFor({ state: 'hidden' });
    assert.deepEqual(await state(), before);
    assert.equal(
      await page.evaluate(() => window.modelCadGui.sketch.contours[1].operation),
      'difference',
    );
    const selectContour = button('Select sketch contour');
    const applyContour = button('Update contour');
    const centerX = drawing.getByRole('textbox', { name: 'Sketch center x (mm)', exact: true });
    const diameter = drawing.getByRole('textbox', { name: 'Sketch diameter (mm)', exact: true });
    const width = drawing.getByRole('textbox', { name: 'Sketch width (mm)', exact: true });
    const clickPoint = async (x, y) => {
      const screen = await point(x, y);
      await page.mouse.click(screen.x, screen.y);
    };
    const operation = drawing.getByRole('combobox', { name: 'Contour Boolean operation' });
    const currentContours = () => page.evaluate(() => window.modelCadGui.sketch.contours);
    const originalContours = await currentContours();
    assert.equal(await button('Sketch Boolean operations').count(), 0);
    await selectContour.click();
    await operation.click();
    await page.getByRole('option', { name: 'Intersection', exact: true }).click();
    await firstProfile.click();
    assert.equal(await diameter.inputValue(), '6', 'A staged operation retains its selection.');
    await diameter.fill('7');
    const activeOutline = preview.locator('[data-outline="selected"]');
    const reference = preview.locator('[data-outline="reference"]');
    assert.ok((await activeOutline.getAttribute('points')).split(' ').length > 4);
    assert.equal((await reference.getAttribute('points')).split(' ').length, 4);
    await diameter.hover();
    await inspection.waitFor({ state: 'hidden' });
    await preview.screenshot({ path: `${uiOutput}/model-sketch-operation.png` });
    await applyContour.click();
    assert.equal((await currentContours())[1].operation, 'intersection');
    assert.equal((await currentContours())[1].size.x, 7);
    await button('Undo sketch edit').click();
    assert.deepEqual(
      await currentContours(),
      originalContours,
      'One step restores size and operation.',
    );
    const corners = page.getByRole('combobox', { name: 'Edit sketch corners', exact: true });
    const treatment = drawing.getByRole('combobox', {
      name: 'Sketch corner treatment',
      exact: true,
    });
    assert.equal(await page.getByRole('combobox', { name: /sketch corners$/i }).count(), 1);
    for (const [label, kind] of [
      ['Sketch fillet radius (mm)', 'fillet'],
      ['Sketch chamfer distance (mm)', 'chamfer'],
    ]) {
      await corners.click();
      await page.getByRole('option', { name: 'Fillet', exact: true }).click();
      if (kind === 'chamfer') {
        await drawing.getByLabel('Sketch fillet radius (mm)', { exact: true }).fill('1.5');
        await treatment.click();
        await page.getByRole('option', { name: 'Chamfer', exact: true }).click();
        assert.equal(await drawing.getByLabel(label, { exact: true }).inputValue(), '1.5');
      }
      const field = drawing.getByLabel(label, { exact: true });
      assert.equal(await button('Remove sketch corner treatment').count(), 0);
      assert.equal(await button('Finish sketch').count(), 0);
      await field.fill('12');
      assert.ok(await applyContour.isDisabled());
      await field.fill('2');
      assert.equal((await reference.getAttribute('points')).split(' ').length > 4, true);
      assert.ok(await activeOutline.isVisible());
      await field.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
      assert.equal((await currentContours())[0].cornerTreatment.kind, kind);
      await preview.screenshot({ path: `${uiOutput}/model-sketch-` + kind + '.png' });
      await field.press('Enter');
      await corners.click();
      await page
        .getByRole('option', { name: kind === 'fillet' ? 'Fillet' : 'Chamfer', selected: true })
        .click();
      assert.equal(await drawing.getByLabel(label, { exact: true }).inputValue(), '2');
      await button('Remove sketch corner treatment').click();
      assert.deepEqual(await currentContours(), originalContours);
      await button('Undo sketch edit').click();
      assert.equal((await currentContours())[0].cornerTreatment.distanceMm, 2);
      await button('Undo sketch edit').click();
      assert.deepEqual(await currentContours(), originalContours);
    }
    assert.deepEqual(await state(), before);
    await selectContour.click();
    await applyContour.waitFor();
    assert.equal(await selectContour.count(), 0);
    assert.equal(await button('Clear sketch').count(), 0);
    assert.equal(await drawing.getByRole('button', { name: /Cancel/ }).count(), 1);
    await clickPoint(-14, 0);
    await width.waitFor();
    assert.equal(await operation.count(), 0, 'The first contour always uses Union.');
    assert.equal(await width.inputValue(), '28', 'Canvas picking selects the rectangle.');
    await clickPoint(2, -1);
    await diameter.waitFor();
    assert.equal(await diameter.inputValue(), '6', 'Canvas picking selects the cutout.');
    await diameter.fill('0');
    assert.equal(await applyContour.isDisabled(), true);
    assert.equal(await button('Finish sketch').count(), 0);
    await diameter.press('Escape');
    assert.equal(await diameter.inputValue(), '6');
    await diameter.fill('8');
    await clickPoint(-14, 0);
    assert.equal(
      await diameter.inputValue(),
      '8',
      'Picking another contour retains the pending draft.',
    );
    await diameter.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
    assert.ok(await applyContour.isVisible());
    await canvas.press('Escape');
    assert.ok(await selectContour.isEnabled());
    await selectContour.click();
    assert.equal(await diameter.inputValue(), '6', 'Canvas Escape discards the local adjustment.');
    const dragStart = await point(2, -1);
    const dragEnd = await point(4, -2);
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 6 });
    await page.waitForFunction(() => window.modelCadGui.sketch.contours[1].position.x === 4);
    await canvas.dispatchEvent('pointercancel');
    await page.mouse.up();
    assert.equal(await centerX.inputValue(), '2', 'Pointer cancellation rolls back the drag.');
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragEnd.x, dragEnd.y, { steps: 6 });
    await page.mouse.up();
    assert.equal(await centerX.inputValue(), '4');
    await diameter.fill('8');
    await applyContour.click();
    await button('Undo sketch edit').click();
    await selectContour.click();
    assert.equal(await centerX.inputValue(), '2');
    assert.equal(await diameter.inputValue(), '6');
    await centerX.fill('4');
    await diameter.fill('8');
    await diameter.press('Enter');
    await page.waitForFunction(() => {
      const sketch = window.modelCadGui.sketch;
      const contour = sketch.contours[1];
      return !sketch.editing && contour.position.x === 4 && contour.size.x === 8;
    });
    await drawing.getByRole('combobox', { name: 'Sketch Boolean operation', exact: true }).click();
    await page.getByRole('option', { name: 'Intersection', exact: true }).click();
    await button('Draw polyline').click();
    for (const [x, y] of [
      [-22, -5],
      [-17, -5],
      [-20, 0],
    ])
      await clickPoint(x, y);
    assert.equal(await selectContour.isDisabled(), true, 'An open polyline stays in drawing mode.');
    await clickPoint(-22, -5);
    await page.waitForFunction(() => window.modelCadGui.sketch?.closed);
    assert.equal(
      await button('Finish sketch').isDisabled(),
      true,
      'Disjoint intersection is invalid.',
    );
    await selectContour.click();
    await centerX.fill('-9');
    await width.fill('10');
    await applyContour.click();
    const polygon = await page.evaluate(() => window.modelCadGui.sketch.contours[2]);
    assert.deepEqual(polygon.profile.points, [
      { x: -5, y: -2.5 },
      { x: 5, y: -2.5 },
      { x: -1, y: 2.5 },
    ]);
    assert.equal(
      await button('Finish sketch').isEnabled(),
      true,
      'Moving the polygon repairs the intersection.',
    );
    await button('Undo sketch edit').click();
    await button('Undo sketch edit').click();
    await button('Finish sketch').click();
    await page.waitForFunction(() => window.modelCadGui.sketch?.phase === 'profile');
    await preview.screenshot({ path: `${uiOutput}/model-sketch-boolean-profile.png` });
    assert.deepEqual(await state(), before, 'Planar Boolean drawing remains a local draft.');
    await button('Extrude sketch').click();
    const extrude = page.getByRole('complementary', { name: 'Extrude settings', exact: true });
    const distance = extrude.getByLabel('Extrusion distance (mm)', { exact: true });
    await distance.fill('6');
    await distance.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
    assert.deepEqual(await state(), before, 'Composing Enter cannot commit extrusion.');
    await extrude.getByRole('button', { name: 'Create solid', exact: true }).click();
    await waitObjects(1);
    const object = (await solids())[0];
    assert.equal(object.kind, 'boolean');
    assert.equal(object.boolean.operation, 'difference');
    assert.equal(object.boolean.operands[0].shape.profile.kind, 'rectangle');
    assert.equal(object.boolean.operands[1].shape.profile.kind, 'circle');
    assert.equal(object.boolean.operands[1].shape.size.x, 8);
    assert.equal(object.boolean.operands[1].position.x - object.boolean.operands[0].position.x, 4);
    assert.equal(object.boolean.operands[0].shape.size.z, 6);
    assert.equal(object.boolean.operands[1].shape.size.z, 6);
    assert.equal((await state()).revision, before.revision + 1);
    assert.doesNotMatch(JSON.stringify(object), /holes|diameterMm/);
    assert.equal(await page.getByRole('button', { name: 'Add hole', exact: true }).count(), 0);
    const native = await page.evaluate(() => window.cad.core.getNativeFiles());
    await button('Undo').click();
    await waitObjects(0);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), nativeBefore);
    await button('Redo').click();
    await waitObjects(1);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), native);
    await button('Create sketch').click();
    await button('XZ plane').click();
    assert.equal(await button('XZ plane').getAttribute('aria-pressed'), 'true');
    await plane.getByRole('button', { name: 'Start sketch', exact: true }).click();
    await page.waitForFunction(() => window.modelCadGui.sketch?.phase === 'sketch');
    await draw([-10, -8], [10, 8]);
    await selectContour.click();
    await drawing.getByRole('textbox', { name: 'Sketch center z (mm)', exact: true }).fill('2');
    await applyContour.click();
    await page.waitForFunction(() => window.modelCadGui.sketch?.contours[0]?.position.y === 2);
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    await distance.fill('3');
    await button('Create solid').click();
    await waitObjects(2);
    const stock = (await solids())[1];
    assert.equal(stock.kind, 'extrusion');
    assert.equal(stock.profile.kind, 'rectangle');
    const savedStock = await page.evaluate(() => window.cad.core.getNativeFiles());
    await button('Sketch cut').click();
    const cutInput = (name) => page.getByLabel('Feature ' + name + ' (mm)', { exact: true });
    await cutInput('Diameter').focus();
    await cutInput('Diameter').fill('3.4');
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    assert.equal(Number(await cutInput('Depth').inputValue()), 5);
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), savedStock);
    await button('Apply cut').click();
    await page.waitForFunction(() => window.cad.state().modelCad?.objects[1]?.kind === 'boolean');
    const machined = (await solids())[1];
    assert.equal(machined.id, stock.id);
    assert.deepEqual(machined.rotation, stock.rotation);
    assert.equal(machined.boolean.operands[0].shape.profile.kind, 'rectangle');
    assert.equal(machined.boolean.operands[1].shape.size.x, 3.4);
    const drilled = await page.evaluate(() => window.cad.core.getNativeFiles());
    const drillRevision = (await state()).revision;
    await button('Sketch cut').click();
    await button('Sketch round-ended slot').click();
    const sheet = page.getByRole('complementary', { name: 'Feature sketch' });
    const angle = sheet.getByLabel('Feature Angle (°)', { exact: true });
    const pattern = sheet.getByRole('combobox', { name: 'Cut pattern' });
    const count = sheet.getByLabel('Feature Instances', { exact: true });
    const selected = page.locator('[data-outline="selected"]');
    await cutInput('Width').fill('1.5');
    await cutInput('Length').fill('4');
    await cutInput('Center X').fill('5');
    await cutInput('Center Y').fill('0');
    await angle.fill('30');
    await angle.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    assert.ok(await angle.isVisible());
    await pattern.click();
    await page.getByRole('option', { name: 'Linear', exact: true }).click();
    await pattern.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Tab');
    await count.and(page.locator(':focus')).waitFor();
    await cutInput('Step X').fill('-5');
    await cutInput('Step Y').fill('0');
    await count.fill('3');
    assert.equal(await selected.count(), 3);
    await pattern.click();
    await page.getByRole('option', { name: 'Circular', exact: true }).click();
    await cutInput('Pivot X').fill('5');
    assert.ok(await button('Finish sketch').isDisabled());
    await cutInput('Pivot X').fill('0');
    await count.fill('4');
    assert.equal(await selected.count(), 4);
    await count.blur();
    await count.fill('11');
    assert.ok(await button('Finish sketch').isDisabled());
    assert.equal(await selected.count(), 0);
    assert.equal(await count.inputValue(), '11');
    await button('Undo sketch edit').click();
    assert.equal(await count.inputValue(), '4');
    assert.equal(await selected.count(), 4);
    // The second instance is a quarter turn from the seed. Drag it along
    // local X on the installed, rotated stock and keep the pivot fixed.
    await button('Select machining profile').click();
    const [start, end] = await selected.nth(1).evaluate((polygon) => {
      const { x, y } = polygon.points.getItem(0);
      return [0, 1].map((step) => {
        const p = new DOMPoint(x + step, y).matrixTransform(polygon.getScreenCTM());
        return { x: p.x, y: p.y };
      });
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    assert.equal(Number(await cutInput('Center X').inputValue()), 5);
    assert.equal(Number(await cutInput('Center Y').inputValue()), -1);
    await button('Undo sketch edit').click();
    assert.equal(await cutInput('Center Y').inputValue(), '0');
    assert.equal(await selected.count(), 4);
    await button('Measure sketch').click();
    const lengthDimension = button('Edit horizontal dimension');
    await lengthDimension.click();
    // The overlay focuses the dimension in the next frame after closing Measure.
    await cutInput('Length').and(page.locator(':focus')).waitFor();
    assert.equal(await button('Done measuring').count(), 0, 'Editing returns to the sketch.');
    const commands = page.getByRole('group', { name: 'Sketch commands' });
    assert.ok(
      await commands
        .locator('.editor-tool-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
      'A wide canvas fits all machining and inspection commands beside Exit and Finish.',
    );
    await preview.screenshot({ path: `${uiOutput}/model-cut-pattern.png` });
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), drilled);
    await button('Apply cut').click();
    await page.waitForFunction((revision) => window.cad.state().revision > revision, drillRevision);
    assert.equal((await state()).revision, drillRevision + 1);
    const { modelCadMachining } = await tsImport('../../../lib/assembly/cad/machining.ts', import.meta.url);
    const patterned = modelCadMachining((await solids())[1]);
    assert.equal(patterned.id, stock.id);
    assert.deepEqual(patterned.rotation, stock.rotation);
    assert.equal(patterned.cuts.length, 13);
    assert.deepEqual(
      patterned.cuts.filter((cut) => cut.shape.kind === 'box').map((cut) => cut.rotation.z),
      [30, 120, 210, 300],
    );
    await button('Undo').click();
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), drilled);
    const windowRevision = (await state()).revision;
    await button('Sketch cut').click();
    await button('Sketch rectangle').click();
    await sheet.getByRole('combobox', { name: 'Profile plane' }).click();
    await page.getByRole('option', { name: 'XZ', exact: true }).click();
    assert.equal(await angle.count(), 0);
    await cutInput('Center X').fill('-5');
    await cutInput('Center Z').fill('0');
    await cutInput('Width').fill('4');
    await cutInput('Height').fill('1.5');
    await sheet.getByRole('combobox', { name: 'Profile corners' }).click();
    await page.getByRole('option', { name: 'Fillet all corners', exact: true }).click();
    await cutInput('Radius').fill('0.5');
    await pattern.click();
    await page.getByRole('option', { name: 'Linear', exact: true }).click();
    await pattern.and(page.locator(':focus')).waitFor();
    await page.keyboard.press('Tab');
    await count.and(page.locator(':focus')).waitFor();
    await cutInput('Step X').fill('10');
    await cutInput('Step Z').fill('0');
    assert.equal(await selected.count(), 2);
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    await cutInput('Depth').fill('20');
    await button('Apply cut').click();
    await page.waitForFunction((rev) => window.cad.state().revision > rev, windowRevision);
    assert.equal((await state()).revision, windowRevision + 1);
    const windows = modelCadMachining((await solids())[1]).cuts.slice(1);
    assert.deepEqual(
      windows.map(({ center }) => center.x),
      [-5, 5],
    );
    for (const { shape } of windows) {
      assert.deepEqual(shape.size, { x: 4, y: 20, z: 1.5 });
      assert.equal(shape.edgeTreatment.edges.length, 4);
    }
    await button('Undo').click();
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), drilled);
    await button('Undo').click();
    assert.deepEqual(await page.evaluate(() => window.cad.core.getNativeFiles()), savedStock);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      `PASS: sketch picking, snapped drag, dimensions, angled slots, side windows, cut patterns and Boolean extrusion with native undo/redo (${cadKernel ? 'bundled CAD kernel' : 'mock geometry'}).`,
    );
    throw sketchPlaneComplete;
  }
  for (const name of [
    'Place box',
    'Place cylinder',
    'Place sphere',
    'Place cone',
    'Create sketch',
    'Undo',
    'Redo',
  ])
    assert.equal(
      await button(name).count(),
      1,
      `A visible Assembly toolbar action is available: ${name}`,
    );
  const toolbar = page.getByRole('group', { name: 'Assembly tools', exact: true });
  assert.deepEqual(
    await toolbar
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.slice(0, 1).map((button) => button.getAttribute('aria-label')),
      ),
    ['Create sketch'],
    'Create sketch starts the Assembly toolbar.',
  );
  const primitives = toolbar.getByRole('group', { name: '3D primitives', exact: true });
  const drawingTools = toolbar.getByRole('group', { name: '2D drawing', exact: true });
  const conversionTools = toolbar.getByRole('group', { name: '2D to 3D', exact: true });
  assert.deepEqual(
    await primitives
      .getByRole('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    ['Place box', 'Place cylinder', 'Place sphere', 'Place cone'],
  );
  assert.equal(
    await drawingTools.getByRole('button', { name: 'Create sketch', exact: true }).count(),
    1,
  );
  assert.equal(
    await toolbar.getByRole('button', { name: 'Extrude sketch', exact: true }).count(),
    0,
    'Extrusion is available only after finishing a sketch.',
  );
  const modifications = toolbar.getByRole('group', { name: 'Solid modifications', exact: true });
  assert.equal(
    await modifications.getByRole('button', { name: 'Drill through hole', exact: true }).count(),
    0,
  );
  const edgesMenu = modifications.getByRole('combobox', { name: 'Treat edges', exact: true });
  assert.equal(await edgesMenu.count(), 1);
  assert.deepEqual(
    await drawingTools.evaluate((drawing) => {
      const cad = drawing.parentElement.nextElementSibling;
      // The toolbar groups use display: contents. Each divider is attached
      // to the first control, including the first nested CAD control.
      const divider = (control) => {
        if (!control) return null;
        const style = getComputedStyle(control, '::before');
        if (style.content === 'none') return null;
        return [style.borderLeftWidth, style.borderLeftStyle, style.height, style.left, style.top];
      };
      return {
        sketchSize: drawing.querySelector('svg').getBoundingClientRect().width,
        followingGroup: cad.nextElementSibling?.getAttribute('aria-label'),
        outerDividers: [drawing.firstElementChild, cad.nextElementSibling?.firstElementChild].map(
          divider,
        ),
        innerDividers: [...cad.children].map((group) => divider(group.firstElementChild)),
        subgroups: [...cad.children].map((group) => [
          group.getAttribute('aria-label'),
          getComputedStyle(group).borderLeftWidth,
        ]),
      };
    }),
    {
      sketchSize: 17,
      followingGroup: 'Measurement',
      outerDividers: [null, ['1px', 'solid', '18px', '-9px', '6px']],
      innerDividers: [['1px', 'solid', '18px', '-9px', '6px'], null],
      subgroups: [
        ['3D primitives', '0px'],
        ['Solid modifications', '0px'],
      ],
    },
    'Sketch stands alone before the 3D tools, with the same divider as Measurement.',
  );
  await toolbar.screenshot({ path: `${uiOutput}/model-toolbar-categories.png` });
  const booleanMenu = modifications.getByRole('combobox', { name: 'Boolean operations' });
  assert.equal(await booleanMenu.count(), 1);
  assert.equal(
    await toolbar.getByRole('combobox', { name: 'Edit assembly', exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByRole('combobox', { name: 'Selection type', exact: true, includeHidden: true })
      .count(),
    0,
    'Selection has one set of category checkboxes without a duplicate type selector.',
  );
  await openDisplayDrawer(page, 'Selection');
  const initialSelection = sidebar.getByRole('group', { name: 'Selection', exact: true });
  assert.deepEqual(
    await initialSelection
      .getByRole('checkbox')
      .evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label'))),
    ['All items', 'Solids', 'Faces', 'Edges'],
  );
  assert.equal(await modelToolAvailable(page, 'Pan 3D view'), true);
  assert.equal(
    await button('Export assembly STEP').count(),
    0,
    'Assembly has no STEP export toolbar action.',
  );

  await button('Place box').click();
  const placement = page.getByRole('complementary', { name: 'Box settings' });
  const assertPlacementStrip = async (panel, name, singleRow = true) => {
    await panel.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    assert.equal(await panel.evaluate((element) => !!element.closest('.pcb-object-stage')), true);
    const geometry = await panel.evaluate((element) => {
      const body = element.querySelector('form > div');
      const inputs = [...body.querySelectorAll('input')].filter(
        (input) => input.getClientRects().length,
      );
      const centers = inputs.map((input) => {
        const rect = input.getBoundingClientRect();
        return rect.y + rect.height / 2;
      });
      const bounds = element.getBoundingClientRect();
      const bodyBounds = body.getBoundingClientRect();
      const close = element.querySelector('button[aria-label="Cancel"]').getBoundingClientRect();
      return {
        rows: Math.max(...centers) - Math.min(...centers),
        height: bounds.height,
        overflowX: body.scrollWidth > body.clientWidth,
        overflowY: body.scrollHeight > body.clientHeight,
        closeInside: close.left >= bounds.left && close.right <= bounds.right,
        inputsInside: inputs.every((input) => {
          const rect = input.getBoundingClientRect();
          return rect.left >= bodyBounds.left && rect.right <= bodyBounds.right + 1;
        }),
        labels: inputs.map((input) => input.getAttribute('aria-label')),
      };
    });
    if (singleRow) {
      assert.ok(geometry.rows < 1, `${name} fields share one row: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.height <= 54, `${name} uses a compact strip.`);
    }
    assert.equal(geometry.overflowX, false, `${name} needs no horizontal scrolling.`);
    assert.equal(geometry.overflowY, false);
    assert.equal(geometry.closeInside, true);
    assert.equal(geometry.inputsInside, true, `${name} keeps every dimension visible.`);
    assert.deepEqual(
      geometry.labels,
      name.includes('Cylinder')
        ? ['Diameter (mm)', 'Height (mm)']
        : ['Length (mm)', 'Width (mm)', 'Height (mm)'],
    );
    assert.equal(await panel.locator('header').count(), 0);
    assert.equal(
      await panel.getByRole('combobox', { name: 'Solid material', exact: true }).count(),
      0,
    );
  };
  await assertPlacementStrip(placement, 'Box');
  await placement.screenshot({ path: `${uiOutput}/model-box-single-row.png` });
  await page.setViewportSize({ width: 900, height: 900 });
  await assertPlacementStrip(placement, 'Narrow Box');
  await placement.screenshot({ path: `${uiOutput}/model-box-single-row-narrow.png` });
  await page.setViewportSize({ width: 640, height: 900 });
  await assertPlacementStrip(placement, 'Compact Box', false);
  await placement.screenshot({ path: `${uiOutput}/model-box-dimensions-compact.png` });
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(
    await button('Interaction mode').getAttribute('aria-pressed'),
    'false',
    'Placement does not also present Interaction as the active tool.',
  );
  assert.equal(
    await page.evaluate(() =>
      window.originalComponentMaterials.every(({ mesh, material }) => mesh.material !== material),
    ),
    true,
    'Starting placement retains the existing component selection until a solid is selected.',
  );
  await placement.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await button('Interaction mode').getAttribute('aria-pressed'), 'true');
  await componentProperties.waitFor();
  assert.equal(
    await page.evaluate(() =>
      window.originalComponentMaterials.every(({ mesh, material }) => mesh.material !== material),
    ),
    true,
    'Cancelling placement restores the retained component inspection and selection paint.',
  );
  assert.deepEqual(await state(), beforeSidebar);
  await button('Place box').click();
  await placement.waitFor();
  await placement.getByLabel('Length (mm)', { exact: true }).fill('24');
  await placement.getByLabel('Width (mm)', { exact: true }).fill('16');
  await placement.getByLabel('Height (mm)', { exact: true }).fill('8');
  const position = await screenPoint({ x: 70, y: 45, z: 0 });
  await page.mouse.move(position.x, position.y);
  assert.equal((await state()).revision, initial.revision, 'A placement preview creates no edit.');
  await placement.getByLabel('Length (mm)', { exact: true }).fill('-');
  await clickWorld({ x: 70, y: 45 });
  assert.equal(
    (await state()).revision,
    initial.revision,
    'Invalid dimensions cannot commit by clicking.',
  );
  assert.equal(await meshCount(), 0);
  await placement.getByLabel('Length (mm)', { exact: true }).fill('24');
  await clickWorld({ x: 70, y: 45 });
  await waitObjects(1);
  const first = (await solids())[0];
  assert.deepEqual(first.size, { x: 24, y: 16, z: 8 });
  assert.equal((await state()).revision, initial.revision + 1);
  assert.equal((await state()).undoDepth, initial.undoDepth + 1);
  assert.equal((await state()).pcb, initial.pcb);
  await page.waitForFunction(() =>
    window.originalComponentMaterials.every(({ mesh, material }) => mesh.material === material),
  );
  const selectedSolidProperties = page.getByRole('complementary', {
    name: 'Solid properties settings',
    exact: true,
  });
  await selectedSolidProperties.waitFor();
  await solidSection('Appearance');
  assert.equal(
    await selectedSolidProperties
      .getByRole('combobox', { name: 'Solid material', exact: true })
      .count(),
    1,
  );
  await solidSection('General');
  assert.equal(
    await selectedSolidProperties.getByLabel('Solid X position (mm)', { exact: true }).count(),
    1,
  );
  assert.equal(
    await selectedSolidProperties.getByLabel('Solid name', { exact: true }).inputValue(),
    first.name,
    'A successful placement selects the new solid and restores the old component materials.',
  );
  const afterFirstPlacement = await state();
  for (const command of ['Create sketch', 'Place cylinder']) {
    await button(command).click();
    const sheet = preview.locator('.model-tool-popup');
    await sheet.waitFor();
    const name = selectedSolidProperties.getByLabel('Solid name', { exact: true });
    assert.ok(await name.isDisabled());
    await canvas.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await name.inputValue(), first.name);
    assert.ok(await name.isEnabled());
    assert.deepEqual(await state(), afterFirstPlacement);
  }
  await selectModelVisualizationTab(page, 'Objects');
  await page.getByRole('checkbox', { name: 'Show CAD solids', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await sidebar.getByRole('region', { name: 'Assembly properties', exact: true }).waitFor();
  assert.equal(await componentProperties.isVisible(), false);
  await sidebar
    .getByRole('img', {
      name: 'Select the board, a component or a CAD solid to inspect its properties.',
    })
    .waitFor();
  assert.deepEqual(
    await state(),
    afterFirstPlacement,
    'Hiding the selected CAD solid does not revive an earlier component inspection or edit content.',
  );
  await selectModelVisualizationTab(page, 'Objects');
  await page.getByRole('checkbox', { name: 'Show CAD solids', exact: true }).check();
  await page.keyboard.press('Escape');

  await button('Place cylinder').click();
  await page.getByRole('complementary', { name: 'Cylinder settings' }).waitFor();
  await assertPlacementStrip(
    page.getByRole('complementary', { name: 'Cylinder settings' }),
    'Cylinder',
  );
  await page
    .getByRole('complementary', { name: 'Cylinder settings' })
    .screenshot({ path: `${uiOutput}/model-cylinder-single-row.png` });
  await page.mouse.move(position.x + 80, position.y + 20);
  await page.keyboard.press('Escape');
  await page.getByRole('complementary', { name: 'Cylinder settings' }).waitFor({ state: 'hidden' });
  assert.equal(
    (await state()).revision,
    initial.revision + 1,
    'Escape cancels placement without an edit.',
  );

  await page.evaluate(() => window.cad.setSidebarVisible(false));
  await sidebar.waitFor({ state: 'hidden' });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await clickSolid(first.id);
  await sidebar.waitFor();
  const inspector = page.getByRole('complementary', { name: 'Solid properties settings' });
  await inspector.waitFor();
  const deleteSolid = inspector.locator('.property-tabs-row').getByRole('button', {
    name: 'Delete object',
    exact: true,
  });
  assert.equal(await deleteSolid.isEnabled(), true);
  assert.equal(
    await inspector.getByRole('button', { name: 'Reload solid parameters', exact: true }).count(),
    0,
    'The ordinary Properties row offers Delete without a redundant Reload action.',
  );
  const inspectorBody = inspector.getByRole('tabpanel', { name: 'General' });
  const originalInspectorViewport = page.viewportSize();
  const originalInspectorTheme = await page.evaluate(() =>
    document.documentElement.getAttribute('data-theme'),
  );
  const originalInspectorScroll = await inspectorBody.evaluate((element) => element.scrollTop);
  const inspectorGeometry = () =>
    inspector.evaluate((element) => {
      const rect = (node) => {
        const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
      };
      const body = element.querySelector('[role="tabpanel"]');
      const actions = element.querySelector('.property-tabs-row');
      return {
        panel: rect(element),
        input: rect(element.querySelector('input[aria-label="Solid name"]').closest('label')),
        delete: rect(actions.querySelector('button[aria-label="Delete object"]')),
        general: rect(actions.querySelector('[role="tab"]')),
        actions: rect(actions),
        body: rect(body),
        bodyOverflow: body.scrollWidth - body.clientWidth,
        actionOverflow: actions.scrollWidth - actions.clientWidth,
      };
    });
  try {
    for (const viewport of [
      { width: 720, height: 650 },
      { width: 1280, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      await assertDocked();
      await inspectorBody.evaluate((element) => {
        element.scrollTop = 0;
      });
      assert.equal(await inspector.getByRole('button', { name: 'Apply', exact: true }).count(), 0);
      const geometry = await inspectorGeometry();
      const detail = `${viewport.width} × ${viewport.height}: ${JSON.stringify(geometry)}`;
      assert.ok(
        Math.abs(geometry.panel.right - geometry.delete.right - 12) <= 1,
        `Delete uses the shared 12 px right inset (${detail}).`,
      );
      assert.ok(
        Math.abs(geometry.general.left - geometry.input.left) <= 1 &&
          geometry.general.right < geometry.delete.left,
        `General aligns to the fields beside Delete (${detail}).`,
      );
      assert.ok(
        geometry.delete.width >= 30 && geometry.delete.height >= 30,
        `Delete retains a minimum 30 px target (${detail}).`,
      );
      assert.ok(
        geometry.bodyOverflow <= 1 && geometry.actionOverflow <= 1,
        `The inspector fields and actions fit horizontally (${detail}).`,
      );
      assert.ok(
        Math.abs(geometry.actions.top - geometry.panel.top - 8) <= 1 &&
          geometry.actions.bottom <= geometry.body.top + 1,
        `The action row stays above the fields (${detail}).`,
      );
      await inspectorBody.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const scrolled = await inspectorGeometry();
      assert.ok(
        Math.abs(scrolled.actions.top - geometry.actions.top) <= 1 &&
          Math.abs(scrolled.actions.bottom - geometry.actions.bottom) <= 1,
        'Scrolling Properties keeps the top action row visible.',
      );
      assert.equal(
        await deleteSolid.isVisible(),
        true,
        'Solid actions remain accessible in compact windows.',
      );
      await inspectorBody.evaluate((element) => {
        element.scrollTop = 0;
      });
      if (viewport.width === 720) {
        for (const theme of ['light', 'dark']) {
          await page.evaluate(
            (theme) => document.documentElement.setAttribute('data-theme', theme),
            theme,
          );
          await inspector.screenshot({
            path: `${uiOutput}/model-properties-alignment-${theme}.png`,
          });
        }
      }
    }
  } finally {
    await page.setViewportSize(originalInspectorViewport);
    await page.evaluate((theme) => {
      if (theme === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', theme);
    }, originalInspectorTheme);
    await inspectorBody.evaluate((element, scrollTop) => {
      element.scrollTop = scrollTop;
    }, originalInspectorScroll);
  }
  const beforeProperties = await state();
  const solidName = inspector.getByLabel('Solid name', { exact: true });
  await solidName.fill('Aluminium bracket');
  await solidName.press('Enter');
  await solidName.blur();
  assert.equal((await solids())[0].name, 'Aluminium bracket');
  assert.equal((await state()).undoDepth, beforeProperties.undoDepth + 1);
  await button('Undo').click();
  assert.equal((await state()).source, beforeProperties.source);
  await button('Redo').click();
  await inspector.waitFor();
  assert.equal(await inspector.locator('details').count(), 0);
  for (const [label, value] of [
    ['Length (mm)', '26'],
    ['Solid X rotation (degrees)', '15'],
    ['Solid Y rotation (degrees)', '20'],
    ['Solid Z rotation (degrees)', '30'],
  ]) {
    await solidSection(label === 'Length (mm)' ? 'Geometry' : 'General');
    const field = inspector.getByLabel(label, { exact: true });
    await field.fill(value);
    await field.blur();
    await inspector.getByRole('status', { name: 'Unapplied changes' }).waitFor({ state: 'hidden' });
  }
  await solidSection('Appearance');
  const opacityField = inspector.getByLabel('Opacity (%)', { exact: true });
  await opacityField.fill('85');
  const beforeDraftToggle = await state();
  assert.equal(beforeDraftToggle.modelCad.objects[0].size.x, 26);
  assert.deepEqual(beforeDraftToggle.modelCad.objects[0].rotation, { x: 15, y: 20, z: 30 });
  assert.equal(beforeDraftToggle.undoDepth, beforeProperties.undoDepth + 5);
  assert.equal(beforeDraftToggle.modelCad.objects[0].opacity, first.opacity);
  await openDisplayDrawer(page, 'Selection');
  const guardedFilters = page.getByRole('group', { name: 'Selection', exact: true });
  for (const name of ['All items', 'Solids', 'Faces', 'Edges'])
    assert.equal(
      await guardedFilters.getByRole('checkbox', { name, exact: true }).isDisabled(),
      true,
      'Geometry filters retain unapplied Properties drafts.',
    );
  await guardedFilters.getByRole('button', { name: 'Selection', exact: true }).focus();
  await page.keyboard.press('Escape');
  assert.equal(await button('Interaction mode').isDisabled(), true);
  const draftCamera = await cameraState();
  assert.equal(
    await inspector.getByRole('button', { name: 'Toggle right sidebar', exact: true }).count(),
    0,
  );
  const propertiesDisclosure = sidebar.getByRole('button', { name: 'Properties', exact: true });
  await propertiesDisclosure.click();
  await inspector.waitFor({ state: 'hidden' });
  await propertiesDisclosure.click();
  assert.equal(await inspector.getByLabel('Length (mm)', { exact: true }).inputValue(), '26.00');
  assert.deepEqual(
    await state(),
    beforeDraftToggle,
    'Collapsing Properties retains unapplied drafts.',
  );
  await rightToggle.click();
  await sidebar.waitFor({ state: 'hidden' });
  await rightToggle.click();
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    'Aluminium bracket',
  );
  assert.equal(await inspector.getByLabel('Length (mm)', { exact: true }).inputValue(), '26.00');
  assert.equal(await inspector.getByLabel('Opacity (%)', { exact: true }).inputValue(), '85.00');
  assert.deepEqual(
    await state(),
    beforeDraftToggle,
    'Sidebar toggles never apply local solid drafts.',
  );
  assert.deepEqual(await cameraState(), draftCamera);
  await assertDocked();
  const stagedPreview = await sceneMeshState({ modelCadId: first.id, modelCadPreview: true });
  assert.equal(stagedPreview?.visible, true, 'A valid unapplied solid draft is visibly previewed.');
  assert.equal(stagedPreview.bounds[1][0] - stagedPreview.bounds[0][0], 26);
  const stagedFields = await inspector
    .locator('input')
    .evaluateAll((inputs) =>
      inputs.map((input) => ({ label: input.getAttribute('aria-label'), value: input.value })),
    );
  for (const enabled of [true, false]) {
    await chooseModelTool(page, enabled ? 'Pan 3D view' : 'Exit pan mode');
    assert.equal(
      await button('Interaction mode').getAttribute('aria-pressed'),
      String(!enabled),
      'Pan and Interaction do not appear active together.',
    );
    assert.deepEqual(
      await sceneMeshState({ modelCadId: first.id, modelCadPreview: true }),
      stagedPreview,
      `Turning Pan ${enabled ? 'on' : 'off'} retains the complete unapplied solid preview.`,
    );
    assert.equal(await inspector.isVisible(), true, 'Pan retains the selected solid inspector.');
    assert.equal(
      await inspector.getByRole('status', { name: 'Unapplied changes', exact: true }).isVisible(),
      true,
    );
    assert.deepEqual(
      await inspector
        .locator('input')
        .evaluateAll((inputs) =>
          inputs.map((input) => ({ label: input.getAttribute('aria-label'), value: input.value })),
        ),
      stagedFields,
      'Pan retains every local Properties field.',
    );
    assert.deepEqual(
      await state(),
      beforeDraftToggle,
      'Pan does not apply or discard a solid draft.',
    );
    assert.deepEqual(
      await cameraState(),
      draftCamera,
      'Selecting Pan alone does not move the camera.',
    );
  }
  for (const name of ['Move solid', 'Rotate solid 90°', 'Duplicate solid', 'Delete solid'])
    assert.equal(
      !(await modelToolAvailable(page, name)),
      true,
      `An unapplied inspector draft blocks ${name}.`,
    );
  assert.equal(await deleteSolid.isDisabled(), true, 'Delete retains unapplied solid drafts.');
  await opacityField.focus();
  await opacityField.fill('-');
  assert.equal(await opacityField.inputValue(), '-');
  assert.equal(await sceneMeshState({ modelCadId: first.id, modelCadPreview: true }), null);
  await opacityField.fill('85');
  assert.deepEqual(
    await sceneMeshState({ modelCadId: first.id, modelCadPreview: true }),
    stagedPreview,
    'Correcting invalid opacity restores the entire preview.',
  );
  await opacityField.blur();
  await page.waitForFunction(() => window.cad.state().modelCad.objects[0].opacity === 0.85);
  assert.equal(
    (await state()).revision,
    beforeDraftToggle.revision + 1,
    'Leaving a corrected field commits the valid preview once.',
  );
  assert.equal((await solids())[0].size.x, 26);
  assert.deepEqual((await solids())[0].rotation, { x: 15, y: 20, z: 30 });
  assert.equal((await solids())[0].opacity, 0.85);

  await solidSection('Geometry');
  const lengthField = inspector.getByLabel('Length (mm)', { exact: true });
  await lengthField.focus();
  await lengthField.fill('28');
  await page.evaluate(() => {
    const snapshot = window.cad.core.getSnapshot();
    const body = window.cad.state().modelCad.objects[0];
    return window.cad.host.execute(
      'modelCad.update',
      { boardId: snapshot.project.pcb.id, object: { ...body, name: 'Changed by Agent' } },
      { actor: 'agent', expectedRevision: String(snapshot.revision) },
    );
  });
  await preview.getByRole('alert').filter({ hasText: 'project changed' }).waitFor();
  assert.equal(
    await deleteSolid.isDisabled(),
    true,
    'A stale Properties draft cannot delete a subsequently changed solid.',
  );
  assert.equal(await lengthField.isDisabled(), true);
  assert.equal(Number(await lengthField.inputValue()), 28);
  await inspector.getByRole('button', { name: 'Reload solid parameters' }).click();
  assert.equal(await inspector.getByLabel('Length (mm)', { exact: true }).inputValue(), '26.00');
  assert.equal(await deleteSolid.isEnabled(), true);
  assert.equal(
    await inspector.getByRole('button', { name: 'Reload solid parameters', exact: true }).count(),
    0,
    'Reload is available only for resolving the stale Properties state.',
  );
  await solidSection('General');
  await rightToggle.click();

  const moveTargetPoint = await clickSolid(first.id, { x: 5, y: 0, z: null });
  const moveSelection = await page.evaluate(
    ({ id, point }) => {
      const host = document.querySelector('.pcb-model-canvas');
      const canvas = host.querySelector('canvas');
      const inspector = document.querySelector('[aria-label="Solid properties settings"]');
      const object = window.cad.state().modelCad.objects.find((body) => body.id === id);
      const hit = document.elementFromPoint(point.x, point.y);
      const rect = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        targetId: id,
        targetPoint: point,
        expectedName: object.name,
        expectedX: object.position.x.toFixed(2),
        inspectorVisible: Boolean(inspector?.getClientRects().length),
        inspectedName: inspector?.querySelector('[aria-label="Solid name"]')?.value,
        inspectedX: inspector?.querySelector('[aria-label="Solid X position (mm)"]')?.value,
        unapplied: Boolean(inspector?.querySelector('[aria-label="Unapplied changes"]')),
        cadTool: host.dataset.cadTool,
        hostRect: rect(host),
        canvasRect: rect(canvas),
        camera: {
          type: window.camera.type,
          left: window.camera.left,
          right: window.camera.right,
          top: window.camera.top,
          bottom: window.camera.bottom,
          aspect: window.camera.aspect,
          zoom: window.camera.zoom,
        },
        elementFromPoint: hit && {
          tag: hit.tagName,
          className: hit.getAttribute('class'),
          label: hit.getAttribute('aria-label'),
        },
      };
    },
    { id: first.id, point: moveTargetPoint },
  );
  const moveSelectionMessage = `Selecting the solid before Move: ${JSON.stringify(moveSelection)}`;
  assert.equal(moveSelection.inspectorVisible, true, moveSelectionMessage);
  assert.equal(moveSelection.inspectedName, moveSelection.expectedName, moveSelectionMessage);
  assert.equal(moveSelection.inspectedX, moveSelection.expectedX, moveSelectionMessage);
  assert.equal(moveSelection.unapplied, false, moveSelectionMessage);
  assert.equal(moveSelection.cadTool, 'select', moveSelectionMessage);
  assert.equal(await modelToolAvailable(page, 'Move solid'), true, moveSelectionMessage);
  await chooseModelTool(page, 'Move solid');
  const movePanel = page.getByRole('complementary', { name: 'Move solid settings' });
  await movePanel.waitFor();
  assert.equal(await sidebar.locator('.model-tool-popup').count(), 0);
  const originalName = inspector.getByLabel('Solid name', { exact: true });
  assert.equal(await originalName.inputValue(), moveSelection.expectedName);
  assert.ok(await originalName.isDisabled());
  await solidSection('Geometry');
  await solidSection('General');
  const beforeMove = await state();
  await clickWorld({ x: 50, y: 55 });
  await page.waitForFunction(
    ({ id, old }) => {
      const body = window.cad.state().modelCad.objects.find((item) => item.id === id);
      return body.position.x !== old.x || body.position.y !== old.y;
    },
    { id: first.id, old: beforeMove.modelCad.objects[0].position },
  );
  assert.equal((await state()).revision, beforeMove.revision + 1);
  await movePanel.waitFor({ state: 'hidden' });
  assert.ok(await originalName.isEnabled());
  await rightToggle.click();
  await sidebar.waitFor({ state: 'hidden' });
  const beforeDuplicate = await state();
  await chooseModelTool(page, 'Duplicate solid');
  await waitObjects(2);
  const duplicated = (await solids()).find((body) => body.id !== first.id);
  assert.equal(
    await sidebar.isVisible(),
    true,
    'Duplicating a solid reveals the new selection Properties.',
  );
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    duplicated.name,
  );
  assert.equal(
    await inspector.getByLabel('Solid X position (mm)', { exact: true }).inputValue(),
    duplicated.position.x.toFixed(2),
  );
  assert.equal(
    await canvas.evaluate((element) => document.activeElement === element),
    true,
    'Revealing duplicate Properties returns keyboard focus to the canvas.',
  );
  assert.equal((await state()).revision, beforeDuplicate.revision + 1);
  assert.equal(
    (await state()).undoDepth,
    beforeDuplicate.undoDepth + 1,
    'Duplicate is one undo edit.',
  );
  assert.equal((await state()).pcb, beforeDuplicate.pcb);
  assert.equal(await modelToolAvailable(page, 'Delete solid'), true);
  const beforeDelete = await state();
  await deleteSolid.click();
  await waitObjects(1);
  assert.deepEqual(
    (await solids()).map((body) => body.id),
    [first.id],
  );
  assert.equal((await state()).revision, beforeDelete.revision + 1);
  assert.equal(
    (await state()).undoDepth,
    beforeDelete.undoDepth + 1,
    'Properties Delete removes only the inspected solid in one undo edit.',
  );
  assert.equal((await state()).pcb, beforeDelete.pcb, 'Properties Delete preserves PCB bytes.');
  await button('Undo').click();
  await waitObjects(2);
  assert.deepEqual((await state()).modelCad, beforeDelete.modelCad);
  assert.equal((await state()).pcb, beforeDelete.pcb);
  await button('Redo').click();
  await waitObjects(1);
  assert.deepEqual(
    (await solids()).map((body) => body.id),
    [first.id],
  );
  assert.equal((await state()).pcb, beforeDelete.pcb);
  await clickSolid(first.id, { x: 5, y: 0, z: null });
  const beforeRotate = await state();
  await chooseModelTool(page, 'Rotate solid 90°');
  await page.waitForFunction(() => window.cad.state().modelCad.objects[0].rotation.z === 120);
  assert.equal((await state()).revision, beforeRotate.revision + 1);
  const beforePan = await state();
  await chooseModelTool(page, 'Pan 3D view');
  assert.equal(await button('Interaction mode').getAttribute('aria-pressed'), 'false');
  assert.equal(await canvas.evaluate((element) => element.style.cursor), 'grab');
  await setModelSelectionCategories(page, ['Solids']);
  assert.notEqual(
    await canvas.evaluate((element) => element.style.cursor),
    'grab',
    'Changing selection categories leaves Pan and restores selection gestures.',
  );
  assert.equal(await button('Interaction mode').getAttribute('aria-pressed'), 'true');
  assert.equal((await state()).revision, beforePan.revision, 'Pan is presentation state.');
  await setModelSelectionCategories(page, ['Solids', 'Faces', 'Edges']);

  if (await inspector.isVisible()) await rightToggle.click();
  const beforeVisibility = await state();
  await selectModelVisualizationTab(page, 'Objects');
  await page.getByRole('checkbox', { name: 'Show CAD solids', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await openDisplayDrawer(page, 'Selection');
  await page.getByRole('checkbox', { name: 'Solids', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  assert.equal(
    (await state()).revision,
    beforeVisibility.revision,
    'CAD visibility and selection filters are presentation state.',
  );
  assert.equal(
    await page.evaluate((id) => {
      let visible;
      window.scene.traverse((node) => {
        if (node.userData.modelCadId === id && !node.userData.modelCadPreview)
          visible = node.parent.visible;
      });
      return visible;
    }, first.id),
    false,
  );
  for (const name of ['Place box', 'Place cylinder', 'Create sketch'])
    assert.equal(
      !(await modelToolAvailable(page, name)),
      false,
      `Selection eligibility does not block creating geometry through ${name}.`,
    );
  await booleanMenu.click();
  assert.ok(
    await page.getByRole('option', { name: 'Union', exact: true }).isDisabled(),
    'Boolean operands require eligible whole solids.',
  );
  await page.keyboard.press('Escape');
  await rightToggle.click();
  await button('Place cylinder').click();
  const cylinderPanel = page.getByRole('complementary', { name: 'Cylinder settings' });
  await cylinderPanel.getByLabel('Diameter (mm)', { exact: true }).fill('9');
  await cylinderPanel.getByLabel('Height (mm)', { exact: true }).fill('12');
  assert.equal(await sidebar.isVisible(), false, 'Placement starts with the right dock collapsed.');
  const cylinderPosition = await screenPoint({
    x: 30,
    y: 30,
    z: await page.evaluate(() => window.cad.newObject('cylinder').position.z),
  });
  await page.mouse.move(cylinderPosition.x, cylinderPosition.y);
  const beforeKeyboardPlacement = await state();
  await canvas.focus();
  await page.keyboard.press('Enter');
  await waitObjects(2);
  const cylinder = (await solids()).find((body) => body.kind === 'cylinder');
  assert.deepEqual(cylinder.size, { x: 9, y: 9, z: 12 });
  assert.equal(
    await inspector.isVisible(),
    false,
    'A new solid remains unselected while whole solids are ineligible.',
  );
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
  await openDisplayDrawer(page, 'Selection');
  assert.equal(
    await page.getByRole('checkbox', { name: 'Solids', exact: true }).isChecked(),
    false,
    'Creation retains the current selection filter.',
  );
  await page.getByRole('checkbox', { name: 'Solids', exact: true }).check();
  await page.keyboard.press('Escape');
  await setModelSelectionCategories(page, ['Solids']);
  await clickSolid(cylinder.id);
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    cylinder.name,
  );
  assert.equal(await inspector.getByLabel('Diameter (mm)', { exact: true }).inputValue(), '9.00');
  assert.equal(await inspector.getByLabel('Height (mm)', { exact: true }).inputValue(), '12.00');
  assert.equal(
    await inspector.getByLabel('Solid X position (mm)', { exact: true }).inputValue(),
    '30.00',
  );
  assert.equal(
    await inspector.getByLabel('Solid Y position (mm)', { exact: true }).inputValue(),
    '30.00',
  );
  assert.equal(await canvas.evaluate((element) => document.activeElement === element), true);
  assert.equal((await state()).revision, beforeKeyboardPlacement.revision + 1);
  assert.equal((await state()).undoDepth, beforeKeyboardPlacement.undoDepth + 1);
  assert.equal((await state()).pcb, beforeKeyboardPlacement.pcb);
  assert.equal((await state()).revision, beforeVisibility.revision + 1);
  await selectModelVisualizationTab(page, 'Objects');
  assert.equal(
    await page.getByRole('checkbox', { name: 'Show CAD solids', exact: true }).isChecked(),
    true,
  );
  await page.keyboard.press('Escape');
  await openDisplayDrawer(page, 'Selection');
  assert.equal(await page.getByRole('checkbox', { name: 'Solids', exact: true }).isChecked(), true);
  await page.keyboard.press('Escape');
  await setModelSelectionCategories(page, ['Solids', 'Faces', 'Edges']);

  for (const name of ['Create U-channel enclosure', 'Toggle enclosure cover', 'Enclosure CAD'])
    assert.equal(await button(name).count(), 0, 'Dedicated enclosure editing actions are absent.');
  if (await sidebar.isVisible()) await rightToggle.click();
  const beforeExport = await state();
  assert.equal(
    await page.evaluate(
      () => window.cad.host.catalog().find((item) => item.id === 'enclosure.exportStep')?.available,
    ),
    true,
  );
  assert.deepEqual(
    await page.evaluate(() =>
      window.cad.host.execute('enclosure.exportStep', {}, { actor: 'human' }),
    ),
    { status: 'exported', name: 'model.step' },
  );
  await page.waitForFunction(() => window.exports.length > 0);
  assert.equal(await page.evaluate(() => window.exports.at(-1).source), beforeExport.source);
  assert.equal((await state()).revision, beforeExport.revision);

  await page.evaluate(() => window.cad.core.updateSource('invalid pending source'));
  await page.waitForFunction(
    () => document.querySelector('button[aria-label="Place box"]').disabled,
  );
  for (const name of [
    'Place box',
    'Place cylinder',
    'Move solid',
    'Rotate solid 90°',
    'Duplicate solid',
    'Delete solid',
    'Undo',
    'Redo',
  ])
    assert.equal(!(await modelToolAvailable(page, name)), true, `Pending Source blocks ${name}.`);
  assert.equal(
    await modelToolAvailable(page, 'Pan 3D view'),
    true,
    'The compact Edit menu retains camera navigation while Source blocks design edits.',
  );
  assert.equal(
    await page.evaluate(
      () => window.cad.host.catalog().find((item) => item.id === 'enclosure.exportStep')?.available,
    ),
    false,
  );
  await assert.rejects(
    page.evaluate(() => window.cad.host.execute('enclosure.exportStep', {}, { actor: 'human' })),
    /Apply Source edits/,
  );
  const guarded = await state();
  assert.equal(
    await page.evaluate(async () => {
      try {
        const snapshot = window.cad.core.getSnapshot();
        await window.cad.host.execute(
          'modelCad.add',
          { boardId: snapshot.project.pcb.id, object: window.cad.newObject('box') },
          { actor: 'human', expectedRevision: String(snapshot.revision) },
        );
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );
  assert.equal((await state()).revision, guarded.revision);
  await page.evaluate(() => window.cad.core.discardSource());

  const frozenRequests = requests;
  const visibleMeshes = await meshCount();
  await page.evaluate(() => window.cad.setActive(false));
  const deferredId = await page.evaluate(async () => {
    const snapshot = window.cad.core.getSnapshot(),
      object = window.cad.newObject('cylinder');
    await window.cad.host.execute(
      'modelCad.add',
      { boardId: snapshot.project.pcb.id, object },
      { actor: 'agent', expectedRevision: String(snapshot.revision) },
    );
    return object.id;
  });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await meshCount(), visibleMeshes, 'Hidden Assembly defers CAD mesh rebuilds.');
  assert.equal(requests, frozenRequests, 'Hidden CAD updates start no library requests.');
  await page.evaluate(() => window.cad.setActive(true));
  await page.waitForFunction((id) => {
    let found = false;
    window.scene.traverse((node) => {
      if (node.userData.modelCadId === id && !node.userData.modelCadPreview) found = true;
    });
    return found;
  }, deferredId);
  assert.equal(requests, frozenRequests, 'CAD edits retain component/model caches.');
  assert.equal(
    await page.evaluate(
      () => document.querySelector('.pcb-model-canvas canvas') === window.originalCanvas,
    ),
    true,
  );
  assert.equal(await page.evaluate(() => window.camera === window.originalCamera), true);
  assert.equal((await state()).pcb, initial.pcb, 'Model CAD never changes PCB source data.');

  const beforeFitFixture = await state();
  await page.evaluate(async (id) => {
    const snapshot = window.cad.core.getSnapshot();
    const object = window.cad.state().modelCad.objects.find((body) => body.id === id);
    await window.cad.host.execute(
      'modelCad.update',
      {
        boardId: snapshot.project.pcb.id,
        object: { ...object, position: { ...object.position, x: 1000 } },
      },
      { actor: 'human', expectedRevision: String(snapshot.revision) },
    );
  }, first.id);
  await page.waitForFunction((id) => {
    let found = false;
    window.scene.traverse((node) => {
      if (node.userData.modelCadId === id && !node.userData.modelCadPreview)
        found = node.position.x === 1000;
    });
    return found;
  }, first.id);
  const fitLabels = ['Show CAD solids', 'Show components'];
  await selectModelVisualizationTab(page, 'Objects');
  const displayBeforeFit = await Promise.all(
    fitLabels.map((name) => page.getByRole('checkbox', { name, exact: true }).isChecked()),
  );
  for (const name of fitLabels) await page.getByRole('checkbox', { name, exact: true }).uncheck();
  await page.keyboard.press('Escape');
  const fitState = await state();
  const fitNative = await page.evaluate(() => window.cad.core.getNativeFiles());
  const fitCamera = async () => {
    await runCanvasAction(page, 'Fit 3D board');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.deepEqual(
      await state(),
      fitState,
      'Fit and visibility changes never edit Core or undo.',
    );
    return {
      ...(await cameraState()),
      span: await page.evaluate(
        () => (window.camera.top - window.camera.bottom) / window.camera.zoom,
      ),
    };
  };
  const setFitDisplay = async (name, visible) => {
    await selectModelVisualizationTab(page, 'Objects');
    await page.getByRole('checkbox', { name, exact: true }).setChecked(visible);
    await page.keyboard.press('Escape');
  };
  const boardOnlyFit = await fitCamera();
  const assertBoardOnlyFit = async () => {
    const actual = await fitCamera();
    for (const key of ['position', 'quaternion'])
      actual[key].forEach((value, index) =>
        assert.ok(
          Math.abs(value - boardOnlyFit[key][index]) < 1e-7,
          'Hidden geometry cannot alter Fit.',
        ),
      );
    assert.ok(Math.abs(actual.span - boardOnlyFit.span) < 1e-7);
    assert.equal(actual.zoom, boardOnlyFit.zoom);
  };
  await setFitDisplay('Show CAD solids', true);
  assert.ok(
    (await fitCamera()).span > boardOnlyFit.span * 5,
    'Fit includes a visible remote solid.',
  );
  await setFitDisplay('Show CAD solids', false);
  await assertBoardOnlyFit();
  await setFitDisplay('Show components', true);
  assert.ok(
    Math.abs((await fitCamera()).position[2] - boardOnlyFit.position[2]) > 0.1,
    'A visible component contributes its height to Fit.',
  );
  await setFitDisplay('Show components', false);
  await assertBoardOnlyFit();
  assert.deepEqual(
    await page.evaluate(() => window.cad.core.getNativeFiles()),
    fitNative,
    'Repeated Fit and visibility changes preserve every native file byte.',
  );
  await button('Undo').click();
  await page.waitForFunction(
    (source) => window.cad.state().source === source,
    beforeFitFixture.source,
  );
  assert.equal((await state()).undoDepth, beforeFitFixture.undoDepth);
  assert.equal((await state()).pcb, beforeFitFixture.pcb);
  await selectModelVisualizationTab(page, 'Objects');
  for (const [index, name] of fitLabels.entries())
    await page.getByRole('checkbox', { name, exact: true }).setChecked(displayBeforeFit[index]);
  await page.keyboard.press('Escape');

  await runCanvasAction(page, 'Fit 3D board');
  await preview.screenshot({ path: `${uiOutput}/model-cad-tools-ui.png` });
  await clickSolid(first.id, { x: 5, y: 0, z: null });
  await inspector.waitFor();
  await preview.screenshot({ path: `${uiOutput}/model-cad-inspector-ui.png` });
  const originalTheme = await page.evaluate(() =>
    document.documentElement.getAttribute('data-theme'),
  );
  const selectionDrawer = page.getByRole('group', { name: 'Selection', exact: true });
  const selectionDisclosure = selectionDrawer.getByRole('button', {
    name: 'Selection',
    exact: true,
  });
  const selectionExpanded = (await selectionDisclosure.getAttribute('aria-expanded')) === 'true';
  await openDisplayDrawer(page, 'Selection');
  try {
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (theme) => document.documentElement.setAttribute('data-theme', theme),
        theme,
      );
      await toolbar.screenshot({
        path: `${uiOutput}/model-cad-toolbar-${theme}.png`,
      });
      await selectionDrawer.screenshot({ path: `${uiOutput}/model-cad-selection-${theme}.png` });
    }
  } finally {
    await page.evaluate((theme) => {
      if (theme === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', theme);
    }, originalTheme);
    if (!selectionExpanded) await selectionDisclosure.click();
  }

  const beforeSketch = await state();
  const beforeSketchNative = sketchInputOnly
    ? await page.evaluate(() => window.cad.core.getNativeFiles())
    : null;
  const beforeSketchCount = (await solids()).length;
  const sketchCameraState = () =>
    page.evaluate(() => ({
      position: window.camera.position.toArray(),
      quaternion: window.camera.quaternion.toArray(),
      up: window.camera.up.toArray(),
      target: window.modelOrbit.target.toArray(),
      zoom: window.camera.zoom,
      orthographic: window.camera.isOrthographicCamera === true,
    }));
  const assertSketchCameraRestored = async (expected, message) => {
    await page.waitForFunction((expected) => {
      const camera = window.camera;
      return (
        (camera.isOrthographicCamera === true) === expected.orthographic &&
        Math.abs(camera.zoom - expected.zoom) < 1e-6 &&
        ['position', 'quaternion', 'up'].every((field) =>
          camera[field]
            .toArray()
            .every((value, index) => Math.abs(value - expected[field][index]) < 1e-6),
        ) &&
        window.modelOrbit.target
          .toArray()
          .every((value, index) => Math.abs(value - expected.target[index]) < 1e-6)
      );
    }, expected);
    const actual = await sketchCameraState();
    for (const field of ['position', 'quaternion', 'up', 'target'])
      assert.ok(
        actual[field].every((value, index) => Math.abs(value - expected[field][index]) < 1e-6),
        `${message}: ${field} ${JSON.stringify({ actual: actual[field], expected: expected[field] })}`,
      );
    assert.ok(Math.abs(actual.zoom - expected.zoom) < 1e-6, `${message}: zoom`);
    assert.equal(actual.orthographic, expected.orthographic, `${message}: projection`);
  };
  const waitSketchPhase = async (phase) => {
    await page
      .waitForFunction(
        (phase) => document.querySelector('.pcb-model-canvas').dataset.sketchPhase === phase,
        phase,
      )
      .catch(async (cause) => {
        await preview.screenshot({ path: `${uiOutput}/model-sketch-phase-failure.png` });
        throw new Error(
          `Expected sketch phase ${phase}: ${JSON.stringify(
            await page.evaluate(() => ({
              actual: document.querySelector('.pcb-model-canvas').dataset.sketchPhase,
              mode: window.modelMode,
              panels: [...document.querySelectorAll('aside[aria-label]')].map((node) =>
                node.getAttribute('aria-label'),
              ),
            })),
          )}`,
          { cause },
        );
      });
  };
  const sketchGrid = () =>
    page.evaluate(() => {
      const grids = [];
      window.scene.updateMatrixWorld(true);
      window.scene.traverseVisible((node) => {
        if (!node.userData.modelCadSketchGrid) return;
        const positions = node.geometry.attributes.position;
        const coordinates = [new Set(), new Set(), new Set()];
        const directions = new Set();
        let orthogonal = true;
        for (let index = 0; index < positions.count; index += 2) {
          const from = new window.THREE.Vector3()
            .fromBufferAttribute(positions, index)
            .applyMatrix4(node.matrixWorld)
            .toArray();
          const to = new window.THREE.Vector3()
            .fromBufferAttribute(positions, index + 1)
            .applyMatrix4(node.matrixWorld)
            .toArray();
          const changed = from.flatMap((value, axis) =>
            Math.abs(value - to[axis]) > 1e-5 ? [axis] : [],
          );
          orthogonal &&= changed.length === 1;
          if (changed.length === 1) directions.add(changed[0]);
          for (let axis = 0; axis < 3; axis++)
            if (Math.abs(from[axis] - to[axis]) < 1e-5)
              coordinates[axis].add(Number(from[axis].toFixed(5)));
        }
        grids.push({
          lineSegments: node.isLineSegments === true,
          points: node.isPoints === true,
          selectedSpacing: node.userData.modelGridSpacing,
          displaySpacing: node.userData.modelGridDisplaySpacing,
          orthogonal,
          directions: [...directions].sort(),
          coordinates: coordinates.map((values) => [...values].sort((a, b) => a - b)),
        });
      });
      return grids;
    });
  const waitSketchGrid = (visible) =>
    page.waitForFunction((visible) => {
      let count = 0;
      window.scene.traverseVisible((node) => {
        if (node.userData.modelCadSketchGrid) count++;
      });
      return visible ? count === 1 : count === 0;
    }, visible);
  const setSketchGrid = async (visible, spacing = 0.5) => {
    await page.evaluate(
      ({ visible, spacing }) => {
        window.cad.setGrid(visible);
        window.cad.setGridSpacing(spacing);
      },
      { visible, spacing },
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await waitSketchGrid(visible);
    if (visible)
      await page.waitForFunction((spacing) => {
        let current = false;
        window.scene.traverseVisible((node) => {
          if (node.userData.modelCadSketchGrid)
            current = node.userData.modelGridSpacing === spacing;
        });
        return current;
      }, spacing);
  };
  const contourGeometry = () =>
    page.evaluate(() => {
      const lines = [];
      window.scene.traverse((node) => {
        if (node.userData.modelCadSketch && node.isLine)
          lines.push(Array.from(node.geometry.attributes.position.array));
      });
      return lines;
    });
  const previewMeshCount = () =>
    page.evaluate(() => {
      let count = 0;
      window.scene.traverse((node) => {
        if (node.userData.modelCadPreview && node.isMesh) count++;
      });
      return count;
    });
  const planePanel = page.getByRole('complementary', {
    name: 'Sketch plane settings',
    exact: true,
  });
  const commands = page.getByRole('group', { name: 'Sketch commands' });
  const sketchPanel = page.getByRole('complementary', { name: 'Sketch settings', exact: true });
  const profilePanel = page.getByRole('complementary', { name: 'Sketch profile', exact: true });
  const extrude = page.getByRole('complementary', { name: 'Extrude settings', exact: true });
  const chooseSketchPlane = async (plane) => {
    const selector = button(plane + ' plane');
    await selector.click();
    assert.equal(await selector.getAttribute('aria-pressed'), 'true');
  };
  await waitSketchGrid(false);
  for (const [plane, axis, offset, normal] of [
    ['XY', 'z', 4.5, [0, 0, 1]],
    ['XZ', 'y', 31.5, [0, 1, 0]],
    ['YZ', 'x', 45.5, [1, 0, 0]],
  ]) {
    const beforePlaneCamera = await sketchCameraState();
    await button('Create sketch').click();
    await planePanel.waitFor();
    assert.equal(await planePanel.getByRole('button', { name: 'Collapse tool settings' }).count(), 0);
    await waitSketchPhase('plane');
    await waitSketchGrid(false);
    await chooseSketchPlane(plane);
    const planeOffset = planePanel.getByLabel('Sketch plane offset (mm)', { exact: true });
    assert.equal(
      Number(await planeOffset.inputValue()),
      0,
      `${plane} starts with zero offset along its normal axis.`,
    );
    await planeOffset.fill('-');
    assert.equal(
      await planePanel.getByRole('button', { name: 'Start sketch', exact: true }).isDisabled(),
      true,
    );
    await planeOffset.fill(String(offset));
    await page.waitForFunction(
      ({ plane, axis, offset }) => {
        const expected = { x: 'X', y: 'Y', z: 'Z' }[axis];
        if (window.modelMode !== `${plane} plane · ${expected} = ${offset} mm`) return false;
        let surface;
        window.scene.traverseVisible((node) => {
          if (node.isMesh && node.userData.modelCadSketchPlane) surface = node;
        });
        return (
          surface &&
          Math.abs(
            surface.getWorldPosition(new window.THREE.Vector3())[axis] -
              (axis === 'y' ? -offset : offset),
          ) < 1e-6
        );
      },
      { plane, axis, offset },
    );
    for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
      await planeOffset.dispatchEvent('keydown', { key: 'Enter', ...composition });
      assert.equal(await canvas.getAttribute('data-sketch-phase'), 'plane');
    }
    await planeOffset.dispatchEvent('compositionstart');
    await planeOffset.press('Enter');
    assert.equal(await canvas.getAttribute('data-sketch-phase'), 'plane');
    await planeOffset.dispatchEvent('compositionend');
    const canvasBounds = await canvas.boundingBox();
    await page.mouse.click(
      canvasBounds.x + canvasBounds.width / 2,
      canvasBounds.y + canvasBounds.height / 2,
    );
    assert.equal(
      await page.evaluate(() => window.modelCadGui.sketch?.points.length ?? 0),
      0,
      'The plane preview cannot accept drawing points before Start sketch.',
    );
    assert.deepEqual(await state(), beforeSketch);
    await assertSketchCameraRestored(
      beforePlaneCamera,
      'Choosing a workplane does not replace the 3D camera',
    );
    await planePanel.getByRole('button', { name: 'Start sketch', exact: true }).click();
    await waitSketchPhase('sketch');
    await sketchPanel.waitFor();
    await page
      .waitForFunction(
        ({ axis, offset, normal }) => {
          const sketch = window.modelCadGui.sketch;
          if (!sketch || sketch.origin[axis] !== offset) return false;
          const target = [sketch.origin.x, -sketch.origin.y, sketch.origin.z];
          const direction = window.camera.getWorldDirection(new window.THREE.Vector3()).toArray();
          return (
            target.every(
              (value, index) => Math.abs(value - window.modelOrbit.target.toArray()[index]) < 1e-6,
              // OrbitControls keeps polar views one microradian from its singularity.
            ) && direction.every((value, index) => Math.abs(value + normal[index]) < 2e-6)
          );
        },
        { axis, offset, normal },
      )
      .catch(async (cause) => {
        throw new Error(
          `${plane} sketch frame: ${JSON.stringify(
            await page.evaluate(() => ({
              sketch: window.modelCadGui.sketch,
              target: window.modelOrbit.target.toArray(),
              position: window.camera.position.toArray(),
              direction: window.camera.getWorldDirection(new window.THREE.Vector3()).toArray(),
              up: window.camera.up.toArray(),
              orthographic: window.camera.isOrthographicCamera,
            })),
          )}`,
          { cause },
        );
      });
    assert.deepEqual(
      await page.evaluate(() => window.camera.up.toArray()),
      plane === 'XY' ? [0, 1, 0] : [0, 0, 1],
      `${plane} starts with the matching workplane camera frame.`,
    );
    assert.equal(await page.evaluate(() => window.camera.isOrthographicCamera), true);
    await waitSketchGrid(true);
    const [gridFrame] = await sketchGrid();
    assert.equal(gridFrame.lineSegments && !gridFrame.points && gridFrame.orthogonal, true);
    const normalAxis = normal.findIndex((value) => value !== 0);
    assert.deepEqual(
      gridFrame.directions,
      [0, 1, 2].filter((axis) => axis !== normalAxis),
    );
    assert.deepEqual(
      gridFrame.coordinates[normalAxis],
      [axis === 'y' ? -offset : offset],
      `${plane} grid lines lie on the chosen absolute workplane offset.`,
    );
    for (const name of ['Draw rectangle', 'Draw circle', 'Draw polyline'])
      assert.equal(await commands.getByRole('button', { name, exact: true }).count(), 1);
    assert.equal(await conversionTools.count(), 0);
    assert.equal(
      await page
        .locator('.pcb-object-stage')
        .getByRole('complementary', { name: 'Sketch settings', exact: true })
        .count(),
      1,
    );
    assert.equal(
      await sidebar.getByRole('group', { name: 'Visualization', exact: true }).count(),
      1,
    );
    assert.equal(await sidebar.getByRole('group', { name: 'Selection', exact: true }).count(), 1);
    assert.equal(
      await commands.getByRole('button', { name: 'Measure sketch', exact: true }).count(),
      1,
    );
    assert.equal(
      await toolbar.getByRole('button', { name: 'Place box', exact: true }).isDisabled(),
      true,
      'The original toolbar stays visible with conflicting commands disabled.',
    );
    assert.equal(await button('Finish sketch').isDisabled(), true);
    await button('Exit sketch').click();
    await sketchPanel.waitFor({ state: 'hidden' });
    await waitSketchGrid(false);
    await assertSketchCameraRestored(
      beforePlaneCamera,
      'Cancelling sketch drawing restores the 3D camera',
    );
    assert.deepEqual(
      await state(),
      beforeSketch,
      'Workplane setup and cancellation create no native edits or undo.',
    );
  }

  // Offset editing keeps the 3D view; Start sketch aligns to the exact distant plane.
  const beforeRemoteCamera = await sketchCameraState();
  await button('Create sketch').click();
  await chooseSketchPlane('XZ');
  const remoteOffset = planePanel.getByLabel('Sketch plane offset (mm)', { exact: true });
  assert.equal(await planePanel.getByText('Offset', { exact: true }).count(), 1);
  assert.equal(
    await planePanel.getByRole('button', { name: 'Locate sketch plane', exact: true }).count(),
    0,
  );
  await remoteOffset.fill('212');
  await page.waitForFunction(() => window.modelCadGui.sketch?.origin.y === 212);
  await assertSketchCameraRestored(
    beforeRemoteCamera,
    'Editing a plane offset preserves the 3D view',
  );
  await remoteOffset.fill('-');
  assert.equal(
    await planePanel.getByRole('button', { name: 'Start sketch', exact: true }).isDisabled(),
    true,
  );
  await page.waitForFunction(() => {
    let count = 0;
    window.scene.traverseVisible((node) => {
      if (node.userData.modelCadSketchPlane) count++;
    });
    return count === 0;
  });
  await remoteOffset.fill('212');
  await planePanel.getByRole('button', { name: 'Start sketch', exact: true }).click();
  await waitSketchPhase('sketch');
  await page.waitForFunction(() => {
    const origin = window.modelCadGui.sketch?.origin;
    if (!origin || origin.y !== 212) return false;
    const point = new window.THREE.Vector3(origin.x, -origin.y, origin.z).project(window.camera);
    return Math.abs(point.x) < 1e-5 && Math.abs(point.y) < 1e-5 && point.z > -1 && point.z < 1;
  });
  await button('Exit sketch').click();
  await assertSketchCameraRestored(
    beforeRemoteCamera,
    'Cancelling a distant sketch restores the camera',
  );
  assert.deepEqual(await state(), beforeSketch);

  const sketchPlaneOffset = sketchInputOnly ? 0 : 4.5;
  if (sketchInputOnly) {
    await selectModelView(page, 'Top view');
    await settleSketchCamera();
  }
  const beforeSketchCamera = await sketchCameraState();
  await button('Create sketch').click();
  const sketchOffsetInput = planePanel.getByLabel('Sketch plane offset (mm)', { exact: true });
  assert.equal(Number(await sketchOffsetInput.inputValue()), 0);
  if (sketchPlaneOffset) await sketchOffsetInput.fill(String(sketchPlaneOffset));
  await preview.screenshot({ path: `${uiOutput}/model-sketch-flow-plane.png` });
  await planePanel.getByRole('button', { name: 'Start sketch', exact: true }).click();
  await waitSketchPhase('sketch');
  await sketchPanel.waitFor();
  await button('Draw circle').click();
  await page.waitForFunction(() => window.modelCadGui.sketch?.shape === 'circle');
  await button('Draw polyline').click();
  await page.waitForFunction(() => window.modelCadGui.sketch?.shape === 'polygon');
  await button('Draw rectangle').click();
  await page.waitForFunction(() => window.modelCadGui.sketch?.shape === 'rectangle');
  assert.equal(await page.getByRole('application', { name: '2D sketch canvas' }).count(), 0);
  assert.equal(
    await canvas.locator('canvas').count(),
    1,
    'Sketching uses the existing PCB Assembly canvas.',
  );
  assert.equal(await button('Finish sketch').isDisabled(), true);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const startSketch = await screenPoint({ x: 42, y: 30, z: sketchPlaneOffset });
  const endSketch = await screenPoint({ x: 58, y: 46, z: sketchPlaneOffset });
  assert.equal(
    await page.evaluate(
      ({ startSketch, endSketch }) =>
        [startSketch, endSketch].every(
          (point) => document.elementFromPoint(point.x, point.y)?.tagName === 'CANVAS',
        ),
      { startSketch, endSketch },
    ),
    true,
    'Sketch drawing targets the same PCB rendering surface.',
  );
  if (sketchInputOnly) {
    await button('Draw polyline').click();
    const opacity = page.getByRole('slider', { name: 'Sketch reference opacity' });
    const overlay = page.getByRole('group', { name: 'Sketch dimensions and references' });
    const live = overlay.locator('[data-sketch-segment="live"]');
    await opacity.fill('10');
    await page.mouse.click(startSketch.x, startSketch.y);
    await page.mouse.move(endSketch.x, endSketch.y, { steps: 4 });
    await live.waitFor();
    const line = await live.boundingBox();
    assert.ok(
      Math.abs(line.width - (endSketch.x - startSketch.x)) < 3 &&
        Math.abs(line.height - (endSketch.y - startSketch.y)) < 3,
      'The first segment follows the drawing cursor at low reference opacity',
    );
    await preview.screenshot({ path: `${uiOutput}/model-sketch-light-reference.png` });
    await page.mouse.click(endSketch.x, startSketch.y);
    await page.mouse.click(endSketch.x, endSketch.y);
    await page.keyboard.down('Alt');
    await page.mouse.move(startSketch.x + 6, startSketch.y);
    assert.equal(await overlay.getByText('Close profile').count(), 0);
    await page.keyboard.up('Alt');
    await page.mouse.move(startSketch.x + 5, startSketch.y);
    await overlay.getByText('Close profile', { exact: true }).waitFor();
    await page.mouse.click(startSketch.x + 5, startSketch.y);
    await page.waitForFunction(() => window.modelCadGui.sketch.closed);
    assert.equal(await live.count(), 0);
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.points.length), 3);
    assert.equal(await button('Finish sketch').isEnabled(), true);
    await button('Clear sketch').click();
    await opacity.fill('52');
    assert.deepEqual(await state(), beforeSketch);
  }
  for (const shape of ['rectangle', 'circle']) {
    await button(shape === 'rectangle' ? 'Draw rectangle' : 'Draw circle').click();
    await button('Clear sketch').click();
    await page.mouse.click(startSketch.x, startSketch.y);
    assert.equal(
      await preview.getByRole('alert').count(),
      0,
      `${shape}: the first point is an incomplete gesture, not an invalid solid.`,
    );
    assert.equal(await button('Finish sketch').isDisabled(), true);
    const anchor = await page.evaluate(() => window.modelCadGui.sketch.points[0]);
    if (shape === 'rectangle') {
      await page.mouse.move(endSketch.x, startSketch.y);
      assert.equal(await preview.getByRole('alert').count(), 0);
      assert.equal(await button('Finish sketch').isDisabled(), true);
    }
    await page.mouse.move(endSketch.x, endSketch.y, { steps: 4 });
    const following = await page.evaluate(() => window.modelCadGui.sketch);
    assert.deepEqual(following.points[0], anchor);
    assert.notDeepEqual(
      following.points[1],
      anchor,
      'The first click retains a live pointer preview.',
    );
    assert.equal(following.closed, false);
    assert.equal(await button('Finish sketch').isDisabled(), true);
    await page.mouse.click(endSketch.x, endSketch.y);
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.closed), true);
    assert.equal(await button('Finish sketch').isEnabled(), true);
    assert.equal(await preview.getByRole('alert').count(), 0);
    assert.deepEqual(await state(), beforeSketch, 'Click drawing never commits a partial solid.');
    const section = () => page.evaluate(() => window.modelCadGui.sketch.contours);
    const closedSection = await section();
    assert.equal(closedSection.length, 1);
    await canvas.press('Control+z');
    assert.deepEqual(await section(), []);
    await button('Redo sketch edit').click();
    assert.deepEqual(await section(), closedSection);
    await button('Clear sketch').click();
    await canvas.press('Control+z');
    assert.deepEqual(await section(), closedSection);
    await canvas.press('Control+Shift+z');
    assert.deepEqual(await section(), []);
    await button('Undo sketch edit').click();
    assert.deepEqual(await section(), closedSection);
    await canvas.press('Control+y');
    assert.deepEqual(await section(), []);
    await page.mouse.click(startSketch.x, startSketch.y);
    await page.mouse.click(endSketch.x, endSketch.y);
    assert.deepEqual(await section(), closedSection);
    await button('Clear sketch').click();
    assert.equal(await button('Redo sketch edit').isDisabled(), true);
    await canvas.dispatchEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      isComposing: true,
      keyCode: 229,
    });
    assert.deepEqual(await section(), []);
    await canvas.press('Control+z');
    assert.deepEqual(await section(), closedSection, 'Undo Clear restores a just-closed stroke.');
    await canvas.press('Control+z');
    assert.deepEqual(await section(), []);
    await canvas.press('Control+Shift+z');
    assert.deepEqual(await section(), closedSection);
    await button('Measure sketch').click();
    await canvas.press('Control+z');
    assert.deepEqual(await section(), closedSection);
    await button('Done measuring').click();
    assert.deepEqual(await state(), beforeSketch, 'Sketch history is local to the active draft.');
    await button('Clear sketch').click();
    await page.mouse.click(startSketch.x, startSketch.y);
    await canvas.dispatchEvent('keydown', { key: 'Escape', keyCode: 229, isComposing: true });
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.points.length), 2);
    await canvas.press('Escape');
    await page.waitForFunction(() => window.modelCadGui.sketch.points.length === 0);
    assert.equal(await page.evaluate(() => window.modelCadGui.sketch.points.length), 0);
    assert.equal(await canvas.getAttribute('data-sketch-phase'), 'sketch');
    assert.equal(await button('Finish sketch').isDisabled(), true);
    await page.mouse.move(startSketch.x, startSketch.y);
    await page.mouse.down();
    await page.mouse.move(endSketch.x, endSketch.y, { steps: 4 });
    await page.mouse.up();
    assert.equal(
      await button('Finish sketch').isEnabled(),
      true,
      `${shape} still supports dragging.`,
    );
    await button('Clear sketch').click();
  }
  await button('Draw rectangle').click();
  await page.mouse.move(startSketch.x, startSketch.y);
  await page.mouse.down();
  await page.mouse.move(endSketch.x, endSketch.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    let line = false;
    window.scene.traverse((node) => {
      if (node.userData.modelCadSketch && node.isLine) line = true;
    });
    return line;
  });
  assert.deepEqual(
    await state(),
    beforeSketch,
    'Shared-canvas sketch lines are transient presentation.',
  );
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    await canvas.dispatchEvent('keydown', { key: 'Enter', ...composition });
    assert.equal(await canvas.getAttribute('data-sketch-phase'), 'sketch');
  }
  const drawnContour = await contourGeometry();
  await settleSketchCamera();
  const beforeGridCamera = await sketchCameraState();
  const physicalSceneIdentity = () =>
    page.evaluate(() => {
      const meshes = [];
      window.scene.traverse((node) => {
        if (node.isMesh) meshes.push([node.uuid, node.geometry.uuid]);
      });
      return {
        scene: window.scene.uuid,
        canvasRetained:
          document.querySelector('.pcb-model-canvas canvas') === window.originalCanvas,
        meshes,
      };
    });
  const beforeGridScene = await physicalSceneIdentity();
  const beforeGridRequests = requests;
  const gridOrigin = await page.evaluate(() => {
    const { x, y, z } = window.modelCadGui.sketch.origin;
    return [x, -y, z];
  });
  for (const spacing of [10, 0.5]) {
    await setSketchGrid(true, spacing);
    const [lines] = await sketchGrid();
    assert.equal(lines.lineSegments && !lines.points && lines.orthogonal, true);
    assert.equal(lines.selectedSpacing, spacing);
    assert.ok(Number.isInteger(Math.log2(lines.displaySpacing / spacing)));
    for (const axis of [0, 1]) {
      const coordinates = lines.coordinates[axis];
      assert.ok(coordinates.length > 2, 'The sketch shows intersecting line families.');
      for (let index = 0; index < coordinates.length; index++) {
        const multiple = (coordinates[index] - gridOrigin[axis]) / lines.displaySpacing;
        assert.ok(Math.abs(multiple - Math.round(multiple)) < 1e-4);
        if (index > 0)
          assert.ok(
            Math.abs(coordinates[index] - coordinates[index - 1] - lines.displaySpacing) < 1e-4,
            'Actual line intervals follow the selected density and workplane origin.',
          );
      }
    }
    await assertSketchCameraRestored(beforeGridCamera, 'Grid density preserves the drawing camera');
    assert.deepEqual(await contourGeometry(), drawnContour);
    assert.deepEqual(await state(), beforeSketch);
    assert.deepEqual(await physicalSceneIdentity(), beforeGridScene);
  }
  await setSketchGrid(false);
  assert.deepEqual(await contourGeometry(), drawnContour, 'Off hides grid lines, not the sketch.');
  await assertSketchCameraRestored(beforeGridCamera, 'Grid Off preserves the drawing camera');
  assert.deepEqual(await state(), beforeSketch);
  assert.deepEqual(await physicalSceneIdentity(), beforeGridScene);
  await setSketchGrid(true);
  assert.equal(requests, beforeGridRequests, 'Sketch grid changes never reload model resources.');
  async function captureSketchThemes(stage) {
    const savedTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme'),
    );
    try {
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (theme) => document.documentElement.setAttribute('data-theme', theme),
          theme,
        );
        await page.waitForFunction(
          (theme) => document.querySelector('.pcb-model-preview').dataset.modelTheme === theme,
          theme,
        );
        await preview.screenshot({ path: `${uiOutput}/model-sketch-${stage}-${theme}.png` });
      }
    } finally {
      await page.evaluate((theme) => {
        if (theme === null) document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', theme);
      }, savedTheme);
    }
  }
  await captureSketchThemes('grid');
  assert.equal(
    await sketchPanel.getByRole('button', { name: 'Change plane', exact: true }).count(),
    0,
  );
  assert.equal(await button('Finish sketch').isEnabled(), true);
  await preview.screenshot({ path: `${uiOutput}/model-sketch-flow-sketch.png` });
  await button('Finish sketch').click();
  await waitSketchPhase('profile');
  await waitSketchGrid(false);
  await profilePanel.waitFor();
  assert.equal(await page.getByRole('region', { name: 'Sketch tools' }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Feature settings' }).count(), 1);
  assert.equal(await sidebar.getByRole('group', { name: 'Visualization', exact: true }).count(), 1);
  assert.equal(await toolbar.getAttribute('data-sketch-tools'), null);
  await assertSketchCameraRestored(
    beforeSketchCamera,
    'Finish sketch returns to the previous 3D camera',
  );
  assert.equal(await extrude.count(), 0, 'Finish sketch does not automatically start extrusion.');
  assert.equal(await previewMeshCount(), 0, 'A finished profile has no unsolicited solid preview.');
  const finishedContour = await contourGeometry();
  assert.ok(finishedContour.length > 0, 'The finished sketch keeps its visible outline in 3D.');
  assert.deepEqual(
    await state(),
    beforeSketch,
    'Finishing a profile creates no solid or undo edit.',
  );
  assert.equal(
    await toolbar.getByRole('button', { name: 'Draw rectangle', exact: true }).count(),
    0,
  );
  assert.equal(
    await profilePanel.getByRole('button', { name: 'Extrude sketch', exact: true }).isEnabled(),
    true,
  );
  await preview.screenshot({ path: `${uiOutput}/model-sketch-flow-profile.png` });
  if (sketchPlaneOnly) {
    await profilePanel.getByRole('button', { name: 'Extrude sketch', exact: true }).press('Enter');
    await waitSketchPhase('extrude');
    assert.equal(await button('Extrude sketch').count(), 0);
    assert.equal(await button('Edit sketch').isEnabled(), true);
    await extrude.getByRole('button', { name: 'Cancel', exact: true }).click();
    await waitSketchPhase('profile');
    await profilePanel.getByRole('button', { name: 'Discard sketch', exact: true }).click();
    await assertSketchCameraRestored(
      beforeSketchCamera,
      'Discarding a profile restores the camera',
    );
    assert.deepEqual(await state(), beforeSketch);
    if (colorOnly) {
      await clickSolid(first.id, { x: 5, y: 0, z: null });
      await inspector.waitFor();
      await solidSection('Appearance');
      const beforeColor = await state();
      const target = (await solids()).find((body) => body.id === first.id);
      const picker = inspector.getByRole('textbox', { name: 'Solid HEX color', exact: true });
      const trigger = inspector.getByRole('button', { name: 'Solid color', exact: true });
      const palette = page.getByRole('dialog', { name: 'Solid color', exact: true });
      const resetColor = palette.getByRole('button', { name: 'Reset', exact: true });
      const defaultColor = `#${modelCadColor(target).toString(16).padStart(6, '0')}`;
      assert.equal(await picker.inputValue(), defaultColor);
      await trigger.click();
      assert.equal(await resetColor.isDisabled(), true);
      const hue = palette.getByRole('slider', { name: 'Hue' });
      await hue.press('ArrowRight');
      await hue.press('ArrowRight');
      assert.deepEqual(await state(), beforeColor, 'Continuous palette adjustments stay local.');
      await palette.getByRole('option', { name: 'Orange' }).click();
      await page.waitForFunction(
        (id) =>
          window.cad.state().modelCad.objects.find((body) => body.id === id)?.color === '#ed822f',
        first.id,
      );
      assert.equal((await state()).undoDepth, beforeColor.undoDepth + 1);
      await trigger.click();
      await trigger.dispatchEvent('compositionstart');
      await resetColor.press('Enter');
      assert.equal(await picker.inputValue(), '#ed822f', 'IME cannot reset the color draft.');
      await trigger.dispatchEvent('compositionend');
      await resetColor.press('Escape');
      await picker.fill('#bad');
      await picker.press('Enter');
      assert.equal(await deleteSolid.isDisabled(), true);
      await picker.press('Escape');
      assert.equal(await picker.inputValue(), '#ed822f');
      await rightToggle.click();
      await rightToggle.click();
      assert.equal(
        await picker.inputValue(),
        '#ed822f',
        'Accepted color survives hidden Properties.',
      );
      assert.equal((await state()).undoDepth, beforeColor.undoDepth + 1);
      assert.equal((await state()).pcb, beforeColor.pcb);
      const themeBeforeColor = await page.evaluate(() =>
        document.documentElement.getAttribute('data-theme'),
      );
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (theme) => document.documentElement.setAttribute('data-theme', theme),
          theme,
        );
        await page.waitForFunction(
          (theme) => document.querySelector('.pcb-model-preview').dataset.modelTheme === theme,
          theme,
        );
        await preview.screenshot({ path: `${uiOutput}/model-color-properties-${theme}.png` });
      }
      await page.evaluate((theme) => {
        if (theme === null) document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', theme);
      }, themeBeforeColor);
      await button('Undo').click();
      await page.waitForFunction(
        (id) =>
          window.cad.state().modelCad.objects.find((body) => body.id === id)?.color === undefined,
        first.id,
      );
      await button('Redo').click();
      await page.waitForFunction(
        (id) =>
          window.cad.state().modelCad.objects.find((body) => body.id === id)?.color === '#ed822f',
        first.id,
      );
      await clickSolid(first.id, { x: 5, y: 0, z: null });
      await solidSection('Appearance');
      await trigger.click();
      await resetColor.click();
      assert.equal(await picker.inputValue(), defaultColor);
      await page.waitForFunction(
        (id) =>
          window.cad.state().modelCad.objects.find((body) => body.id === id)?.color === undefined,
        first.id,
      );
      assert.equal(
        (await state()).source,
        beforeColor.source,
        'Reset restores the original native design.',
      );
      await solidSection('General');
      const link = inspector.getByRole('combobox', { name: 'Linked footprint', exact: true });
      for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
        await link.dispatchEvent('keydown', { key: 'Enter', ...flags });
        assert.equal(await link.getAttribute('aria-expanded'), 'false');
      }
      const chooseLink = async (option) => {
        await link.click();
        await page.getByRole('option', { name: option }).click();
      };
      const waitModels = (count) =>
        page.waitForFunction((n) => {
          const host = document.querySelector('.pcb-model-canvas');
          return host?.dataset.modelImport === 'ready' && Number(host.dataset.modelInstances) === n;
        }, count);
      const unlinked = await state();
      await chooseLink(/^J1/);
      await waitModels(0);
      assert.equal(
        (await solids()).find((body) => body.id === first.id).footprintId,
        project.pcb.footprints[0].id,
      );
      assert.equal((await state()).pcb, unlinked.pcb);
      assert.equal((await state()).undoDepth, unlinked.undoDepth + 1);
      await chooseLink(/^None$/);
      await waitModels(1);
      assert.equal((await state()).source, unlinked.source);
      console.log(
        'PASS: editable per-solid color, live preview, retained drafts/IME guards, inline commits/undo/redo, material-color reset and unchanged PCB (isolated browser).',
      );
    }
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: grouped 3D primitives/2D drawing/conversion/modifications, conversion availability and keyboard activation, live workplanes, distant-plane alignment/clipping, draft/IME guards, grid isolation and retained camera/native state (isolated browser).',
    );
    throw sketchPlaneComplete;
  }
  const profileCamera = await sketchCameraState();
  await canvas.hover();
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(
    (previous) =>
      Math.abs(window.camera.zoom - previous.zoom) > 1e-6 ||
      window.camera.position
        .toArray()
        .some((value, index) => Math.abs(value - previous.position[index]) > 1e-6),
    profileCamera,
  );
  await settleSketchCamera();
  assert.deepEqual(
    await contourGeometry(),
    finishedContour,
    '3D profile navigation does not edit the contour.',
  );
  await button('Extrude sketch').click();
  await waitSketchPhase('extrude');
  await waitSketchGrid(false);
  await extrude.waitFor();
  const depthArrow = page.getByRole('slider', { name: 'Extrusion depth', exact: true });
  if (sketchInputOnly) {
    const field = extrude.getByLabel('Extrusion distance (mm)', { exact: true });
    const depth = async () => Number(await field.inputValue());
    await settleSketchCamera();
    assert.equal(await depthArrow.count(), 0, 'An end-on view has no misleading drag direction.');
    await button('Isometric preview').click();
    await depthArrow.waitFor({ timeout: 5000 });
    const isoCamera = await sketchCameraState();
    await button('Fit extrusion').click();
    await settleSketchCamera();
    const focused = await sketchCameraState();
    assert.ok(focused.zoom > isoCamera.zoom, 'Fit the small draft independently of the board.');
    await canvas.press('Space');
    await assertSketchCameraRestored(focused, 'Space uses the same feature framing as Fit');
    const delta = focused.position.map((x, i) => Math.abs(x - focused.target[i]));
    assert.ok(Math.max(...delta) - Math.min(...delta) < 1e-5);
    const initialDepth = await depth();
    for (const composition of [{ isComposing: true }, { keyCode: 229 }])
      await depthArrow.dispatchEvent('keydown', { key: 'ArrowUp', ...composition });
    assert.equal(await depth(), initialDepth);
    await depthArrow.press('Alt+ArrowUp');
    assert.equal(await depth(), initialDepth + 0.1);
    await depthArrow.press('Alt+ArrowDown');
    assert.equal(await depth(), initialDepth);
    const beforeDrag = await cameraState();
    for (const cancel of [true, false]) {
      const { x, y, dx, dy } = await depthArrow.evaluate((node) => {
        const { left, top, width, height } = node.getBoundingClientRect();
        const { a, b } = new DOMMatrix(getComputedStyle(node).transform);
        return { x: left + width / 2, y: top + height / 2, dx: 21 * a, dy: 21 * b };
      });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 4 });
      const dragged = await depth();
      assert.ok(dragged > initialDepth && Number.isInteger(dragged * 2));
      assert.ok(await button('Create solid').isDisabled());
      assert.equal(await previewMeshCount(), 0);
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal(await depth(), cancel ? initialDepth : dragged);
      assert.deepEqual(await cameraState(), beforeDrag);
      assert.deepEqual(await state(), beforeSketch);
      if (!cancel) {
        await depthArrow.press('Control+z');
        assert.equal(await depth(), initialDepth);
        await depthArrow.press('Control+Shift+z');
        assert.equal(await depth(), dragged);
        const direction = extrude.getByRole('combobox', { name: 'Extrusion direction' });
        await direction.click();
        await page.getByRole('option', { name: 'Negative', exact: true }).click();
        await page.waitForFunction(() => window.modelCadGui.sketch?.extrusion?.factor === -1);
        await button('Undo extrusion edit').click();
        await page.waitForFunction(() => window.modelCadGui.sketch?.extrusion?.factor === 1);
        assert.equal(await depth(), dragged);
        await field.focus();
        await field.fill('1');
        await field.fill('11');
        await button('Undo extrusion edit').click();
        assert.equal(await depth(), dragged);
        assert.deepEqual(await state(), beforeSketch);
      }
    }
  }
  await extrude.getByLabel('Extrusion distance (mm)', { exact: true }).fill('-');
  await depthArrow.waitFor({ state: 'hidden' });
  assert.equal(await button('Fit extrusion').count(), 0);
  assert.equal(
    await extrude.getByRole('button', { name: 'Create solid', exact: true }).isDisabled(),
    true,
  );
  const beforeEditSketchCamera = await sketchCameraState();
  await button('Edit sketch').click();
  await waitSketchPhase('sketch');
  assert.equal(await button('Select sketch contour').getAttribute('aria-pressed'), 'true');
  assert.equal(
    await button('Finish sketch').isEnabled(),
    true,
    'An invalid extrusion distance cannot prevent finishing an otherwise valid sketch.',
  );
  await button('Finish sketch').click();
  await waitSketchPhase('profile');
  await assertSketchCameraRestored(
    beforeEditSketchCamera,
    'Finishing an edited profile restores its current 3D camera',
  );
  assert.deepEqual(await contourGeometry(), finishedContour);
  assert.equal(await extrude.count(), 0);
  await button('Extrude sketch').click();
  await waitSketchPhase('extrude');
  await extrude.getByLabel('Extrusion distance (mm)', { exact: true }).fill('6');
  await extrude.getByRole('button', { name: 'Cancel', exact: true }).click();
  await waitSketchPhase('profile');
  await profilePanel.waitFor();
  assert.deepEqual(
    await contourGeometry(),
    finishedContour,
    'Cancelling extrusion preserves the completed sketch.',
  );
  await page.waitForFunction(() => {
    let previews = 0;
    window.scene.traverse((node) => {
      if (node.userData.modelCadPreview && node.isMesh) previews++;
    });
    return previews === 0;
  });
  assert.equal(await previewMeshCount(), 0);
  assert.deepEqual(await state(), beforeSketch, 'Extrusion cancellation creates no design edit.');
  await button('Edit sketch').click();
  await waitSketchPhase('sketch');
  assert.deepEqual(await contourGeometry(), finishedContour);
  await button('Finish sketch').click();
  await waitSketchPhase('profile');
  await button('Extrude sketch').click();
  await waitSketchPhase('extrude');
  await extrude.getByLabel('Extrusion distance (mm)', { exact: true }).fill('6');
  await page.waitForFunction(() => window.modelCadGui.sketch?.extrusion?.depth === 6);
  const guideGeometry = await contourGeometry();
  assert.ok(guideGeometry[0].length > finishedContour[0].length);
  const extrusionCamera = await sketchCameraState();
  // The fitted extrusion's depth handle can occupy the center of the canvas.
  const view = await canvas.boundingBox();
  await canvas.hover({ position: { x: view.width * 0.75, y: view.height * 0.6 } });
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(
    (previous) =>
      Math.abs(window.camera.zoom - previous.zoom) > 1e-6 ||
      window.camera.position
        .toArray()
        .some((value, index) => Math.abs(value - previous.position[index]) > 1e-6),
    extrusionCamera,
  );
  await settleSketchCamera();
  assert.deepEqual(
    await contourGeometry(),
    guideGeometry,
    '3D extrusion navigation preserves both end sections.',
  );
  for (const composition of [{ isComposing: true }, { keyCode: 229 }])
    await extrude
      .getByLabel('Extrusion distance (mm)', { exact: true })
      .dispatchEvent('keydown', { key: 'Enter', ...composition });
  assert.deepEqual(await state(), beforeSketch, 'IME Enter cannot commit an extrusion.');
  await page.waitForFunction(() => {
    let ready = false;
    window.scene.traverse((node) => {
      if (node.userData.modelCadPreview && node.isMesh) ready = true;
    });
    return ready;
  });
  await preview.screenshot({ path: `${uiOutput}/model-sketch-flow-extrude.png` });
  if (sketchInputOnly) await captureSketchThemes('depth');
  await extrude.getByRole('button', { name: 'Create solid', exact: true }).click();
  await waitObjects(beforeSketchCount + 1);
  const extrusion = (await solids()).find((body) => body.kind === 'extrusion');
  assert.deepEqual(extrusion.profile, { kind: 'rectangle' });
  assert.deepEqual(extrusion.size, { x: 16, y: 16, z: 6 });
  assert.deepEqual(extrusion.position, { x: 50, y: 38, z: sketchPlaneOffset + 3 });
  assert.equal((await state()).undoDepth, beforeSketch.undoDepth + 1);
  assert.equal((await state()).revision, beforeSketch.revision + 1);
  assert.equal((await state()).pcb, beforeSketch.pcb);
  if (sketchInputOnly) {
    await button('Undo').click();
    await waitObjects(beforeSketchCount);
    assert.equal((await state()).source, beforeSketch.source);
    assert.deepEqual(
      await page.evaluate(() => window.cad.core.getNativeFiles()),
      beforeSketchNative,
      'Undo restores exact native files.',
    );
    assert.equal((await state()).pcb, beforeSketch.pcb);
    await checkViewport();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: click and drag sketching, live anchors, incomplete profiles, constrained depth drags, Escape/IME guards, extrusion Apply and exact native undo (isolated browser).',
    );
    throw sketchPlaneComplete;
  }
  await inspector.waitFor();
  await selectModelView(page, 'Top view');
  const beforeTopologyFilters = await state();
  const topologyNames = ['Solids', 'Faces', 'Edges'];
  await openDisplayDrawer(page, 'Selection');
  const topologyFilters = page.getByRole('group', { name: 'Selection', exact: true });
  assert.deepEqual(
    await topologyFilters
      .getByRole('checkbox')
      .evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label'))),
    ['All items', ...topologyNames],
  );
  for (const name of ['All items', ...topologyNames])
    assert.equal(
      await topologyFilters.getByRole('checkbox', { name, exact: true }).isChecked(),
      true,
    );
  await topologyFilters.screenshot({ path: `${uiOutput}/model-selection-cad-filters.png` });
  await page.keyboard.press('Escape');
  const onlyTopology = async (name) => {
    await setModelSelectionCategories(page, [name]);
    await openDisplayDrawer(page, 'Selection');
    assert.equal(
      await topologyFilters
        .getByRole('checkbox', { name: 'All items', exact: true })
        .evaluate((input) => input.indeterminate),
      true,
      'The master checkbox is mixed across the three topology categories.',
    );
    await page.keyboard.press('Escape');
  };
  assert.deepEqual(await state(), beforeTopologyFilters);
  for (const [name, kind, label, local] of [
    ['Faces', 'Face', 'Top face', { x: 0, y: 0, z: extrusion.size.z / 2 }],
    ['Solids', null, null, { x: 0, y: 0, z: extrusion.size.z / 2 }],
    ['Edges', 'Edge', 'Top edge 1', { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 }],
  ]) {
    await button('Interaction mode').click();
    await onlyTopology(name);
    await clickSolid(extrusion.id, local);
    if (kind)
      await page
        .getByRole('region', { name: `${kind} properties`, exact: true })
        .getByText(label, { exact: true })
        .waitFor();
    else await inspector.waitFor();
    assert.equal(
      await canvas.getAttribute('data-cad-selection-count'),
      '1',
      `${name}-only filters select that topology through automatic interaction.`,
    );
    await setModelFilter(name, false);
    await page.waitForFunction(
      () => document.querySelector('.pcb-model-canvas').dataset.cadSelectionCount === '0',
    );
    await canvas.focus();
    for (const key of ['Delete', 'r', 'm']) await page.keyboard.press(key);
    assert.deepEqual(
      await state(),
      beforeTopologyFilters,
      'Filtering out selected topology clears it without native edits, undo or solid shortcuts.',
    );
  }
  await onlyTopology('Faces');
  await clickSolid(extrusion.id, { x: 0, y: 0, z: extrusion.size.z / 2 });
  await setModelFilter('Faces', false);
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.cadSelectionCount === '0',
  );
  assert.equal(
    await canvas.getAttribute('data-cad-selection-count'),
    '0',
    'Disabling Faces clears the selected face without retaining a separate picking mode.',
  );
  await onlyTopology('Solids');
  await clickSolid(extrusion.id, { x: 0, y: 0, z: extrusion.size.z / 2 });
  await chooseModelTool(page, 'Move solid');
  await page.getByRole('complementary', { name: 'Move solid settings', exact: true }).waitFor();
  await setModelFilter('Solids', false);
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.cadTool === 'select',
  );
  assert.deepEqual(
    await state(),
    beforeTopologyFilters,
    'Filter changes cancel an ineligible move without committing its preview.',
  );
  await setModelFilter('All items', true);
  await button('Interaction mode').click();
  const beforeTypedSelection = await state();
  for (const [category, kind, label, local] of [
    ['Faces', 'Face', 'Top face', { x: 0, y: 0, z: extrusion.size.z / 2 }],
    ['Edges', 'Edge', 'Top edge 1', { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 }],
  ]) {
    await setModelSelectionCategories(page, [category]);
    await clickSolid(extrusion.id, local);
    const properties = page.getByRole('region', { name: `${kind} properties`, exact: true });
    await properties.getByText(label, { exact: true }).waitFor();
    const entity = properties.getByRole('combobox', { name: kind, exact: true });
    assert.equal(await entity.count(), 0, 'Picked geometry is displayed as a read-only value.');
    assert.equal(await inspector.isVisible(), false, `${kind} has its own Properties.`);
    for (const action of ['Move solid', 'Rotate solid 90°', 'Duplicate solid', 'Delete solid'])
      assert.equal(
        !(await modelToolAvailable(page, action)),
        true,
        `${kind} selection does not select its owning solid implicitly.`,
      );
    await setModelSelectionCategories(page, ['Solids', category]);
    await chooseSolidOperation(page, 'Union');
    const blockedBoolean = page.getByRole('complementary', {
      name: 'Boolean settings',
      exact: true,
    });
    await page
      .locator('.pcb-object-stage .workbench-operation-notice')
      .getByText('Choose two solids or use the selected geometry’s owners.', { exact: true })
      .waitFor();
    assert.equal(await blockedBoolean.getByRole('alert').count(), 0);
    assert.equal(
      await blockedBoolean
        .getByRole('button', { name: 'Combine solids', exact: true })
        .isDisabled(),
      true,
    );
    assert.equal(
      await blockedBoolean
        .getByRole('button', { name: 'Remove Boolean target', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await blockedBoolean
        .getByRole('button', { name: 'Remove Boolean tool', exact: true })
        .count(),
      0,
    );
    if (kind === 'Face') {
      await blockedBoolean.getByRole('button', { name: 'Use owning solids', exact: true }).click();
      await blockedBoolean
        .getByRole('button', { name: 'Remove Boolean target', exact: true })
        .waitFor();
      assert.equal(
        await blockedBoolean
          .getByRole('button', { name: 'Remove Boolean tool', exact: true })
          .count(),
        0,
      );
      assert.equal(
        await blockedBoolean
          .getByRole('button', { name: 'Combine solids', exact: true })
          .isDisabled(),
        true,
        'Explicitly using one face owner still requires a second solid.',
      );
    }
    assert.deepEqual(
      await state(),
      beforeTypedSelection,
      'Typed selection and owner conversion are presentation only.',
    );
    await blockedBoolean.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  await setModelSelectionCategories(page, ['Edges']);
  await clickSolid(cylinder.id, { x: cylinder.size.x / 2, y: 0, z: cylinder.size.z / 2 });
  await page
    .getByRole('region', { name: 'Edge properties', exact: true })
    .getByText('Radius', { exact: true })
    .waitFor();
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  await page
    .getByRole('region', { name: 'Edge properties', exact: true })
    .getByText('Top edge 1', { exact: true })
    .waitFor();
  assert.deepEqual(await state(), beforeTypedSelection);
  const beforeEdgeSelection = await state();
  await setModelSelectionCategories(page, topologyNames);
  await button('Interaction mode').click();
  await inspector.waitFor({ state: 'hidden' });
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  const edgeProperties = page.getByRole('region', { name: 'Edge properties', exact: true });
  await edgeProperties.getByText('Top edge 1', { exact: true }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.cadSelectedEdges === '1',
  );
  assert.equal(await inspector.isVisible(), false, 'Edge inspection replaces solid Properties.');
  for (const label of ['Move solid', 'Rotate solid 90°', 'Duplicate solid', 'Delete solid'])
    assert.equal(
      !(await modelToolAvailable(page, label)),
      true,
      'Edge selection cannot edit the parent solid implicitly.',
    );
  await page.keyboard.press('Delete');
  await page.keyboard.press('r');
  await page.keyboard.press('m');
  assert.deepEqual(
    await state(),
    beforeEdgeSelection,
    'Solid shortcuts do not act on selected edges.',
  );
  await page.keyboard.down('Shift');
  try {
    await clickSolid(extrusion.id, { x: extrusion.size.x / 2, y: 0, z: extrusion.size.z / 2 });
  } finally {
    await page.keyboard.up('Shift');
  }
  await edgeProperties.getByText('Top edge 2', { exact: true }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.cadSelectedEdges === '2',
  );
  await page.keyboard.down('Shift');
  try {
    await clickSolid(extrusion.id, { x: extrusion.size.x / 2, y: 0, z: extrusion.size.z / 2 });
  } finally {
    await page.keyboard.up('Shift');
  }
  await edgeProperties.getByText('Top edge 2', { exact: true }).waitFor({ state: 'hidden' });
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.cadSelectedEdges === '1',
  );
  assert.deepEqual(
    await state(),
    beforeEdgeSelection,
    'Normal edge preselection changes no document or undo state.',
  );
  await page.keyboard.down('Shift');
  try {
    await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  } finally {
    await page.keyboard.up('Shift');
  }
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
  assert.equal(
    await inspector.isVisible(),
    false,
    'Deselecting the last edge does not promote its solid.',
  );
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  await edgeProperties.getByText('Top edge 1', { exact: true }).waitFor();
  await edgesMenu.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await edgesMenu.getAttribute('aria-expanded'), 'false');
  await edgesMenu.press('ArrowDown');
  await edgesMenu.press('Escape');
  assert.equal(await edgesMenu.getAttribute('aria-expanded'), 'false');
  await edgesMenu.click();
  const edgeOptions = page.getByRole('listbox', { name: 'Treat edges', exact: true });
  assert.deepEqual(await edgeOptions.getByRole('option').allTextContents(), ['Fillet', 'Chamfer']);
  await page.screenshot({ path: `${uiOutput}/model-edge-menu.png`, animations: 'disabled' });
  await edgeOptions.getByRole('option', { name: 'Fillet' }).click();
  const preselectedFillet = page.getByRole('complementary', {
    name: 'Edge treatment settings',
    exact: true,
  });
  assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
  assert.equal(
    await preselectedFillet.getByRole('button', { name: 'Apply fillet', exact: true }).isDisabled(),
    false,
    'Fillet carries the edge selected before starting the command.',
  );
  await preselectedFillet.getByRole('button', { name: 'Cancel', exact: true }).click();
  await edgeProperties.waitFor();
  assert.deepEqual(
    await state(),
    beforeEdgeSelection,
    'Cancelling a preselected fillet retains the exact committed solid.',
  );
  await clickSolid(cylinder.id);
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    cylinder.name,
    'Cancelling an edge treatment restores picking of enabled solids.',
  );
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  await edgeProperties.getByText('Top edge 1', { exact: true }).waitFor();
  await clickSolid(extrusion.id, { x: -6, y: -5, z: extrusion.size.z / 2 });
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    extrusion.name,
    'Chamfer starts from the exposed extrusion body, not an overlapping solid.',
  );
  assert.deepEqual(
    await state(),
    beforeEdgeSelection,
    'Enabled edges and solids remain selectable together after cancelling a treatment.',
  );
  const beforeChamfer = await state();
  await edgesMenu.click();
  await edgeOptions.getByRole('option', { name: 'Chamfer' }).click();
  const chamfer = page.getByRole('complementary', { name: 'Edge treatment settings', exact: true });
  const treatment = chamfer.getByRole('combobox', { name: 'Edge treatment', exact: true });
  assert.deepEqual(
    await chamfer
      .getByRole('combobox')
      .evaluateAll((controls) => controls.map((control) => control.getAttribute('aria-label'))),
    ['Edge treatment', 'Chamfer distance (mm) unit'],
    'Only the tool and dimension are shown. Pick edges in the canvas.',
  );
  assert.equal(
    await chamfer.getByRole('button', { name: 'Apply chamfer', exact: true }).isDisabled(),
    true,
  );
  assert.equal(await chamfer.getByRole('list').count(), 0);
  await chamfer.getByLabel('Chamfer distance (mm)', { exact: true }).fill('0.75');
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
  await activate(false);
  await activate(true);
  assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
  assert.equal(
    await chamfer.getByLabel('Chamfer distance (mm)', { exact: true }).inputValue(),
    '0.75',
  );
  assert.equal(await sidebar.locator('.model-tool-popup').count(), 0);
  await inspector.waitFor();
  await solidSection('Geometry');
  await solidSection('General');
  assert.deepEqual(await state(), beforeChamfer);
  await chamfer.getByRole('button', { name: 'Apply chamfer', exact: true }).click();
  await page.waitForFunction(
    (id) =>
      window.cad.state().modelCad.objects.find((body) => body.id === id)?.edgeTreatment?.kind ===
      'chamfer',
    extrusion.id,
  );
  assert.deepEqual((await solids()).find((body) => body.id === extrusion.id).edgeTreatment, {
    kind: 'chamfer',
    distanceMm: 0.75,
    edges: ['profile:top:0'],
  });
  assert.equal((await state()).undoDepth, beforeChamfer.undoDepth + 1);
  const afterChamfer = await state();
  await clickSolid(cylinder.id, { x: cylinder.size.x / 2, y: 0, z: cylinder.size.z / 2 });
  await edgeProperties.waitFor();
  await clickSolid(extrusion.id, { x: -6, y: -5, z: extrusion.size.z / 2 });
  await inspector.waitFor();
  assert.equal(
    await inspector.getByLabel('Solid name', { exact: true }).inputValue(),
    extrusion.name,
    'Completing an edge treatment restores picking of enabled solids.',
  );
  assert.deepEqual(
    await state(),
    afterChamfer,
    'Enabled edges and solids remain selectable together after applying a treatment.',
  );
  await edgesMenu.click();
  await edgeOptions.getByRole('option', { name: 'Chamfer', selected: true }).click();
  const fillet = page.getByRole('complementary', { name: 'Edge treatment settings', exact: true });
  assert.equal(
    await fillet.getByLabel('Chamfer distance (mm)', { exact: true }).inputValue(),
    '0.75',
  );
  await treatment.click();
  await page.getByRole('option', { name: 'Fillet', exact: true }).click();
  assert.equal(await fillet.getByLabel('Fillet radius (mm)', { exact: true }).inputValue(), '0.75');
  assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
  assert.equal(
    await fillet.getByRole('button', { name: 'Clear selection', exact: true }).count(),
    0,
  );
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  assert.equal(
    await fillet.getByRole('button', { name: 'Apply fillet', exact: true }).isDisabled(),
    true,
  );
  await clickSolid(extrusion.id, { x: 0, y: -extrusion.size.y / 2, z: extrusion.size.z / 2 });
  assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
  await fillet.getByLabel('Fillet radius (mm)', { exact: true }).fill('0.5');
  await fillet.getByRole('button', { name: 'Apply fillet', exact: true }).click();
  await page.waitForFunction(
    (id) =>
      window.cad.state().modelCad.objects.find((body) => body.id === id)?.edgeTreatment?.kind ===
      'fillet',
    extrusion.id,
  );
  await chooseModelTool(page, 'Duplicate solid');
  await waitObjects(beforeSketchCount + 2);
  const tool = (await solids()).find(
    (body) => body.kind === 'extrusion' && body.id !== extrusion.id,
  );
  const beforeBoolean = await state();
  await setModelSelectionCategories(page, ['Solids']);
  await clickSolid(extrusion.id, { x: -6, y: -5, z: extrusion.size.z / 2 });
  await page.keyboard.down('Shift');
  try {
    await clickSolid(tool.id, { x: 6, y: 5, z: tool.size.z / 2 });
  } finally {
    await page.keyboard.up('Shift');
  }
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '2');
  assert.equal(
    await inspector.isVisible(),
    false,
    'Two solids do not expose one-solid Properties.',
  );
  await chooseSolidOperation(page, 'Union');
  const boolean = page.getByRole('complementary', { name: 'Boolean settings', exact: true });
  assert.equal(
    await boolean.getByRole('combobox').count(),
    3,
    'Operation, Target and Tool selectors stay in the Boolean sheet.',
  );
  await boolean.getByRole('button', { name: 'Remove Boolean target', exact: true }).waitFor();
  await boolean.getByRole('button', { name: 'Remove Boolean tool', exact: true }).waitFor();
  await activate(false);
  await activate(true);
  await boolean.getByRole('button', { name: 'Clear selection', exact: true }).waitFor();
  await boolean.getByRole('button', { name: 'Remove Boolean tool', exact: true }).click();
  assert.equal(
    await boolean.getByRole('button', { name: 'Clear selection', exact: true }).count(),
    0,
  );
  await boolean.getByRole('button', { name: 'Remove Boolean target', exact: true }).click();
  assert.equal(
    await boolean.getByRole('button', { name: 'Combine solids', exact: true }).isDisabled(),
    true,
  );
  await clickSolid(extrusion.id, { x: -6, y: -5, z: extrusion.size.z / 2 });
  await boolean.getByRole('button', { name: 'Remove Boolean target', exact: true }).waitFor();
  assert.equal(
    await boolean.getByRole('button', { name: 'Remove Boolean tool', exact: true }).count(),
    0,
  );
  assert.equal(
    await boolean.getByRole('button', { name: 'Combine solids', exact: true }).isDisabled(),
    true,
  );
  await clickSolid(tool.id, { x: 6, y: 5, z: tool.size.z / 2 });
  await boolean.getByRole('button', { name: 'Remove Boolean tool', exact: true }).waitFor();
  const waitOperandGhost = async (id) =>
    page.waitForFunction((id) => {
      let visible = false;
      window.scene.traverse((node) => {
        if (!node.isMesh || !node.userData.modelCadOperandGhost || node.userData.modelCadId !== id)
          return;
        let shown = true;
        for (let ancestor = node; ancestor; ancestor = ancestor.parent) shown &&= ancestor.visible;
        visible ||= shown;
      });
      return visible;
    }, id);
  await waitOperandGhost(tool.id);
  await checkViewport();
  await clickSolid(tool.id, { x: 6, y: 5, z: tool.size.z / 2 });
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '1');
  assert.equal(
    await boolean.getByRole('button', { name: 'Combine solids', exact: true }).isDisabled(),
    true,
    'Clicking an operand ghost deselects its actual source solid.',
  );
  await clickSolid(tool.id, { x: 6, y: 5, z: tool.size.z / 2 });
  await waitOperandGhost(tool.id);
  await clickSolid(cylinder.id, { x: 0, y: 0, z: cylinder.size.z / 2 });
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '2');
  assert.deepEqual(
    await boolean
      .getByRole('region', { name: 'Boolean operands', exact: true })
      .locator('.select-value')
      .allTextContents(),
    [extrusion.name, cylinder.name],
    'A third canvas solid replaces Tool while retaining the first Target.',
  );
  await waitOperandGhost(cylinder.id);
  await clickSolid(cylinder.id, { x: 0, y: 0, z: cylinder.size.z / 2 });
  assert.equal(await canvas.getAttribute('data-cad-selection-count'), '1');
  await clickSolid(tool.id, { x: 6, y: 5, z: tool.size.z / 2 });
  await boolean.getByRole('button', { name: 'Remove Boolean tool', exact: true }).waitFor();
  await boolean.getByRole('button', { name: 'Swap operands', exact: true }).click();
  await boolean.getByRole('button', { name: 'Swap operands', exact: true }).click();
  assert.deepEqual(
    await state(),
    beforeBoolean,
    'Canvas operand selection and swapping do not mutate the design.',
  );
  await boolean.getByRole('button', { name: 'Combine solids', exact: true }).click();
  await waitObjects(beforeSketchCount + 1);
  const result = (await solids()).find((body) => body.kind === 'boolean');
  assert.equal(result.boolean.operation, 'union');
  assert.ok(!(await solids()).some((body) => body.id === extrusion.id || body.id === tool.id));
  assert.equal(
    (await state()).undoDepth,
    beforeBoolean.undoDepth + 1,
    'Boolean replaces both operands in one undo edit.',
  );
  await inspector.waitFor();
  await solidSection('Geometry');
  assert.equal(
    await inspector.getByLabel('Length (mm)', { exact: true }).count(),
    0,
    'Boolean envelope dimensions are read-only.',
  );
  await button('Undo').click();
  await waitObjects(beforeSketchCount + 2);
  await button('Redo').click();
  await waitObjects(beforeSketchCount + 1);
  assert.equal((await state()).pcb, initial.pcb);
  await preview.screenshot({ path: `${uiOutput}/model-cad-shared-sketch-ui.png` });
  await checkViewport();
  assert.deepEqual(errors, []);
  console.log(
    `PASS: shared Assembly sketch, extrusion, fillet, chamfer, Boolean, primitive edits, undo, Source, IME, Fit, STEP and retained viewport (${cadKernel ? 'bundled CAD kernel' : 'mock geometry'}).`,
  );
} catch (cause) {
  if (cause !== sketchPlaneComplete) throw cause;
} finally {
  cadKernel?.close();
  await browser.close();
}
