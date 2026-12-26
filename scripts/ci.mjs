import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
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
import pkg from '../package.json' with { type: 'json' };
import { affectedTests, changesSince, docsOnly } from './ci-impact.mjs';
import { prepareCI } from './prepare-ci.mjs';
import { discoverTests } from './test.mjs';
import { assertWindowsWriteBlocked } from './native-file-test-helpers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8').trim();
const nodeVersion = read('.nvmrc');
const rustVersion = read('rust-toolchain.toml').match(/^channel = "([^"]+)"$/m)[1];
const fastInstall = [
  'ci',
  '--include=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--prefer-offline',
];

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
  // Release runners receive the module tested by the geometry job.
  if (job === 'native-release') return ['install', ...solvers, 'prepare', 'checks', 'test'];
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

export function quickSteps(impact, platform = process.platform) {
  if (!impact) return ['docs'];
  const steps = [];
  const examples = impact.resources.has('examples');
  if (impact.format && !examples) steps.push('format');
  if (examples && platform === 'linux') steps.push('linux-solvers');
  if (impact.resources.size) steps.push('resources');
  steps.push('checks');
  if (impact.rust) steps.push('rust');
  if (impact.geometry) steps.push('geometry');
  if (impact.run.length) steps.push('selected');
  return steps;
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

async function runCI(job = 'fast', argument) {
  const quick = job === 'fast' || job === 'plan';
  const changes = quick ? changesSince(root, argument ?? process.env.OPENPE_CI_BASE) : null;
  let steps = quick ? [] : ciPlan(job, argument);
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

  function execute(bin, args, env = process.env) {
    execFileSync(bin, args, { cwd: root, stdio: 'inherit', windowsHide: true, env });
  }
  const node = (...args) => execute(process.execPath, args);
  const test = (...args) =>
    execute(process.execPath, [...args, '--test-concurrency=3'], {
      ...process.env,
      NODE_COMPILE_CACHE: path.join(root, '.openpe', 'ci-compile'),
    });

  let impact;
  if (quick) {
    // The fast path never launches Electron or packages an installer.
    const documentation = docsOnly(changes.files);
    if (job === 'fast' && !documentation) node(npm, ...fastInstall);
    impact = documentation
      ? null
      : await affectedTests(root, await discoverTests(root), changes.files);
    reportChanges(changes, impact);
    if (job === 'plan') return;
    steps = quickSteps(impact);
  }

  // Both full shards build WebAssembly in pretest. Release jobs download it.
  if (job === 'full' || job === 'test' || steps.includes('geometry') || steps.includes('rust'))
    checkRust();
  if ((steps.includes('test') || steps.includes('selected')) && process.platform === 'win32')
    await windowsTestHost();

  const commands = {
    install: () => node(npm, 'ci'),
    'linux-solvers': () => node(npm, 'run', 'solvers:build-linux'),
    rust: () =>
      execute('cargo', [
        'test',
        '--locked',
        '--offline',
        '--manifest-path',
        'rust/pcb-geometry/Cargo.toml',
      ]),
    prepare: () => node(npm, 'run', 'ci:prepare'),
    resources: () => prepareCI(process.platform, undefined, impact.resources),
    docs: () => checkDocs(npm),
    checks: () => node(npm, 'run', 'ci:checks'),
    geometry: () => node('scripts/build-pcb-geometry.mjs'),
    format: () => node('scripts/build-format.mjs'),
    // ci:checks has already checked the architecture. A zero-length selection
    // must never reach the test runner, where it means the complete suite.
    selected: () => test('scripts/test.mjs', ...impact.run.map(({ file }) => file)),
    test: () => test(npm, 'test', '--', ...(argument ? ['--test-shard=' + argument] : [])),
  };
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
