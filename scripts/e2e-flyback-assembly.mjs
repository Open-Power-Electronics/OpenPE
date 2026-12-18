// Opt-in Electron verification. Pass the emc-redraw-* directory name from
// check-model-cad-ui.mjs --flyback to edit the actual GUI-built project.
// Or pass --from-freecad <file> [emc-redraw-*] for a recomputed cover from
// the bundled example or that redraw. Only the isolated copy is overwritten.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, copyFile, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { readNativeProject } from '../electron/native-project.cjs';
import { assemblyDocument, assemblyModel, readAssemblyArchive } from '../server/project-format.mjs';
import { readFreeCadDocument } from '../server/freecad-reader.mjs';
import { waitForAsync } from './async-browser-test-helpers.mjs';
import { fileMenuAction } from './file-menu-test-helpers.mjs';
import { readSource, selectSourceFile } from './source-editor-test-helpers.mjs';
import { flybackInspector } from './flyback-edit-helpers.mjs';

const { modelCadMachining } = await tsImport('../lib/model-cad-machining.ts', import.meta.url);
const fromFreeCad = process.argv[2] === '--from-freecad';
const external = fromFreeCad ? await readFile(process.argv[3]) : null;
const fixture = fromFreeCad ? process.argv[4] : process.argv[2];
if (fixture && !/^emc-redraw-[a-zA-Z0-9]+$/.test(fixture))
  throw new Error('Expected the name of an isolated EMC redraw directory.');
const root = path.resolve('test-results/model-cad');
await mkdir(root, { recursive: true });
const folder = await mkdtemp(path.join(root, fromFreeCad ? 'emc-freecad-' : 'emc-edit-'));
const project = path.join(folder, 'project');
const entry = 'emc-flyback.kicad_pro';
const document = 'emc-flyback.FCStd';
const source = fixture
  ? path.join(root, fixture, 'project')
  : path.resolve('examples/project/emc-flyback');
console.log('Assembly edit evidence', folder);
const native = await readNativeProject(path.join(source, entry));
const files = native.files.map((file) => file.name);
const models = (await readdir(path.join(source, 'models'), { withFileTypes: true }))
  .filter((item) => item.isFile() && /\.step$/i.test(item.name))
  .map((item) => 'models/' + item.name);
for (const name of [...files, ...models]) {
  const target = path.join(project, name);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(source, name), target);
}
const bytes = () => readFile(path.join(project, document));
const original = await bytes();
const initial = assemblyModel(readAssemblyArchive(original)).objects;
const baseline = external ? readFreeCadDocument(external).model.objects : initial;
assert.equal(baseline.length, 33);
const coverName = baseline[1].name;
const channelName = baseline[0].name;
const finished = baseline[1].finishes?.length === 2;
const pillarName = baseline[initial.findIndex((body) => body.name === 'MH1 stand-off')].name;
const drilled = modelCadMachining(baseline[1]).cuts.length === 20;
if (external) {
  assert.deepEqual(
    baseline.map((body) => body.id),
    initial.map((body) => body.id),
  );
  assert.notDeepEqual(baseline[1], initial[1]);
}
const hash = (data) => createHash('sha256').update(data).digest('hex');
const originalHashes = {};
for (const name of [...files, ...models])
  originalHashes[name] = hash(await readFile(path.join(source, name)));
