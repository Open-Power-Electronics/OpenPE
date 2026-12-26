import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { found, workspace } from './fixtures/project-folder';

test('searching 50,000 files leaves the main process free and stops when asked', async (t) => {
  const { at, query } = await workspace(t);
  const text = 'Layout notes for the converter.\n'.repeat(30);
  for (let group = 0; group < 250; group++) {
    const directory = at(`docs/part-${group % 10}/group-${group}`);
    mkdirSync(directory, { recursive: true });
    for (let i = 0; i < 200; i++) writeFileSync(path.join(directory, `note-${i}.md`), text);
  }
  writeFileSync(at('docs/part-9/group-249/last.md'), 'Keep the probe area free.\n');
  const observe = async (action: () => Promise<any>) => {
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 5);
    const started = last;
    const result = await action();
    clearInterval(timer);
    return { result, longest, elapsed: performance.now() - started };
  };
  const searching = await observe(() => query({ kind: 'search', query: 'probe area' }));
  t.diagnostic(
    `${Math.round(searching.elapsed)} ms, longest pause ${searching.longest.toFixed(1)}`,
  );
  assert.ok(searching.elapsed < 5500);
  assert.ok(searching.longest < 100, `The main process paused for ${searching.longest} ms.`);
  // A slow computer may run out of time, and then has to say so.
  if (searching.result.complete)
    assert.deepEqual(found(searching.result), ['part-9/group-249/last.md']);
  else assert.match(searching.result.notes.join(), /Stopped after 5 seconds/);
  const control = new AbortController();
  const cancelling = await observe(() => {
    setTimeout(() => control.abort(new Error('cancelled')), 100);
    return query({ kind: 'search', query: 'absent' }, { signal: control.signal }).catch(
      (error: Error) => error.message,
    );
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
