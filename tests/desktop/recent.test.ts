import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as projectFormat from '../../server/generated/project-format.mjs';
import * as parser from '../../server/generated/sexpr-format.mjs';
import { atomicWrite } from '../../server/atomic-write.mjs';
import { createBlankProject } from '../../lib/project/blank';
import { projectNativeFiles } from '../../lib/project/model';
import { schematicSheetBlocks } from '../../lib/schematic/hierarchy';
import { ExampleProjects } from '../../server/example-projects.mjs';
import homeManifest from '../../resources/example-catalog/home-manifest.json';

const require = createRequire(import.meta.url);

test('desktop Recent uses accepted native files, reactivates grants and rejects missing/foreign inputs', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpe-desktop-recent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const projectDir = path.join(dir, 'design');
  await mkdir(projectDir);
  const bundle = projectNativeFiles(createBlankProject(), 'design.kicad_pro');
  for (const file of bundle.files) await writeFile(path.join(projectDir, file.name), file.source);
  const nativePath = path.join(projectDir, bundle.entry);
  const handlers = new Map<string, (...args: any[]) => any>();
  let bootstrap: Promise<void> | undefined;
  let window!: TestWindow;
  let canceled = false;
  let nativeSessionResets = 0;
  const releasedModels: string[] = [];
  let saved: { name: string; path: string } | null = null;
  let selected = nativePath;
  let pausePicker: (() => Promise<void>) | undefined;
  let pauseRecentWrite: (() => Promise<void>) | undefined;
  const sent: string[] = [];
  const openProgress: Array<[string, number, string, string]> = [];
  class TestWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {
        send(channel: string, request: number, progress: { stage: string; name: string }) {
          openProgress.push([channel, request, progress.stage, progress.name]);
        },
      },
      setWindowOpenHandler() {},
      send(channel: string) {
        sent.push(channel);
      },
    });
    constructor() {
      super();
      window = this;
    }
    async loadURL() {}
    isDestroyed() {
      return false;
    }
  }
  const required: Record<string, unknown> = {
    electron: {
      app: {
        getPath: () => dir,
        setPath() {},
        setName() {},
        on() {},
        whenReady: () => ({ then: (callback: () => Promise<void>) => (bootstrap = callback()) }),
      },
      BrowserWindow: TestWindow,
      ipcMain: {
        handle: (id: string, handler: (...args: any[]) => any) => handlers.set(id, handler),
      },
      dialog: {
        showOpenDialog: async () => {
          await pausePicker?.();
          return { canceled, filePaths: [selected] };
        },
      },
      Menu: { setApplicationMenu() {} },
    },
    'node:path': path,
    'node:fs': { readFileSync },
    'node:fs/promises': {},
    '../resources/example-catalog/home-manifest.json': {
      ...homeManifest,
      sourceRoots: { ...homeManifest.sourceRoots, examples: 'tests/fixtures' },
    },
    './file-grants.cjs': require('../../electron/file-grants.cjs'),
    './recent-projects.cjs': require('../../electron/recent-projects.cjs'),
    './native-project.cjs': require('../../electron/native-project.cjs'),
    './native-save.cjs': { createNativeSave: () => async () => saved },
    './native-export.cjs': { createNativeExport() {} },
    './image-export.cjs': { createImageExport() {} },
    './enclosure-export.cjs': { createEnclosureExport() {} },
    './workspace-recovery.cjs': { registerWorkspaceRecovery() {} },
    './project-directory.cjs': { registerProjectDirectory: () => ({ clear() {}, release() {} }) },
    './project-conversations.cjs': require('../../electron/project-conversations.cjs'),
    './component-model-picker.cjs': { registerComponentModelPicker() {} },
    '../plugins/spice-simulation/electron/spice-model-picker.cjs': {
      registerSpiceModelPicker() {},
    },
    '../plugins/spice-simulation/electron/model-fetch.cjs': {
      fetchModelRedirect: () => assert.fail('Opening Recent must not fetch a SPICE model.'),
    },
    './plugin-installer.cjs': { registerPluginInstaller: () => {} },
    './agent-cli-picker.cjs': { registerAgentCliPicker: () => {} },
    './agent-notifications.cjs': require('../../electron/agent-notifications.cjs'),
    './project-folder.cjs': require('../../electron/project-folder.cjs'),
  };
  const modules: Record<string, unknown> = {
    '../server/index.mjs': {
      startServer: async () => ({
        base: 'http://127.0.0.1:12345',
        spiceModels: {
          cancel() {},
          release(fileId: string) {
            releasedModels.push(fileId);
          },
        },
        resetAgentSessions() {
          nativeSessionResets++;
        },
      }),
    },
    '../server/atomic-write.mjs': {
      atomicWrite: async (...args: Parameters<typeof atomicWrite>) => {
        await pauseRecentWrite?.();
        return atomicWrite(...args);
      },
    },
    '../server/generated/project-format.mjs': projectFormat,
    '../server/generated/sexpr-format.mjs': parser,
    '../server/example-models.mjs': { createSimulationModelStore() {} },
    '../server/project-history.mjs': { ProjectHistory: class {} },
    '../server/example-projects.mjs': { ExampleProjects },
  };
  new vm.Script(
    readFileSync(new URL('../../electron/main.cjs', import.meta.url), 'utf8').replaceAll(
      'import(',
      'loadModule(',
    ),
  ).runInNewContext({
    process: { platform: 'win32', env: { OPENPE_TEST: '1' } },
    AbortController,
    Buffer,
    __dirname: path.resolve('electron'),
    require: (id: string) => {
      assert.ok(Object.hasOwn(required, id), id);
      return required[id];
    },
    loadModule: async (id: string) => modules[id] ?? {},
  });
  await bootstrap;
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  const invoke = (id: string, ...args: unknown[]) => handlers.get(`openpe:${id}`)!(event, ...args);
  const call = async (id: string, ...args: unknown[]) => {
    const result = await invoke(id, ...args);
    return id === 'list-recent'
      ? {
          ...result,
          entries: result.entries.filter((entry: { id: string }) => entry.id.startsWith('recent:')),
        }
      : result;
  };
  assert.deepEqual(
    (await invoke('list-recent')).entries.map((item: { id: string }) => item.id),
    [],
  );
  assert.equal((await call('list-recent')).entries.length, 0);
  await assert.rejects(call('open', 'unbounded-id'), /Invalid project opening progress request/);
  await assert.rejects(call('open', 1, 'unsupported'), /Invalid import format/);
  let finishPicker!: () => void;
  pausePicker = () => new Promise<void>((resolve) => (finishPicker = resolve));
  const replacedOpen = call('open', 1);
  assert.equal(openProgress.length, 0, 'The picker has yet to choose a file.');
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  pausePicker = undefined;
  finishPicker();
  await assert.rejects(replacedOpen, /request changed/);
  assert.equal(openProgress.length, 0, 'A replaced document receives no old opening stages.');
  nativeSessionResets = 0;
  canceled = true;
  assert.equal(await call('open', 2), null);
  assert.equal(openProgress.length, 0, 'Cancelling the picker emits no filename.');
  assert.equal((await call('list-recent')).entries.length, 0);
  canceled = false;
  selected = path.join(projectDir, 'design.kicad_sch');
  const staged = await call('open', 3);
  assert.equal(staged.name, bundle.entry, 'A sibling schematic resolves to the native project.');
  assert.deepEqual(openProgress, [
    ['openpe:open-progress', 3, 'reading', 'design.kicad_sch'],
    ['openpe:open-progress', 3, 'validating', bundle.entry],
  ]);
  assert.equal((await call('list-recent')).entries.length, 0, 'Staging is not acceptance.');
  pausePicker = () => new Promise<void>((resolve) => (finishPicker = resolve));
  const slowPicker = call('open', 5);
  pausePicker = undefined;
  const replacement = await call('open');
  finishPicker();
  await assert.rejects(slowPicker, /request changed/);
  assert.equal(openProgress.length, 2, 'The superseded picker cannot replace the staged selection.');
  await assert.rejects(call('accept-open', staged.openId), /request changed/);
  assert.equal((await call('list-recent')).entries.length, 0);
  const grant = await call('accept-open', replacement.openId);
  selected = nativePath;
  assert.equal((await call('open', 4)).fileId, grant);
  assert.equal(
    openProgress.length,
    2,
    'Reactivating an open grant emits no read or validation stages.',
  );
  const [entry] = (await call('list-recent')).entries;
  assert.equal(entry.description, nativePath);
  assert.equal(replacement.projectKey, entry.id, 'Opening reports the opaque Recent identity.');
  await call('pin-recent', entry.id, true);
  assert.equal((await call('list-recent')).entries[0].pinned, true);
  await assert.rejects(call('remove-recent', entry.id), /Unpin/);
  await call('pin-recent', entry.id, false);
  await assert.rejects(
    handlers.get('openpe:pin-recent')!({ sender: {}, senderFrame: {} }, entry.id, true),
    /Unauthorized/,
  );
  const beforePreview = await call('list-recent');
  const preview = await call('preview-recent', entry.id);
  assert.equal(preview.title, createBlankProject().schematic.title);
  assert.deepEqual(
    await call('list-recent'),
    beforePreview,
    'Thumbnail reads never reorder history.',
  );
  const { entries: examples } = await call('list-examples');
  const hierarchy = examples.find((item: { title: string }) => item.title === 'hierarchy');
  assert.ok(hierarchy);
  const examplePreview = await call('preview-example', hierarchy.id);
  assert.deepEqual(
    schematicSheetBlocks(examplePreview).map(({ name }) => name),
    ['Input Filter', 'Load Stage'],
  );
  await assert.rejects(
    call('preview-example', path.resolve('tests/fixtures/schematic-hierarchy')),
    /Unknown example/,
  );
  assert.deepEqual(await call('list-recent'), beforePreview);
  assert.match(hierarchy.recentId, /^recent:[a-f0-9]{64}$/);
  await assert.rejects(call('star-project', nativePath, true), /Unknown example/);
  await assert.rejects(
    handlers.get('openpe:star-project')!({ sender: {}, senderFrame: {} }, entry.id, true),
    /Unauthorized/,
  );
  await call('star-project', hierarchy.id, true);
  await call('star-project', entry.id, true);
  const { starred } = await call('list-recent');
  assert.equal(starred.entries[0].id, entry.id);
  assert.equal(starred.examples[0], hierarchy.id);
  assert.equal(starred.examples.length, 1);
  await call('remove-recent', entry.id);
  assert.equal((await call('list-recent')).entries.length, 0);
  assert.equal((await call('preview-recent', entry.id)).title, preview.title);
  assert.equal((await call('open-recent', entry.id)).fileId, grant);
  await call('star-project', entry.id, false);
  assert.equal((await call('list-recent')).entries.length, 1);
  await assert.rejects(call('open-recent', nativePath), /Unknown recent/);
  await assert.rejects(
    handlers.get('openpe:list-recent')!({ ...event, senderFrame: {} }),
    /Unauthorized/,
  );
  let writeStarted!: () => void;
  let resumeWrite!: () => void;
  const started = new Promise<void>((resolve) => (writeStarted = resolve));
  const paused = new Promise<void>((resolve) => (resumeWrite = resolve));
  pauseRecentWrite = async () => {
    writeStarted();
    await paused;
  };
  const reopening = call('open-recent', entry.id);
  await started;
  await call('release-file', grant);
  assert.deepEqual(releasedModels, [grant]);
  pauseRecentWrite = undefined;
  resumeWrite();
  const racedOpen = await reopening;
  assert.ok(racedOpen, 'Closing during the Recent write must reopen native files.');
  assert.equal(racedOpen.name, bundle.entry);
  const racedGrant = await call('accept-open', racedOpen.openId);
  assert.notEqual(racedGrant, grant);
  assert.equal(
    (await call('open-recent', entry.id)).fileId,
    racedGrant,
    'An existing editor activates without rereading or replacing its state.',
  );
  await call('release-file', racedGrant);
  const recentOpen = await call('open-recent', entry.id);
  assert.equal(recentOpen.name, bundle.entry);
  const reopened = await call('accept-open', recentOpen.openId);
  assert.notEqual(reopened, grant);
  // The same Save that records the new location takes the project folder along.
  selected = path.join(dir, 'docs');
  await mkdir(selected);
  sent.length = 0;
  assert.equal(await call('choose-project-folder', reopened), true);
  assert.deepEqual(sent, ['openpe:project-folder-changed']);
  assert.equal((await call('project-folder', reopened)).folder.name, 'docs');
  saved = { name: 'second.kicad_pro', path: path.join(dir, 'second', 'second.kicad_pro') };
  await call('save', { fileId: reopened });
  assert.deepEqual(sent.slice(1), ['openpe:project-folder-changed', 'openpe:recent-changed']);
  const { projects } = JSON.parse(readFileSync(path.join(dir, 'project-folders.json'), 'utf8'));
  const second = (await call('list-recent')).entries[0].id;
  assert.deepEqual(Object.keys(projects).sort(), [entry.id, second].sort());
  await call('remove-recent', second);
  saved = null;
  window.webContents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(nativeSessionResets, 0);
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(nativeSessionResets, 1);
  // The replaced page recovers this project by identity. Recent and Open lead back to it
  // while its files are the ones it was opened from.
  const { savedDigest } = recentOpen;
  const { fileId: recovered } = await call('recover-file', entry.id, savedDigest, false);
  assert.notEqual(recovered, reopened);
  assert.equal((await call('open-recent', entry.id)).fileId, recovered);
  selected = path.join(projectDir, 'design.kicad_sch');
  assert.equal((await call('open')).fileId, recovered);
  await call('release-file', recovered);
  assert.deepEqual(releasedModels, [grant, racedGrant, recovered]);
  // Another editor can change the files at any time. Every way in then reads them again.
  const schematic = readFileSync(selected, 'utf8');
  const status = async (id: string) => (await call('reveal-file', id)).status;
  for (const [from, open] of [
    ['Recent', () => call('open-recent', entry.id)],
    ['Open', () => call('open')],
  ] as const) {
    await writeFile(selected, schematic);
    const { fileId: copy } = await call('recover-file', entry.id, savedDigest, false);
    assert.equal((await open()).fileId, copy, from);
    await writeFile(selected, `${schematic}\n`);
    const changed = await open();
    assert.equal(changed.fileId, undefined, from);
    assert.notEqual(changed.savedDigest, savedDigest, from);
    assert.equal(changed.projectKey, entry.id, from);
    const opened = await call('accept-open', changed.openId);
    assert.notEqual(opened, copy, from);
    assert.equal((await open()).fileId, opened, from);
    assert.equal(await status(copy), 'needs-save', 'The older copy has no location any more.');
    const third = await call('recover-file', entry.id, changed.savedDigest, true);
    assert.deepEqual([await status(third.fileId), third.warning], ['needs-save', undefined], from);
    const fourth = await call('recover-file', entry.id, savedDigest, false);
    assert.equal(await status(fourth.fileId), 'needs-save', from);
    assert.match(fourth.warning, /They are already open\.$/, from);
    for (const id of [copy, opened, third.fileId, fourth.fileId]) await call('release-file', id);
  }
  // The files changed before the restart. They replace a project without unsaved edits, as
  // opening it from Recent would, unless another editor has them.
  const outdated = await call('recover-file', entry.id, savedDigest, true);
  assert.equal(await status(outdated.fileId), 'needs-save');
  assert.match(outdated.warning, /changed on disk.*your unsaved changes.*Recent/);
  await call('release-file', outdated.fileId);
  const marker = path.join(projectDir, '~design.kicad_sch.lck');
  await writeFile(marker, 'KiCad');
  const locked = await call('recover-file', entry.id, savedDigest, false);
  assert.equal(await status(locked.fileId), 'needs-save');
  assert.match(locked.warning, /last session.*"design\.kicad_sch" is in use/);
  assert.equal(readFileSync(marker, 'utf8'), 'KiCad');
  await call('release-file', locked.fileId);
  await unlink(marker);
  const current = await call('open-recent', entry.id);
  const renewed = await call('recover-file', entry.id, savedDigest, false);
  for (const field of ['source', 'projectKey', 'savedDigest'])
    assert.equal(renewed[field], current[field], field);
  assert.equal(renewed.filename, current.name);
  assert.equal((await call('open-recent', entry.id)).fileId, renewed.fileId);
  await call('release-file', renewed.fileId);
  await writeFile(selected, schematic);
  await assert.rejects(call('recover-file', nativePath, savedDigest), /Unknown project identity/);
  await assert.rejects(
    handlers.get('openpe:recover-file')!({ ...event, senderFrame: {} }, entry.id),
    /Unauthorized/,
  );
  for (const digest of [savedDigest, '0'.repeat(64)]) {
    const replaced = call('recover-file', entry.id, digest, false);
    window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    await assert.rejects(replaced, /window changed/, 'A replaced page leaves no grant behind.');
  }
  assert.equal((await call('open-recent', entry.id)).name, bundle.entry);
  await unlink(nativePath);
  await assert.rejects(call('open-recent', entry.id), /missing|ENOENT/i);
  assert.equal(
    (await call('list-recent')).entries[0].id,
    entry.id,
    'Failed opens retain the record.',
  );
  await assert.rejects(call('accept-open'), /No validated file/);
  assert.equal(await call('save', {}), null);
  assert.equal((await call('list-recent')).entries.length, 1);
  saved = { name: 'copy.kicad_pro', path: path.join(dir, 'copy.kicad_pro') };
  const { projectKey: savedKey } = await call('save', {});
  assert.equal((await call('list-recent')).entries[0].description, saved.path);
  assert.equal(savedKey, (await call('list-recent')).entries[0].id);
  await call('remove-recent', entry.id);
  await assert.rejects(call('open-recent', entry.id), /no longer listed/);
  await assert.rejects(call('preview-recent', entry.id), /no longer listed/);
});
