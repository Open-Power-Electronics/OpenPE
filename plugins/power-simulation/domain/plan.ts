import type { PowerCircuit } from './network';
import { type PowerConfig } from './settings';

export type PowerSignal = { vector: string; label: string; unit: 'V' | 'A' | '%' | '' };
type SignalBindings = {
  sources: { id: string }[];
  pwm: { gate: string }[];
  pairs: PowerConfig['pairs'];
};
export function analogSignals(
  circuit: PowerCircuit,
  c: Pick<SignalBindings, 'sources' | 'pairs'>,
): PowerSignal[] {
  const nodes = circuit.nodes.map(({ id, label }) => ({
    vector: 'v:' + id,
    label: 'V(' + label + ')',
    unit: 'V' as const,
  }));
  const currents = circuit.branches
    .filter((b) => b.kind === 'L' || b.kind === 'R')
    .map((b) => ({ vector: 'i:' + b.ref, label: 'I(' + b.ref + ')', unit: 'A' as const }));
  const sources = c.sources.map((s) => ({
    vector: 'source:' + s.id,
    label: 'I(' + s.id + ') · delivered',
    unit: 'A' as const,
  }));
  const label = (id: string) =>
    id === '0' ? '0' : (circuit.nodes.find((n) => n.id === id)?.label ?? id);
  const pairs = c.pairs.map((p) => ({
    vector: 'v:' + p.id,
    label: 'V(' + label(p.positive) + ' − ' + label(p.negative) + ') · ' + p.id,
    unit: 'V' as const,
  }));
  return [...nodes, ...currents, ...sources, ...pairs];
}
export function recordSignals(circuit: PowerCircuit, c: SignalBindings): PowerSignal[] {
  return [
    ...analogSignals(circuit, c),
    ...c.pwm.map(({ gate }) => ({
      vector: 'duty:' + gate,
      label: 'PWM duty · ' + gate,
      unit: '%' as const,
    })),
    ...circuit.gates.map(({ id }) => ({
      vector: 'gate:' + id,
      label: 'Gate · ' + id,
      unit: '%' as const,
    })),
  ];
}
export function blockSignals(circuit: PowerCircuit, c: PowerConfig): PowerSignal[] {
  const signals = analogSignals(circuit, c);
  return c.blocks.map((b) => ({
    vector: b.id,
    label: b.id + ' · ' + b.kind.toUpperCase(),
    unit: b.kind === 'adc' ? (signals.find((s) => s.vector === b.input)?.unit ?? '') : '',
  }));
}
export function initialSignals(circuit: PowerCircuit): PowerSignal[] {
  const capacitors = circuit.branches.filter((b) => b.kind === 'C');
  return analogSignals(circuit, { sources: [], pairs: [] }).filter((s) =>
    s.vector.startsWith('v:')
      ? capacitors.some((b) => [b.a, b.b].includes(s.vector.slice(2)))
      : circuit.branches.some((b) => b.kind === 'L' && s.vector === 'i:' + b.ref),
  );
}

