import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  boardGeometryTransfers,
  buildModelBoard,
  type BoardGeometryReply,
  type BoardGeometryRequest,
} from '../../components/assembly/model-board-geometry';
import { restoreBoardMesh } from '../../components/assembly/model-board-tessellation';
import {
  prepareBoardSurfaces,
  startOpeningBoard,
} from '../../components/assembly/model-board-preparation';
import { emptyCircuit } from '../../lib/circuit';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { fillCopperZones } from '../../lib/pcb/fill/solve';

function sample(): BoardGeometryRequest {
  const pcb = createEmptyPCB();
  pcb.nets = [{ id: 'gnd', name: 'GND' }];
  const box = [
    { x: 2, y: 3 },
    { x: 30, y: 3 },
    { x: 30, y: 19 },
    { x: 2, y: 19 },
  ];
  pcb.graphics = box.map((start, i) => ({
    id: 'edge' + i,
    layer: 'Edge.Cuts',
    width: 0.1,
    start,
    end: box[(i + 1) % box.length],
  }));
  pcb.vias = [{ id: 'via', netId: 'gnd', x: 10, y: 11, drill: 1, diameter: 2 }];
  pcb.tracks = [
    {
      id: 'track',
      netId: 'gnd',
      layer: 'F.Cu',
      start: { x: 10, y: 11 },
      end: { x: 25, y: 11 },
      width: 0.8,
    },
  ];
  pcb.zones = [
    {
      id: 'back',
      netId: 'gnd',
      layer: 'B.Cu',
      outline: box,
      clearance: 0.25,
      minThickness: 0.2,
      thermalGap: 0.3,
      thermalBridge: 0.3,
    },
  ];
  const board = fillCopperZones(pcb);
  return { board, silkGraphics: [], surfaceVertices: 50_000 };
}

const active = async () => {};

test('Assembly transfers exact board attributes, index widths, winding and drill apertures', async () => {
  const request = sample();
  const original = structuredClone(request);
  const local = await buildModelBoard(request, active);
  const buffers = boardGeometryTransfers(local);
  assert.ok(buffers.length > 0);
  assert.equal(new Set(buffers).size, buffers.length);
  const delivered = structuredClone(local, { transfer: buffers });
  assert.ok(buffers.every((buffer) => buffer instanceof ArrayBuffer && buffer.byteLength === 0));
  const other = await prepareBoardSurfaces(
    request,
    new AbortController().signal,
    active,
    active,
    () => undefined,
  );
  assert.deepEqual(delivered, other);
  assert.deepEqual(delivered.issues, []);
  assert.deepEqual(delivered.frame, { minX: 2, minY: 3, maxX: 30, maxY: 19 });
  assert.ok(delivered.surfaces.some((s) => s.kind === 'copper' && s.layer === 'B.Cu' && s.pour));
  assert.equal(delivered.surfaces.filter((s) => s.kind === 'mask').length, 2);
  const pick = (mesh: THREE.Mesh, x: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, -11, 5), new THREE.Vector3(0, 0, -1)).intersectObject(
      mesh,
    ).length;
  for (const entry of delivered.surfaces) {
    if (entry.kind === 'labels') continue;
    const g = restoreBoardMesh(entry.mesh);
    assert.equal(g.getAttribute('position').array, entry.mesh.position);
    assert.equal(g.getAttribute('normal').array, entry.mesh.normal);
    assert.equal(g.getAttribute('uv').array, entry.mesh.uv);
    assert.deepEqual(g.groups, entry.mesh.groups);
    assert.equal(g.index?.array, entry.mesh.index);
    const object = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    assert.equal(pick(object, 10), 0);
    if (entry.kind === 'substrate') {
      assert.equal(g.index, null);
      assert.ok(g.groups.length > 0);
      assert.ok(pick(object, 12) > 0);
      g.computeBoundingBox();
      assert.ok(Math.abs(g.boundingBox!.max.z - request.board.thickness) < 1e-6);
    } else {
      assert.ok(g.index);
    }
  }
  assert.deepEqual(request, original);
});

