import assert from 'node:assert/strict';
import path from 'node:path';
import { flybackInspector } from '../../test-support/flyback-inspector.mjs';
import { selectModelView, selectModelVisualizationTab } from '../../test-support/visualization.mjs';
import { chooseSolidOperation, setModelSelectionCategories } from './model-tools.mjs';

/** Real pointer gestures on the completed EMC assembly. The observed camera
 * only converts local dimensions into CSS hit positions. */
export async function checkFlybackEdges({
  page,
  button,
  canvas,
  preview,
  sidebar,
  state,
  screenPoint,
  clickWorld,
  settleCamera,
  dir,
}) {
  const capture = (name) =>
    preview.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
  const selected = sidebar.getByRole('region', { name: 'Edge properties', exact: true });
  const native = () => page.evaluate(() => window.cad.core.getNativeFiles());
  const before = await native();
  const original = await state();
  await page.setViewportSize({ width: 1141, height: 781 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.waitForFunction(
    () => {
      const ids = new Set();
      window.scene.traverseVisible((node) => {
        if (node.isMesh && node.userData.modelCadId && !node.userData.modelCadPreview)
          ids.add(node.userData.modelCadId);
      });
      return ids.size === 33;
    },
    undefined,
    { timeout: 60000 },
  );
  const filters = sidebar.getByRole('group', { name: 'Selection', exact: true });
  const face = sidebar.getByRole('region', { name: 'Face properties', exact: true });
  async function pickFace(location, name, curved = false) {
    const p = await screenPoint(location);
    await page.mouse.move(p.x, p.y);
    await page.waitForFunction(
      () => {
        let found = false;
        window.scene.traverseVisible((node) => {
          if (node.userData.modelCadFaceId && node.material?.color.getHex() === 0xffae38)
            found = true;
        });
        return found;
      },
      undefined,
      { timeout: 5000 },
    );
    await page.mouse.click(p.x, p.y);
    await face.getByText(name, { exact: true }).waitFor({ timeout: 4000 });
    await face.getByText(curved ? /^Curved face / : /^Planar face /).waitFor({ timeout: 4000 });
    assert.equal(await face.getByRole('combobox').count(), 0);
    await page.waitForFunction(
      () => {
        let selected = 0;
        window.scene.traverseVisible((node) => {
          if (node.userData.modelCadFaceId && node.material?.color.getHex() === 0x66b3ff)
            selected++;
        });
        return selected === 1;
      },
      undefined,
      { timeout: 3000 },
    );
    console.log('Face', await face.innerText());
  }
  async function treatment(name = 'Chamfer') {
    assert.equal(await sidebar.getByRole('button', { name: /^(Fillet|Chamfer)$/ }).count(), 0);
    await page.getByRole('combobox', { name: 'Treat edges', exact: true }).click();
    await page.getByRole('option', { name, exact: true }).click();
  }
  async function finishFace(index, count, shot, kind = 'chamfer') {
    const command = kind === 'fillet' ? 'Fillet' : 'Chamfer';
    const size = kind === 'fillet' ? 0.5 : 0.4;
    const panel = page.getByRole('complementary', { name: 'Edge treatment settings', exact: true });
    const distance = panel.getByLabel(
      kind === 'fillet' ? 'Fillet radius (mm)' : 'Chamfer distance (mm)',
      { exact: true },
    );
    await treatment(command);
    await distance.waitFor({ timeout: 3000 });
    assert.equal(await canvas.getAttribute('data-cad-selected-edges'), String(count));
    await distance.press('Escape');
    await face.waitFor({ timeout: 4000 });
    assert.deepEqual(await native(), before);
    await treatment(command);
    if (kind === 'fillet') assert.equal(await distance.inputValue(), '0.5');
    else await distance.fill(String(size));
    await page.waitForFunction(
      (id) => {
        let found = false;
        window.scene.traverseVisible((node) => {
          if (
            node.isMesh &&
            node.userData.modelCadId === id &&
            node.userData.modelCadPreview &&
            node.geometry.index?.count
          )
            found = true;
        });
        return found;
      },
      original.modelCad.objects[index].id,
      { timeout: 20000 },
    );
    assert.deepEqual(await native(), before);
    await capture(shot + '-preview');
    assert.equal(await preview.locator('.workbench-operation-notice [role="alert"]').count(), 0);
    await panel.getByRole('button', { name: 'Apply ' + kind, exact: true }).click();
    await panel.waitFor({ state: 'hidden', timeout: 20000 });
    const after = await state();
    assert.equal(after.undoDepth, original.undoDepth + 1);
    const [finish] = after.modelCad.objects[index].finishes;
    assert.equal(finish.distanceMm, size);
    assert.equal(finish.kind, kind);
    assert.equal(finish.edges.length, count);
    if (index === 1)
      assert.deepEqual(
        finish.edges.map((e) => e.lengthMm).sort((a, b) => a - b),
        [94, 94, 112, 112],
      );
    await capture(shot + '-applied');
    await button('Undo').click();
    assert.deepEqual(await native(), before);
    assert.equal((await state()).undoDepth, original.undoDepth);
    console.log('PASS: face-only', kind, size, 'mm, exterior edges', count);
  }
  async function checkChamfer() {
    const panel = page.getByRole('complementary', { name: 'Edge treatment settings', exact: true });
    const distance = panel.getByLabel('Chamfer distance (mm)', { exact: true });
    const apply = panel.getByRole('button', { name: 'Apply chamfer', exact: true });
    const previewReady = () =>
      page.waitForFunction(
        (id) => {
          let found = false;
          window.scene.traverseVisible((node) => {
            if (
              node.isMesh &&
              node.userData.modelCadId === id &&
              node.userData.modelCadPreview &&
              node.geometry.index &&
              node.geometry.index.count > 0
            )
              found = true;
          });
          return found;
        },
        original.modelCad.objects[0].id,
        { timeout: 20000 },
      );
    await treatment();
    await distance.waitFor({ timeout: 3000 });
    assert.ok(
      await distance.evaluate(
        (el) =>
          document.activeElement === el &&
          el.selectionStart === 0 &&
          el.selectionEnd === el.value.length,
      ),
      'Chamfer size should be ready to type',
    );
    assert.equal(
      await panel.locator('header, [aria-label="Add edge"], [aria-label="Selected edges"]').count(),
      0,
    );
    assert.equal(await canvas.getAttribute('data-cad-selected-edges'), '1');
    const strip = page.locator('.model-tool-popup:visible');
    const rect = await strip.boundingBox(),
      viewport = await canvas.boundingBox();
    console.log('Edge controls', rect);
    assert.ok(
      rect.width <= 350 &&
        rect.height <= 46 &&
        Math.abs(rect.x - viewport.x - 12) < 2 &&
        Math.abs(rect.y - viewport.y - 8) < 4,
    );
    assert.ok(await apply.isEnabled());
    await page.keyboard.type('0.6');
    assert.equal(Number(await distance.inputValue()), 0.6);
    await distance.evaluate((el) =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })),
    );
    await previewReady();
    assert.deepEqual(await native(), before);
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await selected.waitFor({ timeout: 3000 });
    assert.deepEqual(await native(), before);
    await treatment();
    await distance.fill('-0.2');
    assert.ok(await apply.isDisabled());
    await distance.fill('0.6');
    await previewReady();
    await capture('04a-chamfer-distance');
    await distance.press('Enter');
    await panel.waitFor({ state: 'hidden', timeout: 20000 });
    const initial = await state();
    assert.equal(initial.undoDepth, original.undoDepth + 1);
    const expected = structuredClone(original.modelCad);
    expected.objects[0].finishes = [
      {
        kind: 'chamfer',
        distanceMm: 0.6,
        edges: [
          { min: { x: -56, y: 47, z: -10.5 }, max: { x: -56, y: 47, z: 16.5 }, lengthMm: 27 },
        ],
      },
    ];
    assert.deepEqual(initial.modelCad, expected);
    assert.equal(initial.pcb, original.pcb);
    const finished = await native();
    assert.notDeepEqual(finished, before);
    const withoutAssembly = ({ files }) => files.filter((f) => f.encoding !== 'fcstd');
    assert.deepEqual(withoutAssembly(finished), withoutAssembly(before));
    await page.waitForFunction((id) => {
      let installed = false;
      window.scene.traverseVisible((node) => {
        if (node.isMesh && node.userData.modelCadId === id && !node.userData.modelCadPreview)
          installed = true;
      });
      return installed;
    }, expected.objects[0].id);
    await capture('04b-chamfered');
    await setModelSelectionCategories(page, ['Faces']);
    await pickFace({ x: 44.3, y: 134.7, z: 7.7 }, 'Aluminium U-channel');
    await capture('04c-chamfer-face');
    await setModelSelectionCategories(page, ['Solids']);
    const props = await flybackInspector(page);
    await clickWorld({ x: 44, y: 130, z: 7.7 });
    await props.tab('Geometry');
    const field = props.input('Chamfer 1 distance (mm)');
    assert.equal(Number(await field.inputValue()), 0.6);
    await props.commit(field, 0.8);
    await page.waitForFunction(
      () => window.cad.state().modelCad.objects[0].finishes?.[0].distanceMm === 0.8,
    );
    expected.objects[0].finishes[0].distanceMm = 0.8;
    assert.deepEqual((await state()).modelCad, expected);
    await capture('04d-chamfer-edited');
    const edited = await native();
    await button('Undo').click();
    assert.deepEqual(await native(), finished);
    await button('Redo').click();
    assert.deepEqual(await native(), edited);
    await button('Undo').click();
    await button('Undo').click();
    assert.deepEqual(await native(), before);
    assert.equal((await state()).undoDepth, original.undoDepth);
    console.log(
      'PASS: confirmed, edited and undid a 0.6 → 0.8 mm result-edge chamfer without modifying any KiCad file.',
    );
  }
  const onlyEdges = () =>
    filters.getByRole('checkbox', { name: 'Edges', exact: true }).click({ button: 'right' });
  const fit = async (direction) => {
    await selectModelView(page, direction);
    await canvas.press('Space');
    await settleCamera();
  };
  const hover = async (location, offset = 0) => {
    const p = await screenPoint(location);
    await page.mouse.move(p.x + offset, p.y);
    await page.waitForFunction(
      () => {
        let found = false;
        window.scene.traverseVisible((node) => {
          if (node.userData.modelCadEdgeId && node.material?.color.getHex() === 0xffae38)
            found = true;
        });
        return found;
      },
      undefined,
      { timeout: 4000 },
    );
    return p;
  };
  try {
    await fit('Isometric view');
    await onlyEdges();
    assert.equal(await filters.getByRole('combobox').count(), 0);
    assert.deepEqual(
      await filters.getByRole('checkbox').evaluateAll((nodes) => nodes.map((el) => el.checked)),
      [false, false, false, true],
    );
    const box = await canvas.boundingBox();
    // Look at the wall with the three terminal openings, from its front end.
    const delta = await page.evaluate(() => {
      const orbit = window.modelOrbit;
      const scale =
        document.querySelector('.pcb-model-canvas').clientHeight /
        (2 * Math.PI * orbit.rotateSpeed);
      return {
        x: (orbit.getAzimuthalAngle() + 1.1) * scale,
        y: (orbit.getPolarAngle() - 1.09) * scale,
      };
    });
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x - delta.x / 2, y - delta.y / 2);
    await page.mouse.down();
    await page.mouse.move(x + delta.x / 2, y + delta.y / 2, { steps: 10 });
    await page.mouse.up();
    await settleCamera();
    const corner = { x: 44, y: 135, z: 7.7 };
    await capture('01-edges-only');
    const p = await screenPoint(corner);
    console.log('Projected aluminium edge', p, box);
    await page.mouse.move(p.x, p.y);
    for (let i = 0; i < 24; i++) {
      if (i === 12) {
        const c = await screenPoint(corner);
        const dx = x + 65 - c.x,
          dy = y - c.y;
        await page.mouse.move(x - dx / 2, y - dy / 2);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 10 });
        await page.mouse.up({ button: 'right' });
        await settleCamera();
        await page.mouse.move(x, y);
      }
      await page.mouse.wheel(0, -120);
      await settleCamera();
    }
    await capture('02-corner');
    const close = await hover(corner, 2);
    await capture('03-vertical-hover');
    await page.mouse.click(close.x + 2, close.y);
    await selected.waitFor({ timeout: 5000 });
    assert.equal(await selected.getByRole('combobox').count(), 0);
    console.log('Corner selection', await selected.innerText());
    await selected.getByText('Aluminium U-channel', { exact: true }).waitFor({ timeout: 3000 });
    await selected.getByText('27.000 mm', { exact: true }).waitFor({ timeout: 3000 });
    assert.deepEqual(await selected.locator('td').allTextContents(), [
      '44.000',
      '135.000',
      '-5.800',
      '44.000',
      '135.000',
      '21.200',
    ]);
    await capture('04-vertical-selected');
    await checkChamfer();
    await setModelSelectionCategories(page, ['Faces']);
    await pickFace({ x: 44, y: 130, z: 7.7 }, 'Aluminium U-channel');
    await capture('04e-wall-face');
    await canvas.press('Escape');
    await fit('Isometric view');
    await pickFace({ x: 156, y: 115, z: 8 }, 'Aluminium U-channel');
    await face.getByText('2068.400 mm²', { exact: true }).waitFor({ timeout: 4000 });
    await finishFace(0, 12, '04e-channel-fillet', 'fillet');
    await pickFace({ x: 156, y: 115, z: 8 }, 'Aluminium U-channel');
    await finishFace(0, 12, '04e-channel-wall');
    await pickFace({ x: 75, y: 52.5, z: 24.2 }, 'Transparent cover');
    await face.getByText('51.000 mm²', { exact: true }).waitFor();
    await capture('04f-vent-inner-wall');
    await pickFace({ x: 66, y: 53.1, z: 24.2 }, 'Transparent cover', true);
    await capture('04g-vent-curved-wall');
    await selectModelView(page, 'Top view');
    await settleCamera();
    await pickFace({ x: 85, y: 88, z: 24.2 }, 'Transparent cover');
    await capture('04h-cover-face');
    await finishFace(1, 4, '04h-cover');
    await clickWorld({ x: 75, y: 52.5, z: 24.2 });
    assert.equal(await face.getByText('Transparent cover', { exact: true }).count(), 0);
    await setModelSelectionCategories(page, ['Edges']);
    await hover({ x: 75, y: 51, z: 24.2 });
    await clickWorld({ x: 75, y: 51, z: 24.2 });
    await selected.getByText('17.000 mm', { exact: true }).waitFor({ timeout: 4000 });
    await capture('05-vent-straight');
    await canvas.press('Escape');
    await clickWorld({ x: 65, y: 52.5, z: 24.2 });
    await selected.getByText('1.500 mm', { exact: true }).waitFor({ timeout: 4000 });
    await selected.getByText('4.712 mm', { exact: true }).waitFor({ timeout: 4000 });
    await capture('06-vent-arc');
    const objects = await selectModelVisualizationTab(page, 'Objects');
    const eye = objects.getByRole('checkbox', { name: 'Show CAD solids', exact: true });
    await eye.uncheck();
    await selected.waitFor({ state: 'hidden', timeout: 3000 });
    await clickWorld({ x: 75, y: 51, z: 24.2 });
    assert.equal(await canvas.getAttribute('data-cad-selection-count'), '0');
    await eye.check();
    await setModelSelectionCategories(page, ['Solids']);
    await page.setViewportSize({ width: 820, height: 781 });
    for (const name of ['Union', 'Difference', 'Intersection']) {
      await chooseSolidOperation(page, name);
      const panel = page.locator('.model-tool-popup:visible');
      const picker = panel.getByRole('combobox', { name: 'Boolean operation', exact: true });
      await picker.waitFor({ timeout: 5000 });
      assert.equal((await picker.innerText()).trim(), name);
      const sheet = await panel.boundingBox(),
        viewport = await canvas.boundingBox();
      assert.ok(
        Math.abs(sheet.x - viewport.x - 12) < 2 &&
          sheet.y >= viewport.y &&
          sheet.y - viewport.y <= 12,
        JSON.stringify({ sheet, viewport }),
      );
      if (name === 'Difference') await capture('07-boolean');
      await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    assert.deepEqual(await native(), before);
    assert.deepEqual((await state()).modelCad, original.modelCad);
    console.log(
      'PASS: selected the upper shell, the 27 mm vertical channel edge and a semicircular vent, checked visibility and all Boolean menu choices.',
    );
  } catch (error) {
    await capture('selection-failure');
    console.log(
      'Dialog at failure:',
      await page.locator('.model-tool-popup:visible').allInnerTexts(),
    );
    console.log('Inspector at failure:', (await sidebar.innerText()).slice(0, 800));
    throw error;
  }
}
