'use client';
import ModelCadAction from './ModelCadAction';
import QuantityInput from '../../QuantityInput';
import PropertyDeleteButton from '../../PropertyDeleteButton';
import { PropertyTab, PropertyTabs } from '../../PropertyTabs';
import { PropertyGrid, PropertySelect, PropertyToggle } from '../../layout/LayoutPropertyFields';
import { quantityLabel } from '../../quantity-units';

import { useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Crosshair, Focus, Palette, Plus, SlidersHorizontal, X } from 'lucide-react';
import { supportsPanelLabels, type PanelLabel } from '@/lib/assembly/panel-labels';
import { panelLabelLimit } from '@/lib/assembly/cad/schema';
import { guardButtonActivation } from '../../button-activation';
import { ModelIcon } from '../../EditorIcons';
import { CadError } from '../../OperationNotice';
import { updateMachinedSolid, type MachiningPart } from '@/lib/assembly/cad/machining';
import { machiningEntries } from './ModelCadProfileList';
import type { ModelCadSketch } from './ModelCadSketchPanel';
import {
  featureUnit,
  fieldNames,
  fieldsFor,
  profileFor,
  type Fields,
  type NumericField,
} from './model-cad-machining-fields';
import {
  canRotateCut,
  profileAxes,
  profileGroups,
  profileInspection,
  withMachiningProfile,
  type ProfileGroup,
} from './model-cad-machining-sketch';
import { parseHexColor } from '../../ColorField';
import { SolidIdentity, SolidAppearance } from './ModelCadPropertyFields';
import { isCommandModifier } from '@/lib/command-modifier';
import {
  modelCadColor,
  validateModelCadObject,
  type ModelCadObject,
} from '@/lib/assembly/cad/geometry';
import type { SelectOption } from '../../Select';
import { parseNumericInput as numeric } from '../../numeric-input';
import {
  extrusionFace,
  hasSolidSketch,
  geometryDraft,
  geometryChoices,
  geometryAt,
  editedGeometry,
  editFinishDistances,
  booleanOperations,
  type GeometryDraft,
} from './model-cad-parameters';
import styles from './ModelCadPanel.module.css';

type ModelCadPanelMode = 'box' | 'cylinder' | 'sphere' | 'cone' | 'move' | 'edit';
type NumericKey = keyof GeometryDraft['values'];
type LabelDraft = Pick<PanelLabel, 'text' | 'rotation'> & Record<'x' | 'y' | 'heightMm', string>;
type Draft = GeometryDraft & {
  section: 'General' | 'Geometry' | 'Appearance';
  feature?: { part: MachiningPart; group: ProfileGroup; fields: Fields };
  name: string;
  footprintId?: string;
  material: ModelCadObject['material'];
  color?: string;
  colorText?: string;
  labels: LabelDraft[];
};

function editableFeatures(object: ModelCadObject | null, part?: MachiningPart | null) {
  return part && object?.boolean && !extrusionFace(object) ? profileGroups(part) : [];
}

function draftFor(
  object: ModelCadObject | null,
  path = '',
  section: Draft['section'] = 'General',
  part?: MachiningPart | null,
  featureRow?: number,
): Draft {
  const groups =
    section === 'Geometry' && !path && featureRow !== undefined
      ? editableFeatures(object, part)
      : [];
  const group = groups.find(({ row }) => row === featureRow) ?? groups[0];
  return {
    section,
    feature: group && part ? { part, group, fields: fieldsFor(group.profile) } : undefined,
    name: object?.name ?? '',
    footprintId: object?.footprintId,
    ...geometryDraft(object, path),
    material: object?.material ?? 'aluminium',
    color: object?.color,
    labels: (object?.labels ?? []).map(({ text, rotation, x, y, heightMm }) => ({
      text,
      rotation,
      x: String(x),
      y: String(y),
      heightMm: String(heightMm),
    })),
  };
}

function objectFor(draft: Draft, base: ModelCadObject) {
  if (draft.feature) {
    const { part, group, fields } = draft.feature;
    const next = withMachiningProfile(part, group, profileFor(group.profile, fields));
    const object = next === part ? structuredClone(base) : updateMachinedSolid(base, next);
    editFinishDistances(object, draft);
    return validateModelCadObject(object);
  }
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
  if (draft.labels.length) {
    next.labels = draft.labels.map(({ text, x, y, heightMm, rotation }) => {
      if (!text.trim()) throw new Error('Enter a terminal name.');
      return {
        text,
        x: numeric(x, 'Label X'),
        y: numeric(y, 'Label Y'),
        heightMm: numeric(heightMm, 'Letter height'),
        rotation,
      };
    });
  } else delete next.labels;
  return validateModelCadObject(next);
}

