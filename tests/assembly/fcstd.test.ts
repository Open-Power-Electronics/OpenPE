import assert from 'node:assert/strict';
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ProjectCore } from '../../core/project-core';
import {
  assemblyDocument,
  assemblyModel,
  readAssemblyArchive,
} from '../../lib/assembly/freecad/document';
import { createBlankProject } from '../../lib/project/blank';
import { prepareProjectDownloads } from '../../lib/download';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectNativeFilesSnapshot,
  replaceNativeProjectFile,
  type KiCadProjectFiles,
} from '../../lib/kicad/project';
import {
  modelCadFromProject,
  newModelCadObject,
  withModelCad,
} from '../../lib/assembly/cad/geometry';
import { parseProject, serializeProject } from '../../lib/project/model';
import { compareProjectFiles, restoreHistoryFile } from '../../lib/project/history';
import { atomicWrite } from '../../server/atomic-write.mjs';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../../electron/file-grants.cjs');
const {
  preflightNativeProject,
  projectDigest,
  readNativeProject,
  readProjectDigest,
  savedAssembly,
  writeNativeProject,
} = require('../../electron/native-project.cjs');
const { createNativeSave } = require('../../electron/native-save.cjs');
const original = path.resolve('examples/emc-flyback/emc-flyback.kicad_pro');
const archive = original.replace(/\.kicad_pro$/, '.FCStd');
const companion = (bundle: KiCadProjectFiles) =>
  bundle.files.find((file) => file.encoding === 'fcstd');

async function directory(t: TestContext) {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(path.join(parent, 'fcstd-test-'));
  t.after(async () => {
    assert.equal(path.dirname(await realpath(dir)), await realpath(parent));
    assert.ok(!(await lstat(dir)).isSymbolicLink());
    await rm(dir, { recursive: true });
  });
  return dir;
}

test('the EMC companion contains 33 visible parts, editable stock and native tools', async () => {
  const bytes = await readFile(archive);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  const xml = readAssemblyArchive(bytes);
  const recipe = assemblyModel(xml);
  assert.equal(recipe.objects.length, 33);
  assert.equal(xml.match(/name="OpenPERecipe"/g)?.length, 33);
  assert.equal(xml.match(/type="Part::Cut"/g)?.length, 2);
  assert.equal(xml.match(/type="Part::MultiFuse"/g)?.length, 2);
  assert.equal(xml.match(/type="Part::Fillet"/g)?.length, 2);
  assert.match(xml, /type="Part::Box" name="Solid2Stock"/);
  assert.match(xml, /type="Part::Cylinder" name="Solid2Tool1"/);
  assert.equal(xml.match(/<PropertyPlacement /g)?.length, 88);
  assert.equal(xml.match(/<Part file="Solid\d+\.brp"\/>/g)?.length, 33);
  // FreeCAD's GUI streams the shape members before the view document.
  // Reading with the headless library alone cannot detect an empty scene.
  assert.ok(bytes.indexOf('GuiDocument.xml') > bytes.lastIndexOf('CASCADE Topology'));
  const camera = bytes
    .toString('utf8')
    .match(/<Camera settings="OrthographicCamera \{([^"]+)"/)?.[1];
  assert.ok(camera);
  const eye = camera
    .match(/position ([^&]+)/)?.[1]
    .split(' ')
    .map(Number);
  const distance = Number(camera.match(/focalDistance ([^&]+)/)?.[1]);
  const height = Number(camera.match(/height ([^&]+)/)?.[1]);
  assert.ok(eye && eye.length === 3 && height > Math.hypot(112, 94, 36));
  const [x, y, z] = eye;
  assert.ok(Math.abs(x - distance / Math.sqrt(3) - 100) < 0.001);
  assert.ok(Math.abs(y + distance / Math.sqrt(3) - 88) < 0.001);
  assert.ok(Math.abs(z - distance / Math.sqrt(3) - 5.6) < 0.001);
  assert.equal(assemblyDocument(recipe), xml);
  const files = await readNativeProject(original);
  assert.equal(companion(files)?.source, xml);
  assert.equal(JSON.stringify(files).includes('DBRep_DrawableShape'), false);
  assert.equal(savedAssembly(structuredClone(files)), undefined);
  assert.deepEqual(modelCadFromProject(projectFromNativeFiles(files)), recipe);
  for (const location of [
    0,
    8,
    26,
    30,
    bytes.indexOf('OpenPERecipe'),
    bytes.indexOf('CASCADE Topology'),
    bytes.indexOf('TShapes') + 12,
    bytes.length - 5,
  ]) {
    const changed = Buffer.from(bytes);
    changed[location] ^= 1;
    assert.throws(() => readAssemblyArchive(changed), 'tampering at ' + location);
  }
  assert.throws(() => readAssemblyArchive(bytes.subarray(0, -1)));
  assert.throws(() => readAssemblyArchive(Buffer.concat([bytes, Buffer.from('\n')])));
  assert.throws(() => assemblyModel(xml.replace('Part::Feature', 'Part::FeaturePython')));
  assert.throws(() => assemblyModel(xml.replace('Solid1.brp', '../Solid1.brp')));
});

