import { readExampleProject } from '../../scripts/read-example-project';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPCBDisplaySession } from '../../components/layout/pcb-commit-fill';
import {
  displayPositions,
  packDisplayBoard,
  positionDisplayBoard,
  unpackDisplayBoard,
  unpackDisplayZones,
  type DisplayInput,
} from '../../components/layout/pcb-display-input';
import { calculateDisplay, createCopperTriangles } from '../../components/drawing/copper';
import {
  createPCBPresentationAnalysis,
  copperDisplayKey,
  displayedCopperPath,
  savedCopperWork,
  prepareCalculatedDisplay,
  preparePCBTrackCandidate,
  preparePCBTrackPresentation,
  preparePCBZoneOutlinePaths,
  canPrepareFootprintPickup,
  preparePickupAirwires,
  preparePickupContours,
} from '../../components/layout/pcb-presentation-analysis';
import { ProjectCore } from '../../core/project-core';
import { uid } from '../../lib/circuit';
import { isOwnedPCB, ownProjectData } from '../../lib/project/immutable';
import { invalidatePCBFill, type PCB } from '../../lib/pcb/board';
import { analyzePCBConnectivity } from '../../lib/pcb/connectivity';
import type { RuleCheckResult } from '../../lib/design-rule-checks';
import { createEmptyPCB, setPCBTrackProperties } from '../../lib/pcb/layout';
import { filledCopperPolygons, polygonPath } from '../../lib/pcb/polygons';
import { refreshPCBFill } from '../../lib/pcb/fill/solve';
import { createPCBTrackDrag } from '../../lib/pcb/routing/track-drag';
import { projectNativeFiles } from '../../lib/project/model';
import { pcbFillRuleContext } from '../../lib/pcb/clearance-sources';

function fixture() {
  const board = createEmptyPCB();
  const netId = uid();
  board.nets = [{ id: netId, name: 'OUT' }];
  board.footprints = [0, 10].map((x) => ({
    id: uid(),
    symbolId: null,
    reference: `J${x + 1}`,
    value: '',
    libraryId: 'Test:Pad',
    x,
    y: 0,
    rotation: 0,
    side: 'front' as const,
    graphics: [],
    pads: [
      {
        id: uid(),
        number: '1',
        x: 0,
        y: 0,
        rotation: 0,
        type: 'smd' as const,
        shape: 'rect' as const,
        size: { x: 2, y: 2 },
        netId,
      },
    ],
  }));
  const points = [
    { x: -1, y: 3 },
    { x: 1, y: 3 },
    { x: 1, y: 5 },
    { x: -1, y: 5 },
  ];
  board.zones = [
    {
      id: uid(),
      netId,
      layer: 'F.Cu',
      outline: points,
      clearance: 0.25,
      minThickness: 0.2,
      thermalGap: 0.3,
      thermalBridge: 0.3,
      filledPolygons: [{ points }],
    },
  ];
  return board;
}

test('zone outline paths retain only exact owned shapes and prune committed entries', () => {
  const board = ownProjectData(fixture());
  let calls = 0;
  const render: typeof polygonPath = (polygons) => {
    calls++;
    return polygonPath(polygons);
  };
  const first = preparePCBZoneOutlinePaths(board.zones, new Map(), render);
  assert.equal(calls, board.zones.length);
  const cleared = board.zones.map(({ filledPolygons, ...zone }) => zone);
  const second = preparePCBZoneOutlinePaths(cleared, first.cache, render);
  assert.equal(calls, board.zones.length, 'Fill wrapper changes retain the exact owned outline.');
  assert.deepEqual(second.paths, first.paths);
  const changed = ownProjectData([
    {
      ...cleared[0],
      holes: [
        [
          { x: 1, y: 1 },
          { x: 2, y: 1 },
          { x: 1, y: 2 },
        ],
      ],
    },
  ]);
  const third = preparePCBZoneOutlinePaths(changed, second.cache, render);
  assert.equal(calls, board.zones.length + 1);
  assert.notEqual(third.paths.get(changed[0].id)?.path, first.paths.get(changed[0].id)?.path);
  const moved = ownProjectData([
    {
      ...changed[0],
      outline: changed[0].outline.map((point, i) => (i ? point : { ...point, x: point.x + 1 })),
    },
  ]);
  preparePCBZoneOutlinePaths(moved, third.cache, render);
  assert.equal(
    calls,
    board.zones.length + 2,
    'An actual outline edit recalculates the exact path.',
  );
  assert.equal(preparePCBZoneOutlinePaths([], third.cache, render).cache.size, 0);

  const mutable = structuredClone(changed);
  Object.freeze(mutable[0]);
  Object.freeze(mutable);
  const unowned = preparePCBZoneOutlinePaths(mutable, third.cache, render);
  assert.equal(unowned.cache.size, 0, 'Caller freezing does not qualify for retention.');
  mutable[0].holes![0][0].x += 1;
  const mutated = preparePCBZoneOutlinePaths(mutable, unowned.cache, render);
  assert.notEqual(mutated.paths.get(changed[0].id)?.path, unowned.paths.get(changed[0].id)?.path);
  assert.throws(
    () =>
      preparePCBZoneOutlinePaths(changed, new Map(), () => {
        throw new Error('path failure');
      }),
    /path failure/,
  );
  const retry = preparePCBZoneOutlinePaths(changed, new Map(), render);
  assert.deepEqual(
    retry.paths.get(changed[0].id),
    third.paths.get(changed[0].id),
    'Failed preparation does not seed a cache.',
  );
});

