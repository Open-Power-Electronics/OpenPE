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
  const categories = ['Solids', 'Faces', 'Edges', 'Lines'];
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
