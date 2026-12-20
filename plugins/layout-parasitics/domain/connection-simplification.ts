import type { CopperJunction } from './analysis';
import { portInductanceNh } from './peec';
import { passiveCopperEquivalent } from './copper-equivalent';
import type { LayoutParasiticsNetwork } from './network';

type ResistiveConnection = {
  resistanceOhm: number;
  parallelEquivalent: boolean;
};

type Branch = LayoutParasiticsNetwork['branches'][number];
export type CopperConnectionValues = ResistiveConnection & { inductanceNh: number };
export type CopperConnectionBranch = CopperConnectionValues & { from: string; to: string };
type Connections = Map<string, Map<string, ResistiveConnection>>;

function parallel(a: ResistiveConnection, b: ResistiveConnection): ResistiveConnection {
  const conductance = 1 / a.resistanceOhm + 1 / b.resistanceOhm;
  if (!Number.isFinite(conductance) || conductance <= 0) throw Error('Invalid copper conductance.');
  return { resistanceOhm: 1 / conductance, parallelEquivalent: true };
}

/** Conductance determines connectivity. Mutual terms never add links. */
function simplifyCopperConnections(
  nodeIds: readonly string[],
  branches: readonly Branch[],
  padIds: readonly string[],
): Connections {
  const neighbors = new Map(nodeIds.map((id) => [id, new Map<string, ResistiveConnection>()]));
  for (const { from, to, resistanceOhm } of branches) {
    const values = { resistanceOhm, parallelEquivalent: false };
    const existing = neighbors.get(from)!.get(to);
    const connection = existing ? parallel(existing, values) : values;
    neighbors.get(from)!.set(to, connection);
    neighbors.get(to)!.set(from, connection);
  }
  return collapseRuns(neighbors, new Set(padIds));
}

function collapseRuns(neighbors: Connections, named: Set<string>) {
  const candidates = new Set(
    [...neighbors].filter(([id, links]) => !named.has(id) && links.size <= 2).map(([id]) => id),
  );
  for (const id of candidates) {
    candidates.delete(id);
    const links = neighbors.get(id)!;
    if (links.size === 2) {
      const [[from, first], [to, second]] = links;
      const resistanceOhm = first.resistanceOhm + second.resistanceOhm;
      if (!Number.isFinite(resistanceOhm)) throw Error('Invalid copper resistance.');
      const existing = neighbors.get(from)!.get(to);
      const series = {
        resistanceOhm,
        parallelEquivalent: first.parallelEquivalent || second.parallelEquivalent,
      };
      const value = existing ? parallel(existing, series) : series;
      neighbors.get(from)!.set(to, value);
      neighbors.get(to)!.set(from, value);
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
 * remaining copper paths. SPICE preserves port mutual terms. */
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

  const byIsland = new Map<number, Map<string, Map<string, CopperConnectionValues>>>();
  const junctions = new Map<string, CopperJunction & { name: string }>();
  const approximatedIslands = new Set<number>();
  const work = { pairs: 0 };
  const branches: CopperConnectionBranch[] = [];
  const ports: string[] = [];
  for (const [id, island] of islands) {
    let connections = simplifyCopperConnections(island.nodeIds, island.branches, island.ports);
    const terminals = new Set(island.ports);
    for (const node of connections.keys()) {
      const junction = routedJunctions.get(node);
      if (!junction) continue;
      terminals.add(node);
    }
    if ([...connections.keys()].some((node) => !terminals.has(node))) {
      connections = passiveCopperEquivalent(island.nodeIds, island.branches, terminals, work);
      // A dangling sheet spur can have internal cycles. It ceases to be a
      // branch after eliminating those cells; keep only real fan-outs.
      collapseRuns(connections, new Set(island.ports));
      approximatedIslands.add(id);
    }
    for (const node of connections.keys()) {
      const junction = routedJunctions.get(node);
      if (junction) junctions.set(node, { ...junction, name: `n${junctions.size + 1}` });
    }
    const peec = network.islands.find((entry) => entry.id === id)!.peec;
    const coupled = new Map<string, Map<string, CopperConnectionValues>>();
    byIsland.set(id, coupled);
    ports.push(...island.ports);
    const seen = new Set<string>();
    for (const [from, links] of connections) {
      seen.add(from);
      const outgoing = new Map<string, CopperConnectionValues>();
      coupled.set(from, outgoing);
      for (const [to, values] of links) {
        const pair = { ...values, inductanceNh: portInductanceNh(peec, from, to) };
        outgoing.set(to, pair);
        if (!seen.has(to)) branches.push({ from, to, ...pair });
      }
    }
  }
  return { byIsland, branches, ports, junctions, approximatedIslands };
}
