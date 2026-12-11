import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { runACPAgent, prepareACPWorkspace } from '../server/agent-acp.mjs';
import { apply as installDeepSeekBoundary } from '../server/deepseek-tool-boundary.mjs';
import { runAgent, runRawAgent } from '../server/agents.mjs';
import { listAgentModels } from '../server/agent-models.mjs';
import type { ChatEvent } from '../lib/chat-stream';
import { annotationFixture as annotation } from './fixtures/annotation';

const providers = ['deepseek'] as const;
type ACPProvider = (typeof providers)[number];
const request = { prompt: 'Fixture question', context: { title: 'Fixture' }, history: [] };
const firstModel = '["deepseek-official","deepseek-v4-flash"]';
const secondModel = '["fixture-provider","vendor/second:v2"]';
const nativeEffort = 'vendor:deep-plus';
const png = annotation().image.dataUrl.split(',')[1];
const bridgeRoute = '/api/agent-tools/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const bridgeToken = 'f'.repeat(64);

async function startBridge(
  t: TestContext,
  accept: (request: IncomingMessage, response: ServerResponse) => void,
) {
  const server = createServer(accept);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    url: `http://127.0.0.1:${address.port}${bridgeRoute}`,
    token: bridgeToken,
    call: async () => assert.fail('ACP tools must use the bound HTTP bridge.'),
  };
}

async function fixture(t: TestContext, provider: ACPProvider, mode: string) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-acp-test-'));
  const log = path.join(directory, 'transcript.jsonl');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const launch = {
    file: process.execPath,
    args: [path.resolve('tests/fixtures/agent-acp-cli.mjs'), provider, mode],
    env: { ...process.env, OPENPE_ACP_FIXTURE_LOG: log },
  };
  const records = async () =>
    (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  const assertCleaned = async () => {
    const startup = (await records()).find((entry) => entry.type === 'launch');
    assert.ok(startup.cwd !== directory);
    assert.match(path.basename(startup.cwd), /^openpe-agent-/);
    await assert.rejects(stat(startup.cwd), { code: 'ENOENT' });
    assert.throws(() => process.kill(startup.pid, 0), 'The synthetic ACP process must be stopped.');
  };
  return { directory, launch, records, assertCleaned };
}

test('DeepSeek installs its execution guard and session tool scope before publishing readiness', () => {
  let guard: ((...args: unknown[]) => unknown) | undefined;
  let onAgentCreated: ((event: { agent: { ctx: { tools: unknown } } }) => void) | undefined;
  let ready = false;
  installDeepSeekBoundary({
    tools: {
      guard: (handler: typeof guard) => {
        guard = handler;
      },
      restrict: () => assert.fail('The global tool registry must not be restricted.'),
    },
    on(name: string, listener: typeof onAgentCreated) {
      assert.equal(name, 'agent/created');
      onAgentCreated = listener;
    },
    provide: (name: string, value: unknown) => {
      assert.equal(typeof guard, 'function');
      assert.equal(typeof onAgentCreated, 'function');
      assert.equal(name, 'openpeToolBoundary');
      assert.equal(value, true);
      ready = true;
    },
  });
  assert.equal(ready, true);
  assert.throws(() => onAgentCreated!({ agent: { ctx: { tools: {} } } }), /cannot enforce/);
  const restrictions: unknown[] = [];
  onAgentCreated!({
    agent: { ctx: { tools: { restrict: (filter: unknown) => restrictions.push(filter) } } },
  });
  assert.deepEqual(restrictions, [{ allow: [] }]);
  for (const input of [undefined, {}, { name: 'shell' }, { name: 'unregistered-future-tool' }]) {
    assert.equal(typeof guard!(input), 'string');
    assert.match(String(guard!(input)), /only its scoped/);
  }
  let providedWithoutGuard = false;
  assert.throws(
    () =>
      installDeepSeekBoundary({
        tools: {},
        provide: () => {
          providedWithoutGuard = true;
        },
      }),
    /cannot enforce/,
  );
  assert.equal(providedWithoutGuard, false);
});

