import { turnAccess } from '../../server/agent/agent-turn.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const [mode, command, ...args] = process.argv.slice(2);
assert.equal(command, 'acp');
if (args[0] === '--help') {
  console.log(
    mode === 'old'
      ? '--agent'
      : '--agent --disable-telemetry --log-file --include-default-customizations',
  );
  process.exit(0);
}
assert.equal(args[0], '--agent');
assert.match(args[1], /^openpe-[a-f0-9-]+$/);
const definition = readFileSync(path.join('.agents', 'agents', args[1] + '.md'), 'utf8');
assert.match(definition, /^excludeDefaultComponents: true$/m);
assert.match(definition, /^tools: \[\]$/m);
assert.match(definition, /^subagent: false$/m);
assert.equal(process.env.OPENPE_AGENT_BRIDGE_TOKEN, undefined);
assert.equal(process.env.OPENPE_QUESTIONS_TOKEN, undefined);
const send = (body) => console.log(JSON.stringify({ jsonrpc: '2.0', ...body }));
const sessionId = 'fixture';
const models = ['model one', 'model two'];
let currentModel = models[0],
  effort = 'low';
const choices = (values) => {
  const options = values.map((value) => ({ value, name: value }));
  return mode === 'grouped' ? [{ group: 'first', name: 'Group', options }] : options;
};
const config = () => ({
  configOptions: [
    {
      id: 'model',
      type: 'select',
      currentValue: currentModel,
      options: choices(models),
    },
    {
      id: 'thought_level',
      type: 'select',
      currentValue: effort,
      options: choices(currentModel === models[0] ? ['low', 'medium'] : ['low', 'xhigh', 'max']),
    },
  ],
});
const delta = (id, text) =>
  send({
    method: 'session/update',
    params: {
      sessionId: id,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    },
  });
let pending, serverName, tools, questions;
let turns = 0;
const permission = (id, tool, session = sessionId, callId = id) =>
  send({
    id,
    method: 'session/request_permission',
    params: {
      sessionId: session,
      toolCall: { toolCallId: callId, name: `mcp_${serverName}_${tool}` },
      options: [
        { kind: 'allow_once', optionId: 'allow' },
        { kind: 'reject_once', optionId: 'deny' },
      ],
    },
  });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  const reply = (body) => send({ id, result: body });
  if (method === 'initialize') {
    assert.deepEqual(params.clientCapabilities, {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    });
    reply({
      protocolVersion: 1,
      agentCapabilities: {
        promptCapabilities: { image: true },
        sessionCapabilities: { close: {} },
      },
    });
  } else if (method === 'session/new') {
    assert.equal(params.sessionId, undefined);
    assert.equal(path.relative(params.cwd, process.cwd()), '');
    if (mode === 'auth') {
      send({ id, error: { code: -32000, message: 'secret provider error' } });
      continue;
    }
    if (mode === 'raw' || mode === 'bridged' || mode === 'resident') {
      const [mcp] = params.mcpServers;
      assert.equal(params.mcpServers.length, 1);
      assert.match(mcp.name, /^openpe[a-f0-9]{16}$/);
      serverName = mcp.name;
      assert.deepEqual(params._meta.antigravity.eagerMcpServers, [mcp.name]);
      assert.equal(mcp.command, process.execPath);
      assert.equal(path.basename(mcp.args[0]), 'agent-mcp.mjs');
      const env = Object.fromEntries(mcp.env.map(({ name, value }) => [name, value]));
      if (mode === 'resident') {
        assert.equal(env.OPENPE_AGENT_BRIDGE_TOKEN, undefined);
        assert.equal(env.OPENPE_QUESTIONS_TOKEN, undefined);
        tools = turnAccess(env, 'tools');
        questions = turnAccess(env, 'questions');
        assert.throws(tools, /no longer active/);
      } else {
        assert.equal(env.OPENPE_MCP_QUESTIONS, '1');
        assert.equal(env.OPENPE_QUESTIONS_TOKEN, 'a'.repeat(64));
        assert.equal(env.OPENPE_AGENT_BRIDGE_TOKEN, mode === 'raw' ? undefined : 'b'.repeat(64));
      }
    } else assert.deepEqual(params.mcpServers, []);
    reply({ sessionId, ...config() });
  } else if (method === 'session/set_config_option') {
    assert.equal(params.sessionId, sessionId);
    if (params.configId === 'model') currentModel = params.value;
    else {
      assert.equal(params.configId, 'thought_level');
      if (mode !== 'clamp') effort = params.value;
    }
    reply(config());
  } else if (method === 'session/prompt') {
    if (mode === 'resident') {
      assert.equal(questions().token, (turns ? 'c' : 'a').repeat(64));
      assert.equal(tools().token, (turns ? 'd' : 'b').repeat(64));
      if (turns++) assert.doesNotMatch(params.prompt[0].text, /history marker/);
      else assert.match(params.prompt[0].text, /history marker/);
    }
    assert.equal(currentModel, 'model two');
    assert.equal(effort, 'xhigh');
    assert.equal(params.sessionId, sessionId);
    assert.match(params.prompt[0].text, /fixture prompt/);
    if (mode === 'raw') assert.equal(params.prompt[0].text, 'fixture prompt');
    if (mode === 'bridged') assert.equal(params.prompt[1].mimeType, 'image/png');
    pending = id;
    if (serverName) {
      permission('foreign', 'openpe_query', 'other');
      permission('query', 'openpe_query');
      permission('replay', 'openpe_query', sessionId, 'query');
      permission('ask', 'openpe_ask_user');
      permission('unauthorized', 'run_command');
    }
    send({ id: 'deny', method: 'session/request_permission', params: { sessionId } });
  } else if (id === 'ask' || (id === 'query' && mode !== 'raw')) {
    assert.deepEqual(result.outcome, { outcome: 'selected', optionId: 'allow' });
  } else if (['foreign', 'query', 'replay', 'unauthorized'].includes(id)) {
    assert.equal(result.outcome.outcome, 'cancelled');
  } else if (id === 'deny') {
    assert.equal(result.outcome.outcome, 'cancelled');
    if (mode === 'bridged') {
      const update = { sessionUpdate: 'usage_update', used: 16000, size: 256000 };
      send({ method: 'session/update', params: { sessionId: 'other', update } });
      send({ method: 'session/update', params: { sessionId, update } });
    }
    delta('other', 'foreign');
    delta(sessionId, 'one');
    if (mode === 'cancel') continue;
    delta(sessionId, ' two');
    send({ id: pending, result: { stopReason: 'end_turn' } });
  } else if (method === 'session/close') reply({});
  else assert.fail(method);
}
