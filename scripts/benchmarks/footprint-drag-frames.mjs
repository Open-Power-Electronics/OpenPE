// Painted footprint-drag frames for EMC Flyback and LMR12010.
// Uses an isolated data directory. Does not replace the layout acceptance plan.
// node scripts/benchmarks/footprint-drag-frames.mjs
import { createCheckOutput } from '../test-support/output.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { measureWindowInputs } from '../test-support/desktop-window-input.mjs';
import { prepareRendererArtifact, verifyRendererArtifact } from './support/artifact.mjs';
import { acquireBenchmarkLock, closeOwnedApplication } from './support/safety.mjs';
import { readNativeFiles } from '../source-editor-test-helpers.mjs';
import { openHomeExample } from '../test-support/home-examples.mjs';
import { observeGraphicsContexts, verifyGraphicsContexts } from '../test-support/webgpu.mjs';
import {
  fillBenchmark,
  geometryState,
  observeGeometryBenchmark,
  traceFootprint,
} from './support/geometry-instrumentation.mjs';

const moveFirst = process.argv.includes('--move-first');
const geometry = ['--geometry-ts', '--geometry-rust'].includes(process.argv[2])
  ? process.argv[2].slice(11)
  : null;
assert.deepEqual(
  process.argv.slice(2),
  geometry ? ['--geometry-' + geometry] : moveFirst ? ['--move-first'] : [],
);

const boards = [
  ['emc-flyback', 'EMC Flyback'],
  ['lmr12010', 'LMR12010 Buck'],
];

function percentile(samples, fraction) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

function summarize(samples) {
  if (!samples.length) return null;
  return {
    count: samples.length,
    p50: Number(percentile(samples, 0.5).toFixed(3)),
    p95: Number(percentile(samples, 0.95).toFixed(3)),
    max: Number(Math.max(...samples).toFixed(3)),
  };
}

async function settle(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

async function openBoard(page, label) {
  const home = page.getByRole('button', { name: 'Home', exact: true });
  if (await home.count()) await home.click();
  await openHomeExample(page, label);
  await page.getByTestId('schematic-canvas').waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  const original = await readNativeFiles(page);
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await page.locator('[data-layout-editor]').waitFor();
  await page.locator('[data-testid="layout-canvas"]').waitFor();
  await settle(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('layout-canvas').press('Home');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="layout-canvas"]')?.dataset.drawingBackend === 'webgpu',
  );
  await page.keyboard.press('Escape');
  await settle(page);
  await page
    .locator('[role="menu"], dialog[open]')
    .waitFor({ state: 'hidden', timeout: 2_000 })
    .catch(() => {});
  return { canvas: page.getByTestId('layout-canvas'), original };
}

async function grabFootprint(page, canvas, preferredId) {
  const body = canvas.locator('[data-footprint-body="' + preferredId + '"]');
  // WebGPU keeps the transparent target pickable without painting it.
  await body.waitFor({ state: 'attached' });
  // Always select the named package, including small lands at HiDPI Fit.
  for (let i = 0; i < 16; i++) {
    if (await canvas.evaluate((svg) => svg.getScreenCTM().a >= 14)) break;
    const before = await canvas.getAttribute('viewBox');
    const box = await body.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0, 'Expected a non-empty footprint target.');
    await page.mouse.move(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
    await page.mouse.wheel(0, -120);
    await page.waitForFunction((previous) => {
      const svg = document.querySelector('[data-testid="layout-canvas"]');
      return (
        svg &&
        !svg.hasAttribute('data-layout-camera-view') &&
        svg.getAttribute('viewBox') !== previous
      );
    }, before);
  }
  const points = await body.evaluate((node, id) => {
    const canvas = node.ownerSVGElement.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) throw new Error('Empty footprint target ' + id);
    const points = [];
    for (const row of [2, 1, 3])
      for (const column of [2, 1, 3]) {
        const clientX = Math.round(rect.left + (rect.width * column) / 4);
        const clientY = Math.round(rect.top + (rect.height * row) / 4);
        points.push({
          id,
          x: clientX - canvas.left,
          y: clientY - canvas.top,
          clientX,
          clientY,
          dx: clientX + 175 < canvas.right ? 1 : -1,
          dy: clientY + 90 < canvas.bottom ? 1 : -1,
        });
      }
    return points;
  }, preferredId);
  for (const point of points) {
    await canvas.click({ position: { x: point.x, y: point.y } });
    await settle(page);
    const choice = page.getByRole('menu', { name: 'Choose layout object', exact: true });
    if (await choice.isVisible().catch(() => false)) {
      const item = choice.getByRole('menuitem').filter({ hasText: 'Footprint' });
      if (await item.count()) await item.first().click();
      else {
        await page.keyboard.press('Escape');
        continue;
      }
      await settle(page);
    }
    const selected = await page.evaluate(
      (id) =>
        document.querySelector(`.layout-footprint.selected[data-selection-id="${id}"]`) !== null,
      point.id,
    );
    if (!selected) continue;
    return { id: point.id, x: point.clientX, y: point.clientY, dx: point.dx, dy: point.dy };
  }
  throw new Error('No rendered footprint could be selected.');
}

