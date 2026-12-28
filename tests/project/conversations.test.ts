import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { atomicWrite } from '../../server/atomic-write.mjs';
import * as projectFormat from '../../server/generated/project-format.mjs';
import { createBlankProject } from '../../lib/project/blank';
import { projectNativeFiles, serializeProject } from '../../lib/project/model';
import {
  createSession,
  joinConversations,
  type ChatSession,
  type SessionState,
} from '../../lib/agent/chat-sessions';
import { encodeKeptConversations } from '../../lib/workspace-state';
import { annotationFixture } from '../fixtures/annotation';

const require = createRequire(import.meta.url);
const {
  ProjectConversations,
  registerProjectConversations,
} = require('../../electron/project-conversations.cjs');
const { RecentProjects, recentKey } = require('../../electron/recent-projects.cjs');
const { FileGrants } = require('../../electron/file-grants.cjs');
const { projectDigest, readNativeProject } = require('../../electron/native-project.cjs');
const { createProjectDirectoryReader } = require('../../electron/project-directory.cjs');
const { createNativeSave } = require('../../electron/native-save.cjs');

const keyOf = (name: string) =>
  `recent:${createHash('sha256').update(`fixture ${name}`).digest('hex')}`;
const a = keyOf('a');
const nameOf = (key: string) => `${key.slice('recent:'.length)}.json`;

function conversations(...drafts: string[]): SessionState {
  const sessions: ChatSession[] = drafts.map((draft) => ({
    ...createSession(draft),
    messages: [
      { id: crypto.randomUUID(), role: 'user', text: `Question ${draft}` },
      { id: crypto.randomUUID(), role: 'assistant', text: 'Reply', outcome: 'completed' },
    ],
  }));
  return { sessions, activeSessionId: sessions[0].id };
}
const encode = (state: SessionState) => encodeKeptConversations(state)!;

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-project-conversations-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
const storedNames = (store: { directory: string }) =>
  readdir(store.directory).then((names) => names.sort());
const stored = async (store: { directory: string }, key: string) =>
  JSON.parse(await readFile(path.join(store.directory, nameOf(key)), 'utf8'));

test('a stored set returns unchanged and goes only after recovery has its project', async (t) => {
  const directory = await temporary(t);
  const store = new ProjectConversations(directory, atomicWrite);
  assert.deepEqual(await store.open(a, 'first'), { conversations: [] });
  assert.deepEqual(await readdir(directory), [], 'Opening a project creates nothing.');
  const state = conversations('one', 'two');
  const annotations = [annotationFixture()];
  const files = [{ kind: 'text' as const, name: 'limits.txt', text: 'Peak current 3 A' }];
  Object.assign(state.sessions[0], { annotations, files });
  Object.assign(state.sessions[1], { name: 'Loop gain', pinned: true });
  Object.assign(state.sessions[1].messages[0], { annotations, files });
  state.sessions.push({ ...createSession('kept'), archived: true });
  await store.keep(a, 'first', encode(state));
  assert.deepEqual(await storedNames(store), [nameOf(a)]);
  assert.deepEqual(await stored(store, a), { version: 1, ...state });

  // A process that ended during a write leaves only its temporary file.
  const interrupted = `${nameOf(a)}.0123456789ab.tmp`;
  await writeFile(path.join(store.directory, interrupted), '{"version":1');
  const next = new ProjectConversations(directory, atomicWrite);
  await next.settle(['second']);
  assert.deepEqual(await next.open(a, 'second'), { conversations: [state] });
  await rm(path.join(store.directory, interrupted));
  assert.deepEqual(await storedNames(next), [nameOf(a)], 'Reading leaves the stored set in place.');
  await next.settle(['another']);
  assert.deepEqual(
    await storedNames(next),
    [nameOf(a)],
    'Recovery without the project retires nothing.',
  );
  await next.settle(['another', 'second']);
  assert.deepEqual(await storedNames(next), []);

  // A failed close leaves its copy to the next recovery write of the open project.
  await next.keep(a, 'second', encode(state));
  await next.settle(['second']);
  assert.deepEqual(await storedNames(next), []);
  for (const invalid of ['recent:short', a.toUpperCase(), `${a}/..`, nameOf(a), null])
    assert.throws(() => next.open(invalid, 'second'), /Unknown project identity/);
});

