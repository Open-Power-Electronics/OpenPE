import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
import { observeModelViewport } from '../../test-support/model-viewport.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { buildAssemblyWorkers } from '../support/workers.mjs';
import { chromium } from 'playwright';
import { BoxGeometry } from 'three';
import { tsImport } from 'tsx/esm/api';
import sharp from 'sharp';
import { createCheckOutput } from '../../test-support/output.mjs';

function measureModelRenderSurfaces(image) {
  const scale = image.info.width / 906;
  const luminance = (x, y) => {
    const offset = (y * image.info.width + x) * image.info.channels;
    return (
      0.2126 * image.data[offset] +
      0.7152 * image.data[offset + 1] +
      0.0722 * image.data[offset + 2]
    );
  };
  // Regions are in the fixed fixture's 906 × 747 CSS image coordinates. Keep
  // each stencil inside one surface and away from texture, silhouette or face
  // edges. The metal region follows its sloping face rather than its screen box.
  const regions = {
    metalSide: {
      bounds: [435, 405, 500, 510],
      includes: (x, y) => {
        const u = (x - 413) / 109;
        const v = (y - 380 - 91 * u) / 65;
        return u >= 0.25 && u <= 0.75 && v >= 0.3 && v <= 0.7;
      },
    },
    transparentTop: { bounds: [250, 310, 280, 340] },
    pcb: { bounds: [330, 430, 375, 470] },
  };
  return Object.fromEntries(
    Object.entries(regions).map(([name, region]) => {
      const [left, top, right, bottom] = region.bounds.map((value) => Math.round(value * scale));
      const residuals = [1, 4, 8].map((radiusCssPx) => {
        const radius = Math.max(1, Math.round(radiusCssPx * scale));
        const values = [];
        let sum = 0,
          squares = 0;
        for (let y = top; y < bottom; y++)
          for (let x = left; x < right; x++) {
            if (region.includes && !region.includes(x / scale, y / scale)) continue;
            // Symmetric differences remove a linear lighting gradient. Larger
            // radii expose mottling that a one-pixel grain score can overlook.
            const neighbours =
              (luminance(x - radius, y) +
                luminance(x + radius, y) +
                luminance(x, y - radius) +
                luminance(x, y + radius)) /
              4;
            const residual = Math.abs(luminance(x, y) - neighbours);
            values.push(residual);
            sum += residual;
            squares += residual * residual;
          }
        values.sort((a, b) => a - b);
        return {
          radiusCssPx,
          meanAbsolute: sum / values.length,
          rms: Math.sqrt(squares / values.length),
          p95: values[Math.floor((values.length - 1) * 0.95)],
        };
      });
      return [name, residuals];
    }),
  );
}

// Isolated real WebGPU/React coverage. No Electron, native files, providers,
// solvers or remote resources run; the STEP service returns fixed box geometry.
const lifecycleOnly = process.argv.includes('--lifecycle-only');
const preparationBaseline = process.argv.includes('--preparation-baseline');
const highDpi = process.argv.includes('--high-dpi');
const { defaultRenderSettings } = await tsImport(
  '../../../components/assembly/render/model-render-settings.ts',
  import.meta.url,
);
const expectedRenderSamples = lifecycleOnly ? 1 : defaultRenderSettings.samples;
const outputBase = lifecycleOnly
  ? 'lifecycle'
  : preparationBaseline
    ? 'preparation-baseline'
    : highDpi
      ? 'high-dpi'
      : 'standard';
