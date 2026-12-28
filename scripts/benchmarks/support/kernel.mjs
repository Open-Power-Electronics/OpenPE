import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';
import { buildOpenPEKernel, cargoKernel } from '../../build-openpe-kernel.mjs';
import { observeOpenPEKernel } from '../../test-support/kernel-observer.mjs';
import * as typescript from './kernel-operations.mjs';

export async function prepareKernelBenchmark(observedEntries) {
  cargoKernel([['test']]);
  await buildOpenPEKernel(true);
  const bytes = await readFile('public/openpe-kernel.wasm');
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);

  // Scoped imports give Rust its own module state without a production
  // switch to uninstall a kernel or reset immutable project caches.
  const rust = await tsImport('./kernel-operations.mjs', import.meta.url);
  assert.notEqual(typescript.installOpenPEKernel, rust.installOpenPEKernel);
  observeOpenPEKernel(observedEntries);
  rust.installOpenPEKernel(module);
  for (const key of ['layoutKernel', 'schematicKernel', 'assemblyKernel']) {
    assert.equal(typescript[key], undefined);
    assert.ok(rust[key]);
  }
  return { module, typescript, rust, calls: globalThis.__openpeKernelCalls };
}

const warmups = 3;
const samples = 12;

export function medianMs(times) {
  assert.equal(times.length, samples);
  times.sort((a, b) => a - b);
  return +((times[samples / 2 - 1] + times[samples / 2]) / 2).toFixed(4);
}

export function* measurementOrder(tests) {
  const entries = Object.entries(tests);
  for (let i = 0; i < warmups + samples; i++) {
    for (const [key, run] of entries) yield { key, run, timed: i >= warmups };
    entries.push(entries.shift());
  }
}

export function measureTimes(tests, expected, inspect = (result) => result, entry) {
  const timings = Object.fromEntries(Object.keys(tests).map((key) => [key, []]));
  const calls = globalThis.__openpeKernelCalls;
  for (const { key, run, timed } of measurementOrder(tests)) {
    const before = entry ? (calls[entry] ?? 0) : 0;
    const start = performance.now();
    const outputs = run();
    const elapsed = performance.now() - start;
    if (entry)
      assert.equal((calls[entry] ?? 0) > before, key === 'wasmWithPacking', entry + ' in ' + key);
    assert.deepEqual(inspect(outputs), expected);
    if (timed) timings[key].push(elapsed);
  }
  return Object.fromEntries(Object.entries(timings).map(([k, a]) => [k, medianMs(a)]));
}

export function compareKernel({ typescript, rust }, entry, run, inspect = (result) => result) {
  const tests = {
    typescript: () => run(typescript),
    wasmWithPacking: () => run(rust),
  };
  return measureTimes(tests, inspect(tests.typescript()), inspect, entry);
}
