import assert from 'node:assert/strict';
import test from 'node:test';
import { createFieldProbe } from '../../plugins/power-integrity/renderer/field-probe';

const square = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

test('a field probe reports the solved cell value and leaves drilled or empty areas clear', () => {
  const probe = createFieldProbe(
    [
      { polygon: { outer: square(0, 0, 4, 4), holes: [square(1, 1, 3, 3)] }, value: 0 },
      { polygon: { outer: square(5, 0, 6, 4), holes: [] }, value: 2 },
    ],
    [],
  );
  assert.equal(probe({ x: 0.5, y: 0.5 }), 0);
  assert.equal(probe({ x: 2, y: 2 }), undefined);
  assert.equal(probe({ x: 4.5, y: 2 }), undefined);
  assert.equal(probe({ x: 5.5, y: 2 }), 2);
});

test('a field probe follows the drawn trace width and interpolates its solved voltage', () => {
  const segment = { start: { x: 0, y: 2 }, end: { x: 4, y: 2 }, widthMm: 0.4 };
  const copper = [{ polygon: { outer: square(0, 0, 4, 4), holes: [] }, value: 10 }];
  const voltage = createFieldProbe(copper, [{ segment, start: 2, end: 6 }]);
  assert.equal(voltage({ x: 1, y: 2.1 }), 3);
  assert.equal(voltage({ x: -0.1, y: 2 }), 2);
  assert.equal(voltage({ x: 1, y: 2.3 }), 10);
  assert.equal(voltage({ x: -0.3, y: 2 }), undefined);

  const density = createFieldProbe(copper, [{ segment, start: 3, end: 3 }]);
  assert.equal(density({ x: 1, y: 2 }), 3);
  assert.equal(density({ x: 3, y: 2 }), 3);

  const drilled = createFieldProbe(
    copper,
    [{ segment, start: 2, end: 6 }],
    [
      {
        line: [
          { x: 1.5, y: 2 },
          { x: 2.5, y: 2 },
        ],
        radius: 0.25,
      },
    ],
  );
  assert.equal(drilled({ x: 2, y: 2 }), undefined);
  assert.equal(drilled({ x: 1.3, y: 2 }), undefined);
  assert.equal(drilled({ x: 1, y: 2 }), 3);
});
