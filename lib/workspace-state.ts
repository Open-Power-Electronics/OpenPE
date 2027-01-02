import { importDocument, projectFilename } from './project/model';
import { retainRecoverySource, type PackedRecoverySource } from './project/recovery-sources';
import { checkRecoverySnapshot, type RecoveryAdmission } from './project/admission';
import {
  hasConversationContent,
  restoreSessions,
  type ChatSession,
  type SessionState,
} from './agent/chat-sessions';
export { sessionTitle } from './agent/chat-sessions';
import type { ReasoningEffort } from './agent/chat-stream';
import { validExampleKey } from './workspace-example';
import { assertSourceDraft } from './project/source-draft';
import { exceedsUtf8ByteLimit } from '../api/utf8-byte-limit';
import {
  agentProviderIds,
  defaultReasoningEffort,
  isAgentProvider,
  isProviderReasoningEffort,
  isReasoningEffort,
  validAgentModelId,
  validDeepSeekReasoningEffort,
} from './agent/providers';

export const maxOpenProjects = 12;
export const maxWorkspaceRecoveryBytes = 96 * 1024 * 1024;
export type DeepSeekReasoningPreference = { model: string; value: string };
type AgentEffortPreferences = Partial<
  Record<Exclude<(typeof agentProviderIds)[number], 'deepseek'>, ReasoningEffort>
>;
export type AgentPreferences = {
  provider: string;
  effort: ReasoningEffort;
  agentEfforts?: AgentEffortPreferences;
  deepseekReasoning?: DeepSeekReasoningPreference;
  approvalMode: 'review' | 'auto';
  models: Record<string, string>;
};
export const defaultAgentPreferences: AgentPreferences = {
  provider: 'codex',
  effort: defaultReasoningEffort('codex'),
  approvalMode: 'review',
  models: Object.fromEntries(agentProviderIds.map((id) => [id, ''])),
};

export function selectAgentProvider(
  preferences: AgentPreferences,
  provider: string,
): AgentPreferences {
  if (!isAgentProvider(provider) || preferences.provider === provider) return preferences;
  const { agentEfforts, ...current } = preferences;
  const remembered = { ...agentEfforts };
  if (
    isAgentProvider(current.provider) &&
    current.provider !== 'deepseek' &&
    isProviderReasoningEffort(current.provider, current.effort)
  )
    remembered[current.provider] = current.effort;
  const saved = provider === 'deepseek' ? undefined : remembered[provider];
  if (provider !== 'deepseek') delete remembered[provider];
  return {
    ...current,
    provider,
    effort: saved ?? defaultReasoningEffort(provider),
    ...(Object.keys(remembered).length > 0 && { agentEfforts: remembered }),
  };
}

export type DocumentState = {
  id: string;
  pinned?: true;
  source: string;
  sourceDraft: string | null;
  saveBaseline?: string;
  dirty: boolean;
  filename: string;
  sessions: ChatSession[];
  activeSessionId: string;
  exampleKey?: string | null;
  localExample?: boolean;
  // Opaque host identity of the saved location. It never contains the path.
  projectKey?: string;
  // Digest of the files there when the project was last opened or saved.
  savedDigest?: string;
};
export type SavedProject = Pick<DocumentState, 'projectKey' | 'savedDigest'>;
export type WorkspaceState = AgentPreferences & {
  version: 2;
  documents: DocumentState[];
  activeDocumentId: string | null;
};

export function encodeWorkspaceRecovery(
  state: WorkspaceState,
  maxBytes = maxWorkspaceRecoveryBytes,
): string {
  const content = JSON.stringify(state);
  if (
    !state.documents.some(({ saveBaseline }) => saveBaseline !== undefined) ||
    !exceedsUtf8ByteLimit(content, maxBytes)
  )
    return content;

  // Keep the accepted designs and pending drafts recoverable when a second
  // copy of the native design would exceed the recovery envelope.
  return JSON.stringify({
    ...state,
    documents: state.documents.map(({ saveBaseline: _baseline, ...document }) => document),
  });
}

/** The conversations of a closed project, stored apart from recovery. Null when none has content. */
export function encodeKeptConversations({ sessions, activeSessionId }: SessionState) {
  return hasConversationContent(sessions)
    ? JSON.stringify({ version: 1, sessions, activeSessionId })
    : null;
}

export function restoreKeptConversations(value: unknown): SessionState {
  const kept = object(value);
  if (Object.keys(kept).sort().join() !== 'activeSessionId,sessions,version' || kept.version !== 1)
    throw new Error('Unsupported conversation file.');
  return restoreSessions(kept as Parameters<typeof restoreSessions>[0]);
}

