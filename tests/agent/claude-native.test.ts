import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { runAgent } from '../../server/agent/service.mjs';

type Session = NonNullable<Parameters<typeof runAgent>[5]>['nativeSession'];

async function turn(number: number, nativeSession: Session, disableCompaction = false) {
  const events: Array<{ type: string; text?: string; delta?: string }> = [];
  const outcome = await runAgent(
    'claude',
    { prompt: 'test', context: {}, history: [{ role: 'user', text: 'fixture previous turn' }] },
    process.cwd(),
    (event: (typeof events)[number]) => events.push(event),
    new AbortController().signal,
    {
      resolve: async () => ({
        file: process.execPath,
        args: [path.resolve('tests/fixtures/agent-claude-native-cli.mjs')],
        env: {
          ...process.env,
          FIXTURE_CLAUDE_AUTO_COMPACT: disableCompaction ? 'disabled' : 'enabled',
        },
      }),
      capabilities: { call: async () => ({}), url: 'http://127.0.0.1/', token: `turn-${number}` },
      nativeSession,
    },
  );
  assert.equal(outcome.outcome, 'completed', JSON.stringify(events));
  return events;
}

test('Claude rebinds each live grant and retains the same native session after result and idle', async () => {
  const first: Session = { continuing: false };
  try {
    const firstEvents = await turn(1, first);
    assert.ok(firstEvents.some(({ delta }) => delta === 'Claude native fixture, turn 1'));
    const handle = first.session;
    assert.ok(handle?.isAvailable?.());
    const second: Session = { continuing: true, session: handle };
    const secondEvents = await turn(2, second);
    assert.deepEqual(
      secondEvents.filter((event) => event.type.startsWith('context-')),
      [
        { type: 'context-compacted' },
        { type: 'context-usage', usedTokens: 4000 },
        { type: 'context-usage', usedTokens: 4000, windowTokens: 200000 },
      ],
    );
    assert.ok(secondEvents.some(({ delta }) => delta === 'Claude native fixture, turn 2'));
    assert.equal(second.session, handle);
    assert.ok(handle?.isAvailable?.());
  } finally {
    await first.session?.close();
  }
});

test('Claude falls back to the complete history before submitting when automatic compaction is disabled', async () => {
  const owner: Session = { continuing: false };
  const events = await turn(1, owner, true);
  assert.ok(events.some(({ delta }) => delta === 'Claude stateless fixture'));
  assert.equal(owner.session, undefined);
});

async function modelReports(mode: string) {
  const reports: { type: string }[] = [];
  const result = await runAgent(
    'claude',
    { prompt: 'Explain ripple.', model: 'model', context: {}, history: [] },
    process.cwd(),
    (event: { type: string }) => {
      if (event.type === 'agent-info' || event.type.startsWith('context-')) reports.push(event);
    },
    new AbortController().signal,
    {
      resolve: async () => ({
        file: process.execPath,
        args: [path.resolve('tests/fixtures/agent-claude-native-cli.mjs'), mode],
        env: process.env,
      }),
    },
  );
  assert.equal(result.outcome, 'completed');
  return reports;
}

for (const delivery of ['stream', 'snapshot']) {
  const change = [
    { type: 'agent-info', model: 'model' },
    { type: 'context-usage', usedTokens: 12000 },
    { type: 'agent-info', model: 'other' },
  ];
  test(`Claude reports a new main model before its count and matches its window (${delivery})`, async () => {
    assert.deepEqual(await modelReports(`switch-${delivery}`), [
      ...change,
      { type: 'context-usage', usedTokens: 32000 },
      { type: 'context-usage', usedTokens: 32000, windowTokens: 128000 },
    ]);
  });

  test(`Claude cannot restore the old count when a new model reuses the message ID (${delivery})`, async () => {
    assert.deepEqual(await modelReports(`switch-missing-${delivery}`), change);
  });
}
