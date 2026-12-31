import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import homeManifest from '../../resources/example-catalog/home-manifest.json';
import vm from 'node:vm';

const mainUrl = new URL('../../electron/main.cjs', import.meta.url);
const mainSource = readFileSync(mainUrl, 'utf8');
const preloadSource = readFileSync(new URL('../../electron/preload.cjs', import.meta.url), 'utf8');
const notificationSource = readFileSync(
  new URL('../../electron/agent-notifications.cjs', import.meta.url),
  'utf8',
);
const directorySource = readFileSync(
  new URL('../../electron/project-directory.cjs', import.meta.url),
  'utf8',
);
const spicePickerSource = readFileSync(
  new URL('../../plugins/spice-simulation/electron/spice-model-picker.cjs', import.meta.url),
  'utf8',
);

test('desktop preload forwards every operation to a registered main channel and releases listeners', async () => {
  const mainChannels = new Set(
    [
      ...[
        mainSource,
        notificationSource,
        directorySource,
        spicePickerSource,
        readFileSync(new URL('../../electron/agent-cli-picker.cjs', import.meta.url), 'utf8'),
        readFileSync(new URL('../../electron/component-model-picker.cjs', import.meta.url), 'utf8'),
        readFileSync(new URL('../../electron/project-conversations.cjs', import.meta.url), 'utf8'),
        readFileSync(new URL('../../electron/project-folder.cjs', import.meta.url), 'utf8'),
      ]
        .join('\n')
        .matchAll(/(?:ipcMain|workbenchIpc)\.handle\(\s*'([^']+)'/g),
    ].map((match) => match[1]),
  );
  const eventChannels = [
    ...(mainSource + notificationSource).matchAll(
      /(?:win\.webContents|event\.senderFrame)\.send\(\s*'([^']+)'/g,
    ),
  ].map((match) => match[1]);
  const events = new EventEmitter();
  const calls: Array<{ channel: string; args: unknown[] }> = [];
  const exposed = new Map<string, Record<string, unknown>>();
  const response = { status: 'accepted' };
  const reply = Promise.resolve(response);
  let invokeFailure: Error | undefined;
  new vm.Script(preloadSource, { filename: 'electron/preload.cjs' }).runInNewContext({
    process: { platform: 'win32' },
    require: (specifier: string) => {
      assert.equal(specifier, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld: (name: string, api: Record<string, unknown>) => exposed.set(name, api),
        },
        ipcRenderer: {
          invoke: (channel: string, ...args: unknown[]) => {
            assert.ok(mainChannels.has(channel), `No main handler for ${channel}`);
            calls.push({ channel, args });
            return invokeFailure ? Promise.reject(invokeFailure) : reply;
          },
          on: (channel: string, listener: (...args: unknown[]) => void) =>
            events.on(channel, listener),
          removeListener: (channel: string, listener: (...args: unknown[]) => void) =>
            events.removeListener(channel, listener),
        },
      };
    },
  });
  assert.deepEqual([...exposed.keys()], ['openpe']);
  const bridge = exposed.get('openpe')!;
  assert.equal(bridge.titleBarOverlay, true);
  assert.equal(bridge.titleBarInset, false);

  const options = { fileId: 'opaque-project-id', source: 'validated native source' };
  const operations: Array<[string, string, unknown[]]> = [
    ['connection', 'connection', []],
    ['agentNotificationStatus', 'agent-notification-status', []],
    ['setPresentedAgentSession', 'presented-agent-session', ['session']],
    ['notifyAgentTurn', 'notify-agent-turn', ['session', 'completed']],
    ['configureAgentCli', 'configure-agent-cli', ['claude', 'choose']],
    ['configureAgentCli', 'configure-agent-cli', ['codex', 'automatic']],
    ['updateStatus', 'update-status', []],
    ['updateNotice', 'update-notice', []],
    ['dismissUpdateNotice', 'dismiss-update-notice', []],
    ['openUpdateReleaseNotes', 'open-update-release-notes', []],
    ['startUpdate', 'start-update', []],
    ['setRawKiCadMode', 'set-raw-kicad-mode', [true]],
    ['chooseRawKiCadFiles', 'choose-raw-kicad-files', []],
    ['openLibraryHomepage', 'open-library-homepage', ['jlceda']],
    ['chooseComponentModel', 'choose-component-model', ['opaque-project-id']],
    ['open', 'open', []],
    ['openRecent', 'open-recent', ['recent-id']],
    ['listRecent', 'list-recent', []],
    ['removeRecent', 'remove-recent', ['recent-id']],
    ['pinRecent', 'pin-recent', ['recent-id', true]],
    ['starProject', 'star-project', ['recent-id', true]],
    ['previewRecent', 'preview-recent', ['recent-id']],
    ['acceptOpen', 'accept-open', [1]],
    ['newFile', 'new', []],
    ['openDefaultExample', 'open-default-example', ['example-id']],
    ['listExamples', 'list-examples', []],
    ['previewExample', 'preview-example', ['local-example-id']],
    ['releaseFile', 'release-file', ['opaque-project-id']],
    ['revealFile', 'reveal-file', ['opaque-project-id']],
    ['projectDirectory', 'project-directory', ['opaque-project-id']],
    ['chooseSpiceModel', 'choose-spice-model', ['opaque-project-id', 'models/controller.lib']],
    ['listSpiceModels', 'list-spice-models', ['opaque-project-id']],
    ['openSpiceModelPage', 'open-spice-model-page', ['opaque-project-id', { source: 'adi', partNumber: 'AD8605' }]],
    ['importSpiceModel', 'import-spice-model', ['opaque-project-id']],
    ['inspectSpiceModel', 'inspect-spice-model', ['opaque-project-id', 'models/controller.lib']],
    [
      'projectFilePreview',
      'project-file-preview',
      [{ fileId: 'opaque-project-id', id: 'opaque-file-id' }],
    ],
    [
      'projectFileWrite',
      'project-file-write',
      [
        {
          fileId: 'opaque-project-id',
          id: 'opaque-file-id',
          source: 'edited text',
          expectedSource: 'original text',
        },
      ],
    ],
    ['projectFilePdf', 'project-file-pdf', [{ fileId: 'opaque-project-id', id: 'opaque-file-id' }]],
    ['setDirty', 'dirty', [true]],
    ['recoverFile', 'recover-file', ['opaque-project-key', 'opaque-project-digest', true]],
    ['openConversations', 'open-conversations', ['opaque-project-key', 'opaque-project-id']],
    ['keepConversations', 'keep-conversations', ['opaque-project-key', 'opaque-project-id', null]],
    ['settleConversations', 'settle-conversations', [['opaque-project-id']]],
    ['resolveClose', 'resolve-close', [false]],
    ['save', 'save', [options]],
    ['historyList', 'history-list', [options]],
    ['historyRead', 'history-read', [options]],
    ['historyCreate', 'history-create', [options]],
    ['exportProject', 'export', [options]],
    ['exportImage', 'export-image', [options]],
    ['exportEnclosure', 'export-enclosure', [options]],
    ['projectFolder', 'project-folder', ['opaque-project-id']],
    ['chooseProjectFolder', 'choose-project-folder', ['opaque-project-id']],
    ['showProjectFolder', 'show-project-folder', ['opaque-project-id']],
    ['clearProjectFolder', 'clear-project-folder', ['opaque-project-id']],
    [
      'queryProjectFolder',
      'query-project-folder',
      ['opaque-project-id', 'request', { kind: 'list' }],
    ],
    ['cancelProjectFolderQuery', 'cancel-project-folder-query', ['request']],
    [
      'openProjectFolderFile',
      'open-project-folder-file',
      ['opaque-project-id', { folderId: 'opaque', name: 'notes.md' }],
    ],
    [
      'showProjectFolderFile',
      'show-project-folder-file',
      ['opaque-project-id', { folderId: 'opaque', name: 'notes.md' }],
    ],
    ['withheldProjectFiles', 'withheld-project-files', ['opaque-project-id', ['notes.md']]],
  ];
  for (const [method, channel, args] of operations) {
    assert.equal(typeof bridge[method], 'function');
    const result = (bridge[method] as (...args: unknown[]) => unknown)(...args);
    assert.equal(result, reply, `${method} must retain the IPC result`);
    assert.equal(await result, response);
    const call = calls.at(-1)!;
    assert.equal(call.channel, `openpe:${channel}`);
    assert.equal(call.args.length, args.length);
    for (const [index, arg] of args.entries()) assert.equal(call.args[index], arg);
  }
  assert.deepEqual(new Set(calls.map((call) => call.channel)), mainChannels);

  assert.deepEqual(
    new Set(eventChannels),
    new Set([
      'openpe:agent-notification',
      'openpe:update-changed',
      'openpe:open-progress',
      'openpe:example-snapshot',
      'openpe:recent-changed',
      'openpe:close-requested',
      'openpe:project-folder-changed',
    ]),
  );
  const activations: unknown[][] = [];
  const unsubscribeNotification = (
    bridge.onAgentNotification as (callback: (...args: unknown[]) => void) => () => void
  )((...args) => activations.push(args));
  events.emit('openpe:agent-notification', { sender: 'main frame' }, 'session');
  unsubscribeNotification();
  assert.deepEqual(activations, [['session']]);
  assert.equal(events.listenerCount('openpe:agent-notification'), 0);
  const openChannel = 'openpe:open-progress';
  const open = bridge.open as (
    callback: (...args: unknown[]) => void,
    filter?: string,
  ) => Promise<unknown>;
  assert.throws(() => open(() => {}, 'unsupported'), /Invalid import format/);
  await open(() => {}, 'altium');
  assert.equal(calls.at(-1)!.channel, 'openpe:open');
  assert.equal(calls.at(-1)!.args[1], 'altium');
  assert.equal(events.listenerCount(openChannel), 0);
  const firstOpenProgress: unknown[][] = [];
  const secondOpenProgress: unknown[][] = [];
  const firstOpen = open((...args) => firstOpenProgress.push(args));
  const firstRequest = calls.at(-1)!.args[0];
  const secondOpen = open((...args) => secondOpenProgress.push(args));
  const secondRequest = calls.at(-1)!.args[0];
  assert.notEqual(firstRequest, secondRequest);
  const firstStage = { stage: 'reading', name: 'first.kicad_pro' };
  const secondStage = { stage: 'validating', name: 'second.kicad_pro' };
  events.emit(openChannel, { sender: 'main frame' }, secondRequest, secondStage);
  events.emit(openChannel, { sender: 'main frame' }, firstRequest, firstStage);
  assert.deepEqual(firstOpenProgress, [[firstStage]]);
  assert.deepEqual(secondOpenProgress, [[secondStage]]);
  assert.deepEqual(await Promise.all([firstOpen, secondOpen]), [response, response]);
  assert.equal(events.listenerCount(openChannel), 0, 'Settled opens release progress listeners.');
  invokeFailure = new Error('Could not read project.');
  await assert.rejects(
    open(() => {}),
    /Could not read project/,
  );
  invokeFailure = undefined;
  assert.equal(events.listenerCount(openChannel), 0, 'Failed opens release progress listeners.');
  const snapshotChannel = 'openpe:example-snapshot';
  const example = bridge.openDefaultExample as (...args: unknown[]) => Promise<unknown>;
  assert.throws(() => example('example-id', undefined, 'invalid'), /snapshot callback/);
  const observed: unknown[][] = [];
  const opening = example('example-id', undefined, (...args: unknown[]) => observed.push(args));
  const [, snapshotRequest, prepare] = calls.at(-1)!.args;
  assert.equal(prepare, true);
  events.emit(snapshotChannel, {}, firstRequest, 'unrelated');
  events.emit(snapshotChannel, { sender: 'main' }, snapshotRequest, 'requested snapshot');
  assert.deepEqual(observed, [['requested snapshot']]);
  assert.equal(await opening, response);
  assert.equal(events.listenerCount(snapshotChannel), 0);
  invokeFailure = new Error('Example failed.');
  await assert.rejects(example('example-id', () => {}, () => {}), /Example failed/);
  invokeFailure = undefined;
  assert.equal(events.listenerCount(snapshotChannel), 0);
  assert.equal(events.listenerCount(openChannel), 0);
  for (const [method, channel, args] of operations) {
    if (!['openRecent', 'openDefaultExample', 'projectFilePdf', 'openProjectFolderFile'].includes(method))
      continue;
    const received: unknown[] = [];
    const read = bridge[method] as (...args: unknown[]) => Promise<unknown>;
    const reading = read(...args, (update: unknown) => received.push(update));
    const call = calls.at(-1)!;
    assert.equal(call.channel, 'openpe:' + channel);
    assert.deepEqual(call.args.slice(0, -1), args);
    const id = call.args.at(-1);
    assert.ok(Number.isSafeInteger(id) && id !== firstRequest);
    const bytes = { completed: 4, total: 12 };
    const update = method === 'openRecent' ? { ...firstStage, progress: bytes } : bytes;
    events.emit(openChannel, {}, firstRequest, update);
    events.emit(openChannel, {}, id, update);
    assert.equal(await reading, response);
    events.emit(openChannel, {}, id, update);
    assert.deepEqual(received, [update], method);
    assert.equal(events.listenerCount(openChannel), 0);
    assert.throws(() => read(...args, 1), /Invalid opening progress callback/);
  }
  const updateChannel = 'openpe:update-changed';
  const updates: unknown[][] = [];
  const unsubscribeUpdate = (
    bridge.onUpdateChanged as (callback: (...args: unknown[]) => void) => () => void
  )((...args) => updates.push(args));
  const update = { version: '0.2.0' };
  events.emit(updateChannel, { sender: 'privileged main process' }, update);
  assert.deepEqual(updates, [[update]], 'Update events forward only the bounded release status.');
  unsubscribeUpdate();
  assert.equal(events.listenerCount(updateChannel), 0);
  for (const [method, channel] of [
    ['onRecentChanged', 'openpe:recent-changed'],
    ['onProjectFolderChanged', 'openpe:project-folder-changed'],
  ]) {
    let changes = 0;
    const unsubscribe = (bridge[method] as (callback: () => void) => () => void)((...args) => {
      assert.equal(args.length, 0);
      changes++;
    });
    events.emit(channel, { sender: 'privileged main process' });
    assert.equal(changes, 1);
    unsubscribe();
    assert.equal(events.listenerCount(channel), 0);
  }
  let firstCalls = 0;
  let secondCalls = 0;
  const subscribe = bridge.onCloseRequested as (
    callback: (...args: unknown[]) => void,
  ) => () => void;
  const unsubscribeFirst = subscribe((...args) => {
    assert.equal(args.length, 0, 'Electron event objects must stay inside preload');
    firstCalls++;
  });
  const unsubscribeSecond = subscribe(() => secondCalls++);
  const closeChannel = 'openpe:close-requested';
  events.emit(closeChannel, { sender: 'privileged main process' });
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 1);
  unsubscribeFirst();
  events.emit(closeChannel, {});
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 2);
  unsubscribeSecond();
  assert.equal(events.listenerCount(closeChannel), 0);
  const received: unknown[][] = [];
  const unsubscribeUpdateClose = subscribe((...args) => received.push(args));
  events.emit(closeChannel, { sender: 'privileged main process' }, 'update');
  events.emit(closeChannel, { sender: 'privileged main process' }, 'unrecognized');
  assert.deepEqual(received, [['update'], []]);
  unsubscribeUpdateClose();
});

