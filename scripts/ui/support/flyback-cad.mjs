import { createTestOutput } from '../../test-support/output.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tsImport } from 'tsx/esm/api';
import {
  exampleModelBytes,
  prepareExampleFootprints,
} from '../../../server/example-footprints.mjs';
import { createLibraryService } from '../../../server/library/service.mjs';
import { preparedStepMeshes } from '../../../server/step-previews.mjs';
import { atomicWrite } from '../../../server/atomic-write.mjs';
import { createEnclosureStep } from '../../../server/assembly/enclosure-step.mjs';

const require = createRequire(import.meta.url);
const { readNativeProject, writeNativeProject } = require('../../../electron/native-project.cjs');
const source = path.resolve('examples/emc-flyback/emc-flyback.kicad_pro');

// This fixture opens the Home project read-only. Only the test's in-memory CAD collection is removed.
export async function flybackFixture(installed = false) {
  const { projectFromNativeFiles } = await tsImport(
    '../../../lib/project/model.ts',
    import.meta.url,
  );
  const { modelCadFromProject, withModelCad } = await tsImport(
    '../../../lib/assembly/cad/geometry.ts',
    import.meta.url,
  );
  const { flybackMachiningSteps } = await tsImport(
    '../../emc-flyback-model-cad.ts',
    import.meta.url,
  );
  const native = await readNativeProject(source);
  const example = projectFromNativeFiles(native);
  const reference = modelCadFromProject(example).objects;
  const project = withModelCad(example, null);
  const fpNames = new Map(project.schematic.parts.map((p) => [p.id, p.ref]));
  const links = new Map(
    project.pcb.footprints.map((fp) => [fp.id, fpNames.get(fp.symbolId) ?? fp.reference]),
  );
  const steps = flybackMachiningSteps(
    { x: 100, y: 88 },
    project.pcb.thickness,
    'openpe',
    () => randomUUID(),
    (ref) => [...links].find(([, name]) => name === ref)[0],
  );
  assert.equal(steps.length, 33);
  await createTestOutput('test-results/model-cad');
  const dir = await mkdtemp(
    path.resolve(
      installed ? 'test-results/model-cad/emc-edges-' : 'test-results/model-cad/emc-redraw-',
    ),
  );
  console.log('EMC drawing evidence', dir);
  const details = new Map();
  const service = createLibraryService({
    dataDir: path.resolve('test-results/model-cad/assembly-library'),
  });
  try {
    for (const id of new Set(project.pcb.footprints.map((fp) => fp.libraryId)))
      details.set(id, await service.request({ action: 'detail', kind: 'footprints', id }));
  } finally {
    service.close();
  }
  const route = async (route, url) => {
    const id = url.searchParams.get('id');
    if (url.pathname === '/api/libraries/footprints')
      return route.fulfill({ json: details.get(id) });
    const descriptor = details.get(id).models[Number(url.searchParams.get('index'))];
    const bytes = await exampleModelBytes(id, descriptor.path);
    const meshes = await preparedStepMeshes(bytes, undefined, true);
    assert.ok(meshes, 'Missing prepared model for ' + id);
    return route.fulfill({
      contentType: 'application/json',
      body: Buffer.concat([Buffer.from('{"meshes":'), meshes, Buffer.from('}')]),
    });
  };
  if (installed) return { project: example, route, dir };
  async function verify(files, gui) {
    const kiCadFiles = (data) =>
      data.files
        .filter((file) => file.encoding !== 'fcstd')
        .sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(
      kiCadFiles(files),
      kiCadFiles(native),
      'Assembly edits preserve every KiCad byte.',
    );
    assert.equal(files.files.filter((file) => file.encoding === 'fcstd').length, 1);
    assert.deepEqual(
      gui,
      reference.map((body, i) => ({ ...body, id: gui[i].id })),
    );
    assert.equal(new Set(gui.map((b) => b.id)).size, 33);
    assert.equal(gui.filter((b) => b.footprintId).length, 15);
    const destination = path.join(dir, 'project', files.entry);
    await mkdir(path.dirname(destination));
    await prepareExampleFootprints(projectFromNativeFiles(files), destination);
    await writeNativeProject(destination, files, atomicWrite);
    const saved = projectFromNativeFiles(await readNativeProject(destination));
    assert.deepEqual(modelCadFromProject(saved).objects, gui);
    for (const file of kiCadFiles(native)) {
      const expected = await readFile(path.join(path.dirname(source), file.name));
      const actual = await readFile(path.join(path.dirname(destination), file.name));
      assert.ok(actual.equals(expected), file.name + ' must retain its original bytes.');
    }
    // Native KiCad text does not include STEP sidecars. Check the actual
    // destination so a warm model cache cannot hide a missing package.
    const models = new Set();
    assert.equal(saved.pcb.footprints.length, 88);
    for (const fp of saved.pcb.footprints) {
      assert.ok(fp.models?.length);
      for (const model of fp.models) {
        assert.match(model.path, /^\$\{KIPRJMOD\}\/models\/[\w.-]+\.step$/);
        if (models.has(model.path)) continue;
        const file = model.path.slice('${KIPRJMOD}/'.length);
        const data = await readFile(path.join(path.dirname(destination), file));
        const pinned = await exampleModelBytes(fp.libraryId, model.path);
        assert.ok(pinned && data.equals(pinned), 'Unexpected component STEP bytes for ' + file);
        models.add(model.path);
      }
    }
    assert.equal(models.size, 30);
    const bytes = await createEnclosureStep(saved);
    assert.equal((bytes.toString('ascii').match(/MANIFOLD_SOLID_BREP\(/g) ?? []).length, 33);
    const occt = await require('occt-import-js')();
    const imported = occt.ReadStepFile(bytes, {
      linearUnit: 'millimeter',
      linearDeflectionType: 'absolute_value',
      linearDeflection: 0.01,
      angularDeflection: 0.1,
    });
    assert.ok(imported.success);
    assert.equal(imported.meshes.length, 33);
    await writeFile(path.join(dir, 'emc-flyback-enclosure.step'), bytes);
    assert.deepEqual(await readNativeProject(source), native);
    console.log('Reopened native GUI assembly with 30 component models and 33 STEP solids', dir);
  }
  return { project, steps, links, route, verify, dir };
}

/** Fit must leave the entire enclosure visible after working close up on one slot. */
export async function checkAssemblyFrame(page) {
  const { count, extent } = await page.evaluate(() => {
    const ids = new Set();
    const point = new window.THREE.Vector3();
    let extent = 0;
    window.scene.traverseVisible((node) => {
      if (!node.isMesh || !node.userData.modelCadId || node.userData.modelCadPreview) return;
      ids.add(node.userData.modelCadId);
      const positions = node.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        point
          .fromBufferAttribute(positions, i)
          .applyMatrix4(node.matrixWorld)
          .project(window.camera);
        extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y));
      }
    });
    return { count: ids.size, extent };
  });
  assert.equal(count, 33);
  assert.ok(extent > 0.4 && extent < 1, 'Enclosure projected extent ' + extent);
}

