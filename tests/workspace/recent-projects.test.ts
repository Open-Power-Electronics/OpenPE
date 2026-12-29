import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, rmdir, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { atomicWrite } from '../../server/atomic-write.mjs';

const { RecentProjects } = createRequire(import.meta.url)('../../electron/recent-projects.cjs');

test('Starred survives removal, history churn and rename independently of pins', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-stars-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const open = () => new RecentProjects(dir, atomicWrite);
  const store = open();
  const catalog = new Set(['example:demo', 'example:reference']);
  const file = path.join(dir, 'Personal.kicad_pro');
  await store.remember(file);
  const [entry] = (await store.list()).entries;
  assert.equal(await store.listStarred(), undefined);
  await Promise.all([
    store.setStarred(entry.id, true, catalog),
    store.setStarred('demo', true, catalog),
    store.setStarred('reference', true, catalog),
    store.setStarred('demo', false, catalog),
    store.setStarred(entry.id, true, catalog),
  ]);
  assert.deepEqual((await store.list()).entries, [entry]);
  await store.remove(entry.id);
  assert.equal(await open().resolve(entry.id), file);
  await store.remember(file);
  for (let i = 0; i < 33; i++) await store.remember(path.join(dir, i + '.kicad_pro'));
  assert.ok(!(await store.list()).entries.some((item: { id: string }) => item.id === entry.id));
  assert.equal(await open().resolve(entry.id), file);
  const next = path.join(dir, 'Renamed.kicad_pro');
  await store.remember(next, file);
  await assert.rejects(open().resolve(entry.id), /no longer listed/);
  const { entries, examples } = await open().listStarred();
  assert.deepEqual(examples, ['reference']);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].description, next);
  await store.setStarred('reference', false, catalog);
  await store.remove(entries[0].id);
  await store.setStarred(entries[0].id, false, catalog);
  assert.deepEqual(await open().listStarred(), { entries: [], examples: [] });
  await assert.rejects(store.resolve(entries[0].id), /no longer listed/);
});

test('Starred preserves damaged preferences and rejects unlisted or foreign targets', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-stars-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new RecentProjects(dir, atomicWrite);
  const catalog = new Set(['example:demo']);
  await assert.rejects(store.setStarred(path.join(dir, 'file.kicad_pro'), true, catalog));
  await assert.rejects(store.setStarred('recent:' + '0'.repeat(64), true, catalog));
  await assert.rejects(store.setStarred('demo', 'yes', catalog));
  await assert.rejects(store.setStarred('unknown', true, catalog));
  for (const data of [
    { version: 1, files: ['../bad.kicad_pro'], examples: [] },
    { version: 1, files: [], examples: ['demo', 'demo'] },
    { version: 1, files: [], examples: [], extra: true },
    { version: 2, files: [], examples: [] },
  ]) {
    const raw = JSON.stringify(data);
    await writeFile(store.starsFile, raw);
    await assert.rejects(store.listStarred());
    await assert.rejects(store.setStarred('demo', true, catalog));
    await store.remember(path.join(dir, 'valid.kicad_pro'));
    assert.equal((await store.list()).entries.length, 1);
    assert.equal(await readFile(store.starsFile, 'utf8'), raw);
  }
});

test('Rename moves a Recent pin and retires the previous opaque location', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-rename-'));
  const store = new RecentProjects(dir, atomicWrite);
  t.after(async () => {
    await rm(store.file, { force: true });
    await rm(store.pinsFile, { force: true });
    await rmdir(dir);
  });
  const previous = path.join(dir, 'Previous.kicad_pro');
  const next = path.join(dir, 'Next.kicad_pro');
  await store.remember(previous);
  const [{ id }] = (await store.list()).entries;
  await store.setPinned(id, true);
  await store.remember(next, previous);
  const reopened = new RecentProjects(dir, atomicWrite);
  const { entries } = await reopened.list();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].pinned, true);
  assert.equal(await reopened.resolve(entries[0].id), next);
  await assert.rejects(reopened.resolve(id), /no longer listed/);
});

test('Recent persists real paths, deduplicates, orders concurrent updates and bounds history', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new RecentProjects(dir, atomicWrite);
  assert.deepEqual(await store.list(), { initialized: false, entries: [], warnings: [] });
  const files = Array.from({ length: 40 }, (_, i) => path.join(dir, `${i}.kicad_pro`));
  await Promise.all(files.map((file) => store.remember(file)));
  await store.remember(files[12]);
  const reopened = new RecentProjects(dir, atomicWrite);
  const { entries } = await reopened.list();
  assert.equal(entries.length, 32);
  assert.equal(entries[0].description, files[12]);
  assert.equal(entries[1].description, files[39]);
  assert.equal(new Set(entries.map((entry: { id: string }) => entry.id)).size, 32);
  assert.equal(await reopened.resolve(entries[0].id), files[12]);
  await assert.rejects(reopened.resolve(files[12]), /Unknown recent/);
  await assert.rejects(reopened.resolve(`recent:${'0'.repeat(64)}`), /no longer listed/);
  if (process.platform === 'win32') {
    await reopened.remember(files[12].toUpperCase());
    const next = (await reopened.list()).entries;
    assert.equal(next.length, 32);
    assert.equal(next[0].id, entries[0].id);
  }
});

