import { deflateRawSync, inflateRawSync } from 'node:zlib';

const chunkSize = 512 * 1024;
type Block = { data: Uint8Array; encoding: 'utf8' | 'utf16le' };

// Keep the original text out of the closure. The cache owns all compressed
// bytes. Exact UTF-16 equality also distinguishes unpaired surrogate units.
function packedSource(length: number, chunks: Block[], bytes: number) {
  return {
    bytes,
    matches(text: string) {
      if (text.length !== length) return false;
      for (let i = 0; i < chunks.length; i++) {
        const start = i * chunkSize;
        const { data, encoding } = chunks[i];
        const output = inflateRawSync(data, { maxOutputLength: chunkSize * 3 });
        if (output.toString(encoding) !== text.slice(start, start + chunkSize)) return false;
      }
      return true;
    },
  };
}

export function retainRecoverySource(source: string, maximum: number) {
  if (source.length < 128 * 1024) return source.length * 2 <= maximum ? source : undefined;
  const chunks: Block[] = [];
  let bytes = 0;
  for (let start = 0; start < source.length; start += chunkSize) {
    const part = source.slice(start, start + chunkSize);
    // UTF-8 keeps ASCII-heavy native files small. A split pair or lone
    // surrogate must round-trip literally, even across a block boundary.
    const encoding = part.isWellFormed() ? 'utf8' : 'utf16le';
    const compressed = deflateRawSync(Buffer.from(part, encoding), { level: 1 });
    bytes += compressed.byteLength;
    if (bytes > maximum || bytes >= source.length * 2) return;
    // Small outputs can share a much larger zlib buffer. Retain only the
    // charged bytes, including for the final partial block.
    const data =
      compressed.byteLength === compressed.buffer.byteLength
        ? compressed
        : new Uint8Array(compressed);
    chunks.push({ data, encoding });
  }
  return packedSource(source.length, chunks, bytes);
}
