import { selectCanvasMode } from '../../test-support/visualization.mjs';
import { formatTestProjectSource } from '../../test-support/project-source.mjs';
import {
  parseProject,
  serializeProject,
  projectNativeFiles,
  projectFromNativeFiles,
} from '../../../server/generated/project-format.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
// Native KiCad net numbers/names are reparsed into derived net IDs. Compare
// physical objects independently while checking renamed connectivity explicitly.
const physicalItems = (items) =>
  JSON.parse(JSON.stringify(items, (key, value) => (key === 'netId' ? undefined : value)));
const documentBoard = (project) => {
  const board = structuredClone(project.pcb);
  board.footprints = physicalItems(board.footprints);
  board.tracks = physicalItems(board.tracks);
  board.vias = physicalItems(board.vias);
  board.zones = physicalItems(board.zones);
  return board;
};
import assert from 'node:assert/strict';
import { mountLayout } from '../support/layout-workspace.mjs';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';
import {
  fillSource,
  readSource,
  readNativeProject,
  fillNativeProject,
  selectSourceFile,
} from '../../source-editor-test-helpers.mjs';

// Isolated full workspace: no Electron, provider, solver or native file access.
const { child, children, parseSExpr, val } = await tsImport(
  '../../../lib/kicad/sexpr.ts',
  import.meta.url,
);
const fixture = parseProject(formatTestProjectSource());
// This test exercises physical package synchronization, so assign the source
// embedded packages explicitly rather than treating virtual parts as physical.
for (const footprint of fixture.pcb.footprints) {
  const part = fixture.schematic.parts.find((part) => part.id === footprint.symbolId);
  (part.fields ??= {}).Footprint = footprint.libraryId;
}
const source = serializeProject(
  projectFromNativeFiles(projectNativeFiles(fixture, 'layout.kicad_pro')),
);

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
let saved = source;
let footprintGate = null;
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1460, height: 900 } });
  const { button, canvas, errors } = await mountLayout(page, {
    source,
    save: (value) => {
      saved = value;
    },
    library: async (route, url) => {
      if (url.pathname === '/api/libraries/footprints') {
        if (url.searchParams.get('id') === 'Test:Unavailable')
          return route.fulfill({
            status: 404,
            json: { error: 'Assigned footprint is unavailable.' },
          });
        if (url.searchParams.has('id') && footprintGate) await footprintGate;
        return route.fulfill({
          json: url.searchParams.has('id')
            ? { ...footprintEntry, footprint, pads: ['1', '2'], models: [] }
            : { entries: [footprintEntry], libraries: ['Connector_PinHeader_2.54mm'], total: 1 },
        });
      }
      return route.fulfill({ status: 404 });
    },
  });
  assert.equal(await button('Update PCB from schematic').count(), 0);
  await page.waitForFunction(
    () => !document.body.innerText.includes('Loading assigned footprints'),
  );
  await button('Source').click();
  const baseline = await readNativeProject(page);
  await button('Layout').click();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  const owner = baseline.pcb.footprints[0];
  const reference = owner.graphics.find((graphic) => graphic.text?.property === 'Reference');
  const part = baseline.schematic.parts.find((part) => part.id === owner.symbolId);
  await canvas.locator(`[data-footprint-text="${reference.id}"] text`).click();
  const content = page.getByRole('textbox', { name: 'Text content', exact: true });
  assert.equal(await content.inputValue(), part.ref);
  await content.fill('R97');
  await content.dispatchEvent('compositionstart');
  await content.press('Escape');
  assert.equal(await content.inputValue(), 'R97');
  await content.dispatchEvent('compositionend');
  await content.press('Enter');
  await button('Source').click();
  const renamedPart = await readNativeProject(page);
  assert.equal(renamedPart.schematic.parts.find(({ id }) => id === part.id).ref, 'R97');
  const renamedReference = renamedPart.pcb.footprints
    .find(({ id }) => id === owner.id)
    .graphics.find(({ id }) => id === reference.id);
  assert.deepEqual(renamedReference.start, reference.start);
  const boardFile = renamedPart.nativeFiles.files.find(({ name }) => name === 'layout.kicad_pcb');
  const nativeBoard = parseSExpr(boardFile.source);
  const nativeFootprint = children(nativeBoard, 'footprint').find(
    (item) => val(child(item, 'uuid')) === owner.id,
  );
  const nativeReference = children(nativeFootprint, 'property').find(
    (item) => val(item) === 'Reference',
  );
  assert.equal(val(nativeReference, 2), 'R97');
  await button('Layout').click();
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(await readNativeProject(page), baseline);
  await button('Layout').click();
  console.log('Footprint Reference text edits both native files and undoes in one step.');

  await selectCanvasMode(page, 'Annotation');
  await canvas.locator('[data-pad-id]').first().click();
  await page
    .getByRole('textbox', { name: 'Annotation comment' })
    .fill('Preserve this placement during schematic changes.');
  await button('Add').click();
  const screenshot = await page.locator('.annotation-attachments img').first().getAttribute('src');
  await button('Source').click();
  const edited = structuredClone(baseline);
  edited.schematic.labels[0].text = 'RENAMED_INPUT';
  await fillNativeProject(page, edited);
  await button('Layout').click();
  await button('Source').click();
  const renamed = await readNativeProject(page);
  assert.ok(documentBoard(renamed).nets.some((n) => n.name === 'RENAMED_INPUT'));
  assert.deepEqual(documentBoard(renamed).footprints, documentBoard(baseline).footprints);
  assert.deepEqual(documentBoard(renamed).tracks, documentBoard(baseline).tracks);
  assert.deepEqual(documentBoard(renamed).vias, documentBoard(baseline).vias);
  assert.equal(
    await page.locator('.annotation-attachments img').first().getAttribute('src'),
    screenshot,
  );
  await button('Layout').click();
  await selectCanvasMode(page, 'Interaction');
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    baseline,
    'One undo restores both schematic and PCB.',
  );
  await button('Layout').click();
  await button('Redo').click();
  await canvas.press('Control+s');
  await page.waitForFunction(() => window.layoutSaveCount === 1);
  const savedProject = projectFromNativeFiles(
    projectNativeFiles(parseProject(saved), 'layout.kicad_pro'),
  );
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(
    savedProject.nativeFiles.files.toSorted(byName),
    renamed.nativeFiles.files.toSorted(byName),
  );
  await button('Source').click();
  const assigned = structuredClone(renamed);
  const added = structuredClone(assigned.schematic.parts[0]);
  added.id = '00000000-0000-4000-8000-000000000099';
  added.ref = 'R99';
  added.x = 101.6;
  added.y = 101.6;
  added.fields = { Footprint: footprintId };
  delete added.raw;
  assigned.schematic.parts.push(added);
  let releaseFootprint;
  footprintGate = new Promise((resolve) => {
    releaseFootprint = resolve;
  });
  await fillNativeProject(page, assigned);
  await button('Layout').click();
  await page.getByText('Loading assigned footprints…', { exact: true }).waitFor();
  await button('Source').click();
  await selectSourceFile(page, 'layout.kicad_sch');
  await fillSource(page, '(kicad_sch invalid pending draft');
  releaseFootprint();
  footprintGate = null;
  await page.waitForTimeout(100);
  assert.equal(
    await readSource(page),
    '(kicad_sch invalid pending draft',
    'A late footprint response never overwrites Source.',
  );
  await fillNativeProject(page, renamed);
  await button('Layout').click();
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    renamed,
    'A stale request cannot restore a discarded component.',
  );
  await fillNativeProject(page, assigned);
  await button('Layout').click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="layout-canvas"] [data-pad-id]').length > 4,
  );
  await button('Source').click();
  const populated = await readNativeProject(page);
  assert.equal(
    documentBoard(populated).footprints.length,
    documentBoard(renamed).footprints.length + 1,
  );
  assert.deepEqual(
    documentBoard(populated).footprints.slice(0, documentBoard(renamed).footprints.length),
    documentBoard(renamed).footprints,
  );
  assert.deepEqual(documentBoard(populated).tracks, documentBoard(renamed).tracks);
  assert.equal(documentBoard(populated).footprints.at(-1).symbolId, added.id);
  assert.equal(documentBoard(populated).footprints.at(-1).libraryId, footprintId);
  assert.equal(
    await page.locator('.annotation-attachments img').first().getAttribute('src'),
    screenshot,
  );
  await button('Layout').click();
  await button('Undo').click();
  await button('Source').click();
  assert.deepEqual(
    await readNativeProject(page),
    renamed,
    'Footprint loading coalesces into the original edit.',
  );
  await selectSourceFile(page, 'layout.kicad_sch');
  await fillSource(page, '(kicad_sch invalid draft');
  await button('Layout').click();
  assert.equal(await canvas.isVisible(), false);
  assert.equal(await readSource(page), '(kicad_sch invalid draft');
  const unavailable = structuredClone(renamed);
  (unavailable.schematic.parts[0].fields ??= {}).Footprint = 'Test:Unavailable';
  await fillNativeProject(page, unavailable);
  await button('Layout').click();
  await page.getByRole('alert').filter({ hasText: 'Assigned footprint is unavailable.' }).waitFor();
  const beforeFailedSave = saved;
  await canvas.press('Control+s');
  await page.getByText('Assigned footprint is unavailable.', { exact: true }).waitFor();
  assert.equal(saved, beforeFailedSave, 'An unresolved package cannot be saved as synchronized.');
  await button('Source').click();
  assert.deepEqual(
    documentBoard(await readNativeProject(page)),
    documentBoard(renamed),
    'Failed loads preserve the complete previous board.',
  );
  await fillNativeProject(page, renamed);
  await button('Layout').click();
  await page.screenshot({ path: `${uiOutput}/layout-auto-sync.png` });
  assert.deepEqual(errors, []);
  console.log(
    'Automatic PCB connectivity, assigned footprint loading, single-step undo, save, Source protection and immutable annotations passed.',
  );
} finally {
  await browser.close();
}
