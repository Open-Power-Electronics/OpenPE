import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PowerSettings from '../plugins/power-simulation/renderer/PowerSettings';
import { createProject } from '../lib/project';
import { powerProject } from './fixtures/pulsim';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../api/capabilities';
import { createPart, type Circuit } from '../lib/circuit';
import { parseProject, serializeProject } from '../lib/project';
import { runSchematicERC } from '../lib/schematic-erc';
import { prepareWorkbenchPlugins } from './fixtures/workbench-plugins';
import {
  buckExample,
  boostExample,
  bridgeExample,
  cascadedExample,
  filterExample,
  connectedFixture,
  nativeFixture,
} from './fixtures/pulsim';
import { registerPowerCapabilities } from '../plugins/power-simulation/renderer/power-capabilities';
import {
  powerMeasurements,
  powerWaveforms,
} from '../plugins/power-simulation/renderer/power-waveforms';
import {
  compilePowerPlan,
  powerCircuit,
  powerDefaults,
  powerSummary,
  validatePowerConfig,
  validatePowerResult,
  recordSignals,
  initialSignals,
  type PowerConfig,
} from '../plugins/power-simulation/domain/power';
import { runPulsim } from '../plugins/power-simulation/host/pulsim-runtime.mjs';

const near = (actual: number, expected: number, tolerance = 1e-10) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    actual + ' expected within ' + tolerance + ' of ' + expected,
  );
test('Pulsim compiles pin-connected native networks without topology or SPICE model selection', () => {
  for (const make of [filterExample, buckExample, boostExample, bridgeExample, cascadedExample]) {
    const { circuit, config } = make();
    const source = serializeProject(nativeFixture(circuit));
    const project = parseProject(source);
    const erc = runSchematicERC(project.schematic);
    assert.ok(erc.complete && !erc.truncated);
    assert.deepEqual(erc.issues, []);
    const network = powerCircuit(project);
    const plan = compilePowerPlan(network, validatePowerConfig(config));
    assert.deepEqual(
      plan.traces.map((t) => t.vector),
      [...config.probes, ...config.blocks.map((b) => b.id)],
    );
    assert.ok(plan.input.every(Number.isFinite));
    assert.equal(serializeProject(project), source);
    assert.deepEqual(compilePowerPlan(powerCircuit(powerProject(circuit)), config), plan);
  }
  const { circuit, config } = buckExample();
  const network = powerCircuit(powerProject(circuit));
  assert.deepEqual(
    network.nodes.map((n) => n.id),
    ['C1.1', 'C2.1', 'D1.1'],
  );
  assert.deepEqual(
    network.branches.find((b) => b.ref === 'D1'),
    { ref: 'D1', kind: 'D', a: '0', b: 'D1.1', gate: '', value: 0 },
  );
  assert.deepEqual(
    initialSignals(network).map((s) => s.vector),
    ['v:C1.1', 'v:C2.1', 'i:L1'],
  );
  assert.ok(recordSignals(network, config).some((s) => s.vector === 'source:S1'));
  const inductance = circuit.parts.find((p) => p.ref === 'L1')!;
  inductance.value = '0.5mH';
  for (const p of circuit.parts)
    if (p.libId.startsWith('Connector')) p.excludeFromSimulation = true;
  const edited = powerCircuit(powerProject(circuit));
  near(edited.branches.find((b) => b.ref === 'L1')!.value, 0.0005);
  assert.notDeepEqual(
    compilePowerPlan(edited, config).input,
    compilePowerPlan(network, config).input,
  );
  const extra = createPart(circuit, 'R', 200, 200);
  extra.value = '50Ω';
  circuit.parts.push(extra);
  assert.throws(
    () => compilePowerPlan(powerCircuit(powerProject(circuit)), config),
    /path to ground/,
  );
  extra.excludeFromSimulation = true;
  assert.throws(
    () => compilePowerPlan(powerCircuit(powerProject(circuit)), config),
    /path to ground/,
  );
  assert.deepEqual(
    powerCircuit(
      powerProject(
        circuit,
        circuit.parts.filter((p) => p !== extra),
      ),
    ),
    edited,
  );
});