test('a track wholly inside a via drill produces no empty copper mesh or lost via ring', async () => {
  const request = sample();
  const [track] = request.board.tracks;
  request.board.tracks = [];
  const rings = await buildModelBoard(request, active);
  assert.ok(rings.surfaces.some((s) => s.kind === 'copper' && s.layer === 'F.Cu'));
  // Battery Balancer has short In5.Cu stubs entirely covered by the drill.
  request.board.tracks.push({ ...track, end: { x: 10.05, y: 11 }, width: 0.25 });
  const original = structuredClone(request);
  const clipped = await buildModelBoard(request, active);
  assert.deepEqual(clipped, rings);
  assert.deepEqual(request, original);
  request.board.tracks[0].end.x = 13;
  const partial = await buildModelBoard(request, active);
  assert.equal(partial.surfaces.length, rings.surfaces.length + 1);
  for (const surface of partial.surfaces)
    if (surface.kind === 'copper') assert.ok(surface.mesh.index!.length > 0);
});

test('Board vertex limits and missing saved pours stay visible in the preview result', async () => {
  const request = sample();
  const small = await buildModelBoard({ ...request, surfaceVertices: 5 }, active);
  assert.ok(small.issues.some((w) => w.code === 'drill-preview-budget'));
  assert.deepEqual(
    small.surfaces.map((s) => s.kind),
    ['substrate'],
  );
  const bare = structuredClone(request);
  delete bare.board.zones[0].filledPolygons;
  const surfaces = await buildModelBoard(bare, active);
  assert.equal(
    surfaces.surfaces.some((s) => s.kind === 'copper' && s.pour),
    false,
  );
  assert.ok(!('filledPolygons' in bare.board.zones[0]));
});

function workerFixture() {
  const sent: (BoardGeometryRequest | null)[] = [];
  let stops = 0;
  const worker = {
    postMessage(data: BoardGeometryRequest | null) {
      sent.push(structuredClone(data));
    },
    terminate() {
      stops++;
    },
  } as unknown as Worker;
  const emit = (data: BoardGeometryReply) =>
    worker.onmessage!.call(worker, new MessageEvent('message', { data }));
  return { worker, sent, emit, stops: () => stops };
}

test('Opening starts one board worker and the exact scene adopts its result', async () => {
  const { board, surfaceVertices } = sample();
  const schematic = emptyCircuit();
  const opening = new AbortController();
  const scene = new AbortController();
  const { worker, sent, emit, stops } = workerFixture();
  const take = startOpeningBoard(board, schematic, surfaceVertices, opening.signal, () => worker)!;
  assert.equal(sent.length, 1);
  assert.ok('opening' in sent[0]! && sent[0]!.opening);
  const task = take(board, schematic, surfaceVertices, scene.signal);
  const result = await buildModelBoard(sent[0]!, active);
  emit({ type: 'complete', result });
  assert.equal(await task, result);
  opening.abort();
  scene.abort();
  assert.equal(stops(), 1);
});

test('Changed scene inputs, superseded opens and scene disposal cancel pending board work', async () => {
  const { board, surfaceVertices } = sample();
  const schematic = emptyCircuit();
  for (const change of ['board', 'captions', 'budget', 'open', 'scene']) {
    const opening = new AbortController();
    const scene = new AbortController();
    const { worker, emit, stops } = workerFixture();
    const take = startOpeningBoard(
      board,
      schematic,
      surfaceVertices,
      opening.signal,
      () => worker,
    )!;
    const result = take(
      change === 'board' ? { ...board } : board,
      change === 'captions' ? { ...schematic } : schematic,
      change === 'budget' ? surfaceVertices - 1 : surfaceVertices,
      scene.signal,
    );
    if (change === 'open') opening.abort();
    if (change === 'scene') scene.abort();
    assert.equal(stops(), 1, change);
    emit({ type: 'error', error: 'late result' });
    if (change === 'scene') await assert.rejects(result, { name: 'AbortError' });
    else assert.equal(await result, undefined);
  }
});

