import type { HistoryPage } from './project/history';
import type { LoadingProgress } from './loading-progress';
import type { agentProviderIds } from './agent/providers';
import type { ProjectExportFormat } from './export/formats';
import type { Circuit } from './circuit';
import type { AgentTurnNotice } from './agent/notifications';
import type { SessionState } from './agent/chat-sessions';
import type { SavedProject } from './workspace-state';
import type {
  ProjectFolderDocument,
  ProjectFolderQuery,
  ProjectFolderState,
} from './project/folder';
export type AgentNotificationStatus = 'unknown' | 'unsupported' | 'denied' | 'failed';
export type DiscoveredExample = {
  id: string;
  recentId: string;
  title: string;
  description: string;
  section: 'examples';
};
export type RecentProject = { id: string; title: string; description: string; pinned?: boolean };
export type StarredProjects = { examples: string[]; entries: RecentProject[] };
export type NativeProjectOpenProgress = {
  stage: 'reading' | 'validating';
  name: string;
  progress?: LoadingProgress;
};
type FileReadProgress = (progress?: LoadingProgress) => void;
type StagedProject = Required<SavedProject> & {
  source: string;
  name: string;
  native: boolean;
  openId: number;
};
type RecoveredFile = { fileId: string; warning?: string };
type ChangedProject = Required<SavedProject> & { fileId: string; source: string; filename: string };
export type RawKiCadSelection = { id: string; names: string[] };
export type DesktopUpdate = Readonly<{
  version: string;
  phase: 'available' | 'downloading' | 'ready' | 'restarting';
  progress?: number;
  error?: string;
}>;
export type SpiceModelDeclaration = {
  name: string;
  kind: 'model' | 'subcircuit';
  device?: string;
  pins: string[];
};
export type SpiceModelCatalog = { path: string; models: SpiceModelDeclaration[]; issues: string[] };
import type {
  ProjectDirectoryListing,
  ProjectFilePreview,
  ProjectFilePdf,
  ProjectFileWrite,
} from './project/directory';
declare global {
  interface Window {
    openpe?: {
      readonly titleBarOverlay: boolean;
      readonly titleBarInset: boolean;
      installPlugin(): Promise<{ id: string } | null>;
      configureAgentCli(
        provider: (typeof agentProviderIds)[number],
        action: 'choose' | 'automatic',
      ): Promise<boolean>;
      connection(): Promise<{ base: string; token: string }>;
      agentNotificationStatus(): Promise<AgentNotificationStatus>;
      setPresentedAgentSession(id: string | null): Promise<void>;
      notifyAgentTurn(id: string, state: AgentTurnNotice): Promise<void>;
      onAgentNotification(callback: (id: string) => void): () => void;
      updateStatus(): Promise<DesktopUpdate | null>;
      updateNotice(): Promise<string | null>;
      dismissUpdateNotice(): Promise<void>;
      openUpdateReleaseNotes(): Promise<void>;
      startUpdate(): Promise<void>;
      onUpdateChanged(callback: (update: DesktopUpdate | null) => void): () => void;
      setRawKiCadMode(value: boolean): Promise<void>;
      chooseRawKiCadFiles(): Promise<RawKiCadSelection | null>;
      openLibraryHomepage(site: 'jlceda' | 'easyeda'): Promise<void>;
      writeWorkspaceRecovery(content: string | null): Promise<void>;
      open(
        onProgress?: (progress: NativeProjectOpenProgress) => void,
        format?: 'altium',
      ): Promise<StagedProject | { fileId: string } | null>;
      openRecent(
        id: string,
        onProgress?: (progress: NativeProjectOpenProgress) => void,
      ): Promise<StagedProject | { fileId: string }>;
      listRecent(): Promise<{
        initialized: boolean;
        entries: RecentProject[];
        starred?: StarredProjects;
        warnings: string[];
      }>;
      starProject(id: string, starred: boolean): Promise<void>;
      removeRecent(id: string): Promise<void>;
      pinRecent(id: string, pinned: boolean): Promise<void>;
      previewRecent(id: string): Promise<Circuit>;
      onRecentChanged(callback: () => void): () => void;
      acceptOpen(openId: number): Promise<string>;
      newFile(): Promise<string>;
      listExamples(): Promise<{ entries: DiscoveredExample[]; warnings: string[] }>;
      previewExample(id: string): Promise<Circuit>;
      openDefaultExample(
        key: string,
        onProgress?: FileReadProgress,
        onSnapshot?: (source: string) => void,
      ): Promise<{
        id: string;
        source: string;
        fileId: string;
        filename: string;
        projectKey: string;
        warning?: string;
      }>;
      releaseFile(fileId: string): Promise<void>;
      revealFile(fileId: string): Promise<{ status: 'revealed' | 'needs-save' }>;
      projectDirectory(fileId: string): Promise<ProjectDirectoryListing>;
      chooseComponentModel(fileId: string): Promise<{ path: string } | null>;
      listSpiceModels(fileId: string): Promise<string[]>;
      openSpiceModelPage(
        fileId: string,
        options: { source: string; partNumber: string; archive?: string },
      ): Promise<void>;
      importSpiceModel(fileId: string): Promise<{ libraries: SpiceModelCatalog[] } | null>;
      chooseSpiceModel(
        fileId: string,
        currentLibrary?: string,
      ): Promise<SpiceModelCatalog | null>;
      inspectSpiceModel(
        fileId: string,
        library: string,
      ): Promise<SpiceModelCatalog | null>;
      projectFilePreview(options: { fileId: string; id: string }): Promise<ProjectFilePreview>;
      projectFilePdf(
        options: { fileId: string; id: string },
        onProgress?: FileReadProgress,
      ): Promise<ProjectFilePdf>;
      projectFileWrite(options: ProjectFileWrite): Promise<ProjectFilePreview>;
      setDirty(value: boolean): Promise<void>;
      onCloseRequested(callback: (reason?: 'update') => void): () => void;
      resolveClose(allow: boolean): Promise<void>;
      historyList(options: { fileId: string; offset?: number }): Promise<HistoryPage>;
      historyRead(options: { fileId: string; id: string }): Promise<string>;
      historyCreate(options: {
        fileId: string;
        source: string;
        message: string;
      }): Promise<{ id: string }>;
      save(options: {
        fileId: string;
        source: string;
        name: string;
        saveAs?: boolean;
        renameFiles?: boolean;
      }): Promise<{
        name: string;
        path: string;
        projectKey: string;
        savedDigest: string;
        localExample?: boolean;
      } | null>;
      exportProject(options: {
        source: string;
        name: string;
        format: ProjectExportFormat;
      }): Promise<{ name: string; format: ProjectExportFormat } | null>;
      exportImage(options: {
        dataUrl: string;
        width: number;
        height: number;
        name: string;
      }): Promise<{ name: string } | null>;
      exportEnclosure(options: { source: string }): Promise<{ name: string } | null>;
      recoverFile(
        projectKey: string,
        savedDigest: string | undefined,
        unsaved: boolean,
      ): Promise<RecoveredFile | ChangedProject>;
      openConversations(
        projectKey: string,
        fileId: string,
      ): Promise<{ conversations: SessionState[]; warning?: string }>;
      keepConversations(projectKey: string, fileId: string, content: string | null): Promise<void>;
      settleConversations(fileIds: string[]): Promise<void>;
      projectFolder(fileId: string): Promise<ProjectFolderState>;
      chooseProjectFolder(fileId: string): Promise<boolean>;
      showProjectFolder(fileId: string): Promise<void>;
      clearProjectFolder(fileId: string): Promise<void>;
      /** Files of the board folder that stay private while the project has a folder, with the reason. */
      withheldProjectFiles(
        fileId: string,
        names: string[],
      ): Promise<[name: string, reason: string][]>;
      queryProjectFolder(
        fileId: string,
        requestId: string,
        query: ProjectFolderQuery,
      ): Promise<unknown>;
      cancelProjectFolderQuery(requestId: string): Promise<void>;
      /** A file the Agent read, checked again on every call. `folderId` comes from that read. */
      openProjectFolderFile(
        fileId: string,
        file: { folderId: string; name: string; sheet?: string },
        onProgress?: FileReadProgress,
      ): Promise<ProjectFolderDocument>;
      showProjectFolderFile(
        fileId: string,
        file: { folderId: string; name: string },
      ): Promise<void>;
      onProjectFolderChanged(callback: () => void): () => void;
    };
  }
}
let connection: Promise<{ base: string; token: string }> | undefined;
let browserPreviewToken: Promise<string> | undefined;
const browserPluginEndpoints = new Map([
  ['GET workbench-plugins', 'catalog'],
  ['POST workbench-plugins', 'change'],
  ['POST plugins', 'provider-change'],
  ['GET simulation/status', 'spice-status'],
  ['POST simulation/transient', 'spice-run'],
  ['GET thermal/status', 'thermal-status'],
  ['POST thermal/run', 'thermal-run'],
  ['GET power-simulation/status', 'pulsim-status'],
  ['POST power-simulation/run', 'pulsim-run'],
]);
async function browserPreviewRequest(route: string, options: RequestInit) {
  const unavailable = () => new Error('Use the Electron desktop app to connect to local services.');
  let endpoint: string;
  let body: BodyInit | null | undefined;
  const method = options.method ?? 'GET';
  const plugin = browserPluginEndpoints.get(`${method} ${route}`);
  if (plugin) {
    endpoint = `plugin/${plugin}`;
    body = options.body ?? '{}';
  } else if (method === 'GET' && /^pcb-design\/guide\?document=[a-z][a-z-]{0,50}$/.test(route)) {
    endpoint = `plugin/guide?${route.split('?')[1]}`;
    body = '{}';
  } else if (method === 'GET' && /^plugins\?provider=(codex|claude)(&refresh=true)?$/.test(route)) {
    endpoint = `plugin/provider-list?${route.split('?')[1]}`;
    body = '{}';
  } else if (route === 'model-cad/preview' && options.method === 'POST') {
    endpoint = 'cad';
    body = options.body;
  } else if (route === 'model-cad/read-fcstd' && method === 'POST') {
    endpoint = 'read-fcstd';
    body = options.body;
  } else if (route === 'model-cad/fcstd' && options.method === 'POST') {
    endpoint = 'fcstd';
    body = options.body;
  } else if (route === 'library-datasheet' && method === 'POST') {
    endpoint = 'datasheet';
    body = options.body;
  } else {
    const prefix = route.startsWith('libraries/footprints?')
      ? 'libraries/footprints?'
      : route.startsWith('library-model?')
        ? 'library-model?'
        : route.startsWith('library-price?')
          ? 'library-price?'
          : null;
    if (!prefix || (options.method ?? 'GET') !== 'GET' || options.body !== undefined)
      throw unavailable();
    const query = new URLSearchParams(route.slice(prefix.length));
    const expectedSize = prefix === 'library-price?' ? 3 : prefix === 'library-model?' ? 2 : 1;
    if (!query.has('id') || query.size !== expectedSize) throw unavailable();
    if (prefix === 'library-model?') {
      const index = query.get('index');
      if (index === null || !/^\d{1,2}$/.test(index)) throw unavailable();
      endpoint = 'model';
      body = JSON.stringify({ id: query.get('id'), index: Number(index) });
    } else if (prefix === 'library-price?') {
      if (!query.has('kind') || !query.has('source')) throw unavailable();
      endpoint = 'price';
      body = JSON.stringify({
        id: query.get('id'),
        kind: query.get('kind'),
        source: query.get('source'),
      });
    } else {
      endpoint = 'footprint';
      body = JSON.stringify({ id: query.get('id') });
    }
  }
  options.signal?.throwIfAborted();
  browserPreviewToken ??= fetch('/api/browser-preview/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenPE-Browser': 'preview' },
    body: '{}',
    cache: 'no-store',
  })
    .then(async (response) => {
      if (!response.ok)
        throw new Error('Browser preview service is unavailable. Retry the preview.');
      const session = await response.json();
      if (!session || typeof session.token !== 'string' || !/^[0-9a-f]{64}$/.test(session.token))
        throw new Error('Invalid browser preview session.');
      return session.token as string;
    })
    .catch((error: unknown) => {
      browserPreviewToken = undefined;
      throw error;
    });
  const token = await browserPreviewToken;
  options.signal?.throwIfAborted();
  const response = await fetch(`/api/browser-preview/${endpoint}`, {
    ...options,
    method: 'POST',
    body,
    headers: {
      ...options.headers,
      'Content-Type': endpoint === 'read-fcstd' ? 'application/octet-stream' : 'application/json',
      'X-OpenPE-Browser': 'preview',
      'X-OpenPE-Token': token,
    },
    cache: 'no-store',
  });
  if (response.status === 401) browserPreviewToken = undefined;
  return response;
}
export async function api(route: string, options: RequestInit = {}) {
  options.signal?.throwIfAborted();
  let response: Response;
  if (window.openpe) {
    connection ??= window.openpe.connection().catch((error) => {
      connection = undefined;
      throw error;
    });
    const c = await connection;
    options.signal?.throwIfAborted();
    response = await fetch(c.base + '/api/' + route, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'X-OpenPE-Token': c.token,
        ...options.headers,
      },
    });
  } else response = await browserPreviewRequest(route, options);
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ error: `Request failed: ${response.status}` }));
    throw Object.assign(
      new Error(error.error),
      typeof error.code === 'string' && error.code.length <= 128 ? { code: error.code } : {},
    );
  }
  return response;
}

export async function writeWorkspaceRecovery(content: string | null): Promise<void> {
  if (!window.openpe) throw new Error('Use the Electron desktop app to save workspace recovery.');
  await window.openpe.writeWorkspaceRecovery(content);
}
