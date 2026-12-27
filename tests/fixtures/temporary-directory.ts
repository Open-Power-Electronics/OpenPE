import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';

/** Register the exact directory before a fixture can fail. The test stops
 * its processes first. Windows can briefly retain handles after they exit. */
export async function temporaryDirectory(t: TestContext, label: string) {
  const directory = await mkdtemp(path.join(tmpdir(), `openpe-${label}-`));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return directory;
}
