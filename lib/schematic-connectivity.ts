import { pinPositions, type Circuit, type Part, type Point } from './circuit';
import { unitGraphics } from './library';
import { schematicSheetBlocks, schematicSheetPorts, type SheetPage } from './schematic-hierarchy';
import { child, children, val } from './sexpr';

export class SchematicConnectionConflict extends Error {}

export type Pin = {
  key: string;
  part: Part;
  number: string;
  index: number;
  noConnect: boolean;
  position: Point;
  electricalType: string;
};
export const pcbPinKey = (ref: string, number: string) => JSON.stringify([ref, number]);
const fail = (message: string): never => {
  throw new Error(message);
};
const key = (p: Point) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;

function joinPageGeometry(
  circuit: Circuit,
  points: Point[],
  firstPoint: number,
  wires: number[],
  join: (a: number, b: number) => void,
  spend: (count: number) => void,
) {
  // Buckets only filter candidates. The original distance/bounds predicate
  // still determines every connection.
  const cell = 10;
  const bucketKey = (x: number, y: number) => `${x},${y}`;
  const buckets = new Map<string, number[]>();
  const long: number[] = [];
  const segments = circuit.wires.map((wire, index) => {
    const { a, b } = wire;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const segment = {
      a,
      dx,
      dy,
      length: Math.hypot(dx, dy),
      minX: Math.min(a.x, b.x) - 0.00005,
      maxX: Math.max(a.x, b.x) + 0.00005,
      minY: Math.min(a.y, b.y) - 0.00005,
      maxY: Math.max(a.y, b.y) + 0.00005,
    };
    const minX = Math.floor(segment.minX / cell),
      maxX = Math.floor(segment.maxX / cell),
      minY = Math.floor(segment.minY / cell),
      maxY = Math.floor(segment.maxY / cell);
    const count = (maxX - minX + 1) * (maxY - minY + 1);
    if (!Number.isFinite(count) || count > 256) long.push(index);
    else
      for (let x = minX; x <= maxX; x++)
        for (let y = minY; y <= maxY; y++) {
          const key = bucketKey(x, y),
            candidates = buckets.get(key) ?? [];
          candidates.push(index);
          buckets.set(key, candidates);
        }
    return segment;
  });
  const coordinates = new Map<string, number>();
  for (let i = firstPoint; i < points.length; i++) {
    const p = points[i];
    const previous = coordinates.get(key(p));
    if (previous !== undefined) join(i, previous);
    coordinates.set(key(p), i);
    const nearby = buckets.get(bucketKey(Math.floor(p.x / cell), Math.floor(p.y / cell))) ?? [];
    spend(nearby.length + long.length);
    // Both lists follow native wire order; merge them to retain exact traversal.
    let local = 0,
      distant = 0;
    while (local < nearby.length || distant < long.length) {
      const j =
        distant === long.length || (local < nearby.length && nearby[local] < long[distant])
          ? nearby[local++]
          : long[distant++];
      const s = segments[j];
      if (
        s.length > 0 &&
        Math.abs((p.x - s.a.x) * s.dy - (p.y - s.a.y) * s.dx) / s.length < 0.00005 &&
        p.x >= s.minX &&
        p.x <= s.maxX &&
        p.y >= s.minY &&
        p.y <= s.maxY
      )
        join(i, wires[j]);
    }
  }
}

type NetName = {
  name: string;
  index: number;
  priority: number;
  scope?: string;
};

/** Compile geometry on each sheet before joining project signals and sheet ports. */
export function schematicConnectivity(
  pages: readonly SheetPage[],
  conflictingReferences?: ReadonlySet<string>,
) {
  const hierarchical = pages.length > 1;
  let partCount = 0;
  let wireCount = 0;
  let comparisons = 0;
  const points: Point[] = [];
  const parents: number[] = [];
  const add = (point: Point) => {
    if (points.length >= 30_000) fail('This schematic exceeds the connectivity update limit.');
    points.push(point);
    parents.push(parents.length);
    return parents.length - 1;
  };
  const root = (n: number): number => {
    while (parents[n] !== n) {
      parents[n] = parents[parents[n]];
      n = parents[n];
    }
    return n;
  };
  const join = (a: number, b: number) => {
    parents[root(a)] = root(b);
  };
  const names: NetName[] = [];
  const signals = new Map<string, number>();
  const named = (signal: string, name: NetName) => {
    const previous = signals.get(signal);
    if (previous !== undefined) join(name.index, previous);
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
    const noConnects = new Set((circuit.noConnects ?? []).map(key));
    const sheetSignals = new Map<string, number>();
    const label = (name: string, index: number, global: boolean) => {
      const previous = sheetSignals.get(name);
      if (previous !== undefined) join(index, previous);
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
      const definitions = unitGraphics(library, part.unit || 1).flatMap((s) => children(s, 'pin'));
      const positions = pinPositions(part, library);
      const power = child(library, 'power');
      definitions.forEach((pin, i) => {
        const index = add(positions[i]);
        const number = val(child(pin, 'number'));
        const pinKey = pcbPinKey(
          conflicted ? JSON.stringify([part.ref, part.id]) : part.ref,
          number,
        );
        const previous = physical.get(pinKey);
        if (previous !== undefined) join(index, previous);
        physical.set(pinKey, index);
        pins.push({
          key: pinKey,
          part,
          number,
          index,
          noConnect: noConnects.has(key(positions[i])),
          position: positions[i],
          electricalType: val(pin),
        });
        if (power && definitions.length === 1 && val(pin) === 'power_in')
          label(part.value, index, val(power) !== 'local');
        else if (
          !power &&
          val(pin) === 'power_in' &&
          (pin.includes('hide') || val(child(pin, 'hide')) === 'yes')
        )
          label(val(child(pin, 'name')), index, true);
      });
    }
    circuit.labels.forEach((item) => label(item.text, addAnchor(item), item.scope === 'global'));
    circuit.junctions.forEach(addAnchor);
    for (const block of schematicSheetBlocks(circuit))
      for (const pin of block.pins)
        interfaces.set(JSON.stringify([block.id, pin.name]), addAnchor(pin));
    for (const port of schematicSheetPorts(circuit)) {
      const index = addAnchor(port);
      const parentPin = interfaces.get(JSON.stringify([blockId, port.name]));
      if (parentPin !== undefined) join(index, parentPin);
      named(JSON.stringify([circuit.id, 'port', port.name]), {
        name: path + port.name,
        index,
        priority: depth * 2 + 2,
      });
    }
    joinPageGeometry(circuit, points, firstPoint, wires, join, (count) => {
      comparisons += count;
      if (comparisons > 5_000_000)
        fail(
          'This schematic exceeds the connectivity update limit. Reduce its size before updating.',
        );
    });
  }
  return { pins, anchors, wireAnchors, names, root, join };
}
