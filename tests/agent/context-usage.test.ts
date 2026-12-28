import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventNormalizer } from '../../server/agent/events.mjs';

const used = { type: 'context-usage', usedTokens: 12000 };
const full = { ...used, windowTokens: 48000 };
const cleared = { type: 'context-usage-cleared' };
const compacted = { type: 'context-compacted' };
const invalidCounts = [undefined, null, -1, 1.5, '12000', NaN, Infinity, 2 ** 53];

test('Codex reports the latest model input and output, never the running thread total', () => {
  const decode = createEventNormalizer('codex');
  const report = (totalTokens: unknown, modelContextWindow?: unknown) =>
    decode({
      method: 'thread/tokenUsage/updated',
      params: {
        tokenUsage: { total: { totalTokens: 94000 }, last: { totalTokens }, modelContextWindow },
      },
    });
  assert.deepEqual(report(12000, 48000), [full]);
  for (const value of invalidCounts) {
    assert.deepEqual(report(value, 48000), []);
    assert.deepEqual(report(12000, value), [used]);
  }
  assert.deepEqual(report(0, 0), [{ ...used, usedTokens: 0 }]);
  assert.deepEqual(decode({ method: 'thread/tokenUsage/updated', params: {} }), []);
  const item = { type: 'contextCompaction', id: 'private' };
  assert.deepEqual(decode({ method: 'item/started', params: { item } }), [
    { type: 'status', stage: 'compacting', text: 'Compacting Codex context…' },
  ]);
  assert.deepEqual(decode({ method: 'item/completed', params: { item } }), [compacted]);
});

const message = {
  id: 'a',
  model: 'main',
  usage: {
    input_tokens: 2000,
    cache_read_input_tokens: 9000,
    cache_creation_input_tokens: 1000,
    output_tokens: 500,
  },
};
const result = {
  type: 'result',
  subtype: 'success',
  usage: { input_tokens: 95000 },
  modelUsage: {
    other: { contextWindow: 90000 },
    main: { inputTokens: 92000, contextWindow: 48000 },
  },
};

test('Claude counts the main request including cache reads and writes and matches its exact model window', () => {
  const decode = createEventNormalizer('claude');
  assert.deepEqual(
    decode({ type: 'stream_event', event: { type: 'message_start', message } }).at(-1),
    used,
  );
  assert.deepEqual(decode({ type: 'assistant', message, parent_tool_use_id: 'child' }), []);
  assert.deepEqual(
    decode({
      type: 'assistant',
      message: { ...message, id: 'b', usage: { ...message.usage, input_tokens: 3000 } },
    }),
    [{ ...used, usedTokens: 13000 }],
  );
  assert.deepEqual(decode(result), [{ ...full, usedTokens: 13000 }, { type: 'complete' }]);

  for (const value of invalidCounts) {
    const fresh = createEventNormalizer('claude');
    fresh({ type: 'system', subtype: 'init', model: message.model });
    const usage = { ...message.usage, cache_read_input_tokens: value };
    assert.deepEqual(fresh({ type: 'assistant', message: { ...message, usage } }), []);
    assert.deepEqual(fresh(result), [{ type: 'complete' }]);
  }
  const other = createEventNormalizer('claude');
  assert.deepEqual(other({ type: 'assistant', message: { ...message, model: 'unknown' } }), [
    { type: 'agent-info', model: 'unknown' },
    used,
  ]);
  assert.deepEqual(other(result), [{ type: 'complete' }]);
});

const incomplete = {
  id: 'b',
  model: 'main',
  usage: { input_tokens: 30000, cache_read_input_tokens: null, cache_creation_input_tokens: null },
};
const startClaude = (message: object) => ({
  type: 'stream_event',
  event: { type: 'message_start', message },
});

for (const firstEvent of ['message_start', 'assistant']) {
  test(`Claude retracts the tool call's usage when ${firstEvent} starts an uncounted reply`, () => {
    const decode = createEventNormalizer('claude');
    assert.deepEqual(decode(startClaude(message)).at(-1), used);
    assert.deepEqual(
      decode({
        type: 'assistant',
        message: { id: 'a', content: [{ type: 'tool_use', id: 'call' }] },
      }),
      [],
    );
    const snapshot = { type: 'assistant', message: incomplete };
    if (firstEvent === 'message_start') {
      assert.deepEqual(decode(startClaude(incomplete)).at(-1), cleared);
      assert.deepEqual(decode(snapshot), []);
    } else assert.deepEqual(decode(snapshot), [cleared]);
    assert.deepEqual(decode(result), [{ type: 'complete' }]);
  });
}

