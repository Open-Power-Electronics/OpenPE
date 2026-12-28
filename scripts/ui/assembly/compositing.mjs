import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { BoxGeometry } from 'three';
import { tsImport } from 'tsx/esm/api';
import { createCheckOutput } from '../../test-support/output.mjs';

// Real PCBModelPreview/Three rendering with a small fixed STEP observation.
// No Electron, project destinations, providers, downloads or solvers run.
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const geometry = new BoxGeometry(14, 18, 1);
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

function fixture(side, orthographic) {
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
  ];
  const netId = randomUUID();
  board.nets = [{ id: netId, name: 'GND' }];
  for (const layer of ['F.Cu', 'B.Cu'])
    board.tracks.push({
      id: randomUUID(),
      netId,
      layer,
      width: 2,
      start: { x: 4, y: 15 },
      end: { x: 36, y: 15 },
    });
  for (const layer of ['F.SilkS', 'B.SilkS']) {
    for (const x of [11, 29])
      board.graphics.push({
        id: randomUUID(),
        kind: 'text',
        layer,
        width: 0.15,
        start: { x, y: 13 },
        end: { x, y: 13 },
        text: { value: 'PCB', rotation: 0, size: { x: 2.5, y: 2.5 }, thickness: 0.15 },
      });
  }
  board.footprints = [
    {
      id: randomUUID(),
      symbolId: null,
      libraryId: 'Fixture:Transparent',
      reference: 'J1',
      value: 'Cover',
      x: 11,
      y: 15,
      rotation: 0,
      side,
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
  ];
  const z = side === 'front' ? 1 : -1;
  return {
    board,
    modelCad: {
      version: 1,
      objects: [
        {
          id: randomUUID(),
          name: 'CAD cover',
          kind: 'box',
          position: { x: 29, y: 15, z: z * 8 },
          rotation: { x: 0, y: 0, z: 0 },
          size: { x: 14, y: 18, z: 1 },
          material: 'pmma',
          opacity: 0.45,
          holes: [],
        },
      ],
    },
    view: {
      boardId: board.id,
      position: orthographic ? [20, -15, z * 100] : [56, -52, z * 85],
      target: [20, -15, 0],
      up: [0, 1, 0],
      zoom: 1,
      extent: 58,
      orthographic,
      modelsVisible: true,
      boardDisplay: {
        substrate: true,
        tracks: true,
        pads: true,
        vias: true,
        zones: true,
        mask: true,
        silkscreen: true,
      },
    },
  };
}

