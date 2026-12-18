import assert from 'node:assert/strict';
import { appendFile, lstat, writeFile } from 'node:fs/promises';
import { EOL } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import lock from '../package-lock.json' with { type: 'json' };

// The workflow runs this check before npm ci. Keep it independent of installed modules.
export function releaseInstallers(version, target, host = `${process.platform}-${process.arch}`) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(version, pkg.version, 'Requested version must match package.json');
  assert.equal(lock.version, version, 'Update the root version in package-lock.json');
  assert.equal(
    lock.packages[''].version,
    version,
    'Update the package version in package-lock.json',
  );
  if (host === 'win32-x64' && target === 'windows-x64') return [`OpenPE-${version}-x64.exe`];
  if (host === 'darwin-arm64' && target === 'macos-arm64') return [`OpenPE-${version}-arm64.dmg`];
  if (host === 'linux-x64' && target === 'linux-x64')
    return [`OpenPE-${version}.AppImage`, `openpe_${version}_amd64.deb`];
  throw new Error(`Cannot build ${target} on ${host}.`);
}

export async function installerChecksums(directory, names) {
  const { sha256File } = await import('./solver-release.mjs');
  assert.ok((await lstat(directory)).isDirectory(), 'Expected a local release directory');
  const sums = [];
  for (const name of names) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    if (!info.isFile() || !info.size || info.size >= 2 ** 31)
      throw new Error(`Invalid release installer: ${name}`);
    const digest = await sha256File(file);
    assert.equal(digest?.size, info.size, `Installer size changed: ${name}`);
    sums.push(`${digest.sha256}  ${name}`);
  }
  return sums.join('\n') + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { EXPECTED_VERSION, ARTIFACT_PLATFORM, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const names = releaseInstallers(EXPECTED_VERSION, ARTIFACT_PLATFORM);
  if (process.argv[2] === '--check') {
    console.log(`OpenPE ${EXPECTED_VERSION} on ${ARTIFACT_PLATFORM}: ${names.join(', ')}`);
  } else if (process.argv[2] === '--checksums') {
    assert.ok(GITHUB_OUTPUT && GITHUB_STEP_SUMMARY, 'Expected a GitHub Actions step');
    const sums = await installerChecksums('release', names);
    await writeFile('release/SHA256SUMS', sums, { flag: 'wx' });
    // Upload the exact files we hashed in place, without a second copy of each installer.
    const files = [...names, 'SHA256SUMS'].map((name) => 'release/' + name);
    await appendFile(GITHUB_OUTPUT, ['files<<END', ...files, 'END', ''].join(EOL));
    await appendFile(
      GITHUB_STEP_SUMMARY,
      `### OpenPE ${EXPECTED_VERSION} · ${ARTIFACT_PLATFORM}\n\n\`\`\`text\n${sums}\`\`\`\n`,
    );
  } else {
    throw new Error('Usage: node scripts/release-artifacts.mjs --check | --checksums');
  }
}
