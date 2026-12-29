import assert from 'node:assert/strict';

// Scope to Examples because the same project may also be pinned in Recent.
export async function homeExampleCard(page, title) {
  const section = page.getByRole('region', { name: 'Examples', exact: true });
  const heading = section.getByRole('button', { name: 'Examples', exact: true });
  if ((await heading.getAttribute('aria-expanded')) === 'false') await heading.click();
  const track = section.locator('.home-project-pages');
  const card = section
    .locator('.home-example-list:not([inert])')
    .getByRole('button', { name: `Open ${title} example`, exact: true });
  if (await card.count()) return card;
  const previous = section.getByRole('button', { name: 'Previous Examples page' });
  const next = section.getByRole('button', { name: 'Next Examples page' });
  for (const direction of [previous, next]) {
    while ((await direction.count()) && (await direction.isEnabled())) {
      const current = track.locator('.home-example-list:not([inert])');
      const index = await current.evaluate((node) =>
        Array.from(node.parentElement.children).indexOf(node),
      );
      await direction.click();
      const target = direction === previous ? index - 1 : index + 1;
      await track.locator(`.home-example-list:nth-child(${target + 1}):not([inert])`).waitFor();
      if (await card.count()) return card;
    }
  }
  assert.fail(`Missing Home example: ${title}`);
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
