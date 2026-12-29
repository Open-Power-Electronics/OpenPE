// SPDX-License-Identifier: Apache-2.0
// Explicit offline acceptance run. The ordinary Home reader, domain compiler,
// generated service and host load the published project and its own libraries.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import manifest from '../resources/example-catalog/home-manifest.json';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  type KiCadProjectFiles,
} from '../lib/kicad/project';
import { ProjectCore } from '../core/project-core';
import { displayPartValue, partFields } from '../lib/library/catalog';
import { preparePartProperties, simulationSourceProperties } from '../lib/part-properties';
import {
  buildSpiceDeck,
  defaultTransient,
  simulationSupportError,
  spiceCircuitForPages,
  validatedSimulationResult,
  type SpiceDeck,
} from '../plugins/spice-simulation/domain/spice';
import * as host from '../plugins/spice-simulation/host/spice-format.mjs';
import * as format from '../server/generated/project-format.mjs';
import { createProjectSpiceStore } from '../server/project/spice-files.mjs';
import { prepareSimulation, runSimulation } from '../plugins/spice-simulation/host/spice.mjs';
import { readNativeSpiceRows } from '../plugins/spice-simulation/host/spice-raw.mjs';
import { readProjectModelFile } from '../server/project/model-files.mjs';
import { projectSimulationModels } from '../server/project/models.mjs';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
type Sample = (values: number[]) => number;
type Point = { startS: number; endS: number; min: number; max: number; mean: number; rms: number };
type Measures = Record<string, Point>;

// Integrate the native, variable-step trace, interpolating at each window
// boundary. The display has fewer points and cannot establish these measures.
function instruments(deck: SpiceDeck) {
  const metrics: Measures = {};
  const collect: ((values: number[]) => void)[] = [];
  const assertions: (() => void)[] = [];
  const trace = (name: string): Sample => {
    const indices = deck.traces.flatMap((t, i) => (t.label.split(' ·')[0] === name ? [i + 1] : []));
    assert.equal(indices.length, 1, 'Expected a unique trace for ' + name);
    return (row) => row[indices[0]];
  };
  const measure = (key: string, read: Sample, startS: number, endS: number) => {
    const point = (metrics[key] = { startS, endS, min: Infinity, max: -Infinity, mean: 0, rms: 0 });
    let prior = -1,
      previous = 0,
      covered = 0;
    collect.push((row) => {
      const t = row[0];
      if (prior >= endS) return;
      const next = read(row);
      const a = Math.max(startS, prior),
        b = Math.min(endS, t);
      if (prior >= 0 && b > a) {
        const va = previous + ((next - previous) * (a - prior)) / (t - prior);
        const vb = previous + ((next - previous) * (b - prior)) / (t - prior);
        point.min = Math.min(point.min, va, vb);
        point.max = Math.max(point.max, va, vb);
        point.mean += ((b - a) * (va + vb)) / 2;
        point.rms += ((b - a) * (va * va + va * vb + vb * vb)) / 3;
        covered += b - a;
      }
      previous = next;
      prior = t;
    });
    assertions.push(() => {
      assert.ok(Math.abs(covered - (endS - startS)) < (endS - startS) * 1e-6, key + ' coverage');
      point.mean /= covered;
      point.rms = Math.sqrt(point.rms / covered);
      assert.ok(Object.values(point).every(Number.isFinite), key);
    });
    return point;
  };
  let samples = 0;
  return {
    trace,
    measure,
    row: (values: number[]) => {
      samples++;
      for (const update of collect) update(values);
    },
    report: () => {
      for (const check of assertions) check();
      return { samples, metrics };
    },
  };
}