async function installFrameProbes(page, canvas) {
  await page.evaluate(() => {
    window.__openpeLayoutCommits = window.__openpeLayoutCommits ?? [];
    window.__openpeFrames = [];
    window.__openpeLongTasks = window.__openpeLongTasks ?? [];
    window.__openpeInput = window.__openpeInput ?? [];
    window.__openpePaint = [];
    if (window.__openpeFrame) cancelAnimationFrame(window.__openpeFrame);
    let previous = performance.now();
    const tick = (now) => {
      window.__openpeFrames.push({ dt: now - previous, at: now });
      previous = now;
      window.__openpeFrame = requestAnimationFrame(tick);
    };
    window.__openpeFrame = requestAnimationFrame(tick);
    if (!window.__openpeObservers) {
      window.__openpeObservers = true;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          window.__openpeLongTasks.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ type: 'longtask', buffered: true });
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (
            entry.name !== 'pointermove' &&
            entry.name !== 'pointerup' &&
            entry.name !== 'pointerdown'
          )
            continue;
          window.__openpeInput.push({
            name: entry.name,
            start: entry.startTime,
            duration: entry.duration,
            processingStart: entry.processingStart,
          });
        }
      }).observe({ type: 'event', durationThreshold: 16, buffered: false });
    }
  });
  await canvas.evaluate((svg) => {
    if (window.__openpePaintListener)
      window.__openpePaintCanvas?.removeEventListener(
        'pointermove',
        window.__openpePaintListener,
        true,
      );
    window.__openpePaintListener = () => {
      if (!window.__openpeGesture) return;
      const at = performance.now();
      requestAnimationFrame(() => window.__openpePaint.push(performance.now() - at));
    };
    window.__openpePaintCanvas = svg;
    svg.addEventListener('pointermove', window.__openpePaintListener, true);
  });
}

