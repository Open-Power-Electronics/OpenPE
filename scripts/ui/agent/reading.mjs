// Actual Chat with controlled SSE and an independent editor; no Electron or real provider.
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
    contents: `import React,{useState,useRef}from'react';import{createRoot}from'react-dom/client';
      import PanelFindController from './components/PanelFindController';import Chat from './components/agent/Chat';import{emptyCircuit}from'./lib/circuit';
      import{annotationFixture}from'./tests/fixtures/annotation';
      const doc=emptyCircuit(),noop=()=>{},agents=[{id:'codex',available:true,supportsEffort:true}];
      window.toolQueries=new Map();
      const capabilities={query:(name)=>name==='fixture.fast'?Promise.resolve(null):new Promise(resolve=>{window.toolQueries.set(name,resolve)}),observe:async()=>null,execute:async()=>null};
      const originalMessage={id:'reusable-source',role:'user',text:'Original **literal** requirement.\\n'+'Preserve Ω, µH and native parameters.\\n'.repeat(40)+'Unexpanded final requirement.',annotations:[annotationFixture()]};
      function Fixture(){const workspace=useRef(null),findControl=useRef(null);const[messages,setMessages]=useState([originalMessage,{id:'annotation-only',role:'user',text:'',annotations:[annotationFixture()]},{id:'earlier',role:'assistant',text:'Earlier reference.[^scope]\\n\\n'+'Earlier discussion.\\n\\n'.repeat(60)+'[^scope]: Earlier measurement conditions.'}]),[input,setInput]=useState(''),[active,setActive]=useState(true),[annotations,setAnnotations]=useState([]);window.setChatVisible=setActive;window.setReadingMessages=setMessages;window.readingFixture={messages,annotations};
        return <><div ref={workspace} style={{display:'contents'}}><main hidden={!active}><Chat doc={doc} agents={agents} provider="codex" effort="low" setEffort={noop}
          approvalMode="review" setApprovalMode={noop} model="fixture-model" setModel={noop} messages={messages} setMessages={setMessages}
          input={input} setInput={setInput} annotations={annotations} setAnnotations={setAnnotations} onSettings={noop} onApply={()=>false}
          onNewSession={()=>{window.newSessionCalls=(window.newSessionCalls??0)+1;return true}} active={active} sessionId="reading" conversationTitle="Reading" onRunningChange={noop} capabilities={capabilities}/></main>
          <aside id="editor" className="editor"><textarea aria-label="Editor draft" defaultValue="Keep editor selection"/><div style={{height:1400}}>Design stays here</div></aside></div><PanelFindController workspace={workspace} control={findControl} active={active} scopeKey={String(active)}/></>}
      createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`,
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
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const encoder = new TextEncoder();
    window.runs = [];
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) };
    window.emit = (index, value) =>
      window.runs[index].enqueue(encoder.encode('data: ' + JSON.stringify(value) + '\n\n'));
    window.answerRequests = [];
    window.answerResponses = [];
    const nativeFetch = fetch;
    window.fetch = async (url, options) => {
      const path = new URL(url, location.href).pathname;
      if (path === '/api/agent-settings') return new Response('{"followUpMode":"queue"}');
      if (path === '/api/chat/tool-result') return new Response('{"ok":true}');
      if (path === '/api/chat/answer') {
        window.answerRequests.push({
          body: JSON.parse(options.body),
          token: options.headers['X-OpenPE-Token'],
        });
        if (window.delayAnswers)
          return new Promise((resolve) => {
            window.answerResponses.push((error) =>
              resolve(
                new Response(JSON.stringify(error ? { error } : { ok: true }), {
                  status: error ? 503 : 200,
                }),
              ),
            );
          });
        return new Response('{"ok":true}');
      }
      if (path === '/api/chat')
        return new Response(
          new ReadableStream({
            start(controller) {
              window.runs.push(controller);
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      return nativeFetch(url, options);
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/models')
      return route.fulfill({
        json: {
          models: [{ id: 'fixture-model', label: 'Fixture model', efforts: ['low'] }],
          defaultModel: 'fixture-model',
        },
      });
    if (
      /^\/agents\/[\w.-]+\.svg$/.test(pathname) ||
      /^\/brand\/openpe-(?:mark|mark-mono|loading-body|signal)\.svg$/.test(pathname)
    )
      return route.fulfill({
        body: await readFile('public' + pathname),
        contentType: 'image/svg+xml',
      });
    if (pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    throw new Error('Unexpected fixture request: ' + pathname);
  });
  await page.goto('http://localhost/');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({
    content:
      'body{overflow:auto}#root{display:flex;gap:32px;padding:12px}main{width:448px;height:760px}main>.chat-panel{height:100%}#editor{height:760px;width:400px;overflow:auto}#editor>div{flex-shrink:0}',
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const input = page.getByRole('textbox', { name: 'Message your agent', exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const chat = page.locator('.chat-scroll');
  const atBottom = () =>
    waitForAsync(page, () => {
      const element = document.querySelector('.chat-scroll');
      return element.scrollHeight - element.scrollTop - element.clientHeight < 2;
    });
  const send = async (text, count) => {
    await input.fill(text);
    await button('Send message').click();
    await waitForAsync(page, (count) => window.runs.length === count, count);
  };
  const emit = (index, event) =>
    page.evaluate(({ index, event }) => window.emit(index, event), { index, event });
  await atBottom();
  assert.equal(await input.getAttribute('aria-keyshortcuts'), 'ArrowUp ArrowDown');
  await input.press('Shift+ArrowUp');
  await input.dispatchEvent('keydown', { key: 'ArrowUp', repeat: true });
  assert.deepEqual(await page.evaluate(() => window.readingFixture.annotations), []);
  await input.press('ArrowUp');
  const pendingAnnotations = page.getByLabel('Pending annotations', { exact: true });
  await pendingAnnotations.waitFor();
  assert.equal(await input.inputValue(), '');
  assert.ok(
    await page.evaluate(() => {
      const [attachment] = window.readingFixture.annotations;
      const [original] = window.readingFixture.messages[1].annotations;
      return (
        attachment !== original &&
        attachment.elements !== original.elements &&
        JSON.stringify(attachment) === JSON.stringify(original) &&
        window.runs.length === 0
      );
    }),
  );
  await input.press('ArrowUp');
  const originalPromptText = await page.evaluate(() => window.readingFixture.messages[0].text);
  assert.equal(await input.inputValue(), originalPromptText);
  assert.equal(await input.evaluate((field) => field.selectionStart), 0);
  assert.ok(
    await page.evaluate(() => {
      const [attachment] = window.readingFixture.annotations;
      const [original] = window.readingFixture.messages[0].annotations;
      return attachment !== original && JSON.stringify(attachment) === JSON.stringify(original);
    }),
  );
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), originalPromptText);
  assert.ok(await input.evaluate((field) => field.selectionStart > 0));
  await input.evaluate((field) => field.setSelectionRange(field.value.length, field.value.length));
  await input.dispatchEvent('keydown', { key: 'ArrowDown', keyCode: 229 });
  assert.equal(await input.inputValue(), originalPromptText);
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), '');
  assert.equal(
    await pendingAnnotations
      .getByRole('button', { name: 'Remove annotation 1', exact: true })
      .count(),
    1,
  );
  await input.press('ArrowDown');
  await pendingAnnotations.waitFor({ state: 'detached' });
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.evaluate(() => window.runs.length), 0);
  await input.press('ArrowUp');
  await pendingAnnotations.waitFor();
  await page.evaluate(() => window.setChatVisible(false));
  await pendingAnnotations.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.setChatVisible(true));
  await pendingAnnotations.waitFor();
  await input.press('ArrowDown');
  assert.equal(await pendingAnnotations.isVisible(), true);
  await pendingAnnotations
    .getByRole('button', { name: 'Remove annotation 1', exact: true })
    .click();
  if (await button('Latest messages').count()) await button('Latest messages').click();
  await atBottom();
  const newSession = button('New session');
  const openConversationFind = async () => {
    await chat.hover();
    await page.keyboard.press('Control+f');
  };
  const searchBar = page.getByRole('search', { name: 'Find in Agent', exact: true });
  const search = searchBar.getByRole('searchbox', { name: 'Search Agent', exact: true });
  await input.fill('Preserve this draft Ω.');
  await input.evaluate((field) => field.setSelectionRange(2, 9));
  await input.dispatchEvent('compositionstart');
  await newSession.click();
  assert.equal(await page.evaluate(() => window.newSessionCalls ?? 0), 0);
  assert.equal(await input.evaluate((field) => field === document.activeElement), true);
  await input.dispatchEvent('keydown', { key: 'f', ctrlKey: true });
  assert.equal(await searchBar.count(), 0);
  await input.dispatchEvent('compositionend');
  assert.equal(
    await newSession.evaluate((button) =>
      button.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', keyCode: 229, bubbles: true, cancelable: true,
      })),
    ),
    false,
  );
  await newSession.click();
  assert.equal(await page.evaluate(() => window.newSessionCalls), 1);
  assert.equal(await input.inputValue(), 'Preserve this draft Ω.');
  await chat.hover();
  await input.focus();
  await page.keyboard.press('Control+f');
  await search.waitFor();
  assert.equal(await page.getByRole('dialog', { name: /Find/ }).count(), 0);
  await search.fill('No such phrase');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '0/0',
  );
  await search.press('Escape');
  await searchBar.waitFor({ state: 'detached' });
  assert.deepEqual(
    await input.evaluate((field) => [field.value, field.selectionStart, field.selectionEnd]),
    ['Preserve this draft Ω.', 2, 9],
  );
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'full';
    document.querySelector('main').style.width = '328px';
    window.conversationFindTransitions = [];
    document.querySelector('.chat-header').addEventListener('transitionrun', (event) => {
      if (event.target.matches('[data-panel-find="agent"]') && event.propertyName === 'opacity')
        window.conversationFindTransitions.push(event.target.hasAttribute('data-closing'));
    });
  });
  await openConversationFind();
  await search.waitFor();
  await waitForAsync(page, () => window.conversationFindTransitions.includes(false));
  await waitForAsync(page, () => {
    const bar = document.querySelector('[data-panel-find="agent"]');
    const row = bar.closest('.chat-header').getBoundingClientRect();
    const bounds = bar.getBoundingClientRect();
    return (
      Math.abs(bounds.top - row.bottom - 3) <= 1 &&
      bounds.left >= row.left + 7 &&
      Math.abs(row.right - bounds.right - 8) <= 1
    );
  });
  await page.locator('main').screenshot({
    path: `${uiOutput}/conversation-find-328.png`,
    animations: 'disabled',
  });
  await search.fill('No such phrase');
  await search.press('Control+f');
  assert.deepEqual(await search.evaluate((field) => [field.selectionStart, field.selectionEnd]), [
    0,
    'No such phrase'.length,
  ]);
  await search.press('Escape');
  await page
    .locator('[data-panel-find="agent"][data-closing][inert]')
    .waitFor({ state: 'attached' });
  assert.equal(
    await input.evaluate((field) => field === document.activeElement),
    true,
  );
  await waitForAsync(page, () => window.conversationFindTransitions.includes(true));
  await openConversationFind();
  await search.waitFor();
  assert.equal(await search.inputValue(), '');
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduced';
  });
  await search.press('Escape');
  await page.locator('[data-panel-find="agent"]').waitFor({ state: 'detached' });
  await page.evaluate(() => {
    document.querySelector('main').style.width = '';
    delete document.documentElement.dataset.motion;
  });
  if (await button('Latest messages').count()) await button('Latest messages').click();
  await atBottom();
  await send('Inspect this converter.', 1);
  await emit(0, {
    type: 'process',
    id: 'notes',
    text:
      'Detailed working note.\n\n'.repeat(50) +
      '[Reference conditions](https://example.test/conditions)',
  });
  await emit(0, {
    type: 'process',
    id: 'conditions',
    text: 'Additional operating conditions.\n\n'.repeat(10),
  });
  const referenceLink = page.getByRole('link', { name: 'Reference conditions', exact: true });
  await referenceLink.waitFor();
  assert.equal(await page.getByRole('region', { name: 'Work note', exact: true }).count(), 0);
  assert.equal(
    await page.getByRole('region', { name: 'Work details content', exact: true }).count(),
    0,
    'Running work uses the conversation viewport without adding bounded reading targets.',
  );
  await referenceLink.evaluate((link) => link.focus({ preventScroll: true }));
  await emit(0, { type: 'text', text: 'Converter overview.' });
  const liveThinking = button('Thinking process');
  await page.getByText('Converter overview.', { exact: true }).waitFor();
  assert.equal(await liveThinking.getAttribute('aria-expanded'), 'false');
  assert.equal(await liveThinking.evaluate((element) => element === document.activeElement), true);
  await openConversationFind();
  await search.fill('Original');
  await search.press('Enter');
  await search.press('Escape');
  await searchBar.waitFor({ state: 'detached' });
  const promptPosition = await chat.evaluate((element) => element.scrollTop);
  const liveAnswer = page.locator('.message.assistant').last().locator('.agent-answer-part');
  await liveAnswer.locator('.agent-markdown > p').waitFor();
  await liveAnswer.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished));
    const observer = new MutationObserver(() => {
      if (element.querySelectorAll('.agent-markdown > p').length < 2) return;
      window.appendedAnswerAnimations = element
        .getAnimations({ subtree: true })
        .map((animation) => [animation.id, animation.effect.target.textContent]);
      observer.disconnect();
    });
    observer.observe(element, { childList: true, subtree: true });
  });
  await emit(0, { type: 'text', text: '\n\nAdditional streamed overview.' });
  await page
    .getByText('Additional streamed overview.', { exact: true })
    .waitFor({ state: 'attached' });
  assert.deepEqual(await page.evaluate(() => window.appendedAnswerAnimations), [
    ['agent-answer-append', 'Additional streamed overview.'],
  ]);
  assert.equal(await liveThinking.getAttribute('aria-expanded'), 'false');
  assert.equal(await chat.evaluate((element) => element.scrollTop), promptPosition);
  await button('Latest messages').click();
  await emit(0, { type: 'done', outcome: 'completed' });
  await page.evaluate(() => window.runs[0].close());
  await button('Send message').waitFor();
  await page
    .locator('.message.assistant')
    .last()
    .locator('.agent-live-work')
    .waitFor({ state: 'detached' });
  await send('Follow up on the feedback loop.', 2);
  await atBottom();
  const summary = page.locator('.agent-process > summary').last();
  const viewport = await chat.boundingBox();
  const before = await summary.boundingBox();
  assert.ok(
    before.y >= viewport.y && before.y + before.height <= viewport.y + viewport.height,
    'The work header starts visible, so the click cannot itself scroll it into view.',
  );
  await summary.focus();
  await summary.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await button('Latest messages').count(), 0);
  await summary.press('Enter');
  await summary.locator('..').locator('.agent-process-body').waitFor();
  await button('Latest messages').waitFor();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.ok(
    Math.abs((await summary.boundingBox()).y - before.y) < 2,
    'Expanding work must keep its header in place instead of following to the bottom.',
  );
  await summary.press('Tab');
  const workBody = summary
    .locator('..')
    .getByRole('region', { name: 'Work details content', exact: true });
  assert.equal(
    await workBody.evaluate((element) => element === document.activeElement),
    true,
    'Expanded work exposes its reading viewport before its nested controls.',
  );
  const workKeyboardPose = await page.evaluate(() => [
    document.querySelector('.chat-scroll').scrollTop,
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await workBody.press('ArrowDown');
  await waitForAsync(page, () => document.querySelector('.agent-process-body').scrollTop > 0);
  await workBody.press('Home');
  await waitForAsync(page, () => document.querySelector('.agent-process-body').scrollTop === 0);
  await page.keyboard.press('Tab');
  const workNote = summary
    .locator('..')
    .getByRole('region', { name: 'Work note', exact: true })
    .first();
  assert.equal(
    await workNote.evaluate((element) => element === document.activeElement),
    true,
    'Long notes remain keyboard reachable even when their Markdown contains a link.',
  );
  await workNote.press('ArrowDown');
  await waitForAsync(page, () => document.querySelector('.agent-process-text').scrollTop > 0);
  await workNote.press('End');
  await waitForAsync(page, () => {
    const note = document.querySelector('.agent-process-text');
    return note.scrollHeight - note.scrollTop - note.clientHeight < 2;
  });
  await workNote.press('PageDown');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.deepEqual(
    await page.evaluate(() => [
      document.querySelector('.chat-scroll').scrollTop,
      scrollY,
      document.querySelector('#editor').scrollTop,
    ]),
    workKeyboardPose,
    'Keyboard reading and a note boundary cannot move the conversation, editor or page.',
  );
  const noteReadingTop = await workNote.evaluate((element) => element.scrollTop);
  const readingTop = await chat.evaluate((element) => element.scrollTop);
  await emit(1, { type: 'text', text: 'New streamed analysis.\n\n'.repeat(40) });
  await page
    .locator('.message.assistant')
    .last()
    .getByText('New streamed analysis.', { exact: true })
    .first()
    .waitFor();
  assert.equal(await chat.evaluate((element) => element.scrollTop), readingTop);
  assert.equal(await workNote.evaluate((element) => element.scrollTop), noteReadingTop);
  assert.equal(await workNote.evaluate((element) => element === document.activeElement), true);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await page
      .locator('main')
      .screenshot({ path: `${uiOutput}/work-note-keyboard-${theme}.png` });
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  const pausedReturnBounds = await button('Latest messages').boundingBox();
  await input.evaluate((element) => element.focus({ preventScroll: true }));
  await input.dispatchEvent('compositionstart');
  assert.equal(
    await button('Latest messages').evaluate((element) =>
      element.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'touch',
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
    false,
  );
  await chat.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event('scroll'));
  });
  assert.equal(
    await button('Latest messages').count(),
    0,
    'Latest messages disappears when the last reply is already in view.',
  );
  const pausedBottom = await chat.evaluate((element) => element.scrollTop);
  await emit(1, { type: 'text-delta', delta: '\n\nOutput while composing.\n\n'.repeat(4) });
  await page.getByText('Output while composing.', { exact: true }).last().waitFor();
  await button('Latest messages').waitFor();
  assert.equal(
    await chat.evaluate((element) => element.scrollTop),
    pausedBottom,
    'A claimed composition gesture cannot release a manual reading pause.',
  );
  const resumedReturnBounds = await button('Latest messages').boundingBox();
  assert.ok(
    Math.abs(resumedReturnBounds.y - pausedReturnBounds.y) < 1,
    'Latest returns at the same viewport edge when new output is below it.',
  );
  await input.dispatchEvent('compositionend');
  await chat.evaluate((element, top) => {
    element.scrollTop = top;
    element.dispatchEvent(new Event('scroll'));
  }, readingTop);
  // The floating return control belongs to the native transcript wheel path.
  await page.evaluate(() => {
    document.documentElement.style.overflow = 'auto';
    document.body.style.minHeight = '1500px';
    window.scrollTo(0, 40);
    document.querySelector('#editor').scrollTop = 85;
    window.overlayWheelFocus = document.activeElement;
  });
  const overlayPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  const returnControl = button('Latest messages');
  const floatingBounds = await returnControl.boundingBox();
  const beforeOverlayWheel = await chat.evaluate((element) => element.scrollTop);
  await returnControl.hover();
  await page.mouse.wheel(0, 180);
  await waitForAsync(
    page,
    ({ before, outer }) =>
      document.querySelector('.chat-scroll').scrollTop !== before || scrollY !== outer,
    { before: beforeOverlayWheel, outer: overlayPose[0] },
    { timeout: 8000 },
  );
  assert.ok(
    await chat.evaluate((element, before) => element.scrollTop > before, beforeOverlayWheel),
    'Wheeling over Latest scrolls the conversation.',
  );
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    overlayPose,
  );
  assert.equal(
    await page.evaluate(() => document.activeElement === window.overlayWheelFocus),
    true,
  );
  const afterFloatingWheel = await returnControl.boundingBox();
  assert.ok(
    Math.abs(afterFloatingWheel.y - floatingBounds.y) < 1,
    'The return control stays fixed within the conversation viewport.',
  );
  const settleWheel = async (delta) => {
    await page.evaluate(() => {
      window.overlayWheelSettled = false;
      document.querySelector('.chat-scroll').addEventListener(
        'wheel',
        () => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.overlayWheelSettled = true;
            }),
          );
        },
        { once: true, passive: true },
      );
    });
    await page.mouse.wheel(0, delta);
    await waitForAsync(page, () => window.overlayWheelSettled === true);
  };
  // Expanding a disclosure and settling an answer both change scrollHeight.
  // Measure wheel and keyboard movement after those finite transitions.
  const settleTranscript = () =>
    chat.evaluate(async (element) => {
      const animations = element
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
      await Promise.allSettled(animations.map((animation) => animation.finished));
    });
  const scrollToLatest = async () => {
    await settleTranscript();
    await chat.hover({ position: { x: 2, y: 4 } });
    await settleWheel(10000);
    await atBottom();
  };
  const downTop = await chat.evaluate((element) => element.scrollTop);
  await settleWheel(-90);
  assert.ok(
    await chat.evaluate((element, before) => element.scrollTop < before, downTop),
    'The floating control retains the native wheel direction.',
  );
  await chat.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event('scroll'));
  });
  await returnControl.hover();
  await settleWheel(-180);
  assert.equal(await chat.evaluate((element) => element.scrollTop), 0);
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    overlayPose,
    'The beginning of the conversation contains overscroll.',
  );
  await page.getByRole('textbox', { name: 'Editor draft', exact: true }).evaluate((element) => {
    element.focus({ preventScroll: true });
    element.setSelectionRange(2, 7);
  });
  const overlayScrollSize = await chat.evaluate((element) => [
    element.clientHeight,
    element.scrollHeight,
  ]);
  await returnControl.hover();
  await settleWheel(10000);
  await atBottom();
  await returnControl.waitFor({ state: 'hidden' });
  assert.deepEqual(
    await chat.evaluate((element) => [element.clientHeight, element.scrollHeight]),
    overlayScrollSize,
    'Showing or removing Latest cannot change the reading viewport or scroll range.',
  );
  await settleWheel(180);
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    overlayPose,
    'The remainder of a wheel gesture stays in the conversation after Latest disappears.',
  );
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  assert.deepEqual(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => [element.selectionStart, element.selectionEnd]),
    [2, 7],
  );
  await emit(1, { type: 'text-delta', delta: '\n\nWheel following checkpoint.' });
  await page.getByText('Wheel following checkpoint.', { exact: true }).waitFor();
  await atBottom();
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
    'Following a resumed stream cannot take the editor focus.',
  );
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    overlayPose,
  );
  await chat.evaluate((element, top) => {
    element.scrollTop = top;
    element.dispatchEvent(new Event('scroll'));
  }, beforeOverlayWheel);
  await returnControl.waitFor();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.documentElement.style.overflow = '';
    document.body.style.minHeight = '';
    delete window.overlayWheelFocus;
    delete window.overlayWheelSettled;
  });
  // Deliberately scrolling the outer conversation back to the bottom also resumes.
  await button('Latest messages').evaluate((element) => element.focus({ preventScroll: true }));
  await page.mouse.move(viewport.x + 2, viewport.y + viewport.height / 2);
  await page.mouse.wheel(0, 10000);
  await atBottom();
  await button('Latest messages').waitFor({ state: 'hidden' });
  assert.equal(
    await input.evaluate((element) => element === document.activeElement),
    true,
    'Scrolling to latest output cannot strand focus on a removed control.',
  );

  const code = 'R1 ' + 'feedback_'.repeat(100) + ' 0 1k\nC1 out 0 10u\n';
  await emit(1, { type: 'text-replace', text: 'Feedback netlist.\n\n```spice\n' + code + '```' });
  const wrap = button('Wrap code');
  await wrap.waitFor();
  await atBottom();
  await wrap.focus();
  await wrap.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await button('Latest messages').count(), 0);
  await wrap.press('Enter');
  await button('Latest messages').waitFor();
  const wrappedTop = await chat.evaluate((element) => element.scrollTop);
  await emit(1, { type: 'text-delta', delta: '\n\nLater output.\n\n'.repeat(15) });
  await page
    .locator('.message.assistant')
    .last()
    .getByText('Later output.', { exact: true })
    .first()
    .waitFor();
  assert.equal(await chat.evaluate((element) => element.scrollTop), wrappedTop);

  await button('Latest messages').click();
  await atBottom();
  assert.equal(
    await input.evaluate((element) => element === document.activeElement),
    true,
    'Returning to latest output keeps keyboard focus in the composer.',
  );
  await emit(1, {
    type: 'text-replace',
    text: 'Feedback netlist for keyboard reading.\n\n```spice\n' + code + '```',
  });
  await page.getByText('Feedback netlist for keyboard reading.', { exact: true }).waitFor();
  await atBottom();
  if ((await wrap.getAttribute('aria-pressed')) === 'true') {
    await wrap.click();
    await atBottom();
    assert.equal(await button('Latest messages').count(), 0);
  }
  const codeArea = page.getByLabel('spice code', { exact: true });
  await codeArea.focus();
  await codeArea.press('ArrowRight');
  await waitForAsync(page, () => document.querySelector('.agent-code-block pre').scrollLeft > 0);
  assert.equal(await button('Latest messages').count(), 0);
  const codeTop = await chat.evaluate((element) => element.scrollTop);
  await emit(1, { type: 'text-delta', delta: '\n\nMore analysis.\n\n'.repeat(15) });
  await page
    .locator('.message.assistant')
    .last()
    .getByText('More analysis.', { exact: true })
    .first()
    .waitFor();
  assert.equal(await chat.evaluate((element) => element.scrollTop), codeTop);
  assert.equal(await button('Copy code').count(), 0);

  await button('Latest messages').click();
  await atBottom();
  await emit(1, {
    type: 'text-replace',
    text: 'Feedback netlist for wheel scrolling.\n\n```spice\n' + code + '```',
  });
  await page.getByText('Feedback netlist for wheel scrolling.', { exact: true }).waitFor();
  await atBottom();
  await codeArea.evaluate((element) => {
    element.scrollLeft = 0;
  });
  const codeBounds = await codeArea.boundingBox();
  await page.mouse.move(codeBounds.x + codeBounds.width / 2, codeBounds.y + codeBounds.height / 2);
  await page.mouse.wheel(80, 0);
  await waitForAsync(page, () => document.querySelector('.agent-code-block pre').scrollLeft > 0);
  assert.equal(await button('Latest messages').count(), 0);
  await page.mouse.move(viewport.x + 2, viewport.y + viewport.height / 2);
  await settleWheel(180);
  await atBottom();
  assert.equal(await button('Latest messages').count(), 0);
  await emit(1, { type: 'text-delta', delta: '\n\nFollowing continues.\n\n'.repeat(10) });
  await page
    .locator('.message.assistant')
    .last()
    .getByText('Following continues.', { exact: true })
    .first()
    .waitFor();
  await atBottom();
  const citationText =
    'Controller bandwidth.[^scope] Repeated citation.[^scope]\n\n' +
    'Review measured conditions.\n\n'.repeat(24) +
    '[^scope]: At 20 kHz, bandwidth is limited to 10 MHz.\n';
  await emit(1, { type: 'text-replace', text: citationText });
  const citedReply = page.locator('.message.assistant').last();
  const references = citedReply.locator('[data-footnote-ref]');
  const note = citedReply.locator('.footnotes li');
  await note.waitFor();
  const ids = await page
    .locator('.agent-markdown [id]')
    .evaluateAll((elements) => elements.map((element) => element.id));
  assert.equal(
    new Set(ids).size,
    ids.length,
    'Different replies never share citation identifiers.',
  );
  await atBottom();
  await page.evaluate(() => {
    document.body.style.minHeight = '1400px';
    window.scrollTo(0, 80);
    document.querySelector('#editor').scrollTop = 80;
  });
  const outerPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await references.first().evaluate((element) => element.focus({ preventScroll: true }));
  assert.equal(
    await references.first().evaluate((element) =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
    false,
    'IME confirmation cannot activate a citation.',
  );
  await references.first().press('Enter');
  assert.equal(await note.evaluate((element) => element === document.activeElement), true);
  const backReferences = note.locator('[data-footnote-backref]');
  assert.equal(await backReferences.count(), 2);
  await backReferences.nth(1).press('Enter');
  await button('Latest messages').waitFor();
  assert.equal(
    await references.nth(1).evaluate((element) => element === document.activeElement),
    true,
  );
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    outerPose,
    'Citation navigation scrolls only its conversation.',
  );
  assert.equal(await page.evaluate(() => location.hash), '');
  const citedTop = await chat.evaluate((element) => element.scrollTop);
  await emit(1, {
    type: 'text-replace',
    text: citationText + '\nAdditional verified measurement.\n',
  });
  await citedReply.getByText('Additional verified measurement.', { exact: true }).waitFor();
  assert.equal(await chat.evaluate((element) => element.scrollTop), citedTop);
  assert.equal(
    await references.nth(1).evaluate((element) => element === document.activeElement),
    true,
  );
  await page
    .locator('main')
    .screenshot({ path: `${uiOutput}/citation-keyboard.png` });
  const referenceId = await references.nth(1).getAttribute('id');
  await page.getByRole('textbox', { name: 'Editor draft', exact: true }).focus();
  await page.evaluate(() => window.setChatVisible(false));
  await page.locator('main').waitFor({ state: 'hidden' });
  await emit(1, { type: 'text-replace', text: citationText.replace('10 MHz', '12 MHz') });
  await page.evaluate(() => window.setChatVisible(true));
  await note.getByText('At 20 kHz, bandwidth is limited to 12 MHz.', { exact: false }).waitFor();
  assert.equal(await references.nth(1).getAttribute('id'), referenceId);
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.body.style.minHeight = '';
  });
  await button('Latest messages').click();
  await atBottom();
  await page.locator('main').evaluate((element) => {
    element.style.width = '328px';
    element.style.setProperty('--chat-width', '328px');
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.setProperty('--font-step', '4px');
    }, theme);
    await references.first().evaluate((element) => element.focus({ preventScroll: true }));
    await references.first().press('Enter');
    assert.equal(
      await chat.evaluate((element) => element.scrollWidth <= element.clientWidth),
      true,
    );
    assert.ok((await page.locator('.chat-panel').boundingBox()).width <= 328);
    await page
      .locator('main')
      .screenshot({ path: `${uiOutput}/citation-${theme}-328.png` });
  }
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
    document.documentElement.style.removeProperty('--font-step');
    document.querySelector('main').style.width = '';
    document.querySelector('main').style.removeProperty('--chat-width');
  });
  await scrollToLatest();
  await emit(1, {
    type: 'question-request',
    runId: 'reading-run',
    sessionId: 'reading',
    requestId: 'timing',
    token: 'question-token',
    questions: [
      {
        id: 'duration',
        header: 'Timing',
        question: 'How long should the startup simulation run?',
        options: [
          { label: '10 ms', description: 'Check the initial startup transient.' },
          { label: '20 ms', description: 'Include the settling interval.' },
        ],
        multiSelect: false,
      },
    ],
  });
  const questionDock = page.locator('.composer-area > .agent-question-dock');
  const timingQuestion = questionDock.getByRole('form', { name: 'Agent questions' });
  const answer = timingQuestion.getByRole('textbox', { name: 'Your answer: Timing', exact: true });
  const shortDuration = timingQuestion.getByRole('radio', { name: '10 ms' });
  const longDuration = timingQuestion.getByRole('radio', { name: '20 ms' });
  const continueTiming = timingQuestion.getByRole('button', { name: 'Continue', exact: true });
  await answer.waitFor();
  assert.equal(await chat.locator('form[data-question-request="timing"]').count(), 0);
  assert.equal(await shortDuration.isChecked(), false);
  assert.equal(await longDuration.isChecked(), false);
  assert.equal(await continueTiming.isDisabled(), true);
  const dockAtLatest = await questionDock.boundingBox();
  await chat.evaluate((element) => {
    element.scrollTop = 0;
  });
  await button('Latest messages').waitFor();
  assert.deepEqual(await questionDock.boundingBox(), dockAtLatest);
  assert.deepEqual(
    await questionDock.evaluate((dock) => {
      const panel = dock.closest('.chat-panel');
      const transcript = panel.querySelector('.chat-scroll').getBoundingClientRect();
      const composer = panel.querySelector('.composer').getBoundingClientRect();
      const bounds = dock.getBoundingClientRect();
      return [transcript.bottom <= bounds.top + 1, bounds.bottom <= composer.top + 1];
    }),
    [true, true],
    'The question dock stays between the scrollable transcript and the unobscured composer.',
  );
  await button('Latest messages').click();
  await atBottom();
  await shortDuration.check();
  await shortDuration.press('ArrowDown');
  assert.equal(await longDuration.isChecked(), true);
  await longDuration.press('ArrowUp');
  assert.equal(await shortDuration.isChecked(), true);
  assert.deepEqual(await page.evaluate(() => window.answerRequests), []);
  const chatPanel = page.locator('.chat-panel');
  await chatPanel.locator('.session-title').hover();
  await chatPanel.screenshot({ path: `${uiOutput}/question-dock-light.png` });
  await answer.fill('15 ms');
  assert.equal(await shortDuration.isChecked(), false);
  assert.equal(await longDuration.isChecked(), false);
  assert.equal(await continueTiming.isEnabled(), true);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
    const main = document.querySelector('main');
    main.style.width = '328px';
    main.style.setProperty('--chat-width', '328px');
  });
  assert.equal(
    await questionDock.evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  );
  if (await button('Latest messages').count()) await button('Latest messages').click();
  await atBottom();
  await chatPanel.locator('.session-title').hover();
  await chatPanel.screenshot({ path: `${uiOutput}/question-dock-dark-328.png` });
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
    const main = document.querySelector('main');
    main.style.width = '';
    main.style.removeProperty('--chat-width');
  });
  if (await button('Latest messages').count()) await button('Latest messages').click();
  await atBottom();
  await answer.click();
  await answer.press('Space');
  assert.equal(await answer.inputValue(), '15 ms ');
  assert.equal(
    await button('Latest messages').count(),
    0,
    'Focusing a question field with all replies visible keeps Latest messages hidden.',
  );
  const longAnswer = 'Use 15 ms and record the complete settling interval.\n'.repeat(80);
  await answer.fill(longAnswer);
  await answer.press('Tab');
  assert.ok(await continueTiming.evaluate((control) => document.activeElement === control));
  assert.deepEqual(await page.evaluate(() => window.answerRequests), []);
  await continueTiming.scrollIntoViewIfNeeded();
  await answer.evaluate((element) => {
    element.focus({ preventScroll: true });
    element.setSelectionRange(4, 12);
    element.scrollTop = 80;
  });
  const composingAnswerPose = await page.evaluate(() => [
    document.querySelector('.chat-scroll').scrollTop,
    document.querySelector('#editor').scrollTop,
    document.querySelector('.agent-questions textarea').scrollTop,
    scrollY,
  ]);
  await answer.dispatchEvent('compositionstart');
  await answer.dispatchEvent('keydown', { key: 'f', ctrlKey: true });
  assert.equal(await searchBar.count(), 0);
  await continueTiming.click();
  assert.deepEqual(await page.evaluate(() => window.answerRequests), []);
  assert.deepEqual(
    await answer.evaluate((element) => [
      element === document.activeElement,
      element.value,
      element.selectionStart,
      element.selectionEnd,
    ]),
    [true, longAnswer, 4, 12],
    'Blocked question delivery keeps the actual Chat answer focus, text and selection intact.',
  );
  await emit(1, { type: 'text-delta', delta: '\nBackground work while the answer composes.' });
  await page.getByText('Background work while the answer composes.', { exact: true }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      document.querySelector('.chat-scroll').scrollTop,
      document.querySelector('#editor').scrollTop,
      document.querySelector('.agent-questions textarea').scrollTop,
      scrollY,
    ]),
    composingAnswerPose,
  );
  assert.deepEqual(await page.evaluate(() => window.answerRequests), []);
  await answer.dispatchEvent('compositionend');
  await answer.press('Control+Enter');
  const receipt = page.getByLabel('Answers sent', { exact: true });
  await questionDock.waitFor({ state: 'hidden' });
  assert.equal(await input.evaluate((element) => element === document.activeElement), true);
  assert.deepEqual(await page.evaluate(() => window.answerRequests), [
    {
      body: {
        runId: 'reading-run',
        sessionId: 'reading',
        requestId: 'timing',
        token: 'question-token',
        answers: { duration: [longAnswer.trim()] },
      },
      token: 'fixture',
    },
  ]);
  const timingWork = chat.locator('.message.assistant').last().getByRole('button', { name: 'Thinking process', exact: true });
  assert.equal(await timingWork.getAttribute('aria-expanded'), 'false');
  await timingWork.press('Enter');
  await receipt.waitFor();
  const receiptSummary = receipt.locator('summary.agent-disclosure-row');
  assert.equal(await receiptSummary.innerText(), 'Question');
  assert.equal(await receiptSummary.locator(':scope > .lucide-message-circle-question').isVisible(), true);
  assert.equal(await receiptSummary.locator('.tool-state[data-success] svg').isVisible(), true);
  assert.ok(await receipt.evaluate((element) => element.closest('.agent-process-body') !== null));
  await receipt.locator('summary').click();
  await scrollToLatest();
  const submittedAnswers = receipt.getByRole('region', { name: 'Submitted answers', exact: true });
  await submittedAnswers.focus();
  const receiptReadingTop = await chat.evaluate((element) => element.scrollTop);
  await submittedAnswers.press('ArrowDown');
  await waitForAsync(page, () => document.querySelector('.agent-question-answers').scrollTop > 0);
  assert.equal(await chat.evaluate((element) => element.scrollTop), receiptReadingTop);
  await scrollToLatest();
  await page.locator('#editor').evaluate((element) => {
    element.querySelector('textarea').focus({ preventScroll: true });
    element.scrollTop = 80;
  });
  await emit(1, {
    type: 'process',
    id: 'derivation',
    text:
      'Derivation source.[^scope]\n\n' +
      'Measured derivation notes.\n\n'.repeat(24) +
      '\n[^scope]: Derivation bandwidth evidence.',
  });
  await emit(1, { type: 'done', outcome: 'completed' });
  await page.evaluate(() => window.runs[1].close());
  await button('Send message').waitFor();
  await atBottom();
  assert.equal(
    await button('Latest messages').count(),
    0,
    'Completion never creates a manual reading pause.',
  );
  assert.equal(await page.locator('#editor').evaluate((element) => element.scrollTop), 80);
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  );

  // Completed work nests a bounded Markdown reader inside the work viewport.
  await citedReply.locator('.agent-process > summary').press('Enter');
  const derivation = citedReply.locator('.agent-process-text').last();
  const derivationReference = derivation.locator('[data-footnote-ref]');
  const derivationNote = derivation.locator('.footnotes li');
  await derivationReference.waitFor();
  await derivationReference.evaluate((element) => element.focus({ preventScroll: true }));
  await derivationReference.press('Enter');
  assert.equal(
    await derivationNote.evaluate((element) => element === document.activeElement),
    true,
  );
  assert.equal(
    await derivationNote.evaluate((element) => {
      const target = element.getBoundingClientRect();
      return ['.agent-process-text', '.agent-process-body', '.chat-scroll'].every((selector) => {
        const viewport = element.closest(selector).getBoundingClientRect();
        return target.top >= viewport.top - 1 && target.bottom <= viewport.bottom + 1;
      });
    }),
    true,
    'A citation is revealed through every nested reading viewport.',
  );
  await derivationNote.locator('[data-footnote-backref]').press('Enter');
  assert.equal(
    await derivationReference.evaluate((element) => element === document.activeElement),
    true,
  );
  assert.equal(await page.locator('#editor').evaluate((element) => element.scrollTop), 80);
  await citedReply.locator('.agent-process > summary').press('Enter');

  // Pending input takes precedence over background activity without rewriting it.
  await send('Clarify the next measurements.', 3);
  const progress = page.locator('.chat-progress:not([data-inline])');
  const expectProgress = async (text, icon) => {
    await waitForAsync(
      page,
      ({ text, icon }) => {
        const row = document.querySelector('.chat-progress:not([data-inline])');
        const shownIcon = row?.querySelector('.loading-signal') ? 'signal' : 'question';
        return row?.textContent === text && shownIcon === icon;
      },
      { text, icon },
    );
  };
  const ask = (requestId, index = 2) =>
    emit(index, {
      type: 'question-request',
      runId: 'clarification-run',
      sessionId: 'reading',
      requestId,
      token: requestId + '-token',
      questions: [
        { id: requestId, header: requestId, question: 'Choose ' + requestId, options: [] },
      ],
    });
  const query = (name, requestId) =>
    emit(2, {
      type: 'capability-request',
      tool: 'openpe_query',
      arguments: { name, input: { omittedFromStatus: true } },
      sessionId: 'reading',
      runId: 'clarification-run',
      requestId,
      token: 'query-token',
    });
  const phase = page.locator('.agent-header-status:not([data-exiting]) .chat-progress');
  await emit(2, { type: 'status', text: 'Checking measurements...' });
  await phase.getByText('Checking measurements', { exact: true }).waitFor();
  await phase.locator('.agent-spinner').waitFor();
  await phase.locator('..').evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
  });
  assert.deepEqual(
    await phase.evaluate((element) => {
      const label = element.querySelector('.chat-stage-label');
      const style = getComputedStyle(label);
      element.style.maxWidth = '90px';
      const result = [
        style.whiteSpace,
        style.textOverflow,
        label.scrollWidth > label.clientWidth,
        label.clientHeight <= Math.ceil(parseFloat(style.lineHeight)),
        element.title,
      ];
      element.style.removeProperty('max-width');
      return result;
    }),
    ['nowrap', 'ellipsis', true, true, 'Checking measurements'],
  );
  assert.ok(
    await phase.evaluate((element) => {
      const header = element
        .closest('.agent-process-shell')
        .querySelector('.message-author')
        .getBoundingClientRect();
      const badge = element.getBoundingClientRect();
      const icon = element.querySelector('.chat-stage-icon').getBoundingClientRect();
      const label = element.querySelector('.chat-stage-text').getBoundingClientRect();
      return (
        icon.right <= label.left &&
        Math.abs(badge.left - header.left) <= 1 &&
        badge.top >= header.bottom &&
        getComputedStyle(element).borderTopLeftRadius === '999px'
      );
    }),
    'The status pill sits below the Agent header and places the spinner before its label.',
  );
  assert.deepEqual(
    await phase.evaluate((element) => {
      element.style.setProperty('--profile-accent', 'rgb(125, 70, 185)');
      const spinner = getComputedStyle(element.querySelector('.agent-spinner'));
      const appearance = [spinner.color, spinner.animationDuration];
      element.style.removeProperty('--profile-accent');
      return appearance;
    }),
    ['rgb(125, 70, 185)', '0.9s'],
  );
  assert.equal(await progress.count(), 0);
  await ask('Voltage');
  await expectProgress('Waiting for your answer…', 'question');
  await query('core.state', 'measurement-query');
  const liveBatches = page.locator('.agent-live-work .agent-tool-history');
  await liveBatches.locator(':scope > summary').getByText('1 tool call', { exact: true }).waitFor();
  assert.equal(await liveBatches.evaluate((batch) => batch.open), false);
  await expectProgress('Waiting for your answer…', 'question');
  await emit(2, { type: 'status', text: 'Inspecting measurements…' });
  await emit(2, { type: 'text', text: 'Choose explicit operating conditions.' });
  await page.getByText('Choose explicit operating conditions.', { exact: true }).waitFor();
  assert.equal(await button('Thinking process').getAttribute('aria-expanded'), 'false');
  await expectProgress('Waiting for your answer…', 'question');
  await ask('Current');
  await page.evaluate(() => {
    window.delayAnswers = true;
  });
  const voltage = page.getByRole('textbox', { name: 'Your answer: Voltage', exact: true });
  const current = page.getByRole('textbox', { name: 'Your answer: Current', exact: true });
  await voltage.fill('400 V');
  await voltage.locator('xpath=ancestor::form').getByRole('button', { name: 'Continue' }).click();
  await waitForAsync(page, () => window.answerResponses.length === 1);
  await expectProgress('Waiting for your answer…', 'question');
  await current.fill('10 A');
  await current.locator('xpath=ancestor::form').getByRole('button', { name: 'Continue' }).click();
  await waitForAsync(page, () => window.answerResponses.length === 2);
  await expectProgress('Sending answers…', 'signal');
  await page.evaluate(() => window.answerResponses[0]('Delivery failed. Try again.'));
  await page.getByText('Delivery failed. Try again.', { exact: true }).waitFor();
  await expectProgress('Waiting for your answer…', 'question');
  assert.equal(await voltage.inputValue(), '400 V');
  await voltage.locator('xpath=ancestor::form').getByRole('button', { name: 'Continue' }).click();
  await waitForAsync(page, () => window.answerResponses.length === 3);
  await expectProgress('Sending answers…', 'signal');
  await emit(2, { type: 'status', text: 'Verifying operating conditions…' });
  await page.evaluate(() => {
    window.answerResponses[1]();
    window.answerResponses[2]();
  });
  await progress.waitFor({ state: 'detached' });
  await button('Thinking process').press('Enter');
  await liveBatches.first().locator(':scope > summary').click();
  const calls = page.locator('.agent-live-work .agent-tool-call');
  await calls.locator('.tool-identity').getByText('core.state', { exact: true }).waitFor();
  const longToolName = 'project.inspect.' + 'parameter-identifier'.repeat(12);
  await query(longToolName, 'overlapping-query');
  await liveBatches.nth(1).locator(':scope > summary').click();
  const toolName = calls.locator('.tool-identity').filter({ hasText: longToolName });
  await toolName.waitFor();
  assert.equal(await calls.count(), 2);
  assert.equal(await liveBatches.count(), 2);
  assert.equal(await toolName.getAttribute('title'), longToolName);
  assert.ok(await toolName.evaluate((element) => element.scrollWidth > element.clientWidth));
  const toolCall = calls.filter({ hasText: longToolName });
  const toolSpinner = toolCall.locator('.tool-status-current .agent-spinner');
  const animationName = () =>
    toolSpinner.evaluate((element) => getComputedStyle(element).animationName);
  assert.equal(await toolCall.locator('.tool-kind-icon.lucide-search').count(), 1);
  assert.equal(await animationName(), 'agent-spin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await animationName(), 'none');
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'full';
  });
  assert.equal(await animationName(), 'agent-spin');
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduced';
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await animationName(), 'none');
  await page.evaluate(() => {
    delete document.documentElement.dataset.motion;
  });
  await page.evaluate((name) => window.toolQueries.get(name)(null), longToolName);
  await toolCall.getByRole('status', { name: 'Completed', exact: true }).waitFor();
  assert.equal(await toolSpinner.count(), 0);
  assert.equal(await phase.count(), 0);
  const fastBatch = liveBatches.last().locator(':scope > summary');
  await fastBatch.click();
  await query('fixture.fast', 'fast-query');
  await fastBatch.getByText('2 tool calls', { exact: true }).waitFor();
  await fastBatch.getByRole('status', { name: 'Completed', exact: true }).waitFor();
  const firstSpin = fastBatch.locator('.tool-status-entry');
  assert.deepEqual(
    await firstSpin.evaluate(async (element) => {
      const spin = element.getAnimations()[0];
      const frames = spin.effect.getKeyframes().map((frame) => frame.transform);
      const { duration, iterations } = spin.effect.getTiming();
      const elapsed = await new Promise((resolve) => {
        element.addEventListener('animationend', (event) => resolve(event.elapsedTime), { once: true });
        element.addEventListener('animationcancel', () => resolve(0), { once: true });
        setTimeout(() => resolve(-1), 2000);
      });
      return [duration, iterations, elapsed, ...frames];
    }),
    [900, 1, 0.9, 'rotate(0deg)', 'rotate(360deg)'],
    'A tool whose result arrives immediately still gets a full visual rotation.',
  );
  await firstSpin.waitFor({ state: 'detached' });
  await page.evaluate(() => window.toolQueries.get('core.state')({ revision: 0 }));
  await emit(2, { type: 'text', text: 'Measurements verified.' });
  await page.getByText('Measurements verified.', { exact: true }).waitFor();
  assert.equal(await button('Thinking process').getAttribute('aria-expanded'), 'false');
  assert.equal(await progress.count(), 0);
  assert.equal(await page.getByLabel('Answers sent', { exact: true }).count(), 3);
  await ask('Frequency');
  await expectProgress('Waiting for your answer…', 'question');
  const frequency = page.getByRole('textbox', { name: 'Your answer: Frequency', exact: true });
  const retainedFrequency = 'Switching frequency evidence: 100 kHz, Ω and µH.\n'.repeat(60);
  await frequency.click();
  await frequency.fill(retainedFrequency);
  await emit(2, { type: 'question-closed', sessionId: 'reading', requestId: 'Frequency' });
  await progress.waitFor({ state: 'detached' });
  const frequencyArchive = chat.locator('.agent-question-archive[data-question-request="Frequency"]');
  await chat.locator('.message.assistant').last().getByRole('button', { name: 'Thinking process', exact: true }).press('Enter');
  assert.equal(await frequencyArchive.evaluate((element) => element.open), false);
  const frequencySummary = frequencyArchive.locator('summary.agent-disclosure-row');
  assert.equal(await frequencySummary.innerText(), 'Question');
  assert.equal(await frequencySummary.locator(':scope > .lucide-message-circle-question').isVisible(), true);
  assert.equal(await frequencySummary.locator('.tool-state[data-success]').count(), 0);
  assert.ok(await frequencyArchive.evaluate((element) => element.closest('.agent-process-body') !== null));
  assert.equal(await frequency.isVisible(), false);
  await frequencyArchive.locator('summary').press('Enter');
  assert.equal(await frequency.isEditable(), false);
  assert.equal(await frequency.getAttribute('readonly'), '');
  await frequency.evaluate((element) => element.focus({ preventScroll: true }));
  const closedFrequencyPose = await page.evaluate(() => [
    document.querySelector('.chat-scroll').scrollTop,
    document.querySelector('#editor').scrollTop,
    scrollY,
    window.answerRequests.length,
  ]);
  await frequency.press('Control+Home');
  await frequency.press('Control+End');
  await waitForAsync(page, () =>
    [...document.querySelectorAll('.agent-questions textarea')].some(
      (element) => element.readOnly && element.scrollTop > 0,
    ),
  );
  assert.equal(await frequency.evaluate((element) => element === document.activeElement), true);
  await frequency.press('Delete');
  await frequency.press('Control+Enter');
  assert.equal(await frequency.inputValue(), retainedFrequency);
  assert.deepEqual(
    await page.evaluate(() => [
      document.querySelector('.chat-scroll').scrollTop,
      document.querySelector('#editor').scrollTop,
      scrollY,
      window.answerRequests.length,
    ]),
    closedFrequencyPose,
    'Reading a natively closed answer cannot move outer viewports or send its retained draft.',
  );
  await ask('Temperature');
  await expectProgress('Waiting for your answer…', 'question');
  await page.getByRole('textbox', { name: 'Your answer: Temperature', exact: true }).fill('60 °C');
  await emit(2, { type: 'done', outcome: 'completed' });
  await page.evaluate(() => window.runs[2].close());
  await button('Send message').waitFor();
  assert.equal(await progress.count(), 0);
  await chat.locator('.message.assistant').last().locator('.agent-process > summary').click();
  await chat.locator('.agent-question-archive[data-question-request="Temperature"] > summary').click();
  assert.equal(
    await page.getByRole('textbox', { name: 'Your answer: Temperature', exact: true }).isEditable(),
    false,
  );
  assert.equal(
    await page.getByRole('textbox', { name: 'Your answer: Temperature', exact: true }).inputValue(),
    '60 °C',
  );
  await send('Clarify the ambient conditions.', 4);
  await ask('Ambient', 3);
  await expectProgress('Waiting for your answer…', 'question');
  await page.getByRole('textbox', { name: 'Your answer: Ambient', exact: true }).fill('25 °C');
  await input.focus();
  await input.press('Escape');
  await button('Send message').waitFor();
  assert.equal(await progress.count(), 0);
  const stoppedQuestion = chat.locator('.message.assistant').last();
  assert.equal(await stoppedQuestion.locator('.agent-question-history').count(), 0);
  await stoppedQuestion.locator('.agent-process > summary').click();
  await chat.locator('.agent-question-archive[data-question-request="Ambient"] > summary').click();
  assert.equal(
    await page.getByRole('textbox', { name: 'Your answer: Ambient', exact: true }).isEditable(),
    false,
  );
  assert.equal(
    await page.getByRole('textbox', { name: 'Your answer: Ambient', exact: true }).inputValue(),
    '25 °C',
  );
  await send('Verify startup.', 5);
  const failedPrompt = page.locator('.message.user').last();
  const edit = failedPrompt.getByRole('button', { name: 'Edit', exact: true });
  for (const draft of ['Keep this next draft', '   ', 'First line\nSecond line']) {
    await input.fill(draft);
    assert.equal(await edit.isDisabled(), true);
    await input.press('ArrowUp');
    assert.equal(await input.inputValue(), draft);
  }
  assert.ok(await input.evaluate((element) => element.selectionStart < 'First line\n'.length));
  await input.fill('');
  await input.dispatchEvent('compositionstart');
  await input.press('ArrowUp');
  await edit.click();
  assert.equal(await input.inputValue(), '', 'Edit cannot replace an active composition.');
  assert.equal(
    await input.evaluate((element) => element === document.activeElement),
    true,
    'An Edit pointer action keeps an active composition focused.',
  );
  await input.dispatchEvent('compositionend');
  await input.dispatchEvent('keydown', { key: 'ArrowUp', keyCode: 229 });
  assert.equal(await input.inputValue(), '');
  await edit.focus();
  await edit.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal(await input.inputValue(), '');
  await chat.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event('scroll'));
  });
  const historyCount = await page.evaluate(() => window.readingFixture.messages.length);
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), 'Verify startup.');
  assert.equal(await input.evaluate((element) => element === document.activeElement), true);
  assert.equal(await input.evaluate((element) => element.selectionStart), 'Verify startup.'.length);
  assert.equal(await chat.evaluate((element) => element.scrollTop), 0);
  assert.equal(await page.evaluate(() => window.runs.length), 5);
  assert.equal(await page.evaluate(() => window.readingFixture.messages.length), historyCount);
  await input.evaluate((field) => field.setSelectionRange(0, 0));
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), 'Clarify the ambient conditions.');
  await input.evaluate((field) => field.setSelectionRange(field.value.length, field.value.length));
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), 'Verify startup.');
  await input.fill('Verify cold startup.');
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), 'Verify cold startup.');
  assert.equal(await page.evaluate(() => window.runs.length), 5);
  await page.getByRole('textbox', { name: 'Editor draft', exact: true }).focus();
  await emit(4, { type: 'text', text: 'Partial startup analysis.' });
  const startupDiagnostic =
    'Connection error.: read ECONNRESET\n\n' +
    'Detail: ' +
    'diagnostic_reference_'.repeat(60) +
    '\n' +
    'Measured Ω, µH and <script>literal</script>.\n'.repeat(60);
  await emit(4, { type: 'error', text: startupDiagnostic });
  await emit(4, { type: 'done', outcome: 'failed' });
  await page.evaluate(() => window.runs[4].close());
  await button('Send message').waitFor();
  await page.getByText('Partial startup analysis.', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Verify cold startup.');
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  assert.equal(
    await chat.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    true,
    'Long literal diagnostics cannot widen the conversation or create an outer horizontal scroller.',
  );
  const failedStartup = page.locator('.message.assistant').last();
  assert.equal(
    await failedStartup
      .getByRole('button', { name: /^Edit (original )?prompt$/i, includeHidden: true })
      .count(),
    0,
  );
  const failedHeader = failedStartup.locator('.message-author');
  await failedHeader.getByText('Run failed', { exact: true }).waitFor();
  const diagnosticDetails = failedStartup.locator('.agent-response-diagnostic');
  const diagnosticSummary = diagnosticDetails.locator('summary');
  await diagnosticSummary
    .getByText('The connection to the model was interrupted.', { exact: true })
    .waitFor();
  const diagnostic = failedStartup.getByRole('region', {
    name: 'Response diagnostic',
    exact: true,
  });
  assert.equal(await diagnosticDetails.evaluate((details) => details.open), false);
  assert.equal(await diagnostic.count(), 0);
  await input.focus();
  await input.dispatchEvent('compositionstart');
  await diagnosticSummary.click();
  assert.equal(await diagnosticDetails.evaluate((details) => details.open), false);
  assert.ok(await input.evaluate((field) => field === document.activeElement));
  await input.dispatchEvent('compositionend');
  await diagnosticSummary.dispatchEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
  });
  assert.equal(await diagnosticDetails.evaluate((details) => details.open), false);
  await diagnosticSummary.press('Tab');
  assert.equal(
    await diagnosticDetails.evaluate((details) => details.contains(document.activeElement)),
    false,
  );
  await diagnosticSummary.press('Enter');
  await diagnostic.waitFor();
  assert.equal(
    await diagnosticSummary.evaluate((control) => control === document.activeElement),
    true,
  );
  assert.equal(await diagnostic.textContent(), startupDiagnostic);
  assert.equal(await diagnostic.locator('script, img').count(), 0);
  assert.equal(
    await diagnostic.evaluate(
      (element) => element.clientHeight <= 240 && element.scrollHeight > element.clientHeight,
    ),
    true,
  );
  await settleTranscript();
  await failedStartup.scrollIntoViewIfNeeded();
  await diagnosticSummary.press('Tab');
  assert.equal(await diagnostic.evaluate((element) => element === document.activeElement), true);
  const diagnosticPose = await page.evaluate(() => [
    document.querySelector('.chat-scroll').scrollTop,
    document.querySelector('#editor').scrollTop,
    scrollY,
  ]);
  await diagnostic.press('End');
  await waitForAsync(page, () => {
    const element = document.querySelector(
      '.message.assistant:last-of-type .agent-diagnostic-text',
    );
    return element.scrollHeight - element.scrollTop - element.clientHeight < 2;
  });
  await diagnostic.press('PageDown');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.deepEqual(
    await page.evaluate(() => [
      document.querySelector('.chat-scroll').scrollTop,
      document.querySelector('#editor').scrollTop,
      scrollY,
    ]),
    diagnosticPose,
  );
  assert.equal(
    await failedStartup.getByRole('button', { name: /^Copy\b/, includeHidden: true }).count(),
    0,
  );
  await failedStartup.getByText('Partial startup analysis.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.runs.length), 5);
  await diagnostic.evaluate((element) => {
    element.scrollTop = 0;
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.setProperty('--font-step', '4px');
      document.querySelector('main').style.width = '328px';
      document.querySelector('main').style.setProperty('--chat-width', '328px');
    }, theme);
    assert.ok((await failedStartup.boundingBox()).width <= 328);
    const failedBadge = await failedHeader.getByText('Run failed', { exact: true }).boundingBox();
    const elapsed = await failedHeader.getByLabel('Elapsed time', { exact: true }).boundingBox();
    const name = await failedHeader.getByText('Codex', { exact: true }).boundingBox();
    assert.ok(name.x + name.width < elapsed.x && elapsed.x + elapsed.width < failedBadge.x);
    await chat.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    assert.equal(
      await chat.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      true,
    );
    await failedStartup.screenshot({
      path: `${uiOutput}/diagnostic-${theme}-328.png`,
    });
    await diagnosticSummary.press('Enter');
    await diagnostic.waitFor({ state: 'hidden' });
    await failedStartup.screenshot({
      path: `${uiOutput}/response-summary-${theme}-328.png`,
    });
    await diagnosticSummary.press('Enter');
    await diagnostic.waitFor();
  }
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
    document.documentElement.style.removeProperty('--font-step');
    document.querySelector('main').style.width = '';
    document.querySelector('main').style.removeProperty('--chat-width');
  });
  assert.equal(await input.inputValue(), 'Verify cold startup.');
  assert.equal(await page.evaluate(() => window.runs.length), 5);
  assert.equal(await page.evaluate(() => window.readingFixture.messages.length), historyCount);
  await input.fill('');
  const annotatedPrompt = page.locator('[data-message-id="reusable-source"]');
  const restoreAnnotated = annotatedPrompt.getByRole('button', {
    name: 'Edit',
    exact: true,
    includeHidden: true,
  });
  await page.locator('#editor').evaluate((element) => {
    element.scrollTop = 80;
  });
  await restoreAnnotated.evaluate((element) => element.focus({ preventScroll: true }));
  const readingPose = await chat.evaluate((element) => element.scrollTop);
  await restoreAnnotated.press('Enter');
  const original = await page.evaluate(() => window.readingFixture.messages[0]);
  assert.equal(await input.inputValue(), original.text);
  assert.deepEqual(
    await page.evaluate(() => window.readingFixture.annotations),
    original.annotations,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.readingFixture.annotations[0] !== window.readingFixture.messages[0].annotations[0] &&
        window.readingFixture.annotations[0].elements !==
          window.readingFixture.messages[0].annotations[0].elements,
    ),
    true,
  );
  assert.equal(await input.evaluate((element) => element.selectionStart), original.text.length);
  assert.ok(
    await input.evaluate((element) => element.scrollTop > 0),
    'A long restored draft shows its editable tail.',
  );
  assert.equal(await chat.evaluate((element) => element.scrollTop), readingPose);
  assert.equal(await page.locator('#editor').evaluate((element) => element.scrollTop), 80);
  await pendingAnnotations.getByText('Earlier capture', { exact: true }).waitFor();
  await input.fill('');
  assert.equal(
    await edit.isDisabled(),
    true,
    'Pending attachments also protect the current draft.',
  );
  await pendingAnnotations
    .getByRole('button', { name: 'Remove annotation 1', exact: true })
    .click();
  assert.equal(
    await input.evaluate((element) => element === document.activeElement),
    true,
    'Removing the final pending annotation returns to the surviving composer.',
  );
  assert.deepEqual(await page.evaluate(() => window.readingFixture.messages[0]), original);
  assert.equal(await edit.isEnabled(), true);
  const annotationOnly = page.locator('[data-message-id="annotation-only"]');
  assert.equal(
    await annotationOnly.getByRole('button', { name: 'Copy message', exact: true }).count(),
    0,
  );
  await annotationOnly.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await input.inputValue(), '');
  assert.equal(await input.evaluate((element) => element === document.activeElement), true);
  assert.deepEqual(
    await page.evaluate(() => window.readingFixture.annotations),
    await page.evaluate(() => window.readingFixture.messages[1].annotations),
  );
  await pendingAnnotations
    .getByRole('button', { name: 'Remove annotation 1', exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Editor draft', exact: true }).focus();
  await page.evaluate(() => window.setChatVisible(false));
  await page.locator('main').waitFor({ state: 'hidden' });
  await restoreAnnotated.evaluate((element) => element.click());
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Message your agent', exact: true, includeHidden: true })
      .inputValue(),
    '',
  );
  assert.deepEqual(await page.evaluate(() => window.readingFixture.annotations), []);
  await page.evaluate(() => window.setChatVisible(true));
  await page.locator('main').waitFor();
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.runs.length),
    5,
    'Reusing or editing a draft never runs a provider.',
  );
  await page.locator('main').evaluate((element) => {
    element.style.width = '328px';
    element.style.setProperty('--chat-width', '328px');
  });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    await annotatedPrompt.hover();
    await annotatedPrompt.screenshot({ path: `${uiOutput}/edit-${theme}-328.png` });
  }
  await page.evaluate(() =>
    window.setReadingMessages([
      { id: 'collapse-user', role: 'user', text: 'Complete operating requirement.\n'.repeat(100) },
      { id: 'collapse-reply', role: 'assistant', text: 'Later discussion.\n\n'.repeat(80) },
    ]),
  );
  const collapseMessage = page.locator('[data-message-id="collapse-user"]');
  const expandMessage = collapseMessage.getByRole('button', {
    name: 'Show more of this message',
    exact: true,
  });
  await expandMessage.waitFor();
  await chat.evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event('scroll'));
  });
  await expandMessage.click();
  const collapseMessageButton = collapseMessage.getByRole('button', {
    name: 'Show less of this message',
    exact: true,
  });
  const focusCollapseButton = () =>
    collapseMessageButton.evaluate((element) => {
      const area = element.closest('.chat-scroll');
      area.scrollTop +=
        element.getBoundingClientRect().top -
        area.getBoundingClientRect().top -
        area.clientHeight / 2;
      area.dispatchEvent(new Event('scroll'));
      element.focus({ preventScroll: true });
    });
  const collapsedToggleInView = () =>
    expandMessage.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const area = element.closest('.chat-scroll').getBoundingClientRect();
      return bounds.top >= area.top && bounds.bottom <= area.bottom;
    });
  await focusCollapseButton();
  const collapseOuterPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await collapseMessageButton.press('Enter');
  assert.equal(
    await collapsedToggleInView(),
    true,
    'Collapsing an older long message cannot leave its focused toggle outside the conversation.',
  );
  assert.equal(await expandMessage.evaluate((element) => element === document.activeElement), true);
  assert.equal(await button('Latest messages').count(), 1);
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    collapseOuterPose,
  );
  await page.setViewportSize({ width: 1100, height: 400 });
  await page.locator('main').evaluate((element) => {
    element.style.height = '336px';
    document.documentElement.style.setProperty('--font-step', '4px');
  });
  await expandMessage.click();
  await focusCollapseButton();
  const shortCollapseTop = await chat.evaluate((element) => element.scrollTop);
  await collapseMessageButton.dispatchEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
  });
  assert.equal(await collapseMessageButton.count(), 1);
  assert.equal(await chat.evaluate((element) => element.scrollTop), shortCollapseTop);
  await collapseMessageButton.click();
  assert.equal(await collapsedToggleInView(), true);
  assert.equal(await expandMessage.evaluate((element) => element === document.activeElement), true);
  assert.equal(
    await collapseMessage
      .locator('.agent-user-message')
      .evaluate(
        (element) =>
          element.getBoundingClientRect().height > element.closest('.chat-scroll').clientHeight,
      ),
    true,
    'The short-window case reveals the toggle when the complete summary cannot fit.',
  );
  await page
    .locator('main')
    .screenshot({ path: `${uiOutput}/collapse-short-dark-328.png` });
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.locator('main').evaluate((element) => {
    element.style.height = '760px';
    document.documentElement.style.removeProperty('--font-step');
  });
  await expandMessage.click();
  await focusCollapseButton();
  const backgroundCollapseTop = await chat.evaluate((element) => element.scrollTop);
  await page
    .getByRole('textbox', { name: 'Editor draft', exact: true })
    .evaluate((element) => element.focus({ preventScroll: true }));
  await collapseMessageButton.evaluate((element) => element.click());
  assert.equal(await chat.evaluate((element) => element.scrollTop), backgroundCollapseTop);
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => element === document.activeElement),
    true,
    'A collapse without toggle focus cannot reveal over a newer editor focus choice.',
  );
  await expandMessage.click();
  await focusCollapseButton();
  const hiddenCollapseTop = await chat.evaluate((element) => element.scrollTop);
  await collapseMessageButton.evaluate((element) => {
    window.setChatVisible(false);
    element.click();
    const editor = document.querySelector('#editor textarea');
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(3, 8);
  });
  await page.locator('main').waitFor({ state: 'hidden' });
  await page.evaluate(() => window.setChatVisible(true));
  await expandMessage.waitFor();
  assert.equal(await chat.evaluate((element) => element.scrollTop), hiddenCollapseTop);
  assert.deepEqual(
    await page
      .getByRole('textbox', { name: 'Editor draft', exact: true })
      .evaluate((element) => [
        element === document.activeElement,
        element.selectionStart,
        element.selectionEnd,
      ]),
    [true, 3, 8],
    'Hiding cancels the collapse reveal without replaying it or taking editor focus on return.',
  );
  await page.evaluate(() =>
    window.setReadingMessages([
      { id: 'compact-user', role: 'user', text: 'Retained requirement.\n'.repeat(45) },
      { id: 'compact-reply', role: 'assistant', text: 'A short settled answer.' },
    ]),
  );
  await page.getByText('A short settled answer.', { exact: true }).waitFor();
  await scrollToLatest();
  await button('Show more of this message').click();
  await button('Latest messages').waitFor();
  const returnFromExpanded = button('Latest messages');
  await returnFromExpanded.evaluate((element) => element.focus({ preventScroll: true }));
  await button('Show less of this message').evaluate((element) => element.click());
  await waitForAsync(page, () => {
    const area = document.querySelector('.chat-scroll');
    return area.scrollHeight === area.clientHeight;
  });
  await returnFromExpanded.waitFor({ state: 'hidden' });
  assert.equal(await input.evaluate((element) => document.activeElement === element), true);
  await page
    .locator('main')
    .screenshot({ path: `${uiOutput}/compact-return-328.png` });
  await page.evaluate(() => {
    document.documentElement.style.overflow = 'auto';
    document.body.style.minHeight = '1500px';
    window.scrollTo(0, 40);
  });
  const compactPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await chat.hover();
  await settleWheel(180);
  await button('Latest messages').waitFor({ state: 'hidden' });
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    compactPose,
    'A fitting conversation consumes its return gesture without scrolling the page.',
  );
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.documentElement.style.overflow = '';
    document.body.style.minHeight = '';
    delete window.overlayWheelSettled;
  });
  await page.screenshot({ path: `${uiOutput}/success.png` });
  const liveRun = await page.evaluate(() => window.runs.length);
  await send('Inspect this live response.', liveRun + 1);
  const liveReply = chat.locator('.message.assistant').last();
  assert.equal(await liveReply.locator('.message-actions').count(), 0);
  await emit(liveRun, { type: 'process', id: 'check', text: 'Inspecting the schematic.' });
  const expandedWork = liveReply.locator('.agent-live-work[data-expanded]');
  await expandedWork.waitFor({ state: 'attached' });
  await emit(liveRun, {
    type: 'text',
    text: 'Converter overview.\n\nAdditional streamed overview.',
  });
  await liveReply.locator('.agent-answer-part').getByText('Converter overview.', { exact: true }).waitFor();
  await expandedWork.waitFor({ state: 'detached' });
  await emit(liveRun, { type: 'process', id: 'verify', text: 'Verifying the draft result.' });
  await expandedWork.waitFor({ state: 'attached' });
  await expandedWork.getByText('Additional streamed overview.', { exact: true }).waitFor();
  if (await button('Latest messages').count()) await button('Latest messages').click();
  await emit(liveRun, {
    type: 'text-delta',
    delta:
      '\n\nKeep Ω and µH.\n```openpe_session\n{"title":"Private title payload"}\n```\n```openpe\n["Private proposal payload"',
  });
  await page.getByText('Keep Ω and µH.', { exact: true }).waitFor();
  assert.equal(await expandedWork.isVisible(), false);
  assert.equal(await liveReply.locator('.message-actions').count(), 0);
  await openConversationFind();
  await search.fill('Keep Ω and µH.');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '1/1',
  );
  await search.press('Escape');
  await searchBar.waitFor({ state: 'detached' });
  assert.equal(await button('Latest messages').count(), 0);
  await scrollToLatest();
  await input.fill('Draft stays here.');
  await input.evaluate((field) => field.setSelectionRange(1, 6));
  await emit(liveRun, { type: 'text-delta', delta: ']\n```\n\nLatest visible paragraph.' });
  await liveReply.getByText('Latest visible paragraph.', { exact: true }).waitFor();
  assert.doesNotMatch((await liveReply.textContent()) || '', /Private title|Private proposal/);
  await emit(liveRun, { type: 'text-delta', delta: '\n\nCompleted response.' });
  await emit(liveRun, { type: 'done', outcome: 'completed' });
  await page.evaluate((run) => window.runs[run].close(), liveRun);
  await button('Send message').waitFor();
  await liveReply.getByText('Completed response.', { exact: true }).waitFor();
  assert.equal(await liveReply.locator('.message-actions').count(), 0);
  assert.ok(await input.evaluate((field) => document.activeElement === field));
  assert.deepEqual(
    await input.evaluate((field) => [field.value, field.selectionStart, field.selectionEnd]),
    ['Draft stays here.', 1, 6],
  );
  await atBottom();
  assert.equal(await button('Latest messages').count(), 0);
  const codeForSearch = (term, leftTerm = '') =>
    [
      '```spice',
      ...Array.from({ length: 54 }, (_, row) =>
        row === 37 && leftTerm
          ? 'x'.repeat(20) + leftTerm + 'x'.repeat(100)
          : 'x'.repeat(120) + (row === 35 ? term : ` line ${row}`),
      ),
      '```',
    ].join('\n');
  const tableForSearch = (term, leftTerm = '') =>
    [
      `| ${Array.from({ length: 8 }, (_, column) => `Column ${column}`).join(' | ')} |`,
      `| ${Array(8).fill('---').join(' | ')} |`,
      ...Array.from(
        { length: 45 },
        (_, row) =>
          `| ${Array.from({ length: 8 }, (_, column) => (row === 30 && column === 7 ? term : row === 30 && column === 1 && leftTerm ? leftTerm : `Value ${row}.${column}`)).join(' | ')} |`,
      ),
    ].join('\n');
  await page.evaluate(
    (text) =>
      window.setReadingMessages((messages) => [
        ...messages,
        {
          id: 'reader-search',
          role: 'assistant',
          text,
        },
      ]),
    [
      codeForSearch('unrelated code'),
      codeForSearch('CODE_NEEDLE_Ω', 'CODE_LEFT_Ω'),
      tableForSearch('unrelated cell'),
      tableForSearch('TABLE_NEEDLE_µH', 'TABLE_LEFT_µH'),
    ].join('\n\n'),
  );
  const readerReply = page.locator('[data-message-id="reader-search"]');
  const codeReaders = readerReply.getByLabel('spice code', { exact: true });
  const tableReaders = readerReply.getByRole('table', { name: 'Response table', exact: true });
  await tableReaders.last().waitFor();
  const scrollPosition = (reader) =>
    reader.evaluate((element) => [element.scrollTop, element.scrollLeft]);
  const setUnrelatedPosition = (reader) =>
    reader.evaluate((element) => {
      element.scrollTop = 27;
      element.scrollLeft = 31;
      return [element.scrollTop, element.scrollLeft];
    });
  const otherCode = await setUnrelatedPosition(codeReaders.first());
  const revealReaderHit = async (reader, term) => {
    await openConversationFind();
    await search.fill(term);
    await waitForAsync(
      page,
      (term) =>
        Array.from(CSS.highlights.get('openpe-panel-find-current') ?? [])[0]?.toString() === term,
      term,
    );
    const placement = await reader.evaluate((element, term) => {
      const range = Array.from(CSS.highlights.get('openpe-panel-find-current') ?? [])[0];
      if (!range || !element.contains(range.startContainer))
        return {
          visible: false,
          match: range?.toString(),
          focus: document.activeElement?.className,
        };
      const hit = range.getBoundingClientRect();
      const reader = element.getBoundingClientRect();
      const viewport = element.closest('.chat-scroll').getBoundingClientRect();
      const gutter = element.querySelector('.agent-code-line-number')?.getBoundingClientRect();
      const scrolled = element.matches('pre')
        ? element.scrollTop > 0 && element.scrollLeft > 0
        : element.scrollTop === 0 && element.scrollLeft === 0;
      const visible =
        !!document.activeElement.closest('[data-panel-find]') &&
        range.toString() === term &&
        scrolled &&
        hit.top >= Math.max(reader.top, viewport.top) - 1 &&
        hit.bottom <= Math.min(reader.top + element.clientHeight, viewport.bottom) + 1 &&
        hit.left >= Math.max(reader.left, gutter?.right ?? reader.left) - 1 &&
        hit.right <= reader.left + element.clientWidth + 1;
      return {
        visible,
        hit: hit.toJSON(),
        reader: reader.toJSON(),
        viewport: viewport.toJSON(),
        gutter: gutter?.toJSON(),
        scroll: [element.scrollTop, element.scrollLeft],
      };
    }, term);
    assert.ok(placement.visible, `${term}: ${JSON.stringify(placement)}`);
    await search.press('Escape');
    await searchBar.waitFor({ state: 'detached' });
  };
  const editorReaderPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await revealReaderHit(codeReaders.last(), 'CODE_NEEDLE_Ω');
  const farCodePose = await scrollPosition(codeReaders.last());
  await revealReaderHit(codeReaders.last(), 'CODE_LEFT_Ω');
  const codeHitPose = await scrollPosition(codeReaders.last());
  assert.ok(codeHitPose[1] < farCodePose[1]);
  assert.deepEqual(await scrollPosition(tableReaders.last()), [0, 0]);
  await revealReaderHit(tableReaders.last(), 'TABLE_NEEDLE_µH');
  await revealReaderHit(tableReaders.last(), 'TABLE_LEFT_µH');
  assert.deepEqual(await scrollPosition(tableReaders.last()), [0, 0]);
  assert.deepEqual(await scrollPosition(codeReaders.last()), codeHitPose);
  assert.deepEqual(await scrollPosition(codeReaders.first()), otherCode);
  assert.deepEqual(await scrollPosition(tableReaders.first()), [0, 0]);
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    editorReaderPose,
  );
  assert.equal(await input.inputValue(), 'Draft stays here.');
  await page
    .locator('main')
    .screenshot({ path: `${uiOutput}/panel-find-table.png` });
  const lineReader = codeReaders.last();
  const lineBefore = await scrollPosition(lineReader);
  const tableBeforeLineJump = await scrollPosition(tableReaders.last());
  await lineReader.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press('Control+g');
  const lineDialog = page.getByRole('dialog', { name: 'Go to line', exact: true });
  const lineField = lineDialog.getByRole('textbox', { name: 'Line number', exact: true });
  await lineField.fill('19');
  await lineField.press('Enter');
  await lineDialog.waitFor({ state: 'detached' });
  const highlightedLine = lineReader.locator('.agent-code-line[data-located]');
  assert.equal(await highlightedLine.locator('[data-line]').getAttribute('data-line'), '19');
  assert.ok(
    await highlightedLine.evaluate((line) => {
      const bounds = line.getBoundingClientRect();
      const reader = line.closest('pre');
      const conversation = reader.closest('.chat-scroll').getBoundingClientRect();
      return (
        document.activeElement === reader &&
        bounds.top >= conversation.top - 1 &&
        bounds.bottom <= conversation.bottom + 1
      );
    }),
  );
  assert.equal((await scrollPosition(lineReader))[1], lineBefore[1]);
  assert.deepEqual(await scrollPosition(tableReaders.last()), tableBeforeLineJump);
  const searchedCodeBlock = readerReply
    .getByRole('group', { name: 'spice block', exact: true })
    .last();
  await searchedCodeBlock.getByRole('button', { name: 'Collapse code', exact: true }).click();
  await openConversationFind();
  await search.fill('CODE_NEEDLE_Ω');
  await waitForAsync(
    page,
    () => document.querySelector('[data-panel-find] [role=status]')?.textContent === '0/0',
  );
  await search.press('Escape');
  await searchBar.waitFor({ state: 'detached' });
  await searchedCodeBlock.getByRole('button', { name: 'Expand code', exact: true }).click();
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    editorReaderPose,
  );
  await page.evaluate(() =>
    window.setReadingMessages((messages) => [
      ...messages,
      {
        id: 'selection-reply',
        role: 'assistant',
        text:
          'Select **Ω feedback** in this reply.\n\n' +
          'Selected paragraph across the viewport.\n\n'.repeat(100),
      },
    ]),
  );
  const selectedReply = page.locator('[data-message-id="selection-reply"] .agent-answer-part');
  const selectedParagraph = selectedReply.locator('p').first();
  await selectedParagraph.locator('strong').waitFor();
  await chat.evaluate((element) => (element.scrollTop = 0));
  const latestForSelection = button('Latest messages');
  await latestForSelection.waitFor();
  assert.deepEqual(
    await latestForSelection.evaluate((control) => {
      const bounds = control.getBoundingClientRect();
      const anchor = control.parentElement.getBoundingClientRect();
      const middle = bounds.top + bounds.height / 2;
      const beside = document.elementFromPoint(bounds.right + 3, middle);
      return {
        anchorSize: [anchor.width, anchor.height],
        shadow: getComputedStyle(control).boxShadow,
        buttonHit: control.contains(
          document.elementFromPoint(bounds.left + bounds.width / 2, middle),
        ),
        besidePassesToTranscript:
          !control.contains(beside) &&
          beside?.closest('.chat-scroll') === control.closest('.chat-scroll'),
      };
    }),
    {
      anchorSize: [0, 0],
      shadow: 'none',
      buttonHit: true,
      besidePassesToTranscript: true,
    },
  );
  const selectionScrollRange = await chat.evaluate((element) => [
    element.scrollHeight,
    element.clientHeight,
  ]);
  const selectionReadingPosition = await selectedParagraph.evaluate((element) => {
    const viewport = element.closest('.chat-scroll');
    const latest = viewport.querySelector('.chat-jump-latest').getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const selected = range.getBoundingClientRect();
    viewport.scrollTop += selected.top - (latest.top + (latest.height - selected.height) / 2);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return viewport.scrollTop;
  });
  await waitForAsync(
    page,
    () => parseFloat(document.querySelector('.chat-jump-latest')?.style.bottom) > 0,
  );
  const selectedText = 'Select Ω feedback in this reply.';
  assert.equal(await page.evaluate(() => window.getSelection().toString()), selectedText);
  assert.equal(await button('Quote selected reply').count(), 0);
  assert.equal(await input.inputValue(), 'Draft stays here.');
  assert.ok(
    await latestForSelection.evaluate((control) => {
      const bounds = control.getBoundingClientRect();
      const selected = window.getSelection().getRangeAt(0).getBoundingClientRect();
      const viewport = control.closest('.chat-scroll').getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom < selected.top;
    }),
  );
  assert.deepEqual(
    await chat.evaluate((element) => [element.scrollHeight, element.clientHeight]),
    selectionScrollRange,
  );
  const selectionWheelPose = await page.evaluate(() => [
    scrollY,
    document.querySelector('#editor').scrollTop,
  ]);
  await latestForSelection.hover();
  await settleWheel(-120);
  assert.ok(
    await chat.evaluate(
      (element, previous) => element.scrollTop < previous,
      selectionReadingPosition,
    ),
  );
  assert.deepEqual(
    await page.evaluate(() => [scrollY, document.querySelector('#editor').scrollTop]),
    selectionWheelPose,
  );
  assert.equal(await page.evaluate(() => window.getSelection().toString()), selectedText);
  await selectedReply.evaluate((element) => {
    const viewport = element.closest('.chat-scroll');
    viewport.scrollTop +=
      element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + 300;
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.locator('.chat-jump-latest[data-selection-occluded]').waitFor({ state: 'attached' });
  await latestForSelection.waitFor({ state: 'hidden' });
  const fullySelectedPose = await chat.evaluate((element) => [
    element.scrollTop,
    element.scrollHeight,
    element.clientHeight,
  ]);
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await latestForSelection.waitFor();
  assert.equal(await latestForSelection.evaluate((control) => control.style.bottom), '');
  assert.deepEqual(
    await chat.evaluate((element) => [
      element.scrollTop,
      element.scrollHeight,
      element.clientHeight,
    ]),
    fullySelectedPose,
  );
  await page.evaluate(() =>
    window.setReadingMessages((messages) => [
      ...messages,
      {
        id: 'multi-heading-reply',
        role: 'assistant',
        text: '## Design overview\n\nOperating conditions.\n\n## Result\n\nResult detail.',
      },
    ]),
  );
  const multiHeadingReply = page.locator('[data-message-id="multi-heading-reply"]');
  await multiHeadingReply.getByRole('heading', { name: 'Design overview', exact: true }).waitFor();
  await multiHeadingReply.getByRole('heading', { name: 'Result', exact: true }).waitFor();
  assert.equal(await multiHeadingReply.getByRole('button', { name: /contents/i }).count(), 0);
  await input.fill('');
  const savedPrompt = 'Cold start\r\nCheck Ω at steady state.';
  await page.evaluate((text) => {
    window.setReadingMessages((messages) => [
      ...messages,
      { id: 'saved-prompt', role: 'user', text },
    ]);
  }, savedPrompt);
  await page.locator('[data-message-id="saved-prompt"]').waitFor();
  await input.press('ArrowUp');
  assert.equal(await input.inputValue(), savedPrompt.replace('\r\n', '\n'));
  await input.press('ArrowDown');
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.evaluate(() => window.readingFixture.messages.at(-1).text), savedPrompt);
  await page.evaluate(() => {
    const main = document.querySelector('main');
    main.style.width = '328px';
    main.style.setProperty('--chat-width', '328px');
    window.setReadingMessages([
      { id: 'pi-reset-prompt', role: 'user', text: '你好' },
      {
        id: 'pi-reset-reply',
        role: 'assistant',
        provider: 'pi',
        text: '',
        error: true,
        outcome: 'failed',
        timings: { clientTotalMs: 20000 },
        errorText: 'Connection error.: read ECONNRESET',
      },
    ]);
  });
  const resetReply = page.locator('[data-message-id="pi-reset-reply"]');
  await resetReply
    .getByText('The connection to the model was interrupted.', { exact: true })
    .waitFor();
  assert.equal(await resetReply.locator(':scope > .message-actions').count(), 0);
  await chat.evaluate((element) => {
    element.scrollTop = 0;
  });
  const resetPrompt = page.locator('[data-message-id="pi-reset-prompt"]');
  await resetPrompt.hover();
  assert.equal(await resetPrompt.getByRole('button', { name: 'Edit', exact: true }).count(), 1);
  assert.equal(await resetPrompt.getByRole('button', { name: 'Retry', exact: true }).count(), 1);
  assert.equal(await resetPrompt.getByRole('button').count(), 2);
  const panelBounds = await page.locator('.chat-panel').boundingBox();
  const replyBounds = await resetReply.boundingBox();
  assert.ok(panelBounds && replyBounds);
  await page.screenshot({
    path: `${uiOutput}/pi-connection-failure-328.png`,
    clip: {
      x: panelBounds.x,
      y: panelBounds.y,
      width: panelBounds.width,
      height: Math.ceil(replyBounds.y + replyBounds.height - panelBounds.y + 12),
    },
  });
  assert.deepEqual(errors, []);
  console.log(
    'Agent reading passed: live responses, inline rendered-pane Find, prompt history, Edit, citations, question delivery, reading positions and independent focus.',
  );
} finally {
  await browser.close();
}
