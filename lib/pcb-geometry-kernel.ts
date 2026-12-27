import type { Point } from './circuit';
import { segmentDistance } from './pcb-collision';
import { MAX_SAVED_PCB_FILL_VERTICES } from './project-size-limits';
import type { CopperLayer, PCB } from './pcb';
import { pcbCopperLayers } from './pcb-layer-stack';
import { installSExprParser } from './sexpr-wasm';
import type { Polygon } from './pcb-polygons';
import type { PCBTrackAnchor } from './pcb-track-anchors';

type Track = PCB['tracks'][number];
type Anchor = Pick<PCBTrackAnchor, 'layers' | 'polygon'>;
type Kernel = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  reserve(words: number): number;
  output(): number;
  coordinates(): number;
  airwire_tree(): number;
  footprint_leads(): number;
  prepare_outline(): number;
  check_outline(ax: number, ay: number, bx: number, by: number, margin: number): number;
  check_outline_region(): number;
  segment_distance(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    cx: number,
    cy: number,
    dx: number,
    dy: number,
  ): number;
  filter_copper(minY: number, maxY: number, thickness: number): number;
  sweep_crossings(): number;
  join_contour(): number;
};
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
function createPCBGeometry(module: WebAssembly.Module) {
  if (WebAssembly.Module.imports(module).length) throw invalid();
  const wasm = new WebAssembly.Instance(module).exports as Kernel;
  if (
    !(wasm.memory instanceof WebAssembly.Memory) ||
    !(
      [
        'reserve',
        'output',
        'coordinates',
        'airwire_tree',
        'footprint_leads',
        'prepare_outline',
        'check_outline',
        'check_outline_region',
        'segment_distance',
        'filter_copper',
        'sweep_crossings',
        'join_contour',
      ] as const
    ).every((key) => typeof wasm[key] === 'function')
  )
    throw invalid();

  function input(size: number) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxWords) throw invalid();
    const at = wasm.reserve(size);
    if (!at) throw invalid();
    return new Float64Array(wasm.memory.buffer, at, size);
  }

  function result(actual: number, expected: number) {
    const at = wasm.output();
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
    const pairs = result(wasm.airwire_tree(), 2 * (islands.length - 1)).slice();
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
    const count = wasm.footprint_leads();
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
        if (wasm.prepare_outline() !== 1) throw invalid();
        activeOutline = key;
      }
    }
    function segment(a: Point, b: Point, margin: number) {
      activate();
      const work = wasm.check_outline(a.x, a.y, b.x, b.y, margin);
      if (!work || Math.abs(work) > 360_000) throw invalid();
      return work;
    }
    function region(points: Point[]) {
      activate();
      const count = 1 + points.length * 2;
      if (writeRing(input(count), 0, points) !== count) throw invalid();
      const work = wasm.check_outline_region();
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
      const out = result(wasm.filter_copper(minY, maxY, thickness), i - first);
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
    const length = wasm.join_contour();
    if (length === -2) throw new Error('Copper holes exceed the fill complexity limit.');
    if (length === -3) throw new Error('Copper hole could not be joined to its boundary.');
    if (length === -4) throw excessive();
    const address = wasm.coordinates();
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
  function crossings(x: readonly number[], count: number, pair: (a: number, b: number) => void) {
    if (count > maxWords) return false;
    const data = input(count);
    for (let i = 0; i < count; i++) data[i] = x[i];
    const length = wasm.sweep_crossings();
    if (length === -2) return false;
    if (length < 0 || length > maxWords || length % 2) throw invalid();
    if (!length) return true;
    const indices = result(length, length);
    for (let i = 0; i < length; i += 2) {
      const a = indices[i],
        b = indices[i + 1];
      if (a < 0 || b < 0 || a >= count || b >= count || x[a] <= x[b]) throw invalid();
      pair(a, b);
    }
    return true;
  }
  installSExprParser(wasm);
  return {
    airwires,
    leads,
    outline,
    filter,
    contour,
    crossings,
    segmentDistance: wasm.segment_distance,
  };
}

export let pcbGeometry: ReturnType<typeof createPCBGeometry> | undefined;
export function installPCBGeometry(module: WebAssembly.Module) {
  pcbGeometry = createPCBGeometry(module);
}

/** Squared distance for checked routing and connectivity in the current realm. */
export function pcbSegmentDistance(a: Point, b: Point, c: Point, d: Point) {
  return pcbGeometry
    ? pcbGeometry.segmentDistance(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)
    : segmentDistance(a, b, c, d);
}
