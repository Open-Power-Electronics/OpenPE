// Isolated renderer with fixtures: no Electron, provider CLI or real plugin mutations.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

const localPackage = JSON.parse(
  await readFile('docs/examples/project-summary.openpe-plugin', 'utf8'),
);
await mkdir('test-results', { recursive: true });
const bundle = await build({
  stdin: {
    contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import PluginsPage from './components/PluginsPage';
      import {createCapabilityHost, emptyCapabilityInput} from './api/capabilities';
      import {registerRuntimePluginCapabilities} from './plugins/runtime/client';
      import {registerPcbDesignCapability} from './plugins/pe-layout-skill/renderer/capabilities';
      import {registerWorkbenchPluginCapabilities} from './lib/workbench-plugins';
      import {registerProviderPluginCapabilities} from './lib/provider-plugin-capabilities';
      const host=createCapabilityHost();
      host.register({owner:'core', id:'project.get', kind:'query', description:'Fixture', inputSchema:emptyCapabilityInput,
        handler:()=>({project:{name:'UI fixture'},schematic:{components:[]}})});
      registerWorkbenchPluginCapabilities(host); registerProviderPluginCapabilities(host);
      registerRuntimePluginCapabilities(host); registerPcbDesignCapability(host);
      const root = createRoot(document.getElementById('root'));
      window.mountPlugins = () => root.render(<PluginsPage capabilityHost={host} onBack={() => root.render(null)}/>);
      window.mountPlugins();`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
const plugin = (name, origin = 'agent', extra = {}) => ({
  id: 'shared@fixture',
  name,
  origin,
  scope: 'user',
  marketplace: 'fixture',
  description: 'Tools for local engineering workflows.',
  version: '1.0',
  installed: true,
  enabled: true,
  managed: false,
  ...extra,
});
const builtinClaude = plugin('Built-in tool', 'agent', {
  id: 'tool@builtin',
  marketplace: 'builtin',
});
const entries = {
  codex: [plugin('Design tools'), plugin('Circuit notes', 'openpe', { id: 'notes@fixture' })],
  claude: [
    plugin('Design tools', 'agent', {
      icon: `data:image/svg+xml;base64,${Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>',
      ).toString('base64')}`,
    }),
    plugin('Circuit notes', 'openpe', { id: 'notes@fixture' }),
    builtinClaude,
  ],
  deepseek: [
    plugin('Harness bundle', 'agent', {
      id: '@example/harness-bundle',
      scope: 'acp',
      marketplace: 'acp profile',
      enabled: null,
      managed: true,
    }),
  ],
  pi: [
    plugin('Pi tools', 'agent', {
      id: '@example/pi-tools',
      marketplace: 'npm',
      enabled: null,
      managed: true,
    }),
  ],
};
const reads = { codex: 0, claude: 0, deepseek: 0, pi: 0 };
const mutations = [];
const workbench = bundledWorkbenchCatalog();
const nativeCount = workbench.plugins.length;
const nativeMutations = [];
let failClaude = false;
let codexControlsVersion = 1;
let unsupportedClaude = false;
let releaseClaude;
let holdClaude = new Promise((resolve) => {
  releaseClaude = resolve;
});
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error);
  });
  page.setDefaultTimeout(10000);
  await page.exposeFunction('installLocalPluginFixture', () => {
    workbench.plugins.push({
      ...localPackage.manifest,
      sha256: '0'.repeat(64),
      scope: 'application',
      marketplace: 'Local plugins',
      origin: 'openpe',
      managed: false,
      installed: true,
      enabled: true,
    });
    return { id: localPackage.manifest.id };
  });
  await page.addInitScript(() => {
    window.openpe = {
      installPlugin: () => window.installLocalPluginFixture(),
      connection: async () => ({ base: 'http://localhost', token: 'fixture' }),
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/runtime-plugins/run') {
      const body = request.postDataJSON();
      assert.equal(body.id, localPackage.manifest.id);
      assert.equal(body.command, localPackage.manifest.contributes.commands[0].id);
      assert.equal(body.context.project.project.name, 'UI fixture');
      assert.equal(body.sha256, '0'.repeat(64));
      return route.fulfill({
        json: {
          name: 'UI fixture',
          components: 0,
          includeReferences: body.input.includeReferences ?? false,
        },
      });
    }
    if (url.pathname === '/api/pcb-design/guide') {
      assert.equal(url.searchParams.get('document'), 'workflow');
      return route.fulfill({ json: { text: '# Verified workflow fixture' } });
    }
    if (url.pathname === '/api/workbench-plugins') {
      if (request.method() === 'POST') {
        const operation = request.postDataJSON();
        nativeMutations.push(operation);
        const entry = workbench.plugins.find((plugin) => plugin.id === operation.id);
        assert.ok(entry);
        assert.equal(operation.provider, undefined);
        entry.installed = operation.action !== 'uninstall';
        entry.enabled = ['enable', 'install'].includes(operation.action);
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { ...workbench, updatedAt: Date.now() } });
    }
    if (url.pathname === '/api/plugins') {
      if (request.method() === 'POST') {
        const operation = request.postDataJSON();
        mutations.push(operation);
        const entry = entries[operation.provider].find((item) => item.id === operation.id);
        assert.ok(entry);
        if (operation.action === 'uninstall') entry.installed = false;
        else entry.enabled = operation.action === 'enable';
        return route.fulfill({ json: { ok: true } });
      }
      const provider = url.searchParams.get('provider');
      reads[provider]++;
      if (provider === 'claude') {
        if (holdClaude) await holdClaude;
        if (failClaude)
          return route.fulfill({ status: 500, json: { error: 'CLI unavailable. Retry refresh.' } });
      }
      return route.fulfill({
        json: {
          controlsVersion: provider === 'codex' ? codexControlsVersion : 1,
          plugins: provider === 'claude' && unsupportedClaude ? [] : entries[provider],
          browse: !(provider === 'claude' && unsupportedClaude),
          actions:
            provider === 'pi' || provider === 'deepseek' ? [] : ['uninstall', 'enable', 'disable'],
          warning:
            provider === 'claude' && unsupportedClaude ? 'Update your CLI to list plugins.' : '',
          updatedAt: Date.now(),
        },
      });
    }
    if (/^\/(brand|agents)\/[\w.-]+\.(svg|png)$/.test(url.pathname)) {
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<div id="root" style="display:flex;height:100vh;padding:12px"></div>',
    });
  });
  await page.goto('http://localhost');
  await page.addStyleTag({ content: await readFile('app/globals.css', 'utf8') });
  await page.addStyleTag({ content: await readFile('app/workspace.css', 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const nav = page.getByRole('complementary', { name: 'Plugin navigation' });
  const category = (name) => page.getByRole('region', { name: `${name} plugins`, exact: true });
  const choose = (name) => nav.getByRole('button', { name: new RegExp(`^${name} `) }).click();
  const count = (name) =>
    nav
      .getByRole('button', { name: new RegExp(`^${name} `) })
      .locator('.plugins-count')
      .innerText();
  await category('OpenPE').getByRole('button', { name: 'View SPICE Simulation' }).waitFor();
  await category('Codex').getByRole('button', { name: 'View Design tools' }).waitFor();
  assert.equal(
    await nav.getByRole('button', { name: /^All plugins / }).getAttribute('aria-current'),
    'page',
  );
  assert.equal(await nav.getByRole('button', { name: /^Marketplace / }).count(), 0);
  assert.equal(await count('Claude Code'), '0');
  for (const [provider, name] of [
    ['DeepSeek Harness', 'Harness bundle'],
    ['Pi', 'Pi tools'],
  ]) {
    await choose(provider);
    await category(provider)
      .getByRole('button', { name: `View ${name}` })
      .click();
    const detail = page.locator('.plugin-detail');
    await detail.getByText('Configured', { exact: true }).waitFor();
    assert.equal(await detail.getByRole('button', { name: 'Uninstall', exact: true }).count(), 0);
    await detail.getByRole('button', { name: 'Back to plugins' }).click();
    assert.equal(await category(provider).getByRole('switch').count(), 0);
    assert.equal(await count(provider), '1');
  }
  // Native plugin management remains usable while a provider list is pending.
  await choose('OpenPE');
  const pcbCard = category('OpenPE')
    .locator('.plugin-card')
    .filter({ has: page.getByRole('button', { name: 'View PE Layout Skill' }) });
  assert.equal(await pcbCard.locator('svg.plugin-logo').count(), 1);
  await pcbCard.getByRole('button', { name: 'View PE Layout Skill' }).click();
  await page.getByText('Bundled workflow and references', { exact: true }).waitFor();
  assert.match(await page.locator('.plugin-detail').innerText(), /CC BY 4.0/);
  await page.getByRole('button', { name: 'Read workflow', exact: true }).click();
  const workflow = page.getByRole('dialog', { name: 'PE Layout Skill workflow', exact: true });
  await workflow.getByRole('heading', { name: 'Verified workflow fixture' }).waitFor();
  await page.keyboard.press('Escape');
  await workflow.waitFor({ state: 'detached' });
  await page.screenshot({ path: 'test-results/plugins-pcb-design.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Disable', exact: true }).click();
  await page.getByRole('button', { name: 'Enable', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Read workflow', exact: true }).count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Enable', exact: true }).click();
  await page.getByRole('button', { name: 'Disable', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Uninstall plugin?' })
    .getByRole('button', { name: 'Uninstall', exact: true })
    .click();
  await page.getByRole('button', { name: 'Install', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await page.getByRole('button', { name: 'Disable', exact: true }).waitFor();
  assert.deepEqual(
    nativeMutations.map((row) => row.action),
    ['disable', 'enable', 'uninstall', 'install'],
  );
  assert.ok(nativeMutations.every((row) => row.id === 'ai-pcb-layout@openpe'));
  nativeMutations.length = 0;
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  await category('OpenPE').getByRole('switch', { name: 'SPICE Simulation enabled' }).click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="SPICE Simulation enabled"]')
        ?.getAttribute('aria-checked') === 'false',
  );
  assert.equal(await page.getByRole('dialog').count(), 0);
  await category('OpenPE').getByRole('button', { name: 'View SPICE Simulation' }).click();
  await page.getByRole('button', { name: 'Enable', exact: true }).click();
  await page.getByText('Enabled', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Uninstall', exact: true }).click();
  const nativeDialog = page.getByRole('dialog', { name: 'Uninstall plugin?' });
  await nativeDialog.getByText('Remove the plugin and stop simulations.', { exact: true }).click();
  assert.match(await nativeDialog.innerText(), /Project design data and model files are kept/);
  await nativeDialog.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await page.getByRole('button', { name: 'Install', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  await choose('All plugins');
  assert.equal(
    await category('OpenPE').getByRole('button', { name: 'View SPICE Simulation' }).count(),
    0,
  );
  await choose('OpenPE');
  await category('OpenPE').getByRole('button', { name: 'Install', exact: true }).click();
  await category('OpenPE').getByRole('switch', { name: 'SPICE Simulation enabled' }).waitFor();
  assert.deepEqual(
    nativeMutations.map((row) => row.action),
    ['disable', 'enable', 'uninstall', 'install'],
  );
  assert.deepEqual(mutations, [], 'Native tools never run provider commands.');
  await choose('Claude Code');
  releaseClaude();
  holdClaude = null;
  const claudeCard = category('Claude Code').getByRole('button', { name: 'View Design tools' });
  const checkLogo = (mark) =>
    mark.locator('.plugin-mark img').evaluate(async (image) => {
      await image.decode();
      return image.naturalWidth;
    });
  assert.equal(await checkLogo(claudeCard), 16);
  await claudeCard.click();
  assert.equal(await checkLogo(page.locator('.plugin-detail')), 16);
  await page.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  assert.equal(await count('OpenPE'), String(nativeCount + 2));
  assert.equal(await count('Codex'), '1');
  assert.equal(await count('Claude Code'), '1');
  assert.equal(await category('Claude Code').locator('.plugin-card').count(), 1);
  await choose('All plugins');
  assert.equal(await count('All plugins'), String(nativeCount + 6));
  const overviewSearch = page.getByRole('textbox', { name: 'Search plugins' });
  await overviewSearch.fill('Design tools');
  assert.equal(
    await category('Codex').getByRole('button', { name: 'View Design tools' }).count(),
    1,
  );
  assert.equal(
    await category('Claude Code').getByRole('button', { name: 'View Design tools' }).count(),
    1,
  );
  assert.equal(await category('OpenPE').count(), 0);
  const clearSearch = page.getByRole('button', { name: 'Clear plugin search', exact: true });
  await overviewSearch.dispatchEvent('compositionstart');
  await clearSearch.click();
  assert.equal(await overviewSearch.inputValue(), 'Design tools');
  await overviewSearch.dispatchEvent('compositionend');
  for (const keyCode of [13, 229]) {
    const prevented = await clearSearch.evaluate((button, code) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: code,
        bubbles: true,
        cancelable: true,
      });
      button.dispatchEvent(event);
      return event.defaultPrevented;
    }, keyCode);
    assert.equal(prevented, keyCode === 229);
  }
  await clearSearch.press('Space');
  assert.equal(await overviewSearch.inputValue(), '');
  assert.equal(await overviewSearch.evaluate((node) => node === document.activeElement), true);
  assert.equal(await clearSearch.count(), 0);
  assert.equal(await category('OpenPE').count(), 1);
  await page.waitForFunction(() =>
    [...document.images].every((image) => image.complete && image.naturalWidth),
  );
  await page.screenshot({ path: 'test-results/plugins-light.png', animations: 'disabled' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({ path: 'test-results/plugins-dark.png', animations: 'disabled' });
  for (const width of [1120, 800, 640]) {
    await page.setViewportSize({ width, height: 760 });
    const fits = await nav.evaluate((element) =>
      [...element.querySelectorAll('.plugins-nav-item')].every((row) => {
        const label = row.querySelector('.plugins-nav-label').getBoundingClientRect();
        const badge = row.querySelector('.plugins-count').getBoundingClientRect();
        return label.right <= badge.left && row.scrollWidth <= row.clientWidth;
      }),
    );
    assert.ok(fits, `Navigation overlaps at ${width}px`);
    const toolbar = await page.locator('.plugins-page-header').evaluate((header) => {
      const title = header.querySelector('h1').getBoundingClientRect();
      const controls = [...header.querySelector('.plugins-toolbar').children].map((control) =>
        control.getBoundingClientRect(),
      );
      return {
        aligned: controls.every((rect, index) => {
          const first = controls[0];
          return (
            Math.abs(rect.top + rect.height / 2 - (first.top + first.height / 2)) < 1 &&
            (index === 0 || rect.left >= controls[index - 1].right)
          );
        }),
        belowTitle: controls[0].top >= title.bottom,
      };
    });
    assert.ok(toolbar.aligned, `Plugin toolbar controls wrap at ${width}px`);
    if (width !== 800) assert.equal(toolbar.belowTitle, width === 640);
  }
  await page.setViewportSize({ width: 1120, height: 760 });
  await choose('Claude Code');
  assert.equal(await category('Codex').count(), 0);
  const toggle = category('Claude Code').getByRole('switch', { name: 'Design tools enabled' });
  await toggle.click();
  await page.waitForFunction(
    () => document.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'false',
  );
  assert.deepEqual(mutations[0], { provider: 'claude', id: 'shared@fixture', action: 'disable' });
  assert.equal(entries.codex[0].enabled, true);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await choose('OpenPE');
  const claudeNotes = category('OpenPE').locator('.plugin-card').filter({ hasText: 'Claude Code' });
  await claudeNotes.getByRole('button', { name: 'View Circuit notes' }).click();
  await page.getByRole('button', { name: 'Uninstall', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Uninstall plugin?' });
  assert.match(await dialog.innerText(), /shared Claude Code setup/);
  const details = dialog.locator('summary.dialog-summary');
  const cacheNotice = dialog.getByText('This also removes the plugin’s local cache.', {
    exact: true,
  });
  assert.equal(await cacheNotice.isVisible(), false);
  await details.press('Enter');
  await cacheNotice.waitFor();
  await dialog.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await category('OpenPE').getByRole('button', { name: 'View Circuit notes' }).waitFor();
  assert.deepEqual(mutations[1], { provider: 'claude', id: 'notes@fixture', action: 'uninstall' });
  assert.equal(entries.codex[1].installed, true);
  assert.equal(await count('OpenPE'), String(nativeCount + 1));
  const search = page.getByRole('textbox', { name: 'Search plugins' });
  await search.focus();
  for (const name of ['Install plugin from file', 'Refresh plugins']) {
    await page.keyboard.press('Tab');
    assert.ok(
      await page.getByRole('button', { name }).evaluate((button) => button.matches(':focus')),
    );
  }
  await search.fill('Circuit notes');
  assert.equal(await page.locator('.plugin-card').count(), 1);
  await choose('Codex');
  await category('Codex').getByText('No matching plugins.').waitFor();
  assert.equal(await page.locator('.plugin-card').count(), 0);
  await search.fill('');
  const before = { ...reads };
  await page.getByRole('button', { name: 'Return to workspace' }).click();
  await page.getByRole('region', { name: 'Plugins', exact: true }).waitFor({ state: 'detached' });
  await page.evaluate(() => window.mountPlugins());
  await category('OpenPE').getByRole('button', { name: 'View SPICE Simulation' }).waitFor();
  await choose('Claude Code');
  await category('Claude Code').getByRole('button', { name: 'View Design tools' }).waitFor();
  assert.deepEqual(reads, before);
  failClaude = true;
  await page.getByRole('button', { name: 'Refresh plugins' }).click();
  await page.getByRole('alert').filter({ hasText: 'Claude Code: CLI unavailable' }).waitFor();
  assert.equal(await category('Claude Code').locator('.plugin-card').count(), 1);
  // A failed provider cannot erase the other's catalog or redirect its operations.
  await choose('Codex');
  await category('Codex').getByRole('switch', { name: 'Design tools enabled' }).click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[aria-label="Codex plugins"] [role="switch"]')
        ?.getAttribute('aria-checked') === 'false',
  );
  assert.equal(mutations[2].provider, 'codex');
  failClaude = false;
  entries.claude[0].origin = 'unknown';
  for (const version of [undefined, 99]) {
    codexControlsVersion = version;
    await page.getByRole('button', { name: 'Refresh plugins' }).click();
    await page.getByRole('alert').filter({ hasText: 'Codex plugin controls need' }).waitFor();
    assert.equal(await category('Codex').getByRole('switch').isDisabled(), true);
    await choose('Unknown origin');
    await category('Unknown origin').locator('[role="switch"]:enabled').waitFor();
    await choose('Codex');
  }
  // An unsupported empty provider must not hide the available list's counts.
  codexControlsVersion = 1;
  unsupportedClaude = true;
  entries.codex = Array.from({ length: 16 }, (_, index) =>
    plugin(`Codex tool ${index + 1}`, 'agent', { id: `tool-${index}@fixture` }),
  );
  await page.getByRole('button', { name: 'Refresh plugins' }).click();
  await category('Codex')
    .getByRole('button', { name: 'View Codex tool 16', exact: true })
    .waitFor();
  await nav.getByRole('button', { name: /^Unknown origin / }).waitFor({ state: 'detached' });
  assert.equal(await count('OpenPE'), String(nativeCount));
  assert.equal(await count('Codex'), '16');
  assert.equal(await count('Claude Code'), '0');
  await choose('Claude Code');
  assert.equal(await category('Claude Code').locator('.plugin-card').count(), 0);
  assert.match(
    await page.getByRole('button', { name: 'Refresh plugins' }).getAttribute('aria-description'),
    /Claude Code: Update your CLI/,
  );
  await choose('OpenPE');
  await page.getByRole('button', { name: 'Install plugin from file', exact: true }).click();
  await category('OpenPE')
    .getByRole('button', { name: 'View Project Summary', exact: true })
    .click();
  await page.getByText('Can read this project when a command runs.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Summarize project', exact: true }).click();
  const commandDialog = page.getByRole('dialog', { name: 'Summarize project', exact: true });
  await commandDialog.getByRole('textbox', { name: 'Plugin command inputs' }).fill('{invalid');
  await commandDialog.getByRole('button', { name: 'Run', exact: true }).click();
  await commandDialog.getByRole('alert').waitFor();
  await commandDialog
    .getByRole('textbox', { name: 'Plugin command inputs' })
    .fill('{"includeReferences":true}');
  await commandDialog.getByRole('button', { name: 'Run', exact: true }).click();
  await commandDialog.getByLabel('Plugin command result').waitFor();
  assert.match(await commandDialog.innerText(), /"includeReferences": true/);
  await page.screenshot({
    path: 'test-results/plugins-runtime-command.png',
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await commandDialog.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Disable', exact: true }).click();
  await page.getByRole('button', { name: 'Enable', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Summarize project', exact: true }).count(),
    0,
  );
  unsupportedClaude = false;
  entries.claude = [builtinClaude];
  entries.deepseek = [];
  await choose('Claude Code');
  await page.getByRole('button', { name: 'Refresh plugins' }).click();
  await category('Claude Code').getByText('No plugins.', { exact: true }).waitFor();
  assert.equal(await count('Claude Code'), '0');
  await choose('DeepSeek Harness');
  await category('DeepSeek Harness').getByText('No plugins.', { exact: true }).waitFor();
  assert.equal(await count('DeepSeek Harness'), '0');
  await choose('All plugins');
  assert.equal(await category('Claude Code').count(), 0);
  assert.equal(await category('DeepSeek Harness').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'Plugin renderer checks passed: categories, counts, provider isolation, mutations, cache, errors and layout.',
  );
} finally {
  releaseClaude();
  await browser.close();
}