test('Claude keeps a complete count across partial blocks of the same main message', () => {
  const decode = createEventNormalizer('claude');
  decode({ type: 'system', subtype: 'init', model: message.model });
  assert.deepEqual(decode({ type: 'assistant', message }), [used]);
  assert.deepEqual(
    decode({ type: 'assistant', parent_tool_use_id: 'child', message: incomplete }),
    [],
  );
  const partial = { ...incomplete, id: message.id };
  assert.deepEqual(
    decode(startClaude(partial)).map((e) => e.type),
    ['status'],
  );
  assert.deepEqual(decode({ type: 'assistant', message: partial }), []);
  assert.deepEqual(decode(result), [full, { type: 'complete' }]);
});

test('Claude follows the main reply model even on the first block and ignores subagents and invalid changes', () => {
  const decode = createEventNormalizer('claude');
  decode({ type: 'system', subtype: 'init', model: message.model });
  const changed = { ...message, model: 'other' };
  assert.deepEqual(decode(startClaude(changed)).slice(-2), [
    { type: 'agent-info', model: 'other' },
    used,
  ]);
  for (const child of [startClaude(message), { type: 'assistant', message }]) {
    assert.deepEqual(decode({ ...child, parent_tool_use_id: 'child' }), []);
  }
  for (const model of [undefined, null, 1, '', 'bad model', 'x'.repeat(201), 'other']) {
    assert.deepEqual(decode({ type: 'assistant', message: { id: message.id, model } }), []);
  }
  assert.deepEqual(decode(result), [{ ...used, windowTokens: 90000 }, { type: 'complete' }]);
});

test('Claude never borrows a window from an earlier or invalid model ID', () => {
  const decode = createEventNormalizer('claude');
  decode(startClaude(message));
  assert.deepEqual(decode({ type: 'assistant', message: { ...message, model: 'other' } }), [
    { type: 'agent-info', model: 'other' },
    used,
  ]);
  const modelUsage = { main: result.modelUsage.main, 'bad model': { contextWindow: 50000 } };
  assert.deepEqual(decode({ ...result, modelUsage }), [{ type: 'complete' }]);
  const invalid = createEventNormalizer('claude');
  assert.deepEqual(invalid({ type: 'assistant', message: { ...message, model: 'bad model' } }), [
    used,
  ]);
  assert.deepEqual(invalid({ ...result, modelUsage }), [{ type: 'complete' }]);
});

test('Claude compaction is confirmed only by the main boundary and invalidates preceding usage', () => {
  const decode = createEventNormalizer('claude');
  decode({ type: 'assistant', message });
  const boundary = {
    type: 'system',
    subtype: 'compact_boundary',
    compact_metadata: { pre_tokens: 92000 },
  };
  assert.equal(
    decode({ type: 'system', subtype: 'status', status: 'compacting' })[0].type,
    'status',
  );
  assert.deepEqual(decode({ ...boundary, parent_tool_use_id: 'child' }), []);
  assert.deepEqual(decode(boundary), [compacted]);
  assert.deepEqual(decode(result), [{ type: 'complete' }]);
});

test('Pi reports assistant usage against the initialized model and ignores failed attempts and compaction estimates', () => {
  const decode = createEventNormalizer('pi', 48000);
  const end = (totalTokens: unknown, stopReason = 'stop') => ({
    type: 'message_end',
    message: { role: 'assistant', stopReason, usage: { totalTokens } },
  });
  assert.deepEqual(decode({ type: 'message_update', usage: { totalTokens: 10000 } }), [
    { ...full, usedTokens: 10000 },
  ]);
  assert.deepEqual(decode(end(12000)), [full]);
  assert.deepEqual(createEventNormalizer('pi')(end(12000)), [used]);
  for (const value of [...invalidCounts, 0]) assert.deepEqual(decode(end(value)), []);
  assert.deepEqual(decode(end(34000, 'error')), []);
  assert.deepEqual(decode(end(34000, 'aborted')), []);
  assert.equal(decode({ type: 'compaction_start', reason: 'threshold' })[0].type, 'status');
  const event = {
    type: 'compaction_end',
    aborted: false,
    result: { summary: 'private', estimatedTokensAfter: 100, usage: { totalTokens: 100 } },
  };
  assert.deepEqual(decode({ ...event, aborted: true }), []);
  assert.deepEqual(decode({ ...event, errorMessage: 'failed' }), []);
  assert.deepEqual(decode({ ...event, result: undefined }), []);
  assert.deepEqual(decode(event), [compacted]);
});

