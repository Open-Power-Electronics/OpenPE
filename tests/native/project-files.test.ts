import { nativeDesignFiles } from '../fixtures/power-examples';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  mkdtemp,
  mkdir,
  readFile,
  rename,
  writeFile,
  readdir,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { homeExampleCatalog, homeExampleNativePath, homeReferences } from '../../lib/home-examples';
import { projectFromNativeFiles, projectNativeFiles } from '../../lib/kicad/project';
import { createBlankProject } from '../../lib/project/blank';
import { ProjectCore } from '../../core/project-core';

const require = createRequire(import.meta.url);
const {
  checkRecovered,
  projectDigest,
  readNativeProject,
  writeNativeProject,
  validateNativeFiles,
} = require('../../electron/native-project.cjs');
const { FileGrants } = require('../../electron/file-grants.cjs');
const atomicWrite = async (file: string, source: string | Buffer) => {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, source);
  await (await import('node:fs/promises')).rename(temporary, file);
};
const bundle = (value = 'original') => ({
  entry: 'circuit.kicad_pro',
  files: [
    {
      name: 'circuit.kicad_pro',
      source: JSON.stringify({ meta: { filename: 'circuit.kicad_pro' }, value }),
    },
    { name: 'circuit.kicad_sch', source: `(kicad_sch (${value}))` },
    { name: 'circuit.kicad_pcb', source: `(kicad_pcb (${value}))` },
    { name: 'fp-lib-table', source: '(fp_lib_table)' },
  ],
});

test('selecting one project file reads bounded sibling sources; schematic entry resolves to the same project', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  try {
    const expected = bundle();
    await writeNativeProject(path.join(directory, expected.entry), expected, atomicWrite);
    await writeFile(path.join(directory, 'circuit.kicad_prl'), '{"private":"settings"}');
    await writeFile(path.join(directory, 'other.kicad_pro'), '{}');
    await writeFile(path.join(directory, 'readme.md'), 'not project source');
    await mkdir(path.join(directory, 'models'));
    await writeFile(
      path.join(directory, 'models', 'amplifier.lib'),
      '.subckt amplifier 1 2\n.ends\n',
    );
    await writeFile(path.join(directory, 'models', 'body.step'), 'binary model is not text source');
    await mkdir(path.join(directory, 'history.git'));
    await writeFile(path.join(directory, 'history.git', 'ignored.lib'), 'private');
    const savedRun = path.join(directory, 'schematic-spice');
    await mkdir(savedRun, { recursive: true });
    await writeFile(path.join(savedRun, 'circuit.cir'), '* private execution deck');
    await writeFile(path.join(savedRun, 'example-model-0.lib'), '.subckt private 1 2\n.ends\n');
    await writeFile(path.join(savedRun, 'waveforms.raw'), Buffer.from([0, 1, 2]));
    const retiredRun = path.join(directory, 'spice-simulation');
    await mkdir(retiredRun);
    await writeFile(path.join(retiredRun, 'circuit.cir'), '* retired execution deck');
    const savedThermal = path.join(directory, 'layout-thermal');
    await mkdir(savedThermal, { recursive: true });
    await writeFile(path.join(savedThermal, 'process.cir'), '* private thermal execution artifact');
    await writeFile(path.join(savedThermal, 'input.json'), '{"private":"thermal model"}');
    await writeFile(path.join(savedThermal, 'field.vtu'), '<VTKFile/>');
    const portable = {
      name: 'models/shared.lib',
      source: '.subckt portable 1 2\n.ends\n',
    };
    await mkdir(path.join(savedRun, 'models'));
    await writeFile(path.join(savedRun, 'models', 'obsolete.lib'), '* not a shared project model');
    await writeFile(path.join(directory, portable.name), portable.source);
    expected.files.push(portable);
    expected.files.push({ name: 'models/amplifier.lib', source: '.subckt amplifier 1 2\n.ends\n' });
    const loaded = await readNativeProject(path.join(directory, expected.entry));
    assert.equal(loaded.entry, expected.entry);
    assert.deepEqual(
      loaded.files.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)),
      expected.files.sort((a, b) => a.name.localeCompare(b.name)),
    );
    assert.deepEqual(
      await readNativeProject(path.join(directory, 'circuit.kicad_sch')),
      await readNativeProject(path.join(directory, expected.entry)),
    );
    await assert.rejects(readNativeProject(path.join(directory, 'readme.md')), /Choose a KiCad/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the project digest follows the names and bytes of its files only', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { entry: name, files } = bundle();
  const library = { name: 'models/switch.lib', source: '* 10 \u00b5s\n', encoding: 'latin1' };
  const written = { entry: name, files: [library, ...files] };
  const entry = path.join(directory, written.entry);
  await writeNativeProject(entry, written, atomicWrite);
  const read = async () => projectDigest(await readNativeProject(entry));
  const saved = await projectDigest(written);
  assert.match(saved, /^[0-9a-f]{64}$/);
  assert.equal(await read(), saved, 'Files read back are the ones that were written.');
  await writeFile(path.join(directory, 'circuit.kicad_prl'), '{}');
  await writeFile(path.join(directory, 'NOTES.md'), 'Leave probe access.');
  assert.equal(await read(), saved, 'Local settings and notes are not project files.');

  const model = path.join(directory, 'models', 'switch.lib');
  const original = await readFile(model);
  await writeFile(model, Buffer.from('* 20 \u00b5s\n', 'latin1'));
  assert.notEqual(await read(), saved);
  await writeFile(model, original);
  assert.equal(await read(), saved);
  await writeFile(path.join(directory, 'models', 'diode.lib'), '');
  assert.notEqual(await read(), saved, 'A library added next to the project counts.');
  await rm(path.join(directory, 'models', 'diode.lib'));
  await rename(model, path.join(directory, 'models', 'renamed.lib'));
  assert.notEqual(await read(), saved);
});