test('coincident board copper outlines paint once and retain full selection targets', () => {
  const [basis] = fixture().zones;
  const triangle = (id: string, points: [number, number][]) => ({
    ...basis,
    id,
    outline: points.map(([x, y]) => ({ x, y })),
  });
  const upper = triangle('upper', [
    [0, 0],
    [4, 2],
    [0, 3],
  ]);
  const lower = triangle('lower', [
    [4, 2],
    [0, 0],
    [4, 0],
  ]);
  const partial = triangle('partial', [
    [6, 3],
    [2, 1],
    [6, 1],
  ]);
  const nearby = triangle('nearby', [
    [0, 1e-10],
    [4, 2 + 1e-10],
    [2, 4],
  ]);
  const otherLayer = { ...lower, id: 'back', layer: 'B.Cu' as const };
  const ruleArea = {
    ...lower,
    id: 'rule',
    keepout: { tracks: false, vias: false, pads: false, copperpour: true, footprints: false },
  };
  const zones = ownProjectData([upper, lower, partial, nearby, otherLayer, ruleArea]);
  const first = preparePCBZoneOutlinePaths(zones, new Map());
  const fullPath = (zone: PCB['zones'][number]) =>
    polygonPath([{ outer: zone.outline, holes: [] }]);
  assert.deepEqual(first.paths.get('upper'), { path: fullPath(upper) });
  assert.deepEqual(first.paths.get('lower'), {
    path: 'M 0 0 L 4 0 L 4 2',
    target: fullPath(lower),
    strokes: [
      [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 2 },
      ],
    ],
  });
  assert.deepEqual(first.paths.get('partial'), {
    path: 'M 6 3 L 4 2 M 2 1 L 6 1 L 6 3',
    target: fullPath(partial),
    strokes: [
      [
        { x: 6, y: 3 },
        { x: 4, y: 2 },
      ],
      [
        { x: 2, y: 1 },
        { x: 6, y: 1 },
        { x: 6, y: 3 },
      ],
    ],
  });
  assert.deepEqual(first.paths.get('back'), { path: fullPath(otherLayer) });
  assert.deepEqual(first.paths.get('rule'), { path: fullPath(ruleArea) });
  assert.deepEqual(first.paths.get('nearby'), { path: fullPath(nearby) });

  const afterRemoval = preparePCBZoneOutlinePaths([zones[1]], first.cache);
  assert.deepEqual(afterRemoval.paths.get('lower'), { path: fullPath(lower) });
});

function counted() {
  const calls = { connectivity: 0, copper: 0 };
  return {
    calls,
    analysis: createPCBPresentationAnalysis({
      connectivity(board) {
        calls.connectivity++;
        return analyzePCBConnectivity(board);
      },
      copper(board) {
        calls.copper++;
        return filledCopperPolygons(board);
      },
    }),
  };
}

test('owned renderer analysis retains successful calculations with independent result containers', () => {
  const board = ownProjectData(fixture());
  const { analysis, calls } = counted();
  const expected = analyzePCBConnectivity(board);
  const first = analysis.connectivity(board);
  assert.deepEqual(first, expected);
  assert.ok(first.edges.length);
  first.edges.pop();
  first.warnings.push('caller');
  const second = analysis.connectivity(board);
  assert.deepEqual(second, expected);
  assert.notEqual(first, second);
  assert.notEqual(first.edges, second.edges);
  assert.throws(() => (second.edges[0].start.x = 999), TypeError);
  const polygons = filledCopperPolygons(board);
  const firstCopper = analysis.copper(board);
  firstCopper.clear();
  const secondCopper = analysis.copper(board);
  assert.deepEqual(secondCopper, polygons);
  assert.notEqual(firstCopper, secondCopper);
  assert.throws(() => (secondCopper.values().next().value![0].outer[0].x = 999), TypeError);
  assert.deepEqual(calls, { connectivity: 1, copper: 1 });
  assert.deepEqual(analysis.connectivity(board), expected);
});

test('footprint positioning reuses saved board triangles and invalidates transformed local copper', () => {
  const basis = ownProjectData(fixture());
  const zone = basis.zones[0];
  prepareCalculatedDisplay(basis, structuredClone(calculateDisplay(basis)));
  const view = createPCBPresentationAnalysis();
  const triangles = createCopperTriangles();
  const saved = view.copper(basis).get(zone.id)!;
  const mesh = triangles(saved);
  assert.equal(displayedCopperPath(saved), polygonPath(saved));
  const copy = structuredClone(saved);
  Object.freeze(copy);
  assert.equal(displayedCopperPath(copy), polygonPath(saved));
  copy[0].outer[0].x += 10;
  assert.equal(displayedCopperPath(copy), polygonPath(copy));
  assert.notEqual(displayedCopperPath(copy), displayedCopperPath(saved));
  const moved = ownProjectData({
    ...basis,
    footprints: basis.footprints.map((fp) => ({ ...fp, x: fp.x + 5 })),
  });
  assert.equal(copperDisplayKey(moved), copperDisplayKey(basis));
  assert.notEqual(copperDisplayKey(Object.freeze({ ...moved })), copperDisplayKey(basis));
  assert.equal(view.copper(moved).get(zone.id), saved);
  assert.equal(triangles(view.copper(moved).get(zone.id)!), mesh);
  assert.deepEqual(view.connectivity(moved), analyzePCBConnectivity(structuredClone(moved)));
  const disabled = ownProjectData({
    ...moved,
    zones: [{ ...zone, fillEnabled: false }],
  });
  assert.notEqual(copperDisplayKey(disabled), copperDisplayKey(basis));
  assert.equal(view.copper(disabled).size, 0);
  const local = (x: number) =>
    ownProjectData({
      ...basis,
      footprints: [{ ...basis.footprints[0], x, zones: [{ ...zone, id: 'local' }] }],
    });
  const first = local(5),
    second = local(8);
  assert.notEqual(copperDisplayKey(first), copperDisplayKey(second));
  assert.deepEqual(view.copper(first), filledCopperPolygons(first));
  assert.deepEqual(view.copper(second), filledCopperPolygons(second));
  assert.notDeepEqual(view.copper(first).get('local'), view.copper(second).get('local'));
  assert.equal(view.copper(basis).get(zone.id), saved);
});

