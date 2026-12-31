const {
  app,
  BrowserWindow,
  Notification,
  ipcMain,
  dialog,
  Menu,
  shell,
  nativeImage,
  net,
  session,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {
  sourceRoots,
  examples: featuredExamples,
} = require('../resources/example-catalog/home-manifest.json');
const { FileGrants } = require('./file-grants.cjs');
const { RecentProjects, recentKey } = require('./recent-projects.cjs');
const { createNativeSave } = require('./native-save.cjs');
const { createNativeExport } = require('./native-export.cjs');
const { createImageExport } = require('./image-export.cjs');
const { createEnclosureExport } = require('./enclosure-export.cjs');
const { readNativeProject, acceptNativeProject, checkRecovered } = require('./native-project.cjs');
const { registerWorkspaceRecovery } = require('./workspace-recovery.cjs');
const { registerProjectDirectory } = require('./project-directory.cjs');
const { registerProjectConversations } = require('./project-conversations.cjs');
const { registerComponentModelPicker } = require('./component-model-picker.cjs');
const {
  registerSpiceModelPicker,
} = require('../plugins/spice-simulation/electron/spice-model-picker.cjs');
const { fetchModelRedirect } = require('../plugins/spice-simulation/electron/model-fetch.cjs');
const { registerPluginInstaller } = require('./plugin-installer.cjs');
const { registerAgentCliPicker } = require('./agent-cli-picker.cjs');
const { registerAgentNotifications } = require('./agent-notifications.cjs');
const { registerProjectFolder } = require('./project-folder.cjs');
const fileGrants = new FileGrants({
  lockDesignFiles: app.isPackaged || !process.env.OPENPE_DEV_URL,
});
let win,
  service,
  history,
  updates,
  dirty = false,
  closePending = null,
  installingUpdate = false,
  closeApproved = false;
const inTest = process.env.OPENPE_TEST === '1';
// Set the application data root before Electron applies the product display name.
app.setPath('userData', process.env.OPENPE_DATA_DIR || path.join(app.getPath('appData'), 'OpenPE'));
app.setName('OpenPE');
// An absent Chromium language pack can select another installed system
// language. Resolve the first preference to a shipped resource before ready.
function packagedLanguage(preference) {
  try {
    const locale = new Intl.Locale(preference.split(/[.@]/, 1)[0].replaceAll('_', '-'));
    if (locale.language === 'zh') return locale.maximize().script === 'Hant' ? 'zh-TW' : 'zh-CN';
    if (locale.language === 'en' && locale.region === 'GB') return 'en-GB';
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return 'en-US';
}
if (app.isPackaged) {
  const requested = app.commandLine.getSwitchValue('lang');
  const language = packagedLanguage(requested || app.getPreferredSystemLanguages()[0] || 'en-US');
  if (requested) app.commandLine.removeSwitch('lang');
  app.commandLine.appendSwitch('lang', language);
}
function desktopWindowChrome() {
  if (process.platform === 'win32' || process.platform === 'linux')
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#202020', symbolColor: '#fafafa', height: 30 },
    };
  if (process.platform === 'darwin')
    return {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 12, y: 8 },
    };
  throw new Error(`Unsupported desktop platform ${process.platform}.`);
}

// The startup hint and checked searches share one gate per store.
// A hint sends no query or cookie and does not prove a socket is still open.
function prepareCatalogConnections(...origins) {
  let lastHint = -Infinity;
  return () => {
    const now = performance.now();
    if (now - lastHint < 30_000 || !net.isOnline()) return;
    lastHint = now;
    for (const url of origins) {
      try {
        session.defaultSession.preconnect({ url, numSockets: 1 });
      } catch {
        // A failed hint must not prevent a later search from trying again.
        lastHint = -Infinity;
      }
    }
  };
}

