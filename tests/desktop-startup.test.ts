import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import homeManifest from '../resources/example-catalog/home-manifest.json';

const source = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
const requireFromTest = createRequire(import.meta.url);

type StartupOptions = {
  packaged?: boolean;
  argv?: string[];
  installedVersion?: string;
  env?: Record<string, string>;
  loadGate?: Promise<void>;
  fetchResponse?: (url: string) => Promise<Response>;
  installUpdate?: (file: string) => Promise<void>;
  closeService?: () => void | Promise<void>;
};

function desktopStartup({
  packaged = false,
  argv = [],
  installedVersion = '0.1.1',
  env = {},
  loadGate,
  fetchResponse = async () => Response.json({}),
  installUpdate = async () => {},
  closeService = () => {},
}: StartupOptions = {}) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const opened: unknown[] = [];
  const modelPreparations: unknown[][] = [];
  const exampleRoots: string[] = [];
  const saveRoots: string[] = [];
  const recent: string[] = [];
  const changed: string[] = [];
  const external: string[] = [];
  const lifecycle: string[] = [];
  const quitAttempts: boolean[] = [];
  const vendorRequests: { url: string; options: RequestInit }[] = [];
  const immediates: (() => void | Promise<void>)[] = [];
  let unrefCount = 0;
  let revocations = 0;
  let updateModuleLoads = 0;
  let jlcpcbFetcher!: typeof fetch;
  let preparations = 0,
    grants = 0,
    bootstrap: Promise<void> | undefined,
    release!: () => void,
    window!: TestWindow;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let onLoading!: () => void;
  const loading = new Promise<void>((resolve) => {
    onLoading = resolve;
  });
  const appEvents = new EventEmitter();
  const modelIds: string[] = [];
  class TestWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      setWindowOpenHandler: () => {},
      send: (channel: string, ...args: unknown[]) => {
        changed.push(channel);
        this.webContents.emit(channel, ...args);
      },
    });
    constructor(readonly options: { icon: string }) {
      super();
      window = this;
    }
    async loadURL() {
      onLoading();
      await loadGate;
      this.webContents.emit('did-finish-load');
    }
    isDestroyed() {
      return false;
    }
    close() {
      let blocked = false;
      this.emit('close', { preventDefault: () => (blocked = true) });
      if (!blocked) {
        lifecycle.push('close');
        appEvents.emit('window-all-closed');
      }
    }
  }
  const modules: Record<string, unknown> = {
    '../server/index.mjs': {
      startServer: async (options: { jlcpcbFetcher: typeof fetch }) => {
        jlcpcbFetcher = options.jlcpcbFetcher;
        return { base: 'http://127.0.0.1:12345', close: closeService, resetAgentSessions() {} };
      },
    },
    '../server/atomic-write.mjs': {},
    '../server/project-model-files.mjs': {
      prepareProjectModelFiles: async (...args: unknown[]) => {
        modelPreparations.push(args);
      },
    },
    '../server/example-models.mjs': { createSimulationModelStore: () => async () => {} },
    '../server/project-spice-files.mjs': {},
    '../server/project-thermal-files.mjs': {},
    '../server/project-power-files.mjs': {},
    '../server/project-history.mjs': {
      ProjectHistory: class {
        close() {}
      },
    },
    '../server/example-projects.mjs': {
      ExampleProjects: class {
        constructor(...args: unknown[]) {
          exampleRoots.push(args[0] as string);
        }
        async prepare() {
          preparations++;
          await gate;
          return ['An unrelated example model is unavailable.'];
        }
        async openDefault(key: unknown) {
          opened.push(key);
          return { key };
        }
      },
    },
    '../server/example-footprints.mjs': { prepareExampleFootprints: async () => {} },
    '../server/project-format.mjs': {},
    '../server/enclosure-step.mjs': {},
    '../server/manufacturing-format.mjs': {},
  };
  const required: Record<string, unknown> = {
    electron: {
      app: {
        isPackaged: packaged,
        getPath: () => path.resolve('isolated-test-data'),
        getVersion: () => installedVersion,
        setPath: () => {},
        setName: () => {},
        setAppUserModelId: (id: string) => modelIds.push(id),
        whenReady: () => ({
          then: (callback: () => Promise<void>) => (bootstrap = callback()),
        }),
        on: appEvents.on.bind(appEvents),
        quit: () => {
          let prevented = false;
          appEvents.emit('will-quit', { preventDefault: () => (prevented = true) });
          quitAttempts.push(prevented);
        },
      },
      BrowserWindow: TestWindow,
      ipcMain: {
        handle: (name: string, handler: (...args: unknown[]) => unknown) =>
          handlers.set(name, handler),
      },
      Menu: { setApplicationMenu: () => {} },
      net: {
        fetch: async (url: string, options: RequestInit) => {
          vendorRequests.push({ url, options: { ...options } });
          return fetchResponse(url);
        },
      },
      shell: {
        openExternal: async (url: string) => {
          external.push(url);
        },
      },
    },
    'node:path': path,
    'node:fs/promises': {},
    '../resources/example-catalog/home-manifest.json': homeManifest,
    './file-grants.cjs': {
      FileGrants: class {
        clear() {
          revocations++;
        }
        create() {
          return `grant-${++grants}`;
        }
        location() {
          return path.resolve('examples/selected.kicad_pro');
        }
      },
    },
    './recent-projects.cjs': {
      RecentProjects: class {
        async remember(file: string) {
          recent.push(file);
        }
        async list() {
          return { entries: [], warnings: [] };
        }
      },
    },
    './native-save.cjs': {
      createNativeSave: ({ exampleRoots }: { exampleRoots: string[] }) => {
        saveRoots.push(...exampleRoots);
      },
    },
    './native-export.cjs': { createNativeExport: () => {} },
    './image-export.cjs': { createImageExport: () => {} },
    './enclosure-export.cjs': { createEnclosureExport: () => {} },
    './native-project.cjs': {},
    './workspace-recovery.cjs': { registerWorkspaceRecovery: () => {} },
    './project-directory.cjs': { registerProjectDirectory: () => ({ clear() {} }) },
    './project-conversations.cjs': {
      registerProjectConversations: () => ({ projectKey: path.basename }),
    },
    './component-model-picker.cjs': { registerComponentModelPicker: () => {} },
    '../plugins/spice-simulation/electron/spice-model-picker.cjs': {
      registerSpiceModelPicker: () => {},
    },
    './plugin-installer.cjs': { registerPluginInstaller: () => {} },
    './agent-cli-picker.cjs': { registerAgentCliPicker: () => {} },
    './agent-notifications.cjs': requireFromTest('../electron/agent-notifications.cjs'),
    './project-folder.cjs': { registerProjectFolder: () => ({ clear() {} }) },
    './desktop-update-install.cjs': {
      resolveUpdateInstaller: async () => ({
        assetName: (version: string) => `OpenPE-${version}-x64.exe`,
        retainsDownload: false,
        install: async (file: string) => {
          lifecycle.push('install');
          await installUpdate(file);
        },
      }),
    },
    get './desktop-update.cjs'() {
      updateModuleLoads++;
      return requireFromTest('../electron/desktop-update.cjs');
    },
  };
  // Redirect the bootstrap's module loading to isolated host adapters. Execute
  // its real window events and IPC handlers without Electron or network I/O.
  new vm.Script(source.replaceAll('import(', 'loadModule('), {
    filename: 'electron/main.cjs',
  }).runInNewContext({
    process: {
      platform: 'win32',
      arch: 'x64',
      env,
      argv,
      resourcesPath: path.resolve('isolated-test-data/resources'),
    },
    AbortController,
    __dirname: path.resolve('electron'),
    setImmediate: (callback: () => void | Promise<void>) => {
      immediates.push(callback);
      return { unref: () => unrefCount++ };
    },
    require: (specifier: string) => {
      assert.ok(Object.hasOwn(required, specifier), `Unexpected native module: ${specifier}`);
      return required[specifier];
    },
    loadModule: async (specifier: string) => {
      assert.ok(Object.hasOwn(modules, specifier), `Unexpected service module: ${specifier}`);
      return modules[specifier];
    },
  });

  return {
    bootstrap,
    loading,
    handlers,
    vendorRequests,
    modelIds,
    external,
    lifecycle,
    quitAttempts,
    exampleRoots,
    saveRoots,
    recent,
    changed,
    modelPreparations,
    opened,
    immediates,
    release,
    get jlcpcbFetcher() {
      return jlcpcbFetcher;
    },
    get preparations() {
      return preparations;
    },
    get revocations() {
      return revocations;
    },
    get unrefCount() {
      return unrefCount;
    },
    get updateModuleLoads() {
      return updateModuleLoads;
    },
    get window() {
      return window;
    },
  };
}

