import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Download } from 'lucide-react';
import Dialog from '../../../components/Dialog';
import FooterAction from '../../../components/FooterAction';
import QuantityInput from '../../../components/QuantityInput';
import Select, { type SelectOption } from '../../../components/Select';
import { readQuantity } from '../../../components/quantity-units';
import type {
  SpiceImportCatalog,
  SpiceImportSelection,
  SpiceImportedInputs,
} from '../domain/spice-import';
import styles from './PowerIntegrityPanel.module.css';

export type SpiceImportSource = {
  available: true | string;
  read: (signal: AbortSignal) => Promise<SpiceImportCatalog>;
  import: (selection: SpiceImportSelection, signal: AbortSignal) => Promise<SpiceImportedInputs>;
};

type LoadChoice = { vector: string; reverse: boolean };
type Draft = {
  positive: string;
  negative: string;
  start: string;
  end: string;
  loads: LoadChoice[];
};

const ground = 'ground';
const keepCurrent = 'keep';
const directions = [
  { value: 'recorded', label: 'As recorded' },
  { value: 'reverse', label: 'Reverse' },
];

function TraceField({
  label,
  name = label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  name?: string;
  value: string;
  options: SelectOption[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="layout-field">
      <span>{label}</span>
      <Select
        label={name}
        value={value}
        placeholder="Select trace"
        options={options}
        popupMatchWidth="content"
        popupMaxOptions={12}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

export default function PowerIntegritySpiceImportDialog({
  source,
  loadCount,
  onClose,
  onApply,
}: {
  source: SpiceImportSource;
  loadCount: number;
  onClose: () => void;
  onApply: (values: SpiceImportedInputs) => void;
}) {
  const [form, setForm] = useState<{ catalog: SpiceImportCatalog; draft: Draft } | null>(null);
  const [stage, setStage] = useState<'loading' | 'ready' | 'importing'>('loading');
  const [error, setError] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const composing = useRef(false);
  const request = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    if (request.current || composing.current) return;
    const controller = new AbortController();
    request.current = controller;
    setStage('loading');
    setError('');
    try {
      const catalog = await source.read(controller.signal);
      if (controller.signal.aborted) return;
      setForm({
        catalog,
        draft: {
          positive: catalog.voltages.length === 1 ? catalog.voltages[0].vector : '',
          negative: ground,
          start: String(catalog.startS),
          end: String(catalog.endS),
          loads: Array.from({ length: loadCount }, () => ({ vector: keepCurrent, reverse: false })),
        },
      });
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error ? error.message : 'Could not open the completed SPICE result.',
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setStage('ready');
      }
    }
  }, [loadCount, source]);

  useLayoutEffect(() => {
    void loadCatalog();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [loadCatalog]);

  const draft = form?.draft;
  const startS = readQuantity(draft?.start ?? '', 's');
  const endS = readQuantity(draft?.end ?? '', 's');
  const startValid = Number.isFinite(startS) && startS >= 0;
  const endValid = Number.isFinite(endS) && endS > startS;
  const loads = draft?.loads.flatMap(({ vector, reverse }, index) =>
    vector === keepCurrent ? [] : [{ index, vector, reverse }],
  );
  const ready = stage === 'ready';
  const valid = Boolean(draft?.positive && startValid && endValid && loads?.length);

  function patch(changes: Partial<Draft>) {
    if (form) setForm({ ...form, draft: { ...form.draft, ...changes } });
  }

  function patchLoad(index: number, changes: Partial<LoadChoice>) {
    if (draft)
      patch({
        loads: draft.loads.map((load, row) => (row === index ? { ...load, ...changes } : load)),
      });
  }

  function guardComposingButton(event: MouseEvent<HTMLElement>) {
    if (composing.current && event.target instanceof Element && event.target.closest('button')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function importValues() {
    if (!form || !draft || !loads || !valid || !ready || composing.current || request.current)
      return;
    const controller = new AbortController();
    request.current = controller;
    setStage('importing');
    setError('');
    try {
      const values = await source.import(
        {
          resultId: form.catalog.resultId,
          startS,
          endS,
          positive: draft.positive,
          negative: draft.negative === ground ? null : draft.negative,
          loads,
        },
        controller.signal,
      );
      if (!controller.signal.aborted) onApply(values);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error ? error.message : 'Could not import the selected SPICE traces.',
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setStage('ready');
      }
    }
  }

  const voltages =
    form?.catalog.voltages.map(({ vector, label }) => ({ value: vector, label })) ?? [];
  const currents = [
    { value: keepCurrent, label: 'Keep current' },
    ...(form?.catalog.currents.map(({ vector, label }) => ({ value: vector, label })) ?? []),
  ];
  const close = () => {
    if (!composing.current) onClose();
  };

  return (
    <Dialog
      compact
      title="Import from SPICE"
      icon={<Download size={20} />}
      busy={isComposing}
      onClose={close}
      footer={
        <>
          <FooterAction label="Cancel" variant="secondary" disabled={isComposing} onClick={close} />
          {form ? (
            <FooterAction
              label="Import"
              busy={stage === 'importing'}
              busyLabel="Importing…"
              disabled={!valid || !ready || isComposing}
              onClick={() => void importValues()}
            />
          ) : (
            error && <FooterAction label="Retry" onClick={() => void loadCatalog()} />
          )}
        </>
      }
    >
      <div
        className={styles.importForm}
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
      >
        {draft && (
          <>
            <div className={styles.importRow}>
              <TraceField
                label="Source voltage"
                value={draft.positive}
                options={voltages.filter(({ value }) => value !== draft.negative)}
                disabled={!ready}
                onChange={(positive) => patch({ positive })}
              />
              <TraceField
                label="Reference"
                value={draft.negative}
                options={[
                  { value: ground, label: 'SPICE ground' },
                  ...voltages.filter(({ value }) => value !== draft.positive),
                ]}
                disabled={!ready}
                onChange={(negative) => patch({ negative })}
              />
            </div>
            <div className={styles.importRow}>
              <label className="layout-field">
                <span>Start time</span>
                <QuantityInput
                  aria-label="Start time"
                  aria-invalid={!startValid}
                  autoScale
                  decimalPlaces={2}
                  unit="s"
                  value={draft.start}
                  disabled={!ready}
                  onValueChange={(start) => patch({ start })}
                />
              </label>
              <label className="layout-field">
                <span>End time</span>
                <QuantityInput
                  aria-label="End time"
                  aria-invalid={!endValid}
                  autoScale
                  decimalPlaces={2}
                  unit="s"
                  value={draft.end}
                  disabled={!ready}
                  onValueChange={(end) => patch({ end })}
                />
              </label>
            </div>
            {draft.loads.map(({ vector, reverse }, index) => (
              <div className={`${styles.importRow} ${styles.importLoad}`} key={index}>
                <TraceField
                  label={`Load ${index + 1} current`}
                  value={vector}
                  options={currents}
                  disabled={!ready}
                  onChange={(next) => patchLoad(index, { vector: next, reverse: false })}
                />
                <TraceField
                  label="Direction"
                  name={`Load ${index + 1} direction`}
                  value={reverse ? 'reverse' : 'recorded'}
                  options={directions}
                  disabled={!ready || vector === keepCurrent}
                  onChange={(next) => patchLoad(index, { reverse: next === 'reverse' })}
                />
              </div>
            ))}
          </>
        )}
        {stage === 'loading' && (
          <p className={styles.note} role="status">
            Loading SPICE result…
          </p>
        )}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
