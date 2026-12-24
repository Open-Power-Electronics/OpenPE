const object = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});
const number = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum });
const vector = (minimum: number, maximum: number) =>
  object({ x: number(minimum, maximum), y: number(minimum, maximum), z: number(minimum, maximum) });
const identity = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$',
};
export const modelCadProfileSchema = {
  oneOf: [
    object({ kind: { const: 'rectangle' } }),
    object({ kind: { const: 'circle' } }),
    object({
      kind: { const: 'polygon' },
      points: {
        type: 'array',
        minItems: 3,
        maxItems: 128,
        items: object({ x: number(-500, 500), y: number(-500, 500) }),
      },
    }),
  ],
};
const modelCadEdgeTreatmentSchema = object({
  kind: { enum: ['chamfer', 'fillet'] },
  distanceMm: number(0.01, 500),
  edges: {
    type: 'array',
    minItems: 1,
    maxItems: 448,
    uniqueItems: true,
    items: {
      type: 'string',
      maxLength: 32,
      pattern: '^(?:profile:(?:top|bottom):[0-9]{1,3}|side:[0-9]{1,3})$',
    },
  },
});
const finishSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 16,
  items: object({
    kind: { enum: ['chamfer', 'fillet'] },
    distanceMm: number(0.01, 500),
    edges: {
      type: 'array',
      minItems: 1,
      maxItems: 64,
      uniqueItems: true,
      items: object({
        min: vector(-500, 500),
        max: vector(-500, 500),
        lengthMm: number(0.000001, 10000),
      }),
    },
  }),
};
// Component STEP drawings share the existing profile and Boolean vocabulary.
// Keep Assembly-only primitives and edge finishes out of nested package cuts too.
type Drawing = 'assembly' | 'component';
function booleanSchema(depth: number, drawing: Drawing) {
  return object({
    operation: { enum: ['union', 'difference', 'intersection'] },
    operands: {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: object({
        shape: shapeSchema(depth + 1, drawing),
        position: vector(-100000, 100000),
        rotation: vector(-360, 360),
      }),
    },
  });
}
function shapeSchema(depth: number, drawing: Drawing): Record<string, unknown> {
  const assembly = drawing === 'assembly';
  const common = {
    size: vector(0.5, 1000),
    edgeTreatment: modelCadEdgeTreatmentSchema,
    ...(assembly && { finishes: finishSchema }),
  };
  const optional = ['edgeTreatment', 'finishes'];
  const alternatives: Record<string, unknown>[] = [
    object(
      {
        kind: { enum: assembly ? ['box', 'cylinder', 'sphere', 'cone'] : ['box', 'cylinder'] },
        ...common,
        topDiameterMm: number(0.5, 1000),
      },
      [...optional, 'topDiameterMm'],
    ),
    object({ kind: { const: 'extrusion' }, ...common, profile: modelCadProfileSchema }, optional),
  ];
  if (depth <= 4)
    alternatives.push(
      object(
        { kind: { const: 'boolean' }, ...common, boolean: booleanSchema(depth, drawing) },
        optional,
      ),
    );
  return { oneOf: alternatives };
}
export const modelCadShapeSchema = shapeSchema(0, 'assembly');
export const componentStepBooleanSchema = booleanSchema(0, 'component');
export const panelLabelLimit = 64;
export const modelCadObjectSchema = object(
  {
    id: identity,
    footprintId: identity,
    name: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[^\\x00-\\x1f\\x7f]+$' },
    kind: { enum: ['box', 'cylinder', 'sphere', 'cone', 'extrusion', 'boolean'] },
    position: vector(-100000, 100000),
    rotation: vector(-360, 360),
    size: vector(0.5, 1000),
    topDiameterMm: number(0.5, 1000),
    material: { enum: ['aluminium', 'pmma', 'plastic'] },
    opacity: number(0.05, 1),
    color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', minLength: 7, maxLength: 7 },
    labels: {
      type: 'array',
      minItems: 1,
      maxItems: panelLabelLimit,
      items: object({
        text: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[^\\x00-\\x1f\\x7f]+$' },
        x: number(-500, 500),
        y: number(-500, 500),
        heightMm: number(0.5, 20),
        rotation: { enum: [0, 90, 180, 270] },
      }),
    },
    profile: modelCadProfileSchema,
    edgeTreatment: modelCadEdgeTreatmentSchema,
    finishes: finishSchema,
    boolean: booleanSchema(0, 'assembly'),
  },
  [
    'profile',
    'edgeTreatment',
    'finishes',
    'boolean',
    'color',
    'topDiameterMm',
    'footprintId',
    'labels',
  ],
);
export const modelCadSchema = object({
  version: { const: 1 },
  objects: { type: 'array', maxItems: 64, items: modelCadObjectSchema },
});