test('desktop windows use the current brand icon in source and packaged builds', async () => {
  const development = desktopStartup({ env: { OPENPE_DEV_URL: 'http://127.0.0.1:3000' } });
  const packaged = desktopStartup({ packaged: true, env: { OPENPE_TEST: '1' } });
  await Promise.all([development.bootstrap, packaged.bootstrap]);

  assert.equal(development.window.options.icon, path.resolve('public/brand/openpe-window.ico'));
  assert.equal(packaged.window.options.icon, path.resolve('out/brand/openpe-window.ico'));
  assert.deepEqual(packaged.modelIds, ['ai.openpe.desktop']);
  assert.deepEqual(development.modelIds, []);
});

test('desktop notification channels reject subframes before reading workspace state', async () => {
  const startup = desktopStartup();
  await startup.bootstrap;
  const sender = startup.window.webContents;
  for (const channel of [
    'agent-notification-status',
    'presented-agent-session',
    'notify-agent-turn',
  ]) {
    const handler = startup.handlers.get('openpe:' + channel)!;
    await assert.rejects(handler({ sender, senderFrame: {} }) as Promise<unknown>, /Unauthorized/);
  }
});

test('desktop Home skips example preparation while explicit opens share its checked barrier', async () => {
  const startup = desktopStartup();
  await startup.bootstrap;
  const {
    handlers,
    jlcpcbFetcher,
    vendorRequests,
    window,
    external,
    modelPreparations,
    exampleRoots,
    saveRoots,
    recent,
    opened,
    release,
    changed,
  } = startup;
  const cadUrl = 'https://easyeda.com/api/products/C1523/components';
  await jlcpcbFetcher(cadUrl, { redirect: 'error' });
  assert.deepEqual(vendorRequests, [
    { url: cadUrl, options: { redirect: 'error', credentials: 'omit', cache: 'no-store' } },
  ]);
  assert.equal(modelPreparations.length, 0, 'Home does not read prepared model resources.');
  assert.deepEqual(exampleRoots, [path.resolve('examples')]);
  assert.deepEqual(saveRoots, exampleRoots);
  assert.equal(startup.preparations, 0, 'Loading Home does not prepare or check example assets.');
  assert.deepEqual(recent, [], 'Loading Home never records example preparation as recent use.');
  assert.equal(handlers.has('openpe:example-preparation'), false);
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  const openHomepage = handlers.get('openpe:open-library-homepage')! as (
    event: unknown,
    site: unknown,
  ) => Promise<void>;
  await assert.rejects(openHomepage({ ...event, senderFrame: {} }, 'jlceda'), /Unauthorized/);
  await assert.rejects(openHomepage({ ...event, sender: {} }, 'easyeda'), /Unauthorized/);
  await assert.rejects(openHomepage(event, 'https://lceda.cn/'), /Unknown library homepage/);
  await assert.rejects(openHomepage(event, 'file:///outside'), /Unknown library homepage/);
  assert.deepEqual(external, []);
  await openHomepage(event, 'jlceda');
  await openHomepage(event, 'easyeda');
  assert.deepEqual(external, ['https://lceda.cn/', 'https://easyeda.com/']);
  assert.equal(await handlers.get('openpe:new')!(event), 'grant-1');
  assert.equal(
    startup.preparations,
    0,
    'Creating an ordinary project does not check example assets.',
  );

  const handler = handlers.get('openpe:open-default-example')!;
  const open = async (...args: unknown[]) => ({ ...((await handler(...args)) as object) });
  const first = open(event, 'first');
  const second = open(event, 'second');
  assert.equal(startup.preparations, 1);
  assert.deepEqual(opened, [], 'No selected example opens before the preparation barrier.');
  release();
  const projectKey = 'selected.kicad_pro';
  assert.deepEqual(await Promise.all([first, second]), [
    { key: 'first', projectKey },
    { key: 'second', projectKey },
  ]);
  assert.deepEqual(opened, ['first', 'second']);
  assert.deepEqual(await open(event, 'third'), { key: 'third', projectKey });
  assert.equal(startup.preparations, 1, 'Later opens reuse the completed shared preparation.');
  assert.equal(modelPreparations.length, 0, 'Opening original examples never rewrites sidecars.');
  assert.equal(recent.length, 3, 'Only selected example opens enter Recent.');
  assert.deepEqual(changed, Array(3).fill('openpe:recent-changed'));
});

