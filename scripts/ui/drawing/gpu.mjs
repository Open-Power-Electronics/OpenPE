import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
// Run only with explicit graphical-test approval. No desktop service, provider,
// user data or external requests. The two real editors share these pixel probes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { difference, drawingPixels } from '../../test-support/drawing-pixels.mjs';
import { tsImport } from 'tsx/esm/api';
import { readExampleProject } from '../../test-support/project-source.mjs';
import { runCanvasAction } from '../../test-support/canvas-menu.mjs';

const { emptyCircuit, createPart } = await tsImport('../../../lib/circuit.ts', import.meta.url);
const { defaultSchematicLayers } = await tsImport(
  '../../../lib/schematic/layers.ts',
  import.meta.url,
);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);
const { labelEm } = await tsImport('../../../components/drawing/labels.ts', import.meta.url);
const doc = emptyCircuit();
for (const [index, kind] of ['R', 'C', 'L', 'D', 'NMOS', 'GND'].entries()) {
  const part = createPart(doc, kind, 6 + index * 8, 8);
  if (index === 1) part.rotation = 90;
  if (index === 4) part.mirror = 'y';
  doc.parts.push(part);
}
doc.wires = [
  { id: 'horizontal', a: { x: 4, y: 18 }, b: { x: 42, y: 18 } },
  { id: 'branch', a: { x: 23, y: 18 }, b: { x: 23, y: 24 } },
];
doc.junctions.push({ id: 'join', x: 23, y: 18 });

const board = createEmptyPCB();
const rect = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const edge = rect(0, 0, 48, 30);
board.graphics = edge.map((start, i) => ({
  id: 'outline-' + i,
  layer: 'Edge.Cuts',
  width: 0.1,
  start,
  end: edge[(i + 1) % 4],
}));
board.graphics.push({
  id: 'mirrored-caption',
  kind: 'text',
  layer: 'F.SilkS',
  start: { x: 30, y: 4 },
  end: { x: 30, y: 4 },
  width: 0,
  text: {
    value: 'R3\n2k2',
    rotation: 30,
    size: { x: 0.9, y: 1.2 },
    thickness: 0.1,
    lineSpacing: 1.4,
    justify: ['mirror'],
  },
});
board.nets = [{ id: 'n', name: 'N' }];
board.tracks = [
  {
    id: 'front',
    layer: 'F.Cu',
    start: { x: 4, y: 18 },
    end: { x: 42, y: 18 },
    width: 1,
    netId: 'n',
  },
  {
    id: 'back',
    layer: 'B.Cu',
    start: { x: 10, y: 15 },
    end: { x: 10, y: 26 },
    width: 1,
    netId: 'n',
  },
];
board.arcTracks = [
  {
    id: 'arc',
    layer: 'B.Cu',
    start: { x: 14, y: 25 },
    mid: { x: 18, y: 21 },
    end: { x: 22, y: 25 },
    width: 0.6,
    netId: 'n',
  },
  {
    id: 'major-arc',
    layer: 'B.Cu',
    start: { x: 43, y: 9 },
    mid: { x: 46, y: 12 },
    end: { x: 40, y: 12 },
    width: 0.4,
    netId: 'n',
  },
  {
    id: 'shallow-arc',
    layer: 'B.Cu',
    start: { x: 16, y: 2 },
    mid: { x: 24, y: 2.5 },
    end: { x: 32, y: 2 },
    width: 0.2,
    netId: 'n',
  },
];
board.footprints = [
  {
    id: 'part',
    libraryId: 'Test:Layers',
    symbolId: null,
    reference: 'P1',
    side: 'front',
    x: 8,
    y: 8,
    rotation: 0,
    graphics: [
      { id: 'silk', layer: 'F.SilkS', start: { x: -2, y: -3 }, end: { x: 6, y: -3 }, width: 0.35 },
      {
        id: 'ring',
        kind: 'circle',
        layer: 'F.SilkS',
        start: { x: 0, y: 0 },
        end: { x: 2.4, y: 0 },
        width: 0.2,
      },
      {
        id: 'arc-body',
        kind: 'arc',
        layer: 'F.Fab',
        start: { x: 4, y: 0 },
        mid: { x: 5, y: -1 },
        end: { x: 6, y: 0 },
        width: 0.25,
      },
      {
        id: 'body',
        kind: 'polygon',
        layer: 'F.Fab',
        start: { x: 0, y: 3 },
        points: [{ x: 1, y: 4 }],
        end: { x: 2, y: 3 },
        width: 0.1,
        fill: true,
      },
      {
        id: 'dashed',
        layer: 'F.Fab',
        start: { x: 1, y: 3 },
        end: { x: 12, y: 3 },
        width: 0.2,
        stroke: 'dash',
      },
    ],
    pads: ['rect', 'oval', 'roundrect', 'circle'].map((shape, index) => ({
      id: 'pad-' + index,
      number: String(index + 1),
      x: index * 9,
      y: 0,
      rotation: index * 15,
      type: index === 3 ? 'thru_hole' : 'smd',
      shape,
      size: { x: 4, y: index === 3 ? 4 : 2.5 },
      netId: 'n',
      layers: [index === 3 ? '*.Cu' : 'F.Cu'],
      ...(index === 2 ? { roundrectRatio: 0.25 } : {}),
      ...(index === 3 ? { drill: 1 } : {}),
    })),
  },
];
board.vias = [{ id: 'via', x: 42, y: 18, diameter: 2.5, drill: 1, netId: 'n' }];
const outline = rect(25, 21, 18, 6);
const hole = rect(30, 23, 5, 2);
board.zones = [
  {
    id: 'zone',
    layer: 'F.Cu',
    netId: 'n',
    outline,
    clearance: 0.2,
    minThickness: 0.1,
    thermalGap: 0.2,
    thermalBridge: 0.2,
    filledPolygons: [{ points: [outline[0], ...hole.slice().reverse(), hole[3], ...outline] }],
  },
];

// Oversized retained copper deliberately exercises the board and zone clips.
// The mask must expose the same gap and cutouts as the SVG reference.
const cutout = rect(10, 19, 3, 3);
const maskBoard = {
  ...createEmptyPCB(),
  graphics: [
    ...board.graphics,
    ...cutout.map((start, i) => ({
      id: 'cut-' + i,
      layer: 'Edge.Cuts',
      width: 0.1,
      start,
      end: cutout[(i + 1) % 4],
    })),
  ],
  nets: [...board.nets, { id: 'pour', name: 'Pour' }],
  tracks: [{ ...board.tracks[0], start: { x: 4, y: 6 }, end: { x: 44, y: 6 } }],
  zones: [
    {
      ...board.zones[0],
      netId: 'pour',
      outline: rect(8, 10, 32, 14),
      holes: [rect(27, 19, 3, 3)],
      clearance: 0.9,
      filledPolygons: [{ points: rect(6, 7, 36, 19) }],
    },
  ],
};

