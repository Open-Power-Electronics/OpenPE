'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Boxes,
  Check,
  Circle,
  Combine,
  Copy,
  Cylinder,
  Hand,
  MousePointer2,
  Move3d,
  PencilRuler,
  Pentagon,
  Square,
  Redo2,
  Ruler,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import {
  modelCadSelectableEdges,
  newModelCadObject,
  validateModelCadObject,
  type ModelCAD,
  type ModelCadObject,
} from '@/lib/model-cad';
import type { PCB } from '@/lib/pcb';
import {
  modelCadSelectedBodyIds,
  DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  filterModelCadSelection,
  modelCadSelectionEligible,
  modelCadSelectionKey,
  pruneModelCadSelection,
  updateModelCadSelection,
  type ModelCadSelection,
  type ModelCadSelectionFilters,
} from '@/lib/model-cad-selection';
import { solidSketch, type SolidSketch } from './model-cad-parameters';
import { modelCadSelectableFaces } from './model-cad-faces';
import type { CanvasMenuAction } from './CanvasContextMenu';
import { ChamferIcon, ExtrudeIcon, FilletIcon } from './EditorIcons';
import ModelCadPanel, { AssemblyProperties } from './ModelCadPanel';
import { PropertyRow } from './LayoutPropertyFields';
import type { Circuit } from '@/lib/circuit';
import ModelCadMachiningPanel from './ModelCadMachiningPanel';
import { modelCadMachining } from '@/lib/model-cad-machining';
import ModelCadFeaturePanel, {
  type ModelCadFeatureAction,
  type ModelCadFeatureMode,
} from './ModelCadFeaturePanel';
import ModelCadSketchPanel, {
  type ModelCadSketch,
  type ModelCadSketchInput,
  type ModelCadSketchPlane,
  type ModelCadSketchPhase,
} from './ModelCadSketchPanel';
import styles from './ModelCadTools.module.css';

export type CadHit = { id: string; local: { x: number; y: number; z: number } };
type Tool = 'box' | 'cylinder' | 'move' | 'machine' | ModelCadFeatureMode | null;
const featureTool = (tool: Tool): tool is ModelCadFeatureMode =>
  tool === 'sketch' || tool === 'chamfer' || tool === 'fillet' || tool === 'boolean';
const snap = (n: number) => Math.round(n * 2) / 2;

