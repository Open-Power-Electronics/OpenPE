'use client';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import Workbench from './Workbench';
import type { ProjectOpening } from './project/useProjectOpening';
import { preloadProjectEditors, type OpeningEditors } from './project/useProjectEditors';
import { operationMessage } from './OperationNotice';
import type { BrowserAssembly } from './assembly/browser-assembly';
import { readAgentDetection, type Agent } from '@/lib/agent/discovery';
import { createWorkspacePresentation, WorkspacePresentationContext } from './WorkspacePresentation';
import type {
  ProjectAction,
  ProjectFileAction,
  ProjectNavigationItem,
} from './project/ProjectNavigation';
import { useAppearance } from './useAppearance';
import DesktopTitlebar from './DesktopTitlebar';
import AppHeader from './AppHeader';
import type { HomeBrief } from './home/Home';
import NavigationRail from './NavigationRail';
import { watchDesktopUpdates } from './DesktopUpdateButton';
import { useAgentSettings } from './agent/AgentSettings';
import { PrepareAgentNotification } from './agent/useAgentNotifications';
import WorkspaceLoading, { type LoadingStatus } from './WorkspaceLoading';
import { measuredBody, trackBytes } from '@/lib/loading-progress';
import { projectDisplayName } from './project/project-display-name';
import { paintLoading } from '@/lib/paint-loading';
import RawKiCadChat from './agent/RawKiCadChat';
import { agentModelCatalog, resetAgentModelCatalogs } from './agent/model-catalog';
import { api, writeWorkspaceRecovery } from '@/lib/bridge';
import { notificationProjectId } from '@/lib/agent/notifications';
import { importDocumentForAdmission, projectFilename, serializeProject, type Project } from '@/lib/project/model';
import { createProjectAdmissions, type RecoveryAdmission } from '@/lib/project/admission';
import {
  createSession,
  hasConversationContent,
  joinConversations,
  sessionTitle,
  type SessionAction,
} from '@/lib/agent/chat-sessions';
import { validExampleKey } from '@/lib/workspace-example';
import { homeExampleCatalog } from '@/lib/home-examples';
import {
  isCloseSnapshotUnsaved,
  WorkspaceCloseReview,
  type CloseChoice,
  type CloseSnapshot,
} from '@/lib/workspace-close';
import {
  defaultAgentPreferences,
  encodeKeptConversations,
  encodeWorkspaceRecovery,
  maxOpenProjects,
  restoreWorkspace,
  type AgentPreferences,
  type DocumentState,
  type SavedProject,
  type WorkspaceState,
} from '@/lib/workspace-state';

const noAgents: Agent[] = [];

export type DocumentUpdate = Omit<DocumentState, 'id' | 'pinned' | keyof SavedProject> & {
  title: string;
  unsaved: boolean;
  folder: ProjectNavigationItem['folder'];
};
export type DocumentController = {
  cancelOpening: () => void;
  activate: (sessionId?: string) => void;
  newConversation: () => void;
  sessionAction: (id: string, action: SessionAction) => void;
  snapshot: () => CloseSnapshot;
  fileAction: (action: Exclude<ProjectFileAction, 'reveal'>, fromRecent?: boolean) => Promise<boolean>;
  reportError: (message: string) => void;
  suspendForWorkspace: (reason: string) => () => void;
  stopReplies: () => Promise<void>;
  requestClose: (
    done: (choice: CloseChoice, snapshot: CloseSnapshot) => Promise<void>,
    cancel: () => void,
  ) => void;
};
type OpenDocument = {
  state: DocumentState;
  openingEditors?: OpeningEditors;
  browserAssembly?: BrowserAssembly;
  initiallyDirty: boolean;
  initialRename?: boolean;
  fileId?: string;
  openKey?: string;
  title: string;
  unsaved: boolean;
  folder?: ProjectNavigationItem['folder'];
  notice?: string;
};

// A replacement workspace must wait for cancelled recovery to release its
// grants before acquiring the same managed-example destination again.
const workspaceRestoration = { pending: Promise.resolve() };
const updateRestartReason = 'OpenPE is restarting to apply an update.';
// Navigation/recovery presentation subscribes at its leaves. Runtime observations
// retain the current project-list getter without rendering an unchanged editor.
const ProjectWorkbench = memo(Workbench);

function recoveryEntry(state: DocumentState) {
  const managed = state.localExample !== false && state.exampleKey;
  const unsaved = state.dirty || (state.sourceDraft !== null && state.sourceDraft !== state.source);
  const key = managed && !unsaved ? managed : undefined;
  // Without unsaved edits, any copy of a saved project stands for the files on disk.
  const saved = managed || unsaved ? undefined : state.projectKey;
  return { state, key, saved, detached: Boolean(managed && unsaved), unsaved };
}

function recoveryPlan(workspace: WorkspaceState) {
  const entries: ReturnType<typeof recoveryEntry>[] = [];
  for (const state of workspace.documents) {
    const entry = recoveryEntry(state);
    // Two clean references to one managed original must not reopen it again
    // after the user has already started editing (or closed) its first mount.
    const duplicate = entry.key && entries.find((other) => other.key === entry.key);
    const copy = entry.saved && entries.find((other) => other.saved === entry.saved);
    if (duplicate) {
      if (state.id === workspace.activeDocumentId) duplicate.state = state;
    } else if (copy) {
      // They continue as one project with the conversations of each.
      const earlier = copy.state;
      const { id, activeSessionId } = earlier.id === workspace.activeDocumentId ? earlier : state;
      copy.state = {
        ...state,
        ...joinConversations(state, [earlier], new Set()),
        id,
        activeSessionId,
        ...(earlier.pinned && { pinned: true }),
      };
    } else entries.push(entry);
  }
  return entries;
}

const openSessionIds = (documents: OpenDocument[], pending: ReadonlyMap<string, DocumentState>) =>
  new Set(
    [...documents.map(({ state }) => state), ...pending.values()].flatMap(({ sessions }) =>
      sessions.map(({ id }) => id),
    ),
  );

const joinNotices = (...notices: (string | undefined)[]) =>
  notices.filter(Boolean).join(' ') || undefined;

