import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  prepareCopperGraph,
  PARASITICS_DEFAULTS,
  PARASITICS_FREQUENCY_RANGE,
} from '../plugins/layout-parasitics/domain/analysis';
import { meshPeec } from '../plugins/layout-parasitics/domain/peec';
import { measureLayoutParasitics } from '../plugins/layout-parasitics/domain/measurement';
import {
  extractLayoutParasiticsNetwork,
  type LayoutParasiticsNetwork,
} from '../plugins/layout-parasitics/domain/network';
import { reduceCopperNetwork } from '../plugins/layout-parasitics/domain/connection-simplification';
import { terminalRouteSpice } from '../plugins/layout-parasitics/domain/spice';
import type { Point } from '../lib/circuit';
import {
  serializePCB,
  type BoardZone,
  type CopperLayer,
  type Footprint,
  type PCB,
} from '../lib/pcb';
import { createEmptyPCB, footprintPoint } from '../lib/pcb-layout';
import { parseKiCadPCB } from '../lib/kicad-pcb';
import { parseProject } from '../lib/project';
import referenceSources from '../lib/reference-examples.json';
import { copperFillContour } from '../lib/pcb-polygons';

const rho = 1.724e-5;
const netId = 'signal';
const origin = { x: 0, y: 0 };
const finish = { x: 10, y: 0 };
const boardOnly = { parts: [] };

function footprint(name: string, at: Point, layer: CopperLayer = 'F.Cu'): Footprint {
  return {
    ...at,
    id: name,
    symbolId: null,
    libraryId: 'Test:Terminal',
    side: layer === 'B.Cu' ? 'back' : 'front',
    rotation: 0,
    graphics: [],
    pads: [
      {
        ...origin,
        id: `${name}-pad`,
        number: '1',
        netId,
        layers: [layer],
        size: { x: 0.8, y: 0.8 },
        type: 'smd',
        shape: 'circle',
        rotation: 0,
      },
    ],
  };
}

function track(
  id: string,
  start: Point,
  end: Point,
  layer: CopperLayer = 'F.Cu',
  width = 0.25,
): PCB['tracks'][number] {
  return { id, start, end, width, layer, netId };
}

function makeBoard(endLayer: CopperLayer = 'F.Cu'): PCB {
  return {
    ...createEmptyPCB(),
    nets: [{ id: netId, name: 'Signal' }],
    footprints: [footprint('start', origin), footprint('end', finish, endLayer)],
  };
}

function close(actual: number, expected: number, tolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= Math.abs(expected) * tolerance,
    `${actual} vs ${expected}`,
  );
}

function straightPartialInductance(length: number, radius: number) {
  return 0.2 * (length * Math.asinh(length / radius) - Math.hypot(length, radius) + radius);
}

type Branch = LayoutParasiticsNetwork['branches'][number];
const permeability = 4e-7 * Math.PI;

function frequencyAtSkinDepth(depthMm: number) {
  return (rho * 1e-3) / (Math.PI * permeability * (depthMm * 1e-3) ** 2);
}

function closeAtSkinDepth(dc: Branch, ac: Branch, area: number, depth: number) {
  // The closed-form diffusion solution at one skin depth yields these factors
  // for resistance and the surviving fraction of internal inductance.
  const resistanceFactor = 1.0856357047503278;
  const retainedInternalFraction = 0.9755888715622834;
  const slabInternalNh = (1e6 * permeability * depth ** 2 * dc.lengthMm) / (3 * area);
  const dcSelfNh = dc.selfPartialInductanceNh;
  const boundedInternalNh = (slabInternalNh * dcSelfNh) / (slabInternalNh + dcSelfNh);
  close(ac.resistanceOhm, dc.resistanceOhm * resistanceFactor);
  close(ac.selfPartialInductanceNh, dcSelfNh - boundedInternalNh * (1 - retainedInternalFraction));
  assert.deepEqual(
    [ac.sourceId, ac.from, ac.to, ac.layers],
    [dc.sourceId, dc.from, dc.to, dc.layers],
  );
}

