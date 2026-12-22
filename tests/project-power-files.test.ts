import { powerProject } from './fixtures/pulsim';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { startServer } from '../server/index.mjs';
import { createProjectPowerStore } from '../server/project-power-files.mjs';
import { voltageLoop } from './fixtures/pulsim';
import {
  powerCircuit,
  powerDefaults,
  validatePowerConfig,
  type PowerPlan,
  type PowerConfig,
} from '../plugins/power-simulation/domain/power';
import { detectPulsim, runPulsim } from '../plugins/power-simulation/host/pulsim-runtime.mjs';
import {
  pulsimExecutable,
  pulsimVersion,
} from '../plugins/power-simulation/host/pulsim-resources.mjs';
import { POWER_SIMULATION_PLUGIN_ID, SPICE_PLUGIN_ID } from '../plugins/catalog.mjs';
import { serializeProject } from '../lib/project';
import { switchingStageFixture } from './fixtures/switching-stage';

const signal = () => new AbortController().signal;
const network = powerCircuit(powerProject(switchingStageFixture()));
const config = validatePowerConfig({
  ...powerDefaults(network),
  cycles: 4,
  stepsPerCycle: 8,
  sampleStep: 4,
  sources: [{ id: 'S1', kind: 'voltage', shape: 'dc', positive: 'C1.1', negative: '0', value: 24 }],
  probes: ['v:C2.1'],
});
const result = { values: [Array(33).fill(12)], outputs: [], clipped: [] };
const solver = 'a'.repeat(64);
const record = { basis: 'b'.repeat(64), solver, config, result };
async function fixture(t: TestContext) {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, 'pulsim-'));
  t.after(async () => {
    assert.equal(path.dirname(await realpath(root)), await realpath(parent));
    assert.ok((await lstat(root)).isDirectory());
    const files = await readdir(root, { recursive: true, withFileTypes: true });
    assert.ok(!files.some((f) => f.isSymbolicLink()));
    await rm(root, { recursive: true });
  });
  const dir = path.join(root, 'power-simulation');
  const file = path.join(root, 'demo.kicad_pro');
  const manifest = path.join(dir, 'demo.manifest.json');
  await writeFile(file, 'native project');
  return { root, dir, file, manifest };
}

test('Pulsim results fail closed on grant changes, corruption, links, cancellation and nonfinite samples', async (t) => {
  const { root, dir, file, manifest } = await fixture(t);
  let grant: string | null = file;
  const store = createProjectPowerStore(() => grant);
  assert.equal(await store.read(signal()), null);
  assert.deepEqual(await readdir(root), ['demo.kicad_pro']);
  const other = path.join(root, 'other');
  await mkdir(other);
  const alias = path.join(root, 'linked-root');
  await symlink(other, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const linked = createProjectPowerStore(() => path.join(alias, 'demo.kicad_pro'));
    await assert.rejects(linked.write(record, signal()), /without links/);
    assert.deepEqual(await readdir(other), []);
  } finally {
    await unlink(alias);
  }
  await symlink(other, dir, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(store.write(record, signal()));
    assert.deepEqual(await readdir(other), []);
  } finally {
    await unlink(dir);
  }
  await store.write(record, signal());
  const before = await readFile(manifest);
  await writeFile(path.join(dir, 'user.txt'), 'preserve');
  assert.deepEqual((await store.read(signal())).result, result);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(store.write(record, controller.signal));
  await assert.rejects(
    store.write({ ...record, result: { ...result, values: [Array(33).fill(NaN)] } }, signal()),
  );
  await assert.rejects(store.write({ ...record, result: { ...result, values: [[0]] } }, signal()));
  grant = null;
  await assert.rejects(store.read(signal()));
  await assert.rejects(store.write(record, signal()));
  grant = file;
  const hard = path.join(root, 'copy.json');
  await link(manifest, hard);
  await assert.rejects(store.write(record, signal()));
  await unlink(hard);
  assert.deepEqual(await readFile(manifest), before);
  await store.write({ ...record, config: { ...config, onResistance: 0.03 } }, signal());
  assert.equal((await store.read(signal())).config.onResistance, 0.03);
  const damaged = before.toString().replace('"onResistance":0.001', '"onResistance":0.01');
  assert.notEqual(damaged, before.toString());
  await writeFile(manifest, damaged);
  await assert.rejects(store.read(signal()));
  await assert.rejects(store.write(record, signal()));
  assert.equal(await readFile(manifest, 'utf8'), damaged);
  assert.equal(await readFile(path.join(dir, 'user.txt'), 'utf8'), 'preserve');
  assert.equal(await readFile(file, 'utf8'), 'native project');
  assert.deepEqual((await readdir(dir)).sort(), ['demo.manifest.json', 'user.txt']);
});

