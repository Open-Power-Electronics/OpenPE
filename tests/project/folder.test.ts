import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { atomicWrite } from '../../server/atomic-write.mjs';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../../electron/file-grants.cjs');
const { recentKey } = require('../../electron/recent-projects.cjs');
const {
  ProjectFolders,
  folderQuery,
  registerProjectFolder,
} = require('../../electron/project-folder.cjs');
const windows = process.platform === 'win32';

async function workspace(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'openpe-project-folder-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const at = (...parts: string[]) => path.join(root, ...parts);
  const folder = async (...parts: string[]) => {
    await mkdir(at(...parts), { recursive: true });
    return at(...parts);
  };
  const data = await folder('app-data');
  const home = await folder('home', 'engineer');
  const project = path.join(await folder('work', 'hardware', 'buck'), 'buck.kicad_pro');
  await writeFile(project, '{}');
  const index = new ProjectFolders(data, atomicWrite, home);
  return { at, folder, data, home, project, index };
}

test('an unsuitable folder is refused with its own reason', async (t) => {
  const { at, folder, home, project, index } = await workspace(t);
  await writeFile(at('work', 'plan.md'), 'plan');
  const docs = await folder('work', 'docs');
  await index.choose(project, docs);
  const refused: [string, RegExp][] = [
    [path.parse(docs).root, /whole drive cannot be/],
    [home, /home folder cannot be/],
    [at('home'), /home folder cannot be/],
    [at('work', 'plan.md'), /Choose a folder/],
    [at('work', 'missing'), /no longer available/],
    [await folder('work', '.private'), /hidden, cache or backup folder/],
    [await folder('work', 'node_modules'), /hidden, cache or backup folder/],
    ['docs', /Choose one folder/],
  ];
  if (!windows) {
    await symlink(docs, at('work', 'linked'));
    refused.push(
      [at('work', 'linked'), /link cannot be/],
      [at('work', 'linked') + path.sep, /link cannot be/],
    );
  }
  for (const [selected, reason] of refused)
    await assert.rejects(index.choose(project, selected), reason, selected);
  assert.equal(await index.get(project), docs, 'A refused folder leaves the choice alone.');
});

test('a project has one folder, which can be the board folder, inside it or around it', async (t) => {
  const { at, folder, data, project, index } = await workspace(t);
  const file = path.join(data, 'project-folders.json');
  assert.equal(await index.get(project), null);
  await index.clear(project);
  await index.follow(project, at('work', 'copy.kicad_pro'), false);
  assert.equal(existsSync(file), false, 'Nothing is written before a folder is chosen.');
  await index.choose(project, (await folder('work', 'docs')) + path.sep);
  assert.equal(await index.get(project), at('work', 'docs'));
  for (const selected of [path.dirname(project), await folder('work', 'hardware', 'buck', 'docs')])
    assert.equal(await index.choose(project, selected), selected);
  await index.choose(project, at('work'));
  const reopened = new ProjectFolders(data, atomicWrite);
  assert.equal(await reopened.get(project), at('work'), 'The new choice replaces the old one.');
  assert.equal(await reopened.get(at('work', 'other.kicad_pro')), null);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
    version: 1,
    projects: { [recentKey(project)]: at('work') },
  });
  assert.equal(await readFile(project, 'utf8'), '{}', 'The project file knows nothing of it.');
  await reopened.clear(project);
  assert.equal(await index.get(project), null);
  assert.ok(existsSync(at('work', 'docs')), 'Clearing the choice leaves the folder on disk.');
});