test('closing replaces what the project had and an emptied project leaves nothing', async (t) => {
  const store = new ProjectConversations(await temporary(t), atomicWrite);
  const state = conversations('one', 'two');
  await store.keep(a, 'first', encode(state));
  await store.open(a, 'second');
  const remaining = { ...state, sessions: [state.sessions[0]] };
  await store.keep(a, 'second', encode(remaining));
  assert.deepEqual(await stored(store, a), { version: 1, ...remaining });
  await store.open(a, 'third');
  assert.equal(encodeKeptConversations({ ...state, sessions: [createSession()] }), null);
  await store.keep(a, 'third', null);
  assert.deepEqual(await storedNames(store), []);
  await store.keep(a, 'third', null);
});

test('projects closed longest ago make room, except the current and open ones', async (t) => {
  const directory = await temporary(t);
  const open = new Set(['open']);
  const store = new ProjectConversations(directory, atomicWrite, {
    isOpen: (holder: string) => open.has(holder),
    limits: { projects: 3, projectBytes: 1 << 20, totalBytes: 1 << 20 },
  });
  const keys = ['one', 'two', 'three', 'four', 'five'].map(keyOf);
  const age = (key: string, minutes: number) =>
    utimes(
      path.join(store.directory, nameOf(key)),
      new Date(),
      new Date(Date.now() - minutes * 60000),
    );
  for (const [index, key] of keys.slice(0, 3).entries()) {
    await store.keep(key, `closed ${index}`, encode(conversations(key)));
    await age(key, 30 - index);
  }
  // Reading does not renew a stored set, but one that is being opened is not removed either.
  await store.open(keys[0], 'open');
  await writeFile(path.join(store.directory, 'notes.txt'), 'unrelated');
  await store.keep(keys[3], 'closed 3', encode(conversations('four')));
  assert.deepEqual(
    await storedNames(store),
    [nameOf(keys[0]), nameOf(keys[2]), nameOf(keys[3]), 'notes.txt'].sort(),
  );
  open.clear();
  await store.keep(keys[4], 'closed 4', encode(conversations('five')));
  assert.deepEqual(
    await storedNames(store),
    [nameOf(keys[2]), nameOf(keys[3]), nameOf(keys[4]), 'notes.txt'].sort(),
  );

  const large = new ProjectConversations(await temporary(t), atomicWrite, {
    limits: { projects: 64, projectBytes: 2500, totalBytes: 4500 },
  });
  for (const [index, key] of keys.slice(0, 3).entries()) {
    await large.keep(key, `closed ${index}`, encode(conversations('x'.repeat(600))));
    await utimes(
      path.join(large.directory, nameOf(key)),
      new Date(),
      new Date(Date.now() - (30 - index) * 60000),
    );
  }
  assert.deepEqual(await storedNames(large), [nameOf(keys[1]), nameOf(keys[2])].sort());
});

