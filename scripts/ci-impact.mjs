import { execFileSync } from 'node:child_process';
import { glob, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { posix as path } from 'node:path';

const docs =
  /^(?:docs\/(?:[^/]+\/)*[^/]+\.md|(?:AGENTS|CONTRIBUTING|DESIGN|README(?:\.zh-CN)?)\.md)$/;
const globalInput =
  /^(?:package(?:-lock)?\.json|tsconfig\.json|next\.config\.mjs|\.nvmrc|\.npmrc|\.gitattributes)$/;
const rustInput = /^(?:rust\/|rust-toolchain\.toml$|scripts\/build-openpe-kernel\.mjs$)/;
const kernelAsset = 'public/openpe-kernel.wasm';
const formatInput =
  /^(?:(?:api|context|lib|plugins|resources|schemas|server)\/|scripts\/(?:build-format|build-manufacturing-font|owned-validator-source|ajv-length-guard)\.mjs$)/;

export function changesSince(root, requested) {
  function git(...args) {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
  }
  if (git('rev-parse', '--show-prefix').trim()) throw new Error('Run CI at the repository root.');
  if (requested !== undefined && !/^[a-f0-9]{40}$/.test(requested))
    throw new Error('The CI base must be a full Git commit SHA.');
  if (requested === '0'.repeat(40)) return { base: null, files: null };

  // Include staged, unstaged and new non-ignored files locally. Get this list
  // before installing dependencies or regenerating any tracked outputs.
  const untracked = git('ls-files', '-z', '--others', '--exclude-standard');
  function diff(base) {
    const tracked = git(
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      '--no-ext-diff',
      '--ignore-submodules=none',
      base,
      '--',
    );
    return [...new Set((tracked + untracked).split('\0').filter(Boolean))].sort();
  }
  if (requested) {
    // A force push can make the old tip unreachable even in a full checkout.
    try {
      git('rev-parse', '--verify', '--quiet', requested + '^{commit}');
    } catch (error) {
      if (error.status !== 1) throw error;
      return { base: null, files: null };
    }
    return { base: requested, files: diff(requested) };
  }
  const [head, parent] = git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ');
  const upstream = git('for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/main').trim();
  const base = upstream && upstream !== head ? git('merge-base', 'HEAD', upstream).trim() : head;
  const files = diff(base);
  if (base !== head || files.length) return { base, files };
  return parent ? { base: parent, files: diff(parent) } : { base: null, files: null };
}

export function docsOnly(files) {
  return files !== null && files.length > 0 && files.every((file) => docs.test(file));
}

// Prerequisites affect setup and full-shard placement, never test selection.
export const resourceTests = new Map([
  ['tests/assembly/component-model-service.test.ts', ['examples']],
  ['tests/analysis/emc-analytical-models.test.ts', ['examples']],
  ['tests/examples/emc-flyback-assets.test.ts', ['examples']],
  ['tests/library/preview-index.test.ts', ['examples']],
  ['tests/pcb/layout.test.ts', ['libraries']],
  ['tests/examples/pfc-boost-stm32.test.ts', ['examples']],
  ['tests/examples/preparation.test.ts', ['examples']],
  ['tests/examples/reference-assets.test.ts', ['examples', 'libraries']],
  ['tests/simulation/model-files.test.ts', ['models']],
  ['tests/spice/lm25017.test.ts', ['models']],
  ['tests/spice/lm2596-adjustable.test.ts', ['models']],
  ['tests/spice/model-adapters.test.ts', ['models']],
  ['tests/spice/model-picker.test.ts', ['models']],
  ['tests/assembly/step-appearance.test.ts', ['examples']],
  ['tests/assembly/step-previews.test.ts', ['examples']],
]);

// Imports do not describe files loaded by the Rust builder, native readers,
// generated workers or workflow commands.
const related = [
  // Exercise native resource preparation on a clean runner when its scheduling changes.
  [/^scripts\/(?:ci|prepare-ci)\.mjs$/, ['examples/preparation']],
  [
    /^\.github\/workflows\/ci\.yml$/,
    ['ci-impact', 'ci-dependencies', 'ci-preparation', 'test-runner'],
  ],
  [
    /^\.github\/workflows\/release-build\.yml$/,
    ['ci-preparation', 'release-artifacts', 'solver-release'],
  ],
  [/^\.github\/workflows\/release-publish\.yml$/, ['release-publish']],
  [/^scripts\/build-format\.mjs$/, ['core/project', 'owned-validation', 'ajv-length-guard']],
  [
    /^(?:examples\/|resources\/example-catalog\/|scripts\/build-home-previews\.mjs$)/,
    [
      'examples/home-distribution',
      'native/example-portability',
      'examples/reference-home',
      'examples/preparation',
    ],
  ],
  [
    /^(?:resources\/kicad-lock\.json|scripts\/download-libraries\.mjs)$/,
    ['pcb/layout', 'examples/reference-assets'],
  ],
  [
    /^scripts\/(?:download-example-models\.ts|verify-power-models\.ts|examples\/shared\/pinned-file\.mjs)$/,
    ['simulation/model-files', 'spice/model-adapters', 'examples/preparation'],
  ],
  [
    /^scripts\/(?:prepare-default-examples\.ts|prepare-emc-analytical-models\.ts|download-manufacturer-models\.mjs|prepare-step-meshes\.mjs|examples\/shared\/pinned-file\.mjs)$/,
    [
      'analysis/emc-analytical-models',
      'examples/emc-flyback-assets',
      'examples/preparation',
      'assembly/step-previews',
    ],
  ],
  [/^tests\/fixtures\/schematic-hierarchy\//, ['schematic/files', 'kicad/project']],
  [/^plugins\/power-simulation\/native\//, ['project/power-files', 'simulation/pulsim']],
];

async function testDependents(root, tests) {
  // Resolve actual runtime imports, re-exports, aliases and literal dynamic imports.
  // Never run the test modules or write a bundle while planning.
  const { build } = await import('esbuild');
  // createRequire and Worker references can bypass the static import graph.
  // Index their own imports too. Only paths reachable from tests select a suite.
  const entryPoints = [...tests];
  const modules = [
    'electron/**/*.cjs',
    'server/**/*.cjs',
    '{server,plugins}/**/*-worker.mjs',
    '{components,lib,plugins}/**/*.worker.ts',
  ];
  for await (const file of glob(modules, { cwd: root }))
    entryPoints.push(file.replaceAll('\\', '/'));
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints,
    platform: 'node',
    packages: 'external',
    external: ['*/home-project-data/loaders.mjs', '*/home-preview-sheets.json'],
    bundle: true,
    splitting: true,
    format: 'esm',
    write: false,
    outdir: 'out',
    metafile: true,
    logLevel: 'silent',
  });
  const consumers = new Map();
  function add(input, file) {
    if (!consumers.has(input)) consumers.set(input, new Set());
    consumers.get(input).add(file);
  }
  for (const [file, input] of Object.entries(metafile.inputs))
    for (const item of input.imports)
      if (!item.external) add(item.path.split('?')[0], file.split('?')[0]);

  // Inspect actual arguments so source snippets in fixtures create no edges.
  const ts = createRequire(import.meta.url)('typescript');
  for (const file of Object.keys(metafile.inputs)) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = await readFile(path.join(root, file), 'utf8');
    const fixture = file.startsWith('tests/');
    // A worker URL or test file read may contain comments before its
    // arguments. Only the syntax tree can distinguish a call from a string.
    if (!fixture && !/\b(?:URL|Worker|__dirname)\b/.test(source)) continue;
    function visit(node) {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const [arg, name] = node.arguments ?? [];
        const ctor =
          ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text;
        if (
          arg &&
          ts.isStringLiteralLike(arg) &&
          (fixture || ctor === 'URL' || ctor === 'Worker')
        ) {
          const ref = arg.text;
          if (ctor === 'Worker' && ref.startsWith('/') && !ref.startsWith('//'))
            add(path.join('public', ref), file);
          else if (/^(?:\.{1,2}\/|[\w-]+\/).+\.[\w-]+$/.test(ref))
            add(ref.startsWith('.') ? path.join(path.dirname(file), ref) : ref, file);
        }
        if (
          arg &&
          ts.isIdentifier(arg) &&
          arg.text === '__dirname' &&
          name &&
          ts.isStringLiteralLike(name)
        )
          add(path.join(path.dirname(file), name.text), file);
      }
      ts.forEachChild(node, visit);
    }
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
  }
  return consumers;
}

