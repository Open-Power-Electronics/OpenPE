import type { Point } from '@/lib/circuit';
import { layoutGridMetrics } from '@/lib/drawing-grid';
import { layoutWheelScale } from '@/lib/drawing-viewport';
import type { DrawingBatch } from './batch';
import type { LabelBand, LabelBounds } from './labels';

/** Private display coordinates in mm, never inputs to picking, editing or Save.
 * One instance packs three vec4s in paint order. A round box also represents
 * a disk, ring or a round-ended segment.
 * Negative stroke codes select triangles, the grid, arcs, labels and zone dashes. */
export const instanceFloats = 12;
export const triangleFloats = 7;
export const maskRows = 128;
export const zoneOutlineWidth = 0.08;
export const zoneDashLength = 0.5;
const zoneGap = 0.35;
export const zoneDashPeriod = zoneDashLength + zoneGap;
export const zoneDashArray = `${zoneDashLength} ${zoneGap}`;
const framePixelBudget = 24_000_000;
export type Ink = readonly [number, number, number, number];
export type Palette = (css: string) => Ink;
export type PlanePaint = (batch: DrawingBatch) => void;
export type DrawingMask = (origin: Point) => Float32Array<ArrayBuffer>;
export type PlanePass = PlanePaint | { paint: PlanePaint; mask: DrawingMask };

export const fade = (color: Ink, alpha: number): Ink =>
  alpha === 1 ? color : [color[0], color[1], color[2], color[3] * alpha];

/** Computing distance to the centreline subtracts two numbers of order radius.
 * Keep at least ten bits of stroke precision after the float32 subtraction.
 * Very shallow arcs outside this bound retain the original SVG path. */
export const drawingArcFits = (radius: number, width: number) =>
  radius > 0 && width > 0 && radius * 2 ** -23 <= width / 1024;

export type DrawingData = {
  instances: Float32Array<ArrayBuffer>;
  fill?: {
    colors: Float32Array<ArrayBuffer>;
    uniform: boolean;
    sources?: (object | undefined)[];
  };
  verticesPerInstance: 3 | 4;
  origin: Point;
  grid?: { spacing: number; layout: boolean };
  bounds?: CameraFrame & { regions?: Float64Array; regionSize?: number };
  labels: number;
  labelBands: LabelBand[];
  labelBounds?: Map<string, LabelBounds>;
};

export type CameraFrame = { x: number; y: number; width: number; height: number };
type SurfaceSize = { width: number; height: number };
export type DrawingViewport = {
  view: CameraFrame;
  css: SurfaceSize;
  pixels: SurfaceSize;
  scaleX: number;
  scaleY: number;
};

// A whole CSS pixel can be a fractional device pixel. Align the leading
// margin and the full bitmap independently so every crop keeps the same
// sample spacing. Only spend rounding error on unused trailing margin.
function rasterAxis(extent: number, margin: number, ratio: number) {
  const padding = Math.floor(Math.min(112, extent * margin));
  const span = extent + 2 * padding;
  const pixels = Math.max(1, Math.floor(span * ratio));
  const inset = Math.floor(padding * ratio);
  if (!inset) return { offset: padding, css: span, pixels };
  return { offset: inset / ratio, css: pixels / ratio, pixels };
}

/** Leave a small margin around the visible view when there is headroom at the
 * requested density. The SVG camera can translate all passes together without
 * changing any DOM attributes or submitting another frame inside that margin.
 * A committed scale change always draws the exact grid and geometry. */