test('oversized, invalid and unwritable sets are refused and the earlier copy survives', async (t) => {
  const directory = await temporary(t);
  let failure: Error | undefined;
  const store = new ProjectConversations(
    directory,
    async (...args: Parameters<typeof atomicWrite>) => {
      if (failure) throw failure;
      return atomicWrite(...args);
    },
    { limits: { projects: 64, projectBytes: 4096, totalBytes: 1 << 20 } },
  );
  const state = conversations('one');
  await store.keep(a, 'first', encode(state));
  const before = await readFile(path.join(store.directory, nameOf(a)), 'utf8');
  const unchanged = async () =>
    assert.equal(await readFile(path.join(store.directory, nameOf(a)), 'utf8'), before);
  // Three bytes for each character: the limit counts what reaches the disk.
  await assert.rejects(
    store.keep(a, 'first', encode(conversations('测'.repeat(1300)))),
    /This project's conversations exceed .* MB\. Delete one you no longer need, then try again\./,
  );
  await unchanged();
  await assert.rejects(
    store.keep(a, 'first', JSON.stringify({ version: 1, ...state, activeSessionId: 'missing' })),
    /invalid content\. Delete it, then try again\./,
  );
  await unchanged();
  failure = Object.assign(new Error('no space'), { code: 'ENOSPC' });
  const changed = { ...state, sessions: [{ ...state.sessions[0], draft: 'newer' }] };
  await assert.rejects(
    store.keep(a, 'first', encode(changed)),
    /Could not store this project's conversations \(ENOSPC\)\. Check disk space and the OpenPE data folder, then try again\./,
  );
  await unchanged();
  failure = undefined;
  await store.keep(a, 'first', encode(changed));
  assert.deepEqual(await stored(store, a), { version: 1, ...changed });
  assert.deepEqual(await storedNames(store), [nameOf(a)]);
});

test('a file that cannot be read back is reported and stays in place', async (t) => {
  const directory = await temporary(t);
  const store = new ProjectConversations(directory, atomicWrite);
  const file = path.join(store.directory, nameOf(a));
  await mkdir(store.directory);
  const state = conversations('one');
  const valid = JSON.stringify({ version: 1, ...state });
  for (const content of [
    '',
    valid.slice(0, -1),
    JSON.stringify({ version: 2, ...state }),
    JSON.stringify({ version: 1, ...state, location: '/design' }),
    JSON.stringify({ version: 1, sessions: [], activeSessionId: 'none' }),
  ]) {
    await writeFile(file, content);
    const opened = await store.open(a, 'first');
    assert.deepEqual(opened.conversations, []);
    assert.match(
      opened.warning,
      /Some earlier conversations of this project could not be read\. Their file was kept\./,
    );
    // Neither recovery nor closing the project takes the file away.
    await store.settle(['first']);
    await store.keep(a, 'first', null);
    await store.keep(a, 'first', encode(state));
    assert.equal(await readFile(file, 'utf8'), content);
    assert.equal((await storedNames(store)).length, 2, 'New conversations get their own file.');
    const again = await store.open(a, 'second');
    assert.deepEqual(again.conversations, [state]);
    assert.ok(again.warning, 'The damaged file is reported until it can be read.');
    await store.settle(['second']);
    assert.deepEqual(await storedNames(store), [nameOf(a)]);
  }

  // After a repair, or when reading failed only for a moment, both sets come back.
  await store.open(a, 'third');
  const later = conversations('later');
  await store.keep(a, 'third', encode(later));
  await writeFile(file, valid);
  await utimes(file, new Date(), new Date(Date.now() - 60000));
  assert.deepEqual(await store.open(a, 'fourth'), { conversations: [state, later] });
  await store.settle(['fourth']);
  assert.deepEqual(await storedNames(store), []);
});

test('saving over another project keeps the conversations of both', async (t) => {
  const store = new ProjectConversations(await temporary(t), atomicWrite);
  const earlier = conversations('earlier');
  await store.keep(a, 'closed', encode(earlier));
  await utimes(path.join(store.directory, nameOf(a)), new Date(), new Date(Date.now() - 60000));
  const copy = conversations('copy');
  await store.keep(a, 'saved here', encode(copy));
  // A failed close retires only what the open project has itself.
  await store.settle(['saved here']);
  assert.deepEqual(await storedNames(store), [nameOf(a)]);
  assert.deepEqual(await stored(store, a), { version: 1, ...earlier });
  const updated = { ...copy, sessions: [{ ...copy.sessions[0], draft: 'copy 2' }] };
  await store.keep(a, 'saved here', encode(copy));
  await store.keep(a, 'saved here', encode(updated));
  assert.equal((await storedNames(store)).length, 2);
  assert.deepEqual(await store.open(a, 'next'), { conversations: [earlier, updated] });
  // Closing the project that now has both writes one file again.
  const joined = { ...updated, sessions: [...earlier.sessions, ...updated.sessions] };
  await store.keep(a, 'next', encode(joined));
  assert.equal((await storedNames(store)).length, 1);
  assert.deepEqual(await store.open(a, 'last'), { conversations: [joined] });
  await store.keep(a, 'last', null);
  assert.deepEqual(await storedNames(store), []);
});

