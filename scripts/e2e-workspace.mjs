import { fileMenuAction } from './file-menu-test-helpers.mjs';
import { nativeFileState, nativeFilterFiles } from './native-file-test-helpers.mjs';
// Explicit opt-in desktop coverage; never part of npm test.
import { _electron as electron } from 'playwright';
import { electronTestLaunch } from './electron-test-launch.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  fillSource,
  readSource,
  projectHistory,
  selectSourceFile,
  readNativeProject,
} from './source-editor-test-helpers.mjs';
import { projectFromNativeFiles } from '../server/project-format.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';
import { observeWorkspaceRecovery } from './workspace-recovery-test-helpers.mjs';
import { createHash } from 'node:crypto';

const homeManifest = JSON.parse(
  await readFile('resources/example-catalog/home-manifest.json', 'utf8'),
);
const homeExampleCount = homeManifest.recent.length + homeManifest.examples.length;
const homeCircuitPreviews = '.home-example-preview svg:has(> defs)';
const dir = path.resolve('test-results', `workspace-${Date.now()}`);
await mkdir(dir, { recursive: true });
const files = {};
const nativeFiles = {};
const diskProject = async (name) =>
  projectFromNativeFiles({
    entry: `Project ${name}.kicad_pro`,
    files: await Promise.all(
      Object.keys(nativeFiles[name]).map(async (filename) => ({
        name: filename,
        source: await readFile(path.join(path.dirname(files[name]), filename), 'utf8'),
      })),
    ),
  });
for (const name of ['A', 'B']) {
  const destination = path.join(dir, name);
  await mkdir(destination);
  nativeFiles[name] = {
    ...(await nativeFilterFiles(`Project ${name}.kicad_pro`)),
    [`Project ${name}.kicad_pro`]:
      JSON.stringify({
        meta: { filename: `Project ${name}.kicad_pro` },
        text_variables: { NOTE: `Project ${name} native settings` },
      }) + '\n',
  };
  files[name] = path.join(destination, `Project ${name}.kicad_pro`);
  await Promise.all(
    Object.entries(nativeFiles[name]).map(([filename, source]) =>
      writeFile(path.join(destination, filename), source),
    ),
  );
}
const original = await diskProject('A');
const projectState = (name) =>
  nativeFileState(path.dirname(files[name]), Object.keys(nativeFiles[name]));
