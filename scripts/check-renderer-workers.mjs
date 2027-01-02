import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';
import { observeOpenPEKernel } from './test-support/kernel-observer.mjs';
import { createEmptyPCB, movePCBSelection } from '../lib/pcb/layout.ts';
import {
  clipCopperZone,
  copperFillContour,
  filledCopperPolygons,
  polygonPath,
} from '../lib/pcb/polygons.ts';
import { fillCopperZones, planCopperFill } from '../lib/pcb/fill/solve.ts';
import { preparePCBTeardrops, preparePCBTeardropsAsync } from '../lib/pcb/teardrop-edit.ts';
import { applyPCBFillContours } from '../lib/pcb/fill/preparation.ts';
import { packDisplayBoard } from '../components/layout/pcb-display-input.ts';
import { analyzePCBConnectivity } from '../lib/pcb/connectivity.ts';
import { pcbTagPaths } from '../lib/pcb/tag-paths.ts';
import { checkPCBGeometry } from '../lib/pcb/checks/rule-check.ts';
import { defaultPCBDesignRules } from '../lib/design-rule-checks.ts';
import { uid } from '../lib/circuit.ts';
import { buildModelBoard } from '../components/assembly/model-board-geometry.ts';
import { describeModelGeometry } from '../components/assembly/render/model-render-geometry.ts';
import { packStudioTriangles } from '../components/assembly/render/model-render-triangles.ts';
import {
  bakeRenderImages,
  describeRenderImages,
} from '../components/assembly/render/model-render-images.ts';

