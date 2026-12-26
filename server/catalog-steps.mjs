import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';

const decompress = promisify(brotliDecompress);
export const catalogStepDirectory = fileURLToPath(
  new URL('../resources/catalog-steps/', import.meta.url),
);

// Only a hash from an installed catalog can name a source. Mesh previews are
// independent and cannot supply bytes for Save as or native library edits.
export async function readCatalogStep(hash, size, folder = catalogStepDirectory) {
  const invalid = () => new Error('Invalid bundled STEP model. Repair the OpenPE installation.');
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw invalid();
  const file = path.join(folder, hash + '.br');
  const root = await lstat(path.resolve(folder));
  if (!root.isDirectory() || root.isSymbolicLink()) throw invalid();
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || !info.size || info.size > 30_000_000)
    throw invalid();
  const { buffer: bytes, engine } = await decompress(await readFile(file), {
    info: true,
    maxOutputLength: 30_000_000,
  });
  if (
    !Buffer.isBuffer(bytes) ||
    engine.bytesWritten !== info.size ||
    !bytes.length ||
    (size !== undefined && bytes.length !== size) ||
    createHash('sha256').update(bytes).digest('hex') !== hash
  )
    throw invalid();
  return bytes;
}
