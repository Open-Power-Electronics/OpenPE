import { lstat, mkdir, readFile } from 'node:fs/promises';
import { constants, crc32, gzipSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { tsImport } from 'tsx/esm/api';
import pins from '../resources/example-catalog/native-files.json' with { type: 'json' };
import {
  exampleProvenance,
  readStandardExample,
  sha256,
  standardExamples,
} from './standard-examples.mjs';
import { writeGeneratedFile } from './write-generated-file.mjs';

async function previous(file) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 48_000_000)
      throw new Error('Invalid Home build output: ' + file);
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
}

// Check the renderer dependency graph without loading React on a warm build.
// The bundle is used only as a content fingerprint. It is never executed.
async function drawingVersion() {
  const script = fileURLToPath(new URL('./draw-home-sheet.mjs', import.meta.url));
  const { outputFiles } = await build({
    entryPoints: [script],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    minify: true,
  });
  const lock = await readFile(new URL('../package-lock.json', import.meta.url));
  return sha256(Buffer.concat([outputFiles[0].contents, lock]));
}

// Accept only one anonymous gzip member. Verify its expanded bytes against
// the reviewed drawing or the current native input, never a cache-supplied hash.
const drawingGzip = {
  header: Buffer.from('1f8b08000000000002ff', 'hex'),
  options: { level: 9 },
};
// Native files benefit from shorter deflate blocks and filtered matching.
// The smaller drawing streams compress better with the default strategy.
const projectGzip = {
  header: Buffer.from('1f8b08000000000000ff', 'hex'),
  options: { level: 8, memLevel: 6, strategy: constants.Z_FILTERED },
};
function reuse(cached, hash, limit, { header }) {
  if (!hash || cached?.hash !== hash || typeof cached.gzip !== 'string') return;
  const packed = Buffer.from(cached.gzip, 'base64');
  if (packed.length < 18 || !packed.subarray(0, header.length).equals(header)) return;
  const bytes = packed.readUInt32LE(packed.length - 4);
  if (!bytes || bytes > limit) return;
  const body = packed.subarray(header.length, -8);
  try {
    const { engine, buffer } = inflateRawSync(body, { info: true, maxOutputLength: bytes });
    if (
      engine.bytesWritten === body.length &&
      buffer.length === bytes &&
      packed.readUInt32LE(packed.length - 8) === crc32(buffer) &&
      sha256(buffer) === hash
    )
      return { bytes, hash, gzip: packed.toString('base64') };
  } catch (error) {
    if (!['Z_DATA_ERROR', 'Z_BUF_ERROR', 'ERR_BUFFER_TOO_LARGE'].includes(error.code)) throw error;
  }
}

function compress(raw, format, cached) {
  const hash = sha256(raw);
  const existing = reuse(cached, hash, raw.length, format);
  if (existing) return existing;
  const packed = gzipSync(raw, format.options);
  format.header.copy(packed);
  return { bytes: raw.length, hash, gzip: packed.toString('base64') };
}

export async function buildHomePreviews(root = process.cwd()) {
  // Finish preflight before replacing even one generated file.
  const inputs = standardExamples.map(({ id, file }) => ({
    id,
    file,
    ...readStandardExample(id, { root, support: true }),
    provenance: exampleProvenance(id),
  }));
  const lib = path.resolve(root, 'lib');
  const directory = path.join(lib, 'home-project-data');
  if (!(await lstat(lib)).isDirectory()) throw new Error('Invalid Home build root.');
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid Home build directory.');
  const previews = path.join(lib, 'home-preview-sheets.json');
  const cache = await previous(previews);
  const version = await drawingVersion();
  let renderer;
  const loaders = [];
  const sheets = {};
  const changed = [];
  for (const { id, file, entry, files, provenance } of inputs) {
    const sheet = files.find(({ name }) => name === file + '.kicad_sch');
    const input = sha256(version + sha256(sheet.bytes));
    let drawing;
    if (cache?.[id]?.input === input)
      drawing = reuse(cache[id], pins[id].thumbnailSha256, 2_000_000, drawingGzip);
    if (!drawing) {
      renderer ??= await tsImport('./draw-home-sheet.mjs', import.meta.url);
      drawing = compress(renderer.drawHomeSheet(sheet.bytes), drawingGzip);
    }
    sheets[id] = { input, ...drawing };
    const target = path.join(directory, id + '.json');
    const data = {
      id,
      entry,
      provenance,
      files: files.map(({ name, bytes }) => ({ name, length: bytes.length })),
      ...compress(
        Buffer.concat(files.map(({ bytes }) => bytes)),
        projectGzip,
        await previous(target),
      ),
    };
    if (await writeGeneratedFile(target, JSON.stringify(data) + '\n')) changed.push(id);
    loaders.push(`  ["${id}", () => import("./${id}.json", { with: { type: "json" } })],`);
  }
  await writeGeneratedFile(
    path.join(directory, 'loaders.mjs'),
    `export const loaders = new Map([\n${loaders.join('\n')}\n]);\n`,
  );
  await writeGeneratedFile(previews, JSON.stringify(sheets) + '\n');
  return changed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const changed = await buildHomePreviews();
  console.log(
    `Verified ${standardExamples.length} native Home projects, updated ${changed.length} browser packs.`,
  );
}
