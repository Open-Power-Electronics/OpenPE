import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function run(name, ...args) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [process.env.npm_execpath, 'run', name, ...args], {
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (code !== 0) reject(new Error(`${name} exited with ${signal ?? code} after ${seconds}s`));
      else {
        console.log(`Prepared ${name} in ${seconds}s`);
        resolve();
      }
    });
  });
}

// Wait for every started writer even on failure. No child is left changing the
// workspace when the workflow reports the failed step.
async function together(...tasks) {
  const results = await Promise.allSettled(tasks);
  const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Resource preparation failed.');
}

/** @param {string} platform
 * @param {(name: string, ...args: string[]) => Promise<unknown>} [execute]
 */
export async function prepareCI(platform, execute = run) {
  const archive = (name) =>
    platform === 'linux' ? ['--', '--archive', `release/solvers/${name}-linux-x64-3.tar.gz`] : [];
  // These two solvers share source archives. Home also needs the bundled Gmsh.
  async function solvers() {
    await execute('simulation:prepare', ...archive('ngspice-47'));
    await execute('thermal:prepare', ...archive('thermal-1'));
  }
  async function examples() {
    await together(execute('libraries:download'), solvers());
    await execute('examples:prepare');
  }
  // Pulsim has its own build tree and writes only its own runtime and sources.
  await together(execute('pulsim:prepare'), examples());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.env.npm_execpath) throw new Error('Use npm run ci:prepare.');
  await prepareCI(process.platform);
}