test('Save as copies the choice and rename moves it', async (t) => {
  const { at, folder, project, index } = await workspace(t);
  const other = path.join(await folder('work', 'old'), 'old.kicad_pro');
  const docs = await folder('work', 'docs');
  await index.choose(other, await folder('work', 'stale'));
  await index.choose(project, docs);
  await index.follow(project, other, false);
  assert.equal(await index.get(other), docs, 'The saved project replaces the one it overwrote.');
  assert.equal(await index.get(project), docs);
  const inside = at('work', 'docs', 'buck.kicad_pro');
  await index.follow(project, inside, false);
  assert.equal(await index.get(inside), docs, 'There it is the board folder.');
  // The documents next to the board stay where they are, so a copy still points there.
  const board = path.dirname(project);
  await index.choose(project, board);
  await index.follow(project, other, false);
  assert.equal(await index.get(other), board);
  const renamed = path.join(board, 'boost.kicad_pro');
  await index.follow(project, renamed, true);
  assert.equal(await index.get(renamed), board);
  assert.equal(await index.get(project), null);
  await index.follow(at('work', 'none.kicad_pro'), renamed, false);
  assert.equal(await index.get(renamed), null, 'A project without a folder brings none along.');
});

test('a damaged list is kept, and a failed write changes nothing', async (t) => {
  const { folder, data, project, index } = await workspace(t);
  const docs = await folder('work', 'docs');
  await index.choose(project, docs);
  const file = path.join(data, 'project-folders.json');
  const good = await readFile(file, 'utf8');
  for (const content of [
    '{broken',
    'null',
    JSON.stringify({ version: 2, projects: {} }),
    JSON.stringify({ version: 1 }),
    JSON.stringify({ version: 1, projects: [] }),
    JSON.stringify({ version: 1, projects: {}, grants: [] }),
    JSON.stringify({ version: 1, projects: { [project]: docs } }),
    JSON.stringify({ version: 1, projects: { [recentKey(project)]: 'docs' } }),
    JSON.stringify({ version: 1, projects: { [recentKey(project)]: [docs] } }),
    ' '.repeat(1024 * 1024 + 1),
  ]) {
    await writeFile(file, content);
    await assert.rejects(index.get(project), /cannot be read\. OpenPE left it unchanged/);
    await assert.rejects(index.choose(project, docs), /cannot be read/);
    assert.equal(await readFile(file, 'utf8'), content);
  }
  await writeFile(file, good);
  const failing = new ProjectFolders(data, async () => {
    throw new Error('Disk unavailable');
  });
  await assert.rejects(failing.clear(project), /Disk unavailable/);
  assert.equal(await index.get(project), docs);
});

test('a query keeps only its own fields and refuses every outside path', () => {
  assert.deepEqual(folderQuery({ kind: 'read', name: 'docs/a b/ü.xlsx', sheet: 'BOM', start: 3 }), {
    kind: 'read',
    name: 'docs/a b/ü.xlsx',
    sheet: 'BOM',
    start: 3,
    end: undefined,
  });
  assert.deepEqual(folderQuery({ kind: 'list' }), { kind: 'list', folder: undefined });
  assert.equal(folderQuery({ kind: 'list', folder: 'docs/sub/' }).folder, 'docs/sub');
  assert.equal(folderQuery({ kind: 'search', query: 'probe' }).by, 'content');
  for (const name of [
    '',
    '/etc/hosts',
    'docs/../secret.md',
    'docs/./a.md',
    '../a.md',
    '..',
    'docs//a.md',
    'docs/a.md/',
    'docs\\a.md',
    '..\\docs',
    'C:\\docs\\a.md',
    'C:/docs/a.md',
    'a.md:stream',
    'docs/a.md\0.png',
    'x'.repeat(1025),
    ['docs'],
    null,
    undefined,
  ])
    assert.throws(() => folderQuery({ kind: 'read', name }), /Use a name returned by/, `${name}`);
  for (const folder of ['/', '/docs', '..', 'docs/..', 'docs\\sub', 'file:docs', '', 5, null])
    for (const kind of ['list', 'search'])
      assert.throws(() => folderQuery({ kind, folder, ...(kind === 'search' && { query: 'x' }) }));
  for (const input of [
    null,
    [],
    'list',
    {},
    { kind: 'write', name: 'a.md' },
    { kind: 'status' },
    { kind: 'board', names: ['a.md'] },
    { kind: '__proto__' },
    { kind: 'list', path: '/etc' },
    { kind: 'read', name: 'a.md', source: 'text' },
    { kind: 'read', name: 'a.md', start: 0 },
    { kind: 'read', name: 'a.md', start: 1.5 },
    { kind: 'read', name: 'a.md', start: 9, end: 3 },
    { kind: 'read', name: 'a.xlsx', sheet: '' },
    { kind: 'search', query: '  ' },
    { kind: 'search', query: 'two\nlines' },
    { kind: 'search', query: 'x'.repeat(201) },
    { kind: 'search', query: 'x', by: 'regex' },
  ])
    assert.throws(() => folderQuery(input), JSON.stringify(input));
});