// Static shell for server rendering only. Recovery runs in the live Home
// workbench as soon as the client can mount its project portals.
function WorkspaceStartup() {
  return (
    <>
      <DesktopTitlebar />
      <main className="app-shell" data-workspace-startup>
        <AppHeader home={false} inert />
        <div className="home-layout">
          <NavigationRail page="home" />
          <div className="home-surface">
            <WorkspaceLoading label="Loading workspace" />
          </div>
        </div>
      </main>
    </>
  );
}

function ProjectSurface({ active, children }: { active: boolean; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  // Surfaces only mount on the client. Create the portal with
  // the editor so switching projects never flashes the startup navigation.
  const [container] = useState(() => {
    const element = document.createElement('div');
    element.className = 'project-workspace';
    return element;
  });
  useLayoutEffect(() => {
    if (!active) return;
    host.current?.appendChild(container);
    return () => container.remove();
  }, [active, container]);
  // Inactive editors stay mounted in detached DOM, preserving editor history,
  // canvas state and streams without exposing their controls to keyboard users.
  return (
    <>
      <div ref={host} hidden={!active} />
      {createPortal(children, container)}
    </>
  );
}

export default function DesktopWorkspace() {
  const appearanceSettings = useAppearance();
  useEffect(watchDesktopUpdates, []);
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const projects = useMemo<ProjectNavigationItem[]>(
    () =>
      documents.map(({ state, title, unsaved, folder }) => ({
        id: state.id,
        title,
        unsaved,
        ...(folder ? { folder } : {}),
        ...(state.pinned ? { pinned: true as const } : {}),
        sessions: state.sessions.map((session) => ({
          id: session.id,
          title: sessionTitle(session),
          ...(session.pinned ? { pinned: true as const } : {}),
          ...(session.archived ? { archived: true as const } : {}),
        })),
      })),
    [documents],
  );
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const getProjects = useCallback(() => projectsRef.current, []);
  const documentsRef = useRef(documents);
  const [initialProjects] = useState(createProjectAdmissions);
  const getInitialProject = useCallback(
    (id: string, source: string) => initialProjects.get(id, source),
    [initialProjects],
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRef = useRef(activeId);
  const [preferences, setPreferences] = useState<AgentPreferences>(defaultAgentPreferences);
  const [rawMode, setRawMode] = useState(false);
  const pauseWorkspace = useRef<(() => void)[] | null>(null);
  const switchingMode = useRef(false);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [agentError, setAgentError] = useState('');
  const detectionInFlight = useRef<AbortController | null>(null);
  const detectAgents = useCallback(
    async ({ startup, changed }: { startup?: boolean; changed?: string } = {}) => {
      if (!window.openpe) return;
      if (changed) {
        // The previous CLI's read and choices are invalid even if the new scan fails.
        detectionInFlight.current?.abort();
        setAgents((current) => current.filter(({ id }) => id !== changed));
        agentModelCatalog(changed).reset();
      } else if (detectionInFlight.current) return;
      const control = new AbortController();
      detectionInFlight.current = control;
      setDetecting(true);
      setAgentError('');
      try {
        const response = await api('agents', {
          signal: control.signal,
          headers: { Accept: 'application/x-ndjson, application/json' },
          cache: 'no-store',
        });
        const detected = await readAgentDetection(response, control.signal, (rows) => {
          // A manual refresh keeps the last verified set until its replacement is complete.
          if (startup) setAgents(rows);
        });
        if (control.signal.aborted) return;
        setAgents(detected);
        if (!startup) resetAgentModelCatalogs();
      } catch (error) {
        if (!control.signal.aborted) setAgentError((error as Error).message);
      } finally {
        if (detectionInFlight.current === control) {
          detectionInFlight.current = null;
          setDetecting(false);
        }
      }
    },
    [],
  );
  useEffect(() => {
    void detectAgents({ startup: true });
    return () => {
      detectionInFlight.current?.abort();
      detectionInFlight.current = null;
    };
  }, [detectAgents]);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const [loaded, setLoaded] = useState(false);
  const [startup, setStartup] = useState<(LoadingStatus & { resumeId?: string }) | null>({
    label: 'Loading workspace',
  });
  // Dismissing automatic navigation must not drop any recovered drafts.
  const dismissStartup = useCallback(() => setStartup(null), []);
  const recoveredSelection = useRef<string | null>(null);
  // An early close or quit must retain the validated drafts still awaiting
  // their native file grants. Keep their saved positions independent of I/O.
  const pendingRecovery = useRef(new Map<string, DocumentState>());
  const recoveryOrder = useRef(new Map<string, number>());
  // Home mounts before recovery. Never launch its placeholder provider while
  // the saved choice is still unknown, or a Workbench catalog in Direct Mode.
  const workspaceAgents =
    !rawMode && (loaded || preferences !== defaultAgentPreferences) ? agents : noAgents;
  useEffect(() => {
    if (workspaceAgents.some((agent) => agent.id === preferences.provider && agent.available))
      agentModelCatalog(preferences.provider).load(preferences.models[preferences.provider]);
  }, [workspaceAgents, preferences.provider, preferences.models]);
  const [error, setError] = useState('');
  const [draftStatus, setDraftStatus] = useState('');
  const [presentation, setPresentation] = useState(createWorkspacePresentation);
  useLayoutEffect(() => {
    // Refresh presentation code without resetting documents, drafts or editors.
    // Fast Refresh retains useState values, including their closed-over methods.
    if (presentation.implementation !== createWorkspacePresentation) {
      const current = createWorkspacePresentation();
      current.publishProjects(projects);
      current.publishDraftStatus(draftStatus);
      setPresentation(current);
      return;
    }
    presentation.publishProjects(projects);
    presentation.publishDraftStatus(draftStatus);
  }, [presentation, projects, draftStatus]);
  const ready = useRef(false),
    closing = useRef(false);
  const [projectClosing, setProjectClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const controllers = useRef(new Map<string, DocumentController>());
  const revealing = useRef(new Set<string>());
  const openingExamples = useRef(new Map<string, {
    signal: AbortSignal;
    report: ProjectOpening['report'];
    prepare: (source: string) => void;
    result: ReturnType<NonNullable<Window['openpe']>['openDefaultExample']>;
  }>());
  // Retain the queue through development refreshes as well as effect replays.
  const restoration = useRef(workspaceRestoration);
  const quit = useRef(false);
  const finalizingUpdate = useRef(false);
  const [quitting, setQuitting] = useState(false);
  const updateDocuments = useCallback(
    (next: OpenDocument[]) => {
      initialProjects.retain(new Set(next.map((item) => item.state.id)));
      documentsRef.current = next;
      setDocuments(next);
    },
    [initialProjects],
  );
  const getInitialState = useCallback(
    (id: string) => documentsRef.current.find((item) => item.state.id === id)?.state,
    [],
  );
  const selectDocument = useCallback((id: string, sessionId?: string) => {
    if (
      !documentsRef.current.some(
        (item) =>
          item.state.id === id &&
          (!sessionId || item.state.sessions.some((session) => session.id === sessionId)),
      ) ||
      closing.current
    )
      return;
    controllers.current.get(activeRef.current ?? 'home')?.cancelOpening();
    const fromNavigation = document.activeElement?.closest('.project-navigation');
    activeRef.current = id;
    setActiveId(id);
    controllers.current.get(id)?.activate(sessionId);
    if (fromNavigation)
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(
            sessionId
              ? `[data-project-id="${id}"] [data-session-id="${sessionId}"]`
              : `[data-project-id="${id}"] button`,
          )
          ?.focus({ preventScroll: true });
      });
  }, []);
  const newProjectConversation = useCallback(
    (id: string) => {
      const controller = controllers.current.get(id);
      if (
        closing.current ||
        !controller ||
        !documentsRef.current.some((item) => item.state.id === id)
      )
        return false;
      selectDocument(id);
      controller.newConversation();
      return true;
    },
    [selectDocument],
  );
  const projectSessionAction = useCallback(
    (projectId: string, sessionId: string, action: SessionAction) => {
      if (
        closing.current ||
        !documentsRef.current.some(
          (item) =>
            item.state.id === projectId &&
            item.state.sessions.some((session) => session.id === sessionId),
        )
      )
        return;
      controllers.current.get(projectId)?.sessionAction(sessionId, action);
    },
    [],
  );
  const persist = useCallback((items = documentsRef.current, selected = activeRef.current) => {
    if (!window.openpe) return Promise.resolve();
    if (!documentsRef.current.length && (!ready.current || pendingRecovery.current.size))
      return Promise.resolve();
    const documents = items.map((item) => item.state);
    if (pendingRecovery.current.size) {
      documents.push(...pendingRecovery.current.values());
      const position = (id: string) => recoveryOrder.current.get(id) ?? maxOpenProjects;
      documents.sort((a, b) => position(a.id) - position(b.id));
    }
    // Home can remain in front of restored projects. The recovery format
    // still requires a real document ID whenever it contains documents.
    const preferred = selected ?? recoveredSelection.current;
    const state: WorkspaceState = {
      version: 2,
      documents,
      activeDocumentId: documents.some((item) => item.id === preferred)
        ? preferred
        : (documents[0]?.id ?? null),
      ...preferencesRef.current,
    };
    const located = items.flatMap((item) =>
      item.fileId && item.state.projectKey ? [item.fileId] : [],
    );
    writes.current = writes.current
      .catch(() => {})
      .then(() => writeWorkspaceRecovery(documents.length ? encodeWorkspaceRecovery(state) : null))
      // Recovery now has these conversations. A stored copy that stays behind is retired next time.
      .then(() =>
        located.length ? window.openpe?.settleConversations(located).catch(() => {}) : undefined,
      );
    return writes.current;
  }, []);
  const { settings } = useAgentSettings();
  const pendingNotification = useRef<{
    projectId: string;
    sessionId: string;
    observer: MutationObserver;
  } | null>(null);
  const cancelNotificationClick = useCallback(() => {
    pendingNotification.current?.observer.disconnect();
    pendingNotification.current = null;
  }, []);
  useLayoutEffect(() => {
    const target = pendingNotification.current;
    if (target && notificationProjectId(documents, target.sessionId) !== target.projectId)
      cancelNotificationClick();
  }, [documents, cancelNotificationClick]);
  useLayoutEffect(() => {
    if (!settings.turnNotifications || rawMode || quitting || !window.openpe) return;
    const projectFor = (id: string) => {
      if (closing.current || quit.current || pauseWorkspace.current) return;
      return notificationProjectId(documentsRef.current, id);
    };
    const unsubscribe = window.openpe.onAgentNotification((sessionId) => {
      const projectId = projectFor(sessionId);
      if (!projectId) return;
      cancelNotificationClick();
      // Electron already focused the window. Leave any modal and its draft in place,
      // including dialogs owned outside the active Workbench's modal state.
      const modal = document.querySelector('dialog:modal');
      if (!modal) return selectDocument(projectId, sessionId);
      const observer = new MutationObserver(() => {
        const next = document.querySelector('dialog:modal');
        if (next) return observer.observe(next, { attributeFilter: ['open'] });
        cancelNotificationClick();
        if (projectFor(sessionId) === projectId) selectDocument(projectId, sessionId);
      });
      pendingNotification.current = { projectId, sessionId, observer };
      // Shared dialogs are body portals. Watch both close and removal, without
      // observing streamed text or editor changes in the rest of the page.
      observer.observe(modal, { attributeFilter: ['open'] });
      observer.observe(document.body, { childList: true });
    });
    return () => {
      unsubscribe();
      cancelNotificationClick();
    };
  }, [settings.turnNotifications, rawMode, quitting, selectDocument, cancelNotificationClick]);
  const prepareNotification = useCallback(
    async (id: string, turn: string) => {
      function currentSession() {
        if (!ready.current || closing.current || quit.current || pauseWorkspace.current) return;
        for (const { state } of documentsRef.current) {
          const session = state.sessions.find((item) => item.id === id && !item.archived);
          if (
            session?.messages.some(
              (message) =>
                message.role === 'assistant' &&
                message.id === turn &&
                message.outcome !== 'cancelled',
            )
          )
            return session;
        }
      }
      // Flush through the existing ordered, validated port instead of relying on
      // the last debounced draft. A rename during the write needs a fresh title.
      let session = currentSession();
      while (session) {
        const title = sessionTitle(session);
        await persist();
        session = currentSession();
        if (session && sessionTitle(session) === title) return true;
      }
      return false;
    },
    [persist],
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const report = (status: LoadingStatus) => {
      setStartup((current) => current && status);
    };
    const queue = restoration.current;
    queue.pending = queue.pending.then(async () => {
      if (signal.aborted) return;
      try {
        const desktop = window.openpe;
        const label = 'Checking for saved project drafts';
        let raw: unknown = null;
        if (desktop) {
          report({ label });
          const response = await api('state', { signal });
          const length = response.headers.get('content-length');
          const measured = response.body && length && /^\d+$/.test(length) &&
            !response.headers.has('content-encoding');
          raw = await (measured && response.body
            ? measuredBody(response.body, signal, trackBytes(Number(length), (progress) => report({ label, progress })))
            : response).json();
        }
        if (signal.aborted) return;
        if (desktop && raw) {
          // Validate every project before accepting any of a recovered workspace.
          report({ label });
          await paintLoading(signal);
          const checked = new Map<string, RecoveryAdmission>();
          const restored = restoreWorkspace(raw, checked);
          const entries = recoveryPlan(restored);
          if (entries.length) preloadProjectEditors();
          const pending = new Map(entries.map(({ state }) => [state.id, state]));
          const order = new Map(entries.map(({ state }, index) => [state.id, index]));
          pendingRecovery.current = pending;
          recoveryOrder.current = order;
          recoveredSelection.current = restored.activeDocumentId;
          const { provider, effort, agentEfforts, approvalMode, models, deepseekReasoning } = restored;
          setPreferences((current) =>
            current === defaultAgentPreferences
              ? { provider, effort, agentEfforts, approvalMode, models, deepseekReasoning }
              : current,
          );

          const opening = new Map<number, LoadingStatus>();
          let settled = 0;
          const failures: string[] = [];
          const unclaimed = new Set<string>();
          const showProgress = (progress?: LoadingStatus['progress']) => {
            const first = opening.values().next().value;
            // Reopens can finish out of order. An entry's index is not its progress.
            if (first && !signal.aborted)
              report({
                ...first,
                progress: entries.length > 1 ? { completed: settled, total: entries.length } : progress,
              });
          };
          const reopen = async (index: number) => {
            const { state, key, detached, unsaved } = entries[index];
            const position = `${index + 1} of ${entries.length}`;
            const title = key
              ? homeExampleCatalog.find((entry) => `example:${entry.id}` === key)?.title ??
                projectDisplayName(state.filename)
              : projectDisplayName(state.filename);
            opening.set(index, {
              label: key ? `Reopening project ${position}` : `Restoring saved project ${position}`,
              detail: title,
            });
            showProgress();
            await paintLoading(signal);
            // Edits recovered from an example become a separate project without its location.
            const saved: SavedProject = detached ? {} : state;
            const opened = key
              ? await desktop.openDefaultExample(key, entries.length === 1 ? showProgress : undefined)
              : saved.projectKey
                ? await desktop.recoverFile(saved.projectKey, saved.savedDigest, unsaved)
                : { fileId: await desktop.newFile() };
            const { fileId, warning }: { fileId: string; warning?: string } = opened;
            // Files on disk continue a project without unsaved edits.
            const local = 'source' in opened ? opened : undefined;
            const { projectKey, savedDigest }: SavedProject = local ?? saved;
            unclaimed.add(fileId);
            signal.throwIfAborted();
            const stored = projectKey
              ? await desktop.openConversations(projectKey, fileId)
              : undefined;
            signal.throwIfAborted();

            // Always merge into the live list. Earlier editors may already
            // have changed sessions, been saved, or closed during this read.
            const current = documentsRef.current;
            const existing = current.find((item) => item.fileId === fileId);
            if (existing) {
              unclaimed.delete(fileId);
              if (hasConversationContent(state.sessions))
                throw new Error(`${title} is already open. Its other conversations are kept.`);
              pending.delete(state.id);
              if (recoveredSelection.current === state.id)
                recoveredSelection.current = existing.state.id;
              return;
            }
            const recoveredState: DocumentState = {
              ...(local
                ? {
                    ...state,
                    source: local.source,
                    sourceDraft: null,
                    dirty: false,
                    localExample: key ? true : state.localExample,
                    filename: local.filename,
                  }
                : detached
                  ? { ...state, id: crypto.randomUUID(), localExample: false, exampleKey: null }
                  : state),
              projectKey,
              savedDigest,
              ...joinConversations(
                state,
                stored?.conversations ?? [],
                openSessionIds(current, pending),
              ),
            };
            const project = initialProjects.restore(
              recoveredState.id,
              recoveredState.source,
              checked.get(state.id),
            );
            const item: OpenDocument = {
              state: recoveredState,
              initiallyDirty: recoveredState.dirty,
              fileId,
              title: projectDisplayName(recoveredState.filename, project),
              unsaved,
              notice: joinNotices(
                warning ??
                  (detached
                    ? 'Recovered your example edits as a separate project. Save to choose a location.'
                    : undefined),
                stored?.warning,
              ),
            };
            pending.delete(state.id);
            unclaimed.delete(fileId);
            order.set(recoveredState.id, index);
            if (recoveredSelection.current === state.id)
              recoveredSelection.current = recoveredState.id;
            const next = [...current, item];
            next.sort((a, b) => order.get(a.state.id)! - order.get(b.state.id)!);
            updateDocuments(next);
          };

          // Bound concurrent reads and let a fast project pass a slow one.
          // Wait for late grants even on cancellation before replacing the workspace.
          let next = 0;
          await Promise.all(
            Array.from({ length: Math.min(3, entries.length) }, async () => {
              while (!signal.aborted && next < entries.length) {
                const index = next++;
                try {
                  await reopen(index);
                } catch (error) {
                  if (!signal.aborted) failures.push((error as Error).message);
                } finally {
                  checked.delete(entries[index].state.id);
                  opening.delete(index);
                  settled++;
                  showProgress();
                }
              }
            }),
          );
          if (signal.aborted)
            for (const item of documentsRef.current)
              if (item.fileId) unclaimed.add(item.fileId);
          for (const fileId of unclaimed) await desktop.releaseFile(fileId);
          if (signal.aborted) return;
          if (failures.length) {
            const message =
              failures.join(' ') +
              (documentsRef.current.length
                ? ' Unopened projects were retained in recovery.'
                : ' The original recovery file was preserved.');
            setError(message);
            if (activeRef.current) controllers.current.get(activeRef.current)?.reportError(message);
            setStartup(null);
          } else {
            const selected = recoveredSelection.current;
            const resumeId = documentsRef.current.some((item) => item.state.id === selected)
              ? selected
              : null;
            setStartup((current) =>
              current && resumeId ? { ...current, resumeId, progress: undefined } : null,
            );
          }
        } else setStartup(null);
        ready.current = true;
      } catch (error) {
        if (!signal.aborted) {
          setStartup(null);
          setError(`${(error as Error).message} The original recovery file was preserved.`);
        }
      } finally {
        if (!signal.aborted) setLoaded(true);
      }
    });
    return () => controller.abort();
  }, [initialProjects, updateDocuments]);
  useEffect(() => {
    if (!loaded || !ready.current || !documents.length || closing.current || quit.current || rawMode) return;
    setDraftStatus('Saving draft');
    timer.current = setTimeout(() => {
      if (pauseWorkspace.current) return;
      void persist()
        .then(() => setDraftStatus('Draft saved'))
        .catch((error) => {
          setDraftStatus('Draft save failed');
          setError((error as Error).message);
        });
    }, 700);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [loaded, documents, activeId, preferences, persist, quitting, rawMode]);
  useEffect(() => {
    void window.openpe?.setDirty(documents.some((item) => item.unsaved));
  }, [documents]);
  const reportDocument = useCallback(
    (id: string, update: DocumentUpdate) => {
      updateDocuments(
        documentsRef.current.map((item) =>
          item.state.id === id
            ? {
                ...item,
                title: update.title,
                unsaved: update.unsaved,
                folder: update.folder,
                openKey: update.localExample === false ? undefined : item.openKey,
                state: {
                  ...item.state,
                  id,
                  source: update.source,
                  sourceDraft: update.sourceDraft,
                  dirty: update.dirty,
                  saveBaseline: update.saveBaseline,
                  filename: update.filename,
                  sessions: update.sessions,
                  activeSessionId: update.activeSessionId,
                  localExample: update.localExample,
                  exampleKey: update.localExample === false ? null : item.state.exampleKey,
                },
              }
            : item,
        ),
      );
    },
    [updateDocuments],
  );
  const findExample = useCallback(
    (key: string) =>
      documentsRef.current.find(
        (item) => item.state.localExample !== false && item.state.exampleKey === key,
      ),
    [],
  );
  const selectExample = useCallback(
    (key: string) => {
      const existing = findExample(key);
      if (!existing) return false;
      selectDocument(existing.state.id);
      return true;
    },
    [findExample, selectDocument],
  );
  const addDocument = useCallback(
    async (
      opening: ProjectOpening,
      input: Project | (() => Promise<Project>),
      filename: string,
      unsaved: boolean,
      brief?: HomeBrief,
      pendingGrant?: Promise<string>,
      openKey?: string,
      browserAssembly?: BrowserAssembly,
      { projectKey, savedDigest }: SavedProject = {},
    ) => {
      const { signal } = opening;
      const exampleKey = !pendingGrant && openKey && validExampleKey(openKey) ? openKey : undefined;
      const bridge = window.openpe;
      let grant: string | undefined;
      let ownsExample = false;
      let retry: DocumentState | undefined;
      const canAdmit = () => {
        signal.throwIfAborted();
        if (finalizingUpdate.current) throw new Error(updateRestartReason);
        if (closing.current || quit.current) return false;
        const existing =
          documentsRef.current.find(
            (item) => (grant && item.fileId === grant) || (openKey && item.openKey === openKey),
          ) ?? (exampleKey ? findExample(exampleKey) : undefined);
        if (existing) {
          selectDocument(existing.state.id);
          if (opening.rename) void controllers.current.get(existing.state.id)?.fileAction('rename', true);
          return false;
        }
        if (!retry && documentsRef.current.length + pendingRecovery.current.size >= maxOpenProjects)
          throw new Error('Close a project before opening another (maximum 12).');
        return true;
      };
      try {
        if (pendingGrant) {
          // Encode the validated native document while the host accepts it.
          // Stage reuses that exact immutable input. Even a failed encoding
          // must collect the grant for the release in the outer finally.
          try {
            if (typeof input !== 'function') serializeProject(input);
          } finally {
            grant = await pendingGrant;
          }
        }
        // A user may start another open from the recovery screen. Settle
        // recovery before testing duplicates, capacity or acquiring a grant.
        if (!ready.current) {
          await restoration.current.pending;
          await opening.ready();
        }
        // A failed managed read still owns its recovery slot and conversations.
        // A successful explicit retry replaces that slot only after validation.
        if (exampleKey)
          retry = [...pendingRecovery.current.values()].find(
            (state) => recoveryEntry(state).key === exampleKey,
          );
        if (!canAdmit()) return false;
        let local;
        let project: Project;
        if (bridge && exampleKey) {
          const readExample = async (source: string) => {
            opening.report({ label: 'Validating project' });
            await opening.ready();
            const checked = importDocumentForAdmission(source);
            opening.prepareEditors(checked);
            return checked;
          };
          // Explicit example opens can overlap validation, board preparation
          // and canonical encoding with private history. Keep pending work
          // outside admission and recovery until the host returns the grant.
          let prepared: { source: string; project: Promise<Project> } | undefined;
          const prepare = (source: string) => {
            if (prepared || signal.aborted || closing.current || quit.current) return;
            const project = readExample(source).then(async (checked) => {
              opening.report({ label: 'Opening project' });
              await opening.ready();
              serializeProject(checked);
              return checked;
            });
            // The final response observes errors for the exact same input.
            // A cancelled or failed host request may never consume the task.
            void project.catch(() => undefined);
            prepared = { source, project };
          };
          // A retry can take over the same in-flight native read. Only its
          // latest consumer may adopt or release the shared file grant.
          const result = openingExamples.current.get(exampleKey)?.result ??
            bridge.openDefaultExample(
              exampleKey,
              (progress) => {
                const current = openingExamples.current.get(exampleKey);
                if (current?.result === result)
                  current.report({ label: progress ? 'Reading project files' : 'Opening project', progress });
              },
              (source) => {
                const current = openingExamples.current.get(exampleKey);
                if (current?.result === result) current.prepare(source);
              },
            );
          openingExamples.current.set(exampleKey, { signal, report: opening.report, prepare, result });
          ownsExample = true;
          local = await result;
          grant = local.fileId;
          projectKey = local.projectKey;
          if (!canAdmit()) return false;
          project = await (prepared && prepared.source === local.source
            ? prepared.project
            : readExample(local.source));
        } else {
          if (typeof input === 'function') {
            await opening.ready();
            project = await input();
          } else project = input;
          signal.throwIfAborted();
          grant ??= await bridge?.newFile();
        }
        const stored =
          bridge && grant && projectKey
            ? await bridge.openConversations(projectKey, grant)
            : undefined;
        await opening.ready();
        if (!canAdmit()) return false;
        // A Save as copy may still own the bundled project's original ID.
        const catalogId = local?.id;
        const id = retry?.id ?? (
          catalogId &&
          !pendingRecovery.current.has(catalogId) &&
          !documentsRef.current.some((item) => item.state.id === catalogId)
            ? catalogId
            : crypto.randomUUID()
        );
        const session = createSession(brief?.text.trim(), brief?.files);
        const conversations = joinConversations(
          retry,
          stored?.conversations ?? [],
          openSessionIds(documentsRef.current, pendingRecovery.current),
        );
        // Keep staging, publication and selection together after the last
        // cancellation check. No pending project enters recovery.
        const source = initialProjects.stage(id, project);
        const openingEditors = opening.takeEditors(initialProjects.get(id, source)!);
        const state: DocumentState = {
          id,
          exampleKey: exampleKey ?? null,
          localExample: local ? true : undefined,
          source,
          sourceDraft: null,
          dirty: unsaved,
          filename: local?.filename ?? projectFilename(filename),
          sessions: conversations?.sessions ?? [session],
          activeSessionId: conversations?.activeSessionId ?? session.id,
          ...(retry?.pinned && { pinned: true }),
          projectKey,
          savedDigest,
        };
        if (retry) pendingRecovery.current.delete(id);
        ready.current = true;
        if (!pendingRecovery.current.size) setError('');
        updateDocuments([
          ...documentsRef.current,
          {
            state,
            openingEditors,
            initiallyDirty: state.dirty,
            initialRename: opening.rename,
            browserAssembly,
            fileId: grant,
            openKey,
            title: project.name ?? project.schematic.title,
            unsaved,
            notice: joinNotices(local?.warning, stored?.warning),
          },
        ]);
        selectDocument(id);
        return true;
      } finally {
        const superseded = ownsExample && exampleKey &&
          openingExamples.current.get(exampleKey)?.signal !== signal;
        if (!superseded) {
          if (ownsExample && exampleKey) openingExamples.current.delete(exampleKey);
          if (grant && !documentsRef.current.some((item) => item.fileId === grant))
            await bridge?.releaseFile(grant);
        }
      }
    },
    [findExample, selectDocument, updateDocuments, initialProjects],
  );
  const projectSaved = useCallback(
    (id: string, { projectKey, savedDigest }: SavedProject) =>
      updateDocuments(
        documentsRef.current.map((item) =>
          item.state.id === id
            ? { ...item, state: { ...item.state, projectKey, savedDigest } }
            : item,
        ),
      ),
    [updateDocuments],
  );
  // The host stores the conversations of a project that leaves the workspace under its
  // saved location. Drafts can still change during a write, so repeat until none did.
  const keepConversations = useCallback(
    async (id: string, reviewed: boolean, kept?: DocumentState) => {
      while (true) {
        const item = documentsRef.current.find((entry) => entry.state.id === id);
        if (!item?.fileId || !window.openpe) return kept;
        const { state, fileId } = item;
        if (kept?.sessions === state.sessions && kept.activeSessionId === state.activeSessionId)
          return kept;
        const content = encodeKeptConversations(state);
        if (state.projectKey)
          await window.openpe.keepConversations(state.projectKey, fileId, content);
        else if (content !== null && !reviewed)
          throw new Error(
            'This project has a new message or draft. Close it again to choose what to keep.',
          );
        kept = state;
      }
    },
    [],
  );
  const losesConversations = useCallback((id: string) => {
    const state = documentsRef.current.find((item) => item.state.id === id)?.state;
    return Boolean(
      window.openpe && state && !state.projectKey && hasConversationContent(state.sessions),
    );
  }, []);
  const closeDocument = useCallback(
    async (id: string, deletesConversations = false) => {
      if (closing.current || finalizingUpdate.current) return false;
      closing.current = true;
      setProjectClosing(true);
      if (timer.current) clearTimeout(timer.current);
      let closedFile: string | undefined;
      try {
        // A recovery write in progress still lists this project and would retire the new copy.
        await writes.current.catch(() => {});
        await controllers.current.get(id)?.stopReplies();
        const kept = await keepConversations(id, deletesConversations);
        const items = documentsRef.current;
        const item = items.find((entry) => entry.state.id === id);
        const next = items.filter((entry) => entry.state.id !== id);
        const selected =
          activeRef.current === id
            ? (next[Math.max(0, items.findIndex((entry) => entry.state.id === id) - 1)]?.state.id ??
              null)
            : activeRef.current;
        await persist(next, selected);
        await keepConversations(id, deletesConversations, kept);
        activeRef.current = selected;
        closing.current = false;
        // The composer goes in the same step, so nothing can be typed after the last comparison.
        flushSync(() => {
          setActiveId(selected);
          setProjectClosing(false);
          // Other projects may finish an Agent response while this write is pending.
          updateDocuments(documentsRef.current.filter((entry) => entry.state.id !== id));
        });
        closedFile = item?.fileId;
      } catch (error) {
        // The project stays open, so recovery has to hold its latest drafts again.
        updateDocuments([...documentsRef.current]);
        throw error;
      } finally {
        closing.current = false;
        setProjectClosing(false);
      }
      // The project has left, and another one can already be closing. Its state is not touched here.
      if (closedFile)
        await window.openpe?.releaseFile(closedFile).catch(() => {
          controllers.current
            .get(activeRef.current ?? 'home')
            ?.reportError(
              'The project closed, but a KiCad lock file could not be removed. If its files are reported as in use, close the project in KiCad, then delete the .lck files in the project folder.',
            );
        });
      return true;
    },
    [persist, updateDocuments],
  );
  const register = useCallback(
    (id: string, controller: DocumentController | null) => {
      if (controller) {
        controllers.current.set(id, controller);
        // Strict Mode's initializers have both completed before registration.
        // Core now owns this snapshot; the workspace retains no duplicate basis.
        initialProjects.release(id);
      } else controllers.current.delete(id);
    },
    [initialProjects],
  );
  const selectFile = useCallback(
    async (fileId: string, opening: ProjectOpening) => {
      if (!ready.current) {
        await restoration.current.pending;
        await opening.ready();
      }
      const existing = documentsRef.current.find((item) => item.fileId === fileId);
      if (!existing) throw new Error('This project is no longer open. Open it again.');
      selectDocument(existing.state.id);
      if (opening.rename) void controllers.current.get(existing.state.id)?.fileAction('rename', true);
    },
    [selectDocument],
  );
  const requestDocumentAction = useCallback(
    (id: string, action: ProjectAction) => {
      if (closing.current || quit.current) return;
      if (action === 'pin' || action === 'unpin') {
        const target = documentsRef.current.find((item) => item.state.id === id);
        const pinned = action === 'pin';
        if (!target || Boolean(target.state.pinned) === pinned) return;
        updateDocuments(
          documentsRef.current.map((item) => {
            if (item !== target) return item;
            const state = { ...item.state };
            if (pinned) state.pinned = true;
            else delete state.pinned;
            return { ...item, state };
          }),
        );
        return;
      }
      if (action === 'reveal') {
        if (revealing.current.has(id)) return;
        const reportError = (message: string) =>
          controllers.current.get(activeRef.current ?? 'home')?.reportError(message);
        const fileId = documentsRef.current.find((item) => item.state.id === id)?.fileId;
        if (!fileId || !window.openpe) {
          reportError('Save this project in the desktop app before showing it in File Explorer.');
          return;
        }
        const reveal = window.openpe.revealFile;
        revealing.current.add(id);
        void (async () => {
          const result = await reveal(fileId);
          if (result?.status !== 'needs-save' || closing.current || quit.current) return;
          const controller = controllers.current.get(id);
          if (!controller) return;
          selectDocument(id);
          if (!(await controller.fileAction('save'))) return;
          if (
            !documentsRef.current.some((item) => item.state.id === id) ||
            closing.current ||
            quit.current
          )
            return;
          if ((await reveal(fileId))?.status === 'needs-save')
            reportError('The project has no saved location. Save it and try again.');
        })()
          .catch((error: unknown) => {
            const message =
              error instanceof Error
                ? error.message
                : 'Could not show the project in File Explorer.';
            reportError(operationMessage(message));
          })
          .finally(() => revealing.current.delete(id));
        return;
      }
      if (action === 'choose-folder' || action === 'show-folder' || action === 'clear-folder') {
        const { openpe } = window;
        const fileId = documentsRef.current.find((item) => item.state.id === id)?.fileId;
        if (!fileId || !openpe) return;
        const choose = async () => {
          const chosen = await openpe.chooseProjectFolder(fileId);
          // The conversation names the folder, so show the result there.
          const document = documentsRef.current.find((item) => item.state.id === id);
          if (chosen && document && !quit.current)
            selectDocument(id, document.state.activeSessionId);
        };
        void (action === 'choose-folder'
          ? choose()
          : action === 'show-folder'
            ? openpe.showProjectFolder(fileId)
            : openpe.clearProjectFolder(fileId)
        ).catch((error: Error) =>
          controllers.current.get(activeRef.current ?? 'home')?.reportError(error.message),
        );
        return;
      }
      const controller = controllers.current.get(id);
      if (!controller) return;
      if (
        action !== 'close' ||
        isCloseSnapshotUnsaved(controller.snapshot()) ||
        losesConversations(id)
      )
        selectDocument(id);
      controller.fileAction(action);
    },
    [selectDocument, updateDocuments, losesConversations],
  );
  const changeRawMode = useCallback(
    async (value: boolean) => {
      const bridge = window.openpe;
      if (!bridge) throw new Error('Direct Mode requires the desktop app.');
      if (switchingMode.current || closing.current || quit.current)
        throw new Error(
          'Wait for the current workspace operation to finish before switching modes.',
        );
      if (value === Boolean(pauseWorkspace.current)) return;
      const pendingDetection = detectionInFlight.current;
      switchingMode.current = true;
      try {
        if (value) {
          const resume: (() => void)[] = [];
          pauseWorkspace.current = resume;
          try {
            for (const controller of controllers.current.values())
              resume.push(
                controller.suspendForWorkspace('The workbench is paused in Direct Mode.'),
              );
            await writes.current.catch(() => {});
            await bridge.setRawKiCadMode(true);
          } catch (error) {
            pauseWorkspace.current = null;
            for (const release of resume) release();
            throw error;
          }
        } else {
          await bridge.setRawKiCadMode(false);
          for (const resume of pauseWorkspace.current ?? []) resume();
          pauseWorkspace.current = null;
        }
        resetAgentModelCatalogs();
        setRawMode(value);
        if (pendingDetection || detectionInFlight.current) {
          detectionInFlight.current?.abort();
          detectionInFlight.current = null;
          void detectAgents({ startup: true });
        }
      } finally {
        switchingMode.current = false;
      }
    },
    [detectAgents],
  );
  const enterRawMode = useCallback(() => changeRawMode(true), [changeRawMode]);
  const leaveRawMode = useCallback(() => changeRawMode(false), [changeRawMode]);
  useEffect(
    () =>
      window.openpe?.onCloseRequested(async (reason) => {
        // A repeated close request must not revoke the review already in progress.
        if (quit.current) return;
        if (closing.current || switchingMode.current) {
          void window.openpe?.resolveClose(false);
          return;
        }
        if (pauseWorkspace.current) {
          try {
            await leaveRawMode();
          } catch {
            void window.openpe?.resolveClose(false);
            return;
          }
        }
        controllers.current.get(activeRef.current ?? 'home')?.cancelOpening();
        quit.current = true;
        setQuitting(true);
        if (timer.current) clearTimeout(timer.current);
        const review = new WorkspaceCloseReview();
        const snapshots = () =>
          documentsRef.current.map(({ state }) => ({
            id: state.id,
            // A synchronous edit can precede the Workbench reporting effect.
            ...(controllers.current.get(state.id)?.snapshot() ?? {
              native: state,
              ordinaryDraftRevision: null,
              drawingDraftRevision: null,
            }),
          }));
        const cancel = () => {
          quit.current = false;
          setQuitting(false);
          void window.openpe?.resolveClose(false);
        };
        const persistReviewed = async (retainedIds: Set<string>) => {
          await writes.current.catch(() => {});
          // Discard drops design edits only. The review has named the conversations that go too.
          for (const { state } of documentsRef.current) {
            if (retainedIds.has(state.id)) continue;
            await controllers.current.get(state.id)?.stopReplies();
            await keepConversations(state.id, true);
          }
          const items = documentsRef.current
            .filter((item) => retainedIds.has(item.state.id))
            .map((item) => ({
              ...item,
              state: {
                ...item.state,
                ...controllers.current.get(item.state.id)?.snapshot().native,
              },
            }));
          return persist(items);
        };
        const finish = async () => {
          const update = reason === 'update';
          const resume: (() => void)[] = [];
          let approved = false;
          try {
            if (update) {
              finalizingUpdate.current = true;
              for (const controller of controllers.current.values())
                resume.push(controller.suspendForWorkspace(updateRestartReason));
            }
            approved = await review.finish(
              snapshots,
              persistReviewed,
              async () => window.openpe?.resolveClose(true),
              update
                ? (error) => {
                    const message = operationMessage(error.message);
                    const controller = controllers.current.get(activeRef.current ?? 'home');
                    if (controller) controller.reportError(message);
                    else setError(message);
                    cancel();
                  }
                : undefined,
            );
            return approved;
          } finally {
            if (update && !approved) {
              for (const release of resume) release();
              finalizingUpdate.current = false;
            }
          }
        };
        const advance = async () => {
          if (!quit.current) return;
          const id = review.pending(snapshots())?.id;
          if (!id) {
            // Let failures reach the visible confirmation so the user can retry
            // or cancel, instead of silently cancelling the native close request.
            if (!(await finish())) await advance();
            return;
          }
          const controller = controllers.current.get(id);
          if (!controller) {
            cancel();
            return;
          }
          selectDocument(id);
          controller.requestClose(async (choice, snapshot) => {
            review.accept(id, snapshot, choice);
            await advance();
          }, cancel);
        };
        void advance().catch((error) => {
          setError((error as Error).message);
          cancel();
        });
      }),
    [persist, selectDocument, leaveRawMode],
  );

  if (!mounted) return <WorkspaceStartup />;
  const workspace = (
    <WorkspacePresentationContext.Provider value={presentation}>
      {[null, ...documents].map((item) => {
        const id = item?.state.id ?? 'home';
        const active = !rawMode && (item ? activeId === id : activeId === null);
        return (
          <ProjectSurface key={id} active={active}>
            <ProjectWorkbench
              documentId={id}
              active={active}
              getInitialState={getInitialState}
              getInitialProject={getInitialProject}
              openingEditors={item?.openingEditors}
              initialBrowserAssembly={item?.browserAssembly}
              fileId={item?.fileId}
              initiallyDirty={item?.initiallyDirty ?? false}
              initialRename={item?.initialRename}
              initialNotice={item?.notice}
              getProjects={getProjects}
              onSelectProject={selectDocument}
              onNewProjectSession={newProjectConversation}
              projectClosing={active && projectClosing}
              onProjectSessionAction={projectSessionAction}
              onSelectExample={selectExample}
              onSelectFile={selectFile}
              onAddProject={addDocument}
              onProjectSaved={projectSaved}
              losesConversations={losesConversations}
              onCloseProject={closeDocument}
              onProjectAction={requestDocumentAction}
              onDocumentChange={reportDocument}
              registerController={register}
              preferences={preferences}
              agents={workspaceAgents}
              detecting={detecting}
              agentError={agentError}
              detectAgents={detectAgents}
              setPreferences={setPreferences}
              appearanceSettings={appearanceSettings}
              startup={item ? null : startup}
              onDismissStartup={item ? undefined : dismissStartup}
              startupError={error}
              rawMode={rawMode}
              onEnterRawMode={loaded && window.openpe ? enterRawMode : undefined}
            />
          </ProjectSurface>
        );
      })}
      {rawMode && (
        <RawKiCadChat
          agents={agents}
          detecting={detecting}
          agentError={agentError}
          onDetect={detectAgents}
          preferences={preferences}
          onExit={leaveRawMode}
        />
      )}
    </WorkspacePresentationContext.Provider>
  );
  return (
    <PrepareAgentNotification.Provider value={prepareNotification}>
      {workspace}
    </PrepareAgentNotification.Provider>
  );
}