test('DeepSeek ACP private workspaces contain the tool guard and readiness patch', async () => {
  for (const provider of providers) {
    const workspace = await prepareACPWorkspace(provider);
    try {
      assert.match(path.basename(workspace.directory), /^openpe-agent-/);
      const patch = JSON.parse(await readFile(workspace.args.at(-1)!, 'utf8'));
      assert.deepEqual(patch.find((entry: { id: string }) => entry.id === 'acp').inject, [
        'acpAppStartup',
        'openpeToolBoundary',
      ]);
      assert.equal(
        await readFile(path.join(workspace.directory, 'boundary.mjs'), 'utf8'),
        await readFile('server/deepseek-tool-boundary.mjs', 'utf8'),
      );
      assert.equal(
        await readFile(path.join(workspace.directory, 'agent-capabilities.mjs'), 'utf8'),
        await readFile('server/agent-capabilities.mjs', 'utf8'),
      );
    } finally {
      await rm(workspace.directory, { recursive: true, force: true });
    }
  }
  await assert.rejects(prepareACPWorkspace('claude'), /Unknown ACP/);
  await assert.rejects(prepareACPWorkspace('claude'), /Unknown ACP/);
});

test('ACP model discovery reads provider session catalogs without submitting a prompt', async (t) => {
  for (const provider of providers) {
    const mock = await fixture(t, provider, 'catalog');
    const result = await listAgentModels(provider, mock.directory, new AbortController().signal, {
      resolve: async () => mock.launch,
    });
    assert.deepEqual(
      result.models.map(({ id, label }: { id: string; label: string }) => ({ id, label })),
      [
        { id: firstModel, label: 'First' },
        { id: secondModel, label: 'Second' },
      ],
    );
    assert.equal(result.defaultModel, firstModel);
    const methods = (await mock.records())
      .filter((entry) => entry.type === 'request')
      .map((entry) => entry.method);
    assert.ok(methods.includes('session/new'));
    assert.equal(methods.includes('session/prompt'), false);
    assert.equal(methods.includes('thread/start'), false);
    await mock.assertCleaned();
  }
});

test('DeepSeek resumes its private ACP session only after the runtime proves automatic compaction', async (t) => {
  type NativeSession = NonNullable<NonNullable<Parameters<typeof runAgent>[5]>['nativeSession']>;
  const first: NativeSession = { continuing: false };
  const enabled = await fixture(t, 'deepseek', 'native-session');
  const disabled = await fixture(t, 'deepseek', 'native-session-auto-off');
  const run = (turn: string, nativeSession: NativeSession, mock = enabled) =>
    runAgent(
      'deepseek',
      { ...request, prompt: `${request.prompt} — ${turn}` },
      mock.directory,
      () => {},
      new AbortController().signal,
      { resolve: async () => mock.launch, nativeSession },
    );
  assert.equal((await run('First private turn', first)).outcome, 'completed');
  const session = first.session;
  assert.ok(session);
  t.after(() => session.close());
  const continued = { continuing: true, session };
  assert.equal((await run('Second private turn', continued)).outcome, 'completed');
  const enabledRecords = await enabled.records();
  const launches = enabledRecords.filter((entry) => entry.type === 'launch');
  assert.equal(launches.length, 2);
  assert.equal(launches[0].cwd, launches[1].cwd);
  assert.notEqual(launches[0].pid, launches[1].pid);
  assert.deepEqual(
    enabledRecords.filter((entry) => entry.type === 'request').map((entry) => entry.method),
    [
      'initialize',
      'session/new',
      'session/prompt',
      'session/close',
      'initialize',
      'session/resume',
      'session/prompt',
      'session/close',
    ],
  );
  await assert.rejects(
    run('Second private turn', continued, disabled),
    /could not verify automatic compaction/,
  );
  assert.ok(!(await disabled.records()).some((entry) => entry.method === 'session/prompt'));
  const noCompaction: NativeSession = { continuing: false };
  assert.equal((await run('First private turn', noCompaction, disabled)).outcome, 'completed');
  assert.equal(noCompaction.session, undefined);
  await session.close();
  await enabled.assertCleaned();
});

