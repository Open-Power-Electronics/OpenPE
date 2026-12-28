import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { resolveDebianUpdateInstaller } = require('../../electron/desktop-update-debian.cjs');

const executable = '/opt/OpenPE/openpe';
const helper = '/opt/OpenPE/resources/desktop-update-debian.sh';
const payload = 'Verified .deb bytes';
const input = { sha256: 'a'.repeat(64), size: Buffer.byteLength(payload) };
const currentVersion = '0.1.1';
const updateVersion = '0.1.2';
const staged = '/tmp/private/openpe_0.1.2_amd64.deb';

function fixture() {
  const launches: unknown[] = [];
  const invocations: string[][] = [];
  const state = {
    current: currentVersion,
    code: 0,
    owned: true,
    helperMode: 0o755,
    helperPath: helper,
    status: 'install ok installed',
    permitPreparation: true,
    permitRestart: true,
    cancelledLaunches: 0,
    reportedVersion: updateVersion,
    stagedMode: 0o600,
    reads: 0,
    closed: 0,
  };
  const actualDirs = ['/opt', '/opt/OpenPE', '/opt/OpenPE/resources'];
  const options = {
    execPath: executable,
    installedVersion: currentVersion,
    uid: 1000,
    filesystem: {
      async lstat(file: string) {
        return {
          uid: 0,
          mode: file === helper ? state.helperMode : 0o755,
          isDirectory: () => actualDirs.includes(file),
          isFile: () => !actualDirs.includes(file),
        };
      },
      async realpath(file: string) {
        return file === helper ? state.helperPath : file;
      },
      async open(file: string) {
        assert.equal(file, staged);
        return {
          async stat() {
            return { isFile: () => true, uid: 1000, mode: state.stagedMode, size: input.size };
          },
          createReadStream({ end }: { end: number }) {
            assert.equal(end, input.size);
            state.reads++;
            return Readable.from([payload]);
          },
          async close() {
            state.closed++;
          },
        };
      },
    },
    async runCommand(file: string, args: string[], { env }: { env: Record<string, string> }) {
      assert.equal(file, '/usr/bin/dpkg-query');
      assert.deepEqual(env, { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' });
      if (args[0] === '--search') {
        assert.deepEqual(args, ['--search', executable, helper]);
        return {
          stdout: `openpe: ${executable}\n${state.owned ? 'openpe' : 'foreign'}: ${helper}\n`,
        };
      }
      assert.deepEqual(args, [
        '--show',
        '--showformat=${Status}\t${Package}\t${Architecture}\t${Version}',
        'openpe:amd64',
      ]);
      return { stdout: `${state.status}\topenpe\tamd64\t${state.current}` };
    },
    startProcess(file: string, args: string[], processOptions: unknown) {
      invocations.push([file, ...args]);
      assert.deepEqual(processOptions, {
        cwd: '/',
        env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' },
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      const child = new EventEmitter();
      const chunks: Buffer[] = [];
      const stdin = new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(chunk);
          callback();
        },
        final(callback) {
          assert.equal(Buffer.concat(chunks).toString(), payload);
          if (!state.code) state.current = state.reportedVersion;
          callback();
          child.emit('close', state.code);
        },
      });
      if (state.code === 126 || state.code === 127) {
        queueMicrotask(() => {
          stdin.destroy(new Error('Mock closed authentication pipe'));
          child.emit('close', state.code);
        });
      }
      return Object.assign(child, { stdin });
    },
    async prepareRelaunch(options: unknown) {
      if (!state.permitPreparation) throw new Error('Could not prepare the OpenPE restart.');
      return {
        async arm() {
          launches.push(options);
          if (!state.permitRestart) throw new Error('Could not schedule the OpenPE restart.');
        },
        cancel() {
          state.cancelledLaunches++;
        },
      };
    },
  };
  return { options, launches, invocations, state };
}

test('Debian updater requires the exact root-owned dpkg installation and helper', async () => {
  const { options, state, invocations } = fixture();
  assert.equal(await resolveDebianUpdateInstaller({ ...options, execPath: '/tmp/openpe' }), null);
  assert.equal(await resolveDebianUpdateInstaller({ ...options, uid: 0 }), null);
  state.helperMode = 0o775;
  assert.equal(await resolveDebianUpdateInstaller(options), null);
  state.helperMode = 0o755;
  state.helperPath = '/tmp/helper';
  assert.equal(await resolveDebianUpdateInstaller(options), null);
  state.helperPath = helper;
  state.owned = false;
  assert.equal(await resolveDebianUpdateInstaller(options), null);
  state.owned = true;
  state.status = 'hold ok installed';
  assert.equal(await resolveDebianUpdateInstaller(options), null);
  assert.equal(invocations.length, 0);
});

test('Debian updater sends only the package stream through PolicyKit and relaunches after dpkg confirms', async () => {
  const { options, launches, invocations, state } = fixture();
  const installer = await resolveDebianUpdateInstaller(options);
  assert.equal(installer.retainsDownload, false);
  assert.equal(installer.assetName(updateVersion), 'openpe_0.1.2_amd64.deb');
  state.permitRestart = false;
  await assert.rejects(installer.install(staged, updateVersion, input), /Could not schedule/);
  state.permitRestart = true;
  await installer.install(staged, updateVersion, input);
  assert.deepEqual(invocations, [
    [
      '/usr/bin/pkexec',
      '--disable-internal-agent',
      helper,
      updateVersion,
      input.sha256,
      String(input.size),
    ],
  ]);
  assert.equal(state.reads, 1);
  assert.equal(state.closed, 1);
  assert.equal(state.cancelledLaunches, 1);
  assert.deepEqual(launches, [
    { execPath: executable, args: ['--updated'] },
    { execPath: executable, args: ['--updated'] },
  ]);
});

test('Debian authorization cancellation and unavailable agent leave the update retryable', async () => {
  const { options, launches, state } = fixture();
  const installer = await resolveDebianUpdateInstaller(options);
  state.code = 126;
  await assert.rejects(installer.install(staged, updateVersion, input), {
    code: 'OPENPE_DEBIAN_UPDATE_AUTH_CANCELLED',
  });
  state.code = 127;
  await assert.rejects(installer.install(staged, updateVersion, input), {
    code: 'OPENPE_DEBIAN_UPDATE_AUTH_UNAVAILABLE',
  });
  state.code = 100;
  await assert.rejects(installer.install(staged, updateVersion, input), {
    code: 'OPENPE_DEBIAN_UPDATE_FAILED',
  });
  state.code = 0;
  state.reportedVersion = currentVersion;
  await assert.rejects(
    installer.install(staged, updateVersion, input),
    /did not report the updated/,
  );
  assert.equal(state.closed, 4);
  assert.equal(state.cancelledLaunches, 4);
  assert.equal(launches.length, 0);
});

test('Debian updater rejects file or package identity changes before elevation', async () => {
  const { options, launches, invocations, state } = fixture();
  const installer = await resolveDebianUpdateInstaller(options);
  await assert.rejects(installer.install(staged, '0.1.2\n', input), /metadata changed/);
  state.permitPreparation = false;
  await assert.rejects(installer.install(staged, updateVersion, input), /Could not prepare/);
  state.permitPreparation = true;
  state.stagedMode = 0o644;
  await assert.rejects(installer.install(staged, updateVersion, input), /update changed/);
  state.stagedMode = 0o600;
  state.current = '0.1.3';
  await assert.rejects(installer.install(staged, updateVersion, input), /installation changed/);
  assert.equal(invocations.length, 0);
  assert.equal(launches.length, 0);
});

test(
  'Debian privileged update helper parses as POSIX shell',
  { skip: process.platform !== 'linux' },
  () => {
    const script = fileURLToPath(new URL('../../build/desktop-update-debian.sh', import.meta.url));
    execFileSync('/bin/sh', ['-n', script]);
  },
);
