import { compileCapabilitySchema } from '../api/capability-schema';
import {
  modelCadBooleanOperand,
  modelCadGeometryKey,
  modelCadObjectSchema,
  modelCadShape,
  validateModelCadObject,
  validateModelCadShape,
  type ModelCadObject,
  type ModelCadOperand,
  type ModelCadShape,
  type ModelCadVector,
} from './model-cad';

export type MachiningShape = (
  | { kind: 'box'; size: ModelCadVector }
  | { kind: 'cylinder'; diameterMm: number; heightMm: number; topDiameterMm?: number }
  | { kind: 'hexagon'; acrossFlatsMm: number; heightMm: number }
) &
  Pick<ModelCadShape, 'edgeTreatment'>;
export type MachiningCut = {
  shape: MachiningShape;
  center: ModelCadVector;
  rotation: ModelCadVector;
};
export type MachiningPart = Pick<
  ModelCadObject,
  'id' | 'name' | 'material' | 'opacity' | 'color' | 'rotation' | 'footprintId'
> & {
  origin: ModelCadVector;
  stock: Omit<MachiningCut, 'rotation'>;
  cuts: MachiningCut[];
};

const record = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});
const fields = modelCadObjectSchema.properties;
const dimension = { type: 'number', minimum: 0.5, maximum: 1000 };
const edgeTreatment = fields.edgeTreatment;
const shape = {
  oneOf: [
    record({ kind: { const: 'box' }, size: fields.size, edgeTreatment }, ['edgeTreatment']),
    record(
      {
        kind: { const: 'cylinder' },
        diameterMm: dimension,
        heightMm: dimension,
        topDiameterMm: dimension,
        edgeTreatment,
      },
      ['topDiameterMm', 'edgeTreatment'],
    ),
    record(
      { kind: { const: 'hexagon' }, acrossFlatsMm: dimension, heightMm: dimension, edgeTreatment },
      ['edgeTreatment'],
    ),
  ],
};
const blank = { shape, center: fields.position };
export const machiningPartSchema = record(
  {
    id: fields.id,
    footprintId: fields.footprintId,
    name: fields.name,
    material: fields.material,
    opacity: fields.opacity,
    color: fields.color,
    origin: fields.position,
    rotation: fields.rotation,
    stock: record(blank),
    cuts: { type: 'array', maxItems: 31, items: record({ ...blank, rotation: fields.rotation }) },
  },
  ['color', 'footprintId'],
);
const check = compileCapabilitySchema(machiningPartSchema);
const zero = () => ({ x: 0, y: 0, z: 0 });
const add = (a: ModelCadVector, b: ModelCadVector) => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});
const unrotated = (v: ModelCadVector) => !v.x && !v.y && !v.z;

export function machiningShape(input: MachiningShape): ModelCadShape {
  const edge = input.edgeTreatment ? { edgeTreatment: input.edgeTreatment } : {};
  if (input.kind === 'box') return { kind: 'box', size: input.size, ...edge };
  if (input.kind === 'cylinder')
    return {
      kind: 'cylinder',
      size: { x: input.diameterMm, y: input.diameterMm, z: input.heightMm },
      ...(input.topDiameterMm === undefined ? {} : { topDiameterMm: input.topDiameterMm }),
      ...edge,
    };
  const r = input.acrossFlatsMm / Math.sqrt(3),
    h = input.acrossFlatsMm / 2;
  return {
    kind: 'extrusion',
    size: { x: 2 * r, y: 2 * h, z: input.heightMm },
    profile: {
      kind: 'polygon',
      points: [
        { x: r, y: 0 },
        { x: r / 2, y: h },
        { x: -r / 2, y: h },
        { x: -r, y: 0 },
        { x: -r / 2, y: -h },
        { x: r / 2, y: -h },
      ],
    },
    ...edge,
  };
}

