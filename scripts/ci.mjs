import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { release, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ProjectLocks } from '../electron/project-locks.cjs';
import {
  readPreparedStep,
  stepPreviewDirectory,
  stepPreviewLock,
} from '../server/step-previews.mjs';
import pkg from '../package.json' with { type: 'json' };
import { dependencyKey, fastInstall } from './ci-dependencies.mjs';
import { affectedTests, changesSince, docsOnly, needsFormat } from './ci-impact.mjs';
import { prepareCI, runNode, together } from './prepare-ci.mjs';
import { discoverTests } from './test.mjs';
import { assertWindowsWriteBlocked } from './test-support/native-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8').trim();
const nodeVersion = read('.nvmrc');
const rustVersion = read('rust-toolchain.toml').match(/^channel = "([^"]+)"$/m)[1];

// Keep the full lockfile and let npm select just the Markdown dependency tree.
// The checker resolves packages beside its temporary copy and reads the real checkout.
async function checkDocs(npm) {
  const cache = path.join(root, '.openpe');
  mkdirSync(cache, { recursive: true });
  assert.ok(lstatSync(cache).isDirectory());
  const dir = mkdtempSync(path.join(cache, 'ci-docs-'));
  try {
    const { name, version, devDependencies } = pkg;
    const manifest = {
      name,
      version,
      private: true,
      devDependencies: {
        unified: devDependencies.unified,
        'remark-parse': devDependencies['remark-parse'],
      },
    };
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest), { flag: 'wx' });
    copyFileSync(path.join(root, 'package-lock.json'), path.join(dir, 'package-lock.json'));
    execFileSync(process.execPath, [npm, ...fastInstall, '--no-bin-links', '--prefix', dir], {
      cwd: dir,
      stdio: 'inherit',
      windowsHide: true,
    });
    const checker = path.join(dir, 'check-docs.mjs');
    copyFileSync(path.join(root, 'scripts/check-docs.mjs'), checker);
    const { reportDocumentation } = await import(pathToFileURL(checker).href);
    await reportDocumentation(root);
  } finally {
    assert.equal(realpathSync.native(dir), dir);
    const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
    assert.ok(entries.every((entry) => entry.isFile() || entry.isDirectory()));
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}

export function ciPlan(job, shard, platform = process.platform) {
  if (shard !== undefined) {
    assert.ok(job === 'test' && ['1/2', '2/2'].includes(shard), 'Expected test 1/2 or test 2/2.');
    // Only the first shard needs downloaded libraries, models and solver builds.
    if (shard === '2/2') return ['install', 'test'];
  }
  const checks = ['install', 'checks'];
  const solvers = platform === 'linux' ? ['linux-solvers'] : [];
  const tests = ['rust', ...solvers, 'prepare', 'test'];
  if (job === 'full') return [...checks, ...tests];
  if (job === 'checks') return checks;
  if (job === 'test') return ['install', ...tests];
  // Release runners receive the module tested by the kernel job.
  if (job === 'native-release')
    return ['verify-kernel', 'install', ...solvers, 'prepare', 'checks', 'test'];
  throw new Error('Use npm run ci with fast, plan, full, checks, test or native-release.');
}

export function checkToolchain(node, npm) {
  if (node !== nodeVersion || 'npm@' + npm !== pkg.packageManager)
    throw new Error(
      'CI requires Node.js ' +
        nodeVersion +
        ' and ' +
        pkg.packageManager +
        '. Found Node.js ' +
        node +
        ' and npm@' +
        npm +
        '. See docs/DEVELOPMENT.md.',
    );
}

async function windowsTestHost() {
  // Hosted Windows workspaces and RUNNER_TEMP can be on ReFS. The native
  // write-denial check needs the same canonical NTFS directory as the tests.
  const directory = realpathSync.native(path.join(process.env.LOCALAPPDATA, 'Temp'));
  process.env.TEMP = directory;
  process.env.TMP = directory;
  const format = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[IO.DriveInfo]::new([IO.Path]::GetPathRoot($env:TEMP)).DriveFormat',
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  assert.equal(format, 'NTFS', 'Windows lock tests require NTFS.');
  console.log({ windows: release(), libuv: process.versions.uv, format });
  const file = path.join(tmpdir(), 'openpe-lock-' + randomUUID() + '.kicad_pro');
  const locks = new ProjectLocks();
  writeFileSync(file, '{}', { flag: 'wx' });
  try {
    locks.begin();
    locks.claim(file, lstatSync(file));
    locks.commit([file]);
    assert.equal(locks.read(file, lstatSync(file)).toString(), '{}');
    await assertWindowsWriteBlocked(file);
  } finally {
    locks.close();
    unlinkSync(file);
  }
}

