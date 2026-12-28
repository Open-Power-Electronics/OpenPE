'use client';
import ModelCadTreatment, { edgeTreatments, type Treatment } from './ModelCadTreatment';
import Select from '../../Select';
import ModelCadAction from './ModelCadAction';
import { guardButtonActivation } from '../../button-activation';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Box,
  Check,
  Combine,
  Copy,
  Cylinder,
  Hand,
  Focus,
  LogOut,
  Move3d,
  Redo2,
  Ruler,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import { isCommandModifier } from '@/lib/command-modifier';
import {
  modelCadSelectableEdges,
  newModelCadObject,
  validateModelCadObject,
  type ModelCAD,
  type ModelCadBooleanOperation,
  type ModelCadObject,
} from '@/lib/assembly/cad/geometry';
import type { PCB } from '@/lib/pcb/board';
import {
  modelCadSelectedBodyIds,
  modelCadUsesResultTopology,
  DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  filterModelCadSelection,
  modelCadSelectionEligible,
  modelCadSelectionKey,
  pruneModelCadSelection,
  updateModelCadSelection,
  type ModelCadSelection,
  type ModelCadSelectionFilters,
} from './model-cad-selection';
import { booleanOperations, solidSketch, type SolidSketch } from './model-cad-parameters';
import type { ModelCadDisplayEdge, ModelCadSurface } from './model-cad-boundaries';
import { modelCadFaceEdgeIds, modelCadSelectableFaces } from './model-cad-faces';
import ModelCadEntityDetails from './ModelCadEntityDetails';
import type { CanvasMenuAction } from '../../CanvasContextMenu';
import {
  booleanIcons,
  CornersIcon,
  MachineSolidIcon,
  SphereIcon,
  ConeIcon,
  profileIcons,
  SketchIcon,
  SketchMeasureIcon,
  SketchSelectIcon,
} from './ModelSketchIcons';
import { bindToolbarWheel } from '../../toolbar-scroll';
import ModelCadPanel, { AssemblyProperties, type PanelLabelPick } from './ModelCadPanel';
import { PropertyRow } from '../../layout/LayoutPropertyFields';
import type { Circuit } from '@/lib/circuit';
import ModelCadMachiningPanel from './ModelCadMachiningPanel';
import { CadError } from '../../OperationNotice';
import useSketchRuler from './useSketchRuler';
import { modelCadMachining } from '@/lib/assembly/cad/machining';
import ModelCadFeaturePanel, {
  type ModelCadFeatureAction,
  type ModelCadFeatureMode,
} from './ModelCadFeaturePanel';
import type { DepthChange } from './ModelExtrusionHandle';
import ModelCadSketchPanel, {
  type ModelCadSketch,
  type ModelCadSketchInput,
  type SketchView,
  type ModelCadSketchPhase,
} from './ModelCadSketchPanel';
import styles from './ModelCadTools.module.css';

export type CadHit = { id: string; local: { x: number; y: number; z: number } };
type Primitive = 'box' | 'cylinder' | 'sphere' | 'cone';
type Tool = Primitive | 'move' | 'machine' | ModelCadFeatureMode | null;
const featureTool = (tool: Tool): tool is ModelCadFeatureMode =>
  tool === 'sketch' || tool === 'edges' || tool === 'boolean';
const snap = (n: number) => Math.round(n * 2) / 2;

/** A component drawing owns its own history and local coordinate frame.
 * Only Assembly can issue project CAD commands. */
type ComponentTools = {
  selected: string | null;
  full: boolean;
  primitives: (disabled: boolean) => ReactNode;
  seed: (kind: 'box' | 'cylinder' | 'extrusion') => ModelCadObject;
  accept: (body: ModelCadObject, replacedIds: readonly string[]) => Promise<void>;
  remove: () => void;
};

