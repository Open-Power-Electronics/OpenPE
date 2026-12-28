import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { checkToolchain, ciPlan, prepareFastChecks, runFastChecks } from '../scripts/ci.mjs';
import { prepareCI } from '../scripts/prepare-ci.mjs';

test('local full CI combines the manual checks with one clean install', () => {
  const checks = ciPlan('checks');
  const tests = ciPlan('test', undefined, 'win32');
  assert.deepEqual(checks, ['install', 'checks']);
  assert.deepEqual(tests, ['install', 'rust', 'prepare', 'test']);
  assert.deepEqual(ciPlan('test', '1/2', 'darwin'), tests);
  assert.deepEqual(ciPlan('test', '2/2'), ['install', 'test']);
  assert.throws(() => ciPlan('test', '3/3'));
  assert.throws(() => ciPlan('native-release', '1/2'));
  assert.deepEqual(ciPlan('full', undefined, 'win32'), [...checks, ...tests.slice(1)]);
  assert.deepEqual(ciPlan('full', undefined, 'linux'), [
    ...checks,
    'rust',
    'linux-solvers',
    'prepare',
    'test',
  ]);
  const shared = ['verify-kernel', 'install'];
  const release = ['prepare', 'checks', 'test'];
  for (const host of ['win32', 'darwin'] as const)
    assert.deepEqual(ciPlan('native-release', undefined, host), [...shared, ...release]);
  assert.deepEqual(ciPlan('native-release', undefined, 'linux'), [
    ...shared,
    'linux-solvers',
    ...release,
  ]);
  assert.throws(() => ciPlan('unknown'), /npm run ci/);
});

test('CI rejects different Node and npm versions before installation', async () => {
  const node = (await readFile('.nvmrc', 'utf8')).trim();
  const { packageManager } = JSON.parse(await readFile('package.json', 'utf8'));
  assert.match(node, /^\d+\.\d+\.\d+$/);
  assert.match(packageManager, /^npm@\d+\.\d+\.\d+$/);
  const npm = packageManager.slice(4);
  checkToolchain(node, npm);
  assert.throws(() => checkToolchain(node + '-rc', npm), /CI requires Node.js/);
  assert.throws(() => checkToolchain(node, npm + '-rc'), /CI requires Node.js/);
});

test('fast CI prepares route types, docs and the test plan before checking generated inputs', async () => {
  for (const files of [['components/view.tsx'], ['lib/project/model.ts'], ['package.json'], null]) {
    const calls: string[] = [];
    const result = await prepareFastChecks(files, async (name: string) => {
      calls.push(name);
      return name === 'plan' ? 'selection' : undefined;
    });
    assert.equal(result, 'selection');
    const home = files?.[0] === 'components/view.tsx' ? ['home'] : [];
    assert.deepEqual(calls, ['plan', 'docs', 'routes', ...home]);
  }
});

test('ordinary tests wait for architecture and the Windows host while TypeScript runs', async () => {
  const calls: string[] = [];
  const types = Promise.withResolvers<void>();
  const host = Promise.withResolvers<void>();
  const pending = runFastChecks(
    { resources: new Set(), run: [{ file: 'tests/view.test.ts' }] },
    async (name: string) => {
      calls.push(name);
      if (name === 'types') await types.promise;
      if (name === 'host') await host.promise;
    },
    'win32',
  );
  assert.deepEqual(calls, ['types', 'architecture', 'host']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!calls.includes('selected'));
  host.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1), 'selected');
  types.reject(new Error('type error'));
  await assert.rejects(pending, /type error/);
  assert.equal(calls.length, 4);
});

test('Windows resource writers inherit the verified test host and never start if it fails', async () => {
  const impact = { resources: new Set(['models']), run: [{ file: 'tests/model.test.ts' }] };
  const calls: string[] = [];
  const host = Promise.withResolvers<void>();
  const pending = runFastChecks(
    impact,
    async (name: string) => {
      calls.push(name);
      if (name === 'host') await host.promise;
    },
    'win32',
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['host']);
  host.resolve();
  await pending;
  assert.deepEqual(calls, ['host', 'resources', 'types', 'architecture', 'selected']);

  calls.length = 0;
  await assert.rejects(
    runFastChecks(
      impact,
      async (name: string) => {
        calls.push(name);
        if (name === 'host') throw new Error('invalid temp directory');
      },
      'win32',
    ),
    /invalid temp directory/,
  );
  assert.deepEqual(calls, ['host']);
});

test('fast CI finishes typing before serial, resource or Rust tests and never runs an empty selection', async () => {
  const suite = [{ file: 'tests/pcb.test.ts' }];
  const plain = { resources: new Set<string>(), run: suite };
  for (const impact of [
    { ...plain, run: [] },
    { ...plain, run: [...suite, { file: 'tests/search.serial.test.ts' }] },
    { ...plain, resources: new Set(['examples']) },
    { ...plain, rust: true, kernel: true },
  ]) {
    const calls: string[] = [];
    await runFastChecks(
      impact,
      async (name: string) => {
        if (name === 'types') await new Promise((resolve) => setImmediate(resolve));
        calls.push(name);
      },
      'darwin',
    );
    assert.deepEqual(calls, [
      ...(impact.resources.size ? ['resources'] : []),
      'architecture',
      'types',
      ...('rust' in impact ? ['rust', 'kernel'] : []),
      ...(impact.run.length ? ['selected'] : []),
    ]);
  }
});