function checkRust() {
  const rust = execFileSync('rustc', ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  assert.equal(rust.split(' ')[1], rustVersion, 'Use the compiler in rust-toolchain.toml');
  console.log(rust);
}

// Only seed an absent directory. Normal preparation still checks every source and output.
export async function seedStepPreviews(cache, destination, entries) {
  if (
    !lstatSync(cache, { throwIfNoEntry: false })?.isDirectory() ||
    path.relative(cache, realpathSync.native(cache)) ||
    lstatSync(destination, { throwIfNoEntry: false })
  )
    return 0;
  const parent = path.dirname(destination);
  if (path.relative(parent, realpathSync.native(parent))) return 0;
  mkdirSync(destination);
  const copied = new Set();
  for (const entry of entries) {
    if (copied.has(entry.sha256) || !(await readPreparedStep(entry, cache))) continue;
    const name = entry.sha256 + '.br';
    copyFileSync(path.join(cache, name), path.join(destination, name), constants.COPYFILE_EXCL);
    copied.add(entry.sha256);
  }
  return copied.size;
}

export function quickSteps(impact, platform = process.platform) {
  if (!impact) return ['docs'];
  const steps = [];
  const examples = impact.resources.has('examples');
  if (impact.format && !examples) steps.push('format');
  if (examples && platform === 'linux') steps.push('linux-solvers');
  if (impact.resources.size) steps.push('resources');
  steps.push('checks');
  if (impact.rust) steps.push('rust');
  if (impact.kernel) steps.push('kernel');
  if (impact.run.length) steps.push('selected');
  return steps;
}

// Route declarations and Home packs must exist before tsc. Planning reads
// neither output. Format generation already verifies and writes the packs.
export async function prepareFastChecks(files, run) {
  const [impact] = await together(
    run('plan'),
    run('docs'),
    run('routes'),
    ...(!needsFormat(files) ? [run('home')] : []),
  );
  return impact;
}

// Only ordinary Node tests can share the machine with the read-only compiler.
// Resource preparation, Rust, WASM and the serial latency probe stay ordered.
export async function runFastChecks(impact, run, platform = process.platform) {
  const steps = quickSteps(impact, platform);
  const checks = steps.indexOf('checks');
  // Resource writers also create native files under TEMP. Set it before spawning them.
  const checkHost = platform === 'win32' && impact.run.length > 0;
  if (checkHost && impact.resources.size) await run('host');
  for (const step of steps.slice(0, checks)) await run(step);
  const remaining = steps.slice(checks + 1);
  const overlap =
    remaining[0] === 'selected' &&
    !impact.resources.size &&
    !impact.run.some(({ file }) => file.endsWith('.serial.test.ts'));
  async function verify() {
    const tasks = [run('architecture')];
    if (checkHost && !impact.resources.size) tasks.push(run('host'));
    await together(...tasks);
    if (overlap) await run('selected');
  }
  await together(run('types'), verify());
  if (!overlap) for (const step of remaining) await run(step);
}

function reportChanges(changes, impact) {
  const quoted = (name) =>
    '`' + JSON.stringify(name).slice(1, -1).replaceAll('<', '&lt;').replaceAll('`', '&#96;') + '`';
  const lines = [
    '### OpenPE fast CI',
    'Base ' + (changes.base ?? 'unavailable, checking all suites on this host'),
  ];
  if (!impact) lines.push('Documentation only.');
  else {
    lines.push('Rust unit tests ' + (impact.rust ? 'selected' : 'unaffected') + '.');
    if (impact.resources.size) lines.push('Preparing ' + [...impact.resources].join(', ') + '.');
    lines.push('', '#### Selected (' + impact.run.length + ')', '');
    for (const { file, cause } of impact.run)
      lines.push('- ' + quoted(file) + ' via ' + quoted(cause));
  }
  const summary = lines.join('\n') + '\n';
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

// Only cache identifiers cross the step boundary. The actual run always
// recomputes its selection from Git, even after cache hits.
export function cacheKeys(directory, files) {
  if (docsOnly(files)) return '';
  const dependencies = dependencyKey(directory);
  if (!dependencies) return '';
  const types = createHash('sha256').update(dependencies);
  for (const file of ['tsconfig.json', 'next.config.mjs'])
    types.update(readFileSync(path.join(directory, file)));
  return 'dependencies=npm-ci-' + dependencies + '\ntypes=tsc-' + types.digest('hex') + '\n';
}

async function runCI(job = 'fast', argument) {
  if (job === 'cache-keys') {
    const { files } = changesSince(root, process.env.OPENPE_CI_BASE);
    appendFileSync(process.env.GITHUB_OUTPUT, cacheKeys(root, files));
    return;
  }
  const quick = job === 'fast' || job === 'plan';
  const changes = quick ? changesSince(root, argument ?? process.env.OPENPE_CI_BASE) : null;
  const steps = quick ? [] : ciPlan(job, argument);
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Use npm run ci.');
  const version = execFileSync(process.execPath, [npm, '--version'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  checkToolchain(process.versions.node, version);
  console.log('CI', job, process.platform, process.arch, process.version, pkg.packageManager);
  process.env.CI = 'true';
  for (const name of ['MODEL_CAD', 'NGSPICE', 'PULSIM', 'THERMAL'])
    delete process.env['OPENPE_TEST_' + name];

  function execute(bin, args) {
    execFileSync(bin, args, { cwd: root, stdio: 'inherit', windowsHide: true });
  }
  const node = (...args) => execute(process.execPath, args);
  const test = (...args) =>
    runNode('Node tests', [...args, '--test-concurrency=3'], {
      ...process.env,
      NODE_COMPILE_CACHE: path.join(root, '.openpe', 'ci-compile'),
    });

  const plan = async () => affectedTests(root, await discoverTests(root), changes.files);
  let impact;
  if (quick) {
    if (docsOnly(changes.files)) {
      reportChanges(changes, null);
      if (job === 'fast') await checkDocs(npm);
      return;
    }
    if (job === 'plan') return reportChanges(changes, await plan());
    await runNode('Dependencies', ['scripts/ci-dependencies.mjs'], {
      ...process.env,
      UV_THREADPOOL_SIZE: '8',
    });
    const prepare = {
      plan,
      docs: () => runNode('Documentation', ['scripts/check-docs.mjs']),
      routes: () => runNode('Next.js typegen', ['node_modules/next/dist/bin/next', 'typegen']),
      home: () => runNode('Home', ['scripts/build-home-previews.mjs']),
    };
    impact = await prepareFastChecks(changes.files, (name) => prepare[name]());
    reportChanges(changes, impact);
  }

  // Both full shards build WebAssembly in pretest. Release jobs download it.
  if (job === 'full' || job === 'test' || impact?.kernel || impact?.rust) checkRust();
  if (steps.includes('test') && process.platform === 'win32') await windowsTestHost();

  const commands = {
    install: () => node(npm, 'ci'),
    'linux-solvers': () => node(npm, 'run', 'solvers:build-linux'),
    rust: () =>
      execute('cargo', ['test', '--locked', '--offline', '--manifest-path', 'rust/Cargo.toml']),
    prepare: () => node(npm, 'run', 'ci:prepare'),
    resources: async () => {
      if (impact.resources.has('examples')) {
        const start = performance.now();
        const seeded = await seedStepPreviews(
          path.join(root, '.openpe/ci-step-previews'),
          path.resolve(stepPreviewDirectory),
          Object.values((await stepPreviewLock()).assets),
        );
        if (seeded) {
          const seconds = ((performance.now() - start) / 1000).toFixed(1);
          console.log(`Verified and restored ${seeded} STEP previews in ${seconds}s.`);
        }
      }
      await prepareCI(process.platform, undefined, impact.resources);
    },
    host: windowsTestHost,
    types: () => runNode('tsc --noEmit', ['node_modules/typescript/bin/tsc', '--noEmit']),
    architecture: () => runNode('Architecture', ['scripts/check-architecture.mjs']),
    checks: () => node(npm, 'run', 'ci:checks'),
    kernel: () => node('scripts/build-openpe-kernel.mjs'),
    'verify-kernel': () => node('scripts/build-openpe-kernel.mjs', '--verify'),
    format: () => node('scripts/build-format.mjs'),
    // A zero-length selection means the complete suite to the test runner.
    selected: () => test('scripts/test.mjs', ...impact.run.map(({ file }) => file)),
    test: () => test(npm, 'test', '--', ...(argument ? ['--test-shard=' + argument] : [])),
  };
  if (impact) return runFastChecks(impact, (name) => commands[name]());
  for (const step of steps) {
    console.log('::group::OpenPE CI ' + step);
    try {
      await commands[step]();
    } finally {
      console.log('::endgroup::');
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 4) throw new Error('Expected a CI job and an optional base or shard.');
  await runCI(process.argv[2], process.argv[3]);
}
