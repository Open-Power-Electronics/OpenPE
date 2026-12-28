import assert from 'node:assert/strict';
import test from 'node:test';
import {
  drawingBounds,
  repeatedTerminals,
  translateDrawingSelection,
} from '../../components/parts/component-drawing-geometry';
import type { FootprintDrawing } from '../../lib/footprint-drawing';
import type { SymbolDrawing } from '../../lib/schematic/symbol-drawing';

test('fit and fine nudge follow the actual arc sweep and keep off-grid geometry exact', () => {
  const original: FootprintDrawing = {
    pads: [],
    graphics: [
      {
        kind: 'arc',
        layer: 'F.SilkS',
        width: 0.2,
        start: { x: -1, y: 0 },
        mid: { x: 0, y: -1 },
        end: { x: 1, y: 0 },
      },
    ],
  };
  const bounds = drawingBounds('footprint', original)!;
  assert.ok(Math.abs(bounds.maxY - 0.1) < 1e-10);
  assert.equal(bounds.minY, -1.1);
  original.graphics[0].mid!.x = 0.000001;
  const moved = translateDrawingSelection(
    'footprint',
    original,
    { kind: 'graphic', index: 0 },
    { x: 0.01, y: -0.01 },
  );
  assert.deepEqual(moved.graphics[0].mid, { x: 0.010001, y: -1.01 });
  assert.deepEqual(moved.graphics[0].end, { x: 1.01, y: -0.01 });
  assert.deepEqual(original.graphics[0].mid, { x: 0.000001, y: -1 });
});

test('pin arrays preserve labels, skip occupied numbers and use exact pitch from the original', () => {
  const pins: SymbolDrawing['pins'] = [
    {
      number: '1',
      name: 'Pin_1',
      x: 1.27,
      y: -1.27,
      rotation: 180,
      length: 2.54,
      type: 'input',
      shape: 'clock',
    },
    { number: '3', name: 'CLK', x: 0, y: 0, rotation: 0, length: 2.54 },
  ];
  const copies = repeatedTerminals(pins, 0, 3, { x: 0, y: 2.54 });
  assert.deepEqual(
    copies.map(({ number, name, y }) => [number, name, y]),
    [
      ['2', 'Pin_2', 1.27],
      ['4', 'Pin_4', 3.81],
      ['5', 'Pin_5', 6.35],
    ],
  );
  assert.equal(copies[0].rotation, 180);
  assert.equal(copies[0].shape, 'clock');
  assert.equal(repeatedTerminals(pins, 1, 1, { x: 0, y: -1.27 })[0].name, 'CLK');
  assert.equal(pins.length, 2);
  assert.equal(pins[0].y, -1.27);
  for (const count of [0, -1, 1.2, 255, Infinity])
    assert.throws(() => repeatedTerminals(pins, 0, count, { x: 1, y: 0 }), /copies/);
  for (const x of [0, NaN, 0.00001, Infinity])
    assert.throws(() => repeatedTerminals(pins, 0, 1, { x, y: 0 }), /spacing/);
  assert.throws(() => repeatedTerminals(pins, 0, 1, { x: 100000, y: 0 }), /origin/);
});

test('pad arrays detach IDs and nested properties while keeping mechanical holes unnumbered', () => {
  const pads: FootprintDrawing['pads'] = [
    {
      id: 'existing',
      number: '9',
      x: 1.234567,
      y: 0,
      rotation: 90,
      shape: 'oval',
      type: 'thru_hole',
      size: { x: 2, y: 3 },
      drill: 0.7,
      drillSlot: { axis: 'y', length: 1.8 },
    },
    {
      id: 'hole',
      number: '',
      x: 0,
      y: 4,
      rotation: 0,
      shape: 'circle',
      type: 'np_thru_hole',
      size: { x: 1, y: 1 },
      drill: 1,
    },
  ];
  const copies = repeatedTerminals(pads, 0, 2, { x: -2.5, y: 0.1 });
  assert.deepEqual(
    copies.map(({ number, x, y }) => [number, x, y]),
    [
      ['10', -1.265433, 0.1],
      ['11', -3.765433, 0.2],
    ],
  );
  assert.ok(copies.every((pad) => !('id' in pad)));
  copies[0].drillSlot!.length = 1.7;
  assert.equal(copies[1].drillSlot!.length, 1.8);
  assert.equal(pads[0].drillSlot!.length, 1.8);
  const [hole] = repeatedTerminals(pads, 1, 1, { x: 3, y: 0 });
  assert.equal(hole.number, '');
  assert.equal(hole.id, undefined);
  const moved = translateDrawingSelection(
    'footprint',
    { pads, graphics: [] },
    { kind: 'pad', index: 0 },
    { x: 0.25, y: 0 },
  );
  assert.equal(moved.pads[0].x, 1.484567);
  assert.equal(moved.pads[0].id, 'existing');
  assert.deepEqual(moved.pads[1], pads[1]);
});
