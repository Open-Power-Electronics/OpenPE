import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { buildRendererFixture, fixtureResponse } from '../../test-support/renderer.mjs';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fileMenuAction } from '../../test-support/file-menu.mjs';
import {
  fillSource,
  fillNativeProject,
  readNativeFiles,
  readSource,
} from '../../source-editor-test-helpers.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { parseProject, projectNativeFiles } from '../../../server/generated/project-format.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
const orderedNativeFiles = (bundle) => ({
  ...bundle,
  files: bundle.files.toSorted((a, b) => a.name.localeCompare(b.name)),
});
const editOnly = process.argv.includes('--edit');
const exportDiagnostic = [
  'Export fixture failed.',
  'Check the destination before retrying.',
  `Destination${'WithALongName'.repeat(20)}`,
  'End of export diagnostic.',
].join('\n');

async function assertFullMenuLabels(menu) {
  await menu.waitFor();
  const clipped = await menu
    .locator('[role="option"] strong')
    .evaluateAll((labels) =>
      labels
        .filter((label) => label.scrollWidth > label.clientWidth + 1)
        .map((label) => label.textContent),
    );
  assert.deepEqual(clipped, [], 'Menu labels fit without truncation.');
}

async function assertMenuGroups(menu, expected) {
  await menu.waitFor();
  const groups = await menu.getByRole('option').evaluateAll((rows) => {
    const groups = [[]];
    for (const row of rows) {
      if (row.hasAttribute('data-separated')) groups.push([]);
      groups.at(-1).push(row.querySelector('strong').textContent);
    }
    return groups;
  });
  assert.deepEqual(groups, expected);
}

