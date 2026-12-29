import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { affectedTests, changesSince, docsOnly, resourceTests } from '../scripts/ci-impact.mjs';
import { quickSteps } from '../scripts/ci.mjs';
import { discoverTests, planTests } from '../scripts/test.mjs';

async function fixture(t: TestContext, files: Record<string, string>) {
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(path.join(parent, 'ci-impact-'));
  t.after(async () => {
    assert.equal(path.dirname(dir), parent);
    assert.ok((await lstat(dir)).isDirectory());
    await rm(dir, { recursive: true, force: true });
  });
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(dir, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  return dir;
}

test('CI compares the complete push and includes both rename paths and local edits', async (t) => {
  const root = await fixture(t, {
    '.gitignore': '*.log\n',
    'README.md': 'one',
    'old name.ts': 'content',
    'lib.ts': 'original',
  });
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=OpenPE Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'core.hooksPath=disabled',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: root, encoding: 'utf8', windowsHide: true },
    ).trim();
  const commit = () => {
    git('add', '--all');
    git('commit', '-qm', 'Fixture');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '--initial-branch=main', '--template=');
  git('config', 'core.autocrlf', 'false');
  const start = commit();
  assert.equal(changesSince(root).files, null);
  await rename(path.join(root, 'old name.ts'), path.join(root, 'CONTRIBUTING.md'));
  const middle = commit();
  await writeFile(path.join(root, 'README.md'), 'two');
  commit();
  assert.deepEqual(changesSince(root), { base: middle, files: ['README.md'] });
  const push = changesSince(root, start);
  assert.deepEqual(push.files, ['CONTRIBUTING.md', 'README.md', 'old name.ts']);
  assert.ok(!docsOnly(push.files));
  git('update-ref', 'refs/remotes/origin/main', start);
  assert.deepEqual(changesSince(root), push);
  await writeFile(path.join(root, 'lib.ts'), 'staged');
  git('add', 'lib.ts');
  await rm(path.join(root, 'README.md'));
  await writeFile(path.join(root, 'new file.ts'), 'new');
  await writeFile(path.join(root, 'ignored.log'), 'ignored');
  const local = changesSince(root);
  assert.deepEqual(local, changesSince(root, start));
  assert.deepEqual(local.files, [
    'CONTRIBUTING.md',
    'README.md',
    'lib.ts',
    'new file.ts',
    'old name.ts',
  ]);
  assert.equal(changesSince(root, '0'.repeat(40)).files, null);
  assert.equal(changesSince(root, 'f'.repeat(40)).files, null);
  assert.throws(() => changesSince(root, '--help'), /commit SHA/);
});

test('docs-only and empty selections cannot turn into an unfiltered test run', () => {
  assert.ok(docsOnly(['README.zh-CN.md', 'docs/API.md', 'AGENTS.md', 'docs/releases/v1.md']));
  assert.ok(docsOnly(['docs/projects/README.md', 'docs/layout/API.md', 'docs/a/b/topic.md']));
  assert.ok(docsOnly(['docs/examples/emc-flyback.md', 'docs/examples/README.md']));
  assert.ok(
    docsOnly(['docs/plugins/README.md', 'docs/plugins/SDK.md', 'docs/plugins/layout-thermal.md']),
  );
  for (const files of [
    null,
    [],
    ['docs/file.ts'],
    ['docs/layout/API.md', 'docs/layout/fixture.json'],
    ['docs/plugins/project-summary.openpe-plugin'],
    ['plugins/spice-simulation/manifest.json'],
    ['plugins/pe-layout-skill/resources/SKILL.md'],
    ['plugins/pe-layout-skill/resources/references/devices.md'],
    ['examples/emc-flyback/docs/README.md'],
    ['examples/demo/guide.md'],
    ['README.md', 'lib/a.ts'],
  ])
    assert.equal(docsOnly(files), false);
  assert.deepEqual(quickSteps(null), ['docs']);
  const empty = { resources: new Set(), run: [] };
  assert.deepEqual(quickSteps(empty), ['checks']);
  assert.deepEqual(quickSteps({ ...empty, rust: true }), ['checks', 'rust']);
});

