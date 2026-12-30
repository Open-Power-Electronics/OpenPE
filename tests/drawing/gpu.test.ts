import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openWebGPU } from '../../components/drawing/backend';
import { DrawingBatch, triangulateDrawing } from '../../components/drawing/batch';
import {
  changedRange,
  coversTransientPan,
  coversTransientZoom,
  drawingCamera,
  drawingArcFits,
  drawingViewport,
  fade,
  instanceFloats,
  maskRows,
  triangleFloats,
  panViewport,
  planeViewport,
  retainZoomCanvases,
  zoomCanvasPixels,
  zoomViewport,
  type Ink,
  type PlanePaint,
} from '../../components/drawing/geometry';
import {
  padPlanes,
  trackPlanes,
  createFillGeometry,
  fillPlanes,
  vectorFillLayers,
  viaPasses,
} from '../../components/drawing/layout';
import {
  boardCaptionRuns,
  zoomCaptionPlanes,
  zoomDrillPlane,
  zoomOutlinePlanes,
} from '../../components/drawing/layout-zoom';
import { paintSymbol, symbolArtwork } from '../../components/drawing/symbols';
import { trackFillMasks } from '../../components/drawing/fill-mask';
import { preparePCBFillPreview } from '../../components/layout/pcb-fill-preview';
import {
  atlasHeight,
  atlasLevels,
  atlasWidth,
  createLabelAtlas,
  downsampleLabels,
  labelEm,
  labelHeight,
  outsideLabelView,
  padLabelBand,
  visibleLabels,
} from '../../components/drawing/labels';
import { acceleratedGraphic, artworkPlanes } from '../../components/drawing/artwork';
import {
  layoutFootprintLayerPasses,
  layoutTrackLayerPasses,
  stationaryFootprintPasses,
} from '../../components/layout/layout-layer-passes';
import { createPart, emptyCircuit } from '../../lib/circuit';
import { defaultPCBDisplay } from '../../lib/pcb/display';
import { createEmptyPCB, padPosition } from '../../lib/pcb/layout';
import type { BoardLine, BoardZone, Footprint } from '../../lib/pcb/board';

const ink: Ink = [0.25, 0.5, 1, 1];
const palette = (token: string): Ink => (token.startsWith('color-mix') ? [1, 0, 0, 1] : ink);
const draw = (paint?: PlanePaint) => {
  const batch = new DrawingBatch(palette);
  paint?.(batch);
  return batch.finish();
};
const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

test('drawing geometry shares a finite, origin-relative instance layout and camera block', () => {
  const start = { x: 1e6, y: -1e6 };
  const end = { x: start.x + 0.001, y: start.y };
  const { instances, origin } = draw((batch) => {
    batch.segment(start, end, 0.25, ink, 'square');
    batch.disk(end, 1, fade(ink, 0.5), 0.25);
    batch.box(end, 1, 2, 9, ink, Math.PI / 2);
    batch.arc(start, 5, 0, Math.PI, 0.5, ink);
  });
  assert.deepEqual(origin, start);
  assert.equal(instances.length, 4 * instanceFloats);
  assert.ok(Math.abs(instances[0] - 0.0005) < 1e-9);
  assert.equal(instances[6], 0);
  assert.equal(instances[instanceFloats + 6], 1);
  assert.equal(instances[instanceFloats + 7], 0.125);
  assert.equal(instances[instanceFloats + 11], 0.5);
  assert.equal(instances[2 * instanceFloats + 5], 1);
  assert.equal(instances[2 * instanceFloats + 6], 0.5);
  assert.equal(instances[3 * instanceFloats + 7], -3);
  assert.equal(instances[3 * instanceFloats + 5], 1);
  const camera = drawingCamera(
    { x: start.x + 1, y: start.y - 2, width: 64, height: 32 },
    origin,
    1024,
    512,
    512,
  );
  assert.deepEqual([...camera], [1, -2, 64, 32, 1 / 16, 1 / 16, 1 / 8, 0]);
  assert.throws(() => draw((batch) => batch.disk({ x: NaN, y: 0 }, 1, ink)), /Non-finite/);
  assert.throws(() => draw((batch) => batch.path([start, end], 1, ink, [0, 1])), /dash/);
  assert.throws(() => draw((batch) => batch.grid(0, ink, true)), /grid/);
  const grid = draw((batch) => batch.grid(0.5, ink, true));
  const gridView = drawingCamera(
    { x: -1000001.25, y: 1000000.5, width: 128, height: 64 },
    grid.origin,
    1024,
    512,
    512,
    grid.grid,
  );
  assert.deepEqual([...gridView], [-1.25, 0.5, 128, 64, 1 / 8, 1 / 8, 2, 1 / 8]);
});

test('pans reuse an exact-scale frame and zoom, resize, density and layer limits invalidate it', () => {
  const view = { x: 123.5, y: -11.2, width: 100, height: 50 };
  const size = { width: 800, height: 400 };
  const first = drawingViewport(view, size, 2, 8192, 3);
  assert.equal(first.scaleX, 1 / 8);
  assert.equal(first.scaleY, 1 / 8);
  assert.equal(first.pixels.width, first.css.width * 2);
  assert.equal(first.view.width, first.css.width / 8);
  assert.equal(first.view.y, view.y - (first.css.height - size.height) / 16);
  const pan = (dx: number, dy: number) =>
    drawingViewport({ ...view, x: view.x + dx, y: view.y + dy }, size, 2, 8192, 3, first);
  assert.equal(pan(-5, 3), first);
  const zoom = (factor: number, x = view.x) => {
    const visible = { ...view, x, width: view.width * factor, height: view.height * factor };
    const next = drawingViewport(visible, size, 2, 8192, 3, first);
    return coversTransientZoom(first, next, visible);
  };
  assert.equal(zoom(1.12), true);
  assert.equal(zoom(0.9), true);
  assert.equal(zoom(1.12, view.x + 10), false);
  assert.equal(zoom(0.5), false);
  assert.notEqual(pan(15, 0), first);
  assert.notEqual(pan(0, -9), first);
  assert.notEqual(drawingViewport({ ...view, width: 99.5 }, size, 2, 8192, 3, first), first);
  assert.notEqual(drawingViewport(view, { ...size, width: 801 }, 2, 8192, 3, first), first);
  assert.notEqual(drawingViewport(view, size, 1, 8192, 3, first), first);
  const large = drawingViewport(view, size, 2, 8192, 96, first);
  assert.ok(large.pixels.width * large.pixels.height * 96 <= 24_000_000);
  assert.deepEqual(large.view, view);
  const limited = drawingViewport(view, size, 3, 1024, 1, first);
  assert.ok(limited.pixels.width <= 1024);
});

test('padded frames and cropped planes share the device pixel grid at fractional scales', () => {
  const size = { width: 611.875, height: 676.328125 };
  const view = { x: 46, y: 28.311334509065375, width: 108, height: 119.37733098186926 };
  for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
    const frame = drawingViewport(view, size, dpr, 8192, 8);
    const crop = planeViewport(frame, { x: 62, y: 44, width: 19, height: 15 })!;
    assert.ok(crop.pixels.width < frame.pixels.width);
    assert.ok(frame.pixels.width * frame.pixels.height * 8 <= 24_000_000);
    for (const [axis, extent, scale] of [
      ['x', 'width', 'scaleX'],
      ['y', 'height', 'scaleY'],
    ] as const) {
      assert.ok(frame.view[axis] < view[axis]);
      assert.ok(frame.view[axis] + frame.view[extent] >= view[axis] + view[extent]);
      for (const pass of [frame, crop]) {
        const offset = ((pass.view[axis] - view[axis]) * dpr) / frame[scale];
        assert.ok(Math.abs(offset - Math.round(offset)) < 1e-8);
        assert.ok(Math.abs(pass.css[extent] * dpr - pass.pixels[extent]) < 1e-8);
        assert.ok(Math.abs(pass.view[extent] / pass.css[extent] - frame[scale]) < 1e-12);
      }
    }
  }
});

test('zoom-only layers share a padded reserve but give density back to a large resting view', () => {
  const size = { width: 650, height: 567 };
  const frame = { x: 0, y: 0, ...size };
  const idle = drawingViewport(frame, size, 2, 8192, 10, undefined, 2);
  assert.equal(idle.pixels.width, idle.css.width * 2);
  assert.equal(drawingViewport(frame, size, 2, 8192, 10, idle), idle);
  const large = { width: 1437.875, height: 1182.333374 };
  const zoom = drawingViewport(frame, large, 1.5, 8192, 18);
  const settled = drawingViewport(frame, large, 1.5, 8192, 18, zoom, 5);
  assert.ok(settled.pixels.width > zoom.pixels.width);
  assert.deepEqual(settled.pixels, drawingViewport(frame, large, 1.5, 8192, 13).pixels);
  assert.ok(settled.pixels.width * settled.pixels.height * 13 + 5 <= 24_000_000);
  assert.ok(zoom.pixels.width * zoom.pixels.height * 18 <= 24_000_000);
});

