import { createHash } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { libraryBlockBytes, libraryGroup, openLibraryPack } from '../server/library/pack.mjs';
import { child, parseLibrary, val } from '../server/generated/library-format.mjs';
import { catalogStepDirectory, readCatalogStep } from '../server/catalog-steps.mjs';
import { stepPreviewLock } from '../server/step-previews.mjs';
import { assertContainedPath, canonicalDirectory } from '../server/host-path.cjs';
import portable from '../server/portable-example-assets.mjs';
import reference from '../resources/example-catalog/footprints/manifest.json' with { type: 'json' };
import emc from '../resources/example-catalog/emc-flyback-assets.json' with { type: 'json' };
import { writeGeneratedFile } from './write-generated-file.mjs';
import { thermalPackage } from './pack-solver-sources.mjs';
import lock from '../resources/kicad-lock.json' with { type: 'json' };

const compress = promisify(brotliCompress);
const digest = (data) => createHash('sha256').update(data).digest('hex');
const encode = (raw) =>
  compress(raw, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 10,
    },
  });

function encodeFileIndex(files) {
  const groups = [],
    lines = [];
  for (let start = 0; start < files.length;) {
    const group = libraryGroup(files[start][0]);
    let end = start + 1;
    while (end < files.length && libraryGroup(files[end][0]) === group) end++;
    groups.push([group, end - start]);
    lines.push(JSON.stringify(files.slice(start, end)));
    start = end;
  }
  return [JSON.stringify(groups), ...lines].join('\n');
}

