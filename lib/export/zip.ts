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
    const name = encoder.encode(file.name),
      bytes =
        'bytes' in file
          ? file.bytes
          : native && file.encoding === 'latin1'
            ? Uint8Array.from(file.source, (char) => char.charCodeAt(0))
            : encoder.encode(file.source);
    length += 76 + 2 * name.length + bytes.length;
    if (length > 96 * 1024 * 1024) throw new Error('The export archive exceeds 96 MiB.');
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return { name, bytes, crc: (crc ^ 0xffffffff) >>> 0, offset: 0 };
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
    u32(entry.crc);
    u32(entry.bytes.length);
    u32(entry.bytes.length);
    u16(entry.name.length);
    u16(0);
    raw(entry.name);
    raw(entry.bytes);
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
    u32(entry.bytes.length);
    u32(entry.bytes.length);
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
