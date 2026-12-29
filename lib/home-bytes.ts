import { trackBytes, type LoadingProgress } from './loading-progress';

/** A pack is a gzip stream of native bytes. Bound the inflated size before
 * decoding any text or accepting any file boundaries. */
export async function inflateHomeBytes(
  data: { bytes: number; hash: string; gzip: string },
  onProgress?: (progress: LoadingProgress) => void,
) {
  if (
    !Number.isSafeInteger(data.bytes) ||
    data.bytes < 1 ||
    data.bytes > 32_000_000 ||
    data.gzip.length > 44_000_000
  )
    throw new Error('Invalid bundled example length.');
  const binary = atob(data.gzip);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const raw = new Uint8Array(data.bytes);
  const advance = onProgress && trackBytes(data.bytes, onProgress);
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (length + value.byteLength > data.bytes) {
      await reader.cancel();
      throw new Error('Oversized bundled example.');
    }
    raw.set(value, length);
    length += value.byteLength;
    advance?.(value.byteLength);
  }
  if (length !== data.bytes) throw new Error('Incomplete bundled example.');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  if (Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') !== data.hash)
    throw new Error('Bundled example checksum mismatch.');
  return raw;
}
