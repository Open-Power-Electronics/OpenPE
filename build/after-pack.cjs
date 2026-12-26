const { chmod, lstat, readdir } = require('node:fs/promises');
const path = require('node:path');

module.exports = async function afterPack(context) {
  const { packExamples } = await import('../scripts/pack-examples.mjs');
  const { packSolverSources } = await import('../scripts/pack-solver-sources.mjs');
  const resources = context.packager.getResourcesDir(context.appOutDir);
  const files = await packExamples(resources);
  console.log(`Verified ${files} installed native example and support files.`);
  const { count, saved, reused } = await packSolverSources(resources);
  console.log(`Verified ${count} solver source archives (${saved} bytes saved, ${reused} reused).`);
  await setPackagePermissions(context);
};

// Debian/AppImage resources are owned by root after installation or mounting.
// A checkout's restrictive umask must not make the installed app unreadable.
async function setPackagePermissions({ electronPlatformName, appOutDir }) {
  if (electronPlatformName !== 'linux') return;
  // Targets create .desktop files after this hook; they must also be readable
  // when installed as root, independently of the invoking shell's umask.
  process.umask(0o022);
  const debianUpdater = path.join(appOutDir, 'resources', 'desktop-update-debian.sh');
  const visit = async (file) => {
    const info = await lstat(file);
    if (info.isDirectory()) {
      await chmod(file, 0o755);
      for (const name of await readdir(file)) await visit(path.join(file, name));
    } else if (info.isFile()) {
      await chmod(file, file === debianUpdater || info.mode & 0o111 ? 0o755 : 0o644);
    } else {
      throw new Error(`Linux package contains a link or special file: ${file}.`);
    }
  };
  await visit(appOutDir);
}

module.exports.setPackagePermissions = setPackagePermissions;
