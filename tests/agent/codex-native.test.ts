import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { runAgent } from '../../server/agent/service.mjs';

type Options = NonNullable<Parameters<typeof runAgent>[5]>;
type NativeSession = NonNullable<Options['nativeSession']>;
const request = { sessionId: 'chat', model: 'fixture-model', effort: 'high' as const, context: {} };
const fixture =
  (mode: string): Options['resolve'] =>
  async () => ({
    file: process.execPath,
    args: [path.resolve('tests/fixtures/agent-codex-native-cli.mjs'), mode],
    env: process.env,
  });

function runTurn(
  nativeSession: NativeSession,
  resolve: Options['resolve'],
  emit: (event: { type: string; stage?: string; delta?: string }) => void,
  signal = new AbortController().signal,
  properties: Partial<typeof request> = {},
  capabilities?: Options['capabilities'],
) {
  return runAgent(
    'codex',
    {
      ...request,
      ...properties,
      prompt: 'Fixture request',
      history: [
        {
          role: 'user',
          text: nativeSession.continuing ? 'replay transcript marker' : 'initial transcript marker',
        },
      ],
    },
    process.cwd(),
    emit,
    signal,
    { nativeSession, resolve, capabilities, timeoutMs: 5000 },
  );
}

test('Codex carries a completed ephemeral conversation forward with native compaction and no history replay', async (t) => {
  const first: NativeSession = { continuing: false };
  const calls: number[] = [];
  const capabilities = (turn: number) => ({
    call: async () => {
      calls.push(turn);
      return { turn };
    },
  });
  assert.equal(
    (await runTurn(first, fixture('native'), () => {}, undefined, {}, capabilities(1))).outcome,
    'completed',
  );
  const session = first.session;
  assert.ok(session);
  assert.equal(session.isAvailable?.(), true);
  t.after(() => session.close());

  const noLaunch = async () => assert.fail('A continued turn must reuse its app-server process');
  const second: NativeSession = { continuing: true, session };
  await assert.rejects(
    runTurn(second, noLaunch, () => {}, undefined, { sessionId: 'other' }, capabilities(2)),
    /no longer running/,
  );
  const events: Parameters<Parameters<typeof runTurn>[2]>[0][] = [];
  assert.equal(
    (await runTurn(second, noLaunch, (event) => events.push(event), undefined, {}, capabilities(2)))
      .outcome,
    'completed',
  );
  assert.equal(second.session, session);
  assert.ok(events.some((event) => event.type === 'status' && event.stage === 'compacting'));
  assert.deepEqual(
    events.filter((event) => event.type.startsWith('context-')),
    [
      { type: 'context-compacted' },
      { type: 'context-usage', usedTokens: 32000, windowTokens: 128000 },
    ],
  );
  assert.deepEqual(
    events.filter((event) => event.type === 'text-delta').map((event) => event.delta),
    ['reply 2'],
  );
  assert.deepEqual(calls, [1, 2]);
});

test('Codex context usage alone cannot complete an empty reply or retain a session', async () => {
  const holder: NativeSession = { continuing: false };
  const events: { type: string }[] = [];
  const result = await runTurn(holder, fixture('usage-only'), (event) => events.push(event));
  assert.equal(result.outcome, 'failed');
  assert.ok(events.some((event) => event.type === 'context-usage'));
  assert.equal(holder.session, undefined);
});

test('Codex leaves unsupported runtimes and sessions without a native token window on full-history transport', async () => {
  for (const mode of ['old', 'no-window']) {
    const holder: NativeSession = { continuing: false };
    assert.equal((await runTurn(holder, fixture(mode), () => {})).outcome, 'completed');
    assert.equal(holder.session, undefined);
  }
});

for (const mode of ['old-early', 'old-started']) {
  test(`Codex keeps early context reports in turn order on full-history transport (${mode})`, async () => {
    const holder: NativeSession = { continuing: false };
    const events: { type: string }[] = [];
    const result = await runTurn(holder, fixture(mode), (event) => events.push(event));
    assert.equal(result.outcome, 'completed');
    assert.equal(holder.session, undefined);
    assert.deepEqual(
      events.filter((event) => event.type.startsWith('context-')),
      [
        { type: 'context-compacted' },
        { type: 'context-usage', usedTokens: 123 },
        ...(mode === 'old-started' ? [{ type: 'context-usage', usedTokens: 456 }] : []),
        { type: 'context-usage', usedTokens: 32000, windowTokens: 128000 },
      ],
    );
  });
}

for (const mode of ['old-reroute', 'reroute']) {
  test(`Codex reports a model change between counts only for its own turn (${mode})`, async (t) => {
    const first: NativeSession = { continuing: false };
    t.after(() => first.session?.close());
    const events: { type: string }[] = [];
    const collect = (event: { type: string }) => {
      if (event.type === 'agent-info' || event.type === 'context-usage') events.push(event);
    };
    const model = { model: 'model' };
    const initial = { type: 'agent-info', model: 'model', reasoningEffort: 'high' };
    const usage = { type: 'context-usage', usedTokens: 32000, windowTokens: 128000 };
    const result = await runTurn(first, fixture(mode), collect, undefined, model);
    assert.equal(result.outcome, 'completed');
    assert.deepEqual(events, [
      initial,
      { type: 'context-usage', usedTokens: 12000 },
      { type: 'agent-info', model: 'other' },
      usage,
    ]);
    if (mode === 'old-reroute') return assert.equal(first.session, undefined);

    assert.ok(first.session);
    events.length = 0;
    const second = { continuing: true, session: first.session };
    const noLaunch = async () => assert.fail('The original thread should still be available.');
    const resumed = await runTurn(second, noLaunch, collect, undefined, model);
    assert.equal(resumed.outcome, 'completed');
    assert.deepEqual(events, [initial, usage], 'A reroute must not change the thread model.');
  });
}

test('Codex closes a continued process when its originating turn is cancelled', async (t) => {
  const first: NativeSession = { continuing: false };
  assert.equal((await runTurn(first, fixture('cancel'), () => {})).outcome, 'completed');
  const session = first.session;
  assert.ok(session);
  assert.equal(session.isAvailable?.(), true);
  t.after(() => session.close());

  const second: NativeSession = { continuing: true, session };
  const controller = new AbortController();
  const result = await runTurn(
    second,
    fixture('cancel'),
    (event) => {
      if (event.type === 'text-delta') controller.abort();
    },
    controller.signal,
  );
  assert.equal(result.outcome, 'cancelled');
  assert.equal(second.session, undefined);
  assert.equal(session.isAvailable?.(), false);
});
