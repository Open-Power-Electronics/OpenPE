import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import nativeProject from '../../../electron/native-project.cjs';
import {
  projectFromNativeFiles,
  serializeProject,
} from '../../../server/generated/project-format.mjs';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated renderer using actual native files; no Electron, Git, solvers or providers.
const sources = [];
for (const file of [
  'examples/references/lm5001-soic8-boost/lm5001-soic8-boost.kicad_pro',
  'examples/references/tps61046-bga6-boost/tps61046-bga6-boost.kicad_pro',
  'tests/fixtures/schematic-hierarchy/hierarchy.kicad_pro',
]) {
  const native = await nativeProject.readNativeProject(path.resolve(file));
  sources.push(serializeProject(projectFromNativeFiles(native)));
  if (file.endsWith('hierarchy.kicad_pro')) {
    const sheet = native.files.find((entry) => entry.name === 'sense-divider.kicad_sch');
    const changed = structuredClone(native);
    changed.files.find((entry) => entry.name === sheet.name).source =
      sheet.source.replace('(property "Value" "90k"', '(property "Value" "82k"');
    sources.push(serializeProject(projectFromNativeFiles(changed)));
  }
}
const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import Comparison from './components/schematic/SchematicComparison';
      import {parseProject} from './lib/project/model';
      const root = createRoot(document.getElementById('root'));
      let state = {};
      window.renderComparison = (next) => {
        state = {...state, ...next};
        if (next.source) state.project = parseProject(next.source);
        if (next.edited) state.next = parseProject(next.edited);
        flushSync(() => root.render(<section hidden={!state.open} className="project-history-view" style={{height:'100vh'}}>
            <Comparison active={state.open} split before={state.project} after={state.next || state.project}
              changedFiles={new Set(state.next ? ['sense-divider.kicad_sch'] : [])}
              beforeLabel="init" afterLabel="Worktree"/>
          </section>
        ));
      };
    `,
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
let page;
const errors = [];
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://localhost/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }),
  );
  await page.goto('http://localhost');
  await page.addStyleTag({ content: await readFile('app/globals.css', 'utf8') });
  await page.addStyleTag({ content: await readFile('app/workspace.css', 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const comparison = page.getByRole('region', { name: 'Schematic comparison', exact: true });
  const drawings = comparison.locator('svg[role="img"]');
  async function checkFitted() {
    await waitForAsync(
      page,
      () => {
        const svgs = [...document.querySelectorAll('.schematic-compare-pane > svg')];
        return (
          svgs.length === 2 &&
          svgs.every((svg) => {
            const drawing = svg.lastElementChild;
            const box = drawing.getBBox();
            const view = svg.viewBox.baseVal;
            const bounds = svg.getBoundingClientRect();
            return (
              bounds.width > 100 &&
              bounds.height > 100 &&
              box.width > 0 &&
              box.height > 0 &&
              view.x <= box.x &&
              view.y <= box.y &&
              view.x + view.width >= box.x + box.width &&
              view.y + view.height >= box.y + box.height
            );
          })
        );
      },
      undefined,
      { timeout: 5000 },
    );
    assert.equal(
      await drawings.nth(0).getAttribute('viewBox'),
      await drawings.nth(1).getAttribute('viewBox'),
    );
    await comparison.getByText('No schematic changes', { exact: true }).waitFor();
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    // Fit only the visible drawing, then keep the user's view across hide and reveal.
    await page.evaluate((source) => window.renderComparison({ open: true, source }), sources[0]);
    await checkFitted();
    await page.screenshot({ path: `${uiOutput}/schematic-comparison-native-${theme}.png` });
    const fitted = await drawings.nth(0).getAttribute('viewBox');
    await drawings.nth(0).press('=');
    const zoomed = await drawings.nth(0).getAttribute('viewBox');
    assert.notEqual(zoomed, fitted);
    await page.evaluate(() => window.renderComparison({open: false}));
    await page.evaluate(() => window.renderComparison({ open: true }));
    await comparison.waitFor();
    assert.equal(
      await drawings.nth(0).getAttribute('viewBox'),
      zoomed,
      'Reopening preserves the camera.',
    );
    await drawings.nth(0).press('Space');
    await checkFitted();
    await page.evaluate(() => window.renderComparison({open: false}));
    await page.evaluate((source) => window.renderComparison({ source }), sources[1]);
    await page.evaluate(() => window.renderComparison({ open: true }));
    await checkFitted();
    await page.evaluate(() => window.renderComparison({open: false}));
  }
  await page.evaluate((source) => window.renderComparison({ source, open: true }), sources[2]);
  await checkFitted();
  for (const drawing of await drawings.all()) {
    const previews = drawing.locator('[data-schematic-sheet-preview]');
    assert.equal(await previews.count(), 2, 'The root shows its two direct child thumbnails.');
    assert.equal(
      await drawing.locator('.schematic-sheet-heading svg').count(),
      0,
      'Parent and nested sheet titles contain only text.',
    );
    const blocks = await drawing.locator('[data-schematic-sheet-block]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const frame = node.querySelector(':scope > .schematic-sheet-frame').getBoundingClientRect();
        const id = node.dataset.schematicSheetBlock;
        const title = node.ownerSVGElement
          .querySelector(`[data-schematic-sheet-caption-owner="${id}"] > .schematic-sheet-heading`)
          .getBoundingClientRect();
        return title.height > 0 && title.bottom < frame.top;
      }),
    );
    assert.deepEqual(blocks, [true, true, true], 'Wide, compact and nested sheet titles sit above their frames.');
    assert.equal(
      await previews.locator('.schematic-sheet-heading').getByText('Sense Divider', { exact: true }).count(),
      1,
    );
    assert.equal(await previews.locator('[data-schematic-sheet-preview]').count(), 0);
    assert.ok(await previews.locator('use').count() > 0, 'The thumbnails show child symbols.');
  }
  await page.screenshot({ path: `${uiOutput}/schematic-comparison-sheet-thumbnails.png` });
  const previews = comparison.locator('[data-schematic-sheet-preview]');
  const frames = comparison.locator('.schematic-sheet-frame');
  for (let step = 0; step < 12 && (await previews.count()); step++)
    await drawings.nth(0).press('-');
  assert.equal(await previews.count(), 0, 'Zooming out hides both panes’ child thumbnails.');
  assert.equal(await frames.count(), 4, 'Both panes retain the root sheet frames.');
  await drawings.nth(0).press('Space');
  await checkFitted();
  await waitForAsync(page, () => document.querySelectorAll(
    '.schematic-compare-pane [data-schematic-sheet-preview]',
  ).length === 4);
  await page.evaluate((edited) => window.renderComparison({ edited }), sources[3]);
  await comparison.getByText('Changed 1', { exact: true }).waitFor();
  const chooser = comparison.getByRole('combobox', { name: 'Schematic sheet' });
  assert.match(await chooser.innerText(), /Sense Divider/);
  assert.ok((await drawings.nth(1).textContent()).includes('82k'));
  await chooser.click();
  await page.getByRole('option', { name: 'Root', exact: true }).click();
  await checkFitted();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: native comparisons fit on reveal, preserve cameras on reopen, and hide and restore child thumbnails with zoom.',
  );
} catch (error) {
  if (page) {
    console.error(errors);
    await page.screenshot({ path: `${uiOutput}/schematic-comparison-native-failure.png` });
    console.error(
      await page.locator('.schematic-compare-pane > svg').evaluateAll((svgs) =>
        svgs.map((svg) => {
          const { x, y, width, height } = svg.lastElementChild.getBBox();
          return { view: svg.getAttribute('viewBox'), bounds: { x, y, width, height } };
        }),
      ),
    );
  }
  throw error;
} finally {
  await browser.close();
}
