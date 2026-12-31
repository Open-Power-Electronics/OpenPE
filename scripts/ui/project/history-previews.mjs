import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';
import { checkHistoryShortcuts, waitForHistoryBar } from '../../test-support/history-bar.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated renderer using the native export of the RC fixture and mocked read-only history.
// No Electron, Git, native destinations, solvers or providers are launched.
const { projectFromNativeFiles, projectNativeFiles, parseProject, serializeProject } =
  await tsImport('../../../lib/project/model.ts', import.meta.url);
const { newModelCadObject, withModelCad, modelCadFromProject } = await tsImport(
  '../../../lib/assembly/cad/geometry.ts',
  import.meta.url,
);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const fixture = parseProject(formatTestProjectSource());
for (const footprint of fixture.pcb.footprints) {
  const part = fixture.schematic.parts.find((part) => part.id === footprint.symbolId);
  (part.fields ??= {}).Footprint = footprint.libraryId;
}
for (const net of fixture.pcb.nets) {
  if (net.name === '/IN' || net.name === '/OUT') net.name = net.name.slice(1);
}
const native = projectNativeFiles(fixture, 'rc-filter.kicad_pro');
let project = projectFromNativeFiles(native);
const body = newModelCadObject(project.pcb, 'box');
project = withModelCad(project, { version: 1, objects: [body] });
const before = serializeProject(project);
const changed = parseProject(before);
changed.schematic.parts[0].value = '4.7k';
changed.pcb.footprints[0].x += 5;
const movedBody = { ...body, size: { ...body.size, z: body.size.z + 4 } };
const after = serializeProject(withModelCad(changed, { version: 1, objects: [movedBody] }));
const missing = serializeProject(
  projectFromNativeFiles({
    ...native,
    files: native.files.filter((file) => !file.name.endsWith('.kicad_pcb')),
  }),
);
const empty = serializeProject(withModelCad({ ...project, pcb: createEmptyPCB() }, null));
const open = parseProject(before);
open.pcb.graphics = open.pcb.graphics.filter((graphic) => graphic.layer !== 'Edge.Cuts');
const openSource = serializeProject(open);
assert.equal(modelCadFromProject(parseProject(after)).objects[0].size.z, movedBody.size.z);
const changedNames = projectNativeFiles(parseProject(after))
  .files.filter(
    (file) =>
      projectNativeFiles(parseProject(before)).files.find((old) => old.name === file.name)
        ?.source !== file.source,
  )
  .map((file) => file.name);