export async function checkSketchCut({ page, button, screenPoint, solids, waitObjects }) {
  const native = () => page.evaluate(() => window.cad.core.getNativeFiles());
  const before = await native();
  const workspace = page.getByRole('region', { name: 'Sketch tools' });
  const settings = workspace.getByRole('complementary');
  const toggle = button('Toggle right sidebar');
  await toggle.click();
  await button('Create sketch').click();
  await page.getByRole('region', { name: 'Feature settings' }).waitFor();
  assert.equal(await button('XY plane').count(), 1);
  assert.ok(await page.getByRole('combobox', { name: 'Boolean operations' }).isDisabled());
  assert.equal(await page.getByRole('combobox', { name: 'Sketch plane', exact: true }).count(), 0);
  await button('XZ plane').click();
  assert.equal(await button('XZ plane').getAttribute('aria-pressed'), 'true');
  const offset = page.getByLabel('Sketch plane offset (mm)', { exact: true });
  await offset.focus();
  await offset.fill('88');
  await button('Start sketch').click();
  await page.getByRole('group', { name: 'Sketch dimensions and references' }).waitFor();
  const a = await screenPoint({ x: 90, y: 88, z: -7.2 });
  const b = await screenPoint({ x: 110, y: 88, z: 8.8 });
  await button('Close sketch settings').click();
  assert.ok(await settings.isHidden());
  assert.ok(await button('Exit sketch').isVisible());
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  assert.ok(await settings.isHidden());
  assert.ok(await button('Finish sketch').isEnabled());
  await button('Show sketch settings').click();
  assert.ok(await settings.isVisible());
  assert.equal(await button('Edit horizontal dimension').count(), 0);
  assert.equal(await page.locator('.pcb-object-stage .model-tool-popup').count(), 1);
  assert.equal(await page.locator('.model-properties-dock').isVisible(), false);
  for (const name of ['Place box', 'Measure distance']) assert.ok(await button(name).isDisabled());
  const history = page.locator('.pcb-object-toolbar .editor-history-actions');
  assert.ok(await history.evaluate((group) => group.inert));
  for (const name of ['Undo', 'Redo'])
    assert.ok(await history.locator(`[aria-label="${name}"]`).isDisabled(), name);
  for (const name of ['Visualization', 'Selection', 'Extrude sketch'])
    assert.equal(await button(name).count(), 0, name);
  await button('Measure sketch').click();
  for (const name of ['Finish sketch', 'Draw rectangle', 'Undo sketch edit', 'Clear sketch'])
    assert.equal(await button(name).count(), 0, name);
  await toggle.click();
  assert.ok(await workspace.isVisible());
  assert.equal(await page.locator('.model-properties-dock .model-tool-popup').count(), 0);
  await workspace.getByRole('region', { name: 'Sketch measurement' }).waitFor();
  assert.deepEqual(await native(), before);
  await button('Edit horizontal dimension').click();
  await page.getByLabel('Sketch width (mm)', { exact: true }).and(page.locator(':focus')).waitFor();
  await button('Update contour').click();
  await button('Finish sketch').click();
  await button('Extrude sketch').click();
  const distance = page.getByLabel('Extrusion distance (mm)', { exact: true });
  await distance.focus();
  await distance.fill('3');
  await button('Create solid').click();
  await waitObjects(1);
  const stock = (await solids())[0];
  assert.deepEqual(stock.size, { x: 20, y: 16, z: 3 });
  assert.equal(stock.kind, 'extrusion');
  const uncut = await native();
  await button('Sketch cut').click();
  const diameter = page.getByLabel('Feature Diameter (mm)', { exact: true });
  await diameter.focus();
  await diameter.fill('3.4');
  const center = page.getByLabel('Feature Center X (mm)', { exact: true });
  await center.fill('2');
  await button('Finish sketch').click();
  await workspace.waitFor({ state: 'hidden' });
  assert.equal(await button('Apply cut').count(), 0);
  await button('Extrude sketch').click();
  assert.deepEqual(await native(), uncut);
  await button('Apply cut').click();
  await page.waitForFunction(() => window.cad.state().modelCad?.objects[0].kind === 'boolean');
  const machined = (await solids())[0];
  assert.equal(machined.id, stock.id);
  assert.deepEqual(machined.rotation, stock.rotation);
  assert.equal(machined.boolean.operands[0].shape.profile.kind, 'rectangle');
  assert.deepEqual(machined.boolean.operands[1].shape.size, { x: 3.4, y: 3.4, z: 5 });
  const withHole = await native();
  await button('Edit sketch').click();
  await page
    .getByRole('complementary', { name: 'Assembly sidebar' })
    .getByRole('group', { name: 'Draft profiles' })
    .getByRole('button', { name: /^Circle / })
    .click();
  assert.equal(Number(await center.inputValue()), 2);
  assert.equal(Number(await diameter.inputValue()), 3.4);
  await center.fill('3');
  await button('Close sketch settings').click();
  assert.ok(await center.isHidden());
  await button('Show sketch settings').click();
  assert.equal(Number(await center.inputValue()), 3);
  await button('Exit sketch').click();
  assert.deepEqual(await native(), withHole);
  await button('Undo').click();
  assert.deepEqual(await native(), uncut);
  await button('Undo').click();
  await waitObjects(0);
  assert.deepEqual(await native(), before);
}

