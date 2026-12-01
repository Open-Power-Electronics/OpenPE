import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PARASITICS_DEFAULTS,
  PARASITICS_FREQUENCY_RANGE,
} from '../plugins/layout-parasitics/domain/analysis';
import { measureLayoutParasitics } from '../plugins/layout-parasitics/domain/measurement';
import {
  extractLayoutParasiticsNetwork,
  type LayoutParasiticsNetwork,
} from '../plugins/layout-parasitics/domain/network';
import { simplifyCopperConnections } from '../plugins/layout-parasitics/domain/connection-simplification';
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
    new Set(result.branches.map(({ sourceId }) => sourceId)),
    new Set(board.tracks.map(({ id }) => id)),
  );
  assert.deepEqual(
    result.islands.map(({ ports }) => ports.length),
    [2, 1],
  );
  const [startNode, endNode, isolated] = result.nodes.filter(({ pad }) => pad);
  assert.deepEqual(result.islands[0].ports, [startNode.id, endNode.id]);
  assert.equal(isolated.island, null);
  const startNeighbors = result.branches.filter(
    ({ from, to }) => from === startNode.id || to === startNode.id,
  );
  assert.equal(startNeighbors.length, 2);
  const main = result.branches.find(({ sourceId }) => sourceId === 'direct')!;
  const resistance = (rho * 10) / (0.25 * 0.07);
  const inductance = straightPartialInductance(10, Math.exp(-1.5) * (0.25 + 0.07));
  close(main.resistanceOhm, resistance);
  close(main.selfPartialInductanceNh, inductance);
  const islandNodes = result.nodes
    .filter(({ island }) => island === startNode.island)
    .map(({ id }) => id);
  const preview = simplifyCopperConnections(
    islandNodes,
    result.branches,
    [startNode.id, endNode.id],
    result.frequencyHz,
  );
  assert.equal(
    preview.size,
    2,
    'Series junctions and the open-ended spur collapse in the diagram.',
  );
  const connection = preview.get(startNode.id)?.get(endNode.id);
  assert.ok(connection?.parallelEquivalent);
  assert.equal(preview.get(endNode.id)?.get(startNode.id), connection);
  const otherResistance = (rho * 16) / (0.25 * 0.07);
  const otherRadius = Math.exp(-1.5) * (0.25 + 0.07);
  const otherInductance =
    2 * straightPartialInductance(3, otherRadius) + straightPartialInductance(10, otherRadius);
  const effectiveResistance = (resistance * otherResistance) / (resistance + otherResistance);
  close(connection.resistanceOhm, effectiveResistance);
  close(
    connection.inductanceNh,
    (effectiveResistance / resistance) ** 2 * inductance +
      (effectiveResistance / otherResistance) ** 2 * otherInductance,
  );
  assert.match(result.spice, /^\* n1 = J1 \.include unwanted pad 1 \(start-pad\)$/m);
  assert.doesNotMatch(result.spice, /^\.include/m);
  assert.equal(result.spice.match(/^\.subckt /gm)?.length, 2);
  const lines = result.spice.split('\n');
  for (const { id, from, to, resistanceOhm, inductanceNh } of result.branches) {
    assert.ok(lines.includes(`R${id} ${from} rl${id} ${resistanceOhm}`));
    assert.ok(lines.includes(`L${id} rl${id} ${to} ${inductanceNh * 1e-9}`));
  }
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
    const [island] = net.islands;
    assert.equal(net.branches.length, 10);
    assert.ok(
      net.branches.every(
        ({ inductanceNh, selfPartialInductanceNh }) => inductanceNh > selfPartialInductanceNh,
      ),
    );
    const diagram = simplifyCopperConnections(
      net.nodes.map(({ id }) => id),
      net.branches,
      island.ports,
      frequencyHz,
    );
    const connection = diagram.get(island.ports[0])?.get(island.ports[1]);
    assert.ok(connection);
    close(connection.resistanceOhm, whole.shortestResistanceOhm);
    close(connection.inductanceNh, whole.routeSelfInductanceNh);
  }
});

