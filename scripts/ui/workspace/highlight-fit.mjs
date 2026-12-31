import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../../../server/plugins/workbench.mjs';
import { mountSchematicFixture } from '../../test-support/renderer.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';
import { readSource, selectSourceFile } from '../../source-editor-test-helpers.mjs';

const load = (file) => tsImport('../../../lib/' + file + '.ts', import.meta.url);
const { exampleProject } = await load('project/example');
const { serializeProject } = await load('project/model');
const { setProjectComponentTags } = await load('kicad/project');
const { defaultAgentPreferences } = await load('workspace-state');
const project = exampleProject();
const source = serializeProject(
  setProjectComponentTags(project, [
    {
      id: '00000000-0000-4000-8000-000000000002',
      color: '#2870bb',
      name: 'Input',
      componentIds: [project.schematic.parts[0].id],
    },
  ]),
);
const id = '00000000-0000-4000-8000-000000000001';
const state = {
  ...defaultAgentPreferences,
  version: 2,
  activeDocumentId: id,
  documents: [
    {
      id,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'highlight.kicad_pro',
      sessions: [{ id: 'highlight', messages: [], draft: '' }],
      activeSessionId: 'highlight',
    },
  ],
};
const output = await createCheckOutput(import.meta.url);
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({ viewport: { width: 1540, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(9000);
  await mountSchematicFixture(page, { state, plugins: bundledWorkbenchCatalog() });
  await page.route('http://localhost/api/libraries/footprints*', (route) =>
    route.fulfill({ json: { entries: [], libraries: [], total: 0 } }),
  );
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const surface = page.locator('.file-editor-surface[data-active]:visible');
  const tab = async (name) => {
    const target = surface.getByRole('tab', { name, exact: true });
    if (!(await target.isVisible())) await button('Visualization', surface).click();
    await target.click();
  };
  const inputNet = surface.getByRole('button', { name: /^Highlight \/?IN$/ });
  const tag = button('Highlight tag Input', surface);
  const view = (canvas) =>
    canvas.evaluate((svg) => {
      const { x, y, width, height } = svg.viewBox.baseVal;
      return { x: x + width / 2, y: y + height / 2, width };
    });
  const focused = async (canvas) =>
    assert.ok(await canvas.evaluate((node) => document.activeElement === node));
  const fit = async (canvas, row) => {
    await row.click();
    await focused(canvas);
    await page.keyboard.press('Space');
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
  };
  const schematic = page.getByTestId('schematic-canvas');
  await schematic.waitFor();
  await tab('Nets');
  await inputNet.press('Space');
  await focused(inputNet);
  assert.equal(await inputNet.getAttribute('aria-pressed'), 'true');
  await inputNet.press('Space');
  assert.equal(await inputNet.getAttribute('aria-pressed'), 'false');
  await fit(schematic, inputNet);
  const initial = await view(schematic);
  assert.ok(initial.x > 40 && initial.x < 52 && initial.width < 50, JSON.stringify(initial));
  await page.screenshot({ path: output + '/schematic-net.png' });
  await tab('Tags');
  await fit(schematic, tag);
  assert.equal(await page.getByTestId('part-C1').getAttribute('opacity'), '0.4');
  assert.equal(await page.getByTestId('part-R1').getAttribute('opacity'), '1');
  const member = await view(schematic);
  assert.ok(Math.abs(member.x - 50.8) < 3 && member.width < 50, JSON.stringify(member));
  await button('Split editor').click();
  const layout = page.getByTestId('layout-canvas');
  await layout.waitFor();
  await layout.press('Home');
  const board = await view(layout);
  const retained = await view(schematic);
  await layout.press('Space');
  const footprint = await view(layout);
  assert.ok(
    Math.abs(footprint.x - 20) < 2 && footprint.width < board.width,
    JSON.stringify(footprint),
  );
  assert.deepEqual(await view(schematic), retained);
  await page.screenshot({ path: output + '/split-tag.png' });
  assert.equal(await layout.locator('[data-highlight-dimming]').count(), 1);
  assert.equal(await layout.locator('[data-tag-pad]').count(), 2);
  assert.equal(await layout.locator('[data-highlight-body] path[fill="none"]').count(), 1);
  await button('Close left pane').click();
  await page.locator('.editor[data-split]').waitFor({ state: 'detached' });
  await tab('Nets');
  await fit(layout, inputNet);
  const pad = await view(layout);
  assert.ok(Math.abs(pad.x - 17.46) < 0.2 && Math.abs(pad.y - 20) < 0.2, JSON.stringify(pad));
  await layout.press('Home');
  const full = await view(layout);
  assert.ok(full.width > pad.width);
  await layout.dispatchEvent('keydown', { key: ' ', code: 'Space', keyCode: 229 });
  await layout.dispatchEvent('keydown', { key: ' ', code: 'Space', repeat: true });
  assert.deepEqual(await view(layout), full);
  await layout.press('Space');
  await page.screenshot({ path: output + '/layout-pad.png' });
  const drawing = await layout.boundingBox();
  await page.mouse.move(drawing.x + drawing.width * 0.1, drawing.y + drawing.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(drawing.x + drawing.width * 0.9, drawing.y + drawing.height / 2, {
    steps: 4,
  });
  await page.mouse.up({ button: 'middle' });
  assert.ok(Math.abs((await view(layout)).x - pad.x) > pad.width / 2);
  await layout.press('Space');
  assert.ok(Math.abs((await view(layout)).x - pad.x) < 0.01);
  await inputNet.click();
  await layout.press('Space');
  assert.deepEqual(await view(layout), full);
  const outputNet = button('Highlight /OUT', surface);
  await fit(layout, outputNet);
  const trace = await view(layout);
  assert.ok(trace.x > 25 && trace.x < 28 && trace.width < full.width, JSON.stringify(trace));
  await outputNet.click();
  await button('Assembly').click();
  const model = surface.locator('.pcb-model-canvas');
  await model.waitFor();
  await page.locator('[data-editor-mode-loading]').waitFor({ state: 'hidden' });
  await tab('Nets');
  await inputNet.click();
  await focused(model);
  const land = surface.locator('[data-tag-pad]').first();
  await land.waitFor();
  const before = await land.boundingBox();
  await page.keyboard.press('Space');
  await page.waitForFunction(
    (width) =>
      document.querySelector('[data-tag-pad]')?.getBoundingClientRect().width > width * 1.2,
    before.width,
  );
  const viewport = await model.boundingBox();
  const contact = await land.boundingBox();
  // The fit includes the whole highlighted resistor body, with the pad to one side.
  assert.ok(
    Math.abs(viewport.x + viewport.width / 2 - contact.x - contact.width / 2) <
      viewport.width * 0.18,
  );
  assert.ok(
    Math.abs(viewport.y + viewport.height / 2 - contact.y - contact.height / 2) <
      viewport.height * 0.18,
  );
  await page.screenshot({ path: output + '/assembly-net.png' });
  await inputNet.click();
  await model.press('Space');
  await tab('Tags');
  await fit(model, tag);
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.pcb-model-canvas').getBoundingClientRect();
    const ref = document.querySelector('[data-tag-ref]')?.getBoundingClientRect();
    return (
      ref?.width &&
      Math.abs(ref.x + ref.width / 2 - canvas.x - canvas.width / 2) < canvas.width * 0.08
    );
  });
  await surface.locator('[data-tag-ref]').first().waitFor();
  await page.screenshot({ path: output + '/assembly-tag.png' });
  await button('Schematic').click();
  const action = (name) => page.getByRole('menuitem', { name, exact: true });
  const highlight = action('Highlight');
  await page.getByTestId('part-R1').click({ button: 'right' });
  await highlight.focus();
  await highlight.dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
  assert.equal(await highlight.getAttribute('aria-expanded'), 'false');
  await highlight.press('ArrowRight');
  await focused(action('Layout'));
  await action('Layout').press('Escape');
  await focused(highlight);
  await highlight.hover();
  await action('Source').waitFor();
  await page.screenshot({ path: output + '/highlight-menu.png' });
  await action('Source').click();
  const mark = page.locator('.source-highlight-label').first();
  await mark.waitFor();
  const selectedFile = () => page.locator('[data-source-file][aria-current="page"]').getAttribute('data-source-file');
  const sch = await selectedFile();
  assert.match(sch, /\.kicad_sch$/i);
  assert.equal(await mark.textContent(), '"R1"');
  assert.ok(await mark.evaluate((node) => node.closest('.cm-line').textContent.includes('Reference')));
  const beforeSource = await readSource(page);
  await page.screenshot({ path: output + '/source-highlight.png' });
  await mark.click({ button: 'right' });
  await highlight.click();
  await action('Layout').click();
  await layout.waitFor();
  await page.locator('[data-testid="layout-canvas"][data-layout-selection-count="1"]').waitFor();
  await layout.press('Shift+F10');
  await highlight.click();
  await action('Source').click();
  await mark.waitFor();
  assert.match(await selectedFile(), /\.kicad_pcb$/i);
  assert.equal(await mark.textContent(), '"R1"');
  await selectSourceFile(page, sch);
  await mark.waitFor();
  assert.equal(await readSource(page), beforeSource);
  await mark.click();
  await page.keyboard.press('Shift+F10');
  await highlight.press('ArrowRight');
  await action('Assembly').click();
  await model.waitFor();
  await surface.locator('[data-tag-ref]').first().waitFor();
  await tag.click();
  assert.equal(await tag.getAttribute('aria-pressed'), 'false');
  await model.press('Shift+F10');
  await highlight.click();
  await action('Schematic').click();
  await schematic.waitFor();
  await page.locator('[data-testid="part-C1"][opacity="0.4"]').waitFor();
  await schematic.press('Escape');
  await page.locator('[data-testid="part-C1"][opacity="1"]').waitFor();
  await page.getByTestId('part-R1').click({ button: 'right' });
  await highlight.click();
  await action('Layout').click();
  await layout.locator('[data-highlight-dimming]').waitFor();
  await layout.press('Escape');
  await layout.locator('[data-highlight-dimming]').waitFor({ state: 'detached' });
  const list = page.getByRole('dialog', { name: 'List', exact: true });
  async function locateInActiveView() {
    await button('List').click();
    await button('Locate R1', list).dblclick();
    await list.waitFor({ state: 'hidden' });
  }
  async function locateIn(mode) {
    await button('List').click();
    await button('Locate R1', list).click();
    const group = list.getByRole('group', { name: 'Locate R1', exact: true });
    assert.equal(await group.getByRole('button').count(), 3);
    await button('Locate R1 in ' + mode, group).click();
    await list.waitFor({ state: 'hidden' });
  }
  await locateInActiveView();
  await layout.locator('[data-highlight-dimming]').waitFor();
  await button('Source').click();
  await page.locator('[data-source-file][aria-current="page"]').waitFor();
  await locateInActiveView();
  await mark.waitFor();
  assert.equal(await selectedFile(), sch);
  assert.equal(await mark.textContent(), '"R1"');
  assert.equal(await readSource(page), beforeSource);
  await locateIn('Assembly');
  await model.waitFor();
  await surface.locator('[data-tag-ref]').first().waitFor();
  await locateInActiveView();
  await model.waitFor();
  await surface.locator('[data-tag-ref]').first().waitFor();
  await locateIn('Schematic');
  await schematic.waitFor();
  await page.locator('[data-testid="part-R1"].is-selected').waitFor();
  await locateInActiveView();
  await page.locator('[data-testid="part-R1"].is-selected').waitFor();
  await locateIn('Layout');
  await layout.locator('[data-highlight-dimming]').waitFor();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Highlight fit, submenus and native Source navigation passed.');
} finally {
  await browser.close();
}
