'use client';
import QuantityInput from '../../../components/QuantityInput';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { Crosshair, Download, Eye, Layers2, Play, RefreshCw, Square, X } from 'lucide-react';
import { createCapabilityHost, type CapabilityHost } from '@/api/capabilities';
import { api } from '@/lib/bridge';
import { saveDrawingPNG } from '@/lib/drawing-export';
import { serializeProject, type Project } from '@/lib/project';
import {
  defaultThermalConfig,
  prepareThermalModel,
  validateThermalConfig,
  validateThermalResult,
  validateThermalSpiceImport,
  type ThermalConfig,
  type ThermalResult,
} from '@/plugins/layout-thermal/domain/thermal';
import {
  registerThermalCapabilities,
  type ThermalCapabilityAdapter,
  type ThermalConfigurationInput,
  type ThermalHeatInput,
  type ThermalPresentation,
} from '@/plugins/layout-thermal/renderer/thermal-capabilities';
import {
  closestThermalNode,
  pointOnThermalSurface,
  thermalColor,
  thermalSurface,
  type ThermalProbe,
} from '@/plugins/layout-thermal/domain/thermal-view';
import { THERMAL_PLUGIN_ID } from '../../catalog.mjs';
import { usesBrowserWorkbenchPlugins, workbenchPluginAvailability } from '@/lib/workbench-plugins';
import {
  agentThermalContext,
  type AgentThermalContext,
  type AgentThermalState,
} from '@/context/agent-thermal-context';
import Select from '../../../components/Select';
import ThermalField from './ThermalField';
import AnalysisComponents from '../../../components/AnalysisComponents';
import SavedResultLoading, {
  type SavedResultLoadingStage,
} from '../../../components/SavedResultLoading';
import { paintAnalysisLoading } from '@/lib/analysis-loading';
import { ThermalResultStatistics, type ThermalLayoutPresentation } from './ThermalLayoutResults';
import styles from './ThermalSimulation.module.css';

type SolverStatus = NonNullable<AgentThermalState['solver']>;
type Session = {
  config: ThermalConfig | null;
  resultConfig: ThermalConfig | null;
  result: ThermalResult | null;
  resultSource: string;
  probe: ThermalProbe | null;
  presentation: ThermalPresentation;
  status: AgentThermalState['status'];
  solver: SolverStatus | null;
  error: string;
};
const fields = [
  ['ambientC', 'Ambient', '°C'],
  ['top', 'Front convection', 'W/m²·K'],
  ['bottom', 'Back convection', 'W/m²·K'],
  ['edge', 'Edge convection', 'W/m²·K'],
  ['dielectricConductivity', 'Dielectric conductivity', 'W/m·K'],
  ['copperConductivity', 'Copper conductivity', 'W/m·K'],
  ['viaPlatingMm', 'Via plating', 'mm'],
  ['meshSizeMm', 'Mesh size', 'mm'],
] as const;
const meshPresets = [
  { value: '4', label: 'Coarse · 4 mm' },
  { value: '2', label: 'Standard · 2 mm' },
  { value: '1', label: 'Fine · 1 mm' },
  { value: '0.5', label: 'Very fine · 0.5 mm' },
];
const formatted = (value: number) => Number(value.toPrecision(6)).toString();
const temperature = (value: number) => `${value.toFixed(2)} °C`;
function draftsFor(config: ThermalConfig | null): Record<string, string> {
  if (!config) return {};
  return Object.fromEntries([
    ...fields.map(([key]) => [
      key,
      formatted(
        key === 'top' || key === 'bottom' || key === 'edge' ? config.convection[key] : config[key],
      ),
    ]),
    ...config.copperThicknessMm.map((value, index) => [`copper:${index}`, formatted(value)]),
    ...config.heatSources.map((source) => [
      `power:${source.footprintId}`,
      formatted(source.powerW),
    ]),
  ]);
}

