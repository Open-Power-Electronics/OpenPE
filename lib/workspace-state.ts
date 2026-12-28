import { importDocument, projectFilename } from './project/model';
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

// Recovery posts often change only a conversation or pending draft. Reuse only
// successful validations of exactly the same source. Envelope, draft and
// session validation still run on every post. No mutable Project is retained.
const validatedRecoverySources = new Set<string>();
const maxValidatedRecoverySources = maxOpenProjects * 2;
// Bound retained keys to eight million UTF-16 characters (about 16 MiB), as well
// as the entry count. Oversized individual keys are validated without retention.
const maxRecoverySourceCharacters = 8_000_000;
let recoverySourceCharacters = 0;
function validateRecoveryProject(source: string) {
  if (validatedRecoverySources.delete(source)) {
    validatedRecoverySources.add(source);
    return;
  }
  importDocument(source);
  if (source.length > maxRecoverySourceCharacters) return;
  validatedRecoverySources.add(source);
  recoverySourceCharacters += source.length;
  while (
    validatedRecoverySources.size > maxValidatedRecoverySources ||
    recoverySourceCharacters > maxRecoverySourceCharacters
  ) {
    const oldest = validatedRecoverySources.values().next().value!;
    validatedRecoverySources.delete(oldest);
    recoverySourceCharacters -= oldest.length;
  }
}
export function restoreWorkspace(value: unknown): WorkspaceState {
  const state = object(value);
  if (state.version !== 2) throw new Error('Unsupported workspace version.');
  if (Object.keys(state).some((key) => !workspaceFields.has(key as keyof WorkspaceState)))
    throw new Error('Unsupported workspace recovery field.');
  const entries = state.documents;
  if (!Array.isArray(entries) || entries.length > maxOpenProjects)
    throw new Error('Invalid open project list.');
  const ids = new Set<string>(),
    sessionIds = new Set<string>();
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
    if (typeof doc.source !== 'string') throw new Error('Invalid project source.');
    validateRecoveryProject(doc.source);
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
      validateRecoveryProject(saveBaseline);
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
      source: doc.source,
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
  return {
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
}
