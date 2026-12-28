// Opt-in offline comparison. Only the fixed, locally built module is loaded.
// node --import tsx scripts/benchmarks/layout.mjs [--fill]
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { homeExampleCatalog } from '../../lib/home-examples.ts';
import { hasNativePCBTeardrops, requireSupportedPCBCopper } from '../../lib/pcb/board.ts';
import { pcbFillRuleContext } from '../../lib/pcb/clearance-sources.ts';
import { trackTouchesPolygon } from '../../lib/pcb/collision.ts';
import { borrowPCBPadCopperContour } from '../../lib/pcb/pad-contour.ts';
import { padPosition } from '../../lib/pcb/layout.ts';
import { worldZones } from '../../lib/pcb/polygons.ts';
import { boundPCBTrackAnchor, trackTouchesAnchor } from '../../lib/pcb/routing/track-anchors.ts';
import { MAX_NATIVE_PCB_NODES } from '../../lib/project/size-limits.ts';
import { readExampleProject } from '../read-example-project.ts';
import { measureTimes, prepareKernelBenchmark } from './support/kernel.mjs';

const workLimit = 2_000_000;

function probes(board, footprint, pad) {
  const centre = padPosition(footprint, pad);
  const point = (p, width) => ({ start: p, end: p, width });
  const rows = [point(centre, 0.01)];
  const polygon = borrowPCBPadCopperContour(footprint, pad);
  const edge = polygon.outer[0];
  rows.push(point(edge, 0.05));
  for (const width of [0.05, 0.2]) {
    rows.push({
      start: { x: centre.x - 20, y: centre.y },
      end: { x: centre.x + 20, y: centre.y },
      width,
    });
    rows.push({
      start: { x: centre.x, y: centre.y - 20 },
      end: { x: centre.x, y: centre.y + 20 },
      width,
    });
  }
  // Include the zero-length endpoint probes used in connected drag.
  for (const track of board.tracks) {
    if (track.netId !== pad.netId) continue;
    rows.push(track, point(track.start, track.width), point(track.end, track.width));
  }
  return { polygon, rows };
}

function batches(board) {
  const groups = [];
  let batch = [],
    worst = 0;
  for (const footprint of board.footprints)
    for (const pad of footprint.pads) {
      const group = probes(board, footprint, pad);
      const { outer, holes } = group.polygon;
      const cost =
        3 * (outer.length + holes.reduce((n, ring) => n + ring.length, 0)) * group.rows.length;
      assert.ok(cost <= workLimit);
      if (worst + cost > workLimit) {
        groups.push(batch);
        batch = [];
        worst = 0;
      }
      batch.push(group);
      worst += cost;
    }
  if (batch.length) groups.push(batch);
  return groups;
}

function pack(groups) {
  let words = 0;
  for (const { polygon, rows } of groups) {
    words += 2 + 5 * rows.length;
    for (const ring of [polygon.outer, ...polygon.holes]) words += 1 + 2 * ring.length;
  }
  const data = new Float64Array(words);
  let i = 0;
  for (const { polygon, rows } of groups) {
    data[i++] = 1 + polygon.holes.length;
    for (const ring of [polygon.outer, ...polygon.holes]) {
      data[i++] = ring.length;
      for (const p of ring) {
        data[i++] = p.x;
        data[i++] = p.y;
      }
    }
    data[i++] = rows.length;
    for (const { start, end, width } of rows) {
      data[i++] = start.x;
      data[i++] = start.y;
      data[i++] = end.x;
      data[i++] = end.y;
      data[i++] = width;
    }
  }
  return data;
}

// Compare the scalar kernel and the prepared bounds used during drag. The
// latter retains the bounds across poses, so build them outside the timer.
function withBounds(groups) {
  return groups.map(({ polygon, rows }) => ({
    polygon,
    rows,
    anchor: boundPCBTrackAnchor({ polygon }),
  }));
}