test('only an updated packaged launch offers a dismissible notice for the installed version', async () => {
  const normal = desktopStartup({ packaged: true, installedVersion: '0.2.2' });
  const updated = desktopStartup({
    packaged: true,
    argv: ['OpenPE', '--updated'],
    installedVersion: '0.2.2',
  });
  const source = desktopStartup({ argv: ['OpenPE', '--updated'], installedVersion: '0.2.2' });
  for (const [startup, expected] of [[normal, null], [updated, '0.2.2'], [source, null]] as const) {
    await startup.bootstrap;
    const sender = startup.window.webContents;
    const event = { sender, senderFrame: sender.mainFrame };
    const notice = startup.handlers.get('openpe:update-notice')!;
    assert.equal(notice(event), expected);
    if (!expected) continue;
    assert.equal(notice(event), expected, 'Retain the notice until dismissed.');
    assert.throws(() => notice({ ...event, senderFrame: {} }), /Unauthorized/);
    const release = startup.handlers.get('openpe:open-update-release-notes')!;
    assert.throws(() => release(event, 'https://example.com/'), /no arguments/);
    await release(event);
    assert.deepEqual(startup.external, [
      'https://github.com/Open-Power-Electronics/OpenPE/releases/tag/v0.2.2',
    ]);
    startup.handlers.get('openpe:dismiss-update-notice')!(event);
    assert.equal(notice(event), null);
    await release(event);
    assert.equal(startup.external.length, 1);
  }
});

