// Mounted Workbench conversations with controlled chat streams. No Electron or live agents.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { runAgent } from '../../../server/agent/service.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import ConversationSession from './components/agent/ConversationSession';
      import {emptyCircuit} from './lib/circuit';
      const agents = ['codex', 'claude', 'pi'].map(id => ({id, available:true}));
      const ignore = () => {};
      function Project({name, active, provider, model}) {
        const [doc] = useState(emptyCircuit);
        const [sessions, setSessions] = useState(() => ['First', 'Second'].map(id =>
          ({id, name: name + ' · ' + id, messages: [], draft:''})));
        return sessions.map(session =>
          <ConversationSession key={session.id} session={session} setSessions={setSessions}
            active={active===session.name} getDesign={()=>({doc})} agents={agents}
            provider={provider} effort="medium" setEffort={ignore} model={model} setModel={ignore}
            approvalMode="review" setApprovalMode={ignore} onApply={()=>false}
            onRunningChange={ignore} onSettings={ignore} />);
      }
      function Fixture() {
        const [active, setActive] = useState('Inverter · First');
        const [provider, setProvider] = useState('codex');
        const [model, setModel] = useState('');
        const preferences = {active, provider, model};
        return <><nav>{['Inverter · First','Inverter · Second','Charger · First'].map(name =>
          <button key={name} onClick={()=>setActive(name)}>{name}</button>)}
          <button onClick={()=>setProvider(provider==='codex'?'claude':'codex')}>Switch agent</button>
          <button onClick={()=>setProvider('pi')}>Use Pi</button>
          <button onClick={()=>setModel(model?'':'other')}>Switch model</button></nav>
          <main><Project name="Inverter" {...preferences}/><Project name="Charger" {...preferences}/></main></>;
      }
      createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});

