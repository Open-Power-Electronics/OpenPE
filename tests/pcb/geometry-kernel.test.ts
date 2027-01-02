import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Clipper from 'clipper-lib';
import { clipPaths, offsetCopper, sweepPolygons } from '../../lib/pcb/clipper';
import { pcbFillRuleContext } from '../../lib/pcb/clearance-sources';
import { ownProjectData } from '../../lib/project/immutable';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import { MAX_NATIVE_PCB_NODES } from '../../lib/project/size-limits';
import test from 'node:test';
import { emptyCircuit, uid, type Point } from '../../lib/circuit';
import { installOpenPEKernel, layoutKernel } from '../../lib/kernel/runtime';
import { linkPCBPadGroups } from '../../lib/pcb/connectivity';
import { insidePolygon, polygonEdges, segmentDistance } from '../../lib/pcb/collision';
import { createPCBInteractiveDrag } from '../../lib/pcb/routing/interactive-drag';
import {
  createPCBRouteBudget,
  createPCBRouter,
  createPCBRouterSession,
} from '../../lib/pcb/routing/router';
import { createEmptyPCB } from '../../lib/pcb/layout';
import {
  clipBoardSurface,
  clipCopperZone,
  copperFillContour,
  intersectPolygons,
  subtractPolygons,
  type Polygon,
} from '../../lib/pcb/polygons';
import {
  fillCopperZones,
  planCopperFill,
  prepareCopperFill,
  solveCopperFill,
  type CopperClipResults,
} from '../../lib/pcb/fill/solve';
import { serializePCB } from '../../lib/pcb/board';
import { kernel } from '../fixtures/kernel';

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

function circle(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const a = (2 * Math.PI * i) / count;
    return { x: 13 + 6 * Math.cos(a), y: 15 + 6 * Math.sin(a) };
  });
}

function fixture() {
  const pcb = createEmptyPCB();
  const gnd = uid(),
    netId = uid();
  pcb.nets = [
    { id: gnd, name: 'GND' },
    { id: netId, name: 'SW' },
  ];
  const box = rect(0, 0, 30, 24);
  pcb.graphics = box.map((start, i) => ({
    id: uid(),
    start,
    end: box[(i + 1) % 4],
    layer: 'Edge.Cuts',
    width: 0.1,
  }));
  pcb.footprints = [
    {
      id: uid(),
      symbolId: null,
      libraryId: 'Test:Plated',
      reference: 'J1',
      value: 'Plated',
      x: 5,
      y: 5,
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [
        {
          id: uid(),
          number: '1',
          x: 0,
          y: 0,
          netId,
          rotation: 0,
          type: 'thru_hole',
          shape: 'circle',
          size: { x: 1.2, y: 1.2 },
          drill: 0.5,
        },
      ],
    },
  ];
  pcb.tracks = [
    { id: uid(), netId, start: { x: 5, y: 5 }, end: { x: 21, y: 5 }, width: 0.2, layer: 'B.Cu' },
    {
      id: uid(),
      netId,
      start: { x: 21, y: 5 },
      end: { x: 25, y: 5 },
      width: 0.2,
      layer: 'B.Cu',
      locked: true,
    },
  ];
  const zone = {
    id: uid(),
    netId: gnd,
    layer: 'B.Cu' as const,
    outline: box,
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.3,
  };
  const outline = circle(640);
  pcb.zones = [zone, { ...zone, id: uid(), priority: 1, netId, outline }];
  return pcb;
}

function checkEmptyClips() {
  const collapsed = [{ outer: rect(0, 0, 0.00001, 0.00001), holes: [] }];
  const region = [{ outer: rect(0, 0, 1, 1), holes: [] }];
  const input = { region: collapsed, obstacles: [], priority: [], thickness: 0.2 };
  assert.throws(() => clipCopperZone(input), /Copper clipping did not complete/);
  assert.deepEqual(clipBoardSurface('subtract', collapsed, []), []);
  // A completed subtraction may legitimately remove the entire pour.
  assert.deepEqual(clipCopperZone({ ...input, region, obstacles: region }), []);
}