test('Pulsim resource detection rejects substituted executables without executing or exposing paths', async (t) => {
  const { root } = await fixture(t);
  const directory = path.join(root, 'pulsim', pulsimVersion);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, pulsimExecutable), 'not the bundled file', { mode: 0o700 });
  const status = await detectPulsim(signal(), root);
  assert.equal(status.available, false);
  assert.ok(!JSON.stringify(status).includes(root));
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(detectPulsim(cancel.signal, root));
});

async function service(t: TestContext, real = false) {
  const { root, file, manifest } = await fixture(t);
  const fileId = randomUUID();
  const project = powerProject(switchingStageFixture());
  const source = serializeProject(project);
  const state = {
    runs: 0,
    identity: solver,
    hold: false,
    fail: false,
    started: Promise.withResolvers<void>(),
    stopped: Promise.withResolvers<void>(),
  };
  const server = await startServer({
    dataDir: root,
    powerResultFiles: {
      forProject: (id: string) => (id === fileId ? createProjectPowerStore(() => file) : null),
    },
    powerDetector: real
      ? detectPulsim
      : async () => ({ available: true, version: pulsimVersion, identity: state.identity }),
    powerRunner: real
      ? runPulsim
      : async (plan: PowerPlan, _config: PowerConfig, signal: AbortSignal) => {
          state.runs++;
          assert.ok(plan.input.length > 0 && plan.input.every(Number.isFinite));
          assert.equal(plan.traces[0].vector, 'v:C2.1');
          if (state.hold) {
            state.started.resolve();
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
            state.stopped.resolve();
          }
          if (state.fail) throw new Error('private solver diagnostics ' + root);
          return { solver, result };
        },
  });
  t.after(async () => {
    await server.close();
  });
  const headers = { 'Content-Type': 'application/json', 'X-OpenPE-Token': server.token };
  const request = (
    action: string,
    extra: Record<string, unknown> = {},
    extraHeaders: Record<string, string> = {},
    abort?: AbortSignal,
  ) =>
    fetch(server.base + '/api/power-simulation/' + action, {
      method: 'POST',
      headers: { ...headers, ...extraHeaders },
      body: JSON.stringify({ fileId, source, ...extra }),
      signal: abort,
    });
  const change = async (id: string, action: 'disable' | 'enable') => {
    const response = await fetch(server.base + '/api/workbench-plugins', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id, action }),
    });
    assert.equal(response.status, 200);
  };
  return { state, server, request, change, manifest, headers, project, source };
}