test('mutable and caller-frozen boards recompute after nested geometry changes', () => {
  for (const frozen of [false, true]) {
    const board = fixture();
    if (frozen) Object.freeze(board);
    assert.equal(isOwnedPCB(board), false);
    const { analysis, calls } = counted();
    const before = analysis.connectivity(board);
    const copper = analysis.copper(board);
    board.footprints[1].x += 10;
    board.zones[0].filledPolygons![0].points[0].x -= 1;
    assert.notDeepEqual(analysis.connectivity(board), before);
    assert.notDeepEqual(analysis.copper(board), copper);
    assert.deepEqual(calls, { connectivity: 2, copper: 2 });
  }
});

test('failed connectivity and saved-fill computations remain retryable for an owned board', () => {
  const board = ownProjectData(fixture());
  let connectivity = 0,
    copper = 0;
  const analysis = createPCBPresentationAnalysis({
    connectivity(input) {
      if (++connectivity === 1) throw new Error('Connectivity setup failed.');
      return analyzePCBConnectivity(input);
    },
    copper(input) {
      if (++copper === 1) throw new Error('Saved contours failed.');
      return filledCopperPolygons(input);
    },
  });
  assert.throws(() => analysis.connectivity(board), /Connectivity setup failed/);
  assert.throws(() => analysis.copper(board), /Saved contours failed/);
  assert.deepEqual(analysis.connectivity(board), analyzePCBConnectivity(board));
  assert.deepEqual(analysis.copper(board), filledCopperPolygons(board));
  analysis.connectivity(board);
  analysis.copper(board);
  assert.equal(connectivity, 2);
  assert.equal(copper, 2);
});

test('fill invalidation retains an already empty candidate and clears both saved-fill owners', () => {
  const board = fixture();
  board.footprints[0].zones = [{ ...board.zones[0], id: uid(), filledPolygons: [] }];
  const owned = ownProjectData(board);
  const next = { ...owned, thickness: owned.thickness + 0.1, tracks: [] };
  next.footprints = owned.footprints.map((footprint, index) =>
    index ? footprint : { ...footprint, x: footprint.x + 1 },
  );
  const cleared = invalidatePCBFill(owned, next);
  assert.equal(cleared.zones[0].filledPolygons, undefined);
  assert.equal(cleared.footprints[0].zones![0].filledPolygons, undefined);
  assert.ok(owned.zones[0].filledPolygons);
  for (const candidate of [cleared, ownProjectData(cleared)]) {
    assert.equal(invalidatePCBFill(owned, candidate), candidate);
    assert.equal(invalidatePCBFill(candidate, candidate), candidate);
  }
});

function filledTrackFixture() {
  const board = fixture();
  board.footprints[0].zones = [
    {
      ...board.zones[0],
      id: uid(),
      keepout: { tracks: true, vias: false, pads: true, copperpour: true, footprints: false },
      fillEnabled: false,
    },
  ];
  board.tracks = [
    {
      id: uid(),
      netId: board.nets[0].id,
      layer: 'F.Cu',
      width: 0.3,
      start: { x: -2, y: 0 },
      end: { x: 12, y: 0 },
    },
  ];
  return ownProjectData(board);
}
function trackPose(basis: PCB, y: number, patch: Partial<PCB> = {}) {
  return {
    board: {
      ...basis,
      tracks: basis.tracks.map((track) => ({
        ...track,
        start: { ...track.start, y: track.start.y + y },
        end: { ...track.end, y: track.end.y + y },
      })),
      ...patch,
    },
    error: '',
    changedIds: basis.tracks.map((track) => track.id),
  };
}

test('saved display skips a large board only when neither worker result can be used', () => {
  const board = structuredClone(filledTrackFixture());
  const points = board.zones[0].filledPolygons![0].points;
  const local = board.footprints[0].zones;
  delete board.footprints[0].zones;
  while (points.length < 60_000) points.push(points[0]);
  const assigned = board.tracks[0].netId;
  board.tracks[0].netId = '';
  assert.equal(savedCopperWork(board), 'zones', 'Board contours alone fit the limit.');
  points.push(points[0]);
  assert.equal(packDisplayBoard(board), undefined);
  board.tracks[0].netId = assigned;
  assert.equal(savedCopperWork(board), 'board', 'Airwires can still use the worker.');
  board.zones = [];
  board.footprints[0].zones = local;
  assert.equal(savedCopperWork(board), 'board', 'Include footprint-local contours.');
  board.footprints[0].zones = [];
  assert.equal(packDisplayBoard(board), undefined);
});