test('CI follows runtime imports, aliases, cycles, fixtures and source reads without executing them', async (t) => {
  const root = await fixture(t, {
    'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./*'] } } }),
    'lib/value.ts': "import './middle'; throw new Error('must never execute'); export const n = 2;",
    'lib/middle.ts': "export { n } from '@/lib/value';",
    'tests/fixture.ts': "export * from '../lib/middle';",
    'tests/a.test.ts': "import { n } from './fixture'; console.log(n);",
    'tests/b.test.ts': "void import('../lib/value');",
    'tests/reader.test.ts': "new URL('../electron/main.cjs', import.meta.url);",
    'tests/plugin.test.ts': "readFile('docs/plugins/project-summary.openpe-plugin');",
    'tests/example.test.ts': "import '../scripts/standard-examples.mjs';",
    'scripts/standard-examples.mjs': 'export {};',
    'tests/pcb/layout.test.ts': "import '../fixture';",
    'tests/spice/model-adapters.test.ts': "import '../fixture';",
    'tests/examples/reference-assets.test.ts': 'export {};',
    'tests/assembly/step-previews.test.ts': 'export {};',
    'tests/project/folder-search.serial.test.ts': "import '../fixture';",
    'tests/owned-validation.test.ts': "import './fixture';",
    'tests/other.test.ts': `import type { Foo } from '../lib/value';
      export const fixture = "new URL('../electron/main.cjs', import.meta.url)";`,
  });
  const inventory = (await discoverTests(root)).reverse();
  const plan = await affectedTests(root, inventory, ['lib/value.ts', 'electron/main.cjs']);
  assert.deepEqual(
    plan.run.map(({ file }) => file),
    [
      'tests/a.test.ts',
      'tests/b.test.ts',
      'tests/owned-validation.test.ts',
      'tests/pcb/layout.test.ts',
      'tests/project/folder-search.serial.test.ts',
      'tests/reader.test.ts',
      'tests/spice/model-adapters.test.ts',
    ],
  );
  assert.deepEqual(plan.resources, new Set(['libraries', 'models']));
  assert.equal(plan.rust, false);
  assert.deepEqual(quickSteps(plan), ['format', 'resources', 'checks', 'selected']);
  const only = await affectedTests(root, inventory, ['tests/other.test.ts']);
  assert.deepEqual(quickSteps(only), ['checks', 'selected']);
  assert.deepEqual(only.run, [{ file: 'tests/other.test.ts', cause: 'tests/other.test.ts' }]);
  for (const [file, resources] of [
    ['tests/pcb/layout.test.ts', ['libraries']],
    ['tests/spice/model-adapters.test.ts', ['models']],
    ['tests/owned-validation.test.ts', []],
    ['tests/project/folder-search.serial.test.ts', []],
  ] as const) {
    const heavy = await affectedTests(root, inventory, [file]);
    assert.deepEqual(heavy.run, [{ file, cause: file }]);
    assert.deepEqual(heavy.resources, new Set(resources));
    assert.equal(quickSteps(heavy).at(-1), 'selected');
  }
  const native = await affectedTests(root, inventory, ['examples/board/board.kicad_sch']);
  assert.ok(native.run.some(({ file }) => file === 'tests/example.test.ts'));
  const packageFile = 'docs/plugins/project-summary.openpe-plugin';
  const example = await affectedTests(root, inventory, [packageFile]);
  assert.deepEqual(example.run, [{ file: 'tests/plugin.test.ts', cause: packageFile }]);
  const guide = await affectedTests(root, inventory, ['docs/plugins/layout-thermal.md']);
  assert.equal(guide.format, false);
  assert.deepEqual(guide.run, []);
  const library = await affectedTests(root, inventory, ['resources/kicad-lock.json']);
  assert.deepEqual(
    library.run.map(({ file }) => file),
    ['tests/examples/reference-assets.test.ts', 'tests/pcb/layout.test.ts'],
  );
  assert.deepEqual(library.resources, new Set(['examples', 'libraries']));
  const previews = await affectedTests(root, inventory, ['scripts/prepare-step-meshes.mjs']);
  assert.deepEqual(previews.resources, new Set(['examples']));
  assert.deepEqual(quickSteps(previews, 'win32'), ['resources', 'checks', 'selected']);
  const pins = await affectedTests(root, inventory, ['scripts/examples/shared/pinned-file.mjs']);
  assert.deepEqual(
    pins.run.map(({ file }) => file),
    ['tests/assembly/step-previews.test.ts', 'tests/spice/model-adapters.test.ts'],
  );
  assert.deepEqual(pins.resources, new Set(['examples']));
});

test('Pulsim controller changes select compilation and result tests together', async (t) => {
  const root = await fixture(t, {
    'tests/project/power-files.test.ts': 'export {};',
    'tests/fixtures/kernel.ts': "readFileSync('public/openpe-kernel.wasm');",
    'tests/simulation/pulsim.test.ts': "import '../fixtures/kernel';",
    'tests/spice/power-examples.test.ts': 'export {};',
  });
  const plan = await affectedTests(root, await discoverTests(root), [
    'plugins/power-simulation/native/controller.hpp',
  ]);
  assert.deepEqual(
    plan.run.map(({ file }) => file),
    ['tests/project/power-files.test.ts', 'tests/simulation/pulsim.test.ts'],
  );
  assert.equal(plan.kernel, true);
  assert.equal(plan.rust, false);
});