const initialA = await projectState('A');
const app = await electron.launch({
  ...electronTestLaunch(),
  env: {
    ...process.env,
    OPENPE_TEST: '1',
    OPENPE_DEV_URL: '',
    OPENPE_DATA_DIR: path.join(dir, 'profile'),
  },
});
let closedNormally = false;
let recoveryObserver;
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  page.setDefaultTimeout(30_000);
  await page.waitForURL(/^http:\/\/127\.0\.0\.1:/);
  await page.waitForLoadState('domcontentloaded');
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  recoveryObserver = await observeWorkspaceRecovery(app, page, path.join(dir, 'profile'));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('startup-preview-checked')) {
      const requestIdle = window.requestIdleCallback.bind(window);
      const cancelIdle = window.cancelIdleCallback.bind(window);
      const queued = new Map();
      let serial = 0;
      window.requestIdleCallback = (callback, options) => {
        const id = --serial;
        queued.set(id, [callback, options]);
        return id;
      };
      window.cancelIdleCallback = (id) => queued.delete(id);
      window.releaseStartupPreviews = () => {
        sessionStorage.setItem('startup-preview-checked', 'true');
        window.requestIdleCallback = requestIdle;
        window.cancelIdleCallback = cancelIdle;
        for (const [callback, options] of queued.values()) requestIdle(callback, options);
        queued.clear();
      };
    }
    const recoveryGate = sessionStorage.getItem('recovery-loading-checked')
      ? Promise.resolve()
      : new Promise((resolve) => {
          window.releaseWorkspaceRecovery = () => {
            sessionStorage.setItem('recovery-loading-checked', 'true');
            resolve();
          };
        });
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      const pathname = new URL(String(url), window.location.href).pathname;
      if (pathname === '/api/state' && (!options?.method || options.method === 'GET'))
        await recoveryGate;
      if (pathname === '/api/agents')
        return Response.json([{ id: 'codex', available: true, supportsEffort: true }]);
      if (pathname === '/api/models')
        return Response.json({
          models: [
            { id: 'fixture-model', label: 'Fixture model', efforts: ['low', 'medium', 'high'] },
          ],
          defaultModel: 'fixture-model',
        });
      if (pathname === '/api/chat') {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              const send = (value) =>
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
              send({ type: 'text-delta', delta: 'Project A response' });
              window.finishProjectResponse = () => {
                send({ type: 'done', outcome: 'completed' });
                controller.close();
              };
              options.signal.addEventListener(
                'abort',
                () => controller.error(new DOMException('Aborted', 'AbortError')),
                { once: true },
              );
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      return fetchOriginal(url, options);
    };
  });
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  await page.reload();
  const loading = page.getByRole('status', {
    name: 'Checking for saved project drafts',
    exact: true,
  });
  await loading.waitFor();
  const loadingBounds = await loading.boundingBox();
  const markBounds = await loading.locator('.loading-content').boundingBox();
  assert.ok(
    Math.abs(markBounds.x + markBounds.width / 2 - (loadingBounds.x + loadingBounds.width / 2)) < 2,
  );
  assert.ok(
    Math.abs(markBounds.y + markBounds.height / 2 - (loadingBounds.y + loadingBounds.height / 2)) < 2,
  );
  await page.evaluate(() => window.releaseWorkspaceRecovery());
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  assert.equal(await page.locator('.home-example').count(), homeExampleCount);
  assert.equal(await page.locator(homeCircuitPreviews).count(), 0);
  const brief = page.locator('.home-layout textarea');
  await brief.fill('Startup remains interactive');
  assert.equal(await brief.inputValue(), 'Startup remains interactive');
  await page.evaluate(() => window.releaseStartupPreviews());
  await page.waitForFunction(
    ({ selector, count }) => document.querySelectorAll(selector).length === count,
    { selector: homeCircuitPreviews, count: homeExampleCount },
  );
  assert.equal(await brief.inputValue(), 'Startup remains interactive');
  await brief.fill('');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const projects = () => page.getByRole('group', { name: 'Open projects', exact: true });
  const projectFolders = () => projects().locator('.project-folder > button');
  const select = (name) =>
    projects()
      .getByRole('button', { name: new RegExp(`^Project ${name},`) })
      .click();
  const open = async (name) => {
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, files[name]);
    await button('Open project').click();
    await projects()
      .getByRole('button', { name: new RegExp(`^Project ${name},`) })
      .waitFor();
  };
  await open('A');
  const projectEntry = projects().getByRole('button', { name: /^Project A,/ });
  const railWidth = await projects().evaluate((element) => element.clientWidth);
  await projectEntry.hover();
  await page.getByRole('tooltip').getByText('Project A', { exact: true }).waitFor();
  assert.equal(await projectEntry.getAttribute('aria-description'), 'Project A');
  assert.match(await projectEntry.getAttribute('aria-label'), /^Project A,/);
  assert.equal(await projects().evaluate((element) => element.clientWidth), railWidth);
  await projectEntry.click();
  assert.equal(await projectEntry.getAttribute('aria-current'), 'page');
  await page.mouse.move(500, 400);
  // Subframe loading must not revoke the still-mounted workspace's grants.
  // The native saves below verify that A keeps its original destination.
  await page.evaluate(async () => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    const loaded = new Promise((resolve) =>
      frame.addEventListener('load', resolve, { once: true }),
    );
    frame.srcdoc = '<!doctype html><title>Grant lifecycle check</title>';
    document.body.appendChild(frame);
    await loaded;
    frame.remove();
    const grant = await window.openpe.newFile();
    await window.openpe.releaseFile(grant);
    await window.openpe.releaseFile(grant);
  });
  assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
  await page.getByLabel('Message your agent', { exact: true }).fill('Analyze project A');
  await button('Send message').click();
  await page.getByText('Project A response', { exact: true }).waitFor();
  await button('Source').click();
  await selectSourceFile(page, 'Project A.kicad_sch');
  await fillSource(
    page,
    (await readSource(page)).replace('(property "Value" "1k"', '(property "Value" "2k"'),
  );
  await button('Apply').click();
  const canonicalA = await readSource(page);
  await fillSource(page, '{unfinished A');
  await open('B');
  assert.equal(await projectFolders().count(), 2);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByLabel('Message your agent', { exact: true }).fill('B composer draft');
  await page.evaluate(() => window.finishProjectResponse());
  assert.equal(
    await page.locator('.message').count(),
    0,
    'The response belongs only to project A.',
  );
  await button('Source').click();
  await selectSourceFile(page, 'Project B.kicad_sch');
  await fillSource(
    page,
    (await readSource(page)).replace('(property "Value" "1k"', '(property "Value" "3k"'),
  );
  await fileMenuAction(page, 'Save');
  await page.locator('.project-navigation [data-active="true"] .dirty-dot').waitFor({ state: 'hidden' });
  const savedB = await projectState('B');
  assert.deepEqual(await projectState('A'), initialA);
  await select('A');
  assert.equal(await readSource(page), '{unfinished A');
  await page.getByText('Project A response', { exact: true }).waitFor();
  await fillSource(page, canonicalA);
  await projectHistory(page, 'Undo');
  assert.equal(
    (await readNativeProject(page)).schematic.parts.find((part) => part.ref === 'R1').value,
    original.schematic.parts.find((part) => part.ref === 'R1').value,
  );
  await projectHistory(page, 'Redo');
  await fileMenuAction(page, 'Save');
  await page.locator('.project-navigation [data-active="true"] .dirty-dot').waitFor({ state: 'hidden' });
  assert.deepEqual(await projectState('B'), savedB);
  await select('B');
  assert.equal(
    await page.getByLabel('Message your agent', { exact: true }).inputValue(),
    'B composer draft',
  );
  await open('A');
  assert.equal(await projectFolders().count(), 2, 'Opening the same granted file selects it.');
  await page.locator('.nav-rail').getByRole('button', { name: 'New project', exact: true }).click();
  await projectFolders().nth(2).waitFor();
  assert.equal(await projectFolders().count(), 3);
  assert.equal(await page.locator('.file-tab .dirty-dot').count(), 0);
  const newProjectId = await page
    .locator('.project-navigation [aria-current="page"]')
    .evaluate((element) => element.closest('[data-project-id]').dataset.projectId);
  const newProjectFolder = page.locator(
    `[data-project-id="${newProjectId}"] .project-folder > button`,
  );
  await select('A');
  await newProjectFolder.click({ button: 'right' });
  const fileMenu = page.getByRole('menu', { name: 'Project file actions', exact: true });
  await fileMenu.waitFor();
  assert.equal(await projectFolders().count(), 3, 'Right-click only opens the menu.');
  const projectOrder = () =>
    page
      .locator('.project-session-group')
      .evaluateAll((groups) => groups.map((group) => group.dataset.projectId));
  const originalOrder = await projectOrder();
  await fileMenu.getByRole('menuitem', { name: 'Pin', exact: true }).click();
  await page
    .locator(`[data-project-id="${newProjectId}"] .project-folder[data-pinned="true"]`)
    .waitFor();
  assert.deepEqual(await projectOrder(), [
    newProjectId,
    ...originalOrder.filter((id) => id !== newProjectId),
  ]);
  assert.match(
    await page.locator('.project-navigation [aria-current="page"]').getAttribute('aria-label'),
    /^Project A,/,
    'Pinning another project preserves the active editor.',
  );
  await newProjectFolder.click({ button: 'right' });
  await fileMenu.getByRole('menuitem', { name: 'Unpin', exact: true }).click();
  await page
    .locator(`[data-project-id="${newProjectId}"] .project-folder:not([data-pinned])`)
    .waitFor();
  assert.deepEqual(await projectOrder(), originalOrder);
  await newProjectFolder.click({ button: 'right' });
  await fileMenu.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await newProjectFolder.waitFor({ state: 'detached' });
  assert.equal(await projectFolders().count(), 2);
  assert.equal(await page.getByRole('dialog').count(), 0, 'Unedited new projects close directly.');
  assert.match(
    await page.locator('.project-navigation [aria-current="page"]').getAttribute('aria-label'),
    /^Project A,/,
  );
  // Keyboard menu invocation and renaming preserve pending native Source.
  await selectSourceFile(page, 'Project A.kicad_pro');
  const draftSettings = JSON.parse(await readSource(page));
  draftSettings.text_variables.NOTE = 'Native settings draft retained during rename';
  const draftText = JSON.stringify(draftSettings, null, 2);
  await fillSource(page, draftText);
  const originalButton = projects().getByRole('button', { name: /^Project A,/ });
  await originalButton.focus();
  await originalButton.press('Shift+F10');
  assert.equal(
    await fileMenu.getByRole('menuitem', { name: 'Duplicate project', exact: true }).count(),
    0,
  );
  await fileMenu.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Renamed project');
  await button('Rename').click();
  await page
    .getByRole('alert')
    .getByText('Apply the Source edits before changing the project.')
    .waitFor();
  await button('Cancel').click();
  assert.equal(await readSource(page), draftText);
  const recoveryDraft = `{recover A ${Date.now()}`;
  const beforeDraftWrite = (await recoveryObserver.snapshot()).sequence;
  await fillSource(page, recoveryDraft);
  await recoveryObserver.waitForState(
    (state) =>
      state?.documents?.some(
        (item) =>
          item.id === state.activeDocumentId &&
          item.sourceDraft &&
          JSON.parse(item.sourceDraft).edits.some((file) => file.source === recoveryDraft),
      ),
    { after: beforeDraftWrite },
  );
  await waitForAsync(
    page,
    async (recoveryDraft) => {
      const c = await window.openpe.connection();
      const state = await (
        await fetch(c.base + '/api/state', {
          cache: 'no-store',
          headers: { 'X-OpenPE-Token': c.token },
        })
      ).json();
      return (
        state?.documents?.length === 2 &&
        state.documents.some(
          (item) =>
            item.id === state.activeDocumentId &&
            item.sourceDraft &&
            JSON.parse(item.sourceDraft).edits.some((file) => file.source === recoveryDraft),
        )
      );
    },
    recoveryDraft,
  );
  await page.reload();
  await page.getByRole('textbox', { name: 'Project file source', exact: true }).waitFor();
  assert.equal(
    (await diskProject('A')).schematic.parts.find((part) => part.ref === 'R1').value,
    '2k',
  );
  assert.equal(
    (await diskProject('B')).schematic.parts.find((part) => part.ref === 'R1').value,
    '3k',
  );
  assert.equal(await readSource(page), recoveryDraft);
  assert.equal(await projectFolders().count(), 2);
  await select('B');
  assert.equal(
    await page.locator('.file-tab .dirty-dot').count(),
    0,
    'Clean recovery stays clean.',
  );
  await button('Source').click();
  await fillSource(page, (await readSource(page)) + '\n');
  await select('A');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const confirmation = page.getByRole('dialog', { name: 'Save changes', exact: true });
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await confirmation.getByRole('alert').filter({ hasText: 'Fix the source errors' }).waitFor();
  await confirmation.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(
    app.windows().length,
    1,
    'Cancelling after a failed Save keeps the whole workspace open.',
  );
  await projects()
    .getByRole('button', { name: /^Project A,/ })
    .click({ button: 'right' });
  await fileMenu.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await confirmation.getByText('Project A', { exact: true }).waitFor();
  await confirmation.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(await readSource(page), recoveryDraft);
  await fillSource(page, draftText);
  const recoveredDestination = path.join(dir, 'recovered-a');
  await mkdir(recoveredDestination);
  const recoveredFile = path.join(recoveredDestination, 'Project A.kicad_pro');
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, recoveredFile);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await confirmation.getByText('Project A', { exact: true }).waitFor();
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await confirmation.getByText('Project B', { exact: true }).waitFor();
  await confirmation.getByRole('button', { name: 'Close dialog', exact: true }).click();
  assert.equal(app.windows().length, 1, 'Cancelling the second project leaves the workspace open.');
  await projects()
    .getByRole('button', { name: /^Project A,/ })
    .click({ button: 'right' });
  await fileMenu.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await projectFolders().nth(1).waitFor({ state: 'detached' });
  assert.equal(
    JSON.parse(await readFile(recoveredFile, 'utf8')).text_variables.NOTE,
    draftSettings.text_variables.NOTE,
  );
  assert.equal(await projectFolders().count(), 1);
  assert.equal(
    await page.getByLabel('Message your agent', { exact: true }).inputValue(),
    'B composer draft',
  );
  await button('Source').click();
  assert.equal(
    (await readNativeProject(page)).schematic.parts.find((part) => part.ref === 'R1').value,
    '3k',
  );
  await page.locator('.nav-rail').getByRole('button', { name: 'New project', exact: true }).click();
  await projectFolders().nth(1).waitFor();
  await button('Source').click();
  const projectFile = page
    .getByRole('navigation', { name: 'Project files', exact: true })
    .locator('button[data-source-file$=".kicad_pro"]');
  await projectFile.waitFor();
  assert.equal(await projectFile.count(), 1);
  const projectFileName = await projectFile.getAttribute('data-source-file');
  assert.ok(projectFileName, 'The new project exposes its actual native project filename.');
  await selectSourceFile(page, projectFileName);
  const freshSettings = JSON.parse(await readSource(page));
  freshSettings.text_variables = { NOTE: 'Edited project before quit' };
  await fillSource(page, JSON.stringify(freshSettings, null, 2));
  await button('Apply').click();
  const quitDestination = path.join(dir, 'saved-before-quit');
  await mkdir(quitDestination);
  const quitFile = path.join(quitDestination, 'saved-before-quit.kicad_pro');
  const recoveredB = path.join(dir, 'recovered-b');
  await mkdir(recoveredB);
  const recoveredBFile = path.join(recoveredB, 'Project B.kicad_pro');
  const chooseQuitFile = (file) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, file);
  await chooseQuitFile(recoveredBFile);
  // A real native validation rejection must retain stored bytes, keep the
  // confirmation open, and permit retry through the original trusted handler.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await confirmation.getByText('Project B', { exact: true }).waitFor();
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await confirmation
    .getByText(path.basename(projectFileName, '.kicad_pro'), { exact: true })
    .waitFor();
  // Reusing the first destination must leave B protected and the other
  // project's confirmation available for another picker choice.
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await confirmation.getByRole('alert').filter({ hasText: 'open in another project' }).waitFor();
  if (process.platform === 'win32')
    await assert.rejects(readFile(recoveredBFile), { code: 'EBUSY' });
  await chooseQuitFile(quitFile);
  const beforeWrite = await recoveryObserver.armValidationFailure();
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await confirmation
    .getByRole('alert')
    .filter({ hasText: 'Test recovery write failure' })
    .waitFor();
  if (process.platform === 'win32') {
    await assert.rejects(readFile(recoveredBFile), { code: 'EBUSY' });
    await assert.rejects(readFile(quitFile), { code: 'EBUSY' });
  }
  const failedWrite = await recoveryObserver.snapshot();
  assert.equal(failedWrite.validationFaultRejected, true);
  assert.equal(failedWrite.unexpectedValidationSuccess, false);
  assert.equal(failedWrite.faultFileUnchanged, true);
  assert.equal(failedWrite.faultBeforeSha256, failedWrite.faultAfterSha256);
  assert.equal(
    createHash('sha256')
      .update(await readFile(recoveryObserver.stateFile))
      .digest('hex'),
    failedWrite.faultBeforeSha256,
  );
  assert.equal(failedWrite.failed, beforeWrite.failed + 1);
  assert.equal(failedWrite.completedWrites, beforeWrite.completedWrites);
  assert.equal(
    (await recoveryObserver.evidence()).httpWrites,
    0,
    'Native failure must not retry via HTTP.',
  );
  const exited = app.waitForEvent('close');
  await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
  await exited;
  closedNormally = true;
  const recovered = await recoveryObserver.evidence();
  assert.equal(recovered.completedWrites, beforeWrite.completedWrites + 1);
  assert.equal(recovered.failed, beforeWrite.failed + 1);
  assert.equal(recovered.active, 0);
  assert.equal(recovered.truncated || recovered.metadataWriteFailed, false);
  assert.equal(recovered.httpWrites, 0);
  await readFile(recoveredBFile);
  const recovery = JSON.parse(await readFile(recoveryObserver.stateFile, 'utf8'));
  assert.equal(recovery.documents.length, 2);
  assert.ok(
    recovery.documents.every((document) => !document.dirty && document.sourceDraft === null),
  );
  assert.equal(
    JSON.parse(await readFile(quitFile, 'utf8')).text_variables.NOTE,
    freshSettings.text_variables.NOTE,
  );
  assert.equal(
    (await diskProject('B')).schematic.parts.find((part) => part.ref === 'R1').value,
    '3k',
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS: independent projects, native destinations, Source drafts, history, detached Agent streams, recovery, and multi-project quit with Save, Cancel and recovery retry.',
  );
} catch (error) {
  const page = app.windows()[0];
  if (page) {
    await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
    await writeFile(path.join(dir, 'failure.txt'), await page.locator('body').innerText()).catch(
      () => {},
    );
  }
  throw error;
} finally {
  await recoveryObserver?.restore().catch(() => {});
  if (!closedNormally) {
    await app
      .evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((window) => window.destroy()),
      )
      .catch(() => {});
    await app.close().catch(() => {});
  }
}
