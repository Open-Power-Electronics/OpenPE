import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectAgents, resolveAgent, runAgent } from '../../server/agent/service.mjs';
import { listAgentModels } from '../../server/agent/models.mjs';
import { createEventNormalizer } from '../../server/agent/events.mjs';
import {
  piIsolationFlags,
  piToolAllowlistFlag,
  windowsDeepSeekNpmLaunch,
} from '../../server/agent/provider-runtime.mjs';
import { annotationFixture } from '../fixtures/annotation';
import { waitForProcessStopped } from '../../scripts/test-support/process.mjs';

const cwd = process.cwd();
const fixture = path.join(cwd, 'tests', 'fixtures', 'agent-pi-cli.mjs');
const launch = (mode = 'normal') => ({
  file: process.execPath,
  args: [fixture, mode],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});

test('Agent detection retains all supported identities when no runtime is detected', async () => {
  const calls: string[] = [];
  const agents = await detectAgents({
    resolve: async (id: string) => {
      calls.push(id);
      throw new Error('Fixture missing CLI');
    },
    exec: async () => {
      throw new Error('Missing agents must not execute');
    },
  });
  assert.deepEqual(calls, ['codex', 'claude', 'deepseek', 'pi', 'antigravity']);
  assert.deepEqual(
    agents.map((agent) => agent.id),
    calls,
  );
  for (const agent of agents) {
    assert.equal(agent.available, false);
    assert.equal(agent.installed, false);
    assert.equal(agent.auth, 'unknown');
    assert.ok('error' in agent);
    assert.match(agent.error, /missing CLI/);
  }
});

test('Detection distinguishes missing, incompatible and safely runnable agents without inference', async () => {
  const operations: string[] = [];
  const agents = await detectAgents({
    resolve: async (id: string) => ({ file: id, args: [], env: {} }),
    exec: async (file: string, args: string[]) => {
      operations.push(`${file} ${args.join(' ')}`);
      return {
        stdout: args.includes('--help')
          ? `${piIsolationFlags.join(' ')} ${piToolAllowlistFlag} --bare --effort --patch --profile --agent --disable-telemetry --log-file --include-default-customizations`
          : `${file} fixture version`,
      };
    },
  });
  for (const id of ['codex', 'claude', 'pi', 'antigravity']) {
    const agent = agents.find((item: any) => item.id === id);
    assert.equal(agent?.available, true);
    assert.equal(agent?.installed, true);
    assert.equal(agent?.supportsEffort, true);
    assert.equal(agent?.supportsCapabilities, true);
  }
  for (const id of ['deepseek']) {
    const agent = agents.find((item: any) => item.id === id);
    assert.equal(agent?.available, true);
    assert.equal(agent?.installed, true);
    assert.equal(agent?.supportsCapabilities, true);
    assert.equal(agent?.supportsEffort, undefined);
  }
  assert.ok(operations.every((operation) => / --(?:help|version)$/.test(operation)));
  const incompatible = await detectAgents({
    resolve: async () => launch('incompatible'),
    exec: async () => ({ stdout: piIsolationFlags.join(' ') }),
  });
  const incompatiblePi = incompatible.find((item: any) => item.id === 'pi');
  assert.ok(incompatiblePi && 'error' in incompatiblePi);
  assert.match(incompatiblePi.error, /Update Pi/);
});

test('Unknown providers cannot fall through to another agent protocol', async () => {
  const control = new AbortController();
  const resolve = async () => {
    throw new Error('Unknown providers must not spawn');
  };
  await assert.rejects(resolveAgent('unknown'), /Unknown agent/);
  await assert.rejects(
    runAgent(
      'unknown' as Parameters<typeof runAgent>[0],
      { prompt: 'test', context: {} },
      cwd,
      () => {},
      control.signal,
      { resolve },
    ),
    /Unknown agent/,
  );
  await assert.rejects(
    listAgentModels('unknown', cwd, control.signal, { resolve }),
    /Unknown agent/,
  );
  assert.throws(() => createEventNormalizer('unknown'), /Unknown agent event protocol/);
});

