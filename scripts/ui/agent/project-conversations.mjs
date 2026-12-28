// Conversations follow their project through close, reopen, quit, restart and failures.
// Real main script, preload, grants, native files, recovery and workspace in a temporary
// profile. No Electron, provider or bundled example is started or changed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { projectNativeFiles } from '../../../server/generated/project-format.mjs';
import { bundleWorkspace, launchDesktop } from '../support/controlled-desktop.mjs';
import { assertWindowsWriteBlocked } from '../../test-support/native-files.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const { createBlankProject } = await tsImport('../../../lib/project/blank.ts', import.meta.url);
const { withNativeProjectName } = await tsImport('../../../lib/kicad/project.ts', import.meta.url);
const shots = process.env.OPENPE_SCREENSHOT_DIR || (await createCheckOutput(import.meta.url));
await mkdir(shots, { recursive: true });
const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-project-conversations-'));
const workspace = await bundleWorkspace('project-conversations');
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});

async function until(read, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (true) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}
const missing = (error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
};
/** Writes a project. Another title leaves what an edit in another editor would. */
async function design(folder, name, title = name) {
  await mkdir(folder, { recursive: true });
  const project = withNativeProjectName({ ...createBlankProject(), name: title });
  const files = projectNativeFiles(project, `${name.toLowerCase()}.kicad_pro`);
  for (const file of files.files) await writeFile(path.join(folder, file.name), file.source);
  await writeFile(path.join(folder, 'NOTES.md'), 'Leave probe access beside the regulator.\n');
  return path.join(folder, files.entry);
}
const nameOnDisk = async (file) =>
  JSON.parse(await readFile(file, 'utf8')).text_variables.OPENPE_PROJECT_NAME;

let activeDesktop;

/** One profile with its own designs, launched as often as the scenario needs. */
async function scenario(name) {
  const root = path.join(directory, name);
  const profile = path.join(root, 'profile');
  const stored = path.join(profile, 'project-conversations-v1');
  const recoveryFile = path.join(profile, 'openpe-workspace-v2.json');
  const installation = path.join(root, 'installation');
  await mkdir(profile, { recursive: true });
  await mkdir(path.join(installation, 'examples'), { recursive: true });
  let desktop;
  const self = {
    root,
    stored,
    recoveryFile,
    installation,
    design: (title) => design(path.join(root, title), title),
    get desktop() {
      return desktop;
    },
    get page() {
      return desktop.page;
    },
    async launch(options = {}) {
      desktop = await launchDesktop({
        browser,
        workspace,
        profile,
        installation,
        ...options,
      });
      activeDesktop = desktop;
      return desktop;
    },
    button: (label) => desktop.page.getByRole('button', { name: label, exact: true }),
    rail: () => desktop.page.locator('.project-navigation:visible [data-project-id]'),
    input: () => desktop.page.getByRole('textbox', { name: 'Message your agent' }),
    // The header already names a project that is still opening, so this asks the rail.
    shown: (title) =>
      self
        .rail()
        .locator(`button[aria-current="page"][aria-label^=${JSON.stringify(`${title}, Project `)}]`)
        .waitFor(),
    dialog: (title) => desktop.page.getByRole('dialog', { name: title, exact: true }),
    projects: (count) =>
      until(async () => (await self.rail().count()) === count, `${count} open projects`),
    async open(file) {
      desktop.dialogs.open = file;
      const count = await self.rail().count();
      await self.button('Open project').first().click();
      await self.projects(count + 1);
      await self.input().waitFor();
    },
    recent: (file) =>
      desktop.page.locator(`.home-example[aria-description=${JSON.stringify(file)}]`),
    async create() {
      const count = await self.rail().count();
      await self.button('New project').first().click();
      await self.projects(count + 1);
      await desktop.page
        .locator('.header-project-title')
        .getByText('Untitled project', { exact: true })
        .waitFor();
      await self.input().waitFor();
    },
    async openRecent(file) {
      await desktop.page.locator('[aria-label="Home"]:visible').click();
      await self.recent(file).click();
      await self.input().waitFor();
    },
    close: () => desktop.page.locator('.header-project-close').click(),
    async closed(count = 0) {
      await self.projects(count);
      // Only a dialog that nobody expected could still be open here.
      assert.equal(await desktop.page.locator('dialog[open]').count(), 0);
    },
    newSession: () => desktop.page.locator('.chat-new-session:visible').click(),
    async send(text, reply) {
      const index = await desktop.page.evaluate(() => window.replies.length);
      await self.input().fill(text);
      await self.button('Send message').click();
      await desktop.page.waitForFunction((index) => window.replies.length > index, index);
      if (reply !== undefined) await self.finish(index, reply);
      return index;
    },
    async stream(index, text) {
      await desktop.page.evaluate(
        ([index, text]) => window.replies[index].send({ type: 'text', text }),
        [index, text],
      );
      await desktop.page.getByText(text).waitFor();
    },
    finish: (index, text) =>
      desktop.page.evaluate(
        ([index, text]) => {
          const { send, end } = window.replies[index];
          send({ type: 'text', text });
          send({ type: 'done', outcome: 'completed' });
          end();
        },
        [index, text],
      ),
    rename: async (title) => {
      await desktop.page.locator('.header-project-title').dblclick();
      const field = self.dialog('Rename project').getByRole('textbox', { name: 'Name' });
      await field.fill(title);
      await field.press('Enter');
      await desktop.page
        .locator('.project-navigation:visible button[aria-current="page"] .dirty-dot')
        .waitFor();
    },
    async annotate(comment) {
      const { page } = desktop;
      await self.button('Annotation mode').click();
      const tools = page.getByRole('toolbar', { name: 'Annotation tools', exact: true });
      await tools.getByRole('button', { name: 'Draw rectangle', exact: true }).click();
      const { x, y } = await page.locator('.canvas-wrap:visible').first().boundingBox();
      await page.mouse.move(x + 160, y + 160);
      await page.mouse.down();
      await page.mouse.move(x + 280, y + 240, { steps: 4 });
      await page.mouse.up();
      await page.getByRole('textbox', { name: 'Annotation comment' }).fill(comment);
      await self.button('Add').click();
    },
    session: (title) =>
      desktop.page
        .locator('.project-navigation:visible button[data-session-id]')
        .and(self.button(title)),
    async sessionMenu(title, action) {
      await self.session(title).click({ button: 'right' });
      await desktop.page.getByRole('menuitem', { name: action, exact: true }).click();
    },
    recovery: async () =>
      JSON.parse((await readFile(recoveryFile, 'utf8').catch(missing)) ?? 'null'),
    /** The conversations recovery holds for one project once they match. */
    held: (filename, matches, label = filename) =>
      until(async () => {
        const document = (await self.recovery())?.documents.find(
          (item) => item.filename === filename && matches(item),
        );
        if (!document) return false;
        const { sessions, activeSessionId } = document;
        return { sessions, activeSessionId };
      }, `recovery of ${label}`),
    files: async () =>
      ((await readdir(stored).catch(missing)) ?? []).filter((entry) => !entry.endsWith('.tmp')),
    kept: async () =>
      Promise.all(
        (await self.files()).map(async (entry) =>
          JSON.parse(await readFile(path.join(stored, entry), 'utf8')),
        ),
      ),
    async finished() {
      assert.deepEqual(desktop.errors, []);
      await desktop.exit();
    },
  };
  return self;
}
const draftOf = (document) =>
  document.sessions.find((session) => session.id === document.activeSessionId).draft;