function exercise(board: ReturnType<typeof fixture>) {
  checkEmptyClips();
  const pcb = structuredClone(board);
  const router = createPCBRouter(pcb, {
    layer: 'B.Cu',
    netId: pcb.nets[0].id,
    width: 0.2,
    clearance: 0.25,
  });
  let work = 0;
  const probe = (y: number) =>
    router.route({ x: 7, y: 2 }, { x: 7, y }, '45', false, (units = 1) => (work += units));
  const detour = probe(8);
  const blocked = probe(5);
  assert.ok(!detour.blocked && detour.points.length > 2);
  assert.ok(blocked.blocked && work > 0);
  const drag = createPCBInteractiveDrag(pcb, [{ kind: 'footprint', id: pcb.footprints[0].id }], {
    clearance: 0.25,
    footprintPlacement: 'free',
  });
  const pose = drag.preview({ x: 1, y: 0 });
  assert.equal(pose.error, '');
  assert.deepEqual(pose.board.tracks[0].start, { x: 6, y: 5 });
  assert.deepEqual(pose.board.tracks[1], board.tracks[1]);
  const filled = fillCopperZones(pose.board);
  assert.ok(filled.zones.every((z) => z.filledPolygons?.length));
  return {
    detour,
    blocked,
    work,
    pose: pose.board,
    filled,
    native: serializePCB(filled, emptyCircuit()),
  };
}

// Run both reference calculations before installing the module in this realm.
function airwireTrees() {
  return Array.from({ length: 48 }, (_, seed) => {
    const islands = Array.from({ length: 40 + seed }, (_, i) =>
      Array.from({ length: 1 + ((i + seed) % 4) }, (_, j) => ({
        id: `${i}.${j}`,
        x: ((i * 13 + j * 7) % (1 + seed)) - 10,
        y: ((i * 17 + j) % 8) / (seed % 2 ? 3 : 1),
      })),
    );
    let work = 0;
    const edges = linkPCBPadGroups('gnd', islands, (n = 1) => (work += n));
    assert.equal(edges.length, islands.length - 1);
    return { edges, work };
  });
}

test('ordered rows, offsets and split contours match Clipper before installing the kernel', () => {
  assert.equal(layoutKernel, undefined);
  checkIntegerClips();
  checkSignedOffsets();
  checkSplitContours();
});

test('the compiled module preserves airwire ties, routing, work, plated contacts, priority pours, native bytes and holes', () => {
  const original = fixture(),
    before = structuredClone(original);
  const cases: Polygon[] = Array.from({ length: 64 }, (_, i) => ({
    outer: [
      { x: -3.0000005 - i / 97, y: -1 },
      { x: 12, y: -1 },
      { x: 12, y: 12 },
      { x: -0.0000005, y: 12 },
    ].reverse(),
    holes: [rect(5, 2, 2, 2), rect(1, 2, 1.1, 1.5).reverse(), rect(5, 6, 1, 1)],
  }));
  const expected = exercise(original);
  const trees = airwireTrees();
  const contours = cases.map(copperFillContour);
  assert.deepEqual(WebAssembly.Module.imports(kernel), []);
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  assert.ok(geometry);
  assert.deepEqual(airwireTrees(), trees);
  assert.deepEqual(exercise(original), expected);
  assert.deepEqual(original, before);
  assert.deepEqual(cases.map(copperFillContour), contours);
  assert.throws(
    () => copperFillContour({ outer: rect(0, 0, 2, 2), holes: [rect(-10, -5, 1, 1)] }),
    /could not be joined/,
  );
  assert.deepEqual(copperFillContour(cases[0]), contours[0]);
  assert.throws(
    () =>
      installOpenPEKernel(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))),
    /Invalid OpenPE kernel/,
  );
  assert.equal(layoutKernel, geometry);
});

test('large airwire batches charge the exact cross-island work before returning any edges', () => {
  installOpenPEKernel(kernel);
  const pads = (length: number) => Array.from({ length }, (_, x) => ({ id: String(x), x, y: 1 }));
  const islands = [pads(1000), pads(2000)];
  let charged = 0;
  assert.throws(
    () =>
      linkPCBPadGroups('gnd', islands, (n = 1) => {
        charged += n;
        if (charged > 1_999_999) throw new Error('Exceeded net budget.');
      }),
    /Exceeded net budget/,
  );
  assert.equal(charged, 2_000_000);
  const [edge] = linkPCBPadGroups('gnd', islands, (n) => assert.equal(n, 2_000_000));
  assert.equal(edge.start, islands[0][0]);
  assert.equal(edge.end, islands[1][0]);
  const reject = () => assert.fail('Unexpected partial tree');
  assert.equal(layoutKernel!.airwires([pads(1000), pads(2001)], reject, reject), false);
  assert.equal(layoutKernel!.airwires([pads(1), pads(5)], reject, reject), false);
  const chain = pads(36).map((pad) => [pad]);
  const nested = pads(64).map((pad, i) => [{ ...pad, x: (i * 17) % 64 }]);
  const links: number[][] = [];
  layoutKernel!.airwires(
    chain,
    () => {},
    (a, b) => {
      links.push([a.x, b.x]);
      if (links.length === 1) linkPCBPadGroups('nested', nested, () => {});
    },
  );
  assert.deepEqual(
    links,
    Array.from({ length: 35 }, (_, i) => [i, i + 1]),
  );
  islands[0][1].y = NaN;
  assert.throws(() => layoutKernel!.airwires(islands, () => {}, reject), /Invalid PCB/);
});

