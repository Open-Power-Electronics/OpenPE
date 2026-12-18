import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSpiceSettleMonitor,
  validateSpiceSettleWindow,
} from '../plugins/spice-simulation/host/spice-settle.mjs';

const window = {
  period: 1,
  startTime: 0,
  cycles: 2,
  meanTolerance: 0,
  rippleLimit: 4,
};

test('steady measurement interpolates phase boundaries and weights irregular samples by time', () => {
  const monitor = createSpiceSettleMonitor({ ...window, startTime: 0.25, meanTolerance: 1e-12 });
  assert.equal(monitor.accept([0, 0]), null);
  assert.equal(monitor.accept([0.125, 1]), null);
  assert.equal(monitor.accept([0.5, 4]), null);
  assert.equal(monitor.accept([0.75, 2]), null);
  assert.equal(monitor.accept([1, 0]), null);
  assert.equal(monitor.accept([1.5, 4]), null);
  assert.deepEqual(monitor.result, { settled: false, cycles: 1 });
  assert.equal(monitor.accept([2, 0]), null);
  const settled = monitor.accept([2.5, 4]);
  assert.ok(settled && typeof settled.meanDrift === 'number' && settled.meanDrift < 1e-12);
  assert.deepEqual(
    { ...settled, meanDrift: 0 },
    {
      settled: true,
      start: 0.25,
      end: 2.25,
      mean: 2,
      min: 0,
      max: 4,
      ripple: 4,
      meanDrift: 0,
      cycles: 2,
    },
  );
  assert.deepEqual(monitor.result, settled);
  assert.deepEqual(monitor.accept([3, 10]), settled);
});

test('steady measurement checks the entire mean range and shifts the window as new cycles complete', () => {
  const monitor = createSpiceSettleMonitor({ ...window, cycles: 3, meanTolerance: 1.1 });
  for (const time of [0, 1, 2, 3]) assert.equal(monitor.accept([time, time]), null);
  assert.deepEqual(monitor.result, {
    settled: false,
    start: 0,
    end: 3,
    mean: 1.5,
    min: 0,
    max: 3,
    ripple: 3,
    meanDrift: 2,
    cycles: 3,
  });
  assert.equal(monitor.accept([4, 3]), null);
  assert.equal(monitor.accept([5, 3])?.settled, true);
  assert.equal(monitor.result.start, 2);
  assert.equal(monitor.result.meanDrift, 0.5);
});

test('ripple can fail even when the average voltage is stable', () => {
  const monitor = createSpiceSettleMonitor({ ...window, rippleLimit: 3 });
  monitor.accept([0, 0]);
  monitor.accept([0.5, 4]);
  monitor.accept([1, 0]);
  monitor.accept([1.5, 4]);
  assert.equal(monitor.accept([2, 0]), null);
  assert.equal(monitor.result.settled, false);
  assert.equal(monitor.result.meanDrift, 0);
  assert.equal(monitor.result.ripple, 4);
});

test('partial startup cycles and gaps cannot supply complete consecutive cycles', () => {
  const monitor = createSpiceSettleMonitor(window);
  for (const time of [0.1, 1, 1.25, 2]) assert.equal(monitor.accept([time, 3]), null);
  assert.deepEqual(monitor.result, { settled: false, cycles: 1 });
  assert.equal(monitor.accept([4, 3]), null);
  assert.deepEqual(monitor.result, { settled: false, cycles: 0 });
  assert.equal(monitor.accept([5, 3]), null);
  assert.equal(monitor.accept([6, 3])?.settled, true);
  assert.equal(monitor.result.start, 4);
  assert.equal(monitor.result.end, 6);
});

test('decimal cycle boundaries can coincide with the final solver time', () => {
  const definition = { ...window, period: 0.1, cycles: 3 };
  assert.doesNotThrow(() => validateSpiceSettleWindow(definition, 0.3));
  const monitor = createSpiceSettleMonitor(definition);
  for (const time of [0, 0.1, 0.2]) assert.equal(monitor.accept([time, 1]), null);
  assert.equal(monitor.accept([0.3, 1])?.settled, true);
  assert.equal(monitor.result.end, 0.3);
});

test('steady measurement rejects invalid timing, tolerances and native results', () => {
  for (const overrides of [
    { period: 0 },
    { startTime: -1 },
    { cycles: 1 },
    { cycles: 65 },
    { cycles: 3.5 },
    { meanTolerance: Number.NaN },
    { rippleLimit: -1 },
  ])
    assert.throws(() => validateSpiceSettleWindow({ ...window, ...overrides }, 2));
  assert.throws(() => validateSpiceSettleWindow(window, 1.9), /Duration/);
  assert.throws(() => validateSpiceSettleWindow({ ...window, period: Number.MIN_VALUE }, 1));
  const monitor = createSpiceSettleMonitor(window);
  assert.throws(() => monitor.accept([-1, 1]), /waveform sample/);
  assert.throws(() => monitor.accept([0, Infinity]), /waveform sample/);
  monitor.accept([0, 1]);
  assert.throws(() => monitor.accept([0, 1]), /waveform sample/);
});
