import type { Part } from '../../../lib/circuit';
import { displayPartValue } from '../../../lib/library/catalog';
import { passiveValue } from '../../../lib/passive-value';
import { PULSIM_TAG, tagMemberIds } from '../../../lib/component-tags';
import {
  projectComponentTags,
  projectSchematicPages,
  type Project,
} from '../../../lib/project/model';
import {
  conflictingSchematicReferences,
  preferredNetNames,
  schematicConnectivity,
  schematicNetName,
  type Pin,
} from '../../../lib/schematic/connectivity';
import { hasSimulationNoConnects } from '../../../lib/simulation/participation';

export type PowerNode = { id: string; label: string };
export type PowerBranch = {
  kind: 'R' | 'L' | 'C' | 'D' | 'S';
  ref: string;
  a: string;
  b: string;
  value: number;
  gate: string;
};
export type PowerCircuit = {
  nodes: PowerNode[];
  branches: PowerBranch[];
  gates: PowerNode[];
};

const passive = new Map<string, 'R' | 'L' | 'C'>([
  ['Device:R', 'R'],
  ['Device:R_Small', 'R'],
  ['Device:L', 'L'],
  ['Device:L_Small', 'L'],
  ['Device:C', 'C'],
  ['Device:C_Small', 'C'],
  ['Device:C_Polarized', 'C'],
]);
const diodes = new Set([
  'Device:D',
  'Device:D_Small',
  'Device:D_Schottky',
  'Device:D_Schottky_Small',
]);
const returns = new Set(['power:GND', 'Simulation_SPICE:0']);
const switchPattern = /^Transistor_FET:Q_NMOS_(GDS|GSD|DGS|DSG|SGD|SDG)$/;
const connector = /^Connector_Generic:Conn_01x(0[1-9]|1[0-6])$/;
const byRef = (a: Part, b: Part) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

