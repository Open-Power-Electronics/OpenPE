import test from 'node:test';
import assert from 'node:assert/strict';
import { newModelCadObject, modelCadGeometryKey } from '../../lib/assembly/cad/geometry';
import { createEmptyPCB } from '../../lib/pcb/layout';
import {
  prepareOpeningCad,
  prepareModelCadPreview,
  validateModelCadPreview,
} from '../../components/assembly/cad/model-cad-preview';

const body = () => newModelCadObject(createEmptyPCB(), 'extrusion');
const meshes = () => [
  { attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] } },
];

test('CAD observations bind exact geometry and reject malformed meshes before admission', () => {
  const key = modelCadGeometryKey(body());
  const source = { shapeKey: key, meshes: meshes() };
  const parsed = validateModelCadPreview(source, key);
  parsed.meshes[0].attributes.position.array[0] = 500;
  assert.equal(source.meshes[0].attributes.position.array[0], 0);
  assert.throws(() => validateModelCadPreview(source, key + 'changed'), /match/);
  assert.throws(
    () => validateModelCadPreview({ ...source, meshes: [] }, key),
    /no supported solid/,
  );
  source.meshes[0].index.array[2] = 8;
  assert.throws(() => validateModelCadPreview(source, key), /invalid mesh/);
});

test('shared CAD observations cancel per consumer, preserve retry and isolate cached public arrays', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      openpe: {
        connection: async () => ({ base: 'http://cad.test', token: 'test' }),
      },
    },
  });
  let calls = 0;
  let cancelled = 0;
  let finish: (() => void) | undefined;
  globalThis.fetch = async (_url, options) => {
    calls++;
    const object = JSON.parse(String(options?.body)).object;
    await new Promise<void>((resolve, reject) => {
      finish = resolve;
      options?.signal?.addEventListener(
        'abort',
        () => {
          cancelled++;
          reject(options.signal?.reason);
        },
        { once: true },
      );
    });
    return new Response(
      JSON.stringify({ shapeKey: modelCadGeometryKey(object), meshes: meshes() }),
    );
  };
  try {
    const object = body();
    object.size.z = 17.31;
    const firstControl = new AbortController();
    const first = prepareModelCadPreview(object, firstControl.signal);
    const second = prepareModelCadPreview({ ...object, name: 'same geometry' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const rejected = assert.rejects(first, /cancelled/);
    firstControl.abort(new Error('consumer cancelled'));
    await rejected;
    assert.equal(cancelled, 0, 'another consumer retains shared work');
    finish!();
    const result = await second;
    result.meshes[0].attributes.position.array[0] = 999;
    const cached = await prepareModelCadPreview(object);
    assert.equal(cached.meshes[0].attributes.position.array[0], 0);
    assert.equal(calls, 1);

    const changed = { ...object, size: { ...object.size, z: 17.32 } };
    const control = new AbortController();
    const pending = prepareModelCadPreview(changed, control.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const aborted = assert.rejects(pending, /last consumer/);
    control.abort(new Error('last consumer'));
    await aborted;
    assert.equal(cancelled, 1);
    const retry = prepareModelCadPreview(changed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    finish!();
    assert.equal((await retry).meshes.length, 1);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('opening CAD work is bounded and cancellation leaves a live consumer with an exact preview', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection: async () => ({ base: 'http://cad.test', token: 'test' }) } },
  });
  const groups: number[][] = [];
  const requests: number[] = [];
  const opening = new AbortController();
  let cancelled = 0;
  globalThis.fetch = async (url, options) => {
    const data = JSON.parse(String(options?.body));
    if (String(url).endsWith('/model-cad/prepare')) {
      groups.push(data.objects.map((shape: ReturnType<typeof body>) => shape.size.z));
      return new Promise<never>((_, reject) => {
        options!.signal!.addEventListener('abort', () => {
          cancelled++;
          reject(options!.signal!.reason);
        });
      });
    }
    requests.push(data.object.size.z);
    return Response.json({ shapeKey: modelCadGeometryKey(data.object), meshes: meshes() });
  };
  try {
    const objects = Array.from({ length: 18 }, (_, i) => {
      const object = body();
      object.size.z = 100 + i;
      return object;
    });
    prepareOpeningCad([objects[0], ...objects], opening.signal);
    const first = prepareModelCadPreview(objects[0]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      groups.map((group) => group.length),
      [16],
    );
    assert.equal(new Set(groups.flat()).size, 16);
    assert.deepEqual(requests, []);
    opening.abort();
    assert.equal((await first).shapeKey, modelCadGeometryKey(objects[0]));
    assert.equal(cancelled, 1);
    assert.deepEqual(requests, [100]);
  } finally {
    opening.abort();
    globalThis.fetch = oldFetch;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a cold assembly queues unique shapes behind the two kernel slots and drops cancelled work', async () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      openpe: {
        connection: async () => ({ base: 'http://cad.test', token: 'test' }),
      },
    },
  });
  let active = 0,
    peak = 0;
  const calls: number[] = [];
  globalThis.fetch = async (_, options) => {
    const object = JSON.parse(String(options?.body)).object;
    calls.push(object.size.z);
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => setImmediate(resolve));
    active--;
    return new Response(
      JSON.stringify({ shapeKey: modelCadGeometryKey(object), meshes: meshes() }),
    );
  };
  try {
    const control = new AbortController();
    const jobs = [61, 62, 63, 64, 65, 66].map((z) => {
      const object = body();
      object.size.z = z;
      const promise = prepareModelCadPreview(object, z === 64 ? control.signal : undefined);
      return z === 64 ? assert.rejects(promise, /cancelled/) : promise;
    });
    control.abort(new Error('cancelled'));
    await Promise.all(jobs);
    assert.equal(peak, 2);
    assert.deepEqual(calls, [61, 62, 63, 65, 66]);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
