// Isolated renderer menu: no Electron, projects on disk or provider calls.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { assertContextMenuGroups } from './canvas-context-menu-test-helpers.mjs';

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {createPortal} from 'react-dom';
      import Navigation from './components/ProjectNavigation';
      import {WorkspacePresentationContext, createWorkspacePresentation} from './components/WorkspacePresentation';
      import {captureAgentPresentation} from './context/agent-presentation';
      window.sharedWithAgent=()=>JSON.stringify(captureAgentPresentation());
      const projects=[{id:'a',title:'Project A',unsaved:true,sessions:[
        {id:'session-a',title:'Existing conversation',pinned:true},
        {id:'session-a-latest',title:'Latest conversation'},
        {id:'session-a-archived',title:'Archived conversation',archived:true}]},
        {id:'b',title:'Project B',unsaved:false,folder:'chosen',sessions:[{id:'session-b',title:'Other project conversation'}]},
        {id:'empty',title:'Empty navigation',unsaved:false}];
      window.menuEvents=[];
      const presentation=createWorkspacePresentation();
      presentation.publishProjects(projects);
      // Each editor retains its own rail in a detached portal when inactive.
      const hosts=projects.map(()=>document.createElement('div'));
      const root=createRoot(document.getElementById('root'));
      function Surface({host,active,id,sessionId}){
        React.useLayoutEffect(()=>{
          if(!active)return;
          document.body.append(host);
          return ()=>host.remove();
        },[active,host]);
        return createPortal(<nav className="nav-rail">
          <Navigation active={active} activeId={id} activeSessionId={sessionId}
            onSelect={(id,sessionId)=>{
              window.menuEvents.push({kind:'select',id,sessionId});
              select(id,sessionId);
            }}
            onNewSession={id=>window.menuEvents.push({kind:'session',id})}
            onAction={(id,action)=>window.menuEvents.push({kind:'file',id,action})}
            onSelectSession={select} onSessionAction={()=>{}}/>
        </nav>,host);
      }
      const select=(activeId,sessionId)=>root.render(
        <WorkspacePresentationContext.Provider value={presentation}>
          {projects.map(({id},i)=><Surface key={id} id={id} active={activeId===id}
            host={hosts[i]} sessionId={sessionId}/>)}
        </WorkspacePresentationContext.Provider>);
      select('a','session-a');`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 520 } });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<div id="root"></div>');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const first = page.locator('[data-project-id="a"] .project-folder button');
  const second = page.locator('[data-project-id="b"] .project-folder button');
  const menu = page.getByRole('menu', { name: 'Project file actions', exact: true });
  const rings = await page.locator('.project-session').count();
  const rail = page.locator('.nav-rail');
  await first.waitFor();
  // The Agent gets the names on screen, except those of other open projects.
  const shared = () => page.evaluate(() => window.sharedWithAgent());
  assert.match(await shared(), /Project A, Project 1.*Latest conversation/);
  assert.doesNotMatch(await shared(), /Project B|Other project conversation|Empty navigation/);
  await rail.evaluate((node) => (node.style.height = '150px'));
  const list = rail.locator('.project-navigation');
  assert.ok(await list.evaluate((node) => node.scrollHeight > node.clientHeight));
  const railBounds = await rail.boundingBox();
  assert.equal(railBounds.width, 44);
  for (const folder of [first, second]) {
    const icon = await folder.locator('svg').boundingBox();
    assert.equal(icon.width, 20);
    assert.equal(icon.height, 20);
  }
  const expectOpenFolder = async (folder) => {
    await folder.locator('svg').waitFor();
    assert.equal(await folder.getAttribute('aria-current'), 'page');
    assert.equal(await rail.locator('.project-folder .active').count(), 1);
  };
  const outlines = () =>
    rail
      .locator('.project-folder path')
      .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).d));
  const [open, closed] = await outlines();
  assert.notEqual(open, closed);
  assert.deepEqual(await rail.locator('.project-folder').allTextContents(), ['', '', '']);
  await expectOpenFolder(first);
  const sessions = rail.locator('.project-session');
  const folderBox = await first.boundingBox();
  const sessionBox = await sessions.first().boundingBox();
  assert.equal(sessionBox.height, 24);
  assert.equal(sessionBox.y + sessionBox.height / 2 - (folderBox.y + folderBox.height / 2), 26);
  for (const item of [first, sessions.first(), second]) {
    const box = await item.boundingBox();
    assert.equal(box.width, 36);
    assert.equal(box.x + box.width / 2, railBounds.x + railBounds.width / 2);
  }
  assert.deepEqual(
    await sessions.evaluateAll((rows) =>
      rows.map((row) => {
        const above = getComputedStyle(row, '::before');
        const below = getComputedStyle(row, '::after');
        return [above.width, above.top, below.content !== 'none'];
      }),
    ),
    [
      ['1px', '-4px', true],
      ['1px', '0px', false],
      ['1px', '-4px', false],
    ],
  );
  for (const session of await sessions.all()) {
    const current = (await session.getAttribute('aria-current')) === 'true';
    const dot = session.locator('.project-session-dot');
    const box = await dot.boundingBox();
    assert.equal(box.width, current ? 4 : 6);
    assert.equal(box.x + box.width / 2, railBounds.x + railBounds.width / 2);
    assert.equal(
      await dot.evaluate((node) => {
        const style = getComputedStyle(node);
        return style.backgroundColor === style.color && style.outlineStyle === 'solid';
      }),
      current,
    );
  }
  await rail.evaluate((node) => node.style.removeProperty('height'));
  const popup = page.getByRole('tooltip');
  await page.locator('[data-session-id="session-a"]').hover();
  await popup.filter({ hasText: /^Existing conversation$/ }).waitFor();
  await page.locator('[data-session-id="session-b"]').focus();
  await popup.filter({ hasText: /^Other project conversation$/ }).waitFor();
  await first.focus();
  await popup.filter({ hasText: /^Project A$/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.menuEvents), []);
  await first.click();
  await first.click();
  assert.equal(
    await rail
      .locator('.project-folder path')
      .evaluateAll((paths) => paths.flatMap((path) => path.getAnimations()).length),
    0,
  );
  const pause = await page.addStyleTag({
    content: '.project-folder path { animation-play-state: paused !important; }',
  });
  await second.click();
  await expectOpenFolder(second);
  assert.match(await shared(), /Project B, Project 2.*Other project conversation/);
  assert.doesNotMatch(await shared(), /Project A|Latest conversation|Empty navigation/);
  const frames = await rail.locator('.project-folder path').evaluateAll((paths) =>
    paths.flatMap((path) =>
      path.getAnimations().map((animation) => {
        const duration = animation.effect.getTiming().duration;
        return [0, 0.5, 1, 0.5].map((fraction) => {
          animation.currentTime = duration * fraction;
          return getComputedStyle(path).d;
        });
      }),
    ),
  );
  assert.equal(frames.length, 2);
  assert.equal(new Set(frames[0]).size, 3, 'The flap passes through an intermediate shape.');
  assert.deepEqual(frames[0].slice(0, 3), [open, frames[1][1], closed]);
  assert.deepEqual(frames[1].slice(0, 3), [closed, frames[0][1], open]);
  await page.locator('[data-session-id="session-a"]').click();
  await expectOpenFolder(first);
  assert.deepEqual(await outlines(), [frames[0][1], frames[1][1], closed], 'Reverse at mid-frame');
  await pause.evaluate((node) => node.remove());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('[data-session-id="session-b"]').click();
  assert.deepEqual(await outlines(), [closed, open, closed]);
  await first.focus();
  await first.press('Enter');
  await expectOpenFolder(first);
  assert.equal(await rail.evaluate((node) => node.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.deepEqual(await outlines(), [open, closed, closed]);
  await first.press('Space');
  const beforeComposition = await page.evaluate(() => window.menuEvents.length);
  await first.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  assert.equal(await page.evaluate(() => window.menuEvents.length), beforeComposition);
  await page.locator('[data-project-id="empty"] .project-folder button').click();
  assert.deepEqual(await page.evaluate(() => window.menuEvents), [
    { kind: 'select', id: 'a', sessionId: 'session-a-latest' },
    { kind: 'select', id: 'a', sessionId: 'session-a-latest' },
    { kind: 'select', id: 'b', sessionId: 'session-b' },
    { kind: 'select', id: 'a', sessionId: 'session-a-latest' },
    { kind: 'select', id: 'a', sessionId: 'session-a-latest' },
    { kind: 'select', id: 'empty', sessionId: undefined },
  ]);
  assert.equal(await page.locator('.project-session').count(), rings);
  await page.evaluate(() => {
    window.menuEvents = [];
  });
  await first.click({ button: 'right' });
  await assertContextMenuGroups(menu, [
    ['New session', 'Show conversations'],
    ['Pin', 'Rename'],
    ['Save', 'Save as', 'Show in File Explorer'],
    ['Choose project folder…'],
    ['Close project'],
    ['Restore Archived conversation'],
  ]);
  await menu.getByRole('menuitem', { name: 'New session', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.menuEvents), [{ kind: 'session', id: 'a' }]);
  await second.click({ button: 'right' });
  await assertContextMenuGroups(menu, [
    ['New session', 'Show conversations'],
    ['Pin', 'Rename'],
    ['Save', 'Save as', 'Show in File Explorer'],
    ['Choose project folder…', 'Show project folder', 'Stop using project folder'],
    ['Close project'],
  ]);
  await menu.getByRole('menuitem', { name: 'New session', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.menuEvents), [
    { kind: 'session', id: 'a' },
    { kind: 'session', id: 'b' },
  ]);
  await first.focus();
  await first.press('Shift+F10');
  const newSession = menu.getByRole('menuitem', { name: 'New session', exact: true });
  assert.equal(await newSession.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const pin = menu.getByRole('menuitem', { name: 'Pin', exact: true });
  assert.equal(await pin.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.equal(await newSession.evaluate((element) => element === document.activeElement), true);
  const compositionPrevented = await newSession.evaluate(
    (element) =>
      !element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
  );
  assert.equal(compositionPrevented, true);
  assert.equal(await page.evaluate(() => window.menuEvents.length), 2);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.menuEvents.length), 3);
  await first.press('Shift+F10');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  assert.equal(await first.evaluate((element) => element === document.activeElement), true);
  await page.locator('[data-session-id="session-a"]').click({ button: 'right' });
  const conversationMenu = page.getByRole('menu', { name: 'Conversation actions' });
  await assertContextMenuGroups(conversationMenu, [
    ['Rename', 'Unpin'],
    ['Archive', 'Delete conversation'],
  ]);
  assert.equal(
    await page
      .getByRole('menu', { name: 'Conversation actions' })
      .getByRole('menuitem', { name: 'New session', exact: true })
      .count(),
    0,
  );
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 360, height: 400 });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await second.dispatchEvent('contextmenu', { clientX: 350, clientY: 390 });
  await menu.waitFor();
  const bounds = await menu.boundingBox();
  const labelsFit = await menu
    .locator('.select-option > span')
    .evaluateAll((labels) =>
      labels.every(
        (label) =>
          label.scrollWidth <= label.clientWidth + 1 &&
          label.scrollHeight <= label.clientHeight + 1,
      ),
    );
  assert.equal(labelsFit, true, 'Project menu labels remain complete in a narrow window.');
  assert.ok(
    bounds &&
      bounds.x >= 8 &&
      bounds.y >= 8 &&
      bounds.x + bounds.width <= 352 &&
      bounds.y + bounds.height <= 392,
  );
  await mkdir('test-results/project-session-menu', { recursive: true });
  await page.screenshot({ path: 'test-results/project-session-menu/light.png' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({
    path: 'test-results/project-session-menu/dark.png',
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await page.locator('[data-session-id="session-a-latest"]').click();
  await expectOpenFolder(first);
  await page.mouse.move(300, 300);
  await page.evaluate(() => document.activeElement.blur());
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    await rail.screenshot({
      path: `test-results/project-session-menu/rail-${theme}.png`,
      animations: 'disabled',
    });
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Project folders select the latest unarchived session without creating one; New session stays explicit, with keyboard/IME, focus and narrow-layout coverage.',
  );
} finally {
  await browser.close();
}
