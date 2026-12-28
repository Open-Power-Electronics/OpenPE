import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryDirectory } from '../fixtures/temporary-directory';
import { createAgentInputBridge } from '../../server/agent/input.mjs';
import { runAgent } from '../../server/agent/service.mjs';
import { startServer } from '../../server/index.mjs';
import { readChatEvents } from '../../lib/agent/chat-stream';
import { validateAgentSettings } from '../../lib/agent/settings';

const origin = 'http://localhost:3000';
function inputBridge() {
  const control = new AbortController();
  const events: any[] = [];
  const bridge = createAgentInputBridge({
    sessionId: 'session',
    origin,
    signal: control.signal,
    emit: (e: any) => events.push(e),
  });
  const body = () => ({
    ...events.find((e) => e.type === 'input-ready'),
    requestId: 'request',
    prompt: 'Use 24 V.',
  });
  const request = () => {
    const { type: _, ...request } = body();
    return request;
  };
  return { bridge, control, events, request };
}

test('steering binds origin/run/session/token and deduplicates delivery, including concurrent retries', async () => {
  const { bridge, control, events, request } = inputBridge();
  let calls = 0;
  let accept!: () => void;
  bridge.register(
    (_prompt: string, acknowledge: () => void) =>
      new Promise<void>((resolve) => {
        calls++;
        accept = () => {
          acknowledge();
          resolve();
        };
      }),
  );
  for (const change of [
    { runId: 'foreign' },
    { sessionId: 'other' },
    { token: 'invalid' },
    { prompt: '' },
    { prompt: 'x'.repeat(16001) },
    { extra: true },
  ])
    await assert.rejects(bridge.submit({ ...request(), ...change }, origin));
  await assert.rejects(bridge.submit(request(), 'http://foreign'));
  const first = bridge.submit(request(), origin);
  const retry = bridge.submit(request(), origin);
  await Promise.resolve();
  assert.equal(calls, 1);
  accept();
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(await retry, { ok: true });
  assert.equal(events.filter((e) => e.type === 'input-accepted').length, 1);
  await assert.rejects(bridge.submit({ ...request(), prompt: 'Different' }, origin));
  control.abort();
  await assert.rejects(bridge.submit(request(), origin));
});

test('steering cannot acknowledge late delivery and is bounded to 32 requests per run', async () => {
  const { bridge, control, events, request } = inputBridge();
  bridge.register((_text: string, accepted: () => void) => accepted());
  for (let i = 0; i < 32; i++)
    await bridge.submit({ ...request(), requestId: 'input-' + i }, origin);
  await assert.rejects(bridge.submit({ ...request(), requestId: 'overflow' }, origin), /limit/);
  control.abort();
  const late = inputBridge();
  let ack!: () => void;
  late.bridge.register((_text: string, accepted: () => void) => {
    ack = accepted;
    return new Promise<void>(() => {});
  });
  void late.bridge.submit(late.request(), origin);
  await Promise.resolve();
  late.control.abort();
  ack();
  assert.equal(
    late.events.some((e) => e.type === 'input-accepted'),
    false,
  );
  assert.equal(events.filter((e) => e.type === 'input-accepted').length, 32);
});