// A - B - C = A - (B ∪ C). Group successive cutters in blocks of 1, 2,
// 4, 8 and 16. The stock and 31 cutters fit the native five-level limit.
function union(tools: ModelCadOperand[]): ModelCadOperand {
  if (tools.length === 1) return tools[0];
  const half = Math.ceil(tools.length / 2);
  return modelCadBooleanOperand(union(tools.slice(0, half)), union(tools.slice(half)), 'union');
}
export function machineModelCadSolid(input: unknown): ModelCadObject {
  const result = check(input);
  if (!result.valid) throw new Error('Invalid machining parameters: ' + result.error);
  const { stock, cuts, origin, rotation, id, name, material, opacity, color, footprintId } =
    input as MachiningPart;
  const place = (body: MachiningPart['stock'], angles: ModelCadVector): ModelCadOperand => ({
    shape: validateModelCadShape(machiningShape(body.shape)),
    position: body.center,
    rotation: angles,
  });
  const base = place(stock, zero());
  let part = base;
  const tools = cuts.map((cut) => place(cut, cut.rotation));
  for (let n = 1; n <= tools.length; n *= 2) {
    const tool = union(tools.slice(n - 1, 2 * n - 1));
    const position = {
      x: tool.position.x - stock.center.x,
      y: tool.position.y - stock.center.y,
      z: tool.position.z - stock.center.z,
    };
    // A cut cannot enlarge the fixed, unrotated stock. Keep its exact frame.
    part = {
      ...base,
      shape: {
        kind: 'boolean',
        size: base.shape.size,
        boolean: {
          operation: 'difference',
          operands: [
            { ...part, position: zero() },
            { ...tool, position },
          ],
        },
      },
    };
  }
  const position = add(origin, stock.center);
  for (const axis of ['x', 'y', 'z'] as const)
    if (origin[axis] && stock.center[axis]) position[axis] = Number(position[axis].toFixed(9));
  return validateModelCadObject({
    id,
    name,
    ...part.shape,
    position,
    rotation,
    material,
    opacity,
    ...(color === undefined ? {} : { color }),
    ...(footprintId && { footprintId }),
  });
}

function editableShape(shape: ModelCadShape): MachiningShape | null {
  const edge = shape.edgeTreatment ? { edgeTreatment: shape.edgeTreatment } : {};
  if (shape.kind === 'box') return { kind: 'box', size: shape.size, ...edge };
  if (shape.kind === 'cylinder')
    return {
      kind: 'cylinder',
      diameterMm: shape.size.x,
      heightMm: shape.size.z,
      ...(shape.topDiameterMm === undefined ? {} : { topDiameterMm: shape.topDiameterMm }),
      ...edge,
    };
  if (shape.kind !== 'extrusion') return null;
  const hex: MachiningShape = {
    kind: 'hexagon',
    acrossFlatsMm: shape.size.y,
    heightMm: shape.size.z,
    ...edge,
  };
  return JSON.stringify(modelCadShape(shape)) === JSON.stringify(modelCadShape(machiningShape(hex)))
    ? hex
    : null;
}

/** Recover only a centred primitive minus unions of primitives. The original
 * drawing datum is transient. Use the installed stock centre as the new datum. */
export function modelCadMachining(body: ModelCadObject): MachiningPart | null {
  const { id, name, material, color, opacity, position, rotation } = body;
  const cuts: MachiningCut[] = [];
  function collect(tool: ModelCadOperand, offset: ModelCadVector): boolean {
    const center = add(offset, tool.position);
    if (tool.shape.boolean)
      return (
        unrotated(tool.rotation) &&
        tool.shape.boolean.operation === 'union' &&
        tool.shape.boolean.operands.every((child) => collect(child, center))
      );
    const shape = editableShape(tool.shape);
    if (!shape) return false;
    cuts.push({ shape, center, rotation: tool.rotation });
    return true;
  }
  let base = modelCadShape(body);
  const groups: ModelCadOperand[] = [];
  while (base.boolean) {
    const [target, tool] = base.boolean.operands;
    if (
      base.boolean.operation !== 'difference' ||
      !unrotated(target.rotation) ||
      !unrotated(target.position)
    )
      return null;
    groups.push(tool);
    base = target.shape;
  }
  const shape = editableShape(base);
  if (!shape || !groups.reverse().every((tool) => collect(tool, zero()))) return null;
  const part = {
    id,
    name,
    material,
    opacity,
    ...(color === undefined ? {} : { color }),
    ...(body.footprintId && { footprintId: body.footprintId }),
    origin: position,
    rotation,
    stock: { shape, center: zero() },
    cuts,
  };
  if (!check(part).valid) return null;
  return structuredClone(part);
}

/** Recentring a saved recipe can change the last bits of intermediate
 * translations. Keep its exact native shape for placement/appearance edits. */
export function updateMachinedSolid(existing: ModelCadObject, input: unknown): ModelCadObject {
  const original = modelCadMachining(existing);
  if (!original) throw new Error('This solid cannot be edited as stock and cutters.');
  const next = machineModelCadSolid(input);
  if (next.id !== existing.id) throw new Error('The solid identity changed.');
  if (modelCadGeometryKey(next) !== modelCadGeometryKey(machineModelCadSolid(original)))
    return next;
  const result = structuredClone(existing);
  result.name = next.name;
  result.position = next.position;
  result.rotation = next.rotation;
  result.material = next.material;
  result.opacity = next.opacity;
  if (next.color === undefined) delete result.color;
  else result.color = next.color;
  if (next.footprintId === undefined) delete result.footprintId;
  else result.footprintId = next.footprintId;
  return result;
}
