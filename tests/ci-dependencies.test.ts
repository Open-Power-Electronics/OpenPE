import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { brotliCompressSync, zstdCompressSync } from 'node:zlib';
import { restoreDependencies, saveDependencies } from '../scripts/ci-dependencies.mjs';
import { cacheKeys, seedStepPreviews } from '../scripts/ci.mjs';

async function workspace(t: TestContext) {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(path.join(parent, 'ci-dependencies-'));
  t.after(async () => {
    assert.equal(path.dirname(dir), parent);
    assert.ok((await lstat(dir)).isDirectory());
    const all = await readdir(dir, { recursive: true, withFileTypes: true });
    assert.ok(all.every((entry) => entry.isFile() || entry.isDirectory()));
    await rm(dir, { recursive: true });
  });
  return dir;
}

test('dependency and compiler keys separate configuration changes from ordinary source edits', async (t) => {
  const dir = await workspace(t);
  const files = ['.nvmrc', 'package.json', 'package-lock.json', 'tsconfig.json', 'next.config.mjs'];
  for (const name of files) await writeFile(path.join(dir, name), name);
  const keys = () => cacheKeys(dir, ['lib/view.ts']).trim().split('\n');
  const original = keys();
  assert.match(original[0], /^dependencies=npm-ci-[a-f0-9]{64}$/);
  assert.match(original[1], /^types=tsc-[a-f0-9]{64}$/);
  assert.equal(cacheKeys(dir, ['docs/CORE.md']), '');
  await writeFile(path.join(dir, 'view.ts'), 'export const count = 2;');
  assert.deepEqual(keys(), original);
  for (const [i, name] of files.entries()) {
    await writeFile(path.join(dir, name), name + ' changed');
    const changed = keys();
    assert.equal(changed[0] !== original[0], i < 3, name);
    assert.notEqual(changed[1], original[1], name);
    await writeFile(path.join(dir, name), name);
  }
  await writeFile(path.join(dir, '.npmrc'), 'omit=optional');
  assert.equal(cacheKeys(dir, null), '');
});

test('CI seeds only intact locked previews into a fresh output directory', async (t) => {
  const dir = await workspace(t);
  const cache = path.join(dir, 'cache');
  const dest = path.join(dir, 'previews');
  const record = (data: string) => ({
    bytes: Buffer.byteLength(data),
    sha256: createHash('sha256').update(data).digest('hex'),
  });
  const good = record('[1]');
  const bad = record('[2]');
  const entries = [bad, good, good, record('[3]')];
  assert.equal(await seedStepPreviews(cache, dest, entries), 0);
  await mkdir(cache);
  const name = good.sha256 + '.br';
  const bytes = brotliCompressSync(Buffer.from('[1]'));
  await writeFile(path.join(cache, name), bytes);
  await writeFile(path.join(cache, bad.sha256 + '.br'), bytes);
  await writeFile(path.join(cache, 'unexpected.br'), bytes);
  assert.equal(await seedStepPreviews(cache, dest, entries), 1);
  assert.deepEqual(await readdir(dest), [name]);
  assert.deepEqual(await readFile(path.join(dest, name)), bytes);
  await writeFile(path.join(dest, name), 'local');
  assert.equal(await seedStepPreviews(cache, dest, entries), 0);
  assert.equal(await readFile(path.join(dest, name), 'utf8'), 'local');
});

test('a cached npm tree preserves shims, empty files, directories and binary bytes across frames', async (t) => {
  const dir = await workspace(t);
  const source = path.join(dir, 'installed');
  const cache = path.join(dir, 'cache');
  const restored = path.join(dir, 'node_modules');
  const files = new Map([
    ['.bin/tool.cmd', Buffer.from('node tool.js\r\n')],
    ['.package-lock.json', Buffer.from('{}')],
    ['@scope/package/a', Buffer.from([255, 0, 10, 13, 1])],
    ['@scope/package/b', Buffer.alloc(16 * 1024 ** 2 + 1, 127)],
    ['@scope/package/c', Buffer.alloc(0)],
  ]);
  for (const [name, bytes] of files) {
    await mkdir(path.dirname(path.join(source, name)), { recursive: true });
    await writeFile(path.join(source, name), bytes);
  }
  await mkdir(path.join(source, 'empty'));
  saveDependencies(source, cache, 'locked');
  assert.equal(await restoreDependencies(restored, cache, 'other'), false);
  await assert.rejects(lstat(restored), { code: 'ENOENT' });
  assert.equal(await restoreDependencies(restored, cache, 'locked'), true);
  for (const [name, bytes] of files)
    assert.deepEqual(await readFile(path.join(restored, name)), bytes);
  assert.deepEqual(await readdir(path.join(restored, 'empty')), []);
  assert.equal(await restoreDependencies(restored, cache, 'locked'), true);
  const lock = path.join(restored, '.package-lock.json');
  await writeFile(lock, '[]');
  assert.equal(await restoreDependencies(restored, cache, 'locked'), false);
  assert.equal(await readFile(lock, 'utf8'), '[]');
  await writeFile(lock, '{}');
  await writeFile(path.join(restored, 'extra.js'), '');
  assert.equal(await restoreDependencies(restored, cache, 'locked'), false);
  await rm(path.join(restored, 'extra.js'));
  await rm(lock);
  assert.equal(await restoreDependencies(restored, cache, 'locked'), false);
});

test('damaged or unsafe dependency records are rejected before creating any files', async (t) => {
  const dir = await workspace(t);
  const cache = path.join(dir, 'cache');
  const dest = path.join(dir, 'node_modules');
  const warnings = t.mock.method(console, 'warn', () => {});
  await writeFile(cache, 'truncated');
  assert.equal(await restoreDependencies(dest, cache, 'locked'), false);
  const data = zstdCompressSync(Buffer.from('x'));
  for (const name of ['../outside', '..\\outside', '/root', 'D:stream', 'CON', '.', '..', 'a.']) {
    const frames = [{ entries: [[name, 1]], length: data.length }];
    const header = JSON.stringify({ key: 'locked', digest: '0'.repeat(64), frames });
    const body = Buffer.concat([Buffer.from(header + '\n'), data]);
    await writeFile(cache, Buffer.concat([createHash('sha256').update(body).digest(), body]));
    assert.equal(await restoreDependencies(dest, cache, 'locked'), false);
  }
  assert.equal(warnings.mock.callCount(), 9);
  assert.deepEqual(await readdir(dir), ['cache']);
});
