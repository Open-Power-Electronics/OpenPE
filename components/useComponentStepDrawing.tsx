import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Box,
  CopyPlus,
  Cylinder,
  Rows3,
  FlipHorizontal2,
  FlipVertical2,
  AlignVerticalJustifyEnd,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Square,
  SquareDashed,
} from 'lucide-react';
import {
  componentStepBodyLimit,
  validateComponentStepBodies,
  type ComponentStepBody as Body,
} from '@/lib/component-step';
import { isCommandModifier } from '@/lib/command-modifier';
import { serializeProject, type Project } from '@/lib/project';
import type { Footprint } from '@/lib/pcb';
import { previewAssignedModel, previewModel, previewProjectComponentModel } from '@/lib/pcb-preview-cache';
import { estimateFootprintContacts } from '@/lib/footprint-drawing';
import { transformComponentModel, type SolidOperation } from '@/lib/component-model-edit';
import {
  DrawingHistoryTools,
  DrawingVisibilityRows,
  DrawingVisualizationTabs,
  DrawingWorkspace,
  type DrawingDockSizing,
  drawingPrecision,
} from './DrawingChrome';
import GridDensityControl, { type GridDensitySettings } from './GridDensityControl';
import { ModelIcon } from './EditorIcons';
import ModelSketchCoordinates, { createModelSketchCoordinates } from './ModelSketchCoordinates';
import Select from './Select';
import QuantityInput from './QuantityInput';
import { PropertyGrid } from './LayoutPropertyFields';
import type { ComponentModelReference, ComponentStepPreviewHandle } from './ComponentStepPreview';
import {
  modelVisibility,
  type DrawingPresentation,
} from './component-drawing-presentation';
import styles from './ComponentDrawingEditor.module.css';

const Preview = lazy(() => import('./ComponentStepPreview'));
const emptyReferences: readonly ComponentModelReference[] = [];
export type DraftModelPackage = {
  footprint: Footprint;
  libraryId: string;
  projectAssets?: true;
};
type Draft = { bodies: Body[]; selected: number };
const defaultPitch = { x: 1, y: 0, z: 0 };
const empty = (): Draft => ({ bodies: [], selected: -1 });
const bodyName = (body: Body, i: number) => `${body.kind === 'box' ? 'Box' : 'Cylinder'} ${i + 1}`;
const views = [
  { id: 'top', label: 'Top view', Icon: PanelTop, direction: [0, 0, 1] },
  { id: 'bottom', label: 'Bottom view', Icon: PanelBottom, direction: [0, 0, -1] },
  { id: 'front', label: 'Front view', Icon: Square, direction: [0, -1, 0] },
  { id: 'back', label: 'Back view', Icon: SquareDashed, direction: [0, 1, 0] },
  { id: 'left', label: 'Left view', Icon: PanelLeft, direction: [-1, 0, 0] },
  { id: 'right', label: 'Right view', Icon: PanelRight, direction: [1, 0, 0] },
  { id: 'isometric', label: 'Isometric view', Icon: Box, direction: [1, -1, 1] },
] as const;