function reference(groups) {
  const out = new Int32Array(groups.reduce((n, g) => n + g.rows.length, 0));
  let i = 0,
    work = 0;
  const spend = (units = 1) => {
    work += units;
  };
  for (const { polygon, rows, anchor } of groups)
    for (const track of rows) {
      const before = work;
      const hit = anchor
        ? trackTouchesAnchor(track, anchor, spend)
        : trackTouchesPolygon(track, polygon, spend);
      out[i++] = (hit ? 1 : -1) * (work - before);
    }
  assert.ok(work <= workLimit);
  return out;
}

function compute(wasm, data, limit = workLimit) {
  const offset = wasm.layout_reserve(data.length);
  assert.notEqual(offset, 0);
  new Float64Array(wasm.memory.buffer, offset, data.length).set(data);
  const count = wasm.layout_contacts(limit);
  const result = wasm.layout_output();
  if (count < 0) {
    assert.equal(result, 0, 'A failed batch cannot publish partial contacts.');
    return count;
  }
  assert.ok(result && count > 0);
  return new Int32Array(wasm.memory.buffer, result, count).slice();
}

function checkBoundaries(wasm) {
  // A plated land, a zero-length edge, a tangent on each side of the
  // tolerance, a crossing, and a point track entirely inside the drill.
  const path = (points) => points.map(([x, y]) => ({ x, y }));
  const polygon = {
    outer: path([
      [0, 0],
      [4, 0],
      [4, 4],
      [4, 4],
      [0, 4],
    ]),
    holes: [
      path([
        [1, 1],
        [1, 3],
        [3, 3],
        [3, 1],
      ]),
    ],
  };
  const rows = [
    { start: { x: -1, y: 2 }, end: { x: 5, y: 2 }, width: 0.01 },
    ...[-0.100001, -0.1000011, 0, 1.1, 2].map((x) => ({
      start: { x, y: 2 },
      end: { x, y: 2 },
      width: 0.2,
    })),
  ];
  const batch = [{ polygon, rows }];
  const expected = reference(batch);
  assert.deepEqual(reference(withBounds(batch)), expected);
  const input = pack(batch);
  const units = expected.reduce((sum, n) => sum + Math.abs(n), 0);
  assert.deepEqual(compute(wasm, input, units), expected);
  assert.equal(compute(wasm, input, units - 1), -2);
  assert.equal(compute(wasm, input.slice(0, -1)), -1);
  assert.equal(compute(wasm, input.with(-1, NaN)), -1);
  assert.equal(compute(wasm, input.with(0, Number.MAX_SAFE_INTEGER)), -1);
  assert.equal(wasm.layout_reserve(1_000_001), 0);
  assert.equal(wasm.layout_output(), 0);
  assert.deepEqual(compute(wasm, input), expected);
}

// Sweep the tolerance on both sides of a slanted edge and inside a drill.
// Large world offsets, opposite winding and reordering the two ends stress
// the floating-point comparisons and early-exit work accounting independently.
function checkRotations(wasm) {
  const groups = Array.from({ length: 512 }, (_, i) => {
    const angle = (i * Math.PI) / 256;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const origin = i % 2 ? 96000.125 : 0;
    const point = (x, y) => ({
      x: origin + x * c - y * s,
      y: -origin + x * s + y * c,
    });
    const ring = (left, bottom, right, top) => {
      const corners = [
        point(left, bottom),
        point(right, bottom),
        point(right, top),
        point(left, top),
      ];
      return i % 3 ? corners : corners.reverse();
    };
    const polygon = {
      outer: ring(-4, -3, 4, 3),
      holes: [ring(-2, -1, 0, 1), ring(1, -1, 3, 1)],
    };
    const rows = [];
    const width = 0.02 + (i % 23) * 0.025;
    for (const drift of [-1e-10, 0, 1e-10]) {
      const reach = width / 2 + 0.000001 + drift;
      const start = point(-3, 3 + reach),
        end = point(2, 3 + reach);
      rows.push({ start, end, width }, { start: end, end: start, width });
      for (const x of [-1, 2]) {
        const via = point(x, 1 - reach);
        rows.push({ start: via, end: via, width });
      }
    }
    return { polygon, rows };
  });
  const expected = reference(groups);
  assert.deepEqual(reference(withBounds(groups)), expected);
  const hits = expected.filter((value) => value > 0).length;
  assert.ok(hits > 0 && hits < expected.length);
  const work = expected.reduce((sum, value) => sum + Math.abs(value), 0);
  const data = pack(groups);
  assert.deepEqual(compute(wasm, data, work), expected);
  assert.equal(compute(wasm, data, work - 1), -2);
  return { rotations: groups.length, comparisons: expected.length, hits, work };
}

