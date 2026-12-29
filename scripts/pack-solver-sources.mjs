import { createHash, randomUUID } from 'node:crypto';
import { constants as fs, createReadStream, createWriteStream } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { constants, createGunzip, createZstdCompress, createZstdDecompress } from 'node:zlib';
import thermal from '../resources/thermal-lock.json' with { type: 'json' };
import spice from '../resources/ngspice-lock.json' with { type: 'json' };
import { assertContainedPath, canonicalDirectory } from '../server/host-path.cjs';
import { assertSolverPlatforms } from '../server/solver-platform.mjs';
import { sha256File, solverEntryPath } from './solver-release.mjs';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const thermalRoot = 'thermal/1';
const thermalSources = thermalRoot + '/sources';
const spiceSources = 'third-party-source';
const gzip = /(?:\.tar\.gz|\.tgz)$/;
const message = 'Expected a contained solver source without links.';
const level = 19;
// Large source distributions repeat files far apart in the TAR. Keep the
// longest decoder window at 128 MiB and leave small archives at the default.
function sourceWindowLog(bytes) {
  if (bytes >= 32 * 1024 * 1024) return 27;
  return bytes >= 8 * 1024 * 1024 ? 26 : 0;
}

const platform = assertSolverPlatforms(thermal.platforms);
const ngspice = assertSolverPlatforms(spice.platforms);
const originals = [...thermal.sources, ...(platform.sources ?? [])];

// Install only pinned files. The Linux GCC tarballs are shared by both solvers.
export function thermalPackage() {
  return {
    from: 'resources/' + thermalRoot,
    to: thermalRoot,
    filter: [
      'manifest.json',
      'thermal-lock.json',
      'LICENSE-NOTICE.txt',
      'SOURCE-NOTICE.txt',
      ...Object.keys(platform.files),
      ...originals.filter(({ name }) => !gzip.test(name)).map(({ name }) => 'sources/' + name),
      ...(platform.sourceFiles ?? []).map(({ name }) => 'sources/' + name),
      ...[...thermal.sourceNotices, ...(platform.sourceNotices ?? [])].map(
        ({ name }) => 'licenses/' + name,
      ),
    ].map(solverEntryPath),
  };
}

function archives() {
  const sources = originals
    .filter(({ name }) => gzip.test(name))
    .map((item) => ({ folder: thermalSources, ...item }));
  for (const item of [...spice.sources, ...(ngspice.sources ?? [])]) {
    const shared = originals.find(({ name }) => name === item.name);
    if (shared?.sha256 === item.sha256) continue;
    if (shared || !gzip.test(item.name)) throw new Error('Unmapped solver source: ' + item.name);
    sources.push({ folder: spiceSources, ...item });
  }
  return sources;
}

async function directory(root, name) {
  const dir = path.join(root.canonical, name);
  await assertContainedPath(root, dir, { message, kind: 'directory', allowMissing: true });
  await mkdir(dir).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  return assertContainedPath(root, dir, { message, kind: 'directory' });
}

// Compare the entire TAR stream, including its headers, file modes, metadata,
// ordering and padding. No entry is extracted, interpreted or executed.
export async function compareSourceTars(original, packed) {
  const expected = createGunzip();
  const actual = createZstdDecompress({ params: { [constants.ZSTD_d_windowLogMax]: 27 } });
  const tasks = [
    compareTarBytes(original, expected, actual),
    pipeline(createReadStream(original), expected),
    pipeline(createReadStream(packed), actual),
  ];
  try {
    const [result] = await Promise.all(tasks);
    return result;
  } catch (error) {
    // Stop both producers and await their teardown before the caller can
    // remove the files. An iterator's abort must not replace the first error.
    expected.destroy();
    actual.destroy();
    await Promise.allSettled(tasks);
    throw error;
  }
}

async function compareTarBytes(original, expected, actual) {
  const iterator = actual[Symbol.asyncIterator]();
  const hash = createHash('sha256');
  const mismatch = () => new Error('Repacked solver source differs: ' + path.basename(original));
  let remaining = Buffer.alloc(0);
  let size = 0;
  for await (const chunk of expected.iterator({ destroyOnReturn: false })) {
    hash.update(chunk);
    size += chunk.length;
    for (let offset = 0; offset < chunk.length;) {
      if (!remaining.length) {
        const next = await iterator.next();
        if (next.done) throw mismatch();
        remaining = next.value;
      }
      const bytes = Math.min(chunk.length - offset, remaining.length);
      if (!remaining.subarray(0, bytes).equals(chunk.subarray(offset, offset + bytes)))
        throw mismatch();
      offset += bytes;
      remaining = remaining.subarray(bytes);
    }
  }
  if (!size || remaining.length || !(await iterator.next()).done) throw mismatch();
  return { size, sha256: hash.digest('hex') };
}