function rectangle(left: number, top: number, right: number, bottom: number): Point[] {
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

function zone(id: string, points: Point[], layer: CopperLayer = 'F.Cu'): BoardZone {
  return {
    id,
    netId,
    layer,
    outline: points,
    clearance: 0.2,
    minThickness: 0.2,
    thermalGap: 0.2,
    thermalBridge: 0.3,
    filledPolygons: [{ points }],
  };
}

test('copper extraction retains the parallel loop, branches, pad ports and disconnected copper', () => {
  const board = makeBoard();
  const top = { x: 0, y: 3 };
  const corner = { x: 10, y: 3 };
  const [start, end] = board.footprints;
  start.reference = 'J1\n.include unwanted';
  end.reference = 'J2';
  board.footprints.push(footprint('isolated', { x: 20, y: 20 }));
  board.tracks = [
    track('direct', origin, finish),
    track('branch-a', origin, top),
    track('branch-b', top, corner),
    track('branch-c', corner, finish),
    track('stub', corner, { x: 10, y: 7 }),
    track('detached', { x: 0, y: 20 }, { x: 5, y: 20 }),
  ];
  const baseline = structuredClone(board);
  const result = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: 0.07,
  });
  assert.deepEqual(
    extractLayoutParasiticsNetwork(board, boardOnly, {
      netId,
      copperThicknessMm: 0.07,
      frequencyHz: 0,
    }),
    result,
  );
  assert.deepEqual(board, baseline);
  assert.equal(result.netName, 'Signal');
  assert.deepEqual(
    new Set(result.meshLayers.flatMap((layer) => layer.trackIds)),
    new Set(board.tracks.map(({ id }) => id)),
  );
  assert.deepEqual(
    result.islands.map(({ ports }) => ports.length),
    [2, 1],
  );
  const [startNode, endNode, isolated] = result.nodes.filter(({ pad }) => pad);
  assert.deepEqual(result.islands[0].ports, [startNode.id, endNode.id]);
  assert.equal(isolated.island, null);
  const reduced = reduceCopperNetwork(result);
  assert.equal(reduced.ports.length, 2);
  assert.ok(result.branches.every((b) => b.kind === 'zone' && b.sourceId === null));
  // The dangling spur and detached copper cannot create an external port.
  assert.deepEqual(new Set(reduced.ports), new Set([startNode.id, endNode.id]));
  assert.ok(reduced.branches.length > 0);
  assert.match(result.spice, /^\* n1 = J1 \.include unwanted pad 1 \(start-pad\)$/m);
  assert.doesNotMatch(result.spice, /^\.include/m);
  assert.equal(result.spice.match(/^\.subckt /gm)?.length, 2);
  assert.equal(result.spice.match(/^R\d+ /gm)?.length, result.branches.length);
  assert.equal(
    result.spice.match(/^L\d+ /gm)?.length,
    result.islands.reduce((n, island) => n + island.ports.length - 1, 0),
  );
});

test('a branching via connects the two front traces and back trace through one junction', () => {
  const board = makeBoard();
  const junction = { x: 5, y: 0 };
  const lower = { x: 5, y: 4 };
  board.footprints.push(footprint('third', lower, 'B.Cu'));
  board.vias = [{ ...junction, netId, id: 'via', diameter: 0.6, drill: 0.3 }];
  board.tracks = [
    track('a', origin, junction),
    track('b', finish, junction),
    track('c', junction, lower, 'B.Cu'),
  ];
  const net = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  const reduced = reduceCopperNetwork(net);
  assert.equal(reduced.junctions.size, 1);
  const [[id, position]] = [...reduced.junctions];
  assert.deepEqual(position, { ...junction, layer: 'F.Cu', name: 'n1' });
  assert.equal(reduced.branches.length, 3);
  assert.ok(reduced.branches.every((b) => b.from === id || b.to === id));
});

test('splitting unchanged straight copper preserves Net and Terminal R/L at DC and AC', () => {
  const board = makeBoard();
  const endpoints = { startId: 'start-pad', endId: 'end-pad' };
  for (const frequencyHz of [0, 1e8]) {
    board.tracks = [track('whole', origin, finish)];
    const whole = measureLayoutParasitics(board, { ...endpoints, frequencyHz });
    board.tracks = Array.from({ length: 10 }, (_, index) => {
      const start = { x: index, y: 0 };
      const end = { x: index + 1, y: 0 };
      return index % 2 ? track(`part-${index}`, end, start) : track(`part-${index}`, start, end);
    });
    const split = measureLayoutParasitics(board, { ...endpoints, frequencyHz });
    close(split.shortestResistanceOhm, whole.shortestResistanceOhm);
    close(split.routeSelfInductanceNh, whole.routeSelfInductanceNh);
    const net = extractLayoutParasiticsNetwork(board, boardOnly, { netId, frequencyHz });
    const combined = extractLayoutParasiticsNetwork(
      { ...board, tracks: [track('whole', origin, finish)] },
      boardOnly,
      { netId, frequencyHz },
    );
    assert.equal(net.meshLayers.length, 1);
    assert.deepEqual(net.branches, combined.branches);
    assert.deepEqual(net.spice, combined.spice);
    const reduced = reduceCopperNetwork(net);
    assert.equal(reduced.branches.length, 1);
    close(split.equivalentResistanceOhm, whole.equivalentResistanceOhm);
    if (!frequencyHz) close(reduced.branches[0].resistanceOhm, whole.equivalentResistanceOhm, 1e-8);
  }
});

test('a folded mesh path retains its return section without shorting the two elbows', () => {
  const board = makeBoard();
  const a = { x: 0, y: 3 },
    b = { x: 10, y: 3 };
  board.tracks = [track('up', origin, a), track('across', a, b), track('down', finish, b)];
  const net = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  const reduced = reduceCopperNetwork(net);
  assert.equal(reduced.branches.length, 1);
  assert.equal(reduced.junctions.size, 0);
  const route = measureLayoutParasitics(board, { startId: 'start-pad', endId: 'end-pad' });
  assert.ok(route.shortestLengthMm > 14 && route.shortestLengthMm <= 16);
  close(route.equivalentResistanceOhm, reduced.branches[0].resistanceOhm, 1e-8);
  assert.ok(route.routeSelfInductanceNh > 0);
});

test('a narrow meshed trace uses the conducting face width for skin depth', () => {
  const board = makeBoard();
  board.footprints = [];
  const thickness = 0.05,
    width = 0.025;
  board.tracks = [track('narrow', origin, finish, 'F.Cu', width)];
  const dc = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: thickness,
  });
  const full = dc.branches.findIndex(
    (b) => Math.abs((rho * b.lengthMm) / (b.resistanceOhm * thickness) - width) < 1e-10,
  );
  assert.ok(full >= 0);
  const ac = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: thickness,
    frequencyHz: frequencyAtSkinDepth(width / 2),
  });
  assert.deepEqual(ac.nodes, dc.nodes);
  closeAtSkinDepth(dc.branches[full], ac.branches[full], width * thickness, width / 2);
});