test('Pi uses isolated RPC with context-only instructions, reconciles snapshots and waits for settlement', async () => {
  const events: any[] = [];
  const result = await runAgent(
    'pi',
    { prompt: 'Explain ripple', context: {}, effort: 'high', model: 'fixture/fixture-model' },
    cwd,
    (event: any) => events.push(event),
    new AbortController().signal,
    {
      resolve: async () => launch(),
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
  assert.equal(events.filter((event) => event.type === 'text-replace').length, 0);
  assert.deepEqual(
    events.filter((event) => event.type.startsWith('context-')),
    [
      { type: 'context-compacted' },
      { type: 'context-usage', usedTokens: 8000, windowTokens: 64000 },
    ],
  );
  assert.equal(
    events.some((event) => event.type === 'agent-info' && event.model === 'fixture/fixture-model'),
    true,
  );
});

test('Pi retains the same RPC process and rechecks session identity and automatic compaction', async (t) => {
  type NativeSession = NonNullable<NonNullable<Parameters<typeof runAgent>[5]>['nativeSession']>;
  const first: NativeSession = { continuing: false };
  const run = (prompt: string, mode: string, nativeSession: NativeSession, events: any[] = []) =>
    runAgent(
      'pi',
      { prompt, context: {} },
      cwd,
      (event) => events.push(event),
      new AbortController().signal,
      {
        resolve: async () => launch(mode),
        nativeSession,
      },
    );
  assert.equal((await run('First private turn', 'native-session', first)).outcome, 'completed');
  const session = first.session;
  assert.ok(session);
  t.after(() => session.close());
  const continued = { continuing: true, session };
  assert.equal(
    (await run('Second private turn', 'native-session', continued)).outcome,
    'completed',
  );
  for (const [mode, error] of [
    ['native-session-disable', /automatic compaction is disabled/],
    ['native-session-wrong', /verify the private OpenPE session/],
  ] as const) {
    const events: any[] = [];
    const candidate: NativeSession = { continuing: false };
    assert.equal((await run('First private turn', mode, candidate)).outcome, 'completed');
    const handle = candidate.session;
    assert.ok(handle);
    t.after(() => handle.close());
    assert.equal(
      (await run('Second private turn', mode, { continuing: true, session: handle }, events))
        .outcome,
      'failed',
    );
    assert.match(events.find((event) => event.type === 'error').text, error);
    assert.equal(
      events.some((event) => event.type === 'text-delta'),
      false,
    );
  }
  const noCompaction: NativeSession = { continuing: false };
  assert.equal(
    (await run('First private turn', 'native-session-auto-off', noCompaction)).outcome,
    'completed',
  );
  assert.equal(noCompaction.session, undefined);
  assert.equal(
    (await run('First private turn', 'native-session-no-metadata', noCompaction)).outcome,
    'completed',
  );
  assert.equal(noCompaction.session, undefined);
});

test('Pi initializes only the scoped tools and refuses an unproved or extra active tool', async (t) => {
  const base = launch();
  const bridgePath = '/api/agent-tools/12345678-1234-1234-1234-123456789abc';
  const bridgeCalls: unknown[] = [];
  const bridge = createServer(async (request, response) => {
    const body = [];
    for await (const part of request) body.push(part);
    bridgeCalls.push({
      method: request.method,
      path: request.url,
      token: request.headers['x-openpe-agent-token'],
      call: JSON.parse(Buffer.concat(body).toString()),
    });
    response.end(
      JSON.stringify({
        result: {
          accepted: true,
          ...(bridgeCalls.length === 1 && { largeText: 'x'.repeat(2_050_000) }),
        },
      }),
    );
  });
  bridge.listen(0, '127.0.0.1');
  await once(bridge, 'listening');
  t.after(() => new Promise((resolve) => bridge.close(resolve)));
  const address = bridge.address();
  assert.ok(address && typeof address !== 'string');
  const capabilities = {
    url: `http://127.0.0.1:${address.port}${bridgePath}`,
    token: 'a'.repeat(64),
    call: async () => {
      throw new Error('Pi uses its local HTTP tool bridge.');
    },
  };
  const run = async (mode: string, connection = capabilities) => {
    const events: Array<{ type: string; text?: string }> = [];
    const result = await runAgent(
      'pi',
      { prompt: 'Read and update the fixture', context: {} },
      cwd,
      (event: { type: string; text?: string }) => events.push(event),
      new AbortController().signal,
      {
        resolve: async () => ({
          ...launch(mode),
          env: {
            ...base.env,
            OPENPE_AGENT_BRIDGE_TOKEN: 'inherited-capability-token',
            OPENPE_QUESTIONS_URL: 'inherited-question-url',
            OPENPE_QUESTIONS_TOKEN: 'inherited-question-token',
          },
        }),
        capabilities: connection,
      },
    );
    return { result, events };
  };
  const accepted = await run('scoped-normal');
  assert.equal(accepted.result.outcome, 'completed', JSON.stringify(accepted.events));
  for (const [mode, error] of [
    ['scoped-unproved', /did not prove the scoped OpenPE tools before prompting/],
    ['scoped-unexpected-tool', /did not activate exactly the scoped OpenPE tools/],
    ['scoped-oversized-unknown', /Pi event exceeds the 2 MB limit/],
    ['scoped-endless-echo', /Pi transcript echo exceeds the adapter limit/],
  ] as const) {
    const { result, events } = await run(mode);
    assert.equal(result.outcome, 'failed');
    assert.match(events.find((event) => event.type === 'error')?.text ?? '', error);
    assert.equal(
      events.some((event) => event.type === 'text-delta'),
      false,
    );
  }
  const invalid = await run('scoped-normal', { ...capabilities, url: 'https://example.test/' });
  assert.equal(invalid.result.outcome, 'failed');
  assert.match(
    invalid.events.find((event) => event.type === 'error')?.text ?? '',
    /OpenPE capability connection is unavailable/,
  );
  assert.deepEqual(
    bridgeCalls,
    [
      { tool: 'openpe_query', arguments: { name: 'core.state' } },
      {
        tool: 'openpe_execute',
        arguments: {
          name: 'schematic.delete',
          input: { schematicId: 'fixture', ids: ['resistor'] },
        },
      },
      { tool: 'openpe_observe', arguments: {} },
    ].map((call) => ({ method: 'POST', path: bridgePath, token: capabilities.token, call })),
  );
});

test('Pi model discovery accepts a state-first response and marks non-text models unavailable', async () => {
  const result = await listAgentModels('pi', cwd, new AbortController().signal, {
    resolve: async () => launch(),
  });
  assert.equal(result.defaultModel, 'fixture/fixture-model');
  assert.deepEqual(
    result.models.map((item: any) => item.id),
    [
      'fixture/fixture-model',
      'fixture/ordinary-reasoner',
      'fixture/restricted-reasoner',
      'fixture/no-reasoning',
      'fixture/image-only',
    ],
  );
  assert.deepEqual(result.models[0].efforts, [
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ]);
  assert.deepEqual(result.models[1].efforts, ['off', 'minimal', 'low', 'medium', 'high']);
  assert.deepEqual(result.models[2].efforts, ['high', 'max']);
  assert.deepEqual(result.models[3].efforts, ['off']);
  assert.equal(result.models[4].textInput, false);
});

test('Pi reads over 2 MB of aggregated models, including long and namespaced upstream IDs', async () => {
  const result = await listAgentModels('pi', cwd, new AbortController().signal, {
    resolve: async () => launch('large-catalog'),
  });
  assert.equal(result.defaultModel, 'fixture/fixture-model');
  assert.equal(result.models.length, 2307);
  assert.equal(result.models[0].id, 'fixture/catalog-model-0');
  assert.equal(result.models[2299].id, 'fixture/catalog-model-2299');
  assert.equal(result.models[2300].id, 'public/@group/network+v2');
  assert.equal(result.models[2301].id, 'other/family/' + 'a'.repeat(260));
  assert.equal(result.models[2302].id, 'fixture/fixture-model');
  assert.ok(result.models.every((item: any) => !('metadata' in item)));
  assert.ok(result.models.every((item: any) => item.id !== 'fixture/--bad'));
});

test('a complete Pi catalog survives a missing default without guessing or enabling duplicate image-only models', async (t) => {
  const result = await listAgentModels('pi', cwd, t.signal, {
    resolve: async () => launch('catalog-stalled-state'),
  });
  assert.equal(result.defaultModel, null);
  assert.equal(result.models.length, 5);
  assert.equal(result.models[4].textInput, false);
  assert.equal(result.models[4].label, 'image-only');
});

test('Pi preserves a complete list on clean EOF without state and rejects a crash', async (t) => {
  const result = await listAgentModels('pi', cwd, t.signal, {
    resolve: async () => launch('catalog-eof'),
  });
  assert.equal(result.defaultModel, null);
  assert.deepEqual(
    result.models.map((item: any) => item.id),
    ['fixture/fixture-model'],
  );
  await assert.rejects(
    listAgentModels('pi', cwd, t.signal, { resolve: async () => launch('catalog-crash') }),
    /stopped during model discovery/,
  );
});

test('the extra Pi record budget applies only to bounded model lists', async (t) => {
  for (const [mode, reason] of [
    ['large-state', /2 MB/],
    ['excessive-catalog', /more than 4096/],
    ['catalog-mismatch', /invalid model list/],
  ] as const) {
    await assert.rejects(
      listAgentModels('pi', cwd, t.signal, {
        resolve: async () => launch(mode),
      }),
      reason,
    );
  }
});

test('Pi refuses to prompt when the selected provider-qualified model was not applied', async () => {
  const events: any[] = [];
  const result = await runAgent(
    'pi',
    { prompt: 'Fixture question', context: {}, model: 'fixture/ordinary-reasoner' },
    cwd,
    (event: any) => events.push(event),
    new AbortController().signal,
    { resolve: async () => launch() },
  );
  assert.equal(result.outcome, 'failed');
  assert.match(
    events.find((event) => event.type === 'error')?.text || '',
    /did not apply the selected model/,
  );
});

test('Pi sends every native thinking level unchanged and rejects silent clamping before prompting', async () => {
  for (const effort of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    const events: any[] = [];
    const result = await runAgent(
      'pi',
      { prompt: 'Explain ripple', context: {}, effort, model: 'fixture/fixture-model' },
      cwd,
      (event) => events.push(event),
      new AbortController().signal,
      { resolve: async () => launch(`effort-${effort}`) },
    );
    assert.equal(result.outcome, 'completed', JSON.stringify(events));
    assert.equal(events.find((event) => event.type === 'agent-info')?.reasoningEffort, effort);
  }
  const events: any[] = [];
  const result = await runAgent(
    'pi',
    { prompt: 'Explain ripple', context: {}, effort: 'max', model: 'fixture/fixture-model' },
    cwd,
    (event) => events.push(event),
    new AbortController().signal,
    { resolve: async () => launch('clamped-effort') },
  );
  assert.equal(result.outcome, 'failed');
  assert.match(
    events.find((event) => event.type === 'error')?.text || '',
    /did not apply the configured reasoning effort/,
  );
});

test('Agent runtimes reject reasoning values from another provider before resolving its CLI', async () => {
  for (const [provider, effort] of [
    ['codex', 'off'],
    ['claude', 'ultra'],
    ['pi', 'none'],
    ['deepseek', 'medium'],
  ] as const) {
    await assert.rejects(
      runAgent(
        provider,
        { prompt: 'Test', context: {}, effort },
        cwd,
        () => {},
        new AbortController().signal,
        {
          resolve: async () => {
            throw new Error('Invalid reasoning effort must not resolve a CLI');
          },
        },
      ),
      /configured reasoning effort/,
    );
  }
});

test('Pi receives validated annotation images directly in its prompt without temporary files', async () => {
  const result = await runAgent(
    'pi',
    { prompt: 'Inspect annotation', context: {}, annotations: [annotationFixture()] },
    cwd,
    () => {},
    new AbortController().signal,
    { resolve: async () => launch('images') },
  );
  assert.equal(result.outcome, 'completed');
});

test('Pi leaves its native retry in control until settlement and replaces abandoned text', async () => {
  for (const { mode, text, error } of [
    { mode: 'retry-recovered', text: '电感 ripple.' },
    { mode: 'retry-zero', text: '电感 ripple.' },
    { mode: 'retry-same', text: '电感 ripple.' },
    {
      mode: 'retry-exhausted',
      text: 'Last partial.',
      error:
        'Pi could not connect during the model turn. Check the provider endpoint and network access in Pi.',
    },
    {
      mode: 'retry-empty',
      text: '',
      error: 'No content returned. Check your Pi model and sign-in.',
    },
  ]) {
    const events: any[] = [];
    const result = await runAgent(
      'pi',
      { prompt: 'Explain ripple', context: {} },
      cwd,
      (event: any) => events.push(event),
      new AbortController().signal,
      { resolve: async () => launch(mode) },
    );
    assert.equal(result.outcome, error ? 'failed' : 'completed');
    assert.deepEqual(
      events.filter((event) => event.type === 'error').map((event) => event.text),
      error ? [error] : [],
    );
    assert.equal(events.filter((event) => event.stage === 'retrying').length, 1);
    const report = { type: 'context-usage', usedTokens: 16000, windowTokens: 64000 };
    assert.deepEqual(
      events.filter((event) => event.type.startsWith('context-')),
      [report, { type: 'context-usage-cleared' }, ...(mode === 'retry-same' ? [report] : [])],
      mode,
    );
    const changes = events.filter((event) => ['text-delta', 'text-replace'].includes(event.type));
    assert.deepEqual(changes.slice(0, 2), [
      { type: 'text-delta', delta: 'Abandoned partial' },
      { type: 'text-replace', text: '' },
    ]);
    assert.equal(
      changes.reduce(
        (reply, event) => (event.type === 'text-replace' ? event.text : reply + event.delta),
        '',
      ),
      text,
    );
  }
});

test('Pi fails clearly on incompatible versions, forbidden actions, model failure, cancellation and timeout', async () => {
  const request = { prompt: 'Explain ripple', context: {} };
  await assert.rejects(
    runAgent('pi', request, cwd, () => {}, new AbortController().signal, {
      resolve: async () => launch('incompatible'),
    }),
    /Update Pi/,
  );
  for (const [mode, expected] of [
    ['tool', /attempted a tool/],
    ['error', /Pi failed during the model turn/],
    ['error-auth', /Pi authentication failed during the model turn/],
    ['reject-rate', /The Pi model provider rate limit was reached during the model turn/],
    ['handshake-hang', /timed out/],
  ] as const) {
    const events: any[] = [];
    const result = await runAgent(
      'pi',
      request,
      cwd,
      (event: any) => events.push(event),
      new AbortController().signal,
      {
        resolve: async () => launch(mode),
        timeoutMs: mode === 'handshake-hang' ? 1000 : 10000,
      },
    );
    assert.equal(result.outcome, 'failed');
    assert.match(events.find((event) => event.type === 'error')?.text || '', expected);
    assert.doesNotMatch(JSON.stringify(events), /private-fixture-token|fixture\.invalid/);
  }
  const control = new AbortController();
  const pending = runAgent(
    'pi',
    request,
    cwd,
    () => {
      control.abort();
    },
    control.signal,
    { resolve: async () => launch('hang') },
  );
  assert.equal((await pending).outcome, 'cancelled');
});

test(
  'Windows Codex lookup starts the npm executable directly even with a stale desktop PATH',
  { skip: process.platform !== 'win32' },
  async () => {
    assert.ok(process.env.APPDATA);
    const npmBin = path.join(process.env.APPDATA, 'npm');
    const shim = path.join(npmBin, 'codex.cmd');
    const modules = path.join(npmBin, 'node_modules');
    const packageRoot = path.join(modules, '@openai', 'codex');
    const launcher = path.join(packageRoot, 'bin', 'codex.js');
    const platformExe = path.join(
      '@openai',
      `codex-win32-${process.arch}`,
      'vendor',
      `${process.arch === 'x64' ? 'x86_64' : 'aarch64'}-pc-windows-msvc`,
      'bin',
      'codex.exe',
    );
    const nested = path.join(packageRoot, 'node_modules', platformExe);
    const hoisted = path.join(modules, platformExe);
    const olderCodex = 'C:\\Existing Codex\\bin\\codex.exe';
    const env = { APPDATA: process.env.APPDATA, PATH: path.dirname(olderCodex) };

    const updated = await resolveAgent('codex', {
      env,
      exists: (file: string) => [shim, launcher, nested, hoisted, olderCodex].includes(file),
    });
    assert.equal(updated.file, nested);
    assert.deepEqual(updated.args, []);
    assert.equal(updated.env.CODEX_MANAGED_PACKAGE_ROOT, packageRoot);
    assert.equal(updated.env.CODEX_MANAGED_BY_NPM, '1');

    const withHoistedBinary = await resolveAgent('codex', {
      env,
      exists: (file: string) => [shim, launcher, hoisted, olderCodex].includes(file),
    });
    assert.equal(withHoistedBinary.file, hoisted);

    const incomplete = await resolveAgent('codex', {
      env,
      exists: (file: string) => [shim, launcher, olderCodex].includes(file),
    });
    assert.equal(incomplete.file, olderCodex);
    assert.deepEqual(incomplete.args, []);
  },
);

test(
  'Windows Claude npm lookup launches its native executable directly from a PATH shim',
  { skip: process.platform !== 'win32' },
  async () => {
    const npmBin = 'C:\\Claude npm prefix';
    const shim = path.join(npmBin, 'claude.cmd');
    const executable = path.join(
      npmBin,
      'node_modules',
      '@anthropic-ai',
      'claude-code',
      'bin',
      'claude.exe',
    );
    const native = await resolveAgent('claude', {
      env: { PATH: npmBin },
      exists: (file: string) => [shim, executable].includes(file),
    });
    assert.equal(native.file, executable);
    assert.deepEqual(native.args, []);
    assert.equal(native.env, process.env);
  },
);

test(
  'Windows Claude lookup finds the per-user npm executable when PATH has no launcher',
  { skip: process.platform !== 'win32' },
  async () => {
    assert.ok(process.env.APPDATA);
    const npmBin = path.join(process.env.APPDATA, 'npm');
    const shim = path.join(npmBin, 'claude.cmd');
    const executable = path.join(
      npmBin,
      'node_modules',
      '@anthropic-ai',
      'claude-code',
      'bin',
      'claude.exe',
    );
    const native = await resolveAgent('claude', {
      env: { APPDATA: process.env.APPDATA },
      exists: (file: string) => [shim, executable].includes(file),
    });
    assert.equal(native.file, executable);
    assert.deepEqual(native.args, []);
  },
);

test(
  'Windows Claude lookup rejects a retired JavaScript npm entry without its native executable',
  { skip: process.platform !== 'win32' },
  async () => {
    const npmBin = 'C:\\Incomplete Claude npm';
    const shim = path.join(npmBin, 'claude.cmd');
    const retiredEntry = path.join(
      npmBin,
      'node_modules',
      '@anthropic-ai',
      'claude-code',
      'cli.js',
    );
    await assert.rejects(
      resolveAgent('claude', {
        env: { PATH: npmBin },
        exists: (file: string) => [shim, retiredEntry].includes(file),
      }),
      /Could not detect Claude Code/,
    );
  },
);

test(
  'Windows Claude lookup preserves direct native executable discovery',
  { skip: process.platform !== 'win32' },
  async () => {
    const executable = 'C:\\Standalone Claude\\claude.exe';
    const native = await resolveAgent('claude', {
      env: { PATH: path.dirname(executable) },
      exists: (file: string) => file === executable,
    });
    assert.equal(native.file, executable);
    assert.deepEqual(native.args, []);
    assert.equal(native.env, process.env);
  },
);

test(
  'Windows DeepSeek npm lookup prefers its external sibling Node and clears the Electron selector',
  { skip: process.platform !== 'win32' },
  async () => {
    const directory = 'C:\\DeepSeek npm';
    const shim = path.join(directory, 'dsh.cmd');
    const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const node = path.join(directory, 'node.exe');
    const previous = process.env.ELECTRON_RUN_AS_NODE;
    process.env.ELECTRON_RUN_AS_NODE = '1';
    try {
      const calls: string[][] = [];
      const native = await resolveAgent('deepseek', {
        env: { PATH: directory },
        exists: (file: string) => [shim, entry, node].includes(file),
        exec: async (file: string, args: string[], options: any) => {
          calls.push([file, ...args]);
          assert.equal(file, node);
          assert.equal(args[0], '--eval');
          assert.equal(options.windowsHide, true);
          assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
          return { stdout: JSON.stringify({ node: '24.22.0', electron: null }) };
        },
      });
      assert.equal(native.file, node);
      assert.deepEqual(native.args, [entry]);
      assert.equal(native.env.ELECTRON_RUN_AS_NODE, undefined);
      assert.equal(process.env.ELECTRON_RUN_AS_NODE, '1');
      assert.deepEqual(
        calls.map(([file]) => file),
        [node],
      );
    } finally {
      if (previous === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
      else process.env.ELECTRON_RUN_AS_NODE = previous;
    }
  },
);

test(
  'Windows DeepSeek npm lookup rejects Electron, old Node and relative or shell candidates before using PATH Node',
  { skip: process.platform !== 'win32' },
  async () => {
    const directory = 'C:\\DeepSeek npm';
    const shim = path.join(directory, 'dsh.cmd');
    const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const electron = path.join(directory, 'node.exe');
    const oldNode = 'C:\\Old Node\\node.exe';
    const node = 'C:\\Program Files\\nodejs\\node.exe';
    const probes: string[] = [];
    const native = await resolveAgent('deepseek', {
      env: {
        PATH: [
          '.',
          'relative',
          'C:\\other',
          directory,
          path.dirname(oldNode),
          path.dirname(node),
        ].join(';'),
      },
      exists: (file: string) =>
        [shim, entry, electron, oldNode, node, 'node.exe', 'C:\\other\\node.cmd'].includes(file),
      exec: async (file: string, args: string[]) => {
        probes.push(file);
        assert.equal(args[0], '--eval');
        return {
          stdout: JSON.stringify({
            node: file === oldNode ? '22.16.0' : '24.9.0',
            electron: file === electron ? '45.0.0' : null,
          }),
        };
      },
    });
    assert.deepEqual(probes, [electron, oldNode, node]);
    assert.equal(native.file, node);
    assert.deepEqual(native.args, [entry]);
  },
);

test(
  'Windows DeepSeek npm lookup fails without verified external Node instead of using the host runtime',
  { skip: process.platform !== 'win32' },
  async () => {
    assert.ok(process.env.APPDATA);
    const directory = path.join(process.env.APPDATA, 'npm');
    const shim = path.join(directory, 'dsh.cmd');
    const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const node = path.join(directory, 'node.exe');
    for (const metadata of [
      JSON.stringify({ node: '24.22.0', electron: '45.0.0' }),
      JSON.stringify({ node: '24.8.9', electron: null }),
      JSON.stringify({ node: 'not a version', electron: null }),
      'invalid metadata',
    ]) {
      await assert.rejects(
        resolveAgent('deepseek', {
          env: { APPDATA: process.env.APPDATA },
          exists: (file: string) => [shim, entry, node, process.execPath].includes(file),
          exec: async (file: string) => {
            assert.equal(file, node);
            return { stdout: metadata };
          },
        }),
        /DeepSeek Harness requires an external Node\.js 24\.9\.0 or newer executable/,
      );
    }
  },
);

test(
  'Windows DeepSeek Node discovery bounds candidate count and shares a ten-second deadline',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const directory = 'C:\\DeepSeek npm';
    const shim = path.join(directory, 'dsh.cmd');
    const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    const nodes = Array.from({ length: 12 }, (_, index) => `C:\\Node ${index}\\node.exe`);
    let clock = 0;
    t.mock.method(performance, 'now', () => clock);
    for (const elapsedPerProbe of [0, 4000]) {
      const calls: { file: string; timeout: number }[] = [];
      await assert.rejects(
        windowsDeepSeekNpmLaunch(
          shim,
          (file: string) => file === entry || nodes.includes(file),
          async (file: string, args: string[], options: any) => {
            calls.push({ file, timeout: options.timeout });
            assert.equal(args[0], '--eval');
            clock += Math.min(elapsedPerProbe, options.timeout);
            throw new Error('Fixture incompatible Node');
          },
          { PATH: nodes.map((file) => path.dirname(file)).join(';') },
        ),
        /requires an external Node/,
      );
      assert.deepEqual(
        calls.map(({ file }) => file),
        nodes.slice(0, elapsedPerProbe ? 3 : 8),
      );
      assert.deepEqual(
        calls.map(({ timeout }) => timeout),
        elapsedPerProbe ? [5000, 5000, 2000] : Array(8).fill(5000),
      );
    }
  },
);

test(
  'POSIX CLI lookup uses fixed user and system bins',
  { skip: process.platform === 'win32' },
  async () => {
    const home = '/fixture-home';
    const codex = path.join(home, '.local', 'bin', 'codex');
    const launch = await resolveAgent('codex', {
      home,
      exec: async () => {
        throw new Error('not on PATH');
      },
      exists: (file: string) => file === codex,
    });
    assert.equal(launch.file, codex);
    const pi = path.join(home, '.pi', 'agent', 'bin', 'pi');
    const piLaunch = await resolveAgent('pi', {
      home,
      exec: async () => {
        throw new Error('not on PATH');
      },
      exists: (file: string) => file === pi,
    });
    assert.equal(piLaunch.file, pi);
  },
);

test(
  'POSIX cleanup signals the detached process group',
  { skip: process.platform === 'win32' },
  async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'openpe-group-'));
    const script = path.join(cwd, 'group.mjs');
    await writeFile(
      script,
      [
        "import { spawn } from 'node:child_process';",
        "import { writeFileSync } from 'node:fs';",
        "const grand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
        "writeFileSync('grandchild.pid', String(grand.pid));",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );
    let pid = 0;
    try {
      const result = await runAgent(
        'codex',
        { prompt: 'group', context: {} },
        cwd,
        () => {},
        new AbortController().signal,
        {
          resolve: async () => ({ file: process.execPath, args: [script], env: process.env }),
          timeoutMs: 1500,
        },
      );
      assert.equal(result.outcome, 'failed');
      pid = Number(await readFile(path.join(cwd, 'grandchild.pid'), 'utf8'));
      await waitForProcessStopped(pid);
    } finally {
      if (pid) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // The group signal already stopped it.
        }
      }
      await rm(cwd, { recursive: true, force: true });
    }
  },
);
