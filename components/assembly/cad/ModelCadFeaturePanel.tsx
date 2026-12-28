'use client';
import { CadError } from '../../OperationNotice';
import ModelCadTreatment, { type Treatment } from './ModelCadTreatment';
import QuantityInput from '../../QuantityInput';
import type { ModelCadSketchExtrusion } from '@/lib/assembly/cad/sketch';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Box, Check, Eraser, X } from 'lucide-react';
import { uid } from '@/lib/circuit';
import {
  newModelCadBooleanObject,
  validateModelCadObject,
  type ModelCadObject,
  type ModelCadBooleanOperation,
} from '@/lib/assembly/cad/geometry';
import Select from '../../Select';
import { edgeBoundary, type ModelCadDisplayEdge } from './model-cad-boundaries';
import { parseNumericInput } from '../../numeric-input';
import { booleanOperations } from './model-cad-parameters';
import styles from './ModelCadFeaturePanel.module.css';

export type ModelCadFeatureMode = 'sketch' | 'edges' | 'boolean';
export type ModelCadFeatureAction =
  | { kind: 'solid'; object: ModelCadObject }
  | { kind: 'sketch'; sketch: ModelCadSketchExtrusion; object: ModelCadObject }
  | {
      kind: 'boolean';
      object: ModelCadObject;
      operation: 'union' | 'difference' | 'intersection';
      targetId: string;
      toolId: string;
      resultId: string;
    };

