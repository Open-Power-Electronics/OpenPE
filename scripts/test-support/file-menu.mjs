export async function fileMenuActionEnabled(page, name) {
  const file = page.getByRole('combobox', { name: 'File', exact: true });
  await file.click();
  const enabled = await page.getByRole('option', { name, exact: true }).isEnabled();
  await page.keyboard.press('Escape');
  return enabled;
}

export async function fileMenuAction(page, action) {
  await page.getByRole('combobox', { name: 'File', exact: true }).click();
  for (const name of Array.isArray(action) ? action : [action])
    await page.getByRole('option', { name, exact: true }).click();
}
