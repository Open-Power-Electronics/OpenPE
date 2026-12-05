// Opt-in comparison with the bundled solver and offline LM2596 model.
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { projectFromNativeFiles } from '../lib/project';
import { defaultTransient } from '../plugins/spice-simulation/domain/spice';
import { buildSpiceDeck } from '../plugins/spice-simulation/host/spice-format.mjs';
import { runSimulation, runSpiceMeasurement } from '../plugins/spice-simulation/host/spice.mjs';
import { readNativeSpiceRows } from '../plugins/spice-simulation/host/spice-raw.mjs';
import { readProjectModelFile } from '../server/project-model-files.mjs';
import { projectSimulationModels } from '../server/project-models.mjs';
import { createProjectSpiceStore } from '../server/project-spice-files.mjs';

const repeats = Number(process.argv[2] ?? 3);
assert.ok(Number.isInteger(repeats) && repeats > 0, 'Specify a positive run count.');
const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const stem = 'lm2596-to220-5-buck';
const file = path.resolve('examples', stem, stem + '.kicad_pro');
const project = projectFromNativeFiles(await readNativeProject(file));
const config = defaultTransient(project.schematic);
const deck = buildSpiceDeck(project.schematic, config);
const voltage = deck.traces.find((trace) => trace.label.toLowerCase() === 'v(vout)');
const current = deck.traces.find((trace) => trace.label.startsWith('I(R3)'));
assert.ok(voltage?.targets?.length && current?.targets?.length, 'Missing reference probes.');
const time = Number(process.argv[3] ?? config.stop - 1.73 * config.step);
assert.ok(Number.isFinite(time) && time > 0 && time <= config.stop, 'Choose a time within Duration.');
const probes = [voltage, current];
const signal = new AbortController().signal;
const models = () =>
  projectSimulationModels(
    project,
    undefined,
    {
      read: (_id: string, model: Parameters<typeof readProjectModelFile>[1]) =>
        readProjectModelFile(file, model),
      write: async () => {},
    },
    'offline-comparison',
  ).store;

const median = (values: number[]) => {
  const sorted = values.slice().sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};
const fullTimes: number[] = [];
const pointTimes = probes.map(() => [] as number[]);
for (let run = 1; run <= repeats; run++) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-spice-measurement-'));
  try {
    const files = createProjectSpiceStore(() => path.join(directory, stem + '.kicad_pro'));
    const started = performance.now();
    const full = await runSimulation(
      deck,
      signal,
      models(),
      undefined,
      async () => {},
      files,
      config,
    );
    const fullMs = performance.now() - started;
    fullTimes.push(fullMs);
    const raw = path.join(directory, 'schematic-spice', stem + '.waveforms.raw');
    let before: number[] | undefined;
    let after: number[] | undefined;
    const rawSamples = await readNativeSpiceRows(
      raw,
      deck,
      (row) => {
        if (row[0] <= time) before = row;
        if (row[0] >= time && !after) after = row;
      },
      signal,
    );
    assert.ok(before && after, 'The full trace must cover the measurement time.');
    const bracket = [before[0], after[0]];
    const measurements = [];
    for (const [index, trace] of probes.entries()) {
      const measurementStart = performance.now();
      const result = await runSpiceMeasurement(
        deck,
        { target: trace.targets![0], time },
        signal,
        models(),
        undefined,
      );
      const measurementMs = performance.now() - measurementStart;
      pointTimes[index].push(measurementMs);
      const column = deck.traces.indexOf(trace) + 1;
      const span = after[0] - before[0];
      const expected = span
        ? before[column] + ((time - before[0]) / span) * (after[column] - before[column])
        : before[column];
      const absoluteError = Math.abs(result.value - expected);
      assert.equal(result.unit, trace.unit);
      assert.equal(result.version, full.version);
      assert.ok(
        absoluteError <= 1e-6,
        `Measurement differs from full native output: ${absoluteError}`,
      );
      measurements.push({ ...result, expected, absoluteError, measurementMs });
    }
    console.log(
      JSON.stringify({
        run,
        project: stem,
        platform: process.platform,
        arch: process.arch,
        config,
        fullMs,
        rawSamples,
        rawBytes: (await stat(raw)).size,
        bracket,
        measurements,
      }),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
console.log(
  JSON.stringify({
    fullMedianMs: median(fullTimes),
    measurements: probes.map(({ label }, index) => {
      const medianMs = median(pointTimes[index]);
      return { label, medianMs, speedup: median(fullTimes) / medianMs };
    }),
  }),
);
