// Optional instrumentation for the isolated footprint benchmark. Only the
// compiler worker is withheld in the TypeScript control. Both runs use the
// same production renderer, service, example and trusted window inputs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { projectFromNativeFiles } from '../../../server/generated/project-format.mjs';
import { openCanvasContextMenu } from '../../test-support/canvas-menu.mjs';
import { readSource, selectSourceFile } from '../../source-editor-test-helpers.mjs';
import { layoutFramePresentation } from '../../test-support/layout-zoom.mjs';
import { observeOpenPEKernel } from '../../test-support/kernel-observer.mjs';

export async function observeGeometryBenchmark(page, mode) {
  await page.addInitScript(observeOpenPEKernel);
  await page.addInitScript((mode) => {
    const test = (window.__openpePCBTest = { mode, compiler: 0, transactions: [] });
    const transactions = new WeakMap();
    window.Worker = class extends Worker {
      constructor(url, options) {
        if (new URL(url, location.href).pathname === '/openpe-kernel-worker.js') {
          test.compiler++;
          if (mode === 'ts')
            throw new DOMException('Compiler withheld by control.', 'NotSupportedError');
        }
        super(url, options);
        if (options?.name !== 'OpenPE copper transaction') return;
        const row = { created: performance.now(), module: false, messages: [] };
        test.transactions.push(row);
        transactions.set(this, row);
        const start = () => {
          if (!row.messages) return;
          const pending = row.messages;
          delete row.messages;
          row.probeMs = performance.now() - row.created;
          for (const [data, ...args] of pending) this.postMessage(data, ...args);
        };
        // Include observer setup in click-to-commit, and report it separately
        // from the request/reply interval. Never wait indefinitely for CDP.
        const timer = setTimeout(start, 250);
        this.addEventListener('message', (event) => {
          if (event.data === 'OpenPE test observer ready') {
            event.stopImmediatePropagation();
            clearTimeout(timer);
            start();
            return;
          }
          row.reply = performance.now();
          row.calls = event.data.observedKernel;
          row.contours = event.data.result?.contours;
          row.error = event.data.error;
        });
      }
      postMessage(data, ...args) {
        const row = transactions.get(this);
        if (row?.messages) {
          row.messages.push([data, ...args]);
          return;
        }
        if (row) {
          if (data instanceof WebAssembly.Module) row.module = true;
          else row.submitted = performance.now();
        }
        return super.postMessage(data, ...args);
      }
    };
  }, mode);
  page.on('worker', (worker) =>
    worker.evaluate(observeOpenPEKernel).catch((error) => {
      if (!/closed|destroyed/i.test(error.message)) console.warn('Worker observer:', error.message);
    }),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
}

export async function geometryState(page) {
  return page.evaluate(() => ({
    mode: window.__openpePCBTest.mode,
    compiler: window.__openpePCBTest.compiler,
    calls: { ...window.__openpeKernelCalls },
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
    focused: document.hasFocus(),
    visibility: document.visibilityState,
  }));
}

function joinPoses(events, samples) {
  const byTime = (a, b) => a.ts - b.ts;
  const poses = events.filter((e) => e.name.startsWith('openpe-pose-')).sort(byTime);
  const receipts = events.filter((e) => e.name.startsWith('openpe-event-')).sort(byTime);
  const frames = events.filter((e) => e.name === 'AnimationFrame').sort(byTime);
  const presentations = events
    .filter((e) => e.name === 'AnimationFrame::Presentation')
    .sort(byTime);
  const rows = [];
  for (const [i, sample] of samples.entries()) {
    const receipt = receipts.find((e) => e.name === 'openpe-event-' + i);
    const pose = poses.find((e) => e.name === 'openpe-pose-' + i);
    const next = receipts.find((e) => e.name === 'openpe-event-' + (i + 1));
    const same = (e) => e.pid === receipt?.pid && e.tid === receipt?.tid;
    if (
      !receipt ||
      !pose ||
      !same(pose) ||
      pose.ts < receipt.ts ||
      !Number.isFinite(receipt.args.data?.startTime)
    ) {
      rows.push({ input: i + 1, missing: 'position change' });
      continue;
    }
    // Chromium and Event.timeStamp share the DOM high-resolution time
    // origin. Bridge to trace time using the corresponding receipt mark.
    const input = receipt.ts - 1000 * (receipt.args.data.startTime - sample.stamp);
    const frame = frames.find(
      (e) => e.ph === 'e' && same(e) && e.ts >= pose.ts && (!next || e.ts < next.ts),
    );
    const begin =
      frame &&
      frames.findLast(
        (e) => e.ph === 'b' && same(e) && e.id2?.local === frame.id2?.local && e.ts <= frame.ts,
      );
    const feedback =
      begin?.args.id &&
      presentations.find(
        (e) =>
          same(e) &&
          e.args.id === begin.args.id &&
          e.ts >= frame.ts &&
          e.args.begin_frame_id?.sequence_number > 0,
      );
    if (!feedback) {
      rows.push({ input: i + 1, missing: 'presentation', domMs: (pose.ts - input) / 1000 });
      continue;
    }
    rows.push({
      input: i + 1,
      frame: begin.args.id,
      sequence: feedback.args.begin_frame_id.sequence_number,
      queueMs: (receipt.ts - input) / 1000,
      domMs: (pose.ts - input) / 1000,
      presentedMs: (feedback.ts - input) / 1000,
    });
  }
  return rows;
}

// Track pickup separately from motion, so moving work to the hotkey cannot
// silently improve the pointer numbers. Both use compositor feedback.
// Never count a later rAF, a stationary snapped point or an unmatched event
// as successful presentation feedback.
export async function traceFootprint(page, canvas, id) {
  const trace = await layoutFramePresentation(page, joinPoses);
  const capture = await canvas.evaluateHandle((svg, id) => {
    const selector = '[data-footprint-motion] .layout-footprint[data-selection-id="' + id + '"]';
    const position = () => svg.querySelector(selector)?.parentElement?.getAttribute('transform');
    const samples = [];
    const render = GPUCanvasContext.prototype.getCurrentTexture;
    const updates = {};
    const pickupUpdates = {};
    GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
      const plane = this.canvas.closest?.('[data-vector-plane]')?.getAttribute('data-vector-plane');
      if (plane && samples.length) {
        const counts = samples.length === 1 ? pickupUpdates : updates;
        counts[plane] = (counts[plane] ?? 0) + 1;
      }
      return render.apply(this, args);
    };
    const handle = (event) => {
      if (!event.isTrusted) return;
      const pickup = event.type === 'keydown';
      if (
        pickup
          ? samples.length || !['d', 'm'].includes(event.key.toLowerCase())
          : !samples.length || !svg.contains(event.target)
      )
        return;
      performance.mark('openpe-event-' + samples.length);
      samples.push({ stamp: event.timeStamp, before: position(), pickup });
    };
    const observer = new MutationObserver(() => {
      const row = samples.at(-1);
      if (!row || row.after) return;
      const at = position();
      if (!at || at === row.before) return;
      performance.mark('openpe-pose-' + (samples.length - 1));
      row.after = at;
    });
    observer.observe(svg, {
      subtree: true,
      attributes: true,
      attributeFilter: ['transform'],
      childList: true,
    });
    window.addEventListener('keydown', handle, true);
    window.addEventListener('pointermove', handle, true);
    return {
      stop() {
        window.removeEventListener('keydown', handle, true);
        window.removeEventListener('pointermove', handle, true);
        observer.disconnect();
        GPUCanvasContext.prototype.getCurrentTexture = render;
        return { samples, updates, pickupUpdates };
      },
    };
  }, id);
  await trace.start();
  return async () => {
    try {
      const { samples, updates, pickupUpdates } = await capture.evaluate((c) => c.stop());
      assert.equal(samples[0]?.pickup, true, 'Missing trusted footprint pickup.');
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const [pickup, ...motion] = await trace.finish(samples);
      const presented = motion.map((row, i) => ({ ...row, input: i + 1 }));
      return { pickup, pickupUpdates, presented, updates };
    } finally {
      await capture.dispose();
      await trace.close();
    }
  };
}