const titleOf = ({ source }) => JSON.parse(source).project.name;
/** The project files as recovery holds them and as they are on disk. */
const filesIn = ({ source }) =>
  JSON.parse(source).nativeFiles.files.map(({ name, source }) => [name, source]);
const filesOnDisk = async (folder, document) =>
  Promise.all(
    filesIn(document).map(async ([name]) => [
      name,
      await readFile(path.join(folder, name), 'utf8'),
    ]),
  );
const turns = ({ sessions }) =>
  sessions[0].messages.map(({ role, text, outcome }) => [role, text, outcome]);

// Three ways to close a saved project, then deleting what it held.
async function closeAndReopen() {
  const app = await scenario('close');
  const supply = await app.design('Supply');
  await app.launch();
  const { page } = app;
  await app.open(supply);
  await app.send('Check the input filter', 'The filter suits this ripple.');
  await page.getByText('The filter suits this ripple.').waitFor();
  await app.newSession();
  await app.send('Compare the regulators', 'Both hold the load step.');
  await page.getByText('Both hold the load step.').waitFor();
  await app.sessionMenu('Compare the regulators', 'Rename');
  const name = page.getByRole('dialog', { name: 'Rename conversation' }).getByRole('textbox');
  await name.fill('Regulators');
  await name.press('Enter');
  await app.sessionMenu('Regulators', 'Pin');
  await app.newSession();
  await app.send('An early idea', 'Noted.');
  await page.getByText('Noted.').waitFor();
  await app.sessionMenu('An early idea', 'Archive');
  await app.newSession();
  await app.input().fill('Ask about the snubber next');
  await page.locator('.chat-panel:visible input[type=file]').setInputFiles({
    name: 'limits.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Peak current 3 A\n'),
  });
  await app.annotate('Place the snubber here');
  const filename = path.basename(supply);
  const before = await app.held(
    filename,
    (document) =>
      document.sessions.length === 4 &&
      document.sessions.at(-1).files?.length === 1 &&
      document.sessions.at(-1).annotations?.length === 1 &&
      draftOf(document) === 'Ask about the snubber next',
  );
  assert.equal(before.sessions[0].messages[1].text, 'The filter suits this ripple.');
  assert.deepEqual(
    [before.sessions[1].name, before.sessions[1].pinned, before.sessions[2].archived],
    ['Regulators', true, true],
  );
  assert.equal(before.activeSessionId, before.sessions[3].id);
  assert.equal(before.sessions[3].annotations[0].comment, 'Place the snubber here');
  const reopened = async (how) => {
    await app.openRecent(supply);
    await app.projects(1);
    assert.equal(await app.input().inputValue(), 'Ask about the snubber next', how);
    await page
      .getByRole('button', { name: /limits\.txt/ })
      .first()
      .waitFor();
    await app.button('Preview annotation 1').waitFor();
    assert.deepEqual(await app.held(filename, () => true), before, how);
    // The stored copy goes once recovery holds the project again.
    await until(async () => !(await app.files()).length, `one copy ${how}`);
  };

  await app.close();
  await app.closed();
  await reopened('after closing an unchanged project');

  await app.close();
  await app.closed();
  assert.equal(await app.recovery(), null);
  assert.deepEqual(await app.kept(), [{ version: 1, ...before }], 'Only the stored copy is left.');
  assert.ok(
    !(await readFile(path.join(app.stored, (await app.files())[0]), 'utf8')).includes(app.root),
    'The stored copy names no path.',
  );
  await reopened('after closing it again');

  const review = app.dialog('Save changes');
  await app.rename('Supply B');
  await app.close();
  await review.getByText('Save or discard before closing.', { exact: true }).waitFor();
  await review.getByRole('button', { name: 'Save', exact: true }).click();
  await app.closed();
  assert.equal(await nameOnDisk(supply), 'Supply B');
  await reopened('after Save');

  await app.rename('Supply C');
  await app.close();
  await review.getByRole('button', { name: 'Discard', exact: true }).click();
  await app.closed();
  assert.equal(await nameOnDisk(supply), 'Supply B');
  await reopened('after Discard');
  assert.equal(await page.locator('.header-project-title').innerText(), 'Supply B');

  // Leaving Recent only hides the project there.
  await app.close();
  await app.closed();
  await app.recent(supply).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from Recent', exact: true }).click();
  await app.recent(supply).waitFor({ state: 'detached' });
  await app.open(supply);
  assert.deepEqual(await app.held(filename, () => true), before, 'after leaving Recent');

  await app.sessionMenu('Regulators', 'Delete conversation');
  await app.held(filename, (document) => document.sessions.length === 3);
  await app.close();
  await app.closed();
  await app.openRecent(supply);
  const remaining = await app.held(filename, () => true);
  assert.deepEqual(
    remaining.sessions.map(({ id }) => id),
    [before.sessions[0], before.sessions[2], before.sessions[3]].map(({ id }) => id),
    'A deleted conversation stays deleted.',
  );

  // Renaming the KiCad files moves the project, and its conversations go along.
  await page.locator('.header-project-title').dblclick();
  const rename = app.dialog('Rename project');
  await rename.getByRole('textbox', { name: 'Name' }).fill('Regulator board');
  await rename.getByRole('checkbox', { name: 'Save and rename KiCad files' }).check();
  await rename.getByRole('button', { name: 'Rename', exact: true }).click();
  await rename.waitFor({ state: 'hidden' });
  await app.close();
  await app.closed();
  await app.openRecent(path.join(path.dirname(supply), 'Regulator board.kicad_pro'));
  assert.deepEqual(await app.held('Regulator board.kicad_pro', () => true), remaining);
  await app.finished();
  console.log('Close, Save and Discard keep every conversation. Deleted ones stay deleted.');
}

