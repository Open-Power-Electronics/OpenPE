'use client';
import QuantityInput from './QuantityInput';
import PropertyDeleteButton from './PropertyDeleteButton';
import { PropertyTab, PropertyTabs } from './PropertyTabs';
import { PropertyGrid, PropertySelect, PropertyToggle } from './LayoutPropertyFields';
import { quantityLabel } from './quantity-units';

import { useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { ArrowLeft, Box, Scan, SlidersHorizontal, X } from 'lucide-react';
import ColorField, { parseHexColor } from './ColorField';
import { isCommandModifier } from '@/lib/command-modifier';
import { modelCadColor, validateModelCadObject, type ModelCadObject } from '@/lib/model-cad';
import type { SelectOption } from './Select';
import { parseNumericInput as numeric } from './numeric-input';
import {
  extrusionFace,
  geometryDraft,
  geometryChoices,
  geometryAt,
  editedGeometry,
  booleanOperations,
  type GeometryDraft,
} from './model-cad-parameters';
import styles from './ModelCadPanel.module.css';

type ModelCadPanelMode = 'box' | 'cylinder' | 'move' | 'edit';
type NumericKey = keyof GeometryDraft['values'];
type Draft = GeometryDraft & {
  stage: 'general' | 'solid';
  name: string;
  footprintId?: string;
  material: ModelCadObject['material'];
  color?: string;
  colorText?: string;
};

function draftFor(
  object: ModelCadObject | null,
  path = '',
  stage: Draft['stage'] = 'general',
): Draft {
  return {
    stage,
    name: object?.name ?? '',
    footprintId: object?.footprintId,
    ...geometryDraft(object, path),
    material: object?.material ?? 'aluminium',
    color: object?.color,
  };
}

function objectFor(draft: Draft, base: ModelCadObject) {
  const next = {
    ...editedGeometry(base, draft),
    name: draft.name,
    material: draft.material,
    opacity:
      draft.values.opacity === String(base.opacity * 100)
        ? base.opacity
        : numeric(draft.values.opacity, 'Opacity') / 100,
  };
  if (draft.footprintId) next.footprintId = draft.footprintId;
  else delete next.footprintId;
  const color = draft.colorText === undefined ? draft.color : parseHexColor(draft.colorText);
  if (color === null) throw new Error('Enter a six-digit HEX color.');
  if (color === undefined) delete next.color;
  else next.color = color;
  return validateModelCadObject(next);
}

export function AssemblyProperties({
  solid = false,
  action,
  children,
}: {
  solid?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`model-properties-body ${styles.inspector}`}>
      <PropertyTabs action={action}>
        <PropertyTab label={solid ? 'Solid' : 'General'} icon={solid ? Box : SlidersHorizontal}>
          {children}
        </PropertyTab>
      </PropertyTabs>
    </div>
  );
}