const bundle = await build({
  stdin: {
    contents: `import React,{useState,useRef} from 'react';
      import {createRoot} from 'react-dom/client';
      import Canvas from './components/schematic/Canvas';
      import LayoutEditor from './components/layout/LayoutEditor';
      import {captureLayoutPNG,captureSchematicPNG} from './lib/drawing-export';
      import {captureAnnotationImage} from './components/drawing/annotation-screenshot';
      import {flushLayoutCamera} from './lib/layout-camera-presentation';
      import {openWebGPU} from './components/drawing/backend';
      import {drawingCamera,instanceFloats} from './components/drawing/geometry';
      import {artworkPlanes} from './components/drawing/artwork';
      window.vectorProbe={openWebGPU,drawingCamera,instanceFloats,artworkPlanes};
      window.flushMotion=flushLayoutCamera;
      const {doc, board, layers, layout} = window.fixture;
      const empty=[];
      function Fixture(){
        const [active,setActive]=useState(true),[selection,setSelection]=useState([]),
          [tool,setTool]=useState('select'),[grid,setGrid]=useState(false);
        const context=useRef(null);
        window.selection=()=>layout?context.current?.selection.map(({id})=>id):selection;
        window.setActive=setActive;
        window.setGrid=setGrid;
        window.capture=async()=>{
          const svg=document.querySelector('.canvas-wrap>svg');
          const image=layout?await captureLayoutPNG(svg,{minX:0,minY:0,maxX:48,maxY:30})
            :await captureSchematicPNG(svg);
          const annotation=await captureAnnotationImage(svg,[layout?'front':'horizontal']);
          return [image.dataUrl,annotation.dataUrl];
        };
        const shared={active, grid, gridSpacing:1.27, annotations:empty, annotationSessionId:'test',
          onAnnotationsChange:()=>{}, onCommit:()=>{window.commits++;return false;}};
        return layout?<LayoutEditor {...shared} agentContextRef={context} board={board} schematic={doc}/>:
          <Canvas {...shared} leftButtonDrag="drag-any" doc={doc} selection={selection} onSelection={setSelection}
            onSelect={id=>setSelection(id?[id]:[])} tool={tool} setTool={setTool} kind="R" fitKey={0}
            initialViewport={{view:{x:0,y:0,width:52},ratio:2/3,canvasWidth:960,zoomBaseWidth:960}}
            onPosition={()=>{}} layers={layers}/>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results',
  platform: 'browser',
  jsx: 'automatic',
  define: {
    'process.env.NODE_ENV': '"production"',
    'import.meta.url': '"http://localhost/test.js"',
  },
});
const styles = await Promise.all(
  ['globals', 'workspace', 'layout-editor'].map((name) => readFile('app/' + name + '.css', 'utf8')),
);
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});

async function frame(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

// Exercise the live pose and a capture in the same task, before the idle
// rebase could accidentally make a stale native camera look correct.
async function checkSheetZoom(canvas) {
  const result = await canvas.evaluate(async (svg) => {
    const host = svg.parentElement;
    const before = svg.getAttribute('viewBox');
    const bounds = svg.getBoundingClientRect();
    const style = svg.getAttribute('style');
    const hostStyle = host.getAttribute('style');
    const anchors = [];
    for (const [x, y, deltaY] of [
      [0.27, 0.62, -100],
      [0.71, 0.14, 100],
      [0.64, 0.74, 100],
    ]) {
      const clientX = Math.floor(bounds.x + x * bounds.width);
      const clientY = Math.floor(bounds.y + y * bounds.height);
      const world = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
      svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX, clientY, deltaY }));
      const mapped = world.matrixTransform(svg.getScreenCTM());
      anchors.push(Math.hypot(mapped.x - clientX, mapped.y - clientY));
    }
    const transient = svg.getAttribute('data-layout-camera-view');
    const held = svg.getAttribute('viewBox');
    const pending = window.capture();
    const native = svg.getAttribute('viewBox');
    const released = !svg.hasAttribute('data-layout-camera-view');
    const restored =
      style === svg.getAttribute('style') && hostStyle === host.getAttribute('style');
    const captured = await pending;
    const settled = await window.capture();
    return {
      before,
      held,
      transient,
      native,
      anchors,
      released,
      restored,
      styles: [style, svg.getAttribute('style'), hostStyle, host.getAttribute('style')],
      sameImages: captured.every((data, i) => data === settled[i]),
    };
  });
  assert.ok(result.transient && result.transient !== result.before);
  assert.equal(result.held, result.before);
  assert.equal(result.native, result.transient);
  assert.ok(
    result.anchors.every((error) => error < 0.01),
    JSON.stringify(result),
  );
  assert.ok(result.released && result.restored && result.sameImages, JSON.stringify(result));
}

// Compare the ordered hits on the actual SVG elements, including overlapping
// copper, a cutout, rotated pads and their transparent bodies.
function layoutHits(svg) {
  const matrix = svg.getScreenCTM();
  const sample = (x, y, transform = matrix) => {
    const point = new DOMPoint(x, y).matrixTransform(transform);
    const hits = [];
    for (const element of document.elementsFromPoint(point.x, point.y)) {
      if (!svg.contains(element)) continue;
      const { padId, selectionId, footprintBody } =
        element.closest('[data-pad-id],[data-selection-id],[data-footprint-body]')?.dataset ?? {};
      const id = padId ?? selectionId ?? footprintBody;
      if (id && !hits.includes(id)) hits.push(id);
    }
    return hits;
  };
  const points = [sample(10, 18), sample(42, 18), sample(26, 24), sample(32, 24)];
  for (const pad of svg.querySelectorAll('[data-pad-id]')) {
    const local = pad.getScreenCTM();
    for (const x of [-2.1, -1.9, 0, 1.9, 2.1])
      for (const y of [-1.4, -1, 0, 1, 1.4]) points.push(sample(x, y, local));
  }
  return points;
}

function installProbes(mode) {
  window.commits = 0;
  window.stats = {
    devices: 0,
    failures: [],
    uploads: 0,
    frames: 0,
    bufferBytes: 0,
    submits: 0,
    transient: [],
    planes: [],
    textures: 0,
  };
  if (mode !== 'webgpu') Object.defineProperty(navigator, 'gpu', { value: undefined });
  if (mode === 'webgpu' && window.GPUAdapter) {
    const strides = new WeakMap();
    const device = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      if (window.rejectDevice) {
        window.rejected = true;
        throw new Error('Device unavailable in test');
      }
      const current = await device.apply(this, args);
      window.stats.devices++;
      window.device = current;
      if (window.holdDevice) {
        window.holdDevice = false;
        current.lost.then(() => {
          window.staleDeviceDisposed = true;
        });
        await new Promise((resolve) => {
          window.resumeDevice = resolve;
        });
      }
      const pipeline = current.createRenderPipelineAsync.bind(current);
      current.createRenderPipelineAsync = (...args) =>
        pipeline(...args)
          .then((value) => {
            strides.set(value, args[0].vertex.buffers[0].arrayStride);
            return value;
          })
          .catch((error) => {
            window.stats.failures.push(error.message);
            throw error;
          });
      return current;
    };
    let instances, stride;
    const set = GPURenderPassEncoder.prototype.setPipeline;
    GPURenderPassEncoder.prototype.setPipeline = function (pipeline) {
      stride = strides.get(pipeline);
      return set.call(this, pipeline);
    };
    const bind = GPURenderPassEncoder.prototype.setVertexBuffer;
    GPURenderPassEncoder.prototype.setVertexBuffer = function (slot, buffer, ...args) {
      if (instances && slot === 0) instances.push({ count: buffer.size / stride, ranges: [] });
      return bind.call(this, slot, buffer, ...args);
    };
    const draw = GPURenderPassEncoder.prototype.draw;
    GPURenderPassEncoder.prototype.draw = function (...args) {
      if (instances) instances.at(-1).ranges.push([args[3] ?? 0, args[1]]);
      return draw.apply(this, args);
    };
    const texture = GPUCanvasContext.prototype.getCurrentTexture;
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      const plane = this.canvas.closest('[data-layout-camera-view] [data-vector-plane]');
      instances = plane ? [] : undefined;
      if (plane) {
        window.stats.transient.push(plane.dataset.vectorPlane);
        window.stats.planes.push(instances);
      }
      return texture.call(this);
    };
    const write = GPUQueue.prototype.writeBuffer;
    const upload = GPUQueue.prototype.writeTexture;
    GPUQueue.prototype.writeTexture = function (...args) {
      window.stats.textures++;
      return upload.apply(this, args);
    };
    const submit = GPUQueue.prototype.submit;
    GPUQueue.prototype.submit = function (...args) {
      window.stats.submits++;
      return submit.apply(this, args);
    };
    GPUQueue.prototype.writeBuffer = function (buffer, ...args) {
      const [, data, start = 0, size] = args;
      const unit = data.BYTES_PER_ELEMENT ?? 1;
      window.stats.bufferBytes += size === undefined ? data.byteLength - start * unit : size * unit;
      if (buffer.usage & GPUBufferUsage.VERTEX) window.stats.uploads++;
      if (buffer.usage & GPUBufferUsage.UNIFORM) window.stats.frames++;
      return write.call(this, buffer, ...args);
    };
  }
}

async function checkTrackMask(page, canvas, mode, dpr) {
  const toClient = async (x, y) =>
    canvas.evaluate(
      (svg, [x, y]) => {
        const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
        return { x: p.x, y: p.y };
      },
      [x, y],
    );
  const point = await toClient(20, 6);
  const backing = canvas.locator('[data-vector-plane="fill-F.Cu"] canvas');
  const initial = mode === 'svg' ? null : await backing.elementHandle({ timeout: 3000 });
  const shot = async () => drawingPixels(await canvas.screenshot());
  const resting = await shot();
  await canvas.focus();
  await page.mouse.move(point.x, point.y);
  await canvas.press('d');
  await canvas
    .locator('[data-track-drag-preview]')
    .first()
    .waitFor({ state: 'attached', timeout: 3000 });
  await frame(page);
  const move = async (y) => {
    const target = await toClient(20, y);
    await page.mouse.move(target.x, target.y);
    await frame(page);
    const middle = await canvas
      .locator('[data-layout-track-target]')
      .evaluateAll((nodes) =>
        nodes.find((n) => n.getAttribute('y1') === n.getAttribute('y2'))?.getAttribute('y1'),
      );
    assert.ok(Math.abs(Number(middle) - y) <= 1.27 / 2, JSON.stringify({ middle, y }));
    if (initial) {
      assert.equal(await backing.evaluate((n, old) => n === old, initial), true);
      assert.equal(await canvas.locator('[data-track-mask]').count(), 1);
    }
    return Number(middle);
  };
  const row = await move(15);
  const selected = await shot();
  const box = await canvas.boundingBox();
  const sample = async (x, y) => {
    const pt = await toClient(x, y);
    const i =
      3 *
      (Math.floor((pt.y - box.y) * dpr) * Math.round(box.width * dpr) +
        Math.floor((pt.x - box.x) * dpr));
    return [...selected.subarray(i, i + 3)];
  };
  const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  const clear = await sample(5, 16);
  const copper = await sample(20, 17);
  assert.ok(distance(copper, clear) > 15, JSON.stringify({ clear, copper }));
  for (const [x, y] of [
    [7, 16],
    [28, 20],
    [20, row + 1],
    [4 + (row - 6) - 0.8, row + 0.75],
  ]) {
    const actual = await sample(x, y);
    assert.ok(distance(clear, actual) < 4, JSON.stringify({ x, y, actual, clear, copper }));
  }
  assert.ok(distance(copper, await sample(11, 20)) > 15, 'The board hole must be clear.');
  const before = await page.evaluate(() => window.stats.uploads);
  await move(17);
  const uploads = (await page.evaluate(() => window.stats.uploads)) - before;
  if (initial) assert.equal(uploads, 1, 'A second pose updates track instances only.');
  await canvas.press('Escape');
  await canvas.press('Escape');
  await frame(page);
  assert.equal(await canvas.locator('[data-track-mask]').count(), 0);
  if (initial) {
    assert.equal(await backing.evaluate((n, old) => n === old, initial), true);
    await initial.dispose();
  }
  assert.equal(difference(resting, await shot()).changed, 0);
  assert.equal(await page.evaluate(() => window.commits), 0);
  return { resting, selected, exported: [] };
}

// A large display exposes SVG tiles outside the original viewport when a
// long zoom reverses. Inspect the pixels while the camera is still moving.
async function checkReverseZoom(page, canvas, steps) {
  await page.evaluate(() => window.setGrid(true));
  await frame(page);
  await canvas.press('Home');
  await frame(page);
  const clip = await canvas.evaluate((svg) => {
    const { x, y, width, height } = svg.getBoundingClientRect();
    return {
      x: Math.ceil(x),
      y: Math.ceil(y),
      width: 2 * Math.floor((width - 1) / 2),
      height: 2 * Math.floor((height - 1) / 2),
    };
  });
  const initialGrid = await canvas
    .locator('[data-vector-plane="grid"] canvas')
    .evaluate((n) => [n.width, n.height]);
  const result = await canvas.evaluate(
    async (svg, { clip, steps }) => {
      const width = Number(svg.getAttribute('viewBox').split(' ')[2]);
      const clientX = Math.round(clip.x + clip.width * 0.375);
      const clientY = Math.round(clip.y + clip.height * 0.53);
      const next = () => new Promise(requestAnimationFrame);
      const hint = () => getComputedStyle(svg).willChange;
      const timeout = window.setTimeout;
      // Leave time for the test process to capture this frame before idle.
      window.setTimeout = (fn, delay, ...args) =>
        timeout(fn, delay >= 120 && delay <= 300 ? 5000 : delay, ...args);
      try {
        let enlarged;
        const crossings = [];
        const entry = [];
        const drills = svg.querySelector('[data-vector-plane="drills"]');
        const grid = svg.querySelector('[data-vector-plane="grid"] canvas');
        const target = grid.closest('[data-vector-target]');
        const bounds = svg.parentElement.getBoundingClientRect();
        const placement = () => ['width', 'height', 'transform'].map((k) => target.getAttribute(k));
        const start = window.stats.transient.length;
        const resting = placement();
        const boundsOf = (n) =>
          ['width', 'height', 'transform', 'style'].map((k) => n.getAttribute(k));
        const mounts = [...svg.querySelectorAll('[data-vector-target]')].filter(
          (n) => n.querySelector('canvas') && n.width.baseVal.value > 0,
        );
        const beforeZoom = mounts.map(boundsOf);
        const moved = new Set();
        const padPlane = svg.querySelector('[data-vector-plane="pads-F.Cu"]');
        const large = padPlane.querySelector('[data-vector-label="4"]');
        const largeText = large.querySelector('[data-pad-label]');
        const largeBox = largeText.getBBox();
        const largeBand = {
          covered: [padPlane.hasAttribute('data-vector-band-4')],
          opacity: getComputedStyle(large).opacity,
          pointer: getComputedStyle(large).pointerEvents,
          measured: largeBox.width > 0 && largeBox.height > 0,
        };
        const caption = svg.querySelector('[data-vector-plane="captions-F.Fab"] text');
        let firstZoom;
        for (let i = 0; i < 2 * steps - 2; i++) {
          await next();
          if (i === 1)
            firstZoom = [
              getComputedStyle(caption).visibility,
              getComputedStyle(caption.closest('[data-vector-zoom]')).opacity,
            ];
          if (i === steps) {
            enlarged = hint();
            largeBand.covered.push(padPlane.hasAttribute('data-vector-band-4'));
          }
          if (i <= 3) {
            for (const [j, n] of mounts.entries()) {
              if (boundsOf(n).some((value, k) => value !== beforeZoom[j][k]))
                moved.add(n.parentElement.dataset.vectorPlane);
            }
            const targets = [...svg.querySelectorAll('canvas')];
            entry.push({
              pixels: targets.reduce((sum, c) => sum + c.width * c.height, 0),
              layers: targets
                .filter((c) => c.closest('[data-vector-plane]').dataset.vectorPlane !== 'grid')
                .map((c) => c.width + 'x' + c.height),
            });
          }
          if (i >= steps) {
            const nativeWidth = Number(svg.getAttribute('viewBox').split(' ')[2]);
            const liveWidth = Number(svg.getAttribute('data-layout-camera-view')?.split(' ')[2]);
            if (Math.abs(liveWidth - nativeWidth) < 1e-8)
              crossings.push([i, drills.dataset.vectorPainted, grid.width, grid.height]);
          }
          const deltaY = i < steps ? -50 : 50;
          svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, clientX, clientY, deltaY }));
        }
        await next();
        await next();
        const view = svg.getAttribute('data-layout-camera-view');
        largeBand.covered.push(padPlane.hasAttribute('data-vector-band-4'));
        // The large test viewport exhausts the pixel budget. The grid
        // image must span the viewport even when the SVG has shrunk past it.
        const actual = grid.getBoundingClientRect();
        const alignment = ['left', 'top', 'right', 'bottom'].map(
          (key) => actual[key] - bounds[key],
        );
        const centres = [];
        for (const hole of svg.querySelectorAll('[data-layout-drills] circle')) {
          const rect = hole.getBoundingClientRect();
          const x = Math.floor(rect.x + rect.width / 2 - clip.x);
          const y = Math.floor(rect.y + rect.height / 2 - clip.y);
          if (rect.width < 10 || x < 5 || x >= clip.width - 5 || y < 5 || y >= clip.height - 5)
            continue;
          const fill = getComputedStyle(hole).fill.match(/\d+/g).map(Number);
          centres.push({ x, y, fill });
        }
        const zoom = [...svg.querySelectorAll('[data-vector-zoom]')];
        const covered = zoom.filter((n) => n.parentElement.dataset.vectorPainted === 'webgpu');
        const opacity = (name) =>
          getComputedStyle(
            svg.querySelector('[data-vector-plane="' + name + '"] [data-vector-zoom]'),
          ).opacity;
        return {
          width,
          view,
          enlarged,
          crossings,
          entry,
          resting,
          anchored: placement(),
          moved: [...moved],
          largeBand,
          alignment,
          zoomGrid: [grid.width, grid.height],
          reduced: hint(),
          centres,
          covered: covered.map((n) => n.parentElement.dataset.vectorPlane).sort(),
          labels: covered.reduce(
            (sum, n) => sum + Number(n.parentElement.dataset.vectorLettering ?? 0),
            0,
          ),
          pixels: [...svg.querySelectorAll('canvas')].reduce(
            (sum, n) => sum + n.width * n.height,
            0,
          ),
          hiddenDrills: getComputedStyle(drills.querySelector('[data-vector-zoom]')).visibility,
          copper: ['F.Cu', 'B.Cu'].map((name) => {
            const planes = ['fill-' + name, 'outlines-' + name, name];
            const expected = planes.map((key) =>
              Number(
                svg.querySelector('[data-vector-plane="' + key + '"] [data-vector-target]').dataset
                  .instances,
              ),
            );
            const draws = window.stats.planes.filter(
              (_, i) => i >= start && window.stats.transient[i] === name,
            );
            const redundant = window.stats.transient
              .slice(start)
              .filter((key) => key === planes[0] || key === planes[1]);
            return { name, expected, draws, redundant };
          }),
          firstZoom,
          captionVisibility: getComputedStyle(caption).visibility,
          front: opacity('captions-F.Fab'),
          mirrored: opacity('captions-B.SilkS'),
        };
      } finally {
        window.setTimeout = timeout;
      }
    },
    { clip, steps },
  );
  assert.ok(result.view);
  assert.ok(Math.abs(Number(result.view.split(' ')[2]) - result.width / 1.12 ** 2) < 1e-5);
  assert.equal(result.enlarged, 'transform');
  assert.equal(result.reduced, 'auto');
  assert.equal(result.crossings.length, 1);
  assert.deepEqual(
    result.anchored,
    result.resting,
    'Keep the grid SVG placement stable during zoom.',
  );
  assert.ok(
    result.alignment.every((d) => Math.abs(d) < 0.1),
    JSON.stringify(result.alignment),
  );
  assert.deepEqual(result.moved, [], 'Entering zoom must keep every mounted SVG target in place.');
  assert.equal(result.entry.length, 4);
  assert.ok(result.entry.every((e) => e.pixels <= 24_000_000));
  const held = result.entry
    .slice(1)
    .map(
      (e) =>
        e.layers.filter((size, index) => size !== '1x1' && size === result.entry[0].layers[index])
          .length,
    );
  assert.ok(
    held[0] > held[1] && held[1] > held[2],
    'Resting layers must enter zoom over three frames.',
  );
  assert.deepEqual(
    result.crossings[0].slice(1),
    ['webgpu', ...result.zoomGrid],
    'Crossing a native camera width inside a wheel burst must keep the active attachments.',
  );
  assert.ok(result.centres.length > 10);
  assert.deepEqual(result.covered, [
    'captions-B.SilkS',
    'captions-F.Fab',
    'captions-F.SilkS',
    'drills',
    'outlines-B.Cu',
    'outlines-F.Cu',
  ]);
  assert.equal(result.labels, 205);
  assert.deepEqual(result.largeBand, {
    covered: [true, false, true],
    opacity: '0',
    pointer: 'none',
    measured: true,
  });
  for (const { name, expected, draws, redundant } of result.copper) {
    assert.ok(expected.every((n) => n > 0) && draws.length > 1, name);
    assert.deepEqual(redundant, [], 'Covered copper must share one presentation per layer.');
    for (const layers of draws) {
      assert.deepEqual(
        layers.map(({ count }) => count),
        expected,
        name + ' must bind the full fill, outline and track buffers in order.',
      );
      for (const [i, { ranges }] of layers.entries()) {
        if (expected[i] <= 512) assert.deepEqual(ranges, [[0, expected[i]]]);
        assert.ok(ranges.length > 0 && ranges.length <= 8);
        let end = 0;
        for (const [start, count] of ranges) {
          assert.ok(start >= end && count > 0 && start + count <= expected[i]);
          end = start + count;
        }
      }
    }
  }
  assert.equal(result.hiddenDrills, 'hidden');
  assert.deepEqual(result.firstZoom, ['visible', '0']);
  assert.equal(result.captionVisibility, 'hidden');
  assert.equal(result.front, '0');
  assert.equal(result.mirrored, '0');
  assert.ok(result.pixels > 0 && result.pixels <= 24_000_000);
  const pixels = await drawingPixels(await page.screenshot({ clip, scale: 'css' }));
  assert.equal(await canvas.getAttribute('data-layout-camera-view'), result.view);
  assert.equal(pixels.length, 3 * clip.width * clip.height);
  const missed = result.centres.filter(({ x, y, fill }) => {
    const i = 3 * (y * clip.width + x);
    return fill.some((channel, j) => Math.abs(channel - pixels[i + j]) > 24);
  });
  assert.deepEqual(missed, [], 'Every large native drill must remain visible during reversal.');
  // Probe the same SVG nodes at the same camera with and without the
  // temporary paint substitution. No input or camera change in between.
  const picks = await canvas.evaluate((svg, clip) => {
    const groups = [...svg.querySelectorAll('[data-vector-painted] > [data-vector-zoom]')].map(
      (n) => n.parentElement,
    );
    const targets = [
      ...svg.querySelectorAll(
        '[data-vector-painted] [data-vector-zoom] text:not([aria-hidden] *), [data-layout-body-bounds]',
      ),
    ];
    const probes = targets.flatMap((node) => {
      const r = node.getBoundingClientRect();
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      if (
        r.width < 4 ||
        r.height < 4 ||
        x <= clip.x ||
        x >= clip.x + clip.width ||
        y <= clip.y ||
        y >= clip.y + clip.height
      )
        return [];
      return [{ x, y, caption: node.nodeName === 'text' }];
    });
    const read = () =>
      probes.map(({ x, y }) =>
        document
          .elementsFromPoint(x, y)
          .map((e) => e.closest('[data-selection-id],[data-pad-id],[data-footprint-body]')?.dataset)
          .filter(Boolean)
          .map((d) => d.selectionId ?? d.padId ?? d.footprintBody),
      );
    const during = read();
    svg.removeAttribute('data-drawing-backend');
    for (const n of groups) n.removeAttribute('data-vector-painted');
    const before = read();
    for (const n of groups) n.setAttribute('data-vector-painted', 'webgpu');
    svg.setAttribute('data-drawing-backend', 'webgpu');
    return { during, before, captions: probes.filter((p) => p.caption).length };
  }, clip);
  assert.ok(picks.captions > 20 && picks.during.length > picks.captions + 10);
  assert.deepEqual(
    picks.during,
    picks.before,
    'Zoom paint must keep ordered picks on captions and bodies.',
  );
  await canvas.evaluate((svg) => window.flushMotion(svg));
  await frame(page);
  assert.equal(await canvas.getAttribute('viewBox'), result.view);
  assert.equal(await canvas.getAttribute('data-layout-camera-downscaled'), null);
  assert.equal(await canvas.getAttribute('data-layout-camera-view'), null);
  const rested = await canvas.evaluate((svg) => {
    const grid = svg.querySelector('[data-vector-plane="grid"] canvas');
    return {
      grid: [grid.width, grid.height],
      fills: [...svg.querySelectorAll('[data-vector-plane^="fill-"] canvas')].map(
        (n) => n.width > 1 && n.height > 1,
      ),
      settled: [...svg.querySelectorAll('[data-vector-target]')].every(
        (n) => !n.style.overflow && !n.querySelector('[style*="transform:"]'),
      ),
      native: [...svg.querySelectorAll('[data-vector-zoom]')].every(
        (n) =>
          !n.parentElement.hasAttribute('data-vector-painted') &&
          getComputedStyle(n).opacity === '1' &&
          getComputedStyle(n).visibility === 'visible',
      ),
      parked: [...svg.querySelectorAll('[data-vector-plane] > [data-vector-zoom]')].every((n) => {
        const c = n.parentElement.querySelector('canvas');
        return (
          !c ||
          (c.width === 1 &&
            c.height === 1 &&
            c.getBoundingClientRect().width === 0 &&
            c.closest('[data-vector-target]').width.baseVal.value > 0)
        );
      }),
    };
  });
  assert.deepEqual(rested, {
    grid: initialGrid,
    fills: [true, true],
    settled: true,
    native: true,
    parked: true,
  });
  console.log(
    'EMC reverse zoom',
    steps,
    clip,
    result.centres.length,
    'drill centres visible',
    result.covered,
    result.labels,
    'captions',
    result.pixels,
    'pixels',
  );
}

// Read the actual pipeline at a corner and across the first strip boundary.
// The subpixel view spans two whole periods per pixel.
async function checkVectorInk(page) {
  const result = await page.evaluate(async () => {
    const { openWebGPU, drawingCamera, instanceFloats, artworkPlanes } = window.vectorProbe;
    const gpu = await openWebGPU(() => {
      throw new Error('Vector probe lost its device.');
    });
    const canvas = document.createElement('canvas');
    const copy = document.createElement('canvas');
    const width = (canvas.width = copy.width = 400);
    const height = (canvas.height = copy.height = 21);
    const pixels = copy.getContext('2d', { willReadFrequently: true });
    const target = gpu.target(canvas);
    try {
      const ink = [1, 0, 0, 1];
      const batch = new gpu.Batch(() => ink);
      batch.zoneOutline(
        [
          { x: 0, y: -0.3 },
          { x: 0, y: 0 },
          { x: 510, y: 0 },
        ],
        ink,
      );
      const data = batch.finish();
      const count = data.instances.length / instanceFloats;
      target.upload(data);
      function draw(origin, instances, x, scale, mask) {
        const view = {
          x,
          y: (-height * scale) / 2,
          width: width * scale,
          height: height * scale,
        };
        target.draw(drawingCamera(view, origin, width, height, width), instances, mask);
        gpu.submit();
        pixels.clearRect(0, 0, width, height);
        pixels.drawImage(canvas, 0, 0);
      }
      function row(x, scale) {
        draw(data.origin, count, x, scale);
        const rgba = pixels.getImageData(0, 10, width, 1).data;
        return Array.from({ length: width }, (_, i) => rgba[4 * i + 3]);
      }
      function frame(roundedRectRadius) {
        const artwork = new gpu.Batch(() => ink);
        const outline = {
          id: 'frame',
          layer: 'F.SilkS',
          kind: 'polygon',
          width: 0.2,
          roundedRectRadius,
          start: { x: 1.5, y: 0.7 },
          points: [
            { x: -1.5, y: 0.7 },
            { x: -1.5, y: -0.7 },
          ],
          end: { x: 1.5, y: -0.7 },
        };
        const paint = artworkPlanes(
          [],
          [outline],
          { footprints: true, 'F.SilkS': true },
          new Set(),
        );
        paint.get('art-F.SilkS')(artwork);
        const box = artwork.finish();
        const instances = box.instances.length / instanceFloats;
        target.upload(box);
        draw(box.origin, instances, -2.05, 0.1);
        const alpha = (x, y) => pixels.getImageData(x, y, 1, 1).data[3];
        // Centre, side, top, both outer corners and one rounded arc.
        return [
          instances,
          alpha(20, 10),
          alpha(5, 10),
          alpha(20, 3),
          alpha(5, 3),
          alpha(35, 17),
          alpha(6, 4),
        ];
      }
      const uploads = [];
      const uniformBytes = [];
      function compareClippedFill(singleColor) {
        const referenceBatch = new gpu.Batch(() => ink);
        const runs = [1, 2].map((slot) => ({
          slot,
          key: {},
          contours: [],
          ink: [singleColor ? 0.25 : slot - 1, 0.5, 1, 0.75],
        }));
        for (let i = 0; i < 2049; i++) {
          const x = i === 2048 ? 0.2 : (i - 1024) * 0.25;
          const run = runs[i < 1024 ? 0 : 1];
          const triangle = new Float64Array([x, -1, x + 0.5, 0, x, 1]);
          run.contours.push(triangle);
          referenceBatch.triangles(triangle, run.ink, run.slot);
        }
        const fill = new gpu.Batch(() => ink);
        fill.fills(runs);
        const layer = fill.finish();
        if (layer.instances.byteLength !== 2049 * 28 || layer.fill?.uniform !== singleColor)
          return false;
        const edge = (x, y, u, v) => [
          x - layer.origin.x,
          y - layer.origin.y,
          u - layer.origin.x,
          v - layer.origin.y,
        ];
        const square = (r) => [
          ...edge(-r, -r, r, -r),
          ...edge(r, -r, r, r),
          ...edge(r, r, -r, r),
          ...edge(-r, r, -r, -r),
        ];
        const mask = new Float32Array([
          2,
          3,
          7,
          0,
          7,
          11,
          13,
          0,
          7,
          11,
          13,
          0,
          ...square(3),
          ...square(1),
          ...edge(0, -1, 0, 1),
          0.125,
          0,
          0,
          0,
        ]);
        const sample = (packet) => {
          target.upload(packet);
          return [undefined, mask, undefined].map((preview) => {
            draw(layer.origin, 2049, -2, 0.01, preview);
            return pixels.getImageData(0, 0, width, height).data;
          });
        };
        // Force the full mixed-shape pipeline as the independent reference.
        const reference = sample({
          ...referenceBatch.finish(),
          bounds: undefined,
          verticesPerInstance: 4,
        });
        const visible = sample(layer);
        const same = (a, b) => a.every((n, i) => n === b[i]);
        const replay = (x, preview) => {
          const before = window.stats.bufferBytes;
          draw(layer.origin, 2049, x, 0.01, preview);
          uniformBytes.push(window.stats.bufferBytes - before);
          return pixels.getImageData(0, 0, width, height).data;
        };
        draw(layer.origin, 2049, -2, 0.01, mask);
        if (!same(visible[1], replay(-2, mask.slice()))) return false;
        mask[mask.length - 4] = 0.35;
        if (same(visible[1], replay(-2, mask))) return false;
        replay(-1.75, mask);
        if (!same(visible[0], replay(-2, undefined))) return false;
        const selected = new gpu.Batch(() => ink, undefined, target.previous);
        selected.fills([runs[0], { ...runs[1], ink: [0.75, 0.25, 0.5, 1] }]);
        const recolored = selected.finish();
        if (recolored.instances !== layer.instances) return false;
        // Observe the synchronous upload only. Camera and preview writes
        // during draw are independent of a palette change.
        const before = window.stats.bufferBytes;
        const { uploads: vertices, frames } = window.stats;
        if (!target.upload(recolored)) return false;
        uploads.push({
          vertexWrites: window.stats.uploads - vertices,
          uniformWrites: window.stats.frames - frames,
          bytes: window.stats.bufferBytes - before,
        });
        draw(layer.origin, 2049, -2, 0.01);
        return (
          !same(visible[0], pixels.getImageData(0, 0, width, height).data) &&
          reference[1].some(Boolean) &&
          !same(reference[0], reference[1]) &&
          same(reference[0], reference[2]) &&
          reference.every((image, i) => same(image, visible[i]))
        );
      }
      return {
        count,
        sections: [row(0, 0.01), row(215, 0.01)],
        subpixel: row(0, 1.7),
        square: frame(),
        rounded: frame(0.4),
        clipped: compareClippedFill(true) && compareClippedFill(false),
        uploads,
        uniformBytes,
      };
    } finally {
      target.dispose();
      gpu.dispose();
    }
  });
  const { count, sections, subpixel, square, rounded, clipped, uploads } = result;
  assert.equal(count, 4);
  assert.ok(clipped, 'Clipped triangles must match the complete reference image byte for byte.');
  // Replay, one changed blocker radius, horizontal pan and pan back with mask reset.
  assert.deepEqual(result.uniformBytes, [0, 4, 4, 20, 0, 4, 4, 20]);
  assert.deepEqual(uploads, [
    { vertexWrites: 0, uniformWrites: 1, bytes: 16 },
    { vertexWrites: 0, uniformWrites: 1, bytes: 16 },
  ]);
  console.log('Copper highlight uploads for solid and mixed layers', uploads);
  assert.deepEqual(square.slice(0, 6), [1, 0, 255, 255, 255, 255]);
  assert.deepEqual(rounded, [1, 0, 255, 255, 0, 0, 255]);
  for (const [section, start] of [
    [sections[0], 0],
    [sections[1], 215],
  ]) {
    for (let i = 5; i < section.length; i++) {
      const phase = (start + (i + 0.5) / 100 + 0.3) % 0.85;
      assert.ok(
        Math.abs(section[i] - (phase < 0.5 ? 255 : 0)) <= 2,
        `Dash at ${start} mm + ${i} px`,
      );
    }
  }
  const average = 255 * (0.5 / 0.85) * (0.08 / 1.7);
  assert.ok(subpixel.slice(1, 299).every((a) => Math.abs(a - average) <= 1));
  assert.ok(subpixel.slice(301).every((a) => a === 0));
}

async function check(editor, mode, dpr, example) {
  const page = await browser.newPage({
    viewport: example ? { width: 1748, height: 1255 } : { width: 960, height: 640 },
    deviceScaleFactor: dpr,
  });
  const density = dpr * dpr;
  const layout = editor !== 'schematic';
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error')
      console.error(message.text(), message.location().url.slice(0, 100));
  });
  try {
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url === 'http://localhost/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><div id="root"></div>',
        });
      if (url === 'http://localhost/cursors/resize-horizontal.svg')
        return route.fulfill({
          path: 'public/cursors/resize-horizontal.svg',
          contentType: 'image/svg+xml',
        });
      return route.abort();
    });
    await page.addInitScript(observeGraphicsContexts);
    await page.addInitScript(installProbes, mode);
    await page.goto('http://localhost');
    await page.evaluate((fixture) => (window.fixture = fixture), {
      doc: example?.schematic ?? doc,
      board: example?.pcb ?? (editor === 'mask' ? maskBoard : board),
      layout,
      layers: defaultSchematicLayers,
    });
    for (const content of styles) await page.addStyleTag({ content });
    for (const file of bundle.outputFiles)
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    await page.addStyleTag({ content: 'html,body,#root,.layout-editor{height:100%;margin:0}' });
    await page.addScriptTag({
      content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
    });
    const canvas = page.getByTestId((layout ? 'layout' : editor) + '-canvas');
    await canvas.waitFor({ timeout: 5000 });
    if (layout) await runCanvasAction(page, 'Fit board to canvas');
    const active = () => canvas.getAttribute('data-drawing-backend');
    const expectBackend = async (backend) => {
      if (backend !== 'svg')
        await canvas
          .locator('[data-vector-painted="' + backend + '"]')
          .first()
          .waitFor({ state: 'attached', timeout: 5000 });
      await frame(page);
      assert.equal(await active(), backend === 'svg' ? null : backend);
    };
    await expectBackend(mode);
    if (example) {
      // Sixteen steps return through the exact native width. Twenty
      // return through a nearly identical floating-point width.
      for (const steps of [16, 20]) await checkReverseZoom(page, canvas, steps);
      await expectBackend(mode);
      await verifyGraphicsContexts(page);
      assert.equal(await page.evaluate(() => window.commits), 0);
      assert.deepEqual(errors, []);
      return;
    }
    if (editor === 'mask') {
      // Hold the worker reply so both gestures inspect the immediate mask.
      await page.evaluate(() => {
        window.Worker = class {
          addEventListener() {}
          removeEventListener() {}
          postMessage() {}
          terminate() {}
        };
      });
      const result = await checkTrackMask(page, canvas, mode, dpr);
      await expectBackend(mode);
      await verifyGraphicsContexts(page, mode === 'webgpu');
      assert.deepEqual(errors, []);
      return result;
    }
    const planes = await canvas.evaluate((svg) =>
      Array.from(svg.querySelectorAll('[data-vector-painted]'), (group) => [
        group.dataset.vectorPlane,
        Number(group.querySelector('[data-vector-target]').dataset.instances),
      ]),
    );
    console.log(editor, mode, dpr, planes);
    const expected = layout
      ? ['B.Cu', 'F.Cu', 'art-Edge.Cuts', 'art-F.Fab', 'art-F.SilkS', 'fill-F.Cu', 'pads-F.Cu']
      : ['schematic'];
    assert.deepEqual(planes.map(([key]) => key).sort(), mode === 'svg' ? [] : expected);
    assert.ok(planes.every(([, count]) => count > 0));
    const pixels = async () => drawingPixels(await canvas.screenshot());
    const resting = await pixels();
    const hits = layout ? await canvas.evaluate(layoutHits) : undefined;
    if (hits) {
      // Measure both the visible caption and its transparent pick target
      // back in board millimetres, independent of the local SVG font size.
      const captions = await canvas.evaluate((svg) =>
        Array.from(svg.querySelectorAll('[data-selection-id="mirrored-caption"] text'), (text) => {
          const local = svg.getCTM().inverse().multiply(text.getCTM());
          const em = Number.parseFloat(getComputedStyle(text).fontSize);
          const advance = Number(text.lastElementChild.getAttribute('dy'));
          return [
            local.e,
            local.f,
            Math.hypot(local.a, local.b) * em,
            Math.hypot(local.c, local.d) * em,
            Math.sign(local.a * local.d - local.c * local.b),
            (Math.atan2(local.b, local.a) * 180) / Math.PI,
            advance * Math.hypot(local.c, local.d),
          ];
        }),
      );
      const expectedCaption = [30, 4, 0.9, 1.2, -1, 150, 2.1];
      assert.equal(captions.length, 2);
      for (const pose of captions)
        pose.forEach((value, i) => assert.ok(Math.abs(value - expectedCaption[i]) < 0.0001));
      for (const id of ['front', 'back', 'via', 'pad-0', 'pad-1', 'pad-2', 'pad-3'])
        assert.ok(hits.flat().includes(id), 'Missing Layout pick target ' + id);
    }
    const exported = await page.evaluate(() => window.capture());
    assert.ok(exported.every((image) => image.length > 1500));
    if (layout && mode !== 'svg') {
      const pads = canvas.locator('[data-vector-plane="pads-F.Cu"]');
      const labels = await pads.locator('[data-vector-label] [data-pad-label]').count();
      assert.equal(labels, 8);
      assert.equal(Number(await pads.getAttribute('data-vector-lettering')), labels);
      assert.equal(await pads.locator('[data-vector-label]:visible').count(), 0);
      assert.equal(
        await pads
          .locator('[data-pad-label]')
          .evaluateAll((texts) => texts.every((text) => getComputedStyle(text).display === 'none')),
        true,
      );
      const textures = await page.evaluate(() => window.stats.textures);
      assert.ok(textures > 0);
      const normal = await canvas.getAttribute('viewBox');
      // The four board edges surround this view without touching it.
      // No attachment is needed until a pan exposes the left edge.
      const border = canvas.locator('[data-vector-plane="art-Edge.Cuts"] [data-vector-target]');
      await canvas.evaluate((svg) => svg.setAttribute('viewBox', '18 11 12 8'));
      await frame(page);
      assert.equal(await border.getAttribute('width'), '0');
      assert.deepEqual(
        await border.locator('canvas').evaluate((bitmap) => [bitmap.width, bitmap.height]),
        [1, 1],
      );
      const start = await page.evaluate(() => window.stats.transient.length);
      await canvas.evaluate((svg) => svg.setAttribute('data-layout-camera-view', '-6 11 12 8'));
      await frame(page);
      assert.ok(Number(await border.getAttribute('width')) > 0);
      assert.ok(
        await page.evaluate(
          (i) => window.stats.transient.slice(i).includes('art-Edge.Cuts'),
          start,
        ),
      );
      await canvas.evaluate((svg, value) => {
        svg.removeAttribute('data-layout-camera-view');
        svg.setAttribute('viewBox', value);
      }, normal);
      await frame(page);
      assert.equal(difference(resting, await pixels()).changed, 0);

      // Outside the pan reserve the grid needs more pixels, but every pad
      // visible after this translation already belongs to the old image.
      await page.evaluate(() => window.setGrid(true));
      await frame(page);
      await canvas.evaluate((svg) => svg.setAttribute('viewBox', '0 0 48.2 32'));
      await frame(page);
      const pan = async (x) => {
        const start = await page.evaluate(() => window.stats.transient.length);
        await canvas.evaluate(
          (svg, x) => svg.setAttribute('data-layout-camera-view', x + ' 0 48.2 32'),
          x,
        );
        await frame(page);
        return page.evaluate((start) => window.stats.transient.slice(start), start);
      };
      const shifted = await pan(12);
      assert.ok(shifted.includes('grid'));
      assert.ok(!shifted.includes('pads-F.Cu'), 'Covered pads must retain their raster.');
      await pan(60);
      assert.equal(await pads.locator('[data-vector-target]').getAttribute('width'), '0');
      assert.ok((await pan(18)).includes('pads-F.Cu'), 'Re-entering pads must draw.');
      // The final pointer can land exactly on the committed pose. A crop
      // grown during motion must settle to the same pixels as a fresh draw.
      const readCrop = () =>
        pads.locator('[data-vector-target]').evaluate((node) => {
          const bitmap = node.querySelector('canvas');
          return [bitmap.width, bitmap.height, node.getAttribute('transform')];
        });
      await canvas.evaluate((svg) => {
        svg.setAttribute('viewBox', svg.getAttribute('data-layout-camera-view'));
        svg.removeAttribute('data-layout-camera-view');
      });
      await frame(page);
      const settledCrop = await readCrop();
      await canvas.evaluate((svg) => svg.setAttribute('viewBox', '80 0 48.2 32'));
      await frame(page);
      await canvas.evaluate((svg) => svg.setAttribute('viewBox', '18 0 48.2 32'));
      await frame(page);
      assert.deepEqual(settledCrop, await readCrop(), 'The resting crop must be exact.');
      await canvas.evaluate((svg, value) => {
        svg.setAttribute('viewBox', value);
      }, normal);
      await frame(page);
      await page.evaluate(() => window.setGrid(false));
      await frame(page);
      assert.equal(difference(resting, await pixels()).changed, 0);

      // A tiny step can cross the atlas density limit while the old pad
      // surface still covers the screen. Text must switch on that step.
      const [wide, close] = await canvas.evaluate((svg, em) => {
        const target = svg.querySelector('[data-vector-plane="pads-F.Cu"] [data-vector-target]');
        const text = svg.querySelector('[data-pad-id="pad-3"] [data-pad-label]');
        const density = target.querySelector('canvas').width / Number(target.getAttribute('width'));
        const box = svg.getBoundingClientRect();
        const size =
          Number(text.getAttribute('font-size')) * text.transform.baseVal.getItem(1).matrix.d;
        const scale = (size * density) / em;
        return [1.03, 0.97].map((factor) => {
          const width = box.width * scale * factor;
          const height = box.height * scale * factor;
          return [35 - width / 2, 8 - height / 2, width, height].join(' ');
        });
      }, labelEm);
      await canvas.evaluate((svg, value) => svg.setAttribute('viewBox', value), wide);
      await frame(page);
      assert.equal(Number(await pads.getAttribute('data-vector-lettering')), labels);
      const observedBand = await pads.evaluateHandle((plane) => {
        const band = plane
          .querySelector('[data-pad-id="pad-3"] [data-vector-label]')
          .getAttribute('data-vector-label');
        const changed = [];
        const observer = new MutationObserver((records) => {
          for (const { attributeName } of records)
            if (attributeName.startsWith('data-vector-band')) changed.push(attributeName);
        });
        observer.observe(plane, { attributes: true });
        return () => {
          observer.disconnect();
          return { band, changed };
        };
      });
      await canvas.evaluate(
        (svg, value) => svg.setAttribute('data-layout-camera-view', value),
        close,
      );
      await frame(page);
      const { band, changed } = await observedBand.evaluate((stop) => stop());
      await observedBand.dispose();
      assert.deepEqual(changed, ['data-vector-band-' + band]);
      assert.equal(Number(await pads.getAttribute('data-vector-lettering')), labels - 2);
      assert.equal(await pads.locator('[data-pad-id="pad-3"] [data-pad-label]:visible').count(), 2);
      // Reusing a zoom raster must expose both lines at the boundary, even
      // when the pad is rotated and another pad has just left the viewport.
      for (const [view, id] of [
        ['24 7 2 2', 'pad-2'],
        ['34 7 2 2', 'pad-3'],
        ['7 7 2 2', 'pad-0'],
      ]) {
        await canvas.evaluate(
          (svg, value) => svg.setAttribute('data-layout-camera-view', value),
          view,
        );
        await frame(page);
        assert.equal(await pads.getAttribute('data-vector-lettering'), null);
        assert.equal(await pads.locator('[data-vector-outside]').count(), 3);
        assert.equal(await pads.locator('[data-pad-label]:visible').count(), 2);
        assert.equal(
          await pads.locator(`[data-pad-id="${id}"] [data-pad-label]:visible`).count(),
          2,
        );
      }
      await canvas.evaluate((svg) => {
        svg.setAttribute('viewBox', '7 7 2 2');
        svg.removeAttribute('data-layout-camera-view');
      });
      await frame(page);
      assert.equal(await pads.locator('[data-vector-outside]').count(), 0);
      assert.equal(await pads.locator('[data-pad-label]:visible').count(), labels);
      await canvas.evaluate((svg) => svg.setAttribute('viewBox', '0 0 2 2'));
      await frame(page);
      assert.equal(await pads.getAttribute('data-vector-lettering'), null);
      assert.equal(await pads.locator('[data-vector-label]:visible').count(), 4);
      assert.equal(await pads.locator('[data-pad-label]:visible').count(), labels);
      await canvas.evaluate((svg, value) => svg.setAttribute('viewBox', value), normal);
      await frame(page);
      assert.equal(Number(await pads.getAttribute('data-vector-lettering')), labels);
      assert.equal(await page.evaluate(() => window.stats.textures), textures);
      assert.equal(
        difference(resting, await pixels()).changed,
        0,
        'Zoom restores the same cached labels.',
      );
    }
    if (mode !== 'svg') {
      const hide = await page.addStyleTag({ content: '[data-vector-target]{display:none}' });
      const missing = difference(resting, await pixels());
      console.log('GPU pixels', missing);
      assert.ok(
        missing.changed > 2000 * density,
        'Accelerated geometry has to be present in the screenshot.',
      );
      await hide.evaluate((node) => node.remove());
    }
    const point = await canvas.evaluate((svg) => {
      const screen = new DOMPoint(16, 18).matrixTransform(svg.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(point.x, point.y);
    await frame(page);
    assert.deepEqual(await page.evaluate(() => window.selection()), [
      layout ? 'front' : 'horizontal',
    ]);
    const selected = await pixels();
    assert.ok(
      difference(resting, selected).changed > 350 * density,
      'Selected line must visibly change.',
    );
    assert.equal(await page.evaluate(() => window.commits), 0);
    await page.evaluate(() => window.setGrid(true));
    await expectBackend(mode);
    if (mode !== 'svg') {
      assert.equal(
        await canvas.locator('[data-vector-plane="grid"][data-vector-painted]').count(),
        1,
      );
      const before = await page.evaluate(() => ({ ...window.stats }));
      const allocation = await canvas.evaluate((svg) => {
        const targets = [...svg.querySelectorAll('[data-vector-target] canvas')];
        return {
          dpr: window.devicePixelRatio,
          pixels: targets.reduce((sum, node) => sum + node.width * node.height, 0),
          full: targets.length * Math.max(...targets.map((node) => node.width * node.height)),
          widths: targets.map((node) => [
            node.width,
            node.closest('[data-vector-target]').width.baseVal.value,
            node.getBoundingClientRect().width,
            Boolean(
              node
                .closest('[data-vector-target]')
                .nextElementSibling?.hasAttribute('data-vector-zoom'),
            ),
          ]),
        };
      });
      assert.equal(allocation.dpr, dpr);
      assert.ok(allocation.pixels > 0 && allocation.pixels <= 24_000_000);
      assert.ok(
        allocation.pixels < allocation.full,
        'Fit should discard unused transparent pixels.',
      );
      for (const [width, css, shown, zoomOnly] of allocation.widths) {
        if (zoomOnly) {
          assert.deepEqual([width, shown], [1, 0]);
          assert.ok(css > 0);
        } else assert.equal(width, Math.floor(css * dpr));
      }
      await page.mouse.move(point.x, point.y);
      await page.mouse.down({ button: 'middle' });
      const base = await canvas.evaluate((svg) => svg.getAttribute('viewBox'));
      await page.mouse.move(point.x + 23, point.y + 11, { steps: 2 });
      await frame(page);
      const moved = await canvas.evaluate(
        (svg) => svg.getAttribute('data-layout-camera-view') ?? svg.getAttribute('viewBox'),
      );
      assert.notEqual(moved, base);
      assert.equal(
        await page.evaluate(() => window.stats.frames),
        before.frames,
        'Small pans should retain every layer.',
      );
      await page.mouse.up({ button: 'middle' });
      await frame(page);
      await page.mouse.wheel(0, -120);
      await frame(page);
      await page.waitForFunction(() => !document.querySelector('[data-layout-camera-view]'), null, {
        timeout: 3000,
      });
      await frame(page);
      const resting = await canvas.evaluate((svg) => {
        const host = svg.parentElement;
        const root = svg.getBoundingClientRect();
        const bounds = host.getBoundingClientRect();
        const { transform, overflow } = getComputedStyle(svg);
        return {
          identity: transform !== 'none' && new DOMMatrixReadOnly(transform).isIdentity,
          aligned: ['x', 'y', 'width', 'height'].every((key) => root[key] === bounds[key]),
          visible: overflow === 'visible',
          clipped: getComputedStyle(host).overflow === 'hidden',
          native: !svg.style.transform,
        };
      });
      assert.deepEqual(resting, {
        identity: true,
        aligned: true,
        visible: true,
        clipped: true,
        native: true,
      });
      const after = await page.evaluate(() => ({ ...window.stats }));
      assert.equal(after.textures, before.textures, 'Navigation must reuse label textures.');
      assert.ok(after.frames > before.frames, 'Navigation should only update the camera.');
      if (layout) {
        // At double density this wheel tick crosses the largest pad band.
        assert.deepEqual(
          after.transient.slice(before.transient.length).sort(),
          ['drills', 'grid', 'outlines-F.Cu', ...(dpr === 2 ? ['pads-F.Cu'] : [])],
          'Covered zoom draws only the grid, zoom overlays and a changed pad label band.',
        );
        assert.equal(
          await canvas
            .locator('[data-vector-plane="pads-F.Cu"]')
            .getAttribute('data-vector-lettering'),
          dpr === 2 ? '6' : '8',
        );
        assert.ok(
          after.frames - before.frames >= planes.length + 1,
          'Rebase redraws exact final layers.',
        );
      }
      if (layout)
        assert.ok(
          after.submits - before.submits < after.frames - before.frames,
          'Layers use a shared queue submission.',
        );
      assert.equal(
        after.uploads,
        before.uploads,
        'Camera changes do not upload unchanged geometry.',
      );
      await page.setViewportSize({ width: 1060, height: 700 });
      await frame(page);
      await expectBackend(mode);
      const light = await pixels();
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
        document.documentElement.style.setProperty('--grid-dot', '#ff0055');
      });
      await frame(page);
      await expectBackend(mode);
      const themed = await pixels();
      assert.ok(
        difference(light, themed).changed > 100 * density,
        'Repaint active geometry on theme changes.',
      );
      const readView = () =>
        canvas.evaluate(
          (svg) => svg.getAttribute('data-layout-camera-view') ?? svg.getAttribute('viewBox'),
        );
      const currentView = await readView();
      const selection = await page.evaluate(() => window.selection());
      assert.equal(await page.evaluate(() => window.stats.devices), 1);
      await page.evaluate(() => window.device.destroy());
      await page.waitForFunction(() => window.stats.devices === 2);
      await expectBackend('webgpu');
      assert.deepEqual(await page.evaluate(() => window.selection()), selection);
      assert.equal(await readView(), currentView);
      const restored = difference(themed, await pixels());
      assert.ok(
        restored.mean < 0.25 && restored.large < 120 * density,
        'A new WebGPU device must present the same view and theme after device loss.',
      );
      // A repeated loss on this mount must leave the exact vector layers live.
      await page.evaluate(() => window.device.destroy());
      await page.waitForFunction(() => !document.querySelector('[data-vector-painted]'), null, {
        timeout: 3000,
      });
      await expectBackend('svg');
      assert.equal(await canvas.locator('foreignObject canvas').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.selection()), selection);
      assert.equal(await readView(), currentView);
      const fallback = difference(themed, await pixels());
      console.log(editor, mode, dpr, 'after loss', fallback);
      assert.ok(
        fallback.mean < 3 && fallback.large < themed.length / 300,
        'The vector fallback must align after a pan, zoom, resize and theme change.',
      );
      await page.evaluate(() => window.setActive(false));
      await frame(page);
      // A late request from a detached project cannot replace the active
      // surface. A rejected request must retain the SVG artwork.
      await page.evaluate(() => {
        window.holdDevice = true;
        window.setActive(true);
      });
      await page.waitForFunction(() => window.resumeDevice !== undefined, null, {
        timeout: 5000,
      });
      await expectBackend('svg');
      await page.evaluate(() => window.setActive(false));
      await frame(page);
      await page.evaluate(() => {
        window.rejectDevice = true;
        window.setActive(true);
      });
      await page.waitForFunction(() => window.rejected);
      await expectBackend('svg');
      await page.evaluate(() => window.resumeDevice());
      await page.waitForFunction(() => window.staleDeviceDisposed, null, { timeout: 5000 });
      await expectBackend('svg');
      await page.evaluate(() => {
        window.rejectDevice = false;
        window.setActive(false);
      });
      await frame(page);
      assert.equal(await canvas.locator('foreignObject canvas').count(), 0);
      await page.evaluate(() => window.setActive(true));
      await expectBackend(mode);
      await page.evaluate(() => window.setGrid(false));
      await frame(page);
      assert.equal(await canvas.locator('[data-vector-plane="grid"] canvas').count(), 0);
      await expectBackend(mode);
    }
    if (!layout) await checkSheetZoom(canvas);
    if (editor === 'layout' && mode === 'webgpu' && dpr === 1) await checkVectorInk(page);
    await verifyGraphicsContexts(page, mode === 'webgpu');
    assert.equal(await page.evaluate(() => window.commits), 0);
    assert.deepEqual(errors, []);
    return { resting, selected, exported, hits };
  } catch (error) {
    console.error(
      errors,
      await page.evaluate(() => ({
        stats: window.stats,
        html: document.querySelector('.canvas-wrap>svg')?.outerHTML.slice(0, 320),
      })),
    );
    throw error;
  } finally {
    await page.close();
  }
}
try {
  for (const dpr of [1, 2])
    for (const editor of ['mask', 'schematic', 'layout']) {
      const reference = await check(editor, 'svg', dpr);
      const gpu = await check(editor, 'webgpu', dpr);
      if (editor === 'layout')
        assert.deepEqual(
          gpu.hits,
          reference.hits,
          'GPU paint must preserve exact ordered SVG hits.',
        );
      for (const key of ['resting', 'selected']) {
        const vsSVG = difference(reference[key], gpu[key]);
        console.log(editor, dpr, key, { vsSVG });
        assert.ok(vsSVG.mean < 2 && vsSVG.large < 2000 * dpr * dpr, 'Vector reference alignment');
      }
      assert.ok(
        gpu.exported.every((url, i) => url === reference.exported[i]),
        'Identical export and annotation pixels',
      );
    }
  const example = readExampleProject('emc-flyback-demo');
  await check('layout', 'webgpu', 1.5, example);
  console.log('Drawing backends, pixels, loss, activation, interactions and exports passed.');
} finally {
  await browser.close();
}