function installDesktopMenu() {
  if (process.platform === 'win32' || process.platform === 'linux') {
    Menu.setApplicationMenu(null);
    return;
  }
  if (process.platform !== 'darwin')
    throw new Error(`Unsupported desktop platform ${process.platform}.`);
  // Edit roles keep text-field editing. Renderer command shortcuts use the same
  // keys when the event reaches the page; Quit uses the window close review.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ]),
  );
}
function trusted(event) {
  if (event.sender !== win?.webContents || event.senderFrame !== win.webContents.mainFrame)
    throw new Error('Unauthorized window.');
}
// Service modules load while Electron initializes. The ready handler awaits
// this promise, so an import failure still fails desktop startup.
const serviceModules = Promise.all([
  import('../server/index.mjs'),
  import('../server/atomic-write.mjs'),
  import('../server/project/model-files.mjs'),
  import('../server/example-models.mjs'),
  import('../server/project/spice-files.mjs'),
  import('../server/project/thermal-files.mjs'),
  import('../server/project/power-files.mjs'),
  import('../server/project-history.mjs'),
  import('../server/example-projects.mjs'),
  import('../server/example-footprints.mjs'),
  import('../server/generated/project-format.mjs'),
  import('../server/assembly/enclosure-step.mjs'),
  import('../server/generated/manufacturing-format.mjs'),
  import('../server/generated/sexpr-format.mjs'),
]);
app.whenReady().then(async () => {
  // Match the Start Menu shortcut installed by the Windows package.
  if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('ai.openpe.desktop');
  const [
    { startServer, sessionTitle },
    { atomicWrite },
    {
      readProjectModelFile,
      writeProjectModelFile,
      prepareProjectModelFiles,
      prepareBoundModelFiles,
      readCachedModelLibrary,
    },
    { createSimulationModelStore },
    { createProjectSpiceStore },
    { createProjectThermalStore },
    { createProjectPowerStore },
    { ProjectHistory },
    { ExampleProjects },
    { prepareExampleFootprints },
    { parseProject, serializeNativeProject, projectFromNativeFiles, projectNativeFiles },
    { createEnclosureStep },
    { exportProjectFile, projectExportFormats },
    { deferSExprParser },
  ] = await serviceModules;
  deferSExprParser(() => {
    const root = app.isPackaged ? 'out' : 'public';
    const file = path.join(__dirname, '..', root, 'openpe-kernel.wasm');
    return new WebAssembly.Module(require('node:fs').readFileSync(file));
  });
  const modelFetcher = (url, options) =>
    net.fetch(url, { ...options, credentials: 'omit', cache: 'no-store' });
  const spiceModelFetcher = (url, options) =>
    options?.redirect === 'manual'
      ? fetchModelRedirect(net, url, options.signal)
      : modelFetcher(url, options);
  const examplesRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'examples-native')
    : path.join(__dirname, '..', sourceRoots.examples);
  const modelStore = createSimulationModelStore(
    app.getPath('userData'),
    spiceModelFetcher,
    examplesRoot,
  );
  history = new ProjectHistory(app.getPath('userData'), fileGrants);
  const cadResources = app.isPackaged ? process.resourcesPath : undefined;
  const exampleProjects = new ExampleProjects(examplesRoot, fileGrants, history, cadResources);
  const recentProjects = new RecentProjects(
    app.getPath('userData'),
    atomicWrite,
    featuredExamples
      .filter((entry) => entry.shortcut)
      .map((entry) => ({
        ...entry,
        file: path.join(examplesRoot, entry.directory, `${entry.file}.kicad_pro`),
      })),
  );
  const prepareHq = prepareCatalogConnections(
    'https://www.hqonline.com', 'https://library.nextpcb.com', 'https://file.eda.cn',
  );
  const prepareJlc = prepareCatalogConnections(
    'https://jlcpcb.com', 'https://easyeda.com', 'https://modules.easyeda.com',
  );
  // Only a checked store search can warm its dedicated PDF host. Never
  // pass a vendor-provided document path or signed URL to preconnect.
  const prepareHqPdf = prepareCatalogConnections('https://file.elecfans.com');
  const prepareJlcPdf = prepareCatalogConnections('https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com');
  const catalogConnections = {
    NextPCB() {
      prepareHq();
      prepareHqPdf();
    },
    JLCPCB() {
      prepareJlc();
      prepareJlcPdf();
    },
  };
  service = await startServer({
    dataDir: app.getPath('userData'),
    staticDir: path.join(__dirname, '../out'),
    devOrigin: process.env.OPENPE_DEV_URL,
    libraryRoot: app.isPackaged ? path.join(process.resourcesPath, 'kicad', '10.0.0') : undefined,
    packedLibraries: app.isPackaged,
    simulationRoot: app.isPackaged
      ? path.join(process.resourcesPath, 'ngspice', '47', 'Spice64')
      : undefined,
    thermalRoot: app.isPackaged ? process.resourcesPath : undefined,
    powerSimulationRoot: app.isPackaged ? process.resourcesPath : undefined,
    // Vendor resources follow the desktop's system proxy instead of Node's direct HTTP stack.
    simulationModelFetcher: spiceModelFetcher,
    datasheetFetcher: modelFetcher,
    nextpcbFetcher: modelFetcher,
    jlcpcbFetcher: modelFetcher,
    catalogConnections,
    priceFetcher: modelFetcher,
    libraryModelFetcher: modelFetcher,
    datasheetRoots: { examples: examplesRoot },
    simulationProjectRoot: examplesRoot,
    componentModelFiles: { resolve: (id) => fileGrants.location(id) },
    simulationModelFiles: {
      location: (fileId) => fileGrants.get(fileId),
      read: (fileId, model) => readProjectModelFile(fileGrants.get(fileId), model),
      write: (fileId, model, bytes) => writeProjectModelFile(fileGrants.get(fileId), model, bytes),
    },
    simulationResultFiles: {
      forProject: (fileId) =>
        fileGrants.get(fileId) ? createProjectSpiceStore(() => fileGrants.get(fileId)) : null,
    },
    thermalResultFiles: {
      forProject: (fileId) =>
        fileGrants.get(fileId) ? createProjectThermalStore(() => fileGrants.get(fileId)) : null,
    },
    powerResultFiles: {
      forProject: (fileId) =>
        fileGrants.get(fileId) ? createProjectPowerStore(() => fileGrants.get(fileId)) : null,
    },
  });
  win = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1100,
    minHeight: 740,
    title: 'OpenPE · Electrical Engineering Studio',
    icon: path.join(
      __dirname,
      app.isPackaged ? '../out/brand/openpe-window.ico' : '../public/brand/openpe-window.ico',
    ),
    ...desktopWindowChrome(),
    backgroundColor: '#ffffff',
    show: !inTest,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !inTest,
    },
  });
  installDesktopMenu();
  let rawMode = false;
  let nativeRequests = 0;
  let rawPicker = false;
  let rawEpoch = 0;
  let rendererOrigin = 0;
  const packagedDesktop = app.isPackaged && !inTest && !process.env.OPENPE_DEV_URL;
  let updateNotice =
    packagedDesktop && process.argv.includes('--updated') ? app.getVersion() : null;
  const workbenchIpc = {
    handle(channel, handler) {
      ipcMain.handle(channel, async (event, ...args) => {
        trusted(event);
        if (rawMode) throw new Error('This action is unavailable in Direct Mode.');
        if (installingUpdate) throw new Error('OpenPE is preparing to restart.');
        ++nativeRequests;
        try {
          return await handler(event, ...args);
        } finally {
          --nativeRequests;
        }
      });
    },
  };
  ipcMain.handle('openpe:connection', (event) => {
    trusted(event);
    return { base: service.base, token: service.token };
  });
  ipcMain.handle('openpe:update-status', (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error('The update status accepts no arguments.');
    return updates?.status() ?? null;
  });
  ipcMain.handle('openpe:update-notice', (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error('The update notice accepts no arguments.');
    return updateNotice;
  });
  ipcMain.handle('openpe:dismiss-update-notice', (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error('Dismissing the update notice accepts no arguments.');
    updateNotice = null;
  });
  ipcMain.handle('openpe:open-update-release-notes', (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error('Opening release notes accepts no arguments.');
    if (updateNotice) {
      const version = encodeURIComponent(updateNotice);
      return shell.openExternal(
        `https://github.com/Open-Power-Electronics/OpenPE/releases/tag/v${version}`,
      );
    }
  });
  ipcMain.handle('openpe:start-update', async (event, ...args) => {
    trusted(event);
    if (args.length) throw new Error('Starting the update accepts no arguments.');
    if (!updates) throw new Error('No OpenPE update is available.');
    const origin = rendererOrigin;
    await updates.start(() => {
      if (origin !== rendererOrigin) return false;
      trusted(event);
      return requestUpdateRestart();
    });
  });
  ipcMain.handle('openpe:set-raw-kicad-mode', (event, value) => {
    trusted(event);
    if (typeof value !== 'boolean') throw new Error('Invalid Direct Mode.');
    if (value === rawMode) return;
    if (nativeRequests || rawPicker || (value && closePending))
      throw new Error(
        'Wait for the current native file operation to finish before switching modes.',
      );
    service.setRawKiCadMode(value);
    notifications.clear();
    rawMode = value;
    ++rawEpoch;
  });
  ipcMain.handle('openpe:choose-raw-kicad-files', async (event) => {
    trusted(event);
    if (!rawMode || rawPicker) throw new Error('The Direct Mode file picker is unavailable.');
    const epoch = rawEpoch;
    rawPicker = true;
    try {
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose files for Direct Mode',
        buttonLabel: 'Choose files',
        filters: [{ name: 'KiCad files', extensions: service.rawKiCadExtensions }],
        properties: ['openFile', 'multiSelections'],
      });
      trusted(event);
      if (epoch !== rawEpoch) throw new Error('Direct Mode changed while choosing files.');
      return result.canceled ? null : await service.selectRawKiCadFiles(result.filePaths);
    } finally {
      rawPicker = false;
    }
  });
  workbenchIpc.handle('openpe:open-library-homepage', async (event, site) => {
    trusted(event);
    if (site === 'jlceda') return shell.openExternal('https://lceda.cn/');
    if (site === 'easyeda') return shell.openExternal('https://easyeda.com/');
    throw new Error('Unknown library homepage.');
  });
  registerAgentCliPicker({
    ipcMain: workbenchIpc,
    dialog,
    authorize: trusted,
    getWindow: () => win,
    generation: () => rendererOrigin,
    service,
  });
  registerPluginInstaller({
    ipcMain: workbenchIpc,
    dialog,
    authorize: trusted,
    getWindow: () => win,
    service,
  });
  const notifications = registerAgentNotifications({
    ipcMain: workbenchIpc,
    authorize: trusted,
    win,
    Notification,
    sessionTitle,
    enabled: () => !closePending && !closeApproved && service.agentNotificationsEnabled(),
  });
  registerWorkspaceRecovery({
    ipcMain: workbenchIpc,
    authorize: trusted,
    write: (content) => {
      if (content === null) notifications.clear();
      return service.writeWorkspaceRecovery(content, notifications.capture);
    },
  });
  function openProgress(event, requestId) {
    if (requestId === undefined) return;
    if (!Number.isSafeInteger(requestId) || requestId < 1)
      throw new Error('Invalid project opening progress request.');
    const origin = rendererOrigin;
    return (progress) => {
      trusted(event);
      if (origin !== rendererOrigin) throw new Error(openChangedMessage);
      event.senderFrame.send('openpe:open-progress', requestId, progress);
    };
  }
  const projectDirectory = registerProjectDirectory({
    ipcMain: workbenchIpc,
    authorize: trusted,
    openProgress,
    grants: fileGrants,
  });
  const { projectKey } = registerProjectConversations({
    ipcMain: workbenchIpc,
    authorize: trusted,
    generation: () => rendererOrigin,
    dataDir: app.getPath('userData'),
    atomicWrite,
    grants: fileGrants,
    recentProjects,
    examplesRoot,
    // Files that changed since the last session open as if they were chosen in Recent.
    openChanged: async (file, checkOrigin) => {
      const owner = fileGrants.findOpen(file);
      if (owner && !fileGrants.isRecovered(owner)) throw new Error('They are already open.');
      const files = await readNativeProject(file, cadResources);
      const savedDigest = await checkRecovered(fileGrants, files, checkOrigin);
      const source = serializeNativeProject(files);
      const entryFile = path.join(path.dirname(file), files.entry);
      checkOrigin();
      if (fileGrants.findOpen(entryFile)) throw new Error('They are already open.');
      return {
        fileId: grantNativeFile(entryFile, files),
        source,
        filename: files.entry,
        projectKey: projectKey(entryFile),
        savedDigest,
      };
    },
  });
  registerComponentModelPicker({
    ipcMain: workbenchIpc,
    dialog,
    getWindow: () => win,
    authorize: trusted,
    grants: fileGrants,
    models: service.componentModels,
  });
  registerSpiceModelPicker({
    ipcMain: workbenchIpc,
    authorize: trusted,
    grants: fileGrants,
    dialog,
    getWindow: () => win,
    library: service.spiceModels,
    openPage: (url) => shell.openExternal(url),
    readPrepared: (file) => readCachedModelLibrary(app.getPath('userData'), file),
  });
  const projectFolder = registerProjectFolder({
    ipcMain: workbenchIpc,
    openProgress,
    dialog,
    shell,
    authorize: trusted,
    getWindow: () => win,
    grants: fileGrants,
    dataDir: app.getPath('userData'),
    atomicWrite,
    changed: () => {
      if (!win.isDestroyed()) win.webContents.send('openpe:project-folder-changed');
    },
  });
  // Save destinations come from native pickers or the fixed managed-example grant.
  let pendingFile = null;
  // Only a KiCad project can be saved where it was opened.
  const grantNativeFile = (file, files) => {
    const fileId = /\.kicad_pro$/i.test(file)
      ? fileGrants.create(file)
      : fileGrants.createImport(file);
    try {
      acceptNativeProject(fileGrants, fileId, files);
      return fileId;
    } catch (error) {
      fileGrants.release(fileId, true);
      throw error;
    }
  };
  let latestOpenId = 0;
  const openChangedMessage = 'The file opening request changed. Open the intended project again.';
  const rememberRecent = async (file, renamedFrom) => {
    await recentProjects.remember(file, renamedFrom);
    if (!win.isDestroyed()) win.webContents.send('openpe:recent-changed');
  };
  // Reserve the one staging slot at request time. A slow picker, Recent
  // lookup or read must never displace a newer selection.
  const beginOpen = (event) => {
    pendingFile = null;
    const openId = ++latestOpenId;
    const origin = rendererOrigin;
    const checkOrigin = () => {
      trusted(event);
      if (origin !== rendererOrigin || openId !== latestOpenId) throw new Error(openChangedMessage);
    };
    return { openId, checkOrigin };
  };
  const openNativeFile = async (file, { openId, checkOrigin }, report) => {
    checkOrigin();
    const existing = fileGrants.findOpen(file);
    // A recovered project may have been changed elsewhere, so its files are read first.
    if (existing && !fileGrants.isRecovered(existing)) {
      await rememberRecent(fileGrants.location(existing));
      checkOrigin();
      // Closing can release the editor while Recent is being written.
      if (fileGrants.findOpen(file) === existing) return { fileId: existing };
    }
    const reportProgress = (stage, target, progress) => {
      if (!report) return;
      checkOrigin();
      report({
        stage,
        name: path.basename(target).slice(0, 240),
        ...(progress && { progress }),
      });
    };
    reportProgress('reading', file);
    const files = await readNativeProject(file, cadResources, undefined, {
      onProgress: report && ((progress) => reportProgress('reading', file, progress)),
    });
    const savedDigest = await checkRecovered(fileGrants, files, checkOrigin);
    reportProgress('validating', files.entry);
    const source = serializeNativeProject(files);
    const entryFile = path.join(path.dirname(file), files.entry);
    checkOrigin();
    const openProject = fileGrants.findOpen(entryFile);
    if (openProject) {
      await rememberRecent(fileGrants.location(openProject));
      checkOrigin();
      if (fileGrants.findOpen(entryFile) === openProject) return { fileId: openProject };
    }
    pendingFile = {
      openId,
      source: entryFile,
      files,
    };
    return {
      source,
      name: files.entry,
      native: true,
      openId: pendingFile.openId,
      projectKey: projectKey(entryFile),
      savedDigest,
    };
  };
  workbenchIpc.handle('openpe:open', async (event, progressRequestId, format) => {
    trusted(event);
    if (format !== undefined && format !== 'altium') throw new Error('Invalid import format.');
    const report = openProgress(event, progressRequestId);
    const request = beginOpen(event);
    const ad = {
      name: 'Altium Designer project or documents',
      extensions: ['PrjPcb', 'SchDoc', 'PcbDoc'],
    };
    const native = {
      name: 'KiCad Projects and PCB Layouts',
      extensions: ['kicad_pro', 'kicad_pcb'],
    };
    const result = await dialog.showOpenDialog(win, {
      title: format
        ? 'Import Altium Designer project or select sheets and one board'
        : 'Open KiCad or import Altium Designer (AD)',
      buttonLabel: format ? 'Import' : 'Open',
      filters: format
        ? [ad]
        : [
            {
              name: 'KiCad and Altium Designer',
              extensions: [...native.extensions, ...ad.extensions],
            },
            ad,
            native,
          ],
      properties: ['openFile', 'multiSelections'],
    });
    request.checkOrigin();
    if (result.canceled) return null;
    const selected = result.filePaths;
    if (!format && !selected.some((file) => /\.(?:prjpcb|schdoc|pcbdoc)$/i.test(file))) {
      if (selected.length !== 1) throw new Error('Choose a single KiCad project or board.');
      return openNativeFile(selected[0], request, report);
    }
    const { prepareAltium, summary, publishAltium } = require('./altium/import.cjs');
    report?.({ stage: 'reading', name: path.basename(selected[0]).slice(0, 240) });
    const imported = await prepareAltium(selected);
    request.checkOrigin();
    serializeNativeProject(imported.bundle);
    const decision = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Import Altium Designer',
      message: 'Import ' + imported.bundle.entry + ' as an editable copy?',
      detail: summary(imported),
      buttons: ['Choose folder…', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    });
    request.checkOrigin();
    if (decision.response !== 0) return null;
    const destination = await dialog.showOpenDialog(win, {
      title: 'Choose a parent folder for the new KiCad project',
      buttonLabel: 'Import here',
      properties: ['openDirectory', 'createDirectory'],
    });
    request.checkOrigin();
    if (destination.canceled) return null;
    const entry = await publishAltium(destination.filePaths[0], imported, request.checkOrigin);
    request.checkOrigin();
    return openNativeFile(entry, request, report);
  });
  workbenchIpc.handle('openpe:open-recent', async (event, id, progressRequestId) => {
    trusted(event);
    const report = openProgress(event, progressRequestId);
    const request = beginOpen(event);
    const file = await recentProjects.resolve(id);
    return openNativeFile(file, request, report);
  });
  workbenchIpc.handle('openpe:list-recent', async (event) => {
    trusted(event);
    const result = await recentProjects.list();
    try {
      result.starred = await recentProjects.listStarred();
    } catch (error) {
      result.starred = { entries: [], examples: [] };
      result.warnings.push(`Could not read starred projects: ${error.message}`);
    }
    trusted(event);
    return result;
  });
  workbenchIpc.handle('openpe:star-project', async (event, id, starred) => {
    trusted(event);
    await recentProjects.setStarred(id, starred, exampleProjects.catalog);
    trusted(event);
    win.webContents.send('openpe:recent-changed');
  });
  workbenchIpc.handle('openpe:remove-recent', async (event, id) => {
    trusted(event);
    await recentProjects.remove(id);
    trusted(event);
    win.webContents.send('openpe:recent-changed');
  });
  workbenchIpc.handle('openpe:pin-recent', async (event, id, pinned) => {
    trusted(event);
    await recentProjects.setPinned(id, pinned);
    trusted(event);
    win.webContents.send('openpe:recent-changed');
  });
  let projectPreviewQueue = Promise.resolve();
  const projectPreviews = new Map();
  function previewProject(event, id, resolve) {
    const origin = rendererOrigin;
    const key = `${origin}:${id}`;
    if (projectPreviews.has(key)) return projectPreviews.get(key);
    if (projectPreviews.size >= 32) throw new Error('Project previews are busy. Retry shortly.');
    const authorize = () => {
      trusted(event);
      if (origin !== rendererOrigin) throw new Error('The preview request changed.');
    };
    const preview = projectPreviewQueue.then(async () => {
      authorize();
      const file = await resolve();
      authorize();
      const owner = fileGrants.findOpen(file);
      const bundle = await readNativeProject(file, cadResources, owner && fileGrants.locks(owner));
      const project = projectFromNativeFiles(bundle);
      const circuit = project.schematic;
      if (Buffer.byteLength(JSON.stringify(circuit), 'utf8') > 8_000_000)
        throw new Error('The project preview exceeds 8 MB.');
      if ((await resolve()) !== file)
        throw new Error('The project location changed. Refresh the preview.');
      authorize();
      return circuit;
    });
    projectPreviews.set(key, preview);
    projectPreviewQueue = preview.catch(() => {}).finally(() => projectPreviews.delete(key));
    return preview;
  }
  workbenchIpc.handle('openpe:preview-recent', (event, id) => {
    trusted(event);
    if (typeof id !== 'string' || !/^recent:[a-f0-9]{64}$/.test(id))
      throw new Error('Unknown recent project.');
    return previewProject(event, id, () => recentProjects.resolve(id));
  });
  workbenchIpc.handle('openpe:preview-example', (event, id) => {
    trusted(event);
    if (typeof id !== 'string' || !/^local-[a-f0-9]{64}$/.test(id))
      throw new Error('Unknown example project.');
    return previewProject(event, id, () => exampleProjects.resolvePreview(id));
  });
  workbenchIpc.handle('openpe:accept-open', async (event, openId) => {
    trusted(event);
    if (!pendingFile) throw new Error('No validated file is waiting to open.');
    if (openId !== pendingFile.openId) throw new Error(openChangedMessage);
    if (fileGrants.findOpen(pendingFile.source)) {
      pendingFile = null;
      throw new Error(openChangedMessage);
    }
    const { source: file, files } = pendingFile;
    pendingFile = null;
    const fileId = grantNativeFile(file, files);
    await rememberRecent(file);
    trusted(event);
    return fileId;
  });
  workbenchIpc.handle('openpe:new', (event) => {
    trusted(event);
    return fileGrants.create();
  });
  workbenchIpc.handle('openpe:open-default-example', async (event, key, progressRequestId, prepare) => {
    trusted(event);
    if (prepare !== undefined && (prepare !== true || progressRequestId === undefined))
      throw new Error('Invalid example snapshot request.');
    const onProgress = openProgress(event, progressRequestId);
    const origin = rendererOrigin;
    const checkOrigin = () => {
      trusted(event);
      if (origin !== rendererOrigin) throw new Error(openChangedMessage);
    };
    const onSnapshot = prepare
      ? (source) => {
          checkOrigin();
          event.senderFrame.send('openpe:example-snapshot', progressRequestId, source);
        }
      : undefined;
    const opened = await exampleProjects.openDefault(key, {
      generation: origin, checkOrigin, onProgress, onSnapshot,
    });
    checkOrigin();
    const file = fileGrants.location(opened.fileId);
    await rememberRecent(file);
    checkOrigin();
    return { ...opened, projectKey: projectKey(file) };
  });
  workbenchIpc.handle('openpe:list-examples', async (event) => {
    trusted(event);
    const result = await exampleProjects.list();
    trusted(event);
    return {
      ...result,
      entries: result.entries.map((entry) => {
        const { directory, filename } = exampleProjects.catalog.get(`example:${entry.id}`);
        return { ...entry, recentId: recentKey(path.join(examplesRoot, directory, filename)) };
      }),
    };
  });
  workbenchIpc.handle('openpe:release-file', (event, fileId) => {
    trusted(event);
    try {
      fileGrants.release(fileId);
    } catch (error) {
      // No editor uses this grant any more. Keeping it would block its files until a restart.
      fileGrants.release(fileId, true);
      throw error;
    } finally {
      service.spiceModels.release(fileId);
      projectDirectory.release(fileId);
    }
  });
  workbenchIpc.handle('openpe:reveal-file', async (event, fileId) => {
    trusted(event);
    const file = fileGrants.location(fileId);
    if (!file) return { status: 'needs-save' };
    try {
      await fs.access(file);
    } catch {
      throw new Error('The project file is no longer accessible. Save it again or reopen it.');
    }
    // Recheck after the filesystem await: a close, reload or Save as may revoke/change it.
    if (fileGrants.location(fileId) !== file)
      throw new Error('The project location changed. Try again.');
    if (fileGrants.isLocalExample(fileId)) {
      const error = await shell.openPath(path.dirname(file));
      if (error) throw new Error('Could not open the example folder. Check that it is accessible.');
    } else shell.showItemInFolder(file);
    return { status: 'revealed' };
  });
  ipcMain.handle('openpe:dirty', (event, value) => {
    trusted(event);
    dirty = Boolean(value);
  });
  workbenchIpc.handle('openpe:history-list', (event, { fileId, offset }) => {
    trusted(event);
    return history.list(fileId, offset);
  });
  workbenchIpc.handle('openpe:history-read', (event, { fileId, id }) => {
    trusted(event);
    return history.read(fileId, id);
  });
  workbenchIpc.handle('openpe:history-create', (event, request) => {
    trusted(event);
    const { fileId, source, message, ...extra } = request;
    if (Object.keys(extra).length) throw new Error('Invalid version history request.');
    return history.create(fileId, source, message);
  });
  function requestUpdateRestart() {
    if (
      win.isDestroyed() ||
      closePending ||
      closeApproved ||
      nativeRequests ||
      rawPicker ||
      rawMode
    )
      return false;
    closePending = 'update';
    try {
      win.webContents.send('openpe:close-requested', 'update');
    } catch (error) {
      closePending = null;
      throw error;
    }
    return true;
  }
  ipcMain.handle('openpe:resolve-close', async (event, allow) => {
    trusted(event);
    if (typeof allow !== 'boolean') throw new Error('Invalid window close decision.');
    // A renderer response only completes a close already requested by the host.
    if (!closePending || installingUpdate) return;
    if (!allow) {
      const update = closePending === 'update';
      closePending = null;
      if (update) updates?.deferRestart();
      return;
    }
    if (closePending === 'update') {
      if (nativeRequests || rawPicker)
        throw new Error('Wait for the native file operation to finish before restarting.');
      installingUpdate = true;
      try {
        await updates.install();
      } finally {
        installingUpdate = false;
      }
    }
    closePending = null;
    closeApproved = true;
    win.close();
  });
  const nativeSave = createNativeSave({
    parseProject,
    projectNativeFiles,
    resourceRoot: cadResources,
    fileGrants,
    exampleRoots: [examplesRoot],
    showSaveDialog: (options) => dialog.showSaveDialog(win, options),
    prepareModelSources: (project, bundle, file, sourceFile) =>
      prepareBoundModelFiles(project, bundle, file, sourceFile, app.getPath('userData')),
    prepareProjectFiles: async (project, file, sourceFile) => {
      await prepareExampleFootprints(project, file, app.isPackaged);
      await service.componentModels.prepare(project, file, sourceFile);
      await prepareProjectModelFiles(
        project,
        file,
        sourceFile,
        modelStore,
        new AbortController().signal,
      );
    },
    atomicWrite,
  });
  workbenchIpc.handle('openpe:save', async (event, options) => {
    trusted(event);
    const saved = await projectFolder.carry(options?.fileId, () => nativeSave(options));
    trusted(event);
    if (!saved) return null;
    const { renamedFrom, ...result } = saved;
    await rememberRecent(saved.path, renamedFrom);
    trusted(event);
    return { ...result, projectKey: projectKey(saved.path) };
  });
  const nativeExport = createNativeExport({
    parseProject,
    exportProjectFile,
    projectExportFormats,
    fileGrants,
    atomicWrite,
    showSaveDialog: (options) => dialog.showSaveDialog(win, options),
  });
  workbenchIpc.handle('openpe:export', async (event, options) => {
    trusted(event);
    return nativeExport(options, () => trusted(event));
  });
  const imageExport = createImageExport({
    atomicWrite,
    nativeImage,
    showSaveDialog: (options) => dialog.showSaveDialog(win, options),
  });
  workbenchIpc.handle('openpe:export-image', async (event, options) => {
    trusted(event);
    return imageExport(options);
  });
  const enclosureExport = createEnclosureExport({
    parseProject,
    atomicWrite,
    createStep: (project) =>
      createEnclosureStep(project, undefined, app.isPackaged ? process.resourcesPath : undefined),
    showSaveDialog: (options) => dialog.showSaveDialog(win, options),
  });
  workbenchIpc.handle('openpe:export-enclosure', async (event, options) => {
    trusted(event);
    return enclosureExport(options, () => trusted(event));
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const url = process.env.OPENPE_DEV_URL || service.base;
  win.webContents.on('will-navigate', (event, target) => {
    if (installingUpdate || new URL(target).origin !== new URL(url).origin) event.preventDefault();
  });
  win.on('close', (event) => {
    if (!closeApproved && (dirty || closePending)) {
      event.preventDefault();
      if (!closePending) {
        closePending = 'window';
        win.webContents.send('openpe:close-requested');
      }
    }
  });
  function revokeFiles() {
    ++rendererOrigin;
    notifications.clear();
    pendingFile = null;
    service.spiceModels.cancel();
    fileGrants.clear();
    projectDirectory.clear();
    projectFolder.clear();
  }
  win.on('closed', revokeFiles);
  win.webContents.on('render-process-gone', revokeFiles);
  win.webContents.on('did-start-navigation', (details) => {
    // Loading activity can belong to a subframe or same-document navigation.
    // Revoke grants only when the renderer document itself is being replaced.
    if (!details.isMainFrame || details.isSameDocument) return;
    service.resetAgentSessions();
    if (rawMode) {
      service.setRawKiCadMode(false);
      rawMode = false;
      ++rawEpoch;
    }
    if (!installingUpdate) {
      const update = closePending === 'update';
      closePending = null;
      if (update) updates?.deferRestart();
    }
    revokeFiles();
  });
  await win.loadURL(url);
  if (!inTest && !process.env.OPENPE_DEV_URL && !win.isDestroyed()) {
    const warmup = setTimeout(() => {
      if (win.isDestroyed() || closeApproved) return;
      prepareHq();
      prepareJlc();
    }, 0);
    warmup.unref();
    win.once('closed', () => clearTimeout(warmup));
  }
  if (packagedDesktop && !win.isDestroyed()) {
    setImmediate(async () => {
      try {
        if (win.isDestroyed()) return;
        // NSIS relaunches through the Windows shell, which may lack a process-local override.
        if (process.platform === 'win32' && process.env.OPENPE_DATA_DIR) return;
        const { resolveUpdateInstaller } = require('./desktop-update-install.cjs');
        const installedVersion = app.getVersion();
        const installer = await resolveUpdateInstaller({
          platform: process.platform,
          arch: process.arch,
          execPath: process.execPath,
          installedVersion,
          appImage: process.env.APPIMAGE,
          appDir: process.env.APPDIR,
          relaunch: (options) => app.relaunch(options),
        });
        if (!installer || win.isDestroyed()) return;
        const { createDesktopUpdate } = require('./desktop-update.cjs');
        updates = createDesktopUpdate({
          installedVersion,
          installer,
          fetcher: (url, options) => net.fetch(url, options),
          onChange: (update) => {
            if (!win.isDestroyed()) win.webContents.send('openpe:update-changed', update);
          },
        });
        await updates.check();
      } catch {
        // Startup and the workspace remain usable if the update check fails.
      }
    }).unref();
  }
});
// One window owns the service, grants and history. The traffic-light close and
// Command+Q both reach this window's close review; the last window then quits
// so a windowless process is not left running.
app.on('window-all-closed', () => app.quit());
let shuttingDown = false;
let shutdownComplete = false;
app.on('will-quit', (event) => {
  if (shutdownComplete) return;
  if (shuttingDown) {
    event.preventDefault();
    return;
  }
  updates?.close();
  history?.close();
  const cleanup = service?.close();
  if (!cleanup) return;
  event.preventDefault();
  shuttingDown = true;
  void cleanup.then(() => {
    // An idle service may resolve in the very same will-quit event.
    // Retry on a fresh tick after Electron has processed preventDefault.
    setImmediate(() => {
      shutdownComplete = true;
      app.quit();
    });
  });
});