async function gesture(page, canvas, target, steps, stepX, stepY, key = 'd') {
  const shape = '.layout-footprint[data-selection-id="' + target.id + '"]';
  const position = (node) => {
    const body = node.firstElementChild;
    const shift = node.closest('[data-footprint-motion]') ? node.parentElement : null;
    // The preview has two translations and the committed footprint has one.
    // Read the original millimetres without rounding either translation.
    const translation = (group) => {
      if (!group) return [0, 0];
      const transform = group.getAttribute('transform');
      const match = /^translate\((\S+) (\S+)\)(?: rotate\((\S+)\))?$/.exec(transform);
      if (!match || (match[3] !== undefined) !== (group === body))
        throw Error('Expected footprint translation and body rotation.');
      const values = match.slice(1, group === body ? 4 : 3).map(Number);
      if (!values.every(Number.isFinite)) throw Error('Invalid footprint transform.');
      return values;
    };
    const [x, y] = translation(body);
    const [dx, dy] = translation(shift);
    const mm = [x + dx, y + dy];
    const canvas = node.closest('[data-testid="layout-canvas"]');
    const root = canvas.getCTM();
    const matrix = body.getCTM();
    const screen = [matrix.e, matrix.f];
    // At fractional display scales Chromium rounds a translated, rotated
    // group differently from its individual SVGTransform entries. Project
    // only the authored transforms outside the application hierarchy so
    // an extra transform on a drawing layer still fails the check.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.style.cssText =
      'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;width:1px;height:1px';
    const offset = document.createElementNS(svg.namespaceURI, 'g');
    const reference = document.createElementNS(svg.namespaceURI, 'g');
    if (shift) offset.setAttribute('transform', shift.getAttribute('transform'));
    reference.setAttribute('transform', body.getAttribute('transform'));
    offset.append(reference);
    svg.append(offset);
    document.body.append(svg);
    try {
      const local = reference.getCTM();
      const projected = new DOMPoint(local.e, local.f).matrixTransform(root);
      const expected = [projected.x, projected.y];
      if (!screen.every((value, i) => Math.abs(value - expected[i]) < 0.0001))
        throw Error(JSON.stringify({ screen, expected, mm }));
      // Compare screen rectangles directly. Chromium can apply the page
      // offset twice when getScreenCTM crosses a foreignObject.
      if (shift) {
        const outer = canvas.getBoundingClientRect();
        const inner = node.ownerSVGElement.getBoundingClientRect();
        for (const key of ['left', 'top', 'width', 'height'])
          if (Math.abs(outer[key] - inner[key]) > 0.05)
            throw Error('The footprint viewport does not match the board camera.');
      }
    } finally {
      svg.remove();
    }
    return { mm, screen, camera: [root.a, root.b, root.c, root.d, root.e, root.f] };
  };
  const before = await canvas.locator(shape).first().evaluate(position);
  const tracks = () =>
    canvas.evaluate((svg) =>
      Array.from(svg.querySelectorAll('[data-layout-track-target]'), (node) =>
        ['x1', 'y1', 'x2', 'y2'].map((k) => node.getAttribute(k)),
      ),
    );
  const initialTracks = await tracks();
  stepX *= target.dx;
  stepY *= target.dy;
  await page.evaluate(() => {
    window.__openpeLayoutCommits = [];
    window.__openpePaint = [];
    window.__openpeFootprintCommitMs = null;
    delete window.__openpeFootprintRelease;
    performance.clearMarks('openpe-footprint-release');
    performance.clearMarks('openpe-footprint-committed');
    window.__openpeGesture = false;
  });
  await page.mouse.move(target.x, target.y);
  const startAt = await page.evaluate(() => {
    window.__openpeGesture = true;
    return performance.now();
  });
  await canvas.focus();
  const drawing = await canvas.elementHandle();
  const plan = [
    { type: 'keydown', key, input: { type: 'keyDown', keyCode: key.toUpperCase() } },
    { type: 'keyup', key, input: { type: 'keyUp', keyCode: key.toUpperCase() } },
    ...Array.from({ length: steps }, (_, i) => ({
      type: 'pointermove',
      input: {
        type: 'mouseMove',
        x: Math.round(target.x + (i + 1) * stepX),
        y: Math.round(target.y + (i + 1) * stepY),
      },
    })),
  ];
  let direct;
  const finish = geometry ? await traceFootprint(page, canvas, target.id) : null;
  try {
    direct = await measureWindowInputs(
      application,
      page,
      'footprint-' + key + '-' + steps,
      plan,
      drawing,
      null,
      'y1',
      16,
    );
    assert.ok(direct.events.every((event) => event.type !== 'pointermove' || event.onDrawing));
  } finally {
    await drawing.dispose();
    if (finish) {
      const { presented, updates, pickup, pickupUpdates } = await finish();
      if (direct) {
        assert.equal(presented.length, steps);
        assert.ok(
          presented.some((row) => Number.isFinite(row.presentedMs)),
          'No footprint presentation feedback.',
        );
        direct.pickup = pickup;
        direct.pickupPlanes = pickupUpdates;
        direct.presented = presented;
        direct.planes = updates;
      }
    }
  }

  const preview = canvas.locator('[data-footprint-drag-preview]');
  const attached = key === 'd';
  if (attached) await preview.waitFor({ state: 'attached' });
  else assert.equal(await preview.count(), 0);
  const overlay = canvas.locator('[data-footprint-motion] ' + shape).first();
  const moving = await overlay.count();
  if (attached) assert.ok(moving, 'Connected drag must show the exact selected footprint.');
  const pose = await (moving ? overlay : canvas.locator(shape).first()).evaluate(position);
  assert.notDeepEqual(pose.mm, before.mm);
  const blocked = attached ? await preview.getAttribute('data-track-drag-blocked') : null;
  const constrained = attached ? await preview.getAttribute('data-track-drag-constrained') : null;
  assert.ok(!attached || (blocked === 'false' && constrained === 'false'));
  if (!attached) assert.deepEqual(await tracks(), initialTracks);
  const { x, y } = plan.at(-1).input;
  const capture = await page.evaluateHandle(() => {
    const result = {};
    const observer = new MutationObserver(() => {
      if (result.start === undefined) return;
      const elapsed = performance.now() - result.start;
      if (document.querySelector('[data-motion-pending]')) result.pendingMs ??= elapsed;
      if (document.querySelector('.dirty-dot')) result.dirtyMs ??= elapsed;
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-motion-pending'],
    });
    const down = (e) => {
      if (e.isTrusted) result.start = e.timeStamp;
    };
    window.addEventListener('pointerdown', down, { capture: true, once: true });
    return {
      stop() {
        observer.disconnect();
        window.removeEventListener('pointerdown', down, true);
        return result;
      },
    };
  });
  const button = 'left';
  const placement = await measureWindowInputs(
    application,
    page,
    'place-' + key + '-' + steps,
    [
      { type: 'pointerdown', input: { type: 'mouseDown', x, y, button, clickCount: 1 } },
      { type: 'pointerup', input: { type: 'mouseUp', x, y, button, clickCount: 1 } },
    ],
    null,
    null,
    'y1',
    16,
  );
  await preview.waitFor({ state: 'detached' });
  await page.locator('.dirty-dot').first().waitFor({ state: 'attached' });
  const publication = await capture.evaluate((v) => v.stop());
  await capture.dispose();
  assert.ok(
    publication.pendingMs >= 0 && publication.pendingMs < publication.dirtyMs,
    JSON.stringify(publication),
  );
  assert.equal(await canvas.getAttribute('data-motion-pending'), null);
  const placed = await canvas.locator(shape).first().evaluate(position);
  assert.deepEqual(placed.camera, pose.camera);
  assert.ok(
    placed.mm.every((v, i) => Math.abs(v - pose.mm[i]) < 1e-9),
    JSON.stringify({ placed, pose }),
  );
  if (!attached) assert.deepEqual(await tracks(), initialTracks);
  await settle(page);
  const finished = await page.evaluate(() => performance.now());
  const sample = await page.evaluate(
    ({ startAt, finished }) => {
      window.__openpeGesture = false;
      const frames = window.__openpeFrames
        .filter((frame) => frame.at >= startAt && frame.at <= finished)
        .map((frame) => frame.dt);
      const commits = (window.__openpeLayoutCommits ?? []).filter(
        (entry) => entry.at >= startAt && entry.at <= finished + 80,
      );
      const input = (window.__openpeInput ?? []).filter(
        (entry) => entry.start >= startAt && entry.start <= finished,
      );
      const tasks = (window.__openpeLongTasks ?? []).filter(
        (entry) => entry.start >= startAt && entry.start <= finished,
      );
      const release = performance.getEntriesByName('openpe-footprint-release').at(-1);
      const committed = performance.getEntriesByName('openpe-footprint-committed').at(-1);
      return {
        frames,
        commits: commits.map((entry) => entry.actualDuration),
        input: input.map((entry) => ({
          name: entry.name,
          duration: entry.duration,
          delay: entry.processingStart - entry.start,
        })),
        paint: [...(window.__openpePaint ?? [])],
        longTasks: tasks.map((entry) => entry.duration),
        releaseMs: window.__openpeFootprintCommitMs ?? null,
        markDelta: release && committed ? committed.startTime - release.startTime : null,
      };
    },
    { startAt, finished },
  );
  return {
    attached,
    blocked,
    constrained,
    sample: { ...sample, direct, placement, publication, displayed: pose.screen, pose, placed },
  };
}

