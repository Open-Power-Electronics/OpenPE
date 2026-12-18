// Actual workspace/settings/picker with mocked local services and recovery.
// No Electron, installed Agent, external service or solver is launched.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { bundledWorkbenchCatalog } from '../server/workbench-plugins.mjs';

const { agentProviders, agentProviderIds } = await tsImport(
  '../lib/agent-providers.ts',
  import.meta.url,
);
const { createProject, serializeProject } = await tsImport('../lib/project.ts', import.meta.url);
const { defaultLayoutPreferences } = await tsImport('../lib/appearance.ts', import.meta.url);
const source = serializeProject(createProject());
const documentId = '00000000-0000-4000-8000-000000000001';
const originalModels = Object.fromEntries(agentProviderIds.map((id) => [id, `fixture/${id}`]));
let state = {
  version: 2,
  documents: [
    {
      id: documentId,
      source,
      sourceDraft: null,
      dirty: false,
      filename: 'agent-providers.kicad_pro',
      sessions: [
        { id: 'provider-session', messages: [], draft: '' },
        { id: 'second-session', messages: [], draft: 'Second draft' },
      ],
      activeSessionId: 'provider-session',
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      source: serializeProject(createProject()),
      sourceDraft: null,
      dirty: false,
      filename: 'second-project.kicad_pro',
      sessions: [{ id: 'other-project-session', messages: [], draft: 'Other project draft' }],
      activeSessionId: 'other-project-session',
    },
  ],
  activeDocumentId: documentId,
  provider: 'deepseek',
  effort: 'low',
  approvalMode: 'review',
  models: originalModels,
};
const bundle = await build({
  stdin: {
    contents:
      "import React from 'react'; import {createRoot} from 'react-dom/client'; import Workspace from './components/DesktopWorkspace'; createRoot(document.getElementById('root')).render(<Workspace/>);",
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/agent-providers-ui-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"development"' },
});
const workbench = bundledWorkbenchCatalog();
const modelRequests = [];
let detections = 0;
const cliActions = [];
let choice = 'cancel';
let selectedPath;
const initialDetection = Promise.withResolvers();
let chats = 0;
const waitUntil = async (condition, message) => {
  const deadline = Date.now() + 10000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('configureAgentCli', (...args) => {
    cliActions.push(args);
    if (choice === 'cancel') return false;
    if (choice === 'error') throw new Error('Rejected CLI fixture');
    selectedPath =
      args[1] === 'automatic' ? undefined : '/Tools/' + 'long path/'.repeat(10) + 'codex';
    return true;
  });
  await page.exposeFunction('persistWorkspaceRecovery', (content) => {
    state = content === null ? null : JSON.parse(content);
  });
  await page.addInitScript(() => {
    window.openpe = {
      titleBarOverlay: false,
      connection: async () => ({ base: 'http://localhost', token: 'fixture' }),
      configureAgentCli: window.configureAgentCli,
      writeWorkspaceRecovery: (content) => window.persistWorkspaceRecovery(content),
      newFile: async () => crypto.randomUUID(),
      listExamples: async () => ({ entries: [], warnings: [] }),
      listRecent: async () => ({ initialized: true, entries: [], warnings: [] }),
      onRecentChanged: () => () => {},
      releaseFile: async () => {},
      setDirty: async () => {},
      onCloseRequested: () => () => {},
    };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/state') {
      assert.equal(route.request().method(), 'GET', 'Recovery writes use the native bridge.');
      return route.fulfill({ json: state });
    }
    if (url.pathname === '/api/agent-settings')
      return route.fulfill({ json: { followUpMode: 'queue' } });
    if (url.pathname === '/api/appearance') return route.fulfill({ json: null });
    if (url.pathname === '/api/layout-preferences')
      return route.fulfill({ json: defaultLayoutPreferences });
    if (url.pathname === '/api/agents') {
      detections++;
      if (detections === 1) await initialDetection.promise;
      return route.fulfill({
        json: agentProviderIds.map((id) => {
          if (id === 'codex' || id === 'claude')
            return {
              id,
              installed: true,
              available: true,
              version: id === 'codex' ? 'codex-cli 1.2.3' : '2.1.332 (Claude Code)',
              path: (id === 'codex' && selectedPath) || `fixture/${id}`,
              custom: id === 'codex' && !!selectedPath,
              auth: 'unknown',
              supportsEffort: true,
              supportsCapabilities: true,
            };
          if (id === 'antigravity')
            return {
              id,
              installed: true,
              available: false,
              version: '1.5.30-rc.5',
              error: 'Missing required ACP support.',
              auth: 'unknown',
            };
          return {
            id,
            installed: false,
            available: false,
            error: `${id} CLI was not detected.`,
            auth: 'unknown',
          };
        }),
      });
    }
    if (url.pathname === '/api/models') {
      const provider = url.searchParams.get('provider');
      modelRequests.push(provider);
      return route.fulfill({
        json: {
          models: [
            {
              id: `fixture/${provider}`,
              label: `fixture/${provider}`,
              efforts: ['low', 'medium', 'high'],
            },
            {
              id: `fixture/${provider}-other`,
              label: 'Codex alternate',
              efforts: ['low', 'medium', 'high'],
            },
          ],
          defaultModel: null,
        },
      });
    }
    if (url.pathname === '/api/workbench-plugins')
      return route.fulfill({ json: { ...workbench, updatedAt: Date.now() } });
    if (url.pathname === '/api/chat') {
      chats++;
      return route.fulfill({ status: 500, json: { error: 'Unexpected provider request.' } });
    }
    if (/^\/(brand|agents|cursors)\/[\w.-]+\.(svg|png)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'image/png',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname.startsWith('/api/')) throw new Error(`Unexpected API call: ${url.pathname}`);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  const mount = async () => {
    await page.goto('http://localhost');
    for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByTestId('schematic-canvas').waitFor();
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const picker = page.getByRole('combobox', { name: 'Choose agent', exact: true });
  const modelPicker = page.locator('.agent-settings-trigger:visible');
  const modelLabel = modelPicker.locator('.agent-settings-model');
  const composer = page.getByRole('textbox', { name: 'Message your agent', exact: true });
  const selectProvider = async (provider) => {
    await picker.click();
    const option = page
      .getByRole('option')
      .filter({ has: page.getByText(provider.name, { exact: true }) });
    assert.equal(await option.getAttribute('aria-disabled'), null);
    if (['deepseek', 'pi'].includes(provider.id)) {
      assert.match(await option.getAttribute('class'), /muted/);
      assert.match(await option.innerText(), /CLI not detected/);
    }
    await option.click();
    await page.waitForFunction(
      (name) =>
        document.querySelector('[aria-label="Choose agent"]')?.getAttribute('aria-description') ===
        name,
      provider.name,
    );
    assert.equal(await picker.getAttribute('title'), 'Choose agent');
    assert.equal(await composer.getAttribute('placeholder'), `Work with ${provider.name}`);
    await waitUntil(() => state.provider === provider.id, 'Selected Agent was not persisted.');
  };
  await mount();
  await picker.waitFor().catch(async (error) => {
    throw new Error(
      `${error.message}\n${errors.join('\n')}\n${(await page.locator('body').innerText()).slice(0, 4000)}`,
    );
  });
  assert.equal(await picker.getAttribute('aria-description'), 'DeepSeek Harness');
  assert.equal(await composer.getAttribute('placeholder'), 'Work with DeepSeek Harness');
  assert.equal(await modelLabel.innerText(), 'Choose model');
  await waitUntil(() => detections === 1, 'Initial Agent detection did not start.');
  for (const [session, draft] of [
    ['second-session', 'Second draft'],
    ['other-project-session', 'Other project draft'],
    ['provider-session', ''],
  ]) {
    await page.locator(`button[data-session-id="${session}"]:visible`).click();
    await page.waitForFunction(
      (value) => document.querySelector('.chat-panel:not([hidden]) textarea')?.value === value,
      draft,
    );
    assert.equal(await page.locator('.composer-availability:visible').count(), 0);
    assert.ok(await button('Send message').isDisabled());
  }
  assert.equal(detections, 1, 'Changing conversations and projects cannot start detection.');
  await button('Settings').click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('tab', { name: 'Agents', exact: true }).click();
  assert.equal(await settings.locator('.connection-item').count(), agentProviderIds.length);
  assert.equal(
    await settings.getByRole('img', { name: 'Detecting…', exact: true }).count(),
    agentProviderIds.length,
  );
  assert.equal(await settings.getByText('Detecting…', { exact: true }).count(), 0);
  initialDetection.resolve();
  await settings.getByText('1.2.3', { exact: true }).waitFor();
  const versions = { codex: '1.2.3', claude: '2.1.332', antigravity: '1.5.30-rc.5' };
  for (const provider of agentProviders) {
    const row = settings
      .locator('.connection-item')
      .filter({ has: page.getByText(provider.settingsName, { exact: true }) });
    assert.equal(await row.locator('.agent-brand').evaluate((logo) => logo.tagName), 'IMG');
    assert.equal(await row.locator('small').count(), 0, 'Settings omits installation hint lines.');
    const version = versions[provider.id];
    assert.equal(
      await row.innerText(),
      [
        provider.settingsName,
        version,
        ['codex', 'claude'].includes(provider.id) && `fixture/${provider.id}`,
      ]
        .filter(Boolean)
        .join('\n'),
    );
    const status =
      provider.id === 'antigravity'
        ? 'CLI detected · unavailable'
        : version
          ? 'CLI detected · Sign-in not verified'
          : 'Not detected';
    const indicator = row.getByRole('img', { name: status, exact: true });
    assert.equal(
      await row.getByRole('button', { name: 'Choose CLI for ' + provider.settingsName }).count(),
      1,
    );
    await indicator.hover();
    assert.equal(await indicator.getAttribute('title'), status);
    if (provider.id === 'antigravity')
      assert.equal(
        await indicator.getAttribute('aria-description'),
        'Missing required ACP support.',
      );
  }
  const beforeDetect = detections;
  assert.equal(beforeDetect, 1);
  const detectButton = settings.getByRole('button', { name: 'Detect agents', exact: true });
  assert.equal(await detectButton.innerText(), '');
  assert.equal(await detectButton.locator('svg').count(), 1);
  assert.equal(await detectButton.getAttribute('title'), 'Detect agents');
  await detectButton.click();
  await waitUntil(() => detections > beforeDetect, 'Detect agents did not refresh local status.');
  assert.equal(detections, 2);
  await detectButton.waitFor();
  assert.equal(await settings.locator('.connection-item').count(), agentProviderIds.length);
  await page.waitForFunction(() =>
    [...document.images].every((image) => image.complete && image.naturalWidth > 0),
  );
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/openpe-agent-providers-settings.png' });
  const choose = settings.getByRole('button', { name: 'Choose CLI for Codex CLI', exact: true });
  const automatic = settings.getByRole('button', {
    name: 'Use automatic detection for Codex CLI',
    exact: true,
  });
  await choose.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    element.click();
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    const ime = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      keyCode: 229,
    });
    if (element.dispatchEvent(ime)) throw new Error('IME activation was not prevented.');
  });
  assert.deepEqual(cliActions, []);
  await choose.click();
  await waitUntil(() => cliActions.length === 1, 'Native picker did not open.');
  assert.equal(detections, 2);
  choice = 'error';
  await choose.click();
  await settings.getByText('Rejected CLI fixture', { exact: false }).waitFor();
  assert.equal(detections, 2);
  choice = 'accept';
  await choose.press('Enter');
  await automatic.waitFor();
  assert.equal(detections, 3);
  assert.equal(
    await settings.locator('.connection-path').first().getAttribute('title'),
    selectedPath,
  );
  assert.equal(await settings.getByRole('alert').count(), 0);
  assert.ok(!JSON.stringify(state).includes(selectedPath));
  await automatic.click();
  await automatic.waitFor({ state: 'detached' });
  assert.deepEqual(cliActions, [
    ['codex', 'choose'],
    ['codex', 'choose'],
    ['codex', 'choose'],
    ['codex', 'automatic'],
  ]);
  assert.equal(detections, 4);
  assert.equal(await settings.locator('.connection-path').first().innerText(), 'fixture/codex');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();

  await picker.click();
  assert.equal(await page.getByRole('option').count(), agentProviderIds.length);
  assert.doesNotMatch(
    await page.getByRole('listbox', { name: 'Choose agent' }).innerText(),
    /Install CLI to use/,
  );
  assert.match(
    await page.getByRole('listbox', { name: 'Choose agent' }).innerText(),
    /CLI detected · 1\.2\.3/,
  );
  await page.screenshot({ path: 'test-results/openpe-agent-providers-picker.png' });
  await page.keyboard.press('Escape');

  for (const provider of agentProviders.filter((provider) =>
    ['deepseek', 'pi', 'antigravity'].includes(provider.id),
  )) {
    await selectProvider(provider);
    assert.equal(await modelLabel.innerText(), 'Choose model');
    assert.deepEqual(state.models, originalModels);
  }
  await selectProvider(agentProviders.find((provider) => provider.id === 'codex'));
  await waitUntil(
    () => modelRequests.length === 1,
    'First Codex selection should load its catalog.',
  );
  await modelPicker.click();
  const choices = page.getByRole('listbox', { name: 'Model and reasoning effort', exact: true });
  const models = page
    .getByRole('dialog', { name: 'Model and reasoning effort', exact: true })
    .getByRole('combobox', { name: 'Choose model', exact: true });
  const alternate = choices.getByRole('option', { name: 'Codex alternate', exact: true });
  await models.or(alternate).first().waitFor();
  if (await models.isVisible()) await models.click();
  await page.getByRole('option', { name: 'Codex alternate', exact: true }).click();
  await waitUntil(
    () => state.models.codex === 'fixture/codex-other',
    'The selected provider model was not persisted.',
  );
  const expectedModels = { ...originalModels, codex: 'fixture/codex-other' };
  await selectProvider(agentProviders.find((provider) => provider.id === 'pi'));
  assert.equal(await modelLabel.innerText(), 'Choose model');
  assert.deepEqual(state.models, expectedModels);
  assert.deepEqual(modelRequests, ['codex']);

  // Reload through actual workspace recovery, then return to another provider.
  await mount();
  assert.equal(await picker.getAttribute('aria-description'), 'Pi');
  assert.equal(await modelLabel.innerText(), 'Choose model');
  await selectProvider(agentProviders.find((provider) => provider.id === 'codex'));
  await modelLabel.filter({ hasText: /^Codex alternate$/ }).waitFor();
  assert.deepEqual(state.models, expectedModels);
  await selectProvider(agentProviders.find((provider) => provider.id === 'pi'));
  await composer.fill('Retain this draft while the CLI is missing');
  assert.equal(await button('Send message').isDisabled(), true);
  await composer.press('Enter');
  assert.equal(await composer.inputValue(), 'Retain this draft while the CLI is missing');
  assert.equal(chats, 0, 'Missing Agents never send provider requests.');
  assert.deepEqual(modelRequests, ['codex', 'codex']);
  assert.equal(state.documents[0].source, source);
  assert.equal(state.documents[0].dirty, false);

  const setTheme = async (theme) => {
    await button('Settings').click();
    await settings
      .getByRole('radiogroup', { name: 'Mode', exact: true })
      .getByRole('radio', { name: theme, exact: true })
      .check();
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.waitForFunction(
      (value) => document.documentElement.dataset.theme === value,
      theme.toLowerCase(),
    );
  };
  const assertPopupBounds = async (popup) => {
    const bounds = await popup.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds.x >= 7 && bounds.y >= 7, 'Popup keeps its top/left viewport margin.');
    assert.ok(bounds.x + bounds.width <= viewport.width - 7, 'Popup fits the viewport width.');
    assert.ok(bounds.y + bounds.height <= viewport.height - 7, 'Popup fits the viewport height.');
    assert.ok(
      await popup.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      'Popup text and controls do not cause horizontal overflow.',
    );
  };
  const captureMenu = async (name) => {
    const viewport = page.viewportSize();
    const height = Math.min(420, viewport.height);
    await page.screenshot({
      path: `test-results/openpe-${name}.png`,
      clip: { x: 0, y: viewport.height - height, width: 420, height },
    });
  };
  for (const [size, viewport] of [
    ['normal', { width: 1440, height: 1000 }],
    ['short', { width: 1100, height: 420 }],
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ['Light', 'Dark']) {
      await setTheme(theme);
      const suffix = `${theme.toLowerCase()}-${size}`;
      await picker.click();
      const menu = page.getByRole('listbox', { name: 'Choose agent', exact: true });
      assert.equal(await menu.getByRole('option').count(), agentProviderIds.length);
      assert.doesNotMatch(await menu.innerText(), /Install CLI to use/);
      await page.waitForFunction((count) => {
        const logos = [...document.querySelectorAll('[role="listbox"] .agent-brand')];
        return (
          logos.length === count && logos.every((logo) => logo.complete && logo.naturalWidth > 0)
        );
      }, agentProviderIds.length);
      assert.ok(
        await menu
          .locator('.agent-brand')
          .evaluateAll(
            (logos, count) =>
              logos.length === count &&
              logos.every(
                (logo) => logo.tagName === 'IMG' && logo.complete && logo.naturalWidth > 0,
              ),
            agentProviderIds.length,
          ),
      );
      await assertPopupBounds(menu);
      await menu.getByRole('option').last().scrollIntoViewIfNeeded();
      await assertPopupBounds(menu);
      await captureMenu(`agent-menu-${suffix}`);
      await picker.press('End');
      assert.equal(
        await picker.getAttribute('aria-activedescendant'),
        await menu.getByRole('option').last().getAttribute('id'),
      );
      await picker.press('Home');
      assert.equal(
        await picker.getAttribute('aria-activedescendant'),
        await menu.getByRole('option').first().getAttribute('id'),
      );
      await page.keyboard.press('Escape');
      assert.equal(await menu.count(), 0);

      await button('Settings').click();
      await settings.waitFor();
      for (const name of ['Reset appearance', 'Copy appearance', 'Export appearance'])
        assert.equal(await settings.getByRole('button', { name, exact: true }).count(), 0);
      assert.equal(await button('Settings').getAttribute('aria-haspopup'), null);
      assert.equal(await page.getByRole('menu', { name: 'OpenPE menu', exact: true }).count(), 0);
      await assertPopupBounds(settings);
      await page.screenshot({ path: `test-results/openpe-settings-${suffix}.png` });
      await page.keyboard.press('Escape');
      assert.equal(await settings.count(), 0);
      assert.equal(
        await button('Settings').evaluate((element) => document.activeElement === element),
        true,
      );
      for (const key of ['Enter', 'Space']) {
        await button('Settings').press(key);
        await settings.waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await settings.count(), 0);
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    'Agent identities, unavailable status, preference recovery, draft retention and light/dark normal/short rail menus passed.',
  );
} finally {
  await browser.close();
}