test('unsupported airwires send board zones alone unless a footprint transform is needed', () => {
  const board = structuredClone(filledTrackFixture());
  board.tracks[0].netId = '';
  assert.equal(savedCopperWork(board), 'board');
  delete board.footprints[0].zones;
  const request = packDisplayBoard(board);
  assert.ok(request && 'zones' in request.message);
  const input = structuredClone(request.message, { transfer: request.transfer });
  assert.deepEqual(Object.keys(input).sort(), ['boardId', 'zones']);
  const zones = unpackDisplayZones(input.zones);
  assert.deepEqual(zones, board.zones);
  const display = calculateDisplay(zones);
  assert.deepEqual(display, calculateDisplay(board));
  assert.equal(display.connectivity, undefined);
  assert.ok(display.triangles?.get(zones[0].id)?.length);
});

test('display transfers preserve empty, missing and full-precision local and board contours', () => {
  const board = structuredClone(filledTrackFixture());
  const zone = board.zones[0];
  const { filledPolygons: saved, ...unfilled } = zone;
  saved![0].points[0] = { x: -0, y: 1.000001 };
  board.zones.push({ ...unfilled, id: uid() }, { ...unfilled, id: uid(), filledPolygons: [] });
  board.footprints[0].zones![0].filledPolygons![0].island = true;
  const basis = ownProjectData(board);
  const request = packDisplayBoard(basis);
  assert.ok(request);
  const { message, transfer } = request;
  assert.ok('board' in message);
  assert.equal(transfer.length, 3);
  assert.equal(message.board.zones[0].filledPolygons![0], 4);
  assert.equal(message.board.footprints[0].zones![0].filledPolygons![0], -4);
  assert.ok(!('filledPolygons' in message.board.zones[1]));
  assert.equal(message.board.zones[2].filledPolygons!.length, 0);
  const received = structuredClone(message, { transfer });
  assert.ok(transfer.every((buffer) => buffer.byteLength === 0));
  const restored = unpackDisplayBoard(received.board);
  assert.ok(isOwnedPCB(restored));
  assert.deepEqual(restored, board);
  assert.deepEqual(basis, board);
  assert.deepEqual(analyzePCBConnectivity(restored), analyzePCBConnectivity(board));
  const coords = received.board.zones[0].filledPolygons!;
  coords[1] = NaN;
  assert.throws(() => unpackDisplayBoard(received.board), /contours/);
  assert.deepEqual(restored, board, 'The display retains no reference to a transferred buffer.');
  coords[1] = 0;
  coords[0] = 5;
  assert.throws(() => unpackDisplayBoard(received.board), /contours/);
});

test('position display messages keep exact stationary owners and reconstruct the full ordered pose', () => {
  const basis = filledTrackFixture();
  const workerBasis = ownProjectData(structuredClone(basis));
  const [a, b] = basis.footprints;
  const [span] = basis.tracks;
  const moved = { ...a, rotation: 90, x: a.x + 4 };
  const branch = { ...span, id: uid(), end: { x: 4, y: 1 } };
  for (const [footprints, tracks] of [
    [
      [moved, b],
      [span, branch],
    ],
    [
      [b, a],
      [branch, span],
    ],
    [[a], []],
    [basis.footprints, basis.tracks],
  ] as const) {
    const next = ownProjectData({ ...basis, footprints: [...footprints], tracks: [...tracks] });
    const input = displayPositions(basis, next)!;
    assert.deepEqual(Object.keys(input), ['boardId', 'footprints', 'tracks']);
    if (footprints[0] === moved) {
      assert.equal(input.footprints[1], null);
      assert.equal(input.tracks[0], null);
    }
    const restored = positionDisplayBoard(workerBasis, structuredClone(input));
    assert.deepEqual(restored, next);
    assert.equal(restored.zones, workerBasis.zones);
    assert.deepEqual(
      analyzePCBConnectivity(restored),
      analyzePCBConnectivity(structuredClone(next)),
    );
    assert.throws(() => positionDisplayBoard(workerBasis, { ...input, boardId: uid() }));
  }
  assert.equal(displayPositions(basis, Object.freeze({ ...basis })), undefined);
  assert.equal(displayPositions(basis, ownProjectData({ ...basis, zones: [] })), undefined);
  assert.equal(
    displayPositions(basis, ownProjectData({ ...basis, layers: [...basis.layers] })),
    undefined,
  );
  assert.equal(
    displayPositions(basis, ownProjectData({ ...basis, vias: [...basis.vias] })),
    undefined,
  );
  assert.equal(displayPositions(basis, ownProjectData({ ...basis, arcTracks: [] })), undefined);
  const input = displayPositions(basis, basis)!;
  assert.throws(() => positionDisplayBoard(workerBasis, { ...input, tracks: [null, null] }));
});

