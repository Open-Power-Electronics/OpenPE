import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { hostSolverPlatform } from '../../../server/solver-platform.mjs';

export const pulsimVersion = '3.1.0';
export const pulsimCommit = 'e292ab0cc8460c5c8c651b5f77416ffc38fb8f8a';
export const pulsimExecutable =
  process.platform === 'win32' ? 'openpe-pulsim.exe' : 'openpe-pulsim';
export const pulsimLock = new URL('./pulsim-build.json', import.meta.url);
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const repositoryResources = fileURLToPath(new URL('../../../resources/', import.meta.url));

// The build embeds its lock inside the application, separately from the native
// resource. Never accept a manifest, executable or a path from a request.
export async function pulsimResources(resourceRoot = repositoryResources, signal) {
  signal?.throwIfAborted();
  const lock = JSON.parse(await readFile(pulsimLock, 'utf8'));
  if (
    lock.platform !== hostSolverPlatform() ||
    lock.commit !== pulsimCommit ||
    !/^[a-f0-9]{64}$/.test(lock.source) ||
    !/^[a-f0-9]{64}$/.test(lock.binary)
  )
    throw new Error('Invalid Pulsim build.');
  const parent = path.join(resourceRoot, 'pulsim');
  const root = path.join(parent, pulsimVersion);
  for (const dir of [parent, root])
    if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid Pulsim directory.');
  const file = path.join(root, pulsimExecutable);
  const info = await lstat(file);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.size > 64 * 1024 * 1024 ||
    (process.platform !== 'win32' && !(info.mode & 0o111))
  )
    throw new Error('Invalid Pulsim executable.');
  const bytes = await readFile(file, { signal });
  if (sha256(bytes) !== lock.binary) throw new Error('Pulsim executable changed.');
  return { file, lock, bytes };
}
