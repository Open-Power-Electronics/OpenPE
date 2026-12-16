// Explicitly authorized, isolated Electron test. Measure the actual
// Layout camera changes as well as frame callbacks during zoom and pan.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { sendFocusedWindowInput } from './desktop-window-input.mjs';
import { layoutZoomPresentation } from './layout-zoom-presentation.mjs';
import { clockBracket, eventActionTiming } from './editor-experience-clock.mjs';
import { prepareRendererArtifact, verifyRendererArtifact } from './editor-experience-artifact.mjs';
import {
  acquireBenchmarkLock,
  closeOwnedApplication,
  createInputSender,
  createRunGuard,
  runPacedInputs,
} from './editor-experience-safety.mjs';
import { readNativeFiles } from './source-editor-test-helpers.mjs';
import { observeGraphicsContexts, verifyGraphicsContexts } from './webgpu-test-helpers.mjs';

const options = process.argv.slice(2);
const maximized = options.at(-1) === '--maximized';
if (maximized) options.pop();
const presentation = options.at(-1) === '--presentation';
if (presentation) options.pop();
const pan = options.at(-1) === '--pan';
if (pan) options.pop();
const [mode] = options;
const reversals = mode === '--reversals';
const longZoom = mode === '--long-zoom';
const comparison = mode === '--compare-emc' || mode === '--compare-lm2596';
assert.ok(!pan || comparison, '--pan requires a comparison board.');
assert.ok(!presentation || (comparison && !pan), '--presentation requires a wheel comparison.');
const buck = mode === '--compare-lm2596';
const board = buck ? 'LM2596 Buck' : 'EMC Flyback';
assert.deepEqual(options, reversals || longZoom || comparison ? [mode] : []);
const devUrl = process.env.OPENPE_DEV_URL || '';
if (devUrl) {
  assert.equal(devUrl, 'http://127.0.0.1:3000');
  assert.equal(process.env.OPENPE_EXPERIENCE_RENDERER_SNAPSHOT, undefined);
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  assert.ok(sorted.length && sorted.every(Number.isFinite));
  const q = (fraction) => +sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(2);
  return {
    n: sorted.length,
    median: q(0.5),
    p95: q(0.95),
    max: q(1),
    over33: values.filter((x) => x > 33.4).length,
    missed50: values.filter((x) => x >= 50).length,
  };
}

// Read the physical anchor once, outside the measured interval. Pick the pad
// with the most neighbours inside a circular 10% radius of the shorter axis.
function targets(svg) {
  const box = svg.getBoundingClientRect();
  const centre = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  const pads = new Map();
  for (const pad of svg.querySelectorAll('[data-pad-id]:not([data-pad-silkscreen])')) {
    if (pads.has(pad.dataset.padId)) continue;
    const { e: x, f: y } = pad.getScreenCTM();
    if (x <= box.left || x >= box.right || y <= box.top || y >= box.bottom) continue;
    pads.set(pad.dataset.padId, {
      x: Math.round(x),
      y: Math.round(y),
      label: pad.getAttribute('aria-label'),
    });
  }
  const radius = Math.min(box.width, box.height) * 0.1;
  let dense;
  const nearby = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= radius ** 2;
  for (const p of pads.values()) {
    const count = [...pads.values()].filter((q) => nearby(p, q)).length;
    if (!dense || count > dense.count) dense = { ...p, count };
  }
  return { centre, dense, pads: pads.size, width: box.width, height: box.height };
}