test('one isolated gate net drives all its switches, including arbitrary references', () => {
  const circuit = connectedFixture('Two switches in parallel', [
    ['NMOS', 'M9', 'FET', 'MOD', 'VIN', 'VOUT'],
    ['NMOS', 'M3', 'FET', 'MOD', 'VIN', 'VOUT'],
    ['R', 'Z5', '10Ω', 'VOUT', 'GND'],
  ]);
  const network = powerCircuit(nativeFixture(circuit));
  assert.deepEqual(
    network.gates.map((g) => g.id),
    ['M3'],
  );
  assert.equal(network.branches.filter((b) => b.gate === 'M3').length, 2);
  assert.equal(powerDefaults(network).pwm.length, 1);
  for (const gate of ['GND', 'VIN']) {
    const bad = connectedFixture('Conflicting gate', [['NMOS', 'Q1', 'FET', gate, 'VIN', 'GND']]);
    assert.throws(() => powerCircuit(powerProject(bad)), /separate digital gate/);
  }
  const short = connectedFixture('Short', [['L', 'L4', '10uH', 'GND', 'GND']]);
  assert.throws(() => powerCircuit(powerProject(short)), /shorted/);
});

test('all Pulsim settings are closed typed data and a plan must bind every signal to the current circuit', () => {
  const { circuit, config: c } = buckExample();
  const n = powerCircuit(powerProject(circuit));
  const source = c.sources[0],
    adc = c.blocks[0],
    pi = c.blocks[1],
    port = c.pwm[0];
  const validate = (patch: Record<string, unknown>) =>
    compilePowerPlan(n, validatePowerConfig({ ...c, ...patch }));
  assert.throws(() => validatePowerConfig(powerDefaults(n)), /source/);
  for (const patch of [
    { mode: 'pfc' },
    { script: 'test' },
    { fileId: 'fake' },
    { cycles: 0 },
    { stepsPerCycle: 1.2 },
    { cycles: 40000 },
    { sampleStep: c.stepsPerCycle },
    { windowCycles: c.cycles + 1 },
    { cycles: 4000, stepsPerCycle: 50, probes: [...c.probes, 'i:R1'] },
    { sources: [{ ...source, positive: '0' }] },
    { pairs: [{ id: 'V1', positive: 'C1.1', negative: 'C1.1' }] },
    { pairs: [{ id: 'V1', positive: 'missing', negative: '0' }] },
    { pairs: Array(2).fill({ id: 'V1', positive: 'C1.1', negative: '0' }) },
    { probes: ['v:V1'] },
    { sources: [{ ...source, executable: 'other' }] },
    { sources: [source, source] },
    { sources: [source, { ...source, id: 'S2' }] },
    { sources: [{ ...source, value: Infinity }] },
    { sources: [{ ...source, positive: 'missing' }] },
    { sources: [{ ...source, shape: 'step', final: 0, atCycle: c.cycles }] },
    { loads: [{ ...c.loads[0], atCycle: 0 }] },
    { initial: [{ signal: 'v:D1.1', value: 2 }] },
    { probes: [] },
    { probes: ['i:unknown'] },
    { probes: ['v:C2.1', 'v:C2.1'] },
    { blocks: [{ ...adc, input: 'B1' }, pi] },
    { blocks: [pi, adc] },
    { blocks: [adc, { ...pi, reference: 'B2' }] },
    { blocks: [adc, { ...pi, high: 2 }] },
    { blocks: [adc, { ...pi, low: 1 }] },
    { blocks: [adc, { ...pi, kp: 0, ki: 0 }] },
    { blocks: [{ ...adc, bits: 25 }, pi] },
    { blocks: [adc, { kind: 'mcu', firmware: 'abc' }] },
    { pwm: [] },
    { pwm: [port, port] },
    { pwm: [{ ...port, phase: 1 }] },
    { pwm: [{ ...port, duty: 1.1 }] },
    { pwm: [{ ...port, deadTime: 1e-7 }] },
    { pwm: [{ ...port, complement: 'Q3' }] },
    { pwm: [{ ...port, drive: 'B9' }] },
    { pwm: [{ ...port, drive: 'B1' }] },
    { pwm: [{ ...port, complement: 'Q1' }] },
  ])
    assert.throws(() => validate(patch), Error, JSON.stringify(patch));
  assert.throws(
    () =>
      compilePowerPlan(
        n,
        validatePowerConfig({ ...c, sources: [source, { ...source, id: 'S2' }] }),
      ),
    /ideal voltage sources/,
  );
  assert.throws(() => compilePowerPlan(powerCircuit(powerProject(filterExample().circuit)), c));
});

