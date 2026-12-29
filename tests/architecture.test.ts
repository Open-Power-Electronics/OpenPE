import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkArchitecture, collectDependencies } from '../scripts/check-architecture.mjs';

async function fixture(t: TestContext, files: Record<string, string>) {
  const parent = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(parent, 'openpe-architecture-'));
  t.after(async () => {
    assert.ok(path.resolve(directory).startsWith(`${parent}${path.sep}`));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(
    path.join(directory, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        allowJs: true,
        resolveJsonModule: true,
        paths: { '@/*': ['./*'], '@host/*': ['./server/*'] },
      },
    }),
  );
  for (const [file, source] of Object.entries(files)) {
    const filename = path.join(directory, file);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, source);
  }
  const caseSensitive = !existsSync(path.join(directory, 'TSCONFIG.JSON'));
  return { ...(await checkArchitecture(directory)), caseSensitive };
}

test('architecture parser distinguishes executable dependencies, erased types and ordinary strings', () => {
  const result = collectDependencies(
    `
    import type { A } from './a';
    import { type B, type C } from './b';
    import { type D, value } from './c';
    export type { E } from './d';
    export { type F } from './e';
    export * from './f';
    import Legacy = require('./g');
    type Imported = import('./h').Type;
    const lazy = import('./i');
    const common = require('./j');
    const legacy = module.require('./k');
    const text = 'require("node:fs")';
    // import 'node:crypto';
  `,
    'lib/example.ts',
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.dependencies.map(({ specifier, typeOnly }) => [specifier, typeOnly]),
    [
      ['./a', true],
      ['./b', true],
      ['./c', false],
      ['./d', true],
      ['./e', true],
      ['./f', false],
      ['./g', false],
      ['./h', true],
      ['./i', false],
      ['./j', false],
      ['./k', false],
    ],
  );
});

test('worker entry points resolve to exact files and respect import boundaries', async (t) => {
  const result = await fixture(t, {
    'components/start.ts': `
      new Worker(new URL('./layout/copper.worker.ts', import.meta.url));
      new Worker('/compiler.js');
      new Worker(new URL('./layout/Copper.worker.ts', import.meta.url));
      new Worker(new URL('./layout/copper.worker.js', import.meta.url));
      new Worker(new URL('./layout/copper.ts', import.meta.url));
      new Worker(new URL('../server/mesh-worker.mjs', import.meta.url));
      new Worker('/removed.js');
      new Worker(new URL(entry, import.meta.url));`,
    'components/layout/copper.worker.ts': '',
    'components/layout/copper.ts': '',
    'public/compiler.js': 'self.postMessage(null);',
    'server/index.mjs': "new Worker(new URL('./mesh-worker.mjs', import.meta.url));",
    'server/mesh-worker.mjs': '',
    'electron/main.cjs': `
      new Worker(path.join(__dirname, 'folder.cjs'));
      new Worker(path.join(__dirname, 'removed.cjs'));`,
    'electron/folder.cjs': '',
  });
  assert.equal(result.dependencies, 11);
  assert.deepEqual(
    result.issues.map(({ file, line, code }) => [file, line, code]),
    [
      ['components/start.ts', 4, 'path-case'],
      ['components/start.ts', 5, 'unresolved'],
      ['components/start.ts', 6, 'worker-name'],
      ['components/start.ts', 7, 'layer'],
      ['components/start.ts', 8, 'unresolved'],
      ['components/start.ts', 9, 'static-dependency'],
      ['electron/main.cjs', 3, 'unresolved'],
    ],
  );
});

test('tool and test paths include JSX fixtures, scoped imports and script URLs', async (t) => {
  const result = await fixture(t, {
    'scripts/ui/support/panel.jsx': `
      import Panel from '../../../components/Panel';
      import Old from '../../../components/Retired';
      export const render = () => <Panel />;`,
    'scripts/ui/workspace/inspect.mjs': `
      import { readFile } from 'node:fs/promises';
      import { tsImport } from 'tsx/esm/api';
      new URL('../support/panel.jsx', import.meta.url);
      new URL('../support/panel.js', import.meta.url);
      new URL('/preview.js', location.href);
      await tsImport('../../../lib/data.ts', import.meta.url);
      await tsImport('../../../lib/missing.ts', import.meta.url);
      await import(runtimePath);`,
    'tests/fixtures/open.ts': `
      import type { Data } from '@/lib/data';
      import { createRequire } from 'node:module';
      createRequire(import.meta.url)('../../electron/main.cjs');
      createRequire(import.meta.url)('../../electron/old.cjs');`,
    'tests/area/nested.test.ts': "new URL('../fixtures/Open.ts', import.meta.url);",
    'components/Panel.tsx': 'export default function Panel() { return null; }',
    'lib/data.ts': 'export type Data = string;',
    'electron/main.cjs': 'module.exports = {};',
    'tests/.local/scratch.ts': "import './unused';",
    'tests/node_modules/pkg/entry.js': "require('./private');",
  });
  assert.deepEqual(
    result.issues.map(({ file, line, code }) => [file, line, code]),
    [
      ['scripts/ui/support/panel.jsx', 3, 'unresolved'],
      ['scripts/ui/workspace/inspect.mjs', 5, 'unresolved'],
      ['scripts/ui/workspace/inspect.mjs', 8, 'unresolved'],
      ['tests/area/nested.test.ts', 1, 'path-case'],
      ['tests/fixtures/open.ts', 5, 'unresolved'],
    ],
  );
});

