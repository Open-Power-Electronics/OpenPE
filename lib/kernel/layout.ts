import type { Point } from '../circuit';
import { MAX_SAVED_PCB_FILL_VERTICES } from '../project/size-limits';
import type { CopperLayer, PCB } from '../pcb/board';
import { pcbCopperLayers } from '../pcb/layer-stack';
import type { Polygon } from '../pcb/polygons';
import type { PCBTrackAnchor } from '../pcb/routing/track-anchors';
import { bindKernel } from './bindings';

type Track = PCB['tracks'][number];
type Anchor = Pick<PCBTrackAnchor, 'layers' | 'polygon'>;

const signatures = {
  layout_reserve: ['words'],
  layout_output: [],
  layout_coordinates: [],
  layout_contacts: ['limit'],
  layout_airwire_tree: [],
  layout_footprint_leads: [],
  layout_prepare_outline: [],
  layout_check_outline: ['ax', 'ay', 'bx', 'by', 'margin'],
  layout_check_outline_region: [],
  layout_segment_distance: ['ax', 'ay', 'bx', 'by', 'cx', 'cy', 'dx', 'dy'],
  layout_filter_copper: ['minY', 'maxY', 'thickness'],
  layout_sweep_crossings: [],
  layout_triangulate: ['holes'],
  layout_prepare_clip_ring: [],
  layout_clip_point: ['x', 'y'],
  layout_join_contour: [],
} as const;
const maxWords = 1_000_000;

const invalid = () => new Error('Invalid PCB geometry calculation.');
const layerBits = new Map(pcbCopperLayers.map((layer, i) => [layer, 2 ** i]));
const layerBit = (layer: CopperLayer) => {
  const bit = layerBits.get(layer);
  if (!bit) throw invalid();
  return bit;
};

function words(polygon: Polygon) {
  return (
    2 + 2 * polygon.outer.length + polygon.holes.reduce((n, ring) => n + 1 + 2 * ring.length, 0)
  );
}

function writeRing(data: Float64Array, at: number, ring: Point[]) {
  data[at++] = ring.length;
  for (const point of ring) {
    data[at++] = point.x;
    data[at++] = point.y;
  }
  return at;
}

function writePolygon(data: Float64Array, at: number, polygon: Polygon) {
  data[at++] = 1 + polygon.holes.length;
  at = writeRing(data, at, polygon.outer);
  for (const ring of polygon.holes) at = writeRing(data, at, ring);
  return at;
}