// Run after npm run build. Exercise the emitted browser worker with local chunk
// loading in an isolated Node worker; no Electron, host service or solver runs.
const chunks = path.resolve('.next/static/chunks');
const kernel = await WebAssembly.compile(await readFile('out/openpe-kernel.wasm'));
assert.deepEqual(WebAssembly.Module.imports(kernel), []);
// Resolve the factory used at each call site. Chunks may contain several workers.
const modules = new Map();
const factories = new Map();
for (const name of await readdir(chunks)) {
  if (!name.endsWith('.js')) continue;
  const source = await readFile(path.join(chunks, name), 'utf8');
  for (const [, id, worker] of source.matchAll(
    /\.r\((\d+)\)\(Worker,\{type:"module",name:"(OpenPE [^"]+)"\}/g,
  ))
    modules.set(worker, id);
  for (const [, id, bootstrap, entries] of source.matchAll(
    /,(\d+),\w+=>\{\w+\.v\(\w+\.r\(\d+\)\.f\("(static\/chunks\/turbopack-worker-[^"]+)",\[(.*?)\]\)/g,
  ))
    factories.set(id, { bootstrap, entries: JSON.parse('[' + entries + ']') });
}

async function request(name, ...messages) {
  const factory = factories.get(modules.get(name));
  assert.ok(factory, 'Missing production worker factory for ' + name);
  const { bootstrap, entries } = factory;
  const worker = new Worker(
    `
  const { parentPort, workerData } = require('node:worker_threads');
  const { readFileSync } = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  globalThis.self = globalThis;
  globalThis.WorkerGlobalScope = class { static [Symbol.hasInstance](value) { return value === globalThis; } };
  const params = [workerData.entries.map((entry) => '/_next/' + entry).reverse(), '', '/_next/'];
  globalThis.location = new URL('http://127.0.0.1/_next/' + workerData.bootstrap + '#params=' + encodeURIComponent(JSON.stringify(params)));
  globalThis.importScripts = (...urls) => {
    for (const url of urls) {
      const parsed = new URL(url, location.href);
      const relative = parsed.pathname.replace(/^\\/_next\\//, '');
      const target = path.resolve(workerData.root, relative);
      if (!target.startsWith(workerData.root + path.sep)) throw new Error('Worker chunk escaped its build.');
      vm.runInThisContext(readFileSync(target, 'utf8'), { filename: target });
    }
  };
  (${observeOpenPEKernel.toString()})();
  globalThis.postMessage = (message, transfer) => parentPort.postMessage({message,calls:globalThis.__openpeKernelCalls}, transfer);
  importScripts(location.href);
  parentPort.on('message', async (data) => {
    for (let attempt = 0; typeof self.onmessage !== 'function' && attempt < 100; attempt++)
      await new Promise(setImmediate);
    if (typeof self.onmessage !== 'function') throw new Error('Compiled worker entry did not start.');
    self.onmessage({ data });
  });
`,
    { eval: true, workerData: { bootstrap, entries, root: path.resolve('.next') } },
  );
  let timer;
  try {
    const response = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(name + ' did not reply.')), 10_000);
      worker.on('message', ({ message, calls }) => {
        if (name === 'OpenPE copper zone' && message === null) return;
        if (name === 'OpenPE Assembly board' && message.type === 'checkpoint')
          worker.postMessage(null);
        else resolve({ message, calls });
      });
      worker.once('error', reject);
      worker.once('exit', (code) =>
        reject(new Error(name + ' exited before replying (' + code + ').')),
      );
    });
    let zonesOnly = false;
    for (const input of messages) {
      if (input !== kernel && name === 'OpenPE saved copper display') {
        const { message, transfer } = packDisplayBoard(input);
        zonesOnly = 'zones' in message;
        worker.postMessage(message, transfer);
        assert.ok(transfer.length && transfer.every((buffer) => buffer.detached));
      } else worker.postMessage(input);
    }
    const { message: result, calls } = await response;
    assert.equal(result.error, undefined);
    if (messages[0] === kernel) {
      if (name === 'OpenPE Assembly geometry')
        assert.equal(calls.assembly_tree, 1, 'Render did not build its tree with Rust.');
      else if (name === 'OpenPE Assembly board')
        assert.ok(calls.layout_clip_point > 0, 'Assembly did not probe the saved copper in Rust.');
      else if (name.startsWith('OpenPE copper ')) {
        assert.ok(calls.layout_filter_copper > 0, name + ' did not use the Rust copper filter.');
        if (name !== 'OpenPE copper zone') assert.ok(calls.layout_join_contour > 0);
      } else if (zonesOnly) assert.equal(calls.layout_airwire_tree, undefined);
      else assert.ok(calls.layout_airwire_tree > 0, name + ' did not use the Rust airwire tree.');
      if (name === 'OpenPE Assembly board' || name === 'OpenPE saved copper display')
        assert.ok(calls.layout_triangulate > 0, name + ' did not triangulate a contour in Rust.');
      if (zonesOnly || name === 'OpenPE copper zone' || name === 'OpenPE Assembly board')
        assert.ok(calls.layout_sweep_crossings > 0, name + ' did not use the Rust sweep.');
      if (name === 'OpenPE layout checks' || name === 'OpenPE saved copper display')
        assert.ok(
          calls.layout_prepare_clip_ring > 0 && calls.layout_clip_point > 0,
          name + ' did not index the saved copper holes.',
        );
    } else assert.deepEqual(Object.keys(calls), []);
    return result;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

const board = createEmptyPCB();
board.nets = [
  { id: uid(), name: 'GND' },
  { id: uid(), name: 'Signal' },
];
const corners = [
  { x: 0, y: 0 },
  { x: 20, y: 0 },
  { x: 20, y: 20 },
  { x: 0, y: 20 },
];
board.graphics = corners.map((start, index) => ({
  id: uid(),
  start,
  end: corners[(index + 1) % 4],
  layer: 'Edge.Cuts',
  width: 0.1,
}));
board.zones = [
  {
    id: uid(),
    netId: board.nets[0].id,
    layer: 'F.Cu',
    outline: corners,
    clearance: 0.25,
    minThickness: 0.1,
    thermalGap: 0.3,
    thermalBridge: 0.3,
  },
];
board.tracks = [
  {
    id: uid(),
    netId: board.nets[1].id,
    layer: 'F.Cu',
    start: { x: 4, y: 8 },
    end: { x: 16, y: 8 },
    width: 0.4,
  },
];
const basis = fillCopperZones(board);
const candidate = movePCBSelection(
  basis,
  { kind: 'track', id: board.tracks[0].id },
  { x: 0, y: 3 },
);
const result = await request(
  'OpenPE copper preview',
  kernel,
  { type: 'basis', generation: 1, board: basis },
  { type: 'fill', generation: 1, requestId: 1, board: candidate },
);
assert.equal(result.requestId, 1);
assert.equal('board' in result, false);
assert.equal(candidate.tracks[0].start.y, 11);
assert.deepEqual(result.filledZones, [basis.zones[0].id]);
assert.ok(result.paths[0][1].length > 0);
const paths = (pcb) =>
  [...filledCopperPolygons(pcb)].map(([id, polygons]) => [id, polygonPath(polygons)]);