test('browser Save keeps all four EMC design files accessible and preserves support paths and bytes', async () => {
  const native: KiCadProjectFiles = await readNativeProject(original);
  const { assembly, primary, support } = prepareProjectDownloads(native);
  assert.equal(assembly?.name, 'emc-flyback.FCStd');
  assert.deepEqual(primary.map((file) => file.name).sort(), [
    'emc-flyback.kicad_pcb',
    'emc-flyback.kicad_pro',
    'emc-flyback.kicad_sch',
  ]);
  assert.equal(support?.name, 'emc-flyback-support.zip');
  assert.ok(support);
  const entries = native.files.filter((file) => file !== assembly && !primary.includes(file));
  const bytes = Buffer.from(support.bytes);
  let offset = 0;
  for (const file of entries) {
    assert.equal(bytes.readUInt32LE(offset), 0x04034b50);
    const start = offset + 30 + bytes.readUInt16LE(offset + 26);
    assert.equal(bytes.toString('utf8', offset + 30, start), file.name);
    offset = start + bytes.readUInt32LE(offset + 18);
    assert.deepEqual(
      bytes.subarray(start, offset),
      Buffer.from(file.source, file.encoding === 'latin1' ? 'latin1' : 'utf8'),
    );
  }
  assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
  assert.equal(bytes.readUInt16LE(bytes.length - 12), entries.length);
  const bare = { entry: native.entry, files: primary };
  assert.equal(prepareProjectDownloads(bare).support, undefined);
  assert.equal(prepareProjectDownloads(bare).assembly, undefined);
  const source = 'µé';
  const extra = (name: string) =>
    prepareProjectDownloads({
      ...bare,
      files: [...primary, { name, source, encoding: 'latin1' }],
    });
  assert.ok(
    Buffer.from(extra('models/r.lib').support!.bytes).includes(Buffer.from(source, 'latin1')),
  );
  for (const name of ['../r.lib', 'models/../a.lib', 'models/LPT1.lib', '/root.lib', '.git/x.lib'])
    assert.throws(() => extra(name));
});

test('native Source cannot alter, drop or inject the Assembly member, including aggregate drafts', () => {
  const empty = createBlankProject();
  const body = {
    ...newModelCadObject(empty.pcb!, 'cone'),
    name: 'α & β <"tip"> 爱 🎛',
    rotation: { x: 23, y: -81, z: 92 },
  };
  const project = withModelCad(empty, { version: 1, objects: [body] });
  const core = new ProjectCore(project);
  const bundle = core.getNativeFiles(),
    file = companion(bundle)!;
  assert.equal(file.name, 'untitled.FCStd');
  assert.match(file.source, /&amp;.*&lt;&quot;tip&quot;&gt;/);
  assert.deepEqual(assemblyModel(file.source).objects, [body]);
  const changed = assemblyDocument({ version: 1, objects: [{ ...body, name: 'Changed' }] });
  assert.throws(() => core.updateNativeSource(file.name, changed), /in Assembly/);
  assert.throws(() => replaceNativeProjectFile(project, file.name, changed), /in Assembly/);
  const blank = projectNativeFiles(empty);
  for (const draft of [
    { edits: [{ name: file.name, source: changed }] },
    {
      ...bundle,
      files: bundle.files.map((item) => (item === file ? { ...item, source: changed } : item)),
    },
    blank,
  ]) {
    const source = JSON.stringify(draft);
    core.updateSource(source);
    assert.equal(core.applySource(), null);
    assert.match(core.getSnapshot().sourceError, /in Assembly/);
    assert.equal(core.getSnapshot().sourceDraft, source);
    core.discardSource();
    assert.deepEqual(core.getNativeFiles(), bundle);
    assert.equal(core.getSnapshot().undoDepth, 0);
  }
  const clean = new ProjectCore(empty);
  clean.updateSource(JSON.stringify(bundle));
  assert.equal(clean.applySource(), null);
  assert.match(clean.getSnapshot().sourceError, /in Assembly/);
  for (const name of ['elsewhere.FCStd', 'sub/untitled.FCStd']) {
    assert.throws(() =>
      projectFromNativeFiles({ ...blank, files: [...blank.files, { ...file, name }] }),
    );
  }
  assert.throws(() => projectFromNativeFiles({ ...bundle, files: [...bundle.files, file] }));
});

