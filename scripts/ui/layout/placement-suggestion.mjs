import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { buildRendererFixture } from '../../test-support/renderer.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

const { emptyCircuit } = await tsImport('../../../lib/circuit.ts', import.meta.url);
const { createEmptyPCB } = await tsImport('../../../lib/pcb/layout.ts', import.meta.url);

// Isolated renderer: real pointer dispatch, no Electron, user data or service requests.
const mountRenderer = await buildRendererFixture({
  entry: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
      import LayoutEditor from './components/layout/LayoutEditor';
      import SettingsDialog from './components/SettingsDialog';
      import RawKiCadChat from './components/agent/RawKiCadChat';
      import {useAppearance} from './components/useAppearance';
      import {defaultAgentPreferences} from './lib/workspace-state';
      function Test(){const [board,setBoard]=useState(window.fixture.board);
        const [settings,setSettings]=useState(false);
        const [raw,setRaw]=useState(false);
        const [blocked,setBlocked]=useState(false);
        const [revision,setRevision]=useState(window.revision);
        const appearance=useAppearance();
        window.openLayoutTestSettings=()=>setSettings(true);
        window.blockLayoutTest=()=>setBlocked(true);
        window.refreshLayoutTestRevision=()=>setRevision(window.revision);
        const getRevision=()=>window.revision;
        if(raw) return <RawKiCadChat agents={[]} detecting={false} agentError=""
          onDetect={async()=>{}} preferences={defaultAgentPreferences}
          onExit={async()=>{window.rawExits++;setRaw(false)}}/>;
        return <><LayoutEditor board={board} schematic={window.fixture.schematic} active={!settings}
          showScaleBar={appearance.appearance.showLayoutScaleBar}
          placementSuggestionRevision={appearance.layoutPreferences.enabled && !blocked ? revision : undefined}
          getRevision={getRevision}
          onCommit={next=>{window.lastBoard=next;window.commits++;setBoard(next);return true}}
          annotations={[]} annotationSessionId="selection" onAnnotationsChange={()=>{}}/>
          {settings && <SettingsDialog appearance={appearance} agents={[]} detecting={false}
            error="" onDetect={async()=>{}} onEnterRawMode={async()=>{window.rawEntries++;setRaw(true)}}
            onClose={()=>setSettings(false)}/>}</>}
      createRoot(document.getElementById('root')).render(<Test/>);`,
  frameCss: 'html,body,#root{height:100%;margin:0}.layout-editor{height:100%}',
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const board = {
    ...createEmptyPCB(),
    nets: [{ id: 'signal', name: 'Signal' }],
    graphics: [
      { x: 12, y: 26 },
      { x: 38, y: 26 },
      { x: 38, y: 41 },
      { x: 12, y: 41 },
    ].map((start, i, corners) => ({
      id: 'edge-' + i,
      layer: 'Edge.Cuts',
      width: 0.05,
      start,
      end: corners[(i + 1) % corners.length],
    })),
    footprints: [20, 30].map((x, index) => ({
      id: 'R' + (index + 1),
      x,
      y: 20,
      symbolId: null,
      libraryId: 'Test:Placement',
      reference: 'R' + (index + 1),
      value: '1k',
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [
        {
          id: 'pad-' + index,
          number: '1',
          x: 0,
          y: 0,
          rotation: 0,
          type: 'smd',
          shape: 'rect',
          size: { x: 1, y: 1 },
          netId: 'signal',
        },
      ],
    })),
  };
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.addInitScript(
    (fixture) => {
      window.fixture = fixture;
      window.lastBoard = fixture.board;
      window.commits = 0;
      window.revision = 0;
      window.rawEntries = 0;
      window.rawExits = 0;
    },
    { board, schematic: emptyCircuit() },
  );
  const load = async () => {
    await page.goto('http://localhost');
    await mountRenderer(page);
  };
  await load();
  const canvas = page.getByTestId('layout-canvas');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const settingsTab = (name) => settings.getByRole('tab', { name, exact: true });
  const workspace = settings.getByRole('tabpanel', { name: 'Workspace', exact: true });
  const settingsSwitch = workspace.getByRole('switch', {
    name: 'Show placement suggestions',
    exact: true,
  });
  const scaleBar = page.getByRole('img', { name: /^Layout scale:/, includeHidden: true });
  const scaleSwitch = workspace.getByRole('switch', { name: 'Show scale bar' });
  const subsheets = workspace.getByRole('switch', { name: 'Show subsheet previews' });
  const shadows = canvas.locator('[data-suggested-footprint]');
  const commits = () => page.evaluate(() => window.commits);
  const marquee = async () => {
    const [start, end] = await canvas.evaluate((svg) =>
      [
        [17, 17],
        [33, 23],
      ].map(([x, y]) => {
        const at = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
        return [at.x, at.y];
      }),
    );
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end, { steps: 4 });
    await page.mouse.up();
  };
  await canvas.waitFor();
  await scaleBar.waitFor();
  await marquee();
  assert.equal(await shadows.count(), 0);
  await canvas.press('Tab');
  assert.ok(!(await canvas.evaluate((svg) => document.activeElement === svg)));
  assert.equal(await commits(), 0);
  await page.evaluate(() => window.openLayoutTestSettings());
  await settingsTab('Appearance').waitFor();
  assert.equal(
    await settings.getByRole('switch', { name: 'Show placement suggestions' }).count(),
    0,
  );
  await settingsTab('Appearance').press('ArrowDown');
  await workspace.waitFor();
  assert.equal(await workspace.getByRole('combobox').count(), 1);
  assert.equal(await workspace.getByRole('switch').count(), 1);
  assert.ok(await subsheets.isChecked());
  assert.equal(await settingsSwitch.count(), 0);
  assert.deepEqual(await workspace.getByRole('tab').allTextContents(), [
    'Schematic',
    'Layout',
    'Assembly',
    'Render',
  ]);
  await settingsTab('Schematic').press('ArrowRight');
  assert.equal(await settingsTab('Layout').getAttribute('aria-selected'), 'true');
  assert.equal(await workspace.getByRole('switch').count(), 2);
  assert.ok(await scaleSwitch.isChecked());
  await scaleSwitch.click();
  await scaleBar.waitFor({ state: 'detached' });
  await settingsTab('Workspace').dispatchEvent('keydown', { key: 'End', keyCode: 229 });
  assert.equal(await settingsTab('Workspace').getAttribute('aria-selected'), 'true');
  await settingsTab('Workspace').press('End');
  assert.equal(await settingsTab('Agents').getAttribute('aria-selected'), 'true');
  assert.equal(await settings.getByRole('combobox').count(), 1);
  await settings.getByRole('button', { name: 'Detect agents', exact: true }).waitFor();
  await settingsTab('Workspace').click();
  assert.equal(await settingsSwitch.getAttribute('aria-checked'), 'false');
  await settingsSwitch.click();
  assert.equal(await settingsSwitch.getAttribute('aria-checked'), 'true');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  await marquee();
  await shadows.first().waitFor();
  assert.equal(await shadows.count(), 2);
  assert.equal(await commits(), 0);
  assert.ok(await page.getByText('Tab to apply placement', { exact: true }).isVisible());
  for (const modifiers of [
    { shiftKey: true },
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ]) {
    await canvas.dispatchEvent('keydown', { key: 'Tab', ...modifiers });
    assert.equal(await commits(), 0);
  }
  await page.evaluate(() => window.revision++);
  await canvas.press('Tab');
  assert.equal(await commits(), 0, 'A live revision change prevents a stale apply.');
  await page.evaluate(() => window.refreshLayoutTestRevision());
  await shadows.first().waitFor({ state: 'detached' });
  await marquee();
  await shadows.first().waitFor();
  const positions = await shadows.evaluateAll((elements) =>
    elements.map((element) => {
      const line = element.querySelector('line');
      return [Number(line.getAttribute('x2')), Number(line.getAttribute('y2'))];
    }),
  );
  assert.ok(positions.every(([x, y]) => x > 12.5 && x < 37.5 && y > 26.5 && y < 40.5));
  await canvas.press('Tab');
  assert.equal(await commits(), 1);
  assert.deepEqual(
    await page.evaluate(() => window.lastBoard.footprints.map(({ x, y }) => [x, y])),
    positions,
  );
  assert.equal(await shadows.count(), 0);
  await canvas.press('Tab');
  assert.equal(await commits(), 1);

  await load();
  await canvas.waitFor();
  await page.evaluate(() => window.openLayoutTestSettings());
  await settingsTab('Workspace').click();
  await settingsTab('Layout').click();
  await settingsSwitch.waitFor();
  assert.equal(await scaleSwitch.isChecked(), false);
  assert.equal(await scaleBar.count(), 0);
  assert.equal(await settingsSwitch.getAttribute('aria-checked'), 'true');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await marquee();
  await shadows.first().waitFor();
  await page.evaluate(() => window.blockLayoutTest());
  await shadows.first().waitFor({ state: 'detached' });
  await canvas.press('Tab');
  assert.equal(await commits(), 0);

  await page.evaluate(() => window.openLayoutTestSettings());
  await settingsTab('Workspace').click();
  const categories = settings.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab');
  assert.deepEqual(await categories.allTextContents(), ['Appearance', 'Workspace', 'Agents']);
  await settingsTab('Workspace').press('End');
  assert.equal(await settingsTab('Agents').getAttribute('aria-selected'), 'true');
  await settingsTab('Agents').press('ArrowUp');
  assert.equal(await settingsTab('Workspace').getAttribute('aria-selected'), 'true');
  assert.equal(await settingsTab('Schematic').getAttribute('aria-selected'), 'true');
  assert.ok(await subsheets.isChecked());
  await subsheets.click();
  assert.equal(await workspace.getByRole('combobox', { name: /grid spacing/i }).count(), 0);
  assert.equal(await workspace.getByRole('switch', { name: 'Pin names' }).count(), 0);
  const drag = workspace.getByRole('combobox', { name: 'Left button drag' });
  await drag.click();
  await page.getByRole('option', { name: 'Draw selection rectangle', exact: true }).click();
  const savedPrefs = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('openpe.appearance.v1')));
  assert.equal((await savedPrefs()).leftButtonDrag, 'select');
  await settingsTab('Assembly').click();
  const assembly = workspace.getByRole('tabpanel', { name: 'Assembly', exact: true });
  assert.deepEqual(await assembly.getByRole('heading', { level: 4 }).allTextContents(), [
    'Preview limits',
    'Highlight transparency',
  ]);
  await settingsTab('Layout').click();
  await settingsTab('Agents').click();
  const agents = settings.getByRole('tabpanel', { name: 'Agents', exact: true });
  assert.deepEqual(await agents.getByRole('heading', { level: 4 }).allTextContents(), [
    'Agent workflow',
    'Providers',
  ]);
  const workflow = agents.getByRole('region', { name: 'Agent workflow' });
  const harness = workflow.getByRole('switch', { name: 'OpenPE harness', exact: true });
  const followUps = workflow.getByRole('combobox', { name: 'Messages sent while running' });
  assert.equal(await followUps.count(), 1);
  assert.equal(await harness.count(), 1);
  await settingsTab('Workspace').click();
  assert.equal(
    await workspace.getByRole('switch', { name: 'Show placement suggestions' }).count(),
    1,
  );
  await settingsTab('Workspace').click();
  await settingsTab('Assembly').click();
  const modelPreview = assembly.getByRole('region', { name: 'Preview limits' });
  assert.equal(await modelPreview.getByRole('spinbutton').count(), 3);
  const transparency = assembly.getByRole('group', { name: 'Highlight transparency' });
  assert.equal(await transparency.getByRole('slider').count(), 3);
  const copper = transparency.getByRole('slider', { name: 'Copper layers transparency' });
  assert.equal(await copper.inputValue(), '10');
  await copper.press('ArrowRight');
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.model-transparency'))),
    { highlighted: 28, other: 60, copper: 11 },
  );
  await settingsTab('Appearance').click();
  await settingsTab('Workspace').click();
  await settingsTab('Assembly').click();
  assert.equal(await copper.inputValue(), '11');
  await settings.getByRole('button', { name: 'Reset assembly settings' }).click();
  assert.equal(await copper.inputValue(), '10');
  const fonts = settings.getByRole('tabpanel', { name: 'Fonts' });
  const checkFontMenu = async (label, names) => {
    const trigger = fonts.getByRole('combobox', { name: label, exact: true });
    await trigger.scrollIntoViewIfNeeded();
    await trigger.focus();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await trigger.press('ArrowDown');
    const menu = page.getByRole('listbox', { name: label, exact: true });
    await menu.waitFor();
    assert.equal((await menu.boundingBox()).width, (await trigger.boundingBox()).width);
    assert.deepEqual(await menu.getByRole('option').allTextContents(), names);
    assert.ok(
      await menu
        .locator('strong')
        .evaluateAll((labels) =>
          labels.every((option) => option.scrollWidth === option.clientWidth),
        ),
      `${label} shows complete font names.`,
    );
    await trigger.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  };
  const interfaceFonts = ['System', 'Bahnschrift', 'Arial', 'Georgia'];
  for (const width of [1100, 620]) {
    await page.setViewportSize({ width, height: 760 });
    await copper.scrollIntoViewIfNeeded();
    assert.ok(await transparency.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await settings.screenshot({ path: `${uiOutput}/workspace-transparency-` + width + '.png' });
    const previewFields = await Promise.all(
      (await modelPreview.getByRole('spinbutton').all()).map((field) => field.boundingBox()),
    );
    await settingsTab('Agents').click();
    await followUps.scrollIntoViewIfNeeded();
    await workflow.screenshot({ path: `${uiOutput}/agent-workflow-${width}.png` });
    const trigger = await followUps.boundingBox();
    assert.ok(trigger && trigger.width === 128);
    for (const bounds of previewFields) {
      assert.ok(bounds && bounds.width === trigger.width && bounds.height === trigger.height);
      assert.ok(Math.abs(bounds.x - trigger.x) < 1);
    }
    await followUps.press('ArrowDown');
    const popup = page.getByRole('listbox', { name: 'Messages sent while running' });
    await popup.waitFor();
    const bounds = await popup.boundingBox();
    assert.ok(bounds.width === trigger.width && bounds.x >= 0 && bounds.x + bounds.width <= width);
    assert.deepEqual(await popup.locator('[role="option"] strong').allTextContents(), [
      'Queue',
      'Steer',
    ]);
    const options = popup.getByRole('option');
    assert.deepEqual(await options.allTextContents(), ['Queue', 'Steer']);
    assert.match(
      await options.first().getAttribute('aria-description'),
      /after the current task succeeds/,
    );
    assert.match(await options.last().getAttribute('aria-description'), /active Codex turn/);
    await followUps.press('Escape');
    await popup.waitFor({ state: 'hidden' });
    for (const section of [
      'Workspace',
      'Schematic',
      'Layout',
      'Appearance',
      'Theme',
      'Home',
      'Fonts',
    ]) {
      await settingsTab(section).click();
      if (section === 'Appearance' || section === 'Workspace') continue;
      const panel = settings.getByRole('tabpanel', { name: section, exact: true });
      const fields = panel
        .getByRole('combobox')
        .or(panel.getByRole('spinbutton'))
        .or(panel.locator('.color-field-value:visible'));
      await settings.screenshot({
        path: uiOutput + '/settings-' + section.toLowerCase() + '-' + width + '.png',
      });
      for (const field of await fields.all()) {
        const bounds = await field.boundingBox();
        assert.deepEqual(
          bounds && [bounds.width, bounds.height],
          [trigger.width, trigger.height],
          `${await field.getAttribute('aria-label')} at ${width}px`,
        );
        if (width === 1100) assert.ok(Math.abs(bounds.x - trigger.x) < 1);
      }
    }
    await checkFontMenu('Interface font', interfaceFonts);
    await settingsTab('Workspace').click();
    await settingsTab('Assembly').click();
    await settingsTab('Render').click();
    const renderPanel = settings.getByRole('tabpanel', { name: 'Render', exact: true });
    const renderFields = renderPanel
      .getByRole('combobox')
      .or(renderPanel.locator('.color-field-value'));
    for (const field of await renderFields.all()) {
      const bounds = await field.boundingBox();
      assert.deepEqual(bounds && [bounds.width, bounds.height], [trigger.width, trigger.height]);
      if (width === 1100) assert.ok(Math.abs(bounds.x - trigger.x) < 1);
    }
    assert.ok(await renderPanel.evaluate((node) => node.scrollWidth === node.clientWidth));
    await settingsTab('Assembly').click();
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await settingsTab('Appearance').click();
  await settingsTab('Fonts').click();
  const textSize = fonts.getByRole('spinbutton', { name: 'Base text size', exact: true });
  const codeSize = fonts.getByRole('spinbutton', { name: 'Code text size', exact: true });
  const savedTypography = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('openpe.appearance.v1')));
  const waitForUiSize = (size) =>
    page.waitForFunction(
      (expected) => JSON.parse(localStorage.getItem('openpe.appearance.v1'))?.uiSize === expected,
      size,
    );
  await codeSize.fill('24');
  await codeSize.press('Enter');
  await textSize.focus();
  await settingsTab('Fonts').focus();
  assert.equal(
    (await savedTypography()).codeSize,
    24,
    'Visiting the main field retains individual text sizes.',
  );
  await textSize.fill('16');
  await textSize.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  assert.equal((await savedTypography()).uiSize, null);
  await textSize.press('Enter');
  await waitForUiSize(16);
  assert.equal((await savedTypography()).contentSize, 16);
  assert.equal((await savedTypography()).codeSize, 15);
  await textSize.fill('21');
  await textSize.press('Enter');
  assert.equal(await textSize.getAttribute('aria-invalid'), 'true');
  assert.equal((await savedTypography()).uiSize, 16);
  await textSize.press('Escape');
  assert.equal(await textSize.inputValue(), '16');
  await textSize.fill('12');
  await settingsTab('Fonts').focus();
  await waitForUiSize(12);
  assert.equal((await savedTypography()).codeSize, 12);
  await textSize.fill('20');
  await textSize.press('Enter');
  await waitForUiSize(20);
  for (const width of [450, 640, 800]) {
    await page.setViewportSize({ width, height: 760 });
    for (const tab of await categories.all()) {
      await tab.click();
      const panel = settings.locator('.settings-pane:not([hidden])');
      for (const inner of await panel.getByRole('tab').all()) {
        await inner.click();
        assert.ok(
          await inner.evaluate((button) => {
            const label = document.createRange();
            label.selectNodeContents(button);
            return label.getClientRects().length === 1;
          }),
          'Tab labels stay on one line at large text sizes',
        );
        if ((await inner.innerText()) === 'Home') {
          for (const [name, count] of [
            ['Content width', 2],
            ['Cards per row', 6],
          ]) {
            const preview = panel.getByRole('radiogroup', { name });
            assert.equal(await preview.getByRole('radio').count(), count);
            assert.ok(
              await preview.evaluate((choices) => choices.scrollWidth <= choices.clientWidth),
            );
          }
          if (width === 450)
            await settings.screenshot({ path: uiOutput + '/home-large-text-450.png' });
        }
      }
      assert.ok(
        await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        (await tab.innerText()) + ' fits at ' + width + ' px with large text',
      );
    }
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await settingsTab('Appearance').click();
  await settingsTab('Fonts').click();
  await checkFontMenu('Interface font', interfaceFonts);
  await checkFontMenu('Content font', ['Inherit', ...interfaceFonts]);
  await checkFontMenu('Code font', ['System', 'Consolas', 'Courier New']);
  await textSize.fill('15');
  await textSize.press('Enter');
  await waitForUiSize(15);
  await settingsTab('Workspace').click();
  await settingsTab('Assembly').click();
  const surfaceVertices = modelPreview.getByRole('spinbutton', {
    name: 'Surface vertices per operation',
  });
  await surfaceVertices.fill('151234');
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('openpe.model-preview-budget')).surfaceVertices,
    ),
    151234,
  );
  await surfaceVertices.fill('200001');
  assert.match(await modelPreview.getByRole('alert').innerText(), /100,000 to 200,000/);
  await settingsTab('Agents').click();
  await settingsTab('Workspace').click();
  await settingsTab('Assembly').click();
  assert.equal(await surfaceVertices.inputValue(), '200001');
  await surfaceVertices.press('Escape');
  assert.equal(await surfaceVertices.inputValue(), '151234');
  await settings.getByRole('button', { name: 'Reset assembly settings' }).click();
  assert.equal(await surfaceVertices.inputValue(), '200000');
  await settingsTab('Workspace').click();
  await settingsTab('Schematic').click();
  assert.equal(await subsheets.isChecked(), false);
  await settings.getByRole('button', { name: 'Reset schematic settings' }).click();
  assert.equal((await savedPrefs()).leftButtonDrag, 'drag-selected');
  assert.ok(await subsheets.isChecked());
  await settingsTab('Layout').click();
  assert.equal(await scaleSwitch.isChecked(), false);
  assert.ok(await settingsSwitch.isChecked());
  await settings.getByRole('button', { name: 'Reset layout settings' }).click();
  assert.ok(await scaleSwitch.isChecked());
  await scaleBar.waitFor();
  assert.equal((await savedPrefs()).showLayoutScaleBar, undefined);
  assert.equal(await settingsSwitch.getAttribute('aria-checked'), 'false');
  assert.equal(await commits(), 0);
  const assertCompositionGuard = async (toggle) => {
    for (const init of [
      { key: 'Enter', isComposing: true },
      { key: ' ', keyCode: 229 },
    ]) {
      assert.equal(
        await toggle.evaluate((element, { keyCode, ...init }) => {
          const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
          if (keyCode) Object.defineProperty(event, 'keyCode', { value: keyCode });
          element.dispatchEvent(event);
          return event.defaultPrevented;
        }, init),
        true,
      );
    }
  };
  await settingsTab('Agents').click();
  await assertCompositionGuard(harness);
  assert.equal(await page.evaluate(() => window.rawEntries), 0);
  const rawHarness = page.getByRole('main').getByRole('switch', {
    name: 'OpenPE harness',
    exact: true,
  });
  for (const [index, key] of ['Enter', 'Space', null].entries()) {
    if (index) {
      await page.evaluate(() => window.openLayoutTestSettings());
      await settingsTab('Agents').click();
    }
    assert.equal(await harness.getAttribute('aria-checked'), 'true');
    if (key) await harness.press(key);
    else await harness.click();
    await settings.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.rawEntries), index + 1);
    await page.getByRole('heading', { name: 'Direct Mode', exact: true }).waitFor();
    assert.equal(await rawHarness.getAttribute('aria-checked'), 'false');
    if (!index) {
      await assertCompositionGuard(rawHarness);
      assert.equal(await page.evaluate(() => window.rawExits), 0);
    }
    if (key) await rawHarness.press(key);
    else await rawHarness.click();
    await canvas.waitFor();
    assert.equal(await page.evaluate(() => window.rawExits), index + 1);
  }

  assert.deepEqual(errors, []);
  console.log(
    'Show placement suggestions and OpenPE harness: settings order, persistence, preview, keyboard guards and exact placement.',
  );
  await page.close();
} finally {
  await browser.close();
}