test('Pulsim measures every full-grid probe over its window and holds sampled outputs from the ADC trigger', () => {
  const { circuit, config: c } = buckExample();
  const config = validatePowerConfig({
    ...c,
    cycles: 2,
    stepsPerCycle: 4,
    sampleStep: 1,
    windowCycles: 1,
    loads: [],
    blocks: [c.blocks[0], { ...c.blocks[1], ramp: 0 }],
  });
  const plan = compilePowerPlan(powerCircuit(powerProject(circuit)), config);
  const raw = {
    values: [
      [22, 0, 1, 1, 0, 1, 2, 3, 4],
      Array(9).fill(-2),
      Array(9).fill(0.25),
      [0, 0, 1, 0, 0, 0, 1, 0, 0],
    ],
    outputs: [
      [0.02, 0.8],
      [0.2, 0.3],
    ],
    clipped: [1, 0],
  };
  const result = validatePowerResult(raw, config);
  const viewer = powerWaveforms(config, plan, result);
  assert.deepEqual(viewer.traces[4].values, [0, 0.02, 0.02, 0.02, 0.02, 0.8, 0.8, 0.8, 0.8]);
  const summary = powerSummary(config, result);
  const [v, i, d, g] = summary.traces;
  near(v.mean, 2);
  near(v.rms, Math.sqrt(5.5));
  near(v.peak, 22);
  near(v.peakToPeak, 4);
  near(i.mean, -2);
  near(i.peak, 2);
  near(d.mean, 25);
  near(g.max, 100);
  assert.deepEqual(summary.clipping, [{ id: 'B1', count: 1 }]);
  assert.deepEqual(powerMeasurements(viewer, [summary.end]), [
    { time: 2e-5, 'v:C2.1': 4, 'i:L1': -2, 'duty:Q1': 25, 'gate:Q1': 0, B1: 0.8, B2: 0.3 },
  ]);
  assert.throws(() => powerMeasurements(viewer, [summary.end + 1e-9]), /outside/);
  for (const patch of [
    { extra: 1 },
    { outputs: [] },
    { values: [[]] },
    { clipped: [0, 1] },
    { clipped: [1.2, 0] },
    { values: raw.values.map((r, j) => r.map((x) => (j === 2 ? 1.1 : x))) },
    { values: raw.values.map((r, j) => r.map((x) => (j === 3 ? 0.5 : x))) },
    {
      outputs: [
        [1, NaN],
        [2, 2],
      ],
    },
  ])
    assert.throws(() => validatePowerResult({ ...raw, ...patch }, config));
});
test('Pulsim capabilities share validated commands, isolate scope and abort on disposal', async () => {
  await prepareWorkbenchPlugins();
  const host = createCapabilityHost();
  let active: AbortSignal | undefined;
  const remove = registerPowerCapabilities(host, () => ({
    read: () => ({ settingsVisible: true }),
    ready: () => true,
    configure: (input) => input,
    run: async (signal) => {
      active = signal;
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)));
    },
    measure: (times) => times,
    cancel: () => ({ cancelled: false }),
  }));
  assert.equal(
    host.catalog().find((item) => item.id === 'powerSimulation.run')?.review,
    'optional',
  );
  const { config } = bridgeExample();
  for (const actor of ['human', 'agent'] as const) {
    const request = { config, selected: ['i:L1', 'B2'] };
    assert.deepEqual(await host.execute('powerSimulation.configure', request, { actor }), request);
    await assert.rejects(
      host.execute('powerSimulation.configure', { config: { fileId: 'fake' } }, { actor }),
    );
    await assert.rejects(host.execute('powerSimulation.run', { deck: 'x' }, { actor }));
    await assert.rejects(
      host.query('powerSimulation.measure', { times: Array(33).fill(0) }, { actor }),
    );
  }
  const draft = { ...config, sources: [{ ...config.sources[0], value: '-' }] };
  assert.deepEqual(await host.execute('powerSimulation.configure', { draft }, { actor: 'human' }), {
    draft,
  });
  await assert.rejects(host.execute('powerSimulation.configure', { draft }, { actor: 'agent' }));
  await assert.rejects(
    host.execute('powerSimulation.configure', { draft, config }, { actor: 'human' }),
  );
  const pending = host.execute('powerSimulation.run', {});
  remove();
  assert.ok(active?.aborted);
  await assert.rejects(pending);
  await assert.rejects(host.query('powerSimulation.status'));
  host.dispose();
});

const real = { skip: process.env.OPENPE_TEST_PULSIM !== '1' };
async function solve({ circuit, config: raw }: { circuit: Circuit; config: PowerConfig }) {
  const network = powerCircuit(nativeFixture(circuit));
  const config = validatePowerConfig(raw);
  const plan = compilePowerPlan(network, config);
  const { result } = await runPulsim(plan, config, new AbortController().signal);
  const summary = powerSummary(config, result);
  assert.equal(summary.samples, config.stepsPerCycle * config.cycles + 1);
  return { config, result, summary, plan };
}