// A project without a saved location has nowhere to keep them, so closing asks first.
async function neverSaved() {
  for (const theme of ['light', 'dark']) {
    const app = await scenario(`never-saved-${theme}`);
    await app.launch({ theme });
    const { page, dialogs } = app.desktop;
    await app.create();
    await app.close();
    await app.closed();

    await app.create();
    await app.input().fill('Plan a 48 V supply');
    await app.close();
    const unsaved = app.dialog('Save project');
    await unsaved.getByText('Discard deletes its conversations.', { exact: true }).waitFor();
    await unsaved.screenshot({ path: `${shots}/close-unsaved-conversation-${theme}.png` });
    await page.screenshot({ path: `${shots}/close-unsaved-conversation-window-${theme}.png` });
    await page.keyboard.press('Escape');
    await unsaved.waitFor({ state: 'hidden' });
    await app.projects(1);
    assert.equal(await app.input().inputValue(), 'Plan a 48 V supply');
    await app.input().press('End');
    await app.input().pressSequentially(' with OVP');

    await app.close();
    await unsaved.getByRole('button', { name: 'Save', exact: true }).click();
    await unsaved
      .getByRole('alert')
      .getByText(/Save cancelled/)
      .waitFor();
    const plan = path.join(app.root, 'plan', 'plan.kicad_pro');
    await mkdir(path.dirname(plan));
    dialogs.save = plan;
    await unsaved.getByRole('button', { name: 'Save', exact: true }).click();
    await app.closed();
    await app.openRecent(plan);
    assert.equal(await app.input().inputValue(), 'Plan a 48 V supply with OVP');

    // The rail can ask about a project that is behind another one.
    await app.create();
    await app.send('Compare isolated options', 'A flyback fits.');
    await page.getByText('A flyback fits.').waitFor();
    const closeFromBehind = async () => {
      await app.rail().first().getByRole('button').first().click();
      await page.getByText('A flyback fits.').waitFor({ state: 'hidden' });
      await app.rail().last().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
    };
    await closeFromBehind();
    await unsaved.getByText('Discard deletes its conversations.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByText('A flyback fits.').waitFor();
    await app.rename('Isolated supply');
    await closeFromBehind();
    const changed = app.dialog('Save changes');
    await changed.getByText('Isolated supply', { exact: true }).waitFor();
    await changed.getByText('Discard also deletes its conversations.', { exact: true }).waitFor();
    await changed.screenshot({ path: `${shots}/close-unsaved-changes-${theme}.png` });
    await changed.getByRole('button', { name: 'Discard', exact: true }).click();
    await app.closed(1);
    assert.deepEqual(await app.files(), []);
    await app.finished();
  }
  console.log('Unsaved projects explain the loss and offer Save, Discard and Cancel.');
}

// Nothing closes until its conversations are stored. Each failure can be retried.
async function failures() {
  const app = await scenario('failures');
  const supply = await app.design('Supply');
  await app.launch();
  let { page } = app;
  const notice = (text) => page.getByRole('alert').filter({ hasText: text });
  await app.open(supply);
  await app.send('Check the input filter', 'The filter suits this ripple.');
  await app.input().fill('Keep this draft');
  const filename = path.basename(supply);
  const before = await app.held(filename, (document) => draftOf(document) === 'Keep this draft');
  await writeFile(app.stored, 'not a folder');
  await app.close();
  await notice(/Could not store this project's conversations.*try again/).waitFor();
  await page.screenshot({ path: `${shots}/close-not-stored.png`, animations: 'disabled' });
  await app.projects(1);
  assert.equal(await app.input().inputValue(), 'Keep this draft');
  assert.deepEqual(await app.held(filename, () => true), before);
  await page.getByRole('button', { name: 'Dismiss message', exact: true }).click();
  await app.rename('Supply B');
  await app.close();
  const review = app.dialog('Save changes');
  await review.getByRole('button', { name: 'Discard', exact: true }).click();
  await review
    .getByRole('alert')
    .getByText(/Could not store this project's conversations/)
    .waitFor();
  await rm(app.stored);
  await review.getByRole('button', { name: 'Discard', exact: true }).click();
  await app.closed();
  await app.openRecent(supply);
  assert.deepEqual(await app.held(filename, () => true), before, 'after a retry');

  // Recovery is rewritten second. When that fails the project stays, with one copy again.
  await until(async () => !(await app.files()).length, 'the stored copy to go');
  app.desktop.hooks.beforeRecovery = () => Promise.reject(new Error('The disk is full.'));
  await app.close();
  await notice(/The disk is full/).waitFor();
  await app.projects(1);
  assert.equal((await app.files()).length, 1);
  app.desktop.hooks.beforeRecovery = undefined;
  await until(async () => !(await app.files()).length, 'the unused copy to go');

  // The draft changes during the close and cannot be stored any more. Save still works.
  let release;
  app.desktop.hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
  await app.close();
  await until(() => release, 'the recovery write');
  await app.input().fill('Keep the later draft');
  await rm(app.stored, { recursive: true });
  await writeFile(app.stored, 'not a folder');
  app.desktop.hooks.beforeRecovery = undefined;
  release();
  await notice(/Could not store this project's conversations.*try again/).waitFor();
  await app.projects(1);
  await rm(app.stored);
  await app.rename('Supply C');
  await app.close();
  await review.getByRole('button', { name: 'Save', exact: true }).click();
  await app.closed();
  assert.equal(await nameOnDisk(supply), 'Supply C');
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'Keep the later draft');

  // A lock file that cannot be removed does not bring a closed project back.
  const { unlinkSync } = fs;
  fs.unlinkSync = (file) => {
    if (String(file).endsWith('.lck'))
      throw Object.assign(new Error('Not permitted.'), { code: 'EPERM' });
    return unlinkSync(file);
  };
  await app.close();
  await app.closed();
  await notice(
    /^The project closed, but a KiCad lock file .* close the project in KiCad, then delete the \.lck files/,
  ).waitFor();
  fs.unlinkSync = unlinkSync;
  for (const entry of await readdir(path.dirname(supply)))
    if (entry.endsWith('.lck')) await rm(path.join(path.dirname(supply), entry));
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'Keep the later draft');
  await app.input().fill('Keep this draft');
  await app.held(filename, (document) => draftOf(document) === 'Keep this draft');
  await app.finished();

  const limits = { projects: 64, projectBytes: 3000, totalBytes: 1 << 20 };
  await app.launch({ limits });
  ({ page } = app);
  await app.input().waitFor();
  await app.newSession();
  await app.send('A long analysis', 'x'.repeat(3000));
  await app.close();
  await notice(/exceed .* MB\. Delete one you no longer need, then try again\./).waitFor();
  await app.projects(1);
  await app.sessionMenu('A long analysis', 'Delete conversation');
  await app.close();
  await app.closed();
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'Keep this draft');
  await app.finished();
  console.log('A project stays open until its conversations are stored, and retrying works.');
}

// Restarting keeps the project's identity, so its folder and Recent entry still belong to it.
async function restart() {
  const app = await scenario('restart');
  const supply = await app.design('Supply');
  const filename = path.basename(supply);
  await app.launch();
  await app.open(supply);
  await app.send('Check the input filter', 'The filter suits this ripple.');
  await app.rename('Supply B');
  await app.input().fill('Then the snubber');
  const before = await app.held(
    filename,
    (document) => document.dirty && draftOf(document) === 'Then the snubber',
  );
  await app.finished();

  const { page, dialogs } = await app.launch();
  await page.getByText('The filter suits this ripple.').waitFor();
  assert.deepEqual(await app.held(filename, () => true), before);
  await app.button('Source').click();
  const files = page.getByRole('navigation', { name: 'Project files', exact: true });
  await files.getByRole('button', { name: 'NOTES.md', exact: true }).click();
  await page.getByText('Leave probe access beside the regulator.').first().waitFor();
  await app.button('Schematic').click();
  const query = await app.send('Read the notes');
  await page.evaluate((index) => {
    window.replies[index].send({
      type: 'capability-request',
      tool: 'openpe_query',
      runId: 'run',
      requestId: 'read',
      token: 'token',
      arguments: { name: 'project.files.read', input: { name: 'NOTES.md' } },
    });
  }, query);
  const read = await until(
    () => page.evaluate(() => window.toolResults.find(({ requestId }) => requestId === 'read')),
    'the Agent to read a project file',
  );
  assert.equal(read.result?.source, 'Leave probe access beside the regulator.\n', read.error);
  await app.finish(query, 'Done.');
  await app.input().fill('Then the snubber');
  const continued = await app.held(
    filename,
    (document) =>
      draftOf(document) === 'Then the snubber' && document.sessions[0].messages.length === 4,
  );

  // Recent leads back to the open project with its edits. Saving still asks where to write.
  await app.openRecent(supply);
  await app.projects(1);
  await app.rail().getByRole('button', { name: 'Supply B, Project 1, Unsaved changes' }).waitFor();
  const bytes = await readFile(supply, 'utf8');
  await app.rail().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
  await until(() => dialogs.saves.length === 1, 'the Save dialog');
  assert.equal(await readFile(supply, 'utf8'), bytes, 'Nothing is written without a choice.');
  await app.close();
  await app
    .dialog('Save changes')
    .getByText('Save or discard before closing.', { exact: true })
    .waitFor();
  await app.dialog('Save changes').getByRole('button', { name: 'Discard', exact: true }).click();
  await app.closed();
  await app.openRecent(supply);
  assert.deepEqual(await app.held(filename, () => true), continued, 'after restart and close');
  await app.finished();

  // Without its files the project opens from recovery as before, and quietly.
  const away = path.join(app.root, 'elsewhere');
  await rename(path.dirname(supply), away);
  await app.launch();
  await app.page.getByText('The filter suits this ripple.').waitFor();
  assert.equal(await app.page.getByRole('alert').count(), 0);
  await app.close();
  await app.closed();
  await rename(away, path.dirname(supply));
  await app.openRecent(supply);
  assert.deepEqual(await app.held(filename, () => true), continued, 'after its files returned');

  // A project saved elsewhere after a restart leaves its original free to open.
  await app.finished();
  await app.launch();
  await app.input().waitFor();
  const copy = path.join(app.root, 'Copy', 'copy.kicad_pro');
  await mkdir(path.dirname(copy));
  app.desktop.dialogs.save = copy;
  await app.rail().click({ button: 'right' });
  await app.page.getByRole('menuitem', { name: 'Save as', exact: true }).click();
  await app.held('copy.kicad_pro', () => true);
  await app.openRecent(supply);
  await app.projects(2);
  assert.equal(await app.input().inputValue(), '', 'The conversations moved with the copy.');
  await app.input().fill('A question about the original');
  await app.close();
  await app.closed(1);
  await app.finished();
  await app.launch();
  await app.openRecent(copy);
  await app.projects(1);
  await app.close();
  await app.closed();
  await app.openRecent(copy);
  assert.deepEqual(await app.held('copy.kicad_pro', () => true), continued);
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'A question about the original');
  await app.finished();
  console.log('Restarted projects keep their folder, Recent entry and conversations.');
}