test('DeepSeek discovers native reasoning on the current and explicitly queried models without prompting', async (t) => {
  for (const [mode, model] of [
    ['reasoning-catalog', undefined],
    ['reasoning-catalog', secondModel],
    ['reasoning-no-second', secondModel],
  ] as const) {
    const mock = await fixture(t, 'deepseek', mode);
    const result = await listAgentModels('deepseek', mock.directory, new AbortController().signal, {
      model,
      resolve: async () => mock.launch,
    });
    assert.deepEqual(result, {
      defaultModel: firstModel,
      models: [
        {
          id: firstModel,
          label: 'First',
          deepseekReasoning: {
            currentValue: 'high',
            options: [
              { value: 'off', label: 'Off' },
              { value: 'high', label: 'High', description: 'Native first model level' },
            ],
          },
        },
        {
          id: secondModel,
          label: 'Second',
          ...(model && {
            deepseekReasoning:
              mode === 'reasoning-no-second'
                ? null
                : {
                    currentValue: 'fast',
                    options: [
                      { value: '', label: 'Provider default' },
                      { value: nativeEffort, label: 'Deep Plus' },
                      { value: 'fast', label: 'Fast' },
                    ],
                  },
          }),
        },
      ],
    });
    const records = await mock.records();
    assert.deepEqual(
      records
        .filter((entry) => entry.method === 'session/set_config_option')
        .map((entry) => entry.params),
      model ? [{ sessionId: 'fixture-deepseek', configId: 'model', value: model }] : [],
    );
    assert.equal(
      records.some((entry) => entry.method === 'session/prompt'),
      false,
    );
    await mock.assertCleaned();
  }
});

test('DeepSeek applies exact native reasoning after the model and retains its advertised default without an override', async (t) => {
  for (const effort of [nativeEffort, '', 'fast', undefined]) {
    const mock = await fixture(t, 'deepseek', 'reasoning-turn');
    const events: ChatEvent[] = [];
    const result = await runACPAgent(
      'deepseek',
      { ...request, model: secondModel, deepseekReasoningEffort: effort },
      (event: ChatEvent) => events.push(event),
      new AbortController().signal,
      { launch: mock.launch, timeoutMs: 2000 },
    );
    assert.equal(result.outcome, 'completed');
    assert.deepEqual(
      events.find((event) => event.type === 'agent-info'),
      {
        type: 'agent-info',
        model: secondModel,
        reasoningEffort: effort ?? 'fast',
      },
    );
    const records = await mock.records();
    const promptIndex = records.findIndex((entry) => entry.method === 'session/prompt');
    assert.ok(promptIndex > 0);
    assert.deepEqual(
      records
        .slice(0, promptIndex)
        .filter((entry) => entry.method === 'session/set_config_option')
        .map((entry) => [entry.params.configId, entry.params.value]),
      [
        ['model', secondModel],
        ...(effort !== undefined && effort !== 'fast' ? [['reasoning_effort', effort]] : []),
      ],
    );
    await mock.assertCleaned();
  }
});

test('ACP selected-model and image requests use explicit protocols without Claude/Codex fallback', async (t) => {
  for (const provider of providers) {
    const mock = await fixture(t, provider, 'images');
    const events: any[] = [];
    const result = await runAgent(
      provider,
      { ...request, model: secondModel, annotations: [annotation()] },
      mock.directory,
      (event: any) => events.push(event),
      new AbortController().signal,
      {
        resolve: async () => mock.launch,
      },
    );
    assert.equal(result.outcome, 'completed');
    assert.equal(
      events
        .filter((event) => event.type === 'text-delta')
        .map((event) => event.delta)
        .join(''),
      '电感 ripple.',
    );
    assert.equal(
      events.some((event) => event.type === 'capability-request'),
      false,
    );
    assert.ok(events.some((event) => event.type === 'agent-info' && event.model === secondModel));
    const records = await mock.records();
    const methods = records
      .filter((entry) => entry.type === 'request')
      .map((entry) => entry.method);
    assert.ok(methods.indexOf('session/new') < methods.indexOf('session/prompt'));
    assert.ok(methods.indexOf('session/set_config_option') < methods.indexOf('session/prompt'));
    const prompt = records.find((entry) => entry.method === 'session/prompt').params.prompt;
    assert.match(prompt[0].text, /Use only the supplied context and history/);
    assert.doesNotMatch(prompt[0].text, /openpe_(query|execute|observe)/);
    assert.equal(prompt[1].data, png);
    await mock.assertCleaned();
  }
});

