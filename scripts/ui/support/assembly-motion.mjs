import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { waitForAsync } from '../../async-browser-test-helpers.mjs';

// Measure successive camera/pose changes on the actual highlighted board.
// These DOM markers include intervening missed frames, but are not GPU fences.
export async function inspectAssemblyMotion({ page, tab, button, drawing, dir, loads }) {
  const file = dir + '/assembly-motion-' + Date.now() + '.json';
  const samples = [];
  const slider = page.getByRole('slider', { name: 'Explosion distance' });
  const still = () =>
    waitForAsync(page, async () => {
      const root = document.querySelector('.pcb-model-canvas');
      const before = root.dataset.renderCount;
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      const canvas = root.querySelector('canvas');
      return (
        root.dataset.renderCount === before &&
        !document.querySelector('[data-tag-route-layer]').style.willChange &&
        canvas.width === Math.floor(root.clientWidth * Math.min(devicePixelRatio, 2)) &&
        canvas.height === Math.floor(root.clientHeight * Math.min(devicePixelRatio, 2))
      );
    });
  await tab('Views');
  await button('Explosion').click();
  await slider.scrollIntoViewIfNeeded();
  await still();
  const context = await page.evaluate(() => {
    const canvas = document.querySelector('.pcb-model-canvas canvas');
    const gpu = window.graphicsContexts.attached.get(canvas);
    const info = gpu.device.adapterInfo;
    window.slowFrames = [];
    if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          window.slowFrames.push({
            duration: e.duration,
            beforeRender: e.renderStart - e.startTime,
            render: e.startTime + e.duration - e.renderStart,
            layout: e.startTime + e.duration - e.styleAndLayoutStart,
            scripts: e.scripts.map((s) => [s.invoker, s.duration, s.forcedStyleAndLayoutDuration]),
          });
      }).observe({ type: 'long-animation-frame' });
    }
    const queue = gpu.device.queue;
    const submit = queue.submit.bind(queue);
    queue.submit = (commands) => {
      submit(commands);
      window.submitted = performance.now();
    };
    return {
      width: canvas.width,
      height: canvas.height,
      gpu: [info?.vendor, info?.architecture],
      browser: navigator.userAgent,
    };
  });
  console.log(file, context);
  for (const focus of ['Primary loop', '/CLAMP', 'PGND', 'Dense routing']) {
    if (focus !== 'Primary loop') {
      if (focus === '/CLAMP') {
        await tab('Tags');
        await button('Highlight tag Primary loop').click();
      }
      if (focus === 'Dense routing') {
        await tab('Tags');
        await button('Highlight tag Dense routing').click();
        await drawing.locator('[data-tag-track]').first().waitFor({ state: 'attached' });
      } else {
        await tab('Nets');
        await page.getByLabel('Search nets', { exact: true }).fill(focus);
        await button('Highlight ' + focus).click();
        await drawing
          .locator('[data-tag-connection="' + focus + '"]')
          .first()
          .waitFor({ state: 'attached' });
      }
      await tab('Views');
      await slider.scrollIntoViewIfNeeded();
    }
    await still();
    const geometry = await drawing.evaluate((el) => ({
      barrels: el.querySelectorAll('[data-tag-barrel]').length,
      guides: el.querySelectorAll('[data-tag-pin]').length,
    }));
    console.log(focus, geometry);
    if (focus === 'Dense routing') assert.deepEqual(geometry, { barrels: 65, guides: 156 });
    const before = loads();
    for (const action of ['rotate', 'zoom', 'explode']) {
      const box = await slider.boundingBox();
      const x =
        action === 'explode'
          ? box.x + 8 + ((box.width - 16) * Number(await slider.inputValue())) / 600
          : 600;
      const y = action === 'explode' ? box.y + box.height / 2 : 455;
      await page.mouse.move(x, y);
      if (action !== 'zoom') await page.mouse.down();
      await page.evaluate(() => {
        const viewport = document.querySelector('.pcb-model-canvas');
        const plane = document.querySelector('[data-tag-route-layer="F.Cu"]');
        const barrels = [...document.querySelectorAll('[data-tag-barrel] [data-wall]')];
        const guides = [...document.querySelectorAll('[data-tag-pin] path')];
        const canvas = viewport.querySelector('canvas');
        const previewWidth = canvas.clientWidth;
        const times = [];
        window.slowFrames = [];
        const afterSubmit = [];
        let last,
          lastWall,
          lastPin,
          walls = 0,
          pins = 0,
          previewFrames = 0;
        const observer = new MutationObserver(() => {
          if (last === plane.style.transform) return;
          last = plane.style.transform;
          times.push(performance.now());
          afterSubmit.push(times.at(-1) - window.submitted);
          if (canvas.width === previewWidth) previewFrames++;
          const pin = guides.find((path) => path.parentElement.style.display !== 'none');
          const wall = barrels.find((path) => path.parentElement.style.display !== 'none');
          if (wall && lastWall !== wall.getAttribute('d')) walls++;
          if (pin && lastPin !== pin.getAttribute('d')) pins++;
          lastWall = wall?.getAttribute('d');
          lastPin = pin?.getAttribute('d');
        });
        observer.observe(viewport, { attributes: true, attributeFilter: ['data-render-count'] });
        window.finishGesture = () => {
          observer.disconnect();
          return { times, walls, pins, afterSubmit, previewFrames, slowFrames: window.slowFrames };
        };
      });
      if (action === 'zoom') {
        await page.evaluate(async () => {
          const canvas = document.querySelector('.pcb-model-canvas canvas');
          for (let i = 0; i < 48; i++) {
            await new Promise(requestAnimationFrame);
            canvas.dispatchEvent(
              new WheelEvent('wheel', {
                clientX: 600,
                clientY: 455,
                deltaY: i < 24 ? -40 : 40,
                bubbles: true,
                cancelable: true,
              }),
            );
          }
        });
      } else {
        await page.mouse.move(
          x + (action === 'rotate' ? 125 : 29),
          y + (action === 'rotate' ? 80 : 0),
          { steps: 24 },
        );
        await page.mouse.move(x, y, { steps: 24 });
        await page.mouse.up();
      }
      const { times, walls, pins, afterSubmit, previewFrames, slowFrames } = await page.evaluate(
        async () => {
          await new Promise(requestAnimationFrame);
          return window.finishGesture();
        },
      );
      const intervals = times.slice(1).map((t, i) => t - times[i]);
      const ordered = intervals.toSorted((a, b) => a - b);
      const ms = (n) => Math.round(n * 10) / 10;
      const summary = {
        focus,
        action,
        frames: times.length,
        walls,
        pins,
        projectionMs: ms(afterSubmit.reduce((a, b) => a + b) / afterSubmit.length),
        mean: ms((times.at(-1) - times[0]) / intervals.length),
        p50: ms(ordered[Math.ceil(ordered.length * 0.5) - 1]),
        p95: ms(ordered[Math.ceil(ordered.length * 0.95) - 1]),
        max: ms(ordered.at(-1)),
        over25: intervals.filter((t) => t > 25).length,
      };
      console.log(JSON.stringify(summary));
      samples.push({ ...summary, geometry, intervals: intervals.map(ms), slowFrames });
      await writeFile(file, JSON.stringify({ context, samples }, null, 2));
      assert.ok(
        times.length >= 12 && pins >= 12 && walls >= 12,
        'Expected moving planes, pins and barrels',
      );
      assert.ok(previewFrames >= 12, 'Expected interactive mesh resolution');
      assert.ok(summary.p95 < 500 && summary.max < 2000, 'Stopping due to overloaded renderer');
      await still();
      assert.equal(loads(), before, 'Interaction must retain the current copper analysis');
    }
  }
}