test('importing one owned packet twice keeps native files, geometry and Assembly recipes independent', () => {
  const empty = createBlankProject();
  const body = newModelCadObject(empty.pcb!, 'box');
  const core = new ProjectCore(withModelCad(empty, { version: 1, objects: [body] }));
  const original = core.getSnapshot().project!;
  const files = projectNativeFilesSnapshot(original);
  const first = projectFromNativeFiles(files);
  const expected = structuredClone(first);
  const recipe = modelCadFromProject(first)!;
  const xml = companion(files)!.source;
  // Freezing only the outer object cannot authorize XML reuse.
  Object.freeze(recipe);
  assert.equal(assemblyDocument(recipe), xml);
  recipe.objects[0].position.x += 1;
  assert.notEqual(assemblyDocument(recipe), xml);
  recipe.objects[0].name = '';
  assert.throws(() => assemblyDocument(recipe));
  first.pcb!.thickness += 1;
  first.schematic.title = 'Changed import';
  first.nativeFiles!.files[0].source = '';

  assert.deepEqual(projectFromNativeFiles(files), expected);
  assert.equal(assemblyDocument(modelCadFromProject(original)!), xml);
  assert.deepEqual(core.getNativeFiles(), files);
});

test('history restores only the requested Assembly or KiCad file and keeps sibling bytes', () => {
  const empty = createBlankProject();
  const first = newModelCadObject(empty.pcb!, 'sphere');
  const original = withModelCad(empty, { version: 1, objects: [first] });
  const current = withModelCad(empty, { version: 1, objects: [{ ...first, opacity: 0.4 }] });
  const { name } = companion(projectNativeFiles(original))!;
  for (const before of [empty, current]) {
    const restored = restoreHistoryFile(before, original, name);
    assert.deepEqual(modelCadFromProject(restored)?.objects, [first]);
    const changes = compareProjectFiles(projectNativeFiles(before), projectNativeFiles(restored));
    assert.deepEqual(
      changes.map((change) => change.name),
      [name],
    );
    assert.deepEqual(projectNativeFiles(restored), projectNativeFiles(original));
  }
  const files = projectNativeFiles(empty);
  const settings = files.files.find((file) => file.name.endsWith('.kicad_pro'))!;
  const source = settings.source + '\n';
  const updated = replaceNativeProjectFile(empty, settings.name, source);
  const restored = restoreHistoryFile(current, updated, settings.name);
  assert.deepEqual(companion(projectNativeFiles(restored)), companion(projectNativeFiles(current)));
  assert.equal(
    projectNativeFiles(restored).files.find((file) => file.name === settings.name)?.source,
    source,
  );
});