test('a project saved elsewhere leaves no copy under its former identity', async (t) => {
  const store = new ProjectConversations(await temporary(t), atomicWrite);
  const [state, b] = [conversations('one'), keyOf('b')];
  await store.keep(a, 'closed', encode(state));
  await store.open(a, 'moving');
  await store.keep(b, 'moving', encode(state));
  assert.deepEqual(await storedNames(store), [nameOf(b)]);
});

test('one open project holds a stored set at a time', async (t) => {
  const store = new ProjectConversations(await temporary(t), atomicWrite, {
    isOpen: (holder: string) => holder === 'open',
  });
  const state = conversations('one');
  await store.keep(a, 'closed', encode(state));
  assert.deepEqual(await store.open(a, 'open'), { conversations: [state] });
  assert.deepEqual(await store.open(a, 'other'), { conversations: [] });
  await store.settle(['open']);
  assert.deepEqual(await storedNames(store), [], 'The second request did not take the set over.');
});

test('stored conversations reject a linked folder', async (t) => {
  const directory = await temporary(t);
  const store = new ProjectConversations(directory, atomicWrite);
  const target = path.join(directory, 'target');
  await mkdir(target);
  try {
    await symlink(target, store.directory, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    t.skip('This Windows environment does not allow creating links.');
    return;
  }
  assert.ok((await store.open(a, 'first')).warning);
  await store.keep(a, 'first', null);
  await assert.rejects(store.keep(a, 'first', encode(conversations('one'))), /Could not store/);
  assert.deepEqual(await readdir(target), []);
});

async function host(t: TestContext, root = '', openChanged?: (file: string) => unknown) {
  const directory = await temporary(t);
  const examplesRoot = path.join(directory, 'installation', root, 'examples');
  const dataDir = path.join(directory, 'data');
  await mkdir(examplesRoot, { recursive: true });
  await mkdir(dataDir);
  const handlers = new Map<string, (...args: unknown[]) => any>();
  const grants = new FileGrants();
  const recentProjects = new RecentProjects(dataDir, atomicWrite);
  const event = {};
  const { projectKey } = registerProjectConversations({
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
        handlers.set(channel, handler),
    },
    authorize: (candidate: unknown) => {
      if (candidate !== event) throw new Error('Unauthorized window.');
    },
    generation: () => 0,
    dataDir,
    atomicWrite,
    grants,
    recentProjects,
    examplesRoot,
    openChanged,
  });
  const call = async (channel: string, ...args: unknown[]) =>
    handlers.get(`openpe:${channel}`)!(event, ...args);
  const design = async (folder: string) => {
    await mkdir(folder, { recursive: true });
    const bundle = projectNativeFiles(createBlankProject(), 'supply.kicad_pro');
    for (const file of bundle.files) await writeFile(path.join(folder, file.name), file.source);
    await writeFile(path.join(folder, 'NOTES.md'), 'Leave probe access.\n');
    return path.join(folder, bundle.entry);
  };
  return {
    directory,
    dataDir,
    examplesRoot,
    handlers,
    grants,
    recentProjects,
    projectKey,
    call,
    design,
  };
}