// The only input to topology is the native circuit. The pin anchoring each net
// gives controls a stable binding across value edits and changes in array order.
export function powerCircuit(project: Project): PowerCircuit {
  const pages = projectSchematicPages(project);
  const tag = projectComponentTags(project.nativeFiles).find((t) => t.id === PULSIM_TAG);
  if (!tag?.componentIds.length)
    throw new Error(
      'Assign the #Pulsim tag in Properties → Setup to the circuit components and ground.',
    );
  const symbols = pages.flatMap(({ circuit }) => circuit.parts);
  const members = tagMemberIds(symbols, tag);
  const participates = (part: Part) => members.has(part.id);
  if (pages.some(({ circuit }) => hasSimulationNoConnects(circuit, participates)))
    throw new Error('Remove no-connect markers from simulated pins.');
  const parts = symbols.filter(participates).sort(byRef);
  if (parts.length > 160) throw new Error('Use up to 160 participating symbols.');
  if (conflictingSchematicReferences(pages).size)
    throw new Error('Assign unique references before using Pulsim.');
  const { pins, root, names } = schematicConnectivity(pages);
  const included = new Set(parts);
  const labels = preferredNetNames(names, root);
  const railLabels = new Set<Part>();
  const byPart = new Map<Part, Map<string, number>>();
  const groups = new Map<number, Pin[]>();
  for (const pin of pins) {
    if (!included.has(pin.part)) continue;
    if (
      pin.part.libId.startsWith('power:') &&
      (pin.powerLabel || pin.part.libId === 'power:PWR_FLAG')
    )
      railLabels.add(pin.part);
    const net = root(pin.index);
    const map = byPart.get(pin.part) ?? new Map<string, number>();
    if (map.has(pin.number)) throw new Error('Duplicate pin on ' + pin.part.ref + '.');
    map.set(pin.number, net);
    byPart.set(pin.part, map);
    const group = groups.get(net) ?? [];
    group.push(pin);
    groups.set(net, group);
  }
  function terminals(part: Part, count: number) {
    const map = byPart.get(part);
    if (
      !map ||
      map.size !== count ||
      Array.from({ length: count }, (_, i) => String(i + 1)).some((n) => !map.has(n))
    )
      throw new Error('Unsupported pin numbers on ' + part.ref + '.');
    return Array.from({ length: count }, (_, i) => map.get(String(i + 1))!);
  }
  const grounds = parts.filter((p) => returns.has(p.libId)).map((p) => terminals(p, 1)[0]);
  if (!grounds.length || grounds.some((n) => n !== grounds[0]))
    throw new Error('Tag power:GND with Pulsim and use one common ground net.');
  const ground = grounds[0];
  const byNet = new Map<number, PowerNode>();
  const gateGroups = new Map<number, string[]>();
  const refs = new Set<string>();
  const branches: PowerBranch[] = [];
  function label(net: number) {
    const group = groups.get(net)!;
    const named = labels.get(net);
    const terminal = group.find((pin) => connector.test(pin.part.libId));
    const fallback = terminal
      ? terminal.part.value + ' · ' + terminal.part.ref
      : schematicNetName([], group);
    return (named?.length ? schematicNetName(named, group) : fallback).slice(0, 92);
  }
  function node(net: number) {
    if (net === ground) return '0';
    if (!byNet.has(net)) {
      const id = groups
        .get(net)!
        .filter((pin) => !connector.test(pin.part.libId) && !railLabels.has(pin.part))
        .map((pin) => pin.part.ref + '.' + pin.number)
        .sort()[0];
      if (!id) throw new Error('A terminal is not connected to a power branch.');
      byNet.set(net, { id, label: label(net) });
    }
    return byNet.get(net)!.id;
  }
  for (const p of parts) {
    const { ref, libId } = p;
    if (railLabels.has(p) || returns.has(libId)) {
      terminals(p, 1);
      continue;
    }
    if (!/^[A-Za-z][A-Za-z0-9_+-]{0,47}$/.test(ref) || refs.has(ref.toUpperCase()))
      throw new Error('Use a unique annotated reference for ' + ref.slice(0, 52) + '.');
    refs.add(ref.toUpperCase());
    const port = connector.exec(libId);
    if (port) {
      terminals(p, Number(port[1]));
      continue;
    }
    const type = passive.get(libId);
    const pins = switchPattern.exec(libId)?.[1];
    let kind: PowerBranch['kind'],
      a: number,
      b: number,
      value = 0,
      gate = '';
    if (type) {
      kind = type;
      [a, b] = terminals(p, 2);
      value = passiveValue(displayPartValue(p), type);
      const [min, max] = type === 'R' ? [1e-6, 1e9] : type === 'L' ? [1e-12, 1000] : [1e-15, 1000];
      if (value < min || value > max) throw new Error(ref + ' is outside the Pulsim model range.');
    } else if (diodes.has(libId)) {
      kind = 'D';
      [b, a] = terminals(p, 2);
    } else if (pins) {
      kind = 'S';
      const t = terminals(p, 3);
      a = t[pins.indexOf('D')];
      b = t[pins.indexOf('S')];
      const input = t[pins.indexOf('G')];
      const linked = gateGroups.get(input) ?? [];
      linked.push(ref);
      gateGroups.set(input, linked);
      gate = linked[0];
    } else
      throw new Error(
        ref +
          ' (' +
          libId.slice(0, 64) +
          ') has no Pulsim model. Remove its #Pulsim tag or use a supported symbol.',
      );
    if (a === b) throw new Error(ref + ' has shorted terminals.');
    branches.push({ kind, ref, a: node(a), b: node(b), value, gate });
  }
  const gates = [...gateGroups].map(([net, members]) => {
    if (net === ground || byNet.has(net))
      throw new Error(members.join(', ') + ' needs a separate digital gate net.');
    return { id: members[0], label: members.join(' + ') + ' · ' + label(net) };
  });
  const nodes = [...byNet.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!branches.length || !nodes.length)
    throw new Error('Draw a grounded network of R, L, C, diodes or NMOS switches.');
  if (nodes.length > 32 || branches.length > 64 || gates.length > 8)
    throw new Error('Use at most 32 non-ground nodes, 64 branches and 8 gate nets.');
  return { nodes, branches, gates };
}
