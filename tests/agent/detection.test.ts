import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { readAgentDetection, type Agent } from '../../lib/agent/discovery';
import { agentProviderIds } from '../../lib/agent/providers';
import { detectAgent, detectAgents } from '../../server/agent/service.mjs';
import { piIsolationFlags } from '../../server/agent/provider-runtime.mjs';
import { startServer } from '../../server/index.mjs';

const type = 'application/x-ndjson';
const cli = async (id: string) => ({ file: id, args: [], env: {} });

test('detection parses exact help flags from either stream and keeps native diagnostics private', async () => {
  const agents = await detectAgents({
    resolve: cli,
    exec: async (id: string, args: string[]) => {
      if (id === 'codex') throw new Error('Untrusted stderr: private.invalid/?token=secret');
      if (args[0] === '--version') return { stdout: '\x1b[32m1.2.3\x1b[0m\nprivate diagnostic' };
      return {
        stdout: '',
        stderr:
          id === 'claude'
            ? '  --bare   --effort=VALUE'
            : id === 'pi'
              ? piIsolationFlags.join(' ') + ' --tools-extra'
              : '--profile --patch-file',
      };
    },
  });
  assert.equal(agents[0].installed, true);
  assert.equal(agents[0].available, false);
  assert.doesNotMatch(JSON.stringify(agents), /secret|private|invalid\/\?/);
  assert.equal(agents[1].version, '1.2.3');
  assert.equal(agents[1].supportsEffort, true);
  assert.equal(agents[1].available, true);
  for (const agent of agents.slice(2)) assert.equal(agent.available, false);
  const missing = await detectAgents({
    resolve: cli,
    exec: async () => ({ stdout: '--effort --bare-mode' }),
  });
  assert.equal(missing[1].available, false);
});

