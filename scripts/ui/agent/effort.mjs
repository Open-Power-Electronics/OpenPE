// Actual AgentComposer/ModelSelect with isolated model catalogs and preferences.
// No Electron, installed provider, external service or solver is launched.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);
const { agentModelLimit } = await tsImport('../../../lib/agent/providers.ts', import.meta.url);

const catalogs = {
  codex: {
    defaultModel: 'fixture/full',
    models: [
      {
        id: 'fixture/full',
        label: 'GPT-6.3 Astra',
        efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      },
      { id: 'fixture/three', label: 'GPT-6.2 Terra', efforts: ['low', 'medium', 'high'] },
      { id: 'fixture/plain', label: 'GPT-6 Sol', efforts: [] },
      { id: 'fixture/gpt-6-astra', label: 'GPT-6-Astra', efforts: ['medium', 'high'] },
      { id: 'gpt-reserve', label: 'GPT-Reserve' },
      { id: 'codex-auto-review', label: 'Codex Auto Review' },
    ],
  },
  claude: {
    defaultModel: null,
    models: [
      {
        id: 'claude-sonnet-4-6',
        label: 'claude-sonnet-4-6',
        efforts: ['low', 'medium', 'high'],
      },
      {
        id: 'claude-haiku-4-5-20251001',
        label: 'claude-haiku-4-5-20251001',
        efforts: [],
      },
    ],
  },
  deepseek: {
    defaultModel: '["deepseek-official","deepseek-v4-flash"]',
    models: [
      {
        id: '["deepseek-official","deepseek-v4-flash"]',
        label: 'DeepSeek Flash',
        deepseekReasoning: {
          currentValue: 'high',
          options: [
            { value: '', label: 'Provider default', description: 'Use the native default.' },
            { value: 'high', label: 'High', description: 'Use more reasoning.' },
          ],
        },
      },
      { id: '["configured-provider","vendor/model:v2"]', label: 'Configured model' },
      { id: '["configured-provider","vendor/plain"]', label: 'Plain DeepSeek model' },
    ],
  },
  pi: {
    defaultModel: 'fixture/pi',
    models: [
      {
        id: 'fixture/pi',
        label: 'Pi reasoning',
        efforts: ['off', 'high', 'max'],
      },
      { id: 'one/shared', label: 'Common name' },
      { id: 'two/shared', label: 'Common name' },
      { id: 'deepseek/deepseek-flash', label: 'DeepSeek V4.1 Flash' },
      { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
      { id: 'one/vision', label: 'Vision only', textInput: false },
    ],
  },
  antigravity: {
    defaultModel: 'gemini-helium',
    models: [
      { id: 'gemini-helium', label: 'Gemini Helium', efforts: ['medium', 'high'] },
      ...Array.from({ length: agentModelLimit - 2 }, (_, index) => ({
        id: 'fixture-' + index,
        label: 'Fixture ' + index,
      })),
      { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen' },
    ],
  },
};
const bundle = await build({
  stdin: {
    contents: `import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import AgentComposer from './components/agent/AgentComposer';
      import {resetAgentModelCatalogs} from './components/agent/model-catalog';
      import {defaultAgentPreferences,selectAgentProvider} from './lib/workspace-state';
      const submissions = [], settingsOpens = [];
      function Fixture() {
        const [state,setState] = useState({
          ...defaultAgentPreferences,
          available:true, model:'', input:'', busy:false,
        });
        const patch = next => setState(previous=>({
          ...(next.provider ? selectAgentProvider(previous,next.provider) : previous),...next,
        }));
        window.effortFixture = {state,submissions,settingsOpens,patch,resetAgentModelCatalogs};
        return <main className="chat-panel"><AgentComposer key={state.composerKey} {...state}
          setEffort={effort=>patch({effort})} setModel={model=>patch({model})}
          setDeepSeekReasoning={deepseekReasoning=>patch({deepseekReasoning})}
          setInput={input=>patch({input})} approvalMode="review" setApprovalMode={()=>{}}
          onSubmit={(effort, model, deepseekReasoningEffort) => submissions.push({ model: model ?? '', effort: effort ?? null, deepseekReasoningEffort })} onStop={()=>{}}
          onAgentSettings={()=>settingsOpens.push(state.provider)}/>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);`,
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
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let releaseCodex;
  let initialCodex = true;
  let releasePi;
  let releaseDeepSeekReasoning;
  let deepseekReasoningRequests = 0;
  let failDeepSeekReasoning = true;
  const preferredModels = [];
  let failCodex = false;
  let updatedCodex = false;
  let holdCodexList = false;
  let releaseCodexList;
  let codexRequests = 0;
  const antigravityQueries = [];
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/models') {
      const provider = url.searchParams.get('provider');
      const selectedModel = url.searchParams.get('model');
      const preferredModel = url.searchParams.get('preferredModel');
      if (preferredModel !== null) {
        assert.equal(provider, 'deepseek');
        assert.equal(selectedModel, null);
        preferredModels.push(preferredModel);
        const [, configured, plain] = catalogs.deepseek.models;
        if (preferredModel === configured.id)
          return route.fulfill({
            json: { ...catalogs.deepseek, reasoningUnavailable: configured.id },
          });
        if (preferredModel === plain.id)
          return route.fulfill({
            json: {
              ...catalogs.deepseek,
              models: catalogs.deepseek.models.map((item) =>
                item.id === plain.id ? { ...item, deepseekReasoning: null } : item,
              ),
            },
          });
      }
      if (provider === 'deepseek' && selectedModel !== null) {
        deepseekReasoningRequests++;
        const [, configured, plain] = catalogs.deepseek.models;
        assert.ok([configured.id, plain.id].includes(selectedModel));
        if (selectedModel === configured.id) {
          if (failDeepSeekReasoning) {
            failDeepSeekReasoning = false;
            return route.fulfill({
              status: 502,
              json: { error: 'Fixture reasoning unavailable.' },
            });
          }
          await new Promise((resolve) => (releaseDeepSeekReasoning = resolve));
        }
        return route.fulfill({
          json: {
            ...catalogs.deepseek,
            models: catalogs.deepseek.models.map((model) =>
              model.id === selectedModel
                ? {
                    ...model,
                    deepseekReasoning:
                      model.id === plain.id
                        ? null
                        : {
                            currentValue: 'native:maximum',
                            options: [{ value: 'native:maximum', label: 'Maximum native' }],
                          },
                  }
                : model,
            ),
          },
        });
      }
      if (provider === 'antigravity') {
        antigravityQueries.push(selectedModel);
        if (selectedModel !== null)
          return route.fulfill({
            json: {
              defaultModel: catalogs.antigravity.defaultModel,
              models: [{ ...catalogs.antigravity.models.at(-1), efforts: ['high'] }],
            },
          });
      }
      if (provider === 'codex') codexRequests++;
      if (provider === 'codex' && initialCodex) {
        initialCodex = false;
        await new Promise((resolve) => (releaseCodex = resolve));
      }
      if (provider === 'pi') await new Promise((resolve) => (releasePi = resolve));
      if (provider === 'codex' && holdCodexList)
        await new Promise((resolve) => (releaseCodexList = resolve));
      if (provider === 'codex' && failCodex)
        return route.fulfill({ status: 502, json: { error: 'Fixture discovery unavailable.' } });
      assert.ok(catalogs[provider], `Unexpected provider: ${provider}`);
      if (provider === 'codex' && updatedCodex)
        return route.fulfill({
          json: {
            ...catalogs.codex,
            models: [
              ...catalogs.codex.models,
              { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
              { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', efforts: [] },
              { id: 'fixture/image', label: 'Orion Vision', textInput: false },
            ],
          },
        });
      return route.fulfill({ json: catalogs[provider] });
    }
    assert.ok(!url.pathname.startsWith('/api/'), `Unexpected API request: ${url.pathname}`);
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addStyleTag({ content: 'main{width:750px;margin:180px auto}' });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const settings = page
    .locator('.agent-settings-trigger')
    .and(page.getByLabel('Model and reasoning effort', { exact: true }));
  const modelLabel = settings.locator('.agent-settings-model');
  const effortLabel = settings.locator('.agent-settings-effort');
  const input = page.getByRole('textbox', { name: 'Message your agent', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  const main = page.locator('main');
  const composer = main.locator('.composer');
  const composerHeight = () =>
    composer.evaluate((element) => element.getBoundingClientRect().height);
  const availability = page.locator('.composer-availability');
  const settingsList = page.getByRole('listbox', {
    name: 'Model and reasoning effort',
    exact: true,
  });
  const settingsPanel = page.getByRole('dialog', {
    name: 'Model and reasoning effort',
    exact: true,
  });
  const modelBranch = settingsPanel.getByRole('combobox', { name: 'Choose model', exact: true });
  const panelList = page.getByRole('listbox', { name: 'Choose model', exact: true });
  const back = settingsPanel.getByRole('button', { name: 'Back', exact: true });
  const modelList = panelList.or(settingsList);
  const effortSlider = settingsPanel.getByRole('slider', { name: 'Reasoning effort', exact: true });
  const effortTicks = settingsPanel.locator('.agent-effort-tick');
  const loadingOption = modelList.getByRole('option', { name: 'Loading models…', exact: true });
  const releaseModelList = async () => {
    const deadline = Date.now() + 10000;
    while (!releaseCodexList) {
      assert.ok(Date.now() < deadline, 'Catalog detection did not start.');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    holdCodexList = false;
    releaseCodexList();
    releaseCodexList = undefined;
  };
  const redetect = () => page.evaluate(() => window.effortFixture.resetAgentModelCatalogs());
  const snapshot = () => page.evaluate(() => window.effortFixture.state);
  const submissions = () => page.evaluate(() => window.effortFixture.submissions);
  const patch = async (next) => {
    await page.evaluate((next) => window.effortFixture.patch(next), next);
    await waitForAsync(
      page,
      (next) =>
        Object.entries(next).every(([key, value]) => window.effortFixture.state[key] === value),
      next,
    );
  };
  const waitEffort = (label) =>
    waitForAsync(
      page,
      (label) => document.querySelector('.agent-settings-effort')?.textContent.trim() === label,
      label,
    );
  const openModelList = async () => {
    await settings.click();
    if (await modelBranch.count()) await modelBranch.click();
    await modelList.waitFor();
  };
  const chooseModel = async (label) => {
    await openModelList();
    await modelList.getByRole('option', { name: label, exact: true }).click();
    assert.equal(await panelList.count(), 0);
    assert.equal(await settingsPanel.isVisible(), true);
    assert.equal(await modelBranch.locator('.select-value').textContent(), label);
    await closeSettings();
  };
  const closeSettings = async () => {
    if (await panelList.count()) {
      await modelBranch.press('Escape');
      assert.equal(await panelList.count(), 0);
      assert.equal(await settingsPanel.count(), 1);
    }
    if (await settingsPanel.count()) {
      await page.keyboard.press('Escape');
    } else await settings.press('Escape');
    assert.equal(await settingsList.count(), 0);
    assert.equal(await settingsPanel.count(), 0);
  };
  const chooseEffort = async (label) => {
    await settings.click();
    const tick = effortTicks.and(page.locator(`[title=${JSON.stringify(label)}]`));
    const mark = await tick.boundingBox();
    const slider = await effortSlider.boundingBox();
    assert.ok(mark && slider, `The ${label} scale mark and slider are visible.`);
    await page.mouse.click(mark.x + mark.width / 2, slider.y + slider.height / 2);
    await waitEffort(label);
    assert.equal(await effortSlider.getAttribute('aria-valuetext'), label);
    await closeSettings();
  };
  const assertEffortChoices = async (labels, selectedModel, selectedEffort) => {
    assert.equal(await modelBranch.locator('.select-value').textContent(), selectedModel);
    assert.deepEqual(
      await effortTicks.evaluateAll((ticks) => ticks.map((tick) => tick.title)),
      labels,
    );
    assert.equal(await effortSlider.getAttribute('min'), '0');
    assert.equal(await effortSlider.getAttribute('max'), String(labels.length - 1));
    assert.equal(await effortSlider.getAttribute('step'), '1');
    assert.equal(await effortSlider.inputValue(), String(labels.indexOf(selectedEffort)));
    assert.equal(await effortSlider.getAttribute('aria-valuetext'), selectedEffort);
  };
  const checkCompactModelTrigger = async () => {
    const size = await settings.evaluate((field) => {
      const model = field.querySelector('.agent-settings-model');
      const effort = field.querySelector('.agent-settings-effort');
      return {
        field: field.getBoundingClientRect().width,
        clipped: model.scrollWidth > model.clientWidth + 1,
        order:
          !effort || model.getBoundingClientRect().right <= effort.getBoundingClientRect().left,
      };
    });
    assert.equal(size.clipped, false, 'The selected model label fits its compact trigger.');
    assert.equal(size.order, true, 'Model and effort appear in order inside the same trigger.');
    return size.field;
  };
  const checkModelPopup = async () => {
    if (await settingsPanel.count()) await settlePanel();
    const geometry = await modelList.evaluate((menu) => {
      const box = menu.getBoundingClientRect();
      return {
        width: box.width,
        bounded:
          box.left >= 7 &&
          box.right <= window.innerWidth - 7 &&
          box.top >= 7 &&
          box.bottom <= window.innerHeight - 7,
        horizontalOverflow: menu.scrollWidth > menu.clientWidth + 1,
        clipped: [...menu.querySelectorAll('.select-option strong')]
          .filter((label) => {
            return (
              label.scrollWidth > label.clientWidth + 1 ||
              label.scrollHeight > label.clientHeight + 1
            );
          })
          .map((label) => label.textContent),
      };
    });
    assert.equal(geometry.bounded, true, 'The model popup stays inside the viewport margins.');
    assert.equal(geometry.horizontalOverflow, false, 'The model popup has no horizontal overflow.');
    assert.deepEqual(
      geometry.clipped,
      [],
      'Model names remain fully visible, including beside a scrollbar.',
    );
    return geometry.width;
  };
  const assertNoEffortChoices = async ({ allowDisabled = false } = {}) => {
    await waitForAsync(
      page,
      (allowDisabled) => {
        const picker = document.querySelector('.agent-settings-trigger');
        return (
          !picker?.querySelector('.agent-settings-effort') || (allowDisabled && picker.disabled)
        );
      },
      allowDisabled,
    );
    if (allowDisabled && (await effortLabel.count()))
      assert.equal(await settings.isDisabled(), true);
    else assert.equal(await effortLabel.count(), 0);
    assert.equal(await page.getByText('Default effort', { exact: true }).count(), 0);
    assert.equal(await page.getByText('No reasoning effort', { exact: true }).count(), 0);
    assert.equal(await effortSlider.count(), 0);
  };
  const submitEffort = async (expected) => {
    const count = (await submissions()).length;
    await send.click();
    await waitForAsync(
      page,
      (count) => window.effortFixture.submissions.length === count + 1,
      count,
    );
    assert.equal((await submissions()).at(-1).effort, expected);
  };
  const assertSendBlocked = async () => {
    assert.equal(await send.isDisabled(), true);
    const count = (await submissions()).length;
    await input.press('Enter');
    assert.equal((await submissions()).length, count, 'Enter cannot bypass model discovery.');
  };

  await page.getByPlaceholder('Loading models…', { exact: true }).waitFor();
  await assertNoEffortChoices();
  await main.evaluate((element) => (element.style.width = '328px'));
  const loadingHeight = await composerHeight();
  assert.equal(await availability.count(), 0);
  assert.equal(
    await input.getAttribute('aria-describedby'),
    await composer.getByRole('status').getAttribute('id'),
  );
  await input.fill('Explain ripple');
  assert.equal((await modelLabel.textContent()).trim(), 'Loading model…');
  assert.equal(await composerHeight(), loadingHeight);
  assert.equal((await snapshot()).effort, 'medium', 'New preferences default to medium.');
  await assertNoEffortChoices();
  await assertSendBlocked();
  const initialDeadline = Date.now() + 10000;
  while (!releaseCodex) {
    assert.ok(Date.now() < initialDeadline, 'Codex model discovery did not start.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  releaseCodex();
  await page.getByPlaceholder('Work with Codex', { exact: true }).waitFor();
  assert.equal(await composerHeight(), loadingHeight, 'Model loading preserves composer height.');
  assert.equal(await settings.count(), 1);
  assert.equal(await page.getByRole('combobox', { name: 'Choose model', exact: true }).count(), 0);
  assert.equal(
    await page.getByRole('combobox', { name: 'Reasoning effort', exact: true }).count(),
    0,
  );
  await checkCompactModelTrigger();
  await settings.click();
  await assertEffortChoices(
    ['None', 'Minimal', 'Low', 'Medium', 'High', 'Extra high', 'Max', 'Ultra'],
    'GPT-6.3 Astra',
    'Medium',
  );
  const checkEffortPlacement = async () => {
    const menuBox = await settingsPanel.boundingBox();
    const sliderBox = await effortSlider.boundingBox();
    const fieldBox = await settings.boundingBox();
    const viewport = page.viewportSize();
    const expectedLeft = Math.max(
      8,
      Math.min(fieldBox.x + fieldBox.width - menuBox.width, viewport.width - menuBox.width - 8),
    );
    assert.ok(
      Math.abs(menuBox.x - expectedLeft) < 1,
      'The settings popup aligns its right edge to the trigger within viewport bounds.',
    );
    assert.ok(Math.abs(fieldBox.y - menuBox.y - menuBox.height - 8) < 1);
    assert.ok(menuBox.x >= 7 && menuBox.x + menuBox.width <= viewport.width - 7);
    assert.ok(menuBox.y >= 7 && menuBox.y + menuBox.height <= viewport.height - 7);
    assert.ok(
      sliderBox.x >= menuBox.x && sliderBox.x + sliderBox.width <= menuBox.x + menuBox.width,
    );
  };
  await checkEffortPlacement();
  const effortBox = await settingsPanel.boundingBox();
  assert.equal(effortBox.width, 208);
  const strengthLabel = await settingsPanel.locator('.agent-effort-label').boundingBox();
  const modelRow = await modelBranch.boundingBox();
  const scaleTrack = await effortSlider.boundingBox();
  assert.ok(strengthLabel.y >= modelRow.y);
  assert.ok(modelRow.width <= scaleTrack.width - 24);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await settingsPanel.evaluate((panel) => {
    panel.dataset.resizes = '0';
    panel.addEventListener('transitionrun', (event) => {
      if (event.target === panel && event.propertyName === 'height')
        panel.dataset.resizes = String(Number(panel.dataset.resizes) + 1);
    });
  });
  await settingsPanel.locator('.agent-effort-label').click();
  await panelList.waitFor();
  const settlePanel = async () => {
    await settingsPanel.evaluate(async (panel) => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // The pointer can cross the Back row while the panel resizes, cancelling its hover transition.
      const animations = panel
        .getAnimations({ subtree: true })
        .filter(
          (animation) =>
            animation.effect.target === panel || animation.animationName === 'agent-picker-enter',
        );
      await Promise.all(animations.map((animation) => animation.finished));
    });
  };
  await settlePanel();
  assert.equal(await effortSlider.isVisible(), false);
  const panelBox = await settingsPanel.boundingBox();
  assert.equal(panelBox.width, effortBox.width);
  assert.equal(panelBox.x, effortBox.x);
  assert.equal(panelBox.y + panelBox.height, effortBox.y + effortBox.height);
  const listBox = await panelList.boundingBox();
  assert.ok(Math.abs(listBox.x - panelBox.x - 1) < 1);
  const backBox = await back.boundingBox();
  const arrow = await back.locator('svg').boundingBox();
  const check = await panelList
    .locator('[aria-selected="true"] .select-option-check')
    .boundingBox();
  assert.ok(Math.abs(arrow.x + arrow.width / 2 - check.x - check.width / 2) < 1);
  const backLabel = back.getByText('Choose model', { exact: true });
  const firstModel = panelList.locator('.select-option strong').first();
  assert.ok(Math.abs((await backLabel.boundingBox()).x - (await firstModel.boundingBox()).x) < 1);
  assert.ok(backBox.width >= listBox.width - 8);
  assert.ok(backBox.x >= panelBox.x && backBox.x < panelBox.x + 8);
  assert.ok(backBox.y >= panelBox.y && backBox.y + backBox.height <= listBox.y);
  assert.ok(Math.abs(listBox.y + listBox.height - panelBox.y - panelBox.height + 1) < 1);
  assert.ok(Math.abs(listBox.width - panelBox.width + 2) < 1);
  const beforeBack = await snapshot();
  await modelBranch.press('ArrowDown');
  await backLabel.click({ position: { x: 12, y: 8 } });
  assert.deepEqual(await snapshot(), beforeBack);
  assert.ok(await effortSlider.isVisible());
  await panelList.waitFor({ state: 'hidden' });
  await settlePanel();
  assert.equal(await settingsPanel.getAttribute('data-resizes'), '2');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await modelBranch.press('Enter');
  await panelList.waitFor();
  await settlePanel();
  assert.equal(await settingsPanel.getAttribute('data-resizes'), '2');
  await modelBranch.press('Tab');
  assert.ok(await back.evaluate((button) => document.activeElement === button));
  await back.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  assert.ok(await panelList.isVisible());
  await page.keyboard.press('Enter');
  await panelList.waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(), beforeBack);
  await settlePanel();
  await page.emulateMedia({ reducedMotion: null });
  await checkEffortPlacement();
  assert.ok(modelRow.y + modelRow.height <= scaleTrack.y);
  assert.ok(
    Math.abs(modelRow.x + modelRow.width / 2 - scaleTrack.x - scaleTrack.width / 2) < 1,
    'The model and scale share the same center line.',
  );
  const effortScreenshot = await page.evaluate(() => {
    const boxes = [
      document.querySelector('.composer').getBoundingClientRect(),
      document
        .querySelector('dialog[aria-label="Model and reasoning effort"]')
        .getBoundingClientRect(),
    ];
    const x = Math.max(0, Math.floor(Math.min(...boxes.map((box) => box.left)) - 8));
    const y = Math.max(0, Math.floor(Math.min(...boxes.map((box) => box.top)) - 8));
    return {
      x,
      y,
      width: Math.min(innerWidth, Math.ceil(Math.max(...boxes.map((box) => box.right)) + 8)) - x,
      height: Math.min(innerHeight, Math.ceil(Math.max(...boxes.map((box) => box.bottom)) + 8)) - y,
    };
  });
  await page.screenshot({
    path: `${uiOutput}/model-and-effort.png`,
    clip: effortScreenshot,
  });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await settingsPanel.screenshot({
    path: `${uiOutput}/model-and-effort-dark.png`,
    animations: 'disabled',
  });
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.documentElement.style.setProperty('--font-step', '4px'));
  await settings.click();
  await checkEffortPlacement();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 360, height: 740 });
  await settings.click();
  await checkEffortPlacement();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => document.documentElement.style.removeProperty('--font-step'));
  await main.evaluate((element) => (element.style.width = ''));
  await submitEffort('medium');
  assert.equal((await submissions()).at(-1).model, 'fixture/full');
  await chooseEffort('High');
  for (const [label, value] of [
    ['Max', 'max'],
    ['Ultra', 'ultra'],
  ]) {
    await chooseEffort(label);
    await submitEffort(value);
  }

  await settings.press('Enter');
  await effortSlider.focus();
  for (const key of ['Home', 'ArrowLeft', 'Escape']) {
    await effortSlider.dispatchEvent('keydown', { key, code: key, keyCode: 229 });
    await effortSlider.dispatchEvent('keydown', { key, code: key, isComposing: true });
    assert.equal(await settings.getAttribute('aria-expanded'), 'true');
    assert.equal(await panelList.count(), 0);
    assert.equal((await snapshot()).effort, 'ultra');
  }
  await effortSlider.press('Home');
  await waitEffort('None');
  await effortSlider.press('ArrowRight');
  await waitEffort('Minimal');
  await effortSlider.press('End');
  await waitEffort('Ultra');
  await effortSlider.press('ArrowLeft');
  await waitEffort('Max');

  const track = await effortSlider.boundingBox();
  const maxTick = await effortTicks.and(page.locator('[title="Max"]')).boundingBox();
  const lowTick = await effortTicks.and(page.locator('[title="Low"]')).boundingBox();
  const trackY = track.y + track.height / 2;
  await page.mouse.move(maxTick.x + maxTick.width / 2, trackY);
  await page.mouse.down();
  await page.mouse.move(lowTick.x + lowTick.width / 2, trackY, { steps: 12 });
  await page.mouse.up();
  await waitEffort('Low');
  assert.equal((await snapshot()).effort, 'low');
  assert.equal(await effortSlider.getAttribute('aria-valuetext'), 'Low');
  assert.equal(await settings.getAttribute('aria-expanded'), 'true');
  await closeSettings();
  assert.ok(await settings.evaluate((field) => document.activeElement === field));
  await chooseEffort('Medium');
  await settings.press('Enter');
  await effortSlider.press('Tab');
  assert.equal(await settingsPanel.count(), 0);
  await openModelList();
  await input.click();
  assert.equal(await settingsPanel.count(), 0);
  assert.equal(await panelList.count(), 0);
  await input.focus();
  const beforeIme = (await submissions()).length;
  await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229 });
  await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true });
  await input.press('Shift+Enter');
  assert.equal((await submissions()).length, beforeIme);
  await input.press('Enter');
  assert.equal((await submissions()).length, beforeIme + 1);
  assert.equal((await submissions()).at(-1).effort, 'medium');

  await chooseEffort('Ultra');
  await openModelList();
  const currentModel = panelList.getByRole('option', { name: 'GPT-6.3 Astra', exact: true });
  assert.equal(await currentModel.getAttribute('aria-selected'), 'true');
  await settlePanel();
  const originalPanel = await settingsPanel.elementHandle();
  await modelBranch.press('Home');
  await modelBranch.press('ArrowDown');
  await modelBranch.press('Enter');
  assert.equal((await snapshot()).model, 'fixture/three');
  await waitEffort('Medium');
  await settlePanel();
  assert.ok(await originalPanel.evaluate((panel) => panel.isConnected));
  assert.equal(await panelList.count(), 0);
  await assertEffortChoices(['Low', 'Medium', 'High'], 'GPT-6.2 Terra', 'Medium');
  assert.ok(await effortSlider.evaluate((slider) => document.activeElement === slider));
  assert.equal(
    (await snapshot()).effort,
    'ultra',
    'An incompatible model does not overwrite the saved choice.',
  );
  await submitEffort('medium');
  await chooseModel('GPT-6.3 Astra');
  await waitEffort('Ultra');
  await chooseModel('GPT-6 Sol');
  await assertNoEffortChoices();
  await openModelList();
  assert.equal(await panelList.count(), 0);
  assert.equal(
    await settingsList
      .getByRole('option', { name: 'GPT-6 Sol', exact: true })
      .getAttribute('aria-selected'),
    'true',
  );
  await closeSettings();
  await submitEffort(null);

  await chooseModel('GPT-6.3 Astra');
  await waitEffort('Ultra');
  await patch({ available: false, agentAvailabilityKnown: false });
  assert.equal(await availability.count(), 0);
  assert.equal(await availability.getByRole('button', { name: 'Agent settings' }).count(), 0);
  await patch({ agentAvailabilityKnown: true });
  await availability.getByText('Codex is unavailable.', { exact: true }).waitFor();
  const agentSettings = availability.getByRole('button', { name: 'Agent settings', exact: true });
  await agentSettings.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.effortFixture.settingsOpens), ['codex']);
  assert.ok(await input.evaluate((field) => document.activeElement === field));
  await assertNoEffortChoices({ allowDisabled: true });
  assert.equal(await settings.isDisabled(), true);
  assert.equal(await send.isDisabled(), true);
  const beforeUnavailable = (await submissions()).length;
  await input.press('Enter');
  assert.equal((await submissions()).length, beforeUnavailable);
  // The shared Home composer creates local projects and must remain usable
  // without any installed or connected Agent.
  await patch({ requiresAgent: false });
  assert.equal(await availability.count(), 0);
  await submitEffort(null);
  await patch({ requiresAgent: true });
  await assertSendBlocked();
  await patch({ available: true, busy: true });
  await assertNoEffortChoices({ allowDisabled: true });
  assert.equal(await settings.isDisabled(), true);
  await input.press('Enter');
  assert.equal((await submissions()).length, beforeUnavailable + 1);
  await patch({ busy: false });
  await waitEffort('Ultra');

  // A delayed new-provider catalog must not expose the old provider's efforts.
  await patch({ provider: 'pi', model: '' });
  await assertNoEffortChoices();
  await assertSendBlocked();
  const deadline = Date.now() + 10000;
  while (!releasePi) {
    assert.ok(Date.now() < deadline, 'Pi model discovery did not start.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  releasePi();
  await waitEffort('High');
  assert.equal((await snapshot()).effort, 'high');
  await patch({ effort: 'medium' });
  await waitEffort('High');
  await submitEffort('high');
  assert.equal((await snapshot()).effort, 'medium');
  await settings.click();
  await assertEffortChoices(['Off', 'High', 'Max'], 'Pi reasoning', 'High');
  await page.keyboard.press('Escape');
  await chooseModel('Pi reasoning');
  await chooseEffort('Off');
  await submitEffort('off');
  assert.equal((await submissions()).at(-1).model, 'fixture/pi');
  await chooseModel('Common name · two/shared');
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, 'two/shared');
  await openModelList();
  assert.deepEqual(await modelList.getByRole('option').allTextContents(), [
    'Pi reasoning',
    'Common name · one/shared',
    'Common name · two/shared',
    'DeepSeek V4.1 Flash',
    'DeepSeek V4 Pro',
  ]);
  await modelList.getByRole('option', { name: 'DeepSeek V4 Pro', exact: true }).click();
  await closeSettings();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, 'deepseek/deepseek-v4-pro');
  await patch({ provider: 'claude', model: '' });
  await assertSendBlocked();
  await openModelList();
  const claudeSonnet = modelList.getByRole('option', { name: 'claude-sonnet-4-6', exact: true });
  await claudeSonnet.waitFor();
  assert.equal(await modelList.getByRole('option', { name: 'Default', exact: true }).count(), 0);
  assert.deepEqual(await modelList.getByRole('option').allTextContents(), [
    'claude-sonnet-4-6',
    'claude-haiku-4-5-20251001',
  ]);
  await checkModelPopup();
  await claudeSonnet.click();
  await checkCompactModelTrigger();
  await assertEffortChoices(['Low', 'Medium', 'High'], 'claude-sonnet-4-6', 'Medium');
  await closeSettings();
  await waitEffort('Medium');
  await submitEffort('medium');
  assert.equal((await submissions()).at(-1).model, 'claude-sonnet-4-6');
  await chooseEffort('Low');
  await chooseModel('claude-haiku-4-5-20251001');
  assert.equal((await modelLabel.textContent()).trim(), 'claude-haiku-4-5-20251001');
  await assertNoEffortChoices();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, 'claude-haiku-4-5-20251001');
  await patch({ provider: 'pi', model: '' });
  await waitEffort('Off');
  await submitEffort('off');
  await patch({ provider: 'claude', model: 'claude-sonnet-4-6' });
  await waitEffort('Low');
  await submitEffort('low');
  await patch({ provider: 'deepseek', model: '' });
  await waitForAsync(
    page,
    () => document.querySelector('.agent-settings-model')?.textContent === 'DeepSeek Flash',
  );
  await waitEffort('High');
  await settings.click();
  await assertEffortChoices(['Provider default', 'High'], 'DeepSeek Flash', 'High');
  await checkEffortPlacement();
  await closeSettings();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, catalogs.deepseek.defaultModel);
  assert.equal((await submissions()).at(-1).deepseekReasoningEffort, undefined);
  await chooseEffort('Provider default');
  await waitEffort('Provider default');
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).deepseekReasoningEffort, '');
  assert.equal((await snapshot()).agentEfforts.pi, 'off');
  await chooseModel('Configured model');
  const retryReasoning = page.getByRole('button', { name: 'Retry reasoning options', exact: true });
  await retryReasoning.waitFor();
  await assertNoEffortChoices();
  await assertSendBlocked();
  await input.dispatchEvent('compositionstart');
  await retryReasoning.dispatchEvent('click');
  assert.equal(deepseekReasoningRequests, 1);
  await input.dispatchEvent('compositionend');
  await retryReasoning.click();
  assert.equal(await input.evaluate((field) => document.activeElement === field), true);
  await page.getByPlaceholder('Loading reasoning options…', { exact: true }).waitFor();
  await assertSendBlocked();
  const reasoningDeadline = Date.now() + 10000;
  while (!releaseDeepSeekReasoning) {
    assert.ok(Date.now() < reasoningDeadline, 'DeepSeek reasoning retry did not start.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(deepseekReasoningRequests, 2);
  releaseDeepSeekReasoning();
  await waitEffort('Maximum native');
  await settings.click();
  await assertEffortChoices(['Maximum native'], 'Configured model', 'Maximum native');
  await closeSettings();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, catalogs.deepseek.models[1].id);
  assert.equal((await submissions()).at(-1).deepseekReasoningEffort, undefined);
  await chooseModel('DeepSeek Flash');
  await waitEffort('Provider default');
  assert.equal(deepseekReasoningRequests, 2);
  await chooseModel('Plain DeepSeek model');
  await waitForAsync(page, () => !document.querySelector('[aria-label="Send message"]').disabled);
  await assertNoEffortChoices();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).deepseekReasoningEffort, undefined);
  failCodex = true;
  await patch({ provider: 'codex', model: '' });
  await page.getByPlaceholder('Work with Codex', { exact: true }).waitFor();
  await patch({ composerKey: 1 });
  await page.getByPlaceholder('Work with Codex', { exact: true }).waitFor();
  assert.equal(codexRequests, 1, 'Provider changes and new composers share the startup catalog.');
  await redetect();
  await availability.getByText('Could not load models.', { exact: true }).waitFor();
  await assertNoEffortChoices();
  await assertSendBlocked();
  await main.evaluate((element) => {
    element.style.width = '328px';
  });
  await main.locator('.composer').screenshot({ path: `${uiOutput}/model-retry-328.png` });
  await main.evaluate((element) => {
    element.style.width = '';
  });
  assert.equal(
    (await snapshot()).effort,
    'ultra',
    'Discovery failure preserves the saved preference.',
  );
  await input.focus();
  const beforeRetry = codexRequests;
  const retryCatalog = page.getByRole('button', { name: 'Retry models', exact: true });
  const beforeDraft = await input.inputValue();
  await input.evaluate((field) => field.setSelectionRange(2, 8, 'backward'));
  await input.dispatchEvent('compositionstart');
  await retryCatalog.dispatchEvent('click');
  await settings.click();
  assert.equal(codexRequests, beforeRetry);
  assert.equal(await settingsList.count(), 0);
  assert.equal(await settingsPanel.count(), 0);
  assert.ok(await input.evaluate((field) => document.activeElement === field));
  await input.dispatchEvent('compositionend');
  await retryCatalog.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await settings.dispatchEvent('keydown', { key: 'ArrowDown', keyCode: 229 });
  assert.equal(codexRequests, beforeRetry);
  await settings.press('ArrowDown');
  await modelList.getByRole('option', { name: 'Could not load models.', exact: true }).waitFor();
  assert.equal(codexRequests, beforeRetry);
  await closeSettings();
  failCodex = false;
  holdCodexList = true;
  await retryCatalog.click();
  assert.equal(await input.evaluate((field) => document.activeElement === field), true);
  await settings.press('ArrowDown');
  await loadingOption.waitFor();
  await page.getByPlaceholder('Loading models…', { exact: true }).waitFor();
  assert.equal(await loadingOption.getAttribute('aria-disabled'), 'true');
  assert.equal(await settings.getAttribute('aria-activedescendant'), null);
  await settings.press('Enter');
  assert.ok(await modelList.isVisible());
  assert.equal((await snapshot()).model, '');
  assert.equal(await input.inputValue(), beforeDraft);
  assert.deepEqual(
    await input.evaluate((field) => [
      field.selectionStart,
      field.selectionEnd,
      field.selectionDirection,
    ]),
    [2, 8, 'backward'],
  );
  await assertSendBlocked();
  await page.locator('main').evaluate((element) => {
    element.tabIndex = -1;
    element.focus();
  });
  await releaseModelList();
  await page.getByPlaceholder('Work with Codex', { exact: true }).waitFor();
  await waitEffort('Ultra');
  assert.equal(codexRequests, beforeRetry + 1);
  assert.equal(await availability.count(), 0);
  assert.equal(await settingsList.count(), 0);
  assert.equal(await settingsPanel.count(), 0);
  assert.ok(await page.locator('main').evaluate((element) => document.activeElement === element));
  await submitEffort('ultra');
  assert.equal((await snapshot()).effort, 'ultra');
  const filledHeight = await composerHeight();
  const draftBeforeChoice = await input.inputValue();
  await patch({ model: 'fixture/retired' });
  const chooseModelPrompt = 'Choose an available model to send.';
  await page.getByPlaceholder(chooseModelPrompt, { exact: true }).waitFor();
  assert.equal(await composer.getByRole('status').textContent(), chooseModelPrompt);
  assert.equal(await availability.count(), 0);
  assert.equal(await composerHeight(), filledHeight);
  assert.equal(await input.inputValue(), draftBeforeChoice);
  await assertSendBlocked();
  assert.equal((await snapshot()).model, 'fixture/retired');
  assert.equal((await modelLabel.textContent()).trim(), 'Choose model');
  await assertNoEffortChoices();
  await openModelList();
  assert.equal(await modelList.getByRole('option', { name: 'fixture/retired' }).count(), 0);
  assert.equal(
    await modelList.getByRole('option', { name: /^(GPT-Reserve|Codex Auto Review)$/ }).count(),
    0,
  );
  await checkCompactModelTrigger();
  const wideModelPopupWidth = await checkModelPopup();
  await main.evaluate((element) => (element.style.width = '328px'));
  await checkCompactModelTrigger();
  assert.ok(
    Math.abs((await checkModelPopup()) - wideModelPopupWidth) <= 1,
    'Narrowing the composer does not force the model popup to match the field.',
  );
  const astra = modelList.getByRole('option', { name: 'GPT-6-Astra', exact: true });
  assert.equal(
    await astra.locator('strong').evaluate((label) => {
      const text = document.createRange();
      text.selectNodeContents(label);
      return text.getClientRects().length;
    }),
    1,
    'A narrow composer still shows the model name on one line.',
  );
  await closeSettings();
  await input.fill('');
  const emptyHeight = await composerHeight();
  assert.equal(await input.getAttribute('placeholder'), chooseModelPrompt);
  await openModelList();
  await astra.click();
  await page.getByPlaceholder('Work with Codex', { exact: true }).waitFor();
  assert.equal(await composerHeight(), emptyHeight);
  assert.equal((await modelLabel.textContent()).trim(), 'GPT-6-Astra');
  await checkCompactModelTrigger();
  await input.fill(draftBeforeChoice);
  await submitEffort('medium');
  assert.equal((await submissions()).at(-1).model, 'fixture/gpt-6-astra');
  await main.evaluate((element) => (element.style.width = ''));

  const refreshRequests = codexRequests;
  updatedCodex = true;
  await openModelList();
  await astra.waitFor();
  assert.equal(codexRequests, refreshRequests);
  assert.equal(
    await modelList.getByRole('option', { name: 'GPT-6.2 Astra', exact: true }).count(),
    0,
  );
  await closeSettings();
  holdCodexList = true;
  await redetect();
  await openModelList();
  await loadingOption.waitFor();
  assert.equal(await modelList.getByRole('option').count(), 1);
  assert.equal((await snapshot()).model, 'fixture/gpt-6-astra');
  assert.equal(await input.inputValue(), draftBeforeChoice);
  assert.equal(await send.isDisabled(), true);
  await releaseModelList();
  await waitEffort('Medium');
  await openModelList();
  await modelList.getByRole('option', { name: 'GPT-6.2 Astra', exact: true }).waitFor();
  assert.equal(codexRequests, refreshRequests + 1);
  assert.equal(await modelList.getByRole('option', { name: /refresh|retry/i }).count(), 0);
  const savedModelOption = modelList.getByRole('option', { name: 'GPT-6-Astra', exact: true });
  assert.equal(await savedModelOption.getAttribute('aria-selected'), 'true');
  assert.equal(
    await modelList.evaluate((menu) => {
      const viewportBottom = menu.getBoundingClientRect().top + menu.clientTop + menu.clientHeight;
      const boxes = [...menu.children].map((option) => option.getBoundingClientRect());
      return (
        menu.scrollTop === 0 &&
        boxes[4].bottom <= viewportBottom + 1 &&
        boxes[5].top >= viewportBottom - 1 &&
        menu.scrollHeight > menu.clientHeight
      );
    }),
    true,
    'The model popup opens with room for five rows and scrolls to show the rest.',
  );
  await checkModelPopup();
  await closeSettings();
  await main.evaluate((element) => (element.style.width = '328px'));
  await page.setViewportSize({ width: 360, height: 740 });
  await openModelList();
  await checkModelPopup();
  assert.equal((await settingsPanel.boundingBox()).width, effortBox.width);
  await page.screenshot({ path: `${uiOutput}/model-content-width-360.png` });
  const narrowList = await settingsPanel.boundingBox();
  await back.click();
  await settlePanel();
  const narrowEffort = await settingsPanel.boundingBox();
  assert.equal(narrowEffort.width, narrowList.width);
  assert.equal(narrowEffort.x, narrowList.x);
  assert.equal(narrowEffort.y + narrowEffort.height, narrowList.y + narrowList.height);
  await page.screenshot({ path: `${uiOutput}/model-effort-width-360.png` });
  await closeSettings();
  await page.setViewportSize({ width: 1100, height: 800 });
  await main.evaluate((element) => (element.style.width = ''));
  await openModelList();
  await modelList.hover();
  await page.mouse.wheel(0, 120);
  await waitForAsync(page, () => {
    const menu = document.querySelector('[role="listbox"][aria-label="Choose model"]');
    return menu && menu.scrollTop > 0;
  });
  assert.equal(await modelList.getByRole('option', { name: /^Orion Vision/ }).count(), 0);
  await modelList.getByRole('option', { name: 'GPT-6.2 Astra', exact: true }).click();
  await checkCompactModelTrigger();
  await assertNoEffortChoices();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, 'gpt-6.2-astra');
  await chooseModel('GPT-6.2 Sol');
  assert.equal(codexRequests, refreshRequests + 1);
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, 'gpt-6.2-sol');

  // Explicit redetection replaces the previous catalog, while opening never requests it.
  failCodex = true;
  await redetect();
  await openModelList();
  await modelList.getByRole('option', { name: 'Could not load models.', exact: true }).waitFor();
  assert.equal(await modelList.getByRole('option').count(), 1);
  await closeSettings();
  await availability.getByText('Could not load models.', { exact: true }).waitFor();
  await assertNoEffortChoices();
  await assertSendBlocked();
  await patch({ requiresAgent: false });
  await page.getByRole('status', { name: 'Model list unavailable', exact: true }).waitFor();
  await submitEffort(null);
  failCodex = false;
  await retryCatalog.click();
  await modelLabel.filter({ hasText: 'GPT-6.2 Sol' }).waitFor();
  const reasoningBeforeRestore = deepseekReasoningRequests;
  const [, configured, plain] = catalogs.deepseek.models;
  await patch({ provider: 'deepseek', model: plain.id, requiresAgent: true });
  await modelLabel.filter({ hasText: plain.label }).waitFor();
  await submitEffort(null);
  assert.equal((await submissions()).at(-1).model, plain.id);
  assert.equal(deepseekReasoningRequests, reasoningBeforeRestore);
  await patch({ available: false, model: configured.id });
  await redetect();
  await patch({ available: true });
  await retryReasoning.waitFor();
  await assertSendBlocked();
  await chooseModel('DeepSeek Flash');
  await waitEffort('Provider default');
  assert.deepEqual(preferredModels, [plain.id, configured.id]);
  // The original menu must reach the final concrete choice at the catalog limit.
  await patch({ provider: 'antigravity', model: '' });
  await waitEffort('Medium');
  await openModelList();
  await modelBranch.press('End');
  await waitForAsync(page, () => {
    const activeId = document
      .querySelector('[aria-label="Choose model"][role="combobox"]')
      ?.getAttribute('aria-activedescendant');
    return activeId && document.getElementById(activeId)?.textContent === 'Gemini Hydrogen';
  });
  await modelBranch.press('Enter');
  await waitEffort('High');
  await closeSettings();
  await submitEffort('high');
  assert.equal((await submissions()).at(-1).model, 'gemini-4-hydrogen');
  assert.deepEqual(antigravityQueries, [null, 'gemini-4-hydrogen']);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: combined model picker and discrete effort scale, independent Agent preferences, shared catalogs, DeepSeek reasoning and retry, bounded menus, exact submitted values, offline Home and keyboard/IME behavior.',
  );
} finally {
  await browser.close();
}