test('Rust checks every board ring in order with the same signed work through holes and ties', () => {
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  const polygons = [
    {
      outer: Array.from({ length: 83 }, (_, i) => ({
        x: 90 * Math.cos((2 * Math.PI * i) / 83),
        y: 70 * Math.sin((2 * Math.PI * i) / 83),
      })),
      holes: [rect(-21, -22, 8, 41), rect(10, -20, 10, 40).reverse()],
    },
    { outer: rect(120, -20, 15, 40), holes: [] },
  ];
  const edges = polygons.flatMap(polygonEdges);
  const snapshot = structuredClone(polygons);
  const check = geometry.outline(snapshot);
  snapshot[0].outer.length = 0;
  const other = geometry.outline([{ outer: rect(-1, -1, 2, 2), holes: [] }]);
  function verify(a: Point, b: Point, margin: number) {
    let work = 0;
    const inside = (p: Point) => polygons.some((shape) => insidePolygon(p, shape, () => work++));
    const clear =
      inside(a) &&
      inside(b) &&
      edges.every(([c, d]) => {
        work++;
        return segmentDistance(a, b, c, d) >= margin ** 2;
      });
    assert.equal(check.segment(a, b, margin), clear ? work : -work);
  }
  function verifyRegion(outer: Point[]) {
    let work = 0;
    const shape = { outer, holes: [] };
    const inside = (p: Point) => insidePolygon(p, shape, () => work++);
    const blocked = edges.some(([a, b]) => {
      work++;
      return inside(a) || inside(b);
    });
    assert.equal(check.region(outer), blocked ? -work : work);
  }
  const origin = { x: 0, y: 0 };
  verifyRegion(rect(-30, -30, 30, 60));
  verifyRegion(polygons[0].holes[1]);
  verifyRegion(rect(-2, -2, 4, 4));
  for (const point of polygons.flatMap((p) => [p.outer, ...p.holes]).flat()) {
    verify(point, point, 0.1);
    verify(origin, point, 0.25);
  }
  for (let i = 0; i < 512; i++) {
    const a = { x: ((i * 43) % 244) - 100, y: ((i * 17) % 150) - 75 };
    const b = { x: ((i * 7) % 212) - 90, y: ((i * 3) % 119) - 60 };
    verify(a, b, 0.125 + (i % 5));
    verify(b, a, 1);
    verifyRegion(rect(a.x, a.y, 1 + (i % 40), 1 + (i % 49)));
    if (i % 16 === 0) assert.equal(other.segment(origin, origin, 0.25), 12);
  }
  assert.throws(() => check.segment(origin, origin, NaN), /Invalid PCB/);
  assert.throws(() => check.region([origin, origin]), /Invalid PCB/);
  const invalid = geometry.outline([{ outer: [origin], holes: [] }]);
  assert.throws(() => invalid.segment(origin, origin, 1), /Invalid PCB/);
  verify({ x: 121, y: 0 }, { x: 134, y: 0 }, 1);
  verify({ x: 121, y: 0 }, { x: 134, y: 0 }, 1.000000001);
});

test('router outline reuse keeps margins separate and caller work limits exact', () => {
  installOpenPEKernel(kernel);
  const source = fixture();
  source.footprints = [];
  source.tracks = [];
  source.zones = [];
  const board = ownProjectData(source);
  const options = { layer: 'F.Cu' as const, width: 0.2, netId: board.nets[0].id, clearance: 0.25 };
  const session = createPCBRouterSession();
  const narrow = createPCBRouter(board, options, session);
  const wide = createPCBRouter(board, { ...options, width: 2 }, session);
  assert.equal(session.outlines.size, 1);
  const points = [
    { x: 0.5, y: 2 },
    { x: 0.5, y: 15 },
  ];
  let visits = 0;
  assert.equal(
    narrow.validate(points, () => visits++),
    '',
  );
  assert.equal(visits, 12);
  assert.match(wide.validate(points), /blocked/);
  visits = 0;
  assert.equal(
    narrow.validate(points, () => {
      if (++visits === 7) throw new Error('Stopped on vertex seven.');
    }),
    'Stopped on vertex seven.',
  );
  assert.equal(visits, 7);
  const budget = createPCBRouteBudget('Stopped at shared limit.');
  budget.spend(2_000_000 - 12);
  assert.equal(narrow.validate(points, budget.spend), '');
  assert.equal(narrow.validate(points, budget.spend), 'Stopped at shared limit.');
  budget.reset();
  assert.equal(narrow.validate(points, budget.spend), '');
  const different = ownProjectData({
    ...source,
    graphics: source.graphics.map((edge) => ({
      ...edge,
      start: { ...edge.start, x: edge.start.x + 1 },
      end: { ...edge.end, x: edge.end.x + 1 },
    })),
  });
  assert.match(createPCBRouter(different, options, session).validate(points), /blocked/);
  assert.equal(session.outlines.size, 2);
  assert.equal(narrow.validate(points), '');
});

