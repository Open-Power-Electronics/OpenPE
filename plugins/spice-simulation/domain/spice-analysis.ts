import { compileCapabilitySchema } from '../../../api/capability-schema';
import type { ProbeTarget, SpiceDeck, SpiceMeasurement, SpiceMeasurementInput } from './spice';

export type SpiceMeasurementBatchInput = { points: SpiceMeasurementInput[] };
export type SpiceMeasurementBatch = { measurements: SpiceMeasurement[]; cached: boolean };
export type SpiceSettleInput = {
  target: ProbeTarget;
  startTime: number;
  period: number;
  cycles: number;
  meanTolerance: number;
  rippleLimit: number;
};
export type SpiceSettlingResult = {
  settled: boolean;
  stoppedEarly: boolean;
  cycles: number;
  start?: number;
  end?: number;
  mean?: number;
  min?: number;
  max?: number;
  ripple?: number;
  meanDrift?: number;
  label: string;
  unit: 'V' | 'A';
  version: string;
};
export type SpiceCheckpointInput = { time: number; probes: ProbeTarget[] };
export type SpiceCheckpoint = {
  id: string;
  time: number;
  stop: number;
  probes: ProbeTarget[];
  version: string;
  traces: { vector: string; label: string; unit: 'V' | 'A' }[];
};
export type SpiceResumeInput = SpiceMeasurementBatchInput & { id: string };
export type SpiceResumeResult = SpiceMeasurementBatch & {
  resumedFrom: number;
  simulatedThrough: number;
};
export type SpiceAnalysisInputs = {
  measure: SpiceMeasurementInput;
  'measure-batch': SpiceMeasurementBatchInput;
  settle: SpiceSettleInput;
  checkpoint: SpiceCheckpointInput;
  resume: SpiceResumeInput;
};
export type SpiceAnalysisResults = {
  measure: SpiceMeasurement;
  'measure-batch': SpiceMeasurementBatch;
  settle: SpiceSettlingResult;
  checkpoint: SpiceCheckpoint;
  resume: SpiceResumeResult;
};

export const spiceProbeTargetSchema = {
  type: 'object',
  required: ['kind', 'id'],
  properties: {
    kind: { enum: ['voltage', 'current'] },
    id: { type: 'string', minLength: 1, maxLength: 128 },
    pin: { type: 'number' },
  },
  additionalProperties: false,
};
const nonnegative = { type: 'number', minimum: 0 };
const point = {
  type: 'object',
  required: ['target', 'time'],
  properties: { target: spiceProbeTargetSchema, time: nonnegative },
  additionalProperties: false,
};
const boundedList = (items: object) => ({
  type: 'array',
  minItems: 1,
  maxItems: 16,
  uniqueItems: true,
  items,
});
const points = boundedList(point);
const closed = (properties: Record<string, object>) => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
  additionalProperties: false,
});
export const spiceAnalysisSchemas = {
  measure: point,
  'measure-batch': closed({ points }),
  settle: closed({
    target: spiceProbeTargetSchema,
    startTime: nonnegative,
    period: { type: 'number', exclusiveMinimum: 0 },
    cycles: { type: 'integer', minimum: 2, maximum: 64 },
    meanTolerance: nonnegative,
    rippleLimit: nonnegative,
  }),
  checkpoint: closed({
    time: { type: 'number', exclusiveMinimum: 0 },
    probes: boundedList(spiceProbeTargetSchema),
  }),
  resume: closed({ id: { type: 'string', pattern: '^[a-f0-9-]{36}$' }, points }),
};

const validateInputs = Object.fromEntries(
  Object.entries(spiceAnalysisSchemas).map(([name, schema]) => [
    name,
    compileCapabilitySchema(schema),
  ]),
);

export function validateSpiceAnalysisInput<K extends keyof SpiceAnalysisInputs>(
  operation: K,
  value: unknown,
): SpiceAnalysisInputs[K] {
  const validation = validateInputs[operation](value);
  if (!validation.valid) throw new Error(`Invalid SPICE analysis input. ${validation.error}`);
  return value as SpiceAnalysisInputs[K];
}

export function spiceCheckpointUnavailable(deck: SpiceDeck) {
  return !deck.netlist.startsWith('OpenPE ideal switching transient\n') ||
    deck.modelId ||
    deck.modelIds?.length ||
    deck.compatibility
    ? 'Checkpoints are available for the ideal switching Buck profile.'
    : '';
}