test('Save as reuses the verified companion, protects other files and removes only its own last solid', async (t) => {
  const dir = await directory(t);
  const native: KiCadProjectFiles = await readNativeProject(original);
  const grant = new FileGrants(),
    fileId = grant.create(original);
  grant.setProjectFiles(
    fileId,
    native.files.map((file) => path.join(path.dirname(original), file.name)),
    savedAssembly(native),
  );
  const project = projectFromNativeFiles(native);
  const copy = path.join(dir, 'Copy.kicad_pro'),
    copyCAD = path.join(dir, 'Copy.FCStd');
  const unrelated = path.join(dir, 'Workshop.FCStd');
  await writeFile(unrelated, 'private');
  const writes: string[] = [];
  let failEntry = false;
  const save = createNativeSave({
    parseProject,
    projectNativeFiles,
    fileGrants: grant,
    showSaveDialog: async () => ({ canceled: false, filePath: copy }),
    prepareProjectFiles: async () => {},
    atomicWrite: async (...args: Parameters<typeof atomicWrite>) => {
      const file = String(args[0]);
      if (failEntry && file === copy) throw new Error('injected write failure');
      writes.push(file);
      return atomicWrite(...args);
    },
  });
  const source = serializeProject(project);
  const bytes = await readFile(archive);
  await writeFile(copyCAD, bytes);
  await assert.rejects(save({ fileId, source, saveAs: true }), /another project/);
  assert.equal(grant.get(fileId), original);
  assert.equal(writes.length, 0);
  await rm(copyCAD);
  const { savedDigest } = await save({ fileId, source, saveAs: true });
  assert.equal(grant.get(fileId), copy);
  const readOwned = () => readNativeProject(copy, undefined, grant.locks(fileId));
  const loaded = await readOwned();
  assert.equal(savedDigest, await projectDigest(loaded), 'The digest covers the archive bytes.');
  assert.deepEqual(Buffer.from(await savedAssembly(loaded).archive.arrayBuffer()), bytes);
  assert.equal(companion(loaded)?.name, 'Copy.FCStd');
  assert.deepEqual(
    modelCadFromProject(projectFromNativeFiles(loaded)),
    modelCadFromProject(project),
  );
  const core = new ProjectCore(projectFromNativeFiles(loaded), { nativeEntryName: loaded.entry });
  const baseline = core.getSnapshot().source;
  const writtenTime = (await stat(copyCAD)).mtimeMs;
  writes.length = 0;
  await save({ fileId, source: baseline });
  assert.equal(writes.length, 0);
  assert.equal((await stat(copyCAD)).mtimeMs, writtenTime);
  if (process.platform === 'win32') {
    await assert.rejects(writeFile(copyCAD, 'foreign'), { code: 'EBUSY' });
    await assert.rejects(rm(copyCAD), { code: 'EBUSY' });
  }
  core.execute('modelCad.remove', {
    boardId: project.pcb!.id,
    ids: modelCadFromProject(project)!.objects.map((body) => body.id),
  });
  assert.equal(companion(core.getNativeFiles()), undefined);
  const removed = core.getSnapshot().project!;
  const pro = core.getNativeFiles().files.find((file) => file.name === loaded.entry)!;
  const changed = replaceNativeProjectFile(removed, pro.name, pro.source + '\n');
  failEntry = true;
  await assert.rejects(
    save({ fileId, source: serializeProject(changed) }),
    /injected write failure/,
  );
  assert.ok(writes.includes(copyCAD), 'The previous companion was restored on rollback.');
  assert.deepEqual(
    Buffer.from(await savedAssembly(await readOwned()).archive.arrayBuffer()),
    bytes,
  );
  failEntry = false;
  await save({ fileId, source: core.getSnapshot().source });
  await assert.rejects(stat(copyCAD), { code: 'ENOENT' });
  assert.equal(grant.assembly(fileId), undefined);
  grant.release(fileId);
  assert.equal(companion(await readNativeProject(copy)), undefined);
  assert.equal(await readFile(unrelated, 'utf8'), 'private');
  assert.equal(core.undo(), true);
  assert.deepEqual(companion(core.getNativeFiles()), companion(loaded));
  assert.deepEqual(await readFile(archive), bytes);
  grant.clear();
});

test('the project digest covers every byte of the Assembly archive without importing it', async (t) => {
  const dir = await directory(t);
  await cp(path.dirname(original), dir, { recursive: true });
  const entry = path.join(dir, path.basename(original));
  const digest = await readProjectDigest(entry);
  assert.equal(digest, await projectDigest(await readNativeProject(entry)));
  const changed = await readFile(archive);
  changed[changed.length - 1] ^= 1;
  await writeFile(path.join(dir, path.basename(archive)), changed);
  await assert.rejects(readNativeProject(entry), /damaged Assembly/);
  assert.notEqual(await readProjectDigest(entry), digest);
});

