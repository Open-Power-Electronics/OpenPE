import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentComposerControls, resolveComposerModel } from '../../components/agent/AgentComposer';
import { agentModelCatalog, resetAgentModelCatalogs } from '../../components/agent/model-catalog';
import { agentModelLimit } from '../../lib/agent/providers';

function fixture(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const connection = async () => ({ base: 'http://127.0.0.1', token: 'fixture' });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection } },
  });
  const calls: {
    query: Record<string, string>;
    signal: AbortSignal;
    respond(data: unknown, status?: number): void;
  }[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    const request = new URL(url);
    assert.equal(request.pathname, '/api/models');
    assert.equal(init.method ?? 'GET', 'GET');
    assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('X-OpenPE-Token'), 'fixture');
    const { promise, resolve } = Promise.withResolvers<Response>();
    calls.push({
      query: Object.fromEntries(request.searchParams),
      signal: init.signal!,
      respond: (data, status = 200) => resolve(Response.json(data, { status })),
    });
    // Deliberately allow an aborted transport to deliver a stale completion.
    return promise;
  });
  t.after(() => {
    resetAgentModelCatalogs();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return calls;
}

function composer(provider: string, model = '', requiresAgent = true) {
  const selection = resolveComposerModel(
    { provider, model, available: true, effort: 'medium', requiresAgent },
    agentModelCatalog(provider).snapshot(),
  );
  const html = renderToStaticMarkup(
    createElement(AgentComposerControls, {
      selection,
      input: 'Keep my draft',
      setInput() {},
      setModel() {},
      setEffort() {},
      onSubmit() {},
    }),
  );
  return { ...selection, html };
}

const pi = {
  defaultModel: 'one/shared',
  models: [
    { id: 'one/shared', label: 'Common name', efforts: ['high'] },
    { id: 'two/shared', label: 'Common name', efforts: [] },
    { id: 'two/image', label: 'Image', textInput: false },
  ],
};

test('composers share one catalog, distinguish equal labels and retry a failed provider alone', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('pi');
  const codex = agentModelCatalog('codex');
  store.load();
  agentModelCatalog('pi').load('two/shared');
  codex.load();
  await setImmediate();
  assert.deepEqual(
    calls.map(({ query }) => query),
    [{ provider: 'pi' }, { provider: 'codex' }],
  );
  calls[0].respond({ error: 'Offline.' }, 502);
  calls[1].respond({ models: [{ id: 'a', label: 'A' }], defaultModel: 'a' });
  await setImmediate();
  const first = composer('pi');
  assert.equal(first.submissionBlocked, true);
  assert.match(first.html, /Retry models/);
  const home = composer('pi', '', false);
  assert.match(home.html, /aria-label="Retry models"/);
  assert.equal(home.submissionBlocked, false);
  const other = codex.snapshot();
  first.catalog.retryCatalog();
  home.catalog.retryCatalog();
  await setImmediate();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].query, { provider: 'pi' });
  calls[2].respond(pi);
  await setImmediate();
  assert.equal(codex.snapshot(), other);
  assert.equal(composer('codex').request.model, 'a');
  assert.equal(composer('pi').request.effort, 'high');
  const second = composer('pi', 'two/shared');
  assert.match(second.html, /Common name · two\/shared/);
  assert.equal(second.request.model, 'two/shared');
  assert.equal(second.request.effort, undefined);
  assert.equal(second.submissionBlocked, false);
  assert.equal(composer('pi', 'two/image').submissionBlocked, true);
  assert.equal(composer('pi', 'removed').submissionBlocked, true);
  assert.equal(calls.length, 3);
});

test('the picker shows concrete chat choices and never substitutes for internal or non-text models', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('codex');
  store.load();
  await setImmediate();
  const models = [
    { id: 'gpt-reserve', label: 'GPT-Reserve' },
    { id: 'codex-auto-review', label: 'Codex Auto Review' },
    { id: 'vision', label: 'Images only', textInput: false },
    { id: 'gpt-reserve-research', label: 'Research' },
    { id: 'future', label: 'New model' },
  ];
  calls[0].respond({ models, defaultModel: 'gpt-reserve' });
  await setImmediate();
  assert.deepEqual(composer('codex').catalog.models, models.slice(3));
  for (const saved of ['', 'gpt-reserve', 'codex-auto-review', 'vision']) {
    const selection = composer('codex', saved);
    assert.equal(selection.request.model, undefined);
    assert.equal(selection.submissionBlocked, true);
    assert.doesNotMatch(selection.html, /GPT-Reserve|Codex Auto Review|Images only/);
  }
  assert.equal(composer('codex', 'future').request.model, 'future');
  const other = agentModelCatalog('pi');
  other.load();
  await setImmediate();
  calls[1].respond({ models: [models[0], ...pi.models] });
  await setImmediate();
  assert.deepEqual(composer('pi').catalog.models, [models[0], ...pi.models.slice(0, 2)]);
});