test('a failed fast check blocks dependent tests and still waits for the compiler', async () => {
  let finished = false;
  const calls: string[] = [];
  await assert.rejects(
    runFastChecks(
      { resources: new Set(), run: [{ file: 'tests/view.test.ts' }] },
      async (name: string) => {
        calls.push(name);
        if (name === 'architecture') throw new Error('bad import');
        await new Promise((resolve) => setImmediate(resolve));
        finished = true;
      },
      'darwin',
    ),
    /bad import/,
  );
  assert.ok(finished);
  assert.deepEqual(calls, ['types', 'architecture']);
});

test('CI overlaps independent resources and waits for libraries and Gmsh before Home', async () => {
  const started: string[] = [];
  const pending = new Map<string, () => void>();
  const run = prepareCI('win32', async (name, ...args) => {
    assert.deepEqual(args, []);
    started.push(name);
    await new Promise<void>((resolve) => pending.set(name, resolve));
  });
  const finish = async (name: string) => {
    const resolve = pending.get(name);
    assert.ok(resolve, name);
    pending.delete(name);
    resolve();
    await new Promise((resolveTick) => setImmediate(resolveTick));
  };
  assert.deepEqual(started, ['pulsim:prepare', 'libraries:download', 'simulation:prepare']);
  await finish('simulation:prepare');
  await finish('thermal:prepare');
  assert.ok(!started.includes('examples:prepare'));
  await finish('libraries:download');
  await finish('examples:prepare');
  await finish('pulsim:prepare');
  await run;
  assert.equal(started.length, 5);
});

test('affected suites prepare just their resources, including model-only and combined runs', async () => {
  async function prepared(...resources: string[]) {
    const calls: string[][] = [];
    await prepareCI(
      'win32',
      async (...args) => {
        calls.push(args);
      },
      new Set(resources),
    );
    return calls;
  }
  assert.deepEqual(await prepared(), []);
  assert.deepEqual(await prepared('models'), [['simulation:download-examples']]);
  assert.deepEqual(await prepared('libraries'), [['libraries:download']]);
  assert.deepEqual(await prepared('libraries', 'models'), [
    ['libraries:download'],
    ['simulation:download-examples'],
  ]);
  assert.deepEqual(await prepared('examples', 'models'), [
    ['thermal:prepare'],
    ['examples:prepare'],
  ]);
  const calls: string[][] = [];
  await prepareCI(
    'linux',
    async (...args) => {
      calls.push(args);
    },
    new Set(['libraries', 'examples']),
  );
  assert.deepEqual(calls, [
    ['libraries:download'],
    ['thermal:prepare', '--', '--archive', 'release/solvers/thermal-1-linux-x64-3.tar.gz'],
    ['examples:prepare'],
  ]);
});

test('a failed prerequisite blocks the affected tests and waits for concurrent work', async () => {
  const finished: string[] = [];
  await assert.rejects(
    prepareCI(
      'win32',
      async (name) => {
        if (name === 'thermal:prepare') throw new Error('missing thermal archive');
        await new Promise((resolve) => setImmediate(resolve));
        finished.push(name);
      },
      new Set(['examples', 'libraries']),
    ),
    /missing thermal archive/,
  );
  assert.deepEqual(finished, ['libraries:download']);
});

test('Linux release preparation uses both local archives and never repins', async () => {
  const commands: string[][] = [];
  await prepareCI('linux', async (...args) => {
    commands.push(args);
  });
  assert.deepEqual(commands, [
    ['pulsim:prepare'],
    ['libraries:download'],
    ['simulation:prepare', '--', '--archive', 'release/solvers/ngspice-47-linux-x64-3.tar.gz'],
    ['thermal:prepare', '--', '--archive', 'release/solvers/thermal-1-linux-x64-3.tar.gz'],
    ['examples:prepare'],
  ]);
});

test('CI fails on any preparation error and never uses an incomplete dependency', async () => {
  for (const failed of [
    'libraries:download',
    'simulation:prepare',
    'thermal:prepare',
    'pulsim:prepare',
    'examples:prepare',
  ]) {
    const started: string[] = [];
    let pulsimFinished = false;
    await assert.rejects(
      prepareCI('darwin', async (name, ...args) => {
        assert.deepEqual(args, []);
        started.push(name);
        if (name === failed) throw new Error(failed);
        if (name === 'pulsim:prepare') {
          await new Promise((resolveTick) => setImmediate(resolveTick));
          pulsimFinished = true;
        }
      }),
      { message: failed },
    );
    if (failed !== 'pulsim:prepare') assert.ok(pulsimFinished);
    if (failed === 'simulation:prepare') assert.ok(!started.includes('thermal:prepare'));
    if (!['pulsim:prepare', 'examples:prepare'].includes(failed))
      assert.ok(!started.includes('examples:prepare'));
  }
});
