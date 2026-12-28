import assert from 'node:assert/strict';
import test from 'node:test';
import { peecConvolution } from '../../plugins/layout-parasitics/domain/peec-convolution';
import {
  coupledInductanceNh,
  pairedFilaments,
  inductiveFilament,
} from '../../plugins/layout-parasitics/domain/path-inductance';
import {
  peecIsland,
  portInductanceNh,
  type PeecBranch,
} from '../../plugins/layout-parasitics/domain/peec';

// Closed form of the regularized Neumann integral for parallel finite filaments.
const length = 12,
  radius = 0.08,
  spacing = 0.45;
const parallel = (distance: number) =>
  0.2 * (length * Math.asinh(length / distance) - Math.hypot(length, distance) + distance);
const self = parallel(radius),
  mutual = parallel(Math.hypot(radius, spacing));
function wire(
  from: number,
  to: number,
  y: number,
  reverse = false,
  resistanceOhm = 0.01,
): PeecBranch {
  return {
    from,
    to,
    resistanceOhm,
    selfPartialInductanceNh: self,
    segment: {
      start: { x: reverse ? length : 0, y, z: 0 },
      end: { x: reverse ? 0 : length, y, z: 0 },
      radiusMm: radius,
      dcResistanceOhm: resistanceOhm,
      diffusionDepthMm: 0.02,
    },
  };
}
function close(actual: number, expected: number) {
  assert.ok(
    Math.abs(actual - expected) < Math.abs(expected) * 1e-8 + 1e-14,
    actual + ' vs ' + expected,
  );
}
test('parallel far-field moments agree with the signed finite-segment integral across the cutoff', () => {
  for (const axis of [0, 1, 2])
    for (const reverse of [false, true])
      for (const offset of [105, 110, 180, 950, 4200]) {
        const segment = (length: number, shift: number, height: number, flip: boolean) => {
          const point = (along: number) => {
            const coords = [0, 0, 0];
            coords[axis] = along;
            coords[(axis + 1) % 3] = height;
            return { x: coords[0], y: coords[1], z: coords[2] };
          };
          const branch = wire(0, 1, 0);
          const a = point(shift),
            b = point(shift + length);
          Object.assign(branch.segment!, { start: flip ? b : a, end: flip ? a : b });
          return inductiveFilament(branch)!;
        };
        const a = segment(9, 0, 0, false);
        const b = segment(4, offset * 0.6, offset * 0.8, reverse);
        const direct = coupledInductanceNh(a, b, () => {});
        close(
          pairedFilaments(a, b, axis, () => {}),
          direct,
        );
        assert.equal(direct < 0, reverse);
      }
});

test('PEEC parallel current sharing is orientation invariant and includes both mutual terms', () => {
  for (const reverse of [true, false]) {
    const mesh = peecIsland(2, [
      wire(0, 1, 0),
      wire(reverse ? 1 : 0, reverse ? 0 : 1, spacing, reverse),
    ]);
    for (const f of [0, 1e5, 1e8]) {
      const result = mesh.terminal(0, 1, f);
      close(result.resistanceOhm, 0.005);
      close(result.inductanceNh, (self + mutual) / 2);
    }
    close(mesh.projectPorts([0, 1])[0][0], (self + mutual) / 2);
  }
});
test('opposing current reduces series inductance and a shared reference preserves mutual polarity', () => {
  const mesh = peecIsland(3, [wire(0, 1, 0), wire(1, 2, spacing, true)]);
  const result = mesh.terminal(0, 2, 1e6);
  close(result.inductanceNh, 2 * (self - mutual));
  const ports = { nodes: ['B', 'A', 'C'], inductanceNh: mesh.projectPorts([1, 0, 2]) };
  close(ports.inductanceNh[1][0], mutual);
  close(portInductanceNh(ports, 'A', 'C'), result.inductanceNh);
  close(peecIsland(3, [wire(0, 1, 0), wire(1, 2, spacing)]).projectPorts([1, 0, 2])[1][0], -mutual);
});
test('asymmetric parallel conductors match the coupled AC impedance at multiple frequencies', () => {
  const r1 = 0.01,
    r2 = 0.07;
  const mesh = peecIsland(2, [wire(0, 1, 0), wire(0, 1, spacing, false, r2)]);
  for (const f of [1, 1e5, 1e7, 1e9]) {
    const w = 2 * Math.PI * f * 1e-9,
      x = w * (self - mutual);
    // Z = jwM + (R1+jw(L-M)) || (R2+jw(L-M)).
    const a = r1 * r2 - x * x,
      b = x * (r1 + r2),
      c = r1 + r2,
      d = 2 * x;
    const result = mesh.terminal(1, 0, f);
    close(result.resistanceOhm, (a * c + b * d) / (c * c + d * d));
    close(result.inductanceNh, mutual + (b * c - a * d) / (c * c + d * d) / w);
  }
});
test('PEEC rejects singular or unbounded meshes', () => {
  assert.throws(() => peecIsland(3, [wire(0, 1, 0)]), /verified/);
  assert.throws(() => peecIsland(2, [wire(0, 1, 0, false, 0)]), /verified/);
  assert.throws(() => peecIsland(2, Array(10000).fill(wire(0, 1, 0))), /work limit/);
});

test('translated PEEC blocks match individual signed couplings across offset layers and holes', () => {
  const elements: PeecBranch[] = [];
  for (const z of [0, 1.6])
    for (const axis of ['x', 'y'] as const)
      for (let i = 0; i < 320; i++) {
        if (i % 11 === 5) continue;
        const start = {
          x: (i % 20) * length + z * 0.5,
          y: Math.floor(i / 20) * length - z * 0.125,
          z,
        };
        const end = { ...start, [axis]: start[axis] + length };
        const branch = wire(0, 1, 0);
        branch.segment = {
          ...branch.segment!,
          start: i % 3 === 0 ? end : start,
          end: i % 3 === 0 ? start : end,
        };
        elements.push(branch);
      }
  const filaments = elements.map(inductiveFilament);
  const weights = Float64Array.from(elements, (_, i) => 1 + (i % 7) / 8);
  const plan = peecConvolution(filaments, weights, () => {});
  assert.equal(
    plan.packed.reduce((a, b) => a + b),
    elements.length,
  );
  for (const phase of [0.2, 0.7]) {
    const current = Float64Array.from(elements, (_, i) => Math.sin(i * phase));
    const actual = new Float64Array(elements.length);
    plan.apply(current, actual);
    for (const i of [0, 19, 128, 290, 400, 582, 686, 982, elements.length - 1]) {
      let expected = 0;
      for (const [j, wire] of filaments.entries())
        if (i !== j)
          expected +=
            coupledInductanceNh(filaments[i], wire, () => {}) *
            current[j] *
            weights[i] *
            weights[j];
      close(actual[i], expected);
    }
  }
});

test('direct and translated pairs enter the PEEC energy once each', () => {
  const branches = Array.from({ length: 1025 }, (_, i) => {
    const e = wire(i, i + 1, i < 1024 ? i * length : spacing, i % 3 === 0);
    return e;
  });
  const model = peecIsland(branches.length + 1, branches);
  // Include the single off-lattice branch against every regular filament.
  let expected = branches.length * self;
  for (let i = 0; i < branches.length; i++)
    for (let j = 0; j < i; j++) {
      const distance = i === 1024 ? spacing - j * length : (i - j) * length;
      const polarity = (i % 3 === 0) === (j % 3 === 0) ? 1 : -1;
      expected += 2 * polarity * parallel(Math.hypot(radius, distance));
    }
  close(model.terminal(0, branches.length, 100_000).inductanceNh, expected);
});
