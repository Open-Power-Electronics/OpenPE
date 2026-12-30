import { exampleChildren } from '../fixtures/power-examples';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { utimesSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createBlankProject } from '../../lib/project/blank';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  replaceNativeProjectFile,
  withNativeProjectName,
} from '../../lib/kicad/project';
import { parseProject, serializeProject } from '../../lib/project/model';
import { assertWindowsWriteBlocked } from '../../scripts/test-support/native-files.mjs';
import { atomicWrite } from '../../server/atomic-write.mjs';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../../electron/file-grants.cjs');
const { createNativeSave } = require('../../electron/native-save.cjs');
const { createProjectDirectoryReader } = require('../../electron/project-directory.cjs');
const {
  acceptNativeProject,
  readNativeProject,
  writeNativeProject,
} = require('../../electron/native-project.cjs');

const marker = (name: string) => path.join(path.dirname(name), `~${path.basename(name)}.lck`);
const win = process.platform === 'win32';

async function fixture(t: TestContext, options?: { lockDesignFiles: boolean }) {
  const parent = await realpath(tmpdir());
  const dir = await mkdtemp(path.join(parent, 'openpe-project-locks-'));
  const grants = new FileGrants(options);
  t.after(async () => {
    grants.clear();
    assert.equal(path.dirname(await realpath(dir)), await realpath(parent));
    assert.ok(!(await lstat(dir)).isSymbolicLink());
    await rm(dir, { recursive: true });
  });
  const blank = async (name: string) => {
    const destination = path.join(dir, name);
    await mkdir(destination);
    const file = path.join(destination, 'Power.kicad_pro');
    await writeNativeProject(
      file,
      projectNativeFiles(createBlankProject(), path.basename(file)),
      atomicWrite,
    );
    return file;
  };
  return { dir, grants, blank };
}

test('opening a large native file reports its own bytes and rejects a mid-read change', async (t) => {
  const { blank } = await fixture(t);
  const file = await blank('large');
  const bytes = Buffer.concat([await readFile(file), Buffer.alloc(1024 * 1024, 32)]);
  await writeFile(file, bytes);
  const original = await readNativeProject(file);
  const updates: unknown[] = [];
  const opened = await readNativeProject(file, undefined, undefined, {
    onProgress: (value: unknown) => updates.push(value),
  });
  assert.deepEqual(opened, original);
  assert.deepEqual(updates, [
    { completed: 0, total: bytes.length },
    { completed: 512 * 1024, total: bytes.length },
    { completed: 1024 * 1024, total: bytes.length },
    undefined,
  ]);
  await assert.rejects(
    readNativeProject(file, undefined, undefined, {
      onProgress(value?: { completed: number }) {
        if (value?.completed) utimesSync(file, 1000000000, 1000000000);
      },
    }),
    /changed during open/,
  );
});

async function checkLocked(file: string) {
  if (!file.endsWith('.FCStd')) {
    const lock = JSON.parse(await readFile(marker(file), 'utf8'));
    assert.equal(lock.username, 'OpenPE');
    assert.ok(lock.hostname);
  }
  await assertWindowsWriteBlocked(file);
}

test('development leaves designs writable and foreign markers intact across Open, Save and Save as', async (t) => {
  const { dir, grants, blank } = await fixture(t, { lockDesignFiles: false });
  const file = await blank('Active');
  const sheet = file.replace('.kicad_pro', '.kicad_sch');
  await writeFile(marker(file), 'another editor');
  const bundle = await readNativeProject(file);
  const fileId = grants.create(file);
  acceptNativeProject(grants, fileId, bundle);
  await (await open(file, 'r+')).close();
  await (await open(sheet, 'r+')).close();
  await assert.rejects(lstat(marker(sheet)), { code: 'ENOENT' });
  const copy = path.join(dir, 'Copy.kicad_pro');
  const save = createNativeSave({
    parseProject,
    projectNativeFiles,
    fileGrants: grants,
    showSaveDialog: async () => ({ canceled: false, filePath: copy }),
    prepareProjectFiles: async () => {},
    atomicWrite,
  });
  const edited = (await readFile(sheet, 'utf8')) + '\n';
  const source = serializeProject(
    replaceNativeProjectFile(projectFromNativeFiles(bundle), path.basename(sheet), edited),
  );
  await save({ source, fileId });
  assert.equal(await readFile(sheet, 'utf8'), edited);
  await assert.rejects(lstat(marker(sheet)), { code: 'ENOENT' });
  const external = edited + '\n';
  await writeFile(sheet, external);
  await assert.rejects(save({ source, fileId }), /changed on disk/);
  assert.equal(await readFile(sheet, 'utf8'), external);
  await save({ source, fileId, saveAs: true });
  assert.equal(grants.get(fileId), copy);
  await (await open(copy, 'r+')).close();
  assert.ok(!(await readdir(dir)).some((name) => name.endsWith('.lck')));
  grants.release(fileId);
  assert.equal(await readFile(marker(file), 'utf8'), 'another editor');
});