test('a display channel cannot publish a cancelled or late result under another owned pose', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  class Channel {
    sent: DisplayInput[] = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    closed = false;
    postMessage(input: DisplayInput, transfer: ArrayBuffer[]) {
      this.sent.push(structuredClone(input, { transfer }));
      assert.equal(transfer.length, 'board' in input ? 2 : 'zones' in input ? 1 : 0);
    }
    terminate() {
      this.closed = true;
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: Channel });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  const channels: Channel[] = [];
  const session = createPCBDisplaySession(() => {
    const channel = new Channel();
    channels.push(channel);
    return channel as unknown as Worker;
  });
  t.after(session.dispose);
  const basis = filledTrackFixture();
  const control = new AbortController();
  const reply = (board: PCB) => ({
    data: { boardId: board.id, result: structuredClone(calculateDisplay(board)) },
  });
  const opening = session.open(basis, control.signal);
  const first = channels[0];
  assert.equal(first.sent.length, 1);
  assert.ok('board' in first.sent[0]);
  assert.deepEqual(unpackDisplayBoard(first.sent[0].board), basis);
  first.onmessage!(reply(basis));
  await opening;
  const calculated = createPCBPresentationAnalysis({
    connectivity: () => assert.fail('Expected a prepared pose.'),
    copper: () => assert.fail('Unexpected copper calculation.'),
  });
  assert.deepEqual(calculated.connectivity(basis), analyzePCBConnectivity(basis));
  const pose = (y: number) => ownProjectData(trackPose(basis, y).board);
  const a = pose(3),
    b = pose(1);
  session.position(a);
  assert.deepEqual(first.sent[1], displayPositions(basis, a));
  session.position(b, control.signal);
  assert.equal(first.sent.length, 2);
  first.onmessage!(reply(a));
  await Promise.resolve();
  assert.deepEqual(calculated.connectivity(a), analyzePCBConnectivity(structuredClone(a)));
  session.position(a, control.signal);
  assert.equal(first.sent.length, 2, 'The same prepared pose needs no second display request.');
  session.position(b, control.signal);
  const late = first.onmessage!;
  control.abort();
  const reopening = session.open(basis, new AbortController().signal);
  assert.equal(first.closed, true);
  late(reply(b));
  const second = channels[1];
  second.onmessage!(reply(basis));
  await reopening;
  assert.throws(() => calculated.connectivity(b), /Expected a prepared pose/);
  session.position(b, new AbortController().signal);
  second.onmessage!({ data: { boardId: 'unrelated', result: calculateDisplay(a) } });
  await Promise.resolve();
  assert.equal(second.closed, true);
  assert.throws(() => calculated.connectivity(b), /Expected a prepared pose/);
  assert.deepEqual(createPCBPresentationAnalysis().connectivity(b), analyzePCBConnectivity(b));
  const unavailable = new AbortController();
  const pending = session.open(basis, unavailable.signal);
  unavailable.abort();
  await assert.rejects(pending, /abort/i);
  assert.equal(channels[2].closed, true);
  const unsupported = structuredClone(basis);
  unsupported.tracks[0].netId = '';
  delete unsupported.footprints[0].zones;
  const oneShot = session.open(ownProjectData(unsupported), new AbortController().signal);
  const last = channels[3];
  assert.ok('zones' in last.sent[0]);
  last.onmessage!(reply(unsupported));
  await oneShot;
  assert.equal(last.closed, true, 'No reusable pose can follow a zones-only result.');
});

test('Move and Shove contact preparation is interruptible, owned and independent of fills', () => {
  const caller = Object.freeze(fixture());
  const basis = ownProjectData(structuredClone(caller));
  const before = structuredClone(basis);
  for (const kind of ['move', 'shove'] as const) {
    assert.equal(preparePickupContours(caller, kind).next().done, true);
    assert.equal(canPrepareFootprintPickup(caller), false);
    const work = preparePickupContours(basis, kind);
    assert.equal(work.next().done, false);
    work.return();
    assert.equal(work.next().done, true);
    if (kind === 'move') assert.equal(canPrepareFootprintPickup(basis), false);
    assert.equal([...preparePickupContours(basis, kind)].length, 2);
  }
  assert.equal(preparePickupContours(basis, 'move').next().done, true);
  assert.equal(canPrepareFootprintPickup(basis), true);
  assert.deepEqual(basis, before);
  assert.deepEqual(analyzePCBConnectivity(basis), analyzePCBConnectivity(before));
  const [first, ...rest] = basis.footprints;
  const moved = ownProjectData(
    { ...basis, footprints: [{ ...first, x: first.x + 3, rotation: 90 }, ...rest] },
    basis,
  );
  assert.deepEqual(analyzePCBConnectivity(moved), analyzePCBConnectivity(structuredClone(moved)));
});

test('large contact sets skip speculative preparation after the pad pass', () => {
  const board = fixture();
  const tracks = Array.from({ length: 2047 }, (_, i) => ({
    id: String(i),
    netId: board.nets[0].id,
    start: { x: i, y: 1 },
    end: { x: i + 1, y: 1 },
    width: 0.25,
    layer: 'F.Cu' as const,
  }));
  for (const count of [2046, 2047]) {
    const basis = ownProjectData({ ...board, tracks: tracks.slice(0, count) });
    assert.equal([...preparePickupContours(basis, 'move')].length, 2);
    assert.equal(canPrepareFootprintPickup(basis), count === 2046);
  }
});

test('preparing airwires on pickup neither changes fills nor preselects a drag pose', () => {
  const basis = filledTrackFixture();
  const before = structuredClone(basis);
  const cold = ownProjectData(before);
  assert.notEqual(cold, basis);
  preparePickupAirwires(basis);
  preparePickupAirwires(basis);
  assert.deepEqual(basis, before);
  const [first, ...others] = basis.footprints;
  for (const x of [first.x + 1, first.x - 3, first.x]) {
    const pose = { ...basis, footprints: [{ ...first, x }, ...others] };
    const moved = ownProjectData(invalidatePCBFill(basis, pose), basis);
    assert.deepEqual(analyzePCBConnectivity(moved), analyzePCBConnectivity(structuredClone(moved)));
  }
  const blocked = { ...trackPose(basis, 1), error: 'Blocked.' };
  assert.equal(preparePCBTrackPresentation(basis, blocked), blocked);
  for (const y of [0, -0.5, 0.75, 0]) {
    const pose = preparePCBTrackPresentation(basis, trackPose(basis, y));
    const other = preparePCBTrackPresentation(cold, trackPose(cold, y));
    assert.deepEqual(pose, other);
    assert.deepEqual(analyzePCBConnectivity(pose.board), analyzePCBConnectivity(other.board));
  }
  const caller = Object.freeze(structuredClone(basis));
  preparePickupAirwires(caller);
  caller.tracks[0].start.y++;
  const raw = trackPose(caller, 0.5);
  assert.equal(preparePCBTrackPresentation(caller, raw), raw);
  assert.deepEqual(basis, before);
});

