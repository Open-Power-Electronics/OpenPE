import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { publishPinnedFile, readPinnedFile } from '../../scripts/examples/shared/pinned-file.mjs';
import { temporaryDirectory } from '../fixtures/temporary-directory';

test('pinned assets publish one complete file across simultaneous preparations', async (t) => {
  const root = await realpath(await temporaryDirectory(t, 'pinned-file'));
  const directory = path.join(root, 'assets', 'models');
  const file = path.join(directory, 'sample.step');
  const content = Buffer.from('local fixture');
  assert.equal(await readPinnedFile(file, content.length), null);
  assert.deepEqual(await readdir(root), []);
  const results = await Promise.all(
    Array.from({ length: 4 }, () => publishPinnedFile(file, content)),
  );
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(await readPinnedFile(file, content.length), content);
  const info = await stat(file);
  assert.equal(info.nlink, 1);
  assert.equal(await publishPinnedFile(file, content), false);
  assert.equal((await stat(file)).ino, info.ino);
  assert.deepEqual(await readdir(directory), ['sample.step']);
});

test('pinned assets preserve a competing file and leave no partial output on cancellation', async (t) => {
  const root = await realpath(await temporaryDirectory(t, 'pinned-race'));
  const file = path.join(root, 'sample.lib');
  assert.equal(await readPinnedFile(file, 8), null);
  await writeFile(file, 'original');
  await assert.rejects(publishPinnedFile(file, Buffer.from('incoming')), /different file/);
  await assert.rejects(readPinnedFile(file, 7), /at most 7 bytes/);
  assert.equal(await readFile(file, 'utf8'), 'original');
  const stage = path.join(root, 'another.lib');
  const pending = new AbortController();
  const publish = publishPinnedFile(stage, Buffer.from('model'), pending.signal);
  pending.abort();
  await assert.rejects(publish, { name: 'AbortError' });
  assert.deepEqual(await readdir(root), ['sample.lib']);
});

test('pinned assets reject linked ancestors before reads or staging', async (t) => {
  const root = await realpath(await temporaryDirectory(t, 'pinned-links'));
  const other = path.join(root, 'other');
  const alias = path.join(root, 'alias');
  await mkdir(other);
  await symlink(other, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const file = path.join(alias, 'nested', 'example.step');
  await assert.rejects(readPinnedFile(file, 1024), /ordinary directory/);
  await assert.rejects(publishPinnedFile(file, Buffer.from('model')), /ordinary directory/);
  assert.deepEqual(await readdir(other), []);
});
