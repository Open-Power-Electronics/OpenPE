import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { runAgent } from '../server/agents.mjs';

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
