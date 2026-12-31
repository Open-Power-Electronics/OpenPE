import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { openpeGreen } from '../lib/openpe-palette';

// Sample solid interiors in the master's 64-unit coordinate system. Antialiased
// edges and the rest of the screenshot can vary independently of the palette.
async function checkMark(file: string, left: number, top: number, size: number, ink: string) {
  const rgba = await sharp(file)
    .extract({ left, top, width: size, height: size })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const scale = (point: number) => Math.floor(((point + 0.5) * size) / 64);
  const pixel = (x: number, y: number) => {
    const offset = (scale(y) * size + scale(x)) * 4;
    return '#' + rgba.toString('hex', offset, offset + 4);
  };
  assert.equal(pixel(7, 26), openpeGreen.outline + 'ff', file + ' outline');
  assert.equal(pixel(14, 26), ink + 'ff', file + ' body');
  assert.equal(pixel(35, 25), openpeGreen.base + 'ff', file + ' signal');
}

test('Signal E master, app icon and README lockups share both greens and charcoal', async () => {
  assert.equal(openpeGreen.outline, '#47933c');
  assert.equal(openpeGreen.base, '#77ce51');
  await checkMark('public/brand/openpe-mark.svg', 0, 0, 64, '#292929');
  await checkMark('public/brand/openpe-icon.png', 0, 0, 512, '#292929');
  // The lockups render a 59 px mark at 4× with 5 px left and 7 px top padding.
  for (const suffix of ['', '-dark']) {
    await checkMark(`public/brand/openpe-lockup${suffix}.png`, 20, 28, 236, '#292929');
  }
});

test('README workspace captures keep the bright signal distinct from the theme accent', async () => {
  // The 2× captures center the 32 px mark in the header above the project rail.
  await checkMark('assets/readme/workspace.webp', 12, 80, 64, '#202020');
  await checkMark('assets/readme/workspace-dark.webp', 12, 80, 64, '#292929');
});
