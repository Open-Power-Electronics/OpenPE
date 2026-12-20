import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { Eraser, FileInput, RotateCcw } from 'lucide-react';
import EditorAnalysisHeader from '@/components/EditorAnalysisHeader';
import FooterAction from '@/components/FooterAction';
import LoadingSignal from '@/components/LoadingSignal';
import { useLayoutTagAnalysis } from '@/components/LayoutTagAnalysis';
import { TagResults, TagSelection, useTagMeasurements } from './TagMeasurements';
import type { CapabilityHost } from '@/api/capabilities';
import type { Circuit } from '@/lib/circuit';
import type { SheetPage } from '@/lib/schematic-hierarchy';
import {
  PARASITICS_DEFAULTS,
  PARASITICS_PITCH_RANGE,
  PARASITICS_FREQUENCY_RANGE,
  PARASITICS_THICKNESS_RANGE,
} from '@/plugins/layout-parasitics/domain/analysis';
import type { PCB } from '@/lib/pcb';
import CopyButton from '../../../components/CopyButton';
import QuantityInput from '../../../components/QuantityInput';
import Select from '../../../components/Select';
import { readQuantity } from '../../../components/quantity-units';
import { reduceCopperNetwork } from '../domain/connection-simplification';
import type { ParasiticsTerminalResult } from '../domain/measurement';
import type { LayoutParasiticsNetwork } from '../domain/network';
import { parasiticsSchematicBranchCapacity } from '../domain/schematic-import';
import { describeTerminal } from '../domain/terminal-labels';
import LayoutParasiticsConnections, { TerminalConnection } from './LayoutParasiticsConnections';

const { min, max } = PARASITICS_THICKNESS_RANGE;
const { min: minFrequencyHz, max: maxFrequencyHz } = PARASITICS_FREQUENCY_RANGE;
const branchValueFormat = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
const analysisModes = [
  ['net', 'Net'],
  ['terminal', 'Terminal'],
  ['tags', 'Tags'],
] as const;

export type LayoutParasiticsMode = (typeof analysisModes)[number][0];

type AnalysisSelection =
  | { mode: 'net'; target: { netId: string } }
  | { mode: 'terminal'; target: { startId: string; endId: string } };
type Analysis = {
  board: PCB;
  revision: number;
  selection: AnalysisSelection;
  copperThicknessMm: number;
  viaPlatingMm: number;
  frequencyHz: number;
  meshPitchMm?: number;
} & (
  | { status: 'pending' }
  | { status: 'error'; message: string }
  | { status: 'network'; network: LayoutParasiticsNetwork }
  | { status: 'measurement'; measurement: ParasiticsTerminalResult }
);
type CompletedAnalysis = Extract<Analysis, { status: 'network' | 'measurement' }>;
type ImportedBlock = {
  schematicId: string;
  revision: number;
  bounds: { x: number; y: number; width: number; height: number };
};