test('a bent series path includes the signed mutual term of its returning straight section', () => {
  const board = makeBoard();
  const topLeft = { x: 0, y: 3 };
  const topRight = { x: 10, y: 3 };
  board.tracks = [
    track('up', origin, topLeft),
    track('across', topLeft, topRight),
    track('down', finish, topRight),
  ];
  const radius = Math.exp(-1.5) * (0.25 + PARASITICS_DEFAULTS.copperThicknessMm);
  const self = straightPartialInductance(10, radius) + 2 * straightPartialInductance(3, radius);
  // Perpendicular pairs contribute zero. The two opposite 3 mm tracks have
  // the equal-length parallel integral with the 10 mm transverse separation.
  const expected = self - 2 * straightPartialInductance(3, Math.hypot(10, radius));
  const net = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  close(
    net.branches.reduce((sum, branch) => sum + branch.selfPartialInductanceNh, 0),
    self,
  );
  close(
    net.branches.reduce((sum, branch) => sum + branch.inductanceNh, 0),
    expected,
    1e-7,
  );
  const route = measureLayoutParasitics(board, { startId: 'start-pad', endId: 'end-pad' });
  close(route.routeSelfInductanceNh, expected, 1e-7);
});

test('frequency modifies track resistance and self inductance at the expected skin depth', () => {
  const board = makeBoard();
  const width = 0.025;
  const thickness = 0.05;
  const depth = width / 2;
  board.tracks = [track('track', origin, finish, 'F.Cu', width)];
  const frequencyHz = frequencyAtSkinDepth(depth);
  const dc = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: thickness,
  });
  const ac = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: thickness,
    frequencyHz,
  });
  assert.equal(ac.frequencyHz, frequencyHz);
  assert.deepEqual(ac.nodes, dc.nodes);
  closeAtSkinDepth(dc.branches[0], ac.branches[0], width * thickness, depth);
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
  assert.deepEqual(
    new Set(result.branches.map(({ kind }) => kind)),
    new Set(['track', 'via', 'zone']),
  );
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
    result.branches.some(
      ({ kind, from, to }) => kind === 'track' && [from, to].includes(barrel.to),
    ),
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

test('analytical tracks preserve off-center contact lengths and split at a proven interior pad', () => {
  const board = makeBoard();
  board.footprints.push(footprint('middle', { x: 5, y: 0 }));
  board.tracks = [track('long', { x: 0.17, y: 0 }, { x: 9.83, y: 0 })];
  const network = extractLayoutParasiticsNetwork(board, boardOnly, {
    netId,
    copperThicknessMm: 0.07,
  });
  assert.equal(network.islands.length, 1);
  assert.equal(network.branches.length, 2);
  assert.deepEqual(
    network.branches.map(({ sourceId }) => sourceId),
    ['long', 'long'],
  );
  const middle = network.nodes.find(({ pad }) => pad?.id === 'middle-pad')!;
  assert.ok(network.branches.every(({ from, to }) => from === middle.id || to === middle.id));
  for (const branch of network.branches) {
    close(branch.lengthMm, 4.83);
    close(branch.resistanceOhm, (rho * 4.83) / (0.25 * 0.07));
  }
});

test('analytical and meshed tracks do not connect a pad that only touches at a point', () => {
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
  const analytic = extractLayoutParasiticsNetwork(board, boardOnly, { netId });
  assert.deepEqual(analytic.meshLayers, []);
  assertDisconnected(analytic);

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
  assert.equal(trackOnly.branches.length, 8);
  assert.deepEqual(trackOnly.meshLayers, []);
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
  const direct = (rho * 10) / (0.25 * copperThicknessMm);
  const upper = (rho * 16) / (0.5 * copperThicknessMm);
  const expected = (direct * upper) / (direct + upper);
  const input = { startId: 'start-pad', endId: 'end-pad', copperThicknessMm };
  const result = measureLayoutParasitics(board, input);
  assert.equal(result.netName, 'Signal');
  assert.deepEqual(measureLayoutParasitics(board, { ...input, frequencyHz: 0 }), result);
  assert.equal(result.shortestLengthMm, 10);
  close(result.shortestResistanceOhm, direct);
  close(result.equivalentResistanceOhm, expected);
  close(
    result.routeSelfInductanceNh,
    straightPartialInductance(10, Math.exp(-1.5) * (0.25 + copperThicknessMm)),
  );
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
  const acDirect = network.branches.find(({ sourceId }) => sourceId === 'direct')!;
  const acUpper = network.branches.filter(({ sourceId }) => sourceId?.startsWith('upper-'));
  const omegaNh = 2 * Math.PI * frequencyHz * 1e-9;
  const r1 = acDirect.resistanceOhm;
  const x1 = omegaNh * acDirect.inductanceNh;
  const r2 = acUpper.reduce((sum, branch) => sum + branch.resistanceOhm, 0);
  const x2 = omegaNh * acUpper.reduce((sum, branch) => sum + branch.inductanceNh, 0);
  // Independent evaluation of Z1 * Z2 / (Z1 + Z2) as complex arithmetic.
  const productR = r1 * r2 - x1 * x2;
  const productX = r1 * x2 + r2 * x1;
  const sumR = r1 + r2;
  const sumX = x1 + x2;
  const denominator = sumR ** 2 + sumX ** 2;
  const expectedR = (productR * sumR + productX * sumX) / denominator;
  const expectedL = (productX * sumR - productR * sumX) / denominator / omegaNh;
  const [island] = network.islands;
  const diagram = simplifyCopperConnections(
    network.nodes.filter(({ island: id }) => id === island.id).map(({ id }) => id),
    network.branches,
    island.ports,
    frequencyHz,
  );
  const equivalent = diagram.get(island.ports[0])?.get(island.ports[1]);
  assert.ok(equivalent?.parallelEquivalent);
  close(equivalent.resistanceOhm, expectedR);
  close(equivalent.inductanceNh, expectedL);

  const ac = measureLayoutParasitics(board, { ...input, frequencyHz });
  assert.equal(ac.frequencyHz, frequencyHz);
  assert.equal(ac.shortestLengthMm, result.shortestLengthMm);
  close(ac.shortestResistanceOhm, r1);
  close(ac.routeSelfInductanceNh, acDirect.selfPartialInductanceNh);
  close(ac.equivalentResistanceOhm, expectedR, 1e-8);
});

