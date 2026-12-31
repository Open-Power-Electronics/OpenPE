import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import { runCanvasAction, exportCanvasImage } from '../../test-support/canvas-menu.mjs';
import {
  readModelVisibility,
  toggleModelVisibility,
  selectModelView,
  toggleLayoutVisualization,
  selectLayoutLayer,
  selectCanvasMode,
} from '../../test-support/visualization.mjs';
import assert from 'node:assert/strict';
import { mountLayout } from '../support/layout-workspace.mjs';
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import {
  fillSource,
  readSource,
  readNativeProject,
  selectSourceFile,
} from '../../source-editor-test-helpers.mjs';
import { tsImport } from 'tsx/esm/api';
import { BoxGeometry } from 'three';
import { createCheckOutput } from '../../test-support/output.mjs';
import { layoutCanvas } from '../support/layout-canvas.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
const { parseSExpr } = await tsImport('../../../lib/kicad/sexpr.ts', import.meta.url);
const { parseProject, serializeProject, projectFromNativeFiles, projectNativeFiles } =
  await tsImport('../../../lib/project/model.ts', import.meta.url);
const { partFields } = await tsImport('../../../lib/library/catalog.ts', import.meta.url);
const { footprintModels } = await tsImport('../../../lib/pcb/models.ts', import.meta.url);
const { padPosition } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);

// Source displays the native tree in filename order. Compare every file and
// its exact bytes independently of the exporter's write order.
function sourceProject(project) {
  const native = projectNativeFiles(project, 'layout.kicad_pro');
  native.files.sort((a, b) => a.name.localeCompare(b.name));
  return projectFromNativeFiles(native);
}