test('redetection retires stale completions and retry actions before the next request', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('pi');
  store.load();
  await setImmediate();
  store.reset();
  store.load();
  await setImmediate();
  assert.equal(calls[0].signal.aborted, true);
  calls[1].respond({ models: [] });
  await setImmediate();
  const empty = composer('pi');
  assert.equal(empty.submissionBlocked, true);
  assert.match(empty.html, /Retry models/);
  resetAgentModelCatalogs();
  empty.catalog.retryCatalog();
  calls[0].respond(pi);
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(store.snapshot(), null);
});

test('saved ACP preferences resolve in one request and keep the native default independent', async (t) => {
  const calls = fixture(t);
  for (const provider of ['deepseek', 'antigravity']) {
    const store = agentModelCatalog(provider);
    const id = 'Provider A/B + 版本';
    store.load(id);
    await setImmediate();
    const call = calls.at(-1)!;
    assert.deepEqual(call.query, { provider, preferredModel: id });
    const options = provider === 'deepseek' ? { deepseekReasoning: null } : { efforts: ['high'] };
    call.respond({
      defaultModel: 'native',
      models: [
        { id: 'native', label: 'Default', ...options },
        { id, label: 'Saved', ...options },
      ],
    });
    await setImmediate();
    const saved = composer(provider, id);
    assert.equal(saved.submissionBlocked, false);
    assert.equal(saved.request.model, id);
    assert.equal(saved.catalog.reasoningTarget, undefined);
    assert.equal(composer(provider).request.model, 'native');
    const removed = composer(provider, 'removed');
    assert.equal(removed.submissionBlocked, true);
    assert.equal(removed.request.model, undefined);
    assert.equal(removed.catalog.models.length, 2);
  }
  assert.equal(calls.length, 2);
});

test('preferred ACP failure leaves other choices usable and retry requires exact model metadata', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('deepseek');
  const a = { id: 'a', label: 'A', deepseekReasoning: null };
  const b = { id: 'b', label: 'B' };
  store.load('b');
  await setImmediate();
  calls[0].respond({ models: [a, b], defaultModel: 'a', reasoningUnavailable: 'b' });
  await setImmediate();
  const failed = composer('deepseek', 'b');
  const stop = store.watchReasoning(failed.catalog.reasoningTarget!);
  assert.equal(failed.submissionBlocked, true);
  assert.match(failed.html, /Retry reasoning options/);
  assert.equal(composer('deepseek', 'a').submissionBlocked, false);
  failed.catalog.retryReasoning();
  failed.catalog.retryReasoning();
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].query, { provider: 'deepseek', model: 'b' });
  calls[1].respond({ models: [a] });
  await setImmediate();
  const invalid = composer('deepseek', 'b');
  assert.equal(invalid.submissionBlocked, true);
  invalid.catalog.retryReasoning();
  await setImmediate();
  calls[2].respond({ models: [{ ...b, deepseekReasoning: null }], defaultModel: 'b' });
  await setImmediate();
  stop?.();
  assert.equal(composer('deepseek', 'b').submissionBlocked, false);
  assert.equal(composer('deepseek').request.model, 'a');
});

test('an exact ACP options read can reveal additional choices to every composer until refresh', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('antigravity');
  const a = { id: 'a', label: 'First', efforts: ['medium'] };
  const b = { id: 'b', label: 'Second' };
  const c = { id: 'c', label: 'Newly advertised' };
  store.load();
  await setImmediate();
  calls[0].respond({ models: [a, b], defaultModel: 'a' });
  await setImmediate();
  const original = composer('antigravity', 'b').catalog.reasoningTarget!;
  const stop = store.watchReasoning(original);
  await setImmediate();
  calls[1].respond({ models: [{ ...b, efforts: ['high'] }, c], defaultModel: 'b' });
  await setImmediate();
  assert.deepEqual(composer('antigravity').catalog.models, [a, b, c]);
  assert.equal(composer('antigravity').request.model, 'a');
  assert.equal(composer('antigravity', 'b').request.effort, 'high');
  assert.equal(composer('antigravity', 'c').submissionBlocked, true);
  stop?.();
  store.reset();
  store.load();
  await setImmediate();
  calls[2].respond({ models: [a], defaultModel: 'a' });
  await setImmediate();
  assert.deepEqual(composer('antigravity').catalog.models, [a]);
});

