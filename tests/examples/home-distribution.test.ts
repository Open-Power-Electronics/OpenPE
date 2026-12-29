import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { buildHomePreviews } from '../../scripts/build-home-previews.mjs';
import { packExamples } from '../../scripts/pack-examples.mjs';
import { homeExampleCatalog } from '../../lib/home-examples';
import pins from '../../resources/example-catalog/native-files.json';
import { inflateHomeBytes } from '../../lib/home-bytes';

// Check the transport against files on disk without using the packer, its
// input reader or the application decoder. Include the binary FreeCAD ZIPs.
async function checkNativePacks(root: string) {
  const lib = path.join(root, 'lib');
  const drawings = JSON.parse(await readFile(path.join(lib, 'home-preview-sheets.json'), 'utf8'));
  assert.deepEqual(
    Object.keys(drawings),
    homeExampleCatalog.map(({ id }) => id),
  );
  for (const { id, directory, file } of homeExampleCatalog) {
    const reviewed = pins[id as keyof typeof pins];
    const packet = JSON.parse(
      await readFile(path.join(lib, 'home-project-data', id + '.json'), 'utf8'),
    );
    assert.deepEqual(Object.keys(packet).sort(), [
      'bytes',
      'entry',
      'files',
      'gzip',
      'hash',
      'id',
      'provenance',
    ]);
    assert.equal(packet.id, id);
    assert.equal(packet.entry, file + '.kicad_pro');
    const raw = gunzipSync(Buffer.from(packet.gzip, 'base64'));
    const files = [];
    let offset = 0;
    for (const name of Object.keys(reviewed.native)) {
      const original = await readFile(path.join(root, 'examples', directory, name));
      const end = offset + original.length;
      assert.ok(raw.subarray(offset, end).equals(original), directory + '/' + name);
      files.push({ name, length: original.length });
      offset = end;
    }
    assert.equal(offset, raw.length, id);
    assert.equal(packet.bytes, raw.length, id);
    assert.deepEqual(packet.files, files, id);
    const drawing = gunzipSync(Buffer.from(drawings[id].gzip, 'base64'));
    assert.equal(createHash('sha256').update(drawing).digest('hex'), reviewed.thumbnailSha256, id);
    assert.equal(JSON.parse(drawing.toString())[0], 'svg');
    assert.ok(!drawing.includes('(kicad_sch'));
  }
}

test('Home packs are incremental, omit private files and reject changes before publication', async (t) => {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(path.join(parent, 'openpe-home-distribution-'));
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.ok(path.basename(root).startsWith('openpe-home-distribution-'));
    assert.equal(await realpath(root), root);
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true }))
      assert.ok(!entry.isSymbolicLink());
    await rm(root, { recursive: true });
  });
  const lib = path.join(root, 'lib');
  await mkdir(lib);
  for (const { id, directory } of homeExampleCatalog) {
    const { native, support } = pins[id as keyof typeof pins];
    for (const name of Object.keys({ ...native, ...support })) {
      const file = path.join('examples', directory, name);
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await copyFile(file, path.join(root, file));
    }
  }
  const id = 'reference-lm2596-to220-5-buck';
  const stem = 'lm2596-to220-5-buck';
  const project = path.join(root, 'examples', 'references', stem);
  const local = Buffer.from('local content must stay private');
  for (const name of [
    'private.kicad_sch',
    'secret.txt',
    'models/LM2596-5.lib',
    'models/extra.step',
    'spice-simulation/out.raw',
  ]) {
    await mkdir(path.dirname(path.join(project, name)), { recursive: true });
    await writeFile(path.join(project, name), local);
  }
  const packet = path.join(lib, 'home-project-data', id + '.json');
  const source = path.join(project, stem + '.kicad_pro');
  const original = await readFile(source);
  const { mtimeMs } = await stat(source);
  assert.equal((await buildHomePreviews(root)).length, 18);
  await checkNativePacks(root);
  const generated = await readFile(packet, 'utf8');
  const clean = JSON.parse(generated);
  assert.ok(!generated.includes(local.toString()));
  assert.equal(JSON.parse(original.toString()).meta.version, 3);
  assert.equal((await stat(source)).mtimeMs, mtimeMs);
  const previews = path.join(lib, 'home-preview-sheets.json');
  const drawings = await readFile(previews, 'utf8');
  const cached = JSON.parse(drawings);
  const published = (await stat(packet)).mtimeMs;
  const drawn = (await stat(previews)).mtimeMs;
  assert.deepEqual(await buildHomePreviews(root), []);
  assert.equal((await stat(packet)).mtimeMs, published);
  assert.equal((await stat(previews)).mtimeMs, drawn);

  // Neither matching times nor untrusted cache metadata can authorize output.
  const injected = gzipSync(local, { level: 9 });
  injected[9] = 255;
  cached[id] = {
    ...cached[id],
    bytes: local.length,
    hash: createHash('sha256').update(local).digest('hex'),
    gzip: injected.toString('base64'),
  };
  await writeFile(previews, JSON.stringify(cached));
  const fake = Buffer.from(clean.gzip, 'base64');
  fake[16] ^= 1;
  await writeFile(
    packet,
    JSON.stringify({ ...clean, gzip: fake.toString('base64'), private: local.toString() }),
  );
  assert.deepEqual(await buildHomePreviews(root), [id]);
  assert.equal(await readFile(packet, 'utf8'), generated);
  assert.equal(await readFile(previews, 'utf8'), drawings);
  await assert.rejects(inflateHomeBytes({ ...clean, bytes: clean.bytes - 1 }), /Oversized/);
  await assert.rejects(inflateHomeBytes({ ...clean, hash: 'invalid' }), /checksum/);

  const changed = Buffer.from(original);
  changed[0] ^= 1;
  await writeFile(source, changed);
  await utimes(source, mtimeMs / 1000, mtimeMs / 1000);
  await assert.rejects(buildHomePreviews(root), /Unreviewed example content/);
  await assert.rejects(packExamples(root, root), /Unreviewed example content/);
  await assert.rejects(lstat(path.join(root, 'examples-native')), { code: 'ENOENT' });
  assert.deepEqual(await readFile(source), changed);
  assert.equal(await readFile(packet, 'utf8'), generated);
  await writeFile(source, original);
  const twin = path.join(root, 'linked-original');
  await link(source, twin);
  await assert.rejects(buildHomePreviews(root), /regular example file/);
  await unlink(twin);
  const license = path.join(root, 'examples', 'emc-flyback', 'LICENSES', 'LICENSE.txt');
  await writeFile(license, local);
  await assert.rejects(packExamples(root, root), /Unreviewed example content/);
  assert.deepEqual(await readFile(license), local);
});
