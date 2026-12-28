import { materializedCircuitTree, type Circuit, type Part } from '../circuit';
import { partFootprint } from '../library/catalog';
import { selectedField } from './edit';
import { child, children, val } from '../kicad/sexpr';

export type SchematicSection = 'hardware' | 'simulation';

/** Hardware requires an assigned package and native board inclusion. SPICE
 * participation and model binding remain independent of board inclusion. */
export function partSchematicSection(part: Pick<Part, 'raw' | 'fields'>): SchematicSection {
  return !partFootprint(part) || val(child(part.raw ?? [], 'on_board')) === 'no'
    ? 'simulation'
    : 'hardware';
}

/** One pure candidate for GUI placements, Properties and the shared Core command.
 * Multi-unit symbols always change together, retaining all other native fields. */
export function prepareSchematicSection(
  circuit: Circuit,
  ids: readonly string[],
  section: SchematicSection,
): Circuit {
  if (section !== 'hardware' && section !== 'simulation')
    throw new Error('Choose Real or Virtual for the component section.');
  const references = new Set<string>();
  for (const id of ids) {
    const ownerId = selectedField(id)?.id ?? id;
    const part = circuit.parts.find((part) => part.id === ownerId);
    if (!part) throw new Error('Choose a component in the current schematic.');
    references.add(part.ref);
  }
  const changed = circuit.parts.filter(
    (part) =>
      references.has(part.ref) &&
      (val(child(part.raw ?? [], 'on_board')) === 'no' ? 'simulation' : 'hardware') !== section,
  );
  if (!changed.length) return circuit;
  // New placements have no raw instance yet. Materialize the canonical writer's
  // exact native instance instead of manufacturing an incomplete raw symbol.
  const instances = changed.some((part) => !part.raw)
    ? new Map(
        children(materializedCircuitTree(circuit), 'symbol').map((node) => [
          val(child(node, 'uuid')),
          node,
        ]),
      )
    : null;
  const targets = new Set(changed.map((part) => part.id));
  return {
    ...circuit,
    parts: circuit.parts.map((part) => {
      if (!targets.has(part.id)) return part;
      const instance = part.raw ?? instances?.get(part.id);
      if (!instance) throw new Error('The selected component has no native instance.');
      const raw = structuredClone(instance);
      const flag = child(raw, 'on_board');
      if (flag) flag[1] = section === 'hardware' ? 'yes' : 'no';
      else raw.push(['on_board', section === 'hardware' ? 'yes' : 'no']);
      return { ...part, raw };
    }),
  };
}
