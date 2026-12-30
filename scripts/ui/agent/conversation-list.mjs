// Real workspace and rail. Projects, recovery and settings stay in memory, and a
// controlled clock drives the pointer delays. No Electron, provider or project file.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { buildRendererFixture } from '../../test-support/renderer.mjs';
import sharp from 'sharp';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { assertContextMenuGroups } from '../../test-support/canvas-menu.mjs';
import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const { parseProject, serializeProject } = await tsImport(
  '../../../lib/project/model.ts',
  import.meta.url,
);
const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);
const { defaultAppearance, defaultLayoutPreferences } = await tsImport(
  '../../../lib/appearance.ts',
  import.meta.url,
);
const shots = process.env.OPENPE_SCREENSHOT_DIR || (await createCheckOutput(import.meta.url));
const longName = 'Isolation clearance between the primary and secondary copper areas';
const messages = [
  { id: 'question', role: 'user', text: 'Can we move J2 closer to L1?' },
  {
    id: 'answer',
    role: 'assistant',
    provider: 'codex',
    outcome: 'completed',
    text: 'Yes, by 4 mm. The area below L1 stays free for the bring-up probe.',
  },
];
const conversations = (names) =>
  Object.entries(names).map(([id, name]) => ({ id, name, messages: [], draft: '' }));
const tracker = conversations({
  thermal: 'Check the thermal budget',
  bom: 'BOM for the first batch',
  notes: 'Old notes',
  startup: 'SEPIC start-up',
  ripple: 'C1 ripple current',
  move: 'Move J2 closer to L1',
});
Object.assign(tracker[1], { pinned: true });
Object.assign(tracker[2], { archived: true });
Object.assign(tracker[5], { messages });
const motor = conversations(
  Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`motor-${i}`, `Gate drive test ${i}`])),
);
Object.assign(motor[7], { pinned: true });
const projects = [
  ['modem-tracker', tracker, 'move'],
  ['bench-charger', conversations({ isolation: longName, snubber: 'Snubber values' }), 'snubber'],
  ['motor-drive', motor, 'motor-4'],
].map(([title, sessions, activeSessionId], index) => {
  const source = JSON.parse(formatTestProjectSource());
  source.project.id = crypto.randomUUID();
  source.project.name = title;
  source.schematic.id = crypto.randomUUID();
  return {
    title,
    document: {
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      source: serializeProject(parseProject(JSON.stringify(source))),
      sourceDraft: null,
      dirty: false,
      filename: `${title}.kicad_pro`,
      sessions,
      activeSessionId,
    },
  };
});
const [modem, charger, drive] = projects;
const mountRenderer = await buildRendererFixture({
  entry: `import React from 'react';import{createRoot}from'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      import{captureAgentPresentation}from'./context/agent-presentation';
      window.captureAgentPresentation=captureAgentPresentation;
      createRoot(document.getElementById('root')).render(<React.StrictMode><Workspace/></React.StrictMode>);`,
  browserExamples: true,
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});

async function mount(documents) {
  const page = await browser.newPage({
    viewport: { width: 1480, height: 920 },
    deviceScaleFactor: 2,
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const host = {
    errors: [],
    settings: { followUpMode: 'steer' },
    theme: 'light',
    state: {
      version: 2,
      documents,
      activeDocumentId: documents[0]?.id ?? null,
      ...defaultAgentPreferences,
    },
  };
  page.on('pageerror', (error) => host.errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: true,
      titleBarInset: true,
      connection: async () => ({ base: location.origin, token: 'fixture' }),
      newFile: async () => crypto.randomUUID(),
      releaseFile: async () => {},
      setDirty: async () => {},
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      onCloseRequested: () => () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      agentNotificationStatus: async () => 'unknown',
      onAgentNotification: () => () => {},
      setPresentedAgentSession: async () => {},
      writeWorkspaceRecovery: async (body) => {
        await fetch('/api/state', { method: 'POST', body: body ?? 'null' });
      },
    };
    // Replies stay open until the workbench stops them.
    const send = window.fetch;
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname !== '/api/chat') return send(url, options);
      const body = new ReadableStream({
        start(stream) {
          options.signal.addEventListener('abort', () => stream.error(options.signal.reason));
        },
      });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  const api = {
    state: () => host.state,
    'agent-settings': () => host.settings,
    appearance: () => ({ ...defaultAppearance, theme: host.theme }),
    'layout-preferences': () => defaultLayoutPreferences,
    agents: () => [{ id: 'codex', available: true, supportsEffort: true }],
    models: () => ({
      models: [{ id: 'fixture', label: 'Fixture', efforts: ['low', 'medium'] }],
      defaultModel: 'fixture',
    }),
    'workbench-plugins': bundledWorkbenchCatalog,
    plugins: () => ({ plugins: [], marketplaces: [] }),
  };
  await page.route('http://localhost/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const name = pathname.replace('/api/', '');
    if (route.request().method() === 'POST') {
      if (name === 'agent-settings') host.settings = route.request().postDataJSON();
      if (name === 'state') host.state = route.request().postDataJSON() ?? host.state;
    }
    if (name === 'agent-settings' && host.unreadable)
      return route.fulfill({ status: 500, json: { error: 'Unreadable settings.' } });
    if (api[name]) return route.fulfill({ json: api[name]() });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname))
      return route.fulfill({
        contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.clock.install();
  /** Start the application, or restart it on the retained settings and recovery. */
  host.start = async () => {
    await page.clock.resume().catch(() => {});
    await page.goto('http://localhost');
    await mountRenderer(page);
    await page
      .locator(documents.length ? '.nav-rail:visible .project-navigation' : '.home-composer')
      .first()
      .waitFor();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 2000));
    await wait(100);
  };
  // Timers run in short steps. Real tasks in between let React commit and set the next ones.
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((done) => {
          const { port1, port2 } = new MessageChannel();
          let turns = 4;
          port1.onmessage = () => (--turns ? port2.postMessage(0) : done());
          port2.postMessage(0);
        }),
    );
  const wait = async (time) => {
    for (let left = time; left > 0; left -= 50) {
      await page.clock.runFor(Math.min(left, 50));
      await settle();
    }
  };
  await host.start();
  return { page, host, wait };
}

