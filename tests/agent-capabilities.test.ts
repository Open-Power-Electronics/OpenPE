import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  hostToolRegistry,
  registeredAgentTools,
  agentCapabilityContent,
  createAgentCapabilityBridge,
  agentQuestionConnection,
  validateAgentCapabilityCall,
  boundedAgentJSON,
  requestAgentCapability,
  requestAgentLoopback,
} from '../server/agent-capabilities.mjs';
import { agentMCPConnection, startAgentMCP } from '../server/agent-mcp.mjs';
import { startServer } from '../server/index.mjs';
import { runAgent } from '../server/agents.mjs';
import { ProjectCore } from '../core/project-core';
import { createCapabilityHost } from '../api/capabilities';
import { registerProjectCapabilities } from '../core/register-project';
import { createProject } from '../lib/project';
import { createPart, emptyCircuit, pinPositions, uid } from '../lib/circuit';
import { samePoint } from '../lib/wiring';
import {
  resolveAgentCapability,
  readChatEvents,
  type AgentCapabilities,
  type AgentCapabilityRequest,
  type AgentCommandReview,
} from '../lib/chat-stream';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function bridgeFixture(timeoutMs = 1000) {
  const events: AgentCapabilityRequest[] = [];
  const control = new AbortController();
  const bridge = createAgentCapabilityBridge({
    sessionId: 'session',
    origin: 'origin',
    emit: (event: AgentCapabilityRequest) => events.push(event),
    signal: control.signal,
    timeoutMs,
  });
  const answer = (event: AgentCapabilityRequest, result: unknown) =>
    bridge.respond(
      {
        sessionId: event.sessionId,
        runId: event.runId,
        requestId: event.requestId,
        token: event.token,
        result,
      },
      'origin',
    );
  return { bridge, events, control, answer };
}

test('capability tools reject unsupported names, invalid cursors, unsupported fields, recursive or oversized JSON', () => {
  for (const [tool, args] of [
    ['shell', { name: 'run' }],
    ['openpe_query', { name: '../files' }],
    ['openpe_query', { name: 'project.snapshot', path: 'private' }],
    ['openpe_observe', { after: -1 }],
    ['openpe_observe', { after: 0.5 }],
    ['openpe_execute', { name: 'project.replace', expectedRevision: '1' }],
  ])
    assert.throws(() => validateAgentCapabilityCall(tool, args));
  assert.doesNotThrow(() =>
    validateAgentCapabilityCall('openpe_execute', {
      name: 'project.replace',
      input: { source: '{}' },
    }),
  );
  assert.throws(() => boundedAgentJSON({ value: Infinity }, 100));
  assert.throws(() => boundedAgentJSON({ value: 'long' }, 5));
  const recursive: any = {};
  recursive.self = recursive;
  assert.throws(() => boundedAgentJSON(recursive, 100));
});

