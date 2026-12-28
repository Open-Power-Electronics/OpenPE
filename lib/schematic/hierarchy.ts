import type { Circuit, Point } from '../circuit';
import { child, children, val, type SExpr } from '../kicad/sexpr';
import { isOwnedCircuit } from '../project/immutable';

export const sheetPinShapes = ['input', 'output', 'bidirectional', 'tri_state', 'passive'] as const;
export type SheetPinShape = (typeof sheetPinShapes)[number];
export type SheetPin = Point & { id: string; name: string; shape: SheetPinShape; angle: number };
export type SheetBlock = Point & {
  id: string;
  name: string;
  namePosition?: Point;
  nameAlignment?: 'left' | 'right';
  file: string;
  width: number;
  height: number;
  pins: SheetPin[];
};
export type SheetPage = {
  circuit: Circuit;
  name: string;
  parentId?: string;
  blockId?: string;
  fileName?: string;
  instancePath?: string;
  nativeIds?: ReadonlyMap<string, string>;
};

export type SchematicSymbols = Circuit & {
  symbolPath?: (id: string) => string | undefined;
  symbolLibrary?: (id: string) => SExpr | undefined;
};

/** A symbol index for PCB links and captions. Drawing geometry remains page-local. */
export function schematicSymbols(pages: readonly SheetPage[]): SchematicSymbols {
  const root = pages[0].circuit;
  if (pages.length === 1) return root;
  const paths = new Map<string, string>();
  const symbolPaths = new Map<string, string>();
  const symbolLibraries = new Map<string, SExpr>();
  const ids = new Set<string>();
  const parts: Circuit['parts'] = [];
  for (const { circuit, parentId, blockId, instancePath, nativeIds } of pages) {
    const path = instancePath ?? (parentId ? `${paths.get(parentId)}/${blockId}` : `/${root.id}`);
    paths.set(circuit.id, path);
    for (const part of circuit.parts) {
      const id = part.id.toLowerCase();
      if (ids.has(id)) invalid(`duplicate symbol UUID ${part.id} across sheets.`);
      ids.add(id);
      parts.push(part);
      symbolPaths.set(part.id, `${path}/${nativeIds?.get(part.id) ?? part.id}`);
      symbolLibraries.set(part.id, circuit.libraries[part.libId]);
    }
  }
  Object.freeze(parts);
  return Object.freeze({
    ...root,
    parts,
    symbolPath: (id: string) => symbolPaths.get(id),
    symbolLibrary: (id: string) => symbolLibraries.get(id),
  });
}
export const maxSchematicFiles = 96;
export const maxSchematicPages = 256;
export const maxSheetDepth = 32;
export const maxSheetPins = 256;
const maxSheetPorts = 1024;

export function sheetPinSide(shape: SheetPinShape) {
  return shape === 'output' || shape === 'tri_state' ? 1 : 0;
}
export const sheetIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const angles = [0, 90, 180, 270];
const invalid = (message: string): never => {
  throw new Error('Invalid schematic hierarchy: ' + message);
};
const uuid = (node: SExpr) => {
  const id = val(child(node, 'uuid'));
  if (!sheetIdPattern.test(id)) invalid('every sheet block, pin and port requires a UUID.');
  return id;
};
const geometry = (node: SExpr | undefined, fields: number) => {
  if (!node || node.length !== fields + 1) return invalid('invalid sheet geometry.');
  const coordinates = node.slice(1).map((_, index) => {
    const value = val(node, index + 1);
    if (!value || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1e6)
      return invalid('sheet coordinates must be finite.');
    return Number(value);
  });
  return coordinates;
};
const shapeOf = (value: string) => {
  const shape = sheetPinShapes.find((item) => item === value);
  return shape ?? invalid('unsupported sheet pin or port shape.');
};
const labelName = (name: string) => {
  if (!name.trim() || name.length > 128 || /[\u0000-\u001f]/u.test(name))
    invalid('sheet and pin names require 1–128 printable characters.');
  return name;
};

const ownedBlocks = new WeakMap<Circuit, readonly SheetBlock[]>();
const ownedPorts = new WeakMap<Circuit, readonly SheetPin[]>();

