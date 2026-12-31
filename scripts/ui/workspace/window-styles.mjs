import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Test the renderer windows with an in-memory design and version catalog.
const { createProject, serializeProject } = await tsImport(
  '../../../lib/project/model.ts',
  import.meta.url,
);
const { switchingStageFixture } = await tsImport(
  '../../../tests/fixtures/switching-stage.ts',
  import.meta.url,
);
const project = createProject(switchingStageFixture());
const source = serializeProject(project);
const bundle = await build({
  stdin: {
    contents: `
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import PartsList from './components/schematic/PartsList';
      import {defaultPartsList} from './lib/parts-list-preferences';
      import {parseProject} from './lib/project/model';
      import RuleSettings from './components/rules/RuleSettings';
      import {workbenchPCBDesignRules} from './lib/design-rule-checks';
      const source=${JSON.stringify(source)};
      const project=parseProject(source);
      const pages=[{name:'Home',circuit:project.schematic}];
      const writes=[];
      function Fixture(){
        const [config,setConfig]=useState({window:'list',open:true,view:'canvas'});
        const [preferences,setPreferences]=useState(defaultPartsList);
        window.windowStyles={writes,render:next=>flushSync(()=>setConfig(current=>({...current,...next})))};
        const close=()=>setConfig(current=>({...current,open:false}));
        return <>
          {config.open && config.window==='list' && <PartsList pages={pages} selected={null} activeView={config.view}
            preferences={preferences} onPreferencesChange={setPreferences}
            highlightBlocked=""
            onEdit={()=>writes.push('edit')} onLocate={()=>writes.push('locate')} onClose={close}/>}
          {config.open && config.window==='rules' && <RuleSettings erc={{}} arc={{}}
            drc={workbenchPCBDesignRules} componentBounds={{}} retainedDraft={{current:null}}
            blockedReason="" onApply={()=>writes.push('apply')} onClose={close}/>}
        </>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);
    `,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  outdir: 'test-results/window-styles-ui-bundle',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
let page;
const errors = [];
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto('http://localhost');
  for (const file of ['app/globals.css', 'app/workspace.css', 'app/layout-editor.css'])
    await page.addStyleTag({ content: await readFile(file, 'utf8') });
  for (const output of bundle.outputFiles.filter((file) => file.path.endsWith('.css')))
    await page.addStyleTag({ content: output.text });
  await page.addScriptTag({
    content: bundle.outputFiles.find((file) => file.path.endsWith('.js')).text,
  });
  const dialog = () => page.locator('dialog[open]');
  async function settle() {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }
  async function render(next) {
    await page.evaluate((next) => window.windowStyles.render(next), next);
    if (next.open === true) await dialog().waitFor();
    await settle();
  }
  async function shell() {
    return dialog().evaluate((element) => {
      const css = (node, fields) =>
        Object.fromEntries(fields.map((field) => [field, getComputedStyle(node)[field]]));
      const header = element.querySelector(':scope>.dialog-header');
      const title = header.querySelector('h2');
      const icon = header.querySelector(':scope > .dialog-icon');
      const graphic = icon?.querySelector('svg');
      const close = header.querySelector('[aria-label="Close dialog"]');
      return {
        outer: css(element, [
          'backgroundColor',
          'borderTopWidth',
          'borderTopColor',
          'borderRadius',
          'boxShadow',
        ]),
        header: {
          ...css(header, [
            'backgroundColor',
            'paddingTop',
            'paddingRight',
            'paddingBottom',
            'paddingLeft',
            'borderBottomWidth',
            'borderBottomColor',
          ]),
          height: header.getBoundingClientRect().height,
        },
        title: css(title, ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color']),
        close: css(close, ['width', 'height', 'borderRadius']),
        headerActions: [...header.querySelectorAll('button')].map((button) =>
          button.getAttribute('aria-label'),
        ),
        titleIcons: header.querySelectorAll('.dialog-icon').length,
        titleIcon:
          icon && graphic
            ? {
                ...css(icon, [
                  'width',
                  'height',
                  'backgroundColor',
                  'borderTopWidth',
                  'borderRadius',
                  'color',
                ]),
                graphic: css(graphic, ['width', 'height', 'strokeWidth', 'color']),
              }
            : null,
      };
    });
  }
  const references = {};
  for (const theme of ['light', 'dark']) {
    const caption = theme === 'dark' ? 30 : 0;
    await page.evaluate(
      ({ theme, caption }) => {
        document.documentElement.dataset.theme = theme;
        document.body.style.setProperty('--desktop-titlebar-height', caption + 'px');
      },
      { theme, caption },
    );
    await render({ open: false });
    for (const kind of ['list', 'rules']) {
      await render({ window: kind, open: true });
      if (kind === 'list') {
        const bounds = await dialog().boundingBox();
        assert.deepEqual(
          [Math.round(bounds.width), Math.round(bounds.height)],
          [1000, 720],
          `${kind}: initial window dimensions in ${theme}`,
        );
        const viewport = page.viewportSize();
        assert.ok(bounds.x >= 24 && bounds.x + bounds.width <= viewport.width - 24);
        assert.ok(bounds.y >= 24 && bounds.y + bounds.height <= viewport.height - 24);
      }
      const actual = await shell();
      if (kind === 'list') references[theme] = actual;
      else
        assert.deepEqual(
          actual,
          references[theme],
          `${kind}: unified window exterior/header in ${theme}`,
        );
      assert.equal(
        actual.titleIcons,
        1,
        'Each window displays its corresponding logo before the title.',
      );
      assert.deepEqual(
        {
          width: actual.titleIcon.width,
          height: actual.titleIcon.height,
          borderTopWidth: actual.titleIcon.borderTopWidth,
          borderRadius: actual.titleIcon.borderRadius,
          backgroundColor: actual.titleIcon.backgroundColor,
        },
        {
          width: '28px',
          height: '28px',
          borderTopWidth: '1px',
          borderRadius: '10px',
          backgroundColor: actual.header.backgroundColor,
        },
        'Header logos share the framed icon slot.',
      );
      assert.equal(actual.titleIcon.graphic.width, '20px');
      assert.equal(actual.titleIcon.graphic.height, '20px');
      const iconClass = {
        list: 'lucide-list',
        rules: 'lucide-clipboard-check',
      }[kind];
      const titleLogo = dialog().locator(
        `:scope > .dialog-header > .dialog-icon > svg.${iconClass}`,
      );
      assert.equal(await titleLogo.count(), 1, `${kind} uses its matching project-action logo.`);
      assert.equal(
        await titleLogo.locator('..').getAttribute('aria-hidden'),
        'true',
        'The visible window title supplies the accessible name.',
      );
      const logoBox = await titleLogo.boundingBox();
      const titleBox = await dialog().locator(':scope > .dialog-header h2').boundingBox();
      assert.ok(logoBox.x + logoBox.width <= titleBox.x, 'The logo sits to the left of the title.');
      assert.equal(await dialog().locator('.dialog-resize-edge').count(), 8);
      assert.deepEqual(actual.headerActions, ['Full screen', 'Close dialog']);

      await page.screenshot({ path: `${uiOutput}/window-style-${kind}-${theme}.png` });
      if (kind === 'list') {
        const row = dialog().locator('.parts-panel-row').first();
        const reference = row.locator('th');
        const header = dialog().locator('thead');
        const before = await reference.boundingBox();
        const popup = dialog().locator('.parts-locations');
        assert.equal(await header.getByText('Locate', { exact: true }).count(), 0);
        await row.locator('td').first().click();
        const destinations = popup.getByRole('button');
        assert.deepEqual(
          await destinations.evaluateAll((buttons) => buttons.map((button) => button.title)),
          ['Locate at Schematic', 'Locate at Layout', 'Locate at Assembly'],
        );
        assert.equal(await popup.textContent(), '');
        assert.equal(await destinations.locator('svg').count(), 3);
        const popupBox = await popup.boundingBox();
        assert.ok(popupBox.width <= 116 && popupBox.height <= 44);
        await page.keyboard.press('Escape');
        await popup.waitFor({ state: 'detached' });
        assert.equal(
          await row.locator('.parts-panel-ref').evaluate((el) => el === document.activeElement),
          true,
        );
        assert.deepEqual(await reference.boundingBox(), before);
        await render({ view: 'layout' });
        await row.locator('td').first().dblclick();
        assert.equal(await popup.getByTitle('Locate at Layout').isDisabled(), true);
        assert.equal(await popup.getByTitle('Locate at Schematic').isEnabled(), true);
        assert.equal(await popup.textContent(), '');
        await page.keyboard.press('Escape');
        await popup.waitFor({ state: 'detached' });
        await render({ view: 'canvas' });
        const handle = header.getByRole('separator', { name: 'Resize Ref. column', exact: true });
        const drag = async (delta) => {
          const box = await handle.boundingBox();
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + delta, y);
          await settle();
        };
        await drag(44);
        assert.equal((await reference.boundingBox()).width, before.width + 44);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        assert.equal((await reference.boundingBox()).width, before.width);
        await drag(32);
        await page.mouse.up();
        assert.equal((await reference.boundingBox()).width, before.width + 32);
        assert.equal(await header.locator('[aria-sort]').count(), 0);
        await handle.dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229 });
        assert.equal((await reference.boundingBox()).width, before.width + 32);
        await handle.press('ArrowLeft');
        assert.equal((await reference.boundingBox()).width, before.width + 16);
        await handle.dblclick();
        assert.equal((await reference.boundingBox()).width, before.width);
        const sortRef = header.getByRole('button', { name: 'Sort by Ref.', exact: true });
        const sortValue = header.getByRole('button', { name: 'Sort by Value', exact: true });
        const target = await sortValue.boundingBox();
        await sortRef.hover();
        await page.mouse.down();
        await page.mouse.move(target.x + target.width - 12, target.y + 10, { steps: 5 });
        await page.mouse.up();
        await settle();
        assert.equal(await reference.evaluate((el) => el.cellIndex), 1);
        assert.equal(await header.locator('[aria-sort]').count(), 0);
        await sortRef.press('Alt+ArrowLeft');
        assert.equal(await reference.evaluate((el) => el.cellIndex), 0);
      }
      const button = (name) => dialog().getByRole('button', { name, exact: true });
      const expand = button('Full screen');
      const restore = button('Exit full screen');
      if (kind === 'rules') await dialog().getByRole('tab', { name: 'Layout' }).click();
      const draft = dialog().getByLabel(
        { list: 'Search parts', rules: 'Component clearance (mm)' }[kind],
        { exact: true },
      );
      await draft.fill('1.25');
      await button(`Resize ${kind} top left`).press('ArrowRight');
      const previous = await dialog().boundingBox();
      assert.equal(
        await expand.evaluate((button) => {
          const ime = { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true };
          return ['keydown', 'keyup'].every(
            (type) => !button.dispatchEvent(new KeyboardEvent(type, ime)),
          );
        }),
        true,
        'IME activation cannot toggle full screen.',
      );
      await expand.press('Enter');
      await restore.waitFor();
      assert.deepEqual(await dialog().boundingBox(), {
        x: 0,
        y: caption,
        width: 1440,
        height: 960 - caption,
      });
      assert.equal(await dialog().locator('.dialog-resize-edge').count(), 0);
      assert.equal(await draft.inputValue(), '1.25');
      await draft.dispatchEvent('compositionstart');
      await draft.press('Escape');
      assert.equal(await restore.isVisible(), true);
      await draft.dispatchEvent('compositionend');
      await draft.press('Escape');
      await expand.waitFor();
      assert.deepEqual(await dialog().boundingBox(), previous);
      assert.equal(await draft.inputValue(), '1.25');
      await expand.click();
      await restore.click();
      assert.deepEqual(await dialog().boundingBox(), previous);
      await expand.click();
      await button('Close dialog').click();
      await dialog().waitFor({ state: 'hidden' });
    }
  }
  assert.deepEqual(await page.evaluate(() => window.windowStyles.writes), []);
  assert.deepEqual(errors, []);
  console.log('PASS: List and Rules share window styling and full screen controls.');
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${uiOutput}/window-styles-failure.png` });
    console.error(await page.locator('body').innerText(), errors);
  }
  throw error;
} finally {
  await browser.close();
}