function acceptance(name: string, deck: SpiceDeck, boost: boolean) {
  const tools = instruments(deck);
  const { trace, measure } = tools,
    stop = deck.stop;
  const checks: (() => void)[] = [];
  const between = (
    key: string,
    p: Point,
    min: number,
    max: number,
    field: keyof Point = 'mean',
  ) => {
    checks.push(() =>
      assert.ok(
        p[field] >= min && p[field] <= max,
        key + ' ' + field + ' = ' + p[field] + ' outside [' + min + ', ' + max + ']',
      ),
    );
  };
  const window = (key: string, signal: string, start: number, end = stop) =>
    measure(key, trace(signal), start, end);
  const output = (signal: string, min: number, max: number) => {
    const settled = window('finalOutputV', signal, 0.8 * stop);
    between(signal, settled, min, max);
  };
  const step = (start: number, end: number, load: number) => {
    between(
      'step',
      window('step' + Math.round(start * 1e6) + 'usA', 'I(I1)', start, end),
      load - 0.001,
      load + 0.001,
    );
  };
  switch (name) {
    case 'emc-flyback': {
      output('V(VOUT)', 11.8, 12.7);
      between('load', window('beforeStepV', 'V(VOUT)', 0.0016, 0.00199), 11.8, 12.7);
      between('release', window('lightLoadV', 'V(VOUT)', 0.0036, 0.00399), 11.8, 12.7);
      step(0.003, 0.00399, 0);
      step(0.008, 0.01, 0.5);
      const a = trace('I(D3)'),
        b = trace('I(D7)');
      between(
        'rectification',
        measure('rectifierA', (r) => a(r) + b(r), 0.008, stop),
        0.59,
        0.66,
      );
      between('primary', window('primaryA', 'I(T1)', 0.008), 2, 7, 'max');
      break;
    }
    case 'boost-pfc': {
      output('V(DC bus)', 365, 395);
      const controller = window('controllerInputV', 'V(Controller input)', 0.001);
      const logic = window('logicSupplyV', 'V(Logic supply)', 0.001);
      between('5 V input minimum', controller, 4.75, 5.25, 'min');
      between('5 V input maximum', controller, 4.75, 5.25, 'max');
      between('3.3 V supply minimum', logic, 3.135, 3.465, 'min');
      between('3.3 V supply maximum', logic, 3.135, 3.465, 'max');
      const v = trace('V(Line)'),
        i = trace('I(V1)');
      const from = 1e-6;
      const line = measure('lineV', v, from, stop);
      const input = measure('lineA', (r) => -i(r), from, stop);
      const watts = measure('inputW', (r) => -v(r) * i(r), from, stop);
      between('input voltage', line, 217, 222, 'rms');
      between('line positive', input, 0.5, 2, 'max');
      between('line negative', input, -2, -0.5, 'min');
      between('input real power', watts, 80, 150);
      checks.push(() =>
        assert.ok(watts.mean / (line.rms * input.rms) > 0.88, 'Insufficient input power factor'),
      );
      step(0.011, 0.014, 0.05);
      for (const start of [0.002, 0.012]) {
        const gate = window(
          'gate' + Math.round(start * 1000) + 'msV',
          'V(Gate / source)',
          start,
          start + 0.006,
        );
        between('gate low', gate, -1, 2, 'min');
        between('gate high', gate, 9, 15, 'max');
      }
      break;
    }
    case 'usb-c-buck-boost': {
      output('V(OUT_P)', 11.7, 12.3);
      step(0.00094, 0.00138, 0.5);
      between('loaded voltage', window('duringStepV', 'V(OUT_P)', 0.0011, 0.00139), 11.5, 12.5);
      const loaded = window('duringStepA', 'I(L2)', 0.0011, 0.00139);
      const released = window('afterStepA', 'I(L2)', 0.0017);
      between('loaded inductor', loaded, boost ? 1.85 : 1.25, boost ? 2.6 : 1.8);
      between('released inductor', released, boost ? 1.3 : 0.75, boost ? 1.8 : 1.25);
      const source = trace('I(V1)');
      const supply = measure('supplyA', (row) => -source(row), 0.0017, stop);
      between('source current', supply, boost ? 1.26 : 0.75, boost ? 1.8 : 1.1);
      checks.push(() => assert.ok(loaded.mean > released.mean + 0.35, 'Load step has no response'));
      break;
    }
    case 'bldc-inverter': {
      const phases = ['I(L901)', 'I(L902)', 'I(L903)'];
      const currents = phases.map(trace);
      const winding = phases.map((sig, i) => window('phase' + 'UVW'[i] + 'A', sig, 0.005));
      for (const phase of winding) {
        between('phase RMS', phase, 2.1, 3, 'rms');
        between('phase offset', phase, -0.12, 0.12);
      }
      checks.push(() =>
        assert.ok(
          Math.max(...winding.map((p) => p.rms)) - Math.min(...winding.map((p) => p.rms)) < 0.08,
          'Phase imbalance',
        ),
      );
      const kcl = measure(
        'neutralResidualA',
        (r) => Math.abs(currents[0](r) + currents[1](r) + currents[2](r)),
        0.005,
        stop,
      );
      between('star point', kcl, 0, 1e-5, 'max');
      const line = window('lineUV', 'V(Phase U–V)', 0.005);
      between('positive drive', line, 20, 40, 'max');
      between('negative drive', line, -40, -20, 'min');
      break;
    }
    case 'battery-balancer': {
      between('bleed', window('bleedA', 'I(R304)', 0.0012, 0.0039), 0.08, 0.105);
      between('idle', window('idleA', 'I(R304)', 0.0045), -0.0001, 0.0001);
      between('cell 8 on', window('cell8OnV', 'V(Cell 8)', 0.0012, 0.0039), 3.8, 3.82);
      between('cell 8 off', window('cell8OffV', 'V(Cell 8)', 0.0045), 3.825, 3.835);
      between('adjacent cell', window('cell7V', 'V(Cell 7)', 0.0012, 0.0039), 3.63, 3.66);
      between('pack', window('packV', 'V(Pack)', 0.001), 58, 59);
      between('bias supply', window('auxiliaryV', 'V(+8V8)', 0.0045), 8.6, 9);
      break;
    }
    case 'llc-converter': {
      output('V(LOAD_24V)', 23.4, 24.8);
      step(0.00043, 0.00059, 1);
      between('loaded voltage', window('duringStepV', 'V(LOAD_24V)', 0.0005, 0.00059), 23, 25);
      const primary = window('resonantA', 'I(T1)', 0.0002);
      between('primary +', primary, 1, 10, 'max');
      between('primary −', primary, -10, -1, 'min');
      const low = trace('V(Gate low)'),
        high = trace('V(Gate high)');
      const overlap = measure('simultaneousGateV', (r) => Math.min(low(r), high(r)), 0.0001, stop);
      between('gate overlap', overlap, -1, 3, 'max');
      between('rectified current', window('outputInductorA', 'I(L2)', 0.0008), 4.4, 5.7);
      break;
    }
    case 'synchronous-buck':
    case 'active-clamp-forward':
    case 'synchronous-sepic': {
      const target = name === 'active-clamp-forward' ? 5 : 12;
      const start = name === 'synchronous-sepic' ? 0.004 : 0.002;
      const end = start + 0.0005;
      const output = 'V(Output)';
      const startup = window('startupV', output, 0, start);
      between('initial output', startup, -0.5, target * 0.1, 'min');
      between('startup peak', startup, target * 0.9, target * 1.08, 'max');
      between(
        'pre-step output',
        window('beforeV', output, start - 0.0003, start),
        target * 0.9,
        target * 1.1,
      );
      between(
        'loaded output',
        window('loadedV', output, start + 0.00002, end),
        target * 0.9,
        target * 1.1,
      );
      const final = window('finalV', output, stop * 0.8);
      const pulse = window('stepA', 'I(I1)', start + 0.00002, end);
      const amps =
        name === 'active-clamp-forward' ? 0.5 : name === 'synchronous-sepic' ? 0.25 : 0.2;
      between('load step', pulse, amps * 0.99, amps * 1.01);
      between('final output', final, target * 0.9, target * 1.1);
      between('step released', window('releaseA', 'I(I1)', stop * 0.9), -1e-6, 1e-6);
      const signal =
        name === 'synchronous-buck' ? 'SW' : name === 'active-clamp-forward' ? 'NGATE' : 'BG';
      const drive = window('switchV', 'V(' + signal + ')', stop * 0.9);
      checks.push(() => assert.ok(drive.max - drive.min > 3, 'switching activity'));
      break;
    }
    default:
      throw new Error('Missing acceptance study for ' + name);
  }
  return {
    row: tools.row,
    verify: () => {
      const report = tools.report();
      for (const check of checks) check();
      return report;
    },
  };
}