const outputDirectory = process.env.OPENPE_SCREENSHOT_DIR || (await createCheckOutput(import.meta.url));
const bundle = await build({
  stdin: {
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';
import Preview from'./components/assembly/PCBModelPreview';
import {Scene, OrthographicCamera, Mesh, MeshBasicMaterial, PlaneGeometry} from 'three';
window.meshFixture = {Scene, OrthographicCamera, Mesh, MeshBasicMaterial, PlaneGeometry};
import {createCapabilityHost} from './api/capabilities';
function Harness(){const[value,setValue]=useState(window.initialFixture);window.setCompositingFixture=setValue;
const [host]=useState(createCapabilityHost);
return <div style={{height:'100vh'}}><Preview key={value.board.id} board={value.board} modelCad={value.modelCad}
viewState={{current:value.view}} capabilityHost={host} sidebarVisible={false}/></div>}
createRoot(document.getElementById('root')).render(<Harness/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: outputDirectory,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'undefined' },
  plugins: [
    {
      name: 'inspect-real-model-compositing',
      setup(plugin) {
        // Retain multisampled colour and depth for the two-pass reference.
        // The ordinary draw still clears everything at the start of its pass.
        plugin.onLoad({ filter: /[\\/]model-gpu-raster\.ts$/ }, async ({ path: filename }) => {
          let source = await readFile(filename, 'utf8');
          for (const [marker, code] of [
            ["loadOp: 'clear'", "loadOp: window.keepBoardPass?'load':'clear'"],
            ["depthLoadOp: 'clear'", "depthLoadOp: window.keepBoardPass?'load':'clear'"],
            ["storeOp: shadow ? 'store' : 'discard'", "storeOp: 'store'"],
            ["depthStoreOp: shadow ? 'store' : 'discard'", "depthStoreOp: 'store'"],
          ]) {
            assert.ok(source.includes(marker));
            source = source.replace(marker, code);
          }
          return { loader: 'ts', resolveDir: path.dirname(filename), contents: source };
        });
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
                '\n      window.inspectCompositing=()=>({renderer,scene,camera:displayCamera(),groundGroup,group,components,cadGroup,previewGroup,board});',
            ),
          };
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
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  await page.addInitScript(observeGraphicsContexts);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const initial = fixture('front', true);
  await page.addInitScript((value) => {
    window.initialFixture = value;
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
  }, initial);
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/libraries/footprints')
      return route.fulfill({
        json: {
          footprint: ['footprint', '"Fixture"', ['model', '"Fixture.step"']],
          models: [{ path: 'Fixture.step' }],
        },
      });
    if (url.pathname === '/api/library-model') return route.fulfill({ json: parsedModel });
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
  const evidence = [];
  for (const side of ['front', 'back'])
    for (const orthographic of [true, false]) {
      const value = side === 'front' && orthographic ? initial : fixture(side, orthographic);
      if (value !== initial)
        await page.evaluate((next) => window.setCompositingFixture(next), value);
      await page.waitForFunction(
        (id) => {
          const state = window.inspectCompositing?.();
          return (
            state?.board.id === id &&
            state.components.children.some((object) => object.isGroup) &&
            document.querySelector('[data-model-import="ready"]')
          );
        },
        value.board.id,
        { timeout: 30000 },
      );
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const result = await page.evaluate(() => {
        const {
          renderer,
          scene,
          camera,
          groundGroup,
          group,
          components,
          cadGroup,
          previewGroup,
          board,
        } = window.inspectCompositing();
        const assembly = [components, cadGroup, previewGroup];
        const layers = [];
        for (const root of assembly)
          root.traverse((object) => {
            if (object.isGroup) layers.push([object, object.renderOrder]);
          });
        const visibility = group.children.map((object) => [object, object.visible]);
        const copy = document.createElement('canvas');
        copy.width = renderer.domElement.width;
        copy.height = renderer.domElement.height;
        const context = copy.getContext('2d', { willReadFrequently: true }),
          width = renderer.domElement.width,
          height = renderer.domElement.height;
        const read = () => {
          context.clearRect(0, 0, width, height);
          context.drawImage(renderer.domElement, 0, 0);
          return context.getImageData(0, 0, width, height).data;
        };
        camera.updateMatrixWorld(true);
        renderer.render(scene, camera);
        const actual = read();
        // Independent painter reference: complete board surfaces first, followed
        // by the actual assembly using the retained board depth buffer.
        for (const root of assembly) root.visible = false;
        renderer.render(scene, camera);
        for (const [object] of visibility) object.visible = assembly.includes(object);
        // The translucent reference plane is a sibling of the board. It
        // already contributed to the first pass and must be drawn only once.
        const groundVisible = groundGroup.visible;
        groundGroup.visible = false;
        window.keepBoardPass = true;
        renderer.render(scene, camera);
        window.keepBoardPass = false;
        groundGroup.visible = groundVisible;
        const expected = read();
        for (const [object, visible] of visibility) object.visible = visible;
        // Fault injection reproduces the previous inherited Group order (0),
        // including nested placed/template Groups, without changing native data.
        for (const [object] of layers) object.renderOrder = 0;
        renderer.render(scene, camera);
        const legacy = read();
        for (const [object, order] of layers) object.renderOrder = order;
        renderer.render(scene, camera);
        let actualError = 0,
          legacyError = 0,
          changed = 0,
          samples = 0;
        // Interior board pixels exclude anti-aliased outer/silhouette edges.
        for (let y = 18; y < height - 18; y++)
          for (let x = 18; x < width - 18; x++) {
            const index = (y * width + x) * 4;
            const error = Math.max(
              ...[0, 1, 2].map((channel) =>
                Math.abs(legacy[index + channel] - expected[index + channel]),
              ),
            );
            if (error <= 8) continue;
            legacyError = Math.max(legacyError, error);
            actualError = Math.max(
              actualError,
              ...[0, 1, 2].map((channel) =>
                Math.abs(actual[index + channel] - expected[index + channel]),
              ),
            );
            changed++;
            samples++;
          }
        const opacity = [];
        for (const root of [components, cadGroup])
          root.traverse((object) => {
            if (object.isMesh && !object.userData.estimated)
              for (const material of Array.isArray(object.material)
                ? object.material
                : [object.material])
                opacity.push(material.opacity);
          });
        return {
          backend: renderer.kind,
          actualError,
          legacyError,
          changed,
          samples,
          opacity,
          orders: layers.map(([, order]) => order),
          pcb: JSON.stringify(board),
        };
      });
      assert.equal(result.backend, 'webgpu');
      const label = `${side}-${orthographic ? 'orthographic' : 'perspective'}`;
      assert.ok(
        result.legacyError > 8 && result.changed > 100,
        `${label}: old ordering visibly overpaints transparent covers`,
      );
      assert.ok(
        result.actualError <= 2,
        `${label}: assembly matches independently layered board/cover rendering (${result.actualError})`,
      );
      assert.ok(
        result.orders.every((order) => order === 3),
        `${label}: nested assembly groups retain one shared depth-sorted layer`,
      );
      assert.ok(
        result.opacity.length && result.opacity.every((opacity) => opacity === 0.45),
        `${label}: native cover opacity is retained`,
      );
      assert.equal(
        result.pcb,
        JSON.stringify(value.board),
        `${label}: rendering does not edit board geometry`,
      );
      delete result.pcb;
      evidence.push({ label, ...result });
      await page
        .locator('.pcb-model-canvas')
        .screenshot({ path: path.join(outputDirectory, label + '.png') });
    }
  // Compare ordered instances with separate GPU buffers for the same meshes.
  const instances = await page.evaluate(() => {
    const { Scene, OrthographicCamera, Mesh, MeshBasicMaterial, PlaneGeometry } = window.meshFixture;
    const { renderer } = window.inspectCompositing();
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 3;
    const copy = document.createElement('canvas');
    copy.width = renderer.domElement.width;
    copy.height = renderer.domElement.height;
    const ctx = copy.getContext('2d', { willReadFrequently: true });
    const sample = (scene) => {
      renderer.render(scene, camera);
      ctx.clearRect(0, 0, copy.width, copy.height);
      ctx.drawImage(renderer.domElement, 0, 0);
      return {
        ...renderer.info.render,
        pixels: ctx.getImageData(0, 0, copy.width, copy.height).data,
      };
    };
    const plane = new PlaneGeometry(0.7, 0.9);
    return [plane, plane.toNonIndexed()].map((shape) => {
      const scene = new Scene();
      const red = new MeshBasicMaterial({ color: 0xe11122 });
      const green = new MeshBasicMaterial({ color: 0x11dd22 });
      const glass = new MeshBasicMaterial({ color: 0x3377dd, transparent: true, opacity: 0.5 });
      const amber = new MeshBasicMaterial({ color: 0xdd8822, transparent: true, opacity: 0.5 });
      const surfaces = [red, red, green, glass, amber].map((material, i) => {
        const mesh = new Mesh(shape, material);
        mesh.position.set((i % 3 - 1) * 0.42, i < 3 ? 0 : 0.2, i * 0.1);
        scene.add(mesh);
        return mesh;
      });
      const grouped = sample(scene);
      for (const mesh of surfaces) mesh.geometry = shape.clone();
      const reference = sample(scene);
      for (const mesh of surfaces) mesh.geometry.dispose();
      shape.dispose();
      for (const material of [red, green, glass, amber]) material.dispose();
      return {
        calls: [grouped.calls, reference.calls],
        triangles: [grouped.triangles, reference.triangles],
        visible: grouped.pixels.some((v) => v !== 0),
        samePixels: grouped.pixels.every((v, i) => v === reference.pixels[i]),
      };
    });
  });
  for (const result of instances)
    assert.deepEqual(result, {
      calls: [2, 5],
      triangles: [10, 10],
      visible: true,
      samePixels: true,
    });
  console.log('Graphics', await verifyGraphicsContexts(page));
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(outputDirectory, 'summary.json'),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.log(
    'Model compositing UI passed: actual native-opacity component/CAD covers match independent board-first rendering from front/back in both projections; previous ordering visibly fails.',
  );
} finally {
  await browser.close();
}