export function drawingViewport(
  view: CameraFrame,
  size: SurfaceSize,
  dpr: number,
  limit: number,
  planes: number,
  previous?: DrawingViewport,
  parked = 0,
): DrawingViewport {
  // At native density reserve the same margin with or without the zoom
  // passes, so the first wheel step can reuse covered layers. If even an
  // unpadded frame would lose density, give idle pixels to the visible ink.
  const share = size.width * size.height * dpr * dpr * planes <= framePixelBudget;
  const budget = share
    ? framePixelBudget / Math.max(1, planes)
    : (framePixelBudget - parked) / Math.max(1, planes - parked);
  const density = Math.min(
    limit / Math.max(size.width, size.height),
    Math.sqrt(budget / (size.width * size.height)),
  );
  const ratio = Math.min(dpr, density);
  const margin = Math.min(0.16, (density / ratio - 1) / 2);
  const x = rasterAxis(size.width, margin, ratio);
  const y = rasterAxis(size.height, margin, ratio);
  const css = { width: x.css, height: y.css };
  const pixels = { width: x.pixels, height: y.pixels };
  const scaleX = view.width / size.width;
  const scaleY = view.height / size.height;
  if (
    previous &&
    previous.scaleX === scaleX &&
    previous.scaleY === scaleY &&
    previous.css.width === css.width &&
    previous.css.height === css.height &&
    previous.pixels.width === pixels.width &&
    previous.pixels.height === pixels.height &&
    view.x >= previous.view.x &&
    view.y >= previous.view.y &&
    view.x + view.width <= previous.view.x + previous.view.width &&
    view.y + view.height <= previous.view.y + previous.view.height
  )
    return previous;
  return {
    view: {
      x: view.x - x.offset * scaleX,
      y: view.y - y.offset * scaleY,
      width: view.width + (css.width - size.width) * scaleX,
      height: view.height + (css.height - size.height) * scaleY,
    },
    css,
    pixels,
    scaleX,
    scaleY,
  };
}

/** Keep the same physical sample lattice as the grid. Boundaries snap outwards
 * in blocks to avoid reallocating a surface for each pixel of a small edit.
 * The extra two pixels include the shader fringe and bilinear sampling.
 * A completely clipped plane needs no colour attachment or draw this frame. */
export function planeViewport(
  viewport: DrawingViewport,
  bounds: DrawingData['bounds'],
  activeCanvas?: SurfaceSize,
): DrawingViewport | undefined {
  if (!bounds) return viewport;
  const { view, pixels, css } = viewport;
  const dx = view.width / pixels.width;
  const dy = view.height / pixels.height;
  const padding = samplingFringe(dx, dy);
  // A board outline can surround the viewport while every edge is
  // outside it. Check the same sampling fringe as the ordinary crop.
  const { regions } = bounds;
  if (regions) {
    const x0 = view.x - padding;
    const y0 = view.y - padding;
    const x1 = view.x + view.width + padding;
    const y1 = view.y + view.height + padding;
    let i = 0;
    for (; i < regions.length; i += 4) {
      if (regions[i] <= x1 && regions[i + 1] <= y1 && regions[i + 2] >= x0 && regions[i + 3] >= y0)
        break;
    }
    if (i === regions.length) return;
  }
  const left = Math.max(0, Math.floor((bounds.x - padding - view.x) / (32 * dx)) * 32);
  const top = Math.max(0, Math.floor((bounds.y - padding - view.y) / (32 * dy)) * 32);
  const right = Math.min(
    pixels.width,
    Math.ceil((bounds.x + bounds.width + padding - view.x) / (32 * dx)) * 32,
  );
  const bottom = Math.min(
    pixels.height,
    Math.ceil((bounds.y + bounds.height + padding - view.y) / (32 * dy)) * 32,
  );
  if (right <= left || bottom <= top) return;
  // During navigation keep an existing attachment if the crop fits. When it
  // grows, reserve room for the next refresh without exceeding this plane's
  // pixel budget. Integer offsets preserve the original sampling lattice.
  const fit = (needed: number, current: number | undefined, limit: number) =>
    current === undefined
      ? needed
      : Math.min(limit, needed <= current ? current : Math.ceil((needed * zoomSpan) / 32) * 32);
  const width = fit(right - left, activeCanvas?.width, pixels.width);
  const height = fit(bottom - top, activeCanvas?.height, pixels.height);
  if (width === pixels.width && height === pixels.height) return viewport;
  const x = Math.min(left, pixels.width - width);
  const y = Math.min(top, pixels.height - height);
  const cssWidth = (width * css.width) / pixels.width;
  const cssHeight = (height * css.height) / pixels.height;
  return {
    view: { x: view.x + x * dx, y: view.y + y * dy, width: width * dx, height: height * dy },
    css: { width: cssWidth, height: cssHeight },
    pixels: { width, height },
    scaleX: (width * dx) / cssWidth,
    scaleY: (height * dy) / cssHeight,
  };
}

