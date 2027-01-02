import { partPinGeometry, type Circuit, type Part } from '../../../lib/circuit';
import { child, val, type SExpr } from '../../../lib/kicad/sexpr';
import { unitPins } from '../../../lib/library/catalog';
import { isOwnedCircuit, isOwnedProjectNode } from '../../../lib/project/immutable';
import { onWire, samePoint } from '../../../lib/schematic/wiring';
import { edgeBounds, makeBoundsIndex, queryBoundsIndex } from '../../../lib/pcb/collision';
import {
  schematicSymbols,
  type SheetPage,
  type SchematicSymbols,
} from '../../../lib/schematic/hierarchy';
import { schematicAnchors, schematicJoins } from '../../../lib/schematic/contacts';
import { schematicConnectivity } from '../../../lib/schematic/connectivity';
import { hasSimulationNoConnects, simulationParts } from '../../../lib/simulation/participation';

// The property inspector needs circuit connections and probes without loading
// the transient compiler and its reviewed power-stage profiles.
export type TransientConfig = {
  inputId: string;
  pwmId: string;
  outputId: string;
  switchId: string;
  currentId: string;
  voltage: number;
  frequency: number;
  duty: number;
  stop: number;
  step: number;
};
export type ProbeTarget = { kind: 'voltage' | 'current'; id: string; pin?: number };
export type SpiceTrace = {
  label: string;
  unit: 'V' | 'A';
  vector: string;
  targets?: ProbeTarget[];
  /** Compiler-owned dissipative path, using the same passive current convention. */
  dissipation?: {
    positivePin: string;
    negativePin: string;
    positiveNode: string;
    negativeNode: string;
    method: 'resistor' | 'diode' | 'switch' | 'mosfet';
  };
};
export type SpiceDeck = {
  modelId?: string;
  modelIds?: string[];
  compatibility?: 'ps' | 'psa';
  netlist: string;
  traces: SpiceTrace[];
  assumptions: string[];
  stop: number;
};
export type SimulationResult = {
  version: string;
  time: number[];
  traces: (SpiceTrace & { values: number[] })[];
  log: string;
  /** Signed power integrated before display reduction, over the final 20%. */
  dissipation?: {
    startS: number;
    endS: number;
    sampleCount: number;
    powers: { vector: string; powerW: number }[];
  };
};
export type SpiceCircuit = SchematicSymbols & { pages?: readonly SheetPage[] };

export function spiceCircuitForPages(pages: readonly SheetPage[]): SpiceCircuit {
  const symbols = schematicSymbols(pages);
  if (pages.length === 1) return symbols;
  return {
    ...symbols,
    libraries: Object.fromEntries(
      pages.flatMap(({ circuit }) => Object.entries(circuit.libraries)),
    ),
    pages,
  };
}

export const spiceLibrary = (d: SchematicSymbols, p: Part) =>
  d.symbolLibrary?.(p.id) ?? d.libraries[p.libId];

/** Shared by the reference generators, curated comparisons and basic models. */
export function spicePinSignature(pins: readonly SExpr[]) {
  return pins
    .map((pin) =>
      JSON.stringify([
        val(child(pin, 'number')),
        child(pin, 'at')?.slice(1),
        child(pin, 'length')?.slice(1),
        pin[1],
      ]),
    )
    .sort()
    .join('|');
}

const signatures = new WeakMap<readonly SExpr[], string>();
export function spiceUnitPins(library: SExpr, unit: number) {
  const pins = unitPins(library, unit);
  let signature = signatures.get(pins);
  if (signature === undefined) {
    signature = spicePinSignature(pins);
    if (isOwnedProjectNode(library)) signatures.set(pins, signature);
  }
  return { pins, signature };
}

export const spiceHasNoConnects = (d: SpiceCircuit) =>
  d.pages?.some(({ circuit }) => hasSimulationNoConnects(circuit)) ?? hasSimulationNoConnects(d);
/** Bind a curated sheet's intentional open pins independent of page order and IDs.
 * A wired marker is never a substitute for an unconnected device terminal. */
const openPins = new WeakMap<Circuit, string[]>();
function sheetOpenPins(sheet: Circuit) {
  if (!sheet.noConnects?.length) return [];
  const cached = openPins.get(sheet);
  if (cached) return cached;
  const terminals = sheet.parts.flatMap((p) => {
    const lib = sheet.libraries[p.libId];
    const { definitions: pins, positions } = partPinGeometry(p, lib);
    return positions.map((position, i) => ({
      position,
      id: p.ref + '.' + val(child(pins[i], 'number')),
    }));
  });
  const names = sheet.noConnects.map((marker) => {
    const matches = terminals.filter((t) => samePoint(t.position, marker)).map((t) => t.id);
    if (!matches.length || sheet.wires.some((w) => onWire(marker, w)))
      throw new Error('A no-connect marker must be on an open device terminal.');
    return matches.sort().join('|');
  });
  if (isOwnedCircuit(sheet)) openPins.set(sheet, names);
  return names;
}

