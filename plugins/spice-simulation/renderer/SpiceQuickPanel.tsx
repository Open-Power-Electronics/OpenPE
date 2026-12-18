'use client';

import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ChevronRight, Minus, Plus } from 'lucide-react';
import QuantityInput from '../../../components/QuantityInput';
import Select, { type SelectOption } from '../../../components/Select';
import { readQuantity } from '../../../components/quantity-units';
import { isCommandModifier } from '../../../lib/command-modifier';
import type { ProbeTarget, SpiceTrace } from '../domain/spice';
import type {
  SpiceCheckpoint,
  SpiceMeasurementBatch,
  SpiceSettlingResult,
} from '../domain/spice-analysis';
import styles from './SpiceQuickPanel.module.css';

type Probe = SelectOption & { target: ProbeTarget; unit: SpiceTrace['unit'] };
type ProbeRow = { id: number; vector: string; time: string };

const rowLimit = 16;
const modes = [
  { value: 'measure', label: 'Measure at times' },
  { value: 'settle', label: 'Check steady state' },
  { value: 'checkpoint', label: 'Checkpoint and resume' },
];

const initialRow = (time = '') => [{ id: 0, vector: '', time }];
const formatted = (value: number) => String(Number(value.toPrecision(8)));

function timeText(seconds: number) {
  for (const [factor, unit] of [
    [1, 's'],
    [1e-3, 'ms'],
    [1e-6, 'µs'],
    [1e-9, 'ns'],
  ] as const)
    if (seconds >= factor) return `${formatted(seconds / factor)} ${unit}`;
  return `${formatted(seconds)} s`;
}

function finiteQuantity(draft: string, unit: string, label: string) {
  const parsed = readQuantity(draft, unit);
  if (!Number.isFinite(parsed)) throw new Error(`Enter a valid ${label}.`);
  return parsed;
}

function probeFor(vector: string, probes: readonly Probe[]) {
  const probe = probes.find((entry) => entry.value === vector) ?? probes[0];
  if (!probe) throw new Error('Choose a supported SPICE probe.');
  return probe;
}

function sameTarget(left: ProbeTarget, right: ProbeTarget) {
  return left.kind === right.kind && left.id === right.id && left.pin === right.pin;
}

function QuantityField({
  label,
  value,
  unit,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  unit?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <QuantityInput
        aria-label={label}
        type="text"
        inputMode={unit ? 'decimal' : 'numeric'}
        unit={unit}
        autoScale={!!unit}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
      />
    </label>
  );
}

