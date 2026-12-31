import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import homeManifest from '../../resources/example-catalog/home-manifest.json';

const source = readFileSync(new URL('../../electron/main.cjs', import.meta.url), 'utf8');
const requireFromTest = createRequire(import.meta.url);

type StartupOptions = {
  packaged?: boolean;
  argv?: string[];
  languages?: string[];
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
  languages = ['en-US'],
  installedVersion = '0.1.1',
  env = {},
  loadGate,
  fetchResponse = async () => Response.json({}),
  installUpdate = async () => {},
  closeService = () => {},
}: StartupOptions = {}) {
  const switches = new Map<string, string>();
  const language = argv.find((arg) => arg.startsWith('--lang='));
  if (language) switches.set('lang', language.slice('--lang='.length));
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const opened: unknown[] = [];
  const modelPreparations: unknown[][] = [];
  const exampleRoots: string[] = [];
  const parserReads: string[] = [];
  let loadParser: (() => WebAssembly.Module) | undefined;
  const saveRoots: string[] = [];
  const recent: string[] = [];
  const changed: string[] = [];
  const external: string[] = [];
  const lifecycle: string[] = [];
  const quitAttempts: boolean[] = [];
  const vendorRequests: { url: string; options: RequestInit }[] = [];
  const sockets: string[] = [];
  const timers = new Map<() => void, number>();
  let online = true;
  let catalogConnections!: Record<'JLCPCB' | 'NextPCB', () => void>;
  let clock = 0;
  const immediates: (() => void | Promise<void>)[] = [];
  let unrefCount = 0;
  let lockDesignFiles: boolean | undefined;
  let revocations = 0;
  let modelCancellations = 0;
  let updateModuleLoads = 0;
  let jlcpcbFetcher!: typeof fetch;
  let grants = 0,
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
      startServer: async (options: {
        jlcpcbFetcher: typeof fetch;
        catalogConnections: typeof catalogConnections;
      }) => {
        jlcpcbFetcher = options.jlcpcbFetcher;
        catalogConnections = options.catalogConnections;
        return {
          base: 'http://127.0.0.1:12345',
          close: closeService,
          resetAgentSessions() {},
          spiceModels: {
            cancel() {
              modelCancellations++;
            },
          },
        };
      },
    },
    '../server/atomic-write.mjs': {},
    '../server/project/model-files.mjs': {
      prepareProjectModelFiles: async (...args: unknown[]) => {
        modelPreparations.push(args);
      },
    },
    '../server/example-models.mjs': { createSimulationModelStore: () => async () => {} },
    '../server/project/spice-files.mjs': {},
    '../server/project/thermal-files.mjs': {},
    '../server/project/power-files.mjs': {},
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
        async openDefault(
          key: unknown,
          { checkOrigin, onSnapshot }: {
            checkOrigin: () => void;
            onSnapshot?: (source: string) => void;
          },
        ) {
          opened.push(key);
          if (key === 'first') await gate;
          onSnapshot?.('validated example');
          checkOrigin();
          return { key };
        }
      },
    },
    '../server/example-footprints.mjs': { prepareExampleFootprints: async () => {} },
    '../server/generated/project-format.mjs': {},
    '../server/generated/sexpr-format.mjs': {
      deferSExprParser(read: () => WebAssembly.Module) {
        loadParser = read;
      },
    },
    '../server/assembly/enclosure-step.mjs': {},
    '../server/generated/manufacturing-format.mjs': {},
  };
  const required: Record<string, unknown> = {
    electron: {
      app: {
        isPackaged: packaged,
        getPreferredSystemLanguages: () => languages,
        commandLine: {
          getSwitchValue: (key: string) => switches.get(key) ?? '',
          removeSwitch: (key: string) => switches.delete(key),
          appendSwitch(key: string, value: string) {
            assert.ok(!switches.has(key));
            switches.set(key, value);
          },
        },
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
      session: {
        defaultSession: {
          preconnect: ({ url, numSockets }: { url: string; numSockets: number }) => {
            assert.equal(numSockets, 1);
            sockets.push(url);
          },
        },
      },
      net: {
        isOnline: () => online,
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
    'node:fs': {
      readFileSync(file: string) {
        parserReads.push(file);
        return readFileSync(path.resolve('public/openpe-kernel.wasm'));
      },
    },
    '../resources/example-catalog/home-manifest.json': homeManifest,
    './file-grants.cjs': {
      FileGrants: class {
        constructor(options: { lockDesignFiles: boolean }) {
          lockDesignFiles = options.lockDesignFiles;
        }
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
    '../plugins/spice-simulation/electron/model-fetch.cjs': {
      fetchModelRedirect: () => assert.fail('Startup must not fetch a SPICE model.'),
    },
    './plugin-installer.cjs': { registerPluginInstaller: () => {} },
    './agent-cli-picker.cjs': { registerAgentCliPicker: () => {} },
    './agent-notifications.cjs': requireFromTest('../../electron/agent-notifications.cjs'),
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
      return requireFromTest('../../electron/desktop-update.cjs');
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
    performance: { now: () => clock },
    setTimeout: (callback: () => void, delay: number) => {
      timers.set(callback, clock + delay);
      return { unref() {}, callback };
    },
    clearTimeout: ({ callback }: { callback: () => void }) => timers.delete(callback),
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
    lockDesignFiles,
    switches,
    loading,
    handlers,
    vendorRequests,
    sockets,
    timers,
    setOnline: (value: boolean) => { online = value; },
    advanceClock: (ms: number) => {
      clock += ms;
      for (const [callback, due] of timers) {
        if (clock < due) continue;
        timers.delete(callback);
        callback();
      }
    },
    get catalogConnections() {
      return catalogConnections;
    },
    modelIds,
    external,
    lifecycle,
    quitAttempts,
    exampleRoots,
    parserReads,
    get loadParser() {
      return loadParser;
    },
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
    get modelCancellations() {
      return modelCancellations;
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

test('Home defers KiCad parser reads and the host selects only its own module', async () => {
  for (const packaged of [true, false]) {
    const startup = desktopStartup({ packaged, env: { OPENPE_TEST: '1' } });
    await startup.bootstrap;
    assert.deepEqual(startup.parserReads, []);
    assert.ok(startup.loadParser);
    const module = startup.loadParser();
    assert.deepEqual(startup.parserReads, [
      path.resolve(packaged ? 'out' : 'public', 'openpe-kernel.wasm'),
    ]);
    assert.equal(typeof new WebAssembly.Instance(module).exports.kicad_sexpr_parse, 'function');
  }
});

test('packaged Chromium chooses only shipped languages before opening a window', async () => {
  for (const [preferred, requested, expected] of [
    ['zh-CN', 'de-DE', 'en-US'],
    ['fr-FR', '', 'en-US'],
    ['zh-HK', '', 'zh-TW'],
    ['zh-Hant', 'zh-Hans', 'zh-CN'],
    ['zh_SG.UTF-8', '', 'zh-CN'],
    ['en_GB', '', 'en-GB'],
    ['en-US', 'zh-MO', 'zh-TW'],
    ['C', '', 'en-US'],
  ]) {
    const startup = desktopStartup({
      packaged: true,
      languages: [preferred, 'zh-CN'],
      argv: requested ? ['--lang=' + requested] : [],
      env: { OPENPE_TEST: '1' },
    });
    assert.equal(startup.switches.get('lang'), expected);
    await startup.bootstrap;
  }
});

test('only the unpackaged development renderer disables project file locks', async () => {
  const env = { OPENPE_DEV_URL: 'http://127.0.0.1:3000' };
  const development = desktopStartup({ env });
  const start = desktopStartup();
  const packaged = desktopStartup({ packaged: true, env });
  await Promise.all([development.bootstrap, start.bootstrap, packaged.bootstrap]);
  assert.equal(development.lockDesignFiles, false);
  assert.equal(start.lockDesignFiles, true);
  assert.equal(packaged.lockDesignFiles, true);
});

test('desktop windows use the current brand icon in source and packaged builds', async () => {
  const development = desktopStartup({ env: { OPENPE_DEV_URL: 'http://127.0.0.1:3000' } });
  const packaged = desktopStartup({ packaged: true, env: { OPENPE_TEST: '1' } });
  await Promise.all([development.bootstrap, packaged.bootstrap]);

  assert.equal(development.window.options.icon, path.resolve('public/brand/openpe-window.ico'));
  assert.equal(packaged.window.options.icon, path.resolve('out/brand/openpe-window.ico'));
  assert.deepEqual(packaged.modelIds, ['ai.openpe.desktop']);
  assert.deepEqual(development.modelIds, []);
  assert.equal(development.switches.has('lang'), false);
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

const hqOrigins = ['https://www.hqonline.com', 'https://library.nextpcb.com', 'https://file.eda.cn'];
const jlcOrigins = ['https://jlcpcb.com', 'https://easyeda.com', 'https://modules.easyeda.com'];

const hqPdf = 'https://file.elecfans.com';
const jlcPdf = 'https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com';

test('desktop starts fixed catalog hints after Home loads and defers PDF hosts to store searches', async () => {
  const gate = Promise.withResolvers<void>();
  const startup = desktopStartup({ loadGate: gate.promise });
  await startup.loading;
  startup.advanceClock(10_000);
  assert.equal(startup.timers.size, 0);
  gate.resolve();
  await startup.bootstrap;
  const { sockets, catalogConnections, advanceClock } = startup;
  assert.deepEqual(sockets, []);
  advanceClock(0);
  assert.deepEqual(sockets, [...hqOrigins, ...jlcOrigins]);
  catalogConnections.JLCPCB();
  assert.deepEqual(sockets.slice(6), [jlcPdf]);
  advanceClock(29_999);
  catalogConnections.JLCPCB();
  assert.equal(sockets.length, 7);
  advanceClock(1);
  catalogConnections.JLCPCB();
  assert.deepEqual(sockets.slice(7), [...jlcOrigins, jlcPdf]);
  advanceClock(120_000);
  assert.equal(sockets.length, 11);
  assert.deepEqual(startup.vendorRequests, []);
});

test('early searches share the startup hint and offline or closed windows do no background work', async () => {
  const startup = desktopStartup();
  await startup.bootstrap;
  const { sockets, catalogConnections, advanceClock } = startup;
  catalogConnections.NextPCB();
  catalogConnections.NextPCB();
  assert.deepEqual(sockets, [...hqOrigins, hqPdf]);
  advanceClock(0);
  assert.deepEqual(sockets, [...hqOrigins, hqPdf, ...jlcOrigins]);
  const offline = desktopStartup();
  await offline.bootstrap;
  offline.setOnline(false);
  offline.advanceClock(0);
  assert.deepEqual(offline.sockets, []);
  offline.setOnline(true);
  offline.catalogConnections.NextPCB();
  assert.deepEqual(offline.sockets, [...hqOrigins, hqPdf]);
  const closed = desktopStartup();
  await closed.bootstrap;
  closed.window.emit('closed');
  assert.equal(closed.timers.size, 0);
  const environments: Record<string, string>[] = [
    { OPENPE_TEST: '1' },
    { OPENPE_DEV_URL: 'http://localhost:3000' },
  ];
  for (const env of environments) {
    const isolated = desktopStartup({ env });
    await isolated.bootstrap;
    assert.equal(isolated.timers.size, 0);
  }
});

test('desktop Home grants no examples and separate opens do not wait for each other', async () => {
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
  assert.deepEqual(opened, [], 'Loading Home does not open example projects.');
  assert.deepEqual(recent, [], 'Loading Home never records recent use.');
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
  assert.deepEqual(opened, [], 'Creating an ordinary project does not open examples.');

  const handler = handlers.get('openpe:open-default-example')!;
  const open = async (...args: unknown[]) => ({ ...((await handler(...args)) as object) });
  const first = open(event, 'first');
  const second = open(event, 'second');
  const projectKey = 'selected.kicad_pro';
  event.sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
  event.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.deepEqual(await second, { key: 'second', projectKey });
  assert.equal(recent.length, 1);
  release();
  assert.deepEqual(await first, { key: 'first', projectKey });
  assert.deepEqual(await open(event, 'third'), { key: 'third', projectKey });
  assert.deepEqual(opened, ['first', 'second', 'third']);
  assert.equal(modelPreparations.length, 0, 'Opening original examples never rewrites sidecars.');
  assert.equal(recent.length, 3, 'Only selected example opens enter Recent.');
  assert.deepEqual(changed, Array(3).fill('openpe:recent-changed'));
});

test('only an opted-in, current example request receives a snapshot before its result', async () => {
  const startup = desktopStartup();
  await startup.bootstrap;
  const sender = startup.window.webContents;
  const updates: unknown[][] = [];
  Object.assign(sender.mainFrame, { send: (...args: unknown[]) => updates.push(args) });
  const event = { sender, senderFrame: sender.mainFrame };
  const open = startup.handlers.get('openpe:open-default-example')!;
  await assert.rejects(async () => open(event, 'second', undefined, true), /snapshot request/);
  await assert.rejects(async () => open(event, 'second', 7, 'yes'), /snapshot request/);
  await assert.rejects(async () => open(event, 'second', 0, true), /progress request/);
  await open(event, 'second', 7);
  assert.deepEqual(updates, []);
  await open(event, 'second', 8, true);
  assert.deepEqual(updates, [['openpe:example-snapshot', 8, 'validated example']]);
});

for (const reason of ['did-start-navigation', 'render-process-gone', 'closed']) {
  test(`an outstanding example open cannot record recent use after ${reason}`, async () => {
    const startup = desktopStartup();
    await startup.bootstrap;
    const { webContents } = startup.window;
    const event = { sender: webContents, senderFrame: webContents.mainFrame };
    const open = startup.handlers.get('openpe:open-default-example')!;
    const first = open(event, 'first', 8, true) as Promise<unknown>;
    if (reason === 'closed') startup.window.emit(reason);
    else webContents.emit(reason, { isMainFrame: true, isSameDocument: false });
    startup.release();
    await assert.rejects(first, /opening request changed/);
    assert.deepEqual(startup.recent, []);
    assert.deepEqual(startup.changed, []);
  });
}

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
  assert.equal(startup.modelCancellations, 0);
  webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(startup.revocations, 1);
  assert.equal(startup.modelCancellations, 1);
  webContents.emit('render-process-gone');
  assert.equal(startup.revocations, 2);
  assert.equal(startup.modelCancellations, 2);
  startup.window.emit('closed');
  assert.equal(startup.revocations, 3);
  assert.equal(startup.modelCancellations, 3);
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