async function desktop(t: TestContext, git?: string) {
  const files = await workspace(t);
  const grants = new FileGrants();
  const handlers = new Map<string, (...args: any[]) => any>();
  const event = {};
  const dialog = { selected: null as string | null, opened: [] as any[], changes: 0 };
  const shell = { shown: [] as string[], revealed: [] as string[], failure: '' };
  let whileOpen = async () => {};
  const host = registerProjectFolder({
    ipcMain: { handle: (id: string, handler: any) => handlers.set(id, handler) },
    dialog: {
      showOpenDialog: async (_window: unknown, options: unknown) => {
        dialog.opened.push(options);
        await whileOpen();
        return dialog.selected === null
          ? { canceled: true, filePaths: [] }
          : { canceled: false, filePaths: [dialog.selected] };
      },
    },
    shell: {
      openPath: async (folder: string) => {
        shell.shown.push(folder);
        return shell.failure;
      },
      showItemInFolder: (file: string) => void shell.revealed.push(file),
    },
    authorize: (source: unknown) => {
      if (source !== event) throw new Error('Unauthorized window.');
    },
    getWindow: () => null,
    grants,
    dataDir: files.data,
    atomicWrite,
    changed: () => dialog.changes++,
    home: files.home,
    git,
  });
  const call = async (id: string, ...args: unknown[]) =>
    handlers.get(`openpe:${id}`)!(event, ...args);
  const fileId = grants.create(files.project) as string;
  return {
    ...files,
    grants,
    handlers,
    host,
    call,
    dialog,
    shell,
    during: (action: () => Promise<void>) => (whileOpen = action),
    fileId,
    state: (id = fileId) => call('project-folder', id),
    choose: (selected: string | null, id = fileId) => {
      dialog.selected = selected;
      return call('choose-project-folder', id);
    },
    query: (query: object, id = fileId, requestId: string = crypto.randomUUID()) =>
      call('query-project-folder', id, requestId, query),
  };
}

test('the system dialog chooses the folder, and the state shows only its name', async (t) => {
  const f = await desktop(t);
  const docs = await f.folder('work', 'docs');
  assert.deepEqual(await f.state(), { located: true, folder: null });
  assert.equal(await f.choose(null), false);
  assert.equal(f.dialog.changes, 0);
  assert.equal(await f.choose(docs), true);
  assert.equal(f.dialog.changes, 1);
  assert.deepEqual(f.dialog.opened[0].properties, ['openDirectory', 'dontAddToRecent']);
  assert.equal(f.dialog.opened[0].defaultPath, f.at('work', 'hardware'));
  assert.deepEqual(await f.state(), { located: true, folder: { name: 'docs', missing: false } });
  assert.equal(await f.choose(docs), true);
  assert.equal(f.dialog.changes, 1, 'The same choice again changes nothing.');
  assert.equal(f.dialog.opened.at(-1).defaultPath, docs);

  await rename(docs, f.at('work', 'moved'));
  assert.deepEqual((await f.state()).folder, { name: 'docs', missing: true });
  for (const query of [
    { kind: 'list' },
    { kind: 'search', query: 'probe' },
    { kind: 'read', name: 'a.md' },
  ])
    await assert.rejects(f.query(query), /was not found\. It may have been moved, renamed or/);
  await rename(f.at('work', 'moved'), docs);
  assert.deepEqual((await f.state()).folder, { name: 'docs', missing: false });
  assert.equal((await f.query({ kind: 'list' })).complete, true);

  const unsaved = f.grants.create() as string;
  assert.deepEqual(await f.state(unsaved), { located: false, folder: null });
  const opened = f.dialog.opened.length;
  await assert.rejects(f.choose(docs, unsaved), /Save this project before/);
  await assert.rejects(f.call('choose-project-folder', f.fileId, docs), /in the dialog/);
  assert.equal(f.dialog.opened.length, opened, 'Neither request opens a dialog.');
  await assert.rejects(f.call('project-folder', 'foreign'), /no file access grant/);
  for (const handler of f.handlers.values())
    await assert.rejects(async () => handler({}, f.fileId), /Unauthorized/);
});