test('inline renderer entries resolve from the project root and reject Node dependencies through test helpers', async (t) => {
  const result = await fixture(t, {
    'scripts/ui/check.mjs': [
      "import fs from 'node:fs';",
      'buildRendererFixture({entry: "import Panel from \'./components/Panel\'; const view = <Panel/>;"});',
      "buildRendererFixture({layoutEditor: `import './components/Old'; window.data = ${JSON.stringify(data)};`});",
      'buildRendererFixture({entry: flag ? "import \'@/components/panel\'" : undefined});',
      "build({stdin: {resolveDir: process.cwd(), contents: \"import './tests/fixtures/input'\"}, platform: 'browser'});",
      "build({stdin: {resolveDir: process.cwd(), contents: \"import 'node:fs'\"}, platform: 'node'});",
      'build({stdin: {resolveDir: other, contents: "import \'./private\'"}});',
      "buildRendererFixture({entry: `import './${name}'`});",
      'const docs = {entry: "import \'./unrelated\'"};',
      'buildRendererFixture({entry: "import type { State } from \'./tests/fixtures/input\';"});',
      "build({stdin: {resolveDir: process.cwd(), loader: 'ts', contents: 'const size = <number>value;'}});",
      "buildRendererFixture({entry: 'const bad = ;'});",
    ].join('\n'),
    'components/Panel.tsx': 'export default function Panel() { return null; }',
    'tests/fixtures/input.ts':
      "export { readFile } from 'node:fs/promises'; export type State = string;",
    'scripts/ui/support/example.jsx': "import host from '@/server/files';",
    'server/files.ts': 'export default {};',
  });
  assert.deepEqual(
    result.issues.map(({ file, line, code }) => [file, line, code]),
    [
      ['scripts/ui/check.mjs', 3, 'unresolved'],
      // TypeScript can resolve the misspelled alias only on a case-insensitive volume.
      ['scripts/ui/check.mjs', 4, result.caseSensitive ? 'unresolved' : 'path-case'],
      ['scripts/ui/check.mjs', 12, 'syntax'],
      ['scripts/ui/support/example.jsx', 1, 'fixture-runtime'],
      ['tests/fixtures/input.ts', 1, 'fixture-runtime'],
    ],
  );
  assert.match(
    result.issues.at(-1)!.message,
    /scripts\/ui\/check\.mjs -> tests\/fixtures\/input\.ts -> node:fs\/promises/,
  );
});

test('a successful import cannot hide a differently cased alias on a case-insensitive host', async (t) => {
  const result = await fixture(t, {
    'components/view.ts': `import '@/lib/layout/board'; import '@/lib/Layout/Board';`,
    'lib/layout/board.ts': 'export {};',
  });
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0].message, /@\/lib\/Layout\/Board/);
});

test('renderer rejects Node/Electron imports and host modules through relative paths and tsconfig aliases', async (t) => {
  const result = await fixture(t, {
    'app/page.tsx':
      "import 'fs/promises'; import('node:crypto'); require('electron'); import '@host/service';",
    'components/schematic/Canvas.tsx': "export { start } from '../../electron/main.cjs';",
    'server/service.ts': 'export const service = true;',
    'electron/main.cjs': 'exports.start = () => {};',
  });
  assert.equal(result.issues.filter((issue) => issue.code === 'platform').length, 3);
  assert.equal(result.issues.filter((issue) => issue.code === 'layer').length, 2);
});

