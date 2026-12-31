const { contextBridge, ipcRenderer } = require('electron');
const maxRecoveryCharacters = 96 * 1024 * 1024;
let nextOpenProgressRequest = 0;
function invokeOpening(channel, args, onProgress, format, onSnapshot) {
  if (onProgress === undefined && onSnapshot === undefined)
    return format
      ? ipcRenderer.invoke(channel, ...args, undefined, format)
      : ipcRenderer.invoke(channel, ...args);
  if (onProgress !== undefined && typeof onProgress !== 'function')
    throw new TypeError('Invalid opening progress callback.');
  if (onSnapshot !== undefined && typeof onSnapshot !== 'function')
    throw new TypeError('Invalid example snapshot callback.');
  const requestId = ++nextOpenProgressRequest;
  const listener = (_event, reportedId, progress) => {
    if (reportedId === requestId) onProgress(progress);
  };
  const snapshot = (_event, reportedId, source) => {
    if (reportedId === requestId) onSnapshot(source);
  };
  if (onProgress) ipcRenderer.on('openpe:open-progress', listener);
  if (onSnapshot) ipcRenderer.on('openpe:example-snapshot', snapshot);
  return ipcRenderer
    .invoke(channel, ...args, requestId, ...(format ? [format] : []), ...(onSnapshot ? [true] : []))
    .finally(() => {
      if (onProgress) ipcRenderer.removeListener('openpe:open-progress', listener);
      if (onSnapshot) ipcRenderer.removeListener('openpe:example-snapshot', snapshot);
    });
}
function desktopChrome() {
  if (process.platform === 'win32' || process.platform === 'linux')
    return { titleBarOverlay: true, titleBarInset: false };
  if (process.platform === 'darwin') return { titleBarOverlay: true, titleBarInset: true };
  throw new Error(`Unsupported desktop platform ${process.platform}.`);
}
const chrome = desktopChrome();
contextBridge.exposeInMainWorld('openpe', {
  titleBarOverlay: chrome.titleBarOverlay,
  titleBarInset: chrome.titleBarInset,
  installPlugin: () => ipcRenderer.invoke('openpe:install-plugin'),
  configureAgentCli: (provider, action) =>
    ipcRenderer.invoke('openpe:configure-agent-cli', provider, action),
  connection: () => ipcRenderer.invoke('openpe:connection'),
  agentNotificationStatus: () => ipcRenderer.invoke('openpe:agent-notification-status'),
  setPresentedAgentSession: (id) => ipcRenderer.invoke('openpe:presented-agent-session', id),
  notifyAgentTurn: (id, state) => ipcRenderer.invoke('openpe:notify-agent-turn', id, state),
  onAgentNotification: (callback) => {
    const listener = (_event, id) => callback(id);
    ipcRenderer.on('openpe:agent-notification', listener);
    return () => ipcRenderer.removeListener('openpe:agent-notification', listener);
  },
  updateStatus: () => ipcRenderer.invoke('openpe:update-status'),
  updateNotice: () => ipcRenderer.invoke('openpe:update-notice'),
  dismissUpdateNotice: () => ipcRenderer.invoke('openpe:dismiss-update-notice'),
  openUpdateReleaseNotes: () => ipcRenderer.invoke('openpe:open-update-release-notes'),
  startUpdate: () => ipcRenderer.invoke('openpe:start-update'),
  onUpdateChanged: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('openpe:update-changed', listener);
    return () => ipcRenderer.removeListener('openpe:update-changed', listener);
  },
  setRawKiCadMode: (value) => ipcRenderer.invoke('openpe:set-raw-kicad-mode', value),
  chooseRawKiCadFiles: () => ipcRenderer.invoke('openpe:choose-raw-kicad-files'),
  openLibraryHomepage: (site) => ipcRenderer.invoke('openpe:open-library-homepage', site),
  writeWorkspaceRecovery: (content) => {
    if (content !== null && (typeof content !== 'string' || content.length > maxRecoveryCharacters))
      return Promise.reject(new Error('Invalid encoded recovery data.'));
    return ipcRenderer.invoke('openpe:workspace-recovery-write', content);
  },
  open: (onProgress, format) => {
    if (format !== undefined && format !== 'altium') throw new TypeError('Invalid import format.');
    return invokeOpening('openpe:open', [], onProgress, format);
  },
  openRecent: (id, onProgress) => invokeOpening('openpe:open-recent', [id], onProgress),
  listRecent: () => ipcRenderer.invoke('openpe:list-recent'),
  removeRecent: (id) => ipcRenderer.invoke('openpe:remove-recent', id),
  pinRecent: (id, pinned) => ipcRenderer.invoke('openpe:pin-recent', id, pinned),
  starProject: (id, starred) => ipcRenderer.invoke('openpe:star-project', id, starred),
  previewRecent: (id) => ipcRenderer.invoke('openpe:preview-recent', id),
  onRecentChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('openpe:recent-changed', listener);
    return () => ipcRenderer.removeListener('openpe:recent-changed', listener);
  },
  acceptOpen: (openId) => ipcRenderer.invoke('openpe:accept-open', openId),
  newFile: () => ipcRenderer.invoke('openpe:new'),
  openDefaultExample: (key, onProgress, onSnapshot) =>
    invokeOpening('openpe:open-default-example', [key], onProgress, undefined, onSnapshot),
  listExamples: () => ipcRenderer.invoke('openpe:list-examples'),
  previewExample: (id) => ipcRenderer.invoke('openpe:preview-example', id),
  releaseFile: (fileId) => ipcRenderer.invoke('openpe:release-file', fileId),
  revealFile: (fileId) => ipcRenderer.invoke('openpe:reveal-file', fileId),
  projectDirectory: (fileId) => ipcRenderer.invoke('openpe:project-directory', fileId),
  chooseComponentModel: (fileId) => ipcRenderer.invoke('openpe:choose-component-model', fileId),
  listSpiceModels: (fileId) => ipcRenderer.invoke('openpe:list-spice-models', fileId),
  openSpiceModelPage: (fileId, options) =>
    ipcRenderer.invoke('openpe:open-spice-model-page', fileId, options),
  importSpiceModel: (fileId) => ipcRenderer.invoke('openpe:import-spice-model', fileId),
  chooseSpiceModel: (fileId, currentLibrary) =>
    ipcRenderer.invoke('openpe:choose-spice-model', fileId, currentLibrary),
  inspectSpiceModel: (fileId, library) =>
    ipcRenderer.invoke('openpe:inspect-spice-model', fileId, library),
  projectFilePreview: (options) => ipcRenderer.invoke('openpe:project-file-preview', options),
  projectFilePdf: (options, onProgress) =>
    invokeOpening('openpe:project-file-pdf', [options], onProgress),
  projectFileWrite: (options) => ipcRenderer.invoke('openpe:project-file-write', options),
  setDirty: (value) => ipcRenderer.invoke('openpe:dirty', value),
  onCloseRequested: (callback) => {
    const listener = (_event, reason) => {
      if (reason === 'update') callback(reason);
      else callback();
    };
    ipcRenderer.on('openpe:close-requested', listener);
    return () => ipcRenderer.removeListener('openpe:close-requested', listener);
  },
  resolveClose: (allow) => ipcRenderer.invoke('openpe:resolve-close', allow),
  save: (options) => ipcRenderer.invoke('openpe:save', options),
  historyList: (options) => ipcRenderer.invoke('openpe:history-list', options),
  historyRead: (options) => ipcRenderer.invoke('openpe:history-read', options),
  historyCreate: (options) => ipcRenderer.invoke('openpe:history-create', options),
  exportProject: (options) => ipcRenderer.invoke('openpe:export', options),
  exportImage: (options) => ipcRenderer.invoke('openpe:export-image', options),
  exportEnclosure: (options) => ipcRenderer.invoke('openpe:export-enclosure', options),
  recoverFile: (projectKey, savedDigest, unsaved) =>
    ipcRenderer.invoke('openpe:recover-file', projectKey, savedDigest, unsaved),
  openConversations: (projectKey, fileId) =>
    ipcRenderer.invoke('openpe:open-conversations', projectKey, fileId),
  // The host checks the size. Its message tells the user how to close the project.
  keepConversations: (projectKey, fileId, content) =>
    ipcRenderer.invoke('openpe:keep-conversations', projectKey, fileId, content),
  settleConversations: (fileIds) => ipcRenderer.invoke('openpe:settle-conversations', fileIds),
  projectFolder: (fileId) => ipcRenderer.invoke('openpe:project-folder', fileId),
  chooseProjectFolder: (fileId) => ipcRenderer.invoke('openpe:choose-project-folder', fileId),
  showProjectFolder: (fileId) => ipcRenderer.invoke('openpe:show-project-folder', fileId),
  clearProjectFolder: (fileId) => ipcRenderer.invoke('openpe:clear-project-folder', fileId),
  withheldProjectFiles: (fileId, names) =>
    ipcRenderer.invoke('openpe:withheld-project-files', fileId, names),
  queryProjectFolder: (fileId, requestId, query) =>
    ipcRenderer.invoke('openpe:query-project-folder', fileId, requestId, query),
  cancelProjectFolderQuery: (requestId) =>
    ipcRenderer.invoke('openpe:cancel-project-folder-query', requestId),
  openProjectFolderFile: (fileId, file, onProgress) =>
    invokeOpening('openpe:open-project-folder-file', [fileId, file], onProgress),
  showProjectFolderFile: (fileId, file) =>
    ipcRenderer.invoke('openpe:show-project-folder-file', fileId, file),
  onProjectFolderChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('openpe:project-folder-changed', listener);
    return () => ipcRenderer.removeListener('openpe:project-folder-changed', listener);
  },
});
