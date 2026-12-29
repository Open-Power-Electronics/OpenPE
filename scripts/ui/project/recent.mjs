// Isolated browser check of the real Home/menu data hook. No Electron or providers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { assertContextMenuGroups } from '../../test-support/canvas-menu.mjs';

const bundle = await build({
  stdin: {
    contents: `import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {useExampleList} from './components/home/useExampleList';
      import {homeExampleCatalog,homeExamples} from './lib/home-examples';
      import HomeProjectSection from './components/home/HomeProjectSection';
      import {switchingStageFixture} from './tests/fixtures/switching-stage';
      const listeners = new Set();
      const fixture = window.fixture = {entries:homeExamples.filter(e=>e.shortcut).map(e=>({...e,pinned:true})), initialized:false, fail:false, exampleFail:false, listeners,
        refresh:()=>listeners.forEach(listener=>listener())};
      window.openpe = {
        listExamples:async()=>{
          if(fixture.exampleFail) throw Error('Examples unavailable');
          return {entries:homeExampleCatalog.map(item=>({...item,section:item.root})),warnings:[]};
        },
        listRecent:async()=>{
          if(fixture.fail) throw Error('Recent unavailable');
          return {initialized:fixture.initialized,entries:fixture.entries,starred:fixture.starred,warnings:[]};
        },
        starProject:async(id,starred)=>{
          const stars=fixture.starred??={entries:[],examples:[]};
          if(id.startsWith('recent:')){
            stars.entries=stars.entries.filter(entry=>entry.id!==id);
            if(starred) stars.entries.unshift(fixture.entries.find(entry=>entry.id===id));
          }else{
            stars.examples=stars.examples.filter(key=>key!==id);
            if(starred) stars.examples.unshift(id);
          }
          fixture.refresh();
        },
        previewRecent:async()=>switchingStageFixture(),
        removeRecent:async id=>{fixture.initialized=true;fixture.entries=fixture.entries.filter(entry=>entry.id!==id);fixture.refresh();},
        pinRecent:async(id,pinned)=>{
          const entry=fixture.entries.find(entry=>entry.id===id.replace(/^default:/,''));
          if(id.startsWith('default:')&&!pinned) fixture.entries=fixture.entries.filter(item=>item!==entry);
          else if(entry) {entry.pinned=pinned;fixture.entries=[...fixture.entries.filter(item=>item.pinned),...fixture.entries.filter(item=>!item.pinned)];}
          fixture.refresh();
        },
        onRecentChanged:callback=>{listeners.add(callback);return()=>listeners.delete(callback);},
      };
      function Fixture(){
        const [active,setActive]=useState(true);
        const list=useExampleList(active,'home');
        fixture.setActive=setActive; fixture.list=list;
        const more = list.sections.find(section=>section.id==='reference-heading').examples;
        return <main>{list.sections.filter(section=>section.id!=='reference-heading').map(section=><div key={section.id} id={section.id}>
          <HomeProjectSection title={section.title} entries={section.examples}
            starred={section.id==='example-heading'?list.starred:undefined}
            isStarred={list.isStarred} onToggleStar={list.toggleStar}
            additional={section.id==='example-heading'?more:undefined}
            active={active} recent={section.title==='Recent'} revision={list.revision}
            onOpen={id=>{fixture.opened=id;}} onRename={id=>{fixture.rename=id;}} onError={message=>{fixture.actionError=message;}} />
          </div>)}<p role="alert">{list.error}</p></main>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<style>.select-popup { position: fixed }</style><div id="root"></div>',
    }),
  );
  await page.goto('http://localhost');
  await page.addStyleTag({ content: await readFile('app/workspace.css', 'utf8') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addStyleTag({ content: '.home-project-pages { scroll-behavior: auto }' });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await waitForAsync(page, () => window.fixture?.listeners.size === 1);
  assert.deepEqual(await page.locator('#recent-heading h3').allTextContents(), [
    'EMC Flyback',
    'Boost PFC',
  ]);
  assert.equal(
    await page.locator('#example-heading .home-example-list:not([inert]) h3').count(),
    6,
  );
  const recentToggle = page.getByRole('button', { name: 'Recent', exact: true });
  const exampleToggle = page.getByRole('button', { name: 'Examples', exact: true });
  await recentToggle.click();
  assert.equal(await recentToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#recent-heading .home-example').first().isVisible(), false);
  assert.equal(await exampleToggle.getAttribute('aria-expanded'), 'true');
  await recentToggle.focus();
  await page.keyboard.press('Enter');
  assert.equal(await recentToggle.getAttribute('aria-expanded'), 'true');
  await exampleToggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await exampleToggle.getAttribute('aria-expanded'), 'false');
  await exampleToggle.dispatchEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229 });
  await exampleToggle.dispatchEvent('keyup', { key: 'Enter', isComposing: true, keyCode: 229 });
  assert.equal(await exampleToggle.getAttribute('aria-expanded'), 'false');
  await exampleToggle.click();
  const recentStar = page.locator('#recent-heading .home-project-star').first();
  assert.equal(await recentStar.getAttribute('aria-pressed'), 'false');
  await recentStar.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await recentStar.dispatchEvent('keyup', { key: 'Enter', isComposing: true });
  assert.equal(await page.evaluate(() => window.fixture.starred), undefined);
  await recentStar.press('Space');
  await waitForAsync(page, () => window.fixture.list.isStarred('emc-flyback-demo'));
  const firstExample = page
    .locator('#example-heading .home-example-list:not([inert]) .home-project-star')
    .first();
  assert.equal(await firstExample.getAttribute('aria-pressed'), 'true');
  await firstExample.click();
  await waitForAsync(page, () => !window.fixture.list.isStarred('emc-flyback-demo'));
  assert.equal(await recentStar.getAttribute('aria-pressed'), 'false');
  assert.equal(
    await page.locator('#example-heading .home-example-list:not([inert]) h3').count(),
    6,
  );
  const next = page.getByRole('button', { name: 'Next Examples page' });
  const previous = page.getByRole('button', { name: 'Previous Examples page' });
  const titles = page.locator('#example-heading .home-example-list:not([inert]) h3');
  const original = await titles.allTextContents();
  await next.press('Space');
  await page.getByText('2 / 3', { exact: true }).waitFor();
  await next.press('Enter');
  await page.getByText('3 / 3', { exact: true }).waitFor();
  const last = await titles.last().textContent();
  await page
    .locator('#example-heading .home-example-list:not([inert]) .home-project-star')
    .last()
    .click();
  await waitForAsync(page, () => window.fixture.list.starred.length === 1);
  await previous.click();
  await page.getByText('2 / 3', { exact: true }).waitFor();
  await previous.click();
  await page.getByText('1 / 3', { exact: true }).waitFor();
  assert.equal(await titles.first().textContent(), last);
  await firstExample.press('Enter');
  await waitForAsync(page, () => window.fixture.list.starred.length === 0);
  assert.deepEqual(await titles.allTextContents(), original);
  const actions = page.getByRole('button', { name: 'Project actions', exact: true });
  assert.equal(await actions.count(), 2);
  const projectActions = actions.first();
  await projectActions.focus();
  await projectActions.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await projectActions.getAttribute('aria-expanded'), 'false');
  await projectActions.press('Enter');
  const menu = page.getByRole('menu', { name: 'Recent project actions', exact: true });
  await menu.waitFor();
  assert.equal(await projectActions.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await projectActions.evaluate((el) => document.activeElement === el), true);
  assert.equal(await projectActions.getAttribute('aria-expanded'), 'false');
  await page
    .locator('#recent-heading')
    .getByRole('button', { name: 'Open EMC Flyback example', exact: true })
    .click({ button: 'right' });
  assert.equal(
    await page.getByRole('menuitem', { name: 'Remove from Recent', exact: true }).isDisabled(),
    true,
  );
  await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
  await waitForAsync(page, () => document.querySelectorAll('#recent-heading h3').length === 1);
  await page
    .locator('#recent-heading')
    .getByRole('button', { name: 'Open Boost PFC example', exact: true })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
  await waitForAsync(page, () => document.querySelectorAll('#recent-heading h3').length === 0);
  assert.equal(
    await page.locator('#example-heading .home-example-list:not([inert]) h3').count(),
    6,
  );
  await page.evaluate(() => window.fixture.refresh());
  assert.equal(await page.locator('#recent-heading h3').count(), 0);
  await page.evaluate(() => {
    window.fixture.entries = [
      { id: 'recent:one', title: 'Personal.kicad_pro', description: 'C:/Personal.kicad_pro' },
    ];
    window.fixture.initialized = true;
    window.fixture.refresh();
  });
  await waitForAsync(
    page,
    () => document.querySelector('#recent-heading h3')?.textContent === 'Personal',
  );
  assert.equal(
    await page.locator('#recent-heading h3').count(),
    1,
    'Unpinned default does not replace real history.',
  );
  assert.equal(await page.locator('#recent-heading small').textContent(), 'C:/Personal.kicad_pro');
  assert.equal(await page.getByRole('button', { name: 'Open Personal', exact: true }).count(), 1);
  await page.evaluate(() => {
    window.fixture.exampleFail = true;
    window.fixture.refresh();
  });
  await waitForAsync(page, () => window.fixture.list.error === 'Examples unavailable');
  assert.equal(await page.locator('#recent-heading h3').textContent(), 'Personal');
  await page.evaluate(() => {
    window.fixture.fail = true;
    window.fixture.refresh();
  });
  await waitForAsync(page, () => window.fixture.list.error.includes('Recent unavailable'));
  assert.equal(
    await page.locator('#recent-heading h3').count(),
    0,
    'Failure does not fabricate a default history.',
  );
  await page.evaluate(() => {
    window.fixture.fail = false;
    window.fixture.exampleFail = false;
    window.dispatchEvent(new Event('focus'));
  });
  await waitForAsync(page, () => window.fixture.list.error === '');
  assert.equal(await page.locator('#recent-heading h3').textContent(), 'Personal');
  await page.evaluate(() => window.fixture.setActive(false));
  await waitForAsync(page, () => window.fixture.listeners.size === 0);
  await page.evaluate(() => {
    window.fixture.entries = [
      { id: 'recent:two', title: 'Latest.kicad_pcb', description: 'C:/Latest.kicad_pcb' },
    ];
    window.fixture.setActive(true);
  });
  await waitForAsync(
    page,
    () => document.querySelector('#recent-heading h3')?.textContent === 'Latest',
  );
  const card = page
    .locator('#recent-heading')
    .getByRole('button', { name: 'Open Latest', exact: true });
  await card.scrollIntoViewIfNeeded();
  await waitForAsync(page, () => document.querySelectorAll('#recent-heading svg use').length > 0);
  await card.hover();
  await projectActions.click();
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await waitForAsync(page, () => window.fixture.list.sections[0].examples[0]?.pinned === true);
  assert.equal(await page.locator('#recent-heading small').textContent(), 'C:/Latest.kicad_pcb');
  assert.equal(await card.locator('.home-example-pin').count(), 1);
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
  await waitForAsync(page, () => window.fixture.list.sections[0].examples[0]?.pinned === false);
  assert.equal(await page.locator('#recent-heading small').textContent(), 'C:/Latest.kicad_pcb');
  assert.equal(await card.locator('.home-example-pin').count(), 0);
  await card.focus();
  await page.keyboard.press('Shift+F10');
  await menu.waitFor();
  await assertContextMenuGroups(menu, [['Pin', 'Rename'], ['Remove from Recent']]);
  await menu.dispatchEvent('keydown', { key: 'Escape', isComposing: true, keyCode: 229 });
  assert.equal(await menu.isVisible(), true, 'IME cannot dismiss or activate the menu.');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  assert.equal(await page.evaluate(() => window.fixture.rename), 'recent:two');
  await recentStar.click();
  await waitForAsync(
    page,
    () =>
      document.querySelector('#example-heading .home-example-list:not([inert]) h3')?.textContent ===
      'Latest',
  );
  assert.equal(await page.evaluate(() => window.fixture.opened), undefined);
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from Recent', exact: true }).click();
  await waitForAsync(page, () => document.querySelectorAll('#recent-heading h3').length === 0);
  await page.locator('#example-heading .home-example').first().click();
  assert.equal(await page.evaluate(() => window.fixture.opened), 'recent:two');
  await page.evaluate(() => {
    window.fixture.entries = Array.from({ length: 5 }, (_, index) => ({
      id: 'recent:' + index,
      title: 'Project ' + index,
      description: 'File ' + index,
    }));
    window.fixture.refresh();
  });
  const forward = page.getByRole('button', { name: 'Next Recent page', exact: true });
  await forward.waitFor();
  const recentTitles = page.locator('#recent-heading .home-example-list:not([inert]) h3');
  assert.equal(await recentTitles.count(), 3);
  await forward.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.equal(await recentTitles.count(), 3);
  await forward.press('Enter');
  await page.getByText('2 / 2', { exact: true }).waitFor();
  assert.deepEqual(await recentTitles.allTextContents(), ['Project 3', 'Project 4']);
  await page.locator('#recent-heading .home-project-pages').evaluate((node) => node.scrollTo(0, 0));
  await page.getByText('1 / 2', { exact: true }).waitFor();
  assert.equal(await recentTitles.count(), 3);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: stored pins for EMC Flyback and Boost PFC, Pin/Unpin, protected removal, live refresh, keyboard/IME, independent discovery failures and retry.',
  );
} finally {
  await browser.close();
}