function observe(svg, { count, dragging, presentation }) {
  const read = () =>
    (svg.getAttribute('data-layout-camera-view') ?? svg.getAttribute('viewBox'))
      .trim()
      .split(/\s+/)
      .map(Number);
  // Capture the resting viewport before arming any timed input. Avoid a
  // synchronous layout read in the camera observer or the wheel handler.
  const { left, top, width, height } = svg.getBoundingClientRect();
  const started = performance.now();
  const events = [],
    frames = [],
    changes = [],
    longTasks = [],
    submissions = [];
  const before = read();
  let current = before;
  const received = Array.from({ length: count }, () => Promise.withResolvers());
  const eventType = dragging ? 'pointermove' : 'wheel';
  // A focused window can regain focus between two sends after the editor
  // has already released its pan. Never count that sequence as a drag.
  let interrupted = '';
  const stopPan = (event) => {
    if (events.length < count) interrupted ||= event.type + ' after ' + events.length + ' moves';
  };
  if (dragging) {
    window.addEventListener('blur', stopPan);
    svg.addEventListener('pointercancel', stopPan);
    svg.addEventListener('lostpointercapture', stopPan);
  }
  const onInput = (event) => {
    if (dragging && event.buttons !== 4) return;
    const index = events.length;
    const row = {
      trusted: event.isTrusted && svg.contains(event.target),
      ...(dragging
        ? { buttons: event.buttons, captured: svg.hasPointerCapture(event.pointerId) }
        : { delta: event.deltaY }),
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      seen: performance.now(),
    };
    if (presentation) performance.mark('openpe-event-' + index);
    events.push(row);
    received[index]?.resolve();
    requestAnimationFrame(() => {
      row.first = performance.now();
      requestAnimationFrame(() => (row.second = performance.now()));
    });
  };
  window.addEventListener(eventType, onInput, { capture: true, passive: true });
  const nativeChanges = [];
  const camera = new MutationObserver((records) => {
    for (const record of records)
      if (record.attributeName === 'viewBox')
        nativeChanges.push({ now: performance.now(), inputs: events.length });
    const next = read();
    if (next.some((value, i) => value !== current[i])) {
      const now = performance.now();
      if (presentation) performance.mark('openpe-pose-' + events.length);
      changes.push({ now, inputs: events.length, view: next });
      for (let i = events.length - 1; i >= 0 && !events[i].camera; i--) events[i].camera = now;
      current = next;
    }
  });
  camera.observe(svg, {
    attributes: true,
    attributeFilter: ['viewBox', 'data-layout-camera-view'],
  });
  const tasks = new PerformanceObserver((list) => {
    for (const task of list.getEntries()) longTasks.push([task.startTime, task.duration]);
  });
  tasks.observe({ entryTypes: ['longtask'] });
  const passes = {};
  const batches = [];
  let batch = [];
  const canvases = new Map(
    Array.from(svg.querySelectorAll('[data-vector-target] canvas'), (canvas) => [
      canvas,
      canvas.closest('[data-vector-plane]').dataset.vectorPlane,
    ]),
  );
  const sizes = () =>
    Object.fromEntries(
      [...canvases].map(([canvas, name]) => [name, [canvas.width, canvas.height]]),
    );
  const initialSizes = sizes();
  const context = GPUCanvasContext.prototype;
  const texture = context.getCurrentTexture;
  context.getCurrentTexture = function () {
    const name = canvases.get(this.canvas);
    if (name) {
      passes[name] = (passes[name] ?? 0) + 1;
      batch.push(name);
    }
    return texture.call(this);
  };
  let resizes = 0;
  const resize = new MutationObserver((changes) => (resizes += changes.length));
  for (const canvas of canvases.keys())
    resize.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
  const queue = GPUQueue.prototype;
  const submit = queue.submit;
  queue.submit = function (...args) {
    const result = submit.apply(this, args);
    submissions.push(performance.now());
    batches.push({ inputs: events.length, passes: batch });
    batch = [];
    return result;
  };
  let raf;
  function tick(time) {
    frames.push(time);
    if (frames.length < 1024) raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);
  return {
    async delivered(index) {
      await received[index].promise;
      const { at, seen, captured } = events[index];
      if (dragging && (interrupted || !captured || !svg.closest('.is-panning')))
        throw new Error(
          'Interrupted pan at move ' +
            (index + 1) +
            ': ' +
            (interrupted || 'missing pointer capture'),
        );
      return { at, seen, returned: performance.now(), lastTask: longTasks.at(-1) };
    },
    stop() {
      cancelAnimationFrame(raf);
      queue.submit = submit;
      context.getCurrentTexture = texture;
      resize.disconnect();
      camera.disconnect();
      tasks.disconnect();
      window.removeEventListener(eventType, onInput, true);
      if (dragging) {
        window.removeEventListener('blur', stopPan);
        svg.removeEventListener('pointercancel', stopPan);
        svg.removeEventListener('lostpointercapture', stopPan);
      }
      return {
        started,
        box: { left, top, width, height },
        before,
        after: read(),
        events,
        frames,
        changes,
        nativeChanges,
        initialSizes,
        finalSizes: sizes(),
        longTasks,
        submissions,
        batches,
        passes,
        resizes,
      };
    },
  };
}

