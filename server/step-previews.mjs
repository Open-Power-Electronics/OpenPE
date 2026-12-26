import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

export const stepPreviewDirectory = fileURLToPath(
  new URL('../resources/assembly-previews/', import.meta.url),
);
export const stepPreviewLockFile = fileURLToPath(
  new URL('./step-preview-lock.json', import.meta.url),
);
export const previewDigest = (bytes) => createHash('sha256').update(bytes).digest('hex');

let verifiedAssets;
export async function stepPreviewLock() {
  if (!verifiedAssets) {
    const { producer, assets } = JSON.parse(await readFile(stepPreviewLockFile, 'utf8'));
    verifiedAssets = {
      producer,
      assets,
      sizes: new Set(Object.values(assets).map((entry) => entry.sourceBytes)),
    };
  }
  return verifiedAssets;
}

// Only the bundled lock names a file. An unusable display accelerator is a
// cache miss. The caller still has the actual authorized STEP bytes for OCCT.
export async function readPreparedStep(entry, folder = stepPreviewDirectory, encoded = false) {
  if (
    !/^[a-f0-9]{64}$/.test(entry.sha256) ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes <= 0 ||
    entry.bytes > 32_000_000
  )
    return null;
  try {
    const root = path.resolve(folder);
    const filename = path.join(root, entry.sha256 + '.br');
    const directory = await lstat(root);
    if (!directory.isDirectory() || directory.isSymbolicLink()) return null;
    const info = await lstat(filename);
    if (!info.isFile() || info.isSymbolicLink() || !info.size || info.size > entry.bytes + 4096)
      return null;
    const { buffer: bytes, engine } = brotliDecompressSync(await readFile(filename), {
      info: true,
      maxOutputLength: entry.bytes,
    });
    if (
      !Buffer.isBuffer(bytes) ||
      engine.bytesWritten !== info.size ||
      bytes.length !== entry.bytes ||
      previewDigest(bytes) !== entry.sha256
    )
      return null;
    // Validate the complete array even for byte delivery. A damaged index
    // must never turn malformed JSON into part of a desktop response.
    const meshes = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(meshes) || !meshes.length) return null;
    return encoded ? bytes : meshes;
  } catch {
    return null;
  }
}

// The worker checks the source size and full hash on every request. Return
// fresh arrays to each caller, and retain no project or decoded model data.
export async function preparedStepMeshes(source, folder = stepPreviewDirectory, encoded = false) {
  // Preparation requires the lock. A running desktop can still convert the
  // approved original when the optional index is missing or unreadable.
  const index = await stepPreviewLock().catch(() => null);
  if (!index?.sizes.has(source.byteLength)) return null;
  const entry = index.assets[previewDigest(source)];
  if (entry?.sourceBytes !== source.byteLength) return null;
  return readPreparedStep(entry, folder, encoded);
}
