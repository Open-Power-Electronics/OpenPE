import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const helper = require.resolve('../../electron/desktop-update-relaunch.cjs');

test(
  'POSIX restart waits for the approved parent process to exit and ignores cancellation',
  { skip: process.platform === 'win32', timeout: 5000 },
  async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'openpe-relaunch-'));
    const marker = path.join(directory, 'restarted');
    t.after(async () => {
      await unlink(marker).catch(() => {});
      await rmdir(directory);
    });
    const target = ['-e', 'require("node:fs").writeFileSync(process.argv[1], "restarted")', marker];
    for (const action of ['cancel', 'arm']) {
      const script = `
        const { preparePosixRelaunch } = require(${JSON.stringify(helper)});
        void (async () => {
          const pending = await preparePosixRelaunch(${JSON.stringify({ execPath: process.execPath, args: target })});
          await pending[process.argv[1]]();
          process.stdin.resume();
          console.log('ready');
        })().catch((error) => { console.error(error); process.exitCode = 1; });
      `;
      const parent = spawn(process.execPath, ['-e', script, action], {
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      t.after(() => {
        if (parent.exitCode === null && parent.signalCode === null) parent.kill();
      });
      const stopped = once(parent, 'close');
      assert.match(String((await once(parent.stdout, 'data'))[0]), /ready/);
      await assert.rejects(readFile(marker), { code: 'ENOENT' });
      parent.stdin.end();
      assert.deepEqual(await stopped, [0, null]);
    }
    for (let attempts = 0; attempts < 100; attempts++) {
      const result = await readFile(marker, 'utf8').catch(() => null);
      if (result !== null) {
        assert.equal(result, 'restarted');
        return;
      }
      await setTimeout(20);
    }
    assert.fail('The approved update did not relaunch after its parent exited.');
  },
);
