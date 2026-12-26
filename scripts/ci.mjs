import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectLocks } from '../electron/project-locks.cjs';
import pkg from '../package.json' with { type: 'json' };
import { assertWindowsWriteBlocked } from './native-file-test-helpers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8').trim();
const nodeVersion = read('.nvmrc');
const rustVersion = read('rust-toolchain.toml').match(/^channel = "([^"]+)"$/m)[1];

export function ciPlan(job) {
  const checks = ['install', 'checks'];
  const tests = ['rust', 'prepare', 'test'];
  if (job === 'all') return [...checks, ...tests];
  if (job === 'checks') return checks;
  if (job === 'test') return ['install', ...tests];
  // Release runners receive the module tested by the geometry job.
  if (job === 'native-release') return ['install', 'prepare', 'checks', 'test'];
  throw new Error('Use npm run ci with no arguments, checks, test or native-release.');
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

async function runCI(job = 'all') {
  const steps = ciPlan(job);
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Use npm run ci.');
  const version = execFileSync(process.execPath, [npm, '--version'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  checkToolchain(process.versions.node, version);
  console.log('CI', job, process.platform, process.arch, process.version, pkg.packageManager);
  process.env.CI = 'true';
  // Keep optional native integration runs separate from the push workflow.
  for (const name of ['MODEL_CAD', 'NGSPICE', 'PULSIM', 'THERMAL'])
    delete process.env['OPENPE_TEST_' + name];
  if (steps.includes('test') && process.platform === 'win32') await windowsTestHost();

  function execute(bin, args, env = process.env) {
    execFileSync(bin, args, { cwd: root, stdio: 'inherit', windowsHide: true, env });
  }
  const commands = {
    install: () => execute(process.execPath, [npm, 'ci']),
    rust() {
      const rust = execFileSync('rustc', ['--version'], {
        encoding: 'utf8',
        windowsHide: true,
      }).trim();
      assert.equal(rust.split(' ')[1], rustVersion, 'Use the compiler in rust-toolchain.toml');
      console.log(rust);
      execute('cargo', [
        'test',
        '--locked',
        '--offline',
        '--manifest-path',
        'rust/pcb-geometry/Cargo.toml',
      ]);
    },
    prepare: () => execute(process.execPath, [npm, 'run', 'ci:prepare']),
    checks: () => execute(process.execPath, [npm, 'run', 'ci:checks']),
    test: () =>
      execute(process.execPath, [npm, 'test', '--', '--test-concurrency=3'], {
        ...process.env,
        NODE_COMPILE_CACHE: path.join(root, '.openpe', 'ci-compile'),
      }),
  };
  for (const step of steps) {
    console.log('::group::OpenPE CI ' + step);
    try {
      commands[step]();
    } finally {
      console.log('::endgroup::');
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 3) throw new Error('Expected at most one CI job.');
  await runCI(process.argv[2]);
}