function reportGesture(sample, attached, blocked, constrained) {
  const moves = sample.input.filter((entry) => entry.name === 'pointermove');
  return {
    attached,
    blocked: blocked === 'true',
    constrained: constrained === 'true',
    direct: sample.direct,
    placement: sample.placement,
    publication: sample.publication,
    displayed: sample.displayed,
    pose: sample.pose,
    placed: sample.placed,
    frames: summarize(sample.frames),
    droppedFrames: sample.frames.filter((frame) => frame > 33.3).length,
    inputToPaint: summarize(moves.map((entry) => entry.duration)),
    inputDelay: summarize(moves.map((entry) => entry.delay)),
    handlerToPaint: summarize(sample.paint),
    reactCommit: summarize(sample.commits),
    longTasks: sample.longTasks.map((duration) => Number(duration.toFixed(3))),
    releaseToCommitMs:
      sample.releaseMs === null || sample.releaseMs === undefined
        ? sample.markDelta === null
          ? null
          : Number(sample.markDelta.toFixed(3))
        : Number(sample.releaseMs.toFixed(3)),
  };
}

async function undoDrag(page) {
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  if (await undo.isEnabled()) {
    await undo.click();
    await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
    await settle(page);
  }
}

async function measureBoard(page, label, key) {
  await page.evaluate(() => {
    window.__openpeMeasureDrag = true;
    window.__openpeLayoutCommits = [];
  });
  const { canvas, original } = await openBoard(page, key);
  const preferred = {
    'emc-flyback': 'b76c59b2-998d-4334-a859-2056b50232ca',
    lmr12010: '4f756ebc-02a2-48a3-a033-740355f5eeab',
  };
  const target = await grabFootprint(page, canvas, preferred[label]);
  await installFrameProbes(page, canvas);
  const before = geometry ? await geometryState(page) : undefined;
  if (geometry) assert.equal(before.compiler, 1);
  let warmup;
  let free;
  let push;
  const move = async () => {
    const result = await gesture(page, canvas, target, 10, 5, 3, 'm');
    await undoDrag(page);
    return result;
  };
  let moved;
  try {
    if (moveFirst) moved = await move();
    warmup = await gesture(page, canvas, target, 8, 6, 3);
    assert.equal(warmup.attached, true, `${label} warmup drag attached to ${target.id}.`);
    assert.equal(warmup.blocked, 'false', `${label} warmup drag stayed attached.`);
    assert.ok(
      warmup.sample.commits.length > 0,
      `${label} layout commit marks were recorded during the drag.`,
    );
    await undoDrag(page);
    free = await gesture(page, canvas, target, 6, 4, 2);
    if (free.attached) assert.equal(free.blocked, 'false', `${label} free drag stayed attached.`);
    await undoDrag(page);
    push = await gesture(page, canvas, target, 14, 12, 6);
    assert.equal(push.attached, true, `${label} push drag attached to ${target.id}.`);
    assert.equal(push.blocked, 'false', `${label} push drag stayed attached.`);
    await undoDrag(page);
    if (!moveFirst) moved = await move();
  } finally {
    await undoDrag(page);
    await page.evaluate(() => {
      if (window.__openpeFrame) cancelAnimationFrame(window.__openpeFrame);
    });
  }
  assert.equal(await canvas.getAttribute('data-drawing-backend'), 'webgpu');
  const after = geometry ? await geometryState(page) : undefined;
  if (geometry) {
    const calls = (after.calls.layout_footprint_leads ?? 0) - (before.calls.layout_footprint_leads ?? 0);
    assert.ok(geometry === 'rust' ? calls > 0 : calls === 0, JSON.stringify({ before, after }));
    for (const gesture of [warmup, free, push]) {
      const { planes, presented } = gesture.sample.direct;
      const changes = presented.filter((row) => Number.isFinite(row.domMs)).length;
      assert.ok(changes > 1, 'Expected multiple positions for each connected drag.');
      assert.ok(
        Object.values(planes).every((count) => count < changes),
        'A stationary drawing plane repainted for every pose.',
      );
    }
  }
  const fill = geometry ? await fillBenchmark(page, canvas, original) : undefined;
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  assert.deepEqual(await readNativeFiles(page), original);
  return {
    label,
    before,
    after,
    fill,
    files: original.files.length,
    footprintId: target.id,
    warmup: reportGesture(warmup.sample, warmup.attached, warmup.blocked, warmup.constrained),
    free: reportGesture(free.sample, free.attached, free.blocked, free.constrained),
    push: reportGesture(push.sample, push.attached, push.blocked, push.constrained),
    move: reportGesture(moved.sample, moved.attached, moved.blocked, moved.constrained),
  };
}

