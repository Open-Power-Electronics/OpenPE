import { desktopTestDirectory } from '../test-support/output.mjs';
import { observeGraphicsContexts, verifyGraphicsContexts } from '../test-support/webgpu.mjs';
// Explicit opt-in desktop regression against a production build. Use a fresh
// application profile, no user projects, no writes to the original example.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { readNativeFiles } from '../source-editor-test-helpers.mjs';
import {
  prepareRendererArtifact,
  verifyRendererArtifact,
} from '../benchmarks/support/artifact.mjs';
import { acquireBenchmarkLock, closeOwnedApplication } from '../benchmarks/support/safety.mjs';
import { measureWindowInputs } from '../test-support/desktop-window-input.mjs';
import { runCanvasAction } from '../test-support/canvas-menu.mjs';
import { difference, drawingPixels } from '../test-support/drawing-pixels.mjs';

// A separate delivery path for the same production renderer. The original
// CDP benchmark owns its clock calibration, thresholds and failure status.
// Here only the isolated window receives input. No OS cursor is injected.
async function measureWindowWheels(application, page, canvas, name) {
  const box = await canvas.boundingBox();
  assert.ok(box);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  const plan = Array.from({ length: 8 }, (_, index) => ({
    type: 'wheel',
    input: { type: 'mouseWheel', canScroll: true, deltaX: 0, x, y, deltaY: index % 2 ? -50 : 50 },
  }));
  const drawing = await canvas.elementHandle();
  try {
    const result = await measureWindowInputs(application, page, name, plan, drawing);
    for (const event of result.events) {
      assert.ok(event.onDrawing);
      assert.ok(
        event.after && event.domMs <= event.secondMs,
        'Expected camera change by the second frame for ' + JSON.stringify(event),
      );
      const factor =
        name === 'schematic' ? (event.delta > 0 ? 1.1 : 0.9) : event.delta > 0 ? 1.12 : 1 / 1.12;
      const width = (view) => Number(view.trim().split(/\s+/)[2]);
      assert.ok(
        Math.abs(width(event.after) - width(event.before) * factor) < 1e-5,
        'Zoom applied at the requested scale.',
      );
    }
    return result;
  } finally {
    await drawing.dispose();
  }
}

async function measureWindowPan(application, page, canvas, name) {
  const box = await canvas.boundingBox();
  assert.ok(box);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  const position = { x, y, button: 'middle' };
  const held = { ...position, modifiers: ['middlebuttondown'] };
  const plan = [
    { type: 'pointerdown', input: { ...held, type: 'mouseDown', clickCount: 1 } },
    ...Array.from({ length: 6 }, (_, index) => {
      const angle = ((index + 1) * Math.PI) / 3;
      return {
        type: 'pointermove',
        input: {
          ...held,
          type: 'mouseMove',
          x: Math.round(x + 45 * Math.sin(angle)),
          y: Math.round(y + 25 * Math.sin(2 * angle)),
        },
      };
    }),
    { type: 'pointerup', input: { ...position, type: 'mouseUp', clickCount: 1 } },
  ];
  const drawing = await canvas.elementHandle();
  try {
    const result = await measureWindowInputs(application, page, name + '-pan', plan, drawing);
    const values = (view) => view.trim().split(/\s+/).map(Number);
    const start = values(result.events[0].before);
    assert.ok(result.events.every((event) => event.onDrawing));
    for (const event of result.events.slice(1, -1)) {
      assert.ok(
        event.after && event.domMs <= event.secondMs,
        'Expected a pan by the second frame.',
      );
      const next = values(event.after);
      assert.ok(Math.abs(start[2] - next[2]) < 1e-5 && Math.abs(start[3] - next[3]) < 1e-5);
    }
    const end = values(result.events.at(-1).before);
    assert.ok(
      start.every((v, i) => Math.abs(v - end[i]) < 1e-5),
      'A closed pan returns to its starting view.',
    );
    return result;
  } finally {
    await drawing.dispose();
  }
}