test(
  'real Pulsim supports passive networks, independent current sources, nonzero steps, offsets and signed terminals',
  real,
  async () => {
    const { summary } = await solve(filterExample());
    near(summary.traces[1].mean, 10, 0.001);
    near(summary.traces[2].mean, 1, 1e-4);
    near(summary.traces[3].mean, 1, 1e-4);
    const circuit = connectedFixture('Source matrix', [
      ['R', 'R1', '10Ω', 'IN', 'GND'],
      ['R', 'R2', '5Ω', 'OTHER', 'IN'],
    ]);
    const config: PowerConfig = {
      ...powerDefaults(),
      frequency: 2000,
      cycles: 3,
      stepsPerCycle: 16,
      sampleStep: 8,
      windowCycles: 1,
      sources: [
        {
          id: 'S1',
          kind: 'current',
          shape: 'step',
          positive: 'R1.1',
          negative: '0',
          value: 1,
          final: 2,
          atCycle: 1,
        },
        {
          id: 'S2',
          kind: 'voltage',
          shape: 'sine',
          positive: 'R2.1',
          negative: 'R1.1',
          value: 3,
          offset: 8,
          frequency: 1000,
          phase: 0.25,
        },
      ],
      pairs: [{ id: 'V2', positive: 'R1.1', negative: 'R2.1' }],
      blocks: [
        {
          id: 'B4',
          kind: 'adc',
          input: 'v:V2',
          low: -12,
          high: 0,
          bits: 12,
          average: 1,
          initial: 0,
        },
      ],
      probes: ['v:R1.1', 'v:R2.1', 'source:S1', 'source:S2', 'i:R1', 'i:R2', 'v:V2'],
    };
    const { result } = await solve({ circuit, config });
    for (let i = 0; i < result.values[0].length; i++) {
      // The grid row exactly on a source jump stores the left limit.
      const v = i <= 16 ? 10 : 20;
      const wave = 8 + 3 * Math.cos((2 * Math.PI * i) / 32);
      const [a, b, s1, s2, r1, r2] = result.values.map((row) => row[i]);
      near(a, v);
      near(b, v + wave, i === 16 ? 1e-7 : 1e-10);
      near(s1, v / 10);
      near(s2, wave / 5, i === 16 ? 2e-8 : 1e-10);
      near(r1, s1);
      near(r2, s2);
      near(result.values[6][i], a - b);
      if (i % 16 === 8) near(result.outputs[0][Math.floor(i / 16)], a - b, 12 / 4095 / 2);
    }
    const discharge = connectedFixture('Initial charge', [
      ['C', 'C1', '100uF', 'TOP', 'GND'],
      ['R', 'R1', '10Ω', 'TOP', 'GND'],
    ]);
    const run = await solve({
      circuit: discharge,
      config: {
        ...powerDefaults(),
        cycles: 100,
        initial: [{ signal: 'v:C1.1', value: 8 }],
        probes: ['v:C1.1'],
      },
    });
    near(run.result.values[0][0], 8);
    near(run.summary.traces[0].last, 8 * Math.exp(-1), 0.002);
  },
);

test(
  'real Pulsim samples the plant, applies the quantized PI command only at the next carrier and rejects a load disturbance',
  real,
  async () => {
    const { config, result, summary } = await solve(buckExample());
    const [v, i, duty] = result.values;
    const [adc, pi] = config.blocks;
    assert.ok(adc.kind === 'adc' && pi.kind === 'pi');
    near(summary.traces[0].mean, 12, 0.04);
    near(summary.traces[1].mean, 4.8, 0.04);
    near(summary.traces[2].mean, 50, 1);
    assert.ok(result.clipped.every((n) => n === 0));
    const steps = config.stepsPerCycle;
    const onset = config.loads[0].atCycle * steps;
    assert.ok(Math.min(...v.slice(onset, onset + 25 * steps)) < 11.5);
    assert.ok(i.at(-1)! > i[onset - steps] + 1.5);
    let integral = pi.initial,
      previous = 0;
    near(duty[0], 0);
    for (let k = 0; k < config.cycles; k++) {
      const sampled = v[k * steps + config.sampleStep];
      const maxCode = 2 ** adc.bits - 1;
      const feedback = (adc.high * Math.round((sampled / adc.high) * maxCode)) / maxCode;
      near(result.outputs[0][k], feedback, 1e-8);
      const error = pi.target * Math.min(1, (k + 1) / pi.ramp) - feedback;
      const proposed = integral + (pi.ki * (error + previous)) / (2 * config.frequency);
      const u = proposed + pi.kp * error;
      if (!((u > pi.high && error > 0) || (u < pi.low && error < 0))) integral = proposed;
      const command = Math.max(pi.low, Math.min(pi.high, integral + pi.kp * error));
      near(result.outputs[1][k], command, 1e-8);
      near(duty[k * steps], duty[(k + 1) * steps - 1]);
      near(duty[(k + 1) * steps], command, 1e-8);
      previous = error;
    }
    const changed = buckExample();
    changed.config.sampleStep = 8;
    Object.assign(changed.config.blocks[1], { target: 9 });
    const shifted = await solve(changed);
    near(shifted.summary.traces[0].mean, 9, 0.1);
    assert.ok(shifted.summary.traces[2].mean < 40);
  },
);