test('accepted EMC designs keep their write protection until project release, including .FCStd', async (t) => {
  const { dir, grants, blank } = await fixture(t);
  const emc = path.resolve('examples/emc-flyback');
  const files = ['kicad_pro', 'kicad_pcb', 'kicad_sch', 'FCStd'].map((ext) =>
    path.join(dir, `emc-flyback.${ext}`),
  );
  for (const child of exampleChildren['emc-flyback'])
    files.push(path.join(dir, child + '.kicad_sch'));
  for (const file of files) await copyFile(path.join(emc, path.basename(file)), file);
  const entry = files[0];
  const bundle = await readNativeProject(entry);
  const original = await Promise.all(files.map((file) => readFile(file)));
  assert.equal((await readdir(dir)).length, files.length);
  const id = grants.create(entry);
  acceptNativeProject(grants, id, bundle);
  for (const file of files) await checkLocked(file);
  assert.deepEqual(await readNativeProject(entry, undefined, grants.locks(id)), bundle);
  assert.equal((await readdir(dir)).length, files.length * 2 - 1);
  const reader = createProjectDirectoryReader(grants);
  const listed = await reader.list(id);
  assert.equal(listed.entries.length, files.length);
  const preview = (name: string) =>
    reader.read(
      id,
      listed.entries.find((item: { name: string }) => item.name === path.basename(name)).id,
    );
  assert.equal((await preview(entry)).source, original[0].toString());
  assert.equal((await preview(entry)).readOnly, true);
  assert.match((await preview(files[3])).source, /^Binary file/);
  const neighboring = path.join(dir, 'Neighbor.kicad_pro');
  await writeFile(neighboring, '{}');
  const sibling = grants.create(neighboring);
  assert.deepEqual(
    (await reader.list(sibling)).entries.map((item: { name: string }) => item.name),
    [path.basename(neighboring)],
  );
  grants.release(sibling);
  if (win) {
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        `
      const fs = require('node:fs');
      for (const file of process.argv.slice(1)) {
        for (const op of [() => fs.openSync(file, fs.constants.O_WRONLY),
              () => fs.renameSync(file, file + '.old'), () => fs.unlinkSync(file)]) {
          try { op(); process.exit(1); } catch (e) {
            if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
          }
        }
      }
    `,
        ...files,
      ],
      { windowsHide: true },
    );
    assert.equal(child.status, 0, String(child.stderr));
  }
  const other = await blank('Other');
  const otherId = grants.create(other);
  acceptNativeProject(grants, otherId, await readNativeProject(other));
  grants.release(id);
  grants.release(id);
  await checkLocked(other);
  for (const [i, file] of files.entries()) {
    assert.deepEqual(await readFile(file), original[i]);
    await (await open(file, 'r+')).close();
    await assert.rejects(lstat(marker(file)), { code: 'ENOENT' });
  }
  grants.clear();
  grants.clear();
  await readFile(other);
  await assert.rejects(lstat(marker(other)), { code: 'ENOENT' });
});

test('accept rechecks a pending read and unwinds the entire set on a busy child sheet', async (t) => {
  const { dir, grants } = await fixture(t);
  const file = path.join(dir, 'Power.kicad_sch');
  const child = path.join(dir, 'stage', 'Gate.kicad_sch');
  await mkdir(path.dirname(child));
  await writeFile(file, '(kicad_sch (sheet (property "Sheetfile" "stage/Gate.kicad_sch")))');
  await writeFile(child, '(kicad_sch)');
  const id = grants.createImport(file);
  const initial = await readNativeProject(file);
  const wrong = grants.create(child);
  assert.throws(() => acceptNativeProject(grants, wrong, initial), /location changed/);
  grants.release(wrong);
  await writeFile(child, '(kicad_sch)\n');
  assert.throws(() => acceptNativeProject(grants, id, initial), /changed/);
  const current = await readNativeProject(file);
  await writeFile(marker(child), 'foreign');
  assert.throws(() => acceptNativeProject(grants, id, current), /Gate.*in use/);
  assert.equal(await readFile(marker(child), 'utf8'), 'foreign');
  await assert.rejects(lstat(marker(file)), { code: 'ENOENT' });
  await readFile(file);
  await unlink(marker(child));
  acceptNativeProject(grants, id, current);
  await checkLocked(file);
  await checkLocked(child);
  assert.equal(grants.get(id), null);
  grants.release(id);
  await readFile(child);
});

