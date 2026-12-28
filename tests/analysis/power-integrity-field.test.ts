import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardZone, Footprint, PCB } from '../../lib/pcb/board';
import { insidePolygon } from '../../lib/pcb/collision';
import { createEmptyPCB } from '../../lib/pcb/layout';
import {
  solvePowerIntegrityDc,
  type PowerIntegrityInput,
} from '../../plugins/power-integrity/domain/dc';

const supply = 'power';
const returnNet = 'ground';
const copperThicknessMm = 0.035;
const currentA = 2;
const trackWidthMm = 0.5;

function fixture(): { board: PCB; input: PowerIntegrityInput } {
  const footprints: Footprint[] = ['source', 'load'].map((id, index) => ({
    id,
    x: index * 10,
    y: 0,
    symbolId: null,
    libraryId: 'Test:Terminal',
    side: 'front',
    rotation: 0,
    graphics: [],
    pads: [supply, returnNet].map((netId, number) => ({
      id: `${id}-${netId}`,
      netId,
      x: 0,
      y: number * 4,
      number: String(number + 1),
      rotation: 0,
      layers: ['F.Cu'],
      size: { x: 0.3, y: 0.3 },
      type: 'smd',
      shape: 'circle',
    })),
  }));
  const board: PCB = {
    ...createEmptyPCB(),
    nets: [
      { id: supply, name: 'VCC' },
      { id: returnNet, name: 'GND' },
    ],
    footprints,
    tracks: [supply, returnNet].map((netId, index) => ({
      id: `track-${netId}`,
      netId,
      layer: 'F.Cu',
      width: trackWidthMm,
      start: { x: 0, y: index * 4 },
      end: { x: 10, y: index * 4 },
    })),
  };
  return {
    board,
    input: {
      sourceSupplyPadId: 'source-power',
      sourceReturnPadId: 'source-ground',
      sourceVoltageV: 3.3,
      loads: [{ supplyPadId: 'load-power', returnPadId: 'load-ground', currentA }],
      copperThicknessMm,
    },
  };
}

function zone(id: string, left: number, right: number): BoardZone {
  const points = [
    { x: left, y: -0.5 },
    { x: right, y: -0.5 },
    { x: right, y: 0.5 },
    { x: left, y: 0.5 },
  ];
  return {
    id,
    netId: supply,
    layer: 'F.Cu',
    outline: points,
    clearance: 0.2,
    minThickness: 0.2,
    thermalGap: 0.2,
    thermalBridge: 0.3,
    filledPolygons: [{ points }],
  };
}