test('track poses retain owned fill-free stationary owners while every board and track stays independent', () => {
  const basis = filledTrackFixture();
  const firstRaw = trackPose(basis, 0.5),
    secondRaw = trackPose(basis, -0.5);
  const first = preparePCBTrackPresentation(basis, firstRaw);
  const second = preparePCBTrackPresentation(basis, secondRaw);
  assert.deepEqual(first.board, ownProjectData(invalidatePCBFill(basis, firstRaw.board), basis));
  assert.deepEqual(second.board, ownProjectData(invalidatePCBFill(basis, secondRaw.board), basis));
  assert.notEqual(first, second);
  assert.notEqual(first.board, second.board);
  assert.notEqual(first.board.tracks, second.board.tracks);
  assert.notEqual(first.board.tracks[0], second.board.tracks[0]);
  assert.equal(second.board.zones, first.board.zones);
  assert.equal(second.board.footprints, first.board.footprints);
  assert.notEqual(second.board.zones, basis.zones);
  assert.notEqual(second.board.footprints, basis.footprints);
  assert.equal(second.board.zones[0].filledPolygons, undefined);
  assert.equal(second.board.footprints[0].zones![0].filledPolygons, undefined);
  assert.equal(second.board.footprints[0].zones![0].keepout, basis.footprints[0].zones![0].keepout);
  assert.equal(second.board.footprints[0].zones![0].fillEnabled, false);
  assert.equal(second.board.footprints[0].zones, first.board.footprints[0].zones);
  assert.equal(second.board.zones[0].outline, basis.zones[0].outline);
  assert.ok(basis.zones[0].filledPolygons);
  assert.ok(basis.footprints[0].zones![0].filledPolygons);
  assert.throws(() => second.board.zones.push(basis.zones[0]), TypeError);
  assert.throws(() => (second.board.footprints[0].x += 1), TypeError);
  secondRaw.board.tracks[0].start.x += 10;
  assert.notEqual(second.board.tracks[0].start.x, secondRaw.board.tracks[0].start.x);
});

test('track properties reuse stationary drag geometry and preserve their own airwires', () => {
  const basis = filledTrackFixture();
  const pose = preparePCBTrackPresentation(basis, trackPose(basis, 0.5));
  const track = basis.tracks[0];
  const raw = setPCBTrackProperties(basis, track.id, { width: track.width * 1.5 });
  const candidate = preparePCBTrackCandidate(basis, raw);
  assert.ok(isOwnedPCB(candidate));
  assert.equal(candidate.footprints, pose.board.footprints);
  assert.equal(candidate.zones, pose.board.zones);
  assert.notEqual(candidate.tracks, pose.board.tracks);
  assert.deepEqual(candidate, invalidatePCBFill(basis, raw));
  const analysis = createPCBPresentationAnalysis();
  analysis.connectivity(pose.board);
  assert.deepEqual(
    analysis.connectivity(candidate),
    analyzePCBConnectivity(structuredClone(candidate)),
  );
  const locked = setPCBTrackProperties(basis, track.id, { locked: true });
  assert.equal(preparePCBTrackCandidate(basis, locked).zones, basis.zones);
  assert.equal(preparePCBTrackCandidate(basis, basis), basis);
});

test('stationary reuse preserves early exits, no-op and lock-only fills, and already fill-free inputs', () => {
  const basis = filledTrackFixture();
  const prepared = preparePCBTrackPresentation(basis, trackPose(basis, 0.5));
  const unchanged = { board: basis, error: '', changedIds: [] };
  assert.equal(preparePCBTrackPresentation(basis, unchanged), unchanged);
  const noOp = preparePCBTrackPresentation(basis, trackPose(basis, 0));
  assert.equal(noOp.board, basis);
  const lockOnly = trackPose(basis, 0, {
    tracks: basis.tracks.map((track) => ({ ...track, locked: true })),
  });
  const locked = preparePCBTrackPresentation(basis, lockOnly);
  assert.equal(locked.board.zones, basis.zones);
  assert.equal(locked.board.footprints, basis.footprints);
  assert.ok(locked.board.zones[0].filledPolygons);
  const alreadyClear = trackPose(basis, 1, {
    zones: prepared.board.zones,
    footprints: prepared.board.footprints,
  });
  const clear = preparePCBTrackPresentation(basis, alreadyClear);
  assert.equal(clear.board.zones, alreadyClear.board.zones);
  assert.equal(clear.board.footprints, alreadyClear.board.footprints);
  const failed = { ...trackPose(basis, 0.75), error: 'Blocked.' };
  assert.equal(preparePCBTrackPresentation(basis, failed), failed);
  for (const frozen of [false, true]) {
    const caller = structuredClone(basis);
    if (frozen) Object.freeze(caller);
    const raw = trackPose(caller, 0.5);
    assert.equal(preparePCBTrackPresentation(caller, raw), raw);
    assert.ok(raw.board.zones[0].filledPolygons);
  }
});

