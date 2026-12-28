import { desktopTestDirectory } from '../test-support/output.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electron } from 'playwright';
import nativeProject from '../../electron/native-project.cjs';
import { serializeNativeProject } from '../../server/generated/project-format.mjs';
import manifest from '../../resources/example-catalog/home-manifest.json' with { type: 'json' };

// Isolate both destinations and the profile. Only native project files and
// their declared models are needed for this desktop IPC check.
const root = await desktopTestDirectory(import.meta.url);
const profile = path.join(root, 'profile');
const examples = path.join(root, 'examples');
const history = path.join(profile, 'project-history-v1');
async function fixture(id) {
  const entry = manifest.references.find((item) => item.id === id);
  const filename = entry.file + '.kicad_pro';
  const native = await nativeProject.readNativeProject(
    path.resolve(manifest.sourceRoots.examples, entry.directory, filename),
  );
  const source = serializeNativeProject(native);
  const directory = path.join(examples, entry.directory);
  for (const file of native.files) {
    const target = path.join(directory, file.name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.source, { encoding: file.encoding ?? 'utf8', flag: 'wx' });
  }
  const file = path.join(directory, filename);
  const normalized = process.platform === 'win32' ? file.toLowerCase() : file;
  const repo = createHash('sha256').update(normalized).digest('hex') + '.git';
  return { key: 'example:' + id, source, repo };
}
const first = await fixture('reference-lm2596-to220-5-buck');
const second = await fixture('reference-tps61046-bga6-boost');
const head = async ({ repo }) =>
  (await readFile(path.join(history, repo, 'refs/heads/main'), 'utf8')).trim();

// Pause just the first project's real Git operation without adding test
// switches to production. Keep the fixture root local to this Electron process.
const bootstrap = path.join(root, 'main.cjs');
await writeFile(
  bootstrap,
  `
(async () => {
  require(${JSON.stringify(path.resolve('resources/example-catalog/home-manifest.json'))}).sourceRoots.examples =
    ${JSON.stringify(path.relative(process.cwd(), examples))};
  const { ProjectHistory } = await import(${JSON.stringify(pathToFileURL(path.resolve('server/project-history.mjs')).href)});
  const seed = ProjectHistory.prototype.ensureExampleInitial;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  globalThis.startupCheck = { calls: 0, release };
  ProjectHistory.prototype.ensureExampleInitial = async function (...args) {
    if (++globalThis.startupCheck.calls === 1) await gate;
    return seed.apply(this, args);
  };
  require(${JSON.stringify(path.resolve('electron/main.cjs'))});
})();
`,
);
const application = await electron.launch({
  args: [bootstrap],
  env: { ...process.env, OPENPE_TEST: '1', OPENPE_DATA_DIR: profile, OPENPE_DEV_URL: '' },
});
try {
  const page = await application.firstWindow();
  page.setDefaultTimeout(60_000);
  const calls = () => application.evaluate(() => globalThis.startupCheck.calls);
  const open = ({ key }) => page.evaluate((id) => window.openpe.openDefaultExample(id), key);
  const verify = async (result, expected) => {
    assert.equal(result.warning, undefined);
    assert.ok(result.source === expected.source, 'Expected the validated native snapshot.');
    await page.evaluate((fileId) => window.openpe.releaseFile(fileId), result.fileId);
    const commit = await head(expected);
    assert.match(commit, /^[a-f0-9]{40}$/);
    return commit;
  };
  await page.getByRole('textbox', { name: 'Describe your circuit', exact: true }).waitFor();
  assert.equal(await calls(), 0);
  await assert.rejects(readdir(history), { code: 'ENOENT' });
  await page.evaluate((id) => {
    window.openedEarly = false;
    window.pendingExample = window.openpe.openDefaultExample(id).then((result) => {
      window.openedEarly = true;
      return result;
    });
  }, first.key);
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await page.getByTestId('schematic-canvas').waitFor();
  assert.equal(await calls(), 1);
  await verify(await open(second), second);
  assert.deepEqual(await readdir(history), [second.repo]);
  assert.equal(await page.evaluate(() => window.openedEarly), false);
  await application.evaluate(() => globalThis.startupCheck.release());
  const initial = await verify(await page.evaluate(() => window.pendingExample), first);
  assert.equal(await verify(await open(first), first), initial);
  assert.equal(await calls(), 3);
  assert.deepEqual((await readdir(history)).sort(), [first.repo, second.repo].sort());
  await assert.rejects(readdir(path.join(profile, 'example-projects')), { code: 'ENOENT' });
  console.log(
    'Desktop startup passed. Home opens no history. Selected projects initialize independently and reopen the same version.',
  );
} finally {
  await application.close();
}