function measure(wasm, groups) {
  const inputs = groups.map(pack);
  const bounded = groups.map(withBounds);
  const expected = groups.map(reference);
  const work = expected.map((tests) => tests.reduce((n, k) => n + Math.abs(k), 0));
  for (const [i, input] of inputs.entries()) {
    assert.deepEqual(compute(wasm, input, work[i]), expected[i]);
    assert.equal(compute(wasm, input, work[i] - 1), -2);
  }
  const tests = {
    typescript: () => groups.map(reference),
    typescriptBounded: () => bounded.map(reference),
    wasmPacked: () => inputs.map((input) => compute(wasm, input)),
    wasmWithPacking: () => groups.map((group) => compute(wasm, pack(group))),
  };
  return {
    batches: groups.length,
    comparisons: expected.reduce((sum, values) => sum + values.length, 0),
    contacts: expected.reduce((sum, values) => sum + values.filter((x) => x > 0).length, 0),
    work: work.reduce((a, b) => a + b, 0),
    medianMs: measureTimes(tests, expected),
  };
}

// Each run includes packing, work accounting and ordered edge creation.
function measureAirwires({ typescript, rust }) {
  return [
    [256, 1],
    [1500, 1],
    [16, 80],
    [128, 8],
  ].map(([islands, padsPerIsland]) => {
    const groups = Array.from({ length: islands }, (_, i) =>
      Array.from({ length: padsPerIsland }, (_, j) => ({
        id: `${i}-${j}`,
        x: ((i * 71 + j * 23) % 241) + j / 317,
        y: ((i * 2331 + j * 621) % 131) + i / 11,
      })),
    );
    function tree(ops) {
      let work = 0;
      const edges = ops.linkPCBPadGroups('gnd', groups, (n = 1) => (work += n));
      return { work, edges };
    }
    const expected = tree(typescript);
    assert.equal(expected.work, (islands * (islands - 1) * padsPerIsland ** 2) / 2);
    assert.equal(expected.edges.length, islands - 1);
    // The kernel precharges once. A scalar run would call spend per pair.
    let charges = 0;
    rust.linkPCBPadGroups('gnd', groups, (n) => {
      assert.equal(n, expected.work);
      charges++;
    });
    assert.equal(charges, 1);
    return {
      islands,
      padsPerIsland,
      comparisons: expected.work,
      medianMs: measureTimes(
        { typescript: () => tree(typescript), wasmWithPacking: () => tree(rust) },
        expected,
      ),
    };
  });
}

// Decode fresh polygons every time. Compare ordered zone entries, contours
// and holes without letting a cached board satisfy the measurement.
function measureSavedCopper(file, board, { typescript, rust, calls }) {
  const zones = worldZones(board);
  const before = structuredClone(zones);
  const tests = {
    clipper: () => [...typescript.filledZonePolygons(zones)],
    wasmWithPacking: () => [...rust.filledZonePolygons(zones)],
  };
  const expected = tests.clipper();
  const beforeIndexing = calls.layout_prepare_clip_ring ?? 0;
  const medianMs = measureTimes(tests, expected);
  const indexed = calls.layout_prepare_clip_ring > beforeIndexing;
  assert.deepEqual(zones, before, file + ' changed during saved copper decoding');
  return { file, zones: expected.length, indexed, medianMs };
}