test('bundled examples keep their identity in another installation', async (t) => {
  const [first, second] = [await host(t), await host(t, 'updated')];
  const place = path.join('buck', 'buck.kicad_pro');
  const identity = first.projectKey(path.join(first.examplesRoot, place));
  assert.match(identity, /^recent:[0-9a-f]{64}$/);
  assert.equal(second.projectKey(path.join(second.examplesRoot, place)), identity);
  assert.notEqual(
    first.projectKey(path.join(first.examplesRoot, 'boost', 'buck.kicad_pro')),
    identity,
  );
  for (const file of [
    path.join(first.directory, 'supply.kicad_pro'),
    path.join(`${first.examplesRoot} copy`, place),
  ])
    assert.equal(
      first.projectKey(file),
      recentKey(file),
      'Other projects use their Recent identity.',
    );
});

test('a recovered project reads its folder again and still asks where to save', async (t) => {
  let blocked = '';
  const openChanged = (file: string) => {
    if (blocked) throw new Error(blocked);
    return { fileId: grants.create(file), source: 'the files on disk' };
  };
  const { directory, dataDir, grants, recentProjects, projectKey, call, design } = await host(
    t,
    '',
    openChanged,
  );
  const file = await design(path.join(directory, 'Supply'));
  const key = projectKey(file);
  const digest = async () => projectDigest(await readNativeProject(file));
  const savedDigest = await digest();
  await recentProjects.remember(file);
  const { fileId } = await call('recover-file', key, savedDigest, true);
  assert.equal(grants.location(fileId), file);
  assert.equal(grants.get(fileId), null, 'Nothing can be written to the recovered location.');
  assert.equal(grants.findOpen(file), fileId, 'Opening the same file leads back here.');
  const reader = createProjectDirectoryReader(grants);
  const { entries } = await reader.list(fileId);
  const notes = entries.find((entry: { name: string }) => entry.name === 'NOTES.md');
  const preview = await reader.read(fileId, notes.id);
  assert.equal(preview.source, 'Leave probe access.\n');
  assert.equal(preview.readOnly, true);
  await assert.rejects(
    reader.write({
      fileId,
      id: notes.id,
      source: 'Changed.\n',
      expectedSource: 'Leave probe access.\n',
    }),
    /edit expired/,
  );

  let choice: string | undefined;
  let asked = 0;
  const save = createNativeSave({
    parseProject: projectFormat.parseProject,
    projectNativeFiles: projectFormat.projectNativeFiles,
    fileGrants: grants,
    showSaveDialog: async () => {
      asked++;
      return { canceled: !choice, filePath: choice };
    },
    prepareProjectFiles: async () => {},
    atomicWrite,
  });
  const before = await readFile(file, 'utf8');
  const project = { ...createBlankProject(), name: 'Changed after recovery' };
  const options = { source: serializeProject(project), name: 'supply.kicad_pro', fileId };
  assert.equal(await save(options), null);
  assert.equal(asked, 1);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.equal(await digest(), savedDigest);

  // Another destination leaves the original free. Choosing the original again is a normal Save.
  choice = path.join(directory, 'Copy', 'copy.kicad_pro');
  await mkdir(path.dirname(choice));
  await save(options);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.equal(grants.findOpen(file), undefined);
  assert.equal(grants.findOpen(choice), fileId);
  const { fileId: again } = await call('recover-file', key, savedDigest, false);
  choice = file;
  const saved = await save({ ...options, fileId: again });
  assert.equal(grants.get(again), file);
  // Release the exclusive Windows handles before reading the saved bytes independently.
  grants.clear();
  assert.notEqual(await readFile(file, 'utf8'), before);
  assert.equal(saved.savedDigest, await digest(), 'Saving reports the files it wrote.');

  type Expected = { location: string | null; warning?: RegExp; source?: string };
  const recovers = async (
    label: string,
    unsaved: boolean,
    expected: Expected,
    wanted: string | undefined = saved.savedDigest,
    from = key,
  ) => {
    const result = await call('recover-file', from, wanted, unsaved);
    assert.equal(grants.location(result.fileId), expected.location, label);
    assert.equal(result.source, expected.source, label);
    if (expected.warning) assert.match(result.warning, expected.warning, label);
    else assert.equal(result.warning, undefined, label);
    grants.release(result.fileId);
  };
  // Without a usable location the project opens as it was recovered, and nothing fails.
  const plain = async (label: string, wanted?: string, from?: string) => {
    for (const unsaved of [true, false])
      await recovers(label, unsaved, { location: null }, wanted, from);
  };
  // Changed files take the place of a project without unsaved edits. Others stay and say so.
  const changed = async (label: string, wanted?: string) => {
    await recovers(label, true, { location: null, warning: /changed on disk.*Recent/ }, wanted);
    await recovers(label, false, { location: file, source: 'the files on disk' }, wanted);
    blocked = 'The board is in use.';
    const warning = /last session.*could not be opened\. The board is in use\.$/;
    await recovers(label, false, { location: null, warning }, wanted);
    blocked = '';
  };
  await writeFile(path.join(path.dirname(file), 'NOTES.md'), 'Moved the probe.\n');
  await recovers('Notes are not part of the design.', false, { location: file });
  await plain('unknown', saved.savedDigest, keyOf('unknown'));
  await changed('changed since', savedDigest);
  const bare = await call('recover-file', key, undefined, false);
  assert.equal(grants.location(bare.fileId), null, 'saved without a digest');
  grants.release(bare.fileId);
  const open = grants.create(file);
  await plain('already open');
  grants.release(open);
  const sheet = file.replace(/pro$/, 'sch');
  const schematic = await readFile(sheet, 'utf8');
  await writeFile(sheet, `${schematic}\n`);
  await changed('changed in another editor');
  await writeFile(sheet, schematic);
  await recovers('The files are as they were saved again.', true, { location: file });
  const library = path.join(path.dirname(file), 'extra.kicad_sym');
  await writeFile(library, '(kicad_symbol_lib)');
  await changed('a library was added');
  await rm(library);
  // What cannot be read cannot be compared either.
  await writeFile(sheet, `${schematic}\0`);
  const warning = /last session.*could not be opened\. .*supply\.kicad_sch/;
  for (const unsaved of [true, false])
    await recovers('unreadable', unsaved, { location: null, warning });
  await writeFile(sheet, schematic);
  await rename(path.dirname(file), path.join(directory, 'Away'));
  await plain('missing');
  await rename(path.join(directory, 'Away'), path.dirname(file));
  await recentProjects.remove(key);
  await plain('no longer in Recent');
  await writeFile(path.join(dataDir, 'recent-projects.json'), '{broken');
  await plain('unreadable Recent');
});

