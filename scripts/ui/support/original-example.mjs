import assert from 'node:assert/strict';
import path from 'node:path';
import nativeProject from '../../../electron/native-project.cjs';
import { defaultExampleId } from '../../../server/example-projects.mjs';
import { serializeNativeProject } from '../../../server/generated/project-format.mjs';
import homeManifest from '../../../resources/example-catalog/home-manifest.json' with { type: 'json' };

// Browser fixtures only read native bytes. They never lock the original
// projects or grant the renderer access to the directories.
export async function readOriginalExamples(ids) {
  const entries = [];
  for (const item of [...homeManifest.examples, ...homeManifest.references]) {
    if (ids && !ids.includes(item.id)) continue;
    const key = `example:${item.id}`;
    const filename = item.file + '.kicad_pro';
    const file = path.resolve(homeManifest.sourceRoots.examples, item.directory, filename);
    const source = serializeNativeProject(await nativeProject.readNativeProject(file));
    entries.push({ key, id: defaultExampleId(key), name: item.title, filename, source });
  }
  if (ids && entries.length !== ids.length) throw new Error('Invalid example fixture selection.');
  return entries;
}

// Only the temporary Save target can be reopened. Match the desktop's
// two-stage read and acceptance of that same validated native file set.
export async function exposeSavedExample(page, grants, file) {
  const relative = path.relative(path.resolve('test-results'), file);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  let pending;
  let openId = 0;
  await page.exposeFunction('reopenSavedExample', async () => {
    const files = await nativeProject.readNativeProject(file);
    const source = serializeNativeProject(files);
    pending = files;
    return { source, name: files.entry, native: true, openId: ++openId };
  });
  await page.exposeFunction('acceptSavedExample', (id) => {
    assert.equal(id, openId);
    assert.ok(pending);
    const fileId = grants.create(file);
    nativeProject.acceptNativeProject(grants, fileId, pending);
    pending = undefined;
    return fileId;
  });
}
