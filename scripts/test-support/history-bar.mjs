import assert from 'node:assert/strict';
import { waitForAsync } from '../async-browser-test-helpers.mjs';

// The controls reach their target layout before the outer bar finishes expanding.
export function waitForHistoryBar(page) {
  return waitForAsync(page, () => {
    const bar = document.querySelector('.project-history-view:not([hidden]) .history-bar');
    return (
      bar &&
      bar.offsetWidth === bar.firstElementChild.offsetWidth &&
      bar.offsetHeight === bar.firstElementChild.offsetHeight &&
      !bar.getAnimations({ subtree: true }).length
    );
  });
}

export async function checkHistoryShortcuts(bar) {
  const { centers, left, right } = await bar.evaluate((el) => {
    const toolbar = el.querySelector('.history-toolbar');
    const icons = Array.from(toolbar.querySelectorAll('button svg'));
    const bounds = toolbar.getBoundingClientRect();
    const grip = el.querySelector('.toolbar-grip svg circle').getBoundingClientRect();
    const close = icons.at(-1).querySelector('path').getBoundingClientRect();
    return {
      centers: icons.map((icon) => {
        const box = icon.getBoundingClientRect();
        return box.x + box.width / 2;
      }),
      left: grip.left - bounds.left,
      right: bounds.right - close.right,
    };
  });
  assert.equal(centers.length, 5);
  assert.ok(left >= 10 && right >= 10);
  assert.ok(Math.abs(left - right) <= 1, `Grip and close insets: ${left} and ${right}`);
  assert.ok(Math.abs(centers[2] - (centers[0] + centers[4]) / 2) <= 0.5);
}