export type PowerPlan = { input: number[]; traces: PowerSignal[] };
// All indices and stamps are derived locally. HTTP clients can bind controls
// to this circuit, never submit nodes, branches or solver instructions.
export function compilePowerPlan(circuit: PowerCircuit, c: PowerConfig): PowerPlan {
  const { nodes, branches, gates } = circuit;
  const analog = analogSignals(circuit, c);
  const records = recordSignals(circuit, c);
  const outputs = blockSignals(circuit, c);
  const input: number[] = [];
  const add = (...values: number[]) => {
    input.push(...values);
  };
  const node = (key: string) => {
    if (key === '0') return -1;
    const i = nodes.findIndex((n) => n.id === key);
    if (i < 0) throw new Error('Select an existing circuit node instead of ' + key + '.');
    return i;
  };
  const gate = (key: string) => {
    const i = gates.findIndex((n) => n.id === key);
    if (i < 0) throw new Error('Select an existing gate instead of ' + key + '.');
    return i;
  };
  const signal = (key: string, choices: PowerSignal[]) => {
    const i = choices.findIndex((s) => s.vector === key);
    if (i < 0)
      throw new Error('Select an available signal instead of ' + (key || 'an empty input') + '.');
    return i;
  };
  const switched = branches.filter((b) => b.kind === 'D' || b.kind === 'S').length + c.loads.length;
  if (switched > 12) throw new Error('Use up to 12 switches, diodes and load steps in total.');
  const states =
    nodes.length +
    branches.filter((b) => b.kind === 'L').length +
    c.sources.filter((s) => s.kind === 'voltage').length;
  if (states > 48 || states * (c.cycles * c.stepsPerCycle + 1) > 8000000)
    throw new Error('Reduce the state count or number of steps for this circuit.');
  const assigned = c.pwm.flatMap((p) => (p.complement ? [p.gate, p.complement] : [p.gate]));
  for (const g of gates)
    if (!assigned.includes(g.id)) throw new Error('Assign a PWM channel to ' + g.id + '.');
  const links = new Map<string, string>();
  function parent(key: string): string {
    return links.has(key) ? parent(links.get(key)!) : key;
  }
  function connect(a: string, b: string, ideal = false) {
    const from = parent(a),
      to = parent(b);
    if (from !== to) links.set(from, to);
    else if (ideal) throw new Error('Remove the loop of ideal voltage sources.');
  }
  for (const s of c.sources) {
    node(s.positive);
    node(s.negative);
    if (s.kind === 'voltage') connect(s.positive, s.negative, true);
  }
  for (const b of branches) connect(b.a, b.b);
  for (const n of nodes)
    if (parent(n.id) !== parent('0')) throw new Error(n.label + ' has no path to ground.');
  add(
    c.frequency,
    c.cycles,
    c.stepsPerCycle,
    c.sampleStep,
    c.onResistance,
    c.diodeDrop,
    nodes.length,
    branches.length,
    gates.length,
    c.sources.length,
    c.pairs.length,
    c.loads.length,
    c.initial.length,
    c.blocks.length,
    c.pwm.length,
    c.probes.length,
  );
  for (const b of branches)
    add(
      ['R', 'L', 'C', 'D', 'S'].indexOf(b.kind),
      node(b.a),
      node(b.b),
      b.value,
      b.gate ? gate(b.gate) : -1,
    );
  for (const s of c.sources) {
    add(
      s.kind === 'voltage' ? 0 : 1,
      node(s.positive),
      node(s.negative),
      ['dc', 'sine', 'rectified', 'step'].indexOf(s.shape),
      s.value,
    );
    if ('frequency' in s) add(s.frequency, s.offset, s.phase);
    if (s.shape === 'step') add(s.atCycle, s.final);
  }
  for (const pair of c.pairs) add(node(pair.positive), node(pair.negative));
  for (const load of c.loads)
    add(node(load.positive), node(load.negative), load.resistance, load.atCycle);
  for (const state of c.initial) {
    signal(state.signal, initialSignals(circuit));
    add(signal(state.signal, analog), state.value);
  }
  c.blocks.forEach((b, index) => {
    const available = [...analog, ...outputs.slice(0, index)];
    if (b.kind === 'adc')
      add(0, signal(b.input, analog), b.low, b.high, b.bits, b.average, b.initial);
    if (b.kind === 'pi')
      add(
        1,
        signal(b.input, available),
        b.reference ? signal(b.reference, available) : -1,
        b.target,
        b.kp,
        b.ki,
        b.low,
        b.high,
        b.initial,
        b.ramp,
      );
    if (b.kind === 'math')
      add(
        2,
        signal(b.input, available),
        ['gain', 'abs', 'add', 'subtract', 'multiply', 'divide'].indexOf(b.operation),
        b.other ? signal(b.other, available) : -1,
        b.gain,
        b.offset,
        b.low,
        b.high,
      );
    if (b.kind === 'sine') add(3, b.value, b.frequency, b.offset, b.phase);
  });
  for (const p of c.pwm) {
    const driver = p.drive ? signal(p.drive, outputs) : -1;
    if (driver >= 0) {
      const b = c.blocks[driver];
      const min = b.kind === 'sine' ? b.offset - Math.abs(b.value) : b.low;
      const max = b.kind === 'sine' ? b.offset + Math.abs(b.value) : b.high;
      if (min < 0 || max > 1)
        throw new Error(b.id + ' must have limits within 0 to 1 to drive PWM.');
    }
    add(gate(p.gate), p.complement ? gate(p.complement) : -1, driver, p.duty, p.phase, p.deadTime);
  }
  const traces = c.probes.map((key) => {
    const k = signal(key, records);
    add(k);
    return records[k];
  });
  if (!input.every(Number.isFinite)) throw new Error('Invalid Pulsim inputs.');
  return { input, traces: [...traces, ...outputs] };
}
