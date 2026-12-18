import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { buildSpiceDeck, defaultTransient } from '../plugins/spice-simulation/domain/spice';
import {
  captureSpiceCheckpoint,
  checkpointSupportError,
  createSpiceCheckpoints,
  resumeSpiceCheckpoint,
} from '../plugins/spice-simulation/host/spice-checkpoint.mjs';
import { readSpiceMeasurements } from '../plugins/spice-simulation/host/spice-measurement.mjs';
import { spiceRuntime } from '../plugins/spice-simulation/host/spice-runtime.mjs';
import { switchingStageFixture } from './fixtures/switching-stage';

const circuit = switchingStageFixture();
const deck = buildSpiceDeck(circuit, { ...defaultTransient(circuit), stop: 100e-6, step: 200e-9 });
const voltage = deck.traces[0];
const current = deck.traces.find((trace) => trace.label.startsWith('I(L1)'))!;
const testSolver = { version: 'test solver' };
const checkpointTime = 50e-6;
const pausedAt = 50.02e-6;
const completeCaptureLog = [
  'doAnalyses: pause requested',
  'run simulation interrupted',
  `time[length(time)-1] = ${pausedAt}`,
  'Snapshot saved to checkpoint.snap.',
].join('\r\n');

test('unsupported checkpoints and canceled requests fail before launching', async () => {
  assert.equal(checkpointSupportError(deck), '');
  const unsupportedDecks = [
    { ...deck, compatibility: 'ps' },
    { ...deck, modelIds: ['verified-model'] },
    {
      ...deck,
      netlist: deck.netlist.replace('OpenPE ideal switching transient', 'OpenPE vendor model'),
    },
    { ...deck, netlist: deck.netlist + '\nAx 1 0 model' },
    { ...deck, netlist: deck.netlist + '\nEk 1 0 POLY(2) 1 0 2 0 1' },
    { ...deck, netlist: deck.netlist + '\n.include foreign.lib' },
  ];
  const signal = new AbortController().signal;
  const noSolver = async () => {
    assert.fail('Unexpected solver execution');
  };
  for (const candidate of unsupportedDecks) {
    assert.match(checkpointSupportError(candidate), /ideal switching/);
    await assert.rejects(
      captureSpiceCheckpoint(
        { deck: candidate, solver: testSolver },
        { traces: [voltage], time: checkpointTime },
        signal,
        noSolver,
      ),
      /ideal switching/,
    );
  }
  await assert.rejects(
    captureSpiceCheckpoint(
      { deck, solver: testSolver },
      { traces: [voltage], time: deck.stop },
      signal,
      noSolver,
    ),
    /strictly within/,
  );
  await assert.rejects(
    captureSpiceCheckpoint(
      { deck, solver: testSolver },
      { traces: [voltage], time: checkpointTime },
      AbortSignal.abort(new Error('Canceled fixture')),
      noSolver,
    ),
    /Canceled fixture/,
  );
});

test('checkpoint capture requires a confirmed native pause and cleans temporary files', async () => {
  const signal = new AbortController().signal;
  const solver = (log: string, snapshot: Buffer) => async (directory: string, driver: string) => {
    const netlist = await readFile(path.join(directory, 'checkpoint-circuit.cir'), 'utf8');
    assert.match(netlist, /\.tran 2e-7 0\.0001 \S+ 2e-7\n/);
    assert.match(netlist, /^\.save v\(n[0-9]+\)$/m);
    assert.doesNotMatch(netlist, /^\.control$/m);
    assert.match(driver, /^stop when time > 0\.00005$/m);
    assert.match(driver, /^snsave checkpoint\.snap$/m);
    await writeFile(path.join(directory, 'checkpoint.snap'), snapshot);
    return log;
  };
  const capture = (launch: ReturnType<typeof solver>) =>
    captureSpiceCheckpoint(
      { deck, solver: testSolver },
      { traces: [voltage], time: checkpointTime },
      signal,
      launch,
    );
  const bytes = Buffer.from('mock snapshot bytes');
  let directory!: string;
  const result = await capture(async (dir, driver) => {
    directory = dir;
    return solver(completeCaptureLog, bytes)(dir, driver);
  });
  assert.equal(result.time, pausedAt);
  assert.equal(result.stop, deck.stop);
  assert.deepEqual(result.bytes, bytes);
  await assert.rejects(access(directory), /ENOENT/);

  await assert.rejects(
    capture(solver(completeCaptureLog.replace('pause requested', ''), bytes)),
    /did not pause/,
  );
  await assert.rejects(
    capture(solver(completeCaptureLog + '\nError: snapshot failed', bytes)),
    /could not create/,
  );
  await assert.rejects(capture(solver(completeCaptureLog, Buffer.alloc(0))), /storage limit/);
});