export function useModelCadTools({
  board,
  schematic,
  modelCad,
  selectionFilters = DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  host,
  revision,
  active,
  disabled,
  annotating: annotationRequested,
  undoDepth,
  redoDepth,
  revertAction,
  onInteraction,
  onCameraInteraction,
  sidebarVisible = true,
  onShowSidebar,
  onLocateSolid,
  onRequestSave,
  onReturnCanvasFocus,
  onAlignSketchView,
  onLeaveSketchView,
  measuring = false,
  onMeasure,
  viewOnly = false,
}: {
  board: PCB;
  schematic?: Circuit;
  modelCad: ModelCAD | null;
  selectionFilters?: Readonly<ModelCadSelectionFilters>;
  host?: CapabilityHost;
  revision: string;
  active: boolean;
  disabled: boolean;
  annotating: boolean;
  undoDepth: number;
  redoDepth: number;
  revertAction?: ReactNode;
  onInteraction: (selectedId?: string) => void;
  onCameraInteraction: () => void;
  sidebarVisible?: boolean;
  onShowSidebar?: () => void;
  onLocateSolid: (id: string) => void;
  onRequestSave?: (saveAs: boolean) => void;
  onReturnCanvasFocus?: () => void;
  onAlignSketchView: (
    plane: ModelCadSketchPlane,
    origin: ModelCadSketch['origin'],
    span?: number,
  ) => void;
  onLeaveSketchView: () => void;
  measuring?: boolean;
  onMeasure?: () => void;
  viewOnly?: boolean;
}) {
  const [sketch, setSketch] = useState<ModelCadSketch | null>(null);
  const [sourceSketch, setSourceSketch] = useState<SolidSketch | null>(null);
  const [sketchPhase, setSketchPhase] = useState<ModelCadSketchPhase>('plane');
  const [sketchShape, setSketchShape] = useState<ModelCadSketch['shape']>('rectangle');
  const [sketchReady, setSketchReady] = useState(false);
  const sketchInput = useRef<ModelCadSketchInput | null>(null);
  const registerSketchInput = useCallback((input: ModelCadSketchInput | null) => {
    sketchInput.current = input;
  }, []);
  const [selection, setSelection] = useState<ModelCadSelection[]>([]);
  const selectionFiltersRef = useRef(selectionFilters);
  selectionFiltersRef.current = selectionFilters;
  const selected = selection.at(-1)?.objectId ?? null;
  const currentSelection = useRef(selected);
  currentSelection.current = selected;
  const [tool, setTool] = useState<Tool>(null);
  const [seed, setSeed] = useState<ModelCadObject | null>(null);
  const [draft, setDraft] = useState<ModelCadObject | null>(null);
  const [featureReplacedIds, setFeatureReplacedIds] = useState<readonly string[]>([]);
  const edgeBase = useRef<ModelCadObject | null>(null);
  const selectedEdges = useMemo(
    () =>
      selection.flatMap((item) =>
        item.objectId === selected && (item.kind === 'edge' || item.kind === 'line')
          ? [item.edgeId]
          : [],
      ),
    [selection, selected],
  );
  const selectedBodyIds = useMemo(() => modelCadSelectedBodyIds(selection), [selection]);
  const solidOperandsOnly = selection.every((item) => item.kind === 'body');
  const booleanOperands = useMemo(
    () => (solidOperandsOnly ? selectedBodyIds : []),
    [solidOperandsOnly, selectedBodyIds],
  );
  const booleanSelectionOwners = useMemo(
    () => [...new Set(selection.map((item) => item.objectId))],
    [selection],
  );
  const singleBody = selection.length === 1 && selection[0].kind === 'body';
  const singleEdgeObject =
    selection.length > 0 &&
    selection.every(
      (item) => (item.kind === 'edge' || item.kind === 'line') && item.objectId === selected,
    );
  function setSelected(id: string | null) {
    setSelection(id && selectionFiltersRef.current.bodies ? [{ kind: 'body', objectId: id }] : []);
  }
  const setSelectedEdges = useCallback(
    (action: string[] | ((previous: string[]) => string[])) => {
      setSelection((previous) => {
        const objectId = edgeBase.current?.id ?? previous.at(-1)?.objectId;
        if (!objectId) return [];
        const previousIds = previous.flatMap((item) =>
          item.objectId === objectId && (item.kind === 'edge' || item.kind === 'line')
            ? [item.edgeId]
            : [],
        );
        const ids = typeof action === 'function' ? action(previousIds) : action;
        const lineIds =
          !selectionFilters.edges && edgeBase.current
            ? new Set(
                modelCadSelectableEdges(edgeBase.current)
                  .filter((edge) => edge.kind === 'line')
                  .map((edge) => edge.id),
              )
            : null;
        const eligibleIds = selectionFilters.edges ? ids : ids.filter((id) => lineIds?.has(id));
        return filterModelCadSelection(
          eligibleIds.length
            ? eligibleIds.map((edgeId) => ({
                kind: selectionFilters.edges ? ('edge' as const) : ('line' as const),
                objectId,
                edgeId,
              }))
            : [{ kind: 'body', objectId }],
          selectionFilters,
        );
      });
    },
    [selectionFilters],
  );
  const currentDraft = useRef<ModelCadObject | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const currentCursor = useRef(cursor);
  const updateCursor = useCallback((next: { x: number; y: number } | null) => {
    if (currentCursor.current?.x === next?.x && currentCursor.current?.y === next?.y) return;
    currentCursor.current = next;
    setCursor(next);
  }, []);
  const updateDraft = useCallback((next: ModelCadObject | null, positionEdited = false) => {
    currentDraft.current = next;
    if (positionEdited) updateCursor(null);
    setDraft(next);
  }, []);
  const updateFeatureDraft = useCallback(
    (next: ModelCadObject | null, replacedIds: readonly string[] = []) => {
      const preview = next ?? edgeBase.current;
      updateDraft(preview);
      setFeatureReplacedIds(preview && edgeBase.current ? [preview.id] : replacedIds);
    },
    [],
  );
  const [rotationRequest, setRotationRequest] = useState<{
    sequence: number;
    degrees: number;
  } | null>(null);
  const [opened, setOpened] = useState(false);
  const [inspectorDirty, setInspectorDirty] = useState(false);
  const inspectorDirtyRef = useRef(inspectorDirty);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [pan, setPan] = useState(false);
  const baseRevision = useRef(revision);
  const object = modelCad?.objects.find((body) => body.id === selected) ?? null;
  const eligibleTreatmentEdges = useMemo(
    () =>
      object
        ? modelCadSelectableEdges(object).filter(
            (edge) => selectionFilters.edges || (selectionFilters.lines && edge.kind === 'line'),
          )
        : [],
    [object, selectionFilters.edges, selectionFilters.lines],
  );
  const machining = useMemo(
    () => (object && singleBody ? modelCadMachining(object) : null),
    [object, singleBody],
  );
  const staged = Boolean(!tool && object && inspectorDirty);
  const annotating = annotationRequested && !busy && !inspectorDirty;
  const baseBlocked = !host || !active || disabled || busy || annotating;
  const blocked = baseBlocked || viewOnly;
  const cancel = useCallback(() => {
    sketchInput.current = null;
    setSketch(null);
    setSourceSketch(null);
    setSketchReady(false);
    setFeatureReplacedIds([]);
    if (edgeBase.current) setSelected(edgeBase.current.id);
    edgeBase.current = null;
    setTool(null);
    setSeed(null);
    updateDraft(null);
    updateCursor(null);
    setRotationRequest(null);
    setError('');
    setOpened(Boolean(currentSelection.current));
  }, []);
  useEffect(() => {
    if ((!active || disabled || annotating) && tool) cancel();
    if (annotating) {
      setPan(false);
      setOpened(false);
      setSelected(null);
    }
  }, [active, disabled, annotating, tool, cancel]);
  useEffect(() => {
    if (tool && baseRevision.current !== revision) cancel();
    if (selected && !modelCad?.objects.some((body) => body.id === selected)) {
      setSelected(null);
      setOpened(false);
    }
  }, [revision, modelCad, selected, tool, cancel]);
  useEffect(() => {
    setSelection((previous) =>
      filterModelCadSelection(
        pruneModelCadSelection(
          previous.filter((item) => item.kind === 'body'),
          modelCad?.objects ?? [],
        ),
        selectionFilters,
      ),
    );
  }, [revision]);
  async function execute(id: string, input: unknown, expectedRevision = revision) {
    if (!host) return;
    setBusy(true);
    setError('');
    try {
      return await host.execute(id, input, { actor: 'human', expectedRevision });
    } catch (cause) {
      setError((cause as Error).message);
      throw cause;
    } finally {
      setBusy(false);
    }
  }
  function editProfile(path: string) {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    const source = solidSketch(object, path);
    onInteraction(object.id);
    setPan(false);
    updateCursor(null);
    updateDraft(null);
    setError('');
    baseRevision.current = revision;
    setSeed(object);
    setSourceSketch(source);
    setSketchShape('rectangle');
    setSketchPhase('sketch');
    setSketchReady(false);
    setTool('sketch');
  }
  function startMachining(existing: ModelCadObject | null) {
    if (blocked || tool || inspectorDirtyRef.current) return;
    onInteraction();
    setPan(false);
    updateCursor(null);
    updateDraft(null);
    if (!existing) select(null);
    setSeed(existing ?? newModelCadObject(board, 'box'));
    baseRevision.current = revision;
    setTool('machine');
  }
  function start(kind: 'box' | 'cylinder') {
    if (blocked || tool === 'sketch' || tool === 'machine' || inspectorDirtyRef.current) return;
    try {
      const body = newModelCadObject(board, kind);
      onInteraction();
      setPan(false);
      setSelected(null);
      setSelectedEdges([]);
      edgeBase.current = null;
      setSeed(body);
      updateDraft(body);
      setTool(kind);
      setOpened(true);
      updateCursor(null);
      setError('');
      baseRevision.current = revision;
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function select(id: string | null, edgeId?: string) {
    const next = filterModelCadSelection(
      id
        ? [
            edgeId
              ? { kind: 'edge' as const, objectId: id, edgeId }
              : { kind: 'body' as const, objectId: id },
          ]
        : [],
      selectionFilters,
    );
    currentSelection.current = next.at(-1)?.objectId ?? null;
    setSelection(next);
    setOpened(next.length > 0);
    setError('');
    if (id && next.length) {
      onInteraction(id);
      onShowSidebar?.();
      setPan(false);
    }
  }
  function selectGeometry(next: ModelCadSelection | null, additive = false) {
    if (!active || annotating || inspectorDirtyRef.current || busy || (tool && tool !== 'boolean'))
      return;
    if (next && !modelCadSelectionEligible(next, selectionFilters)) return;
    try {
      let nextSelection: ModelCadSelection[] | undefined;
      {
        const previous =
          tool === 'boolean' && next?.kind === 'body'
            ? selection.filter((item) => item.kind === 'body')
            : selection;
        if (tool === 'boolean' && next?.kind === 'body') {
          const bodies = modelCadSelectedBodyIds(previous);
          if (!bodies.includes(next.objectId) && bodies.length >= 2)
            nextSelection = [{ kind: 'body' as const, objectId: bodies[0] }, { ...next }];
        }
        nextSelection ??= updateModelCadSelection(previous, next, {
          additive: additive || Boolean(tool === 'boolean' && next),
          toggle: true,
        });
      }
      setSelection(nextSelection);
      setOpened(Boolean(next));
      setError('');
      if (next) {
        onInteraction(next.objectId);
        if (!tool) onShowSidebar?.();
      }
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function applySelectionFilters(next: ModelCadSelectionFilters) {
    if (busy || inspectorDirtyRef.current) return false;
    const retained = filterModelCadSelection(selection, next);
    if (tool) cancel();
    setPan(false);
    setSelection(retained);
    setOpened(retained.length > 0);
    return true;
  }
  function startFeature(kind: ModelCadFeatureMode) {
    if (blocked || tool || inspectorDirtyRef.current) return;
    if (
      (kind === 'chamfer' || kind === 'fillet') &&
      (!(selectionFilters.edges || selectionFilters.lines) ||
        !object ||
        (!singleBody && !singleEdgeObject) ||
        !eligibleTreatmentEdges.length)
    )
      return;
    if (kind === 'boolean' && (!selectionFilters.bodies || (modelCad?.objects.length ?? 0) < 2))
      return;
    try {
      const body = kind === 'sketch' ? newModelCadObject(board, 'extrusion') : object;
      onInteraction();
      setPan(false);
      if (kind === 'sketch') {
        setSketchPhase('plane');
        setSketchShape('rectangle');
        setSketchReady(false);
        currentSelection.current = null;
        setSelected(null);
      }
      if ((kind === 'fillet' || kind === 'chamfer') && body) {
        const { edgeTreatment, ...base } = body;
        edgeBase.current = base;
        setSelectedEdges(edgeTreatment ? [...edgeTreatment.edges] : selectedEdges);
      } else {
        edgeBase.current = null;
        if (kind !== 'boolean') setSelection([]);
      }
      setSeed(body);
      updateDraft(edgeBase.current);
      updateCursor(null);
      setTool(kind);
      setOpened(true);
      setError('');
      baseRevision.current = revision;
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function move() {
    if (blocked || !object || !singleBody || tool || inspectorDirtyRef.current) return;
    onInteraction();
    setPan(false);
    setSeed(object);
    updateDraft(object);
    setTool('move');
    setOpened(true);
    updateCursor(null);
    setError('');
    baseRevision.current = revision;
  }
  function dismissTool() {
    cancel();
    onReturnCanvasFocus?.();
  }
  const preview = useMemo(
    () =>
      draft &&
      (tool ||
        (!tool &&
          opened &&
          object &&
          draft.id === object.id &&
          JSON.stringify(draft) !== JSON.stringify(object)))
        ? { ...draft, position: cursor ? { ...draft.position, ...cursor } : draft.position }
        : null,
    [draft, tool, opened, object, cursor],
  );
  async function canvasClick(point: { x: number; y: number } | null, snapToGrid = true) {
    if (
      blocked ||
      !tool ||
      tool === 'machine' ||
      featureTool(tool) ||
      baseRevision.current !== revision
    )
      return;
    try {
      if (point && currentDraft.current) {
        const next = validateModelCadObject({
          ...currentDraft.current,
          position: {
            ...currentDraft.current.position,
            x: snapToGrid ? snap(point.x) : point.x,
            y: snapToGrid ? snap(point.y) : point.y,
          },
        });
        await execute(
          tool === 'move' ? 'modelCad.update' : 'modelCad.add',
          { boardId: board.id, object: next },
          baseRevision.current,
        );
        cancel();
        select(next.id);
      }
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function canvasMove(point: { x: number; y: number } | null) {
    if (tool === 'sketch' && !blocked) {
      sketchInput.current?.move(point);
      return;
    }
    if (!tool || tool === 'machine' || featureTool(tool) || blocked) return;
    const next = point ? { x: snap(point.x), y: snap(point.y) } : null;
    updateCursor(next);
  }
  async function apply(next: ModelCadObject, expectedRevision: string) {
    await execute('modelCad.update', { boardId: board.id, object: next }, expectedRevision);
    updateDraft(null);
  }
  async function applyFeature(action: ModelCadFeatureAction) {
    if (blocked || !tool || !featureTool(tool) || baseRevision.current !== revision)
      throw new Error('The project changed. Start the operation again.');
    const id =
      action.kind === 'boolean'
        ? action.resultId
        : action.kind === 'sketch'
          ? action.sketch.id
          : action.object.id;
    if (action.kind === 'sketch') {
      await execute(
        'modelCad.sketch.extrude',
        { boardId: board.id, sketch: action.sketch },
        baseRevision.current,
      );
    } else if (action.kind === 'boolean') {
      await execute(
        'modelCad.boolean',
        {
          boardId: board.id,
          operation: action.operation,
          targetId: action.targetId,
          toolId: action.toolId,
          resultId: action.resultId,
        },
        baseRevision.current,
      );
    } else {
      await execute(
        'modelCad.update',
        { boardId: board.id, object: action.object },
        baseRevision.current,
      );
    }
    cancel();
    select(id);
  }
  async function duplicate() {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    const result = (await execute('modelCad.duplicate', {
      boardId: board.id,
      ids: [object.id],
      offset: { x: 5, y: 5, z: 0 },
    })) as { objects: ModelCadObject[] } | undefined;
    if (result?.objects[0]) select(result.objects[0].id);
  }
  async function rotate(degrees = 90) {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    await execute('modelCad.update', {
      boardId: board.id,
      object: {
        ...object,
        rotation: {
          ...object.rotation,
          z: ((((object.rotation.z + degrees + 180) % 360) + 360) % 360) - 180,
        },
      },
    });
  }
  async function remove() {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    await execute('modelCad.remove', { boardId: board.id, ids: [object.id] });
    cancel();
    select(null);
  }
  const button = (
    label: string,
    Icon: typeof Box,
    action: () => void | Promise<unknown>,
    unavailable = blocked,
    pressed?: boolean,
  ) => (
    <button
      type="button"
      className={`tool-button${pressed ? ' active' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={unavailable}
      onClick={() => {
        void Promise.resolve()
          .then(action)
          .catch(() => {});
      }}
    >
      <Icon size={17} />
    </button>
  );
  const canTreat =
    !blocked &&
    !tool &&
    !staged &&
    (selectionFilters.edges || selectionFilters.lines) &&
    object &&
    (singleBody || singleEdgeObject) &&
    eligibleTreatmentEdges.length > 0;
  const canCombine =
    !blocked && !tool && !staged && selectionFilters.bodies && (modelCad?.objects.length ?? 0) >= 2;
  const canEdit = !blocked && object && singleBody && !tool && !staged;
  const drawingSketch = tool === 'sketch' && sketchPhase === 'sketch';
  const contextActions: CanvasMenuAction[] = [];
  if (active && !tool && !annotating)
    contextActions.push({
      id: 'cad-pan',
      group: 'view',
      label: pan ? 'Exit pan mode' : 'Pan 3D view',
      icon: Hand,
      run: () => {
        onCameraInteraction();
        setPan((value) => !value);
      },
    });
  if (canTreat && !pan)
    contextActions.push(
      {
        id: 'cad-fillet',
        group: 'geometry',
        label: 'Fillet edges',
        icon: FilletIcon,
        run: () => startFeature('fillet'),
      },
      {
        id: 'cad-chamfer',
        group: 'geometry',
        label: 'Chamfer edges',
        icon: ChamferIcon,
        run: () => startFeature('chamfer'),
      },
    );
  if (canCombine && !pan && solidOperandsOnly && selectedBodyIds.length >= 2)
    contextActions.push({
      id: 'cad-boolean',
      group: 'geometry',
      label: 'Boolean solids',
      icon: Combine,
      run: () => startFeature('boolean'),
    });
  if (canEdit && !pan)
    contextActions.push(
      { id: 'cad-move', group: 'transform', label: 'Move solid', icon: Move3d, run: move },
      {
        id: 'cad-rotate',
        group: 'transform',
        label: 'Rotate solid 90°',
        icon: RotateCw,
        run: () => rotate(),
      },
      {
        id: 'cad-duplicate',
        group: 'transform',
        label: 'Duplicate solid',
        icon: Copy,
        run: duplicate,
      },
      {
        id: 'cad-delete',
        group: 'remove',
        label: 'Delete solid',
        icon: Trash2,
        destructive: true,
        run: remove,
      },
    );
  if (drawingSketch && !blocked && sketchReady)
    contextActions.push(
      {
        id: 'sketch-fillet',
        group: 'geometry',
        label: 'Fillet sketch corners',
        icon: FilletIcon,
        run: () => sketchInput.current?.modify('fillet'),
      },
      {
        id: 'sketch-chamfer',
        group: 'geometry',
        label: 'Chamfer sketch corners',
        icon: ChamferIcon,
        run: () => sketchInput.current?.modify('chamfer'),
      },
    );
  if (tool || pan)
    contextActions.push({
      id: 'cad-cancel',
      group: 'tool',
      label: 'Cancel tool',
      icon: X,
      disabled: busy,
      run: () => {
        setPan(false);
        dismissTool();
      },
    });
  const toolbar = (
    <>
      <div className="editor-tool-group">
        <div
          className={styles.toolbarSubgroup}
          role="group"
          aria-label="2D drawing"
          title="2D drawing"
        >
          {drawingSketch ? (
            <>
              {button(
                'Select sketch contour',
                MousePointer2,
                () => sketchInput.current?.modify('adjust'),
                blocked || !sketch?.canAdjust,
                sketch?.adjusting === true,
              )}
              {button(
                'Draw rectangle',
                Square,
                () => {
                  if (sketchInput.current?.retainContour()) setSketchShape('rectangle');
                },
                blocked || sketch?.adjusting,
                !sketch?.adjusting && sketchShape === 'rectangle',
              )}
              {button(
                'Draw circle',
                Circle,
                () => {
                  if (sketchInput.current?.retainContour()) setSketchShape('circle');
                },
                blocked || sketch?.adjusting,
                !sketch?.adjusting && sketchShape === 'circle',
              )}
              {button(
                'Draw polyline',
                Pentagon,
                () => {
                  if (sketchInput.current?.retainContour()) setSketchShape('polygon');
                },
                blocked || sketch?.adjusting,
                !sketch?.adjusting && sketchShape === 'polygon',
              )}
              {button(
                'Fillet sketch corners',
                FilletIcon,
                () => sketchInput.current?.modify('fillet'),
                blocked || !sketchReady,
              )}
              {button(
                'Chamfer sketch corners',
                ChamferIcon,
                () => sketchInput.current?.modify('chamfer'),
                blocked || !sketchReady,
              )}
              {button(
                'Sketch Boolean operations',
                Combine,
                () => sketchInput.current?.modify('boolean'),
                blocked || !sketchReady,
              )}
              <button
                type="button"
                className={`dialog-button primary ${styles.finishSketch}`}
                disabled={blocked || !sketchReady}
                onClick={() => sketchInput.current?.finish()}
              >
                <Check size={17} aria-hidden />
                Finish sketch
              </button>
            </>
          ) : (
            button(
              'Create sketch',
              PencilRuler,
              () => startFeature('sketch'),
              blocked || Boolean(tool) || staged,
              tool === 'sketch' && sketchPhase === 'plane',
            )
          )}
        </div>
        {!drawingSketch && (
          <div
            className={styles.toolbarSubgroup}
            role="group"
            aria-label="3D primitives"
            title="3D primitives"
          >
            {button(
              'Place box',
              Box,
              () => start('box'),
              blocked || tool === 'sketch' || tool === 'machine' || staged,
              tool === 'box',
            )}
            {button(
              'Place cylinder',
              Cylinder,
              () => start('cylinder'),
              blocked || tool === 'sketch' || tool === 'machine' || staged,
              tool === 'cylinder',
            )}
            {button(
              'Machine solid',
              Boxes,
              () => startMachining(null),
              blocked || Boolean(tool) || staged,
              tool === 'machine',
            )}
          </div>
        )}
        <div className={styles.toolbarSubgroup} role="group" aria-label="2D to 3D" title="2D to 3D">
          {button(
            'Extrude sketch',
            ExtrudeIcon,
            () => {
              if (!blocked && tool === 'sketch' && sketchReady && sketchPhase === 'profile') {
                setSketchPhase('extrude');
              }
            },
            blocked || tool !== 'sketch' || !sketchReady || sketchPhase !== 'profile',
            tool === 'sketch' && sketchPhase === 'extrude',
          )}
        </div>
        {!drawingSketch && (
          <div className={styles.toolbarSubgroup} role="group" aria-label="Solid modifications">
            {button(
              'Chamfer edges',
              ChamferIcon,
              () => startFeature('chamfer'),
              !canTreat,
              tool === 'chamfer',
            )}
            {button(
              'Fillet edges',
              FilletIcon,
              () => startFeature('fillet'),
              !canTreat,
              tool === 'fillet',
            )}
            {button(
              'Boolean solids',
              Combine,
              () => startFeature('boolean'),
              !canCombine,
              tool === 'boolean',
            )}
          </div>
        )}
      </div>
      {tool !== 'sketch' && onMeasure && (
        <div className="editor-tool-group" role="group" aria-label="Measurement">
          {button(
            'Measure distance',
            Ruler,
            onMeasure,
            baseBlocked || Boolean(tool) || inspectorDirtyRef.current,
            measuring,
          )}
        </div>
      )}
      {(tool !== 'sketch' || revertAction) && (
        <div className="editor-tool-group editor-history-actions" role="group" aria-label="History">
          {revertAction}
          {tool !== 'sketch' &&
            button(
              'Undo',
              Undo2,
              async () => {
                cancel();
                await execute('history.undo', {});
              },
              baseBlocked || undoDepth === 0,
            )}
          {tool !== 'sketch' &&
            button(
              'Redo',
              Redo2,
              async () => {
                cancel();
                await execute('history.redo', {});
              },
              baseBlocked || redoDepth === 0,
            )}
        </div>
      )}
    </>
  );
  const footprints = useMemo(() => {
    const refs = new Map(schematic?.parts.map((part) => [part.id, part.ref]));
    const choices = board.footprints.map((fp) => {
      const ref = (fp.symbolId && refs.get(fp.symbolId)) || fp.reference;
      return {
        value: fp.id,
        label: ref || fp.libraryId,
        description: `${ref ? fp.libraryId + ' · ' : ''}${fp.x}, ${fp.y} mm`,
      };
    });
    choices.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
    return [{ value: '', label: 'None' }, ...choices];
  }, [board.footprints, schematic?.parts]);
  const panel = (
    <>
      <ModelCadPanel
        object={object}
        footprints={footprints}
        mode="edit"
        onSketch={editProfile}
        onLocate={object ? () => onLocateSolid(object.id) : undefined}
        onMachine={machining && object ? () => startMachining(object) : undefined}
        visible={active && opened && !tool && singleBody && sidebarVisible}
        disabled={blocked}
        revision={revision}
        onClose={() => {
          cancel();
          select(null);
        }}
        onDraftChange={(next, positionEdited) => {
          if (!tool) updateDraft(next, positionEdited);
        }}
        onDirtyChange={(dirty) => {
          inspectorDirtyRef.current = dirty;
          setInspectorDirty(dirty);
        }}
        onApply={apply}
        onRequestSave={onRequestSave}
        onRemove={remove}
      />
      {!tool && !singleBody && selection.length > 0 && object && (
        <section
          className="model-properties-content"
          aria-label={
            selection.every((item) => item.kind === 'face')
              ? 'Face properties'
              : selection.every((item) => item.kind === 'line')
                ? 'Line properties'
                : selection.every((item) => item.kind === 'edge')
                  ? 'Edge properties'
                  : 'Selection properties'
          }
          hidden={!sidebarVisible}
        >
          <AssemblyProperties>
            <div className="layout-property-section">
              <PropertyRow label="Solid" value={object.name} />
              <PropertyRow label="Selected entities" value={selection.length} />
              {selection.map((item) => {
                const body = modelCad?.objects.find((body) => body.id === item.objectId);
                if (!body) return null;
                const label =
                  item.kind === 'body'
                    ? body.name
                    : item.kind === 'face'
                      ? modelCadSelectableFaces(body).find((face) => face.id === item.faceId)?.label
                      : modelCadSelectableEdges(body).find((edge) => edge.id === item.edgeId)
                          ?.label;
                return (
                  <PropertyRow
                    key={modelCadSelectionKey(item)}
                    label={{ body: 'Body', face: 'Face', line: 'Line', edge: 'Edge' }[item.kind]}
                    value={label}
                  />
                );
              })}
            </div>
          </AssemblyProperties>
        </section>
      )}
    </>
  );
  const toolProperties =
    tool === 'machine' && seed ? (
      <ModelCadMachiningPanel
        initial={modelCadMachining(seed)!}
        existing={seed.id === object?.id ? seed : null}
        disabled={blocked || baseRevision.current !== revision}
        onPreview={updateDraft}
        onClose={dismissTool}
        onApply={async (part) => {
          if (blocked || baseRevision.current !== revision) return;
          await execute(
            'modelCad.machine',
            { boardId: board.id, mode: seed.id === object?.id ? 'update' : 'add', part },
            baseRevision.current,
          );
          dismissTool();
          select(part.id);
        }}
      />
    ) : tool === 'sketch' && seed ? (
      <ModelCadSketchPanel
        board={board}
        seed={seed}
        source={sourceSketch}
        disabled={blocked}
        revision={revision}
        baseRevision={baseRevision.current}
        onClose={dismissTool}
        onPreview={updateDraft}
        onApply={applyFeature}
        onSketchChange={setSketch}
        onInput={registerSketchInput}
        onAlignView={onAlignSketchView}
        onLeaveView={onLeaveSketchView}
        onReturnCanvasFocus={onReturnCanvasFocus}
        phase={sketchPhase}
        onPhaseChange={setSketchPhase}
        shape={sketchShape}
        onReadyChange={setSketchReady}
      />
    ) : tool && featureTool(tool) && tool !== 'sketch' ? (
      <ModelCadFeaturePanel
        mode={tool}
        object={seed}
        objects={modelCad?.objects ?? []}
        disabled={blocked}
        revision={revision}
        baseRevision={baseRevision.current}
        selectedEdges={selectedEdges}
        onSelectedEdgesChange={setSelectedEdges}
        booleanOperands={booleanOperands}
        booleanSelectionOwners={booleanSelectionOwners}
        onBooleanOperandsChange={(ids) =>
          setSelection(
            filterModelCadSelection(
              ids.map((objectId) => ({ kind: 'body', objectId })),
              selectionFilters,
            ),
          )
        }
        booleanSelectionError={
          !solidOperandsOnly
            ? 'Solid Boolean operations require two solids. Faces, edges and lines are not solid operands.'
            : ''
        }
        onClose={dismissTool}
        onPreview={updateFeatureDraft}
        onApply={applyFeature}
      />
    ) : tool && tool !== 'machine' && !featureTool(tool) ? (
      <ModelCadPanel
        object={seed}
        mode={tool}
        visible={active}
        disabled={blocked}
        revision={revision}
        onClose={dismissTool}
        onDraftChange={updateDraft}
        rotationRequest={rotationRequest}
        onApply={apply}
      />
    ) : null;
  return {
    toolbar,
    contextActions,
    panel,
    toolProperties,
    inspecting: opened && !tool && Boolean(object),
    preview,
    previewReplacedIds: featureReplacedIds.length
      ? featureReplacedIds
      : preview && object?.id === preview.id
        ? [preview.id]
        : [],
    sketch,
    sketchPhase: tool === 'sketch' ? sketchPhase : null,
    sketchInput,
    selection,
    selectGeometry,
    selectedBodyIds,
    applySelectionFilters,
    selectionBlocked: busy || inspectorDirty,
    annotating,
    edgeSelection:
      (tool === 'fillet' || tool === 'chamfer') && edgeBase.current
        ? { object: edgeBase.current, ids: selectedEdges }
        : !tool &&
            (selectionFilters.edges || selectionFilters.lines) &&
            !inspectorDirty &&
            object &&
            !object.edgeTreatment &&
            modelCadSelectableEdges(object).length
          ? { object, ids: selectedEdges }
          : null,
    toggleEdge: (id: string | null, additive = true) => {
      const base = edgeBase.current ?? (!tool && !object?.edgeTreatment ? object : null);
      if (
        !id ||
        blocked ||
        inspectorDirtyRef.current ||
        (tool &&
          (baseRevision.current !== revision || (tool !== 'fillet' && tool !== 'chamfer'))) ||
        !base ||
        !modelCadSelectableEdges(base).some((edge) => edge.id === id)
      )
        return;
      if (!tool) {
        selectGeometry(
          {
            kind: selectionFilters.edges ? 'edge' : 'line',
            objectId: base.id,
            edgeId: id,
          },
          additive,
        );
        return;
      }
      setSelectedEdges((previous) =>
        !additive
          ? [id]
          : previous.includes(id)
            ? previous.filter((edge) => edge !== id)
            : [...previous, id],
      );
    },
    selected,
    select,
    tool,
    pan,
    cancel,
    canvasMove,
    canvasClick,
    error: error && (
      <div className={styles.notice} role="alert">
        {error}
      </div>
    ),
    clear: () => {
      cancel();
      select(null);
      setPan(false);
    },
    keyDown: (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
      if (event.key === 'Escape') {
        if (busy) return true;
        if (tool === 'sketch') {
          if (sketchInput.current?.keyDown(event.key)) return true;
          if (sketchPhase === 'extrude' && !sourceSketch) {
            setSketchPhase('profile');
            return true;
          }
        }
        const moving = Boolean(tool);
        cancel();
        if (!moving) select(null);
        else setOpened(Boolean(object));
        setPan(false);
        return true;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || blocked) return false;
      const key = event.key.toLowerCase();
      const stagedInspector = inspectorDirtyRef.current;
      if (
        !tool &&
        !singleBody &&
        selection.length > 0 &&
        (key === 'm' || key === 'r' || event.key === 'Delete' || event.key === 'Backspace')
      )
        return true;
      if (tool === 'machine') return false;
      if (tool === 'sketch' && sketchInput.current?.keyDown(event.key)) return true;
      if (key === 'r' && tool && !featureTool(tool)) {
        if (currentDraft.current && baseRevision.current === revision)
          setRotationRequest((previous) => ({
            sequence: (previous?.sequence ?? 0) + 1,
            degrees: (previous?.degrees ?? 0) + (event.shiftKey ? -90 : 90),
          }));
        return true;
      }
      if (key === 'm' && !event.shiftKey && object && !tool && !stagedInspector) {
        move();
        return true;
      }
      if (key === 'r' && object && !tool && !stagedInspector) {
        void rotate(event.shiftKey ? -90 : 90).catch(() => {});
        return true;
      }
      if (event.key === 'Enter' && tool && !featureTool(tool)) {
        if (currentDraft.current)
          void canvasClick(currentCursor.current ?? currentDraft.current.position, false);
        return true;
      }
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        object &&
        !tool &&
        !blocked &&
        !stagedInspector
      ) {
        void remove().catch(() => {});
        return true;
      }
      return false;
    },
  };
}
