import { partPinGeometry, type Part, type Point } from './circuit';
import {
  joinSchematicContacts,
  schematicAnchors,
  schematicCoordinate,
  type ContactTrace,
} from './schematic-contacts';
import { schematicSheetBlocks, schematicSheetPorts, type SheetPage } from './schematic-hierarchy';
import { child, val } from './sexpr';

export class SchematicConnectionConflict extends Error {}

export type Pin = {
  key: string;
  part: Part;
  number: string;
  index: number;
  noConnect: boolean;
  position: Point;
  electricalType: string;
  powerLabel?: true;
};
export const pcbPinKey = (ref: string, number: string) => JSON.stringify([ref, number]);
const fail = (message: string): never => {
  throw new Error(message);
};

export function conflictingSchematicReferences(pages: readonly SheetPage[]) {
  const references = new Map<string, Part[]>();
  for (const part of pages.flatMap(({ circuit }) => circuit.parts)) {
    const ref = part.ref.toUpperCase();
    const units = references.get(ref) ?? [];
    units.push(part);
    references.set(ref, units);
  }
  const conflicting = new Map<string, Part[]>();
  for (const [ref, parts] of references) {
    if (parts.length === 1) continue;
    if (
      new Set(parts.map((part) => part.ref)).size > 1 ||
      new Set(parts.map((part) => part.libId)).size > 1 ||
      new Set(
        parts.map((part) =>
          JSON.stringify([
            part.value,
            Object.entries(part.fields ?? {}).sort(([a], [b]) => a.localeCompare(b)),
          ]),
        ),
      ).size > 1 ||
      new Set(parts.map((part) => part.unit || 1)).size !== parts.length
    ) {
      conflicting.set(ref, parts);
    }
  }
  return conflicting;
}

type NetName = {
  name: string;
  index: number;
  priority: number;
  scope?: string;
};

export function preferredNetNames(names: NetName[], root: (index: number) => number) {
  const groups = new Map<number, NetName[]>();
  for (const name of names) {
    const id = root(name.index);
    const previous = groups.get(id);
    if (!previous || name.priority < previous[0].priority) groups.set(id, [name]);
    else if (name.priority === previous[0].priority) previous.push(name);
  }
  return groups;
}

export function schematicNetName(labels: NetName[], pins: Pin[]) {
  const name = labels.map(({ name }) => name).sort()[0];
  if (name || !pins.length) return name;
  const first = [...pins].sort((a, b) => a.key.localeCompare(b.key))[0];
  return `Net-(${first.part.ref}-Pad${first.number})`;
}