// Exercise step-up conversion on the same board. Start from the 9 V
// contract, without dumping a precharged 15 V input bank into the source.
// Make typed Properties edits to an in-memory copy, then use the exact
// native files of that copy in both compilers.
function usbBoostCase(native: KiCadProjectFiles) {
  const core = new ProjectCore(projectFromNativeFiles(native));
  const edits = [
    ['V1', '9'],
    ...'C1 C4 C6 C13 C24 C25 C26 C27 C28 C36'.split(' ').map((r) => [r, '9']),
    ['C5', '-8'],
    ['C37', '19.6'],
    ['L2', '1.45'],
  ];
  for (const [ref, value] of edits) {
    const pages = projectSchematicPages(core.getSnapshot().project!);
    const matches = pages.flatMap(({ circuit }) =>
      circuit.parts.filter((p) => p.ref === ref).map((part) => ({ circuit, part })),
    );
    assert.equal(matches.length, 1, ref);
    const [{ circuit, part }] = matches;
    const field =
      ref === 'V1'
        ? 'Sim.Params'
        : ref === 'L2'
          ? 'OpenPE.InitialCurrent'
          : 'OpenPE.InitialVoltage';
    const rows = Object.entries(partFields(part))
      .filter(([name]) => name !== field)
      .map(([name, value]) => ({ name, value }));
    const changes =
      ref === 'V1'
        ? simulationSourceProperties(part)!.rows.map((row) => {
            assert.equal(row.sourceKey, 'dc');
            return { ...row, value };
          })
        : [{ name: field, value }];
    const update = preparePartProperties(part, ref, displayPartValue(part), [...rows, ...changes]);
    assert.ok(update, ref);
    core.execute('part.properties', {
      schematicId: circuit.id,
      partId: part.id,
      reference: update.ref,
      value: update.value,
      fields: Object.entries(update.fields).map(([name, value]) => ({ name, value })),
    });
  }
  const changed = projectNativeFiles(core.getSnapshot().project!);
  const board = (files: KiCadProjectFiles) =>
    files.files.find((f) => f.name.endsWith('.kicad_pcb'))!.source;
  assert.equal(
    digest(board(changed)),
    digest(board(native)),
    'The step-up case must preserve the PCB',
  );
  return changed;
}