test('ACP client filesystem, terminal and permission requests always receive denials', async (t) => {
  for (const provider of providers) {
    const mock = await fixture(t, provider, 'tools');
    const events: any[] = [];
    const result = await runACPAgent(
      provider,
      request,
      (event: any) => events.push(event),
      new AbortController().signal,
      { launch: mock.launch, timeoutMs: 2000 },
    );
    assert.equal(result.outcome, 'completed');
    assert.equal(
      (await mock.records()).filter((entry) => entry.type === 'tool-rejected').length,
      5,
    );
    assert.equal(
      events.some((event) => event.type === 'capability-request'),
      false,
    );
    await mock.assertCleaned();
  }
});

test('DeepSeek Workbench relays the three canonical tools and returns the host review result', async (t) => {
  const mock = await fixture(t, 'deepseek', 'live');
  const results: Record<string, unknown> = {
    openpe_query: { available: ['schematic.setValue'] },
    openpe_execute: { status: 'review-required', reviewId: 'reviewed-fixture' },
    openpe_observe: { cursor: 8, events: [], truncated: false },
  };
  const calls: unknown[] = [];
  const capabilities = await startBridge(t, (req, res) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      text += chunk;
    });
    req.on('end', () => {
      const body = JSON.parse(text);
      calls.push([req.url, req.method, req.headers['x-openpe-agent-token'], body]);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ result: results[body.tool] }));
    });
  });
  const result = await runAgent(
    'deepseek',
    request,
    mock.directory,
    () => {},
    new AbortController().signal,
    { resolve: async () => mock.launch, capabilities },
  );
  assert.equal(result.outcome, 'completed');
  assert.deepEqual(calls, [
    [
      bridgeRoute,
      'POST',
      bridgeToken,
      {
        tool: 'openpe_query',
        arguments: { name: 'capabilities.list', input: { includeSchema: false } },
      },
    ],
    [
      bridgeRoute,
      'POST',
      bridgeToken,
      {
        tool: 'openpe_execute',
        arguments: { name: 'schematic.setValue', input: { value: '10k' } },
      },
    ],
    [bridgeRoute, 'POST', bridgeToken, { tool: 'openpe_observe', arguments: { after: 7 } }],
  ]);
  const records = await mock.records();
  assert.match(
    records.find((entry) => entry.method === 'session/prompt').params.prompt[0].text,
    /openpe_query/,
  );
  assert.deepEqual(
    records.filter((entry) => entry.type === 'live-result'),
    Object.entries(results).map(([name, value]) => ({ type: 'live-result', name, value })),
  );
  await mock.assertCleaned();
});

test('DeepSeek refuses an incomplete capability bridge before launching ACP', async (t) => {
  const mock = await fixture(t, 'deepseek', 'live');
  await assert.rejects(
    runACPAgent('deepseek', request, () => {}, new AbortController().signal, {
      launch: mock.launch,
      capabilities: { url: `http://127.0.0.1:1${bridgeRoute}` },
    }),
    /capability connection is unavailable/,
  );
  await assert.rejects(mock.records(), { code: 'ENOENT' });
});

test('DeepSeek passes reviewed datasheet page images through its native image route', async (t) => {
  const mock = await fixture(t, 'deepseek', 'live-image');
  const capabilities = await startBridge(t, (req, res) => {
    req.resume();
    req.on('end', () => {
      res.end(
        JSON.stringify({
          result: { image: { mimeType: 'image/png', data: 'iVBORw0KGgo=', width: 1, height: 1 } },
        }),
      );
    });
  });
  const result = await runACPAgent('deepseek', request, () => {}, new AbortController().signal, {
    launch: mock.launch,
    capabilities,
  });
  assert.equal(result.outcome, 'completed');
  const records = await mock.records();
  assert.equal(records.filter(({ type }) => type === 'private-attachment').length, 1);
  assert.deepEqual(
    records.filter(({ type }) => type === 'image-result'),
    [
      { type: 'image-result', model: 'image', content: ['text', 'image'] },
      { type: 'image-result', model: 'text', content: ['text'] },
    ],
  );
  await mock.assertCleaned();
});

test('DeepSeek discards bounded native tool echoes while rejecting oversized assistant text', async (t) => {
  for (const mode of ['live-large', 'live-large-text']) {
    const mock = await fixture(t, 'deepseek', mode);
    const deltas: string[] = [];
    const promise = runACPAgent(
      'deepseek',
      request,
      (event: ChatEvent) => {
        if (event.type === 'text-delta') deltas.push(event.delta);
      },
      new AbortController().signal,
      {
        launch: mock.launch,
        capabilities: { url: `http://127.0.0.1:1${bridgeRoute}`, token: bridgeToken },
      },
    );
    if (mode === 'live-large') {
      assert.equal((await promise).outcome, 'completed');
      assert.equal(deltas.join(''), '电感 ripple.');
    } else {
      await assert.rejects(promise, /protocol response is too large/);
      assert.deepEqual(deltas, []);
    }
    await mock.assertCleaned();
  }
});

