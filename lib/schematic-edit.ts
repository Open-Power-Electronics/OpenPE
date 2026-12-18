import {
  type Circuit,
  type Point,
  type Part,
  type Wire,
  pinPositions,
  serializeCircuit,
  snap,
  uid,
  fmt,
} from './circuit';
import {
  schematicInterfaceAnchors,
  schematicSheetBlocks,
  schematicSheetNamePosition,
  schematicSheetPorts,
} from './schematic-hierarchy';
import { child, children, num, parseSExpr, val, quote, type SExpr } from './sexpr';
import { symbolAnnotation, unitGraphics } from './library';
import {
  isSchematicNoteStrokeType,
  schematicOutlineBounds,
  schematicPolylines,
  schematicTextBoxes,
  schematicTexts,
  type SchematicNoteStrokeType,
} from './schematic-text';
import { samePoint, onWire, orthogonalWiresOverlap, wireRoute } from './wiring';
import {
  routeSchematicSheetPinLead,
  sheetPinLeadClearsFrame,
  type SheetPinRoute,
} from './schematic-sheet-pin-route';
import { removePartConnections } from './schematic-delete';
import { schematicConnectivity, SchematicConnectionConflict } from './schematic-connectivity';
import { assertSheetConnectivity } from './schematic-sheet-extract';
import { isOwnedCircuit } from './immutable-project';
import { documentPinKey, projectNetGroups } from './project-net-groups';
import { fromProjectDocument, toProjectDocument } from './project-document';

type ConnectionNetIdentities = {
  readonly wireNets: ReadonlyMap<string, number>;
  readonly pointNets: ReadonlyMap<string, number>;
};
// A single entry pairs the source pins and their connectivity. Cache only
// completed poses of internally owned snapshots, never caller-frozen inputs.
type GestureSourceGeometry = {
  partPins: ReadonlyMap<string, readonly Point[]>;
  pins: readonly Point[];
  interfaces: ReturnType<typeof schematicInterfaceAnchors>;
  wireEnds: readonly Point[];
  pinKeys: ReadonlySet<string>;
  pointKeys: ReadonlyMap<Point, string>;
  branches: ReadonlySet<string>;
  incident: ReadonlyMap<string, readonly Wire[]>;
};
const gestureSources = new WeakMap<
  Circuit,
  {
    geometry: GestureSourceGeometry;
    nets: ConnectionNetIdentities;
  }
>();
const connectionPointKey = (point: Point) => `${point.x.toFixed(4)},${point.y.toFixed(4)}`;
function gestureSourceGeometry(source: Circuit): GestureSourceGeometry {
  const partPins = new Map(
    source.parts.map((part) => [part.id, pinPositions(part, source.libraries[part.libId])]),
  );
  const interfaces = schematicInterfaceAnchors(source);
  const pins = [...partPins.values()].flat().concat(interfaces);
  const pointKeys = new Map<Point, string>();
  const remember = (point: Point) => {
    const key = connectionPointKey(point);
    pointKeys.set(point, key);
    return key;
  };
  const wireEnds: Point[] = [];
  const incident = new Map<string, Wire[]>();
  for (const wire of source.wires)
    for (const point of [wire.a, wire.b]) {
      wireEnds.push(point);
      const key = remember(point);
      const wires = incident.get(key);
      if (wires) wires.push(wire);
      else incident.set(key, [wire]);
    }
  return {
    partPins,
    pins,
    interfaces,
    wireEnds,
    pointKeys,
    pinKeys: new Set(pins.map(remember)),
    branches: new Set([...source.junctions, ...source.labels, ...interfaces].map(remember)),
    incident,
  };
}
function connectionNetIdentities(
  source: Circuit,
  { partPins, interfaces: interfacePins, pointKeys }: GestureSourceGeometry,
): ConnectionNetIdentities {
  const wireNets = new Map<string, number>(),
    pinNets = new Map<string, number>(),
    pointNets = new Map<string, number>();
  projectNetGroups(source, interfacePins.length > 0).forEach((group, index) => {
    for (const wire of group.wires) wireNets.set(source.wires[wire].id, index);
    for (const pin of group.pins) pinNets.set(pin, index);
  });
  for (const part of source.parts) {
    const library = source.libraries[part.libId],
      definitions = unitGraphics(library, part.unit || 1).flatMap((group) =>
        children(group, 'pin'),
      ),
      positions = partPins.get(part.id)!;
    positions.forEach((point, index) => {
      const definition = definitions[index];
      if (!definition) throw new Error('A component has inconsistent pin definitions.');
      const net = pinNets.get(documentPinKey(part.id, val(child(definition, 'number'))));
      if (net === undefined) throw new Error('A component pin has no connection identity.');
      pointNets.set(pointKeys.get(point)!, net);
    });
  }
  for (const pin of interfacePins) {
    const net = pinNets.get(pin.id);
    if (net !== undefined) pointNets.set(pointKeys.get(pin)!, net);
  }
  return { wireNets, pointNets };
}

export type SelectableField = 'Reference' | 'Value' | 'Sim.Params';
export const fieldId = (id: string, field: SelectableField | 'Sheetname') => `field/${id}/${field}`;
type SelectedField =
  | { id: string; field: SelectableField }
  | { id: string; field: 'Sheetname' };
export function selectedField(id: string | null): SelectedField | null {
  const match = id?.match(/^field\/([^/]+)\/(Reference|Value|Sim\.Params|Sheetname)$/);
  if (!match) return null;
  const [, owner, field] = match;
  return field === 'Sheetname' ? { id: owner, field } : { id: owner, field: field as SelectableField };
}
export function objectPosition(d: Circuit, id: string): Point | null {
  const field = selectedField(id);
  if (field) {
    if (field.field === 'Sheetname') {
      const sheet = schematicSheetBlocks(d).find(({ id }) => id === field.id);
      return sheet ? { ...schematicSheetNamePosition(sheet) } : null;
    }
    const p = d.parts.find((p) => p.id === field.id);
    return p ? symbolAnnotation(p, d.libraries[p.libId], field.field) : null;
  }
  const object = [
      ...d.parts,
      ...d.labels,
      ...d.junctions,
      ...(d.noConnects || []),
      ...schematicTexts(d.original),
      ...schematicSheetPorts(d),
  ].find((p) => p.id === id);
  if (object) return object;
  const block = schematicSheetBlocks(d).find((sheet) => sheet.id === id);
  return block ? { x: block.x + block.width / 2, y: block.y + block.height / 2 } : null;
}
function setFieldPosition(d: Circuit, id: string, position: Point) {
  const field = selectedField(id)!;
  if (field.field === 'Sheetname') {
    const sheet = children(d.original ?? [], 'sheet').find(
      (node) => val(child(node, 'uuid')) === field.id,
    )!;
    const property = children(sheet, 'property').find(
      (node) => val(node).toLowerCase() === 'sheetname',
    )!;
    const at = child(property, 'at');
    if (at) {
      at[1] = fmt(position.x);
      at[2] = fmt(position.y);
    } else property.push(['at', fmt(position.x), fmt(position.y), '0']);
    const autoplaced = child(sheet, 'fields_autoplaced');
    if (autoplaced) sheet.splice(sheet.indexOf(autoplaced), 1);
    schematicSheetBlocks(d);
    return;
  }
  const p = d.parts.find((p) => p.id === field.id)!;
  // Materialize just this instance, preserving imported effects and other fields.
  const raw = children(parseSExpr(serializeCircuit(d)), 'symbol').find(
    (s) => val(child(s, 'uuid')) === p.id,
  )!;
  const property = children(raw, 'property').find((n) => val(n) === field.field)!;
  const at = child(property, 'at')!;
  at[1] = fmt(position.x);
  at[2] = fmt(position.y);
  p.raw = raw;
}

