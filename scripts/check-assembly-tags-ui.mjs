import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { waitForAsync } from './async-browser-test-helpers.mjs';
import { checkTagPadEdges } from './tag-overlay-test-helpers.mjs';
import { acquireBenchmarkLock } from './editor-experience-safety.mjs';
import { tsImport } from 'tsx/esm/api';
import { exampleModelBytes } from '../server/example-footprints.mjs';
import { createLibraryService } from '../server/libraries.mjs';
import { preparedStepMeshes } from '../server/step-previews.mjs';
import { observeGraphicsContexts, verifyGraphicsContexts } from './webgpu-test-helpers.mjs';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const { projectFromNativeFiles } = await tsImport('../lib/project.ts', import.meta.url);
const { projectComponentTags } = await tsImport('../lib/kicad-project.ts', import.meta.url);
const filename = 'examples/emc-flyback/emc-flyback.kicad_pro';
const native = await readNativeProject(filename);
const { pcb: board, schematic } = projectFromNativeFiles(native);
const tags = projectComponentTags(native);
const sw = board.nets.find((n) => n.name === 'SW').id;
const dir = 'test-results/flyback-tags';
await mkdir(dir, { recursive: true });
const options = { bundle: true, platform: 'browser', write: false, outdir: dir };
const jobs = await build({
  ...options,
  format: 'esm',
  entryPoints: [
    'components/model-board-geometry.worker.ts',
    'lib/model-mesh.worker.ts',
    'components/pcbTagPaths.worker.ts',
  ],
});
const workers = new Map(
  jobs.outputFiles.map((f) => ['/' + path.basename(f.path, '.js') + '.ts', f.text]),
);
const bundle = await build({
  ...options,
  define: {
    'import.meta.url': '"http://localhost/bundle.js"',
    'process.env.NODE_ENV': '"production"',
  },
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
import React,{useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import Preview from './components/PCBModelPreview';
import {ModelTransparencySettings} from './components/ModelPreviewSettings';
import {ComponentTagProvider} from './components/TagVisualization';
import {defaultModelBoardDisplay} from './lib/model-board-display';
import {ownProjectData} from './lib/immutable-project';
const {schematic,tags,sw}=window.fixture;
const board=ownProjectData(window.fixture.board);
const gap=ownProjectData({...board,tracks:board.tracks.map(t=>t.netId===sw&&t.width===1.6 ? {...t,start:{...t.start,x:89.2}}:t)},board);
const group={id:'assembly-clamp',name:'Clamp pair',color:'#67f5dd',componentIds:schematic.parts.filter(p=>['C15','R9'].includes(p.ref)).map(p=>p.id)};
const choices = [...tags,group];
if (window.fixture.timing) {
 const excluded = new Set(['C5','C6','T1','Q1','R4','C15','R9']);
 choices.push({id:'assembly-dense',name:'Dense routing',color:'#0897b4',
   componentIds:schematic.parts.filter(p=>!excluded.has(p.ref)).map(p=>p.id)});
}
function Fixture(){
 const [active,setActive]=useState(true);
 const [settings,setSettings]=useState(false);
 window.showTransparency=setSettings;
 const [pcb,setBoard]=useState(board);
 const [groups,setGroups]=useState(window.fixture.timing?choices:tags);
 window.includeClamp=()=>setGroups(choices);
 const framing=window.fixture.timing
   ? {extent:56,position:[112,-119,148],target:[99,-79,1]}
   : {extent:78,position:[110,-135,148],target:[97,-95,1]};
 const view=useRef({boardId:board.id,...framing,zoom:1,up:[0,0,1],orthographic:true,modelsVisible:true,cadVisible:true,boardDisplay:defaultModelBoardDisplay(),referencePlaneVisible:false});
 window.showGap=()=>setBoard(gap);
 window.showBoard=()=>setBoard(board);
 window.activate=setActive;
 return <ComponentTagProvider tags={groups} parts={schematic.parts}>
   <Preview board={pcb} schematic={schematic} active={active} visible={active} grid={false} viewState={view} onModelChecksChange={report=>window.report=report}/>
   {settings && <div style={{position:'fixed',bottom:0,left:0,width:500,zIndex:200,background:'var(--surface)',padding:12}}>
     <ModelTransparencySettings/>
   </div>}
 </ComponentTagProvider>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);`,
  },
});
const details = new Map();
const service = createLibraryService({ dataDir: dir + '/assembly-library' });
try {
  for (const id of new Set(board.footprints.map((f) => f.libraryId)))
    details.set(id, await service.request({ action: 'detail', kind: 'footprints', id }));
} finally {
  service.close();
}
const timing = process.argv.includes('--interaction-frames');
async function check(browser) {
  const page = await browser.newPage({
    viewport: { width: 1540, height: 940 },
    deviceScaleFactor: timing && process.argv.includes('--hidpi') ? 2 : 1,
  });
  page.setDefaultTimeout(30000);
  await page.addInitScript(observeGraphicsContexts);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let pathLoads = 0;
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (workers.has(url.pathname)) {
      if (url.pathname === '/pcbTagPaths.worker.ts') pathLoads++;
      return route.fulfill({ contentType: 'text/javascript', body: workers.get(url.pathname) });
    }
    const id = url.searchParams.get('id');
    if (url.pathname === '/api/libraries/footprints')
      return route.fulfill({ json: details.get(id) });
    if (url.pathname === '/api/library-model') {
      const model = details.get(id).models[Number(url.searchParams.get('index'))];
      const bytes = await exampleModelBytes(id, model.path);
      const meshes = await preparedStepMeshes(bytes, undefined, true);
      assert.ok(meshes, 'Missing prepared model for ' + id);
      return route.fulfill({
        contentType: 'application/json',
        body: Buffer.concat([Buffer.from('{"meshes":'), meshes, Buffer.from('}')]),
      });
    }
    if (url.pathname.startsWith('/api/')) throw Error('Unexpected API ' + url.pathname);
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html data-theme="dark"><body><div id="root" style="height:100vh"></div></body></html>',
    });
  });
  await page.goto('http://localhost');
  await page.evaluate(
    (fixture) => {
      window.fixture = fixture;
      window.before = JSON.stringify(fixture);
      window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
    },
    { board, schematic, tags, sw, timing },
  );
  for (const name of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(name, 'utf8') });
  for (const file of bundle.outputFiles.filter((f) => f.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith('.js')).text });
  const tab = async (name) => page.getByRole('tab', { name, exact: true }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const toggle = async (name) => button('Highlight tag ' + name).click();
  const hide = (label) => page.getByLabel(label, { exact: true }).evaluate((el) => el.click());
  const drawing = page.locator('.model-tag-drawing');
  const top = drawing.locator('[data-tag-route-layer="F.Cu"]');
  const bottom = drawing.locator('[data-tag-route-layer="B.Cu"]');
  const opacity = (node) => node.evaluate((n) => getComputedStyle(n).opacity);
  const checkNetInk = async () => {
    assert.equal(await drawing.locator('[data-tag-pad-base]').count(), 0);
    assert.equal(await drawing.locator('[data-tag-color]').count(), 0);
    const copper = await drawing.evaluate((el) => getComputedStyle(el).color);
    const strokes = drawing.locator(
      '[data-tag-overlay] [data-tag-connection] path, [data-tag-pin] path',
    );
    const lands = drawing.locator('[data-tag-pad], [data-tag-via], [data-tag-pour] rect');
    for (const [items, key, expected] of [
      [strokes, 'stroke', [copper]],
      [lands, 'fill', [copper]],
    ]) {
      const inks = await items.evaluateAll(
        (nodes, key) => [...new Set(nodes.map((el) => getComputedStyle(el)[key]))],
        key,
      );
      assert.deepEqual(inks, expected);
    }
    assert.ok(
      await drawing.locator('[data-tag-barrel]').evaluateAll(
        (nodes, ink) => nodes.every((el) => getComputedStyle(el).color === ink),
        copper,
      ),
    );
  };
  const viewport = page.locator('.pcb-model-canvas');
  const ready = async () =>
    page
      .locator(
        '.pcb-model-canvas:is([data-model-import="ready"], [data-model-import="component-error"])[data-viewport-backend="webgpu"]',
      )
      .waitFor({ timeout: 60000 });
  const shoot = async (name) => {
    await page.mouse.move(3, 3);
    return page.screenshot({ path: dir + '/assembly-' + name + '.png' });
  };
  try {
    assert.deepEqual(
      await page.locator('.model-visualization-tabs [role="tab"]').allTextContents(),
      ['Views', 'Objects', 'Nets', 'Tags'],
    );
    await tab('Tags');
    await toggle('Primary loop');
    assert.equal(await button('Highlight tag Default').count(), 0);
    for (const tag of tags.slice(1))
      assert.equal(await button('Highlight tag ' + tag.name).getAttribute('aria-pressed'), 'false');
    await ready();
    assert.equal(
      await viewport.getAttribute('data-model-import'),
      'ready',
      await page.evaluate(() => JSON.stringify(window.report?.issues?.slice(0, 4))),
    );
    await top.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
    console.log('Instances', await viewport.getAttribute('data-model-instances'));
    if (timing) {
      const { inspectAssemblyMotion } = await import('./assembly-motion-test-helpers.mjs');
      await inspectAssemblyMotion({ page, tab, button, drawing, dir, loads: () => pathLoads });
      assert.equal(
        await page.evaluate(() => JSON.stringify(window.fixture) === window.before),
        true,
      );
      assert.deepEqual(errors, []);
      await verifyGraphicsContexts(page);
      assert.deepEqual(await readNativeProject(filename), native);
      return;
    }
    assert.equal(await drawing.locator('[data-tag-ref]').count(), 5);
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    assert.equal(await drawing.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
    const checkStatic = async () => {
      assert.equal(await drawing.locator('[data-tag-current], [data-tag-flow-net]').count(), 0);
      assert.equal(await drawing.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    };
    await checkStatic();
    const drawer = page.locator('.model-display-panel .editor-visualization-drawer');
    assert.ok(
      await drawer
        .locator('.tag-visualization .editor-visibility-name > span')
        .evaluateAll((labels) => labels.every((el) => el.scrollWidth <= el.clientWidth)),
    );
    for (const tag of tags.slice(1)) {
      await toggle(tag.name);
      const gate = tag.name === 'Gate charge';
      const net = gate ? 'GATE' : tag.name === 'Secondary loop' ? '/SEC' : '/CLAMP';
      await top
        .locator('[data-tag-connection="' + net + '"] [data-tag-track]')
        .first()
        .waitFor({ state: 'attached' });
      const members = board.footprints.filter((f) => tag.componentIds.includes(f.symbolId));
      assert.equal(await drawing.locator('[data-tag-ref]').count(), members.length > 32 ? 0 : members.length);
      assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
      assert.equal(await drawer.locator('.tag-visualization [aria-pressed=true]').count(), 1);
      assert.equal(await drawer.locator('[role=alert]').count(), 0);
      assert.equal(await button('Highlight tag ' + tag.name).getAttribute('aria-pressed'), 'true');
      await checkStatic();
      if (gate || tag.name === 'Secondary loop') {
        assert.equal(await top.locator('[data-tag-pour]').count(), gate ? 1 : 2);
        assert.equal(await bottom.locator('[data-tag-pour]').count(), 0);
        const paths = drawing.locator('[data-tag-overlay] [data-tag-connection] path');
        assert.equal(await drawing.locator('[data-tag-overlay] [data-tag-connection] path:not([data-tag-track])').count(), 0);
        const ground = gate ? 'PGND' : 'SGND';
        assert.ok(await top.locator('[data-tag-connection="' + ground + '"] [data-tag-track]').count());
        assert.equal(await drawer.locator('.layout-tag-key').count(), 0);
        assert.equal(await drawing.locator('[data-tag-route-layer] [stroke-dasharray]').count(), 0);
        const ink = await paths.first().evaluate((el) => getComputedStyle(el).stroke);
        await checkTagPadEdges(top, 'var(--pcb-front)', ink);
        if (gate) await checkTagPadEdges(bottom, 'var(--pcb-back)', ink);
        assert.ok(await paths.evaluateAll(
          (paths, color) => paths.every((el) => getComputedStyle(el).stroke === color), ink,
        ));
        assert.deepEqual(
          await drawing.locator('[data-tag-pour] rect').evaluateAll((fills) => fills.map((el) => getComputedStyle(el).fill)),
          gate ? [ink] : [ink, ink],
        );
        assert.equal(
          await button('Highlight tag Primary loop').getAttribute('aria-pressed'),
          'false',
        );
      } else {
        assert.equal(tag.name, 'RCD clamp');
        assert.equal(await drawing.locator('[data-tag-pour], [data-tag-via]').count(), 0);
        assert.equal(await top.locator('[data-tag-track]').count(), 3);
      }
      await shoot(tag.id);
    }
    await toggle('Primary loop');
    await top.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
    assert.equal(await drawer.getByRole('tabpanel').getByRole('button').count(), tags.length);
    assert.equal(
      await drawer.locator('[data-tag-net], .layout-tag-key, .layout-tag-summary').count(),
      0,
    );
    assert.equal(await button('Highlight tag RCD clamp').getAttribute('aria-pressed'), 'false');
    await page.mouse.move(3, 3);
    await drawer.screenshot({ path: dir + '/assembly-tags-panel.png' });
    const primary = await shoot('primary');
    assert.equal(await drawing.locator('[data-tag-barrel] [data-rim]').count(), 2);
    assert.equal(await drawing.locator('line[data-tag-barrel]').count(), 0);
    const swRow = button('Highlight SW');
    // Sample the top of T1 beside its reference. It belongs to Primary loop
    // and is a background component when only Clamp pair is highlighted.
    const ref = await drawing.locator('[data-tag-ref]').filter({ hasText: /^T1$/ }).boundingBox();
    assert.ok(ref);
    const sample = async (png) =>
      sharp(png)
        .extract({
          left: Math.round(ref.x + ref.width + 12),
          top: Math.round(ref.y),
          width: 8,
          height: 8,
        })
        .raw()
        .toBuffer();
    const difference = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
    const focused = await sample(primary);
    await tab('Objects');
    assert.equal(await drawer.getByRole('group', { name: 'Highlight transparency' }).count(), 0);
    const transparency = page.getByRole('group', { name: 'Highlight transparency' });
    const showSettings = async (open) => {
      await page.evaluate((open) => window.showTransparency(open), open);
      await transparency.waitFor({ state: open ? 'visible' : 'detached' });
    };
    await showSettings(true);
    const range = (name) => transparency.getByRole('slider', { name: name + ' transparency' });
    const highlighted = range('Highlighted parts');
    const other = range('Other parts');
    const copperRange = range('Copper layers');
    const reset = button('Reset highlight transparency');
    const settings = () =>
      transparency.getByRole('slider').evaluateAll((inputs) => inputs.map((n) => n.valueAsNumber));
    const wall = drawing.locator('[data-tag-barrel]').first();
    assert.deepEqual(await settings(), [64, 88, 40]);
    assert.equal(await reset.isDisabled(), true);
    assert.equal(await drawer.evaluate((n) => n.scrollWidth <= n.clientWidth), true);
    await transparency.screenshot({ path: dir + '/assembly-transparency.png' });
    const canvas = await viewport.locator('canvas').first().elementHandle();
    const trackNode = await top.locator('[data-tag-track]').first().elementHandle();
    const requestsBefore = pathLoads;
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
      assert.equal(
        await highlighted.evaluate(
          (input, init) =>
            input.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'End',
                bubbles: true,
                cancelable: true,
                ...init,
              }),
            ),
          flags,
        ),
        false,
      );
    }
    await highlighted.press('End');
    await copperRange.press('Home');
    assert.deepEqual(await settings(), [100, 88, 0]);
    assert.equal(await opacity(wall), '1');
    const hiddenT1 = await sample(await shoot('transparent-highlight'));
    await copperRange.press('End');
    assert.equal(await opacity(wall), '0');
    assert.equal(await opacity(top.locator('[data-tag-overlay]')), '0');
    assert.equal(await opacity(top.locator('[data-tag-pour]')), '0');
    await copperRange.press('ArrowLeft');
    assert.equal(await copperRange.getAttribute('aria-valuetext'), '99%');
    await showSettings(false);
    await showSettings(true);
    await tab('Tags');
    await tab('Objects');
    assert.deepEqual(await settings(), [100, 88, 99]);
    const track = await copperRange.boundingBox();
    assert.ok(track);
    await page.mouse.move(track.x + track.width - 8, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, { steps: 4 });
    const [activePart, otherParts, copperPercent] = await settings();
    assert.deepEqual([activePart, otherParts], [100, 88]);
    assert.ok(Math.abs(copperPercent - 50) <= 1);
    assert.equal(Number(await opacity(wall)), (100 - copperPercent) / 100);
    await page.mouse.up();
    await reset.click();
    assert.deepEqual(await settings(), [64, 88, 40]);
    assert.equal(await opacity(wall), '0.6');
    assert.equal(await canvas.evaluate((n) => n.isConnected), true);
    assert.equal(await trackNode.evaluate((n) => n.isConnected), true);
    assert.equal(pathLoads, requestsBefore);
    await showSettings(false);
    await tab('Tags');
    await toggle('Primary loop');
    await drawing.waitFor({ state: 'detached' });
    const normal = await sample(await shoot('untagged'));
    await page.evaluate(() => window.includeClamp());
    await toggle('Clamp pair');
    await bottom.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-track]').count(), 16);
    assert.equal(await drawing.locator('[data-tag-via]').count(), 4);
    for (const layer of [top, bottom]) {
      const copper = layer.locator('[data-tag-overlay]');
      assert.equal(await opacity(copper), '0.6');
      assert.ok(await copper.locator('[data-tag-track]').count());
      assert.ok(await copper.locator('[data-tag-via]').count());
      assert.equal(await copper.locator('[opacity]').count(), 0, 'No double tint at contacts.');
    }
    assert.equal(await drawing.locator('[data-tag-ref]:visible').count(), 2);
    await checkStatic();
    const transparent = await sample(await shoot('clamp'));
    await tab('Objects');
    await showSettings(true);
    await other.press('Home');
    const visibleT1 = await sample(await shoot('opaque-context'));
    assert.deepEqual(await settings(), [64, 0, 40]);
    await reset.click();
    await showSettings(false);
    await hide('Show components');
    await drawing.locator('[data-tag-ref]').first().waitFor({ state: 'detached' });
    const background = await sample(await shoot('board'));
    assert.ok(difference(hiddenT1, background) < 2, '100% reveals the board below the highlight.');
    assert.ok(difference(visibleT1, normal) < 2, '0% restores the original background material.');
    console.log(
      'Distance to unobstructed board at T1, normal, highlighted and background',
      difference(normal, background),
      difference(focused, background),
      difference(transparent, background),
    );
    assert.ok(
      difference(transparent, background) < difference(focused, background) &&
        difference(focused, background) < difference(normal, background) * 0.65,
      'T1 stays distinct from background components while revealing the board in both states.',
    );
    await hide('Show components');
    await tab('Tags');
    await drawing.locator('[data-tag-ref]').first().waitFor({ state: 'visible' });
    const before = pathLoads;
    const matrix = (layer) => layer.evaluate((el) => el.style.transform);
    const original = await matrix(bottom);
    const changed = async (previous) =>
      page.waitForFunction(
        (old) => document.querySelector('[data-tag-route-layer="B.Cu"]').style.transform !== old,
        previous,
      );
    await tab('Views');
    const distance = page.getByLabel('Distance (mm)', { exact: true });
    const setDistance = async (mm) => {
      await distance.focus();
      await distance.fill(String(mm));
      await distance.press('Enter');
      assert.equal(Number(await distance.inputValue()), mm);
      if (mm) assert.equal(await slider.getAttribute('aria-valuetext'), mm + ' mm');
    };
    const slider = page.getByRole('slider', { name: 'Explosion distance' });
    const explosion = button('Explosion');
    const verifyViewButtons = async () => {
      const positions = await drawer
        .locator('.model-projection-controls [aria-pressed]')
        .evaluateAll((buttons) =>
          buttons.map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
      assert.equal(positions.length, 3);
      assert.ok(
        positions.every(
          (r) =>
            r.y === positions[0].y &&
            Math.abs(r.width - positions[0].width) < 1 &&
            r.height === positions[0].height,
        ),
      );
      assert.ok(positions[1].x >= positions[0].x + positions[0].width);
      assert.ok(positions[2].x >= positions[1].x + positions[1].width);
      assert.ok(
        await drawer
          .locator('.model-projection-controls span')
          .evaluateAll((labels) => labels.every((el) => el.scrollWidth <= el.clientWidth)),
      );
    };
    await verifyViewButtons();
    assert.equal(await explosion.getAttribute('aria-pressed'), 'false');
    assert.equal(await explosion.getAttribute('aria-expanded'), 'false');
    assert.equal(await slider.count(), 0);
    assert.equal(await distance.isVisible(), false);
    await page.mouse.move(3, 3);
    await drawer.screenshot({ path: dir + '/assembly-views-collapsed.png' });
    assert.equal(await button('Render settings').count(), 0);
    assert.equal(await button('Render').getAttribute('aria-expanded'), 'false');
    await explosion.press('Enter');
    assert.equal(await explosion.getAttribute('aria-pressed'), 'true');
    assert.equal(await explosion.getAttribute('aria-expanded'), 'true');
    assert.equal(Number(await distance.inputValue()), 2);
    await changed(original);
    await distance.fill('1001');
    await tab('Objects');
    await tab('Views');
    assert.equal(await distance.inputValue(), '1001');
    assert.equal(await distance.getAttribute('aria-invalid'), 'true');
    await explosion.click();
    assert.equal(await distance.isVisible(), false);
    assert.equal(await drawing.locator('[data-tag-pin]').count(), 0);
    await explosion.press('Space');
    assert.equal(await distance.inputValue(), '1001');
    assert.equal(await distance.getAttribute('aria-invalid'), 'true');
    await distance.press('Escape');
    assert.equal(await drawer.getByRole('group', { name: 'Explosion direction' }).count(), 0);
    await slider.press('ArrowRight');
    const adjusted = Number(await distance.inputValue());
    assert.ok(adjusted > 2);
    await explosion.click();
    assert.equal(await slider.count(), 0);
    await explosion.click();
    assert.equal(Number(await distance.inputValue()), adjusted);
    const distanceTrack = await slider.boundingBox();
    const trackY = distanceTrack.y + distanceTrack.height / 2;
    await page.mouse.move(distanceTrack.x + distanceTrack.width / 4, trackY);
    await page.mouse.down();
    await page.mouse.move(distanceTrack.x + 1, trackY);
    assert.equal(await slider.getAttribute('aria-valuetext'), '0 mm');
    assert.ok(await slider.isVisible());
    await page.mouse.move(distanceTrack.x + distanceTrack.width / 4, trackY);
    await page.mouse.up();
    assert.ok(Number(await distance.inputValue()) > 0);
    await slider.press('End');
    assert.equal(await slider.getAttribute('aria-valuetext'), '1000 mm');
    for (const mm of [1000, 999.99]) {
      if (mm !== 1000) {
        await setDistance(mm);
        await slider.focus();
      }
      assert.equal(await distance.inputValue(), String(mm));
      const [width, content] = await distance.evaluate((node) => [
        node.clientWidth,
        node.scrollWidth,
      ]);
      assert.ok(content <= width, `${mm} mm needs ${content}px in a ${width}px readout.`);
    }
    await slider.press('Home');
    assert.equal(await slider.getAttribute('aria-valuetext'), '0 mm');
    assert.equal(await explosion.getAttribute('aria-expanded'), 'true');
    assert.equal(await drawing.locator('[data-tag-pin]').count(), 0);
    assert.ok(await slider.evaluate((node) => document.activeElement === node));
    await slider.press('ArrowRight');
    assert.ok(Number(await distance.inputValue()) > 0);
    await distance.fill('0');
    await distance.press('Enter');
    assert.equal(await explosion.getAttribute('aria-pressed'), 'true');
    assert.ok(await slider.isVisible());
    await drawer.screenshot({ path: dir + '/assembly-explosion-zero.png' });
    await explosion.click();
    assert.equal(await slider.count(), 0);
    await explosion.click();
    assert.equal(Number(await distance.inputValue()), 0);
    for (const control of [explosion, slider, button('Top view')]) {
      for (const flags of [{ isComposing: true }, { keyCode: 229 }])
        assert.equal(
          await control.evaluate(
            (el, flags) =>
              el.dispatchEvent(
                new KeyboardEvent('keydown', {
                  bubbles: true,
                  cancelable: true,
                  key: 'Enter',
                  ...flags,
                }),
              ),
            flags,
          ),
          false,
        );
    }
    await setDistance(2);
    await changed(original);
    await shoot('views');
    const barrels = await drawing
      .locator('[data-tag-barrel]')
      .evaluateAll((groups) =>
        groups.map(
          (group) =>
            getComputedStyle(group).display !== 'none' &&
            getComputedStyle(group).opacity === '0.6' &&
            group.querySelector('[data-wall]').getTotalLength() > 5 &&
            group.querySelector('[data-bore]').getTotalLength() > 5 &&
            group.querySelector('[data-rim]').getAttribute('d').split('Z').length === 3,
        ),
      );
    assert.deepEqual(barrels, [true, true]);
    const checkGuides = async () => {
      const guides = drawing.locator('[data-tag-pin]');
      assert.equal(await guides.count(), 4);
      assert.ok(
        await guides.evaluateAll((nodes) =>
          nodes.every((node) => {
            const path = node.querySelector('path');
            const end = path.getPointAtLength(path.getTotalLength());
            const dot = node.querySelector('circle');
            return (
              path.getTotalLength() > 0 &&
              Math.hypot(end.x - dot.cx.baseVal.value, end.y - dot.cy.baseVal.value) < 0.1
            );
          }),
        ),
      );
      await checkStatic();
    };
    await checkGuides();
    await page
      .locator('.model-display-panel .editor-visualization-drawer')
      .screenshot({ path: dir + '/assembly-controls.png' });
    await tab('Tags');
    await shoot('exploded');
    await tab('Views');
    await explosion.click();
    assert.equal(await drawing.locator('[data-tag-pin]').count(), 0);
    await page.waitForFunction(
      (old) => document.querySelector('[data-tag-route-layer="B.Cu"]').style.transform === old,
      original,
    );
    await tab('Views');
    await button('Orthographic projection').click();
    await changed(original);
    await shoot('perspective');
    await button('Orthographic projection').click();
    await button('Isometric view').click();
    await explosion.click();
    await setDistance(3);
    await shoot('vertical');
    await checkGuides();
    assert.equal(await drawing.locator('[data-tag-pin]').count(), 4);
    const vertical = await matrix(bottom);
    await button('Orthographic projection').click();
    await changed(vertical);
    await checkGuides();
    await button('Orthographic projection').click();
    await tab('Objects');
    await hide('Show components');
    assert.equal(await drawing.locator('[data-tag-pin]').count(), 0);
    assert.ok(await drawing.locator('[data-tag-track]').count());
    await hide('Show components');
    await tab('Views');
    await explosion.click();
    await button('Top view').click();
    await page.waitForFunction(
      () =>
        getComputedStyle(document.querySelector('[data-tag-route-layer="B.Cu"]')).transform ===
        getComputedStyle(document.querySelector('[data-tag-route-layer="F.Cu"]')).transform,
    );
    await tab('Objects');
    await hide('Show components');
    assert.equal(await drawing.locator('[data-tag-ref]').count(), 0);
    await hide('Show copper');
    assert.equal(await drawing.locator('[data-tag-route-layer]').count(), 0);
    await hide('Show copper');
    await hide('Show components');
    assert.equal(pathLoads, before);
    await tab('Nets');
    const search = page.getByLabel('Search nets', { exact: true });
    const netPanel = page.getByRole('group', { name: 'Net visibility', exact: true });
    assert.equal(await netPanel.locator('.layout-net-row').count(), board.nets.length);
    assert.equal(await netPanel.getByRole('checkbox').count(), board.nets.length);
    assert.equal(await netPanel.locator('.layout-net-count').count(), 0);
    await page.mouse.move(3, 3);
    await drawer.screenshot({ path: dir + '/assembly-nets-panel.png' });
    await search.fill('clamp');
    const clampNet = button('Highlight /CLAMP');
    const dot = () => clampNet.evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
    const normalDot = await dot();
    await clampNet.click();
    assert.notEqual(await dot(), normalDot);
    await drawing
      .locator('[data-tag-connection="/CLAMP"] [data-tag-track]')
      .first()
      .waitFor({ state: 'attached' });
    assert.equal(await clampNet.getAttribute('aria-pressed'), 'true');
    assert.ok((await drawing.locator('[data-tag-ref]').count()) > 2);
    assert.ok((await drawing.locator('[data-tag-track]').count()) > 0);
    assert.equal(
      await drawing.locator('[data-tag-connection]:not([data-tag-connection="/CLAMP"])').count(),
      0,
    );
    await checkNetInk();
    await shoot('nets');
    const inspected = pathLoads;
    await tab('Views');
    assert.ok((await drawing.locator('[data-tag-ref]').count()) > 2);
    await tab('Nets');
    await button('Clear net highlight').press('Enter');
    assert.ok(await search.evaluate((el) => document.activeElement === el));
    await drawing.waitFor({ state: 'detached' });
    await tab('Tags');
    assert.equal(await button('Highlight tag Clamp pair').getAttribute('aria-pressed'), 'false');
    await toggle('Clamp pair');
    await bottom.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-ref]').count(), 2);
    assert.equal(
      await drawing.locator('[data-tag-color]').first().getAttribute('data-tag-color'),
      '#67f5dd',
    );
    await tab('Nets');
    await clampNet.click();
    await drawing
      .locator('[data-tag-connection="/CLAMP"] [data-tag-track]')
      .first()
      .waitFor({ state: 'attached' });
    await tab('Tags');
    assert.equal(await drawer.locator('.tag-visualization [aria-pressed=true]').count(), 0);
    await checkNetInk();
    await toggle('Clamp pair');
    await bottom.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    assert.equal(pathLoads, inspected, 'Reselecting a net and tag reuses completed routes.');
    await tab('Nets');
    assert.equal(await clampNet.getAttribute('aria-pressed'), 'false');
    assert.equal(await button('Clear net highlight').count(), 0);
    await tab('Tags');
    assert.ok(
      await button('Highlight tag Clamp pair').evaluate(
        (el) =>
          !el.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              keyCode: 229,
              bubbles: true,
              cancelable: true,
            }),
          ),
      ),
    );
    await button('Highlight tag Clamp pair').press('Enter');
    assert.equal(await drawer.locator('.tag-visualization [aria-pressed=true]').count(), 0);
    assert.ok(
      await button('Highlight tag Clamp pair').evaluate((el) => document.activeElement === el),
    );
    await drawing.waitFor({ state: 'detached' });
    await tab('Nets');
    await search.fill('sw');
    await swRow.press('Enter');
    await drawing.locator('[data-tag-connection="SW"]').first().waitFor({ state: 'attached' });
    await checkNetInk();
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    await swRow.click();
    await drawing.waitFor({ state: 'detached' });
    await tab('Tags');
    await toggle('Primary loop');
    await page.evaluate(() => window.activate(false));
    await drawing.waitFor({ state: 'detached' });
    await page.evaluate(() => window.activate(true));
    await top.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    await tab('Nets');
    await swRow.click();
    await drawing.locator('[data-tag-connection="SW"]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    assert.equal(await drawer.getByRole('region', { name: 'Net connections' }).count(), 0);
    await checkNetInk();
    await shoot('connected-net');
    await search.fill('pgnd');
    await button('Highlight PGND').click();
    await drawing.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-pour]').count(), 4);
    await checkNetInk();
    await shoot('pgnd-net');
    await search.fill('sw');
    const connectedLoads = pathLoads;
    await tab('Tags');
    await toggle('Primary loop');
    await top.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    await page.evaluate(() => window.showGap());
    await drawing.locator('[data-tag-airwire]').waitFor({ state: 'attached' });
    assert.ok(pathLoads > connectedLoads, 'A different board requires a new analysis.');
    await ready();
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 1);
    await checkStatic();
    await shoot('gap');
    await tab('Nets');
    await swRow.click();
    await drawing.locator('[data-tag-airwire]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 1);
    assert.equal(await drawer.locator('.model-net-list .layout-tag-summary').count(), 0);
    await checkNetInk();
    assert.equal(
      await drawing.locator('[data-tag-airwire]').getAttribute('stroke'),
      'var(--pcb-selected)',
    );
    await shoot('gap-net');
    const eye = netPanel.getByRole('checkbox', { name: 'Show airwires for SW', exact: true });
    assert.equal(await swRow.locator('.layout-net-count').textContent(), '1');
    const tracks = drawing.locator('[data-tag-track]');
    const connected = await tracks.count();
    assert.ok(connected > 0);
    await eye.uncheck();
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    assert.equal(await tracks.count(), connected);
    assert.equal(await swRow.getAttribute('aria-pressed'), 'true');
    assert.equal(await swRow.locator('.layout-net-count').textContent(), '1');
    await tab('Tags');
    await toggle('Primary loop');
    await top.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
    assert.equal(await drawing.locator('[data-tag-airwire]').count(), 0);
    await tab('Nets');
    assert.equal(await eye.isChecked(), false);
    await eye.press('Space');
    await drawing.locator('[data-tag-airwire]').waitFor({ state: 'attached' });
    await swRow.click();
    await drawing.locator('[data-tag-connection="SW"]').first().waitFor({ state: 'attached' });
    await search.fill('');
    await swRow.scrollIntoViewIfNeeded();
    await page.mouse.move(3, 3);
    await drawer.screenshot({ path: dir + '/assembly-nets-sw.png' });
    await search.fill('sw');
    await tab('Views');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
      document.documentElement.style.setProperty('--editor-sidebar-default-width', '280px');
    });
    const controls = page.locator('.model-display-panel .editor-visualization-drawer');
    await page.mouse.move(3, 3);
    await verifyViewButtons();
    await controls.screenshot({ path: dir + '/assembly-controls-light.png' });
    assert.ok(
      await controls
        .locator('.model-view-controls span')
        .evaluateAll(
          (spans) =>
            spans.length === 7 && spans.every((span) => span.clientWidth >= span.scrollWidth),
        ),
    );
    await page.getByRole('tab', { name: 'Views', exact: true }).press('ArrowRight');
    await showSettings(true);
    await highlighted.press('ArrowLeft');
    assert.deepEqual(await settings(), [63, 88, 40]);
    assert.equal(await drawer.evaluate((n) => n.scrollWidth <= n.clientWidth), true);
    await transparency.screenshot({ path: dir + '/assembly-transparency-light.png' });
    await reset.click();
    await showSettings(false);
    await page.getByRole('tab', { name: 'Objects', exact: true }).press('ArrowRight');
    assert.equal(await swRow.getAttribute('aria-pressed'), 'true');
    await controls.screenshot({ path: dir + '/assembly-nets-light.png' });
    await page.getByRole('tab', { name: 'Nets', exact: true }).press('ArrowRight');
    assert.equal(await button('Highlight tag Primary loop').getAttribute('aria-pressed'), 'false');
    await checkNetInk();
    await toggle('Primary loop');
    await top.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
    assert.ok(await drawer.getByRole('tablist').evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.equal(await button('Highlight tag Primary loop').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
      window.showBoard();
    });
    await ready();
    await top.locator('[data-tag-pour]').first().waitFor({ state: 'attached' });
    await tab('Views');
    await button('Isometric view').click();
    await explosion.click();
    await setDistance(1);
    await tab('Tags');
    const centerWalls = async (
      target,
      wall = drawing.locator('[data-tag-barrel] [data-wall]').first(),
    ) => {
      const bounds = await wall.boundingBox();
      const area = await viewport.boundingBox();
      const x = area.x + area.width / 2,
        y = area.y + area.height / 2;
      assert.ok(bounds && bounds.height > 0);
      const dx = x - bounds.x - bounds.width / 2;
      const dy = y - bounds.y - bounds.height / 2;
      await page.mouse.move(x - dx / 2, y - dy / 2);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
      await page.mouse.up({ button: 'right' });
      await page.waitForFunction(
        ([x, y, element]) => {
          const r = element.getBoundingClientRect();
          return Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y) < 8;
        },
        [x, y, await wall.elementHandle()],
        { timeout: 10000 },
      );
      await page.mouse.move(x, y);
      const factor = target / bounds.width;
      const prior = await matrix(top);
      await page.mouse.wheel(0, (-100 * Math.log(factor)) / Math.log(1 / 0.95));
      await page.waitForFunction(
        (old) => document.querySelector('[data-tag-route-layer="F.Cu"]').style.transform !== old,
        prior,
      );
      await page.mouse.move(3, 3);
      await page.waitForFunction(
        ([element, size]) => {
          const r = element.getBoundingClientRect();
          return Math.abs(r.width - size) < 1;
        },
        [await wall.elementHandle(), target],
        { timeout: 10000 },
      );
      // Let the camera finish damping before recording a repeating cycle.
      await waitForAsync(
        page,
        async (element) => {
          const path = element.getAttribute('d');
          const position = element.parentElement.getAttribute('transform');
          for (let i = 0; i < 8; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            if (element.getAttribute('d') !== path) return false;
            if (element.parentElement.getAttribute('transform') !== position) return false;
          }
          return true;
        },
        await wall.elementHandle(),
      );
    };
    await centerWalls(76);
    await shoot('pad-wall');
    await tab('Objects');
    await hide('Show components');
    await tab('Tags');
    await shoot('pad-wall-copper');
    const closeUp = await matrix(top);
    await page.mouse.move(620, 480);
    await page.mouse.wheel(0, 2000);
    await page.waitForFunction(
      (old) => document.querySelector('[data-tag-route-layer="F.Cu"]').style.transform !== old,
      closeUp,
    );
    await tab('Nets');
    await search.fill('clamp');
    await clampNet.click();
    const via = board.vias.find((v) => v.x === 89.9 && v.y === 81.9);
    const viaWall = drawing.locator('[data-tag-barrel="' + via.id + '"] [data-wall]');
    await viaWall.waitFor({ state: 'visible' });
    assert.equal(
      await viaWall.evaluate((wall) => getComputedStyle(wall.parentElement).opacity),
      '0.6',
    );
    await centerWalls(54, viaWall);
    await shoot('net-wall');
    await tab('Objects');
    await hide('Show components');
    await drawing.locator('[data-tag-pin]').first().waitFor({ state: 'attached' });
    await checkNetInk();
    assert.equal(await page.evaluate(() => JSON.stringify(window.fixture) === window.before), true);
    assert.deepEqual(errors, []);
    await verifyGraphicsContexts(page);
    assert.deepEqual(await readNativeProject(filename), native);
    console.log(
      'PASS: WebGPU Assembly single tag switching, static copper, net focus, transparency, plated walls, pin guides, camera, explosion controls, gaps, hide, clear and original bytes.',
    );
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0, 800), errors.slice(0, 4));
    await shoot('failure');
    throw error;
  }
}
const unlock = timing
  ? await acquireBenchmarkLock(path.resolve('test-results/editor-experience.lock'))
  : undefined;
try {
  const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
  });
  try {
    await check(browser);
  } finally {
    await browser.close();
  }
} finally {
  await unlock?.();
}