const zoomSpan = layoutWheelScale ** 2;
// Matrix rounding can move an inferred wheel anchor by a fraction of a
// pixel. Paint the extra edge instead of accepting any uncovered pixels.
const zoomFringe = 1 / 8192;
const zoomCover = zoomSpan * (1 + 2 * zoomFringe);

/** At the pixel limit a growing crop can reach both viewport edges in one
 * step. Keep an existing texture only if even the largest subsequent zoom
 * will still sample at least two thirds of the requested density per axis. */
export function zoomCanvasPixels(requested: SurfaceSize, current: SurfaceSize) {
  const fits = (size: number, target: number) => size <= target && size * 1.5 >= target * zoomCover;
  return fits(current.width, requested.width) && fits(current.height, requested.height)
    ? current
    : requested;
}

function expandedViewport(next: DrawingViewport, factor: number, x: number, y: number, fringe = 0) {
  const { view } = next;
  const span = factor * (1 + 2 * fringe);
  const border = factor * fringe;
  return {
    ...next,
    view: {
      x: view.x - view.width * (x * (factor - 1) + border),
      y: view.y - view.height * (y * (factor - 1) + border),
      width: view.width * span,
      height: view.height * span,
    },
    scaleX: next.scaleX * span,
    scaleY: next.scaleY * span,
  };
}

/** When the pixel budget leaves no margin, a pass that has to repaint
 * during a pan can cover one additional wheel step around the centre.
 * The grid, existing coverage and the final native pose stay exact. */
export function panViewport(next: DrawingViewport, visible: CameraFrame) {
  return next.view.width === visible.width && next.view.height === visible.height
    ? expandedViewport(next, layoutWheelScale, 0.5, 0.5)
    : next;
}

/** Zoom-in also paints a small fringe so re-entering the previous view
 * on a reversal can retain the layer that was drawn there. Zoom-out
 * covers two more steps about the same pointer without allocating more
 * pixels. Reuse always checks the actual view and scale. */
export function zoomViewport(previous: DrawingViewport | undefined, next: DrawingViewport) {
  if (!previous || !sameRasterSize(next, previous)) return next;
  if (next.scaleX < previous.scaleX && next.scaleY < previous.scaleY)
    return expandedViewport(next, 1, 0, 0, zoomFringe);
  if (next.scaleX <= previous.scaleX || next.scaleY <= previous.scaleY) return next;
  const { view } = next;
  const anchor = (start: number, length: number, before: number, oldLength: number) => {
    const fraction = length > oldLength ? (before - start) / (length - oldLength) : 0.5;
    return Math.min(1, Math.max(0, fraction));
  };
  return expandedViewport(
    next,
    zoomSpan,
    anchor(view.x, view.width, previous.view.x, previous.view.width),
    anchor(view.y, view.height, previous.view.y, previous.view.height),
    zoomFringe,
  );
}

export function samplingFringe(dx: number, dy: number) {
  return 2 * Math.max(dx, dy);
}

export function sameRasterSize(a: DrawingViewport, b: DrawingViewport) {
  return (
    a.pixels.width === b.pixels.width &&
    a.pixels.height === b.pixels.height &&
    a.css.width === b.css.width &&
    a.css.height === b.css.height
  );
}

/** A translated viewport can expose blank margins without exposing new ink.
 * Work in board units on the retained pixel lattice, including the same
 * two-pixel fringe used when the layer was cropped. */
