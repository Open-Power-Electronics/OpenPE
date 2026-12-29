import type { ChatOutcome, ChatTimings } from './chat-stream';
import { annotationContext, validateAnnotations, type AgentAnnotation } from './annotations';
import { displayName } from '../display-name';
import { agentFileMetadata, validateAgentFiles, type AgentFile } from './files';
import { validateDraftReferences, type DraftReference } from './references';
import { compactSessionTitle, validSuggestedTitle, withoutSessionTitle } from './session-title';

export type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
  errorText?: string;
  applied?: boolean;
  basis?: string;
  provider?: string;
  outcome?: ChatOutcome;
  timings?: ChatTimings;
  model?: string;
  references?: readonly DraftReference[];
  annotations?: AgentAnnotation[];
  files?: AgentFile[];
};

// Compare mounted messages without expanding attachments or serializing a full replay.
export function sameChatHistory(previous: readonly Message[], current: readonly Message[]) {
  if (previous === current) return true;
  return (
    previous.length === current.length &&
    previous.every((before, index) => {
      const after = current[index];
      return (
        before === after ||
        (before.id === after.id &&
          before.role === after.role &&
          before.text === after.text &&
          before.error === after.error &&
          before.outcome === after.outcome &&
          before.references === after.references &&
          before.files === after.files &&
          before.annotations === after.annotations)
      );
    })
  );
}

export function chatRequestHistory(messages: readonly Message[]) {
  const history: Pick<Message, 'role' | 'text'>[] = [];
  for (const message of messages) {
    if (message.error && message.outcome !== 'cancelled') continue;
    const { role, text, annotations, files } = message;
    const visibleText = withoutSessionTitle(text);
    if (!visibleText && !annotations?.length && !files?.length) continue;
    history.push({
      role,
      text:
        visibleText +
        (annotations?.length
          ? '\nPrevious annotation metadata (screenshots remain in the conversation UI; not reattached): ' +
            JSON.stringify(annotationContext(annotations))
          : '') +
        (files?.length
          ? '\nPrevious file metadata (contents not reattached): ' +
            JSON.stringify(agentFileMetadata(files)).replaceAll('<', '\\u003c')
          : ''),
    });
  }
  return history;
}

export type ChatSession = {
  id: string;
  name?: string;
  messages: Message[];
  draft: string;
  references?: readonly DraftReference[];
  annotations?: AgentAnnotation[];
  files?: AgentFile[];
  pinned?: true;
  archived?: true;
};

export type SessionAction = 'rename' | 'pin' | 'unpin' | 'archive' | 'restore' | 'delete';
export type SessionState = { sessions: ChatSession[]; activeSessionId: string };

export function openNewSession(
  state: SessionState,
  candidate: ChatSession,
  running: Readonly<Record<string, boolean>> = {},
): SessionState {
  const available = (session: ChatSession) =>
    !session.archived && !session.messages.length && running[session.id] !== true;
  const reusable =
    state.sessions.find((session) => session.id === state.activeSessionId && available(session)) ??
    state.sessions.findLast(available);
  if (reusable)
    return reusable.id === state.activeSessionId
      ? state
      : { ...state, activeSessionId: reusable.id };
  return {
    sessions: [...state.sessions, candidate],
    activeSessionId: candidate.id,
  };
}

export function updateSession(
  state: SessionState,
  id: string,
  action: Exclude<SessionAction, 'rename'>,
): SessionState {
  if (!state.sessions.some((session) => session.id === id)) return state;
  const sessions = state.sessions.flatMap((session) => {
    if (session.id !== id) return [session];
    if (action === 'delete') return [];
    const next = { ...session };
    if (action === 'pin') next.pinned = true;
    if (action === 'unpin') delete next.pinned;
    if (action === 'archive') next.archived = true;
    if (action === 'restore') delete next.archived;
    return [next];
  });
  let selected = sessions.find(
    (session) => session.id === state.activeSessionId && !session.archived,
  );
  selected ??= sessions.find((session) => !session.archived);
  if (!selected) {
    selected = createSession();
    sessions.push(selected);
  }
  return { sessions, activeSessionId: selected.id };
}

export function createSession(draft = '', files?: AgentFile[]): ChatSession {
  validateAgentFiles(files);
  return {
    id: crypto.randomUUID(),
    messages: [],
    draft,
    ...(files?.length && { files: structuredClone(files) }),
  };
}

/** An untouched conversation is only a place to start. Everything else is worth keeping. */
export function hasConversationContent(sessions: readonly ChatSession[]): boolean {
  return sessions.some(
    ({ messages, draft, name, annotations, files }) =>
      messages.length > 0 ||
      draft !== '' ||
      name !== undefined ||
      Boolean(annotations?.length || files?.length),
  );
}