const { page, host, wait } = await mount(projects.map((project) => project.document));
try {
  await mkdir(shots, { recursive: true });
  const rail = page.locator('.project-navigation:visible');
  const folder = ({ document }) =>
    rail.locator(`[data-project-id="${document.id}"] .project-folder`);
  const ring = (id) => rail.locator(`.project-session[data-session-id="${id}"]`);
  const name = page.locator('.dock-name-popup[data-visible="true"]');
  const popup = page.locator('.conversation-popup');
  const column = page.locator('.conversation-column');
  const row = (list, id) => list.locator(`[data-conversation-id="${id}"]`);
  const titles = (list) => list.locator('.conversation-row[data-conversation-id]').allInnerTexts();
  const pin = (list, label) => list.getByRole('button', { name: label, exact: true });
  const project = page.locator('.header-project-title:visible');
  const heading = page.locator('.chat-panel:visible .session-title');
  const composer = page.locator('.chat-panel:visible .composer textarea');
  const menu = page.getByRole('menu');
  const box = (locator) => locator.evaluate((node) => node.getBoundingClientRect().toJSON());
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const away = () => page.mouse.move(900, 600);
  const point = async (locator) => {
    const { x, y, width, height } = await box(locator);
    await page.mouse.move(x + width / 2, y + height / 2);
  };
  const open = async (target) => {
    await point(folder(target));
    await wait(420);
    assert.equal(await popup.count(), 1, `A rest on ${target.title} opens its list.`);
    assert.equal(await popup.getByRole('heading').innerText(), target.title);
  };
  const leave = async () => {
    await away();
    await wait(300);
    assert.equal(await popup.count(), 0);
  };
  const showFromMenu = async (target) => {
    await folder(target).getByRole('button').focus();
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Show conversations', exact: true }).press('Enter');
    await wait(50);
  };
  const motion = (list) =>
    list.evaluate((node) => ({
      entrance: /[1-9]/.test(getComputedStyle(node).transitionDuration),
      transitions: Array.from(node.querySelectorAll('*')).some((part) =>
        /[1-9]/.test(getComputedStyle(part).transitionDuration),
      ),
    }));
  // A capture waits for the next frame, including its resize observers.
  const painted = () => page.screenshot({ clip: { x: 0, y: 0, width: 1, height: 1 } });
  const size = async (width, height) => {
    await page.setViewportSize({ width, height });
    await painted();
  };
  // Composing keys, with and without the native flag.
  const compose = async (locator, key) => {
    for (const init of [
      { key, isComposing: true },
      { key, keyCode: 229 },
    ])
      for (const type of ['keydown', 'keyup'])
        await locator.dispatchEvent(type, { ...init, bubbles: true, cancelable: true });
    await wait(50);
  };

  const checkActions = async (navigation, content) => {
    const surface = page.locator(content);
    const before = await box(surface);
    for (const label of [
      'Home',
      'New project',
      'Open project',
      'Plugins',
      'Choose agent',
      'Settings',
    ]) {
      const action = navigation.locator(`button[aria-label="${label}"]`);
      await point(action);
      await wait(150);
      assert.ok(!(await action.getAttribute('title')));
      assert.equal(await name.innerText(), label);
      assert.equal((await box(navigation)).width, 44);
      assert.deepEqual(await box(surface), before);
    }
    await away();
    await wait(400);
    assert.equal(await name.count(), 0);
  };
  const checkFolder = async (target) => {
    await point(folder(target));
    await wait(340);
    assert.equal(await name.count(), 0);
    assert.equal(await popup.count(), 0);
    await wait(80);
    assert.equal(await popup.getByRole('heading').innerText(), target.title);
    assert.equal(await popup.locator('.conversation-list-new, hr').count(), 0);
    assert.equal(await name.count(), 0);
  };
  // The popup and the pinned column in both themes.
  for (const theme of ['dark', 'light']) {
    host.theme = theme;
    await host.start();
    await open(modem);
    await page.screenshot({ path: `${shots}/list-popup-${theme}.png`, animations: 'disabled' });
    await pin(popup, 'Pin list').click();
    await away();
    await wait(50);
    await page.screenshot({ path: `${shots}/list-pinned-${theme}.png`, animations: 'disabled' });
    await pin(column, 'Unpin list').click();
  }

  await checkActions(page.locator('.nav-rail:visible'), '.workspace > .editor:visible');
  // Passing over folders never opens a preliminary name or a list.
  await page.evaluate(() => {
    window.listsOpened = 0;
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (node.nodeType === 1 && node.matches('.conversation-popup')) window.listsOpened++;
    }).observe(document.body, { childList: true });
  });
  await composer.fill('Keep this draft');
  for (const target of [...projects, ...projects.toReversed()]) {
    await point(folder(target));
    await wait(150);
    assert.equal(await name.count(), 0);
  }
  await away();
  await wait(1000);
  assert.equal(await page.evaluate(() => window.listsOpened), 0);

  // One popup contains both the project name and rows without taking focus.
  await checkFolder(modem);
  assert.equal(await focused(composer), true);
  assert.deepEqual(await motion(popup), { entrance: true, transitions: true });
  assert.deepEqual(await popup.locator('button').allInnerTexts(), [
    '',
    'BOM for the first batch',
    'Move J2 closer to L1',
    'C1 ripple current',
    'SEPIC start-up',
    'Check the thermal budget',
  ]);
  assert.equal(await pin(popup, 'Pin list').count(), 1);
  // The gap to the list is covered. Leaving both closes it.
  const [railBox, folderBox, popupBox] = [
    await box(page.locator('.nav-rail:visible')),
    await box(folder(modem)),
    await box(popup),
  ];
  assert.ok(popupBox.left > folderBox.right);
  await page.mouse.move((folderBox.right + popupBox.left) / 2, folderBox.top + 10);
  await wait(200);
  assert.equal(await popup.count(), 1);
  await point(row(popup, 'ripple'));
  await wait(2000);
  assert.equal(await popup.count(), 1);
  await away();
  await wait(200);
  assert.equal(await popup.count(), 1);
  await wait(80);
  assert.equal(await popup.count(), 0);
  // Another folder replaces an open list. Rings wait for it to close.
  await open(modem);
  await point(folder(charger));
  await wait(300);
  assert.equal(await popup.count(), 1);
  assert.equal(await popup.getByRole('heading').innerText(), 'bench-charger');
  await point(ring('ripple'));
  await wait(150);
  assert.equal(await name.count(), 0);
  await wait(300);
  assert.equal(await popup.count(), 0);
  assert.equal(await name.innerText(), 'C1 ripple current');
  // Sweeping on from an open list closes it without flashing folder names.
  await open(modem);
  const opened = await page.evaluate(() => window.listsOpened);
  for (const target of [charger, drive, charger]) {
    await point(folder(target));
    await wait(120);
  }
  await wait(50);
  assert.equal(await popup.count(), 0);
  assert.equal(await name.count(), 0);
  await away();
  await wait(1000);
  assert.equal(await page.evaluate(() => window.listsOpened), opened);
  // Clicking a folder keeps its behavior and never leaves a list behind.
  await point(folder(charger));
  await page.mouse.down();
  await page.mouse.up();
  await wait(1000);
  assert.equal(await project.innerText(), 'bench-charger');
  assert.equal(await popup.count(), 0);

  // Rows repeat the rings: order, names, current and pinned marks.
  const marks = (locator) =>
    locator.evaluateAll((nodes) =>
      nodes.map((node) => {
        const dot = node.querySelector('.project-session-dot');
        const style = getComputedStyle(dot);
        return {
          id: node.dataset.sessionId ?? node.dataset.conversationId,
          name: node.getAttribute('aria-label') ?? node.textContent,
          current: node.getAttribute('aria-current'),
          description: node.getAttribute('aria-description'),
          mark: [style.color, style.backgroundColor, style.outlineStyle, dot.offsetWidth],
        };
      }),
    );
  await ring('move').click();
  await wait(50);
  for (const target of projects) {
    await open(target);
    const rings = await marks(
      rail.locator(`[data-project-id="${target.document.id}"] .project-session`),
    );
    assert.equal(rings.length, target.document.sessions.filter((item) => !item.archived).length);
    assert.deepEqual(await marks(popup.locator('[data-conversation-id]')), rings);
    await leave();
  }

  // A row does what its ring does, across projects and with a collapsed conversation.
  const state = async () => ({
    project: await project.innerText(),
    conversation: await heading.innerText(),
    current: await rail.locator('[aria-current="true"]').getAttribute('data-session-id'),
  });
  const toggle = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
  await toggle.click();
  assert.equal(await heading.count(), 0);
  await ring('isolation').click();
  await wait(50);
  const byRing = await state();
  assert.deepEqual(byRing, {
    project: 'bench-charger',
    conversation: longName,
    current: 'isolation',
  });
  await ring('move').click();
  await wait(50);
  await toggle.click();
  await open(charger);
  await row(popup, 'isolation').click();
  await wait(1000);
  assert.deepEqual(await state(), byRing);
  assert.equal(await popup.count(), 0);
  await open(charger);
  await row(popup, 'snubber').click();
  await wait(50);
  assert.equal(await heading.innerText(), 'Snubber values');
  await ring('move').click();
  await wait(50);

  // The row menu is the ring menu, with the same effect on both.
  const actions = [
    ['Rename', 'Pin'],
    ['Archive', 'Delete conversation'],
  ];
  await ring('ripple').click({ button: 'right' });
  await assertContextMenuGroups(menu, actions);
  await page.keyboard.press('Escape');
  await open(modem);
  await row(popup, 'ripple').click({ button: 'right' });
  assert.equal(await menu.getAttribute('aria-label'), 'Conversation actions');
  await assertContextMenuGroups(menu, actions);
  await wait(1000);
  assert.equal(await popup.count(), 1, 'The list stays behind its own menu.');
  await menu.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await wait(50);
  assert.equal(await ring('ripple').getAttribute('data-pinned'), 'true');
  await wait(300);
  await open(modem);
  assert.deepEqual((await titles(popup)).slice(0, 2), [
    'C1 ripple current',
    'BOM for the first batch',
  ]);
  await row(popup, 'ripple').click({ button: 'right' });
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  assert.equal(await focused(ring('ripple')), true);
  await row(popup, 'ripple').click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename conversation', exact: true });
  assert.equal(await popup.count(), 0, 'The dialog replaces the list.');
  await rename.getByRole('textbox').fill('C1 heating');
  await rename.getByRole('textbox').press('Enter');
  await rename.waitFor({ state: 'detached' });
  await wait(50);
  assert.equal(await ring('ripple').getAttribute('aria-label'), 'C1 heating');

  // The folder menu still creates or reuses a session in the chosen project.
  await folder(charger).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'New session', exact: true }).click();
  await wait(50);
  assert.equal(await popup.count(), 0);
  assert.equal(await project.innerText(), 'bench-charger');
  assert.equal(await heading.innerText(), 'Snubber values', 'An unused conversation is reused.');
  await ring('move').click();
  await wait(50);

  // The project menu opens the list with focus. It then ignores the pointer.
  await showFromMenu(modem);
  assert.equal(await focused(row(popup, 'move')), true);
  await point(folder(charger));
  await wait(1000);
  assert.equal(await popup.getByRole('heading').innerText(), 'modem-tracker');
  await away();
  await wait(1000);
  assert.equal(await popup.count(), 1);
  const walk = async (key, id) => {
    await page.keyboard.press(key);
    assert.equal(await focused(row(popup, id)), true, `${key} reaches ${id}.`);
  };
  await walk('ArrowDown', 'startup');
  await walk('ArrowUp', 'move');
  await page.keyboard.press('Home');
  assert.equal(await focused(pin(popup, 'Pin list')), true);
  await walk('ArrowUp', 'thermal');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(pin(popup, 'Pin list')), true);
  await walk('End', 'thermal');
  // Composition moves nothing, activates nothing and keeps the list open.
  for (const key of ['ArrowDown', 'Home', 'Enter', ' ', 'Escape', 'Tab', 'ContextMenu'])
    await compose(row(popup, 'thermal'), key);
  assert.equal(await focused(row(popup, 'thermal')), true);
  assert.equal(await menu.count(), 0);
  assert.equal(await heading.innerText(), 'Move J2 closer to L1');
  // The action menu closes first and returns to the row.
  await page.keyboard.press('Shift+F10');
  await assertContextMenuGroups(menu, actions);
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  assert.equal(await focused(row(popup, 'thermal')), true);
  for (const key of ['Escape', 'Tab']) {
    await page.keyboard.press(key);
    await wait(50);
    assert.equal(await popup.count(), 0);
    assert.equal(await focused(folder(modem).getByRole('button')), true);
    await showFromMenu(modem);
  }
  // Removing the focused row leaves focus on a neighbour, so the list stays usable.
  await walk('ArrowDown', 'startup');
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Archive', exact: true }).press('Enter');
  await wait(50);
  assert.equal(await ring('startup').count(), 0);
  assert.equal(await focused(row(popup, 'thermal')), true);
  await page.keyboard.press('Enter');
  await wait(50);
  assert.equal(await popup.count(), 0);
  assert.equal(await heading.innerText(), 'Check the thermal budget');
  assert.equal(await focused(ring('thermal')), true);
  // A dialog above the list owns Escape.
  await showFromMenu(charger);
  await page.keyboard.press('ControlOrMeta+,');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'detached' });
  assert.equal(await popup.count(), 1);
  await page.keyboard.press('Enter');
  await wait(50);
  assert.equal(await project.innerText(), 'bench-charger');
  assert.equal(await focused(ring('snubber')), true);
  await ring('move').click();
  await wait(50);

  // Escape closes a list opened by the pointer. Only the next one stops the reply.
  await ring('bom').click();
  await wait(50);
  await composer.fill('List the connectors');
  await composer.press('Enter');
  await wait(200);
  const stop = page.getByRole('button', { name: 'Stop generation', exact: true });
  const followUp = page.getByRole('button', { name: /^(Queue message|Steer current run)$/ });
  assert.equal(await stop.count(), 1);
  await composer.fill('Unsent follow-up');
  await open(modem);
  await compose(composer, 'Escape');
  assert.equal(await popup.count(), 1);
  await page.keyboard.press('Escape');
  await wait(1000);
  assert.equal(await popup.count(), 0);
  assert.equal(await stop.count(), 0);
  assert.equal(await followUp.count(), 1);
  assert.equal(await focused(composer), true);
  assert.equal(await composer.inputValue(), 'Unsent follow-up');
  await page.keyboard.press('Escape');
  await wait(200);
  assert.equal(await followUp.count(), 0);
  assert.equal(await composer.inputValue(), 'Unsent follow-up');
  await ring('move').click();
  await wait(50);

  // Thirty conversations scroll inside the window and start at the current one.
  await size(1480, 740);
  await ring('motor-4').click();
  await wait(50);
  const bounded = async (list) => {
    const frame = await box(list);
    assert.ok(frame.top >= 30 && frame.bottom <= 740, 'The list stays inside the window.');
    const scroll = list.locator('.conversation-list-rows');
    assert.ok(await scroll.evaluate((node) => node.scrollHeight > node.clientHeight));
    const area = await box(scroll);
    const current = await box(row(list, 'motor-4'));
    assert.ok(current.top >= area.top - 1 && current.bottom <= area.bottom + 1);
    if (list === column) {
      const fresh = await box(column.getByRole('button', { name: 'New session', exact: true }));
      assert.ok(fresh.top >= area.bottom && fresh.bottom <= frame.bottom);
    } else {
      assert.ok(frame.bottom - area.bottom <= 10, 'Popup rows use the space below the header.');
    }
  };
  await open(drive);
  await bounded(popup);
  await row(popup, 'motor-4').click({ button: 'right' });
  await popup.locator('.conversation-list-rows').evaluate((node) => node.scrollTo(0, 0));
  await painted();
  await wait(50);
  assert.equal(await menu.count(), 0, 'Scrolling the rows closes the menu of a moved row.');
  assert.equal(await popup.count(), 1, 'Scrolling the rows keeps the list open.');
  await point(folder(charger));
  await wait(300);
  const long = row(popup, 'isolation').locator('.conversation-row-name');
  assert.equal(
    await long.evaluate(
      (node) =>
        node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis',
    ),
    true,
  );
  assert.equal(await long.getAttribute('title'), longName);
  assert.equal(await popup.getByRole('button', { name: longName, exact: true }).count(), 1);
  await leave();
  await size(1480, 920);
  await ring('move').click();
  await wait(50);

  // Pinning turns the popup into a column between the rail and the conversation.
  const workspace = page.locator('.workspace:visible');
  const layout = async () => {
    await painted();
    const part = (selector) => workspace.locator(selector);
    const frame = async (locator) => ((await locator.count()) ? box(locator) : null);
    return {
      rail: await box(part('.nav-rail')),
      column: await frame(column),
      chat: await frame(part('.chat-panel:visible')),
      editor: await box(part('.editor')),
    };
  };
  const near = (a, b) => Math.abs(a - b) < 1;
  const minimums = ({ rail, chat, editor }) => {
    assert.equal(rail.width, railBox.width);
    if (chat) assert.ok(chat.width >= 327.5, `Conversation is ${chat.width} px.`);
    assert.ok(editor.width >= 559.5, `Editor is ${editor.width} px.`);
  };
  const before = await layout();
  await composer.focus();
  await open(modem);
  await pin(popup, 'Pin list').click();
  await wait(1000);
  assert.equal(await popup.count(), 0);
  assert.deepEqual(
    await titles(column),
    await rail
      .locator(`[data-project-id="${modem.document.id}"] .project-session`)
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
  );
  assert.equal(await focused(composer), true);
  assert.equal(await composer.inputValue(), 'Keep this draft');
  const docked = await layout();
  minimums(docked);
  assert.ok(near(docked.column.left, docked.rail.right));
  assert.ok(near(docked.chat.left, docked.column.right));
  assert.ok(Math.abs(docked.column.width - 224) <= 8);
  assert.ok(docked.chat.width < before.chat.width && docked.editor.width < before.editor.width);
  assert.deepEqual(host.settings, { followUpMode: 'steer', conversationListPinned: true });

  // The column shares the rail's surface, including the translucent sidebar setting.
  for (const translucent of ['true', 'false'])
    assert.equal(
      await page.evaluate((value) => {
        document.documentElement.dataset.translucentSidebar = value;
        const paint = (node) => getComputedStyle(node).backgroundColor;
        const list = document.querySelector('.conversation-column');
        return (
          paint(list.closest('.conversation-dock')) === paint(document.querySelector('.nav-rail'))
        );
      }, translucent),
      true,
    );

  // Agent context names only the current project's conversations, once each, from their rings.
  await open(charger);
  const seen = await page.evaluate(() => window.captureAgentPresentation());
  for (const [text, count] of [
    ['C1 heating', 1],
    ['Snubber values', 0],
  ]) {
    assert.ok(!seen.text.includes(text));
    assert.equal(seen.controls.filter(({ label }) => label === text).length, count, text);
  }
  // While pinned, the current folder shows its name and the others keep their lists.
  await point(folder(modem));
  await wait(1000);
  assert.equal(await popup.count(), 0);
  assert.equal(await name.innerText(), 'modem-tracker');
  await open(charger);
  assert.equal(await pin(popup, 'Unpin list').count(), 1);
  await leave();

  // Each project mounts its own workbench. Every commit holds one matching column, and
  // every painted frame shows the column and conversation header of one project or the other.
  await page.evaluate(() => {
    window.mismatches = [];
    window.columns = new MutationObserver(() => {
      const lists = document.querySelectorAll('.conversation-column');
      const title = document.querySelector('.header-project-title')?.textContent;
      const shown = Array.from(lists, (list) => list.querySelector('h2').textContent);
      if (shown.length !== 1 || shown[0] !== title) window.mismatches.push([title, ...shown]);
    });
    window.columns.observe(document.body, { childList: true, subtree: true });
  });
  const session = await page.context().newCDPSession(page);
  const record = async (action) => {
    const frames = [];
    const receive = ({ data, sessionId }) => {
      frames.push(Buffer.from(data, 'base64'));
      session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    };
    session.on('Page.screencastFrame', receive);
    await session.send('Page.startScreencast', { format: 'png' });
    while (!frames.length) await page.waitForTimeout(20);
    await action();
    await page.waitForTimeout(300);
    await session.send('Page.stopScreencast');
    session.off('Page.screencastFrame', receive);
    const areas = [
      [docked.column.left, docked.column.top, docked.column.width, docked.column.height],
      [docked.chat.left, docked.chat.top, docked.editor.left + 4 - docked.chat.left, 44],
    ];
    return Promise.all(
      frames.map(async (frame) => {
        const scale = (await sharp(frame).metadata()).width / 1480;
        const parts = areas.map((area) => {
          const [left, top, width, height] = area.map((value) => Math.round(value * scale));
          return sharp(frame).extract({ left, top, width, height }).removeAlpha().raw().toBuffer();
        });
        return Buffer.concat(await Promise.all(parts));
      }),
    );
  };
  const same = (a, b) => {
    let changed = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 24) changed++;
    return changed < a.length / 2000;
  };
  for (const [id, target] of [
    ['snubber', charger],
    ['motor-4', drive],
    ['move', modem],
    ['isolation', charger],
    ['move', modem],
  ]) {
    const frames = await record(async () => {
      await ring(id).click();
      await column.getByRole('heading', { name: target.title, exact: true }).waitFor();
    });
    const [first, last] = [frames[0], frames.at(-1)];
    assert.equal(same(first, last), false, 'The two projects look different.');
    assert.ok(
      frames.every((frame) => same(frame, first) || same(frame, last)),
      `No in-between frame appears on the way to ${target.title}.`,
    );
    await wait(50);
    assert.equal(await column.getByRole('heading').innerText(), target.title);
    const next = await layout();
    for (const part of ['rail', 'column', 'chat', 'editor'])
      assert.deepEqual(next[part], docked[part], `${target.title} keeps the ${part} in place.`);
  }
  assert.deepEqual(
    await page.evaluate(() => {
      window.columns.disconnect();
      return window.mismatches;
    }),
    [],
  );
  // The hidden workbench does not answer the pointer, then or after it returns.
  await folder(charger).evaluate((node) => (window.retired = node));
  await ring('snubber').click();
  await wait(50);
  assert.equal(await page.evaluate(() => window.retired.isConnected), false);
  await page.evaluate(() => {
    for (const type of ['pointerover', 'pointermove'])
      window.retired.dispatchEvent(new PointerEvent(type, { bubbles: true }));
  });
  await wait(1000);
  assert.equal(await popup.count(), 0);
  await ring('move').click();
  await away();
  await wait(1000);
  assert.equal(await popup.count(), 0);

  // The column works by pointer and keyboard and stays put.
  await row(column, 'bom').click();
  await wait(50);
  assert.equal(await heading.innerText(), 'BOM for the first batch');
  await showFromMenu(modem);
  assert.equal(await popup.count(), 0);
  assert.equal(await focused(row(column, 'bom')), true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(row(column, 'move')), true);
  for (const key of ['ArrowDown', 'Enter', ' ', 'ContextMenu'])
    await compose(row(column, 'move'), key);
  assert.equal(await focused(row(column, 'move')), true);
  assert.equal(await heading.innerText(), 'BOM for the first batch');
  await page.keyboard.press('Shift+F10');
  await assertContextMenuGroups(menu, actions);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await wait(50);
  assert.equal(await heading.innerText(), 'Move J2 closer to L1');
  assert.equal(await focused(row(column, 'move')), true);
  // Tab passes from the rail through one stop per part, entering at the current row.
  await page
    .locator('.nav-rail:visible')
    .getByRole('button', { name: 'Settings', exact: true })
    .focus();
  for (const stop of [
    pin(column, 'Unpin list'),
    row(column, 'move'),
    column.getByRole('button', { name: 'New session', exact: true }),
  ]) {
    await page.keyboard.press('Tab');
    assert.equal(await focused(stop), true);
  }

  // Dragging the divider and resizing the window respect both minimum widths.
  const divider = workspace.getByRole('separator', { name: 'Resize conversation and schematic' });
  const drag = async (x) => {
    await point(divider);
    await page.mouse.down();
    await page.mouse.move(x, 500, { steps: 4 });
    await page.mouse.up();
    await wait(50);
    const next = await layout();
    minimums(next);
    assert.deepEqual(next.column, docked.column);
    return next;
  };
  assert.ok(near((await drag(1400)).editor.width, 560));
  assert.ok(near((await drag(300)).chat.width, 328));
  await divider.dblclick();
  const resize = async (width) => {
    await size(width, 740);
    await wait(50);
    const next = await layout();
    minimums(next);
    return next;
  };
  assert.deepEqual((await resize(1480)).chat.width, docked.chat.width);
  const tight = await resize(1176);
  assert.ok(tight.column && near(tight.chat.width, 328) && near(tight.editor.width, 560));
  for (const width of [1175, 1100]) {
    const narrow = await resize(width);
    assert.equal(narrow.column, null, `The list does not fit ${width} px.`);
    assert.ok(near(narrow.chat.left, narrow.rail.right));
  }
  await open(modem);
  assert.equal(await pin(popup, 'Unpin list').count(), 1, 'It falls back to the popup.');
  await leave();
  // Collapsing the conversation gives its width to the editor, at any window size.
  await toggle.click();
  assert.equal((await resize(1100)).column, null);
  const collapsed = await resize(1480);
  assert.equal(collapsed.chat, null);
  assert.equal(collapsed.column.width, docked.column.width);
  assert.ok(near(collapsed.editor.left, collapsed.column.right));
  await row(column, 'move').click();
  await wait(50);
  assert.deepEqual((await layout()).chat.width, docked.chat.width);
  await size(1480, 740);
  await ring('motor-4').click();
  await wait(50);
  await bounded(column);
  await size(1480, 920);

  // Other settings keep the pin, and a restart remembers it.
  await page.keyboard.press('ControlOrMeta+,');
  await settings.getByRole('tab', { name: 'Agents', exact: true }).click();
  const notifications = settings.getByRole('switch', { name: 'Agent notifications', exact: true });
  for (const enabled of [true, false]) {
    await notifications.click();
    await wait(50);
    assert.deepEqual(host.settings, {
      followUpMode: 'steer',
      ...(enabled && { turnNotifications: true }),
      conversationListPinned: true,
    });
  }
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'detached' });
  await wait(1000);
  await host.start();
  await column.waitFor();
  assert.equal(await column.getByRole('heading').innerText(), await project.innerText());

  // Home and Plugins list the same projects. The column belongs to the editor.
  await page
    .locator('.nav-rail:visible')
    .getByRole('button', { name: 'Home', exact: true })
    .click();
  const home = page.getByRole('navigation', { name: 'Home navigation', exact: true });
  await home.waitFor();
  assert.equal(await column.count(), 0);
  assert.equal(await rail.locator('.project-session').count(), 0);
  await checkActions(home, '.home-surface:visible');
  const chooseAgent = home.getByRole('combobox', { name: 'Choose agent' });
  await home.getByRole('button', { name: 'Settings', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await wait(150);
  assert.equal(await focused(chooseAgent), true);
  assert.equal(await name.innerText(), 'Choose agent');
  await page.keyboard.press('Enter');
  assert.equal(await chooseAgent.getAttribute('aria-expanded'), 'true');
  assert.equal(await name.count(), 0);
  await page.keyboard.press('Escape');
  await checkFolder(modem);
  assert.equal((await box(home)).width, 44);
  assert.equal(await popup.locator('[aria-current]').count(), 0);
  await row(popup, 'bom').click({ button: 'right' });
  await assertContextMenuGroups(menu, [
    ['Rename', 'Unpin'],
    ['Archive', 'Delete conversation'],
  ]);
  await page.keyboard.press('Escape');
  await showFromMenu(charger);
  assert.equal(await focused(row(popup, 'snubber')), true);
  await page.keyboard.press('Escape');
  await open(modem);
  await row(popup, 'bom').click();
  await wait(50);
  assert.deepEqual(await state(), {
    project: 'modem-tracker',
    conversation: 'BOM for the first batch',
    current: 'bom',
  });
  assert.equal(await column.count(), 1);
  await page.locator('.nav-rail:visible').getByRole('button', { name: 'Plugins' }).click();
  const plugins = page.getByRole('navigation', { name: 'Plugin page navigation', exact: true });
  await plugins.waitFor();
  assert.equal(await column.count(), 0);
  await checkActions(plugins, '.plugins-page:visible');
  await checkFolder(charger);
  await row(popup, 'isolation').click();
  await wait(50);
  assert.equal(await heading.innerText(), longName);

  // Unpinning in one project unpins every project and returns keyboard focus.
  await pin(column, 'Unpin list').focus();
  await page.keyboard.press('Enter');
  await wait(50);
  assert.equal(await column.count(), 0);
  assert.equal(await focused(folder(charger).getByRole('button')), true);
  assert.deepEqual(host.settings, { followUpMode: 'steer' });
  await ring('move').click();
  await wait(50);
  assert.equal(await column.count(), 0);
  assert.deepEqual((await layout()).chat.width, before.chat.width);
  await showFromMenu(modem);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await wait(50);
  assert.equal(await popup.count(), 0);
  assert.equal(await focused(pin(column, 'Unpin list')), true);

  // Settings that could not be read keep their file. The pin lasts for the session.
  host.settings = { followUpMode: 'steer', turnNotifications: true };
  host.unreadable = true;
  await host.start();
  await open(modem);
  await pin(popup, 'Pin list').click();
  await wait(50);
  assert.equal(await column.count(), 1);
  assert.deepEqual(host.settings, { followUpMode: 'steer', turnNotifications: true });
  host.unreadable = false;

  // Reduced motion opens the list without a transition.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(charger);
  assert.deepEqual(await motion(popup), { entrance: false, transitions: false });
  await leave();
  assert.deepEqual(host.errors, []);

  // Without an open project there is nothing to list or pin.
  const empty = await mount([]);
  empty.host.settings = { followUpMode: 'queue', conversationListPinned: true };
  await empty.host.start();
  assert.equal(await empty.page.locator('.project-folder, .conversation-list').count(), 0);
  assert.deepEqual(empty.host.errors, []);
  console.log(
    'Conversation list passed: hover delays, ring parity, project switches, keyboard and IME, pinned widths, restart, Home, Plugins and reduced motion.',
  );
} finally {
  await browser.close();
}