export default function LayoutParasiticsPanel({
  board,
  schematic,
  pages,
  parentSchematicId,
  host,
  revision,
  mode,
  onModeChange,
  selectedNetId,
  onSelectNet,
  terminalIds,
  onClearSelection,
  composing,
  getImportBlock,
  onImported,
  onClose,
}: {
  board: PCB;
  schematic: Pick<Circuit, 'parts' | 'wires'>;
  pages: readonly SheetPage[];
  parentSchematicId: string;
  host: CapabilityHost;
  revision: number;
  mode: LayoutParasiticsMode;
  onModeChange: (mode: LayoutParasiticsMode) => void;
  selectedNetId?: string;
  onSelectNet: (selection: { boardId: string; netId: string }) => void;
  terminalIds: readonly string[];
  onClearSelection: () => void;
  composing: RefObject<boolean>;
  getImportBlock?: () => string | undefined;
  onImported: (block: ImportedBlock) => void;
  onClose: () => void;
}) {
  const [copper, setCopper] = useState(String(PARASITICS_DEFAULTS.copperThicknessMm));
  const [plating, setPlating] = useState(String(PARASITICS_DEFAULTS.viaPlatingMm));
  const [frequency, setFrequency] = useState(String(PARASITICS_DEFAULTS.frequencyHz));
  const [meshPitch, setMeshPitch] = useState('');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [retry, setRetry] = useState(0);
  const [isComposing, setIsComposing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importFailure, setImportFailure] = useState<{
    analysis: CompletedAnalysis;
    message: string;
  } | null>(null);
  const panelId = useId();
  const tabList = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const importingRequest = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      composing.current = false;
      importingRequest.current?.abort();
    },
    [composing],
  );
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [mode]);
  const copperThicknessMm = readQuantity(copper, 'mm');
  const viaPlatingMm = readQuantity(plating, 'mm');
  const frequencyHz = readQuantity(frequency, 'Hz');
  const copperValid = copperThicknessMm >= min && copperThicknessMm <= max;
  const platingValid = viaPlatingMm >= min && viaPlatingMm <= max;
  const thicknessValid = copperValid && platingValid;
  const frequencyValid = frequencyHz >= minFrequencyHz && frequencyHz <= maxFrequencyHz;
  const meshPitchMm = meshPitch.trim() ? readQuantity(meshPitch, 'mm') : undefined;
  const pitchValid =
    meshPitchMm === undefined ||
    (meshPitchMm >= PARASITICS_PITCH_RANGE.min && meshPitchMm <= PARASITICS_PITCH_RANGE.max);
  const parametersValid = thicknessValid && frequencyValid && pitchValid;
  const netOptions = useMemo(
    () =>
      board.nets
        .map(({ id, name }) => ({ value: id, label: name }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [board.nets],
  );
  const tagScope = useLayoutTagAnalysis();
  const tag = mode === 'tags' ? tagScope : null;
  const settings = useMemo(
    () => ({
      copperThicknessMm,
      viaPlatingMm,
      frequencyHz,
      ...(meshPitchMm !== undefined && { meshPitchMm }),
    }),
    [copperThicknessMm, viaPlatingMm, frequencyHz, meshPitchMm],
  );
  const batch = useTagMeasurements({
    host,
    board,
    revision,
    settings,
    retry,
    paths: tag?.paths,
    enabled: parametersValid && !isComposing && !composing.current,
  });
  const pair = tag?.focus;
  const measured = pair && batch.values?.get(pair);
  const route = useMemo<CompletedAnalysis | null>(
    () =>
      pair && measured && 'measurement' in measured
        ? {
            board,
            revision,
            ...settings,
            selection: {
              mode: 'terminal',
              target: { startId: pair.startPadId, endId: pair.endPadId },
            },
            status: 'measurement',
            measurement: measured.measurement,
          }
        : null,
    [board, revision, pair, measured, settings],
  );
  const canSelect = () => !composing.current && !importingRequest.current;
  const netId = mode === 'net' ? selectedNetId : undefined;
  const [startId, endId] = mode === 'terminal' ? terminalIds : [];
  const terminals = useMemo(
    () => [describeTerminal(board, schematic, startId), describeTerminal(board, schematic, endId)],
    [board, schematic, startId, endId],
  );
  const terminalNetName = board.nets.find(({ id }) => id === terminals[0]?.netId)?.name;
  const selection = useMemo<AnalysisSelection | undefined>(() => {
    if (netId) return { mode: 'net', target: { netId } };
    if (startId && endId && startId !== endId)
      return { mode: 'terminal', target: { startId, endId } };
  }, [netId, startId, endId]);
  const current = tag
    ? route
    : !isComposing &&
        analysis?.board === board &&
        analysis.revision === revision &&
        analysis.selection === selection &&
        analysis.copperThicknessMm === copperThicknessMm &&
        analysis.viaPlatingMm === viaPlatingMm &&
        analysis.meshPitchMm === meshPitchMm &&
        analysis.frequencyHz === frequencyHz
      ? analysis
      : null;
  const network = current?.status === 'network' ? current.network : null;
  const measurement = current?.status === 'measurement' ? current.measurement : null;
  const reduction = useMemo(() => {
    if (!network) return null;
    try {
      return { reduced: reduceCopperNetwork(network) };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Could not calculate copper connections.',
      };
    }
  }, [network]);
  const reduced = reduction?.reduced;
  const importCapacity = parasiticsSchematicBranchCapacity(pages);
  const importTooLarge = (measurement ? 1 : (reduced?.branches.length ?? 0)) > importCapacity;
  const importAnalysis =
    !importTooLarge &&
    (current?.status === 'measurement' ||
      (current?.status === 'network' && !!reduced?.branches.length))
      ? current
      : null;

  useLayoutEffect(() => {
    setAnalysis(null);
    if (!selection || !parametersValid || isComposing || composing.current) return;
    const controller = new AbortController();
    const { mode, target } = selection;
    const basis = { board, revision, selection, ...settings };
    setAnalysis({ ...basis, status: 'pending' });
    void (async () => {
      try {
        const result = await host.query(
          mode === 'net' ? 'parasitics.extractNetwork' : 'parasitics.measure',
          { boardId: board.id, ...target, ...settings },
          { signal: controller.signal, expectedRevision: String(revision) },
        );
        if (!controller.signal.aborted)
          setAnalysis(
            mode === 'net'
              ? { ...basis, status: 'network', network: result as LayoutParasiticsNetwork }
              : {
                  ...basis,
                  status: 'measurement',
                  measurement: result as ParasiticsTerminalResult,
                },
          );
      } catch (error) {
        if (!controller.signal.aborted)
          setAnalysis({
            ...basis,
            status: 'error',
            message: error instanceof Error ? error.message : 'Could not calculate parasitics.',
          });
      }
    })();
    return () => controller.abort();
  }, [host, board, revision, selection, settings, parametersValid, isComposing, composing, retry]);

  async function importSchematic() {
    if (!importAnalysis || composing.current || importingRequest.current) return;
    const blocked = getImportBlock?.();
    if (blocked) {
      setImportFailure({ analysis: importAnalysis, message: blocked });
      return;
    }
    const {
      board,
      revision,
      selection: { target },
      copperThicknessMm,
      viaPlatingMm,
      frequencyHz,
      meshPitchMm,
    } = importAnalysis;
    const controller = new AbortController();
    importingRequest.current = controller;
    setImporting(true);
    setImportFailure(null);
    try {
      const result = (await host.execute(
        'parasitics.importSchematic',
        {
          boardId: board.id,
          parentSchematicId,
          ...target,
          copperThicknessMm,
          viaPlatingMm,
          frequencyHz,
          ...(meshPitchMm !== undefined && { meshPitchMm }),
        },
        { signal: controller.signal, expectedRevision: String(revision) },
      )) as ImportedBlock;
      if (!controller.signal.aborted) onImported(result);
    } catch (error) {
      if (!controller.signal.aborted)
        setImportFailure({
          analysis: importAnalysis,
          message:
            error instanceof Error ? error.message : 'Could not create the copper R/L sheet.',
        });
    } finally {
      importingRequest.current = null;
      if (!controller.signal.aborted) setImporting(false);
    }
  }

  function guardComposingButton(event: MouseEvent) {
    if (composing.current && event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  return (
    <section
      className="editor-analysis-panel"
      data-docked
      aria-label="Layout Parasitics"
      onCompositionStart={() => {
        composing.current = true;
        setIsComposing(true);
      }}
      onCompositionEnd={() => {
        composing.current = false;
        setIsComposing(false);
      }}
      onPointerDownCapture={guardComposingButton}
      onClickCapture={guardComposingButton}
      onKeyDownCapture={(event) => {
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (event.target instanceof HTMLButtonElement) event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <EditorAnalysisHeader title="Layout Parasitics" onClose={onClose} closeDisabled={importing} />
      <div
        className="editor-dock-tabs"
        role="tablist"
        aria-label="Parasitics analysis"
        ref={tabList}
        onKeyDown={(event) => {
          if (composing.current || importingRequest.current) return;
          let next: number;
          if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = analysisModes.length - 1;
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const index = analysisModes.findIndex(([id]) => id === mode);
            next =
              (index + (event.key === 'ArrowLeft' ? -1 : 1) + analysisModes.length) %
              analysisModes.length;
          } else return;
          event.preventDefault();
          event.stopPropagation();
          onModeChange(analysisModes[next][0]);
          tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        }}
      >
        {analysisModes.map(([value, label]) => (
          <button
            className="editor-dock-tab"
            type="button"
            role="tab"
            key={value}
            id={`${panelId}-${value}-tab`}
            aria-controls={`${panelId}-pane`}
            aria-selected={mode === value}
            tabIndex={mode === value ? 0 : -1}
            disabled={importing}
            onClick={() => {
              if (!composing.current && !importingRequest.current) onModeChange(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="editor-analysis-body layout-parasitics-body"
        id={`${panelId}-pane`}
        role="tabpanel"
        aria-labelledby={`${panelId}-${mode}-tab`}
        ref={body}
      >
        <section className="layout-property-section" aria-label="Selection">
          <h3>Selection</h3>
          {mode === 'tags' ? (
            <TagSelection disabled={importing} canSelect={canSelect} />
          ) : mode === 'net' ? (
            <label className="layout-field">
              <span>PCB net</span>
              <Select
                label="PCB net"
                value={selectedNetId ?? ''}
                options={netOptions}
                placeholder={netOptions.length ? 'Select a net' : 'No nets'}
                popupMatchWidth="content"
                disabled={!netOptions.length || importing}
                onBeforeOpen={() => !composing.current}
                onChange={(netId) => {
                  if (!composing.current && !importingRequest.current)
                    onSelectNet({ boardId: board.id, netId });
                }}
              />
            </label>
          ) : (
            <TerminalSelection
              netName={terminalNetName}
              start={terminals[0]?.label}
              end={terminals[1]?.label}
            />
          )}
        </section>
        <section className="layout-property-section" aria-label="Parameters">
          <h3>Parameters</h3>
          <div className="layout-property-grid layout-parasitics-settings">
            <label className="layout-field">
              <span>Frequency</span>
              <QuantityInput
                unit="Hz"
                aria-label="Frequency"
                aria-invalid={!frequencyValid}
                disabled={importing}
                value={frequency}
                onValueChange={setFrequency}
              />
            </label>
            <label className="layout-field">
              <span>Mesh pitch</span>
              <QuantityInput
                unit="mm"
                aria-label="Mesh pitch"
                placeholder="Auto"
                aria-invalid={!pitchValid}
                disabled={importing}
                value={meshPitch}
                onValueChange={setMeshPitch}
              />
            </label>
            <label className="layout-field">
              <span>Copper thickness</span>
              <QuantityInput
                unit="mm"
                aria-label="Copper thickness"
                aria-invalid={!copperValid}
                disabled={importing}
                value={copper}
                onValueChange={setCopper}
              />
            </label>
            <label className="layout-field">
              <span>Via plating</span>
              <QuantityInput
                unit="mm"
                aria-label="Via plating thickness"
                aria-invalid={!platingValid}
                disabled={importing}
                value={plating}
                onValueChange={setPlating}
              />
            </label>
          </div>
          {!pitchValid && (
            <p className="dialog-error" role="alert">
              Enter a mesh pitch from {PARASITICS_PITCH_RANGE.min} to {PARASITICS_PITCH_RANGE.max}{' '}
              mm or leave it blank for automatic sizing.
            </p>
          )}
          {!thicknessValid && (
            <p className="dialog-error" role="alert">
              Enter thicknesses from {min} to {max} mm.
            </p>
          )}
          {!frequencyValid && (
            <p className="dialog-error" role="alert">
              Enter a frequency from {minFrequencyHz} Hz to{' '}
              {branchValueFormat.format(maxFrequencyHz / 1e9)} GHz.
            </p>
          )}
        </section>
        {tag && (
          <TagResults
            board={board}
            schematic={schematic}
            batch={batch}
            disabled={importing}
            canSelect={canSelect}
          />
        )}
        {!tag && current && (
          <section
            className="layout-property-section"
            aria-busy={current.status === 'pending'}
            aria-label="Results"
          >
            <div className="layout-property-section-title">
              <h3>Results</h3>
              {current.status === 'pending' && (
                <span role="status" aria-label="Calculating…">
                  <LoadingSignal />
                </span>
              )}
            </div>
            {network && reduced && <CopperNetworkResult network={network} reduced={reduced} />}
            {reduction?.error && (
              <p className="dialog-error" role="alert">
                {reduction.error}
              </p>
            )}
            {measurement && (
              <TerminalResult
                measurement={measurement}
                start={terminals[0]?.label}
                end={terminals[1]?.label}
              />
            )}
            {current.status === 'error' && (
              <p className="dialog-error" role="alert">
                {current.message}
              </p>
            )}
          </section>
        )}
        {importFailure?.analysis === current && (
          <p className="dialog-error" role="alert">
            {importFailure.message}
          </p>
        )}
        {importTooLarge && (
          <p className="layout-parasitics-import-limit">Too many nodes to calculate.</p>
        )}
      </div>
      <footer className="editor-analysis-footer">
        <FooterAction
          label="Clear selection"
          icon={Eraser}
          variant="quiet"
          disabled={
            !(mode === 'tags' ? tag?.selected : mode === 'net' ? netId : startId) || importing
          }
          onClick={() => {
            if (!canSelect()) return;
            if (tag) tag.select('');
            else onClearSelection();
          }}
        />
        <CopyButton
          text={importing ? '' : (network?.spice ?? measurement?.spice ?? '')}
          label="Copy SPICE subcircuits"
        />
        <FooterAction
          label="Import as Child Sheet"
          icon={FileInput}
          variant="quiet"
          busy={importing}
          busyLabel="Importing…"
          disabled={!importAnalysis || importing}
          onClick={() => void importSchematic()}
        />
        {(current?.status === 'error' || batch.failed) && (
          <FooterAction
            label="Retry analysis"
            icon={RotateCcw}
            variant="quiet"
            disabled={importing}
            onClick={() => {
              if (!composing.current && !importingRequest.current) setRetry((value) => value + 1);
            }}
          />
        )}
      </footer>
    </section>
  );
}

function TerminalSelection({
  netName,
  start,
  end,
}: {
  netName?: string;
  start?: string;
  end?: string;
}) {
  return (
    <>
      <dl className="layout-parasitics-readout">
        <div>
          <dt>PCB net</dt>
          <dd>{netName ?? '—'}</dd>
        </div>
        <div>
          <dt>Terminal 1</dt>
          <dd>{start ?? '—'}</dd>
        </div>
        <div>
          <dt>Terminal 2</dt>
          <dd>{end ?? '—'}</dd>
        </div>
      </dl>
      {(!start || !end) && (
        <p className="layout-parasitics-selection-hint">
          {start
            ? 'Select a second pad or via on the same net.'
            : 'Select two pads or vias on the same net.'}
        </p>
      )}
    </>
  );
}

function TerminalResult({
  measurement,
  start,
  end,
}: {
  measurement: ParasiticsTerminalResult;
  start?: string;
  end?: string;
}) {
  return (
    <>
      <dl className="layout-parasitics-readout">
        <div>
          <dt>Branches</dt>
          <dd>1</dd>
        </div>
        <div>
          <dt>Equivalent resistance</dt>
          <dd>{branchValueFormat.format(measurement.equivalentResistanceOhm * 1e3)} mΩ</dd>
        </div>
        <div>
          <dt>Equivalent partial inductance</dt>
          <dd>{branchValueFormat.format(measurement.equivalentInductanceNh)} nH</dd>
        </div>
        {measurement.meshPitchMm !== undefined && (
          <div>
            <dt>Mesh pitch</dt>
            <dd>{branchValueFormat.format(measurement.meshPitchMm)} mm</dd>
          </div>
        )}
        <div>
          <dt>Route length</dt>
          <dd>{branchValueFormat.format(measurement.shortestLengthMm)} mm</dd>
        </div>
      </dl>
      {start && end && (
        <TerminalConnection
          start={start}
          end={end}
          resistanceOhm={measurement.shortestResistanceOhm}
          inductanceNh={measurement.routeSelfInductanceNh}
        />
      )}
    </>
  );
}

function CopperNetworkResult({
  network,
  reduced,
}: {
  network: LayoutParasiticsNetwork;
  reduced: ReturnType<typeof reduceCopperNetwork>;
}) {
  return (
    <>
      <dl className="layout-parasitics-readout">
        <div>
          <dt>Islands</dt>
          <dd>{network.islands.length}</dd>
        </div>
        <div>
          <dt>Branches</dt>
          <dd>{reduced.branches.length}</dd>
        </div>
        {network.meshLayers.map(({ layer, pitchMm }) => (
          <div key={layer}>
            <dt>{layer} mesh pitch</dt>
            <dd>{branchValueFormat.format(pitchMm)} mm</dd>
          </div>
        ))}
      </dl>
      <LayoutParasiticsConnections key={network.netId} network={network} reduced={reduced} />
    </>
  );
}
