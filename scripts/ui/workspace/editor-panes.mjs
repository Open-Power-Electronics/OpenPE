import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { fillSource, readSource, selectSourceFile } from '../../source-editor-test-helpers.mjs';
import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { mountSchematicFixture } from '../../test-support/renderer.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const { defaultAgentPreferences } = await tsImport(
  '../../../lib/workspace-state.ts',
  import.meta.url,
);
const id = '00000000-0000-4000-8000-000000000001';
const state = {
  ...defaultAgentPreferences,
  version: 2,
  activeDocumentId: id,
  documents: [
    {
      id,
      source: formatTestProjectSource(),
      sourceDraft: null,
      dirty: false,
      filename: 'panes.kicad_pro',
      sessions: [{ id: 'panes', messages: [], draft: '' }],
      activeSessionId: 'panes',
    },
  ],
};

const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 920 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.clock.install();
  await mountSchematicFixture(page, { state, plugins: bundledWorkbenchCatalog() });
  await page.evaluate((source) => {
    window.openpe.historyList = async () => ({
      version: 'git fixture',
      commits: [{ id: 'a'.repeat(40), message: 'Reference board', date: '2026-10-12T10:00:00Z' }],
      more: false,
    });
    window.openpe.historyRead = async () => source;
  }, state.documents[0].source);
  await page.route('http://localhost/api/libraries/footprints*', (route) =>
    route.fulfill({ json: { entries: [], libraries: [], total: 0 } }),
  );
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const pane = (side) => page.locator(`.editor-mode-bar[data-pane="${side}"]`);
  const tab = (side, name) => button(name, pane(side));
  const schematic = page.getByTestId('schematic-canvas');
  const drawingCenter = () =>
    schematic.evaluate((element) => {
      const { x, y, width, height } = element.viewBox.baseVal;
      return { x: x + width / 2, y: y + height / 2 };
    });
  const layout = page.getByTestId('layout-canvas');
  const divider = page.getByRole('separator', { name: 'Resize editor panes' });
  const active = (view) => page.locator(`.editor[data-editor-view="${view}"]`).waitFor();
  const leftWidth = async () => (await pane('left').boundingBox()).width;
  const output = await createCheckOutput(import.meta.url);
  const checkSingle = async () => {
    const row = pane('left');
    assert.equal(await button('Rule').getAttribute('aria-expanded'), 'false');
    assert.equal(await button('Split editor').count(), 1);
    assert.equal(await page.locator('.editor-mode-bar:visible').count(), 1);
    const box = await button('Split editor', row).boundingBox();
    const bar = await row.boundingBox();
    const body = await page.locator('.file-editor-surface:visible').boundingBox();
    assert.ok(Math.abs(body.width - bar.width) <= 2);
    assert.equal(box.width, 30);
    assert.equal(box.height, 30);
    assert.ok(Math.abs(box.y + box.height / 2 - bar.y - bar.height / 2) <= 1);
  };
  const switchPane = async (side, trigger, focusSource = false) => {
    // A prepared pane can be revealed immediately. Hold the frame for a cold
    // switch or Source validation so its loading overlay is observable.
    const other = side === 'left' ? 'right' : 'left';
    const body = (pane) => page.locator(`.file-editor-surface[data-pane="${pane}"]:visible`);
    const peer = await body(other).elementHandle();
    const loader = page.locator('[data-editor-mode-loading]');
    const name = await trigger.getAttribute('aria-label');
    const selected = tab(side, name === 'Split editor' ? 'Layout' : name).and(
      page.locator('[aria-pressed="true"]'),
    );
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    try {
      await trigger.click();
      await loader.or(selected).first().waitFor();
      if (await loader.isVisible()) {
        const bounds = await loader.boundingBox();
        const bar = await pane(side).boundingBox();
        assert.ok(Math.abs(bounds.x - bar.x) < 1 && Math.abs(bounds.width - bar.width) < 1);
        assert.ok(Math.abs(bounds.y - bar.y - bar.height) < 1);
        assert.ok(await body(side).evaluateAll((nodes) => nodes.every((node) => node.inert)));
      } else {
        assert.ok(await selected.isVisible());
        assert.ok(await body(side).evaluate((node) => !node.inert));
      }
      assert.ok(
        await peer.evaluate((node) => node.getClientRects().length && !node.closest('[inert]')),
      );
      if (focusSource) {
        await filter.click();
        await active('source');
        await filter.pressSequentially('kicad_pro');
        assert.equal(await filter.inputValue(), 'kicad_pro');
        await page.screenshot({ path: output + '/loading-right.png' });
      }
    } finally {
      await page.clock.resume();
    }
    await loader.waitFor({ state: 'hidden' });
    assert.ok(await body(other).evaluate((node, previous) => node === previous, peer));
    await peer.dispose();
  };
  const checkGeometry = async () => {
    assert.equal(await button('Rule').count(), 0);
    assert.equal(await button('Close Rule').count(), 0);
    assert.equal(await button('Rules').count(), 1);
    assert.equal(await button('Split editor').count(), 0);
    assert.equal(await button('Close left pane', pane('left')).count(), 1);
    assert.equal(await button('Close right pane', pane('right')).count(), 1);
    const left = await pane('left').boundingBox();
    const right = await pane('right').boundingBox();
    assert.ok(Math.abs(right.x - left.x - left.width - 1) < 0.1);
    assert.equal(await page.locator('.file-editor-surface .status-bar:visible').count(), 2);
    for (const side of ['left', 'right']) {
      const bar = await pane(side).boundingBox();
      const body = await page
        .locator(`.file-editor-surface[data-pane="${side}"]:visible`)
        .boundingBox();
      assert.ok(Math.abs(body.x - bar.x) < 1 && Math.abs(body.width - bar.width) < 1);
      assert.ok(Math.abs(body.y - bar.y - bar.height) < 1, JSON.stringify({ side, bar, body }));
      let end = bar.x;
      for (const name of ['Schematic', 'Layout', 'Assembly', 'Source']) {
        const bounds = await tab(side, name).boundingBox();
        assert.ok(bounds.x >= end && bounds.width >= 30);
        end = bounds.x + bounds.width;
      }
      const actions = await pane(side).locator('.editor-mode-actions').boundingBox();
      assert.ok(actions.x >= end && actions.x + actions.width <= bar.x + bar.width);
      const labels = pane(side).locator('.reveal-button-label:visible');
      assert.ok(
        await labels.evaluateAll((nodes) =>
          nodes.every((label) => label.clientWidth >= label.firstElementChild.scrollWidth - 1),
        ),
        `${side} tab labels fit beside the pane actions`,
      );
    }
  };
  await schematic.waitFor();
  const composing = (button) =>
    button.evaluate((element) =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Enter',
          keyCode: 229,
        }),
      ),
    );
  await checkSingle();
  await page.screenshot({ path: output + '/single.png' });
  const leftPanel = button('Toggle sidebar');
  const rightPanel = (side) => button('Toggle right sidebar', pane(side));
  assert.match(await leftPanel.getAttribute('aria-keyshortcuts'), /Control\+Shift\+S/);
  for (const guard of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
    await schematic.dispatchEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true, ...guard });
    await schematic.dispatchEvent('keydown', { key: 'B', ctrlKey: true, shiftKey: true, ...guard });
    await schematic.dispatchEvent('keydown', { key: '4', ctrlKey: true, ...guard });
  }
  assert.equal(await leftPanel.getAttribute('aria-pressed'), 'true');
  assert.equal(await rightPanel('left').getAttribute('aria-pressed'), 'true');
  assert.equal(await tab('left', 'Schematic').getAttribute('aria-pressed'), 'true');
  await schematic.press('Control+Shift+s');
  assert.equal(await leftPanel.getAttribute('aria-pressed'), 'false');
  await schematic.press('Meta+Shift+s');
  assert.equal(await leftPanel.getAttribute('aria-pressed'), 'true');
  assert.equal(await composing(button('Split editor')), false);
  await button('Rule').click();
  await button('Close Rule').waitFor();
  await switchPane('right', button('Split editor'));
  await layout.waitFor();
  await active('layout');
  await checkGeometry();
  assert.equal(await pane('left').locator('.reveal-button-label:visible').count(), 4);
  assert.equal(await pane('right').locator('.reveal-button-label:visible').count(), 4);
  await page.screenshot({ path: output + '/split.png' });
  await page.keyboard.press('Control+Shift+b');
  assert.equal(await rightPanel('right').getAttribute('aria-pressed'), 'true');
  assert.equal(await rightPanel('left').getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Meta+Shift+b');
  assert.equal(await rightPanel('right').getAttribute('aria-pressed'), 'false');
  const initial = await leftWidth();
  await divider.press('ArrowRight');
  assert.ok(Math.abs((await leftWidth()) - initial - 16) < 1);
  // Compare uses the same mounted divider, headers, geometry and pane controls.
  const footers = () =>
    page
      .locator('.file-editor-surface .status-bar:visible')
      .evaluateAll((bars) => bars.map((node) => node.getBoundingClientRect().toJSON()));
  const originalFooters = await footers();
  assert.equal(originalFooters.length, 2);
  await button('Review mode').last().click();
  await button('Commit history').click();
  const git = page.getByRole('region', { name: 'Design history', exact: true });
  await git.getByRole('group', { name: 'Commit history' }).waitFor();
  assert.ok(Math.abs((await leftWidth()) - initial - 16) < 1);
  await button('Back to review tools').click();
  await button('Playback timeline').click();
  await divider.waitFor({ state: 'hidden' });
  assert.equal((await footers()).length, 1);
  await button('Back to review tools').click();
  await divider.waitFor();
  assert.deepEqual(await footers(), originalFooters);
  const sharedDivider = await divider.elementHandle();
  await button('Compare versions').click();
  await git.locator('.history-surface:visible').first().waitFor();
  await checkGeometry();
  assert.ok(await divider.evaluate((node, original) => node === original, sharedDivider));
  await sharedDivider.dispose();
  assert.deepEqual(await footers(), originalFooters);
  assert.equal(await button('Review mode').count(), 2);
  assert.equal(await tab('left', 'Layout').getAttribute('aria-pressed'), 'true');
  assert.equal(await tab('right', 'Layout').getAttribute('aria-pressed'), 'true');
  await divider.press('ArrowLeft');
  assert.ok(Math.abs((await leftWidth()) - initial) < 1);
  await checkGeometry();
  await rightPanel('left').click();
  await git.getByRole('complementary', { name: 'Before sidebar' }).waitFor();
  assert.equal(await rightPanel('right').getAttribute('aria-pressed'), 'false');
  await page.keyboard.press('Control+Shift+b');
  await git.getByRole('complementary', { name: 'Before sidebar' }).waitFor({ state: 'hidden' });
  await page.screenshot({ path: output + '/compare.png' });
  await divider.press('ArrowRight');
  await button('Close left pane').click();
  await git.locator('.history-surface:visible').first().waitFor({ state: 'hidden' });
  await checkGeometry();
  await button('Exit review').click();
  await divider.waitFor();
  await active('layout');
  await schematic.waitFor();
  await layout.waitFor();
  assert.ok(Math.abs((await leftWidth()) - initial - 16) < 1);
  await divider.press('Home');
  const grip = await divider.boundingBox();
  await page.mouse.move(grip.x - 3, grip.y + 100);
  await page.mouse.down();
  await page.mouse.move(grip.x + 77, grip.y + 100);
  assert.ok(Math.abs((await leftWidth()) - initial - 80) < 1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.ok(Math.abs((await leftWidth()) - initial) < 1);
  await schematic.click({ position: { x: 30, y: 30 } });
  await active('canvas');
  assert.ok(
    await schematic.evaluate((element) => element === document.activeElement),
    'First click focuses Schematic',
  );
  await layout.click({ position: { x: 30, y: 30 } });
  await active('layout');
  assert.ok(
    await layout.evaluate((element) => element === document.activeElement),
    'First click focuses Layout',
  );
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.locator('.file-editor-surface[data-pane="right"] [data-panel-find]');
  await find.waitFor();
  await page.keyboard.press('Escape');
  await button('Toggle right sidebar', pane('left')).click();
  await page.getByTestId('schematic-properties-panel').waitFor();
  assert.equal(
    await button('Toggle right sidebar', pane('right')).getAttribute('aria-pressed'),
    'false',
  );
  await button('Toggle right sidebar', pane('left')).click();
  await page.setViewportSize({ width: 1100, height: 740 });
  await divider.press('End');
  await checkGeometry();
  await page.screenshot({ path: output + '/narrow.png' });
  const center = await drawingCenter();
  await divider.dblclick();
  await tab('right', 'Schematic').click();
  await active('canvas');
  assert.equal(await tab('left', 'Layout').getAttribute('aria-pressed'), 'true');
  await checkGeometry();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await switchPane('left', tab('left', 'Source'));
  await active('source');
  const projectFile = page.locator('button[data-source-file$=".kicad_pro"]');
  await projectFile.waitFor();
  await selectSourceFile(page, await projectFile.getAttribute('data-source-file'));
  const original = await readSource(page);
  JSON.parse(original);
  await fillSource(page, '{');
  assert.equal(await composing(button('Close left pane')), false);
  assert.equal(await composing(tab('right', 'Layout')), false);
  await button('Close left pane').click();
  await page.locator('.source-editor-error').first().waitFor();
  await divider.waitFor();
  await active('source');
  const toggleFiles = button('Toggle Source file list');
  const tools = page.getByRole('group', { name: 'Source tools', exact: true });
  assert.deepEqual(
    await tools
      .getByRole('button')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
    ['Toggle Source file list', 'Revert project to last save', 'Undo', 'Redo'],
  );
  assert.equal(await tools.innerText(), '');
  assert.ok((await toggleFiles.boundingBox()).x - (await tools.boundingBox()).x < 12);
  assert.equal(await composing(button('Undo', tools)), false);
  const fileList = page.locator('.source-editor-files');
  const fileResize = button('Resize Source file list width');
  const code = page.locator('.source-editor-code');
  const filter = fileList.getByLabel('Filter project files');
  await filter.press('ControlOrMeta+Shift+e');
  await fileList.waitFor({ state: 'hidden' });
  await page.keyboard.press('ControlOrMeta+Shift+e');
  await fileList.waitFor();
  await filter.press('ControlOrMeta+2');
  await page.locator('[data-editor-mode-loading]').waitFor({ state: 'hidden' });
  await active('source');
  assert.equal(await readSource(page), '{', 'Keyboard navigation also validates pending Source.');
  await fileResize.press('ArrowRight');
  const filesWidth = (await fileList.boundingBox()).width;
  const codeWidth = (await code.boundingBox()).width;
  await filter.fill('kicad_pro');
  assert.equal(await composing(toggleFiles), false);
  await toggleFiles.click();
  await fileList.waitFor({ state: 'hidden' });
  assert.equal(await fileResize.count(), 0);
  assert.equal(await toggleFiles.getAttribute('aria-pressed'), 'false');
  assert.ok((await code.boundingBox()).width >= codeWidth + filesWidth - 1);
  assert.equal(await readSource(page), '{');
  await toggleFiles.click();
  await fileList.waitFor();
  assert.equal(await filter.inputValue(), 'kicad_pro');
  assert.equal((await fileList.boundingBox()).width, filesWidth);
  await filter.fill('');
  assert.equal(await readSource(page), '{');
  await switchPane('right', tab('right', 'Assembly'));
  await active('source');
  assert.equal(await tab('right', 'Schematic').getAttribute('aria-pressed'), 'true');
  await button('Dismiss message').click();
  await button('Undo', tools).click();
  assert.equal(await readSource(page), original);
  await button('Redo', tools).click();
  assert.equal(await readSource(page), '{');
  await button('Undo', tools).click();
  assert.equal(await readSource(page), original);
  await fillSource(page, original + ' ');
  await tab('right', 'Schematic').click();
  await active('canvas');
  await button('Undo', page.locator('.schematic-surface')).click();
  assert.equal(await readSource(page), original);
  await button('Redo', tools).click();
  assert.equal(await readSource(page), original + ' ');
  await button('Undo', tools).click();
  assert.equal(await readSource(page), original);
  await tab('right', 'Schematic').click();
  await active('canvas');
  await switchPane('right', tab('right', 'Assembly'), true);
  await active('source');
  assert.ok(await filter.evaluate((element) => element === document.activeElement));
  assert.equal(await filter.inputValue(), 'kicad_pro');
  await filter.fill('');
  assert.equal(await tab('right', 'Assembly').getAttribute('aria-pressed'), 'true');
  await tab('right', 'Assembly').click();
  await active('3d');
  await page.locator('[data-editor-mode-loading]').waitFor({ state: 'hidden' });
  await checkGeometry();
  await page.screenshot({ path: output + '/assembly-source.png' });
  await toggleFiles.click();
  await fileList.waitFor({ state: 'hidden' });
  await active('source');
  await page.screenshot({ path: output + '/source-collapsed.png' });
  await button('Close right pane').click();
  await divider.waitFor({ state: 'detached' });
  await active('source');
  await checkSingle();
  assert.equal(await fileList.isVisible(), false);
  await toggleFiles.press('Space');
  await fileList.waitFor();
  assert.equal(await toggleFiles.getAttribute('aria-pressed'), 'true');
  assert.equal(await projectFile.getAttribute('aria-current'), 'page');
  await page.screenshot({ path: output + '/source-single.png' });
  await toggleFiles.press('Enter');
  await fileList.waitFor({ state: 'hidden' });
  assert.equal(await readSource(page), original);
  await button('Split editor').click();
  await active('canvas');
  await page.setViewportSize({ width: 1480, height: 920 });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await checkGeometry();
  assert.equal(await fileList.isVisible(), false);
  await page.screenshot({ path: output + '/split-dark.png' });
  const restored = await drawingCenter();
  assert.ok(
    Math.hypot(restored.x - center.x, restored.y - center.y) < 0.1,
    `Moving, hiding and showing Schematic shifted its center from ${JSON.stringify(center)} to ${JSON.stringify(restored)}`,
  );
  await button('Close left pane').press('Enter');
  await divider.waitFor({ state: 'detached' });
  await checkSingle();
  await active('canvas');
  await schematic.waitFor();
  await page.getByTestId('schematic-properties-panel').waitFor();
  await schematic.press('ControlOrMeta+Backslash');
  await active('layout');
  await divider.waitFor();
  for (const [key, mode] of [
    ['4', 'source'],
    ['3', '3d'],
    ['2', 'layout'],
  ]) {
    await page.keyboard.press('ControlOrMeta+' + key);
    await active(mode);
    await page.locator('[data-editor-mode-loading]').waitFor({ state: 'hidden' });
    assert.equal(await tab('left', 'Schematic').getAttribute('aria-pressed'), 'true');
  }
  await page.keyboard.press('ControlOrMeta+1');
  await active('canvas');
  assert.equal(await tab('right', 'Schematic').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('ControlOrMeta+Backslash');
  await divider.waitFor({ state: 'detached' });
  await active('layout');
  await page.keyboard.press('ControlOrMeta+1');
  await active('canvas');
  for (const [key, label] of [
    ['5', 'List'],
    ['6', 'History'],
    ['7', 'Rules'],
  ]) {
    await page.keyboard.press('ControlOrMeta+' + key);
    if (label === 'History') {
      await git.waitFor();
      await button('Playback timeline').click();
      await page.keyboard.press('ControlOrMeta+2');
      await active('layout');
      await page.keyboard.press('ControlOrMeta+Backslash');
      await git.getByRole('region', { name: 'Layout comparison' }).waitFor();
      await divider.waitFor();
      const back = button('Back to review tools');
      if (await back.isVisible()) await back.press('Escape');
      await button('Exit review').press('Escape');
      await git.waitFor({ state: 'hidden' });
      await active('layout');
      await page.keyboard.press('ControlOrMeta+1');
      await active('canvas');
      continue;
    }
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await button(label).getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('Control+Shift+s');
    assert.equal(await leftPanel.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(errors, []);
  console.log('Split editor interaction passed.');
} finally {
  await browser.close();
}
