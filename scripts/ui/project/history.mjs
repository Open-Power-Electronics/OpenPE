import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { buildRendererFixture, fixtureResponse } from '../../test-support/renderer.mjs';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { defaultAgentPreferences } from '../../../server/generated/workspace-format.mjs';
import { readSource, fillSource } from '../../source-editor-test-helpers.mjs';
import { fileMenuAction } from '../../test-support/file-menu.mjs';
import {
  parseProject,
  projectNativeFiles,
  projectFromNativeFiles,
  serializeProject,
} from '../../../server/generated/project-format.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';
import { checkHistoryShortcuts, waitForHistoryBar } from '../../test-support/history-bar.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated renderer regression: no Electron, Git, providers or native filesystem access.
let fixture = parseProject(formatTestProjectSource());
for (const footprint of fixture.pcb.footprints) {
  const part = fixture.schematic.parts.find((part) => part.id === footprint.symbolId);
  (part.fields ??= {}).Footprint = footprint.libraryId;
}
for (const net of fixture.pcb.nets) {
  if (net.name === '/IN' || net.name === '/OUT') net.name = net.name.slice(1);
}
fixture = projectFromNativeFiles(projectNativeFiles(fixture, 'rc.kicad_pro'));
const source = serializeProject(fixture);
const project = JSON.parse(source);
const changed = structuredClone(project);
changed.schematic.components[0].value = '4.7k';
const changedProject = parseProject(JSON.stringify(changed));
changedProject.pcb.thickness = 2;
const changedSource = serializeProject(changedProject);
const nativeBefore = new Map(
  projectNativeFiles(parseProject(source), 'rc.kicad_pro').files.map((file) => [
    file.name,
    file.source,
  ]),
);
const changedNames = projectNativeFiles(parseProject(changedSource), 'rc.kicad_pro')
  .files.filter((file) => nativeBefore.get(file.name) !== file.source)
  .map((file) => file.name);
const changedCount =
  changedNames.length === 1 ? '1 changed file' : changedNames.length + ' changed files';
const nativeSchematic = (text) =>
  projectNativeFiles(parseProject(text), 'rc.kicad_pro').files.find((file) =>
    file.name.endsWith('.kicad_sch'),
  ).source;