assert.deepEqual(result.paths, paths(fillCopperZones(candidate)));
assert.notDeepEqual(result.paths, paths(basis));

function checkDisplay(display, pcb) {
  assert.deepEqual(display.connectivity, analyzePCBConnectivity(pcb));
  assert.deepEqual(display.copper, filledCopperPolygons(pcb));
  const triangles = display.triangles.get(pcb.zones[0].id);
  assert.ok(triangles?.length > 0);
  assert.ok(
    triangles.every(
      (values) =>
        values instanceof Float64Array &&
        values.length >= 6 &&
        values.length % 6 === 0 &&
        values.every(Number.isFinite),
    ),
  );
}
const initial = await request('OpenPE saved copper display', basis);
assert.equal(initial.boardId, basis.id);
checkDisplay(initial.result, basis);
const noAirwires = structuredClone(basis);
noAirwires.tracks[0].netId = '';
assert.ok('zones' in packDisplayBoard(noAirwires).message);
const zonesOnly = await request('OpenPE saved copper display', noAirwires);
assert.equal(zonesOnly.result.connectivity, undefined);
assert.deepEqual(zonesOnly.result.copper, initial.result.copper);
assert.deepEqual(zonesOnly.result.triangles, initial.result.triangles);

// Inward and outward passes close the narrow gaps along each of eleven rows.
const perforations = Array.from({ length: 143 }, (_, i) => {
  const x = 11 + (i % 13) * 0.6;
  const y = 1 + Math.floor(i / 13) * 1.6;
  return [
    { x, y },
    { x, y: y + 0.7 },
    { x: x + 0.4, y: y + 0.7 },
    { x: x + 0.4, y },
  ];
});
const independent = {
  region: [{ outer: corners, holes: perforations }],
  priority: [
    {
      polygons: [{ outer: corners.map(({ x, y }) => ({ x: x / 2, y: y / 2 })), holes: [] }],
      gap: 0.25,
    },
  ],
  obstacles: [],
  thickness: 0.24,
};
const expectedZone = clipCopperZone(independent);
assert.equal(expectedZone.length, 1);
assert.equal(expectedZone[0].holes.length, 11);
const unclipped = { ...independent, priority: [] };
assert.deepEqual(await request('OpenPE copper zone', kernel, [independent, unclipped]), [
  expectedZone,
  clipCopperZone(unclipped),
]);
const plan = planCopperFill(candidate);
const commit = await request('OpenPE copper transaction', kernel, plan);
assert.equal(commit.boardId, candidate.id);
const solved = applyPCBFillContours(plan, commit.result.contours);
assert.deepEqual(solved, fillCopperZones(candidate));
checkDisplay(commit.result.display, solved);