test('conversation writes survive a clock rollback, repeated saves and restart in close order', async (t) => {
  const directory = await temporary(t);
  const store = new ProjectConversations(directory, atomicWrite);
  const original = conversations('first');
  const second = conversations('second');
  const third = conversations('third');
  const latest = conversations('first, edited');
  await store.keep(a, 'one', encode(original));
  const future = new Date(Date.now() + 60_000);
  const base = path.join(store.directory, nameOf(a));
  await utimes(base, future, future);
  await Promise.all([
    store.keep(a, 'two', encode(second)),
    store.keep(a, 'three', encode(third)),
    store.keep(a, 'one', encode(latest)),
  ]);
  const times = await Promise.all(
    (await storedNames(store)).map(
      async (name) => (await stat(path.join(store.directory, name))).mtimeMs,
    ),
  );
  assert.equal(new Set(times).size, 3);
  assert.ok(Math.min(...times) > future.getTime());
  const restarted = new ProjectConversations(directory, atomicWrite);
  const result = await restarted.open(a, 'reopened');
  assert.deepEqual(result, { conversations: [second, third, latest] });
  assert.equal(
    joinConversations(undefined, result.conversations, new Set())?.activeSessionId,
    latest.activeSessionId,
  );
});

test('equal conversation times always put the original before deterministically ordered copies', async (t) => {
  const directory = await temporary(t);
  const store = new ProjectConversations(directory, atomicWrite);
  await mkdir(store.directory);
  const states = [conversations('original'), conversations('copy a'), conversations('copy b')];
  const names = [
    nameOf(a),
    ...['a', 'b'].map((c) => nameOf(a).replace('.json', `.${c.repeat(36)}.json`)),
  ];
  const tied = new Date('2026-01-01T00:00:00Z');
  for (const index of [2, 1, 0]) {
    const file = path.join(store.directory, names[index]);
    await writeFile(file, encode(states[index]));
    await utimes(file, tied, tied);
  }
  assert.deepEqual(await store.open(a, 'reopened'), { conversations: states });
});