const sweepEdges = (xs: readonly number[]) => xs.map((x) => ({ Curr: { X: x } }));

test('scanbeams keep tied X positions stable and never publish a partial list on overflow', () => {
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  for (let i = 1; i <= 128; i++) {
    const xs = Array.from(
      { length: 2 + i },
      (_, j) => ((i * j * 31 + 17 * j * j + 3 * i) % 21) - 10,
    );
    const items = xs.map((_, j) => j),
      expected: number[] = [],
      actual: number[] = [];
    for (let n = xs.length; n > 1; n--) {
      for (let j = 1; j < n; j++) {
        const left = items[j - 1],
          right = items[j];
        if (xs[left] > xs[right]) {
          expected.push(left, right);
          items[j - 1] = right;
          items[j] = left;
        }
      }
    }
    assert.equal(
      geometry.crossings(sweepEdges(xs), xs.length, (a, b) => actual.push(a, b)),
      true,
    );
    assert.deepEqual(actual, expected);
  }
  const oversized = Array.from({ length: 1001 }, (_, i) => -i);
  assert.equal(
    geometry.crossings(sweepEdges(oversized), oversized.length, () =>
      assert.fail('Partial scanbeam'),
    ),
    false,
  );
  assert.throws(
    () => geometry.crossings(sweepEdges([NaN, 2]), 2, () => assert.fail()),
    /Invalid PCB/,
  );
  const reused = sweepEdges([2, 1, NaN]);
  assert.throws(() => geometry.crossings(reused, 4, () => assert.fail()), /Invalid PCB/);
  const pairs: number[] = [];
  assert.equal(
    geometry.crossings(reused, 2, (a, b) => pairs.push(a, b)),
    true,
  );
  assert.deepEqual(pairs, [0, 1]);
});

test('a nested scanbeam cannot overwrite the remaining crossings of its caller', () => {
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  const outer: number[] = [];
  const inner: number[] = [];
  const complete = geometry.crossings(sweepEdges([4, 3, 2, 1]), 4, (a, b) => {
    outer.push(a, b);
    if (outer.length === 2)
      assert.equal(
        geometry.crossings(sweepEdges([3, 1, 2, 0]), 4, (c, d) => inner.push(c, d)),
        true,
      );
  });
  assert.equal(complete, true);
  assert.deepEqual(inner, [0, 1, 0, 2, 0, 3, 2, 3, 1, 3]);
  assert.deepEqual(outer, [0, 1, 0, 2, 0, 3, 1, 2, 1, 3, 2, 3]);
});

test('sparse crossings across a long ordered span stay in the Rust sweep in pass order', () => {
  installOpenPEKernel(kernel);
  const xs = Array.from({ length: 6000 }, (_, i) => i);
  xs[1000] = -1;
  xs[5999] = 4998;
  const actual: number[] = [];
  assert.equal(
    layoutKernel!.crossings(sweepEdges(xs), xs.length, (a, b) => actual.push(a, b)),
    true,
  );
  const expected: number[] = [];
  for (let i = 0; i < 1000; i++) expected.push(999 - i, 1000, 5998 - i, 5999);
  assert.deepEqual(actual, expected);
});

test('route distances, work limits, layer masks and ordered lead results survive kernel reuse', () => {
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  const board = fixture();
  const pad = {
    layers: board.layers,
    polygon: { outer: rect(4, 4, 2, 2), holes: [rect(4.75, 4.75, 0.5, 0.5)] },
  };
  const [track] = board.tracks;
  const net = track.netId;
  let cost = 0;
  const matches = geometry.leads(
    board.tracks,
    new Map([[net, [pad, pad]]]),
    (n) => (cost += n),
    'limit',
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0].start, pad);
  assert.equal(matches[0].end, undefined);
  assert.ok(cost > 0);
  const many = new Map([[net, Array.from({ length: 1000 }, () => pad)]]);
  const misses = Array.from({ length: 128 }, () => ({ ...track, start: { x: 0, y: 0 } }));
  assert.throws(
    () => geometry.leads(misses, many, () => assert.fail('Partial work'), 'limit'),
    /limit/,
  );
  let replay = 0;
  assert.deepEqual(
    geometry.leads(board.tracks, new Map([[net, [pad, pad]]]), (n) => (replay += n), 'limit'),
    matches,
  );
  assert.equal(replay, cost);
  for (let i = 0; i < 512; i++) {
    const a = { x: i / 47, y: 1.25 },
      b = i % 3 ? { x: i / 83, y: 5 } : a,
      c = { x: 1.25, y: i / 81 },
      d = i % 4 ? { x: 4, y: 1.25 } : c;
    assert.equal(
      geometry.segmentDistance(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y),
      segmentDistance(a, b, c, d),
    );
  }
});

