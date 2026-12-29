import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  Box,
  CopyPlus,
  Focus,
  Cylinder,
  Rows3,
  FlipHorizontal2,
  FlipVertical2,
  AlignVerticalJustifyEnd,
} from 'lucide-react';
import {
  componentStepBodyLimit,
  componentStepRequest,
  validateComponentStepBodies,
  type ComponentStepBody as Body,
} from '@/lib/assembly/component-step';
import { uid } from '@/lib/circuit';
import { createCanvasMeasurement } from '@/lib/canvas-measurement';
import { modelCadRequiresPreparation } from '@/lib/assembly/cad/geometry';
import { prepareModelCadPreview } from '../assembly/cad/model-cad-preview';
import { isCommandModifier } from '@/lib/command-modifier';
import { serializeProject, type Project } from '@/lib/project/model';
import type { Footprint } from '@/lib/pcb/board';
import {
  previewAssignedModel,
  previewModel,
  previewProjectComponentModel,
} from '../assembly/model-preview-cache';
import { estimateFootprintContacts } from '@/lib/footprint-drawing';
import {
  canSeatComponentBody,
  transformComponentModel,
  type SolidOperation,
} from '@/lib/assembly/component-model-edit';
import {
  DrawingHistoryTools,
  DrawingVisibilityRows,
  DrawingVisualizationTabs,
  DrawingWorkspace,
  type DrawingDockSizing,
  drawingPrecision,
} from './DrawingChrome';
import GridDensityControl, { type GridDensitySettings } from '../GridDensityControl';
import {
  modelViewDirections,
  ModelViewPresets,
  ModelProjectionToggle,
} from '../assembly/ModelViewControls';
import { ModelIcon } from '../EditorIcons';
import ModelSketchCoordinates, {
  createModelSketchCoordinates,
} from '../assembly/cad/ModelSketchCoordinates';
import Select from '../Select';
import QuantityInput from '../QuantityInput';
import WorkspaceLoading from '../WorkspaceLoading';
import { PropertyGrid } from '../layout/LayoutPropertyFields';
import type { ComponentModelReference, ComponentStepPreviewHandle } from './ComponentStepPreview';
import { modelVisibility, type DrawingPresentation } from './component-drawing-presentation';
import {
  applyComponentCad,
  componentBodyName,
  componentCadObject,
  componentCadSeed,
  type ComponentDraft as Draft,
} from './component-cad';
import ModelFeatureWorkspace, {
  defaultSketchReferences,
  ModelPropertyReference,
  SketchDisplayPanel,
  SketchHint,
} from '../assembly/cad/ModelFeatureWorkspace';
import type { SketchView } from '../assembly/cad/ModelCadSketchPanel';
import { useModelCadTools } from '../assembly/cad/useModelCadTools';
import ModelCadAction from '../assembly/cad/ModelCadAction';
import styles from './ComponentDrawingEditor.module.css';

const Preview = lazy(() => import('./ComponentStepPreview'));
const emptyReferences: readonly ComponentModelReference[] = [];
export type DraftModelPackage = {
  footprint: Footprint;
  libraryId: string;
  projectAssets?: true;
};
const defaultPitch = { x: 1, y: 0, z: 0 };
const empty = (): Draft => ({ bodies: [], ids: [], selected: -1 });