test('zoom entry retains only covered, denser crops inside the combined framebuffer budget', () => {
  const size = { width: 1437.875, height: 1182.328125 };
  const zoom = (step: number) => {
    const width = 108 / 1.12 ** step;
    const height = (width * size.height) / size.width;
    return { x: 60 - width * 0.37, y: 80 - height * 0.52, width, height };
  };
  const native = drawingViewport(zoom(0), size, 1.5, 8192, 13);
  const next = (n: number) => drawingViewport(zoom(n), size, 1.5, 8192, 18);
  assert.equal(coversTransientZoom(native, next(1), zoom(1)), false);
  assert.ok(coversTransientZoom(native, next(1), zoom(1), true));
  assert.ok(coversTransientZoom(native, next(2), zoom(2), true));
  assert.equal(coversTransientZoom(native, next(3), zoom(3), true), false);
  assert.equal(
    coversTransientZoom(
      { ...native, pixels: next(1).pixels },
      { ...next(1), pixels: native.pixels },
      zoom(1),
      true,
    ),
    false,
  );
  assert.equal(
    coversTransientZoom(native, next(1), { ...zoom(1), x: native.view.x - 0.01 }, true),
    false,
  );
  assert.equal(
    coversTransientZoom(
      { ...native, css: { ...native.css, height: size.height + 1 } },
      next(1),
      zoom(1),
      true,
    ),
    false,
  );
  const full = { width: 1000, height: 1000 };
  const small = { width: 400, height: 500 },
    equal = { ...full };
  const high = { width: 1200, height: 1500 },
    extra = { width: 1201, height: 1500 };
  const targets = [extra, high, small, equal];
  const held = retainZoomCanvases(targets, full, 24, false);
  assert.deepEqual([...held], [small, equal, high]);
  assert.deepEqual([...retainZoomCanvases(targets, full, 24, true)], [small, equal]);
  assert.equal(retainZoomCanvases([high], full, 24, false).size, 0);
  assert.deepEqual(targets, [extra, high, small, equal]);
});

test('panning reuses only the covered part of each bounded ink plane at its original density', () => {
  const size = { width: 1400, height: 1100 };
  const view = { x: 0, y: 0, width: 140, height: 110 };
  const origin = drawingViewport(view, size, 1.5, 8192, 13);
  assert.deepEqual(origin.view, view);
  const shift = { ...view, x: 10, y: -4 };
  const next = drawingViewport(shift, size, 1.5, 8192, 13, origin);
  assert.notEqual(origin, next);
  const bounds = { x: 4, y: 8, width: 130, height: 98 };
  assert.ok(coversTransientPan(origin, next, shift, bounds));
  assert.ok(coversTransientPan(origin, next, shift, { ...bounds, x: -1, height: 120 }));
  for (const exposed of [
    { ...bounds, x: 11 },
    { ...bounds, y: -1 },
    { ...bounds, x: 9.99 },
    { ...bounds, y: 0.01 },
    { ...bounds, x: 155 },
    undefined,
  ])
    assert.equal(coversTransientPan(origin, next, shift, exposed), false);
  for (const changed of [
    { ...next, scaleX: next.scaleX + 1e-8 },
    { ...next, scaleY: next.scaleY + 1e-8 },
    { ...next, pixels: { ...next.pixels, width: next.pixels.width - 1 } },
    { ...next, css: { ...next.css, height: next.css.height + 1 } },
  ])
    assert.equal(coversTransientPan(origin, changed, shift, bounds), false);
});

test('a full pan raster covers nearby ink within its pixel limit until the next edge', () => {
  const view = { x: 90, y: -70, width: 140, height: 110 };
  const size = { width: 1400, height: 1100 };
  const bounds = { x: -300, y: -300, width: 750, height: 750 };
  const start = drawingViewport(view, size, 1.5, 8192, 13);
  const cover = panViewport(start, view);
  assert.deepEqual(cover.pixels, start.pixels);
  assert.deepEqual(cover.css, start.css);
  assert.equal(cover.view.width, view.width * 1.12);
  assert.equal(cover.view.height, view.height * 1.12);
  for (const [dx, dy, reusable] of [
    [8, 6, true],
    [-8, -6, true],
    [9, 0, false],
    [0, -7, false],
  ] as const) {
    const shift = { ...view, x: view.x + dx, y: view.y + dy };
    const next = drawingViewport(shift, size, 1.5, 8192, 13);
    assert.equal(coversTransientPan(start, next, shift, bounds), false);
    assert.equal(coversTransientPan(cover, panViewport(next, shift), shift, bounds), reusable);
  }
  const padded = drawingViewport(view, size, 1, 8192, 2);
  assert.equal(panViewport(padded, view), padded);
});

test('zoom-in covers the first return to a near-identical fractional camera', () => {
  const size = { width: 1437.875, height: 1182.328125 };
  const zoom = (step: number) => {
    const width = 64 / 1.12 ** step;
    const height = (width * size.height) / size.width;
    return { x: 120 - width * 0.4, y: 170 - height * 0.6, width, height };
  };
  const at = (step: number) => drawingViewport(zoom(step), size, 1.5, 8192, 13);
  const inward = zoomViewport(at(0), at(1));
  assert.deepEqual(inward.pixels, at(1).pixels);
  assert.ok(coversTransientZoom(inward, at(3), zoom(3)));
  assert.equal(coversTransientZoom(inward, at(4), zoom(4)), false);
  const returning = { ...zoom(1), x: zoom(1).x - at(1).scaleX * 0.001 };
  const viewport = drawingViewport(returning, size, 1.5, 8192, 13);
  assert.ok(coversTransientZoom(inward, viewport, returning));
  assert.equal(coversTransientZoom(inward, at(0), zoom(0)), false);
});

test('outward zoom covers subpixel anchor rounding without accepting a missing edge', () => {
  const size = { width: 1437.875, height: 1182.328125 };
  const pose = (step: number, drift = 0) => {
    const width = 24 * 1.12 ** step;
    const height = (width * size.height) / size.width;
    return { width, height, x: 111 - width * 0.374 + drift, y: 82 - height * 0.531 - drift };
  };
  const at = (step: number) => drawingViewport(pose(step), size, 1.5, 8192, 13);
  const next = at(1);
  assert.deepEqual(next.view, pose(1));
  const retained = zoomViewport(at(0), next);
  const last = at(3);
  assert.deepEqual(retained.pixels, next.pixels);
  for (const sign of [-1, 1]) {
    const shifted = pose(3, sign * last.scaleX * 0.001);
    const viewport = drawingViewport(shifted, size, 1.5, 8192, 13);
    assert.ok(coversTransientZoom(retained, viewport, shifted));
    const miss = pose(3, sign * last.scaleX);
    const moved = drawingViewport(miss, size, 1.5, 8192, 13);
    assert.equal(coversTransientZoom(retained, moved, miss), false);
  }
  assert.equal(coversTransientZoom(retained, at(4), pose(4)), false);
});

test('outward Layout zoom reserves two anchored steps within the existing pixel budget', () => {
  const size = { width: 800, height: 400 };
  const frame = (step: number, anchor: number) => {
    const width = 100 * 1.12 ** step;
    return {
      x: 10 - anchor * width,
      y: -20 - ((1 - anchor) * width) / 2,
      width,
      height: width / 2,
    };
  };
  for (const anchor of [0, 0.21, 0.5, 0.92, 1]) {
    const at = (step: number) => drawingViewport(frame(step, anchor), size, 2, 8192, 16);
    const before = at(0);
    const next = at(1);
    const reserve = zoomViewport(before, next);
    assert.notEqual(reserve, next);
    assert.deepEqual(reserve.pixels, next.pixels);
    assert.deepEqual(reserve.css, next.css);
    const end = at(3).view;
    for (const [axis, extent] of [
      ['x', 'width'],
      ['y', 'height'],
    ] as const) {
      const leading = end[axis] - reserve.view[axis];
      const trailing = reserve.view[extent] - end[extent] - leading;
      assert.ok(leading > 0 && leading < next.view[extent] / 4096);
      assert.ok(Math.abs(leading - trailing) < 1e-10);
    }
    for (const step of [1, 2, 3])
      assert.ok(coversTransientZoom(reserve, at(step), frame(step, anchor)));
    assert.equal(coversTransientZoom(reserve, before, frame(0, anchor)), false);
    assert.equal(coversTransientZoom(reserve, at(4), frame(4, anchor)), false);
    assert.equal(coversTransientZoom(reserve, next, { ...frame(1, anchor), x: -500 }), false);
    const inward = zoomViewport(next, before);
    assert.deepEqual(inward.pixels, before.pixels);
    assert.ok(coversTransientZoom(inward, before, frame(0, anchor)));
    assert.equal(zoomViewport(undefined, next), next);
    const resized = drawingViewport(frame(1, anchor), { width: 750, height: 375 }, 2, 8192, 16);
    const scaled = drawingViewport(frame(1, anchor), size, 1, 8192, 16);
    assert.equal(zoomViewport(before, resized), resized);
    assert.equal(zoomViewport(before, scaled), scaled);
  }
});

