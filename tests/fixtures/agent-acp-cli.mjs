// Synthetic ACP server; live modes exercise only the private loopback tools.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';

const [mode, ...args] = process.argv.slice(2);
const record = (entry) =>
  appendFileSync(process.env.OPENPE_ACP_FIXTURE_LOG, JSON.stringify(entry) + '\n');
const send = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const reply = (request, result) => send({ id: request.id, result });
const sessionId = 'fixture-deepseek';
const projectTools = new Map();
const live = mode.startsWith('live') || mode === 'native-session-tools';
const native = mode.startsWith('native-session');
let activateFixtureAgent;
if (live)
  globalThis.fetch = async () => assert.fail('Scoped OpenPE calls must bypass model fetch.');
const fixtureAttachment = {
  attachmentId: 'opaque-fixture',
  mediaType: 'image/png',
  bytes: 8,
  width: 1,
  height: 1,
};
{
  assert.equal(args[args.indexOf('--profile') + 1], 'acp');
  const patch = JSON.parse(readFileSync(args[args.indexOf('--patch') + 1], 'utf8'));
  assert.deepEqual(patch.find((entry) => entry.id === 'acp').inject, [
    'acpAppStartup',
    'openpeToolBoundary',
    ...(mode === 'raw' ? ['openpeQuestions'] : []),
  ]);
  assert.deepEqual(patch.find((entry) => entry.id === 'agent-loop').config, { agents: [] });
  for (const id of ['agent-instructions', 'skill-filesystem', 'session-log-deepseek'])
    assert.equal(patch.find((entry) => entry.id === id).disabled, true);
  const sessionDirectory = patch.find((entry) => entry.id === 'session-persistence-jsonl').config
    .root;
  const attachmentHome = patch.find((entry) => entry.id === 'attachment-local').config.dshHome;
  assert.equal(path.relative(process.cwd(), path.dirname(sessionDirectory)), '');
  assert.equal(path.relative(process.cwd(), attachmentHome), '');
  assert.ok(
    patch.some((entry) =>
      entry.insert?.some(
        (plugin) => plugin.id === 'openpe-tool-boundary' && plugin.name === './boundary.mjs',
      ),
    ),
  );
  const boundary = await import(pathToFileURL(path.join(process.cwd(), 'boundary.mjs')).href);
  let guard;
  let agentCreated;
  let ready = false;
  boundary.apply({
    on(name, handler) {
      assert.equal(name, 'agent/created');
      agentCreated = handler;
    },
    get(name) {
      if (name === 'attachments')
        return {
          async saveImages(images) {
            assert.equal(images.length, 1);
            assert.equal(images[0].data.subarray(1, 4).toString(), 'PNG');
            assert.equal(images[0].mediaType, 'image/png');
            record({ type: 'private-attachment' });
            return [fixtureAttachment];
          },
        };
      if (name === 'llm')
        return {
          async resolveModelInfo(provider, model) {
            assert.equal(provider, 'fixture');
            return { inputModalities: model === 'image' ? ['text', 'image'] : ['text'] };
          },
        };
    },
    tools: {
      restrict: () => assert.fail('The global tool registry must not be restricted.'),
      guard: (handler) => {
        guard = handler;
      },
      register: (definition) => projectTools.set(definition.name, definition),
      executable: (name, _agent, toolSet) => (toolSet ?? projectTools).get(name),
      checkGuards: (execution) => {
        const reason = guard(execution);
        if (reason !== undefined) return { reason };
      },
    },
    provide: (name, value) => {
      assert.equal(typeof guard, 'function');
      assert.equal(name, 'openpeToolBoundary');
      assert.equal(value, true);
      ready = true;
    },
  });
  assert.equal(ready, true);
  assert.equal(typeof guard({ name: 'filesystem/read' }), 'string');
  assert.equal(typeof guard({ name: 'later-registered-tool' }), 'string');
  assert.equal(
    typeof guard({ name: 'ask_user_question' }),
    mode === 'raw' ? 'undefined' : 'string',
  );
  assert.deepEqual(
    [...projectTools.keys()],
    live ? ['openpe_query', 'openpe_execute', 'openpe_observe'] : [],
  );
  const restrictions = [];
  agentCreated({ agent: { ctx: { tools: { restrict: (filter) => restrictions.push(filter) } } } });
  assert.deepEqual(restrictions, [
    { allow: [...projectTools.keys(), ...(mode === 'raw' ? ['ask_user_question'] : [])] },
  ]);
  activateFixtureAgent = () =>
    agentCreated({
      agent: {
        session: { id: sessionId },
        ctx: {
          tools: { restrict() {} },
          get(name) {
            assert.equal(name, 'compaction');
            return {
              config: { auto: mode !== 'native-session-auto-off' },
              compactIfNeeded() {},
            };
          },
        },
      },
    });
  for (const name of projectTools.keys()) {
    assert.equal(guard({ name }), undefined);
    assert.equal(typeof guard({ name, toolSet: new Map([[name, {}]]) }), 'string');
  }
  if (!live) {
    assert.equal(
      Object.keys(process.env).some((key) => /^OPENPE_AGENT_BRIDGE_(URL|TOKEN)$/i.test(key)),
      false,
    );
    assert.equal(typeof guard({ name: 'openpe_query' }), 'string');
  }
  if (mode === 'raw') {
    assert.match(process.env.OPENPE_QUESTIONS_URL, /^http:\/\/127\.0\.0\.1:/);
    assert.equal(
      Object.keys(process.env).filter((key) => /^OPENPE_QUESTIONS_URL$/i.test(key)).length,
      1,
    );
  }
  assert.equal(process.env.DSH_TELEMETRY_DISABLED, '1');
}
record({ type: 'launch', mode, args, cwd: process.cwd(), pid: process.pid });
let initialized = false;
let sessionReady = false;
let prompted = false;
const nativeSessionFile = path.join(process.cwd(), 'sessions', 'fixture-session.jsonl');
let modelSet = false;
let selectedModel;
let selectedEffort;
const firstModel = '["deepseek-official","deepseek-v4-flash"]';
const secondModel = '["fixture-provider","vendor/second:v2"]';
const nativeEffort = 'vendor:deep-plus';
function configOptions(currentValue) {
  const config = [
    {
      id: 'model',
      currentValue,
      options: [
        { value: firstModel, name: 'First' },
        { name: 'Grouped', options: [{ value: secondModel, name: 'Second' }] },
        { value: '\u0000', name: 'Reject control characters' },
      ],
    },
  ];
  if (mode === 'reasoning-grouped') {
    config[0].options.push(
      {
        name: 'Other',
        options: Array.from({ length: 1200 }, (_, index) => ({
          value: 'extra-' + index,
          name: 'Extra ' + index,
        })),
      },
      { value: 'last', name: 'Last' },
    );
  }
  if (mode === 'oversized-group')
    config[0].options.push({
      name: 'Large',
      options: Array(4097).fill({ value: 'extra', name: 'Extra' }),
    });
  if (mode === 'duplicate-controls') config.push(config[0]);
  if (mode === 'unlisted-default') config[0].currentValue = 'retired';
  if (mode === 'reasoning-expanded' && currentValue === secondModel)
    config[0].options.push({ value: 'extra', name: 'Newly advertised' });
  if (mode === 'reasoning-union-overflow' && currentValue === secondModel)
    config[0].options = [
      { value: secondModel, name: 'Second' },
      ...Array.from({ length: 4095 }, (_, i) => ({ value: 'other-' + i, name: 'Extra' })),
    ];
  if (
    mode.startsWith('reasoning-') &&
    !(mode === 'reasoning-no-second' && currentValue === secondModel)
  ) {
    const options =
      currentValue === firstModel
        ? [
            { value: 'off', name: 'Off' },
            { value: 'high', name: 'High', description: 'Native first model level' },
          ]
        : [
            { value: '', name: 'Provider default' },
            { value: nativeEffort, name: 'Deep Plus' },
            { value: 'fast', name: 'Fast' },
          ];
    if (mode === 'reasoning-malformed') options.push(options[0]);
    if (mode === 'reasoning-grouped')
      options.splice(1, 1, { name: 'Group', options: [options[1]] });
    config.push({
      id: 'reasoning_effort',
      type: 'select',
      category: 'thought_level',
      currentValue: selectedEffort ?? (currentValue === firstModel ? 'high' : 'fast'),
      options,
    });
  }
  return config;
}
let promptRequest;
const pendingTools = new Map();
async function runLiveTools() {
  const execution = { signal: new AbortController().signal };
  const queryArgs = { name: 'capabilities.list', input: { includeSchema: false } };
  const query = projectTools.get('openpe_query');
  if (mode === 'live-image') {
    const args = { name: 'project.datasheet.page', input: { page: 1 } };
    for (const model of ['image', 'text']) {
      const value = await query.execute(args, {
        ...execution,
        agent: { options: { provider: 'fixture', model } },
      });
      const blocks = query.output.render(args, value);
      assert.equal(blocks[0].type, 'text');
      if (model === 'image') {
        assert.deepEqual(blocks[1], { type: 'image', attachment: fixtureAttachment });
        assert.deepEqual(JSON.parse(blocks[0].text), {
          image: { mimeType: 'image/png', width: 1, height: 1 },
        });
      } else {
        assert.equal(blocks.length, 1);
        assert.match(blocks[0].text, /could not receive the PNG/);
      }
      assert.doesNotMatch(blocks[0].text, /iVBORw0KGgo=/);
      record({ type: 'image-result', model, content: blocks.map(({ type }) => type) });
    }
    return;
  }
  if (mode === 'live-large' || mode === 'live-large-text') {
    const content = { type: 'text', text: 'x'.repeat(32_000_001) };
    const update =
      mode === 'live-large'
        ? {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'openpe-result',
            status: 'completed',
            content: [{ type: 'content', content }],
          }
        : { sessionUpdate: 'agent_message_chunk', content };
    send({ method: 'session/update', params: { sessionId, update } });
    return;
  }
  if (mode === 'live-cancel') {
    send({
      method: 'session/update',
      params: {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'Before cancel.' },
        },
      },
    });
    await query.execute(queryArgs, execution);
    assert.fail('Cancellation must stop the pending tool.');
  }
  await assert.rejects(
    query.execute({ ...queryArgs, url: 'http://foreign.invalid' }, execution),
    /Unsupported capability argument/,
  );
  for (const [name, args] of [
    ['openpe_query', queryArgs],
    ['openpe_execute', { name: 'schematic.setValue', input: { value: '10k' } }],
    ['openpe_observe', { after: 7 }],
  ]) {
    const tool = projectTools.get(name);
    assert.equal(tool.parameters.type, 'object');
    assert.equal(tool.parameters.additionalProperties, false);
    const value = await tool.execute(args, execution);
    const [content] = tool.output.render(args, value);
    assert.equal(content.type, 'text');
    record({ type: 'live-result', name, value: JSON.parse(content.text) });
  }
}
const finishPrompt = () => {
  if (mode === 'images') {
    const update = { sessionUpdate: 'usage_update', used: 36000, size: 128000 };
    send({ method: 'session/update', params: { sessionId: 'another-session', update } });
    send({ method: 'session/update', params: { sessionId, update } });
  }
  send({
    method: 'session/update',
    params: {
      sessionId: 'another-session',
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Wrong session' },
      },
    },
  });
  send({
    method: 'session/update',
    params: {
      sessionId,
      update: {
        sessionUpdate: 'tool_call',
        title: 'Do not execute this tool',
        rawInput: { command: 'ignored' },
      },
    },
  });
  if (mode !== 'empty') {
    const notifications = ['电感', ' ripple.'].map((text) => ({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      },
    }));
    // One buffered protocol write proves cancellation discards following deltas.
    process.stdout.write(notifications.map((event) => JSON.stringify(event)).join('\n') + '\n');
  }
  if (mode === 'cancel') return;
  if (mode === 'error')
    return send({ id: promptRequest.id, error: { code: -32603, message: 'Fixture ACP failure.' } });
  if (mode === 'connection-error')
    return send({
      id: promptRequest.id,
      error: {
        code: -32603,
        message: 'Internal error: turn failed: fetch failed: connect ECONNREFUSED',
        data: { message: 'https://private-fixture.invalid synthetic-credential-value' },
      },
    });
  if (mode === 'invalid-json') return process.stdout.write('null\n');
  reply(promptRequest, { stopReason: mode === 'stopped' ? 'max_tokens' : 'end_turn' });
};
const input = createInterface({ input: process.stdin });
input.on('line', async (line) => {
  const request = JSON.parse(line);
  if (request.method) record({ type: 'request', method: request.method, params: request.params });
  if (request.id >= 900 && !request.method) {
    const method = pendingTools.get(request.id);
    assert.ok(method, 'Only expected synthetic tool replies are accepted.');
    if (method === 'session/request_permission')
      assert.deepEqual(request.result, { outcome: { outcome: 'cancelled' } });
    else {
      assert.equal(request.error.code, -32601);
      assert.match(request.error.message, /does not grant/);
      assert.equal(request.result, undefined);
    }
    pendingTools.delete(request.id);
    record({ type: 'tool-rejected', method });
    if (!pendingTools.size) finishPrompt();
    return;
  }
  if (request.method === 'initialize') {
    if (mode === 'handshake-hang') return;
    if (mode === 'startup-boundary-error') {
      process.stderr.write(
        'This DeepSeek Harness version cannot enforce the OpenPE tool boundary.\nsynthetic-credential-value',
      );
      process.exitCode = 1;
      input.close();
      process.stdin.destroy();
      return;
    }
    assert.equal(request.params.protocolVersion, 1);
    assert.deepEqual(request.params.clientCapabilities, {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    });
    initialized = true;
    return reply(request, {
      protocolVersion: mode === 'bad-version' ? 2 : 1,
      agentCapabilities: {
        promptCapabilities: { image: mode !== 'no-images' },
        ...(native && { sessionCapabilities: { resume: {} } }),
        ...(mode.startsWith('session-options') && { sessionCapabilities: { options: {} } }),
      },
    });
  }
  if (request.method === 'session/options') {
    assert.equal(initialized, true);
    assert.ok(mode.startsWith('session-options'));
    assert.deepEqual(Object.keys(request.params), ['cwd']);
    assert.equal(realpathSync(request.params.cwd), realpathSync(process.cwd()));
    return reply(
      request,
      mode === 'session-options-invalid' ? {} : { configOptions: configOptions(firstModel) },
    );
  }
  if (request.method === 'session/new') {
    assert.equal(initialized, true);
    assert.equal(realpathSync(request.params.cwd), realpathSync(process.cwd()));
    assert.deepEqual(request.params.mcpServers, []);
    if (mode === 'session-auth-error')
      return send({
        id: request.id,
        error: { code: -32000, message: 'Authentication required: synthetic-credential-value' },
      });
    sessionReady = true;
    selectedModel = firstModel;
    if (native) {
      mkdirSync(path.dirname(nativeSessionFile));
      await activateFixtureAgent();
    }
    return reply(request, {
      sessionId,
      configOptions: configOptions(selectedModel),
    });
  }
  if (request.method === 'session/set_config_option') {
    assert.equal(sessionReady, true);
    const { configId, value } = request.params;
    assert.equal(request.params.sessionId, sessionId);
    if (configId === 'model') {
      assert.equal(value, secondModel);
      if (mode === 'reasoning-delayed') await new Promise((resolve) => setTimeout(resolve, 2200));
      selectedModel = mode === 'rejected-model' ? firstModel : secondModel;
      selectedEffort = undefined;
      modelSet = true;
    } else {
      assert.equal(configId, 'reasoning_effort');
      assert.equal(selectedModel, secondModel);
      assert.ok([nativeEffort, ''].includes(value));
      if (mode === 'reasoning-set-error')
        return send({
          id: request.id,
          error: { code: -32000, message: 'Authentication required: synthetic-credential-value' },
        });
      if (mode === 'reasoning-model-drift') selectedModel = firstModel;
      else if (mode !== 'reasoning-not-applied') selectedEffort = value;
    }
    return reply(request, { configOptions: configOptions(selectedModel) });
  }
  if (request.method === 'session/prompt') {
    assert.equal(sessionReady, true);
    if (mode === 'images') assert.equal(modelSet, true);
    assert.equal(request.params.sessionId, sessionId);
    assert.equal(request.params.prompt[0].type, 'text');
    assert.match(request.params.prompt[0].text, /Fixture question/);
    if (native) {
      const text = request.params.prompt[0].text;
      if (prompted) {
        assert.match(readFileSync(nativeSessionFile, 'utf8'), /First private turn/);
        assert.ok(['native-session', 'native-session-tools'].includes(mode));
        assert.match(text, /Second private turn/);
        assert.doesNotMatch(text, /First private turn/);
      } else {
        assert.match(text, /First private turn/);
      }
      prompted = true;
      appendFileSync(nativeSessionFile, text + '\n');
    }
    if (mode === 'images') {
      assert.equal(request.params.prompt[1].type, 'image');
      assert.equal(request.params.prompt[1].mimeType, 'image/png');
      assert.equal(
        Buffer.from(request.params.prompt[1].data, 'base64').subarray(1, 4).toString(),
        'PNG',
      );
    }
    promptRequest = request;
    if (mode === 'native-session-tools') {
      await projectTools
        .get('openpe_query')
        .execute({ name: 'core.state' }, { signal: new AbortController().signal });
    } else if (live) await runLiveTools();
    if (mode === 'tools') {
      const methods = [
        'fs/read_text_file',
        'fs/write_text_file',
        'terminal/create',
        'terminal/output',
        'session/request_permission',
      ];
      for (const [index, method] of methods.entries()) {
        const id = 900 + index;
        pendingTools.set(id, method);
        send({
          id,
          method,
          params: { sessionId, options: [{ optionId: 'allow', kind: 'allow_once' }] },
        });
      }
      return;
    }
    return finishPrompt();
  }
  if (request.method === 'session/close') return reply(request, {});
  assert.fail(`Unexpected protocol method: ${request.method}`);
});
input.on('close', () => process.exit(0));