export function useComponentStepDrawing({
  notice,
  project,
  fileId,
  draftPackage,
  active,
  gridSettings,
  presentation,
  onPresentationChange,
  busy,
  composing,
  setError,
}: {
  project: Project;
  fileId?: string;
  draftPackage?: DraftModelPackage;
  active: boolean;
  gridSettings: GridDensitySettings;
  presentation: DrawingPresentation['step'];
  onPresentationChange: (presentation: DrawingPresentation['step']) => void;
  busy: boolean;
  composing: boolean;
  setError: (error: string) => void;
  notice: React.ReactNode;
}) {
  const [target, setTarget] = useState('');
  const [slot, setSlot] = useState('');
  const [draft, setDraft] = useState(empty);
  const [saved, setSaved] = useState<{ bodies: Body[]; target: string; slot: string } | null>(null);
  const [past, setPast] = useState<Draft[]>([]);
  const [future, setFuture] = useState<Draft[]>([]);
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const [gesture, setGesture] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const preview = useRef<ComponentStepPreviewHandle>(null);
  const snap = gridSettings.spacing;
  const [coordinates] = useState(() => {
    const readout = createModelSketchCoordinates();
    readout.update({ plane: 'XY', cursor: { x: 0, y: 0 } });
    return readout;
  });
  const [copies, setCopies] = useState(1);
  const [pitch, setPitch] = useState(defaultPitch);
  const focused = useRef(0);
  const { bodies } = draft;
  const canSelect = (body: Body | undefined, settings = presentation) =>
    !!body && settings.visible.solids;
  const selected = canSelect(bodies[draft.selected]) ? draft.selected : -1;
  const body = bodies[selected];
  const board = project.pcb;
  const footprints = board?.footprints ?? [];
  const savedFootprint = active && target ? footprints.find((f) => f.id === target) : undefined;
  const packageDraft = active && !target ? draftPackage : undefined;
  const footprint = savedFootprint ?? packageDraft?.footprint;
  const model = slot === '' ? undefined : savedFootprint?.models?.[Number(slot)];
  const references = useMemo(() => {
    const models = footprint?.models;
    if (!models?.length) return undefined;
    return {
      models,
      load: (index: number, signal: AbortSignal) =>
        savedFootprint
          ? previewAssignedModel(serializeProject(project), fileId, savedFootprint.id, index, signal)
          : packageDraft!.projectAssets
            ? previewProjectComponentModel(serializeProject(project), fileId, { libraryId: packageDraft!.libraryId }, index, signal)
            : previewModel(packageDraft!.libraryId, index, signal),
    };
  }, [fileId, footprint?.models, packageDraft, project, savedFootprint]);
  const [referenceRetry, setReferenceRetry] = useState(0);
  const [referenceState, setReferenceState] = useState<{
    source: NonNullable<typeof references>;
    loaded: ComponentModelReference[];
    error: string;
  }>();
  const currentReferences = referenceState?.source === references ? referenceState : undefined;
  useEffect(() => {
    if (!references) return;
    const control = new AbortController();
    void (async () => {
      const loaded: ComponentModelReference[] = [];
      let error = '';
      for (const [index, model] of references.models.entries()) {
        if (model.hidden || model.opacity === 0) continue;
        try {
          loaded.push({ model, meshes: await references.load(index, control.signal) });
        } catch (cause) {
          if (control.signal.aborted) return;
          error ||= (cause as Error).message;
        }
        if (control.signal.aborted) return;
      }
      setReferenceState({ source: references, loaded, error });
    })();
    return () => control.abort();
  }, [referenceRetry, references]);
  const invalidFields = Object.keys(invalid).length > 0;
  const dirty = invalidFields || (saved
    ? target !== saved.target || slot !== saved.slot || JSON.stringify(bodies) !== JSON.stringify(saved.bodies)
    : bodies.length > 0);
  const blocked = busy || composing || invalidFields;
  const disabled = blocked || gesture;
  const full = bodies.length >= componentStepBodyLimit;
  const canSave =
    bodies.length > 0 &&
    !disabled &&
    typeof window !== 'undefined' &&
    !!window.openpe;
  function markSaved(footprintId: string, index: number) {
    const savedSlot = String(index);
    setTarget(footprintId);
    setSlot(savedSlot);
    setSaved({ bodies, target: footprintId, slot: savedSlot });
    setPast([]);
    setFuture([]);
    setError('');
  }
  function link(id: string, modelSlot = '') {
    setTarget(id);
    setSlot(modelSlot);
    setError('');
  }
  function reset() {
    setTarget('');
    setSlot('');
    setDraft(empty());
    setSaved(null);
    setPast([]);
    setFuture([]);
    setInvalid({});
    setCopies(1);
    setPitch(defaultPitch);
    preview.current?.view([1, -1, 1]);
  }
  function select(index: number) {
    if (!blocked && (index === -1 || canSelect(bodies[index])))
      setDraft({ ...draft, selected: index });
  }
  function changeVisibility(next: DrawingPresentation['step']) {
    if (disabled) return;
    if (draft.selected >= 0 && (selected < 0 || !canSelect(bodies[selected], next))) select(-1);
    onPresentationChange(next);
  }
  function edit(next: Body[], index: number) {
    if (busy || JSON.stringify(next) === JSON.stringify(bodies)) return;
    try {
      if (next.length) validateComponentStepBodies(next);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setPast([...past.slice(-31), draft]);
    setFuture([]);
    setDraft({ bodies: next, selected: canSelect(next[index]) ? index : -1 });
    setError('');
  }
  function undo(redo = false) {
    const stack = redo ? future : past;
    if (!stack.length || disabled) return;
    (redo ? setPast : setFuture)((old) => [...old.slice(-31), draft]);
    (redo ? setFuture : setPast)(stack.slice(0, -1));
    const restored = stack.at(-1)!;
    setDraft(
      canSelect(restored.bodies[restored.selected]) ? restored : { ...restored, selected: -1 },
    );
    setError('');
  }
  function remove() {
    if (body && !disabled)
      edit(
        bodies.filter((_, i) => i !== selected),
        Math.min(selected, bodies.length - 2),
      );
  }
  function add(kind: Body['kind']) {
    edit(
      [
        ...bodies,
        {
          kind,
          position: { x: 0, y: 0, z: 1 },
          size: { x: 4, y: kind === 'box' ? 3 : 4, z: 2 },
          rotation: 0,
        },
      ],
      bodies.length,
    );
  }
  function operate(operation: SolidOperation) {
    if (!body || disabled) return;
    try {
      const next = transformComponentModel(footprint, bodies, selected, operation);
      edit(next.bodies, next.selected);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function duplicate() {
    if (!full) operate({ kind: 'array', copies: 1, spacing: pitch });
  }
  function quantity(label: string, value: number, unit: string, accept: (value: number) => void) {
    function change(raw: string) {
      const n = Number(raw);
      try {
        if (!raw.trim() || !Number.isFinite(n)) throw new Error();
        accept(n);
      } catch {
        setInvalid((old) => ({ ...old, [label]: raw }));
        return;
      }
      setInvalid((old) => {
        const next = { ...old };
        delete next[label];
        return next;
      });
    }
    return (
      <label key={label} className={styles.field}>
        {label}
        <QuantityInput
          aria-label={label}
          unit={unit || undefined}
          decimalPlaces={unit ? drawingPrecision(value) : 0}
          value={invalid[label] ?? value}
          disabled={busy || gesture}
          aria-invalid={Object.hasOwn(invalid, label)}
          onFocus={() => {
            focused.current = value;
          }}
          onValueChange={change}
          onKeyDown={(event) => {
            if (
              event.key === 'Escape' &&
              !composing &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              event.stopPropagation();
              change(String(focused.current));
            }
          }}
        />
      </label>
    );
  }
  function field(
    label: string,
    group: 'size' | 'position' | 'rotation' | 'bore',
    axis: 'x' | 'y' | 'z',
  ) {
    const angle = axis === 'x' ? 'rotationX' : axis === 'y' ? 'rotationY' : 'rotation';
    const value =
      group === 'rotation'
        ? (body[angle] ?? 0)
        : group === 'bore'
          ? (body.bore ?? 0)
          : body[group][axis];
    return quantity(label, value, group === 'rotation' ? '°' : 'mm', (n) => {
      const updated = { ...body };
      if (group === 'rotation') {
        if (n === 0 && angle !== 'rotation') delete updated[angle];
        else updated[angle] = n;
      } else if (group === 'bore') {
        if (n === 0) delete updated.bore;
        else updated.bore = n;
      } else {
        updated[group] = { ...body[group], [axis]: n };
        if (group === 'size' && axis === 'x' && body.kind === 'cylinder') updated.size.y = n;
      }
      validateComponentStepBodies([updated]);
      edit(
        bodies.map((b, i) => (i === selected ? updated : b)),
        selected,
      );
    });
  }
  const invalidArray = Object.keys(invalid).some(
    (label) => label === 'Copies' || label.startsWith('Spacing '),
  );
  function keyDown(event: KeyboardEvent) {
    if (
      disabled ||
      event.repeat ||
      (event.target as Element).closest('input,select,textarea,[role="listbox"]')
    )
      return;
    const key = event.key.toLowerCase();
    if (isCommandModifier(event) && ['z', 'y', 'd'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      if (key === 'd') duplicate();
      else undo(key === 'y' || event.shiftKey);
    } else if (body && ['delete', 'backspace'].includes(key)) {
      event.preventDefault();
      event.stopPropagation();
      remove();
    } else if (body && key === 'escape') {
      event.preventDefault();
      event.stopPropagation();
      select(-1);
    }
  }
  const guideCount =
    active && footprint
      ? footprint.pads.filter((p) => p.number && p.type !== 'np_thru_hole').length
      : 0;
  const tool = (name: string, Icon: typeof Box, action: () => void, unavailable = false) => (
    <button
      type="button"
      className={styles.toolButton}
      aria-label={name}
      title={name}
      onClick={action}
      disabled={disabled || unavailable}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
  const picker = active && bodies.length > 0 && (
    <Select
      label="Selected solid"
      value={String(selected)}
      disabled={disabled}
      popupMatchWidth="content"
      onChange={(value) => select(Number(value))}
      options={[
        { value: '-1', label: 'Select solid' },
        ...bodies.map((b, i) => ({
          value: String(i),
          label: bodyName(b, i),
          disabled: !canSelect(b),
        })),
      ]}
    />
  );
  const renderPanel = (
    noticeBar: React.ReactNode,
    actions: React.ReactNode,
    propertiesVisible: boolean,
    importControl: React.ReactNode,
    dockSizing?: DrawingDockSizing,
  ) => (
    <DrawingWorkspace
      toolbarNotice={noticeBar}
      toolbar={
        <div
          className={styles.tools}
          role="group"
          aria-label="3D model tools"
          aria-description={`${bodies.length} of ${componentStepBodyLimit} solids`}
        >
          <div className={`${styles.toolGroup} ${styles.importGroup}`}>{importControl}</div>
          <div className={styles.toolGroup}>
            {tool('Add box', Box, () => add('box'), full)}
            {tool('Add cylinder', Cylinder, () => add('cylinder'), full)}
            {tool(
              'Estimate contacts from pads',
              Rows3,
              () => {
                if (!footprint) return;
                try {
                  edit([...bodies, ...estimateFootprintContacts(footprint)], bodies.length);
                } catch (e) {
                  setError((e as Error).message);
                }
              },
              !!model || !guideCount || bodies.length + guideCount > componentStepBodyLimit,
            )}
          </div>

          <DrawingHistoryTools
            editLabel="Edit model"
            editActions={
              body && !disabled
                ? [
                    {
                      id: 'mirror-x',
                      label: 'Mirror X',
                      run: () => operate({ kind: 'mirrorX' }),
                    },
                    {
                      id: 'mirror-y',
                      label: 'Mirror Y',
                      run: () => operate({ kind: 'mirrorY' }),
                    },
                    { id: 'seat', label: 'Seat on Z = 0', run: () => operate({ kind: 'seat' }) },
                    { id: 'duplicate', label: 'Duplicate solid', run: duplicate, disabled: full },
                  ]
                : []
            }
            onUndo={disabled || !past.length ? undefined : () => undo()}
            onRedo={disabled || !future.length ? undefined : () => undo(true)}
          />
        </div>
      }
      notice={notice}
      label="Solid properties"
      emptyIcon={ModelIcon}
      propertiesVisible={propertiesVisible}
      dockSizing={dockSizing}
      drawers={presentation.drawers}
      onDrawerChange={(drawer, open) =>
        onPresentationChange({
          ...presentation,
          drawers: { ...presentation.drawers, [drawer]: open },
        })
      }
      visualization={
        <DrawingVisualizationTabs
          label="Model visualization"
          tabs={['Views', 'Display']}
          active={presentation.visualizationTab}
          onChange={(visualizationTab) =>
            onPresentationChange({ ...presentation, visualizationTab })
          }
        >
          {presentation.visualizationTab === 'Views' ? (
            <div className="model-view-controls" role="group" aria-label="3D model views">
              {views.map(({ id, label, Icon, direction }) => (
                <button
                  key={id}
                  type="button"
                  className="editor-visibility-name"
                  data-model-view={id}
                  data-edit-action
                  disabled={!previewReady || gesture}
                  onClick={() => preview.current?.view(direction)}
                >
                  <Icon size={14} aria-hidden />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ) : (
            <DrawingVisibilityRows
              rows={modelVisibility.filter(({ id }) => id !== 'footprint' || footprint)}
              values={presentation.visible}
              disabled={disabled}
              onChange={(visible) => changeVisibility({ ...presentation, visible })}
            />
          )}
        </DrawingVisualizationTabs>
      }
      actions={actions}
      coordinates={<ModelSketchCoordinates coordinates={coordinates} />}
      grid={
        <GridDensityControl
          {...gridSettings}
          label="Model grid"
          disabled={gridSettings.disabled || disabled}
        />
      }
      header={
        picker && (
          <>
            {picker}
            {body && (
              <div className={`${styles.tools} ${styles.toolGroup}`}>
                {tool('Seat on Z = 0', AlignVerticalJustifyEnd, () => operate({ kind: 'seat' }))}
                {tool('Duplicate solid', CopyPlus, duplicate, full)}
              </div>
            )}
          </>
        )
      }
      inspector={
        body && (
          <div key={selected} className={styles.properties}>
            <div className={`${styles.tools} ${styles.solidActions}`}>
              {tool('Mirror X', FlipHorizontal2, () => operate({ kind: 'mirrorX' }))}
              {tool('Mirror Y', FlipVertical2, () => operate({ kind: 'mirrorY' }))}
              {!model && footprint && footprint.pads.length > 0 && (
                <Select
                  label="Align to pad"
                  disabled={disabled}
                  value=""
                  placeholder="Align to pad"
                  popupMatchWidth="content"
                  onChange={(padId) => operate({ kind: 'alignPad', padId })}
                  options={footprint.pads.map((pad, i) => ({
                    value: pad.id,
                    label: `Pad ${pad.number || '—'} · ${i + 1}`,
                  }))}
                />
              )}
            </div>
            <PropertyGrid columns={3}>
              {field('Center X', 'position', 'x')}
              {field('Center Y', 'position', 'y')}
              {field('Center Z', 'position', 'z')}
            </PropertyGrid>
            <PropertyGrid columns={body.kind === 'box' ? 3 : 2}>
              {field(body.kind === 'box' ? 'Width' : 'Diameter', 'size', 'x')}
              {body.kind === 'box' && field('Depth', 'size', 'y')}
              {field('Height', 'size', 'z')}
            </PropertyGrid>
            {body.kind === 'cylinder' && field('Bore', 'bore', 'x')}
            <PropertyGrid columns={body.kind === 'box' ? 3 : 2}>
              {field('Rotation X', 'rotation', 'x')}
              {field('Rotation Y', 'rotation', 'y')}
              {body.kind === 'box' && field('Rotation Z', 'rotation', 'z')}
            </PropertyGrid>
            <details
              className={styles.array}
              onToggle={(e) => {
                if (invalidArray) e.currentTarget.open = true;
              }}
            >
              <summary>Linear array</summary>
              <div className={styles.arrayFields}>
                {quantity('Copies', copies, '', (n) => {
                  if (!Number.isInteger(n) || n < 1 || n >= componentStepBodyLimit)
                    throw new Error();
                  setCopies(n);
                })}
                <PropertyGrid columns={3}>
                  {(['x', 'y', 'z'] as const).map((k) =>
                    quantity(`Spacing ${k.toUpperCase()}`, pitch[k], 'mm', (n) => {
                      if (Math.abs(n) > 2000) throw new Error();
                      setPitch((old) => ({ ...old, [k]: n }));
                    }),
                  )}
                </PropertyGrid>
                <button
                  type="button"
                  className="dialog-button"
                  disabled={disabled || full}
                  onClick={() => operate({ kind: 'array', copies, spacing: pitch })}
                >
                  Add copies
                </button>
              </div>
            </details>
            {invalidFields && (
              <p role="alert" className={styles.error}>
                {invalidArray
                  ? 'Use 1–63 copies and spacing within ±2,000 mm.'
                  : body.kind === 'cylinder' && ('Bore' in invalid || 'Diameter' in invalid)
                    ? 'Use 0 for a solid cylinder or a bore of at least 0.01 mm with 0.01 mm of wall.'
                    : 'Use dimensions of 0.01–1,000 mm, centers within ±1,000 mm and angles within ±360°.'}
              </p>
            )}
          </div>
        )
      }
    >
      {references && !currentReferences && (
        <div className="model-preview-status" role="status">Loading imported models…</div>
      )}
      {currentReferences?.error && (
        <div className="model-preview-status" role="alert">
          <span>{currentReferences.error}</span>
          <button type="button" className="dialog-button secondary" onClick={() => {
            setReferenceState(undefined);
            setReferenceRetry((attempt) => attempt + 1);
          }}>
            Retry imported models
          </button>
        </div>
      )}
      <Suspense
        fallback={
          <span className={styles.empty} role="status">
            Loading 3D model…
          </span>
        }
      >
        <Preview
          ref={preview}
          key={target + '-' + slot}
          footprint={footprint}
          model={model}
          references={currentReferences?.loaded ?? emptyReferences}
          bodies={bodies}
          selected={selected}
          onSelect={select}
          snap={snap}
          gridVisible={gridSettings.visible}
          visible={presentation.visible}
          onReadyChange={setPreviewReady}
          onMove={(index, x, y, z) =>
            edit(
              bodies.map((b, i) => (i === index ? { ...b, position: { x, y, z } } : b)),
              index,
            )
          }
          disabled={blocked}
          onGesture={setGesture}
          onCoordinates={coordinates.update}
        />
      </Suspense>
    </DrawingWorkspace>
  );
  return {
    renderPanel,
    keyDown,
    markSaved,
    reset,
    link,
    dirty,
    gesture,
    canSave,
    hasBodies: bodies.length > 0,
    target,
    slot,
    invalidFields,
    input: {
      boardId: board?.id,
      bodies,
    },
  };
}
