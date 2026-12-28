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
      import {createCapabilityHost} from './api/capabilities';import {registerProjectCapabilities} from './core/register-project';
      function Test(){const [core]=useState(()=>new ProjectCore(window.fixture));
        const [host]=useState(()=>{const host=createCapabilityHost();registerProjectCapabilities(host,core);return host});
        const state=useSyncExternalStore(core.subscribe,core.getSnapshot);
        window.readState=()=>({board:core.getSnapshot().project.pcb,undoDepth:core.getSnapshot().undoDepth,files:core.getSnapshot().sourceDraft===null?core.getNativeFiles():null});
        window.pendingSource=()=>core.updateSource('pending');window.clearSource=()=>core.discardSource();
        return <LayoutEditor board={state.project.pcb} schematic={state.project.schematic} active capabilityHost={host}
          onCommit={board=>core.replaceBoard(board)}
          undoAction={<button aria-label="Undo" disabled={!state.canUndo} onClick={()=>core.undo()}>Undo</button>}
          annotations={[]} annotationSessionId="fill" onAnnotationsChange={()=>{}}/>}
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
    'Canvas bulk fill, Properties fill, inactive outlines, native roundtrip, Source/IME guards and undo passed.',
  );
} finally {
  await browser.close();
}