test('terminal measurement solves AC paths across a filled copper mesh', () => {
  const board = makeBoard();
  board.footprints = [footprint('start', { x: 0.5, y: 0.5 }), footprint('end', { x: 1.5, y: 1.5 })];
  board.zones = [zone('sheet', rectangle(0, 0, 2, 2))];
  const frequencyHz = 1e8;
  const input = { startId: 'start-pad', endId: 'end-pad', frequencyHz };
  const network = extractLayoutParasiticsNetwork(board, boardOnly, { netId, frequencyHz });
  const contacts = network.branches.filter(({ lengthMm }) => lengthMm === 0.25);
  const faces = network.branches.filter(({ lengthMm }) => lengthMm === 1);
  assert.equal(contacts.length, 2);
  assert.equal(faces.length, 4);
  for (const face of faces) {
    close(face.resistanceOhm, faces[0].resistanceOhm);
    close(face.selfPartialInductanceNh, faces[0].selfPartialInductanceNh);
  }
  const contactR = contacts[0].resistanceOhm + contacts[1].resistanceOhm;
  const contactL = contacts[0].selfPartialInductanceNh + contacts[1].selfPartialInductanceNh;
  const result = measureLayoutParasitics(board, input);
  // The two identical two-face routes are in parallel between the contacts.
  close(result.equivalentResistanceOhm, contactR + faces[0].resistanceOhm, 1e-8);
  close(result.shortestResistanceOhm, contactR + 2 * faces[0].resistanceOhm);
  close(result.routeSelfInductanceNh, contactL + 2 * faces[0].selfPartialInductanceNh);
  close(result.shortestLengthMm, 2.5);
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
  const copperThicknessMm = PARASITICS_DEFAULTS.copperThicknessMm;
  const traceR = (rho * 5) / (0.25 * copperThicknessMm);
  const traceL = straightPartialInductance(5, Math.exp(-1.5) * (0.25 + copperThicknessMm));
  const barrelR = (rho * board.thickness) / (Math.PI * viaPlatingMm * (0.3 + viaPlatingMm));
  const barrelL = straightPartialInductance(board.thickness, (0.3 + viaPlatingMm) / 2);
  const front = measureLayoutParasitics(board, {
    startId: 'start-pad',
    endId: 'via',
    viaPlatingMm,
  });
  assert.equal(front.endLayer, 'F.Cu');
  assert.equal(front.shortestLengthMm, 5);
  close(front.equivalentResistanceOhm, traceR);
  close(front.routeSelfInductanceNh, traceL);
  const back = measureLayoutParasitics(board, { startId: 'via', endId: 'end-pad', viaPlatingMm });
  assert.equal(back.startLayer, 'F.Cu');
  assert.equal(back.endLayer, 'B.Cu');
  close(back.shortestLengthMm, 5 + board.thickness);
  close(back.equivalentResistanceOhm, traceR + barrelR);
  close(back.routeSelfInductanceNh, traceL + barrelL);
  const frequencyHz = 1e8;
  const ac = measureLayoutParasitics(board, {
    startId: 'via',
    endId: 'end-pad',
    viaPlatingMm,
    frequencyHz,
  });
  assert.equal(ac.shortestLengthMm, back.shortestLengthMm);
  assert.equal(ac.equivalentResistanceOhm, ac.shortestResistanceOhm);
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