export function spiceNoConnectPins(d: SpiceCircuit) {
  return (d.pages?.map(({ circuit }) => circuit) ?? [d]).flatMap(sheetOpenPins).sort();
}

// Page wrappers are caller-owned. Snapshot and check every ordered input
// used by schematicConnectivity, even when the array identity is unchanged.
type HierarchyContacts = Pick<ReturnType<typeof schematicConnectivity>, 'pins' | 'anchors'> & {
  sheets: Pick<SheetPage, 'circuit' | 'name' | 'parentId' | 'blockId'>[];
  roots: number[];
};
const ownedHierarchies = new WeakMap<readonly SheetPage[], HierarchyContacts>();
function hierarchyContacts(pages: readonly SheetPage[]) {
  const sheets = pages.map(({ circuit, name, parentId, blockId }) => ({
    circuit,
    name,
    parentId,
    blockId,
  }));
  const cached = ownedHierarchies.get(pages);
  if (
    cached &&
    cached.sheets.length === sheets.length &&
    cached.sheets.every((sheet, i) => {
      const current = sheets[i];
      return (
        sheet.circuit === current.circuit &&
        sheet.name === current.name &&
        sheet.parentId === current.parentId &&
        sheet.blockId === current.blockId
      );
    })
  )
    return cached;
  const { pins, anchors, points, root } = schematicConnectivity(sheets);
  const contacts = { sheets, pins, anchors, roots: points.map((_, i) => root(i)) };
  if (
    sheets.every(
      ({ circuit, name, parentId, blockId }) =>
        isOwnedCircuit(circuit) &&
        typeof name === 'string' &&
        (parentId === undefined || typeof parentId === 'string') &&
        (blockId === undefined || typeof blockId === 'string'),
    )
  )
    ownedHierarchies.set(pages, contacts);
  return contacts;
}

function hierarchicalSpiceNets(
  d: SpiceCircuit,
  pages: readonly SheetPage[],
  groundNames: readonly string[],
) {
  const { pins, anchors, roots } = hierarchyContacts(pages);
  const { root, join } = schematicJoins(roots.slice());
  const grounds = pins.filter(({ part }) => {
    const power = child(spiceLibrary(d, part), 'power');
    return (
      (power || part.libId.startsWith('power:') || part.libId === 'Simulation_SPICE:0') &&
      (['GND', '0', ...groundNames].includes(part.value) ||
        ['power:GND', 'Simulation_SPICE:0'].includes(part.libId))
    );
  });
  if (!grounds.length) throw new Error('Add a power:GND symbol before simulating.');
  grounds.forEach(({ index }) => join(index, grounds[0].index));
  const names = new Map<number, string>([[root(grounds[0].index), '0']]);
  const name = (index: number) => {
    const key = root(index);
    if (!names.has(key)) names.set(key, `n${names.size}`);
    return names.get(key)!;
  };
  const terminals = new Map<string, Map<string, number>>();
  for (const { part, number, index } of pins) {
    const byNumber = terminals.get(part.id) ?? new Map<string, number>();
    byNumber.set(number, index);
    terminals.set(part.id, byNumber);
  }
  return {
    node(part: Part, pin: string) {
      const index = terminals.get(part.id)?.get(pin);
      if (index === undefined) throw new Error(`${part.ref}: missing simulation pin ${pin}.`);
      return name(index);
    },
    probeNodes() {
      const entries: { node: string; target: ProbeTarget; label?: string }[] = [];
      for (const { circuit } of pages) {
        for (const item of [...circuit.wires, ...circuit.labels, ...circuit.junctions]) {
          entries.push({
            node: name(anchors.get(item.id)!),
            target: { kind: 'voltage', id: item.id },
            ...('text' in item && typeof item.text === 'string' && { label: item.text }),
          });
        }
        for (const p of simulationParts(circuit)) {
          [...(terminals.get(p.id) ?? [])].forEach(([number, index], pin) =>
            entries.push({
              node: name(index),
              target: { kind: 'voltage', id: p.id, pin },
              label: `${p.ref}:${number}`,
            }),
          );
        }
      }
      return entries;
    },
  };
}

