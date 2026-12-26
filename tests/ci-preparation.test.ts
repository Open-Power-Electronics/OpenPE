import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareCI } from '../scripts/prepare-ci.mjs';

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
