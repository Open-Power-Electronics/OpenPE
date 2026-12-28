import { materializedCircuitTree, type Circuit } from '../circuit';
import { child, val } from '../kicad/sexpr';

export type SchematicChange = 'added' | 'removed' | 'changed';

// Materialize live values/positions before comparing native objects. Raw instance
// records can still contain the position/value from before an editor transaction.
function objects(circuit?: Circuit) {
  const result = new Map<string, { record: string; library?: string }>();
  if (!circuit) return result;
  const root = materializedCircuitTree(circuit);
  const parts = new Map(circuit.parts.map((part) => [part.id, part]));
  const libraries = new Map(
    Object.entries(circuit.libraries).map(([id, symbol]) => [id, JSON.stringify(symbol)]),
  );
  for (const node of root) {
    if (!Array.isArray(node)) continue;
    if (
      ![
        'symbol',
        'wire',
        'junction',
        'label',
        'global_label',
        'no_connect',
        'text',
        'sheet',
        'hierarchical_label',
      ].includes(String(node[0]))
    )
      continue;
    const id = val(child(node, 'uuid'));
    const part = node[0] === 'symbol' ? parts.get(id) : undefined;
    // An embedded library edit changes every instance that renders that library.
    result.set(id, {
      record: JSON.stringify(node),
      library: part ? libraries.get(part.libId) : undefined,
    });
  }
  return result;
}

export function compareSchematicVersions(before?: Circuit, after?: Circuit) {
  const left = objects(before),
    right = objects(after);
  const changes = new Map<string, SchematicChange>();
  for (const [id, a] of left) {
    const b = right.get(id);
    if (!b) changes.set(id, 'removed');
    else if (a.record !== b.record || a.library !== b.library) changes.set(id, 'changed');
  }
  for (const id of right.keys()) if (!left.has(id)) changes.set(id, 'added');
  return changes;
}
