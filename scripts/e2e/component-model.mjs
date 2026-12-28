import { desktopTestDirectory } from '../test-support/output.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readNativeProject } from '../../electron/native-project.cjs';
import { prepareExampleFootprints } from '../../server/example-footprints.mjs';
import {
  parseProject,
  projectFromNativeFiles,
  serializeProject,
} from '../../server/generated/project-format.mjs';
import { desktopTestPage, launchDesktopTest } from '../test-support/electron-launch.mjs';
import { readStandardExample } from '../standard-examples.mjs';

const root = await desktopTestDirectory(import.meta.url);
const design = path.join(root, 'design');
const { entry, files } = readStandardExample('emc-flyback-demo');
for (const { name, bytes } of files) {
  const file = path.join(design, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes, { flag: 'wx' });
}
const file = path.join(design, entry);
await prepareExampleFootprints(projectFromNativeFiles(await readNativeProject(file)), file);
const folder = path.join(design, 'models');
const model = path.join(
  folder,
  (await readdir(folder)).find((name) => name.endsWith('.step')),
);
const bytes = await readFile(model);
const digest = createHash('sha256').update(bytes).digest('hex');
const output = path.join(root, 'saved', 'copy.kicad_pro');
await mkdir(path.dirname(output));
const application = await launchDesktopTest(path.join(root, 'profile'));
try {
  const page = await desktopTestPage(application);
  page.setDefaultTimeout(60000);
  await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
  await application.evaluate(
    ({ dialog }, { file, model, output }) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
      dialog.showOpenDialog = async (_owner, { title }) => {
        if (title === 'Open KiCad or import Altium Designer (AD)')
          return { canceled: false, filePaths: [file] };
        if (title === 'Choose component STEP model') return { canceled: false, filePaths: [model] };
        throw new Error('Unexpected dialog in component model fixture.');
      };
    },
    { file, model, output },
  );
  const opened = await page.evaluate(async () => {
    const { source, openId } = await window.openpe.open();
    return { source, fileId: await window.openpe.acceptOpen(openId) };
  });
  const selected = await page.evaluate(
    (fileId) => window.openpe.chooseComponentModel(fileId),
    opened.fileId,
  );
  assert.equal(selected.path, '${KIPRJMOD}/models/' + digest + '.step');
  const project = parseProject(opened.source),
    footprint = project.pcb.footprints.find((f) => f.symbolId && f.models?.length);
  footprint.models = [{ ...footprint.models[0], path: selected.path }];
  const source = serializeProject(project);
  const response = await page.evaluate(
    async ({ source, fileId, footprintId }) => {
      const { base, token } = await window.openpe.connection();
      const res = await fetch(base + '/api/component-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': token },
        body: JSON.stringify({ source, fileId, footprintId, index: 0 }),
      });
      const data = await res.json();
      return { status: res.status, meshCount: data.meshes?.length, error: data.error };
    },
    { source, fileId: opened.fileId, footprintId: footprint.id },
  );
  assert.equal(response.status, 200, JSON.stringify(response));
  assert.ok(response.meshCount > 0);
  const saved = await page.evaluate(
    ({ fileId, source }) =>
      window.openpe.save({ fileId, source, name: 'copy.kicad_pro', saveAs: true }),
    { fileId: opened.fileId, source },
  );
  assert.equal(saved.path, output);
  assert.deepEqual(await readFile(path.join(root, 'saved', 'models', digest + '.step')), bytes);
  for (const { name, bytes } of files)
    assert.deepEqual(await readFile(path.join(design, name)), bytes, name);
  await page.evaluate((fileId) => window.openpe.releaseFile(fileId), opened.fileId);
  await assert.rejects(
    page.evaluate((fileId) => window.openpe.chooseComponentModel(fileId), opened.fileId),
    /grant|Reopen/,
  );
  console.log(
    'PASS: isolated Electron native STEP picker, live saved-project grant, real STEP preview through authenticated service, revoked-grant rejection.',
  );
} finally {
  await application.close();
}
