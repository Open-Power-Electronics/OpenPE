import assert from 'node:assert/strict';
import test from 'node:test';
import type * as THREE from 'three';
import {
  disposeModelGroup,
  modelMeshGroup,
  type MeshData,
} from '../../components/assembly/model-mesh';
import { decodeModelBuffers, type MeshReply } from '../../components/assembly/model-mesh-transfer';
import { prepareOpeningPackages } from '../../components/assembly/opening-packages';
import {
  previewModel,
  readPreviewMeshes,
  sceneStepTemplates,
} from '../../components/assembly/model-preview-cache';
import type { Footprint } from '../../lib/pcb/board';

const geometry: MeshData = {
  color: [0.18, 0.22, 0.3],
  attributes: {
    position: { array: [0.11111111111111, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0] },
    normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] },
  },
  index: { array: [0, 1, 2, 1, 3, 2] },
  brep_faces: [
    { first: 0, last: 0, color: null },
    { first: 1, last: 1, color: [0.5, 0.33, 0.95] },
  ],
};
const packet = JSON.stringify({ meshes: [geometry] });
function response(payload = packet) {
  const body = payload.padEnd(2 * 1024 * 1024);
  return new Response(body, { headers: { 'Content-Length': String(body.length) } });
}

test('Transferred component data preserves source precision, face materials and isolated GPU buffers', () => {
  const { meshes, transfer } = decodeModelBuffers(packet);
  const delivered = structuredClone(meshes, { transfer });
  assert.equal(transfer.length, 3);
  assert.ok(transfer.every((buffer) => !buffer.byteLength));
  const [data] = delivered;
  assert.ok(data.attributes.position.array instanceof Float64Array);
  assert.deepEqual([...data.attributes.position.array], geometry.attributes.position.array);
  assert.deepEqual([...data.attributes.normal!.array], geometry.attributes.normal!.array);
  assert.deepEqual(data.brep_faces, geometry.brep_faces);
  assert.ok(data.index.array instanceof Uint16Array);
  const before = structuredClone(delivered);
  const views = [modelMeshGroup([geometry]), modelMeshGroup(delivered), modelMeshGroup(delivered)];
  const [a, b, c] = views.map(
    (view) => view.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial[]>,
  );
  assert.deepEqual(a.geometry.groups, b.geometry.groups);
  assert.deepEqual(
    a.material.map((m) => m.color),
    b.material.map((m) => m.color),
  );
  assert.deepEqual(a.geometry.index!.array, b.geometry.index!.array);
  for (const name of ['position', 'normal'])
    assert.deepEqual(a.geometry.attributes[name].array, b.geometry.attributes[name].array);
  b.geometry.index!.array[2] = 0;
  b.geometry.attributes.position.array[0] = 100;
  b.material[0].color.set(0);
  assert.deepEqual(a.geometry.index!.array, c.geometry.index!.array);
  assert.deepEqual(a.geometry.attributes.position.array, c.geometry.attributes.position.array);
  assert.deepEqual(a.material[0].color, c.material[0].color);
  assert.deepEqual(delivered, before);
  views.forEach(disposeModelGroup);
});

test('Component indices preserve the reserved 16-bit restart index and absent normals', () => {
  for (const index of [65534, 65535, 65536]) {
    const {
      meshes: [mesh],
      transfer,
    } = decodeModelBuffers(
      JSON.stringify({
        meshes: [
          { attributes: { position: { array: [0, 1, 2] } }, index: { array: [0, 1, index] } },
        ],
      }),
    );
    assert.equal(mesh.index.array.constructor, index >= 65535 ? Uint32Array : Uint16Array);
    assert.equal(mesh.index.array[2], index);
    assert.equal(mesh.attributes.normal, undefined);
    assert.equal(transfer.length, 2);
  }
});

function decoder() {
  let submit!: (value: ArrayBuffer) => void;
  const sent = new Promise<ArrayBuffer>((resolve) => {
    submit = resolve;
  });
  let stops = 0;
  const worker = {
    postMessage(data: ArrayBuffer, transfer: ArrayBuffer[] = []) {
      submit(structuredClone(data, { transfer }));
    },
    terminate() {
      stops++;
    },
  } as unknown as Worker;
  const reply = (data: MeshReply) =>
    worker.onmessage!.call(worker, new MessageEvent('message', { data }));
  return { sent, worker, reply, stops: () => stops };
}