test('packed bounds include transformed strokes, square caps, finite arcs and all triangle vertices', () => {
  const center = { x: 1000007, y: -3 };
  const box = draw((batch) => batch.box(center, 20, 2, 0, ink, Math.PI / 2, 2)).bounds!;
  assert.ok(Math.abs(box.width - 4) < 1e-8);
  assert.deepEqual([box.x, box.y, box.height], [1000005, -14, 22]);
  assert.deepEqual(
    draw((batch) => batch.segment(center, { x: 1000007, y: 1 }, 2, ink, 'square')).bounds,
    { x: 1000006, y: -4, width: 2, height: 6 },
  );
  assert.deepEqual(draw((batch) => batch.arc(center, 7, 0, Math.PI, 1, ink)).bounds, {
    x: 999999.5,
    y: -10.5,
    width: 15,
    height: 15,
  });
  assert.deepEqual(
    draw((batch) => batch.triangles(new Float64Array([2, 4, 0, 9, 5, 7]), ink)).bounds,
    { x: 0, y: 4, width: 5, height: 5 },
  );
  assert.equal(draw((batch) => batch.grid(1, ink, true)).bounds, undefined);
});

test('a viewport inside a sparse outline needs ink only where a stroke or its fringe reaches it', () => {
  const x = 1_000_000;
  const outline = draw((batch) => {
    batch.path(
      [
        { x, y: 0 },
        { x: x + 120, y: 0 },
        { x: x + 120, y: 120 },
        { x, y: 120 },
        { x, y: 0 },
      ],
      0.5,
      ink,
    );
  }).bounds!;
  const size = { width: 1400, height: 1100 };
  const at = (dx: number, y: number) =>
    drawingViewport({ x: x + dx, y, width: 14, height: 11 }, size, 1.5, 8192, 13);
  const middle = at(55, 55);
  assert.equal(planeViewport(middle, outline), undefined);
  assert.equal(planeViewport(middle, outline, middle.pixels), undefined);
  for (const [left, top] of [
    [0.26, 55],
    [105.74, 55],
    [55, 0.26],
    [55, 108.74],
  ]) {
    const near = at(left, top);
    assert.ok(planeViewport(near, outline));
    assert.ok(planeViewport(near, outline, middle.pixels));
  }
  for (const paint of [
    (batch: DrawingBatch) => batch.triangles(new Float64Array([x, 0, x + 100, 100, x, 120]), ink),
    (batch: DrawingBatch) => batch.arc({ x: x + 50, y: 55 }, 6, 0, Math.PI, 1, ink),
    (batch: DrawingBatch) => batch.box({ x: x + 50, y: 50 }, 20, 1, 0, ink, Math.PI / 4, 1),
  ]) {
    const bounds = draw((batch) => {
      batch.disk({ x, y: 0 }, 1, ink);
      paint(batch);
      batch.disk({ x: x + 120, y: 120 }, 1, ink);
    }).bounds;
    assert.ok(planeViewport(middle, bounds));
  }
});

test('plane crops keep physical pixel centres, retain edge fringes and skip off-screen ink', () => {
  for (const dpr of [1, 1.25, 2, 3]) {
    const viewport = drawingViewport(
      { x: -50, y: -25, width: 100, height: 50 },
      { width: 800, height: 400 },
      dpr,
      8192,
      4,
    );
    assert.equal(planeViewport(viewport, undefined), viewport);
    assert.equal(planeViewport(viewport, viewport.view), viewport);
    const bounds = { x: -0.5, y: -1.5, width: 1, height: 3 };
    const crop = planeViewport(viewport, bounds)!;
    for (const [axis, dimension] of [
      ['x', 'width'],
      ['y', 'height'],
    ] as const) {
      const step = viewport.view[dimension] / viewport.pixels[dimension];
      const offset = (crop.view[axis] - viewport.view[axis]) / step;
      assert.ok(Math.abs(offset - Math.round(offset)) < 1e-8);
      assert.ok(Math.abs(crop.view[dimension] / crop.pixels[dimension] - step) < 1e-12);
      assert.ok(crop.view[axis] <= bounds[axis] - step);
      assert.ok(crop.view[axis] + crop.view[dimension] >= bounds[axis] + bounds[dimension] + step);
      assert.ok(crop.pixels[dimension] < viewport.pixels[dimension] / 4);
    }
    assert.ok(planeViewport(viewport, { ...bounds, x: viewport.view.x - 1.001 }));
    assert.equal(planeViewport(viewport, { ...bounds, x: -300 }), undefined);
    assert.equal(planeViewport(viewport, { ...bounds, y: 300 }), undefined);
  }
});

test('full zoom textures stay within both the density floor and the original budget', () => {
  const size = { width: 1437.875, height: 1182.328125 };
  const frame = { x: 25, y: 35, width: 120, height: 100 };
  const next = drawingViewport(frame, size, 1.5, 8192, 13);
  const previous = drawingViewport({ ...frame, width: 110, height: 90 }, size, 1.5, 8192, 13);
  const reserve = zoomViewport(previous, next);
  const requested = next.pixels;
  const current = {
    width: Math.ceil((requested.width * (reserve.scaleX / next.scaleX)) / 1.5),
    height: Math.ceil((requested.height * (reserve.scaleY / next.scaleY)) / 1.5),
  };
  assert.equal(zoomCanvasPixels(requested, current), current);
  for (const axis of ['width', 'height'] as const) {
    for (const n of [1, current[axis] - 1, requested[axis] + 1])
      assert.equal(zoomCanvasPixels(requested, { ...current, [axis]: n }), requested);
  }
});

test('zoom retains clipped attachments within the pixel budget without shifting samples', () => {
  for (const dpr of [1, 1.25, 2, 3]) {
    const viewport = drawingViewport(
      { x: -50, y: -25, width: 100, height: 50 },
      { width: 800, height: 400 },
      dpr,
      8192,
      16,
    );
    const large = { width: 10000, height: 10000 };
    const previous = { width: 256, height: 192 };
    for (const x of [-49, 0, 49]) {
      const bounds = { x, y: x / 2, width: 1, height: 1 };
      const crop = planeViewport(viewport, bounds)!;
      const frame = planeViewport(viewport, bounds, previous)!;
      assert.deepEqual(frame.pixels, previous);
      assert.equal(planeViewport(viewport, bounds, large), viewport);
      for (const [axis, extent] of [
        ['x', 'width'],
        ['y', 'height'],
      ] as const) {
        const step = viewport.view[extent] / viewport.pixels[extent];
        const offset = (frame.view[axis] - viewport.view[axis]) / step;
        assert.ok(Math.abs(offset - Math.round(offset)) < 1e-8);
        assert.ok(Math.abs(frame.view[extent] / frame.pixels[extent] - step) < 1e-12);
        assert.ok(frame.view[axis] <= crop.view[axis]);
        assert.ok(
          frame.view[axis] + frame.view[extent] >= crop.view[axis] + crop.view[extent] - 1e-10,
        );
      }
    }
    const bounds = { x: -30, y: -17, width: 60, height: 25 };
    const grown = planeViewport(viewport, bounds, previous)!;
    assert.ok(grown.pixels.width > previous.width && grown.pixels.width <= viewport.pixels.width);
    assert.ok(
      grown.pixels.height > previous.height && grown.pixels.height <= viewport.pixels.height,
    );
    assert.equal(planeViewport(viewport, { ...bounds, x: -500 }, previous), undefined);
  }
});

test('drawing uploads handle growth, shrinking, equal data and changed interior runs', () => {
  const values = new Float32Array([1, 2, 3, 4, 5]);
  assert.deepEqual(changedRange(undefined, values), { start: 0, end: 5 });
  assert.deepEqual(changedRange(values, values.slice()), { start: 5, end: 5 });
  assert.deepEqual(changedRange(values, new Float32Array([1, 5, 3, 1, 5])), { start: 1, end: 4 });
  assert.deepEqual(changedRange(values, values.subarray(0, 3)), { start: 3, end: 3 });
  assert.deepEqual(changedRange(values.subarray(0, 3), values), { start: 3, end: 5 });
  const first = draw((batch) => {
    for (let i = 0; i < 513; i++) batch.disk({ x: i, y: 0 }, 1, ink);
  });
  assert.equal(first.instances.length, 513 * instanceFloats);
  assert.equal(first.instances[512 * instanceFloats], 512);
  const mesh = new DrawingBatch(palette);
  assert.throws(() => mesh.reserve(1_000_001), /too large/);
  assert.throws(() => mesh.triangles(new Float64Array(5), ink), /Incomplete/);
  mesh.triangles(new Float64Array(513 * 6), ink);
  const { instances } = mesh.finish();
  assert.equal(instances.length, 513 * instanceFloats);
  assert.equal(instances.buffer.byteLength, instances.byteLength);
});