export default function ModelCadPanel({
  object,
  footprints,
  mode,
  visible,
  disabled,
  revision,
  onClose,
  onDraftChange,
  onDirtyChange,
  onApply,
  onRequestSave,
  onRemove,
  onMachine,
  onLocate,
  onSketch,
  rotationRequest,
}: {
  object: ModelCadObject | null;
  footprints?: SelectOption[];
  mode: ModelCadPanelMode;
  visible: boolean;
  disabled: boolean;
  revision: string;
  onClose: () => void;
  onDraftChange: (draft: ModelCadObject | null, positionEdited?: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onApply: (object: ModelCadObject, baseRevision: string) => Promise<void>;
  onRequestSave?: (saveAs: boolean) => void;
  onRemove?: () => Promise<void>;
  onMachine?: () => void;
  onLocate?: () => void;
  onSketch?: (path: string) => void;
  rotationRequest?: { sequence: number; degrees: number } | null;
}) {
  const incomingKey = JSON.stringify(object);
  const [base, setBase] = useState({ object, key: incomingKey, revision, mode });
  const [draft, setDraft] = useState(() => draftFor(object));
  const currentDraft = useRef(draft);
  const composing = useRef(false);
  currentDraft.current = draft;
  const [dirty, setDirty] = useState(false);
  const currentDirty = useRef(dirty);
  currentDirty.current = dirty;
  const [busy, setBusy] = useState(false);
  const committing = useRef(false);
  const [error, setError] = useState('');
  const focusedInput = useRef<{
    input: HTMLInputElement;
    draft: Draft;
    dirty: boolean;
    error: string;
  } | null>(null);
  const draftCallback = useRef(onDraftChange);
  draftCallback.current = onDraftChange;
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const baseOutdated = base.key !== incomingKey || base.revision !== revision;
  const stale = dirty && baseOutdated && !busy;
  const changedSelection = base.object?.id !== object?.id || base.mode !== mode;
  const blocked = disabled || busy || !visible;
  const placement = mode !== 'edit';
  function updateDirty(next: boolean) {
    // Canvas commands may follow this same input before React commits the next
    // render. Publish their live guard together with the local draft change.
    dirtyCallback.current?.(next);
    currentDirty.current = next;
    setDirty(next);
  }

  useLayoutEffect(() => {
    if (changedSelection || (!dirty && baseOutdated)) {
      setBase({ object, key: incomingKey, revision, mode });
      // Keep the active operand through our own accepted edits.
      const current = currentDraft.current;
      const path =
        object &&
        !changedSelection &&
        geometryChoices(object).some((item) => item.value === current.path)
          ? current.path
          : '';
      const next = draftFor(
        object,
        path,
        changedSelection || current.path !== path ? 'general' : current.stage,
      );
      // Tab can focus the next field before the previous edit finishes.
      if (focusedInput.current)
        focusedInput.current = { ...focusedInput.current, draft: next, dirty: false, error: '' };
      currentDraft.current = next;
      setDraft(next);
      updateDirty(false);
      setError('');
    }
  }, [incomingKey, revision, mode, changedSelection, dirty, object, baseOutdated, base.mode]);

  const parsed = useMemo(() => {
    if (!base.object) return { object: null, error: '' };
    try {
      return { object: objectFor(draft, base.object), error: '' };
    } catch (cause) {
      return { object: null, error: (cause as Error).message };
    }
  }, [base.object, draft, mode]);
  const validKey = JSON.stringify(parsed.object);
  const lastRotationRequest = useRef(rotationRequest);
  useLayoutEffect(() => {
    if (rotationRequest === lastRotationRequest.current) return;
    const previousDegrees = lastRotationRequest.current?.degrees ?? 0;
    lastRotationRequest.current = rotationRequest;
    if (
      !rotationRequest ||
      !placement ||
      blocked ||
      baseOutdated ||
      changedSelection ||
      !parsed.object
    )
      return;
    // Rotate the same form draft that owns dimensions and pose. Changing
    // only the preview would leave the settings stale or lose the turn on edit.
    const degrees = parsed.object.rotation.z + rotationRequest.degrees - previousDegrees;
    const z = ((((degrees + 180) % 360) + 360) % 360) - 180;
    edit((previous) => ({ ...previous, values: { ...previous.values, rz: String(z) } }));
  }, [rotationRequest, placement, blocked, baseOutdated, changedSelection, parsed.object]);
  useLayoutEffect(() => {
    draftCallback.current(blocked || baseOutdated || changedSelection ? null : parsed.object);
  }, [validKey, blocked, baseOutdated, changedSelection, mode]);
  useLayoutEffect(() => () => draftCallback.current(null), []);

  function edit(update: (previous: Draft) => Draft, positionEdited = false) {
    const next = update(currentDraft.current);
    currentDraft.current = next;
    setDraft(next);
    updateDirty(true);
    setError('');
    publishDraft(next, positionEdited);
  }
  function publishDraft(next: Draft, positionEdited = false) {
    // An input and a canvas key can share a browser event batch. Publish that
    // input's validated object now, rather than letting a prior valid draft
    // place after a newer invalid value or lose the latest valid parameters.
    let object: ModelCadObject | null = null;
    if (!blocked && !baseOutdated && !changedSelection && base.object)
      try {
        object = objectFor(next, base.object);
      } catch {}
    draftCallback.current(object, positionEdited);
  }
  function reset() {
    focusedInput.current = null;
    setBase({ object, key: incomingKey, revision, mode });
    const next = draftFor(object);
    currentDraft.current = next;
    setDraft(next);
    updateDirty(false);
    setError('');
  }
  async function commit() {
    if (
      blocked ||
      baseOutdated ||
      changedSelection ||
      !base.object ||
      mode !== 'edit' ||
      composing.current ||
      committing.current
    )
      return false;
    if (!currentDirty.current) return true;
    committing.current = true;
    setError('');
    try {
      // A choice can update the draft and commit it in the same event.
      const next = objectFor(currentDraft.current, base.object);
      if (JSON.stringify(next) !== base.key) {
        setBusy(true);
        await onApply(next, base.revision);
      }
      updateDirty(false);
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      committing.current = false;
      setBusy(false);
    }
  }
  function choose(update: (previous: Draft) => Draft) {
    if (blocked || baseOutdated || composing.current || committing.current) return;
    edit(update);
    void commit();
  }
  function leaveField(event: FocusEvent<HTMLLabelElement>) {
    const target = event.relatedTarget;
    if (
      target instanceof Element &&
      (event.currentTarget.contains(target) ||
        target.closest('.editor-display-disclosure, .editor-view-switch, .sidebar-toggle'))
    )
      return;
    void commit();
  }
  async function remove() {
    if (
      composing.current ||
      blocked ||
      currentDirty.current ||
      baseOutdated ||
      changedSelection ||
      !base.object ||
      mode !== 'edit' ||
      !onRemove
    )
      return;
    setBusy(true);
    setError('');
    try {
      await onRemove();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function selectGeometry(path: string, stage = draft.stage) {
    if (!base.object || currentDirty.current || blocked || composing.current || baseOutdated)
      return;
    focusedInput.current = null;
    const next = draftFor(base.object, path, stage);
    currentDraft.current = next;
    setDraft(next);
    setError('');
  }
  function numberField(key: NumericKey, label: string, accessibleLabel = label) {
    return (
      <label key={key} className="layout-field" onBlur={leaveField}>
        <span>{quantityLabel(label)}</span>
        <QuantityInput
          decimalPlaces={2}
          unit={key === 'opacity' ? '%' : key.startsWith('r') ? '°' : 'mm'}
          aria-label={accessibleLabel}
          inputMode="decimal"
          value={draft.values[key]}
          disabled={!busy && (blocked || stale)}
          readOnly={busy}
          onValueChange={(value) => {
            edit(
              (previous) => ({ ...previous, values: { ...previous.values, [key]: value } }),
              key === 'x' || key === 'y',
            );
          }}
        />
      </label>
    );
  }
  const validationError =
    stale || changedSelection
      ? 'The project changed. Reload parameters before applying this draft.'
      : error || (dirty ? parsed.error : '');
  const title = placement
    ? mode === 'move'
      ? 'Move solid'
      : mode === 'box'
        ? 'Box'
        : 'Cylinder'
    : 'Solid properties';
  const target = base.object && geometryAt(base.object, draft.path).shape;
  const nested = Boolean(draft.path);
  const circular = target?.kind === 'cylinder' || target?.profile?.kind === 'circle';
  const geometry = useMemo(
    () => (base.object?.boolean ? geometryChoices(base.object) : []),
    [base.object],
  );
  const face = target && extrusionFace(target);
  const general = draft.stage === 'general';
  const advanced =
    base.object &&
    (base.object.boolean || base.object.kind === 'extrusion' || base.object.edgeTreatment);
  function jumpTo(stage: Draft['stage']) {
    if (composing.current || currentDirty.current || blocked || baseOutdated) return;
    selectGeometry(stage === 'general' ? '' : draft.path, stage);
    if (stage === 'solid') onLocate?.();
  }
  const color = `#${modelCadColor(draft).toString(16).padStart(6, '0')}`;
  const dimensionFields = (
    <>
      {numberField('length', circular ? 'Diameter (mm)' : 'Length (mm)')}
      {draft.taper && numberField('top', 'Top diameter (mm)')}
      {!circular && numberField('width', 'Width (mm)')}
      {numberField('height', 'Height (mm)')}
    </>
  );

  const fields = (
    <>
      {placement && (
        <section className="layout-property-section">
          <h3>{mode === 'move' ? title : 'Place ' + title.toLowerCase()}</h3>
        </section>
      )}
      {!placement && general && (
        <section className="layout-property-section" aria-label="Solid appearance">
          <label className="layout-field" onBlur={leaveField}>
            <span>
              Name
              {!placement && dirty && (
                <span
                  className={styles.draftIndicator}
                  role="status"
                  aria-label="Unapplied changes"
                  title="Unapplied changes"
                />
              )}
            </span>
            <input
              aria-label="Solid name"
              value={draft.name}
              disabled={!busy && (blocked || stale)}
              readOnly={busy}
              onChange={(event) => {
                const name = event.target.value;
                edit((previous) => ({ ...previous, name }));
              }}
            />
          </label>

          {footprints && footprints.length > 1 && (
            <PropertySelect
              displayLabel="Footprint"
              label="Linked footprint"
              hint="Use linked solids in Assembly in place of the footprint’s STEP models"
              value={draft.footprintId ?? ''}
              options={footprints}
              popupMaxOptions={9}
              disabled={blocked || stale}
              onChange={(footprintId) => choose((previous) => ({ ...previous, footprintId }))}
            />
          )}
          <PropertySelect
            displayLabel="Material"
            label="Solid material"
            value={draft.material}
            options={[
              { value: 'aluminium', label: 'Aluminium' },
              { value: 'pmma', label: 'PMMA' },
              { value: 'plastic', label: 'Plastic' },
            ]}
            disabled={blocked || stale}
            onChange={(material) =>
              choose((previous) => ({
                ...previous,
                material: material as ModelCadObject['material'],
              }))
            }
          />

          {numberField('opacity', 'Opacity (%)')}
          <div className={styles.colorField} role="group" aria-label="Color">
            <span>Color</span>
            <ColorField
              label="Solid color"
              hexLabel="Solid HEX color"
              value={color}
              text={draft.colorText}
              disabled={blocked || stale}
              composing={composing}
              resetLabel="Use material color"
              resetDisabled={draft.color === undefined}
              onReset={() =>
                edit((previous) => ({
                  ...previous,
                  color: undefined,
                  colorText: undefined,
                }))
              }
              onEdit={(colorText) => edit((previous) => ({ ...previous, colorText }))}
              onCommit={() => void commit()}
              onChange={(next) => {
                if (next !== color || draft.colorText !== undefined)
                  edit((previous) => ({ ...previous, color: next, colorText: undefined }));
              }}
            />
          </div>
        </section>
      )}
      {!placement && (
        <section className="layout-property-section">
          <div className={styles.navigation}>
            {!general && (
              <button
                className="icon-button"
                type="button"
                disabled={blocked || dirty}
                onClick={() => jumpTo('general')}
                title="Back to General"
                aria-label="Back to General"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <button
              type="button"
              className="secondary layout-owner-action"
              title="Edit the profile in Sketch"
              disabled={blocked || dirty || !onSketch}
              onClick={() => {
                if (!composing.current) onSketch?.(draft.path);
              }}
            >
              <Scan size={16} aria-hidden />
              2D face
            </button>
            <button
              type="button"
              className="secondary layout-owner-action"
              aria-pressed={draft.stage === 'solid'}
              disabled={blocked || dirty}
              onClick={() => jumpTo('solid')}
            >
              <Box size={16} aria-hidden />
              3D solid
            </button>
          </div>
          {!general && geometry.length > 1 && !extrusionFace(base.object!) && (
            <PropertySelect
              label="Geometry"
              value={draft.path}
              options={geometry}
              disabled={blocked || dirty || stale}
              popupMaxOptions={8}
              onChange={(path) => selectGeometry(path)}
            />
          )}
        </section>
      )}
      {mode !== 'move' && (placement || !general || !advanced) && (
        <section className="layout-property-section" aria-label="Solid dimensions">
          {target?.boolean && !face ? (
            <PropertySelect
              label="Operation"
              value={draft.operation!}
              options={booleanOperations}
              disabled={blocked || stale}
              onChange={(operation) =>
                choose((previous) => ({
                  ...previous,
                  operation: operation as Draft['operation'],
                }))
              }
            />
          ) : (
            <>
              {!placement && target?.kind === 'cylinder' && !target.edgeTreatment && (
                <PropertyToggle
                  label="Taper top"
                  checked={draft.taper}
                  disabled={blocked || stale}
                  onChange={(taper) => choose((previous) => ({ ...previous, taper }))}
                />
              )}
              {general ? (
                <PropertyGrid columns={circular && !draft.taper ? 2 : 3}>
                  {dimensionFields}
                </PropertyGrid>
              ) : (
                <>
                  <h3>Extrusion</h3>
                  {numberField('height', 'Distance (mm)', 'Extrusion distance (mm)')}
                  {draft.taper && numberField('top', 'Top diameter (mm)')}
                  {target?.edgeTreatment &&
                    numberField(
                      'distance',
                      target.edgeTreatment.kind === 'fillet'
                        ? 'Fillet radius (mm)'
                        : 'Chamfer distance (mm)',
                    )}
                </>
              )}
            </>
          )}
        </section>
      )}
      {!nested && general && onMachine && (
        <button
          className="secondary layout-owner-action"
          type="button"
          disabled={dirty || blocked || stale}
          onClick={() => {
            if (!composing.current) onMachine();
          }}
        >
          Edit machining
        </button>
      )}
      <section className="layout-property-section" aria-label="Solid position">
        <h3>{nested ? 'Local position' : 'Position'}</h3>
        <PropertyGrid columns={3}>
          {(['x', 'y', 'z'] as const).map((axis) =>
            numberField(axis, axis.toUpperCase(), `Solid ${axis.toUpperCase()} position (mm)`),
          )}
        </PropertyGrid>
      </section>
      <section className="layout-property-section" aria-label="Solid rotation">
        <h3>{nested ? 'Local rotation' : 'Rotation'}</h3>
        <PropertyGrid columns={3}>
          {(['rx', 'ry', 'rz'] as const).map((axis) =>
            numberField(
              axis,
              axis.slice(1).toUpperCase(),
              `Solid ${axis.slice(1).toUpperCase()} rotation (degrees)`,
            ),
          )}
        </PropertyGrid>
      </section>
    </>
  );

  return (
    <aside
      className={
        placement
          ? `model-tool-popup editor-tool-sheet ${styles.placement}`
          : 'model-properties-content'
      }
      data-cad-mode={placement ? mode : undefined}
      hidden={!visible}
      aria-label={`${title} settings`}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onFocusCapture={(event) => {
        if (event.target instanceof HTMLInputElement)
          focusedInput.current = {
            input: event.target,
            draft: currentDraft.current,
            dirty: currentDirty.current,
            error,
          };
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        const save = isCommandModifier(event) && event.key.toLowerCase() === 's';
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (event.key === 'Enter' || event.key === 'Escape' || save) event.preventDefault();
          return;
        }
        if (
          mode === 'edit' &&
          !event.defaultPrevented &&
          event.target instanceof HTMLInputElement
        ) {
          if (save && onRequestSave) {
            event.preventDefault();
            const saveAs = event.shiftKey;
            if (!event.repeat)
              void commit().then((accepted) => {
                if (accepted) onRequestSave(saveAs);
              });
            return;
          }
          if (event.key === 'Enter' && event.target.type === 'text') {
            event.preventDefault();
            if (!event.repeat) void commit();
            return;
          }
        }
        if (event.key !== 'Escape' || event.defaultPrevented || busy) return;
        if (event.target instanceof HTMLInputElement) {
          event.preventDefault();
          const snapshot = focusedInput.current;
          if (!snapshot || snapshot.input !== event.target) return;
          setError(snapshot.error);
          const positionEdited =
            currentDraft.current.values.x !== snapshot.draft.values.x ||
            currentDraft.current.values.y !== snapshot.draft.values.y;
          currentDraft.current = snapshot.draft;
          setDraft(snapshot.draft);
          updateDirty(snapshot.dirty);
          publishDraft(snapshot.draft, positionEdited);
          return;
        }
        if (!general) jumpTo('general');
        else onClose();
      }}
    >
      {placement ? (
        <>
          <form onSubmit={(event) => event.preventDefault()}>
            <div className={styles.parameters}>
              {mode === 'move' ? (
                fields
              ) : (
                <section aria-label="Solid dimensions">{dimensionFields}</section>
              )}
              {validationError && <p role="alert">{validationError}</p>}
            </div>
          </form>
          <button
            type="button"
            className="icon-button"
            aria-label="Cancel"
            title="Cancel"
            disabled={busy}
            onClick={() => {
              if (!composing.current) onClose();
            }}
          >
            <X size={17} aria-hidden />
          </button>
        </>
      ) : (
        <AssemblyProperties
          solid={!general}
          action={
            <PropertyDeleteButton
              disabled={
                blocked ||
                dirty ||
                nested ||
                baseOutdated ||
                changedSelection ||
                !base.object ||
                !onRemove
              }
              onClick={() => void remove()}
            />
          }
        >
          {validationError && (
            <div className={styles.error}>
              <p role="alert">{validationError}</p>
              {(stale || changedSelection) && (
                <button
                  type="button"
                  className="dialog-button secondary"
                  aria-label="Reload solid parameters"
                  disabled={blocked}
                  onClick={reset}
                >
                  Reload
                </button>
              )}
            </div>
          )}

          {fields}
        </AssemblyProperties>
      )}
    </aside>
  );
}
