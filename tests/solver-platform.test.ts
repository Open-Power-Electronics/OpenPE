import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import {
  compareSourceTars,
  prepareSolverSourceOutput,
  thermalPackage,
} from '../scripts/pack-solver-sources.mjs';
import {
  assertSolverPlatforms,
  hostSolverPlatform,
  solverPlatforms,
} from '../server/solver-platform.mjs';
import { spiceRuntime } from '../plugins/spice-simulation/host/spice-runtime.mjs';

test('solver source verification checks every decompressed byte and rejects damaged streams', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'openpe-source-'));
  const original = path.join(folder, 'source.tar.gz');
  const packed = path.join(folder, 'source.tar.zst');
  t.after(async () => {
    for (const file of [original, packed]) await unlink(file);
    await rmdir(folder);
  });
  const tar = Buffer.from(Array.from({ length: 180_224 }, (_, i) => i % 251));
  const expected = { size: tar.length, sha256: createHash('sha256').update(tar).digest('hex') };
  await writeFile(original, gzipSync(tar));
  const exact = zstdCompressSync(tar);
  await writeFile(packed, exact);
  assert.deepEqual(await compareSourceTars(original, packed), expected);
  const changed = Buffer.from(tar);
  changed[65536] ^= 1;
  for (const bytes of [changed, tar.subarray(0, -1), Buffer.concat([tar, Buffer.alloc(1)])]) {
    await writeFile(packed, zstdCompressSync(bytes));
    await assert.rejects(compareSourceTars(original, packed), /source differs/);
  }
  await writeFile(packed, Buffer.from('invalid'));
  await assert.rejects(compareSourceTars(original, packed), { code: /^ZSTD_/ });
  await writeFile(packed, exact.subarray(0, -1));
  await assert.rejects(compareSourceTars(original, packed), /source differs|unexpected end/i);
  await writeFile(packed, exact);
  await writeFile(original, Buffer.from('invalid gzip'));
  await assert.rejects(compareSourceTars(original, packed), { code: 'Z_DATA_ERROR' });
  await writeFile(original, gzipSync(tar));
  const missing = path.join(folder, 'missing');
  await assert.rejects(compareSourceTars(missing, packed), { code: 'ENOENT', path: missing });
  await assert.rejects(compareSourceTars(original, missing), { code: 'ENOENT', path: missing });
  assert.deepEqual(await compareSourceTars(original, packed), expected);
});

test('solver packaging creates an absent thermal source directory and preserves existing files', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'openpe-pack-'));
  const thermal = path.join(root, 'thermal');
  const runtime = path.join(thermal, '1');
  const sources = path.join(runtime, 'sources');
  const file = path.join(sources, 'original.tar.xz');
  t.after(async () => {
    await unlink(file);
    for (const dir of [sources, runtime, thermal, root]) await rmdir(dir);
  });
  await mkdir(runtime, { recursive: true });
  await prepareSolverSourceOutput(root);
  await writeFile(file, 'original', { flag: 'wx' });
  await prepareSolverSourceOutput(root);
  assert.equal(await readFile(file, 'utf8'), 'original');
});

test('thermal package allowlist retains runtime, notices and uncompressed build files', async () => {
  const lock = JSON.parse(await readFile('resources/thermal-lock.json', 'utf8'));
  const host = lock.platforms[hostSolverPlatform()];
  const { filter } = thermalPackage();
  assert.equal(new Set(filter).size, filter.length);
  assert.ok(filter.every((name: string) => !/[*?]|\.(?:tgz|gz)$/.test(name)));
  for (const file of Object.keys(host.files)) assert.ok(filter.includes(file), file);
  for (const { name } of [...lock.sourceNotices, ...(host.sourceNotices ?? [])])
    assert.ok(filter.includes('licenses/' + name), name);
  for (const { name } of host.sourceFiles ?? [])
    assert.ok(filter.includes('sources/' + name), name);
});

test('every solver lock covers all supported hosts and rejects incomplete or foreign platforms', async () => {
  for (const name of ['ngspice', 'thermal']) {
    const lock = JSON.parse(await readFile(`resources/${name}-lock.json`, 'utf8'));
    assert.deepEqual(Object.keys(lock.platforms).sort(), [...solverPlatforms].sort());
    assert.equal(assertSolverPlatforms(lock.platforms), lock.platforms[hostSolverPlatform()]);
    for (const platform of solverPlatforms) {
      const incomplete = { ...lock.platforms };
      delete incomplete[platform];
      assert.throws(() => assertSolverPlatforms(incomplete), /missing platform/);
      const entry = lock.platforms[platform];
      for (const executable of Object.values(entry.executables ?? { ngspice: entry.executable }))
        assert.match(entry.files[executable as string], /^[a-f0-9]{64}$/);
    }
    assert.throws(
      () => assertSolverPlatforms({ ...lock.platforms, 'linux-arm64': {} }),
      /Unknown solver platform/,
    );
  }
});

test('SPICE selects the bundled host executable and removes inherited solver and loader overrides', (context) => {
  for (const key of [
    'SPICE_SCRIPTS',
    'NGSPICE_INPUT_DIR',
    'OPENPE_NGSPICE',
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'DYLD_LIBRARY_PATH',
  ]) {
    const previous = process.env[key];
    process.env[key] = 'foreign-library-or-executable';
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const root = path.resolve('trusted-bundled-spice');
  const runtime = spiceRuntime(root);
  assert.equal(
    runtime.executable,
    path.join(root, 'bin', process.platform === 'win32' ? 'ngspice_con.exe' : 'ngspice'),
  );
  assert.equal(runtime.env.SPICE_SCRIPTS, path.join(root, 'share/ngspice/scripts'));
  for (const key of [
    'NGSPICE_INPUT_DIR',
    'OPENPE_NGSPICE',
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'DYLD_LIBRARY_PATH',
  ])
    assert.equal((runtime.env as NodeJS.ProcessEnv)[key], undefined, key);
});