test('copper extraction keeps layer changes and untraversed via barrel sections', () => {
  const board = makeBoard('In1.Cu');
  board.layers = ['F.Cu', 'In1.Cu', 'B.Cu'];
  const center = { x: 5, y: 0 };
  const viaPlatingMm = 0.03;
  board.vias = [{ ...center, id: 'via', drill: 0.3, diameter: 0.6, netId }];
  board.tracks = [track('top', origin, center), track('inner', center, finish, 'In1.Cu')];
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId, viaPlatingMm });
  const barrel = result.branches.filter(({ kind }) => kind === 'via');
  const ac = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    viaPlatingMm,
    frequencyHz: frequencyAtSkinDepth(viaPlatingMm),
  }).branches.filter(({ kind }) => kind === 'via');
  assert.deepEqual(
    barrel.map(({ layers }) => layers),
    [
      ['F.Cu', 'In1.Cu'],
      ['In1.Cu', 'B.Cu'],
    ],
  );
  assert.equal(barrel[0].to, barrel[1].from);
  const area = Math.PI * viaPlatingMm * (0.3 + viaPlatingMm);
  for (const [index, branch] of barrel.entries()) {
    assert.equal(branch.sourceId, 'via');
    close(branch.resistanceOhm, (rho * board.thickness) / (2 * area));
    close(branch.selfPartialInductanceNh, straightPartialInductance(board.thickness / 2, 0.165));
    closeAtSkinDepth(branch, ac[index], area, viaPlatingMm);
  }
  assert.equal(result.islands.length, 1);
});

test('a rectangular saved sheet uses common-face cross-section and avoids duplicating coincident track copper', () => {
  const board = makeBoard();
  board.footprints = [];
  board.zones = [zone('sheet', rectangle(0, 0, 4, 1))];
  const bare = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(bare.nodes.length, 4);
  assert.equal(bare.islands.length, 1);
  assert.equal(bare.branches.length, 3);
  const t = PARASITICS_DEFAULTS.copperThicknessMm;
  const ac = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    frequencyHz: frequencyAtSkinDepth(t / 2),
  });
  for (const [index, branch] of bare.branches.entries()) {
    assert.deepEqual(branch.layers, ['F.Cu', 'F.Cu']);
    assert.equal(branch.kind, 'zone');
    assert.equal(branch.sourceId, null);
    assert.equal(branch.lengthMm, 1);
    close(branch.resistanceOhm, rho / t);
    close(branch.selfPartialInductanceNh, straightPartialInductance(1, Math.exp(-1.5) * (1 + t)));
    closeAtSkinDepth(branch, ac.branches[index], t, t / 2);
  }
  board.tracks.push(track('in-plane', { x: 0.4, y: 0.5 }, { x: 3.6, y: 0.5 }));
  const combined = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.deepEqual(combined.branches, bare.branches);
  assert.equal(combined.spice, bare.spice);
  assert.deepEqual(combined.meshLayers, [
    { layer: 'F.Cu', pitchMm: 1, zoneIds: ['sheet'], trackIds: ['in-plane'] },
  ]);
});

test('the sheet, a layer-specific pad, a via and a track on another layer form one network', () => {
  const board = makeBoard('B.Cu');
  board.footprints[0].x = 1;
  board.footprints[0].y = 1;
  const via = { x: 3, y: 1, id: 'bridge', drill: 0.3, diameter: 0.6, netId };
  board.vias = [via];
  board.zones = [zone('front-sheet', rectangle(0, 0, 4, 2))];
  board.tracks = [track('back-track', via, finish, 'B.Cu')];
  const before = structuredClone(board);
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.deepEqual(board, before);
  assert.equal(result.islands.length, 1);
  assert.deepEqual(new Set(result.branches.map(({ kind }) => kind)), new Set(['via', 'zone']));
  const pads = result.nodes.filter(({ pad }) => pad);
  assert.equal(pads.length, 2);
  assert.deepEqual(new Set(result.islands[0].ports), new Set(pads.map(({ id }) => id)));
  const barrel = result.branches.find(({ kind }) => kind === 'via')!;
  assert.deepEqual(barrel.layers, ['F.Cu', 'B.Cu']);
  assert.ok(
    result.branches.some(
      ({ kind, from, to }) => kind === 'zone' && [from, to].includes(barrel.from),
    ),
  );
  assert.ok(
    result.branches.some(({ kind, from, to }) => kind === 'zone' && [from, to].includes(barrel.to)),
  );
  assert.ok(
    result.branches.every(
      (branch) => branch.resistanceOhm > 0 && branch.selfPartialInductanceNh > 0,
    ),
  );
});

test('same-position sheet copper on different layers remains disconnected without a plated connection', () => {
  const board = makeBoard();
  board.footprints = [];
  board.zones = [zone('front', rectangle(0, 0, 4, 1)), zone('back', rectangle(0, 0, 4, 1), 'B.Cu')];
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(result.islands.length, 2);
  assert.equal(result.branches.length, 6);
  for (const { layers } of result.branches) assert.equal(layers[0], layers[1]);
});