const labelEdit = parseProject(source);
const replacedLabelId = randomUUID();
labelEdit.schematic.labels[0].id = replacedLabelId;
delete labelEdit.schematic.labels[0].raw;
const labelSource = serializeProject(labelEdit);
let state = {
  version: 2,
  documents: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'rc.kicad_pro',
      sessions: [{ id: 'session-one', messages: [], draft: '' }],
      activeSessionId: 'session-one',
    },
  ],
  activeDocumentId: '00000000-0000-4000-8000-000000000001',
  provider: 'codex',
  effort: 'low',
  approvalMode: 'review',
  models: { ...defaultAgentPreferences.models },
};
const mountFixture = await buildRendererFixture();
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
let page;
let errors = [];
try {
  page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await page.addInitScript(
    ({ source, changedSource }) => {
      const versions = [
        {
          id: 'b'.repeat(40),
          date: '2026-10-13T12:30:00+08:00',
          message: 'Tune resistor',
          source: changedSource,
        },
        {
          id: 'a'.repeat(40),
          date: '2026-10-13T12:00:00+08:00',
          message: 'Initial design',
          source,
        },
      ];
      window.testHistory = {
        versions,
        creates: [],
        fail: false,
        directoryReads: 0,
        unavailableVersion: '',
        needsSave: false,
        saveCancelled: true,
      };
      window.openpe = {
        titleBarOverlay: false,
        writeWorkspaceRecovery: async (content) => {
          await fetch('http://localhost/api/state', {
            method: content === null ? 'DELETE' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: content ?? undefined,
          });
        },
        connection: async () => ({ base: 'http://localhost', token: 'test' }),
        newFile: async () => crypto.randomUUID(),
        listExamples: async () => ({ entries: [], warnings: [] }),
        listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
        onRecentChanged: () => () => {},
        projectDirectory: async () => {
          window.testHistory.directoryReads++;
          return { entries: [], truncated: false };
        },
        releaseFile: async () => {},
        setDirty: async () => {},
        onCloseRequested: () => () => {},
        save: async ({ saveAs }) => {
          if (window.testHistory.saveCancelled) return null;
          window.testHistory.needsSave = false;
          if (saveAs) versions.length = 0;
          return { name: 'rc.kicad_pro', path: 'fixture/rc.kicad_pro' };
        },
        historyList: async ({ offset = 0 }) => {
          if (window.testHistory.fail)
            throw new Error(
              'Git was not found. Install Git and restart OpenPE to use version history.',
            );
          if (window.testHistory.needsSave)
            return { version: '', commits: [], more: false, needsSave: true };
          return {
            version: 'git version fixture',
            commits: versions.slice(offset, offset + 2),
            more: offset + 2 < versions.length,
          };
        },
        historyRead: async ({ id }) => {
          if (id === window.testHistory.unavailableVersion)
            throw new Error('The selected version is no longer reachable.');
          return versions.find((entry) => entry.id === id).source;
        },
        historyCreate: async ({ source, message }) => {
          window.testHistory.creates.push(source);
          const entry = { id: 'c'.repeat(40), date: '2026-10-13T13:00:00+08:00', message, source };
          versions.unshift(entry);
          return { id: entry.id };
        },
      };
    },
    { source, changedSource },
  );
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() === 'POST') state = route.request().postDataJSON();
      return route.fulfill({ json: state });
    }
    const json = fixtureResponse(url.pathname);
    if (json !== undefined) return route.fulfill({ json });
    if (/^\/(brand|agents)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await mountFixture(page);
  await page
    .getByTestId('schematic-canvas')
    .waitFor()
    .catch(async (error) => {
      await page.screenshot({ path: `${uiOutput}/project-history-failure.png` });
      console.error(await page.locator('body').innerText(), errors);
      throw error;
    });
  const button = (name) => page.getByRole('button', { name, exact: true });
  async function checkGitPlacement() {
    await button('Review mode').waitFor();
    assert.equal(
      await button('Review mode').evaluate((el) =>
        el.previousElementSibling?.getAttribute('aria-label'),
      ),
      'Annotation mode',
    );
    assert.equal(await page.locator('.editor-mode-actions [aria-label="Review mode"]').count(), 0);
    const a = await button('Annotation mode').boundingBox();
    const h = await button('Review mode').boundingBox();
    assert.ok(h.x >= a.x + a.width && Math.abs(h.y - a.y) < 1);
  }
  await checkGitPlacement();
  await button('Review mode').click();
  const history = page.getByRole('region', { name: 'Design history', exact: true });
  const comparison = history.getByRole('region', { name: 'Schematic comparison', exact: true });
  await history.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await page.locator('.chat-panel:visible').count(), 1);
  assert.equal(await page.locator('.nav-rail:visible').count(), 1);
  assert.equal(await page.locator('.editor-mode-bar:visible').count(), 1);
  assert.equal(await button('Schematic').getAttribute('aria-pressed'), 'true');
  const bar = history.locator('.history-bar');
  const records = bar.getByRole('group', { name: 'Commit history' });
  const tools = bar.getByRole('toolbar', { name: 'Review tools' });
  const settled = () => waitForHistoryBar(page);
  assert.equal(await records.isVisible(), false);
  assert.equal(await history.getByRole('slider').count(), 0);
  assert.equal(await history.getByRole('textbox').count(), 0);
  assert.ok((await history.getByRole('toolbar').boundingBox()).height <= 44);
  await page.keyboard.press('Control+Shift+s');
  await page.locator('.chat-panel:visible').waitFor({ state: 'hidden' });
  const openVersions = async () => {
    if (!(await records.isVisible())) await button('Commit history').click();
    await records.waitFor();
    await settled();
  };
  await settled();
  const compact = await bar.boundingBox();
  const back = button('Back to review tools');
  const initialBounds = await history.boundingBox();
  const footer = page.locator('.file-editor-surface[data-active] footer.status-bar');
  const docked = await footer.boundingBox();
  const timeline = tools.getByRole('button', { name: 'Playback timeline' });
  assert.equal(await bar.getByRole('button', { name: 'Play history' }).count(), 0);
  assert.equal(await bar.getByRole('combobox', { name: 'Playback speed' }).count(), 0);
  await checkHistoryShortcuts(bar);
  assert.ok(compact.y + compact.height < docked.y);
  assert.equal(await tools.getByRole('button').count(), 5);
  assert.equal(await timeline.locator('svg > *').count(), 1);
  const grip = button('Move review toolbar');
  const handle = await grip.boundingBox();
  await page.mouse.move(handle.x + 8, handle.y + 12);
  await page.mouse.down();
  await page.mouse.move(handle.x + 93, handle.y - 52, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await bar.boundingBox(), { ...compact, x: compact.x + 85, y: compact.y - 64 });
  await grip.dispatchEvent('keydown', { key: 'Home', keyCode: 229 });
  assert.equal((await bar.boundingBox()).x, compact.x + 85);
  await grip.press('Home');
  assert.deepEqual(await bar.boundingBox(), compact);
  await bar.evaluate((el) => {
    window.historyBarSizes = [];
    window.historySizeObserver = new ResizeObserver(() =>
      window.historyBarSizes.push([el.offsetWidth, el.offsetHeight]),
    );
    window.historySizeObserver.observe(el);
  });
  await openVersions();
  assert.equal(await comparison.isVisible(), false, 'Browsing commits leaves the drawing alone.');
  await records.getByRole('button', { name: 'Worktree', exact: true }).click();
  await comparison.waitFor();
  const closeGit = async () => {
    if (await back.isVisible()) await back.click();
    await button('Exit review').click();
  };
  const openGit = async () => {
    await page.keyboard.press('ControlOrMeta+6');
    await history.waitFor();
  };
  const reopenGit = async () => {
    await closeGit();
    await openGit();
  };
  assert.equal(await button('Refresh version history').count(), 0);
  assert.equal(
    await records
      .getByRole('button', { name: 'Worktree', exact: true })
      .getAttribute('aria-current'),
    'true',
  );
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await settled();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await tools.count(), 0);
  assert.equal(await back.count(), 1);
  const expanded = await bar.boundingBox();
  assert.ok(expanded.width > compact.width && expanded.height > compact.height);
  const sizes = await page.evaluate(() => {
    window.historySizeObserver.disconnect();
    return window.historyBarSizes;
  });
  assert.ok(
    sizes.some(
      ([w, h]) =>
        w > compact.width && w < expanded.width && h > compact.height && h < expanded.height,
    ),
    'The original bar grows through intermediate widths and heights.',
  );
  assert.deepEqual(await history.boundingBox(), initialBounds);
  assert.deepEqual(await footer.boundingBox(), docked);
  await back.click();
  await records.waitFor({ state: 'hidden' });
  assert.equal(
    await button('Commit history').evaluate((el) => el === document.activeElement),
    true,
  );
  await settled();
  assert.deepEqual(await bar.boundingBox(), compact);
  const panes = comparison.locator('.schematic-compare-pane');
  const drawings = panes.locator('svg[role="img"]');
  async function checkSchematicComparison(theme) {
    assert.equal(await drawings.count(), 2, 'Both revisions render actual schematic geometry.');
    const legend = comparison.getByText('Changed 1', { exact: true });
    await legend.waitFor();
    const colour = await legend.evaluate((element) => getComputedStyle(element).color);
    assert.equal(await drawings.locator('rect[data-change]').count(), 0);
    const id = project.schematic.components[0].id;
    for (let side = 0; side < 2; side++) {
      const part = panes.nth(side).locator('[data-compare-id="' + id + '"]');
      assert.equal(await part.getAttribute('data-change'), 'changed');
      assert.equal(await part.locator('.symbol-graphic').count(), 1);
      assert.equal(
        await part.locator('.symbol-graphic').evaluate((el) => getComputedStyle(el).color),
        colour,
      );
      const unchanged = panes
        .nth(side)
        .locator('[data-compare-part]:not([data-change]) .symbol-graphic')
        .first();
      const channels = await unchanged.evaluate((el) => getComputedStyle(el).color.match(/\d+/g));
      assert.ok(
        channels && new Set(channels.slice(0, 3)).size === 1,
        'Unchanged symbols are gray.',
      );
    }
    await drawings.nth(0).press('Space');
    const initialView = await drawings.nth(0).getAttribute('viewBox');
    await drawings.nth(0).press('=');
    assert.notEqual(await drawings.nth(0).getAttribute('viewBox'), initialView);
    assert.equal(
      await drawings.nth(0).getAttribute('viewBox'),
      await drawings.nth(1).getAttribute('viewBox'),
    );
    const bounds = await drawings.nth(1).boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 40, bounds.y + bounds.height / 2 + 20, {
      steps: 4,
    });
    await page.mouse.up();
    assert.equal(
      await drawings.nth(0).getAttribute('viewBox'),
      await drawings.nth(1).getAttribute('viewBox'),
    );
    await drawings.nth(0).press('Space');
    assert.equal(await drawings.nth(0).getAttribute('viewBox'), initialView);
    await page.screenshot({ path: `${uiOutput}/project-history-` + theme + '.png' });
  }
  const compare = button('Compare versions');
  assert.equal(await history.getByRole('slider').count(), 0);
  assert.equal(await drawings.count(), 1, 'Git opens on a single playback frame.');
  await compare.click();
  await checkSchematicComparison('light');
  const headers = page.locator('.editor-mode-bar:visible');
  const footers = history.locator('.history-surface .status-bar:visible');
  assert.equal(await headers.count(), 2);
  assert.equal(await footers.count(), 2);
  for (const i of [0, 1]) {
    const header = await headers.nth(i).boundingBox();
    const status = await footers.nth(i).boundingBox();
    assert.equal(header.x, status.x);
    assert.equal(header.width, status.width);
    assert.equal(status.y, docked.y);
  }
  assert.equal(await button('Review mode').count(), 2);
  await grip.press('ArrowUp');
  assert.ok(
    await timeline.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }),
    'The shared divider does not intercept the timeline button.',
  );
  await grip.dblclick();
  const rightTab = page
    .getByRole('group', { name: 'Right editor view' })
    .getByRole('button', { name: 'Schematic', exact: true });
  await openVersions();
  await records.getByLabel(changedCount, { exact: true }).waitFor();
  const files = records.getByRole('navigation', { name: 'Changed files' });
  const versionsPanel = records.getByRole('navigation', { name: 'Project versions' });
  assert.deepEqual(
    await files.locator('button strong').allTextContents(),
    [...changedNames].sort((a, b) => a.localeCompare(b)),
  );
  const fileBounds = await files.boundingBox(),
    versionBounds = await versionsPanel.boundingBox();
  assert.ok((await records.locator('.history-graph-node').count()) >= 2);
  assert.ok(versionBounds.y + versionBounds.height <= fileBounds.y + 1);
  const fileRows = await files.locator('.history-file-open').all();
  for (let index = 0; index < fileRows.length; index++) {
    const row = await fileRows[index].boundingBox();
    assert.ok(
      row.width > fileBounds.width - 20 && row.height <= 36,
      'Each file uses one compact full-width row.',
    );
    if (index) {
      const previous = await fileRows[index - 1].boundingBox();
      assert.ok(row.y >= previous.y + previous.height, 'Files stack vertically.');
    }
  }
  const worktreeRow = await versionsPanel
    .getByRole('button', { name: 'Worktree', exact: true })
    .boundingBox();
  assert.ok(worktreeRow.width > versionBounds.width - 20, 'History entries use full-width rows.');
  assert.equal(
    await button('Restore details').count(),
    0,
    'Restore help and its control are removed.',
  );
  await files.getByRole('button', { name: 'Modified · rc.kicad_sch', exact: true }).click();
  const fileComparison = history.getByRole('region', { name: 'File comparison', exact: true });
  await fileComparison.waitFor();
  assert.equal(await fileComparison.locator('.history-file-pane').count(), 2);
  assert.deepEqual(
    await fileComparison.locator('.history-file-revision > strong').allTextContents(),
    ['Before', 'After'],
  );
  assert.deepEqual(
    await fileComparison.locator('.history-file-revision > span').allTextContents(),
    ['Tune resistor', 'Worktree'],
  );
  assert.ok((await fileComparison.locator('.history-line-number').count()) > 0);
  assert.ok(
    (await fileComparison.locator('.history-diff-line[data-change="removed"]').count()) > 0,
  );
  assert.ok((await fileComparison.locator('.history-diff-line[data-change="added"]').count()) > 0);
  assert.ok(
    (await fileComparison.getByRole('region', { name: 'Before file' }).innerText()).includes(
      '4.7k',
    ),
  );
  assert.ok(
    (await fileComparison.getByRole('region', { name: 'After file' }).innerText()).includes('1k'),
  );
  await page.screenshot({ path: `${uiOutput}/project-history-files-light.png` });
  assert.equal(await button('Source').count(), 2);
  assert.equal(
    await fileComparison.locator('.history-file-heading strong').innerText(),
    'rc.kicad_sch',
  );
  await rightTab.click();
  await back.click();
  await button('New commit').click();
  const versionName = history.getByLabel('Commit message');
  await versionName.fill('Composition draft');
  await versionName.dispatchEvent('compositionstart');
  await back.click();
  assert.ok(await versionName.isVisible(), 'IME cannot leave the draft.');
  assert.equal(await tools.count(), 0);
  await button('Commit').click();
  await versionName.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, keyCode: 229 });
  await page.keyboard.press('Escape');
  assert.equal(await history.isVisible(), true, 'IME Escape keeps the Git workspace open.');
  for (const key of ['Enter', 'Escape', 's'])
    await versionName.dispatchEvent('keydown', { key, keyCode: 229, ctrlKey: key === 's' });
  assert.equal(await page.evaluate(() => window.testHistory.creates.length), 0);
  assert.equal(await versionName.inputValue(), 'Composition draft');
  await versionName.dispatchEvent('compositionend');
  assert.equal(
    await versionName.evaluate((input) =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
    false,
    'Key code 229 Escape is consumed even without a composition event.',
  );
  await back.click();
  await openVersions();
  const versions = records.getByRole('navigation', { name: 'Project versions' });
  await versions.getByRole('button').filter({ hasText: 'Tune resistor' }).click();
  await versions
    .locator('button[aria-current="true"]')
    .filter({ hasText: 'Tune resistor' })
    .waitFor();
  await records.getByLabel(changedCount, { exact: true }).waitFor();
  assert.equal(await comparison.locator('.schematic-compare-pane > header').count(), 0);
  const restore = button('Restore rc.kicad_sch');
  const schematicRow = files.getByRole('button', { name: 'Modified · rc.kicad_sch', exact: true });
  await page.mouse.move(8, 8);
  assert.equal(await restore.evaluate((element) => getComputedStyle(element).opacity), '0');
  await schematicRow.hover();
  assert.equal(await restore.evaluate((element) => getComputedStyle(element).opacity), '1');
  await page.evaluate(() => (window.testHistory.unavailableVersion = 'b'.repeat(40)));
  await restore.click();
  await history
    .getByRole('alert')
    .filter({ hasText: 'The selected version is no longer reachable.' })
    .waitFor();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await page.evaluate(() => (window.testHistory.unavailableVersion = ''));
  await restore.focus();
  assert.equal(await restore.evaluate((element) => getComputedStyle(element).opacity), '1');
  await restore.press('Enter');
  await history.getByText('File restored. Save to write it to disk.', { exact: true }).waitFor();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  if (await history.isVisible()) await closeGit();
  await button('Source').click();
  await page
    .getByRole('navigation', { name: 'Project files', exact: true })
    .getByRole('button', { name: 'rc.kicad_sch', exact: true })
    .click();
  assert.equal(await readSource(page), nativeSchematic(changedSource));
  const projectFiles = page.getByRole('navigation', { name: 'Project files', exact: true });
  await projectFiles.getByRole('button', { name: 'rc.kicad_pcb', exact: true }).click();
  assert.equal(await readSource(page), nativeBefore.get('rc.kicad_pcb'));
  await projectFiles.getByRole('button', { name: 'rc.kicad_sch', exact: true }).click();
  await button('Schematic').click();
  await page.getByTestId('schematic-canvas').waitFor();
  await button('Undo').press('Enter');
  if (await history.isVisible()) await closeGit();
  await button('Source').click();
  assert.equal(await readSource(page), nativeSchematic(source));
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await openGit();
  await button('Commit history').click();
  await versions.getByRole('button').filter({ hasText: 'Tune resistor' }).click();
  await back.click();
  await compare.click();
  await button('Restore version').press('Enter');
  await history.getByText('Version restored. Save to write it to disk.', { exact: true }).waitFor();
  await closeGit();
  assert.equal(await readSource(page), nativeSchematic(changedSource));
  await projectFiles.getByRole('button', { name: 'rc.kicad_pcb', exact: true }).click();
  const changedBoard = projectNativeFiles(changedProject, 'rc.kicad_pro').files.find(
    (file) => file.name === 'rc.kicad_pcb',
  );
  assert.equal(await readSource(page), changedBoard.source);
  await projectFiles.getByRole('button', { name: 'rc.kicad_sch', exact: true }).click();
  await button('Schematic').click();
  await page.getByTestId('schematic-canvas').waitFor();
  await button('Undo').press('Enter');
  await button('Source').click();
  assert.equal(await readSource(page), nativeSchematic(source));
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await openGit();
  await timeline.click();
  const slider = bar.getByRole('slider', { name: 'History timeline' });
  const rewind = button('Restore this point');
  await slider.press('End');
  assert.equal(await rewind.isDisabled(), true);
  await slider.press('ArrowLeft');
  await rewind.click();
  const review = page.getByRole('dialog', { name: 'Restore this point?' });
  await review.getByText('Discard 1 later edit permanently?').waitFor();
  const confirm = review.getByRole('button', { name: 'Restore', exact: true });
  await confirm.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await review.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await rewind.click();
  await confirm.click();
  await history.waitFor({ state: 'hidden' });
  assert.equal(await button('Interaction mode').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('Redo').isDisabled(), true);
  await button('Source').click();
  assert.equal(await readSource(page), nativeSchematic(changedSource));
  await button('Schematic').click();
  await button('Undo').click();
  await button('Source').click();
  assert.equal(await readSource(page), nativeSchematic(source));
  await fillSource(page, '(kicad_sch (unfinished');
  await page.keyboard.press('ControlOrMeta+6');
  assert.equal(await button('Source').getAttribute('aria-pressed'), 'true');
  assert.equal(await history.isVisible(), false, 'Invalid Source blocks entering Git.');
  assert.equal(await readSource(page), '(kicad_sch (unfinished');
  assert.deepEqual(
    await page
      .locator('.source-tools button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
    ['Toggle Source file list', 'Revert project to last save', 'Undo', 'Redo'],
  );
  await fileMenuAction(page, 'Discard changes');
  const discard = page.getByRole('dialog', { name: 'Discard Source changes?', exact: true });
  await discard.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await readSource(page), '(kicad_sch (unfinished');
  await fileMenuAction(page, 'Discard changes');
  await discard.getByRole('button', { name: 'Discard', exact: true }).click();
  assert.equal(await readSource(page), nativeSchematic(source));
  await openGit();
  await compare.click();
  await openVersions();
  await records.getByLabel(changedCount, { exact: true }).waitFor();
  await versions.getByRole('button', { name: 'Worktree', exact: true }).click();
  await back.click();
  await button('New commit').click();
  await versionName.fill('Documented baseline');
  await versionName.press('Control+Enter');
  await history.getByText('Version created.', { exact: true }).waitFor();
  await compare.click();
  await openVersions();
  await records.getByLabel('0 changed files', { exact: true }).waitFor();
  await records.getByText('No changed files', { exact: true }).waitFor();
  await page.screenshot({ path: `${uiOutput}/project-history-empty-light.png` });
  await rightTab.click();
  assert.equal(await page.evaluate(() => window.testHistory.creates.length), 1);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await closeGit();
  await button('Settings').click();
  await page.getByRole('radio', { name: 'Dark', exact: true }).check();
  await button('Done').click();
  await openGit();
  await compare.click();
  await openVersions();
  await versions.getByRole('button', { name: 'Worktree', exact: true }).click();
  await records.getByText('No changed files', { exact: true }).waitFor();
  await page.screenshot({ path: `${uiOutput}/project-history-empty-dark.png` });
  await versions.getByRole('button').filter({ hasText: 'Tune resistor' }).click();
  await files.getByRole('button', { name: 'Modified · rc.kicad_sch', exact: true }).click();
  await fileComparison.waitFor();
  await page.screenshot({ path: `${uiOutput}/project-history-files-dark.png` });
  await rightTab.click();
  await checkSchematicComparison('dark');
  await drawings.nth(0).press('=');
  const retainedView = await drawings.nth(0).getAttribute('viewBox');
  await back.click();
  await button('New commit').click();
  await versionName.fill('Retained draft');
  if (await history.isVisible()) await closeGit();
  await button('Source').click();
  await openGit();
  await history.waitFor();
  await page.waitForFunction(
    () => document.querySelector('.project-history-view').getAttribute('aria-busy') === 'false',
  );
  await button('New commit').click();
  assert.equal(await versionName.inputValue(), 'Retained draft');
  await back.click();
  await button('Commit history').click();
  await versions.getByRole('button', { name: 'Worktree', exact: true }).click();
  await comparison.waitFor();
  assert.equal(await drawings.nth(0).getAttribute('viewBox'), retainedView);
  assert.equal(await versions.locator('[aria-current="true"] strong').innerText(), 'Worktree');
  await page.evaluate(() => {
    window.testHistory.fail = true;
  });
  await reopenGit();
  await history.getByRole('alert').filter({ hasText: 'Install Git' }).waitFor();
  await page.evaluate(() => {
    window.testHistory.fail = false;
    window.testHistory.needsSave = true;
  });
  await reopenGit();
  await button('New commit').click();
  const saveNotice = history.getByText('Save once to enable Git commits.', { exact: true });
  await saveNotice.waitFor();
  await settled();
  const saveProject = history.getByRole('button', { name: 'Save project', exact: true });
  for (const control of [saveNotice, saveProject]) {
    assert.ok(
      await control.evaluate((element) => {
        const text = document.createRange();
        text.selectNodeContents(element.lastChild);
        return text.getClientRects().length === 1 && element.scrollWidth <= element.clientWidth;
      }),
      'The first-save prompt and button each fit on one line.',
    );
  }
  await saveProject.click();
  await saveNotice.waitFor();
  await page.evaluate(() => {
    window.testHistory.saveCancelled = false;
  });
  await saveProject.click();
  await saveNotice.waitFor({ state: 'hidden' });
  await page.evaluate((source) => {
    window.testHistory.versions.unshift({
      id: 'd'.repeat(40),
      date: '2026-10-13T14:00:00+08:00',
      message: 'Replace net label',
      source,
    });
  }, labelSource);
  await reopenGit();
  await button('Commit history').click();
  await versions.getByRole('button').filter({ hasText: 'Replace net label' }).click();
  assert.equal(await drawings.count(), 1);
  await back.click();
  await compare.click();
  await openVersions();
  await versions.getByRole('button').filter({ hasText: 'Replace net label' }).click();
  await comparison.getByText('Added 1', { exact: true }).waitFor();
  await comparison.getByText('Removed 1', { exact: true }).waitFor();
  await back.click();
  assert.equal(await drawings.count(), 2);
  assert.equal(
    await comparison
      .getByRole('region', { name: 'After schematic', exact: true })
      .locator('[data-compare-id="' + replacedLabelId + '"]')
      .getAttribute('data-change'),
    'added',
  );
  for (const [kind, label] of [
    ['added', 'Added 1'],
    ['removed', 'Removed 1'],
  ]) {
    const net = drawings.locator(`[data-compare-id][data-change="${kind}"] text`);
    assert.equal(await net.count(), 1);
    assert.equal(
      await net.evaluate((element) => getComputedStyle(element).fill),
      await comparison
        .getByText(label, { exact: true })
        .evaluate((element) => getComputedStyle(element).color),
    );
  }
  assert.equal(
    await comparison.getByRole('combobox', { name: 'Compare schematic file' }).count(),
    0,
  );
  await page.setViewportSize({ width: 1480, height: 920 });
  await page.screenshot({ path: `${uiOutput}/project-history-wide.png` });
  assert.equal(await history.evaluate((el) => el.scrollWidth > el.clientWidth), false);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await closeGit();
  await fileMenuAction(page, 'Save as');
  await openGit();
  await button('Commit history').click();
  await records.getByText('No versions yet.', { exact: true }).waitFor();
  assert.equal(await versions.locator('[aria-current="true"] strong').innerText(), 'Worktree');
  await back.click();
  await button('New commit').click();
  assert.equal(
    await history.getByLabel('Commit message').inputValue(),
    '',
    'Save as resets destination-bound history even when its filename is unchanged.',
  );
  await versionName.press('Escape');
  await tools.waitFor();
  await page.keyboard.press('Escape');
  await history.waitFor({ state: 'hidden' });
  assert.equal(
    await button('Source').evaluate((el) => el === document.activeElement),
    true,
    'Closing restores focus to Source.',
  );
  assert.equal(
    await button('Source').getAttribute('aria-pressed'),
    'true',
    'Git preserves the underlying Source mode.',
  );
  const readsBeforeRefresh = await page.evaluate(() => window.testHistory.directoryReads);
  await fileMenuAction(page, 'Refresh project files');
  await page.waitForFunction(
    (before) => window.testHistory.directoryReads > before,
    readsBeforeRefresh,
  );
  await openGit();
  await history.waitFor();
  await page.keyboard.press('Control+6');
  await history.waitFor({ state: 'hidden' });
  for (const view of ['Schematic', 'Layout', 'Assembly', 'Source']) {
    await button(view).click();
    await page
      .locator(
        '.editor[data-editor-view="' +
          { Schematic: 'canvas', Layout: 'layout', Assembly: '3d', Source: 'source' }[view] +
          '"]',
      )
      .waitFor();
    if (view === 'Source') assert.equal(await button('Review mode').count(), 0);
    else await checkGitPlacement();
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Review mode, expanding toolbar/Escape/shortcut/focus, preserved editor mode, worktree/version selection, direct light/dark schematic comparisons, commit history above Compare files, paired native excerpts and empty states, synchronized camera, retained view/drafts, restore/undo, Source gate, IME, Save and retry.',
  );
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${uiOutput}/project-history-failure.png` });
    console.error(await page.locator('body').innerText(), errors);
  }
  throw error;
} finally {
  await browser.close();
}
