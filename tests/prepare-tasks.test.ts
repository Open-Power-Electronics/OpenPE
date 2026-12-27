import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareTasks } from '../scripts/prepare-tasks.mjs';

test('preparation bounds active work and processes each input once', async () => {
  const started: number[] = [];
  let active = 0;
  let peak = 0;
  await prepareTasks([1, 2, 3, 4, 5], 2, async (id: number) => {
    started.push(id);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
  });
  assert.equal(peak, 2);
  assert.deepEqual(started, [1, 2, 3, 4, 5]);
  await assert.rejects(
    prepareTasks([1], 0, () => {}),
    RangeError,
  );
});

test('a failed download stops queued work and waits for active writers before cleanup', async () => {
  const started: number[] = [];
  const writer = Promise.withResolvers<void>();
  const failed = new Error('transfer failed');
  let settled = false;
  const pending = prepareTasks([1, 2, 3], 2, async (id: number) => {
    started.push(id);
    if (id === 2) throw failed;
    await writer.promise;
  }).finally(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  writer.resolve();
  await assert.rejects(pending, (error) => error === failed);
  assert.deepEqual(started, [1, 2]);
});
