'use client';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Square, X } from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import { RunIcon } from '@/components/EditorIcons';
import FooterAction from '@/components/FooterAction';
import PowerSettings from './PowerSettings';
import SavedResultLoading from '@/components/analysis/SavedResultLoading';
import Select from '@/components/Select';
import SimulationWaveforms from '@/components/analysis/SimulationWaveforms';
import type { WaveformOwner } from '@/components/analysis/waveform-capabilities';
import { api } from '@/lib/bridge';
import { paintLoading } from '@/lib/paint-loading';
import { projectSchematicFingerprint, serializeProject, type Project } from '@/lib/project/model';
import manifest from '../manifest.json';
import {
  compilePowerPlan,
  initialSignals,
  numericForm,
  powerDefaults,
  powerCircuit,
  powerSummary,
  recordSignals,
  validatePowerConfig,
  validatePowerResult,
  type PowerCircuit,
  type PowerConfig,
  type PowerResult,
} from '../domain/power';
import { registerPowerCapabilities, type PowerAdapter, type PowerForm } from './power-capabilities';
import { powerMeasurements, powerWaveforms } from './power-waveforms';

const owner: WaveformOwner = {
  manifest: manifest as WaveformOwner['manifest'],
  id: 'powerSimulation.presentation',
};
type Completed = {
  key: string;
  result: PowerResult;
  summary: ReturnType<typeof powerSummary>;
  restored: boolean;
  sequence: number;
};
type Status = { available: boolean; diagnostic?: string; version?: string };
type Props = {
  host: CapabilityHost;
  project: Project;
  fileId?: string;
  destinationRevision: number;
  sourcePending: boolean;
  componentTarget: HTMLDivElement | null;
  componentRef?: string;
  componentActive: boolean;
  visible: boolean;
  current: () => boolean;
  settingsHost: RefObject<HTMLDivElement | null>;
  waveformHost: RefObject<HTMLDivElement | null>;
  onWaveformVisibilityChange: (open: boolean) => void;
};

