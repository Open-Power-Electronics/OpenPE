import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Plus, Square, Trash2 } from 'lucide-react';
import EditorAnalysisHeader from '../../../components/EditorAnalysisHeader';
import { RunIcon } from '../../../components/EditorIcons';
import FooterAction from '../../../components/FooterAction';
import PluginLogo from '../../../components/PluginLogo';
import QuantityInput from '../../../components/QuantityInput';
import Select, { type SelectOption } from '../../../components/Select';
import { formatFixedQuantity, readQuantity } from '../../../components/quantity-units';
import type { Circuit } from '../../../lib/circuit';
import { padCopperLayers } from '../../../lib/pcb-connectivity';
import type { PCB } from '../../../lib/pcb';
import { SPICE_PLUGIN_ID } from '../../catalog.mjs';
import {
  PARASITICS_DEFAULTS,
  PARASITICS_THICKNESS_RANGE,
} from '../../layout-parasitics/domain/analysis';
import { padLabel } from '../../layout-parasitics/domain/terminal-labels';
import {
  POWER_INTEGRITY_LIMITS,
  type PowerIntegrityInput,
  type PowerIntegrityResult,
} from '../domain/dc';
import type { SpiceImportedInputs } from '../domain/spice-import';
import { formatQuantity } from './format-quantity';
import styles from './PowerIntegrityPanel.module.css';
import PowerIntegritySpiceImportDialog, {
  type SpiceImportSource,
} from './PowerIntegritySpiceImportDialog';

type AssignedPad = SelectOption & { terminal: string; netId: string };
type LoadDraft = {
  id: number;
  supplyPadId: string;
  returnPadId: string;
  current: string;
  minimum: string;
};
type Setup = {
  sourceSupplyPadId: string;
  sourceReturnPadId: string;
  voltage: string;
  copper: string;
  plating: string;
  meshPitch: string;
  loads: LoadDraft[];
};
type Basis = { board: PCB; revision: number; setup: Setup };
type Analysis = { basis: Basis } & (
  | { status: 'pending' }
  | { status: 'failed'; message: string }
  | { status: 'complete'; result: PowerIntegrityResult }
);

const {
  voltage: voltageRange,
  current: currentRange,
  meshPitch: pitchRange,
  loads: maxLoads,
} = POWER_INTEGRITY_LIMITS;

function newLoad(id: number): LoadDraft {
  return { id, supplyPadId: '', returnPadId: '', current: '', minimum: '' };
}

function inRange(value: number, { min, max }: { min: number; max: number }) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function padOptions(board: PCB, parts: Circuit['parts']) {
  const nets = new Map(board.nets.map(({ id, name }) => [id, name]));
  const references = new Map(parts.map(({ id, ref }) => [id, ref]));
  const options = board.footprints.flatMap((footprint) => {
    const reference =
      references.get(footprint.symbolId ?? '') ?? footprint.reference ?? footprint.libraryId;
    return footprint.pads.flatMap((pad): AssignedPad[] => {
      const netName = pad.netId && nets.get(pad.netId);
      if (!pad.netId || netName === undefined || !padCopperLayers(board, footprint, pad).length)
        return [];
      const terminal = padLabel(reference, pad.number);
      return [{ value: pad.id, label: `${terminal} · ${netName}`, terminal, netId: pad.netId }];
    });
  });
  options.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  const byPad = new Map(options.map((pad) => [pad.value, pad]));
  const byNet = new Map<string, AssignedPad[]>();
  for (const pad of options) {
    const group = byNet.get(pad.netId);
    if (group) group.push(pad);
    else byNet.set(pad.netId, [pad]);
  }
  return { options, byPad, byNet };
}

const emptyPadCatalog: ReturnType<typeof padOptions> = {
  options: [],
  byPad: new Map(),
  byNet: new Map(),
};

function QuantityField({
  label,
  name = label,
  unit,
  autoScale = true,
  placeholder,
  value,
  invalid,
  disabled,
  onChange,
}: {
  label: string;
  name?: string;
  unit: 'V' | 'A' | 'mm';
  autoScale?: boolean;
  placeholder?: string;
  value: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="layout-field">
      <span>{label}</span>
      <QuantityInput
        aria-label={`${name} (${unit})`}
        aria-invalid={invalid}
        unit={unit}
        autoScale={autoScale}
        placeholder={placeholder}
        decimalPlaces={2}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
      />
    </label>
  );
}