test('tessellation preserves cutouts and never edits accepted contours or permits broken fills', () => {
  const outer = rect(100, 200, 20, 10);
  const holes = [rect(104, 202, 5, 4).reverse(), rect(112, 202, 2, 3)];
  const saved = structuredClone({ outer, holes });
  const mesh = triangulateDrawing(outer, holes);
  let area = 0;
  for (let i = 0; i < mesh.length; i += 6) {
    const [x, y, a, b, c, d] = mesh.subarray(i, i + 6);
    area += Math.abs((a - x) * (d - y) - (c - x) * (b - y)) / 2;
    const px = (x + a + c) / 3,
      py = (y + b + d) / 3;
    assert.equal(px > 104 && px < 109 && py > 202 && py < 206, false);
    assert.equal(px > 112 && px < 114 && py > 202 && py < 205, false);
  }
  assert.equal(area, 174);
  assert.deepEqual({ outer, holes }, saved);
  assert.throws(() => triangulateDrawing(outer, [rect(0, 0, 2, 2)]), /filled area/);
  assert.throws(() => triangulateDrawing(outer.slice(0, 2)), /Incomplete/);
  const zone: BoardZone = {
    id: 'z',
    layer: 'F.Cu',
    netId: 'n',
    outline: outer,
    clearance: 0.2,
    minThickness: 0.1,
    thermalGap: 0.2,
    thermalBridge: 0.2,
  };
  const geometry = createFillGeometry(
    new Map([
      ['z', [{ outer, holes }]],
      ['back', [{ outer, holes }]],
    ]),
  );
  const owners = new Map([['z', 'owner']]);
  const highlighted = new Set(['other']);
  const paint = (selected: Set<string>) =>
    draw(fillPlanes([zone], geometry, owners, new Set(), { selected, highlighted }).get('F.Cu'));
  const dimmed = paint(new Set()),
    selected = paint(new Set(['owner']));
  assert.equal(selected.instances.length / triangleFloats, mesh.length / 6);
  assert.ok(selected.fill!.colors[7] > dimmed.fill!.colors[7]);
  assert.equal(selected.fill!.colors[4], 1);
  assert.deepEqual(selected.instances, dimmed.instances);
  const hidden = { leads: new Set<string>(), footprints: new Set(['owner']) };
  const zones = [{ ...zone, id: 'hidden' }, { ...zone, id: 'back', layer: 'B.Cu' as const }, zone];
  const visible = fillPlanes(zones, geometry, new Map([['hidden', 'owner']]), new Set(), {
    hidden,
    selected: new Set(),
    highlighted,
  });
  assert.equal(draw(visible.get('F.Cu')).instances[6], 2);
  assert.equal(draw(visible.get('B.Cu')).instances[6], 1);
  assert.deepEqual({ outer, holes }, saved);
});

test('a retained mask addresses ordered fill slots, subtracts in double precision and rejects partial clips', () => {
  const raw = createEmptyPCB();
  const x = 99_910,
    y = 99_700;
  const outer = rect(x, y, 20, 20);
  const zone: BoardZone = {
    id: 'a',
    layer: 'F.Cu',
    netId: 'copper',
    outline: outer,
    clearance: 0.25,
    minThickness: 0.1,
    thermalGap: 0.2,
    thermalBridge: 0.2,
    filledPolygons: [{ points: outer }],
  };
  raw.zones = [{ ...zone, id: 'first', netId: 'wire' }, zone];
  raw.tracks = [
    {
      id: 'motion',
      layer: 'F.Cu',
      netId: 'wire',
      width: 0.5,
      start: { x: x + 2, y: y + 12 },
      end: { x: x + 17, y: y + 12 },
    },
  ];
  const moved = {
    ...raw,
    tracks: [{ ...raw.tracks[0], start: { x: x + 2.0001, y: y + 11.0002 } }],
  };
  const preview = preparePCBFillPreview(raw, moved).zones;
  const layers = new Set(['F.Cu'] as const);
  const paths = new Map([
    ['first', 'first'],
    ['a', 'a'],
  ]);
  const regions = [{ outer, holes: [rect(x + 5, y + 5, 2, 2)] }];
  const mask = (entries = preview, zones = raw.zones, board = regions) =>
    trackFillMasks(layers, zones, entries, paths, board).get('F.Cu');
  const packet = mask()!({ x, y });
  assert.deepEqual([...packet.subarray(0, 12)], [2, 3, 11, 0, 0, 0, 0, 0, 11, 15, 17, 0]);
  assert.deepEqual(
    [...packet.slice(-8)],
    [Math.fround(2.0001), Math.fround(11.0002), 17, 12, 0.5, 0, 0, 0],
  );
  assert.equal(mask(preview.toReversed()), undefined);
  assert.equal(mask(preview.slice(1)), undefined);
  assert.equal(mask(preview, raw.zones, []), undefined);
  assert.equal(
    mask(preview, raw.zones, [...regions, { outer, holes: Array(36).fill(outer) }]),
    undefined,
  );
  const changed = structuredClone(preview);
  changed[1].outline = 'M 0 0 Z';
  assert.equal(mask(changed), undefined);
  const external = structuredClone(raw.zones);
  Object.freeze(external[1]);
  assert.ok(mask(preview, external));
  external[1].outline[0].x += 0.125;
  assert.equal(mask(preview, external), undefined, 'Caller freezing cannot certify an outline.');
  const unsupported = structuredClone(preview);
  delete unsupported[1].blockers[0].segment;
  assert.equal(mask(unsupported), undefined);
  assert.equal(mask(preview.map((item) => ({ ...item, netId: 'different' }))), undefined);
  assert.equal(mask(preview, [raw.zones[0], { ...zone, nativeCircularOutline: true }]), undefined);
  const oversized = structuredClone(preview);
  oversized[1].blockers = Array(60).fill(oversized[1].blockers[0]);
  assert.equal(mask(oversized), undefined);
});

test('a mask or changed zone retires only its exact ordered fill layer', () => {
  const front = { id: 'a', layer: 'F.Cu', netId: 'v' } as const;
  const back = { id: 'b', layer: 'B.Cu', netId: 'g' } as const;
  const second = { ...front, id: 'c' };
  const original = [front, back, second];
  const paths = new Map(original.map(({ id }) => [id, 'path-' + id]));
  const changed = (zones: Parameters<typeof vectorFillLayers>[1], display = new Map(paths)) =>
    [...vectorFillLayers(original, zones, paths, display)].sort();
  assert.deepEqual(changed([back, front, second]), []);
  assert.deepEqual(changed([{ ...front, needsMask: true }, back, second]), ['F.Cu']);
  assert.deepEqual(changed([second, back, front]), ['F.Cu']);
  assert.deepEqual(changed([front, second]), ['B.Cu']);
  assert.deepEqual(changed([front, { ...back, netId: 'v' }, second]), ['B.Cu']);
  assert.deepEqual(changed(original, new Map(paths).set('c', 'different')), ['F.Cu']);
  assert.deepEqual(changed([front, back, { ...second, layer: 'B.Cu' }]), ['B.Cu', 'F.Cu']);
});