async function checkEditMenu(page) {
  const edit = page.getByRole('combobox', { name: 'Edit', exact: true });
  const menu = page.getByRole('listbox', { name: 'Edit', exact: true });
  const action = (name) => menu.getByRole('option', { name, exact: true });
  const choose = async (name) => {
    await edit.click();
    await action(name).click();
    await menu.waitFor({ state: 'hidden' });
  };
  const canvas = page.getByTestId('schematic-canvas');
  const sourceTab = page.getByRole('button', { name: 'Source', exact: true });
  const schematicTab = page.getByRole('button', { name: 'Schematic', exact: true });
  await sourceTab.click();
  const nativeBaseline = await readNativeFiles(page);
  await schematicTab.click();
  await canvas.focus();
  const initialCount = await canvas.locator('[data-selection-id]').count();
  assert.ok(initialCount > 0);
  const count = (expected) =>
    waitForAsync(
      page,
      (expected) =>
        document.querySelectorAll('[data-testid="schematic-canvas"] [data-selection-id]').length ===
        expected,
      expected,
    );
  const menuTypography = (row) =>
    row.locator('strong').evaluate((label) => {
      const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(label);
      return { fontFamily, fontSize, fontWeight, lineHeight };
    });
  const file = page.getByRole('combobox', { name: 'File', exact: true });
  await file.click();
  const fileLabel = await menuTypography(
    page.getByRole('option', { name: 'New project', exact: true }),
  );
  await file.press('Escape');
  await edit.click();
  const editGroups = [
    ['Undo', 'Redo'],
    ['Cut', 'Copy', 'Paste', 'Delete'],
    ['Select all', 'Find'],
  ];
  await assertMenuGroups(menu, [...editGroups, ['Settings']]);
  assert.equal(await action('Find').getAttribute('aria-keyshortcuts'), 'Control+F');
  assert.doesNotMatch(await menu.textContent(), /\b(?:Ctrl|Cmd|Control|Meta)\+/);
  const label = await menuTypography(action('Find'));
  assert.deepEqual(label, fileLabel, 'Edit and File use the same menu typography.');
  await page.evaluate(() => document.documentElement.style.setProperty('--font-step', '2px'));
  const largerLabel = await menuTypography(action('Find'));
  assert.equal(parseFloat(largerLabel.fontSize), parseFloat(label.fontSize) + 2);
  await page.evaluate(() => document.documentElement.style.removeProperty('--font-step'));
  assert.equal(await action('Cut').getAttribute('aria-disabled'), 'true');
  assert.equal(await action('Select all').getAttribute('aria-keyshortcuts'), 'Control+A');
  await action('Select all').click();
  await waitForAsync(
    page,
    () => document.activeElement?.getAttribute('data-testid') === 'schematic-canvas',
  );
  await canvas.press('Control+c');
  await edit.click();
  await assertMenuGroups(menu, [
    ...editGroups,
    ['Duplicate', 'Move', 'Rotate', 'Mirror horizontally', 'Mirror vertically'],
    ['Settings'],
  ]);
  assert.notEqual(await action('Paste').getAttribute('aria-disabled'), 'true');
  await edit.press('Escape');
  assert.equal(await page.getByText('Selection copied.', { exact: true }).count(), 0);
  await canvas.press('Control+x');
  await waitForAsync(
    page,
    (count) =>
      document.querySelectorAll('[data-testid="schematic-canvas"] [data-selection-id]').length <
      count,
    initialCount,
  );
  const cutCount = await canvas.locator('[data-selection-id]').count();
  assert.equal(await page.getByText('Selection cut.', { exact: true }).count(), 0);
  await canvas.press('Control+z');
  await count(initialCount);
  await choose('Redo');
  await count(cutCount);
  await choose('Paste');
  await count(initialCount);
  await canvas.press('Control+z');
  await count(cutCount);
  await canvas.press('Control+z');
  await count(initialCount);
  await canvas.press('Shift+F10');
  const canvasMenu = page.getByRole('menu', { name: 'Canvas actions', exact: true });
  await canvasMenu.waitFor();
  for (const name of ['Drag with connections', 'Simplify wires'])
    assert.equal(await canvasMenu.getByRole('menuitem', { name, exact: true }).count(), 1);
  await page.keyboard.press('Escape');
  await canvas.press('Control+y');
  await count(cutCount);
  await choose('Undo');
  await count(initialCount);
  await choose('Find');
  const previewFind = page.getByRole('search', { name: 'Find in Preview', exact: true });
  await previewFind.getByRole('searchbox').press('Escape');
  await previewFind.waitFor({ state: 'hidden' });

  const draft = page.getByRole('textbox', { name: 'Message your agent', exact: true });
  await draft.fill('Draft');
  await draft.dispatchEvent('compositionstart');
  await page.keyboard.press('Control+,');
  await edit.click();
  assert.equal(await menu.count(), 0);
  assert.equal(await draft.evaluate((element) => document.activeElement === element), true);
  await draft.dispatchEvent('compositionend');
  await choose('Find');
  const find = page.getByRole('search', { name: 'Find in Agent', exact: true });
  await find.waitFor();
  await find.getByRole('searchbox').press('Escape');
  assert.equal(await draft.evaluate((element) => document.activeElement === element), true);
  await choose('Select all');
  await waitForAsync(page, () => document.activeElement?.selectionEnd === 5);
  await draft.evaluate((element) => {
    if (element.selectionStart !== 0) throw Error('The draft was not selected.');
    navigator.clipboard.readText = async () => 'Pasted draft';
  });
  await choose('Paste');
  await waitForAsync(page, () => document.activeElement?.value === 'Pasted draft');
  await choose('Undo');
  await waitForAsync(page, () => document.activeElement?.value === 'Draft');
  await choose('Redo');
  await waitForAsync(page, () => document.activeElement?.value === 'Pasted draft');
  await choose('Select all');
  await waitForAsync(page, () => document.activeElement?.selectionEnd === 12);
  await choose('Delete');
  await waitForAsync(page, () => document.activeElement?.value === '');
  assert.equal(await canvas.locator('[data-selection-id]').count(), initialCount);
  await page.keyboard.press('Control+,');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.waitFor();
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'hidden' });

  await sourceTab.click();
  assert.deepEqual(
    orderedNativeFiles(await readNativeFiles(page)),
    orderedNativeFiles(nativeBaseline),
  );
  const source = page.getByRole('textbox', { name: 'Project file source', exact: true });
  const baseline = await readSource(page);
  await source.press('Control+End');
  await source.press('Enter');
  await choose('Undo');
  await waitForAsync(page, () => document.activeElement?.classList.contains('cm-content'));
  assert.equal(await readSource(page), baseline);
  await source.focus();
  await choose('Redo');
  await waitForAsync(page, () => document.activeElement?.classList.contains('cm-content'));
  assert.equal(await readSource(page), `${baseline}\n`);
  await source.press('Control+z');
  await schematicTab.click();
  await canvas.waitFor();
}

