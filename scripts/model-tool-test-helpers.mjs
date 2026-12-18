import { openDisplayDrawer } from './visualization-test-helpers.mjs';
import { openCanvasContextMenu, runCanvasAction } from './canvas-context-menu-test-helpers.mjs';

const canvasActions = new Set([
  'Move solid',
  'Rotate solid 90°',
  'Duplicate solid',
  'Delete solid',
  'Pan 3D view',
  'Exit pan mode',
]);

export async function chooseSolidOperation(page, label) {
  await page.getByRole('combobox', { name: 'Boolean operations', exact: true }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

export async function startSketchProfiles(page, origin, plane = 'XY') {
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Create sketch').click();
  if (plane !== 'XY') await button(plane + ' plane').click();
  const profile = page.getByRole('combobox', { name: 'Sketch profile', exact: true });
  await profile.click();
  await page.getByRole('option', { name: 'Extrude and cut', exact: true }).click();
  if (origin)
    for (const axis of ['X', 'Y', 'Z']) {
      const label = plane.includes(axis) ? 'Sketch origin ' + axis : 'Sketch plane offset';
      await page
        .getByLabel(label + ' (mm)', { exact: true })
        .fill(String(origin[axis.toLowerCase()]));
    }
  await button('Start sketch').click();
  await page
    .getByRole('complementary', { name: 'Feature sketch', exact: true })
    .waitFor({ timeout: 5000 });
  if (await button('Sketch new cut').count())
    throw new Error('The base sketch must be extruded before its first cut.');
}

/** Enter a dimensioned base profile, then give each cut its own depth. */
export async function extrudeProfile(
  page,
  { profile, dimensions, depth, center, next, top, radius, cut },
) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const sheet = page.getByRole('complementary', { name: /^Feature (sketch|extrusion)$/ });
  async function enter(label, value) {
    const field = sheet.getByLabel('Feature ' + label + ' (mm)', { exact: true });
    if ((await field.inputValue()) !== String(value)) await field.fill(String(value));
  }
  await button('Sketch ' + profile).click();
  for (const [label, value] of Object.entries(dimensions)) await enter(label, value);
  await button('Finish sketch').click();
  await button('Extrude sketch').click();
  await enter('Depth', depth);
  await enter('Center Z', center);
  if (top !== undefined) await enter('Top Ø', top);
  if (radius) {
    await sheet.getByRole('combobox', { name: 'Rim finish', exact: true }).click();
    await page.getByRole('option', { name: 'Fillet', exact: true }).click();
    await enter('Radius', radius);
  }
  await button(next ? 'Keep and sketch another cut' : cut ? 'Set cut' : 'Set extrusion').click();
}

export async function chooseModelTool(page, label) {
  if (canvasActions.has(label)) return runCanvasAction(page, label);
  await page.getByRole('button', { name: label, exact: true }).click();
}

export async function modelToolAvailable(page, label) {
  if (canvasActions.has(label)) {
    const menu = await openCanvasContextMenu(page);
    const item = menu.getByRole('menuitem', { name: label, exact: true });
    const available = (await item.count()) === 1 && (await item.isEnabled());
    await page.keyboard.press('Escape');
    return available;
  }
  return page.getByRole('button', { name: label, exact: true }).isEnabled();
}

export async function setModelSelectionCategories(page, names) {
  const categories = ['Solids', 'Faces', 'Edges'];
  if (names.some((name) => !categories.includes(name)))
    throw new Error(`Unknown Assembly selection category: ${names.join(', ')}`);
  await openDisplayDrawer(page, 'Selection');
  const drawer = page.getByRole('group', { name: 'Selection', exact: true });
  for (const category of categories)
    await drawer
      .getByRole('checkbox', { name: category, exact: true })
      .setChecked(names.includes(category));
  await drawer.getByRole('button', { name: 'Selection', exact: true }).focus();
  await page.keyboard.press('Escape');
  await page.locator('.pcb-model-canvas').focus();
}