// Floating poses have an immutable gesture basis. Copy only objects that this
// pose can modify so retained symbol libraries and unrelated native content keep
// their identities. Ordinary editing functions still return detached documents.
function selectionPoseCopy(source: Circuit, ids: readonly string[]): Circuit {
  const selected = new Set(ids);
  const owners = new Set(ids.map((id) => selectedField(id)?.id).filter(Boolean));
  const original = source.original?.map((node) => {
    if (!Array.isArray(node) ||
      (node[0] !== 'text' && node[0] !== 'sheet' && node[0] !== 'hierarchical_label'))
      return node;
    const id = val(child(node, 'uuid'));
    return selected.has(id) || (node[0] === 'sheet' && selected.has(fieldId(id, 'Sheetname')))
      ? structuredClone(node)
      : node;
  });
  return {
    ...source,
    parts: source.parts.map((part) =>
      selected.has(part.id) || owners.has(part.id) ? { ...part } : part,
    ),
    wires: source.wires.map((wire) => (selected.has(wire.id) ? { ...wire } : wire)),
    labels: source.labels.map((label) => (selected.has(label.id) ? { ...label } : label)),
    junctions: source.junctions.map((point) => (selected.has(point.id) ? { ...point } : point)),
    ...(source.noConnects
      ? {
          noConnects: source.noConnects.map((point) =>
            selected.has(point.id) ? { ...point } : point,
          ),
        }
      : {}),
    ...(original?.some((node, index) => node !== source.original![index]) ? { original } : {}),
  };
}

/** Keep the sheet and its native attachment geometry in one pose. */
function poseSheetBlocks(
  d: Circuit,
  selected: ReadonlySet<string>,
  pose: (p: Point) => Point,
  operation?: 'rotate' | 'rotateReverse' | 'mirrorX' | 'mirrorY',
) {
  const blocks = children(d.original ?? [], 'sheet').filter((node) =>
    selected.has(val(child(node, 'uuid'))),
  );
  if (!blocks.length) return;
  const updateAt = (at: SExpr) => {
    const point = pose({ x: num(at), y: num(at, 2) });
    at[1] = fmt(point.x);
    at[2] = fmt(point.y);
  };
  for (const node of blocks) {
    const at = child(node, 'at')!;
    const size = child(node, 'size')!;
    const a = pose({ x: num(at), y: num(at, 2) });
    const b = pose({ x: num(at) + num(size), y: num(at, 2) + num(size, 2) });
    at[1] = fmt(Math.min(a.x, b.x));
    at[2] = fmt(Math.min(a.y, b.y));
    if (operation === 'rotate' || operation === 'rotateReverse')
      [size[1], size[2]] = [size[2], size[1]];
    for (const property of children(node, 'property')) {
      const propertyAt = child(property, 'at');
      if (propertyAt) updateAt(propertyAt);
    }
    for (const pin of children(node, 'pin')) {
      const pinAt = child(pin, 'at')!;
      updateAt(pinAt);
      const angle = num(pinAt, 3);
      const rotated = operation === 'rotate' ? angle + 90
        : operation === 'rotateReverse' ? angle - 90
        : operation === 'mirrorX' ? -angle
        : operation === 'mirrorY' ? 180 - angle : angle;
      pinAt[3] = String((rotated + 360) % 360);
    }
  }
  schematicSheetBlocks(d);
}
export function moveSelection(
  source: Circuit,
  ids: string[],
  delta: Point,
  connected = false,
  immutablePose = false,
): Circuit {
  const d = immutablePose ? selectionPoseCopy(source, ids) : structuredClone(source),
    selected = new Set(ids);
  const translate = (p: Point) => ({
    x: Number((p.x + delta.x).toFixed(4)),
    y: Number((p.y + delta.y).toFixed(4)),
  });
  for (const p of d.parts) if (selected.has(p.id)) Object.assign(p, translate(p));
  for (const p of [...d.labels, ...d.junctions, ...(d.noConnects || [])])
    if (selected.has(p.id)) Object.assign(p, translate(p));
  for (const w of d.wires)
    if (selected.has(w.id)) {
      w.a = translate(w.a);
      w.b = translate(w.b);
    }
  if (delta.x || delta.y) poseSheetBlocks(d, selected, translate);
  for (const record of [
    ...children(d.original || [], 'text'),
    ...children(d.original || [], 'hierarchical_label'),
  ])
    if (selected.has(val(child(record, 'uuid')))) {
      const at = child(record, 'at')!,
        p = translate({ x: Number(at[1]), y: Number(at[2]) });
      at[1] = fmt(p.x);
      at[2] = fmt(p.y);
    }
  for (const id of ids) {
    const field = selectedField(id),
      position = objectPosition(source, id);
    if (
      field && position && !selected.has(field.id) &&
      (field.field !== 'Sheetname' || delta.x || delta.y)
    )
      setFieldPosition(d, id, translate(position));
  }
  return connected && (delta.x || delta.y)
    ? rerouteSelectionConnections(source, d, ids, immutablePose)
    : d;
}

/**
 * Reroute once from the original connectivity graph to a complete selection pose.
 * Only a gesture's immutable basis may opt into cached source net identities;
 * generic editing callers can mutate their fixture between calls and stay uncached.
 */
export function rerouteSelectionConnections(
  source: Circuit,
  posed: Circuit,
  ids: readonly string[],
  immutableSource = false,
  simplify = true,
  sheetPinRoute?: SheetPinRoute,
): Circuit {
  try {
    return routeSelectionPose(source, posed, ids, immutableSource, simplify, sheetPinRoute);
  } catch (error) {
    if (!(error instanceof SchematicConnectionConflict) || sheetPinRoute ||
      !schematicSheetBlocks(source).some(({ id }) => ids.includes(id))) throw error;
  }
  const next = routeSelectionPose(source, posed, ids, immutableSource, simplify, undefined, true);
  const before = schematicConnectivity([{ circuit: source, name: '' }]);
  const after = schematicConnectivity([{ circuit: next, name: '' }]);
  const collapsed = new Set(source.wires.filter(({ id }) => !after.anchors.has(id)).map(({ id }) => id));
  assertSheetConnectivity(before, after, [...before.anchors].filter(([id]) => !collapsed.has(id)));
  return next;
}