test('renderer revocation rolls back both new and replaced sheets before releasing the handles', async (t) => {
  const { dir, grants, blank } = await fixture(t);
  const existing = await blank('Active');
  const bundle = await readNativeProject(existing);
  const original = projectFromNativeFiles(bundle);
  const sheet = bundle.files.find((item: { name: string }) => item.name.endsWith('.kicad_sch'));
  const source = serializeProject(
    replaceNativeProjectFile(original, sheet.name, sheet.source + '\n'),
  );
  const fresh = path.join(dir, 'New', path.basename(existing));
  await mkdir(path.dirname(fresh));
  for (const file of [fresh, existing]) {
    const fileId = grants.create(file === existing ? file : null);
    if (file === existing) acceptNativeProject(grants, fileId, bundle);
    const target = path.join(path.dirname(file), sheet.name);
    let interrupted = false;
    const save = createNativeSave({
      parseProject,
      projectNativeFiles,
      fileGrants: grants,
      showSaveDialog: async () => ({ canceled: false, filePath: file }),
      prepareProjectFiles: async () => {},
      atomicWrite: async (...args: Parameters<typeof atomicWrite>) => {
        await atomicWrite(...args);
        if (args[0] !== target || interrupted) return;
        interrupted = true;
        assert.throws(() => grants.release(fileId), /finish saving/);
        grants.clear();
        assert.throws(() => grants.get(fileId), /no file access grant/);
        await checkLocked(target);
      },
    });
    await assert.rejects(save({ source, fileId }), {
      message: 'This project has no file access grant. Reopen it.',
    });
    assert.ok(interrupted);
    await assert.rejects(lstat(marker(target)), { code: 'ENOENT' });
    if (file === existing) assert.deepEqual(await readNativeProject(existing), bundle);
    else assert.deepEqual(await readdir(path.dirname(fresh)), []);
  }
});

test('Save restores missing warnings, refuses replacements and never removes a foreign lock', async (t) => {
  const { grants, blank } = await fixture(t);
  const file = await blank('Owner');
  const bundle = await readNativeProject(file);
  const fileId = grants.create(file);
  acceptNativeProject(grants, fileId, bundle);
  const source = serializeProject(projectFromNativeFiles(bundle));
  const save = createNativeSave({
    parseProject,
    projectNativeFiles,
    fileGrants: grants,
    atomicWrite,
    prepareProjectFiles: async () => {},
  });
  await unlink(marker(file));
  await save({ source, fileId });
  await checkLocked(file);
  await rename(marker(file), marker(file) + '.previous');
  await writeFile(marker(file), 'another application');
  await assert.rejects(save({ source, fileId }), /in use/);
  await assertWindowsWriteBlocked(file);
  grants.release(fileId);
  assert.equal(await readFile(marker(file), 'utf8'), 'another application');
  await readFile(file);
});

test('Rename saves a complete native set in place and rolls back an interrupted handoff', async (t) => {
  const { grants, blank } = await fixture(t);
  const file = await blank('Owner');
  const dir = path.dirname(file);
  const rule = path.join(dir, 'Power.kicad_dru');
  await writeFile(rule, '(version 1)\n');
  const note = path.join(dir, 'Power.txt');
  await writeFile(note, 'Unrelated');
  const fileId = grants.create(file);
  const bundle = await readNativeProject(file);
  acceptNativeProject(grants, fileId, bundle);
  const project = projectFromNativeFiles(bundle);
  const renamed = withNativeProjectName({ ...project, name: 'New stage' });
  const source = serializeProject(renamed);
  const target = path.join(dir, 'New stage.kicad_pro');
  const save = createNativeSave({
    parseProject, projectNativeFiles, fileGrants: grants, atomicWrite,
    showSaveDialog: async () => assert.fail('Rename should use the current directory'),
    prepareProjectFiles: async () => {},
  });
  const request = { fileId, source, renameFiles: true };
  await assert.rejects(save({ ...request, saveAs: true }), /Invalid project rename/);
  for (const name of ['../Move', 'other/name', 'CON', 'Bad.', 'a.kicad_pro']) {
    await assert.rejects(
      save({ ...request, source: serializeProject({ ...project, name }) }),
      /filename|name|project/i,
    );
  }
  await writeFile(target, 'Foreign');
  await assert.rejects(save(request), /already exists/);
  assert.equal(await readFile(target, 'utf8'), 'Foreign');
  await unlink(target);
  await writeFile(rule, '(version 1)\n; external\n');
  await assert.rejects(save(request), /changed on disk/);
  assert.equal(await readFile(rule, 'utf8'), '(version 1)\n; external\n');
  await writeFile(rule, '(version 1)\n');
  const locks = grants.locks(fileId);
  const failure = t.mock.method(locks, 'commit', () => { throw new Error('injected handoff failure'); });
  await assert.rejects(save(request), /injected handoff failure/);
  failure.mock.restore();
  assert.equal(grants.get(fileId), file);
  await checkLocked(file);
  assert.deepEqual(await readNativeProject(file, undefined, locks), bundle);
  assert.ok(!(await readdir(dir)).some((name) => name.includes('New stage')));
  const result = await save(request);
  assert.equal(result.renamedFrom, file);
  assert.equal(grants.get(fileId), target);
  assert.equal(grants.findOpen(file), undefined);
  await checkLocked(target);
  await checkLocked(path.join(dir, 'New stage.kicad_sch'));
  assert.equal(await readFile(note, 'utf8'), 'Unrelated');
  assert.deepEqual((await readdir(dir)).filter((name) => name.includes('Power')), ['Power.txt']);
  const written = await readNativeProject(target, undefined, locks);
  assert.equal(projectFromNativeFiles(written).name, 'New stage');
  assert.equal(await readFile(path.join(dir, 'New stage.kicad_dru'), 'utf8'), '(version 1)\n');
  await save({ fileId, source: serializeProject(projectFromNativeFiles(written)) });
});

