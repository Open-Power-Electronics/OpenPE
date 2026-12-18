import {
  fmt,
  pinPositions,
  snap,
  type Circuit,
  type Label,
  type Point,
  type Wire,
} from './circuit';
import { schematicConnectivity, SchematicConnectionConflict, type Pin } from './schematic-connectivity';
import { segmentTouchesRectangle, type Rectangle as Box } from './schematic-geometry';
import {
  maxSheetPins,
  schematicInterfaceAnchors,
  schematicSheetBlocks,
  sheetPinSide,
  type SheetBlock,
  type SheetPage,
  type SheetPinShape,
} from './schematic-hierarchy';
import { schematicPolylines, schematicTextBoxes, schematicTexts } from './schematic-text';
import { schematicImageCorners } from './schematic-image';
import { symbolBodyBounds, symbolPointOnSheet } from './symbol-bounds';
import { onWire, orthogonalRouteCost, samePoint, tidyOrthogonalRoute, wireRoute } from './wiring';

type Connectivity = ReturnType<typeof schematicConnectivity>;
type Boundary = {
  index: number;
  name: string;
  shape: SheetPinShape;
  guide: Point;
  contacts: Point[];
  parent: Point[];
  child: Point[];
  traces: Wire[];
};
type SelectedNet = {
  selected: Pin[];
  remaining: Pin[];
  wires: Wire[];
  labels: Label[];
  junctions: (Point & { id: string })[];
  interfaces: Point[];
  remote: boolean;
};

const pointKey = ({ x, y }: Point) => `${x.toFixed(4)},${y.toFixed(4)}`;

function uniquePoints(points: readonly Point[]): Point[] {
  const keyed = new Map<string, Point>();
  for (const point of points) keyed.set(pointKey(point), point);
  return [...keyed.values()];
}

function pinShape(pins: readonly Pin[]): SheetPinShape {
  const active = new Set(
    pins.flatMap(({ electricalType }) => {
      if (electricalType === 'power_in') return ['input'];
      if (electricalType === 'power_out') return ['output'];
      return electricalType === 'passive' ? [] : [electricalType];
    }),
  );
  if (active.has('bidirectional')) return 'bidirectional';
  if (active.size === 1) {
    for (const shape of ['input', 'output', 'tri_state'] as const)
      if (active.has(shape)) return shape;
  }
  return 'passive';
}

/** A short leaf can keep its native length beside the extracted symbol.
 * Its cut point must still belong to a surviving parent connection. */
function moveTerminalLeads(
  contacts: Point[],
  wires: Wire[],
  fixed: Point[],
  moved: Set<string>,
  spend: (count: number) => void,
) {
  const cut = new Map<string, { tip: Point; end: Point }>();
  const contactKeys = new Set(contacts.map(pointKey));
  for (const wire of wires) {
    const tip = contactKeys.has(pointKey(wire.a))
      ? wire.a
      : contactKeys.has(pointKey(wire.b))
        ? wire.b
        : undefined;
    if (!tip) continue;
    const end = tip === wire.a ? wire.b : wire.a;
    if (samePoint(tip, end) || distance(tip, end) > 8 * grid) continue;
    spend(wires.length + fixed.length + contacts.length);
    if (
      fixed.some((point) => onWire(point, wire) && !samePoint(point, end)) ||
      contacts.some(
        (point) => onWire(point, wire) && !samePoint(point, tip) && !samePoint(point, end),
      ) ||
      wires.some(
        (other) =>
          other !== wire &&
          (onWire(tip, other) ||
            [other.a, other.b].some((point) => onWire(point, wire) && !samePoint(point, end))),
      )
    )
      continue;
    cut.set(wire.id, { tip, end });
  }
  const replacement = new Map<string, Point>();
  for (const [id, { tip, end }] of cut) {
    spend(wires.length + fixed.length);
    if (
      !fixed.some((point) => samePoint(point, end)) &&
      !wires.some((wire) => !cut.has(wire.id) && onWire(end, wire))
    )
      continue;
    moved.add(id);
    replacement.set(pointKey(tip), end);
  }
  return uniquePoints(contacts.map((point) => replacement.get(pointKey(point)) ?? point));
}

