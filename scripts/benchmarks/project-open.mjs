import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { desktopTestPage, launchDesktopTest } from '../test-support/electron-launch.mjs';
import { createCheckOutput } from '../test-support/output.mjs';

// Each sample starts a new renderer, service and profile. The native picker
// selects a private copy. Never initialize history in a bundled project here.
const [board = 'emc-flyback', samples = '3', pause = '0', first = 'Assembly'] =
  process.argv.slice(2);
assert.ok(['emc-flyback', 'boost-pfc'].includes(board));
assert.match(samples, /^[1-9]$/);
assert.match(pause, /^\d{1,5}$/);
assert.ok(['Assembly', 'Layout', 'Source'].includes(first));
const modes = { Assembly: '3d', Layout: 'layout', Source: 'source', Schematic: 'canvas' };
const order = [first, ...Object.keys(modes).filter((name) => name !== first)];
const directory = await mkdtemp(path.resolve(await createCheckOutput(import.meta.url), 'run-'));
console.log('Project opening measurements in', directory);
const report = {
  board,
  order,
  pauseMs: Number(pause),
  platform: process.platform,
  arch: process.arch,
  samples: [],
};
const excluded = new Set(['.history', '.git', '.cache', 'schematic-spice']);

async function digest(dir) {
  const hash = createHash('sha256');
  for (const name of (await readdir(dir, { recursive: true })).sort()) {
    const file = path.join(dir, name);
    const stat = await lstat(file);
    if (!stat.isFile()) continue;
    hash.update(JSON.stringify([name, stat.size])).update(await readFile(file));
  }
  return hash.digest('hex');
}

async function measure(page, button, mode) {
  await page.evaluate(() => {
    window.openpeClick = undefined;
    document.addEventListener(
      'click',
      (event) => {
        if (event.isTrusted) window.openpeClick = performance.now();
      },
      { capture: true, once: true },
    );
  });
  await page.getByRole('button', { name: button, exact: true }).click();
  return page.evaluate(async (mode) => {
    const start = window.openpeClick;
    if (!start) throw new Error('Missing trusted button click.');
    const elapsed = () => Math.round((performance.now() - start) * 10) / 10;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const selectors = {
      canvas: '[data-testid="schematic-canvas"]',
      layout: '[data-testid="layout-canvas"]',
      '3d': '.pcb-model-canvas[data-viewport-backend="webgpu"] canvas',
      source: '.cm-editor',
    };
    const ready = () => {
      const surface = document.querySelector(
        '.editor[data-editor-view="' + mode + '"] .file-editor-surface[data-active]:not([hidden])',
      );
      return (
        surface &&
        !surface.inert &&
        surface.querySelector(selectors[mode]) &&
        !document.querySelector('[data-editor-mode-loading],[data-project-opening]')
      );
    };
    while (!ready()) {
      if (elapsed() > 30000) throw new Error('Editor did not become usable: ' + mode);
      await frame();
    }
    await frame();
    await frame();
    const usable = elapsed();
    if (mode !== '3d') return { start, usable };
    const host = document.querySelector('.pcb-model-canvas');
    while (host.dataset.modelImport !== 'ready' || document.querySelector('.pcb-model-status')) {
      if (elapsed() > 90000 || host.dataset.modelImport?.endsWith('-error'))
        throw new Error('Assembly imports did not settle: ' + host.dataset.modelImport);
      await frame();
    }
    return { start, usable, models: elapsed(), instances: Number(host.dataset.modelInstances) };
  }, mode);
}

for (let sample = 1; sample <= Number(samples); sample++) {
  const parent = path.join(directory, String(sample));
  const design = path.join(parent, 'design');
  const profile = path.join(parent, 'profile');
  await mkdir(profile, { recursive: true });
  await cp(path.resolve('examples', board), design, {
    recursive: true,
    filter: async (file) => {
      if (excluded.has(path.basename(file))) return false;
      assert.ok(!(await lstat(file)).isSymbolicLink(), 'Expected an unlinked example.');
      return true;
    },
  });
  const original = await digest(design);
  const app = await launchDesktopTest(profile);
  const errors = [];
  try {
    const page = await desktopTestPage(app);
    page.setDefaultTimeout(30000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.getByRole('region', { name: 'Welcome to OpenPE', exact: true }).waitFor();
    await app.evaluate(
      ({ dialog, BrowserWindow }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        BrowserWindow.getAllWindows()[0].setContentSize(1480, 920);
      },
      path.join(design, board + '.kicad_pro'),
    );
    await page.waitForTimeout(300);
    const open = await measure(page, 'Open project', 'canvas');
    if (report.pauseMs) await page.waitForTimeout(report.pauseMs);
    const result = { open: open.usable };
    for (const visit of ['first', 'repeat']) {
      for (const name of order) {
        const mode = modes[name];
        const { start, usable, models, instances } = await measure(page, name, mode);
        result[visit + name] = usable;
        const click = start - open.start;
        if (visit === 'first') result['openTo' + name] = Math.round(click + usable);
        if (mode === '3d') {
          assert.ok(instances > 0);
          result[visit + 'Models'] = models;
          result[visit + 'Instances'] = instances;
          if (visit === 'first') {
            result.assemblyClick = Math.round(click);
            result.openToModels = Math.round(click + models);
          }
        }
        await page.waitForTimeout(120);
      }
    }
    assert.equal(result.firstInstances, result.repeatInstances);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('.dirty-dot').count(), 0);
    report.samples.push(result);
    console.log(JSON.stringify(result));
  } finally {
    await app.close();
  }
  assert.equal(await digest(design), original, 'Viewing editors changed project files.');
  await writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
