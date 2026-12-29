import {
  observeGraphicsContexts,
  verifyGraphicsContexts,
  verifyPreviewCanvas,
} from '../../test-support/webgpu.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { buildRendererFixture } from '../../test-support/renderer.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';
import { assertFooterActions } from '../support/footer.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated chooser presentation. No host, providers, downloads or project writes.
const { libraries } = await tsImport('../../../lib/circuit.ts', import.meta.url);
const symbol = structuredClone(libraries['Device:R']);
const sourceId = 'NextPCB:123_component';
symbol[1] = '"' + sourceId + '"';
const entries = {
  symbols: {
    id: sourceId,
    name: 'AMP12345A-S08-Q1/TR',
    library: 'NextPCB',
    manufacturer: 'Example Semiconductor',
    package: 'SOP-8',
    description: 'Precision dual amplifier.',
    keywords: 'amplifier analog',
    footprint: 'NextPCB:123_package',
    footprintPreview: '2d',
    symbol,
    units: 1,
  },
  footprints: {
    id: 'NextPCB:123_package',
    name: 'Verified package',
    library: 'NextPCB',
    manufacturer: 'Example Semiconductor',
    package: 'SOP-8',
    description: 'Native package.',
    keywords: 'SMD',
    pads: ['1', '2'],
    models: [],
    footprint: [
      'footprint',
      '"123_package"',
      [
        'pad',
        '"1"',
        'smd',
        'rect',
        ['at', '0', '0'],
        ['size', '1', '1'],
        ['layers', '"F.Cu"', '"F.Paste"', '"F.Mask"'],
      ],
      [
        'pad',
        '"2"',
        'smd',
        'rect',
        ['at', '2.54', '0'],
        ['size', '1', '1'],
        ['layers', '"F.Cu"', '"F.Paste"', '"F.Mask"'],
      ],
    ],
  },
};
const copyright = 'Preserve the supplied English copyright attribution.';
const links = 'Visit https://lceda.cn/ and https://easyeda.com for official terms.';
const notice = [
  `【版权归属/Copyright】示例：嘉立创EDA官方库。中文说明。 ${copyright}`,
  `【链接要求/Link】请访问官方网站。 ${links}`,
  'English terms remain available below.',
  ...Array(20).fill('Preserve the wording of the English notice.'),
].join('\n');
const jlcEntries = Object.fromEntries(
  Object.entries(entries).map(([kind, entry]) => {
    const id = 'JLCPCB:C7593';
    const detail = {
      ...structuredClone(entry),
      id,
      library: 'JLCPCB',
      attribution: {
        source: 'JLCEDA/EasyEDA Official Library',
        homepages: ['https://lceda.cn/', 'https://easyeda.com', 'https://invalid.example/'],
        notice,
      },
    };
    if (detail.symbol) {
      detail.symbol[1] = JSON.stringify(id);
      detail.footprint = id;
      detail.footprintPreview = '2d-and-3d';
    } else {
      detail.models = [{ path: 'JLCPCB:fixture.step' }];
      const pad = detail.footprint.find((node) => Array.isArray(node) && node[0] === 'pad');
      detail.pads[0] = 'MH1';
      pad[1] = '"MH1"';
      pad[2] = 'np_thru_hole';
      pad[3] = 'oval';
      pad.find((node) => Array.isArray(node) && node[0] === 'size')[1] = '1.5';
      pad.find((node) => Array.isArray(node) && node[0] === 'layers').splice(1, 3, '"*.Mask"');
      pad
        .find((node) => Array.isArray(node) && node[0] === 'at')
        .splice(1, 2, '0.15', '-0.125', '90');
      pad.push(['drill', 'oval', '0.75', '0.4', ['offset', '-0.125', '-0.15']]);
      const shaped = detail.footprint.filter((node) => Array.isArray(node) && node[0] === 'pad')[1];
      shaped[3] = 'roundrect';
      shaped.push(['roundrect_rratio', '0'], ['chamfer_ratio', '0.25'], ['chamfer', 'top_left']);
      detail.footprint.push(
        [
          'pad',
          '"2"',
          'smd',
          'custom',
          ['at', '3', '-2', '30'],
          ['size', '0.0001', '0.0001'],
          ['layers', '"F.Cu"', '"F.Paste"', '"F.Mask"'],
          ['options', ['clearance', 'outline'], ['anchor', 'rect']],
          [
            'primitives',
            [
              'gr_poly',
              [
                'pts',
                ['xy', '-1', '-0.5'],
                ['xy', '1', '-0.5'],
                ['xy', '1', '1'],
                ['xy', '0.5', '1'],
                ['xy', '0.5', '0.5'],
                ['xy', '-1', '0.5'],
              ],
              ['width', '0'],
              ['fill', 'yes'],
            ],
          ],
        ],
        [
          'fp_poly',
          ['pts', ['xy', '0', '2'], ['xy', '1', '2'], ['xy', '1', '3'], ['xy', '0', '3']],
          ['fill', 'yes'],
          ['layer', '"F.Mask"'],
        ],
        [
          'fp_poly',
          ['pts', ['xy', '2', '2'], ['xy', '3', '2'], ['xy', '3', '3'], ['xy', '2', '3']],
          ['fill', 'none'],
          ['layer', '"Edge.Cuts"'],
        ],
      );
    }
    return [kind, detail];
  }),
);
const localSymbol = structuredClone(symbol);
localSymbol[1] = '"Device:Fixture"';
const secondUnit = structuredClone(localSymbol.find((node) => node[1] === '"R_1_1"'));
secondUnit[1] = '"R_2_1"';
localSymbol.push(secondUnit);
localSymbol.find((node) => node[0] === 'property' && node[1] === '"Footprint"')[2] =
  '"Package_SO:Fixture"';
const kicadEntries = {
  symbols: {
    id: 'Device:Fixture',
    name: 'Fixture',
    library: 'Device',
    description: 'Bundled fixture symbol.',
    hasDatasheet: true,
    keywords: 'fixture symbol',
    symbol: localSymbol,
    units: 2,
  },
  footprints: {
    ...entries.footprints,
    id: 'Package_SO:Fixture',
    name: 'Fixture',
    library: 'Package_SO',
    manufacturer: undefined,
  },
};
const mountRenderer = await buildRendererFixture({
  entry: `import React,{useState}from'react';
  import{createRoot}from'react-dom/client';import Chooser from './components/library/LibraryChooser';
  import{defaultAppearance,appearanceVariables}from'./lib/appearance';
  window.setTheme=value=>{document.documentElement.dataset.theme=value;
    for(const[key,color]of Object.entries(appearanceVariables(defaultAppearance,value)))document.documentElement.style.setProperty(key,color)};
  function App(){const[kind,setKind]=useState('symbols');window.setKind=setKind;
    const[source,setSource]=useState('NextPCB');window.setSource=setSource;return <Chooser key={source+kind}
    kind={kind==='models'?'footprints':kind} requireModel={kind==='models'} targetCount={2}
    initialLibrary={source} initialSearch="Fixture" onClose={()=>{}} onChoose={(_,unit)=>{(window.placedUnits??=[]).push(unit)}}/>}createRoot(document.getElementById('root')).render(<App/>);`,
  layoutStyles: false,
  reactMode: 'production',
  plugins: [
    {
      name: 'preview-frame-probe',
      setup(build) {
        build.onLoad({ filter: /[\\/]model-preview-surface\.ts$/ }, async ({ path }) => {
          const source = await readFile(path, 'utf8');
          const draw = 'viewport.render(scene, camera);';
          assert.ok(source.includes(draw));
          return {
            loader: 'ts',
            contents: source.replace(
              draw,
              draw +
                'canvas.previewPose=[...camera.position.toArray(),...camera.quaternion.toArray()];',
            ),
          };
        });
      },
    },
  ],
});
const browser = await chromium.launch({
  headless: true,
  channel: process.platform === 'win32' ? 'msedge' : undefined,
});
const unavailableCode = 'OPENPE_LIBRARY_ASSET_UNAVAILABLE';
const pasteWarning = 'Footprint unavailable: EasyEDA CAD: Unsupported front paste region path.';