function checkWheel(result, deltas, anchor) {
  const { events, before, changes } = result;
  assert.ok(result.batches.some((batch) => batch.passes.includes('pads-F.Cu')));
  let width = before[2];
  const widths = events.map((e, i) => {
    assert.ok(e.x === anchor.x && e.y === anchor.y);
    assert.equal(e.delta, -deltas[i]);
    width *= e.delta < 0 ? 1 / 1.12 : 1.12;
    return width;
  });
  const { left, top, width: w, height: h } = result.box;
  const u = (anchor.x - left) / w;
  const v = (anchor.y - top) / h;
  const checkPose = (view, expectedWidth) => {
    const expectedHeight = (before[3] * expectedWidth) / before[2];
    const expected = [
      before[0] + (before[2] - expectedWidth) * u,
      before[1] + (before[3] - expectedHeight) * v,
      expectedWidth,
      expectedHeight,
    ];
    assert.ok(
      expected.every((value, i) => Math.abs(view[i] - value) < 1e-4),
      JSON.stringify({ view, expected, anchor }),
    );
  };
  for (const change of changes) checkPose(change.view, widths[change.inputs - 1]);
  checkPose(result.after, width);
  assert.ok(Math.abs(result.after[2] - width) < 1e-5, 'Every wheel increment is applied.');
}

function checkPan(result, positions, anchor) {
  const { events, before, changes, box } = result;
  // A pan inside the retained margin can legitimately submit no GPU work.
  for (const [i, event] of events.entries()) {
    assert.equal(event.buttons, 4);
    assert.equal(event.captured, true);
    assert.deepEqual({ x: event.x, y: event.y }, positions[i]);
  }
  for (const { view, inputs } of changes) {
    const point = positions[inputs - 1];
    const expected = [
      before[0] - ((point.x - anchor.x) * before[2]) / box.width,
      before[1] - ((point.y - anchor.y) * before[2]) / box.width,
      before[2],
      before[3],
    ];
    assert.ok(
      expected.every((value, i) => Math.abs(view[i] - value) < 1e-4),
      JSON.stringify({ view, expected, anchor }),
    );
  }
}

function analyse(result, deltas, anchor) {
  const { events, changes, frames, submissions } = result;
  assert.equal(events.length, deltas.length);
  assert.equal(result.batches.length, submissions.length);
  assert.ok(frames.length < 1024 && changes.length > 1);
  for (const e of events) {
    assert.ok(e.trusted);
    assert.ok(
      e.camera >= e.seen && e.camera <= e.second,
      'Missing camera update by second callback.',
    );
  }
  if (typeof deltas[0] === 'number') checkWheel(result, deltas, anchor);
  else checkPan(result, deltas, anchor);
  const active = frames.filter((t) => t >= events[0].seen && t <= events.at(-1).seen);
  const gaps = (samples) => distribution(samples.slice(1).map((t, i) => t - samples[i]));
  return {
    delivered: events.length,
    updates: changes.length,
    nativeWrites: result.nativeChanges.length,
    submissions: submissions.length,
    resizes: result.resizes,
    padDraws: result.passes['pads-F.Cu'] ?? 0,
    largestBatch: Math.max(0, ...result.batches.map((batch) => batch.passes.length)),
    invocationGaps: gaps(events.map((e) => e.invoked)),
    inputGaps: gaps(events.map((e) => e.seen)),
    cameraGaps: gaps(changes.map((e) => e.now)),
    frameGaps: gaps(active),
    queue: distribution(events.map((e) => e.seen - e.at)),
    camera: distribution(events.map((e) => e.camera - e.at)),
    second: distribution(events.map((e) => e.second - e.at)),
    upper: distribution(events.map((e) => e.upper)),
    withinTarget: events.filter((e) => e.upper < 50 && e.second - e.at < 50).length,
  };
}