// This partition contains only physical contacts. No profile-specific
// grounds, names, probe order or mutable union state can enter the cache.
const ownedContacts = new WeakMap<SpiceCircuit, ReturnType<typeof physicalContacts>>();
function physicalContacts(d: SpiceCircuit) {
  const { points, add, root, join } = schematicAnchors(null);
  const wires = d.wires.map((w) => {
    const a = add(w.a),
      b = add(w.b);
    join(a, b);
    return a;
  });
  const pins = new Map<string, Map<string, number>>();
  for (const p of d.parts) {
    const { definitions, positions } = partPinGeometry(p, d.libraries[p.libId]);
    pins.set(
      p.id,
      new Map(definitions.map((pin, i) => [val(child(pin, 'number')), add(positions[i])])),
    );
  }
  const labels = d.labels.map((l) => add(l));
  d.junctions.forEach(add);
  const pointIndex = makeBoundsIndex(
    points.map((point, index) => ({
      ...edgeBounds([point, point]),
      index,
    })),
  );
  const wireIndex = makeBoundsIndex(
    d.wires.map((wire, index) => ({
      ...edgeBounds([wire.a, wire.b]),
      index,
    })),
  );
  let work = 0;
  const spend = () => {
    if (++work > 2_000_000)
      throw new Error('Simulation netlist exceeds its connectivity work limit.');
  };
  points.forEach((p, i) => {
    const bounds = edgeBounds([p, p]);
    const nearbyPoints: number[] = [];
    queryBoundsIndex(
      pointIndex,
      bounds,
      0.0001,
      ({ index }) => {
        if (index < i && samePoint(p, points[index])) nearbyPoints.push(index);
      },
      spend,
    );
    for (const index of nearbyPoints.sort((a, b) => a - b)) join(i, index);
    const nearbyWires: number[] = [];
    queryBoundsIndex(
      wireIndex,
      bounds,
      0.0001,
      ({ index }) => {
        if (onWire(p, d.wires[index])) nearbyWires.push(index);
      },
      spend,
    );
    for (const index of nearbyWires.sort((a, b) => a - b)) join(i, wires[index]);
  });
  return { wires, pins, labels, roots: points.map((_, i) => root(i)) };
}

/** Only anchors connect crossings: endpoints, pins, labels and explicit junctions. */
export function spiceNets(d: SpiceCircuit, groundNames: readonly string[] = []) {
  if (d.pages) return hierarchicalSpiceNets(d, d.pages, groundNames);
  let contacts = ownedContacts.get(d);
  if (!contacts) {
    contacts = physicalContacts(d);
    if (isOwnedCircuit(d)) ownedContacts.set(d, contacts);
  }
  const { wires, pins, labels, roots } = contacts;
  const { root, join } = schematicJoins(roots.slice());
  const names = new Map<string, number>();
  d.labels.forEach((l, i) => {
    const labelName = groundNames.includes(l.text) ? 'GND' : l.text;
    const previous = names.get(labelName);
    if (previous !== undefined) join(labels[i], previous);
    names.set(labelName, labels[i]);
  });
  const grounds: number[] = [];
  for (const p of d.parts) {
    const lib = d.libraries[p.libId];
    if (!child(lib, 'power') && !p.libId.startsWith('power:') && p.libId !== 'Simulation_SPICE:0')
      continue;
    const pin = pins.get(p.id);
    if (pin?.size !== 1 || p.value === 'PWR_FLAG') continue;
    const index = [...pin.values()][0];
    const powerName = groundNames.includes(p.value) ? 'GND' : p.value;
    const previous = names.get(powerName);
    if (previous !== undefined) join(index, previous);
    names.set(powerName, index);
    if (
      p.value === 'GND' ||
      p.value === '0' ||
      p.libId === 'power:GND' ||
      p.libId === 'Simulation_SPICE:0' ||
      groundNames.includes(p.value)
    )
      grounds.push(index);
  }
  if (!grounds.length) throw new Error('Add a power:GND symbol before simulating.');
  grounds.forEach((n) => join(n, grounds[0]));
  const nodeNames = new Map<number, string>([[root(grounds[0]), '0']]);
  const name = (index: number) => {
    const r = root(index);
    if (!nodeNames.has(r)) nodeNames.set(r, `n${nodeNames.size}`);
    return nodeNames.get(r)!;
  };
  const node = (p: Part, pin: string) => {
    const index = pins.get(p.id)?.get(pin);
    if (index === undefined) throw new Error(`${p.ref}: missing simulation pin ${pin}.`);
    return name(index);
  };
  const probeNodes = () => {
    const entries: { node: string; target: ProbeTarget; label?: string }[] = [];
    const addTarget = (index: number, id: string, pin?: number, label?: string) =>
      entries.push({
        node: name(index),
        target: { kind: 'voltage', id, ...(pin === undefined ? {} : { pin }) },
        label,
      });
    d.wires.forEach((w, i) => addTarget(wires[i], w.id));
    d.labels.forEach((l, i) => addTarget(labels[i], l.id, undefined, l.text));
    simulationParts(d).forEach((p) =>
      [...pins.get(p.id)!.entries()].forEach(([number, index], i) =>
        addTarget(index, p.id, i, `${p.ref}:${number}`),
      ),
    );
    const junctionStart = roots.length - d.junctions.length;
    d.junctions.forEach((j, i) => addTarget(junctionStart + i, j.id));
    return entries;
  };
  return { node, probeNodes };
}
