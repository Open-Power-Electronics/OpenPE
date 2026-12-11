import { pinPositions, snap, type Circuit, type Point } from './circuit';
import { isOwnedCircuit } from './immutable-project';
import { schematicConnectivity, SchematicConnectionConflict } from './schematic-connectivity';
import { rerouteSelectionConnections } from './schematic-edit';
import type { SheetPinRoute } from './schematic-sheet-pin-route';
import {
  nearestSchematicSheetEdge,
  schematicSheetBlocks,
  schematicSheetPorts,
  type SheetBlock,
  type SheetPin,
} from './schematic-hierarchy';
import { assertSheetConnectivity } from './schematic-sheet-extract';
import { child, children, num, val, type SExpr } from './sexpr';
import { onWire, samePoint } from './wiring';

type SheetSize = Pick<SheetBlock, 'width' | 'height'>;
export const schematicSheetResizeDirections = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
} as const;
export type SchematicSheetResizeHandle = keyof typeof schematicSheetResizeDirections;
const edgeTolerance = 1e-5;
const pinClearance = 1.905;
const resizeStep = 1.27;
const round = (value: number) => Number(value.toFixed(8));
const coordinate = (value: number) => String(round(value));
class SheetResizeBoundsError extends Error {}

function prepareSheetGeometry(
  source: Circuit,
  blockId: string,
  record: SExpr,
  movingIds: string[],
  pinRoute?: SheetPinRoute,
) {
  const original = source.original!.map((node) =>
    Array.isArray(node) && node[0] === 'sheet' && val(child(node, 'uuid')) === blockId ? record : node,
  );
  const posed = { ...source, original };
  schematicSheetBlocks(posed);
  const owned = isOwnedCircuit(source);
  if (!movingIds.length) return owned ? posed : structuredClone(posed);

  const simplify = !!pinRoute && pinRoute.from.angle === pinRoute.to.angle;
  const next = rerouteSelectionConnections(source, posed, movingIds, owned, simplify, pinRoute);
  const before = schematicConnectivity([{ circuit: source, name: '' }]);
  const after = schematicConnectivity([{ circuit: next, name: '' }]);
  // Only same-edge connected drag can collapse or merge redundant local segments.
  const removedWires = simplify
    ? new Set(source.wires.filter(({ id }) => !after.anchors.has(id)).map(({ id }) => id))
    : undefined;
  const retained = removedWires?.size
    ? [...before.anchors].filter(([id]) => !removedWires.has(id))
    : before.anchors;
  assertSheetConnectivity(before, after, retained);
  return next;
}

export function schematicSheetPinPose(block: SheetBlock, pin: SheetPin, target: Point) {
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y))
    throw new Error('The pin position must be finite.');
  if (target.x === pin.x && target.y === pin.y)
    return { x: pin.x, y: pin.y, angle: pin.angle };
  const edge = nearestSchematicSheetEdge(block, target, pin.angle);
  if (edge.angle === 0 || edge.angle === 180) {
    if (edge.y !== pin.y) edge.y = Math.max(block.y, Math.min(block.y + block.height, snap(edge.y)));
  } else if (edge.x !== pin.x) {
    edge.x = Math.max(block.x, Math.min(block.x + block.width, snap(edge.x)));
  }
  if (edge.angle !== pin.angle) {
    // Both sides can snap to the very same corner. Keep its original orientation.
    const snappedEdge = nearestSchematicSheetEdge(block, edge, pin.angle);
    if (snappedEdge.angle === pin.angle) return snappedEdge;
  }
  return edge;
}

/** Reposition a single parent pin while keeping the child port and its net identity. */
export function moveSchematicSheetPin(source: Circuit, blockId: string, pinId: string, target: Point): Circuit {
  const block = schematicSheetBlocks(source).find(({ id }) => id === blockId);
  const pin = block?.pins.find(({ id }) => id === pinId);
  if (!block || !pin) throw new Error('Choose a pin on a sheet block in the current schematic.');
  const pose = schematicSheetPinPose(block, pin, target);
  if (pose.x === pin.x && pose.y === pin.y && pose.angle === pin.angle) return source;
  if (block.pins.some((other) => other.id !== pinId && samePoint(other, pose)))
    throw new Error('A sheet pin already occupies this position.');

  const record = children(source.original!, 'sheet').find((node) => val(child(node, 'uuid')) === blockId)!;
  const moved = structuredClone(record);
  const nativePin = children(moved, 'pin').find((node) => val(child(node, 'uuid')) === pinId)!;
  const at = child(nativePin, 'at')!;
  at[1] = coordinate(pose.x);
  at[2] = coordinate(pose.y);
  at[3] = String(pose.angle);
  const effects = child(nativePin, 'effects');
  const justify = effects && child(effects, 'justify');
  if (justify && pose.angle !== pin.angle) {
    const horizontal = justify.findIndex((value) => value === 'left' || value === 'right');
    if (horizontal >= 0) justify[horizontal] = pose.angle === 0 || pose.angle === 270 ? 'right' : 'left';
  }
  const route: SheetPinRoute = {
    frame: block,
    from: pin,
    to: { x: num(at), y: num(at, 2), angle: pose.angle },
  };
  if (pin.angle === pose.angle) {
    try {
      return prepareSheetGeometry(source, blockId, moved, [pinId], route);
    } catch (error) {
      if (!(error instanceof SchematicConnectionConflict)) throw error;
    }
    return prepareSheetGeometry(source, blockId, moved, [pinId], { ...route, keepBends: true });
  }
  return prepareSheetGeometry(source, blockId, moved, [pinId], route);
}