export function schematicSheetBlocks(circuit: Circuit): readonly SheetBlock[] {
  const cached = ownedBlocks.get(circuit);
  if (cached) return cached;
  const blocks = children(circuit.original ?? [], 'sheet').map((node) => {
    const id = uuid(node);
    const [x, y] = geometry(child(node, 'at'), 2);
    const [width, height] = geometry(child(node, 'size'), 2);
    if (width <= 0 || height <= 0) invalid('sheet blocks require positive dimensions.');
    const properties = children(node, 'property');
    const names = properties.filter((property) => val(property).toLowerCase() === 'sheetname');
    const files = properties.filter((property) => val(property).toLowerCase() === 'sheetfile');
    if (names.length !== 1 || files.length !== 1)
      invalid('sheet blocks require one Sheetname and one Sheetfile.');
    const nameAt = child(names[0], 'at');
    const nameCoordinates = nameAt && geometry(nameAt, 3);
    const nameEffects = child(names[0], 'effects');
    const nameJustify = nameEffects && child(nameEffects, 'justify');
    const nameAlignment = nameJustify?.find((item) => item === 'left' || item === 'right');
    const nodes = children(node, 'pin');
    if (nodes.length > maxSheetPins) invalid(`a sheet block supports up to ${maxSheetPins} pins.`);
    const pins = nodes.map((pin) => {
      const [px, py, angle] = geometry(child(pin, 'at'), 3);
      if (!angles.includes(angle)) invalid('sheet pins must use orthogonal directions.');
      const withinX = px >= x - 1e-5 && px <= x + width + 1e-5;
      const withinY = py >= y - 1e-5 && py <= y + height + 1e-5;
      if (
        !withinX ||
        !withinY ||
        ![px - x, px - x - width, py - y, py - y - height].some((d) => Math.abs(d) <= 1e-5)
      )
        invalid('sheet pins must meet a block edge.');
      return {
        id: uuid(pin),
        name: labelName(val(pin)),
        shape: shapeOf(val(pin, 2)),
        x: px,
        y: py,
        angle,
      };
    });
    if (new Set(pins.map(({ name }) => name)).size !== pins.length)
      invalid('sheet pin names must be distinct.');
    return {
      id,
      name: labelName(val(names[0], 2)),
      ...(nameCoordinates && { namePosition: { x: nameCoordinates[0], y: nameCoordinates[1] } }),
      ...(nameAlignment && { nameAlignment }),
      file: val(files[0], 2),
      x,
      y,
      width,
      height,
      pins,
    };
  });
  if (isOwnedCircuit(circuit)) {
    for (const block of blocks) {
      for (const pin of block.pins) Object.freeze(pin);
      Object.freeze(block.pins);
      if (block.namePosition) Object.freeze(block.namePosition);
      Object.freeze(block);
    }
    ownedBlocks.set(circuit, Object.freeze(blocks));
  }
  return blocks;
}

export function schematicSheetNamePosition(
  block: Pick<SheetBlock, 'x' | 'y' | 'width' | 'namePosition'>,
): Point {
  return block.namePosition ?? {
    x: block.x + block.width / 2,
    y: block.y - 2.1,
  };
}

export function nearestSchematicSheetEdge(
  bounds: Pick<SheetBlock, 'x' | 'y' | 'width' | 'height'>,
  point: Point,
  preferredAngle?: number,
) {
  const { x, y, width, height } = bounds;
  const alongX = Math.max(x, Math.min(x + width, point.x));
  const alongY = Math.max(y, Math.min(y + height, point.y));
  const edges = [
    { x, y: alongY, angle: 180 },
    { x: alongX, y, angle: 90 },
    { x: x + width, y: alongY, angle: 0 },
    { x: alongX, y: y + height, angle: 270 },
  ];
  const distance = (edge: Point) => Math.hypot(point.x - edge.x, point.y - edge.y);
  return edges.reduce((nearest, edge) => {
    const difference = distance(edge) - distance(nearest);
    return difference < -1e-8 || (Math.abs(difference) <= 1e-8 && edge.angle === preferredAngle)
      ? edge
      : nearest;
  });
}

export function schematicSheetPorts(circuit: Circuit): readonly SheetPin[] {
  const cached = ownedPorts.get(circuit);
  if (cached) return cached;
  const ports = children(circuit.original ?? [], 'hierarchical_label').map((node) => {
    const [x, y, angle] = geometry(child(node, 'at'), 3);
    if (!angles.includes(angle)) invalid('hierarchical ports must use orthogonal directions.');
    return {
      id: uuid(node),
      x,
      y,
      angle,
      name: labelName(val(node)),
      shape: shapeOf(val(child(node, 'shape'))),
    };
  });
  if (ports.length > maxSheetPorts)
    invalid(`a schematic supports up to ${maxSheetPorts} hierarchical labels.`);
  if (isOwnedCircuit(circuit)) {
    for (const port of ports) Object.freeze(port);
    ownedPorts.set(circuit, Object.freeze(ports));
  }
  return ports;
}

export function hasSchematicHierarchy(circuit: Circuit): boolean {
  return Boolean(
    child(circuit.original ?? [], 'sheet') || child(circuit.original ?? [], 'hierarchical_label'),
  );
}

export function schematicInterfaceAnchors(circuit: Circuit): SheetPin[] {
  return [
    ...schematicSheetBlocks(circuit).flatMap(({ pins }) => pins),
    ...schematicSheetPorts(circuit),
  ];
}

/** Parent-first native pages make subtree lookup independent of filenames. */
export function schematicBranch(
  pages: readonly SheetPage[],
  parentId: string,
  blockIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const branch = new Set<string>();
  for (const page of pages) {
    if (
      page.parentId &&
      (branch.has(page.parentId) ||
        (page.parentId === parentId && page.blockId && blockIds.has(page.blockId)))
    ) {
      branch.add(page.circuit.id);
    }
  }
  return branch;
}

export function schematicSheetCorners(blocks: readonly SheetBlock[]): Point[] {
  return blocks.flatMap(({ x, y, width, height }) => [
    { x, y },
    { x: x + width, y: y + height },
  ]);
}