const windowInput = process.argv.includes('--window-input');
const profile = await desktopTestDirectory(import.meta.url);
const release = await acquireBenchmarkLock(path.resolve('test-results/editor-experience.lock'));
let application;
const results = [];
try {
  const renderer = await prepareRendererArtifact({
    workspaceRoot: process.cwd(),
    profile,
    rendererSnapshot: process.env.OPENPE_EXPERIENCE_RENDERER_SNAPSHOT,
  });
  application = await electron.launch({
    args: [renderer.launchPath],
    cwd: process.cwd(),
    env: { ...process.env, OPENPE_DATA_DIR: profile, OPENPE_TEST: '1', OPENPE_DEV_URL: '' },
    timeout: 30000,
  });
  const page = await application.firstWindow();
  await page.evaluate(observeGraphicsContexts);
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setBounds({ width: 1380, height: 890 });
    window.show();
  });
  await page.bringToFront();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const frame = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  const schematic = page.getByTestId('schematic-canvas');
  const layout = page.getByTestId('layout-canvas');
  // Independent of the guarded benchmark. Record visual acknowledgement
  // separately from the first observed publication of dirty project state.
  async function timeEdit(canvas, key, name) {
    if (windowInput) await canvas.focus();
    await page.evaluate((key) => {
      window.editClock = {};
      function record(event) {
        if (event.key !== key) return;
        window.removeEventListener('keydown', record, true);
        const now = () => performance.now() - event.timeStamp;
        const times = window.editClock;
        times.captureMs = now();
        requestAnimationFrame(() => {
          times.firstCallbackMs = now();
          requestAnimationFrame(() => (times.secondCallbackMs = now()));
        });
        const observer = new MutationObserver(() => {
          if (
            times.pendingMs === undefined &&
            document.querySelector('[data-copper-pending], [data-motion-pending]')
          ) {
            times.pendingMs = now();
            if (key === 'ArrowRight')
              times.preview = document
                .querySelector('[data-testid="symbol-hit-R1"]')
                ?.getAttribute('transform');
          }
          if (!document.querySelector('.dirty-dot')) return;
          times.dirtyMs = now();
          observer.disconnect();
        });
        observer.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-copper-pending', 'data-motion-pending'],
        });
      }
      window.addEventListener('keydown', record, true);
    }, key);
    if (windowInput) {
      const keyCode = key === 'ArrowRight' ? 'Right' : key;
      results.push(
        await measureWindowInputs(application, page, name, [
          { type: 'keydown', key, input: { type: 'keyDown', keyCode } },
          { type: 'keyup', key, input: { type: 'keyUp', keyCode } },
        ]),
      );
    } else await canvas.press(key);
    await page.locator('.dirty-dot').first().waitFor();
    await frame();
    const times = await page.evaluate(() => window.editClock);
    assert.ok(times.dirtyMs > 0 && times.secondCallbackMs > 0);
    results.push({ name, times });
    console.log(name, JSON.stringify(times));
    return times;
  }
  async function compare(first, second) {
    const [gpu, reference] = await Promise.all(
      [first, second].map((name) => drawingPixels(path.join(profile, name + '.png'))),
    );
    const delta = difference(gpu, reference);
    console.log('Desktop pixels', first, second, delta);
    results.push({ first, second, delta });
    if (second.endsWith('-svg')) {
      assert.ok(
        delta.mean < 3 && delta.large < gpu.length / 300,
        'Reference alignment on the native project',
      );
    } else {
      assert.ok(
        delta.mean < 0.25 && delta.large < 120,
        'Recovered WebGPU pixel alignment on the native project',
      );
    }
  }
  async function check(canvas, backend, name) {
    await canvas.waitFor();
    await canvas
      .locator('[data-vector-painted="' + backend + '"]')
      .first()
      .waitFor({ state: 'attached' });
    await frame();
    const snapshot = await canvas.evaluate((svg) => ({
      editor: svg.dataset.testid,
      backend: svg.dataset.drawingBackend,
      padLabels: svg.querySelectorAll('[data-vector-label] [data-pad-label]').length,
      hiddenLabels: [...svg.querySelectorAll('[data-vector-label]')].reduce((sum, group) => {
        const band = group.dataset.vectorLabel;
        const plane = group.closest('[data-vector-plane]');
        const covered = plane.hasAttribute('data-vector-band-' + band);
        const style = getComputedStyle(group);
        const hidden = style.display === 'none';
        const transparent = style.opacity === '0';
        if (
          hidden !== (covered && band !== '4') ||
          transparent !== (covered && band === '4') ||
          (!covered && style.opacity !== '1')
        )
          throw new Error(`Unexpected SVG lettering in ${plane.dataset.vectorPlane} band ${band}.`);
        return (
          sum + (hidden || transparent ? group.querySelectorAll('[data-pad-label]').length : 0)
        );
      }, 0),
      labels: [...svg.querySelectorAll('[data-vector-lettering]')].reduce(
        (sum, group) => sum + Number(group.dataset.vectorLettering),
        0,
      ),
      view: svg.getAttribute('data-layout-camera-view') ?? svg.getAttribute('viewBox'),
      raster: [...svg.querySelectorAll('[data-vector-painted] canvas')].map((node) => ({
        plane: node.closest('[data-vector-plane]').dataset.vectorPlane,
        active: window.graphicsContexts.attached.get(node)?.lost === false,
        width: node.width,
        height: node.height,
      })),
      passes: Object.fromEntries(
        [...svg.querySelectorAll('[data-vector-painted]')].map((group) => [
          group.dataset.vectorPlane,
          Number(group.querySelector('[data-vector-target]').dataset.instances),
        ]),
      ),
      targets: svg.querySelectorAll('[data-layout-track-target]').length,
    }));
    results.push({ name, ...snapshot });
    console.log(name, JSON.stringify(snapshot));
    assert.equal(snapshot.backend, backend);
    assert.ok(
      snapshot.raster.every((r) => r.active),
      'Every plane uses a live WebGPU context.',
    );
    const grid = snapshot.raster.find(({ plane }) => plane === 'grid');
    const allocated = snapshot.raster.reduce(
      (pixels, { width, height }) => pixels + width * height,
      0,
    );
    const full = grid.width * grid.height * snapshot.raster.length;
    assert.ok(allocated > 0 && allocated <= full && allocated <= 24_000_000);
    if (name.endsWith('-initial'))
      assert.ok(allocated < full, 'Fit should crop transparent margins.');
    if (canvas === schematic) {
      assert.ok(snapshot.passes.schematic > 1000);
    } else {
      assert.ok(snapshot.targets > 300);
      assert.equal(
        snapshot.hiddenLabels,
        snapshot.labels,
        'Only submitted labels leave native SVG.',
      );
      if (name === 'layout-cancel') {
        assert.ok(
          snapshot.labels > 0 && snapshot.labels < snapshot.padLabels,
          'The track view must exercise simultaneous GPU and native labels.',
        );
      }
      if (name.endsWith('-initial')) {
        assert.ok(snapshot.padLabels > 0, 'The fixture must exercise pad labels.');
        assert.equal(
          snapshot.labels,
          snapshot.padLabels,
          'Every eligible label must be submitted.',
        );
      }
      assert.equal(snapshot.passes['F.Cu'] + snapshot.passes['B.Cu'], snapshot.targets);
      assert.ok(snapshot.passes['pads-F.Cu'] > 250);
      assert.ok(snapshot.passes['art-F.SilkS'] > 0);
      assert.ok(snapshot.passes['art-Edge.Cuts'] > 0);
      for (const key of ['fill-F.Cu', 'fill-B.Cu']) assert.ok(snapshot.passes[key] > 1000);
    }
    await canvas.screenshot({ path: path.join(profile, name + '.png') });
    return snapshot;
  }
  await button('Open EMC Flyback example').click({ timeout: 30000 });
  await schematic.waitFor({ timeout: 30000 });
  const firstSheet = await check(schematic, 'webgpu', 'schematic-initial');
  if (windowInput) {
    results.push(await measureWindowWheels(application, page, schematic, 'schematic'));
    results.push(await measureWindowPan(application, page, schematic, 'schematic'));
    await runCanvasAction(page, 'Fit to canvas');
    await frame();
    sameViewport(await schematic.getAttribute('viewBox'), firstSheet.view);
  }
  await button('Source').click();
  const original = await readNativeFiles(page);
  await button('Schematic').click();
  await check(schematic, 'webgpu', 'schematic-restored');
  const resistor = page.getByTestId('symbol-hit-R1');
  const pose = await resistor.getAttribute('transform');
  if (windowInput) {
    const box = await resistor.boundingBox();
    assert.ok(box);
    const point = {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
      button: 'left',
      clickCount: 1,
    };
    await page.mouse.move(point.x, point.y);
    await frame();
    results.push(
      await measureWindowInputs(application, page, 'schematic-pick', [
        { type: 'pointerdown', input: { type: 'mouseDown', ...point } },
        { type: 'pointerup', input: { type: 'mouseUp', ...point } },
      ]),
    );
  } else await resistor.click();
  await schematic.focus();
  const movement = await timeEdit(schematic, 'ArrowRight', 'schematic-move-timing');
  await frame();
  const moved = await resistor.getAttribute('transform');
  assert.notEqual(moved, pose);
  assert.equal(movement.preview, moved, 'The first submitted motion is the exact accepted pose.');
  assert.ok(movement.pendingMs > 0 && movement.pendingMs < movement.dirtyMs);
  await check(schematic, 'webgpu', 'schematic-edit');
  await schematic.press('ControlOrMeta+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  assert.equal(await resistor.getAttribute('transform'), pose);
  await resistor.click();
  await schematic.focus();
  // Dispatch composition and cancellation in the first pending microtask,
  // before a fast machine can complete the scheduled serializer.
  await schematic.evaluate((canvas) => {
    const observer = new MutationObserver(() => {
      if (!canvas.hasAttribute('data-motion-pending')) return;
      observer.disconnect();
      const escape = (options = {}) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
          ...options,
        });
        canvas.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const composing = escape({ isComposing: true });
      const legacyComposing = escape({ keyCode: 229 });
      window.motionCancel = {
        composing,
        legacyComposing,
        preview: document.querySelector('[data-testid="symbol-hit-R1"]')?.getAttribute('transform'),
        cancelled: escape(),
      };
    });
    observer.observe(canvas, { attributes: true, attributeFilter: ['data-motion-pending'] });
  });
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
    () => window.motionCancel && !document.querySelector('[data-motion-pending]'),
  );
  await frame();
  const cancelled = await page.evaluate(() => window.motionCancel);
  assert.deepEqual(cancelled, {
    composing: false,
    legacyComposing: false,
    preview: moved,
    cancelled: true,
  });
  assert.equal(await resistor.getAttribute('transform'), pose);
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  results.push({ name: 'schematic-motion-cancel', ...cancelled });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-motion-pending]') && !!document.querySelector('.dirty-dot'),
  );
  const repeated = await resistor.getAttribute('transform');
  assert.notEqual(repeated, moved);
  assert.notEqual(repeated, pose);
  await schematic.press('ControlOrMeta+z');
  await frame();
  assert.equal(await resistor.getAttribute('transform'), moved);
  await schematic.press('ControlOrMeta+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  assert.equal(await resistor.getAttribute('transform'), pose);
  results.push({ name: 'schematic-repeat', pose, moved, repeated, exactUndo: true });
  await button('Layout').click();
  await check(layout, 'webgpu', 'layout-initial');
  if (windowInput) {
    results.push(await measureWindowWheels(application, page, layout, 'layout'));
    results.push(await measureWindowPan(application, page, layout, 'layout'));
  }
  assert.equal(await schematic.locator('[data-vector-target] canvas').count(), 0);
  await runCanvasAction(page, 'Fit board to canvas');
  const fitted = await check(layout, 'webgpu', 'layout-fit');
  assert.equal(fitted.labels, fitted.padLabels);
  const trackId = '55e76c6c-a882-41a3-85b9-455b1a2d200e';
  const track = layout.locator('[data-selection-id="' + trackId + '"] [data-layout-track-target]');
  const midpoint = (target = track) =>
    target.evaluate((line) => {
      const mx = (line.x1.baseVal.value + line.x2.baseVal.value) / 2;
      const my = (line.y1.baseVal.value + line.y2.baseVal.value) / 2;
      const at = new DOMPoint(mx, my).matrixTransform(line.getScreenCTM());
      return { x: at.x, y: at.y };
    });
  async function zoomToTrack(target = track) {
    // The pixel references must use identical camera inputs. Anchor this
    // setup to whole screen pixels and wait for each native viewBox before
    // picking the next point. A transient CSS matrix is rounded by Chromium.
    // The separate paced wheel checks still exercise transient presentation.
    for (let i = 0; i < 20; i++) {
      if (await layout.evaluate((svg) => svg.getScreenCTM().a >= 24)) break;
      const before = await layout.getAttribute('viewBox');
      const position = await midpoint(target);
      await page.mouse.move(Math.round(position.x), Math.round(position.y));
      await page.mouse.wheel(0, -240);
      await page.waitForFunction((previous) => {
        const svg = document.querySelector('[data-testid="layout-canvas"]');
        return (
          svg &&
          !svg.hasAttribute('data-layout-camera-view') &&
          svg.getAttribute('viewBox') !== previous
        );
      }, before);
    }
    assert.ok(await layout.evaluate((svg) => svg.getScreenCTM().a >= 24));
  }
  await zoomToTrack();
  const at = await midpoint();
  const trackCoordinates = () =>
    layout.evaluate((svg) =>
      [...svg.querySelectorAll('[data-layout-track-target]')].map((line) => [
        line.closest('[data-selection-id]').dataset.selectionId,
        ...['x1', 'y1', 'x2', 'y2'].map((key) => Number(line.getAttribute(key))),
      ]),
    );
  const initialTracks = await trackCoordinates();
  async function measureDrag(pointer) {
    const drawing = await layout.elementHandle();
    const line = await track.elementHandle();
    const scale = await layout.evaluate((svg) => svg.getScreenCTM().a);
    const x = Math.round(at.x);
    const start = { x, y: Math.round(at.y), button: 'left', clickCount: 1 };
    const held = { button: 'left', modifiers: ['leftbuttondown'] };
    const moves = Array.from({ length: 7 }, (_, index) => {
      const y = Math.round(at.y + (index % 2 ? -0.5 : 0.5) * scale);
      return { type: 'pointermove', input: { type: 'mouseMove', x, y, ...(pointer ? held : {}) } };
    });
    const plan = pointer
      ? [
          { type: 'pointerdown', input: { ...start, ...held, type: 'mouseDown' } },
          ...moves,
          { type: 'pointerup', input: { ...start, type: 'mouseUp', y: moves.at(-1).input.y } },
        ]
      : [
          { type: 'keydown', key: 'd', input: { type: 'keyDown', keyCode: 'D' } },
          { type: 'keyup', key: 'd', input: { type: 'keyUp', keyCode: 'D' } },
          ...moves,
        ];
    try {
      const result = await measureWindowInputs(
        application,
        page,
        pointer ? 'layout-drag-pointer' : 'layout-drag-key',
        plan,
        drawing,
        line,
      );
      const poses = result.events.filter((event) => event.type === 'pointermove');
      assert.equal(poses.length, moves.length);
      for (const [index, event] of poses.entries()) {
        assert.ok(event.onDrawing && event.domMs <= event.secondMs, JSON.stringify(event));
        assert.equal(Number(event.after), index % 2 ? 64.5 : 65.5);
      }
      results.push(result);
    } finally {
      await line.dispose();
      await drawing.dispose();
    }
  }
  async function preview(measure = false) {
    await layout.focus();
    await page.mouse.move(at.x, at.y);
    if (measure) await measureDrag(false);
    else {
      await layout.press('d');
      await layout.locator('[data-track-drag-preview]').waitFor({ state: 'attached' });
      const scale = await layout.evaluate((svg) => svg.getScreenCTM().a);
      await page.mouse.move(at.x, at.y + scale * 0.5);
    }
    await frame();
    await page.waitForFunction(
      (id) =>
        Number(
          document
            .querySelector('[data-selection-id="' + id + '"] [data-layout-track-target]')
            ?.getAttribute('y1'),
        ) === 65.5,
      trackId,
    );
    assert.equal(await layout.getAttribute('data-drawing-backend'), 'webgpu');
    assert.equal(await page.locator('.dirty-dot').count(), 0);
    return trackCoordinates();
  }
  const backPlane = layout.locator('[data-vector-plane="fill-B.Cu"] canvas');
  const backBefore = await backPlane.elementHandle();
  const backingSize = (node) => [node.width, node.height];
  const backPixels = await backPlane.evaluate(backingSize);
  // The worker can replace a pending mask before the whole input sequence
  // finishes. Observe the first masked paint on the original front canvas.
  await layout.evaluate((svg) => {
    const fill = svg.querySelector('[data-vector-plane="fill-F.Cu"]');
    const original = fill.querySelector('canvas');
    const observer = new MutationObserver(() => {
      if (!fill.querySelector('[data-track-mask]')) return;
      window.firstMaskPaint = {
        retained: !!original && fill.querySelector('canvas') === original,
        backend: fill.getAttribute('data-vector-painted'),
      };
      observer.disconnect();
    });
    observer.observe(fill, {
      attributes: true,
      attributeFilter: ['data-track-mask'],
      subtree: true,
    });
  });
  const firstPreview = await preview(windowInput);
  assert.ok(
    await backPlane.evaluate((node, before) => node === before, backBefore),
    'Moving a front track keeps the unchanged back copper plane',
  );
  assert.deepEqual(
    await backPlane.evaluate(backingSize),
    backPixels,
    'A temporary front mask keeps the back copper raster at the same resolution',
  );
  const mask = await page.evaluate(() => window.firstMaskPaint);
  assert.deepEqual(mask, { retained: true, backend: 'webgpu' });
  results.push({ name: 'layout-track-mask', ...mask });
  await backBefore.dispose();
  await layout.press('Escape');
  await layout.locator('[data-track-drag-preview]').waitFor({ state: 'detached' });
  assert.equal(await layout.locator('[data-track-mask]').count(), 0);
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  assert.equal(Number(await track.getAttribute('y1')), 64.9017);
  assert.deepEqual(await trackCoordinates(), initialTracks);
  const afterCancel = await check(layout, 'webgpu', 'layout-cancel');
  assert.deepEqual(await preview(), firstPreview);
  await layout.press('Enter');
  await page.locator('[data-copper-pending]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  assert.deepEqual(await trackCoordinates(), firstPreview);
  await layout.press('Escape');
  await page.locator('[data-copper-pending]').waitFor({ state: 'detached' });
  assert.deepEqual(await trackCoordinates(), initialTracks);
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  results.push({ name: 'layout-cancel-during-calculation', unchanged: true });
  // Verify a complete transaction independently of the paced latency benchmark.
  assert.deepEqual(await preview(), firstPreview);
  const timing = await timeEdit(layout, 'Enter', 'layout-transaction-timing');
  assert.ok(timing.pendingMs > 0 && timing.pendingMs < timing.dirtyMs);
  assert.equal(await page.locator('[data-copper-pending]').count(), 0);
  await layout.locator('[data-track-drag-preview]').waitFor({ state: 'detached' });
  assert.deepEqual(await trackCoordinates(), firstPreview, 'Commit exactly the displayed preview');
  await check(layout, 'webgpu', 'layout-committed');
  await layout.press('ControlOrMeta+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  await layout.press('Escape');
  assert.deepEqual(await trackCoordinates(), initialTracks);
  await check(layout, 'webgpu', 'layout-undo');
  if (windowInput) {
    await page.mouse.click(at.x, at.y);
    await page.mouse.move(at.x, at.y);
    await measureDrag(true);
    await page.locator('.dirty-dot').first().waitFor();
    assert.deepEqual(
      await trackCoordinates(),
      firstPreview,
      'Pointer release commits the same pose',
    );
    await layout.press('ControlOrMeta+z');
    await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
    await layout.press('Escape');
    assert.deepEqual(await trackCoordinates(), initialTracks);
  }
  // An ordinary Properties edit on a filled board uses the same Core transaction.
  const center = await midpoint();
  await page.mouse.move(center.x, center.y);
  await layout.press('e');
  const width = page
    .getByRole('complementary', { name: 'Layout properties' })
    .getByRole('spinbutton', { name: 'Width (mm)', exact: true });
  assert.equal(Number(await width.inputValue()), 1);
  await width.fill('0.9');
  const property = await timeEdit(width, 'Enter', 'layout-track-property-timing');
  assert.ok(property.pendingMs > 0 && property.pendingMs < property.dirtyMs);
  assert.equal(await page.locator('[data-copper-pending]').count(), 0);
  assert.equal(Number(await width.inputValue()), 0.9);
  assert.deepEqual(await trackCoordinates(), initialTracks);
  await layout.press('ControlOrMeta+z');
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  assert.equal(Number(await width.inputValue()), 1);
  // An asynchronous Enter disables the field. Its blur shares one acceptance
  // and cancellation keeps the unapplied draft.
  await width.fill('0.95');
  await width.press('Enter');
  await page.locator('[data-copper-pending]').waitFor({ state: 'attached' });
  assert.ok(await width.isDisabled());
  assert.ok(
    await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return document.activeElement === document.body;
    }),
  );
  assert.equal(await layout.getAttribute('data-copper-pending'), 'true');
  const composing = await page.evaluate(() =>
    [{ isComposing: true }, { keyCode: 229 }].map((options) =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      ),
    ),
  );
  assert.deepEqual(composing, [true, true]);
  assert.equal(await layout.getAttribute('data-copper-pending'), 'true');
  await page.keyboard.press('Escape');
  await page.locator('[data-copper-pending]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  assert.equal(Number(await track.getAttribute('data-layout-track-target')), 1);
  assert.equal(Number(await width.inputValue()), 0.95);
  await width.press('Escape');
  assert.equal(Number(await width.inputValue()), 1);
  results.push({ name: 'layout-cancel-property-calculation', composing, unchanged: true });
  await layout.press('Escape');
  assert.deepEqual(await trackCoordinates(), initialTracks);
  if (windowInput) {
    // The pinned rear DRV span has to reroute around fixed copper. Keep this
    // extra workload after the ordinary edit sequence, on the same board.
    await layout.press('Home');
    await button('B.Cu').click();
    await frame();
    const obstacle = layout.locator(
      '[data-layout-track-target][x1="87"][y1="119.1195"][x2="87"][y2="109.38"]',
    );
    await zoomToTrack(obstacle);
    const originalRear = await trackCoordinates();
    const p = await midpoint(obstacle);
    const scale = await layout.evaluate((svg) => svg.getScreenCTM().a);
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const deltas = [-0.5, -1, -1.5, -2, -1.5, -1, -2];
    const plan = [
      { type: 'keydown', key: 'd', input: { type: 'keyDown', keyCode: 'D' } },
      { type: 'keyup', key: 'd', input: { type: 'keyUp', keyCode: 'D' } },
      ...deltas.map((dx) => ({
        type: 'pointermove',
        input: { type: 'mouseMove', x: x + Math.round(dx * scale), y },
      })),
    ];
    await layout.focus();
    await page.mouse.move(x, y);
    const drawing = await layout.elementHandle();
    const line = await obstacle.elementHandle();
    try {
      const moves = await measureWindowInputs(
        application,
        page,
        'layout-drag-obstacle',
        plan,
        drawing,
        line,
        'x1',
      );
      const steps = moves.events.filter((event) => event.type === 'pointermove');
      assert.equal(steps.length, deltas.length);
      for (const [i, event] of steps.entries()) {
        assert.ok(event.onDrawing && event.domMs <= event.secondMs, JSON.stringify(event));
        assert.equal(Number(event.after), 87 + deltas[i]);
      }
      results.push(moves);
    } finally {
      await line.dispose();
      await drawing.dispose();
    }
    await layout
      .locator('[data-track-drag-constrained="false"][data-track-drag-blocked="false"]')
      .waitFor({ state: 'attached' });
    const detour = await trackCoordinates();
    assert.notDeepEqual(detour, originalRear);
    const rear = await timeEdit(layout, 'Enter', 'layout-obstacle-timing');
    assert.ok(rear.pendingMs > 0 && rear.pendingMs < rear.dirtyMs);
    assert.deepEqual(await trackCoordinates(), detour, 'Commit the displayed detour once');
    await layout.press('ControlOrMeta+z');
    await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
    await layout.press('Escape');
    assert.deepEqual(await trackCoordinates(), originalRear);
    results.push({ name: 'layout-track-detour', steps: deltas.length, exactCommit: true });
    await layout.press('Home');
    await button('F.Cu').click();
    // A selected layer paints above the physical stack. Toggle priority off
    // for the original front-layer reference before comparing artwork.
    assert.equal(await layout.locator('[data-priority-layer="F.Cu"]').count(), 1);
    await button('F.Cu').click();
    assert.equal(await layout.locator('[data-priority-layer]').count(), 0);
    await frame();
    await zoomToTrack();
    assert.deepEqual(await trackCoordinates(), initialTracks);
    sameViewport(await layout.getAttribute('viewBox'), afterCancel.view);
  }
  await button('Source').click();
  assert.deepEqual(
    await readNativeFiles(page),
    original,
    'Undo of routing and Properties and cancelled routing retain the complete native set.',
  );
  results.push({
    nativeFiles: original.files.length,
    unchanged: true,
    tracks: initialTracks.length,
    exactCommit: true,
  });
  async function loseDevice(canvas) {
    await canvas
      .locator('[data-vector-painted] canvas')
      .first()
      .evaluate((element) => {
        const current = window.graphicsContexts.attached.get(element);
        window.lastDrawingDevice = current.device;
        current.device.destroy();
      });
    await canvas.evaluate((svg) => {
      window.rebuilt = () => {
        const element = svg.querySelector('[data-vector-painted] canvas');
        const next = window.graphicsContexts.attached.get(element);
        return next && next.device !== window.lastDrawingDevice && !next.lost;
      };
    });
    await page.waitForFunction(() => window.rebuilt());
  }
  await button('Layout').click();
  await loseDevice(layout);
  const recovered = await check(layout, 'webgpu', 'layout-recovered');
  assert.deepEqual(recovered.passes, afterCancel.passes);
  assert.equal(recovered.view, afterCancel.view);
  await compare('layout-undo', 'layout-recovered');
  await layout.press('Home');
  const fit = await check(layout, 'webgpu', 'layout-fit-recovered');
  sameViewport(fit.view, fitted.view);
  assert.equal(fit.labels, fitted.padLabels);
  await compare('layout-fit', 'layout-fit-recovered');
  await layout.press('Escape');
  await button('Schematic').click();
  await loseDevice(schematic);
  const restored = await check(schematic, 'webgpu', 'schematic-recovered');
  assert.deepEqual(restored.passes, firstSheet.passes);
  sameViewport(restored.view, firstSheet.view);
  await compare('schematic-initial', 'schematic-recovered');
  assert.equal(await layout.locator('[data-vector-target] canvas').count(), 0);
  // Withhold the adapter on each remount to check the native SVG artwork.
  await page.evaluate(() => {
    window.drawingAttempts = 0;
    Object.defineProperty(navigator, 'gpu', {
      get() {
        window.drawingAttempts++;
        return undefined;
      },
      configurable: true,
    });
  });
  function sameViewport(actual, expected) {
    // Reopening Fit can rederive the same size through a different floating-point scale.
    const values = actual.split(/\s+/).map(Number);
    const reference = expected.split(/\s+/).map(Number);
    assert.equal(values.length, 4);
    assert.equal(reference.length, 4);
    assert.ok(
      values.every((n, i) => Math.abs(n - reference[i]) < 1e-10),
      actual + ' vs ' + expected,
    );
  }
  async function reference(canvas, viewName, view, baseline) {
    const attempts = await page.evaluate(() => window.drawingAttempts);
    await button(viewName).click();
    await canvas.waitFor();
    await page.waitForFunction((count) => window.drawingAttempts > count, attempts);
    await frame();
    assert.equal(await canvas.getAttribute('data-drawing-backend'), null);
    assert.equal(await canvas.locator('[data-vector-painted]').count(), 0);
    sameViewport(await canvas.getAttribute('viewBox'), view);
    const name = viewName.toLowerCase() + '-svg';
    await canvas.screenshot({ path: path.join(profile, name + '.png') });
    await compare(baseline, name);
  }
  await reference(layout, 'Layout', fitted.view, 'layout-fit');
  await zoomToTrack();
  sameViewport(await layout.getAttribute('viewBox'), afterCancel.view);
  await layout.screenshot({ path: path.join(profile, 'layout-track-svg.png') });
  await compare('layout-undo', 'layout-track-svg');
  await reference(schematic, 'Schematic', firstSheet.view, 'schematic-initial');
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  assert.deepEqual(errors, []);
  results.push({ name: 'graphics', ...(await verifyGraphicsContexts(page)) });
  const verified = await verifyRendererArtifact(renderer);
  results.push({ name: 'verified', nativeFileCount: original.files.length, ...verified });
  console.log('Desktop checks passed. Native files verified', original.files.length, profile);
} finally {
  try {
    await closeOwnedApplication(application, application?.process());
    await writeFile(path.join(profile, 'drawing-results.json'), JSON.stringify(results, null, 2));
  } finally {
    await release();
  }
}