const benchmarkOutput = await createCheckOutput(import.meta.url);
const profile = await mkdtemp(path.resolve(benchmarkOutput, 'run-'));
const release = await acquireBenchmarkLock(path.resolve('test-results/editor-experience.lock'));
const report = { moveFirst, geometry, reports: [] };
let application;
console.log(profile);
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
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (geometry) await observeGeometryBenchmark(page, geometry);
  await page.evaluate(observeGraphicsContexts);
  await application.evaluate(({ BrowserWindow }, maximized) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (maximized) window.maximize();
    else window.setBounds({ width: 1380, height: 890 });
    window.show();
  }, Boolean(geometry));
  await page.bringToFront();
  for (const [label, key] of geometry ? boards.slice(0, 1) : boards)
    report.reports.push(await measureBoard(page, label, key));
  assert.deepEqual(errors, []);
  report.graphics = await verifyGraphicsContexts(page);
  report.verified = await verifyRendererArtifact(renderer);
  console.log('Footprint drag verified', profile);
} catch (error) {
  report.failure = String(error);
  throw error;
} finally {
  try {
    await closeOwnedApplication(application, application?.process());
  } finally {
    try {
      await writeFile(path.join(profile, 'drag.json'), JSON.stringify(report, null, 2));
    } finally {
      await release();
    }
  }
}
