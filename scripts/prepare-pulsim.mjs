import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { x as extract } from 'tar';
import { hostSolverPlatform } from '../server/solver-platform.mjs';
import { writeGeneratedFile } from './write-generated-file.mjs';
import {
  pulsimCommit,
  pulsimExecutable,
  pulsimLock,
  pulsimResources,
  pulsimVersion,
  sha256,
} from '../plugins/power-simulation/host/pulsim-resources.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = path.join(root, '.openpe/pulsim-src');
const native = path.join(root, 'plugins/power-simulation/native');
const output = path.join(root, 'resources/pulsim', pulsimVersion);
const eigen = 'eigen-3.4.0.tar.gz';
const archive = path.join(root, 'resources/third-party-source', eigen);
const about = path.join(root, 'public/licenses/pulsim.txt');
const eigenHash = '8586084f71f9bde545ee7fa6d00288b264a2b7ac3607b974e54d13e7162c1c72';
const headerHash = 'd2dd3adce79486779d573aeb761f9e32e481e56ade3d42797525265d1cc2b426';
const platform = hostSolverPlatform();
const verify = process.argv[2] === '--verify';
if (process.argv.length !== (verify ? 3 : 2))
  throw new Error('Usage: node scripts/prepare-pulsim.mjs [--verify]');
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit', windowsHide: true });
const inputs = ['CMakeLists.txt', 'controller.hpp', 'control-graph.hpp', 'main.cpp'];
const source = sha256(
  JSON.stringify([
    platform,
    pulsimCommit,
    headerHash,
    eigenHash,
    sha256(await readFile(fileURLToPath(import.meta.url))),
    ...(await Promise.all(
      inputs.map(async (name) => sha256(await readFile(path.join(native, name)))),
    )),
  ]),
);

async function check() {
  const { lock } = await pulsimResources();
  if (
    lock.source !== source ||
    sha256(await readFile(archive)) !== eigenHash ||
    sha256((await readFile(about, 'utf8')).replaceAll('\r\n', '\n')) !== lock.notice ||
    sha256(await readFile(path.join(output, 'NOTICE.txt'))) !== lock.notice
  )
    throw new Error('Pulsim inputs changed.');
}

// Never truncate a previously published build or a file linked into the tree.
async function checkOutput(file) {
  const dir = path.dirname(file);
  if ((await realpath(dir)) !== dir) throw new Error('Unexpected Pulsim output directory.');
  const info = await lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (info && (!info.isFile() || info.nlink !== 1))
    throw new Error('Unexpected Pulsim output link.');
}

async function publish(file, bytes) {
  await checkOutput(file);
  await writeGeneratedFile(file, bytes);
}

// The full upstream archive includes large reference waveforms. Check out
// headers only and hash the exact normalized files copied into the clean build.
async function headers(dir) {
  const repo = path.join(cache, 'pinned');
  if (!existsSync(repo)) {
    const checkout = path.join(dir, 'checkout');
    run('git', [
      'clone',
      '--filter=blob:none',
      '--no-checkout',
      '--depth=1',
      '--branch',
      'v' + pulsimVersion,
      'https://github.com/lgili/Pulsim.git',
      checkout,
    ]);
    run('git', [
      '-C',
      checkout,
      'sparse-checkout',
      'set',
      '--no-cone',
      '/core/include/',
      '/LICENSE',
    ]);
    run('git', ['-C', checkout, 'checkout', '--detach', pulsimCommit]);
    await rename(checkout, repo);
  }
  if ((await realpath(repo)) !== repo) throw new Error('Unexpected Pulsim cache link.');
  const names = ['LICENSE'];
  async function visit(relative) {
    for (const entry of await readdir(path.join(repo, relative), { withFileTypes: true })) {
      const file = relative + '/' + entry.name;
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) names.push(file);
      else throw new Error('Unexpected Pulsim source link.');
    }
  }
  await visit('core/include');
  const digest = createHash('sha256');
  for (const name of names.sort()) {
    const bytes = (await readFile(path.join(repo, name), 'utf8')).replaceAll('\r\n', '\n');
    digest
      .update(name + '\0')
      .update(bytes)
      .update('\0');
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), bytes, { flag: 'wx' });
  }
  if (digest.digest('hex') !== headerHash) throw new Error('Unexpected Pulsim headers or license.');
}

