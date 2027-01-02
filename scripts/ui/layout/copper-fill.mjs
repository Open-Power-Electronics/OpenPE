import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { openCanvasContextMenu } from '../../test-support/canvas-menu.mjs';
import { setLayoutVisibility } from '../../test-support/visualization.mjs';

import { createHomeExample } from '../../test-support/project-source.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
const { projectFromNativeFiles } = await tsImport('../../../lib/project/model.ts', import.meta.url);
const { runPCBDesignRules } = await tsImport('../../../lib/pcb/checks/drc.ts', import.meta.url);
const fixture = createHomeExample('reference-tps61046-bga6-boost');
const targetZoneId = fixture.pcb.zones[1].id;
// Explicit inherited-clearance fixture; current Home defaults may already carry fills/rules.
fixture.pcb.zones = fixture.pcb.zones.map(({ filledPolygons: _filled, ...zone }) => ({
  ...zone,
  clearance: 0,
  fillEnabled: zone.id !== targetZoneId,
}));
assert.ok(fixture.pcb.zones.every((zone) => zone.clearance === 0));
// Actual Core/renderer and native documents in an isolated browser; no Electron,
// user files, service, provider or solver execution.
const bundle = await build({
  stdin: {
    contents: `import React,{useState,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
      import LayoutEditor from './components/layout/LayoutEditor';import {ProjectCore} from './core/project-core';
      import {CanvasHistory,useCanvasModes} from './components/CanvasModeSwitch';
      import {pcbFillRuleContext} from './lib/pcb/clearance-sources';
      import {createCapabilityHost} from './api/capabilities';import {registerProjectCapabilities} from './core/register-project';
      function Test(){const [core]=useState(()=>new ProjectCore(window.fixture));
        const [host]=useState(()=>{const host=createCapabilityHost();registerProjectCapabilities(host,core);return host});
        const state=useSyncExternalStore(core.subscribe,core.getSnapshot);
        const modes=useCanvasModes();
        const [review,setReview]=useState();
        const history={active:review,open:setReview,exit:annotate=>{setReview(undefined);modes.setAnnotating(annotate)}};
        window.readState=()=>({board:core.getSnapshot().project.pcb,undoDepth:core.getSnapshot().undoDepth,files:core.getSnapshot().sourceDraft===null?core.getNativeFiles():null});
        window.pendingSource=()=>core.updateSource('pending');window.clearSource=()=>core.discardSource();
        return <CanvasHistory.Provider value={history}>
          <LayoutEditor board={state.project.pcb} schematic={state.project.schematic} active={!review} canvasModes={modes} capabilityHost={host}
          fillRules={pcbFillRuleContext(state.project)} getRevision={()=>core.getSnapshot().revision}
          onCommit={board=>core.replaceBoard(board)}
          undoAction={<button aria-label="Undo" disabled={!state.canUndo} onClick={()=>core.undo()}>Undo</button>}
          annotations={[]} annotationSessionId="fill" onAnnotationsChange={()=>{}}/>
        </CanvasHistory.Provider>}
      createRoot(document.getElementById('root')).render(<Test/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outfile: 'copper-test.js',
  platform: 'browser',
  define: { 'import.meta.url': 'undefined', 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto('http://localhost');
  await page.evaluate((fixture) => {
    window.fixture = fixture;
  }, fixture);
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({ content: 'html,body,#root,.layout-editor{height:100%;margin:0}' });
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  const button = (name) => page.getByRole('button', { name, exact: true });
  const state = () => page.evaluate(() => window.readState());
  const canvas = page.getByTestId('layout-canvas');
  await canvas.waitFor();
  const before = await state();
  const tool = button('Teardrops');
  const teardrops = page.getByRole('complementary', { name: 'Teardrop settings' });
  const control = (name) => teardrops.getByRole('button', { name, exact: true });
  const apply = control('Add teardrops');
  const length = teardrops.locator('input[aria-label="Max length (mm)"]');
  const net = teardrops.getByRole('combobox', { name: 'Teardrop net' });
  const connections = teardrops.getByRole('combobox', { name: 'Teardrop connections' });
  const shape = teardrops.getByRole('combobox', { name: 'Teardrop shape' });
  const option = (name) => page.getByRole('option', { name, exact: true });
  const checkFields = async (names) => {
    const labels = await page
      .locator('.layout-tool-settings .layout-field > span:first-child')
      .evaluateAll((items) =>
        items.map((label) => {
          const { color, fontWeight } = getComputedStyle(label);
          const gap =
            label.nextElementSibling.getBoundingClientRect().left -
            label.getBoundingClientRect().right;
          return { name: label.innerText, color, fontWeight, gap };
        }),
      );
    assert.deepEqual(
      labels.map(({ name }) => name),
      names,
    );
    for (const label of labels) {
      assert.equal(label.color, labels[1].color);
      assert.equal(label.fontWeight, labels[1].fontWeight);
      assert.equal(label.gap, 4);
    }
  };
  await tool.click();
  await teardrops.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  const bounds = await canvas.boundingBox();
  const sheet = await teardrops.boundingBox();
  assert.equal(sheet.x, bounds.x + 12);
  assert.equal(sheet.y, bounds.y + 8);
  assert.ok(sheet.width <= 720 && sheet.height <= 50);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await tool.getAttribute('aria-controls'), await teardrops.getAttribute('id'));
  assert.equal(await tool.getAttribute('aria-pressed'), 'true');
  assert.equal(await teardrops.locator('input[data-quantity-value]').count(), 1);
  assert.equal(await teardrops.getByRole('checkbox').count(), 0);
  assert.equal(await net.getAttribute('aria-description'), 'All nets');
  await checkFields(['Net', 'Type', 'Max length', 'Shape']);
  assert.equal(await shape.getAttribute('aria-description'), 'Curved');
  const shapeBounds = await shape.boundingBox();
  assert.ok(Math.abs(shapeBounds.y - (await connections.boundingBox()).y) < 2);
  assert.equal(await control('Preview').count(), 0);
  assert.equal(await apply.innerText(), '');
  assert.equal(await apply.locator('svg.lucide-plus').count(), 1);
  assert.ok(shapeBounds.x + shapeBounds.width <= (await apply.boundingBox()).x);
  assert.ok(
    await teardrops
      .locator('.teardrop-options')
      .evaluate((row) => row.scrollWidth <= row.clientWidth),
  );
  assert.equal((await tool.locator('svg').boundingBox()).width, 15);
  assert.equal(await teardrops.locator('.select-leading-icon').count(), 0);
  await page.screenshot({ path: `${uiOutput}/teardrops-sheet.png` });

  // Pick a track on the canvas without changing the underlying selection.
  const inputNet = before.board.nets.find((net) => net.name === '/VIN');
  const netName = net.locator('bdi');
  const cursorAt = (point) =>
    page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor, point);
  const pickInput = async () => {
    const point = await canvas.evaluate((svg) => {
      const p = new DOMPoint(47.7, 52.775).matrixTransform(svg.getScreenCTM());
      return { x: p.x, y: p.y };
    });
    assert.equal(await cursorAt(point), 'pointer');
    await page.mouse.click(point.x, point.y);
    assert.equal(await canvas.getAttribute('data-layout-selected-net'), inputNet.id);
    assert.equal(await apply.getAttribute('aria-description'), inputNet.name);
    assert.equal(await netName.innerText(), inputNet.name);
    assert.equal(await netName.getAttribute('title'), inputNet.name);
    assert.equal(await apply.innerText(), '');
  };
  await pickInput();
  const blank = { x: bounds.x + 8, y: bounds.y + bounds.height / 2 };
  assert.equal(await cursorAt(blank), 'default');
  await page.mouse.click(blank.x, blank.y);
  assert.equal(await canvas.getAttribute('data-layout-selected-net'), null);
  assert.equal(await netName.count(), 0);
  assert.equal(await net.getAttribute('aria-description'), 'All nets');
  await net.click();
  await option(inputNet.name).click();
  assert.equal(await canvas.getAttribute('data-layout-selected-net'), inputNet.id);
  assert.equal(await netName.innerText(), inputNet.name);
  await net.click();
  await option('All nets').click();
  assert.equal(await canvas.getAttribute('data-layout-selected-net'), null);
  assert.equal(await apply.getAttribute('aria-description'), 'All nets');
  assert.equal((await state()).undoDepth, 0);
  await connections.click();
  const modes = page.getByRole('listbox', { name: 'Teardrop connections' });
  const labels = ['Pads + vias', 'Pads', 'Vias', 'Width changes', 'All types'];
  assert.deepEqual(await modes.getByRole('option').allTextContents(), labels);
  const typeWidth = (await connections.boundingBox()).width;
  assert.ok((await modes.boundingBox()).width > typeWidth);
  assert.equal(await modes.locator('[role="option"] > svg:first-child').count(), 0);
  assert.ok(await modes.evaluate((menu) => menu.scrollHeight <= menu.clientHeight));
  assert.ok(
    await modes
      .locator('strong')
      .evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth)),
  );
  await option('Width changes').click();
  assert.equal(await connections.getAttribute('aria-description'), 'Width changes');
  assert.ok((await connections.boundingBox()).width > typeWidth);
  assert.ok(
    await connections
      .locator('.select-value')
      .evaluate((label) => label.scrollWidth <= label.clientWidth),
  );
  await connections.click();
  await connections.press('Escape');
  assert.equal(await connections.getAttribute('aria-expanded'), 'false');
  await connections.press('Escape');
  await teardrops.waitFor({ state: 'hidden' });
  assert.equal(await canvas.evaluate((svg) => svg === document.activeElement), true);
  await tool.click();
  await button('Route tracks').click();
  await teardrops.waitFor({ state: 'hidden' });
  await checkFields(['Track width', 'Diameter', 'Drill']);
  await button('Place through via').click();
  await checkFields(['Net', 'Diameter', 'Drill']);
  for (const name of ['Draw rectangle', 'Draw polygon']) {
    await button(name).click();
    await checkFields(['Net', 'Layer']);
  }
  await tool.click();
  assert.equal(await page.locator('.layout-tool-settings').count(), 1);
  await canvas.press('Escape');
  assert.equal(await tool.getAttribute('aria-expanded'), 'false');
  for (const mode of ['Interaction mode', 'Annotation mode', 'Review mode']) {
    await tool.click();
    await teardrops.waitFor();
    await button(mode).click();
    assert.equal(await button(mode).getAttribute('aria-pressed'), 'true');
    assert.equal(await tool.getAttribute('aria-expanded'), 'false');
    assert.equal(await teardrops.count(), 0);
    if (mode !== 'Interaction mode') await button('Interaction mode').click();
    assert.equal(await page.locator('.layout-tool-settings').count(), 0);
  }
  await button('Route tracks').click();
  await button('Review mode').click();
  await button('Annotation mode').click();
  await button('Interaction mode').click();
  assert.equal(await page.locator('.layout-tool-settings').count(), 0);
  assert.equal((await state()).undoDepth, 0);
  await tool.click();
  // Invalid controls and composing keys cannot dispatch a board edit.
  await length.fill('-1');
  await apply.click();
  await teardrops.getByRole('alert').filter({ hasText: 'Maximum length' }).waitFor();
  assert.equal(await length.inputValue(), '-1');
  await length.fill('0.8');
  await connections.click();
  await option('Pads').click();
  assert.deepEqual((await state()).files, before.files);
  assert.equal(
    await apply.evaluate((target) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Enter',
          keyCode: 229,
        }),
      ),
    ),
    false,
  );
  await length.dispatchEvent('compositionstart');
  await length.press('Escape');
  await apply.click();
  await length.dispatchEvent('compositionend');
  assert.equal((await state()).undoDepth, 0);
  await shape.click();
  const shapes = page.getByRole('listbox', { name: 'Teardrop shape' });
  assert.deepEqual(await shapes.getByRole('option').allTextContents(), ['Curved', 'Straight']);
  assert.equal(await shapes.locator('[role="option"] > svg:first-child').count(), 0);
  assert.ok(
    await shapes
      .locator('strong')
      .evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth)),
  );
  await option('Straight').click();
  assert.equal(await shape.getAttribute('aria-description'), 'Straight');
  await connections.click();
  await option('Pads + vias').click();
  await pickInput();
  assert.equal(await length.inputValue(), '0.8');
  await apply.click();
  await teardrops.waitFor({ state: 'hidden' });
  const added = await state();
  const joints = added.board.zones.filter((zone) => zone.teardrop);
  assert.ok(
    joints.length > 1 &&
      joints.every((zone) => zone.netId === inputNet.id && zone.outline.length === 5),
  );
  assert.equal(await canvas.getAttribute('data-layout-net-pick'), null);
  assert.equal(added.undoDepth, 1);
  assert.deepEqual(
    projectFromNativeFiles(added.files).pcb.zones.filter((zone) => zone.teardrop),
    joints,
  );
  await tool.click();
  assert.equal(await net.getAttribute('aria-description'), 'All nets');
  assert.equal(await length.inputValue(), '0.8');
  assert.equal(await shape.getAttribute('aria-description'), 'Straight');
  assert.equal(await control('Use defaults').count(), 0);
  await length.fill('-1');
  await control('Replace teardrops').click();
  await control('Use defaults').click();
  assert.equal(await length.inputValue(), '1');
  assert.equal(await shape.getAttribute('aria-description'), 'Curved');
  await teardrops.getByRole('combobox', { name: 'Teardrop action' }).click();
  await option('Remove').click();
  assert.equal(await length.count(), 0);
  await control('Remove teardrops').waitFor();
  await control('Close tool settings').click();
  assert.deepEqual((await state()).files, added.files);
  await button('Undo').click();
  assert.deepEqual((await state()).files, before.files);
  assert.equal(await button('Fill copper zones').count(), 0);
  const menu = await openCanvasContextMenu(page);
  const fillAll = menu.getByRole('menuitem', { name: 'Fill all zones', exact: true });
  await fillAll.click();
  const bulk = await state();
  assert.equal(bulk.undoDepth, 1);
  const targetZone = before.board.zones.find((zone) => zone.id === targetZoneId);
  assert.deepEqual(
    bulk.board.zones.find((zone) => zone.id === targetZoneId),
    targetZone,
  );
  const enabledZones = bulk.board.zones.filter((zone) => zone.id !== targetZoneId);
  assert.ok(enabledZones.every((zone) => zone.filledPolygons !== undefined));
  assert.ok(enabledZones.some((zone) => zone.filledPolygons.length));
  await button('Undo').click();
  assert.deepEqual((await state()).files, before.files);
  // The back-layer zone shares the target's outline.
  await setLayoutVisibility(page, 'B.Cu', false);
  const selection = page.getByRole('group', { name: 'Selection', exact: true });
  const allItems = selection.getByRole('checkbox', { name: 'All items', exact: true });
  if (!(await allItems.isVisible())) await button('Selection').click();
  // Isolate zone picking from overlapping copper and footprint artwork.
  await allItems.uncheck();
  await selection.getByRole('checkbox', { name: 'Zones', exact: true }).check();
  const zoneId = targetZone.id;
  const outline = targetZone.outline;
  const at = outline[0],
    next = outline[1];
  const screen = await canvas.evaluate(
    (svg, at) => {
      const p = new DOMPoint(at.x, at.y).matrixTransform(svg.getScreenCTM());
      return { x: p.x, y: p.y };
    },
    { x: (at.x + next.x) / 2, y: (at.y + next.y) / 2 + 1 },
  );
  await page.mouse.click(screen.x, screen.y, { button: 'right' });
  await menu.getByRole('menuitem', { name: 'Fill zone', exact: true }).waitFor();
  assert.equal(await fillAll.count(), 0);
  await page.keyboard.press('Escape');
  const panel = page.getByRole('complementary', { name: 'Layout properties' });
  assert.equal(await panel.getByRole('checkbox', { name: 'Filled', exact: true }).count(), 0);
  await panel.getByRole('button', { name: 'Fill zone', exact: true }).waitFor();
  const general = panel.getByRole('tabpanel', { name: 'General', exact: true });
  assert.equal(
    await general.getByRole('spinbutton', { name: 'Clearance (mm)', exact: true }).count(),
    0,
  );
  const fillTab = panel.getByRole('tab', { name: 'Fill', exact: true });
  await fillTab.click();
  const fillSettings = panel.getByRole('tabpanel', { name: 'Fill', exact: true });
  const clearance = fillSettings.getByRole('spinbutton', { name: 'Clearance (mm)', exact: true });
  const minimumWidth = fillSettings.getByRole('spinbutton', {
    name: 'Minimum width (mm)',
    exact: true,
  });
  assert.equal(await minimumWidth.isVisible(), true);
  const initialClearance = await clearance.inputValue();
  await clearance.fill('0.4');
  await clearance.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 229,
    isComposing: true,
  });
  assert.equal((await state()).undoDepth, 0, 'Composing input cannot change fill rules.');
  await clearance.press('Escape');
  assert.equal(await clearance.inputValue(), initialClearance);
  await clearance.fill('0.4');
  await clearance.press('Enter');
  assert.equal((await state()).undoDepth, 1);
  const fill = panel.getByRole('button', { name: 'Fill zone', exact: true });
  await fill.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  await panel.dispatchEvent('compositionstart');
  await fill.click();
  assert.equal((await state()).undoDepth, 1, 'Composing input cannot fill copper.');
  await panel.dispatchEvent('compositionend');
  await fill.press('Space');
  await page.waitForFunction(
    (id) => window.readState().board.zones.find((z) => z.id === id).filledPolygons !== undefined,
    zoneId,
  );
  const filled = await state();
  assert.equal(filled.undoDepth, 2);
  assert.equal(
    await panel.getByRole('button', { name: 'Refill zone', exact: true }).isEnabled(),
    true,
  );
  const selected = filled.board.zones.find((z) => z.id === zoneId);
  assert.equal(selected.clearance, 0.4);
  assert.equal(selected.fillEnabled, true);
  assert.ok(selected.filledPolygons.length);
  for (const zone of filled.board.zones.filter((z) => z.id !== zoneId))
    assert.equal(zone.filledPolygons, undefined);
  const reopened = projectFromNativeFiles(filled.files);
  const nativeZones = (board) =>
    board.zones.map(({ netId, ...zone }) => ({
      ...zone,
      net: board.nets.find((net) => net.id === netId)?.name ?? null,
    }));
  assert.deepEqual(nativeZones(reopened.pcb), nativeZones(filled.board));
  assert.deepEqual(
    runPCBDesignRules(reopened.pcb).issues.filter((issue) =>
      ['pcb.short', 'pcb.clearance'].includes(issue.ruleId),
    ),
    [],
  );
  await page.screenshot({ path: `${uiOutput}/properties-filled.png` });
  await panel.screenshot({ path: `${uiOutput}/compact-properties.png` });
  // Drawing either region on top of saved copper must preserve the existing
  // pour. New outlines are intentionally inactive until Fill zone is requested.
  const zone = filled.board.zones.find((item) => item.id === zoneId);
  const xs = zone.outline.map((point) => point.x),
    ys = zone.outline.map((point) => point.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const left = minX + (maxX - minX) * 0.2,
    right = minX + (maxX - minX) * 0.8;
  const top = minY + (maxY - minY) * 0.2,
    bottom = minY + (maxY - minY) * 0.8;
  const clickPoint = async (x, y) => {
    const at = await canvas.evaluate(
      (svg, point) => {
        const p = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM());
        return { x: p.x, y: p.y };
      },
      { x, y },
    );
    await page.mouse.click(at.x, at.y);
  };
  for (const shape of ['rectangle', 'polygon']) {
    await button(`Draw ${shape}`).click();
    await clickPoint(left, top);
    if (shape === 'polygon') await clickPoint(right, top);
    await clickPoint(right, bottom);
    if (shape === 'polygon') {
      await clickPoint(left, bottom);
      await canvas.press('Enter');
    }
    const added = await state();
    assert.equal(added.undoDepth, filled.undoDepth + 1);
    assert.equal(added.board.zones.length, filled.board.zones.length + 1);
    assert.deepEqual(
      added.board.zones.find((item) => item.id === zoneId),
      zone,
      `${shape} retains the saved pour unchanged.`,
    );
    assert.equal(added.board.zones.at(-1).fillEnabled, false);
    const reopened = projectFromNativeFiles(added.files);
    assert.deepEqual(
      reopened.pcb.zones.find((item) => item.id === zoneId).filledPolygons,
      zone.filledPolygons,
    );
    await button('Undo').click();
    assert.deepEqual((await state()).board, filled.board);
  }
  await page.mouse.click(screen.x, screen.y);
  await fillTab.click();
  await clearance.fill('0.5');
  await clearance.press('Enter');
  assert.equal((await state()).undoDepth, 3);
  await page.evaluate(() => window.pendingSource());
  await panel.getByRole('button', { name: 'Delete object', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Apply the Source edits' }).waitFor();
  assert.equal((await state()).undoDepth, 3, 'Pending Source blocks Properties deletion.');
  await panel.getByRole('button', { name: 'Refill zone', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Apply the Source edits' }).waitFor();
  assert.equal((await state()).undoDepth, 3);
  await page.evaluate(() => window.clearSource());
  await button('Undo').click();
  assert.deepEqual((await state()).board, filled.board);
  await button('Undo').click();
  assert.equal((await state()).board.zones.find((z) => z.id === zoneId).filledPolygons, undefined);
  await button('Undo').click();
  assert.deepEqual((await state()).board, before.board);
  assert.deepEqual(errors, []);
  console.log(
    'Teardrops, canvas bulk fill, Properties fill, inactive outlines, native roundtrip, Source/IME guards and undo passed.',
  );
} finally {
  await browser.close();
}
