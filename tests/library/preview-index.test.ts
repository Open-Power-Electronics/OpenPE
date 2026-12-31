import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { packLibraries } from '../../scripts/pack-libraries.mjs';
import { startServer } from '../../server/index.mjs';
import { libraryBlockBytes, openLibraryPack } from '../../server/library/pack.mjs';
import { createLibraryService } from '../../server/library/service.mjs';

async function temporaryLibrary(t: TestContext) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(path.join(parent, 'openpe-preview-index-'));
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.ok(path.basename(root).startsWith('openpe-preview-index-'));
    assert.ok(!(await lstat(root)).isSymbolicLink());
    assert.equal(await realpath(root), root);
    await rm(root, { recursive: true });
  });
  return root;
}

test('Assembly resolves a relative catalog lazily with the same package and shared symbol files', async (t) => {
  const root = await temporaryLibrary(t);
  const pkg = path.join('footprints', 'Fixture.pretty', 'Test.kicad_mod');
  const lib = path.join('symbols', 'Fixture.kicad_sym');
  await mkdir(path.join(root, 'symbols'));
  await mkdir(path.dirname(path.join(root, pkg)), { recursive: true });
  await writeFile(
    path.join(root, pkg),
    '(footprint "Test" (version 20260206) (descr "Native") (pad "1" smd rect) (model "Fixture.step"))',
  );
  await writeFile(
    path.join(root, lib),
    '(kicad_symbol_lib (version 20251024) (generator "openpe") (symbol "A") (symbol "B"))',
  );
  const footprint = { action: 'detail', kind: 'footprints', id: 'Fixture:Test' };
  const search = { action: 'search', kind: 'symbols', library: 'Fixture', query: 'A' };
  const scanned = createLibraryService({ root, dataDir: root });
  const expected = await (async () => {
    try {
      const index = await scanned.request({ action: 'snapshot' });
      const detail = await scanned.request(footprint);
      assert.deepEqual(index.files, [
        ['symbols:Fixture:A', lib],
        ['symbols:Fixture:B', lib],
        ['footprints:Fixture:Test', pkg],
      ]);
      assert.deepEqual(detail.pads, ['1']);
      assert.equal(detail.models[0].path, 'Fixture.step');
      return { index, detail, page: await scanned.request(search) };
    } finally {
      scanned.close();
    }
  })();
  const file = path.join(root, 'library-index.json');
  // The packed reader must find both symbol runs and preserve snapshot order.
  const [a, b, footprintFile] = expected.index.files;
  expected.index.files = [a, footprintFile, b];
  await writeFile(file, JSON.stringify(expected.index));
  for (const packed of [false, true]) {
    if (packed) await packLibraries(root);
    const bundled = createLibraryService({ root, dataDir: root, packed });
    try {
      assert.deepEqual(await bundled.request(search), expected.page);
      assert.deepEqual(await bundled.request({ action: 'status' }), {
        version: '10.0.0',
        symbols: 2,
        footprints: 1,
      });
      assert.deepEqual(await bundled.request(footprint), expected.detail);
      assert.deepEqual(await bundled.request({ action: 'snapshot' }), expected.index);
      for (const name of ['A', 'B']) {
        const symbol = await bundled.request({
          action: 'detail',
          kind: 'symbols',
          id: 'Fixture:' + name,
        });
        assert.equal(symbol.name, name);
      }
      await assert.rejects(bundled.request({ ...footprint, id: 'Fixture:Absent' }), /exact ID/);
    } finally {
      bundled.close();
    }
  }
  for (const invalid of ['../outside', '..\\outside', path.resolve(root, pkg)]) {
    const files = [...expected.index.files, ['footprints:Fixture:Unused', invalid]];
    await writeFile(file, JSON.stringify({ ...expected.index, files }));
    const rejected = createLibraryService({ root, dataDir: root });
    try {
      await assert.rejects(rejected.request(footprint), /Invalid index path/);
    } finally {
      rejected.close();
    }
  }
});