const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import EditorViewSwitch from './components/EditorViewSwitch';
      import WorkspaceDivider from './components/WorkspaceDivider';
      import History from './components/project/ProjectHistoryView';
      import {parseProject} from './lib/project/model';
      const root = createRoot(document.getElementById('root'));
      const scenes = new Map();
      const versions = [
        {id: 'b'.repeat(40), date:'2026-11-05T10:00:00+08:00', message:'Changed design', source:${JSON.stringify(after)}},
        {id: 'a'.repeat(40), date:'2026-11-05T09:00:00+08:00', message:'Initial design', source:${JSON.stringify(before)}}
      ];
      const calls = [];
      const writes = [];
      const host = {
        async query(id, input) {
          calls.push({id,input});
          if (id === 'versions.list') return {version:'mock Git',commits:versions,more:false};
          if (id === 'versions.read') {
            return {source:versions.find(v=>v.id===input.id).source};
          }
          throw new Error('Unexpected query: '+id);
        },
        async execute(id, input) {writes.push({id,input}); throw new Error('Comparison must be read-only');}
      };
      let state = {visible:true,view:'canvas',displayMode:null,source:${JSON.stringify(after)}};
      function showMode(displayMode) {
        if (state.displayMode === displayMode) return;
        const view = displayMode && displayMode !== 'compare' ? displayMode : state.view;
        queueMicrotask(()=>window.historyPreview.render({displayMode, view}));
      }
      window.historyPreview = {
        calls,writes,scenes,
        record() {
          const frames = [
            ['system','canvas',1],
            ['human','canvas',0],
            ['agent','layout',1],
            ['human','source',0],
            ['agent','canvas',1],
          ].map(([actor,mode,index],i)=>({
            id: 'local-'+i, revision:i,
            project:parseProject(versions[index].source),
            mark:{actor, mode, action:i?'edit':'start',time:Date.now()},
          }));
          const snapshot={frames};
          state.session={subscribe:()=>()=>{},getSnapshot:()=>snapshot,onCommitted:()=>()=>{}};
        },
        render(next) {
          state={...state,...next};
          if (!state.project || next.source) state.project=parseProject(state.source);
          const split=state.displayMode==='compare';
          flushSync(()=>root.render(<div className="editor" data-split={split||undefined} style={{height:'100vh',width:'100%'}}>
            <div className="editor-mode-bar" data-pane="left"><EditorViewSwitch view={state.view} onChange={(view)=>{window.historyPreview.render({view,displayMode:state.displayMode && !split ? view : state.displayMode});return true}}/></div>
            {split&&<WorkspaceDivider editors/>}
            <History displayMode={state.displayMode} onDisplayMode={showMode} view={state.view} session={state.session} visible={state.visible} source={state.source} project={state.project}
            sourcePending={false} fileId="fixture" capabilityHost={host}
            onSave={async()=>{writes.push('save');return 'cancelled'}}
            onClose={()=>window.historyPreview.render({visible:false})}/>
          </div>));
        }
      };
      window.historyPreview.render({});
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/history-previews-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [
    {
      name: 'inspect-history-model-scenes',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async (args) => {
          const source = await readFile(args.path, 'utf8');
          const marker = '      const render = () => {';
          assert.ok(
            source.includes(marker),
            'The scene inspection follows the current render callback.',
          );
          return {
            contents: source.replace(
              marker,
              marker + '\nwindow.historyPreview.scenes.set(renderer.domElement, {scene, camera});',
            ),
            loader: 'tsx',
            resolveDir: path.dirname(args.path),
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
let page;
const errors = [];
const unexpectedRequests = [];
let failFootprints = true;
let footprintRequests = 0;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<div id="root" style="height:100vh;display:flex;flex-direction:column"></div>',
      });
    if (
      [
        '/brand/openpe-mark-mono.svg',
        '/brand/openpe-loading-body.svg',
        '/brand/openpe-signal.svg',
        '/brand/site-circuit.svg',
        '/cursors/resize-horizontal.svg',
      ].includes(url.pathname)
    )
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: await readFile(`public${url.pathname}`),
      });
    if (url.pathname === '/api/libraries/footprints') {
      footprintRequests++;
      if (failFootprints)
        return route.fulfill({ status: 503, json: { error: 'Temporary model metadata failure.' } });
      return route.fulfill({ json: { footprint: ['footprint', '"Fixture"'], models: [] } });
    }
    unexpectedRequests.push(url.pathname);
    return route.fulfill({ status: 404, json: { error: 'Unexpected preview request.' } });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const output of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: output.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const history = page.getByRole('region', { name: 'Design history', exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const back = button('Back to review tools');
  const region = (name) => history.getByRole('region', { name, exact: true });
  await button('Commit history').click();
  await button('Worktree').click();
  await region('Schematic comparison').waitFor();
  assert.equal(await history.getByRole('slider').count(), 0);
  assert.equal(await region('Schematic comparison').locator('.schematic-compare-pane').count(), 1);
  await page.getByRole('button', { name: 'Changed design', exact: false }).click();
  await back.click();
  await button('Compare versions').click();
  await region('After schematic').waitFor();
  assert.equal(await region('Before schematic').getAttribute('aria-description'), 'Changed design');
  assert.equal(await region('After schematic').getAttribute('aria-description'), 'Worktree');
  await button('Commit history').click();
  await button('Changed design').click();
  await back.click();
  await waitForAsync(
    page,
    () =>
      document.querySelector('section.project-history-view').getAttribute('aria-busy') === 'false',
  );
  const expectedLabels = ['Initial design', 'Changed design'];
  async function assertLabels(name) {
    const labels = await region(name)
      .locator(':is(.schematic-compare-pane, .history-file-pane)')
      .evaluateAll((panes) => panes.map((pane) => pane.getAttribute('aria-description')));
    assert.deepEqual(labels, expectedLabels, `${name} identifies both versions accessibly.`);
  }
  async function checkNavigation(name) {
    const comparison = region(name);
    const drawings = comparison.locator('svg[role="img"]');
    const first = drawings.nth(0);
    const fitted = await first.getAttribute('viewBox');
    const synchronized = async () => {
      const view = await first.getAttribute('viewBox');
      assert.equal(view, await drawings.nth(1).getAttribute('viewBox'));
      return view;
    };
    const changed = async (previous) => {
      await waitForAsync(
        page,
        ({ name, previous }) =>
          document
            .querySelector(`[aria-label="${name}"] svg[role="img"]`)
            ?.getAttribute('viewBox') !== previous,
        { name, previous },
      );
      return synchronized();
    };
    assert.equal(await comparison.getByRole('button', { name: /Zoom|Fit/ }).count(), 0);
    await first.press('=');
    const zoomed = await changed(fitted);
    await first.focus();
    for (const composition of [{ keyCode: 229 }, { isComposing: true }]) {
      for (const key of ['ArrowRight', 'Home', ' ', '+', '-'])
        await first.dispatchEvent('keydown', { key, ...composition });
      assert.equal(await synchronized(), zoomed, `${name}: IME leaves the camera untouched.`);
    }
    await first.press('ArrowRight');
    const panned = await changed(zoomed);
    await drawings.nth(1).dispatchEvent('wheel', { deltaY: -100 });
    const wheeled = await changed(panned);
    const bounds = await first.boundingBox();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y + 20, { steps: 3 });
    const dragged = await changed(wheeled);
    await page.mouse.up();
    await page.mouse.move(x + 50, y + 40);
    assert.equal(await synchronized(), dragged, `${name}: pointer release ends the pan.`);
    await first.press('Space');
    assert.equal(await synchronized(), fitted, `${name}: Fit restores the measured bounds.`);
  }
  for (const name of ['Schematic', 'Layout', 'Assembly'])
    assert.equal(await button(name).count(), 1);
  await assertLabels('Schematic comparison');
  const divider = page.getByRole('separator', { name: 'Resize editor panes' });
  const width = () =>
    region('Schematic comparison')
      .locator('.schematic-compare-pane')
      .first()
      .evaluate((pane) => pane.offsetWidth);
  const originalWidth = await width();
  await divider.press('ArrowRight');
  assert.equal(await width(), originalWidth + 16);
  assert.equal(
    await history
      .locator('.history-compare-controls:visible')
      .first()
      .evaluate((label) => label.offsetWidth),
    await width(),
  );
  await divider.dispatchEvent('keydown', { key: 'Home', keyCode: 229 });
  assert.equal(await width(), originalWidth + 16);
  const handle = await divider.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 42, handle.y + handle.height / 2);
  assert.ok((await width()) < originalWidth);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await width(), originalWidth + 16, 'Escape cancels just the divider drag.');
  await divider.dblclick();
  assert.equal(await width(), originalWidth);
  await region('Schematic comparison').locator('svg[role="img"]').first().press('Space');
  await checkNavigation('Schematic comparison');
  await button('Layout').click();
  const layout = region('Layout comparison');
  await layout.waitFor();
  await assertLabels('Layout comparison');
  const drawings = layout.locator('svg[role="img"]');
  assert.equal(await drawings.count(), 2);
  await waitForAsync(page, () => {
    const drawings = [
      ...document.querySelectorAll('[aria-label="Layout comparison"] svg[role="img"]'),
    ];
    return (
      drawings.length === 2 &&
      drawings.every((svg) => {
        const rect = svg.getBoundingClientRect();
        return rect.width > 150 && rect.height > 150 && svg.viewBox.baseVal.width > 0;
      })
    );
  });
  await drawings.nth(0).press('Space');
  const fitted = await drawings.nth(0).getAttribute('viewBox');
  assert.equal(fitted, await drawings.nth(1).getAttribute('viewBox'));
  await checkNavigation('Layout comparison');
  assert.equal(await drawings.nth(0).getAttribute('viewBox'), fitted);
  assert.equal(await button('Fit changes').count(), 0);
  await page.screenshot({ path: `${uiOutput}/history-layout-comparison.png` });
  await button('Assembly').click();
  const model = region('Assembly comparison');
  await model.waitFor();
  await assertLabels('Assembly comparison');
  await waitForHistoryBar(page);
  await button('Compare versions').click({ trial: true });
  await waitForAsync(
    page,
    () =>
      document.querySelector('.project-history-view')?.getAttribute('aria-busy') === 'false' &&
      !document.querySelector('.model-comparison .model-loading-overlay'),
  );
  for (const side of ['Before', 'After'])
    assert.equal(
      await model.getByRole('region', { name: `${side} assembly`, exact: true }).count(),
      1,
    );
  await waitForAsync(page, () => {
    const canvases = [...document.querySelectorAll('[aria-label="Assembly comparison"] canvas')];
    return (
      canvases.length === 2 &&
      canvases.every((canvas) => {
        const captured = window.historyPreview.scenes.get(canvas);
        if (!captured) return false;
        let board = false,
          cad = false;
        captured.scene.traverseVisible((object) => {
          board ||= object.userData.modelBoard === true;
          cad ||= Boolean(object.userData.modelCadId) && object.isMesh;
        });
        return board && cad;
      })
    );
  });
  for (const scale of await model.locator('.model-spatial-scale').all()) {
    const bounds = await scale.boundingBox();
    assert.ok(bounds.width >= 100 && bounds.width < 140, '3D scale keeps its compact width.');
    assert.ok(bounds.height >= 100 && bounds.height < 140, '3D scale keeps its compact height.');
  }
  assert.deepEqual(await model.locator('input,textarea').all(), []);
  for (const name of ['Place box', 'Place cylinder', 'Delete selection', 'Export image'])
    assert.equal(await model.getByRole('button', { name, exact: true }).count(), 0);
  const dimensions = await page.evaluate(() =>
    [...document.querySelectorAll('[aria-label="Assembly comparison"] canvas')].map((canvas) => {
      const { scene } = window.historyPreview.scenes.get(canvas);
      let size;
      scene.traverseVisible((object) => {
        if (object.isMesh && object.userData.modelCadId) {
          object.geometry.computeBoundingBox();
          size = object.geometry.boundingBox.max.z - object.geometry.boundingBox.min.z;
        }
      });
      return size;
    }),
  );
  assert.notEqual(dimensions[0], dimensions[1], 'Each pane renders its own CAD version.');
  await waitForAsync(page, () => {
    const region = document.querySelector('section.model-comparison');
    return (
      region.querySelectorAll('.pcb-model-issues').length === 2 &&
      region.querySelectorAll('.pcb-model-status').length === 0
    );
  });
  const requestsBeforeRetry = footprintRequests;
  failFootprints = false;
  await model.locator('.pcb-model-issues summary').first().click();
  const retryRequest = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/libraries/footprints' && response.status() === 200,
  );
  await model.getByRole('button', { name: 'Retry component models', exact: true }).first().click();
  await retryRequest;
  await waitForAsync(page, () => {
    const canvases = [...document.querySelectorAll('[aria-label="Assembly comparison"] canvas')];
    return (
      canvases.length === 2 && canvases.every((canvas) => window.historyPreview.scenes.has(canvas))
    );
  });
  assert.ok(footprintRequests > requestsBeforeRetry, 'Retry reattempts failed component metadata.');
  await model.locator('canvas').nth(0).click();
  for (const key of ['Delete', 'Backspace', 'm', 'b', 'c']) await page.keyboard.press(key);
  const cameras = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[aria-label="Assembly comparison"] canvas')].map((canvas) => {
        const { camera } = window.historyPreview.scenes.get(canvas);
        return { zoom: camera.zoom, position: camera.position.toArray() };
      }),
    );
  const cameraBeforeZoom = await cameras();
  assert.equal(await model.locator('.zoom-controls').count(), 0);
  await model.locator('.pcb-model-canvas').first().hover();
  await page.mouse.wheel(0, -100);
  await waitForAsync(
    page,
    (before) => {
      const canvas = document.querySelector('[aria-label="Assembly comparison"] canvas');
      const { camera } = window.historyPreview.scenes.get(canvas);
      return (
        JSON.stringify({ zoom: camera.zoom, position: camera.position.toArray() }) !==
        JSON.stringify(before)
      );
    },
    cameraBeforeZoom[0],
  );
  const cameraAfterZoom = await cameras();
  assert.notDeepEqual(cameraAfterZoom[0], cameraBeforeZoom[0], 'Assembly zoom changes its camera.');
  assert.deepEqual(
    cameraAfterZoom[1],
    cameraBeforeZoom[1],
    'Assembly panes retain independent cameras.',
  );
  await page.screenshot({ path: `${uiOutput}/history-model-comparison.png` });
  assert.equal(await button('Source').count(), 1);
  const changedFiles = page.getByRole('navigation', { name: 'Changed files', exact: true });
  const schematicName = changedNames.find((name) => name.endsWith('.kicad_sch'));
  await button('Schematic').click();
  await button('Commit history').click();
  await changedFiles
    .getByRole('button', { name: `Modified · ${schematicName}`, exact: true })
    .click();
  await region('File comparison').waitFor();
  await assertLabels('File comparison');
  assert.ok((await region('File comparison').innerText()).includes(schematicName));
  assert.ok((await region('File comparison').innerText()).includes('4.7k'));
  await back.click();
  await button('New commit').click();
  const message = history.getByRole('textbox', { name: 'Commit message', exact: true });
  await message.fill('Retained message');
  await button('Layout').click();
  await drawings.nth(0).press('=');
  const retainedView = await drawings.nth(0).getAttribute('viewBox');
  await back.click();
  await button('Exit review').click();
  await page.evaluate(() => window.historyPreview.render({ visible: true }));
  await button('Commit history').click();
  await button('Worktree').click();
  await back.click();
  await button('New commit').click();
  await button('Layout').click();
  await layout.waitFor();
  await waitForAsync(
    page,
    () =>
      document.querySelector('section.project-history-view').getAttribute('aria-busy') === 'false',
  );
  assert.equal(await message.inputValue(), 'Retained message');
  assert.equal(await drawings.count(), 1, 'Reopen in Review mode.');
  assert.equal(await drawings.nth(0).getAttribute('viewBox'), retainedView);
  await back.click();
  await button('Compare versions').click();
  await button('Commit history').click();
  await page
    .getByRole('navigation', { name: 'Project versions', exact: true })
    .getByRole('button', { name: 'Worktree', exact: false })
    .click();
  await page.evaluate((source) => window.historyPreview.render({ source }), missing);
  await layout.getByText('PCB layout not present in this version.', { exact: true }).waitFor();
  assert.equal(await drawings.count(), 1);
  await button('Assembly').click();
  await model.waitFor();
  await waitForAsync(page, () => {
    const region = document.querySelector('section.model-comparison');
    return region.textContent.includes('not present in this version');
  });
  await button('Layout').click();
  for (const source of [empty, openSource]) {
    await page.evaluate((source) => window.historyPreview.render({ source }), source);
    await waitForAsync(page, () => {
      const pane = document.querySelector('[aria-label="After layout"]');
      const svg = pane?.querySelector('svg[role="img"]');
      return Boolean(svg && svg.viewBox.baseVal.width > 0);
    });
    assert.equal(await drawings.count(), 2, 'Empty/open native boards have a layout preview.');
  }
  await page.evaluate((source) => {
    window.historyPreview.render({ visible: false, source });
    window.historyPreview.record();
    window.historyPreview.render({ visible: true, view: 'canvas' });
  }, after);
  const play = button('Play history');
  const speed = history.getByRole('combobox', { name: 'Playback speed' });
  const slider = history.getByRole('slider', { name: 'History timeline' });
  const timeline = button('Playback timeline');
  const noTransport = async () => {
    assert.equal(await history.locator('.history-player').count(), 0);
    assert.equal(await play.count(), 0);
    assert.equal(await button('Pause history').count(), 0);
    assert.equal(await speed.count(), 0);
    assert.equal(await slider.count(), 0);
    assert.equal(await history.locator('.history-position, .history-phase').count(), 0);
  };
  const checkPanel = async () => {
    await waitForHistoryBar(page);
    assert.equal(await back.count(), 1);
    assert.equal(await history.locator('.history-toolbar').count(), 0);
    for (const action of [
      'Commit history',
      'Compare versions',
      'Playback timeline',
      'New commit',
      'Exit review',
    ])
      assert.equal(await button(action).count(), 0);
  };
  await noTransport();
  await timeline.click();
  await checkPanel();
  assert.ok(await slider.evaluate((el) => document.activeElement === el));
  assert.equal(await history.getByRole('button', { name: /zoom timeline/i }).count(), 0);
  await speed.click();
  await page.getByRole('option', { name: '0.5×', exact: true }).click();
  await play.click();
  await button('Pause history').click();
  assert.match(await slider.getAttribute('aria-valuetext'), /^1 \/ 3 ·/);
  const center = async (target) => {
    const box = await target.boundingBox();
    return box.x + box.width / 2;
  };
  await waitForHistoryBar(page);
  assert.ok(Math.abs((await center(play)) - (await center(history))) <= 0.5);
  const paused = await slider.inputValue();
  await back.click();
  await button('Commit history').click();
  await checkPanel();
  await noTransport();
  await back.click();
  await timeline.click();
  await waitForHistoryBar(page);
  assert.equal(await slider.inputValue(), paused);
  assert.equal(await speed.innerText(), '0.5×');
  await slider.press('Escape');
  await waitForHistoryBar(page);
  await noTransport();
  await checkHistoryShortcuts(history.locator('.history-bar'));
  await timeline.click();
  await slider.waitFor();
  await waitForHistoryBar(page);
  await slider.press('End');
  assert.equal(await history.locator('.history-position, .history-phase').count(), 0);
  assert.equal(await history.locator('.history-lane').count(), 2);
  const keys = history.locator('.history-actors [role="img"]');
  assert.deepEqual(await keys.evaluateAll((els) => els.map((el) => el.ariaLabel)), [
    'Human',
    'Agent',
  ]);
  const backCenter = await center(back.locator('svg'));
  for (const icon of await keys.locator('svg').all()) {
    const iconCenter = await center(icon);
    assert.ok(Math.abs(iconCenter - backCenter) <= 0.5, 'Actor icons align with the back arrow.');
  }
  const grip = button('Move review toolbar');
  const gripBox = await grip.boundingBox();
  assert.ok(Math.abs((await center(grip.locator('svg'))) - (await center(grip))) <= 0.5);
  assert.ok((await back.boundingBox()).x - gripBox.x - gripBox.width >= 6);
  const fixedKeys = await keys.first().boundingBox();
  const [human, board, agent] = await history.locator('.history-segment').evaluateAll((els) =>
    els.map((el) => {
      const { top, bottom, left, right } = el.getBoundingClientRect();
      return {
        top,
        bottom,
        left,
        right,
        color: getComputedStyle(el).getPropertyValue('--view-color'),
      };
    }),
  );
  assert.ok(human.bottom < board.top);
  assert.equal(board.top, agent.top);
  // Fractional clip widths can round differently from the next left edge.
  assert.ok(Math.abs(human.right - board.left) < 0.1);
  assert.ok(Math.abs(board.right - agent.left) < 0.1);
  assert.equal(human.color, agent.color);
  assert.notEqual(human.color, board.color);
  assert.equal(await history.locator('.compare-legend:visible').count(), 0);
  assert.match(await slider.getAttribute('aria-valuetext'), /^3 \/ 3 · Agent · Schematic · /);
  assert.deepEqual(await history.locator('.history-segment').allTextContents(), ['', '', '']);
  const legend = history.getByRole('group', { name: 'View colors' });
  const labels = legend.locator('span');
  assert.deepEqual(await labels.allTextContents(), ['Schematic', 'Layout', 'Assembly']);
  const labelBounds = await labels.last().boundingBox();
  const rail = history.locator('.history-rail');
  const tracks = await rail.boundingBox();
  assert.ok(labelBounds.y >= tracks.y + tracks.height);
  assert.equal(tracks.width, 170, 'Two Schematic edits and one Layout edit span 6.8 seconds.');
  const floating = history.locator('.history-bar');
  const origin = await floating.boundingBox();
  assert.ok(Math.abs(labelBounds.x + labelBounds.width - origin.x - origin.width) < 16);
  assert.equal((await slider.boundingBox()).height, tracks.height);
  const checkPlayhead = async (fraction) => {
    const line = await rail.evaluate((node) => {
      const style = getComputedStyle(node, '::after');
      return {
        left: parseFloat(style.left),
        height: parseFloat(style.height),
        width: parseFloat(style.width),
        horizontal: getComputedStyle(node, '::before').content,
      };
    });
    assert.equal(line.horizontal, 'none');
    assert.ok(line.height >= tracks.height && line.width === 2);
    assert.ok(Math.abs(line.left - tracks.width * fraction) < 2);
    assert.ok(Math.abs(Number(await slider.inputValue()) / 6800 - fraction) * tracks.width < 2);
  };
  await checkPlayhead(1);
  await page.mouse.move(tracks.x + tracks.width, tracks.y + 6);
  await page.mouse.down();
  await page.mouse.move(tracks.x + tracks.width / 4, tracks.y + tracks.height - 5, { steps: 8 });
  await checkPlayhead(0.25);
  await page.mouse.move(tracks.x + tracks.width / 2, tracks.y + 6);
  await layout.waitFor();
  await checkPlayhead(0.5);
  assert.equal(await legend.locator('[aria-current]').getAttribute('data-view'), 'layout');
  assert.equal(await layout.locator('.compare-legend').count(), 0);
  await page.mouse.move(tracks.x + tracks.width * 0.75, tracks.y + 6, { steps: 5 });
  await page.mouse.up();
  await checkPlayhead(0.75);
  await region('Schematic comparison').waitFor();
  assert.deepEqual(await floating.boundingBox(), origin);
  // A click a few pixels from the line still seeks within the same edit.
  await page.mouse.click(tracks.x + tracks.width * 0.75 - 5, tracks.y + 6);
  await checkPlayhead(0.75 - 5 / tracks.width);
  await grip.press('ArrowUp');
  assert.equal((await floating.boundingBox()).y, origin.y - 16);
  await grip.press('Home');
  assert.deepEqual(await floating.boundingBox(), origin);
  await checkPlayhead(0.75 - 5 / tracks.width);
  const atRest = await slider.inputValue();
  const viewport = history.locator('.history-timeline');
  const visibleWidth = await viewport.evaluate((el) => el.clientWidth);
  const railWidth = async () => (await rail.boundingBox()).width;
  const railLeft = async () => (await rail.boundingBox()).x;
  await slider.dispatchEvent('keydown', { key: '+', keyCode: 229 });
  assert.equal(await railWidth(), tracks.width);
  await play.press('Shift+=');
  assert.equal(await railWidth(), 340);
  await slider.press('=');
  assert.equal(await railWidth(), 680);
  const anchor = (await viewport.boundingBox()).x + 110;
  const timeAtAnchor = async () => (anchor - (await railLeft())) / (await railWidth());
  const cursorTime = await timeAtAnchor();
  await viewport.dispatchEvent('wheel', {
    altKey: true,
    deltaY: -240,
    clientX: anchor,
    bubbles: true,
  });
  await waitForAsync(page, () => document.querySelector('.history-rail').offsetWidth === 1360);
  assert.ok(Math.abs((await timeAtAnchor()) - cursorTime) < 0.003);
  const offset = await railLeft();
  await viewport.dispatchEvent('wheel', { deltaY: 40 });
  assert.equal(await railLeft(), offset - 40);
  await viewport.dispatchEvent('wheel', { deltaX: -40 });
  assert.equal(await railLeft(), offset);
  await viewport.dispatchEvent('wheel', { ctrlKey: true, deltaY: 240, clientX: anchor });
  await waitForAsync(page, () => document.querySelector('.history-rail').offsetWidth === 680);
  assert.ok(Math.abs((await timeAtAnchor()) - cursorTime) < 0.003);
  assert.deepEqual(await keys.first().boundingBox(), fixedKeys);
  assert.deepEqual(await labels.last().boundingBox(), labelBounds);
  assert.equal(await slider.inputValue(), atRest, 'Zooming and scrolling never seek.');
  await slider.press('-');
  assert.equal(await railWidth(), 340);
  await slider.press('End');
  assert.ok(Math.abs((await railLeft()) + (await railWidth()) - tracks.x - visibleWidth + 2) < 2);
  await slider.press('0');
  assert.equal(await railWidth(), visibleWidth - 2);
  assert.deepEqual(await floating.boundingBox(), origin);
  await slider.dispatchEvent('keydown', { key: ' ', keyCode: 229 });
  assert.equal(await button('Pause history').count(), 0);
  await slider.press('Home');
  await checkPlayhead(0);
  await slider.press('Space');
  await button('Pause history').waitFor();
  await button('Pause history').click();
  assert.ok(Number(await slider.inputValue()) < 2200);
  await slider.press('End');
  assert.equal(await slider.inputValue(), '6800');
  await back.click();
  await button('Compare versions').click();
  assert.equal(await region('Schematic comparison').locator('.schematic-compare-pane').count(), 2);
  assert.equal(await region('Before schematic').getAttribute('aria-description'), 'Changed design');
  assert.equal(await region('After schematic').getAttribute('aria-description'), 'Worktree');
  await noTransport();
  await timeline.click();
  await checkPanel();
  assert.equal(await history.locator('.history-surface:visible').count(), 0);
  assert.equal(await slider.inputValue(), '6800');
  await button('Layout').click();
  await layout.waitFor();
  assert.match(await slider.getAttribute('aria-valuetext'), /^2 \/ 3 · Agent · Layout/);
  assert.equal(await layout.locator('.schematic-compare-pane').count(), 1);
  assert.ok(await button('Play history').isEnabled());
  assert.equal(await slider.inputValue(), '4600');
  await button('Assembly').click();
  await model.waitFor();
  assert.equal(await slider.inputValue(), '4600');
  await slider.press('Home');
  await region('Schematic comparison').waitFor();
  await speed.click();
  await page.getByRole('option', { name: '4×', exact: true }).click();
  await play.click();
  await layout.waitFor();
  assert.equal(await button('Pause history').count(), 1);
  await region('Schematic comparison').waitFor();
  await play.waitFor();
  assert.equal(await slider.inputValue(), '6800');
  await checkPanel();
  await back.click();
  assert.equal(await slider.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.historyPreview.writes), []);
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedRequests, []);
  console.log(
    'PASS: Git Schematic/Layout/Assembly previews and explicit file comparisons share version selection, render native geometry and CAD, retain views, handle missing boards and remain read-only.',
  );
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${uiOutput}/history-previews-failure.png` });
    console.error(await page.locator('body').innerText(), errors, unexpectedRequests);
    console.error(
      { footprintRequests, failFootprints },
      await page.locator('.pcb-model-issues').allTextContents(),
    );
    console.error(
      await page.evaluate(() => ({
        scenes: window.historyPreview?.scenes.size,
        canvases: [...document.querySelectorAll('[aria-label="Assembly comparison"] canvas')].map(
          (canvas) => {
            const captured = window.historyPreview.scenes.get(canvas);
            const tags = [];
            captured?.scene.traverseVisible((object) => {
              if (Object.keys(object.userData).length)
                tags.push({ type: object.type, userData: object.userData });
            });
            return { captured: Boolean(captured), tags };
          },
        ),
      })),
    );
  }
  throw error;
} finally {
  await browser.close();
}
