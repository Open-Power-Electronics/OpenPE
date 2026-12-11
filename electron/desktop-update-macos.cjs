const { execFile } = require('node:child_process');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const {
  assertCanonicalParent,
  assertContainedPath,
  canonicalDirectory,
} = require('../server/host-path.cjs');

const appIdentifier = 'ai.openpe.desktop';
const binary = 'Contents/MacOS/OpenPE';
const plist = 'Contents/Info.plist';
const changed = 'The OpenPE application bundle changed or is no longer accessible.';
const invalid = 'The disk image does not contain the expected signed OpenPE application.';
const tools = {
  codesign: '/usr/bin/codesign',
  ditto: '/usr/bin/ditto',
  hdiutil: '/usr/bin/hdiutil',
  plutil: '/usr/bin/plutil',
};

const runFile = promisify(execFile);

async function runNative(tool, args, { input, signal } = {}) {
  const operation = runFile(tools[tool], args, {
    encoding: 'utf8',
    maxBuffer: 512 * 1024,
    signal,
    timeout: 5 * 60 * 1000,
  });
  operation.child.stdin.on('error', () => {});
  operation.child.stdin.end(input);
  return (await operation).stdout;
}

const assetName = (version) => `OpenPE-${version}-arm64.dmg`;

function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    return null;
  const parts = version.split('.').map(Number);
  return parts.every(Number.isSafeInteger) && parts.join('.') === version ? parts : null;
}

async function readBundle(bundle, version, run, signal) {
  const root = await canonicalDirectory(bundle, { message: invalid });
  const info = await assertContainedPath(root, path.join(bundle, plist), {
    kind: 'file',
    message: invalid,
  });
  const program = await assertContainedPath(root, path.join(bundle, binary), {
    kind: 'file',
    message: invalid,
  });
  const metadata = JSON.parse(
    await run('plutil', ['-convert', 'json', '-o', '-', '--', info], { signal }),
  );
  if (
    metadata?.CFBundleIdentifier !== appIdentifier ||
    metadata.CFBundleExecutable !== 'OpenPE' ||
    metadata.CFBundlePackageType !== 'APPL' ||
    metadata.CFBundleShortVersionString !== version
  )
    throw new Error(invalid);
  await fs.access(program, constants.X_OK);
  const handle = await fs.open(program, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (
      bytesRead !== header.length ||
      header.readUInt32LE(0) !== 0xfeedfacf ||
      header.readUInt32LE(4) !== 0x0100000c
    )
      throw new Error(invalid);
  } finally {
    await handle.close();
  }
  return program;
}

async function copyImageBundle(file, mount, candidate, version, run, signal) {
  await fs.mkdir(mount, { mode: 0o700 });
  const empty = await fs.lstat(mount);
  let mountedHere = false;
  try {
    const output = await run(
      'hdiutil',
      ['attach', '-readonly', '-nobrowse', '-noautoopen', '-plist', '-mountpoint', mount, file],
      { signal },
    );
    const info = JSON.parse(
      await run('plutil', ['-convert', 'json', '-o', '-', '--', '-'], { input: output, signal }),
    );
    const points = info?.['system-entities']?.filter(
      (entry) => typeof entry?.['mount-point'] === 'string',
    );
    mountedHere = Boolean(points?.some((entry) => entry['mount-point'] === mount));
    if (points?.length !== 1 || !mountedHere)
      throw new Error('The update disk image did not mount at its private location.');
    const root = await canonicalDirectory(mount, { message: invalid });
    const source = await assertContainedPath(root, path.join(mount, 'OpenPE.app'), {
      kind: 'directory',
      message: invalid,
    });
    // ditto preserves the relative links and metadata in signed Electron frameworks.
    await run('ditto', [source, candidate], { signal });
    await readBundle(candidate, version, run, signal);
    await run(
      'codesign',
      ['--verify', '--deep', '--strict', `-R=identifier "${appIdentifier}"`, candidate],
      { signal },
    );
  } finally {
    // Even a failed attach can mount before being interrupted. Never walk the mount point.
    const current = await fs.lstat(mount).catch(() => null);
    if (mountedHere || (current && current.dev !== empty.dev))
      await run('hdiutil', ['detach', mount]);
    await fs.rmdir(mount).catch(() => {});
  }
}

function sameBundle(a, b) {
  return b.isDirectory() && a.dev === b.dev && a.ino === b.ino && a.mtimeMs === b.mtimeMs;
}

async function resolveMacUpdateInstaller({
  execPath,
  relaunch,
  installedVersion,
  run = runNative,
}) {
  const installed = versionParts(installedVersion);
  if (!installed || typeof execPath !== 'string' || !path.isAbsolute(execPath)) return null;
  const bundle = path.dirname(path.dirname(path.dirname(execPath)));
  if (!bundle.endsWith('.app') || execPath !== path.join(bundle, binary)) return null;
  const root = await canonicalDirectory(path.dirname(bundle), { message: changed });
  const target = await assertContainedPath(root, bundle, { kind: 'directory', message: changed });
  await fs.access(root.canonical, constants.W_OK | constants.X_OK);
  const original = await fs.lstat(target);
  if (typeof process.getuid === 'function' && original.uid !== process.getuid()) return null;
  await readBundle(target, installedVersion, run);
  return {
    retainsDownload: false,
    assetName,
    async install(file, version, { size, signal } = {}) {
      const parts = versionParts(version);
      const change = parts?.findIndex((part, index) => part !== installed[index]);
      if (
        !parts ||
        change === -1 ||
        parts[change] < installed[change] ||
        path.basename(file) !== assetName(version)
      )
        throw new Error(invalid);
      const folder = await canonicalDirectory(path.dirname(file), { message: invalid });
      const image = await assertContainedPath(folder, file, { kind: 'file', message: invalid });
      if ((await fs.lstat(image)).size !== size) throw new Error(invalid);
      await assertCanonicalParent(root.canonical, root.canonical, changed);
      const stage = await fs.mkdtemp(path.join(root.canonical, '.openpe-update-'));
      const mount = path.join(stage, 'mount');
      const candidate = path.join(stage, 'OpenPE.app');
      const previous = path.join(stage, 'previous.app');
      let preservePrevious = false;
      try {
        await copyImageBundle(image, mount, candidate, version, run, signal);
        signal?.throwIfAborted();
        await assertCanonicalParent(root.canonical, root.canonical, changed);
        if (!sameBundle(original, await fs.lstat(target))) throw new Error(changed);
        await fs.rename(target, previous);
        preservePrevious = true;
        let installedCandidate = false;
        try {
          await fs.rename(candidate, target);
          installedCandidate = true;
          // LaunchServices applies the same macOS launch policy as opening the app from Finder.
          const args = [
            '-n',
            ...(process.env.OPENPE_DATA_DIR ? ['--env', 'OPENPE_DATA_DIR'] : []),
            '-a',
            target,
            '--args',
            '--updated',
          ];
          if ((await relaunch({ execPath: '/usr/bin/open', args })) === false)
            throw new Error('Could not schedule the OpenPE restart.');
        } catch (error) {
          if (installedCandidate) await fs.rename(target, candidate);
          await fs.rename(previous, target);
          preservePrevious = false;
          throw error;
        }
        preservePrevious = false;
      } finally {
        // Clean only these private stage entries. Retain the old bundle if rollback failed.
        await fs.rm(candidate, { recursive: true, force: true }).catch(() => {});
        if (!preservePrevious)
          await fs.rm(previous, { recursive: true, force: true }).catch(() => {});
        await fs.rmdir(stage).catch(() => {});
      }
    },
  };
}

module.exports = { resolveMacUpdateInstaller };