/** Partition complete internal networks and reconnect the two sides of each cut. */
export function planSheetExtraction(
  pages: readonly SheetPage[],
  schematicId: string,
  ids: string[],
) {
  const circuit = pages.find((page) => page.circuit.id === schematicId)?.circuit;
  if (!circuit) throw new Error('This schematic file is no longer in the project.');
  const selectedIds = new Set(ids);
  const parts = circuit.parts.filter((part) => selectedIds.has(part.id));
  if (!parts.length) throw new Error('Select one or more components to create a subsheet.');
  const partIds = new Set(parts.map(({ id }) => id));
  const localPartIds = new Set(circuit.parts.map(({ id }) => id));
  const connectivity = schematicConnectivity(pages);
  const { pins, anchors, root } = connectivity;
  const nets = new Map<number, SelectedNet>();
  const selectedNet = (id: string) => {
    const index = anchors.get(id);
    return index === undefined ? undefined : nets.get(root(index));
  };
  for (const pin of pins) {
    if (!partIds.has(pin.part.id)) continue;
    const index = root(pin.index);
    const net = nets.get(index) ?? {
      selected: [],
      remaining: [],
      wires: [],
      labels: [],
      junctions: [],
      interfaces: [],
      remote: false,
    };
    net.selected.push(pin);
    nets.set(index, net);
  }
  for (const pin of pins) {
    const net = nets.get(root(pin.index));
    if (!net || partIds.has(pin.part.id)) continue;
    if (localPartIds.has(pin.part.id)) net.remaining.push(pin);
    else net.remote = true;
  }
  for (const wire of circuit.wires) selectedNet(wire.id)?.wires.push(wire);
  for (const label of circuit.labels) selectedNet(label.id)?.labels.push(label);
  for (const junction of circuit.junctions) selectedNet(junction.id)?.junctions.push(junction);
  const interfaces = schematicInterfaceAnchors(circuit);
  for (const pin of interfaces) selectedNet(pin.id)?.interfaces.push(pin);
  for (const { circuit: other } of pages) {
    if (other === circuit) continue;
    for (const anchor of [
      ...other.wires,
      ...other.labels,
      ...other.junctions,
      ...schematicInterfaceAnchors(other),
    ]) {
      const net = selectedNet(anchor.id);
      if (net) net.remote = true;
    }
  }

  const moved = new Set(partIds);
  for (const { id } of [
    ...schematicTexts(circuit.original),
    ...schematicPolylines(circuit.original),
    ...schematicTextBoxes(circuit.original),
  ])
    if (selectedIds.has(id)) moved.add(id);
  const boundary: Boundary[] = [];
  let wireChecks = 0;
  const checkGeometry = (count: number) => {
    wireChecks += count;
    if (wireChecks > 5_000_000)
      throw new Error('The selected schematic exceeds the connection work limit.');
  };
  for (const [netIndex, net] of nets) {
    const terminals = uniquePoints(net.selected.map((pin) => pin.position));
    if (!net.remaining.length && !net.remote && !net.interfaces.length) {
      for (const item of [...net.wires, ...net.labels, ...net.junctions]) moved.add(item.id);
      continue;
    }
    const fixed = [...net.remaining.map((pin) => pin.position), ...net.labels, ...net.interfaces];
    const representative = fixed[0] ?? net.wires[0]?.a;
    // A project-wide connection can already reach another sheet by name.
    if (!representative) continue;
    const anchors = [...fixed, ...net.junctions];
    const child = moveTerminalLeads(terminals, net.wires, anchors, moved, checkGeometry);
    const traces = net.wires.filter(({ id }) => !moved.has(id));
    checkGeometry(child.length * (traces.length + anchors.length));
    const contacts = child.filter(
      (point) =>
        traces.some((wire) => onWire(point, wire)) ||
        anchors.some((anchor) => samePoint(point, anchor)),
    );
    const parent = uniquePoints([...contacts, ...anchors, ...traces.flatMap(({ a, b }) => [a, b])]);
    const contact = parent[0];
    const guides = [
      ...fixed,
      ...traces.filter((wire) => onWire(contact, wire)).flatMap(({ a, b }) => [a, b]),
    ].filter((point) => !samePoint(contact, point));
    guides.sort((a, b) => distance(contact, a) - distance(contact, b));
    boundary.push({
      index: netIndex,
      name: `Pin ${boundary.length + 1}`,
      shape: pinShape(net.selected),
      guide:
        guides.find((point) => Math.abs(point.x - contact.x) >= grid) ??
        guides[0] ??
        representative,
      contacts,
      parent,
      child,
      traces,
    });
  }
  if (boundary.length > maxSheetPins)
    throw new Error(
      `The selection crosses more than ${maxSheetPins} nets. Select a smaller circuit.`,
    );
  const selectedPinPositions = new Set(
    pins.filter((pin) => partIds.has(pin.part.id)).map((pin) => pointKey(pin.position)),
  );
  for (const marker of circuit.noConnects ?? [])
    if (selectedPinPositions.has(pointKey(marker))) moved.add(marker.id);

  const localPins = pins.filter((pin) => localPartIds.has(pin.part.id));
  let routingError: SheetRoutingError | undefined;
  let work = 0;
  const spend = (count: number) => {
    work += count;
    if (work > 10_000_000)
      throw new Error('The selected schematic exceeds the connection work limit.');
  };
  for (const placement of placeExtractedSheet(circuit, moved, boundary, localPins)) {
    const extracted = placement.original
      ? new Set([...moved, ...placement.original.junctions])
      : moved;
    try {
      const wiring = connectSheetBoundary(
        circuit,
        extracted,
        boundary,
        localPins,
        connectivity,
        placement,
        spend,
      );
      return { parts, moved: extracted, boundary, connectivity, ...placement, ...wiring };
    } catch (error) {
      if (!(error instanceof SheetRoutingError)) throw error;
      routingError = error;
      if (error.child && !placement.original) throw error;
    }
  }
  throw routingError ?? new Error('There is no room to place the extracted sheet.');
}

