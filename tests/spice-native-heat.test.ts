import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SpiceDeck } from '../plugins/spice-simulation/domain/spice';
import { readNativeSpiceRows } from '../plugins/spice-simulation/host/spice-raw.mjs';
import {
  createSpiceMeasurementCache,
  readSpiceMeasurements,
} from '../plugins/spice-simulation/host/spice-measurement.mjs';
import {
  parseWaveforms,
  readNativeSpiceDissipation,
} from '../plugins/spice-simulation/host/spice-waveforms.mjs';

const deck: SpiceDeck = {
  netlist: '',
  stop: 1,
  assumptions: [],
  traces: [
    { label: 'Voltage', vector: 'v(out)', unit: 'V' },
    {
      label: 'Current',
      vector: 'i(r1)',
      unit: 'A',
      dissipation: {
        positivePin: '1',
        negativePin: '2',
        positiveNode: 'out',
        negativeNode: '0',
        method: 'resistor',
      },
    },
  ],
};
function nativeRows(rows: number[][], changeHeader = (header: string) => header) {
  const header = changeHeader(
    `Title: Heat fixture\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: 3\nNo. Points: ${rows.length}\nVariables:\n0 time time\n1 i(r1) current\n2 v(out) voltage\nBinary:\n`,
  );
  const data = Buffer.alloc(rows.length * 24);
  rows.forEach(([time, voltage, current], index) => {
    data.writeDoubleLE(time, index * 24);
    data.writeDoubleLE(current, index * 24 + 8);
    data.writeDoubleLE(voltage, index * 24 + 16);
  });
  return Buffer.concat([Buffer.from(header), data]);
}