test('saved cutouts and mechanical drills remove copper from mesh connectivity', () => {
  const board = makeBoard();
  board.footprints = [];
  const outer = rectangle(0, 0, 4, 3);
  const cutout = rectangle(1, 1, 3, 2);
  const sheet = zone('ring', outer);
  sheet.filledPolygons = [{ points: copperFillContour({ outer, holes: [cutout] }) }];
  board.zones = [sheet];
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(result.islands.length, 1);
  assert.equal(result.nodes.length, 10);
  assert.equal(result.branches.length, 10);

  board.zones = [zone('strip', rectangle(0, 0, 4, 1))];
  const mechanical = footprint('hole', { x: 2, y: 0.5 });
  Object.assign(mechanical.pads[0], { type: 'np_thru_hole', drill: 1.4, netId: null });
  board.footprints = [mechanical];
  const separated = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(separated.islands.length, 2);
  assert.ok(separated.nodes.every(({ pad }) => !pad));
});

test('saved zones join by a shared edge, while corner-only contacts retain separate islands', () => {
  const board = makeBoard();
  board.footprints = [];
  board.zones = [
    zone('first', rectangle(0, 0, 2, 2)),
    zone('edge', rectangle(2, 0, 4, 2)),
    zone('corner', rectangle(4, 2, 6, 4)),
  ];
  const network = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(network.islands.length, 2);
  assert.equal(network.nodes.length, 12);
  assert.equal(network.branches.length, 14);
});

test('footprint pours follow footprint transforms; other-net and inactive pours supply no mesh', () => {
  const board = makeBoard();
  const owner = footprint('owner', { x: 30, y: 20 });
  owner.rotation = 90;
  owner.pads = [];
  owner.zones = [zone('local', rectangle(0, 0, 4, 2))];
  board.footprints = [owner, footprint('contact', footprintPoint(owner, { x: 2, y: 1 }))];
  const other = zone('other', rectangle(0, 0, 5, 2), 'B.Cu');
  other.netId = 'other-net';
  board.nets.push({ id: 'other-net', name: 'Other' });
  const disabled = zone('disabled', rectangle(0, 0, 5, 2), 'B.Cu');
  disabled.fillEnabled = false;
  const unfilled = zone('unfilled', rectangle(0, 0, 5, 2), 'B.Cu');
  delete unfilled.filledPolygons;
  board.zones = [other, disabled, unfilled];
  const network = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  const pad = network.nodes.find(({ pad }) => pad)!;
  assert.equal(pad.pad?.id, 'contact-pad');
  assert.equal(pad.island, 1);
  assert.deepEqual(network.meshLayers, [
    { layer: 'F.Cu', pitchMm: 1, trackIds: [], zoneIds: ['local'] },
  ]);
});

test('surface electrodes split an off-center track at a proven interior pad', () => {
  const board = makeBoard();
  board.footprints.push(footprint('middle', { x: 5, y: 0 }));
  board.tracks = [track('long', { x: 0.17, y: 0 }, { x: 9.83, y: 0 })];
  const network = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: 0.07,
  });
  assert.equal(network.islands.length, 1);
  const reduced = reduceCopperNetwork(network);
  assert.equal(reduced.branches.length, 2);
  assert.deepEqual(network.meshLayers[0].trackIds, ['long']);
  const middle = network.nodes.find(({ pad }) => pad?.id === 'middle-pad')!;
  assert.ok(reduced.branches.every(({ from, to }) => from === middle.id || to === middle.id));
  for (const { from, to, resistanceOhm } of reduced.branches) {
    const contact = network.nodes.find((n) => n.id === (from === middle.id ? to : from))!.pad!;
    close(
      measureLayoutParasitics(board, {
        startId: contact.id,
        endId: middle.pad!.id,
        copperThicknessMm: 0.07,
      }).equivalentResistanceOhm,
      resistanceOhm,
      1e-8,
    );
  }
});

test('straight and branching tracks do not connect a pad that only touches at a point', () => {
  const board = makeBoard();
  board.footprints.push(footprint('tangent', { x: 2, y: 0.525 }));
  board.tracks = [track('main', origin, finish)];
  const assertDisconnected = (net: LayoutParasiticsNetwork) => {
    const start = net.nodes.find(({ pad }) => pad?.id === 'start-pad')!;
    const end = net.nodes.find(({ pad }) => pad?.id === 'end-pad')!;
    const tangent = net.nodes.find(({ pad }) => pad?.id === 'tangent-pad')!;
    assert.ok(start.island);
    assert.equal(end.island, start.island);
    assert.notEqual(tangent.island, start.island);
  };
  const straight = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(straight.meshLayers.length, 1);
  assertDisconnected(straight);

  board.tracks.push(track('branch', { x: 7, y: 0 }, { x: 7, y: 2 }));
  const meshed = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(meshed.meshLayers.length, 1);
  assertDisconnected(meshed);
  assert.throws(
    () => measureLayoutParasitics(board, { startId: 'start-pad', endId: 'tangent-pad' }),
    /disconnected/,
  );
});