test('Rename round-trips the saved EMC hierarchy, libraries and exact Assembly archive', async (t) => {
  const dir = await directory(t);
  const native = await readNativeProject(original);
  const grant = new FileGrants();
  const fileId = grant.create(original);
  grant.setProjectFiles(fileId, [original], savedAssembly(native));
  const first = path.join(dir, 'Personal.kicad_pro');
  const save = createNativeSave({
    parseProject,
    projectNativeFiles,
    fileGrants: grant,
    atomicWrite,
    exampleRoots: [path.dirname(original)],
    showSaveDialog: async () => ({ canceled: false, filePath: first }),
    prepareProjectFiles: async () => {},
  });
  try {
    const bytes = await readFile(archive);
    await save({
      fileId,
      source: serializeProject(projectFromNativeFiles(native)),
      renameFiles: true,
    });
    assert.equal(grant.get(fileId), first);
    for (const name of ['Bench', 'Personal']) {
      const current = grant.get(fileId);
      const before = await readNativeProject(current, undefined, grant.locks(fileId));
      const core = new ProjectCore(projectFromNativeFiles(before), {
        nativeEntryName: before.entry,
      });
      core.execute('project.rename', { name });
      await save({ fileId, source: core.getSnapshot().source, renameFiles: true });
      await assert.rejects(stat(current), { code: 'ENOENT' });
      await assert.rejects(stat(current.replace(/\.kicad_pro$/, '.FCStd')), { code: 'ENOENT' });
      const after = await readNativeProject(grant.get(fileId), undefined, grant.locks(fileId));
      assert.equal(projectFromNativeFiles(after).name, name);
      assert.deepEqual(Buffer.from(await savedAssembly(after).archive.arrayBuffer()), bytes);
      const expected = projectNativeFiles(core.getSnapshot().project!, name + '.kicad_pro');
      assert.deepEqual(
        after.files,
        expected.files.toSorted((a, b) => a.name.localeCompare(b.name)),
      );
    }
  } finally {
    grant.clear();
  }
});

test('preflight preserves an externally changed or missing companion', async (t) => {
  const dir = await directory(t);
  const entry = path.join(dir, path.basename(original));
  const file = path.join(dir, path.basename(archive));
  const native = await readNativeProject(original);
  const options = { expectedAssembly: savedAssembly(native) };
  const corrupt = await readFile(archive);
  corrupt[corrupt.indexOf('TShapes') + 11] ^= 1;
  await writeFile(file, corrupt);
  await assert.rejects(preflightNativeProject(entry, native, options), /changed/);
  assert.deepEqual(await readFile(file), corrupt);
  await rm(file);
  await assert.rejects(preflightNativeProject(entry, native, options), /removed/);
});

test('a late sibling failure keeps an external replacement of a published or removed companion', async (t) => {
  const native: KiCadProjectFiles = await readNativeProject(original);
  const originalAssembly = savedAssembly(native);
  for (const remove of [false, true]) {
    const dir = await directory(t);
    const entry = path.join(dir, native.entry);
    const target = path.join(dir, companion(native)!.name);
    if (remove) await writeFile(target, await readFile(archive));
    const bundle = {
      entry: native.entry,
      files: native.files.filter((file) => !remove || file.encoding !== 'fcstd'),
    };
    const failEntry = async (...args: Parameters<typeof atomicWrite>) => {
      if (args[0] !== entry) return atomicWrite(...args);
      if (remove) await assert.rejects(stat(target), { code: 'ENOENT' });
      else assert.deepEqual(await readFile(target), await readFile(archive));
      await writeFile(target, 'changed by another application');
      throw new Error('injected entry failure');
    };
    await assert.rejects(
      writeNativeProject(entry, bundle, failEntry, undefined, {
        originalAssembly,
        expectedAssembly: remove ? originalAssembly : undefined,
      }),
      /injected entry failure.*changed externally/,
    );
    assert.equal(await readFile(target, 'utf8'), 'changed by another application');
    await assert.rejects(stat(entry), { code: 'ENOENT' });
  }
});

test('a same-name FreeCAD file is never removed by saving an unrelated KiCad project', async (t) => {
  const dir = await directory(t);
  const native = projectNativeFiles(createBlankProject());
  const entry = path.join(dir, native.entry);
  const external = entry.replace(/\.kicad_pro$/, '.FCStd');
  await writeFile(external, 'external');
  await assert.rejects(writeNativeProject(entry, native, atomicWrite), /another project/);
  assert.equal(await readFile(external, 'utf8'), 'external');
  await assert.rejects(stat(entry), { code: 'ENOENT' });
});
