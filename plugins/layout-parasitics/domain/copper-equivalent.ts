type CopperBranch = {
  from: string;
  to: string;
  resistanceOhm: number;
  inductanceNh: number;
};

type Weights = { conductance: number; inverseInductance: number };
type Adjacency = Map<string, Weights>;

const maxPairUpdates = 2_000_000;
const maxSparseEdges = 100_000;
const workError = 'Copper reduction exceeds its supported work limit.';
const numericError = 'Copper reduction exceeds its supported numerical range.';

/** Eliminate free copper nodes in the resistive and inductive port networks.
 * Both scalar Laplacians use the same sparse minimum-degree elimination order. */
export function passiveCopperEquivalent(
  nodeIds: readonly string[],
  branches: readonly CopperBranch[],
  terminals: ReadonlySet<string>,
  work: { pairs: number },
) {
  const graph = new Map(nodeIds.map((id) => [id, new Map() as Adjacency]));
  let edgeCount = 0;
  function addEdge(from: string, to: string, conductance: number, inverseInductance: number) {
    const side = graph.get(from)!;
    const previous = side.get(to);
    if (previous) {
      conductance += previous.conductance;
      inverseInductance += previous.inverseInductance;
    } else if (++edgeCount > maxSparseEdges) {
      throw new Error(workError);
    }
    if (
      !Number.isFinite(conductance) ||
      conductance <= 0 ||
      !Number.isFinite(inverseInductance) ||
      inverseInductance <= 0
    )
      throw new Error(numericError);
    const weights = { conductance, inverseInductance };
    side.set(to, weights);
    graph.get(to)!.set(from, weights);
  }
  for (const { from, to, resistanceOhm, inductanceNh } of branches)
    addEdge(from, to, 1 / resistanceOhm, 1 / inductanceNh);

  const byDegree = new Array<Set<string> | undefined>(nodeIds.length);
  let minimum = nodeIds.length;
  function schedule(id: string, degree: number) {
    if (terminals.has(id)) return;
    (byDegree[degree] ??= new Set()).add(id);
    minimum = Math.min(minimum, degree);
  }
  for (const [id, neighbors] of graph) schedule(id, neighbors.size);

  while (graph.size > terminals.size) {
    while (!byDegree[minimum]?.size) minimum++;
    const id = byDegree[minimum]!.values().next().value!;
    byDegree[minimum]!.delete(id);
    const links = [...graph.get(id)!];
    work.pairs += (links.length * (links.length - 1)) / 2;
    if (work.pairs > maxPairUpdates) throw new Error(workError);
    graph.delete(id);

    let totalConductance = 0,
      totalInverseInductance = 0;
    for (const [neighbor, weights] of links) {
      const adjacent = graph.get(neighbor)!;
      if (!terminals.has(neighbor)) byDegree[adjacent.size]?.delete(neighbor);
      adjacent.delete(id);
      edgeCount--;
      totalConductance += weights.conductance;
      totalInverseInductance += weights.inverseInductance;
    }
    if (!Number.isFinite(totalConductance) || !Number.isFinite(totalInverseInductance))
      throw new Error(numericError);

    for (let i = 0; i < links.length; i++) {
      const [from, first] = links[i];
      const conductanceFraction = first.conductance / totalConductance;
      const inverseInductanceFraction = first.inverseInductance / totalInverseInductance;
      for (let j = i + 1; j < links.length; j++) {
        const [to, second] = links[j];
        addEdge(
          from,
          to,
          conductanceFraction * second.conductance,
          inverseInductanceFraction * second.inverseInductance,
        );
      }
    }
    for (const [neighbor] of links) schedule(neighbor, graph.get(neighbor)!.size);
  }

  const result = new Map<
    string,
    Map<string, { resistanceOhm: number; inductanceNh: number; parallelEquivalent: boolean }>
  >();
  for (const [id, neighbors] of graph) {
    result.set(
      id,
      new Map(
        [...neighbors].map(([to, weights]) => {
          const resistanceOhm = 1 / weights.conductance;
          const inductanceNh = 1 / weights.inverseInductance;
          if (!Number.isFinite(resistanceOhm) || !Number.isFinite(inductanceNh))
            throw new Error(numericError);
          return [to, { resistanceOhm, inductanceNh, parallelEquivalent: false }];
        }),
      ),
    );
  }
  return result;
}
