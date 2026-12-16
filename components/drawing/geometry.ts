import { Earcut } from 'three/src/extras/Earcut.js';
import type { Point } from '@/lib/circuit';
import { layoutGridMetrics } from '@/lib/drawing-grid';
import { layoutWheelScale } from '@/lib/drawing-viewport';
import {
  labelEm,
  labelHalfHeight,
  labelInset,
  type LabelBand,
  type LabelBounds,
  type LabelCell,
} from './labels';

/** Private display coordinates in mm, never inputs to picking, editing or Save.
 * One instance packs three vec4s in paint order. A round box also represents
 * a disk, ring or a round-ended segment.
 * Negative stroke codes select triangles, the procedural grid, arcs and labels. */
export const instanceFloats = 12;
export const maskRows = 128;
const maxInstances = 1_000_000;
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
  origin: Point;
  grid?: { spacing: number; layout: boolean };
  bounds?: CameraFrame & { regions?: Float64Array };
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

function samplingFringe(dx: number, dy: number) {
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

/** Coordinates are relative to the first primitive to keep boards with a large
 * offset precise. Panning only updates the camera, never the instance buffer. */
export class DrawingBatch {
  private values = new Float32Array(128 * instanceFloats);
  private length = 0;
  private origin?: Point;
  private dots?: DrawingData['grid'];
  private lettering: {
    center: Point;
    size: number;
    radians: number;
    cell: LabelCell;
    ink: Ink;
    band: number;
    padId: string;
  }[] = [];
  private nativeLabels = false;

  constructor(
    readonly color: Palette,
    private readonly lookup?: (text: string) => LabelCell | undefined,
  ) {}

  /** One native fallback decision per plane. A full atlas must never turn a
   * single missing string into an invisible pad number or net name. */
  label(
    padId: string,
    text: string,
    center: Point,
    size: number,
    radians: number,
    ink: Ink,
    band: number,
    mirror = false,
  ) {
    if (this.nativeLabels || !this.lookup) return;
    const cell = this.lookup(text);
    if (!cell || !(size > 0) || this.lettering.length >= maxInstances) {
      this.lettering = [];
      this.nativeLabels = true;
      return;
    }
    // Atlas cells have a positive centre and a padded left edge. Negating
    // the centre mirrors the sample without changing the physical bounds.
    const source = mirror ? { ...cell, x: -cell.x } : cell;
    this.lettering.push({ padId, center, size, radians, cell: source, ink, band });
  }

  private add(
    x: number,
    y: number,
    a: number,
    b: number,
    c: number,
    d: number,
    radius: number,
    stroke: number,
    ink: Ink,
  ) {
    const i = this.length;
    if (i >= maxInstances * instanceFloats) throw new RangeError('Drawing plane is too large.');
    if (i === this.values.length) {
      const next = new Float32Array(Math.min(i * 2, maxInstances * instanceFloats));
      next.set(this.values);
      this.values = next;
    }
    const data = this.values;
    data[i] = x;
    data[i + 1] = y;
    data[i + 2] = a;
    data[i + 3] = b;
    data[i + 4] = c;
    data[i + 5] = d;
    data[i + 6] = radius;
    data[i + 7] = stroke;
    data[i + 8] = ink[0];
    data[i + 9] = ink[1];
    data[i + 10] = ink[2];
    data[i + 11] = ink[3];
    this.length += instanceFloats;
  }

  grid(spacing: number, ink: Ink, layout: boolean) {
    if (!(spacing > 0) || !Number.isFinite(spacing)) throw new RangeError('Invalid grid.');
    this.dots = { spacing, layout };
    this.add(0, 0, spacing, 0, 0, 0, 0, -2, ink);
  }

  box(
    center: Point,
    width: number,
    height: number,
    radius: number,
    ink: Ink,
    radians = 0,
    lineWidth = 0,
  ) {
    if (width <= 0 || height <= 0) return;
    const origin = (this.origin ??= { x: center.x, y: center.y });
    this.add(
      center.x - origin.x,
      center.y - origin.y,
      width / 2,
      height / 2,
      Math.cos(radians),
      Math.sin(radians),
      Math.min(radius, width / 2, height / 2),
      lineWidth / 2,
      ink,
    );
  }

  disk(center: Point, radius: number, ink: Ink, lineWidth = 0) {
    this.box(center, radius * 2, radius * 2, radius, ink, 0, lineWidth);
  }

  /** Rotate the arc bisector onto local +X. The fragment shader then measures
   * distance to the finite sweep or its two round ends, without chord error. */
  arc(center: Point, radius: number, start: number, delta: number, width: number, ink: Ink) {
    if (radius <= 0 || width <= 0 || !delta) return;
    const origin = (this.origin ??= { x: center.x, y: center.y });
    const middle = start + delta / 2;
    this.add(
      center.x - origin.x,
      center.y - origin.y,
      radius,
      width / 2,
      Math.cos(middle),
      Math.sin(middle),
      Math.abs(delta) / 2,
      -3,
      ink,
    );
  }

  segment(a: Point, b: Point, width: number, ink: Ink, cap: 'round' | 'square' | 'butt' = 'round') {
    if (width <= 0) return;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length && cap === 'butt') return;
    const origin = (this.origin ??= { x: a.x, y: a.y });
    this.add(
      a.x - origin.x + dx / 2,
      a.y - origin.y + dy / 2,
      (length + (cap === 'butt' ? 0 : width)) / 2,
      width / 2,
      length ? dx / length : 1,
      length ? dy / length : 0,
      cap === 'round' ? width / 2 : 0,
      0,
      ink,
    );
  }

  path(
    points: readonly Point[],
    width: number,
    ink: Ink,
    dash?: readonly number[],
    cap: 'round' | 'butt' = 'round',
  ) {
    if (!(width > 0)) return;
    let index = 0;
    let remaining = dash?.[0] ?? 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (!dash?.length) {
        this.segment(a, b, width, ink, cap);
        continue;
      }
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const at = (u: number) => ({ x: a.x + dx * (u / length), y: a.y + dy * (u / length) });
      for (let offset = 0; offset < length;) {
        if (!(remaining > 0)) throw new RangeError('Invalid drawing dash.');
        const part = Math.min(remaining, length - offset);
        if (!(offset + part > offset)) throw new RangeError('Unresolvable drawing dash.');
        if (!(index % 2)) this.segment(at(offset), at(offset + part), width, ink, cap);
        offset += part;
        remaining -= part;
        if (remaining <= 1e-10) remaining = dash[(index = (index + 1) % dash.length)];
      }
    }
  }

  triangles(triangles: Float64Array, ink: Ink, maskSlot = 0) {
    if (!triangles.length) return;
    const origin = (this.origin ??= { x: triangles[0], y: triangles[1] });
    for (let i = 0; i < triangles.length; i += 6)
      this.add(
        triangles[i] - origin.x,
        triangles[i + 1] - origin.y,
        triangles[i + 2] - origin.x,
        triangles[i + 3] - origin.y,
        triangles[i + 4] - origin.x,
        triangles[i + 5] - origin.y,
        maskSlot,
        -1,
        ink,
      );
  }

  finish(): DrawingData {
    if (this.dots && this.length !== instanceFloats)
      throw new Error('The grid requires its own viewport.');
    // A caption-only plane has no body to establish the local origin.
    const origin = this.origin ?? this.lettering[0]?.center ?? { x: 0, y: 0 };
    const bodies = this.length;
    const labelBands: LabelBand[] = [];
    let labelBounds: Map<string, LabelBounds> | undefined;
    if (bodies / instanceFloats + this.lettering.length <= maxInstances) {
      // Pad lettering shares a single ink. Group it by size to keep one
      // contiguous draw range as the largest labels return to native text.
      this.lettering.sort((a, b) => a.band - b.band);
      for (const { padId, center, size, radians, cell, ink, band } of this.lettering) {
        const scale = size / labelEm;
        // Use the entire padded cell in both axes. The sum of half-extents
        // covers any rotation and leaves room for native font hinting.
        const margin = (cell.halfWidth + labelHalfHeight + labelInset) * scale;
        const bounds = (labelBounds ??= new Map<string, LabelBounds>());
        const box = bounds.get(padId);
        if (box) {
          box.left = Math.min(box.left, center.x - margin);
          box.top = Math.min(box.top, center.y - margin);
          box.right = Math.max(box.right, center.x + margin);
          box.bottom = Math.max(box.bottom, center.y + margin);
        } else {
          bounds.set(padId, {
            left: center.x - margin,
            top: center.y - margin,
            right: center.x + margin,
            bottom: center.y + margin,
          });
        }
        const previous = labelBands.at(-1);
        if (previous?.index === band) {
          previous.count++;
          previous.scale = Math.max(previous.scale, scale);
        } else labelBands.push({ index: band, count: 1, scale });
        this.add(
          center.x - origin.x,
          center.y - origin.y,
          Math.cos(radians) * scale,
          Math.sin(radians) * scale,
          cell.x,
          cell.y,
          cell.halfWidth - labelInset,
          -4,
          ink,
        );
      }
    }
    const instances = this.values.subarray(0, this.length);
    const labels = (this.length - bodies) / instanceFloats;
    this.length = bodies;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    // Keep individual extents for small geometry passes only. Limit both
    // the per-frame scan and storage (16 KiB). Larger or labelled passes
    // still use the union of all their packed primitives.
    const count = instances.length / instanceFloats;
    const regions = !labels && count > 1 && count <= 512 ? new Float64Array(count * 4) : undefined;
    // Measure the packed float32 primitives consumed by both shaders, including
    // square caps, rotations, outline thickness and the round ends of arcs.
    for (let i = 0; i < instances.length; i += instanceFloats) {
      for (let j = i; j < i + instanceFloats; j++)
        if (!Number.isFinite(instances[j])) throw new RangeError('Non-finite drawing geometry.');
      const x = instances[i],
        y = instances[i + 1],
        a = instances[i + 2],
        b = instances[i + 3];
      const c = instances[i + 4],
        d = instances[i + 5],
        stroke = instances[i + 7];
      let minX: number, minY: number, maxX: number, maxY: number;
      if (stroke === -1) {
        minX = Math.min(x, a, c);
        minY = Math.min(y, b, d);
        maxX = Math.max(x, a, c);
        maxY = Math.max(y, b, d);
      } else {
        const halfWidth = instances[i + 6];
        const rx =
          stroke === -4
            ? Math.abs(a) * halfWidth + Math.abs(b) * labelHalfHeight
            : stroke === -3
              ? a + b
              : Math.abs(c) * a + Math.abs(d) * b + stroke;
        const ry =
          stroke === -4
            ? Math.abs(b) * halfWidth + Math.abs(a) * labelHalfHeight
            : stroke === -3
              ? a + b
              : Math.abs(d) * a + Math.abs(c) * b + stroke;
        minX = x - rx;
        minY = y - ry;
        maxX = x + rx;
        maxY = y + ry;
      }
      left = Math.min(left, minX);
      top = Math.min(top, minY);
      right = Math.max(right, maxX);
      bottom = Math.max(bottom, maxY);
      if (regions) {
        const j = (i / instanceFloats) * 4;
        regions[j] = minX + origin.x;
        regions[j + 1] = minY + origin.y;
        regions[j + 2] = maxX + origin.x;
        regions[j + 3] = maxY + origin.y;
      }
    }
    const bounds: DrawingData['bounds'] =
      this.dots || !instances.length
        ? undefined
        : { x: origin.x + left, y: origin.y + top, width: right - left, height: bottom - top };
    if (bounds && regions) bounds.regions = regions;
    return { instances, origin, grid: this.dots, bounds, labels, labelBands, labelBounds };
  }
}