test('same-net track overlaps use one drilled sheet, including T joins and coincident tracks', () => {
  const board = makeBoard();
  board.footprints.push(footprint('tee', { x: 5, y: 3 }));
  board.tracks = [track('main', origin, finish), track('branch', { x: 5, y: 0 }, { x: 5, y: 3 })];
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(result.meshLayers.length, 1);
  assert.deepEqual(result.meshLayers[0].zoneIds, []);
  assert.deepEqual(result.meshLayers[0].trackIds, ['main', 'branch']);
  assert.equal(result.islands.length, 1);
  assert.equal(result.islands[0].ports.length, 3);
  assert.ok(result.branches.every(({ kind }) => kind === 'zone'));
  const junctions = (network: LayoutParasiticsNetwork) =>
    network.nodes.flatMap(({ junction }) => (junction ? [junction] : []));
  assert.deepEqual(junctions(result), [{ x: 5, y: 0, layer: 'F.Cu' }]);
  const terminals = { startId: 'start-pad', endId: 'tee-pad' };
  const measured = measureLayoutParasitics(board, terminals);
  assert.ok(measured.equivalentResistanceOhm > 0 && measured.routeSelfInductanceNh > 0);

  board.tracks.push(track('coincident', origin, finish));
  const duplicate = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(duplicate.branches.length, result.branches.length);
  assert.deepEqual(junctions(duplicate), junctions(result));
  assert.deepEqual(measureLayoutParasitics(board, terminals), measured);

  board.zones = [zone('around-fork', rectangle(4, -1, 6, 1))];
  const filled = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.deepEqual(junctions(filled), []);
});

test('an interior crossing is a physical junction only on the same copper layer', () => {
  const board = makeBoard();
  const upper = { x: 5, y: -3 };
  const lower = { x: 5, y: 3 };
  board.footprints.push(footprint('upper', upper), footprint('lower', lower));
  board.tracks = [track('horizontal', origin, finish), track('vertical', upper, lower)];
  const crossing = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  const junctions = crossing.nodes.filter(({ junction }) => junction);
  assert.equal(junctions.length, 1);
  assert.deepEqual(junctions[0].junction, { x: 5, y: 0, layer: 'F.Cu' });
  assert.equal(crossing.islands.length, 1);
  assert.equal(crossing.islands[0].ports.length, 4);

  board.footprints.splice(
    2,
    2,
    footprint('upper', upper, 'B.Cu'),
    footprint('lower', lower, 'B.Cu'),
  );
  board.tracks[1] = track('vertical', upper, lower, 'B.Cu');
  const stacked = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.ok(stacked.nodes.every(({ junction }) => !junction));
  assert.deepEqual(
    stacked.islands.map(({ ports }) => ports.length),
    [2, 2],
  );
});

test('rotated and unequal-width traces cannot bypass a T, crossing or central pad', () => {
  const center = { x: 10.123, y: 10.395 };
  const point = (angle: number, length: number) => ({
    x: center.x + length * Math.cos((angle * Math.PI) / 180),
    y: center.y + length * Math.sin((angle * Math.PI) / 180),
  });
  for (const angle of [0, 30, 45, 55, 135])
    for (const width of [0.2, 0.35, 0.6])
      for (const offset of [45, 90])
        for (const shape of ['T', 'X', 'pad']) {
          if (offset !== 90 && shape === 'pad') continue;
          const a = point(angle, 3.8),
            b = point(angle + 180, 3.5);
          const c = point(angle + offset, 3.3);
          const d = shape === 'X' ? point(angle + offset + 180, 3.6) : center;
          const board = makeBoard();
          board.footprints = (shape === 'T' ? [a, b, c] : [a, b, c, d]).map((p, i) => {
            const part = footprint('J' + i, p);
            part.pads[0].size = { x: 1, y: 1 };
            return part;
          });
          board.tracks = [
            track('main', a, b, 'F.Cu', width),
            track('arm', c, d, 'F.Cu', width * 0.8),
          ];
          const net = extractLayoutParasiticsNetwork(board, boardOnly, {
            netId,
            frequencyHz: 100000,
          });
          const reduced = reduceCopperNetwork(net);
          const description = [shape, angle, offset, width].join(' / ');
          assert.equal(reduced.junctions.size, shape === 'pad' ? 0 : 1, description);
          const node =
            shape === 'pad'
              ? net.nodes.find((n) => n.pad?.id === 'J3-pad')!.id
              : [...reduced.junctions.keys()][0];
          const ends = reduced.branches.map(({ from, to }) => {
            assert.ok(from === node || to === node, description);
            return from === node ? to : from;
          });
          assert.equal(ends.length, shape === 'X' ? 4 : 3, description);
          assert.deepEqual(
            ends.sort(),
            reduced.ports.filter((id) => id !== node).sort(),
            description,
          );
        }
});

test('stale nets, invalid geometry and over-budget meshes fail visibly', () => {
  const board = makeBoard();
  const empty = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.deepEqual(empty.branches, []);
  assert.deepEqual(empty.islands, []);
  assert.ok(empty.nodes.every(({ island }) => island === null));
  assert.throws(
    () => extractLayoutParasiticsNetwork(board, boardOnly, { netId: 'gone' }),
    /no longer/,
  );
  assert.throws(
    () => extractLayoutParasiticsNetwork(board, boardOnly, { netId, copperThicknessMm: 0 }),
    /between/,
  );
  board.zones = [zone('dense', rectangle(0, 0, 5, 5))];
  board.zones[0].filledPolygons = Array.from({ length: 400 }, (_, index) => ({
    points: rectangle(index * 2, 20, index * 2 + 0.5, 20.5),
  }));
  assert.throws(
    () => extractLayoutParasiticsNetwork(board, boardOnly, { netId }),
    /copper mesh limit/,
  );
});

