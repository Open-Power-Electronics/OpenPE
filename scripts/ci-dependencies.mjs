import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

export const fastInstall = [
  'ci',
  '--include=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--prefer-offline',
];

const script = fileURLToPath(import.meta.url);
const maximum = 1024 ** 3;
const stat = (name) => lstatSync(name, { throwIfNoEntry: false });
const sha = () => createHash('sha256');

export function dependencyKey(root) {
  // A project npm configuration can change the tree or refer to private
  // registries. Leave it to npm and keep it out of hosted caches.
  if (stat(path.join(root, '.npmrc'))) return null;
  const hash = sha().update(
    JSON.stringify([process.platform, process.arch, process.version, fastInstall]),
  );
  for (const file of [script, '.nvmrc', 'package.json', 'package-lock.json']) {
    const name = path.resolve(root, file);
    hash.update(sha().update(readFileSync(name)).digest());
  }
  return hash.digest('hex');
}

// Windows npm creates ordinary .bin shims. Include the hidden lock, those
// shims, empty directories, names, lengths and every file byte in the digest.
function treeHash(directory, add) {
  assert.ok(stat(directory)?.isDirectory(), 'Expected a real node_modules directory.');
  const hash = sha();
  let total = 0;
  function walk(prefix) {
    const children = readdirSync(path.join(directory, prefix), { withFileTypes: true });
    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const item of children) {
      const name = prefix + item.name;
      assert.ok(item.isDirectory() || item.isFile(), 'Unexpected dependency link.');
      const bytes = item.isFile() ? readFileSync(path.join(directory, name)) : null;
      const entry = [name, bytes?.length ?? -1];
      hash.update(JSON.stringify(entry));
      add?.(entry, bytes);
      if (bytes) {
        total += bytes.length;
        assert.ok(total <= maximum);
        hash.update(bytes);
      } else walk(name + '/');
    }
  }
  walk('');
  return hash.digest('hex');
}

// GitHub's Windows tar restores thousands of tiny files serially. Transfer a
// single checksummed index and independent Zstandard frames. Bound working
// memory to the compressed cache plus a batch or the largest native module.
export function saveDependencies(directory, cache, key) {
  const frames = [];
  const contents = [];
  let entries = [];
  let buffers = [];
  let size = 0;
  function flush() {
    if (!entries.length) return;
    const raw = buffers.length === 1 ? buffers[0] : Buffer.concat(buffers);
    const packed = zstdCompressSync(raw);
    frames.push({ entries, length: packed.length });
    contents.push(packed);
    entries = [];
    buffers = [];
    size = 0;
  }
  const digest = treeHash(directory, (entry, bytes) => {
    if (size + (bytes?.length ?? 0) > 16 * 1024 ** 2) flush();
    entries.push(entry);
    if (bytes) {
      buffers.push(bytes);
      size += bytes.length;
    }
  });
  flush();
  const index = Buffer.from(JSON.stringify({ key, digest, frames }) + '\n');
  const hash = sha().update(index);
  for (const data of contents) hash.update(data);
  const tmp = cache + '.' + randomUUID();
  writeFileSync(tmp, Buffer.concat([hash.digest(), index, ...contents]), { flag: 'wx' });
  renameSync(tmp, cache);
}

function readCache(cache, key) {
  const info = stat(cache);
  if (!info) return;
  assert.ok(info.isFile() && info.size <= maximum);
  const data = readFileSync(cache);
  assert.ok(sha().update(data.subarray(32)).digest().equals(data.subarray(0, 32)));
  const end = data.indexOf(10, 32);
  assert.ok(end > 32 && end <= 16 * 1024 ** 2);
  const { key: recorded, digest, frames } = JSON.parse(data.toString('utf8', 32, end));
  if (recorded !== key) return;
  assert.ok(Array.isArray(frames) && frames.length && /^[a-f0-9]{64}$/.test(digest));
  let offset = end + 1;
  let total = 0;
  const directories = new Set(['']);
  const names = new Set();
  for (const frame of frames) {
    assert.ok(Number.isSafeInteger(frame.length) && frame.length > 0);
    frame.data = data.subarray(offset, offset + frame.length);
    offset += frame.length;
    frame.size = 0;
    for (const [name, length] of frame.entries) {
      assert.equal(typeof name, 'string');
      assert.ok(!names.has(name.toLowerCase()));
      names.add(name.toLowerCase());
      const slash = name.lastIndexOf('/');
      const leaf = name.slice(slash + 1);
      // Every parent must already be declared under the new, empty root.
      assert.ok(directories.has(name.slice(0, slash + 1)));
      assert.ok(leaf && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(leaf));
      assert.ok(!/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(leaf));
      if (length === -1) directories.add(name + '/');
      else {
        assert.ok(Number.isSafeInteger(length) && length >= 0);
        frame.size += length;
      }
    }
    total += frame.size;
  }
  assert.ok(offset === data.length && total <= maximum);
  return { directories, frames, digest };
}

export async function restoreDependencies(directory, cache, key) {
  const existing = stat(directory);
  if (existing) assert.ok(existing.isDirectory(), 'Expected a real node_modules directory.');
  let snapshot;
  try {
    snapshot = readCache(cache, key);
    if (!snapshot) return false;
    if (existing) return treeHash(directory) === snapshot.digest;
  } catch (error) {
    console.warn('Invalid dependency cache. Running npm ci.', error.code ?? error.name);
    return false;
  }
  // Start only after validating the complete payload. Exclusive creation
  // prevents merging with a partial tree or overwriting another installation.
  for (const name of snapshot.directories) mkdirSync(path.join(directory, name));
  const hash = sha();
  for (const { entries, data, size } of snapshot.frames) {
    const bytes = zstdDecompressSync(data, { maxOutputLength: Math.max(1, size) });
    assert.equal(bytes.length, size);
    let offset = 0;
    const pending = entries.values();
    async function write() {
      for (const [file, length] of pending) {
        hash.update(JSON.stringify([file, length]));
        if (length === -1) continue;
        const contents = bytes.subarray(offset, offset + length);
        offset += length;
        hash.update(contents);
        await writeFile(path.join(directory, file), contents, { flag: 'wx' });
      }
    }
    const writes = await Promise.allSettled(Array.from({ length: 24 }, write));
    for (const result of writes) if (result.status === 'rejected') throw result.reason;
  }
  return hash.digest('hex') === snapshot.digest;
}

async function install(root) {
  const modules = path.join(root, 'node_modules');
  const folder = path.join(root, '.openpe');
  const cache = path.join(folder, 'ci-dependencies.bin');
  const key = process.platform === 'win32' && dependencyKey(root);
  if (key) {
    mkdirSync(folder, { recursive: true });
    assert.ok(stat(folder).isDirectory());
    if (await restoreDependencies(modules, cache, key)) {
      console.log('Verified the complete npm ci dependency tree.');
      return;
    }
  }
  execFileSync(process.execPath, [process.env.npm_execpath, ...fastInstall], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (key) saveDependencies(modules, cache, key);
}

if (process.argv[1] && path.resolve(process.argv[1]) === script)
  await install(fileURLToPath(new URL('../', import.meta.url)));
