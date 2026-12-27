import { partPinGeometry, type Circuit } from './circuit';
import { joinSchematicContacts, schematicAnchors } from './schematic-contacts';
import { child, val } from './sexpr';
import { isOwnedCircuit } from './immutable-project';
import { schematicInterfaceAnchors } from './schematic-hierarchy';

type ProjectNetGroup = {
  wires: number[];
  junctions: number[];
  labels: number[];
  pins: string[];
};
type Group = ProjectNetGroup;
const ownedGroups = new WeakMap<Circuit, Group[]>();
const copyGroups = (groups: Group[]): Group[] =>
  groups.map((group) => ({
    wires: [...group.wires],
    junctions: [...group.junctions],
    labels: [...group.labels],
    pins: [...group.pins],
  }));
export const documentPinKey = (component: string, pin: string) => JSON.stringify([component, pin]);
export const documentPhysicalPinKey = (reference: string, pin: string) =>
  `physical:${JSON.stringify([reference, pin])}`;

/** Organize existing geometry without creating electrical connections. Crossings
 * join only at explicit anchors. Conflicting names and unfinished wiring remain
 * editable; this is neither an ERC nor a solver support check. */
export function projectNetGroups(circuit: Circuit, includeInterfaces = false): Group[] {
  if (includeInterfaces) return groupCircuit(circuit, true, true);
  const owned = isOwnedCircuit(circuit);
  const cached = owned ? ownedGroups.get(circuit) : undefined;
  if (cached) return copyGroups(cached);
  const groups = groupCircuit(circuit);
  if (owned) {
    ownedGroups.set(circuit, groups);
    return copyGroups(groups);
  }
  return groups;
}

/** The same physical joins before labels and power names link remote islands.
 * This is an observation of the drawing, not a different electrical netlist. */
export function projectPhysicalNetGroups(circuit: Circuit): ProjectNetGroup[] {
  return groupCircuit(circuit, false);
}

function groupCircuit(circuit: Circuit, joinNames = true, includeInterfaces = false): Group[] {
  const { points, add, root, join } = schematicAnchors(
    'Invalid OpenPE project: schematic grouping supports at most 30,000 physical anchors. Reduce the schematic size.',
  );
  const wires = circuit.wires.map((w) => {
    const a = add(w.a),
      b = add(w.b);
    join(a, b);
    return a;
  });
  const pins: { key: string; index: number }[] = [];
  const names: { name: string; index: number }[] = [];
  const physical = new Map<string, number>();
  for (const part of circuit.parts) {
    const library = circuit.libraries[part.libId];
    const { definitions, positions } = partPinGeometry(part, library);
    definitions.forEach((pin, i) => {
      const index = add(positions[i]),
        number = val(child(pin, 'number'));
      const key = documentPhysicalPinKey(part.ref, number);
      const previous = physical.get(key);
      if (previous !== undefined) join(index, previous);
      physical.set(key, index);
      pins.push({ key: documentPinKey(part.id, number), index }, { key, index });
      if (!joinNames || val(pin) !== 'power_in') return;
      if (definitions.length === 1 && child(library, 'power'))
        names.push({ name: part.value, index });
      else if (pin.includes('hide') || val(child(pin, 'hide')) === 'yes')
        names.push({ name: val(child(pin, 'name')), index });
    });
  }
  if (includeInterfaces)
    for (const pin of schematicInterfaceAnchors(circuit)) pins.push({ key: pin.id, index: add(pin) });
  const labels = circuit.labels.map((label) => {
    const index = add(label);
    if (joinNames) names.push({ name: label.text, index });
    return index;
  });
  const junctions = circuit.junctions.map(add);
  let comparisons = 0;
  joinSchematicContacts(
    circuit.wires,
    points,
    wires,
    join,
    (count) => {
      comparisons += count;
      if (comparisons > 10_000_000)
        throw new Error(
          'Invalid OpenPE project: schematic grouping exceeds the geometry work limit. Reduce long or overlapping wires.',
        );
    },
    'unique',
  );
  if (joinNames) {
    const named = new Map<string, number>();
    for (const item of names) {
      const previous = named.get(item.name);
      if (previous !== undefined) join(item.index, previous);
      named.set(item.name, item.index);
    }
  }
  const groups = new Map<number, Group>();
  const group = (index: number) => {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, { wires: [], junctions: [], labels: [], pins: [] });
    return groups.get(key)!;
  };
  wires.forEach((index, i) => group(index).wires.push(i));
  junctions.forEach((index, i) => group(index).junctions.push(i));
  labels.forEach((index, i) => group(index).labels.push(i));
  pins.forEach((pin) => group(pin.index).pins.push(pin.key));
  return [...groups.values()];
}
