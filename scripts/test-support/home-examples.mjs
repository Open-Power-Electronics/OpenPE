import assert from 'node:assert/strict';

// Scope to Examples because the same project may also be pinned in Recent.
export async function homeExampleCard(page, title) {
  const section = page.getByRole('region', { name: 'Examples', exact: true });
  const heading = section.getByRole('button', { name: 'Examples', exact: true });
  if ((await heading.getAttribute('aria-expanded')) === 'false') await heading.click();
  const card = section.getByRole('button', { name: `Open ${title} example`, exact: true });
  const more = section.getByRole('button', { name: 'Load more', exact: true });
  const cards = section.locator('.home-example');
  while (!(await card.count()) && (await more.count())) {
    const before = await cards.count();
    await more.click();
    assert.ok((await cards.count()) > before, 'Load more must append example cards.');
  }
  return card;
}

export async function openHomeExample(page, title) {
  await (await homeExampleCard(page, title)).click();
}

// The canvas shell mounts before its measured board. Wait for the first
// selection target, then compare the actual footprint identities in the drawing.
export async function openExampleLayout(page, board) {
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  const canvas = page.getByTestId('layout-canvas');
  await canvas.waitFor();
  await canvas.locator('[data-selection-id]').first().waitFor({ state: 'attached' });
  const ids = await canvas
    .locator('[data-footprint-body]')
    .evaluateAll((items) => items.map((item) => item.dataset.footprintBody));
  assert.deepEqual(ids.sort(), board.footprints.map(({ id }) => id).sort());
  return canvas;
}