function ProbeRows({
  rows,
  setRows,
  probes,
  disabled,
  duration,
  includeTime,
}: {
  rows: ProbeRow[];
  setRows: Dispatch<SetStateAction<ProbeRow[]>>;
  probes: Probe[];
  disabled: boolean;
  duration: number;
  includeTime: boolean;
}) {
  function update(id: number, patch: Partial<Pick<ProbeRow, 'time' | 'vector'>>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }
  function add() {
    setRows((current) => {
      if (current.length >= rowLimit) return current;
      const selected = new Set(current.map((row) => row.vector || probes[0]?.value));
      const next = probes.find((probe) => !selected.has(probe.value));
      const last = current.at(-1)!;
      return [
        ...current,
        {
          id: Math.max(...current.map((row) => row.id)) + 1,
          vector: next?.value ?? last.vector,
          time: last.time || String(duration),
        },
      ];
    });
  }
  return (
    <div className={styles.rows}>
      {rows.map((row, index) => (
        <div className={styles.probeRow} key={row.id}>
          <div className={styles.probeFields}>
            <Select
              label={`Probe ${index + 1}`}
              value={
                probes.find(({ value }) => value === row.vector)?.value ?? probes[0]?.value ?? ''
              }
              options={probes}
              placeholder="Choose a probe"
              popupMatchWidth="content"
              disabled={disabled || !probes.length}
              onChange={(vector) => update(row.id, { vector })}
            />
            {includeTime && (
              <QuantityInput
                type="text"
                aria-label={`Time ${index + 1}`}
                placeholder="Time"
                unit="s"
                autoScale
                value={row.time}
                disabled={disabled}
                onValueChange={(time) => update(row.id, { time })}
              />
            )}
          </div>
          <button
            type="button"
            className="tool-button"
            aria-label={`Remove ${includeTime ? 'measurement' : 'probe'} ${index + 1}`}
            title={includeTime ? 'Remove measurement' : 'Remove probe'}
            disabled={disabled || rows.length < 2}
            onClick={() => setRows((current) => current.filter(({ id }) => id !== row.id))}
          >
            <Minus size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="dialog-button quiet"
        disabled={disabled || !probes.length || rows.length >= rowLimit}
        onClick={add}
      >
        <Plus size={14} aria-hidden="true" />
        {includeTime ? 'Add measurement' : 'Add probe'}
      </button>
    </div>
  );
}

function MeasurementTable({ result }: { result: SpiceMeasurementBatch }) {
  return (
    <div className={styles.result} aria-live="polite">
      {result.cached && (
        <p className={styles.status} role="status">
          Reused measurements
        </p>
      )}
      <table className={styles.measurements} aria-label="Measured values">
        <thead>
          <tr>
            <th scope="col">Probe</th>
            <th scope="col">Time</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {result.measurements.map(({ vector, time, value, unit, label, bracket }, index) => (
            <tr key={`${vector}:${time}:${index}`}>
              <th scope="row">{label}</th>
              <td
                aria-label={`Requested time ${timeText(time)}, samples from ${timeText(bracket[0])} to ${timeText(bracket[1])}`}
              >
                {timeText(time)}
              </td>
              <td>
                {formatted(value)} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SpiceQuickPanel({
  traces,
  duration,
  disabled,
  execute,
  checkpoint: availableCheckpoint,
  batchResult,
  settleResult: steadyResult,
  resumeResult: resumed,
  checkpointBlocked,
}: {
  traces: readonly SpiceTrace[];
  duration: number;
  disabled: boolean;
  execute: (id: string, input: unknown) => Promise<unknown>;
  checkpoint?: SpiceCheckpoint | null;
  batchResult?: SpiceMeasurementBatch | null;
  settleResult?: SpiceSettlingResult | null;
  resumeResult?: { id: string; result: SpiceMeasurementBatch } | null;
  checkpointBlocked?: string;
}) {
  const probes = useMemo(
    () =>
      traces.flatMap(({ vector, label, targets, unit }) =>
        targets?.[0] ? [{ value: vector, label, target: targets[0], unit }] : [],
      ),
    [traces],
  );
  const [mode, setMode] = useState('measure');
  const [rows, setRows] = useState(() => initialRow(String(duration)));
  const [steadyProbe, setSteadyProbe] = useState('');
  const [period, setPeriod] = useState('');
  const [startTime, setStartTime] = useState('0');
  const [cycles, setCycles] = useState('5');
  const [meanTolerance, setMeanTolerance] = useState('');
  const [rippleLimit, setRippleLimit] = useState('');
  const [checkpointTime, setCheckpointTime] = useState(() => String(duration / 2));
  const [checkpointRows, setCheckpointRows] = useState(initialRow);
  const [resumeRows, setResumeRows] = useState(() => initialRow(String(duration)));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const composing = useRef(false);
  const selectedSteady = probes.find(({ value }) => value === steadyProbe) ?? probes[0];
  const resumeProbes = probes.flatMap((probe) => {
    if (!availableCheckpoint?.traces.some(({ vector }) => vector === probe.value)) return [];
    const targets = traces.find(({ vector }) => vector === probe.value)?.targets;
    const target = availableCheckpoint.probes.find((saved) =>
      targets?.some((candidate) => sameTarget(saved, candidate)),
    );
    return target ? [{ ...probe, target }] : [];
  });
  const locked = disabled || pending;

  function measurementPoints(drafts: ProbeRow[], options: Probe[]) {
    const seen = new Set<string>();
    return drafts.map(({ vector, time }) => {
      const probe = probeFor(vector, options);
      const seconds = finiteQuantity(time, 's', 'measurement time');
      const key = `${probe.value}:${seconds}`;
      if (seen.has(key)) throw new Error('Choose distinct probe and time pairs.');
      seen.add(key);
      return { target: probe.target, time: seconds };
    });
  }

  async function perform(action: () => Promise<void>) {
    if (disabled || active.current || composing.current) return;
    active.current = true;
    setError('');
    setPending(true);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return (
    <details
      className={styles.panel}
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
      onPointerDownCapture={(event) => {
        if (
          composing.current &&
          event.target instanceof Element &&
          event.target.closest('button, summary')
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onClickCapture={(event) => {
        if (composing.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDownCapture={(event) => {
        if (
          (composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229) &&
          (event.key === 'Enter' ||
            event.key === 'Escape' ||
            (event.key.toLowerCase() === 's' && isCommandModifier(event)) ||
            (event.target instanceof Element && event.target.closest('button, summary')))
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <summary
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        }}
      >
        <ChevronRight size={14} aria-hidden="true" />
        <span>Quick measurements</span>
      </summary>
      <div className={styles.content} aria-busy={pending}>
        <div className={styles.field}>
          <span>Analysis</span>
          <Select
            label="Analysis"
            value={mode}
            options={modes}
            onChange={(value) => {
              setMode(value);
              setError('');
            }}
            disabled={locked}
            popupMatchWidth="content"
          />
        </div>
        {mode === 'measure' && (
          <>
            <ProbeRows
              rows={rows}
              setRows={setRows}
              probes={probes}
              includeTime
              duration={duration}
              disabled={locked}
            />
            <button
              type="button"
              className="dialog-button secondary"
              disabled={locked || !probes.length}
              onClick={() => {
                void perform(async () => {
                  await execute('simulation.measureBatch', {
                    points: measurementPoints(rows, probes),
                  });
                });
              }}
            >
              Measure
            </button>
            {batchResult && <MeasurementTable result={batchResult} />}
          </>
        )}
        {mode === 'settle' && (
          <>
            <div className={styles.field}>
              <span>Probe</span>
              <Select
                label="Steady-state probe"
                value={selectedSteady?.value ?? ''}
                options={probes}
                onChange={(value) => {
                  if (probeFor(value, probes).unit !== selectedSteady?.unit) {
                    setMeanTolerance('');
                    setRippleLimit('');
                  }
                  setSteadyProbe(value);
                }}
                disabled={locked || !probes.length}
                popupMatchWidth="content"
              />
            </div>
            <QuantityField
              label="Period"
              unit="s"
              value={period}
              disabled={locked}
              onChange={setPeriod}
            />
            <QuantityField
              label="After last input change"
              unit="s"
              value={startTime}
              disabled={locked}
              onChange={setStartTime}
            />
            <QuantityField
              label="Consecutive cycles"
              value={cycles}
              disabled={locked}
              onChange={setCycles}
            />
            <QuantityField
              label="Mean drift limit"
              unit={selectedSteady?.unit}
              value={meanTolerance}
              disabled={locked || !selectedSteady}
              onChange={setMeanTolerance}
            />
            <QuantityField
              label="Peak-to-peak ripple limit"
              unit={selectedSteady?.unit}
              value={rippleLimit}
              disabled={locked || !selectedSteady}
              onChange={setRippleLimit}
            />
            <button
              type="button"
              className="dialog-button secondary"
              disabled={locked || !selectedSteady}
              onClick={() => {
                void perform(async () => {
                  const probe = probeFor(steadyProbe, probes);
                  const cycleCount = Number(cycles.trim());
                  if (!cycles.trim() || !Number.isInteger(cycleCount))
                    throw new Error('Enter a whole number of cycles.');
                  await execute('simulation.settle', {
                    target: probe.target,
                    period: finiteQuantity(period, 's', 'period'),
                    startTime: finiteQuantity(startTime, 's', 'time after the last input change'),
                    cycles: cycleCount,
                    meanTolerance: finiteQuantity(meanTolerance, probe.unit, 'mean drift limit'),
                    rippleLimit: finiteQuantity(rippleLimit, probe.unit, 'ripple limit'),
                  });
                });
              }}
            >
              Check steady state
            </button>
            {steadyResult && (
              <div className={styles.result} role="status">
                <p className={styles.status}>
                  {steadyResult.settled
                    ? 'Steady within limits'
                    : 'Limits not met before the end time'}
                  {' · '}
                  {steadyResult.label}
                </p>
                {steadyResult.start !== undefined && steadyResult.end !== undefined && (
                  <dl className={styles.metrics}>
                    <dt>Observed window</dt>
                    <dd>
                      {timeText(steadyResult.start)} – {timeText(steadyResult.end)}
                    </dd>
                    {steadyResult.mean !== undefined && (
                      <>
                        <dt>Mean</dt>
                        <dd>
                          {formatted(steadyResult.mean)} {steadyResult.unit}
                        </dd>
                      </>
                    )}
                    {steadyResult.ripple !== undefined && (
                      <>
                        <dt>Peak-to-peak ripple</dt>
                        <dd>
                          {formatted(steadyResult.ripple)} {steadyResult.unit}
                        </dd>
                      </>
                    )}
                    {steadyResult.meanDrift !== undefined && (
                      <>
                        <dt>Mean drift</dt>
                        <dd>
                          {formatted(steadyResult.meanDrift)} {steadyResult.unit}
                        </dd>
                      </>
                    )}
                  </dl>
                )}
              </div>
            )}
          </>
        )}
        {mode === 'checkpoint' && (
          <>
            <QuantityField
              label="Checkpoint time"
              unit="s"
              value={checkpointTime}
              disabled={locked}
              onChange={setCheckpointTime}
            />
            <div className={styles.probeGroup}>
              <span>Probes to retain</span>
              <ProbeRows
                rows={checkpointRows}
                setRows={setCheckpointRows}
                probes={probes}
                includeTime={false}
                duration={duration}
                disabled={locked}
              />
            </div>
            <button
              type="button"
              className="dialog-button secondary"
              disabled={locked || !probes.length || !!checkpointBlocked}
              onClick={() => {
                void perform(async () => {
                  const selection = checkpointRows.map(({ vector }) => probeFor(vector, probes));
                  if (new Set(selection.map(({ value }) => value)).size !== selection.length)
                    throw new Error('Choose each checkpoint probe once.');
                  const targets = selection.map(({ target }) => target);
                  await execute('simulation.checkpoint', {
                    time: finiteQuantity(checkpointTime, 's', 'checkpoint time'),
                    probes: targets,
                  });
                });
              }}
            >
              Create checkpoint
            </button>
            {checkpointBlocked && <p className={styles.status}>{checkpointBlocked}</p>}
            {availableCheckpoint && (
              <div className={styles.resume}>
                <p className={styles.status} role="status">
                  Checkpoint at {timeText(availableCheckpoint.time)} · End time{' '}
                  {timeText(availableCheckpoint.stop)}
                </p>
                <ProbeRows
                  rows={resumeRows}
                  setRows={setResumeRows}
                  probes={resumeProbes}
                  includeTime
                  duration={availableCheckpoint.stop}
                  disabled={locked}
                />
                <button
                  type="button"
                  className="dialog-button secondary"
                  disabled={locked || !resumeProbes.length || !!checkpointBlocked}
                  onClick={() => {
                    void perform(async () => {
                      await execute('simulation.resume', {
                        id: availableCheckpoint.id,
                        points: measurementPoints(resumeRows, resumeProbes),
                      });
                    });
                  }}
                >
                  Resume and measure
                </button>
                {resumed?.id === availableCheckpoint.id && (
                  <MeasurementTable result={resumed.result} />
                )}
              </div>
            )}
          </>
        )}
        {error && (
          <p className="simulation-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
