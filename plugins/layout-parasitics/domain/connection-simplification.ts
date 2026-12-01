import type { CopperJunction } from './analysis';
import { passiveCopperEquivalent } from './copper-equivalent';
import type { LayoutParasiticsNetwork } from './network';

export type CopperConnectionValues = {
  resistanceOhm: number;
  inductanceNh: number;
  parallelEquivalent: boolean;
};

type Branch = LayoutParasiticsNetwork['branches'][number];
export type CopperConnectionBranch = CopperConnectionValues & { from: string; to: string };
type Connections = Map<string, Map<string, CopperConnectionValues>>;

/** Sum complex power in the branches for unit total current. At DC the
 * squared current fractions also give the limiting equivalent inductance. */
function parallel(
  a: CopperConnectionValues,
  b: CopperConnectionValues,
  angularFrequencyPerNh: number,
): CopperConnectionValues {
  const reactanceA = angularFrequencyPerNh * a.inductanceNh;
  const reactanceB = angularFrequencyPerNh * b.inductanceNh;
  const total = Math.hypot(a.resistanceOhm + b.resistanceOhm, reactanceA + reactanceB);
  const weightA = (Math.hypot(b.resistanceOhm, reactanceB) / total) ** 2;
  const weightB = (Math.hypot(a.resistanceOhm, reactanceA) / total) ** 2;
  return {
    resistanceOhm: weightA * a.resistanceOhm + weightB * b.resistanceOhm,
    inductanceNh: weightA * a.inductanceNh + weightB * b.inductanceNh,
    parallelEquivalent: true,
  };
}

/** Reduce series copper runs, parallel links and open tails at the selected frequency. */
export function simplifyCopperConnections(
  nodeIds: readonly string[],
  branches: readonly Branch[],
  padIds: readonly string[],
  frequencyHz: number,
): Connections {
  const neighbors = new Map(nodeIds.map((id) => [id, new Map<string, CopperConnectionValues>()]));
  const named = new Set(padIds);
  const angularFrequencyPerNh = 2 * Math.PI * frequencyHz * 1e-9;

  function connect(from: string, to: string, values: CopperConnectionValues) {
    const outgoing = neighbors.get(from);
    const incoming = neighbors.get(to);
    if (!outgoing || !incoming) return;
    const existing = outgoing.get(to);
    const connection = existing ? parallel(existing, values, angularFrequencyPerNh) : values;
    outgoing.set(to, connection);
    incoming.set(from, connection);
  }

  for (const { from, to, resistanceOhm, inductanceNh } of branches)
    connect(from, to, {
      resistanceOhm,
      inductanceNh,
      parallelEquivalent: false,
    });

  const candidates = new Set(
    [...neighbors].filter(([id, links]) => !named.has(id) && links.size <= 2).map(([id]) => id),
  );
  for (const id of candidates) {
    candidates.delete(id);
    const links = neighbors.get(id)!;
    if (links.size === 2) {
      const [[from, first], [to, second]] = links;
      const resistanceOhm = first.resistanceOhm + second.resistanceOhm;
      const inductanceNh = first.inductanceNh + second.inductanceNh;
      if (!Number.isFinite(resistanceOhm) || !Number.isFinite(inductanceNh)) continue;
      connect(from, to, {
        resistanceOhm,
        inductanceNh,
        parallelEquivalent: first.parallelEquivalent || second.parallelEquivalent,
      });
    }
    neighbors.delete(id);
    for (const other of links.keys()) {
      const adjacent = neighbors.get(other)!;
      adjacent.delete(id);
      if (!named.has(other) && adjacent.size <= 2) candidates.add(other);
    }
  }
  return neighbors;
}

/** Native import and the dock keep pads and routed junctions shared by the
 * remaining copper paths. Full SPICE retains every raw segment. */
export function reduceCopperNetwork(network: LayoutParasiticsNetwork) {
  type Island = { ports: string[]; nodeIds: string[]; branches: Branch[] };
  const padIslands = new Map<string, number>();
  const routedJunctions = new Map<string, CopperJunction>();
  for (const { id, island, pad, junction } of network.nodes) {
    if (pad && island !== null) padIslands.set(id, island);
    if (junction) routedJunctions.set(id, junction);
  }
  const islands = new Map<number, Island>();
  for (const { id, ports } of network.islands) {
    const pads = ports.filter((port) => padIslands.get(port) === id);
    if (pads.length > 1) islands.set(id, { ports: pads, nodeIds: [], branches: [] });
  }
  const byNode = new Map<string, Island>();
  for (const { id, island } of network.nodes) {
    if (island === null) continue;
    const group = islands.get(island);
    if (!group) continue;
    group.nodeIds.push(id);
    byNode.set(id, group);
  }
  for (const branch of network.branches) byNode.get(branch.from)?.branches.push(branch);

  const byIsland = new Map<number, Connections>();
  const junctions = new Map<string, CopperJunction & { name: string }>();
  const approximatedIslands = new Set<number>();
  const work = { pairs: 0 };
  const branches: CopperConnectionBranch[] = [];
  const ports: string[] = [];
  for (const [id, island] of islands) {
    let connections = simplifyCopperConnections(
      island.nodeIds,
      island.branches,
      island.ports,
      network.frequencyHz,
    );
    const terminals = new Set(island.ports);
    for (const node of connections.keys()) {
      const junction = routedJunctions.get(node);
      if (!junction) continue;
      terminals.add(node);
      junctions.set(node, { ...junction, name: `n${junctions.size + 1}` });
    }
    if ([...connections.keys()].some((node) => !terminals.has(node))) {
      connections = passiveCopperEquivalent(island.nodeIds, island.branches, terminals, work);
      approximatedIslands.add(id);
    }
    byIsland.set(id, connections);
    ports.push(...island.ports);
    const seen = new Set<string>();
    for (const [from, links] of connections) {
      seen.add(from);
      for (const [to, values] of links) {
        if (!seen.has(to)) branches.push({ from, to, ...values });
      }
    }
  }
  return { byIsland, branches, ports, junctions, approximatedIslands };
}
