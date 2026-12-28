import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerAgentNotifications } from '../../electron/agent-notifications.cjs';
import { notificationProjectId, shouldNotifyAgentTurn } from '../../lib/agent/notifications';
import { createProject, serializeProject } from '../../lib/project/model';
import { createSession } from '../../lib/agent/chat-sessions';
import { defaultAgentPreferences } from '../../lib/workspace-state';
import { createWorkspaceRecoveryStore } from '../../server/workspace-storage.mjs';
import { sessionTitle } from '../../server/generated/workspace-format.mjs';

const bodies = {
  completed: 'Turn completed.',
  failed: 'Turn failed.',
  question: 'Waiting for your answer.',
  review: 'Waiting for your approval.',
  'completed-review': 'Waiting for your approval.',
} as const;

for (const state of Object.keys(bodies) as (keyof typeof bodies)[]) {
  test(`Agent ${state} respects the switch, window focus and conversation visibility`, () => {
    for (const enabled of [true, false])
      for (const foreground of [true, false])
        for (const presented of [true, false]) {
          assert.equal(
            shouldNotifyAgentTurn(state, enabled, foreground, presented),
            enabled && (!foreground || !presented),
            JSON.stringify({ state, enabled, foreground, presented }),
          );
        }
    assert.equal(shouldNotifyAgentTurn(undefined, true, false, false), false);
  });
}

test('notification clicks require the original open project and an unarchived conversation', () => {
  const session = createSession();
  const other = { state: { id: 'other', sessions: [createSession()] } };
  const project = { state: { id: 'original', sessions: [session] } };
  const documents = [other, project];
  const id = notificationProjectId(documents, session.id);
  assert.equal(id, project.state.id);
  assert.equal(notificationProjectId([other], session.id), undefined);
  session.archived = true;
  assert.equal(notificationProjectId(documents, session.id), undefined);
  delete session.archived;
  project.state.sessions = [createSession()];
  assert.equal(notificationProjectId(documents, session.id), undefined);
});

function desktop() {
  const calls: unknown[] = [];
  const shown: Notification[] = [];
  const controls = { enabled: true, focused: false, minimized: false, supported: true };
  class Notification extends EventEmitter {
    static isSupported() {
      return controls.supported;
    }
    constructor(readonly options: unknown) {
      super();
    }
    show() {
      shown.push(this);
    }
    close() {
      this.emit('close');
    }
  }
  const win = {
    isDestroyed: () => false,
    isFocused: () => controls.focused,
    isMinimized: () => controls.minimized,
    isVisible: () => true,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
    webContents: {
      mainFrame: {},
      send: (...args: unknown[]) => calls.push(args),
    },
  };
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  type Handler = (...args: unknown[]) => unknown;
  const handlers = new Map<string, Handler>();
  const host = registerAgentNotifications({
    ipcMain: { handle: (name: string, fn: Handler) => handlers.set(name, fn) },
    authorize: (source: typeof event) => {
      if (source.sender !== win.webContents || source.senderFrame !== win.webContents.mainFrame)
        throw Error('Unauthorized window.');
    },
    win,
    Notification,
    enabled: () => controls.enabled,
    sessionTitle,
  });
  const session = createSession();
  session.messages.push(
    { id: 'prompt', role: 'user', text: 'Check output voltage' },
    {
      id: 'answer',
      role: 'assistant',
      text: 'Private reply and design content',
      outcome: 'completed',
    },
  );
  const doc = {
    id: crypto.randomUUID(),
    source: serializeProject(createProject()),
    sourceDraft: null,
    dirty: false,
    filename: 'fixture.kicad_pro',
    activeSessionId: session.id,
    sessions: [session],
  };
  const recovery = createWorkspaceRecoveryStore('unused', { write: async () => {} });
  const capture = () =>
    recovery.writeEncoded(
      JSON.stringify({
        version: 2,
        documents: [doc],
        activeDocumentId: doc.id,
        ...defaultAgentPreferences,
      }),
      host.capture,
    );
  const notify = handlers.get('openpe:notify-agent-turn')!;
  const present = handlers.get('openpe:presented-agent-session')!;
  const status = handlers.get('openpe:agent-notification-status')!;
  return { event, session, capture, host, shown, controls, notify, present, status, calls };
}

