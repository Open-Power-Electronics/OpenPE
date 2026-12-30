import { projectFromNativeFiles, projectNativeFiles } from '../server/generated/project-format.mjs';
import { fileMenuAction, fileMenuActionEnabled } from './test-support/file-menu.mjs';

export async function applySourceEdits(page) {
  await fileMenuAction(page, 'Apply Source edits');
}

export async function canApplySourceEdits(page) {
  return fileMenuActionEnabled(page, 'Apply Source edits');
}

// Read through the public Copy action: the editor virtualizes long documents,
// so textContent is incomplete. Intercept this one copy without using the OS clipboard.
export async function readSource(page) {
  await page.evaluate(() => {
    window.sourceTestCopy = { original: navigator.clipboard.writeText, text: null };
    navigator.clipboard.writeText = async (text) => {
      window.sourceTestCopy.text = text;
    };
  });
  try {
    const source = page.getByRole('region', { name: 'Project source', exact: true });
    await source.waitFor();
    if (await source.evaluate((el) => !!el.closest('.file-editor-surface:not([data-active])')))
      await source.getByRole('button', { name: 'Toggle Source file list' }).focus();
    await fileMenuAction(page, 'Copy file contents');
    return await page.evaluate(() => window.sourceTestCopy.text);
  } finally {
    await page.evaluate(() => {
      navigator.clipboard.writeText = window.sourceTestCopy.original;
      delete window.sourceTestCopy;
    });
  }
}

export async function showSchematic(page) {
  await page.getByRole('button', { name: 'Schematic', exact: true }).click();
  await page.getByTestId('schematic-canvas').waitFor();
}

// Go through the drawing controls to exercise project history independently of file history.
export async function projectHistory(page, action) {
  const source = page.getByRole('region', { name: 'Project source', exact: true });
  const sourceVisible = await source.isVisible();
  if (sourceVisible) await showSchematic(page);
  await page.getByRole('button', { name: action, exact: true }).click();
  if (sourceVisible) {
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await source.waitFor();
  }
}

export async function fillSource(page, text) {
  const editor = page.getByRole('textbox', { name: 'Project file source', exact: true });
  await editor.focus();
  await editor.press('ControlOrMeta+a');
  // Paste is exact replacement. Typing a single opening bracket intentionally
  // wraps a selection through the editor's automatic closing behavior.
  await editor.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}
async function sourceFileTree(page) {
  const navigation = page.getByRole('navigation', { name: 'Project files', exact: true });
  await navigation.waitFor({ state: 'visible' });
  const clear = navigation.getByRole('button', { name: 'Clear file filter', exact: true });
  if (await clear.isVisible()) await clear.click();
  return navigation;
}

export async function selectSourceFile(page, name) {
  const navigation = await sourceFileTree(page);
  const parts = name.split('/');
  for (let depth = 1; depth < parts.length; depth++) {
    const path = parts.slice(0, depth).join('/');
    const folders = navigation.locator('button[data-source-folder]');
    const index = await folders.evaluateAll(
      (items, path) => items.findIndex((item) => item.dataset.sourceFolder === path),
      path,
    );
    if (index < 0) throw new Error(`Source folder is missing: ${path}`);
    const folder = folders.nth(index);
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
  }
  await navigation.getByRole('button', { name, exact: true }).click();
}

// Keep fixture names explicit when comparing a known set of files with disk.
export async function readSourceTexts(page, names) {
  const files = {};
  for (const name of names) {
    await selectSourceFile(page, name);
    files[name] = await readSource(page);
  }
  return files;
}

// Discover the design through Source's own file tree and Copy action.
export async function readNativeFiles(page, readText = readSource) {
  const navigation = await sourceFileTree(page);
  // Collapsed folders retain mounted file rows, so collect the complete native
  // set independently of visibility and expand ancestors only when selecting.
  // Directory observations (including text STEP files) are outside Core/native
  // design. Source marks them private independently of whether they are editable.
  const buttons = navigation.locator(
    'button[data-source-file]:not([data-agent-private]), button[data-source-member="Document.xml"]',
  );
  await buttons.first().waitFor({ state: 'attached' });
  const names = await buttons.evaluateAll((items) => items.map((item) => item.dataset.sourceFile));
  if (!names.length) throw new Error('Open Source before reading its native project files.');
  const selected = await navigation
    .locator('[aria-current="page"]')
    .getAttribute('data-source-file');
  const files = [];
  try {
    for (const name of names) {
      await selectSourceFile(page, name);
      const latin1 = (await page.locator('.source-editor .status-format').textContent())?.includes(
        'ISO-8859-1',
      );
      const file = { name, source: await readText(page) };
      if (/\.fcstd$/i.test(name)) file.encoding = 'fcstd';
      else if (latin1) file.encoding = 'latin1';
      files.push(file);
    }
  } finally {
    if (selected) await selectSourceFile(page, selected);
  }
  return {
    entry: names.find((name) => /\.kicad_pro$/i.test(name)) ?? names[0],
    files,
  };
}

export async function readNativeProject(page) {
  return projectFromNativeFiles(await readNativeFiles(page));
}

export async function fillNativeProject(page, project) {
  const current = await readNativeFiles(page);
  const bundle = projectNativeFiles(project, current.entry);
  const sources = new Map(current.files.map(({ name, source }) => [name, source]));
  if (
    sources.size !== current.files.length ||
    bundle.files.length !== sources.size ||
    bundle.files.some(({ name }) => !sources.has(name))
  )
    throw new Error(
      'Source edits existing native files; use project commands to add/remove files.',
    );
  const navigation = page.getByRole('navigation', { name: 'Project files', exact: true });
  const selected = await navigation
    .locator('[aria-current="page"]')
    .getAttribute('data-source-file');
  try {
    for (const file of bundle.files) {
      if (sources.get(file.name) === file.source) continue;
      if (file.encoding === 'fcstd') throw new Error('Edit the FreeCAD document in Assembly.');
      await selectSourceFile(page, file.name);
      await fillSource(page, file.source);
    }
  } finally {
    if (selected) await selectSourceFile(page, selected);
  }
}
