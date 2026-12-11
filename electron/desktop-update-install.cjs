const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { assertCanonicalParent, samePath } = require('../server/host-path.cjs');

const installationChanged = 'The OpenPE installation changed or is no longer accessible.';
const copyNew = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE;

async function regularFile(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || !samePath(await fs.realpath(file), path.resolve(file))) return null;
    return stat;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function sameFile(a, b) {
  return b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

async function hasAppImageHeader(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const header = Buffer.alloc(20);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return (
      bytesRead === header.length &&
      header.subarray(0, 6).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1])) &&
      header.subarray(8, 11).equals(Buffer.from([0x41, 0x49, 2])) &&
      header.readUInt16LE(18) === 62
    );
  } finally {
    await handle.close();
  }
}

function scheduleRelaunch(relaunch, options) {
  // Electron 45 reports whether its quit-waiting helper started.
  if (relaunch(options) === false) throw new Error('Could not schedule the OpenPE restart.');
}

async function resolveNsisInstaller(execPath, relaunch) {
  if (typeof execPath !== 'string' || path.basename(execPath).toLowerCase() !== 'openpe.exe')
    return null;
  const uninstaller = path.join(path.dirname(execPath), 'Uninstall OpenPE.exe');
  const [executable, marker] = await Promise.all([regularFile(execPath), regularFile(uninstaller)]);
  if (!executable || !marker) return null;
  return {
    retainsDownload: true,
    assetName: (version) => `OpenPE-${version}-x64.exe`,
    markerName: (version) => `OpenPE-${version}-x64.update.json`,
    async install(file) {
      const [current, currentMarker, download] = await Promise.all([
        regularFile(execPath),
        regularFile(uninstaller),
        regularFile(file),
      ]);
      if (
        !sameFile(executable, current) ||
        !sameFile(marker, currentMarker) ||
        !download ||
        sameFile(executable, download) ||
        sameFile(marker, download)
      )
        throw new Error(installationChanged);
      scheduleRelaunch(relaunch, { execPath: file, args: ['/S', '--updated', '--force-run'] });
    },
  };
}

function appImageRelaunch(image, appDir, extracted) {
  const unset = [
    'APPDIR',
    'APPIMAGE',
    'ARGV0',
    'OWD',
    'TARGET_APPIMAGE',
    'APPIMAGE_EXIT_AFTER_INSTALL',
  ];
  const assignments = [];
  for (const name of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    const value = process.env[name];
    if (!value) continue;
    const portable = value
      .split(path.delimiter)
      .filter((entry) => entry && entry !== appDir && !entry.startsWith(appDir + path.sep));
    if (portable.length) assignments.push(`${name}=${portable.join(path.delimiter)}`);
    else unset.push(name);
  }
  return {
    execPath: '/usr/bin/env',
    args: [
      ...unset.flatMap((name) => ['-u', name]),
      '--',
      ...assignments,
      image,
      ...(extracted ? ['--appimage-extract-and-run'] : []),
      '--updated',
    ],
  };
}

async function replaceAppImage({ file, image, parent, original, relaunch, launch, onRollback }) {
  await assertCanonicalParent(parent, parent, installationChanged);
  if (!sameFile(original, await regularFile(image)) || !(await regularFile(file)))
    throw new Error(installationChanged);
  // A same-volume private stage keeps the image atomically replaceable and retains a rollback.
  const stage = await fs.mkdtemp(path.join(parent, '.openpe-update-'));
  const next = path.join(stage, 'next');
  const backup = path.join(stage, 'previous');
  let preserveBackup = false;
  try {
    await fs.copyFile(file, next, copyNew);
    if (!(await hasAppImageHeader(next)))
      throw new Error('The download is not an OpenPE AppImage.');
    await fs.chmod(next, original.mode & 0o777);
    await fs.link(image, backup).catch(async () => {
      // Some volumes do not support hard links.
      await fs.copyFile(image, backup, copyNew);
    });
    await assertCanonicalParent(parent, parent, installationChanged);
    if (!sameFile(original, await regularFile(image))) throw new Error(installationChanged);
    await fs.rename(next, image);
    try {
      scheduleRelaunch(relaunch, launch);
    } catch (error) {
      preserveBackup = true;
      await fs.rename(backup, image);
      preserveBackup = false;
      onRollback(await regularFile(image));
      throw error;
    }
  } finally {
    await fs.unlink(next).catch(() => {});
    if (!preserveBackup) await fs.unlink(backup).catch(() => {});
    await fs.rmdir(stage).catch(() => {});
  }
}

async function resolveAppImageInstaller({ execPath, appImage, appDir, relaunch }) {
  if (typeof appDir !== 'string' || !path.isAbsolute(appDir)) return null;
  const runtime = path.basename(appDir);
  const extracted = runtime.startsWith('appimage_extracted_');
  if (!extracted && !runtime.startsWith('.mount_')) return null;
  if (execPath !== path.join(appDir, 'openpe') || !(await regularFile(execPath))) return null;
  let original = await regularFile(appImage);
  if (!original || original.uid !== process.getuid?.() || !(original.mode & 0o100)) return null;
  if (!(await hasAppImageHeader(appImage))) return null;
  const parent = path.dirname(appImage);
  await fs.access(parent, constants.W_OK | constants.X_OK);
  const launch = appImageRelaunch(appImage, appDir, extracted);
  await fs.access(launch.execPath, constants.X_OK);
  return {
    retainsDownload: false,
    assetName: (version) => `OpenPE-${version}.AppImage`,
    install: (file) =>
      replaceAppImage({
        file,
        image: appImage,
        parent,
        original,
        relaunch,
        launch,
        onRollback: (restored) => {
          if (restored) original = restored;
        },
      }),
  };
}

async function resolveUpdateInstaller(options) {
  const { platform, arch, execPath, relaunch } = options;
  if (typeof relaunch !== 'function') return null;
  try {
    if (platform === 'darwin' && arch === 'arm64') {
      const { resolveMacUpdateInstaller } = require('./desktop-update-macos.cjs');
      const { relaunchPosix } = require('./desktop-update-relaunch.cjs');
      return await resolveMacUpdateInstaller({ ...options, relaunch: relaunchPosix });
    }
    if (arch !== 'x64') return null;
    if (platform === 'win32') return await resolveNsisInstaller(execPath, relaunch);
    if (platform === 'linux') {
      if (options.appImage || options.appDir) return await resolveAppImageInstaller(options);
      const { resolveDebianUpdateInstaller } = require('./desktop-update-debian.cjs');
      const { preparePosixRelaunch } = require('./desktop-update-relaunch.cjs');
      return await resolveDebianUpdateInstaller({
        ...options,
        prepareRelaunch: preparePosixRelaunch,
      });
    }
  } catch {
    // Portable, unpacked and inaccessible installations have no in-app update action.
  }
  return null;
}

module.exports = { resolveUpdateInstaller };