test('the state says why a folder stays private, until Git can check it', async (t) => {
  const tools = await mkdtemp(path.join(tmpdir(), 'openpe-late-git-'));
  t.after(() => rm(tools, { recursive: true, force: true }));
  const git = path.join(tools, 'git');
  const f = await desktop(t, git);
  const init = (folder: string) => execFileSync('git', ['init', '-q'], { cwd: folder });
  const expect = async (name: string, withheld?: string) => {
    const read = f.query({ kind: 'read', name: 'note.md' });
    if (withheld) await assert.rejects(read, /stay private/);
    else assert.equal((await read).text, '1\tProbe here.');
    assert.deepEqual((await f.state()).folder, {
      name,
      missing: false,
      ...(withheld && { withheld }),
    });
  };
  const [docs, plans] = [await f.folder('work', 'docs'), await f.folder('work', 'plans')];
  for (const folder of [docs, plans])
    await writeFile(path.join(folder, 'note.md'), 'Probe here.\n');
  await f.choose(docs);
  await expect('docs');
  init(docs);
  await expect('docs', 'no-git');
  if (windows) return;
  await writeFile(git, '#!/bin/sh\nexit 128\n', { mode: 0o755 });
  await expect('docs', 'unreadable');
  await writeFile(git, '#!/bin/sh\nexec sleep 30\n');
  assert.equal((await f.state()).folder.withheld, 'unreadable', 'Git does not answer.');
  await writeFile(git, '#!/bin/sh\nexec git "$@"\n');
  await expect('docs');
  assert.equal(f.dialog.opened.length, 1, 'The folder was chosen once.');

  await f.choose(plans);
  init(f.at('work'));
  await expect('plans');
  await writeFile(f.at('work', '.gitignore'), 'plans/\n');
  await expect('plans', 'ignored');
});

test('the file browser opens the recorded folder, or the reason is clear', async (t) => {
  const f = await desktop(t);
  const docs = await f.folder('work', 'docs');
  const show = (...args: unknown[]) => f.call('show-project-folder', ...args);
  await assert.rejects(show(f.fileId), /has no project folder/);
  await assert.rejects(show(f.grants.create()), /has no project folder/);
  await f.choose(docs);
  assert.equal(await show(f.fileId), undefined);
  await show(f.fileId, f.home);
  assert.deepEqual(f.shell.shown, [docs, docs], 'A path from the window is never used.');

  f.shell.failure = `Failed to open ${docs}`;
  await assert.rejects(show(f.fileId), {
    message: 'Could not open the project folder. Check that it is accessible.',
  });
  const { changes } = f.dialog;
  await rename(docs, f.at('work', 'moved'));
  await assert.rejects(show(f.fileId), /was not found\..* Choose it again\.$/);
  assert.equal(f.dialog.changes, changes + 1, 'The conversation can say so too.');
  await writeFile(docs, '');
  await assert.rejects(show(f.fileId), /was not found/);

  const opened = f.shell.shown.length;
  const moving = assert.rejects(show(f.fileId), /project folder changed/);
  f.grants.assign(f.fileId, f.at('work', 'elsewhere.kicad_pro'));
  await moving;
  assert.equal(f.shell.shown.length, opened);
});