test(
  'packaged desktop checks after loading and installs the verified update only after close approval',
  { timeout: 10_000 },
  async () => {
    const releaseApi =
      'https://api.github.com/repos/Open-Power-Electronics/OpenPE/releases?per_page=30';
    const artifactUrl =
      'https://github.com/Open-Power-Electronics/OpenPE/releases/download/v0.2.0/OpenPE-0.2.0-x64.exe';
    const content = 'Synthetic OpenPE installer';
    const artifact = {
      name: 'OpenPE-0.2.0-x64.exe',
      state: 'uploaded',
      size: Buffer.byteLength(content),
      digest: `sha256:${createHash('sha256').update(content).digest('hex')}`,
      browser_download_url: 'https://example.com/unsafe-release-download',
    };
    const loading = Promise.withResolvers<void>();
    const checking = Promise.withResolvers<void>();
    const release = Promise.withResolvers<Response>();
    const downloading = Promise.withResolvers<void>();
    const installer = Promise.withResolvers<Response>();
    const installing = Promise.withResolvers<string>();
    const finishInstall = Promise.withResolvers<void>();
    const startup = desktopStartup({
      packaged: true,
      loadGate: loading.promise,
      fetchResponse: async (url) => {
        if (url === releaseApi) {
          checking.resolve();
          return release.promise;
        }
        assert.equal(url, artifactUrl);
        downloading.resolve();
        return installer.promise;
      },
      installUpdate: async (file) => {
        installing.resolve(file);
        await finishInstall.promise;
      },
    });
    await startup.loading;
    assert.equal(startup.immediates.length, 0);
    assert.equal(startup.vendorRequests.length, 0);

    loading.resolve();
    await startup.bootstrap;
    assert.equal(startup.immediates.length, 1);
    assert.equal(startup.unrefCount, 1);
    assert.equal(startup.updateModuleLoads, 0);
    assert.equal(startup.vendorRequests.length, 0);

    const { handlers, window } = startup;
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    const status = handlers.get('openpe:update-status')!;
    const start = handlers.get('openpe:start-update')!;
    const decide = handlers.get('openpe:resolve-close')!;
    const reviews: unknown[] = [];
    window.webContents.on('openpe:close-requested', (reason) => reviews.push(reason));
    for (const handler of [status, start]) {
      await assert.rejects(async () => handler({ ...event, sender: {} }), /Unauthorized/);
      await assert.rejects(async () => handler({ ...event, senderFrame: {} }), /Unauthorized/);
      await assert.rejects(
        async () => handler(event, 'https://example.com/'),
        /accepts no arguments/,
      );
    }
    assert.equal(await status(event), null);
    await assert.rejects(async () => start(event), /No OpenPE update/);

    const check = startup.immediates[0]();
    await checking.promise;
    assert.equal(startup.updateModuleLoads, 1);
    assert.deepEqual(
      startup.vendorRequests.map(({ url }) => url),
      [releaseApi],
    );
    assert.equal(await status(event), null);
    assert.equal(await handlers.get('openpe:new')!(event), 'grant-1');
    assert.deepEqual(startup.external, []);

    release.resolve(
      Response.json([
        {
          tag_name: 'v0.2.0',
          draft: false,
          prerelease: true,
          html_url: 'https://example.com/unsafe-release-page',
          assets: [artifact],
        },
      ]),
    );
    await check;
    assert.deepEqual(await status(event), { version: '0.2.0', phase: 'available' });
    assert.ok(startup.changed.includes('openpe:update-changed'));
    assert.equal(startup.vendorRequests.length, 1, 'Startup must not download the installer.');

    const download = start(event);
    await downloading.promise;
    assert.deepEqual(await status(event), { version: '0.2.0', phase: 'downloading', progress: 0 });
    assert.equal(reviews.length, 0);
    assert.equal(startup.lifecycle.length, 0);
    installer.resolve(new Response(content));
    await download;

    assert.deepEqual(await status(event), { version: '0.2.0', phase: 'restarting' });
    assert.deepEqual(reviews, ['update'], 'Even a clean workspace reviews the restart.');
    window.close();
    assert.equal(startup.lifecycle.length, 0, 'The close review still guards a native close.');
    assert.deepEqual(startup.external, [], 'Starting the update never opens the browser.');

    await decide(event, false);
    await decide(event, true);
    assert.deepEqual(await status(event), { version: '0.2.0', phase: 'ready' });
    assert.equal(startup.lifecycle.length, 0, 'Cancellation revokes the approval request.');

    await start(event);
    assert.deepEqual(reviews, ['update', 'update']);
    assert.deepEqual(
      startup.vendorRequests.map(({ url }) => url),
      [releaseApi, artifactUrl],
    );
    const approval = decide(event, true);
    const file = await installing.promise;
    assert.equal(path.basename(file), artifact.name);
    assert.equal(await readFile(file, 'utf8'), content);
    assert.deepEqual(startup.lifecycle, ['install'], 'Window stays open until handoff succeeds.');
    finishInstall.resolve();
    await approval;

    assert.deepEqual(startup.lifecycle, ['install', 'close']);
    await assert.rejects(stat(file), { code: 'ENOENT' });
    await assert.rejects(stat(path.dirname(file)), { code: 'ENOENT' });
  },
);