function close(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≠ ${expected}`);
}

test('analytical field segments use the same voltages and cross sections as the DC solve', () => {
  const { board, input } = fixture();
  board.tracks.push({
    ...board.tracks[0],
    id: 'floating',
    start: { x: 12, y: 0 },
    end: { x: 14, y: 0 },
  });
  const before = structuredClone(board);
  const ordinary = solvePowerIntegrityDc(board, input);
  const { field, ...numerical } = solvePowerIntegrityDc(board, input, { includeField: true });
  assert.equal(Object.hasOwn(ordinary, 'field'), false);
  assert.deepEqual(numerical, ordinary);
  assert.ok(field);
  assert.deepEqual(field.cells, []);
  assert.equal(field.tracks.length, 2);
  const load = ordinary.loads[0];
  for (const [index, track] of field.tracks.entries()) {
    assert.deepEqual(track.start, before.tracks[index].start);
    assert.deepEqual(track.end, before.tracks[index].end);
    assert.equal(track.widthMm, trackWidthMm);
    assert.equal(track.startDeviationV, 0);
    close(
      track.endDeviationV,
      track.netId === supply ? input.sourceVoltageV - load.supplyVoltageV : load.returnVoltageV,
    );
    close(track.currentDensityAmm2, currentA / (trackWidthMm * copperThicknessMm));
  }
  field.tracks[0].start.x = -12;
  assert.deepEqual(board, before);
});

test('sheet field reports physical face density and omits disconnected copper', () => {
  const { board, input } = fixture();
  board.tracks = board.tracks.filter(({ netId }) => netId !== supply);
  board.zones = [zone('sheet', -0.2, 10.2), zone('floating', 15, 18)];
  const { field } = solvePowerIntegrityDc(board, input, { includeField: true });
  assert.ok(field);
  const sheet = field.cells;
  assert.ok(sheet.length > 4);
  assert.ok(sheet.every(({ layer, netId }) => layer === 'F.Cu' && netId === supply));
  assert.ok(sheet.every(({ rings }) => rings.flat().every(({ x }) => x <= 10.2)));
  const cellsInSeries = sheet.filter(({ rings }) => rings[0].every(({ x }) => x >= 2 && x <= 8));
  assert.ok(cellsInSeries.length > 2);
  for (const cell of cellsInSeries) {
    assert.ok(cell.deviationV > 0);
    assert.notEqual(cell.currentDensityAmm2, null);
    close(cell.currentDensityAmm2!, currentA / (1 * copperThicknessMm), 1e-7);
  }
});

test('sheet field contours preserve an accepted mechanical drill inside a mesh cell', () => {
  const { board, input } = fixture();
  board.tracks = board.tracks.filter(({ netId }) => netId !== supply);
  board.zones = [zone('sheet', -0.2, 10.2)];
  const center = { x: 4.5, y: 0 };
  const source = board.footprints[0];
  board.footprints.push({
    ...source,
    ...center,
    id: 'mechanical',
    pads: [
      {
        ...source.pads[0],
        id: 'drill',
        type: 'np_thru_hole',
        netId: null,
        drill: 0.2,
      },
    ],
  });
  const { field } = solvePowerIntegrityDc(board, input, { includeField: true });
  assert.ok(field);
  assert.ok(field.cells.some(({ rings }) => rings.length > 1));
  assert.ok(
    field.cells.every(({ rings: [outer, ...holes] }) => !insidePolygon(center, { outer, holes })),
  );
  assert.ok(
    field.cells.some(({ rings: [outer, ...holes] }) =>
      insidePolygon({ x: center.x, y: 0.3 }, { outer, holes }),
    ),
  );
});

test('requested mesh pitch refines the solved copper cells and preserves the default', () => {
  const { board, input } = fixture();
  board.tracks = board.tracks.filter(({ netId }) => netId !== supply);
  board.zones = [zone('sheet', -0.2, 10.2)];
  const before = structuredClone(board);
  const options = { includeField: true };
  const automatic = solvePowerIntegrityDc(board, input, options);
  assert.equal(automatic.meshPitchMm, 1);
  assert.deepEqual(solvePowerIntegrityDc(board, { ...input, meshPitchMm: 1 }, options), automatic);
  const refined = solvePowerIntegrityDc(board, { ...input, meshPitchMm: 0.50004 }, options);
  assert.equal(refined.meshPitchMm, 0.5);
  assert.ok(automatic.field && refined.field);
  assert.ok(refined.field.cells.length > 3 * automatic.field.cells.length);
  assert.deepEqual(refined.field.tracks, automatic.field.tracks);
  for (const {
    rings: [outer],
  } of refined.field.cells) {
    const xs = outer.map(({ x }) => x);
    const ys = outer.map(({ y }) => y);
    assert.ok(Math.max(...xs) - Math.min(...xs) <= 0.5 + 1e-10);
    assert.ok(Math.max(...ys) - Math.min(...ys) <= 0.5 + 1e-10);
  }
  assert.deepEqual(board, before);
});

test('an explicit mesh outside the range or grid budget fails without coarsening', () => {
  const { board, input } = fixture();
  board.tracks = board.tracks.filter(({ netId }) => netId !== supply);
  board.zones = [zone('sheet', -0.2, 36.2)];
  for (const meshPitchMm of [0.09, 10.01, NaN, Infinity])
    assert.throws(
      () => solvePowerIntegrityDc(board, { ...input, meshPitchMm }),
      /Mesh pitch must be between 0.1 and 10 mm/,
    );
  assert.throws(
    () => solvePowerIntegrityDc(board, { ...input, meshPitchMm: 0.1 }, { includeField: true }),
    /3072 grid cells per net.*Increase the mesh pitch/,
  );
  assert.equal(solvePowerIntegrityDc(board, input).meshPitchMm, 1);
});