export default function ThermalSimulation({
  project,
  fileId,
  visible,
  spiceAvailable = true,
  sourcePending,
  capabilityHost,
  onClose,
  agentContextRef,
  docked = false,
  onPresentationChange,
  onLocateFootprint,
}: {
  project: Project;
  fileId?: string;
  visible: boolean;
  spiceAvailable?: boolean;
  sourcePending: boolean;
  capabilityHost?: CapabilityHost;
  onClose?: () => void;
  agentContextRef?: RefObject<((includeResult?: boolean) => AgentThermalContext) | null>;
  docked?: boolean;
  onPresentationChange?: (presentation: ThermalLayoutPresentation | null) => void;
  onLocateFootprint?: (footprintId: string) => boolean;
}) {
  const [localHost] = useState(createCapabilityHost);
  const host = capabilityHost ?? localHost;
  const composing = useRef(false);
  const componentDisclosures = useRef<ReadonlySet<string>>(new Set());
  const components = useMemo(
    () =>
      (project.pcb?.footprints ?? []).map((footprint) => {
        const part = project.schematic.parts.find((part) => part.id === footprint.symbolId);
        return {
          id: footprint.id,
          reference: footprint.reference || part?.ref || footprint.id.slice(0, 8),
        };
      }),
    [project.pcb?.footprints, project.schematic.parts],
  );
  const source = useMemo(() => serializeProject(project), [project]);
  const initial = useMemo(
    () =>
      project.pcb
        ? {
            ...defaultThermalConfig(project.pcb),
            heatSources: project.pcb.footprints.map((footprint) => ({
              footprintId: footprint.id,
              powerW: 0,
            })),
          }
        : null,
    [project.pcb],
  );
  const [session, setSession] = useState<Session>(() => ({
    config: initial,
    resultConfig: null,
    result: null,
    resultSource: '',
    probe: null,
    presentation: { surface: 'front', shown: true, outlinesShown: true, probing: false },
    status: 'idle',
    solver: null,
    error: '',
  }));
  const current = useRef(session);
  const [drafts, setDrafts] = useState(() => draftsFor(initial));
  const browserPlugins = usesBrowserWorkbenchPlugins();
  const [heatInput, setHeatInput] = useState<ThermalHeatInput>(() =>
    spiceAvailable && !browserPlugins ? 'spice' : 'manual',
  );
  const {
    surface,
    shown: layoutShown,
    outlinesShown,
    probing: layoutProbing,
  } = session.presentation;
  const heatInputRef = useRef(heatInput);
  heatInputRef.current = heatInput;
  const [importingSpice, setImportingSpice] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [savedResultStage, setSavedResultStage] = useState<SavedResultLoadingStage>('reading');
  const draftRef = useRef(drafts);
  draftRef.current = drafts;
  const origin = useRef({ source, sourcePending, visible, project, fileId, spiceAvailable });
  origin.current = { source, sourcePending, visible, project, fileId, spiceAvailable };
  const runControl = useRef<AbortController | null>(null);
  const detectControl = useRef<AbortController | null>(null);
  const loadControl = useRef<AbortController | null>(null);
  const spiceControl = useRef<AbortController | null>(null);
  const configurationEdited = useRef(false);
  const adapterRef = useRef<ThermalCapabilityAdapter | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const renderedMapResult = useRef<ThermalResult | null>(null);
  const gradientId = useId().replaceAll(':', '');
  const update = useCallback((change: Partial<Session>) => {
    current.current = { ...current.current, ...change };
    setSession(current.current);
  }, []);
  function readContext(includeResult = true) {
    const state = current.current;
    const active = origin.current;
    const fresh = includeResult && !active.sourcePending && state.resultSource === active.source;
    return agentThermalContext({
      boardId: active.project.pcb?.id ?? null,
      visible: active.visible,
      sourcePending: active.sourcePending,
      status: state.status,
      settings: state.config,
      resultSettings: fresh ? state.resultConfig : null,
      surface: state.presentation.surface,
      probe: fresh ? state.probe : null,
      error: state.error,
      solver: state.solver,
      result: fresh ? state.result : null,
    });
  }
  function read() {
    const active = origin.current;
    const state = current.current;
    return {
      ...readContext(),
      heatInput: heatInputRef.current,
      presentation: {
        ...state.presentation,
        probing:
          active.visible &&
          !active.sourcePending &&
          state.resultSource === active.source &&
          state.presentation.probing,
      },
    };
  }
  function parsedDrafts() {
    const board = origin.current.project.pcb;
    const config = current.current.config;
    if (!board || !config) throw new Error('This project has no PCB Layout to simulate.');
    const draft = draftRef.current;
    const number = (key: string) => (draft[key]?.trim() ? Number(draft[key]) : NaN);
    return validateThermalConfig(
      {
        ...config,
        ...Object.fromEntries(
          fields
            .filter(([key]) => !['top', 'bottom', 'edge'].includes(key))
            .map(([key]) => [key, number(key)]),
        ),
        convection: { top: number('top'), bottom: number('bottom'), edge: number('edge') },
        copperThicknessMm: board.layers.map((_, i) => number(`copper:${i}`)),
        heatSources: board.footprints.map((footprint) => ({
          footprintId: footprint.id,
          powerW: config.spiceSource
            ? (config.heatSources.find((source) => source.footprintId === footprint.id)?.powerW ??
              0)
            : number(`power:${footprint.id}`),
        })),
      },
      board,
    );
  }
  function cancelLookup() {
    loadControl.current?.abort();
    loadControl.current = null;
    setLoadingSaved(false);
  }
  function setDraftConfig(config: ThermalConfig, edited = true) {
    if (edited) {
      configurationEdited.current = true;
      cancelLookup();
    }
    const nextDrafts = {
      ...Object.fromEntries(
        (origin.current.project.pcb?.footprints ?? []).map((footprint) => [
          `power:${footprint.id}`,
          '0',
        ]),
      ),
      ...draftsFor(config),
    };
    draftRef.current = nextDrafts;
    setDrafts(nextDrafts);
    update({ config, error: '' });
    if (config.spiceSource) {
      heatInputRef.current = 'spice';
      setHeatInput('spice');
    } else if (!edited) {
      heatInputRef.current = 'manual';
      setHeatInput('manual');
    }
  }
  function canConfigure(): true | string {
    const active = origin.current;
    if (!active.visible || active.sourcePending || !active.project.pcb)
      return 'Open Layout Thermal and apply Source edits before changing its settings.';
    return runControl.current ? 'Stop the thermal run before changing its settings.' : true;
  }
  async function configure(input: ThermalConfigurationInput, signal: AbortSignal) {
    signal.throwIfAborted();
    const allowed = canConfigure();
    if (allowed !== true) throw new Error(allowed);
    const active = origin.current;
    if (input.heatInput === 'spice' && (browserPlugins || !active.spiceAvailable))
      throw new Error('SPICE heat input requires enabled desktop SPICE Simulation.');
    const suppliedSources = input.config?.heatSources !== undefined;
    const suppliedProvenance = input.config?.spiceSource !== undefined;
    if (input.heatInput === 'manual' && suppliedProvenance)
      throw new Error('Manual heat input cannot include SPICE provenance.');
    if (input.heatInput === 'spice' && suppliedSources && !suppliedProvenance)
      throw new Error('Use SPICE import to load SPICE heat sources.');
    const merged = { ...current.current.config, ...input.config };
    const mode = input.heatInput ?? (suppliedSources && !suppliedProvenance ? 'manual' : undefined);
    if (mode === 'manual') delete merged.spiceSource;
    const config = validateThermalConfig(merged, active.project.pcb ?? undefined);
    cancelSpiceImport();
    if (input.config) setDraftConfig(config);
    else {
      configurationEdited.current = true;
      cancelLookup();
      update({ config, error: '' });
    }
    if (mode) {
      heatInputRef.current = mode;
      setHeatInput(mode);
    }
    return read();
  }
  function cancelSpiceImport() {
    spiceControl.current?.abort();
    spiceControl.current = null;
    setImportingSpice(false);
  }
  function canImportSpice(): true | string {
    const active = origin.current;
    if (!active.spiceAvailable)
      return 'Install and enable SPICE Simulation in Plugins > Marketplace.';
    if (!active.visible || active.sourcePending || !active.project.pcb)
      return 'Open Layout Thermal and apply Source edits before loading SPICE heat sources.';
    if (!active.fileId)
      return 'Save this project and complete its SPICE simulation before loading heat sources.';
    if (runControl.current) return 'Stop the thermal run before loading SPICE heat sources.';
    if (spiceControl.current) return 'SPICE heat sources are already loading.';
    return true;
  }
  async function importSpice(_input: unknown, signal: AbortSignal, onImported?: () => void) {
    const allowed = canImportSpice();
    if (allowed !== true) throw new Error(allowed);
    const active = origin.current;
    const config = parsedDrafts();
    const control = new AbortController();
    const cancel = () => control.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) control.abort();
    configurationEdited.current = true;
    cancelLookup();
    spiceControl.current = control;
    setImportingSpice(true);
    update({ error: '' });
    try {
      const response = await api('thermal/spice-sources', {
        method: 'POST',
        body: JSON.stringify({ source: active.source, fileId: active.fileId }),
        signal: control.signal,
      });
      const body = await response.json();
      if (
        control.signal.aborted ||
        spiceControl.current !== control ||
        origin.current.source !== active.source ||
        origin.current.fileId !== active.fileId ||
        origin.current.sourcePending ||
        !origin.current.visible ||
        !origin.current.spiceAvailable
      )
        return read();
      const imported = validateThermalSpiceImport(body, active.project.pcb!);
      setDraftConfig(
        validateThermalConfig(
          { ...config, heatSources: imported.heatSources, spiceSource: imported.spiceSource },
          active.project.pcb!,
        ),
      );
      onImported?.();
      return read();
    } catch (error) {
      if (!control.signal.aborted && spiceControl.current === control) throw error;
      return read();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (spiceControl.current === control) {
        spiceControl.current = null;
        setImportingSpice(false);
      }
    }
  }
  async function detect() {
    detectControl.current?.abort();
    const control = new AbortController();
    detectControl.current = control;
    update({ status: 'detecting' });
    try {
      const data = (await (
        await api('thermal/status', { signal: control.signal })
      ).json()) as SolverStatus;
      if (!control.signal.aborted && origin.current.visible) {
        if (typeof data.available !== 'boolean')
          throw new Error('The thermal solver status is invalid. Restart OpenPE and retry.');
        const solver = {
          available: data.available,
          ...(typeof data.gmsh === 'string' ? { gmsh: data.gmsh } : {}),
          ...(typeof data.elmer === 'string' ? { elmer: data.elmer } : {}),
          ...(typeof data.error === 'string' && data.error ? { error: data.error } : {}),
        };
        update({
          solver,
          status: runControl.current
            ? 'running'
            : data.available
              ? current.current.result
                ? 'completed'
                : 'idle'
              : 'unavailable',
        });
      }
    } catch (error) {
      if (!control.signal.aborted)
        update({
          solver: { available: false, error: (error as Error).message },
          status: runControl.current ? 'running' : 'unavailable',
        });
    } finally {
      if (detectControl.current === control) detectControl.current = null;
    }
  }
  async function run(signal: AbortSignal) {
    const active = origin.current;
    if (!active.visible || active.sourcePending || !active.project.pcb)
      throw new Error('Open Layout Thermal and apply Source edits before running.');
    if (runControl.current) throw new Error('A thermal run is already active.');
    if (spiceControl.current) throw new Error('Wait for SPICE heat sources to finish loading.');
    if (heatInputRef.current === 'spice' && !active.spiceAvailable)
      throw new Error(
        'Enable SPICE Simulation or choose Manual heat input before running Layout Thermal.',
      );
    if (detectControl.current)
      throw new Error('Solver detection is still running. Retry when detection completes.');
    if (heatInputRef.current === 'spice') {
      let imported = false;
      await importSpice({}, signal, () => {
        imported = true;
      });
      if (
        !imported ||
        signal.aborted ||
        origin.current.source !== active.source ||
        origin.current.fileId !== active.fileId ||
        origin.current.sourcePending ||
        !origin.current.visible ||
        !origin.current.spiceAvailable ||
        heatInputRef.current !== 'spice' ||
        !current.current.config?.spiceSource
      )
        return read();
    }
    if (signal.aborted) return read();
    const config = parsedDrafts();
    const expected = prepareThermalModel(active.project.pcb, config).basis;
    setDraftConfig(config);
    const control = new AbortController();
    const cancel = () => control.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) control.abort();
    runControl.current = control;
    update({
      status: 'running',
      result: null,
      resultConfig: null,
      resultSource: '',
      probe: null,
      presentation: { ...current.current.presentation, probing: false },
      error: '',
    });
    try {
      const response = await api('thermal/run', {
        method: 'POST',
        body: JSON.stringify({
          source: active.source,
          config,
          ...(active.fileId ? { fileId: active.fileId } : {}),
        }),
        signal: control.signal,
      });
      const body = await response.json();
      if (
        control.signal.aborted ||
        runControl.current !== control ||
        origin.current.source !== active.source ||
        origin.current.fileId !== active.fileId ||
        origin.current.sourcePending ||
        !origin.current.visible
      )
        return read();
      const result = validateThermalResult(body.result);
      if (result.basis !== expected)
        throw new Error(
          'The thermal result does not match the requested board and settings. Run again.',
        );
      update({ result, resultConfig: config, resultSource: active.source, status: 'completed' });
      return read();
    } catch (error) {
      if (runControl.current === control && origin.current.source === active.source) {
        update(
          control.signal.aborted
            ? { status: 'stopped', error: '' }
            : { status: 'failed', error: (error as Error).message },
        );
      }
      if (!control.signal.aborted) throw error;
      return read();
    } finally {
      signal.removeEventListener('abort', cancel);
      if (runControl.current === control) runControl.current = null;
    }
  }
  function canPresent(): true | string {
    const active = origin.current;
    const state = current.current;
    return (
      (active.visible &&
        !active.sourcePending &&
        !!state.result &&
        state.resultSource === active.source) ||
      'Open a current completed Layout Thermal result.'
    );
  }
  function present(input: Partial<ThermalPresentation>, signal: AbortSignal) {
    signal.throwIfAborted();
    const allowed = canPresent();
    if (allowed !== true) throw new Error(allowed);
    const { surface, ...layout } = input;
    if (Object.keys(layout).length && !onPresentationChange)
      throw new Error('Layout temperature overlay controls require the docked Layout view.');
    const { presentation, probe } = current.current;
    const next = { ...presentation, ...input };
    if (!next.shown && input.probing)
      throw new Error('Show the Layout temperature field before enabling probe mode.');
    if (!next.shown) next.probing = false;
    update({
      presentation: next,
      probe: surface && surface !== presentation.surface ? null : probe,
    });
    return { ...next };
  }
  function canExport(): true | string {
    if (!window.openpe) return 'Use the desktop app to export a PNG.';
    const allowed = canPresent();
    if (allowed !== true) return allowed;
    const svg = svgRef.current;
    const { presentation, probe, result } = current.current;
    return (
      (renderedMapResult.current === result &&
        svg?.dataset.thermalSurface === presentation.surface &&
        svg.dataset.thermalProbe === String(probe?.node ?? '')) ||
      'Wait for the current thermal map to finish rendering before exporting.'
    );
  }
  async function exportImage(signal: AbortSignal) {
    signal.throwIfAborted();
    const allowed = canExport();
    if (allowed !== true) throw new Error(allowed);
    const svg = svgRef.current!;
    const captured = origin.current;
    const result = current.current.result;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.style.removeProperty('display');
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', '1400');
    copy.setAttribute('height', '1100');
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' }),
    );
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () =>
          reject(new Error('The temperature map could not be rendered for PNG export.'));
        image.src = url;
      });
      signal.throwIfAborted();
      if (
        canPresent() !== true ||
        origin.current.source !== captured.source ||
        origin.current.fileId !== captured.fileId ||
        current.current.result !== result
      )
        throw new Error('The thermal result changed. Export the current map again.');
      const canvas = document.createElement('canvas');
      canvas.width = 1400;
      canvas.height = 1100;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('PNG export is unavailable.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const name = await saveDrawingPNG(
        { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height },
        `${captured.project.name || captured.project.schematic.title}-thermal`,
      );
      return { exported: name !== null, name };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  adapterRef.current = {
    available: () => (capabilityHost ? workbenchPluginAvailability(THERMAL_PLUGIN_ID) : true),
    canConfigure,
    canPresent,
    canExport,
    canRun: () =>
      !origin.current.visible
        ? 'Open Layout Thermal before running.'
        : origin.current.sourcePending
          ? 'Apply Source edits before running Layout Thermal.'
          : !origin.current.project.pcb
            ? 'This project has no PCB Layout to simulate.'
            : runControl.current
              ? 'A thermal run is already active.'
              : spiceControl.current
                ? 'Wait for SPICE heat sources to finish loading.'
                : heatInputRef.current === 'spice' && !origin.current.spiceAvailable
                  ? 'Enable SPICE Simulation or choose Manual heat input before running Layout Thermal.'
                  : detectControl.current
                    ? 'Solver detection is still running. Retry when detection completes.'
                    : current.current.solver?.available
                      ? true
                      : current.current.solver?.error ||
                        'The bundled thermal solvers are not ready. Open Layout Thermal and retry.',
    read,
    configure,
    canImport: canImportSpice,
    importSpice,
    run,
    exportImage,
    present,
    cancel: () => {
      const control = runControl.current;
      const importing = spiceControl.current;
      control?.abort();
      cancelSpiceImport();
      return { cancelled: !!control || !!importing };
    },
    probe: async ({ point }, signal) => {
      if (signal.aborted) throw new Error('Thermal probe cancelled.');
      if (!point) update({ probe: null });
      else {
        const state = current.current;
        if (
          !state.result ||
          state.resultSource !== origin.current.source ||
          origin.current.sourcePending
        )
          throw new Error('Run Layout Thermal before probing board temperatures.');
        update({ probe: closestThermalNode(state.result, point, state.presentation.surface) });
      }
      return read();
    },
  };
  useLayoutEffect(
    () =>
      registerThermalCapabilities(host, {
        available: () => adapterRef.current!.available(),
        canRun: () => adapterRef.current!.canRun(),
        canConfigure: () => adapterRef.current!.canConfigure(),
        canPresent: () => adapterRef.current!.canPresent(),
        canExport: () => adapterRef.current!.canExport(),
        read: () => adapterRef.current!.read(),
        configure: (input, signal) => adapterRef.current!.configure(input, signal),
        canImport: () => adapterRef.current!.canImport!(),
        importSpice: (input, signal) => adapterRef.current!.importSpice!(input, signal),
        run: (signal) => adapterRef.current!.run(signal),
        cancel: () => adapterRef.current!.cancel(),
        probe: (input, signal) => adapterRef.current!.probe(input, signal),
        present: (input, signal) => adapterRef.current!.present(input, signal),
        exportImage: (signal) => adapterRef.current!.exportImage(signal),
      }),
    [host],
  );
  useLayoutEffect(() => {
    if (agentContextRef) agentContextRef.current = readContext;
  });
  useEffect(
    () => () => {
      runControl.current?.abort();
      detectControl.current?.abort();
      loadControl.current?.abort();
      spiceControl.current?.abort();
      if (agentContextRef) agentContextRef.current = null;
      if (!capabilityHost) localHost.dispose();
    },
    [agentContextRef, capabilityHost, localHost],
  );
  useEffect(() => {
    if (visible) void detect();
    else {
      runControl.current?.abort();
      detectControl.current?.abort();
      cancelLookup();
      cancelSpiceImport();
      if (current.current.presentation.probing)
        update({ presentation: { ...current.current.presentation, probing: false } });
      if (current.current.status === 'running' || current.current.status === 'detecting')
        update({ status: current.current.result ? 'completed' : 'idle' });
    }
  }, [visible]);
  useEffect(() => {
    runControl.current?.abort();
    runControl.current = null;
    cancelLookup();
    cancelSpiceImport();
    const old = current.current.config;
    const retained = old ? { ...old } : null;
    if (retained) delete retained.spiceSource;
    const next =
      initial && old
        ? {
            ...retained!,
            copperThicknessMm: initial.copperThicknessMm.map(
              (fallback, i) => old.copperThicknessMm[i] ?? fallback,
            ),
            heatSources: initial.heatSources.map(
              (item) =>
                (old.spiceSource
                  ? undefined
                  : old.heatSources.find((source) => source.footprintId === item.footprintId)) ??
                item,
            ),
          }
        : initial;
    update({
      config: next,
      result: null,
      resultConfig: null,
      resultSource: '',
      probe: null,
      presentation: { ...current.current.presentation, probing: false },
      status: current.current.solver?.available
        ? 'idle'
        : current.current.status === 'detecting'
          ? 'detecting'
          : 'unavailable',
      error: '',
    });
    const nextDrafts = draftsFor(next);
    draftRef.current = nextDrafts;
    setDrafts(nextDrafts);
  }, [source, sourcePending, initial, fileId]);
  useEffect(() => {
    if (!spiceAvailable) {
      cancelSpiceImport();
      if (current.current.config?.spiceSource) runControl.current?.abort();
    }
  }, [spiceAvailable]);
  useEffect(() => {
    if (
      !visible ||
      sourcePending ||
      !fileId ||
      !session.solver?.available ||
      current.current.result ||
      runControl.current
    )
      return;
    const active = origin.current;
    let config: ThermalConfig | undefined;
    if (configurationEdited.current) {
      try {
        config = parsedDrafts();
        prepareThermalModel(active.project.pcb!, config);
      } catch {
        return;
      }
    }
    const control = new AbortController();
    loadControl.current = control;
    setSavedResultStage('reading');
    setLoadingSaved(true);
    void (async () => {
      try {
        await paintAnalysisLoading(control.signal);
        const response = await api('thermal/result', {
          method: 'POST',
          signal: control.signal,
          body: JSON.stringify({ source: active.source, fileId, ...(config ? { config } : {}) }),
        });
        control.signal.throwIfAborted();
        if (loadControl.current !== control) return;
        setSavedResultStage('preparing');
        await paintAnalysisLoading(control.signal);
        const body = await response.json();
        if (
          control.signal.aborted ||
          loadControl.current !== control ||
          origin.current.source !== active.source ||
          origin.current.fileId !== active.fileId ||
          origin.current.sourcePending ||
          !origin.current.visible ||
          runControl.current ||
          !body.result
        )
          return;
        const restoredConfig = validateThermalConfig(body.config, active.project.pcb!);
        const result = validateThermalResult(body.result);
        if (result.basis !== prepareThermalModel(active.project.pcb!, restoredConfig).basis)
          throw new Error('The saved thermal result does not match this PCB and its settings.');
        setDraftConfig(restoredConfig, false);
        update({
          result,
          resultConfig: restoredConfig,
          resultSource: active.source,
          probe: null,
          status: 'completed',
        });
      } catch (failure) {
        if (!control.signal.aborted && origin.current.source === active.source)
          update({ error: (failure as Error).message });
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
  }, [visible, source, sourcePending, fileId, session.solver?.available]);
  useEffect(() => {
    host.emit('thermal.changed', {
      boardId: project.pcb?.id ?? null,
      visible,
      sourcePending,
      status: session.status,
      error: session.error,
      surface,
      heatInput,
      presentation: session.presentation,
      hasResult: !!session.result,
    });
  }, [
    host,
    project.pcb?.id,
    visible,
    sourcePending,
    session.status,
    session.error,
    surface,
    heatInput,
    session.presentation,
    session.result,
  ]);
  const execute = useCallback(
    (id: string, input: unknown = {}) => {
      if (composing.current) return;
      void host
        .execute(id, input, { actor: 'human' })
        .catch((error) => update({ error: (error as Error).message }));
    },
    [host, update],
  );
  function applyDrafts() {
    if (!origin.current.visible || origin.current.sourcePending || composing.current) return;
    try {
      const config = parsedDrafts();
      if (heatInputRef.current === 'spice' && !config.spiceSource) {
        const { heatSources: _heatSources, ...settings } = config;
        execute('thermal.configure', { config: settings });
      } else execute('thermal.configure', { config });
    } catch (error) {
      update({ error: (error as Error).message });
    }
  }
  function changeMeshResolution(value: string) {
    if (
      !origin.current.visible ||
      origin.current.sourcePending ||
      composing.current ||
      runControl.current ||
      !meshPresets.some((preset) => preset.value === value)
    )
      return;
    configurationEdited.current = true;
    cancelLookup();
    cancelSpiceImport();
    const next = { ...draftRef.current, meshSizeMm: value };
    draftRef.current = next;
    setDrafts(next);
    applyDrafts();
  }
  function field(key: string, label: string, unit: string, collapsed = false, inputOnly = false) {
    const power = key.startsWith('power:');
    const draft = drafts[key] ?? '';
    const input = (
      <QuantityInput
        unit={unit}
        autoScale={power}
        precision={power ? 3 : undefined}
        type="text"
        inputMode="decimal"
        aria-label={`${label} (${unit})`}
        aria-invalid={
          (power && (!draft.trim() || !Number.isFinite(Number(draft)) || Number(draft) < 0)) ||
          undefined
        }
        title={drafts[key]}
        value={draft}
        disabled={
          !visible ||
          sourcePending ||
          collapsed ||
          session.status === 'running' ||
          (key.startsWith('power:') && heatInput === 'spice')
        }
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onValueChange={(inputValue) => {
          if (!visible || sourcePending || collapsed || session.status === 'running') return;
          configurationEdited.current = true;
          cancelLookup();
          cancelSpiceImport();
          setDrafts((previous) => ({ ...previous, [key]: inputValue }));
        }}
        onBlur={applyDrafts}
        onKeyDown={(event) => {
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          ) {
            event.stopPropagation();
            return;
          }
          if (event.key === 'Enter') {
            event.currentTarget.blur();
            event.stopPropagation();
          }
        }}
      />
    );
    const control = input;
    return inputOnly ? (
      control
    ) : (
      <label className={styles.field} key={key}>
        <span>{label}</span>
        {control}
      </label>
    );
  }
  const result = !sourcePending && session.resultSource === source ? session.result : null;
  useLayoutEffect(() => {
    renderedMapResult.current = svgRef.current ? result : null;
  }, [result, visible]);
  const locateComponent = useCallback(
    (id: string) => {
      const footprint = origin.current.project.pcb?.footprints.find((item) => item.id === id);
      if (!footprint || !onLocateFootprint?.(id)) return false;
      update({
        presentation: { ...current.current.presentation, surface: footprint.side },
        probe: null,
      });
      return true;
    },
    [onLocateFootprint, update],
  );
  const probeAt = useCallback(
    (point: { x: number; y: number } | null) => {
      if (!point) {
        if (current.current.presentation.probing)
          update({ presentation: { ...current.current.presentation, probing: false } });
        return;
      }
      const state = current.current;
      if (
        !state.result ||
        !origin.current.visible ||
        origin.current.sourcePending ||
        state.resultSource !== origin.current.source ||
        !pointOnThermalSurface(state.result, point, state.presentation.surface)
      )
        return;
      void host
        .execute('thermal.probe', { point: { x: point.x, y: point.y } }, { actor: 'human' })
        .catch((error: Error) => {
          update({ error: error.message });
        });
    },
    [host, update],
  );
  const resultControls = useMemo(
    () => (
      <div
        className={styles.resultHeader}
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <strong>Board temperature</strong>
        {onPresentationChange && (
          <>
            <button
              className={`tool-button${layoutShown ? ' active' : ''}`}
              aria-label="Show temperature in Layout"
              title="Show temperature"
              aria-pressed={layoutShown}
              onClick={() =>
                execute('thermal.presentation', { shown: !current.current.presentation.shown })
              }
            >
              <Eye size={16} />
            </button>
            <button
              className={`tool-button${outlinesShown && layoutShown ? ' active' : ''}`}
              aria-label="Show component outlines"
              title="Component outlines"
              aria-pressed={outlinesShown}
              disabled={!layoutShown}
              onClick={() =>
                execute('thermal.presentation', {
                  outlinesShown: !current.current.presentation.outlinesShown,
                })
              }
            >
              <Layers2 size={16} />
            </button>
            <button
              className={`tool-button${layoutProbing && layoutShown ? ' active' : ''}`}
              aria-label="Probe Layout temperature"
              title="Probe temperature"
              aria-pressed={layoutProbing && layoutShown}
              disabled={!layoutShown}
              onClick={() =>
                execute('thermal.presentation', { probing: !current.current.presentation.probing })
              }
            >
              <Crosshair size={16} />
            </button>
          </>
        )}
        <Select
          label="Thermal surface"
          compact
          value={surface}
          options={[
            { value: 'front', label: 'Front' },
            { value: 'back', label: 'Back' },
          ]}
          onChange={(value) => execute('thermal.presentation', { surface: value })}
        />
      </div>
    ),
    [layoutShown, layoutProbing, outlinesShown, surface, onPresentationChange, execute],
  );
  useLayoutEffect(() => {
    onPresentationChange?.(
      visible && result
        ? {
            project,
            fileId,
            result,
            surface,
            probe: session.probe,
            shown: layoutShown,
            outlinesShown,
            probing: layoutShown && layoutProbing,
            probeAt,
            controls: resultControls,
            resultConfig: session.resultConfig,
            onLocateFootprint: onLocateFootprint ? locateComponent : undefined,
          }
        : null,
    );
  }, [
    onPresentationChange,
    visible,
    result,
    project,
    fileId,
    surface,
    session.probe,
    layoutShown,
    outlinesShown,
    layoutProbing,
    probeAt,
    resultControls,
    session.resultConfig,
    onLocateFootprint,
    locateComponent,
  ]);
  useLayoutEffect(() => () => onPresentationChange?.(null), [onPresentationChange]);
  const mesh = useMemo(() => (result ? thermalSurface(result, surface) : null), [result, surface]);
  const bounds = useMemo(() => {
    if (!result) return null;
    return result.points.reduce(
      (bounds, p) => ({
        minX: Math.min(bounds.minX, p.x),
        minY: Math.min(bounds.minY, p.y),
        maxX: Math.max(bounds.maxX, p.x),
        maxY: Math.max(bounds.maxY, p.y),
      }),
      { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
    );
  }, [result]);
  if (!visible) return null;
  const statusText = importingSpice
    ? 'Loading SPICE heat…'
    : session.status === 'running'
      ? 'Meshing and solving…'
      : session.status === 'detecting'
        ? 'Checking solvers…'
        : session.status === 'stopped'
          ? 'Stopped'
          : '';
  const error = sourcePending
    ? 'Apply Source edits before running Layout Thermal.'
    : session.error ||
      session.solver?.error ||
      (!project.pcb ? 'This project has no PCB Layout to simulate.' : '');
  return (
    <section className={styles.panel} data-docked={docked || undefined} aria-label="Layout Thermal">
      <header className={styles.header}>
        <h2>Layout Thermal</h2>
        <span
          role="status"
          className={styles.status}
          aria-description={result?.diagnostics.join('\n') || undefined}
        >
          {statusText}
        </span>
        <button
          className="tool-button"
          aria-label="Close Layout Thermal"
          title="Close"
          onClick={() =>
            host.catalog().some((item) => item.id === 'thermal.hide')
              ? execute('thermal.hide')
              : onClose?.()
          }
        >
          <X size={17} />
        </button>
      </header>
      <div className={styles.body} aria-busy={loadingSaved}>
        {result && mesh && bounds && (
          <div className={styles.result} style={docked ? { display: 'none' } : undefined}>
            {!docked && resultControls}
            <svg
              ref={svgRef}
              className={styles.map}
              style={docked ? { display: 'none' } : undefined}
              viewBox="0 0 420 330"
              role="img"
              data-thermal-surface={surface}
              data-thermal-probe={session.probe?.node ?? ''}
              aria-label={`${surface} board temperature map, minimum ${temperature(result.statistics.minC)}, maximum ${temperature(result.statistics.maxC)}`}
              onClick={(event) => {
                const point = event.currentTarget.createSVGPoint();
                point.x = event.clientX;
                point.y = event.clientY;
                const matrix = event.currentTarget.getScreenCTM();
                if (!matrix) return;
                const local = point.matrixTransform(matrix.inverse());
                const scale = Math.min(
                  380 / Math.max(1e-6, bounds.maxX - bounds.minX),
                  230 / Math.max(1e-6, bounds.maxY - bounds.minY),
                );
                const left = (420 - (bounds.maxX - bounds.minX) * scale) / 2;
                const top = 25 + (230 - (bounds.maxY - bounds.minY) * scale) / 2;
                if (
                  local.x < left ||
                  local.x > 420 - left ||
                  local.y < top ||
                  local.y > top + (bounds.maxY - bounds.minY) * scale
                )
                  return;
                execute('thermal.probe', {
                  point: {
                    x: (local.x - left) / scale + bounds.minX,
                    y: (local.y - top) / scale + bounds.minY,
                  },
                });
              }}
            >
              <defs>
                <linearGradient id={gradientId}>
                  {[0, 0.25, 0.5, 0.75, 1].map((stop) => (
                    <stop
                      key={stop}
                      offset={`${stop * 100}%`}
                      stopColor={thermalColor(stop, 0, 1)}
                    />
                  ))}
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="420" height="330" fill="#ffffff" />
              <text
                x="16"
                y="17"
                fontSize="12"
                fontFamily="Segoe UI, Arial, sans-serif"
                fill="#494949"
              >
                {surface === 'front' ? 'Front' : 'Back'} · board temperature (°C)
              </text>
              {(() => {
                const scale = Math.min(
                  380 / Math.max(1e-6, bounds.maxX - bounds.minX),
                  230 / Math.max(1e-6, bounds.maxY - bounds.minY),
                );
                const left = (420 - (bounds.maxX - bounds.minX) * scale) / 2;
                const top = 25 + (230 - (bounds.maxY - bounds.minY) * scale) / 2;
                return (
                  <g
                    transform={`translate(${left} ${top}) scale(${scale}) translate(${-bounds.minX} ${-bounds.minY})`}
                  >
                    <ThermalField result={result} surface={surface} probe={session.probe} />
                  </g>
                );
              })()}
              <rect x="24" y="273" width="372" height="12" rx="3" fill={`url(#${gradientId})`} />
              <text
                x="24"
                y="302"
                fontSize="12"
                fontFamily="Segoe UI, Arial, sans-serif"
                fill="#494949"
              >
                {temperature(result.statistics.minC)}
              </text>
              <text
                x="396"
                y="302"
                textAnchor="end"
                fontSize="12"
                fontFamily="Segoe UI, Arial, sans-serif"
                fill="#494949"
              >
                {temperature(result.statistics.maxC)}
              </text>
              {session.probe && (
                <text
                  x="210"
                  y="321"
                  textAnchor="middle"
                  fontSize="11"
                  fontFamily="Segoe UI, Arial, sans-serif"
                  fill="#202020"
                >
                  Node {session.probe.node}: {temperature(session.probe.temperatureC)} at{' '}
                  {formatted(session.probe.x)}, {formatted(session.probe.y)},{' '}
                  {formatted(session.probe.z)} mm
                </text>
              )}
            </svg>
            {!docked && <ThermalResultStatistics result={result} />}
            {!mesh.triangles.length && (
              <p className="simulation-error" role="alert">
                The result contains no triangles on this board surface.
              </p>
            )}
          </div>
        )}
        <div className={styles.fields}>
          {fields
            .filter(([key]) => key !== 'meshSizeMm')
            .map(([key, label, unit]) => field(key, label, unit))}
          {project.pcb?.layers.map((layer, index) =>
            field(`copper:${index}`, `${layer} thickness`, 'mm'),
          )}
        </div>
        <h3>Mesh</h3>
        <div className={styles.fields}>
          <div className={styles.field}>
            <span>Resolution</span>
            <Select
              label="Mesh resolution"
              hint="Smaller mesh sizes increase resolution and computation cost; temperature accuracy requires a convergence check."
              value={
                meshPresets.find((preset) => Number(preset.value) === Number(drafts.meshSizeMm))
                  ?.value ?? 'custom'
              }
              options={[
                ...meshPresets,
                ...(!meshPresets.some(
                  (preset) => Number(preset.value) === Number(drafts.meshSizeMm),
                )
                  ? [{ value: 'custom', label: 'Custom', disabled: true }]
                  : []),
              ]}
              disabled={!visible || sourcePending || session.status === 'running'}
              onChange={changeMeshResolution}
            />
          </div>
          {field('meshSizeMm', 'Mesh size', 'mm')}
        </div>
        <h3>Heat into board</h3>
        <div className={styles.sourceRow}>
          <span
            aria-description={
              session.config?.spiceSource
                ? `Completed SPICE dissipation averaged from ${formatted(session.config.spiceSource.startS * 1000)} to ${formatted(session.config.spiceSource.endS * 1000)} ms at the solver's original sampling resolution`
                : undefined
            }
          >
            Heat input
          </span>
          <Select
            label="Thermal heat input"
            compact
            popupMatchWidth="trigger"
            value={heatInput}
            disabled={session.status === 'running'}
            options={[
              { value: 'manual', label: 'Manual' },
              ...(browserPlugins ? [] : [{ value: 'spice', label: 'SPICE' }]),
            ]}
            onChange={(value) => execute('thermal.configure', { heatInput: value })}
          />
          {heatInput === 'spice' && (
            <button
              className="tool-button"
              aria-description={
                canImportSpice() === true
                  ? 'Load modeled dissipative losses averaged over the final 20% of the completed SPICE result at original sampling resolution; apply all selected power to footprint pads'
                  : String(canImportSpice())
              }
              aria-label="Load SPICE heat sources"
              title="Load heat sources"
              disabled={canImportSpice() !== true}
              onClick={() => execute('thermal.importSpice')}
            >
              <RefreshCw size={16} />
            </button>
          )}
        </div>
        <AnalysisComponents
          items={components}
          visible={visible}
          locateDisabled={sourcePending}
          onLocate={onLocateFootprint ? locateComponent : undefined}
          locateDescription="Highlight in PCB Layout"
          composingRef={composing}
          disclosureRef={componentDisclosures}
          renderControl={(item, collapsed) =>
            field(`power:${item.id}`, item.reference, 'W', collapsed, true)
          }
        />
      </div>
      <footer className={styles.footer}>
        {error && (
          <p className="simulation-error" role="alert">
            {error}
          </p>
        )}
        {loadingSaved && <SavedResultLoading analysis="thermal" stage={savedResultStage} />}
        {result && !!window.openpe && (
          <button
            className="dialog-button quiet analysis-footer-button"
            aria-label="Export temperature map PNG"
            title="Export temperature map PNG"
            onKeyDown={(event) => {
              if (
                composing.current ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              ) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
            onClick={() => execute('thermal.exportImage')}
          >
            <Download aria-hidden="true" />
          </button>
        )}
        {session.status === 'running' || importingSpice ? (
          <button
            className="dialog-button quiet analysis-footer-button"
            aria-label="Stop"
            title="Stop"
            onClick={() => execute('thermal.cancel')}
          >
            <Square aria-hidden="true" />
          </button>
        ) : (
          <button
            className="dialog-button quiet analysis-footer-button"
            aria-label="Run"
            title="Run"
            disabled={
              sourcePending ||
              !project.pcb ||
              !session.solver?.available ||
              session.status === 'detecting' ||
              importingSpice ||
              (heatInput === 'spice' && !spiceAvailable)
            }
            onClick={() => execute('thermal.run')}
          >
            <Play aria-hidden="true" />
          </button>
        )}
      </footer>
    </section>
  );
}
