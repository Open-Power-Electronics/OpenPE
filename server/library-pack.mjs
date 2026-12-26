import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliDecompress, brotliDecompressSync } from 'node:zlib';

const decompress = promisify(brotliDecompress);
export const libraryBlockBytes = 1024 * 1024;
const invalid = () => new Error('Invalid packaged KiCad library.');

// Group only by the explicit kind and library in an index key. The complete
// key and relative file name are kept in every row, including shared files.
export function libraryGroup(id) {
  return id.slice(0, id.indexOf(':', id.indexOf(':') + 1) + 1);
}

export function checkedFiles(rows, group) {
  if (!Array.isArray(rows) || rows.length > 100_000)
    throw new Error('Invalid bundled library index.');
  const result = new Map();
  for (const [id, file] of rows) {
    if (
      typeof id !== 'string' ||
      typeof file !== 'string' ||
      (group !== undefined && libraryGroup(id) !== group) ||
      path.isAbsolute(file) ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(file) ||
      result.has(id)
    )
      throw new Error('Invalid index path.');
    result.set(id, file);
  }
  return result;
}

function fileIndex(bytes) {
  const lines = bytes.toString('utf8').split('\n', 100_002);
  const groups = JSON.parse(lines.shift());
  if (!Array.isArray(groups) || groups.length !== lines.length) throw invalid();
  // Keep the original run order for snapshots, even for interleaved libraries.
  const runs = new Map();
  let total = 0;
  for (const [i, [group, count]] of groups.entries()) {
    if (
      typeof group !== 'string' ||
      !group ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      total + count > 100_000
    )
      throw invalid();
    total += count;
    if (!runs.has(group)) runs.set(group, []);
    runs.get(group).push(i);
  }
  function entries(i) {
    if (typeof lines[i] === 'string') {
      const [group, count] = groups[i];
      const rows = checkedFiles(JSON.parse(lines[i]), group);
      if (rows.size !== count) throw invalid();
      lines[i] = rows;
    }
    return lines[i];
  }
  return {
    get(id) {
      for (const i of runs.get(libraryGroup(id)) ?? []) {
        const file = entries(i).get(id);
        if (file !== undefined) return file;
      }
    },
    *[Symbol.iterator]() {
      for (let i = 0; i < lines.length; i++) yield* entries(i);
    },
  };
}