async function unchanged() {
  for (const [name, digest] of Object.entries(originalHashes)) {
    assert.equal(hash(await readFile(path.join(source, name))), digest, name);
    if (name !== document)
      assert.equal(hash(await readFile(path.join(project, name))), digest, name);
  }
}
const protectedNames = files.filter((name) => /\.(?:kicad_(?:pro|sch|pcb)|fcstd)$/i.test(name));
async function locked() {
  for (const name of protectedNames) {
    const target = path.join(project, name);
    if (process.platform === 'win32') {
      await assert.rejects(readFile(target), { code: 'EBUSY' });
      await assert.rejects(
        open(target, 'r+').then((handle) => handle.close()),
        { code: 'EBUSY' },
      );
    }
    if (name !== document) {
      const marker = path.join(path.dirname(target), '~' + path.basename(target) + '.lck');
      assert.equal(JSON.parse(await readFile(marker, 'utf8')).username, 'OpenPE');
    }
  }
}
let accepted;
async function session(fresh) {
  const instance = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      OPENPE_TEST: '1',
      OPENPE_DEV_URL: '',
      OPENPE_DATA_DIR: path.join(folder, fresh ? 'fresh-profile' : 'profile'),
    },
  });
  const errors = [];
  let page;
  try {
    page = await instance.firstWindow();
    if (external) await page.emulateMedia({ colorScheme: 'dark' });
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(45000);
    await instance.evaluate(
      ({ BrowserWindow, dialog }, file) => {
        const window = BrowserWindow.getAllWindows()[0];
        window.setSize(1420, 960);
        window.show();
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        dialog.showSaveDialog = async () => {
          throw new Error('Unexpected Save as');
        };
      },
      path.join(project, entry),
    );
    const action = (name) => page.getByRole('button', { name, exact: true });
    const capture = (name) =>
      page.screenshot({
        scale: 'css',
        path: path.join(folder, name + '.png'),
        animations: 'disabled',
      });
    const dirty = page.locator('.project-navigation .dirty-dot');
    const clean = async () => {
      await page.locator('.editor[aria-busy="true"]').waitFor({ state: 'hidden' });
      await dirty.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.workbench-operation-notice [role="alert"]').count(), 0);
    };
    const history = (name) =>
      page
        .getByRole('region', { name: '3D board preview', exact: true })
        .getByRole('button', { name, exact: true })
        .click();
    const openProject = async () => {
      await action('Open project').click();
      await page.getByTestId('schematic-canvas').waitFor();
      await clean();
      await locked();
    };
    const closeProject = async () => {
      await fileMenuAction(page, 'Close project');
      await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
      const names = await readdir(project);
      assert.ok(!names.some((name) => /^~.*\.lck$/i.test(name)));
      await unchanged();
    };
    await openProject();
    if (external && !fresh) {
      await action('Assembly').click();
      await page.locator('.pcb-model-canvas[data-cad-objects="33"]').waitFor();
      await capture('00-before-handoff');
      await closeProject();
      assert.ok((await bytes()).equals(original));
      // Substitute the output of the separate FreeCAD session only with the
      // desktop project closed. The new open must see those exact bytes.
      await writeFile(path.join(project, document), external);
      await openProject();
      await fileMenuAction(page, 'Save');
      await clean();
      await locked();
      await closeProject();
      assert.ok((await bytes()).equals(external));
      await openProject();
      console.log(
        'PASS: closed before handoff, reopened the FreeCAD edit and retained the original archive on clean Save.',
      );
    }
    await action('Source').click();
    await selectSourceFile(page, document);
    const expectedSource = fresh
      ? readAssemblyArchive(accepted)
      : external
        ? assemblyDocument({ version: 1, objects: baseline })
        : readAssemblyArchive(original);
    assert.equal(await readSource(page), expectedSource);
    assert.equal(
      await page.locator('.source-editor .cm-content').getAttribute('contenteditable'),
      'false',
    );
    await capture(fresh ? '07-reopened-xml' : '01-opened-xml');
    await action('Assembly').click();
    await page.locator('.pcb-model-canvas[data-cad-objects="33"]').waitFor();
    const { select, feature, input, dimension, commit, draft, properties } =
      await flybackInspector(page);
    const vent = async (label = coverName) => {
      await select(label);
      await feature(/^Round-ended slot 1\b/);
      return dimension('Length');
    };
    const socket = async () => {
      await select(channelName);
      await feature(/^Open slot 1\b/);
      return dimension('Width');
    };
    const pillar = async () => {
      await select(pillarName, 'Appearance');
      return input('Opacity (%)');
    };
    const bore = async () => {
      await select(coverName);
      await feature(/^Circle 5\b/);
      return dimension('Diameter');
    };
    if (fresh) {
      if (finished) {
        await select(coverName);
        assert.equal(Number(await input('Fillet 1 radius (mm)').inputValue()), 2);
        assert.equal(Number(await input('Chamfer 2 distance (mm)').inputValue()), 0.4);
        await select(channelName);
        assert.equal(Number(await input('Chamfer 1 distance (mm)').inputValue()), 0.65);
        await capture('10-reopened-chamfer');
      }
      if (drilled) {
        assert.equal(Number(await (await bore()).inputValue()), 4.6);
        await capture('10-reopened-hole');
      }
      assert.equal(Number(await (await vent()).inputValue()), 21);
      await capture('11-reopened-vent');
      assert.equal(Number(await (await socket()).inputValue()), 12.5);
      await capture('12-reopened-channel');
      assert.equal(Number(await (await pillar()).inputValue()), 85);
      await capture('13-reopened-hardware');
      await clean();
      await locked();
      await closeProject();
      assert.ok((await bytes()).equals(accepted));
      console.log('PASS: independent Electron profile restored all modified properties from disk.');
    } else {
      const length = await vent();
      await clean();
      assert.equal(Number(await length.inputValue()), 20);
      await draft(length, '1');
      await length.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
      assert.ok(await properties.getByRole('combobox', { name: 'Solid feature' }).isDisabled());
      await locked();
      await commit(length, 21);
      await dirty.waitFor();
      await capture('02-adjusted-vent');
      await history('Undo');
      await clean();
      assert.equal(Number(await (await vent()).inputValue()), 20);
      await history('Redo');
      await dirty.waitFor();
      assert.equal(Number(await (await vent()).inputValue()), 21);
      const width = await socket();
      assert.equal(Number(await width.inputValue()), 12);
      await commit(width, 12.5);
      await capture('03-adjusted-channel');
      if (finished) {
        const chamfer = input('Chamfer 1 distance (mm)');
        assert.equal(Number(await chamfer.inputValue()), 0.5);
        await commit(chamfer, 0.65);
        await select(coverName);
        const radius = input('Fillet 1 radius (mm)');
        const rims = input('Chamfer 2 distance (mm)');
        assert.equal(Number(await radius.inputValue()), 1.8);
        assert.equal(Number(await rims.inputValue()), 0.3);
        await capture('04-imported-finishes');
        await commit(radius, 2);
        await commit(rims, 0.4);
        await capture('05-adjusted-finishes');
      }
      if (drilled) {
        const diameter = await bore();
        assert.equal(Number(await diameter.inputValue()), 4.2);
        await capture('04-imported-hole');
        await commit(diameter, 4.6);
        await capture('05-adjusted-hole');
      }
      const opacity = await pillar();
      await commit(opacity, 85);
      await capture('04-adjusted-hardware');
      await locked();
      await fileMenuAction(page, 'Save');
      await clean();
      await locked();
      await closeProject();
      accepted = await bytes();
      assert.ok(!accepted.equals(external ?? original));
      const bodies = assemblyModel(readAssemblyArchive(accepted)).objects;
      assert.deepEqual(
        bodies.map((item) => item.id),
        baseline.map((item) => item.id),
      );
      for (let i = 0; i < bodies.length; i++) {
        const before = baseline[i];
        if (before.name === coverName) {
          const expected = modelCadMachining(before);
          expected.cuts[4].shape.size.x += 1;
          expected.cuts[5].center.x -= 0.5;
          expected.cuts[6].center.x += 0.5;
          if (drilled) expected.cuts[19].shape.diameterMm = 4.6;
          assert.deepEqual(modelCadMachining(bodies[i]), expected);
          if (finished)
            assert.deepEqual(
              bodies[i].finishes,
              before.finishes.map((finish, index) => ({ ...finish, distanceMm: index ? 0.4 : 2 })),
            );
        } else if (before.name === channelName) {
          const expected = modelCadMachining(before);
          expected.cuts[19].shape.diameterMm = 12.5;
          expected.cuts[20].shape.size.y = 12.5;
          assert.deepEqual(modelCadMachining(bodies[i]), expected);
          if (finished)
            assert.deepEqual(bodies[i].finishes, [{ ...before.finishes[0], distanceMm: 0.65 }]);
        } else if (before.name === pillarName) {
          assert.deepEqual(bodies[i], { ...before, opacity: 0.85 });
        } else assert.deepEqual(bodies[i], before);
      }
      await unchanged();
      console.log(
        'PASS: edited a vent, connector opening and stand-off, with undo/redo and CAD-only Save.',
      );
    }
    console.log('PASS: desktop file ownership verified while open, after Save and after Close.');
    assert.deepEqual(errors, []);
  } catch (error) {
    if (page) console.error((await page.locator('body').innerText()).slice(-800));
    await page
      ?.screenshot({ scale: 'css', path: path.join(folder, 'failure.png') })
      .catch(() => {});
    console.error(errors);
    throw error;
  } finally {
    await instance.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await instance.close().catch(() => {});
  }
}
await session(false);
await session(true);
await writeFile(
  path.join(folder, 'verified.json'),
  JSON.stringify(
    {
      fixture,
      freeCad: external ? hash(external) : undefined,
      solids: 33,
      originalHashes,
      changed: { [document]: hash(accepted) },
    },
    null,
    2,
  ),
);