test('DeepSeek Raw KiCad discards inherited live credentials and retains its question-only guard', async (t) => {
  const mock = await fixture(t, 'deepseek', 'raw');
  const result = await runRawAgent(
    'deepseek',
    { prompt: request.prompt },
    () => {},
    new AbortController().signal,
    {
      resolve: async () => ({
        ...mock.launch,
        env: {
          ...mock.launch.env,
          OPENPE_AGENT_BRIDGE_URL: `http://127.0.0.1:1${bridgeRoute}`,
          OpenPE_Agent_Bridge_Token: bridgeToken,
          OpenPE_Questions_Url: 'http://foreign.invalid',
        },
      }),
      questions: {
        url: 'http://127.0.0.1:1/api/agent-questions/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        token: 'b'.repeat(64),
        ask: async () => assert.fail('The fixture tests availability without asking a question.'),
      },
    },
  );
  assert.equal(result.outcome, 'completed');
  await mock.assertCleaned();
});

test('DeepSeek cancellation stops its pending live call and preserves received text', async (t) => {
  const mock = await fixture(t, 'deepseek', 'live-cancel');
  const controller = new AbortController();
  const deltas: string[] = [];
  let reachedHost = false;
  const cancelWhenReady = () => {
    if (reachedHost && deltas.length) controller.abort();
  };
  const capabilities = await startBridge(t, (req) => {
    req.resume();
    req.on('end', () => {
      reachedHost = true;
      cancelWhenReady();
    });
  });
  t.after(() => controller.abort());
  const result = await runACPAgent(
    'deepseek',
    request,
    (event: ChatEvent) => {
      if (event.type === 'text-delta') {
        deltas.push(event.delta);
        cancelWhenReady();
      }
    },
    controller.signal,
    { launch: mock.launch, capabilities, timeoutMs: 2000 },
  );
  assert.equal(result.outcome, 'cancelled');
  assert.equal(reachedHost, true);
  assert.deepEqual(deltas, ['Before cancel.']);
  await mock.assertCleaned();
});

test('ACP unsupported model, effort and images fail before a prompt is sent', async (t) => {
  for (const provider of providers)
    for (const [mode, change, message] of [
      ['catalog', { model: 'not-advertised' }, /not advertised/],
      ['rejected-model', { model: secondModel }, /did not apply the selected model/],
      ['catalog', { effort: 'high' }, /configured reasoning effort/],
      ['reasoning-turn', { deepseekReasoningEffort: nativeEffort }, /requires a valid model/],
      ['reasoning-turn', { model: secondModel, deepseekReasoningEffort: 'high' }, /not advertised/],
      ['reasoning-turn', { model: firstModel, deepseekReasoningEffort: '' }, /not advertised/],
      [
        'reasoning-no-second',
        { model: secondModel, deepseekReasoningEffort: 'fast' },
        /not advertised/,
      ],
      ['reasoning-malformed', {}, /invalid reasoning effort metadata/],
      [
        'reasoning-set-error',
        { model: secondModel, deepseekReasoningEffort: nativeEffort },
        /authentication failed during reasoning effort selection/,
      ],
      [
        'reasoning-not-applied',
        { model: secondModel, deepseekReasoningEffort: nativeEffort },
        /did not apply the selected reasoning effort/,
      ],
      [
        'reasoning-model-drift',
        { model: secondModel, deepseekReasoningEffort: nativeEffort },
        /did not apply the selected reasoning effort/,
      ],
      ['no-images', { annotations: [annotation()] }, /does not advertise image support/],
    ] as const) {
      const mock = await fixture(t, provider, mode);
      await assert.rejects(
        runACPAgent(provider, { ...request, ...change }, () => {}, new AbortController().signal, {
          launch: mock.launch,
          timeoutMs: 2000,
        }),
        message,
      );
      assert.equal(
        (await mock.records()).some((entry) => entry.method === 'session/prompt'),
        false,
      );
      await mock.assertCleaned();
    }
});

