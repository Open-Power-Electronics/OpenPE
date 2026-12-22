import { spawn } from 'node:child_process';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pulsimExecutable, pulsimResources, pulsimVersion } from './pulsim-resources.mjs';
import { validatePowerResult } from './power-format.mjs';

export async function detectPulsim(signal, resourceRoot) {
  try {
    const { lock } = await pulsimResources(resourceRoot, signal);
    return { available: true, version: pulsimVersion, identity: lock.binary };
  } catch {
    signal.throwIfAborted();
    return {
      available: false,
      diagnostic:
        'The bundled Pulsim runtime is unavailable or has changed. Repair the installation or rebuild Pulsim.',
    };
  }
}

function transient(file, cwd, input, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, [], {
      cwd,
      env: { HOME: cwd, TEMP: cwd, TMP: cwd, TMPDIR: cwd },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let failed = false,
      length = 0;
    const chunks = [];
    const stop = () => {
      failed = true;
      child.kill();
    };
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', () => {
      failed = true;
    });
    child.stdin.on('error', stop);
    child.stdout.on('error', stop);
    child.stdout.on('data', (chunk) => {
      length += chunk.length;
      if (length > 28 * 1024 * 1024) stop();
      else chunks.push(chunk);
    });
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(signal.reason);
      if (failed || code !== 0) return reject(new Error('Pulsim transient failed.'));
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.end(input);
  });
}

export async function runPulsim(plan, config, signal, resourceRoot) {
  const { bytes, lock } = await pulsimResources(resourceRoot, signal);
  const { input } = plan;
  if (!Array.isArray(input) || input.length > 2048 || !input.every(Number.isFinite))
    throw new Error('Invalid Pulsim input.');
  signal.throwIfAborted();
  const cwd = await mkdtemp(path.join(tmpdir(), 'openpe-pulsim-'));
  const file = path.join(cwd, pulsimExecutable);
  try {
    // Execute precisely the verified bytes, even if resources change mid-run.
    await writeFile(file, bytes, { mode: 0o700, flag: 'wx' });
    const text = await transient(file, cwd, 'openpe-pulsim-1\n' + input.join(' ') + '\n', signal);
    return { result: validatePowerResult(JSON.parse(text), config), solver: lock.binary };
  } finally {
    await unlink(file).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(cwd);
  }
}