test('integer clipping locates boundary points and invalidates probes on scratch reuse', () => {
  installOpenPEKernel(kernel);
  const geometry = layoutKernel!;
  for (const count of [3, 16, 17, 31, 32, 33, 127, 128, 129, 257]) {
    for (const radius of [10, 4_503_599_627_370_495]) {
      const path = Array.from({ length: count }, (_, i) => {
        const angle = (i * 2 * Math.PI) / count;
        const r = i % 2 ? Math.floor(radius / 2) : radius;
        return { X: Math.round(r * Math.cos(angle)), Y: Math.round(r * Math.sin(angle)) };
      });
      for (const ring of [path, path.toReversed()]) {
        const packed = ring.flatMap(({ X, Y }) => [X, Y]);
        const locate = geometry.clipRing(packed);
        packed.fill(0);
        for (const { X, Y } of ring) {
          for (const x of [X, X - Math.sign(X), 0]) {
            assert.equal(locate(x, Y), Clipper.Clipper.PointInPolygon({ X: x, Y }, ring));
          }
        }
      }
    }
  }
  const triangle = [0, 0, 4, 0, 0, 4];
  const first = geometry.clipRing(triangle);
  assert.equal(first(2, 2), -1);
  const shifted = geometry.clipRing(triangle.map((n) => n + 4));
  assert.throws(() => first(1, 1), /Invalid PCB/);
  assert.equal(shifted(1, 1), 0);
  assert.throws(() => shifted(0.5, 1), /Invalid PCB/);
  assert.throws(() => geometry.clipRing([0, 0, 4, 0, 0, NaN]), /Invalid PCB/);
  assert.throws(() => shifted(5, 5), /Invalid PCB/);
  const last = geometry.clipRing(triangle);
  assert.equal(last(1, 1), 1);
  geometry.crossings(sweepEdges([0, 1]), 2, () => assert.fail());
  assert.throws(() => last(1, 1), /Invalid PCB/);
});

function checkSplitContours(vertices?: number[]) {
  const holes = Array.from({ length: 20 }, (_, i) => {
    const x = 10.5 + (i % 6);
    const y = 12.5 + Math.floor(i / 6);
    return [
      { x: x + 0.36, y },
      { x, y: y + 0.36 },
      { x: x - 0.36, y },
      { x, y: y - 0.36 },
    ];
  });
  // The first split has just two probes. The last ring has 127 or 128
  // vertices, so only the second contour reaches the indexing threshold.
  for (const count of [111, 112]) {
    const contour = copperFillContour({ outer: circle(count), holes });
    const path = contour.map(({ x, y }) => ({
      X: Math.round(x * 10_000),
      Y: Math.round(y * 10_000),
    }));
    const expected = clipPaths([path], [], Clipper.ClipType.ctUnion);
    assert.equal(expected.length, 1);
    assert.equal(expected[0].holes.length, holes.length);
    if (vertices) vertices.length = 0;
    assert.deepEqual(clipPaths([path], [], Clipper.ClipType.ctUnion, { mode: 'saved' }), expected);
    if (vertices) assert.deepEqual(vertices, count === 111 ? [193, 160] : [194, 161, 128]);
  }
}

test('saved copper indexes the first outer probe and drops vertices from earlier splits', (t) => {
  installOpenPEKernel(kernel);
  const clipRing = layoutKernel!.clipRing;
  const vertices: number[] = [];
  t.mock.method(layoutKernel!, 'clipRing', (values: readonly number[]) => {
    vertices.push(values.length / 2);
    return clipRing(values);
  });
  checkSplitContours(vertices);
});