test('packed symbol lookups follow native inheritance across blocks and reject damaged data', async (t) => {
  const root = await temporaryLibrary(t);
  const dir = path.join(root, 'symbols', 'Parts.kicad_symdir');
  await mkdir(dir, { recursive: true });
  await mkdir(path.join(root, 'footprints'));
  const source = (body: string) => '(kicad_symbol_lib (version 20251024)\r\n' + body + ')\r\n';
  const parent = source('(symbol "Parent" (property "Description" "10 µF"))');
  const unrelated = source('(symbol "Unrelated")').padEnd(libraryBlockBytes);
  await writeFile(path.join(dir, 'a.kicad_sym'), parent);
  await writeFile(path.join(dir, 'b.kicad_sym'), unrelated);
  await writeFile(path.join(dir, 'c.kicad_sym'), source('(symbol "Child" (extends "Parent"))'));
  const detail = { action: 'detail', kind: 'symbols', id: 'Parts:Child' };
  const search = { action: 'search', kind: 'symbols', query: 'Child', includeAssetStatus: true };
  const loose = createLibraryService({ root, dataDir: root });
  t.after(() => loose.close());
  const index = await loose.request({ action: 'snapshot' });
  await writeFile(path.join(root, 'library-index.json'), JSON.stringify(index));
  const missing = createLibraryService({ root, dataDir: root, packed: true });
  try {
    await assert.rejects(missing.request(detail), /Reinstall OpenPE/);
  } finally {
    missing.close();
  }
  const cold = await packLibraries(root);
  assert.equal(cold.blocks, 3);
  assert.equal(cold.reused, 0);
  assert.equal((await packLibraries(root)).reused, 3);
  const pack = await openLibraryPack(root);
  assert.deepEqual(pack.symbolFiles('symbols/Parts.kicad_symdir', ['Child']), [
    'symbols/Parts.kicad_symdir/c.kicad_sym',
    'symbols/Parts.kicad_symdir/a.kicad_sym',
  ]);
  assert.equal(await pack.source('symbols/Parts.kicad_symdir/a.kicad_sym'), parent);
  await assert.rejects(pack.source('../outside'), /Invalid packaged/);
  const file = path.join(root, 'library-blocks.bin');
  const bytes = await readFile(file);
  const damaged = Buffer.from(bytes);
  const directory = await readFile(path.join(root, 'library-index.jsonl.br'));
  await writeFile(
    path.join(root, 'library-index.jsonl.br'),
    Buffer.concat([directory, Buffer.from([1])]),
  );
  await assert.rejects(openLibraryPack(root), /Invalid packaged/);
  await writeFile(path.join(root, 'library-index.jsonl.br'), directory);
  const { blocks } = JSON.parse(brotliDecompressSync(directory).toString().split('\n')[0]);
  const packed = createLibraryService({ root, dataDir: root, packed: true });
  t.after(() => packed.close());
  // The ID table is last. A plain name search must not decompress it. An
  // asset request must verify it and retry after the bytes are restored.
  damaged[damaged.length - 1] ^= 1;
  await writeFile(file, damaged);
  const plain = { ...search, includeAssetStatus: false };
  assert.deepEqual(await packed.request(plain), await loose.request(plain));
  await assert.rejects(packed.request(detail), /Invalid packaged/);
  damaged[damaged.length - 1] ^= 1;
  damaged[blocks[0].length] ^= 1;
  await writeFile(file, damaged);
  const [child, page] = await Promise.all([packed.request(detail), packed.request(search)]);
  assert.deepEqual(child, await loose.request(detail));
  assert.deepEqual(page, await loose.request(search));
  const other = { ...detail, id: 'Parts:Unrelated' };
  await assert.rejects(packed.request(other), /Invalid packaged/);
  await writeFile(file, bytes.subarray(1));
  await assert.rejects(packed.request(other), /Invalid packaged/);
  await writeFile(file, bytes);
  assert.deepEqual(await packed.request(other), await loose.request(other));
  const edited = parent.replace('10 µF', '22 µF');
  await writeFile(path.join(dir, 'a.kicad_sym'), edited);
  assert.equal((await packLibraries(root)).reused, 2);
  const repacked = await openLibraryPack(root);
  assert.equal(await repacked.source('symbols/Parts.kicad_symdir/a.kicad_sym'), edited);
  await writeFile(path.join(dir, 'b.kicad_sym'), unrelated + ' ');
  await assert.rejects(packLibraries(root), /Invalid KiCad library member/);
});

test('the authenticated model route returns the exact offline preview as JSON bytes', async (t) => {
  const temporary = await temporaryLibrary(t);
  const id = 'Inductor_SMD_Wurth:L_Wurth_WE-DD-7345straight';
  const unavailable = async () => assert.fail('A bundled model must not trigger a download.');
  const local = createLibraryService({
    root: temporary,
    dataDir: temporary,
    allowModelDownloads: false,
    modelFetcher: unavailable,
  });
  const expected = await local.model(id, 0).finally(() => local.close());
  assert.ok(expected.meshes.length > 0);
  const server = await startServer({
    dataDir: path.join(temporary, 'state'),
    libraryRoot: path.join(temporary, 'unprepared'),
    libraryModelFetcher: unavailable,
  });
  try {
    const url = server.base + '/api/library-model?id=' + encodeURIComponent(id);
    assert.equal((await fetch(url)).status, 401);
    const headers = { 'X-OpenPE-Token': server.token };
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(Number(response.headers.get('content-length')), bytes.length);
    assert.deepEqual(JSON.parse(bytes.toString('utf8')), expected);
    const local = await fetch(url + '&local=1', { headers });
    assert.equal(local.status, 200);
    assert.deepEqual(Buffer.from(await local.arrayBuffer()), bytes);
    assert.equal((await fetch(url + '&index=99', { headers })).status, 422);
  } finally {
    server.close();
  }
});
