import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Browser-only presentation check; model responses are fixtures, with no native services.
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { emptyCircuit } = await tsImport('../../../lib/circuit.ts', import.meta.url);
const { newModelCadObject } = await tsImport(
  '../../../lib/assembly/cad/geometry.ts',
  import.meta.url,
);
const { waitForAsync } = await import('../../async-browser-test-helpers.mjs');
const board = createEmptyPCB();
board.graphics = [
  {
    id: 'outline',
    kind: 'polygon',
    layer: 'Edge.Cuts',
    width: 0.05,
    start: { x: 0, y: 0 },
    points: [
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ],
    end: { x: 0, y: 80 },
  },
];
board.footprints = [
  {
    id: 'hole',
    symbolId: null,
    libraryId: 'Fixture:MountingHole',
    reference: 'MH1',
    value: 'Mounting hole',
    x: 12,
    y: 15,
    rotation: 0,
    side: 'front',
    pads: [
      {
        id: 'hole-pad',
        number: '1',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        size: { x: 3.2, y: 3.2 },
        rotation: 0,
        layers: ['*.Cu', '*.Mask'],
        drill: 3.2,
        netId: null,
      },
    ],
    graphics: [],
    models: [],
  },
  {
    id: 'component',
    symbolId: null,
    libraryId: 'Fixture:Unavailable',
    reference: 'J1',
    value: 'Connector',
    x: 82,
    y: 65,
    rotation: 0,
    side: 'back',
    pads: [
      {
        id: 'component-pad',
        number: '1',
        type: 'smd',
        shape: 'rect',
        x: 0,
        y: 0,
        size: { x: 4, y: 3 },
        rotation: 0,
        layers: ['B.Cu'],
        netId: null,
      },
    ],
    graphics: [],
    models: [
      {
        path: 'missing.step',
        offset: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        rotation: { x: 0, y: 0, z: 0 },
      },
    ],
  },
];
board.footprints.push({
  ...structuredClone(board.footprints[1]),
  id: 'broken',
  libraryId: 'Fixture:Broken',
  reference: 'U1',
  x: 50,
  y: 40,
  pads: [],
  models: [
    {
      path: 'broken.step',
      offset: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      rotation: { x: 0, y: 0, z: 0 },
    },
  ],
});
const solid = { ...newModelCadObject(board, 'box'), name: 'Heat spreader' };
const modelCad = { version: 1, objects: [solid] };
const bundle = await build({
  stdin: {
    contents: `import React,{useState,useRef,useCallback}from'react';import{createRoot}from'react-dom/client';
import Preview from'./components/assembly/PCBModelPreview';import RulePanel from'./components/rules/RuleCheckPanel';import RuleStatus from'./components/rules/RuleStatus';
import Find from'./components/PanelFindController';
function Harness(){const[active,setActive]=useState(true),[readOnly,setReadOnly]=useState(false);
const workspace=useRef(null),find=useRef(null);const[modelCad,setModelCad]=useState(window.cadFixture);
const[sidebarVisible,setSidebarVisible]=useState(false),view=useRef(null),sequence=useRef(0);
const[report,setReport]=useState(null),[open,setOpen]=useState(false);
const[focus,setFocus]=useState(null),[sourcePending,setSourcePending]=useState(false);
const recheck=useRef(null);
const updateReport=useCallback(next=>{(window.modelCheckStates??=[]).push(next.state);setReport(next)},[]);
window.modelCheckHarness={setActive,setReadOnly,view,setSourcePending,setModelCad};window.modelCheckReport=report;
return <div ref={workspace}><div className="editor" style={{height:'100vh'}}><div style={{position:'absolute',zIndex:20,right:12,top:12}}><RuleStatus kind="model"
report={report}
state={!report?'unchecked':report.state==='loading'?'checking':report.state==='error'?'failed':'ready'}
expanded={open} disabled={false} onToggle={()=>setOpen(value=>!value)}/></div>
<div className="file-editor-surface"><Preview board={window.fixture} schematic={window.schematicFixture} active={active} readOnly={readOnly} sourcePending={sourcePending} modelCad={modelCad}
onModelChecksChange={updateReport} modelCheckFocus={focus} modelCheckRecheck={recheck}
viewState={view} sidebarVisible={sidebarVisible} onShowSidebar={()=>setSidebarVisible(true)}
rulePanel={open&&<RulePanel kind="model" report={null} sourcePending={sourcePending}
modelReport={report?{...report,canLocate:report.canLocate&&active}:null} onSelectModelCheckIssue={issue=>{setFocus({request:++sequence.current,board:window.fixture,footprintId:issue.footprintId});setOpen(false)}}
onRun={()=>recheck.current?.()} onSelectIssue={()=>{}} onClose={()=>setOpen(false)}/>}/>
</div></div><Find workspace={workspace} control={find} active={active&&!readOnly} scopeKey="model"/></div>}
createRoot(document.getElementById('root')).render(<Harness/>);`,
    loader: 'tsx',
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  outdir: 'test-results/model-checks-ui',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'inspect-model-check-navigation',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async ({ path: filename }) => {
          const source = await readFile(filename, 'utf8');
          const marker = '      redraw.current = render;';
          assert.ok(source.includes(marker));
          return {
            loader: 'tsx',
            resolveDir: path.dirname(filename),
            contents: source.replace(
              marker,
              marker +
                '\n      window.inspectModelChecks=()=>({camera,orbit,board,selection:selectionRef.current.ids,components,cad:cadRef.current,cadSelection:cadState.current.selectedBodyIds});',
            ),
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
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ board, schematic, modelCad }) => {
      window.fixture = board;
      window.schematicFixture = schematic;
      window.cadFixture = modelCad;
      window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) };
    },
    { board, schematic: emptyCircuit(), modelCad },
  );
  await page.route('http://localhost/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/libraries/footprints')
      return route.fulfill({
        json: {
          footprint: ['footprint', '"Fixture"'],
          models: url.searchParams.get('id') === 'Fixture:Broken' ? [{ path: 'broken.step' }] : [],
        },
      });
    if (url.pathname === '/api/library-model')
      return route.fulfill({ status: 500, json: { error: 'Model parse failed.' } });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const filename of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(filename, 'utf8') });
  await page.addStyleTag({ content: 'html,body,#root{height:100%;margin:0}' });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  await page
    .waitForFunction(
      () => window.inspectModelChecks && !document.querySelector('.pcb-model-status'),
    )
    .catch(async (error) => {
      console.error(await page.locator('body').innerText(), errors);
      throw error;
    });
  await page.waitForFunction(() => window.modelCheckReport?.state === 'ready');
  const ruleStatus = page.getByRole('button', { name: 'Rule', exact: true });
  assert.equal(await ruleStatus.locator('.rule-status-count').count(), 2);
  assert.equal(await ruleStatus.locator('[data-rule-errors]').textContent(), '1');
  assert.equal(await ruleStatus.locator('[data-rule-warnings]').textContent(), '2');
  assert.equal(await ruleStatus.getAttribute('aria-description'), 'ARC. 1 errors, 2 warnings');
  // Model CAD can change without replacing the PCB or linked schematic.
  const hasEstimate = () =>
    page.evaluate(() =>
      window
        .inspectModelChecks()
        .components.children.some(
          (mesh) =>
            mesh.userData.footprintId === 'component' && mesh.userData.estimated && mesh.visible,
        ),
    );
  assert.equal(await hasEstimate(), true);
  await page.evaluate(() => {
    const body = window.cadFixture.objects[0];
    window.modelCheckHarness.setModelCad({
      version: 1,
      objects: [
        { ...body, footprintId: 'hole' },
        { ...body, id: crypto.randomUUID(), footprintId: 'component' },
      ],
    });
  });
  await page.waitForFunction(
    () => window.modelCheckReport?.state === 'ready' && window.modelCheckReport.issues.length === 1,
  );
  assert.deepEqual(
    await page.evaluate(() => window.modelCheckReport.issues.map((issue) => issue.code)),
    ['model-load'],
  );
  assert.equal(await hasEstimate(), false);
  await page.evaluate(() => window.modelCheckHarness.setModelCad(window.cadFixture));
  await page.waitForFunction(
    () => window.modelCheckReport?.state === 'ready' && window.modelCheckReport.issues.length === 3,
  );
  assert.equal(await hasEstimate(), true);
  assert.equal(await page.locator('.pcb-model-issues').count(), 0);
  const panel = page.getByRole('dialog', { name: 'Rule', exact: true });
  const buttons = panel.getByRole('list', { name: 'ARC issues', exact: true }).getByRole('button');
  const open = async () => {
    await page.getByRole('button', { name: 'Rule', exact: true }).click();
    await panel.waitFor();
    await panel.getByRole('heading', { name: 'ARC', exact: true }).waitFor();
    assert.equal(await panel.getByRole('tab').count(), 0);
  };
  const inspect = () =>
    page.evaluate(() => {
      const { camera, orbit, selection } = window.inspectModelChecks();
      return {
        target: orbit.target.toArray(),
        quaternion: camera.quaternion.toArray(),
        selection,
        zoom: camera.zoom,
      };
    });
  const assertWarningStyle = async () => {
    await page.waitForFunction(() => {
      const element = document.querySelector('dialog[aria-label="Rule"]');
      const probe = document.createElement('span');
      element.append(probe);
      probe.style.color = 'var(--rule-warning-ink)';
      const warningColor = getComputedStyle(probe).color;
      probe.remove();
      const warning = element.querySelector('[data-severity="warning"]');
      const footerWarning = document.querySelector('[data-rule-warnings]');
      return (
        getComputedStyle(warning.querySelector('svg')).color === warningColor &&
        getComputedStyle(warning).borderInlineStartWidth === '0px' &&
        getComputedStyle(footerWarning).color === warningColor
      );
    });
  };
  const modelCanvas = page.locator('.pcb-model-canvas');
  await modelCanvas.hover();
  await page.keyboard.press('Control+f');
  const find = page.getByRole('search', { name: 'Find in Preview', exact: true });
  const query = find.getByRole('searchbox');
  const initialView = await inspect();
  await query.fill('Fixture:');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '1/2',
  );
  assert.deepEqual((await inspect()).selection, ['hole']);
  assert.ok((await inspect()).zoom > initialView.zoom);
  await query.press('Enter');
  await waitForAsync(page, () => window.inspectModelChecks().selection[0] === 'component');
  const foundConnector = await inspect();
  assert.ok(Math.abs(foundConnector.target[0] - 82) < 1e-8);
  initialView.quaternion.forEach((value, index) =>
    assert.ok(Math.abs(value - foundConnector.quaternion[index]) < 1e-8),
  );
  await query.fill('heat spreader');
  await waitForAsync(page, (id) => window.inspectModelChecks().cadSelection.includes(id), solid.id);
  const foundSolid = await inspect();
  assert.ok(Math.abs(foundSolid.target[0] - solid.position.x) < 1e-8);
  assert.ok(Math.abs(foundSolid.target[1] + solid.position.y) < 1e-8);
  assert.equal(await query.evaluate((input) => input === document.activeElement), true);
  const searchBounds = await find.boundingBox(),
    canvasBounds = await modelCanvas.boundingBox();
  assert.ok(
    Math.abs(searchBounds.x + searchBounds.width - canvasBounds.x - canvasBounds.width + 8) <= 1,
  );
  await page.evaluate(() => window.modelCheckHarness.setSourcePending(true));
  await query.fill('MH1');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '1/1',
  );
  assert.deepEqual((await inspect()).target, foundSolid.target);
  await page.evaluate(() => window.modelCheckHarness.setSourcePending(false));
  await query.press('F3');
  await waitForAsync(page, () => window.inspectModelChecks().selection[0] === 'hole');
  await query.fill('Fixture:');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '1/2',
  );
  await query.dispatchEvent('compositionstart');
  await query.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.deepEqual((await inspect()).selection, ['hole']);
  await query.dispatchEvent('compositionend');
  await query.press('Shift+Enter');
  await waitForAsync(page, () => window.inspectModelChecks().selection[0] === 'component');
  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Show components', exact: true }).uncheck();
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '0/0',
  );
  await page.getByRole('checkbox', { name: 'Show components', exact: true }).check();
  await waitForAsync(page, () =>
    document.querySelector('[data-panel-find] [role=status]')?.textContent.endsWith('/2'),
  );
  await page.getByRole('checkbox', { name: 'Solids', exact: true }).uncheck();
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '0/0',
  );
  await page.getByRole('checkbox', { name: 'Solids', exact: true }).check();
  await waitForAsync(page, () =>
    document.querySelector('[data-panel-find] [role=status]')?.textContent.endsWith('/2'),
  );
  await query.fill('heat spreader');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '1/1',
  );
  await page.evaluate(() => window.modelCheckHarness.setModelCad(null));
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '0/0',
  );
  await page.evaluate(() => window.modelCheckHarness.setModelCad(window.cadFixture));
  await query.press('Escape');
  await page.getByRole('tab', { name: 'Views', exact: true }).click();
  await open();
  assert.equal(await panel.getByText(/^(?:\d+|—) (?:errors?|warnings?)$/).count(), 0);
  await assertWarningStyle();
  assert.deepEqual(await buttons.allInnerTexts(), [
    'No model assigned\nMH1',
    '3D model unavailable\nJ1',
    '3D model failed to load\nU1',
  ]);
  assert.equal(await buttons.nth(0).getAttribute('data-severity'), 'warning');
  assert.equal(
    await buttons.nth(0).getAttribute('aria-description'),
    'Warning · No model assigned',
  );
  assert.equal(await buttons.nth(2).getAttribute('data-severity'), 'error');
  const recheck = panel.getByRole('button', { name: 'Recheck ARC', exact: true });
  const { quaternion: rotationBeforeRecheck, ...beforeRecheck } = await inspect();
  const published = await page.evaluate(() => window.modelCheckStates.length);
  await recheck.press('Enter');
  await page.waitForFunction((start) => {
    const states = window.modelCheckStates.slice(start);
    return states.includes('loading') && states.at(-1) === 'ready';
  }, published);
  const { quaternion: rotationAfterRecheck, ...afterRecheck } = await inspect();
  assert.deepEqual(
    afterRecheck,
    beforeRecheck,
    'Recheck retains the camera target, zoom and selection.',
  );
  rotationBeforeRecheck.forEach((value, index) =>
    assert.ok(Math.abs(value - rotationAfterRecheck[index]) < 1e-8),
  );
  await buttons.first().click();
  await panel.waitFor({ state: 'detached' });
  await page.waitForFunction(() => window.inspectModelChecks().selection[0] === 'hole');
  const hole = await inspect();
  assert.deepEqual(hole.target, [12, -15, board.thickness / 2]);
  assert.equal(
    await page.getByRole('textbox', { name: 'Reference', exact: true }).inputValue(),
    'MH1',
  );
  await open();
  await buttons.nth(1).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.inspectModelChecks().selection[0] === 'component');
  const connector = await inspect();
  assert.ok(Math.abs(connector.target[0] - 82) < 1e-8);
  assert.ok(Math.abs(connector.target[1] + 65) < 1e-8);
  hole.quaternion.forEach((value, index) =>
    assert.ok(Math.abs(value - connector.quaternion[index]) < 1e-8),
  );
  await open();
  await buttons.first().focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.inspectModelChecks().selection[0] === 'hole');
  await open();
  for (const key of ['Enter', ' '])
    for (const options of [{ isComposing: true }, { keyCode: 229 }])
      for (const type of ['keydown', 'keyup'])
        assert.equal(
          await buttons.nth(1).evaluate(
            (element, data) => {
              const event = new KeyboardEvent(data.type, {
                key: data.key,
                ...data.options,
                bubbles: true,
                cancelable: true,
              });
              element.dispatchEvent(event);
              return event.defaultPrevented;
            },
            { type, key, options },
          ),
          true,
        );
  await buttons.nth(1).dispatchEvent('compositionstart');
  await buttons.nth(1).click();
  assert.deepEqual((await inspect()).selection, ['hole']);
  await buttons.nth(1).dispatchEvent('compositionend');
  await page.evaluate(() => window.modelCheckHarness.setSourcePending(true));
  await page.waitForFunction(() => document.querySelector('[data-severity="warning"]').disabled);
  await page.evaluate(() => window.modelCheckHarness.setSourcePending(false));
  await page.waitForFunction(() => !document.querySelector('[data-severity="warning"]').disabled);
  await page.evaluate(() => window.modelCheckHarness.setActive(false));
  await page.waitForFunction(() => document.querySelector('[data-severity="warning"]').disabled);
  await page.evaluate(() => window.modelCheckHarness.setActive(true));
  await page.waitForFunction(() => !document.querySelector('[data-severity="warning"]').disabled);
  await page.setViewportSize({ width: 680, height: 600 });
  const layout = await panel.boundingBox();
  const drawing = await page.locator('.model-drawing-region').boundingBox();
  const sidebar = await page.locator('.model-properties-dock').boundingBox();
  const inset = await page
    .locator('.model-drawing-region')
    .evaluate((element) =>
      parseFloat(getComputedStyle(element).getPropertyValue('--status-control-inset')),
    );
  assert.ok(Math.abs(layout.x - drawing.x - inset - 1) <= 1);
  assert.ok(layout.width <= 384 && layout.width <= drawing.width - 2 * inset);
  assert.ok(layout.x + layout.width <= sidebar.x);
  await page.screenshot({ path: `${uiOutput}/checks.png` });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await assertWarningStyle();
  await page.screenshot({ path: `${uiOutput}/checks-dark.png` });
  await panel.getByRole('button', { name: 'Close Rule', exact: true }).click();
  await page.getByRole('button', { name: 'Orthographic projection', exact: true }).click();
  await page.waitForFunction(() => window.inspectModelChecks().camera.isPerspectiveCamera);
  await modelCanvas.hover();
  await page.keyboard.press('Control+f');
  await query.fill('J1');
  await waitForAsync(page, () => window.inspectModelChecks().selection[0] === 'component');
  assert.ok(Math.abs((await inspect()).target[0] - 82) < 1e-8);
  await query.press('Escape');
  await open();
  await buttons.nth(1).click();
  assert.ok(Math.abs((await inspect()).target[0] - 82) < 1e-8);
  await open();
  await buttons.first().click();
  assert.ok(Math.abs((await inspect()).target[0] - 12) < 1e-8);
  // Read-only history previews permit camera navigation without an editable selection.
  await page.evaluate(() => window.modelCheckHarness.setReadOnly(true));
  await page.waitForFunction(() => window.inspectModelChecks().selection.length === 0);
  await page.locator('.pcb-model-issues summary').click();
  await page.locator('.model-issue-locate').nth(1).click();
  assert.ok(Math.abs((await inspect()).target[0] - 82) < 1e-8);
  assert.deepEqual((await inspect()).selection, []);
  assert.deepEqual(await page.evaluate(() => window.inspectModelChecks().board), board);
  assert.deepEqual(errors, []);
  console.log(
    'Assembly search/checks: component metadata and CAD names, selection/zoom, camera orientation, scene/visibility/filter refresh, Source/IME guards, both projections, existing issue locating and unchanged board passed.',
  );
} finally {
  await browser.close();
}