test('Save as keeps the original locked through rollback, then hands off only on success', async (t) => {
  const { grants, dir, blank } = await fixture(t);
  const file = await blank('Owner');
  const fileId = grants.create(file);
  const bundle = await readNativeProject(file);
  acceptNativeProject(grants, fileId, bundle);
  const destDir = path.join(dir, 'Copy');
  await mkdir(destDir);
  const copy = path.join(destDir, 'New.kicad_pro');
  const sch = copy.replace('kicad_pro', 'kicad_sch');
  const source = serializeProject(projectFromNativeFiles(bundle));
  let fail = true;
  const save = createNativeSave({
    parseProject,
    projectNativeFiles,
    fileGrants: grants,
    showSaveDialog: async () => ({ canceled: false, filePath: copy }),
    prepareProjectFiles: async () => {},
    atomicWrite: async (...args: Parameters<typeof atomicWrite>) => {
      if (args[0] === copy) {
        if (fail) await checkLocked(file);
        await checkLocked(sch);
        if (fail) throw new Error('injected failure');
      }
      return atomicWrite(...args);
    },
  });
  await assert.rejects(save({ source, fileId, saveAs: true }), /injected/);
  assert.equal(grants.get(fileId), file);
  await checkLocked(file);
  assert.deepEqual(await readdir(destDir), []);
  fail = false;
  if (win) {
    // Simulate a scanner holding a KiCad marker during cleanup. Closing
    // and transferring this grant must both be retryable.
    const handle = await open(marker(file), 0x10000000);
    try {
      assert.throws(() => grants.release(fileId), { code: 'EBUSY' });
      await assert.rejects(save({ source, fileId, saveAs: true }), { code: 'EBUSY' });
      assert.equal(grants.get(fileId), file);
      assert.deepEqual(await readdir(destDir), []);
      await assertWindowsWriteBlocked(file);
    } finally {
      await handle.close();
    }
    await checkLocked(file);
  }
  await save({ source, fileId, saveAs: true });
  assert.equal(grants.get(fileId), copy);
  await checkLocked(copy);
  await checkLocked(sch);
  await assert.rejects(lstat(marker(file)), { code: 'ENOENT' });
  assert.deepEqual(await readNativeProject(file), bundle);
  grants.release(fileId);
  await readFile(copy);
  assert.ok(!(await readdir(destDir)).some((name) => name.endsWith('.lck')));
});

test(
  'a busy destination marker during cancellation can be released on retry',
  { skip: !win },
  async (t) => {
    const { grants, blank } = await fixture(t);
    const file = await blank('Active');
    const copy = await blank('Destination');
    const fileId = grants.create(file);
    const bundle = await readNativeProject(file);
    acceptNativeProject(grants, fileId, bundle);
    const request = {
      source: serializeProject(projectFromNativeFiles(bundle)),
      fileId,
      saveAs: true,
    };
    let scanner: Awaited<ReturnType<typeof open>> | undefined;
    const save = createNativeSave({
      parseProject,
      projectNativeFiles,
      fileGrants: grants,
      showSaveDialog: async () => ({ canceled: false, filePath: copy }),
      atomicWrite,
      prepareProjectFiles: async () => {
        if (scanner) return;
        scanner = await open(marker(copy), 0x10000000);
        throw new Error('injected preparation failure');
      },
    });
    try {
      await assert.rejects(save(request), /Could not release the KiCad lock/);
      await assert.rejects(save(request), /Could not release the KiCad lock/);
      assert.equal(grants.get(fileId), file);
      await checkLocked(file);
    } finally {
      await scanner?.close();
    }
    await save({ ...request, saveAs: false });
    await checkLocked(file);
    await readNativeProject(copy);
    await assert.rejects(lstat(marker(copy)), { code: 'ENOENT' });
    grants.release(fileId);
  },
);
