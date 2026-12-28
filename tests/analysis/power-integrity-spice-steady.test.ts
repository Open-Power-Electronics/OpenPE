import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { SpiceImportSelection } from '../../plugins/power-integrity/domain/spice-import';
import {
  readSteadySpiceInputs,
  SpiceSteadyInputError,
} from '../../plugins/power-integrity/host/spice-steady.mjs';
import type { SpiceDeck } from '../../plugins/spice-simulation/domain/spice';

const deck: SpiceDeck = {
  netlist: '',
  stop: 5,
  assumptions: [],
  traces: [
    { vector: 'v(out)', unit: 'V', label: 'OUT' },
    { vector: 'v(ref)', unit: 'V', label: 'REF' },
    { vector: '@rload[i]', unit: 'A', label: 'RLOAD' },
    { vector: 'i(vsense)', unit: 'A', label: 'VSENSE' },
  ],
};
const selection: SpiceImportSelection = {
  resultId: 'native-result',
  startS: 0.4,
  endS: 4.4,
  positive: 'v(out)',
  negative: 'v(ref)',
  loads: [
    { index: 4, vector: 'i(vsense)', reverse: true },
    { index: 0, vector: '@rload[i]', reverse: false },
  ],
};
const times = [0.2, 0.3, 0.65, 1.12, 1.8, 2.01, 2.75, 3.2, 3.9, 4.17, 4.76, 5];

// Reorder raw columns and use ngspice's native current-vector wrapper.
function nativeRows(rows: number[][], senseUnit = 'current') {
  const header = [
    'Title: Steady import fixture',
    'Plotname: Transient Analysis',
    'Flags: real',
    'No. Variables: 5',
    `No. Points: ${rows.length}`,
    'Variables:',
    '0 time time',
    `1 i(vsense) ${senseUnit}`,
    '2 v(ref) voltage',
    '3 i(@rload[i]) current',
    '4 v(out) voltage',
    'Binary:',
    '',
  ].join('\n');
  const bytes = Buffer.alloc(rows.length * 40);
  rows.forEach(([time, positive, negative, load, sense], row) => {
    [time, sense, negative, load, positive].forEach((value, column) =>
      bytes.writeDoubleLE(value, row * 40 + column * 8),
    );
  });
  return Buffer.concat([Buffer.from(header), bytes]);
}

async function fixture(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-steady-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return path.join(directory, 'waveforms.raw');
}

test('completed SPICE import time-weights differential voltage and signed currents across native samples', async (t) => {
  const file = await fixture(t);
  await writeFile(
    file,
    nativeRows(
      times.map((time) => [time, 8 + 0.009 * time, 3 + 0.004 * time, 1.25, -2 - 0.004 * time]),
    ),
  );
  const imported = await readSteadySpiceInputs(file, deck, selection);
  // Integrating a linear ramp gives its value at the interval midpoint, even with irregular samples.
  assert.ok(Math.abs(imported.sourceVoltageV - 5.012) < 1e-12);
  assert.deepEqual(
    imported.loads.map(({ index }) => index),
    [4, 0],
  );
  assert.ok(Math.abs(imported.loads[0].currentA - 2.0096) < 1e-12);
  assert.equal(imported.loads[1].currentA, 1.25);

  const toGround = await readSteadySpiceInputs(file, deck, { ...selection, negative: null });
  assert.ok(Math.abs(toGround.sourceVoltageV - 8.0216) < 1e-12);
  const wrongCurrentDirection = {
    ...selection,
    loads: [{ ...selection.loads[0], reverse: false }],
  };
  await assert.rejects(
    readSteadySpiceInputs(file, deck, wrongCurrentDirection),
    /current direction/,
  );
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, positive: 'v(ref)', negative: 'v(out)' }),
    /probe polarity/,
  );
});

test('completed SPICE import admits stable switching ripple and rejects voltage or current drift', async (t) => {
  const file = await fixture(t);
  const ripple = Array.from({ length: 11 }, (_, i) => {
    const time = i / 2;
    return [time, i % 2 ? 11 : 9, 0, i % 2 ? 3 : -1, -2];
  });
  const whole = { ...selection, startS: 0, endS: 4 };
  await writeFile(file, nativeRows(ripple));
  assert.deepEqual(await readSteadySpiceInputs(file, deck, whole), {
    sourceVoltageV: 10,
    loads: [
      { index: 4, currentA: 2 },
      { index: 0, currentA: 1 },
    ],
  });

  await writeFile(
    file,
    nativeRows(ripple.map(([time, voltage, ...values]) => [time, voltage + time, ...values])),
  );
  await assert.rejects(
    readSteadySpiceInputs(file, deck, whole),
    /Source voltage is still changing/,
  );
  await writeFile(
    file,
    nativeRows(
      ripple.map(([time, voltage, negative, load, sense]) => [
        time,
        voltage,
        negative,
        load + time,
        sense,
      ]),
    ),
  );
  await assert.rejects(
    readSteadySpiceInputs(file, deck, whole),
    /Load 1 current is still changing/,
  );
});

test('completed SPICE import rejects incomplete time coverage, unresolved gaps and invalid intervals', async (t) => {
  const file = await fixture(t);
  const flat = (time: number) => [time, 5, 0, 1, -2];
  await writeFile(file, nativeRows(times.map(flat)));
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, startS: 0 }),
    /before the first SPICE sample/,
  );
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, endS: 5.1 }),
    /inside the completed SPICE run/,
  );
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, startS: 4, endS: 4 + Number.EPSILON * 4 }),
    /wider steady interval/,
  );

  await writeFile(file, nativeRows([...times.slice(0, -1), 4.999999].map(flat)));
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, endS: 5 }),
    /after the final SPICE sample/,
  );
  await writeFile(file, nativeRows([0.3, 0.7, 2.4, 3, 3.6, 4.2, 4.8, 5].map(flat)));
  await assert.rejects(readSteadySpiceInputs(file, deck, selection), /samples are too far apart/);
});

test('completed SPICE import requires generated trace IDs and valid native columns and samples', async (t) => {
  const file = await fixture(t);
  const rows = times.map((time) => [time, 5, 0, 1, -2]);
  await writeFile(file, nativeRows(rows));
  for (const invalid of [
    { ...selection, positive: 'v(missing)' },
    { ...selection, positive: 'V(out)' },
    { ...selection, negative: 'i(vsense)' },
    { ...selection, loads: [{ ...selection.loads[0], vector: 'v(out)' }] },
  ]) {
    await assert.rejects(readSteadySpiceInputs(file, deck, invalid), SpiceSteadyInputError);
  }
  await assert.rejects(
    readSteadySpiceInputs(file, deck, { ...selection, negative: selection.positive }),
    /different positive and negative voltage probes/,
  );
  await assert.rejects(readSteadySpiceInputs(file, deck, selection, AbortSignal.abort()), /abort/i);

  await writeFile(file, nativeRows(rows, 'voltage'));
  await assert.rejects(
    readSteadySpiceInputs(file, deck, selection),
    /Unexpected native waveform units/,
  );
  rows[rows.length - 1][3] = Infinity;
  await writeFile(file, nativeRows(rows));
  await assert.rejects(
    readSteadySpiceInputs(file, deck, selection),
    /non-monotonic native waveform samples/,
  );
});
