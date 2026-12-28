import { createTestOutput } from '../../test-support/output.mjs';
import assert from 'node:assert/strict';
import { lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Only the synthetic --test fixtures use this. Benchmark profiles and
// renderer snapshots are retained separately, including on failure.
export async function testDirectory(script) {
  const label = path.basename(fileURLToPath(script), '.mjs');
  const workspace = await realpath(fileURLToPath(new URL('../../../', import.meta.url)));
  const parent = await createTestOutput('test-results', workspace);
  assert.equal(await realpath(parent), parent);
  const root = await mkdtemp(path.join(parent, label + '-test-'));
  const created = await lstat(root, { bigint: true });

  async function check(directory) {
    assert.equal(await realpath(directory), directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.notEqual(entry.name.toLowerCase(), '.git');
      assert.ok(!entry.isSymbolicLink() && (entry.isFile() || entry.isDirectory()), file);
      if (entry.isDirectory()) await check(file);
      else assert.equal((await lstat(file)).nlink, 1, file);
    }
  }

  return {
    root,
    async remove() {
      const current = await lstat(root, { bigint: true });
      assert.ok(current.isDirectory() && current.dev === created.dev && current.ino === created.ino);
      await check(root);
      await rm(root, { recursive: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}