function routeSelectionPose(
  source: Circuit,
  posed: Circuit,
  ids: readonly string[],
  immutableSource: boolean,
  simplify: boolean,
  sheetPinRoute?: SheetPinRoute,
  retrySheetLeads = false,
): Circuit {
  const d = immutableSource
      ? {
          ...posed,
          labels: posed.labels.map((label) => ({ ...label })),
          junctions: posed.junctions.map((point) => ({ ...point })),
          ...(posed.noConnects
            ? { noConnects: posed.noConnects.map((point) => ({ ...point })) }
            : {}),
        }
      : structuredClone(posed),
    selected = new Set(ids);
  const selectedWires = source.wires.filter((w) => selected.has(w.id));
  // A pin merely drawn over a segment is not a KiCad connection. Only endpoints
  // and explicit junction/label anchors may branch while rerouting an existing net.
  const reusable = immutableSource && isOwnedCircuit(source);
  const cached = reusable ? gestureSources.get(source) : undefined;
  const geometry = cached?.geometry ?? gestureSourceGeometry(source);
  const { incident, branches, pinKeys: pins } = geometry;
  // Only original points have stable positions. Posed markers may move again.
  const key = (point: Point) => geometry.pointKeys.get(point) ?? connectionPointKey(point);
  const attached = (p: Point, w: (typeof source.wires)[number]) =>
    samePoint(p, w.a) ||
    samePoint(p, w.b) ||
    (onWire(p, w) && (incident.has(key(p)) || branches.has(key(p))));
  const anchors = [
    ...geometry.pins,
    ...geometry.wireEnds,
    ...source.labels,
    ...source.junctions,
    ...(source.noConnects || []),
  ];
  const moving: Point[] = [],
    targets = new Map<string, Point>(),
    posedParts = new Map(d.parts.map((p) => [p.id, p])),
    posedWires = new Map(d.wires.map((w) => [w.id, w])),
    posedMarkers = new Map([...d.junctions, ...d.labels].map((p) => [p.id, p])),
    posedPartPins = new Map<string, readonly Point[]>();
  const posedPinsFor = (part: Part) => {
    const cached = posedPartPins.get(part.id);
    if (cached) return cached;
    const next = posedParts.get(part.id)!;
    const pins = pinPositions(next, d.libraries[next.libId]);
    posedPartPins.set(part.id, pins);
    return pins;
  };
  const add = (from: Point, to: Point) => {
    moving.push(from);
    targets.set(key(from), { x: to.x, y: to.y });
  };
  for (const part of source.parts.filter((p) => selected.has(p.id))) {
    const next = posedParts.get(part.id);
    if (!next) throw new Error('A moving component no longer exists.');
    const pins = geometry.partPins.get(part.id)!,
      nextPins = posedPinsFor(part);
    if (pins.length !== nextPins.length) throw new Error('A moving component changed its pins.');
    pins.forEach((pin, index) => add(pin, nextPins[index]));
  }
  const blocks = schematicSheetBlocks(source);
  const ports = schematicSheetPorts(source);
  const posedInterfaces = schematicInterfaceAnchors(d);
  const posedInterfaceById = new Map(posedInterfaces.map((pin) => [pin.id, pin]));
  for (const block of blocks) {
    for (const pin of block.pins) {
      if (!selected.has(block.id) && !selected.has(pin.id)) continue;
      const target = posedInterfaceById.get(pin.id);
      if (!target) throw new Error('A moving sheet changed its pins.');
      add(pin, target);
    }
  }
  for (const port of ports) {
    if (!selected.has(port.id)) continue;
    const target = posedInterfaceById.get(port.id);
    if (!target) throw new Error('A moving sheet port no longer exists.');
    add(port, target);
  }
  for (const wire of selectedWires) {
    const next = posedWires.get(wire.id);
    if (!next) throw new Error('A moving wire no longer exists.');
    add(wire.a, next.a);
    add(wire.b, next.b);
    const dx = wire.b.x - wire.a.x,
      dy = wire.b.y - wire.a.y,
      length = dx * dx + dy * dy;
    for (const point of anchors.filter((p) => attached(p, wire))) {
      const t = length ? ((point.x - wire.a.x) * dx + (point.y - wire.a.y) * dy) / length : 0;
      add(point, {
        x: Number((next.a.x + t * (next.b.x - next.a.x)).toFixed(4)),
        y: Number((next.a.y + t * (next.b.y - next.a.y)).toFixed(4)),
      });
    }
  }
  for (const marker of [...source.junctions, ...source.labels].filter((p) => selected.has(p.id))) {
    const next = posedMarkers.get(marker.id);
    if (next) add(marker, next);
  }
  const sheetPinChangesEdge = sheetPinRoute && sheetPinRoute.from.angle !== sheetPinRoute.to.angle;
  if (!sheetPinChangesEdge && !moving.some((p) => !samePoint(p, targets.get(key(p))!))) return d;
  const flexible = new Map<string, boolean>();
  const canSlide = (p: Point) => {
    const k = key(p);
    if (!flexible.has(k)) {
      const wires = incident.get(k) || [];
      flexible.set(
        k,
        wires.length > 0 &&
          wires.length <= 2 &&
          !pins.has(k) &&
          !targets.has(k) &&
          wires.every((w) => !selected.has(w.id)) &&
          !source.wires.some((w) => !wires.includes(w) && onWire(p, w)),
      );
    }
    return flexible.get(k)!;
  };
  const slidingBranches = new Map<string, ReadonlySet<string>>();
  const slideBranch = (point: Point, lead: Wire, axis: 'x' | 'y', target: Point) => {
    const k = key(point);
    if (pins.has(k) || targets.has(k)) return false;
    const trunk = source.wires.filter((wire) => wire.id !== lead.id && onWire(point, wire));
    const fixedAxis = axis === 'x' ? 'y' : 'x';
    if (
      !trunk.length ||
      trunk.some(
        (wire) =>
          selected.has(wire.id) ||
          wire.a[fixedAxis] !== point[fixedAxis] ||
          wire.b[fixedAxis] !== point[fixedAxis],
      )
    )
      return false;
    // Include contiguous subdivisions so a later drag can pass the old contact
    // in either direction without stretching any of those stationary segments.
    const collinear = source.wires
      .filter(
        (wire) =>
          wire.id !== lead.id &&
          !selected.has(wire.id) &&
          wire.a[fixedAxis] === point[fixedAxis] &&
          wire.b[fixedAxis] === point[fixedAxis],
      )
      .sort((a, b) => Math.min(a.a[axis], a.b[axis]) - Math.min(b.a[axis], b.b[axis]));
    let min = Infinity,
      max = -Infinity;
    const trunkIds = new Set<string>();
    for (const wire of collinear) {
      const start = Math.min(wire.a[axis], wire.b[axis]),
        end = Math.max(wire.a[axis], wire.b[axis]);
      if (start > max) {
        if (min <= point[axis] && point[axis] <= max) break;
        min = start;
        trunkIds.clear();
      }
      max = Math.max(max, end);
      trunkIds.add(wire.id);
    }
    if (min >= point[axis] || max <= point[axis] || target[axis] < min || target[axis] > max)
      return false;
    // The branch changes its contact along an existing trunk. Its old wire
    // subdivisions and stationary pins stay exact instead of folding backwards
    // when the contact passes them. Interior crossings are not propagated.
    slidingBranches.set(k, trunkIds);
    moving.push(point);
    return true;
  };
  // Slide free bends, subdivisions and branch contacts before adding elbows.
  // A branch can slide only along its existing straight trunk; pins stay fixed.
  const queue = sheetPinChangesEdge || sheetPinRoute?.keepBends ? [] : [...targets.keys()];
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i];
    const target = targets.get(k)!;
    for (const w of incident.get(k) || []) {
      if (selected.has(w.id)) continue;
      const other = key(w.a) === k ? w.b : w.a;
      const axis = w.a.y === w.b.y ? 'y' : w.a.x === w.b.x ? 'x' : null;
      if (!axis) continue;
      const next = targets.get(key(other)) || other;
      if (next[axis] === target[axis] || (!canSlide(other) && !slideBranch(other, w, axis, target)))
        continue;
      // Each free coordinate is assigned at most once, bounding propagation.
      if (next[axis] !== other[axis]) continue;
      targets.set(key(other), { ...next, [axis]: target[axis] });
      queue.push(key(other));
    }
  }
  const moved = (p: Point) => targets.get(key(p)) || p;
  const movedOnWire = (p: Point, wire: Wire) =>
    slidingBranches.size && slidingBranches.get(key(p))?.has(wire.id) ? p : moved(p);
  const interfaceAnchors = geometry.interfaces;
  const stationaryPins = [
    ...source.parts
      .filter((part) => !selected.has(part.id))
      .flatMap((part) => geometry.partPins.get(part.id)!),
    ...blocks.filter(({ id }) => !selected.has(id)).flatMap(({ pins }) =>
      pins.filter(({ id }) => !selected.has(id)),
    ),
    ...ports.filter(({ id }) => !selected.has(id)),
  ];
  const fixedAnchors = [...geometry.wireEnds, ...source.junctions, ...stationaryPins].filter(
    (point) => !targets.has(key(point)),
  );
  const nets = cached?.nets ?? connectionNetIdentities(source, geometry);
  const { wireNets, pointNets } = nets;
  const routedNets = new Map<string, number>(),
    segments = new Map<string, Wire[]>();
  const pinTargets = source.parts.flatMap((part) => {
    const next = posedParts.get(part.id)!;
    const before = geometry.partPins.get(part.id)!,
      after = next === part ? before : posedPinsFor(part);
    return before.map((from, index) => ({ from, to: after[index] }));
  });
  pinTargets.push(...interfaceAnchors.map((pin) => ({ from: pin, to: posedInterfaceById.get(pin.id)! })));
  // Coincident pin tips are a native connection. A routed lead may meet the
  // other pin's net at this new contact while still avoiding it elsewhere.
  const pinContacts = new Map<string, Set<number>>();
  for (const { from, to } of pinTargets)
    if (key(from) !== key(to)) pinContacts.set(key(to), new Set());
  for (const { from, to } of pinTargets) {
    const net = pointNets.get(key(from));
    if (net !== undefined) pinContacts.get(key(to))?.add(net);
  }
  const sourceNet = (wire: Wire) => wireNets.get(wire.id) ?? pointNets.get(key(wire.a));
  const newSheetContacts = new Set<string>();
  if (retrySheetLeads) for (const block of blocks) {
    if (!selected.has(block.id)) continue;
    for (const pin of block.pins) {
      const target = posedInterfaceById.get(pin.id)!;
      if (!samePoint(pin, target)) newSheetContacts.add(`${key(target)}:${pointNets.get(key(pin))}`);
    }
  }
  const isNewSheetLead = (point: Point, wire: Wire) =>
    newSheetContacts.has(`${key(point)}:${sourceNet(wire)}`);
  const planWire = (wire: Wire) => {
    const connectionMoved =
      (sheetPinChangesEdge && attached(sheetPinRoute.from, wire)) ||
      !samePoint(movedOnWire(wire.a, wire), wire.a) ||
      !samePoint(movedOnWire(wire.b, wire), wire.b) ||
      (retrySheetLeads && (isNewSheetLead(wire.a, wire) || isNewSheetLead(wire.b, wire))) ||
      moving.some((point) => attached(point, wire) && !samePoint(movedOnWire(point, wire), point));
    const splits = [
      wire.a,
      // Retain stationary anchors when a moving connection passes an interior branch.
      ...[...moving, ...(connectionMoved ? fixedAnchors : [])].filter(
        (point) =>
          !selected.has(wire.id) &&
          (!slidingBranches.size || !slidingBranches.get(key(point))?.has(wire.id)) &&
          attached(point, wire) &&
          !samePoint(point, wire.a) &&
          !samePoint(point, wire.b),
      ),
      wire.b,
    ]
      .sort((a, b) => Math.hypot(a.x - wire.a.x, a.y - wire.a.y) - Math.hypot(b.x - wire.a.x, b.y - wire.a.y))
      .filter((point, index, list) => !index || !samePoint(point, list[index - 1]));
    return { connectionMoved, splits };
  };
  const requiresRoute = (wire: Wire, from: Point, to: Point, a: Point, b: Point) =>
    !selected.has(wire.id) && (
      !samePoint(from, a) || !samePoint(to, b) ||
      (sheetPinChangesEdge && (samePoint(from, sheetPinRoute.from) || samePoint(to, sheetPinRoute.from))) ||
      (retrySheetLeads && (isNewSheetLead(a, wire) || isNewSheetLead(b, wire)))
    );
  const wirePlans = retrySheetLeads
    ? new Map(source.wires.map((wire) => [wire.id, planWire(wire)]))
    : undefined;
  const pendingObstacles = retrySheetLeads ? new Map(source.wires.flatMap((wire) => {
    if (selected.has(wire.id)) return [];
    const { splits } = wirePlans!.get(wire.id)!;
    const spans = splits.slice(1).flatMap((to, index) => {
      const from = splits[index];
      const a = movedOnWire(from, wire), b = movedOnWire(to, wire);
      // Reserve contacts before routing each span. Its straight projection can be changed.
      return requiresRoute(wire, from, to, a, b)
        ? [{ ...wire, a, b: a }, { ...wire, a: b, b }]
        : [{ ...wire, a, b }];
    });
    return [[wire.id, spans] as const];
  })) : undefined;
  // Split points can be full junction or pin records. A wire endpoint owns only coordinates.
  const wireEndpoint = ({ x, y }: Point): Point => ({ x, y });
  const routeWithoutNewJoins = (
    points: Point[],
    wire: Wire,
    originalSpan?: { a: Point; b: Point },
  ) => {
    const net = sourceNet(wire);
    const sheetLead = sheetPinRoute && attached(sheetPinRoute.from, wire);
    const allowedContacts = new Map<string, Set<number>>();
    if (net !== undefined)
      for (const point of [points[0], points.at(-1)!]) {
        const contact = key(point);
        const nets = pinContacts.get(contact);
        if (nets && nets.size > 1 && nets.has(net)) allowedContacts.set(contact, nets);
      }
    const isPinContact = (point: Point, otherNet: number | undefined) =>
      otherNet !== undefined &&
      allowedContacts.size > 0 &&
      allowedContacts.get(key(point))?.has(otherNet);
    const forbidden = pinTargets
      .filter(({ from, to }) => {
        if (attached(from, wire)) return false;
        const pinNet = pointNets.get(key(from));
        if (isPinContact(to, pinNet)) return false;
        // A pin drawn over this segment without an explicit anchor remains
        // incidental, even when geometric grouping gave it the same identity.
        return onWire(from, wire) || net === undefined || pinNet === undefined || pinNet !== net;
      })
      .map(({ to }) => to);
    const foreign: { wire: Wire; net: number | undefined }[] = [];
    const sameNet: Wire[] = [];
    const obstacle = (other: Wire, otherNet: number | undefined) => {
      if (otherNet !== net) foreign.push({ wire: other, net: otherNet });
      else if (sheetLead) sameNet.push(other);
    };
    for (const other of d.wires) obstacle(other, routedNets.get(other.id));
    for (const other of source.wires) {
      if (segments.has(other.id)) continue;
      const otherNet = sourceNet(other);
      if (otherNet === net && !sheetLead) continue;
      const pending = pendingObstacles?.get(other.id);
      if (pending) {
        for (const span of pending) obstacle(span, otherNet);
        continue;
      }
      obstacle(
        selected.has(other.id)
          ? posedWires.get(other.id)!
          : { ...other, a: movedOnWire(other.a, other), b: movedOnWire(other.b, other) },
        otherNet,
      );
    }
    if (sheetLead && originalSpan) {
      // An imported junction can split the lead without splitting its native wire.
      for (const [a, b] of [[wire.a, originalSpan.a], [originalSpan.b, wire.b]])
        if (!samePoint(a, b) && samePoint(a, movedOnWire(a, wire)) &&
          samePoint(b, movedOnWire(b, wire))) sameNet.push({ id: wire.id, a, b });
    }
    const clear = (route: Point[]) =>
      route.slice(1).every((b, index) => {
        const segment = { a: route[index], b, id: '' };
        return (
          !forbidden.some((pin) => onWire(pin, segment)) &&
          !sameNet.some((other) => orthogonalWiresOverlap(segment, other)) &&
          !foreign.some(
            ({ wire: other, net }) =>
              (onWire(segment.a, other) && !isPinContact(segment.a, net)) ||
              (onWire(segment.b, other) && !isPinContact(segment.b, net)) ||
              (onWire(other.a, segment) && !isPinContact(other.a, net)) ||
              (onWire(other.b, segment) && !isPinContact(other.b, net)),
          )
        );
      });
    if (sheetLead) {
      const start = points[0];
      const end = points.at(-1)!;
      const reversed = !samePoint(start, sheetPinRoute.to);
      if (!reversed || samePoint(end, sheetPinRoute.to)) {
        if (!sheetPinChangesEdge &&
          sheetPinLeadClearsFrame(sheetPinRoute, reversed ? points.slice().reverse() : points) &&
          clear(points))
          return points;
        const route = routeSchematicSheetPinLead(sheetPinRoute, reversed ? start : end, clear);
        if (!route) throw new SchematicConnectionConflict('The pin has no clear wire route outside the sheet frame.');
        return reversed ? route.reverse() : route;
      }
    }
    if (clear(points)) return points;
    const a = points[0],
      b = points.at(-1)!,
      candidates = [wireRoute(a, b), wireRoute(a, b, true)];
    // A rotated or mirrored lead may touch a foreign pin or wire endpoint. Keep
    // that connection separate while allowing unanchored interior crossings.
    for (const spacing of [1.27, 2.54, 5.08, 10.16]) {
      const xs = [Math.min(a.x, b.x) - spacing, Math.max(a.x, b.x) + spacing].map((n) =>
          Number(n.toFixed(4)),
        ),
        ys = [Math.min(a.y, b.y) - spacing, Math.max(a.y, b.y) + spacing].map((n) =>
          Number(n.toFixed(4)),
        );
      for (const x of xs) candidates.push([a, { x, y: a.y }, { x, y: b.y }, b]);
      for (const y of ys) candidates.push([a, { x: a.x, y }, { x: b.x, y }, b]);
      for (const x of xs)
        for (const y of ys) {
          candidates.push([a, { x, y: a.y }, { x, y }, { x: b.x, y }, b]);
          candidates.push([a, { x: a.x, y }, { x, y }, { x, y: b.y }, b]);
        }
    }
    const route = candidates.find(clear);
    if (!route)
      throw new SchematicConnectionConflict(
        'Move would join another net. Try a position farther away.',
      );
    return route.filter((point, index) => !index || !samePoint(point, route[index - 1]));
  };
  const affectedWires = sheetPinRoute && simplify ? new Set<string>() : undefined;
  d.wires = [];
  for (const w of source.wires) {
    const routed: Wire[] = [];
    segments.set(w.id, routed);
    // An untouched span has neither a moving endpoint nor an interior
    // branch to split. It remains an obstacle for every later route.
    if (
      reusable &&
      !sheetPinRoute &&
      !retrySheetLeads &&
      !selected.has(w.id) &&
      !targets.has(key(w.a)) &&
      !targets.has(key(w.b)) &&
      !samePoint(w.a, w.b) &&
      !moving.some((point) => attached(point, w))
    ) {
      d.wires.push(w);
      routed.push(w);
      routedNets.set(w.id, wireNets.get(w.id)!);
      continue;
    }
    const { connectionMoved, splits } = wirePlans?.get(w.id) ?? planWire(w);
    let first = true;
    for (let i = 1; i < splits.length; i++) {
      const a = movedOnWire(splits[i - 1], w),
        b = movedOnWire(splits[i], w);
      const aMoved = !samePoint(a, splits[i - 1]);
      const bMoved = !samePoint(b, splits[i]);
      const straight = a.x === b.x || a.y === b.y || (w.a.x !== w.b.x && w.a.y !== w.b.y);
      let points =
        straight || (!aMoved && !bMoved)
          ? [a, b]
          : !aMoved && bMoved
            ? wireRoute(b, a, w.a.x === w.b.x).reverse()
            : wireRoute(a, b, w.a.x === w.b.x);
      if (requiresRoute(w, splits[i - 1], splits[i], a, b))
        points = routeWithoutNewJoins(
          points, w, sheetPinRoute ? { a: splits[i - 1], b: splits[i] } : undefined,
        );
      for (let j = 1; j < points.length; j++) {
        if (samePoint(points[j - 1], points[j]) && (!affectedWires || connectionMoved)) continue;
        const segment = {
          ...w,
          id: first ? w.id : uid(),
          a: wireEndpoint(points[j - 1]),
          b: wireEndpoint(points[j]),
        };
        if (!first && w.raw) {
          segment.raw = structuredClone(w.raw);
          child(segment.raw, 'uuid')![1] = quote(segment.id);
        }
        if (connectionMoved) affectedWires?.add(segment.id);
        d.wires.push(segment);
        routedNets.set(segment.id, wireNets.get(w.id)!);
        routed.push(segment);
        first = false;
      }
    }
  }
  // A stationary pin is an anchor; retain its old connection with an orthogonal stub.
  for (const pin of stationaryPins) {
    if (!samePoint(pin, moved(pin))) {
      const wire = source.wires.find((w) => attached(pin, w)) || { id: '', a: pin, b: pin };
      const route = routeWithoutNewJoins(wireRoute(pin, moved(pin)), wire);
      for (let i = 1; i < route.length; i++) {
        const segment = {
          id: uid(),
          a: wireEndpoint(route[i - 1]),
          b: wireEndpoint(route[i]),
        };
        d.wires.push(segment);
        affectedWires?.add(segment.id);
        const net = sourceNet(wire);
        if (net !== undefined) routedNets.set(segment.id, net);
      }
    }
  }
  for (const p of [...d.labels, ...d.junctions, ...(d.noConnects || [])]) {
    if (!selected.has(p.id)) Object.assign(p, moved(p));
  }
  // Interior labels follow their own wire, including a newly introduced elbow.
  for (const label of d.labels) {
    if (selected.has(label.id)) continue;
    const original = source.labels.find((p) => p.id === label.id)!;
    if (targets.has(key(original))) continue;
    const wire = source.wires.find((w) => onWire(original, w));
    if (!wire) continue;
    const routed = segments.get(wire.id)!;
    if (!routed.length) {
      // A short lead disappears when its moving pin reaches the fixed contact.
      // Keep its interior net label on that contact instead of orphaning it.
      const contact = moved(wire.a);
      if (samePoint(contact, moved(wire.b))) Object.assign(label, contact);
      continue;
    }
    if (routed.some((w) => onWire(label, w))) continue;
    const positions = routed.map((w) => {
      const dx = w.b.x - w.a.x,
        dy = w.b.y - w.a.y;
      const t = Math.max(
        0,
        Math.min(1, ((original.x - w.a.x) * dx + (original.y - w.a.y) * dy) / (dx * dx + dy * dy)),
      );
      return { x: w.a.x + t * dx, y: w.a.y + t * dy };
    });
    positions.sort(
      (a, b) =>
        Math.hypot(a.x - original.x, a.y - original.y) -
        Math.hypot(b.x - original.x, b.y - original.y),
    );
    if (positions[0]) Object.assign(label, positions[0]);
  }
  for (const pin of targets.values()) {
    if (
      d.wires.reduce(
        (count, w) =>
          count + (onWire(pin, w) ? (samePoint(w.a, pin) || samePoint(w.b, pin) ? 1 : 2) : 0),
        0,
      ) >= 3 &&
      !d.junctions.some((j) => samePoint(j, pin))
    )
      d.junctions.push({ id: uid(), ...pin });
  }
  const stationaryTrunks = new Set([...slidingBranches.values()].flatMap((ids) => [...ids]));
  const result = simplify
    ? simplifyWiresWithPins(d, [...ids], immutableSource, [
        ...d.parts.flatMap((part, index) =>
          source.parts[index] === part && source.libraries[part.libId] === d.libraries[part.libId]
            ? geometry.partPins.get(part.id)!
            : posedPinsFor(part),
        ),
        ...posedInterfaces,
        // Relocating a contact does not replace the trunk's existing UUIDs.
        ...source.wires
          .filter((wire) => stationaryTrunks.has(wire.id))
          .flatMap((wire) => [wire.a, wire.b]),
      ], affectedWires)
    : d;
  if (immutableSource) {
    // Cache only a complete successful pose. Invalid proposals remain retryable
    // without certifying partially prepared source geometry.
    if (reusable && !cached) gestureSources.set(source, { geometry, nets });
    const wires = new Map(source.wires.map((wire) => [wire.id, wire]));
    result.wires = result.wires.map((wire) => {
      const before = wires.get(wire.id);
      return before &&
        before.raw === wire.raw &&
        before.a.x === wire.a.x &&
        before.a.y === wire.a.y &&
        before.b.x === wire.b.x &&
        before.b.y === wire.b.y
        ? before
        : wire;
    });
    const points = new Map(
      [...posed.labels, ...posed.junctions, ...(posed.noConnects ?? [])].map((point) => [
        point.id,
        point,
      ]),
    );
    const retainPoint = <T extends Point & { id: string }>(point: T): T => {
      const before = points.get(point.id);
      return before && before.x === point.x && before.y === point.y ? (before as T) : point;
    };
    result.labels = result.labels.map(retainPoint);
    result.junctions = result.junctions.map(retainPoint);
    if (result.noConnects) result.noConnects = result.noConnects.map(retainPoint);
  }
  return result;
}
export function moveText(source: Circuit, id: string, target: Point) {
  const origin = objectPosition(source, id);
  if (!origin) throw new Error('The selected text no longer exists.');
  return moveSelection(source, [id], {
    x: snap(target.x) - origin.x,
    y: snap(target.y) - origin.y,
  });
}
export const defaultSchematicLabelText = 'NET';