test('compiled kernel readers follow the asset through imports and suite renames', async (t) => {
  const root = await fixture(t, {
    'tests/fixtures/wasm.ts': "readFileSync(/* compiled input */ 'public/openpe-kernel.wasm');",
    'tests/domain/renamed.test.ts': "import '../fixtures/wasm';",
    'tests/direct.test.ts': "readFileSync(path.resolve('public/openpe-kernel.wasm'));",
    'tests/unrelated.test.ts': "const example = 'public/openpe-kernel.wasm';",
  });
  const tests = await discoverTests(root);
  for (const change of [
    'rust/layout/grid.rs',
    'rust-toolchain.toml',
    'scripts/build-openpe-kernel.mjs',
  ]) {
    const plan = await affectedTests(root, tests, [change]);
    assert.deepEqual(plan.run, [
      { file: 'tests/direct.test.ts', cause: change },
      { file: 'tests/domain/renamed.test.ts', cause: change },
    ]);
    assert.ok(plan.rust && plan.kernel);
  }
  const edited = await affectedTests(root, tests, ['tests/domain/renamed.test.ts']);
  assert.ok(edited.kernel && !edited.rust);
  const unrelated = await affectedTests(root, tests, ['tests/unrelated.test.ts']);
  assert.equal(unrelated.kernel, false);
});

test('native imports and worker entries carry changes through their own dependencies', async (t) => {
  const root = await fixture(t, {
    'tests/reader.test.ts': `import { createRequire } from 'node:module';
      createRequire(import.meta.url)('../electron/reader.cjs');`,
    'electron/reader.cjs': `require('./nested.cjs');
      new Worker(path.join(__dirname, 'worker.cjs'));`,
    'electron/nested.cjs': 'throw new Error("never execute the reader");',
    'electron/worker.cjs': "require('./worker-data.cjs');",
    'electron/worker-data.cjs': 'module.exports = {};',
    'tests/mesh.test.ts': "import '../server/mesh.mjs';",
    'tests/renderer.test.ts': "import '../components/preview';",
    'tests/direct.test.ts': "new Worker('/fixture.js');",
    'tests/sibling.test.ts': "readFile(path.join(__dirname, 'sibling.json'));",
    'components/preview.ts': "new /* bundled */ Worker('/compiler.js');",
    'server/mesh.mjs': "new Worker(new URL('./mesh-worker.mjs', import.meta.url));",
    'server/mesh-worker.mjs': "import './geometry.mjs';",
    'server/geometry.mjs': 'throw new Error("never execute the worker");',
    'tests/unrelated.test.ts': `const snippet = "require('../electron/nested.cjs')";`,
  });
  const tests = await discoverTests(root);
  for (const [file, suite] of [
    ['electron/nested.cjs', 'reader'],
    ['electron/worker-data.cjs', 'reader'],
    ['server/geometry.mjs', 'mesh'],
    ['public/compiler.js', 'renderer'],
    ['public/fixture.js', 'direct'],
    ['tests/sibling.json', 'sibling'],
  ]) {
    const plan = await affectedTests(root, tests, [file]);
    assert.deepEqual(plan.run, [{ file: 'tests/' + suite + '.test.ts', cause: file }]);
  }
});

test('shared inputs select every suite, with the same coverage as both full shards together', async () => {
  const root = process.cwd();
  const inventory = await discoverTests(root);
  const first = (await planTests(['--test-shard=1/2'])).files;
  const second = (await planTests(['--test-shard=2/2'])).files;
  assert.deepEqual([...first, ...second].sort(), inventory);
  for (const file of resourceTests.keys()) assert.ok(first.includes(file), file);
  for (const change of [null, ['package-lock.json']]) {
    const impact = await affectedTests(root, inventory, change);
    assert.deepEqual(
      impact.run.map(({ file }) => file),
      inventory,
    );
    assert.deepEqual(impact.resources, new Set(['libraries', 'examples']));
    const steps = quickSteps(impact, 'win32');
    assert.ok(!steps.includes('format'));
    assert.deepEqual(quickSteps(impact, 'linux'), ['linux-solvers', ...steps]);
    assert.equal(steps.at(-1), 'selected');
  }
  const wasm = await affectedTests(root, inventory, ['rust/kicad/mod.rs']);
  assert.ok(wasm.rust);
  assert.deepEqual(quickSteps(wasm), ['checks', 'rust', 'kernel', 'selected']);
  for (const name of [
    'kernel-service',
    'desktop/startup',
    'schematic/contact-kernel',
    'simulation/pulsim',
    'pcb/geometry-kernel',
    'assembly/geometry-kernel',
    'drawing/triangulation',
    'kicad/sexpr-kernel',
  ])
    assert.ok(
      wasm.run.some(({ file }) => file === 'tests/' + name + '.test.ts'),
      name,
    );
  assert.ok(!wasm.run.some(({ file }) => file === 'tests/ci-impact.test.ts'));
  assert.ok(!wasm.run.some(({ file }) => file === 'tests/agent/markdown.test.ts'));
});
