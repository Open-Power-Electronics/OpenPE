import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { found, workspace } from '../fixtures/project-folder';

type Pause = { wall: number; cpu: number };

// One short scheduling delay is possible even on an otherwise idle hosted VM.
// A busy main thread, repeated stalls or one long stall always fail.
function checkPauses(pauses: Pause[]) {
  const slow = pauses.filter(({ wall }) => wall >= 100);
  assert.ok(
    slow.length <= 1 && slow.every(({ wall, cpu }) => wall < 150 && cpu < 100),
    `Main thread stalls (ms): ${JSON.stringify(slow)}`,
  );
}

test('only one short pause with low main-thread CPU time is tolerated', () => {
  const delayed = { wall: 127, cpu: 9 };
  checkPauses([{ wall: 99, cpu: 94 }, delayed]);
  assert.throws(() => checkPauses([delayed, { wall: 100, cpu: 8 }]), /stalls/);
  assert.throws(() => checkPauses([{ wall: 150, cpu: 8 }]), /stalls/);
  assert.throws(() => checkPauses([{ wall: 127, cpu: 100 }]), /stalls/);
});

async function observe<T>(action: () => Promise<T>) {
  const pauses: Pause[] = [];
  const started = performance.now();
  let last = started;
  let previous = process.threadCpuUsage();
  const sample = () => {
    const now = performance.now();
    const current = process.threadCpuUsage();
    const cpu = (current.user - previous.user + current.system - previous.system) / 1000;
    pauses.push({ wall: now - last, cpu });
    last = now;
    previous = current;
  };
  const timer = setInterval(sample, 5);
  try {
    const result = await action();
    // Include a synchronous stall just before resolution, even if no timer fired.
    sample();
    return { result, pauses, elapsed: last - started };
  } finally {
    clearInterval(timer);
  }
}

test('searching 50,000 files leaves the main process free and stops when asked', async (t) => {
  const { at, search } = await workspace(t);
  const text = 'Layout notes for the converter.\n'.repeat(30);
  for (let group = 0; group < 250; group++) {
    const directory = at(`docs/part-${group % 10}/group-${group}`);
    mkdirSync(directory, { recursive: true });
    for (let i = 0; i < 200; i++) writeFileSync(path.join(directory, `note-${i}.md`), text);
  }
  writeFileSync(at('docs/part-9/group-249/last.md'), 'Keep the probe area free.\n');
  const searching = await observe(() => search('probe area'));
  const longest = searching.pauses.reduce((a, b) => (a.wall > b.wall ? a : b));
  t.diagnostic(
    `${Math.round(searching.elapsed)} ms, longest pause ${longest.wall.toFixed(1)} ms (${longest.cpu.toFixed(1)} ms main-thread CPU)`,
  );
  assert.ok(searching.elapsed < 5500);
  checkPauses(searching.pauses);
  // A slow computer may run out of time, and then has to say so.
  if (searching.result.complete)
    assert.deepEqual(found(searching.result), ['part-9/group-249/last.md']);
  else assert.match(searching.result.notes.join(), /Stopped after 5 seconds/);
  const control = new AbortController();
  const cancelling = await observe(() => {
    setTimeout(() => control.abort(new Error('cancelled')), 100);
    return search('absent', {}, { signal: control.signal }).catch((error: Error) => error.message);
  });
  t.diagnostic(`cancelled after ${Math.round(cancelling.elapsed)} ms`);
  assert.equal(cancelling.result, 'cancelled');
  assert.ok(cancelling.elapsed < 1000);
  const settled = performance.now() + 2000;
  const workers = () => process.getActiveResourcesInfo().filter((name) => /Worker/.test(name));
  while (workers().length && performance.now() < settled)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(workers(), [], 'The search itself ended too.');
});