test('pads and vias paint once in the chosen layer while moving owners and leads leave the baseline', () => {
  const board = createEmptyPCB();
  const part: Footprint = {
    id: 'p',
    symbolId: null,
    libraryId: 'Fixture:Pad',
    reference: 'P1',
    side: 'back',
    rotation: 90,
    x: 10,
    y: 15,
    graphics: [],
    pads: [
      {
        id: 'pad',
        number: '1',
        x: 3,
        y: 2,
        type: 'thru_hole',
        rotation: 0,
        netId: 'n',
        shape: 'oval',
        size: { x: 3, y: 2 },
        drill: 1,
        layers: ['*.Cu'],
      },
    ],
  };
  board.footprints = [part];
  board.tracks = [
    { id: 'lead', layer: 'F.Cu', start: { x: 0, y: 0 }, end: { x: 4, y: 0 }, netId: 'n', width: 1 },
  ];
  board.vias = [{ id: 'via', netId: 'n', x: 5, y: 2, diameter: 2, drill: 1 }];
  const saved = structuredClone(board);
  const layers = defaultPCBDisplay();
  const { pads } = layoutFootprintLayerPasses(board, layers, ['F.Cu', 'B.Cu']);
  assert.equal(pads.length, 1);
  const vias = viaPasses(board.vias, board.layers, 'B.Cu', layers);
  assert.equal(vias.length, 1);
  assert.equal(vias[0].paintLayer, 'B.Cu');
  const state = {
    layers,
    copper: board.layers,
    tracks: layoutTrackLayerPasses(board),
    pads,
    vias,
    viaLayer: 'B.Cu' as const,
    netNames: new Map([['n', '/Channel/Output']]),
    selected: new Set(['p']),
    highlighted: new Set(['other']),
    inspectedPadId: '',
  };
  const drills = (footprint: Footprint, display = layers) =>
    zoomDrillPlane(
      board,
      [footprint],
      vias,
      display,
      state.selected,
      state.highlighted,
      state.inspectedPadId,
    );
  const holes = draw(drills(part));
  assert.deepEqual(holes.origin, padPosition(part, part.pads[0]));
  assert.equal(holes.instances.length, 2 * instanceFloats);
  assert.equal(holes.instances[6], 0.5);
  assert.equal(holes.instances[11], 1);
  assert.equal(holes.instances[instanceFloats + 11], Math.fround(0.4));
  assert.equal(
    draw(drills(part, { ...layers, footprints: false })).instances.length,
    instanceFloats,
  );
  assert.throws(
    () =>
      draw(drills({ ...part, pads: [{ ...part.pads[0], drillSlot: { length: 2, axis: 'y' } }] })),
    /native geometry/,
  );
  const planes = padPlanes(state);
  const { origin, instances } = draw(planes.get('pads-B.Cu'));
  assert.deepEqual(origin, padPosition(part, part.pads[0]));
  assert.equal(instances.length, 2 * instanceFloats);
  assert.equal(instances[5], -1);
  assert.equal(instances[11], 1);
  assert.equal(planes.has('pads-F.Cu'), false);
  const runs: string[] = [];
  const typeset = new DrawingBatch(palette, (text) => {
    runs.push(text);
    return { x: 64, y: 32, halfWidth: 40 };
  });
  planes.get('pads-B.Cu')!(typeset);
  const lettering = typeset.finish();
  assert.deepEqual(runs, ['1', 'Output']);
  assert.equal(lettering.labels, 2);
  const box = lettering.labelBounds!.get(part.pads[0].id)!;
  // The number and net are on opposite sides of the rotated pad.
  assert.ok(box.left < origin.x - 0.4 && box.right > origin.x + 0.4);
  const touching = { x: box.right, y: box.bottom, width: 1, height: 1 };
  assert.equal(outsideLabelView(box, touching), false);
  assert.equal(outsideLabelView(box, { ...touching, x: box.right + 0.01 }), true);
  assert.equal(outsideLabelView(box, { ...touching, y: box.bottom + 0.01 }), true);
  assert.equal(outsideLabelView(box, { ...touching, x: box.left - 1.01 }), true);
  assert.equal(outsideLabelView(box, { ...touching, y: box.top - 1.01 }), true);
  assert.equal(lettering.instances.length, 4 * instanceFloats);
  const number = lettering.instances.subarray(2 * instanceFloats);
  assert.ok(Math.abs(number[0]) > 0.4 && Math.abs(number[1]) < 1e-6);
  assert.ok(Math.abs(number[2]) < 1e-6 && Math.abs(Math.abs(number[3]) * labelEm - 0.68) < 1e-6);
  assert.equal(number[7], -4);
  const partial = new DrawingBatch(palette, (text) =>
    text === '1' ? { x: 64, y: 32, halfWidth: 40 } : undefined,
  );
  planes.get('pads-B.Cu')!(partial);
  assert.deepEqual(
    partial.finish().instances,
    instances,
    'Native fallback keeps the complete original pad paint.',
  );
  assert.equal(draw(trackPlanes(state).get('F.Cu')).instances.length, instanceFloats);
  const moving = {
    ...state,
    hidden: { footprints: new Set(['p']), leads: new Set(['lead']) },
  };
  assert.equal(draw(trackPlanes(moving).get('F.Cu')).instances.length, 0);
  const stationary = stationaryFootprintPasses(pads, moving.hidden.footprints);
  assert.equal(
    draw(padPlanes({ ...state, pads: stationary }).get('pads-B.Cu')).instances.length,
    instanceFloats,
  );
  assert.deepEqual(board, saved);
});

test('zoom captions retain native text resolution, selection and local rotation on one complete layer', () => {
  const pos = { x: 2, y: 1 };
  const caption: BoardLine = {
    id: 'ref',
    kind: 'text',
    layer: 'F.SilkS',
    width: 0.1,
    start: pos,
    end: pos,
    text: {
      value: 'R1',
      rotation: 0,
      thickness: 0.12,
      size: { x: 1, y: 1 },
      property: 'Reference',
    },
  };
  const part: Footprint = {
    id: 'p',
    libraryId: 'Example:R',
    reference: 'R1',
    symbolId: 'symbol',
    side: 'front',
    rotation: 90,
    x: 1e6,
    y: -1e6,
    pads: [],
    graphics: [
      caption,
      {
        ...caption,
        id: 'expanded',
        start: { ...pos, y: 1.001 },
        text: {
          ...caption.text!,
          property: undefined,
          value: 'literal',
          nativeExpansion: { source: 'literal', value: 'expanded' },
        },
      },
    ],
  };
  const captions = (footprint: Footprint) =>
    zoomCaptionPlanes(
      [{ footprint, layer: 'F.SilkS', id: 'p:F.SilkS' }],
      new Map([['symbol', { ref: 'R25', value: '10k' }]]),
      new Set(['ref']),
      new Map(),
    ).get('captions-F.SilkS')!;
  const runs: string[] = [];
  const batch = new DrawingBatch(palette, (text) => {
    runs.push(text);
    return { x: 64, y: 32, halfWidth: 40 };
  });
  captions(part)(batch);
  const data = batch.finish();
  assert.deepEqual(runs, ['R25', 'expanded']);
  assert.deepEqual(data.origin, { x: 1e6 + 1, y: -1e6 - 2 });
  assert.equal(data.labels, 2);
  assert.equal(data.instances[3], -1 / labelEm);
  assert.equal(data.instances[8], 1);
  assert.equal(data.instances[instanceFloats + 8], ink[0]);
  assert.ok(Math.abs(data.instances[instanceFloats] - 0.001) < 1e-8);
  const full = new DrawingBatch(palette, (text) =>
    text === 'R25' ? { x: 64, y: 32, halfWidth: 40 } : undefined,
  );
  captions(part)(full);
  assert.equal(full.finish().instances.length, 0);
  assert.throws(() => draw(captions({ ...part, graphics: [] })), /Synthetic reference/);
  const mirror: BoardLine = { ...caption, text: { ...caption.text!, justify: ['mirror'] } };
  const mirrored = new DrawingBatch(palette, () => ({ x: 64, y: 32, halfWidth: 40 }));
  captions({ ...part, graphics: [part.graphics[1], mirror] })(mirrored);
  const glyphs = mirrored.finish();
  assert.equal(glyphs.labels, 2);
  assert.equal(glyphs.instances[4], 64);
  assert.equal(glyphs.instances[instanceFloats + 4], -64);
  assert.throws(
    () =>
      draw(
        captions({
          ...part,
          graphics: [{ ...mirror, text: { ...mirror.text!, justify: ['mirror', 'left'] } }],
        }),
      ),
    /native text/,
  );
});

test('only trailing silk and fabrication text can join the next caption pass', () => {
  const pos = { x: 1, y: 2 };
  const make = (id: string, layer: BoardLine['layer'] = 'F.SilkS'): BoardLine => ({
    id,
    layer,
    kind: 'text',
    start: pos,
    end: pos,
    width: 0.1,
    text: { value: id, size: { x: 0.8, y: 0.8 }, thickness: 0.12, rotation: 90 },
  });
  const a = make('a');
  const b = make('b');
  const back = make('rear', 'B.SilkS');
  const line: BoardLine = {
    id: 'line',
    start: pos,
    end: { x: 2, y: 1 },
    layer: 'F.SilkS',
    width: 0.2,
  };
  const records = [make('before'), line, a, back, make('copper', 'B.Cu'), b, make('fab', 'F.Fab')];
  const runs = boardCaptionRuns(records, [{ layer: 'F.Fab' }]);
  assert.deepEqual(
    [...runs],
    [
      ['F.SilkS', [a, b]],
      ['B.SilkS', [back]],
    ],
  );
  assert.equal(boardCaptionRuns([a, { ...b, text: { ...b.text!, italic: true } }], []).size, 0);
  assert.equal(
    boardCaptionRuns(
      [a, { ...b, text: { ...b.text!, renderCache: { value: 'b', rotation: 90, polygons: [] } } }],
      [],
    ).size,
    0,
  );
  const strings: string[] = [];
  const batch = new DrawingBatch(palette, (text) => {
    strings.push(text);
    return { x: 64, y: 32, halfWidth: 40 };
  });
  zoomCaptionPlanes([], new Map(), new Set(['b']), runs).get('captions-F.SilkS')!(batch);
  const glyphs = batch.finish();
  assert.deepEqual(strings, ['a', 'b']);
  assert.equal(glyphs.instances[instanceFloats + 8], 1);
  assert.ok(Math.abs(glyphs.instances[3] + 0.8 / labelEm) < 1e-8);
});

