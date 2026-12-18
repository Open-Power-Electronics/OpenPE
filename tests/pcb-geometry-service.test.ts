import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import {
  awaitPCBGeometry,
  configurePCBGeometry,
  preparePCBGeometry,
} from '../components/pcbGeometryRuntime';

test('only the fixed compiler worker gets Wasm compilation on the production origin', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'openpe-geometry-'));
  const service = await startServer({ dataDir, staticDir: path.resolve('public') });
  try {
    const compiler = '/pcb-geometry-worker.js';
    const asset = '/pcb-geometry.wasm';
    const fetchAs = (url: string, destination: string, origin = service.base) =>
      fetch(service.base + url, { headers: { 'Sec-Fetch-Dest': destination, Origin: origin } });
    const policy = (response: Response) => response.headers.get('content-security-policy') ?? '';
    const worker = await fetchAs(compiler, 'worker');
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get('vary') ?? '', /Sec-Fetch-Dest/i);
    assert.match(policy(worker), /script-src 'wasm-unsafe-eval'; connect-src 'self'/);
    assert.doesNotMatch(policy(worker), /'unsafe-eval'|'unsafe-inline'/);
    assert.equal(await worker.text(), await readFile('public' + compiler, 'utf8'));
    for (const dest of ['script', 'document', 'sharedworker', 'empty']) {
      const ordinary = await fetchAs(compiler, dest);
      assert.match(policy(ordinary), /default-src 'self'/);
      assert.doesNotMatch(policy(ordinary), /unsafe-eval/);
      await ordinary.body?.cancel();
    }
    const response = await fetchAs(asset, 'worker');
    assert.equal(response.status, 200);
    assert.doesNotMatch(policy(response), /unsafe-eval/);
    assert.match(response.headers.get('content-type') ?? '', /^application\/wasm/);
    const module = await WebAssembly.compileStreaming(response);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    assert.equal((await fetchAs(compiler, 'worker', 'https://foreign.invalid')).status, 403);
  } finally {
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('cancelling one calculation leaves another Workbench free to use the compiled code', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  const module = await WebAssembly.compile(
    Uint8Array.from(await readFile('public/pcb-geometry.wasm')),
  );
  const created: Compiler[] = [];
  class Compiler {
    stopped = false;
    onmessage?: (event: { data: WebAssembly.Module }) => void;
    constructor(readonly url: string) {
      created.push(this);
    }
    terminate() {
      this.stopped = true;
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: Compiler });
  const warm = preparePCBGeometry();
  const first = new AbortController();
  const cancelled = awaitPCBGeometry(first.signal);
  first.abort(new Error('Closed project'));
  await assert.rejects(cancelled, /Closed project/);
  assert.equal(created.length, 1);
  assert.equal(created[0].url, '/pcb-geometry-worker.js');
  assert.equal(created[0].stopped, false);
  const next = awaitPCBGeometry(new AbortController().signal);
  created[0].onmessage!({ data: module });
  await Promise.all([warm, next]);
  assert.equal(created[0].stopped, true);
  assert.equal(created.length, 1);
  let posted: unknown,
    stopped = false;
  const worker = {
    postMessage(value: unknown) {
      posted = value;
    },
    terminate() {
      stopped = true;
    },
  };
  configurePCBGeometry(worker as unknown as Worker);
  assert.equal(posted, module);
  assert.equal(stopped, false);
  worker.postMessage = () => {
    throw new Error('Clone failed');
  };
  assert.throws(() => configurePCBGeometry(worker as unknown as Worker), /Clone failed/);
  assert.equal(stopped, true);
});
