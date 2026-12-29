// Explicit opt-in desktop regression against a production build. Use a fresh
// application profile, no user projects, no writes to the original example.
import { createTestOutput } from '../test-support/output.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { tsImport } from 'tsx/esm/api';
import { observeGraphicsContexts, verifyGraphicsContexts } from '../test-support/webgpu.mjs';
import { observeModelViewport } from '../test-support/model-viewport.mjs';
import { measureWindowInputs } from '../test-support/desktop-window-input.mjs';
import { readNativeFiles } from '../source-editor-test-helpers.mjs';
import { projectFromNativeFiles } from '../../server/generated/project-format.mjs';
import { modelCadFromProject } from '../../server/generated/model-cad-format.mjs';
import {
  prepareRendererArtifact,
  verifyRendererArtifact,
} from '../benchmarks/support/artifact.mjs';
import {
  acquireBenchmarkLock,
  closeOwnedApplication,
  inputPolicy,
} from '../benchmarks/support/safety.mjs';

const { defaultRenderSettings, renderSampleCounts, renderScales } = await tsImport(
  '../../components/assembly/render/model-render-settings.ts',
  import.meta.url,
);
const { modelRenderWorkingSize } = await tsImport(
  '../../components/assembly/model-studio-renderer.ts',
  import.meta.url,
);

function option(key, allowed) {
  const prefix = '--' + key + '=';
  const values = process.argv.filter((arg) => arg.startsWith(prefix));
  assert.ok(values.length <= 1, 'Choose one value for ' + prefix);
  if (!values.length) return defaultRenderSettings[key];
  const value = Number(values[0].slice(prefix.length));
  assert.ok(allowed.includes(value), 'Unsupported Render ' + key);
  return value;
}
const requested = option('samples', renderSampleCounts);
const scale = option('scale', renderScales);