test('native Agent bridges post directly with bounded responses and reject redirects', async (t) => {
  t.mock.method(globalThis, 'fetch', () => {
    throw new Error('The native provider dispatcher must not handle loopback requests.');
  });
  const id = '12345678-1234-1234-1234-123456789abc';
  const tools = `/api/agent-tools/${id}`;
  const questions = `/api/agent-questions/${id}`;
  const token = 'a'.repeat(64);
  const received: { url?: string; method?: string; token?: string | string[] }[] = [];
  const server = createServer((request, response) => {
    received.push({
      url: request.url,
      method: request.method,
      token: request.headers['x-openpe-agent-token'],
    });
    if (request.url === tools) return response.end(JSON.stringify({ result: { ok: true } }));
    if (received.length === 2) return response.end(JSON.stringify({ answers: { topic: ['OK'] } }));
    response.writeHead(302, { Location: tools }).end();
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    assert.deepEqual(
      await requestAgentCapability({ url: base + tools, token }, 'openpe_query', {
        name: 'core.state',
      }),
      { text: '{"ok":true}' },
    );
    const questionConnection = agentQuestionConnection(base + questions, token);
    const input = {
      method: 'POST',
      headers: { 'X-OpenPE-Agent-Token': questionConnection.token },
      body: '{}',
      redirect: 'error',
    } as const;
    await assert.rejects(requestAgentLoopback(questionConnection.url, input, 8), /adapter budget/);
    await assert.rejects(requestAgentLoopback(questionConnection.url, input), /redirects/);
    await assert.rejects(requestAgentLoopback('http://example.test' + tools, input), /connection/);
    assert.deepEqual(
      received,
      [tools, questions, questions].map((url) => ({ url, method: 'POST', token })),
    );
    assert.throws(() => agentQuestionConnection(base + tools, token), /question connection/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a tool response is bound to the live originating session, run, origin and one-time token', async () => {
  const { bridge, events, answer } = bridgeFixture();
  try {
    const pending = bridge.call('openpe_query', { name: 'project.snapshot' });
    const event = events[0];
    for (const overrides of [
      { sessionId: 'other' },
      { runId: 'other' },
      { token: 'x'.repeat(64) },
    ]) {
      assert.throws(() =>
        bridge.respond({ ...event, type: undefined, ...overrides, result: {} }, 'origin'),
      );
    }
    assert.throws(() =>
      bridge.respond(
        {
          runId: event.runId,
          sessionId: event.sessionId,
          requestId: event.requestId,
          token: event.token,
          result: {},
        },
        'another-origin',
      ),
    );
    answer(event, { revision: 7 });
    assert.deepEqual(await pending, { revision: 7 });
    assert.throws(() => answer(event, {}), /already answered/);
    assert.equal(bridge.authorized('invalid'), false);
    assert.equal(bridge.authorized(bridge.token), true);
  } finally {
    bridge.close();
  }
  assert.equal(bridge.authorized(bridge.token), false);
});

test('query timeout, cancellation, concurrency and total request budgets release pending calls', async () => {
  const timed = bridgeFixture(10);
  await assert.rejects(timed.bridge.call('openpe_observe', {}), /in time/);
  timed.bridge.close();
  const fixture = bridgeFixture();
  const pending = Array.from({ length: 4 }, () =>
    fixture.bridge.call('openpe_query', { name: 'project.snapshot' }),
  );
  await assert.rejects(fixture.bridge.call('openpe_query', { name: 'project.snapshot' }), /limit/);
  fixture.control.abort();
  for (const promise of pending) await assert.rejects(promise, /cancelled/);
  await assert.rejects(fixture.bridge.call('openpe_observe', {}), /no longer active/);
  const total = bridgeFixture();
  try {
    for (let i = 0; i < 256; i++) {
      const promise = total.bridge.call('openpe_observe', {});
      total.answer(total.events.at(-1)!, { cursor: i, events: [] });
      await promise;
    }
    await assert.rejects(total.bridge.call('openpe_observe', {}), /limit/);
  } finally {
    total.bridge.close();
  }
});

test('execute waits for the host without imposing the query timeout on simulation runtime', async () => {
  const fixture = bridgeFixture(5);
  try {
    const pending = fixture.bridge.call('openpe_execute', { name: 'simulation.run' });
    await pause(25);
    fixture.answer(fixture.events[0], { status: 'completed' });
    assert.deepEqual(await pending, { status: 'completed' });
  } finally {
    fixture.bridge.close();
  }
});

const request = (
  tool: AgentCapabilityRequest['tool'],
  args: AgentCapabilityRequest['arguments'],
): AgentCapabilityRequest => ({
  type: 'capability-request',
  tool,
  arguments: args,
  runId: 'run',
  sessionId: 'session',
  requestId: 'review',
  token: 'token',
});
test('live queries and events share the host; Review captures immutable arguments and Auto uses no revision precondition', async () => {
  const executed: unknown[] = [];
  const host: AgentCapabilities = {
    query: (name) =>
      name === 'capabilities.list'
        ? [
            {
              id: 'schematic.setValue',
              kind: 'command',
              description: 'Change a component value.',
              available: true,
              review: 'optional',
            },
          ]
        : { revision: 2 },
    execute: (name, input, options) => {
      executed.push({ name, input, options });
      return { applied: true };
    },
    observe: (after) => ({ cursor: 2, events: [{ seq: 2, type: 'changed', after }] }),
  };
  assert.deepEqual(
    await resolveAgentCapability(
      request('openpe_query', { name: 'core.state' }),
      host,
      'auto',
      () => {},
    ),
    { revision: 2 },
  );
  const observed = (await resolveAgentCapability(
    request('openpe_observe', { after: 1 }),
    host,
    'auto',
    () => {},
  )) as any;
  assert.equal(observed.cursor, 2);
  const args = { name: 'schematic.setValue', input: { id: 'R1', value: '10k' } };
  const reviews: AgentCommandReview[] = [];
  const reviewDescriptions: string[] = [];
  const result = (await resolveAgentCapability(
    request('openpe_execute', args),
    host,
    'review',
    (command, description) => {
      reviews.push(command);
      reviewDescriptions.push(description);
    },
  )) as any;
  assert.equal(result.status, 'review-required');
  assert.equal(executed.length, 0);
  assert.deepEqual(reviews[0], { id: 'review', ...args });
  assert.deepEqual(reviewDescriptions, ['Change a component value.']);
  assert.deepEqual(
    result.command,
    { id: 'review', ...args },
    'Display metadata cannot enter executable command arguments.',
  );
  args.input.value = 'wrong';
  assert.deepEqual(reviews[0].input, { id: 'R1', value: '10k' });
  const control = new AbortController();
  await resolveAgentCapability(
    request('openpe_execute', { name: 'schematic.setValue' }),
    host,
    'auto',
    () => assert.fail(),
    control.signal,
  );
  assert.deepEqual(executed, [
    { name: 'schematic.setValue', input: undefined, options: { signal: control.signal } },
  ]);
  control.abort();
  await assert.rejects(
    resolveAgentCapability(
      request('openpe_execute', { name: 'schematic.setValue' }),
      host,
      'auto',
      () => assert.fail(),
      control.signal,
    ),
  );
  assert.equal(executed.length, 1);
});

test('Review captures arguments before live discovery and cancellation blocks late discovery', async () => {
  let release!: (entries: unknown[]) => void;
  let discoverySignal: AbortSignal | undefined;
  const host: AgentCapabilities = {
    query: (name, input, options) => {
      assert.equal(name, 'capabilities.list');
      assert.deepEqual(input, { ids: ['part.properties'], kind: 'command', includeSchema: false });
      discoverySignal = options?.signal;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    execute: () => assert.fail('Cancelled or reviewed commands must not execute.'),
    observe: () => ({}),
  };
  const entries = [{ id: 'part.properties', kind: 'command', available: true, review: 'optional' }];
  const reviews: AgentCommandReview[] = [];
  const args = { name: 'part.properties', input: { value: '47k' } };
  const first = resolveAgentCapability(request('openpe_execute', args), host, 'review', (command) =>
    reviews.push(command),
  );
  args.name = 'different.command';
  args.input.value = 'wrong';
  release(entries);
  await first;
  assert.equal(reviews[0].name, 'part.properties');
  assert.deepEqual(reviews[0].input, { value: '47k' });
  const control = new AbortController();
  const cancelled = resolveAgentCapability(
    request('openpe_execute', { name: 'part.properties' }),
    host,
    'review',
    () => assert.fail(),
    control.signal,
  );
  assert.equal(discoverySignal, control.signal);
  control.abort();
  release(entries);
  await assert.rejects(cancelled, { name: 'AbortError' });
});

test('Agent connected component drag is discoverable, reviewable and uses the shared wire and undo transaction', async () => {
  const schematic = emptyCircuit();
  schematic.parts.push(
    createPart(schematic, 'R', 25.4, 25.4),
    createPart(schematic, 'C', 76.2, 25.4),
  );
  const [a, b] = schematic.parts.map(
    (part) => pinPositions(part, schematic.libraries[part.libId])[0],
  );
  schematic.wires.push({ id: uid(), a, b });
  const core = new ProjectCore(createProject(schematic));
  const host = createCapabilityHost();
  const dispose = registerProjectCapabilities(host, core);
  const reviews: AgentCommandReview[] = [];
  const args = {
    name: 'schematic.drag',
    input: { schematicId: schematic.id, ids: [schematic.parts[0].id], delta: { x: 5.08, y: 0 } },
  };
  const query = (name: string) =>
    resolveAgentCapability(request('openpe_query', { name }), host, 'auto', () => {});
  try {
    const catalog = (await query('capabilities.list')) as ReturnType<typeof host.catalog>;
    const capability = catalog.find((entry) => entry.id === 'schematic.drag');
    assert.equal(capability?.available, true);
    await query('core.state');
    const initial = core.getSnapshot();
    const pending = await resolveAgentCapability(
      request('openpe_execute', args),
      host,
      'review',
      (command) => reviews.push(command),
    );
    assert.equal((pending as { status: string }).status, 'review-required');
    assert.equal(core.getSnapshot(), initial);
    args.input.delta.x = 10.16;
    await host.execute(reviews[0].name, reviews[0].input, { actor: 'agent' });
    const reviewed = core.getSnapshot();
    assert.equal(reviewed.project!.schematic.parts[0].x, 30.48);
    assert.equal(reviewed.undoDepth, 1);
    await host.execute('history.undo');
    assert.equal(core.getSnapshot().project, initial.project);

    args.input.delta.x = 5.08;
    await query('project.snapshot');
    await resolveAgentCapability(request('openpe_execute', args), host, 'auto', () =>
      assert.fail(),
    );
    const applied = core.getSnapshot();
    const circuit = applied.project!.schematic;
    const pin = pinPositions(circuit.parts[0], circuit.libraries[circuit.parts[0].libId])[0];
    assert.equal(applied.undoDepth, 1);
    assert.ok(circuit.wires.some((wire) => samePoint(wire.a, pin) || samePoint(wire.b, pin)));
    assert.ok(circuit.wires.some((wire) => samePoint(wire.a, b) || samePoint(wire.b, b)));
    assert.deepEqual(circuit, reviewed.project!.schematic);
    const control = new AbortController();
    control.abort();
    await assert.rejects(
      resolveAgentCapability(
        request('openpe_execute', args),
        host,
        'auto',
        () => {},
        control.signal,
      ),
    );
    assert.equal(core.getSnapshot(), applied);
    await host.execute('history.undo');
    assert.equal(core.getSnapshot().project, initial.project);
  } finally {
    dispose();
    host.dispose();
  }
});

test('cancelled queries forward the turn signal and reject late responses', async () => {
  let finish!: (result: unknown) => void;
  let querySignal: AbortSignal | undefined;
  const host: AgentCapabilities = {
    query: (_name, _input, options) => {
      querySignal = options?.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    execute: () => assert.fail('A cancelled query must not execute a command.'),
    observe: () => ({}),
  };
  const control = new AbortController();
  const pending = resolveAgentCapability(
    request('openpe_query', { name: 'project.snapshot' }),
    host,
    'auto',
    () => {},
    control.signal,
  );
  assert.equal(querySignal, control.signal);
  control.abort();
  finish({ revision: '2' });
  await assert.rejects(pending);
  await assert.rejects(
    resolveAgentCapability(
      request('openpe_execute', { name: 'part.properties' }),
      host,
      'review',
      () => assert.fail(),
      control.signal,
    ),
  );
});

test('SSE permits bounded complete Source tool commands above 2 MB while regular text remains bounded', async () => {
  const source = 'x'.repeat(2_100_000);
  const parse = async (event: unknown) => {
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
    const events: unknown[] = [];
    await readChatEvents(
      new ReadableStream({
        start(controller) {
          for (let offset = 0; offset < bytes.length; offset += 65536)
            controller.enqueue(bytes.slice(offset, offset + 65536));
          controller.close();
        },
      }),
      (value) => events.push(value),
    );
    return events;
  };
  assert.equal(
    (await parse(request('openpe_execute', { name: 'project.replace', input: { source } }))).length,
    1,
  );
  await assert.rejects(parse({ type: 'text', text: source }), /2 MB/);
});

test('Claude MCP adapter has a fixed ephemeral loopback target and exposes only the three capability tools', async () => {
  const env = {
    OPENPE_AGENT_BRIDGE_URL:
      'http://127.0.0.1:1234/api/agent-tools/11111111-1111-1111-1111-111111111111',
    OPENPE_AGENT_BRIDGE_TOKEN: 'a'.repeat(64),
  };
  for (const url of [
    'https://example.com/api/agent-tools/11111111-1111-1111-1111-111111111111',
    'http://127.0.0.1:1234/api/state',
    env.OPENPE_AGENT_BRIDGE_URL + '?path=private',
  ])
    assert.throws(() => agentMCPConnection({ ...env, OPENPE_AGENT_BRIDGE_URL: url }));
  const input = new PassThrough(),
    output = new PassThrough();
  const sent: any[] = [],
    received: any[] = [];
  let buffer = '';
  output.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      received.push(JSON.parse(buffer.slice(0, end)));
      buffer = buffer.slice(end + 1);
    }
  });
  const adapter = startAgentMCP({
    input,
    output,
    env,
    request: async (url: Parameters<typeof fetch>[0], options?: RequestInit) => {
      sent.push({ url, options });
      return new Response(JSON.stringify({ result: { revision: 5 } }));
    },
  });
  try {
    for (const message of [
      { id: 1, method: 'initialize', params: {} },
      { id: 2, method: 'tools/list' },
      {
        id: 3,
        method: 'tools/call',
        params: { name: 'openpe_query', arguments: { name: 'project.snapshot' } },
      },
      { id: 4, method: 'tools/call', params: { name: 'shell', arguments: {} } },
    ])
      input.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    for (let i = 0; i < 100 && received.length < 4; i++) await pause(5);
    assert.equal(received.length, 4);
    assert.deepEqual(
      received.find((item) => item.id === 2).result.tools.map((tool: any) => tool.name),
      ['openpe_query', 'openpe_execute', 'openpe_observe'],
    );
    assert.equal(received.find((item) => item.id === 4).result.isError, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, env.OPENPE_AGENT_BRIDGE_URL);
    assert.equal(sent[0].options.redirect, 'error');
    assert.equal(sent[0].options.headers['X-OpenPE-Agent-Token'], env.OPENPE_AGENT_BRIDGE_TOKEN);
  } finally {
    adapter.close();
    input.end();
    output.end();
  }
});

test('authenticated HTTP relays Pi capability results once and revokes CLI and renderer tokens at turn completion', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-tools-http-'));
  let endpoint = '',
    cliToken = '';
  const server = await startServer({
    dataDir,
    agentRunner: async (
      provider: string,
      _request: unknown,
      _cwd: string,
      emit: (event: unknown) => void,
      signal: AbortSignal,
      options: any,
    ) => {
      endpoint = options.capabilities.url;
      cliToken = options.capabilities.token;
      assert.equal(provider, 'pi');
      const result = await requestAgentCapability(
        options.capabilities,
        'openpe_query',
        { name: 'project.snapshot' },
        { signal },
      );
      emit({ type: 'text', text: result.text });
      return { outcome: 'completed' };
    },
  });
  const headers = { 'X-OpenPE-Token': server.token, 'Content-Type': 'application/json' };
  try {
    const response = await fetch(server.base + '/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: 'pi',
        prompt: 'Inspect',
        history: [],
        context: {},
        sessionId: 'origin',
        capabilities: true,
      }),
    });
    const received: unknown[] = [];
    let event!: AgentCapabilityRequest;
    const stream = readChatEvents(response.body!, (value) => {
      received.push(value);
      if (value.type === 'capability-request') event = value;
    });
    for (let i = 0; i < 100 && !event; i++) await pause(5);
    assert.ok(event);
    const payload = {
      runId: event.runId,
      sessionId: event.sessionId,
      requestId: event.requestId,
      token: event.token,
      result: { revision: 8 },
    };
    const post = (body: unknown) =>
      fetch(server.base + '/api/chat/tool-result', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    assert.equal((await post({ ...payload, sessionId: 'other' })).status, 409);
    assert.equal((await post(payload)).status, 200);
    await stream;
    assert.equal((await post(payload)).status, 409);
    assert.equal(
      (
        await fetch(endpoint, {
          method: 'POST',
          headers: { 'X-OpenPE-Agent-Token': cliToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ tool: 'openpe_observe', arguments: {} }),
        })
      ).status,
      401,
    );
    assert.ok(received.some((value: any) => value.type === 'text' && value.text.includes('8')));
  } finally {
    server.close();
  }
});