test(
  'real Pulsim controls a different network with the same ADC and PI and reports clipping per block',
  real,
  async () => {
    const { summary } = await solve(boostExample());
    near(summary.traces[0].mean, 24, 0.2);
    near(summary.traces[2].mean, 50, 1);
    const testCase = boostExample();
    Object.assign(testCase.config.blocks[0], { high: 1 });
    testCase.config.cycles = 350;
    const clipped = await solve(testCase);
    assert.ok(clipped.summary.clipping[0].count > 300);
  },
);

test(
  'real Pulsim drives two complementary bridge legs with dead time and sampled modulation',
  real,
  async () => {
    const { result, summary } = await solve(bridgeExample());
    const [current, da, db, a, b, c, d] = result.values;
    near(summary.traces[0].mean, 0, 0.01);
    near(summary.traces[0].rms, 1.59, 0.04);
    assert.ok(summary.traces[0].min < -2 && summary.traces[0].max > 2);
    const differential = summary.traces.find((t) => t.vector === 'v:V1')!;
    assert.ok(differential.min < -23.9 && differential.max > 23.9);
    near(differential.mean, 0, 0.01);
    for (const [hi, lo] of [
      [a, b],
      [c, d],
    ]) {
      assert.ok(hi.some(Boolean) && lo.some(Boolean));
      let dead = 0;
      for (let i = 0; i < current.length; i++) {
        assert.ok(hi[i] + lo[i] <= 1);
        if (!hi[i] && !lo[i]) dead++;
      }
      assert.ok(dead >= 1200 && dead <= 1800);
    }
    for (let k = 0; k < current.length; k++) near(da[k] + db[k], 1);
    const phase = bridgeExample();
    phase.config.pwm[1].phase = 0.25;
    const shifted = await solve(phase);
    near(shifted.result.values[2][124], 0.5);
    near(shifted.result.values[2][125], shifted.result.outputs[1][0]);
  },
);

test(
  'real Pulsim reuses ADC, PI, arithmetic and a rectified source in cascaded voltage and current loops',
  real,
  async () => {
    const { result, summary } = await solve(cascadedExample());
    near(summary.traces[2].mean, 390, 1);
    near(summary.traces[0].rms, 230, 0.1);
    assert.equal(result.outputs.length, 7);
    assert.equal(summary.clipping.length, 2);
    assert.equal(summary.clipping[0].count, 0);
    const outside = result.values[1].filter((x, i) => i % 16 === 8 && (x < 0 || x > 16)).length;
    assert.equal(summary.clipping[1].count, outside);
    assert.ok(outside <= 3);
    assert.ok(summary.traces[3].max > 90 && summary.traces[3].min < 25);
  },
);

test('Pulsim component controls share the form and stay out of project settings', () => {
  const { circuit, config } = buckExample();
  assert.throws(() => powerCircuit(createProject(circuit)), /Pulsim tag/);
  const network = powerCircuit(powerProject(circuit));
  const render = (componentRef?: string) =>
    renderToStaticMarkup(
      createElement(PowerSettings, {
        componentRef,
        circuit: network,
        form: config,
        disabled: false,
        update: () => {},
      }),
    );
  const panel = render();
  assert.doesNotMatch(panel, /<(?:p|small)[ >]/);
  assert.match(panel, /aria-label="Sources"/);
  assert.doesNotMatch(panel, /aria-label="PWM outputs"|aria-label="Initial state"/);
  const switchFields = render('Q1');
  assert.match(switchFields, /aria-label="Q1 output"/);
  assert.doesNotMatch(switchFields, /aria-label="Sources"/);
  assert.match(render('L1'), /aria-label="Initial state"/);
  assert.match(render('C1'), /aria-label="Initial state"/);
  assert.doesNotMatch(render('C1'), /aria-label="PWM outputs"/);
});
