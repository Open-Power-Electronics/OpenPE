import assert from 'node:assert/strict';
import { waitForAsync } from '../async-browser-test-helpers.mjs';

// Use the workbench’s own visible-object Find, including for buried hardware.
export async function flybackInspector(page) {
  const sidebar = page.getByRole('complementary', { name: 'Assembly sidebar', exact: true });
  const properties = sidebar.getByRole('complementary', {
    name: 'Solid properties settings',
    exact: true,
  });
  const tab = (name) => properties.getByRole('tab', { name, exact: true }).click();
  async function select(name, section = 'Geometry') {
    await page.locator('.pcb-model-canvas').hover();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('search', { name: 'Find in Preview', exact: true });
    const query = find.getByRole('searchbox');
    await query.fill('');
    await query.fill(name);
    const position = await waitForAsync(page, () => {
      const count = document.querySelector('[data-panel-find] [role=status]')?.textContent;
      return count && /^\d+\/[1-9]\d*\+?$/.test(count) && count;
    });
    // On cold open, Find can locate a component (e.g. UA78L12ACUTR)
    // before the CAD mesh for Cut is loaded. A live refresh retains that
    // occurrence. Navigate to the first result once the new match arrives.
    if (position === '1/1' && !(await properties.isVisible())) {
      await query.press('Enter');
      await waitForAsync(
        page,
        () =>
          document.querySelector('.pcb-model-canvas')?.getAttribute('data-cad-selection-count') ===
            '1' || document.querySelector('[data-panel-find] [role=status]')?.textContent !== '1/1',
      );
    }
    if (!(await find.getByRole('status').textContent())?.startsWith('1/')) {
      await query.fill('');
      await query.fill(name);
    }
    await properties.waitFor();
    await query.press('Escape');
    await tab('General');
    assert.equal(await properties.getByLabel('Solid name', { exact: true }).inputValue(), name);
    if (section !== 'General') await tab(section);
  }
  async function feature(pattern) {
    await properties.getByRole('combobox', { name: 'Solid feature', exact: true }).click();
    await page.getByRole('option', { name: pattern }).click();
  }
  const input = (label) => properties.getByLabel(label, { exact: true });
  const dimension = (name) => input('Feature ' + name + ' (mm)');
  async function draft(field, value) {
    await field.focus();
    await field.fill(String(value));
  }
  async function commit(field, value) {
    await draft(field, value);
    await field.press('Enter');
    await properties
      .getByRole('status', { name: 'Unapplied changes' })
      .waitFor({ state: 'hidden' });
    assert.equal(Number(await field.inputValue()), value);
  }
  return { properties, select, tab, feature, input, dimension, draft, commit };
}