const format = (n: number) => Number(n.toPrecision(5)).toString();
export default function PowerSimulation({
  host,
  project,
  fileId,
  destinationRevision,
  sourcePending,
  componentTarget,
  componentRef,
  componentActive,
  visible,
  current,
  settingsHost,
  waveformHost,
  onWaveformVisibilityChange,
}: Props) {
  const schematic = useMemo((): { circuit?: PowerCircuit; error?: string } => {
    try {
      return { circuit: powerCircuit(project) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [project]);
  const { circuit } = schematic;
  const basis = useMemo(
    () => JSON.stringify([projectSchematicFingerprint(project), circuit]),
    [project, circuit],
  );
  const [form, setForm] = useState<PowerForm>(() => powerDefaults(circuit));
  const [selection, setSelection] = useState<string[]>();
  const [metric, setMetric] = useState('');
  const [status, setStatus] = useState<Status>();
  const [completed, setCompleted] = useState<Completed>();
  const [loading, setLoading] = useState<'reading' | 'preparing' | null>('reading');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const edited = useRef(false);
  const composing = useRef(false);
  const command = useRef<AbortController | null>(null);
  const adapter = useRef<PowerAdapter>(null!);
  useLayoutEffect(() => {
    if (!edited.current && !completed) setForm(powerDefaults(circuit));
  }, [circuit]);
  const preview = useMemo(() => {
    if (!circuit) return { error: schematic.error };
    try {
      const config = validatePowerConfig(form);
      return { config, plan: compilePowerPlan(circuit, config) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [form, schematic]);
  const { config, plan } = preview;
  const destination = typeof window !== 'undefined' && window.openpe ? fileId : undefined;
  const keyFor = (input: PowerConfig) =>
    JSON.stringify([basis, destination, destinationRevision, input]);
  const match =
    config && plan && !sourcePending && completed?.key === keyFor(config) ? completed : undefined;
  const waveforms = useMemo(
    () => (match && config && plan ? powerWaveforms(config, plan, match.result) : null),
    [match, config, plan],
  );
  const traceIds = [...form.probes, ...form.blocks.map((b) => b.id)];
  const selected = selection?.filter((s) => traceIds.includes(s)) ?? form.probes.slice(0, 4);
  useLayoutEffect(() => onWaveformVisibilityChange(!!match), [!!match, onWaveformVisibilityChange]);

  // Reopening never overwrites an edited (even invalid) form. Grant and source
  // changes invalidate the run, including a late response from the old host.
  useLayoutEffect(() => {
    if ((!visible && !componentTarget) || sourcePending) {
      setLoading(null);
      return;
    }
    const control = new AbortController();
    const { signal } = control;
    setLoading('reading');
    setError('');
    void (async () => {
      try {
        const response = await api('power-simulation/status', { signal });
        const detected: Status = await response.json();
        signal.throwIfAborted();
        setStatus(detected);
        if (!detected.available || !destination || !circuit || match || (edited.current && !config))
          return;
        const saved = await api('power-simulation/result', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            source: serializeProject(project),
            fileId: destination,
            ...(edited.current ? { config } : {}),
          }),
        });
        signal.throwIfAborted();
        setLoading('preparing');
        await paintLoading(signal);
        const data = await saved.json();
        if (signal.aborted || !current() || !data.result) return;
        const original = validatePowerConfig(data.config);
        compilePowerPlan(circuit, original);
        if (edited.current && (!config || keyFor(original) !== keyFor(config))) return;
        const result = validatePowerResult(data.result, original);
        const summary = powerSummary(original, result);
        if (!edited.current) {
          setForm(original);
          setSelection(undefined);
        }
        setCompleted((old) => ({
          key: keyFor(original),
          result,
          summary,
          restored: true,
          sequence: (old?.sequence ?? 0) + 1,
        }));
      } catch (failure) {
        if (!signal.aborted) setError((failure as Error).message);
      } finally {
        if (!signal.aborted) setLoading(null);
      }
    })();
    return () => {
      control.abort();
      command.current?.abort();
      composing.current = false;
    };
  }, [
    visible,
    !!componentTarget && !visible,
    project,
    destination,
    destinationRevision,
    sourcePending,
  ]);

  const gate = () => {
    if (!visible) return 'Open Pulsim before using its controls.';
    if (sourcePending || !current()) return 'Apply Source edits and activate the current project.';
    return true;
  };
  const problem = sourcePending
    ? 'Apply Source edits before running Pulsim.'
    : preview.error ||
      status?.diagnostic ||
      (typeof window !== 'undefined' && window.openpe && !destination
        ? 'Save the project before running Pulsim.'
        : '');
  function ready(action: 'run' | 'configure' | 'measure') {
    const allowed = gate();
    if (allowed !== true) return allowed;
    if (loading) return 'Wait for Pulsim to finish loading.';
    if (command.current) return 'A Pulsim run is in progress.';
    if (action === 'configure') return true;
    if (action === 'measure') return waveforms ? true : 'Run Pulsim first.';
    return problem || (status?.available ? true : 'The Pulsim solver is unavailable.');
  }
  function read() {
    const valid = gate() === true;
    return {
      settingsVisible: visible,
      loading: !!loading,
      running,
      available: !!status?.available,
      version: status?.version ?? null,
      error: valid ? error || problem || null : null,
      config: valid && numericForm(form) ? form : null,
      circuit: valid ? (circuit ?? null) : null,
      signals: valid && circuit ? recordSignals(circuit, form) : [],
      initialSignals: valid && circuit ? initialSignals(circuit) : [],
      summary: valid ? (match?.summary ?? null) : null,
      traces:
        valid && waveforms ? waveforms.traces.map(({ vector, unit }) => ({ vector, unit })) : [],
      selected: valid ? selected : [],
    };
  }
  adapter.current = {
    read,
    ready,
    configure: (input) => {
      const next = input.draft ?? { ...form, ...input.config };
      if (input.config) {
        if (!circuit) throw new Error(schematic.error);
        compilePowerPlan(circuit, validatePowerConfig(next));
      }
      const ids = [...next.probes, ...next.blocks.map((b) => b.id)];
      if (input.selected?.some((key) => !ids.includes(key)))
        throw new Error('Choose a recorded signal or control block.');
      flushSync(() => {
        if (input.draft || input.config) {
          edited.current = true;
          setForm(next);
          if (ids.join(',') !== traceIds.join(',')) setSelection(undefined);
          setError('');
        }
        if (input.selected) setSelection(input.selected);
      });
      return adapter.current.read();
    },
    cancel: () => {
      const active = command.current;
      active?.abort();
      return { cancelled: !!active };
    },
    measure: (times) => {
      if (!waveforms) throw new Error('Run Pulsim first.');
      return powerMeasurements(waveforms, times);
    },
    run: async (outer) => {
      if (!config || !plan || !circuit || !current() || composing.current || command.current)
        throw new Error('Finish editing the current Pulsim settings first.');
      const control = new AbortController();
      const signal = AbortSignal.any([outer, control.signal]);
      command.current = control;
      setRunning(true);
      setError('');
      try {
        const response = await api('power-simulation/run', {
          method: 'POST',
          signal,
          body: JSON.stringify({ source: serializeProject(project), config, fileId: destination }),
        });
        const data = await response.json();
        signal.throwIfAborted();
        if (!current() || keyFor(validatePowerConfig(data.config)) !== keyFor(config))
          throw new Error('The project or Pulsim settings changed. Run again.');
        const result = validatePowerResult(data.result, config);
        const summary = powerSummary(config, result);
        command.current = null;
        flushSync(() => {
          setCompleted((old) => ({
            key: keyFor(config),
            result,
            summary,
            restored: false,
            sequence: (old?.sequence ?? 0) + 1,
          }));
          setRunning(false);
        });
        return { circuit, config, summary, samples: result.values[0].length };
      } catch (failure) {
        if (signal.aborted) return { status: 'cancelled' };
        setError((failure as Error).message);
        throw failure;
      } finally {
        if (command.current === control) {
          command.current = null;
          setRunning(false);
        }
      }
    },
  };
  useLayoutEffect(() => registerPowerCapabilities(host, () => adapter.current), [host]);
  function execute(id: string, input: unknown = {}) {
    if (composing.current && id !== 'configure') return;
    void host
      .execute('powerSimulation.' + id, input, { actor: 'human' })
      .catch((failure) => setError((failure as Error).message));
  }
  const disabled = !!loading || running || sourcePending;
  const measured =
    match?.summary.traces.find((s) => s.vector === metric) ?? match?.summary.traces[0];
  const target = plan?.traces.find((t) => t.vector === measured?.vector);
  return (
    <>
      {componentTarget &&
        componentRef &&
        createPortal(
          <div
            onBlur={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' ||
                event.key === 'Escape' ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                event.stopPropagation();
            }}
          >
            {circuit ? (
              <PowerSettings
                componentRef={componentRef}
                circuit={circuit}
                form={form}
                disabled={disabled || !componentActive}
                update={(draft) => {
                  if (componentActive && !disabled && current())
                    adapter.current.configure({ draft });
                }}
              />
            ) : (
              <p className="simulation-error" role="alert">
                {schematic.error}
              </p>
            )}
          </div>,
          componentTarget,
        )}
      {settingsHost.current &&
        createPortal(
          <section
            className="simulation-settings pulsim-settings"
            aria-label="Pulsim settings"
            hidden={!visible}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDownCapture={(event) => {
              if (
                composing.current ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              ) {
                if (
                  ['Enter', 'Escape'].includes(event.key) ||
                  event.target instanceof HTMLButtonElement
                )
                  event.preventDefault();
                event.stopPropagation();
              }
            }}
          >
            <header className="editor-dock-header editor-plugin-header">
              <h2>Pulsim</h2>
              <button
                type="button"
                className="tool-button"
                aria-label="Close Pulsim settings"
                title="Close"
                onClick={() => execute('hide')}
              >
                <X size={17} />
              </button>
            </header>
            <div className="simulation-settings-body" aria-busy={!!loading}>
              {match && config && plan && measured && target && (
                <div className="simulation-components">
                  <h3
                    title={
                      config.windowCycles
                        ? `Mean, RMS and peak-to-peak over the last ${config.windowCycles} cycles`
                        : 'Mean, RMS and peak-to-peak over the final 20%'
                    }
                  >
                    {match.restored ? 'Saved result' : 'Completed run'}
                  </h3>
                  <div className="simulation-field">
                    <span>Signal</span>
                    <Select
                      label="Measured signal"
                      value={measured.vector}
                      options={plan.traces
                        .slice(0, config.probes.length)
                        .map((s) => ({ value: s.vector, label: s.label, description: s.vector }))}
                      onChange={setMetric}
                    />
                  </div>
                  {[
                    ['Mean', measured.mean],
                    ['RMS', measured.rms],
                    ['Peak-to-peak', measured.peakToPeak],
                    ['Absolute peak', measured.peak],
                    ['Final value', measured.last],
                  ].map(([label, value]) => (
                    <div key={label} className="simulation-field">
                      <span>{label}</span>
                      <output>
                        {format(Number(value))} {target.unit}
                      </output>
                    </div>
                  ))}
                  {match.summary.clipping.map(
                    (item) =>
                      item.count > 0 && (
                        <p key={item.id} className="simulation-error">
                          {item.id} clipped at {item.count} samples.
                        </p>
                      ),
                  )}
                </div>
              )}
              {circuit && (
                <PowerSettings
                  circuit={circuit}
                  form={form}
                  disabled={disabled}
                  update={(draft) => execute('configure', { draft })}
                />
              )}
            </div>
            <footer className="simulation-settings-footer">
              {(error || problem) && (
                <p role="alert" className="simulation-error">
                  {error || problem}
                </p>
              )}
              {loading && visible ? (
                <SavedResultLoading analysis="power" stage={loading} />
              ) : (
                <span className="editor-analysis-status" role="status">
                  {running
                    ? 'Running…'
                    : config && plan
                      ? `${format((config.cycles / config.frequency) * 1000)} ms · ${config.cycles * config.stepsPerCycle} steps`
                      : ''}
                </span>
              )}
              {running ? (
                <FooterAction
                  label="Stop"
                  icon={Square}
                  variant="quiet"
                  onClick={() => execute('cancel')}
                />
              ) : (
                <FooterAction
                  label="Run"
                  icon={RunIcon}
                  variant="quiet"
                  disabled={ready('run') !== true}
                  onClick={() => execute('run')}
                />
              )}
            </footer>
          </section>,
          settingsHost.current,
        )}
      {waveformHost.current &&
        createPortal(
          <SimulationWaveforms
            owner={owner}
            capabilityHost={host}
            capabilityAvailability={gate}
            visible={visible && !!match}
            result={waveforms}
            selected={selected}
            onSelected={(selected) => execute('configure', { selected })}
            resultKey={match?.sequence}
            frequency={config?.frequency ?? null}
            duration={config && config.cycles / config.frequency}
            running={false}
            message=""
          />,
          waveformHost.current,
        )}
    </>
  );
}