test('Recent retains standalone schematics, boards and unavailable paths without granting access', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new RecentProjects(dir, atomicWrite);
  for (const name of ['sheet.kicad_sch', 'board.kicad_pcb'])
    await store.remember(path.join(dir, name));
  const { entries } = await store.list();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, 'board.kicad_pcb');
  assert.equal(await store.resolve(entries[0].id), path.join(dir, 'board.kicad_pcb'));
  await store.remember('../arbitrary.txt');
  assert.equal((await store.list()).entries.length, 2);
  assert.match((await store.list()).warnings[0], /Could not update Recent/);
});

test('damaged or unsupported Recent data is preserved, and a repaired store remains retryable', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'recent-projects.json');
  const store = new RecentProjects(dir, atomicWrite);
  for (const content of [
    '{broken',
    JSON.stringify({ version: 0, files: [] }),
    JSON.stringify({ version: 1, files: ['relative.kicad_pro'] }),
    JSON.stringify({ version: 1, files: [], grants: [] }),
    'x'.repeat(1024 * 1024 + 1),
  ]) {
    await writeFile(file, content);
    await assert.rejects(store.list());
    await store.remember(path.join(dir, 'valid.kicad_pro'));
    assert.equal(await readFile(file, 'utf8'), content);
  }
  await writeFile(file, JSON.stringify({ version: 1, files: [] }));
  await store.remember(path.join(dir, 'valid.kicad_pro'));
  assert.equal((await store.list()).entries.length, 1);
  assert.deepEqual((await store.list()).warnings, []);
});

test('Recent write failure preserves the accepted history and retries on the next update', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let fail = false;
  const store = new RecentProjects(dir, async (...args: Parameters<typeof atomicWrite>) => {
    if (fail) throw new Error('Disk unavailable');
    return atomicWrite(...args);
  });
  await store.remember(path.join(dir, 'first.kicad_pro'));
  fail = true;
  await store.remember(path.join(dir, 'second.kicad_pro'));
  assert.equal((await store.list()).entries[0].title, 'first.kicad_pro');
  assert.match((await store.list()).warnings[0], /Disk unavailable/);
  fail = false;
  await store.remember(path.join(dir, 'second.kicad_pro'));
  assert.equal((await store.list()).entries[0].title, 'second.kicad_pro');
  assert.deepEqual((await store.list()).warnings, []);
});

test('Recent rejects linked application data directories', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'target');
  const link = path.join(dir, 'link');
  await mkdir(target);
  try {
    await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    t.skip('This Windows environment does not allow creating links.');
    return;
  }
  const store = new RecentProjects(link, atomicWrite);
  await assert.rejects(store.list(), /unlinked/);
  await store.remember(path.join(dir, 'project.kicad_pro'));
  await assert.rejects(readFile(path.join(target, 'recent-projects.json')), /ENOENT/);
});

test('removing Recent preserves native files and persists an empty history', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new RecentProjects(dir, atomicWrite);
  const file = path.join(dir, 'keep.kicad_pro');
  await writeFile(file, 'native bytes to preserve');
  await store.remember(file);
  const [entry] = (await store.list()).entries;
  await assert.rejects(store.remove('default:emc-flyback-demo'), /no longer listed/);
  await store.remove(entry.id);
  assert.equal(await readFile(file, 'utf8'), 'native bytes to preserve');
  assert.deepEqual(await new RecentProjects(dir, atomicWrite).list(), {
    initialized: true,
    entries: [],
    warnings: [],
  });
  await assert.rejects(store.resolve(entry.id), /no longer listed/);
  await assert.rejects(store.remove(file), /no longer listed/);
});

test('both default shortcuts keep their order and can be unpinned independently', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-pair-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaults = ['emc-flyback-demo', 'pfc-boost-stm32'].map((id) => ({
    id,
    title: id,
    file: path.join(dir, id + '.kicad_pro'),
  }));
  const open = () => new RecentProjects(dir, atomicWrite, defaults);
  const state = async () =>
    (await open().list()).entries.map((item: { id: string; pinned: boolean }) => [
      item.id,
      item.pinned,
    ]);
  const both = defaults.map((item) => [item.id, true]);
  assert.deepEqual(await state(), []);
  for (const item of defaults) await open().setPinned('default:' + item.id, true);
  assert.deepEqual(await state(), both);
  const store = open();
  await store.remember(defaults[1].file);
  assert.deepEqual(await state(), both);
  await store.setPinned('default:' + defaults[0].id, false);
  assert.deepEqual(await state(), [both[1]]);
  await store.setPinned('default:' + defaults[1].id, false);
  const [[id, pinned]] = await state();
  assert.equal(pinned, false);
  await store.setPinned(id, true);
  await store.setPinned('default:' + defaults[0].id, true);
  assert.deepEqual(await state(), both);
});