export function useComponentStepDrawing({
  notice,
  stepName,
  project,
  fileId,
  draftPackage,
  active,
  gridSettings,
  sidebarVisible,
  onShowSidebar,
  presentation,
  onPresentationChange,
  busy,
  composing,
  setError,
}: {
  stepName: string;
  project: Project;
  fileId?: string;
  draftPackage?: DraftModelPackage;
  active: boolean;
  gridSettings: GridDensitySettings;
  sidebarVisible: boolean;
  onShowSidebar: () => void;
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
  const [measurement] = useState(createCanvasMeasurement);
  const [measuring, setMeasuring] = useState(false);
  function toggleMeasurement() {
    measurement.clear();
    setMeasuring(!measuring);
    preview.current?.focus();
  }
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
  const [referenceProgress, setReferenceProgress] = useState<{
    source: NonNullable<typeof references>;
    completed: number;
    total: number;
  }>();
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
      const visible = [...references.models.entries()].filter(
        ([, model]) => !model.hidden && model.opacity !== 0,
      );
      let completed = 0;
      for (const [index, model] of visible) {
        setReferenceProgress({ source: references, completed, total: visible.length });
        try {
          loaded.push({ model, meshes: await references.load(index, control.signal) });
        } catch (cause) {
          if (control.signal.aborted) return;
          error ||= (cause as Error).message;
        }
        if (control.signal.aborted) return;
        completed++;
      }
      setReferenceProgress(undefined);
      setReferenceState({ source: references, loaded, error });
    })();
    return () => control.abort();
  }, [referenceRetry, references]);
  const invalidFields = Object.keys(invalid).length > 0;
  const dirty =
    invalidFields ||
    (saved
      ? target !== saved.target ||
        slot !== saved.slot ||
        JSON.stringify(bodies) !== JSON.stringify(saved.bodies)
      : bodies.length > 0);
  const blocked = busy || composing || invalidFields;
  const disabled = blocked || gesture;
  const full = bodies.length >= componentStepBodyLimit;
  const requestError = useMemo(
    () => componentStepRequest(bodies, stepName).error,
    [bodies, stepName],
  );
  const canSave =
    bodies.length > 0 && !disabled && typeof window !== 'undefined' && !!window.openpe;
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
    preview.current?.view(modelViewDirections.isometric);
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
  function edit(next: Body[], index: number, ids = next.map((_, i) => draft.ids[i] ?? uid())) {
    if (busy || JSON.stringify(next) === JSON.stringify(bodies)) return;
    try {
      if (next.length) validateComponentStepBodies(next);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setPast([...past.slice(-31), draft]);
    setFuture([]);
    setDraft({ bodies: next, ids, selected: canSelect(next[index]) ? index : -1 });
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
        draft.ids.filter((_, i) => i !== selected),
      );
  }
  function add(kind: 'box' | 'cylinder') {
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
          disabled={busy || gesture || cadPending || measuring}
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
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing) return;
    if (
      measuring &&
      event.target instanceof HTMLCanvasElement &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === 'Enter' || event.key === 'Escape')
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.key === 'Enter') measurement.confirm();
      else if (measurement.getSnapshot().start) measurement.clear();
      else toggleMeasurement();
      return;
    }
    if (cad.tool) {
      cad.handleDraftHistory(event, gesture || !!preview.current?.pressing());
      if (event.defaultPrevented || !(event.target instanceof HTMLCanvasElement)) return;
      if (cad.keyDown(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (
      event.target instanceof HTMLCanvasElement &&
      event.key.toLowerCase() === 'm' &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !disabled &&
      !cadPending &&
      previewReady
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) toggleMeasurement();
      return;
    }
    if (
      locked ||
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
  const [sketchRefs, setSketchRefs] = useState(defaultSketchReferences);
  const localModel = useMemo(
    () => ({
      version: 1 as const,
      objects: bodies.flatMap((item, index) => {
        const object = componentCadObject(item, draft.ids[index], index);
        return object ? [object] : [];
      }),
    }),
    [bodies, draft.ids],
  );
  const selectedCad = localModel.objects.find((item) => item.id === draft.ids[selected]);
  const advanced = !!body && modelCadRequiresPreparation(body);
  const revision = useMemo(() => uid(), [bodies, target, slot]);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), [revision, active, busy]);
  const align = useCallback((view: SketchView) => preview.current?.align(view), []);
  const leave = useCallback(() => preview.current?.leave(), []);
  const focus = useCallback(() => preview.current?.focus(), []);
  const cad = useModelCadTools({
    board: null,
    component: {
      selected: selectedCad?.id ?? null,
      full,
      seed: componentCadSeed,
      primitives: (inactive) => (
        <>
          {tool('Add box', Box, () => add('box'), inactive || full)}
          {tool('Add cylinder', Cylinder, () => add('cylinder'), inactive || full)}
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
            inactive ||
              !!model ||
              !guideCount ||
              bodies.length + guideCount > componentStepBodyLimit,
          )}
        </>
      ),
      async accept(object, replacedIds) {
        if (disabled || !active || pending.current)
          throw new Error('Finish the current operation first.');
        const next = applyComponentCad(draft, object, replacedIds);
        const control = new AbortController();
        pending.current = control;
        try {
          if (modelCadRequiresPreparation(object))
            await prepareModelCadPreview(object, control.signal);
          control.signal.throwIfAborted();
          edit(next.bodies, next.selected, next.ids);
        } finally {
          if (pending.current === control) pending.current = null;
        }
      },
      remove,
    },
    revision,
    modelCad: localModel,
    active,
    disabled: busy || gesture || invalidFields || !previewReady,
    annotating: false,
    measuring,
    onMeasure: toggleMeasurement,
    undoDepth: past.length,
    redoDepth: future.length,
    sidebarVisible,
    onShowSidebar,
    onInteraction: () => {},
    onCameraInteraction: () => {},
    onLocateSolid: (id) => preview.current?.fit(id),
    onReturnCanvasFocus: focus,
    onAlignSketchView: align,
    onLeaveSketchView: leave,
    onIsometricPreview: () => preview.current?.view([1, -1, 1]),
    onFitFeature: () => preview.current?.fit(),
  });
  const cadPending = !!cad.tool || cad.selectionBlocked;
  const locked = disabled || cadPending || measuring;
  useLayoutEffect(() => {
    if (!active || cad.tool || busy || !previewReady) setMeasuring(false);
    measurement.clear();
  }, [
    active,
    cad.tool,
    busy,
    previewReady,
    target,
    slot,
    bodies,
    presentation.visible,
    measurement,
  ]);
  useEffect(() => {
    if (cad.profileWorkspace) {
      setSketchRefs((state) => ({
        ...state,
        board: presentation.visible.footprint,
        components: presentation.visible.references,
        solids: presentation.visible.solids,
      }));
    } else setSketchRefs(defaultSketchReferences);
  }, [cad.profileWorkspace, presentation.visible]);
  const solidLabel = (index: number) =>
    componentBodyName(bodies[index], bodies.length > 1 ? index : undefined);
  const picker = active && !cad.sketchPhase && bodies.length > 0 && (
    <Select
      label="Selected solid"
      value={String(selected)}
      disabled={locked}
      popupMatchWidth="content"
      onChange={(value) => select(Number(value))}
      options={[
        { value: '-1', label: 'Select solid' },
        ...bodies.map((b, i) => ({
          value: String(i),
          label: solidLabel(i),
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
    revertAction: React.ReactNode,
    dockSizing?: DrawingDockSizing,
  ) => (
    <DrawingWorkspace
      toolbarNotice={noticeBar}
      toolbar={
        cad.sketchPhase ? (
          cad.toolbar
        ) : (
          <div
            className={styles.tools}
            role="group"
            aria-label="3D model tools"
            aria-description={`${bodies.length} of ${componentStepBodyLimit} solids`}
          >
            <div className={`${styles.toolGroup} ${styles.importGroup}`} inert={cad.featureActive || undefined}>{importControl}</div>
            {cad.toolbar}
            <DrawingHistoryTools
              revertAction={revertAction}
              onUndo={locked || !past.length ? undefined : () => undo()}
              onRedo={locked || !future.length ? undefined : () => undo(true)}
            />
          </div>
        )
      }
      notice={
        notice ||
        (requestError && !cad.featureActive && !measuring && (
          <div role="alert" className={`${styles.error} ${styles.requestWarning}`}>
            {requestError}
          </div>
        ))
      }
      sketching={cad.sketchPhase === 'sketch'}
      featureTools={!!cad.sketchPhase}
      propertyContext={
        body && cad.sketchPhase ? (
          <ModelPropertyReference name={solidLabel(selected)} />
        ) : undefined
      }
      sketchDetails={
        <>
          {cad.sketchPhase === 'sketch' && cad.profileDock}
          {cad.profileWorkspace && (
            <SketchDisplayPanel
              visible={cad.sketchPhase === 'sketch'}
              grid={{ ...gridSettings, disabled: gridSettings.disabled || disabled }}
              references={sketchRefs}
              onReferences={setSketchRefs}
              component={{
                pads: !!footprint?.pads.length,
                models: !!references,
                solids: !!bodies.length,
              }}
            />
          )}
        </>
      }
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
          tabs={['Views', 'Objects']}
          active={presentation.visualizationTab}
          onChange={(visualizationTab) =>
            onPresentationChange({ ...presentation, visualizationTab })
          }
        >
          {presentation.visualizationTab === 'Views' ? (
            <>
              <ModelViewPresets
                label="3D model views"
                ready={previewReady && !gesture}
                onView={(view) => preview.current?.view(modelViewDirections[view])}
              />
              <div
                className="model-projection-controls"
                role="group"
                aria-label="View settings"
                data-edit-action
              >
                <ModelProjectionToggle
                  ready={previewReady && !gesture}
                  orthographic={presentation.orthographic}
                  onOrthographicChange={(orthographic) =>
                    onPresentationChange({ ...presentation, orthographic })
                  }
                />
              </div>
            </>
          ) : (
            <DrawingVisibilityRows
              rows={modelVisibility.filter(
                ({ id }) =>
                  (id !== 'footprint' || footprint?.pads.length) &&
                  (id !== 'references' || references),
              )}
              values={presentation.visible}
              disabled={disabled || (cadPending && !cad.profileWorkspace)}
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
                {tool(
                  'Locate solid',
                  Focus,
                  () => preview.current?.fit(draft.ids[selected]),
                  locked,
                )}
                {tool(
                  'Seat on Z = 0',
                  AlignVerticalJustifyEnd,
                  () => operate({ kind: 'seat' }),
                  locked || !canSeatComponentBody(body),
                )}
                {tool('Duplicate solid', CopyPlus, duplicate, full || locked)}
              </div>
            )}
          </>
        )
      }
      inspector={
        !body && cad.sketchPhase === 'sketch' ? (
          <SketchHint sketch={cad.sketch} />
        ) : body && (
          <div key={selected} className={styles.properties} inert={measuring || undefined}>
            {!cad.sketchPhase && (
              <div className={`${styles.tools} ${styles.solidActions}`}>
                {tool('Mirror X', FlipHorizontal2, () => operate({ kind: 'mirrorX' }), locked)}
                {tool('Mirror Y', FlipVertical2, () => operate({ kind: 'mirrorY' }), locked)}
                {!model && footprint && footprint.pads.length > 0 && (
                  <Select
                    label="Align to pad"
                    disabled={locked}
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
            )}
            {advanced ? (
              cad.panel
            ) : (
              <>
                {!cad.sketchPhase && selectedCad && (
                  <div className={styles.profileActions}>
                    <ModelCadAction
                      label="Edit sketch"
                      className="secondary layout-owner-action"
                      disabled={locked}
                      onClick={() => cad.editProfile('')}
                    >
                      Sketch
                    </ModelCadAction>
                    {cad.sketchCut && (
                      <ModelCadAction
                        label="Sketch cut"
                        className="secondary layout-owner-action"
                        disabled={locked}
                        onClick={cad.sketchCut}
                      >
                        Cut
                      </ModelCadAction>
                    )}
                  </div>
                )}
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
              </>
            )}
            <section hidden={!!cad.sketchPhase} className={styles.array}>
              <h3>Linear array</h3>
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
                  disabled={locked || full}
                  aria-label="Add copies"
                  onClick={() => operate({ kind: 'array', copies, spacing: pitch })}
                >
                  Array
                </button>
              </div>
            </section>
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
        <div className="model-preview-status">
          <WorkspaceLoading
            panel
            label="Loading imported models…"
            progress={referenceProgress?.source === references ? referenceProgress : undefined}
          />
        </div>
      )}
      {currentReferences?.error && (
        <div className="model-preview-status" role="alert">
          <span>{currentReferences.error}</span>
          <button
            type="button"
            className="dialog-button secondary"
            onClick={() => {
              setReferenceState(undefined);
              setReferenceRetry((attempt) => attempt + 1);
            }}
          >
            Retry imported models
          </button>
        </div>
      )}
      {cad.featureActive ? (
        <ModelFeatureWorkspace
          settings={cad.toolProperties}
          measure={cad.ruler.panel}
          settingsHidden={cad.settingsHidden}
          drawing={cad.sketchPhase === 'sketch'}
        />
      ) : (
        cad.toolProperties
      )}
      {cad.error}
      <Suspense fallback={<WorkspaceLoading panel label="Loading 3D model" />}>
        <Preview
          ref={preview}
          key={target + '-' + slot}
          footprint={footprint}
          model={model}
          references={currentReferences?.loaded ?? emptyReferences}
          bodies={bodies}
          selected={selected}
          measurement={measuring ? measurement : null}
          cad={cad}
          objects={localModel.objects}
          ids={draft.ids}
          sketchRefs={sketchRefs}
          onSelect={select}
          snap={snap}
          gridVisible={gridSettings.visible}
          visible={presentation.visible}
          orthographic={presentation.orthographic}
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
    dirty: dirty || cadPending,
    dragging: gesture,
    measuring,
    gesture: gesture || cadPending,
    canSave: canSave && !cadPending && !requestError,
    requestError,
    hasBodies: bodies.length > 0,
    target,
    slot,
    invalidFields: invalidFields || cadPending,
    input: {
      boardId: board?.id,
      bodies,
    },
  };
}