// A preview clips temporary flares with no display side effects. An ordinary
// refill must preserve their exact contours and constrain the ground pour.
const joint = structuredClone(basis);
joint.vias = [
  { id: uid(), netId: joint.tracks[0].netId, ...joint.tracks[0].start, diameter: 2, drill: 0.6 },
];
const teardropInput = { action: 'add', targets: ['via'] };
const proposed = await preparePCBTeardropsAsync(
  joint,
  teardropInput,
  undefined,
  async (input) => {
    const { result } = await request('OpenPE copper transaction', input);
    assert.equal(result.display, undefined);
    return result.contours;
  },
  new AbortController().signal,
);
assert.equal(proposed.counts.created, 1);
assert.deepEqual(proposed, preparePCBTeardrops(joint, teardropInput));
const fixedPlan = planCopperFill(proposed.board);
const refill = await request('OpenPE copper transaction', kernel, fixedPlan);
assert.deepEqual(
  refill.result.contours.map(({ id }) => id),
  [joint.zones[0].id],
);
const fixedBoard = applyPCBFillContours(fixedPlan, refill.result.contours);
assert.deepEqual(fixedBoard, fillCopperZones(proposed.board));
assert.deepEqual(fixedBoard.zones[1], proposed.board.zones[1]);
checkDisplay(refill.result.display, fixedBoard);

const input = {
  board: basis,
  settings: defaultPCBDesignRules,
  schematic: { parts: [] },
  clearance: { projectSource: '{}' },
};
const rules = await request('OpenPE layout checks', input);
assert.equal(rules.boardId, basis.id);
assert.deepEqual(rules.result, checkPCBGeometry(input));
assert.deepEqual(rules.result.clearanceSources.netClasses, [
  { key: 'class:Default', label: 'Default', clearance: 0.2 },
]);

