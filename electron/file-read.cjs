// One bounded buffer per file. A single filesystem read has no intermediate
// position, so only multi-chunk reads need a determinate indicator.
const readChunk = 512 * 1024;
const sameFile = (a, b) =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

async function readFileBytes(handle, total, onProgress) {
  const buffer = Buffer.alloc(total);
  const report = total > readChunk ? onProgress : undefined;
  let completed = 0;
  report?.({ completed, total });
  while (completed < total) {
    const length = Math.min(readChunk, total - completed);
    const { bytesRead } = await handle.read(buffer, completed, length, null);
    if (!bytesRead) break;
    completed += bytesRead;
    if (completed < total) report?.({ completed, total });
  }
  report?.(undefined);
  return buffer.subarray(0, completed);
}

module.exports = { readChunk, readFileBytes, sameFile };
