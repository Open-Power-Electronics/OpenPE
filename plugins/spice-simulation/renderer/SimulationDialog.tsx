'use client';
import QuantityInput from '../../../components/QuantityInput';
import { quantityUnitFromLabel, quantityLabel } from '../../../components/quantity-units';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CircleCheck, Square, X } from 'lucide-react';
import { RunIcon } from '@/components/EditorIcons';
import FooterAction from '@/components/FooterAction';
import Select from '../../../components/Select';
import { api } from '@/lib/bridge';
import { serializeProject, type Project } from '@/lib/project/model';
import {
  buildSpiceDeck,
  spiceCircuitForPages,
  defaultTransient,
  simulationSupportError,
  SPICE_PORT,
  SPICE_SWITCH,
  type SimulationResult,
  type TransientConfig,
  type ProbeTarget,
  spiceNets,
} from '@/plugins/spice-simulation/domain/spice';
import { createPortal } from 'react-dom';
import SimulationWaveforms from '@/components/analysis/SimulationWaveforms';
import type { WaveformOwner } from '@/components/analysis/waveform-capabilities';
import manifest from '../manifest.json';
import SavedResultLoading, {
  type SavedResultLoadingStage,
} from '../../../components/analysis/SavedResultLoading';
import { paintLoading } from '@/lib/paint-loading';
import { validatedSimulationResult } from '@/plugins/spice-simulation/domain/waveform';
import {
  appendSimulationSamples,
  readSimulationEvents,
} from '@/plugins/spice-simulation/renderer/simulation-stream';
import { displayPartValue } from '@/lib/library/catalog';
import { isFollower } from '../domain/spice-follower';
import { exampleSimulationProfile } from '@/plugins/spice-simulation/domain/spice-examples';
import { isEmcFlyback } from '@/plugins/spice-simulation/domain/spice-emc-flyback';
import { powerProfile } from '@/plugins/spice-simulation/domain/spice-power';
import { participatesInSimulation, simulationParts } from '@/lib/simulation/participation';
import { validateSimulationModels, type SimulationModelReference } from '@/lib/simulation/models';
import { projectSchematicFingerprint, projectSchematicPages } from '@/lib/kicad/project';
import {
  agentSimulationContext,
  type AgentSimulationContext,
  type AgentWaveformPresentation,
} from '@/context/agent-simulation-context';
import {
  createCapabilityHost,
  type CapabilityActor,
  type CapabilityHost,
} from '@/api/capabilities';
import {
  registerSimulationCapabilities,
  type SimulationCapabilityAdapter,
  type SimulationConfigurationInput,
  type SimulationProbesInput,
} from '@/plugins/spice-simulation/renderer/simulation-capabilities';
import { SPICE_PLUGIN_ID } from '../../catalog.mjs';
import { workbenchPluginAvailability } from '@/lib/workbench-plugins';

const numericFields = [
  ['voltage', 'Input voltage (V)', 1],
  ['frequency', 'PWM frequency (kHz)', 1000],
  ['duty', 'Duty cycle (%)', 1],
  ['stop', 'Duration (ms)', 0.001],
  ['step', 'Max. time step (µs)', 0.000001],
] as const;
type NumericKey = (typeof numericFields)[number][0];
const formatted = (v: number) => Number(v.toPrecision(5)).toString();

const waveformOwner: WaveformOwner = {
  manifest: manifest as WaveformOwner['manifest'],
  id: 'simulation.presentation',
};

