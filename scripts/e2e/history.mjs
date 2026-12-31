// Opt-in desktop coverage. Run only at the user's explicit request, after build.
import { desktopTestDirectory } from '../test-support/output.mjs';
import { desktopTestPage, launchDesktopTest } from '../test-support/electron-launch.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileMenuAction } from '../test-support/file-menu.mjs';
import { nativeFileState, nativeFilterFiles } from '../test-support/native-files.mjs';
import {
  applySourceEdits,
  canApplySourceEdits,
  fillSource,
  projectHistory,
  readSource,
  readSourceTexts,
  selectSourceFile,
} from '../source-editor-test-helpers.mjs';
import { projectFromNativeFiles } from '../../server/generated/project-format.mjs';

const dir = await desktopTestDirectory(import.meta.url);
const nativeDir = path.join(dir, 'design');
await mkdir(nativeDir);
const names = ['circuit.kicad_pro', 'circuit.kicad_sch', 'circuit.kicad_pcb'];
const initialFiles = await nativeFilterFiles(names[0]);
initialFiles[names[0]] = JSON.stringify({
  ...JSON.parse(initialFiles[names[0]]),
  text_variables: { NOTE: 'Retain this setting' },
}) + '\n';
const nativeProject = (files) =>
  projectFromNativeFiles({
    entry: names[0],
    files: Object.entries(files).map(([name, source]) => ({ name, source })),
  });
nativeProject(initialFiles);
await Promise.all(
  Object.entries(initialFiles).map(([name, source]) =>
    writeFile(path.join(nativeDir, name), source),
  ),
);
const file = path.join(nativeDir, names[0]);
const initialState = await nativeFileState(nativeDir, names);
const diskFiles = async () =>
  Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [name, await readFile(path.join(nativeDir, name), 'utf8')]),
    ),
  );
const application = await launchDesktopTest(path.join(dir, 'profile'));
try {
  const page = await desktopTestPage(application);
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const back = button('Back to review tools');
  const history = page.getByRole('region', { name: 'Design history', exact: true });
  const selectFile = (name) => selectSourceFile(page, name);
  const sourceFiles = () => readSourceTexts(page, names);
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  await application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, file);
  await button('Open project').click();
  await page.getByTestId('schematic-canvas').waitFor();
  await button('Review mode').click();
  await button('Commit history').click();
  await page.getByText('No versions yet.', { exact: true }).waitFor();
  await back.click();
  await button('New commit').click();
  await history.getByLabel('Commit message').fill('Initial design');
  await button('Commit').click();
  await history.getByText('Version created.', { exact: true }).waitFor();
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  if (await history.isVisible()) await button('Exit review').click();
  await button('Source').click();
  const first = await sourceFiles();
  assert.deepEqual(first, initialFiles, 'Opening native files preserves their original bytes.');
  const next = {
    ...first,
    [names[0]]:
      JSON.stringify(
        { ...JSON.parse(first[names[0]]), text_variables: { NOTE: 'Complete project revision' } },
        null,
        2,
      ) + '\n',
    [names[1]]: first[names[1]].replace('(property "Value" "1k"', '(property "Value" "4.7k"'),
    [names[2]]: first[names[2]].replace('(thickness 1.6)', '(thickness 2)'),
  };
  const expected = nativeProject(next);
  assert.equal(expected.schematic.parts.find((part) => part.ref === 'R1').value, '4.7k');
  assert.equal(expected.pcb.thickness, 2);
  for (const name of names) {
    await selectFile(name);
    await fillSource(page, next[name]);
  }
  await applySourceEdits(page);
  const applied = await sourceFiles();
  await page.keyboard.press('ControlOrMeta+6');
  await button('Compare versions').click();
  await button('Commit history').click();
  await page
    .getByRole('navigation', { name: 'Changed files' })
    .getByRole('button')
    .first()
    .waitFor();
  await back.click();
  await button('New commit').click();
  await history.getByLabel('Commit message').fill('Tune resistor');
  await button('Commit').click();
  await history.getByText('Version created.', { exact: true }).waitFor();
  assert.deepEqual(
    await nativeFileState(nativeDir, names),
    initialState,
    'Creating a version never writes the native destination.',
  );
  await button('Compare versions').click();
  await button('Commit history').click();
  await page
    .getByRole('navigation', { name: 'Project versions', exact: true })
    .getByRole('button')
    .filter({ hasText: 'Initial design' })
    .click();
  await page.getByRole('button', { name: `Modified · ${names[1]}`, exact: true }).hover();
  await button(`Restore ${names[1]}`).click();
  await history.getByText('File restored. Save to write it to disk.', { exact: true }).waitFor();
  if (await history.isVisible()) {
    await back.click();
    await button('Exit review').click();
  }
  await button('Source').click();
  assert.deepEqual(await sourceFiles(), { ...applied, [names[1]]: first[names[1]] });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 1);
  await projectHistory(page, 'Undo');
  assert.deepEqual(await sourceFiles(), applied, 'One undo reverses the selected file restoration.');
  await selectFile(names[1]);
  await fillSource(page, '(kicad_sch (unfinished');
  await page.keyboard.press('ControlOrMeta+6');
  assert.equal(await history.isVisible(), false);
  assert.equal(await button('Source').getAttribute('aria-pressed'), 'true');
  assert.equal(await readSource(page), '(kicad_sch (unfinished');
  await fillSource(page, applied[names[1]]);
  if (await canApplySourceEdits(page)) await applySourceEdits(page);
  await fileMenuAction(page, 'Save');
  await page.locator('.project-navigation .dirty-dot').waitFor({ state: 'hidden' });
  await fileMenuAction(page, 'Close project');
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  assert.deepEqual(await diskFiles(), applied);
  await button('Open project').click();
  await page.getByTestId('schematic-canvas').waitFor();
  await page.keyboard.press('ControlOrMeta+6');
  await button('Commit history').click();
  const versions = page.getByRole('navigation', { name: 'Project versions', exact: true });
  await versions.getByText('Tune resistor', { exact: true }).waitFor();
  await versions.getByText('Initial design', { exact: true }).waitFor();
  await back.click();
  await button('Compare versions').click();
  await button('Commit history').click();
  await versions.getByRole('button', { name: 'Worktree', exact: true }).click();
  await page.getByLabel('0 changed files', { exact: true }).waitFor();
  assert.equal(await page.locator('.history-entries > button').count(), 3);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: actual Git, native KiCad grants and bytes, complete multi-file restore/undo, draft protection, explicit save and reopened history.',
  );
} catch (error) {
  const page = application.windows()[0];
  if (page) {
    await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
    await writeFile(path.join(dir, 'failure.txt'), await page.locator('body').innerText()).catch(
      () => {},
    );
  }
  throw error;
} finally {
  await application.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await application.close().catch(() => {});
}