const workspaceFields = new Set<keyof WorkspaceState>([
  'version',
  'documents',
  'activeDocumentId',
  'provider',
  'effort',
  'agentEfforts',
  'deepseekReasoning',
  'approvalMode',
  'models',
]);
const documentFields = new Set<keyof DocumentState>([
  'id',
  'pinned',
  'source',
  'sourceDraft',
  'saveBaseline',
  'dirty',
  'filename',
  'sessions',
  'activeSessionId',
  'exampleKey',
  'localExample',
  'projectKey',
  'savedDigest',
]);
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid workspace state.');
  return value as Record<string, unknown>;
};

// Only successful validations of exact source are reusable. Every post
// checks its live envelope, sessions and drafts. No project is retained.
type RecoverySource = string | (PackedRecoverySource & { id: string });
const validatedRecoverySources = new Set<RecoverySource>();
const maxRecoverySourceBytes = 16_000_000;
let recoverySourceBytes = 0;
const storedBytes = (entry: RecoverySource) =>
  typeof entry === 'string' ? entry.length * 2 : entry.bytes;
function forgetSource(entry: RecoverySource) {
  validatedRecoverySources.delete(entry);
  recoverySourceBytes -= storedBytes(entry);
}
function validateRecoveryProject(id: string, source: string, rawShare: number) {
  if (validatedRecoverySources.delete(source)) {
    validatedRecoverySources.add(source);
    return;
  }
  // Limit decompression to two candidates per document (current and saved).
  let first: RecoverySource | undefined;
  let count = 0;
  for (const entry of validatedRecoverySources) {
    if (typeof entry === 'string' || entry.id !== id) continue;
    if (entry.matches(source)) {
      validatedRecoverySources.delete(entry);
      validatedRecoverySources.add(entry);
      return;
    }
    first ??= entry;
    count++;
  }
  importDocument(source);
  const rawBytes = source.length * 2;
  const stored =
    rawBytes > rawShare || recoverySourceBytes + rawBytes > maxRecoverySourceBytes
      ? retainRecoverySource(source, maxRecoverySourceBytes)
      : source;
  if (!stored) return;
  if (first && count >= 2 && typeof stored !== 'string') forgetSource(first);
  const entry = typeof stored === 'string' ? stored : { id, ...stored };
  validatedRecoverySources.add(entry);
  recoverySourceBytes += storedBytes(entry);
  while (
    validatedRecoverySources.size > maxOpenProjects * 2 ||
    recoverySourceBytes > maxRecoverySourceBytes
  )
    forgetSource(validatedRecoverySources.values().next().value!);
}

