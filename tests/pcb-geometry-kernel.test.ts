import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import Clipper from 'clipper-lib';
import { sweepCopper } from '../lib/pcb-clearance-sweep';
import { pcbFillRuleContext } from '../lib/pcb-clearance-sources';
import { ownProjectData } from '../lib/immutable-project';
import { projectFromNativeFiles } from '../lib/kicad-project';
import { MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';
import test from 'node:test';
import { emptyCircuit, uid, type Point } from '../lib/circuit';
import { installPCBGeometry, pcbGeometry } from '../lib/pcb-geometry-kernel';
import { linkPCBPadGroups } from '../lib/pcb-connectivity';
import { insidePolygon, polygonEdges, segmentDistance } from '../lib/pcb-collision';
import { createPCBInteractiveDrag } from '../lib/pcb-interactive-drag';
import { createPCBRouteBudget, createPCBRouter, createPCBRouterSession } from '../lib/pcb-routing';
import { createEmptyPCB } from '../lib/pcb-layout';
import {
  clipCopperZone,
  copperFillContour,
  fillCopperZones,
  planCopperFill,
  prepareCopperFill,
  solveCopperFill,
  type Polygon,
} from '../lib/pcb-polygons';
import { serializePCB } from '../lib/pcb';

const moduleBytes = Uint8Array.from(readFileSync('public/pcb-geometry.wasm'));
const kernel = new WebAssembly.Module(moduleBytes);
const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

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
  const outline = Array.from({ length: 640 }, (_, i) => {
    const a = (2 * Math.PI * i) / 640;
    return { x: 13 + 6 * Math.cos(a), y: 15 + 6 * Math.sin(a) };
  });
  pcb.zones = [zone, { ...zone, id: uid(), priority: 1, netId, outline }];
  return pcb;
}

function exercise(board: ReturnType<typeof fixture>) {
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
  installPCBGeometry(kernel);
  const geometry = pcbGeometry!;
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
    () => installPCBGeometry(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))),
    /Invalid PCB/,
  );
  assert.equal(pcbGeometry, geometry);
});

test('large airwire batches charge the exact cross-island work before returning any edges', () => {
  installPCBGeometry(kernel);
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
  assert.equal(pcbGeometry!.airwires([pads(1000), pads(2001)], reject, reject), false);
  assert.equal(pcbGeometry!.airwires([pads(1), pads(5)], reject, reject), false);
  const chain = pads(36).map((pad) => [pad]);
  const nested = pads(64).map((pad, i) => [{ ...pad, x: (i * 17) % 64 }]);
  const links: number[][] = [];
  pcbGeometry!.airwires(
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
  assert.throws(() => pcbGeometry!.airwires(islands, () => {}, reject), /Invalid PCB/);
});

test('Rust checks every board ring in order with the same signed work through holes and ties', () => {
  installPCBGeometry(kernel);
  const geometry = pcbGeometry!;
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
  installPCBGeometry(kernel);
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

test('scanbeams keep tied X positions stable and never publish a partial list on overflow', () => {
  installPCBGeometry(kernel);
  const geometry = pcbGeometry!;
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
      geometry.crossings(xs, xs.length, (a, b) => actual.push(a, b)),
      true,
    );
    assert.deepEqual(actual, expected);
  }
  const oversized = Array.from({ length: 1001 }, (_, i) => -i);
  assert.equal(
    geometry.crossings(oversized, oversized.length, () => assert.fail('Partial scanbeam')),
    false,
  );
  assert.throws(() => geometry.crossings([NaN, 2], 2, () => assert.fail()), /Invalid PCB/);
  assert.equal(
    geometry.crossings([2, 1], 2, (a, b) => assert.deepEqual([a, b], [0, 1])),
    true,
  );
});

test('sparse crossings across a long ordered span stay in the Rust sweep in pass order', () => {
  installPCBGeometry(kernel);
  const xs = Array.from({ length: 6000 }, (_, i) => i);
  xs[1000] = -1;
  xs[5999] = 4998;
  const actual: number[] = [];
  assert.equal(
    pcbGeometry!.crossings(xs, xs.length, (a, b) => actual.push(a, b)),
    true,
  );
  const expected: number[] = [];
  for (let i = 0; i < 1000; i++) expected.push(999 - i, 1000, 5998 - i, 5999);
  assert.deepEqual(actual, expected);
});

test('route distances, work limits, layer masks and ordered lead results survive kernel reuse', () => {
  installPCBGeometry(kernel);
  const geometry = pcbGeometry!;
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

test('integer clipping preserves scanline ties, shared edges, promotions and holes', () => {
  installPCBGeometry(kernel);
  const clip = (i: number, accelerated: boolean) => {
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
    const kind = i % 2 ? Clipper.ClipType.ctUnion : Clipper.ClipType.ctDifference;
    const fill = i % 3 ? Clipper.PolyFillType.pftNonZero : Clipper.PolyFillType.pftEvenOdd;
    if (accelerated) sweepCopper(engine, tree, kind, fill);
    else assert.ok(engine.Execute(kind, tree, fill, fill));
    return Clipper.JS.PolyTreeToExPolygons(tree);
  };
  for (let i = 0; i < 64; i++) assert.deepEqual(clip(i, true), clip(i, false), 'case ' + i);
});

test('EMC independent final pours rejoin before island checks and produce the same native board', async () => {
  installPCBGeometry(kernel);
  const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
  const project = projectFromNativeFiles(
    await readNativeProject('examples/emc-flyback/emc-flyback.kicad_pro'),
  );
  const board = ownProjectData(project.pcb!, undefined, MAX_NATIVE_PCB_NODES);
  const plan = planCopperFill(board, undefined, undefined, pcbFillRuleContext(project));
  const serial = solveCopperFill(plan);
  const { pair, finish } = prepareCopperFill(plan, true);
  assert.ok(pair);
  assert.throws(() => finish(), /Missing copper zone/);
  const other = clipCopperZone(structuredClone(pair[1]));
  const first = clipCopperZone(pair[0]);
  const parallel = finish([first, other]);
  assert.deepEqual(parallel, serial);
  assert.equal(serializePCB(parallel, project.schematic), serializePCB(serial, project.schematic));
  assert.deepEqual(board, project.pcb);
});