test('Surface checkpoints follow the active project and omit unrelated native records and STEP references', async () => {
  const request = sample();
  const offset = { x: 0, y: 0, z: 0 };
  request.board.referenceImages = [];
  request.board.footprints.push({
    id: 'part',
    libraryId: 'test:part',
    symbolId: null,
    x: 6,
    y: 6,
    rotation: 0,
    side: 'front',
    pads: [],
    graphics: [],
    models: [{ path: 'part.step', offset, scale: { x: 1, y: 1, z: 1 }, rotation: offset }],
  });
  const expected = await buildModelBoard(request, active);
  const { worker, sent, emit, stops } = workerFixture();
  let resume!: () => void;
  const task = prepareBoardSurfaces(
    request,
    new AbortController().signal,
    () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
    active,
    () => worker,
  );
  assert.equal(sent.length, 1);
  const delivered = sent[0]!;
  assert.ok(!('referenceImages' in delivered.board));
  assert.ok(!('models' in delivered.board.footprints[0]));
  assert.equal(request.board.footprints[0].models?.length, 1);
  emit({ type: 'checkpoint' });
  await Promise.resolve();
  assert.equal(sent.length, 1);
  resume();
  await Promise.resolve();
  assert.deepEqual(sent, [delivered, null]);
  const result = await buildModelBoard(delivered, active);
  emit({ type: 'complete', result });
  assert.deepEqual(await task, expected);
  assert.equal(stops(), 1);
});

test('A replacement aborts a paused board worker and rejects late resumes or results', async () => {
  const control = new AbortController();
  const { worker, sent, emit, stops } = workerFixture();
  let resume!: () => void;
  const task = prepareBoardSurfaces(
    sample(),
    control.signal,
    () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
    active,
    () => worker,
  );
  emit({ type: 'checkpoint' });
  control.abort();
  await assert.rejects(task, { name: 'AbortError' });
  resume();
  emit({ type: 'error', error: 'late' });
  await Promise.resolve();
  assert.equal(stops(), 1);
  assert.equal(sent.length, 1);
  await assert.rejects(
    prepareBoardSurfaces(sample(), control.signal, active, active, () =>
      assert.fail('pre-cancelled worker'),
    ),
    { name: 'AbortError' },
  );
});

test('A rejected surface checkpoint releases the worker once and preserves the original error', async () => {
  const { worker, sent, emit, stops } = workerFixture();
  const failure = new Error('View is no longer available.');
  const task = prepareBoardSurfaces(
    sample(),
    new AbortController().signal,
    async () => {
      throw failure;
    },
    async () => assert.fail('unexpected fallback'),
    () => worker,
  );
  emit({ type: 'checkpoint' });
  await assert.rejects(task, (error) => error === failure);
  emit({ type: 'error', error: 'superseded' });
  assert.equal(stops(), 1);
  assert.equal(sent.length, 1);
});

test('An unavailable worker yields locally and a failed board operation stays an error', async () => {
  const request = sample();
  const signal = new AbortController().signal;
  const broken = workerFixture();
  let yields = 0;
  const local = prepareBoardSurfaces(
    request,
    signal,
    active,
    async () => {
      yields++;
    },
    () => broken.worker,
  );
  broken.worker.onmessageerror!.call(broken.worker, new MessageEvent('messageerror'));
  assert.deepEqual(await local, await buildModelBoard(request, active));
  assert.ok(yields > 2);
  assert.equal(broken.stops(), 1);
  const failed = workerFixture();
  const bad = prepareBoardSurfaces(
    request,
    signal,
    active,
    async () => assert.fail('unexpected fallback'),
    () => failed.worker,
  );
  failed.emit({ type: 'error', error: 'Invalid board outline.' });
  await assert.rejects(bad, /Invalid board outline/);
  assert.equal(failed.stops(), 1);
});