test('a stale open cannot detach a recovered location after the files change', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  const grants = new FileGrants();
  t.after(async () => {
    grants.clear();
    await rm(directory, { recursive: true, force: true });
  });
  const entry = path.join(directory, bundle().entry);
  await writeNativeProject(entry, bundle(), atomicWrite);
  const id = grants.createImport(entry, await projectDigest(await readNativeProject(entry)));
  await writeFile(entry, bundle('changed').files[0].source);
  const changed = await readNativeProject(entry);
  await assert.rejects(
    checkRecovered(grants, changed, () => {
      throw new Error('Window replaced.');
    }),
    /Window replaced/,
  );
  assert.equal(grants.location(id), entry);
  await checkRecovered(grants, changed, () => {});
  assert.equal(grants.location(id), null);
});

test('the native reader counts sources discovered before walking the project only once', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  try {
    const expected = bundle();
    const entry = path.join(directory, expected.entry);
    const model = '* model';
    for (let index = expected.files.length; index < 128; index++) {
      expected.files.push({ name: `models/reference-${index}.lib`, source: model });
    }
    await writeNativeProject(entry, expected, atomicWrite);
    const loaded = await readNativeProject(entry);
    assert.equal(loaded.files.length, 128);
    await writeFile(path.join(directory, 'models', 'extra.lib'), model);
    await assert.rejects(readNativeProject(entry), /maximum 128/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('opening a named root leaves detached sheet files on disk and outside the project', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  try {
    const root = bundle();
    const entry = path.join(directory, root.entry);
    await writeNativeProject(entry, root, atomicWrite);
    const detached = path.join(directory, 'Detached.kicad_sch');
    const source = '(kicad_sch (property "Sheetfile" "Missing.kicad_sch"))';
    await writeFile(detached, source);
    const opened = await readNativeProject(entry);
    assert.deepEqual(
      opened.files.map(({ name }: { name: string }) => name).sort(),
      root.files.map(({ name }) => name).sort(),
    );
    assert.equal(await readFile(detached, 'utf8'), source);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('adding a child from an existing KiCad folder keeps the original hierarchy on disk', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-hierarchy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const initial = createBlankProject();
  const core = new ProjectCore(initial);
  const add = (target: ProjectCore, schematicId: string, name: string) =>
    target.execute('schematic.sheet.create', {
      schematicId,
      name,
      fileName: name + '.kicad_sch',
      position: { x: 25.4, y: 25.4 },
      pins: [],
    }) as { schematicId: string };
  const stage = add(core, initial.schematic.id, 'Stage');
  add(core, initial.schematic.id, 'Flat');
  const legacy = projectNativeFiles(core.getSnapshot().project!, 'circuit.kicad_pro');
  const root = legacy.files.find(({ name }) => name === 'circuit.kicad_sch')!;
  const parent = legacy.files.find(({ name }) => name === 'sheets/Stage.kicad_sch')!;
  const flat = legacy.files.find(({ name }) => name === 'sheets/Flat.kicad_sch')!;
  parent.name = 'old/power/Stage.kicad_sch';
  flat.name = 'Flat.kicad_sch';
  root.source = root.source
    .replace('sheets/Stage.kicad_sch', parent.name)
    .replace('sheets/Flat.kicad_sch', flat.name);
  const entry = path.join(directory, legacy.entry);
  await writeNativeProject(entry, legacy, atomicWrite);
  const loaded = await readNativeProject(entry);
  const opened = new ProjectCore(projectFromNativeFiles(loaded));
  const ordered = (files: typeof legacy.files) =>
    files.slice().sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(ordered(opened.getNativeFiles().files), ordered(loaded.files));
  add(opened, stage.schematicId, 'Driver');
  const saved = opened.getNativeFiles();
  for (const original of [root, flat])
    assert.deepEqual(
      saved.files.find(({ name }) => name === original.name),
      original,
    );
  const changed = saved.files.find(({ name }) => name === parent.name)!;
  const reference = '../../sheets/Driver.kicad_sch';
  assert.ok(changed.source.includes('"' + reference + '"'));
  assert.ok(saved.files.some(({ name }) => name === 'sheets/Driver.kicad_sch'));
  await writeNativeProject(entry, saved, atomicWrite);
  const reopened = projectFromNativeFiles(await readNativeProject(entry));
  assert.deepEqual(ordered(projectNativeFiles(reopened).files), ordered(saved.files));
  const copy = projectNativeFiles(reopened, 'copy.kicad_pro');
  const copyNames = copy.files
    .map(({ name }) => name)
    .filter((name) => name.endsWith('.kicad_sch'));
  assert.deepEqual(
    copyNames.sort(),
    [flat.name, parent.name, 'copy.kicad_sch', 'sheets/Driver.kicad_sch'].sort(),
  );
  projectFromNativeFiles(copy);
  for (const invalid of [
    '../../../sheets/Driver.kicad_sch',
    '../../Flat.kicad_sch',
    '../../sheets/../Flat.kicad_sch',
    '../sheets/Driver.kicad_sch',
  ]) {
    const source = changed.source.replace(reference, invalid);
    assert.throws(
      () =>
        projectFromNativeFiles({
          ...saved,
          files: saved.files.map((file) => (file === changed ? { ...file, source } : file)),
        }),
      /contained relative/,
    );
    await writeFile(path.join(directory, parent.name), source);
    await assert.rejects(readNativeProject(entry), /must stay inside/);
  }
});

test('deleting a branch preserves a differently named root on Save and reopen', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-files-'));
  try {
    const project = createBlankProject();
    const schematicId = project.schematic.id;
    const core = new ProjectCore(project);
    const { blockId } = core.execute('schematic.sheet.create', {
      schematicId,
      name: 'Stage',
      fileName: 'Stage.kicad_sch',
      position: { x: 25.4, y: 25.4 },
      pins: [],
    }) as { blockId: string };
    const before = projectNativeFiles(core.getSnapshot().project!, 'circuit.kicad_pro');
    const root = before.files.find(({ name }) => name === 'circuit.kicad_sch')!;
    root.name = 'Drawing.kicad_sch';
    const entry = path.join(directory, before.entry);
    await writeNativeProject(entry, before, atomicWrite);
    const opened = new ProjectCore(projectFromNativeFiles(await readNativeProject(entry)));
    opened.execute('schematic.delete', { schematicId, ids: [blockId] });
    const after = projectNativeFiles(opened.getSnapshot().project!);
    await writeNativeProject(entry, after, atomicWrite);
    const reopened = await readNativeProject(entry);
    assert.equal(projectFromNativeFiles(reopened).schematic.id, schematicId);
    assert.deepEqual(
      reopened.files
        .filter(({ name }: { name: string }) => name.endsWith('.kicad_sch'))
        .map(({ name }: { name: string }) => name),
      ['Drawing.kicad_sch'],
    );
    assert.equal(
      await readFile(path.join(directory, 'sheets/Stage.kicad_sch'), 'utf8'),
      before.files.find(({ name }) => name === 'sheets/Stage.kicad_sch')!.source,
    );
    const saveAs = projectNativeFiles(opened.getSnapshot().project!, 'renamed.kicad_pro');
    assert.equal(projectFromNativeFiles(saveAs).schematic.id, schematicId);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('native source names reject traversal, aliases, duplicate case and non-engineering files before writes', () => {
  for (const name of [
    '../circuit.kicad_sch',
    'C:/circuit.kicad_sch',
    'folder\\circuit.kicad_sch',
    'folder/../circuit.kicad_sch',
    'con.kicad_sch',
    'circuit.openpe.json',
    '.git/circuit.kicad_sch',
    'spice/circuit/circuit.cir',
    'schematic-spice/circuit.cir',
    'schematic-spice/model.lib',
    'spice-simulation/circuit.cir',
    'layout-thermal/input.kicad_sch',
    'pe-layout-skill/input.kicad_sch',
    'layout-parasitics/input.lib',
    'custom@example/input.kicad_sch',
    'upstream/input.kicad_sch',
  ]) {
    assert.throws(
      () => validateNativeFiles({ entry: name, files: [{ name, source: '' }] }),
      /Invalid/,
    );
  }
  assert.throws(
    () =>
      validateNativeFiles({
        entry: 'a.kicad_pro',
        files: [
          { name: 'a.kicad_pro', source: '{}' },
          { name: 'A.kicad_pro', source: '{}' },
        ],
      }),
    /duplicate/,
  );
});

test('same-folder KiCad project pairs open independently and schematic aliases select their owning grant', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-neighbours-'));
  try {
    const entries = homeReferences.slice(0, 2);
    for (const entry of entries)
      for (const extension of ['kicad_pro', 'kicad_sch', 'kicad_pcb']) {
        const name = `${entry.file}.${extension}`;
        await writeFile(
          path.join(directory, name),
          await readFile(path.resolve(entry.root, entry.directory, name)),
        );
      }
    const grants = new FileGrants();
    const boards = new Set<string>();
    for (const entry of entries) {
      const filename = `${entry.file}.kicad_pro`,
        file = path.join(directory, filename);
      const loaded = await readNativeProject(file);
      assert.equal(loaded.entry, filename);
      assert.deepEqual(
        loaded.files.map((item: { name: string }) => item.name).sort(),
        ['kicad_pro', 'kicad_sch', 'kicad_pcb']
          .map((extension) => `${entry.file}.${extension}`)
          .sort(),
      );
      const project = projectFromNativeFiles(loaded);
      assert.ok(project.pcb);
      boards.add(project.pcb.id);
      assert.deepEqual(
        projectNativeFiles(project)
          .files.map((item) => item.name)
          .sort(),
        loaded.files.map((item: { name: string }) => item.name).sort(),
      );
      const fileId = grants.create(file);
      grants.setProjectFiles(
        fileId,
        loaded.files.map((item: { name: string }) => path.join(directory, item.name)),
      );
      const schematic = path.join(directory, `${entry.file}.kicad_sch`);
      assert.equal(grants.findOpen(schematic), fileId);
      assert.equal((await readNativeProject(schematic)).entry, filename);
    }
    assert.equal(boards.size, 2, 'Each project retains its own board.');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('every checked-in Home project opens its own native design without collecting pinned upstream circuits', async () => {
  const grants = new FileGrants();
  for (const entry of homeExampleCatalog) {
    const destination = path.resolve(homeExampleNativePath(entry.id));
    const loaded = await readNativeProject(destination);
    assert.deepEqual(
      loaded.files
        .filter((item: { name: string }) => /\.kicad_(?:pro|sch|pcb)$/i.test(item.name))
        .map((item: { name: string }) => item.name)
        .sort(),
      nativeDesignFiles(entry.file),
    );
    const project = projectFromNativeFiles(loaded);
    assert.ok(project.pcb);
    assert.ok(!loaded.files.some((item: { name: string }) => item.name.startsWith('upstream/')));
    assert.equal(projectNativeFiles(project).entry, loaded.entry);
    assert.equal(loaded.entry, `${entry.file}.kicad_pro`);
    assert.equal(
      JSON.parse(loaded.files.find((item: { name: string }) => item.name === loaded.entry).source)
        .meta.filename,
      loaded.entry,
    );
    const fileId = grants.create(destination);
    grants.setProjectFiles(
      fileId,
      loaded.files.map((item: { name: string }) =>
        path.resolve(path.dirname(destination), item.name),
      ),
    );
    grants.release(fileId);
  }
});

test('nested circuit files require explicit Sheetfile ownership while nested auxiliary sources remain visible', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-sheet-ownership-'));
  try {
    const root = bundle();
    root.files.find((item) => item.name === 'circuit.kicad_sch')!.source =
      '(kicad_sch (sheet (property "Sheetfile" "sheets/child.kicad_sch")))';
    await writeNativeProject(path.join(directory, root.entry), root, atomicWrite);
    await mkdir(path.join(directory, 'sheets'));
    for (const name of [
      'child.kicad_sch',
      'unrelated.kicad_sch',
      'unrelated.kicad_pcb',
      'library.kicad_sym',
    ])
      await writeFile(path.join(directory, 'sheets', name), `(source "${name}")`);
    const loaded = await readNativeProject(path.join(directory, root.entry));
    assert.ok(
      loaded.files.some((item: { name: string }) => item.name === 'sheets/child.kicad_sch'),
    );
    assert.ok(
      loaded.files.some((item: { name: string }) => item.name === 'sheets/library.kicad_sym'),
    );
    assert.ok(
      !loaded.files.some((item: { name: string }) => item.name.startsWith('sheets/unrelated')),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Latin-1 auxiliary model source retains original bytes through open, save and Save as', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-encoding-'));
  try {
    const original = path.join(directory, 'original'),
      copy = path.join(directory, 'copy');
    await mkdir(original);
    await mkdir(copy);
    await writeNativeProject(path.join(original, 'circuit.kicad_pro'), bundle(), atomicWrite);
    const bytes = Buffer.from(
      '* Vendor model \u00b5 \u00a9\r\n.subckt device 1 2\r\n.ends\r\n',
      'latin1',
    );
    await writeFile(path.join(original, 'device.lib'), bytes);
    const loaded = await readNativeProject(path.join(original, 'circuit.kicad_pro'));
    const model = loaded.files.find((item: { name: string }) => item.name === 'device.lib');
    assert.equal(model.encoding, 'latin1');
    assert.equal(model.source, bytes.toString('latin1'));
    await writeNativeProject(path.join(original, 'circuit.kicad_pro'), loaded, atomicWrite);
    await writeNativeProject(path.join(copy, 'circuit.kicad_pro'), loaded, atomicWrite);
    assert.deepEqual(await readFile(path.join(original, 'device.lib')), bytes);
    assert.deepEqual(await readFile(path.join(copy, 'device.lib')), bytes);
    assert.throws(
      () =>
        validateNativeFiles({
          ...loaded,
          files: loaded.files.map((item: { name: string }) =>
            item.name === 'device.lib' ? { ...item, source: '\u03a9' } : item,
          ),
        }),
      /Invalid/,
    );
    assert.throws(
      () =>
        validateNativeFiles({
          entry: 'circuit.kicad_pro',
          files: [{ name: 'circuit.kicad_pro', source: '{}', encoding: 'latin1' }],
        }),
      /Invalid/,
    );
    await writeFile(path.join(original, 'circuit.kicad_sch'), Buffer.from([0x28, 0xb5, 0x29]));
    await assert.rejects(readNativeProject(path.join(original, 'circuit.kicad_pro')), /UTF-8/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('native project grants reserve every source file and release or replace that scope independently', () => {
  const grants = new FileGrants();
  const root = path.resolve('test-results', 'native-grants');
  const first = grants.create(path.join(root, 'a.kicad_pro'));
  grants.setProjectFiles(first, [
    path.join(root, 'a.kicad_pro'),
    path.join(root, 'shared.kicad_sch'),
  ]);
  assert.equal(grants.findOpen(path.join(root, 'shared.kicad_sch')), first);
  const second = grants.create(path.join(root, 'b.kicad_pro'));
  assert.throws(
    () => grants.setProjectFiles(second, [path.join(root, 'shared.kicad_sch')]),
    /another open project/,
  );
  grants.assign(first, path.join(root, 'copy.kicad_pro'));
  assert.equal(grants.findOpen(path.join(root, 'shared.kicad_sch')), undefined);
  grants.setProjectFiles(second, [path.join(root, 'shared.kicad_sch')]);
  grants.release(first);
  assert.equal(grants.findOpen(path.join(root, 'shared.kicad_sch')), second);
  grants.clear();
  assert.equal(grants.findOpen(path.join(root, 'shared.kicad_sch')), undefined);
});

test('a failed native project write restores every written sibling and leaves the entry untouched', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-rollback-'));
  try {
    const file = path.join(directory, 'circuit.kicad_pro');
    await writeNativeProject(file, bundle(), atomicWrite);
    const changed = bundle('changed');
    let writes = 0;
    await assert.rejects(
      writeNativeProject(file, changed, async (target: string, source: string | Buffer) => {
        if (++writes === 2) throw new Error('Fixture write failure');
        await atomicWrite(target, source);
      }),
      /Fixture write failure/,
    );
    for (const item of bundle().files)
      assert.equal(await readFile(path.join(directory, item.name), 'utf8'), item.source);
    assert.ok(!(await readdir(directory)).some((name) => name.endsWith('.tmp')));
    await mkdir(path.join(directory, 'blocked.kicad_sch'));
    const invalid = {
      ...changed,
      files: [...changed.files, { name: 'blocked.kicad_sch', source: '' }],
    };
    writes = 0;
    await assert.rejects(
      writeNativeProject(file, invalid, async () => {
        writes++;
      }),
      /regular bounded/,
    );
    assert.equal(writes, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('revoked save grants roll back native writes without publishing the project entry', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-revocation-'));
  try {
    let valid = true;
    await assert.rejects(
      writeNativeProject(
        path.join(directory, 'circuit.kicad_pro'),
        bundle(),
        async (target: string, source: string | Buffer) => {
          await atomicWrite(target, source);
          valid = false;
        },
        () => {
          if (!valid) throw new Error('Grant revoked');
        },
      ),
      /Grant revoked/,
    );
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('linked source folders are rejected for reads and writes before touching their targets', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-native-links-'));
  try {
    const project = path.join(directory, 'project'),
      outside = path.join(directory, 'outside');
    await mkdir(project);
    await mkdir(outside);
    const entry = path.join(project, 'circuit.kicad_pro');
    await writeNativeProject(entry, bundle(), atomicWrite);
    await writeFile(path.join(outside, 'library.kicad_sym'), 'preserve external file');
    await symlink(outside, path.join(project, 'linked'), 'junction');
    await assert.rejects(readNativeProject(entry), /Linked|regular folder/);
    let writes = 0;
    await assert.rejects(
      writeNativeProject(
        entry,
        {
          ...bundle(),
          files: [...bundle().files, { name: 'linked/library.kicad_sym', source: 'replacement' }],
        },
        async () => {
          writes++;
        },
      ),
      /Linked|regular folder/,
    );
    assert.equal(writes, 0);
    assert.equal(
      await readFile(path.join(outside, 'library.kicad_sym'), 'utf8'),
      'preserve external file',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
