import {
  observeGraphicsContexts,
  verifyGraphicsContexts,
  verifyPreviewCanvas,
} from '../../test-support/webgpu.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { BoxGeometry } from 'three';
import sharp from 'sharp';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated renderer coverage: mocked service, no Electron or user workspace.
const geometry = new BoxGeometry(3, 2, 1);
const model = {
  meshes: [
    {
      color: [0.1, 0.35, 0.15],
      attributes: {
        position: { array: Array.from(geometry.attributes.position.array) },
        normal: { array: Array.from(geometry.attributes.normal.array) },
      },
      index: { array: Array.from(geometry.index.array) },
      brep_faces: [{ first: 0, last: geometry.index.count / 3 - 1, color: null }],
    },
  ],
};
geometry.dispose();
const bundle = await build({
  stdin: {
    contents: `import React from 'react';
      import {createRoot} from 'react-dom/client';
      import ModelPreview from './components/assembly/ModelPreview';
      const root = createRoot(document.getElementById('root'));
      window.preview = id => root.render(id ? <ModelPreview id={id} index={0}/> : null);
      window.preview('Test:First');`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const browser = await chromium.launch({
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
});
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } });
  await page.addInitScript(observeGraphicsContexts);
  let releasePending;
  const pending = new Promise((resolve) => {
    releasePending = resolve;
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.openpe = { connection: async () => ({ base: 'http://localhost', token: 'test' }) };
  });
  await page.route('http://localhost/**', async (route) => {
    const url = new URL(route.request().url());
    if (
      [
        '/brand/openpe-mark-mono.svg',
        '/brand/openpe-loading-body.svg',
        '/brand/openpe-signal.svg',
      ].includes(url.pathname)
    )
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: await readFile('public' + url.pathname),
      });
    if (url.pathname === '/api/library-model') {
      if (url.searchParams.get('id') === 'Test:Pending') await pending;
      if (url.searchParams.get('id') === 'Test:Missing')
        return route.fulfill({
          status: 422,
          json: {
            error: 'The linked 3D model is unavailable. The 2D footprint can still be used.',
          },
        });
      return route.fulfill({
        json: {
          ...model,
          model: {
            path: 'Fixture.step',
            rotate: [
              'rotate',
              ['xyz', '0', '0', url.searchParams.get('id') === 'Test:Rotated' ? '90' : '0'],
            ],
          },
        },
      });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<div id="root" style="width:450px"></div>',
    });
  });
  await page.goto('http://localhost/');
  await page.addStyleTag({
    content: `${await readFile('app/globals.css', 'utf8')}\n${await readFile('app/workspace.css', 'utf8')}`,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const preview = page.locator('.model-preview');
  const ready = async () => {
    await preview.waitFor();
    await verifyPreviewCanvas(page, preview.locator('canvas'));
    await page.waitForFunction(() => {
      const host = document.querySelector('.model-preview');
      const canvas = host?.querySelector('canvas');
      return !host?.querySelector('[role="status"]') && canvas?.width > 0 && canvas?.height > 0;
    });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(
      await preview.locator('canvas').count(),
      1,
      'Loading completion must retain exactly one WebGPU canvas.',
    );
  };
  await ready();
  await page.evaluate(() => window.preview('Test:Pending'));
  const loading = preview.getByRole('status', { name: 'Loading 3D model…', exact: true });
  await loading.waitFor();
  const mark = loading.locator('.loading-mark');
  const signal = mark.locator('.openpe-logo-signal');
  const indicator = loading.locator('.loading-signal');
  const animation = () => indicator.evaluate((el) => getComputedStyle(el, '::after').animationName);
  const animationColor = () =>
    indicator.evaluate((el) => getComputedStyle(el, '::after').backgroundColor);
  assert.equal(await animation(), 'loading-signal-scan');
  const panelBounds = await preview.boundingBox();
  const markBounds = await loading.locator('.loading-content').boundingBox();
  assert.ok(
    Math.abs(markBounds.x + markBounds.width / 2 - panelBounds.x - panelBounds.width / 2) < 1,
  );
  assert.ok(
    Math.abs(markBounds.y + markBounds.height / 2 - panelBounds.y - panelBounds.height / 2) < 1,
  );
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.style.setProperty('--profile-accent', '#8aadeb');
  });
  const sampleSweep = async (time) => {
    assert.equal(
      await indicator.evaluate(async (element, time) => {
        const animations = element.getAnimations({ subtree: true });
        await Promise.all(
          animations.map(async (animation) => {
            animation.pause();
            await animation.ready;
            animation.currentTime = time;
          }),
        );
        return animations.length;
      }, time),
      1,
    );
    const png = await mark.screenshot({ scale: 'css' });
    const { data, info } = await sharp(png)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixel = (x, y) => {
      const offset = (y * info.width + x) * info.channels;
      return [...data.subarray(offset, offset + 3)];
    };
    return {
      outline: pixel(9, 33),
      body: pixel(14, 33),
      passed: pixel(22, 41),
      middle: pixel(44, 31),
      ahead: pixel(64, 41),
      rightEdge: pixel(67, 41),
    };
  };
  const start = await sampleSweep(0);
  const scan = await sampleSweep(840);
  assert.deepEqual(scan.outline, [71, 147, 60], 'The outline retains its own green in dark mode.');
  assert.deepEqual(scan.body, start.body, 'The E stays still during the sweep.');
  assert.deepEqual(scan.body, [41, 41, 41], 'The E stays charcoal in dark mode.');
  assert.deepEqual(scan.middle, [119, 206, 81], 'The waveform retains the master signal green.');
  assert.deepEqual(scan.ahead, start.ahead, 'The trace ahead remains dim.');
  assert.notDeepEqual(scan.passed, start.passed);
  assert.deepEqual(scan.passed, scan.middle, 'The completed trace stays solid.');
  await preview.screenshot({ path: `${uiOutput}/model-loading-dark.png` });
  const hold = await sampleSweep(1200);
  assert.deepEqual(hold.ahead, scan.middle, 'The completed trace reaches the final segment.');
  assert.deepEqual(hold, await sampleSweep(1300));
  assert.deepEqual(await sampleSweep(1400), start, 'The next sweep begins at the left edge.');

  const expectStatic = async () => {
    await signal.waitFor();
    await indicator.waitFor({ state: 'hidden' });
    assert.equal(await animation(), 'none');
    assert.equal(
      await signal.evaluate((node) => getComputedStyle(node).backgroundColor),
      'rgb(119, 206, 81)',
    );
  };
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'reduced';
  });
  await expectStatic();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => delete document.documentElement.dataset.motion);
  await expectStatic();
  await page.evaluate(() => {
    document.documentElement.dataset.motion = 'full';
    document.documentElement.dataset.theme = 'light';
    document.documentElement.style.removeProperty('--profile-accent');
  });
  await indicator.waitFor({ state: 'visible' });
  assert.equal(await animation(), 'loading-signal-scan');
  assert.equal(await animationColor(), 'rgb(119, 206, 81)');
  releasePending();
  await ready();
  const before = await preview.screenshot();
  const { data, info } = await sharp(before)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let coloredPixels = 0;
  for (let i = 0; i < data.length; i += info.channels)
    if (data[i + 1] > data[i] + 15 && data[i + 1] > data[i + 2] + 15) coloredPixels++;
  assert.ok(coloredPixels > 500, 'The retained canvas must actually render the model.');
  await page.evaluate(() => window.preview('Test:Rotated'));
  await ready();
  const rotated = await preview.screenshot();
  assert.notDeepEqual(rotated, before, 'The library preview applies the declared native rotation.');
  const bounds = await preview.boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + bounds.height / 2 + 20, {
    steps: 8,
  });
  await page.mouse.up();
  assert.notDeepEqual(
    await preview.screenshot(),
    rotated,
    'Orbit gestures change the rendered view.',
  );
  const beforeResize = await preview.locator('canvas').evaluate((canvas) => canvas.width);
  await page.locator('#root').evaluate((el) => {
    el.style.width = '300px';
  });
  await page.waitForFunction((previous) => {
    const host = document.querySelector('.model-preview-canvas');
    const canvas = host?.querySelector('canvas');
    return (
      canvas?.width > 0 &&
      canvas.width < previous &&
      canvas.width === Math.floor(host.clientWidth * Math.min(devicePixelRatio, 2))
    );
  }, beforeResize);
  // Allow the actual inertia of the last orbit gesture to settle before loss.
  await page.waitForFunction(() => {
    const node = document.querySelector('.model-preview canvas');
    const count = node.dataset.renderCount;
    node.idleFrames = node.lastCount === count ? node.idleFrames + 1 : 0;
    node.lastCount = count;
    return node.idleFrames >= 5;
  });
  const beforeLoss = await preview.locator('canvas').screenshot();
  await verifyPreviewCanvas(page, preview.locator('canvas'), { loss: true });
  assert.ok(
    beforeLoss.equals(await preview.locator('canvas').screenshot()),
    'Device recovery preserves the orbit and image.',
  );
  await preview
    .locator('canvas')
    .evaluate((node) => window.graphicsContexts.attached.get(node).device.destroy());
  await preview.getByRole('alert').filter({ hasText: 'WebGPU device lost' }).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
  });
  await preview.getByRole('button', { name: 'Retry preview' }).click();
  await preview.getByRole('alert').filter({ hasText: 'WebGPU is unavailable' }).waitFor();
  await page.evaluate(() => {
    delete navigator.gpu;
  });
  await preview.getByRole('button', { name: 'Retry preview' }).click();
  await ready();
  await page.evaluate(() => window.preview('Test:Missing'));
  await preview.getByRole('alert').filter({ hasText: 'unavailable' }).waitFor();
  assert.equal(
    await preview.getByRole('button', { name: 'Retry preview', exact: true }).isVisible(),
    true,
  );
  assert.equal(
    await preview.locator('canvas').count(),
    0,
    'Failed replacements remove the previous model.',
  );
  await page.evaluate(() => window.preview('Test:Second'));
  await ready();
  await preview.screenshot({ path: `${uiOutput}/model-preview.png` });
  await page.evaluate(() => window.preview(null));
  await preview.waitFor({ state: 'detached' });
  console.log('Library preview', await verifyGraphicsContexts(page));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: centered animated Signal E loading, reduced motion, visible 3D mesh, orbit, resize, failure/retry control, replacement and unmount.',
  );
} finally {
  await browser.close();
}