// Keep one batch in a single event so an input retained until the next
// worker message shows up even after explicit garbage collection.
async function refillHeap(ops, board, rules, expected) {
  await setImmediate();
  function refill() {
    const input = ops.ownProjectData(structuredClone(board), undefined, MAX_NATIVE_PCB_NODES);
    assert.deepEqual(ops.fillCopperZones(input, undefined, rules), expected);
    assert.deepEqual(input, board);
  }
  return Array.from({ length: 8 }, () => {
    refill();
    global.gc();
    return process.memoryUsage().heapUsed;
  });
}

// Classify documented exclusions before timing. A failed calculation on a
// supported input must stop the sweep, even if both implementations fail.
function refillRestriction(board) {
  if (hasNativePCBTeardrops(board))
    return 'Copper refill on boards with native teardrops requires KiCad.';
  try {
    requireSupportedPCBCopper(board, 'Copper refill', 'refill');
  } catch (error) {
    assert.match(error.message, /^Copper refill is unavailable /);
    return error.message;
  }
}

// Share an unowned copy so neither path reuses immutable project caches.
// Check the ordered result and native PCB text outside the timing window.
async function measureRefill(file, project, { typescript, rust, calls }) {
  const { pcb, schematic } = project;
  const board = structuredClone(pcb);
  const rules = pcbFillRuleContext(project);
  const tests = {
    clipper: () => typescript.fillCopperZones(board, undefined, rules),
    wasmWithPacking: () => rust.fillCopperZones(board, undefined, rules),
  };
  const unavailable = refillRestriction(pcb);
  if (unavailable) {
    for (const refill of Object.values(tests)) {
      assert.throws(refill, { name: 'Error', message: unavailable }, file);
      assert.deepEqual(board, pcb);
    }
    return { file, unavailable };
  }
  const expected = tests.clipper();
  const native = typescript.serializePCB(expected, schematic);
  const beforeFiltering = calls.layout_filter_copper ?? 0;
  const medianMs = measureTimes(tests, expected);
  const filtered = calls.layout_filter_copper > beforeFiltering;
  assert.equal(
    rust.serializePCB(tests.wasmWithPacking(), schematic),
    native,
    file + ' changed its native refill',
  );
  assert.deepEqual(board, pcb);
  const heapUsedBytes = global.gc
    ? {
        typescript: await refillHeap(typescript, board, rules, expected),
        wasmWithPacking: await refillHeap(rust, board, rules, expected),
      }
    : undefined;
  return { file, filtered, medianMs, heapUsedBytes };
}

const withFills = process.argv[2] === '--fill';
assert.ok(
  process.argv.length === (withFills ? 3 : 2),
  'Usage: node --import tsx scripts/benchmarks/layout.mjs [--fill]',
);
// Count preparations instead of wrapping every point probe in the timed loop.
const benchmark = await prepareKernelBenchmark([
  'layout_prepare_clip_ring',
  'layout_filter_copper',
]);
const wasm = new WebAssembly.Instance(benchmark.module).exports;
checkBoundaries(wasm);
const boundaries = checkRotations(wasm);
const reports = [];
const savedCopper = [];
const copperFill = withFills ? [] : undefined;
for (const { id, file } of homeExampleCatalog) {
  const project = readExampleProject(id);
  const { pcb } = project;
  assert.ok(pcb?.footprints.length);
  const groups = batches(pcb);
  assert.ok(groups.length);
  reports.push({ file, pads: groups.reduce((n, b) => n + b.length, 0), ...measure(wasm, groups) });
  savedCopper.push(measureSavedCopper(file, pcb, benchmark));
  if (withFills) copperFill.push(await measureRefill(file, project, benchmark));
}
assert.ok(
  savedCopper.some((row) => row.indexed),
  'No saved ring used the Rust index.',
);
if (withFills)
  assert.ok(
    copperFill.some((row) => row.filtered),
    'No refill used the Rust filter.',
  );
const airwires = measureAirwires(benchmark);
console.log(JSON.stringify({ reports, boundaries, airwires, savedCopper, copperFill }, null, 2));
