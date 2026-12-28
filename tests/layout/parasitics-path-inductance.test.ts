import assert from 'node:assert/strict';
import test from 'node:test';
import { copperBranchImpedance } from '../../plugins/layout-parasitics/domain/copper-impedance';
import {
  seriesPartialInductanceNh,
  type CopperInductanceElement,
  type CopperInductanceSegment,
} from '../../plugins/layout-parasitics/domain/path-inductance';

function near(actual: number, expected: number, relative = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= relative * Math.abs(expected),
    `${actual} vs ${expected}`,
  );
}

function straightSelfNh(length: number, radius: number) {
  return (
    0.2 *
    (length * Math.log((length + Math.hypot(length, radius)) / radius) -
      Math.hypot(length, radius) +
      radius)
  );
}

type Point = CopperInductanceSegment['start'];
function element(start: Point, end: Point, radiusMm = 0.06359): CopperInductanceElement {
  const length = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  return {
    segment: { start, end, radiusMm, diffusionDepthMm: 0.0175, dcResistanceOhm: 0.002 * length },
    selfPartialInductanceNh: straightSelfNh(length, radiusMm),
  };
}

const point = (x: number, y = 0, z = 0) => ({ x, y, z });

test('known collinear geometry is invariant to arbitrary splits at DC and AC', () => {
  const length = 10;
  const radius = 0.06359;
  const full = element(point(0), point(length), radius);
  const cuts = [0, 0.025, 0.8, 2.6, 7.7, length];
  const split = cuts.slice(1).map((x, index) => element(point(cuts[index]), point(x), radius));
  for (const frequencyHz of [0, 150_000, 100_000_000, 1_000_000_000]) {
    const expected = copperBranchImpedance(
      0.002 * length,
      straightSelfNh(length, radius),
      0.0175,
      frequencyHz,
    ).selfPartialInductanceNh;
    assert.equal(
      seriesPartialInductanceNh([full], frequencyHz),
      seriesPartialInductanceNh(split, frequencyHz),
    );
    near(seriesPartialInductanceNh(split, frequencyHz), expected);
  }
});

test('parallel route segments contribute signed mutual inductance at DC and AC', () => {
  const l = 10;
  const r = 0.06359;
  const distance = 0.45;
  const self = straightSelfNh(l, r);
  const geometricMutual = straightSelfNh(l, Math.hypot(distance, r));
  const first = element(point(0), point(l), r);
  const connector = { selfPartialInductanceNh: 0.42 };
  const forward = element(point(0, distance), point(l, distance), r);
  const backward = element(point(l, distance), point(0, distance), r);
  for (const f of [0, 100_000_000]) {
    const corrected = copperBranchImpedance(0.002 * l, self, 0.0175, f).selfPartialInductanceNh;
    const mutual = (geometricMutual * corrected) / self;
    near(
      seriesPartialInductanceNh([first, connector, forward], f),
      2 * (corrected + mutual) + 0.42,
    );
    near(
      seriesPartialInductanceNh([first, connector, backward], f),
      2 * (corrected - mutual) + 0.42,
    );
  }
});

test('the signed 3D kernel agrees with independent two-dimensional quadrature', () => {
  const first = element(point(0), point(6), 0.09);
  const second = element(point(3, -2, 0.012), point(4.5, 3, 0.012), 0.04);
  // Composite Simpson integration directly along both conductors at 2,048
  // intervals per axis, with agreement to 1e-12 nH at half the resolution.
  const referenceMutualNh = 0.5520546632234431;
  const isolated = first.selfPartialInductanceNh + second.selfPartialInductanceNh;
  near(seriesPartialInductanceNh([first, second], 0), isolated + 2 * referenceMutualNh);

  const reverse = (item: CopperInductanceElement) =>
    element(item.segment!.end, item.segment!.start, item.segment!.radiusMm);
  near(
    seriesPartialInductanceNh([reverse(second), reverse(first)], 0),
    isolated + 2 * referenceMutualNh,
  );
  const perpendicular = element(point(6), point(6, 2), 0.06);
  near(
    seriesPartialInductanceNh([first, perpendicular], 0),
    first.selfPartialInductanceNh + perpendicular.selfPartialInductanceNh,
  );
});

test('far short elements avoid cancellation in the parallel endpoint formula', () => {
  const first = element(point(0), point(0.001));
  const second = element(point(100_000), point(100_000.001));
  const baseline = seriesPartialInductanceNh([first], 0) + seriesPartialInductanceNh([second], 0);
  const distant = seriesPartialInductanceNh([first, second], 0) - baseline;
  // The midpoint approximation error for this geometry is below 1e-14
  // relative. The subtraction here loses digits, so allow 1e-7 relative.
  near(distant, (2 * 0.1 * 0.001 ** 2) / 100_000, 1e-7);
});

test('adaptive integration resolves a close encounter between long conductors', () => {
  const first = element(point(-100_000), point(100_000), 0.000223);
  const second = element(
    point(-100_000, -100_000, 0.000001),
    point(100_000, 100_000, 0.000001),
    0.000223,
  );
  const baseline = first.selfPartialInductanceNh + second.selfPartialInductanceNh;
  const result = seriesPartialInductanceNh([first, second], 0);
  assert.ok(Number.isFinite(result) && result > baseline);
  near(seriesPartialInductanceNh([second, first], 0), result);
});

test('a path that cannot complete its bounded quadrature surfaces an error', () => {
  const first = element(point(0), point(6));
  const second = element(point(3, -2), point(4.5, 3));
  let work = 0;
  assert.throws(
    () =>
      seriesPartialInductanceNh([first, second], 0, (units) => {
        work += units;
        if (work > 15) throw new Error('The shared work limit was reached.');
      }),
    /shared work limit/,
  );
  assert.throws(() => seriesPartialInductanceNh([{ selfPartialInductanceNh: NaN }], 0), /geometry/);
});