test('Core, API and Context enforce different dependency directions, including type dependencies', async (t) => {
  const result = await fixture(t, {
    'api/contract.ts':
      "import type { Model } from '../lib/model'; import type { State } from '../core/state';",
    'core/state.ts': "import type { View } from '../components/View'; import 'react';",
    'context/capture.ts': "import '../core/state'; import '../server/service';",
    'components/View.tsx': 'export type View = string;',
    'lib/model.ts': 'export type Model = string;',
    'server/service.ts': 'export const service = true;',
  });
  assert.equal(result.issues.filter((issue) => issue.code === 'layer').length, 5);
  assert.ok(
    result.issues.some((issue) => issue.file === 'core/state.ts' && issue.code === 'framework'),
  );
});

test('transitive engine and Context dependencies cannot hide runtime adapters in a domain helper', async (t) => {
  const result = await fixture(t, {
    'core/state.ts': "import '../lib/helper';",
    'context/capture.ts': "import '../lib/helper';",
    'lib/helper.ts': "export * from './library-capabilities';",
    'lib/library-capabilities.ts': "import '../core/state'; import './bridge';",
    'lib/bridge.ts': 'export const api = () => {};',
  });
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.code === 'core-runtime' &&
        issue.message.includes('core/state.ts -> lib/helper.ts -> lib/library-capabilities.ts'),
    ),
  );
  assert.ok(
    result.issues.some(
      (issue) =>
        issue.code === 'context-runtime' &&
        issue.message.includes('lib/library-capabilities.ts -> core/state.ts'),
    ),
  );
});

test('domain modules reject Node imports and renderer types even through re-exports', async (t) => {
  const allowed = await fixture(t, {
    'lib/project/validator.mjs': 'const text = \'require("node:fs")\'; export default () => text;',
    'lib/agent/chat-sessions.ts': 'export type Message = { text: string };',
    'components/agent/Chat.tsx': "import type { Message } from '../../lib/agent/chat-sessions';",
  });
  assert.deepEqual(allowed.issues, []);
  const forbidden = await fixture(t, {
    'core/state.ts': "import '../lib/helper';",
    'lib/helper.ts': "export { createHash } from 'node:crypto';",
    'lib/agent/chat-sessions.ts': "import type { Message } from '@/components/agent/Chat';",
    'components/agent/Chat.tsx': 'export type Message = { text: string };',
  });
  assert.ok(
    forbidden.issues.some((issue) => issue.file === 'lib/helper.ts' && issue.code === 'platform'),
  );
  assert.ok(
    forbidden.issues.some(
      (issue) =>
        issue.code === 'core-runtime' &&
        issue.message.includes('core/state.ts -> lib/helper.ts -> node:crypto'),
    ),
  );
  assert.ok(
    forbidden.issues.some(
      (issue) => issue.file === 'lib/agent/chat-sessions.ts' && issue.code === 'layer',
    ),
  );
});

test('CAD and Source keep UI framework dependencies in the renderer', async (t) => {
  const result = await fixture(t, {
    'components/assembly/model-mesh.ts': "import { Mesh } from 'three';",
    'components/project/source-extensions.ts': "import { EditorState } from '@codemirror/state';",
    'lib/assembly/cad/geometry.ts': "import type { Vector3 } from 'three';",
    'lib/drawing.ts': "export { EditorView } from '@codemirror/view';",
    'plugins/example/domain/bounds.ts': "import 'three/addons/controls/OrbitControls.js';",
  });
  assert.deepEqual(
    result.issues.map(({ file, code }) => [file, code]),
    [
      ['lib/assembly/cad/geometry.ts', 'framework'],
      ['lib/drawing.ts', 'framework'],
      ['plugins/example/domain/bounds.ts', 'framework'],
    ],
  );
});

test('type-only adapter references are erased while generated validator runtime imports are checked', async (t) => {
  const result = await fixture(t, {
    'core/state.ts':
      "import type { Adapter } from '../lib/library-capabilities'; import '../lib/project/validator.mjs';",
    'lib/library-capabilities.ts': "import 'react'; export type Adapter = string;",
    'lib/project/validator.mjs':
      "const text = 'require(\"fs\")'; export { text }; import 'node:fs';",
  });
  assert.ok(
    result.issues.some(
      (issue) => issue.file === 'lib/project/validator.mjs' && issue.code === 'platform',
    ),
  );
  assert.ok(
    result.issues.some(
      (issue) => issue.code === 'core-runtime' && issue.message.includes('node:fs'),
    ),
  );
  assert.ok(!result.issues.some((issue) => issue.message.includes('react')));
});