test('Recent pins persist, retain default EMC alongside history and protect entries from eviction', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-pins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const defaultProject = {
    id: 'emc-flyback-demo',
    title: 'EMC Flyback',
    description: 'Bundled project',
    file: path.join(dir, 'emc-flyback.kicad_pro'),
  };
  const store = new RecentProjects(dir, atomicWrite, [defaultProject]);
  await store.setPinned('default:' + defaultProject.id, true);
  assert.deepEqual((await store.list()).entries, [
    {
      id: defaultProject.id,
      title: defaultProject.title,
      description: defaultProject.file,
      pinned: true,
    },
  ]);
  await store.remember(defaultProject.file);
  await store.setPinned(`default:${defaultProject.id}`, false);
  const defaultNative = (await store.list()).entries[0];
  assert.equal(defaultNative.description, defaultProject.file);
  await store.setPinned(defaultNative.id, true);
  assert.equal(
    (await store.list()).entries[0].description,
    defaultNative.description,
    'Pinning the default preserves its displayed native address.',
  );
  assert.equal(
    (await store.list()).entries.length,
    1,
    'Opening the pinned default does not duplicate it.',
  );
  const personal = path.join(dir, 'personal.kicad_pro');
  await store.remember(personal);
  const personalId = (await store.list()).entries[1].id;
  await store.setPinned(personalId, true);
  assert.equal(
    (await store.list()).entries[1].description,
    personal,
    'Pinning preserves the displayed native address.',
  );
  await assert.rejects(store.remove(personalId), /Unpin/);
  await assert.rejects(store.remove(`default:${defaultProject.id}`), /Unpin/);
  for (let i = 0; i < 40; i++) await store.remember(path.join(dir, `${i}.kicad_pro`));
  const reopened = new RecentProjects(dir, atomicWrite, [defaultProject]);
  const list = await reopened.list();
  assert.equal(list.entries.length, 32);
  assert.equal(list.entries[0].id, defaultProject.id);
  assert.equal(list.entries[1].id, personalId);
  assert.equal(await reopened.resolve(personalId), personal);
  await reopened.setPinned(personalId, false);
  assert.equal(
    (await reopened.list()).entries.find((entry: { id: string }) => entry.id === personalId)
      ?.pinned,
    false,
  );
  await reopened.remove(personalId);
  await reopened.setPinned(`default:${defaultProject.id}`, false);
  assert.equal(
    (await new RecentProjects(dir, atomicWrite, [defaultProject]).list()).entries.some(
      (entry: { id: string }) => entry.id === defaultProject.id,
    ),
    false,
  );
  await reopened.setPinned(`default:${defaultProject.id}`, true);
  assert.equal((await reopened.list()).entries[0].id, defaultProject.id);
  await assert.rejects(reopened.setPinned(personal, true), /no longer listed/);
  await assert.rejects(reopened.setPinned(personalId, 'true'), /Invalid/);
});

test('Recent pin metadata rejects malformed files without overwriting them', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-pins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new RecentProjects(dir, atomicWrite);
  const project = path.join(dir, 'project.kicad_pro');
  await store.remember(project);
  const id = (await store.list()).entries[0].id;
  const file = path.join(dir, 'recent-pins.json');
  for (const content of [
    '{broken',
    JSON.stringify({ version: 1, files: [], defaultPinned: 1 }),
    JSON.stringify({ version: 1, files: ['relative.kicad_pro'], defaultPinned: true }),
    JSON.stringify({ version: 1, files: [], defaultPinned: true, extra: true }),
  ]) {
    await writeFile(file, content);
    await assert.rejects(store.list());
    await assert.rejects(store.setPinned(id, true));
    assert.equal(await readFile(file, 'utf8'), content);
  }
  await writeFile(file, JSON.stringify({ version: 1, files: [], defaultPinned: true }));
  await store.setPinned(id, true);
  assert.equal((await store.list()).entries[0].pinned, true);
});

test('failed pin preference writes retain the previous list and remain retryable', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-recent-pins-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let fail = false;
  const store = new RecentProjects(dir, async (...args: Parameters<typeof atomicWrite>) => {
    if (fail && args[0] === path.join(dir, 'recent-pins.json')) throw new Error('Disk unavailable');
    return atomicWrite(...args);
  });
  await store.remember(path.join(dir, 'first.kicad_pro'));
  const id = (await store.list()).entries[0].id;
  await store.setPinned(id, true);
  await store.remember(path.join(dir, 'second.kicad_pro'));
  const before = await store.list();
  fail = true;
  await assert.rejects(store.setPinned(id, false), /Disk unavailable/);
  assert.deepEqual(await store.list(), before);
  fail = false;
  await store.setPinned(id, false);
  assert.equal((await store.list()).entries[0].id, id);
  assert.equal((await store.list()).entries[0].pinned, false);
});
