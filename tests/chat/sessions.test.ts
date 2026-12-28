import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chatRequestHistory,
  createSession,
  hasConversationContent,
  joinConversations,
  openNewSession,
  renameSession,
  restoreSessions,
  sameChatHistory,
  sessionTitle,
  updateSession,
  type Message,
  type SessionState,
} from '../../lib/agent/chat-sessions';

test('steered history detects earlier edits even when the last accepted input is unchanged', () => {
  const prompt: Message = {
    id: 'prompt',
    role: 'user',
    text: 'Check the resistor.',
    files: [{ kind: 'text', name: 'values.txt', text: 'R1 10 Ω' }],
  };
  const reply: Message = { id: 'reply', role: 'assistant', text: 'Checking R1.' };
  const first: Message = { id: 'first', role: 'user', text: 'Use 5 V.' };
  const last: Message = { id: 'last', role: 'user', text: 'Include power.' };
  const messages = [prompt, reply, first, last];
  assert.ok(sameChatHistory(messages, messages));
  assert.ok(sameChatHistory(messages, [prompt, { ...reply, applied: true }, first, last]));
  for (const changed of [
    [{ ...prompt, text: 'Check the capacitor.' }, reply, first, last],
    [{ ...prompt, files: [] }, reply, first, last],
    [prompt, { ...reply, error: true }, first, last],
    [prompt, reply, { ...first, id: 'replacement' }, last],
    [prompt, first, reply, last],
    [prompt, reply, last],
    [prompt, reply, first, { ...last, text: 'Include current.' }],
  ])
    assert.equal(sameChatHistory(messages, changed), false);
});

test('request history includes all eligible entries in conversation order', () => {
  const older: Message = {
    id: 'older',
    role: 'assistant',
    text: 'The first reply',
  };
  const turns = Array.from({ length: 24 }, (_, index): Message => ({
    id: `turn-${index}`,
    role: 'user',
    text: `Turn ${index}`,
  }));
  const title = '```openpe_session\n{"title":"Private title metadata"}\n```';
  const history = chatRequestHistory([
    older,
    ...turns,
    { id: 'title-only', role: 'assistant', text: title },
    {
      id: 'cancelled',
      role: 'assistant',
      text: `${title}\nPartial`,
      error: true,
      outcome: 'cancelled',
    },
    { id: 'failed', role: 'assistant', text: 'Provider failure', error: true, outcome: 'failed' },
  ]);
  assert.deepEqual(history, [
    { role: older.role, text: older.text },
    ...turns.map(({ role, text }) => ({ role, text })),
    { role: 'assistant', text: 'Partial' },
  ]);
});

test('conversation rename retains messages, draft, identity, flags and active selection', () => {
  const session = { ...createSession('Unsent draft'), pinned: true as const };
  const other = createSession();
  const state = { sessions: [session, other], activeSessionId: other.id };
  const renamed = renameSession(state, session.id, '  Power stage review  ');
  assert.equal(sessionTitle(renamed.sessions[0]), 'Power stage review');
  assert.equal(renamed.sessions[0].id, session.id);
  assert.equal(renamed.sessions[0].draft, session.draft);
  assert.equal(renamed.sessions[0].messages, session.messages);
  assert.equal(renamed.sessions[0].pinned, true);
  assert.equal(renamed.sessions[1], other);
  assert.equal(renamed.activeSessionId, other.id);
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(renamed))), renamed);
  assert.equal(sessionTitle(session), 'New session');
  for (const name of ['', '  ', 'a\nb', 'a'.repeat(121)])
    assert.throws(() => renameSession(state, session.id, name), /Use a name/);
  for (const name of [42, '', ' leading', 'a\nb', 'a'.repeat(121)])
    assert.throws(() => restoreSessions({ ...state, sessions: [{ ...session, name }] } as never));
});

test('opening an unused conversation repeatedly preserves its identity, draft and pin', () => {
  const idle = {
    ...createSession('Keep this unsent draft'),
    pinned: true as const,
    annotations: [],
  };
  const initial = { sessions: [idle], activeSessionId: idle.id };
  let state: SessionState = initial;
  for (let index = 0; index < 20; index++) state = openNewSession(state, createSession());
  assert.equal(state, initial);
  assert.equal(state.sessions[0], idle);
  assert.equal(state.sessions[0].draft, 'Keep this unsent draft');
  assert.deepEqual(restoreSessions(state), initial);
});