export function restoreWorkspace(
  value: unknown,
  admissions: Map<string, RecoveryAdmission> | undefined = undefined,
): WorkspaceState {
  const state = object(value);
  if (state.version !== 2) throw new Error('Unsupported workspace version.');
  if (Object.keys(state).some((key) => !workspaceFields.has(key as keyof WorkspaceState)))
    throw new Error('Unsupported workspace recovery field.');
  const entries = state.documents;
  if (!Array.isArray(entries) || entries.length > maxOpenProjects)
    throw new Error('Invalid open project list.');
  const ids = new Set<string>(),
    sessionIds = new Set<string>();
  // Keep the first large document from evicting later ones before the
  // next recovery write. This affects storage only, never admission.
  const rawShare = maxRecoverySourceBytes / Math.max(1, entries.length);
  const checked = admissions && new Map<string, RecoveryAdmission>();
  const documents = entries.map((entry) => {
    const doc = object(entry);
    if (Object.keys(doc).some((key) => !documentFields.has(key as keyof DocumentState)))
      throw new Error('Unsupported project recovery field.');
    if (
      typeof doc.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doc.id) ||
      ids.has(doc.id)
    )
      throw new Error('Invalid or duplicate project ID.');
    ids.add(doc.id);
    if (doc.pinned !== undefined && doc.pinned !== true)
      throw new Error('Invalid saved project pin state.');
    const source = doc.source;
    if (typeof source !== 'string') throw new Error('Invalid project source.');
    if (checked && source.trimStart().startsWith('{'))
      checked.set(doc.id, checkRecoverySnapshot(doc.id, source, checked.size === 0));
    else validateRecoveryProject(doc.id, source, rawShare);
    if (doc.exampleKey !== undefined && doc.exampleKey !== null && !validExampleKey(doc.exampleKey))
      throw new Error('Invalid example opening identity.');
    const exampleKey = doc.exampleKey;
    if (
      doc.localExample !== undefined &&
      (typeof doc.localExample !== 'boolean' || (doc.localExample && !exampleKey))
    )
      throw new Error('Invalid local example state.');
    const projectKey = doc.projectKey;
    if (
      projectKey !== undefined &&
      (typeof projectKey !== 'string' || !/^recent:[0-9a-f]{64}$/.test(projectKey))
    )
      throw new Error('Invalid saved project identity.');
    const savedDigest = doc.savedDigest;
    if (
      savedDigest !== undefined &&
      (typeof savedDigest !== 'string' || !/^[0-9a-f]{64}$/.test(savedDigest))
    )
      throw new Error('Invalid saved project digest.');
    if (typeof doc.dirty !== 'boolean') throw new Error('Invalid project modification state.');
    const saveBaseline = doc.saveBaseline;
    if (saveBaseline !== undefined) {
      if (!doc.dirty || typeof saveBaseline !== 'string' || !saveBaseline.trimStart().startsWith('{'))
        throw new Error('Invalid project save baseline.');
      if (saveBaseline !== source) validateRecoveryProject(doc.id, saveBaseline, rawShare);
    }
    if (typeof doc.filename !== 'string' || !doc.filename)
      throw new Error('Invalid project filename.');
    assertSourceDraft(doc.sourceDraft);
    const restored = restoreSessions(doc as Parameters<typeof restoreSessions>[0]);
    for (const session of restored.sessions) {
      if (sessionIds.has(session.id)) throw new Error('Duplicate conversation ID across projects.');
      sessionIds.add(session.id);
    }
    return {
      id: doc.id,
      ...(doc.pinned === true ? { pinned: true as const } : {}),
      ...(exampleKey !== undefined ? { exampleKey: exampleKey as string | null } : {}),
      ...(doc.localExample !== undefined ? { localExample: doc.localExample as boolean } : {}),
      ...(projectKey !== undefined ? { projectKey } : {}),
      ...(savedDigest !== undefined ? { savedDigest } : {}),
      source,
      sourceDraft: doc.sourceDraft as string | null,
      ...(saveBaseline !== undefined ? { saveBaseline } : {}),
      dirty: doc.dirty,
      filename: projectFilename(doc.filename),
      ...restored,
    };
  });
  if (
    (documents.length && !ids.has(String(state.activeDocumentId))) ||
    (!documents.length && state.activeDocumentId !== null)
  )
    throw new Error('The active project is missing from the workspace.');
  if (!isAgentProvider(state.provider)) throw new Error('Invalid saved Agent provider.');
  if (!isReasoningEffort(state.effort)) throw new Error('Invalid saved Agent reasoning effort.');
  let agentEfforts: AgentEffortPreferences | undefined;
  if (state.agentEfforts !== undefined) {
    agentEfforts = {};
    for (const [provider, effort] of Object.entries(object(state.agentEfforts))) {
      if (
        !isAgentProvider(provider) ||
        provider === 'deepseek' ||
        provider === state.provider ||
        !isProviderReasoningEffort(provider, effort)
      )
        throw new Error('Invalid saved per-Agent reasoning effort.');
      agentEfforts[provider] = effort;
    }
  }
  let deepseekReasoning: DeepSeekReasoningPreference | undefined;
  if (state.deepseekReasoning !== undefined) {
    const choice = object(state.deepseekReasoning);
    if (
      Object.keys(choice).length !== 2 ||
      !validAgentModelId('deepseek', choice.model) ||
      !validDeepSeekReasoningEffort(choice.value)
    )
      throw new Error('Invalid saved DeepSeek reasoning effort.');
    deepseekReasoning = { model: choice.model, value: choice.value };
  }
  if (state.approvalMode !== 'review' && state.approvalMode !== 'auto')
    throw new Error('Invalid saved Agent approval mode.');
  const models = object(state.models);
  // The Antigravity choice is optional in v2. Preserve its absence across recovery.
  const modelKeys = Object.keys(models);
  if (modelKeys.some((key) => !isAgentProvider(key)))
    throw new Error('Invalid saved Agent model list.');
  for (const id of agentProviderIds) {
    if (id === 'antigravity' && !Object.hasOwn(models, id)) continue;
    if (typeof models[id] !== 'string' || (models[id] !== '' && !validAgentModelId(id, models[id])))
      throw new Error('Invalid saved Agent model.');
  }
  const workspace: WorkspaceState = {
    version: 2,
    documents,
    activeDocumentId: state.activeDocumentId as string | null,
    provider: state.provider,
    effort: state.effort as ReasoningEffort,
    ...(agentEfforts && { agentEfforts }),
    ...(deepseekReasoning && { deepseekReasoning }),
    approvalMode: state.approvalMode,
    models: Object.fromEntries(modelKeys.map((id) => [id, models[id] as string])),
  };
  // Publish nothing from a partially accepted workspace.
  if (checked && admissions) {
    for (const [id, entry] of checked) admissions.set(id, entry);
  }
  return workspace;
}
