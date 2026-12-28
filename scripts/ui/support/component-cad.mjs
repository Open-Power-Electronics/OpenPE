import { createTestOutput } from '../../test-support/output.mjs';
import { chooseSolidOperation } from './model-tools.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startServer } from '../../../server/index.mjs';
import { FileGrants } from '../../../electron/file-grants.cjs';
import { readNativeProject } from '../../../electron/native-project.cjs';

const source = path.resolve('examples/emc-flyback/emc-flyback.kicad_pro');
const grants = new FileGrants();

export async function loadModelExample(page) {
  const fixture = { native: await readNativeProject(source), fileId: grants.create(source) };
  await page.evaluate((value) => {
    window.componentFixture = value;
  }, fixture);
}

export async function verifyComponentCad({
  page,
  drawing,
  button,
  combo,
  selected,
  typeTab,
  choose,
  drawingName,
  loadModelFootprint,
  clickDrawing,
  open,
  apply,
  state,
  initialState,
  errors,
}) {
  await createTestOutput('test-results/model-cad');
  const dir = await mkdtemp(path.resolve('test-results/model-cad/component-MH1-'));
  console.log('Component CAD evidence', dir);
  const service = await startServer({
    dataDir: path.join(dir, 'service'),
    componentModelFiles: { resolve: (id) => grants.location(id) },
  });
  const staged = [];
  let previewCount = 0;
  let imported = false;
  const capture = (name) =>
    drawing.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
  try {
    page.setDefaultTimeout(20000);
    // Keep service authentication in this test process. Forward only these
    // specific requests from the isolated renderer to the test's own host.
    await page.route(
      (url) =>
        url.origin === 'http://localhost' &&
        ['/api/component-model', '/api/component-model/draw', '/api/model-cad/preview'].includes(
          url.pathname,
        ),
      async (route) => {
        const request = route.request();
        const endpoint = new URL(request.url()).pathname;
        const response = await fetch(service.base + endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': service.token },
          body: request.postData(),
        });
        const json = await response.json();
        if (!response.ok) errors.push(endpoint + ' ' + json.error);
        else if (endpoint === '/api/component-model/draw')
          staged.push({ ...request.postDataJSON(), path: json.path });
        else if (endpoint === '/api/component-model') imported = !!json.meshes.length;
        else previewCount++;
        await route.fulfill({ json, status: response.status });
      },
    );
    const native = () => page.evaluate(() => window.componentDrawing.native());
    const before = await native();
    const previewFor = (matches) =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/model-cad/preview') &&
          response.ok() &&
          matches(response.request().postDataJSON().object),
      );
    await open('step');
    const canvas = drawing.locator('canvas[aria-label="3D model preview"]');
    await canvas.waitFor();
    const feature = drawing.getByRole('region', { name: 'Feature settings' });
    const field = (name) => drawing.getByLabel(name, { exact: true });
    const mm = (name) => field(name + ' (mm)');
    // Start from a blank, unlinked drawing. Exercise the pointer path before
    // opening the example package and clear only these local actions with Undo.
    const grid = await selected('Model grid');
    await choose('Model grid', '0.01 mm');
    await canvas.press('Home');
    await button('Create sketch').click();
    await button('Start sketch').click();
    await button('Close sketch settings').click();
    assert.ok(await button('Exit sketch').isVisible());
    const area = await canvas.boundingBox();
    const x = area.x + area.width / 2,
      y = area.y + area.height / 2;
    await page.mouse.move(x - 160, y - 146);
    await page.mouse.down();
    await page.mouse.move(x + 170, y + 97, { steps: 8 });
    await page.mouse.up();
    await button('Select sketch contour').click();
    const centerY = mm('Sketch center y');
    assert.ok(Number(await centerY.inputValue()) > 0, 'STEP positive Y points up');
    assert.ok(
      !Number.isInteger(2 * Number(await mm('Sketch width').inputValue())),
      'Model grid remains finer than 0.5 mm',
    );
    await mm('Sketch center x').fill('0.2');
    await centerY.fill('0.35');
    await mm('Sketch width').fill('6');
    await mm('Sketch height').fill('4');
    await button('Update contour').click();
    await choose('Edit sketch corners', 'Fillet');
    await mm('Sketch fillet radius').fill('0.3');
    await choose('Sketch corner treatment', 'Chamfer');
    assert.equal(Number(await mm('Sketch chamfer distance').inputValue()), 0.3);
    await capture('00a-corners');
    await button('Update contour').click();
    await button('Finish sketch').click();
    assert.equal(await button('Measure sketch').count(), 0);
    await button('Fit profile').click();
    await capture('00b-finished');
    await button('Extrude sketch').click();
    await mm('Extrusion distance').fill('3');
    await button('Create solid').click();
    await feature.waitFor({ state: 'hidden' });
    await button('Edit sketch').waitFor();
    await button('Top view').click();
    await canvas.press('Home');
    await capture('00c-hand-drawn');
    await button('Sketch cut').click();
    await mm('Feature Diameter').fill('1.2');
    await mm('Feature Center X').fill('1');
    await mm('Feature Center Y').fill('-0.5');
    await button('Finish sketch').click();
    assert.equal(await mm('Feature Depth').count(), 0);
    await button('Extrude sketch').click();
    assert.equal(Number(await mm('Feature Depth').inputValue()), 5);
    await button('Apply cut').click();
    await feature.waitFor({ state: 'hidden' });
    await button('Edit sketch').waitFor();
    await button('Isometric view').click();
    await canvas.press('Home');
    await capture('00d-cut');
    await button('Undo drawing').click();
    await button('Redo drawing').click();
    await button('Undo drawing').click();
    await button('Undo drawing').click();
    assert.equal(await combo('Selected solid').count(), 0);
    await button('Add box').click();
    await button('Top view').click();
    await canvas.press('Home');
    await choose('Treat edges', 'Fillet');
    const boxRect = await canvas.boundingBox();
    const pixels = Math.min(boxRect.width, boxRect.height) / (1.2 * Math.hypot(4, 3, 2));
    const boxX = boxRect.x + boxRect.width / 2,
      boxY = boxRect.y + boxRect.height / 2;
    await page.mouse.click(boxX + 0.9 * pixels, boxY - 1.5 * pixels);
    await mm('Fillet radius').fill('0.25');
    const bevel = previewFor(
      (object) =>
        object.edgeTreatment?.kind === 'chamfer' && object.edgeTreatment.distanceMm === 0.25,
    );
    await choose('Edge treatment', 'Chamfer');
    assert.equal(Number(await mm('Chamfer distance').inputValue()), 0.25);
    assert.ok(await button('Apply chamfer').isEnabled());
    await button('Isometric view').click();
    await bevel;
    const sheet = drawing.locator('.model-tool-popup');
    assert.equal(await sheet.count(), 1);
    assert.equal(await drawing.locator('.drawing-properties .model-tool-popup').count(), 0);
    const anchor = await sheet.boundingBox();
    assert.ok(Math.abs(anchor.x - boxRect.x - 12) < 2 && Math.abs(anchor.y - boxRect.y - 8) < 2);
    assert.ok(anchor.height<=46);
    assert.equal(await sheet.locator('header, [aria-label="Add edge"]').count(),0);
    assert.equal(Number(await mm('Chamfer distance').inputValue()), 0.25);
    await capture('00e-edge');
    await button('Apply chamfer').click();
    await drawing
      .getByRole('complementary', { name: 'Edge treatment settings' })
      .waitFor({ state: 'hidden' });
    await choose('Treat edges', 'Chamfer');
    assert.equal(Number(await mm('Chamfer distance').inputValue()), 0.25);
    await button('Cancel').click();
    await button('Undo drawing').click();
    assert.equal(await selected('Selected solid'), 'Box');
    await button('Add cylinder').click();
    await field('Diameter').fill('1.5');
    await field('Height').fill('4');
    await field('Center X').fill('1');
    await choose('Selected solid', 'Box 1');
    await button('Top view').click();
    await chooseSolidOperation(page, 'Union');
    await page.mouse.click(boxX + pixels, boxY);
    const combined = previewFor((object) => object.boolean?.operation === 'difference');
    await choose('Boolean operation', 'Difference');
    await button('Isometric view').click();
    await combined;
    await capture('00f-boolean');
    await button('Combine solids').click();
    await drawing
      .getByRole('complementary', { name: 'Boolean settings' })
      .waitFor({ state: 'hidden' });
    assert.equal(await selected('Selected solid'), 'Solid');
    await typeTab('Geometry').click();
    await button('Machining parameters').click();
    const parameters = drawing
      .getByRole('tabpanel', { name: 'Geometry', exact: true })
      .getByRole('complementary', { name: 'Stock and cuts' });
    await parameters.waitFor();
    assert.equal(await drawing.locator('.model-tool-popup:visible').count(), 0);
    const dimensions = await Promise.all(
      ['Length', 'Width', 'Height'].map((name) =>
        parameters.getByLabel(name, { exact: true }).boundingBox(),
      ),
    );
    assert.ok(dimensions.every((box) => Math.abs(box.y - dimensions[0].y) < 1));
    await capture('00g-parameters');
    await button('Cancel machining').click();
    await button('Undo drawing').click();
    assert.equal(await selected('Selected solid'), 'Box 1');
    for (let i = 0; i < 10 && (await button('Undo drawing').isEnabled()); i++)
      await button('Undo drawing').click();
    assert.equal(await combo('Selected solid').count(), 0);
    await choose('Model grid', grid);
    assert.deepEqual(await native(), before);
    await Promise.all([
      page.waitForResponse('http://localhost/api/component-model'),
      loadModelFootprint(/\bMH1\b/),
    ]);
    assert.ok(imported);
    await drawingName.fill('MH1-Pillar');
    const work = drawing.getByRole('region', { name: 'Sketch tools' });
    const projection = button('Orthographic projection');
    await button('Isometric view').click();
    assert.equal(await drawing.locator('[data-model-view]').count(), 7);
    assert.deepEqual(
      await drawing
        .locator('[data-model-view] span')
        .evaluateAll((labels) =>
          labels
            .filter((label) => label.scrollWidth > label.clientWidth + 1)
            .map((label) => label.textContent),
        ),
      [],
    );
    assert.equal(await projection.getAttribute('aria-pressed'), 'true');
    await projection.click();
    assert.equal(await projection.getAttribute('aria-pressed'), 'false');
    await canvas.press('Home');
    await capture('01-model');
    await button('Create sketch').click();
    await feature.waitFor();
    assert.equal(await button('Add box').count(), 0);
    assert.equal(await button('Place drawing').isDisabled(), true);
    assert.equal(await button('XY plane').getAttribute('aria-pressed'), 'true');
    await mm('Sketch plane offset').fill('-1.6');
    await choose('Sketch profile', 'Hexagon with bore');
    assert.equal(Number(await mm('Bore diameter').inputValue()), 2.5);
    assert.equal(Number(await mm('Across flats').inputValue()), 5.5);
    await button('Use profile').click();
    await capture('01b-profile');
    await button('Extrude sketch').click();
    await mm('Extrusion distance').fill('8');
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 850, height: 658 });
    const handle = drawing.getByRole('slider', { name: 'Extrusion depth' });
    const fit = button('Fit extrusion');
    await fit.click();
    await handle.waitFor();
    await capture('01c-compact-extrusion');
    const arrow = await handle.boundingBox();
    const popup = await feature.boundingBox();
    assert.ok(arrow.y > popup.y + popup.height + 16, 'Fit leaves room below the tool sheet.');
    await fit.click();
    assert.ok(Math.abs((await handle.boundingBox()).y - arrow.y) < 1, 'Repeated Fit is stable.');
    await page.setViewportSize(viewport);
    await choose('Extrusion direction', 'Negative');
    await fit.click();
    await capture('02-extrude');
    await button('Create solid').click();
    await feature.waitFor({ state: 'hidden' });
    await button('Edit sketch').waitFor();
    assert.ok(previewCount > 0);
    assert.equal(await projection.getAttribute('aria-pressed'), 'false');
    await projection.click();
    await typeTab('Objects').click();
    const reference = drawing.getByRole('checkbox', { name: 'Imported models', exact: true });
    await reference.uncheck();
    assert.ok(await drawing.getByRole('checkbox', { name: 'Solids', exact: true }).isChecked());
    await capture('02a-objects');
    await reference.check();
    await typeTab('Views').click();
    assert.deepEqual(await native(), before);
    await button('Edit sketch').click();
    await work.waitFor();
    assert.equal(await combo('Selected solid').count(), 0);
    const bodyLabel = drawing
      .locator('.drawing-properties .editor-dock-header')
      .getByText('Solid', { exact: true });
    await bodyLabel.waitFor();
    const paused = drawing.getByRole('img', { name: 'Property edits paused' });
    assert.ok(await paused.isVisible());
    assert.ok(
      await bodyLabel.evaluate(
        (node) =>
          node.parentElement.getBoundingClientRect().right - node.getBoundingClientRect().right >=
          10,
      ),
    );
    assert.equal(await button('Extrude sketch').count(), 0);
    assert.equal(await projection.count(), 0);
    const overlay = drawing.getByRole('group', { name: 'Sketch dimensions and references' });
    await overlay.waitFor();
    assert.equal(await overlay.locator('[data-outline="profile"]').count(), 2);
    const layers = drawing.getByRole('group', { name: 'Visualization', exact: true });
    await layers.getByRole('checkbox', { name: 'Pads in sketch' }).waitFor();
    await layers.getByRole('checkbox', { name: 'Imported models in sketch' }).waitFor();
    await layers.getByRole('checkbox', { name: 'Grid in sketch' }).waitFor();
    const snaps = drawing.getByRole('group', { name: 'Selection', exact: true });
    assert.ok(await snaps.getByRole('checkbox', { name: 'Pad snap' }).isChecked());
    assert.ok(await snaps.getByRole('checkbox', { name: 'Grid snap' }).isChecked());
    await button('Align view to sketch').click();
    const profile = overlay.locator('[data-outline="profile"]').first();
    const sketchSheet = await work.boundingBox();
    assert.ok((await profile.boundingBox()).y > sketchSheet.y + sketchSheet.height + 8);
    await capture('03-sketch');
    await canvas.press('m');
    await button('Two points').click();
    await capture('04-measure');
    await canvas.press('Escape');
    await button('Finish sketch').click();
    await feature.waitFor();
    assert.equal(await work.count(), 0);
    assert.equal(await drawing.getByRole('group', { name: 'Draft profiles' }).count(), 0);
    assert.equal(await projection.count(), 1);
    assert.equal(await button('Update solid').count(), 0);
    assert.equal(await mm('Extrusion distance').count(), 0);
    await button('Extrude sketch').click();
    await mm('Extrusion distance').fill('7');
    await canvas.press('Escape');
    assert.equal(await button('Extrude sketch').count(), 1);
    await button('Edit sketch').click();
    await work.waitFor();
    await button('Finish sketch').click();
    await button('Extrude sketch').click();
    assert.equal(Number(await mm('Extrusion distance').inputValue()), 7);
    await mm('Extrusion distance').fill('8');
    await button('Update solid').click();
    await feature.waitFor({ state: 'hidden' });
    await button('Edit sketch').waitFor();
    assert.equal(await paused.count(), 0);
    await typeTab('Geometry').click();
    assert.equal(Number(await mm('Extrusion distance').inputValue()), 8);
    await capture('05-geometry');
    const bore = mm('Bore diameter');
    await bore.focus();
    await bore.fill('5.5');
    await bore.press('Enter');
    await drawing
      .getByRole('alert')
      .filter({ hasText: /Bore diameter/ })
      .waitFor();
    assert.ok(await button('Place drawing').isDisabled());
    await bore.press('Escape');
    await bore.fill('3');
    await bore.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    assert.ok(await button('Place drawing').isDisabled());
    await bore.press('Enter');
    await page.waitForFunction(() =>
      document.querySelector('button[aria-label="Place drawing"]:enabled'),
    );
    await button('Undo drawing').click();
    await typeTab('Geometry').click();
    await page.waitForFunction(
      () => Number(document.querySelector('input[aria-label="Bore diameter (mm)"]')?.value) === 2.5,
    );
    await typeTab('General').click();
    await typeTab('Objects').click();
    await reference.uncheck();
    await typeTab('Views').click();
    await canvas.press('Home');
    await capture('06-pillar');
    await button('Front view').click();
    await canvas.press('m');
    const measure = button('Measure distance');
    assert.equal(await measure.getAttribute('aria-pressed'), 'true');
    const rect = await canvas.boundingBox();
    const cx = rect.x + rect.width / 2,
      cy = rect.y + rect.height / 2;
    await page.mouse.click(cx, cy + 40);
    await page.mouse.move(cx, cy - 40);
    const resultLabel = drawing.locator('.measurement-distance');
    await resultLabel.waitFor();
    assert.match(await resultLabel.innerText(), /ΔZ [1-9]/);
    await canvas.press('Enter');
    const fixedReading = await resultLabel.innerText();
    await page.mouse.move(cx + 18, cy);
    assert.equal(await resultLabel.innerText(), fixedReading);
    await button('Isometric view').click();
    await projection.click();
    assert.equal(await resultLabel.innerText(), fixedReading);
    await capture('07-distance');
    await canvas.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
    assert.equal(await resultLabel.innerText(), fixedReading);
    await canvas.press('Escape');
    assert.equal(await resultLabel.count(), 0);
    await canvas.press('Escape');
    assert.equal(await measure.getAttribute('aria-pressed'), 'false');
    // A legal number of copies can still exceed the STEP request size.
    // Keep the entire array editable, with no partial project save.
    await drawing.getByRole('heading', { name: 'Linear array', exact: true }).waitFor();
    await field('Copies').fill('63');
    await field('Spacing X').fill('7');
    await button('Add copies').click();
    assert.equal(await selected('Selected solid'), 'Solid 64');
    await canvas.press('Home');
    await capture('07b-array');
    assert.ok(await button('Place drawing').isDisabled(), 'Reject oversized STEP before placing.');
    const requestError = drawing.getByRole('alert').filter({ hasText: /32 KiB STEP/ });
    await requestError.waitFor();
    const warning = await requestError.boundingBox();
    const view = await canvas.boundingBox();
    assert.ok(Math.abs(warning.x - view.x - 12) < 2 && Math.abs(warning.y - view.y - 8) < 2);
    await typeTab('Footprint').click();
    await button('Pad').click();
    await clickDrawing(0, 0);
    assert.ok(await button('Undo drawing').isEnabled());
    await assert.rejects(
      page.evaluate(() => window.componentDrawing.save()),
      /32 KiB STEP request limit/,
    );
    assert.equal(staged.length, 0);
    assert.deepEqual(await native(), before);
    assert.equal((await state()).undo, initialState.undo);
    await button('Undo drawing').click();
    await typeTab('Model').click();
    await requestError.waitFor();
    await button('Undo drawing').click();
    assert.equal(await selected('Selected solid'), 'Solid');
    assert.equal(await requestError.count(), 0);
    assert.ok(await button('Place drawing').isEnabled());
    assert.equal(staged.length, 0);
    assert.deepEqual(await native(), before);
    await apply();
    assert.equal(staged.length, 1);
    const { bodies, path: file } = staged[0];
    assert.equal(bodies.length, 1);
    const [body] = bodies;
    assert.equal(body.kind, 'boolean');
    assert.equal(body.boolean.operation, 'difference');
    assert.equal(body.boolean.operands[0].shape.profile.points.length, 6);
    assert.equal(body.boolean.operands[1].shape.size.x, 2.5);
    assert.deepEqual(body.position, { x: 0, y: 0, z: -5.6 });
    const bytes = await service.componentModels.read(file);
    const occt = await createRequire(import.meta.url)('occt-import-js')();
    const result = occt.ReadStepFile(bytes, null);
    assert.equal(result.success, true);
    assert.equal(result.meshes.length, 1);
    const points = result.meshes[0].attributes.position.array;
    const axis = (i) => points.filter((_, n) => n % 3 === i);
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' expected ' + b);
    near(Math.min(...axis(2)), -9.6);
    near(Math.max(...axis(2)), -1.6);
    near(Math.max(...axis(1)) - Math.min(...axis(1)), 5.5);
    const ys = axis(1);
    near(Math.min(...axis(0).map((x, i) => 2 * Math.hypot(x, ys[i]))), 2.5);
    await writeFile(path.join(dir, 'MH1-Pillar.step'), bytes);
    const saved = await page.evaluate(() => window.componentDrawing.reopened());
    const fp = saved.pcb.footprints.find((item) => item.reference === 'MH1');
    assert.equal(fp.models.at(-1).path, file);
    assert.equal((await state()).undo, initialState.undo + 1);
    await page.evaluate(() => window.componentDrawing.host.execute('history.undo'));
    assert.deepEqual(await native(), before);
    assert.deepEqual(errors, []);
    console.log(
      'PASS: Model drew a chamfered section and cut, edited a picked edge, combined two solids, measured in 3D and re-edited the EMC Flyback MH1 stand-off using the shared sketch and extrusion tools. The real local service produced an 8 mm hexagonal STEP body with 5.5 mm flats and 2.5 mm bore. Project undo restored the original bytes.',
    );
  } catch (error) {
    console.error('Browser errors', errors.slice(-4));
    console.error(
      'Current panel',
      (await drawing.innerText({ timeout: 1000 }).catch(() => '')).slice(-600),
    );
    await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await service.close();
  }
}
