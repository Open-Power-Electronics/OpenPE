import { compileCapabilitySchema } from '../api/capability-schema';

type Vector = { x: number; y: number; z: number };

/** Footprint-local STEP axes in millimetres. Position is the solid's centre. */
export type ComponentStepBody = {
  kind: 'box' | 'cylinder';
  position: Vector;
  size: Vector;
  rotation: number;
  rotationX?: number;
  rotationY?: number;
  /** Diameter of a concentric through-hole along the cylinder's local Z axis. */
  bore?: number;
};

export const componentStepBodyLimit = 64;
export const componentStepNamePattern = '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}(?![\\s\\S])';

const vector = (minimum: number, maximum: number, description: string) => {
  const coordinate = { type: 'number', minimum, maximum };
  return {
    type: 'object',
    description,
    properties: { x: coordinate, y: coordinate, z: coordinate },
    required: ['x', 'y', 'z'],
    additionalProperties: false,
  };
};

const angle = (axis: string) => ({
  type: 'number',
  minimum: -360,
  maximum: 360,
  description: `Degrees about ${axis}. Apply Z, then Y, then X before translating.`,
});

export const componentStepBodiesSchema = {
  type: 'array',
  minItems: 1,
  maxItems: componentStepBodyLimit,
  description: 'Independent solids in footprint-local STEP coordinates, in millimetres.',
  items: {
    type: 'object',
    properties: {
      kind: { enum: ['box', 'cylinder'] },
      position: vector(-1000, 1000, 'Centre. +X right, +Y up, +Z above the mounting plane.'),
      size: vector(0.01, 1000, 'Full extents. For cylinders X and Y must equal the diameter.'),
      rotation: angle('Z'),
      rotationX: angle('X'),
      rotationY: angle('Y'),
      bore: {
        type: 'number',
        minimum: 0.01,
        maximum: 999.98,
        description:
          'Cylinder only. Concentric local Z through-hole diameter in mm. Leave at least 0.01 mm of radial wall.',
      },
    },
    not: { required: ['bore'], properties: { kind: { const: 'box' } } },
    required: ['kind', 'position', 'size', 'rotation'],
    additionalProperties: false,
  },
};

const check = compileCapabilitySchema(componentStepBodiesSchema);

export function validateComponentStepBodies(value: unknown): ComponentStepBody[] {
  const result = check(value);
  if (!result.valid) throw new Error(`Invalid component STEP bodies: ${result.error}`);
  const bodies = value as ComponentStepBody[];
  for (const [index, body] of bodies.entries()) {
    if (body.kind === 'cylinder' && body.size.x !== body.size.y)
      throw new Error(`Cylinder ${index + 1} must have equal X and Y diameters.`);
    if (body.bore !== undefined && body.size.x - body.bore < 0.02 - Number.EPSILON * body.size.x)
      throw new Error(
        `Cylinder ${index + 1} needs at least 0.01 mm of radial wall around its bore.`,
      );
  }
  return structuredClone(bodies);
}