test('saved copper sweeps crossing boundaries and keeps collapsed rings empty', (t) => {
  installOpenPEKernel(kernel);
  const calls = t.mock.method(layoutKernel!, 'crossings');
  const strip = [
    { X: 0, Y: 0 },
    { X: 10, Y: 0 },
    { X: 110, Y: 100 },
    { X: 100, Y: 100 },
  ];
  const paths = [strip, strip.map(({ X, Y }) => ({ X: 110 - X, Y })).reverse()];
  const kind = Clipper.ClipType.ctUnion;
  const expected = clipPaths(paths, [], kind);
  assert.equal(expected.length, 1);
  assert.deepEqual(clipPaths(paths, [], kind, { mode: 'saved' }), expected);
  assert.ok(calls.mock.callCount() > 0);
  assert.deepEqual(clipPaths([[strip[0], strip[0], strip[0]]], [], kind, { mode: 'saved' }), []);
});

test('signed pour offsets keep equal-height holes, islands and empty results in Clipper order', () => {
  installOpenPEKernel(kernel);
  checkSignedOffsets();
});

const box = (x: number, y: number, w: number, h: number) =>
  rect(x, y, w, h).map(({ x: X, y: Y }) => ({ X, Y }));

function checkSignedOffsets() {
  const paths = [
    box(-2100, -1700, 4200, 3500),
    ...Array.from({ length: 192 }, (_, i) =>
      box(-2000 + (i % 16) * 250, -1500 + Math.floor(i / 16) * 250, 150, 100).reverse(),
    ),
    box(-1980, -1480, 80, 40),
    box(2300, -1700, 300, 3500),
  ];
  const before = structuredClone(paths);
  const prepare = () => {
    const engine = new Clipper.ClipperOffset(2, 1);
    engine.AddPaths(paths, Clipper.JoinType.jtRound, Clipper.EndType.etClosedPolygon);
    return engine;
  };
  for (const delta of [-2000, -65.5, -25, -0.25, 0.25, 20, 90, 330]) {
    const tree = new Clipper.PolyTree();
    prepare().Execute(tree, delta);
    const expected = Clipper.JS.PolyTreeToExPolygons(tree);
    if (delta === -2000) assert.equal(expected.length, 0);
    if (delta === 0.25) assert.equal(expected.flatMap((region) => region.holes).length, 192);
    assert.deepEqual(offsetCopper(prepare(), delta), expected, 'offset ' + delta);
  }
  assert.deepEqual(paths, before);
}

test('Assembly clips complete surfaces, including coincident holes and collapsed paths', (t) => {
  installOpenPEKernel(kernel);
  const calls = t.mock.method(layoutKernel!, 'crossings');
  const holes = Array.from({ length: 192 }, (_, i) =>
    rect(2 + (i % 16) * 2, 2 + Math.floor(i / 16) * 2, 1, 1),
  );
  const layer = [{ outer: rect(0, 0, 36, 28), holes }];
  const collapsed = [{ outer: rect(0, 0, 0.00001, 0.00001), holes: [] }];
  const mask = [
    { outer: rect(2, 2, 1, 1), holes: [] },
    {
      outer: [
        { x: 0, y: 1 },
        { x: 36, y: 24 },
        { x: 35, y: 26 },
      ],
      holes: [],
    },
    ...collapsed,
  ];
  const original = structuredClone({ layer, mask });
  for (const [subject, clip] of [
    [layer, mask],
    [mask, layer],
    [layer, []],
    [collapsed, []],
    [collapsed, layer],
    [layer, layer],
  ]) {
    assert.deepEqual(
      clipBoardSurface('intersect', subject, clip),
      intersectPolygons(subject, clip),
    );
    assert.deepEqual(clipBoardSurface('subtract', subject, clip), subtractPolygons(subject, clip));
  }
  assert.ok(calls.mock.callCount() > 0);
  assert.deepEqual({ layer, mask }, original);
});

test('integer clipping preserves scanline ties, shared edges, promotions and holes', () => {
  installOpenPEKernel(kernel);
  checkIntegerClips();
});