test('ACP failed, incomplete, empty and invalid protocol responses never complete successfully', async (t) => {
  for (const provider of providers)
    for (const [mode, error] of [
      ['error', /failed during the model turn/],
      ['stopped', /stopped before completing/],
      ['empty', /no response content/],
      ['invalid-json', /invalid ACP response/],
      ['bad-version', /ACP version 1/],
      ['handshake-hang', /did not answer initialize/],
    ] as const) {
      const mock = await fixture(t, provider, mode);
      await assert.rejects(
        runACPAgent(provider, request, () => {}, new AbortController().signal, {
          launch: mock.launch,
          timeoutMs: 2000,
        }),
        error,
      );
      await mock.assertCleaned();
    }
});

test('DeepSeek diagnoses the failing phase and keeps native details out of chat errors', async (t) => {
  for (const [mode, diagnostic, submitted] of [
    ['startup-boundary-error', /could not enforce OpenPE's scoped tools during startup/, false],
    ['session-auth-error', /authentication failed during ACP session creation/, false],
    ['connection-error', /could not connect during the model turn/, true],
  ] as const) {
    const mock = await fixture(t, 'deepseek', mode);
    const deltas: string[] = [];
    await assert.rejects(
      runACPAgent(
        'deepseek',
        request,
        (event: ChatEvent) => {
          if (event.type === 'text-delta') deltas.push(event.delta);
        },
        new AbortController().signal,
        { launch: mock.launch, timeoutMs: 2000 },
      ),
      (error: Error) => {
        assert.match(error.message, diagnostic);
        assert.doesNotMatch(error.message, /private-fixture\.invalid|synthetic-credential-value/);
        return true;
      },
    );
    const prompts = (await mock.records()).filter((entry) => entry.method === 'session/prompt');
    assert.equal(prompts.length, submitted ? 1 : 0);
    assert.deepEqual(deltas, submitted ? ['电感', ' ripple.'] : []);
    await mock.assertCleaned();
  }
});

test('ACP cancellation retains received text and cleans the private process and workspace', async (t) => {
  for (const provider of providers) {
    const mock = await fixture(t, provider, 'cancel');
    const controller = new AbortController();
    const events: any[] = [];
    const result = await runACPAgent(
      provider,
      request,
      (event: any) => {
        events.push(event);
        if (event.type === 'text-delta') controller.abort();
      },
      controller.signal,
      { launch: mock.launch, timeoutMs: 2000 },
    );
    assert.equal(result.outcome, 'cancelled');
    assert.deepEqual(
      events.filter((event) => event.type === 'text-delta').map((event) => event.delta),
      ['电感'],
    );
    await mock.assertCleaned();
  }
});

test('DeepSeek registers the direct host definitions and restricts the agent to those functions', (t) => {
  const declaration = {
    name: 'read_geometry',
    description: 'Read geometry',
    inputSchema: { type: 'object', properties: {} },
    kind: 'query',
  };
  const env = {
    OPENPE_AGENT_BRIDGE_URL:
      'http://127.0.0.1:1234/api/agent-tools/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    OPENPE_AGENT_BRIDGE_TOKEN: 'f'.repeat(64),
    OPENPE_AGENT_TOOL_REGISTRY: JSON.stringify([declaration]),
  };
  for (const [k, v] of Object.entries(env)) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (old === undefined) delete process.env[k];
      else process.env[k] = old;
    });
  }
  const registered = new Map<string, any>();
  let guard: any, created: any, allow: any;
  installDeepSeekBoundary({
    tools: {
      guard: (fn: any) => {
        guard = fn;
      },
      restrict() {},
      checkGuards: (call: any) => ({ reason: guard(call) }),
      register: (def: any) => registered.set(def.name, def),
      executable: (name: string) => registered.get(name),
    },
    on: (_name: string, fn: any) => {
      created = fn;
    },
    provide() {},
  });
  created({
    agent: {
      ctx: {
        tools: {
          restrict: (rule: any) => {
            allow = rule.allow;
          },
        },
      },
    },
  });
  assert.deepEqual(allow, ['read_geometry']);
  assert.deepEqual(registered.get('read_geometry').parameters, declaration.inputSchema);
  assert.equal(guard({ name: 'read_geometry' }), undefined);
  assert.ok(guard({ name: 'openpe_execute' }));
});