test('concurrent ACP discoveries merge once per ID without replacing another model’s controls', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('antigravity');
  const choice = (id: string) => ({ id, label: id });
  store.load();
  await setImmediate();
  calls[0].respond({ models: [choice('a'), choice('b')], defaultModel: 'b' });
  await setImmediate();
  const releaseA = store.watchReasoning(store.selection('a').reasoningTarget!)!;
  const releaseB = store.watchReasoning(store.selection('b').reasoningTarget!)!;
  await setImmediate();
  calls[2].respond({
    models: [{ ...choice('b'), efforts: ['medium'] }, choice('c'), choice('d')],
    defaultModel: 'b',
  });
  await setImmediate();
  calls[1].respond({
    models: [{ ...choice('a'), efforts: ['high'] }, choice('b'), choice('c'), choice('e')],
    defaultModel: 'a',
  });
  await setImmediate();
  releaseA();
  releaseB();
  assert.deepEqual(
    store.selection('').models.map(({ id }) => id),
    ['a', 'b', 'c', 'd', 'e'],
  );
  assert.equal(composer('antigravity').request.effort, 'medium');
  assert.equal(composer('antigravity', 'a').request.effort, 'high');
  assert.equal(composer('antigravity', 'e').submissionBlocked, true);

  const releaseE = store.watchReasoning(store.selection('e').reasoningTarget!)!;
  await setImmediate();
  calls[3].respond({
    models: [
      { ...choice('e'), efforts: ['high'] },
      ...Array.from({ length: agentModelLimit - 1 }, (_, i) => choice(String(i))),
    ],
    defaultModel: 'e',
  });
  await setImmediate();
  releaseE();
  assert.match(store.selection('e').reasoningError!, /oversized/);
  assert.equal(store.selection('').models.length, 5);
  assert.equal(composer('antigravity', 'e').submissionBlocked, true);
  assert.equal(composer('antigravity', 'b').request.effort, 'medium');
});

test('only the final composer releases an unresolved ACP read and late results stay retired', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('antigravity');
  store.load();
  await setImmediate();
  const b = { id: 'b', label: 'B' };
  calls[0].respond({ models: [{ id: 'a', label: 'A', efforts: [] }, b], defaultModel: 'a' });
  await setImmediate();
  const item = store.selection('b').reasoningTarget!;
  const first = store.watchReasoning(item)!;
  const second = store.watchReasoning(item)!;
  first();
  await setImmediate();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].signal.aborted, false);
  second();
  const replay = store.watchReasoning(item)!;
  await setImmediate();
  assert.equal(calls[1].signal.aborted, false);
  replay();
  await setImmediate();
  assert.equal(calls[1].signal.aborted, true);
  const next = store.watchReasoning(item)!;
  await setImmediate();
  calls[2].respond({ models: [{ ...b, efforts: ['high'] }], defaultModel: 'b' });
  calls[1].respond({ models: [{ ...b, efforts: ['low'] }], defaultModel: 'b' });
  await setImmediate();
  next();
  await setImmediate();
  store.watchReasoning(item)?.();
  assert.equal(composer('antigravity', 'b').request.effort, 'high');
  assert.equal(calls.length, 3);
});

test('invalid, oversized or ambiguous model catalogs never enable submission', async (t) => {
  const calls = fixture(t);
  const store = agentModelCatalog('pi');
  const item = pi.models[0];
  for (const response of [
    null,
    { ...pi, unknown: true },
    { ...pi, reasoningUnavailable: 'one/shared' },
    { models: [item, item] },
    { models: [{ ...item, efforts: ['invalid'] }] },
    { models: [{ ...item, label: ' ' }] },
    {
      models: Array.from({ length: agentModelLimit + 1 }, (_, index) => ({
        id: 'p/' + index,
        label: 'A',
      })),
    },
  ]) {
    store.load();
    await setImmediate();
    calls.at(-1)!.respond(response);
    await setImmediate();
    assert.match(store.snapshot()!.error!, /invalid model catalog/);
    assert.equal(composer('pi').submissionBlocked, true);
    store.reset();
  }
});
