import { compileCapabilitySchema } from '../../../api/capability-schema';
import type { PowerCircuit } from './network';

export type PowerSource = {
  id: string;
  kind: 'voltage' | 'current';
  positive: string;
  negative: string;
  value: number;
} & (
  | { shape: 'dc' }
  | { shape: 'sine' | 'rectified'; frequency: number; offset: number; phase: number }
  | { shape: 'step'; final: number; atCycle: number }
);
export type LoadStep = { positive: string; negative: string; resistance: number; atCycle: number };
export type InitialValue = { signal: string; value: number };
export type PwmChannel = {
  gate: string;
  complement: string;
  drive: string;
  duty: number;
  phase: number;
  deadTime: number;
};
export type PowerBlock =
  | {
      id: string;
      kind: 'adc';
      input: string;
      low: number;
      high: number;
      bits: number;
      average: number;
      initial: number;
    }
  | {
      id: string;
      kind: 'pi';
      input: string;
      reference: string;
      target: number;
      kp: number;
      ki: number;
      low: number;
      high: number;
      initial: number;
      ramp: number;
    }
  | {
      id: string;
      kind: 'math';
      input: string;
      operation: 'gain' | 'abs' | 'add' | 'subtract' | 'multiply' | 'divide';
      other: string;
      gain: number;
      offset: number;
      low: number;
      high: number;
    }
  | { id: string; kind: 'sine'; value: number; frequency: number; phase: number; offset: number };