test('Codex steers the active native turn without restarting, and rejection does not fail the original response', async (t) => {
  for (const mode of ['codex-steer', 'codex-steer-reject', 'codex-steer-close']) {
    const cwd = await temporaryDirectory(t, 'steer');
    const { bridge, control, events, request } = inputBridge();
    const result = runAgent(
      'codex',
      {
        sessionId: 'session',
        prompt: 'Fixture',
        context: { title: 'Fixture' },
        history: [],
        model: 'fixture-model',
        effort: 'high',
      },
      cwd,
      (event: any) => events.push(event),
      control.signal,
      {
        input: bridge,
        resolve: async () => ({
          file: process.execPath,
          args: [path.resolve('tests/fixtures/agent-cli.mjs'), mode],
          env: process.env,
        }),
      },
    );
    try {
      const deadline = Date.now() + 10000;
      while (!events.some((e) => e.type === 'input-ready')) {
        assert.ok(Date.now() < deadline, 'Native turn must become ready.');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const delivery = bridge.submit({ ...request(), prompt: 'Use 24 V. $(literal)' }, origin);
      if (mode === 'codex-steer') assert.deepEqual(await delivery, { ok: true });
      else if (mode.endsWith('reject'))
        await assert.rejects(delivery, {
          message: 'Steering rejected',
          code: 'OPENPE_STEER_REJECTED',
        });
      else await assert.rejects(delivery, /turn has ended/);
      assert.equal((await result).outcome, 'completed');
    } finally {
      // The fixture waits for steering even if readiness or delivery assertions fail.
      control.abort();
      await result;
    }
    assert.equal(
      events.filter((e) => e.type === 'input-accepted').length,
      mode === 'codex-steer' ? 1 : 0,
    );
    if (mode === 'codex-steer')
      assert.ok(
        events.findIndex((e) => e.type === 'input-accepted') <
          events.findIndex((e) => e.type === 'text-delta' && e.delta.includes('24 V')),
      );
  }
});

test('authenticated steering route accepts only its originating live stream and never grants tools', async (t) => {
  const dataDir = await temporaryDirectory(t, 'input-route');
  let finish!: () => void;
  let calls = 0;
  const service = await startServer({
    dataDir,
    agentRunner: async (
      _provider: any,
      _request: any,
      _cwd: any,
      emit: any,
      signal: AbortSignal,
      options: any,
    ) => {
      options.input.register((_text: string, accepted: () => void) => {
        calls++;
        accepted();
      });
      await new Promise<void>((resolve) => {
        finish = resolve;
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      emit({ type: 'text', text: 'Completed' });
      return { outcome: 'completed' };
    },
  });
  const headers = { 'X-OpenPE-Token': service.token, 'Content-Type': 'application/json' };
  const control = new AbortController();
  try {
    const response = await fetch(service.base + '/api/chat', {
      method: 'POST',
      headers,
      signal: control.signal,
      body: JSON.stringify({
        provider: 'codex',
        sessionId: 'session',
        prompt: 'Fixture',
        context: { title: 'Fixture' },
        history: [],
      }),
    });
    let ready!: any;
    const streamed = readChatEvents(response.body!, (event) => {
      if (event.type === 'input-ready') ready = event;
    });
    while (!ready) await new Promise((resolve) => setTimeout(resolve, 10));
    const { type: _, ...target } = ready;
    const body = JSON.stringify({ ...target, requestId: 'request', prompt: 'Use 24 V.' });
    assert.equal(
      (
        await fetch(service.base + '/api/chat/steer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
      ).status,
      401,
    );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await fetch(service.base + '/api/chat/steer', { method: 'POST', headers, body })).status,
        200,
      );
    assert.equal(calls, 1);
    finish();
    await streamed;
    assert.equal(
      (await fetch(service.base + '/api/chat/steer', { method: 'POST', headers, body })).status,
      409,
    );
  } finally {
    control.abort();
    await service.close();
  }
});

test('Agent behavior settings persist separately from recovery and reject unsupported or damaged data', async (t) => {
  for (const value of [
    null,
    {},
    { followUpMode: 'interrupt' },
    { followUpMode: { toString: () => 'queue' } },
    { followUpMode: 'queue', extra: true },
    { followUpMode: 'queue', turnNotifications: 'yes' },
    { followUpMode: 'queue', turnNotifications: false },
    { followUpMode: 'queue', conversationListPinned: false },
    { conversationListPinned: true },
  ])
    assert.throws(() => validateAgentSettings(value));
  const dataDir = await temporaryDirectory(t, 'agent-settings');
  const service = await startServer({ dataDir });
  const headers = { 'X-OpenPE-Token': service.token, 'Content-Type': 'application/json' };
  const url = service.base + '/api/agent-settings';
  try {
    assert.deepEqual(await (await fetch(url, { headers })).json(), { followUpMode: 'queue' });
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: '{"followUpMode":"steer"}' })).status,
      200,
    );
    assert.deepEqual(await (await fetch(url, { headers })).json(), { followUpMode: 'steer' });
    assert.equal(service.agentNotificationsEnabled(), false);
    const saved = { followUpMode: 'steer', turnNotifications: true };
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: JSON.stringify(saved) })).status,
      200,
    );
    assert.equal(service.agentNotificationsEnabled(), true);
    assert.deepEqual(await (await fetch(url, { headers })).json(), saved);
    const pinned = { followUpMode: 'steer', conversationListPinned: true };
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: JSON.stringify(pinned) })).status,
      200,
    );
    assert.equal(service.agentNotificationsEnabled(), false);
    const restarted = await startServer({ dataDir });
    try {
      const response = await fetch(restarted.base + '/api/agent-settings', {
        headers: { 'X-OpenPE-Token': restarted.token },
      });
      assert.notEqual(restarted.base, service.base);
      assert.deepEqual(await response.json(), pinned);
    } finally {
      await restarted.close();
    }
    assert.equal(
      (await fetch(url, { method: 'POST', headers, body: '{"followUpMode":"stop"}' })).status,
      400,
    );
    const file = path.join(dataDir, 'agent-settings-v1.json');
    await writeFile(file, 'damaged');
    assert.equal((await fetch(url, { headers })).status, 500);
    assert.equal(service.agentNotificationsEnabled(), false);
    assert.equal(await readFile(file, 'utf8'), 'damaged');
  } finally {
    await service.close();
  }
});