// Files changed in another editor, before a restart or beside a project that is open.
async function changedElsewhere() {
  const app = await scenario('changed');
  const supply = await app.design('Supply');
  const folder = path.dirname(supply);
  const filename = path.basename(supply);
  const edit = (title) => design(folder, 'Supply', title);
  const current = (title, matches = () => true) =>
    until(
      async () =>
        (await app.recovery())?.documents.find(
          (item) => item.filename === filename && titleOf(item) === title && matches(item),
        ),
      `recovery of ${title}`,
    );
  const held = async (title, matches) => {
    const { sessions, activeSessionId } = await current(title, matches);
    return { sessions, activeSessionId };
  };
  const notices = () => app.page.getByRole('alert').allInnerTexts();
  const changedNotice =
    'The project files changed on disk. This version has your unsaved changes. Open the project from Recent to see the new files.';
  const joined = (...sets) => ({
    sessions: sets.flatMap(({ sessions }) => sessions),
    activeSessionId: sets.at(-1).activeSessionId,
  });
  const project = (title) =>
    app.rail().getByRole('button', { name: new RegExp(`^${title}, Project`) });
  const select = async (title) => {
    await project(title).click();
    await app.shown(title);
  };
  const closeAll = async () => {
    for (let left = await app.rail().count(); left; left--) {
      await app.close();
      if (await app.rail().locator('button[aria-current="page"] .dirty-dot').count())
        await app
          .dialog('Save changes')
          .getByRole('button', { name: 'Discard', exact: true })
          .click();
      await app.closed(left - 1);
    }
  };

  // Without unsaved edits the project continues with the files on disk.
  await app.launch();
  await app.open(supply);
  await app.send('Check the input filter', 'The filter suits this ripple.');
  await app.newSession();
  await app.input().fill('Ask about the snubber next');
  await app.annotate('Place the snubber here');
  await app.held(filename, ({ sessions }) => sessions[1]?.annotations?.length === 1);
  await app.session('Check the input filter').click();
  const before = await held(
    'Supply',
    ({ sessions, activeSessionId }) =>
      sessions[0].messages[1]?.outcome === 'completed' &&
      sessions[1].draft === 'Ask about the snubber next' &&
      activeSessionId === sessions[0].id,
  );
  await app.finished();
  await edit('Supply B');

  await app.launch();
  await app.shown('Supply B');
  await app.projects(1);
  await app.page.getByText('The filter suits this ripple.').waitFor();
  assert.deepEqual(await notices(), []);
  const replaced = await current('Supply B');
  // Windows may deny independent reads while the project is open.
  await assertWindowsWriteBlocked(supply);
  assert.equal(replaced.dirty, false);
  assert.deepEqual(await held('Supply B'), before, 'after the files changed');
  await app.page.screenshot({ path: path.join(shots, 'changed-files.png') });
  await app.close();
  await app.closed();
  assert.deepEqual(filesIn(replaced), await filesOnDisk(folder, replaced));
  await app.openRecent(supply);
  await app.shown('Supply B');
  assert.deepEqual(await held('Supply B'), before, 'after closing the changed project');
  await until(async () => !(await app.files()).length, 'one copy of the conversations');

  // It is open from disk like any other, so saving needs no destination.
  await app.rename('Supply C');
  await project('Supply C').click({ button: 'right' });
  await app.page.getByRole('menuitem', { name: 'Save', exact: true }).click();
  await current('Supply C', (item) => !item.dirty);
  await assertWindowsWriteBlocked(supply);
  assert.deepEqual(app.desktop.dialogs.saves, []);
  await app.finished();
  assert.equal(await nameOnDisk(supply), 'Supply C', 'Save in place');

  // Unsaved edits stay open and say so. Recent opens the files on disk beside them.
  await app.launch();
  await app.shown('Supply C');
  await app.rename('Supply D');
  const edited = await held('Supply D', ({ dirty }) => dirty);
  assert.deepEqual(edited, before);
  await app.finished();
  await edit('Supply E');
  await app.launch();
  await app.shown('Supply D');
  await app.projects(1);
  assert.deepEqual(await notices(), [changedNotice]);
  assert.deepEqual(await held('Supply D', ({ dirty }) => dirty), before);
  await app.page.screenshot({ path: path.join(shots, 'changed-files-unsaved.png') });
  await app.openRecent(supply);
  await app.projects(2);
  await app.shown('Supply E');
  assert.equal(await app.input().inputValue(), '', 'Each copy has its own conversations.');
  await app.send('Review the new layout', 'The loop is shorter now.');
  const second = await held(
    'Supply E',
    ({ sessions }) => sessions[0].messages[1]?.outcome === 'completed',
  );
  assert.deepEqual(await held('Supply D', ({ dirty }) => dirty), before);

  // Both copies restart as they were. The one with the files on disk closes last.
  await app.finished();
  await app.launch();
  await app.shown('Supply E');
  await app.projects(2);
  assert.deepEqual(await notices(), []);
  assert.deepEqual(await held('Supply E'), second);
  assert.deepEqual(await held('Supply D', ({ dirty }) => dirty), before);
  await app.openRecent(supply);
  await app.shown('Supply E');
  await app.projects(2);
  await select('Supply D');
  await closeAll();
  assert.equal((await app.files()).length, 2);
  await app.openRecent(supply);
  await app.shown('Supply E');
  const both = joined(before, second);
  assert.deepEqual(await held('Supply E'), both, 'after closing the older copy first');

  // Closing them the other way round keeps both sets as well.
  await app.rename('Supply F');
  await held('Supply F', ({ dirty }) => dirty);
  await app.finished();
  await edit('Supply G');
  await app.launch();
  await app.shown('Supply F');
  await app.openRecent(supply);
  await app.shown('Supply G');
  await app.input().fill('Which parts changed?');
  const third = await held('Supply G', (item) => draftOf(item) === 'Which parts changed?');
  await closeAll();
  await app.openRecent(supply);
  await app.shown('Supply G');
  let kept = joined(third, both);
  assert.deepEqual(await held('Supply G'), kept, 'after closing the current copy first');
  await app.finished();

  // A draft in the Source editor is an unsaved edit too.
  const state = await app.recovery();
  const [document] = state.documents;
  document.sourceDraft = `${document.source}\n`;
  await writeFile(app.recoveryFile, JSON.stringify(state));
  await edit('Supply H');
  await app.launch();
  await app.shown('Supply G');
  assert.deepEqual(await notices(), [changedNotice]);
  assert.equal((await current('Supply G')).sourceDraft, document.sourceDraft);
  await closeAll();
  await app.openRecent(supply);
  await app.shown('Supply H');
  assert.deepEqual(await held('Supply H'), kept, 'after closing a draft');
  await app.finished();

  // Files that change beside a restarted project open next to it. The next restart leaves
  // one project with the conversations of both, and the one in front stays selected.
  for (const [older, newer, front] of [
    ['Supply H', 'Supply I', 'Supply H'],
    ['Supply I', 'Supply J', 'Supply J'],
  ]) {
    await app.launch();
    await app.shown(older);
    await app.openRecent(supply);
    await app.projects(1);
    await edit(newer);
    await app.openRecent(supply);
    await app.projects(2);
    await app.shown(newer);
    await app.input().fill(`Compare ${newer}`);
    const added = await held(newer, (item) => draftOf(item) === `Compare ${newer}`);
    await select(front);
    await until(async () => {
      const { documents, activeDocumentId } = await app.recovery();
      return documents.some((item) => item.id === activeDocumentId && titleOf(item) === front);
    }, 'the project in front');
    // Choosing a project in the rail opens its last conversation.
    const { activeSessionId } = await held(front);
    await app.finished();
    await app.launch();
    await app.shown(newer);
    await app.projects(1);
    assert.deepEqual(await notices(), []);
    kept = { ...joined(kept, added), activeSessionId };
    // Recovery still lists both projects until the first write after the restart.
    const merged = await held(newer, ({ sessions }) => sessions.length === kept.sessions.length);
    assert.deepEqual(merged, kept, `${front} in front before the restart`);
    await app.finished();
  }

  // Files that cannot be opened leave the project as it was and say why. Others go on.
  await app.launch();
  await app.shown('Supply J');
  const load = await app.design('Load');
  await app.open(load);
  await app.shown('Load');
  await app.input().fill('Check the connector');
  await app.held(path.basename(load), (item) => draftOf(item) === 'Check the connector');
  await app.finished();
  await edit('Supply K');
  await design(path.dirname(load), 'Load', 'Load B');
  const marker = path.join(folder, '~supply.kicad_sch.lck');
  const sheet = path.join(folder, 'supply.kicad_sch');
  const schematic = await readFile(sheet, 'utf8');
  for (const [reason, block, repair] of [
    [
      '"supply.kicad_sch" is in use. Close it in the other editor and try again.',
      () => writeFile(marker, 'KiCad'),
      () => rm(marker),
    ],
    [
      'Unbalanced schematic parentheses.',
      () => writeFile(sheet, schematic.slice(0, schematic.length / 2)),
      () => writeFile(sheet, schematic),
    ],
  ]) {
    await block();
    await app.launch();
    await app.shown('Load B');
    await app.projects(2);
    assert.equal(await app.input().inputValue(), 'Check the connector');
    assert.deepEqual(await notices(), []);
    await select('Supply J');
    assert.deepEqual(await notices(), [
      `This is the version from your last session. The project files on disk could not be opened. ${reason}`,
    ]);
    await app.page.screenshot({ path: path.join(shots, 'changed-files-unreadable.png') });
    assert.deepEqual(await held('Supply J'), kept);
    await select('Load B');
    await app.finished();
    await repair();
  }
  await app.launch();
  await app.shown('Load B');
  await app.projects(2);
  await select('Supply K');
  assert.deepEqual(await held('Supply K'), kept, 'once the files can be opened');
  await app.finished();
  console.log('Files changed in another editor replace a project that has no unsaved edits.');
}

