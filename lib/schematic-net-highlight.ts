import type { Part, Wire } from './circuit';
import { child } from './sexpr';
import type { SheetPage } from './schematic-hierarchy';
import {
  conflictingSchematicReferences,
  preferredNetNames,
  schematicConnectivity,
  schematicNetName,
  type Pin,
} from './schematic-connectivity';

type Edge = { to: number; wire?: string };
type Network = { pins: Pin[]; wires: Wire[]; markers: string[] };
type TagHighlight = {
  net?: never;
  color: string;
  symbols: Map<string, string>;
  markers: Set<string>;
  wires: Map<string, [number, number][]>;
};

type NetHighlight = {
  net: string;
  color?: never;
  symbols: Set<string>;
  markers: Set<string>;
  wires: Set<string>;
};
export type SchematicHighlight = TagHighlight | NetHighlight;

/** Keep the compiler's exact sheet-local contacts. A name, port or repeated
 * physical pin may link two drawing islands but never creates a drawn line. */
export function schematicNetIndex(pages: readonly SheetPage[]) {
  const aliases = new Map<number, number>();
  const vertex = (i: number) => aliases.get(i) ?? i;
  const contacts = new Map<string, number[]>();
  const links: [number, number][] = [];
  const hubs = new Map<string, number>();
  let count = 0;
  const conflicting = new Set(conflictingSchematicReferences(pages).keys());
  const { pins, anchors, points, names, root } = schematicConnectivity(pages, conflicting, {
    coincident: (i, previous) => aliases.set(i, vertex(previous)),
    contact(wire, i) {
      if (++count > 150_000) throw new Error('Too many wire contacts for schematic highlighting.');
      const ids = contacts.get(wire.id) ?? [];
      ids.push(vertex(i));
      contacts.set(wire.id, ids);
    },
    link(a, b, signal) {
      // A shared signal connects through a virtual hub, never through an
      // unrelated power symbol encountered between two pins in file order.
      if (signal === undefined) links.push([a, b]);
      else {
        let hub = hubs.get(signal);
        if (hub === undefined) {
          hub = -hubs.size - 1;
          hubs.set(signal, hub);
          links.push([hub, b]);
        }
        links.push([hub, a]);
      }
    },
  });

  const groups = new Map<number, Network>();
  function group(i: number) {
    const id = root(i);
    const net = groups.get(id) ?? { pins: [], wires: [], markers: [] };
    groups.set(id, net);
    return net;
  }
  const power = new Set<string>();
  for (const { circuit } of pages) {
    for (const part of circuit.parts)
      if (child(circuit.libraries[part.libId], 'power')) power.add(part.id);
    for (const wire of circuit.wires) group(anchors.get(wire.id)!).wires.push(wire);
    for (const marker of [...circuit.labels, ...circuit.junctions])
      group(anchors.get(marker.id)!).markers.push(marker.id);
  }
  for (const pin of pins) group(pin.index).pins.push(pin);
  const preferred = preferredNetNames(names, root);
  const nets: { id: string; name: string }[] = [];
  const unnamed = new Set<string>();
  for (const [id, net] of groups) {
    const labels = preferred.get(id) ?? [];
    if (!net.wires.length && !labels.length && new Set(net.pins.map((p) => p.key)).size < 2)
      continue;
    const name = schematicNetName(labels, net.pins);
    if (!name) unnamed.add(String(id));
    nets.push({ id: String(id), name: name || 'Wire ' + unnamed.size });
  }
  const order = new Intl.Collator(undefined, { numeric: true });
  nets.sort((a, b) => order.compare(a.name, b.name));

  function whole(id: string): NetHighlight {
    const net = groups.get(Number(id))!;
    return {
      net: id,
      symbols: new Set(net.pins.map((pin) => pin.part.id)),
      markers: new Set(net.markers),
      wires: new Set(net.wires.map((wire) => wire.id)),
    };
  }

  function tagged(
    members: ReadonlyMap<string, string>,
    owners: ReadonlyMap<string, Part>,
    color: string,
  ) {
    const result: TagHighlight = {
      color,
      symbols: new Map(members),
      markers: new Set(),
      wires: new Map(),
    };
    const graph = new Map<number, Edge[]>();
    const positions = new Map<string, (v: number) => number>();
    function connect(a: number, b: number, wire?: string) {
      if (a === b) return;
      const left = graph.get(a) ?? [],
        right = graph.get(b) ?? [];
      left.push({ to: b, wire });
      right.push({ to: a, wire });
      graph.set(a, left);
      graph.set(b, right);
    }
    for (const [a, b] of links) connect(vertex(a), vertex(b));
    for (const net of groups.values()) {
      const terminals = net.pins.filter((p) => members.has(p.part.id) && !p.noConnect);
      if (new Set(terminals.map((pin) => owners.get(pin.part.id)!.id)).size < 2) continue;
      for (const { id, a, b } of net.wires) {
        const ids = contacts.get(id)?.slice();
        if (!ids) continue;
        const axis = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y';
        ids.sort((i, j) => points[i][axis] - points[j][axis]);
        positions.set(id, (v) =>
          Math.min(1, Math.max(0, (points[v][axis] - a[axis]) / (b[axis] - a[axis]))),
        );
        for (let i = 1; i < ids.length; i++) connect(ids[i - 1], ids[i], id);
      }

      // Exhaust actual wire connections before following remote labels. Trace
      // back from tagged terminals only, leaving side branches in context.
      const start = vertex(terminals[0].index);
      const parent = new Map<number, Edge>();
      const queue = [start];
      const remote: { from: number; to: number }[] = [];
      const visit = (from: number, to: number, wire?: string) => {
        if (to === start || parent.has(to)) return;
        parent.set(to, { to: from, wire });
        queue.push(to);
      };
      for (let i = 0, j = 0; i < queue.length || j < remote.length;) {
        if (i === queue.length) {
          const { from, to } = remote[j++];
          visit(from, to);
          continue;
        }
        const from = queue[i++];
        for (const { wire, to } of graph.get(from) ?? []) {
          if (wire) visit(from, to, wire);
          else remote.push({ from, to });
        }
      }
      const used = new Set([start]);
      for (const pin of terminals) {
        let v = vertex(pin.index);
        while (!used.has(v)) {
          const edge = parent.get(v);
          if (!edge)
            throw new Error('Could not trace the schematic connection at ' + pin.part.ref + '.');
          used.add(v);
          if (edge.wire) {
            const segments = result.wires.get(edge.wire) ?? [];
            const at = positions.get(edge.wire)!;
            segments.push([at(v), at(edge.to)]);
            result.wires.set(edge.wire, segments);
          }
          v = edge.to;
        }
      }
      for (const id of net.markers) if (used.has(vertex(anchors.get(id)!))) result.markers.add(id);
      for (const pin of net.pins)
        if (power.has(pin.part.id) && used.has(vertex(pin.index)))
          result.symbols.set(pin.part.id, color);
    }
    return result;
  }
  function hiddenConnections(hidden: ReadonlySet<string>) {
    const ids = new Set<string>();
    for (const id of hidden) {
      const net = groups.get(Number(id));
      if (!net) continue;
      for (const wire of net.wires) ids.add(wire.id);
      for (const marker of net.markers) ids.add(marker);
    }
    return ids;
  }
  function pinNets() {
    return nets.flatMap(({ id }) =>
      groups.get(Number(id))!.pins.map(({ key, part }) => ({ id, key, partId: part.id })),
    );
  }
  function powerLabels(id: string) {
    return new Set(groups.get(Number(id))!.pins.filter((p) => p.powerLabel).map((p) => p.part.id));
  }
  return { nets, whole, tagged, hiddenConnections, pinNets, powerLabels, unnamed, conflicting };
}
