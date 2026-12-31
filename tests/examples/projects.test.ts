import { readExampleProject } from '../../scripts/read-example-project';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  realpath,
  readdir,
  readFile,
  writeFile,
  mkdir,
  rm,
  unlink,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { assertWindowsWriteBlocked } from '../../scripts/test-support/native-files.mjs';
import { ExampleProjects } from '../../server/example-projects.mjs';
import { ProjectHistory } from '../../server/project-history.mjs';
import {
  createProject,
  parseProject,
  projectFromNativeFiles,
  projectNativeFiles,
  serializeProject,
} from '../../lib/project/model';
import { switchingStageFixture } from '../fixtures/switching-stage';
import { buildSpiceDeck, defaultTransient } from '../../plugins/spice-simulation/domain/spice';
import { validExampleKey } from '../../lib/workspace-example';
import { homeExampleNativePath, homeExamples, homeReferences } from '../../lib/home-examples';
const { FileGrants } = createRequire(import.meta.url)('../../electron/file-grants.cjs');
const { projectDigest, readNativeProject } = createRequire(import.meta.url)(
  '../../electron/native-project.cjs',
);
const { createProjectDirectoryReader } = createRequire(import.meta.url)(
  '../../electron/project-directory.cjs',
);

const recentKey = 'example:emc-flyback-demo';
const noHistory = () => ({ ensureExampleInitial: async () => {} });

test('an oversized root rejects discovery without publishing a partial project list', async (t) => {
  const { root, grants } = await fixture(t, []);
  for (let index = 0; index < 256; index++)
    await writeFile(path.join(root, `test-${index}.kicad_pro`), '');
  const extra = path.join(root, 'references', 'Extra');
  await mkdir(extra, { recursive: true });
  await writeFile(path.join(extra, 'extra.kicad_pro'), '');
  await assert.rejects(
    new ExampleProjects(root, grants, noHistory()).list(),
    /Example discovery exceeds 256 projects/,
  );
});

test('both example groups retain catalog IDs without scanning inside projects', async (t) => {
  const reference = homeReferences[0];
  const { root, files, grants } = await fixture(t, [homeExamples[0], reference]);
  const folder = path.join(root, 'references', reference.file);
  await mkdir(path.join(folder, 'nested'), { recursive: true });
  await writeFile(path.join(folder, 'nested', 'extra.kicad_pro'), '{}');
  const examples = new ExampleProjects(root, grants, noHistory());
  const listed = await examples.list();
  assert.deepEqual(listed.entries.map((entry: { id: string }) => entry.id).sort(), [
    'emc-flyback-demo',
    reference.id,
  ]);
  for (const entry of listed.entries) {
    assert.equal(entry.section, 'examples');
    const key = 'example:' + entry.id;
    const opened = await examples.openDefault(key);
    assert.equal(grants.get(opened.fileId), files.get(key));
    const parent = entry.id === reference.id ? path.join(root, 'references') : root;
    assert.equal(path.dirname(path.dirname(grants.get(opened.fileId))), parent);
  }
});

test('dropped projects are discovered without catalog registration and use ordinary native import and simulation', async (t) => {
  const { root, grants } = await fixture(t);
  let histories = 0;
  const history = {
    ensureExampleInitial: async () => {
      histories++;
    },
  };
  const examples = new ExampleProjects(root, grants, history);
  const before = await examples.list();
  const directory = path.join(root, 'Customer 电源');
  await mkdir(directory);
  const project = createProject(switchingStageFixture());
  const bundle = projectNativeFiles(project, 'Power supply.kicad_pro');
  for (const file of bundle.files) await writeFile(path.join(directory, file.name), file.source);
  const listed = await examples.list();
  const added = listed.entries.filter(
    (entry: { id: string }) => !before.entries.some((old: { id: string }) => old.id === entry.id),
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].title, 'Power supply');
  assert.match(added[0].id, /^local-[a-f0-9]{64}$/);
  assert.equal(histories, 0, 'Discovery does not create histories or grants.');
  const key = `example:${added[0].id}`;
  assert.equal(validExampleKey(key), true);
  assert.deepEqual(await examples.list(), listed);
  // Clean recovery resolves the stable opaque identity without a prior list call.
  const recovered = new ExampleProjects(root, grants, history);
  const opened = await recovered.openDefault(key);
  grants.release(opened.fileId);
  const direct = projectFromNativeFiles(
    await readNativeProject(path.join(directory, bundle.entry)),
  );
  const imported = parseProject(opened.source);
  assert.equal(serializeProject(imported), serializeProject(direct));
  assert.deepEqual(
    buildSpiceDeck(imported.schematic, defaultTransient(imported.schematic)),
    buildSpiceDeck(direct.schematic, defaultTransient(direct.schematic)),
  );
  assert.equal(histories, 1);
  await unlink(path.join(directory, bundle.entry));
  assert.equal(
    (await examples.list()).entries.some((entry: { id: string }) => entry.id === added[0].id),
    false,
  );
  await assert.rejects(recovered.openDefault(key), /unavailable/);
});