test('native LM2596 ground includes both planes, traces and barrels without rewriting PCB bytes', () => {
  const stem = 'lm2596-to220-5-buck';
  const { schematic } = parseProject(referenceSources['reference-lm2596-to220-5-buck']);
  const source = readFileSync(`examples/${stem}/${stem}.kicad_pcb`, 'utf8');
  const { board } = parseKiCadPCB(source, schematic, stem);
  const before = serializePCB(board, schematic);
  const ground = board.nets.find(({ name }) => name === 'GND')!;
  const result = extractLayoutParasiticsNetwork(board, schematic, { netId: ground.id });
  assert.equal(result.islands.length, 1);
  assert.deepEqual(
    result.meshLayers.map(({ layer }) => layer),
    ['F.Cu', 'B.Cu'],
  );
  assert.equal(result.meshLayers.flatMap(({ trackIds }) => trackIds).length, 2);
  assert.equal(result.branches.filter(({ kind }) => kind === 'via').length, 2);
  assert.ok(result.nodes.some(({ pad }) => pad?.reference === 'J2' && pad.number === '2'));
  assert.equal(serializePCB(board, schematic), before);

  const output = board.nets.find(({ name }) => name === '/VOUT')!;
  const trackOnly = extractLayoutParasiticsNetwork(board, schematic, { netId: output.id });
  assert.equal(
    trackOnly.meshLayers.flatMap((m) => m.trackIds).length,
    board.tracks.filter((t) => t.netId === output.id).length,
  );
  assert.equal(reduceCopperNetwork(trackOnly).branches.length, 3);
  assert.deepEqual(
    new Set(trackOnly.nodes.flatMap(({ pad }) => (pad ? [`${pad.reference}.${pad.number}`] : []))),
    new Set(['L1.2', 'J2.1', 'C2.1', 'R1.1']),
  );
});

test('terminal measurement separates the shortest route from parallel copper resistance', () => {
  const board = makeBoard();
  const upperLeft = { x: 0, y: 3 };
  const upperRight = { x: 10, y: 3 };
  board.tracks = [
    track('direct', origin, finish),
    track('upper-left', origin, upperLeft, 'F.Cu', 0.5),
    track('upper-center', upperLeft, upperRight, 'F.Cu', 0.5),
    track('upper-right', upperRight, finish, 'F.Cu', 0.5),
    track('spur', upperRight, { x: 10, y: 7 }),
    track('detached', { x: 0, y: 20 }, { x: 5, y: 20 }),
  ];
  const copperThicknessMm = 0.07;
  const input = { startId: 'start-pad', endId: 'end-pad', copperThicknessMm };
  const result = measureLayoutParasitics(board, input);
  assert.equal(result.netName, 'Signal');
  assert.deepEqual(measureLayoutParasitics(board, { ...input, frequencyHz: 0 }), result);
  const directOnly = measureLayoutParasitics({ ...board, tracks: [board.tracks[0]] }, input);
  assert.ok(result.equivalentResistanceOhm < directOnly.equivalentResistanceOhm);
  assert.ok(result.equivalentResistanceOhm < result.shortestResistanceOhm);
  assert.ok(result.shortestLengthMm > 8 && result.shortestLengthMm <= 10);
  const dc = reduceCopperNetwork(
    extractLayoutParasiticsNetwork(board, boardOnly, { netId, copperThicknessMm }),
  );
  assert.equal(dc.branches.length, 1);
  close(dc.branches[0].resistanceOhm, result.equivalentResistanceOhm, 1e-8);
  assert.deepEqual(terminalRouteSpice(result, 'J1.1\ncontinued', 'J2.1').trimEnd().split('\n'), [
    '* OpenPE copper R/L for shortest route on net Signal',
    '',
    '.subckt openpe_copper_route p1 p2',
    '* p1 = J1.1 continued',
    '* p2 = J2.1',
    `R1 p1 rl1 ${result.shortestResistanceOhm}`,
    `L1 rl1 p2 ${result.routeSelfInductanceNh * 1e-9}`,
    '.ends openpe_copper_route',
  ]);
  const reverse = measureLayoutParasitics(board, {
    ...input,
    startId: input.endId,
    endId: input.startId,
  });
  assert.deepEqual(reverse, result);

  const frequencyHz = 1e8;
  const network = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm,
    frequencyHz,
  });
  const ac = measureLayoutParasitics(board, { ...input, frequencyHz });
  assert.equal(ac.frequencyHz, frequencyHz);
  assert.equal(ac.shortestLengthMm, result.shortestLengthMm);
  assert.ok(ac.equivalentResistanceOhm > result.equivalentResistanceOhm);
  assert.ok(ac.shortestResistanceOhm > result.shortestResistanceOhm);
  assert.equal(reduceCopperNetwork(network).branches.length, 1);
});