test('desktop bootstrap sets its OpenPE data directory before applying the application name and loading services', () => {
  const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(packageJson.build.appId, 'ai.openpe.desktop');
  for (const override of [undefined, path.join('isolated-test-data', 'desktop')]) {
    const appData = path.resolve('isolated-test-data', 'app-data');
    const actions: Array<[string, string]> = [];
    new vm.Script(mainSource.replaceAll('import(', 'loadModule('), {
      filename: 'electron/main.cjs',
    }).runInNewContext({
      process: { platform: 'win32', env: { OPENPE_DATA_DIR: override } },
      loadModule: async (specifier: string) => {
        actions.push(['module', specifier]);
        return {};
      },
      require: (specifier: string) => {
        if (specifier === 'electron')
          return {
            app: {
              getPath: (name: string) => {
                assert.equal(name, 'appData');
                return appData;
              },
              setPath: (name: string, value: string) => {
                assert.equal(name, 'userData');
                actions.push(['data', value]);
              },
              setName: (name: string) => actions.push(['name', name]),
              // Keep readiness pending: this check creates no native window or service.
              whenReady: () => ({ then: () => {} }),
              on: () => {},
            },
          };
        if (specifier === 'node:path') return path;
        if (specifier === 'node:fs/promises') return {};
        if (specifier === '../resources/example-catalog/home-manifest.json') return homeManifest;
        if (specifier === './file-grants.cjs') return { FileGrants: class {} };
        assert.ok(
          [
            './recent-projects.cjs',
            './native-save.cjs',
            './native-export.cjs',
            './image-export.cjs',
            './enclosure-export.cjs',
            './native-project.cjs',
            './workspace-recovery.cjs',
            './project-directory.cjs',
            './project-conversations.cjs',
            '../plugins/spice-simulation/electron/spice-model-picker.cjs',
            '../plugins/spice-simulation/electron/model-fetch.cjs',
            './component-model-picker.cjs',
            './plugin-installer.cjs',
            './agent-cli-picker.cjs',
            './agent-notifications.cjs',
            './project-folder.cjs',
          ].includes(specifier),
          `Unexpected bootstrap dependency: ${specifier}`,
        );
        return {};
      },
    });
    assert.deepEqual(actions.slice(0, 2), [
      ['data', override ?? path.join(appData, 'OpenPE')],
      ['name', packageJson.build.productName],
    ]);
    const services = actions.slice(2);
    assert.ok(services.length > 0, 'Service modules load before Electron readiness.');
    for (const [kind, specifier] of services) {
      assert.equal(kind, 'module');
      assert.match(specifier, /^\.\.\/server\/(?:(?:assembly|generated|project)\/)?[\w-]+\.mjs$/);
      assert.ok(lstatSync(new URL(specifier, mainUrl)).isFile(), specifier);
    }
    assert.equal(packageJson.build.productName, 'OpenPE');
  }
});

test('desktop chrome is overlay on Windows/Linux and inset on macOS', () => {
  const expose = (platform: string) => {
    let api: Record<string, unknown> | undefined;
    new vm.Script(preloadSource, { filename: 'electron/preload.cjs' }).runInNewContext({
      process: { platform },
      require: () => ({
        contextBridge: {
          exposeInMainWorld: (_name: string, value: Record<string, unknown>) => {
            api = value;
          },
        },
        ipcRenderer: { invoke() {}, on() {}, removeListener() {} },
      }),
    });
    return api!;
  };
  assert.deepEqual(
    { overlay: expose('win32').titleBarOverlay, inset: expose('win32').titleBarInset },
    { overlay: true, inset: false },
  );
  assert.deepEqual(
    { overlay: expose('darwin').titleBarOverlay, inset: expose('darwin').titleBarInset },
    { overlay: true, inset: true },
  );
  assert.deepEqual(
    { overlay: expose('linux').titleBarOverlay, inset: expose('linux').titleBarInset },
    { overlay: true, inset: false },
  );
  assert.throws(() => expose('freebsd'), /Unsupported desktop platform freebsd/);
});