// Isolated full workspace: no Electron, provider, solver or native file access.
const fixture = parseProject(formatTestProjectSource());
// This manual-edit regression starts with the shared, schematic-derived names.
fixture.pcb.nets.forEach((net) => {
  if (net.name === '/IN' || net.name === '/OUT') net.name = net.name.slice(1);
});
const source = serializeProject(fixture);
let original;
const withoutPCB = parseProject(source);
withoutPCB.pcb = null;
const footprintId = 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical';
const footprint = parseSExpr(
  await readFile(
    'resources/kicad/10.0.0/footprints/Connector_PinHeader_2.54mm.pretty/PinHeader_1x02_P2.54mm_Vertical.kicad_mod',
    'utf8',
  ),
);
const footprintEntry = {
  id: footprintId,
  name: 'PinHeader_1x02_P2.54mm_Vertical',
  library: 'Connector_PinHeader_2.54mm',
  description: 'Official two-pin header',
  keywords: '',
};
// The lifecycle fixture uses embedded two-pad packages. Its mocked official
// details must use their actual anchors so model fallback can verify alignment.
const footprintDetail = (id) => {
  const embedded = fixture.pcb.footprints.find((f) => f.libraryId === id);
  if (!embedded) return footprint;
  return [
    ...footprint.filter((node) => !Array.isArray(node) || node[0] !== 'pad'),
    ...embedded.pads.map((pad) => [
      'pad',
      JSON.stringify(pad.number),
      pad.type,
      pad.shape,
      ['at', String(pad.x), String(pad.y)],
    ]),
  ];
};
let saved = source;
let modelRequests = 0;
let nonLocalModelRequests = 0;
const images = [];
const geometry = new BoxGeometry(3, 2, 1);
const model = {
  meshes: [
    {
      color: [0.3, 0.3, 0.3],
      attributes: {
        position: { array: Array.from(geometry.attributes.position.array) },
        normal: { array: Array.from(geometry.attributes.normal.array) },
      },
      index: { array: Array.from(geometry.index.array) },
    },
  ],
};
geometry.dispose();
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1460, height: 900 } });
  const { button, canvas, errors } = await mountLayout(page, {
    source,
    boardless: serializeProject(withoutPCB),
    exportImage: (value) => images.push(value),
    save: (value) => {
      saved = value;
    },
    library: async (route, url) => {
      if (url.pathname === '/api/library-model') {
        modelRequests++;
        if (url.searchParams.get('local') !== '1') nonLocalModelRequests++;
        return route.fulfill({ json: model });
      }
      if (url.pathname === '/api/libraries/footprints')
        return route.fulfill({
          json: url.searchParams.has('id')
            ? {
                ...footprintEntry,
                footprint: footprintDetail(url.searchParams.get('id')),
                pads: ['1', '2'],
                models: footprintModels(footprintDetail(url.searchParams.get('id'))),
              }
            : { entries: [footprintEntry], libraries: ['Connector_PinHeader_2.54mm'], total: 1 },
        });
      return route.fulfill({ status: 404 });
    },
  });
  const assertScale = async () => {
    const scale = await canvas.evaluate((el) => {
      const m = el.getScreenCTM();
      return { x: Math.hypot(m.a, m.b), y: Math.hypot(m.c, m.d) };
    });
    assert.ok(Math.abs(scale.x - scale.y) < 1e-6, 'PCB uses equal X/Y millimetre scale.');
    return scale.x;
  };
  await runCanvasAction(page, 'Actual size');
  await page.waitForFunction(() => {
    const m = document.querySelector('[data-testid="layout-canvas"]')?.getScreenCTM();
    return m && Math.abs(Math.hypot(m.a, m.b) - 96 / 25.4) < 1e-4;
  });
  assert.ok(Math.abs((await assertScale()) - 96 / 25.4) < 1e-4);
  await page.setViewportSize({ width: 1280, height: 750 });
  await page.waitForTimeout(100);
  assert.ok(Math.abs((await assertScale()) - 96 / 25.4) < 1e-4, 'Resizing preserves mm scale.');
  await page.setViewportSize({ width: 1460, height: 900 });
  await page.waitForTimeout(100);
  await assertScale();
  await runCanvasAction(page, 'Fit board');
  const fittedBoard = await canvas.getAttribute('viewBox');
  assert.equal(
    await canvas.locator('[data-airwire]').count(),
    0,
    'Routed pads do not retain topology-guide airwires.',
  );
  await exportCanvasImage(page);
  await page.waitForFunction(() =>
    document.querySelector('.layout-status')?.textContent.includes('Exported'),
  );
  assert.equal(images[0].width, 600);
  assert.equal(images[0].height, 400);
  assert.match(images[0].dataUrl, /^data:image\/png;base64,/);
  assert.equal(
    await canvas.getAttribute('viewBox'),
    fittedBoard,
    'Image export leaves the interactive camera unchanged.',
  );
  await writeFile(
    `${uiOutput}/layout-export.png`,
    Buffer.from(images[0].dataUrl.split(',')[1], 'base64'),
  );
  await toggleLayoutVisualization(page, 'Net visibility');
  await page.getByRole('checkbox', { name: 'Show airwires for OUT', exact: true }).uncheck();
  await button('Highlight OUT').click();
  assert.ok((await canvas.locator('[data-net-id][opacity="0.4"]').count()) > 0);
  await button('Clear net highlight').click();
  await page.getByRole('checkbox', { name: 'Show airwires for OUT', exact: true }).check();
  await page.getByRole('textbox', { name: 'Search nets' }).press('Escape');
  assert.equal(
    await page.locator('section.layout-appearance[aria-label="Appearance"]').isVisible(),
    true,
    'The Appearance dock remains available after leaving net search.',
  );
  await toggleLayoutVisualization(page, 'Visible layers');
  const layerPanel = page.getByRole('group', { name: 'Visible layers', exact: true });
  await layerPanel.getByRole('checkbox', { name: 'B.Cu', exact: true }).uncheck();
  const backSilkC1 = canvas.locator('text[data-pcb-layer="B.SilkS"]').filter({ hasText: /^C1$/ });
  assert.ok((await backSilkC1.count()) > 0, 'Copper visibility does not hide silkscreen.');
  await layerPanel.getByRole('checkbox', { name: 'B.SilkS', exact: true }).uncheck();
  assert.equal(await backSilkC1.count(), 0);
  await layerPanel.getByRole('checkbox', { name: 'B.Cu', exact: true }).check();
  await layerPanel.getByRole('checkbox', { name: 'B.SilkS', exact: true }).check();
  await toggleLayoutVisualization(page, 'Visible layers');
  await toggleLayoutVisualization(page, 'Selection');
  // The routed fixture has a track endpoint at the centre of this pad.
  await page.getByRole('checkbox', { name: 'Tracks', exact: true }).uncheck();
  assert.ok(await page.getByRole('checkbox', { name: 'Pads', exact: true }).isChecked());
  await toggleLayoutVisualization(page, 'Selection');
  await canvas.locator(`[data-pad-id="${fixture.pcb.footprints[0].pads[0].id}"]`).click();
  assert.match(
    await page.getByRole('complementary', { name: 'Layout properties' }).innerText(),
    /^Pad 1\s[\s\S]*Footprint\s+R1\s/,
  );
  await canvas.press('Delete');
  await canvas.press('r');
  await toggleLayoutVisualization(page, 'Selection');
  await page.getByRole('checkbox', { name: 'Pads' }).uncheck();
  await toggleLayoutVisualization(page, 'Selection');
  assert.equal(
    await page.getByRole('complementary', { name: 'Layout properties' }).count(),
    0,
    'Disabling pad inspection clears its inspector.',
  );
  await runCanvasAction(page, 'Fit board');
  await canvas.press('Space');
  await runCanvasAction(page, 'Fit board');
  assert.equal(nonLocalModelRequests, 0, 'Only local model preparation may run before opening 3D.');
  const boardCanvas = page.locator('.pcb-model-canvas canvas');
  const openAssembly = async () => {
    await button('Assembly').click();
    // A retained canvas can have nonzero dimensions while hidden in Source.
    await boardCanvas.waitFor({ state: 'visible' });
    await page.waitForFunction(
      () =>
        document.querySelector('.pcb-model-canvas canvas')?.width > 0 &&
        !document.querySelector('.pcb-model-preview [role="status"]'),
    );
  };
  await openAssembly();
  assert.ok(modelRequests > 0);
  assert.equal(
    await readModelVisibility(page, 'Show silkscreen'),
    true,
    'Silkscreen is visible on first Assembly entry.',
  );
  assert.equal(await button('Enhanced rendering').count(), 0);
  await selectModelView(page, 'Top view');
  await selectModelView(page, 'Bottom view');
  await runCanvasAction(page, 'Fit 3D board');
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas')?.dataset.modelsVisible === 'true',
  );
  assert.ok(
    Number(await page.locator('.pcb-model-canvas').getAttribute('data-model-instances')) > 0,
    'Loaded models or estimates remain visible.',
  );
  await page.waitForTimeout(150);
  const idleRenderCount = await page.locator('.pcb-model-canvas').getAttribute('data-render-count');
  await page.waitForTimeout(150);
  assert.equal(
    await page.locator('.pcb-model-canvas').getAttribute('data-render-count'),
    idleRenderCount,
    'An idle 3D view does not continuously render.',
  );
  await selectModelView(page, 'Bottom view');
  const visibleSilk = await boardCanvas.screenshot();
  const visibleSilkRenderCount = await page
    .locator('.pcb-model-canvas')
    .getAttribute('data-render-count');
  await toggleModelVisibility(page, 'Show silkscreen');
  assert.equal(await readModelVisibility(page, 'Show silkscreen'), false);
  await page.waitForFunction(
    (previous) => document.querySelector('.pcb-model-canvas')?.dataset.renderCount !== previous,
    visibleSilkRenderCount,
  );
  const hiddenSilk = await boardCanvas.screenshot();
  assert.ok(!visibleSilk.equals(hiddenSilk), 'Default silkscreen changes actual board pixels.');
  await button('Source').click();
  await openAssembly();
  assert.equal(
    await readModelVisibility(page, 'Show silkscreen'),
    false,
    'An explicit silkscreen choice survives view switches.',
  );
  await toggleModelVisibility(page, 'Show silkscreen');
  await runCanvasAction(page, 'Fit 3D board');
  await exportCanvasImage(page);
  await page.waitForFunction(() =>
    document.querySelector('.pcb-model-status')?.textContent.includes('Exported'),
  );
  assert.equal(images.length, 2);
  assert.ok(images[1].width > 0 && images[1].height > 0);
  const sharp = (await import('sharp')).default;
  const pixels = await sharp(Buffer.from(images[1].dataUrl.split(',')[1], 'base64'))
    .raw()
    .toBuffer();
  assert.equal(pixels[3], 0, '3D PNG background retains alpha transparency.');
  await writeFile(
    `${uiOutput}/pcb-3d-export.png`,
    Buffer.from(images[1].dataUrl.split(',')[1], 'base64'),
  );
  await page.screenshot({ path: `${uiOutput}/pcb-3d-components.png` });
  await toggleModelVisibility(page, 'Show components');
  assert.equal(await readModelVisibility(page, 'Show components'), false);
  await page.screenshot({ path: `${uiOutput}/pcb-3d.png` });
  await button('Source').click();
  original = await readNativeProject(page);
  assert.deepEqual(
    original,
    sourceProject(fixture),
    'Independent 3D viewing preserves native project data.',
  );
  assert.equal(
    await page.locator('.pcb-model-canvas canvas').count(),
    1,
    'Leaving 3D retains its scene.',
  );
  assert.equal(await page.locator('.pcb-model-canvas').isVisible(), false);
  const warmModelRequests = modelRequests;
  await button('Assembly').click();
  await page.locator('.pcb-model-canvas canvas').waitFor();
  assert.equal(
    await readModelVisibility(page, 'Show components'),
    false,
    '3D visibility survives view switches.',
  );
  assert.equal(
    modelRequests,
    warmModelRequests,
    'Returning to the retained scene does not refetch models.',
  );
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    original,
    'Retained Assembly state never changes project bytes.',
  );
  await button('Layout').click();
  const gridDensity = page.getByRole('combobox', { name: 'Grid density', exact: true });
  const assertGridLabel = (value) =>
    gridDensity.and(page.locator(`[aria-description="${value}"]`)).waitFor();
  const chooseGrid = async (value) => {
    await gridDensity.click();
    await page.getByRole('option', { name: value, exact: true }).click();
    await assertGridLabel(value);
  };
  await assertGridLabel('0.5 mm');
  assert.equal(await canvas.locator('pattern').getAttribute('width'), '0.5');
  await gridDensity.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), [
    '0.1 mm',
    '0.2 mm',
    '0.25 mm',
    '0.5 mm',
    '1 mm',
    'Off',
  ]);
  await page.getByRole('option', { name: '1 mm', exact: true }).click();
  assert.equal(await canvas.locator('pattern').getAttribute('width'), '1');
  await button('Schematic').click();
  await assertGridLabel('0.5 mm');
  await chooseGrid('5 mm');
  await button('Assembly').click();
  await page.locator('.pcb-model-canvas canvas').waitFor();
  await assertGridLabel('0.5 mm');
  await gridDensity.click();
  assert.deepEqual(await page.getByRole('option').allTextContents(), [
    '0.5 mm',
    '1 mm',
    '2 mm',
    '5 mm',
    '10 mm',
    'Off',
  ]);
  await page.getByRole('option', { name: '10 mm', exact: true }).click();
  await assertGridLabel('10 mm');
  await button('Schematic').click();
  await assertGridLabel('5 mm');
  await button('Layout').click();
  await assertGridLabel('1 mm');
  await button('Assembly').click();
  await assertGridLabel('10 mm');
  await chooseGrid('Off');
  await button('Layout').click();
  // Both Assembly and Layout now report Off. Wait for the retained PCB to be visible.
  await canvas.waitFor();
  await assertGridLabel('Off');
  assert.equal(await canvas.locator('rect[fill^="url(#layout-grid-"]').count(), 0);
  await button('Schematic').click();
  await assertGridLabel('Off');
  await chooseGrid('2 mm');
  await button('Assembly').click();
  await assertGridLabel('10 mm');
  await chooseGrid('0.5 mm');
  await button('Layout').click();
  await assertGridLabel('1 mm');
  assert.equal(await canvas.locator('pattern').getAttribute('width'), '1');
  assert.equal(await canvas.locator('rect[fill^="url(#layout-grid-"]').count(), 1);
  assert.equal(modelRequests, warmModelRequests, 'Grid choices retain loaded Assembly resources.');
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  assert.equal(await button('Undo').isEnabled(), false, 'Grid choices create no design history.');
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    original,
    'Opening Layout preserves project content.',
  );
  await selectSourceFile(page, 'layout.kicad_sch');
  const originalSchematicSource = await readSource(page);
  await fillSource(page, '(kicad_sch invalid layout draft');
  await button('Assembly').click();
  assert.equal(
    await page.locator('.pcb-model-canvas').isVisible(),
    false,
    'Invalid Source blocks 3D.',
  );
  await button('Layout').click();
  assert.equal(await canvas.isVisible(), false, 'Invalid source blocks Layout.');
  assert.equal(await readSource(page), '(kicad_sch invalid layout draft');
  await fillSource(page, originalSchematicSource);
  await button('Layout').click();
  await canvas.waitFor();
  const pad = canvas.locator(`[data-pad-id="${original.pcb.footprints[0].pads[0].id}"]`);
  await pad.click();
  const start = await pad.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 48, start.y + start.height / 2 + 24, {
    steps: 8,
  });
  await page.mouse.up();
  await button('Source').click();
  let moved = await readNativeProject(page);
  assert.notDeepEqual(moved.pcb.footprints[0], original.pcb.footprints[0]);
  assert.deepEqual(
    moved.schematic,
    original.schematic,
    'Layout gestures do not edit the schematic.',
  );
  assert.equal(moved.pcb.footprints[0].id, original.pcb.footprints[0].id);
  await button('Layout').click();
  await canvas.waitFor();
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(await readNativeProject(page), original, 'One undo reverses the full drag.');
  await button('Layout').click();
  await canvas.waitFor();
  await button('Redo').click();
  await canvas.press('Control+s');
  await page.waitForFunction(() => window.layoutSaveCount === 1);
  assert.deepEqual(
    parseProject(saved).extensions,
    fixture.extensions,
    'Native save IPC retains private provenance.',
  );
  assert.deepEqual(sourceProject(parseProject(saved)), moved);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  // Save materializes the validated native files. Use those written bytes as
  // the baseline for later view/annotation preservation checks.
  await button('Source').click();
  moved = await readNativeProject(page);
  await button('Layout').click();
  await selectCanvasMode(page, 'Annotation');
  await pad.click();
  const comment = page.getByRole('textbox', { name: 'Annotation comment' });
  await comment.fill('Review this footprint placement.');
  await button('Add').click();
  const layoutPins = page.locator('.file-editor-surface:not([hidden]) .annotation-pin');
  const layoutPin = layoutPins.first();
  await layoutPin.waitFor();
  assert.equal(await layoutPins.count(), 1);
  const pinBeforePan = await layoutPin.boundingBox();
  const cameraBox = await canvas.boundingBox();
  await page.mouse.move(cameraBox.x + cameraBox.width / 2, cameraBox.y + cameraBox.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(
    cameraBox.x + cameraBox.width / 2 + 20,
    cameraBox.y + cameraBox.height / 2 + 10,
    { steps: 3 },
  );
  await page.mouse.up({ button: 'middle' });
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const pinAfterPan = await layoutPin.boundingBox();
  assert.ok(
    Math.abs(pinAfterPan.x - pinBeforePan.x - 20) < 1,
    'Pan carries annotation pins with the exact vector camera.',
  );
  assert.ok(Math.abs(pinAfterPan.y - pinBeforePan.y - 10) < 1);
  const beforeZoom = await assertScale();
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(
    (before) => {
      const surface = document.querySelector('.file-editor-surface:not([hidden])');
      const drawing = surface?.querySelector('[data-testid="layout-canvas"]')?.getScreenCTM();
      const marks = surface?.querySelector('.annotation-marks')?.getScreenCTM();
      return (
        drawing &&
        drawing.a > before &&
        marks &&
        ['a', 'b', 'c', 'd', 'e', 'f'].every((key) => Math.abs(drawing[key] - marks[key]) < 0.01)
      );
    },
    beforeZoom,
    { timeout: 15000 },
  );
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(
    (before) =>
      Math.abs(document.querySelector('[data-testid="layout-canvas"]').getScreenCTM().a - before) <
      0.001,
    beforeZoom,
  );

  await canvas.press('Delete');
  await canvas.press('r');
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    moved,
    'Annotation gestures never change the board.',
  );
  await button('Schematic').click();
  await selectCanvasMode(page, 'Annotation');
  assert.equal(
    await page.locator('.schematic-surface .annotation-pin').count(),
    0,
    'Layout pins do not appear on the schematic.',
  );
  await button('Layout').click();
  await layoutPin.waitFor();
  assert.equal(await layoutPins.count(), 1);
  const annotationTools = page.getByRole('toolbar', { name: 'Annotation tools' });
  await annotationTools.getByRole('button', { name: 'Draw rectangle' }).click();
  const region = await pad.boundingBox();
  await page.mouse.move(region.x - 18, region.y - 18);
  await page.mouse.down();
  await page.mouse.move(region.x + region.width + 18, region.y + region.height + 18, { steps: 8 });
  await page.mouse.up();
  await comment.fill('Review this board region.');
  await button('Add').click();
  await annotationTools.getByRole('button', { name: 'Draw freehand' }).click();
  const area = await canvas.boundingBox();
  await page.mouse.move(area.x + 70, area.y + 80);
  await page.mouse.down();
  await page.mouse.move(area.x + 110, area.y + 95, { steps: 6 });
  await page.mouse.move(area.x + 150, area.y + 70, { steps: 6 });
  await page.mouse.up();
  await comment.fill('Keep this region clear.');
  await button('Add').click();
  await layoutPins.nth(2).waitFor();
  assert.equal(await layoutPins.count(), 3);
  await page.screenshot({ path: `${uiOutput}/layout-annotations.png` });
  const crop = await page.locator('.annotation-attachments img').first().getAttribute('src');
  if (crop)
    await writeFile(
      `${uiOutput}/layout-annotation-crop.png`,
      Buffer.from(crop.split(',')[1], 'base64'),
    );
  await selectCanvasMode(page, 'Interaction');
  await canvas.press('Escape');
  const { screen } = layoutCanvas(page, canvas);
  const clickPoint = async (x, y) => {
    const p = await screen({ x, y });
    await page.mouse.click(p.x, p.y);
  };
  // Make room for a zone extending beyond the board before starting the tool.
  await runCanvasAction(page, 'Zoom out');
  await runCanvasAction(page, 'Zoom out');
  await runCanvasAction(page, 'Zoom out');
  await button('Draw polygon').click();
  await page.getByRole('combobox', { name: 'Region net', exact: true }).click();
  await page.getByRole('option', { name: 'GND', exact: true }).click();
  for (const [x, y] of [
    [2.54, 2.54],
    [17.78, 2.54],
    [17.78, 12.7],
    [2.54, 12.7],
  ])
    await clickPoint(x, y);
  await canvas.press('Enter');
  await canvas.locator('[data-copper-zone]').first().waitFor({ state: 'attached' });
  assert.equal(await canvas.locator('[data-copper-zone]').last().getAttribute('d'), '');
  const properties = page.getByRole('complementary', { name: 'Layout properties' });
  await properties.getByRole('tab', { name: 'Fill', exact: true }).click();
  const clearance = properties.getByRole('spinbutton', { name: 'Clearance (mm)', exact: true });
  await clearance.fill('0.5');
  await clearance.press('Enter');
  await button('Source').click();
  const poured = await readNativeProject(page);
  assert.equal(poured.pcb.zones.length, moved.pcb.zones.length + 1);
  assert.equal(poured.pcb.zones.at(-1).clearance, 0.5);
  assert.equal(poured.pcb.zones.at(-1).filledPolygons, undefined);
  assert.deepEqual(poured.schematic, moved.schematic);
  await button('Layout').click();
  await button('Fill zone').click();
  const fillError = page.locator('.layout-canvas > .workbench-operation-notice');
  await button('Refill zone').or(fillError).first().waitFor();
  assert.deepEqual(await fillError.allTextContents(), []);
  await button('Source').click();
  const filled = await readNativeProject(page);
  assert.ok(filled.pcb.zones.at(-1).filledPolygons.length);
  await button('Layout').click();
  await canvas.waitFor();
  await button('Undo').click();
  await button('Undo').click();
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    moved,
    'Zone creation and properties are whole-project undo transactions.',
  );
  await button('Layout').click();
  await button('Route tracks').click();
  const owner = moved.pcb.footprints[0];
  const startPad = owner.pads.find((item) => item.netId === moved.pcb.nets[0].id);
  const anchor = padPosition(owner, startPad);
  await clickPoint(anchor.x, anchor.y);
  await clickPoint(15.24, 15.24);
  await clickPoint(15.24, 25.4);
  await clickPoint(22.86, 25.4);
  await canvas.press('Enter');
  await button('Source').click();
  const routed = await readNativeProject(page);
  assert.ok(
    routed.pcb.tracks.length > moved.pcb.tracks.length,
    'Waypoints commit real track segments.',
  );
  assert.deepEqual(routed.schematic, original.schematic);
  for (const track of routed.pcb.tracks.slice(moved.pcb.tracks.length)) {
    assert.equal(track.layer, 'F.Cu');
    assert.equal(track.netId, original.pcb.nets[0].id);
    assert.ok(track.width > 0);
  }
  await button('Layout').click();
  await canvas.waitFor();
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    moved,
    'A complete route is one undo transaction.',
  );
  await button('Layout').click();
  await canvas.waitFor();
  await button('Redo').click();
  await button('Place through via').click();
  await page.getByRole('combobox', { name: 'Via placement net', exact: true }).click();
  await page.getByRole('option', { name: 'IN', exact: true }).click();
  await clickPoint(22.86, 25.4);
  await canvas.press('Escape');
  await selectLayoutLayer(page, 'Edge.Cuts');
  await runCanvasAction(page, 'Zoom out');
  await runCanvasAction(page, 'Zoom out');
  await button('Draw rectangle').click();
  await clickPoint(10.16, 10.16);
  await clickPoint(45.72, 40.64);
  await button('Source').click();
  const drawn = await readNativeProject(page);
  assert.equal(drawn.pcb.vias.length, moved.pcb.vias.length + 1);
  assert.equal(drawn.pcb.graphics.length, moved.pcb.graphics.length + 1);
  assert.equal(drawn.pcb.graphics.at(-1).kind, 'polygon');
  assert.equal(drawn.pcb.graphics.at(-1).layer, 'Edge.Cuts');
  await button('Layout').click();
  await canvas.press('Control+s');
  await page.waitForFunction(() => window.layoutSaveCount === 2);
  assert.deepEqual(sourceProject(parseProject(saved)), drawn);
  await button('Review mode').click();
  const history = page.getByRole('region', { name: 'Design history', exact: true });
  await history.waitFor();
  await page.keyboard.press('Escape');
  await history.waitFor({ state: 'hidden' });
  assert.ok(await canvas.isVisible(), 'Closing Git returns to Layout.');
  await canvas.press('Escape');
  await runCanvasAction(page, 'Fit board');
  await page.waitForFunction(
    () => document.querySelectorAll('.project-navigation .dirty-dot').length === 0,
  );
  await page.screenshot({ path: `${uiOutput}/layout-light.png` });
  await button('Settings').click();
  await page.getByRole('radio', { name: 'Dark', exact: true }).check();
  await button('Done').click();
  const pixelsPerMM = await canvas.evaluate((svg) => svg.getScreenCTM().a);
  await page.setViewportSize({ width: 1000, height: 720 });
  await page.waitForFunction(
    (scale) =>
      Math.abs(document.querySelector('[data-testid="layout-canvas"]').getScreenCTM().a - scale) <
      0.001,
    pixelsPerMM,
  );
  await page.mouse.move(100, 100);
  await page.screenshot({ path: `${uiOutput}/layout-dark-compact.png` });
  const tools = page.locator('.layout-toolbar');
  const lastAction = tools.locator('button:visible').last();
  const toolbarBounds = await tools.boundingBox();
  await gridDensity.scrollIntoViewIfNeeded();
  const gridBounds = await gridDensity.boundingBox();
  const footerBounds = await gridDensity.locator('xpath=ancestor::footer').boundingBox();
  assert.ok(
    Math.abs(gridBounds.x + gridBounds.width - footerBounds.x - footerBounds.width + 4) <= 1 &&
      gridBounds.y >= footerBounds.y &&
      gridBounds.y + gridBounds.height <= footerBounds.y + footerBounds.height,
    'Grid is reachable at the right edge of the compact drawing footer.',
  );
  await lastAction.scrollIntoViewIfNeeded();
  const lastBounds = await lastAction.boundingBox();
  assert.ok(
    lastBounds.x + lastBounds.width <= toolbarBounds.x + toolbarBounds.width + 1,
    'The last toolbar action remains reachable in compact windows.',
  );
  const sidebar = await button('Toggle right sidebar').boundingBox();
  assert.ok(sidebar.x + sidebar.width <= 1000, 'The mode row fits compact windows.');
  await page.setViewportSize({ width: 1460, height: 900 });
  await page
    .locator('.project-navigation [data-project-id="00000000-0000-4000-8000-000000000002"]')
    .click();
  await button('Assembly').click();
  await page.getByText('No PCB layout in this project.', { exact: true }).waitFor();
  assert.equal(await page.locator('.pcb-model-canvas canvas').count(), 0);
  await button('Open Layout').click();
  await button('Layout').click();
  await canvas.press('Control+s');
  await page.waitForFunction(() => window.layoutSaveCount === 3);
  assert.equal(
    parseProject(saved).pcb,
    null,
    'Entering a project without PCB does not create a board.',
  );
  const placeFootprint = page
    .locator('.layout-toolbar')
    .getByRole('button', { name: 'Place footprint', exact: true });
  await placeFootprint.click();
  const placementDialog = page.getByRole('dialog', { name: 'Footprint placement', exact: true });
  await placementDialog.waitFor();
  const placementBounds = await placementDialog.boundingBox();
  const dialogWidth = await placementDialog.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).getPropertyValue('--dialog-width')),
  );
  assert.equal(placementBounds.width, dialogWidth);
  assert.ok(Math.abs(placementBounds.x + placementBounds.width / 2 - 730) <= 1);
  assert.equal(await placementDialog.getAttribute('aria-modal'), 'true');
  assert.equal(await page.getByRole('complementary', { name: 'Placement settings' }).count(), 0);
  assert.equal(
    await placementDialog.getByRole('combobox', { name: 'Schematic component' }).count(),
    1,
  );
  assert.equal(await placeFootprint.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await placementDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(await placementDialog.count(), 0, 'Closing the chooser cancels initial placement.');
  assert.equal(await placeFootprint.getAttribute('aria-pressed'), 'false');
  await placeFootprint.click();
  await placementDialog.getByRole('button', { name: 'Place', exact: true }).click();
  assert.equal(await placementDialog.count(), 0);
  assert.equal(await canvas.evaluate((element) => document.activeElement === element), true);
  const placementPreview = canvas.locator('.layout-footprint.is-placement > g').first();
  const beforeRotation = await placementPreview.getAttribute('transform');
  await page.keyboard.press('r');
  assert.notEqual(await placementPreview.getAttribute('transform'), beforeRotation);
  await page.screenshot({ path: `${uiOutput}/layout-placement-settings.png` });
  await canvas.press('Escape');
  assert.equal(await placementDialog.count(), 0);
  assert.equal(await canvas.locator('.is-placement').count(), 0);
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await button('Source').click();
  assert.equal(
    (await readNativeProject(page)).pcb,
    null,
    'Cancelling placement never creates a board.',
  );
  await button('Layout').click();
  await placeFootprint.click();
  await placementDialog.getByRole('button', { name: 'Place', exact: true }).click();
  await button('Route tracks').click();
  assert.equal(
    await canvas.locator('.is-placement').count(),
    0,
    'Switching tools cancels placement.',
  );
  await placeFootprint.click();
  await placementDialog.getByRole('button', { name: 'Place', exact: true }).click();
  await clickPoint(25.4, 25.4);
  assert.equal(
    await placeFootprint.getAttribute('aria-pressed'),
    'false',
    'Successful placement exits its tool.',
  );
  await button('Source').click();
  const placed = await readNativeProject(page);
  assert.equal(placed.pcb.footprints.length, 1);
  assert.equal(placed.pcb.footprints[0].libraryId, footprintId);
  assert.equal(placed.pcb.footprints[0].pads.length, 2);
  assert.ok(placed.pcb.footprints[0].pads.every((p) => p.netId !== null));
  const linked = placed.schematic.parts.find((p) => p.id === placed.pcb.footprints[0].symbolId);
  assert.equal(
    partFields(linked).Footprint,
    footprintId,
    'Placement updates the shared schematic assignment.',
  );
  assert.deepEqual(placed.schematic.wires, withoutPCB.schematic.wires);
  await button('Layout').click();
  await canvas.waitFor();
  await button('Undo').click();
  await button('Source').click();
  assert.equal(
    (await readNativeProject(page)).pcb,
    null,
    'One undo removes the first footprint and implicit board together.',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Layout scale, copper zones/edit/undo, retained 3D, Source protections, footprint placement/drag, route/via/outline, save, annotations, history and compact themes passed.',
  );
} finally {
  await browser.close();
}