test('an unrepresentable conversation timestamp fails before replacing the previous file', async (t) => {
  const directory = await temporary(t);
  const file = path.join(directory, nameOf(a));
  await writeFile(file, 'original');
  await assert.rejects(
    atomicWrite(file, 'invalid', undefined, { afterMtimeMs: NaN }),
    /finite modification time/,
  );
  await assert.rejects(atomicWrite(file, 'new', undefined, { afterMtimeMs: 8.64e15 }));
  assert.equal(await readFile(file, 'utf8'), 'original');
  assert.deepEqual(await readdir(directory), [nameOf(a)]);
});

test('two open copies of a project keep apart and both come back', async (t) => {
  const { directory, dataDir, grants, call } = await host(t);
  const file = path.join(directory, 'supply.kicad_pro');
  const folder = path.join(dataDir, 'project-conversations-v1');
  const names = () => readdir(folder);
  const [older, current] = [conversations('older design'), conversations('current design')];
  const open = (fileId: string) => call('open-conversations', a, fileId);
  for (const olderFirst of [true, false]) {
    // The recovered copy has no location, since its files changed. Both take part in recovery.
    const recovered = grants.create();
    const opened = grants.create(file);
    assert.deepEqual(await open(opened), { conversations: [] });
    const copies: [string, SessionState][] = [
      [recovered, older],
      [opened, current],
    ];
    if (!olderFirst) copies.reverse();
    const [[first, firstState], [second, secondState]] = copies;
    await call('keep-conversations', a, first, encode(firstState));
    await call('settle-conversations', [second]);
    grants.release(first);
    if (second === recovered)
      assert.deepEqual(await open(recovered), { conversations: [] }, 'They wait for the project.');
    assert.equal((await names()).length, 1);
    await call('keep-conversations', a, second, encode(secondState));
    await call('settle-conversations', []);
    grants.release(second);
    assert.equal((await names()).length, 2, 'Neither file replaces the other.');

    const again = grants.create(file);
    assert.deepEqual(await open(again), { conversations: [firstState, secondState] });
    await call('settle-conversations', [again]);
    assert.deepEqual(await names(), []);
    grants.release(again);
  }
});

test('conversation requests check the window and their arguments', async (t) => {
  const { directory, handlers, grants, call } = await host(t);
  for (const [channel, handler] of handlers) {
    const request = async () => handler({}, a, 'grant', null);
    await assert.rejects(request(), /Unauthorized window/, channel);
  }
  const fileId = grants.create(path.join(directory, 'supply.kicad_pro'));
  const state = conversations('one');
  await call('keep-conversations', a, fileId, encode(state));
  assert.deepEqual(await call('open-conversations', a, fileId), { conversations: [state] });
  await call('settle-conversations', [fileId]);
  assert.deepEqual(await call('open-conversations', a, fileId), { conversations: [] });
  for (const [channel, ...args] of [
    ['recover-file', '/design/supply.kicad_pro'],
    ['open-conversations', '../escape', fileId],
    ['open-conversations', a, ''],
    ['open-conversations', a, 'no such grant'],
    ['keep-conversations', a, fileId, { sessions: [] }],
    ['keep-conversations', a, 'x'.repeat(81), null],
    ['settle-conversations', fileId],
    ['settle-conversations', Array(13).fill(fileId)],
  ])
    await assert.rejects(call(channel as string, ...args), Error, channel as string);
});