test('Pi counts each assistant response separately across a tool call without a retry', () => {
  const start = { type: 'message_start', message: { role: 'assistant' } };
  const tool = { role: 'toolResult', toolCallId: 'call' };
  const usage = { totalTokens: 16000 };
  const report = { type: 'context-usage', usedTokens: 16000, windowTokens: 64000 };
  for (const next of [undefined, { totalTokens: 0 }, usage]) {
    const decode = createEventNormalizer('pi', 64000);
    assert.deepEqual(decode(start), []);
    const call = { role: 'assistant', stopReason: 'toolUse', usage };
    assert.deepEqual(decode({ type: 'message_end', message: call }), [report]);
    assert.deepEqual(decode({ type: 'message_start', message: tool }), []);
    assert.deepEqual(decode({ type: 'message_end', message: tool }), []);
    assert.deepEqual(decode({ type: 'turn_end', message: call, toolResults: [tool] }), []);
    assert.deepEqual(
      decode({ type: 'turn_start' }).map((e) => e.type),
      [cleared.type, 'status'],
    );
    assert.deepEqual(decode(start), []);
    assert.deepEqual(decode({ type: 'message_update', usage: { totalTokens: 0 } }), []);
    assert.deepEqual(
      decode({
        type: 'message_end',
        message: { role: 'assistant', stopReason: 'stop', usage: next },
      }),
      next === usage ? [report] : [],
    );
    assert.deepEqual(decode({ type: 'agent_settled' }), [{ type: 'complete' }]);
  }
});

test('Pi also resets duplicate detection at an assistant message start without a turn event', () => {
  const decode = createEventNormalizer('pi', 48000);
  const report = { type: 'message_update', usage: { totalTokens: 12000 } };
  assert.deepEqual(decode(report), [full]);
  assert.deepEqual(decode({ type: 'message_start', message: { role: 'assistant' } }), [cleared]);
  assert.deepEqual(decode(report), [full]);
  assert.deepEqual(decode(report), []);
});

test('Pi retracts streamed usage on retry and accepts the same count from the next attempt', () => {
  const decode = createEventNormalizer('pi', 48000);
  const report = { type: 'message_update', usage: { totalTokens: 12000 } };
  assert.deepEqual(decode(report), [full]);
  assert.deepEqual(decode(report), []);
  assert.deepEqual(
    decode({ type: 'message_end', message: { role: 'assistant', stopReason: 'error' } }),
    [],
  );
  assert.deepEqual(decode({ type: 'auto_retry_start' }), [
    cleared,
    { type: 'status', stage: 'retrying', text: 'Retrying the Pi model request…' },
  ]);
  assert.deepEqual(decode({ type: 'message_update' }), []);
  assert.deepEqual(decode({ type: 'message_update', usage: { totalTokens: 0 } }), []);
  assert.deepEqual(decode(report), [full]);
  assert.deepEqual(decode(report), []);
});

for (const provider of ['deepseek', 'antigravity']) {
  test(`${provider} reads only ACP session usage and omits missing or invalid counts`, () => {
    const decode = createEventNormalizer(provider);
    const report = (used: unknown, size?: unknown) =>
      decode({
        method: 'session/update',
        params: { update: { sessionUpdate: 'usage_update', used, size, cost: { amount: 99 } } },
      });
    assert.deepEqual(report(12000, 48000), [full]);
    assert.deepEqual(report(12000), [used]);
    for (const value of invalidCounts) assert.deepEqual(report(value, 48000), []);
    assert.deepEqual(
      decode({ result: { usage: { totalTokens: 12000 }, stopReason: 'end_turn' } }),
      [],
    );
  });
}