test('point measurement interpolates native rows and rejects a time outside their bracket', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-point-'));
  const file = path.join(directory, 'waveforms.raw');
  const measurementDeck = { ...deck, traces: [deck.traces[0]] };
  const header = Buffer.from(
    'Title: Point fixture\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: 2\nNo. Points: 2\nVariables:\n0 time time\n1 v(out) voltage\nBinary:\n',
  );
  const values = Buffer.alloc(32);
  [0.75, 4, 1, 10].forEach((value, index) => values.writeDoubleLE(value, index * 8));
  const signal = new AbortController().signal;
  const sample = async (time: number) =>
    (
      await readSpiceMeasurements(file, measurementDeck, [{ time, trace: deck.traces[0] }], signal)
    )[0];
  try {
    await writeFile(file, Buffer.concat([header, values]));
    assert.deepEqual(await sample(0.875), {
      time: 0.875,
      value: 7,
      vector: 'v(out)',
      label: 'Voltage',
      unit: 'V',
      bracket: [0.75, 1],
    });
    assert.deepEqual((await sample(1)).bracket, [1, 1]);
    await assert.rejects(sample(0.7), /outside/);
    await writeFile(file, Buffer.concat([header, values.subarray(0, -8)]));
    await assert.rejects(sample(0.875), /Incomplete/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('batch samples retain input order and cache only a matching completed set', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-batch-'));
  const file = path.join(directory, 'waveforms.raw');
  const signal = new AbortController().signal;
  try {
    await writeFile(
      file,
      nativeRows([
        [0, 0, 0],
        [0.5, 2, 4],
        [1, 4, 8],
      ]),
    );
    const points = [
      { trace: deck.traces[1], time: 0.75 },
      { trace: deck.traces[0], time: 0.25 },
      { trace: deck.traces[0], time: 0.5 },
    ];
    const results = await readSpiceMeasurements(file, deck, points, signal);
    assert.deepEqual(
      results.map(({ value, bracket }) => [value, bracket]),
      [
        [6, [0.5, 1]],
        [1, [0, 0.5]],
        [2, [0.5, 0.5]],
      ],
    );
    const cache = createSpiceMeasurementCache();
    cache.set('grant', 'one', results);
    const renamed = { ...points[1], trace: { ...points[1].trace, label: 'New caption' } };
    const reused = cache.get('grant', 'one', [renamed, points[0]])!;
    assert.deepEqual(reused, [{ ...results[1], label: 'New caption' }, results[0]]);
    reused[0].bracket[0] = 50;
    assert.deepEqual(cache.get('grant', 'one', points), results);
    assert.equal(cache.get('other', 'one', points), null);
    assert.equal(cache.get('grant', 'another', points), null);
    assert.equal(cache.get('grant', 'one', [{ ...points[0], time: 0.74 }]), null);
    cache.clear();
    assert.equal(cache.get('grant', 'one', points), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('native switching samples retain positive heat when interpolated display V/I creates negative power', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-heat-'));
  const file = path.join(directory, 'waveforms.raw');
  try {
    const rows = [[0, 0, 0]];
    for (let i = 0; i <= 10; i++) rows.push([0.8 + i * 0.02, i % 2 ? -10 : 1, i % 2 ? -1 : 10]);
    await writeFile(file, nativeRows(rows));
    const heat = await readNativeSpiceDissipation(file, deck);
    assert.equal(heat!.sampleCount, rows.length);
    assert.equal(heat!.startS, 0.8);
    assert.equal(heat!.endS, 1);
    assert.ok(Math.abs(heat!.powers[0].powerW - 10) < 1e-10);
    const uic = rows.map((row, index) => (index === 0 ? [1e-11, ...row.slice(1)] : row));
    await writeFile(file, nativeRows(uic));
    const uicHeat = await readNativeSpiceDissipation(file, deck);
    assert.equal(uicHeat!.sampleCount, uic.length);
    assert.ok(Math.abs(uicHeat!.powers[0].powerW - 10) < 1e-10);
    const linearized = parseWaveforms(
      'time v(out) i(r1)\n0 0 0\n0.8 1 10\n0.85 -4.5 4.5\n0.9 -10 -1\n0.95 -4.5 4.5\n1 1 10\n',
      deck,
    );
    assert.ok(linearized.dissipation!.powers[0].powerW < 0);
    assert.notEqual(heat!.powers[0].powerW, linearized.dissipation!.powers[0].powerW);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('native heat includes every accepted row beyond display limits and retains signed window weighting', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-heat-count-'));
  const file = path.join(directory, 'waveforms.raw');
  try {
    const rows = Array.from({ length: 210001 }, (_, i) => [i / 210000, 10, i % 20 === 0 ? 20 : 0]);
    await writeFile(file, nativeRows(rows));
    const heat = await readNativeSpiceDissipation(file, deck);
    assert.equal(heat!.sampleCount, rows.length);
    assert.ok(Math.abs(heat!.powers[0].powerW - 10) < 1e-8);
    await writeFile(
      file,
      nativeRows([
        [0, 10, -2],
        [0.5, 10, -2],
        [1.0000001, 10, -4],
      ]),
    );
    const signed = await readNativeSpiceDissipation(file, deck);
    assert.ok(Math.abs(signed!.powers[0].powerW + 35.99999680000064) < 1e-9);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('completed native heat rejects malformed headers, incomplete rows, invalid samples and cancellation', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-heat-invalid-'));
  const file = path.join(directory, 'waveforms.raw');
  const rows = [
    [0, 1, 1],
    [0.8, 1, 1],
    [1, 1, 1],
  ];
  const valid = nativeRows(rows);
  try {
    const malformed = [
      valid.subarray(0, valid.length - 1),
      valid.subarray(0, valid.length - 24),
      Buffer.concat([valid, Buffer.alloc(24)]),
      nativeRows(rows, (header) => header.replace('v(out)', 'v(missing)')),
      nativeRows(rows, (header) => header.replace('1 i(r1)', '7 i(r1)')),
      nativeRows(rows, (header) => header.replace('i(r1) current', 'v(out) voltage')),
      nativeRows(rows, (header) => header.replace('v(out) voltage', 'v(out) current')),
      nativeRows(rows, (header) => header.replace('Flags: real', 'Flags: complex')),
      nativeRows([
        [0, 1, 1],
        [0.8, NaN, 1],
        [1, 1, 1],
      ]),
      nativeRows([
        [0, 1, 1],
        [0.8, 1, Infinity],
        [1, 1, 1],
      ]),
      nativeRows([
        [0, 1, 1],
        [0.8, 1, 1],
        [0.8, 1, 1],
      ]),
      nativeRows([
        [0.81, 1, 1],
        [0.9, 1, 1],
        [1, 1, 1],
      ]),
      nativeRows([
        [0, 1, 1],
        [0.8, 1, 1],
        [0.99, 1, 1],
      ]),
    ];
    for (const bytes of malformed) {
      await writeFile(file, bytes);
      await assert.rejects(readNativeSpiceDissipation(file, deck), /native waveform/i);
    }
    await writeFile(file, valid);
    await assert.rejects(readNativeSpiceDissipation(file, deck, AbortSignal.abort()), /abort/i);
    const control = new AbortController();
    let received = 0;
    await assert.rejects(
      readNativeSpiceRows(
        file,
        deck,
        () => {
          received++;
          control.abort();
        },
        control.signal,
      ),
      /abort/i,
    );
    assert.equal(received, 1);
    const missingTerminal: SpiceDeck = {
      ...deck,
      traces: deck.traces.map((trace) =>
        trace.dissipation
          ? { ...trace, dissipation: { ...trace.dissipation, negativeNode: 'missing' } }
          : trace,
      ),
    };
    await assert.rejects(readNativeSpiceDissipation(file, missingTerminal), /terminal voltage/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('packed native bench samples preserve aliases, sign, native time and all samples', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openpe-packed-wave-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'test.raw');
  const { readHeadlessBenchSamples } = await import('../scripts/headless-transient.mjs');
  await writeFile(
    file,
    nativeRows([
      [0, 2, 0.3],
      [0.4, 3, -0.5],
      [1, 4, 1.5],
    ]),
  );
  const measurement = { vectors: { a: 'v(out)', b: 'i(r1)', aliasB: 'i(r1)' }, signs: { b: -1 } };
  const standard = await readHeadlessBenchSamples(file, deck, measurement);
  const packed = await readHeadlessBenchSamples(file, deck, measurement, { packedSamples: true });
  assert.ok(Array.isArray(standard.time));
  assert.ok(packed.time instanceof Float64Array);
  assert.deepEqual(Array.from(packed.time), standard.time);
  for (const name of Object.keys(measurement.vectors))
    assert.deepEqual(Array.from(packed.signals[name]), standard.signals[name]);
  assert.deepEqual(Array.from(packed.signals.b), [-0.3, 0.5, -1.5]);
  assert.deepEqual(Array.from(packed.signals.aliasB), [0.3, -0.5, 1.5]);
  await assert.rejects(
    readHeadlessBenchSamples(
      file,
      deck,
      { vectors: { unknown: 'v(no)' } },
      { packedSamples: true },
    ),
    /missing a bench waveform/,
  );
});