// Equal distances stress the original ordering in all three read-only workers.
const islands = structuredClone(basis);
const netId = islands.nets[1].id;
// Multiple doubled bridges split into holes during saved-copper decoding.
// The reference realm uses Clipper alone for the same contour.
const holes = Array.from({ length: 49 }, (_, i) => {
  const x = 4 + (i % 7) * 2;
  const y = 4 + Math.floor(i / 7) * 2;
  return [
    { x: x + 0.36, y },
    { x, y: y + 0.36 },
    { x: x - 0.36, y },
    { x, y: y - 0.36 },
  ];
});
islands.zones[0].filledPolygons = [{ points: copperFillContour({ outer: corners, holes }) }];
islands.footprints = Array.from({ length: 36 }, (_, i) => ({
  id: uid(),
  reference: 'R' + (i + 1),
  symbolId: null,
  value: '',
  libraryId: 'Test:Pad',
  x: 2 + 3 * (i % 6),
  y: 2 + 3 * Math.floor(i / 6),
  rotation: 0,
  side: 'back',
  graphics: [],
  pads: [
    {
      id: uid(),
      netId,
      number: '1',
      type: 'smd',
      shape: 'rect',
      x: 0,
      y: 0,
      rotation: 0,
      size: { x: 1, y: 1 },
    },
  ],
}));
const display = await request('OpenPE saved copper display', kernel, islands);
assert.equal(display.result.connectivity.edges.length, 35);
checkDisplay(display.result, islands);
// A zones-only worker still indexes the holes and tessellates them. Two
// overlapping strips in a second zone exercise the saved-copper sweep.
const strips = structuredClone(islands);
strips.tracks[0].netId = '';
const diagonal = [
  { x: 2, y: 2 },
  { x: 3, y: 2 },
  { x: 18, y: 17 },
  { x: 17, y: 17 },
];
strips.zones.push({
  ...strips.zones[0],
  id: uid(),
  layer: 'B.Cu',
  filledPolygons: [
    { points: diagonal },
    { points: diagonal.map(({ x, y }) => ({ x: 20 - x, y })).reverse() },
  ],
});
assert.ok('zones' in packDisplayBoard(strips).message);
const plain = await request('OpenPE saved copper display', strips);
const accelerated = await request('OpenPE saved copper display', kernel, strips);
assert.equal(plain.result.connectivity, undefined);
assert.equal(plain.result.copper.size, 2);
assert.deepEqual(accelerated, plain);
const inspection = { ...input, board: islands };
const checked = await request('OpenPE layout checks', kernel, inspection);
assert.deepEqual(checked.result, checkPCBGeometry(inspection));
const group = { netId };
const tags = await request('OpenPE tag connections', kernel, { board: islands, group });
assert.deepEqual(tags, pcbTagPaths(islands, group));
const surfaces = { board: solved, silkGraphics: [], surfaceVertices: 50_000 };
const assembly = await request('OpenPE Assembly board', surfaces);
assert.equal(assembly.type, 'complete');
assert.deepEqual(assembly.result, await buildModelBoard(surfaces, async () => {}));
// Only two oblique edges can exercise this crossing here. Clipper handles
// the original horizontal track in its separate horizontal pass.
const crossed = structuredClone(islands);
crossed.tracks[0].start = { x: 3, y: 13 };
crossed.tracks[0].end = { x: 17, y: 4 };
crossed.tracks.push({
  ...crossed.tracks[0],
  id: uid(),
  start: { x: 3, y: 4 },
  end: { x: 17, y: 13 },
});
const savedBoard = { ...surfaces, board: crossed };
const detailed = await request('OpenPE Assembly board', kernel, savedBoard);
assert.equal(detailed.type, 'complete');
assert.deepEqual(detailed.result, await buildModelBoard(savedBoard, async () => {}));
const model = {
  attributes: {
    position: { array: [1 / 9, 0, 0, 1, 0, 0, 0, 1, 0] },
    normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1] },
  },
  index: { array: [0, 1, 2] },
  brep_faces: [{ first: 0, last: 0, color: [0.52, 0.13, 0.75] }],
};
const payload = new TextEncoder().encode(JSON.stringify({ meshes: [model] })).buffer;
const { meshes } = await request('OpenPE component mesh', payload);
assert.deepEqual(meshes, [
  {
    attributes: {
      position: { array: Float64Array.from(model.attributes.position.array) },
      normal: { array: Float64Array.from(model.attributes.normal.array) },
    },
    index: { array: Uint16Array.from(model.index.array) },
    brep_faces: model.brep_faces,
  },
]);
// Verify the production worker factories and the exact arrays used for tracing.
const panel = (width, height, layer, z) => {
  const shape = new THREE.Shape()
    .moveTo(0, 0)
    .lineTo(width, 0)
    .lineTo(width, height)
    .lineTo(0, height)
    .closePath();
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshPhysicalMaterial());
  mesh.userData.modelExplosionLayer = layer;
  mesh.position.z = z;
  return mesh;
};
const mask = panel(8, 6, 'F.Mask', 0.06);
const copper = panel(4, 3, 'F.Cu', 0.035);
const reflected = copper.clone();
reflected.scale.y = -1;
const scene = new THREE.Scene().add(mask, copper, reflected);
scene.updateMatrixWorld(true);
const { instances } = describeModelGeometry(scene);
const triangles = await request('OpenPE Assembly geometry', instances);
assert.deepEqual(triangles, packStudioTriangles(instances));
assert.equal(triangles.triangles.length, 6 * 12);
const body = new THREE.Mesh(new THREE.TorusGeometry(3, 0.25, 16, 96), copper.material);
const back = body.clone();
back.rotateX(0.7);
back.position.z = -3;
back.scale.z = -1;
scene.add(body, back);
scene.updateMatrixWorld(true);
const dense = describeModelGeometry(scene).instances;
const prepared = await request('OpenPE Assembly geometry', kernel, dense);
assert.deepEqual(prepared, packStudioTriangles(dense));
body.geometry.dispose();
const textures = describeRenderImages(true, [mask], [copper]);
const images = await request('OpenPE Assembly surface textures', textures);
assert.ok(images.sky?.pixels.length && images.maps[0]?.data.length);
assert.deepEqual(images, bakeRenderImages(textures));
for (const mesh of [mask, copper]) {
  mesh.geometry.dispose();
  mesh.material.dispose();
}
process.stdout.write(
  'Compiled workers verified saved display, preview, committed contours, rule checks, Assembly surfaces, component meshes, tracing geometry with and without Rust and surface textures.\n',
);