test('Codex dynamic-tool protocol exposes shared runtime capabilities and rejects cross-thread calls', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'openpe-tools-protocol-'));
  const calls: unknown[] = [],
    events: any[] = [];
  const result = await runAgent(
    'codex',
    { prompt: 'Inspect Fixture', context: {}, history: [] },
    cwd,
    (event: unknown) => events.push(event),
    new AbortController().signal,
    {
      resolve: async () => ({
        file: process.execPath,
        args: [path.resolve('tests/fixtures/agent-capability-cli.mjs')],
        env: process.env,
      }),
      capabilities: {
        call: async (tool: string, args: unknown) => {
          calls.push({ tool, args });
          return { accepted: true };
        },
      },
    },
  );
  assert.equal(result.outcome, 'completed');
  assert.deepEqual(calls, [
    { tool: 'openpe_query', args: { name: 'capabilities.list' } },
    {
      tool: 'openpe_execute',
      args: {
        name: 'schematic.setValue',
        input: { id: 'R1', value: '10k' },
      },
    },
    { tool: 'openpe_observe', args: { after: 0 } },
  ]);
  assert.ok(
    events.some(
      (event) => event.type === 'text-delta' && event.delta.includes('Runtime tools verified'),
    ),
  );
});

test('Claude launch uses the scoped stdio MCP helper through the authenticated renderer bridge', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-claude-tools-'));
  let revision = '8';
  const executed: unknown[] = [];
  const host: AgentCapabilities = {
    query: () => ({ revision }),
    execute: (name, input, options) => {
      executed.push({ name, input, options });
      revision = '9';
      return { status: 'applied' };
    },
    observe: () => ({ cursor: Number(revision), events: [] }),
  };
  const server = await startServer({
    dataDir,
    agentRunner: (
      provider: Parameters<typeof runAgent>[0],
      request: any,
      cwd: string,
      emit: (event: unknown) => void,
      signal: AbortSignal,
      options: any,
    ) =>
      runAgent(provider, request, cwd, emit, signal, {
        ...options,
        resolve: async () => ({
          file: process.execPath,
          args: [path.resolve('tests/fixtures/agent-capability-claude-cli.mjs')],
          env: process.env,
        }),
      }),
  });
  const headers = { 'X-OpenPE-Token': server.token, 'Content-Type': 'application/json' };
  try {
    const response = await fetch(server.base + '/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        provider: 'claude',
        prompt: 'Inspect Fixture',
        history: [],
        context: {},
        sessionId: 'claude-tools',
        capabilities: true,
      }),
    });
    const events: any[] = [],
      responses: Promise<unknown>[] = [];
    await readChatEvents(response.body!, (event) => {
      events.push(event);
      if (event.type !== 'capability-request') return;
      responses.push(
        (async () => {
          const result = await resolveAgentCapability(event, host, 'auto', () => assert.fail());
          const posted = await fetch(server.base + '/api/chat/tool-result', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              sessionId: event.sessionId,
              runId: event.runId,
              requestId: event.requestId,
              token: event.token,
              result,
            }),
          });
          assert.equal(posted.status, 200);
        })(),
      );
    });
    await Promise.all(responses);
    assert.equal(events.at(-1).outcome, 'completed');
    assert.equal(executed.length, 1);
    assert.equal('expectedRevision' in ((executed[0] as any).options ?? {}), false);
    assert.ok(
      events.some(
        (event) =>
          event.type === 'text-delta' && event.delta.includes('Claude MCP runtime verified'),
      ),
    );
  } finally {
    server.close();
  }
});