/** Only simple display polygons with explicit holes enter this adapter. Invalid
 * tessellation leaves the complete vector plane in place, including its holes. */
export function triangulateDrawing(outer: readonly Point[], holes: readonly Point[][] = []) {
  const vertices: number[] = [];
  const offsets: number[] = [];
  let area = 0;
  for (const points of [outer, ...holes]) {
    if (points.length < 3) throw new Error('Incomplete contour.');
    if (vertices.length) offsets.push(vertices.length / 2);
    let sum = 0;
    const first = points[0];
    for (let index = 0; index < points.length; index++) {
      const { x, y } = points[index];
      const next = points[(index + 1) % points.length];
      vertices.push(x, y);
      sum += (x - first.x) * (next.y - first.y) - (y - first.y) * (next.x - first.x);
    }
    area += (offsets.length ? -1 : 1) * Math.abs(sum);
  }
  const indices = Earcut.triangulate(vertices, offsets);
  const triangles = new Float64Array(indices.length * 2);
  let covered = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2,
      b = indices[i + 1] * 2,
      c = indices[i + 2] * 2;
    const x = vertices[a],
      y = vertices[a + 1];
    covered += Math.abs(
      (vertices[b] - x) * (vertices[c + 1] - y) - (vertices[c] - x) * (vertices[b + 1] - y),
    );
    triangles[2 * i] = x;
    triangles[2 * i + 1] = y;
    triangles[2 * i + 2] = vertices[b];
    triangles[2 * i + 3] = vertices[b + 1];
    triangles[2 * i + 4] = vertices[c];
    triangles[2 * i + 5] = vertices[c + 1];
  }
  if (!(area > 0) || Math.abs(covered - area) > 1e-8 * area)
    throw new Error('Drawing triangulation changed the filled area.');
  return triangles;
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
  let start = 0,
    end = current.length;
  if (previous) {
    while (start < end && previous[start] === current[start]) start++;
    while (end > start && previous[end - 1] === current[end - 1]) end--;
  }
  return { start, end };
}
