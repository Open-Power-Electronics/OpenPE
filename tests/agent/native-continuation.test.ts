import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readChatEvents, type ChatEvent } from '../../lib/agent/chat-stream';
import { startServer } from '../../server/index.mjs';

test('native Agent continuation follows the same conversation and preserves per-turn isolation', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-continuation-'));
  let closed = 0;
  let available = true;
  const native = {
    isAvailable: () => available,
    close() {
      closed++;
    },
  };
  const calls: { continued: boolean; history: unknown; bridgeUrl?: string }[] = [];
  const devOrigin = 'http://127.0.0.1:3000';
  const service = await startServer({
    dataDir,
    devOrigin,
    agentRunner: async (_provider, request, _cwd, emit, _signal, options) => {
      const holder = options?.nativeSession;
      assert.ok(holder);
      if (holder.continuing) assert.equal(holder.session, native);
      else holder.session = native;
      calls.push({
        continued: holder.continuing,
        history: request.history,
        bridgeUrl: options?.capabilities?.url,
      });
      emit({ type: 'text-delta', delta: 'Fixture reply' });
      return { outcome: 'completed' };
    },
  });
  try {
    const headers = { 'X-OpenPE-Token': service.token, 'Content-Type': 'application/json' };
    const request = {
      sessionId: 'conversation',
      nativeSessionOwner: randomUUID(),
      provider: 'codex',
      model: 'fixture-model',
      effort: 'low',
      capabilities: true,
      prompt: 'Explain this fixture.',
      context: { id: 'fixture-circuit' },
    };
    const post = (body: object, route = 'chat', origin = service.base) =>
      fetch(`${service.base}/api/${route}`, {
        method: 'POST',
        headers: { ...headers, Origin: origin },
        body: JSON.stringify(body),
      });
    async function completed(response: Response) {
      assert.equal(response.status, 200);
      const events: ChatEvent[] = [];
      await readChatEvents(response.body!, (event) => events.push(event));
      const done = events.at(-1);
      assert.equal(done?.type, 'done');
      assert.equal(done.outcome, 'completed');
      assert.match(done.continuation ?? '', /^[0-9a-f]{64}$/);
      return done.continuation!;
    }
    async function rejected(response: Response) {
      assert.equal(response.status, 409);
      const error = await response.json();
      assert.equal(error.code, 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE');
    }

    const history = [{ role: 'user', text: 'An earlier message' }];
    const first = await completed(await post({ ...request, history }));
    for (const mismatch of [
      { sessionId: 'another-conversation' },
      { nativeSessionOwner: randomUUID() },
      { provider: 'pi' },
      { model: 'another-model' },
      { effort: 'high' },
      { capabilities: false },
      { context: { id: 'another-circuit' } },
    ])
      await rejected(await post({ ...request, ...mismatch, continuation: first }));
    await rejected(await post({ ...request, continuation: first }, 'chat', devOrigin));
    assert.equal(calls.length, 1, 'Rejected continuations cannot reach a provider.');
    const mixed = await post({ ...request, history, continuation: first });
    assert.equal(mixed.status, 400);
    await mixed.text();
    const unidentified = await post({ ...request, context: {}, history });
    assert.equal(unidentified.status, 400);
    await unidentified.text();

    const second = await completed(await post({ ...request, continuation: first }));
    assert.notEqual(second, first);
    assert.deepEqual(
      calls.map(({ continued, history }) => ({ continued, history })),
      [
        { continued: false, history },
        { continued: true, history: undefined },
      ],
    );
    assert.ok(calls.every(({ bridgeUrl }) => bridgeUrl));
    assert.notEqual(calls[0].bridgeUrl, calls[1].bridgeUrl);
    await rejected(await post({ ...request, continuation: first }));

    const release = {
      sessionId: request.sessionId,
      nativeSessionOwner: request.nativeSessionOwner,
      continuation: second,
    };
    const foreignRelease = await post(release, 'chat/continuation/close', devOrigin);
    assert.deepEqual(await foreignRelease.json(), { ok: true });
    assert.equal(closed, 0);
    const response = await post(release, 'chat/continuation/close');
    assert.deepEqual(await response.json(), { ok: true });
    await rejected(await post({ ...request, continuation: second }));
    assert.equal(closed, 1);
    const third = await completed(await post({ ...request, history }));
    available = false;
    await rejected(await post({ ...request, continuation: third }));
    assert.equal(calls.length, 3);
    assert.equal(closed, 2);
    available = true;
    const fourth = await completed(await post({ ...request, history }));
    await service.configureAgentCli('pi', null, () => {});
    assert.equal(closed, 2, 'Changing Pi must leave the idle Codex session intact.');
    await service.configureAgentCli('codex', null, () => {});
    await rejected(await post({ ...request, continuation: fourth }));
    assert.equal(closed, 3);
  } finally {
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('native Agent state is discarded on failed turns and cannot survive a main-frame reset', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-native-continuation-reset-'));
  let closed = 0;
  let started = Promise.withResolvers<void>();
  let afterClose = async () => {};
  const service = await startServer({
    dataDir,
    agentRunner: async (_provider, request, _cwd, emit, signal, options) => {
      const holder = options?.nativeSession;
      assert.ok(holder);
      holder.session ??= {
        async close() {
          closed++;
          await afterClose();
        },
      };
      if (request.prompt === 'Fail') return { outcome: 'failed' };
      if (request.prompt === 'Wait') {
        started.resolve();
        if (!signal.aborted)
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
      }
      emit({ type: 'text', text: 'Fixture reply' });
      return { outcome: signal.aborted ? 'cancelled' : 'completed' };
    },
  });
  try {
    const request = {
      sessionId: 'conversation',
      nativeSessionOwner: randomUUID(),
      provider: 'pi',
      prompt: 'Fixture',
      context: { id: 'fixture-circuit' },
    };
    const send = (body: object) =>
      fetch(`${service.base}/api/chat`, {
        method: 'POST',
        headers: { 'X-OpenPE-Token': service.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, ...body }),
      });
    async function last(response: Response) {
      assert.equal(response.status, 200);
      const events: ChatEvent[] = [];
      await readChatEvents(response.body!, (event) => events.push(event));
      const done = events.at(-1);
      assert.equal(done?.type, 'done');
      return done;
    }

    const first = await last(await send({ history: [] }));
    assert.ok(first.continuation);
    assert.deepEqual(await last(await send({ prompt: 'Fail', continuation: first.continuation })), {
      type: 'done',
      outcome: 'failed',
    });
    assert.equal(closed, 1);

    const second = await last(await send({ history: [] }));
    assert.ok(second.continuation);
    const pending = send({ prompt: 'Wait', continuation: second.continuation });
    await started.promise;
    service.resetAgentSessions();
    assert.deepEqual(await last(await pending), { type: 'done', outcome: 'cancelled' });
    assert.equal(closed, 2);

    const third = await last(await send({ history: [] }));
    assert.ok(third.continuation);
    service.setRawKiCadMode(true);
    service.setRawKiCadMode(false);
    const stale = await send({ continuation: third.continuation });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE');
    assert.equal(closed, 3);

    const fourth = await last(await send({ history: [] }));
    assert.ok(fourth.continuation);
    started = Promise.withResolvers<void>();
    const active = send({ prompt: 'Wait', continuation: fourth.continuation });
    await started.promise;
    const cleanupStarted = Promise.withResolvers<void>();
    const cleanupFinished = Promise.withResolvers<void>();
    afterClose = async () => {
      cleanupStarted.resolve();
      await cleanupFinished.promise;
    };
    let finished = false;
    const shutdown = service.close().then(() => {
      finished = true;
    });
    try {
      assert.deepEqual(await last(await active), { type: 'done', outcome: 'cancelled' });
      await cleanupStarted.promise;
      assert.equal(finished, false);
      assert.equal(closed, 4);
    } finally {
      cleanupFinished.resolve();
      await shutdown;
    }
  } finally {
    await service.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
