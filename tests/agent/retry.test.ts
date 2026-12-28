import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Chat from '../../components/agent/Chat';
import { createSession, restoreSessions } from '../../lib/agent/chat-sessions';
import { emptyCircuit } from '../../lib/circuit';
import { annotationFixture } from '../fixtures/annotation';

const noop = () => {};

test('Retry belongs to the original prompt of each failed or stopped turn after recovery', () => {
  const session = createSession('A different draft');
  session.messages = [
    { id: 'prompt', role: 'user', text: 'Check R1' },
    { id: 'failed', role: 'assistant', text: '', outcome: 'failed', error: true },
    { id: 'steer', role: 'user', text: 'Only check the output' },
    { id: 'capture', role: 'user', text: '', annotations: [annotationFixture()] },
    { id: 'stopped', role: 'assistant', text: 'Partial', outcome: 'cancelled', error: true },
    { id: 'file', role: 'user', text: '', files: [{ kind: 'text', name: 'a.txt', text: 'R2' }] },
    { id: 'interrupted', role: 'assistant', text: '', outcome: 'cancelled', error: true },
    { id: 'answered', role: 'user', text: 'Check R3' },
    { id: 'complete', role: 'assistant', text: 'Done', outcome: 'completed' },
    { id: 'pending', role: 'user', text: 'Check R4' },
    { id: 'unfinished', role: 'assistant', text: '' },
  ];
  const [restored] = restoreSessions(
    JSON.parse(JSON.stringify({ sessions: [session], activeSessionId: session.id })),
  ).sessions;
  const render = (active: boolean, sidebarVisible: boolean) =>
    renderToStaticMarkup(
      createElement(Chat, {
        doc: emptyCircuit(),
        agents: [],
        provider: 'codex',
        effort: 'low',
        setEffort: noop,
        approvalMode: 'review',
        setApprovalMode: noop,
        model: '',
        setModel: noop,
        messages: restored.messages,
        setMessages: noop,
        onSettings: noop,
        onApply: () => false,
        active,
        sidebarVisible,
        sessionId: restored.id,
        conversationTitle: 'Check the resistors',
        input: restored.draft,
        setInput: noop,
        onRunningChange: noop,
        annotations: [],
        setAnnotations: noop,
      }),
    );
  const articles = render(true, true).split('<article ').slice(1);
  assert.deepEqual(
    articles
      .filter((html) => html.includes('aria-label="Retry"'))
      .map((html) => html.match(/data-message-id="([^"]+)"/)?.[1]),
    ['prompt', 'capture', 'file'],
  );
  for (const html of [render(false, true), render(true, false)])
    assert.doesNotMatch(html, /aria-label="Retry"/);
});