/** Compile geometry on each sheet before joining project signals and sheet ports. */
export function schematicConnectivity(
  pages: readonly SheetPage[],
  conflictingReferences?: ReadonlySet<string>,
  trace?: ContactTrace,
) {
  const hierarchical = pages.length > 1;
  let partCount = 0;
  let wireCount = 0;
  let comparisons = 0;
  const { points, add, root, join } = schematicAnchors(
    'This schematic exceeds the connectivity update limit.',
  );
  const link = (a: number, b: number, signal?: string) => {
    join(a, b);
    trace?.link(a, b, signal);
  };
  const names: NetName[] = [];
  const signals = new Map<string, number>();
  const named = (signal: string, name: NetName) => {
    const previous = signals.get(signal);
    if (previous !== undefined) link(name.index, previous, signal);
    signals.set(signal, name.index);
    names.push(name);
  };
  const pins: Pin[] = [];
  const physical = new Map<string, number>();
  const references = new Map<string, { ref: string; libId: string; units: Set<number> }>();
  const anchors = new Map<string, number>();
  const wireAnchors: number[] = [];
  const paths = new Map<string, { name: string; depth: number }>();
  const interfaces = new Map<string, number>();
  const addAnchor = (anchor: Point & { id: string }) => {
    const index = add(anchor);
    if (anchors.has(anchor.id)) fail('Duplicate schematic anchor UUID ' + anchor.id + '.');
    anchors.set(anchor.id, index);
    return index;
  };
  for (const { circuit, name, parentId, blockId } of pages) {
    partCount += circuit.parts.length;
    wireCount += circuit.wires.length;
    if (partCount > 2000 || wireCount > 10000)
      fail('Schematic connectivity supports at most 2,000 symbols and 10,000 wires.');
    const parent = parentId ? paths.get(parentId)! : undefined;
    const path = parent ? parent.name + name + '/' : '/';
    const depth = parent ? parent.depth + 1 : 0;
    paths.set(circuit.id, { name: path, depth });
    const firstPoint = points.length;
    const wires = circuit.wires.map((wire) => {
      const a = addAnchor({ ...wire.a, id: wire.id });
      join(a, add(wire.b));
      return a;
    });
    wireAnchors.push(...wires);
    const noConnects = new Set((circuit.noConnects ?? []).map(schematicCoordinate));
    const sheetSignals = new Map<string, number>();
    const label = (name: string, index: number, global: boolean) => {
      const previous = sheetSignals.get(name);
      if (previous !== undefined)
        link(index, previous, trace && JSON.stringify(['sheet', circuit.id, name, 'local']));
      sheetSignals.set(name, index);
      const local = hierarchical && !global;
      const scope = local ? circuit.id : '';
      named(JSON.stringify([scope, name]), {
        name: local && parent ? path + name : name,
        index,
        priority: local ? depth * 2 + 1 : 0,
        scope,
      });
    };
    for (const part of circuit.parts) {
      const conflicted = conflictingReferences?.has(part.ref.toUpperCase());
      if (hierarchical && !conflicted) {
        const key = part.ref.toUpperCase();
        const unit = part.unit || 1;
        const known = references.get(key);
        if (
          known &&
          (known.libId !== part.libId || known.ref !== part.ref || known.units.has(unit))
        )
          fail(
            part.ref + ': duplicate references must identify distinct units of the same symbol.',
          );
        if (known) known.units.add(unit);
        else references.set(key, { ref: part.ref, libId: part.libId, units: new Set([unit]) });
      }
      const library = circuit.libraries[part.libId];
      const { definitions, positions } = partPinGeometry(part, library);
      const power = child(library, 'power');
      definitions.forEach((pin, i) => {
        const index = add(positions[i]);
        const number = val(child(pin, 'number'));
        const pinKey = pcbPinKey(
          conflicted ? JSON.stringify([part.ref, part.id]) : part.ref,
          number,
        );
        const previous = physical.get(pinKey);
        if (previous !== undefined) link(index, previous, trace && 'pin' + pinKey);
        physical.set(pinKey, index);
        const electricalType = val(pin);
        const powerLabel = power && definitions.length === 1 && electricalType === 'power_in';
        pins.push({
          key: pinKey,
          part,
          number,
          index,
          noConnect: noConnects.size > 0 && noConnects.has(schematicCoordinate(positions[i])),
          position: positions[i],
          electricalType,
          ...(powerLabel && { powerLabel: true as const }),
        });
        if (powerLabel)
          label(part.value, index, val(power) !== 'local');
        else if (
          !power &&
          electricalType === 'power_in' &&
          (pin.includes('hide') || val(child(pin, 'hide')) === 'yes')
        )
          label(val(child(pin, 'name')), index, true);
      });
    }
    circuit.labels.forEach((item) => label(item.text, addAnchor(item), item.scope === 'global'));
    circuit.junctions.forEach(addAnchor);
    for (const block of schematicSheetBlocks(circuit))
      for (const pin of block.pins)
        interfaces.set(JSON.stringify([circuit.id, block.id, pin.name]), addAnchor(pin));
    for (const port of schematicSheetPorts(circuit)) {
      const index = addAnchor(port);
      const parentPin = interfaces.get(JSON.stringify([parentId, blockId, port.name]));
      if (parentPin !== undefined) link(index, parentPin);
      named(JSON.stringify([circuit.id, 'port', port.name]), {
        name: path + port.name,
        index,
        priority: depth * 2 + 2,
      });
    }
    joinSchematicContacts(
      circuit.wires,
      points,
      wires,
      join,
      (count) => {
        comparisons += count;
        if (comparisons > 5_000_000)
          fail(
            'This schematic exceeds the connectivity update limit. Reduce its size before updating.',
          );
      },
      { firstPoint, trace },
    );
  }
  return { pins, anchors, wireAnchors, names, root, join, points };
}