async function burst(app, layout, anchor, deltas, sampleId, interval = 16) {
  const guard = createRunGuard({ wallClockMs: 12000 });
  const sender = createInputSender(guard);
  const dragging = typeof deltas[0] !== 'number';
  const handle = await layout.evaluateHandle(observe, {
    count: deltas.length,
    dragging,
    presentation,
  });
  const { x, y } = anchor;
  const inputs = [];
  const receipts = [];
  const bracket = async () => {
    const start = performance.now();
    const clock = await handle.evaluate(
      (_, sampleId) => ({
        sampleId,
        rendererNowMs: performance.now(),
        timeOriginMs: performance.timeOrigin,
      }),
      sampleId,
    );
    return clockBracket(start, performance.now(), clock);
  };
  try {
    if (dragging)
      await sender.send(async () => {
        await sendFocusedWindowInput(app, {
          type: 'mouseDown',
          x,
          y,
          button: 'middle',
          modifiers: ['middlebuttondown'],
          clickCount: 1,
        });
        await layout.page().locator('.layout-canvas.is-panning').waitFor({ timeout: 490 });
      }, 'pan pickup');
    const arm = await bracket();
    const pacing = await runPacedInputs(
      sender,
      guard,
      deltas.length,
      async (i) => {
        inputs.push(performance.now());
        const input = deltas[i - 1];
        await sendFocusedWindowInput(
          app,
          dragging
            ? { type: 'mouseMove', button: 'middle', modifiers: ['middlebuttondown'], ...input }
            : { type: 'mouseWheel', canScroll: true, deltaX: 0, x, y, deltaY: input },
        );
        // Acknowledge actual receipt. Waiting two frames here would turn the
        // burst into isolated steps. The observer still times both callbacks.
        const forwarded = performance.now();
        const receipt = await handle.evaluate((state, index) => state.delivered(index), i - 1);
        receipts.push({ forwarded, ...receipt, acknowledged: performance.now() });
      },
      interval,
    );
    if (dragging) {
      await guard.sleep(54);
      await sender.send(async () => {
        await sendFocusedWindowInput(app, {
          type: 'mouseUp',
          x,
          y,
          button: 'middle',
          clickCount: 1,
        });
        await layout.page().locator('.layout-canvas.is-panning').waitFor({
          state: 'detached',
          timeout: 490,
        });
      }, 'pan release');
      await guard.sleep(180);
    } else await guard.sleep(350);
    const end = await bracket();
    const result = await handle.evaluate((state) => state.stop());
    result.events.forEach((event, i) => {
      event.invoked = inputs[i];
      const timing = eventActionTiming(
        sampleId,
        event.invoked,
        arm,
        end,
        {
          sampleId,
          eventTimeStampMs: event.at,
          inputObservedAtMs: event.seen,
          presentedAtMs: event.second,
        },
        50,
      );
      assert.ok(timing.valid, JSON.stringify(timing.reasons));
      event.upper = timing.upperMs;
    });
    assert.equal(await layout.getAttribute('data-layout-camera-view'), null);
    assert.equal(await layout.getAttribute('data-drawing-backend'), 'webgpu');
    return { sampleId, arm, end, pacing, acknowledgements: sender.samples, receipts, ...result };
  } catch (error) {
    // Keep the last acknowledged input on overload without querying a
    // blocked renderer or sending any further events after the guard trips.
    results.partial = { sampleId, interval, inputs, receipts, acknowledgements: sender.samples };
    throw error;
  } finally {
    guard.dispose();
    await handle.dispose();
  }
}