async function eigenSource(dir) {
  const file = path.join(cache, eigen);
  if (!existsSync(file)) {
    const res = await fetch(
      `https://mirror.spack.io/_source-cache/archive/${eigenHash.slice(0, 2)}/${eigenHash}.tar.gz`,
    );
    if (!res.ok) throw new Error(`Eigen download failed (HTTP ${res.status}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (sha256(bytes) !== eigenHash) throw new Error('Unexpected Eigen download.');
    await writeFile(file, bytes, { flag: 'wx' });
  }
  const bytes = await readFile(file);
  if (sha256(bytes) !== eigenHash) throw new Error('Unexpected Eigen source.');
  await mkdir(path.dirname(archive), { recursive: true });
  await publish(archive, bytes);
  await extract({ file: archive, cwd: dir, strict: true });
}

// Build tools are used only during preparation. No compiler or system solver
// search exists in the service or the installed application.
function cmakePath() {
  if (process.platform === 'win32') {
    const vswhere = path.join(
      process.env['ProgramFiles(x86)'],
      'Microsoft Visual Studio/Installer/vswhere.exe',
    );
    if (existsSync(vswhere)) {
      const result = execFileSync(
        vswhere,
        [
          '-latest',
          '-products',
          '*',
          '-requires',
          'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
          '-find',
          'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe',
        ],
        { encoding: 'utf8', windowsHide: true },
      ).trim();
      if (result) return result;
    }
  }
  return 'cmake';
}

async function build(dir) {
  await headers(dir);
  await eigenSource(dir);
  const cmake = cmakePath();
  const buildDir = path.join(dir, 'build');
  const eigenDir = path.join(dir, 'eigen-3.4.0');
  run(cmake, [
    '-S',
    native,
    '-B',
    buildDir,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DPULSIM_INCLUDE=' + path.join(dir, 'core/include'),
    '-DEIGEN_INCLUDE=' + eigenDir,
    ...(process.platform === 'win32' ? ['-G', 'Visual Studio 17 2022', '-A', 'x64'] : []),
  ]);
  run(cmake, ['--build', buildDir, '--config', 'Release']);
  const stage = path.join(dir, 'install');
  run(cmake, ['--install', buildDir, '--config', 'Release', '--prefix', stage]);
  await mkdir(output, { recursive: true });
  if ((await realpath(output)) !== output) throw new Error('Unexpected Pulsim resource link.');
  const compiled = await readFile(path.join(stage, pulsimExecutable));
  const notice =
    [
      'Pulsim ' + pulsimVersion + ' (' + pulsimCommit + ')',
      await readFile(path.join(dir, 'LICENSE'), 'utf8'),
      'Eigen 3.4.0 (EIGEN_MPL2_ONLY)',
      ...(await Promise.all(
        ['README', 'MPL2', 'BSD', 'APACHE', 'MINPACK'].map((name) =>
          readFile(path.join(eigenDir, 'COPYING.' + name), 'utf8'),
        ),
      )),
    ]
      .join('\n\n')
      .replace(/[ \t]+$/gm, '')
      .trimEnd() + '\n';
  if ((await readFile(about, 'utf8')).replaceAll('\r\n', '\n') !== notice)
    throw new Error('Update the Pulsim and Eigen notice in public/licenses/pulsim.txt.');
  // CMake installs a regular executable with the target platform's mode.
  const executable = path.join(output, pulsimExecutable);
  await checkOutput(executable);
  await rename(path.join(stage, pulsimExecutable), executable);
  await publish(path.join(output, 'NOTICE.txt'), notice);
  const binary = sha256(compiled);
  await publish(
    fileURLToPath(pulsimLock),
    JSON.stringify({
      platform,
      commit: pulsimCommit,
      source,
      binary,
      notice: sha256(notice),
    }) + '\n',
  );
}

try {
  await check();
} catch (error) {
  if (verify) throw error;
  await mkdir(cache, { recursive: true });
  if ((await realpath(cache)) !== cache) throw new Error('Unexpected Pulsim cache link.');
  const dir = await mkdtemp(path.join(cache, 'stage-'));
  try {
    await build(dir);
    await check();
  } finally {
    if (
      (await lstat(dir)).isDirectory() &&
      (await realpath(dir)) === dir &&
      path.dirname(dir) === cache
    )
      await rm(dir, { recursive: true, force: true });
  }
}
console.log('Verified Pulsim ' + pulsimVersion + ' for ' + platform + '.');
