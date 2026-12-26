import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function runNode(name, args, env = process.env) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (code !== 0) reject(new Error(`${name} exited with ${signal ?? code} after ${seconds}s`));
      else {
        console.log(`${name} passed in ${seconds}s`);
        resolve();
      }
    });
  });
}

function run(name, ...args) {
  return runNode(name, [process.env.npm_execpath, 'run', name, ...args]);
}

// Wait for every started writer even on failure. No child is left changing the
// workspace when the workflow reports the failed step.
export async function together(...tasks) {
  const results = await Promise.allSettled(tasks);
  const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Concurrent CI tasks failed.');
  return results.map((result) => result.value);
}

/** @param {string} platform
 * @param {(name: string, ...args: string[]) => Promise<unknown>} [execute]
 * @param {Set<string>} [resources] Prerequisites of affected suites. Omit for a full run.
 */
export async function prepareCI(platform, execute = run, resources) {
  const full = resources === undefined;
  const archive = (name) =>
    platform === 'linux' ? ['--', '--archive', `release/solvers/${name}-linux-x64-3.tar.gz`] : [];
  // These two solvers share source archives. Home also needs the bundled Gmsh.
  async function solvers() {
    if (full) await execute('simulation:prepare', ...archive('ngspice-47'));
    await execute('thermal:prepare', ...archive('thermal-1'));
  }
  async function examples() {
    const tasks = [];
    if (full || resources.has('libraries')) tasks.push(execute('libraries:download'));
    if (full || resources.has('examples')) {
      await together(...tasks, solvers());
      // This also generates the format modules and installs the reference models.
      await execute('examples:prepare');
    } else {
      if (resources.has('models')) tasks.push(execute('simulation:download-examples'));
      await together(...tasks);
    }
  }
  // Pulsim has its own build tree and writes only its own runtime and sources.
  if (full) await together(execute('pulsim:prepare'), examples());
  else await examples();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.npm_execpath) throw new Error('Use npm run ci:prepare.');
  await prepareCI(process.platform);
}
