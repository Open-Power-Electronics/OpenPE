// Mounted conversations with controlled chat streams. No Electron or installed providers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import ConversationSession from './components/agent/ConversationSession';
      import { emptyCircuit } from './lib/circuit';
      const doc = emptyCircuit(), noop = () => {}, agents = [{ id: 'codex', available: true }];
      function Fixture() {
        const [sessions, setSessions] = useState(['buck', 'boost'].map(id => ({
          id, name: id === 'buck' ? 'Buck converter' : 'Boost converter', messages: [], draft: ''
        })));
        const [active, setActive] = useState('buck');
        const [model, setModel] = useState('codex-fixture');
        window.setActive = setActive;
        window.setModel = setModel;
        window.sessions = sessions;
        window.replaceMessages = messages =>
          setSessions(items => items.map(item => item.id === active ? { ...item, messages } : item));
        return sessions.map(session => <ConversationSession key={session.id} session={session}
          active={session.id === active} setSessions={setSessions} getDesign={() => ({ doc })}
          agents={agents} provider="codex" effort="low" setEffort={noop} model={model} setModel={setModel}
          approvalMode="review" setApprovalMode={noop} onSettings={noop} onApply={() => false}
          onRunningChange={noop} />);
      }
      createRoot(document.querySelector('main')).render(<React.StrictMode><Fixture/></React.StrictMode>);
    `,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
});

const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 680 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    if (path === '/agents/codex.svg')
      return route.fulfill({ contentType: 'image/svg+xml', body: await readFile('public' + path) });
    return route.abort();
  });
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: location.origin, token: 'fixture' }) };
    window.requests = [];
    window.steers = [];
    window.releases = [];
    let stream;
    window.emit = (...events) => {
      const data = events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join('');
      stream.enqueue(new TextEncoder().encode(data));
      if (events.at(-1).type === 'done') stream.close();
    };
    window.fetch = async (url, options) => {
      const path = new URL(url).pathname;
      if (path === '/api/agent-settings') return Response.json({ followUpMode: 'steer' });
      if (path === '/api/models')
        return Response.json({
          models: ['codex-fixture', 'other-model'].map((id) => ({
            id,
            label: id,
            efforts: ['low'],
          })),
          defaultModel: 'codex-fixture',
        });
      const body = JSON.parse(options.body);
      if (path === '/api/chat/continuation/close') {
        window.releases.push(body);
        return Response.json({ ok: true });
      }
      if (path === '/api/chat/steer') {
        window.steers.push(body);
        if (window.holdSteer)
          return new Promise((_, reject) =>
            options.signal.addEventListener('abort', () => reject(options.signal.reason)),
          );
        if (window.steerError) return Response.json(window.steerError, { status: 409 });
        const { requestId, sessionId, prompt } = body;
        window.emit(
          { type: 'input-accepted', requestId, sessionId, prompt },
          ...(window.afterSteer ?? []),
        );
        return Response.json({ ok: true });
      }
      if (path !== '/api/chat') throw new Error('Unexpected request ' + path);
      window.requests.push(body);
      if (body.continuation && window.expired)
        return Response.json(
          { code: 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE', error: 'Session expired' },
          { status: 409 },
        );
      return new Response(
        new ReadableStream({
          start(controller) {
            stream = controller;
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
  });
  const chat = page.locator('.chat-panel:visible');
  const input = chat.getByRole('textbox', { name: 'Message your agent' });
  const button = (name) => chat.getByRole('button', { name, exact: true });
  const emit = (...events) => page.evaluate((items) => window.emit(...items), events);
  const ready = { type: 'input-ready', sessionId: 'buck', runId: 'run', token: 'input' };
  const continuation = 'a'.repeat(64);
  const done = { type: 'done', outcome: 'completed', continuation };
  const opening = 'Estimate the duty cycle for an ideal buck converter.';
  const correction = 'Use 12 V in and 5 V out.';
  const answer = 'The duty cycle is 5 / 12, or about 41.7%.';
  const next = 'What happens at 15 V input?';
  const history = [
    { role: 'user', text: opening },
    { role: 'assistant', text: answer },
    { role: 'user', text: correction },
  ];
  const idle = () => button('Send message').waitFor();
  const requestAt = (index) => waitForAsync(page, (i) => window.requests[i], index);
  const send = async (prompt) => {
    const count = await page.evaluate(() => window.requests.length);
    await input.fill(prompt);
    await button('Send message').and(page.locator(':enabled')).waitFor();
    await input.press('Enter');
    const request = await requestAt(count);
    assert.equal(request.prompt, prompt);
    return request;
  };
  async function start() {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    await page.addStyleTag({ content: 'main,main>.chat-panel{height:100vh}' });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await idle();
    const first = await send(opening);
    assert.deepEqual(first.history, []);
    return first;
  }
  async function steer(prompt) {
    await input.fill(prompt);
    await button('Steer current run').waitFor();
    await input.press('Enter');
    await chat.locator('.message.user').getByText(prompt, { exact: true }).waitFor();
  }
  function assertContinued(request, first) {
    assert.equal(request.sessionId, first.sessionId);
    assert.equal(request.nativeSessionOwner, first.nativeSessionOwner);
    assert.deepEqual(
      { continuation: request.continuation, history: request.history },
      { continuation, history: undefined },
    );
  }
  function assertReplay(request, expected) {
    assert.equal(request.continuation, undefined);
    assert.deepEqual(request.history, expected);
  }
  async function assertReleased(first, token = continuation) {
    assert.deepEqual(await page.evaluate(() => window.releases), [
      {
        sessionId: first.sessionId,
        nativeSessionOwner: first.nativeSessionOwner,
        continuation: token,
      },
    ]);
  }
  async function completedSteer(beforeDone) {
    const first = await start();
    await emit(ready, { type: 'text-delta', delta: 'The duty cycle' });
    await steer(correction);
    await beforeDone?.();
    await emit({ type: 'text-replace', text: answer }, done);
    await idle();
    return first;
  }
  async function captureChat(state) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await chat.screenshot({
        path: `${uiOutput}/${state}-${theme}.png`,
        animations: 'disabled',
      });
    }
  }

  const first = await completedSteer();
  assertContinued(await send(next), first);
  assert.deepEqual(await page.evaluate(() => window.releases), []);
  const followUp = 'At 15 V input the ideal duty cycle drops to about 33.3%.';
  await emit({ type: 'text', text: followUp }, { type: 'done', outcome: 'completed' });
  await idle();
  await chat.getByText(followUp, { exact: true }).waitFor();
  await captureChat('resumed-after-steer');

  // Steer before any text and again in the last stream frame. A repeated earlier
  // acknowledgment must neither append a duplicate nor move the continuation back.
  const early = await start();
  await emit(ready);
  await input.fill(correction);
  await button('Steer current run').waitFor();
  await input.dispatchEvent('compositionstart');
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 13 });
  await input.dispatchEvent('compositionend');
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await input.inputValue(), correction);
  assert.deepEqual(await page.evaluate(() => window.steers), []);
  await steer(correction);
  await emit({ type: 'text-delta', delta: answer });
  await chat.getByText(answer, { exact: true }).waitFor();
  const last = 'Round to one decimal place.';
  await page.evaluate((done) => {
    const { sessionId, requestId, prompt } = window.steers[0];
    window.afterSteer = [{ type: 'input-accepted', sessionId, requestId, prompt }, done];
  }, done);
  await steer(last);
  await idle();
  assert.deepEqual(
    await chat
      .locator('.message')
      .evaluateAll((items) =>
        items.map((item) => (item.classList.contains('user') ? 'user' : 'assistant')),
      ),
    ['user', 'assistant', 'user', 'user'],
  );
  assert.deepEqual(await chat.locator('.message.user').allInnerTexts(), [
    opening,
    correction,
    last,
  ]);
  await page.evaluate(() => (window.expired = true));
  assertContinued(await send(next), early);
  assertReplay(await requestAt(2), [...history, { role: 'user', text: last }]);

  // Promoting a queued input can finish the turn and dispatch its successor immediately.
  const queued = await start();
  const queue = chat.getByRole('region', { name: 'Queued messages' });
  async function enqueue(prompt) {
    await input.fill(prompt);
    await input.press('Enter');
    await queue.getByText(prompt, { exact: true }).waitFor();
  }
  await enqueue(correction);
  await enqueue(next);
  await page.evaluate(
    ({ answer, done }) => {
      window.afterSteer = [{ type: 'text', text: answer }, done];
    },
    { answer, done },
  );
  await emit(ready);
  await queue.getByRole('button', { name: 'Steer', exact: true }).first().click();
  const dispatched = await requestAt(1);
  assert.equal(dispatched.prompt, next);
  assertContinued(dispatched, queued);

  const rejected = { error: 'Steering rejected', code: 'OPENPE_STEER_REJECTED' };
  const uncertain = { error: 'Steering delivery uncertain' };
  async function failSteer(error, control) {
    await page.evaluate((value) => (window.steerError = value), error);
    await control.click();
    await chat.getByRole('alert').filter({ hasText: error.error }).waitFor();
    await page.evaluate(() => (window.steerError = null));
  }
  for (const error of [rejected, uncertain]) {
    const original = await start();
    await emit(ready);
    await input.fill(correction);
    await failSteer(error, button('Steer current run'));
    await emit({ type: 'text', text: 'Use the output to input voltage ratio.' }, done);
    await idle();
    assert.equal(await input.inputValue(), correction);
    assert.deepEqual(await chat.locator('.message.user').allInnerTexts(), [opening]);
    assertContinued(await send(correction), original);
    assert.deepEqual(await page.evaluate(() => window.releases), []);
  }

  // Only the first of two instructions was acknowledged. Resending the retained
  // draft or resuming its queue must not submit it to a thread that may have seen it.
  async function failSecond(error) {
    await input.fill(last);
    await failSteer(error, button('Steer current run'));
  }
  for (const error of [rejected, uncertain]) {
    const mixed = await completedSteer(() => failSecond(error));
    assert.equal(await input.inputValue(), last);
    assert.deepEqual(await chat.locator('.message.user').allInnerTexts(), [opening, correction]);
    if (error === uncertain) await captureChat('uncertain-steer-retained');
    await input.press('Enter');
    const resent = await requestAt(1);
    assert.equal(resent.prompt, last);
    assertReplay(resent, history);
    await assertReleased(mixed);

    const paused = await start();
    await enqueue(last);
    await emit(ready);
    await steer(correction);
    await failSteer(error, queue.getByRole('button', { name: 'Steer', exact: true }));
    await emit({ type: 'text', text: answer }, done);
    await button('Resume queue').waitFor();
    assert.equal(await page.evaluate(() => window.requests.length), 1);
    await button('Resume queue').press('Enter');
    const resumed = await requestAt(1);
    assert.equal(resumed.prompt, last);
    assertReplay(resumed, history);
    await assertReleased(paused);
  }

  // Completion can race the steering request itself, before any error is reported.
  const pending = await completedSteer(async () => {
    await page.evaluate(() => (window.holdSteer = true));
    await input.fill(last);
    await button('Steer current run').click();
    await waitForAsync(page, () => window.steers.length === 2);
  });
  assert.equal(await input.inputValue(), last);
  assertReplay(await send(last), history);
  await assertReleased(pending);

  // An actual receipt for the uncertain request before completion resolves it.
  const acknowledged = await completedSteer(async () => {
    await failSecond(uncertain);
    const { sessionId, requestId, prompt } = await page.evaluate(() => window.steers[1]);
    await emit({ type: 'input-accepted', sessionId, requestId, prompt });
  });
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(await chat.locator('.message.user').allInnerTexts(), [
    opening,
    correction,
    last,
  ]);
  assertContinued(await send(next), acknowledged);
  assert.deepEqual(await page.evaluate(() => window.releases), []);

  // Retrying uncertain delivery reuses its ID. Retrying rejection gets a new one.
  for (const error of [rejected, uncertain]) {
    const retried = await completedSteer(async () => {
      await failSecond(error);
      await steer(last);
    });
    const [, failedId, retryId] = await page.evaluate(() => window.steers.map((s) => s.requestId));
    assert.equal(failedId === retryId, error === uncertain);
    if (error === uncertain) {
      assertContinued(await send(next), retried);
      assert.deepEqual(await page.evaluate(() => window.releases), []);
    } else {
      assertReplay(await send(next), [...history, { role: 'user', text: last }]);
      await assertReleased(retried);
    }
  }

  for (const outcome of ['failed', 'stopped']) {
    await start();
    await emit(ready, { type: 'text-delta', delta: answer });
    await steer(correction);
    if (outcome === 'failed') await emit({ type: 'done', outcome });
    else await button('Stop generation').click();
    await idle();
    assertReplay(await send(next), outcome === 'failed' ? [history[0], history[2]] : history);
  }

  // The same Edit draft must replay whether it was restored before or after completion.
  async function editOpening() {
    await button('Edit').first().press('Enter');
    assert.equal(await input.inputValue(), opening);
    assert.equal(await page.evaluate(() => window.requests.length), 1);
  }
  const editedPrompt = 'Estimate the duty cycle including losses.';
  async function sendEdit(edited) {
    assert.equal(await input.inputValue(), opening);
    assert.deepEqual(await page.evaluate(() => window.releases), []);
    assertReplay(await send(editedPrompt), history);
    await assertReleased(edited);
  }
  const edited = await completedSteer();
  await editOpening();
  await sendEdit(edited);

  const editingDuringReply = await completedSteer(editOpening);
  await chat.getByText(answer, { exact: true }).waitFor();
  await captureChat('edit-retained-after-steer');
  await sendEdit(editingDuringReply);

  const restored = await completedSteer();
  await editOpening();
  await input.selectText();
  await input.press('Backspace');
  assert.equal(await input.inputValue(), '');
  await input.press('ControlOrMeta+z');
  await sendEdit(restored);

  // An automatic dispatch uses the queued message's origin, even with a different live draft.
  const waiting = await start();
  await enqueue(next);
  await emit(ready);
  await steer(correction);
  await editOpening();
  await emit({ type: 'text', text: answer }, done);
  const automatic = await requestAt(1);
  assert.equal(automatic.prompt, next);
  assertContinued(automatic, waiting);
  assert.equal(await input.inputValue(), opening);
  assert.deepEqual(await page.evaluate(() => window.releases), []);

  const queuedEdit = await start();
  await editOpening();
  await enqueue(editedPrompt);
  await queue.getByRole('combobox', { name: 'Queued message actions' }).press('Enter');
  await page.getByRole('option', { name: 'Edit message', exact: true }).press('Enter');
  assert.equal(await input.inputValue(), editedPrompt);
  await enqueue(editedPrompt);
  await emit(ready);
  await steer(correction);
  await emit({ type: 'text', text: answer }, done);
  const replayed = await requestAt(1);
  assert.equal(replayed.prompt, editedPrompt);
  assertReplay(replayed, history);
  await assertReleased(queuedEdit);

  // Acknowledging the edited draft as Steer consumes it. The next draft is unrelated.
  const acceptedEdit = await start();
  await emit(ready);
  await editOpening();
  await steer(correction);
  await emit({ type: 'text', text: answer }, done);
  await idle();
  assertContinued(await send(next), acceptedEdit);

  const recalled = await completedSteer();
  await editOpening();
  await input.fill('');
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), correction);
  assertContinued(await send(next), recalled);

  // Retry resends the original prompt, even when a stopped reply ends with a Steer.
  await start();
  await enqueue(last);
  await emit(ready, { type: 'text', text: answer });
  await steer(correction);
  await button('Stop generation').click();
  await button('Resume queue').waitFor();
  const retry = button('Retry');
  await chat.locator('.message.user').first().getByRole('button', { name: 'Retry' }).waitFor();
  await captureChat('retry-after-stopped-steer');
  await retry.press('Enter');
  const retried = await requestAt(1);
  assert.equal(retried.prompt, opening);
  assertReplay(retried, history);
  await emit({ ...ready, runId: 'retry' });
  await steer(next);
  await emit({ type: 'text', text: followUp }, done);
  await button('Resume queue').waitFor();

  // An unrelated Edit draft must neither force Retry to replay nor lose its own origin.
  await button('Edit').first().press('Enter');
  assert.equal(await input.inputValue(), opening);
  await input.fill(editedPrompt);
  await retry.press('Space');
  const repeated = await requestAt(2);
  assert.equal(repeated.prompt, opening);
  assertContinued(repeated, retried);
  assert.equal(await input.inputValue(), editedPrompt);
  await emit({ ...ready, runId: 'retry-again' });
  await queue.getByRole('button', { name: 'Steer', exact: true }).click();
  await chat.locator('.message.user').getByText(last, { exact: true }).waitFor();
  const renewed = 'b'.repeat(64);
  await emit({ type: 'text', text: answer }, { ...done, continuation: renewed });
  await idle();
  assert.equal(await input.inputValue(), editedPrompt);
  await input.press('Enter');
  const submittedEdit = await requestAt(3);
  assert.equal(submittedEdit.prompt, editedPrompt);
  assertReplay(submittedEdit, [
    ...history,
    history[0],
    { role: 'assistant', text: followUp },
    { role: 'user', text: next },
    history[0],
    history[1],
    { role: 'user', text: last },
  ]);
  await assertReleased(repeated, renewed);

  // A partially confirmed turn must release its session even for Retry of an earlier failure.
  await start();
  await emit({ type: 'done', outcome: 'failed' });
  await idle();
  const later = await send(next);
  await emit({ ...ready, runId: 'later' });
  await steer(correction);
  await failSecond(uncertain);
  await emit({ type: 'text', text: followUp }, done);
  await idle();
  await retry.press('Enter');
  const replay = await requestAt(2);
  assert.equal(replay.prompt, opening);
  assert.equal(await input.inputValue(), last);
  assertReplay(replay, [
    history[0],
    { role: 'user', text: next },
    { role: 'assistant', text: followUp },
    history[2],
  ]);
  await assertReleased(later);

  // An immutable history replacement can keep the same last message ID.
  const replaced = await completedSteer();
  const revised = 'Estimate duty cycle for a nonideal buck converter.';
  await page.evaluate((text) => {
    const [first, ...rest] = window.sessions[0].messages;
    window.replaceMessages([{ ...first, text }, ...rest]);
  }, revised);
  await chat.getByText(revised, { exact: true }).waitFor();
  assertReplay(await send(next), [{ ...history[0], text: revised }, ...history.slice(1)]);
  await assertReleased(replaced);

  const original = await completedSteer();
  await page.evaluate(() => window.setModel('other-model'));
  await chat.getByText('other-model', { exact: true }).waitFor();
  const changed = await send(next);
  assert.equal(changed.model, 'other-model');
  assertReplay(changed, history);
  await assertReleased(original);

  const background = await start();
  await emit(ready);
  await steer(correction);
  await page.evaluate(() => window.setActive('boost'));
  await chat.getByText('Boost converter', { exact: true }).waitFor();
  await input.fill('A separate draft');
  await emit({ type: 'text', text: answer }, done);
  await waitForAsync(page, () => window.sessions[0].messages[1]?.outcome === 'completed');
  assert.ok(await input.evaluate((element) => document.activeElement === element));
  const separate = await send('Check the boost stage.');
  assert.notEqual(separate.nativeSessionOwner, background.nativeSessionOwner);
  assert.equal(separate.sessionId, 'boost');
  assertReplay(separate, []);
  assert.deepEqual(errors, []);
  console.log(
    'Agent steering passed: continuation, replay order, edits, delivery, Retry, Stop and isolation.',
  );
} finally {
  await browser.close();
}