test('changed stationary owners cannot adopt a basis fill-free derivation', () => {
  const basis = filledTrackFixture();
  const warmed = preparePCBTrackPresentation(basis, trackPose(basis, 0.5));
  const changes: [string, Partial<PCB>][] = [
    ['zones', { zones: basis.zones.map((zone) => ({ ...zone, clearance: zone.clearance + 0.1 })) }],
    [
      'footprints',
      {
        footprints: basis.footprints.map((footprint, index) =>
          index ? footprint : { ...footprint, x: footprint.x + 1, rotation: 45 },
        ),
      },
    ],
    ['layers', { layers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] }],
    [
      'vias',
      { vias: [{ id: uid(), netId: basis.nets[0].id, x: 3, y: 0, diameter: 0.8, drill: 0.3 }] },
    ],
    [
      'graphics',
      {
        graphics: [
          ...basis.graphics,
          { id: uid(), layer: 'F.SilkS', width: 0.1, start: { x: 0, y: 0 }, end: { x: 1, y: 1 } },
        ],
      },
    ],
    ['nets', { nets: basis.nets.map((net) => ({ ...net, name: 'Renamed' })) }],
    ['identity', { id: uid() }],
    ['thickness', { thickness: basis.thickness + 0.1 }],
  ];
  for (const [name, patch] of changes) {
    const raw = trackPose(basis, -0.5, patch);
    const next = preparePCBTrackPresentation(basis, raw);
    assert.deepEqual(next.board, ownProjectData(invalidatePCBFill(basis, raw.board), basis), name);
    assert.notEqual(next.board.zones, warmed.board.zones, `${name}: no stationary cache adoption`);
    assert.notEqual(
      next.board.footprints,
      warmed.board.footprints,
      `${name}: package fills are derived anew`,
    );
  }
  const changedBasis = ownProjectData({ ...basis, zones: changes[0][1].zones! }, basis);
  const changed = preparePCBTrackPresentation(changedBasis, trackPose(changedBasis, 0.5));
  assert.notEqual(
    changed.board.zones,
    warmed.board.zones,
    'An independent basis has its own derivation.',
  );
  assert.equal(changed.board.zones[0].clearance, changedBasis.zones[0].clearance);
});

test('failed track detachment cannot poison later stationary retention', () => {
  const basis = filledTrackFixture();
  const invalid = trackPose(basis, 0.5);
  invalid.board.tracks[0].start.x = NaN;
  assert.throws(() => preparePCBTrackPresentation(basis, invalid), /finite/);
  const firstRaw = trackPose(basis, 0.25);
  const first = preparePCBTrackPresentation(basis, firstRaw);
  const secondRaw = trackPose(basis, -0.25);
  const second = preparePCBTrackPresentation(basis, secondRaw);
  assert.deepEqual(first.board, ownProjectData(invalidatePCBFill(basis, firstRaw.board), basis));
  assert.deepEqual(second.board, ownProjectData(invalidatePCBFill(basis, secondRaw.board), basis));
  assert.equal(first.board.zones, second.board.zones);
  assert.equal(first.board.footprints, second.board.footprints);
});

test('candidate accessors cannot substitute stationary owners after invalidation read different geometry', () => {
  const basis = filledTrackFixture();
  const warmed = preparePCBTrackPresentation(basis, trackPose(basis, 0.5));
  const draft = () => {
    const raw = trackPose(basis, -0.5);
    const moved = basis.footprints.map((footprint, index) =>
      index ? footprint : { ...footprint, x: footprint.x + 1 },
    );
    let reads = 0;
    Object.defineProperty(raw.board, 'footprints', {
      enumerable: true,
      get: () => (++reads <= 2 ? moved : basis.footprints),
    });
    return raw;
  };
  const reference = draft();
  const expected = ownProjectData(invalidatePCBFill(basis, reference.board), basis);
  const actual = preparePCBTrackPresentation(basis, draft());
  assert.equal(expected.footprints[0].x, basis.footprints[0].x + 1);
  assert.deepEqual(actual.board, expected);
  assert.notEqual(actual.board.footprints, warmed.board.footprints);
});

test('Proxy reads retain actual stationary edits even when descriptors report the basis owners', () => {
  const basis = filledTrackFixture();
  const warmed = preparePCBTrackPresentation(basis, trackPose(basis, 0.5));
  const draft = (input = basis) => {
    const raw = trackPose(input, -0.5);
    const moved = input.footprints.map((footprint, index) =>
      index ? footprint : { ...footprint, x: footprint.x + 1, value: 'Edited' },
    );
    raw.board = new Proxy(raw.board, {
      get(target, key, receiver) {
        return key === 'footprints' ? moved : Reflect.get(target, key, receiver);
      },
    });
    return raw;
  };
  const reference = draft();
  const expected = ownProjectData(invalidatePCBFill(basis, reference.board), basis);
  const actual = preparePCBTrackPresentation(basis, draft());
  assert.equal(expected.footprints[0].x, basis.footprints[0].x + 1);
  assert.equal(expected.footprints[0].value, 'Edited');
  assert.deepEqual(actual.board, expected);
  assert.notEqual(actual.board.footprints, warmed.board.footprints);
  const next = preparePCBTrackPresentation(basis, trackPose(basis, 0.75));
  assert.equal(next.board.footprints, warmed.board.footprints);

  const coldBasis = ownProjectData(structuredClone(basis));
  const raw = draft(coldBasis);
  const cold = preparePCBTrackPresentation(coldBasis, raw);
  assert.deepEqual(cold.board, ownProjectData(invalidatePCBFill(coldBasis, raw.board), coldBasis));
  const clean = preparePCBTrackPresentation(coldBasis, trackPose(coldBasis, 0.75));
  assert.equal(clean.board.footprints[0].x, coldBasis.footprints[0].x);
  assert.equal(clean.board.footprints[0].value, coldBasis.footprints[0].value);
});