test('discovery rejects linked roots, ignores linked projects and does not turn renderer keys into paths', async (t) => {
  const { root, temporary, grants } = await fixture(t);
  const link = path.join(temporary, 'linked-examples');
  try {
    await symlink(root, link, 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code!)) {
      t.skip('Directory links are unavailable.');
      return;
    }
    throw error;
  }
  await assert.rejects(new ExampleProjects(link, grants, noHistory()).list(), /regular|unlinked/);
  await assert.rejects(
    new ExampleProjects(link, grants, noHistory()).openDefault(recentKey),
    /regular|unlinked/,
  );
  const nested = path.join(root, 'linked-project');
  await symlink(temporary, nested, 'junction');
  await symlink(temporary, path.join(root, 'references'), 'junction');
  const examples = new ExampleProjects(root, grants, noHistory());
  const { warnings } = await examples.list();
  for (const name of ['linked-project', 'references'])
    assert.ok(warnings.some((warning: string) => warning.includes(name)));
  await assert.rejects(
    examples.openDefault('example:' + homeReferences[0].id),
    /regular|unlinked/,
  );
  assert.throws(() => examples.openDefault('example:local-../../escape'), /Unknown/);
  await assert.rejects(examples.openDefault(`example:local-${'0'.repeat(64)}`), /unavailable/);
});
async function fixture(t: TestContext, projects: { id: string; file: string }[] = [homeExamples[0]]) {
  // Match the canonical paths used by example grants even when macOS aliases /var.
  const temporary = await mkdtemp(path.join(await realpath(tmpdir()), 'openpe-original-examples-'));
  const grants = new FileGrants();
  t.after(async () => {
    grants.clear();
    await rm(temporary, { recursive: true, force: true });
  });
  const root = path.join(temporary, 'examples');
  await mkdir(root);
  const files = new Map<string, string>();
  for (const { id, file: stem } of projects) {
    const directory = path.dirname(path.join(temporary, homeExampleNativePath(id)));
    const bundle = projectNativeFiles(readExampleProject(id), `${stem}.kicad_pro`);
    for (const file of bundle.files) {
      const target = path.join(directory, ...file.name.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      if (file.encoding === 'fcstd')
        await writeFile(
          target,
          await readFile(path.join(path.dirname(homeExampleNativePath(id)), file.name)),
        );
      else await writeFile(target, file.source, file.encoding ?? 'utf8');
    }
    files.set(`example:${id}`, path.join(directory, bundle.entry));
  }
  return { root, temporary, files, grants };
}

test('listing grants nothing and only the selected example is locked and initialized', async (t) => {
  const { root, files, grants } = await fixture(t, homeExamples.slice(0, 2));
  const selected = files.get(recentKey)!;
  const other = files.get(`example:${homeExamples[1].id}`)!;
  const marker = (file: string) =>
    path.join(path.dirname(file), '~' + path.basename(file) + '.lck');
  const initialized: string[] = [];
  const examples = new ExampleProjects(root, grants, {
    ensureExampleInitial: async (id: string) => {
      initialized.push(grants.get(id));
      assert.ok(grants.isLocalExample(id));
      assert.equal(JSON.parse(await readFile(marker(selected), 'utf8')).username, 'OpenPE');
    },
  });
  await examples.list();
  assert.deepEqual(initialized, []);
  for (const file of files.values()) {
    assert.equal(grants.find(file), undefined);
    await assert.rejects(readFile(marker(file)), { code: 'ENOENT' });
  }
  await writeFile(other, '{broken');
  const opened = await examples.openDefault(recentKey);
  assert.equal(opened.warning, undefined);
  assert.deepEqual(initialized, [selected]);
  assert.equal(grants.get(opened.fileId), selected);
  assert.equal(grants.find(other), undefined);
  await assert.rejects(readFile(marker(other)), { code: 'ENOENT' });
  grants.release(opened.fileId);
  await assert.rejects(readFile(marker(selected)), { code: 'ENOENT' });
});

test('overlapping example opens share original native reads, history and grants', async (t) => {
  const { root, files, grants } = await fixture(t);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let histories = 0;
  const examples = new ExampleProjects(root, grants, {
    ensureExampleInitial: async () => {
      histories++;
      started.resolve();
      await gate.promise;
    },
  });
  const snapshots: string[] = [];
  const first = examples.openDefault(recentKey, {
    onSnapshot: (source: string) => snapshots.push(source),
  });
  await started.promise;
  assert.equal(snapshots.length, 1, 'The requester can prepare the snapshot during history.');
  const second = examples.openDefault(recentKey);
  assert.equal(first, second);
  gate.resolve();
  const [opened, repeated] = await Promise.all([first, second]);
  assert.deepEqual(snapshots, [opened.source]);
  assert.deepEqual(repeated, opened);
  assert.equal(histories, 1);
  assert.equal(examples.busy.size, 0);
  assert.equal(grants.get(opened.fileId), files.get(recentKey));
  assert.equal(opened.filename, 'emc-flyback.kicad_pro');
  assert.equal(grants.isLocalExample(opened.fileId), true);
  assert.equal(
    grants.findOpen(files.get(recentKey)!.replace(/\.kicad_pro$/, '.kicad_sch')),
    opened.fileId,
  );
});

test('a replacement renderer reopens the same example after the revoked read settles', async (t) => {
  const { root, files, grants } = await fixture(t);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const ids: string[] = [];
  const examples = new ExampleProjects(root, grants, {
    ensureExampleInitial: async (id: string) => {
      ids.push(id);
      started.resolve();
      await gate.promise;
    },
  });
  let current = 0;
  const request = (generation: number) =>
    examples.openDefault(recentKey, {
      generation,
      checkOrigin() {
        if (current !== generation) throw new Error('Window replaced.');
      },
    });
  const revoked = request(current);
  const rejected = assert.rejects(revoked, /Window replaced/);
  await started.promise;
  current++;
  grants.clear();
  const reopened = request(current);
  assert.notEqual(reopened, revoked);
  assert.equal(request(current), reopened);
  assert.equal(grants.find(files.get(recentKey)), undefined);
  gate.resolve();
  await rejected;
  const { fileId } = await reopened;
  assert.equal(ids.length, 2);
  assert.notEqual(fileId, ids[0]);
  assert.equal(fileId, ids[1]);
  assert.equal(grants.get(fileId), files.get(recentKey));
  assert.equal(examples.busy.size, 0);
});

test('an example held by a recovered project leads back to it without a second grant', async (t) => {
  const { root, files, grants } = await fixture(t);
  const file = files.get(recentKey)!;
  const examples = new ExampleProjects(root, grants, noHistory());
  const digest = await projectDigest(await readNativeProject(file));
  const recovered = grants.createImport(file, digest);
  await examples.list();
  assert.equal(grants.findOpen(file), recovered, 'Listing examples leaves the project alone.');
  const opened = await examples.openDefault(recentKey);
  assert.equal(opened.fileId, recovered);
  assert.equal(grants.get(recovered), null, 'The recovered location stays read-only.');
  assert.equal(grants.isLocalExample(recovered), false);
  parseProject(opened.source);
  grants.release(recovered);
  const fresh = await examples.openDefault(recentKey);
  assert.equal(grants.get(fresh.fileId), file);
});

test('an example changed since its project was recovered opens from disk', async (t) => {
  const { root, files, grants } = await fixture(t);
  const file = files.get(recentKey)!;
  const examples = new ExampleProjects(root, grants, noHistory());
  const recovered = grants.createImport(file, await projectDigest(await readNativeProject(file)));
  await writeFile(file, `${await readFile(file, 'utf8')}\n`);
  await examples.list();
  assert.equal(grants.location(recovered), file);
  const opened = await examples.openDefault(recentKey);
  assert.notEqual(opened.fileId, recovered);
  assert.equal(grants.get(opened.fileId), file);
  assert.equal(grants.isLocalExample(opened.fileId), true);
  assert.equal(grants.location(recovered), null, 'The older copy stays open without a location.');
});

test('Source lists original example names, nested documents, PDF, SCAD and empty folders', async (t) => {
  const { root, files, grants } = await fixture(t);
  const file = files.get(recentKey)!;
  const directory = path.dirname(file);
  const nativeBefore = await readFile(file);
  await mkdir(path.join(directory, 'datasheets'));
  await mkdir(path.join(directory, 'notes/empty'), { recursive: true });
  const scad = '// Original editable source\ncube([12, 20, 30]);\n';
  await writeFile(path.join(directory, 'emc-flyback.scad'), scad);
  await writeFile(path.join(directory, 'datasheets/controller.pdf'), '%PDF-1.7\n%%EOF\n');
  await writeFile(path.join(directory, 'datasheets/user-notes.json'), '{"voltage":24}');
  const examples = new ExampleProjects(root, grants, noHistory());
  const opened = await examples.openDefault(recentKey);
  assert.equal(grants.get(opened.fileId), file);
  const reader = createProjectDirectoryReader(grants);
  const listing = await reader.list(opened.fileId);
  for (const name of [
    'emc-flyback.kicad_pro',
    'emc-flyback.kicad_sch',
    'emc-flyback.kicad_pcb',
    'emc-flyback.FCStd',
    'emc-flyback.scad',
    'datasheets/controller.pdf',
    'datasheets/user-notes.json',
    'notes/empty',
  ])
    assert.ok(
      listing.entries.some((entry: { name: string }) => entry.name === name),
      name,
    );
  assert.ok(
    !listing.entries.some((entry: { name: string }) =>
      /^(?:project\.|Generations\/)/.test(entry.name),
    ),
  );
  const source = listing.entries.find(
    (entry: { name: string }) => entry.name === 'emc-flyback.scad',
  );
  assert.equal((await reader.read(opened.fileId, source.id)).source, scad);
  assert.equal((await reader.read(opened.fileId, source.id)).readOnly, false);
  grants.release(opened.fileId);
  assert.deepEqual(await readFile(file), nativeBefore);
  assert.equal(await readFile(path.join(directory, 'emc-flyback.scad'), 'utf8'), scad);
  assert.ok(!(await readdir(directory)).includes('history.git'));
});

test('reopening an example reads current disk edits instead of restoring a template', async (t) => {
  const { root, files, grants } = await fixture(t);
  const examples = new ExampleProjects(root, grants, noHistory());
  const first = await examples.openDefault(recentKey);
  const schematic = files.get(recentKey)!.replace(/\.kicad_pro$/, '.kicad_sch');
  assert.equal((await examples.openDefault(recentKey)).fileId, first.fileId);
  await assertWindowsWriteBlocked(schematic);
  grants.release(first.fileId);
  const original = await readFile(schematic, 'utf8');
  await writeFile(schematic, original + '\n');
  const second = await examples.openDefault(recentKey);
  assert.notEqual(first.fileId, second.fileId);
  assert.equal(first.id, second.id);
  assert.notEqual(first.source, second.source);
  assert.equal(
    parseProject(second.source).nativeFiles!.files.find(
      (file) => file.name === path.basename(schematic),
    )!.source,
    original + '\n',
  );
  grants.release(second.fileId);
  assert.equal(await readFile(schematic, 'utf8'), original + '\n');
});

test('invalid or missing original example files remain untouched and opening retries after repair', async (t) => {
  const { root, files, grants } = await fixture(t);
  const examples = new ExampleProjects(root, grants, noHistory());
  const file = files.get(recentKey)!;
  const correct = await readFile(file);
  await writeFile(file, '{broken');
  await assert.rejects(examples.openDefault(recentKey));
  assert.equal(grants.find(file), undefined);
  assert.equal(await readFile(file, 'utf8'), '{broken');
  await writeFile(file, correct);
  assert.equal((await examples.openDefault(recentKey)).filename, path.basename(file));
  await assert.rejects(
    examples.openDefault(`example:${homeExamples[1].id}`),
    /ENOENT|unavailable|missing/i,
  );
  for (const invalid of ['../escape', 'C:\\arbitrary', { key: recentKey }])
    assert.throws(() => examples.openDefault(invalid), /Unknown default example/);
});

test('concurrent opens bound native work, reject stale queued requests and release their slot', async (t) => {
  const { root, files, grants } = await fixture(t, homeExamples.slice(0, 5));
  const keys = [...files.keys()];
  const existing = grants.create(files.get(recentKey));
  const firstWave = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const initialized: string[] = [];
  let active = 0,
    maximum = 0;
  const examples = new ExampleProjects(root, grants, {
    ensureExampleInitial: async (id: string) => {
      initialized.push(grants.get(id));
      maximum = Math.max(maximum, ++active);
      if (active === 3) firstWave.resolve();
      try {
        await gate.promise;
      } finally {
        active--;
      }
    },
  });
  examples.list = async () => assert.fail('Fixed keys must not scan unrelated folders.');
  const first = keys.slice(0, 3).map((key) => examples.openDefault(key));
  const stale = examples.openDefault(keys[3], {
    checkOrigin() {
      throw new Error('Window replaced.');
    },
  });
  const last = examples.openDefault(keys[4]);
  const rejected = assert.rejects(stale, /Window replaced/);
  await firstWave.promise;
  assert.equal(initialized.length, 3);
  assert.equal(grants.find(files.get(keys[3])), undefined);
  assert.equal(grants.find(files.get(keys[4])), undefined);
  gate.resolve();
  const [opened] = await Promise.all([...first, last]);
  await rejected;
  assert.equal(opened.fileId, existing);
  assert.equal(maximum, 3);
  assert.equal(initialized.length, 4);
  assert.equal(grants.find(files.get(keys[3])), undefined);
  const retry = await examples.openDefault(keys[3]);
  assert.equal(grants.get(retry.fileId), files.get(keys[3]));
  assert.equal(initialized.length, 5);
  assert.equal(examples.busy.size, 0);
});

test('example history stays private and destination-bound while original files retain edits', async (t) => {
  const { root, temporary, files, grants } = await fixture(t);
  const data = path.join(temporary, 'profile');
  const history = new ProjectHistory(data, grants);
  t.after(() => history.close());
  const examples = new ExampleProjects(root, grants, history);
  const opened = await examples.openDefault(recentKey);
  const versions = await history.list(opened.fileId);
  assert.equal(versions.commits.length, 1);
  const modified = parseProject(opened.source);
  modified.name = 'Personal version';
  await history.create(opened.fileId, serializeProject(modified), 'Personal version');
  await examples.openDefault(recentKey);
  assert.equal((await history.list(opened.fileId)).commits.length, 2);
  assert.ok(
    (await readdir(path.join(data, 'project-history-v1'))).some((name) => name.endsWith('.git')),
  );
  assert.ok(!(await readdir(path.dirname(files.get(recentKey)!))).includes('history.git'));
  grants.assign(opened.fileId, path.join(temporary, 'personal.kicad_pro'));
  assert.equal(grants.isLocalExample(opened.fileId), false);
  assert.equal((await history.list(opened.fileId)).commits.length, 0);
});

test('unavailable Git reports a warning without replacing or losing original project files', async (t) => {
  const { root, files, grants } = await fixture(t);
  const file = files.get(recentKey)!;
  const before = await readFile(file);
  const examples = new ExampleProjects(root, grants, {
    ensureExampleInitial: async () => {
      throw new Error('Git unavailable');
    },
  });
  const opened = await examples.openDefault(recentKey);
  assert.match(opened.warning ?? '', /Git.*unavailable/i);
  assert.equal(grants.get(opened.fileId), file);
  grants.release(opened.fileId);
  assert.deepEqual(await readFile(file), before);
});