await createTestOutput('test-results');
const profile = await mkdtemp(path.resolve('test-results/editor-experience-assembly-render-'));
const release = await acquireBenchmarkLock(path.resolve('test-results/editor-experience.lock'));
let application;
console.log(profile);
const results = { settings: { ...defaultRenderSettings, samples: requested, scale } };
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
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.log('Render diagnostic', message.text().slice(0, 512));
      errors.push(message.text());
    }
  });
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
  await page.evaluate(observeGraphicsContexts);
  if (requested !== defaultRenderSettings.samples || scale !== defaultRenderSettings.scale) {
    // Adjust the private profile through the actual Settings controls.
    await button('Settings').click();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await dialog.getByRole('tab', { name: 'Render', exact: true }).click();
    for (const [key, name, suffix] of [
      ['samples', 'Samples per pixel', ''],
      ['scale', 'Resolution scale', '×'],
    ]) {
      const field = dialog.getByRole('combobox', { name, exact: true });
      assert.equal(await field.innerText(), defaultRenderSettings[key] + suffix);
      if (results.settings[key] === defaultRenderSettings[key]) continue;
      await field.click();
      await page.getByRole('option', { name: results.settings[key] + suffix, exact: true }).click();
    }
    await dialog.locator('footer').getByRole('button', { name: 'Done', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(
      await page.evaluate(() => JSON.parse(localStorage.getItem('openpe.model-render-settings'))),
      results.settings,
    );
  }
  const schematic = page.getByTestId('schematic-canvas');
  await button('Open EMC Flyback example').click({ timeout: 30000 });
  await schematic.waitFor({ timeout: 30000 });
  await button('Source').click();
  const original = await readNativeFiles(page);
  // A revised enclosure can change the work per sample even on an identical
  // board. Record both native inputs before starting any performance timers.
  const cad = modelCadFromProject(projectFromNativeFiles(original));
  assert.ok(cad?.objects.length, 'The EMC Flyback benchmark needs its enclosure.');
  const board = original.files.find((file) => file.name.endsWith('.kicad_pcb'));
  assert.ok(board);
  results.scene = {
    board: createHash('sha256').update(board.source).digest('hex'),
    enclosure: createHash('sha256').update(JSON.stringify(cad)).digest('hex'),
    bodies: cad.objects.length,
  };
  const host = page.locator('.pcb-model-canvas');
  const model = host.locator('canvas');
  const toggle = button('Render');
  const shot = (name) => model.screenshot({ path: path.join(profile, name + '.png') });
  const loss = process.argv.includes('--loss');
  const capacity = process.argv.includes('--storage-limit');
  const editLoss = process.argv.includes('--edit-loss');
  const unavailable = process.argv.includes('--unavailable');
  assert.ok([unavailable, loss, editLoss, capacity].filter(Boolean).length <= 1);
  await page.evaluate(observeModelViewport);
  if (unavailable)
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    });
  const inspect = () => model.evaluate((canvas) => window.modelGPUProbe.inspect(canvas));
  // Mounting a canvas can precede shader compilation and the first submitted
  // board. Record that frame and its next animation callback on the input clock.
  await button('Assembly').evaluate((element) => {
    element.addEventListener(
      'click',
      (event) => {
        const opening = (window.assemblyOpening = { meshDecodes: 0, longTasks: [] });
        const elapsed = () => performance.now() - event.timeStamp;
        const Worker = window.Worker;
        const tasks = new PerformanceObserver((list) => {
          for (const task of list.getEntries()) {
            if (task.startTime >= event.timeStamp)
              opening.longTasks.push([task.startTime - event.timeStamp, task.duration]);
          }
        });
        tasks.observe({ type: 'longtask', buffered: true });
        window.finishOpening = () => {
          tasks.disconnect();
          window.Worker = Worker;
        };
        window.Worker = class extends Worker {
          constructor(url, options) {
            super(url, options);
            if (options?.name === 'OpenPE component mesh') {
              const start = elapsed();
              this.addEventListener('message', ({ data }) => {
                if (data.meshes?.[0]?.attributes.position.array instanceof Float64Array) {
                  opening.meshDecodes++;
                  opening.meshDecodeMs = elapsed() - start;
                }
              });
            }
            if (options?.name !== 'OpenPE Assembly board') return;
            opening.workerStartMs = elapsed();
            opening.checkpoints = 0;
            this.addEventListener('message', ({ data }) => {
              if (data.type === 'checkpoint') {
                opening.firstCheckpointMs ??= elapsed();
                opening.checkpoints++;
              }
              if (data.type === 'complete') opening.workerReadyMs = elapsed();
            });
          }
        };
        const observer = new MutationObserver((records) => {
          for (const { target } of records) {
            if (!target.matches('.pcb-model-canvas')) continue;
            const canvas = target.querySelector('canvas');
            if (!canvas || !target.dataset.presentationBackend) continue;
            observer.disconnect();
            opening.firstBoardMs = elapsed();
            const frame = window.modelGPUProbe.inspect(canvas);
            opening.actual = frame.actual;
            opening.presented = frame.presentationBackend;
            opening.editSubmissions = frame.submits['Assembly edit'];
            requestAnimationFrame(() => (opening.followingFrameMs = elapsed()));
            return;
          }
        });
        observer.observe(document.body, { subtree: true, attributeFilter: ['data-render-count'] });
      },
      { once: true, capture: true },
    );
  });
  const started = performance.now();
  await button('Assembly').click();
  if (unavailable) {
    const message = page.getByRole('alert').filter({ hasText: 'WebGPU is unavailable' });
    await message.waitFor();
    results.unavailable = await message.innerText();
    assert.equal(await model.count(), 0);
    await verifyGraphicsContexts(page, false);
    await page.evaluate(() => {
      delete navigator.gpu;
    });
    await button('Schematic').click();
    await button('Assembly').click();
    await message.waitFor({ state: 'hidden' });
  }
  await model.waitFor({ timeout: 30000 });
  results.canvasMs = performance.now() - started;
  // The canvas can mount before the progress label does. Start the Render
  // timing only once the real component meshes and advanced CAD have settled.
  await page.waitForFunction(
    () => {
      const state = document.querySelector('.pcb-model-canvas')?.dataset.modelImport;
      return state === 'ready' || state?.endsWith('-error');
    },
    undefined,
    { timeout: 120000 },
  );
  assert.equal(await host.getAttribute('data-model-import'), 'ready');
  await page.locator('.pcb-model-status').waitFor({ state: 'hidden', timeout: 120000 });
  await toggle.waitFor();
  await frame();
  results.importMs = performance.now() - started;
  await page.evaluate(() => window.finishOpening());
  results.opening = await page.evaluate(() => window.assemblyOpening);
  const opening = results.opening;
  assert.equal(opening.meshDecodes, 1, 'Decode the large pinned mesh off the UI thread.');
  assert.ok(
    opening.checkpoints > 1 &&
      opening.workerStartMs <= opening.firstCheckpointMs &&
      opening.firstCheckpointMs <= opening.workerReadyMs &&
      opening.workerReadyMs <= opening.firstBoardMs,
    JSON.stringify(opening),
  );
  assert.ok(opening.firstBoardMs > 0 && opening.followingFrameMs >= opening.firstBoardMs);
  assert.equal(opening.actual, opening.presented);
  assert.equal(opening.actual, 'webgpu');
  assert.ok(opening.editSubmissions > 0);
  await button('Isometric view').click();
  await host.press('Space');
  await page.waitForTimeout(600);
  await frame();
  results.edit = await inspect();
  results.device = await model.evaluate((canvas) => {
    const { renderer, architecture } = window.modelGPUProbe.inspect(canvas);
    return {
      renderer,
      webgpu: architecture,
      dpr: window.devicePixelRatio,
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      width: canvas.width,
      height: canvas.height,
      instances: Number(canvas.closest('.pcb-model-canvas').dataset.modelInstances),
    };
  });
  assert.ok(results.device.instances > 0);
  assert.equal(Number(await host.getAttribute('data-cad-objects')), results.scene.bodies);
  assert.equal(results.edit.viewportBackend, results.edit.actual);
  assert.equal(results.edit.presentationBackend, results.edit.actual);
  assert.equal(results.edit.actual, 'webgpu');
  assert.equal(results.edit.sameDevice, true);
  assert.ok(results.edit.submits['Assembly edit'] > 0);
  console.log(results.device);
  const edit = await shot('edit');
  await model.evaluate((canvas) => {
    window.originalSurface = canvas;
  });
  if (capacity) {
    // Impose a buffer limit on this isolated view after ordinary paints have succeeded.
    results.imposedStorageLimit = await page.evaluate(() => {
      const limits = window.testAssemblyDevice.limits;
      Object.defineProperty(limits, 'maxStorageBufferBindingSize', {
        configurable: true,
        value: 2 * 1024 * 1024,
      });
      return limits.maxStorageBufferBindingSize;
    });
    await toggle.click();
    const warning = page.locator('[data-model-render-status][role="alert"]');
    await warning.waitFor({ timeout: 60000 });
    results.storageError = await warning.textContent();
    assert.match(results.storageError, /device storage limit|WebGPU storage limits/);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await page.waitForFunction(
      () => document.querySelector('.pcb-model-canvas')?.dataset.renderMode === 'standard',
    );
    results.retainedEdit = await inspect();
    assert.equal(results.retainedEdit.presentationBackend, 'webgpu');
    assert.equal(results.retainedEdit.devices, 1);
    await page.evaluate(() => {
      delete window.testAssemblyDevice.limits.maxStorageBufferBindingSize;
    });
  }
  if (editLoss) {
    await page.evaluate(() => window.testAssemblyDevice.destroy());
    await page.waitForFunction(() => {
      const current = window.graphicsContexts.attached.get(window.originalSurface);
      return (
        window.modelGPUProbe.stats.devices === 2 &&
        current?.frames &&
        !current.lost &&
        document.querySelector('.pcb-model-canvas')?.dataset.presentationBackend === 'webgpu'
      );
    });
    results.recoveredEdit = await inspect();
    assert.equal(results.recoveredEdit.actual, 'webgpu');
    assert.equal(results.recoveredEdit.sameDevice, true);
    assert.equal(await model.count(), 1);
    assert.ok(
      edit.equals(await shot('recovered-edit')),
      'Loss must preserve the camera and editing image.',
    );
  }
  await toggle.evaluate((element, forceLoss) => {
    const host = document.querySelector('.pcb-model-canvas');
    element.addEventListener(
      'click',
      (event) => {
        const start = performance.now();
        const elapsed = () => Math.round((performance.now() - start) * 10) / 10;
        const clock = (window.renderClock = {
          frames: [],
          longTasks: [],
          startDelayMs: start - event.timeStamp,
        });
        const pressed = new MutationObserver(() => {
          if (element.getAttribute('aria-pressed') !== 'true') return;
          clock.pressedMs = performance.now() - event.timeStamp;
          pressed.disconnect();
        });
        pressed.observe(element, { attributes: true, attributeFilter: ['aria-pressed'] });
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            clock.toggleSecondFrameMs = performance.now() - event.timeStamp;
          }),
        );
        const observer = new MutationObserver(() => {
          if (host.dataset.renderMode !== 'studio') return;
          const samples = Number(host.dataset.renderSamples);
          const t = elapsed();
          clock.backend = host.dataset.renderBackend;
          if (samples >= 8) clock.filteredMs ??= t;
          if (clock.firstMs === undefined) {
            clock.firstMs = t;
            requestAnimationFrame(() => (clock.followingFrameMs = elapsed()));
          }
          if (samples > 0) clock.firstTileMs ??= t;
          if (samples >= 1) clock.firstSampleMs ??= t;
          if (
            samples >= 1 &&
            host.dataset.renderBackend === 'webgpu' &&
            forceLoss &&
            !clock.lossAt &&
            window.testAssemblyDevice
          ) {
            clock.lossAt = samples;
            window.testAssemblyDevice.destroy();
          }
          if (
            clock.lossAt &&
            window.modelGPUProbe.stats.devices === 2 &&
            host.dataset.renderBackend === 'webgpu' &&
            samples < 1
          )
            clock.restarted = true;
          clock.target = Number(host.dataset.renderTarget);
          if (samples >= clock.target / 4) clock.quarterMs ??= t;
          if (samples >= clock.target) {
            clock.completeMs = t;
            observer.disconnect();
            requestAnimationFrame(() => (clock.lastFrameMs = elapsed()));
          }
          clock.frames.push([t, samples]);
        });
        observer.observe(host, { attributes: true, attributeFilter: ['data-render-count'] });
        const tasks = new PerformanceObserver((list) => {
          for (const entry of list.getEntries())
            if (entry.startTime > start - 20)
              clock.longTasks.push([entry.startTime - start, entry.duration]);
        });
        tasks.observe({ type: 'longtask' });
        window.stopRenderClock = () => tasks.disconnect();
      },
      { once: true, capture: true },
    );
  }, loss);
  await toggle.click();
  async function milestone(field) {
    await page.waitForFunction(
      (field) =>
        window.renderClock?.[field] !== undefined ||
        document.querySelector('[data-model-render-status][role="alert"]'),
      field,
      { timeout: 180000 },
    );
    const error = await page
      .locator('[data-model-render-status][role="alert"]')
      .first()
      .textContent({ timeout: 100 })
      .catch(() => null);
    if (error) throw new Error(error);
    const times = await page.evaluate(() => window.renderClock);
    results.render = times;
    console.log(field, times[field]);
  }
  await milestone('firstMs');
  await shot('preparing');
  await milestone('firstSampleMs');
  // Wait for a fresh studio frame on the same canvas after device loss.
  if (loss) await milestone('restarted');
  await shot('early');
  await milestone('lastFrameMs');
  assert.equal(results.render.target, requested);
  assert.equal(results.render.frames.at(-1)[1], requested);
  assert.ok(
    Number.isFinite(results.render.pressedMs) &&
      Number.isFinite(results.render.toggleSecondFrameMs),
  );
  console.log('Trace backend', results.render.backend);
  if (loss) {
    assert.ok(results.render.lossAt > 0 && results.render.lossAt < results.render.target);
    assert.ok(results.render.restarted, 'Discard partial compute samples on device loss.');
  }
  assert.equal(results.render.backend, 'webgpu');
  await frame();
  await page.evaluate(() => window.stopRenderClock());
  results.output = await inspect();
  assert.ok(await model.evaluate((canvas) => window.originalSurface === canvas));
  for (const key of [
    'actual',
    'viewportBackend',
    'presentationBackend',
    'renderPreviewBackend',
    'renderBackend',
  ])
    assert.equal(results.output[key], 'webgpu', key);
  assert.equal(results.output.sameDevice, true);
  results.workingSize = modelRenderWorkingSize(
    { x: results.device.width, y: results.device.height },
    { x: results.device.cssWidth, y: results.device.cssHeight },
    scale,
  );
  assert.equal(
    results.output.resolvePixels,
    results.workingSize.width * results.workingSize.height,
    'The filtered WebGPU image must match the selected resolution.',
  );
  assert.equal(results.output.devices, loss || editLoss ? 2 : 1);
  for (const phase of ['edit', 'shadow', 'live', 'sample', 'presentation'])
    assert.ok(results.output.submits['Assembly ' + phase] > 0, phase);
  assert.equal(results.output.readBuffers, 0, 'The viewport allocated a CPU readback buffer.');
  assert.equal(results.output.transfers, 0, 'The viewport transferred a texture off the device.');
  assert.equal(results.output.reads, 0);
  const complete = await shot('render');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await page.locator('[data-model-render-status]').waitFor({ state: 'hidden' });
  const box = await model.boundingBox(),
    x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(inputPolicy.intervalMs);
  await host.evaluate((element) => {
    const times = (window.orbitTimes = []);
    element.addEventListener(
      'pointermove',
      (event) => {
        if (!event.buttons) return;
        const sample = { inputMs: performance.now() - event.timeStamp };
        times.push(sample);
        const observer = new MutationObserver(() => {
          sample.submitMs = performance.now() - event.timeStamp;
          observer.disconnect();
        });
        observer.observe(element, { attributes: true, attributeFilter: ['data-render-count'] });
        requestAnimationFrame(() =>
          requestAnimationFrame(() => (sample.secondFrameMs = performance.now() - event.timeStamp)),
        );
      },
      true,
    );
  });
  for (let i = 1; i <= 8; i++) {
    const start = performance.now();
    await page.mouse.move(x + 14 * i, y + 4 * i);
    assert.ok(performance.now() - start <= inputPolicy.overloadMs, 'Orbit input overloaded');
    await page.waitForTimeout(inputPolicy.intervalMs);
  }
  results.orbit = await page.evaluate(() => window.orbitTimes);
  assert.equal(results.orbit.length, 8);
  assert.ok(
    results.orbit.every((t) => Number.isFinite(t.submitMs) && Number.isFinite(t.secondFrameMs)),
  );
  console.log(
    'Orbit second callbacks',
    results.orbit.map((t) => t.secondFrameMs.toFixed(1)).join(', '),
  );
  const moving = await shot('orbit');
  assert.notDeepEqual(complete, moving);
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction(
    () => Number(document.querySelector('.pcb-model-canvas').dataset.renderSamples) > 0,
    undefined,
    { timeout: 60000 },
  );
  await page.mouse.move(x, y);
  await host.evaluate((element) => {
    const samples = (window.zoomTimes = []);
    element.addEventListener(
      'wheel',
      (event) => {
        const sample = {
          inputMs: performance.now() - event.timeStamp,
          beforeSamples: Number(element.dataset.renderSamples),
        };
        samples.push(sample);
        const observer = new MutationObserver(() => {
          sample.submitMs = performance.now() - event.timeStamp;
          sample.reset = Number(element.dataset.renderSamples) === 0;
          observer.disconnect();
        });
        observer.observe(element, { attributes: true, attributeFilter: ['data-render-count'] });
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            sample.secondFrameMs = performance.now() - event.timeStamp;
          }),
        );
      },
      { capture: true, passive: true },
    );
  });
  if (process.argv.includes('--window-input')) {
    results.windowZoom = await measureWindowInputs(
      application,
      page,
      'assembly-zoom',
      Array.from({ length: 8 }, (_, index) => ({
        type: 'wheel',
        input: {
          type: 'mouseWheel',
          canScroll: true,
          deltaX: 0,
          deltaY: index < 6 ? 120 : -120,
          x: Math.round(x),
          y: Math.round(y),
        },
      })),
    );
    await page.waitForTimeout(inputPolicy.intervalMs);
  } else {
    for (let i = 0; i < 8; i++) {
      const start = performance.now();
      await page.mouse.wheel(0, i < 6 ? -120 : 120);
      assert.ok(performance.now() - start <= inputPolicy.overloadMs, 'Zoom input overloaded');
      await page.waitForTimeout(inputPolicy.intervalMs);
    }
  }
  results.zoom = await page.evaluate(() => window.zoomTimes);
  assert.equal(results.zoom.length, 8);
  assert.ok(
    results.zoom.every((t) => Number.isFinite(t.submitMs) && Number.isFinite(t.secondFrameMs)),
  );
  assert.ok(
    results.zoom.some((t) => t.reset),
    'Zoom must restart convergence.',
  );
  console.log(
    'Zoom second callbacks',
    results.zoom.map((t) => t.secondFrameMs.toFixed(1)).join(', '),
  );
  await page.waitForFunction(
    () => Number(document.querySelector('.pcb-model-canvas').dataset.renderSamples) > 0,
    undefined,
    { timeout: 60000 },
  );
  if (process.argv.includes('--detail')) {
    await page.waitForFunction(
      () => {
        const { renderSamples, renderTarget } = document.querySelector('.pcb-model-canvas').dataset;
        return Number(renderSamples) >= Number(renderTarget);
      },
      undefined,
      { timeout: 180000 },
    );
    await frame();
    const detail = await shot('detail');
    assert.notDeepEqual(complete, detail);
  }
  await toggle.click();
  await page.waitForFunction(
    () => document.querySelector('.pcb-model-canvas').dataset.renderMode === 'standard',
  );
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  if (process.argv.includes('--window-input')) {
    const reset = async () => {
      await button('Isometric view').click();
      await host.press('Space');
      await page.waitForTimeout(600);
      await frame();
    };
    await reset();
    const cx = Math.round(x),
      cy = Math.round(y);
    results.editing = {};
    for (const name of ['orbit', 'pan', 'zoom', 'pick']) {
      const before = await shot('before-' + name);
      const dx = name === 'pan' ? 7 : 9;
      const drag = name === 'orbit' || name === 'pan';
      const held = ['leftbuttondown', ...(name === 'pan' ? ['shift'] : [])];
      const pointer = (type, x, y) => ({
        type,
        input: {
          type:
            type === 'pointerdown' ? 'mouseDown' : type === 'pointerup' ? 'mouseUp' : 'mouseMove',
          x,
          y,
          button: 'left',
          clickCount: 1,
          modifiers: type === 'pointerup' ? [] : held,
        },
      });
      const plan =
        name === 'zoom'
          ? Array.from({ length: 8 }, (_, i) => ({
              type: 'wheel',
              input: {
                type: 'mouseWheel',
                canScroll: true,
                deltaX: 0,
                deltaY: i < 6 ? 60 : -60,
                x: cx,
                y: cy,
              },
            }))
          : [
              pointer('pointerdown', cx, cy),
              ...(drag
                ? Array.from({ length: 8 }, (_, i) =>
                    pointer('pointermove', cx + dx * (i + 1), cy + 3 * (i + 1)),
                  )
                : []),
              pointer('pointerup', cx + (drag ? dx * 8 : 0), cy + (drag ? 24 : 0)),
            ];
      const type = drag ? 'pointermove' : name === 'pick' ? 'pointerup' : 'wheel';
      await page.mouse.move(cx, cy);
      await frame();
      await host.evaluate((element, type) => {
        const list = (window.standardSubmissions = []);
        const listen = (e) => {
          if (e.type === 'pointermove' && !e.buttons) return;
          const before = window.modelGPUProbe.stats.canvasFrames;
          const sample = { trusted: e.isTrusted };
          list.push(sample);
          const observer = new MutationObserver(() => {
            sample.submitMs = performance.now() - e.timeStamp;
            sample.frames = window.modelGPUProbe.stats.canvasFrames - before;
            sample.selection = Number(element.dataset.cadSelectionCount);
            observer.disconnect();
          });
          observer.observe(element, { attributes: true, attributeFilter: ['data-render-count'] });
        };
        element.addEventListener(type, listen, { capture: true, passive: true });
        window.stopStandard = () => element.removeEventListener(type, listen, true);
      }, type);
      const actual = await measureWindowInputs(application, page, 'assembly-edit-' + name, plan);
      await frame();
      const submissions = await page.evaluate(() => {
        window.stopStandard();
        return window.standardSubmissions;
      });
      results.editing[name] = { ...actual, submissions };
      assert.equal(submissions.length, drag || name === 'zoom' ? 8 : 1);
      assert.ok(
        submissions.every((s) => s.trusted && Number.isFinite(s.submitMs)),
        name + ' drawing submission',
      );
      assert.ok(
        submissions.every((s) => s.frames > 0),
        name + ' native canvas acquisition',
      );
      if (name === 'pick') assert.equal(submissions[0].selection, 1);
      const after = await shot('edit-' + name);
      assert.notDeepEqual(before, after, name + ' must change the visible image');
      if (name !== 'pick') await reset();
    }
    await host.press('Escape');
    await frame();
  }
  results.restored = await inspect();
  assert.equal(results.restored.actual, 'webgpu');
  assert.equal(results.restored.presentationBackend, 'webgpu');
  assert.equal(results.restored.readBuffers, 0);
  assert.equal(results.restored.transfers, 0);
  await button('Source').click();
  assert.deepEqual(await readNativeFiles(page), original);
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  results.graphics = await verifyGraphicsContexts(page);
  console.log('Graphics', results.graphics);
  assert.deepEqual(errors, []);
  results.verified = await verifyRendererArtifact(renderer);
  console.log('Verified native files', original.files.length, profile);
} catch (error) {
  results.failure = String(error);
  throw error;
} finally {
  try {
    await closeOwnedApplication(application, application?.process());
    await writeFile(path.join(profile, 'assembly-results.json'), JSON.stringify(results, null, 2));
  } finally {
    await release();
  }
}
