import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveUpdateInstaller } = require('../../electron/desktop-update-install.cjs');

type Launch = { execPath: string; args: string[] };

async function directory(t: TestContext) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'openpe-update-install-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('NSIS installation schedules its verified installer after quit using fixed flags', async (t) => {
  const root = await directory(t);
  const execPath = path.join(root, 'OpenPE.exe');
  const marker = path.join(root, 'Uninstall OpenPE.exe');
  const update = path.join(root, 'OpenPE-1.2.3-x64.exe');
  const launches: Launch[] = [];
  const options = {
    platform: 'win32',
    arch: 'x64',
    execPath,
    relaunch: (launch: Launch) => void launches.push(launch),
  };
  await writeFile(execPath, 'currently running');
  await writeFile(update, 'verified NSIS payload');
  assert.equal(await resolveUpdateInstaller(options), null, 'An unpacked build has no marker.');
  await writeFile(marker, 'installed marker');
  const installer = await resolveUpdateInstaller(options);
  assert.ok(installer.retainsDownload);
  assert.equal(installer.assetName('1.2.3'), path.basename(update));
  await assert.rejects(installer.install(execPath), /installation changed/);
  await installer.install(update);
  assert.deepEqual(launches, [{ execPath: update, args: ['/S', '--updated', '--force-run'] }]);
  assert.equal(await readFile(update, 'utf8'), 'verified NSIS payload');
  await rm(marker);
  await assert.rejects(installer.install(update), /installation changed/);
  assert.equal(launches.length, 1);
});

test('native update installation gates unsupported platform and format tuples', async () => {
  for (const [platform, arch] of [
    ['darwin', 'arm64'],
    ['win32', 'arm64'],
    ['linux', 'arm64'],
    ['linux', 'x64'],
  ]) {
    const installer = await resolveUpdateInstaller({
      platform,
      arch,
      execPath: path.join(tmpdir(), 'OpenPE'),
      relaunch: () => assert.fail('An unsupported package cannot relaunch.'),
    });
    assert.equal(installer, null);
  }
});

function appImage(payload: string) {
  const elf = Buffer.alloc(20);
  elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
  elf.set([0x41, 0x49, 2], 8);
  elf.writeUInt16LE(62, 18);
  return Buffer.concat([elf, Buffer.from(payload)]);
}

test(
  'AppImage install preserves its location and rolls back a rejected relaunch',
  {
    skip: process.platform !== 'linux',
  },
  async (t) => {
    const root = await directory(t);
    const appDir = path.join(root, 'appimage_extracted_1234');
    const execPath = path.join(appDir, 'openpe');
    const image = path.join(root, 'My OpenPE.AppImage');
    const update = path.join(root, 'OpenPE-1.2.3.AppImage');
    await mkdir(appDir);
    await writeFile(execPath, 'extracted application');
    const old = appImage('old');
    const next = appImage('verified update');
    await writeFile(image, old, { mode: 0o751 });
    await writeFile(update, next);
    const launches: Launch[] = [];
    let permitRestart = false;
    const installer = await resolveUpdateInstaller({
      platform: 'linux',
      arch: 'x64',
      execPath,
      appImage: image,
      appDir,
      relaunch: (launch: Launch) => {
        launches.push(launch);
        return permitRestart;
      },
    });
    assert.equal(installer.retainsDownload, false);
    assert.equal(installer.assetName('1.2.3'), path.basename(update));
    await assert.rejects(installer.install(update), /Could not schedule/);
    assert.deepEqual(await readFile(image), old);
    assert.equal((await stat(image)).mode & 0o777, 0o751);
    permitRestart = true;
    await installer.install(update);
    assert.deepEqual(await readFile(image), next);
    assert.equal((await stat(image)).mode & 0o777, 0o751);
    assert.equal(launches.length, 2);
    assert.equal(launches[1].execPath, '/usr/bin/env');
    assert.deepEqual(launches[1].args.slice(-3), [image, '--appimage-extract-and-run', '--updated']);
    assert.deepEqual(
      (await readdir(root)).sort(),
      [path.basename(image), path.basename(update), path.basename(appDir)].sort(),
    );
  },
);
