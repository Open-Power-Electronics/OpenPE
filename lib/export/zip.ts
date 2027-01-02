import { utf8ByteLength } from '../../api/utf8-byte-limit';
import { nativeName, safeName } from '../project/native-path';
import type { KiCadProjectFile } from '../kicad/project';

/** Manufacturing and FreeCAD archives accept only bounded UTF-8 leaf names. */
export function exportZip(files: { name: string; source: string }[]): Uint8Array {
  return storedZip(files, false);
}

/** Keep the same validated relative paths and encodings as desktop Save. */
export function exportNativeSupport(files: KiCadProjectFile[]): Uint8Array {
  return storedZip(files, true);
}

type ByteEntry = { name: string; bytes: Uint8Array };
export function exportAssemblyZip(files: ({ name: string; source: string } | ByteEntry)[]) {
  return storedZip(files, false, 512);
}

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array) {
  // ZIP uses the reflected IEEE polynomial. Keep one table per byte of a word.
  if (!crcTable) {
    crcTable = new Uint32Array(4 * 256);
    for (let i = 0; i < 256; i++) {
      let value = i;
      for (let offset = 0; offset < crcTable.length; offset += 256) {
        for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
        crcTable[offset + i] = value;
      }
    }
  }
  let crc = 0xffffffff;
  // Members can start at any byte offset. Read unaligned words explicitly.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 0;
  for (; i + 4 <= bytes.length; i += 4) {
    const word = crc ^ view.getUint32(i, true);
    crc =
      crcTable[768 + (word & 255)] ^
      crcTable[512 + ((word >>> 8) & 255)] ^
      crcTable[256 + ((word >>> 16) & 255)] ^
      crcTable[word >>> 24];
  }
  for (; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZip(
  files: (KiCadProjectFile | ByteEntry)[],
  native: boolean,
  limit = 128,
): Uint8Array {
  if (files.length > limit) throw new Error('Too many export files.');
  const encoder = new TextEncoder(),
    names = new Set<string>();
  let length = 22;
  const entries = files.map((file) => {
    const valid = native
      ? safeName(file.name) && nativeName(file.name) && !/\.fcstd$/i.test(file.name)
      : file.name &&
        file.name.length <= 200 &&
        !/[\\/\x00-\x1f]/.test(file.name) &&
        !['.', '..'].includes(file.name);
    if (!valid || names.has(file.name.toLowerCase()))
      throw new Error('Invalid export archive filename.');
    names.add(file.name.toLowerCase());
    const name = encoder.encode(file.name);
    const data = 'bytes' in file ? file.bytes : file.source;
    const latin1 = native && 'encoding' in file && file.encoding === 'latin1';
    const size = typeof data === 'string' && !latin1 ? utf8ByteLength(data) : data.length;
    length += 76 + 2 * name.length + size;
    if (length > 96 * 1024 * 1024) throw new Error('The export archive exceeds 96 MiB.');
    return { name, data, size, latin1, crc: 0, offset: 0 };
  });
  const output = new Uint8Array(length),
    view = new DataView(output.buffer);
  let cursor = 0;
  const u16 = (v: number) => {
    view.setUint16(cursor, v, true);
    cursor += 2;
  };
  const u32 = (v: number) => {
    view.setUint32(cursor, v, true);
    cursor += 4;
  };
  const raw = (v: Uint8Array) => {
    output.set(v, cursor);
    cursor += v.length;
  };
  for (const entry of entries) {
    entry.offset = cursor;
    u32(0x04034b50);
    u16(20);
    u16(0x800);
    u16(0);
    u16(0);
    u16(33);
    const checksum = cursor;
    u32(0);
    u32(entry.size);
    u32(entry.size);
    u16(entry.name.length);
    u16(0);
    raw(entry.name);
    // Encode into the final member and checksum the exact bytes being saved.
    const bytes = output.subarray(cursor, cursor + entry.size);
    if (typeof entry.data !== 'string') bytes.set(entry.data);
    else if (entry.latin1) {
      for (let i = 0; i < entry.size; i++) {
        const code = entry.data.charCodeAt(i);
        if (code > 255) throw new Error('Invalid Latin-1 export text.');
        bytes[i] = code;
      }
    } else encoder.encodeInto(entry.data, bytes);
    cursor += entry.size;
    entry.crc = crc32(bytes);
    view.setUint32(checksum, entry.crc, true);
  }
  const start = cursor;
  for (const entry of entries) {
    u32(0x02014b50);
    u16(20);
    u16(20);
    u16(0x800);
    u16(0);
    u16(0);
    u16(33);
    u32(entry.crc);
    u32(entry.size);
    u32(entry.size);
    u16(entry.name.length);
    u16(0);
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(entry.offset);
    raw(entry.name);
  }
  const size = cursor - start;
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(entries.length);
  u16(entries.length);
  u32(size);
  u32(start);
  u16(0);
  return output;
}
