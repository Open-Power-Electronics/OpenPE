import assert from 'node:assert/strict';

// Scope to Examples because the same project may also be pinned in Recent.
export async function openHomeExample(page, title) {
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
  await card.click();
}