// Quit and update restart review unsaved work together and store what leaves recovery.
async function quit() {
  const app = await scenario('quit');
  const supply = await app.design('Supply');
  const load = await app.design('Load');
  let desktop = await app.launch();
  let { page } = desktop;
  await app.open(supply);
  await app.input().fill('Supply draft');
  await app.open(load);
  await app.send('Check the load step', 'It settles in time.');
  await page.getByText('It settles in time.').waitFor();
  await app.input().fill('Load draft');
  await app.rename('Load B');
  const before = await app.held('load.kicad_pro', (item) => item.dirty && draftOf(item) !== '');
  const review = () => app.dialog('Save changes');
  const choose = (choice) => review().getByRole('button', { name: choice, exact: true }).click();

  // An unchanged project stays in recovery without a question, saved or not.
  await app.create();
  await app.input().fill('Unsaved notes');

  // An interrupted review changes nothing.
  await app.create();
  await app.input().fill('Unsaved draft');
  await app.rename('Sketch');
  desktop.requestClose();
  await review().getByText('Load B', { exact: true }).waitFor();
  await review().getByText('Save or discard before closing.', { exact: true }).waitFor();
  await choose('Discard');
  await review().getByText('Sketch', { exact: true }).waitFor();
  await review().getByText('Discard also deletes its conversations.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await review().waitFor({ state: 'hidden' });
  await app.projects(4);
  assert.equal(await app.input().inputValue(), 'Unsaved draft');
  await until(async () => (await app.recovery()).documents.length === 4, 'recovery of all four');

  // A reply still runs in one of the projects that will be discarded.
  await app.rail().nth(1).getByRole('button').first().click();
  await page.getByText('It settles in time.').waitFor();
  const running = await app.send('Explain the ripple');
  await app.stream(running, 'Mostly the inductor.');
  await app.input().fill('Load draft');

  // The window stays while the conversations of a discarded project cannot be stored.
  await writeFile(app.stored, 'not a folder');
  desktop.requestClose();
  await choose('Discard');
  await review().getByText('Sketch', { exact: true }).waitFor();
  await choose('Discard');
  await review()
    .getByRole('alert')
    .getByText(/Could not store this project's conversations/)
    .waitFor();
  assert.equal((await app.recovery()).documents.length, 4, 'Recovery still has every project.');
  await rm(app.stored);
  await choose('Discard');
  await until(() => desktop.closed, 'the window to close');
  assert.deepEqual((await app.recovery()).documents.map(draftOf), [
    'Supply draft',
    'Unsaved notes',
  ]);
  const [{ version: _version, ...left }, ...others] = await app.kept();
  assert.deepEqual(others, [], 'The conversations of the unsaved project went as announced.');
  assert.deepEqual([left.activeSessionId, draftOf(left)], [before.activeSessionId, 'Load draft']);
  assert.deepEqual(left.sessions[0].messages.slice(0, 2), before.sessions[0].messages);
  assert.deepEqual(turns(left).slice(2), [
    ['user', 'Explain the ripple', undefined],
    ['assistant', 'Mostly the inductor.', 'cancelled'],
  ]);
  await app.finished();

  desktop = await app.launch();
  ({ page } = desktop);
  await app.projects(2);
  await app.openRecent(load);
  await app.projects(3);
  await page.getByText('Mostly the inductor.').waitFor();
  assert.deepEqual(await app.held('load.kicad_pro', () => true), left, 'after quit');
  assert.equal(await page.locator('.header-project-title').innerText(), 'Load');

  // An update restart that cannot start brings the discarded project back to recovery.
  await app.rename('Load C');
  await page.evaluate(() => {
    window.openpe = {
      ...window.openpe,
      resolveClose: () =>
        new Promise((_resolve, reject) => {
          window.refuseRestart = () => reject(new Error('The installer could not start.'));
        }),
    };
    window.desktopEvent('openpe:close-requested', ['update']);
  });
  await choose('Discard');
  await page.waitForFunction(() => window.refuseRestart);
  assert.deepEqual(await app.kept(), [{ version: 1, ...left }]);
  assert.equal((await app.recovery()).documents.length, 2);
  await page.evaluate(() => window.refuseRestart());
  await page
    .getByRole('alert')
    .getByText(/installer could not start/)
    .waitFor();
  await app.projects(3);
  assert.deepEqual(await app.held('load.kicad_pro', (item) => item.dirty), left);
  await until(async () => !(await app.files()).length, 'one copy after a refused restart');
  assert.equal(await app.input().inputValue(), 'Load draft');
  await app.finished();
  console.log('Quit and update restart keep the conversations of discarded projects.');
}

// A process can end between the two writes. Recovery wins, and nothing appears twice.
async function interrupted() {
  const app = await scenario('interrupted');
  const supply = await app.design('Supply');
  const filename = path.basename(supply);
  let desktop = await app.launch();
  await app.open(supply);
  await app.send('Check the input filter', 'The filter suits this ripple.');
  await app.newSession();
  await app.send('Compare the regulators', 'Both hold the load step.');
  const before = await app.held(
    filename,
    ({ sessions }) => sessions.length === 2 && sessions[1].messages[1]?.outcome === 'completed',
  );
  const never = () => new Promise(() => {});
  desktop.hooks.beforeRecovery = never;
  await app.close();
  await until(async () => (await app.files()).length === 1, 'the stored copy');
  await desktop.exit();
  assert.equal((await app.recovery()).documents.length, 1, 'Both places hold the project.');

  desktop = await app.launch();
  await app.projects(1);
  await desktop.page.getByText('Both hold the load step.').waitFor();
  assert.deepEqual(await app.held(filename, () => true), before, 'after an interrupted close');
  await until(async () => !(await app.files()).length, 'one copy after an interrupted close');
  await app.sessionMenu('Compare the regulators', 'Delete conversation');
  await app.held(filename, ({ sessions }) => sessions.length === 1);
  await app.close();
  await app.closed();
  const remaining = await app.kept();
  assert.deepEqual(remaining[0].sessions, [before.sessions[0]]);

  // Opened again, but recovery never recorded it.
  desktop.hooks.beforeRecovery = never;
  await app.openRecent(supply);
  await desktop.page.getByText('The filter suits this ripple.').waitFor();
  await desktop.page.waitForTimeout(1000);
  assert.deepEqual(await app.kept(), remaining, 'The stored copy waits for recovery.');
  await desktop.exit();
  assert.equal(await app.recovery(), null);
  desktop = await app.launch();
  await app.openRecent(supply);
  const { version: _version, ...expected } = remaining[0];
  assert.deepEqual(await app.held(filename, () => true), expected, 'after an interrupted open');

  // Replacing the page in the middle of closing leaves the project open or closed, never lost.
  let release;
  desktop.hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
  await app.close();
  await until(() => release, 'the recovery write');
  desktop.hooks.beforeRecovery = undefined;
  const reloading = desktop.reload();
  release();
  await reloading;
  await app.button('Open project').first().waitFor();
  await until(async () => (await app.recovery()) === null, 'recovery without the project');
  assert.deepEqual((await app.kept())[0].sessions, expected.sessions);
  await app.projects(0);
  await app.openRecent(supply);
  assert.deepEqual(await app.held(filename, () => true), expected, 'after replacing the page');
  await desktop.reload();
  await desktop.page.getByText('The filter suits this ripple.').waitFor();
  assert.deepEqual(await app.held(filename, () => true), expected, 'after replacing it again');
  await app.finished();
  console.log('An interrupted close, open or page keeps one complete set of conversations.');
}

// Work can go on in the closing project and in others while files are written.
async function whileClosing() {
  const app = await scenario('while-closing');
  const supply = await app.design('Supply');
  const load = await app.design('Load');
  const desktop = await app.launch();
  const { page, hooks } = desktop;
  await app.open(load);
  const background = await app.send('Check the load step');
  await app.open(supply);
  const partial = await app.send('Explain the layout');
  await app.stream(partial, 'Start with the hot loop.');
  await app.input().fill('Next: ');
  let release;
  hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
  // A second click cannot start another close.
  await page.locator('.header-project-close').evaluate((button) => {
    button.click();
    button.click();
  });
  await until(() => release, 'the recovery write');
  assert.equal(await page.evaluate((index) => window.replies[index].open, partial), false);
  await app.input().press('End');
  await app.input().pressSequentially('the ground return');
  // Asking for the same project meanwhile has no effect. It opens normally once it has closed.
  desktop.dialogs.open = supply;
  await app.button('Open project').first().click();
  await app.finish(background, 'It settles in time.');
  await page.waitForFunction(
    () => document.querySelector('.project-navigation [aria-label^="Load"]') !== null,
  );
  hooks.beforeRecovery = undefined;
  release();
  await app.closed(1);
  const other = await app.held(
    'load.kicad_pro',
    ({ sessions }) => sessions[0].messages[1]?.outcome === 'completed',
  );
  assert.equal(other.sessions[0].messages[1].text, 'It settles in time.');
  await app.openRecent(supply);
  await page.getByText('Start with the hot loop.').waitFor();
  await page.getByText('Generation stopped', { exact: true }).waitFor();
  assert.equal(await app.input().inputValue(), 'Next: the ground return');
  assert.deepEqual(turns(await app.held('supply.kicad_pro', () => true)), [
    ['user', 'Explain the layout', undefined],
    ['assistant', 'Start with the hot loop.', 'cancelled'],
  ]);
  // A draft that is being saved when the project closes cannot take the stored copy along.
  release = undefined;
  hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
  await app.input().fill('Next: the return path');
  await until(() => release, 'the draft write');
  hooks.beforeRecovery = undefined;
  // The composer has to be gone when the project lets go of its files.
  await page.evaluate(() => {
    const composer = document.activeElement;
    const { releaseFile } = window.openpe;
    window.openpe.releaseFile = (fileId) => {
      window.composerLeft = !composer.isConnected;
      return releaseFile(fileId);
    };
  });
  await app.close();
  await page.waitForTimeout(100);
  release();
  await app.closed(1);
  assert.equal(
    await page.evaluate(() => window.composerLeft),
    true,
    'A project that is still shown keeps access to its files.',
  );
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'Next: the return path');
  // A project that was empty when its close began asks again about a draft typed since.
  const unsaved = app.dialog('Save project');
  for (const choice of ['Discard', 'Save']) {
    await app.create();
    await until(async () => (await app.recovery()).documents.length === 3, 'the new project');
    release = undefined;
    hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
    await app.close();
    await until(() => release, 'the recovery write');
    await app.input().fill('Plan a 48 V supply');
    hooks.beforeRecovery = undefined;
    release();
    await page
      .getByRole('alert')
      .getByText(/has a new message or draft\. Close it again to choose what to keep\./)
      .waitFor();
    await app.projects(3);
    assert.equal(await app.input().inputValue(), 'Plan a 48 V supply');
    const plan = path.join(app.root, 'Plan', 'plan.kicad_pro');
    await mkdir(path.dirname(plan), { recursive: true });
    desktop.dialogs.save = plan;
    await app.close();
    await unsaved.getByRole('button', { name: choice, exact: true }).click();
    await app.closed(2);
    assert.equal(desktop.dialogs.saves.length, choice === 'Save' ? 1 : 0);
    if (choice === 'Discard') continue;
    assert.ok((await readFile(plan, 'utf8')).length);
    await app.openRecent(plan);
    assert.equal(await app.input().inputValue(), 'Plan a 48 V supply');
    await app.close();
    await app.closed(2);
  }
  // The other projects work normally afterwards.
  await app.openRecent(supply);
  await app.send('Continue', 'Then the return path.');
  await page.getByText('Then the return path.').waitFor();
  await app.finished();
  console.log('Drafts and replies that arrive during a close are kept in the right project.');
}

// One project can still be letting go of its files while the next one closes.
async function closingInTurn() {
  const app = await scenario('closing-in-turn');
  const first = await app.design('First');
  const second = await app.design('Second');
  const load = await app.design('Load');
  const { page, hooks } = await app.launch();
  await app.open(load);
  const background = await app.send('Check the load step');
  for (const [file, draft] of [
    [second, 'Keep the second draft'],
    [first, 'Keep the first draft'],
  ]) {
    await app.open(file);
    await app.input().fill(draft);
    await app.held(path.basename(file), (document) => draftOf(document) === draft);
  }
  await page.evaluate(() => {
    const { releaseFile } = window.openpe;
    window.openpe.releaseFile = (fileId) => {
      window.openpe.releaseFile = releaseFile;
      return new Promise((resolve) => (window.letGo = resolve)).then(() => releaseFile(fileId));
    };
  });
  await app.close();
  await app.closed(2);
  await page.waitForFunction(() => window.letGo);
  await app.shown('Second');
  let release;
  hooks.beforeRecovery = () => new Promise((resolve) => (release = resolve));
  await app.close();
  await until(() => release, 'the recovery write');
  await page.evaluate(() => window.letGo());
  // A reply that ends elsewhere would start an automatic write once the draft delay is over.
  await page.waitForTimeout(100);
  await app.finish(background, 'It settles in time.');
  await page.waitForTimeout(1200);
  hooks.beforeRecovery = undefined;
  release();
  await app.closed(1);
  await until(async () => (await app.recovery()).documents.length === 1, 'the last recovery write');
  await page.waitForTimeout(1000);
  assert.equal((await app.files()).length, 2, 'Both closed projects keep their conversations.');
  await app.openRecent(second);
  assert.equal(await app.input().inputValue(), 'Keep the second draft');
  await app.openRecent(first);
  assert.equal(await app.input().inputValue(), 'Keep the first draft');
  await app.finished();
  console.log('Closing projects in turn keeps the conversations of each.');
}

// Bundled examples keep their identity when an update installs them somewhere else.
async function examples() {
  const app = await scenario('examples');
  const place = path.join('examples', 'Buck');
  await design(path.join(app.installation, place), 'Buck');
  const later = path.join(app.root, 'later installation');
  await cp(app.installation, later, { recursive: true });
  await app.launch();
  const home = () => app.page.locator('[aria-label="Home"]:visible').click();
  const card = () => app.button('Open buck example');
  await card().click();
  await app.input().fill('Raise the switching frequency');
  const before = await app.held(
    'buck.kicad_pro',
    (document) => draftOf(document) === 'Raise the switching frequency',
  );
  await app.close();
  await app.closed();
  await app.finished();

  await app.launch({ installation: later });
  await card().click();
  await app.input().waitFor();
  assert.equal(await app.input().inputValue(), 'Raise the switching frequency');
  assert.deepEqual(await app.held('buck.kicad_pro', () => true), before, 'after an update');
  await app.finished();
  await app.launch({ installation: later });
  await app.input().waitFor();
  assert.deepEqual(await app.held('buck.kicad_pro', () => true), before, 'after a restart');
  await app.close();
  await app.closed();

  // Recent opens the same example as an ordinary project. Home leads back to it after a restart.
  await app.openRecent(path.join(later, place, 'buck.kicad_pro'));
  assert.deepEqual(await app.held('buck.kicad_pro', () => true), before, 'from Recent');
  await app.finished();
  await app.launch({ installation: later });
  await app.input().waitFor();
  await home();
  await card().click();
  await app.input().waitFor();
  await app.projects(1);
  assert.equal(await app.input().inputValue(), 'Raise the switching frequency');
  // An example that changed since then opens from disk.
  await design(path.join(later, place), 'Buck', 'Buck C');
  await home();
  await card().click();
  await app.projects(2);
  await app.page.locator('.header-project-title').getByText('Buck C', { exact: true }).waitFor();
  assert.equal(await app.input().inputValue(), '');
  await app.close();
  await app.closed(1);
  await app.close();
  await app.closed();

  // Edits recovered from an interrupted example become a separate project.
  await home();
  await card().click();
  await app.input().waitFor();
  await app.rename('Buck B');
  await app.held('buck.kicad_pro', ({ projectKey }) => projectKey, 'the example');
  await until(
    async () => (await app.recovery()).documents[0].dirty,
    'recovery of the example edits',
  );
  await app.finished();
  await app.launch({ installation: later });
  await app.page
    .getByRole('alert')
    .getByText(/separate project/)
    .waitFor();
  assert.equal(await app.input().inputValue(), 'Raise the switching frequency');
  await home();
  await card().click();
  await app.projects(2);
  await app.input().fill('A question about the original');
  await until(
    async () => (await app.recovery()).documents.length === 2,
    'recovery of both projects',
  );
  await app.close();
  await app.closed(1);
  await app.close();
  await app
    .dialog('Save changes')
    .getByText('Discard also deletes its conversations.', { exact: true })
    .waitFor();
  await app.finished();
  console.log('Example conversations survive a restart, Recent and a moved installation.');
}

// Stored files that cannot be used stay where they are and never block the project.
async function damagedFiles() {
  const app = await scenario('damaged');
  const supply = await app.design('Supply');
  const filename = path.basename(supply);
  await app.launch();
  const { page } = app;
  const notice = page
    .getByRole('alert')
    .getByText(
      /Some earlier conversations of this project could not be read\. Their file was kept\./,
    );
  await app.open(supply);
  await app.input().fill('First draft');
  await app.held(filename, (document) => draftOf(document) === 'First draft');
  await app.close();
  await app.closed();
  const [entry] = await app.files();
  const file = path.join(app.stored, entry);
  const intact = await readFile(file, 'utf8');
  await writeFile(file, intact.slice(0, -9));
  await app.openRecent(supply);
  await notice.waitFor();
  assert.equal(await app.input().inputValue(), '');
  await app.held(filename, () => true);
  await app.close();
  await app.closed();
  assert.equal(await readFile(file, 'utf8'), intact.slice(0, -9), 'An unused project leaves it.');

  // Reading works again after a repair.
  await writeFile(file, intact);
  await app.openRecent(supply);
  assert.equal(await app.input().inputValue(), 'First draft');
  await until(async () => !(await app.files()).length, 'the stored copy to go');
  await app.close();
  await app.closed();
  await writeFile(file, '{');
  await app.openRecent(supply);
  await notice.waitFor();
  await app.input().fill('Second draft');
  await app.close();
  await app.closed();
  assert.equal((await app.files()).length, 2);
  assert.equal(await readFile(file, 'utf8'), '{', 'New conversations leave its bytes alone.');
  await app.openRecent(supply);
  await notice.waitFor();
  assert.equal(await app.input().inputValue(), 'Second draft');
  await until(async () => (await app.files()).length === 1, 'only the damaged file to stay');
  assert.equal(await readFile(file, 'utf8'), '{');
  await rm(file);
  await app.finished();

  // Recovery keeps its own rules: refuse an invalid identity, accept a file without one.
  const recovery = await app.recovery();
  const { projectKey, savedDigest, ...older } = recovery.documents[0];
  assert.match(projectKey, /^recent:[0-9a-f]{64}$/);
  assert.match(savedDigest, /^[0-9a-f]{64}$/);
  const invalid = JSON.stringify({
    ...recovery,
    documents: [{ ...older, projectKey: path.join(app.root, 'Supply') }],
  });
  await writeFile(app.recoveryFile, invalid);
  await app.launch();
  await app.page
    .getByRole('alert')
    .getByText(/Invalid saved project identity.*recovery file was preserved/)
    .waitFor();
  await app.projects(0);
  assert.equal(await readFile(app.recoveryFile, 'utf8'), invalid);
  await app.finished();
  await writeFile(app.recoveryFile, JSON.stringify({ ...recovery, documents: [older] }));
  await app.launch();
  await app.input().waitFor();
  assert.equal(await app.input().inputValue(), 'Second draft');
  await app.finished();
  console.log('Damaged files are reported and kept. Recovery without an identity still opens.');
}

const scenarios = {
  closeAndReopen,
  neverSaved,
  failures,
  restart,
  changedElsewhere,
  quit,
  interrupted,
  whileClosing,
  closingInTurn,
  examples,
  damagedFiles,
};
const selected = process.argv.slice(2);
try {
  for (const name of selected.length ? selected : Object.keys(scenarios)) await scenarios[name]();
  console.log('PASS: conversations stay with their project.');
} finally {
  // Release native handles even if an assertion fails before finished().
  if (activeDesktop && !activeDesktop.closed) await activeDesktop.exit();
  await browser.close();
  await rm(directory, { recursive: true, force: true });
}