test('one dialog opens at a time, and a project that moved meanwhile gets no folder', async (t) => {
  const f = await desktop(t);
  const docs = await f.folder('work', 'docs');
  f.during(async () => {
    await assert.rejects(f.call('choose-project-folder', f.fileId), /already open/);
    f.grants.assign(f.fileId, f.at('work', 'elsewhere.kicad_pro'));
  });
  await assert.rejects(f.choose(docs), /location changed/);
  f.during(async () => f.grants.release(f.fileId, true));
  await assert.rejects(f.choose(docs), /no file access grant/);
  assert.equal(f.dialog.changes, 0);
  assert.equal(existsSync(path.join(f.data, 'project-folders.json')), false);
});

test('the folder follows its project through Save as, rename and reopening', async (t) => {
  const f = await desktop(t);
  await f.choose(await f.folder('work', 'docs'));
  const chosen = { located: true, folder: { name: 'docs', missing: false } };
  const save = (id: string, file: string, renamedFrom?: string) =>
    f.host.carry(id, async () => {
      f.grants.assign(id, file);
      return { path: file, ...(renamedFrom && { renamedFrom }) };
    });
  const copy = path.join(await f.folder('work', 'copy'), 'copy.kicad_pro');
  assert.deepEqual(await save(f.fileId, copy), { path: copy });
  assert.deepEqual(await f.state(), chosen);
  f.grants.release(f.fileId);
  const reopened = f.grants.create(f.project);
  assert.deepEqual(await f.state(reopened), chosen, 'The original project kept it too.');
  f.grants.release(reopened);
  const recovered = f.grants.create();
  assert.deepEqual(await f.state(recovered), { located: false, folder: null });
  const { changes } = f.dialog;
  await save(recovered, copy);
  assert.deepEqual(await f.state(recovered), chosen, 'A project with a location finds it again.');
  assert.equal(f.dialog.changes, changes + 1);
  await save(recovered, copy);
  assert.equal(f.dialog.changes, changes + 1, 'Saving in place announces no change.');
  assert.equal(await f.host.carry(recovered, async () => null), null);
  await assert.rejects(
    f.host.carry(recovered, async () => {
      throw new Error('Save failed');
    }),
    /Save failed/,
  );
  const index = path.join(f.data, 'project-folders.json');
  await writeFile(index, '{broken');
  const next = f.at('work', 'copy', 'next.kicad_pro');
  assert.deepEqual(await save(recovered, next), { path: next }, 'The save itself stands.');
  assert.match((await f.state(recovered)).problem, /cannot be read/);
  await writeFile(index, JSON.stringify({ version: 1, projects: {} }));
  assert.match((await f.state(recovered)).problem, /saved, but its project folder was not kept/);
  await f.choose(await f.folder('work', 'docs'), recovered);
  assert.deepEqual(await f.state(recovered), chosen);
});

