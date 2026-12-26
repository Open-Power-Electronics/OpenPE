import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { version } from '../package.json';
import { installerChecksums, releaseInstallers } from '../scripts/release-artifacts.mjs';

const targets = [
  ['windows-x64', 'win32-x64', [`OpenPE-${version}-x64.exe`]],
  ['macos-arm64', 'darwin-arm64', [`OpenPE-${version}-arm64.dmg`]],
  ['linux-x64', 'linux-x64', [`OpenPE-${version}.AppImage`, `openpe_${version}_amd64.deb`]],
] as const;

test('the shared build rejects a wrong release version before selecting a platform', () => {
  const check = (expected: string) =>
    execFileSync(
      process.execPath,
      [path.resolve('scripts/release-artifacts.mjs'), '--check-version'],
      {
        env: { ...process.env, EXPECTED_VERSION: expected, ARTIFACT_PLATFORM: '' },
        windowsHide: true,
        encoding: 'utf8',
        stdio: 'pipe',
      },
    );
  assert.ok(check(version).includes(version));
  assert.throws(() => check('0.0.0'), /package\.json/);
});

test('release builds require the requested version and the matching runner', () => {
  for (const [platform, host, names] of targets) {
    assert.deepEqual(releaseInstallers(version, platform, host), names);
    assert.throws(() => releaseInstallers('0.0.0', platform, host), /package.json/);
    assert.throws(() => releaseInstallers('v' + version, platform, host));
    assert.throws(() => releaseInstallers(version, platform, 'linux-arm64'));
  }
  assert.throws(() => releaseInstallers(version, 'windows-x64', 'darwin-arm64'));
});

test('the release step lists only the checked installers and their exact SHA-256 file', async (t) => {
  const target = targets.find(([, host]) => host === `${process.platform}-${process.arch}`);
  assert.ok(target, 'Release check requires a supported build host');
  const [platform, , names] = target;
  const parent = path.resolve('test-results');
  await mkdir(parent, { recursive: true });
  const cwd = await mkdtemp(path.join(parent, 'release-'));
  t.after(async () => {
    assert.equal(path.dirname(await realpath(cwd)), await realpath(parent));
    assert.ok((await lstat(cwd)).isDirectory());
    await rm(cwd, { recursive: true });
  });
  const release = path.join(cwd, 'release');
  await mkdir(release);
  await writeFile(path.join(release, 'unrelated.exe'), 'old installer');
  await assert.rejects(installerChecksums(release, [...names]), { code: 'ENOENT' });
  await writeFile(path.join(release, names[0]), '');
  await assert.rejects(installerChecksums(release, [...names]), /Invalid release installer/);

  const sums = [];
  for (const name of names) {
    const bytes = Buffer.from('fixture ' + name);
    await writeFile(path.join(release, name), bytes);
    sums.push(`${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);
  }
  const output = path.join(cwd, 'output');
  const summary = path.join(cwd, 'summary');
  execFileSync(process.execPath, [path.resolve('scripts/release-artifacts.mjs'), '--checksums'], {
    cwd,
    env: {
      ...process.env,
      EXPECTED_VERSION: version,
      ARTIFACT_PLATFORM: platform,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
    },
    windowsHide: true,
  });
  assert.equal(await readFile(path.join(release, 'SHA256SUMS'), 'utf8'), sums.join(''));
  assert.ok((await readFile(summary, 'utf8')).includes(sums.join('')));
  assert.deepEqual((await readFile(output, 'utf8')).trimEnd().split(/\r?\n/), [
    'files<<END',
    ...names.map((name) => 'release/' + name),
    'release/SHA256SUMS',
    'END',
  ]);
});