function checkIntegerClips() {
  // Alternate dense and sparse scanbeams. Some rows exceed the reusable
  // crossing storage, and the following ones must leave earlier points intact.
  const strips = [24, 3, 21].flatMap((count, row) => {
    const y = row * 1600;
    return Array.from({ length: count }, (_, i) => [
      { X: i * 11, Y: y },
      { X: i * 11 + 3, Y: y },
      { X: -i * 11 + 2, Y: y + 1501 },
      { X: -i * 11 - 1, Y: y + 1501 },
    ]);
  });
  const kind = Clipper.ClipType.ctUnion;
  const expected = clipPaths(strips, [], kind);
  assert.ok(expected.length);
  assert.deepEqual(clipPaths(strips, [], kind, { mode: 'pour' }), expected);

  // The distant rectangles have no area in common with the subject. Their
  // scanlines still change a rounded intersection at X = 500 from 215 to 210.
  const target = [box(0, 0, 500, 500)];
  const triangle = [
    { X: 388, Y: 291 },
    { X: 478, Y: 483 },
    { X: 502, Y: 191 },
  ];
  const remote = Array.from({ length: 64 }, (_, i) => box(2000 + 7 * i, i * 10, 3, 7));
  const difference = Clipper.ClipType.ctDifference;
  const mask = [triangle, ...remote];
  const full = clipPaths(target, mask, difference);
  assert.notDeepEqual(full, clipPaths(target, [triangle], difference));
  assert.ok(full[0].outer.some(({ X, Y }) => X === 500 && Y === 210));
  assert.deepEqual(clipPaths(target, mask, difference, { mode: 'pour' }), full);
  // An overlapping chain can extend far beyond the original subject.
  const chain = Array.from({ length: 10 }, (_, i) => box(430 + 158 * i, 50, 165, 280));
  for (const obstacles of [
    [...mask, ...chain],
    [...chain.toReversed(), ...mask, ...remote.map((p) => p.map(({ X, Y }) => ({ X: -X, Y })))],
  ])
    assert.deepEqual(
      clipPaths(target, obstacles, difference, { mode: 'pour' }),
      clipPaths(target, obstacles, difference),
    );

  // Keep more than 64 edges active across staggered promotions. A diagonal
  // swaps neighbours while horizontal cutouts add minima between those rows.
  const ribbons = Array.from({ length: 48 }, (_, index) => {
    const side = Array.from({ length: 23 }, (_, j) => ({
      X: index * 24 + (j % 2) * 4 - 560,
      Y: j * 50 + index,
    }));
    return [...side, ...side.map(({ X, Y }) => ({ X: X + 11, Y })).reverse()];
  });
  const cuts = [
    [
      { X: -610, Y: 22 },
      { X: -580, Y: 22 },
      { X: 580, Y: 1100 },
      { X: 550, Y: 1100 },
    ],
    ...[151, 409, 802].map((y) => box(-350, y, 780, 19)),
  ];
  for (const operation of [Clipper.ClipType.ctDifference, Clipper.ClipType.ctIntersection]) {
    const regions = clipPaths(ribbons, cuts, operation);
    assert.ok(regions.length > ribbons.length);
    assert.deepEqual(clipPaths(ribbons, cuts, operation, { mode: 'pour' }), regions);
  }

  const clip = (kind: Clipper.ClipType, i: number, accelerated: boolean) => {
    const engine = new Clipper.Clipper();
    engine.StrictlySimple = i % 4 === 0;
    const subjects = Array.from({ length: 5 }, (_, j) => {
      const t = (i * 13 + j * 7) % 35;
      return [
        { X: j * 40 - 90, Y: 150 + t },
        { X: -70 + t, Y: -90 + j * 6 },
        { X: -40 + t, Y: -130 },
        { X: 40 + t, Y: -130 },
        { X: 100 - t, Y: 20 + j * 6 },
      ];
    });
    engine.AddPaths(subjects, Clipper.PolyType.ptSubject, true);
    engine.AddPath(
      [
        { X: -20, Y: -15 },
        { X: 20, Y: -15 },
        { X: 20, Y: 10 + i },
        { X: -20, Y: 15 },
      ],
      Clipper.PolyType.ptClip,
      true,
    );
    const tree = new Clipper.PolyTree();
    const fill = i % 3 ? Clipper.PolyFillType.pftNonZero : Clipper.PolyFillType.pftEvenOdd;
    if (accelerated) sweepPolygons(engine, tree, kind, fill);
    else assert.ok(engine.Execute(kind, tree, fill, fill));
    return Clipper.JS.PolyTreeToExPolygons(tree);
  };
  for (const kind of [
    Clipper.ClipType.ctUnion,
    Clipper.ClipType.ctDifference,
    Clipper.ClipType.ctIntersection,
  ])
    for (let i = 0; i < 64; i++)
      assert.deepEqual(clip(kind, i, true), clip(kind, i, false), kind + ' case ' + i);
}