export function AssemblyProperties({ children }: { children: ReactNode }) {
  return (
    <div className={`model-properties-body ${styles.inspector}`}>
      <PropertyTabs>
        <PropertyTab label="General" icon={SlidersHorizontal}>
          {children}
        </PropertyTab>
      </PropertyTabs>
    </div>
  );
}

export type PanelLabelPick = {
  id: string;
  top: number;
  place: (x: number, y: number) => void;
};

export default function ModelCadPanel({
  object,
  component = false,
  inspecting = false,
  machining,
  savedFeatureRow,
  footprints,
  mode,
  visible,
  disabled,
  revision,
  onClose,
  onDraftChange,
  onDirtyChange,
  onLabelPick,
  pickingLabel,
  onInspectFeature,
  onApply,
  onRequestSave,
  onRemove,
  onMachine,
  parameterDockRef,
  onSketchCut,
  solidActions,
  moveCursor,
  onConfirmMove,
  onLocate,
  onSketch,
  rotationRequest,
}: {
  object: ModelCadObject | null;
  component?: boolean;
  inspecting?: boolean;
  machining?: MachiningPart | null;
  savedFeatureRow?: number;
  footprints?: SelectOption[];
  mode: ModelCadPanelMode;
  visible: boolean;
  disabled: boolean;
  revision: string;
  onClose: () => void;
  onDraftChange: (draft: ModelCadObject | null, positionEdited?: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onLabelPick?: (pick: PanelLabelPick | null) => void;
  pickingLabel?: boolean;
  onInspectFeature?: (guide: ModelCadSketch | null) => void;
  onApply: (object: ModelCadObject, baseRevision: string) => Promise<void>;
  onRequestSave?: (saveAs: boolean) => void;
  onRemove?: () => Promise<void>;
  onMachine?: (row: number) => void;
  parameterDockRef?: (node: HTMLDivElement | null) => void;
  onSketchCut?: () => void;
  solidActions?: ReactNode;
  moveCursor?: { x: number; y: number } | null;
  onConfirmMove?: () => void;
  onLocate?: () => void;
  onSketch?: (path: string) => void;
  rotationRequest?: { sequence: number; degrees: number } | null;
}) {
  const incomingKey = JSON.stringify(object);
  const [base, setBase] = useState({ object, machining, key: incomingKey, revision, mode });
  const [draft, setDraft] = useState(() => draftFor(object));
  const [labelIndex, setLabelIndex] = useState(0);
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
  const unavailable = disabled || busy || !visible;
  const blocked = unavailable || inspecting;
  const placement = mode !== 'edit';
  // A point belongs to the exact field and body that requested it.
  useLayoutEffect(
    () => () => onLabelPick?.(null),
    [onLabelPick, draft, labelIndex, blocked, baseOutdated, changedSelection, revision],
  );
  function updateDirty(next: boolean) {
    // Canvas commands may follow this same input before React commits the next
    // render. Publish their live guard together with the local draft change.
    dirtyCallback.current?.(next);
    currentDirty.current = next;
    setDirty(next);
  }

  useLayoutEffect(() => {
    if (changedSelection || (!dirty && baseOutdated)) {
      if (changedSelection) setLabelIndex(0);
      setBase({ object, machining, key: incomingKey, revision, mode });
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
        changedSelection || current.path !== path ? 'General' : current.section,
        machining,
        current.feature?.group.row,
      );
      // Tab can focus the next field before the previous edit finishes.
      if (focusedInput.current)
        focusedInput.current = { ...focusedInput.current, draft: next, dirty: false, error: '' };
      currentDraft.current = next;
      setDraft(next);
      updateDirty(false);
      setError('');
    }
  }, [
    incomingKey,
    revision,
    mode,
    changedSelection,
    dirty,
    object,
    machining,
    baseOutdated,
    base.mode,
  ]);

  const parsed = useMemo(() => {
    if (!base.object) return { object: null, error: '' };
    try {
      return { object: objectFor(draft, base.object), error: '' };
    } catch (cause) {
      return { object: null, error: (cause as Error).message };
    }
  }, [base.object, draft, mode]);
  const validKey = JSON.stringify(parsed.object);
  useLayoutEffect(() => {
    const feature = draft.feature;
    if (
      !onInspectFeature ||
      !feature?.group.row ||
      !parsed.object ||
      blocked ||
      baseOutdated ||
      changedSelection
    )
      return;
    const profile = profileFor(feature.group.profile, feature.fields);
    onInspectFeature(profileInspection(feature.part, parsed.object, profile));
    return () => onInspectFeature(null);
  }, [draft.feature, parsed.object, blocked, baseOutdated, changedSelection, onInspectFeature]);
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
    setBase({ object, machining, key: incomingKey, revision, mode });
    const next = draftFor(object, '', changedSelection ? 'General' : draft.section, machining, 0);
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
        target.closest(
          '.editor-display-disclosure, .editor-view-switch, .sidebar-toggle, [data-label-pick]',
        ))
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
  function selectGeometry(path: string, section = draft.section, featureRow?: number) {
    if (
      !base.object ||
      currentDirty.current ||
      unavailable ||
      composing.current ||
      baseOutdated ||
      changedSelection
    )
      return false;
    focusedInput.current = null;
    const next = draftFor(base.object, path, section, base.machining, featureRow);
    currentDraft.current = next;
    setDraft(next);
    setError('');
    return true;
  }
  // Match a new sketch selection once. An explicit choice in Properties
  // then stays independent of pointer movement and edits in the tool sheet.
  const lastFeature = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (savedFeatureRow === lastFeature.current || unavailable) return;
    if (
      savedFeatureRow !== undefined &&
      draft.feature &&
      draft.feature.group.row !== savedFeatureRow &&
      !selectGeometry('', 'Geometry', savedFeatureRow)
    )
      return;
    lastFeature.current = savedFeatureRow;
  });
  // Capture both preview coordinates when editing one field or restoring focus.
  function displayedValues(source: Draft) {
    return moveCursor && parsed.object
      ? { ...source.values, x: String(moveCursor.x), y: String(moveCursor.y) }
      : source.values;
  }
  function numberField(key: NumericKey, label: string, accessibleLabel = label) {
    const planar = key === 'x' || key === 'y';
    return (
      <label key={key} className="layout-field" onBlur={leaveField}>
        <span>{quantityLabel(label)}</span>
        <QuantityInput
          decimalPlaces={2}
          unit={key === 'opacity' ? '%' : key.startsWith('r') ? '°' : 'mm'}
          aria-label={accessibleLabel}
          inputMode="decimal"
          value={planar ? displayedValues(draft)[key] : draft.values[key]}
          disabled={!busy && (blocked || stale)}
          readOnly={busy}
          onValueChange={(value) => {
            edit(
              (previous) => ({
                ...previous,
                values: { ...displayedValues(previous), [key]: value },
              }),
              planar,
            );
          }}
        />
      </label>
    );
  }
  function featureFields({ group, fields }: NonNullable<Draft['feature']>) {
    const { profile, row } = group;
    const { kind, plane } = profile;
    const labels = fieldNames(profile, fields.edge);
    function field(key: NumericField, label = labels[key]) {
      const unit = featureUnit(key);
      return (
        <label key={key} className="layout-field" onBlur={leaveField}>
          <span>{label}</span>
          <QuantityInput
            aria-label={`Feature ${label} (${unit})`}
            decimalPlaces={2}
            unit={unit}
            value={fields[key]}
            disabled={!busy && (blocked || stale)}
            readOnly={busy}
            onValueChange={(value) =>
              edit((previous) => {
                const feature = previous.feature;
                if (!feature) return previous;
                return {
                  ...previous,
                  feature: { ...feature, fields: { ...feature.fields, [key]: value } },
                };
              })
            }
          />
        </label>
      );
    }
    function dimensions() {
      if (!row && kind === 'rectangle') {
        // Keep stock dimensions in the solid's X/Y/Z order even when the
        // original sketch is a side view (e.g. a channel section on XZ).
        const keys = ['width', 'height', 'depth'] as const;
        const axes = profileAxes[plane];
        return (
          <PropertyGrid columns={3}>
            {field(keys[axes.indexOf('x')], 'Length')}
            {field(keys[axes.indexOf('y')], 'Width')}
            {field(keys[axes.indexOf('z')], 'Height')}
          </PropertyGrid>
        );
      }
      const round = kind === 'circle' || kind === 'countersink';
      return (
        <PropertyGrid columns={round || kind === 'hexagon' ? 2 : 3}>
          {kind !== 'hexagon' && field('width')}
          {!round && field('height')}
          {field('depth')}
          {profile.topDiameter !== undefined && field('taper')}
        </PropertyGrid>
      );
    }
    return (
      <>
        {dimensions()}
        {!!row && canRotateCut(profile) && field('angle')}
        {profile.edgeTreatment && kind === 'rectangle' && field('distance')}
        {!!row && (
          <PropertyGrid columns={3}>
            {field('u')}
            {field('v')}
            {field('offset')}
          </PropertyGrid>
        )}
        {kind === 'countersink' && (
          <PropertyGrid columns={2}>
            {field('base')}
            {field('top')}
            {field('coneDepth')}
            {field('coneOffset')}
          </PropertyGrid>
        )}
      </>
    );
  }
  const validationError =
    stale || changedSelection
      ? 'The project changed. Reload parameters before applying this draft.'
      : error || (dirty ? parsed.error : '');
  const title = placement
    ? mode === 'move'
      ? 'Move solid'
      : { box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', cone: 'Cone' }[mode]
    : 'Solid properties';
  const target = base.object && geometryAt(base.object, draft.path).shape;
  const nested = Boolean(draft.path);
  const geometry = useMemo(
    () => (base.object?.boolean ? geometryChoices(base.object) : []),
    [base.object],
  );
  const face = target && extrusionFace(target);
  const outer = face?.outer ?? target;
  const spherical = outer?.kind === 'sphere';
  const circular =
    outer?.kind === 'cylinder' || outer?.kind === 'cone' || outer?.profile?.kind === 'circle';
  const hasOperands = geometry.length > 1 && !!base.object && !extrusionFace(base.object);
  const features = useMemo(
    () =>
      machiningEntries(editableFeatures(base.object, base.machining)).map(
        ({ index, caption, size, detail, Icon }) => ({
          value: `feature:${index}`,
          label: caption,
          icon: <Icon size={16} aria-hidden />,
          description: detail ? detail + ' · ' + size : size,
        }),
      ),
    [base.object, base.machining],
  );
  const general = draft.section === 'General';
  const advanced =
    target && (target.boolean || target.kind === 'extrusion' || target.edgeTreatment);
  function selectSection(label: string) {
    if (label !== 'General' && label !== 'Geometry' && label !== 'Appearance') return false;
    return label === draft.section || selectGeometry('', label, savedFeatureRow ?? 0);
  }
  const color = `#${modelCadColor(draft).toString(16).padStart(6, '0')}`;
  const dimensionFields = (
    <>
      {numberField(
        'length',
        outer?.kind === 'cone'
          ? 'Base diameter (mm)'
          : circular || spherical
            ? 'Diameter (mm)'
            : 'Length (mm)',
      )}
      {draft.taper && numberField('top', 'Top diameter (mm)')}
      {!circular && !spherical && numberField('width', 'Width (mm)')}
      {!spherical && numberField('height', 'Height (mm)')}
    </>
  );

  const pose = (
    <>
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
  const sketchAction = onSketch && target && hasSolidSketch(target) && (
    <ModelCadAction
      className="secondary layout-owner-action"
      disabled={blocked || dirty || baseOutdated}
      onClick={() => {
        if (!composing.current) onSketch(draft.path);
      }}
      label={nested ? 'Edit operand sketch' : 'Edit sketch'}
    >
      Sketch
    </ModelCadAction>
  );
  const geometryFields = (
    <div className="layout-property-section">
      {hasOperands && !features.length && (
        <PropertySelect
          label="Geometry"
          displayLabel="Operand"
          value={draft.path}
          options={geometry}
          disabled={unavailable || dirty || stale}
          popupMaxOptions={8}
          onChange={(path) => selectGeometry(path)}
        />
      )}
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
            {target?.kind === 'cylinder' && !target.edgeTreatment && (
              <PropertyToggle
                label="Taper top"
                checked={draft.taper}
                disabled={blocked || stale}
                onChange={(taper) => choose((previous) => ({ ...previous, taper }))}
              />
            )}
            {!advanced ? (
              <PropertyGrid columns={circular && !draft.taper ? 2 : 3}>
                {dimensionFields}
              </PropertyGrid>
            ) : (
              <>
                <PropertyGrid columns={2}>
                  {face?.regular
                    ? numberField('width', 'Across flats (mm)')
                    : outer?.profile?.kind !== 'polygon' && (
                        <>
                          {numberField('length', circular ? 'Diameter (mm)' : 'Length (mm)')}
                          {!circular && numberField('width', 'Width (mm)')}
                        </>
                      )}
                  {face?.hole && numberField('bore', 'Bore (mm)', 'Bore diameter (mm)')}
                  {numberField('height', 'Distance (mm)', 'Extrusion distance (mm)')}
                  {draft.taper && numberField('top', 'Top diameter (mm)')}
                </PropertyGrid>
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
      {nested && sketchAction && <div className={styles.navigation}>{sketchAction}</div>}
      {nested && pose}
    </div>
  );
  function panelLabels() {
    if (!base.object || !supportsPanelLabels(base.object)) return null;
    const disabled = blocked || stale;
    const current = Math.min(labelIndex, draft.labels.length - 1);
    const change = (index: number, patch: Partial<LabelDraft>, immediate = false) => {
      (immediate ? choose : edit)((previous) => ({
        ...previous,
        labels: previous.labels.map((label, i) => (i === index ? { ...label, ...patch } : label)),
      }));
    };
    return (
      <section className="layout-property-section" aria-label="Panel labels">
        <div className={styles.geometryHeader}>
          <h3>Panel labels</h3>
          <button
            type="button"
            className="icon-button"
            aria-label="Add panel label"
            title="Add panel label"
            disabled={disabled || dirty || draft.labels.length >= panelLabelLimit}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
            onClick={() => {
              if (composing.current || committing.current) return;
              setLabelIndex(draft.labels.length);
              edit((previous) => ({
                ...previous,
                labels: [
                  ...previous.labels,
                  { text: '', x: '0', y: '0', heightMm: '1.5', rotation: 0 },
                ],
              }));
            }}
          >
            <Plus size={16} aria-hidden />
          </button>
        </div>
        <p className={styles.labelHint}>
          {pickingLabel
            ? 'Click the top face to place the label. Esc cancels.'
            : 'Print on the top face. X and Y start at its centre.'}
        </p>
        {draft.labels.length > 1 && (
          <PropertySelect
            label="Panel label"
            displayLabel="Label"
            value={String(current)}
            disabled={disabled || dirty}
            popupMaxOptions={8}
            options={draft.labels.map((label, index) => ({
              value: String(index),
              label: index + 1 + ' · ' + (label.text || 'New label'),
            }))}
            onChange={(value) => {
              if (!composing.current) setLabelIndex(Number(value));
            }}
          />
        )}
        {draft.labels.map((label, index) => {
          if (index !== current) return null;
          const title = 'Panel label ' + (index + 1);
          function dimension(key: 'x' | 'y' | 'heightMm', caption: string) {
            return (
              <label className="layout-field" onBlur={leaveField}>
                <span>{caption}</span>
                <QuantityInput
                  unit="mm"
                  decimalPlaces={2}
                  aria-label={title + ' ' + caption + ' (mm)'}
                  disabled={!busy && disabled}
                  readOnly={busy}
                  value={label[key]}
                  onValueChange={(value) => change(index, { [key]: value })}
                />
              </label>
            );
          }
          return (
            <section key={index} aria-label={title} className={styles.legend}>
              <div className={styles.geometryHeader}>
                <label className="layout-field" onBlur={leaveField}>
                  <span>Terminal</span>
                  <input
                    value={label.text}
                    aria-label={title + ' name'}
                    maxLength={40}
                    placeholder="VIN+"
                    autoFocus={!label.text}
                    disabled={!busy && disabled}
                    readOnly={busy}
                    onChange={(event) => change(index, { text: event.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Pick label position"
                  title={pickingLabel ? 'Cancel picking' : 'Pick label position on the top face'}
                  aria-pressed={!!pickingLabel}
                  data-label-pick
                  disabled={disabled || !onLabelPick || !label.text.trim()}
                  onKeyDown={guardButtonActivation}
                  onKeyUp={guardButtonActivation}
                  onClick={() => {
                    if (composing.current || committing.current || !base.object) return;
                    if (pickingLabel) return onLabelPick?.(null);
                    onLabelPick?.({
                      id: base.object.id,
                      top: base.object.size.z / 2,
                      place: (x, y) => {
                        if (
                          currentDraft.current !== draft ||
                          composing.current ||
                          committing.current
                        )
                          return;
                        change(index, { x: String(+x.toFixed(2)), y: String(+y.toFixed(2)) }, true);
                      },
                    });
                  }}
                >
                  <Crosshair size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'Remove panel label ' + (index + 1)}
                  title="Remove panel label"
                  disabled={disabled}
                  onKeyDown={guardButtonActivation}
                  onKeyUp={guardButtonActivation}
                  onClick={() =>
                    choose((previous) => ({
                      ...previous,
                      labels: previous.labels.filter((_, i) => i !== index),
                    }))
                  }
                >
                  <X size={15} aria-hidden />
                </button>
              </div>
              <PropertyGrid>
                {dimension('x', 'X')}
                {dimension('y', 'Y')}
                {dimension('heightMm', 'Height')}
                <PropertySelect
                  label={title + ' rotation'}
                  displayLabel="Rotation"
                  value={String(label.rotation)}
                  disabled={disabled}
                  options={[0, 90, 180, 270].map((n) => ({ value: String(n), label: n + '°' }))}
                  onChange={(value) =>
                    change(index, { rotation: Number(value) as PanelLabel['rotation'] }, true)
                  }
                />
              </PropertyGrid>
            </section>
          );
        })}
      </section>
    );
  }
  const validation = (
    <>
      {validationError && (
        <>
          {visible && <CadError message={validationError} />}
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
        </>
      )}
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
            draft: { ...currentDraft.current, values: displayedValues(currentDraft.current) },
            dirty: currentDirty.current,
            error,
          };
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        const save = isCommandModifier(event) && event.key.toLowerCase() === 's';
        if (
          (mode === 'move' && event.key === 'Enter' && event.repeat) ||
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (
            event.key === 'Enter' ||
            event.key === 'Escape' ||
            save ||
            (event.key === ' ' && !(event.target instanceof HTMLInputElement))
          )
            event.preventDefault();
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
        if (pickingLabel) {
          event.preventDefault();
          onLabelPick?.(null);
          return;
        }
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
        if (!general) selectSection('General');
        else if (!inspecting) onClose();
      }}
    >
      {placement ? (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (
                mode === 'move' &&
                !blocked &&
                !baseOutdated &&
                !composing.current &&
                parsed.object
              )
                onConfirmMove?.();
            }}
          >
            <div className={styles.parameters}>
              {mode === 'move' ? (
                <>
                  <div className={styles.moveHeader}>
                    <strong>{title}</strong>
                    <span>{object?.name}</span>
                    <ModelCadAction
                      type="submit"
                      label="Apply move"
                      className="dialog-button primary"
                      disabled={blocked || baseOutdated || !parsed.object}
                    >
                      Apply
                    </ModelCadAction>
                  </div>
                  {pose}
                </>
              ) : (
                <section aria-label="Solid dimensions">{dimensionFields}</section>
              )}
              {visible && validationError && <CadError message={validationError} />}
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
        <div className={`model-properties-body ${styles.inspector}`}>
          <PropertyTabs
            control={{ value: draft.section, select: selectSection }}
            action={
              <>
                {dirty && (
                  <span
                    className={styles.draftIndicator}
                    role="status"
                    aria-label="Unapplied changes"
                    title="Unapplied changes"
                  />
                )}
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
              </>
            }
          >
            <PropertyTab label="General" icon={SlidersHorizontal}>
              {general && validation}
              {!component && (
                <SolidIdentity
                  footprints={footprints}
                  footprintId={draft.footprintId}
                  disabled={blocked || stale}
                  onLink={(footprintId) => choose((previous) => ({ ...previous, footprintId }))}
                  name={
                    <label className="layout-field" onBlur={leaveField}>
                      <span>Name</span>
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
                  }
                />
              )}
              {!!(sketchAction || onSketchCut) && !nested && (
                <div className={styles.navigation}>
                  {sketchAction}
                  {onSketchCut && (
                    <ModelCadAction
                      className="secondary layout-owner-action"
                      disabled={dirty || blocked || baseOutdated}
                      onClick={() => {
                        if (!composing.current) onSketchCut();
                      }}
                      label="Sketch cut"
                    >
                      Cut
                    </ModelCadAction>
                  )}
                </div>
              )}
              {!nested && solidActions}
              {!nested && pose}
            </PropertyTab>
            <PropertyTab label="Geometry" icon={ModelIcon}>
              {draft.section === 'Geometry' && validation}
              {!component && (
                <section className="layout-property-section">
                  <div className={styles.geometryHeader}>
                    <h3>{base.object?.name}</h3>
                    {onLocate && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="Locate solid"
                        title="Locate solid"
                        disabled={blocked || dirty || baseOutdated}
                        onClick={() => {
                          if (!composing.current) onLocate();
                        }}
                      >
                        <Focus size={16} aria-hidden />
                      </button>
                    )}
                  </div>
                </section>
              )}
              {!parameterDockRef && target?.finishes && (
                <section className="layout-property-section" aria-label="Edge treatments">
                  {target.finishes.map((finish, index) => {
                    const fillet = finish.kind === 'fillet';
                    const name = (fillet ? 'Fillet ' : 'Chamfer ') + (index + 1);
                    return (
                      <label key={index} className="layout-field" onBlur={leaveField}>
                        <span>{name}</span>
                        <QuantityInput
                          unit="mm"
                          decimalPlaces={2}
                          aria-label={name + (fillet ? ' radius (mm)' : ' distance (mm)')}
                          disabled={!busy && (blocked || stale)}
                          readOnly={busy}
                          value={draft.finishDistances[index]}
                          onValueChange={(value) =>
                            edit((previous) => ({
                              ...previous,
                              finishDistances: previous.finishDistances.map((distance, i) =>
                                i === index ? value : distance,
                              ),
                            }))
                          }
                        />
                      </label>
                    );
                  })}
                </section>
              )}
              {parameterDockRef ? (
                <div ref={parameterDockRef} />
              ) : features.length ? (
                <section className="layout-property-section" aria-label="Stock and cuts">
                  <PropertySelect
                    displayLabel="Feature"
                    label="Solid feature"
                    value={draft.feature ? `feature:${draft.feature.group.row}` : draft.path}
                    options={[...features, ...geometry]}
                    disabled={unavailable || dirty || baseOutdated}
                    popupMaxOptions={8}
                    onChange={(value) => {
                      if (value.startsWith('feature:'))
                        selectGeometry('', 'Geometry', Number(value.slice('feature:'.length)));
                      else selectGeometry(value);
                    }}
                  />
                  {draft.feature ? featureFields(draft.feature) : geometryFields}
                </section>
              ) : (
                geometryFields
              )}
              {!nested && onMachine && (
                <div className={styles.navigation}>
                  <ModelCadAction
                    className="secondary layout-owner-action"
                    disabled={dirty || blocked || baseOutdated}
                    onClick={() => {
                      if (!composing.current) onMachine(draft.feature?.group.row ?? 0);
                    }}
                    label="Machining parameters"
                  >
                    Parameters
                  </ModelCadAction>
                </div>
              )}
            </PropertyTab>
            {!component && (
              <PropertyTab label="Appearance" icon={Palette}>
                {draft.section === 'Appearance' && validation}
                <SolidAppearance
                  material={draft.material}
                  onMaterial={(material) => choose((previous) => ({ ...previous, material }))}
                  opacity={numberField('opacity', 'Opacity (%)')}
                  disabled={blocked || stale}
                  color={{
                    value: color,
                    text: draft.colorText,
                    composing,
                    resetDisabled: draft.color === undefined,
                    onReset: () =>
                      edit((previous) => ({
                        ...previous,
                        color: undefined,
                        colorText: undefined,
                      })),
                    onEdit: (colorText) => edit((previous) => ({ ...previous, colorText })),
                    onCommit: () => void commit(),
                    onChange: (next) => {
                      if (next !== color || draft.colorText !== undefined)
                        edit((previous) => ({ ...previous, color: next, colorText: undefined }));
                    },
                  }}
                />
                {panelLabels()}
              </PropertyTab>
            )}
          </PropertyTabs>
        </div>
      )}
    </aside>
  );
}