// One instance per JS realm. Only the module crosses workers. Scratch views
// never escape a synchronous operation or survive a possible memory growth.
export function createLayoutKernel(exports: WebAssembly.Exports) {
  const wasm = bindKernel(exports, signatures);

  let activeRing: symbol | undefined;
  function input(size: number) {
    activeRing = undefined;
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxWords) throw invalid();
    const at = wasm.layout_reserve(size);
    if (!at) throw invalid();
    return new Float64Array(wasm.memory.buffer, at, size);
  }

  function result(actual: number, expected: number) {
    const at = wasm.layout_output();
    if (actual !== expected || !at) throw invalid();
    return new Int32Array(wasm.memory.buffer, at, actual);
  }

  // Every cross-island pair is visited exactly once. Charge that work before
  // packing, keeping small trees and larger tag searches in TypeScript.
  function airwires<T extends Point>(
    islands: readonly T[][],
    spend: (units: number) => void,
    link: (a: T, b: T) => void,
  ) {
    let count = 0;
    let work = 0;
    for (const island of islands) {
      work += count * island.length;
      count += island.length;
    }
    if (work < 512 || work > 2_000_000 || count > 15_000) return false;
    spend(work);
    const pads: T[] = [];
    const data = input(islands.length + 2 * count);
    let at = 0;
    for (const island of islands) {
      data[at++] = island.length;
      for (const pad of island) {
        pads.push(pad);
        data[at++] = pad.x;
        data[at++] = pad.y;
      }
    }
    // A link callback can run another query on this instance's shared scratch.
    const pairs = result(wasm.layout_airwire_tree(), 2 * (islands.length - 1)).slice();
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pads[pairs[i]];
      const b = pads[pairs[i + 1]];
      if (!a || !b) throw invalid();
      link(a, b);
    }
    return true;
  }

  // Group pads by net, but keep the exact order of tracks, endpoints and pads.
  // Never send IDs or project records to the kernel.
  function leads<T extends Anchor>(
    tracks: readonly Track[],
    pads: ReadonlyMap<string, readonly T[]>,
    spend: (units: number) => void,
    limit: string,
  ) {
    const matching: Track[] = [];
    for (const track of tracks) if (!track.locked && pads.has(track.netId)) matching.push(track);
    if (!matching.length) return [];
    const groups = new Map<string, number>();
    let size = 2 + matching.length * 7;
    for (const [net, items] of pads) {
      groups.set(net, groups.size);
      size++;
      for (const pad of items) size += 1 + words(pad.polygon);
    }
    const data = input(size);
    let at = 0;
    data[at++] = groups.size;
    for (const items of pads.values()) {
      data[at++] = items.length;
      for (const pad of items) {
        data[at++] = pad.layers.reduce((mask, layer) => mask | layerBit(layer), 0) >>> 0;
        at = writePolygon(data, at, pad.polygon);
      }
    }
    data[at++] = matching.length;
    for (const { netId, layer, start, end, width } of matching) {
      data[at++] = groups.get(netId)!;
      data[at++] = layerBit(layer);
      data[at++] = start.x;
      data[at++] = start.y;
      data[at++] = end.x;
      data[at++] = end.y;
      data[at++] = width;
    }
    if (at !== size) throw invalid();
    const count = wasm.layout_footprint_leads();
    if (count === -2) throw new Error(limit);
    const out = result(count, 1 + 2 * matching.length);
    if (out[0] <= 0 || out[0] > 2_000_000) throw invalid();
    const connections = [];
    for (let i = 0; i < matching.length; i++) {
      const a = out[2 * i + 1],
        b = out[2 * i + 2];
      if (!a && !b) continue;
      const track = matching[i];
      const items = pads.get(track.netId)!;
      const start = a ? items[a - 1] : undefined;
      const end = b ? items[b - 1] : undefined;
      if ((a && !start?.layers.includes(track.layer)) || (b && !end?.layers.includes(track.layer)))
        throw invalid();
      connections.push({ track, start, end, extraIds: [] as string[] });
    }
    spend(out[0]);
    return connections;
  }

  // Keep one prepared outline in this realm. Each router owns its detached
  // numeric snapshot. Re-entering another router replaces the entire outline.
  let activeOutline: symbol | undefined;
  function outline(polygons: readonly Polygon[]) {
    const size = polygons.reduce((n, polygon) => n + words(polygon), 0);
    if (!size || size > maxWords) throw invalid();
    const snapshot = new Float64Array(size);
    let at = 0;
    for (const polygon of polygons) at = writePolygon(snapshot, at, polygon);
    if (at !== size) throw invalid();
    const key = Symbol();
    function activate() {
      if (activeOutline !== key) {
        activeOutline = undefined;
        input(size).set(snapshot);
        if (wasm.layout_prepare_outline() !== 1) throw invalid();
        activeOutline = key;
      }
    }
    function segment(a: Point, b: Point, margin: number) {
      activate();
      const work = wasm.layout_check_outline(a.x, a.y, b.x, b.y, margin);
      if (!work || Math.abs(work) > 360_000) throw invalid();
      return work;
    }
    function region(points: Point[]) {
      activate();
      const count = 1 + points.length * 2;
      if (writeRing(input(count), 0, points) !== count) throw invalid();
      const work = wasm.layout_check_outline_region();
      if (!work || Math.abs(work) > 2_000_001) throw invalid();
      return work;
    }
    return { segment, region };
  }

  function filter(polygons: Polygon[], minY: number, maxY: number, thickness: number) {
    const keep: Polygon[] = [];
    for (let i = 0; i < polygons.length;) {
      const first = i;
      let size = 0;
      while (i < polygons.length) {
        const n = 1 + 2 * polygons[i].outer.length;
        if (size + n > maxWords) break;
        size += n;
        i++;
      }
      const data = input(size);
      let at = 0;
      for (let j = first; j < i; j++) at = writeRing(data, at, polygons[j].outer);
      if (at !== size) throw invalid();
      const out = result(wasm.layout_filter_copper(minY, maxY, thickness), i - first);
      for (let j = first; j < i; j++) {
        const bit = out[j - first];
        if (bit === 1) keep.push(polygons[j]);
        else if (bit !== 0) throw invalid();
      }
    }
    return keep;
  }

  function contour(polygon: Polygon) {
    const size = words(polygon);
    const excessive = () => new Error('Copper fill exceeds the 400,000-vertex board limit.');
    if (size > maxWords) throw excessive();
    if (writePolygon(input(size), 0, polygon) !== size) throw invalid();
    const length = wasm.layout_join_contour();
    if (length === -2) throw new Error('Copper holes exceed the fill complexity limit.');
    if (length === -3) throw new Error('Copper hole could not be joined to its boundary.');
    if (length === -4) throw excessive();
    const address = wasm.layout_coordinates();
    if (!address || length < 6 || length > 2 * MAX_SAVED_PCB_FILL_VERTICES || length % 2)
      throw invalid();
    const values = new Float64Array(wasm.memory.buffer, address, length);
    const points: Point[] = [];
    for (let i = 0; i < values.length; i += 2) {
      const x = values[i],
        y = values[i + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw invalid();
      points.push({ x, y });
    }
    return points;
  }

  // Return a private copy for the display mesh. Only complete triangulations
  // are reusable. Complex contours stay with the renderer's Earcut path.
  function triangulate(xy: readonly number[], offsets: readonly number[]) {
    const vertices = xy.length / 2;
    if (vertices < 128 || vertices > MAX_SAVED_PCB_FILL_VERTICES) return;
    if (!Number.isInteger(vertices)) throw invalid();
    let start = 0;
    for (const end of offsets) {
      if (!Number.isInteger(end) || end < start || end > vertices) throw invalid();
      if (end - start < 3) return;
      start = end;
    }
    // Display coordinates may have a larger origin than Layout's numeric range.
    if (vertices - start < 3 || xy.some((v) => Math.abs(v) > 1e9)) return;
    const data = input(xy.length + offsets.length);
    data.set(xy);
    data.set(offsets, xy.length);
    const length = wasm.layout_triangulate(offsets.length);
    if (length === -2 || length === -3 || length === 0) return;
    if (length < 0 || length % 3 || length > 3 * (vertices + 2 * offsets.length - 2))
      throw invalid();
    const indices = result(length, length).slice();
    for (const index of indices) if (index < 0 || index >= vertices) throw invalid();
    return indices;
  }

  // Only for the current synchronous Clipper containment pass. A second
  // scratch reservation invalidates the probe, even for an equal-size ring.
  function clipRing(coordinates: readonly number[]) {
    input(coordinates.length).set(coordinates);
    if (wasm.layout_prepare_clip_ring() !== 1) throw invalid();
    const key = (activeRing = Symbol());
    return (x: number, y: number) => {
      if (activeRing !== key) throw invalid();
      const location = wasm.layout_clip_point(x, y);
      if (location !== 0 && location !== 1 && location !== 2) throw invalid();
      return location - 1;
    };
  }

  // Clipper has already projected the active edges. Only an inverted row
  // needs a numeric copy, and later rows can reuse a shorter prefix.
  function crossings(
    edges: readonly { Curr: { X: number } }[],
    count: number,
    pair: (a: number, b: number) => void,
  ) {
    if (count > maxWords) return false;
    if (count < 2 || count > edges.length) throw invalid();
    const data = input(count);
    for (let i = 0; i < count; i++) data[i] = edges[i].Curr.X;
    const length = wasm.layout_sweep_crossings();
    if (length === -2) return false;
    if (length < 0 || length > maxWords || length % 2) throw invalid();
    if (!length) return true;
    // A nested query in pair() can overwrite or detach the result buffer.
    // A single pair is already in local variables before the callback runs.
    const view = result(length, length);
    const indices = length === 2 ? view : view.slice();
    for (let i = 0; i < length; i += 2) {
      const a = indices[i],
        b = indices[i + 1];
      if (a < 0 || a >= b || b >= count || edges[a].Curr.X <= edges[b].Curr.X) throw invalid();
      pair(a, b);
    }
    return true;
  }
  return {
    airwires,
    leads,
    outline,
    filter,
    contour,
    triangulate,
    clipRing,
    crossings,
    segmentDistance: wasm.layout_segment_distance,
  };
}