// Isolated renderer: native save/export boundaries are mocked; no Electron or file writes.
const source = formatTestProjectSource();
const mount = await buildRendererFixture();
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  for (const titleBarOverlay of editOnly ? [true] : [true, false]) {
    const page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.addInitScript(
      ({ titleBarOverlay, exportDiagnostic }) => {
        window.fileCalls = { saves: [], exports: [], exportOutcome: 'success', exportDiagnostic };
        window.openpe = {
          titleBarOverlay,
          titleBarInset: false,
          writeWorkspaceRecovery: async (content) => {
            await fetch('http://localhost/api/state', {
              method: content === null ? 'DELETE' : 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: content ?? undefined,
            });
          },
          connection: async () => ({ base: 'http://localhost', token: 'test' }),
          newFile: async () => 'fixture-grant',
          listExamples: async () => ({ entries: [], warnings: [] }),
          listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
          onRecentChanged: () => () => {},
          projectDirectory: async () => ({ entries: [], truncated: false }),
          releaseFile: async () => {},
          setDirty: async () => {},
          onCloseRequested: () => () => {},
          save: async (options) => {
            window.fileCalls.saves.push(options);
            if (window.fileCalls.saves.length === 1)
              await new Promise((resolve) => (window.fileCalls.finishSave = resolve));
            return { name: options.saveAs ? 'copy.kicad_pro' : 'saved.kicad_pro' };
          },
          exportProject: async (options) => {
            window.fileCalls.exports.push(options);
            if (window.fileCalls.exportOutcome === 'cancel') return null;
            if (window.fileCalls.exportOutcome === 'error')
              throw new Error(window.fileCalls.exportDiagnostic);
            return { name: 'export-bom.csv', format: options.format };
          },
        };
      },
      { titleBarOverlay, exportDiagnostic },
    );
    await page.route('http://localhost/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/state')
        return route.fulfill({
          json: {
            version: 2,
            documents: [
              {
                id: '00000000-0000-4000-8000-000000000001',
                source,
                dirty: false,
                sourceDraft: null,
                filename: 'rc.kicad_pro',
                sessions: [{ id: 'session-one', messages: [], draft: '' }],
                activeSessionId: 'session-one',
              },
            ],
            activeDocumentId: '00000000-0000-4000-8000-000000000001',
            provider: 'codex',
            effort: 'low',
            approvalMode: 'review',
            models: { codex: '', claude: '', deepseek: '', pi: '' },
          },
        });
      const response = fixtureResponse(url.pathname);
      if (response !== undefined) return route.fulfill({ json: response });
      if (url.pathname === '/api/workbench-plugins')
        return route.fulfill({ json: bundledWorkbenchCatalog() });
      if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
        return route.fulfill({
          contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
          body: await readFile('public' + url.pathname),
        });
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    });
    await page.goto('http://localhost');
    await mount(page);
    await page
      .getByTestId('schematic-canvas')
      .waitFor({ timeout: 30000 })
      .catch(async (error) => {
        console.error({ errors, screen: await page.locator('body').innerText() });
        throw error;
      });
    const fileMenu = page.getByRole('combobox', { name: 'File', exact: true });
    await fileMenu.waitFor().catch(async (error) => {
      console.error({ titleBarOverlay, errors, screen: await page.locator('body').innerText() });
      throw error;
    });
    assert.equal(await fileMenu.count(), 1, 'File is available with or without a native caption.');
    if (editOnly) {
      const menus = page.getByRole('navigation', { name: 'Application menus', exact: true });
      assert.deepEqual(await menus.getByRole('combobox').allTextContents(), [
        'File',
        'Edit',
        'View',
        'Help',
      ]);
      for (const [label, groups] of [
        [
          'View',
          [
            ['Home', 'Plugins'],
            ['Schematic', 'Layout', 'Assembly', 'Source', 'Sheet hierarchy'],
            ['Hide left panel', 'Hide right panel'],
          ],
        ],
        ['Help', [['About OpenPE']]],
      ]) {
        const trigger = menus.getByRole('combobox', { name: label, exact: true });
        await trigger.press('Enter');
        await assertMenuGroups(page.getByRole('listbox', { name: label, exact: true }), groups);
        await trigger.press('Escape');
      }
      await checkEditMenu(page);
      assert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    const fileOptions = page.getByRole('listbox', { name: 'File', exact: true });
    const fileGroups = [
      ['New project', 'Open project', ...(titleBarOverlay ? ['Import Altium Designer…'] : [])],
      ['Save', 'Save as', 'Export', 'Revert project to last save'],
    ];
    const viewport = page.viewportSize();
    for (const width of [viewport.width, 640]) {
      await page.setViewportSize({ width, height: viewport.height });
      await fileMenu.click();
      await assertMenuGroups(fileOptions, [...fileGroups, ['Close project']]);
      assert.equal(
        await fileOptions.getByRole('option', { name: 'Save as', exact: true }).getAttribute('aria-keyshortcuts'),
        'F12',
      );
      await assertFullMenuLabels(fileOptions);
      const bounds = await fileOptions.boundingBox();
      assert.ok(bounds.width >= 140 && bounds.x >= 7 && bounds.x + bounds.width <= width - 7);
      await fileMenu.press('Escape');
      await fileOptions.waitFor({ state: 'hidden' });
    }
    await page.setViewportSize(viewport);
    for (const name of ['Save', 'Save as', 'Export'])
      assert.equal(
        await page.locator('.app-header').getByRole('button', { name, exact: true }).count(),
        0,
      );
    await fileMenuAction(page, 'Save');
    await page.waitForFunction(() => typeof window.fileCalls.finishSave === 'function');
    await fileMenuAction(page, ['Export', 'BOM']);
    const operationNotice = page.locator('.editor > .workbench-operation-notice');
    const operationError = operationNotice.getByRole('alert');
    await operationError
      .filter({ hasText: 'A project file operation is already in progress.' })
      .waitFor();
    assert.equal(await page.locator('.app-header').getByRole('alert').count(), 0);
    assert.equal(await page.getByRole('dialog').count(), 0);
    const expectNoticeAtFooter = async (hasCanvas = true) => {
      await operationNotice.evaluate((notice) =>
        Promise.all(notice.getAnimations().map((animation) => animation.finished)),
      );
      const notice = await operationNotice.boundingBox();
      const footer = await page.locator('.editor footer.status-bar:visible').boundingBox();
      const right = notice.x + notice.width;
      assert.ok(Math.abs(footer.x + footer.width - right - 8) < 1);
      const modes = page.getByRole('group', { name: 'Canvas modes' });
      assert.equal(await modes.count(), hasCanvas ? 1 : 0);
      assert.ok(Math.abs(footer.y - notice.y - notice.height - 8) < 1);
      assert.ok(notice.x >= footer.x, 'The popup fits the drawing area.');
      return right;
    };
    await page.setViewportSize({ width: 640, height: viewport.height });
    await expectNoticeAtFooter();
    assert.equal(await fileMenu.evaluate((element) => element === document.activeElement), true);
    await page.setViewportSize(viewport);
    const rightWithSidebar = await expectNoticeAtFooter();
    const sidebar = page.getByTestId('schematic-properties-panel');
    const resize = sidebar.locator('..').getByRole('button', { name: 'Resize properties width' });
    await resize.press('ArrowLeft');
    assert.ok(Math.abs(rightWithSidebar - (await expectNoticeAtFooter()) - 16) < 1);
    await resize.press('Home');
    const toggleSidebar = page.getByRole('button', { name: 'Toggle right sidebar' });
    await toggleSidebar.click();
    await sidebar.waitFor({ state: 'hidden' });
    assert.ok((await expectNoticeAtFooter()) > rightWithSidebar);
    await toggleSidebar.click();
    await sidebar.waitFor();
    assert.ok(Math.abs((await expectNoticeAtFooter()) - rightWithSidebar) < 1);
    assert.equal(await page.evaluate(() => window.fileCalls.exports.length), 0);
    await page.evaluate(() => window.fileCalls.finishSave());
    await operationError.waitFor({ state: 'hidden' });
    if (titleBarOverlay) await fileMenuAction(page, 'Save as');
    else {
      const canvas = page.getByTestId('schematic-canvas');
      await canvas.dispatchEvent('keydown', { key: 'F12', keyCode: 229 });
      await canvas.dispatchEvent('keydown', { key: 'F12', repeat: true });
      await canvas.press('ControlOrMeta+Shift+s');
      await canvas.press('ControlOrMeta+Shift+s');
      assert.equal(await page.evaluate(() => window.fileCalls.saves.length), 1);
      await canvas.press('F12');
    }
    await page.waitForFunction(() => window.fileCalls.saves.length === 2);
    const saves = await page.evaluate(() => window.fileCalls.saves);
    assert.deepEqual(
      saves.map((entry) => entry.saveAs),
      [false, true],
    );
    assert.equal(saves[0].fileId, saves[1].fileId);
    const savedProject = JSON.parse(saves[0].source);
    assert.deepEqual(
      { ...savedProject, nativeFiles: undefined },
      { ...JSON.parse(source), nativeFiles: undefined },
    );
    assert.deepEqual(
      savedProject.nativeFiles,
      projectNativeFiles(parseProject(source), 'rc.kicad_pro'),
      'Save carries the complete native file set as well as the unchanged design snapshot.',
    );
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    const exportBaseline = await readNativeFiles(page);
    await fileMenu.click();
    await assertMenuGroups(fileOptions, [
      ...fileGroups,
      ['Copy file contents', 'Apply Source edits', 'Discard changes', 'Refresh project files'],
      ['Close project'],
    ]);
    await fileMenu.press('Escape');
    await page.getByRole('button', { name: 'Schematic', exact: true }).click();
    await fileMenu.click();
    await fileMenu.press('e');
    await fileMenu.press('ArrowRight');
    const formats = page.getByRole('listbox', { name: 'Export', exact: true });
    await assertFullMenuLabels(formats);
    assert.deepEqual(await formats.getByRole('option').allTextContents(), [
      'Schematic netlist (XML)',
      'Board outline (DXF)',
      'Gerbers',
      'Excellon drill files',
      'Stencil Gerbers',
      'JLCPCB',
      'BOM',
      'CPL',
    ]);
    await fileMenu.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
    assert.equal(await page.evaluate(() => window.fileCalls.exports.length), 0);
    await fileMenu.press('Escape');
    assert.equal(await formats.count(), 0, 'Escape returns to the File menu.');
    await fileMenu.press('ArrowRight');
    await formats.waitFor();
    await page.screenshot({
      path: `${uiOutput}/file-menu-formats-${titleBarOverlay ? 'caption' : 'fallback'}.png`,
    });
    await fileMenu.press('b');
    await fileMenu.press('o');
    await fileMenu.press('m');
    await fileMenu.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Export', exact: true });
    await page.waitForFunction(() => window.fileCalls.exports.length === 1);
    assert.equal(await panel.count(), 0, 'Export goes straight to the native bridge.');
    assert.equal(await page.evaluate(() => window.fileCalls.exports[0].format), 'bom');
    assert.deepEqual(
      orderedNativeFiles(
        projectNativeFiles(
          parseProject(await page.evaluate(() => window.fileCalls.exports[0].source)),
          'copy.kicad_pro',
        ),
      ),
      orderedNativeFiles(exportBaseline),
    );
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
    await page.screenshot({
      path: `${uiOutput}/file-menu-${titleBarOverlay ? 'caption' : 'fallback'}.png`,
    });
    assert.equal(await fileMenu.evaluate((el) => el === document.activeElement), true);
    await page.evaluate(() => {
      window.fileCalls.exportOutcome = 'cancel';
    });
    await fileMenuAction(page, ['Export', 'BOM']);
    await page.waitForFunction(() => window.fileCalls.exports.length === 2);
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
    await page.evaluate(() => {
      window.fileCalls.exportOutcome = 'error';
    });
    await fileMenuAction(page, ['Export', 'BOM']);
    await operationError.filter({ hasText: 'Export fixture failed' }).waitFor();
    assert.equal(await operationError.textContent(), exportDiagnostic);
    const expectWrappingNotice = async () => {
      const { height, lineHeight, scrollHeight, scrollWidth, width } = await operationError.evaluate(
        (element) => ({
          height: element.clientHeight,
          lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
          scrollHeight: element.scrollHeight,
          scrollWidth: element.scrollWidth,
          width: element.clientWidth,
        }),
      );
      assert.ok(height > 2 * lineHeight + 1, 'Long messages can wrap beyond two lines.');
      assert.ok(height <= 12 * lineHeight + 1, 'Very long diagnostics stay within the drawing area.');
      assert.ok(scrollHeight >= height);
      assert.equal(scrollWidth, width, 'Long unbroken text wraps within the notice.');
      await expectNoticeAtFooter();
    };
    await expectWrappingNotice();
    await page.setViewportSize({ width: 640, height: viewport.height });
    await page.evaluate(() => document.documentElement.style.setProperty('--font-step', '4px'));
    await expectWrappingNotice();
    await operationError.focus();
    await operationError.press('End');
    await waitForAsync(page, () => {
      const alert = document.activeElement;
      return alert?.matches('.workbench-operation-notice [role="alert"]') &&
        alert.scrollHeight - alert.clientHeight - alert.scrollTop <= 1;
    });
    await page.setViewportSize(viewport);
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--font-step');
      window.fileCalls.exportDiagnostic = 'Replacement export failure.\n' + window.fileCalls.exportDiagnostic;
    });
    await fileMenuAction(page, ['Export', 'BOM']);
    await operationError.filter({ hasText: 'Replacement export failure' }).waitFor();
    assert.equal(await operationError.evaluate((element) => element.scrollTop), 0);
    await page.evaluate(() => {
      window.fileCalls.exportOutcome = 'success';
    });
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    const changed = parseProject(source);
    changed.schematic.title = 'Edited before export';
    await fillNativeProject(page, changed);
    await fileMenuAction(page, ['Export', 'Schematic netlist (XML)']);
    await page.waitForFunction(() => window.fileCalls.exports.length === 5);
    assert.equal(await page.evaluate(() => window.fileCalls.exports[4].format), 'netlist');
    assert.equal(
      parseProject(await page.evaluate(() => window.fileCalls.exports[4].source)).schematic.title,
      changed.schematic.title,
    );
    assert.equal(
      await page.locator('.project-navigation .dirty-dot').count(),
      1,
      'Export keeps valid Source changes unsaved.',
    );
    await fillSource(page, '{invalid');
    await fileMenuAction(page, 'Save');
    await operationError.filter({ hasText: 'Fix the source errors before saving' }).waitFor();
    await fileMenuAction(page, ['Export', 'Schematic netlist (XML)']);
    await operationError.filter({ hasText: 'Fix the source errors before exporting' }).waitFor();
    await expectNoticeAtFooter(false);
    const dismissMessage = operationNotice.getByRole('button', { name: 'Dismiss message' });
    await dismissMessage.focus();
    await dismissMessage.dispatchEvent('compositionstart');
    await dismissMessage.press('Enter');
    assert.equal(await operationError.isVisible(), true);
    await dismissMessage.dispatchEvent('compositionend');
    await dismissMessage.press('Enter');
    await operationError.waitFor({ state: 'hidden' });
    assert.equal(await panel.count(), 0, 'Invalid Source cannot open export.');
    assert.equal(await page.evaluate(() => window.fileCalls.saves.length), 2);
    assert.equal(await page.evaluate(() => window.fileCalls.exports.length), 5);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    editOnly
      ? 'Edit menu: drawing and text commands, shortcuts, focus, Find and Source history passed.'
      : 'File menus: Save, Save as, export, operation notices, Source protection, focus and caption/fallback access passed.',
  );
} finally {
  await browser.close();
}