/** Placement and Properties share these preparations with Core commands. */
export function saveLabel(
  source: Circuit,
  changes: {
    id?: string;
    text?: string;
    position?: Point;
    scope?: 'global';
    shape?: NonNullable<Circuit['labels'][number]['shape']>;
  },
) {
  const existing = changes.id ? source.labels.find((label) => label.id === changes.id) : undefined;
  if (changes.id && !existing) throw new Error('This net label no longer exists.');
  if (!existing && !changes.position) throw new Error('A new net label needs a position.');
  const text = changes.text ?? existing?.text ?? defaultSchematicLabelText;
  if (!text.trim() || text.length > 4096)
    throw new Error('Enter a net name between 1 and 4096 characters.');
  const position = changes.position
    ? { x: snap(changes.position.x), y: snap(changes.position.y) }
    : existing!;
  const scope = changes.scope ?? existing?.scope;
  if (changes.shape && scope !== 'global') throw new Error('Only global labels have a shape.');
  const label = {
    ...existing,
    id: existing?.id ?? uid(),
    x: position.x,
    y: position.y,
    text,
    ...(scope ? { scope } : {}),
    ...(scope === 'global' ? { shape: changes.shape ?? existing?.shape ?? 'input' } : {}),
  };
  return {
    circuit: {
      ...source,
      labels: existing
        ? source.labels.map((item) => (item.id === label.id ? label : item))
        : [...source.labels, label],
    },
    id: label.id,
  };
}

