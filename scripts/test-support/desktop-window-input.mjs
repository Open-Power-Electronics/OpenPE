import assert from 'node:assert/strict';
import {
  createInputSender,
  createRunGuard,
  runPacedInputs,
} from '../benchmarks/support/safety.mjs';

// A separate transport for the isolated production window. Never inject into
// the OS, move the desktop cursor, focus a background window or attach to a
// user's instance. The caller still verifies camera/pose and native data.
export function sendFocusedWindowInput(application, input) {
  return application.evaluate(({ BrowserWindow }, event) => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length !== 1 || !windows[0].isFocused())
      throw Error('Expected only the isolated, focused window.');
    windows[0].webContents.sendInputEvent(event);
  }, input);
}

/** One trusted event per send. The round trip runs from before dispatch
 * through two animation callbacks and back to the Node process. It needs no
 * clock offset estimate. It is not a measurement of display scanout. */
export async function measureWindowInputs(
  application,
  page,
  name,
  plan,
  drawing = null,
  track = null,
  coordinate = 'y1',
  intervalMs,
) {
  const capture = await page.evaluateHandle(
    ({ plan, svg, track, coordinate }) => {
      const events = [];
      const view = () =>
        track
          ? track.getAttribute(coordinate)
          : (svg.getAttribute('data-layout-camera-view') ?? svg.getAttribute('viewBox'));
      const observer =
        svg &&
        new MutationObserver(() => {
          const row = events.at(-1);
          if (!row || row.after || view() === row.before) return;
          row.after = view();
          row.domMs = performance.now() - row.stamp;
        });
      observer?.observe(track ?? svg, {
        attributes: true,
        attributeFilter: track ? [coordinate] : ['data-layout-camera-view', 'viewBox'],
      });
      const pending = plan.map(() => Promise.withResolvers());
      const types = [...new Set(plan.map((entry) => entry.type))];
      function observe(event) {
        const index = events.length,
          expected = plan[index];
        if (!expected || event.type !== expected.type) return;
        const elapsed = () => performance.now() - event.timeStamp;
        const sample = {
          type: event.type,
          trusted: event.isTrusted,
          key: event.key,
          button: event.button,
          buttons: event.buttons,
          delta: event.deltaY,
          x: event.clientX,
          y: event.clientY,
          captureMs: elapsed(),
        };
        if (svg) {
          sample.before = view();
          sample.stamp = event.timeStamp;
          sample.onDrawing = svg.contains(event.target);
        }
        events.push(sample);
        requestAnimationFrame(() => {
          sample.firstMs = elapsed();
          requestAnimationFrame(() => {
            sample.secondMs = elapsed();
            pending[index].resolve();
          });
        });
      }
      for (const type of types)
        window.addEventListener(type, observe, { passive: true, capture: true });
      return {
        events,
        frame: (i) => pending[i].promise,
        dispose() {
          observer?.disconnect();
          for (const type of types) window.removeEventListener(type, observe, true);
        },
      };
    },
    { plan, svg: drawing, track, coordinate },
  );
  const guard = createRunGuard({ wallClockMs: 12000 });
  const sender = createInputSender(guard);
  try {
    if (drawing) await guard.sleep(350);
    const pacing = await runPacedInputs(
      sender,
      guard,
      plan.length,
      async (index) => {
        await sendFocusedWindowInput(application, plan[index - 1].input);
        await capture.evaluate((state, i) => state.frame(i), index - 1);
      },
      intervalMs,
    );
    const events = await capture.evaluate((state) => state.events);
    assert.equal(events.length, plan.length);
    for (const [index, event] of events.entries()) {
      const { type, key, input } = plan[index];
      assert.ok(event.trusted);
      assert.equal(event.type, type);
      assert.equal(event.key, key);
      if (input.x !== undefined) {
        assert.ok(Math.abs(event.x - input.x) <= 1 && Math.abs(event.y - input.y) <= 1);
        if (type === 'wheel') assert.equal(event.delta, -input.deltaY);
        else if (input.button === 'middle') {
          assert.equal(event.buttons, type === 'pointerup' ? 0 : 4);
          if (type !== 'pointermove') assert.equal(event.button, 1);
        } else if (type === 'pointermove') {
          assert.equal(event.button, -1);
          assert.equal(event.buttons, input.modifiers?.includes('leftbuttondown') ? 1 : 0);
        } else assert.equal(event.button, 0);
      }
    }
    const maximumMs = Math.max(...events.map((e) => e.secondMs));
    const maximumRoundTripMs = Math.max(...sender.samples.map((s) => s.acknowledgedMs));
    const withinTarget = maximumMs < 50 && maximumRoundTripMs < 50;
    console.log(
      name,
      'window input',
      JSON.stringify({ maximumMs, maximumRoundTripMs, withinTarget }),
    );
    return {
      name: name + '-window-input',
      events,
      pacing,
      roundTrips: sender.samples,
      maximumMs,
      maximumRoundTripMs,
      withinTarget,
    };
  } finally {
    guard.dispose();
    await capture.evaluate((state) => state.dispose()).finally(() => capture.dispose());
  }
}