test('EMC dynamic fill preview reuses copper and connectivity and retains Core/native/undo parity', async () => {
  const project = readExampleProject('emc-flyback-demo');
  for (const y of [0.5, -0.5]) {
    const core = new ProjectCore(project);
    const basis = core.getSnapshot().project!.pcb!;
    const fillRules = pcbFillRuleContext(core.getSnapshot().project!);
    const selected = basis.tracks.find(
      (track) => track.id === '55e76c6c-a882-41a3-85b9-455b1a2d200e',
    )!;
    const engine = createPCBTrackDrag(basis, [{ kind: 'track', id: selected.id }], {
      clearance: 0.25,
    });
    const earlier = engine.preview({ x: 0, y: y / 2 });
    assert.equal(earlier.error, '');
    const earlierPrepared = preparePCBTrackPresentation(basis, earlier);
    const raw = engine.preview({ x: 0, y });
    assert.equal(raw.error, '');
    const prepared = preparePCBTrackPresentation(basis, raw);
    assert.equal(isOwnedPCB(prepared.board), true);
    assert.notEqual(prepared.board, raw.board);
    assert.notEqual(prepared.board, earlierPrepared.board);
    assert.notEqual(prepared.board.tracks, earlierPrepared.board.tracks);
    assert.equal(prepared.board.zones, earlierPrepared.board.zones);
    assert.equal(prepared.board.footprints, earlierPrepared.board.footprints);
    assert.deepEqual(prepared.board, invalidatePCBFill(basis, raw.board));
    assert.equal(invalidatePCBFill(basis, prepared.board), prepared.board);
    const projected = refreshPCBFill(basis, prepared.board, true, fillRules);
    assert.equal(isOwnedPCB(projected), true);
    assert.notEqual(projected, prepared.board);
    assert.ok(projected.zones.some((zone) => zone.filledPolygons !== undefined));
    assert.equal(refreshPCBFill(basis, projected, true, fillRules), projected);
    const { analysis, calls } = counted();
    const connectivity = analysis.connectivity(projected);
    assert.deepEqual(connectivity, { edges: [], padCount: 194, warnings: [] });
    analysis.copper(projected);
    assert.equal(core.replaceBoard(projected), true);
    const committed = core.getSnapshot().project!;
    assert.equal(
      committed.pcb === projected,
      true,
      'Core adopts the exact displayed dynamic fill.',
    );
    assert.deepEqual(analysis.connectivity(committed.pcb!), connectivity);
    const report = (await core.query('layout.drc', { boardId: basis.id })) as RuleCheckResult;
    assert.equal(report.complete, true, report.notes.join('\n'));
    analysis.copper(committed.pcb!);
    assert.deepEqual(calls, { connectivity: 1, copper: 1 });
    assert.deepEqual(projectNativeFiles(committed), projectNativeFiles(structuredClone(committed)));
    core.undo();
    assert.equal(core.getSnapshot().project!.pcb, basis);
    assert.deepEqual(analysis.connectivity(basis), { edges: [], padCount: 194, warnings: [] });
    assert.deepEqual(analysis.connectivity(basis), { edges: [], padCount: 194, warnings: [] });
    assert.equal(
      calls.connectivity,
      2,
      'The original saved-fill analysis runs once after undo and retains its successful result.',
    );
  }
});

test('preparation detaches successful local records without trusting caller freeze or accepting invalid global IDs', async () => {
  const project = readExampleProject('emc-flyback-demo');
  const core = new ProjectCore(project);
  const basis = core.getSnapshot().project!.pcb!;
  const board: PCB = {
    ...basis,
    tracks: basis.tracks.map((track, index) =>
      index ? track : { ...track, start: { ...track.start, x: track.start.x + 0.25 } },
    ),
  };
  const raw = { board, error: '', changedIds: [board.tracks[0].id] };
  const prepared = preparePCBTrackPresentation(basis, raw);
  board.tracks[0].start.x += 5;
  assert.notEqual(prepared.board.tracks[0].start.x, board.tracks[0].start.x);
  const caller = Object.freeze(structuredClone(basis));
  assert.equal(preparePCBTrackPresentation(caller, raw), raw);
  const failed = { ...raw, error: 'Blocked.' };
  assert.equal(preparePCBTrackPresentation(basis, failed), failed);
  const invalid = preparePCBTrackPresentation(basis, {
    board: {
      ...basis,
      tracks: prepared.board.tracks.map((track, index) =>
        index ? track : { ...track, id: core.getSnapshot().project!.schematic.id },
      ),
    },
    error: '',
    changedIds: [prepared.board.tracks[0].id],
  });
  assert.equal(
    invalid.board.zones,
    prepared.board.zones,
    'Invalid global data still exercises a stationary cache hit.',
  );
  assert.equal(invalid.board.footprints, prepared.board.footprints);
  assert.throws(() => core.replaceBoard(invalid.board), /duplicate|unique|UUID/i);
  assert.equal(core.getSnapshot().project!.pcb, basis);
});