test('checkpoint storage is grant and execution bound with independent bytes and replacement', () => {
  const store = createSpiceCheckpoints();
  const checkpoint = {
    time: pausedAt,
    stop: deck.stop,
    maxStep: 200e-9,
    version: testSolver.version,
    traces: [voltage],
    bytes: Buffer.from([1, 2, 3]),
    netlist: deck.netlist,
  };
  const probes = voltage.targets?.slice(0, 1) ?? [];
  const created = store.save('first-grant', 'first-deck', checkpoint, probes);
  assert.equal(created.time, pausedAt);
  assert.deepEqual(created.probes, probes);
  assert.equal('bytes' in created || 'netlist' in created, false);
  checkpoint.bytes[0] = 9;
  const read = store.read('first-grant', created.id, 'first-deck');
  assert.deepEqual(read.bytes, Buffer.from([1, 2, 3]));
  read.bytes[0] = 8;
  assert.equal(store.read('first-grant', created.id, 'first-deck').bytes[0], 1);
  assert.throws(() => store.read('second-grant', created.id, 'first-deck'), /unavailable/);
  assert.throws(() => store.read('first-grant', created.id, 'changed-deck'), /have changed/);
  const second = store.save('second-grant', 'first-deck', checkpoint);
  const replaced = store.save('first-grant', 'first-deck', checkpoint);
  assert.throws(() => store.read('first-grant', created.id, 'first-deck'), /unavailable/);
  assert.equal(store.read('first-grant', replaced.id, 'first-deck').time, pausedAt);
  store.clear('first-grant');
  assert.equal(store.read('second-grant', second.id, 'first-deck').time, pausedAt);
  store.clear();
  assert.throws(() => store.read('second-grant', second.id, 'first-deck'), /unavailable/);
});

test('resume rejects fallback restarts and times or probes outside the saved state', async () => {
  const checkpoint = await captureSpiceCheckpoint(
    { deck, solver: testSolver },
    { traces: [voltage], time: checkpointTime },
    new AbortController().signal,
    async (directory: string) => {
      await writeFile(path.join(directory, 'checkpoint.snap'), Buffer.from([1, 2, 3]));
      return completeCaptureLog;
    },
  );
  const signal = new AbortController().signal;
  const noSolver = async () => assert.fail('Unexpected solver execution');
  for (const point of [
    { trace: current, time: 70e-6 },
    { trace: voltage, time: pausedAt },
  ])
    await assert.rejects(
      resumeSpiceCheckpoint(checkpoint, { points: [point], end: point.time }, signal, noSolver),
      /after the checkpoint/,
    );
  const points = [{ trace: voltage, time: 70e-6 }];
  for (const log of [
    'Error: Could not open checkpoint.snap for reading',
    'time[0] = 1e-8\ntime[length(time)-1] = 70.9e-6\npause requested',
  ])
    await assert.rejects(
      resumeSpiceCheckpoint(checkpoint, { points, end: 70e-6 }, signal, async () => log),
      /could not create or restore|did not resume through/,
    );
});

test(
  'bundled ngspice continues the compiled ideal Buck with native voltage and current samples',
  { skip: !process.env.OPENPE_TEST_NGSPICE },
  async () => {
    const runtime = spiceRuntime();
    const signal = new AbortController().signal;
    const execute = promisify(execFile);
    const identification = await execute(runtime.executable, ['-n', '--version'], {
      env: runtime.env,
      windowsHide: true,
      signal,
    });
    const version = `${identification.stdout}\n${identification.stderr}`.match(/ngspice-\d+/i)?.[0];
    assert.ok(version);
    const nativeLaunch = async (directory: string, driver: string) => {
      await writeFile(path.join(directory, 'circuit.cir'), driver);
      const { stdout, stderr } = await execute(runtime.executable, ['-n', '-b', 'circuit.cir'], {
        cwd: directory,
        env: runtime.env,
        windowsHide: true,
        signal,
      });
      return stdout + stderr;
    };
    const points = [
      { trace: voltage, time: 55.1e-6 },
      { trace: current, time: 60.125e-6 },
      { trace: voltage, time: 80e-6 },
    ];
    const finalPoint = { trace: voltage, time: deck.stop };
    const checkpoint = await captureSpiceCheckpoint(
      { deck, solver: { version } },
      { traces: [voltage, current], time: checkpointTime },
      signal,
      nativeLaunch,
    );
    const continued = await resumeSpiceCheckpoint(
      checkpoint,
      { points, end: points.at(-1)!.time },
      signal,
      nativeLaunch,
    );
    assert.ok(continued.resumedFrom > checkpointTime);
    assert.ok(continued.simulatedThrough > points.at(-1)!.time);
    assert.ok(continued.simulatedThrough < deck.stop);
    const finished = await resumeSpiceCheckpoint(
      checkpoint,
      { points: [finalPoint], end: finalPoint.time },
      signal,
      nativeLaunch,
    );
    assert.ok(Math.abs(finished.simulatedThrough - deck.stop) < 1e-12);

    const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-checkpoint-test-'));
    try {
      await writeFile(path.join(directory, 'verified.cir'), checkpoint.netlist);
      await nativeLaunch(
        directory,
        'OpenPE reference script\n.control\nsource verified.cir\nrun\nset filetype=binary\nwrite verified.raw all\nquit\n.endc\n.end\n',
      );
      const uninterrupted = await readSpiceMeasurements(
        path.join(directory, 'verified.raw'),
        { ...deck, traces: [voltage, current] },
        [...points, finalPoint],
        signal,
      );
      for (const [index, measured] of [
        ...continued.measurements,
        ...finished.measurements,
      ].entries()) {
        assert.equal(measured.time, uninterrupted[index].time);
        assert.equal(measured.unit, uninterrupted[index].unit);
        assert.match(measured.version, /ngspice-47/);
        assert.ok(Math.abs(measured.value - uninterrupted[index].value) < 1e-4);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