export type PowerConfig = {
  frequency: number;
  cycles: number;
  stepsPerCycle: number;
  sampleStep: number;
  windowCycles: number;
  onResistance: number;
  diodeDrop: number;
  sources: PowerSource[];
  pairs: { id: string; positive: string; negative: string }[];
  loads: LoadStep[];
  initial: InitialValue[];
  blocks: PowerBlock[];
  pwm: PwmChannel[];
  probes: string[];
};
const number = (minimum: number, maximum: number, integer = false) => ({
  type: integer ? 'integer' : 'number',
  minimum,
  maximum,
});
const scalar = number(-1e9, 1e9);
const level = number(-1e5, 1e5);
const frequency = number(0.01, 2e6);
const phase = { type: 'number', minimum: 0, exclusiveMaximum: 1 };
const timeIndex = number(1, 39999, true);
const signal = { type: 'string', minLength: 1, maxLength: 64 };
const optionalSignal = { type: 'string', maxLength: 64 };
const block = { type: 'string', pattern: '^B([1-9]|1[0-6])$' };
const row = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const list = (items: object, maxItems: number) => ({ type: 'array', maxItems, items });
const terminals = { positive: signal, negative: signal };
const src = {
  id: { type: 'string', pattern: '^S[1-8]$' },
  kind: { enum: ['voltage', 'current'] },
  ...terminals,
  value: level,
};
const bounds = { low: scalar, high: scalar };
export const powerProperties = {
  frequency: number(1, 2e6),
  cycles: number(1, 40000, true),
  stepsPerCycle: number(4, 512, true),
  sampleStep: number(1, 511, true),
  windowCycles: number(0, 40000, true),
  onResistance: number(1e-6, 100),
  diodeDrop: number(0, 20),
  sources: list(
    {
      oneOf: [
        row({ ...src, shape: { const: 'dc' } }),
        row({ ...src, shape: { enum: ['sine', 'rectified'] }, frequency, offset: level, phase }),
        row({ ...src, shape: { const: 'step' }, final: level, atCycle: timeIndex }),
      ],
    },
    8,
  ),
  pairs: list(row({ id: { type: 'string', pattern: '^V[1-8]$' }, ...terminals }), 8),
  loads: list(row({ ...terminals, resistance: number(1e-6, 1e9), atCycle: timeIndex }), 8),
  initial: list(row({ signal, value: level }), 32),
  blocks: list(
    {
      oneOf: [
        row({
          id: block,
          kind: { const: 'adc' },
          input: signal,
          ...bounds,
          bits: number(2, 24, true),
          average: number(1, 40000, true),
          initial: scalar,
        }),
        row({
          id: block,
          kind: { const: 'pi' },
          input: signal,
          reference: optionalSignal,
          target: scalar,
          kp: scalar,
          ki: scalar,
          ...bounds,
          initial: scalar,
          ramp: number(0, 40000, true),
        }),
        row({
          id: block,
          kind: { const: 'math' },
          input: signal,
          operation: { enum: ['gain', 'abs', 'add', 'subtract', 'multiply', 'divide'] },
          other: optionalSignal,
          gain: scalar,
          offset: scalar,
          ...bounds,
        }),
        row({
          id: block,
          kind: { const: 'sine' },
          value: scalar,
          frequency,
          offset: scalar,
          phase,
        }),
      ],
    },
    16,
  ),
  pwm: list(
    row({
      gate: signal,
      complement: optionalSignal,
      drive: optionalSignal,
      duty: number(0, 1),
      phase,
      deadTime: number(0, 0.5),
    }),
    8,
  ),
  probes: { ...list(signal, 16), uniqueItems: true },
};
const validate = compileCapabilitySchema(row(powerProperties));
export const numericForm = (value: unknown): value is PowerConfig => validate(value).valid;
export const powerUpdateSchema = {
  type: 'object',
  properties: powerProperties,
  additionalProperties: false,
  minProperties: 1,
};
export const displayVectorsSchema = { ...list(signal, 32), uniqueItems: true };
export function powerDefaults(circuit?: PowerCircuit): PowerConfig {
  return {
    frequency: 100000,
    cycles: 1000,
    stepsPerCycle: 32,
    sampleStep: 16,
    windowCycles: 0,
    onResistance: 0.001,
    diodeDrop: 0,
    sources: [],
    pairs: [],
    loads: [],
    initial: [],
    blocks: [],
    pwm:
      circuit?.gates.map(({ id }) => ({
        gate: id,
        complement: '',
        drive: '',
        duty: 0,
        phase: 0,
        deadTime: 0,
      })) ?? [],
    probes: circuit?.nodes.length ? ['v:' + circuit.nodes[0].id] : [],
  };
}
export function validatePowerConfig(value: unknown): PowerConfig {
  const { valid, error } = validate(value);
  if (!valid) throw new Error('Invalid Pulsim settings. ' + error);
  // Sort property names only. Array order defines the signal graph and output grid.
  const c: PowerConfig = JSON.parse(
    JSON.stringify(value, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, v[key]]),
          )
        : v,
    ),
  );
  if (c.cycles * c.stepsPerCycle > 200000) throw new Error('Use at most 200,000 time steps.');
  if (c.sampleStep >= c.stepsPerCycle)
    throw new Error('Choose a sample step inside the PWM period.');
  if (c.windowCycles > c.cycles) throw new Error('The measurement window exceeds the run.');
  if (!c.sources.length && !c.initial.length)
    throw new Error('Add a voltage or current source, or set an initial state.');
  if (!c.probes.length) throw new Error('Select at least one signal to record.');
  if ((c.cycles * c.stepsPerCycle + 1) * c.probes.length + c.blocks.length * c.cycles > 1000000)
    throw new Error('Reduce the number of probes or steps to record at most 1,000,000 values.');
  const distinct = (values: string[], name: string) => {
    if (new Set(values).size !== values.length) throw new Error('Duplicate ' + name + '.');
  };
  distinct(
    c.sources.map((s) => s.id),
    'source ID',
  );
  distinct(
    c.initial.map((s) => s.signal),
    'initial state',
  );
  distinct(
    c.blocks.map((b) => b.id),
    'control block ID',
  );
  distinct(
    c.pwm.flatMap((p) => (p.complement ? [p.gate, p.complement] : [p.gate])),
    'PWM assignment',
  );
  distinct(
    c.pairs.map((p) => p.id),
    'voltage pair ID',
  );
  if ([...c.sources, ...c.loads, ...c.pairs].some((p) => p.positive === p.negative))
    throw new Error('Choose two different terminals.');
  for (const s of [...c.sources, ...c.loads]) {
    if ('atCycle' in s && s.atCycle >= c.cycles)
      throw new Error('The step must occur before the run ends.');
    if ('frequency' in s && s.frequency * 4 > c.frequency * c.stepsPerCycle)
      throw new Error('Use at least four steps per source period.');
  }
  for (const b of c.blocks) {
    if ('low' in b && b.high <= b.low) throw new Error(b.id + ' needs increasing limits.');
    if ('initial' in b && (b.initial < b.low || b.initial > b.high))
      throw new Error(b.id + ' initial value is outside its limits.');
    if (b.kind === 'pi' && (b.ramp > c.cycles || (!b.kp && !b.ki)))
      throw new Error(b.id + ' needs a nonzero gain and a ramp within the run.');
    if (b.kind === 'math' && ['gain', 'abs'].includes(b.operation) !== !b.other)
      throw new Error('Check the operands on ' + b.id + '.');
    if (b.kind === 'sine' && b.frequency * 2 >= c.frequency)
      throw new Error('Control sine frequency must be below half the sample rate.');
  }
  for (const p of c.pwm) {
    if ((!p.complement && p.deadTime !== 0) || p.deadTime * c.frequency >= 0.5)
      throw new Error('Dead time requires a complementary pair and must be below half a period.');
  }
  return c;
}