await mkdir('test-results', { recursive: true });
const profile = await mkdtemp(path.resolve('test-results/desktop-layout-zoom-'));
console.log(profile);
const release = await acquireBenchmarkLock(path.resolve('test-results/editor-experience.lock'));
const results = { board, comparison, maximized, reversals, longZoom, pan, presentation, runs: [] };
let application;
try {
  if (devUrl) {
    const response = await fetch(devUrl, { redirect: 'error', signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>OpenPE/);
    assert.match(html, /next-dev|turbopack|react-refresh/);
  }
  const renderer = devUrl
    ? { mode: 'mutable-dev-server', url: devUrl }
    : await prepareRendererArtifact({
        workspaceRoot: process.cwd(),
        profile,
        rendererSnapshot: process.env.OPENPE_EXPERIENCE_RENDERER_SNAPSHOT,
      });
  results.renderer = renderer.mode;
  application = await electron.launch({
    args: devUrl ? ['.'] : [renderer.launchPath],
    cwd: process.cwd(),
    env: { ...process.env, OPENPE_DATA_DIR: profile, OPENPE_TEST: '1', OPENPE_DEV_URL: devUrl },
    timeout: 30000,
  });
  const page = await application.firstWindow();
  page.setDefaultTimeout(devUrl ? 30000 : 15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(observeGraphicsContexts);
  await application.evaluate(({ BrowserWindow }, maximize) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (maximize) window.maximize();
    else window.setBounds({ width: 1380, height: 890 });
    window.show();
  }, maximized);
  const windowSize = () =>
    application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      return { maximized: window.isMaximized(), bounds: window.getContentBounds() };
    });
  await page.bringToFront();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const layout = page.getByTestId('layout-canvas');
  await button(`Open ${board} example`).click({ timeout: 30000 });
  await page.getByTestId('schematic-canvas').waitFor({ timeout: 30000 });
  await button('Source').click();
  const original = await readNativeFiles(page);
  const development = () =>
    page.evaluate(() => ({
      origin: location.origin,
      timeOrigin: performance.timeOrigin,
      updates: performance.getEntriesByType('resource').filter((e) => e.name.includes('hot-update'))
        .length,
    }));
  if (devUrl) {
    results.dev = await development();
    assert.equal(results.dev.origin, devUrl);
  }
  await button('Layout').click();
  await layout.waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="layout-canvas"]')?.dataset.drawingBackend === 'webgpu',
  );
  const settle = () => page.waitForTimeout(500);
  await settle();
  await layout.press('Home');
  await settle();
  results.window = await windowSize();
  assert.equal(results.window.maximized, maximized);
  results.targets = await layout.evaluate(targets);
  results.display = await layout.evaluate(
    (svg) =>
      new Promise((resolve) => {
        const observer = new ResizeObserver(([entry]) => {
          observer.disconnect();
          const { width, height } = svg.getBoundingClientRect();
          resolve({
            dpr: devicePixelRatio,
            bounds: [width, height],
            observed: [entry.contentRect.width, entry.contentRect.height],
          });
        });
        observer.observe(svg);
      }),
  );
  const { centre, dense, pads } = results.targets;
  assert.equal(pads, buck ? 25 : 219, `All ${board} pad centres must be visible after Fit.`);
  assert.ok(dense.count >= (buck ? 3 : 10));
  console.log('Zoom targets', results.targets);
  const trace = presentation ? await layoutZoomPresentation(page) : null;
  const steps = longZoom ? 22 : 12;
  const inward = Array(steps).fill(50);
  const ramp = [...inward, ...inward.map((delta) => -delta)];
  const reverse = [4, -3, 5, -4, 3, -5].flatMap((n) => Array(Math.abs(n)).fill(n > 0 ? 50 : -50));
  const intervals = pan
    ? [1, 16, 16, 1]
    : presentation
      ? [1, 16, 1, 16]
      : comparison
        ? [1, 16, 16, 1, 1, 80, 155, 210]
        : reversals
          ? [1, 54, 108, 155, 80, 140, 210, 240]
          : [16, 1, 1, 16];
  const locations = [
    ['board', centre],
    ['dense', dense],
  ];
  if (pan) locations.push(['detail', dense]);
  for (const [name, point] of locations) {
    await layout.press('Home');
    await page.mouse.move(point.x, point.y);
    await settle();
    if (name === 'detail') {
      results.approach = await burst(application, layout, point, inward, 'approach');
      analyse(results.approach, inward, point);
    } else if (name === 'dense' && !longZoom && !comparison) {
      const initialWidth = Number((await layout.getAttribute('viewBox')).split(' ')[2]);
      const lead = Math.min(steps, Math.floor(Math.log(initialWidth / 8) / Math.log(1.12)) - steps);
      assert.ok(lead >= 6);
      results.approach = await burst(application, layout, point, inward.slice(0, lead), 'approach');
      analyse(results.approach, inward.slice(0, lead), point);
    }
    const pathPoints = Array.from({ length: 24 }, (_, i) => {
      const t = ((i + 1) * Math.PI) / 12;
      return {
        x: point.x + Math.round(92 * Math.sin(t)),
        y: point.y + Math.round(52 * Math.sin(2 * t)),
      };
    });
    await layout.screenshot({ path: path.join(profile, name + '-before.png') });
    // Reversals include pauses around the idle rebase. All modes keep one
    // input in flight and record the actual OS timer resolution.
    for (const [i, interval] of intervals.entries()) {
      // Trace both sides of the four-viewport transition. Sixteen steps
      // still fit the minimum allowed width of both boards at this window.
      const extended = presentation && i >= 2;
      const directions = pan
        ? pathPoints
        : extended
          ? [...Array(16).fill(50), ...Array(16).fill(-50)]
          : reversals || (comparison && i >= 4)
            ? reverse
            : ramp;
      if (trace) {
        await trace.start();
        await settle();
      }
      const run = await burst(application, layout, point, directions, name + '-' + i, interval);
      results.runs.push({ name, ...run });
      const feedback = trace ? await trace.finish(run) : null;
      const summary = analyse(run, directions, point);
      if (feedback) {
        results.runs.at(-1).feedback = feedback;
        summary.presentation = distribution(feedback.map((row) => row.elapsed));
      }
      results.runs.at(-1).summary = summary;
      console.log(name, interval, JSON.stringify(summary));
      assert.ok(
        run.before.every((v, j) => Math.abs(v - run.after[j]) < 1e-4),
        'Returning from a burst restores the starting camera.',
      );
    }
    await layout.screenshot({ path: path.join(profile, name + '-after.png') });
  }
  await trace?.close();
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  await button('Source').click();
  assert.deepEqual(await readNativeFiles(page), original);
  results.files = original.files.length;
  assert.deepEqual(await windowSize(), results.window, 'Window changed during zoom.');
  assert.deepEqual(errors, []);
  results.graphics = await verifyGraphicsContexts(page);
  if (devUrl) assert.deepEqual(await development(), results.dev, 'Development page changed.');
  else results.verified = await verifyRendererArtifact(renderer);
  console.log('Layout zoom verified', profile);
} catch (error) {
  results.failure = String(error);
  throw error;
} finally {
  try {
    await closeOwnedApplication(application, application?.process());
  } catch (error) {
    results.shutdownError = String(error);
    throw error;
  } finally {
    try {
      await writeFile(path.join(profile, 'zoom.json'), JSON.stringify(results, null, 2));
    } finally {
      await release();
    }
  }
}