export function needsFormat(files) {
  return files === null || files.some((file) => globalInput.test(file) || formatInput.test(file));
}

function includeDependents(consumers, causes) {
  // Map iteration visits new entries. Each affected node enters the queue once.
  for (const [file, reason] of causes)
    for (const parent of consumers.get(file) ?? [])
      if (!causes.has(parent)) causes.set(parent, reason);
}

export async function affectedTests(root, tests, files) {
  if (!tests.length) throw new Error('No test files found under tests/.');
  const sharedInput = files === null ? 'no base' : files.find((file) => globalInput.test(file));
  const rust = files === null || files.some((file) => rustInput.test(file));
  const format = needsFormat(files);
  const causes = new Map();
  const kernelReaders = new Map([[kernelAsset, kernelAsset]]);
  if (sharedInput) {
    for (const file of tests) causes.set(file, sharedInput);
  } else {
    for (const file of files) {
      if (docs.test(file)) continue;
      causes.set(file, file);
      // The build produces a single module for all domains. Reach its tests
      // through their reads of the asset, including shared fixture imports.
      if (rustInput.test(file)) causes.set(kernelAsset, file);
      // The reader constructs filenames from the catalog at runtime.
      if (file.startsWith('examples/')) causes.set('scripts/standard-examples.mjs', file);
      for (const [pattern, names] of related)
        if (pattern.test(file))
          for (const name of names) causes.set('tests/' + name + '.test.ts', file);
    }
    const consumers = await testDependents(root, tests);
    includeDependents(consumers, causes);
    includeDependents(consumers, kernelReaders);
  }
  const run = [...tests]
    .sort()
    .filter((file) => causes.has(file))
    .map((file) => ({ file, cause: causes.get(file) }));
  const resources = new Set(run.flatMap(({ file }) => resourceTests.get(file) ?? []));
  if (resources.has('examples')) resources.delete('models');
  const kernel = Boolean(sharedInput) || run.some(({ file }) => kernelReaders.has(file));
  return { rust, kernel, format, run, resources };
}
