// Opt-in browser verification. Use a fresh renderer and the real service
// for each project. No desktop process, recovery writes or solver execution.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import home from '../resources/example-catalog/home-manifest.json' with { type: 'json' };
import { openHomeExample } from './home-example-test-helpers.mjs';

const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      createRoot(document.getElementById('root')).render(<Workspace/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'esm',
  outdir: 'test-results/spice-panel-bundle',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});
const css = await Promise.all(
  ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'].map((file) =>
    readFile(file, 'utf8'),
  ),
);
const fixtures = new Map([
  ['/api/state', null],
  ['/api/appearance', null],
  ['/api/agents', []],
  ['/api/agent-settings', { followUpMode: 'queue' }],
  ['/api/models', { models: [], defaultModel: '' }],
]);

export async function checkSavedPanel(
  server,
  entry,
  document,
  models,
  config,
  signal,
  keepFullWaveforms,
  screenshot,
) {
  const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    headless: true,
  });
  const errors = [];
  let lookups = 0;
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(({ examples, references }) => {
      window.openpe = {
        connection: async () => ({ base: location.origin, token: 'isolated-browser' }),
        titleBarOverlay: false,
        listExamples: async () => ({
          entries: [...examples, ...references].map((item) => ({ ...item, section: item.root })),
          warnings: [],
        }),
        listRecent: async () => ({ initialized: false, entries: [], warnings: [] }),
        onRecentChanged: () => () => {},
        onCloseRequested: () => () => {},
        projectDirectory: async () => ({ entries: [], truncated: false }),
        writeWorkspaceRecovery: async () => {},
        setDirty: async () => {},
        releaseFile: async () => {},
      };
    }, home);
    await page.route('**/*', async (route) => {
      const request = route.request();
      const { origin, pathname } = new URL(request.url());
      if (origin !== 'http://localhost') return route.abort();
      if (pathname === '/')
        return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
      if (fixtures.has(pathname)) return route.fulfill({ json: fixtures.get(pathname) });
      if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(pathname)) {
        return route.fulfill({
          contentType: pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
          body: await readFile('public' + pathname),
        });
      }
      if (pathname === '/api/simulation/result') {
        lookups++;
        const body = request.postDataJSON();
        assert.equal(body.fileId, document.fileId);
        assert.equal(body.config, undefined, 'An unopened project must discover its saved timing.');
      } else if (!['/api/simulation/status', '/api/workbench-plugins'].includes(pathname)) {
        if (pathname.startsWith('/api/simulation/')) errors.push('Unexpected request ' + pathname);
        return route.fulfill({ status: 404, json: { error: 'No such fixture.' } });
      }
      const response = await fetch(server.base + pathname, {
        method: request.method(),
        headers: { 'X-OpenPE-Token': server.token, 'Content-Type': 'application/json' },
        body: request.postDataBuffer() ?? undefined,
      });
      if (!response.ok) errors.push(pathname + ' ' + response.status);
      return route.fulfill({
        status: response.status,
        contentType: 'application/json',
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await page.goto('http://localhost/');
    for (const content of css) await page.addStyleTag({ content });
    await page.evaluate(
      ({ document, key }) => {
        window.openpe.openDefaultExample = async (value) => {
          if (value !== key) throw new Error('Unexpected project key.');
          return document;
        };
      },
      { document, key: 'example:' + entry.id },
    );
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0].text });
    const button = (name) => page.getByRole('button', { name, exact: true });
    await openHomeExample(page, entry.title);
    await page.getByTestId('schematic-canvas').waitFor();
    assert.equal(lookups, 0);
    await button('SPICE').click();
    await page.getByText('Saved result loaded', { exact: true }).waitFor();
    assert.equal(
      await page.getByRole('checkbox', { name: 'Keep full waveforms' }).isChecked(),
      keepFullWaveforms,
    );
    const settings = page.getByRole('region', { name: 'Simulation settings' });
    const files = settings.locator('.simulation-project-models li');
    assert.deepEqual(
      await files.evaluateAll((items) => items.map((item) => [item.textContent, item.title])),
      models.map(({ file, sha256 }) => [file, 'SHA-256 ' + sha256]),
    );
    for (const [name, expected] of [
      ['Duration (ms)', config.stop * 1000],
      ['Max. time step (µs)', config.step * 1e6],
    ]) {
      const field = settings.getByRole('textbox', { name, exact: true });
      assert.ok(Math.abs(Number(await field.inputValue()) - expected) < 1e-10, name);
    }
    assert.equal(await settings.getByRole('alert').count(), 0);
    const dock = page.getByRole('region', { name: 'Simulation waveforms' });
    await dock.locator('.simulation-trace-heading strong').first().waitFor();
    assert.deepEqual(await dock.locator('.simulation-trace-heading strong').allTextContents(), [
      signal,
    ]);
    await page.waitForFunction(
      () => document.querySelector('.simulation-trace')?.getAttribute('d')?.length > 20,
    );
    assert.equal(await page.locator('.project-navigation .dirty-dot').count(), 0);
    // Fit the unedited drawing in the space remaining above the restored dock.
    const canvas = page.getByTestId('schematic-canvas');
    const before = await canvas.getAttribute('viewBox');
    await canvas.press('Space');
    await page.waitForFunction(
      (previous) =>
        document.querySelector('[data-testid="schematic-canvas"]').getAttribute('viewBox') !==
        previous,
      before,
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.screenshot({ path: screenshot });
    assert.equal(lookups, 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
