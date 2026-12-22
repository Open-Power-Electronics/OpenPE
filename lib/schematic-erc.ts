import { pinPositions, type Circuit, type Part, type Point, type Wire } from './circuit';
import {
  schematicRuleDefinitions,
  schematicRuleIds,
  type RuleCheckResult,
  type SchematicRuleId,
  type SchematicRuleSeverities,
} from './design-rule-checks';
import { unitGraphics } from './library';
import { documentPinKey } from './project-net-groups';
import { conflictingSchematicReferences, pcbPinKey, schematicConnectivity } from './schematic-connectivity';
import {
  schematicInterfaceAnchors,
  schematicSheetBlocks,
  schematicSheetPorts,
  type SheetPage,
} from './schematic-hierarchy';
import { child, children, val } from './sexpr';

const pinTypes = new Set([
  'input',
  'output',
  'bidirectional',
  'tri_state',
  'passive',
  'free',
  'unspecified',
  'power_in',
  'power_out',
  'open_collector',
  'open_emitter',
  'no_connect',
]);
const optionalPins = new Set(['free', 'no_connect']);
const signalDrivers = new Set(['output', 'power_out', 'bidirectional', 'tri_state', 'passive']);
// Supported driver and power pin conflicts, in reporting priority order.
const driverConflicts = [
  ['output', 'output'],
  ['power_out', 'power_out'],
  ['output', 'power_out'],
  ['output', 'open_collector'],
  ['output', 'open_emitter'],
  ['power_out', 'tri_state'],
  ['power_out', 'open_collector'],
  ['power_out', 'open_emitter'],
  ['output', 'tri_state'],
  ['bidirectional', 'power_out'],
  ['bidirectional', 'open_emitter'],
  ['tri_state', 'power_in'],
  ['tri_state', 'open_collector'],
  ['tri_state', 'open_emitter'],
] as const;
const coordinate = (p: Point) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
const pointTolerance = 0.0001;
const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < pointTolerance;
const onSegment = (p: Point, w: Wire) => {
  const length = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  return (
    length > 0 &&
    Math.abs((p.x - w.a.x) * (w.b.y - w.a.y) - (p.y - w.a.y) * (w.b.x - w.a.x)) / length <
      0.00005 &&
    p.x >= Math.min(w.a.x, w.b.x) - 0.00005 &&
    p.x <= Math.max(w.a.x, w.b.x) + 0.00005 &&
    p.y >= Math.min(w.a.y, w.b.y) - 0.00005 &&
    p.y <= Math.max(w.a.y, w.b.y) + 0.00005
  );
};
type Pin = {
  part: Part;
  number: string;
  type: string;
  point: Point;
  physical: string;
  marker: boolean;
  name?: string;
  scope: string;
};
type IssueContext = {
  token?: string;
  components?: readonly { part: Pick<Part, 'ref'>; number?: string }[];
  nets?: readonly string[];
  schematicId?: string;
};