async function runCase(file: string, entry: string, original: KiCadProjectFiles, boost = false) {
  const native = boost ? usbBoostCase(original) : original;
  const project = projectFromNativeFiles(native);
  const pages = projectSchematicPages(project);
  const circuit = spiceCircuitForPages(pages);
  const config = defaultTransient(circuit);
  assert.ok(!simulationSupportError(circuit), simulationSupportError(circuit));
  const deck = buildSpiceDeck(circuit, config);
  const compiled = host.spiceCircuitForPages(
    format.projectSchematicPages(format.projectFromNativeFiles(native)),
  );
  assert.deepEqual(host.defaultTransient(compiled), config);
  assert.deepEqual(
    host.buildSpiceDeck(compiled, config),
    deck,
    'The service and Workbench must agree',
  );
  const signal = new AbortController().signal;
  const models = projectSimulationModels(
    project,
    async () => {
      throw new Error('Acceptance runs must use the published local models.');
    },
    {
      read: (_: string, model: { id: string; file: string; sha256: string }) =>
        readProjectModelFile(entry, model),
      write: async (
        _: string,
        model: { id: string; file: string; sha256: string },
        bytes: Buffer,
      ) => {
        assert.deepEqual(
          bytes,
          await readProjectModelFile(entry, model),
          'Only unchanged project libraries are admitted',
        );
      },
    },
    'offline-verification',
  );
  if (boost) assert.match(deck.netlist, /^V1 \w+ \w+ DC 9$/m);
  const study = acceptance(file, deck, boost);
  // A read-only audit reuses the full-resolution raw stream. The store
  // validates the model/solver identity and protects the file during the scan.
  async function inspectSaved() {
    const prepared = await prepareSimulation(deck, signal, models.store);
    const store = createProjectSpiceStore(() => entry);
    const saved = await store.readWithWaveform(
      prepared.key,
      prepared.deck,
      signal,
      { ...prepared.identity, solverVersion: prepared.solver.version },
      ({ file: raw, expectedRaw }: { file: string; expectedRaw: import('node:fs').Stats }) =>
        readNativeSpiceRows(raw, prepared.deck, study.row, signal, undefined, expectedRaw),
    );
    assert.ok(saved, 'No matching saved transient for ' + file);
    return saved.result;
  }
  const result = validatedSimulationResult(
    savedOnly
      ? await inspectSaved()
      : await runSimulation(
          deck,
          signal,
          models.store,
          undefined,
          undefined,
          {
            read: async () => null,
            write: async (_key: string, directory: string) => {
              await readNativeSpiceRows(
                path.join(directory, 'waveforms.raw'),
                deck,
                study.row,
                signal,
              );
            },
          },
          config,
        ),
    deck,
  );
  assert.deepEqual(await readNativeProject(entry), original, 'Solver changed native files');
  assert.ok(Math.abs(result.time.at(-1)! - config.stop) < 1e-12);
  assert.ok(result.dissipation && result.dissipation.sampleCount > 0);
  assert.equal(result.dissipation.startS, config.stop * 0.8);
  assert.equal(result.dissipation.endS, config.stop);
  const report = {
    file,
    operatingPoint: boost ? '9 V boost' : 'default',
    solver: result.version,
    config,
    modelIds: deck.modelIds,
    assumptions: deck.assumptions,
    deckSha256: digest(deck.netlist),
    nativeSha256: digest(JSON.stringify(native)),
    traces: deck.traces.length,
    ...study.verify(),
  };
  const directory = path.resolve('test-results/power-simulations', file, boost ? 'boost' : '.');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'result.json'), JSON.stringify(result));
  await writeFile(path.join(directory, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(
    file,
    report.operatingPoint,
    report.samples,
    'native samples,',
    report.traces,
    'traces. Passed.',
  );
}

const savedOnly = process.argv.includes('--saved');
const studies = process.argv.slice(2).filter((arg) => arg !== '--saved');
for (const name of studies)
  assert.ok(
    manifest.examples.some((e) => e.file === name),
    'Unknown study ' + name,
  );
assert.equal(manifest.examples.length, 9);
for (const { file } of manifest.examples) {
  if (studies.length && !studies.includes(file)) continue;
  console.log('Reading ' + file);
  const entry = path.resolve('examples', file, file + '.kicad_pro');
  const native = await readNativeProject(entry);
  await runCase(file, entry, native);
  if (!savedOnly && file === 'usb-c-buck-boost') await runCase(file, entry, native, true);
}