// Paths in the directory are lookup keys only. The worker opens two fixed
// files under the application resource root, never a path from the catalog.
export async function openLibraryPack(root) {
  const base = await realpath(root);
  async function read(name, limit, offset = 0, length) {
    const file = path.join(base, name);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > limit || (await realpath(file)) !== file) throw invalid();
    const handle = await open(file, 'r');
    try {
      const current = await handle.stat();
      if (
        !current.isFile() ||
        current.size !== stat.size ||
        current.ino !== stat.ino ||
        current.dev !== stat.dev ||
        (length !== undefined && current.size !== limit)
      )
        throw invalid();
      const bytes = Buffer.alloc(length ?? current.size);
      let at = 0;
      while (at < bytes.length) {
        const { bytesRead } = await handle.read(bytes, at, bytes.length - at, offset + at);
        if (!bytesRead) throw invalid();
        at += bytesRead;
      }
      return bytes;
    } finally {
      await handle.close();
    }
  }

  const directory = await read('library-index.jsonl.br', 8_000_000);
  // One line per block. Parse the member list only when a lookup reaches it.
  const { buffer, engine } = brotliDecompressSync(directory, {
    info: true,
    maxOutputLength: 8_000_000,
  });
  if (engine.bytesWritten !== directory.length) throw invalid();
  const lines = buffer.toString('utf8').split('\n', 1026);
  const { version, blocks, tables } = JSON.parse(lines.shift());
  if (
    version !== 1 ||
    !Array.isArray(blocks) ||
    !blocks.length ||
    blocks.length > 1024 ||
    lines.length !== blocks.length
  )
    throw invalid();
  let total = 0,
    count = 0,
    previous = '';
  function record(block) {
    const { length, sha256 } = block;
    if (
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > libraryBlockBytes * 2 ||
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256)
    )
      throw invalid();
    block.offset = total;
    total += length;
  }
  for (const [i, block] of blocks.entries()) {
    const { first, last } = block;
    if (!Number.isSafeInteger(block.count) || block.count < 1 || count + block.count > 100_000)
      throw invalid();
    if (typeof first !== 'string' || typeof last !== 'string' || first <= previous || last < first)
      throw invalid();
    record(block);
    block.line = i;
    block.files = undefined;
    count += block.count;
    previous = last;
  }
  for (const key of ['symbols', 'footprints', 'files']) {
    const item = tables?.[key];
    if (!Number.isSafeInteger(item?.size) || item.size < 2 || item.size > 15_000_000)
      throw invalid();
    record(item);
  }

  function entries(block) {
    if (block.files) return block.files;
    const list = JSON.parse(lines[block.line]);
    if (
      !Array.isArray(list) ||
      list.length !== block.count ||
      list[0]?.[0] !== block.first ||
      list.at(-1)?.[0] !== block.last
    )
      throw invalid();
    const files = new Map();
    let offset = 0,
      prior = '';
    for (const [name, size, symbols] of list) {
      if (
        typeof name !== 'string' ||
        !/^(?:symbols\/(?:[^/]+\.kicad_symdir\/)?[^/]+\.kicad_sym|footprints\/[^/]+\.pretty\/[^/]+\.kicad_mod)$/.test(
          name,
        ) ||
        /[\\:\0]/.test(name) ||
        name <= prior ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size + offset > libraryBlockBytes
      )
        throw invalid();
      files.set(name, { offset, size, symbols });
      offset += size;
      prior = name;
    }
    block.size = offset;
    block.files = files;
    lines[block.line] = '';
    return files;
  }

  function lowerBound(name) {
    let low = 0,
      high = blocks.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (blocks[mid].last < name) low = mid + 1;
      else high = mid;
    }
    return low;
  }
  function* members(prefix = '') {
    for (let i = lowerBound(prefix); i < blocks.length; i++) {
      const block = blocks[i];
      if (block.first > prefix && !block.first.startsWith(prefix)) break;
      for (const entry of entries(block)) if (entry[0].startsWith(prefix)) yield entry;
    }
  }
  // A symbol and its ancestors can occupy different native files. The
  // manifest records actual definition names, independent of file names.
  let lastFolder, lastDefinitions;
  function folderDefinitions(folder) {
    if (lastFolder === folder) return lastDefinitions;
    const definitions = new Map();
    for (const [file, { symbols }] of members(folder + '/')) {
      if (!Array.isArray(symbols)) throw invalid();
      for (const [name, parent] of symbols) {
        if (typeof name !== 'string' || typeof parent !== 'string' || definitions.has(name))
          throw invalid();
        definitions.set(name, { file, parent });
      }
    }
    lastFolder = folder;
    lastDefinitions = definitions;
    return definitions;
  }
  function symbolFiles(folder, requested) {
    const definitions = folderDefinitions(folder);
    const files = new Set();
    const needed = new Set(requested);
    for (const name of needed) {
      const def = definitions.get(name);
      if (!def) continue; // resolveSymbol reports missing or circular inheritance.
      files.add(def.file);
      if (def.parent) needed.add(def.parent);
    }
    return [...files];
  }
  const cache = new Map();
  async function load(block) {
    const bytes = await read('library-blocks.bin', total, block.offset, block.length);
    if (createHash('sha256').update(bytes).digest('hex') !== block.sha256) throw invalid();
    // The verified directory gives a bounded output size. Fill one buffer for
    // a source block instead of copying and scheduling dozens of small chunks.
    const { buffer: raw, engine } = await decompress(bytes, {
      info: true,
      chunkSize: Math.max(1024, Math.min(block.size + 1, 2 * libraryBlockBytes)),
      maxOutputLength: block.size,
    });
    if (raw.length !== block.size || engine.bytesWritten !== bytes.length) throw invalid();
    return { raw, bytes };
  }

  // Build only. A matching position or directory entry cannot establish
  // identity. Compare the full native bytes before reusing a compressed block.
  async function encodedBlock(i, expected) {
    const block = blocks[i];
    if (!block) return;
    entries(block);
    if (block.size !== expected.length) return;
    const { raw, bytes } = await load(block);
    if (raw.equals(expected)) return bytes;
  }

  // Share an in-flight decode across a whole page of component lookups.
  async function source(name) {
    const block = blocks[lowerBound(name)];
    const entry = block && entries(block).get(name);
    if (!entry) throw invalid();
    const { offset, size } = entry;
    const pending = cache.get(block) ?? load(block).then(({ raw }) => raw);
    cache.delete(block);
    cache.set(block, pending);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
    try {
      return (await pending).toString('utf8', offset, offset + size);
    } catch (error) {
      if (cache.get(block) === pending) cache.delete(block);
      throw error;
    }
  }
  async function table(key) {
    if (!['symbols', 'footprints', 'files'].includes(key)) throw invalid();
    const { raw } = await load(tables[key]);
    return key === 'files' ? fileIndex(raw) : JSON.parse(raw);
  }
  return { table, source, members, symbolFiles, encodedBlock };
}
