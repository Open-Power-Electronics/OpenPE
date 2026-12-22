'use client';
import { useState, type ReactNode } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import Select, { type SelectOption } from '@/components/Select';
import QuantityInput from '@/components/QuantityInput';
import { readQuantity } from '@/components/quantity-units';
import {
  analogSignals,
  initialSignals,
  recordSignals,
  type PowerCircuit,
  type PowerSignal,
  type PwmChannel,
} from '../domain/power';
import type { PowerForm } from './power-capabilities';

function Group({
  title,
  count,
  description,
  open = true,
  children,
}: {
  title: string;
  count?: number;
  description?: string;
  open?: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(open);
  return (
    <section className="pulsim-group" aria-label={title}>
      <button
        className="pulsim-disclosure"
        type="button"
        aria-expanded={shown}
        title={description}
        aria-description={description}
        onClick={() => setShown(!shown)}
      >
        <ChevronRight size={14} />
        {title}
        {count !== undefined && <span>{count}</span>}
      </button>
      <div hidden={!shown}>{children}</div>
    </section>
  );
}
const signalOptions = (signals: PowerSignal[]) =>
  signals.map((s) => ({ value: s.vector, label: s.label, description: s.vector }));
function freeId(prefix: 'S' | 'V' | 'B', list: { id: string }[], references: Set<string>) {
  const vectorPrefix = { S: 'source:', V: 'v:', B: '' }[prefix];
  for (let n = 1; n <= (prefix === 'B' ? 16 : 8); n++) {
    const id = prefix + n;
    if (!list.some((b) => b.id === id) && !references.has(vectorPrefix + id)) return id;
  }
  return '';
}
function replace<T>(items: T[], i: number, value: T) {
  return items.map((x, j) => (j === i ? value : x));
}
function without<T>(items: T[], i: number) {
  return items.filter((_, j) => j !== i);
}
const blankPwm = (gate: string): PwmChannel => ({
  gate,
  complement: '',
  drive: '',
  duty: 0,
  phase: 0,
  deadTime: 0,
});
type Num = number | string;
function PowerNumber({
  label,
  unit,
  value,
  disabled,
  scale,
  onChange,
}: {
  label: string;
  unit: string;
  value: Num;
  disabled: boolean;
  scale: boolean;
  onChange: (value: Num) => void;
}) {
  // Keep the decimal point and trailing zeros while typing an unscaled
  // gain or duty, even when the numeric form already contains its value.
  const [raw, setRaw] = useState<string>();
  const display = !unit && raw !== undefined && readQuantity(raw, '') === value ? raw : value;
  return (
    <label className="simulation-field">
      <span>{label}</span>
      <QuantityInput
        aria-label={label}
        unit={unit || undefined}
        value={display}
        maxLength={128}
        autoScale={scale}
        disabled={disabled}
        aria-invalid={typeof value === 'string'}
        onBlur={() => setRaw(undefined)}
        onValueChange={(text) => {
          if (!unit) setRaw(text);
          const n = readQuantity(text, unit);
          onChange(Number.isFinite(n) ? n : text);
        }}
      />
    </label>
  );
}
type Props = {
  componentRef?: string;
  circuit: PowerCircuit;
  form: PowerForm;
  disabled: boolean;
  update: (form: PowerForm) => void;
};
export default function PowerSettings({ componentRef, circuit, form, disabled, update }: Props) {
  const { sources, pairs, loads, initial, blocks, pwm, probes } = form;
  const change = (fields: Partial<PowerForm>) => update({ ...form, ...fields });
  const terminals = circuit.nodes.map((n) => ({ label: n.label, value: n.id, description: n.id }));
  const nodes = [...terminals, { label: 'Ground', value: '0' }];
  const gates = circuit.gates.map((g) => ({ label: g.label, value: g.id }));
  const analog = signalOptions(analogSignals(circuit, form));
  const branch = circuit.branches.find((b) => b.ref === componentRef);
  const gate = branch?.gate;
  const knownGate = (id: string) => gates.some((g) => g.value === id);
  const allMemory = initialSignals(circuit);
  const memory = allMemory.filter(
    (s) =>
      branch &&
      (s.vector === 'i:' + branch.ref ||
        s.vector === 'v:' + branch.a ||
        s.vector === 'v:' + branch.b),
  );
  const records = recordSignals(circuit, form);
  const available = records.filter((s) => !probes.includes(s.vector));
  // Reusing a deleted ID could silently reconnect a downstream controller.
  const references = new Set([...probes, ...pwm.map((p) => p.drive)]);
  for (const b of blocks) {
    if ('input' in b) references.add(b.input);
    if (b.kind === 'pi') references.add(b.reference);
    if (b.kind === 'math') references.add(b.other);
  }
  const sourceId = freeId('S', sources, references);
  const pairId = freeId('V', pairs, references);
  const blockId = freeId('B', blocks, references);
  const blockOptions = blocks.map((b) => ({
    label: b.id + ' · ' + b.kind.toUpperCase(),
    value: b.id,
  }));
  const remove = (label: string, action: () => void) => (
    <button
      type="button"
      className="tool-button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={action}
    >
      <X size={14} />
    </button>
  );
  const add = (name: string, action: () => void, blocked = false) => (
    <button type="button" className="pulsim-add" disabled={disabled || blocked} onClick={action}>
      <Plus size={14} />
      {name}
    </button>
  );
  function pick(
    label: string,
    value: string,
    choices: SelectOption[],
    onChange: (value: string) => void,
    blocked = false,
  ) {
    const missing = value && !choices.some((c) => c.value === value);
    return (
      <div className="simulation-field">
        <span>{label}</span>
        <Select
          label={label}
          value={value}
          disabled={disabled || blocked}
          options={
            missing
              ? [{ label: 'Unavailable · ' + value, value, disabled: true }, ...choices]
              : choices
          }
          onChange={onChange}
        />
      </div>
    );
  }
  function num(label: string, value: Num, onChange: (n: Num) => void, unit = '', scale = false) {
    return (
      <PowerNumber
        label={label}
        unit={unit}
        value={value}
        scale={scale}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  function pair(positive: string, negative: string, apply: (a: string, b: string) => void) {
    return (
      <>
        {pick('Positive', positive, nodes, (v) => apply(v, negative))}
        {pick('Negative', negative, nodes, (v) => apply(positive, v))}
      </>
    );
  }
  function limits(
    b: { low: Num; high: Num },
    set: (v: { low: Num; high: Num }) => void,
    unit = '',
  ) {
    return (
      <>
        {num('Lower limit', b.low, (low) => set({ low, high: b.high }), unit)}
        {num('Upper limit', b.high, (high) => set({ low: b.low, high }), unit)}
      </>
    );
  }
  const half = Math.max(1, Math.floor(Number(form.cycles) / 2) || 1);
  function addBlock(kind: string) {
    const id = blockId,
      input = analog[0].value;
    const block: PowerForm['blocks'][number] =
      kind === 'adc'
        ? { id, kind, input, low: 0, high: 24, bits: 12, average: 1, initial: 0 }
        : kind === 'pi'
          ? {
              id,
              kind,
              input: blocks.at(-1)?.id ?? input,
              reference: '',
              target: 12,
              kp: 0.02,
              ki: 50,
              low: 0,
              high: 0.95,
              initial: 0,
              ramp: 0,
            }
          : kind === 'math'
            ? {
                id,
                kind,
                operation: 'gain',
                input: blocks.at(-1)?.id ?? input,
                other: '',
                gain: 1,
                offset: 0,
                low: 0,
                high: 1,
              }
            : { id, kind: 'sine', frequency: 50, value: 0.4, offset: 0.5, phase: 0 };
    change({ blocks: [...blocks, block] });
  }
  const outputs = (gate || (!componentRef && pwm.some((p) => !knownGate(p.gate)))) && (
    <Group
      title="PWM outputs"
      description="Duty is a fraction from 0 to 1. Switches on the same gate share these settings."
    >
      {pwm.map((p, i) => {
        if (gate ? gate !== p.gate && gate !== p.complement : knownGate(p.gate)) return null;
        const set = (v: PowerForm['pwm'][number]) => change({ pwm: replace(pwm, i, v) });
        const inUse = (value: string) =>
          pwm.some((q) => q.gate === value || q.complement === value);
        const idle = (value: string) =>
          pwm.some(
            (q) =>
              q.gate === value &&
              !q.drive &&
              !q.complement &&
              q.duty === 0 &&
              q.phase === 0 &&
              q.deadTime === 0,
          );
        const partners = gates.filter(
          (g) =>
            g.value !== p.gate && (g.value === p.complement || !inUse(g.value) || idle(g.value)),
        );
        const pairGate = (complement: string) => {
          if (complement === p.complement) return;
          const rows = replace(pwm, i, {
            ...p,
            complement,
            deadTime: complement ? p.deadTime : 0,
          }).filter((q) => q.gate !== complement);
          if (p.complement && gates.some((g) => g.value === p.complement))
            rows.push(blankPwm(p.complement));
          change({ pwm: rows });
        };
        return (
          <div key={p.gate} className="pulsim-section" role="group" aria-label={p.gate + ' output'}>
            <div className="pulsim-assignment">
              <strong>{p.gate}</strong>
              {remove('Remove ' + p.gate + ' output', () => change({ pwm: without(pwm, i) }))}
            </div>
            {!gate &&
              pick(
                'Driven gate',
                p.gate,
                gates.filter((g) => g.value === p.gate || !inUse(g.value)),
                (gate) => set({ ...p, gate }),
              )}
            {pick(
              'Drive',
              p.drive,
              [{ value: '', label: 'Fixed duty' }, ...blockOptions],
              (drive) => set({ ...p, drive }),
            )}
            {num(p.drive ? 'Initial duty' : 'Duty', p.duty, (duty) => set({ ...p, duty }))}
            {num('Carrier phase', p.phase, (phase) => set({ ...p, phase }), 'turn')}
            {(gates.length > 1 || p.complement) &&
              pick(
                'Complement',
                p.complement,
                [{ value: '', label: 'None' }, ...partners],
                pairGate,
              )}
            {p.complement &&
              num('Dead time', p.deadTime, (deadTime) => set({ ...p, deadTime }), 's', true)}
          </div>
        );
      })}
      {gates
        .filter(
          (g) =>
            g.value === gate && !pwm.some((p) => g.value === p.gate || g.value === p.complement),
        )
        .map((g) => (
          <div key={g.value}>
            {add(
              'Assign ' + g.value,
              () => change({ pwm: [...pwm, blankPwm(g.value)] }),
              pwm.length >= 8,
            )}
          </div>
        ))}
    </Group>
  );
  const initialState = (memory.length > 0 ||
    (!componentRef && initial.some((v) => !allMemory.some((s) => s.vector === v.signal)))) && (
    <Group
      title="Initial state"
      description="Initial voltage applies to the whole node. Unset values start at zero."
    >
      {initial.map(({ signal, value }, i) => {
        if (
          componentRef
            ? !memory.some((s) => s.vector === signal)
            : allMemory.some((s) => s.vector === signal)
        )
          return null;
        const def = memory.find((s) => s.vector === signal);
        return (
          <div key={signal} className="pulsim-section">
            <div className="pulsim-assignment">
              <strong>{def?.label ?? 'Unavailable · ' + signal}</strong>
              {remove('Remove initial ' + signal, () => change({ initial: without(initial, i) }))}
            </div>
            {num(
              'Initial value',
              value,
              (value) => change({ initial: replace(initial, i, { signal, value }) }),
              def?.unit,
            )}
          </div>
        );
      })}
      {componentRef && (
        <div className="pulsim-assignment">
          <Select
            label="Set initial value"
            value=""
            placeholder="Set initial value"
            disabled={
              disabled ||
              initial.length >= 32 ||
              !memory.some((s) => !initial.some((v) => v.signal === s.vector))
            }
            options={signalOptions(
              memory.filter((s) => !initial.some((v) => v.signal === s.vector)),
            )}
            onChange={(signal) => change({ initial: [...initial, { signal, value: 0 }] })}
          />
        </div>
      )}
    </Group>
  );
  if (componentRef)
    return (
      <>
        <div className="pulsim-assignment">
          <strong>{componentRef}</strong>
          <span>
            {branch ? branch.kind + ' · ' + branch.a + ' → ' + branch.b : 'Connection only'}
          </span>
        </div>
        {outputs}
        {initialState}
      </>
    );
  return (
    <>
      <Group
        title="Circuit"
        count={circuit.branches.length}
        open={false}
        description="Edit PWM and initial state in component Properties → Pulsim."
      >
        {nodes.map(({ value, label }) => (
          <div className="pulsim-assignment" key={value}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
        {circuit.branches.map((b) => (
          <div className="pulsim-assignment" key={b.ref}>
            <span>
              {b.ref} · {b.kind}
            </span>
            <span>
              {b.a} → {b.b}
            </span>
          </div>
        ))}
      </Group>
      <Group title="Sources" count={sources.length}>
        {sources.map((s, i) => {
          const set = (v: PowerForm['sources'][number]) =>
            change({ sources: replace(sources, i, v) });
          const unit = s.kind === 'voltage' ? 'V' : 'A';
          return (
            <div className="pulsim-section" role="group" aria-label={s.id + ' source'} key={s.id}>
              <div className="pulsim-assignment">
                <strong>{s.id}</strong>
                {remove('Remove ' + s.id, () => change({ sources: without(sources, i) }))}
              </div>
              {pick(
                'Source type',
                s.kind,
                [
                  { value: 'voltage', label: 'Voltage' },
                  { value: 'current', label: 'Current' },
                ],
                (kind) => set({ ...s, kind: kind as 'voltage' | 'current' }),
              )}
              {pair(s.positive, s.negative, (positive, negative) =>
                set({ ...s, positive, negative }),
              )}
              {pick(
                'Waveform',
                s.shape,
                [
                  { value: 'dc', label: 'DC' },
                  { value: 'step', label: 'Step' },
                  { value: 'sine', label: 'Sine' },
                  { value: 'rectified', label: 'Rectified sine' },
                ],
                (shape) => {
                  const { id, kind, positive, negative, value } = s;
                  const base = { id, kind, positive, negative, value };
                  set(
                    shape === 'dc'
                      ? { ...base, shape }
                      : shape === 'step'
                        ? { ...base, shape, atCycle: half, final: 0 }
                        : {
                            ...base,
                            shape: shape === 'sine' ? 'sine' : 'rectified',
                            frequency: 'frequency' in s ? s.frequency : 50,
                            offset: 'offset' in s ? s.offset : 0,
                            phase: 'phase' in s ? s.phase : 0,
                          },
                  );
                },
              )}
              {num(
                s.shape === 'step'
                  ? 'Initial value'
                  : s.shape === 'dc'
                    ? 'Value'
                    : 'Peak amplitude',
                s.value,
                (value) => set({ ...s, value }),
                unit,
              )}
              {'frequency' in s && (
                <>
                  {num('Offset', s.offset, (offset) => set({ ...s, offset }), unit)}
                  {num(
                    'Source frequency',
                    s.frequency,
                    (frequency) => set({ ...s, frequency }),
                    'Hz',
                    true,
                  )}
                  {num('Phase', s.phase, (phase) => set({ ...s, phase }), 'turn')}
                </>
              )}
              {s.shape === 'step' && (
                <>
                  {num('Final value', s.final, (final) => set({ ...s, final }), unit)}
                  {num('Step at cycle', s.atCycle, (atCycle) => set({ ...s, atCycle }))}
                </>
              )}
            </div>
          );
        })}
        {add(
          'Add source',
          () =>
            change({
              sources: [
                ...sources,
                {
                  id: sourceId,
                  kind: 'voltage',
                  shape: 'dc',
                  positive: terminals[0].value,
                  negative: '0',
                  value: 24,
                },
              ],
            }),
          !sourceId,
        )}
      </Group>
      <Group title="Differential voltages" count={pairs.length} open={!!pairs.length}>
        {pairs.map((p, i) => (
          <div
            className="pulsim-section"
            role="group"
            aria-label={p.id + ' voltage pair'}
            key={p.id}
          >
            <div className="pulsim-assignment">
              <strong>{p.id}</strong>
              {remove('Remove ' + p.id, () => change({ pairs: without(pairs, i) }))}
            </div>
            {pair(p.positive, p.negative, (positive, negative) =>
              change({ pairs: replace(pairs, i, { ...p, positive, negative }) }),
            )}
          </div>
        ))}
        {add(
          'Add voltage pair',
          () =>
            change({
              pairs: [...pairs, { id: pairId, positive: nodes[0].value, negative: nodes[1].value }],
            }),
          !pairId,
        )}
      </Group>
      <Group
        title="Digital control"
        count={blocks.length}
        description="Blocks run in order at the selected sample step."
      >
        {blocks.map((b, i) => {
          const set = (v: PowerForm['blocks'][number]) => change({ blocks: replace(blocks, i, v) });
          const inputs = [...blockOptions.slice(0, i), ...analog];
          return (
            <div
              className="pulsim-section"
              key={b.id}
              role="group"
              aria-label={b.id + ' ' + b.kind}
            >
              <div className="pulsim-assignment">
                <strong>
                  {b.id} · {b.kind.toUpperCase()}
                </strong>
                {remove('Remove ' + b.id, () => change({ blocks: without(blocks, i) }))}
              </div>
              {'input' in b &&
                pick('Input', b.input, b.kind === 'adc' ? analog : inputs, (input) =>
                  set({ ...b, input }),
                )}
              {b.kind === 'adc' && (
                <>
                  {limits(b, (v) => set({ ...b, ...v }), b.input.startsWith('v:') ? 'V' : 'A')}
                  {num('Resolution', b.bits, (bits) => set({ ...b, bits }), 'bit')}
                  {num('Moving mean', b.average, (average) => set({ ...b, average }), 'samples')}
                  {num('Initial mean', b.initial, (initial) => set({ ...b, initial }))}
                </>
              )}
              {b.kind === 'pi' && (
                <>
                  {pick(
                    'Reference',
                    b.reference,
                    [{ value: '', label: 'Constant' }, ...inputs],
                    (reference) => set({ ...b, reference }),
                  )}
                  {num(b.reference ? 'Reference gain' : 'Setpoint', b.target, (target) =>
                    set({ ...b, target }),
                  )}
                  {num('Proportional gain', b.kp, (kp) => set({ ...b, kp }))}
                  {num('Integral gain', b.ki, (ki) => set({ ...b, ki }))}
                  {limits(b, (v) => set({ ...b, ...v }))}
                  {num('Integral preload', b.initial, (initial) => set({ ...b, initial }))}
                  {num('Reference ramp', b.ramp, (ramp) => set({ ...b, ramp }), 'cycles')}
                </>
              )}
              {b.kind === 'math' && (
                <>
                  {pick(
                    'Operation',
                    b.operation,
                    [
                      { value: 'gain', label: 'Pass input' },
                      { value: 'abs', label: 'Absolute value' },
                      { value: 'add', label: 'Add' },
                      { value: 'subtract', label: 'Subtract' },
                      { value: 'multiply', label: 'Multiply' },
                      { value: 'divide', label: 'Divide' },
                    ],
                    (op) =>
                      set({
                        ...b,
                        operation: op as typeof b.operation,
                        other: op === 'gain' || op === 'abs' ? '' : b.other || inputs[0].value,
                      }),
                  )}
                  {!['gain', 'abs'].includes(b.operation) &&
                    pick('Second input', b.other, inputs, (other) => set({ ...b, other }))}
                  {num('Result gain', b.gain, (gain) => set({ ...b, gain }))}
                  {num('Offset', b.offset, (offset) => set({ ...b, offset }))}
                  {limits(b, (v) => set({ ...b, ...v }))}
                </>
              )}
              {b.kind === 'sine' && (
                <>
                  {num('Peak amplitude', b.value, (value) => set({ ...b, value }))}
                  {num('Offset', b.offset, (offset) => set({ ...b, offset }))}
                  {num(
                    'Frequency',
                    b.frequency,
                    (frequency) => set({ ...b, frequency }),
                    'Hz',
                    true,
                  )}
                  {num('Phase', b.phase, (phase) => set({ ...b, phase }), 'turn')}
                </>
              )}
            </div>
          );
        })}
        <div className="pulsim-assignment">
          <Select
            label="Add control block"
            value=""
            placeholder="Add control block"
            disabled={disabled || !blockId}
            options={[
              { value: 'adc', label: 'ADC' },
              { value: 'pi', label: 'PI controller' },
              { value: 'math', label: 'Arithmetic' },
              { value: 'sine', label: 'Sine generator' },
            ]}
            onChange={addBlock}
          />
        </div>
      </Group>
      {outputs}
      <Group
        title="Recorded signals"
        count={probes.length}
        description="Control block outputs are recorded automatically."
      >
        {probes.map((key, i) => {
          const signal = records.find((s) => s.vector === key);
          return (
            <div className="pulsim-assignment" key={key}>
              <span title={key}>{signal?.label ?? 'Unavailable · ' + key}</span>
              {remove('Remove probe ' + key, () => change({ probes: without(probes, i) }))}
            </div>
          );
        })}
        <div className="pulsim-assignment">
          <Select
            label="Add probe"
            value=""
            placeholder="Add probe"
            disabled={disabled || probes.length >= 16 || !available.length}
            options={signalOptions(available)}
            onChange={(key) => change({ probes: [...probes, key] })}
          />
        </div>
      </Group>
      <Group title="Transient" description="Set Measure last to 0 for the final 20% of the run.">
        {num('Carrier frequency', form.frequency, (frequency) => change({ frequency }), 'Hz', true)}
        {num('Duration', form.cycles, (cycles) => change({ cycles }), 'cycles')}
        {num('Steps per cycle', form.stepsPerCycle, (stepsPerCycle) => change({ stepsPerCycle }))}
        {num('Sample step', form.sampleStep, (sampleStep) => change({ sampleStep }))}
        {num(
          'Measure last',
          form.windowCycles,
          (windowCycles) => change({ windowCycles }),
          'cycles',
        )}
        {num(
          'On resistance',
          form.onResistance,
          (onResistance) => change({ onResistance }),
          'Ω',
          true,
        )}
        {num('Diode drop', form.diodeDrop, (diodeDrop) => change({ diodeDrop }), 'V')}
      </Group>
      <Group title="Load steps" count={loads.length} open={false}>
        {loads.map((l, i) => {
          const set = (v: PowerForm['loads'][number]) => change({ loads: replace(loads, i, v) });
          return (
            <div className="pulsim-section" key={i}>
              <div className="pulsim-assignment">
                <strong>Load {i + 1}</strong>
                {remove('Remove load ' + (i + 1), () => change({ loads: without(loads, i) }))}
              </div>
              {pair(l.positive, l.negative, (positive, negative) =>
                set({ ...l, positive, negative }),
              )}
              {num(
                'Resistance',
                l.resistance,
                (resistance) => set({ ...l, resistance }),
                'Ω',
                true,
              )}
              {num('Connect at cycle', l.atCycle, (atCycle) => set({ ...l, atCycle }))}
            </div>
          );
        })}
        {add(
          'Add load step',
          () =>
            change({
              loads: [
                ...loads,
                { positive: terminals[0].value, negative: '0', resistance: 10, atCycle: half },
              ],
            }),
          loads.length >= 8,
        )}
      </Group>
      {initialState}
    </>
  );
}