test('zoom outlines restart at trimmed subpaths and bound the equivalent dash count', () => {
  const layers = defaultPCBDisplay();
  const zone: BoardZone = {
    id: 'z',
    netId: null,
    layer: 'F.Cu',
    outline: rect(0, 0, 4, 4),
    clearance: 0.2,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.25,
  };
  const strokes = [
    [
      { x: 0, y: 0 },
      { x: 0.65, y: 0 },
    ],
    [
      { x: 2, y: 2 },
      { x: 2, y: 3 },
    ],
  ];
  const drawOutlines = (z: BoardZone = zone) =>
    zoomOutlinePlanes(
      ['F.Cu'],
      [z],
      new Map([
        [
          'z',
          {
            path: 'M 0 0 L 0.65 0 M 2 2 L 2 3',
            target: 'M 0 0 L 4 0 L 4 4 L 0 4 Z',
            strokes,
          },
        ],
      ]),
      layers,
      new Set(['z']),
    ).get('outlines-F.Cu');
  const { instances } = draw(drawOutlines());
  assert.equal(instances.length, 2 * instanceFloats);
  assert.equal(instances[0], 0.25);
  assert.equal(instances[6], 0, 'Butt caps stop at the dash boundary.');
  assert.equal(instances[8], 1);
  assert.equal(instances[instanceFloats + 1], 2.5);
  assert.equal(instances[instanceFloats + 2], 0.5);
  assert.equal(instances[instanceFloats + 6], 0);
  assert.equal(instances[instanceFloats + 7], -5);
  assert.equal(
    drawOutlines({ ...zone, nativeOutlineArcs: [{ vertex: 0, mid: { x: 2, y: -1 } }] }),
    undefined,
  );
  strokes[0][1].x = 1e6;
  assert.throws(() => draw(drawOutlines()), /Excessive outline dashes/);
  layers.zoneOutlines = false;
  assert.equal(drawOutlines(), undefined);
});

test('procedural dashes cross corners, skip empty edges and bound float32 phase error', () => {
  const start = { x: 1e6, y: -1e6 };
  const at = (x: number, y: number) => ({ x: start.x + x, y: start.y + y });
  const { instances, origin, bounds, verticesPerInstance } = draw((batch) => {
    batch.zoneOutline([start, at(0.3, 0), at(0.3, 0), at(0.3, 1.4), at(0.4, 1.4)], ink);
    batch.zoneOutline([at(0, 3), at(0.5, 3), at(0.7, 3), at(0.7, 4)], ink);
    batch.zoneOutline([at(0, 5), at(510, 5)], ink);
  });
  assert.equal(verticesPerInstance, 4);
  assert.deepEqual(origin, start);
  assert.equal(instances.length, 8 * instanceFloats);
  const row = (i: number, column: number) => instances[i * instanceFloats + column];
  assert.equal(row(1, 7), -5);
  assert.ok(Math.abs(row(1, 6) - 0.3) < 1e-6);
  assert.ok(Math.abs(row(1, 2) * 2 - 1.05) < 1e-6);
  assert.equal(row(2, 7), 0);
  assert.ok(Math.abs(row(4, 1) - 3.4) < 1e-6, 'The next dash starts 0.15 mm past the corner.');
  for (const i of [5, 6, 7]) {
    assert.equal(row(i, 7), -5);
    assert.equal(row(i, 6), 0);
    assert.ok(row(i, 2) * 2 <= 256 * 0.85);
    if (i !== 5) {
      const gap = row(i, 0) - row(i, 2) - (row(i - 1, 0) + row(i - 1, 2));
      assert.ok(Math.abs(gap - 0.35) < 0.00005);
    }
  }
  assert.ok(bounds && Math.abs(bounds.width - 509.65) < 0.00005);
  assert.equal(bounds.regions?.length, 32);
  const ring = draw((batch) => batch.zoneOutline(rect(0, 0, 4, 4), ink, true));
  assert.equal(ring.instances.length, 4 * instanceFloats);
  assert.equal(ring.instances[3 * instanceFloats + 5], -1, 'Closing edge points back to origin.');
  assert.ok(Math.abs(ring.instances[3 * instanceFloats + 6] - 0.1) < 1e-6);
  assert.throws(() => draw((batch) => batch.zoneOutline([start, at(NaN, 0)], ink)), RangeError);
});

test('one oversized pad returns both lines to SVG without retiring smaller labels', () => {
  const batch = new DrawingBatch(
    () => [1, 1, 1, 1],
    () => ({ x: 64, y: 32, halfWidth: 40 }),
  );
  for (const lines of [[{ size: 2.2 }, { size: 0.1 }], [{ size: 0.3 }], [{ size: 0.2 }]]) {
    for (const line of lines)
      batch.label('pad', 'A', { x: 0, y: 0 }, line.size, 0, [0, 0, 0, 1], padLabelBand(lines));
  }
  const { labels, labelBands, instances } = batch.finish();
  assert.equal(labels, 4);
  assert.deepEqual(visibleLabels(labelBands, 0.1 / labelEm), { count: 0, active: [] });
  assert.deepEqual(visibleLabels(labelBands, 0.3 / labelEm), { count: 2, active: [0, 1] });
  assert.deepEqual(visibleLabels(labelBands, 2.2 / labelEm), { count: 4, active: [0, 1, 4] });
  assert.ok(Math.abs(instances[2] * labelEm - 0.2) < 1e-6);
});

test('label mip levels average coverage within aligned cells without bleeding into neighbours', () => {
  const alpha = new Uint8Array([0, 0, 255, 255, 255, 0, 255, 255]);
  assert.deepEqual([...downsampleLabels(alpha, 4, 2)], [64, 255]);
});