test('giving the folder up ends access at once, also for a running search', async (t) => {
  // This Git never answers, so the search is still running when the folder goes.
  const git = path.join(await mkdtemp(path.join(tmpdir(), 'openpe-slow-git-')), 'git');
  t.after(() => rm(path.dirname(git), { recursive: true, force: true }));
  await writeFile(git, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const f = await desktop(t, windows ? undefined : git);
  for (const name of ['docs', 'plans'])
    await writeFile(path.join(await f.folder('work', name), 'note.md'), `Probe in ${name}.\n`);
  await f.choose(f.at('work', 'docs'));
  const search = () => f.query({ kind: 'search', query: 'probe' });
  assert.deepEqual((await search()).matches, [
    { name: 'note.md', line: 1, text: 'Probe in docs.' },
  ]);
  const refused = async (change: () => Promise<unknown>) => {
    if (windows) return void (await change());
    await mkdir(path.join(await f.folder('work', 'docs', '.git')), { recursive: true });
    const started = performance.now();
    const running = assert.rejects(search(), /project folder changed/);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await change();
    await running;
    assert.ok(performance.now() - started < 4000, 'The search ended before its own time limit.');
  };
  await refused(() => f.choose(f.at('work', 'plans')));
  assert.deepEqual((await search()).matches, [
    { name: 'note.md', line: 1, text: 'Probe in plans.' },
  ]);
  await f.choose(f.at('work', 'docs'));
  await refused(() => f.call('clear-project-folder', f.fileId));
  assert.deepEqual(await f.state(), { located: true, folder: null });
  await assert.rejects(search(), /has no project folder/);
  await assert.rejects(f.query({ kind: 'read', name: 'note.md' }), /has no project folder/);
});

test('with a project folder, files that Git ignores in the board folder stay private too', async (t) => {
  const f = await desktop(t);
  const board = path.dirname(f.project);
  await writeFile(path.join(board, '.gitignore'), 'quotes.md\n');
  execFileSync('git', ['init', '-q'], { cwd: board });
  const listed = ['buck.kicad_pro', 'notes.md', 'quotes.md'];
  const withheld = (names: unknown = listed) =>
    f.call('withheld-project-files', f.fileId, names) as Promise<[string, string][]>;
  assert.deepEqual(await withheld(), [], 'Without a project folder nothing changes.');
  const unusual = ['a\\..\\b.md', `${'long/'.repeat(300)}notes.md`];
  assert.deepEqual(await withheld(unusual), [], 'Names that Linux allows do not fail either.');
  // The folder can be anywhere. The rules around the board decide about its files.
  await f.choose(await f.folder('work', 'docs'));
  const reason = '"quotes.md" is excluded by Git ignore rules.';
  assert.deepEqual(await withheld(), [['quotes.md', reason]]);
  for (const names of [
    'quotes.md',
    [''],
    ['../plan.md'],
    ['a\\..\\..\\b'],
    [f.project],
    ['a\0b'],
    [7],
  ])
    await assert.rejects(withheld(names), /Invalid project file request/, JSON.stringify(names));
  await rm(path.join(board, '.git', 'HEAD'));
  await assert.rejects(withheld(), /board folder is in a Git repository that Git could not read/);
  await f.call('clear-project-folder', f.fileId);
  assert.deepEqual(await withheld(), []);
  // A list that cannot be read counts as no folder, as it does for the conversation.
  await writeFile(path.join(f.data, 'project-folders.json'), '{broken');
  assert.deepEqual(await withheld(), []);
  const unsaved = f.grants.create();
  assert.deepEqual(await f.call('withheld-project-files', unsaved, []), []);
});

test('a query is bound to its project, its request and the open window', async (t) => {
  const f = await desktop(t);
  const docs = await f.folder('work', 'docs');
  await writeFile(path.join(docs, 'note.md'), 'Keep the probe area free.\n');
  await f.choose(docs);
  const other = f.grants.create(f.at('work', 'other.kicad_pro'));
  await assert.rejects(f.query({ kind: 'read', name: 'note.md' }, other), /has no project folder/);
  const first = f.query({ kind: 'search', query: 'probe' }, f.fileId, 'request-1');
  await assert.rejects(f.query({ kind: 'list' }, f.fileId, 'request-1'), /Invalid project folder/);
  await f.call('cancel-project-folder-query', 'request-1');
  await assert.rejects(first, /was cancelled/);
  await f.call('cancel-project-folder-query', 'request-1');
  for (const id of ['', 'a b', '../x', 'x'.repeat(81), 7])
    await assert.rejects(f.query({ kind: 'list' }, f.fileId, id as string), /Invalid project/);
  const closing = f.query({ kind: 'search', query: 'probe' });
  f.host.clear();
  await assert.rejects(closing, /originating window closed/);
  const moving = f.query({ kind: 'read', name: 'note.md' });
  f.grants.assign(f.fileId, f.at('work', 'moved.kicad_pro'));
  await assert.rejects(moving, /project folder changed/);
});

test('a file from the evidence opens only from the folder it was read in, by the same rules', async (t) => {
  const f = await desktop(t);
  const [docs, plans] = [await f.folder('work', 'docs'), await f.folder('work', 'plans')];
  for (const folder of [docs, plans])
    await writeFile(path.join(folder, 'note.md'), `Probe area in ${path.basename(folder)}.\n`);
  await f.choose(docs);
  const { folderId } = await f.query({ kind: 'read', name: 'note.md' });
  assert.match(folderId, /^[a-f0-9]{32}$/);
  const file = { folderId, name: 'note.md' };
  const open = (input: object = file, id = f.fileId) =>
    f.call('open-project-folder-file', id, input);
  const show = (input: object = file, id = f.fileId) =>
    f.call('show-project-folder-file', id, input);
  const refused = async (reason: RegExp) => {
    const { length } = f.shell.revealed;
    await assert.rejects(open(), (error: Error) => {
      assert.match(error.message, reason);
      assert.ok(!error.message.includes(f.at()), 'No error names a path.');
      return true;
    });
    await assert.rejects(show(), reason);
    assert.equal(f.shell.revealed.length, length);
  };
  const { version, ...opened } = await open();
  assert.deepEqual(opened, { text: 'Probe area in docs.', extracted: false, notes: [] });
  assert.equal(await show(), undefined, 'The window gets no path back.');
  assert.deepEqual(f.shell.revealed, [path.join(docs, 'note.md')]);

  // The window can name a file inside the folder and nothing else.
  for (const request of [open, show]) {
    for (const input of [
      null as unknown as object,
      { name: 'note.md' },
      { ...file, folderId: docs },
      { ...file, path: docs },
      { ...file, kind: 'read' },
    ])
      await assert.rejects(request(input), /Invalid project folder request/);
    for (const name of [path.join(docs, 'note.md'), '../plans/note.md', './note.md', '', 7])
      await assert.rejects(request({ ...file, name }), /Use a name returned/);
    const other = f.grants.create(f.at('work', 'other.kicad_pro')) as string;
    await assert.rejects(request(file, other), /has no project folder/);
    await assert.rejects(request(file, 'foreign'), /no file access grant/);
  }

  // The same name in another folder is not that file. The first folder can come back.
  await f.choose(plans);
  await refused(/read this file in another project folder\. Choose that folder again/);
  await f.call('clear-project-folder', f.fileId);
  await refused(/has no project folder\. Choose the folder again to open this file\./);
  await f.choose(docs);
  assert.equal((await open()).version, version);

  // The rules and the file are looked at each time.
  await writeFile(path.join(docs, 'note.md'), 'The probe area moved.\n');
  const later = await open();
  assert.equal(later.text, 'The probe area moved.');
  assert.notEqual(later.version, version);
  execFileSync('git', ['init', '-q'], { cwd: docs });
  assert.equal((await open()).text, later.text);
  await writeFile(path.join(docs, '.gitignore'), 'note.md\n');
  await refused(/"note\.md" is excluded by Git ignore rules/);
  await rm(path.join(docs, '.gitignore'));
  await rm(path.join(docs, 'note.md'));
  await refused(/"note\.md" was not found in the project folder/);
  if (!windows) {
    await symlink(path.join(plans, 'note.md'), path.join(docs, 'note.md'));
    await refused(/goes through a link/);
  }
  await rename(docs, f.at('work', 'moved'));
  await refused(/project folder was not found/);
  await rename(f.at('work', 'moved'), docs);
  await writeFile(path.join(docs, 'other.md'), 'Later.\n');

  // Giving the folder up also ends a request that is already on its way.
  for (const request of [open, show]) {
    await f.choose(docs);
    const late = assert.rejects(request({ ...file, name: 'other.md' }), /project folder/);
    await f.call('clear-project-folder', f.fileId);
    await late;
  }
  assert.equal(f.shell.revealed.length, 1);
});
