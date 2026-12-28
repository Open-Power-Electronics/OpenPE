import { displayTriangleIndices } from './triangulation';
import type { Point } from '@/lib/circuit';
import {
  instanceFloats,
  maskRows,
  triangleFloats,
  zoneDashLength,
  zoneDashPeriod,
  zoneOutlineWidth,
  type DrawingData,
  type Ink,
  type Palette,
} from './geometry';
import {
  labelEm,
  labelHalfHeight,
  labelInset,
  type LabelBand,
  type LabelBounds,
  type LabelCell,
} from './labels';

const maxInstances = 1_000_000;
const empty = new Float32Array(0);

type FillRun = { contours: Float64Array[]; ink: Ink; slot: number; key?: object };

/** Coordinates are relative to the first primitive to keep boards with a large
 * offset precise. Panning only updates the camera, never the instance buffer. */
export class DrawingBatch {
  private values = empty;
  private length = 0;
  private outlineBudget = 65_536;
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
  private fill?: DrawingData['fill'];

  constructor(
    readonly color: Palette,
    private readonly lookup?: (text: string) => LabelCell | undefined,
    private readonly previous?: DrawingData,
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

  // A track, contour or label run already knows its size. Grow once for the run
  // instead of repeatedly copying the packed prefix as each instance arrives.
  reserve(count: number) {
    if (this.fill) throw new RangeError('Copper fills require their own drawing plane.');
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid drawing count.');
    const needed = this.length + count * instanceFloats;
    if (needed <= this.values.length) return;
    const limit = maxInstances * instanceFloats;
    if (needed > limit) throw new RangeError('Drawing plane is too large.');
    const capacity = Math.max(needed, this.values.length * 2);
    const next = new Float32Array(Math.min(capacity, limit));
    next.set(this.values);
    this.values = next;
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
    if (i === this.values.length) this.reserve(i ? 1 : 64);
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
    this.reserve(1);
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

  segment(a: Point, b: Point, width: number, ink: Ink, cap: 'round' | 'square' = 'round') {
    if (width <= 0) return;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const origin = (this.origin ??= { x: a.x, y: a.y });
    this.add(
      a.x - origin.x + dx / 2,
      a.y - origin.y + dy / 2,
      (length + width) / 2,
      width / 2,
      length ? dx / length : 1,
      length ? dy / length : 0,
      cap === 'round' ? width / 2 : 0,
      0,
      ink,
    );
  }

  /** One local strip per straight zone edge. Carry phase around corners in
   * double precision and break long strips only in a gap, keeping the shader's
   * float32 distances below 256 dash periods. Each SVG subpath starts at zero. */
  zoneOutline(points: readonly Point[], ink: Ink, closed = false) {
    if (points.length < 2) return;
    const gap = zoneDashPeriod - zoneDashLength;
    let phase = 0;
    const end = closed ? points.length : points.length - 1;
    for (let i = 0; i < end; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      this.outlineBudget -= 1 + Math.ceil(length / zoneDashPeriod);
      if (!(this.outlineBudget >= 0)) throw new RangeError('Excessive outline dashes.');
      if (!length) continue;

      // Remove unpainted ends. An edge entirely inside a gap emits nothing.
      let start = phase < zoneDashLength ? 0 : zoneDashPeriod - phase;
      let first = start ? 0 : phase;
      phase = (phase + length) % zoneDashPeriod;
      if (phase < 1e-10 || zoneDashPeriod - phase < 1e-10) phase = 0;
      const stop = length - (phase ? Math.max(0, phase - zoneDashLength) : gap);
      if (stop - start <= 1e-10) continue;
      const origin = (this.origin ??= { x: a.x, y: a.y });
      const ux = dx / length,
        uy = dy / length;
      while (stop - start > 1e-10) {
        const next = start + 256 * zoneDashPeriod - first;
        const span = Math.min(stop, next - gap) - start;
        const middle = start + span / 2;
        const dashed = first + span > zoneDashLength + 1e-10;
        this.add(
          a.x - origin.x + ux * middle,
          a.y - origin.y + uy * middle,
          span / 2,
          zoneOutlineWidth / 2,
          ux,
          uy,
          dashed ? first : 0,
          dashed ? -5 : 0,
          ink,
        );
        start = next;
        first = 0;
      }
    }
  }

  path(points: readonly Point[], width: number, ink: Ink, dash?: readonly number[]) {
    if (!(width > 0)) return;
    let index = 0;
    let remaining = dash?.[0] ?? 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (!dash?.length) {
        this.segment(a, b, width, ink);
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
        if (!(index % 2)) this.segment(at(offset), at(offset + part), width, ink);
        offset += part;
        remaining -= part;
        if (remaining <= 1e-10) remaining = dash[(index = (index + 1) % dash.length)];
      }
    }
  }

  polygon(points: readonly Point[], ink: Ink) {
    this.triangles(triangulateDrawing(points), ink);
  }

  /** One exclusive copper pass. Slots are one-based in native layer order,
   * including gaps for hidden zones. Only private display keys can reuse a mesh. */
  fills(runs: readonly FillRun[]) {
    let count = 0;
    let last = 0;
    for (const { slot, contours } of runs) {
      if (!Number.isSafeInteger(slot) || slot <= last) throw new RangeError('Invalid fill slot.');
      last = slot;
      for (const triangles of contours) {
        if (triangles.length % 6) throw new RangeError('Incomplete drawing triangle.');
        count += triangles.length / 6;
      }
    }
    if (!count) return;
    if (this.length || this.lettering.length || count > maxInstances)
      throw new RangeError('Invalid drawing fill count.');
    const first = runs[0].ink;
    const uniform = runs.every(({ ink }) => ink.every((v, i) => v === first[i]));
    if (uniform || last < maskRows) {
      // Row zero is the plain fill. A masked draw addresses the same slot in
      // both tables. Oversized stacks cannot receive a GPU mask.
      const rows = last < maskRows ? last + 1 : 1;
      const colors = new Float32Array(4 * rows);
      colors.set(first);
      const sources =
        rows > 1 && runs.every((run) => run.key)
          ? new Array<object | undefined>(rows).fill(undefined)
          : undefined;
      if (rows > 1) {
        for (const { slot, ink, key } of runs) {
          colors.set(ink, 4 * slot);
          if (sources) sources[slot] = key;
        }
      }
      if (!colors.every(Number.isFinite)) throw new RangeError('Non-finite drawing color.');
      this.fill = { colors, uniform, sources };
      const saved = this.previous?.fill?.sources;
      if (
        this.previous?.instances.length === count * triangleFloats &&
        sources &&
        saved?.length === rows &&
        sources.every((key, slot) => key === saved[slot])
      ) {
        this.values = this.previous.instances;
        this.length = this.values.length;
        return;
      }
      this.values = new Float32Array(count * triangleFloats);
    } else this.reserve(count);
    for (const { contours, ink, slot } of runs)
      for (const triangles of contours) this.appendTriangles(triangles, ink, slot);
  }

  triangles(triangles: Float64Array, ink: Ink, maskSlot = 0) {
    if (!triangles.length) return;
    if (triangles.length % 6) throw new RangeError('Incomplete drawing triangle.');
    this.reserve(triangles.length / 6);
    this.appendTriangles(triangles, ink, maskSlot);
  }

  private appendTriangles(triangles: Float64Array, ink: Ink, maskSlot: number) {
    if (!triangles.length) return;
    const origin = (this.origin ??= { x: triangles[0], y: triangles[1] });
    const data = this.values;
    let at = this.length;
    for (let i = 0; i < triangles.length; i += 6) {
      data[at++] = triangles[i] - origin.x;
      data[at++] = triangles[i + 1] - origin.y;
      data[at++] = triangles[i + 2] - origin.x;
      data[at++] = triangles[i + 3] - origin.y;
      data[at++] = triangles[i + 4] - origin.x;
      data[at++] = triangles[i + 5] - origin.y;
      data[at++] = maskSlot;
      if (!this.fill) {
        data[at++] = -1;
        data[at++] = ink[0];
        data[at++] = ink[1];
        data[at++] = ink[2];
        data[at++] = ink[3];
      }
    }
    this.length = at;
  }

  finish(): DrawingData {
    if (this.fill && this.lettering.length)
      throw new RangeError('Copper fills require their own drawing plane.');
    if (this.fill && this.previous?.instances === this.values)
      return { ...this.previous, fill: this.fill };
    if (this.dots && this.length !== instanceFloats)
      throw new Error('The grid requires its own viewport.');
    // A caption-only plane has no body to establish the local origin.
    const origin = this.origin ?? this.lettering[0]?.center ?? { x: 0, y: 0 };
    const bodies = this.length;
    const labelBands: LabelBand[] = [];
    let labelBounds: Map<string, LabelBounds> | undefined;
    if (this.lettering.length && bodies / instanceFloats + this.lettering.length <= maxInstances) {
      this.reserve(this.lettering.length);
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
    // Keep individual extents for small passes. Large passes share one box
    // per consecutive group in paint order, at most 192 boxes (6 KiB).
    // Label bands draw variable prefixes and use the whole-pass bounds.
    const stride = this.fill ? triangleFloats : instanceFloats;
    const count = instances.length / stride;
    const regionSize = count <= 512 ? 1 : Math.max(32, Math.ceil(count / 192));
    const regions =
      !labels && count > 1 ? new Float64Array(Math.ceil(count / regionSize) * 4) : undefined;
    let region = -4;
    let nextRegion = 0;
    let verticesPerInstance: 3 | 4 = 3;
    // Measure the packed float32 primitives consumed by both shaders, including
    // square caps, rotations, outline thickness and the round ends of arcs.
    for (let i = 0; i < instances.length; i += stride) {
      for (let j = i; j < i + stride; j++)
        if (!Number.isFinite(instances[j])) throw new RangeError('Non-finite drawing geometry.');
      const x = instances[i],
        y = instances[i + 1],
        a = instances[i + 2],
        b = instances[i + 3];
      const c = instances[i + 4],
        d = instances[i + 5],
        stroke = this.fill ? -1 : instances[i + 7];
      let minX: number, minY: number, maxX: number, maxY: number;
      if (stroke === -1) {
        minX = Math.min(x, a, c);
        minY = Math.min(y, b, d);
        maxX = Math.max(x, a, c);
        maxY = Math.max(y, b, d);
      } else {
        verticesPerInstance = 4;
        const halfWidth = instances[i + 6];
        const expansion = Math.max(0, stroke);
        const rx =
          stroke === -4
            ? Math.abs(a) * halfWidth + Math.abs(b) * labelHalfHeight
            : stroke === -3
              ? a + b
              : Math.abs(c) * a + Math.abs(d) * b + expansion;
        const ry =
          stroke === -4
            ? Math.abs(b) * halfWidth + Math.abs(a) * labelHalfHeight
            : stroke === -3
              ? a + b
              : Math.abs(d) * a + Math.abs(c) * b + expansion;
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
        if (i === nextRegion) {
          region += 4;
          nextRegion += regionSize * stride;
          regions[region] = minX + origin.x;
          regions[region + 1] = minY + origin.y;
          regions[region + 2] = maxX + origin.x;
          regions[region + 3] = maxY + origin.y;
        } else {
          regions[region] = Math.min(regions[region], minX + origin.x);
          regions[region + 1] = Math.min(regions[region + 1], minY + origin.y);
          regions[region + 2] = Math.max(regions[region + 2], maxX + origin.x);
          regions[region + 3] = Math.max(regions[region + 3], maxY + origin.y);
        }
      }
    }
    const bounds: DrawingData['bounds'] =
      this.dots || !instances.length
        ? undefined
        : { x: origin.x + left, y: origin.y + top, width: right - left, height: bottom - top };
    if (bounds && regions) {
      bounds.regions = regions;
      if (regionSize > 1) bounds.regionSize = regionSize;
    }
    return {
      instances,
      fill: this.fill,
      verticesPerInstance,
      origin,
      grid: this.dots,
      bounds,
      labels,
      labelBands,
      labelBounds,
    };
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
  const indices = displayTriangleIndices(vertices, offsets);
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