export default function SimulationDialog({
  project,
  settingsHost,
  visible,
  onCloseSettings,
  sourcePending,
  probe,
  waveformHost,
  onWaveformVisibilityChange,
  onStoreModels,
  fileId,
  agentContextRef,
  capabilityHost,
}: {
  project: Project;
  settingsHost: RefObject<HTMLDivElement | null>;
  visible: boolean;
  onCloseSettings?: () => void;
  sourcePending: boolean;
  probe: ProbeTarget | null;
  waveformHost: RefObject<HTMLDivElement | null>;
  onWaveformVisibilityChange: (open: boolean) => void;
  onStoreModels?: (
    models: SimulationModelReference[],
    expectedSource: string,
    actor: CapabilityActor,
  ) => boolean;
  fileId?: string;
  agentContextRef?: RefObject<((includeResult?: boolean) => AgentSimulationContext) | null>;
  capabilityHost?: CapabilityHost;
}) {
  const [localCapabilityHost] = useState(createCapabilityHost);
  const host = capabilityHost ?? localCapabilityHost;
  const capabilityAdapter = useRef<SimulationCapabilityAdapter | null>(null);
  const renderWaiters = useRef<
    {
      resolve: (state: unknown) => void;
      reject: (error: Error) => void;
      signal: AbortSignal;
      abort: () => void;
    }[]
  >([]);
  const [, refreshCapabilityState] = useState(0);
  const schematic = useMemo(() => spiceCircuitForPages(projectSchematicPages(project)), [project]);
  const basis = useMemo(() => projectSchematicFingerprint(project), [project]);
  const probeIds = useMemo(
    () =>
      new Set(
        [
          ...schematic.parts,
          ...(schematic.pages?.flatMap(({ circuit }) => [
            ...circuit.wires,
            ...circuit.labels,
            ...circuit.junctions,
          ]) ?? [...schematic.wires, ...schematic.labels, ...schematic.junctions]),
        ].map(({ id }) => id),
      ),
    [schematic],
  );
  const waveformPresentation = useRef<AgentWaveformPresentation | null>({
    layout: 'auto',
    linked: true,
    visibleCursors: [true, false],
    traces: {},
  });
  const requestSource = useMemo(() => serializeProject(project), [project]);
  // Adding verified model references does not change the circuit or invalidate its samples.
  const source = useMemo(() => {
    const circuit = { ...project };
    delete circuit.simulationModels;
    return serializeProject(circuit);
  }, [project]);
  const curatedExample =
    isEmcFlyback(schematic) || !!powerProfile(schematic) || !!exampleSimulationProfile(schematic);
  const curatedCircuit = curatedExample || isFollower(schematic);
  const initial = useMemo(() => defaultTransient(schematic), [schematic]);
  const supportError = useMemo(() => simulationSupportError(schematic), [schematic]);
  const [selection, setSelection] = useState(initial);
  const [keepFullWaveforms, setKeepFullWaveforms] = useState(false);
  const storageEdited = useRef(false);
  const [drafts, setDrafts] = useState<Record<NumericKey, string>>(
    () =>
      Object.fromEntries(
        numericFields.map(([key, , scale]) => [key, formatted(initial[key] / scale)]),
      ) as Record<NumericKey, string>,
  );
  const [status, setStatus] = useState<{
    available: boolean;
    version?: string;
    error?: string;
  } | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [savedResultStage, setSavedResultStage] = useState<SavedResultLoadingStage>('reading');
  const [error, setError] = useState('');
  const [convergenceFailure, setConvergenceFailure] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [storedResult, setResult] = useState<{
    data: SimulationResult;
    restored: boolean;
    full?: boolean;
  } | null>(null);
  const [liveResult, setLiveResult] = useState<SimulationResult | null>(null);
  const [runConfig, setRunConfig] = useState<TransientConfig | null>(null);
  const [resultKey, setResultKey] = useState(0);
  const resultSource = useRef('');
  const result =
    resultSource.current === source && !sourcePending
      ? (liveResult ?? storedResult?.data ?? null)
      : null;
  const [selected, setSelected] = useState<string[]>([]);
  const [probeMessage, setProbeMessage] = useState('');
  const [requestedProbe, setRequestedProbe] = useState<{
    source: string;
    target: ProbeTarget;
  } | null>(null);
  const [restoredWaveformSource, setRestoredWaveformSource] = useState<string | null>(null);
  const settingsEdited = useRef(false);
  const restoreSuppressed = useRef(false);
  const handledProbe = useRef<ProbeTarget | null>(null);
  const waveformOpen =
    (requestedProbe?.source === source || restoredWaveformSource === source) && !sourcePending;
  useLayoutEffect(() => {
    onWaveformVisibilityChange(waveformOpen);
  }, [waveformOpen, onWaveformVisibilityChange]);
  const runControl = useRef<AbortController | null>(null);
  const detectControl = useRef<AbortController | null>(null);
  const loadControl = useRef<AbortController | null>(null);
  const currentSource = useRef(source);
  currentSource.current = source;
  const pendingSource = useRef(sourcePending);
  pendingSource.current = sourcePending;
  const settingsVisible = useRef(visible);
  settingsVisible.current = visible;
  const config = useMemo(
    () =>
      ({
        ...(curatedCircuit ? initial : selection),
        ...Object.fromEntries(
          numericFields
            .filter(([key]) => !curatedCircuit || key === 'stop' || key === 'step')
            .map(([key, , scale]) => [key, drafts[key].trim() ? Number(drafts[key]) * scale : NaN]),
        ),
      }) as TransientConfig,
    [selection, drafts, curatedCircuit, initial],
  );
  const canRestoreTiming =
    curatedExample &&
    convergenceFailure &&
    (config.stop !== initial.stop || config.step !== initial.step);
  const preview = useMemo(() => {
    try {
      return { deck: buildSpiceDeck(schematic, config), error: '' };
    } catch (e) {
      return { deck: null, error: (e as Error).message };
    }
  }, [schematic, config]);
  // List only the current deck's declared project libraries. Looking at the
  // panel must never retrieve a model, edit the project or start a run.
  const libraries = project.simulationModels?.filter(
    ({ id }) =>
      !sourcePending && (preview.deck?.modelId === id || preview.deck?.modelIds?.includes(id)),
  );
  const settingsError = [
    sourcePending ? 'Apply Source edits before simulating.' : '',
    supportError || preview.error,
    status?.error,
    error,
  ]
    .filter(Boolean)
    .join('\n');
  async function detect() {
    detectControl.current?.abort();
    const control = new AbortController();
    detectControl.current = control;
    setDetecting(true);
    try {
      const response = await api('simulation/status', { signal: control.signal });
      const data = await response.json();
      if (!control.signal.aborted) setStatus(data);
    } catch (e) {
      if (!control.signal.aborted) setStatus({ available: false, error: (e as Error).message });
    } finally {
      if (!control.signal.aborted) setDetecting(false);
    }
  }
  useEffect(() => {
    return () => {
      runControl.current?.abort();
      detectControl.current?.abort();
      loadControl.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (visible) {
      restoreSuppressed.current = false;
      void detect();
    } else {
      detectControl.current?.abort();
      setDetecting(false);
      if (runControl.current) {
        runControl.current.abort();
        setError('Simulation cancelled.');
      }
    }
  }, [visible]);
  useEffect(() => {
    settingsEdited.current = false;
    storageEdited.current = false;
    setKeepFullWaveforms(false);
    setSelection(initial);
    setDrafts(
      Object.fromEntries(
        numericFields.map(([key, , scale]) => [key, formatted(initial[key] / scale)]),
      ) as Record<NumericKey, string>,
    );
  }, [schematic.id]);
  useEffect(() => {
    restoreSuppressed.current = false;
    setResult(null);
    setLiveResult(null);
    setStopped(false);
    setRunConfig(null);
    setSelected([]);
    setProbeMessage('');
    setRequestedProbe(null);
    setRestoredWaveformSource(null);
    setConvergenceFailure(false);
    if (runControl.current) {
      runControl.current.abort();
      setError('The project changed. Run the simulation again.');
    }
  }, [source, sourcePending]);
  useEffect(() => {
    if (
      !visible ||
      sourcePending ||
      !fileId ||
      (!preview.deck && settingsEdited.current) ||
      result ||
      running ||
      restoreSuppressed.current
    )
      return;
    const control = new AbortController();
    loadControl.current = control;
    setSavedResultStage('reading');
    setLoadingSaved(true);
    const snapshot = source;
    const discover = !settingsEdited.current;
    void (async () => {
      try {
        await paintLoading(control.signal);
        const response = await api('simulation/result', {
          method: 'POST',
          signal: control.signal,
          body: JSON.stringify({ source: requestSource, ...(discover ? {} : { config }), fileId }),
        });
        control.signal.throwIfAborted();
        if (loadControl.current !== control) return;
        setSavedResultStage('preparing');
        await paintLoading(control.signal);
        const received = await response.json();
        if (
          control.signal.aborted ||
          loadControl.current !== control ||
          currentSource.current !== snapshot ||
          pendingSource.current ||
          !settingsVisible.current ||
          runControl.current
        )
          return;
        if (!received.result) return;
        if (!received.config) throw new Error('The saved simulation settings are missing.');
        const restoredConfig = received.config as TransientConfig;
        const deck = buildSpiceDeck(schematic, restoredConfig);
        if (
          !discover &&
          Object.keys(config).some(
            (key) =>
              restoredConfig[key as keyof TransientConfig] !== config[key as keyof TransientConfig],
          )
        )
          throw new Error('The saved simulation settings do not match this lookup.');
        const data = validatedSimulationResult(received.result, deck);
        if (typeof received.keepFullWaveforms !== 'boolean')
          throw new Error('The saved waveform storage setting is missing.');
        if (!storageEdited.current) setKeepFullWaveforms(received.keepFullWaveforms);
        resultSource.current = snapshot;
        if (discover) {
          setSelection(restoredConfig);
          setDrafts(
            Object.fromEntries(
              numericFields.map(([key, , scale]) => [key, String(restoredConfig[key] / scale)]),
            ) as Record<NumericKey, string>,
          );
        }
        setRunConfig(restoredConfig);
        setStopped(false);
        setResultKey((key) => key + 1);
        setResult({ data, restored: true, full: received.keepFullWaveforms });
        setRestoredWaveformSource(snapshot);
        setSelected((items) => {
          const retained = items.filter((vector) =>
            data.traces.some((trace) => trace.vector === vector),
          );
          if (retained.length) return retained;
          const output =
            data.traces.find(
              (trace) =>
                trace.unit === 'V' &&
                trace.targets?.some(
                  (target) => target.kind === 'voltage' && target.id === restoredConfig.outputId,
                ),
            ) ??
            data.traces.find((trace) => trace.unit === 'V') ??
            data.traces[0];
          return output ? [output.vector] : [];
        });
        setError('');
        setProbeMessage('');
      } catch (failure) {
        if (!control.signal.aborted && currentSource.current === snapshot)
          setError((failure as Error).message.split(/\r?\n/, 1)[0]);
      } finally {
        if (loadControl.current === control) {
          loadControl.current = null;
          setLoadingSaved(false);
        }
      }
    })();
    return () => {
      control.abort();
      if (loadControl.current === control) {
        loadControl.current = null;
        setLoadingSaved(false);
      }
    };
  }, [
    visible,
    sourcePending,
    fileId,
    preview.deck,
    result,
    running,
    source,
    requestSource,
    config,
  ]);
  useEffect(() => {
    // Only a fresh canvas click creates probe intent; saved-result restoration
    // owns its separate dock intent. Stale probes cannot survive document edits.
    if (probe === handledProbe.current) return;
    handledProbe.current = probe;
    if (!probe || sourcePending) return;
    // A probe from another schematic must not attach itself to newly completed data.
    if (!probeIds.has(probe.id)) return;
    void host
      .execute('simulation.probes', { target: probe }, { actor: 'human' })
      .catch((failure) => setProbeMessage((failure as Error).message));
  }, [probe, probeIds, source, sourcePending]);
  useEffect(() => {
    if (!requestedProbe || requestedProbe.source !== source || sourcePending) return;
    const probe = requestedProbe.target;
    const part = schematic.parts.find((p) => p.id === probe.id);
    if (part && !participatesInSimulation(part)) {
      setProbeMessage('Assign the #SPICE tag in Properties → Setup to inspect this component.');
      return;
    }
    if (!result) {
      setProbeMessage(
        running ? 'Simulation is running…' : 'Run the simulation to inspect this point.',
      );
      return;
    }
    const trace = result.traces.find((t) =>
      t.targets?.some(
        (target) =>
          target.kind === probe.kind && target.id === probe.id && target.pin === probe.pin,
      ),
    );
    if (trace) {
      setSelected((items) => [trace.vector, ...items.filter((vector) => vector !== trace.vector)]);
      setProbeMessage('');
    } else {
      const ground =
        probe.kind === 'voltage' &&
        spiceNets(schematic)
          .probeNodes()
          .some(
            (entry) =>
              entry.node === '0' && entry.target.id === probe.id && entry.target.pin === probe.pin,
          );
      setProbeMessage(
        ground
          ? 'Ground reference: 0 V.'
          : 'No current trace for this object. Probe a connected pin or wire for voltage.',
      );
    }
  }, [requestedProbe, result, sourcePending, source, running]);
  async function run(signal: AbortSignal, actor: CapabilityActor) {
    if (!preview.deck)
      throw new Error(preview.error || 'This circuit does not support simulation.');
    if (runControl.current) throw new Error('A simulation is already running.');
    if (sourcePending) throw new Error('Apply Source edits before simulating.');
    if (!visible) throw new Error('Open SPICE before starting a transient run.');
    if (loadingSaved || (loadControl.current && !loadControl.current.signal.aborted))
      throw new Error('Wait for the saved simulation lookup to finish before running.');
    if (signal.aborted) throw new Error('Simulation cancelled.');
    loadControl.current?.abort();
    restoreSuppressed.current = true;
    settingsEdited.current = true;
    const control = new AbortController();
    const abort = () => control.abort();
    signal.addEventListener('abort', abort, { once: true });
    runControl.current = control;
    const snapshot = source;
    setRunning(true);
    setStopped(false);
    setError('');
    setConvergenceFailure(false);
    setResult(null);
    setLiveResult(null);
    setRunConfig(config);
    setResultKey((key) => key + 1);
    resultSource.current = snapshot;
    const live: { result: SimulationResult | null } = { result: null };
    let received: unknown;
    try {
      const response = await api('simulation/transient', {
        method: 'POST',
        body: JSON.stringify({
          source: requestSource,
          config,
          ...(fileId ? { fileId, keepFullWaveforms } : {}),
        }),
        signal: control.signal,
        headers: { Accept: 'text/event-stream' },
      });
      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        if (!response.body) throw new Error('Simulation stream is unavailable. Restart OpenPE.');
        await readSimulationEvents(response.body, (event) => {
          if (control.signal.aborted || currentSource.current !== snapshot || pendingSource.current)
            return;
          if (event.type === 'retry') {
            live.result = null;
            setLiveResult(null);
            setResultKey((key) => key + 1);
          } else if (event.type === 'samples') {
            live.result = appendSimulationSamples(live.result, event, preview.deck!);
            if (live.result.time.length >= 2) setLiveResult(live.result);
          } else if (event.type === 'result') received = event.result;
        });
      } else received = await response.json();
      if (control.signal.aborted) throw new Error('Simulation cancelled.');
      const completed = received as SimulationResult & {
        simulationModels?: SimulationModelReference[];
      };
      const data = validatedSimulationResult(completed, preview.deck);
      validateSimulationModels(completed.simulationModels);
      if (!control.signal.aborted && currentSource.current === snapshot && !pendingSource.current) {
        if (
          completed.simulationModels?.length &&
          onStoreModels &&
          !onStoreModels(completed.simulationModels, requestSource, actor)
        )
          throw new Error('The project changed. Run the simulation again to store its models.');
        resultSource.current = snapshot;
        setResult({ data, restored: false, full: keepFullWaveforms });
        setLiveResult(null);
        setSelected((items) =>
          items.filter((vector) => data.traces.some((trace) => trace.vector === vector)),
        );
        setProbeMessage('');
      } else {
        throw new Error('The project changed. Run the simulation again.');
      }
    } catch (e) {
      if (
        control.signal.reason === 'stop' &&
        !signal.aborted &&
        currentSource.current === snapshot &&
        !pendingSource.current &&
        settingsVisible.current
      ) {
        // Explicit Stop retains only the validated samples already received by this run.
        // It never promotes them to completed results or commits portable model references.
        if (live.result && live.result.time.length >= 2)
          setResult({ data: live.result, restored: false });
        setStopped(true);
      } else {
        if (!control.signal.aborted) {
          setError((e as Error).message.split(/\r?\n/, 1)[0]);
          setConvergenceFailure((e as { code?: unknown }).code === 'OPENPE_SPICE_CONVERGENCE');
        }
        throw control.signal.aborted ? new Error('Simulation cancelled.') : e;
      }
    } finally {
      signal.removeEventListener('abort', abort);
      if (runControl.current === control) {
        setLiveResult(null);
        runControl.current = null;
        setRunning(false);
      }
    }
    return afterRender(signal);
  }
  const parts = simulationParts(schematic);
  const options = (libId: string) =>
    parts
      .filter((p) => p.libId === libId)
      .map((p) => ({ value: p.id, label: `${p.ref} · ${displayPartValue(p)}` }));
  const clearRunError = () => {
    setError('');
    setConvergenceFailure(false);
  };
  const readSimulationContext = (includeResult = true) =>
    agentSimulationContext({
      circuitId: schematic.id,
      basis,
      settingsVisible: visible,
      waveformsVisible: visible && waveformOpen,
      status: sourcePending
        ? 'blocked'
        : running
          ? 'running'
          : stopped
            ? 'stopped'
            : error
              ? 'failed'
              : result
                ? 'completed'
                : detecting
                  ? 'detecting'
                  : supportError || preview.error
                    ? 'blocked'
                    : status?.available === false
                      ? 'unavailable'
                      : 'idle',
      settings: [
        ...numericFields
          .filter(([key]) => (curatedCircuit ? key === 'stop' || key === 'step' : true))
          .map(([key, label]) => ({ label, value: drafts[key] })),
        ...(fileId
          ? [{ label: 'Keep full waveforms', value: keepFullWaveforms ? 'On' : 'Off' }]
          : []),
      ],
      config: preview.deck ? config : null,
      resultConfig: result ? runConfig : null,
      errors: [
        sourcePending ? 'Apply Source edits before simulating.' : '',
        supportError,
        preview.error,
        status?.error,
        error,
        probeMessage,
      ].filter((value): value is string => !!value),
      probe: requestedProbe?.source === source ? requestedProbe.target : null,
      selected,
      result: includeResult && !sourcePending ? result : null,
      live: !!liveResult,
      partial: stopped,
      presentation: includeResult ? waveformPresentation.current : null,
    });
  function afterRender(signal: AbortSignal) {
    return new Promise<unknown>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Simulation command cancelled.'));
        return;
      }
      const waiter = { resolve, reject, signal, abort: () => {} };
      waiter.abort = () => {
        renderWaiters.current = renderWaiters.current.filter((entry) => entry !== waiter);
        reject(new Error('Simulation command cancelled.'));
      };
      renderWaiters.current.push(waiter);
      signal.addEventListener('abort', waiter.abort, { once: true });
      refreshCapabilityState((revision) => revision + 1);
    });
  }
  async function configure(input: SimulationConfigurationInput, signal: AbortSignal) {
    if (runControl.current)
      throw new Error('Stop the active simulation before changing its settings.');
    if (input.keepFullWaveforms !== undefined && !fileId)
      throw new Error('Save the project before choosing waveform storage.');
    const updates = input.config ?? {};
    const allowedNumbers = numericFields
      .filter(([key]) => (curatedCircuit ? key === 'stop' || key === 'step' : true))
      .map(([key]) => key);
    for (const key of [...Object.keys(updates), ...Object.keys(input.drafts ?? {})]) {
      if (numericFields.some(([numeric]) => numeric === key)) {
        if (!allowedNumbers.includes(key as NumericKey))
          throw new Error(`This circuit does not expose the ${key} setting.`);
        if (key in updates && key in (input.drafts ?? {}))
          throw new Error(`Supply one value for ${key}.`);
      } else if (curatedCircuit)
        throw new Error('This circuit derives its terminals from the current schematic.');
    }
    const nextSelection = { ...selection, ...updates };
    const nextDrafts = { ...drafts, ...input.drafts };
    for (const [key, , scale] of numericFields) {
      if (typeof updates[key] === 'number') nextDrafts[key] = String(updates[key]! / scale);
    }
    if (input.config && !input.drafts) {
      buildSpiceDeck(schematic, {
        ...(curatedCircuit ? initial : nextSelection),
        ...Object.fromEntries(
          numericFields
            .filter(([key]) => !curatedCircuit || key === 'stop' || key === 'step')
            .map(([key, , scale]) => [
              key,
              nextDrafts[key].trim() ? Number(nextDrafts[key]) * scale : NaN,
            ]),
        ),
      } as TransientConfig);
    }
    if (input.keepFullWaveforms !== undefined) {
      storageEdited.current = true;
      setKeepFullWaveforms(input.keepFullWaveforms);
      if (!input.config && !input.drafts) return afterRender(signal);
    }
    clearRunError();
    if (
      Object.keys(nextSelection).some(
        (key) =>
          nextSelection[key as keyof TransientConfig] !== selection[key as keyof TransientConfig],
      ) ||
      numericFields.some(([key]) => nextDrafts[key] !== drafts[key])
    ) {
      settingsEdited.current = true;
      restoreSuppressed.current = false;
      loadControl.current?.abort();
    }
    setSelection(nextSelection);
    setDrafts(nextDrafts);
    return afterRender(signal);
  }
  async function configureProbes(input: SimulationProbesInput, signal: AbortSignal) {
    if (sourcePending) throw new Error('Apply Source edits before changing probes.');
    if (input.target) {
      const target = input.target;
      if (!probeIds.has(target.id)) throw new Error('Choose a probe target in this project.');
    }
    if (input.selected?.some((vector) => !result?.traces.some((trace) => trace.vector === vector)))
      throw new Error('Choose waveform vectors from the current simulation result.');
    if ('target' in input) {
      setRequestedProbe(input.target ? { source, target: input.target } : null);
      if (!input.target) setRestoredWaveformSource(null);
    }
    if (input.selected) setSelected(input.selected);
    return afterRender(signal);
  }
  function canStartSolver() {
    if (sourcePending) return 'Apply Source edits before simulating.';
    if (!visible) return 'Open SPICE before starting a transient run.';
    if (runControl.current) return 'A simulation is already running.';
    return (
      supportError ||
      preview.error ||
      (detecting
        ? 'Solver detection is still running. Retry when detection completes.'
        : status?.available
          ? true
          : status?.error || 'The bundled solver is not ready. Open SPICE and retry.')
    );
  }
  capabilityAdapter.current = {
    available: () => (capabilityHost ? workbenchPluginAvailability(SPICE_PLUGIN_ID) : true),
    canRun: () => {
      const ready = canStartSolver();
      if (
        ready === true &&
        (loadingSaved || (loadControl.current && !loadControl.current.signal.aborted))
      )
        return 'Wait for the saved simulation lookup to finish before running.';
      return ready;
    },
    read: () => readSimulationContext(),
    configure,
    probes: configureProbes,
    run,
    cancel: () => {
      const control = runControl.current;
      if (control && !control.signal.aborted) control.abort('stop');
      return { cancelled: !!control };
    },
  };
  useLayoutEffect(() => {
    if (agentContextRef) agentContextRef.current = readSimulationContext;
    for (const waiter of renderWaiters.current.splice(0)) {
      waiter.signal.removeEventListener('abort', waiter.abort);
      if (waiter.signal.aborted) waiter.reject(new Error('Simulation command cancelled.'));
      else waiter.resolve(readSimulationContext());
    }
  });
  useLayoutEffect(
    () =>
      registerSimulationCapabilities(host, {
        available: () => capabilityAdapter.current!.available(),
        canRun: () => capabilityAdapter.current!.canRun(),
        read: () => capabilityAdapter.current!.read(),
        configure: (input, signal) => capabilityAdapter.current!.configure(input, signal),
        probes: (input, signal) => capabilityAdapter.current!.probes(input, signal),
        run: (signal, actor) => capabilityAdapter.current!.run(signal, actor),
        cancel: () => capabilityAdapter.current!.cancel(),
      }),
    [host],
  );
  useEffect(() => {
    host.emit('simulation.changed', {
      circuitId: schematic.id,
      basis,
      visible,
      running,
      detecting,
      sourcePending,
      selected,
      error: settingsError,
    });
  }, [
    host,
    schematic.id,
    basis,
    visible,
    running,
    detecting,
    loadingSaved,
    sourcePending,
    selected,
    settingsError,
    keepFullWaveforms,
    config,
    resultKey,
  ]);
  useEffect(() => {
    return () => {
      if (agentContextRef) agentContextRef.current = null;
      for (const waiter of renderWaiters.current.splice(0)) {
        waiter.signal.removeEventListener('abort', waiter.abort);
        waiter.reject(new Error('Simulation closed.'));
      }
    };
  }, [agentContextRef]);
  function executeSimulation(id: string, input: unknown = {}) {
    void host
      .execute(id, input, { actor: 'human' })
      .catch((failure) => setError((failure as Error).message));
  }
  return (
    <>
      {settingsHost.current &&
        createPortal(
          <section
            className="simulation-settings"
            aria-label="Simulation settings"
            hidden={!visible}
          >
            <header className="editor-dock-header editor-plugin-header">
              <h2>SPICE</h2>
              {onCloseSettings && (
                <button
                  className="tool-button"
                  aria-label="Close simulation settings"
                  title="Close"
                  onClick={() =>
                    host.catalog().some((entry) => entry.id === 'simulation.hide')
                      ? executeSimulation('simulation.hide')
                      : onCloseSettings()
                  }
                >
                  <X size={17} />
                </button>
              )}
            </header>
            <div className="simulation-settings-body" aria-busy={loadingSaved}>
              {!supportError && (
                <div className="simulation-fields">
                  {(
                    [
                      ['inputId', 'DC input', SPICE_PORT],
                      ['pwmId', 'PWM terminal', SPICE_PORT],
                      ['outputId', 'Output terminal', SPICE_PORT],
                      ['switchId', 'Switch', SPICE_SWITCH],
                      ['currentId', 'Output inductor', 'Device:L'],
                    ] as const
                  )
                    .filter(() => !curatedCircuit)
                    .map(([key, label, lib]) => (
                      <div className="simulation-field" key={key}>
                        <span>{label}</span>
                        <Select
                          label={label}
                          value={selection[key]}
                          options={options(lib)}
                          disabled={running}
                          onChange={(value) => {
                            executeSimulation('simulation.configure', { config: { [key]: value } });
                          }}
                        />
                      </div>
                    ))}
                  {numericFields
                    .filter(([key]) => (curatedCircuit ? key === 'stop' || key === 'step' : true))
                    .map(([key, label]) => (
                      <label className="simulation-field" key={key}>
                        <span>{quantityLabel(label)}</span>
                        <QuantityInput
                          unit={quantityUnitFromLabel(label)}
                          aria-label={label}
                          type="text"
                          inputMode="decimal"
                          value={drafts[key]}
                          disabled={running}
                          onValueChange={(inputValue) => {
                            executeSimulation('simulation.configure', {
                              drafts: { [key]: inputValue },
                            });
                          }}
                        />
                      </label>
                    ))}
                </div>
              )}
              {!supportError && fileId && (
                <div className="editor-filter-grid simulation-storage">
                  <label>
                    <input
                      type="checkbox"
                      checked={keepFullWaveforms}
                      aria-description={
                        keepFullWaveforms
                          ? 'Full samples for Power Integrity can use several GB.'
                          : 'Compact curves retain peaks and endpoints.'
                      }
                      disabled={running || loadingSaved || sourcePending}
                      onChange={(event) =>
                        executeSimulation('simulation.configure', {
                          keepFullWaveforms: event.currentTarget.checked,
                        })
                      }
                    />
                    Keep full waveforms
                  </label>
                  {!keepFullWaveforms && result && storedResult?.full && (
                    <span role="status">
                      Run will replace the full waveforms with sampled curves.
                    </span>
                  )}
                </div>
              )}
              {!!libraries?.length && (
                <section className="simulation-project-models" aria-label="Project models">
                  <h3>Project models</h3>
                  <ul>
                    {libraries.map(({ id, file, sha256 }) => (
                      <li key={id} title={`SHA-256 ${sha256}`}>
                        {file}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {result && storedResult?.restored && !running && (
                <p className="simulation-restored" role="status">
                  <CircleCheck aria-hidden size={14} />
                  Saved result loaded
                </p>
              )}
              {canRestoreTiming && (
                <button
                  className="dialog-button secondary"
                  title={`Duration ${formatted(initial.stop * 1000)} ms, max. time step ${formatted(initial.step * 1000000)} µs`}
                  disabled={running || sourcePending}
                  onClick={() => {
                    executeSimulation('simulation.configure', {
                      config: { stop: initial.stop, step: initial.step },
                    });
                  }}
                >
                  Reset
                </button>
              )}
            </div>
            <footer className="simulation-settings-footer">
              {settingsError && (
                <p className="simulation-error" role="alert">
                  {settingsError}
                </p>
              )}
              {visible && loadingSaved && (
                <SavedResultLoading analysis="spice" stage={savedResultStage} />
              )}
              {running ? (
                <FooterAction
                  label="Stop"
                  icon={Square}
                  variant="quiet"
                  onClick={() => {
                    executeSimulation('simulation.cancel');
                  }}
                />
              ) : (
                <FooterAction
                  label="Run"
                  icon={RunIcon}
                  variant="quiet"
                  disabled={
                    !preview.deck ||
                    !status?.available ||
                    detecting ||
                    loadingSaved ||
                    sourcePending
                  }
                  onClick={() => executeSimulation('simulation.run')}
                />
              )}
            </footer>
          </section>,
          settingsHost.current,
        )}
      {waveformHost.current &&
        createPortal(
          <SimulationWaveforms
            owner={waveformOwner}
            capabilityHost={host}
            capabilityAvailability={() => capabilityAdapter.current?.available() ?? false}
            visible={visible && waveformOpen}
            result={sourcePending ? null : result}
            selected={selected}
            onSelected={(selected) => executeSimulation('simulation.probes', { selected })}
            frequency={curatedCircuit ? null : (runConfig ?? config).frequency}
            running={running}
            stopped={stopped}
            resultKey={resultKey}
            duration={(runConfig ?? config).stop}
            presentationRef={waveformPresentation}
            message={
              sourcePending
                ? 'Apply Source edits before simulating.'
                : loadingSaved && !result
                  ? 'Loading saved simulation…'
                  : probeMessage
            }
          />,
          waveformHost.current,
        )}
    </>
  );
}
