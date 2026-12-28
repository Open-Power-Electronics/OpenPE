import assert from 'node:assert/strict';
import sharp from 'sharp';

export async function drawingPixels(input) {
  return sharp(input).removeAlpha().raw().toBuffer();
}

/** Compare maximum channel differences per pixel. Minor edge coverage differences
 * between antialiasers should not mask displaced or missing drawing geometry. */
export function difference(a, b) {
  assert.equal(a.length, b.length);
  let changed = 0,
    large = 0,
    sum = 0;
  for (let i = 0; i < a.length; i += 3) {
    const delta = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    sum += delta;
    if (delta > 12) changed++;
    if (delta > 70) large++;
  }
  return { changed, large, mean: (sum * 3) / a.length };
}