export default function ModelCadFeaturePanel({
  mode,
  initialTreatment,
  initialOperation,
  object,
  objects,
  disabled,
  revision,
  baseRevision,
  selectedEdges,
  selectableEdges,
  booleanOperands,
  onBooleanOperandsChange,
  booleanSelectionError,
  booleanSelectionOwners = [],
  onClose,
  onPreview,
  onApply,
}: {
  mode: Exclude<ModelCadFeatureMode, 'sketch'>;
  initialTreatment: Treatment;
  initialOperation: ModelCadBooleanOperation;
  object: ModelCadObject | null;
  objects: readonly ModelCadObject[];
  disabled: boolean;
  revision: string;
  baseRevision: string;
  selectedEdges: readonly string[];
  selectableEdges: readonly ModelCadDisplayEdge[];
  booleanOperands: readonly string[];
  onBooleanOperandsChange: (ids: string[]) => void;
  booleanSelectionError?: string;
  booleanSelectionOwners?: readonly string[];
  onClose: () => void;
  onPreview: (object: ModelCadObject | null, replacedIds?: readonly string[]) => void;
  onApply: (action: ModelCadFeatureAction) => Promise<void>;
}) {
  const [treatment, setTreatment] = useState(initialTreatment);
  const [distanceDraft, setDistance] = useState<string | null>(null);
  const resultEdges = selectableEdges.some((edge) => edge.id.startsWith('result:'));
  const distance =
    distanceDraft ?? String(resultEdges ? 0.5 : (object?.edgeTreatment?.distanceMm ?? 0.5));
  const [operation, setOperation] = useState(initialOperation);
  const [targetId = '', toolId = ''] = booleanOperands;
  const [resultId] = useState(uid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const composition = useRef(false);
  const focusDistance = useRef(distance);
  const stale = revision !== baseRevision;
  const parsed = useMemo(() => {
    try {
      if (mode === 'boolean') {
        if (booleanSelectionError) throw new Error(booleanSelectionError);
        if (booleanOperands.length < 2) return { object: null, error: '' };
        if (booleanOperands.length !== 2) throw new Error('Select exactly two different solids.');
        const target = objects.find((body) => body.id === targetId);
        const tool = objects.find((body) => body.id === toolId);
        if (!target || !tool || target.id === tool.id)
          throw new Error('Select two different available solids.');
        return { object: newModelCadBooleanObject(target, tool, operation, resultId), error: '' };
      }
      if (!object || !selectedEdges.length) return { object: null, error: '' };
      const distanceMm = parseNumericInput(
        distance,
        treatment === 'fillet' ? 'Radius' : 'Distance',
      );
      const targets = selectedEdges.map((id) => {
        const edge = selectableEdges.find((item) => item.id === id);
        if (!edge) throw new Error('The selected edge is no longer available.');
        return edge;
      });
      const change = resultEdges
        ? {
            finishes: [
              ...(object.finishes ?? []),
              { kind: treatment, distanceMm, edges: targets.map(edgeBoundary) },
            ],
          }
        : { edgeTreatment: { kind: treatment, distanceMm, edges: [...selectedEdges] } };
      return {
        object: validateModelCadObject({ ...object, ...change }),
        error: '',
      };
    } catch (cause) {
      return { object: null, error: (cause as Error).message };
    }
  }, [
    mode,
    treatment,
    object,
    objects,
    targetId,
    toolId,
    booleanOperands.length,
    booleanSelectionError,
    operation,
    resultId,
    distance,
    selectedEdges,
    selectableEdges,
    resultEdges,
  ]);
  useEffect(() => {
    // Drop the previous shape immediately. Let changes to the chosen edges,
    // type and numeric field settle before asking the kernel for the next one.
    onPreview(null);
    const next = parsed.object;
    if (stale || !next) return;
    const replaced = mode === 'boolean' ? [targetId, toolId] : object ? [object.id] : [];
    const timer = setTimeout(() => onPreview(next, replaced), 220);
    return () => clearTimeout(timer);
  }, [parsed.object, stale, onPreview, mode, targetId, toolId, object]);
  useEffect(() => () => onPreview(null), [onPreview]);
  useEffect(() => setError(''), [targetId, toolId, booleanSelectionError]);
  const title = mode === 'boolean' ? 'Boolean' : 'Edge treatment';
  const locked = disabled || busy || stale;
  const applyLabel =
    mode === 'boolean'
      ? 'Combine solids'
      : treatment === 'fillet'
        ? 'Apply fillet'
        : 'Apply chamfer';
  const canSwap =
    booleanOperands.length === 2 &&
    targetId !== toolId &&
    [targetId, toolId].every((id) => objects.some((body) => body.id === id));
  async function apply() {
    if (disabled || stale || busy || !parsed.object || composition.current) return;
    setBusy(true);
    setError('');
    try {
      await onApply(
        mode === 'boolean'
          ? { kind: 'boolean', operation, targetId, toolId, resultId, object: parsed.object }
          : { kind: 'solid', object: parsed.object },
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside
      className={styles.command}
      data-cad-strip={mode}
      aria-label={`${title} settings`}
      onCompositionStart={() => {
        composition.current = true;
      }}
      onCompositionEnd={() => {
        composition.current = false;
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.defaultPrevented) return;
        if (
          (event.key === 'Enter' && event.repeat) ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229 ||
          composition.current
        ) {
          if (event.key === 'Enter') event.preventDefault();
          return;
        }
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          if (event.target instanceof HTMLInputElement && focusDistance.current !== distance) {
            setDistance(focusDistance.current);
            setError('');
            return;
          }
          onClose();
        }
      }}
    >
      <form
        className={styles.bar}
        onSubmit={(event) => {
          event.preventDefault();
          if (!composition.current) void apply();
        }}
      >
        <div className={'layout-tool-settings-content ' + styles.controls}>
          {mode === 'edges' ? (
            <>
              <ModelCadTreatment
                label="Edge treatment"
                value={treatment}
                disabled={locked}
                onChange={(kind) => {
                  if (composition.current) return;
                  setTreatment(kind);
                  setError('');
                }}
              />
              <label className="layout-field">
                <span>{treatment === 'fillet' ? 'Radius' : 'Distance'}</span>
                <QuantityInput
                  unit="mm"
                  autoFocus={selectedEdges.length > 0}
                  aria-invalid={Boolean(parsed.error) || undefined}
                  aria-label={
                    treatment === 'fillet' ? 'Fillet radius (mm)' : 'Chamfer distance (mm)'
                  }
                  inputMode="decimal"
                  value={distance}
                  disabled={locked}
                  onFocus={(event) => {
                    focusDistance.current = distance;
                    event.currentTarget.select();
                  }}
                  onValueChange={(inputValue) => {
                    setDistance(inputValue);
                    setError('');
                  }}
                />
              </label>
            </>
          ) : (
            <>
              <Select
                label="Boolean operation"
                value={operation}
                options={booleanOperations}
                disabled={locked}
                onChange={(value) => {
                  if (composition.current) return;
                  setOperation(value as typeof operation);
                  setError('');
                }}
              />
              <section className={styles.operands} aria-label="Boolean operands">
                {(['target', 'tool'] as const).map((role, index) => {
                  const id = booleanOperands[index];
                  const other = booleanOperands[1 - index];
                  const name = role === 'target' ? 'Target' : 'Tool';
                  const label = 'Remove Boolean ' + role;
                  return (
                    <div key={role} className={styles.operand}>
                      {index === 1 && (
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Swap operands"
                          title="Swap operands"
                          disabled={locked || !canSwap}
                          onClick={() => {
                            if (composition.current) return;
                            onBooleanOperandsChange([toolId, targetId]);
                            setError('');
                          }}
                        >
                          <ArrowRightLeft size={15} aria-hidden />
                        </button>
                      )}
                      <Select
                        label={'Boolean ' + role}
                        value={id ?? ''}
                        hint={name}
                        placeholder={id ? 'Unavailable solid' : name}
                        disabled={locked || (index === 1 && !targetId)}
                        options={objects.map((solid) => ({
                          value: solid.id,
                          label: solid.name,
                          disabled: solid.id === other,
                        }))}
                        popupMaxOptions={8}
                        popupMatchWidth="content"
                        onChange={(value) => {
                          if (composition.current) return;
                          const next = booleanOperands.slice(0, 2);
                          next[index] = value;
                          onBooleanOperandsChange(next);
                          setError('');
                        }}
                      />
                      {id && (
                        <button
                          type="button"
                          className={'icon-button ' + styles.remove}
                          disabled={locked}
                          aria-label={label}
                          title={label}
                          onClick={() => {
                            if (composition.current) return;
                            onBooleanOperandsChange(
                              booleanOperands.filter((_, slot) => slot !== index),
                            );
                            setError('');
                          }}
                        >
                          <X size={13} aria-hidden />
                        </button>
                      )}
                    </div>
                  );
                })}
                {booleanSelectionError && booleanSelectionOwners.length > 0 ? (
                  <button
                    type="button"
                    className="icon-button"
                    disabled={locked || booleanSelectionOwners.length > 2}
                    aria-label="Use owning solids"
                    title="Use owning solids"
                    onClick={() => {
                      if (!composition.current)
                        onBooleanOperandsChange([...booleanSelectionOwners]);
                    }}
                  >
                    <Box size={16} aria-hidden />
                  </button>
                ) : (
                  booleanOperands.length > 1 && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Clear selection"
                      title="Clear selection"
                      disabled={locked}
                      onClick={() => {
                        if (composition.current) return;
                        onBooleanOperandsChange([]);
                        setError('');
                      }}
                    >
                      <Eraser size={15} aria-hidden />
                    </button>
                  )
                )}
              </section>
            </>
          )}
        </div>
        <button
          type="submit"
          className={'icon-button ' + styles.apply}
          disabled={locked || !parsed.object}
          aria-label={applyLabel}
          title={applyLabel}
          aria-busy={busy}
        >
          <Check size={17} aria-hidden />
        </button>
        <button
          type="button"
          className="layout-tool-settings-close"
          aria-label="Cancel"
          title="Cancel"
          disabled={busy}
          onClick={() => {
            if (!composition.current) onClose();
          }}
        >
          <X size={16} aria-hidden />
        </button>
      </form>
      <CadError
        message={
          stale
            ? 'The project changed. Start the operation again.'
            : (mode === 'boolean' && booleanSelectionError) || error || parsed.error
        }
      />
    </aside>
  );
}