test('cut faces preserve the exact DC square count of a narrow bridge across grid translations', () => {
  const board = makeBoard();
  board.footprints[1].x = 1;
  for (const f of board.footprints) f.pads[0].shape = 'rect';
  board.tracks = [track('bridge', origin, { x: 1, y: 0 }, 'F.Cu', 0.4)];
  const settings = { ...PARASITICS_DEFAULTS, meshPitchMm: 0.4 };
  const before = structuredClone(board);
  for (const x of [0, 0.25, 0.5, 0.75])
    for (const y of [0, 0.5]) {
      const { graph, padNodes } = prepareCopperGraph(board, netId, settings, { x, y });
      const a = padNodes.get('start-pad')!,
        b = padNodes.get('end-pad')!;
      assert.ok(graph[a].length >= 4);
      for (const [id, edgeX] of [
        [a, 0.4],
        [b, 0.6],
      ]) {
        const contacts = graph[id];
        for (const edge of contacts) close(edge.segment!.start.x, edgeX);
        close(
          contacts.reduce(
            (s, e) => s + (rho * e.length) / (e.resistance * settings.copperThicknessMm),
            0,
          ),
          0.4,
        );
      }
      const port = meshPeec(graph, [...graph.keys()]).terminal(a, b, 0);
      close(port.resistanceOhm, (rho * 0.2) / (settings.copperThicknessMm * 0.4), 1e-8);
      assert.ok(port.inductanceNh > 0);
    }
  assert.throws(() => prepareCopperGraph(board, netId, settings, { x: 1, y: 0 }), /fractions/);
  assert.deepEqual(board, before);
});

test('overlapping lands retain both ports and use only the shared metal left after drilling', () => {
  const board = makeBoard();
  board.footprints[1].x = 0.3;
  for (const f of board.footprints) f.pads[0].shape = 'rect';
  const drill = footprint('hole', { x: 0.15, y: 0 });
  Object.assign(drill.pads[0], { netId: null, type: 'np_thru_hole', drill: 0.2 });
  board.footprints.push(drill);
  const network = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(network.islands[0].ports.length, 2);
  const contact = network.branches.find((b) => b.from === 'n1' && b.to === 'n2')!;
  assert.ok(contact);
  const area = (rho * network.copperThicknessMm) / contact.resistanceOhm;
  close(area, 0.5 * 0.8 - Math.PI * 0.1 ** 2, 0.002);

  board.footprints[1].x = 0.8;
  drill.x = 0.4;
  const flush = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.equal(flush.branches.length, 1);
  close(flush.branches[0].resistanceOhm, rho / (0.8 - 0.2));
});

test('terminal measurement solves AC paths across a filled copper mesh', () => {
  const board = makeBoard();
  board.footprints = [footprint('start', { x: 0.5, y: 0.5 }), footprint('end', { x: 1.5, y: 1.5 })];
  board.zones = [zone('sheet', rectangle(0, 0, 2, 2))];
  const frequencyHz = 1e8;
  const input = { startId: 'start-pad', endId: 'end-pad', frequencyHz };
  const network = extractLayoutParasiticsNetwork(board, boardOnly, { netId, frequencyHz });
  const ports = new Set(network.nodes.filter((n) => n.pad).map((n) => n.id));
  const contacts = network.branches.filter((b) => ports.has(b.from) || ports.has(b.to));
  assert.ok(contacts.length > 4);
  assert.ok(contacts.every((b) => b.lengthMm > 0 && b.lengthMm < network.meshLayers[0].pitchMm));
  const result = measureLayoutParasitics(board, input);
  const dc = measureLayoutParasitics(board, { ...input, frequencyHz: 0 });
  assert.ok(result.equivalentResistanceOhm > dc.equivalentResistanceOhm);
  assert.ok(result.equivalentResistanceOhm < result.shortestResistanceOhm);
  assert.ok(result.equivalentInductanceNh > 0);
  assert.ok(result.shortestLengthMm < 2);
  assert.equal(result.shortestLengthMm, dc.shortestLengthMm);
  assert.deepEqual(
    measureLayoutParasitics(board, { ...input, startId: input.endId, endId: input.startId }),
    result,
  );
});

test('terminal measurement resolves a via at its front annulus and follows barrel sections to other layers', () => {
  const board = makeBoard('B.Cu');
  board.thickness = 1.6;
  const center = { x: 5, y: 0 };
  const viaPlatingMm = 0.03;
  board.vias = [{ ...center, id: 'via', drill: 0.3, diameter: 0.6, netId }];
  board.tracks = [track('front', origin, center), track('back', center, finish, 'B.Cu')];
  const barrelR = (rho * board.thickness) / (Math.PI * viaPlatingMm * (0.3 + viaPlatingMm));
  const barrelL = straightPartialInductance(board.thickness, (0.3 + viaPlatingMm) / 2);
  const front = measureLayoutParasitics(board, {
    startId: 'start-pad',
    endId: 'via',
    viaPlatingMm,
  });
  assert.equal(front.endLayer, 'F.Cu');
  assert.ok(front.shortestLengthMm > 3.5 && front.shortestLengthMm <= 5);
  assert.ok(front.equivalentResistanceOhm > 0 && front.routeSelfInductanceNh > 0);
  const back = measureLayoutParasitics(board, { startId: 'via', endId: 'end-pad', viaPlatingMm });
  assert.equal(back.startLayer, 'F.Cu');
  assert.equal(back.endLayer, 'B.Cu');
  close(back.shortestLengthMm, front.shortestLengthMm + board.thickness);
  close(back.equivalentResistanceOhm, front.equivalentResistanceOhm + barrelR, 1e-8);
  close(back.routeSelfInductanceNh, front.routeSelfInductanceNh + barrelL);
  const frequencyHz = 1e8;
  const ac = measureLayoutParasitics(board, {
    startId: 'via',
    endId: 'end-pad',
    viaPlatingMm,
    frequencyHz,
  });
  assert.equal(ac.shortestLengthMm, back.shortestLengthMm);
  assert.ok(ac.equivalentResistanceOhm <= ac.shortestResistanceOhm);
  assert.ok(ac.equivalentResistanceOhm > back.equivalentResistanceOhm);
  assert.ok(ac.routeSelfInductanceNh < back.routeSelfInductanceNh);
  assert.deepEqual(
    measureLayoutParasitics(board, { startId: 'end-pad', endId: 'via', viaPlatingMm }),
    { ...back, startLayer: 'B.Cu', endLayer: 'F.Cu' },
  );
});

