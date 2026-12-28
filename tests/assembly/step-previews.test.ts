import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { createStepParserPool } from '../../server/library/service.mjs';
import { readCatalogStep } from '../../server/catalog-steps.mjs';
import {
  preparedStepMeshes,
  previewDigest,
  readPreparedStep,
  stepPreviewLock,
} from '../../server/step-previews.mjs';
import {
  encodeStepPreview,
  stepPreviewProducerDigest,
} from '../../scripts/prepare-step-meshes.mjs';

test('the preview lock covers the current STEP worker, appearance reader and OCCT converter', async () => {
  const { producer } = await stepPreviewLock();
  assert.equal(await stepPreviewProducerDigest(), producer);
});

test('a missing or damaged STEP index disables reuse without blocking conversion or hiding build errors', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'openpe-preview-index-'));
  const module = path.join(folder, 'step-previews.mjs');
  const index = path.join(folder, 'step-preview-lock.json');
  t.after(async () => {
    await unlink(index).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await unlink(module);
    await rmdir(folder);
  });
  await copyFile(new URL('../../server/step-previews.mjs', import.meta.url), module);
  const fixture = await import(pathToFileURL(module).href);
  const source = Buffer.from('unused');
  await assert.rejects(fixture.stepPreviewLock(), { code: 'ENOENT' });
  assert.equal(await fixture.preparedStepMeshes(source), null);
  await writeFile(index, '{');
  await assert.rejects(fixture.stepPreviewLock(), SyntaxError);
  assert.equal(await fixture.preparedStepMeshes(source), null);
  await copyFile(new URL('../../server/step-preview-lock.json', import.meta.url), index);
  assert.equal((await fixture.stepPreviewLock()).producer, (await stepPreviewLock()).producer);
});

test('packed STEP sources must match the pinned original and never return preview bytes', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'openpe-step-source-'));
  const source = await readFile(
    new URL(
      '../../resources/example-catalog/footprints/emc-flyback/models/M3_8mm_StandOff_Assembly.step',
      import.meta.url,
    ),
  );
  const hash = previewDigest(source);
  const target = path.join(folder, hash + '.br');
  t.after(async () => {
    await unlink(target);
    await rmdir(folder);
  });
  await writeFile(target, brotliCompressSync(Buffer.from('[{}]')));
  await assert.rejects(readCatalogStep(hash, undefined, folder), /Invalid bundled STEP/);
  const compressed = brotliCompressSync(source);
  await writeFile(target, Buffer.concat([compressed, Buffer.from('extra')]));
  await assert.rejects(readCatalogStep(hash, source.length, folder), /Invalid bundled STEP/);
  await writeFile(target, compressed);
  await assert.rejects(readCatalogStep('../' + hash, undefined, folder), /Invalid bundled STEP/);
  await assert.rejects(readCatalogStep(hash, source.length + 1, folder), /Invalid bundled STEP/);
  assert.deepEqual(await readCatalogStep(hash, source.length, folder), source);
});

test('prepared STEP meshes require exact approved source and decoded content, with independent retries', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-preview-'));
  const source = await readFile(
    new URL(
      '../../resources/example-catalog/footprints/models/Package_TO_SOT_THT.3dshapes/TO-220-5_P3.4x3.7mm_StaggerOdd_Lead3.8mm_Vertical.step',
      import.meta.url,
    ),
  );
  const { assets } = await stepPreviewLock();
  const entry = assets[previewDigest(source)];
  assert.ok(entry);
  const target = path.join(directory, entry.sha256 + '.br');
  const pool = createStepParserPool();
  t.after(async () => {
    pool.close();
    await unlink(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(directory);
  });
  const expected = await pool.run(source);
  const data = encodeStepPreview(expected.meshes);
  assert.equal(previewDigest(data), entry.sha256);
  assert.equal(await preparedStepMeshes(source, directory), null);
  const mismatch = Buffer.from(data);
  mismatch[0] ^= 1;
  await writeFile(target, brotliCompressSync(mismatch));
  assert.equal(await preparedStepMeshes(source, directory), null);
  await writeFile(target, brotliCompressSync(Buffer.alloc(entry.bytes + 1)));
  assert.equal(await preparedStepMeshes(source, directory), null);
  const compressed = brotliCompressSync(data);
  await writeFile(target, Buffer.concat([compressed, Buffer.from('local content')]));
  assert.equal(await preparedStepMeshes(source, directory), null);
  await writeFile(target, compressed);
  const changed = Buffer.from(source);
  changed[100] ^= 1;
  assert.equal(await preparedStepMeshes(changed, directory), null);
  const first = await preparedStepMeshes(source, directory);
  assert.ok(first);
  assert.deepEqual(first, expected.meshes);
  first[0].attributes.position.array[0] += 10;
  assert.deepEqual(await preparedStepMeshes(source, directory), expected.meshes);
  assert.equal(await readPreparedStep({ ...entry, sha256: '../' + entry.sha256 }, directory), null);
  assert.equal(await readPreparedStep({ ...entry, bytes: Infinity }, directory), null);
  assert.deepEqual(await pool.run(source, undefined, { usePrepared: true }), expected);
  const model = { path: 'example "3D" \\ 10Ω.step', index: 3 };
  const response = await pool.run(source, undefined, { usePrepared: true, responseModel: model });
  assert.ok(Buffer.isBuffer(response));
  assert.deepEqual(JSON.parse(response.toString('utf8')), { ...expected, model });
  const converted = await pool.run(source, undefined, { responseModel: model });
  assert.equal(converted.toString('utf8'), JSON.stringify({ ...expected, model }));
  const malformed = Buffer.from('[], "extra": true');
  const sha256 = previewDigest(malformed);
  const invalid = path.join(directory, sha256 + '.br');
  await writeFile(invalid, brotliCompressSync(malformed));
  try {
    assert.equal(
      await readPreparedStep({ sha256, bytes: malformed.length }, directory, true),
      null,
    );
  } finally {
    await unlink(invalid);
  }
});