export function placeNoConnect(source: Circuit, position: Point) {
  const point = { x: snap(position.x), y: snap(position.y) };
  if (
    !source.parts.some((part) =>
      pinPositions(part, source.libraries[part.libId]).some((pin) => samePoint(pin, point)),
    )
  )
    throw new Error('Place a no-connect marker on an existing component pin.');
  const existing = source.noConnects?.find((marker) => samePoint(marker, point));
  if (existing) return { circuit: source, id: existing.id };
  const marker = { id: uid(), ...point };
  return {
    circuit: { ...source, noConnects: [...(source.noConnects ?? []), marker] },
    id: marker.id,
  };
}

export type SchematicNoteProperties = {
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  lineWidth?: number;
  lineStyle?: SchematicNoteStrokeType;
  textSize?: number;
};

function notePropertyRange(value: number | undefined, min: number, max: number, label: string) {
  if (value !== undefined && (!Number.isFinite(value) || value < min || value > max))
    throw new Error(`${label} must be between ${min} and ${max} mm.`);
}

function resizeNoteOutline(
  vertices: SExpr[],
  patch: SchematicNoteProperties,
  setNumber: (record: SExpr, index: number, value: number) => void,
) {
  const bounds = schematicOutlineBounds(
    vertices.map((point) => ({ x: num(point), y: num(point, 2) })),
  );
  for (const [axis, position, size, label, edge] of [
    [1, 'x', 'width', 'Width', 'Right edge'],
    [2, 'y', 'height', 'Height', 'Bottom edge'],
  ] as const) {
    const min = bounds[position];
    const extent = bounds[size];
    const nextMin = patch[position] ?? min;
    const nextExtent = patch[size] ?? extent;
    if (nextMin === min && nextExtent === extent) continue;
    if (extent === 0 && nextExtent !== 0)
      throw new Error(`${label} cannot expand a zero-span outline.`);
    const nextMax = nextMin + nextExtent;
    if (extent > 0 && nextMax <= nextMin) throw new Error(`${label} must be positive.`);
    notePropertyRange(nextMax, -100000, 100000, edge);
    for (const point of vertices) {
      const at = num(point, axis);
      const offset = at - min;
      if (offset === 0) setNumber(point, axis, nextMin);
      else if (offset === extent) setNumber(point, axis, nextMax);
      else if (nextExtent === extent) setNumber(point, axis, at + (nextMin - min));
      else setNumber(point, axis, nextMin + (offset / extent) * nextExtent);
    }
  }
}