/** Read-only ERC over the accepted native sheet tree. */
export function runSchematicERC(
  circuit: Circuit,
  severities: SchematicRuleSeverities = {},
  pages: readonly SheetPage[] = [{ circuit, name: circuit.title }],
): RuleCheckResult {
  const partCount = pages.reduce((count, { circuit }) => count + circuit.parts.length, 0);
  const wireCount = pages.reduce((count, { circuit }) => count + circuit.wires.length, 0);
  if (partCount > 2000 || wireCount > 10000)
    throw new Error('ERC supports at most 2,000 components and 10,000 wires per project.');
  const owners = new Map<string, string>();
  for (const { circuit: sheet } of pages)
    for (const item of [
      ...sheet.parts,
      ...sheet.labels,
      ...sheet.wires,
      ...(sheet.noConnects ?? []),
    ])
      owners.set(item.id, sheet.id);
  const checkedRules = schematicRuleIds.filter((id) => severities[id] !== 'ignore');
  const result: RuleCheckResult = {
    kind: 'erc',
    complete: checkedRules.length === schematicRuleIds.length,
    truncated: false,
    checkedRules,
    issues: [],
    notes: [
      'Pin electrical types come from embedded libraries. Signal inputs accept passive pins; power inputs require a power output on the same net.',
      'Conditional tri-state and open-collector/open-emitter drive states are not simulated.',
      'Simulation exclusion and footprint assignment do not remove physical ERC connections.',
    ],
  };
  const report = (
    ruleId: SchematicRuleId,
    message: string,
    ids: string[],
    location?: Point,
    { token = '', components = [], nets = [], schematicId = owners.get(ids[0]) }: IssueContext = {},
  ) => {
    const override = severities[ruleId];
    if (override === 'ignore') return;
    if (result.issues.length >= 1000) {
      result.truncated = true;
      result.complete = false;
      return;
    }
    const objectIds = [...new Set(ids)].sort();
    if (objectIds.length > 64) {
      objectIds.length = 64;
      result.truncated = true;
      result.complete = false;
    }
    result.issues.push({
      id: `${ruleId}:${objectIds.join(',')}:${location ? coordinate(location) : ''}:${token}`,
      ruleId,
      severity: override ?? schematicRuleDefinitions[ruleId][1],
      message: message.slice(0, 2048),
      objectIds,
      ...(pages.length > 1 && schematicId ? { schematicId } : {}),
      ...(location ? { location: { x: location.x, y: location.y } } : {}),
      ...(components.length || nets.length
        ? {
            schematicContext: {
              components: components.slice(0, 64).map(({ part, number }) => ({
                reference: part.ref,
                ...(number ? { pin: number } : {}),
              })),
              nets: nets.slice(0, 8),
            },
          }
        : {}),
    });
  };
  let work = 0;
  const spend = () => {
    if (++work > 2_000_000)
      throw new Error('ERC exceeds its geometry work limit. Reduce long or overlapping geometry.');
  };
  const assertPoint = (point: Point) => {
    if (![point.x, point.y].every((value) => Number.isFinite(value) && Math.abs(value) <= 100000))
      throw new Error('ERC requires finite schematic coordinates within ±100,000 mm.');
  };
  for (const part of pages.flatMap(({ circuit }) => circuit.parts)) {
    assertPoint(part);
    if (!Number.isFinite(part.rotation))
      throw new Error('ERC requires finite component rotations.');
  }
  const parents = new Map(pages.map(({ circuit }) => [circuit.id, circuit]));
  for (const { circuit: sheet, parentId, blockId } of pages) {
    if (!parentId) continue;
    const block = schematicSheetBlocks(parents.get(parentId)!).find(({ id }) => id === blockId)!;
    const ports = schematicSheetPorts(sheet);
    const pins = new Map(block.pins.map((pin) => [pin.name, pin]));
    const names = new Set(ports.map((port) => port.name));
    for (const pin of block.pins) {
      if (!names.has(pin.name))
        report('erc.sheet-interface', `${block.name}: pin ${pin.name} has no child port.`,
          [pin.id], pin, { schematicId: parentId });
    }
    for (const port of ports) {
      const pin = pins.get(port.name);
      if (!pin || port.shape !== pin.shape)
        report(
          'erc.sheet-interface',
          pin
            ? `${block.name}: port ${port.name} is ${port.shape}, but its parent pin is ${pin.shape}.`
            : `${block.name}: port ${port.name} has no parent pin.`,
          [port.id], port, { schematicId: sheet.id },
        );
    }
  }
  const conflicts = conflictingSchematicReferences(pages);
  const conflicting = new Set(conflicts.keys());
  for (const parts of conflicts.values()) {
    report(
      'erc.reference-conflict',
      `${parts[0].ref} is assigned to unrelated symbols or repeated units. Assign unique component references.`,
      parts.map((part) => part.id),
      parts[0],
      { components: [{ part: parts[0] }] },
    );
  }
  const unknown = new Set<string>();
  const pinsBySheet = new Map<string, Pin[]>();
  for (const { circuit } of pages) {
    const pins: Pin[] = [];
    pinsBySheet.set(circuit.id, pins);
    for (const part of circuit.parts) {
      const library = circuit.libraries[part.libId];
      if (!library) throw new Error(`ERC cannot find embedded symbol ${part.libId}.`);
      const definitions = unitGraphics(library, part.unit || 1).flatMap((unit) =>
        children(unit, 'pin'),
      );
      const positions = pinPositions(part, library);
      const power = child(library, 'power');
      const marker = Boolean(power);
      for (let pinIndex = 0; pinIndex < definitions.length; pinIndex++) {
        spend();
        const definition = definitions[pinIndex],
          point = positions[pinIndex];
        assertPoint(point);
        const type = val(definition),
          number = val(child(definition, 'number'));
        const hidden = definition.includes('hide') || val(child(definition, 'hide')) === 'yes';
        pins.push({
          part,
          number,
          type,
          point,
          marker,
          physical: pcbPinKey(
            conflicting.has(part.ref.toUpperCase())
              ? JSON.stringify([part.ref, part.id])
              : part.ref,
            number,
          ),
          scope: pages.length > 1 && val(power) === 'local' ? circuit.id : '',
          ...(type === 'power_in' && marker && definitions.length === 1
            ? { name: part.value }
            : type === 'power_in' && hidden
              ? { name: val(child(definition, 'name')) }
              : {}),
        });
        if (pins.length > 30000) throw new Error('ERC supports at most 30,000 physical anchors.');
        if (!pinTypes.has(type)) {
          unknown.add(type || '(missing)');
          result.complete = false;
          report(
            'erc.pin-type-unsupported',
            `${part.ref} pin ${number} has unsupported electrical type ${type || '(missing)'}. Driver and unconnected-pin checks cannot classify it.`,
            [part.id],
            point,
            { token: number, components: [{ part, number }] },
          );
        }
      }
    }
    const anchors =
      circuit.wires.length * 2 +
      pins.length +
      circuit.labels.length +
      circuit.junctions.length +
      schematicInterfaceAnchors(circuit).length;
    if (anchors > 30000 || (circuit.noConnects?.length ?? 0) > 30000)
      throw new Error(
        'ERC supports at most 30,000 physical anchors and 30,000 no-connect markers.',
      );
    for (const point of [...circuit.labels, ...circuit.junctions, ...(circuit.noConnects ?? [])])
      assertPoint(point);
  }
  if (unknown.size)
    result.notes.push(
      `Unchecked pin electrical types: ${[...unknown]
        .sort()
        .slice(0, 16)
        .map((type) => type.slice(0, 100))
        .join(', ')}${unknown.size > 16 ? ', …' : ''}.`,
    );

  const topology = schematicConnectivity(pages, conflicting);
  const groupByPin = new Map(
    topology.pins.map((pin) => [documentPinKey(pin.part.id, pin.number), topology.root(pin.index)]),
  );
  type Named = { name: string; id: string; point: Point; scope: string };
  type Group = { members: Pin[]; labels: Named[]; connected: boolean };
  const networks = new Map<number, Group>();
  const network = (key: number) => {
    const current = networks.get(key);
    if (current) return current;
    const created: Group = { members: [], labels: [], connected: false };
    networks.set(key, created);
    return created;
  };
  for (const index of topology.wireAnchors) network(topology.root(index)).connected = true;
  for (const { circuit } of pages) {
    for (const label of circuit.labels) {
      const group = network(topology.root(topology.anchors.get(label.id)!));
      group.connected = true;
      group.labels.push({
        name: label.text,
        id: label.id,
        point: label,
        scope: pages.length > 1 && label.scope !== 'global' ? circuit.id : '',
      });
    }
    for (const anchor of schematicInterfaceAnchors(circuit))
      network(topology.root(topology.anchors.get(anchor.id)!)).connected = true;
    for (const pin of pinsBySheet.get(circuit.id)!) {
      const index = groupByPin.get(documentPinKey(pin.part.id, pin.number));
      if (index === undefined) throw new Error('ERC could not resolve a component pin network.');
      const group = network(index);
      if (group.members.length && group.members[0].physical !== pin.physical)
        group.connected = true;
      group.members.push(pin);
    }
  }
  const noConnectPins = new Set<string>();
  const connected = (index: number) => networks.get(index)!.connected;
  for (const { circuit } of pages) {
    const pins = pinsBySheet.get(circuit.id)!;
    const wireBuckets = new Map<string, number[]>(),
      longWires: number[] = [];
    circuit.wires.forEach((wire, index) => {
      assertPoint(wire.a);
      assertPoint(wire.b);
      const minX = Math.floor((Math.min(wire.a.x, wire.b.x) - 0.0001) / 10);
      const maxX = Math.floor((Math.max(wire.a.x, wire.b.x) + 0.0001) / 10);
      const minY = Math.floor((Math.min(wire.a.y, wire.b.y) - 0.0001) / 10);
      const maxY = Math.floor((Math.max(wire.a.y, wire.b.y) + 0.0001) / 10);
      if ((maxX - minX + 1) * (maxY - minY + 1) > 256) {
        longWires.push(index);
        return;
      }
      for (let x = minX; x <= maxX; x++)
        for (let y = minY; y <= maxY; y++) {
          spend();
          const key = `${x},${y}`,
            entries = wireBuckets.get(key) ?? [];
          entries.push(index);
          wireBuckets.set(key, entries);
        }
    });
    const hasTouchingWire = (point: Point, except = -1) => {
      const local = wireBuckets.get(`${Math.floor(point.x / 10)},${Math.floor(point.y / 10)}`);
      for (const candidates of [local, longWires]) {
        if (!candidates) continue;
        for (const index of candidates) {
          spend();
          if (index !== except && onSegment(point, circuit.wires[index])) return true;
        }
      }
      return false;
    };
    const pointBuckets = new Map<string, { point: Point; pin?: Pin; labelId?: string }[]>();
    for (const entry of [
      ...pins.map((pin) => ({ point: pin.point, pin })),
      ...[...circuit.labels, ...schematicInterfaceAnchors(circuit)].map((label) => ({
        point: label,
        labelId: label.id,
      })),
    ]) {
      const key = `${Math.floor(entry.point.x)},${Math.floor(entry.point.y)}`;
      const entries = pointBuckets.get(key) ?? [];
      entries.push(entry);
      pointBuckets.set(key, entries);
    }
    const touchingPoints = (point: Point) => {
      const found: { point: Point; pin?: Pin; labelId?: string }[] = [];
      const minX = Math.floor(point.x - pointTolerance);
      const maxX = Math.floor(point.x + pointTolerance);
      const minY = Math.floor(point.y - pointTolerance);
      const maxY = Math.floor(point.y + pointTolerance);
      for (let x = minX; x <= maxX; x++)
        for (let y = minY; y <= maxY; y++)
          for (const entry of pointBuckets.get(`${x},${y}`) ?? []) {
            spend();
            if (same(entry.point, point)) found.push(entry);
          }
      return found;
    };
    for (const marker of circuit.noConnects ?? []) {
      const nearby = touchingPoints(marker);
      const attached = nearby.flatMap((entry) => (entry.pin ? [entry.pin] : []));
      if (!nearby.length) {
        report(
          'erc.no-connect-misplaced',
          'No-connect marker is not on a component pin or label.',
          [marker.id],
          marker,
        );
        continue;
      }
      const linked = attached.some((pin) =>
        connected(groupByPin.get(documentPinKey(pin.part.id, pin.number))!),
      );
      if (linked)
        report(
          'erc.no-connect-connected',
          'No-connect marker is on an electrically connected pin.',
          [marker.id, ...attached.map((pin) => pin.part.id)],
          marker,
          { components: attached },
        );
      else attached.forEach((pin) => noConnectPins.add(pin.physical));
    }
    circuit.wires.forEach((wire, index) => {
      if (same(wire.a, wire.b))
        report('erc.wire-zero-length', 'Wire has zero length.', [wire.id], wire.a);
      else
        for (const [end, point] of [wire.a, wire.b].entries())
          if (!hasTouchingWire(point, index) && !touchingPoints(point).length)
            report(
              'erc.wire-dangling',
              'Wire endpoint has no pin, label or continuing wire.',
              [wire.id],
              point,
              { token: String(end) },
            );
    });
    for (const label of circuit.labels)
      if (
        !hasTouchingWire(label) &&
        !touchingPoints(label).some((entry) => entry.pin || entry.labelId !== label.id)
      )
        report(
          'erc.label-dangling',
          `Net label ${label.text} is not attached to a wire, component pin or another label.`,
          [label.id],
          label,
          { nets: [label.text] },
        );
  }
  networks.forEach((group, index) => {
    const members = group.members;
    const namesFor = (pins: Pin[]): Named[] =>
      pins.flatMap((pin) =>
        pin.name === undefined
          ? []
          : [{ name: pin.name, id: pin.part.id, point: pin.point, scope: pin.scope }],
      );
    const explicit = [...group.labels, ...namesFor(members.filter((pin) => pin.marker))];
    const named = explicit.length ? explicit : namesFor(members);
    const byScope = new Map<string, Named[]>();
    for (const item of named) {
      const group = byScope.get(item.scope) ?? [];
      group.push(item);
      byScope.set(item.scope, group);
    }
    const conflict = [...byScope.values()].find(
      (items) => new Set(items.map(({ name }) => name)).size > 1,
    );
    const names = [...new Set((conflict ?? named).map(({ name }) => name))];
    const physicalPins = new Map<string, Pin[]>();
    for (const pin of members) {
      const declarations = physicalPins.get(pin.physical) ?? [];
      declarations.push(pin);
      physicalPins.set(pin.physical, declarations);
    }
    const unique: Pin[] = [];
    let ambiguousTypes = false;
    for (const [, declarations] of [...physicalPins].sort(([a], [b]) => a.localeCompare(b))) {
      declarations.sort(
        (a, b) => a.part.id.localeCompare(b.part.id) || a.type.localeCompare(b.type),
      );
      const types = [...new Set(declarations.map((pin) => pin.type))].sort();
      if (types.length === 1) {
        unique.push(declarations[0]);
        continue;
      }
      ambiguousTypes = true;
      result.complete = false;
      const pin = declarations[0];
      report(
        'erc.pin-type-inconsistent',
        `${pin.part.ref} pin ${pin.number} has inconsistent electrical types across its symbol declarations: ${types.join(', ')}. Its driver and unconnected-pin checks are incomplete.`,
        declarations.map((item) => item.part.id),
        pin.point,
        { token: pin.number, components: [pin], nets: names },
      );
      // Preserve the shared physical network without choosing a declaration's
      // electrical type. A declared NC remains meaningful despite that ambiguity.
      const noConnect = declarations.find((item) => item.type === 'no_connect');
      if (noConnect) unique.push(noConnect);
    }
    if (
      ambiguousTypes &&
      !result.notes.includes(
        'Inconsistent physical pin electrical types prevent complete driver classification.',
      )
    )
      result.notes.push(
        'Inconsistent physical pin electrical types prevent complete driver classification.',
      );
    for (const pin of unique) {
      if (pin.type === 'no_connect' && connected(index))
        report(
          'erc.no-connect-connected',
          `${pin.part.ref} pin ${pin.number} is declared no-connect but is electrically connected.`,
          [pin.part.id],
          pin.point,
          { token: pin.number, components: [pin], nets: names },
        );
      else if (
        !connected(index) &&
        !pin.marker &&
        pinTypes.has(pin.type) &&
        !optionalPins.has(pin.type) &&
        !noConnectPins.has(pin.physical)
      )
        report(
          'erc.pin-unconnected',
          `${pin.part.ref} pin ${pin.number} (${pin.type}) is unconnected. Wire it or place a no-connect marker.`,
          [pin.part.id],
          pin.point,
          { token: pin.number, components: [pin] },
        );
    }
    if (conflict)
      report(
        'erc.net-name-conflict',
        `One connected network has conflicting names: ${names.slice(0, 8).join(', ')}.`,
        conflict.map((item) => item.id),
        conflict[0].point,
        { nets: names },
      );
    const byType = new Map<string, Pin[]>();
    for (const pin of unique) {
      const typed = byType.get(pin.type) ?? [];
      if (typed.length < 2) typed.push(pin);
      byType.set(pin.type, typed);
    }
    for (const [first, second] of driverConflicts) {
      const a = byType.get(first)?.[0];
      const b = byType.get(second)?.[first === second ? 1 : 0];
      if (!a || !b) continue;
      report(
        'erc.output-conflict',
        `${a.part.ref} pin ${a.number} (${first}) and ${b.part.ref} pin ${b.number} (${second}) share this network.`,
        [a.part.id, b.part.id],
        a.point,
        { components: [a, b], nets: names },
      );
      break;
    }
    const unspecified = byType.get('unspecified')?.[0];
    const other = unique.find(
      (pin) => pin !== unspecified && pinTypes.has(pin.type) && !optionalPins.has(pin.type),
    );
    if (unspecified && other)
      report(
        'erc.pin-conflict',
        `${unspecified.part.ref} pin ${unspecified.number} has unspecified electrical type and shares a network with ${other.part.ref} pin ${other.number}.`,
        [unspecified.part.id, other.part.id],
        unspecified.point,
        { components: [unspecified, other], nets: names },
      );
    if (ambiguousTypes || !connected(index)) return;
    const powerInput =
      unique.find((pin) => pin.type === 'power_in' && !pin.marker) ?? byType.get('power_in')?.[0];
    const input = byType.get('input')?.[0];
    if (powerInput && !byType.has('power_out')) {
      const name = names.length === 1 ? ` on ${names[0]}` : '';
      report(
        'erc.power-undriven',
        `${powerInput.part.ref} pin ${powerInput.number}${name} has no power output on its network.`,
        [powerInput.part.id],
        powerInput.point,
        { components: [powerInput], nets: names },
      );
    } else if (!powerInput && input && !unique.some((pin) => signalDrivers.has(pin.type))) {
      report(
        'erc.input-undriven',
        `${input.part.ref} pin ${input.number} has no signal driver on its network.`,
        [input.part.id],
        input.point,
        { components: [input], nets: names },
      );
    }
  });
  if (result.truncated)
    result.notes.push(
      'The report is incomplete: at most 1,000 issues and 64 object links per issue are retained.',
    );
  return result;
}
