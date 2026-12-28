import { modelCadObjectSchema, componentStepBooleanSchema } from './cad/schema';
import { compileCapabilitySchema } from '../../api/capability-schema';
import { exceedsUtf8ByteLimit } from '../../api/utf8-byte-limit';
import {
  modelCadRequiresPreparation,
  validateModelCadShape,
  type ModelCadShape,
  type ModelCadVector,
} from './cad/geometry';

/** Footprint-local STEP axes in millimetres. Position is the solid's centre. */
export type ComponentStepBody = ModelCadShape & {
  position: ModelCadVector;
  rotation: number;
  rotationX?: number;
  rotationY?: number;
  /** Diameter of a concentric through-hole along the cylinder's local Z axis. */
  bore?: number;
};

export const componentStepBodyLimit = 64;
export const componentStepRequestBytes = 32 * 1024;
export const componentStepNamePattern = '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}(?![\\s\\S])';

/** Size the exact desktop payload, including the optional STEP file stem. */
export function componentStepRequest(bodies: readonly ComponentStepBody[], name?: string) {
  const json = JSON.stringify({ bodies, name });
  if (exceedsUtf8ByteLimit(json, componentStepRequestBytes))
    return {
      error: 'Drawing exceeds the 32 KiB STEP request limit. Reduce copies or simplify profiles.',
    };
  return { json };
}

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
      kind: { enum: ['box', 'cylinder', 'extrusion', 'boolean'] },
      profile: modelCadObjectSchema.properties.profile,
      topDiameterMm: modelCadObjectSchema.properties.topDiameterMm,
      edgeTreatment: modelCadObjectSchema.properties.edgeTreatment,
      boolean: componentStepBooleanSchema,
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
    not: { required: ['bore'], properties: { kind: { enum: ['box', 'extrusion', 'boolean'] } } },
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
    // Keep fine package leads and tubes on their own bounded primitive path.
    // An auxiliary profile or operand on a primitive must also be rejected.
    if (modelCadRequiresPreparation(body) || body.profile || body.boolean) {
      if (body.bore !== undefined) throw new Error('Use a sketch cut for a bore on a CAD feature.');
      const { position, rotation, rotationX, rotationY, ...shape } = body;
      validateModelCadShape(shape);
    }
    if (body.kind === 'cylinder' && body.size.x !== body.size.y)
      throw new Error(`Cylinder ${index + 1} must have equal X and Y diameters.`);
    if (body.bore !== undefined && body.size.x - body.bore < 0.02 - Number.EPSILON * body.size.x)
      throw new Error(
        `Cylinder ${index + 1} needs at least 0.01 mm of radial wall around its bore.`,
      );
  }
  return structuredClone(bodies);
}
