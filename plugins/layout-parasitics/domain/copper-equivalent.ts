type CopperBranch = {
  from: string;
  to: string;
  resistanceOhm: number;
};

type Weights = { conductance: number };
type Adjacency = Map<string, Weights>;

const maxPairUpdates = 12_000_000;
const maxSparseEdges = 200_000;
const workError = 'Copper reduction exceeds its supported work limit.';
const numericError = 'Copper reduction exceeds its supported numerical range.';

/** Eliminate internal nodes of the resistor mesh in minimum degree order. */
export function passiveCopperEquivalent(
  nodeIds: readonly string[],
  branches: readonly CopperBranch[],
  terminals: ReadonlySet<string>,
  work: { pairs: number },
) {
  const graph = new Map(nodeIds.map((id) => [id, new Map() as Adjacency]));
  let edgeCount = 0;
  function addEdge(from: string, to: string, conductance: number) {
    const side = graph.get(from)!;
    const previous = side.get(to);
    if (previous) {
      conductance += previous.conductance;
    } else if (++edgeCount > maxSparseEdges) {
      throw new Error(workError);
    }
    if (!Number.isFinite(conductance) || conductance <= 0) throw new Error(numericError);
    const weights = { conductance };
    side.set(to, weights);
    graph.get(to)!.set(from, weights);
  }
  for (const { from, to, resistanceOhm } of branches) addEdge(from, to, 1 / resistanceOhm);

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

    let totalConductance = 0;
    for (const [neighbor, weights] of links) {
      const adjacent = graph.get(neighbor)!;
      if (!terminals.has(neighbor)) byDegree[adjacent.size]?.delete(neighbor);
      adjacent.delete(id);
      edgeCount--;
      totalConductance += weights.conductance;
    }
    if (!Number.isFinite(totalConductance)) throw new Error(numericError);

    for (let i = 0; i < links.length; i++) {
      const [from, first] = links[i];
      const conductanceFraction = first.conductance / totalConductance;
      for (let j = i + 1; j < links.length; j++) {
        const [to, second] = links[j];
        addEdge(from, to, conductanceFraction * second.conductance);
      }
    }
    for (const [neighbor] of links) schedule(neighbor, graph.get(neighbor)!.size);
  }

  const result = new Map<
    string,
    Map<string, { resistanceOhm: number; parallelEquivalent: boolean }>
  >();
  for (const [id, neighbors] of graph) {
    result.set(
      id,
      new Map(
        [...neighbors].map(([to, weights]) => {
          const resistanceOhm = 1 / weights.conductance;
          if (!Number.isFinite(resistanceOhm)) throw new Error(numericError);
          return [to, { resistanceOhm, parallelEquivalent: false }];
        }),
      ),
    );
  }
  return result;
}