function PadField({
  label,
  name,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  options: AssignedPad[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const selected = options.some((pad) => pad.value === value);
  return (
    <div className="layout-property-select">
      <span>{label}</span>
      <Select
        label={name}
        value={selected ? value : ''}
        placeholder={value && !selected ? 'Reselect pad' : 'Select pad'}
        popupMatchWidth="content"
        popupMaxOptions={12}
        options={options}
        disabled={disabled || options.length === 0}
        onChange={onChange}
      />
    </div>
  );
}

function Readout({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className={styles.readout}>
      {rows.map(([label, value], index) => (
        <div key={`${label}:${index}`}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Results({
  result,
  board,
  pads,
}: {
  result: PowerIntegrityResult;
  board: PCB;
  pads: Map<string, AssignedPad>;
}) {
  const vias = new Map(board.vias.map((via) => [via.id, via]));
  const lossRows = result.lossBreakdown.slice(0, 4).map(({ kind, id, lossW, share }) => {
    const via = kind === 'via' ? vias.get(id) : undefined;
    const label = via
      ? `Via (${formatFixedQuantity(via.x)}, ${formatFixedQuantity(via.y)}) mm`
      : kind === 'via'
        ? 'Via'
        : id;
    return [label, `${formatQuantity(lossW, 'W')} · ${formatFixedQuantity(share * 100)}%`] as const;
  });
  return (
    <>
      {result.fieldUnavailable === 'geometry-limit' && (
        <p className={styles.warning} role="status">
          Field map exceeds the geometry limit.
        </p>
      )}
      <Readout
        rows={[
          ['Source voltage', formatQuantity(result.sourceVoltageV, 'V')],
          ['Total current', formatQuantity(result.totalCurrentA, 'A')],
          ['Copper loss', formatQuantity(result.copperLossW, 'W')],
          ...(result.meshPitchMm === null
            ? []
            : ([['Mesh pitch', `${formatFixedQuantity(result.meshPitchMm)} mm`]] as const)),
          ...(result.unmappedTrackCount > 0
            ? ([['Tracks without current markers', String(result.unmappedTrackCount)]] as const)
            : []),
        ]}
      />
      {lossRows.length > 0 && (
        <>
          <h4>Largest copper losses</h4>
          <Readout rows={lossRows} />
        </>
      )}
      {result.loads.map((load, index) => {
        const supply = pads.get(load.supplyPadId)?.terminal ?? 'Supply pad';
        const returnPad = pads.get(load.returnPadId)?.terminal ?? 'Return pad';
        return (
          <div className={styles.loadResult} key={index}>
            <h4>{`Load ${index + 1} · ${supply} / ${returnPad}`}</h4>
            <Readout
              rows={[
                ['Load voltage', formatQuantity(load.voltageV, 'V')],
                ['Voltage drop', formatQuantity(load.dropV, 'V')],
                ['Supply pad voltage', formatQuantity(load.supplyVoltageV, 'V')],
                ['Return pad voltage', formatQuantity(load.returnVoltageV, 'V')],
                ['Current', formatQuantity(load.currentA, 'A')],
                ...(load.minimumVoltageV === undefined
                  ? []
                  : ([['Minimum voltage', formatQuantity(load.minimumVoltageV, 'V')]] as const)),
              ]}
            />
            {load.voltageV < 0 ? (
              <p className={styles.warning}>
                The modeled voltage drop exceeds the source voltage at this load current.
              </p>
            ) : load.meetsMinimum !== undefined ? (
              <p className={load.meetsMinimum ? styles.note : styles.warning}>
                {load.meetsMinimum ? 'Meets minimum voltage' : 'Below minimum voltage'}
              </p>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

export default function PowerIntegrityPanel({
  board,
  schematic,
  revision,
  visible,
  onClose,
  onRun,
  onResult,
  spiceImport,
}: {
  board: PCB;
  schematic: Pick<Circuit, 'parts'>;
  revision: number;
  visible: boolean;
  onClose: () => void;
  onRun: (input: PowerIntegrityInput, signal: AbortSignal) => Promise<PowerIntegrityResult>;
  onResult: (result: PowerIntegrityResult | null) => void;
  spiceImport?: SpiceImportSource;
}) {
  const [setup, setSetup] = useState<Setup>(() => ({
    sourceSupplyPadId: '',
    sourceReturnPadId: '',
    voltage: '',
    copper: String(PARASITICS_DEFAULTS.copperThicknessMm),
    plating: String(PARASITICS_DEFAULTS.viaPlatingMm),
    meshPitch: '',
    loads: [newLoad(0)],
  }));
  const nextLoadId = useRef(1);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [importContext, setImportContext] = useState<{
    basis: Basis;
    source: SpiceImportSource;
  } | null>(null);
  const [isComposing, setIsComposing] = useState(false);
  const composing = useRef(false);
  const request = useRef<AbortController | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const resultSection = useRef<HTMLElement>(null);
  const addLoad = useRef<HTMLButtonElement>(null);
  const basis = useMemo(() => ({ board, revision, setup }), [board, revision, setup]);
  const showImport =
    visible && importContext?.basis === basis && importContext.source === spiceImport;
  const pads = useMemo(
    () => (visible ? padOptions(board, schematic.parts) : emptyPadCatalog),
    [visible, board, schematic.parts],
  );
  const supply = pads.byPad.get(setup.sourceSupplyPadId);
  const returnPad = pads.byPad.get(setup.sourceReturnPadId);
  const supplyOptions = useMemo(
    () => pads.options.filter(({ netId }) => netId !== returnPad?.netId),
    [pads.options, returnPad?.netId],
  );
  const returnOptions = useMemo(
    () => pads.options.filter(({ netId }) => netId !== supply?.netId),
    [pads.options, supply?.netId],
  );
  const sourceSelected = Boolean(supply && returnPad && supply.netId !== returnPad.netId);
  const supplyLoadOptions = (supply && pads.byNet.get(supply.netId)) || [];
  const returnLoadOptions = (returnPad && pads.byNet.get(returnPad.netId)) || [];

  const sourceVoltageV = readQuantity(setup.voltage, 'V');
  const copperThicknessMm = readQuantity(setup.copper, 'mm');
  const viaPlatingMm = readQuantity(setup.plating, 'mm');
  const meshPitchMm = setup.meshPitch.trim() ? readQuantity(setup.meshPitch, 'mm') : undefined;
  const voltageValid = inRange(sourceVoltageV, voltageRange);
  const copperValid = inRange(copperThicknessMm, PARASITICS_THICKNESS_RANGE);
  const platingValid = inRange(viaPlatingMm, PARASITICS_THICKNESS_RANGE);
  const meshPitchValid = meshPitchMm === undefined || inRange(meshPitchMm, pitchRange);
  const loads = setup.loads.map((load) => {
    const currentA = readQuantity(load.current, 'A');
    const minimumVoltageV = load.minimum.trim() ? readQuantity(load.minimum, 'V') : undefined;
    return {
      draft: load,
      currentValid: inRange(currentA, currentRange),
      minimumValid:
        minimumVoltageV === undefined ||
        inRange(minimumVoltageV, { min: 0, max: voltageRange.max }),
      padsValid:
        pads.byPad.get(load.supplyPadId)?.netId === supply?.netId &&
        pads.byPad.get(load.returnPadId)?.netId === returnPad?.netId,
      input: {
        supplyPadId: load.supplyPadId,
        returnPadId: load.returnPadId,
        currentA,
        ...(minimumVoltageV !== undefined && { minimumVoltageV }),
      },
    };
  });
  const current = analysis?.basis === basis ? analysis : null;
  const pending = current?.status === 'pending';
  const result = current?.status === 'complete' ? current.result : null;
  const valid =
    sourceSelected &&
    voltageValid &&
    copperValid &&
    platingValid &&
    meshPitchValid &&
    loads.every((load) => load.padsValid && load.currentValid && load.minimumValid);
  const invalidQuantity = !meshPitchValid
    ? `Enter a mesh pitch from ${formatFixedQuantity(pitchRange.min)} to ${formatFixedQuantity(pitchRange.max)} mm, or leave it empty for Auto.`
    : !copperValid || !platingValid
      ? `Enter copper and plating thicknesses from ${PARASITICS_THICKNESS_RANGE.min} to ${PARASITICS_THICKNESS_RANGE.max} mm.`
      : setup.voltage.trim() && !voltageValid
        ? `Enter a source voltage from ${voltageRange.min} to ${voltageRange.max} V.`
        : loads.some(({ draft, currentValid }) => draft.current.trim() && !currentValid)
          ? `Enter load currents from ${currentRange.min} to ${currentRange.max} A.`
          : loads.some(({ minimumValid }) => !minimumValid)
            ? `Enter a minimum voltage from 0 to ${voltageRange.max} V, or leave it empty.`
            : '';

  useLayoutEffect(() => {
    if (!visible) {
      setAnalysis((previous) => (previous?.status === 'pending' ? null : previous));
      composing.current = false;
      setIsComposing(false);
    }
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [basis, visible]);

  useLayoutEffect(() => {
    setImportContext(null);
  }, [basis, visible, spiceImport]);

  useLayoutEffect(() => {
    onResult(visible ? result : null);
    return () => onResult(null);
  }, [onResult, result, visible]);

  useLayoutEffect(() => {
    if (result && visible && body.current && resultSection.current) {
      body.current.scrollTop = resultSection.current.offsetTop;
    }
  }, [result, visible]);

  function patch(changes: Partial<Setup>) {
    setSetup((previous) => ({ ...previous, ...changes }));
  }

  function patchLoad(id: number, changes: Partial<LoadDraft>) {
    setSetup((previous) => ({
      ...previous,
      loads: previous.loads.map((load) => (load.id === id ? { ...load, ...changes } : load)),
    }));
  }

  function applySpiceInputs({ sourceVoltageV, loads }: SpiceImportedInputs) {
    if (!showImport) return;
    const currents = new Map(loads.map(({ index, currentA }) => [index, String(currentA)]));
    setSetup((previous) =>
      previous === basis.setup
        ? {
            ...previous,
            voltage: String(sourceVoltageV),
            loads: previous.loads.map((load, index) => {
              const current = currents.get(index);
              return current === undefined ? load : { ...load, current };
            }),
          }
        : previous,
    );
    setImportContext(null);
  }

  function guardComposingButton(event: MouseEvent<HTMLElement>) {
    if (composing.current && event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function run() {
    if (!visible || !valid || composing.current || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setAnalysis({ basis, status: 'pending' });
    try {
      const result = await onRun(
        {
          sourceSupplyPadId: setup.sourceSupplyPadId,
          sourceReturnPadId: setup.sourceReturnPadId,
          sourceVoltageV,
          copperThicknessMm,
          viaPlatingMm,
          ...(meshPitchMm !== undefined && { meshPitchMm }),
          loads: loads.map(({ input }) => input),
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setAnalysis({ basis, status: 'complete', result });
    } catch (error) {
      if (!controller.signal.aborted)
        setAnalysis({
          basis,
          status: 'failed',
          message: error instanceof Error ? error.message : 'Could not calculate DC voltage drop.',
        });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  function stop() {
    if (composing.current) return;
    request.current?.abort();
    request.current = null;
    setAnalysis(null);
  }

  const panel = (
    <section
      className="editor-analysis-panel"
      data-docked
      hidden={!visible}
      aria-label="Power Integrity"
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
          if (
            event.key === 'Enter' ||
            event.key === 'Escape' ||
            event.target instanceof HTMLButtonElement
          )
            event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <EditorAnalysisHeader title="Power Integrity" onClose={onClose} />
      <div className={`editor-analysis-body ${styles.body}`} ref={body}>
        {spiceImport && (
          <div>
            <FooterAction
              label="Import from SPICE"
              variant="secondary"
              leadingIcon={<PluginLogo id={SPICE_PLUGIN_ID} />}
              disabled={!visible || pending || isComposing || spiceImport.available !== true}
              title={spiceImport.available === true ? undefined : spiceImport.available}
              onClick={() => setImportContext({ basis, source: spiceImport })}
            />
          </div>
        )}
        <section className="layout-property-section" aria-label="DC source">
          <h3>DC source</h3>
          <PadField
            label="Supply pad"
            name="Source supply pad"
            value={setup.sourceSupplyPadId}
            options={supplyOptions}
            disabled={pending}
            onChange={(sourceSupplyPadId) => patch({ sourceSupplyPadId })}
          />
          <PadField
            label="Return pad"
            name="Source return pad"
            value={setup.sourceReturnPadId}
            options={returnOptions}
            disabled={pending}
            onChange={(sourceReturnPadId) => patch({ sourceReturnPadId })}
          />
          <QuantityField
            label="Voltage"
            name="Source voltage"
            unit="V"
            value={setup.voltage}
            invalid={Boolean(setup.voltage.trim()) && !voltageValid}
            disabled={pending}
            onChange={(voltage) => patch({ voltage })}
          />
          {pads.byNet.size < 2 && (
            <p className={styles.note}>The PCB needs pads on two different nets.</p>
          )}
        </section>
        <section className="layout-property-section" aria-label="Loads">
          <div className="layout-property-section-title">
            <h3>Loads</h3>
            <button
              className="tool-button"
              type="button"
              title="Add load"
              aria-label="Add load"
              ref={addLoad}
              disabled={pending || setup.loads.length >= maxLoads}
              onClick={() => {
                if (composing.current) return;
                const load = newLoad(nextLoadId.current++);
                setSetup((previous) => ({ ...previous, loads: [...previous.loads, load] }));
              }}
            >
              <Plus size={17} aria-hidden="true" />
            </button>
          </div>
          {loads.map(({ draft: load, currentValid, minimumValid }, index) => {
            const heading = `Load ${index + 1}`;
            return (
              <section
                key={load.id}
                className={`layout-property-section ${styles.load}`}
                aria-label={heading}
              >
                <div className="layout-property-section-title">
                  <h4>{heading}</h4>
                  {loads.length > 1 && (
                    <button
                      className="tool-button"
                      type="button"
                      title="Remove load"
                      aria-label={`Remove ${heading.toLowerCase()}`}
                      disabled={pending}
                      onClick={() => {
                        if (composing.current) return;
                        setSetup((previous) => ({
                          ...previous,
                          loads: previous.loads.filter(({ id }) => id !== load.id),
                        }));
                        requestAnimationFrame(() =>
                          addLoad.current?.focus({ preventScroll: true }),
                        );
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <PadField
                  label="Supply pad"
                  name={`${heading} supply pad`}
                  value={load.supplyPadId}
                  options={supplyLoadOptions}
                  disabled={pending || !sourceSelected}
                  onChange={(supplyPadId) => patchLoad(load.id, { supplyPadId })}
                />
                <PadField
                  label="Return pad"
                  name={`${heading} return pad`}
                  value={load.returnPadId}
                  options={returnLoadOptions}
                  disabled={pending || !sourceSelected}
                  onChange={(returnPadId) => patchLoad(load.id, { returnPadId })}
                />
                <QuantityField
                  label="Current"
                  name={`${heading} current`}
                  unit="A"
                  value={load.current}
                  invalid={Boolean(load.current.trim()) && !currentValid}
                  disabled={pending}
                  onChange={(current) => patchLoad(load.id, { current })}
                />
                <QuantityField
                  label="Minimum voltage (optional)"
                  name={`${heading} minimum voltage`}
                  unit="V"
                  value={load.minimum}
                  invalid={!minimumValid}
                  disabled={pending}
                  onChange={(minimum) => patchLoad(load.id, { minimum })}
                />
              </section>
            );
          })}
        </section>
        <section className="layout-property-section" aria-label="Copper model">
          <h3>Copper model</h3>
          <QuantityField
            label="Copper thickness"
            unit="mm"
            value={setup.copper}
            invalid={!copperValid}
            disabled={pending}
            onChange={(copper) => patch({ copper })}
          />
          <QuantityField
            label="Via plating"
            unit="mm"
            value={setup.plating}
            invalid={!platingValid}
            disabled={pending}
            onChange={(plating) => patch({ plating })}
          />
          <QuantityField
            label="Mesh pitch"
            unit="mm"
            autoScale={false}
            placeholder="Auto"
            value={setup.meshPitch}
            invalid={!meshPitchValid}
            disabled={pending}
            onChange={(meshPitch) => patch({ meshPitch })}
          />
        </section>
        {visible && result && (
          <section className="layout-property-section" aria-label="DC results" ref={resultSection}>
            <h3>DC results</h3>
            <Results result={result} board={board} pads={pads.byPad} />
          </section>
        )}
      </div>
      <footer className="editor-analysis-footer">
        {(current?.status === 'failed' || (invalidQuantity && !isComposing)) && (
          <p className="dialog-error editor-analysis-feedback" role="alert">
            {current?.status === 'failed' ? current.message : invalidQuantity}
          </p>
        )}
        {pending && (
          <span className="editor-analysis-status" role="status">
            Calculating DC voltage drop…
          </span>
        )}
        <FooterAction
          label={pending ? 'Stop' : 'Run'}
          icon={pending ? Square : RunIcon}
          variant="quiet"
          disabled={!visible || isComposing || (!pending && !valid)}
          onClick={pending ? stop : () => void run()}
        />
      </footer>
    </section>
  );
  return (
    <>
      {panel}
      {showImport && (
        <PowerIntegritySpiceImportDialog
          source={importContext.source}
          loadCount={setup.loads.length}
          onClose={() => setImportContext(null)}
          onApply={applySpiceInputs}
        />
      )}
    </>
  );
}
