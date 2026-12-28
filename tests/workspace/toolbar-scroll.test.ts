import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindToolbarWheel } from '../../components/toolbar-scroll';

function toolbar() {
  let left = 0;
  const strip = Object.assign(new EventTarget(), { clientWidth: 180, scrollWidth: 460 });
  Object.defineProperty(strip, 'scrollLeft', {
    get: () => left,
    set: (value: number) => {
      left = Math.max(0, Math.min(value, strip.scrollWidth - strip.clientWidth));
    },
  });
  const detach = bindToolbarWheel(strip as HTMLDivElement);
  const wheel = (options: WheelEventInit = {}) => {
    const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaY: 40 }, options);
    strip.dispatchEvent(event);
    return [left, event.defaultPrevented];
  };
  return { strip, wheel, detach };
}

test('drawing toolbars consume only vertical wheel movement that reveals more tools', () => {
  const { wheel, detach } = toolbar();
  assert.deepEqual(wheel({ deltaY: -10 }), [0, false]);
  assert.deepEqual(wheel(), [40, true]);
  assert.deepEqual(wheel({ deltaY: 2, deltaMode: 1 }), [72, true]);
  assert.deepEqual(wheel({ deltaY: 1, deltaMode: 2 }), [252, true]);
  assert.deepEqual(wheel(), [280, true]);
  assert.deepEqual(wheel(), [280, false]);
  assert.deepEqual(wheel({ deltaY: -80 }), [200, true]);
  detach?.();
  assert.deepEqual(wheel(), [200, false]);
});

test('fitting toolbars, horizontal gestures and zoom shortcuts keep native handling', () => {
  const { strip, wheel } = toolbar();
  for (const options of [
    { deltaX: 8 },
    { deltaY: 0 },
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
  ])
    assert.deepEqual(wheel(options), [0, false]);
  strip.clientWidth = strip.scrollWidth;
  assert.deepEqual(wheel(), [0, false]);
});