export function useModelCadTools({
  board,
  component,
  schematic,
  modelCad,
  solidsVisible = true,
  selectionFilters = DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  inspectionEdges = modelCadSelectableEdges,
  inspectionFaces = () => [],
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
  onIsometricPreview,
  onFitFeature,
  measuring = false,
  onMeasure,
  viewOnly = false,
}: {
  board: PCB | null;
  component?: ComponentTools;
  schematic?: Circuit;
  modelCad: ModelCAD | null;
  solidsVisible?: boolean;
  selectionFilters?: Readonly<ModelCadSelectionFilters>;
  inspectionEdges?: (body: ModelCadObject) => readonly ModelCadDisplayEdge[];
  inspectionFaces?: (body: ModelCadObject) => readonly ModelCadSurface[];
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
  onAlignSketchView: (view: SketchView) => void;
  onLeaveSketchView: () => void;
  onIsometricPreview: () => void;
  onFitFeature: () => void;
  measuring?: boolean;
  onMeasure?: () => void;
  viewOnly?: boolean;
}) {
  const [sketch, setSketch] = useState<ModelCadSketch | null>(null);
  const [featureGuide, setFeatureGuide] = useState<ModelCadSketch | null>(null);
  const [sourceSketch, setSourceSketch] = useState<SolidSketch | null>(null);
  const [machiningSession, setMachiningSession] = useState<{
    entry: 'stock' | 'cut' | null;
    plane?: SketchView['plane'];
    editing: boolean;
    row: number;
  }>({ entry: null, editing: false, row: 0 });
  const [parameterDock, setParameterDock] = useState<HTMLDivElement | null>(null);
  const [featureToolbar, setFeatureToolbar] = useState<HTMLDivElement | null>(null);
  const draftHistory = useRef<((redo: boolean) => void) | null>(null);
  const depthInput = useRef<DepthChange | null>(null);
  const [profileDock, setProfileDock] = useState<HTMLDivElement | null>(null);
  const [sketchPhase, setSketchPhase] = useState<ModelCadSketchPhase>('plane');
  const [sheetClosed, setSheetClosed] = useState(false);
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
  const [booleanKind, setBooleanKind] = useState<ModelCadBooleanOperation>('union');
  const [edgeKind, setEdgeKind] = useState<Treatment>('fillet');
  const [tool, setTool] = useState<Tool>(null);
  const [seed, setSeed] = useState<ModelCadObject | null>(null);
  const [context, setContext] = useState<{
    inspectedId: string | null;
    selection: readonly ModelCadSelection[];
    objects: readonly ModelCadObject[];
  } | null>(null);
  function retainContext() {
    setContext({
      inspectedId: component ? component.selected : selected,
      selection,
      objects: modelCad?.objects ?? [],
    });
  }
  const [draft, setDraft] = useState<ModelCadObject | null>(null);
  const [featureReplacedIds, setFeatureReplacedIds] = useState<readonly string[]>([]);
  const edgeBase = useRef<ModelCadObject | null>(null);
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
    selection.every((item) => item.kind === 'edge' && item.objectId === selected);
  function setSelected(id: string | null) {
    setSelection(id && selectionFiltersRef.current.bodies ? [{ kind: 'body', objectId: id }] : []);
  }
  const setSelectedEdges = useCallback(
    (action: string[] | ((previous: string[]) => string[])) => {
      setSelection((previous) => {
        const objectId = edgeBase.current?.id ?? previous.at(-1)?.objectId;
        if (!objectId) return [];
        const previousIds = previous.flatMap((item) =>
          item.objectId === objectId && item.kind === 'edge' ? [item.edgeId] : [],
        );
        const ids = typeof action === 'function' ? action(previousIds) : action;
        return filterModelCadSelection(
          ids.length
            ? ids.map((edgeId) => ({
                kind: 'edge' as const,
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
      const preview =
        next ??
        (edgeBase.current && !modelCadUsesResultTopology(edgeBase.current)
          ? edgeBase.current
          : null);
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
  const [labelPick, setLabelPick] = useState<PanelLabelPick | null>(null);
  const inspectorDirtyRef = useRef(inspectorDirty);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [pan, setPan] = useState(false);
  const baseRevision = useRef(revision);
  const profileWorkspace = tool === 'sketch' || tool === 'machine';
  const modifying = tool === 'edges' || tool === 'boolean';
  const featureActive = profileWorkspace || modifying;
  const staleFeature = featureActive && baseRevision.current !== revision;
  const ruler = useSketchRuler(staleFeature ? null : sketch, onReturnCanvasFocus);
  const object = modelCad?.objects.find((body) => body.id === selected) ?? null;
  const faceSelection =
    !component &&
    selectionFilters.faces &&
    selection.length > 0 &&
    selection.every((item) => item.kind === 'face' && item.objectId === selected);
  const selectedEdges = useMemo(() => {
    if (faceSelection && object) {
      const surfaces = inspectionFaces(object);
      const ids = new Set<string>();
      for (const item of selection) {
        if (item.kind !== 'face') return [];
        const boundary = modelCadFaceEdgeIds(object, item.faceId, surfaces);
        if (!boundary.length) return [];
        for (const edge of boundary) ids.add(edge);
      }
      return [...ids];
    }
    return selection.flatMap((item) =>
      item.objectId === selected && item.kind === 'edge' ? [item.edgeId] : [],
    );
  }, [selection, selected, object, faceSelection, inspectionFaces]);
  // A new edge pick can fill an empty inspector. Preserve an existing selection
  // while the tool changes its own edge set.
  const inspectPickedEdges =
    tool === 'edges' &&
    !context?.inspectedId &&
    !component &&
    !staleFeature &&
    selectedEdges.length > 0;
  const inspected =
    context && !inspectPickedEdges
      ? (modelCad?.objects.find((body) => body.id === context.inspectedId) ?? null)
      : object;
  const treatmentEdges = useCallback(
    (body: ModelCadObject): readonly ModelCadDisplayEdge[] => {
      if (!selectionFilters.edges && !faceSelection) return [];
      if (component || !modelCadUsesResultTopology(body)) return modelCadSelectableEdges(body);
      return inspectionEdges(body).filter((edge) => edge.kind !== 'curve');
    },
    [selectionFilters.edges, faceSelection, inspectionEdges, !!component],
  );
  const edgeTarget = tool === 'edges' ? edgeBase.current : object;
  const eligibleTreatmentEdges = useMemo(
    () => (edgeTarget ? treatmentEdges(edgeTarget) : []),
    [edgeTarget, treatmentEdges],
  );
  const canPickTreatmentTarget = useMemo(
    () =>
      !component &&
      !selection.length &&
      !tool &&
      solidsVisible &&
      selectionFilters.edges &&
      !!modelCad?.objects.some((body) => treatmentEdges(body).length > 0),
    [
      !!component,
      selection.length,
      tool,
      solidsVisible,
      selectionFilters.edges,
      modelCad,
      treatmentEdges,
    ],
  );
  const machining = useMemo(
    () => (object && singleBody ? modelCadMachining(object) : null),
    [object, singleBody],
  );
  const inspectedMachining = useMemo(
    () => (context && inspected ? modelCadMachining(inspected) : machining),
    [context, inspected, machining],
  );
  const staged = Boolean(!tool && object && inspectorDirty);
  const annotating = annotationRequested && !busy && !inspectorDirty && !featureActive;
  const baseBlocked = (!host && !component) || !active || disabled || busy || annotating;
  const blocked = baseBlocked || viewOnly || staleFeature;
  const cancel = useCallback(() => {
    setLabelPick(null);
    sketchInput.current = null;
    setSketch(null);
    setSourceSketch(null);
    setFeatureReplacedIds([]);
    if (edgeBase.current) setSelected(edgeBase.current.id);
    edgeBase.current = null;
    setTool(null);
    setSeed(null);
    setContext(null);
    updateDraft(null);
    updateCursor(null);
    setRotationRequest(null);
    setError('');
    setOpened(Boolean(currentSelection.current));
  }, []);
  useEffect(() => {
    // Keep feature parameters and picks through view switches and dialogs.
    // Transient placement/picking tools still retire with their canvas.
    if ((!active || disabled || annotating) && tool && !featureActive) cancel();
    if (annotating) {
      setPan(false);
      setOpened(false);
      setSelected(null);
    }
  }, [active, disabled, annotating, tool, featureActive, cancel]);
  useEffect(() => {
    if (featureActive) return;
    if (tool && baseRevision.current !== revision) cancel();
    if (selected && !modelCad?.objects.some((body) => body.id === selected)) {
      setSelected(null);
      setOpened(false);
    }
  }, [revision, modelCad, selected, tool, featureActive, cancel]);
  const selectionRevision = useRef(revision);
  useEffect(() => {
    if (featureActive || selectionRevision.current === revision) return;
    selectionRevision.current = revision;
    setSelection((previous) =>
      filterModelCadSelection(
        pruneModelCadSelection(
          previous.filter((item) => item.kind === 'body'),
          modelCad?.objects ?? [],
        ),
        selectionFilters,
      ),
    );
  }, [revision, featureActive]);
  useLayoutEffect(() => {
    if (!component || tool) return;
    setSelected(component.selected);
    setOpened(!!component.selected);
    currentSelection.current = component.selected;
  }, [component?.selected, revision, tool]);

  function seedFor(kind: Primitive | 'extrusion') {
    if (component && kind !== 'sphere' && kind !== 'cone') return component.seed(kind);
    if (!board) throw new Error('Choose a board.');
    return newModelCadObject(board, kind);
  }

  async function acceptLocal(body: ModelCadObject, replacedIds: readonly string[]) {
    if (!component) throw new Error('Choose a component drawing.');
    setBusy(true);
    setError('');
    try {
      await component.accept(body, replacedIds);
    } catch (cause) {
      setError((cause as Error).message);
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  async function execute(id: string, input: unknown, expectedRevision = revision) {
    if (!host || !board) throw new Error('Select an Assembly project.');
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
    if (
      !path &&
      machining &&
      (machining.cuts.length > 1 || (machining.cuts.length === 1 && source.path))
    ) {
      startMachining(object, 'stock');
      return;
    }
    onInteraction(object.id);
    setPan(false);
    updateCursor(null);
    updateDraft(null);
    setError('');
    baseRevision.current = revision;
    setSeed(object);
    retainContext();
    setSourceSketch(source);
    setSketchPhase('sketch');
    setTool('sketch');
  }
  function startMachining(
    existing: ModelCadObject | null,
    entry: 'stock' | 'cut' | null = null,
    row = 0,
  ) {
    if (blocked || tool || inspectorDirtyRef.current) return;
    onInteraction();
    setPan(false);
    updateCursor(null);
    updateDraft(null);
    if (!existing) select(null);
    retainContext();
    setMachiningSession({ entry, editing: !!existing, row });
    setSeed(existing ?? seedFor('box'));
    baseRevision.current = revision;
    setTool('machine');
  }
  function startSketchProfiles({ plane, origin }: Pick<SketchView, 'origin' | 'plane'>) {
    if (blocked || staleFeature || !board || !seed || tool !== 'sketch' || sourceSketch) return;
    // Continue the same uncommitted sketch, including its original project
    // revision and cancellation context. Each profile adds its own depth.
    const { id, name, size, rotation, material, opacity } = seed;
    setMachiningSession({ entry: 'stock', editing: false, row: 0, plane });
    setSeed({ id, name, size, rotation, material, opacity, kind: 'box', position: origin });
    setTool('machine');
    onShowSidebar?.();
    onReturnCanvasFocus?.();
  }
  function start(kind: Primitive) {
    if (blocked || featureActive || inspectorDirtyRef.current) return;
    try {
      const body = seedFor(kind);
      onInteraction();
      if (!tool) retainContext();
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
    if (blocked || inspectorDirtyRef.current || (tool && tool !== 'boolean')) return;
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
        onInteraction(tool ? undefined : next.objectId);
        if (!tool) onShowSidebar?.();
      }
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function applySelectionFilters(next: ModelCadSelectionFilters) {
    if (featureActive || busy || inspectorDirtyRef.current) return false;
    const retained = filterModelCadSelection(selection, next);
    if (tool) cancel();
    setPan(false);
    setSelection(retained);
    setOpened(retained.length > 0);
    return true;
  }
  function beginEdgeSelection(body: ModelCadObject, edges: string[]) {
    // Keep the face selected. Its boundary is a tool input, independent of
    // the Edges picking filter, and cancellation must restore the same face.
    if (faceSelection) {
      edgeBase.current = body;
      updateDraft(null);
      return;
    }
    // A pick on a finished body belongs to its result, never to the
    // primitive it was constructed from. Editing the base treatment is
    // still available on a selected primitive without an explicit edge.
    if (
      !component &&
      modelCadUsesResultTopology(body) &&
      (edges.length || !body.edgeTreatment || body.finishes)
    ) {
      edgeBase.current = body;
      setSelectedEdges(edges);
      updateDraft(null);
      return;
    }
    const { edgeTreatment, ...base } = body;
    edgeBase.current = base;
    setSelectedEdges(edgeTreatment ? [...edgeTreatment.edges] : edges);
    updateDraft(base);
  }
  function pickEdgeTarget(id: string, edgeId?: string) {
    if (blocked || tool !== 'edges' || seed || inspectorDirtyRef.current) return;
    if (!context || !solidsVisible) return;
    const body = context.objects.find((item) => item.id === id);
    if (!body || (!edgeId && !selectionFilters.bodies)) return;
    const edges = treatmentEdges(body);
    if (!edges.length || (edgeId && !edges.some((edge) => edge.id === edgeId))) return;
    onInteraction();
    setSeed(body);
    beginEdgeSelection(body, edgeId ? [edgeId] : []);
  }
  function startFeature(
    kind: ModelCadFeatureMode,
    treatment?: Treatment,
    operation: ModelCadBooleanOperation = 'union',
  ) {
    if (blocked || tool || inspectorDirtyRef.current) return;
    if (kind === 'edges' && !canTreat && !canPickTreatmentTarget) return;
    if (kind === 'boolean' && (!selectionFilters.bodies || (modelCad?.objects.length ?? 0) < 2))
      return;
    try {
      const body = kind === 'sketch' ? seedFor('extrusion') : object;
      onInteraction();
      setPan(false);
      if (kind === 'boolean') setBooleanKind(operation);
      if (kind === 'sketch') {
        setSketchPhase('plane');
        currentSelection.current = null;
        setSelected(null);
      }
      if (kind === 'edges') {
        setEdgeKind(treatment ?? body?.edgeTreatment?.kind ?? 'fillet');
        if (body) beginEdgeSelection(body, selectedEdges);
      } else {
        edgeBase.current = null;
        updateDraft(null);
        if (kind !== 'boolean') setSelection([]);
      }
      retainContext();
      setSeed(body);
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
    retainContext();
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
    if (
      !component &&
      tool === 'edges' &&
      context &&
      baseRevision.current === revision &&
      context.selection.some((item) => item.kind === 'edge' || item.kind === 'face')
    ) {
      setSelection(filterModelCadSelection(context.selection, selectionFilters));
      setOpened(true);
    }
    // Starting a new solid clears the canvas selection for picking. Cancelling
    // should leave the previously inspected body in Properties, even if hidden.
    if (
      !component &&
      context?.selection.length === 1 &&
      context.selection[0].kind === 'body' &&
      inspected &&
      baseRevision.current === revision &&
      (profileWorkspace ||
        tool === 'box' ||
        tool === 'cylinder' ||
        tool === 'sphere' ||
        tool === 'cone')
    ) {
      setSelected(inspected.id);
      setOpened(true);
    }
    onReturnCanvasFocus?.();
  }
  const preview = useMemo(
    () =>
      draft &&
      // While placing a label, raycast the saved stock, never a draft mesh.
      !labelPick &&
      !(featureActive && blocked) &&
      (tool ||
        (!tool &&
          opened &&
          object &&
          draft.id === object.id &&
          JSON.stringify(draft) !== JSON.stringify(object)))
        ? { ...draft, position: cursor ? { ...draft.position, ...cursor } : draft.position }
        : null,
    [draft, labelPick, tool, opened, object, cursor, featureActive, blocked],
  );
  async function canvasClick(point: { x: number; y: number } | null, snapToGrid = true) {
    if (
      blocked ||
      !board ||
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
          { boardId: board?.id, object: next },
          baseRevision.current,
        );
        cancel();
        select(next.id);
      }
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function confirmPlacement() {
    if (currentDraft.current)
      void canvasClick(currentCursor.current ?? currentDraft.current.position, false);
  }
  function canvasMove(point: { x: number; y: number } | null) {
    if ((tool === 'sketch' || tool === 'machine') && !blocked) {
      if (ruler.mode) ruler.move(point);
      else sketchInput.current?.move(point);
      return;
    }
    if (!tool || featureTool(tool) || blocked) return;
    const next = point ? { x: snap(point.x), y: snap(point.y) } : null;
    updateCursor(next);
  }
  async function apply(next: ModelCadObject, expectedRevision: string) {
    if (component) await acceptLocal(next, [next.id]);
    else await execute('modelCad.update', { boardId: board?.id, object: next }, expectedRevision);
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
    if (component) {
      await acceptLocal(
        action.object,
        action.kind === 'boolean'
          ? [action.targetId, action.toolId]
          : action.kind === 'solid'
            ? [id]
            : [],
      );
    } else if (action.kind === 'sketch') {
      await execute(
        'modelCad.sketch.extrude',
        { boardId: board?.id, sketch: action.sketch },
        baseRevision.current,
      );
    } else if (action.kind === 'boolean') {
      await execute(
        'modelCad.boolean',
        {
          boardId: board?.id,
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
        { boardId: board?.id, object: action.object },
        baseRevision.current,
      );
    }
    cancel();
    select(id);
  }
  async function duplicate() {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    const result = (await execute('modelCad.duplicate', {
      boardId: board?.id,
      ids: [object.id],
      offset: { x: 5, y: 5, z: 0 },
    })) as { objects: ModelCadObject[] } | undefined;
    if (result?.objects[0]) select(result.objects[0].id);
  }
  async function rotate(degrees = 90) {
    if (!object || !singleBody || blocked || tool || inspectorDirtyRef.current) return;
    await execute('modelCad.update', {
      boardId: board?.id,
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
    if (component) return component.remove();
    await execute('modelCad.remove', { boardId: board?.id, ids: [object.id] });
    cancel();
    select(null);
  }
  const button = (
    label: string,
    Icon: typeof Box,
    action: () => void | Promise<unknown>,
    unavailable = blocked,
    pressed?: boolean,
    shortcut?: string,
  ) => (
    <button
      type="button"
      className={`tool-button${pressed ? ' active' : ''}`}
      aria-label={label}
      title={label}
      aria-keyshortcuts={shortcut}
      aria-pressed={pressed}
      disabled={unavailable}
      onKeyDown={guardButtonActivation}
      onKeyUp={guardButtonActivation}
      onClick={() => {
        void Promise.resolve()
          .then(action)
          .catch(() => {});
      }}
    >
      <Icon size={17} aria-hidden />
    </button>
  );
  const canTreat =
    !blocked &&
    !tool &&
    !staged &&
    object &&
    (faceSelection
      ? selectedEdges.length > 0
      : selectionFilters.edges && (singleBody || singleEdgeObject)) &&
    eligibleTreatmentEdges.length > 0 &&
    selectedEdges.every((id) => eligibleTreatmentEdges.some((edge) => edge.id === id));
  const canCreate = !blocked && !tool && !staged && !component?.full;
  const canCombine =
    !blocked && !tool && !staged && selectionFilters.bodies && (modelCad?.objects.length ?? 0) >= 2;
  const treatmentHint =
    !selectionFilters.edges && !faceSelection
      ? 'Select a face or enable Edges in Selection'
      : component
        ? 'Select a solid or edge first'
        : !modelCad?.objects.length
          ? 'Create a box, cylinder or extrusion first'
          : 'No eligible edges with the current selection';
  const canEdit = !blocked && object && singleBody && !tool && !staged;
  const transforms = [
    { id: 'cad-move', label: 'Move solid', text: 'Move', icon: Move3d, run: move },
    {
      id: 'cad-rotate',
      label: 'Rotate solid 90°',
      text: 'Rotate 90°',
      icon: RotateCw,
      run: () => rotate(),
    },
    {
      id: 'cad-duplicate',
      label: 'Duplicate solid',
      text: 'Duplicate',
      icon: Copy,
      run: duplicate,
    },
  ];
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
    for (const { value: kind, label, Icon } of edgeTreatments)
      contextActions.push({
        id: `cad-${kind}`,
        group: 'geometry',
        label,
        icon: Icon,
        run: () => startFeature('edges', kind),
      });
  if (canCombine && !pan && solidOperandsOnly && selectedBodyIds.length >= 2)
    contextActions.push({
      id: 'cad-boolean',
      group: 'geometry',
      label: 'Combine solids',
      icon: Combine,
      run: () => startFeature('boolean'),
    });
  if (canEdit && !pan)
    contextActions.push(
      ...transforms.map(({ id, label, icon, run }) => ({
        id,
        label,
        icon,
        run,
        group: 'transform' as const,
      })),
      {
        id: 'cad-delete',
        group: 'remove',
        label: 'Delete solid',
        icon: Trash2,
        destructive: true,
        run: remove,
      },
    );
  const editingContour = drawingSketch && !!sketch?.editing;
  const cornerTarget =
    sketch?.cornerTarget === undefined ? undefined : sketch.contours[sketch.cornerTarget];
  const canEditCorners = !blocked && !!sketch?.canFinish && !!cornerTarget;
  if (drawingSketch && !editingContour && !ruler.mode && canEditCorners)
    contextActions.push({
      id: 'sketch-corners',
      group: 'geometry',
      label: 'Edit sketch corners',
      icon: CornersIcon,
      run: () => sketchInput.current?.modify?.('corners'),
    });
  if (ruler.mode)
    contextActions.push({
      id: 'close-ruler',
      group: 'tool',
      label: 'Done measuring',
      icon: X,
      run: ruler.close,
    });
  else if (tool || pan)
    contextActions.push({
      id: 'cad-cancel',
      group: 'tool',
      label: editingContour ? 'Cancel sketch operation' : 'Cancel tool',
      icon: X,
      disabled: busy,
      run: () => {
        if (editingContour) {
          sketchInput.current?.keyDown('Escape');
          return;
        }
        setPan(false);
        dismissTool();
      },
    });

  const featurePhase =
    tool === 'sketch'
      ? sketchPhase
      : tool === 'machine' && sketch?.canFinish !== undefined
        ? sketch.phase
        : null;
  const drawing = featurePhase === 'sketch';
  const editingParameters =
    tool === 'machine' && machiningSession.editing && !machiningSession.entry && !featurePhase;
  const creatingSolid = !component && tool === 'machine' && !machiningSession.editing;
  const canHideSettings = drawing && !editingContour && !staleFeature;
  const settingsHidden = canHideSettings && sheetClosed;
  useEffect(() => {
    if (!canHideSettings) setSheetClosed(false);
  }, [canHideSettings]);
  function showSettings() {
    setSheetClosed(false);
  }
  function hideSettings() {
    if (busy || sketchInput.current?.composing?.()) return;
    setSheetClosed(true);
    onReturnCanvasFocus?.();
  }
  function exitSketch() {
    if (busy || sketchInput.current?.composing?.()) return;
    if (staleFeature) dismissTool();
    else sketchInput.current?.exit();
  }
  function toggleRuler() {
    if (blocked || !drawing || !sketch || sketchInput.current?.composing?.()) return;
    ruler.toggle();
  }
  const finishLabel = editingContour ? 'Update contour' : 'Finish sketch';
  const sketchToolbar = (
    <>
      {!ruler.mode && settingsHidden && (
        <button
          type="button"
          className={styles.modeMark}
          data-editing="false"
          aria-label="Show sketch settings"
          title="Show sketch settings"
          onClick={showSettings}
        >
          <SketchIcon size={18} aria-hidden />
          <span>Sketch</span>
        </button>
      )}
      {!ruler.mode && !settingsHidden && (
        <span className={styles.modeMark} data-editing={editingContour}>
          <SketchIcon size={18} aria-hidden />
          <span>Sketch</span>
        </span>
      )}
      <div className={'editor-tool-scroll ' + styles.sketchTools} ref={bindToolbarWheel}>
        {drawingSketch && !editingContour && !ruler.mode && (
          <div
            className="editor-tool-group"
            role="group"
            aria-label="2D drawing"
            onClickCapture={showSettings}
          >
            {button(
              'Select sketch contour',
              SketchSelectIcon,
              () => sketchInput.current?.modify?.('adjust'),
              blocked || !sketch?.canAdjust,
              sketch?.shape === 'select',
            )}
            {button(
              'Draw rectangle',
              profileIcons.rectangle,
              () => sketchInput.current?.draw?.('rectangle'),
              blocked,
              sketch?.shape === 'rectangle',
            )}
            {button(
              'Draw circle',
              profileIcons.circle,
              () => sketchInput.current?.draw?.('circle'),
              blocked,
              sketch?.shape === 'circle',
            )}
            {button(
              'Draw polyline',
              profileIcons.polygon,
              () => sketchInput.current?.draw?.('polygon'),
              blocked,
              sketch?.shape === 'polygon',
            )}
            <ModelCadTreatment
              toolbar
              label="Edit sketch corners"
              value={cornerTarget?.cornerTreatment?.kind}
              disabled={!canEditCorners}
              onChange={(kind) => sketchInput.current?.modify?.(kind)}
            />
          </div>
        )}
        <div
          className={
            ruler.mode || editingContour
              ? styles.featureTools
              : 'editor-tool-group ' + styles.featureTools
          }
          hidden={!!ruler.mode}
          role="group"
          aria-label={tool === 'machine' ? 'Machining profiles' : 'Sketch actions'}
          ref={setFeatureToolbar}
          onClickCapture={showSettings}
        />
        <div className="editor-tool-group" role="group" aria-label="Sketch inspection">
          {button('Measure sketch', SketchMeasureIcon, toggleRuler, blocked, !!ruler.mode, 'M')}
          {button(
            'Align view to sketch',
            Focus,
            () => {
              if (sketch) onAlignSketchView(sketch);
            },
            blocked || !sketch,
          )}
        </div>
      </div>
      {!ruler.mode && !editingContour && (
        <ModelCadAction
          label="Exit sketch"
          className="dialog-button secondary"
          disabled={busy}
          onClick={exitSketch}
          compactIcon={<LogOut size={17} aria-hidden />}
        >
          Exit
        </ModelCadAction>
      )}
      {!ruler.mode && (
        <ModelCadAction
          disabled={blocked || !sketch?.canFinish}
          onClick={() => sketchInput.current?.finish()}
          className="dialog-button primary"
          label={finishLabel}
          compactIcon={<Check size={17} aria-hidden />}
        >
          {editingContour ? 'Update' : 'Finish'}
        </ModelCadAction>
      )}
      {ruler.mode && (
        <ModelCadAction
          onClick={ruler.close}
          className="dialog-button primary"
          label="Done measuring"
          compactIcon={<Check size={17} aria-hidden />}
        >
          Done
        </ModelCadAction>
      )}
    </>
  );
  function beginExtrusion() {
    if (
      featurePhase !== 'profile' ||
      blocked ||
      !sketch?.canFinish ||
      sketchInput.current?.composing?.()
    )
      return;
    if (tool === 'machine') sketchInput.current?.finish();
    else setSketchPhase('extrude');
    onReturnCanvasFocus?.();
  }
  const solidToolbar = (
    <>
      {featurePhase === 'profile' && (
        <ModelCadAction
          className="dialog-button primary"
          disabled={blocked || !sketch?.canFinish}
          onClick={beginExtrusion}
          label="Extrude sketch"
        >
          Extrude
        </ModelCadAction>
      )}
      <div
        className={'editor-tool-scroll ' + styles.solidTools}
        ref={bindToolbarWheel}
        role="group"
        aria-label="Solid modeling"
      >
        <div
          className={'editor-tool-group ' + styles.featureTools}
          role="group"
          aria-label={
            tool === 'machine'
              ? 'Machining profiles'
              : featurePhase === 'plane'
                ? 'Sketch planes'
                : 'Profile actions'
          }
          ref={setFeatureToolbar}
        />
        {featurePhase !== 'plane' && (
          <div className="editor-tool-group" role="group" aria-label="Solid view">
            {button('Isometric preview', Box, onIsometricPreview)}
            {featurePhase === 'profile' && button('Fit profile', Focus, onFitFeature)}
            {featurePhase === 'extrude' &&
              !!sketch?.guides?.length &&
              button('Fit extrusion', Focus, onFitFeature)}
          </div>
        )}
      </div>
    </>
  );
  const phaseTools = !featurePhase ? null : drawing ? sketchToolbar : solidToolbar;
  const inlineTools = !component && tool === 'sketch' && !drawing;
  const toolbar = (
    <>
      <div className="editor-tool-group">
        <div
          className={styles.toolbarSubgroup}
          role="group"
          aria-label="2D drawing"
          title="2D drawing"
        >
          {button('Create sketch', SketchIcon, () => startFeature('sketch'), !canCreate)}
        </div>
      </div>
      <div className="editor-tool-group">
        <div
          className={styles.toolbarSubgroup}
          role="group"
          aria-label="3D primitives"
          title="3D primitives"
        >
          {component ? (
            <>
              {component.primitives(blocked || staged || !!tool)}
              {button(
                'Stock and cuts',
                MachineSolidIcon,
                () => startMachining(null),
                !canCreate,
                tool === 'machine',
              )}
            </>
          ) : (
            <>
              {button(
                'Place box',
                Box,
                () => start('box'),
                blocked || featureActive || staged,
                tool === 'box',
              )}
              {button(
                'Place cylinder',
                Cylinder,
                () => start('cylinder'),
                blocked || featureActive || staged,
                tool === 'cylinder',
              )}
              {button(
                'Place sphere',
                SphereIcon,
                () => start('sphere'),
                blocked || featureActive || staged,
                tool === 'sphere',
              )}
              {button(
                'Place cone',
                ConeIcon,
                () => start('cone'),
                blocked || featureActive || staged,
                tool === 'cone',
              )}
            </>
          )}
        </div>
        <div className={styles.toolbarSubgroup} role="group" aria-label="Solid modifications">
          <ModelCadTreatment
            toolbar
            label="Treat edges"
            value={object?.edgeTreatment?.kind}
            disabled={blocked || !!tool || staged || (!canTreat && !canPickTreatmentTarget)}
            hint={!canTreat && !canPickTreatmentTarget ? treatmentHint : undefined}
            onChange={(kind) => startFeature('edges', kind)}
          />
          <div className="tool-menu">
            <Select
              label="Boolean operations"
              value=""
              placeholder="Choose an operation"
              compact
              iconOnly
              showChevron={false}
              icon={<Combine size={17} aria-hidden />}
              disabled={blocked || !!tool || staged}
              options={booleanOperations.map(({ value, label }) => {
                const Icon = booleanIcons[value];
                return {
                  value,
                  label,
                  icon: <Icon size={17} aria-hidden />,
                  disabled: !canCombine,
                };
              })}
              onChange={(value) => {
                const choice = booleanOperations.find((op) => op.value === value);
                if (choice && canCombine) startFeature('boolean', undefined, choice.value);
              }}
            />
          </div>
        </div>
      </div>
      {onMeasure && (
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
      {!component && (
        <div
          className="editor-tool-group editor-history-actions"
          role="group"
          aria-label="History"
          inert={featureActive || undefined}
        >
          {revertAction}
          {button(
            'Undo',
            Undo2,
            async () => {
              cancel();
              await execute('history.undo', {});
            },
            baseBlocked || featureActive || undoDepth === 0,
          )}
          {button(
            'Redo',
            Redo2,
            async () => {
              cancel();
              await execute('history.redo', {});
            },
            baseBlocked || featureActive || redoDepth === 0,
          )}
        </div>
      )}
    </>
  );
  const footprints = useMemo(() => {
    if (!board) return [];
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
  }, [board?.footprints, schematic?.parts]);
  const inspection = context && !inspectPickedEdges ? context.selection : selection;
  const inspectingBody = !!component || (inspection.length === 1 && inspection[0].kind === 'body');
  const panel = (
    <>
      {creatingSolid && !featurePhase && (
        <div className="model-properties-content" ref={setParameterDock} />
      )}
      <ModelCadPanel
        object={inspected}
        component={!!component}
        machining={inspectedMachining}
        savedFeatureRow={tool === 'machine' && !staleFeature ? sketch?.savedFeatureRow : undefined}
        onInspectFeature={setFeatureGuide}
        footprints={footprints}
        mode="edit"
        pickingLabel={!!labelPick}
        onLabelPick={
          !component &&
          !tool &&
          !pan &&
          !measuring &&
          !blocked &&
          solidsVisible &&
          singleBody &&
          selectionFilters.bodies
            ? setLabelPick
            : undefined
        }
        solidActions={
          !component &&
          !featurePhase &&
          inspectingBody && (
            <div className={styles.propertyActions}>
              {transforms.map(({ label, text, run }) => (
                <ModelCadAction
                  key={label}
                  label={label}
                  className="secondary layout-owner-action"
                  disabled={!canEdit}
                  onKeyDown={guardButtonActivation}
                  onKeyUp={guardButtonActivation}
                  onClick={() =>
                    void Promise.resolve(run()).catch((cause) => setError(cause.message))
                  }
                >
                  {text}
                </ModelCadAction>
              ))}
            </div>
          )
        }
        onSketch={featurePhase ? undefined : editProfile}
        onLocate={!featurePhase && inspected ? () => onLocateSolid(inspected.id) : undefined}
        parameterDockRef={editingParameters ? setParameterDock : undefined}
        onMachine={
          !featurePhase && !editingParameters && inspectedMachining && inspected
            ? (row) => startMachining(inspected, null, row)
            : undefined
        }
        onSketchCut={
          !featurePhase && inspectedMachining && inspected && inspectedMachining.cuts.length < 31
            ? () => startMachining(inspected, 'cut')
            : undefined
        }
        visible={
          active &&
          sidebarVisible &&
          !creatingSolid &&
          inspectingBody &&
          (tool ? !!inspected : opened)
        }
        disabled={blocked}
        inspecting={!!tool}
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
      {!creatingSolid && !inspectingBody && inspection.length > 0 && inspected && (
        <section
          className="model-properties-content"
          aria-label={
            inspection.every((item) => item.kind === 'face')
              ? 'Face properties'
              : inspection.every((item) => item.kind === 'edge')
                ? 'Edge properties'
                : 'Selection properties'
          }
          hidden={!sidebarVisible}
        >
          <AssemblyProperties>
            <div className="layout-property-section">
              {inspection.length === 1 && <h3>{inspected.name}</h3>}
              {inspection.map((item) => {
                const body = modelCad?.objects.find((body) => body.id === item.objectId);
                if (!body) return null;
                const key = modelCadSelectionKey(item);
                if (item.kind === 'body')
                  return <PropertyRow key={key} label="Body" value={body.name} />;
                const label = item.kind === 'face' ? 'Face' : 'Edge';
                const value = item.kind === 'face' ? item.faceId : item.edgeId;
                const entities =
                  item.kind === 'face'
                    ? modelCadUsesResultTopology(body)
                      ? inspectionFaces(body)
                      : modelCadSelectableFaces(body)
                    : item.edgeId.startsWith('result:')
                      ? inspectionEdges(body)
                      : modelCadSelectableEdges(body);
                const entity = entities.find((entry) => entry.id === value);
                if (inspection.length > 1)
                  return (
                    <PropertyRow
                      key={key}
                      label={label}
                      value={entity?.label}
                      description={body.name}
                    />
                  );
                return (
                  <div key={key} className="layout-property-section">
                    <PropertyRow label={label} value={entity?.label} />
                    {entity && !component && <ModelCadEntityDetails body={body} entity={entity} />}
                  </div>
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
        draftHistory={draftHistory}
        depthInput={depthInput}
        profileDock={profileDock}
        featureToolbar={featureToolbar}
        board={board}
        footprints={footprints}
        startProfile={machiningSession.entry}
        startPlane={machiningSession.plane}
        startRow={machiningSession.row}
        parameterDock={parameterDock}
        onInput={registerSketchInput}
        onHideSettings={hideSettings}
        onSketchChange={setSketch}
        onAlignView={onAlignSketchView}
        onLeaveView={onLeaveSketchView}
        onReturnCanvasFocus={onReturnCanvasFocus}
        initial={modelCadMachining(seed)!}
        existing={machiningSession.editing ? seed : null}
        busy={busy}
        stale={staleFeature}
        disabled={blocked}
        onPreview={updateDraft}
        onClose={dismissTool}
        onApply={async (part, body) => {
          if (blocked || baseRevision.current !== revision) return;
          if (component) await acceptLocal(body, machiningSession.editing ? [part.id] : []);
          else
            await execute(
              'modelCad.machine',
              { boardId: board?.id, mode: machiningSession.editing ? 'update' : 'add', part },
              baseRevision.current,
            );
          dismissTool();
          select(part.id);
        }}
      />
    ) : tool === 'sketch' && seed ? (
      <ModelCadSketchPanel
        headerTools={inlineTools ? phaseTools : null}
        draftHistory={draftHistory}
        depthInput={depthInput}
        featureToolbar={featureToolbar}
        profileDock={profileDock}
        board={board}
        seed={seed}
        source={sourceSketch}
        onStartProfiles={board && !sourceSketch && !component ? startSketchProfiles : undefined}
        disabled={blocked}
        revision={revision}
        baseRevision={baseRevision.current}
        onClose={dismissTool}
        onPreview={updateDraft}
        onApply={applyFeature}
        onSketchChange={setSketch}
        onInput={registerSketchInput}
        onHideSettings={hideSettings}
        onAlignView={onAlignSketchView}
        onLeaveView={onLeaveSketchView}
        onReturnCanvasFocus={onReturnCanvasFocus}
        phase={sketchPhase}
        onPhaseChange={setSketchPhase}
      />
    ) : tool && featureTool(tool) && tool !== 'sketch' ? (
      <ModelCadFeaturePanel
        mode={tool}
        initialTreatment={edgeKind}
        initialOperation={booleanKind}
        object={seed}
        objects={context?.objects ?? []}
        disabled={blocked}
        revision={revision}
        baseRevision={baseRevision.current}
        selectedEdges={selectedEdges}
        selectableEdges={eligibleTreatmentEdges}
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
          !solidOperandsOnly ? 'Choose two solids or use the selected geometry’s owners.' : ''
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
        moveCursor={tool === 'move' ? cursor : null}
        onConfirmMove={confirmPlacement}
        onDraftChange={updateDraft}
        rotationRequest={rotationRequest}
        onApply={apply}
      />
    ) : null;
  return {
    toolbar: component && phaseTools ? phaseTools : toolbar,
    sheetTools: !component && !inlineTools ? phaseTools : null,
    activeTool: profileWorkspace && featurePhase ? featurePhase : (tool ?? 'select'),
    featureActive,
    profileWorkspace,
    editProfile,
    sketchCut:
      machining && object && machining.cuts.length < 31
        ? () => startMachining(object, 'cut')
        : undefined,
    handleDraftHistory(event: React.KeyboardEvent, pressing: boolean) {
      if (
        !profileWorkspace ||
        !active ||
        event.defaultPrevented ||
        event.altKey ||
        !isCommandModifier(event)
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && (key !== 'y' || event.shiftKey)) return;
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable=true]')
      )
        return;
      // Never pass these shortcuts to whole-project history while drafting,
      // including while measuring or between sketch and extrusion.
      event.preventDefault();
      event.stopPropagation();
      if (
        event.repeat ||
        event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229 ||
        blocked ||
        pressing ||
        ruler.mode ||
        sketchInput.current?.composing?.()
      )
        return;
      draftHistory.current?.(key === 'y' || event.shiftKey);
    },
    profileDock: (
      <div
        className="model-sketch-profiles"
        ref={setProfileDock}
        inert={!!ruler.mode || blocked || undefined}
      />
    ),
    ruler,
    contextActions,
    panel,
    toolProperties,
    settingsHidden,
    showSettings,
    inspecting: creatingSolid ? !featurePhase : tool ? !!inspected : opened && Boolean(object),
    preview,
    previewReplacedIds: featureReplacedIds.length
      ? featureReplacedIds
      : preview && object?.id === preview.id
        ? [preview.id]
        : [],
    sketch: staleFeature
      ? null
      : tool
        ? sketch
        : singleBody && !annotating && !measuring
          ? featureGuide
          : null,
    sketchPhase: featurePhase,
    sketchInput,
    depthInput,
    selection,
    selectGeometry,
    selectedBodyIds,
    applySelectionFilters,
    selectionBlocked: busy || inspectorDirty || !!labelPick,
    labelPick,
    cancelLabelPick: () => setLabelPick(null),
    pickEdgeTarget,
    annotating,
    edgeSelection:
      tool === 'edges' && edgeBase.current && !staleFeature
        ? { object: edgeBase.current, ids: selectedEdges, faceSelection }
        : !tool &&
            !faceSelection &&
            selectionFilters.edges &&
            !inspectorDirty &&
            object &&
            !modelCadUsesResultTopology(object) &&
            modelCadSelectableEdges(object).length
          ? { object, ids: selectedEdges, faceSelection: false }
          : null,
    toggleEdge: (id: string | null, additive = true) => {
      if (tool && faceSelection) return;
      const base = edgeBase.current ?? (!tool && !object?.edgeTreatment ? object : null);
      if (
        !id ||
        blocked ||
        inspectorDirtyRef.current ||
        (tool && (baseRevision.current !== revision || tool !== 'edges')) ||
        !base ||
        !treatmentEdges(base).some((edge) => edge.id === id)
      )
        return;
      if (!tool) {
        selectGeometry(
          {
            kind: 'edge',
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
    error: error && <CadError message={error} />,
    clear: () => {
      cancel();
      select(null);
      setPan(false);
    },
    keyDown: (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
      if (
        drawing &&
        event.key.toLowerCase() === 'm' &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        if (!event.repeat) toggleRuler();
        return true;
      }
      if (ruler.mode) {
        if (event.key === 'Escape') ruler.escape();
        if (event.key === 'Enter' && !event.repeat) ruler.confirm();
        return event.key !== 'Tab';
      }
      if (event.key === 'Escape') {
        if (busy) return true;
        if (staleFeature) {
          dismissTool();
          return true;
        }
        if (tool === 'machine' && sketchInput.current?.keyDown(event.key)) return true;
        if (tool === 'sketch') {
          if (sketchInput.current?.keyDown(event.key)) return true;
          if (sketchPhase === 'extrude') {
            setSketchPhase('profile');
            return true;
          }
        }
        if (tool) dismissTool();
        else if (!pan) {
          cancel();
          select(null);
        }
        setPan(false);
        return true;
      }
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.repeat ||
        blocked ||
        (component && !tool)
      )
        return false;
      const key = event.key.toLowerCase();
      const stagedInspector = inspectorDirtyRef.current;
      if (
        !tool &&
        !singleBody &&
        selection.length > 0 &&
        (key === 'm' || key === 'r' || event.key === 'Delete' || event.key === 'Backspace')
      )
        return true;
      if (featurePhase === 'profile' && event.key === 'Enter') {
        beginExtrusion();
        return true;
      }
      if (tool === 'machine') return sketchInput.current?.keyDown(event.key) ?? false;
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
        confirmPlacement();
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