async function checkColumnResize(page) {
  const grip = page.getByRole('button', { name: 'Resize Package column width' });
  const list = page.locator('.library-component-results');
  const measure = () =>
    list.evaluate((node) => {
      const row = node.querySelector('button[data-index][aria-pressed="true"]');
      const name = row.querySelector('strong').getBoundingClientRect();
      const pkg = row.querySelector('.library-result-package').getBoundingClientRect();
      const heading = node.querySelector('[aria-label="Sort by Package"]').getBoundingClientRect();
      return {
        name: name.width,
        package: pkg.width,
        aligned: Math.abs(heading.x - pkg.x) < 1 && Math.abs(heading.width - pkg.width) < 1,
        status: row.querySelector('.library-result-asset').getBoundingClientRect().x,
        overflow: node.scrollWidth > node.clientWidth,
      };
    });
  await grip.scrollIntoViewIfNeeded();
  const before = await measure();
  const drag = async (delta) => {
    const box = await grip.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y + 26, { steps: 4 });
  };
  await drag(-32);
  await page.mouse.up();
  const wider = await measure();
  assert.ok(Math.abs(wider.package - before.package - 32) < 1, JSON.stringify({ before, wider }));
  assert.equal(wider.aligned, true);
  assert.equal(wider.status, before.status);
  assert.equal(wider.overflow, false);
  assert.equal(await list.locator('.library-result-columns [aria-pressed="true"]').count(), 0);
  await drag(-500);
  const limited = await measure();
  assert.ok(Math.abs(limited.name - 60) < 1, JSON.stringify(limited));
  assert.ok(limited.aligned && !limited.overflow);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await measure(), wider, 'Escape restores the split and keeps the chooser open.');
  await grip.dispatchEvent('keydown', { key: 'ArrowRight', keyCode: 229, cancelable: true });
  assert.deepEqual(await measure(), wider);
  await grip.press('ArrowRight');
  assert.ok(Math.abs((await measure()).package - wider.package + 16) < 1);
  await grip.dblclick();
  assert.deepEqual(await measure(), before);
  await drag(90);
  await page.mouse.up();
  assert.equal((await measure()).package, 40);
  await grip.press('Home');
  assert.deepEqual(await measure(), before);
}