/** Prepare an exact native Notes edit, retaining unrelated objects and native fields. */
export function prepareSchematicNoteProperties(
  source: Circuit,
  id: string,
  patch: SchematicNoteProperties,
): Circuit {
  const original = source.original ?? [];
  const index = original.findIndex(
    (node) =>
      Array.isArray(node) &&
      (node[0] === 'text' ||
        node[0] === 'text_box' ||
        node[0] === 'rectangle' ||
        node[0] === 'polyline') &&
      val(child(node, 'uuid')) === id,
  );
  const current = original[index];
  if (!Array.isArray(current)) throw new Error('This schematic note no longer exists.');
  const kind = current[0];
  const hasText = kind === 'text' || kind === 'text_box';
  const hasOutline = kind !== 'text';
  const fields = [
    'x',
    'y',
    ...(hasText ? ['text', 'textSize'] : []),
    ...(hasOutline ? ['width', 'height', 'lineWidth', 'lineStyle'] : []),
  ];
  if (Object.keys(patch).some((key) => !fields.includes(key)))
    throw new Error('The selected schematic note does not support these properties.');
  const { x, y, width, height, text, textSize, lineWidth, lineStyle } = patch;
  if (
    text !== undefined &&
    (typeof text !== 'string' || text.length > 4096 || (kind === 'text' && !text.trim()))
  )
    throw new Error(
      kind === 'text'
        ? 'Enter annotation text between 1 and 4096 characters.'
        : 'Text box captions can contain up to 4096 characters.',
    );
  if (lineStyle !== undefined && !isSchematicNoteStrokeType(lineStyle))
    throw new Error('Choose a supported schematic note line style.');
  const dimensionLimit = kind === 'text_box' ? 100000 : 200000;
  notePropertyRange(x, -100000, 100000, 'X');
  notePropertyRange(y, -100000, 100000, 'Y');
  notePropertyRange(width, 0, dimensionLimit, 'Width');
  notePropertyRange(height, 0, dimensionLimit, 'Height');
  notePropertyRange(lineWidth, 0, 100, 'Line width');
  notePropertyRange(textSize, 0, 1000, 'Text size');
  if (textSize === 0) throw new Error('Text size must be positive.');
  if (kind === 'text_box' && (width === 0 || height === 0))
    throw new Error('Text box dimensions must be positive.');
  const validate =
    kind === 'text'
      ? schematicTexts
      : kind === 'text_box'
        ? schematicTextBoxes
        : schematicPolylines;
  validate([current]);
  const node = structuredClone(current);
  let changed = false;
  function setNumber(record: SExpr, at: number, value?: number) {
    if (value === undefined || num(record, at) === value) return;
    record[at] = String(value);
    changed = true;
  }

  if (hasText) {
    if (text !== undefined && text !== val(node)) {
      node[1] = quote(text);
      changed = true;
    }
    const at = child(node, 'at')!;
    setNumber(at, 1, x);
    setNumber(at, 2, y);
    const size = child(child(child(node, 'effects')!, 'font')!, 'size')!;
    setNumber(size, 1, textSize);
    setNumber(size, 2, textSize);
  }
  if (hasOutline) {
    const stroke = child(node, 'stroke')!;
    const widthRecord = child(stroke, 'width');
    if (widthRecord) setNumber(widthRecord, 1, lineWidth);
    else if (lineWidth) {
      stroke.splice(1, 0, ['width', String(lineWidth)]);
      changed = true;
    }
    const style = child(stroke, 'type')!;
    if (lineStyle !== undefined && lineStyle !== val(style)) {
      style[1] = lineStyle;
      changed = true;
    }
    if (kind === 'text_box') {
      const size = child(node, 'size')!;
      setNumber(size, 1, width);
      setNumber(size, 2, height);
    } else {
      const vertices =
        kind === 'rectangle'
          ? [child(node, 'start')!, child(node, 'end')!]
          : children(child(node, 'pts')!, 'xy');
      resizeNoteOutline(vertices, patch, setNumber);
    }
  }
  if (!changed) return source;
  validate([node]);
  const next = original.slice();
  next[index] = node;
  return { ...source, original: next };
}

