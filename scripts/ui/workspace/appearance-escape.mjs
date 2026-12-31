import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Real Settings and Solder mask controls with renderer-only state.
// No Electron, native files, service, provider or solver is started.
const bundle = await build({
  stdin: {
    contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
      import {defaultRenderSettings} from './components/assembly/render/model-render-settings';
      window.rulers={...defaultRenderSettings,samples:1024,scale:3,rotation:75};
      import SettingsDialog from './components/SettingsDialog';
      import {useAppearance} from './components/useAppearance';
      import SolderMaskColorField from './components/SolderMaskColorField';
      import LoadingSignal from './components/LoadingSignal';
      import {appearanceKey,defaultAppearance,layoutPreferencesKey} from './lib/appearance';
      const savedCanvasPreferences={gridSpacing:2,layoutGridSpacing:1,modelGridSpacing:5,
        leftButtonDrag:'select',schematicLayers:{...defaultAppearance.schematicLayers,pinNames:false}};
      window.resetDefaults={...defaultAppearance,...savedCanvasPreferences};
      localStorage.setItem(appearanceKey,JSON.stringify({...window.resetDefaults,
        motion:'full',separateModes:true}));
      localStorage.setItem(layoutPreferencesKey,JSON.stringify({placementSuggestions:true}));
      localStorage.setItem('openpe.agent-settings.v1',JSON.stringify({followUpMode:'steer',conversationListPinned:true}));
      function Fixture(){
        const [open,setOpen]=useState(null);
        const appearance=useAppearance();
        return <><button onClick={()=>setOpen('appearance')}>Open settings</button>
          <button onClick={()=>setOpen('agents')}>Open agent settings</button>
          <SolderMaskColorField value='#202020' defaultValue='#202020' disabled={false} onChange={()=>{}}/>
          <div className="schematic-agent-status" hidden>
            <LoadingSignal/>
          </div>
          {open&&<SettingsDialog initialSection={open} appearance={appearance}
            agents={[]} detecting={false} error='' onDetect={async()=>{}}
            onClose={()=>{window.settingsClosed++;setOpen(null)}}/>}</>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/appearance-escape-ui-bundle',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const fixture = 'http://openpe.test/';
  await page.route(fixture, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto(fixture);
  await page.evaluate(() => {
    window.settingsClosed = 0;
  });
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const openSettings = page.getByRole('button', { name: 'Open settings', exact: true });
  await openSettings.click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const color = dialog.getByRole('textbox', { name: 'Background', exact: true });
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'full');
  await color.waitFor();
  const switchTo = (name) => dialog.getByRole('tab', { name, exact: true }).click();
  assert.equal(await dialog.locator('.settings-pane-content').count(), 1);
  assert.equal(await dialog.locator('[role="tabpanel"][hidden] :is(button,input,img)').count(), 0);
  await dialog.screenshot({ path: uiOutput + '/settings-appearance.png' });
  const alignment = await dialog.evaluate((settings) => {
    const field = settings.querySelector('.appearance-row .color-field-value');
    const dropdown = settings.querySelector('.appearance-row .select-trigger');
    const center = (node) => {
      const { left, right } = node.getBoundingClientRect();
      return (left + right) / 2;
    };
    return {
      swatch:
        center(field.querySelector('.color-field-swatch > span')) -
        field.getBoundingClientRect().left,
      hex: center(field.querySelector('input')) - center(field),
      arrow: center(field.querySelector('svg')) - center(dropdown.querySelector('.select-chevron')),
    };
  });
  assert.deepEqual(alignment, { swatch: 15, hex: 0, arrow: 0 });
  for (const theme of ['dark', 'light']) {
    const styles = await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      function read(selector, properties) {
        const style = getComputedStyle(document.querySelector(selector));
        return properties.map((property) => style[property]);
      }
      const swatchProperties = ['border', 'borderRadius', 'backgroundColor'];
      const fieldProperties = [
        'height',
        'border',
        'borderRadius',
        'backgroundColor',
        'color',
        'fontFamily',
        'fontSize',
      ];
      return {
        appearanceSwatch: read('[aria-label="Background picker"]', swatchProperties),
        solderMaskSwatch: read('[aria-label="Solder mask color"]', swatchProperties),
        appearanceField: read('.appearance-row .color-field-value', fieldProperties),
        solderMaskField: read('.model-board-mask-color .color-field-value', fieldProperties),
        actionColor: read('.schematic-agent-status .openpe-logo-signal', ['backgroundColor']),
        previewWire: read(`.appearance-preview-surface.${theme} .appearance-preview-canvas i`, [
          'borderTopColor',
        ]),
      };
    }, theme);
    assert.deepEqual(styles.solderMaskSwatch, styles.appearanceSwatch, `${theme} swatch`);
    assert.deepEqual(styles.solderMaskField, styles.appearanceField, `${theme} color field`);
    assert.deepEqual(styles.actionColor, ['rgb(119, 206, 81)']);
    assert.deepEqual(styles.previewWire, ['rgb(71, 147, 60)']);
  }
  const original = await color.inputValue();
  await color.fill('#nope');
  await color.press('Enter');
  assert.equal(await color.getAttribute('aria-invalid'), 'true');
  await color.press('Escape');
  assert.equal(
    await dialog.isVisible(),
    true,
    'Draft Escape must prevent native dialog cancellation.',
  );
  assert.equal(await color.inputValue(), original);
  assert.equal(await color.getAttribute('aria-invalid'), 'false');
  await color.fill('#123456');
  await color.press('Enter');
  assert.equal(
    await dialog.getByLabel('Background picker', { exact: true }).getAttribute('aria-description'),
    '#123456',
  );
  await color.fill('#abcdef');
  await color.press('Escape');
  assert.equal(await color.inputValue(), '#123456', 'Escape restores the accepted dialog color.');
  await dialog.getByRole('radio', { name: 'Dark', exact: true }).check();
  assert.equal(await color.inputValue(), '#202020', 'Dark has its own draft.');
  await switchTo('Home');
  await dialog.screenshot({ path: uiOutput + '/settings-home-dark.png' });
  await switchTo('Theme');
  await color.fill('#314136');
  await color.press('Enter');
  await dialog.getByRole('radio', { name: 'Light', exact: true }).check();
  assert.equal(await color.inputValue(), '#123456', 'Returning to Light restores that draft.');
  for (const name of ['Color palette', 'Interface'])
    assert.ok(await dialog.getByRole('heading', { name, exact: true }).isVisible());
  for (const label of ['Reduce motion', 'Separate light and dark settings', 'Editing mode'])
    assert.equal(await dialog.getByText(label, { exact: true }).count(), 0);
  await switchTo('Home');
  const columns = dialog.getByRole('radiogroup', { name: 'Cards per row', exact: true });
  const choice = (count) => columns.getByRole('radio', { name: String(count), exact: true });
  const layout = dialog.getByRole('radiogroup', { name: 'Content width', exact: true });
  const centered = layout.getByRole('radio', { name: 'Centered' });
  const fullWidth = layout.getByRole('radio', { name: 'Full width' });
  assert.equal(await layout.getByRole('radio').count(), 2);
  assert.ok(await centered.isChecked());
  const [compact, wide] = await layout.locator('.home-page-preview').evaluateAll((pages) =>
    pages.map((preview) => ({
      cards: preview.querySelector('.home-column-preview').getBoundingClientRect().width,
      composer: preview.querySelector('.home-preview-composer').getBoundingClientRect().width,
    })),
  );
  assert.ok(compact.cards < wide.cards);
  assert.ok(compact.composer > 0 && compact.composer === wide.composer);
  assert.equal(await columns.getByRole('radio').count(), 6);
  assert.ok(await choice(3).isChecked());
  assert.deepEqual(
    await columns
      .locator('.home-column-preview')
      .evaluateAll((choices) =>
        choices.map((preview) => [
          getComputedStyle(preview).gridTemplateColumns.split(' ').length,
          preview.childElementCount,
        ]),
      ),
    [1, 2, 3, 4, 5, 6].map((count) => [count, count * 2]),
  );
  await dialog.screenshot({ path: uiOutput + '/settings-home.png' });
  await choice(3).focus();
  await choice(3).dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
  assert.ok(await choice(3).isChecked());
  await choice(3).press('ArrowRight');
  assert.ok(await choice(4).isChecked());
  await choice(6).check();
  assert.ok(await choice(6).isChecked());
  assert.deepEqual(
    await layout
      .locator('.home-column-preview')
      .evaluateAll((grids) =>
        grids.map((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
      ),
    [6, 6],
  );
  await choice(4).check();
  await centered.focus();
  await centered.dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
  assert.ok(await centered.isChecked());
  await centered.press('ArrowRight');
  assert.ok(await fullWidth.isChecked());
  await fullWidth.press('ArrowLeft');
  assert.ok(await centered.isChecked());
  await fullWidth.check();
  await page.waitForFunction(() => document.documentElement.dataset.fullWidth === 'true');
  await dialog.screenshot({ path: uiOutput + '/settings-home-wide.png' });
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.appearance.v1')).homeColumns),
    4,
  );
  await switchTo('Theme');
  assert.equal(await dialog.locator('[aria-label="Interface text size"]').count(), 0);
  await dialog.getByRole('tab', { name: 'Theme', exact: true }).press('ArrowRight');
  const size = dialog.getByRole('spinbutton', {
    name: 'Interface text size',
    exact: true,
    includeHidden: true,
  });
  const originalSize = await size.inputValue();
  await size.fill('999');
  await size.press('Enter');
  assert.equal(await size.getAttribute('aria-invalid'), 'true');
  await size.press('Escape');
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await size.inputValue(), originalSize);
  assert.equal(await size.getAttribute('aria-invalid'), 'false');
  await size.fill('18');
  await size.press('Enter');
  const savedProfiles = await page.evaluate(
    () => JSON.parse(localStorage.getItem('openpe.appearance.v1')).profiles,
  );
  assert.equal(savedProfiles.light.background, null, 'Live text size cannot save a light draft.');
  assert.equal(savedProfiles.dark.background, null, 'Live text size cannot save a dark draft.');
  await size.fill('17');
  await size.press('Escape');
  assert.equal(await size.inputValue(), '18', 'Escape restores the latest committed numeric size.');
  const indentation = dialog.getByRole('combobox', {
    name: 'Source indentation guides',
    exact: true,
  });
  await indentation.scrollIntoViewIfNeeded();
  for (const label of ['Lines', 'Blocks']) {
    await indentation.click();
    await page.getByRole('option', { name: label, exact: true }).click();
    const selected = indentation.locator('.select-value');
    assert.equal(await selected.textContent(), label);
    assert.ok(await selected.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  const reset = dialog.getByRole('button', {
    name: /^Reset /,
  });
  const apply = dialog.locator('footer').getByRole('button', { name: 'Apply', exact: true });
  const done = dialog.locator('footer').getByRole('button', { name: 'Done', exact: true });
  assert.equal(await dialog.locator('footer').getByRole('button', { name: /Reset/ }).count(), 0);
  for (const section of [
    'Workspace',
    'Schematic',
    'Layout',
    'Assembly',
    'Render',
    'Schematic',
    'Agents',
    'Appearance',
    'Fonts',
  ]) {
    await dialog.getByRole('tab', { name: section, exact: true }).click();
    const title = await dialog.getByRole('heading', { level: 3 }).boundingBox();
    assert.equal(await reset.count(), 1);
    const button = await reset.boundingBox();
    assert.ok(button.x >= title.x + title.width);
    assert.ok(Math.abs(button.y + button.height / 2 - title.y - title.height / 2) < 1);
  }
  assert.ok((await apply.boundingBox()).x < (await done.boundingBox()).x);
  await switchTo('Theme');
  assert.equal(await reset.getAttribute('aria-label'), 'Reset theme');
  await reset.focus();
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.equal(
      await reset.evaluate(
        (button, options) =>
          button.dispatchEvent(
            new KeyboardEvent('keydown', {
              bubbles: true,
              cancelable: true,
              key: 'Enter',
              ...options,
            }),
          ),
        composition,
      ),
      false,
      'Reset suppresses activation keys during IME composition.',
    );
    assert.equal(await size.inputValue(), '18');
  }
  await reset.press('Enter');
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'system');
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await color.inputValue(), original);
  assert.equal(await size.inputValue(), '18', 'Theme reset preserves font settings');
  await switchTo('Fonts');
  await reset.click();
  assert.equal(await size.inputValue(), originalSize);
  await switchTo('Home');
  assert.ok(await choice(4).isChecked());
  assert.ok(await fullWidth.isChecked());
  await reset.click();
  assert.ok(await choice(3).isChecked());
  assert.ok(await centered.isChecked());
  await switchTo('Workspace');
  await reset.click();
  await switchTo('Layout');
  await reset.click();
  await switchTo('Appearance');
  await switchTo('Theme');
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.appearance.v1'))),
    await page.evaluate(() => ({ ...window.resetDefaults, leftButtonDrag: 'drag-selected' })),
  );
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.layout-preferences.v1'))),
    { placementSuggestions: false },
  );
  await color.fill('#nope');
  await color.press('Enter');
  assert.equal(await color.getAttribute('aria-invalid'), 'true');
  await reset.click();
  assert.equal(await color.inputValue(), original, 'Reset clears a draft over a default value.');
  assert.equal(await color.getAttribute('aria-invalid'), 'false');
  assert.equal(await page.evaluate(() => window.settingsClosed), 0);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).focus();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await page.evaluate(() => window.settingsClosed),
    1,
    'Escape outside draft controls still closes Settings.',
  );

  await page.evaluate(() => {
    window.appearanceWrites = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'openpe.appearance.v1') window.appearanceWrites++;
      return setItem.call(this, key, value);
    };
  });
  const readPalette = () =>
    page.evaluate(() => ({
      canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim(),
      accent: getComputedStyle(document.documentElement)
        .getPropertyValue('--profile-accent')
        .trim(),
      actionColor: getComputedStyle(
        document.querySelector('.schematic-agent-status .openpe-logo-signal'),
      ).backgroundColor,
      profile: JSON.parse(localStorage.getItem('openpe.appearance.v1')).profiles.shared,
      writes: window.appearanceWrites,
    }));
  const applied = await readPalette();
  const theme = dialog.getByRole('combobox', { name: 'Theme', exact: true });
  await openSettings.click();
  const picker = dialog.getByRole('button', { name: 'Accent color picker', exact: true });
  const accent = dialog.getByRole('textbox', { name: 'Accent color', exact: true });
  const palette = dialog.getByRole('dialog', { name: 'Accent color picker', exact: true });
  const green = palette.getByRole('option', { name: 'Green', exact: true });
  await picker.press('Enter');
  assert.equal(await accent.inputValue(), '#47933c');
  assert.equal(await green.getAttribute('aria-selected'), 'true');
  assert.equal(
    await green.evaluate((node) => getComputedStyle(node).backgroundColor),
    'rgb(71, 147, 60)',
  );
  await page.keyboard.press('Escape');
  await theme.click();
  await page.getByRole('option', { name: 'Graphite', exact: true }).click();
  assert.equal(await color.inputValue(), '#f4f6fa', 'The dialog previews the selected preset.');

  const themeAccent = await accent.inputValue();
  await picker.press('Enter');
  await palette.waitFor();
  assert.equal(await page.locator('input[type=color]').count(), 0);
  assert.equal(await palette.getByRole('option').count(), 12);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  const purple = palette.getByRole('option', { name: 'Purple' });
  assert.equal(await purple.evaluate((node) => node === document.activeElement), true);
  for (const key of ['Enter', 'Escape', ' ']) {
    await purple.dispatchEvent('keydown', { key, keyCode: 229, cancelable: true });
    assert.equal(await palette.isVisible(), true);
    assert.equal(await accent.inputValue(), themeAccent);
  }
  await page.keyboard.press('Enter');
  await palette.waitFor({ state: 'hidden' });
  assert.equal(await accent.inputValue(), '#8054c4');
  assert.equal(await picker.evaluate((node) => node === document.activeElement), true);
  await picker.click();
  assert.equal(await purple.getAttribute('aria-selected'), 'true');
  await dialog.screenshot({ path: `${uiOutput}/settings-color-palette.png` });
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  assert.equal(await dialog.isVisible(), true, 'Escape closes only the palette.');
  await picker.click();
  await green.click();
  assert.equal(await accent.inputValue(), '#47933c');
  await picker.press('Enter');
  await palette.getByRole('button', { name: 'Reset', exact: true }).click();
  assert.equal(await accent.inputValue(), themeAccent);
  await picker.click();
  const plane = palette.getByRole('slider', { name: 'Saturation and brightness' });
  const hue = palette.getByRole('slider', { name: 'Hue' });
  await plane.click();
  await hue.press('Home');
  assert.equal(await accent.inputValue(), '#804040');
  await plane.press('Home');
  assert.equal(await accent.inputValue(), '#808080');
  await hue.click();
  assert.equal(await hue.inputValue(), '180');
  const track = palette.locator('.color-hue');
  const cyan = await track.screenshot();
  const root = page.locator('html');
  const savedAccent = await root.evaluate((node) =>
    node.style.getPropertyValue('--profile-accent'),
  );
  await root.evaluate((node) => node.style.setProperty('--profile-accent', '#ff0099'));
  assert.deepEqual(await track.screenshot(), cyan, 'The hue marker ignores the profile accent.');
  await root.evaluate(
    (node, saved) => node.style.setProperty('--profile-accent', saved),
    savedAccent,
  );
  await hue.fill('120');
  await plane.press('End');
  assert.equal(await accent.inputValue(), '#008000', 'A grey color retains the selected hue.');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await palette.waitFor({ state: 'hidden' });
  assert.equal(await accent.evaluate((node) => node === document.activeElement), true);
  await accent.fill('#73a540');
  await accent.press('Enter');
  await color.fill('#273132');
  await color.dispatchEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    keyCode: 229,
  });
  assert.equal(
    await dialog.getByLabel('Background picker', { exact: true }).getAttribute('aria-description'),
    '#F4F6FA',
  );
  await color.press('Enter');
  assert.deepEqual(
    await readPalette(),
    applied,
    'Picker and HEX edits leave the app palette and storage alone.',
  );

  const foreground = dialog.getByRole('textbox', { name: 'Foreground', exact: true });
  await foreground.fill('#nope');
  await apply.click();
  assert.equal(await foreground.inputValue(), '#nope');
  assert.deepEqual(await readPalette(), applied, 'Apply rejects the complete invalid palette.');
  await done.click();
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await foreground.inputValue(), '#nope');
  assert.deepEqual(await readPalette(), applied, 'Done with invalid HEX does not apply any color.');
  await foreground.fill('#e8ece8');
  const workspace = dialog.getByRole('tab', { name: 'Workspace', exact: true });
  await workspace.click();
  assert.deepEqual(await readPalette(), applied, 'Leaving Appearance retains the pending palette.');
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.equal(
      await apply.evaluate(
        (button, options) =>
          button.dispatchEvent(
            new KeyboardEvent('keydown', {
              bubbles: true,
              cancelable: true,
              key: 'Enter',
              ...options,
            }),
          ),
        composition,
      ),
      false,
    );
    assert.deepEqual(await readPalette(), applied);
  }
  await apply.press('Enter');
  await page.waitForFunction(() => window.appearanceWrites === 1);
  assert.equal(await workspace.getAttribute('aria-selected'), 'true');
  const accepted = await readPalette();
  assert.equal(accepted.canvas, '#273132');
  assert.equal(accepted.accent, '#73a540');
  assert.equal(accepted.actionColor, 'rgb(119, 206, 81)');
  assert.deepEqual(accepted.profile, {
    ...applied.profile,
    preset: 'graphite',
    accent: '#73a540',
    background: '#273132',
    foreground: '#e8ece8',
  });

  await apply.click();
  assert.deepEqual(
    await readPalette(),
    accepted,
    'Repeated Apply leaves saved settings unchanged.',
  );
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  await color.fill('#ffffff');
  await color.press('Enter');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await readPalette(), accepted, 'Closing Settings discards its pending palette.');

  await openSettings.click();
  await dialog.getByRole('radio', { name: 'Light', exact: true }).check();
  await theme.click();
  await page.getByRole('option', { name: 'Paper', exact: true }).click();
  assert.equal(await color.inputValue(), '#f7f1e3');
  await done.click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(
    () =>
      getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() === '#f7f1e3',
  );

  await openSettings.click();
  for (const [mode, surface, ink, accent] of [
    ['light', 'rgb(247, 241, 227)', 'rgb(61, 51, 40)', 'rgb(82, 106, 59)'],
    ['dark', 'rgb(45, 38, 30)', 'rgb(238, 226, 202)', 'rgb(177, 197, 138)'],
  ]) {
    const preview = dialog.locator(`.appearance-preview-surface.${mode}`).last();
    const palette = await preview.evaluate((node) => [
      getComputedStyle(node).backgroundColor,
      getComputedStyle(node).color,
      getComputedStyle(node.querySelector('.appearance-preview-canvas i')).borderTopColor,
    ]);
    assert.deepEqual(palette, [surface, ink, accent], `${mode} Paper preview`);
  }
  await dialog.getByRole('radio', { name: 'Dark', exact: true }).check();
  await page.waitForFunction(
    () =>
      getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() === '#2d261e',
  );

  const render = dialog.getByRole('tab', { name: 'Render', exact: true });
  await page.evaluate(() =>
    localStorage.setItem('openpe.model-render-settings', JSON.stringify(window.rulers)),
  );
  const keyLight = dialog.getByRole('slider', { name: 'Key light intensity' });
  const floor = dialog.getByRole('textbox', { name: 'Floor color' });
  const savedRender = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('openpe.model-render-settings')));
  await switchTo('Workspace');
  await render.click();
  assert.equal(await dialog.getByRole('combobox').count(), 0);
  assert.equal(await floor.inputValue(), '#454b53');
  await dialog.screenshot({ path: `${uiOutput}/render-settings.png` });
  await keyLight.press('ArrowRight');
  await dialog.getByRole('button', { name: 'Key light color picker' }).click();
  await dialog.getByRole('option', { name: 'Purple' }).click();
  await floor.fill('#123');
  await switchTo('Assembly');
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  await color.fill('#171717');
  const beforeRender = await readPalette();
  await apply.click();
  assert.equal(await render.getAttribute('aria-selected'), 'true');
  assert.equal(await floor.inputValue(), '#123');
  assert.deepEqual(await savedRender(), await page.evaluate(() => window.rulers));
  assert.deepEqual(
    await readPalette(),
    beforeRender,
    'An invalid Render draft blocks both palettes.',
  );
  await floor.fill('123456');
  await floor.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, cancelable: true });
  assert.equal(await floor.inputValue(), '123456');
  await apply.click();
  assert.equal(await render.getAttribute('aria-selected'), 'true');
  assert.equal(await floor.inputValue(), '#123456');
  await page.waitForFunction(
    () =>
      getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() === '#171717',
  );
  const custom = await savedRender();
  assert.equal(custom.samples, 1024);
  assert.equal(custom.scale, 3);
  assert.equal(custom.rotation, 75);
  assert.equal(custom.key, 101);
  assert.equal(custom.keyColor, '#8054c4');
  assert.equal(custom.floor, '#123456');
  await done.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await savedRender(), custom);
  await openSettings.click();
  await switchTo('Workspace');
  await render.click();
  assert.equal(await keyLight.inputValue(), '101');
  await reset.click();
  assert.equal(await keyLight.inputValue(), '100');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await savedRender(), custom, 'Closing discards the pending Render reset.');
  await openSettings.click();
  await switchTo('Workspace');
  await render.click();
  await reset.click();
  await done.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(
    await savedRender(),
    await page.evaluate(() => window.rulers),
    'Reset preserves the editor rulers',
  );
  await page.evaluate(() => localStorage.setItem('openpe.model-render-settings', '{"samples":0}'));
  await openSettings.click();
  await switchTo('Workspace');
  await render.click();
  assert.equal(await keyLight.isDisabled(), true);
  assert.deepEqual(await savedRender(), { samples: 0 });
  await reset.click();
  await done.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await savedRender()).samples, 64);
  assert.equal((await savedRender()).floor, null);
  await page.getByRole('button', { name: 'Open agent settings' }).click();
  const agentTab = dialog.getByRole('tab', { name: 'Agents' });
  assert.equal(await agentTab.getAttribute('aria-selected'), 'true');
  assert.ok(await agentTab.evaluate((tab) => tab === document.activeElement));
  assert.equal(await dialog.locator('.settings-pane-content').count(), 1);
  const smart = dialog.getByRole('switch', { name: 'Smart punctuation' });
  await smart.click();
  assert.ok(await smart.isChecked());
  await dialog.getByRole('button', { name: 'Reset agent workflow' }).click();
  assert.equal(await smart.isChecked(), false);
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.agent-settings.v1'))),
    { followUpMode: 'queue', conversationListPinned: true },
  );
  await apply.click();
  assert.equal(await agentTab.getAttribute('aria-selected'), 'true');
  await done.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log(
    'PASS: Settings colors, Escape, Reset, palette drafts, Render preferences, Apply, Done, previews, persistence and IME.',
  );
} finally {
  await browser.close();
}
