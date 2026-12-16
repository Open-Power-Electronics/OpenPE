import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { startServer } from '../server/index.mjs';
import { createLibraryService } from '../server/libraries.mjs';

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
      return { index, detail };
    } finally {
      scanned.close();
    }
  })();
  const file = path.join(root, 'library-index.json');
  await writeFile(file, JSON.stringify(expected.index));
  const bundled = createLibraryService({ root, dataDir: root });
  try {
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
    assert.equal((await fetch(url + '&index=99', { headers })).status, 422);
  } finally {
    server.close();
  }
});
