import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { assertFooterActions, assertTextAction } from './footer-test-helpers.mjs';

// Compare actual dialog headers and footers in a browser fixture.
const bundle = await build({
  stdin: {
    contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import Chooser from './components/LibraryChooser';
    import Dialog from './components/Dialog';
    import Confirmation from './components/ConfirmationDialog';
    import DrawingSetup from './components/ComponentDrawingSetup';
    import FootprintModels from './components/FootprintModels';
    import RuleSettings from './components/RuleSettings';
    import Settings from './components/SettingsDialog';
    import SpiceChooser from './plugins/spice-simulation/renderer/SpiceModelChooser';
    import{appearanceVariables,defaultAppearance}from'./lib/appearance';
    import{workbenchPCBDesignRules}from'./lib/design-rule-checks';
    const footprint={id:'fixture',models:[]};
    const appearance={appearance:defaultAppearance,update:()=>{},ready:true,error:'',resolvedTheme:'light',
      layoutPreferences:{enabled:false,busy:false,error:'',update:()=>{}}};
    window.theme=value=>{document.documentElement.dataset.theme=value;for(const[key,color]of Object.entries(appearanceVariables(defaultAppearance,value)))document.documentElement.style.setProperty(key,color)};
    function App(){const[mode,setMode]=useState('chooser'),[pendingAction,setPendingAction]=useState(null);window.show=setMode;
      window.finishConfirmation=(close=false)=>{setPendingAction(null);if(close)setMode('generic');};
      if(['generic','compact','wide'].includes(mode))return <Dialog title="Generic" compact={mode==='compact'} wide={mode==='wide'} onClose={()=>{}}>Content</Dialog>;
      if(mode.startsWith('confirm-'))return <Confirmation key={mode} kind={mode.slice(8)} documentTitle="Fixture" pendingAction={pendingAction} error=""
        onCancel={()=>{window.closeChoice='cancel';setMode('generic');}}
        onConfirm={async(saveFirst)=>{window.confirmSaveFirst=saveFirst;window.closeChoice=saveFirst?'save':'discard';setPendingAction(window.closeChoice);}}/>;
      if(mode==='model-setup')return <DrawingSetup initial={{footprintId:'',slot:''}}
        links={[]} slots={()=>[]} blocked={false}
        onClose={()=>setMode('generic')} onAccept={()=>{}} onOpenFootprint={()=>{}}/>;
      if(mode==='spice') return <SpiceChooser component="U1 · LM25017" initialSearch="LM25017" onClose={()=>{}} onBrowse={()=>{}} onChoose={()=>{}} modelIssue={()=>''}/>;
      if(mode==='rules') return <RuleSettings erc={{}} drc={workbenchPCBDesignRules} componentBounds={{}}
        retainedDraft={{current:null}} blockedReason="" onApply={()=>true} onClose={()=>setMode('generic')}/>;
      if(mode==='settings') return <Settings appearance={appearance} agents={[]} detecting={false} error="" onClose={()=>{}} onDetect={async()=>{}}/>;
      if(mode==='models') return <FootprintModels footprint={footprint} active onChange={()=>true}/>;
      return <Chooser key={mode} onClose={()=>{}} onChoose={()=>{}} kind={mode==='chooser'?'symbols':'footprints'}
        label={mode==='assignment'?'Choose component model':mode==='placement'?'Footprint placement':undefined}
        actionLabel={mode==='placement'?'Place':undefined} requireModel={mode==='assignment'}/>;
    }
    createRoot(document.getElementById('root')).render(<App/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  outdir: 'test-results/dialog-style-bundle',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
await mkdir('test-results/dialog-style', { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel: process.platform === 'win32' ? 'msedge' : undefined,
});
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 800 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/libraries/')) {
      if (url.searchParams.has('categories')) return route.fulfill({ json: { categories: [] } });
      const result = { entries: [], libraries: [], total: 0, nextOffset: null };
      if (route.request().headers().accept === 'application/x-ndjson')
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ type: 'result', result }) + '\n',
        });
      return route.fulfill({ json: result });
    }
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.goto('http://localhost');
  await page.evaluate(
    () =>
      (window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) }),
  );
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const file of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: file.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  for (const theme of ['light', 'dark']) {
    for (const width of [1480, 1120, 360]) {
      const styles = [];
      const viewportHeight = width === 1480 ? 1000 : 800;
      await page.setViewportSize({ width, height: viewportHeight });
      for (const [mode, name, action] of [
        ['spice', 'Choose SPICE model', 'Download'],
        ['chooser', 'Components', 'Place'],
        ['footprint', 'Footprints', 'Assign'],
        ['placement', 'Footprint placement', 'Place'],
        ['assignment', 'Choose component model', 'Update'],
        ['settings', 'Settings', 'Done'],
        ['models', 'Component models', 'Done'],
      ]) {
        await page.evaluate((mode) => window.show(mode), mode);
        if (mode === 'models')
          await page.getByRole('button', { name: 'Manage assigned models', exact: true }).click();
        const dialog = page.getByRole('dialog', { name, exact: true });
        await dialog.waitFor();
        await page.evaluate((theme) => window.theme(theme), theme);
        await assertFooterActions(dialog.locator('.dialog-footer'), [action]);
        const style = await dialog.evaluate((element) => {
          const footer = element.querySelector('.dialog-footer'),
            rect = footer.getBoundingClientRect();
          const css = getComputedStyle(footer);
          const primary = footer.querySelector('button.primary');
          const frame = element.getBoundingClientRect();
          const header = element.querySelector('.dialog-header').getBoundingClientRect();
          return {
            headerBand: header.bottom - frame.top,
            footerBand: frame.bottom - rect.top,
            dialogWidth: frame.width,
            dialogHeight: frame.height,
            height: rect.height,
            padding: css.padding,
            action: primary.getAttribute('aria-label'),
            rightInset: rect.right - primary.getBoundingClientRect().right,
            radius: getComputedStyle(primary).borderRadius,
          };
        });
        const context = `${mode} ${theme} at ${width}px`;
        const header = dialog.locator('.dialog-header');
        assert.equal(await header.getByRole('button').count(), 1, context);
        assert.equal(await header.getByRole('button', { name: 'Close dialog' }).count(), 1, context);
        assert.equal(style.action, action, context);
        assert.ok(Math.abs(style.rightInset - 12) < 1, context);
        assert.equal(style.headerBand, 44, `${context}: header matches the editor mode bar`);
        assert.equal(style.footerBand, style.headerBand, `${context}: matching footer`);
        assert.ok(Math.abs(style.dialogWidth - Math.min(1000, width - 48)) < 1);
        assert.ok(Math.abs(style.dialogHeight - Math.min(720, viewportHeight - 48)) < 1);
        styles.push(style);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
        );
        if (width === 1480 || mode === 'chooser')
          await page.screenshot({ path: `test-results/dialog-style/${mode}-${theme}-${width}.png` });
      }
      for (const style of styles.slice(1)) {
        for (const key of ['height', 'dialogWidth', 'dialogHeight', 'padding', 'radius'])
          assert.equal(style[key], styles[0][key]);
      }
      for (const mode of ['generic', 'compact', 'wide']) {
        await page.evaluate((mode) => window.show(mode), mode);
        await page.getByRole('dialog', { name: 'Generic', exact: true }).waitFor();
        const rect = await page.getByRole('dialog').boundingBox();
        assert.ok(Math.abs(rect.width - Math.min(mode === 'compact' ? 360 : 1000, width - 48)) < 1);
        if (mode === 'compact') assert.ok(rect.height < Math.min(720, viewportHeight - 48));
        else assert.ok(Math.abs(rect.height - Math.min(720, viewportHeight - 48)) < 1);
      }
    }
  }
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.evaluate(() => {
    window.show('settings');
    document.documentElement.dataset.textSize = 'extra-large';
  });
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.waitFor();
  const grip = await settings.locator('.dialog-resize-edge[data-direction="e"]').boundingBox();
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 600, y, { steps: 5 });
  await page.mouse.up();
  const compactSettings = await settings.evaluate((dialog) => {
    const pane = dialog.querySelector('.settings-pane:not([hidden])');
    const row = pane.querySelector('.appearance-row');
    return {
      width: dialog.getBoundingClientRect().width,
      columns: getComputedStyle(row).gridTemplateColumns.split(' ').length,
      overflow: pane.scrollWidth - pane.clientWidth,
      iconDisplay: getComputedStyle(dialog.querySelector('.settings-sidebar button svg')).display,
    };
  });
  assert.ok(compactSettings.width < 440);
  assert.equal(compactSettings.columns, 1);
  assert.ok(compactSettings.overflow <= 1);
  assert.equal(compactSettings.iconDisplay, 'none');
  const confirmation = page.getByRole('dialog', { name: 'Save changes', exact: true });
  const footer = confirmation.locator('.dialog-footer');
  const buttonSizes = () =>
    footer.locator('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return { width, height };
      }),
    );
  for (const [kind, width] of [
    ['close-project', 1120],
    ['close', 360],
  ]) {
    await page.setViewportSize({ width, height: 760 });
    await page.evaluate((kind) => window.show(`confirm-${kind}`), kind);
    await confirmation.waitFor();
    const document = confirmation.locator('.dialog-document');
    assert.equal(await document.innerText(), 'Fixture');
    assert.equal(await document.locator('svg').count(), 0);
    await assertFooterActions(footer, ['Discard', 'Save']);
    const idleSizes = await buttonSizes();
    assert.deepEqual(idleSizes[0], idleSizes[1]);
    const cancel = confirmation.getByRole('button', { name: 'Close dialog', exact: true });
    assert.equal(await cancel.evaluate((button) => document.activeElement === button), true);
    await cancel.click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.closeChoice), 'cancel');
    await page.evaluate((kind) => window.show(`confirm-${kind}`), kind);
    await confirmation.getByRole('button', { name: 'Discard', exact: true }).press('Enter');
    assert.equal(await page.evaluate(() => window.confirmSaveFirst), false);
    assert.equal(await page.evaluate(() => window.closeChoice), 'discard');
    await assertFooterActions(footer, [
      { label: 'Discard', title: 'Closing…', text: 'Closing…' },
      'Save',
    ]);
    assert.deepEqual(await buttonSizes(), idleSizes);
    assert.equal(await cancel.isDisabled(), true);
    assert.equal(await confirmation.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await confirmation.isVisible(), true);
    await page.evaluate(() => window.finishConfirmation(true));
    await confirmation.waitFor({ state: 'hidden' });
    await page.evaluate((kind) => window.show(`confirm-${kind}`), kind);
    await confirmation.getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal(await page.evaluate(() => window.closeChoice), 'save');
    await assertFooterActions(footer, [
      'Discard',
      { label: 'Save', title: 'Saving…', text: 'Saving…' },
    ]);
    assert.deepEqual(await buttonSizes(), idleSizes);
    await page.evaluate(() => window.finishConfirmation());
    await confirmation
      .getByRole('button', { name: 'Save', exact: true })
      .filter({ hasText: /^Save$/ })
      .waitFor();
    await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.closeChoice), 'cancel');
  }
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.evaluate(() => window.show('confirm-discard-source'));
  const discard = page.getByRole('dialog', { name: 'Discard Source changes?', exact: true });
  await discard.waitFor();
  await assertFooterActions(discard.locator('.dialog-footer'), ['Cancel', 'Discard']);
  await discard.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await discard.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.show('model-setup'));
  const setup = page.getByRole('dialog', { name: 'Model setup', exact: true });
  await setup.waitFor();
  await assertFooterActions(setup.locator('.dialog-footer'), ['Open Footprint', 'Cancel', 'Continue']);
  await page.setViewportSize({ width: 360, height: 760 });
  const setupFooter = setup.locator('.dialog-footer');
  for (const label of ['Open Footprint', 'Cancel', 'Continue'])
    await assertTextAction(setupFooter.getByRole('button', { name: label, exact: true }), label);
  assert.equal(
    await setupFooter.evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  );
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.evaluate(() => window.show('rules'));
  const rules = page.getByRole('dialog', { name: 'Rules', exact: true });
  await assertFooterActions(rules.locator('.dialog-footer'), ['Reset to default', 'Done']);
  await rules.getByRole('button', { name: 'Reset to default', exact: true }).press('Enter');
  const reset = page.getByRole('dialog', { name: 'Reset rule settings?', exact: true });
  await assertFooterActions(reset.locator('.dialog-footer'), ['Cancel', 'Reset']);
  await reset.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await reset.waitFor({ state: 'hidden' });
  assert.equal(await rules.isVisible(), true);
  assert.deepEqual(errors, []);
  console.log('PASS: text-only dialog footer actions, confirmation behavior, sizing and alignment.');
} finally {
  await browser.close();
}