test('New session reuses its latest visible idle conversation and prefers the active one', () => {
  const used = createSession();
  used.messages.push({ id: 'message', role: 'user', text: 'Started conversation' });
  const first = createSession('Earlier draft');
  const latest = createSession('Latest draft');
  const archived = { ...createSession('Archived draft'), archived: true as const };
  const sessions = [used, first, latest, archived];
  const result = openNewSession({ sessions, activeSessionId: used.id }, createSession());
  assert.equal(result.sessions, sessions);
  assert.equal(result.activeSessionId, latest.id);
  const activeIdle = { sessions, activeSessionId: first.id };
  assert.equal(openNewSession(activeIdle, createSession()), activeIdle);
  const running = openNewSession({ sessions, activeSessionId: latest.id }, createSession(), {
    [latest.id]: true,
  });
  assert.equal(running.activeSessionId, first.id);
  assert.equal(running.sessions, sessions);
});

test('started, archived and running conversations retain their data when a new session is needed', () => {
  const used = createSession();
  used.messages.push({ id: 'message', role: 'assistant', text: 'Provider error' });
  assert.equal(
    sessionTitle(used),
    'New session',
    'The displayed title is not the reuse criterion.',
  );
  const archived = { ...createSession('Archived draft'), archived: true as const };
  const running = createSession('Submission in progress');
  const initial = { sessions: [used, archived, running], activeSessionId: used.id };
  const candidate = createSession();
  const result = openNewSession(initial, candidate, { [running.id]: true });
  assert.equal(result.activeSessionId, candidate.id);
  assert.deepEqual(result.sessions, [...initial.sessions, candidate]);
  assert.equal(result.sessions[0], used);
  assert.equal(result.sessions[1], archived);
  assert.equal(result.sessions[2], running);
  assert.equal(initial.sessions.length, 3);
  assert.equal(openNewSession(result, createSession()), result);
});

test('sessions preserve identities, messages, drafts and active selection through recovery', () => {
  const first = createSession('draft one');
  const second = createSession('draft two');
  assert.notEqual(first.id, second.id);
  first.messages.push({ id: 'message', role: 'user', text: 'Explain this circuit' });
  const state = { sessions: [first, second], activeSessionId: second.id };
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(state))), state);
  assert.equal(sessionTitle(first), 'Explain this circuit');
  assert.equal(sessionTitle(second), 'New session');
  assert.deepEqual(second.messages, []);
});

test('pin, archive, restore and delete preserve other conversations and retain an active visible session', () => {
  const first = createSession('Keep this draft');
  first.messages.push({ id: 'prompt', role: 'user', text: 'First conversation' });
  const second = createSession('Independent draft');
  const initial = { sessions: [first, second], activeSessionId: first.id };
  const pinned = updateSession(initial, first.id, 'pin');
  assert.equal(pinned.sessions[0].pinned, true);
  assert.equal(pinned.sessions[1], second);
  assert.equal(first.pinned, undefined);
  const archived = updateSession(pinned, first.id, 'archive');
  assert.equal(archived.activeSessionId, second.id);
  assert.equal(archived.sessions[0].archived, true);
  assert.equal(archived.sessions[0].messages, first.messages);
  assert.equal(archived.sessions[0].draft, first.draft);
  assert.deepEqual(restoreSessions(JSON.parse(JSON.stringify(archived))), archived);
  const restored = updateSession(archived, first.id, 'restore');
  assert.equal(restored.sessions[0].archived, undefined);
  assert.equal(restored.sessions[0].pinned, true);
  assert.equal(restored.activeSessionId, second.id);
  const unpinned = updateSession(restored, first.id, 'unpin');
  assert.equal('pinned' in unpinned.sessions[0], false);
  const deleted = updateSession(unpinned, first.id, 'delete');
  assert.deepEqual(deleted, { sessions: [second], activeSessionId: second.id });
  assert.equal(updateSession(initial, 'missing', 'delete'), initial);
  for (const action of ['archive', 'delete'] as const) {
    const result = updateSession(
      { sessions: [first], activeSessionId: first.id },
      first.id,
      action,
    );
    const selected = result.sessions.find((session) => session.id === result.activeSessionId)!;
    assert.notEqual(selected.id, first.id);
    assert.equal(selected.archived, undefined);
    assert.equal(selected.draft, '');
    assert.deepEqual(selected.messages, []);
    assert.deepEqual(restoreSessions(result), result);
  }
});