test('the main frame can only request fixed bodies by current validated conversation ID', async () => {
  const { event, session, capture, shown, controls, notify, present, status, calls } = desktop();
  const id = session.id;
  assert.throws(() => notify(event, id, 'completed'), /Invalid/);
  await capture();
  for (const other of [
    { ...event, senderFrame: {} },
    { ...event, sender: {} },
  ]) {
    assert.throws(() => notify(other, id, 'completed'), /Unauthorized/);
    assert.throws(() => present(other, id), /Unauthorized/);
    assert.throws(() => status(other), /Unauthorized/);
  }
  for (const args of [
    ['missing', 'completed'],
    [id, 'cancelled'],
    [id, 'constructor'],
    [id, {}],
    [id, 'completed', 'arbitrary title'],
    [{ id, title: 'injected' }, 'completed'],
  ])
    assert.throws(() => notify(event, ...args), /Invalid/);
  assert.throws(() => present(event, 'x'.repeat(81)), /Invalid/);
  assert.throws(() => status(event, 'extra'), /no arguments/);
  assert.equal(shown.length, 0);
  for (const [state, body] of Object.entries(bodies)) {
    session.messages[1].id = 'turn-' + state;
    const outcome = state === 'completed-review' ? 'completed' : state;
    session.messages[1].outcome =
      outcome === 'completed' || outcome === 'failed' ? outcome : undefined;
    await capture();
    session.name = 'Current title Ω ' + state;
    await capture();
    notify(event, id, state);
    assert.deepEqual(shown.at(-1)?.options, { title: session.name, body });
    session.messages[1].outcome ??= 'completed';
    await capture();
    notify(event, id, 'completed');
  }
  assert.equal(shown.length, Object.keys(bodies).length);
  controls.minimized = true;
  shown.at(-1)!.emit('close', { reason: 'timedOut' });
  shown.at(-1)!.emit('click');
  assert.deepEqual(calls, ['restore', 'show', 'focus', ['openpe:agent-notification', id]]);
});

test('notification titles require valid design references in drafts and sent messages', async () => {
  const { event, session, capture, shown, notify } = desktop();
  const ref = { kind: 'component', id: 'part', sheetId: 'sheet', label: 'Q1', start: 0 } as const;
  session.references = [ref];
  session.draft = '@Q10';
  assert.throws(capture, /Invalid design references/);
  session.draft = '@Q1';
  session.messages[0].references = [ref];
  assert.throws(capture, /Invalid design references/);
  assert.throws(() => notify(event, session.id, 'completed'), /Invalid Agent notification/);

  session.messages[0].text = '@Q1… check gate voltage';
  await capture();
  notify(event, session.id, 'completed');
  assert.deepEqual(
    shown.map((item) => item.options),
    [{ title: '@Q1… check gate voltage', body: bodies.completed }],
  );
});

test('a queued prompt starting before delivery retains separate turn identities', async () => {
  const { event, session, capture, shown, notify } = desktop();
  session.messages.push({ id: 'queued', role: 'assistant', text: '' });
  await capture();
  notify(event, session.id, 'completed');
  notify(event, session.id, 'question');
  session.messages.at(-1)!.outcome = 'completed';
  await capture();
  notify(event, session.id, 'completed');
  assert.deepEqual(
    shown.map((item) => item.options),
    [
      { title: 'Check output voltage', body: bodies.completed },
      { title: 'Check output voltage', body: bodies.question },
    ],
  );
});

test('a delayed proposal alert leaves the next queued turn eligible', async () => {
  const { event, session, capture, shown, notify } = desktop();
  session.messages.push({ id: 'queued', role: 'assistant', text: '' });
  await capture();
  notify(event, session.id, 'completed-review');
  notify(event, session.id, 'completed');
  assert.equal(shown.length, 1);
  session.messages.at(-1)!.outcome = 'completed';
  await capture();
  notify(event, session.id, 'completed');
  assert.deepEqual(
    shown.map((item) => item.options),
    [
      { title: 'Check output voltage', body: bodies.review },
      { title: 'Check output voltage', body: bodies.completed },
    ],
  );
});

test('focus is checked at delivery, and replacing the workspace invalidates old clicks', async () => {
  const { event, session, capture, host, shown, controls, notify, present, calls } = desktop();
  await capture();
  present(event, session.id);
  controls.focused = true;
  notify(event, session.id, 'completed');
  present(event, null);
  controls.enabled = false;
  notify(event, session.id, 'completed');
  assert.equal(shown.length, 0);
  controls.enabled = true;
  notify(event, session.id, 'completed');
  assert.deepEqual(shown[0].options, { title: 'Check output voltage', body: bodies.completed });
  host.clear();
  await capture();
  shown[0].emit('click');
  assert.deepEqual(calls, []);
  session.name = 'bad\ntitle';
  assert.throws(capture);
});

test('unsupported notifications and reported denial prevent further delivery attempts', async () => {
  const { event, session, capture, shown, controls, notify, status } = desktop();
  await capture();
  controls.supported = false;
  assert.equal(status(event), 'unsupported');
  notify(event, session.id, 'failed');
  assert.equal(shown.length, 0);
  controls.supported = true;
  assert.equal(status(event), 'unknown');
  notify(event, session.id, 'failed');
  shown[0].emit('failed', {}, 'Permission denied');
  session.messages[1].id = 'another-turn';
  await capture();
  notify(event, session.id, 'completed');
  assert.equal(status(event), 'denied');
  assert.equal(shown.length, 1);
});
