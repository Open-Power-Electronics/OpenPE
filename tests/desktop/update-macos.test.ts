import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

const require = createRequire(import.meta.url);
const { resolveMacUpdateInstaller } = require('../../electron/desktop-update-macos.cjs');

type Launch = { execPath: string; args: string[] };
const macBinary = path.join('Contents', 'MacOS', 'OpenPE');
const infoPlist = path.join('Contents', 'Info.plist');
const dmg = 'fixture DMG bytes';

async function writeBundle(bundle: string, version: string, bundleId: string, cpu: number) {
  await mkdir(path.join(bundle, 'Contents', 'MacOS'), { recursive: true });
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpu, 4);
  await writeFile(path.join(bundle, macBinary), header, { mode: 0o755 });
  await writeFile(
    path.join(bundle, infoPlist),
    JSON.stringify({
      CFBundleIdentifier: bundleId,
      CFBundleExecutable: 'OpenPE',
      CFBundlePackageType: 'APPL',
      CFBundleShortVersionString: version,
    }),
  );
}

async function fixture(
  t: TestContext,
  config: {
    version?: string;
    bundleId?: string;
    cpu?: number;
    signature?: boolean;
    wrongMount?: boolean;
  } = {},
) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'openpe-mac-update-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = path.join(root, 'My OpenPE.app');
  const execPath = path.join(bundle, macBinary);
  const file = path.join(root, 'OpenPE-1.2.1-arm64.dmg');
  await writeBundle(bundle, '1.2.0', 'ai.openpe.desktop', 0x0100000c);
  await writeFile(file, dmg);
  const launches: Launch[] = [];
  const calls: { tool: string; args: string[] }[] = [];
  let allowRestart = true;
  return {
    root,
    bundle,
    file,
    execPath,
    launches,
    calls,
    declineRestart: () => {
      allowRestart = false;
    },
    allowRestart: () => {
      allowRestart = true;
    },
    async version() {
      return JSON.parse(await readFile(path.join(bundle, infoPlist), 'utf8'))
        .CFBundleShortVersionString;
    },
    options: {
      execPath,
      installedVersion: '1.2.0',
      relaunch: async (launch: Launch) => {
        launches.push(launch);
        return allowRestart;
      },
      run: async (tool: string, args: string[], options: { input?: string } = {}) => {
        calls.push({ tool, args });
        switch (tool) {
          case 'hdiutil': {
            if (args[0] === 'detach') {
              await rm(path.join(args[1], 'OpenPE.app'), { recursive: true });
              return '';
            }
            assert.deepEqual(args.slice(0, 6), [
              'attach',
              '-readonly',
              '-nobrowse',
              '-noautoopen',
              '-plist',
              '-mountpoint',
            ]);
            assert.equal(args[7], file);
            const mount = args[6];
            if (!config.wrongMount)
              await writeBundle(
                path.join(mount, 'OpenPE.app'),
                config.version ?? '1.2.1',
                config.bundleId ?? 'ai.openpe.desktop',
                config.cpu ?? 0x0100000c,
              );
            return JSON.stringify({
              'system-entities': [{ 'mount-point': config.wrongMount ? root : mount }],
            });
          }
          case 'plutil':
            return options.input ?? readFile(args.at(-1)!, 'utf8');
          case 'ditto':
            await cp(args[0], args[1], { recursive: true });
            return '';
          case 'codesign':
            assert.deepEqual(args.slice(0, 4), [
              '--verify',
              '--deep',
              '--strict',
              '-R=identifier "ai.openpe.desktop"',
            ]);
            if (config.signature === false) throw new Error('Invalid signature');
            return '';
          default:
            assert.fail(`Unexpected native tool ${tool}`);
        }
      },
    },
  };
}

test('macOS DMG updates install at the existing app path and restore it if relaunch cannot be scheduled', async (t) => {
  const app = await fixture(t);
  const oldDataDir = process.env.OPENPE_DATA_DIR;
  process.env.OPENPE_DATA_DIR = path.join(app.root, 'OpenPE data');
  t.after(() => {
    if (oldDataDir === undefined) delete process.env.OPENPE_DATA_DIR;
    else process.env.OPENPE_DATA_DIR = oldDataDir;
  });
  const installer = await resolveMacUpdateInstaller(app.options);
  assert.equal(installer.retainsDownload, false);
  assert.equal(installer.assetName('1.2.1'), path.basename(app.file));
  assert.deepEqual(
    app.calls.map(({ tool }) => tool),
    ['plutil'],
  );
  app.declineRestart();
  await assert.rejects(
    installer.install(app.file, '1.2.1', { size: dmg.length }),
    /Could not schedule/,
  );
  assert.equal(await app.version(), '1.2.0');
  assert.deepEqual(
    (await readdir(app.root)).sort(),
    [path.basename(app.bundle), path.basename(app.file)].sort(),
  );

  app.allowRestart();
  await installer.install(app.file, '1.2.1', { size: dmg.length });
  assert.equal(await app.version(), '1.2.1');
  const launch = {
    execPath: '/usr/bin/open',
    args: ['-n', '--env', 'OPENPE_DATA_DIR', '-a', app.bundle, '--args', '--updated'],
  };
  assert.deepEqual(app.launches, [launch, launch]);
  assert.deepEqual(
    app.calls.map(({ tool }) => tool),
    [
      'plutil',
      'hdiutil',
      'plutil',
      'ditto',
      'plutil',
      'codesign',
      'hdiutil',
      'hdiutil',
      'plutil',
      'ditto',
      'plutil',
      'codesign',
      'hdiutil',
    ],
  );
  assert.deepEqual(
    (await readdir(app.root)).sort(),
    [path.basename(app.bundle), path.basename(app.file)].sort(),
  );
});

test('macOS DMG updates detach and preserve the old bundle after any invalid staged identity', async (t) => {
  for (const bad of [
    { version: '9.9.9' },
    { bundleId: 'other.desktop' },
    { cpu: 0x01000007 },
    { signature: false },
    { wrongMount: true },
  ]) {
    const app = await fixture(t, bad);
    const installer = await resolveMacUpdateInstaller(app.options);
    await assert.rejects(
      installer.install(app.file, '1.2.1', { size: dmg.length }),
      /disk image|signature/,
    );
    assert.deepEqual(app.launches, []);
    assert.equal(await app.version(), '1.2.0');
    assert.equal(
      app.calls.some(({ tool, args }) => tool === 'hdiutil' && args[0] === 'detach'),
      !bad.wrongMount,
    );
    assert.deepEqual(
      (await readdir(app.root)).sort(),
      [path.basename(app.bundle), path.basename(app.file)].sort(),
    );
  }
});

test('macOS DMG updates reject unexpected download size before mounting', async (t) => {
  const app = await fixture(t);
  const installer = await resolveMacUpdateInstaller(app.options);
  await assert.rejects(installer.install(app.file, '1.2.1', { size: -1 }), /disk image/);
  assert.equal(await app.version(), '1.2.0');
  assert.deepEqual(
    app.calls.map(({ tool }) => tool),
    ['plutil'],
  );
});
