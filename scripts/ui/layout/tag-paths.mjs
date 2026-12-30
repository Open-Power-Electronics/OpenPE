import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { checkTagPadEdges } from '../support/tag-overlay.mjs';

const { readNativeProject } = createRequire(import.meta.url)(
  '../../../electron/native-project.cjs',
);
const { projectFromNativeFiles } = await tsImport('../../../lib/project/model.ts', import.meta.url);
const { projectComponentTags } = await tsImport('../../../lib/kicad/project.ts', import.meta.url);
const { tagsForDisplay } = await tsImport('../../../components/tags/tag-order.ts', import.meta.url);
const { analyzePCBConnectivity } = await tsImport(
  '../../../lib/pcb/connectivity.ts',
  import.meta.url,
);
const filename = 'examples/emc-flyback/emc-flyback.kicad_pro';
const native = await readNativeProject(filename);
const project = projectFromNativeFiles(native);
const { pcb: board } = project;
const tags = projectComponentTags(native);
const displayedNames = tagsForDisplay(tags).map((tag) => tag.name);
const sw = board.nets.find((n) => n.name === 'SW').id;
const gap = {
  ...board,
  tracks: board.tracks.map((t) =>
    t.netId === sw && t.width === 1.6 ? { ...t, start: { ...t.start, x: 89.2 } } : t,
  ),
};
const bare = { ...board, tracks: [], vias: [], zones: [] };
const variants = [board, gap, bare];
const counts = variants.map((b) => analyzePCBConnectivity(b).edges.length);
assert.deepEqual(counts.slice(0, 2), [0, 1]);
const dir = 'test-results/flyback-tags';
await mkdir(dir, { recursive: true });
const options = {
  bundle: true,
  platform: 'browser',
  write: false,
  outdir: dir,
  define: {
    'import.meta.url': '"http://localhost/bundle.js"',
    'process.env.NODE_ENV': '"production"',
  },
};
const worker = await build({ ...options, entryPoints: ['components/layout/pcb-tag-paths.worker.ts'] });
const bundle = await build({
  ...options,
  stdin: {
    contents: `
import React,{useRef,useState} from 'react';
import {createCapabilityHost} from './api/capabilities';
import {loadWorkbenchPlugins} from './lib/workbench-plugins';
import {LayoutTagAnalysisProvider} from './components/layout/LayoutTagAnalysis';
import {registerLayoutParasiticsCapability} from './plugins/layout-parasitics/renderer/capabilities';
import LayoutParasiticsPanel from './plugins/layout-parasitics/renderer/LayoutParasiticsPanel';
import {createRoot} from 'react-dom/client';
import LayoutEditor from './components/layout/LayoutEditor';
import SchematicDrawing from './components/schematic/SchematicDrawing';
import SchematicVisualization, {useSchematicNetVisibility} from './components/schematic/SchematicVisualization';
import SchematicLayers from './components/schematic/SchematicLayers';
import EditorDisplayDrawer from './components/EditorDisplayDrawer';
import { captureSchematicPNG } from './lib/drawing-export';
import {defaultSchematicLayers} from './lib/schematic/layers';
import {ComponentTagProvider} from './components/tags/TagVisualization';
const {variants,project,tags}=window.fixture;
const {schematic}=project;
const pages=[{circuit:schematic,name:'Root'}];
window.captureSchematic=async()=> (await captureSchematicPNG(document.querySelector('#circuit'))).dataUrl;
// Temporary inspection tags, without changing the saved project.
const clampTags=color=>[...tags,{id:'clamp-check',name:'Clamp pair',color,
  componentIds:schematic.parts.filter(p=>['C15','R9'].includes(p.ref)).map(p=>p.id)},
  {id:'resistor-check',name:'Clamp resistors',color,
  componentIds:schematic.parts.filter(p=>['T1','R9','R10'].includes(p.ref)).map(p=>p.id)}];
const host=createCapabilityHost();
const originalQuery=host.query;
window.measurements=[];
host.query=(id,args,options)=>{
  if(id==='parasitics.measure'){
    window.measurements.push(args);
    if(window.holdNext){
      window.holdNext=false;
      window.heldSignal=options.signal;
      return new Promise(resolve=>{window.release=resolve;});
    }
  }
  return originalQuery(id,args,options);
};
registerLayoutParasiticsCapability(host,()=>({
  project:{...project,pcb:variants[window.variant]},revision:window.variant+1,sourceDraft:null,editingBlocked:null
}),next=>{window.importedProject=next;return true;});
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
function Fixture(){
 const visibility=useSchematicNetVisibility(pages);
 const [index,setIndex]=useState(0);
 window.switchBoard=setIndex;
 window.variant=index;
 const [mode,setMode]=useState(null);
 const composing=useRef(false);
 window.showParasitics=()=>setMode('net');
 const [inspectClamp,setInspectClamp]=useState(false);
 window.inspectClamp=setInspectClamp;
 return <ComponentTagProvider tags={inspectClamp?clampTags(inspectClamp):tags} parts={schematic.parts}>
 <SchematicVisualization pages={pages} boardNets={variants[index].nets} visibility={visibility}>
 <div id="sch">
 <svg id="circuit" viewBox="100 59 158 98">
   <SchematicDrawing drawing={schematic} libraries={schematic.libraries}
     junctions={schematic.junctions} selection={[]} layers={{...defaultSchematicLayers,hiddenConnections:visibility.hiddenConnections}} hitPadding={0.5}
     offset={()=>({x:0,y:0})} onPointerDown={()=>{}} onPinPointerDown={()=>{}}/>
 </svg>
 <div id="schPanel" className="schematic-properties-dock">
   <EditorDisplayDrawer label="Visualization" className="editor-visualization-drawer" defaultOpen>
     <SchematicLayers layers={defaultSchematicLayers} disabled={false} error=""
       onChange={()=>{throw Error('Inspection changed schematic layers.')}}/>
   </EditorDisplayDrawer>
 </div>
 </div>
 </SchematicVisualization>
 <LayoutTagAnalysisProvider board={variants[index]} open={!!mode} enabled={mode==='tags'}>
 <div id="board"><LayoutEditor board={variants[index]} schematic={schematic} grid={false}
 analysisPanelMode={mode?'parasitics':null} analysisComposing={composing}
 analysisPanel={mode && <LayoutParasiticsPanel board={variants[index]} schematic={schematic}
   pages={[{circuit:schematic,name:'Root'}]} parentSchematicId={schematic.id}
   host={host} revision={index+1} mode={mode} onModeChange={setMode} terminalIds={[]}
   composing={composing} onClose={()=>setMode(null)} onImported={result=>{window.imported=result;}}/>}
 annotations={[]} annotationSessionId="tag-test" onAnnotationsChange={()=>{}}
 onCommit={()=>{throw Error('Tag viewing changed the board.')}}/></div>
 </LayoutTagAnalysisProvider>
 </ComponentTagProvider>;
}
loadWorkbenchPlugins().then(()=>createRoot(document.getElementById('root')).render(<Fixture/>));`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 940 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  let workerLoads = 0;
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('http://localhost/**', (route) => {
    if (route.request().url().endsWith('/pcb-tag-paths.worker.ts')) {
      workerLoads++;
      return route.fulfill({ contentType: 'text/javascript', body: worker.outputFiles[0].text });
    }
    if (route.request().url().endsWith('/api/workbench-plugins'))
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (route.request().url().includes('/api/')) return route.fulfill({ json: {} });
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html data-theme="dark"><body><div id="root"></div></body></html>',
    });
  });
  await page.goto('http://localhost');
  await page.evaluate(
    (fixture) => {
      window.fixture = fixture;
      window.before = JSON.stringify(fixture);
      window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
    },
    { variants, project, tags },
  );
  for (const path of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(path, 'utf8') });
  for (const file of bundle.outputFiles.filter((f) => f.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addStyleTag({
    content:
      'html,body,#root{height:100%;margin:0}#root{display:flex}#board{width:1600px;display:flex;flex-direction:column}#sch,#schPanel{display:none}#sch.inspect #schPanel{display:flex;width:290px;height:100%;background:var(--surface);flex-direction:column}#circuit{background:var(--canvas);min-width:0;flex:1}@media(min-width:3120px){#sch{display:flex;width:1520px;height:940px}}',
  });
  await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.js')).text });
  const canvas = page.getByTestId('layout-canvas');
  const tab = page.getByRole('tab', { name: 'Tags', exact: true });
  await canvas.waitFor();
  if (!(await tab.isVisible()))
    await page.getByRole('button', { name: 'Visualization', exact: true }).click();
  await tab.click();
  await page.getByRole('button', { name: 'Highlight tag Primary loop', exact: true }).click();
  const drawing = canvas.locator('[data-tag-drawing]');
  const staticDrawing = async () => {
    assert.equal(await drawing.locator('[data-tag-current], .tag-current-flow').count(), 0);
    assert.equal(await drawing.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  };
  const referenceButton = (scope, name) => scope.getByRole('button', { name, exact: true });
  const swTrace = drawing.locator('[data-tag-connection="SW"] [data-tag-copper]').first();
  await drawing.waitFor();
  await swTrace.waitFor({ state: 'attached' });
  const drawer = page.locator('.layout-appearance .editor-visualization-drawer');
  assert.deepEqual(
    await drawer
      .getByRole('button', { name: /^Highlight tag / })
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    displayedNames.map((name) => 'Highlight tag ' + name),
  );
  const tabs = drawer.getByRole('tablist');
  assert.ok(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const tagList = drawer.getByRole('tabpanel');
  assert.equal(await tagList.getByRole('button').count(), tags.length);
  assert.equal(await tagList.locator('table, [data-tag-net], .layout-tag-key').count(), 0);
  assert.equal(await tagList.locator('[aria-pressed=true]').count(), 1);
  await staticDrawing();
  await page.mouse.move(3, 3);
  await drawer.screenshot({ path: dir + '/layout-tags-panel.png' });
  await drawer.getByRole('tab', { name: 'Nets', exact: true }).click();
  const netPanel = drawer.getByRole('group', { name: 'Net visibility' });
  assert.equal(await netPanel.getByRole('checkbox').count(), board.nets.length);
  await page.mouse.move(3, 3);
  await drawer.screenshot({ path: dir + '/layout-nets-panel.png' });
  const layoutNet = referenceButton(netPanel, 'Highlight SW');
  assert.equal(await drawing.count(), 1, 'Opening Nets keeps the tag active.');
  await layoutNet.click();
  assert.equal(await layoutNet.getAttribute('aria-pressed'), 'true');
  assert.equal(await drawing.count(), 0);
  assert.ok(await canvas.locator('[data-highlight-body] path[fill-rule="evenodd"]').count());
  assert.equal(await page.locator('#circuit [data-component-tag]').count(), 0);
  await tab.click();
  assert.equal(await tagList.locator('[aria-pressed=true]').count(), 0);
  await referenceButton(drawer, 'Highlight tag Primary loop').click();
  await swTrace.waitFor({ state: 'attached' });
  await drawer.getByRole('tab', { name: 'Nets', exact: true }).click();
  assert.equal(await layoutNet.getAttribute('aria-pressed'), 'false');
  assert.equal(await referenceButton(netPanel, 'Clear net highlight').count(), 0);
  await tab.click();
  assert.equal(await page.getByText('Highlight tags', { exact: true }).count(), 0);
  assert.equal(await page.getByText(/To create a tag/).count(), 0);
  assert.equal(await canvas.locator('[data-layout-drawing]').getAttribute('opacity'), '0.4');
  const camera = async (target) =>
    canvas.evaluate((svg, [x, y]) => {
      const matrix = svg.getScreenCTM(),
        rect = svg.getBoundingClientRect();
      const center = new DOMPoint(x, y).matrixTransform(matrix);
      return {
        x: center.x,
        y: center.y,
        cx: rect.x + rect.width / 2,
        cy: rect.y + rect.height / 2,
        scale: matrix.a,
      };
    }, target);
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  const focus = async (target, scale) => {
    await settle();
    const initial = await camera(target);
    await page.mouse.move(initial.x, initial.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(initial.cx, initial.cy, { steps: 5 });
    await page.mouse.up({ button: 'middle' });
    await settle();
    const steps = Math.round(Math.log(scale / initial.scale) / Math.log(1.12));
    for (let i = 0; i < Math.abs(steps); i++) {
      await page.mouse.wheel(0, -100 * Math.sign(steps));
      await settle();
    }
    await page.mouse.move(4, 4);
    await settle();
  };
  const tagButton = (name) => referenceButton(drawer, 'Highlight tag ' + name);
  const detail = async (target, scale, name) => {
    await focus(target, scale);
    const { x, y } = await camera(target);
    await page.screenshot({
      path: dir + '/' + name + '.png',
      animations: 'disabled',
      clip: { x: Math.round(x) - 420, y: Math.round(y) - 280, width: 840, height: 560 },
    });
  };
  const primary = tagButton('Primary loop');
  const gate = tagButton('Gate charge');
  const checkComposition = async (control) => {
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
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
          flags,
        ),
        false,
      );
    }
  };
  const circuit = page.locator('#circuit');
  const originalBox = await circuit.getAttribute('viewBox');
  await page.setViewportSize({ width: 3120, height: 940 });
  for (const [name, net, members, fills, viewBox, center, scale, file] of [
    ['Secondary loop', '/SEC', 5, 2, '230 104 134 83', [122, 91], 20, 'secondary'],
    ['RCD clamp', '/CLAMP', 3, 0, '168 97 120 79', [98, 86], 23, 'rcd-clamp'],
  ]) {
    await tagButton(name).click();
    await drawing
      .locator('[data-tag-connection="' + net + '"] [data-tag-copper]')
      .first()
      .waitFor({ state: 'attached' });
    await circuit.evaluate((svg, box) => svg.setAttribute('viewBox', box), viewBox);
    await focus(center, scale);
    assert.equal(await drawing.locator('[data-component-tag]').count(), members);
    assert.equal(await circuit.locator('[data-component-tag]').count(), members);
    assert.equal(await drawing.locator('[data-tag-pour]').count(), fills);
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    await staticDrawing();
    await page.screenshot({ path: dir + '/' + file + '.png', animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1600, height: 940 });
  await checkComposition(gate);
  await gate.press('Enter');
  await drawing.locator('[data-tag-connection="/RG1"]').first().waitFor({ state: 'attached' });
  assert.equal(await drawing.locator('[data-component-tag]').count(), 7);
  assert.equal(await primary.getAttribute('aria-pressed'), 'false');
  assert.equal(await gate.getAttribute('aria-pressed'), 'true');
  await staticDrawing();
  assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
  const pours = drawing.locator('[data-tag-pour]');
  assert.equal(await pours.count(), 1);
  assert.equal(await pours.evaluate((el) => getComputedStyle(el).opacity), '0.8');
  assert.equal(await pours.locator('pattern rect').getAttribute('fill-opacity'), '0.48');
  const copperPaths = drawing.locator('[data-tag-route-layer] [data-tag-overlay] [data-tag-track]');
  const extraPaths = drawing.locator('[data-tag-overlay] path:not([data-tag-track]):not([data-tag-pad])');
  assert.equal(await extraPaths.count(), 0);
  const ground = drawing.locator('[data-tag-connection="PGND"] [data-tag-copper]');
  assert.ok(await ground.count());
  assert.deepEqual(await drawing.locator('[data-tag-connection="GATE"] [data-tag-copper]').evaluateAll(
    nodes => nodes.map(n => n.getAttribute('d')),
  ), ['M86.4 93.22L86.4 95.99', 'M86.4 95.99L85.4 95.99']);
  assert.equal(await tagList.locator('.layout-tag-key').count(), 0);
  assert.equal(await drawing.locator('[data-tag-route-layer] [stroke-dasharray]').count(), 0);
  assert.ok(await copperPaths.evaluateAll((paths) => paths.every((path) =>
    getComputedStyle(path).stroke === getComputedStyle(path.parentElement).stroke
  )));
  const gateInk = await copperPaths.first().evaluate((el) => getComputedStyle(el).stroke);
  await checkTagPadEdges(drawing.locator('[data-tag-route-layer="F.Cu"]'), 'var(--pcb-front)', gateInk);
  assert.deepEqual(
    await pours.locator('pattern rect').evaluateAll((fills) => fills.map((el) => getComputedStyle(el).fill)),
    [gateInk],
  );
  {
    const fill = drawing.locator('[data-tag-route-layer="F.Cu"] [data-tag-pour] > path');
    assert.equal(await fill.getAttribute('fill-rule'), 'evenodd');
    assert.ok((await fill.getAttribute('d')).split('M').length > 2);
    assert.ok(
      await fill.evaluate((p) => {
        const pattern = p.parentElement.querySelector('pattern');
        return pattern && p.getAttribute('fill') === 'url(#' + pattern.id + ')';
      }),
    );
  }
  assert.equal(await drawer.locator('.tag-visualization [aria-pressed=true]').count(), 1);
  await detail([86, 95.5], 56, 'gate-r5');
  await focus([86, 101], 15.1);
  await page.setViewportSize({ width: 3120, height: 940 });
  await circuit.evaluate((svg) => svg.setAttribute('viewBox', '49 150 218 136'));
  await settle();
  assert.equal(await circuit.locator('[data-component-tag]').count(), 7);
  for (const ref of ['R5', 'C8', 'C9']) {
    const clear = await drawing.locator('[data-component-tag] > text').evaluateAll((texts, ref) => {
      const text = texts.find((node) => node.textContent === ref);
      const x = text.getBoundingClientRect().left;
      const labels = text.parentElement.querySelectorAll('[data-tag-pad-label]');
      const drawing = text.closest('[data-tag-drawing]');
      return labels.length === 2 && [...labels].every((label) => {
        const id = CSS.escape(label.dataset.tagPadLabel);
        const pad = drawing.querySelector('[data-tag-pad-base="' + id + '"]');
        return pad && pad.getBoundingClientRect().right < x;
      });
    }, ref);
    assert.ok(clear, ref + ' stays clear of both pad numbers.');
  }
  await canvas.screenshot({ path: dir + '/gate-charge-pcb.png', animations: 'disabled' });
  await page.screenshot({ path: dir + '/gate-charge.png', animations: 'disabled' });
  const schematicPanel = page.locator('#schPanel');
  const sheet = page.locator('#sch');
  const wires = circuit.locator('[data-schematic-path]');
  const wireCount = () => wires.evaluateAll((lines) => new Set(lines.map((l) => l.dataset.schematicPath)).size);
  assert.equal(await wireCount(), 19);
  assert.equal(await wires.first().evaluate((l) => l.closest('[data-export-exclude]').getAttribute('stroke')), tags.find((t) => t.name === 'Gate charge').color);
  await sheet.evaluate((el) => el.classList.add('inspect'));
  await circuit.evaluate((svg) => svg.setAttribute('viewBox', '49 150 218 151'));
  const schTab = (name) => schematicPanel.getByRole('tab', { name, exact: true });
  const schGate = schematicPanel.getByRole('button', { name: 'Highlight tag Gate charge' });
  await schTab('Objects').press('ArrowRight');
  assert.equal(await schTab('Nets').getAttribute('aria-selected'), 'true');
  assert.equal(await schematicPanel.getByRole('checkbox').count(), 39);
  const shared = board.nets
    .map((n) => n.name)
    .filter((name) => !name.startsWith('/') && !name.startsWith('unconnected-'));
  const local = board.nets.filter((n) => n.name.startsWith('/')).map((n) => n.name.slice(1));
  assert.deepEqual(await schematicPanel.locator('.layout-net-name > span').allTextContents(), [
    ...shared,
    ...[...local, 'EMC_VIN'].sort(),
  ]);
  assert.equal(await schematicPanel.locator('.layout-net-name').count(), 39);
  const search = schematicPanel.getByRole('textbox');
  await search.fill('gaTe');
  const net = schematicPanel.getByRole('button', { name: 'Highlight GATE', exact: true });
  await net.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await net.getAttribute('aria-pressed'), 'false');
  await net.click();
  assert.equal(await wireCount(), 8);
  assert.equal(await circuit.locator('[data-component-tag]').count(), 0);
  assert.equal(await gate.getAttribute('aria-pressed'), 'false');
  assert.equal(await drawing.count(), 0);
  const eye = schematicPanel.getByRole('checkbox', { name: 'Show connections for GATE' });
  const firstWire = await wires.first().getAttribute('data-schematic-path');
  await eye.uncheck();
  assert.equal(await wireCount(), 0);
  assert.equal(await circuit.locator('[data-selection-id="' + firstWire + '"]').count(), 0);
  assert.equal(await net.getAttribute('aria-pressed'), 'true');
  await schTab('Tags').click();
  assert.equal(await wireCount(), 0);
  assert.equal(await schematicPanel.locator('.tag-visualization [aria-pressed=true]').count(), 0);
  await schTab('Nets').click();
  assert.equal(await net.getAttribute('aria-pressed'), 'true');
  await schTab('Tags').click();
  await schGate.click();
  assert.equal(await wireCount(), 15, 'The hidden GATE branches stay hidden in the tag.');
  await schTab('Nets').click();
  assert.equal(await net.getAttribute('aria-pressed'), 'false');
  assert.equal(await eye.isChecked(), false);
  await eye.check();
  assert.equal(await wireCount(), 19);
  await net.click();
  assert.equal(await wireCount(), 8);
  await page.evaluate(async () => { window.netImage = await window.captureSchematic(); });
  await search.fill('');
  await net.scrollIntoViewIfNeeded();
  await page.mouse.move(3, 3);
  await sheet.screenshot({ path: dir + '/schematic-net.png' });
  const assertNetInk = async () => {
    assert.equal(await wires.first().getAttribute('stroke'), 'var(--wire)');
    assert.equal(await wires.first().evaluate((l) => l.closest('[data-selection-id]').getAttribute('opacity')), '1');
    assert.equal(await circuit.locator('[data-tag-color]').count(), 0);
    assert.equal(await circuit.getByTestId('part-Q1').getAttribute('opacity'), '1');
    assert.equal(await circuit.getByTestId('part-T1').getAttribute('opacity'), '0.4');
    assert.equal(await circuit.getByTestId('label-GATE').first().getAttribute('opacity'), '1');
  };
  await assertNetInk();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await assertNetInk();
  await sheet.screenshot({ path: dir + '/schematic-net-light.png' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await schematicPanel.getByRole('button', { name: 'Highlight PGND', exact: true }).click();
  assert.equal(await wireCount(), 15);
  assert.equal(await schematicPanel.locator('[aria-pressed=true]').count(), 1);
  await schematicPanel.getByRole('button', { name: 'Clear net highlight' }).press('Enter');
  assert.equal(await wireCount(), 0);
  assert.equal(await drawing.count(), 0);
  assert.equal(await search.evaluate((e) => e === document.activeElement), true);
  await net.click();
  await drawer.getByRole('tab', { name: 'Nets', exact: true }).click();
  await layoutNet.click();
  assert.equal(await layoutNet.getAttribute('aria-pressed'), 'true');
  await schTab('Tags').click();
  assert.equal(await wireCount(), 8);
  await schGate.click();
  assert.equal(await layoutNet.getAttribute('aria-pressed'), 'false');
  assert.equal(await wireCount(), 19);
  await schTab('Nets').click();
  assert.equal(await net.getAttribute('aria-pressed'), 'false');
  await schTab('Tags').click();
  await drawer.getByRole('tab', { name: 'Tags', exact: true }).click();
  await page.mouse.move(3, 3);
  await sheet.screenshot({ path: dir + '/schematic-tags.png' });
  await schGate.click();
  assert.equal(await wireCount(), 0);
  assert.equal(await drawing.count(), 0);
  assert.equal(await page.evaluate(async () => window.netImage === await window.captureSchematic()), true);
  await schGate.click();
  await sheet.evaluate((el) => el.classList.remove('inspect'));
  await drawing.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
  await drawer.getByRole('tab', { name: 'Objects' }).click();
  const fills = drawer.getByRole('checkbox', { name: 'Filled zones' });
  await fills.uncheck();
  assert.equal(await pours.count(), 0);
  assert.ok(await ground.count());
  assert.equal(await extraPaths.count(), 0);
  assert.ok(await drawing.locator('[data-tag-copper]').count());
  await fills.check();
  await tab.click();
  assert.equal(await pours.count(), 1);
  await circuit.evaluate((svg, box) => svg.setAttribute('viewBox', box), originalBox);
  await page.setViewportSize({ width: 1600, height: 940 });
  await primary.click();
  await swTrace.waitFor({ state: 'attached' });
  assert.equal(await gate.getAttribute('aria-pressed'), 'false');
  assert.equal(await primary.getAttribute('aria-pressed'), 'true');
  await focus([96, 88], 19.2);
  for (const [index, name] of ['copper', 'sw-gap', 'airwires'].entries()) {
    if (index) await page.evaluate((i) => window.switchBoard(i), index);
    if (index === 1)
      await drawing
        .locator('[data-tag-connection="SW"] [data-tag-airwire]')
        .waitFor({ state: 'attached' });
    if (index === 2)
      await drawing
        .locator('[data-tag-connection="PGND"] [data-tag-airwire]')
        .first()
        .waitFor({ state: 'attached' });
    await drawing.waitFor();
    assert.equal(await drawing.locator('[data-component-tag]').count(), 5);
    assert.equal(await pours.count(), index === 2 ? 0 : 1);
    if (index === 0) {
      await staticDrawing();
      const bodies = drawing.locator('[data-highlight-body]');
      assert.equal(await bodies.count(), 5);
      assert.equal(await bodies.locator('path[fill-rule="evenodd"]').count(), 5);
      assert.equal(await bodies.locator('rect').count(), 0);
      const transformer = board.footprints.find((f) =>
        project.schematic.parts.some((s) => s.ref === 'T1' && s.id === f.symbolId),
      );
      const body = drawing.locator(`[data-highlight-body="${transformer.id}"] path`);
      assert.deepEqual(await body.evaluate((p) => {
        const { width, height } = p.getBBox();
        return [width, height, getComputedStyle(p).stroke];
      }), [26, 27, 'none']);
      const holes = await drawing
        .locator('[data-tag-pad-hole] circle[fill="var(--pcb-hole)"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => [
            node.closest('[data-tag-pad-hole]').dataset.tagPadHole,
            Number(node.getAttribute('r')),
          ]),
        );
      assert.equal(holes.length, 2);
      for (const [id, r] of holes) {
        const pad = board.footprints.flatMap((f) => f.pads).find((p) => p.id === id);
        assert.equal(r, pad.drill / 2);
      }
    }
    const airwires = await drawing.locator('[data-tag-airwire]').count();
    if (index !== 2) assert.equal(airwires, index);
    else {
      assert.equal(airwires, 8);
      assert.equal(await drawing.locator('[data-tag-copper]').count(), 0);
    }
    console.log(name, 'board airwires', counts[index], 'tag airwires', airwires);
    await settle();
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' });
    if (index === 0) {
      await page.setViewportSize({ width: 3120, height: 940 });
      await settle();
      const circuit = page.locator('#circuit');
      await circuit.waitFor();
      assert.equal(await circuit.locator('[data-component-tag]').count(), 5);
      await page.screenshot({ path: dir + '/linked.png', animations: 'disabled' });
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      await settle();
      assert.equal(await circuit.getByTestId('part-C5').getAttribute('opacity'), '1');
      assert.equal(await circuit.getByTestId('part-C4').getAttribute('opacity'), '0.4');
      await page.screenshot({ path: dir + '/linked-light.png', animations: 'disabled' });
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await page.setViewportSize({ width: 1600, height: 940 });
      await settle();
    }
  }
  await page.evaluate(() => window.showParasitics());
  const dock = page.getByRole('region', { name: 'Layout Parasitics', exact: true });
  await dock.getByRole('tab', { name: 'Tag', exact: true }).click();
  const picker = dock.getByRole('combobox', { name: 'Component tag' });
  assert.match(await picker.innerText(), /Primary loop/);
  const routes = dock.getByRole('table', { name: 'Tagged routes' });
  const copy = dock.getByRole('button', { name: 'Copy SPICE subcircuits' });
  const addSheet = dock.getByRole('button', { name: 'Import as Child Sheet' });
  const swButton = routes.getByRole('button', { name: /^SW / }).first();
  const waitResults = async (count) => {
    await routes
      .locator('tbody tr')
      .nth(count - 1)
      .waitFor();
    await dock.locator('[aria-busy="false"][aria-label=Results]').waitFor();
    assert.equal(await routes.locator('tbody tr').count(), count);
    assert.deepEqual(await dock.getByRole('alert').allTextContents(), []);
  };
  await waitResults(8);
  await staticDrawing();
  assert.equal(await dock.getByRole('group', { name: 'Reference current' }).count(), 0);
  assert.equal(await routes.getByText('Airwire').count(), 8);
  assert.equal(await page.evaluate(() => window.measurements.length), 0);
  assert.ok(await copy.isDisabled());
  await page.evaluate(() => window.switchBoard(1));
  await routes.getByText('Airwire').first().waitFor();
  await waitResults(6);
  assert.equal(await routes.getByText('Airwire').count(), 1);
  assert.equal(await page.evaluate(() => window.measurements.length), 5);
  await page.screenshot({ path: dir + '/parasitics-gap.png', animations: 'disabled' });
  await swButton.click();
  assert.ok(await addSheet.isDisabled());
  assert.equal(await drawing.locator('[data-tag-airwire]').count(), 1);
  assert.equal(await drawing.locator('[data-tag-copper]').count(), 0);
  await page.evaluate(() => window.switchBoard(0));
  await routes.getByText('Airwire').first().waitFor({ state: 'hidden' });
  await waitResults(6);
  assert.equal(await page.evaluate(() => window.measurements.length), 11);
  const swValues = routes.locator('tbody tr').filter({ hasText: 'SW' });
  // Default DC mesh route between T1.4 and Q1.2 in mΩ and nH.
  assert.deepEqual(await swValues.locator('td').allTextContents(), ['2.942', '1.092']);
  assert.match(await swButton.innerText(), /T1\.4 to Q1\.2/);
  await settle();
  await page.mouse.move(4, 4);
  await page.screenshot({ path: dir + '/parasitics.png', animations: 'disabled' });
  await swButton.click();
  assert.equal(await drawing.locator('[data-tag-copper]').count(), 1);
  assert.ok(await addSheet.isEnabled());
  await copy.click();
  await page.waitForFunction(() => window.copied?.includes('.subckt'));
  assert.match(await page.evaluate(() => window.copied), /net SW/);
  const frequency = dock.getByRole('textbox', { name: 'Frequency', exact: true });
  await dock.getByRole('combobox', { name: 'Frequency unit' }).click();
  await page.getByRole('option', { name: 'kHz', exact: true }).click();
  await frequency.dispatchEvent('compositionstart');
  await frequency.fill('125');
  await settle();
  assert.ok(await copy.isDisabled());
  assert.ok(await addSheet.isDisabled());
  assert.equal(await page.evaluate(() => window.measurements.length), 11);
  await page.evaluate(() => {
    window.holdNext = true;
  });
  await frequency.dispatchEvent('compositionend');
  await page.waitForFunction(() => !!window.heldSignal);
  await frequency.fill('100');
  await page.waitForFunction(() => window.heldSignal.aborted);
  await page.evaluate(() => window.release({ spice: 'stale' }));
  await waitResults(6);
  assert.equal(await page.evaluate(() => window.measurements.length), 18);
  assert.ok(
    await page.evaluate(() => window.measurements.slice(-6).every((q) => q.frequencyHz === 100000)),
  );
  assert.equal(await drawing.locator('[data-tag-copper]').count(), 1);
  await page.mouse.move(4, 4);
  await page.screenshot({ path: dir + '/parasitics-sw-100khz.png', animations: 'disabled' });
  await addSheet.click();
  await page.waitForFunction(() => !!window.imported);
  assert.equal(await page.evaluate(() => window.imported.branchCount), 1);
  assert.equal(await page.evaluate(() => window.imported.portCount), 2);
  assert.equal(await page.evaluate(() => window.imported.frequencyHz), 100000);
  await canvas.press('Escape');
  await routes.waitFor({ state: 'hidden' });
  assert.equal(await drawing.count(), 0);
  await picker.click();
  await page.getByRole('option', { name: 'Primary loop', exact: true }).waitFor();
  assert.deepEqual(await page.getByRole('option').allTextContents(), displayedNames);
  await page.getByRole('option', { name: 'Primary loop', exact: true }).click();
  await waitResults(6);
  await dock.getByRole('button', { name: 'Close Layout Parasitics' }).click();
  await drawing
    .locator('[data-tag-pour] > path').first()
    .waitFor({ state: 'attached' });
  const checkTracks = async (expected) => {
    const tracks = await drawing.locator('[data-tag-copper]').evaluateAll((nodes) =>
      nodes.map((n) => ({
        id: n.dataset.tagCopper,
        layer: n.dataset.tagLayer,
        width: Number(n.getAttribute('stroke-width')),
        points: n
          .getAttribute('d')
          .slice(1)
          .split('L')
          .map((p) => p.split(' ').map(Number)),
      })),
    );
    assert.equal(tracks.length, expected);
    for (const paint of tracks) {
      const t = board.tracks.find((track) => track.id === paint.id);
      assert.ok(t);
      assert.equal(paint.layer, t.layer);
      assert.equal(paint.width, t.width);
      for (const [x, y] of paint.points) {
        const dx = t.end.x - t.start.x,
          dy = t.end.y - t.start.y;
        const u = ((x - t.start.x) * dx + (y - t.start.y) * dy) / (dx * dx + dy * dy);
        assert.ok(
          u >= -1e-6 &&
            u <= 1 + 1e-6 &&
            Math.hypot(x - t.start.x - dx * u, y - t.start.y - dy * u) < 1e-6,
        );
      }
    }
  };
  await checkTracks(6);
  assert.equal(await ground.count(), 2);
  await primary.click();
  await page.evaluate(() => window.inspectClamp('#ffac35'));
  await page.getByRole('button', { name: 'Highlight tag Clamp pair', exact: true }).click();
  await drawing.locator('[data-tag-via]').first().waitFor({ state: 'attached' });
  await checkTracks(16);
  assert.equal(await drawing.locator('[data-tag-copper][d="M107.67 67.3L111.6 67.3"]').count(), 1);
  assert.equal(await drawing.locator('[data-tag-copper][d="M111.6 72.7L113 72.7"]').count(), 1);
  const drills = await drawing
    .locator('[data-tag-drill]')
    .evaluateAll((nodes) =>
      nodes.map((node) => [node.dataset.tagDrill, Number(node.getAttribute('r'))]),
    );
  assert.equal(drills.length, 2);
  for (const [id, r] of drills) assert.equal(board.vias.find((v) => v.id === id).drill / 2, r);
  assert.equal(await drawing.locator('[data-tag-via]').count(), 2);
  const top = drawing.locator('[data-tag-route-layer="F.Cu"]');
  const bottom = drawing.locator('[data-tag-route-layer="B.Cu"]');
  const checkTint = async (tagColor) => {
    const painted = [];
    for (const [group, base] of [
      [top, 'var(--pcb-front)'],
      [bottom, 'var(--pcb-back)'],
    ]) {
      assert.equal(await group.getAttribute('stroke'), base);
      const traces = async (selector) =>
        group
          .locator(selector)
          .evaluateAll((nodes) =>
            nodes.map((n) => [n.getAttribute('d'), n.getAttribute('stroke-width')]),
          );
      const baseStrokes = await traces('[data-tag-connection] > path');
      const tags = await traces('[data-tag-overlay] [data-tag-track]');
      assert.deepEqual(tags.map(t => t[0]), baseStrokes.map(t => t[0]));
      assert.ok(tags.every((t, i) => Number(t[1]) === Number(baseStrokes[i][1]) * 0.74));
      const stroke = await group
        .locator('[data-tag-copper]')
        .first()
        .evaluate((n) => getComputedStyle(n).stroke);
      assert.notEqual(stroke, 'none');
      painted.push(stroke);
    }
    assert.notEqual(painted[0], painted[1]);
    const rings = await drawing
      .locator('[data-tag-via] > circle:first-child')
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('fill')));
    assert.deepEqual(rings, Array(2).fill('var(--pcb-through)'));
    for (const selector of ['[data-tag-track]', '[data-tag-pad]', '[data-tag-via] [data-tag-overlay]']) {
      const overlays = await drawing
        .locator(selector)
        .evaluateAll((nodes) =>
          nodes.map((n) => [
            n.getAttribute('fill') ?? n.parentElement.getAttribute('stroke'),
            n.closest('[data-tag-overlay]').getAttribute('opacity'),
          ]),
        );
      assert.ok(overlays.length);
      assert.deepEqual(overlays, Array(overlays.length).fill([tagColor, '0.92']));
    }
    assert.equal(await drawing.locator('pattern').count(), await pours.count());
    assert.equal(await drawing.locator('[data-tag-overlay] pattern').count(), 0);
  };
  await checkTint('#ffac35');
  await staticDrawing();
  await focus([101, 75.2], 37);
  await page.screenshot({ path: dir + '/native-tracks.png', animations: 'disabled' });
  await page.evaluate(() => window.inspectClamp('#62eab8'));
  await drawing
    .locator('[data-tag-connection][data-tag-color="#62eab8"]')
    .first()
    .waitFor({ state: 'attached' });
  await checkTint('#62eab8');
  await page.screenshot({ path: dir + '/tag-mint.png', animations: 'disabled' });
  await page.evaluate(() => window.inspectClamp('#ffac35'));
  await drawing
    .locator('[data-tag-connection][data-tag-color="#ffac35"]')
    .first()
    .waitFor({ state: 'attached' });
  await checkTint('#ffac35');
  await checkTracks(16);
  await page.evaluate(() => window.showParasitics());
  await dock.getByRole('tab', { name: 'Tag', exact: true }).click();
  await waitResults(2);
  const key = page.getByRole('group', { name: 'Connection layers' });
  const selectBottom = referenceButton(key, 'B.Cu');
  await checkComposition(selectBottom);
  await selectBottom.click();
  await page.mouse.move(4, 4);
  assert.equal(await selectBottom.getAttribute('aria-pressed'), 'true');
  assert.equal(await top.getAttribute('opacity'), '0.16');
  assert.equal(
    await drawing.locator('[data-tag-route-layer]').last().getAttribute('data-tag-route-layer'),
    'B.Cu',
  );
  await page.screenshot({ path: dir + '/native-track-bottom.png', animations: 'disabled' });
  await referenceButton(key, 'F.Cu').click();
  await referenceButton(key, 'F.Cu').click();
  assert.equal(await bottom.getAttribute('opacity'), null);
  await routes.getByRole('button', { name: /^\/CLAMP / }).click();
  await checkTracks(7);
  assert.equal(await drawing.locator('[data-tag-via]').count(), 2);
  await page.mouse.move(4, 4);
  await page.screenshot({ path: dir + '/native-track-clamp.png', animations: 'disabled' });
  const queries = await page.evaluate(() => window.measurements.length);
  const clamp = routes.getByRole('button', { name: /^\/CLAMP / });
  assert.match(await clamp.innerText(), /C15\.1 to R9\.1/);
  await staticDrawing();
  await checkTracks(7);
  await settle();
  assert.equal(await page.evaluate(() => window.measurements.length), queries);
  await dock.getByRole('button', { name: 'Close Layout Parasitics' }).click();
  await tagButton('Clamp pair').click();
  await tagButton('Clamp resistors').click();
  await drawing.locator('[data-tag-copper][d="M111.6 67.3L107.67 67.3"]').waitFor({ state: 'attached' });
  assert.equal(await pours.count(), 2);
  await detail([113.7, 69.8], 40, 'clamp-r9-r10');
  await focus([113.7, 69.8], 15);
  await tagButton('Clamp resistors').click();
  await page.evaluate(() => window.inspectClamp(false));
  await page.getByRole('button', { name: 'Highlight tag Primary loop', exact: true }).click();
  await drawing
    .locator('[data-tag-pour] > path').first()
    .waitFor({ state: 'attached' });
  await focus([89, 79.7], 63);
  await page.screenshot({ path: dir + '/plane.png', animations: 'disabled' });
  await primary.press('Enter');
  assert.equal(await tagList.locator('[aria-pressed=true]').count(), 0);
  await drawing.waitFor({ state: 'hidden' });
  assert.equal(await canvas.locator('[data-layout-drawing]').getAttribute('opacity'), null);
  assert.equal(await page.locator('#circuit [data-component-tag]').count(), 0);
  assert.ok(workerLoads >= 4);
  assert.equal(await page.evaluate(() => window.before === JSON.stringify(window.fixture)), true);
  assert.deepEqual(errors, []);
  assert.deepEqual(await readNativeProject(filename), native);
  console.log(
    'PASS: Flyback single tag switching, static copper, whole pours, tag R/L extraction, airwires, IME, cancellation, SPICE, child import, clear and original bytes.',
  );
} finally {
  await browser.close();
}