const digest = (data) => createHash('sha256').update(data).digest('hex');

export async function fillBenchmark(page, canvas, original) {
  const before = await geometryState(page);
  assert.ok(before.focused && before.visibility === 'visible');
  await page.keyboard.press('Escape');
  await canvas.press('Home');
  await page.waitForFunction(() => !document.querySelector('[data-layout-camera-view]'));
  const menu = await openCanvasContextMenu(page);
  const item = menu.getByRole('menuitem', { name: 'Fill all zones', exact: true });
  await item.waitFor();
  const capture = await item.evaluateHandle((button) => {
    const canvas = document.querySelector('[data-testid="layout-canvas"]');
    const test = window.__openpePCBTest;
    const index = test.transactions.length;
    const times = {};
    const down = (e) => {
      if (e.isTrusted) times.at = e.timeStamp;
    };
    button.addEventListener('pointerdown', down, { capture: true, once: true });
    const observer = new MutationObserver(() => {
      if (times.at === undefined) return;
      const elapsed = performance.now() - times.at;
      if (canvas.hasAttribute('data-copper-pending')) times.pendingMs ??= elapsed;
      if (document.querySelector('.dirty-dot')) times.dirtyMs ??= elapsed;
      if (times.pendingMs !== undefined && !canvas.hasAttribute('data-copper-pending'))
        times.completeMs ??= elapsed;
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'data-copper-pending'],
    });
    return {
      async stop() {
        observer.disconnect();
        button.removeEventListener('pointerdown', down, true);
        const row = test.transactions[index];
        if (!row || row.error || !row.contours)
          throw Error(row?.error ?? 'Missing contour calculation.');
        const contours = [];
        for (const { id, data } of row.contours) {
          const bytes = await crypto.subtle.digest('SHA-256', data);
          contours.push([
            id,
            data.length,
            Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join(''),
          ]);
        }
        delete row.contours;
        return {
          module: row.module,
          calls: row.calls,
          workerMs: row.reply - row.submitted,
          probeMs: row.probeMs,
          submitMs: row.submitted - times.at,
          replyMs: row.reply - times.at,
          pendingMs: times.pendingMs,
          dirtyMs: times.dirtyMs,
          completeMs: times.completeMs,
          contours,
        };
      },
    };
  });
  await item.click();
  await page.waitForFunction(
    () => document.querySelector('.dirty-dot') && !document.querySelector('[data-copper-pending]'),
    undefined,
    { timeout: 45000 },
  );
  const result = await capture.evaluate((c) => c.stop());
  await capture.dispose();
  assert.ok(result.dirtyMs >= result.replyMs && result.workerMs > 0);
  assert.equal(result.module, before.mode === 'rust');
  if (result.module) {
    for (const name of ['layout_filter_copper', 'layout_sweep_crossings', 'layout_segment_distance', 'layout_join_contour'])
      assert.ok(result.calls?.[name] > 0, 'Missing completed copper operation ' + name);
  } else assert.deepEqual(result.calls ?? {}, {});
  const native = original.files.find((f) => f.name.endsWith('.kicad_pcb'));
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await selectSourceFile(page, native.name);
  const source = await readSource(page);
  assert.notEqual(source, native.source, 'An explicit refill should update this fixture.');
  const project = projectFromNativeFiles({
    ...original,
    files: original.files.map((f) => (f === native ? { ...f, source } : f)),
  });
  const vertices = project.pcb.zones.reduce(
    (n, z) => n + (z.filledPolygons ?? []).reduce((n, c) => n + c.points.length, 0),
    0,
  );
  assert.ok(vertices > 0);
  await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await canvas.waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.dirty-dot'));
  return { ...result, vertices, sourceBefore: digest(native.source), sourceAfter: digest(source) };
}
