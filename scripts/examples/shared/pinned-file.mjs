// Build-time Home assets only. Callers verify vendor identity and model or
// document bytes before publication. Ordinary generated outputs may be replaced.
import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';

async function existing(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

// Check each directory before descending. Verification never creates folders.
async function directory(folder, create) {
  const parent = path.dirname(folder);
  if (parent !== folder && !(await directory(parent, create))) return false;
  let info = await existing(folder);
  if (!info) {
    if (!create) return false;
    try {
      await mkdir(folder);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    info = await lstat(folder);
  }
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error(`Not an ordinary directory: ${folder}`);
  return true;
}

/**
 * @param {string} file
 * @param {number} maxBytes
 */
export async function readPinnedFile(file, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new Error('Expected a positive asset size limit.');
  file = path.resolve(file);
  if (!(await directory(path.dirname(file), false))) return null;
  const info = await existing(file);
  if (!info) return null;
  if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes)
    throw new Error(`Expected a regular file of at most ${maxBytes} bytes. Preserved ${file}.`);
  const bytes = await readFile(file);
  if (bytes.length !== info.size) throw new Error(`File changed while reading ${file}.`);
  return bytes;
}

/**
 * Publish a complete verified file without replacing a concurrent writer.
 * @param {string} file
 * @param {Buffer} bytes
 * @param {AbortSignal} [signal]
 */
export async function publishPinnedFile(file, bytes, signal) {
  signal?.throwIfAborted();
  file = path.resolve(file);
  await directory(path.dirname(file), true);
  const temporary = `${file}.${randomUUID()}.tmp`;
  // Only an exclusive open establishes ownership of the temporary name.
  const handle = await open(temporary, 'wx');
  try {
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    try {
      await link(temporary, file);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if ((await readPinnedFile(file, bytes.length))?.equals(bytes)) return false;
      throw new Error(`A different file appeared during preparation. Preserved ${file}.`);
    }
  } finally {
    await unlink(temporary);
  }
}