test('version and capability probes can overlap without publishing a partial or unverified status', async () => {
  for (const parallelism of [2, 16]) {
    const version = Promise.withResolvers<string>();
    const calls: string[] = [];
    const status = detectAgent('claude', {
      parallelism,
      resolve: cli,
      exec: async (_id: string, [flag]: string[]) => {
        calls.push(flag);
        if (flag === '--version') return { stdout: await version.promise };
        return { stdout: '--bare-other --effort' };
      },
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, parallelism === 2 ? ['--version'] : ['--version', '--help']);
    version.resolve('2.1.332 (Claude Code)');
    const result = await status;
    assert.equal(result.available, false);
    assert.equal(result.version, '2.1.332 (Claude Code)');
    assert.deepEqual(calls, ['--version', '--help']);
  }
});

async function localService(t: TestContext, agentDetector: typeof detectAgents) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-agent-detection-'));
  const server = await startServer({ dataDir, agentDetector });
  t.after(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const url = server.base + '/api/agents';
  const headers = { 'X-OpenPE-Token': server.token, Accept: type };
  return { server, url, headers };
}

test(
  'one authenticated scan releases the selected provider while another probe is pending',
  { timeout: 15000 },
  async (t) => {
    const gate = Promise.withResolvers<void>();
    const received = Promise.withResolvers<Agent[]>();
    let probes = 0;
    const { url, headers } = await localService(t, (options) =>
      detectAgents({
        ...options,
        resolve: async (id: string) => {
          probes++;
          if (id !== 'codex') await gate.promise;
          return cli(id);
        },
        exec: async () => ({ stdout: '1.0.0' }),
      }),
    );
    try {
      assert.equal((await fetch(url, { headers: { Accept: type } })).status, 401);
      assert.equal(
        (await fetch(url, { headers: { ...headers, Origin: 'https://other.invalid' } })).status,
        403,
      );
      assert.equal((await fetch(url + '?provider=codex', { headers })).status, 400);
      assert.equal(probes, 0);
      const response = await fetch(url, { headers, signal: t.signal });
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(response.headers.get('content-type')?.startsWith(type));
      const stream = readAgentDetection(response, t.signal, received.resolve);
      const first = await received.promise;
      assert.deepEqual(
        first.map(({ id }) => id),
        ['codex'],
      );
      assert.equal(first[0].available, true);
      assert.equal(first[0].auth, 'unknown');
      gate.resolve();
      const agents = await stream;
      assert.equal(probes, agentProviderIds.length);
      assert.deepEqual(
        agents.map(({ id }) => id),
        agentProviderIds,
      );
      const ordinary = await fetch(url, { headers: { ...headers, Accept: 'application/json' } });
      assert.deepEqual(await readAgentDetection(ordinary, t.signal, () => assert.fail()), agents);
    } finally {
      gate.resolve();
    }
  },
);

for (const reason of ['disconnect', 'shutdown', 'mode switch'] as const) {
  test(
    'Agent detection cancels outstanding CLI probes on ' + reason,
    { timeout: 15000 },
    async (t) => {
      const cancelled = Promise.withResolvers<void>();
      let active = 0;
      const { server, url, headers } = await localService(t, (options) =>
        detectAgents({
          ...options,
          resolve: cli,
          parallelism: 16,
          exec: async (id: string, args: string[], { signal }: { signal: AbortSignal }) => {
            if (id === 'codex') return { stdout: 'codex-cli 1.0.0' };
            assert.ok(['--help', '--version'].includes(args.at(-1)!));
            active++;
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
            if (!--active) cancelled.resolve();
            throw new Error('cancelled');
          },
        }),
      );
      const client = new AbortController();
      const response = await fetch(url, { headers, signal: client.signal });
      assert.equal(active, 2 * (agentProviderIds.length - 1));
      if (reason === 'disconnect') client.abort();
      else if (reason === 'shutdown') await server.close();
      else server.setRawKiCadMode(true);
      await cancelled.promise;
      assert.equal(active, 0);
      await assert.rejects(response.text());
    },
  );
}

test(
  'a CLI change retires its scan and pending models without interrupting another provider',
  { timeout: 15000 },
  async (t) => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-agent-change-'));
    const waiting = new Map<string, AbortSignal>();
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const wait = async (id: string, signal: AbortSignal) => {
      waiting.set(id, signal);
      if (waiting.size === 3) ready.resolve();
      // Simulate native cleanup that takes longer than the HTTP cancellation.
      await release.promise;
      return { models: [] };
    };
    const server = await startServer({
      dataDir,
      agentDetector: async (options: { signal?: AbortSignal } = {}) => {
        await wait('scan', options.signal!);
        return [];
      },
      modelLister: (id, _cwd, signal) => wait(id, signal),
    });
    t.after(async () => {
      release.resolve();
      await server.close();
      await rm(dataDir, { recursive: true, force: true });
    });
    const read = (route: string) =>
      fetch(server.base + '/api/' + route, {
        headers: { 'X-OpenPE-Token': server.token },
        signal: t.signal,
      });
    const scan = assert.rejects(read('agents'));
    const models = assert.rejects(read('models?provider=codex'));
    const unaffected = read('models?provider=pi');
    await ready.promise;
    await server.configureAgentCli('codex', null, () => {});
    assert.equal(waiting.get('scan')?.aborted, true);
    assert.equal(waiting.get('codex')?.aborted, true);
    assert.equal(waiting.get('pi')?.aborted, false);
    await Promise.all([scan, models]);
    release.resolve();
    const result = await unaffected;
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { models: [] });
  },
);

test('the Agent stream accepts split UTF-8 but rejects repeated, malformed, oversized and missing rows', async (t) => {
  const rows = agentProviderIds.map((id) => ({
    id,
    available: true,
    installed: true,
    custom: false,
    auth: 'unknown',
    path: '本机/' + id,
  }));
  const line = (row: unknown) => JSON.stringify(row) + '\n';
  const text = rows.map(line).join('');
  const headers = { 'Content-Type': type };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const delivered: number[] = [];
  assert.deepEqual(
    await readAgentDetection(new Response(stream, { headers }), t.signal, (list) =>
      delivered.push(list.length),
    ),
    rows,
  );
  assert.deepEqual(delivered, [1, 2, 3, 4, 5]);
  for (const invalid of [
    text.slice(0, -1),
    text + line(rows[0]),
    line(rows[0]),
    'not json\n',
    line({ ...rows[0], id: 'foreign' }),
    line({ ...rows[0], installed: false }),
    line({ ...rows[0], auth: 'authenticated' }),
    line({ ...rows[0], token: 'extra' }),
    'a'.repeat(65537),
  ]) {
    await assert.rejects(
      readAgentDetection(new Response(invalid, { headers }), t.signal, () => {}),
      /Invalid Agent/,
    );
  }
});