test('only desktop document replacement, renderer loss or window close revokes every file grant', async () => {
  const startup = desktopStartup();
  await startup.bootstrap;
  const { webContents } = startup.window;
  webContents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(startup.revocations, 0);
  webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(startup.revocations, 1);
  webContents.emit('render-process-gone');
  assert.equal(startup.revocations, 2);
  startup.window.emit('closed');
  assert.equal(startup.revocations, 3);
});

test('desktop quit waits for the local service to finish closing native Agent sessions', async () => {
  const cleanup = Promise.withResolvers<void>();
  let closes = 0;
  const startup = desktopStartup({
    closeService() {
      closes++;
      return cleanup.promise;
    },
  });
  await startup.bootstrap;
  startup.window.close();
  assert.deepEqual(startup.quitAttempts, [true]);
  assert.equal(closes, 1);
  cleanup.resolve();
  await cleanup.promise;
  assert.deepEqual(startup.quitAttempts, [true]);
  const finishQuit = startup.immediates.at(-1);
  assert.ok(finishQuit);
  await finishQuit();
  assert.deepEqual(startup.quitAttempts, [true, false]);
  assert.equal(closes, 1);
});

test('development and test desktops leave the release check idle', async () => {
  const variants: StartupOptions[] = [
    { packaged: false },
    { packaged: true, env: { OPENPE_TEST: '1' } },
    { packaged: true, env: { OPENPE_DEV_URL: 'http://127.0.0.1:3000' } },
  ];
  for (const options of variants) {
    const startup = desktopStartup(options);
    await startup.bootstrap;
    const { handlers, window } = startup;
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    assert.equal(await handlers.get('openpe:update-status')!(event), null);
    assert.deepEqual(startup.immediates, []);
    assert.equal(startup.updateModuleLoads, 0);
    assert.deepEqual(startup.vendorRequests, []);
  }
});