test('The component worker only receives a body and a launch error reuses that body', async () => {
  const signal = new AbortController().signal;
  const small = await readPreviewMeshes(new Response(packet), signal, () =>
    assert.fail('small model'),
  );
  assert.deepEqual(small.meshes, [geometry]);
  const attempt = decoder();
  const full = response();
  full.blob = () => assert.fail('Mesh delivery must work without the profile Blob store.');
  const ready = readPreviewMeshes(full, signal, () => attempt.worker);
  const bytes = await attempt.sent;
  assert.ok(bytes instanceof ArrayBuffer);
  assert.equal(bytes.byteLength, 2 * 1024 * 1024);
  const { meshes } = decodeModelBuffers(new TextDecoder().decode(bytes));
  attempt.reply({ meshes });
  assert.equal((await ready).meshes, meshes);
  assert.equal(attempt.stops(), 1);
  const broken = decoder();
  const fallback = readPreviewMeshes(response(), signal, () => broken.worker);
  await broken.sent;
  broken.worker.onmessageerror!.call(broken.worker, new MessageEvent('messageerror'));
  assert.deepEqual((await fallback).meshes, [geometry]);
  assert.equal(broken.stops(), 1);
  const invalid = decoder();
  const failed = readPreviewMeshes(response('{'), signal, () => invalid.worker);
  await invalid.sent;
  invalid.reply({ error: 'Invalid mesh JSON' });
  await assert.rejects(failed, /Invalid mesh JSON/);
  assert.equal(invalid.stops(), 1);
});

test('Cancelling a component decode terminates exactly once and cannot publish a stale result', async () => {
  const control = new AbortController();
  const d = decoder();
  const request = readPreviewMeshes(response(), control.signal, () => d.worker);
  await d.sent;
  control.abort();
  d.reply({ meshes: [geometry] });
  await assert.rejects(request, /cancelled/);
  assert.equal(d.stops(), 1);
  await assert.rejects(
    readPreviewMeshes(response(), control.signal, () => assert.fail('stale worker')),
    /cancelled/,
  );
});

test('opening uses the local model queue only until scene handoff or the coordinate limit', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const original = globalThis.fetch;
  const details: string[] = [];
  const models: [string, string | null][] = [];
  const control = new AbortController();
  const packageFor = (id: string): Footprint => ({
    id,
    libraryId: id,
    symbolId: null,
    x: 0,
    y: 0,
    side: 'front',
    rotation: 0,
    pads: [],
    graphics: [],
    models: [
      {
        path: 'Case.step',
        offset: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    ],
  });
  let claimed = false;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection: async () => ({ base: 'http://local.test', token: 'test' }) } },
  });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const id = url.searchParams.get('id')!;
    if (url.pathname === '/api/libraries/footprints') {
      details.push(id);
      if (id === 'Test:ClaimDetail') claimed = true;
      return Response.json({ footprint: ['footprint', 'case'], models: [{ path: 'Case.step' }] });
    }
    models.push([id, url.searchParams.get('local')]);
    if (id === 'Test:Missing') return new Response(null, { status: 204 });
    if (id === 'Test:Claim') claimed = true;
    return Response.json({ meshes: [geometry] });
  };
  try {
    const warm = (ids: string[], limit = 100) =>
      prepareOpeningPackages(
        ids.map(packageFor),
        new Set(['Test:Solid']),
        limit,
        control.signal,
        () => claimed,
      );
    await warm(
      ['JLCPCB:C9', 'NextPCB:2_3', 'Test:Solid', 'Test:Missing', 'Test:A', 'Test:A', 'Test:B'],
      9,
    );
    assert.deepEqual(details, ['Test:Missing', 'Test:A']);
    await previewModel('Test:A', 0, control.signal);
    await warm(['Test:A', 'Test:A', 'Test:Claim', 'Test:C']);
    assert.deepEqual(details, ['Test:Missing', 'Test:A', 'Test:Claim']);
    claimed = false;
    await warm(['Test:ClaimDetail', 'Test:D']);
    assert.deepEqual(details, ['Test:Missing', 'Test:A', 'Test:Claim', 'Test:ClaimDetail']);
    assert.deepEqual(models, [
      ['Test:Missing', '1'],
      ['Test:A', '1'],
      ['Test:Claim', '1'],
    ]);
    claimed = false;
    control.abort();
    await warm(['Test:Cancelled']);
    assert.equal(details.length, 4);
  } finally {
    globalThis.fetch = original;
    if (saved) Object.defineProperty(globalThis, 'window', saved);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('completed hash-addressed STEP templates stay local to one live scene', async () => {
  const control = new AbortController();
  const load = sceneStepTemplates<{ id: number }>(control.signal);
  const path = '${KIPRJMOD}/models/' + 'a'.repeat(64) + '.step';
  let id = 0;
  const build = async () => ({ id: ++id });
  await assert.rejects(
    load(path, async () => {
      throw new Error('invalid STEP');
    }),
    /invalid STEP/,
  );
  const first = await load(path, build);
  assert.equal(await load(path, build), first);
  assert.equal(id, 1);
  assert.notEqual(await load(path.replace('aaaa', 'bbbb'), build), first);
  const mutable = '${KIPRJMOD}/models/user.step';
  assert.notEqual(await load(mutable, build), await load(mutable, build));
  const other = sceneStepTemplates(new AbortController().signal);
  assert.notEqual(await other(path, build), first);
  control.abort();
  await assert.rejects(load(path, build), /cancelled/);
});