const outputDirectory =
  process.env.OPENPE_SCREENSHOT_DIR || `${await createCheckOutput(import.meta.url)}/${outputBase}-webgpu`;
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { modelCadGeometryKey } = await tsImport(
  '../../../lib/assembly/cad/geometry.ts',
  import.meta.url,
);
const board = createEmptyPCB();
board.graphics = [
  {
    id: randomUUID(),
    kind: 'polygon',
    layer: 'Edge.Cuts',
    width: 0.05,
    start: { x: 0, y: 0 },
    points: [
      { x: 40, y: 0 },
      { x: 40, y: 30 },
    ],
    end: { x: 0, y: 30 },
  },
  {
    id: randomUUID(),
    kind: 'text',
    layer: 'F.SilkS',
    width: 0,
    start: { x: 32, y: 26 },
    end: { x: 32, y: 26 },
    text: { value: 'O', size: { x: 1, y: 1 }, thickness: 0.15, rotation: 0 },
  },
];
const netId = randomUUID();
board.nets = [{ id: netId, name: 'GND' }];
board.tracks = [
  {
    id: randomUUID(),
    netId,
    layer: 'F.Cu',
    width: 2,
    start: { x: 3, y: 15 },
    end: { x: 37, y: 15 },
  },
];
board.footprints = [
  {
    id: randomUUID(),
    symbolId: null,
    libraryId: 'Fixture:Transparent',
    reference: 'J1',
    value: 'Cover',
    x: 11,
    y: 25,
    rotation: 0,
    side: 'front',
    pads: [],
    graphics: [],
    models: [
      {
        path: 'Fixture.step',
        opacity: 0.45,
        offset: { x: 0, y: 0, z: 6 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    ],
  },
  {
    id: randomUUID(),
    symbolId: null,
    libraryId: 'Fixture:Colors',
    reference: 'J2',
    value: 'Colored body',
    x: 11,
    y: 11,
    rotation: 0,
    side: 'front',
    pads: [],
    graphics: [],
    models: [
      {
        path: 'Colors.step',
        opacity: 1,
        offset: { x: 0, y: 0, z: 4 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    ],
  },
];
const fixture = {
  board,
  modelCad: {
    version: 1,
    objects: [
      {
        id: randomUUID(),
        name: 'Aluminium block',
        kind: 'box',
        position: { x: 29, y: 15, z: 6 },
        rotation: { x: 0, y: 0, z: 0 },
        size: { x: 12, y: 15, z: 10 },
        material: 'aluminium',
        opacity: 1,
      },
    ],
  },
  view: {
    boardId: board.id,
    position: [56, -52, 85],
    target: [20, -15, 0],
    up: [0, 0, 1],
    zoom: 1,
    extent: 58,
    orthographic: true,
    modelsVisible: true,
    boardDisplay: {
      substrate: true,
      copper: true,
      mask: true,
      silkscreen: true,
    },
  },
};
const geometry = new BoxGeometry(12, 6, 1);
const parsedModel = {
  meshes: [
    {
      color: [0.65, 0.8, 0.95],
      attributes: {
        position: { array: [...geometry.attributes.position.array] },
        normal: { array: [...geometry.attributes.normal.array] },
      },
      index: { array: [...geometry.index.array] },
    },
  ],
};
geometry.dispose();
// A typical STEP mesh has a grey base plus authored per-face colours. The
// installed path-tracer's mesh merge loses material-array groups unless the
// Render adapter normalizes them before upload. Check the actual GPU pixels.
const coloredGeometry = new BoxGeometry(14, 14, 6);
const parsedColoredModel = {
  meshes: [
    {
      color: [0.45, 0.45, 0.45],
      attributes: {
        position: { array: [...coloredGeometry.attributes.position.array] },
        normal: { array: [...coloredGeometry.attributes.normal.array] },
      },
      index: { array: [...coloredGeometry.index.array] },
      brep_faces: coloredGeometry.groups.map((group, index) => ({
        first: group.start / 3,
        last: (group.start + group.count) / 3 - 1,
        color: index === 2 || index === 3 ? [0.015, 0.04, 0.8] : [0.8, 0.025, 0.01],
      })),
    },
  ],
};
coloredGeometry.dispose();

const workers = await buildAssemblyWorkers({ render: true, production: true });
const startedWorkers = [];
const bundle = await build({
  stdin: {
    contents: `import React,{useRef,useState}from'react';import{createRoot}from'react-dom/client';
import Preview from'./components/assembly/PCBModelPreview';
import {saveModelRenderSettings} from './components/assembly/render/useModelRenderSettings';
window.saveRenderSettings=saveModelRenderSettings;
import {createCapabilityHost} from './api/capabilities';
function Footer({center}){return <footer className="status-bar"><div className="status-center">{center}</div></footer>;}
function Harness(){const [active,setActive]=useState(true),[sidebar,setSidebar]=useState(true),[mounted,setMounted]=useState(true);
 const[modelCad,setModelCad]=useState(window.initialFixture.modelCad);
 const view=useRef(window.initialFixture.view);
 const[host]=useState(()=>({...createCapabilityHost(),execute:async()=>{window.renderCommits++;throw Error('Rendering cannot edit this fixture.')}}));
 window.setRenderActive=setActive;window.setRenderSidebar=setSidebar;window.setRenderMounted=setMounted;window.setRenderCad=setModelCad;
 return mounted?<div style={{height:'100vh'}}><Preview board={window.initialFixture.board} modelCad={modelCad}
 viewState={view} active={active} visible={active} sidebarVisible={sidebar} capabilityHost={host} statusBar={<Footer/>}/></div>:null;}
createRoot(document.getElementById('root')).render(<Harness/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: `${outputDirectory}/bundle`,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href' },
  plugins: [
    {
      name: 'inspect-model-render',
      setup(plugin) {
        plugin.onLoad({ filter: /[\\/]model-render-webgpu\.ts$/ }, async ({ path: filename }) => {
          let source = await readFile(filename, 'utf8');
          for (const [marker, added] of [
            [
              'const owner = new AbortController();',
              `
              window.renderPhaseTimings ??= {compilations:[],sceneUploads:[],cameraTypes:[]};
              const owner = new AbortController();
              window.inspectPathTracer=()=>({samples:complete,pendingFilter,advancing,compiling:!pipelines||!prepared,
                quality:{samples:target,workingSize:[width,height]},
                maskMaterials:(window.traceMaterials??[]).filter(material=>material.name==='OpenPE Render mask')
                  .map(material=>({normal:!!material.normalMap,clearcoatNormal:!!material.clearcoatNormalMap,transmission:material.transmission}))});
            `,
            ],
            [
              'const shader = device.createShaderModule({',
              `
              window.traceShader = studioComputeShader;
              const compileStarted=performance.now();
              const shader = device.createShaderModule({`,
            ],
            [
              'return { device, trace, guide, filter };',
              `
              window.renderPhaseTimings.compilations.push({elapsedMs:performance.now()-compileStarted,shaderLength:studioComputeShader.length});
              return { device, trace, guide, filter };`,
            ],
            [
              'return ready;',
              `
              if(window.holdRenderShader){window.holdRenderShader=false;
                await new Promise(resolve=>window.releaseRenderShader=resolve);}
              return ready;`,
            ],
            [
              'const packed = job.take();',
              'const uploadStarted=performance.now(); const packed = job.take();',
            ],
            [
              'return { entries, packet, lights: job.lights };',
              `
              window.renderPhaseTimings.sceneUploads.push(performance.now()-uploadStarted);
              window.traceMaterials=job.materials;
              return { entries, packet, lights: job.lights };`,
            ],
            [
              'device.queue.writeBuffer(out.uniforms, 0, model.packet);',
              `
              window.renderPhaseTimings.cameraTypes.push(new Uint32Array(model.packet.buffer)[38]);
              device.queue.writeBuffer(out.uniforms, 0, model.packet);`,
            ],
            // Test-only snapshots of two actual integrals. Production never
            // requests readback permission for these buffers.
            ['const publish = end && (', 'const publish = end && (next===1 || '],
            [
              'const done = device.queue.onSubmittedWorkDone();',
              `
              const done = device.queue.onSubmittedWorkDone().then(async () => {
                if (!filtering && publish && next===target && window.holdFinalTrace) {
                  window.holdFinalTrace=false;
                  await new Promise(resolve=>window.releaseFinalTrace=resolve);
                }
              });`,
            ],
            [
              'dispatch(encoder, trace, out.main, ...studioTraceGrid(width, height, row, rows));',
              `
              window.renderSamplingStarted ??= performance.now();
              window.renderTraceTiles=(window.renderTraceTiles??0)+1;
              const grid=studioTraceGrid(width,height,row,rows);
              const hits=window.traceRowsSeen??=new Uint32Array(height);
              const columns=Math.min(width,grid[0]*traceColumns);
              for(let i=0;i<grid[1];i++){
                const start=(row+i*rows)*traceRows;
                const end=Math.min(height,start+traceRows);
                for(let y=start;y<end;y++)hits[y]+=count;
                window.tracePixels=(window.tracePixels??0)+columns*(end-start)*count;
              }
              dispatch(encoder, trace, out.main, ...grid);`,
            ],
            [
              'displayed = complete = next;',
              `
              if((next===1||next===target)&&!window.renderAccumulationStats?.some(item=>item.samples===next)){
                window.readIntegral=window.modelGPUProbe.read('Assembly HDR').then(data=>window.recordAccumulation(next,new Float32Array(data),width,20,height-100));
              }
              displayed = complete = next;
              if(next===target)window.renderSamplingCompleted??=performance.now();`,
            ],
            [
              'present(view, selected) {',
              `present(view, selected) {
              window.renderPresentations=(window.renderPresentations??0)+1;`,
            ],
          ]) {
            assert.ok(source.includes(marker), 'Instrument current WebGPU rendering at ' + marker);
            source = source.replace(marker, added);
          }
          return { contents: source, loader: 'ts', resolveDir: path.dirname(filename) };
        });
        plugin.onLoad({ filter: /[\\/]model-gpu-filter\.ts$/ }, async ({ path: filename }) => {
          const source = await readFile(filename, 'utf8');
          const marker = 'pass.setPipeline(pipeline);';
          assert.ok(source.includes(marker));
          return {
            contents: source.replace(
              marker,
              'window.renderDenoisePasses=(window.renderDenoisePasses??0)+1; pass.setPipeline(pipeline);',
            ),
            loader: 'ts',
            resolveDir: path.dirname(filename),
          };
        });
        plugin.onLoad({ filter: /[\\/]model-studio-renderer\.ts$/ }, async ({ path: filename }) => {
          let source = await readFile(filename, 'utf8');
          if (lifecycleOnly)
            source = source.replace('let target = settings.samples;', 'let target = 1;');
          for (const [marker, replacement] of [
            [
              'if (tracer.samples < target) tracer.renderSample();',
              'if (tracer.samples < target) { if(!tracer.compiling) window.renderSamplingFrames=(window.renderSamplingFrames??0)+1; tracer.renderSample(); }',
            ],
            [
              '  const createTracer = () =>',
              '  const draw=preview.render.bind(preview); preview.render=(...args)=>{window.renderRasterFrames=(window.renderRasterFrames??0)+1;return draw(...args);}; const createTracer = () =>',
            ],
          ]) {
            assert.ok(source.includes(marker), `Instrument current rendering at ${marker}`);
            source = source.replace(marker, replacement);
          }
          return { contents: source, loader: 'ts', resolveDir: path.dirname(filename) };
        });
        plugin.onLoad({ filter: /[\\/]PCBModelPreview\.tsx$/ }, async ({ path: filename }) => {
          let source = await readFile(filename, 'utf8');
          // Keep the progress target in sync with this fixture's one-sample renderer.
          if (lifecycleOnly) source = source.replaceAll('target: studioSettings.samples', 'target: 1');
          const replacements = [
            [
              '          studio = createModelStudioRenderer(renderer, scene, group, [groundGroup], studioSettings);',
              `          if(pendingRenderImport())throw Error('Render started before model import completed.');
              window.renderBackendStarts=(window.renderBackendStarts??0)+1;
              studio = createModelStudioRenderer(renderer, scene, group, [groundGroup], studioSettings);`,
            ],
            [
              '    const yieldBuild = async () => {',
              `    const yieldBuild = async () => {
                if(window.holdRenderBuild){window.holdRenderBuild=false;await new Promise(resolve=>window.releaseRenderBuild=resolve);}`,
            ],
            [
              '      redraw.current = render;',
              `      redraw.current = render;
              window.inspectRender=()=>({renderer,scene,camera,group,components,cadGroup,groundGroup,previewGroup,sketchGroup,edgeGroup,faceGroup,operandGhostGroup,board,modelCad});
              window.exportRenderImage=()=>saveImage();`,
            ],
          ];
          for (const [marker, replacement] of replacements) {
            assert.ok(source.includes(marker), `Find Model instrumentation: ${marker.trim()}`);
            source = source.replace(marker, replacement);
          }
          return { contents: source, loader: 'tsx', resolveDir: path.dirname(filename) };
        });
      },
    },
  ],
});
await mkdir(outputDirectory, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({
    // Keep the measured canvas at 906 × 747 CSS pixels with the current sidebar.
    viewport: { width: 1216, height: 819 },
    deviceScaleFactor: highDpi ? 2 : 1,
  });
  const errors = [];
  const consoleErrors = [];
  const deprecationWarnings = [];
  page.on('pageerror', (error) => {
    console.error(error);
    errors.push(error.message);
  });
  page.on('console', (message) => {
    if (message.type() === 'warning' && /THREE\.(?:Clock|Source):/.test(message.text()))
      deprecationWarnings.push(message.text());
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
      console.error('Browser error:', message.text());
    }
  });
  await page.addInitScript(observeGraphicsContexts);
  await page.addInitScript(observeModelViewport, { capture: true });
  await page.addInitScript(
    ({ value }) => {
      // Fix fixture-only light ordering, blue noise and stratification. Pixel
      // regressions compare one repeatable scene, not a lucky Monte Carlo run.
      let seed = 0x4f50454e;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      window.recordAccumulation = (samples, pixels, width, left, top) => {
        let sum = 0,
          squares = 0,
          alpha = 0,
          min = Infinity,
          max = -Infinity;
        for (let y = top; y < top + 32; y++)
          for (let x = left; x < left + 32; x++) {
            const i = (y * width + x) * 4;
            const light = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
            sum += light;
            squares += light * light;
            alpha += pixels[i + 3];
            min = Math.min(min, light);
            max = Math.max(max, light);
          }
        (window.renderAccumulationStats ??= []).push({
          samples,
          mean: sum / 1024,
          variance: squares / 1024 - (sum / 1024) ** 2,
          alpha: alpha / 1024,
          min,
          max,
        });
      };
      window.initialFixture = value;
      window.holdRenderBuild = true;
      window.holdRenderShader = true;
      window.renderCommits = 0;
      window.renderExports = [];
      window.openpe = {
        connection: async () => ({ base: 'http://localhost', token: 'test' }),
        exportImage: async (image) => {
          window.renderExports.push(image);
          return { name: 'render.png' };
        },
      };
    },
    { value: fixture },
  );
  let releaseComponentImport;
  const componentImport = new Promise((resolve) => {
    releaseComponentImport = resolve;
  });
  let cadImport = Promise.resolve();
  let failCadImport = false;
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (workers.has(url.pathname)) {
      startedWorkers.push(url.pathname);
      return route.fulfill({ contentType: 'text/javascript', body: workers.get(url.pathname) });
    }
    if (url.pathname === '/api/libraries/footprints') {
      const model =
        url.searchParams.get('id') === 'Fixture:Colors' ? 'Colors.step' : 'Fixture.step';
      return route.fulfill({
        json: {
          footprint: ['footprint', '"Fixture"', ['model', `"${model}"`]],
          models: [{ path: model }],
        },
      });
    }
    if (url.pathname === '/api/library-model') {
      await componentImport;
      return route.fulfill({
        json: url.searchParams.get('id') === 'Fixture:Colors' ? parsedColoredModel : parsedModel,
      });
    }
    if (url.pathname === '/api/model-cad/preview') {
      await cadImport;
      const object = route.request().postDataJSON().object;
      return route.fulfill({
        json: {
          shapeKey: failCadImport ? 'failed-fixture-geometry' : modelCadGeometryKey(object),
          meshes: parsedModel.meshes,
        },
      });
    }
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

  const button = page.getByRole('button', { name: 'Render', exact: true });
  const canvasHost = page.locator('.pcb-model-canvas');
  const settings = page.getByRole('group', { name: 'Render settings', exact: true });
  const slider = (name) => settings.getByRole('slider', { name, exact: true });
  const dragRender = async (name, index, value, cancel = false) => {
    const field = slider(name);
    await field.scrollIntoViewIfNeeded();
    const box = await field.boundingBox();
    const steps = Number(await field.getAttribute('max'));
    const original = await field.getAttribute('aria-valuetext');
    const saved = () => page.evaluate(() => localStorage.getItem('openpe.model-render-settings'));
    const before = await saved();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.max(1, (index / steps) * box.width), y, { steps: 4 });
    assert.equal(await field.getAttribute('aria-valuetext'), value);
    assert.equal(await saved(), before, 'Dragging a ruler keeps the active render intact.');
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await field.getAttribute('aria-valuetext'), cancel ? original : value);
    if (cancel) assert.equal(await saved(), before);
  };
  await button.waitFor();
  assert.equal(await settings.isVisible(), false);
  await page.waitForFunction(() => typeof window.releaseRenderBuild === 'function');
  assert.equal(await button.isDisabled(), true, 'Render stays disabled until the scene is ready.');
  await page.evaluate(() => window.releaseRenderBuild());
  await page.waitForFunction(() =>
    document.querySelector('.pcb-model-status')?.textContent.includes('Loading components'),
  );
  const statusBar = await page.locator('.status-bar:visible').boundingBox();
  const rowHeights = await page
    .locator('.editor-toolbar:visible, .editor-display-drawer-header:visible')
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  assert.equal(rowHeights.length, 4);
  for (const height of rowHeights) assert.ok(Math.abs(height - statusBar.height) < 1);
  const beforeRender = await canvasHost.boundingBox();
  await button.click();
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status]')
      ?.textContent.includes('Waiting for model import'),
  );
  assert.equal(await button.getAttribute('aria-pressed'), 'true', 'Import queues Render.');
  assert.equal(await button.getAttribute('aria-busy'), 'true', 'Import reports pending work.');
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
  await settings.waitFor();
  assert.deepEqual(await canvasHost.boundingBox(), beforeRender, 'Render keeps the canvas bounds.');
  assert.equal(await settings.getByRole('slider').count(), 3);
  assert.equal(await settings.getByRole('combobox').count(), 0);
  const scale = slider('Resolution scale');
  await scale.dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
  assert.equal(await scale.getAttribute('aria-valuetext'), '2×');
  await scale.press('ArrowLeft');
  assert.equal(await scale.getAttribute('aria-valuetext'), '1.75×');
  for (const name of ['Samples per pixel', 'Resolution scale', 'Light rotation']) {
    const ruler = slider(name);
    await ruler.hover();
    assert.equal(await ruler.evaluate(input => getComputedStyle(input).cursor), 'pointer', name);
  }
  await dragRender('Resolution scale', 2, '1.25×');
  await dragRender('Light rotation', 6, '90°', true);
  await dragRender('Light rotation', 6, '90°');
  await page.mouse.move(2, 2);
  await page.locator('.model-display-panel .editor-visualization-drawer').screenshot({
    path: `${outputDirectory}/render-controls.png`,
    animations: 'disabled',
  });
  await dragRender('Resolution scale', 5, '2×');
  await slider('Light rotation').press('Home');
  assert.equal(await slider('Light rotation').getAttribute('aria-valuetext'), '0°');
  const initialScale = await scale.boundingBox();
  const explosion = page.getByRole('button', { name: 'Explosion', exact: true });
  await explosion.click();
  const panel = page.getByRole('tabpanel', { name: 'Views', exact: true });
  assert.ok(
    await panel.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop < 1),
    'Expanding both groups reveals the distance control in the same drawer.',
  );
  assert.ok(await settings.isVisible());
  const rulers = await panel.getByRole('slider').evaluateAll((fields) =>
    fields.map((field) => {
      const { x, width, height } = field.getBoundingClientRect();
      return { x, width, height };
    }),
  );
  assert.equal(rulers.length, 4);
  assert.equal(rulers[0].width, initialScale.width);
  assert.equal(rulers[0].x, initialScale.x);
  for (const ruler of rulers) assert.deepEqual(ruler, rulers[0]);
  await page.locator('.model-display-panel .editor-visualization-drawer').screenshot({
    path: `${outputDirectory}/render-explosion-controls.png`,
    animations: 'disabled',
  });
  const distance = page.getByLabel('Distance (mm)', { exact: true });
  await distance.fill('3.2');
  await distance.press('Enter');
  await explosion.focus();
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.locator('.model-display-panel .editor-visualization-drawer').screenshot({
    path: `${outputDirectory}/render-explosion-dark.png`,
    animations: 'disabled',
  });
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await explosion.click();
  assert.deepEqual(await canvasHost.boundingBox(), beforeRender);
  assert.match(
    await page.locator('.model-loading-notice [data-model-render-status]').innerText(),
    /^Waiting for model import\n0\/2 · J1$/,
    'Queued Render retains the live component import progress.',
  );
  assert.equal(
    await page.evaluate(() => typeof window.inspectPathTracer),
    'undefined',
    'Queued Render allocates and compiles no path tracer before model import.',
  );
  const beginImportExport = () =>
    page.evaluate(() => {
      window.importRenderExport = window.exportRenderImage().then(
        () => ({ completed: true }),
        (error) => ({ error: error.message }),
      );
    });
  const assertImportExportCancelled = async (message, reason = /changed or was stopped/) => {
    const result = await page.evaluate(() => window.importRenderExport);
    assert.match(result.error ?? '', reason, message);
    assert.equal(await page.evaluate(() => window.renderExports.length), 0);
  };
  await beginImportExport();
  await button.click();
  await assertImportExportCancelled('Stopping queued Render cancels its pending export.');
  assert.equal(await settings.isVisible(), false);
  await button.click();
  await beginImportExport();
  await page.evaluate(() => window.setRenderActive(false));
  await assertImportExportCancelled(
    'Hiding Model cancels an export waiting for imports.',
    /Open the originating project's Assembly view|changed or was stopped/,
  );
  assert.equal(
    await page.evaluate(() => typeof window.inspectPathTracer),
    'undefined',
    'A hidden queued Render still cannot prepare a partial scene.',
  );
  await page.evaluate(() => window.setRenderActive(true));
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status]')
      ?.textContent.includes('Waiting for model import'),
  );
  await button.click();
  releaseComponentImport();
  await page.waitForFunction(() => {
    const state = window.inspectRender?.();
    return (
      state?.components.children.some((object) => object.isGroup) &&
      !document.querySelector('.pcb-model-status') &&
      document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'standard'
    );
  });
  const inspect = () =>
    page.evaluate(() => {
      const state = window.inspectRender();
      const geometries = [],
        materials = [];
      state.group.traverse((object) => {
        if (!object.isMesh) return;
        geometries.push([object.uuid, object.geometry.uuid]);
        for (const material of Array.isArray(object.material) ? object.material : [object.material])
          materials.push([
            material.uuid,
            material.opacity,
            material.transparent,
            material.depthWrite,
            material.roughness,
            material.metalness,
            material.color?.toArray(),
          ]);
      });
      return {
        board: JSON.stringify(state.board),
        modelCad: JSON.stringify(state.modelCad),
        camera: {
          position: state.camera.position.toArray(),
          quaternion: state.camera.quaternion.toArray(),
          zoom: state.camera.zoom,
          projection: state.camera.projectionMatrix.toArray(),
        },
        geometry: geometries,
        materials,
        helpers: [
          state.groundGroup,
          state.previewGroup,
          state.sketchGroup,
          state.edgeGroup,
          state.faceGroup,
          state.operandGhostGroup,
        ].map((object) => [object.uuid, object.visible]),
        commits: window.renderCommits,
      };
    });
  const exportImage = async () => {
    const image = await page.evaluate(async () => {
      await window.exportRenderImage();
      return window.renderExports.at(-1);
    });
    assert.ok(image?.dataUrl.startsWith('data:image/png;base64,'), 'Export returns a real PNG.');
    return Buffer.from(image.dataUrl.split(',')[1], 'base64');
  };
  const before = await inspect();
  assert.ok(before.materials.some((material) => material[1] === 0.45));
  const compositionGuard = await button.evaluate((element) =>
    [
      { key: 'Enter', isComposing: true },
      { key: 'Enter', keyCode: 229 },
      { key: ' ', keyCode: 229 },
    ].map((options) => {
      const event = new KeyboardEvent('keydown', {
        ...options,
        bubbles: true,
        cancelable: true,
      });
      return element.dispatchEvent(event);
    }),
  );
  assert.deepEqual(
    compositionGuard,
    [false, false, false],
    'IME keydowns prevent button activation.',
  );
  assert.equal(
    await button.getAttribute('aria-pressed'),
    'false',
    'IME retains standard rendering.',
  );
  const standardPNG = await exportImage();
  assert.deepEqual(
    startedWorkers,
    ['/model-board-geometry.worker.ts'],
    'Ordinary viewing prepares the PCB without starting any path-tracing work.',
  );
  await writeFile(`${outputDirectory}/standard.png`, standardPNG);
  const renderStarted = Date.now();
  await button.evaluate((element) =>
    element.addEventListener('click', () => (window.renderEnabledAt = performance.now()), {
      once: true,
    }),
  );
  await button.click();
  await page.waitForFunction(
    () =>
      typeof window.releaseRenderShader === 'function' &&
      window.renderPhaseTimings.sceneUploads.length > 0,
    undefined,
    { timeout: 130000 },
  );
  assert.equal(
    await page.evaluate(() => window.modelGPUProbe.stats.submits['Assembly surface guides'] ?? 0),
    0,
    'Scene uploads can finish before program publication. Guide rays still wait for the programs.',
  );
  // Hold only publication of the real linked program. The GPU shader is real;
  // idle accumulation ticks must retain its already-painted raster preview.
  const preparingRasterFrames = await page.evaluate(() => window.renderRasterFrames);
  const preparingImage = await canvasHost.screenshot();
  await page.evaluate(async () => {
    for (let index = 0; index < 10; index++) await new Promise(requestAnimationFrame);
  });
  assert.equal(
    await page.evaluate(() => window.renderRasterFrames),
    preparingRasterFrames,
    'Shader-wait continuations do not traverse or redraw the same raster scene.',
  );
  const retainedPreparingImage = await canvasHost.screenshot();
  assert.deepEqual(
    await sharp(retainedPreparingImage).raw().toBuffer(),
    await sharp(preparingImage).raw().toBuffer(),
    'The composited preview remains visible between WebGPU submissions.',
  );
  assert.ok(
    (await sharp(retainedPreparingImage).stats()).channels.some((channel) => channel.stdev > 10),
    'The retained preparation image contains visible physical content.',
  );
  await writeFile(`${outputDirectory}/preparing.png`, retainedPreparingImage);
  await page.evaluate(() => {
    window.releaseRenderShader();
    window.releaseRenderShader = null;
  });
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'studio',
    undefined,
    { timeout: 60000 },
  );
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
  const enabled = await inspect();
  for (const key of ['board', 'modelCad', 'geometry', 'materials', 'helpers', 'commits'])
    assert.deepEqual(enabled[key], before[key], `Render preserves ${key}.`);
  for (const [key, expected] of Object.entries(before.camera)) {
    const actual = enabled.camera[key];
    if (Array.isArray(expected)) {
      assert.equal(actual.length, expected.length, `Render preserves camera ${key} dimensions.`);
      for (let index = 0; index < expected.length; index++)
        assert.ok(
          Math.abs(actual[index] - expected[index]) <= 1e-9,
          `Render preserves camera ${key}[${index}]: ${actual[index]} versus ${expected[index]}.`,
        );
    } else
      assert.ok(
        Math.abs(actual - expected) <= 1e-9,
        `Render preserves camera ${key}: ${actual} versus ${expected}.`,
      );
  }
  const renderDiagnostic = setInterval(() => {
    void page
      .evaluate(() => ({
        samples: document.querySelector('.pcb-model-canvas')?.dataset.renderSamples,
        status: [...document.querySelectorAll('[data-model-render-status]')].map(
          (item) => item.textContent,
        ),
        tracer: window.inspectPathTracer?.(),
      }))
      .then((value) => console.log('Path tracing:', JSON.stringify(value)))
      .catch(() => {});
  }, 10000);
  let studioPNG;
  try {
    await page.waitForFunction(
      (target) =>
        Number(document.querySelector('.pcb-model-canvas')?.dataset.renderSamples) >= target ||
        Boolean(document.querySelector('[data-model-render-status][role="alert"]')),
      expectedRenderSamples,
      { timeout: 180000 },
    );
    assert.equal(
      await page.locator('[data-model-render-status][role="alert"]').count(),
      0,
      'Path tracing prepares successfully.',
    );
    // The sample counter is updated on the rendering frame. React removes
    // the progress text on its following commit.
    await page.locator('footer [data-model-render-status]').waitFor({state:'detached',timeout:5000});
    studioPNG = await exportImage();
  } finally {
    clearInterval(renderDiagnostic);
  }
  const completedSamples = Number(await canvasHost.getAttribute('data-render-samples'));
  const renderElapsedMs = Date.now() - renderStarted;
  const samplingElapsedMs = await page.evaluate(
    () => window.renderSamplingCompleted - window.renderSamplingStarted,
  );
  assert.ok(Number.isFinite(samplingElapsedMs) && samplingElapsedMs > 0);
  const preparationElapsedMs = await page.evaluate(
    () => window.renderSamplingStarted - window.renderEnabledAt,
  );
  const preparationPhases = await page.evaluate(() => window.renderPhaseTimings);
  const accumulationStats = await page.evaluate(async () => {
    await window.readIntegral;
    return window.renderAccumulationStats;
  });
  const samplingWork = await page.evaluate(() => ({
    // In this small fixture only working images occupy full-size storage.
    imageBytes: [...window.modelGPUProbe.buffers.keys()]
      .filter(
        (b) =>
          (b.usage & GPUBufferUsage.STORAGE) !== 0 &&
          b.size >= window.modelGPUProbe.stats.resolvePixels * 8,
      )
      .reduce((n, b) => n + b.size, 0),
    tiles: window.renderTraceTiles,
    pixels: window.tracePixels,
    frames: window.renderSamplingFrames,
    denoisePasses: window.renderDenoisePasses,
    rasterFrames: window.renderRasterFrames,
    presentations: window.renderPresentations,
  }));
  assert.equal(await canvasHost.getAttribute('data-render-backend'), 'webgpu');
  const deviceStats = await canvasHost
    .locator('canvas')
    .evaluate((canvas) => window.modelGPUProbe.inspect(canvas));
  for (const key of ['actual', 'viewportBackend', 'presentationBackend', 'renderPreviewBackend'])
    assert.equal(deviceStats[key], 'webgpu', key);
  assert.equal(deviceStats.sameDevice, true);
  assert.equal(deviceStats.devices, 1);
  for (const phase of ['edit', 'shadow', 'live', 'sample', 'presentation'])
    assert.ok(deviceStats.submits['Assembly ' + phase] > 0, phase);
  assert.ok(samplingWork.denoisePasses >= 4, 'Run native reconstruction on the device.');
  const quality = await page.evaluate(() => window.inspectPathTracer().quality);
  const workingSize = [906, 747].map((n) => Math.floor(n * defaultRenderSettings.scale));
  const target = { samples: expectedRenderSamples, workingSize };
  assert.deepEqual(quality, target);
  assert.equal(deviceStats.resolvePixels, workingSize[0] * workingSize[1]);
  assert.equal(
    samplingWork.imageBytes,
    deviceStats.resolvePixels * 56,
    'Only the mean, two guides and two reconstruction buffers occupy working images.',
  );
  assert.ok(
    await page.evaluate(
      ({ samples, workingSize }) =>
        window.traceRowsSeen?.length === workingSize[1] &&
        window.traceRowsSeen.every((count) => count === samples),
      target,
    ),
    'Every interleaved tile row receives exactly the target sample count.',
  );
  assert.equal(
    samplingWork.pixels,
    expectedRenderSamples * workingSize[0] * workingSize[1],
    'Complete every row of every sample.',
  );
  const shader = await page.evaluate(() => window.traceShader);
  assert.match(shader, /bounces>=3u/);
  assert.match(shader, /passes<3u/);
  assert.match(shader, /power\(lightPdf,brdf.w\)/);
  assert.match(shader, /power\(bsdfPdf,panelPdf/);
  const maskMaterials = await page.evaluate(() => window.inspectPathTracer().maskMaterials);
  assert.ok(
    maskMaterials.some(
      (material) => material.normal && material.clearcoatNormal && material.transmission > 0,
    ),
    'Coated outer copper drives actual traced base and clearcoat normals.',
  );
  assert.ok(
    completedSamples >= expectedRenderSamples,
    'PNG waits for the actual path tracer to converge.',
  );
  await writeFile(`${outputDirectory}/studio.png`, studioPNG);
  assert.deepEqual(
    startedWorkers.slice().sort(),
    [...workers.keys()].sort(),
    'The surface, paint and geometry jobs run once.',
  );
  const standard = await sharp(standardPNG)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const studio = await sharp(studioPNG).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual(studio.info, standard.info, 'Studio exports retain viewport dimensions.');
  const silkProbes = await page.evaluate(({ width, height }) => {
    const { board, camera } = window.inspectRender();
    // Centre of the O counter, followed by the four native stroke centre lines.
    const probes = [
      [32, 26.05],
      [31.667, 26.05],
      [32.333, 26.05],
      [32, 25.548],
      [32, 26.548],
    ];
    return probes.map(([x, y]) => {
      const ndc = camera.position
        .clone()
        .set(x, -y, board.thickness / 2 + 0.03)
        .project(camera);
      return [
        Math.max(0, Math.min(width - 1, Math.floor(((ndc.x + 1) * width) / 2))),
        Math.max(0, Math.min(height - 1, Math.floor(((1 - ndc.y) * height) / 2))),
      ];
    });
  }, studio.info);
  const [silkCounter, ...silkStrokes] = silkProbes.map(([x, y]) => {
    const i = (y * studio.info.width + x) * studio.info.channels;
    return 0.2126 * studio.data[i] + 0.7152 * studio.data[i + 1] + 0.0722 * studio.data[i + 2];
  });
  const silkContrast = Math.min(...silkStrokes) - silkCounter;
  if (!lifecycleOnly)
    assert.ok(
      silkContrast > 25,
      `1 mm silkscreen retains its counter and fine strokes (${silkContrast}).`,
    );
  let changedPixels = 0,
    coloredPixels = 0,
    redPixels = 0,
    bluePixels = 0;
  for (let index = 0; index < studio.data.length; index += studio.info.channels) {
    if (
      Math.max(
        ...[0, 1, 2].map((channel) =>
          Math.abs(studio.data[index + channel] - standard.data[index + channel]),
        ),
      ) > 8
    )
      changedPixels++;
    if (
      studio.data[index + 1] > studio.data[index] + 10 &&
      studio.data[index + 1] > studio.data[index + 2] + 10
    )
      coloredPixels++;
    if (
      studio.data[index] > studio.data[index + 1] + 30 &&
      studio.data[index] > studio.data[index + 2] + 30
    )
      redPixels++;
    if (
      studio.data[index + 2] > studio.data[index] + 30 &&
      studio.data[index + 2] > studio.data[index + 1] + 30
    )
      bluePixels++;
  }
  assert.ok(changedPixels > 1000, 'Studio rendering produces visibly different image pixels.');
  assert.ok(
    coloredPixels > 100,
    'Studio PNG contains the rendered PCB rather than an empty background.',
  );
  assert.ok(redPixels > 200, 'Authored red STEP faces retain their colour in actual GPU output.');
  assert.ok(bluePixels > 200, 'Authored blue STEP faces retain their colour in actual GPU output.');
  // Compare the same red/blue face boundary near and away from its antialiased
  // edge. A clean floor alone cannot justify a filter that smears material edges.
  const imageScale = studio.info.width / 906;
  const chroma = (x, y) => {
    const offset =
      (Math.round(y * imageScale) * studio.info.width + Math.round(x * imageScale)) *
      studio.info.channels;
    return studio.data[offset] - studio.data[offset + 2];
  };
  let nearContrast = 0,
    farContrast = 0,
    edgeCount = 0;
  for (let x = 310; x <= 380; x += 5) {
    const expectedY = Math.round(223 + ((x - 278) * 107) / 129);
    let edgeY = expectedY,
      strongest = -Infinity;
    for (let y = expectedY - 4; y <= expectedY + 4; y++) {
      const contrast = chroma(x, y - 1) - chroma(x, y + 1);
      if (contrast > strongest) {
        strongest = contrast;
        edgeY = y;
      }
    }
    nearContrast += chroma(x, edgeY - 2) - chroma(x, edgeY + 2);
    farContrast += chroma(x, edgeY - 8) - chroma(x, edgeY + 8);
    edgeCount++;
  }
  const edgeContrast = nearContrast / farContrast;
  // This fixed floor region has no geometry edges or cast shadow. A local
  // high-pass residual measures visible grain without counting smooth lighting.
  let floorNoise = 0;
  const luminance = (x, y) => {
    const offset = (y * studio.info.width + x) * studio.info.channels;
    return (
      0.2126 * studio.data[offset] +
      0.7152 * studio.data[offset + 1] +
      0.0722 * studio.data[offset + 2]
    );
  };
  for (let y = 20; y < 120; y++)
    for (let x = 20; x < 220; x++) {
      const neighbours =
        (luminance(x - 1, y) + luminance(x + 1, y) + luminance(x, y - 1) + luminance(x, y + 1)) / 4;
      floorNoise += Math.abs(luminance(x, y) - neighbours);
    }
  floorNoise /= 20000;
  const surfaceNoise = measureModelRenderSurfaces(studio);
  await canvasHost.screenshot({ path: `${outputDirectory}/studio-viewport.png` });

  await page.getByRole('tab', { name: 'Objects', exact: true }).click();
  await page.getByRole('tab', { name: 'Views', exact: true }).click();
  assert.equal(
    await button.getAttribute('aria-pressed'),
    'true',
    'Visualization tabs retain Render.',
  );
  const projection = page.getByRole('button', { name: 'Orthographic projection', exact: true });
  const sceneUploadsBeforeProjection = await page.evaluate(
    () => window.renderPhaseTimings.sceneUploads.length,
  );
  await projection.click();
  await page.waitForFunction(() => window.inspectRender().camera.isPerspectiveCamera);
  await page.waitForFunction(() => window.renderPhaseTimings.cameraTypes.at(-1) === 0);
  assert.equal(
    await page.evaluate(() => window.renderPhaseTimings.sceneUploads.length),
    sceneUploadsBeforeProjection,
    'Perspective updates the real tracer camera define without uploading the physical scene.',
  );
  assert.equal(
    await button.getAttribute('aria-pressed'),
    'true',
    'Projection switching retains Render.',
  );
  await page.evaluate(() => window.setRenderSidebar(false));
  await button.waitFor({ state: 'detached' });
  await page.evaluate(() => window.setRenderSidebar(true));
  await button.waitFor();
  assert.equal(
    await button.getAttribute('aria-pressed'),
    'true',
    'Sidebar switching retains Render.',
  );
  await page.evaluate(() => window.setRenderActive(false));
  const frameCount = await canvasHost.getAttribute('data-render-count');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await canvasHost.getAttribute('data-render-count'),
    frameCount,
    'Inactive Model pauses rendering.',
  );
  await page.evaluate(() => window.setRenderActive(true));
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'studio',
  );
  assert.equal(await button.getAttribute('aria-pressed'), 'true', 'View switching retains Render.');
  await projection.click();
  await page.waitForFunction(() => window.inspectRender().camera.isOrthographicCamera);
  await page.waitForFunction(() => window.renderPhaseTimings.cameraTypes.at(-1) === 1);
  assert.equal(
    await page.evaluate(() => window.renderPhaseTimings.sceneUploads.length),
    sceneUploadsBeforeProjection,
    'Returning to orthographic reuses the same BVH, textures and lights.',
  );
  await button.click();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'standard',
  );
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  const restored = await inspect();
  for (const key of ['board', 'modelCad', 'geometry', 'materials', 'helpers', 'commits'])
    assert.deepEqual(restored[key], before[key], `Toggle-off restores ${key}.`);
  await writeFile(`${outputDirectory}/restored.png`, await exportImage());
  const gpuMemory = () =>
    page.evaluate(() => ({
      textures: window.modelGPUProbe.textures.size,
      buffers: window.modelGPUProbe.buffers.size,
    }));
  const releasedMemory = await gpuMemory();
  let pendingExportCancelled = false;
  for (let cycle = 0; cycle < 2; cycle++) {
    await button.click();
    await page.waitForFunction(
      () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'studio',
    );
    const exportedBeforeStop = await page.evaluate(() => window.renderExports.length);
    if (!lifecycleOnly && cycle === 0) {
      await page.evaluate(() => {
        window.cancelledRenderExport = window.exportRenderImage().then(
          () => ({ completed: true }),
          (error) => ({ error: error.message }),
        );
      });
    }
    await button.click();
    await page.waitForFunction(
      () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'standard',
    );
    if (!lifecycleOnly && cycle === 0) {
      const cancelled = await page.evaluate(() => window.cancelledRenderExport);
      assert.match(
        cancelled.error ?? '',
        /changed or was stopped/,
        'Stopping Render cancels pending image capture.',
      );
      assert.equal(
        await page.evaluate(() => window.renderExports.length),
        exportedBeforeStop,
        'Cancelled capture never opens the image picker.',
      );
      pendingExportCancelled = true;
    }
    const currentMemory = await gpuMemory();
    if (currentMemory.textures !== releasedMemory.textures)
      console.log(
        'Retained textures',
        await page.evaluate(() => [...window.modelGPUProbe.textures.values()]),
      );
    assert.deepEqual(
      currentMemory,
      releasedMemory,
      `Render cycle ${cycle + 2} releases its GPU textures and geometries.`,
    );
    const current = await inspect();
    for (const key of ['board', 'modelCad', 'geometry', 'materials', 'helpers', 'commits'])
      assert.deepEqual(current[key], before[key], `Render cycle ${cycle + 2} preserves ${key}.`);
  }
  let releaseCadImport;
  cadImport = new Promise((resolve) => {
    releaseCadImport = resolve;
  });
  failCadImport = true;
  await page.evaluate(() => {
    const modelCad = structuredClone(window.initialFixture.modelCad);
    modelCad.objects[0].edgeTreatment = {
      kind: 'fillet',
      distanceMm: 0.5,
      edges: ['profile:top:0'],
    };
    window.setRenderCad(modelCad);
  });
  await page.waitForFunction(() =>
    window.inspectRender().cadGroup.children.some((object) => object.userData.modelCadPending),
  );
  const backendStarts = await page.evaluate(() => window.renderBackendStarts);
  await button.click();
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status]')
      ?.textContent.includes('Waiting for CAD model import'),
  );
  assert.equal(
    await page.evaluate(() => window.renderBackendStarts),
    backendStarts,
    'CAD placeholders cannot start a path-tracing backend.',
  );
  const exportsBeforeProjection = await page.evaluate(() => window.renderExports.length);
  await beginImportExport();
  await projection.click();
  const changedImportView = await page.evaluate(() => window.importRenderExport);
  assert.match(
    changedImportView.error ?? '',
    /changed or was stopped/,
    'Changing the queued view cancels its pending export.',
  );
  assert.equal(await page.evaluate(() => window.renderExports.length), exportsBeforeProjection);
  await projection.click();
  await beginImportExport();
  releaseCadImport();
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status][role="alert"]')
      ?.textContent.includes('Render blocked by model import'),
  );
  const failedImportExport = await page.evaluate(() => window.importRenderExport);
  assert.match(failedImportExport.error ?? '', /Model import failed/);
  assert.equal(await button.getAttribute('aria-busy'), 'false', 'Failed imports stop the spinner.');
  assert.equal(
    await page.evaluate(() => window.renderBackendStarts),
    backendStarts,
    'Failed CAD import never renders an incomplete scene.',
  );
  cadImport = new Promise((resolve) => {
    releaseCadImport = resolve;
  });
  failCadImport = false;
  assert.equal(await page.getByRole('button', { name: 'Retry CAD geometry', exact: true }).count(), 0);
  await page.evaluate(() => window.setRenderActive(false));
  await page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
  });
  await page.evaluate(() => window.setRenderActive(true));
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status]')
      ?.textContent.includes('Waiting for CAD model import'),
  );
  await page.evaluate(() => window.setRenderActive(false));
  releaseCadImport();
  await page.evaluate(async () => {
    for (let index = 0; index < 4; index++) await new Promise(requestAnimationFrame);
  });
  assert.equal(
    await page.evaluate(() => window.renderBackendStarts),
    backendStarts,
    'CAD import finishing in a hidden view does not start Render.',
  );
  await page.evaluate(() => {
    window.holdRenderShader = true;
    window.setRenderActive(true);
  });
  await page.waitForFunction((starts) => window.renderBackendStarts === starts + 1, backendStarts);
  assert.equal(
    await button.getAttribute('aria-pressed'),
    'true',
    'Retry completion automatically resumes the requested Render when Model is visible.',
  );
  assert.equal(
    await page.evaluate(() =>
      window.inspectRender().cadGroup.children.some((object) => object.userData.modelCadPending),
    ),
    false,
    'All CAD meshes are present before automatic Render preparation.',
  );
  await page.waitForFunction(() => typeof window.releaseRenderShader === 'function', undefined, {
    timeout: 60000,
  });
  await beginImportExport();
  cadImport = new Promise((resolve) => {
    releaseCadImport = resolve;
  });
  await page.evaluate(() => {
    const modelCad = structuredClone(window.initialFixture.modelCad);
    modelCad.objects[0].edgeTreatment = {
      kind: 'fillet',
      distanceMm: 0.75,
      edges: ['profile:top:0'],
    };
    window.setRenderCad(modelCad);
  });
  const changedCadExport = await page.evaluate(() => window.importRenderExport);
  assert.match(
    changedCadExport.error ?? '',
    /changed or was stopped/,
    'A document CAD edit cancels capture of the earlier Render.',
  );
  await page.evaluate(() => {
    window.releaseRenderShader();
    window.releaseRenderShader = null;
  });
  await page.waitForFunction(() =>
    document
      .querySelector('[data-model-render-status]')
      ?.textContent.includes('Waiting for CAD model import'),
  );
  const exportsBeforeImport = await page.evaluate(() => window.renderExports.length);
  await beginImportExport();
  releaseCadImport();
  await page.waitForFunction(
    (previous) => window.renderExports.length === previous + 1,
    exportsBeforeImport,
    { timeout: 180000 },
  );
  assert.deepEqual(
    await page.evaluate(() => window.importRenderExport),
    { completed: true },
    'An export queued during import waits through mesh publication and completed tracing.',
  );
  assert.equal(
    await page.evaluate(() => window.renderBackendStarts),
    backendStarts + 2,
    'Each completed CAD scene starts exactly one Render backend.',
  );
  if (!lifecycleOnly) {
    const cameraPose = () =>
      page.evaluate(() => {
        const { position, quaternion, up, zoom } = window.inspectRender().camera;
        return [...position.toArray(), ...quaternion.toArray(), ...up.toArray(), zoom];
      });
    const pose = await cameraPose();
    const work = () =>
      page.evaluate(() => ({
        pixels: window.tracePixels,
        guides: window.modelGPUProbe.stats.submits['Assembly surface guides'],
        shadows: window.modelGPUProbe.stats.submits['Assembly shadow'],
        uploads: window.renderPhaseTimings.sceneUploads.length,
      }));
    const save = (next) => page.evaluate((settings) => window.saveRenderSettings(settings), next);
    const waitForSamples = (samples) =>
      page.waitForFunction(
        (target) => {
          const view = document.querySelector('.pcb-model-canvas')?.dataset;
          return view?.renderTarget === target && view.renderSamples === target;
        },
        String(samples),
        { timeout: 90000 },
      );
    const lighting = {
      ...defaultRenderSettings,
      samples: 8,
      scale: 0.75,
      background: '#334455',
      floor: '#887766',
      key: 150,
      rotation: 90,
    };
    const beforeSettings = await work();
    let firstPass;
    for (const [index, samples] of [8, 128].entries()) {
      const expected = { ...lighting, samples };
      if (!index) await save(expected);
      else {
        await dragRender('Samples per pixel', 4, String(samples));
        assert.deepEqual(
          await page.evaluate(() =>
            JSON.parse(localStorage.getItem('openpe.model-render-settings')),
          ),
          expected,
          'Quick settings preserve studio colors and lighting.',
        );
      }
      await waitForSamples(samples);
      assert.equal(
        await page.evaluate(() => window.renderBackendStarts),
        backendStarts + 2,
        'Quality and lighting changes keep the current studio.',
      );
      assert.deepEqual(await cameraPose(), pose, 'Render settings preserve the live camera.');
      const refreshed = await page.evaluate(() => window.inspectPathTracer().quality);
      assert.equal(refreshed.samples, samples);
      if (!index) {
        firstPass = await work();
        assert.equal(
          firstPass.uploads,
          beforeSettings.uploads,
          'Lighting keeps the uploaded scene.',
        );
        assert.equal(firstPass.shadows, beforeSettings.shadows + 1);
      } else {
        const [w, h] = refreshed.workingSize;
        assert.deepEqual(
          await work(),
          { ...firstPass, pixels: firstPass.pixels + w * h * (samples - 8) },
          'Continue from the eighth sample without rebuilding the scene or guides.',
        );
      }
      const programs = await page.evaluate(() => ({
        linked: window.renderPhaseTimings.compilations.length,
        devices: window.modelGPUProbe.stats.devices,
      }));
      assert.equal(programs.linked, 1, 'Changing the scene or quality reuses linked programs.');
      assert.equal(programs.devices, 1);
      assert.ok(refreshed.workingSize[0] < quality.workingSize[0]);
      assert.ok(refreshed.workingSize[1] < quality.workingSize[1]);
    }
    // Hide after the last trace submission but before its completion callback.
    // Resuming can filter this integral without submitting any more rays.
    await page.evaluate(() => (window.holdFinalTrace = true));
    await save({ ...lighting, scale: 2.5 });
    await page.waitForFunction(() => typeof window.releaseFinalTrace === 'function');
    await page.evaluate(() => window.setRenderActive(false));
    await page.waitForFunction(() => !window.inspectPathTracer().advancing);
    const paused = await work();
    const passes = await page.evaluate(() => window.renderDenoisePasses);
    await page.evaluate(() => window.releaseFinalTrace());
    await page.waitForFunction(() => window.inspectPathTracer().pendingFilter === 8);
    assert.ok((await page.evaluate(() => window.inspectPathTracer().samples)) < 8);
    assert.equal(await page.evaluate(() => window.renderDenoisePasses), passes);
    await page.evaluate(() => window.setRenderActive(true));
    await waitForSamples(8);
    const capped = await work();
    assert.deepEqual(capped, paused, 'Resuming a pending reconstruction preserves the integral.');
    assert.equal(await page.evaluate(() => window.renderDenoisePasses), passes + 4);
    const grid = await page.evaluate(() => window.inspectPathTracer().quality.workingSize);
    await save({ ...lighting, scale: 3, samples: 16 });
    await waitForSamples(16);
    assert.deepEqual(
      await page.evaluate(() => window.inspectPathTracer().quality.workingSize),
      grid,
    );
    assert.deepEqual(
      await work(),
      { ...capped, pixels: capped.pixels + grid[0] * grid[1] * 8 },
      'Scale limits with the same capped grid continue from the previous integral.',
    );
    const beforeResize = await work();
    const resized = { ...lighting, scale: 1 };
    await save(resized);
    await waitForSamples(8);
    const [w, h] = await page.evaluate(() => window.inspectPathTracer().quality.workingSize);
    assert.deepEqual([w, h], [906, 747]);
    assert.deepEqual(
      await work(),
      {
        ...beforeResize,
        pixels: beforeResize.pixels + w * h * 8,
        guides: beforeResize.guides + 1,
      },
      'Changing resolution retraces every pixel and retains the scene upload.',
    );
    const beforeRotation = await work();
    const rotated = { ...resized, rotation: 180 };
    await save(rotated);
    await page.waitForFunction(
      (previous) =>
        window.modelGPUProbe.stats.submits['Assembly shadow'] > previous &&
        document.querySelector('.pcb-model-canvas')?.dataset.renderSamples === '8',
      beforeRotation.shadows,
    );
    const beforeDark = await work();
    assert.deepEqual(
      beforeDark,
      {
        ...beforeRotation,
        pixels: beforeRotation.pixels + w * h * 8,
        shadows: beforeRotation.shadows + 1,
      },
      'Light rotation refreshes shadows and radiance without tracing new surface guides.',
    );
    await save({ ...rotated, samples: 1024 });
    await page.waitForFunction(() => window.inspectPathTracer().quality.samples === 1024);
    await beginImportExport();
    await save({ ...rotated, key: 0, fill: 0, rim: 0, environment: 0, background: '#000000' });
    assert.match(
      (await page.evaluate(() => window.importRenderExport)).error ?? '',
      /changed or was stopped/,
      'Changing settings cancels a pending export even when the studio is retained.',
    );
    await page.waitForFunction(
      () =>
        window.inspectPathTracer().quality.samples === 8 &&
        document.querySelector('.pcb-model-canvas')?.dataset.renderSamples === '8',
    );
    const dark = await work();
    assert.equal(dark.uploads, beforeDark.uploads);
    assert.equal(dark.shadows, beforeDark.shadows);
    assert.equal(dark.guides, beforeDark.guides);
    assert.ok(
      await page.evaluate(async () => {
        const image = new Float32Array(await window.modelGPUProbe.read('Assembly HDR'));
        return image.every((channel, i) => i % 4 === 3 || channel === 0);
      }),
      'Switching off every light leaves no stale radiance in the non-emissive fixture.',
    );
  }
  await button.click();
  await page.evaluate(() => window.setRenderMounted(false));
  await canvasHost.waitFor({ state: 'detached' });
  const graphics = await verifyGraphicsContexts(page);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    consoleErrors,
    [],
    'Studio shaders and browser resources produce no console errors.',
  );
  assert.deepEqual(deprecationWarnings, [], 'Render avoids deprecated Clock and Source APIs.');
  await writeFile(
    `${outputDirectory}/summary.json`,
    JSON.stringify(
      {
        changedPixels,
        coloredPixels,
        redPixels,
        bluePixels,
        completedSamples,
        renderElapsedMs,
        samplingElapsedMs,
        preparationElapsedMs,
        preparationPhases,
        startedWorkers,
        accumulationStats,
        deviceStats,
        graphics,
        samplingWork,
        quality,
        floorNoise,
        surfaceNoise,
        edgeContrast,
        silkContrast,
        maskMaterials,
        pendingExportCancelled,
        exportedWidth: studio.info.width,
        exportedHeight: studio.info.height,
        commits: restored.commits,
        releasedMemory,
      },
      null,
      2,
    ) + '\n',
  );
  if (!lifecycleOnly) {
    assert.equal(accumulationStats?.length, 2, 'Read back the first and completed GPU samples.');
    assert.ok(
      accumulationStats[1].variance < accumulationStats[0].variance * 0.25,
      'Actual GPU accumulation must reduce floor variance, not only advance its sample counter.',
    );
    assert.ok(floorNoise < 0.35, 'The denoised image must suppress visible floor speckle.');
    for (const name of ['metalSide', 'transparentTop']) {
      for (const [index, limit] of [0.35, 0.4, 0.5].entries())
        assert.ok(
          surfaceNoise[name][index].meanAbsolute < limit,
          `${name} suppresses grain and mottling at ${surfaceNoise[name][index].radiusCssPx} CSS pixels.`,
        );
    }
    for (const [index, limit] of [0.2, 0.35, 0.45].entries())
      assert.ok(
        surfaceNoise.pcb[index].meanAbsolute < limit,
        'PCB shading retains a clean surface.',
      );
    assert.ok(
      farContrast / edgeCount > 200,
      'Both sides of the authored colour edge remain distinct.',
    );
    assert.ok(edgeContrast > 0.85, 'Denoising retains the sharp red/blue material boundary.');
  }
  console.log(
    'Model Render browser check passed: denoised GPU convergence, authored face colours, cleared completion status, retained view/native data and toggle-off/unmount.',
  );
} finally {
  await browser.close();
}