export function saveAnnotation(source: Circuit, text: string, position: Point, id?: string) {
  if (!text.trim() || text.length > 4096)
    throw new Error('Enter annotation text between 1 and 4096 characters.');
  if (![position.x, position.y].every((n) => Number.isFinite(n) && Math.abs(snap(n)) <= 100000))
    throw new Error('The annotation position is outside the supported grid range.');
  if (id) {
    const exists = children(source.original ?? [], 'text').some(
      (node) => val(child(node, 'uuid')) === id,
    );
    if (!exists) throw new Error('This annotation no longer exists.');
    return { circuit: prepareSchematicNoteProperties(source, id, { text }), id };
  }
  const circuit = structuredClone(source);
  id = uid();
  circuit.original ||= parseSExpr(serializeCircuit(circuit));
  circuit.original.push([
    'text',
    quote(text),
    ['at', fmt(snap(position.x)), fmt(snap(position.y)), '0'],
    ['effects', ['font', ['size', '1.27', '1.27']], ['justify', 'left', 'top']],
    ['uuid', quote(id)],
  ]);
  schematicTexts(circuit.original);
  return { circuit, id };
}
export function removeSelection(source: Circuit, ids: string[]) {
  const selected = new Set(ids),
    d = removePartConnections(source, selected);
  d.parts = d.parts.filter((p) => !selected.has(p.id));
  d.wires = d.wires.filter((p) => !selected.has(p.id));
  d.labels = d.labels.filter((p) => !selected.has(p.id));
  d.junctions = d.junctions.filter((p) => !selected.has(p.id));
  if (d.noConnects) d.noConnects = d.noConnects.filter((p) => !selected.has(p.id));
  if (d.original) {
    d.original = d.original.filter(
      (n) => !Array.isArray(n) || !['text', 'sheet'].includes(String(n[0])) || !selected.has(val(child(n, 'uuid'))),
    );
    for (const block of children(d.original, 'sheet')) {
      for (const pin of children(block, 'pin')) {
        if (selected.has(val(child(pin, 'uuid')))) block.splice(block.indexOf(pin), 1);
      }
    }
  }
  return d;
}
function freshRaw(raw: SExpr | undefined) {
  if (!raw) return undefined;
  const result = structuredClone(raw);
  const visit = (n: SExpr) => {
    for (const c of n.filter((v): v is SExpr => Array.isArray(v))) {
      if (c[0] === 'uuid') c[1] = quote(uid());
      else visit(c);
    }
  };
  visit(result);
  return result;
}
export function duplicateSelection(
  source: Circuit,
  ids: string[],
  delta: Point = { x: 10.16, y: 10.16 },
  reservedReferences: string[] = [],
) {
  const d = structuredClone(source),
    selected = new Set(ids),
    copies: string[] = [],
    refs = new Map<string, string>();
  const clone = <T extends { id: string; raw?: SExpr }>(p: T): T => {
    const v = structuredClone(p);
    v.id = uid();
    if (v.raw) {
      v.raw = freshRaw(v.raw);
      child(v.raw!, 'uuid')![1] = quote(v.id);
    }
    copies.push(v.id);
    return v;
  };
  for (const p of source.parts.filter((p) => selected.has(p.id))) {
    const c = clone(p),
      prefix = p.ref.replace(/\d+$/, '') || 'U';
    let i = 1;
    while (
      d.parts.some((p) => p.ref === prefix + i) ||
      reservedReferences.includes(prefix + i) ||
      [...refs.values()].includes(prefix + i)
    )
      i++;
    if (!refs.has(p.ref)) refs.set(p.ref, prefix + i);
    c.ref = refs.get(p.ref)!;
    d.parts.push(c);
  }
  d.wires.push(...source.wires.filter((p) => selected.has(p.id)).map(clone));
  d.labels.push(...source.labels.filter((p) => selected.has(p.id)).map(clone));
  d.junctions.push(...source.junctions.filter((p) => selected.has(p.id)).map(clone));
  if (source.noConnects)
    d.noConnects!.push(...source.noConnects.filter((p) => selected.has(p.id)).map(clone));
  for (const text of children(source.original || [], 'text'))
    if (selected.has(val(child(text, 'uuid')))) {
      const c = freshRaw(text)!;
      copies.push(val(child(c, 'uuid')));
      d.original!.push(c);
    }
  return { circuit: moveSelection(d, copies, delta), selection: copies };
}

/** Paste a retained same-sheet snapshot without replacing any current objects. */
export function pasteSchematicSelection(
  current: Circuit,
  snapshot: Circuit,
  ids: readonly string[],
  delta: Point = { x: 10.16, y: 10.16 },
  reservedReferences: string[] = [],
): { circuit: Circuit; selection: string[] } {
  if (snapshot.id !== current.id) throw new Error('Copy a selection from this document first.');
  const selection = ids.filter((id) => !selectedField(id));
  const picked = new Set(selection);
  for (const part of snapshot.parts.filter((part) => picked.has(part.id)))
    if (
      current.libraries[part.libId] &&
      JSON.stringify(current.libraries[part.libId]) !==
        JSON.stringify(snapshot.libraries[part.libId])
    )
      throw new Error('The embedded symbol changed. Copy the selection again before pasting.');
  const source = structuredClone(current);
  // Agent snapshots cross the canonical document boundary. Normalize the copied
  // snapshot through that same mapping so GUI copies have identical native
  // metadata/default ordering; untouched live objects keep their original bytes.
  const restored = fromProjectDocument(
    toProjectDocument({
      format: 'openpe',
      version: 1,
      units: 'mm',
      id: snapshot.id,
      schematic: snapshot,
      pcb: null,
      extensions: {},
    }),
  ).schematic;
  for (const key of ['parts', 'wires', 'labels', 'junctions', 'noConnects'] as const)
    Object.assign(source, {
      [key]: [
        ...(source[key] || []).filter((item) => !picked.has(item.id)),
        ...(restored[key] || []).filter((item) => picked.has(item.id)),
      ],
    });
  source.libraries = { ...restored.libraries, ...source.libraries };
  source.original = restored.original;
  const result = duplicateSelection(
    source,
    selection,
    delta,
    [...current.parts.map((part) => part.ref), ...reservedReferences],
  );
  if (!result.selection.length) return { circuit: current, selection: [] };
  const copies = new Set(result.selection),
    next = structuredClone(current);
  for (const key of ['parts', 'wires', 'labels', 'junctions', 'noConnects'] as const)
    Object.assign(next, {
      [key]: [
        ...(next[key] || []),
        ...(result.circuit[key] || []).filter((item) => copies.has(item.id)),
      ],
    });
  next.libraries = source.libraries;
  const texts = children(result.circuit.original || [], 'text').filter((node) =>
    copies.has(val(child(node, 'uuid'))),
  );
  if (texts.length) {
    next.original ||= parseSExpr(serializeCircuit(next));
    next.original.push(...texts);
  }
  return { circuit: next, selection: result.selection };
}

