import assert from 'node:assert/strict';
import test from 'node:test';
import type { Point } from '../../lib/circuit';
import type { PCB } from '../../lib/pcb/board';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { createPCBRoutedDistance } from '../../lib/pcb/routing/routed-distance';

type Layer = PCB['layers'][number];

function fixture() {
  const board = createEmptyPCB();
  board.layers = ['F.Cu', 'In1.Cu', 'B.Cu'];
  board.nets = [
    { id: 'net1', name: 'OUT' },
    { id: 'net2', name: 'GND' },
  ];
  const pad = (id: string, at: Point, layer: Layer = 'F.Cu', netId = 'net1') => {
    board.footprints.push({
      ...at,
      id: `footprint-${id}`,
      symbolId: null,
      libraryId: 'Test:Pad',
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [
        {
          id,
          number: '1',
          x: 0,
          y: 0,
          rotation: 0,
          type: 'smd',
          shape: 'rect',
          size: { x: 0.8, y: 0.8 },
          netId,
          layers: [layer],
        },
      ],
    });
    return id;
  };
  const trace = (start: Point, end: Point, layer: Layer = 'F.Cu', netId = 'net1') => {
    board.tracks.push({
      id: `trace-${board.tracks.length}`,
      start,
      end,
      width: 0.2,
      netId,
      layer,
    });
  };
  return { board, pad, trace };
}

test('routed distance takes the shortest centerline through a same-layer branch', () => {
  const { board, pad, trace } = fixture();
  const source = pad('source', { x: 5, y: 3 });
  const target = pad('target', { x: 12, y: 0 });
  const otherNet = pad('otherNet', { x: 12, y: 1 }, 'F.Cu', 'net2');
  trace({ x: 0, y: 0 }, { x: 12, y: 0 });
  trace({ x: 5, y: 3 }, { x: 5, y: 0 });
  trace({ x: 5, y: 3 }, { x: 5, y: 6 });
  trace({ x: 5, y: 6 }, { x: 12, y: 6 });
  trace({ x: 12, y: 6 }, { x: 12, y: 0 });
  const measure = createPCBRoutedDistance(board);
  assert.deepEqual(measure([source], [target]), { distanceMm: 10 });
  assert.deepEqual(measure([source, otherNet], [source, target]), { distanceMm: 10 });
  assert.deepEqual(measure([source, target], [source, target]), { distanceMm: 10 });
  assert.ok('reason' in measure([source], [source]));
  assert.ok('reason' in measure([source], [otherNet]));
});

test('routed distance uses exact circular length at a native arc join', () => {
  const { board, pad, trace } = fixture();
  const left = { x: -3, y: 0 };
  const top = { x: 0, y: 3 };
  const right = { x: 3, y: 0 };
  const source = pad('source', left);
  const target = pad('target', { x: 0, y: 5 });
  board.arcTracks = [
    { id: 'arc', start: left, mid: top, end: right, width: 0.2, netId: 'net1', layer: 'F.Cu' },
  ];
  trace(top, { x: 0, y: 5 });
  const result = createPCBRoutedDistance(board)([source], [target]);
  assert.ok('distanceMm' in result);
  assert.ok(Math.abs(result.distanceMm - (1.5 * Math.PI + 2)) < 1e-12);
});

test('routed distance changes layers only through a via within its native span', () => {
  const { board, pad, trace } = fixture();
  const source = pad('source', { x: 0, y: 0 });
  const target = pad('target', { x: 4, y: 3 }, 'B.Cu');
  trace({ x: 0, y: 0 }, { x: 4, y: 0 });
  trace({ x: 4, y: 0 }, { x: 4, y: 3 }, 'B.Cu');
  assert.ok('reason' in createPCBRoutedDistance(board)([source], [target]));
  const via: PCB['vias'][number] = {
    id: 'via',
    x: 4,
    y: 0,
    diameter: 0.65,
    drill: 0.3,
    netId: 'net1',
    span: { kind: 'blind', start: 'F.Cu', end: 'In1.Cu' },
  };
  board.vias.push(via);
  assert.ok('reason' in createPCBRoutedDistance(board)([source], [target]));
  delete via.span;
  assert.deepEqual(createPCBRoutedDistance(board)([source], [target]), { distanceMm: 7 });
});

test('routed distance gives no measurement for disconnected traces or pour-only contact', () => {
  const { board, pad, trace } = fixture();
  const source = pad('source', { x: 0, y: 0 });
  const target = pad('target', { x: 8, y: 0 });
  trace({ x: 0, y: 0 }, { x: 2, y: 0 });
  trace({ x: 6, y: 0 }, { x: 8, y: 0 });
  const points = [
    { x: -1, y: -1 },
    { x: 9, y: -1 },
    { x: 9, y: 1 },
    { x: -1, y: 1 },
  ];
  board.zones.push({
    id: 'pour',
    netId: 'net1',
    layer: 'F.Cu',
    outline: points,
    filledPolygons: [{ points }],
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.3,
  });
  const result = createPCBRoutedDistance(board)([source], [target]);
  assert.ok('reason' in result);
  assert.match(result.reason, /No existing trace path/);
});

test('routed distance reports an overlap without an exact centerline join as unavailable', () => {
  const { board, pad, trace } = fixture();
  const source = pad('source', { x: 0, y: 0 });
  const target = pad('target', { x: 5, y: 0.1 });
  trace({ x: 0, y: 0 }, { x: 3, y: 0 });
  trace({ x: 2, y: 0.1 }, { x: 5, y: 0.1 });
  const result = createPCBRoutedDistance(board)([source], [target]);
  assert.ok('reason' in result);
  assert.match(result.reason, /ambiguous copper contacts/);
});
