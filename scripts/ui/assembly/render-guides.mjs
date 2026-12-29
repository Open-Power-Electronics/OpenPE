import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
import { observeModelViewport } from '../../test-support/model-viewport.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createCheckOutput } from '../../test-support/output.mjs';

const uiOutput = await createCheckOutput(import.meta.url);

// Isolated GPU functional coverage using synthetic radiance, not a path-tracing
// quality benchmark or evidence of native CAD/model parsing or optical accuracy.
const bundle = await build({
  stdin: {
    contents: `
import { checkAcrylicEdge, checkAcrylicGuides, checkPanelRadiance, checkSubpixelCoverage, checkSurfaceFilter } from './scripts/ui/support/render-optics.mjs';
Object.assign(window, {checkAcrylicEdge, checkAcrylicGuides, checkPanelRadiance, checkSubpixelCoverage, checkSurfaceFilter});`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  define: { 'import.meta.url': 'undefined' },
});
const browser = await chromium.launch({
  headless: true,
  channel:
    process.env.OPENPE_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
});
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
  await page.addInitScript(observeGraphicsContexts);
  await page.addInitScript(observeModelViewport, { capture: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const origin = 'http://127.0.0.1/';
  await page.route(origin, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>OpenPE guide regression</title><body></body>',
    }),
  );
  await page.goto(origin);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const report = await page.evaluate(() => window.checkSurfaceFilter());
  report.acrylic = await page.evaluate(() => window.checkAcrylicGuides());
  // The cover and frame have unrelated triangulations. Check flush contact in
  // both submission orders, and a real air gap just beyond the ray offset.
  report.contacts = await page.evaluate(async () => [
    await window.checkAcrylicGuides(0),
    await window.checkAcrylicGuides(0, true),
    await window.checkAcrylicGuides(0.01),
  ]);
  report.lighting = await page.evaluate(() => window.checkPanelRadiance());
  report.coverage = await page.evaluate(() => window.checkSubpixelCoverage());
  report.edge = await page.evaluate(() => window.checkAcrylicEdge(0));
  report.finishedEdge = await page.evaluate(() => window.checkAcrylicEdge(0.16));
  report.graphics = await verifyGraphicsContexts(page);
  await writeFile(
    `${uiOutput}/summary.json`,
    JSON.stringify(report, null, 2) + '\n',
  );
  assert.equal(report.acrylic.pixels, 257 * 127);
  assert.ok(report.planeError < 0.001, 'Off-axis reconstruction follows the sloped surface.');
  console.log('WebGPU subpixel coverage', JSON.stringify(report.coverage));
  assert.deepEqual(
    report.coverage.results.map((s) => s.samples),
    [8, 16, 32, 64, 8],
  );
  for (const sample of report.coverage.results)
    assert.ok(sample.maxError < 0.001, 'Thin strokes retain their one-eighth pixel coverage.');
  assert.ok(report.coverage.floorError < 0.001 && report.coverage.strokeError < 0.001);
  assert.equal(report.coverage.layers.length, 4);
  for (const { error } of report.coverage.layers)
    assert.ok(error < 0.001, 'Both BVH walks retain the first tied face and prefer a closer face.');
  console.log('WebGPU acrylic edges', JSON.stringify([report.edge, report.finishedEdge]));
  assert.ok(report.edge.minGreen > 0.8 && report.edge.maxGreen < 1.1, 'Polished edge');
  assert.ok(report.finishedEdge.minGreen > 0.5 && report.finishedEdge.maxGreen < 1.1, 'CAD edge');
  console.log('WebGPU softboxes', JSON.stringify(report.lighting));
  assert.deepEqual(
    report.lighting.map((s) => [s.label, s.samples]),
    [
      ['direct', 8],
      ['direct', 64],
      ['opaque', 8],
      ['culled', 8],
      ['translucent', 8],
      ['cutout', 8],
    ],
  );
  for (const sample of report.lighting)
    assert.ok(Number.isFinite(sample.maximumError) && sample.maximumError < 0.001);
  const acrylic = report.acrylic;
  console.log('WebGPU acrylic guide', JSON.stringify(acrylic));
  console.log('WebGPU acrylic backing', JSON.stringify(report.contacts));
  for (const contact of report.contacts) {
    assert.equal(contact.wrongSurface, 0, 'The ray must not skip the backing under acrylic.');
    assert.ok(contact.maxRayErrorMm < 0.001);
  }
  assert.equal(acrylic.wrongSurface, 0);
  // At this scale a half-float colour step is up to 0.125 mm.
  assert.ok(
    acrylic.maxPositionError < 0.126,
    'The ray reaches the predicted point through both interfaces.',
  );
  assert.ok(acrylic.maxNormalError < 0.00001);
  // Float32 depth measures the same refracted X coordinate independently.
  assert.ok(acrylic.maxRayErrorMm < 0.001);
  const linear = (byte) => ((byte / 255 + 0.055) / 1.055) ** 2.4;
  const close = (actual, expected, message) =>
    assert.ok(Math.abs(actual - expected) < 0.002, `${message}: ${actual} versus ${expected}`);
  close(report.solid.normalDepth[2], 1, 'Front normal points toward the camera');
  close(report.solid.normalDepth[3], 4.5, 'Opaque cutout paint retains front depth');
  close(report.solid.albedo[0], linear(204), 'Mapped colour is linear, without tone mapping');
  close(report.hole.normalDepth[3], 5, 'Alpha-test aperture reveals actual rear geometry');
  close(report.hole.albedo[0], linear(64), 'Aperture reveals rear albedo, not a solid rectangle');
  close(report.optical.albedo[3], 0.6, 'Optical strength retains authored alpha/transmission');
  close(report.optical.normalDepth[3], 4.5, 'Optical guide describes the nearest surface');
  assert.deepEqual(
    report.optical.albedo,
    report.opticalNeighbour,
    'Ordinary transparent components retain their own first-surface guide.',
  );
  close(report.rear.depth, 5, 'CAD acrylic uses the surface behind the cover');
  close(report.rear.mark, 1, 'The guide preserves rear lettering');
  close(report.rear.neighbour, linear(64), 'The guide distinguishes the rear board');
  assert.ok(
    report.contact.mean > 0.135 && report.besideContact.mean < 0.095,
    'A two-pixel low-contrast contact stays distinct through the cover.',
  );
  assert.ok(
    report.besideContact.variance < report.inputFlat.variance * 0.2,
    'The interior of a flat rear surface still receives spatial denoising.',
  );
  assert.ok(
    report.outputFlat.variance < report.inputFlat.variance * 0.15,
    'Guided reconstruction suppresses synthetic flat-surface variance.',
  );
  assert.ok(
    Math.abs(report.outputFlat.mean - report.inputFlat.mean) < 0.01,
    'Denoising retains mean linear radiance.',
  );
  assert.ok(
    Math.abs(report.shadow.mean - 0.16) < 0.02 &&
      Math.abs(report.besideShadow.mean - 0.25) < 0.01 &&
      report.besideShadow.mean - report.shadow.mean > 0.065,
    'An eight-pixel shadow without a guide boundary keeps most of its 0.09 contrast.',
  );
  assert.ok(
    report.outputReflection.variance < report.inputReflection.variance * 0.17 &&
      Math.abs(report.outputReflection.mean - report.inputReflection.mean) < 0.01,
    'Reflections on a uniform surface lose isolated noise and retain their mean brightness.',
  );
  assert.ok(
    Math.abs(report.outputLine.mean - 0.025) < 0.005,
    'A two-pixel line without a guide boundary remains distinct from reflection noise.',
  );
  assert.ok(
    report.outputMark.mean > 1.1,
    'The four-pixel mark retains its HDR brightness through the optical guard.',
  );
  assert.ok(
    report.outputBesideMark.mean < 0.12,
    'The optical guard prevents bright-mark bleeding.',
  );
  assert.equal(report.sourceUnchanged, true);
  assert.equal(report.materialsRestored, true);
  assert.equal(report.finiteOutput, true);
  assert.equal(report.opaqueOutput, true);
  for (const [kind, count] of Object.entries(report.liveResources))
    assert.equal(count, 0, `All test-owned ${kind} objects are released.`);
  assert.deepEqual(errors, [], 'Guide and filter shaders produce no browser errors.');
  console.log(
    'Model render guide GPU check passed: cutouts, first-surface optics, synthetic denoising, narrow marks and complete resource release.',
  );
} finally {
  await browser.close();
}