// Keep neighbouring definitions together. Each native file remains one
// contiguous UTF-8 byte range, including its original line endings.
export async function packLibraries(root) {
  const message = 'Invalid KiCad resource path.';
  const directoryRoot = await canonicalDirectory(root, { message });
  const base = directoryRoot.canonical;
  for (const name of ['library-index.jsonl.br', 'library-blocks.bin'])
    await assertContainedPath(directoryRoot, path.join(base, name), {
      kind: 'file',
      message,
      allowMissing: true,
    });
  const previous = await lstat(path.join(base, 'library-blocks.bin'))
    .then(() => openLibraryPack(base))
    .catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  const files = [];
  async function collect(dir, suffix) {
    const folder = path.join(base, dir);
    if (!(await lstat(folder)).isDirectory()) throw new Error(`Invalid library folder: ${dir}`);
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const name = dir + '/' + entry.name;
      if (entry.name.endsWith(suffix)) {
        if (!entry.isFile()) throw new Error(`Invalid library file: ${name}`);
        files.push(name);
      } else if (
        (dir === 'symbols' && entry.name.endsWith('.kicad_symdir')) ||
        (dir === 'footprints' && entry.name.endsWith('.pretty'))
      )
        await collect(name, suffix);
    }
  }
  await collect('symbols', '.kicad_sym');
  await collect('footprints', '.kicad_mod');
  files.sort();
  const indexPath = await assertContainedPath(
    directoryRoot,
    path.join(base, 'library-index.json'),
    { kind: 'file', message },
  );
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const indexed = new Map(index.files.map(([id, file]) => [id, file.replaceAll('\\', '/')]));
  if (index.version !== 1 || !files.length || indexed.size !== index.files.length)
    throw new Error('The KiCad search index does not match the library files.');
  function member(name, bytes) {
    const record = [name, bytes.length];
    const check = (id, file) => {
      if (indexed.get(id) !== file) throw new Error(`Invalid KiCad index entry: ${id}`);
      indexed.delete(id);
    };
    if (name.endsWith('.kicad_mod')) {
      const library = path.posix.basename(path.posix.dirname(name), '.pretty');
      check('footprints:' + library + ':' + path.posix.basename(name, '.kicad_mod'), name);
    } else {
      const directory = name.includes('.kicad_symdir/');
      const file = directory ? path.posix.dirname(name) : name;
      const library = path.posix.basename(file, directory ? '.kicad_symdir' : '.kicad_sym');
      const definitions = parseLibrary(bytes.toString('utf8')).map((symbol) => {
        check('symbols:' + library + ':' + val(symbol), file);
        return [val(symbol), val(child(symbol, 'extends'))];
      });
      if (directory) record.push(definitions);
    }
    return record;
  }

  const blocks = [];
  const compressed = [];
  const hashes = new Map();
  let data = [],
    members = [],
    size = 0;
  const pending = [];
  let reused = 0;
  async function compressBatch() {
    const encoded = await Promise.all(
      pending.splice(0).map(async (raw, i) => {
        const cached = await previous?.encodedBlock(compressed.length + i, raw);
        if (!cached) return encode(raw);
        reused++;
        return cached;
      }),
    );
    for (const bytes of encoded) {
      const block = blocks[compressed.length];
      compressed.push(bytes);
      block.length = bytes.length;
      block.sha256 = digest(bytes);
    }
  }
  async function flush() {
    pending.push(Buffer.concat(data, size));
    blocks.push({ members });
    data = [];
    members = [];
    size = 0;
    if (pending.length === 4) await compressBatch();
  }
  for (let at = 0; at < files.length; at += 32) {
    const names = files.slice(at, at + 32);
    const batch = await Promise.all(
      names.map(async (name) => {
        const file = path.join(base, name);
        const info = await lstat(file);
        if (!info.isFile() || !info.size || info.size > libraryBlockBytes)
          throw new Error(`Invalid KiCad library member: ${name}`);
        const bytes = await readFile(file);
        if (bytes.length !== info.size || !isUtf8(bytes))
          throw new Error(`Invalid KiCad source: ${name}`);
        return bytes;
      }),
    );
    for (const [i, bytes] of batch.entries()) {
      if (size + bytes.length > libraryBlockBytes) await flush();
      hashes.set(names[i], digest(bytes));
      data.push(bytes);
      members.push(member(names[i], bytes));
      size += bytes.length;
    }
  }
  if (indexed.size) throw new Error('Missing indexed KiCad source.');
  await flush();
  await compressBatch();
  const ranges = blocks.map(({ length, sha256, members }) => ({
    length,
    sha256,
    count: members.length,
    first: members[0][0],
    last: members.at(-1)[0],
  }));
  // Keep the search catalogs and ID map independent. An ordinary search reads
  // only one table and never inflates native sources.
  const search = { ...index.catalogs, files: index.files };
  const tables = {};
  for (const key of ['symbols', 'footprints', 'files']) {
    const raw = Buffer.from(
      key === 'files' ? encodeFileIndex(index.files) : JSON.stringify(search[key]),
    );
    const bytes = await encode(raw);
    compressed.push(bytes);
    tables[key] = { length: bytes.length, size: raw.length, sha256: digest(bytes) };
  }
  const directory = await encode(
    Buffer.from(
      [
        JSON.stringify({ version: 1, blocks: ranges, tables }),
        ...blocks.map(({ members }) => JSON.stringify(members)),
      ].join('\n'),
    ),
  );
  const contents = Buffer.concat(compressed);
  await writeGeneratedFile(path.join(base, 'library-blocks.bin'), contents);
  await writeGeneratedFile(path.join(base, 'library-index.jsonl.br'), directory);

  const pack = await openLibraryPack(base);
  for (const [name] of pack.members()) {
    if (digest(await pack.source(name)) !== hashes.get(name))
      throw new Error(`Packaged KiCad source differs: ${name}`);
    hashes.delete(name);
  }
  if (hashes.size) throw new Error('Incomplete packaged KiCad library.');
  for (const key of Object.keys(tables)) {
    const entries = await pack.table(key);
    if (
      JSON.stringify([...entries]) !== JSON.stringify(search[key]) ||
      (key === 'files' && index.files.some(([id, name]) => entries.get(id) !== name))
    )
      throw new Error(`Packaged KiCad index differs: ${key}`);
  }
  return {
    files: files.length,
    blocks: blocks.length,
    bytes: contents.length + directory.length,
    reused,
  };
}

