// Opt-in offline comparison. Only the fixed, locally built module is loaded.
// node --import tsx scripts/benchmark-footprint-contacts.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import nativeProject from '../electron/native-project.cjs';
import { projectFromNativeFiles } from '../lib/kicad-project.ts';
import { trackTouchesPolygon } from '../lib/pcb-collision.ts';
import { borrowPCBPadCopperContour } from '../lib/pcb-pad-contour.ts';
import { padPosition } from '../lib/pcb-layout.ts';
import { boundPCBTrackAnchor, trackTouchesAnchor } from '../lib/pcb-track-anchors.ts';

const crate = 'rust/pcb-geometry';
const target = 'wasm32-unknown-unknown';
const workLimit = 2_000_000;

async function compile() {
  const args = [
    '--offline',
    '--locked',
    '--manifest-path',
    crate + '/Cargo.toml',
    '--target-dir',
    crate + '/target',
  ];
  for (const command of [['test'], ['build', '--release', '--target', target]])
    execFileSync('cargo', [...command, ...args], { stdio: 'inherit', windowsHide: true });
  const bytes = await readFile(crate + '/target/' + target + '/release/openpe_pcb_geometry.wasm');
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  return (await WebAssembly.instantiate(module)).exports;
}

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
  const offset = wasm.reserve(data.length);
  assert.notEqual(offset, 0);
  new Float64Array(wasm.memory.buffer, offset, data.length).set(data);
  const count = wasm.contacts(limit);
  const result = wasm.output();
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
  assert.equal(wasm.reserve(1_000_001), 0);
  assert.equal(wasm.output(), 0);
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
  const timings = {};
  // Rotate order, keep memory copies and output materialization in each
  // Wasm timing, and compare every result outside the timed interval.
  const keys = Object.keys(tests);
  for (let i = 0; i < 15; i++) {
    for (const key of keys) {
      const start = performance.now();
      const outputs = tests[key]();
      const elapsed = performance.now() - start;
      assert.deepEqual(outputs, expected);
      if (i >= 3) (timings[key] ??= []).push(elapsed);
    }
    keys.push(keys.shift());
  }
  const medianMs = Object.fromEntries(
    Object.entries(timings).map(([k, a]) => {
      a.sort((a, b) => a - b);
      return [k, +((a[5] + a[6]) / 2).toFixed(4)];
    }),
  );
  return {
    batches: groups.length,
    comparisons: expected.reduce((sum, values) => sum + values.length, 0),
    contacts: expected.reduce((sum, values) => sum + values.filter((x) => x > 0).length, 0),
    work: work.reduce((a, b) => a + b, 0),
    medianMs,
  };
}

const wasm = await compile();
checkBoundaries(wasm);
const boundaries = checkRotations(wasm);
const catalog = JSON.parse(await readFile('resources/example-catalog/home-manifest.json', 'utf8'));
const reports = [];
for (const { root, directory, file } of [...catalog.recent, ...catalog.examples]) {
  const source = path.resolve(catalog.sourceRoots[root], directory, file + '.kicad_pro');
  const { pcb } = projectFromNativeFiles(await nativeProject.readNativeProject(source));
  assert.ok(pcb?.footprints.length);
  const groups = batches(pcb);
  assert.ok(groups.length);
  reports.push({ file, pads: groups.reduce((n, b) => n + b.length, 0), ...measure(wasm, groups) });
}
console.log(JSON.stringify({ reports, boundaries }, null, 2));