export function coversTransientPan(
  retained: DrawingViewport,
  next: DrawingViewport,
  visible: CameraFrame,
  bounds: CameraFrame | undefined,
) {
  if (
    !bounds ||
    retained.scaleX !== next.scaleX ||
    retained.scaleY !== next.scaleY ||
    !sameRasterSize(retained, next)
  )
    return false;
  const { view, pixels } = retained;
  const fringe = samplingFringe(view.width / pixels.width, view.height / pixels.height);
  const x = Math.max(visible.x, bounds.x - fringe);
  const y = Math.max(visible.y, bounds.y - fringe);
  const right = Math.min(visible.x + visible.width, bounds.x + bounds.width + fringe);
  const bottom = Math.min(visible.y + visible.height, bounds.y + bounds.height + fringe);
  return (
    x < right &&
    y < bottom &&
    x >= view.x &&
    y >= view.y &&
    right <= view.x + view.width &&
    bottom <= view.y + view.height
  );
}

/** When entering zoom, the resting geometry can be denser than its
 * temporary pixel allowance. Reserve a full attachment for each new draw
 * and keep the smallest eligible crops first. Refresh half of those that
 * remain on the second step. Normal coverage expires on the third. */
export function retainZoomCanvases(
  candidates: readonly SurfaceSize[],
  pixels: SurfaceSize,
  passes: number,
  secondStep: boolean,
) {
  const area = (canvas: SurfaceSize) => canvas.width * canvas.height;
  const full = area(pixels);
  let total = passes * full;
  const limit = secondStep ? Math.ceil(candidates.length / 2) : candidates.length;
  const held = new Set<SurfaceSize>();
  for (const canvas of [...candidates].sort((a, b) => area(a) - area(b))) {
    total += area(canvas) - full;
    if (total > framePixelBudget || held.size === limit) break;
    held.add(canvas);
  }
  return held;
}

/** Layout temporarily presents its native SVG through a root CSS transform.
 * The matching image can follow modest zooms while it still covers the entire
 * visible sheet. The camera's idle rebase, a pick, a resize or an edit ends
 * this reuse. The grid always keeps its exact scale-dependent dot spacing. */
export function coversTransientZoom(
  retained: DrawingViewport,
  next: DrawingViewport,
  visible: CameraFrame,
  allowDenser = false,
) {
  const sx = retained.scaleX / next.scaleX;
  const sy = retained.scaleY / next.scaleY;
  const bounds = retained.view;
  return (
    Math.min(sx, sy) >= 1 / zoomSpan - 1e-10 &&
    Math.max(sx, sy) <= zoomCover + 1e-10 &&
    (sameRasterSize(retained, next) ||
      (allowDenser &&
        retained.css.width === next.css.width &&
        retained.css.height === next.css.height &&
        retained.pixels.width >= next.pixels.width &&
        retained.pixels.height >= next.pixels.height)) &&
    visible.x >= bounds.x &&
    visible.y >= bounds.y &&
    visible.x + visible.width <= bounds.x + bounds.width &&
    visible.y + visible.height <= bounds.y + bounds.height
  );
}

/** One uniform block, matching the physical framebuffer and logical viewport. */
export function drawingCamera(
  view: CameraFrame,
  origin: Point,
  width: number,
  height: number,
  cssWidth: number,
  grid?: DrawingData['grid'],
) {
  const scale = view.width / cssWidth;
  const metrics =
    grid &&
    (grid.layout
      ? layoutGridMetrics(grid.spacing, scale)
      : { spacing: grid.spacing, radius: Math.min(0.14, grid.spacing * 0.08) });
  // Reduce the grid phase in double precision before narrowing to floats.
  return new Float32Array([
    metrics ? view.x % metrics.spacing : view.x - origin.x,
    metrics ? view.y % metrics.spacing : view.y - origin.y,
    view.width,
    view.height,
    view.width / width,
    view.height / height,
    metrics?.spacing ?? scale,
    metrics?.radius ?? 0,
  ]);
}

/** Skip unchanged rows, including long retained pours before a dragged track. */
export function changedRange(previous: Float32Array | undefined, current: Float32Array) {
  if (previous === current) return { start: current.length, end: current.length };
  let start = 0,
    end = current.length;
  if (previous) {
    while (start < end && previous[start] === current[start]) start++;
    while (end > start && previous[end - 1] === current[end - 1]) end--;
  }
  return { start, end };
}
