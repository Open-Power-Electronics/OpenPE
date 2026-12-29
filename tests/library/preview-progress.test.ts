import assert from 'node:assert/strict';
import test from 'node:test';
import { readPreviewResponse } from '../../lib/library/preview-response';
import { measuredBody, trackBytes, type LoadingProgress } from '../../lib/loading-progress';
import { readCatalogBytes, shareCatalogRead } from '../../server/library/online-fetch.mjs';

const signal = () => AbortSignal.timeout(5_000);
const part = { completed: 2, total: 4 };
const whole = { completed: 4, total: 4 };

test('a late preview receives the current position and owns only its own cancellation', async () => {
  const pending = new Map();
  const first = new AbortController();
  const reader = Promise.withResolvers<string>();
  const a: unknown[] = [], b: unknown[] = [];
  let running!: AbortSignal;
  let report!: (value: LoadingProgress) => void;
  const one = shareCatalogRead(pending, 'part', first.signal, (work: AbortSignal, notify: typeof report) => {
    running = work;
    report = notify;
    return reader.promise;
  }, (value: unknown) => a.push(value));
  report(part);
  const two = shareCatalogRead(pending, 'part', signal(), () => assert.fail('Duplicate read'),
    (value: unknown) => b.push(value));
  first.abort();
  report(whole);
  await assert.rejects(one, { name: 'AbortError' });
  assert.equal(running.aborted, false);
  reader.resolve('file');
  assert.equal(await two, 'file');
  assert.deepEqual(a, [part]);
  assert.deepEqual(b, [part, whole]);
  assert.equal(pending.size, 0);
  assert.equal(running.aborted, true);
});

test('a short transfer resets before retry and cannot become a completed preview', async () => {
  let calls = 0;
  const updates: unknown[] = [];
  const data = await readCatalogBytes('Test', async () =>
    new Response(++calls === 1 ? 'ab' : 'abcd', { headers: { 'content-length': '4' } }),
    'https://example.invalid/model', {}, 4, signal(), {
      onProgress: (value: unknown) => updates.push(value),
    });
  assert.equal(calls, 2);
  assert.equal(data.toString(), 'abcd');
  const initial = { completed: 0, total: 4 };
  assert.deepEqual(updates, [initial, part, undefined, initial, whole, undefined]);
});

test('a stalled model or PDF restarts once from byte zero, with a fresh progress denominator', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  for (const [retryStall, idle] of [['step', 6_000], ['pdf', 12_000]] as const) {
    let first!: ReadableStreamDefaultController<Uint8Array>;
    const attempts: AbortSignal[] = [];
    const updates: unknown[] = [];
    let stopped = 0;
    const fetcher = async (_url: string, init: RequestInit) => {
      attempts.push(init.signal!);
      if (attempts.length === 2) return new Response('fresh', { headers: { 'content-length': '5' } });
      return new Response(new ReadableStream({
        start(controller) { first = controller; },
        cancel() { stopped++; },
      }), { headers: { 'content-length': '4' } });
    };
    const reading = readCatalogBytes('Test', fetcher, 'https://example.invalid/file', {}, 8, signal(), {
      retryStall, onProgress: (value: unknown) => updates.push(value),
    });
    await settle();
    t.mock.timers.tick(idle - 1);
    first.enqueue(new Uint8Array([1, 2]));
    await settle();
    t.mock.timers.tick(idle - 1);
    assert.equal(attempts[0].aborted, false, 'A partial body resets the idle timer.');
    first.enqueue(new Uint8Array());
    await settle();
    t.mock.timers.tick(1);
    await settle();
    assert.equal(attempts[0].aborted, true);
    assert.equal(stopped, 1);
    t.mock.timers.tick(400);
    assert.equal((await reading).toString(), 'fresh');
    assert.equal(attempts.length, 2);
    assert.deepEqual(updates, [
      { completed: 0, total: 4 }, part, undefined,
      { completed: 0, total: 5 }, { completed: 5, total: 5 }, undefined,
    ]);
  }
});

test('an aborted second transfer cannot outlive its caller or start another retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const control = new AbortController();
  const second = Promise.withResolvers<void>();
  let requests = 0;
  let stopped = 0;
  const reading = readCatalogBytes('Test', async () => {
    if (++requests === 2) second.resolve();
    return new Response(new ReadableStream({ cancel() { stopped++; } }));
  }, 'https://example.invalid/file', {}, 8, control.signal, { retryStall: 'step' });
  await settle();
  t.mock.timers.tick(6_000);
  await settle();
  t.mock.timers.tick(400);
  await second.promise;
  await settle();
  t.mock.timers.tick(7_000);
  assert.equal(stopped, 1);
  control.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  assert.equal(stopped, 2);
  assert.equal(requests, 2);
});

test('no measured totals come from encoded responses, probes or streams of unknown length', async () => {
  for (const [headers, status, range] of [
    [{ 'content-encoding': 'gzip', 'content-length': '2' }, 200, false],
    [{ 'content-length': '4', 'content-range': 'bytes 0-3/4' }, 206, true],
    [{ 'content-length': '4' }, 200, true],
    [{}, 200, false],
  ] as const) {
    const bytes = await readCatalogBytes('Test', () => new Response('abcd', { headers, status }),
      'https://example.invalid/model', range ? { headers: { Range: 'bytes=0-99' } } : {}, 4, signal(),
      { onProgress: () => assert.fail('Unreliable denominator') });
    assert.equal(bytes.toString(), 'abcd');
  }
});

test('preview frames preserve split UTF-8, bound counts and surface a terminal asset error', async () => {
  const headers = { 'content-type': 'application/x-ndjson; charset=utf-8' };
  const read = (frames: object[]) => {
    const bytes = new TextEncoder().encode(frames.map((frame) => JSON.stringify(frame) + '\n').join(''));
    const stream = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    return readPreviewResponse(new Response(stream, { headers }), signal());
  };
  const result = { name: '22 µF ± 5 Ω' };
  assert.deepEqual(await read([{ type: 'progress', ...part }, { type: 'pending' }, { type: 'result', result }]), result);
  await assert.rejects(read([{ type: 'result', result }, { type: 'pending' }]), /after the final/);
  await assert.rejects(read([{ type: 'progress', ...part }]), /ended before/);
  await assert.rejects(read([{ type: 'error', error: 'Unavailable', code: 'OPENPE_LIBRARY_ASSET_UNAVAILABLE' }]),
    { code: 'OPENPE_LIBRARY_ASSET_UNAVAILABLE' });
  for (const value of [{ completed: 2, total: 1 }, { completed: -1 }, { total: 0 }, { total: 33 * 1024 * 1024 }])
    await assert.rejects(read([{ type: 'progress', ...part, ...value }]), /Invalid preview/);
  const tooMany = new Response('{"type":"pending"}\n'.repeat(205), { headers });
  await assert.rejects(readPreviewResponse(tooMany, signal()), /Too many preview updates/);
});

test('local file reads count actual bytes across files and cancel a stalled body', async () => {
  const updates: LoadingProgress[] = [];
  const advance = trackBytes(4, (value) => updates.push(value));
  const files = ['ab', 'cd'].map((value) =>
    measuredBody(new Response(value).body!, signal(), advance).text());
  assert.deepEqual(await Promise.all(files), ['ab', 'cd']);
  assert.deepEqual(updates, [part, whole]);
  const controller = new AbortController();
  const cancelled = Promise.withResolvers<void>();
  const stalled = new ReadableStream({ cancel: () => cancelled.resolve() });
  const reading = measuredBody(stalled, controller.signal, advance).arrayBuffer();
  controller.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  await cancelled.promise;
});
