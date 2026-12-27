import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';
import { observePCBGeometry } from './pcb-geometry-observer.mjs';
import { createEmptyPCB, movePCBSelection } from '../lib/pcb-layout.ts';
import {
  clipCopperZone,
  fillCopperZones,
  filledCopperPolygons,
  planCopperFill,
  polygonPath,
} from '../lib/pcb-polygons.ts';
import { applyPCBFillContours } from '../lib/pcb-fill-preparation.ts';
import { packDisplayBoard } from '../components/pcbDisplayInput.ts';
import { analyzePCBConnectivity } from '../lib/pcb-connectivity.ts';
import { pcbTagPaths } from '../lib/pcb-tag-paths.ts';
import { checkPCBGeometry } from '../lib/pcb-rule-check.ts';
import { defaultPCBDesignRules } from '../lib/design-rule-checks.ts';
import { uid } from '../lib/circuit.ts';
import { buildModelBoard } from '../components/model-board-geometry.ts';
import { describeModelGeometry } from '../components/model-render-geometry.ts';
import { packStudioTriangles } from '../components/model-render-triangles.ts';
import { bakeRenderImages, describeRenderImages } from '../components/model-render-images.ts';

// Run after npm run build. Exercise the emitted browser worker with local chunk
// loading in an isolated Node worker; no Electron, host service or solver runs.
const chunks = path.resolve('.next/static/chunks');
const geometry = await WebAssembly.compile(await readFile('out/pcb-geometry.wasm'));
assert.deepEqual(WebAssembly.Module.imports(geometry), []);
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
  (${observePCBGeometry.toString()})();
  globalThis.postMessage = (message, transfer) => parentPort.postMessage({message,calls:globalThis.__openpeGeometryCalls}, transfer);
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
    for (const input of messages) {
      if (input !== geometry && name === 'OpenPE saved copper display') {
        const { message, transfer } = packDisplayBoard(input);
        worker.postMessage(message, transfer);
        assert.ok(transfer.length && transfer.every((buffer) => buffer.detached));
      } else worker.postMessage(input);
    }
    const { message: result, calls } = await response;
    assert.equal(result.error, undefined);
    if (messages[0] === geometry) {
      assert.ok(
        name.startsWith('OpenPE copper ')
          ? calls.filter_copper > 0 && (name === 'OpenPE copper zone' || calls.join_contour > 0)
          : calls.airwire_tree > 0,
        name + ' did not use the installed PCB module.',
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
  geometry,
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

const independent = {
  region: [{ outer: corners, holes: [] }],
  priority: [
    {
      polygons: [{ outer: corners.map(({ x, y }) => ({ x: x / 2, y: y / 2 })), holes: [] }],
      gap: 0.25,
    },
  ],
  obstacles: [],
  thickness: 0.1,
};
assert.deepEqual(
  await request('OpenPE copper zone', geometry, independent),
  clipCopperZone(independent),
);
const plan = planCopperFill(candidate);
const commit = await request('OpenPE copper transaction', geometry, plan);
assert.equal(commit.boardId, candidate.id);
const solved = applyPCBFillContours(plan, commit.result.contours);
assert.deepEqual(solved, fillCopperZones(candidate));
checkDisplay(commit.result.display, solved);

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
const display = await request('OpenPE saved copper display', geometry, islands);
assert.equal(display.result.connectivity.edges.length, 35);
checkDisplay(display.result, islands);
const inspection = { ...input, board: islands };
const checked = await request('OpenPE layout checks', geometry, inspection);
assert.deepEqual(checked.result, checkPCBGeometry(inspection));
const group = { netId };
const tags = await request('OpenPE tag connections', geometry, { board: islands, group });
assert.deepEqual(tags, pcbTagPaths(islands, group));
const surfaces = { board: solved, silkGraphics: [], surfaceVertices: 50_000 };
const assembly = await request('OpenPE Assembly board', surfaces);
assert.equal(assembly.type, 'complete');
assert.deepEqual(assembly.result, await buildModelBoard(surfaces, async () => {}));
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
const textures = describeRenderImages(true, [mask], [copper]);
const images = await request('OpenPE Assembly surface textures', textures);
assert.ok(images.sky?.pixels.length && images.maps[0]?.data.length);
assert.deepEqual(images, bakeRenderImages(textures));
for (const mesh of [mask, copper]) {
  mesh.geometry.dispose();
  mesh.material.dispose();
}
process.stdout.write(
  'Compiled workers verified saved display, preview, committed contours, rule checks, Assembly surfaces, component meshes, tracing geometry and surface textures.\n',
);
