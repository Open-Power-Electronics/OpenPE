import assert from 'node:assert/strict';
import readline from 'node:readline';

const [, , fixture] = process.argv;
const earlyContext = fixture === 'old-early' || fixture === 'old-started';
const reroute = fixture === 'reroute' || fixture === 'old-reroute';
const old = fixture === 'old' || earlyContext || fixture === 'old-reroute';
const input = readline.createInterface({ input: process.stdin });
const send = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const threadId = 'codex-fixture-thread';
let turns = 0;
let previousTurnRequest;
let staleToolDenied = false;
const notify = (method, turnId, params) =>
  send({ method, params: { threadId, turnId, ...params } });
const text = (turnId, delta) =>
  notify('item/agentMessage/delta', turnId, { itemId: 'reply', delta });
const complete = (turnId) =>
  send({
    method: 'turn/completed',
    params: { threadId, turn: { id: turnId, status: 'completed' } },
  });
const toolCall = (id, turnId) =>
  send({
    id,
    method: 'item/tool/call',
    params: {
      threadId,
      turnId,
      callId: 'query',
      tool: 'openpe_query',
      arguments: { name: 'capabilities.list' },
    },
  });

input.on('line', (line) => {
  const request = JSON.parse(line);
  if (request.method === 'initialize') {
    assert.ok(process.argv.includes('features.shell_tool=false'));
    assert.ok(process.argv.includes('features.plugins=false'));
    assert.ok(process.argv.includes('features.multi_agent=false'));
    assert.ok(process.argv.includes('features.hooks=false'));
    assert.ok(process.argv.includes('features.view_image=false'));
    assert.ok(process.argv.includes('features.apps=false'));
    send({
      id: request.id,
      result: {
        userAgent: `${fixture === 'native' ? 'openpe' : 'Codex Desktop'}/${old ? '0.169.0' : '0.170.0'} (fixture)`,
      },
    });
  }
  if (request.method === 'thread/start') {
    assert.equal(turns, 0);
    assert.equal(request.params.ephemeral, true);
    assert.equal(request.params.sandbox, 'read-only');
    assert.equal(request.params.approvalPolicy, old ? 'untrusted' : 'never');
    send({
      id: request.id,
      result: {
        thread: { id: threadId, ephemeral: true },
        model: reroute ? request.params.model : 'fixture',
        reasoningEffort: reroute ? request.params.config.model_reasoning_effort : 'high',
      },
    });
  }
  if (request.method === 'turn/start') {
    assert.equal(request.params.threadId, threadId);
    const turnId = `codex-fixture-turn-${++turns}`;
    const prompt = request.params.input[0].text;
    if (turns === 1) {
      assert.match(prompt, /initial transcript marker/);
    } else {
      assert.doesNotMatch(prompt, /replay transcript marker/);
      assert.ok(request.id > previousTurnRequest);
      // Late records from the previous turn arrive while the next RPC is pending.
      text('codex-fixture-turn-1', 'stale assistant text');
      notify('thread/tokenUsage/updated', 'codex-fixture-turn-1', {
        tokenUsage: { last: { totalTokens: 99999 } },
      });
      complete('codex-fixture-turn-1');
      send({ id: previousTurnRequest, error: { message: 'stale RPC reply' } });
      if (fixture === 'native') toolCall(200, 'codex-fixture-turn-1');
    }
    previousTurnRequest = request.id;
    // App-server may stream events after core starts a turn but before the RPC replies.
    if (turns > 1 || earlyContext) {
      const item = { type: 'contextCompaction', id: 'compaction' };
      notify('item/started', turnId, { item });
      notify('item/completed', turnId, { item });
      if (earlyContext) {
        notify('item/completed', turnId, { threadId: 'other-thread', item });
        notify('thread/tokenUsage/updated', 'other-turn', {
          tokenUsage: { last: { totalTokens: 99999 } },
        });
        notify('thread/tokenUsage/updated', turnId, { tokenUsage: { last: { totalTokens: 123 } } });
        if (fixture === 'old-started') {
          notify('turn/started', turnId, { turn: { id: turnId } });
          notify('thread/tokenUsage/updated', turnId, {
            tokenUsage: { last: { totalTokens: 456 } },
          });
        }
      }
    }
    const changeModel = reroute && turns === 1;
    const target = { fromModel: 'model', toModel: 'other' };
    if (changeModel) {
      notify('thread/tokenUsage/updated', turnId, { tokenUsage: { last: { totalTokens: 12000 } } });
      notify('model/rerouted', 'other-turn', { toModel: 'stale' });
      if (old) notify('model/rerouted', turnId, target);
    }
    send({ id: request.id, result: { turn: { id: turnId } } });
    if (changeModel) {
      if (!old) notify('model/rerouted', turnId, target);
      notify('model/rerouted', turnId, { threadId: 'other-thread', toModel: 'foreign' });
      notify('model/rerouted', 'other-turn', { toModel: 'late' });
      notify('model/rerouted', turnId, { fromModel: 'other' });
      notify('model/rerouted', turnId, { toModel: 'invalid model' });
    }
    if (fixture !== 'no-window')
      notify('thread/tokenUsage/updated', turnId, {
        tokenUsage: { last: { totalTokens: 32000 }, modelContextWindow: 128000 },
      });
    if (fixture === 'usage-only') return complete(turnId);
    text(turnId, `reply ${turns}`);
    if (fixture === 'native') return toolCall(300 + turns, turnId);
    if (turns > 1 && fixture === 'cancel') return;
    complete(turnId);
  }
  if (!request.method && request.id === 200) {
    assert.equal(request.error.code, -32602);
    staleToolDenied = true;
  }
  if (!request.method && request.id === 300 + turns) {
    assert.equal(request.result.success, true);
    assert.equal(JSON.parse(request.result.contentItems[0].text).turn, turns);
    if (turns > 1) assert.equal(staleToolDenied, true);
    complete(`codex-fixture-turn-${turns}`);
  }
  if (request.method === 'turn/interrupt') {
    assert.equal(request.params.threadId, threadId);
    assert.equal(request.params.turnId, 'codex-fixture-turn-2');
  }
});
input.on('close', () => process.exit());