function withGlobals(t: TestContext, globals: Record<string, unknown>) {
  for (const [key, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
}

test('drawing targets grow within device limits, size each strip and rebind the shared atlas', async (t) => {
  const vertices: number[] = [];
  let uploaded: Float32Array | undefined;
  const writes: { vertex: boolean; bytes: number }[] = [];
  const draws: number[][] = [];
  const textures: number[][] = [];
  const bound: number[][] = [];
  const lost = Promise.withResolvers<void>();
  const device = {
    limits: { maxTextureDimension2D: 4096, maxBufferSize: 65536 },
    createShaderModule() {},
    createRenderPipelineAsync({ primitive, vertex }: GPURenderPipelineDescriptor) {
      assert.equal(primitive?.topology, 'triangle-strip');
      return { getBindGroupLayout() {}, entry: vertex.entryPoint };
    },
    createSampler() {},
    createTexture({ size }: { size: number[] }) {
      textures.push(size);
      return { createView: () => size };
    },
    createBindGroup: ({ entries }: GPUBindGroupDescriptor) => [...entries][1]?.resource ?? [],
    createBuffer({ size, usage }: GPUBufferDescriptor) {
      if (usage & GPUBufferUsage.VERTEX) vertices.push(size);
      return { size, usage, destroy() {} };
    },
    queue: {
      writeTexture() {},
      writeBuffer(
        buffer: GPUBuffer,
        offset: number,
        data: Float32Array,
        start = 0,
        size = data.length - start,
      ) {
        const vertex = !!(buffer.usage & GPUBufferUsage.VERTEX);
        const bytes = size * data.BYTES_PER_ELEMENT;
        assert.ok(offset + bytes <= buffer.size && start + size <= data.length);
        writes.push({ vertex, bytes });
        if (vertex) uploaded = data;
      },
    },
    addEventListener() {},
    destroy() {},
    lost: lost.promise,
  };
  const gpu = {
    requestAdapter: () => ({ requestDevice: () => device }),
    getPreferredCanvasFormat: () => 'rgba8unorm',
  };
  withGlobals(t, {
    navigator: { gpu },
    GPUTextureUsage: { COPY_DST: 1, TEXTURE_BINDING: 2 },
    GPUBufferUsage: { COPY_DST: 1, VERTEX: 2, UNIFORM: 4 },
  });
  const failures: boolean[] = [];
  const backend = await openWebGPU((reason) => failures.push(reason));
  const canvas = {
    getContext: () => ({ configure() {}, unconfigure() {} }),
  } as unknown as HTMLCanvasElement;
  const target = backend.target(canvas);
  const data = (n: number) =>
    draw((batch) => {
      batch.reserve(n);
      for (let x = 0; x < n; x++) batch.disk({ x, y: 0 }, 1, ink);
    });
  for (let n = 1024; n <= 1124; n++) assert.ok(target.upload(data(n)));
  assert.equal(vertices.length, 2);
  assert.equal(vertices[0], 1024 * instanceFloats * Float32Array.BYTES_PER_ELEMENT);
  target.upload(data(1365));
  assert.equal(vertices.at(-1), device.limits.maxBufferSize);
  assert.throws(() => target.upload(data(1366)), /buffer limit/);
  const pass = {
    setPipeline() {},
    setBindGroup: (_index: number, view: number[]) => bound.push(view),
    setVertexBuffer() {},
    draw: (vertices: number, count: number) => draws.push([vertices, count]),
  } as unknown as GPURenderPassEncoder;
  const layer = target.layer(new Float32Array(8), 1365);
  layer(pass);
  assert.deepEqual(textures, [[1, 1]]);
  backend.uploadLabels(0, 0, 0, 16, 16, new Uint8Array(256));
  layer(pass);
  const overlay = backend.target(canvas);
  const triangles = triangulateDrawing(rect(0, 0, 4, 5));
  overlay.upload(draw((batch) => batch.fills([{ contours: [triangles], ink, slot: 1 }])));
  overlay.layer(new Float32Array(8), 2)(pass);
  overlay.upload(
    draw((batch) => {
      batch.triangles(triangles, ink);
      batch.disk({ x: 1, y: 2 }, 1, ink);
    }),
  );
  overlay.layer(new Float32Array(8), 3)(pass);
  const full = [atlasWidth, atlasHeight];
  assert.deepEqual(textures, [[1, 1], full]);
  assert.deepEqual(bound, [[1, 1], full, [], full]);
  assert.deepEqual(draws, [
    [4, 1365],
    [4, 1365],
    [3, 2],
    [4, 3],
  ]);
  // Two separated visible ranges, including the last partial group. Keep
  // their original firstInstance offsets even with a large local origin.
  const grouped = draw((batch) => {
    for (let i = 0; i < 1365; i++)
      batch.disk({ x: 1e6 + (i < 128 || i >= 1303 ? 0 : 500), y: -1e6 }, 1, ink);
  });
  assert.ok(grouped.bounds?.regions && grouped.bounds.regions.length <= 192 * 4);
  target.upload(grouped);
  const ranges: number[][] = [];
  const clipped: GPURenderPassEncoder = {
    ...pass,
    draw(vertices, count = 1, first = 0, index = 0) {
      ranges.push([vertices, count, first, index]);
    },
  };
  const pan = (offset: number, count = 1365) => {
    const view = { x: 1e6 + offset, y: -1e6 - 5, width: 10, height: 10 };
    target.layer(drawingCamera(view, grouped.origin, 100, 100, 100), count)(clipped);
    return ranges.splice(0);
  };
  const group = grouped.bounds.regionSize!;
  const tail = Math.floor(1303 / group) * group;
  assert.deepEqual(pan(-5), [
    [4, 128, 0, 0],
    [4, 1365 - tail, 0, tail],
  ]);
  assert.deepEqual(pan(1.05, 7), [[4, 7, 0, 0]]);
  // The group straddling both clusters is conservatively retained.
  assert.deepEqual(pan(240), [[4, group, 0, tail]]);
  assert.deepEqual(pan(240, tail), []);
  assert.deepEqual(pan(495), [[4, tail + group - 128, 0, 128]]);
  const fill = backend.target(canvas);
  const runs = Array.from({ length: 50 }, (_, i) => ({
    contours: [triangles],
    key: {},
    slot: i + 1,
    ink,
  }));
  const packet = (color: Ink, second = color) => {
    const batch = new DrawingBatch(palette, undefined, fill.previous);
    batch.fills(runs.map((run, i) => ({ ...run, ink: i ? color : second })));
    return batch.finish();
  };
  const original = packet(ink);
  assert.ok(fill.upload(original));
  assert.equal(vertices.at(-1), 100 * 28);
  assert.equal(uploaded, original.instances);
  const retained = uploaded;
  const shaders: string[] = [];
  const previewPass = {
    ...pass,
    setPipeline: ({ entry }: { entry: string }) => shaders.push(entry),
  } as unknown as GPURenderPassEncoder;
  for (const mask of [undefined, new Float32Array([1, 0, 0, 0]), undefined])
    fill.layer(new Float32Array(8), 100, mask)(previewPass);
  assert.deepEqual(shaders, ['solidVertex', 'maskedVertex', 'solidVertex']);
  assert.equal(uploaded, retained);
  const pose = new Float32Array([0, 0, 10, 10, 0.1, 0.1, 0.1, 0]);
  const mask = new Float32Array([2, 3, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  fill.layer(pose, 100, mask)(previewPass);
  writes.length = 0;
  fill.layer(pose.slice(), 100, mask.slice())(previewPass);
  assert.deepEqual(writes, []);
  pose[0] += 1;
  pose[1] -= 2;
  mask[6] = 4;
  fill.layer(pose, 100, mask)(previewPass);
  assert.deepEqual(writes.splice(0), [
    { vertex: false, bytes: 8 },
    { vertex: false, bytes: 4 },
  ]);
  fill.layer(pose, 100)(previewPass);
  fill.layer(pose, 100)(previewPass);
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: 16 }]);
  fill.layer(pose, 100, mask)(previewPass);
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: mask.byteLength }]);
  const red: Ink = [1, 0, 0, 0.5];
  writes.length = 0;
  assert.ok(fill.upload(packet(red)), 'A color-only change must repaint.');
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: 51 * 16 }]);
  assert.ok(!fill.upload(packet(red)));
  assert.equal(writes.length, 0);
  const mixed = packet(red, ink);
  assert.equal(mixed.instances, original.instances);
  assert.equal(mixed.bounds, original.bounds);
  assert.ok(fill.upload(mixed));
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: 32 }]);
  const interior = new DrawingBatch(palette, undefined, fill.previous);
  interior.fills(runs.map((run, i) => ({ ...run, ink: i === 0 || i === 30 ? ink : red })));
  assert.ok(fill.upload(interior.finish()));
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: 16 }]);
  assert.ok(fill.upload(mixed));
  assert.deepEqual(writes.splice(0), [{ vertex: false, bytes: 16 }]);
  assert.deepEqual([...mixed.fill!.colors.slice(4, 12)], [...ink, ...red]);
  fill.layer(new Float32Array(8), 100)(previewPass);
  assert.equal(shaders.at(-1), 'maskedVertex');
  assert.ok(!fill.upload(packet(red, ink)));
  const changed = runs[0];
  runs[0] = { ...changed, key: {}, contours: [triangulateDrawing(rect(3, 0, 4, 5))] };
  assert.ok(fill.upload(packet(red, ink)));
  assert.notEqual(uploaded, retained);
  assert.ok(fill.upload(original));
  assert.equal(uploaded?.byteLength, 100 * 28);
  fill.dispose();
  lost.resolve();
  await lost.promise;
  assert.deepEqual(failures, [true]);
  overlay.dispose();
  target.dispose();
  backend.dispose();
});

test('compact copper retains ordered slots, rejects invalid data and bounds the color table', () => {
  const origin = 1e6;
  const contours = [triangulateDrawing(rect(origin, origin, 2, 1))];
  const first = { contours, slot: 1, ink, key: {} };
  const last = { ...first, ink: fade(ink, 0.25), slot: maskRows - 1, key: {} };
  const compact = draw((batch) => batch.fills([first, last]));
  assert.equal(compact.fill?.colors.length, maskRows * 4);
  assert.equal(compact.instances.byteLength, 4 * 28);
  assert.equal(compact.instances[2 * triangleFloats + 6], maskRows - 1);
  const ordinary = draw((batch) => {
    for (const run of [first, last]) batch.triangles(contours[0], run.ink, run.slot);
  });
  assert.deepEqual(compact.bounds, ordinary.bounds);
  assert.deepEqual(
    compact.instances,
    ordinary.instances.filter((_, i) => i % instanceFloats < 7),
  );
  const fresh = new DrawingBatch(palette, undefined, compact);
  fresh.fills([{ ...first, slot: 2 }, last]);
  assert.equal(fresh.finish().instances[6], 2, 'Hidden zones retain their ordinal slots.');
  const foreign = new DrawingBatch(palette, undefined, compact);
  foreign.fills([{ ...first, key: undefined }, last]);
  assert.notEqual(foreign.finish().instances, compact.instances);
  const oversized = { ...last, slot: maskRows };
  const general = draw((batch) => batch.fills([first, oversized]));
  assert.equal(general.fill, undefined);
  assert.equal(general.instances.length, 4 * instanceFloats);
  assert.equal(general.instances[2 * instanceFloats + 6], maskRows);
  assert.equal(draw((batch) => batch.fills([oversized])).fill?.uniform, true);
  assert.throws(() => draw((batch) => batch.fills([last, first])), /slot/);
  assert.throws(() => draw((batch) => batch.fills([{ ...first, ink: fade(ink, NaN) }])), /color/);
  assert.throws(() => fresh.triangles(contours[0], ink), /own drawing plane/);
});