export function transformSelection(
  source: Circuit,
  ids: string[],
  operation: 'rotate' | 'rotateReverse' | 'mirrorX' | 'mirrorY',
  pivot?: Point,
  immutablePose = false,
) {
  const d = immutablePose ? selectionPoseCopy(source, ids) : structuredClone(source),
    selected = new Set(ids);
  const points = ids.flatMap((id) => {
    const p = objectPosition(d, id),
      w = d.wires.find((w) => w.id === id);
    return p ? [p] : w ? [w.a, w.b] : [];
  });
  if (!points.length) return d;
  const center =
    pivot ??
    (points.length === 1
      ? points[0]
      : {
          x: snap((Math.min(...points.map((p) => p.x)) + Math.max(...points.map((p) => p.x))) / 2),
          y: snap((Math.min(...points.map((p) => p.y)) + Math.max(...points.map((p) => p.y))) / 2),
        });
  const transform = (p: Point) => {
    const next =
      operation === 'rotate'
        ? { x: center.x + p.y - center.y, y: center.y - p.x + center.x }
        : operation === 'rotateReverse'
          ? { x: center.x - p.y + center.y, y: center.y + p.x - center.x }
          : operation === 'mirrorX'
            ? { x: p.x, y: 2 * center.y - p.y }
            : { x: 2 * center.x - p.x, y: p.y };
    return { x: Number(next.x.toFixed(4)), y: Number(next.y.toFixed(4)) };
  };
  for (const p of d.parts.filter((p) => selected.has(p.id))) {
    Object.assign(p, transform(p));
    if (operation === 'rotate' || operation === 'rotateReverse')
      p.rotation =
        (p.rotation + (p.mirror ? -90 : 90) * (operation === 'rotate' ? 1 : -1) + 360) % 360;
    else {
      const axis = operation === 'mirrorX' ? 'x' : 'y';
      if (p.mirror === axis) delete p.mirror;
      else if (p.mirror) {
        delete p.mirror;
        p.rotation = (p.rotation + 180) % 360;
      } else p.mirror = axis;
    }
  }
  for (const p of [...d.labels, ...d.junctions, ...(d.noConnects || [])].filter((p) =>
    selected.has(p.id),
  ))
    Object.assign(p, transform(p));
  for (const l of d.labels.filter((l) => selected.has(l.id)))
    if (operation === 'rotate' || operation === 'rotateReverse')
      l.rotation = ((l.rotation || 0) + (operation === 'rotate' ? 90 : 270)) % 360;
  for (const w of d.wires.filter((w) => selected.has(w.id))) {
    w.a = transform(w.a);
    w.b = transform(w.b);
  }
  poseSheetBlocks(d, selected, transform, operation);
  for (const id of ids) {
    const f = selectedField(id),
      p = objectPosition(source, id);
    if (f && p && !selected.has(f.id)) {
      const target = transform(p);
      if (f.field !== 'Sheetname' || target.x !== p.x || target.y !== p.y)
        setFieldPosition(d, id, target);
    }
  }
  for (const text of children(d.original || [], 'text'))
    if (selected.has(val(child(text, 'uuid')))) {
      const at = child(text, 'at')!,
        p = transform({ x: Number(at[1]), y: Number(at[2]) });
      at[1] = fmt(p.x);
      at[2] = fmt(p.y);
    }
  return d;
}
function wireEndpointIndex(wires: readonly Wire[]) {
  const columns = new Map<number, Map<number, number[]>>();
  const cell = (coordinate: number) => Math.floor(coordinate / 0.0001);
  wires.forEach((wire, index) => {
    for (const point of [wire.a, wire.b]) {
      const x = cell(point.x),
        y = cell(point.y);
      let column = columns.get(x);
      if (!column) columns.set(x, (column = new Map()));
      const bucket = column.get(y);
      if (bucket) bucket.push(index);
      else column.set(y, [index]);
    }
  });
  return (point: Point, candidates = new Set<number>()) => {
    const x = cell(point.x),
      y = cell(point.y);
    // Adjacent cells retain samePoint's Euclidean tolerance at cell boundaries.
    for (let dx = -1; dx <= 1; dx++) {
      const column = columns.get(x + dx);
      if (!column) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = column.get(y + dy);
        if (bucket) for (const index of bucket) candidates.add(index);
      }
    }
    return candidates;
  };
}
export function simplifyWires(source: Circuit, retainedIds: string[] = [], immutablePose = false) {
  return simplifyWiresWithPins(source, retainedIds, immutablePose, [
    ...source.parts.flatMap((part) => pinPositions(part, source.libraries[part.libId])),
    ...schematicInterfaceAnchors(source),
  ]);
}
function simplifyWiresWithPins(
  source: Circuit,
  retainedIds: string[],
  immutablePose: boolean,
  pins: readonly Point[],
  affectedWires?: Set<string>,
) {
  const d = immutablePose
    ? { ...source, wires: source.wires.map((wire) => ({ ...wire })) }
    : structuredClone(source);
  const retained = new Set(retainedIds);
  if (affectedWires)
    for (const { id } of d.wires) if (!affectedWires.has(id)) retained.add(id);
  const affected = (a: Wire, b: Wire) =>
    !affectedWires || affectedWires.has(a.id) || affectedWires.has(b.id);
  const metadataCache = new Map<SExpr | undefined, string>();
  const metadata = (raw?: SExpr) => {
    const cached = metadataCache.get(raw);
    if (cached !== undefined) return cached;
    const signature = JSON.stringify(
      raw?.filter((n) => !Array.isArray(n) || !['pts', 'uuid'].includes(String(n[0]))) || null,
    );
    metadataCache.set(raw, signature);
    return signature;
  };
  const inputCount = d.wires.length;
  const duplicateCandidates = wireEndpointIndex(d.wires);
  d.wires = d.wires.filter(
    (w, i, all) =>
      (!affected(w, w) || !samePoint(w.a, w.b)) &&
      ![...duplicateCandidates(w.a)].some((j) => {
        const q = all[j];
        return (
          affected(w, q) &&
          (retained.has(w.id) === retained.has(q.id) ? j < i : retained.has(q.id)) &&
          ((samePoint(w.a, q.a) && samePoint(w.b, q.b)) ||
            (samePoint(w.a, q.b) && samePoint(w.b, q.a))) &&
          metadata(w.raw) === metadata(q.raw)
        );
      }),
  );
  const protectedPoints = [...d.labels, ...d.junctions, ...(d.noConnects || []), ...pins];
  let changed = true;
  while (changed) {
    changed = false;
    const jointCandidates =
      d.wires.length === inputCount ? duplicateCandidates : wireEndpointIndex(d.wires);
    outer: for (let i = 0; i < d.wires.length; i++)
      for (const j of [...jointCandidates(d.wires[i].b, jointCandidates(d.wires[i].a))]
        .filter((index) => index > i)
        .sort((a, b) => a - b)) {
        const a = d.wires[i],
          b = d.wires[j],
          joint = [a.a, a.b].find((p) => samePoint(p, b.a) || samePoint(p, b.b));
        if (!joint || !affected(a, b)) continue;
        const start = samePoint(a.a, joint) ? a.b : a.a,
          end = samePoint(b.a, joint) ? b.b : b.a;
        if (
          Math.abs(
            (start.x - joint.x) * (end.y - joint.y) - (start.y - joint.y) * (end.x - joint.x),
          ) > 0.0001
        )
          continue;
        if ((start.x - joint.x) * (end.x - joint.x) + (start.y - joint.y) * (end.y - joint.y) >= 0)
          continue;
        if (metadata(a.raw) !== metadata(b.raw) || protectedPoints.some((p) => samePoint(p, joint)))
          continue;
        // Count only after cheap merge tests. Interior crossings still count via
        // the exact geometry predicate, and a third contact already rejects.
        let contacts = 0;
        for (const wire of d.wires) if (onWire(joint, wire) && ++contacts > 2) break;
        if (contacts !== 2) continue;
        a.a = start;
        a.b = end;
        if (retained.has(b.id) && !retained.has(a.id)) {
          a.id = b.id;
          a.raw = b.raw;
        }
        affectedWires?.add(a.id);
        d.wires.splice(j, 1);
        changed = true;
        break outer;
      }
  }
  return d;
}
export function partTransform(p: Part) {
  return `translate(${p.x} ${p.y}) scale(${p.mirror === 'y' ? -1 : 1} ${p.mirror === 'x' ? -1 : 1}) rotate(${-p.rotation})`;
}
