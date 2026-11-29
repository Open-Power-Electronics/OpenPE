import type { LayoutParasiticsNetwork } from '../domain/network';

export type CopperConnectionValues = {
  resistanceOhm: number;
  inductanceNh: number;
  parallelEquivalent: boolean;
};

type Branch = LayoutParasiticsNetwork['branches'][number];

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

/** Prepare weighted diagram edges without changing the extracted network. */
export function simplifyCopperConnections(
  nodeIds: readonly string[],
  branches: readonly Branch[],
  padIds: readonly string[],
  frequencyHz: number,
): Map<string, Map<string, CopperConnectionValues>> {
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
