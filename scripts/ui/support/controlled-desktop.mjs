// Joins the real Electron main script, preload script and workspace without Electron.
// A headless Chromium page stands in for the window. Files, recovery and grants are real
// and live in a temporary profile. Dialogs, Agents, models and version history are controlled.
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import {
  defaultAppearance,
  defaultLayoutPreferences,
} from '../../../server/generated/appearance-format.mjs';
import { atomicWrite } from '../../../server/atomic-write.mjs';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { sessionTitle } from '../../../server/generated/workspace-format.mjs';
import { createWorkspaceRecoveryStore } from '../../../server/workspace-storage.mjs';

const origin = 'http://localhost';
const electronRoot = path.resolve('electron');
const requireNative = createRequire(path.join(electronRoot, 'main.cjs'));

export async function bundleWorkspace(name) {
  const bundle = await build({
    stdin: {
      contents: `import React from 'react';import{createRoot}from'react-dom/client';
        import Workspace from './components/DesktopWorkspace';
        createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outdir: `test-results/${name}-bundle`,
    platform: 'browser',
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"development"' },
  });
  const text = (extension) =>
    bundle.outputFiles.filter((file) => file.path.endsWith(extension)).map((file) => file.text);
  return {
    script: text('.js').join('\n'),
    styles: [
      ...(await Promise.all(
        ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'].map((file) =>
          readFile(file, 'utf8'),
        ),
      )),
      ...text('.css'),
    ],
  };
}

function preloadInPage(source) {
  return `(() => {
    const listeners = new Map();
    window.desktopEvent = (channel, args) => {
      for (const listener of [...(listeners.get(channel) ?? [])]) listener({}, ...args);
    };
    const ipcRenderer = {
      invoke: async (channel, ...args) => {
        const { value, error } = await window.desktopInvoke(channel, args);
        if (error !== undefined)
          throw new Error("Error invoking remote method '" + channel + "': Error: " + error);
        return value;
      },
      on: (channel, listener) =>
        listeners.set(channel, [...(listeners.get(channel) ?? []), listener]),
      removeListener: (channel, listener) =>
        listeners.set(channel, (listeners.get(channel) ?? []).filter((item) => item !== listener)),
    };
    const contextBridge = {
      exposeInMainWorld: (name, value) => {
        window[name] = value;
      },
    };
    ((require, process) => {
      ${source}
    })(() => ({ contextBridge, ipcRenderer }), { platform: ${JSON.stringify(process.platform)} });
  })();`;
}

// Replies stay open until the check finishes them. Stop and close abort them like a real stream.
function controlledAgent() {
  window.replies = [];
  window.toolResults = [];
  const nativeFetch = window.fetch;
  window.fetch = (url, options = {}) => {
    const { pathname } = new URL(url, location.href);
    if (pathname === '/api/chat/tool-result') {
      window.toolResults.push(JSON.parse(options.body));
      return Promise.resolve(Response.json({ ok: true }));
    }
    if (pathname !== '/api/chat') return nativeFetch(url, options);
    const { sessionId, prompt } = JSON.parse(options.body);
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        const send = (event) =>
          controller.enqueue(
            encoder.encode('data: ' + JSON.stringify({ sessionId, ...event }) + '\n\n'),
          );
        const reply = { sessionId, prompt, open: true, send, end: () => controller.close() };
        options.signal.addEventListener('abort', () => {
          reply.open = false;
          controller.error(new DOMException('The reply was stopped.', 'AbortError'));
        });
        window.replies.push(reply);
      },
    });
    return Promise.resolve(
      new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    );
  };
}

/**
 * @param {object} options
 * @param {import('playwright').Browser} options.browser
 * @param {{ script: string, styles: string[] }} options.workspace
 * @param {string} options.profile Application data folder, reused across launches.
 * @param {string} options.installation Folder holding this launch's bundled `examples`.
 * @param {object} [options.limits] Smaller storage limits for this launch.
 */
export async function launchDesktop({
  browser,
  workspace,
  profile,
  installation,
  limits,
  theme = 'light',
}) {
  const handlers = new Map();
  const dialogs = { open: null, save: null, saves: [] };
  // Resolve or reject a held write from the check. Undefined writes at once.
  const hooks = { beforeRecovery: undefined };
  const recovery = createWorkspaceRecoveryStore(profile, {
    write: async (...args) => {
      await hooks.beforeRecovery?.();
      return atomicWrite(...args);
    },
  });
  let bootstrap, desktopWindow, page;
  let closed = false;
  const send = (channel, ...args) =>
    void page
      ?.evaluate(([channel, args]) => window.desktopEvent?.(channel, args), [channel, args])
      .catch(() => {});
  class ControlledWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { send },
      send,
      setWindowOpenHandler() {},
    });
    constructor() {
      super();
      desktopWindow = this;
    }
    async loadURL() {}
    isDestroyed() {
      return closed;
    }
    close() {
      let prevented = false;
      this.emit('close', { preventDefault: () => (prevented = true) });
      if (prevented) return;
      closed = true;
      this.emit('closed');
    }
  }
  const electron = {
    app: {
      isPackaged: false,
      getPath: () => profile,
      getVersion: () => '0.0.0',
      setPath() {},
      setName() {},
      on() {},
      quit() {},
      whenReady: () => ({ then: (ready) => (bootstrap = ready()) }),
    },
    BrowserWindow: ControlledWindow,
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    dialog: {
      showOpenDialog: async () => ({ canceled: !dialogs.open, filePaths: [dialogs.open] }),
      showSaveDialog: async (_window, options) => {
        dialogs.saves.push(options);
        return { canceled: !dialogs.save, filePath: dialogs.save };
      },
    },
    Menu: { setApplicationMenu() {}, buildFromTemplate: () => null },
    Notification: class {
      static isSupported = () => false;
    },
    shell: { showItemInFolder() {}, openPath: async () => '' },
    nativeImage: {},
    net: { fetch: () => Promise.reject(new Error('This check is offline.')) },
  };
  const service = {
    base: origin,
    token: 'controlled',
    rawKiCadExtensions: [],
    componentModels: { prepare: async () => {} },
    agentNotificationsEnabled: () => false,
    resetAgentSessions() {},
    writeWorkspaceRecovery: (content, onValidated) =>
      content === null ? recovery.clear() : recovery.writeEncoded(content, onValidated),
  };
  const services = {
    '../server/index.mjs': { sessionTitle, startServer: async () => service },
    '../server/example-models.mjs': { createSimulationModelStore: () => async () => null },
    '../server/project-history.mjs': {
      ProjectHistory: class {
        ensureExampleInitial = async () => {};
        close() {}
      },
    },
  };
  const source = await readFile(path.join(electronRoot, 'main.cjs'), 'utf8');
  vm.runInNewContext(source.replaceAll('import(', 'loadService('), {
    AbortController,
    Buffer,
    URL,
    __dirname: path.join(installation, 'electron'),
    process: { platform: process.platform, env: { OPENPE_TEST: '1' }, argv: [] },
    loadService: (id) => services[id] ?? import(pathToFileURL(path.resolve(electronRoot, id)).href),
    require: (id) => {
      if (id === 'electron') return electron;
      const native = requireNative(id);
      if (!limits || id !== './project-conversations.cjs') return native;
      return {
        registerProjectConversations: (options) =>
          native.registerProjectConversations({ ...options, limits }),
      };
    },
  });
  await bootstrap;

  page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const event = {
    sender: desktopWindow.webContents,
    senderFrame: desktopWindow.webContents.mainFrame,
  };
  await page.exposeFunction('desktopInvoke', async (channel, args) => {
    try {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`No handler registered for '${channel}'`);
      return { value: await handler(event, ...args) };
    } catch (error) {
      return { error: error.message };
    }
  });
  await page.addInitScript(controlledAgent);
  await page.addInitScript({
    content: preloadInPage(await readFile(path.join(electronRoot, 'preload.cjs'), 'utf8')),
  });
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = {
      '/api/agents': [{ id: 'codex', available: true, supportsEffort: true }],
      '/api/agent-settings': { followUpMode: 'queue' },
      '/api/appearance': { ...defaultAppearance, theme },
      '/api/layout-preferences': defaultLayoutPreferences,
      '/api/models': {
        models: [{ id: 'fixture', label: 'Fixture', efforts: ['low', 'medium'] }],
        defaultModel: 'fixture',
      },
      '/api/workbench-plugins': bundledWorkbenchCatalog(),
    };
    if (pathname === '/api/state')
      return recovery.read().then(
        (state) => route.fulfill({ json: state }),
        (error) => route.fulfill({ status: 500, json: { error: error.message } }),
      );
    if (Object.hasOwn(json, pathname)) return route.fulfill({ json: json[pathname] });
    if (pathname === '/workspace.js')
      return route.fulfill({ contentType: 'text/javascript', body: workspace.script });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        body: await readFile('public' + pathname),
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
      });
    if (pathname.startsWith('/api/')) return route.fulfill({ status: 404, json: { error: '' } });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  const render = async () => {
    for (const content of workspace.styles) await page.addStyleTag({ content });
    // The bundle is large. Loading it by address is much faster than inline.
    await page.addScriptTag({ url: `${origin}/workspace.js` });
  };
  await page.goto(origin);
  await render();

  return {
    page,
    dialogs,
    hooks,
    errors,
    get closed() {
      return closed;
    },
    requestClose: () => desktopWindow.close(),
    async reload() {
      desktopWindow.webContents.emit('did-start-navigation', {
        isMainFrame: true,
        isSameDocument: false,
      });
      await page.reload();
      await render();
    },
    // The process ends here. A held write never reaches the profile, and the system
    // takes back the file handles and locks this launch still had.
    async exit() {
      await page.close();
      if (!closed) desktopWindow.emit('closed');
      closed = true;
    },
  };
}