export async function drawEnclosure({ page, button, part, capture: screenshot, screenPoint }) {
  const sheet = page.getByRole('complementary', { name: /^Feature (sketch|extrusion)$/ });
  const canvas = page.locator('.pcb-model-canvas');
  const overlay = page.getByRole('group', { name: 'Sketch dimensions and references' });
  const input = (label) => sheet.getByLabel('Feature ' + label + ' (mm)', { exact: true });
  async function enter(label, value) {
    const f = input(label);
    if (Number(await f.inputValue()) !== value) {
      await f.focus();
      await f.fill(String(value));
      assert.equal(Number(await f.inputValue()), value, label);
    }
  }
  async function select(label, option) {
    const select = sheet.getByRole('combobox', { name: label, exact: true });
    await select.scrollIntoViewIfNeeded();
    await select.click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
  async function capture(name) {
    await screenshot(name);
    const sheet = page.locator('.pcb-object-stage .model-tool-popup');
    const metrics = await sheet.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const frame = node.parentElement.getBoundingClientRect();
      return {
        left: Math.round(box.left - frame.left),
        top: Math.round(box.top - frame.top),
        clipped: [...node.querySelectorAll('input,button,[role=combobox]')]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width && (r.left < box.left - 1 || r.right > box.right + 1);
          })
          .map((el) => el.getAttribute('aria-label')),
      };
    });
    assert.deepEqual(metrics, { left: 12, top: 8, clipped: [] }, name);
  }
  const cover = part.material === 'pmma';
  await overlay.waitFor();
  if (cover) {
    // Drag a real rectangle on the current board before entering the exact drawing dimensions.
    const originalWidth = await input('Width').inputValue();
    const from = await screenPoint({ x: 55, y: 52, z: 0 });
    const to = await screenPoint({ x: 145, y: 124, z: 0 });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    assert.equal(Number(await input('Width').inputValue()), 90);
    assert.equal(Number(await input('Height').inputValue()), 72);
    await canvas.press('Control+z');
    assert.equal(await input('Width').inputValue(), originalWidth);
    await canvas.press('Control+Shift+z');
    assert.equal(Number(await input('Width').inputValue()), 90);
    assert.equal(Number(await input('Height').inputValue()), 72);
    await input('Width').focus();
    await input('Width').fill('9');
    await input('Width').fill('99');
    await button('Undo sketch edit').click();
    assert.equal(Number(await input('Width').inputValue()), 90);
    await button('Redo sketch edit').click();
    assert.equal(Number(await input('Width').inputValue()), 99);
  }
  async function section(width, height, center, radius) {
    await enter('Center X', 53);
    await enter(cover ? 'Center Y' : 'Center Z', center);
    await enter('Width', width);
    await enter('Height', height);
    if (radius) {
      await select('Profile corners', 'Fillet lower pair');
      await enter('Radius', radius);
    }
  }
  async function extrude(axis, depth, offset, next = true, cone = false) {
    await button('Finish sketch').click();
    await page.getByRole('region', { name: 'Feature settings' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Sketch tools' }).count(), 0);
    assert.equal(await button('Measure sketch').count(), 0);
    assert.equal(await input('Depth').count(), 0);
    if (depth === 94) await capture('01a-profile');
    await button('Extrude sketch').click();
    await enter('Depth', depth);
    await enter('Center ' + axis, offset);
    if (depth === 94 || depth === 3) {
      const arrow = page.getByRole('slider', { name: 'Extrusion depth', exact: true });
      await arrow.waitFor({ timeout: 5000 });
      await arrow.press('ArrowUp');
      assert.equal(Number(await input('Depth').inputValue()), depth + 0.5);
      await button('Undo extrusion edit').click();
      assert.equal(Number(await input('Depth').inputValue()), depth);
      assert.equal(Number(await input('Center ' + axis).inputValue()), offset);
      await capture(cover ? '04b-lid-extrusion' : '01a-stock-extrusion');
    }
    if (cone) {
      await enter('Base Ø', 8.5);
      await enter('End Ø', 3);
      await enter('Taper depth', 2.75);
      await enter('Taper Z', -2.625);
      await input('Taper Z').blur();
      assert.equal(Number(await input('Taper Z').inputValue()), -2.625);
    }
    await button(next ? 'Keep and sketch another cut' : 'Set cut').click();
  }
  await section(112, cover ? 94 : 33, cover ? 47 : 13.5, cover ? 0 : 6);
  if (!cover) {
    const width = input('Width');
    await width.focus();
    await width.fill('');
    assert.equal(await width.inputValue(), '');
    assert.ok(await button('Finish sketch').isDisabled(), await sheet.innerText());
    await width.press('Escape');
    assert.equal(Number(await width.inputValue()), 112);
    await width.evaluate((input) =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          keyCode: 229,
          bubbles: true,
          isComposing: true,
        }),
      ),
    );
    await overlay.waitFor();
  }
  await extrude(cover ? 'Z' : 'Y', cover ? 3 : 94, cover ? 31.5 : 47);
  const pillars = [
    [8, 4.5],
    [98, 4.5],
    [8, 89.5],
    [98, 89.5],
  ];
  if (!cover) {
    await button('Sketch rectangle').click();
    await select('Profile plane', 'XZ');
    await section(106, 32, 16, 3);
    await capture('01-channel-section');
    const viewport = page.viewportSize();
    try {
      await page.setViewportSize({ width: 840, height: 600 });
      const profiles = page.getByRole('group', { name: 'Draft profiles' });
      assert.equal(await profiles.getByRole('button').count(), 2);
      await page.waitForFunction(
        () => {
          const row = document.querySelector('[aria-label="Draft profiles"] [aria-current=true]');
          if (!row) return false;
          const a = row.getBoundingClientRect(),
            b = row.parentElement.getBoundingClientRect();
          return a.height <= 32 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
        },
        undefined,
        { timeout: 3500 },
      );
      assert.ok(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await capture('01c-compact-sketch');
      const height = (await sheet.boundingBox()).height;
      assert.ok(height < 160, 'The channel fields share rows on a 500 px drawing.');
      await button('Collapse tool settings').click();
      assert.ok((await sheet.boundingBox()).height < height / 2);
      await button('Expand tool settings').click();
      assert.equal(Number(await input('Radius').inputValue()), 3);
    } finally {
      await page.setViewportSize(viewport);
    }
    await button('Measure sketch').click();
    await capture('01b-profile-measurement');
    await button('Edit radius dimension').click();
    await input('Radius').and(page.locator(':focus')).waitFor();
    await button('Measure sketch').click();
    await button('Edit horizontal dimension').focus();
    await page.keyboard.press('Enter');
    await input('Width').and(page.locator(':focus')).waitFor();
    await extrude('Y', 96, 47);
    await button('Sketch countersink').click();
    await button('Measure sketch').click();
    await button('Two points').click();
    const refs = page.getByRole('group', { name: 'Visualization', exact: true });
    const board = refs.getByRole('checkbox', { name: 'PCB layers in sketch' });
    const drill = await screenPoint({ x: 53.8, y: 53.8, z: 0 });
    await board.click();
    assert.equal(await board.isChecked(), false);
    await page.mouse.move(drill.x + 1, drill.y - 1);
    assert.equal(await overlay.getByText(/^MH1/).count(), 0);
    await board.click();
    assert.ok(await board.isChecked());
    const opacity = refs.getByRole('slider', { name: 'Sketch reference opacity' });
    await opacity.press('Home');
    await page.mouse.move(drill.x - 1, drill.y + 1);
    assert.equal(await overlay.getByText(/^MH1/).count(), 0);
    await opacity.fill('52');
    await button('Two points').click();
    for (const x of [53.8, 146.2]) {
      const location = await screenPoint({ x, y: 53.8, z: 0 });
      await page.mouse.click(location.x + 1, location.y + 1);
    }
    await overlay.getByText('92.4 mm', { exact: true }).waitFor();
    await capture('03b-mounting-distance');
    await page.keyboard.press('Escape');
    assert.equal(await overlay.locator('[data-measurement="distance"]').count(), 0);
    await page.mouse.move(drill.x, drill.y);
    await page.keyboard.press('Enter');
    const opposite = await screenPoint({ x: 53.8, y: 122.2, z: 0 });
    await page.mouse.move(opposite.x, opposite.y);
    await page.keyboard.press('Enter');
    await page.mouse.move(drill.x + 50, drill.y);
    await overlay.getByText('68.4 mm', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await input('Center X').waitFor();
    assert.equal(await overlay.locator('text').count(), 0);
    assert.equal(Number(await input('Center X').inputValue()), 53);
  }
  const holes = cover
    ? pillars
    : [[6.8, 12.8], [99.2, 12.8], [6.8, 81.2], [99.2, 81.2], [27.5, 62.3], ...pillars];
  for (const [index, [x, y]] of holes.entries()) {
    if (!cover && index < 5) {
      const drill = await screenPoint({ x: x + 47, y: y + 41, z: 0 });
      await page.mouse.move(drill.x + 1, drill.y - 1);
      await overlay.getByText('MH' + (index + 1) + ' · Ø3.2 mm', { exact: true }).waitFor();
      if (index === 0) {
        await page.keyboard.down('Alt');
        await page.mouse.move(drill.x - 1, drill.y);
        await overlay.getByText(/Ø3\.2 mm/).waitFor({ state: 'hidden' });
        await page.keyboard.up('Alt');
      }
      await page.mouse.click(drill.x + 1, drill.y - 1);
      assert.equal(Number(await input('Center X').inputValue()), x);
      assert.equal(Number(await input('Center Y').inputValue()), y);
    } else {
      await enter('Center X', x);
      await enter('Center Y', y);
    }
    await enter('Diameter', 3.4);
    if (!cover && index === 1) {
      await button('Measure sketch').click();
      const rim = await screenPoint({ x: 53.8 + 4.25, y: 53.8, z: 0 });
      await page.mouse.click(rim.x, rim.y);
      await overlay.getByText('Ø8.5 mm', { exact: true }).waitFor();
      assert.equal(await button('Edit diameter dimension').count(), 0);
      await button('Done measuring').click();
      assert.equal(Number(await input('Center X').inputValue()), x);
    }
    await extrude('Z', 5, cover ? 31.5 : -1.5, true, !cover);
  }
  if (cover) {
    await button('Sketch round-ended slot').click();
    for (const [x, y, length] of [
      [28, 11.5, 20],
      [41, 20, 20],
      [62, 32, 22],
      [62, 38, 32],
      [62, 44, 22],
    ]) {
      await enter('Center X', x);
      await enter('Center Y', y);
      await enter('Length', length);
      await enter('Width', 3);
      if (y === 44) {
        assert.equal(await overlay.locator('[data-outline="cut"]').count(), 8);
        await capture('05-vent-sketch');
        await button('Measure sketch').click();
        const ruler = page.getByRole('region', { name: 'Sketch measurement' });
        await ruler.getByText('Length', { exact: true }).waitFor();
        await ruler.getByText('22 mm', { exact: true }).waitFor();
        await capture('05b-vent-measurement');
        const first = await screenPoint({ x: 75, y: 51, z: 22.7 });
        assert.ok(
          await canvas.evaluate(
            (el, point) => el.contains(document.elementFromPoint(point.x, point.y)),
            first,
          ),
          'The ruler leaves the upper vent available for picking.',
        );
        await page.mouse.click(first.x, first.y);
        await ruler.getByText('20 mm', { exact: true }).waitFor();
        assert.equal(await button('Edit horizontal dimension').count(), 0);
        await button('Done measuring').click();
        assert.equal(Number(await input('Length').inputValue()), 22);
      }
      await extrude('Z', 5, 31.5, y !== 44);
    }
  } else {
    await button('Sketch open slot').click();
    for (const [x, centers] of [
      [-1.5, [22.55, 40.75, 64.8]],
      [107.5, [22.55, 38.6]],
    ]) {
      for (const y of centers) {
        await enter('Center Y', y);
        await enter('Root Z', 15.1);
        await enter('Width', 12);
        await enter('Opening', 16.9);
        if (y === 64.8) await capture('02-channel-openings');
        await extrude('X', 5, x);
      }
    }
    await button('Sketch circle').click();
    await select('Profile plane', 'XY');
    const tap = await screenPoint({ x: 69.74, y: 90.68, z: 0 });
    await page.mouse.click(tap.x - 2, tap.y + 1);
    await overlay.getByText(/^Q1 · Ø/).waitFor();
    assert.equal(Number(await input('Center X').inputValue()), 22.74);
    assert.equal(Number(await input('Center Y').inputValue()), 49.68);
    await enter('Diameter', 2.5);
    await capture('03-floor-bores');
    await extrude('Z', 5, -1.5, false);
  }
}