type DrawingGeometry = { id?: string; points: Point[]; edge?: [Point, Point] };
type PlacementObstacle = { id?: string; box: Box; edge?: [Point, Point] };
const grid = 1.27;
const gridCeiling = (length: number) => snap(Math.ceil(length / grid) * grid);
const lead = 2 * grid;
const portClearance = 4 * grid;
const pinSpacing = 2 * grid;
type Side = -1 | 1;
type Facing = 0 | 90 | 180 | 270;
type Terminal = Point & { angle: Facing };
type OriginalInterface = {
  pins: Terminal[];
  routes: Point[][];
  trims: Map<string, Wire>;
  junctions: Set<string>;
};
type Placement = {
  position: Point;
  size: { width: number; height: number };
  sides: Side[];
  selected: Box;
  centre: Point;
  bodies: { id: string; box: Box }[];
  original?: OriginalInterface;
};

function bounds(points: Point[]): Box {
  return points.reduce(
    (box, { x, y }) => ({
      minX: Math.min(box.minX, x),
      minY: Math.min(box.minY, y),
      maxX: Math.max(box.maxX, x),
      maxY: Math.max(box.maxY, y),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
}

const overlaps = (a: Box, b: Box) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

const placementObstacle = ({ id, points, edge }: DrawingGeometry): PlacementObstacle => ({
  id,
  box: bounds(points),
  edge,
});

const touchesObstacle = (area: Box, { box, edge }: PlacementObstacle) =>
  overlaps(area, box) && (!edge || segmentTouchesRectangle(edge[0], edge[1], area));

const horizontal = (angle: Facing) => angle === 0 || angle === 180;
const facing = (origin: Point, target: Point): Facing => {
  const dx = target.x - origin.x,
    dy = target.y - origin.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 0 : 180;
  return dy >= 0 ? 270 : 90;
};

function captionFrameSize(pins: { angle: number; name: string }[]) {
  const captions = new Map<number, number>();
  for (const { angle, name } of pins)
    captions.set(angle, Math.max(captions.get(angle) ?? 0, 1.2 + 0.9 * Array.from(name).length));
  return {
    width: gridCeiling(
      Math.max(4 * grid, (captions.get(0) ?? 0) + (captions.get(180) ?? 0) + 2 * grid),
    ),
    height: gridCeiling(
      Math.max(4 * grid, (captions.get(90) ?? 0) + (captions.get(270) ?? 0) + 2 * grid),
    ),
  };
}

/** Fit a frame to the original branches before looking for a new route. */
function* originalFrames(
  circuit: Circuit,
  nets: Boundary[],
  footprint: Box,
  obstacles: PlacementObstacle[],
  stationaryPins: Point[],
  moved: ReadonlySet<string>,
) {
  if (!nets.length || nets.some(({ contacts }) => !contacts.length)) return;
  const centre = {
    x: (footprint.minX + footprint.maxX) / 2,
    y: (footprint.minY + footprint.maxY) / 2,
  };
  const fixed = [
    ...stationaryPins,
    ...circuit.labels,
    ...(circuit.noConnects ?? []),
    ...schematicInterfaceAnchors(circuit),
  ];
  const interfaces = nets.map((net) => {
    const contact = net.contacts[0];
    const attached = net.traces.filter((wire) => onWire(contact, wire));
    const wire = attached.length === 1 ? attached[0] : undefined;
    const otherEnd =
      wire &&
      (samePoint(wire.a, contact) ? wire.b : samePoint(wire.b, contact) ? wire.a : undefined);
    const trimmable =
      otherEnd &&
      (otherEnd.x === contact.x || otherEnd.y === contact.y) &&
      !fixed.some((point) => samePoint(point, contact));
    const lead = circuit.wires.find(
      ({ id, a, b }) =>
        moved.has(id) &&
        (samePoint(a, contact) || samePoint(b, contact)) &&
        (a.x === b.x || a.y === b.y),
    );
    const approach = lead ? (samePoint(lead.a, contact) ? lead.b : lead.a) : centre;
    return {
      contact,
      angle: trimmable ? facing(contact, otherEnd) : facing(approach, contact),
      tail: trimmable ? wire : undefined,
    };
  });
  const projections = interfaces.map(({ contact, angle }) =>
    horizontal(angle) ? { x: centre.x, y: contact.y } : { x: contact.x, y: centre.y },
  );
  const extent = bounds([
    { x: footprint.minX, y: footprint.minY },
    { x: footprint.maxX, y: footprint.maxY },
    ...projections,
  ]);
  const minimum = captionFrameSize(
    interfaces.map(({ angle }, index) => ({ angle, name: nets[index].name })),
  );
  for (const padding of [grid, grid / 2]) {
    const size = {
      width: gridCeiling(Math.max(minimum.width, extent.maxX - extent.minX + 2 * padding)),
      height: gridCeiling(Math.max(minimum.height, extent.maxY - extent.minY + 2 * padding)),
    };
    for (const ox of [0, -grid, grid])
      for (const oy of [0, -grid, grid]) {
        const position = {
          x: snap((extent.minX + extent.maxX - size.width) / 2 + ox),
          y: snap((extent.minY + extent.maxY - size.height) / 2 + oy),
        };
        const frame = bounds([
          position,
          { x: position.x + size.width, y: position.y + size.height },
        ]);
        if (
          frame.minX > footprint.minX ||
          frame.maxX < footprint.maxX ||
          frame.minY > footprint.minY ||
          frame.maxY < footprint.maxY
        )
          continue;
        const original: OriginalInterface = {
          pins: [],
          routes: [],
          trims: new Map(),
          junctions: new Set(),
        };
        let fits = true;
        for (const { contact, angle, tail } of interfaces) {
          const pin = {
            x: horizontal(angle) ? (angle === 0 ? frame.maxX : frame.minX) : contact.x,
            y: horizontal(angle) ? contact.y : angle === 90 ? frame.minY : frame.maxY,
            angle,
          };
          const across = horizontal(angle) ? pin.y : pin.x;
          const start = horizontal(angle) ? frame.minY : frame.minX;
          const end = horizontal(angle) ? frame.maxY : frame.maxX;
          if (
            across < start + grid / 2 ||
            across > end - grid / 2 ||
            original.pins.some(
              (other) => other.angle === angle && distance(other, pin) < pinSpacing - 0.0001,
            )
          ) {
            fits = false;
            break;
          }
          original.pins.push(pin);
          if (!samePoint(pin, contact) && facing(pin, contact) === angle) {
            original.routes.push([pin, contact]);
          } else if (
            tail &&
            onWire(pin, tail) &&
            contact.x >= frame.minX &&
            contact.x <= frame.maxX &&
            contact.y >= frame.minY &&
            contact.y <= frame.maxY
          ) {
            const a = samePoint(tail.a, contact) ? pin : tail.a;
            const b = samePoint(tail.b, contact) ? pin : tail.b;
            if (samePoint(a, b) || original.trims.has(tail.id)) {
              fits = false;
              break;
            }
            original.trims.set(tail.id, { ...tail, a, b });
            for (const junction of circuit.junctions)
              if (samePoint(junction, contact)) original.junctions.add(junction.id);
            original.routes.push([]);
          } else {
            fits = false;
            break;
          }
        }
        if (
          fits &&
          !obstacles.some((obstacle) => {
            const { id } = obstacle;
            return (
              !(id && (original.trims.has(id) || original.junctions.has(id))) &&
              touchesObstacle(frame, obstacle)
            );
          })
        )
          yield { position, size, original };
      }
  }
}

function sheetDrawingGeometry(
  circuit: Circuit,
  componentPins: { part: { id: string }; position: Point }[],
) {
  const geometry: DrawingGeometry[] = [];
  const partShapes = new Map<string, Point[]>();
  const bodies: { id: string; box: Box }[] = [];
  for (const part of circuit.parts) {
    const body = symbolBodyBounds(circuit.libraries[part.libId], part.unit);
    const points = body
      ? [
          { x: body.x, y: body.y },
          { x: body.x + body.width, y: body.y },
          { x: body.x, y: body.y + body.height },
          { x: body.x + body.width, y: body.y + body.height },
        ].map((point) => symbolPointOnSheet(part, point))
      : [part];
    if (body) bodies.push({ id: part.id, box: bounds(points) });
    partShapes.set(part.id, points);
    geometry.push({ id: part.id, points });
  }
  for (const pin of componentPins) partShapes.get(pin.part.id)?.push(pin.position);
  geometry.push(
    ...circuit.wires.map(({ id, a, b }) => ({ id, points: [a, b] })),
    ...[
      ...circuit.labels,
      ...circuit.junctions,
      ...(circuit.noConnects ?? []),
      ...schematicInterfaceAnchors(circuit),
      ...schematicTexts(circuit.original),
    ].map((point) => ({ id: point.id, points: [point] })),
    ...[...schematicSheetBlocks(circuit), ...schematicTextBoxes(circuit.original)].map((box) => ({
      id: box.id,
      points: [box, { x: box.x + box.width, y: box.y + box.height }],
    })),
  );
  for (const { id, points } of schematicPolylines(circuit.original))
    for (let i = 1; i < points.length; i++) {
      const edge: [Point, Point] = [points[i - 1], points[i]];
      geometry.push({ id, points: edge, edge });
    }
  const images = schematicImageCorners(circuit.original);
  for (let i = 0; i < images.length; i += 4) geometry.push({ points: images.slice(i, i + 4) });
  return { geometry, partShapes, bodies };
}

/** Use free frame edges for additional caption room while retaining pin coordinates. */
export function growSheetForCaptions(
  circuit: Circuit,
  block: SheetBlock,
  pins: { name: string; angle: number }[],
): SheetBlock {
  const minimum = captionFrameSize(pins);
  if (minimum.width <= block.width && minimum.height <= block.height) return block;
  const componentPins = circuit.parts.flatMap((part) =>
    pinPositions(part, circuit.libraries[part.libId]).map((position) => ({ part, position })),
  );
  const { geometry } = sheetDrawingGeometry(circuit, componentPins);
  const obstacles = geometry
    .filter(({ id }) => id !== block.id)
    .map(placementObstacle);
  const frame: Box = {
    minX: block.x,
    minY: block.y,
    maxX: block.x + block.width,
    maxY: block.y + block.height,
  };
  for (const axis of ['x', 'y'] as const) {
    const min = axis === 'x' ? 'minX' : 'minY';
    const max = axis === 'x' ? 'maxX' : 'maxY';
    const extra = minimum[axis === 'x' ? 'width' : 'height'] - (frame[max] - frame[min]);
    if (extra <= 0.0001) continue;
    for (const edge of [max, min] as const) {
      const position = frame[edge];
      if (block.pins.some((pin) => Math.abs(pin[axis] - position) < 0.0001)) continue;
      const next = Number(fmt(position + (edge === max ? extra : -extra)));
      const strip =
        edge === max
          ? { ...frame, [min]: position + 0.0001, [max]: next }
          : { ...frame, [min]: next, [max]: position - 0.0001 };
      if (Math.abs(next) > 1e6 || obstacles.some((obstacle) => touchesObstacle(strip, obstacle)))
        continue;
      frame[edge] = next;
      break;
    }
  }
  const width = Number(fmt(frame.maxX - frame.minX));
  const height = Number(fmt(frame.maxY - frame.minY));
  return { ...block, x: frame.minX, y: frame.minY, width, height };
}

/** Prefer the original branches and then nearby space with room for new leads. */
function* placeExtractedSheet(
  circuit: Circuit,
  moved: ReadonlySet<string>,
  pins: Boundary[],
  componentPins: Pin[],
): Generator<Placement> {
  const { geometry, partShapes, bodies } = sheetDrawingGeometry(circuit, componentPins);
  const selected = bounds(
    geometry.flatMap(({ id, points }) => (id && moved.has(id) ? points : [])),
  );
  const obstacles = geometry.flatMap((item) =>
    item.id && moved.has(item.id) ? [] : [placementObstacle(item)],
  );
  const centre = { x: (selected.minX + selected.maxX) / 2, y: (selected.minY + selected.maxY) / 2 };
  const sides: Side[] = pins.map(({ guide, shape }) =>
    guide.x < centre.x ? -1 : guide.x > centre.x ? 1 : sheetPinSide(shape) ? 1 : -1,
  );
  const footprint = bounds(
    [...partShapes.entries()].flatMap(([id, points]) => (moved.has(id) ? points : [])),
  );
  const stationaryPins = componentPins
    .filter(({ part }) => !moved.has(part.id))
    .map(({ position }) => position);
  for (const candidate of originalFrames(
    circuit,
    pins,
    footprint,
    obstacles,
    stationaryPins,
    moved,
  ))
    yield { ...candidate, selected, centre, sides, bodies };
  const rows = [0, 0];
  const captions = [0, 0];
  for (const [index, pin] of pins.entries()) {
    const edge = sides[index] === -1 ? 0 : 1;
    rows[edge]++;
    captions[edge] = Math.max(captions[edge], 1.2 + 0.9 * pin.name.length);
  }
  const minimum = {
    width: gridCeiling(Math.max(4 * grid, captions[0] + captions[1] + 2 * grid)),
    height: snap(Math.max(4 * grid, (Math.max(...rows) + 2) * 2 * grid)),
  };
  const natural = {
    width: gridCeiling(Math.max(minimum.width, selected.maxX - selected.minX + 2 * grid)),
    height: gridCeiling(Math.max(minimum.height, selected.maxY - selected.minY + 2 * grid)),
  };
  const sizes =
    natural.width === minimum.width && natural.height === minimum.height
      ? [minimum]
      : [natural, minimum];
  const left = rows[0] ? lead : 0;
  const right = rows[1] ? lead : 0;
  const headingRoom = 3 * grid;
  const searchRadius = 24;
  const nearby = obstacles.filter(({ box }) =>
    overlaps(box, {
      minX: centre.x - natural.width / 2 - left - (searchRadius + 1) * grid,
      maxX: centre.x + natural.width / 2 + right + (searchRadius + 1) * grid,
      minY: centre.y - natural.height / 2 - headingRoom - (searchRadius + 1) * grid,
      maxY: centre.y + natural.height / 2 + (searchRadius + 1) * grid,
    }),
  );
  const offsets: Point[] = [];
  for (let y = -searchRadius; y <= searchRadius; y++)
    for (let x = -searchRadius; x <= searchRadius; x++)
      if (x * x + y * y <= searchRadius * searchRadius) offsets.push({ x, y });
  offsets.sort((a, b) => a.x * a.x + a.y * a.y - b.x * b.x - b.y * b.y);
  let checks = 0;
  let nearbyAttempts = 0;
  const tried = new Set<string>();
  for (const { x, y } of offsets) {
    if (checks >= 5_000_000 || nearbyAttempts >= 24) break;
    for (const size of sizes) {
      const position = {
        x: snap(centre.x - size.width / 2 + x * grid),
        y: snap(centre.y - size.height / 2 + y * grid),
      };
      const area = {
        minX: position.x,
        minY: position.y - headingRoom,
        maxX: position.x + size.width,
        maxY: position.y + size.height,
      };
      const key = `${pointKey(position)},${size.width},${size.height}`;
      if (tried.has(key)) continue;
      tried.add(key);
      if (
        !nearby.some((obstacle) => {
          checks++;
          return touchesObstacle(area, obstacle);
        })
      ) {
        nearbyAttempts++;
        yield { position, size, sides, selected, centre, bodies };
      }
    }
  }
  const remaining = obstacles.reduce(
    (extent, { box }) => ({
      minX: Math.min(extent.minX, box.minX),
      minY: Math.min(extent.minY, box.minY),
      maxX: Math.max(extent.maxX, box.maxX),
      maxY: Math.max(extent.maxY, box.maxY),
    }),
    bounds([centre]),
  );
  const origin = { x: centre.x - minimum.width / 2, y: centre.y - minimum.height / 2 };
  const alternatives = [
    { ...origin, x: remaining.maxX + left + 2 * grid },
    { ...origin, x: remaining.minX - minimum.width - right - 2 * grid },
    { ...origin, y: remaining.minY - minimum.height - 2 * grid },
    { ...origin, y: remaining.maxY + headingRoom + 2 * grid },
  ];
  alternatives.sort(
    (a, b) =>
      Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y),
  );
  for (const { x, y } of alternatives)
    yield { position: { x: snap(x), y: snap(y) }, size: minimum, sides, selected, centre, bodies };
}

class SheetRoutingError extends Error {
  constructor(
    name: string,
    readonly child: boolean,
  ) {
    super(
      `Could not route ${name} on the ${child ? 'subsheet' : 'parent sheet'} without creating an unintended connection or crossing a symbol.`,
    );
  }
}

type WireAnchor = { point: Point; net?: number };
type RouteSpace = {
  bodies: Box[];
  anchors: WireAnchor[];
  wires: { wire: Wire; net?: number }[];
  routes: Point[][];
};
type RouteCandidate = { points: Point[]; target: Point; cost: number };

function assignTerminals(
  nets: Boundary[],
  sides: Side[],
  frame: Box,
  yFor: (net: Boundary) => number,
  child = false,
): Terminal[] {
  const result: Terminal[] = [];
  for (const side of [-1, 1] as const) {
    const sideNets = nets
      .map((net, index) => ({ index, y: yFor(net) }))
      .filter(({ index }) => sides[index] === side)
      .sort((a, b) => a.y - b.y);
    const spacing = child ? 3 * grid : pinSpacing;
    let min = child
      ? snap(Math.min(frame.minY, sideNets[0]?.y ?? frame.minY))
      : frame.minY + 4 * grid;
    const bottom = child ? Infinity : frame.maxY - pinSpacing;
    sideNets.forEach(({ index, y }, row) => {
      const max = bottom - spacing * (sideNets.length - row - 1);
      const height = Number(fmt(Math.max(min, Math.min(max, snap(y)))));
      result[index] = {
        x: side < 0 ? frame.minX : frame.maxX,
        y: height,
        angle: side < 0 ? 180 : 0,
      };
      min = height + spacing;
    });
  }
  return result;
}

const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function alignedContact(start: Point, a: Point, b: Point): Point[] {
  if (a.x === b.x && start.y > Math.min(a.y, b.y) && start.y < Math.max(a.y, b.y))
    return [{ x: a.x, y: start.y }];
  if (a.y === b.y && start.x > Math.min(a.x, b.x) && start.x < Math.max(a.x, b.x))
    return [{ x: start.x, y: a.y }];
  return [];
}

function routeCandidates(start: Point, end: Point): Point[][] {
  const candidates = [wireRoute(start, end), wireRoute(start, end, true)];
  const acrossX = (x: number) => [start, { x, y: start.y }, { x, y: end.y }, end];
  const acrossY = (y: number) => [start, { x: start.x, y }, { x: end.x, y }, end];
  candidates.push(acrossX(snap((start.x + end.x) / 2)), acrossY(snap((start.y + end.y) / 2)));
  for (const spacing of [grid / 2, grid, lead, portClearance, 8 * grid, 16 * grid]) {
    const xs = [Math.min(start.x, end.x) - spacing, Math.max(start.x, end.x) + spacing]
      .map(fmt)
      .map(Number);
    const ys = [Math.min(start.y, end.y) - spacing, Math.max(start.y, end.y) + spacing]
      .map(fmt)
      .map(Number);
    candidates.push(...xs.map(acrossX), ...ys.map(acrossY));
    for (const x of xs)
      for (const y of ys) {
        candidates.push([start, { x, y: start.y }, { x, y }, { x: end.x, y }, end]);
        candidates.push([start, { x: start.x, y }, { x, y }, { x, y: end.y }, end]);
      }
  }
  return candidates;
}

function connectSheetBoundary(
  circuit: Circuit,
  moved: ReadonlySet<string>,
  nets: Boundary[],
  localPins: Pin[],
  connectivity: Connectivity,
  { position, size, sides, selected, centre, bodies, original }: Placement,
  spend: (count: number) => void,
) {
  const frame = bounds([position, { x: position.x + size.width, y: position.y + size.height }]);
  const parentPins =
    original?.pins ?? assignTerminals(nets, sides, frame, ({ parent }) => parent[0].y);
  const childSides: Side[] = nets.map(({ child }, index) => {
    const pin = child[0];
    return pin.x < centre.x ? -1 : pin.x > centre.x ? 1 : sides[index];
  });
  const childPorts = assignTerminals(
    nets,
    childSides,
    {
      ...selected,
      minX: snap(selected.minX - portClearance),
      maxX: snap(selected.maxX + portClearance),
    },
    ({ child }) => child[0].y,
    true,
  );
  const { root, anchors } = connectivity;
  const indexOf = (id: string) => {
    const index = anchors.get(id);
    return index === undefined ? undefined : root(index);
  };
  const space = (inside: boolean): RouteSpace => ({
    routes: [],
    bodies: bodies.filter(({ id }) => moved.has(id) === inside).map(({ box }) => box),
    wires: circuit.wires
      .filter(({ id }) => moved.has(id) === inside)
      .map((wire) => ({
        wire: original?.trims.get(wire.id) ?? wire,
        net: indexOf(wire.id),
      })),
    anchors: [
      ...localPins
        .filter(({ part }) => moved.has(part.id) === inside)
        .map((pin) => ({
          point: pin.position,
          net: pin.noConnect ? undefined : root(pin.index),
        })),
      ...[
        ...circuit.labels,
        ...circuit.junctions,
        ...(circuit.noConnects ?? []),
        ...schematicInterfaceAnchors(circuit),
      ]
        .filter(({ id }) => moved.has(id) === inside)
        .map((point) => ({ point, net: indexOf(point.id) })),
    ],
  });
  const parent = space(false),
    child = space(true);
  parent.bodies.push(
    frame,
    ...schematicSheetBlocks(circuit).map(({ x, y, width, height }) => ({
      minX: x,
      minY: y,
      maxX: x + width,
      maxY: y + height,
    })),
  );
  parent.anchors.push(...parentPins.map((point, index) => ({ point, net: nets[index].index })));
  child.anchors.push(...childPorts.map((point, index) => ({ point, net: nets[index].index })));
  const route = (
    space: RouteSpace,
    net: Boundary,
    start: Point,
    targets: Point[],
    exits: Point[] = [],
    straight = false,
  ) => {
    const allowed = (point: Point, otherNet: number | undefined, target: Point) =>
      otherNet === net.index && (samePoint(point, start) || samePoint(point, target));
    const clear = (points: Point[], target: Point) =>
      points.slice(1).every((b, index) => {
        const a = points[index];
        const segment = { a, b, id: '' };
        const area = bounds([a, b]);
        spend(space.bodies.length + space.anchors.length + space.wires.length);
        return (
          !space.bodies.some(
            (box) =>
              area.minX < box.maxX &&
              area.maxX > box.minX &&
              area.minY < box.maxY &&
              area.maxY > box.minY,
          ) &&
          !space.anchors.some(
            ({ point, net }) => onWire(point, segment) && !allowed(point, net, target),
          ) &&
          !space.wires.some(({ wire, net }) => {
            const endOnWire = onWire(a, wire) && onWire(b, wire);
            return (
              endOnWire ||
              [a, b].some((point) => onWire(point, wire) && !allowed(point, net, target)) ||
              [wire.a, wire.b].some(
                (point) => onWire(point, segment) && !allowed(point, net, target),
              )
            );
          })
        );
      });
    const direction = exits.length ? Math.sign(exits[0].x - start.x) : 0;
    const offer = (candidates: RouteCandidate[], path: Point[], target: Point, minimum = 2) => {
      const points = tidyOrthogonalRoute(path);
      if (!points || points.length < minimum) return;
      if (direction && (points[1].y !== start.y || (points[1].x - start.x) * direction <= 0))
        return;
      candidates.push({ points, target, cost: orthogonalRouteCost(points, grid) });
    };
    const compare = (a: RouteCandidate, b: RouteCandidate) =>
      a.cost - b.cost || a.points.length - b.points.length;
    const firstClear = (candidates: RouteCandidate[], best?: RouteCandidate) =>
      candidates.sort(compare).find((candidate) =>
        (!best || compare(candidate, best) < 0) && clear(candidate.points, candidate.target),
      );
    // Test direct and one-bend connections before searching routes around obstacles.
    const shortRoutes: RouteCandidate[] = [];
    for (const target of targets) {
      const aligned = start.x === target.x || start.y === target.y;
      if (straight || aligned) offer(shortRoutes, [start, target], target);
      else {
        offer(shortRoutes, wireRoute(start, target), target);
        offer(shortRoutes, wireRoute(start, target, true), target);
      }
    }
    let best = firstClear(shortRoutes);
    if (!straight) {
      const byDistance = targets.map((target) => ({
        target,
        bound: Number((distance(start, target) + 2 * grid).toFixed(4)),
      })).sort((a, b) => a.bound - b.bound);
      for (const { target, bound } of byDistance) {
        // A two-bend route already costs at least its Manhattan distance plus two turns.
        if (best && bound > best.cost) break;
        if (samePoint(start, target)) continue;
        const detours: RouteCandidate[] = [];
        for (const exit of exits.length ? exits : [start])
          for (const path of routeCandidates(exit, target))
            offer(detours, [start, ...path], target, 4);
        best = firstClear(detours, best) ?? best;
      }
    }
    if (!best) throw new SheetRoutingError(net.name, space === child);
    const { points } = best;
    space.routes.push(points);
    for (const [index, a] of points.slice(0, -1).entries())
      space.wires.push({ wire: { id: '', a, b: points[index + 1] }, net: net.index });
    return points;
  };
  nets.forEach((net, index) => {
    const pin = parentPins[index];
    // A branch can attach along a surviving same-net wire when its old terminal
    // is farther away or crowded by adjacent components.
    const branchPoints = net.traces.flatMap(({ a, b }) => alignedContact(pin, a, b));
    const oldContacts = new Set(net.child.map(pointKey));
    const score = (point: Point) =>
      distance(pin, point) - (oldContacts.has(pointKey(point)) ? lead : 0);
    const targets = uniquePoints([
      ...[...net.contacts].sort((a, b) => score(a) - score(b)),
      ...[...net.parent, ...branchPoints].sort((a, b) => score(a) - score(b)),
    ]);
    const exits = [lead, grid, portClearance].map((length) => ({
      x: snap(pin.x + sides[index] * length),
      y: pin.y,
    }));
    const preserved = original?.routes[index];
    if (!preserved) route(parent, net, pin, targets, exits);
    else if (preserved.length) route(parent, net, pin, [preserved[1]], [], true);

    const port = childPorts[index];
    const terminals = [...net.child].sort((a, b) => distance(port, a) - distance(port, b));
    const first = route(
      child,
      net,
      port,
      terminals,
      [
        {
          x: snap(port.x - childSides[index] * lead),
          y: port.y,
        },
      ],
    );
    const joined = [first];
    for (const terminal of terminals) {
      if (samePoint(terminal, first.at(-1)!)) continue;
      const targets = uniquePoints(joined.flatMap((points) => [
        ...points,
        ...points.slice(1).flatMap((b, index) => alignedContact(terminal, points[index], b)),
      ])).sort(
        (a, b) => distance(terminal, a) - distance(terminal, b),
      );
      joined.push(route(child, net, terminal, targets));
    }
  });
  return {
    parentPins,
    childPorts,
    parentRoutes: parent.routes,
    childRoutes: child.routes,
    parentTrims: original?.trims,
  };
}

/** Each old anchor must retain the same net partition after a sheet edit. */
export function assertSheetConnectivity(
  before: Connectivity,
  after: Connectivity,
  retained: Iterable<[string, number]> = before.anchors,
) {
  const forward = new Map<number, number>();
  const reverse = new Map<number, number>();
  const match = (index: number, next: number | undefined) => {
    if (next === undefined)
      throw new SchematicConnectionConflict('The sheet edit would remove a schematic connection.');
    const oldNet = before.root(index),
      newNet = after.root(next);
    if (
      (forward.has(oldNet) && forward.get(oldNet) !== newNet) ||
      (reverse.has(newNet) && reverse.get(newNet) !== oldNet)
    ) {
      throw new SchematicConnectionConflict('The sheet edit would disconnect or join existing nets.');
    }
    forward.set(oldNet, newNet);
    reverse.set(newNet, oldNet);
  };
  for (const [id, index] of retained) match(index, after.anchors.get(id));
  const byPart = new Map<string, Pin[]>();
  for (const pin of after.pins) {
    const positions = byPart.get(pin.part.id) ?? [];
    positions.push(pin);
    byPart.set(pin.part.id, positions);
  }
  const occurrences = new Map<string, number>();
  for (const pin of before.pins) {
    const index = occurrences.get(pin.part.id) ?? 0;
    const next = byPart.get(pin.part.id)?.[index];
    if (next?.key !== pin.key || next.noConnect !== pin.noConnect)
      throw new SchematicConnectionConflict('The sheet edit would change a component pin or its no-connect marker.');
    match(pin.index, next.index);
    occurrences.set(pin.part.id, index + 1);
  }
}
