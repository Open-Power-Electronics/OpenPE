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
    import FooterAction from './components/FooterAction';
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
      if(mode==='multi-action')return <Dialog title="Multiple actions" onClose={()=>setMode('generic')}
        footer={<><FooterAction label="Reset to default" variant="secondary" onClick={()=>{}}/>
          <FooterAction label="Cancel" variant="secondary" onClick={()=>setMode('generic')}/>
          <FooterAction label="Apply" onClick={()=>{}}/></>}>Content</Dialog>;
      if(mode==='spice') return <SpiceChooser component="U1 · LM25017" initialSearch="LM25017" onClose={()=>{}} onBrowse={()=>{}} onChoose={()=>{}} modelIssue={()=>''}/>;
      if(mode==='rules') return <RuleSettings erc={{}} drc={workbenchPCBDesignRules} arc={{}} componentBounds={{}}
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
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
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
        await assertFooterActions(
          dialog.locator('.dialog-footer'),
          mode === 'settings' ? ['Reset', 'Apply', action] : [action],
        );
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
  const buttonSizes = (actions = footer) =>
    actions.locator('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const { width, height } = button.getBoundingClientRect();
        return { width, height };
      }),
    );
  async function checkCompactPrompt(dialog) {
    const icon = dialog.locator('.dialog-header > .dialog-icon');
    assert.deepEqual(await icon.evaluate((node) => {
      const style = getComputedStyle(node);
      const graphic = node.firstElementChild.getBoundingClientRect();
      return [graphic.width, graphic.height, style.borderTopWidth, style.borderRadius, style.backgroundColor];
    }), [20, 20, '0px', '0px', 'rgba(0, 0, 0, 0)']);
    const summary = dialog.locator('.dialog-summary');
    const line = await summary.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [range.getClientRects().length, node.scrollWidth - node.clientWidth, node.title];
    });
    assert.equal(line[0], 1, 'The confirmation summary occupies one line.');
    assert.ok(line[1] <= 1, 'The confirmation summary fits the compact dialog.');
    assert.equal(line[2], await summary.textContent());
    const alignment = await dialog.evaluate((node) => {
      const heading = node.querySelector('.dialog-header h2').getBoundingClientRect();
      const name = node.querySelector('.dialog-document strong').getBoundingClientRect();
      const summary = node.querySelector('.dialog-summary').getBoundingClientRect();
      const headerIcon = node.querySelector('.dialog-icon').getBoundingClientRect();
      const documentIcon = node.querySelector('.dialog-document > svg.lucide-file-text').getBoundingClientRect();
      return {
        text: [name.left - heading.left, summary.left - heading.left],
        icons: documentIcon.left + documentIcon.width / 2 - headerIcon.left - headerIcon.width / 2,
      };
    });
    assert.ok(alignment.text.every((difference) => Math.abs(difference) < 1),
      'The dialog title, document name and summary share one text column.');
    assert.ok(Math.abs(alignment.icons) < 1, 'The header and document icons share one column.');
  }
  let regularButtonSizes;
  for (const [kind, width] of [
    ['close-project', 1120],
    ['close', 360],
  ]) {
    await page.setViewportSize({ width, height: 760 });
    await page.evaluate((kind) => window.show(`confirm-${kind}`), kind);
    await confirmation.waitFor();
    await checkCompactPrompt(confirmation);
    const document = confirmation.locator('.dialog-document');
    assert.equal(await document.innerText(), 'Fixture');
    await assertFooterActions(footer, ['Discard', 'Save']);
    const idleSizes = await buttonSizes();
    assert.deepEqual(idleSizes[0], idleSizes[1]);
    if (kind === 'close-project') regularButtonSizes = idleSizes;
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
  await page.evaluate(() => window.show('confirm-revert-project'));
  const revert = page.getByRole('dialog', { name: 'Revert project changes?', exact: true });
  await revert.waitFor();
  await checkCompactPrompt(revert);
  await assertFooterActions(revert.locator('.dialog-footer'), ['Cancel', 'Revert']);
  assert.deepEqual(await buttonSizes(revert.locator('.dialog-footer')), regularButtonSizes);
  await revert.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await revert.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.show('confirm-discard-source'));
  const discard = page.getByRole('dialog', { name: 'Discard Source changes?', exact: true });
  await discard.waitFor();
  await checkCompactPrompt(discard);
  await assertFooterActions(discard.locator('.dialog-footer'), ['Cancel', 'Discard']);
  assert.deepEqual(await buttonSizes(discard.locator('.dialog-footer')), regularButtonSizes);
  await discard.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await discard.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.show('multi-action'));
  const multiAction = page.getByRole('dialog', { name: 'Multiple actions', exact: true });
  await multiAction.waitFor();
  await assertFooterActions(multiAction.locator('.dialog-footer'), ['Reset to default', 'Cancel', 'Apply']);
  await page.setViewportSize({ width: 360, height: 760 });
  const multiActionFooter = multiAction.locator('.dialog-footer');
  for (const label of ['Reset to default', 'Cancel', 'Apply'])
    await assertTextAction(multiActionFooter.getByRole('button', { name: label, exact: true }), label);
  assert.equal(
    await multiActionFooter.evaluate((element) => element.scrollWidth <= element.clientWidth),
    true,
  );
  await page.setViewportSize({ width: 1120, height: 760 });
  await page.evaluate(() => window.show('rules'));
  const rules = page.getByRole('dialog', { name: 'Rules', exact: true });
  await rules.waitFor();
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