test('terminal measurement uses the native LM2596 saved ground plane without changing PCB bytes', () => {
  const stem = 'lm2596-to220-5-buck';
  const { schematic } = parseProject(referenceSources['reference-lm2596-to220-5-buck']);
  const source = readFileSync(`examples/${stem}/${stem}.kicad_pcb`, 'utf8');
  const { board } = parseKiCadPCB(source, schematic, stem);
  const before = serializePCB(board, schematic);
  const groundPad = (reference: string) => {
    const component = schematic.parts.find(({ ref }) => ref === reference)!;
    const footprint = board.footprints.find(({ symbolId }) => symbolId === component.id)!;
    return footprint.pads.find(({ number }) => number === '2')!.id;
  };
  const startId = groundPad('J1');
  const endId = groundPad('J2');
  const result = measureLayoutParasitics(board, { startId, endId });
  const reverse = measureLayoutParasitics(board, { startId: endId, endId: startId });
  assert.equal(result.netName, 'GND');
  assert.ok(result.shortestLengthMm > 0);
  assert.ok(result.routeSelfInductanceNh > 0);
  assert.ok(result.equivalentResistanceOhm > 0);
  assert.ok(result.equivalentResistanceOhm < result.shortestResistanceOhm);
  assert.deepEqual(reverse, {
    ...result,
    startLayer: result.endLayer,
    endLayer: result.startLayer,
  });
  const ac = measureLayoutParasitics(board, { startId, endId, frequencyHz: 1e8 });
  assert.equal(ac.shortestLengthMm, result.shortestLengthMm);
  assert.ok(ac.equivalentResistanceOhm > result.equivalentResistanceOhm);
  assert.ok(ac.routeSelfInductanceNh < result.routeSelfInductanceNh);
  assert.equal(serializePCB(board, schematic), before);
});

test('terminal measurement rejects stale, unassigned, mixed, non-copper and disconnected endpoints', () => {
  const board = makeBoard();
  const request = { startId: 'start-pad', endId: 'end-pad' };
  assert.throws(
    () => measureLayoutParasitics(board, { ...request, endId: request.startId }),
    /distinct terminals/,
  );
  assert.throws(
    () => measureLayoutParasitics(board, { ...request, endId: 'gone' }),
    /no longer exists/,
  );
  assert.throws(() => measureLayoutParasitics(board, request), /disconnected/);
  const pad = board.footprints[1].pads[0];
  pad.netId = null;
  assert.throws(() => measureLayoutParasitics(board, request), /same assigned net/);
  board.nets.push({ id: 'other', name: 'Other' });
  pad.netId = 'other';
  assert.throws(() => measureLayoutParasitics(board, request), /same assigned net/);
  pad.netId = netId;
  pad.layers = [];
  assert.throws(() => measureLayoutParasitics(board, request), /modeled copper/);
});

test('network extraction and terminal measurement reject out-of-range frequencies', () => {
  const board = makeBoard();
  board.tracks = [track('direct', origin, finish)];
  const { max } = PARASITICS_FREQUENCY_RANGE;
  const terminals = { startId: 'start-pad', endId: 'end-pad' };
  for (const frequencyHz of [-1, max + 1, NaN, Infinity]) {
    assert.throws(
      () => extractLayoutParasiticsNetwork(board, boardOnly, { netId, frequencyHz }),
      /Frequency must be between/,
    );
    assert.throws(
      () => measureLayoutParasitics(board, { ...terminals, frequencyHz }),
      /Frequency must be between/,
    );
  }
  const atLimit = extractLayoutParasiticsNetwork(board, boardOnly, { netId, frequencyHz: max });
  assert.equal(atLimit.frequencyHz, max);
  assert.ok(
    atLimit.branches[0].resistanceOhm > 0 && atLimit.branches[0].selfPartialInductanceNh > 0,
  );
});

test('an explicit fine pitch passes the former cell and branch limits and preserves the DC port result', () => {
  const board = makeBoard();
  board.footprints = [footprint('start', { x: 1, y: 1 }), footprint('end', { x: 12, y: 12 })];
  board.zones = [zone('sheet', rectangle(0, 0, 13, 13))];
  const meshPitchMm = 0.2;
  const result = extractLayoutParasiticsNetwork(board, boardOnly, { netId, meshPitchMm });
  assert.equal(result.meshLayers[0].pitchMm, meshPitchMm);
  assert.ok(result.nodes.length > 4096 && result.branches.length > 8192);
  const terminal = measureLayoutParasitics(board, {
    startId: 'start-pad',
    endId: 'end-pad',
    meshPitchMm,
  });
  const reduced = reduceCopperNetwork(result);
  assert.equal(reduced.branches.length, 1);
  close(terminal.equivalentResistanceOhm, reduced.branches[0].resistanceOhm, 1e-8);
  close(terminal.equivalentInductanceNh, reduced.branches[0].inductanceNh, 1e-8);
  assert.throws(
    () => extractLayoutParasiticsNetwork(board, boardOnly, { netId, meshPitchMm: 0.08 }),
    /24576 grid cells/,
  );
});