async function encode(source, target, windowLog) {
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await pipeline(
      createReadStream(source),
      createGunzip({ chunkSize: 131072 }),
      createZstdCompress({
        chunkSize: 131072,
        params: {
          [constants.ZSTD_c_compressionLevel]: level,
          [constants.ZSTD_c_checksumFlag]: 1,
          ...(windowLog && {
            [constants.ZSTD_c_windowLog]: windowLog,
            [constants.ZSTD_c_enableLongDistanceMatching]: 1,
          }),
        },
      }),
      createWriteStream(temporary, { flags: 'wx' }),
    );
    await compareSourceTars(source, temporary);
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

export async function prepareSolverSourceOutput(resources) {
  const output = await canonicalDirectory(resources, { message });
  // On macOS every thermal source is repacked, so electron-builder copies no sources directory.
  await directory(output, thermalSources);
  return output;
}

export async function packSolverSources(resources) {
  const root = await canonicalDirectory(workspace, { message });
  const output = await prepareSolverSourceOutput(resources);
  await directory(root, '.openpe');
  const cache = await directory(root, '.openpe/solver-source-cache');
  const records = [];
  let saved = 0;
  let reused = 0;
  for (const { folder, name, size, sha256 } of archives()) {
    const original = solverEntryPath(folder + '/' + name);
    const file = original.replace(gzip, '.tar.zst');
    const source = await assertContainedPath(
      root,
      path.join(root.canonical, 'resources', original),
      {
        message,
        kind: 'file',
      },
    );
    const input = await sha256File(source);
    if (!input || input.sha256 !== sha256 || (size !== undefined && size !== input.size))
      throw new Error('Unverified upstream solver source: ' + original);
    const windowLog = sourceWindowLog(input.size);
    const profile = windowLog ? `${level}-long${windowLog}` : level;
    const encoded = path.join(cache, `${sha256}-${process.versions.zstd}-${profile}.tar.zst`);
    await assertContainedPath(root, encoded, { message, kind: 'file', allowMissing: true });
    const found = await lstat(encoded).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (found) {
      if (!found.isFile() || found.size >= input.size || found.nlink !== 1)
        throw new Error(message);
      reused++;
    } else await encode(source, encoded, windowLog);

    const destination = path.join(output.canonical, file);
    await assertContainedPath(output, destination, { message, kind: 'file', allowMissing: true });
    await copyFile(encoded, destination, fs.COPYFILE_EXCL);
    // Always check the installed bytes, even on cache hits.
    const tar = await compareSourceTars(source, destination);
    const installed = await sha256File(destination);
    if (!installed || installed.size >= input.size)
      throw new Error('Unexpected solver source size: ' + file);
    saved += input.size - installed.size;
    records.push({ original, upstream: input, tar, file, installed });
  }
  await writeFile(
    path.join(output.canonical, 'solver-sources.json'),
    JSON.stringify(records, null, 2) + '\n',
    { flag: 'wx' },
  );
  return { count: records.length, saved, reused };
}

export async function checkInstalledSolvers(resources) {
  const index = JSON.parse(await readFile(path.join(resources, 'solver-sources.json'), 'utf8'));
  const expected = archives();
  if (!Array.isArray(index) || index.length !== expected.length)
    throw new Error('Incomplete solver source index.');
  const thermalFiles = new Set(thermalPackage().filter);
  for (const { folder, name, sha256 } of expected) {
    const original = folder + '/' + name;
    const file = original.replace(gzip, '.tar.zst');
    const entry = index.find((row) => row.original === original);
    const installed = await sha256File(path.join(resources, file));
    if (
      !installed ||
      entry?.file !== file ||
      entry.upstream.sha256 !== sha256 ||
      installed.size !== entry.installed.size ||
      installed.sha256 !== entry.installed.sha256 ||
      !entry.tar.size ||
      !/^[a-f0-9]{64}$/.test(entry.tar.sha256)
    )
      throw new Error('Invalid installed solver archive: ' + file);
    if (folder === thermalSources) thermalFiles.add(file.slice(thermalRoot.length + 1));
  }
  const spiceRoot = 'ngspice/' + spice.version;
  for (const [dir, allowed] of [
    [thermalRoot, thermalFiles],
    [spiceRoot, new Set(['manifest.json', 'SOURCE-NOTICE.txt', ...Object.keys(ngspice.files)])],
  ]) {
    const base = path.join(resources, dir);
    for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const file = path.join(entry.parentPath, entry.name);
      const relative = path.relative(base, file).split(path.sep).join('/');
      if (!entry.isFile() || !allowed.delete(relative))
        throw new Error('Unexpected solver file: ' + file);
      if (relative.endsWith('.tar.zst')) continue;
      const local = path.join(workspace, 'resources', dir, relative);
      const hash =
        (dir === thermalRoot ? platform : ngspice).files[relative] ??
        (await sha256File(local))?.sha256;
      if (!hash || (await sha256File(file))?.sha256 !== hash)
        throw new Error('Changed solver file: ' + file);
    }
    if (allowed.size)
      throw new Error('Missing solver files in ' + dir + ': ' + [...allowed].join(', '));
  }
  for (const name of await readdir(path.join(resources, spiceSources))) {
    if (
      originals.some(
        (item) => item.name === name || item.name.replace(gzip, '.tar.zst') === name,
      ) ||
      spice.sources.some((item) => item.name === name)
    )
      throw new Error('Duplicate solver source archive: ' + name);
  }
}
