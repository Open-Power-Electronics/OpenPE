import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const native = args.includes('--autocompact');
const mcp = JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers;
const send = (event) => process.stdout.write(JSON.stringify(event) + '\n');
const session_id = 'claude-fixture-native-session';
let phase = 'new',
  turn = 0;

if (native) {
  assert.equal(process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS, '1');
  assert.ok(args.includes('--no-session-persistence'));
  assert.equal(JSON.parse(args[args.indexOf('--settings') + 1]).autoCompactEnabled, true);
  assert.deepEqual(mcp, {});
}

const control = (request_id, response) =>
  send({
    type: 'control_response',
    response: { subtype: 'success', request_id, response },
  });
const sessionState = (state) =>
  send({
    type: 'system',
    subtype: 'session_state_changed',
    state,
    session_id,
  });
const result = (text) =>
  send({
    type: 'result',
    subtype: 'success',
    session_id,
    modelUsage: { fixture: { contextWindow: 200000 } },
    result: text,
  });

createInterface({ input: process.stdin }).on('line', (line) => {
  const event = JSON.parse(line);
  if (event.type === 'control_request') {
    assert.equal(native, true);
    const { request, request_id } = event;
    if (request.subtype === 'initialize') {
      assert.equal(phase, 'new');
      phase = 'checking-compaction';
      return control(request_id, { claude_code_version: '2.1.332', session_state: 'idle' });
    }
    if (request.subtype === 'get_context_usage') {
      assert.equal(phase, 'checking-compaction');
      assert.equal(request.detail, 'summary');
      const enabled = process.env.FIXTURE_CLAUDE_AUTO_COMPACT !== 'disabled';
      phase = enabled ? 'binding' : 'compaction-disabled';
      return control(request_id, { isAutoCompactEnabled: enabled });
    }
    assert.equal(request.subtype, 'mcp_set_servers');
    if (phase === 'binding') {
      assert.equal(request.servers.openpe.env.OPENPE_AGENT_BRIDGE_TOKEN, `turn-${turn + 1}`);
      phase = 'bound';
      return control(request_id, { added: ['openpe'], removed: [], errors: {} });
    }
    assert.equal(phase, 'terminal');
    assert.deepEqual(request.servers, {});
    phase = 'checking-compaction';
    return control(request_id, { added: [], removed: ['openpe'], errors: {} });
  }
  assert.equal(event.type, 'user');
  const text = event.message.content.find((item) => item.type === 'text').text;
  const toolReply = /^(tool|switch|switch-missing)-(stream|snapshot)$/.exec(args[0]);
  if (toolReply) {
    const [, scenario, delivery] = toolReply;
    const model = args[args.indexOf('--model') + 1];
    const start = (message) =>
      send({ type: 'stream_event', session_id, event: { type: 'message_start', message } });
    send({ type: 'system', subtype: 'init', session_id, model });
    start({
      id: 'a',
      model,
      usage: {
        input_tokens: 2000,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: 1000,
      },
    });
    send({
      type: 'assistant',
      session_id,
      message: {
        id: 'a',
        model,
        content: [{ type: 'tool_use', id: 'call', name: 'openpe_query' }],
      },
    });
    const next = {
      // Reuse the ID to distinguish a model change from an ordinary partial block.
      id: scenario === 'switch-missing' ? 'a' : 'b',
      model: scenario === 'tool' ? model : 'other',
    };
    const usage = {
      input_tokens: 30000,
      cache_read_input_tokens: scenario === 'switch' ? 2000 : null,
      cache_creation_input_tokens: scenario === 'switch' ? 0 : null,
    };
    if (delivery === 'stream') start({ ...next, usage });
    send({
      type: 'assistant',
      session_id,
      message: {
        ...next,
        ...(delivery === 'snapshot' && { usage }),
        content: [{ type: 'text', text: 'Ripple checked.' }],
      },
    });
    return send({
      type: 'result',
      subtype: 'success',
      session_id,
      modelUsage: {
        [model]: { contextWindow: 48000 },
        ...(scenario !== 'tool' && { other: { contextWindow: 128000 } }),
      },
      result: 'Ripple checked.',
    });
  }
  if (!native) {
    assert.equal(mcp.openpe.env.OPENPE_AGENT_BRIDGE_TOKEN, 'turn-1');
    assert.match(text, /fixture previous turn/);
    send({ type: 'system', subtype: 'init', session_id, model: 'fixture' });
    return result('Claude stateless fixture');
  }
  assert.equal(phase, 'bound');
  turn++;
  phase = 'active';
  if (turn === 1) {
    assert.match(text, /fixture previous turn/);
    send({ type: 'system', subtype: 'init', session_id, model: 'fixture' });
  } else {
    assert.equal(event.session_id, session_id);
    assert.doesNotMatch(text, /fixture previous turn/);
  }
  sessionState('running');
  if (turn > 1) {
    send({ type: 'system', subtype: 'status', status: 'compacting', session_id });
    send({ type: 'system', subtype: 'compact_boundary', session_id });
    send({
      type: 'stream_event',
      session_id,
      event: {
        type: 'message_start',
        message: {
          id: 'reply',
          model: 'fixture',
          usage: {
            input_tokens: 3500,
            cache_read_input_tokens: 500,
            cache_creation_input_tokens: 0,
          },
        },
      },
    });
  }
  if (turn === 1) sessionState('idle');
  result(`Claude native fixture, turn ${turn}`);
  if (turn > 1) sessionState('idle');
  phase = 'terminal';
});