test('a trusted registry advertises the same direct names over MCP and restricts image results', async (t) => {
  const view = {
    name: 'view_drawing',
    description: 'Read geometry',
    inputSchema: { type: 'object', properties: {} },
    kind: 'query',
    image: true,
  };
  const commit = { ...view, name: 'apply_drawing', kind: 'command', image: undefined };
  const registry = hostToolRegistry([
    view,
    {
      name: commit.name,
      description: 'Apply changes',
      inputSchema: view.inputSchema,
      kind: 'command',
    },
  ]);
  assert.throws(() => hostToolRegistry([view, view]), /duplicate/);
  assert.throws(() => hostToolRegistry([{ ...view, name: 'openpe_query' }]), /declaration/);
  assert.throws(() =>
    validateAgentCapabilityCall('openpe_query', { name: 'core.state' }, registry),
  );
  assert.doesNotThrow(() =>
    validateAgentCapabilityCall('view_drawing', { unknownField: true }, registry),
  );
  assert.throws(
    () => agentCapabilityContent('apply_drawing', {}, { image: {} }, registry),
    /cannot return an image/,
  );
  const input = new PassThrough(),
    output = new PassThrough();
  const replies: any[] = [];
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+pHH8AAAAASUVORK5CYII=';
  const calls: any[] = [];
  output.on('data', (bytes) => replies.push(JSON.parse(bytes.toString())));
  const adapter = startAgentMCP({
    input,
    output,
    env: {
      OPENPE_AGENT_BRIDGE_URL:
        'http://127.0.0.1:1234/api/agent-tools/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      OPENPE_AGENT_BRIDGE_TOKEN: 'f'.repeat(64),
      OPENPE_AGENT_TOOL_REGISTRY: JSON.stringify(registry),
    },
    request: async (_url, options) => {
      calls.push(JSON.parse(String(options?.body)));
      return Response.json({
        result: {
          summary: 'preview',
          image: { data: png, mimeType: 'image/png', width: 1, height: 1 },
        },
      });
    },
  });
  t.after(() => {
    adapter.close();
    input.end();
    output.end();
  });
  for (const [id, method, params] of [
    [1, 'tools/list', {}],
    [2, 'tools/call', { name: 'view_drawing', arguments: {} }],
    [3, 'tools/call', { name: 'openpe_query', arguments: { name: 'core.state' } }],
  ])
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  for (let i = 0; i < 100 && replies.length < 3; i++) await pause(5);
  assert.deepEqual(replies.find((r) => r.id === 1).result.tools, registeredAgentTools(registry));
  const content = replies.find((r) => r.id === 2).result.content;
  assert.equal(JSON.parse(content[0].text).imageDelivery, 'image');
  assert.equal(content[1].data, png);
  assert.equal(replies.find((r) => r.id === 3).result.isError, true);
  assert.deepEqual(calls, [{ tool: 'view_drawing', arguments: {} }]);
});
