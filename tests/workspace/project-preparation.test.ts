import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareBoardSource,
  scheduleProjectSteps,
} from '../../components/project/project-preparation';

test('optional opening work yields between idle slices and cancels outstanding steps', (t) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'window', saved);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const queued = new Map<number, IdleRequestCallback>();
  let id = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      requestIdleCallback(callback: IdleRequestCallback) {
        queued.set(++id, callback);
        return id;
      },
      cancelIdleCallback(handle: number) {
        queued.delete(handle);
      },
    },
  });
  const start = () => {
    assert.equal(queued.size, 1);
    const callback = queued.get(id)!;
    queued.delete(id);
    return callback;
  };
  const expired = { didTimeout: true, timeRemaining: () => 0 };
  let steps = 0;
  let settled = 0;
  const open = () =>
    scheduleProjectSteps(
      () => ++steps === 4,
      (error) => {
        assert.ifError(error);
        settled++;
      },
      'background',
    );
  const first = open();
  assert.equal(steps, 0);
  start()(expired);
  assert.equal(steps, 1);
  const late = queued.get(id)!;
  first.cancel();
  assert.equal(queued.size, 0);
  late(expired);
  first.finish();
  assert.equal(steps, 1);
  assert.equal(settled, 1);
  const next = open();
  start()({ didTimeout: false, timeRemaining: () => 0.1 });
  assert.equal(steps, 2);
  next.finish();
  assert.equal(steps, 4);
  assert.equal(queued.size, 0);
  assert.equal(settled, 2);
});

test('a requested board edit starts without waiting for idle work and still honours cancellation', async () => {
  const controller = new AbortController();
  const events: string[] = [];
  let done = false;
  await prepareBoardSource(
    () => {
      events.push('step');
      if (done) return true;
      done = true;
      return false;
    },
    controller.signal,
    () => events.push('validated'),
  );
  assert.deepEqual(events, ['step', 'validated', 'step']);
  const late = prepareBoardSource(
    () => assert.fail('cancelled edit ran'),
    controller.signal,
    () => assert.fail('cancelled edit published validation'),
  );
  controller.abort();
  await assert.rejects(late, { name: 'AbortError' });
});