/** Leave room for existing pins without expanding a tight imported frame. */
export function minimumSchematicSheetSize(
  block: SheetBlock,
  handle: SchematicSheetResizeHandle,
): SheetSize {
  const [horizontal, vertical] = schematicSheetResizeDirections[handle];
  const minimum = (axis: 'x' | 'y', span: number, direction: number) => {
    if (!direction) return span;
    const fixed = block[axis] + (direction < 0 ? span : 0);
    const offsets = block.pins
      .map((pin) => (pin[axis] - fixed) * direction)
      .filter((offset) => Math.abs(offset - span) > edgeTolerance);
    const requiredSize = Math.max(resizeStep, ...offsets.map((offset) => offset + pinClearance));
    return Math.min(span, round(requiredSize));
  };
  return {
    width: minimum('x', block.width, horizontal),
    height: minimum('y', block.height, vertical),
  };
}

/** Keep the opposite edges fixed and preserve the parent connections. */
export function resizeSchematicSheet(
  source: Circuit,
  blockId: string,
  size: SheetSize,
  handle: SchematicSheetResizeHandle = 'se',
): Circuit {
  const block = schematicSheetBlocks(source).find(({ id }) => id === blockId);
  if (!block) throw new Error('Choose a sheet block in the current schematic.');
  if (!Object.hasOwn(schematicSheetResizeDirections, handle))
    throw new Error('Choose a sheet edge or corner to resize.');
  const [horizontal, vertical] = schematicSheetResizeDirections[handle];
  const { width, height } = size;
  const minimum = minimumSchematicSheetSize(block, handle);
  const widthChange = width - block.width;
  const heightChange = height - block.height;
  const x = horizontal < 0 ? block.x - widthChange : block.x;
  const y = vertical < 0 ? block.y - heightChange : block.y;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < minimum.width ||
    height < minimum.height ||
    width > 1e6 ||
    height > 1e6 ||
    (!horizontal && widthChange !== 0) ||
    (!vertical && heightChange !== 0) ||
    (widthChange !== 0 && (x < -1e6 || x + width > 1e6)) ||
    (heightChange !== 0 && (y < -1e6 || y + height > 1e6))
  )
    throw new SheetResizeBoundsError('The sheet size is outside its permitted bounds.');
  if (width === block.width && height === block.height) return source;

  const original = source.original!;
  const record = children(original, 'sheet').find((node) => val(child(node, 'uuid')) === blockId)!;
  const resized = structuredClone(record);
  const position = child(resized, 'at')!;
  if (x !== block.x) position[1] = coordinate(x);
  if (y !== block.y) position[2] = coordinate(y);
  const dimensions = child(resized, 'size')!;
  if (widthChange) dimensions[1] = String(width);
  if (heightChange) dimensions[2] = String(height);
  const oldX = horizontal < 0 ? block.x : block.x + block.width;
  const oldY = vertical < 0 ? block.y : block.y + block.height;
  const newX = horizontal < 0 ? x : x + width;
  const newY = vertical < 0 ? y : y + height;
  let pinsMoved = false;
  for (const pin of children(resized, 'pin')) {
    const at = child(pin, 'at')!;
    if (widthChange && Math.abs(num(at) - oldX) <= edgeTolerance) {
      at[1] = coordinate(newX);
      pinsMoved = true;
    }
    if (heightChange && Math.abs(num(at, 2) - oldY) <= edgeTolerance) {
      at[2] = coordinate(newY);
      pinsMoved = true;
    }
  }
  for (const field of children(resized, 'property')) {
    const key = val(field).toLowerCase();
    const at = child(field, 'at');
    if (!at || (key !== 'sheetname' && key !== 'sheetfile')) continue;
    const dy = key === 'sheetname' ? y - block.y : vertical > 0 ? heightChange : 0;
    if (x !== block.x) at[1] = coordinate(num(at) + x - block.x);
    if (dy) at[2] = coordinate(num(at, 2) + dy);
  }
  return prepareSheetGeometry(source, blockId, resized, pinsMoved ? [blockId] : []);
}

