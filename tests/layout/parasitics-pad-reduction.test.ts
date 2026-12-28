import assert from 'node:assert/strict';
import test from 'node:test';
import { reduceCopperNetwork } from '../../plugins/layout-parasitics/domain/connection-simplification';
import { peecIsland } from '../../plugins/layout-parasitics/domain/peec';
import type { LayoutParasiticsNetwork } from '../../plugins/layout-parasitics/domain/network';

type CopperEdge = [from: string, to: string, resistanceOhm: number, inductanceNh: number];
type CopperJunction = NonNullable<LayoutParasiticsNetwork['nodes'][number]['junction']>;

function network(
  pads: readonly string[],
  edges: readonly CopperEdge[],
  frequencyHz = 0,
  junctions: Readonly<Record<string, CopperJunction>> = {},
): LayoutParasiticsNetwork {
  const nodes = [...new Set(edges.flatMap(([from, to]) => [from, to]))];
  const terminals = [...pads, ...Object.keys(junctions)];
  const peec = {
    nodes: terminals,
    inductanceNh: peecIsland(
      nodes.length,
      edges.map(([a, b, resistanceOhm, selfPartialInductanceNh]) => ({
        from: nodes.indexOf(a),
        to: nodes.indexOf(b),
        resistanceOhm,
        selfPartialInductanceNh,
      })),
    ).projectPorts(terminals.map((t) => nodes.indexOf(t))),
  };
  return {
    netId: 'fixture',
    netName: 'Signal',
    copperThicknessMm: 0.035,
    viaPlatingMm: 0.025,
    frequencyHz,
    nodes: nodes.map((id) => ({
      id,
      island: 1,
      ...(pads.includes(id) && { pad: { id, reference: id, number: '1' } }),
      ...(junctions[id] && { junction: junctions[id] }),
    })),
    branches: edges.map(([from, to, resistanceOhm, inductanceNh], index) => ({
      id: index + 1,
      from,
      to,
      sourceId: null,
      kind: 'zone',
      layers: ['F.Cu', 'F.Cu'],
      lengthMm: 1,
      resistanceOhm,
      inductanceNh,
      selfPartialInductanceNh: inductanceNh,
    })),
    islands: [{ id: 1, subcircuit: 'fixture', ports: [...pads], peec }],
    meshLayers: [],
    spice: '* original graph',
  };
}

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual / expected - 1) < 1e-12, `expected ${expected}, got ${actual}`);

test('mesh junctions retain Schur conductance and unit-port PEEC inductance', () => {
  const raw = network(
    ['A', 'B', 'C'],
    [
      ['A', 'junction', 0.001, 10],
      ['B', 'junction', 0.002, 25],
      ['C', 'junction', 0.004, 80],
    ],
    100_000,
  );
  const before = structuredClone(raw);
  const result = reduceCopperNetwork(raw);
  assert.deepEqual(raw, before);
  assert.equal(result.junctions.size, 0);
  assert.deepEqual([...result.approximatedIslands], [1]);
  assert.deepEqual([...result.ports].sort(), ['A', 'B', 'C']);
  assert.equal(result.branches.length, 3);
  const branches = new Map(
    result.branches.map((branch) => [[branch.from, branch.to].sort().join(''), branch]),
  );
  assert.deepEqual([...branches.keys()].sort(), ['AB', 'AC', 'BC']);
  for (const [key, [r1, r2, r3, l1, l2]] of [
    ['AB', [1, 2, 4, 10, 25, 80]],
    ['AC', [1, 4, 2, 10, 80, 25]],
    ['BC', [2, 4, 1, 25, 80, 10]],
  ] as const) {
    const { resistanceOhm, inductanceNh } = branches.get(key)!;
    close(resistanceOhm, (r1 + r2 + (r1 * r2) / r3) * 1e-3);
    close(inductanceNh, l1 + l2);
  }
});

test('physical junctions receive consecutive names while bends and spurs disappear', () => {
  const fork = { x: 10, y: 20, layer: 'F.Cu' } as const;
  const secondFork = { x: 30, y: 40, layer: 'F.Cu' } as const;
  const result = reduceCopperNetwork(
    network(
      ['A', 'B', 'C', 'D', 'E'],
      [
        ['A', 'bend', 0.001, 10],
        ['bend', 'fork', 0.002, 20],
        ['fork', 'B', 0.004, 40],
        ['fork', 'C', 0.005, 50],
        ['fork', 'open', 0.006, 60],
        ['fork', 'secondFork', 0.007, 70],
        ['secondFork', 'D', 0.008, 80],
        ['secondFork', 'E', 0.009, 90],
      ],
      100_000,
      { fork, secondFork },
    ),
  );
  assert.deepEqual(
    [...result.junctions],
    [
      ['fork', { ...fork, name: 'n1' }],
      ['secondFork', { ...secondFork, name: 'n2' }],
    ],
  );
  assert.equal(result.approximatedIslands.size, 0);
  assert.deepEqual(result.ports, ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(
    new Set(result.byIsland.get(1)?.keys()),
    new Set(['A', 'B', 'C', 'D', 'E', 'fork', 'secondFork']),
  );
  assert.equal(result.branches.length, 6);
  const branches = result.byIsland.get(1)!.get('fork')!;
  for (const [pad, resistanceOhm, inductanceNh] of [
    ['A', 0.003, 30],
    ['B', 0.004, 40],
    ['C', 0.005, 50],
  ] as const) {
    close(branches.get(pad)!.resistanceOhm, resistanceOhm);
    close(branches.get(pad)!.inductanceNh, inductanceNh);
  }
});

test('numerical mesh reduction retains marked physical junctions', () => {
  const fork = { x: 10, y: 20, layer: 'F.Cu' } as const;
  const result = reduceCopperNetwork(
    network(
      ['A', 'B', 'C', 'D'],
      [
        ['A', 'fork', 0.001, 10],
        ['B', 'mesh', 0.002, 20],
        ['C', 'mesh', 0.003, 30],
        ['fork', 'mesh', 0.004, 40],
        ['fork', 'D', 0.005, 50],
      ],
      0,
      { fork },
    ),
  );
  assert.deepEqual([...result.junctions], [['fork', { ...fork, name: 'n1' }]]);
  assert.deepEqual([...result.approximatedIslands], [1]);
  assert.equal(result.branches.length, 5);
  const connections = result.byIsland.get(1)!;
  assert.deepEqual(new Set(connections.keys()), new Set(['A', 'B', 'C', 'D', 'fork']));
  assert.deepEqual(new Set(connections.get('fork')?.keys()), new Set(['A', 'B', 'C', 'D']));
  close(connections.get('A')!.get('fork')!.resistanceOhm, 0.001);
  close(connections.get('A')!.get('fork')!.inductanceNh, 10);
  close(connections.get('B')!.get('C')!.resistanceOhm, 0.0065);
  close(connections.get('B')!.get('C')!.inductanceNh, 50);
});

test('pad-only reduction stops at other pads and omits open copper ends', () => {
  const result = reduceCopperNetwork(
    network(
      ['A', 'B', 'C'],
      [
        ['A', 'segment', 0.001, 1],
        ['segment', 'B', 0.002, 2],
        ['B', 'C', 0.003, 3],
        ['segment', 'stub', 0.008, 8],
      ],
    ),
  );
  assert.equal(result.approximatedIslands.size, 0);
  assert.equal(result.branches.length, 2);
  for (const { from, to, resistanceOhm, inductanceNh } of result.branches) {
    assert.ok(from === 'B' || to === 'B');
    close(resistanceOhm, 0.003);
    close(inductanceNh, 3);
  }
});