test('authenticated Pulsim routes isolate projects and restore without solving or relying on SPICE', async (t) => {
  const { state, server, request, change, manifest, headers, project } = await service(t);
  await change(SPICE_PLUGIN_ID, 'disable');
  const status = await fetch(server.base + '/api/power-simulation/status', { headers });
  assert.deepEqual(await status.json(), { available: true, version: pulsimVersion });
  assert.equal(
    (await fetch(server.base + '/api/power-simulation/status?cwd=.', { headers })).status,
    400,
  );
  assert.equal((await request('run', { config }, { 'X-OpenPE-Token': '' })).status, 401);
  assert.equal((await request('run', { config }, { Origin: 'https://example.test' })).status, 403);
  for (const extra of [
    { fileId: undefined },
    { fileId: randomUUID() },
    { source: 'not a project' },
    { path: '..' },
    { controller: 'mcu' },
    { executable: 'other' },
    { config: { ...config, deck: 'x' } },
    { config: { ...config, load: 20 } },
    { config: { ...config, probes: ['v:fictitious'] } },
    { config: { ...config, pwm: [] } },
    { config: { ...config, sources: [{ ...config.sources[0], fileId: 'fake' }] } },
    { config: { ...config, blocks: [{ kind: 'script', code: 'x' }] } },
    { plan: { input: [] } },
  ])
    assert.equal((await request('run', { config, ...extra })).status, 400);
  assert.equal(state.runs, 0);
  assert.equal((await request('result', { fileId: randomUUID() })).status, 400);
  assert.equal((await request('result', { fileId: undefined })).status, 400);
  assert.deepEqual(await (await request('result')).json(), { result: null });
  const response = await request('run', { config });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { config, result });
  const before = await readFile(manifest);
  assert.deepEqual(await (await request('result')).json(), { config, result });
  assert.deepEqual(
    await (await request('result', { config: { ...config, frequency: 200000 } })).json(),
    {
      result: null,
    },
  );
  const other = powerProject(switchingStageFixture());
  other.schematic.parts.find((part) => part.ref === 'L1')!.value = '100uH';
  assert.deepEqual(await (await request('result', { source: serializeProject(other) })).json(), {
    result: null,
  });
  state.identity = 'f'.repeat(64);
  assert.deepEqual(await (await request('result', { source: serializeProject(project) })).json(), {
    result: null,
  });
  assert.equal(state.runs, 1);
  state.fail = true;
  const failed = await request('run', { config });
  assert.equal(failed.status, 422);
  assert.doesNotMatch(await failed.text(), /private solver diagnostics/);
  state.fail = false;
  state.hold = true;
  const active = request('run', { config });
  await state.started.promise;
  assert.equal((await request('run', { config })).status, 409);
  await change(POWER_SIMULATION_PLUGIN_ID, 'disable');
  assert.equal((await active).status, 409);
  assert.equal((await request('result')).status, 403);
  assert.equal((await request('run', { config })).status, 403);
  assert.deepEqual(await readFile(manifest), before);
});

test('disconnecting a Pulsim run cancels the solver and keeps the previous result', async (t) => {
  const { state, request, manifest } = await service(t);
  assert.equal((await request('run', { config })).status, 200);
  const before = await readFile(manifest);
  state.hold = true;
  const client = new AbortController();
  const active = request('run', { config: { ...config, onResistance: 0.04 } }, {}, client.signal);
  await state.started.promise;
  client.abort();
  await assert.rejects(active, { name: 'AbortError' });
  await state.stopped.promise;
  assert.deepEqual(await readFile(manifest), before);
  assert.deepEqual(await (await request('result')).json(), { config, result });
  state.hold = false;
  assert.equal((await request('run', { config })).status, 200);
});

test(
  'real Pulsim service round-trips the saved schematic with SPICE disabled',
  { skip: process.env.OPENPE_TEST_PULSIM !== '1' },
  async (t) => {
    const { change, request, manifest } = await service(t, true);
    await change(SPICE_PLUGIN_ID, 'disable');
    const run = await request('run', { config: voltageLoop(network, 'C1.1', 'C2.1') });
    assert.equal(run.status, 200);
    const data = await run.json();
    assert.equal(data.result.values[0].length, 48001);
    const before = await readFile(manifest);
    const saved = await request('result');
    assert.deepEqual(await saved.json(), data);
    assert.deepEqual(await readFile(manifest), before);
  },
);