/** A moving edge may stretch its leads up to their stationary contacts. */
function maximumSheetResizeSize(
  source: Circuit,
  block: SheetBlock,
  handle: SchematicSheetResizeHandle,
): SheetSize {
  const [horizontal, vertical] = schematicSheetResizeDirections[handle];
  const contacts = [
    ...source.parts.flatMap((part) => pinPositions(part, source.libraries[part.libId])),
    ...source.junctions,
    ...schematicSheetPorts(source),
    ...schematicSheetBlocks(source).filter(({ id }) => id !== block.id).flatMap(({ pins }) => pins),
  ];
  const maximum = (axis: 'x' | 'y', span: number, direction: number) => {
    if (!direction) return span;
    const edge = block[axis] + (direction > 0 ? span : 0);
    const cross = axis === 'x' ? 'y' : 'x';
    let distance = Infinity;
    for (const pin of block.pins) {
      if (Math.abs(pin[axis] - edge) > edgeTolerance) continue;
      const leads = source.wires.filter(
        (wire) =>
          Math.abs(wire.a[cross] - pin[cross]) <= edgeTolerance &&
          Math.abs(wire.b[cross] - pin[cross]) <= edgeTolerance &&
          onWire(pin, wire),
      );
      if (!leads.length) continue;
      for (const contact of contacts) {
        const offset = (contact[axis] - pin[axis]) * direction;
        if (offset > edgeTolerance && offset < distance && leads.some((lead) => onWire(contact, lead)))
          distance = offset;
      }
    }
    return round(span + Math.floor((distance - edgeTolerance) / resizeStep) * resizeStep);
  };
  return {
    width: maximum('x', block.width, horizontal),
    height: maximum('y', block.height, vertical),
  };
}

export function createSchematicSheetResizePreview(
  source: Circuit,
  block: SheetBlock,
  handle: SchematicSheetResizeHandle,
) {
  const [horizontal, vertical] = schematicSheetResizeDirections[handle];
  const minimum = minimumSchematicSheetSize(block, handle);
  const maximum = maximumSheetResizeSize(source, block, handle);
  return {
    target(delta: Point): SheetSize {
      const widthChange = horizontal * snap(delta.x);
      const heightChange = vertical * snap(delta.y);
      return {
        width: widthChange
          ? Math.min(maximum.width, Math.max(minimum.width, round(block.width + widthChange)))
          : block.width,
        height: heightChange
          ? Math.min(maximum.height, Math.max(minimum.height, round(block.height + heightChange)))
          : block.height,
      };
    },
    preview(size: SheetSize): Circuit {
      return previewSchematicSheetResize(source, block, size, handle);
    },
  };
}

/** Project a pointer request onto a size that the exact edit can accept. */
function previewSchematicSheetResize(
  source: Circuit,
  block: SheetBlock,
  requested: SheetSize,
  handle: SchematicSheetResizeHandle,
): Circuit {
  const [horizontal, vertical] = schematicSheetResizeDirections[handle];
  const sizes = new Map<string, Circuit | null>();
  const preview = (size: SheetSize) => {
    const key = `${size.width},${size.height}`;
    const checked = sizes.get(key);
    if (checked !== undefined) return checked;
    try {
      const drawing = resizeSchematicSheet(source, block.id, size, handle);
      sizes.set(key, drawing);
      return drawing;
    } catch (error) {
      if (!(error instanceof SchematicConnectionConflict || error instanceof SheetResizeBoundsError))
        throw error;
      sizes.set(key, null);
      return null;
    }
  };
  const requestedPreview = preview(requested);
  if (requestedPreview) return requestedPreview;

  const limit = (from: SheetSize, to: SheetSize) => {
    if (preview(to)) return to;
    const widthChange = to.width - from.width;
    const heightChange = to.height - from.height;
    const steps = Math.ceil(Math.max(Math.abs(widthChange), Math.abs(heightChange)) / resizeStep);
    let best = from;
    let lower = 0;
    let upper = steps;
    // Keep probes snapped to the original frame and within this segment.
    const interpolate = (initial: number, start: number, end: number, fraction: number) =>
      Math.min(
        Math.max(start, end),
        Math.max(Math.min(start, end), round(initial + snap(start + (end - start) * fraction - initial))),
      );
    for (let attempt = 0; upper - lower > 1 && attempt < 10; attempt++) {
      const step = Math.floor((lower + upper) / 2);
      const fraction = step / steps;
      const candidate = {
        width: interpolate(block.width, from.width, to.width, fraction),
        height: interpolate(block.height, from.height, to.height, fraction),
      };
      if (preview(candidate)) {
        best = candidate;
        lower = step;
      } else {
        upper = step;
      }
    }
    return best;
  };

  let size = limit(block, requested);
  // A corner can continue on either axis after the other reaches a limit.
  if (horizontal && vertical) {
    size = limit(size, { ...size, width: requested.width });
    size = limit(size, { ...size, height: requested.height });
  }
  return preview(size) ?? source;
}
