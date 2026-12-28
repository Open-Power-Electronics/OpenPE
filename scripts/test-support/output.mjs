import { lstat, mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../', import.meta.url));

function scriptName(scriptUrl) {
  return path.relative(scripts, fileURLToPath(scriptUrl)).split(path.sep).join('/');
}

// Preserve portable report paths by default. Private fixtures can anchor
// the same output layout at an explicit workspace root.
export async function createTestOutput(relative, root = '') {
  if (!/^test-results(?:\/[a-z0-9-]+)*$/.test(relative) || (root && !path.isAbsolute(root)))
    throw new Error('Expected a directory under test-results.');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    try {
      await mkdir(current);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const entry = await lstat(current);
      if (!entry.isDirectory() || entry.isSymbolicLink())
        throw new Error('Expected an unlinked test output directory at ' + current + '.');
    }
  }
  return root ? current : relative;
}

export async function createCheckOutput(scriptUrl, root) {
  const relative = scriptName(scriptUrl);
  if (!/^(?:ui\/(?!support\/)[a-z0-9-]+|benchmarks)\/[a-z0-9-]+\.mjs$/.test(relative))
    throw new Error('Expected a UI or benchmark entry point.');
  return createTestOutput('test-results/' + relative.slice(0, -4), root);
}

// Each desktop run owns its screenshots, native fixtures and app profile.
export async function desktopTestDirectory(scriptUrl) {
  const relative = scriptName(scriptUrl);
  if (!/^e2e\/[a-z0-9-]+\.mjs$/.test(relative))
    throw new Error('Expected a desktop end-to-end entry point.');
  const check = path.basename(relative, '.mjs');
  const parent = await createTestOutput('test-results/e2e');
  const directory = await mkdtemp(path.resolve(parent, check + '-'));
  console.log('Desktop check output:', directory);
  return directory;
}
