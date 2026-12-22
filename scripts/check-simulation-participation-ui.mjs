import assert from 'node:assert/strict';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readNativeProject } from './source-editor-test-helpers.mjs';

// Real workspace with isolated, bundled-library fixtures; no Electron or provider.
const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import Workspace from './components/DesktopWorkspace';
      import {createProject,serializeProject} from './lib/project';
      import {emptyCircuit, createPart, libraries} from './lib/circuit';
      import {createLibraryPart} from './lib/library';
      import {defaultAgentPreferences} from './lib/workspace-state';
      window.fixturePreferences = defaultAgentPreferences;
      const schematic = emptyCircuit();
      schematic.parts.push(createPart(schematic, 'GND', 0, 0));
      const voltageLibrary = libraries['Simulation_SPICE:VDC'];
      schematic.libraries['Simulation_SPICE:VDC'] = structuredClone(voltageLibrary);
      schematic.parts.push(createLibraryPart(schematic, voltageLibrary, 25.4, 0));
      for (const [index, reference] of ['C10', 'R10', 'C2', 'R2', 'C1'].entries()) {
        const part = createPart(schematic, reference.startsWith('C') ? 'C' : 'R', (index + 2) * 12.7, 12.7);
        part.ref = reference;
        schematic.parts.push(part);
      }
      window.fixtureSource = serializeProject(createProject(schematic));
      createRoot(document.getElementById('root')).render(<Workspace/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/simulation-participation-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const symbols = JSON.parse(await readFile('lib/kicad-starter-symbols.json', 'utf8'));
const entries = ['Connector_Generic:Conn_01x01', 'Device:R'].map((id) => ({
  id,
  library: id.split(':')[0],
  name: id.split(':')[1],
  description: '',
  keywords: '',
}));
await mkdir('test-results', { recursive: true });
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = {
      writeWorkspaceRecovery: async (content) => {
        await fetch('http://localhost/api/state', {
          method: content === null ? 'DELETE' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: content ?? undefined,
        });
      },
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      titleBarOverlay: false,
      newFile: async () => crypto.randomUUID(),
      releaseFile: async () => {},
      projectDirectory: async () => ({ entries: [], truncated: false }),
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      if (route.request().method() !== 'GET') return route.fulfill({ json: null });
      const source = await page.evaluate(() => window.fixtureSource);
      const id = crypto.randomUUID(),
        session = crypto.randomUUID();
      return route.fulfill({
        json: {
          version: 2,
          documents: [
            {
              id,
              source,
              dirty: false,
              sourceDraft: null,
              filename: 'participation.kicad_pro',
              sessions: [{ id: session, messages: [], draft: '' }],
              activeSessionId: session,
            },
          ],
          activeDocumentId: id,
          ...(await page.evaluate(() => window.fixturePreferences)),
        },
      });
    }
    if (url.pathname === '/api/libraries/symbols') {
      const id = url.searchParams.get('id');
      if (id)
        return route.fulfill({
          json: {
            ...entries.find((e) => e.id === id),
            symbol: symbols[id],
            units: 1,
            footprint: '',
          },
        });
      const query = (url.searchParams.get('q') || '').toLowerCase();
      const matches = entries.filter((e) => e.id.toLowerCase().includes(query));
      return route.fulfill({
        json: { entries: matches, total: matches.length, libraries: entries.map((e) => e.library) },
      });
    }
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: bundledWorkbenchCatalog() });
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: null });
    if (url.pathname === '/api/agents') return route.fulfill({ json: [] });
    if (url.pathname === '/api/models')
      return route.fulfill({ json: { models: [], defaultModel: '' } });
    if (url.pathname === '/api/simulation/status')
      return route.fulfill({ json: { available: true, version: 'Isolated UI fixture' } });
    if (url.pathname === '/api/simulation/result') return route.fulfill({ json: { result: null } });
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.getByTestId('schematic-canvas').waitFor();
  await button('Add component').click();
  assert.equal(await page.getByRole('switch').count(), 0, 'The chooser only places components.');
  await page.waitForFunction(
    () =>
      document.querySelector('.library-detail-id')?.textContent === 'Connector_Generic:Conn_01x01',
  );
  await button('Place').click();
  await page.getByTestId('schematic-canvas').click({ position: { x: 380, y: 260 } });
  await page.keyboard.press('Escape');
  await button('Source').click();
  let saved = await readNativeProject(page);
  const part = saved.schematic.parts.find((part) => part.libId === 'Connector_Generic:Conn_01x01');
  const excluded = (project, id) =>
    project.schematic.parts
      .find((item) => item.id === id)
      .raw.some((node) => node[0] === 'exclude_from_sim' && node[1] === 'yes');
  assert.equal(saved.schematic.parts.length, 8);
  const nativeOrder = saved.schematic.parts.map((part) => part.ref);
  assert.equal(excluded(saved, part.id), true);
  await button('Schematic').click();
  await page
    .getByTestId('schematic-canvas')
    .locator('[data-selection-id="' + part.id + '"]')
    .first()
    .dblclick();
  assert.equal(await page.locator('.part-properties').getByRole('switch').count(), 0);
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const tag = (name) => page.getByRole('checkbox', { name: 'Assign tag #' + name });
  assert.equal(await tab('SPICE').count(), 0);
  await tab('Setup').click();
  await tag('SPICE').waitFor();
  assert.equal(await tag('SPICE').isChecked(), false);
  assert.equal(await tag('Pulsim').isChecked(), false);
  await tag('SPICE').focus();
  await page.keyboard.press('Space');
  await tab('SPICE').waitFor();
  await tag('Pulsim').check();
  await tab('Pulsim').waitFor();
  await tag('SPICE').uncheck();
  await tab('SPICE').waitFor({ state: 'detached' });
  assert.equal(await tag('Pulsim').isChecked(), true);
  await tag('SPICE').check();
  await tab('SPICE').click();
  await button('Source').click();
  saved = await readNativeProject(page);
  assert.equal(excluded(saved, part.id), false);
  assert.deepEqual(
    saved.schematic.parts.map((p) => p.ref),
    nativeOrder,
  );
  await button('Schematic').click();
  await button('SPICE').click();
  const panel = page.getByRole('region', { name: 'Simulation settings', exact: true });
  await panel.waitFor();
  assert.equal(
    await panel.getByRole('switch', { name: /Include .* in SPICE simulation/ }).count(),
    0,
  );
  assert.deepEqual(errors, []);
  console.log('Independent simulation tags, conditional tabs and native SPICE flags passed.');
} finally {
  await browser.close();
}
