const { spawn } = require('node:child_process');
const { once } = require('node:events');

// Use an operating-system process. The package upgrade may replace the Electron
// binary and helper before the old application exits.
const waitForExit = `
IFS= read -r request || exit 0
[ "$request" = restart ] || exit 0
IFS= read -r request && exit 0
exec "$@"
`;
const restartPipes = new Set();

async function preparePosixRelaunch({ execPath, args = [] }) {
  const child = spawn('/bin/sh', ['-c', waitForExit, 'openpe-update', execPath, ...args], {
    cwd: '/',
    detached: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const spawned = once(child, 'spawn');
  const pipe = child.stdin;
  pipe?.on('error', () => {});
  await spawned;
  if (!pipe) throw new Error('Could not prepare the OpenPE restart.');
  child.unref();
  pipe.unref();
  // Keep the write end open until process exit. EOF without an arm message is
  // cancellation, including if the application exits during authorization.
  restartPipes.add(pipe);
  pipe.once('close', () => restartPipes.delete(pipe));
  return {
    arm: () =>
      new Promise((resolve, reject) => {
        pipe.write('restart\n', (error) => (error ? reject(error) : resolve()));
      }),
    cancel: () => pipe.destroy(),
  };
}

async function relaunchPosix(options) {
  const restart = await preparePosixRelaunch(options);
  try {
    await restart.arm();
  } catch (error) {
    restart.cancel();
    throw error;
  }
}

module.exports = { preparePosixRelaunch, relaunchPosix };