test('nonliteral module loads, unresolved local imports and syntax errors fail visibly', async (t) => {
  const result = await fixture(t, {
    'lib/dynamic.ts': 'const destination = "node:fs"; import(destination); require(destination);',
    'core/missing.ts': "import '@/lib/absent';",
    'api/broken.ts': "import { from './bad';",
  });
  assert.equal(result.issues.filter((issue) => issue.code === 'static-dependency').length, 2);
  assert.ok(result.issues.some((issue) => issue.code === 'unresolved'));
  assert.ok(result.issues.some((issue) => issue.code === 'syntax'));
});

test('domain data assets and shared API imports preserve valid engine dependencies', async (t) => {
  const result = await fixture(t, {
    'api/capabilities.ts': 'export type Capability = string;',
    'core/state.ts':
      "import type { Capability } from '../api/capabilities'; import '../lib/model';",
    'context/capture.ts': "import '../lib/model';",
    'lib/model.ts': "import lock from '../resources/model-lock.json'; export const model = lock;",
    'resources/model-lock.json': '{}',
  });
  assert.deepEqual(result.issues, []);
});

test('service and Electron reject renderer and live engine/context source imports', async (t) => {
  const result = await fixture(t, {
    'server/leaks.mjs': `
      import '@/components/View';
      import('../core/state');
      require('../api/capabilities');
      export * from '../context/capture';
      import '../lib/model';
    `,
    'electron/main.cjs': "require('../app/page'); import('../core/state');",
    'components/View.tsx': 'export const View = true;',
    'core/state.ts': 'export const state = true;',
    'api/capabilities.ts': 'export const capability = true;',
    'context/capture.ts': 'export const capture = true;',
    'lib/model.ts': 'export const model = true;',
    'app/page.tsx': 'export const page = true;',
  });
  assert.equal(result.issues.filter((issue) => issue.code === 'layer').length, 7);
  assert.equal(result.issues.filter((issue) => issue.code === 'platform').length, 0);
});

test('hosts retain Node APIs, bounded runtime facades, pinned JSON and explicit native-writer/type forwards', async (t) => {
  const result = await fixture(t, {
    'electron/main.cjs': "require('electron'); require('node:fs'); import('../server/index.mjs');",
    'electron/native-project.cjs': "require('node:path'); exports.read = () => {};",
    'server/index.mjs':
      "import 'node:crypto'; import './generated/project-format.mjs'; import './example-projects.mjs';",
    'server/example-projects.mjs':
      "import '../electron/native-project.cjs'; import metadata from '../resources/example-catalog/manifest.json' with { type: 'json' };",
    'server/generated/project-format.mjs': 'export const parseProject = () => {}',
    'server/generated/project-format.d.mts': 'export * from "../../lib/project/model";',
    'plugins/spice-simulation/host/spice-format.mjs': 'export const spice = true;',
    'plugins/spice-simulation/host/spice-format.d.mts': 'export * from "../domain/spice";',
    'server/generated/workspace-format.mjs': 'export const workspace = true;',
    'server/generated/workspace-format.d.mts': 'export * from "../../lib/workspace-state";',
    'lib/project/model.ts': 'export type Project = string;',
    'plugins/spice-simulation/domain/spice.ts': 'export type Result = string;',
    'lib/workspace-state.ts': 'export type Workspace = string;',
    'resources/example-catalog/manifest.json': '{}',
  });
  assert.deepEqual(result.issues, []);
  assert.deepEqual(
    collectDependencies(
      'export * from "../../lib/project/model";',
      'server/generated/project-format.d.mts',
    ).dependencies.map((dependency) => dependency.typeOnly),
    [true],
  );
});

test('generated service facades cannot conceal live imports behind their declarations', async (t) => {
  const result = await fixture(t, {
    'server/index.mjs': "import './generated/project-format.mjs';",
    'server/generated/project-format.mjs': "export { state } from '../../core/state';",
    'server/generated/project-format.d.mts': 'export * from "../../lib/project/model";',
    'server/generated/new-format.d.mts': 'export * from "../../lib/project/model";',
    'server/service.mjs': "import '../electron/main.cjs'; import 'react';",
    'electron/main.cjs': "require('electron');",
    'core/state.ts': 'export const state = true;',
    'lib/project/model.ts': 'export type Project = string;',
  });
  assert.ok(
    result.issues.some(
      (issue) => issue.file === 'server/generated/project-format.mjs' && issue.code === 'layer',
    ),
  );
  assert.ok(
    result.issues.some(
      (issue) => issue.file === 'server/generated/new-format.d.mts' && issue.code === 'layer',
    ),
  );
  assert.ok(
    result.issues.some((issue) => issue.file === 'server/service.mjs' && issue.code === 'layer'),
  );
  assert.ok(
    result.issues.some(
      (issue) => issue.file === 'server/service.mjs' && issue.code === 'framework',
    ),
  );
});