test('recovery rejects malformed conversation flags and archived active conversations', () => {
  const session = createSession();
  for (const field of ['pinned', 'archived']) {
    for (const value of [false, 'true', 1, null]) {
      assert.throws(
        () =>
          restoreSessions({
            sessions: [{ ...session, [field]: value }],
            activeSessionId: session.id,
          }),
        /Invalid saved sessions/,
      );
    }
  }
  assert.throws(
    () =>
      restoreSessions({ sessions: [{ ...session, archived: true }], activeSessionId: session.id }),
    /cannot be archived/,
  );
});

test('session recovery rejects retired message-only state and broken active selections', () => {
  const messages = [{ id: 'user', role: 'user' as const, text: 'Legacy prompt' }];
  assert.throws(
    () => restoreSessions({ sessions: undefined, ...{ messages } }),
    /Invalid saved sessions/,
  );
  const session = createSession();
  assert.throws(() => restoreSessions({ sessions: [session, session] }), /Invalid saved sessions/);
  assert.throws(() => restoreSessions({ sessions: [] }), /Invalid saved sessions/);
  assert.throws(() => restoreSessions({ sessions: [session] }), /active conversation/);
  assert.throws(
    () => restoreSessions({ sessions: [session], activeSessionId: 'missing' }),
    /active conversation/,
  );
});

test('anything beyond an untouched conversation is worth keeping', () => {
  const empty = createSession();
  assert.equal(hasConversationContent([]), false);
  assert.equal(hasConversationContent([empty, { ...empty, id: 'pinned', pinned: true }]), false);
  assert.equal(hasConversationContent([{ ...empty, annotations: [], files: [] }]), false);
  for (const content of [
    { draft: 'Check the load step' },
    { name: 'Loop gain' },
    { messages: [{ id: 'question', role: 'user' as const, text: '' }] },
    { files: [{ kind: 'text' as const, name: 'limits.txt', text: '3 A' }] },
    { annotations: [{} as never] },
  ])
    assert.equal(hasConversationContent([empty, { ...empty, ...content }]), true);
});

test('a project opens with its stored conversations, and recovery wins over an older copy', () => {
  const state = (...ids: string[]): SessionState => ({
    sessions: ids.map((id) => ({ id, messages: [], draft: `Draft ${id}` })),
    activeSessionId: ids.at(-1)!,
  });
  const none = new Set<string>();
  assert.equal(joinConversations(undefined, [], none), undefined);
  assert.deepEqual(joinConversations(undefined, [state('a', 'b')], none), state('a', 'b'));

  const recovered = { ...state('b', 'c'), source: 'project source', dirty: true };
  assert.deepEqual(joinConversations(recovered, [], none), state('b', 'c'));
  assert.deepEqual(
    joinConversations(recovered, [state('a', 'b')], none),
    state('b', 'c'),
    'A copy left by an interrupted move returns neither old text nor deleted conversations.',
  );
  assert.deepEqual(
    joinConversations(recovered, [state('x', 'y'), state('a', 'b')], none),
    state('x', 'y', 'b', 'c'),
    'Conversations from another opening are kept as well.',
  );
  const newer = { ...state('b', 'd'), activeSessionId: 'b' };
  assert.deepEqual(
    joinConversations(undefined, [state('x'), state('a', 'b'), newer], none),
    { ...state('x', 'b', 'd'), activeSessionId: 'b' },
    'The newest of two copies counts, and it decides the selection.',
  );

  // Two open projects can never share an ID. The copy stays complete under its own.
  const copy = joinConversations(undefined, [state('a', 'b')], new Set(['b', 'c']))!;
  assert.deepEqual(
    copy.sessions.map(({ draft }) => draft),
    ['Draft a', 'Draft b'],
  );
  assert.equal(copy.sessions[0].id, 'a');
  assert.notEqual(copy.sessions[1].id, 'b');
  assert.equal(copy.activeSessionId, copy.sessions[1].id);
});
