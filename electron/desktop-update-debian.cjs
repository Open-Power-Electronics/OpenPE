const { execFile, spawn } = require('node:child_process');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');

const executable = '/opt/OpenPE/openpe';
const helper = '/opt/OpenPE/resources/desktop-update-debian.sh';
const pkexec = '/usr/bin/pkexec';
const dpkgQuery = '/usr/bin/dpkg-query';
const launch = Object.freeze({ execPath: executable, args: Object.freeze(['--updated']) });
const statusFormat = '${Status}\t${Package}\t${Architecture}\t${Version}';
const executionEnv = Object.freeze({ PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' });
const maxPackageBytes = 2 * 1024 * 1024 * 1024 - 1;
const unavailable = 'The OpenPE Debian installation changed or is no longer accessible.';
const run = promisify(execFile);

function isVersion(version) {
  return (
    typeof version === 'string' &&
    version.length <= 50 &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)?.[0] === version
  );
}

function updateFailure(code, message) {
  return Object.assign(new Error(message), { code });
}

async function installationVersion(runCommand) {
  const { stdout } = await runCommand(
    dpkgQuery,
    ['--show', `--showformat=${statusFormat}`, 'openpe:amd64'],
    { encoding: 'utf8', timeout: 8000, maxBuffer: 4096, env: executionEnv },
  );
  const [status, name, arch, version, extra] = stdout.split('\t');
  if (
    status !== 'install ok installed' ||
    name !== 'openpe' ||
    arch !== 'amd64' ||
    !isVersion(version) ||
    extra !== undefined
  )
    return null;
  return version;
}

async function checkDebianInstallation(filesystem, runCommand) {
  const directories = ['/opt', '/opt/OpenPE', '/opt/OpenPE/resources'];
  const files = [executable, helper, pkexec, dpkgQuery];
  for (const file of [...directories, ...files]) {
    const info = await filesystem.lstat(file);
    if (
      info.uid !== 0 ||
      info.mode & 0o022 ||
      (await filesystem.realpath(file)) !== file ||
      (directories.includes(file) ? !info.isDirectory() : !info.isFile() || !(info.mode & 0o111))
    )
      throw new Error(unavailable);
  }
  const { stdout } = await runCommand(dpkgQuery, ['--search', executable, helper], {
    encoding: 'utf8',
    timeout: 8000,
    maxBuffer: 4096,
    env: executionEnv,
  });
  const parts = stdout.trimEnd().split('\n');
  if (
    parts.length !== 2 ||
    !parts.includes(`openpe: ${executable}`) ||
    !parts.includes(`openpe: ${helper}`)
  )
    throw new Error(unavailable);
}

async function runInstaller(startProcess, file, version, hash, size) {
  const child = startProcess(
    pkexec,
    ['--disable-internal-agent', helper, version, hash, String(size)],
    { cwd: '/', env: executionEnv, stdio: ['pipe', 'ignore', 'ignore'] },
  );
  const processExit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  // The root helper also verifies the exact size and hash after copying stdin.
  // Wait for apt after sending the payload so quit cannot interrupt the package transaction.
  const payload = pipeline(
    file.createReadStream({ autoClose: false, end: size }),
    child.stdin,
  ).then(
    () => true,
    () => false,
  );
  const [code, sent] = await Promise.all([processExit, payload]);
  if (code === 126)
    throw updateFailure(
      'OPENPE_DEBIAN_UPDATE_AUTH_CANCELLED',
      'Installation authorization was cancelled. The update is ready to retry.',
    );
  if (code === 127)
    throw updateFailure(
      'OPENPE_DEBIAN_UPDATE_AUTH_UNAVAILABLE',
      'Approve the update with your Debian desktop authorization agent and try again.',
    );
  if (code !== 0 || !sent)
    throw updateFailure(
      'OPENPE_DEBIAN_UPDATE_FAILED',
      'Debian could not install the update. Check the package manager and try again.',
    );
}

async function resolveDebianUpdateInstaller({
  execPath,
  prepareRelaunch,
  installedVersion,
  filesystem = fs,
  runCommand = run,
  startProcess = spawn,
  uid = process.getuid?.(),
}) {
  if (
    execPath !== executable ||
    typeof prepareRelaunch !== 'function' ||
    !isVersion(installedVersion) ||
    !uid
  )
    return null;
  try {
    await checkDebianInstallation(filesystem, runCommand);
    if ((await installationVersion(runCommand)) !== installedVersion) return null;
  } catch {
    return null;
  }
  return {
    retainsDownload: false,
    assetName: (version) => `openpe_${version}_amd64.deb`,
    async install(file, version, { sha256, size, signal } = {}) {
      if (
        !isVersion(version) ||
        typeof sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(sha256) ||
        sha256.length !== 64 ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > maxPackageBytes
      )
        throw new Error('The verified Debian update metadata changed.');
      signal?.throwIfAborted();
      await checkDebianInstallation(filesystem, runCommand);
      const current = await installationVersion(runCommand);
      if (current !== version && current !== installedVersion) throw new Error(unavailable);
      let restart;
      try {
        if (current === version) {
          // A declined restart can be retried without running apt again.
          restart = await prepareRelaunch(launch);
          signal?.throwIfAborted();
        } else {
          const payload = await filesystem.open(
            file,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          try {
            const info = await payload.stat();
            if (!info.isFile() || info.uid !== uid || info.mode & 0o077 || info.size !== size)
              throw new Error('The verified Debian update changed.');
            restart = await prepareRelaunch(launch);
            signal?.throwIfAborted();
            await runInstaller(startProcess, payload, version, sha256, size);
          } finally {
            await payload.close();
          }
          if ((await installationVersion(runCommand)) !== version)
            throw updateFailure(
              'OPENPE_DEBIAN_UPDATE_FAILED',
              'Debian did not report the updated OpenPE version.',
            );
        }
        await restart.arm();
      } catch (error) {
        restart?.cancel();
        throw error;
      }
    },
  };
}

module.exports = { resolveDebianUpdateInstaller };