const shots = await createCheckOutput(import.meta.url);
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) };
    window.runs = [];
    const original = window.fetch;
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname !== '/api/chat') return original(url, options);
      return new Response(
        new ReadableStream({
          start(controller) {
            window.runs.push({ controller, request: JSON.parse(options.body) });
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const { pathname: path, searchParams } = new URL(route.request().url());
    if (path === '/api/agent-settings') return route.fulfill({ json: { followUpMode: 'queue' } });
    if (path === '/api/models' && searchParams.get('provider') === 'pi') {
      const id = 'fixture/fixture-model';
      return route.fulfill({ json: { models: [{ id, label: 'Fixture' }], defaultModel: id } });
    }
    if (path === '/api/models')
      return route.fulfill({
        json: {
          models: [
            { id: 'model', label: 'Model', efforts: ['medium'] },
            { id: 'other', label: 'Other' },
          ],
          defaultModel: 'model',
        },
      });
    if (['/agents/codex.svg', '/agents/claude-code.svg', '/agents/pi.svg'].includes(path))
      return route.fulfill({ body: await readFile('public' + path), contentType: 'image/svg+xml' });
    assert.equal(path, '/');
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost/');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({
    content:
      'main{width:440px;height:550px;padding:8px;background:var(--shell)}main>.chat-panel{height:100%}nav{display:flex;gap:16px;padding:8px}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const panel = page.locator('.chat-panel:visible');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const input = panel.getByRole('textbox', { name: 'Message your agent' });
  const usage = panel.getByRole('group', { name: 'Context usage', exact: true });
  const detail = usage.getByRole('tooltip');
  const marker = panel.getByText('Earlier context compacted', { exact: true });
  const send = async (prompt) => {
    const index = await page.evaluate(() => window.runs.length);
    await input.fill(prompt);
    await button('Send message').click();
    await waitForAsync(page, (i) => window.runs.length > i, index);
    return index;
  };
  const deliver = (index, ...events) =>
    page.evaluate(
      ({ index, events }) => {
        const { controller } = window.runs[index];
        for (const event of events) {
          if (event === null) controller.close();
          else
            controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
        }
      },
      { index, events },
    );
  const tokens = (usedTokens, windowTokens) => ({
    type: 'context-usage',
    usedTokens,
    windowTokens,
  });
  const reply = (delta) => ({ type: 'text-delta', delta });
  const start = { type: 'status', stage: 'compacting', text: 'Compacting Codex context…' };
  const compacted = { type: 'context-compacted' };
  const done = { type: 'done', outcome: 'completed' };
  const idle = () => button('Send message').waitFor();
  const focused = (target) => target.evaluate((element) => document.activeElement === element);
  const focusUsage = async () => {
    await button('Attach files').focus();
    await page.keyboard.press('Tab');
    assert.ok(await focused(usage));
  };
  const checkDraftFocus = async (reason) => {
    assert.ok(await focused(input), reason);
    assert.deepEqual(
      await input.evaluate((field) => [
        field.value,
        field.selectionStart,
        field.selectionEnd,
        field.selectionDirection,
      ]),
      ['Keep this draft', 5, 9, 'backward'],
    );
  };

  const first = await send('Check the gate drive.');
  await deliver(first, start, reply('The driver uses a 12 V supply.'), done, null);
  await idle();
  assert.equal(await usage.count(), 0);
  assert.equal(await marker.count(), 0, 'Starting compaction does not confirm it.');

  const run = await send('What should I check at the switch node?');
  await deliver(run, tokens(32000, 128000), reply('Check the peak voltage.'));
  await panel.getByText('Check the peak voltage.', { exact: true }).waitFor();
  assert.equal(await usage.count(), 1, 'A context report must reach the active composer.');
  await usage.getByText('25%', { exact: true }).waitFor();
  await usage.hover();
  assert.equal(await detail.innerText(), '32,000 of 128,000 context tokens used');
  await page.mouse.move(0, 0);
  await detail.waitFor({ state: 'hidden' });
  await input.fill('Keep this draft');
  await input.evaluate((field) => field.setSelectionRange(5, 9, 'backward'));
  await focusUsage();
  await detail.waitFor();
  await usage.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await usage.dispatchEvent('keyup', { key: 'Enter', keyCode: 229 });
  assert.ok(await focused(usage));
  await deliver(run, tokens(40000, 128000), tokens(48000));
  await usage.getByText('48,000', { exact: true }).waitFor();
  assert.doesNotMatch(await usage.innerText(), /%|128,000/);
  assert.equal(await detail.innerText(), '48,000 context tokens used');
  assert.ok(await focused(usage), 'Updating the count keeps the indicator focused.');
  await deliver(run, { type: 'context-usage-cleared' });
  await usage.waitFor({ state: 'detached' });
  await checkDraftFocus('Clearing focused usage returns to the current draft.');
  await deliver(run, tokens(48000));
  await usage.waitFor();
  await input.dispatchEvent('compositionstart');
  await usage.click();
  await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await input.dispatchEvent('compositionend');
  await checkDraftFocus('Composition keeps the current draft focused.');
  assert.equal(await panel.locator('.agent-message-queue').count(), 0);

  await focusUsage();
  await deliver(run, tokens(49000), start, compacted, reply(' Measure ringing too.'));
  await panel.getByText(/Measure ringing too/).waitFor();
  assert.equal(await marker.count(), 0, 'The turn has not succeeded yet.');
  assert.equal(await usage.count(), 0, 'Pre-compaction usage is stale.');
  await checkDraftFocus('Confirmed compaction returns to the current draft.');
  await input.fill('');
  await deliver(run, tokens(50000));
  await usage.waitFor();
  await focusUsage();
  // Hide the conversation while the indicator still owns focus.
  await button('Inverter · Second').evaluate((element) => element.click());
  await panel.getByRole('heading', { name: 'Inverter · Second' }).waitFor();
  assert.equal(await usage.count(), 0);
  const other = await send('Check L1.');
  await deliver(other, tokens(1800), reply('L1 is 10 µH.'), done, null);
  await idle();
  await usage.getByText('1,800', { exact: true }).waitFor();
  await button('Charger · First').click();
  assert.equal(await usage.count(), 0);
  const charger = await send('Review C1.');
  await deliver(charger, tokens(15000, 50000), reply('Check C1.'), done, null);
  await idle();
  await input.fill('Charger draft');
  await deliver(run, { type: 'context-usage-cleared' }, tokens(51200, 128000), done, null);
  await page
    .locator('.chat-panel[hidden]')
    .getByText('Earlier context compacted')
    .waitFor({ state: 'attached' });
  assert.ok(await focused(input));
  assert.equal(await input.inputValue(), 'Charger draft');
  assert.equal(await marker.count(), 0);
  await usage.getByText('30%', { exact: true }).waitFor();
  await button('Inverter · Second').click();
  await usage.getByText('1,800', { exact: true }).waitFor();
  await button('Inverter · First').click();
  await usage.getByText('40%', { exact: true }).waitFor();
  assert.ok(await focused(button('Inverter · First')), 'Reveal cannot replay focus restoration.');
  assert.equal(await marker.count(), 1);
  const markedTurn = panel
    .locator('article.message.assistant')
    .filter({ hasText: 'Earlier context compacted' });
  assert.match(await markedTurn.innerText(), /Measure ringing too/);
  await usage.hover();
  assert.equal(await detail.innerText(), '51,200 of 128,000 context tokens used');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
    await page
      .locator('main')
      .screenshot({ path: `${shots}/context-usage-and-compaction-${theme}.png` });
  }

  for (const action of ['Switch model', 'Switch agent']) {
    await button(action).click();
    assert.equal(await usage.count(), 0);
    await button(action).click();
    await usage.getByText('40%', { exact: true }).waitFor();
  }

  const replay = await send('Continue.');
  assert.deepEqual(await page.evaluate((i) => window.runs[i].request.history, replay), [
    { role: 'user', text: 'Check the gate drive.' },
    { role: 'assistant', text: 'The driver uses a 12 V supply.' },
    { role: 'user', text: 'What should I check at the switch node?' },
    { role: 'assistant', text: 'Check the peak voltage. Measure ringing too.' },
  ]);
  assert.equal(await usage.count(), 0, 'A new run needs its own report.');
  await deliver(replay, tokens(10000, 20000));
  await usage.getByText('50%', { exact: true }).waitFor();
  await page.locator('main').evaluate((element) => (element.style.width = '344px'));
  await input.fill('x'.repeat(15990));
  await panel.getByText('10 characters left', { exact: true }).waitFor();
  await button('Queue message').waitFor();
  for (const [report, label] of [
    [tokens(10000, 20000), '50%'],
    [tokens(123456), '123,456'],
  ]) {
    await deliver(replay, report);
    const number = usage.getByText(label, { exact: true });
    await number.waitFor();
    for (const size of ['extra-large', 'normal']) {
      await page.evaluate((value) => (document.documentElement.dataset.textSize = value), size);
      assert.ok(
        await panel
          .locator('.composer-bottom')
          .evaluate((row) => row.scrollWidth <= row.clientWidth),
      );
      assert.equal(
        await number.evaluate((span) => {
          const range = document.createRange();
          range.selectNodeContents(span);
          return range.getClientRects().length;
        }),
        1,
        'The count fits on one line beside Queue and Stop.',
      );
    }
  }
  await input.fill('');
  await deliver(replay, compacted, reply('Keep this partial response.'));
  await panel.getByText('Keep this partial response.', { exact: true }).waitFor();
  await button('Stop generation').click();
  await idle();
  assert.equal(await marker.count(), 1);
  for (const outcome of ['failed', 'cancelled', 'disconnected', 'error']) {
    const attempt = await send('Try again.');
    const end =
      outcome === 'disconnected'
        ? []
        : outcome === 'error'
          ? [{ type: 'error', text: 'Interrupted' }, done]
          : [{ type: 'done', outcome }];
    await deliver(attempt, compacted, tokens(1000), reply('Partial.'));
    await usage.waitFor();
    await focusUsage();
    if (outcome === 'cancelled') await page.keyboard.press('Shift+Tab');
    await deliver(attempt, ...end, null);
    await idle();
    assert.equal(await marker.count(), 1, outcome);
    assert.equal(await usage.count(), 0, outcome);
    assert.ok(await focused(outcome === 'cancelled' ? button('Attach files') : input), outcome);
  }
  assert.match(await markedTurn.innerText(), /Measure ringing too/);

  const runFixture = async (provider, mode) => {
    const index = await send(
      provider === 'codex' ? 'initial transcript marker' : 'Explain ripple.',
    );
    const request = await page.evaluate((i) => window.runs[i].request, index);
    assert.equal(request.provider, provider);
    const fixture = provider === 'pi' ? 'agent-pi-cli' : `agent-${provider}-native-cli`;
    const events = [];
    const result = await runAgent(
      provider,
      request,
      process.cwd(),
      (event) => events.push(event),
      new AbortController().signal,
      {
        ...(provider === 'codex' && { nativeSession: { continuing: false } }),
        resolve: async () => ({
          file: process.execPath,
          args: [`tests/fixtures/${fixture}.mjs`, mode],
          env: process.env,
        }),
      },
    );
    assert.equal(result.outcome, 'completed', JSON.stringify(events));
    return { index, events };
  };

  await button('Inverter · Second').click();
  const usageByModel = async () => {
    const read = async (label) => {
      assert.equal(await panel.locator('.agent-settings-model').innerText(), label);
      if (!(await usage.count())) return null;
      await usage.hover();
      return [await usage.locator('span').first().innerText(), await detail.innerText()];
    };
    const original = await read('Model');
    await button('Switch model').click();
    const other = await read('Other');
    await button('Switch model').click();
    return [original, other, await read('Model')];
  };
  const reported = { type: 'agent-info', model: 'other', reasoningEffort: 'medium' };
  const different = await send('Check the input voltage.');
  assert.equal(await page.evaluate((i) => window.runs[i].request.model, different), 'model');
  await deliver(different, reported, tokens(32000, 128000), reply('Input checked.'), done, null);
  await idle();
  const initial = await usageByModel();

  // A new send starts with the requested model. ACP can confirm it after reporting usage.
  const late = await send('Check the output voltage.');
  await deliver(late, tokens(2400), reply('Output checked.'));
  await usage.getByText('2,400', { exact: true }).waitFor();
  await deliver(
    late,
    { type: 'agent-info' },
    { type: 'agent-info', reasoningEffort: 'high' },
    { type: 'agent-info', model: 'invalid model' },
    { type: 'agent-info', model: 'model', reasoningEffort: 'high' },
    done,
    null,
  );
  await idle();
  assert.deepEqual(await usage.allInnerTexts(), ['2,400']);

  // The change must retire both the visible count and the one waiting for the text flush.
  const changed = await send('Check the inductor current.');
  await deliver(changed, compacted, tokens(12000));
  await usage.getByText('12,000', { exact: true }).waitFor();
  await deliver(changed, tokens(13000), reply('Current checked.'), reported);
  await panel.getByText('Current checked.', { exact: true }).waitFor();
  const streaming = await usageByModel();
  await deliver(changed, done, null);
  await idle();
  const finished = await usageByModel();
  assert.match(await markedTurn.innerText(), /Current checked/);
  const forOther = [null, ['25%', '32,000 of 128,000 context tokens used'], null];
  assert.deepEqual(
    { initial, streaming, finished },
    { initial: forOther, streaming: [null, null, null], finished: [null, null, null] },
  );

  const { index, events } = await runFixture('codex', 'old-reroute');
  const beforeChange = events.findIndex((event) => event.type === 'context-usage');
  const afterChange = events.findLastIndex((event) => event.type === 'context-usage');
  assert.ok(beforeChange >= 0 && afterChange > beforeChange);
  await deliver(index, ...events.slice(0, beforeChange + 1));
  await usage.getByText('12,000', { exact: true }).waitFor();
  await deliver(index, ...events.slice(beforeChange + 1, afterChange));
  await usage.waitFor({ state: 'detached' });
  await deliver(index, ...events.slice(afterChange), done, null);
  await idle();
  assert.deepEqual(await usageByModel(), forOther);
  await button('Inverter · First').click();

  // Pause after the tool call, during the next reply and after successful completion.
  const toolUsage = {};
  const claudeModes = [
    'tool-stream',
    'tool-snapshot',
    'switch-stream',
    'switch-snapshot',
    'switch-missing-stream',
    'switch-missing-snapshot',
  ];
  for (const [provider, action, modes] of [
    ['claude', 'Switch agent', claudeModes],
    ['pi', 'Use Pi', ['tool-missing', 'tool-zero', 'tool-same']],
  ]) {
    await button(action).click();
    for (const mode of modes) {
      const { index, events } = await runFixture(provider, mode);
      const first = events.findIndex((event) => event.type === 'context-usage');
      const next = events.findLastIndex((event) => event.type === 'text-delta');
      assert.ok(first >= 0 && next > first);
      await deliver(index, ...events.slice(0, first + 1));
      await usage.getByText(provider === 'pi' ? '25%' : '12,000', { exact: true }).waitFor();
      await deliver(index, ...events.slice(first + 1, next + 1));
      await panel
        .locator('article.message.assistant')
        .last()
        .getByText(/ripple/i)
        .waitFor();
      const readUsage = mode.startsWith('switch-') ? usageByModel : () => usage.allInnerTexts();
      const during = await readUsage();
      await deliver(index, ...events.slice(next + 1), done, null);
      await idle();
      toolUsage[mode] = { during, after: await readUsage() };
      assert.equal(await marker.count(), 1);
    }
  }
  const countForOther = [null, ['32,000', '32,000 context tokens used'], null];
  const hidden = [null, null, null];
  assert.deepEqual(toolUsage, {
    'tool-stream': { during: [], after: [] },
    'tool-snapshot': { during: [], after: [] },
    'switch-stream': { during: countForOther, after: forOther },
    'switch-snapshot': { during: countForOther, after: forOther },
    'switch-missing-stream': { during: hidden, after: hidden },
    'switch-missing-snapshot': { during: hidden, after: hidden },
    'tool-missing': { during: [], after: [] },
    'tool-zero': { during: [], after: [] },
    'tool-same': { during: [], after: ['25%'] },
  });
  await usage.hover();
  assert.equal(await detail.innerText(), '16,000 of 64,000 context tokens used');

  // Replay the adapter's own events, pausing at the abandoned reply and at retry.
  const retryUsage = {};
  for (const mode of ['retry-recovered', 'retry-zero', 'retry-same']) {
    const { index, events } = await runFixture('pi', mode);
    const partial = events.findIndex((event) => event.type === 'text-delta');
    const retry = events.findIndex((event) => event.stage === 'retrying');
    assert.ok(partial >= 0 && retry > partial);
    await deliver(index, ...events.slice(0, partial + 1));
    await panel.getByText('Abandoned partial', { exact: true }).waitFor();
    await usage.getByText('25%', { exact: true }).waitFor();
    await deliver(index, ...events.slice(partial + 1, retry + 1));
    await panel.getByText('Retrying the Pi model request', { exact: true }).waitFor();
    const during = await usage.count();
    await deliver(index, ...events.slice(retry + 1), done, null);
    await idle();
    assert.match(
      await panel.locator('article.message.assistant').last().innerText(),
      /电感 ripple\./,
    );
    retryUsage[mode] = { during, after: await usage.count() };
    assert.equal(await marker.count(), 1, 'Retry is separate from compaction.');
  }
  assert.deepEqual(retryUsage, {
    'retry-recovered': { during: 0, after: 0 },
    'retry-zero': { during: 0, after: 0 },
    'retry-same': { during: 0, after: 1 },
  });
  await usage.hover();
  assert.equal(await detail.innerText(), '16,000 of 64,000 context tokens used');

  // Retry earlier Codex prompts with Pi selected and a fresh usage report for each turn.
  const retryPrompt = async (prompt) => {
    const action = panel
      .locator('article.message.user')
      .filter({ hasText: prompt })
      .getByRole('button', { name: 'Retry', exact: true })
      .last();
    assert.ok(await action.isVisible(), 'The original prompt must still offer Retry.');
    const index = await page.evaluate(() => window.runs.length);
    await action.press('Enter');
    await waitForAsync(page, (i) => window.runs.length > i, index);
    const request = await page.evaluate((i) => window.runs[i].request, index);
    assert.deepEqual(
      [request.prompt, request.provider, request.model],
      [prompt, 'pi', 'fixture/fixture-model'],
    );
    assert.ok(request.history.some(({ text }) => text === 'Keep this partial response.'));
    assert.doesNotMatch(
      JSON.stringify(request.history),
      /Earlier context compacted|context-usage|usedTokens|windowTokens/,
    );
    assert.equal(await usage.count(), 0, 'Retry needs its own usage report.');
    await checkDraftFocus('Retry keeps the draft and selection when the old count disappears.');
    return index;
  };
  await input.fill('Keep this draft');
  await input.evaluate((field) => field.setSelectionRange(5, 9, 'backward'));
  const retriedStop = await retryPrompt('Continue.');
  await deliver(retriedStop, tokens(32000, 64000), reply('Resumed.'), done, null);
  await idle();
  await usage.getByText('50%', { exact: true }).waitFor();
  assert.equal(await marker.count(), 1, 'Retry cannot inherit compaction from a stopped turn.');

  const retriedFailure = await retryPrompt('Try again.');
  await deliver(retriedFailure, compacted, tokens(8000), reply('Checked again.'));
  await usage.getByText('8,000', { exact: true }).waitFor();
  assert.equal(await marker.count(), 1);
  await deliver(retriedFailure, done, null);
  await idle();
  assert.equal(await marker.count(), 2);
  assert.match(await markedTurn.first().innerText(), /Measure ringing too/);
  assert.match(await markedTurn.last().innerText(), /Checked again/);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: live context usage, Codex rerouting, Claude model changes in streamed and direct replies, Claude and Pi tool calls, Pi retries, Retry after Stop or failure, keyboard and composition, project and session isolation, successful compaction only, clean history replay.',
  );
} finally {
  await browser.close();
}