test('label uploads cover only new cells at every mip level and span wrapped rows', (t) => {
  const context = {
    fillText() {},
    measureText: () => ({
      width: 32,
      actualBoundingBoxLeft: 16,
      actualBoundingBoxRight: 16,
      actualBoundingBoxAscent: 16,
      actualBoundingBoxDescent: 4,
      fontBoundingBoxAscent: 16,
      fontBoundingBoxDescent: 4,
    }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(123),
    }),
  };
  withGlobals(t, {
    getComputedStyle: () => ({ fontWeight: '400', fontFamily: 'sans-serif' }),
    OffscreenCanvas: class {
      getContext = () => context;
    },
  });
  const atlas = createLabelAtlas({ querySelector: () => ({}) } as unknown as SVGSVGElement);
  const check = (left: number, top: number, width: number, height = labelHeight) => {
    let levels = 0;
    atlas.upload((level, x, y, w, h, pixels) => {
      assert.equal(level, levels++);
      assert.deepEqual(
        [x, y, w, h],
        [left, top, width, height].map((n) => n >> level),
      );
      assert.equal(pixels.length, w * h);
      assert.equal(pixels.at(-1), 123);
    });
    assert.equal(levels, atlasLevels);
  };
  const width = atlas.lookup('R0')!.halfWidth * 2;
  check(0, 0, width);
  atlas.lookup('R0');
  atlas.upload(() => assert.fail('cached lettering must not be uploaded again'));
  atlas.lookup('R1');
  check(width, 0, width);
  for (let i = 2; i <= atlasWidth / width; i++) atlas.lookup(`R${i}`);
  check(0, 0, atlasWidth, labelHeight * 2);
  atlas.caption('R0');
  check(width, labelHeight, width);
});

const backFootprint = (graphics: BoardLine[]): Footprint => ({
  id: 'part',
  libraryId: 'Example:Back',
  reference: 'U1',
  symbolId: null,
  side: 'back',
  rotation: 90,
  x: 10,
  y: 15,
  pads: [],
  graphics,
});

test('footprint and board artwork respects layer visibility, rotation, motion, and unsupported vector shapes', () => {
  const line: BoardLine = {
    id: 'silk',
    layer: 'B.SilkS',
    width: 0.2,
    start: { x: 2, y: 1 },
    end: { x: 4, y: 1 },
  };
  const edge: BoardLine = { ...line, id: 'edge', layer: 'Edge.Cuts', width: 0.01 };
  const part = backFootprint([
    line,
    { ...line, id: 'dashed', stroke: 'dash' },
    { ...line, id: 'circle', kind: 'circle' },
  ]);
  const board = createEmptyPCB();
  board.footprints = [part];
  const original = structuredClone(board);
  const display = defaultPCBDisplay();
  const { graphics } = layoutFootprintLayerPasses(board, display, ['B.SilkS', 'Edge.Cuts']);
  const planes = artworkPlanes(graphics, [edge], display, new Set(['part']));
  const { instances, origin } = draw(planes.get('art-B.SilkS'));
  assert.deepEqual(origin, { x: 11, y: 13 });
  assert.equal(instances.length, instanceFloats * 2);
  assert.equal(instances[5], -1);
  assert.equal(instances[8], 1);
  assert.equal(instances[instanceFloats + 6], 2);
  assert.ok(Math.abs(draw(planes.get('art-Edge.Cuts')).instances[3] - 0.025) < 1e-8);
  assert.equal(acceleratedGraphic({ ...line, kind: 'curve' }), false);
  assert.equal(acceleratedGraphic({ ...line, layer: 'F.Cu' }), false);
  assert.equal(acceleratedGraphic({ ...line, kind: 'arc', fill: true }), false);
  assert.equal(drawingArcFits(400, 0.2), true);
  assert.equal(drawingArcFits(400, 0.001), false);
  assert.equal(acceleratedGraphic({ ...line, kind: 'arc', mid: { x: 3, y: 1.000001 } }), false);
  const stationary = stationaryFootprintPasses(graphics, new Set(['part']));
  const motion = artworkPlanes(stationary, [edge], display, new Set());
  assert.deepEqual([...motion.keys()], ['art-Edge.Cuts']);
  display['Edge.Cuts'] = false;
  assert.equal(artworkPlanes([], [edge], display, new Set()).size, 0);
  assert.deepEqual(board, original);
});

test('solid and compact hollow rectangles use one projected box with the correct stroke', () => {
  const [start, adjacent, opposite, end] = rect(7, 5, -6, -4);
  const graphic: BoardLine = {
    id: 'frame',
    kind: 'polygon',
    layer: 'B.SilkS',
    start,
    points: [adjacent, opposite],
    end,
    width: 0.25,
    roundedRectRadius: 0.5,
    fill: true,
  };
  const footprint = backFootprint([graphic]);
  const display = defaultPCBDisplay();
  const pass = { id: footprint.id, footprint, layer: graphic.layer };
  const placed = draw(artworkPlanes([pass], [], display, new Set()).get('art-B.SilkS'));
  assert.deepEqual(placed.origin, { x: 13, y: 11 });
  assert.equal(placed.instances.length, instanceFloats);
  assert.equal(placed.verticesPerInstance, 4);
  assert.deepEqual([...placed.instances.slice(2, 4)], [3.125, 2.125]);
  assert.ok(Math.abs(placed.instances[4]) < 1e-8);
  assert.deepEqual([...placed.instances.slice(5, 8)], [-1, 0.625, 0]);
  const edge = (g: BoardLine) =>
    draw(
      artworkPlanes([], [{ ...g, layer: 'Edge.Cuts' }], display, new Set()).get('art-Edge.Cuts'),
    );
  const plain = { ...graphic, width: 0.01, roundedRectRadius: undefined };
  const filled = edge(plain);
  assert.equal(filled.instances.length, instanceFloats);
  assert.equal(filled.instances[6], Math.fround(0.025));
  assert.deepEqual(edge({ ...graphic, width: 0, nativeNoStroke: true }).bounds, {
    x: 1,
    y: 1,
    width: 6,
    height: 4,
  });
  assert.equal(edge({ ...plain, fill: false }).instances.length, 4 * instanceFloats);
  assert.equal(
    edge({ ...plain, points: [{ ...adjacent, y: 4 }, opposite] }).instances.length,
    6 * instanceFloats,
  );
  const frame = { ...graphic, fill: false };
  assert.ok(acceleratedGraphic(frame));
  const outline = draw(
    artworkPlanes([{ ...pass, footprint: backFootprint([frame]) }], [], display, new Set()).get(
      'art-B.SilkS',
    ),
  );
  assert.deepEqual(outline.origin, placed.origin);
  assert.equal(outline.instances.length, instanceFloats);
  assert.deepEqual([...outline.instances.slice(2, 4)], [3, 2]);
  assert.deepEqual([...outline.instances.slice(5, 8)], [-1, 0.5, 0.125]);
  assert.deepEqual(outline.bounds, placed.bounds);
  const square = edge({ ...frame, roundedRectRadius: undefined });
  assert.equal(square.instances.length, instanceFloats);
  assert.deepEqual([...square.instances.slice(6, 8)], [0, 0.125]);
  assert.equal(acceleratedGraphic({ ...frame, width: 0.01 }), false);
  assert.equal(acceleratedGraphic({ ...frame, nativeNoStroke: true }), false);
  assert.equal(acceleratedGraphic({ ...frame, points: [{ ...adjacent, y: 4 }, opposite] }), false);
  const long = [
    { ...adjacent, x: -12 },
    { ...opposite, x: -12 },
  ];
  assert.equal(acceleratedGraphic({ ...frame, points: long }), false);
  assert.equal(
    edge({ ...frame, points: long, roundedRectRadius: undefined }).instances.length,
    4 * instanceFloats,
  );
  assert.equal(acceleratedGraphic({ ...graphic, stroke: 'dash' }), false);
  assert.equal(acceleratedGraphic({ ...graphic, layer: 'F.Cu' }), false);
});

test('the native symbol palette, rotation and mirror project to drawing bytes without mutating the sheet', () => {
  const doc = emptyCircuit();
  const part = createPart(doc, 'L', 12, 42);
  part.rotation = 90;
  part.mirror = 'x';
  doc.parts.push(part);
  const copy = structuredClone(doc);
  const library = doc.libraries[part.libId];
  const artwork = symbolArtwork(library, part.unit);
  const { instances } = draw((batch) => paintSymbol(batch, part, library, artwork, false, 0.25));
  assert.ok(instances.length > 0);
  const tags = [];
  for (let i = 0; i < instances.length; i += instanceFloats) {
    tags.push(instances[i + 7]);
    assert.equal(instances[i + 11], 0.25);
  }
  assert.ok(tags.includes(-3));
  assert.ok(tags.includes(0));
  assert.deepEqual(doc, copy);
});
