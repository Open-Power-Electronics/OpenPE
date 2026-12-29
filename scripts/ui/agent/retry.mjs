// Exercise the Workbench conversation with controlled model catalogs and response streams.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const directory = await createCheckOutput(import.meta.url);
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { flushSync } from 'react-dom';
      import ConversationSession from './components/agent/ConversationSession';
      import SymbolGraphic from './components/schematic/SymbolGraphic';
      import { createPart, emptyCircuit } from './lib/circuit';
      import { createSession } from './lib/agent/chat-sessions';
      import { captureAnnotationSelection } from './components/drawing/annotation-selection';
      import { captureAnnotationImage } from './components/drawing/annotation-screenshot';
      const doc = emptyCircuit(), noop = () => {};
      const part = createPart(doc, 'R', 25.4, 25.4);
      doc.parts.push(part);
      doc.title = 'Output filter';
      const getDesign = () => ({ doc: { ...doc, title: window.designTitle } });
      window.designTitle = doc.title;
      window.applied = [];
      function Fixture({ capture }) {
        const [sessions, setSessions] = useState(() => [{
          ...createSession(), name: doc.title, annotations: [capture],
          files: [{ name: 'measurements.csv', kind: 'text', text: 'R1,47 kΩ' }]
        }]);
        const [options, setOptions] = useState({
          active: true, sidebarVisible: true, provider: 'codex', model: '', effort: 'low',
          approvalMode: 'review'
        });
        window.session = sessions[0];
        window.editSession = patch => setSessions(([item]) => [{ ...item, ...patch }]);
        window.configure = patch => setOptions(current => ({ ...current, ...patch }));
        return <ConversationSession {...options} session={sessions[0]} setSessions={setSessions}
          agents={[{ id: options.provider, available: true }]} getDesign={getDesign}
          setEffort={noop} setModel={noop} setApprovalMode={noop} onSettings={noop}
          onApply={ops => { window.applied.push(ops); return true; }} onRunningChange={noop}/>;
      }
      const root = createRoot(document.querySelector('main'));
      flushSync(() => root.render(<svg viewBox="13 13 24 24">
        <g data-selection-id={part.id} transform="translate(25.4 25.4)">
          <SymbolGraphic library={doc.libraries[part.libId]} part={part} selected />
          <text x="2" y="0" fontSize="2">{part.ref}</text>
        </g>
      </svg>));
      const ids = [part.id];
      captureAnnotationImage(document.querySelector('svg'), ids).then(image => {
        const capture = { ...captureAnnotationSelection(doc, ids), comment: 'Check the resistor', image };
        root.render(<React.StrictMode><Fixture capture={capture}/></React.StrictMode>);
      });`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  jsx: 'automatic',
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 420, height: 600 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (/^\/agents\/[\w.-]+\.svg$/.test(path))
      return route.fulfill({ contentType: 'image/svg+xml', body: await readFile('public' + path) });
    assert.equal(path, '/');
    return route.fulfill({ contentType: 'text/html', body: '<main></main><input id="editor">' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({ content: 'main,.chat-panel{height:100vh;width:100%}' });
  await page.evaluate(() => {
    window.openpe = { connection: async () => ({ base: location.origin, token: 'fixture' }) };
    window.requests = [];
    const encoder = new TextEncoder();
    window.emit = (event) => {
      const { stream } = window.requests.at(-1);
      stream.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
      if (event.type === 'done') stream.close();
    };
    window.fetch = async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === '/api/agent-settings') return Response.json({ followUpMode: 'queue' });
      if (pathname === '/api/models') {
        if (searchParams.get('provider') === 'deepseek')
          return Response.json({
            models: [
              {
                id: 'third',
                label: 'Third model',
                deepseekReasoning: {
                  currentValue: 'high',
                  options: [
                    { value: 'high', label: 'High' },
                    { value: '', label: 'Provider default' },
                  ],
                },
              },
            ],
          });
        const claude = searchParams.get('provider') === 'claude';
        const id = claude ? 'second' : 'first';
        return Response.json({
          defaultModel: id,
          models: [
            {
              id,
              label: claude ? 'Review model' : 'Circuit model',
              efforts: claude ? ['high'] : ['low'],
            },
          ],
        });
      }
      if (pathname !== '/api/chat') throw Error('Unexpected request ' + pathname);
      const body = JSON.parse(options.body);
      return new Response(
        new ReadableStream({
          start(stream) {
            window.requests.push({ body, stream });
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const chat = page.locator('.chat-panel');
  const users = chat.locator('.message.user');
  const input = chat.getByRole('textbox', { name: 'Message your agent' });
  const button = (name) => chat.getByRole('button', { name, exact: true });
  const retry = button('Retry');
  const configure = (patch) => page.evaluate((patch) => window.configure(patch), patch);
  const emit = (event) => page.evaluate((event) => window.emit(event), event);
  async function request(count) {
    await button('Queue message').or(button('Stop generation')).waitFor();
    await waitForAsync(page, (n) => window.requests.length >= n, count);
    assert.equal(await page.evaluate(() => window.requests.length), count);
    assert.equal(await retry.count(), 0, 'A running conversation has no Retry controls.');
    return page.evaluate(() => window.requests.at(-1).body);
  }
  const content = ({ prompt, annotations, files }) => ({ prompt, annotations, files });
  const prompt = 'Check the output ripple at R1.\nUse the measured values.';
  await input.fill(prompt);
  await button('Send message').click();
  const original = await request(1);
  assert.equal(original.prompt, prompt);
  assert.equal(original.annotations.length, 1);
  assert.equal(original.files.length, 1);
  await emit({ type: 'text-delta', delta: 'Reading the output measurements.' });
  await emit({ type: 'error', text: 'The connection closed before the reply finished.' });
  await emit({ type: 'done', outcome: 'failed' });
  await chat.getByText('Run failed', { exact: true }).waitFor();
  assert.equal(await retry.count(), 1, 'A failed turn offers Retry beside Edit.');
  await button('Edit').focus();
  await page.keyboard.press('Tab');
  assert.ok(await retry.evaluate((el) => document.activeElement === el));
  assert.equal(await retry.getAttribute('title'), 'Retry');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await chat.screenshot({ path: directory + '/failed-turn-' + theme + '.png' });
  }

  // A retained or hidden conversation cannot accept a stale activation or take focus.
  for (const key of ['active', 'sidebarVisible', 'workbenchSuspended']) {
    await retry.evaluate((el) => {
      window.previousRetry = el;
    });
    await page.locator('#editor').focus();
    await configure({ [key]: key === 'workbenchSuspended' });
    await retry.waitFor({ state: 'detached' });
    await page.evaluate(() => window.previousRetry.click());
    await configure({ [key]: key !== 'workbenchSuspended' });
    await retry.waitFor();
    assert.ok(await page.locator('#editor').evaluate((el) => document.activeElement === el));
  }
  await configure({ model: 'missing' });
  await waitForAsync(page, () => document.querySelector('[aria-label="Retry"]').disabled);
  await configure({ provider: 'claude', model: '', effort: 'low', approvalMode: 'auto' });
  await waitForAsync(page, () => !document.querySelector('[aria-label="Retry"]').disabled);
  const draft = '  Keep this draft Ω  ';
  await page.evaluate((draft) => {
    window.designTitle = 'Updated output filter';
    window.editSession({
      draft,
      files: [{ kind: 'text', name: 'later.txt', text: 'unsent' }],
      annotations: [
        { ...window.session.messages[0].annotations[0], id: crypto.randomUUID(), comment: 'Later' },
      ],
    });
  }, draft);
  const pending = () =>
    page.evaluate(() => {
      const { draft, annotations, files } = window.session;
      return { draft, annotations, files };
    });
  await button('Preview later.txt').waitFor();
  const saved = await pending();
  assert.equal(saved.draft, draft);
  await input.focus();
  await input.evaluate((el) => el.setSelectionRange(2, 6));
  await input.dispatchEvent('compositionstart');
  await retry.click();
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  assert.ok(
    await retry.evaluate(
      (el) =>
        !el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            bubbles: true,
            cancelable: true,
          }),
        ),
    ),
  );
  await input.dispatchEvent('compositionend');
  await retry.evaluate((el) => {
    for (const type of ['keydown', 'keyup'])
      for (const key of ['Enter', ' '])
        for (const flags of [{ keyCode: 229 }, { isComposing: true }, { repeat: true }])
          if (
            el.dispatchEvent(
              new KeyboardEvent(type, { key, ...flags, bubbles: true, cancelable: true }),
            )
          )
            throw Error('Retry did not guard ' + type + ' ' + JSON.stringify(flags));
  });
  assert.equal(await page.evaluate(() => window.requests.length), 1);
  await retry.press('Enter');
  const second = await request(2);
  assert.deepEqual(content(second), content(original));
  assert.equal(second.sessionId, original.sessionId);
  assert.equal(second.context.title, 'Updated output filter');
  assert.deepEqual([second.provider, second.model, second.effort], ['claude', 'second', 'high']);
  assert.deepEqual(await pending(), saved);
  assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [2, 6]);
  assert.equal(second.history.length, 1);
  assert.equal(second.history[0].role, 'user');
  assert.ok(second.history[0].text.includes('measurements.csv'));
  assert.doesNotMatch(JSON.stringify(second.history), /data:image|47 kΩ|unsent/);
  assert.ok(
    await page.evaluate(() => {
      const [a, , b] = window.session.messages;
      return a.id !== b.id && a.annotations[0] !== b.annotations[0] && a.files[0] !== b.files[0];
    }),
  );
  const partial = 'The measured voltage is 5 V.';
  await emit({ type: 'text-delta', delta: partial });
  await chat.getByText(partial, { exact: true }).waitFor();
  assert.equal(await button('Stop generation').count(), 0);
  await input.press('Escape');
  await chat.getByText('Generation stopped', { exact: true }).waitFor();
  assert.equal(await retry.count(), 2);
  await retry.last().evaluate((el) => {
    el.click();
    el.click();
  });
  const third = await request(3);
  assert.deepEqual(content(third), content(original));
  assert.deepEqual(third.history.at(-1), { role: 'assistant', text: partial });
  assert.deepEqual(await pending(), saved);

  // A paused queue stays paused through Retry. Resume wins even before the next render.
  await input.fill('');
  assert.equal(await button('Stop generation').count(), 0);
  await button('Queue message').click();
  await button('Preview queued message').waitFor();
  await emit({ type: 'done', outcome: 'failed' });
  await button('Resume queue').waitFor();
  await retry.last().click();
  assert.deepEqual(content(await request(4)), content(original));
  const proposal = '```openpe\n[{"type":"setValue","ref":"R1","value":"47k"}]\n```';
  await emit({ type: 'text', text: proposal });
  await emit({ type: 'done', outcome: 'completed' });
  await button('Resume queue').waitFor();
  assert.equal(await page.evaluate(() => window.applied.length), 1);
  assert.equal(await retry.count(), 3, 'Successful turns do not offer Retry.');
  await button('Resume queue').evaluate((el) => {
    const retry = document.querySelector('[aria-label="Retry"]');
    el.click();
    retry.click();
  });
  const queued = await request(5);
  assert.deepEqual(queued.files, saved.files);
  assert.deepEqual(queued.annotations, saved.annotations);
  await emit({ type: 'done', outcome: 'cancelled' });
  await button('Send message').waitFor();
  await configure({
    provider: 'deepseek',
    model: 'third',
    deepseekReasoning: { model: 'third', value: '' },
    approvalMode: 'review',
  });
  await chat.getByText('Third model', { exact: true }).waitFor();
  await users.last().getByRole('button', { name: 'Retry' }).press('Space');
  const resumed = await request(6);
  assert.deepEqual(content(resumed), content(queued));
  assert.equal(resumed.deepseekReasoningEffort, '');
  assert.equal(resumed.effort, undefined);
  await emit({ type: 'text', text: proposal });
  await emit({ type: 'done', outcome: 'completed' });
  await button('Apply to schematic').last().waitFor();
  assert.equal(await page.evaluate(() => window.applied.length), 1);

  // Simulate a lost file and a damaged capture without changing the rest of the message.
  await input.fill(draft);
  for (const kind of ['files', 'annotations']) {
    await page.evaluate((kind) => {
      const messages = [...window.session.messages];
      const message = structuredClone(messages[0]);
      if (kind === 'files') delete message.files;
      else {
        message.files = messages[2].files;
        message.annotations[0].image.dataUrl = '';
      }
      messages[0] = message;
      window.editSession({ messages });
    }, kind);
    await retry.first().click();
    await chat
      .getByRole('alert')
      .filter({ hasText: kind === 'files' ? /original attachments/i : /annotation screenshots/i })
      .waitFor();
    assert.equal(await page.evaluate(() => window.requests.length), 6);
    assert.equal(await input.inputValue(), draft);
  }
  assert.equal(await users.count(), 6);
  assert.deepEqual(errors, []);
  console.log(
    'Retry resends the original text and attachments through Send, preserves drafts and respects the queue, visibility, permissions and composition.',
  );
} finally {
  await browser.close();
}