// Use the pinned inventory, including the two EMC enclosure sources that are
// not component previews. Editable project directories are never inputs.
export function catalogSteps() {
  const entries = [];
  function add(folder, model) {
    const file = path.posix.join(folder, model.file);
    if (!file.endsWith('.step') || !/^[a-f0-9]{64}$/.test(model.sha256))
      throw new Error('Invalid pinned STEP entry.');
    entries.push({ ...model, file });
  }
  for (const model of Object.values(portable.models)) add('', model);
  for (const model of Object.values(reference.models)) add('footprints', model);
  for (const model of Object.values(emc.models))
    add(
      model.supplemental || model.analytical ? 'footprints/emc-flyback' : 'sources/emc-flyback',
      model,
    );
  return entries;
}

export async function packCatalogSteps() {
  const message = 'Invalid STEP resource path.';
  const source = fileURLToPath(new URL('../resources/example-catalog/', import.meta.url));
  const root = await canonicalDirectory(source, { message });
  await mkdir(catalogStepDirectory, { recursive: true });
  const output = await canonicalDirectory(catalogStepDirectory, { message });
  const seen = new Set();
  let bytes = 0,
    reused = 0;
  for (const entry of catalogSteps()) {
    const file = path.join(source, entry.file);
    await assertContainedPath(root, file, { kind: 'file', message });
    if ((await lstat(file)).size > 30_000_000) throw new Error('Oversized catalog STEP source.');
    const data = await readFile(file);
    const hash = digest(data);
    if (hash !== entry.sha256 || (entry.size !== undefined && data.length !== entry.size))
      throw new Error(`Pinned STEP source differs: ${entry.file}`);
    if (seen.has(hash)) continue;
    const target = path.join(catalogStepDirectory, hash + '.br');
    await assertContainedPath(output, target, { kind: 'file', message, allowMissing: true });
    const cached = await readCatalogStep(hash, data.length).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (cached) reused++;
    else await writeGeneratedFile(target, await encode(data));
    if (!(cached ?? (await readCatalogStep(hash, data.length))).equals(data))
      throw new Error(`Packaged STEP source differs: ${entry.file}`);
    bytes += (await lstat(target)).size;
    seen.add(hash);
  }
  return { files: seen.size, bytes, reused };
}

// A model update can leave old, valid blocks in the local build cache.
// Select only current pins, without deleting a previous build's inputs.
function pinnedStepBlocks(directory, entries) {
  const hashes = new Set(entries.map(({ sha256 }) => sha256));
  if (
    !hashes.size ||
    [...hashes].some((hash) => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
  )
    throw new Error('Invalid STEP file selection for ' + directory);
  return { from: directory, to: directory, filter: [...hashes].map((hash) => hash + '.br') };
}

export async function packagedStepFiles() {
  const { assets } = await stepPreviewLock();
  return [
    pinnedStepBlocks('resources/catalog-steps', catalogSteps()),
    pinnedStepBlocks('resources/assembly-previews', Object.values(assets)),
  ];
}

export async function beforePack({ packager }) {
  const root = path.resolve('resources/kicad', lock.version);
  const { files, blocks, bytes, reused } = await packLibraries(root);
  console.log(
    `Verified ${files} KiCad library files in ${blocks} blocks (${bytes} bytes, ${reused} reused).`,
  );
  const steps = await packCatalogSteps();
  packager.config.files.push(...(await packagedStepFiles()));
  packager.config.extraResources.push(thermalPackage());
  console.log(
    `Verified ${steps.files} distinct catalog STEP models (${steps.bytes} bytes, ${steps.reused} reused).`,
  );
}
