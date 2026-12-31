import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { listAgentModels } from '../../server/agent/models.mjs';
import { runAgent, runRawAgent } from '../../server/agent/service.mjs';
import { antigravityToolGate } from '../../server/agent/antigravity.mjs';
import { annotationFixture } from '../fixtures/annotation';
import { defaultAgentPreferences, restoreWorkspace } from '../../lib/workspace-state';
import { restoreWorkspace as restoreService } from '../../server/generated/workspace-format.mjs';
import type { ChatEvent } from '../../lib/agent/chat-stream';

const fixture = path.resolve('tests/fixtures/antigravity-acp.mjs');
const setup = (mode: string) => ({
  resolve: async () => ({
    file: process.execPath,
    args: [fixture, mode],
    env: {
      ...process.env,
      OPENPE_AGENT_BRIDGE_TOKEN: 'untrusted',
      OPENPE_QUESTIONS_TOKEN: 'untrusted',
    },
  }),
});
const list = (mode: string, model?: string) =>
  listAgentModels('antigravity', process.cwd(), new AbortController().signal, {
    ...setup(mode),
    model,
  });
const endpoint = 'http://127.0.0.1:12345/api/agent-';
const run = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const questions = {
  url: endpoint + 'questions/' + run,
  token: 'a'.repeat(64),
  ask: async () => ({}),
};
const capabilities = {
  url: endpoint + 'tools/' + run,
  token: 'b'.repeat(64),
  call: async () => ({}),
};
const request = {
  prompt: 'fixture prompt',
  model: 'model two',
  effort: 'xhigh' as const,
  context: {},
};

test('Antigravity never authorizes a persistent rule, unrelated MCP server, generic dispatcher or display title', () => {
  const gate = antigravityToolGate({ name: 'openpe123' }, capabilities, questions);
  const name = 'mcp_openpe123_openpe_execute';
  const options = [
    { kind: 'allow_once', optionId: 'allow' },
    { kind: 'reject_once', optionId: 'deny' },
  ];
  const toolCall = { name, toolCallId: 'one', title: name };
  for (const other of [
    'run_command',
    'mcp_other_openpe_execute',
    'call_mcp_tool',
    'openpe_execute',
    'read_url_content',
    'view_file',
    'ask_question',
  ]) {
    assert.equal(gate({ toolCall: { ...toolCall, name: other }, options }), undefined);
  }
  assert.equal(
    gate({ toolCall, options: [{ kind: 'allow_always', optionId: 'allow' }, options[1]] }),
    undefined,
  );
  assert.deepEqual(gate({ toolCall, options }), { outcome: 'selected', optionId: 'allow' });
  assert.equal(gate({ toolCall, options }), undefined);
});

test('Antigravity retains its ACP process with fresh tools and no transcript replay', async (t) => {
  type Native = NonNullable<NonNullable<Parameters<typeof runAgent>[5]>['nativeSession']>;
  const first: Native = { continuing: false };
  const turn = (nativeSession: Native) =>
    runAgent(
      'antigravity',
      {
        ...request,
        annotations: [annotationFixture()],
        history: [{ role: 'user', text: 'history marker' }],
      },
      process.cwd(),
      () => {},
      new AbortController().signal,
      {
        ...setup('resident'),
        nativeSession,
        questions: { ...questions, token: (nativeSession.continuing ? 'c' : 'a').repeat(64) },
        capabilities: {
          ...capabilities,
          token: (nativeSession.continuing ? 'd' : 'b').repeat(64),
        },
      },
    );
  assert.equal((await turn(first)).outcome, 'completed');
  const session = first.session;
  assert.ok(session);
  t.after(() => session.close());
  const next = { continuing: true, session };
  assert.equal((await turn(next)).outcome, 'completed');
  assert.equal(next.session, session);
  await session.close();
  assert.equal(session.isAvailable?.(), false);
  await assert.rejects(turn(next), /verify the active OpenPE agent session/);
});

test('Antigravity reads model-specific ACP thinking levels and preserves its catalog default', async () => {
  const catalog = await list('read', 'model two');
  assert.equal(catalog.defaultModel, 'model one');
  const saved = await listAgentModels('antigravity', process.cwd(), new AbortController().signal, {
    ...setup('grouped'),
    preferredModel: 'model two',
  });
  assert.deepEqual(saved, catalog);
  assert.deepEqual(
    catalog.models.map(({ efforts }: { efforts?: string[] }) => efforts),
    [
      ['low', 'medium'],
      ['low', 'xhigh', 'max'],
    ],
  );
  await assert.rejects(list('read', 'unknown'), /not advertised/);
  await assert.rejects(list('old'), /Update Antigravity/);
  await assert.rejects(
    list('auth'),
    (error: Error) => error.message.includes('agy login') && !error.message.includes('secret'),
  );
});

test('Antigravity selects exact models and levels, accepts images and isolates Workbench and Raw MCP servers', async () => {
  for (const mode of ['bridged', 'raw']) {
    const events: ChatEvent[] = [];
    const emit = (event: ChatEvent) => events.push(event);
    const signal = new AbortController().signal;
    const result =
      mode === 'raw'
        ? await runRawAgent('antigravity', request, emit, signal, { ...setup(mode), questions })
        : await runAgent(
            'antigravity',
            { ...request, annotations: [annotationFixture()] },
            process.cwd(),
            emit,
            signal,
            { ...setup(mode), questions, capabilities },
          );
    assert.equal(result.outcome, 'completed');
    assert.deepEqual(
      events.filter((event) => event.type === 'context-usage'),
      mode === 'bridged'
        ? [{ type: 'context-usage', usedTokens: 16000, windowTokens: 256000 }]
        : [],
    );
    assert.deepEqual(
      events.filter((e) => e.type === 'text-delta').map((e) => e.delta),
      ['one', ' two'],
    );
    assert.deepEqual(
      events.find((e) => e.type === 'agent-info'),
      { type: 'agent-info', model: 'model two', reasoningEffort: 'xhigh' },
    );
  }
});

test('Antigravity rejects clamped effort and cancels streaming without accepting late text', async () => {
  await assert.rejects(
    runAgent(
      'antigravity',
      request,
      process.cwd(),
      () => {},
      new AbortController().signal,
      setup('clamp'),
    ),
    /did not apply/,
  );
  const control = new AbortController();
  const result = await runAgent(
    'antigravity',
    request,
    process.cwd(),
    (e) => {
      if (e.type === 'text-delta') control.abort();
    },
    control.signal,
    setup('cancel'),
  );
  assert.equal(result.outcome, 'cancelled');
});

test('workspace recovery preserves absent and explicit Antigravity preferences without inferring models', () => {
  const state = { version: 2, documents: [], activeDocumentId: null, ...defaultAgentPreferences };
  const { antigravity, ...models } = state.models;
  assert.equal(antigravity, '');
  for (const restore of [restoreWorkspace, restoreService]) {
    assert.deepEqual(restore({ ...state, models }).models, models);
    const active = {
      ...state,
      provider: 'antigravity',
      effort: 'xhigh',
      models: { ...models, antigravity: 'model two' },
    };
    assert.deepEqual(restore(active), active);
    assert.throws(
      () => restore({ ...active, models: { ...models, antigravity: 'x\n' } }),
      /Invalid saved Agent model/,
    );
  }
});