/**
 * Conversations for a project that opens with recovered ones, stored sets (oldest first) or
 * both. A set that shares a conversation with a newer one is an earlier copy of it, and
 * recovery is newer than every stored set. Sets with nothing in common are all kept.
 */
export function joinConversations(
  recovered: SessionState | undefined,
  stored: readonly SessionState[],
  openIds: ReadonlySet<string>,
): SessionState | undefined {
  const sets = recovered ? [recovered] : [];
  const known = new Set(recovered?.sessions.map(({ id }) => id));
  for (const set of [...stored].reverse()) {
    if (set.sessions.some(({ id }) => known.has(id))) continue;
    for (const { id } of set.sessions) known.add(id);
    // IDs are unique across open projects. A copy that is open elsewhere gets its own.
    const renewed = new Map(
      set.sessions.map(({ id }) => [id, openIds.has(id) ? crypto.randomUUID() : id]),
    );
    sets.unshift({
      sessions: set.sessions.map((session) => ({ ...session, id: renewed.get(session.id)! })),
      activeSessionId: renewed.get(set.activeSessionId)!,
    });
  }
  const latest = sets.at(-1);
  return (
    latest && {
      sessions: sets.flatMap(({ sessions }) => sessions),
      activeSessionId: latest.activeSessionId,
    }
  );
}

export function renameSession(state: SessionState, id: string, value: string): SessionState {
  const name = displayName(value);
  return {
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === id && session.name !== name ? { ...session, name } : session,
    ),
  };
}

export function sessionTitle(session: ChatSession): string {
  if (session.name !== undefined) return session.name;
  const message = session.messages.find((message) => message.role === 'user');
  const prompt = message?.text || message?.annotations?.[0]?.comment || message?.files?.[0]?.name;
  return compactSessionTitle(prompt?.trim().replace(/\s+/g, ' ') || 'New session');
}

export function applySuggestedSessionTitle(
  sessions: ChatSession[],
  id: string,
  messageId: string,
  value: string,
): ChatSession[] {
  const title = validSuggestedTitle(value);
  if (!title) return sessions;
  return sessions.map((session) =>
    session.id === id &&
    session.name === undefined &&
    session.messages.some(
      (message) =>
        message.id === messageId && message.role === 'assistant' && message.outcome === 'completed',
    )
      ? { ...session, name: title }
      : session,
  );
}

export function restoreSessions(state: { sessions?: ChatSession[]; activeSessionId?: string }): {
  sessions: ChatSession[];
  activeSessionId: string;
} {
  const sessions = state.sessions;
  const ids = new Set<string>();
  if (!Array.isArray(sessions) || !sessions.length) throw new Error('Invalid saved sessions.');
  for (const session of sessions) {
    if (
      !session ||
      typeof session.id !== 'string' ||
      !session.id ||
      ids.has(session.id) ||
      typeof session.draft !== 'string' ||
      !Array.isArray(session.messages) ||
      (session.pinned !== undefined && session.pinned !== true) ||
      (session.archived !== undefined && session.archived !== true) ||
      session.messages.some(
        (message) =>
          !message ||
          typeof message.id !== 'string' ||
          !['user', 'assistant'].includes(message.role) ||
          typeof message.text !== 'string',
      )
    ) {
      throw new Error('Invalid saved sessions. The recovery file was preserved.');
    }
    ids.add(session.id);
    if (
      session.name !== undefined &&
      (typeof session.name !== 'string' || displayName(session.name) !== session.name)
    )
      throw new Error('Invalid saved conversation name. The recovery file was preserved.');
    validateDraftReferences(session.draft, session.references);
    validateAnnotations(session.annotations);
    validateAgentFiles(session.files);
    for (const message of session.messages) {
      if (message.role !== 'user' && message.references !== undefined)
        throw new Error('Only user messages can have design references.');
      validateDraftReferences(message.text, message.references);
      validateAnnotations(message.annotations);
      if (message.role !== 'user' && message.files !== undefined)
        throw new Error('Only user messages can have file attachments.');
      validateAgentFiles(message.files);
    }
  }
  if (typeof state.activeSessionId !== 'string' || !ids.has(state.activeSessionId))
    throw new Error('The active conversation is missing from the saved sessions.');
  if (sessions.find((session) => session.id === state.activeSessionId)?.archived)
    throw new Error('The active conversation cannot be archived.');
  return {
    sessions,
    activeSessionId: state.activeSessionId,
  };
}