try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 800 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const initialDetail = Promise.withResolvers();
  const pdfRequests = [];
  const searches = [];
  let noOffer = false;
  let modelReads = 0,
    packageReads = 0,
    renderModels = false,
    modelMissing = false,
    multipleModels = false,
    unsupportedPackage = false;
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/library-datasheet') {
      pdfRequests.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          page: 1,
          pageCount: 1,
          image: {
            mimeType: 'image/png',
            width: 1,
            height: 1,
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          },
        },
      });
    }
    if (url.pathname === '/api/library-price') {
      const source = url.searchParams.get('source');
      assert.ok(url.searchParams.get('id').startsWith(source === 'jlcpcb' ? 'JLCPCB:' : 'NextPCB:'));
      return route.fulfill({
        json: {
          source,
          inStock: true,
          currency: 'USD',
          checkedAt: 1_760_000_000_000,
          offers: noOffer ? [] : [
            {
              sku: source === 'jlcpcb' ? 'C7593' : '1001',
              manufacturer: 'Example Semiconductor',
              stock: 12045,
              tiers: [
                { quantity: 1, unitPrice: source === 'jlcpcb' ? 0.21 : 0.25 },
                { quantity: 10, unitPrice: 0.1971 },
                { quantity: 100, unitPrice: 0.16235 },
                { quantity: 1000, unitPrice: 0.137 },
              ],
            },
          ],
        },
      });
    }
    if (url.pathname === '/api/library-model') {
      modelReads++;
      const alternateModelAvailable =
        multipleModels && !modelMissing && url.searchParams.get('index') === '1';
      if (renderModels || alternateModelAvailable)
        return route.fulfill({
          json: {
            meshes: [
              {
                attributes: { position: { array: [0, 0, 0, 2, 0, 0, 0, 1, 0] } },
                index: { array: [0, 1, 2] },
              },
            ],
          },
        });
      return route.fulfill({
        status: 422,
        json: modelMissing
          ? { error: 'The linked STEP model is unavailable.', code: unavailableCode }
          : { error: 'The preview request timed out.' },
      });
    }
    if (url.pathname.startsWith('/api/libraries/')) {
      const kind = url.pathname.split('/').at(-1);
      const categorySource = url.searchParams.get('categories');
      if (categorySource === 'KiCad') {
        const namespace = kicadEntries[kind].library;
        return route.fulfill({
          json: { categories: [{ id: namespace, name: namespace, children: [] }] },
        });
      }
      if (categorySource)
        return route.fulfill({
          json: {
            categories: [
              {
                id: '100',
                name: 'Analog',
                children: [
                  {
                    id: '1737',
                    name: 'Amplifiers',
                    children: [{ id: '1738', name: 'Precision', children: [] }],
                  },
                ],
              },
            ],
          },
        });
      if (url.searchParams.has('id')) await initialDetail.promise;
      const library = url.searchParams.get('id')?.split(':')[0] ?? url.searchParams.get('library');
      const jlc = library === 'JLCPCB';
      let entry = (jlc ? jlcEntries : library === 'NextPCB' ? entries : kicadEntries)[kind];
      if (url.searchParams.has('id')) {
        if (kind === 'footprints') {
          packageReads++;
          if (jlc && unsupportedPackage)
            return route.fulfill({
              status: 422,
              json: { error: pasteWarning, code: unavailableCode },
            });
          if (jlc && multipleModels)
            entry = { ...entry, models: [...entry.models, { path: 'JLCPCB:alternate.step' }] };
        } else if (jlc && unsupportedPackage) {
          entry = { ...entry, footprintPreview: 'unavailable', warning: pasteWarning };
        }
      }
      if (url.searchParams.has('id')) return route.fulfill({ json: entry });
      searches.push(Object.fromEntries(url.searchParams));
      if (url.searchParams.has('requireDatasheet')) entry = { ...entry, hasDatasheet: true };
      if (url.searchParams.has('requirePrice')) entry = { ...entry, hasPrice: true, inStock: true };
      const result = { entries: [entry], libraries: [entry.library], total: 1, nextOffset: null };
      const offset = Number(url.searchParams.get('offset'));
      if (jlc && url.searchParams.has('requirePrice')) {
        const matches = Array.from({ length: 32 }, (_, index) => ({
          ...entry, id: 'JLCPCB:C' + (7593 + index), name: 'Verified ' + (index + 1),
          footprintPreview: undefined,
        }));
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [...matches.map((entry) => ({ type: 'entry', entry })),
            { type: 'error', error: 'Drawing check interrupted.' },
          ].map((frame) => JSON.stringify(frame) + '\n').join(''),
        });
      }
      if (url.searchParams.has('requirePrice') && offset < 160)
        Object.assign(result, { entries: [], nextOffset: offset + 16, total: 161 });
      if (route.request().headers().accept === 'application/x-ndjson')
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ type: 'result', result }) + '\n',
        });
      return route.fulfill({ json: result });
    }
    return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
  });
  await page.addInitScript(observeGraphicsContexts);
  await page.goto('http://localhost');
  await page.evaluate(() => {
    window.openedHomepages = [];
    window.openpe = {
      connection: async () => ({ base: 'http://localhost', token: 'test' }),
      openLibraryHomepage: async (site) => {
        if (window.failHomepage) throw new Error('Fixture browser failure.');
        window.openedHomepages.push(site);
      },
    };
  });
  await mountRenderer(page);
  const place = page.getByRole('button', { name: 'Place', exact: true });
  const modelTab = page.getByRole('button', { name: 'Model', exact: true });
  const footprintTab = page.getByRole('button', { name: 'Footprint', exact: true });
  async function assertPlanarCamera(kind) {
    const label = kind === 'symbol' ? 'Symbol preview' : 'Footprint preview';
    const preview = page.getByRole('img', { name: label, exact: true });
    const fit = page.getByRole('button', { name: `Fit ${kind} preview`, exact: true });
    await preview.scrollIntoViewIfNeeded();
    const fitted = await preview.getAttribute('viewBox');
    const geometry = await preview.innerHTML();
    const bounds = await preview.boundingBox();
    const point = {
      x: Math.round(bounds.x + bounds.width * 0.57),
      y: Math.round(bounds.y + bounds.height * 0.46),
    };
    const worldPoint = () =>
      preview.evaluate((svg, { x, y }) => {
        const world = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
        return { x: world.x, y: world.y };
      }, point);
    const previous = await worldPoint();
    const scrollOffset = () => preview.evaluate((svg) => svg.closest('.library-detail').scrollTop);
    const scrollBefore = await scrollOffset();
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, -180);
    await page.waitForFunction(
      ({ label, fitted }) =>
        document.querySelector(`svg[aria-label="${label}"]`).getAttribute('viewBox') !== fitted,
      { label, fitted },
    );
    const magnified = (await preview.getAttribute('viewBox')).split(' ').map(Number);
    assert.ok(magnified[2] < Number(fitted.split(' ')[2]));
    const anchored = await worldPoint();
    assert.ok(
      Math.hypot(previous.x - anchored.x, previous.y - anchored.y) < 1e-4,
      `Wheel zoom preserves the world point under the pointer: ${JSON.stringify({ previous, anchored })}`,
    );
    assert.equal(await scrollOffset(), scrollBefore, 'Wheel zoom stays inside the preview.');
    await page.mouse.down();
    await page.mouse.move(point.x + 36, point.y + 22, { steps: 3 });
    await page.mouse.up();
    const panned = (await preview.getAttribute('viewBox')).split(' ').map(Number);
    assert.ok(panned[0] < magnified[0] && panned[1] < magnified[1]);
    assert.equal(panned[2], magnified[2]);
    await preview.dispatchEvent('keydown', { key: 'ArrowLeft', keyCode: 229, isComposing: true });
    assert.equal(await preview.getAttribute('viewBox'), panned.join(' '));
    await preview.press('ArrowLeft');
    assert.notEqual(await preview.getAttribute('viewBox'), panned.join(' '));
    await fit.click();
    assert.equal(await preview.getAttribute('viewBox'), fitted);
    assert.equal(await preview.innerHTML(), geometry, 'The view changes never rewrite geometry.');
    if (kind === 'symbol') {
      const touch = await page.context().newCDPSession(page);
      const area = await preview.boundingBox();
      const touchPoints = (radius) =>
        [-radius, radius].map((offset, id) => ({
          id,
          x: Math.round(area.x + area.width / 2 + offset),
          y: Math.round(area.y + area.height / 2),
        }));
      try {
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: touchPoints(24),
        });
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: touchPoints(46),
        });
        await page.waitForFunction(
          ({ label, fitted }) =>
            document.querySelector(`svg[aria-label="${label}"]`).getAttribute('viewBox') !== fitted,
          { label, fitted },
        );
        assert.ok(
          Number((await preview.getAttribute('viewBox')).split(' ')[2]) <
            Number(fitted.split(' ')[2]),
          'A two-finger pinch also zooms the preview.',
        );
      } finally {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
      }
      await fit.click();
      assert.equal(await preview.getAttribute('viewBox'), fitted);
    }
  }
  const sourceField = page.getByRole('combobox', { name: 'Library source', exact: true });
  const subcategory = page.getByRole('combobox', { name: 'Category level 2', exact: true });
  const selectSource = async (source, id) => {
    const labels = { NextPCB: 'HQ Online · NextPCB', JLCPCB: 'JLCPCB · EasyEDA' };
    await sourceField.click();
    await page
      .getByRole('listbox', { name: 'Library source', exact: true })
      .getByRole('option', { name: labels[source] ?? source, exact: true })
      .click();
    await page.locator('.library-detail-id').filter({ hasText: id }).waitFor();
  };
  const geometry = () =>
    page.evaluate(() =>
      [
        '.library-source-filters > button',
        '.library-search-row',
        '.library-results',
        '.library-results button[data-index]',
        '.library-detail',
        '.preview-tabs',
        '.symbol-detail-preview, .assignment-preview-stage',
      ].map((selector) =>
        [...document.querySelectorAll(selector)].slice(0, 3).map((node) => {
          const { width, height } = node.getBoundingClientRect();
          // A stacked detail pane grows with provider-specific information cards.
          const stackedDetail =
            selector === '.library-detail' && getComputedStyle(node).overflowY === 'visible';
          return stackedDetail ? [width] : [width, height];
        }),
      ),
    );
  await page.getByRole('status', { name: 'Loading preview', exact: true }).waitFor();
  assert.equal(await place.isDisabled(), true);
  initialDetail.resolve();
  async function assertTopControls() {
    const layout = await page.evaluate(() => {
      const header = document.querySelector('.dialog-header').getBoundingClientRect();
      const filters = document.querySelector('.library-filter').getBoundingClientRect();
      const count = document.querySelector('.library-filter [role="status"]');
      const rect = count.getBoundingClientRect();
      const search = document.querySelector('.library-search').getBoundingClientRect();
      const fields = [...document.querySelectorAll('.library-source-filters .select-trigger')];
      return {
        gap: filters.top - header.bottom,
        width: rect.width,
        height: rect.height,
        searchHeight: search.height,
        fieldHeights: fields.map((field) => field.getBoundingClientRect().height),
      };
    });
    assert.ok(layout.gap >= 12, 'Filters have clear space below the header.');
    const footer = await page.evaluate(() => {
      const node = document.querySelector('.dialog-footer');
      const bounds = node.getBoundingClientRect();
      return {
        height: bounds.height,
        center: (bounds.top + bounds.bottom) / 2,
        controls: [...node.querySelectorAll('button')].map((button) => {
          const rect = button.getBoundingClientRect();
          return { height: rect.height, center: (rect.top + rect.bottom) / 2 };
        }),
      };
    });
    assert.ok(footer.height <= 43, 'The footer keeps its compact height.');
    assert.ok(
      footer.controls.every(
        (control) =>
          Math.abs(control.height - 30) < 0.5 && Math.abs(control.center - footer.center) < 1,
      ),
      'Footer controls share their height and vertical center.',
    );
    assert.ok(
      layout.fieldHeights.length === 3 &&
        layout.fieldHeights.every((height) => Math.abs(height - layout.searchHeight) < 0.5),
      'Source, category and search have the same outer height.',
    );
    assert.ok(
      layout.width <= 1 && layout.height <= 1,
      'The result count remains visually clipped.',
    );
  }
  for (const kind of ['symbols', 'footprints']) {
    if (kind === 'footprints') {
      await page.evaluate(() => window.setKind('footprints'));
    }
    await page.waitForFunction(
      (expected) => document.querySelector('.library-detail-id')?.textContent === expected,
      entries[kind].id,
    );
    await page.locator('.library-info-section').first().waitFor();
    if (kind === 'symbols') {
      await page.getByRole('cell', { name: '$0.25', exact: true }).waitFor();
      await page
        .locator('.library-results button[aria-label*="USD quote: Available (HQ Online)"]')
        .waitFor();
      assert.equal(await modelTab.isDisabled(), true, 'Known missing models are disabled immediately.');
      assert.equal(await footprintTab.isEnabled(), true);
    } else {
      assert.equal(await page.locator('.preview-tabs, .library-pricing').count(), 0);
    }
    const section = (name) =>
      page
        .locator('.library-info-section')
        .filter({ has: page.getByRole('heading', { name, exact: true }) });
    assert.equal(await section('Basic information').count(), 1);
    assert.equal(await section('Package').count(), 1);
    assert.equal(
      await section('Description').locator('p').textContent(),
      entries[kind].description,
    );
    const pairs = await page
      .locator('.library-detail-attributes')
      .evaluateAll((nodes) =>
        Object.fromEntries(
          nodes.flatMap((node) =>
            [...node.querySelectorAll('dt')]
              .filter((e) => e.tagName === 'DT')
              .map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]),
          ),
        ),
      );
    assert.equal(pairs.Source, 'HQ Online');
    assert.equal(pairs.Library, 'NextPCB');
    assert.deepEqual(await page.locator('.library-search-row > button').allTextContents(), ['Search']);
    for (const field of ['Pins', 'Pins in unit', 'Pads']) assert.equal(Object.hasOwn(pairs, field), false);
    assert.equal(await page.getByRole('region', { name: 'CAD source', exact: true }).count(), 0);
    assert.equal(pairs.Manufacturer, kind === 'symbols' ? 'Example Semiconductor' : undefined);
    assert.equal(pairs.Package, 'SOP-8');
    assert.equal(Object.hasOwn(pairs, 'Keywords'), false);
    await assertFooterActions(
      page.locator('.dialog-footer'),
      kind === 'symbols' ? ['Refresh', 'Place'] : ['Assign'],
    );
    if (kind === 'symbols') {
      assert.equal(await place.innerText(), 'Place');
      assert.equal(await place.getAttribute('title'), 'Place');
      assert.equal(await place.isEnabled(), true);
      await place.click();
      await place.click();
      assert.deepEqual(await page.evaluate(() => window.placedUnits), [1]);
      assert.equal(await page.getByRole('combobox', { name: 'Symbol unit' }).count(), 0);
      assert.equal(await place.locator('svg').count(), 0);
      await section('Symbol details').waitFor();
      assert.equal(await section('Symbol details').count(), 1);
      assert.equal(pairs.Units, '1');
      assert.equal(pairs.Prefix, 'R');
    } else {
      assert.equal(await section('3D models').count(), 0);
    }
    const headings = page.locator('.library-result-columns > button');
    const textWidths = () =>
      headings.evaluateAll((buttons) =>
        buttons.slice(0, 2).map((button) => button.getBoundingClientRect().width),
      );
    const priceHeading = page.getByRole('button', { name: 'Sort by Price & stock' });
    for (const width of [1120, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await selectSource('JLCPCB', jlcEntries[kind].id);
      const reference = await geometry();
      const onlineWidths = await textWidths();
      if (kind === 'symbols') assert.equal(await priceHeading.count(), 1);
      await selectSource('KiCad', kicadEntries[kind].id);
      await assertTopControls();
      assert.equal(await subcategory.isDisabled(), true);
      assert.equal(await subcategory.textContent(), 'No subcategories');
      assert.deepEqual(await geometry(), reference, 'KiCad uses the JLCPCB chooser layout.');
      const grip = page.getByRole('button', { name: 'Resize Package column width' });
      const packageHeading = page.getByRole('button', { name: 'Sort by Package', exact: true });
      let packageWidth;
      if (kind === 'symbols') {
        const labels = ['Name', 'Package', 'Footprint', 'Model', 'Datasheet'];
        assert.equal(await headings.count(), labels.length);
        const widths = await textWidths();
        const gap = await headings.first().evaluate((button) =>
          parseFloat(getComputedStyle(button.parentElement).columnGap),
        );
        const gain = (24 + gap) / 2;
        assert.ok(
          widths.every((size, index) => Math.abs(size - onlineWidths[index] - gain) < 1),
          JSON.stringify({ widths, onlineWidths, gain }),
        );
        for (const [index, label] of labels.entries()) {
          const button = headings.nth(index);
          assert.equal(await button.getAttribute('aria-label'), `Sort by ${label}`);
          assert.equal(await button.getAttribute('title'), `Sort by ${label}`);
          assert.equal(await button.textContent(), index < 2 ? label : '');
        }
        const assetColumns = page.locator('.library-result-columns > [data-asset-column]');
        await checkColumnResize(page);
        const sortFootprint = assetColumns.first();
        const iconPosition = () => sortFootprint.locator('svg').first().boundingBox();
        const initialPosition = await iconPosition();
        await sortFootprint.click();
        assert.deepEqual(await iconPosition(), initialPosition, 'Sorting keeps the icon in place.');
        const list = page.locator('.library-component-results');
        const columns = await list.evaluate((node) => {
          const center = (element) => {
            const { left, width } = element.getBoundingClientRect();
            return left + width / 2;
          };
          const headers = node.querySelectorAll('[data-asset-column] > svg:first-child');
          const row = node.querySelector('button[data-index]');
          const indicators = row.querySelectorAll('.library-result-asset svg');
          return {
            overflow: node.scrollWidth > node.clientWidth,
            nameShare: row.querySelector('strong').clientWidth / row.clientWidth,
            offsets: [...headers].map((header, index) =>
              Math.abs(center(header) - center(indicators[index])),
            ),
          };
        });
        assert.equal(columns.overflow, false);
        assert.equal(columns.offsets.length, 3);
        assert.ok(columns.offsets.every((offset) => offset < 1), 'Status icons align with headers.');
        if (width === 1120) assert.ok(columns.nameShare >= 0.5, 'Reserve half the row for the MPN.');
        await sortFootprint.click();
        await sortFootprint.click();
        const unit = page.getByRole('combobox', { name: 'Symbol unit' });
        const [heading, identity, trigger] = await Promise.all([
          page.locator('.library-detail-heading').boundingBox(),
          page.locator('.library-symbol-identity').boundingBox(),
          unit.boundingBox(),
        ]);
        assert.ok(trigger.x >= identity.x + identity.width);
        assert.ok(Math.abs(trigger.x + trigger.width - heading.x - heading.width) < 1);
        assert.ok(heading.height <= Math.max(identity.height, trigger.height) + 1);
        const titleSize = await page.locator('.library-detail-title').evaluate((node) =>
          parseFloat(getComputedStyle(node).fontSize),
        );
        const unitSize = await unit.locator('.select-value').evaluate((node) =>
          parseFloat(getComputedStyle(node).fontSize),
        );
        assert.ok(unitSize < titleSize);
        assert.ok((await unit.locator('svg').boundingBox()).height <= unitSize);
        assert.ok(trigger.height >= 30, 'The unit selector keeps its full hit area.');
        assert.ok(await unit.evaluate((node) => node.scrollWidth <= node.clientWidth));
        await page.screenshot({ path: `${uiOutput}/kicad-columns-${width}.png` });
        if (width === 1120) {
          assert.equal(await unit.innerText(), 'Unit 1');
          await unit.press('Enter');
          await unit.press('ArrowDown');
          await unit.press('Enter');
          assert.equal(await unit.innerText(), 'Unit 2');
        }
        assert.equal(
          await page.getByRole('button', { name: 'Symbol', exact: true }).isEnabled(),
          true,
        );
        assert.equal(await footprintTab.isEnabled(), true);
        if (width === 1120) await assertPlanarCamera('symbol');
        const readsBefore = packageReads;
        await footprintTab.press('Enter');
        await page.locator('svg.footprint-preview').waitFor();
        assert.equal(packageReads, readsBefore + 1);
        assert.equal(await modelTab.isDisabled(), true);
        assert.deepEqual(
          await geometry(),
          reference,
          'Switching geometry keeps the same preview frame.',
        );
        if (width === 1120) await assertPlanarCamera('footprint');
        if (width === 1120) {
          assert.equal(await page.locator('.library-pricing').count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Require Price & stock' }).count(), 0);
          assert.deepEqual(pdfRequests, []);
          await page.getByRole('button', { name: 'Datasheet', exact: true }).click();
          await page.locator('.library-pdf-inline img').first().waitFor();
          assert.equal(await unit.count(), 0);
          assert.deepEqual(pdfRequests, [
            { id: kicadEntries.symbols.id, source: 'kicad', kind: 'symbols', page: 1 },
          ]);
          await page.getByRole('button', { name: 'Symbol', exact: true }).click();
          assert.equal(await unit.innerText(), 'Unit 2');
          await place.click();
          assert.deepEqual(await page.evaluate(() => window.placedUnits), [1, 2]);
        }
        await grip.press('ArrowLeft');
        packageWidth = (await packageHeading.boundingBox()).width;
      } else if (width === 1120) {
        await assertPlanarCamera('footprint');
      }
      await selectSource('NextPCB', entries[kind].id);
      if (kind === 'symbols') {
        assert.equal(await priceHeading.count(), 1);
        assert.equal((await packageHeading.boundingBox()).width, packageWidth);
        await grip.press('Home');
        assert.deepEqual(await textWidths(), onlineWidths);
      } else {
        assert.equal(await grip.count(), 0);
      }
      assert.deepEqual(await geometry(), reference, 'NextPCB uses the JLCPCB chooser layout.');
      if (kind === 'symbols' && width === 1120) {
        const part = page.locator('.library-component-results button[data-index] strong').first();
        assert.ok(await part.evaluate((name) => name.scrollWidth <= name.clientWidth));
      }
      assert.ok(
        await page.locator('.preview-tabs > button').evaluateAll((buttons) =>
          buttons.every((button) => {
            const label = document.createRange();
            label.selectNodeContents(button);
            return label.getClientRects().length === 1;
          }),
        ),
        'Preview labels fit on one line in the tested window sizes.',
      );
      await assertTopControls();
      for (const name of ['Library source', 'Category level 1']) {
        const trigger = page.getByRole('combobox', { name, exact: true });
        await trigger.click();
        const popup = page.getByRole('listbox', { name, exact: true });
        assert.ok(
          Math.abs((await popup.boundingBox()).width - (await trigger.boundingBox()).width) < 0.5,
        );
        await trigger.press('Escape');
      }
      const rects = await page.evaluate(() => {
        const f = document.querySelector('.library-filter').getBoundingClientRect(),
          s = document.querySelector('.library-search').getBoundingClientRect();
        return { filter: f.bottom, search: s.top };
      });
      assert.ok(rects.filter <= rects.search, 'Library and category precede search.');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      assert.equal(
        await page
          .locator('.library-detail')
          .evaluate((node) => node.scrollWidth <= node.clientWidth),
        true,
      );
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => window.setTheme(value), theme);
        await page.waitForTimeout(250);
        await assertTopControls();
        assert.equal(
          await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(),
          ),
          theme === 'dark' ? '#202020' : '#ffffff',
        );
        await page.screenshot({
          path: `${uiOutput}/${kind}-${width}-${theme}.png`,
        });
      }
      await page
        .locator('.library-detail')
        .evaluate((node) => (node.scrollTop = node.scrollHeight));
      await page.screenshot({ path: `${uiOutput}/${kind}-${width}-info.png` });
    }
    await page.setViewportSize({ width: 1120, height: 500 });
    const header = page.getByRole('dialog').locator('.dialog-header');
    assert.equal(await header.getByRole('button').count(), 1);
    assert.equal(await header.getByRole('button', { name: 'Close dialog', exact: true }).count(), 1);
    await assertTopControls();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await page.screenshot({ path: `${uiOutput}/${kind}-short.png` });
  }
  await page.evaluate(() => window.setSource('JLCPCB'));
  for (const [kind, width] of [
    ['footprints', 1120],
    ['symbols', 360],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((value) => window.setKind(value), kind);
    await page.evaluate((theme) => window.setTheme(theme), width > 600 ? 'light' : 'dark');
    const source = page.getByRole('region', { name: 'CAD source', exact: true });
    await source
      .getByRole('heading', { name: 'JLCEDA/EasyEDA Official Library', exact: true })
      .waitFor();
    if (kind === 'symbols') await page.getByRole('cell', { name: '$0.21', exact: true }).waitFor();
    assert.equal(
      await source.evaluate((node) => node.nextElementSibling?.getAttribute('aria-label')),
      kind === 'symbols' ? 'Price' : undefined,
    );
    if (kind === 'symbols') {
      assert.equal(await page.locator('.library-detail > .library-pricing:last-child').count(), 1);
      const suppliers = page.getByRole('group', { name: 'Price source' });
      assert.equal(await suppliers.getByRole('button', { name: /HQ Online/ }).count(), 0);
      assert.equal(await suppliers.getByRole('button', { name: 'Refresh JLCPCB assembly price' }).count(), 1);
      assert.equal(await page.locator('.library-pricing').getByText('$0.21', { exact: true }).count(), 1);
      assert.equal(await page.locator('.library-price-table tbody tr').count(), 4);
      assert.ok(await page.locator('.library-pricing').evaluate((node) => node.scrollWidth <= node.clientWidth));
    }
    const jlc = source.getByRole('link', { name: 'JLCEDA official website', exact: true });
    const easyeda = source.getByRole('link', { name: 'EasyEDA official website', exact: true });
    assert.equal(await jlc.getAttribute('href'), 'https://lceda.cn/');
    assert.equal(await easyeda.getAttribute('href'), 'https://easyeda.com/');
    assert.equal(await source.getByRole('link').count(), 2);
    const summary = source.locator('summary[aria-label="Library terms"]');
    const text = source.locator('.library-cad-source-terms');
    assert.equal(await summary.textContent(), '');
    assert.equal(await text.isVisible(), false);
    assert.ok((await source.boundingBox()).height < 100);
    const packageCard = page.getByRole('region', { name: 'Package', exact: true });
    const cardStyle = (node) => {
      const style = getComputedStyle(node);
      return [style.border, style.borderRadius, style.padding];
    };
    assert.deepEqual(await source.evaluate(cardStyle), await packageCard.evaluate(cardStyle));
    assert.equal(
      await summary.evaluate((node) => {
        const arrow = node.getBoundingClientRect();
        const card = node.closest('.library-cad-source').getBoundingClientRect();
        return card.right - arrow.right <= 10 && card.right > arrow.right && arrow.top > card.top;
      }),
      true,
    );
    await source.screenshot({ path: `${uiOutput}/${kind}-attribution.png` });
    assert.equal(
      await summary.evaluate((node) => {
        const key = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          isComposing: true,
        });
        return node.dispatchEvent(key);
      }),
      false,
    );
    await summary.press('Enter');
    assert.equal(await text.isVisible(), true);
    assert.deepEqual(await text.locator('strong').allTextContents(), ['Copyright', 'Link']);
    const displayedNotice = await text.textContent();
    assert.ok(displayedNotice.includes(copyright) && displayedNotice.includes(links));
    assert.doesNotMatch(displayedNotice, /\p{Script=Han}/u);
    assert.equal(await text.evaluate((node) => node.scrollHeight > node.clientHeight), true);
    assert.equal(await text.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    await summary.press('Enter');
    assert.equal(await text.isVisible(), false);
    await jlc.click();
    await easyeda.press('Enter');
    await page.evaluate(() => (window.failHomepage = true));
    await jlc.click();
    const failure = source.getByRole('status');
    await failure.waitFor();
    await page.evaluate(() => (window.failHomepage = false));
    await jlc.click();
    await failure.waitFor({ state: 'detached' });
  }
  assert.equal(modelReads, 0, 'Search and 2D previews do not fetch STEP meshes.');
  await footprintTab.click();
  const footprintSvg = page.locator('svg.footprint-preview');
  await footprintSvg
    .locator(
      'path[d="M -0.25 -0.5 L 0.5 -0.5 L 0.5 -0.5 L 0.5 0.5 L 0.5 0.5 L -0.5 0.5 L -0.5 0.5 L -0.5 -0.25 L -0.25 -0.5 Z"]',
    )
    .waitFor();
  await footprintSvg
    .locator(
      'g[transform="translate(3 -2) rotate(-30)"] path[d="M -1 -0.5 L 1 -0.5 L 1 1 L 0.5 1 L 0.5 0.5 L -1 0.5 Z"]',
    )
    .waitFor();
  const mask = footprintSvg.locator('polygon[points="0,2 1,2 1,3 0,3"]');
  const cutout = footprintSvg.locator('polygon[points="2,2 3,2 3,3 2,3"]');
  await mask.waitFor();
  await cutout.waitFor();
  assert.equal(await mask.getAttribute('fill-opacity'), '0.22');
  assert.equal(await cutout.evaluate((node) => getComputedStyle(node).fill), 'none');
  const drill = page.locator('svg.footprint-preview rect[fill="var(--canvas)"]');
  await drill.waitFor();
  assert.deepEqual(
    await drill.evaluate((node) => ({
      x: node.x.baseVal.value,
      y: node.y.baseVal.value,
      width: node.getAttribute('width'),
      height: node.getAttribute('height'),
      radius: node.getAttribute('rx'),
      pose: node.parentElement.getAttribute('transform'),
      landX: node.previousElementSibling.getAttribute('x'),
      landY: node.previousElementSibling.getAttribute('y'),
      number: node.nextElementSibling.textContent,
    })),
    {
      x: -0.375,
      y: Math.fround(-0.2),
      width: '0.75',
      height: '0.4',
      radius: '0.2',
      pose: 'translate(0.15 -0.125) rotate(-90)',
      landX: '-0.875',
      landY: '-0.65',
      number: 'MH1',
    },
  );
  assert.equal(modelReads, 0);
  const modelRequest = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/api/library-model',
  );
  assert.equal(
    await modelTab.evaluate((button) =>
      button.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          keyCode: 229,
        }),
      ),
    ),
    false,
  );
  await modelTab.press('Enter');
  assert.equal(new URL((await modelRequest).url()).searchParams.get('id'), 'JLCPCB:C7593');
  const retryModel = page.getByRole('button', { name: 'Retry preview', exact: true });
  await retryModel.waitFor();
  assert.equal(await modelTab.isEnabled(), true, 'A temporary failure leaves the 3D tab enabled.');
  modelMissing = true;
  await retryModel.click();
  await page.getByText('The linked STEP model is unavailable.', { exact: true }).waitFor();
  assert.equal(await modelTab.isDisabled(), true);
  assert.equal(await footprintTab.getAttribute('aria-pressed'), 'true');
  assert.equal(await retryModel.count(), 0);
  assert.equal(modelReads, 2);

  unsupportedPackage = true;
  await page.evaluate(() => window.setKind('footprints'));
  await page.getByText(pasteWarning, { exact: true }).waitFor();
  assert.equal(await page.locator('.preview-tabs').count(), 0);
  const readsBefore = packageReads;
  await page.evaluate(() => window.setKind('symbols'));
  await footprintTab.waitFor();
  for (const tab of [footprintTab, modelTab]) {
    assert.equal(await tab.isDisabled(), true);
    assert.equal(await tab.getAttribute('title'), pasteWarning);
  }
  assert.equal(await page.getByText(pasteWarning, { exact: true }).count(), 0);
  assert.equal(await place.isEnabled(), true);
  assert.equal(packageReads, readsBefore, 'Known unsupported CAD needs no extra request.');

  unsupportedPackage = false;
  multipleModels = true;
  await page.setViewportSize({ width: 1120, height: 800 });
  const useModel = page.getByRole('button', { name: 'Update', exact: true });
  const modelSelector = page.getByRole('combobox', { name: '3D model', exact: true });
  const modelOptions = page.getByRole('listbox', { name: '3D model', exact: true });
  const unavailableOption = modelOptions
    .getByRole('option')
    .filter({ hasText: 'JLCPCB:fixture.step' });
  for (const kind of ['models', 'symbols']) {
    modelMissing = true;
    await page.evaluate((value) => window.setKind(value), kind);
    if (kind === 'models') {
      await page.getByRole('textbox', { name: 'Search models', exact: true }).waitFor();
      assert.deepEqual(await page.locator('.library-search-row > button').allTextContents(), ['Search']);
      assert.equal(await page.getByText('Pads', { exact: true }).count(), 0);
      const fixed = page.getByRole('button', { name: 'Require 3D model', exact: true });
      assert.equal(await fixed.isDisabled(), true);
      assert.equal(await fixed.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.getByRole('button', { name: 'Pin match', exact: true }).count(), 0);
    } else await modelTab.click();
    await page.getByText('The linked STEP model is unavailable.', { exact: true }).waitFor();
    if (kind === 'models') assert.equal(await useModel.isDisabled(), true);
    assert.equal(await modelSelector.isEnabled(), true, 'Another model remains selectable.');
    await modelSelector.press('Enter');
    assert.equal(await unavailableOption.isDisabled(), true);
    modelMissing = false;
    await modelSelector.press('End');
    await Promise.all([
      page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === '/api/library-model' && url.searchParams.get('index') === '1';
      }),
      modelSelector.press('Enter'),
    ]);
    if (kind === 'models') await useModel.and(page.locator(':enabled')).waitFor();
  }
  renderModels = true;
  multipleModels = false;
  const symbolTab = page.getByRole('button', { name: 'Symbol', exact: true });
  const symbolPreview = page.getByRole('img', { name: 'Symbol preview', exact: true });
  const footprintPreview = page.getByRole('img', { name: 'Footprint preview', exact: true });
  const fit = (kind) => page.getByRole('button', { name: `Fit ${kind} preview`, exact: true });
  const cameraAfterFrames = (canvas) =>
    canvas.evaluate(
      (node) =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(node.previewPose))),
        ),
    );
  function assertSamePose(actual, expected) {
    assert.ok(
      actual.every((coordinate, index) => Math.abs(coordinate - expected[index]) < 1e-7),
      'The model retains its position, zoom and orientation.',
    );
  }
  {
    await page.evaluate(() => window.setKind('footprints'));
    await page.getByRole('dialog', { name: 'Footprints', exact: true }).waitFor();
    await page.evaluate(() => window.setKind('symbols'));
    await symbolTab.click();
    await symbolPreview.waitFor();
    const symbolFit = await symbolPreview.getAttribute('viewBox');
    await symbolPreview.press('ArrowUp');
    await symbolPreview.press('=');
    const symbolPose = await symbolPreview.getAttribute('viewBox');
    assert.notEqual(symbolPose, symbolFit);
    await footprintTab.click();
    await footprintPreview.waitFor();
    const footprintFit = await footprintPreview.getAttribute('viewBox');
    await footprintPreview.press('ArrowLeft');
    await footprintPreview.press('-');
    const footprintPose = await footprintPreview.getAttribute('viewBox');
    assert.notEqual(footprintPose, footprintFit);
    const iconSize = (kind) =>
      fit(kind)
        .locator('svg')
        .evaluate((node) => {
          const { width, height } = node.getBoundingClientRect();
          return [width, height];
        });
    assert.deepEqual(await iconSize('footprint'), [16, 16]);
    const beforeRender = modelReads;
    await modelTab.click();
    await fit('model').waitFor();
    assert.deepEqual(await iconSize('model'), [16, 16]);
    const canvas = page.locator('.model-preview canvas');
    await verifyPreviewCanvas(page,canvas);
    const fittedModel = await cameraAfterFrames(canvas);
    await canvas.evaluate((node) => (window.retainedModelCanvas = node));
    const bounds = await canvas.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.wheel(0, -190);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(bounds.x + bounds.width / 2 + 32, bounds.y + bounds.height / 2 + 14);
    await page.mouse.up({ button: 'right' });
    const movedModel = await cameraAfterFrames(canvas);
    assert.notDeepEqual(movedModel, fittedModel);
    await symbolTab.click();
    assert.deepEqual(await iconSize('symbol'), [16, 16]);
    assert.equal(await symbolPreview.getAttribute('viewBox'), symbolPose);
    await fit('symbol').click();
    assert.equal(await symbolPreview.getAttribute('viewBox'), symbolFit);
    await footprintTab.click();
    assert.equal(await footprintPreview.getAttribute('viewBox'), footprintPose);
    assert.equal(await canvas.isVisible(), false);
    const frame = await canvas.getAttribute('data-render-count');
    const hiddenPose = await cameraAfterFrames(canvas);
    assertSamePose(await cameraAfterFrames(canvas), hiddenPose);
    assert.equal(await canvas.getAttribute('data-render-count'),frame);
    await modelTab.click();
    await fit('model').waitFor();
    assert.equal(await canvas.evaluate((node) => node === window.retainedModelCanvas), true);
    assert.equal(modelReads, beforeRender + 1, 'Returning to the model does not read it again.');
    assertSamePose(await cameraAfterFrames(canvas), hiddenPose);
    await fit('model').click();
    assertSamePose(await cameraAfterFrames(canvas), fittedModel);
    await footprintTab.click();
    assert.equal(await footprintPreview.getAttribute('viewBox'), footprintPose);
    await fit('footprint').click();
    assert.equal(await footprintPreview.getAttribute('viewBox'), footprintFit);
  }
  const filters = page.getByRole('group', { name: 'Search filters' });
  const filter = (name) => filters.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 1120, height: 800 });
  await page.evaluate(() => { window.setSource('NextPCB'); window.setKind('symbols'); });
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  const bar = await filters.boundingBox();
  const searchButton = await page.locator('.library-search-row > button').boundingBox();
  assert.ok(bar.x > searchButton.x + searchButton.width && Math.abs(bar.y - searchButton.y) < 1);
  const searchField = await page.locator('.library-search').boundingBox();
  assert.equal(bar.height, searchButton.height);
  assert.equal(bar.height, searchField.height);
  assert.equal(bar.y, searchField.y);
  for (const icon of await filters.locator('svg:visible').all()) {
    const box = await icon.boundingBox();
    assert.ok(Math.abs(box.y + box.height / 2 - bar.y - bar.height / 2) < 0.5);
  }
  assert.equal(await filters.locator('[aria-pressed]:visible').count(), 4);
  const category = await subcategory.boundingBox();
  assert.ok(Math.abs(bar.x - category.x) < 1 && Math.abs(bar.width - category.width) < 1);
  const trigger = filter('Pin filters');
  const checkPinAlignment = async () => {
    const arrow = trigger.locator('svg:last-child');
    const indicator = (await arrow.isVisible()) ? arrow : trigger.locator('strong');
    const [above, below] = await Promise.all([
      subcategory.locator('.select-chevron').boundingBox(),
      indicator.boundingBox(),
    ]);
    assert.ok(
      Math.abs(above.x + above.width / 2 - below.x - below.width / 2) <= 0.5,
      'The pin filter indicator lines up with the final category chevron.',
    );
  };
  await checkPinAlignment();
  const panel = filters.getByRole('group', { name: 'Pin filter settings' });
  const pins = panel.getByRole('textbox', { name: 'Pin count' });
  const matchPads = filter('Match footprint pad count');
  const searchStart = searches.length;
  await trigger.click();
  await pins.waitFor();
  await pins.fill('2');
  assert.equal(await pins.evaluate((node) =>
    node.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, key: 'Enter', keyCode: 229,
    }))), false);
  await pins.fill('2.5');
  await pins.press('Enter');
  assert.equal(await pins.getAttribute('aria-invalid'), 'true');
  assert.equal(searches.length, searchStart);
  await pins.fill('2');
  await matchPads.click();
  await page.screenshot({ path: `${uiOutput}/pin-filters.png` });
  await pins.press('Enter');
  await panel.waitFor({ state: 'hidden' });
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  assert.equal(searches.at(-1).matchFootprintPads, '1');
  assert.equal(searches.at(-1).terminalCount, '2');
  assert.equal(await trigger.locator('strong').innerText(), '2');
  for (const width of [676, 360, 1120]) {
    await page.setViewportSize({ width, height: 800 });
    for (const step of ['5px', '0px']) {
      await page.evaluate((size) => document.documentElement.style.setProperty('--font-step', size), step);
      assert.ok(await filters.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        `Filters fit at ${width}px, font step ${step}`);
      await checkPinAlignment();
      if (width > 600) {
        const side = await subcategory.boundingBox();
        const controls = await filters.boundingBox();
        assert.ok(Math.abs(controls.x - side.x) < 1 && Math.abs(controls.width - side.width) < 1);
      }
    }
  }
  await trigger.click();
  await pins.fill('8');
  await pins.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await selectSource('KiCad', kicadEntries.symbols.id);
  await trigger.click();
  assert.equal(await pins.inputValue(), '');
  assert.equal(await matchPads.getAttribute('aria-pressed'), 'false');
  await trigger.click();
  await selectSource('NextPCB', sourceId);
  await trigger.click();
  assert.equal(await pins.inputValue(), '8');
  assert.equal(await matchPads.getAttribute('aria-pressed'), 'true');
  await pins.fill('0');
  await panel.getByRole('button', { name: 'Apply' }).click();
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  assert.equal(searches.at(-1).terminalCount, '0');
  await trigger.click();
  await panel.getByRole('button', { name: 'Reset' }).click();
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  assert.equal(searches.at(-1).terminalCount, undefined);
  assert.equal(searches.at(-1).matchFootprintPads, undefined);
  const pinMatch = filter('Pin match');
  assert.equal(await pinMatch.count(), 0);
  const footprint = filter('Require Footprint');
  const availability = filter('Require Price & stock');
  assert.equal(await footprint.evaluate((node) =>
    node.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, key: 'Enter', keyCode: 229,
    }))), false);
  assert.equal(await footprint.getAttribute('aria-pressed'), 'false');
  await footprint.press('Space');
  await filter('Require Datasheet').click();
  const start = searches.length;
  await availability.click();
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  assert.deepEqual(
    searches.slice(start).filter((query) => query.requirePrice).map((query) => query.offset),
    Array.from({ length: 11 }, (_, i) => String(i * 16)),
    'Sparse combined filters follow the supplier cursor without manual paging.',
  );
  assert.deepEqual(searches.at(-1), {
    q: 'Fixture', library: 'NextPCB', offset: '160', includeAssetStatus: '1',
    requireFootprint: '1', requireDatasheet: '1', requirePrice: '1', requireStock: '1',
  });
  await page.screenshot({ path: `${uiOutput}/required-assets.png` });
  await selectSource('KiCad', kicadEntries.symbols.id);
  assert.equal(await availability.count(), 0);
  await selectSource('NextPCB', sourceId);
  assert.equal(await availability.getAttribute('aria-pressed'), 'true');
  assert.equal(await filter('Clear filters').count(), 0);
  await page.getByRole('cell', { name: '$0.25', exact: true }).waitFor();
  noOffer = true;
  await page.getByRole('button', { name: 'Refresh HQ Online price' }).click();
  await page.getByText('No matching symbols.', { exact: true }).waitFor();
  assert.equal(await page.locator('.library-results button[data-index]').count(), 0);
  noOffer = false;
  await availability.click();
  await footprint.click();
  await filter('Require Datasheet').click();
  await page.locator('.library-detail-id').filter({ hasText: sourceId }).waitFor();
  assert.equal(await filters.locator('[aria-pressed="true"]').count(), 0);
  assert.equal(searches.at(-1).requirePrice, undefined);
  assert.equal(searches.at(-1).requireStock, undefined);
  await selectSource('JLCPCB', jlcEntries.symbols.id);
  await availability.click();
  await page.getByText('Drawing check interrupted.', { exact: true }).waitFor();
  const matches = page.locator('.library-results button[data-index]');
  assert.equal(await matches.count(), 32, 'Retain the entire verified price stream on CAD failure.');
  assert.equal(await matches.locator('[data-status="checking"]').count(), 0);
  assert.match(await matches.last().getAttribute('aria-label'), /Verified 32.*Price & stock: Available/);
  await page.evaluate(() => window.setKind('footprints'));
  await selectSource('KiCad', kicadEntries.footprints.id);
  assert.equal(await trigger.count(), 0);
  assert.equal(await availability.count(), 0);
  await pinMatch.click();
  await page.locator('.library-detail-id').filter({ hasText: kicadEntries.footprints.id }).waitFor();
  assert.equal(searches.at(-1).terminalCount, '2');
  await filter('Require 3D model').click();
  await page.locator('.library-detail-id').filter({ hasText: kicadEntries.footprints.id }).waitFor();
  assert.equal(searches.at(-1).requireModel, '1');
  assert.equal(searches.at(-1).terminalCount, '2');
  await page.screenshot({ path: `${uiOutput}/footprint-pin-match.png` });
  assert.deepEqual(await page.evaluate(() => window.openedHomepages), [
    'jlceda',
    'easyeda',
    'jlceda',
    'jlceda',
    'easyeda',
    'jlceda',
  ]);
  assert.deepEqual(await page.evaluate(() => window.placedUnits), [1, 2]);
  assert.equal(page.context().pages().length, 1);
  console.log('Footprint library',await verifyGraphicsContexts(page));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: categorized details, responsive filters, attribution and asset availability for symbols and footprints.',
  );
} finally {
  await browser.close();
}