test('a nonadjacent local crossing keeps the complete sweep order across distant masks', (t) => {
  installOpenPEKernel(kernel);
  const ring = (...points: [number, number][]) => points.map(([X, Y]) => ({ X, Y }));
  const subject = [box(-330, -310, 660, 620)];
  // Coincident intersections can require Clipper to exchange a local
  // event with a distant one. Compare the final replay even when the
  // resulting polygon alone cannot distinguish the two orders.
  const mask = [
    ring([27, 320], [30, 320], [-24, -320], [-27, -320]),
    ring([-36, -316], [39, 319], [36, 319]),
    ring([48, 322], [-42, -320], [-45, -320]),
    ring([111, 324], [-105, -316], [-108, -316]),
    ring([-117, -325], [120, 317], [117, 317]),
    ring([7967, -318], [8039, 320], [8036, 320]),
    ring([8075, 323], [7931, -322], [7928, -322]),
    ring([8084, 322], [7922, -315], [7919, -315]),
    ring([7856, -323], [8147, 319], [8144, 319]),
  ];
  for (let i = 0; i < 39; i++) mask.push(box(2000 + 6 * i, 800, 3, 200));
  type Trace = Clipper.Clipper & {
    m_IntersectList: { Pt: Clipper.IntPoint }[];
    ProcessIntersectList(): void;
  };
  const proto = Clipper.Clipper.prototype as Trace;
  const process = proto.ProcessIntersectList;
  let current: Trace | undefined;
  let events: number[] = [];
  t.mock.method(proto, 'ProcessIntersectList', function (this: Trace) {
    if (current !== this) {
      events = [];
      current = this;
    }
    for (const { Pt } of this.m_IntersectList) if (Pt.X < 1000) events.push(Pt.X, Pt.Y);
    process.call(this);
  });
  const difference = Clipper.ClipType.ctDifference;
  const full = clipPaths(subject, mask, difference);
  const expected = events;
  assert.ok(expected.length);
  events = [];
  assert.deepEqual(clipPaths(subject, mask, difference, { mode: 'pour' }), full);
  assert.deepEqual(events, expected);
});

test('independent final pours rejoin before island checks and preserve native board bytes', () => {
  installOpenPEKernel(kernel);
  const source = fixture();
  const [low, high] = source.zones;
  source.zones = (['F.Cu', 'B.Cu'] as const).flatMap((layer, index) => [
    { ...low, id: uid(), layer },
    { ...high, id: uid(), layer, outline: circle(index ? 1920 : 2560) },
  ]);
  const board = ownProjectData(source);
  const plan = planCopperFill(board);
  const serial = solveCopperFill(plan);
  const { pair, finish } = prepareCopperFill(plan, true);
  assert.ok(pair);
  assert.throws(() => finish(), /Missing copper zone/);
  const other = structuredClone(pair[1]).map(clipCopperZone);
  const first = pair[0].map(clipCopperZone);
  const parallel = finish([first, other]);
  assert.deepEqual(parallel, serial);
  const schematic = emptyCircuit();
  assert.equal(serializePCB(parallel, schematic), serializePCB(serial, schematic));
  assert.deepEqual(board, source);
});

for (const name of ['emc-flyback', 'battery-balancer']) {
  test(`${name} independent pours rejoin in priority order with identical native bytes`, async () => {
    installOpenPEKernel(kernel);
    const { readNativeProject } = createRequire(import.meta.url)(
      '../../electron/native-project.cjs',
    );
    const project = projectFromNativeFiles(
      await readNativeProject(`examples/${name}/${name}.kicad_pro`),
    );
    const board = ownProjectData(project.pcb!, undefined, MAX_NATIVE_PCB_NODES);
    const plan = planCopperFill(board, undefined, undefined, pcbFillRuleContext(project));
    const serial = solveCopperFill(plan);
    const { pair, finish } = prepareCopperFill(plan, true);
    if (name === 'battery-balancer') {
      assert.ok(pair && pair[0].length > 1 && pair[1].length > 1);
      const vertices = (polygons: Polygon[]) =>
        polygons.reduce(
          (sum, p) => sum + p.outer.length + p.holes.reduce((n, h) => n + h.length, 0),
          0,
        );
      const sizes = pair.map((jobs) =>
        jobs.reduce(
          (sum, job) =>
            sum +
            vertices(job.region) +
            vertices(job.obstacles) +
            job.priority.reduce(
              (n, item) => n + vertices(Array.isArray(item) ? item : item.polygons),
              0,
            ),
          0,
        ),
      );
      assert.ok(sizes[0] >= sizes[1] && sizes[1] <= 100_000 && sizes[0] + sizes[1] <= 200_000);
    }
    const replies: CopperClipResults | undefined = pair && [
      pair[0].map(clipCopperZone),
      structuredClone(pair[1]).map(clipCopperZone),
    ];
    if (replies) {
      const [local, remote] = replies;
      assert.throws(() => finish([local, remote.slice(1)]), /Missing copper zone/);
      assert.throws(() => finish([local, [...remote, []]]), /Missing copper zone/);
    }
    const prepared = finish(replies);
    assert.deepEqual(prepared, serial);
    assert.equal(
      serializePCB(prepared, project.schematic),
      serializePCB(serial, project.schematic),
    );
    assert.deepEqual(board, project.pcb);
  });
}
