'use client';
import { OperationErrors, CadError, useOperationErrors } from '../OperationNotice';
import CanvasContextMenu, { type CanvasMenuAction } from '../CanvasContextMenu';
import type { ModelComponentFocus } from '../parts/component-highlight';
import { useModelPanelFind, modelFindChangedEvent, type ModelFindTarget } from './model-panel-find';
import CanvasModeSwitch, { type CanvasModes } from '../CanvasModeSwitch';
import EditorStatusBar from '../EditorStatusBar';
import ComponentProperties, { type ComponentPropertiesProps } from '../parts/ComponentProperties';
import type {
  ComponentRuleTargetPicker,
  StartComponentRuleTargetPick,
} from '../parts/component-rule-target';
import {
  ModelNeedsDownload,
  previewAssignedModel,
  sceneStepTemplates,
  previewFootprint,
  previewModel,
  type PreviewFootprint,
} from './model-preview-cache';
import { prepareOpeningPackages } from './opening-packages';
import { readModelPreviewBudget, useModelPreviewBudget } from './useModelPreviewBudget';
import { useModelTransparency } from './useModelTransparency';
import PropertiesEmptyState, { propertyHints } from '../PropertiesEmptyState';
import { AssemblyIcon } from '../EditorIcons';
import { bindToolbarWheel } from '../toolbar-scroll';
import WorkspaceLoading from '../WorkspaceLoading';
import PropertyDeleteButton from '../PropertyDeleteButton';
import { PropertyActionRow } from '../PropertyTabs';
import { AssemblyProperties, type PanelLabelPick } from './cad/ModelCadPanel';
import { NumberField } from '../layout/LayoutPropertyFields';
import SolderMaskColorField from '../SolderMaskColorField';
import { modelReferenceKey } from '@/lib/example-model-paths';
import { onlineFootprintLibrary } from '@/lib/library/catalog';
import { assemblyRuleDefinitions } from '@/lib/design-rule-checks';
import {
  memo,
  cloneElement,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  Maximize,
  ImageDown,
  Box,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { PCB } from '@/lib/pcb/board';
import { prepareBoardSurfaces, startOpeningBoard, type OpeningBoard } from './model-board-preparation';
import { attachBoardSurfaces } from './model-board-meshes';
import type { ModelCadDisplayEdge, ModelCadSurface } from './cad/model-cad-boundaries';
import type { Circuit } from '@/lib/circuit';
import type { CapabilityHost } from '@/api/capabilities';
import InspectorResize, {
  editorDockResizeBounds,
  type InspectorSize,
  type InspectorSizing,
} from '../InspectorResize';
import {
  modelCadColor,
  modelCadFootprints,
  modelCadFromProject,
  modelCadMaterialColors,
  modelCadRequiresPreparation,
  modelCadSelectableEdges,
  type ModelCAD,
  type ModelCadObject,
} from '@/lib/assembly/cad/geometry';
import {
  applyModelBoardDisplay,
  applyModelSolderMaskColor,
  createModelBoardDisplayGroups,
} from './model-board-surfaces';
import {
  componentModelEstimateColor,
  modelEdgeColors,
  defaultModelBoardDisplay,
  defaultModelSolderMaskColor,
  type ModelBoardDisplay,
} from './model-board-display';
import { createModelCadScene, hasModelCadPreview } from './cad/model-cad-scene';
import { prepareOpeningCad } from './cad/model-cad-preview';
import { createModelCadAcrylicRims } from './cad/model-cad-mesh';
import { createModelCadOperandGhosts } from './cad/model-cad-operand-ghosts';
import {
  createModelCadFaceHighlight,
  disposeModelCadFaceHighlight,
  modelCadFaceAtPoint,
} from './cad/model-cad-faces';
import {
  DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  modelCadSelectionKey,
  modelCadSelectionModeAvailable,
  modelCadUsesResultTopology,
  type ModelCadSelection,
  type ModelCadSelectionFilters,
} from './cad/model-cad-selection';
import {
  createModelCadEdgeHighlight,
  disposeModelCadEdgeHighlight,
  sizeModelCadEdgeHighlights,
  pickModelCadEdge,
} from './cad/model-cad-edges';
import {
  createModelCadSketchScene,
  createSketchFit,
  fitModelFeature,
  modelCadSketchFrame,
  withSketchReferences,
} from './cad/model-cad-sketch-scene';
import { createModelGroundScene } from './model-ground-scene';
import ModelSpatialScale, { modelScaleAxes } from './ModelSpatialScale';
import type { SketchView } from './cad/ModelCadSketchPanel';
import { createSketchProjection } from './cad/ModelSketchOverlay';
import ModelCadOverlay from './cad/ModelCadOverlay';
import ModelFeatureWorkspace, {
  defaultSketchReferences,
  ModelPropertyReference,
  SketchDisplayPanel,
  SketchHint,
} from './cad/ModelFeatureWorkspace';
import type { GridDensitySettings } from '../GridDensityControl';
import { sketchBoardDrills, snapDrill, type SketchPointer } from './cad/model-cad-sketch-snaps';
import { useModelCadTools, type CadHit } from './cad/useModelCadTools';
import { pcbSilkscreen } from '@/lib/pcb/silkscreen';
import { projectSchematicSymbols } from '@/lib/kicad/project';
import type { Project } from '@/lib/project/model';
import { saveDrawingPNG } from '@/lib/drawing-export';
import { useDrawingImageExport } from '../useDrawingImageExport';
import { bareAssemblyPackage, modelPlacement, resolveFootprintModels } from '@/lib/pcb/models';
import { pcbBounds, footprintPoint, createEmptyPCB } from '@/lib/pcb/layout';
import { padHasElectricalPin } from '@/lib/pcb/pad-role';
import { cloneModelInstance, disposeModelGroup, modelMeshGroupAsync } from './model-mesh';
import { useAssemblyRoutes } from './useAssemblyRoutes';
import ModelTagDrawing, { type TagProjection } from './ModelTagDrawing';
import { createModelSelection, highlightOpacity } from './model-selection';
import { inactiveNetOpacity } from '../layout/PCBSelectionPaint';
import {
  modelPickResult,
  pickModelRay,
  type ModelPickOptions,
  type ModelPickResult,
} from './model-picking';
import { modelVisibleBounds } from './model-visible-bounds';
import {
  createModelExplodedView,
  defaultModelExplodedView,
  type ModelExplodedView,
} from './model-exploded-view';
import { modelCameraClipping, modelCameraMinimumNear } from './model-camera-clipping';
import { applySelection, selectionMode } from '@/lib/schematic/selection';
import useCanvasBrightness from '../useCanvasBrightness';
import { openpeGreen } from '@/lib/openpe-palette';
import { hasOpenOverlay } from '../Dialog';
import { pcbObjectViewFingerprint } from '@/lib/pcb/annotations';
import {
  captureObjectAnnotationImage,
  type captureAnnotationImage,
} from '../drawing/annotation-screenshot';
import PCB3DAnnotations, {
  type ObjectAnnotationProps,
  type ObjectAnnotationView,
} from './PCB3DAnnotations';
import { createModelStudioRenderer } from './model-studio-renderer';
import { defaultRenderSettings } from './render/model-render-settings';
import { useModelRenderSettings } from './render/useModelRenderSettings';
import type { ModelGPUViewport } from './gpu/model-gpu-viewport';
import { createModelViewportSession, modelViewportError, type OpeningViewport } from './model-viewport';
import EditorDisplayDrawer from '../EditorDisplayDrawer';
import ModelDisplayPanel from './ModelDisplayPanel';
import { modelViewDirections, type ModelView } from './ModelViewControls';
import { MeasurementReadout, ModelMeasurementDrawing } from '../CanvasMeasurement';
import { createCanvasMeasurement, type MeasurementPoint } from '@/lib/canvas-measurement';
import { pickSurfacePoint, projectSurfacePoint } from './model-surface-measurement';
import type { ModelSketchPointer } from './cad/ModelSketchCoordinates';
import type { ModelCheckIssue, ModelCheckReport, ModelCheckFocus } from './model-checks';
import { isCommandModifier } from '@/lib/command-modifier';

class ModelPreviewBudgetReached extends Error {}

const modelKey = modelReferenceKey;
const pixelsPerMM = 96 / 25.4;
const componentLoadingStatus = 'Loading component models…';

// Model canvas coordinates use a width of 1000 and the same scale on both axes.
function canvasPoint({ currentTarget, clientX, clientY }: React.PointerEvent) {
  const rect = currentTarget.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * 1000,
    y: ((clientY - rect.top) / rect.width) * 1000,
  };
}
type ModelLoadingProgress = { completed: number; total: number; reference: string };

function ModelLoadingStatus({
  progress,
  update,
  inline,
  waitingForRender = false,
}: {
  progress: RefObject<ModelLoadingProgress>;
  update: RefObject<(value: ModelLoadingProgress) => void>;
  inline: boolean;
  waitingForRender?: boolean;
}) {
  const [value, setValue] = useState(progress.current);
  useLayoutEffect(() => {
    update.current = setValue;
    return () => {
      update.current = () => {};
    };
  }, [update]);
  const label = waitingForRender ? 'Waiting for model import' : 'Loading components';
  const detail = `${value.completed}/${value.total}${value.reference ? ` · ${value.reference}` : ''}`;
  return inline ? (
    <span
      role="status"
      className="pcb-model-status"
      data-model-render-status={waitingForRender || undefined}
    >
      {label} · {detail}
    </span>
  ) : (
    <div className="model-loading-notice">
      <Box size={16} aria-hidden />
      <span
        role="status"
        className="pcb-model-status"
        data-model-render-status={waitingForRender || undefined}
      >
        <span>{label}</span>
        <span>{detail}</span>
      </span>
    </div>
  );
}
/** Board lacquer/text must composite before transparent assembly surfaces.
 * Nested Groups reset Three's inherited group order, so retain one shared
 * assembly layer throughout each loaded instance and let depth sort within it.
 */
function orderAssembly(root: THREE.Object3D) {
  root.traverse((object) => {
    if (object instanceof THREE.Group) object.renderOrder = 3;
  });
}
export type PCB3DViewState = {
  boardId: string;
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  zoom: number;
  extent: number;
  orthographic?: boolean;
  modelsVisible: boolean;
  boardDisplay: ModelBoardDisplay;
  referencePlaneVisible?: boolean;
  cadVisible?: boolean;
};

// Memoized views can retain effects across a hot update. Rebind native callbacks
// to this implementation without adding hooks or retaining closed view refs.
const modelViewImplementations = new WeakMap<RefObject<PCB3DViewState | null>, object>();
const defaultModelViewImplementation = {};
function modelViewImplementation(viewState?: RefObject<PCB3DViewState | null>) {
  if (!viewState) return defaultModelViewImplementation;
  let implementation = modelViewImplementations.get(viewState);
  if (!implementation) {
    implementation = {};
    modelViewImplementations.set(viewState, implementation);
  }
  return implementation;
}

export { prepareOpeningViewport } from './model-viewport';

export function prepareOpeningBoard(
  project: Project,
  signal: AbortSignal,
  start: () => Worker | undefined,
  claimed: () => boolean,
) {
  if (!project.pcb || signal.aborted) return;
  const cad = modelCadFromProject(project);
  const budget = readModelPreviewBudget();
  void prepareOpeningPackages(
    project.pcb.footprints,
    modelCadFootprints(cad),
    budget.componentCoordinates,
    signal,
    claimed,
  );
  if (cad) prepareOpeningCad(cad.objects.filter(modelCadRequiresPreparation), signal);
  return startOpeningBoard(
    project.pcb,
    projectSchematicSymbols(project),
    budget.surfaceVertices,
    signal,
    start,
  );
}

function PCBModelPreview({
  board: latestBoard,
  defaultMaskColor = defaultModelSolderMaskColor,
  viewState,
  schematic: latestSchematic,
  active = true,
  rendering = active,
  visible = true,
  preparing = false,
  takeOpeningBoard,
  takeOpeningViewport,
  onSceneSettled,
  canvasModes,
  readOnly = false,
  grid = true,
  gridSpacing = 5,
  gridSettings,
  annotationProps,
  statusBar,
  rulePanel,
  revertAction,
  fileId,
  projectTitle,
  projectSource,
  getRevision,
  onPickRuleTarget,
  ruleTargetPicker,
  onSavePartProperties,
  onFootprintChange,
  onRequestSave,
  onBoardThicknessChange,
  onModeChange,
  onSketchPointerChange,
  onEditingDraftChange,
  changeBlockRef,
  capabilityHost,
  revision = '',
  sourcePending = false,
  modelCad: latestModelCad = null,
  cadMotion,
  undoDepth = 0,
  redoDepth = 0,
  sidebarVisible = true,
  sidebarSizing,
  onShowSidebar,
  onModelChecksChange,
  modelCheckFocus,
  modelCheckRecheck,
  getComponentActions,
  componentFocus,
}: {
  board: PCB;
  defaultMaskColor?: string;
  fileId?: string;
  projectTitle?: string;
  projectSource?: string;
  revertAction?: ReactNode;
  getRevision?: () => number;
  onPickRuleTarget?: StartComponentRuleTargetPick;
  ruleTargetPicker?: ComponentRuleTargetPicker;
  onSavePartProperties?: ComponentPropertiesProps['onSavePartProperties'];
  onFootprintChange?: (board: PCB, footprint: PCB['footprints'][number]) => boolean;
  onRequestSave?: (saveAs: boolean) => void;
  onBoardThicknessChange?: (board: PCB, thickness: number) => boolean;
  onModeChange?: (mode: string) => void;
  onSketchPointerChange?: (pointer: ModelSketchPointer | null) => void;
  onEditingDraftChange?: (blocked: boolean) => void;
  changeBlockRef?: RefObject<(() => string | undefined) | null>;
  schematic?: Circuit;
  viewState?: RefObject<PCB3DViewState | null>;
  active?: boolean;
  /** A visible peer can keep its scene current without owning input or export. */
  rendering?: boolean;
  /** Render navigation and scene feedback without design-edit affordances. */
  readOnly?: boolean;
  grid?: boolean;
  gridSpacing?: number;
  gridSettings?: GridDensitySettings;
  /** Visibility is independent of temporary modal/interaction suspension. */
  visible?: boolean;
  /** Initial local scene preparation, without input, drawing or exports. */
  preparing?: boolean;
  takeOpeningBoard?: () => OpeningBoard | undefined;
  takeOpeningViewport?: () => OpeningViewport | undefined;
  /** While opening Assembly, Workbench covers the editor until the board is usable or fails. */
  onSceneSettled?: () => void;
  canvasModes?: CanvasModes;
  annotationProps?: ObjectAnnotationProps;
  statusBar?: ReactElement<{ center?: ReactNode; modeActions?: ReactNode }> | null;
  rulePanel?: ReactNode;
  capabilityHost?: CapabilityHost;
  revision?: string;
  sourcePending?: boolean;
  modelCad?: ModelCAD | null;
  cadMotion?: {
    from: ModelCAD;
    attach: (draw: (progress: number, selected: boolean) => void) => () => void;
  };
  undoDepth?: number;
  redoDepth?: number;
  sidebarVisible?: boolean;
  sidebarSizing?: InspectorSizing;
  onShowSidebar?: () => void;
  onModelChecksChange?: (report: ModelCheckReport) => void;
  modelCheckFocus?: ModelCheckFocus | null;
  modelCheckRecheck?: RefObject<(() => boolean) | null>;
  getComponentActions?: (id: string) => CanvasMenuAction[];
  componentFocus?: ModelComponentFocus | null;
}) {
  const sceneImplementation = modelViewImplementation(viewState);
  const previewBudget = useModelPreviewBudget();
  const gridOptions = useRef({ visible: grid, spacing: gridSpacing });
  gridOptions.current = { visible: grid, spacing: gridSpacing };
  // Layout may emit many edits while Assembly is hidden. Build only the latest
  // snapshot on return, retaining the previous scene in the meantime.
  const [snapshot, setSnapshot] = useState({
    board: latestBoard,
    schematic: latestSchematic,
    modelCad: latestModelCad,
  });
  if (
    (active || rendering) &&
    (snapshot.board !== latestBoard ||
      snapshot.schematic !== latestSchematic ||
      snapshot.modelCad !== latestModelCad)
  )
    setSnapshot({
      board: latestBoard,
      schematic: latestSchematic,
      modelCad: latestModelCad,
    });
  const { board, schematic, modelCad } = snapshot;
  const schematicRef = useRef(schematic);
  schematicRef.current = schematic;
  // Board captions use linked reference/value text, not schematic poses or wires.
  const linkedCaptionBasis = useMemo(() => {
    const parts = new Map(schematic?.parts.map((part) => [part.id, part]));
    return JSON.stringify(
      board.footprints.map((footprint) => {
        const part = footprint.symbolId ? parts.get(footprint.symbolId) : undefined;
        return [part?.ref ?? footprint.reference ?? '', part?.value ?? footprint.value ?? ''];
      }),
    );
  }, [board.footprints, schematic?.parts]);
  const [selectionFilters, setSelectionFilters] = useState<ModelCadSelectionFilters>(() => ({
    ...DEFAULT_MODEL_CAD_SELECTION_FILTERS,
  }));
  const propertiesDock = useRef<HTMLElement>(null);
  function changeBlock() {
    if (propertiesDock.current?.querySelector('[data-pending-edit="true"]'))
      return 'Apply or discard Assembly Properties edits before locating this change.';
  }
  useImperativeHandle(changeBlockRef, () => changeBlock);
  const [localInspectorSize, setLocalInspectorSize] = useState<InspectorSize>({});
  const { size: inspectorSize, onResize: setInspectorSize } = sidebarSizing ?? {
    size: localInspectorSize,
    onResize: setLocalInspectorSize,
  };
  const [propertiesExpanded, setPropertiesExpanded] = useState(true);
  const [componentDeleteBusy, setComponentDeleteBusy] = useState(false);
  const [componentDeleteError, setComponentDeleteError] = useState('');
  const componentComposition = useRef(false);
  function showProperties() {
    setPropertiesExpanded(true);
    onShowSidebar?.();
  }
  const activeRef = useRef(active);
  activeRef.current = active;
  const renderingRef = useRef(rendering);
  renderingRef.current = rendering;
  const loading = rendering || (preparing && board === latestBoard && !sourcePending);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const updateActivity = useRef(() => {});
  const resumeLoading = useRef(() => {});
  const host = useRef<HTMLDivElement>(null),
    fit = useRef(() => {});
  const locateFootprint = useRef<(_: string | readonly string[]) => void>(() => {});
  const locateSolid = useRef<(_: string) => boolean | 'loading'>(() => false);
  const searchableSolids = useRef<() => Set<string>>(() => new Set());
  const searchableFootprints = useRef<() => Set<string>>(() => new Set());
  const modelFindBoard = useRef<PCB | null>(null);
  const lastBoardFrame = useRef<{ bounds: THREE.Box2; automatic: boolean } | null>(null);
  const issueComposition = useRef(false);
  function previewNavigationBlocked() {
    const element = host.current;
    return (
      !element ||
      Array.from(
        element.ownerDocument.querySelectorAll('dialog[open], [role="listbox"], [role="menu"]'),
      ).some((overlay) => !overlay.contains(element))
    );
  }
  const surface = useRef<HTMLElement>(null);
  const darkCanvas = useCanvasBrightness(surface);
  const [selection, setSelection] = useState<string[]>([]);
  useEffect(() => setComponentDeleteError(''), [selection]);
  const [boardSelected, setBoardSelected] = useState(false);
  useEffect(() => setBoardSelected(false), [board.id]);
  const [renderEnabled, setRenderEnabled] = useState(false);
  const inspectTags = visible && !readOnly && !renderEnabled;
  const routes = useAssemblyRoutes(board, inspectTags, readOnly);
  const footprintFocus = useMemo(() => {
    if (!inspectTags) return undefined;
    if (!componentFocus || !('footprintId' in componentFocus) || !componentFocus.component ||
        componentFocus.board !== board)
      return routes.footprintFocus;
    const ids = new Set(componentFocus.footprintIds ?? [componentFocus.footprintId]);
    const matches = selection.filter((id) => ids.has(id));
    if (!matches.length || routes.whole) return routes.footprintFocus;
    const colors = new Map<string, string>(
      routes.footprintFocus instanceof Map ? routes.footprintFocus : undefined,
    );
    for (const id of matches) colors.set(id, '#2785ff');
    return colors;
  }, [inspectTags, routes.footprintFocus, routes.whole, selection, componentFocus, board]);
  const transparency = useModelTransparency();
  const componentTransparency = footprintFocus?.size ? transparency : undefined;
  const selectionRef = useRef({ ids: selection, dark: darkCanvas, footprintFocus, transparency });
  selectionRef.current = { ids: selection, dark: darkCanvas, footprintFocus, transparency };
  const highlightModels = useRef(() => {});
  const selectionPointer = useRef<{
    id: number;
    x: number;
    y: number;
    moved: boolean;
    ruleTargetPicker?: ComponentRuleTargetPicker;
    labelPick: PanelLabelPick | null;
  } | null>(null);
  const ruleTargetHover = useRef<{
    clientX: number;
    clientY: number;
    buttons: number;
    modified: boolean;
  } | null>(null);
  const refreshRuleTargetCursor = useRef(() => {});
  const pressedPointers = useRef(new Set<number>());
  const placementPointer = useRef<{ clientX: number; clientY: number; altKey: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (readOnly) return;
    const release = (event: PointerEvent) => pressedPointers.current.delete(event.pointerId);
    const clear = () => pressedPointers.current.clear();
    // A disabled orbit control does not capture placement clicks. Releasing
    // outside the canvas must still unblock the next keyboard operation.
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', clear);
    };
  }, [readOnly]);
  const [status, setStatus] = useState('Loading 3D board…');
  const loadingProgress = useRef<ModelLoadingProgress>({ completed: 0, total: 0, reference: '' });
  const updateLoadingProgress = useRef<(value: ModelLoadingProgress) => void>(() => {});
  const [cadGeometryErrors, setCadGeometryErrors] = useState({ document: '', preview: '' });
  const [linkedCadPending, setLinkedCadPending] = useState(false);
  const [warnings, setWarnings] = useState<ModelCheckIssue[]>([]);
  const completedCheckBasis = useRef<{ board: PCB; schematic?: Circuit } | null>(null);
  const [retry, setRetry] = useState(0);
  // A retained scene can be stale on reveal, before its replacement effect runs.
  const sceneInputs = useMemo(
    () => ({ board, linkedCaptionBasis, previewBudget, retry, sceneImplementation }),
    [board, linkedCaptionBasis, previewBudget, retry, sceneImplementation],
  );
  const [sceneResult, setSceneResult] = useState<{
    inputs: typeof sceneInputs;
    state: 'ready' | 'failed';
  } | null>(null);
  const ready = sceneResult?.inputs === sceneInputs && sceneResult.state === 'ready';
  const failed = sceneResult?.inputs === sceneInputs && sceneResult.state === 'failed';
  const modelCheckIssues = useMemo(() => {
    const represented = modelCadFootprints(modelCad);
    const issues = warnings.filter(
      (issue) => !issue.footprintId || !represented.has(issue.footprintId),
    );
    if (failed) issues.push({ code: 'board-preview', message: status, severity: 'error' });
    for (const message of [cadGeometryErrors.document, cadGeometryErrors.preview])
      if (message) issues.push({ code: 'cad-geometry', message, severity: 'error' });
    return issues;
  }, [warnings, modelCad, failed, status, cadGeometryErrors.document, cadGeometryErrors.preview]);
  const modelErrorCount = modelCheckIssues.filter((issue) => issue.severity === 'error').length;
  const modelWarningCount = modelCheckIssues.filter((issue) => issue.severity === 'warning').length;
  const [modelsVisible, setModelsVisible] = useState(viewState?.current?.modelsVisible ?? true);
  const [explosionActive, setExplosionActive] = useState(false);
  const explodedRef = useRef<ModelExplodedView>(defaultModelExplodedView);
  const applyExploded = useRef(() => {});
  const modelsSelectable = !readOnly && selectionFilters.bodies;
  const modelsSelectableRef = useRef(modelsSelectable);
  modelsSelectableRef.current = modelsSelectable;
  const [boardDisplay, setBoardDisplay] = useState<ModelBoardDisplay>(() =>
    viewState?.current ? { ...viewState.current.boardDisplay } : defaultModelBoardDisplay(),
  );
  const [maskOverride, setMaskOverride] = useState<string>();
  const maskColor = maskOverride ?? defaultMaskColor;
  const maskColorRef = useRef(maskColor);
  maskColorRef.current = maskColor;
  const applyMaskColor = useRef(() => {});
  const [referencePlaneVisible, setReferencePlaneVisible] = useState(
    viewState?.current?.referencePlaneVisible ?? true,
  );
  const referencePlaneVisibleRef = useRef(referencePlaneVisible);
  referencePlaneVisibleRef.current = referencePlaneVisible;
  const cadColors = useMemo(
    () =>
      modelCad?.objects.length
        ? [...new Set(modelCad.objects.map(modelCadColor))].slice(0, 8)
        : Object.values(modelCadMaterialColors),
    [modelCad],
  );
  const [exporting, setExporting] = useState(false);
  const zoom = useRef((_: number | null) => {});
  const [orthographic, setOrthographic] = useState(viewState?.current?.orthographic ?? true);
  const orthographicRef = useRef(orthographic);
  orthographicRef.current = orthographic;
  const applyProjection = useRef(() => {});
  const tagProjection = useRef<TagProjection>({});
  const [renderLoading, setRenderLoading] = useState(false);
  const [renderImportStatus, setRenderImportStatus] = useState<
    '' | 'components' | 'cad' | 'component-error' | 'cad-error'
  >('');
  const [renderError, setRenderError] = useState('');
  const [renderProgress, setRenderProgress] = useState({ samples: 0, target: 0 });
  const renderEnabledRef = useRef(renderEnabled);
  renderEnabledRef.current = renderEnabled;
  const renderSettings = useModelRenderSettings() ?? defaultRenderSettings;
  const renderSettingsRef = useRef(renderSettings);
  const applyRenderMode = useRef(() => {});
  const annotationDisabled =
    !ready || failed || !schematic || !annotationProps || annotationProps.disabled;
  function setAnnotating(next: boolean) {
    if (visible && active && !readOnly) canvasModes?.setAnnotating(next);
  }
  const [annotationsOpened, setAnnotationsOpened] = useState(false);
  const [annotationView, setAnnotationView] = useState<ObjectAnnotationView>({
    basis: '0:0:0',
    ratio: 1,
    elements: [],
  });
  const updateAnnotationView = useRef(() => {});
  const orbitAnnotation = useRef((_dx: number, _dy: number) => {});
  const zoomAnnotation = useRef((_event: WheelEvent) => {});
  const pickAnnotation = useRef<(point: { x: number; y: number }) => string | null>(() => null);
  const captureAnnotation = useRef<typeof captureAnnotationImage>(async () => {
    throw new Error('The 3D preview is not ready.');
  });
  const [exportStatus, setExportStatus] = useState('');
  const displayRef = useRef(boardDisplay);
  displayRef.current = boardDisplay;
  const redraw = useRef(() => {});
  const applyDisplay = useRef(() => {});
  const exportPNG = useRef<((check: () => void) => Promise<string | null>) | null>(null);
  const saveImage = useDrawingImageExport(
    readOnly ? undefined : capabilityHost,
    'Assembly',
    revision,
    active && visible && ready && !failed && !sourcePending,
    setExporting,
    async (check) => {
      if (!exportPNG.current) throw new Error('The 3D preview is not ready.');
      setExportStatus('');
      return exportPNG.current(check);
    },
  );
  const modelsVisibleRef = useRef(modelsVisible);
  modelsVisibleRef.current = modelsVisible;
  const models = useRef(new THREE.Group());
  const orient = useRef((_: ModelView) => {});
  const focusFeature = useRef<(preferHighlight?: boolean) => void>(() => {});
  const alignSketchView = useRef<(_view: SketchView) => void>(() => {});
  const leaveSketchView = useRef(() => {});
  const onAlignSketchView = useCallback(
    (view: SketchView) => alignSketchView.current(view),
    [],
  );
  const onLeaveSketchView = useCallback(() => leaveSketchView.current(), []);
  const [cadVisible, setCadVisible] = useState(viewState?.current?.cadVisible ?? true);
  const [measurement] = useState(createCanvasMeasurement);
  const [sketchProjection] = useState(createSketchProjection);
  const [referenceOverrides, setSketchReferences] = useState<typeof defaultSketchReferences | null>(
    null,
  );
  const sketchReferences = useMemo(
    () =>
      referenceOverrides ?? {
        ...defaultSketchReferences,
        board: Object.values(boardDisplay).some(Boolean),
        components: modelsVisible,
        solids: cadVisible,
      },
    [referenceOverrides, boardDisplay, modelsVisible, cadVisible],
  );
  const sketchReferenceRef = useRef(sketchReferences);
  sketchReferenceRef.current = sketchReferences;
  const [measuring, setMeasuring] = useState(false);
  const measuringRef = useRef(measuring);
  measuringRef.current = measuring;
  const measurementPointer = useRef<{ x: number; y: number; snap: boolean } | null>(null);
  const measurePoint = useRef<
    (_: { x: number; y: number }, snap?: boolean) => MeasurementPoint | null
  >(() => null);
  const projectMeasurement = useRef<(_: MeasurementPoint) => { x: number; y: number } | null>(
    () => null,
  );
  const redrawMeasurement = useRef(() => {});
  const measurementScale = useRef<() => number>(() => 1);
  const updateScale = useRef(() => {});
  const readScale = useRef<
    () => { spacing: number; axes: ReturnType<typeof modelScaleAxes> } | undefined
  >(() => undefined);
  const closeMeasurement = useCallback(() => {
    measurement.clear();
    measurementPointer.current = null;
    setMeasuring(false);
    if (activeRef.current) host.current?.focus({ preventScroll: true });
  }, [measurement]);
  useEffect(() => {
    measurement.clear();
    if (!active) setMeasuring(false);
  }, [
    active,
    board,
    modelCad,
    boardDisplay,
    referencePlaneVisible,
    modelsVisible,
    cadVisible,
    measurement,
  ]);
  const cadSelectable = !readOnly && modelCadSelectionModeAvailable('auto', selectionFilters);
  const installedEdges = useRef<(body: ModelCadObject) => readonly ModelCadDisplayEdge[]>(() => []);
  const installedFaces = useRef<(body: ModelCadObject) => readonly ModelCadSurface[]>(() => []);
  const [shapeVersion, setShapeVersion] = useState(0);
  const playbackBodies = useRef<THREE.Group | null>(null);
  const playbackSelection = useRef<string[] | null>(null);
  // Only the read-only preview moves display meshes. Keep the document,
  // prepared geometry and editor scene independent of the playback clock.
  useLayoutEffect(() => {
    if (!readOnly || !active || !ready || !cadMotion || !modelCad || !playbackBodies.current || !host.current) return;
    const previous = new Map(cadMotion.from.objects.map(({id, position}) => [id, position]));
    const current = new Map(modelCad.objects.map(({id, position}) => [id, position]));
    const moving = playbackBodies.current.children.flatMap((mesh) => {
      const { modelCadId } = mesh.userData;
      const a = previous.get(modelCadId), b = current.get(modelCadId);
      if (!a || !b || (a.x === b.x && a.y === b.y && a.z === b.z)) return [];
      return [{mesh, origin: new THREE.Vector3(a.x, -a.y, a.z), target: new THREE.Vector3(b.x, -b.y, b.z)}];
    });
    if (!moving.length) return;
    const selection = moving.map(({ mesh }) => mesh.userData.modelCadId as string);
    const stop = cadMotion.attach((t, selected) => {
      for (const {mesh, origin, target} of moving) mesh.position.lerpVectors(origin, target, t);
      if (selected !== Boolean(playbackSelection.current)) {
        playbackSelection.current = selected ? selection : null;
        paintCad.current();
      }
      clippingBoundsDirty.current = true;
      redraw.current();
    });
    return () => {
      stop();
      playbackSelection.current = null;
      paintCad.current();
      for (const {mesh, target} of moving) mesh.position.copy(target);
      clippingBoundsDirty.current = true;
      redraw.current();
    };
  }, [readOnly, active, ready, cadMotion, modelCad, shapeVersion, sceneInputs]);
  const inspectionEdges = useCallback((body: ModelCadObject) => installedEdges.current(body),[shapeVersion]);
  const inspectionFaces = useCallback((body: ModelCadObject) => installedFaces.current(body),[shapeVersion]);
  const cad = useModelCadTools({
    board: latestBoard,
    schematic: latestSchematic,
    modelCad: latestModelCad,
    inspectionEdges,
    inspectionFaces,
    solidsVisible: cadVisible,
    selectionFilters,
    host: readOnly ? undefined : capabilityHost,
    revision,
    active: active && !readOnly,
    disabled: sourcePending || !ready || failed,
    annotating: !!canvasModes?.annotating && !readOnly && !annotationDisabled,
    undoDepth,
    redoDepth,
    revertAction,
    sidebarVisible,
    onShowSidebar: showProperties,
    onLocateSolid: (id) => locateSolid.current(id) === true,
    onRequestSave,
    onReturnCanvasFocus: () => {
      if (activeRef.current && !hasOpenOverlay()) host.current?.focus({ preventScroll: true });
    },
    onInteraction: (selectedId) => {
      setAnnotating(false);
      setMeasuring(false);
      if (selectedId) {
        setSelection([]);
        setBoardSelected(false);
      }
    },
    onCameraInteraction: () => {
      setAnnotating(false);
      setMeasuring(false);
    },
    onAlignSketchView,
    onLeaveSketchView,
    onIsometricPreview: () => orient.current('isometric'),
    onFitFeature: () => focusFeature.current(),
    measuring,
    onMeasure: toggleMeasurement,
    viewOnly: readOnly || explosionActive,
  });
  const { annotating } = cad;
  useLayoutEffect(() => {
    if (cad.labelPick && active && !hasOpenOverlay()) host.current?.focus({ preventScroll: true });
  }, [cad.labelPick, active]);
  const featureWorkspace = cad.featureActive;
  useLayoutEffect(() => {
    if (!featureWorkspace) setSketchReferences(null);
  }, [featureWorkspace]);
  useLayoutEffect(() => {
    redraw.current();
  }, [sketchReferences]);
  const annotatingRef = useRef(annotating);
  annotatingRef.current = annotating;
  useEffect(() => {
    if (annotating) setAnnotationsOpened(true);
  }, [annotating]);
  const editingDraftBlocked = Boolean(cad.tool) || cad.selectionBlocked;
  useLayoutEffect(() => {
    onEditingDraftChange?.(editingDraftBlocked);
  }, [editingDraftBlocked, onEditingDraftChange]);
  useLayoutEffect(() => () => onEditingDraftChange?.(false), [onEditingDraftChange]);
  function toggleMeasurement(): void {
    if (readOnly || !ready || failed || cad.selectionBlocked || cad.tool) return;
    if (measuring) closeMeasurement();
    else {
      cad.clear();
      setAnnotating(false);
      measurement.clear();
      setMeasuring(true);
      host.current?.focus({ preventScroll: true });
    }
  }
  const cadRef = useRef(cad);
  cadRef.current = cad;
  useEffect(() => {
    if (cad.tool || cad.preview || cad.selectionBlocked) setRenderEnabled(false);
  }, [cad.tool, cad.preview, cad.selectionBlocked]);
  useEffect(() => {
    if (!readOnly) return;
    setSelection([]);
    setBoardSelected(false);
    setAnnotationsOpened(false);
    setMeasuring(false);
    selectionPointer.current = null;
    pressedPointers.current.clear();
    placementPointer.current = null;
  }, [readOnly]);
  useEffect(() => {
    if (cad.tool || cad.pan || annotating) setMeasuring(false);
    if (!measuring) measurement.clear();
    updateActivity.current();
  }, [measuring, cad.tool, cad.pan, annotating, measurement]);
  const sketchNormalAxis =
    cad.sketch?.plane === 'XY' ? 'z' : cad.sketch?.plane === 'XZ' ? 'y' : 'x';
  const sketchPlanePosition = cad.sketch
    ? `${cad.sketch.plane} plane · ${sketchNormalAxis.toUpperCase()} = ${cad.sketch.origin[sketchNormalAxis]} mm`
    : 'Set sketch plane position';
  const mode = cad.ruler.mode
    ? 'Measure sketch'
    : measuring
      ? 'Measure distance'
      : annotating
        ? 'Annotation mode'
        : cad.pan
          ? 'Pan'
          : cad.tool
            ? {
                box: 'Place box',
                cylinder: 'Place cylinder',
                sphere: 'Place sphere',
                cone: 'Place cone',
                machine:
                  cad.sketchPhase === 'sketch'
                    ? 'Sketch feature'
                    : cad.sketchPhase === 'profile'
                      ? 'Feature profile'
                      : cad.sketchPhase === 'extrude'
                        ? 'Extrude feature'
                        : 'Sketch features',
                move: 'Move selection',
                sketch:
                  cad.sketchPhase === 'plane'
                    ? sketchPlanePosition
                    : cad.sketchPhase === 'profile'
                      ? 'Sketch profile'
                      : cad.sketchPhase === 'extrude'
                        ? 'Extrude sketch'
                        : 'Draw sketch',
                edges: 'Treat edges',
                boolean: 'Boolean operation',
              }[cad.tool]
            : 'Interaction mode';
  useLayoutEffect(() => {
    if (active && !readOnly) onModeChange?.(mode);
  }, [active, readOnly, mode, onModeChange]);
  useLayoutEffect(() => {
    if (readOnly) return;
    onSketchPointerChange?.(
      active && cad.sketchPhase === 'sketch' && cad.sketch
        ? {
            plane: cad.sketch.plane,
            cursor: cad.ruler.overlay ? cad.ruler.overlay.cursor : cad.sketch.cursor,
          }
        : null,
    );
  }, [
    active,
    readOnly,
    cad.sketchPhase,
    cad.sketch?.plane,
    cad.sketch?.cursor,
    cad.ruler.mode,
    cad.ruler.overlay?.cursor,
    onSketchPointerChange,
  ]);
  useEffect(
    () => () => {
      if (!readOnly) onSketchPointerChange?.(null);
    },
    [readOnly, onSketchPointerChange],
  );
  const cadState = useRef({
    modelCad,
    preview: cad.preview,
    sketch: cad.sketch,
    previewReplacedIds: cad.previewReplacedIds,
    edgeSelection: cad.edgeSelection,
    selected: cad.selected,
    selection: cad.selection,
    selectedBodyIds: cad.selectedBodyIds,
    selectionFilters,
    booleanActive: cad.tool === 'boolean',
    darkCanvas,
    cadVisible,
    cadSelectable,
  });
  cadState.current = {
    modelCad,
    preview: cad.preview,
    sketch: cad.sketch,
    previewReplacedIds: cad.previewReplacedIds,
    edgeSelection: cad.edgeSelection,
    selected: cad.selected,
    selection: cad.selection,
    selectedBodyIds: cad.selectedBodyIds,
    selectionFilters,
    booleanActive: cad.tool === 'boolean',
    darkCanvas,
    cadVisible,
    cadSelectable,
  };
  const annotationSelection = useRef<string[]>([]);
  const selectAnnotation = useCallback((ids: string[]) => {
    // Orbit updates the projected annotation bounds each frame. Clearing an
    // already empty highlight must not invalidate the physical scene.
    if (!ids.length && !annotationSelection.current.length) {
      setSelection((current) => (current.length ? [] : current));
      return;
    }
    annotationSelection.current = ids;
    setSelection(
      ids.filter((id) => !cadState.current.modelCad?.objects.some((body) => body.id === id)),
    );
    redraw.current();
  }, []);
  function changeModelFilters(next: ModelCadSelectionFilters) {
    if (cad.selectionBlocked) return;
    if (
      !measuring &&
      !cad.pan &&
      !cad.tool &&
      next.bodies === selectionFilters.bodies &&
      next.faces === selectionFilters.faces &&
      next.edges === selectionFilters.edges
    )
      return;
    selectionPointer.current = null;
    pressedPointers.current.clear();
    placementPointer.current = null;
    if (!cad.applySelectionFilters(next)) return;
    if (measuring) closeMeasurement();
    if (!next.bodies) {
      setBoardSelected(false);
      setSelection([]);
    }
    setSelectionFilters(next);
  }
  const updateCad = useRef(() => {}),
    updateCadPreview = useRef(() => {}),
    updateCadSketch = useRef(() => {}),
    updateCadEdges = useRef(() => {}),
    retryCadGeometry = useRef(() => {}),
    paintCad = useRef(() => {});
  const pickCad = useRef<(_: { x: number; y: number }) => CadHit | null>(() => null);
  const hoverCadEntity = useRef<(_: { x: number; y: number; altKey: boolean } | null) => void>(
    () => {},
  );
  const pickCadEdge = useRef<(
    _: { x: number; y: number }, objectId?: string, onHit?: (pixels: number, depth: number) => void
  ) => string | null>(
    () => null,
  );
  const pickUnselectedCadEdge = useRef<
    (_: { x: number; y: number }) => { id: string; edgeId: string } | null
  >(() => null);
  // Re-entering Assembly or showing CAD again explicitly retries a failed load.
  // Never poll a broken model or rebuild a healthy scene on every tab switch.
  const previouslyActive = useRef(active && visible);
  const previouslyShowingCad = useRef(active && visible && cadVisible);
  useLayoutEffect(() => {
    const showing = active && visible;
    const entering = showing && !previouslyActive.current;
    const showingCad = showing && cadVisible;
    const revealing = showingCad && !previouslyShowingCad.current;
    previouslyActive.current = showing;
    previouslyShowingCad.current = showingCad;
    if (entering && (failed || renderImportStatus === 'component-error')) {
      setRetry((current) => current + 1);
      return;
    }
    if (rendering && visible && (ready || failed)) onSceneSettled?.();
    if (revealing && (cadGeometryErrors.document || cadGeometryErrors.preview)) {
      retryCadGeometry.current();
    }
  }, [
    active,
    rendering,
    visible,
    cadVisible,
    ready,
    failed,
    renderImportStatus,
    cadGeometryErrors,
    onSceneSettled,
  ]);
  const clippingBoundsDirty = useRef(true);
  function changeExplosion(next: ModelExplodedView) {
    // Keep continuous slider changes local to the controls and the scene.
    // Only crossing zero changes the editor tools and the pin overlay.
    const wasExploded = explodedRef.current.distance > 0;
    const isExploded = next.distance > 0;
    if (isExploded !== wasExploded) setExplosionActive(isExploded);
    explodedRef.current = next;
    measurement.clear();
    applyExploded.current();
  }
  const pickInteraction = useRef<(_: { x: number; y: number }) => ModelPickResult>(() => ({
    cad: null,
    footprint: null,
    board: false,
  }));
  // Hover and click resolve the current filters. Alt prefers faces to solids.
  function pickCadEntity(point: { x: number; y: number }, alternate: boolean, nearMiss: boolean) {
    const state = cadState.current;
    const filters = state.selectionFilters;
    const target = state.edgeSelection?.object;
    const treating = cadRef.current.tool === 'edges';
    const picked = pickInteraction.current(point);
    const hit = picked.cad;
    let geometry: ModelCadSelection | null = null;
    let body = target;
    let edgeId = target && pickCadEdge.current(point);
    if (!edgeId && !(target && treating)) {
      // In an opening the cursor ray may hit a different solid behind the rim.
      // Test visibility at the edge itself, on either side of the silhouette.
      const edgesOnly = !filters.bodies && !filters.faces;
      const direct = hit && hit.id !== target?.id ? pickCadEdge.current(point, hit.id) : null;
      const nearby = !direct && filters.edges &&
        (edgesOnly || (!hit && nearMiss && !picked.footprint))
        ? pickUnselectedCadEdge.current(point) : null;
      const id = nearby?.id ?? hit?.id;
      body = id ? state.modelCad?.objects.find((item) => item.id === id) : undefined;
      edgeId = nearby?.edgeId ?? direct;
    }
    if (body && edgeId) {
      geometry = { kind: 'edge', objectId: body.id, edgeId };
    } else if (body && hit && !treating) {
      if (filters.faces && (alternate || !filters.bodies)) {
        const surface = hit.surface;
        const face = surface && modelCadUsesResultTopology(body)
          ? installedFaces.current(body).find(f=>f.meshIndex===surface.meshIndex && f.first<=surface.triangle && f.last>=surface.triangle)
          : modelCadFaceAtPoint(body, hit.local, hit.normal);
        if (face) geometry = { kind: 'face', objectId: hit.id, faceId: face.id };
      }
      if (!geometry && filters.bodies) geometry = { kind: 'body', objectId: hit.id };
    }
    return { picked, body, geometry };
  }
  const cadPoint = useRef<(_: { x: number; y: number; altKey?: boolean }) => SketchPointer | null>(
    () => null,
  );
  useEffect(() => {
    if (!loading) return;
    clippingBoundsDirty.current = true;
    updateCad.current();
  }, [modelCad, cadVisible, loading]);
  useEffect(() => {
    clippingBoundsDirty.current = true;
    updateCadPreview.current();
  }, [cad.preview]);
  // The SVG crosshair, polyline cursor and machining profiles can move
  // without rebuilding the workplane or redrawing the whole PCB.
  const section = cad.sketch;
  useEffect(() => {
    updateCadSketch.current();
  }, [
    section?.phase,
    section?.plane,
    section?.origin,
    section?.placement,
    section?.shape,
    section?.points,
    section?.closed,
    section?.contours,
    section?.selectedContour,
    section?.selectedCorners,
    section?.guides,
    darkCanvas,
    grid,
    gridSpacing,
  ]);
  const sketchAccent = useRef<string>(openpeGreen.outline);
  const hasSketchSelection =
    !!cad.sketch?.guides?.length ||
    (cad.sketch?.phase === 'sketch' && cad.sketch.selectedContour !== undefined);
  useLayoutEffect(() => {
    if (!active || !hasSketchSelection) return;
    const root = document.documentElement;
    const updateAccent = () => {
      const accent = getComputedStyle(root).getPropertyValue('--profile-accent').trim();
      if (accent === sketchAccent.current) return;
      sketchAccent.current = accent;
      updateCadSketch.current();
    };
    updateAccent();
    const observer = new MutationObserver(updateAccent);
    observer.observe(root, { attributes: true, attributeFilter: ['style', 'data-theme'] });
    return () => observer.disconnect();
  }, [active, hasSketchSelection]);
  useEffect(() => {
    updateCadEdges.current();
  }, [cad.edgeSelection?.object, cad.edgeSelection?.ids, cad.selection, cadVisible, darkCanvas]);
  useLayoutEffect(() => {
    paintCad.current();
  }, [cad.selected, cad.selection, darkCanvas]);
  useEffect(() => {
    updateActivity.current();
    if (cad.tool && active) {
      if (!cad.profileWorkspace) setCadVisible(true);
      if (cad.tool !== 'edges' || !document.activeElement?.closest('[data-cad-strip="edges"]'))
        host.current?.focus({ preventScroll: true });
    }
  }, [cad.tool, cad.sketchPhase, cad.pan, active, cad.profileWorkspace]);
  useLayoutEffect(() => {
    if (!active && featureWorkspace) {
      const { ruler, sketchInput } = cadRef.current;
      (ruler.mode ? ruler : sketchInput.current)?.cancelPointer();
      if (ruler.mode) ruler.move(null);
    }
    for (const pointer of pressedPointers.current)
      if (host.current?.hasPointerCapture(pointer)) host.current.releasePointerCapture(pointer);
    pressedPointers.current.clear();
    selectionPointer.current = null;
    placementPointer.current = null;
  }, [active, cad.sketchPhase, featureWorkspace]);
  useLayoutEffect(() => {
    highlightModels.current();
  }, [
    selection,
    darkCanvas,
    footprintFocus,
    componentTransparency?.highlighted,
    componentTransparency?.other,
  ]);
  useEffect(() => {
    selectionPointer.current = null;
    pressedPointers.current.clear();
    placementPointer.current = null;
    if (!modelsSelectable || !modelsVisible) setSelection([]);
  }, [active, annotating, modelsSelectable, modelsVisible, cadSelectable, cadVisible]);
  useEffect(() => {
    setSelection([]);
  }, [board]);
  useLayoutEffect(() => {
    updateActivity.current();
    if (loading) resumeLoading.current();
  }, [active, rendering, loading]);
  useEffect(() => {
    clippingBoundsDirty.current = true;
    models.current.visible = modelsVisible;
    highlightModels.current();
  }, [modelsVisible]);
  useEffect(() => {
    applyDisplay.current();
    if (!Object.values(boardDisplay).some(Boolean)) setBoardSelected(false);
  }, [boardDisplay, referencePlaneVisible]);
  useLayoutEffect(() => {
    applyMaskColor.current();
  }, [maskColor]);
  useEffect(() => {
    applyProjection.current();
  }, [orthographic]);
  useEffect(() => {
    applyRenderMode.current();
  }, [renderEnabled, rendering]);
  useLayoutEffect(() => {
    if (renderSettingsRef.current === renderSettings) return;
    renderSettingsRef.current = renderSettings;
    if (renderEnabledRef.current) applyRenderMode.current();
  }, [renderSettings]);
  useEffect(() => {
    updateActivity.current();
    if (annotating) updateAnnotationView.current();
  }, [annotating]);
  useLayoutEffect(() => {
    updateAnnotationView.current();
  }, [modelsSelectable]);
  useEffect(() => {
    const control = new AbortController(),
      group = new THREE.Group();
    let renderer: ModelGPUViewport | undefined,
      orbit: OrbitControls | undefined,
      observer: ResizeObserver | undefined;
    let gpuFailure: unknown;
    let rendererDisposed = false;
    const viewportSession = createModelViewportSession(control.signal, (reason) => {
      if (control.signal.aborted || rendererDisposed || gpuFailure) return;
      gpuFailure = reason;
      redraw.current();
    });
    let studio: ReturnType<typeof createModelStudioRenderer> | undefined;
    let studioSettings = renderSettingsRef.current;
    let studioPreparing = false;
    let studioComplete = false;
    let renderEpoch = 0;
    let componentsSettled = false;
    let componentImportFailed = false;
    let represented = modelCadFootprints(modelCad);
    let refreshPackages = () => {};
    let cadImportError = '';
    let updatingCad = false;
    let modelImportUpdate = false;
    let syncRenderImports = () => {};
    // Publishing the meshes an export is already waiting for is not a camera
    // or document edit. Other redraws still cancel an in-flight export.
    const publishModelImport = (update: () => void) => {
      const previous = modelImportUpdate;
      modelImportUpdate = true;
      try {
        update();
      } finally {
        modelImportUpdate = previous;
      }
    };
    const disposeRenderer = () => {
      if (!renderer || rendererDisposed) return;
      rendererDisposed = true;
      studio?.dispose();
      studio = undefined;
      renderer.dispose();
    };
    const previewFailed = (error: unknown) => {
      if (control.signal.aborted) return;
      disposeRenderer();
      control.abort();
      observer?.disconnect();
      if (orbit) orbit.enabled = false;
      setStatus(error instanceof Error ? error.message : String(error));
      setSceneResult({ inputs: sceneInputs, state: 'failed' });
      setRenderLoading(false);
      setRenderImportStatus('');
      if (host.current) {
        const { dataset } = host.current;
        dataset.modelImport = 'error';
        delete dataset.viewportBackend;
        delete dataset.presentationBackend;
        delete dataset.renderBackend;
        delete dataset.renderPreviewBackend;
        delete dataset.renderSamples;
        delete dataset.renderMode;
      }
    };
    const cache = new Map<string, Promise<THREE.Group>>();
    const templates = new Set<THREE.Group>();
    let vertexCount = 0;
    let frame = 0;
    let saveView = () => {};
    let restoreSketchCamera = () => {};
    const textures: THREE.Texture[] = [];
    const boardGroups = createModelBoardDisplayGroups(group, displayRef.current);
    const components = new THREE.Group();
    orderAssembly(components);
    const selectionPaint = createModelSelection(components);
    models.current = components;
    components.visible = modelsVisibleRef.current;
    group.add(components);
    const cadGroup = new THREE.Group(),
      previewGroup = new THREE.Group(),
      sketchGroup = new THREE.Group(),
      edgeGroup = new THREE.Group(),
      faceGroup = new THREE.Group(),
      operandGhostGroup = new THREE.Group();
    group.add(cadGroup, previewGroup, sketchGroup, edgeGroup, faceGroup, operandGhostGroup);
    if (readOnly) playbackBodies.current = cadGroup;
    for (const transient of [previewGroup, sketchGroup, edgeGroup, faceGroup, operandGhostGroup])
      transient.userData.modelMeasurementExcluded = true;
    const operandGhosts = createModelCadOperandGhosts(operandGhostGroup);
    const acrylicRims = createModelCadAcrylicRims(cadGroup, previewGroup);
    const groundGroup = new THREE.Group();
    const groundScene = createModelGroundScene(groundGroup);
    orderAssembly(cadGroup);
    orderAssembly(previewGroup);
    const bounds = pcbBounds(board);
    const explodedScene = createModelExplodedView(board, components, boardGroups);
    const sketchScene = createModelCadSketchScene(
      sketchGroup,
      Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY),
    );
    updateCadSketch.current = () => {
      sketchScene.update(
        cadState.current.sketch,
        cadState.current.darkCanvas,
        gridOptions.current,
        sketchAccent.current,
      );
      redraw.current();
    };
    const highlight = (body: ModelCadObject, ids: readonly string[], color = 0x66b3ff) =>
      createModelCadEdgeHighlight(
        body,
        ids,
        color,
        Math.min(body.size.x, body.size.y, body.size.z) / 8,
        ids.some(id => id.startsWith('result:')) ? installedEdges.current(body) : undefined,
      );
    let hoverTimer: number | undefined;
    let hoverOverlay: THREE.Group | undefined;
    hoverCadEntity.current = (point) => {
      window.clearTimeout(hoverTimer);
      if (hoverOverlay) {
        edgeGroup.remove(hoverOverlay);
        disposeModelCadEdgeHighlight(hoverOverlay);
        hoverOverlay = undefined;
        redraw.current();
      }
      if (!point) return;
      // Avoid rebuilding analytic pick proxies on every mouse move or scanning
      // the entire solids list on a miss. Clicks always resolve their own hit.
      hoverTimer = window.setTimeout(() => {
        if (!activeRef.current || hasOpenOverlay()) return;
        const { body, geometry } = pickCadEntity(point, point.altKey, false);
        if (!body || !geometry || geometry.kind === 'body') return;
        const key = modelCadSelectionKey(geometry);
        if (cadState.current.selection.some((item) => modelCadSelectionKey(item) === key)) return;
        hoverOverlay =
          geometry.kind === 'face'
            ? createModelCadFaceHighlight(body, [geometry.faceId], 0xffae38, installedFaces.current(body))
            : highlight(body, [geometry.edgeId], 0xffae38);
        edgeGroup.add(hoverOverlay);
        redraw.current();
      }, 55);
    };
    updateCadEdges.current = () => {
      hoverCadEntity.current(null);
      disposeModelCadEdgeHighlight(edgeGroup);
      disposeModelCadFaceHighlight(faceGroup);
      const selection = cadState.current.edgeSelection;
      edgeGroup.visible = cadState.current.cadVisible;
      faceGroup.visible = cadState.current.cadVisible;
      if (selection) {
        const selected = new Set(selection.ids);
        const catalog = modelCadUsesResultTopology(selection.object) ? installedEdges.current(selection.object) : modelCadSelectableEdges(selection.object);
        const available = selection.faceSelection ? [] : catalog
          .filter((edge) => !selected.has(edge.id))
          .map((edge) => edge.id);
        const displayed = selection.object;
        const outline = createModelCadEdgeHighlight(
          displayed,
          available,
          cadState.current.darkCanvas ? modelEdgeColors.dark : modelEdgeColors.light,
          0, catalog,
        );
        edgeGroup.add(outline, highlight(displayed, selection.ids));
      }
      for (const body of cadState.current.modelCad?.objects ?? []) {
        const faces = cadState.current.selection.flatMap((item) =>
          item.kind === 'face' && item.objectId === body.id ? [item.faceId] : [],
        );
        if (faces.length && !selection?.faceSelection)
          faceGroup.add(createModelCadFaceHighlight(body, faces, undefined, installedFaces.current(body)));
        const edges = cadState.current.selection.flatMap((item) =>
          item.kind === 'edge' && item.objectId === body.id
            ? [item.edgeId]
            : [],
        );
        if (edges.length && body.id !== selection?.object.id) edgeGroup.add(highlight(body, edges));
      }
      redraw.current();
    };
    const cadPaint = createModelSelection(cadGroup, 'modelCadId');
    const updatePreviewVisibility = () => {
      clippingBoundsDirty.current = true;
      const replacing =
        cadState.current.preview && hasModelCadPreview(previewGroup)
          ? new Set(cadState.current.previewReplacedIds)
          : new Set<string>();
      for (const object of cadGroup.children)
        object.visible = !replacing.has(object.userData.modelCadId as string);
      acrylicRims.sync();
      operandGhosts.update(
        cadGroup,
        cadState.current.booleanActive ? [...replacing] : [],
        cadState.current.darkCanvas,
      );
    };
    setCadGeometryErrors({ document: '', preview: '' });
    const syncLinkedCad = () => {
      const objects = cadState.current.modelCad?.objects;
      setLinkedCadPending(
        !cadImportError &&
          cadGroup.children.some(
            (mesh) =>
              mesh.userData.modelCadPending &&
              objects?.some((body) => body.footprintId && body.id === mesh.userData.modelCadId),
          ),
      );
    };
    const cadScene = createModelCadScene(cadGroup, () => cadPaint.dispose(), false, {
      active: () => loadingRef.current,
      onChange: () =>
        publishModelImport(() => {
          setShapeVersion(version=>version+1);
          measurement.clear();
          explodedScene.apply(explodedRef.current);
          orderAssembly(cadGroup);
          updatePreviewVisibility();
          syncLinkedCad();
          syncRenderImports();
          paintCad.current();
          if (host.current) host.current.dataset.cadObjects = String(cadGroup.children.length);
          updateAnnotationView.current();
          redraw.current();
          host.current?.dispatchEvent(new Event(modelFindChangedEvent));
        }),
      onError: (message) => {
        cadImportError = message;
        syncLinkedCad();
        setCadGeometryErrors((previous) => ({ ...previous, document: message }));
        syncRenderImports();
      },
    });
    installedEdges.current = cadScene.edges;
    installedFaces.current = cadScene.faces;
    const previewScene = createModelCadScene(previewGroup, () => {}, true, {
      active: () => activeRef.current,
      onChange: () => {
        orderAssembly(previewGroup);
        updatePreviewVisibility();
        redraw.current();
      },
      onError: (message) => setCadGeometryErrors((previous) => ({ ...previous, preview: message })),
    });
    retryCadGeometry.current = () => {
      setCadGeometryErrors({ document: '', preview: '' });
      cadScene.retry();
      previewScene.retry();
      syncLinkedCad();
      syncRenderImports();
    };
    paintCad.current = () => {
      cadPaint.update(new Set(playbackSelection.current ?? cadState.current.selectedBodyIds), cadState.current.darkCanvas);
      redraw.current();
    };
    updateCad.current = () => {
      const links = modelCadFootprints(cadState.current.modelCad);
      if (links.size !== represented.size || [...links].some((id) => !represented.has(id))) {
        represented = links;
        refreshPackages();
      }
      updatingCad = true;
      try {
        cadScene.update(cadState.current.modelCad?.objects ?? []);
      } finally {
        updatingCad = false;
      }
      syncLinkedCad();
      syncRenderImports();
      explodedScene.apply(explodedRef.current);
      orderAssembly(cadGroup);
      cadGroup.visible = cadState.current.cadVisible;
      if (host.current) host.current.dataset.cadObjects = String(cadGroup.children.length);
      paintCad.current();
      updatePreviewVisibility();
      updateAnnotationView.current();
    };
    updateCadPreview.current = () => {
      previewScene.update(
        activeRef.current && cadState.current.preview ? [cadState.current.preview] : [],
      );
      orderAssembly(previewGroup);
      updatePreviewVisibility();
      redraw.current();
    };
    updateCad.current();
    updateCadPreview.current();
    updateCadSketch.current();
    updateCadEdges.current();
    setStatus('Loading 3D board…');
    setWarnings([]);
    completedCheckBasis.current = null;
    setSceneResult(null);
    // The host survives a board replacement. Invalidate the previous frame
    // before yielding, including while the new renderer links its shaders.
    if (host.current) {
      const { dataset } = host.current;
      dataset.modelImport = 'components';
      delete dataset.modelInstances;
      delete dataset.modelsVisible;
      delete dataset.boardDisplay;
      delete dataset.viewportBackend;
      delete dataset.presentationBackend;
      delete dataset.renderPreviewBackend;
      delete dataset.renderMode;
      delete dataset.renderBackend;
      delete dataset.renderSamples;
    }
    loadingProgress.current = { completed: 0, total: board.footprints.length, reference: '' };
    updateLoadingProgress.current(loadingProgress.current);
    setRenderProgress((previous) => ({ ...previous, samples: 0 }));
    setRenderLoading(renderEnabledRef.current);
    setRenderImportStatus(renderEnabledRef.current ? 'components' : '');
    const waitForActive = async (needsView = false) => {
      const allowed = () => (needsView ? renderingRef.current : loadingRef.current);
      if (allowed() || control.signal.aborted) return;
      await new Promise<void>((resolve) => {
        const resume = () => {
          if (!allowed() && !control.signal.aborted) return;
          control.signal.removeEventListener('abort', resume);
          resumeLoading.current = () => {};
          resolve();
        };
        resumeLoading.current = resume;
        control.signal.addEventListener('abort', resume, { once: true });
      });
    };
    const yieldBuild = async () => {
      // A task boundary lets input and loading paint run between independent
      // clipping/triangulation stages, including cached model placements.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await waitForActive();
      if (control.signal.aborted) throw new Error('Preview cancelled.');
    };
    const details = new Map<string, Promise<PreviewFootprint>>();
    const readFootprint = (id: string) => {
      if (!details.has(id)) details.set(id, previewFootprint(id, control.signal));
      return details.get(id)!;
    };
    void (async () => {
      if (!loadingRef.current || renderingRef.current) await yieldBuild();
      const readSurfaces = async () => {
        const initial = takeOpeningBoard?.();
        if (initial) {
          const prepared = await initial(
            board, schematicRef.current, previewBudget.surfaceVertices, control.signal,
          );
          if (prepared) return prepared;
          await yieldBuild();
        }
        return prepareBoardSurfaces(
          {
            board,
            silkGraphics: pcbSilkscreen(board, schematicRef.current),
            surfaceVertices: previewBudget.surfaceVertices,
          },
          control.signal,
          waitForActive,
          yieldBuild,
        );
      };
      const [viewport, surfaces] = await Promise.all([
        viewportSession.open(undefined, takeOpeningViewport?.()).catch((error) => {
          throw new Error(modelViewportError(error));
        }),
        readSurfaces(),
      ]);
      renderer = viewport;
      await yieldBuild();
      if (!host.current) throw new Error('Assembly viewport is unavailable.');
      const { issues, frame: outline } = surfaces;
      const boardFrame = new THREE.Box2(
        new THREE.Vector2(outline.minX, outline.minY),
        new THREE.Vector2(outline.maxX, outline.maxY),
      );
      const boardCenter = boardFrame.isEmpty()
        ? new THREE.Vector2()
        : boardFrame.getCenter(new THREE.Vector2());
      const groundBounds = boardFrame.isEmpty()
        ? new THREE.Box3()
        : new THREE.Box3(
            new THREE.Vector3(boardFrame.min.x, -boardFrame.max.y, 0),
            new THREE.Vector3(boardFrame.max.x, -boardFrame.min.y, 0),
          );
      attachBoardSurfaces(surfaces, boardGroups, textures, host.current);
      // Include the backing behind each exploded mask, leaving its adjustable
      // coating alone. All of these surfaces stay mounted during explosion.
      const netContext = [
        boardGroups.substrate,
        boardGroups.copper,
        boardGroups.silkscreen,
        ...boardGroups.mask.children,
      ];
      const estimates = new Map<string, THREE.Mesh>();
      const detailed = new Set<string>();
      clippingBoundsDirty.current = true;
      const addEstimate = (footprint: PCB['footprints'][number]) => {
        if (represented.has(footprint.id) || !footprint.pads.some(padHasElectricalPin)) return;
        const drawings = footprint.graphics.filter(
          (g) => !g.text && (g.layer.endsWith('.Fab') || g.layer.endsWith('.CrtYd')),
        );
        const bounds = pcbBounds({
          ...createEmptyPCB(),
          footprints: [{ ...footprint, x: 0, y: 0, rotation: 0, graphics: drawings }],
        });
        const w = Math.max(0.5, Math.min(100, bounds.maxX - bounds.minX)),
          h = Math.max(0.5, Math.min(100, bounds.maxY - bounds.minY));
        const height = /TerminalBlock|Connector|PinHeader/.test(footprint.libraryId)
          ? 6
          : /Inductor|Capacitor_THT/.test(footprint.libraryId)
            ? 4
            : 1.4;
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.8, h * 0.8, height),
          new THREE.MeshStandardMaterial({
            color: componentModelEstimateColor,
            roughness: 0.8,
            transparent: true,
            opacity: 0.6,
          }),
        );
        const location = modelPlacement(footprint, board.thickness);
        const center = footprintPoint(footprint, {
          x: (bounds.minX + bounds.maxX) / 2,
          y: (bounds.minY + bounds.maxY) / 2,
        });
        mesh.position.set(
          center.x,
          -center.y,
          location.z + ((location.flipped ? -1 : 1) * height) / 2,
        );
        mesh.rotation.z = location.rotation;
        mesh.userData.estimated = true;
        mesh.userData.footprintId = footprint.id;
        if (footprint.models?.length && footprint.models.every((m) => m.hidden))
          detailed.add(footprint.id);
        mesh.visible = !detailed.has(footprint.id);
        estimates.set(footprint.id, mesh);
        components.add(mesh);
      };
      let estimateTask = performance.now();
      for (const footprint of board.footprints) {
        if (performance.now() - estimateTask >= 8) {
          await yieldBuild();
          estimateTask = performance.now();
        }
        addEstimate(footprint);
      }
      await yieldBuild();
      explodedScene.apply(explodedRef.current);
      await waitForActive();
      if (!host.current || control.signal.aborted) {
        renderer?.dispose();
        return;
      }
      let pixelRatio = Math.min(devicePixelRatio, 2);
      renderer.setPixelRatio(pixelRatio);
      host.current.appendChild(renderer.domElement);
      await yieldBuild();
      const scene = new THREE.Scene();
      scene.add(group);
      scene.add(groundGroup);
      scene.add(acrylicRims.group);
      const hemisphere = new THREE.HemisphereLight(0xffffff, 0x444444, 3);
      scene.add(hemisphere);
      const light = new THREE.DirectionalLight(0xffffff, 3);
      light.position.set(50, -70, 100);
      scene.add(light);
      const orthographicCamera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.01, 100000);
      const perspectiveCamera = new THREE.PerspectiveCamera(40, 1, 0.01, 100000);
      orthographicCamera.up.set(0, 0, 1);
      perspectiveCamera.up.set(0, 0, 1);
      let camera: THREE.OrthographicCamera | THREE.PerspectiveCamera = orthographicRef.current
        ? orthographicCamera
        : perspectiveCamera;
      const orthographicDisplay = new THREE.OrthographicCamera();
      let displayRetreat = 0;
      const displayCamera = () => {
        if (camera !== orthographicCamera || displayRetreat === 0) return camera;
        // Moving an orthographic eye along its view axis changes only depth.
        // Leave the orbit pose intact for Fit, saved views and perspective.
        orthographicDisplay.copy(orthographicCamera, false);
        orthographicDisplay.translateZ(displayRetreat);
        orthographicDisplay.far += displayRetreat;
        orthographicDisplay.updateProjectionMatrix();
        orthographicDisplay.updateMatrixWorld(true);
        return orthographicDisplay;
      };
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(perspectiveCamera.fov) / 2);
      orbit = new OrbitControls(camera, renderer.domElement);
      // OrbitControls initializes the canvas cursor inline, above the host's cursor.
      renderer.domElement.style.cursor = 'var(--model-rule-target-cursor, auto)';
      orbit.enableDamping = true;
      orbit.minZoom = 0.01;
      orbit.maxZoom = 100;
      let extent = 50;
      // Match the scale at the orbit target in both projections. Perspective
      // wheel gestures dolly the camera, while orthographic gestures change zoom.
      const visibleHeight = () =>
        camera instanceof THREE.OrthographicCamera
          ? extent / camera.zoom
          : (2 * camera.position.distanceTo(orbit!.target) * tanHalfFov) / camera.zoom;
      const limitDistance = () => {
        if (camera instanceof THREE.PerspectiveCamera) {
          const distance = (extent * camera.zoom) / (2 * tanHalfFov);
          orbit!.minDistance = distance / orbit!.maxZoom;
          orbit!.maxDistance = distance / orbit!.minZoom;
        } else {
          orbit!.minDistance = 0;
          orbit!.maxDistance = Infinity;
        }
      };
      let shadersReady = false;
      const restoreViewport = async () => {
        if (!renderer || !gpuFailure) return;
        const reason = gpuFailure;
        gpuFailure = undefined;
        renderEpoch++;
        studio?.dispose();
        studio = undefined;
        studioPreparing = studioComplete = false;
        if (host.current) {
          const { dataset } = host.current;
          delete dataset.renderBackend;
          delete dataset.renderPreviewBackend;
          delete dataset.presentationBackend;
          delete dataset.viewportBackend;
          dataset.renderMode = 'preparing';
          dataset.renderSamples = '0';
        }
        const next = await viewportSession.recover(renderer, reason);
        if (control.signal.aborted || rendererDisposed) return;
        renderer = next;
        renderer.setPixelRatio(pixelRatio);
        resize();
        await viewportSession.compile(next, scene);
        if (gpuFailure) throw gpuFailure;
      };
      const clippingSphere = new THREE.Sphere();
      const clippingBounds = new THREE.Box3();
      const canAnnotateCad = () => cadGroup.visible && modelsSelectableRef.current;
      const annotationSolids = () =>
        canAnnotateCad()
          ? cadGroup.children.filter((object) => object.visible && !object.userData.modelCadPending)
          : [];
      const annotationMeshes = (ids: string[]) => {
        if (!ids.length) return [];
        const selected = new Set(ids);
        return [
          ...(components.visible && modelsSelectableRef.current
            ? components.children.filter(
                (object) => object.visible && selected.has(object.userData.footprintId),
              )
            : []),
          ...annotationSolids().filter((object) => selected.has(object.userData.modelCadId)),
        ];
      };
      const viewportSize = new THREE.Vector2();
      const drawEditor = (view: THREE.Camera, selected: THREE.Object3D[], capture = false) => {
        if (!renderer) return;
        const viewport = renderer;
        sizeModelCadEdgeHighlights(edgeGroup, measurementScale.current());
        const sketch = cadState.current.sketch;
        const drawing = sketch?.phase === 'sketch';
        if (drawing && !capture) {
          const refs = sketchReferenceRef.current;
          sketchScene.setReferenceOpacity(refs.opacity);
          withSketchReferences(refs, boardGroups, components, cadGroup, () =>
            viewport.render(scene, view, []),
          );
        } else if (capture || annotatingRef.current || renderEnabledRef.current) {
          viewport.render(scene, view, selected);
        } else {
          acrylicRims.draw(cadState.current.darkCanvas, cadState.current.selectedBodyIds, () =>
            viewport.render(scene, view, selected),
          );
        }
        const size = renderer.getSize(viewportSize);
        sketchProjection.update(view, size, sketch);
        tagProjection.current.scene = drawing
          ? undefined
          : {
              view,
              size,
              moving: motionTimer !== undefined && inspecting(),
              copper: boardGroups.copper,
              components,
              componentOffsets: explodedScene.componentOffsets,
            };
        tagProjection.current.redraw?.();
        if (host.current) {
          host.current.dataset.viewportBackend = renderer.kind;
          host.current.dataset.presentationBackend = renderer.kind;
        }
      };
      // Transparent meshes can cover the same pixel many times. During a
      // highlighted gesture keep four samples per CSS pixel, leaving SVG
      // copper, pin guides and labels at the display's native resolution.
      let motionTimer: number | undefined;
      function inspecting() {
        return !!selectionRef.current.footprintFocus?.size && !renderEnabledRef.current;
      }
      function inspectionMotion() {
        if (!inspecting() || !activeRef.current) return;
        window.clearTimeout(motionTimer);
        motionTimer = window.setTimeout(() => {
          motionTimer = undefined;
          if (!renderEnabledRef.current && tagProjection.current.scene?.moving) renderView();
        }, 150);
      }
      control.signal.addEventListener('abort', () => window.clearTimeout(motionTimer), {
        once: true,
      });
      const drawScene = (
        selected: THREE.Object3D[] = [],
        moving = false,
        capture = false,
        continuation = false,
      ) => {
        const interactive = !capture && motionTimer !== undefined && inspecting();
        const ratio = Math.min(devicePixelRatio, interactive ? 1 : 2);
        if (pixelRatio !== ratio) {
          pixelRatio = ratio;
          renderer!.getSize(viewportSize);
          renderer!.setPixelRatio(ratio);
          renderer!.setSize(viewportSize.x, viewportSize.y, false);
        }
        const view = displayCamera();
        if (capture && renderEnabledRef.current && !studio)
          throw new Error(
            'Render is still preparing. Try exporting the image again when it is ready.',
          );
        if (studio && renderEnabledRef.current) {
          const progress = selectionPaint.withoutSelection(() =>
            cadPaint.withoutSelection(() =>
              studio!.render(view, {
                dark: cadState.current.darkCanvas,
                bounds: clippingBounds,
                moving,
                selected,
                continuation: continuation && !capture,
              }),
            ),
          );
          studioComplete = progress.complete;
          if (capture && !progress.complete)
            throw new Error(
              'The render changed or was stopped. Try exporting the current view again.',
            );
          if (progress.preparing) {
            // The ordinary scene remains navigable until the private shaders
            // have linked. Do not mark the first studio frame until it exists.
            if (!continuation || moving) drawEditor(view, selected);
            if (host.current) {
              host.current.dataset.renderMode = 'preparing';
              delete host.current.dataset.renderBackend;
              host.current.dataset.renderSamples = '0';
            }
            return;
          }
          const samples = Math.floor(progress.samples);
          setRenderProgress((previous) =>
            samples !== previous.samples &&
            (samples === 0 || progress.complete || samples >= previous.samples + 4)
              ? { ...previous, samples }
              : previous,
          );
          if (studioPreparing && progress.samples > 0) {
            studioPreparing = false;
            setRenderLoading(false);
          }
          if (host.current) {
            host.current.dataset.renderMode = 'studio';
            host.current.dataset.renderBackend = studio.backend ?? 'live';
            if (progress.samples === 0) host.current.dataset.renderPreviewBackend = renderer!.kind;
            host.current.dataset.viewportBackend = renderer!.kind;
            host.current.dataset.presentationBackend = renderer!.kind;
            host.current.dataset.renderSamples = String(progress.samples);
          }
        } else {
          drawEditor(view, selected, capture);
          if (host.current) {
            host.current.dataset.renderMode = 'standard';
            delete host.current.dataset.renderPreviewBackend;
            delete host.current.dataset.renderBackend;
            delete host.current.dataset.renderSamples;
          }
        }
      };
      const renderFailure = (error: unknown) => {
        studio?.dispose();
        studio = undefined;
        studioPreparing = false;
        studioComplete = false;
        renderEnabledRef.current = false;
        setRenderEnabled(false);
        setRenderLoading(false);
        setRenderImportStatus('');
        setRenderError(
          `Render failed. ${(error instanceof Error ? error.message : String(error)).replace(/\.$/, '')}. Turn Render on to retry.`,
        );
      };
      const pendingRenderImport = () => {
        if (!componentsSettled) return 'components';
        if (componentImportFailed) return 'component-error';
        if (cadImportError) return 'cad-error';
        if (updatingCad || cadGroup.children.some((object) => object.userData.modelCadPending))
          return 'cad';
        return '';
      };
      applyRenderMode.current = () => {
        if (control.signal.aborted || rendererDisposed || gpuFailure || !renderer || !shadersReady)
          return;
        const settingsChanged = studioSettings !== renderSettingsRef.current;
        if (settingsChanged) {
          studioSettings = renderSettingsRef.current;
          renderEpoch++;
          studioComplete = false;
          setExportStatus('');
          studio?.updateSettings(studioSettings);
          const samples = studio?.samples ?? 0;
          studioPreparing = samples === 0;
          setRenderProgress({ samples: Math.floor(samples), target: studioSettings.samples });
          setRenderLoading(studioPreparing);
          if (host.current) host.current.dataset.renderSamples = String(samples);
        }
        if (!renderEnabledRef.current) {
          studio?.dispose();
          studio = undefined;
          studioPreparing = false;
          studioComplete = false;
          setRenderLoading(false);
          setRenderImportStatus('');
          redraw.current();
          updateAnnotationView.current();
          return;
        }
        const pending = pendingRenderImport();
        setRenderImportStatus(pending);
        if (pending) {
          // Build the path-tracing scene only from a complete model. Imported
          // meshes can arrive after board shaders or after a later CAD edit.
          studio?.dispose();
          studio = undefined;
          studioPreparing = false;
          studioComplete = false;
          setRenderProgress({ samples: 0, target: studioSettings.samples });
          setRenderLoading(pending === 'components' || pending === 'cad');
          redraw.current();
          updateAnnotationView.current();
          return;
        }
        if (!renderingRef.current) {
          studio?.pause();
          return;
        }
        if (studio) {
          if (settingsChanged) scheduleRender();
          return;
        }
        studioPreparing = true;
        setRenderLoading(true);
        setRenderError('');
        try {
          studio = createModelStudioRenderer(renderer, scene, group, [groundGroup], studioSettings);
          setRenderProgress({ samples: 0, target: studioSettings.samples });
          // Toggling Render on a settled view leaves the composited editing
          // image intact. Import publication and camera changes still draw
          // their new view immediately while the private scene is prepared.
          if (modelImportUpdate || clippingBoundsDirty.current) redraw.current();
          else {
            renderEpoch++;
            setExportStatus('');
            scheduleRender();
          }
          updateAnnotationView.current();
        } catch (error: unknown) {
          renderFailure(error);
          redraw.current();
        }
      };
      syncRenderImports = () => publishModelImport(() => applyRenderMode.current());
      const updateReferencePlane = () =>
        groundScene.update({
          bounds: groundBounds,
          boardThickness: board.thickness,
          boardCenter,
          spacing: gridOptions.current.spacing,
          unitsPerPixel: visibleHeight() / (host.current?.clientHeight || 1),
          dark: cadState.current.darkCanvas,
          gridVisible: gridOptions.current.visible,
          visible:
            referencePlaneVisibleRef.current &&
            !['plane', 'sketch'].includes(cadState.current.sketch?.phase ?? ''),
        });
      let viewDirty = true,
        orbitPending = false,
        settleUntil = 0;
      const scheduleRender = () => {
        if (
          !renderer ||
          !shadersReady ||
          rendererDisposed ||
          control.signal.aborted ||
          !renderingRef.current ||
          frame
        )
          return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (control.signal.aborted || !renderingRef.current) return;
          if (gpuFailure) {
            shadersReady = false;
            void restoreViewport().then(
              () => {
                if (control.signal.aborted) return;
                shadersReady = true;
                viewDirty = true;
                applyRenderMode.current();
                scheduleRender();
              },
              (error) => previewFailed(modelViewportError(error)),
            );
            return;
          }
          const updateView = viewDirty;
          viewDirty = false;
          // OrbitControls converts the position to spherical coordinates and back
          // even when idle. Only advance a gesture or a projection change. A
          // synchronous change event requests the next damping step if needed.
          const advanceOrbit = updateView && orbitPending && !annotatingRef.current;
          if (advanceOrbit) orbitPending = false;
          const changing = advanceOrbit && orbit?.update();
          // A wheel gesture can end and restart between adjacent events.
          // Paint the changed view immediately and defer stationary sampling.
          const settling = !!studio && performance.now() < settleUntil;
          if (settling && !updateView) {
            scheduleRender();
            return;
          }
          if (updateView) {
            if (clippingBoundsDirty.current) {
              // Cache physical extents until geometry/visibility changes. The
              // transient sketch grid must not widen the depth range of the PCB.
              clippingBounds.makeEmpty();
              for (const child of group.children)
                if (
                  child !== sketchGroup &&
                  child !== edgeGroup &&
                  child !== faceGroup &&
                  child !== operandGhostGroup &&
                  child.visible
                )
                  clippingBounds.union(modelVisibleBounds(child));
              clippingBounds.getBoundingSphere(clippingSphere);
              clippingBoundsDirty.current = false;
            }
            const clipping = modelCameraClipping({
              position: camera.position,
              target: orbit!.target,
              bounds: clippingBounds.isEmpty() ? null : clippingSphere,
            });
            updateReferencePlane();
            const planeClipping = sketchScene.clippingRange(camera);
            const groundClipping = groundScene.clippingRange(camera);
            const nearest = Math.min(
              clipping.near,
              planeClipping?.near ?? clipping.near,
              groundClipping?.near ?? clipping.near,
            );
            camera.near = Math.max(modelCameraMinimumNear, nearest);
            displayRetreat = camera.near - nearest;
            camera.far = Math.max(
              clipping.far,
              planeClipping?.far ?? clipping.far,
              groundClipping?.far ?? clipping.far,
            );
            camera.updateProjectionMatrix();
            if (
              measuringRef.current &&
              measurementPointer.current &&
              pressedPointers.current.size === 0 &&
              !hasOpenOverlay()
            )
              measurement.move(
                measurePoint.current(measurementPointer.current, measurementPointer.current.snap),
              );
            redrawMeasurement.current();
            updateScale.current();
            // Wheel zoom and camera gestures can change the placement plane below
            // a stationary pointer. Keep its snapped preview current before the
            // next click/Enter, without moving it during a held camera gesture.
            if (
              cadRef.current.tool &&
              (cadRef.current.tool !== 'sketch' || cadRef.current.sketchPhase === 'sketch') &&
              placementPointer.current &&
              !hasOpenOverlay() &&
              pressedPointers.current.size === 0
            ) {
              const rect = host.current!.getBoundingClientRect();
              cadRef.current.canvasMove(
                cadPoint.current({
                  x: ((placementPointer.current.clientX - rect.left) / rect.width) * 1000,
                  y: ((placementPointer.current.clientY - rect.top) / rect.width) * 1000,
                  altKey: placementPointer.current.altKey,
                }),
              );
            }
            sketchScene.updateView({
              camera,
              width: host.current?.clientWidth || 1,
              height: host.current?.clientHeight || 1,
            });
            refreshRuleTargetCursor.current();
          }
          try {
            drawScene(
              annotatingRef.current ? annotationMeshes(annotationSelection.current) : [],
              Boolean(changing || pressedPointers.current.size || settling),
              false,
              !updateView,
            );
          } catch (error) {
            if (gpuFailure) {
              scheduleRender();
              return;
            }
            if (!studio) {
              previewFailed(modelViewportError(error));
              return;
            }
            renderFailure(error);
            // The editing scene remains available after studio-only limits.
            renderView();
            return;
          }
          if (annotatingRef.current) updateAnnotationView.current();
          if (host.current)
            host.current.dataset.renderCount = String(
              Number(host.current.dataset.renderCount ?? 0) + 1,
            );
          if (host.current) {
            host.current.dataset.modelImport = pendingRenderImport() || 'ready';
            host.current.dataset.modelsVisible = String(components.visible);
            host.current.dataset.boardDisplay = JSON.stringify(displayRef.current);
            host.current.dataset.modelInstances = String(
              components.children.filter((object) => object.visible).length,
            );
          }
          if (changing) renderView();
          else if (
            studio &&
            renderEnabledRef.current &&
            !studioComplete &&
            !pressedPointers.current.size
          )
            scheduleRender();
        });
      };
      // Camera motion and damping change only the rays. Do not compare or
      // rebuild the physical assembly while orbiting a stationary design.
      const renderView = () => {
        viewDirty = true;
        if (!modelImportUpdate) renderEpoch++;
        if (renderEnabledRef.current) setExportStatus('');
        studio?.pause();
        studioComplete = false;
        scheduleRender();
      };
      const render = () => {
        studio?.invalidate();
        renderView();
      };
      const requireCaptureView = () => {
        if (
          control.signal.aborted ||
          rendererDisposed ||
          gpuFailure ||
          !shadersReady ||
          !activeRef.current
        )
          throw new Error(
            'The render changed or was stopped. Try exporting the current view again.',
          );
      };
      const waitForRender = async (check?: () => void) => {
        requireCaptureView();
        if (!renderEnabledRef.current) return;
        const importEpoch = renderEpoch;
        while (pendingRenderImport()) {
          const pending = pendingRenderImport();
          if (pending === 'component-error' || pending === 'cad-error')
            throw new Error(
              'Model import failed. Reopen Assembly to retry.',
            );
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          check?.();
          requireCaptureView();
          if (!renderEnabledRef.current || importEpoch !== renderEpoch)
            throw new Error(
              'The render changed or was stopped. Try exporting the current view again.',
            );
        }
        if (!studio) {
          throw new Error(
            'The render changed or was stopped. Try exporting the current view again.',
          );
        }
        const requested = studio;
        const epoch = renderEpoch;
        scheduleRender();
        while (!studioComplete) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          check?.();
          if (
            control.signal.aborted ||
            !activeRef.current ||
            studio !== requested ||
            !renderEnabledRef.current ||
            epoch !== renderEpoch
          )
            throw new Error(
              'The render changed or was stopped. Try exporting the current view again.',
            );
        }
      };
      applyExploded.current = () => {
        inspectionMotion();
        explodedScene.apply(explodedRef.current);
        clippingBoundsDirty.current = true;
        // CAD solids stay in place. The frame redraw updates annotations
        // with the new clipping bounds and the same displayed offsets.
        render();
      };
      redraw.current = render;
      applyRenderMode.current();
      const paintModels = (instances?: readonly THREE.Object3D[]) => {
        const selected = selectionRef.current;
        selectionPaint.update(
          new Set(selected.ids),
          selected.dark,
          selected.footprintFocus,
          instances,
          selected.transparency,
        );
      };
      highlightModels.current = () => {
        const focus = selectionRef.current.footprintFocus;
        selectionPaint.setContextOpacity(netContext, focus?.size ? inactiveNetOpacity : 1);
        paintModels();
        render();
      };
      highlightModels.current();
      zoom.current = (factor) => {
        const requested =
          factor === null
            ? (extent * pixelsPerMM) / (host.current?.clientHeight || 1)
            : (extent / visibleHeight()) * factor;
        const scale = THREE.MathUtils.clamp(requested, orbit!.minZoom, orbit!.maxZoom);
        if (camera instanceof THREE.OrthographicCamera) camera.zoom = scale;
        else {
          const distance = (extent * camera.zoom) / (2 * tanHalfFov * scale);
          camera.position.sub(orbit!.target).setLength(distance).add(orbit!.target);
        }
        camera.updateProjectionMatrix();
        orbit!.update();
        renderView();
      };
      orbit.addEventListener('change', () => {
        hoverCadEntity.current(null);
        inspectionMotion();
        orbitPending = orbit!.enableDamping;
        if (studio) settleUntil = performance.now() + 150;
        renderView();
      });
      orbit.addEventListener('end', renderView);
      zoomAnnotation.current = (event) => {
        if (!orbit || !renderer || !activeRef.current || !annotatingRef.current || hasOpenOverlay())
          return;
        // The overlay owns pointer gestures. Route only this wheel input through
        // the same OrbitControls listener as Interaction, including trackpad pinch.
        const enabled = orbit.enabled;
        orbit.enabled = true;
        try {
          const { deltaMode, deltaY, ctrlKey, clientX, clientY } = event;
          renderer.domElement.dispatchEvent(
            new WheelEvent('wheel', { deltaMode, deltaY, ctrlKey, clientX, clientY }),
          );
        } finally {
          orbit.enabled = enabled;
        }
      };
      const orbitOffset = new THREE.Vector3();
      const orbitRight = new THREE.Vector3();
      orbitAnnotation.current = (dx, dy) => {
        const height = host.current?.clientHeight;
        if (!height || !orbit || !activeRef.current || !annotatingRef.current) return;
        // OrbitControls initializes its polar axis with Z up. Top and bottom
        // presets use Y up, so rotate about the current camera axes instead.
        const radians = (2 * Math.PI * orbit.rotateSpeed) / height;
        orbitOffset.subVectors(camera.position, orbit.target);
        orbitRight.crossVectors(camera.up, orbitOffset).normalize();
        const polar = orbitOffset.angleTo(camera.up);
        const pitch = THREE.MathUtils.clamp(polar - dy * radians, 1e-6, Math.PI - 1e-6);
        orbitOffset
          .applyAxisAngle(orbitRight, pitch - polar)
          .applyAxisAngle(camera.up, -dx * radians);
        camera.position.copy(orbit.target).add(orbitOffset);
        orbit.update();
      };
      let fittedSketch: ReturnType<typeof createSketchFit> | null = null;
      let fitOnReveal = false;
      const resize = () => {
        if (!host.current || !renderer || !renderingRef.current) return;
        const { clientWidth: w, clientHeight: h } = host.current;
        if (!w || !h) return;
        if (fitOnReveal) {
          fitOnReveal = false;
          fit.current();
          return;
        }
        renderer.setSize(w, h);
        if (camera instanceof THREE.OrthographicCamera) {
          camera.left = (-extent * w) / h / 2;
          camera.right = -camera.left;
          camera.top = extent / 2;
          camera.bottom = -camera.top;
          if (fittedSketch && !fittedSketch(host.current)) fittedSketch = null;
        } else camera.aspect = w / h;
        limitDistance();
        camera.updateProjectionMatrix();
        renderView();
      };
      applyProjection.current = () => {
        const next = orthographicRef.current ? orthographicCamera : perspectiveCamera;
        if (camera === next) return;
        const height = visibleHeight();
        next.position.copy(camera.position);
        next.quaternion.copy(camera.quaternion);
        next.up.copy(camera.up);
        next.zoom =
          next instanceof THREE.OrthographicCamera
            ? extent / height
            : (2 * camera.position.distanceTo(orbit!.target) * tanHalfFov) / height;
        camera = next;
        orbit!.object = camera;
        orbitPending = true;
        resize();
      };
      updateActivity.current = () => {
        orbit!.enabled = activeRef.current && !annotatingRef.current;
        // CAD tools own left-click placement, while the existing wheel and
        // middle/right camera gestures remain available on a crowded board.
        const drawingSketch = cadRef.current.sketchPhase === 'sketch';
        const pointerTool = Boolean(
          drawingSketch ||
          (cadRef.current.tool &&
            cadRef.current.tool !== 'sketch' &&
            cadRef.current.tool !== 'machine'),
        );
        orbit!.mouseButtons.LEFT = pointerTool
          ? null
          : cadRef.current.pan
            ? THREE.MOUSE.PAN
            : THREE.MOUSE.ROTATE;
        orbit!.touches.ONE = pointerTool ? null : THREE.TOUCH.ROTATE;
        orbit!.enableRotate = !drawingSketch;
        orbit!.enableDamping = !annotatingRef.current && !pointerTool;
        if (renderingRef.current) resize();
        else {
          cancelAnimationFrame(frame);
          frame = 0;
          saveView();
        }
      };
      const applyView = (direction: ModelView, target: THREE.Vector3, distance: number) => {
        // Discard navigation inertia before applying an exact preset around the current target.
        const damping = orbit!.enableDamping;
        orbit!.enableDamping = false;
        orbit!.update();
        orbit!.target.copy(target);
        camera.up.set(
          0,
          direction === 'top' || direction === 'bottom' ? 1 : 0,
          direction === 'top' || direction === 'bottom' ? 0 : 1,
        );
        camera.position
          .copy(target)
          .addScaledVector(
            new THREE.Vector3(...modelViewDirections[direction]).normalize(),
            distance,
          );
        orbit!.update();
        orbit!.enableDamping = damping;
        camera.updateMatrixWorld(true);
        renderView();
      };
      fit.current = () => {
        const sketch = cadRef.current.sketch;
        if (sketch?.phase === 'sketch') {
          alignSketchView.current(sketch);
          return;
        }
        const b = new THREE.Box3();
        for (const child of group.children)
          if (
            child !== edgeGroup &&
            child !== faceGroup &&
            child !== sketchGroup &&
            child !== operandGhostGroup &&
            child.visible
          )
            b.union(modelVisibleBounds(child));
        const center = b.getCenter(new THREE.Vector3()),
          dims = b.getSize(new THREE.Vector3());
        const aspect = (host.current?.clientWidth || 1) / (host.current?.clientHeight || 1);
        extent = b.isEmpty()
          ? (host.current?.clientHeight || 1) / pixelsPerMM
          : Math.max(dims.y, dims.x / aspect, dims.z, 5) * (readOnly ? 2.1 : 1.8);
        const distance = extent * 1.5;
        camera.zoom =
          camera instanceof THREE.PerspectiveCamera ? (2 * distance * tanHalfFov) / extent : 1;
        resize();
        applyView('isometric', center, distance);
      };
      const focusView = (center: THREE.Vector3, height: number) => {
        const damping = orbit!.enableDamping;
        orbit!.enableDamping = false;
        orbit!.update();
        camera.position.add(center.clone().sub(orbit!.target));
        orbit!.target.copy(center);
        zoom.current(visibleHeight() / height);
        orbit!.enableDamping = damping;
        clippingBoundsDirty.current = true;
        saveView();
        render();
      };
      const focusBounds = (bounds: THREE.Box3) => {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const aspect = (host.current?.clientWidth || 1) / (host.current?.clientHeight || 1);
        focusView(center, Math.max(20, Math.max(size.x / aspect, size.y, size.z) * 2.4));
      };
      focusFeature.current = (preferHighlight) => {
        const draft = cadRef.current.sketch;
        if (!activeRef.current) return;
        if (preferHighlight && !draft && host.current?.clientWidth && host.current.clientHeight) {
          const bounds = tagProjection.current.highlightBounds?.();
          if (bounds && !bounds.isEmpty()) {
            const aspect = host.current.clientWidth / host.current.clientHeight;
            const center = bounds.getCenter(new THREE.Vector3());
            const rotation = new THREE.Matrix4().makeRotationFromQuaternion(
              camera.quaternion.clone().invert(),
            );
            const size = bounds.applyMatrix4(rotation).getSize(new THREE.Vector3());
            // In perspective the nearer face needs more room than the target plane.
            const depth = camera === perspectiveCamera ? size.z * tanHalfFov / camera.zoom : 0;
            const height = 1.3 * Math.max(size.x / aspect, size.y) + depth;
            focusView(center, Math.max(16, 16 / aspect, height));
            return;
          }
        }
        if (draft?.phase !== 'extrude' && draft?.phase !== 'profile') {
          fit.current();
          return;
        }
        const feature = host.current && fitModelFeature(sketchGroup, camera, host.current);
        if (feature) focusView(feature.target, feature.span);
      };
      locateFootprint.current = (target) => {
        if (!activeRef.current) return;
        const wanted = new Set(typeof target === 'string' ? [target] : target);
        const footprints = board.footprints.filter(({ id }) => wanted.has(id));
        if (!footprints.length) return;
        const bounds = new THREE.Box3();
        const framed = new Set<string>();
        if (components.visible)
          for (const child of components.children)
            if (child.visible && wanted.has(child.userData.footprintId)) {
              const modelBounds = modelVisibleBounds(child);
              if (!modelBounds.isEmpty()) {
                framed.add(child.userData.footprintId);
                bounds.union(modelBounds);
              }
            }
        // Mounting holes can have neither a STEP model nor a package estimate.
        for (const footprint of footprints)
          if (!framed.has(footprint.id)) {
            const box = pcbBounds({ ...createEmptyPCB(), footprints: [footprint] });
            const { z } = modelPlacement(footprint, board.thickness);
            bounds.expandByPoint(new THREE.Vector3(box.minX, -box.maxY, z));
            bounds.expandByPoint(new THREE.Vector3(box.maxX, -box.minY, z));
          }
        focusBounds(bounds);
      };
      searchableSolids.current = () =>
        new Set(
          cadGroup.visible
            ? cadGroup.children
                .filter((child) => child.visible && !child.userData.modelCadPending)
                .map((child) => child.userData.modelCadId as string)
            : [],
        );
      modelFindBoard.current = board;
      searchableFootprints.current = () =>
        new Set(
          components.visible
            ? components.children
                .filter((child) => child.visible)
                .map((child) => child.userData.footprintId as string)
            : [],
        );
      locateSolid.current = (id) => {
        const object = cadGroup.children.find((child) => child.userData.modelCadId === id);
        if (!activeRef.current || !cadGroup.visible || !object?.visible) return false;
        if (object.userData.modelCadPending) return 'loading';
        const bounds = modelVisibleBounds(object);
        if (bounds.isEmpty()) return false;
        focusBounds(bounds);
        return true;
      };
      orient.current = (direction) => {
        const target = orbit!.target.clone();
        applyView(direction, target, camera.position.distanceTo(target));
      };
      let sketchCamera: {
        position: THREE.Vector3;
        target: THREE.Vector3;
        up: THREE.Vector3;
        quaternion: THREE.Quaternion;
        zoom: number;
        extent: number;
        orthographic: boolean;
      } | null = null;
      alignSketchView.current = ({ plane, origin, span, placement, focus, reverseView }) => {
        if (!activeRef.current || !Object.values(origin).every(Number.isFinite)) return;
        sketchCamera ??= {
          position: camera.position.clone(),
          target: orbit!.target.clone(),
          up: camera.up.clone(),
          quaternion: camera.quaternion.clone(),
          zoom: camera.zoom,
          extent,
          orthographic: camera instanceof THREE.OrthographicCamera,
        };
        const height = visibleHeight();
        const distance = Math.max(5, camera.position.distanceTo(orbit!.target));
        const damping = orbit!.enableDamping;
        orbit!.enableDamping = false;
        orbit!.update();
        camera = orthographicCamera;
        camera.zoom = extent / height;
        orbit!.object = camera;
        orthographicRef.current = true;
        setOrthographic(true);
        const frame = modelCadSketchFrame(plane, origin, placement);
        if (focus) frame.center.addScaledVector(frame.u, focus.x).addScaledVector(frame.v, focus.y);
        orbit!.target.copy(frame.center);
        if (plane === 'XY') camera.up.set(0, 0, 0).sub(frame.v);
        else camera.up.copy(frame.v);
        camera.position
          .copy(frame.center)
          .addScaledVector(frame.normal, reverseView ? -distance : distance);
        orbit!.update();
        orbit!.enableDamping = damping;
        camera.updateMatrixWorld(true);
        fittedSketch = span ? createSketchFit(orthographicCamera, orbit!.target, span) : null;
        resize();
      };
      restoreSketchCamera = () => {
        const saved = sketchCamera;
        if (!saved) return;
        sketchCamera = null;
        fittedSketch = null;
        const damping = orbit!.enableDamping;
        orbit!.enableDamping = false;
        orbit!.update();
        camera = saved.orthographic ? orthographicCamera : perspectiveCamera;
        orbit!.object = camera;
        extent = saved.extent;
        camera.position.copy(saved.position);
        camera.up.copy(saved.up);
        camera.zoom = saved.zoom;
        orbit!.target.copy(saved.target);
        orbit!.update();
        camera.position.copy(saved.position);
        camera.quaternion.copy(saved.quaternion);
        orbitPending = false;
        orbit!.enableDamping = damping;
        orthographicRef.current = saved.orthographic;
        setOrthographic(saved.orthographic);
        camera.updateMatrixWorld(true);
        resize();
        saveView();
        render();
      };
      leaveSketchView.current = () => restoreSketchCamera();
      observer = new ResizeObserver(resize);
      observer.observe(host.current);
      // The hidden surface has no aspect ratio. Fit once at the real pane
      // size instead of saving a placeholder camera over a retained view.
      fitOnReveal = !renderingRef.current || !host.current.clientWidth || !host.current.clientHeight;
      if (!fitOnReveal) fit.current();
      const saved = viewState?.current;
      // The first synchronized packages can be far from the blank preview at the origin.
      const automatic = !board.graphics.some((graphic) => graphic.layer === 'Edge.Cuts');
      const previous = lastBoardFrame.current;
      const relocated =
        previous && (automatic || previous.automatic) && !previous.bounds.intersectsBox(boardFrame);
      lastBoardFrame.current = { bounds: boardFrame, automatic };
      if (saved?.boardId === board.id && !relocated) {
        fitOnReveal = false;
        extent = saved.extent;
        camera.position.fromArray(saved.position);
        camera.up.fromArray(saved.up);
        camera.zoom = saved.zoom;
        orbit.target.fromArray(saved.target);
        resize();
        orbit.update();
        // Sync the controls first, then retain the exact pose. Repeated
        // Cartesian/spherical round trips drift near the top and bottom poles.
        camera.position.fromArray(saved.position);
        camera.lookAt(orbit.target);
        camera.updateMatrixWorld(true);
        orbitPending = false;
      }
      saveView = () => {
        if (viewState && !fitOnReveal)
          viewState.current = {
            boardId: board.id,
            position: camera.position.toArray(),
            target: orbit!.target.toArray(),
            up: camera.up.toArray(),
            zoom: camera.zoom,
            extent,
            orthographic: camera instanceof THREE.OrthographicCamera,
            modelsVisible: modelsVisibleRef.current,
            boardDisplay: { ...displayRef.current },
            referencePlaneVisible: referencePlaneVisibleRef.current,
            cadVisible: cadState.current.cadVisible,
          };
      };
      const raycaster = new THREE.Raycaster();
      const pointRay = (point: { x: number; y: number }) => {
        const view = displayCamera();
        view.updateMatrixWorld(true);
        raycaster.setFromCamera(
          new THREE.Vector2(
            point.x / 500 - 1,
            1 - point.y / ((500 * host.current!.clientHeight) / host.current!.clientWidth),
          ),
          view,
        );
      };
      measurePoint.current = (point, snap = true) => {
        if (!host.current?.clientWidth) return null;
        const scale = host.current.clientWidth / 1000;
        return pickSurfacePoint(
          { x: point.x * scale, y: point.y * scale },
          snap,
          (pixel) => {
            pointRay({ x: pixel.x / scale, y: pixel.y / scale });
            return raycaster.intersectObject(group, true);
          },
          projectMeasurement.current,
        );
      };
      projectMeasurement.current = (point) =>
        host.current
          ? projectSurfacePoint(
              new THREE.Vector3(point.x, -point.y, point.z),
              displayCamera(),
              host.current,
            )
          : null;
      measurementScale.current = () => visibleHeight() / (host.current?.clientHeight || 1);
      // The first visible frame updates the scale with the real pane height.
      // Reading clientHeight while preloading would force a workspace layout.
      readScale.current = () =>
        renderingRef.current
          ? { spacing: measurementScale.current(), axes: modelScaleAxes(camera) }
          : undefined;
      const pickAt = (point: { x: number; y: number }, options: ModelPickOptions) => {
        if (!options.cad && !options.components && !options.board)
          return modelPickResult([], options);
        pointRay(point);
        return pickModelRay(group, raycaster, options);
      };
      const cadPickEnabled = () =>
        cadState.current.cadSelectable &&
        cadState.current.cadVisible &&
        cadGroup.children.length > 0;
      pickCad.current = (point) => pickAt(point, { cad: cadPickEnabled(), components: false }).cad;
      pickCadEdge.current = (point, objectId, onHit) => {
        const candidate = objectId
          ? cadState.current.modelCad?.objects.find(
              (object) => object.id === objectId,
            )
          : cadState.current.edgeSelection?.object;
        if (
          !candidate ||
          !cadState.current.selectionFilters.edges ||
          !cadState.current.cadVisible ||
          !cadState.current.cadSelectable ||
          !host.current
        )
          return null;
        const treating = cadRef.current.tool === 'edges';
        const result = modelCadUsesResultTopology(candidate);
        const target = cadGroup.children.find(mesh => mesh.userData.modelCadId === candidate.id);
        if (!treating && (!target?.visible || target.userData.modelCadPending)) return null;
        return pickModelCadEdge({
          object: candidate,
          resultEdges: result ? cadScene.edges(candidate) : undefined,
          replacing: treating && cadState.current.edgeSelection?.object.id === candidate.id,
          onHit,
          camera: displayCamera(),
          viewport: { width: host.current.clientWidth, height: host.current.clientHeight },
          point: {
            x: (point.x * host.current.clientWidth) / 1000,
            y: (point.y * host.current.clientWidth) / 1000,
          },
          scene: group,
          target,
        });
      };
      pickUnselectedCadEdge.current = (point) => {
        let best: { id: string; edgeId: string } | null = null;
        let pixels = Infinity;
        let depth = Infinity;
        for (const object of cadState.current.modelCad?.objects ?? []) {
          let closer = false;
          const edgeId = pickCadEdge.current(point, object.id, (distance, z) => {
            if (distance > pixels + 1e-5 || (Math.abs(distance - pixels) <= 1e-5 && z >= depth)) return;
            pixels = distance;
            depth = z;
            closer = true;
          });
          if (closer && edgeId) best = { id: object.id, edgeId };
        }
        return best;
      };
      pickInteraction.current = (point) =>
        pickAt(point, {
          cad: cadPickEnabled(),
          components: modelsSelectableRef.current,
          board: modelsSelectableRef.current,
        });
      let drillCenters: ReturnType<typeof sketchBoardDrills> | undefined;
      cadPoint.current = (point) => {
        pointRay(point);
        const sketch = cadRef.current.sketch;
        if (cadRef.current.sketchPhase === 'sketch' && sketch) {
          const { center, u, v, normal } = modelCadSketchFrame(
            sketch.plane,
            sketch.origin,
            sketch.placement,
          );
          const projected = raycaster.ray.intersectPlane(
            new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center),
            new THREE.Vector3(),
          );
          if (!projected) return null;
          if (
            (cadRef.current.ruler.mode
              ? cadRef.current.ruler.mode === 'distance'
              : sketch.snapDrills) &&
            sketchReferenceRef.current.board &&
            sketchReferenceRef.current.opacity > 0 &&
            sketchReferenceRef.current.drills &&
            !point.altKey &&
            (boardGroups.substrate.visible || !Object.values(displayRef.current).some(Boolean)) &&
            !explodedRef.current.distance
          ) {
            const hit = snapDrill(
              projected,
              { center, u, v, normal },
              (drillCenters ??= sketchBoardDrills(board, schematicRef.current)),
              measurementScale.current() * 8,
            );
            if (hit) return hit;
          }
          projected.sub(center);
          const local = { x: projected.dot(u), y: projected.dot(v) };
          if (
            !cadRef.current.ruler.mode &&
            !point.altKey &&
            sketch.shape === 'polygon' &&
            !sketch.closed &&
            sketch.points.length >= 3
          ) {
            const first = sketch.points[0];
            if (Math.hypot(first.x - local.x, first.y - local.y) <= measurementScale.current() * 8)
              return { ...first, snapLabel: 'Close profile' };
          }
          return cadRef.current.ruler.mode && !point.altKey
            ? cadRef.current.ruler.snap(local, measurementScale.current() * 8)
            : sketchReferenceRef.current.gridSnap
              ? local
              : { ...local, gridStep: null };
        }
        const z = cadState.current.preview?.position.z ?? board.thickness / 2;
        const projected = raycaster.ray.intersectPlane(
          new THREE.Plane(new THREE.Vector3(0, 0, 1), -z),
          new THREE.Vector3(),
        );
        return projected && Number.isFinite(projected.x) && Number.isFinite(projected.y)
          ? { x: projected.x, y: -projected.y }
          : null;
      };
      const pick = (point: { x: number; y: number }) => {
        const hit = pickAt(point, {
          cad: canAnnotateCad(),
          components: modelsSelectableRef.current,
        });
        return hit.cad?.id ?? hit.footprint;
      };
      pickAnnotation.current = pick;
      updateAnnotationView.current = () => {
        if (!host.current || !renderer || !annotatingRef.current) return;
        const view = displayCamera();
        view.updateMatrixWorld(true);
        const ratio = host.current.clientHeight / host.current.clientWidth;
        const elements: ObjectAnnotationView['elements'] = [];
        const projectBounds = (object: THREE.Object3D) => {
          const box = new THREE.Box3().setFromObject(object);
          if (box.isEmpty()) return null;
          const points = [box.min.x, box.max.x].flatMap((x) =>
            [box.min.y, box.max.y].flatMap((y) =>
              [box.min.z, box.max.z].map((z) => new THREE.Vector3(x, y, z).project(view)),
            ),
          );
          const x = Math.max(0, Math.min(...points.map((p) => (p.x + 1) * 500)));
          const y = Math.max(0, Math.min(...points.map((p) => (1 - p.y) * 500 * ratio)));
          const width = Math.min(1000, Math.max(...points.map((p) => (p.x + 1) * 500))) - x;
          const height =
            Math.min(1000 * ratio, Math.max(...points.map((p) => (1 - p.y) * 500 * ratio))) - y;
          return width > 0 && height > 0 ? { x, y, width, height } : null;
        };
        for (const object of annotationSolids()) {
          const bounds = projectBounds(object);
          if (bounds) elements.push({ id: object.userData.modelCadId, bounds, pointOnly: true });
        }
        if (components.visible && modelsSelectableRef.current)
          for (const object of components.children) {
            if (!object.visible || !object.userData.footprintId) continue;
            const bounds = projectBounds(object);
            if (!bounds) continue;
            const { x, y, width, height } = bounds;
            const id = object.userData.footprintId as string;
            if (
              [
                [0.5, 0.5],
                [0.25, 0.25],
                [0.75, 0.25],
                [0.25, 0.75],
                [0.75, 0.75],
              ].some(([dx, dy]) => pick({ x: x + width * dx, y: y + height * dy }) === id)
            ) {
              const existing = elements.find((element) => element.id === id);
              if (existing) {
                const b = existing.bounds;
                existing.bounds = {
                  x: Math.min(x, b.x),
                  y: Math.min(y, b.y),
                  width: Math.max(x + width, b.x + b.width) - Math.min(x, b.x),
                  height: Math.max(y + height, b.y + b.height) - Math.min(y, b.y),
                };
              } else elements.push({ id, bounds });
            }
          }
        const basis = pcbObjectViewFingerprint({
          // OrbitControls can shift the eye by a fraction of a nanometre near
          // a pole during zoom. Round only the comparison, never the camera.
          position: camera.position.toArray().map((mm) => Math.round(mm * 1e6) / 1e6),
          target: orbit!.target.toArray(),
          up: camera.up.toArray(),
          zoom: Number(camera.zoom.toPrecision(12)),
          extent,
          orthographic: camera instanceof THREE.OrthographicCamera,
          ratio,
          width: host.current.clientWidth,
          modelsVisible: components.visible,
          exploded: explodedRef.current,
          boardDisplay: displayRef.current,
          ...(maskColorRef.current === defaultModelSolderMaskColor
            ? {}
            : { maskColor: maskColorRef.current }),
          referencePlaneVisible: referencePlaneVisibleRef.current,
          renderEnabled: renderEnabledRef.current,
          renderSettings: renderEnabledRef.current ? renderSettingsRef.current : undefined,
          darkCanvas: cadState.current.darkCanvas,
          grid: gridOptions.current,
          modelCad: cadState.current.modelCad,
          cadVisible: cadState.current.cadVisible,
          bodies: components.children
            .filter((object) => object.visible)
            .map((object) => object.uuid),
        });
        setAnnotationView((previous) =>
          previous.basis === basis && JSON.stringify(previous.elements) === JSON.stringify(elements)
            ? previous
            : { basis, ratio, elements },
        );
      };
      captureAnnotation.current = async (_svg, ids, bounds, markup) => {
        if (!renderer || !bounds) throw new Error('The 3D preview is not ready.');
        await waitForRender();
        requireCaptureView();
        const visible = previewGroup.visible;
        const sketchVisible = sketchGroup.visible;
        const edgeVisible = edgeGroup.visible;
        const faceVisible = faceGroup.visible;
        const ghostsVisible = operandGhostGroup.visible;
        previewGroup.visible = false;
        sketchGroup.visible = false;
        edgeGroup.visible = false;
        faceGroup.visible = false;
        operandGhostGroup.visible = false;
        updatePreviewVisibility();
        try {
          return selectionPaint.withoutSelection(() =>
            cadPaint.withoutSelection(() => {
              drawScene(annotationMeshes(ids), false, true);
              return captureObjectAnnotationImage(renderer!.domElement, bounds, markup);
            }),
          );
        } finally {
          previewGroup.visible = visible;
          sketchGroup.visible = sketchVisible;
          edgeGroup.visible = edgeVisible;
          faceGroup.visible = faceVisible;
          operandGhostGroup.visible = ghostsVisible;
          updatePreviewVisibility();
          render();
        }
      };
      updateActivity.current();
      applyDisplay.current = () => {
        applyModelBoardDisplay(boardGroups, displayRef.current);
        // The plane depends on the real viewport height and is also refreshed
        // before the next visible draw. Avoid a hidden layout measurement.
        if (renderingRef.current) updateReferencePlane();
        clippingBoundsDirty.current = true;
        updateAnnotationView.current();
        saveView();
        render();
      };
      applyDisplay.current();
      applyMaskColor.current = () => {
        applyModelSolderMaskColor(boardGroups.mask, maskColorRef.current);
        updateAnnotationView.current();
        render();
      };
      applyMaskColor.current();
      exportPNG.current = async (check) => {
        if (!renderer) throw new Error('The 3D preview is not ready.');
        if (orbitPending && !annotatingRef.current && !renderEnabledRef.current) orbit?.update();
        await waitForRender(check);
        check();
        requireCaptureView();
        const previewVisible = previewGroup.visible;
        const sketchVisible = sketchGroup.visible;
        const edgeVisible = edgeGroup.visible;
        const faceVisible = faceGroup.visible;
        const ghostsVisible = operandGhostGroup.visible;
        previewGroup.visible = false;
        sketchGroup.visible = false;
        edgeGroup.visible = false;
        faceGroup.visible = false;
        operandGhostGroup.visible = false;
        updatePreviewVisibility();
        let image;
        try {
          image = selectionPaint.withoutSelection(() =>
            cadPaint.withoutSelection(() => {
              drawScene([], false, true);
              const canvas = renderer!.domElement;
              const max = Math.max(canvas.width, canvas.height);
              let output = canvas;
              if (max > 4096) {
                output = document.createElement('canvas');
                output.width = Math.max(1, Math.round((canvas.width * 4096) / max));
                output.height = Math.max(1, Math.round((canvas.height * 4096) / max));
                output.getContext('2d')!.drawImage(canvas, 0, 0, output.width, output.height);
              }
              return {
                dataUrl: output.toDataURL('image/png'),
                width: output.width,
                height: output.height,
              };
            }),
          );
        } finally {
          previewGroup.visible = previewVisible;
          sketchGroup.visible = sketchVisible;
          edgeGroup.visible = edgeVisible;
          faceGroup.visible = faceVisible;
          operandGhostGroup.visible = ghostsVisible;
          updatePreviewVisibility();
        }
        render();
        const name = await saveDrawingPNG(image, schematicRef.current?.title ?? 'board');
        if (name && !control.signal.aborted) setExportStatus(`Exported ${name}`);
        return name;
      };
      try {
        await viewportSession.compile(renderer, scene);
        if (loadingRef.current && !renderingRef.current && !control.signal.aborted && !gpuFailure)
          renderer.prepareGeometry(group);
        if (gpuFailure) throw gpuFailure;
      } catch (error) {
        if (!gpuFailure) throw new Error(modelViewportError(error));
        await restoreViewport();
      }
      await yieldBuild();
      shadersReady = true;
      render();
      setSceneResult({ inputs: sceneInputs, state: 'ready' });
      if (typeof window.requestIdleCallback === 'function') {
        const viewport = renderer;
        const cancel = () => window.cancelIdleCallback(idle);
        const idle = window.requestIdleCallback(() => {
          control.signal.removeEventListener('abort', cancel);
          if (
            control.signal.aborted ||
            renderer !== viewport ||
            rendererDisposed ||
            !activeRef.current
          )
            return;
          // A failed speculative link is evicted. Actual Render retries the
          // needed variants under its own timeout and device-loss handling.
          void viewport.prepareStudio().catch(() => {});
        });
        control.signal.addEventListener('abort', cancel, { once: true });
      }
      let instanceCount = 0;
      const buildTemplate = async (data: Awaited<ReturnType<typeof previewModel>>) => {
        if (control.signal.aborted) throw new Error('Preview cancelled.');
        const coordinates = data.reduce(
          (count, mesh) => count + mesh.attributes.position.array.length,
          0,
        );
        if (vertexCount + coordinates > previewBudget.componentCoordinates)
          throw new ModelPreviewBudgetReached();
        await yieldBuild();
        const template = await modelMeshGroupAsync(data, yieldBuild);
        vertexCount += coordinates;
        templates.add(template);
        if (loadingRef.current && !renderingRef.current && !control.signal.aborted && !gpuFailure)
          renderer?.prepareGeometry(template);
        return template;
      };
      const needsDownload = new Set<string>();
      const loadModel = (id: string, index: number) => {
        const key = `${id}:${index}`;
        if (!cache.has(key)) {
          const local = !renderingRef.current;
          if (local && needsDownload.has(key)) throw new ModelNeedsDownload();
          const template = previewModel(id, index, control.signal, local)
            .then(buildTemplate)
            .catch((error) => {
              if (error instanceof ModelNeedsDownload) {
                needsDownload.add(key);
                cache.delete(key);
              }
              throw error;
            });
          cache.set(key, template);
        }
        return cache.get(key)!;
      };
      const portableTemplate = sceneStepTemplates<THREE.Group>(control.signal);
      const loadAssigned = (path: string, footprintId: string, index: number) =>
        portableTemplate(path, async () =>
          buildTemplate(
            await previewAssignedModel(projectSource!, fileId, footprintId, index, control.signal),
          ),
        );
      // Keep the board, camera and already loaded packages on CAD edits. A
      // previously covered package only needs importing on its last unlink.
      const deferred = new Set(board.footprints);
      const loadPackages = async (footprints: PCB['footprints']) => {
        componentsSettled = false;
        completedCheckBasis.current = null;
        const reportProgress = (completed: number, reference = '') => {
          if (control.signal.aborted) return;
          loadingProgress.current = { completed, total: footprints.length, reference };
          updateLoadingProgress.current(loadingProgress.current);
        };
        reportProgress(0);
        setStatus(componentLoadingStatus);
        let placementTask = performance.now();
        // A missing library file or online part cannot hold up the remaining
        // local packages. Resume at the exact missing model on first reveal.
        const packages = footprints.map((f) => ({ f, next: 0 }));
        let completed = 0;
        for (const [position, task] of packages.entries()) {
          const { f } = task;
          const needsView = position >= footprints.length;
          let postponed = false;
          if (performance.now() - placementTask > 8) {
            await yieldBuild();
            placementTask = performance.now();
          }
          await waitForActive(needsView);
          if (control.signal.aborted) return;
          const name = f.reference || f.libraryId;
          reportProgress(completed, name);
          try {
            // Linked solids already represent the package. Its native models
            // remain available to PCB tools and to a standalone KiCad board.
            if (represented.has(f.id)) continue;
            deferred.delete(f);
            if (!estimates.has(f.id)) addEstimate(f);
            if (!renderingRef.current && onlineFootprintLibrary(f.libraryId))
              throw new ModelNeedsDownload();
            // Overlap one local catalog lookup with the current conversion.
            // Keep model conversions and budget decisions in board order.
            const next = footprints[position + 1];
            if (
              next &&
              next.libraryId !== f.libraryId &&
              !represented.has(next.id) &&
              !onlineFootprintLibrary(next.libraryId) &&
              !details.has(next.libraryId)
            ) {
              const upcoming = readFootprint(next.libraryId);
              void upcoming.catch(() => details.delete(next.libraryId));
            }
            let detail: PreviewFootprint | undefined;
            try {
              detail = await readFootprint(f.libraryId);
            } catch (error) {
              if (f.models === undefined) throw error;
            }
            const official = detail?.models ?? [];
            const assigned = f.models ?? resolveFootprintModels(f, detail!.footprint);
            const bare = !assigned.length && detail && bareAssemblyPackage(detail.footprint);
            if (bare || (assigned.length && assigned.every((model) => model.hidden))) {
              detailed.add(f.id);
              measurement.clear();
              clippingBoundsDirty.current = true;
              const estimate = estimates.get(f.id);
              if (estimate) {
                estimate.visible = false;
                paintModels([estimate]);
              }
              publishModelImport(render);
              continue;
            }
            if (!assigned.length) {
              const [label, severity] = assemblyRuleDefinitions['model-unassigned'];
              issues.push({
                code: 'model-unassigned',
                message: `${name}: ${label}`,
                subject: name,
                footprintId: f.id,
                severity,
              });
              continue;
            }
            for (; task.next < assigned.length; task.next++) {
              const model = assigned[task.next];
              if (model.hidden) continue;
              await waitForActive();
              if (control.signal.aborted) return;
              const index = official.findIndex((m) => modelKey(m.path) === modelKey(model.path));
              if (index < 0 && !projectSource) {
                issues.push({
                  code: 'model-unavailable',
                  message: `${name}: 3D model unavailable`,
                  subject: name,
                  footprintId: f.id,
                  severity: 'warning',
                });
                continue;
              }
              if (instanceCount >= previewBudget.componentInstances)
                throw new ModelPreviewBudgetReached();
              if (index < 0 && !renderingRef.current && !model.path.startsWith('${KIPRJMOD}/'))
                throw new ModelNeedsDownload();
              const template =
                index >= 0
                  ? await loadModel(f.libraryId, index)
                  : await loadAssigned(model.path, f.id, task.next);
              instanceCount++;
              if (control.signal.aborted) return;
              const placed = new THREE.Group(),
                transformed = cloneModelInstance(template, model.opacity),
                location = modelPlacement(f, board.thickness);
              transformed.scale.set(model.scale.x, model.scale.y, model.scale.z);
              transformed.rotation.set(
                -THREE.MathUtils.degToRad(model.rotation.x),
                -THREE.MathUtils.degToRad(model.rotation.y),
                -THREE.MathUtils.degToRad(model.rotation.z),
                'ZYX',
              );
              transformed.position.set(model.offset.x, model.offset.y, model.offset.z);
              placed.add(transformed);
              orderAssembly(placed);
              placed.userData.footprintId = f.id;
              placed.position.set(location.x, location.y, location.z);
              placed.rotation.set(location.flipped ? Math.PI : 0, 0, location.rotation, 'ZYX');
              detailed.add(f.id);
              placed.visible = !represented.has(f.id);
              components.add(placed);
              explodedScene.apply(explodedRef.current);
              measurement.clear();
              clippingBoundsDirty.current = true;
              const estimate = estimates.get(f.id);
              if (estimate) {
                estimate.visible = false;
              }
              const selected = selectionRef.current;
              // A late model can be either highlighted or dimmed. Only repaint
              // its new instance and the estimate it replaces.
              if (selected.footprintFocus?.size || selected.ids.includes(f.id))
                paintModels(estimate ? [estimate, placed] : [placed]);
              publishModelImport(render);
            }
          } catch (e) {
            if (e instanceof ModelNeedsDownload && !needsView) {
              postponed = true;
              packages.push(task);
              continue;
            }
            if (e instanceof ModelPreviewBudgetReached) {
              deferred.clear();
              issues.push({
                code: 'component-preview-budget',
                message:
                  'The detailed component budget was reached. Remaining components use estimated bodies.',
                severity: 'warning',
              });
              break;
            }
            if (!control.signal.aborted) {
              issues.push({
                code: 'model-load',
                message: `${name}: ${(e as Error).message}`,
                subject: name,
                footprintId: f.id,
                severity: 'error',
              });
            }
          } finally {
            if (!postponed) reportProgress(++completed);
          }
        }
        if (control.signal.aborted) return;
        componentsSettled = true;
        completedCheckBasis.current = { board, schematic: schematicRef.current };
        setWarnings([...issues]);
        setStatus('');
        refreshPackages();
        syncRenderImports();
        publishModelImport(render);
      };
      refreshPackages = () => {
        if (control.signal.aborted) return;
        for (const mesh of components.children) {
          const id = mesh.userData.footprintId;
          mesh.visible = !represented.has(id) && !(mesh.userData.estimated && detailed.has(id));
        }
        componentImportFailed = issues.some(
          (issue) =>
            (issue.code === 'model-load' || issue.code === 'model-unavailable') &&
            !!issue.footprintId &&
            !represented.has(issue.footprintId),
        );
        if (!componentsSettled || !deferred.size) return;
        const missing = [...deferred].filter((f) => !represented.has(f.id));
        if (missing.length) void loadPackages(missing).catch(previewFailed);
      };
      await loadPackages(board.footprints);
    })().catch(previewFailed);
    return () => {
      restoreSketchCamera();
      saveView();
      control.abort();
      observer?.disconnect();
      cancelAnimationFrame(frame);
      orbit?.dispose();
      selectionPaint.dispose();
      installedEdges.current = () => [];
      installedFaces.current = () => [];
      playbackBodies.current = null;
      cadScene.dispose();
      previewScene.dispose();
      sketchScene.dispose();
      groundScene.dispose();
      window.clearTimeout(hoverTimer);
      hoverCadEntity.current = () => {};
      disposeModelCadEdgeHighlight(edgeGroup);
      disposeModelCadFaceHighlight(faceGroup);
      operandGhosts.dispose();
      acrylicRims.dispose();
      disposeModelGroup(group);
      templates.forEach(disposeModelGroup);
      textures.forEach((texture) => texture.dispose());
      disposeRenderer();
      renderer?.domElement.remove();
      fit.current = () => {};
      locateFootprint.current = () => {};
      locateSolid.current = () => false;
      searchableSolids.current = () => new Set();
      searchableFootprints.current = () => new Set();
      modelFindBoard.current = null;
      zoom.current = () => {};
      orient.current = () => {};
      redraw.current = () => {};
      highlightModels.current = () => {};
      updateCad.current = () => {};
      updateCadPreview.current = () => {};
      updateCadSketch.current = () => {};
      updateCadEdges.current = () => {};
      retryCadGeometry.current = () => {};
      alignSketchView.current = () => {};
      focusFeature.current = () => {};
      leaveSketchView.current = () => {};
      paintCad.current = () => {};
      pickCad.current = () => null;
      pickCadEdge.current = () => null;
      pickUnselectedCadEdge.current = () => null;
      pickInteraction.current = () => ({ cad: null, footprint: null, board: false });
      measurePoint.current = () => null;
      projectMeasurement.current = () => null;
      delete tagProjection.current.scene;
      measurementScale.current = () => 1;
      readScale.current = () => undefined;
      cadPoint.current = () => null;
      applyDisplay.current = () => {};
      applyMaskColor.current = () => {};
      applyExploded.current = () => {};
      applyProjection.current = () => {};
      applyRenderMode.current = () => {};
      updateActivity.current = () => {};
      exportPNG.current = null;
      updateAnnotationView.current = () => {};
      orbitAnnotation.current = () => {};
      zoomAnnotation.current = () => {};
      pickAnnotation.current = () => null;
      captureAnnotation.current = async () => {
        throw new Error('The 3D preview is not ready.');
      };
    };
  }, [sceneInputs]);
  const selectedFootprint = board.footprints.find((footprint) => selection.includes(footprint.id));
  const componentDeleteBlocked =
    explosionActive ||
    !active ||
    sourcePending ||
    !sidebarVisible ||
    !propertiesExpanded ||
    annotating ||
    cad.selectionBlocked ||
    Boolean(cad.tool) ||
    componentDeleteBusy ||
    !capabilityHost;
  async function removeComponent() {
    if (
      componentDeleteBlocked ||
      componentComposition.current ||
      !selectedFootprint ||
      !capabilityHost
    )
      return;
    const id = selectedFootprint.id;
    setComponentDeleteBusy(true);
    setComponentDeleteError('');
    try {
      await capabilityHost.execute(
        'layout.delete',
        {
          boardId: board.id,
          selection: [{ kind: 'footprint', id }],
        },
        { actor: 'human', expectedRevision: revision },
      );
      setSelection((previous) => previous.filter((selected) => selected !== id));
    } catch (cause) {
      setComponentDeleteError((cause as Error).message);
    } finally {
      setComponentDeleteBusy(false);
    }
  }
  const componentDeleteAction = selectedFootprint && (
    <PropertyDeleteButton
      disabled={componentDeleteBlocked}
      onClick={() => void removeComponent()}
    />
  );
  const interacting = !measuring && !annotating && !cad.tool && !cad.pan;
  const canPickRuleTarget =
    active &&
    visible &&
    !readOnly &&
    !sourcePending &&
    ready &&
    !failed &&
    interacting &&
    !cad.selectionBlocked &&
    !cad.edgeSelection &&
    modelsVisible &&
    modelsSelectable &&
    !explosionActive &&
    board === latestBoard;
  const pickingRuleTarget = canPickRuleTarget && !!ruleTargetPicker;
  const hoverEntities =
    active &&
    visible &&
    ready &&
    !failed &&
    !sourcePending &&
    !explosionActive &&
    !renderEnabled &&
    !ruleTargetPicker &&
    !cad.selectionBlocked &&
    (interacting || cad.tool === 'edges') &&
    cadVisible &&
    cadSelectable &&
    (selectionFilters.edges || selectionFilters.faces) &&
    !!modelCad?.objects.length;
  useEffect(() => {
    hoverCadEntity.current(null);
  }, [hoverEntities, cad.tool, selectionFilters, revision]);
  useLayoutEffect(() => {
    if (!canPickRuleTarget) ruleTargetPicker?.cancel();
  }, [canPickRuleTarget, ruleTargetPicker]);
  const ruleTargetAt = useCallback(
    (point: { x: number; y: number }, picker: ComponentRuleTargetPicker) => {
      const id = pickInteraction.current(point).footprint;
      const target = board.footprints.find((footprint) => footprint.id === id)?.symbolId;
      return target && picker.accepts(target) ? target : null;
    },
    [board.footprints],
  );
  useLayoutEffect(() => {
    const canvas = host.current;
    if (!canvas || !pickingRuleTarget || !ruleTargetPicker) return;
    canvas.style.setProperty('--model-rule-target-cursor', 'default');
    let frame: number | undefined;
    refreshRuleTargetCursor.current = () => {
      if (frame !== undefined || !ruleTargetHover.current) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        const pointer = ruleTargetHover.current;
        if (!pointer) return;
        let cursor = pointer.buttons ? 'grabbing' : 'default';
        if (!pointer.buttons && !pointer.modified) {
          const rect = canvas.getBoundingClientRect();
          const x = pointer.clientX - rect.left;
          const y = pointer.clientY - rect.top;
          if (x >= 0 && x < rect.width && y >= 0 && y < rect.height) {
            const point = { x: (x / rect.width) * 1000, y: (y / rect.width) * 1000 };
            if (ruleTargetAt(point, ruleTargetPicker)) cursor = 'pointer';
          }
        }
        canvas.style.setProperty('--model-rule-target-cursor', cursor);
      });
    };
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      ruleTargetHover.current = null;
      refreshRuleTargetCursor.current = () => {};
      canvas.style.removeProperty('--model-rule-target-cursor');
    };
  }, [pickingRuleTarget, ruleTargetAt, ruleTargetPicker]);
  function updateRuleTargetHover(event: PointerEvent) {
    if (!pickingRuleTarget || event.pointerType === 'touch') return;
    const { clientX, clientY, buttons, altKey, ctrlKey, metaKey, shiftKey } = event;
    ruleTargetHover.current = {
      clientX,
      clientY,
      buttons,
      modified: altKey || ctrlKey || metaKey || shiftKey,
    };
    refreshRuleTargetCursor.current();
  }
  useModelPanelFind(
    host,
    () => {
      if (
        !active ||
        !visible ||
        !ready ||
        failed ||
        readOnly ||
        board !== latestBoard ||
        modelFindBoard.current !== board
      )
        return [];
      const targets: ModelFindTarget[] = [];
      if (modelsVisible && modelsSelectable) {
        const parts = new Map(schematic?.parts.map((part) => [part.id, part]));
        const rendered = searchableFootprints.current();
        for (const footprint of board.footprints) {
          if (
            !rendered.has(footprint.id) &&
            !footprint.pads.some((pad) => pad.type === 'np_thru_hole')
          )
            continue;
          const part = parts.get(footprint.symbolId ?? '');
          targets.push({
            kind: 'footprint',
            id: footprint.id,
            label: part?.ref ?? footprint.reference ?? '',
            details: [part?.value ?? footprint.value ?? '', footprint.libraryId],
          });
        }
      }
      if (cadVisible && selectionFilters.bodies) {
        const rendered = searchableSolids.current();
        for (const object of modelCad?.objects ?? [])
          if (object.opacity > 0 && rendered.has(object.id))
            targets.push({
              kind: 'solid',
              id: object.id,
              label: object.name,
              details: [object.kind],
            });
      }
      return targets;
    },
    (target) => {
      if (sourcePending || !interacting || cad.selectionBlocked || previewNavigationBlocked())
        return;
      if (target.kind === 'solid') {
        if (locateSolid.current(target.id) === true) cad.select(target.id);
      } else {
        cad.select(null);
        setBoardSelected(false);
        setSelection([target.id]);
        locateFootprint.current(target.id);
      }
    },
  );
  const interactionDisabled = cad.selectionBlocked;
  const issueNavigationBlocked =
    sourcePending ||
    !ready ||
    failed ||
    cad.selectionBlocked ||
    Boolean(cad.tool) ||
    (!readOnly && !modelsSelectable);
  function locateModelCheckIssue(id: string) {
    if (!active || issueComposition.current || issueNavigationBlocked || hasOpenOverlay())
      return false;
    if (!board.footprints.some((footprint) => footprint.id === id)) return false;
    if (!readOnly) {
      cad.select(null);
      setBoardSelected(false);
      setAnnotating(false);
      closeMeasurement();
      setModelsVisible(true);
      setSelection([id]);
      showProperties();
    }
    locateFootprint.current(id);
    return true;
  }
  const handledComponentFocus = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      !componentFocus ||
      handledComponentFocus.current === componentFocus.request ||
      !active ||
      componentFocus.board !== board
    )
      return;
    const solid = 'solidId' in componentFocus ? componentFocus : undefined;
    const blocked = solid && changeBlock();
    if (blocked || failed) {
      if (solid) {
        handledComponentFocus.current = solid.request;
        solid.report(blocked ?? 'The Assembly preview is unavailable.');
      }
      return;
    }
    // Workbench removes inert from the editor when it dismisses the opening overlay.
    if (!ready || onSceneSettled) {
      if (solid) {
        solid.report('Loading the Assembly preview…');
        return () => solid.report();
      }
      return;
    }
    handledComponentFocus.current = componentFocus.request;
    if (
      readOnly ||
      sourcePending ||
      cad.selectionBlocked ||
      cad.tool ||
      measuring ||
      annotating ||
      previewNavigationBlocked()
    ) {
      if (solid)
        solid.report('Finish the current Assembly tool or draft before locating this solid.');
      else
        setExportStatus(
          'Finish the current Assembly tool or draft before highlighting a component.',
        );
      return;
    }
    if ('solidId' in componentFocus) {
      if (!cadVisible || !selectionFilters.bodies)
        return componentFocus.report('Show CAD solids and enable Solids selection to locate it.');
      const located = locateSolid.current(componentFocus.solidId);
      if (located === 'loading' && !cadGeometryErrors.document) {
        handledComponentFocus.current = undefined;
        componentFocus.report('Loading the solid…');
        return () => componentFocus.report();
      }
      if (located !== true) return componentFocus.report('The solid preview is unavailable.');
      cad.select(componentFocus.solidId);
      componentFocus.report();
      host.current?.focus({ preventScroll: true });
      return;
    }
    const assigned = new Set(board.footprints.map(({ id }) => id));
    const ids = (componentFocus.footprintIds ?? [componentFocus.footprintId]).filter((id) =>
      assigned.has(id),
    );
    if (!ids.length) return;
    cad.select(null);
    setBoardSelected(false);
    if (modelsVisible && modelsSelectable) setSelection(ids);
    else
      setExportStatus(
        'Component located. Show models and enable component selection to display its highlight.',
      );
    locateFootprint.current(ids);
    host.current?.focus({ preventScroll: true });
  }, [
    componentFocus,
    onSceneSettled,
    board,
    active,
    ready,
    failed,
    readOnly,
    sourcePending,
    cad.selectionBlocked,
    cad.tool,
    measuring,
    annotating,
    cadVisible,
    selectionFilters.bodies,
    shapeVersion,
    cadGeometryErrors.document,
    modelsVisible,
    modelsSelectable,
  ]);
  const canRecheckModels =
    active &&
    !readOnly &&
    !sourcePending &&
    !cad.selectionBlocked &&
    !cad.tool &&
    !measuring &&
    !annotating &&
    (failed || !!(ready && !status && !linkedCadPending));
  useImperativeHandle(
    modelCheckRecheck,
    () => () => {
      if (!canRecheckModels) return false;
      completedCheckBasis.current = null;
      setStatus('Loading 3D board…');
      setRetry((current) => current + 1);
      return true;
    },
    [canRecheckModels],
  );
  useEffect(() => {
    const complete =
      completedCheckBasis.current?.board === board &&
      completedCheckBasis.current?.schematic === schematic &&
      !linkedCadPending &&
      !status;
    onModelChecksChange?.({
      board,
      schematic,
      modelCad,
      issues: modelCheckIssues,
      state: failed ? 'error' : complete ? 'ready' : 'loading',
      complete: !failed && complete,
      canLocate: !issueNavigationBlocked && complete,
      canRecheck: canRecheckModels,
    });
  }, [
    onModelChecksChange,
    board,
    schematic,
    modelCad,
    linkedCadPending,
    modelCheckIssues,
    failed,
    status,
    issueNavigationBlocked,
    canRecheckModels,
  ]);
  const lastCheckFocus = useRef<ModelCheckFocus | null>(null);
  useEffect(() => {
    if (!modelCheckFocus) {
      lastCheckFocus.current = null;
      return;
    }
    if (
      modelCheckFocus === lastCheckFocus.current ||
      modelCheckFocus.board !== board ||
      !active ||
      status
    )
      return;
    if (locateModelCheckIssue(modelCheckFocus.footprintId))
      lastCheckFocus.current = modelCheckFocus;
  }, [modelCheckFocus, board, active, status, issueNavigationBlocked]);
  function activateInteraction() {
    cad.clear();
    setAnnotating(false);
    closeMeasurement();
  }
  function activateAnnotation() {
    setAnnotating(true);
    closeMeasurement();
  }
  const drawingSketch = cad.sketchPhase === 'sketch';
  const pointerTool = Boolean(
    drawingSketch || (cad.tool && cad.tool !== 'machine' && cad.tool !== 'sketch'),
  );
  const renderBlocked = renderEnabled && (renderImportStatus === 'cad-error' || renderImportStatus === 'component-error');
  const modelError = failed ? status
    : cadGeometryErrors.preview || cadGeometryErrors.document ||
      (renderBlocked ? 'Component model import failed.' : '');
  const errorMessage = renderError || (renderBlocked ? 'Render blocked by model import. ' : '') + modelError;
  const operationErrors = useOperationErrors();
  const renderWorking =
    renderEnabled &&
    (renderLoading ||
      renderProgress.target === 0 ||
      renderProgress.samples < renderProgress.target);
  const waitingForComponents = renderEnabled && renderImportStatus === 'components';
  const waitingForCad = renderEnabled && renderImportStatus === 'cad';
  const loadingComponents =
    !exportStatus &&
    (waitingForComponents ||
      (!waitingForCad && !renderWorking && !exporting && ready && !failed && status === componentLoadingStatus));
  const inlineStatus = readOnly || !statusBar;
  const statusFeedback = loadingComponents ? (
    <ModelLoadingStatus
      progress={loadingProgress}
      update={updateLoadingProgress}
      inline={inlineStatus}
      waitingForRender={waitingForComponents}
    />
  ) : exportStatus ? (
    <span className="pcb-model-status" role="status">
      {exportStatus}
    </span>
  ) : waitingForCad ? (
    <span className="pcb-model-status" data-model-render-status role="status">
      Waiting for CAD model import…
    </span>
  ) : renderWorking ? (
    <span className="pcb-model-status" data-model-render-status role="status">
      {renderLoading || renderProgress.target === 0
        ? 'Preparing render…'
        : `${exporting ? 'Rendering image' : 'Rendering'} · ${renderProgress.samples} / ${renderProgress.target}`}
    </span>
  ) : exporting ? (
    <span className="pcb-model-status" role="status">
      Exporting image…
    </span>
  ) : status && !failed && ready ? (
    <span role="status" className="pcb-model-status">
      {status}
    </span>
  ) : null;
  const contextHasSelection = Boolean(selection.length || boardSelected || cad.selection.length);
  const boardPropertiesActive =
    active &&
    boardSelected &&
    sidebarVisible &&
    propertiesExpanded &&
    !sourcePending &&
    !annotating &&
    !cad.tool &&
    ready &&
    !failed &&
    !cad.selectionBlocked;
  const contextToolActive = Boolean(cad.tool || cad.pan || measuring || annotating);
  const contextActions: CanvasMenuAction[] = measuring || annotating ? [] : [...cad.contextActions];
  if (interacting && selectedFootprint && selection.length === 1 && getComponentActions)
    contextActions.push(...getComponentActions(selectedFootprint.id));
  if (interacting && selectedFootprint && selection.length === 1)
    contextActions.push({
      id: 'delete-component',
      group: 'remove',
      label: 'Delete component',
      icon: Trash2,
      destructive: true,
      disabled: componentDeleteBlocked,
      run: removeComponent,
    });
  if (measuring || annotating)
    contextActions.push({
      id: 'cancel',
      group: 'tool',
      label: 'Cancel tool',
      icon: X,
      run: () => {
        setAnnotating(false);
        closeMeasurement();
      },
    });
  const modeActions = !readOnly && visible && canvasModes && (
    <CanvasModeSwitch
      interacting={interacting}
      annotating={annotating}
      interactionDisabled={interactionDisabled}
      annotationDisabled={annotationDisabled || cad.selectionBlocked}
      historyDisabled={cad.selectionBlocked}
      drawing="3d"
      onInteraction={activateInteraction}
      onAnnotation={activateAnnotation}
    />
  );
  const preview = (
    <section
      ref={surface}
      className="pcb-model-preview"
      aria-label="3D board preview"
      data-model-theme={darkCanvas ? 'dark' : 'light'}
      data-read-only={readOnly || undefined}
    >
      <div
        className="model-editor-body"
        onKeyDownCapture={(event) => {
          if (!readOnly && featureWorkspace && !hasOpenOverlay())
            cad.handleDraftHistory(event, pressedPointers.current.size > 0);
        }}
        onFocusCapture={(event) => {
          if (cad.tool && !host.current?.contains(event.target as Node))
            placementPointer.current = null;
        }}
      >
        <div className="model-drawing-region editor-drawing-region">
          {!readOnly && (
            <div
              ref={bindToolbarWheel}
              className="editor-toolbar pcb-object-toolbar"
              role="group"
              aria-label="Assembly tools"
            >
              {cad.toolbar}
            </div>
          )}
          <div
            className="pcb-object-stage"
            style={
              { '--model-copper-opacity': highlightOpacity(transparency.copper) } as CSSProperties
            }
          >
            {!onSceneSettled && !ready && !failed && (
              <div className="model-loading-overlay">
                <WorkspaceLoading panel detail={projectTitle} label="Preparing 3D board geometry" />
              </div>
            )}
            {!readOnly &&
              (featureWorkspace ? (
                <ModelFeatureWorkspace
                  tools={cad.sheetTools}
                  settings={cad.toolProperties}
                  measure={cad.ruler.panel}
                  settingsHidden={cad.settingsHidden}
                  drawing={drawingSketch}
                />
              ) : (
                cad.toolProperties
              ))}
            {!readOnly && (
              <ModelCadOverlay cad={cad} projection={sketchProjection} active={active} />
            )}
            <CadError message={errorMessage} render={!!renderError || renderBlocked} />
            {!readOnly && cad.error}
            {operationErrors.notice}
            <div
              className="pcb-model-canvas"
              data-render-target={renderEnabled ? renderSettings.samples : undefined}
              ref={host}
              aria-label="Interactive 3D board"
              tabIndex={0}
              data-models-selectable={modelsSelectable}
              data-rule-target-pick={pickingRuleTarget || undefined}
              data-cad-tool={cad.activeTool}
              data-cad-selected-edges={cad.edgeSelection?.ids.length ?? 0}
              data-cad-selection-count={cad.selection.length}
              data-cad-delete-available={
                !readOnly &&
                !sourcePending &&
                !measuring &&
                !cad.tool &&
                !cad.selectionBlocked &&
                cad.selectedBodyIds.length === 1
                  ? 'true'
                  : undefined
              }
              data-sketch-plane={cad.sketch?.plane}
              data-sketch-phase={cad.sketchPhase ?? undefined}
              style={{
                cursor: pickingRuleTarget
                  ? 'var(--model-rule-target-cursor, default)'
                  : measuring || pointerTool || cad.labelPick
                    ? 'crosshair'
                    : cad.pan
                      ? 'grab'
                      : undefined,
              }}
              onPointerDownCapture={(e) => {
                hoverCadEntity.current(null);
                if (readOnly) {
                  if (previewNavigationBlocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                  } else e.currentTarget.focus({ preventScroll: true });
                  return;
                }
                if (active && !annotating && !hasOpenOverlay())
                  pressedPointers.current.add(e.pointerId);
                if (e.button !== 0 || !active || annotating || hasOpenOverlay()) return;
                e.currentTarget.focus({ preventScroll: true });
                selectionPointer.current = {
                  id: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  moved: false,
                  ruleTargetPicker: pickingRuleTarget ? ruleTargetPicker : undefined,
                  labelPick: cad.labelPick,
                };
                if (drawingSketch) {
                  (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.down(
                    cadPoint.current({ ...canvasPoint(e), altKey: e.altKey }),
                    measurementScale.current() * 8,
                  );
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.preventDefault();
                }
              }}
              onPointerMoveCapture={(e) => {
                if (readOnly) return;
                updateRuleTargetHover(e.nativeEvent);
                if (hoverEntities && !e.buttons && e.pointerType !== 'touch')
                  hoverCadEntity.current({ ...canvasPoint(e), altKey: e.altKey });
                if (measuring && active && !hasOpenOverlay()) {
                  measurementPointer.current = { ...canvasPoint(e), snap: !e.altKey };
                  if (e.buttons === 0) {
                    measurement.move(measurePoint.current(measurementPointer.current, !e.altKey));
                  }
                }
                if (
                  pointerTool &&
                  cad.tool !== 'edges' &&
                  cad.tool !== 'boolean' &&
                  active &&
                  !annotating
                ) {
                  if (e.buttons === 0 || placementPointer.current)
                    placementPointer.current = {
                      clientX: e.clientX,
                      clientY: e.clientY,
                      altKey: e.altKey,
                    };
                  if (e.buttons === 0 || (drawingSketch && (e.buttons & 1) !== 0))
                    cad.canvasMove(cadPoint.current({ ...canvasPoint(e), altKey: e.altKey }));
                }
                const pointer = selectionPointer.current;
                if (
                  pointer?.id === e.pointerId &&
                  Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 4
                )
                  pointer.moved = true;
              }}
              onPointerUpCapture={(e) => {
                if (readOnly) return;
                pressedPointers.current.delete(e.pointerId);
                updateRuleTargetHover(e.nativeEvent);
                if (cad.tool) redraw.current();
                const pointer = selectionPointer.current;
                selectionPointer.current = null;
                if (
                  drawingSketch &&
                  e.button === 0 &&
                  pointer?.id === e.pointerId &&
                  !pointer.ruleTargetPicker &&
                  !ruleTargetPicker
                ) {
                  (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.up(
                    cadPoint.current({ ...canvasPoint(e), altKey: e.altKey }),
                  );
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  return;
                }
                if (
                  e.button !== 0 ||
                  !pointer ||
                  pointer.id !== e.pointerId ||
                  pointer.moved ||
                  Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 4 ||
                  !active ||
                  annotating ||
                  hasOpenOverlay()
                )
                  return;
                const point = canvasPoint(e);
                if (pointer.ruleTargetPicker || ruleTargetPicker) {
                  const picker = pointer.ruleTargetPicker;
                  if (
                    pickingRuleTarget &&
                    picker &&
                    picker === ruleTargetPicker &&
                    !e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey
                  ) {
                    const target = ruleTargetAt(point, picker);
                    if (target) picker.select(target);
                  }
                  return;
                }
                if (pointer.labelPick || cad.labelPick) {
                  const pick = pointer.labelPick;
                  if (
                    pick &&
                    pick === cad.labelPick &&
                    !e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey
                  ) {
                    const hit = pickCad.current(point);
                    if (hit?.id === pick.id && Math.abs(hit.local.z - pick.top) < 0.001) {
                      cad.cancelLabelPick();
                      pick.place(hit.local.x, hit.local.y);
                    }
                  }
                  return;
                }
                if (measuring) {
                  measurement.place(measurePoint.current(point, !e.altKey));
                  return;
                }
                if (!cad.tool && cad.pan) return;
                if (cad.tool === 'sketch') return;
                if (cad.tool === 'boolean') {
                  const hit = pickInteraction.current(point).cad;
                  if (hit)
                    cad.selectGeometry(
                      { kind: 'body', objectId: hit.id },
                      e.shiftKey || isCommandModifier(e),
                    );
                  return;
                }
                if (cad.tool === 'edges') {
                  if (cad.edgeSelection) {
                    cad.toggleEdge(pickCadEdge.current(point));
                  } else {
                    const hit = pickInteraction.current(point).cad;
                    if (hit)
                      cad.pickEdgeTarget(hit.id, pickCadEdge.current(point, hit.id) ?? undefined);
                    else {
                      const edge = pickUnselectedCadEdge.current(point);
                      if (edge) cad.pickEdgeTarget(edge.id, edge.edgeId);
                    }
                  }
                  return;
                }
                if (cad.tool) {
                  void cad.canvasClick(cadPoint.current(point));
                  return;
                }
                if (cad.pan || cad.selectionBlocked) return;
                const { picked, geometry } = pickCadEntity(point, e.altKey, true);
                setBoardSelected(false);
                if (geometry || picked.cad) {
                  cad.selectGeometry(geometry, e.shiftKey || isCommandModifier(e));
                  return;
                }
                cad.select(null);
                if (!modelsSelectable) return;
                if (picked.board && !picked.footprint) {
                  setSelection([]);
                  setBoardSelected(true);
                  showProperties();
                  return;
                }
                const id = picked.footprint;
                setSelection((previous) =>
                  applySelection(previous, id ? [id] : [], selectionMode(e)),
                );
                if (id) showProperties();
              }}
              onPointerCancel={(e) => {
                if (readOnly) return;
                ruleTargetHover.current = null;
                if (pickingRuleTarget)
                  e.currentTarget.style.setProperty('--model-rule-target-cursor', 'default');
                if (drawingSketch)
                  (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.cancelPointer();
                pressedPointers.current.delete(e.pointerId);
                selectionPointer.current = null;
              }}
              onLostPointerCapture={(e) => {
                if (readOnly) return;
                if (drawingSketch)
                  (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.cancelPointer();
                pressedPointers.current.delete(e.pointerId);
                selectionPointer.current = null;
              }}
              onDoubleClick={(e) => {
                if (readOnly) return;
                if (!drawingSketch || !active || annotating || hasOpenOverlay()) return;
                e.preventDefault();
                if (!cad.ruler.mode) cad.sketchInput.current?.closeProfile?.();
              }}
              onPointerLeave={(e) => {
                hoverCadEntity.current(null);
                if (readOnly) return;
                ruleTargetHover.current = null;
                if (pickingRuleTarget)
                  e.currentTarget.style.setProperty('--model-rule-target-cursor', 'default');
                placementPointer.current = null;
                measurementPointer.current = null;
                if (measuring) measurement.move(null);
                if (drawingSketch && !e.buttons) cad.canvasMove(null);
              }}
              onWheelCapture={(e) => {
                if (readOnly) {
                  if (previewNavigationBlocked()) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                  return;
                }
                if (
                  !pointerTool ||
                  !active ||
                  annotating ||
                  hasOpenOverlay() ||
                  !placementPointer.current
                )
                  return;
                placementPointer.current = {
                  clientX: e.clientX,
                  clientY: e.clientY,
                  altKey: e.altKey,
                };
              }}
              onKeyDown={(e) => {
                if (
                  e.defaultPrevented ||
                  e.nativeEvent.isComposing ||
                  e.nativeEvent.keyCode === 229 ||
                  (e.target instanceof HTMLElement &&
                    (e.target.isContentEditable || e.target.closest('input, textarea, select'))) ||
                  (e.key !== 'Escape' && pressedPointers.current.size > 0)
                )
                  return;
                if (readOnly) {
                  if (
                    active &&
                    ready &&
                    !failed &&
                    !previewNavigationBlocked() &&
                    (e.code === 'Space' || e.key === ' ') &&
                    !e.altKey &&
                    !e.ctrlKey &&
                    !e.metaKey &&
                    !e.shiftKey
                  ) {
                    e.preventDefault();
                    if (!e.repeat) fit.current();
                  }
                  return;
                }
                if (ruleTargetPicker) return;
                if (cad.labelPick) {
                  if (e.key === 'Escape' && active && !hasOpenOverlay()) {
                    e.preventDefault();
                    cad.cancelLabelPick();
                  }
                  return;
                }
                if (measuring && e.key !== ' ' && e.code !== 'Space') {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (measurement.getSnapshot().start) measurement.clear();
                    else closeMeasurement();
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    measurement.confirm();
                  }
                  return;
                }
                if (
                  active &&
                  ready &&
                  !failed &&
                  !hasOpenOverlay() &&
                  (e.code === 'Space' || e.key === ' ') &&
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey
                ) {
                  e.preventDefault();
                  if (!e.repeat) focusFeature.current(true);
                  return;
                }
                if (active && !hasOpenOverlay() && cad.keyDown(e)) {
                  if (e.key === 'Escape' && !cad.tool && !cad.pan) {
                    setSelection([]);
                    setBoardSelected(false);
                  }
                  e.preventDefault();
                  return;
                }
                if (e.key === 'Escape' && active && !hasOpenOverlay()) {
                  e.preventDefault();
                  setSelection([]);
                  setBoardSelected(false);
                }
              }}
            />
            {inspectTags && ready && !failed && footprintFocus && (
              <ModelTagDrawing
                board={board}
                parts={schematic?.parts}
                paths={routes.paths}
                whole={routes.whole}
                hiddenNets={routes.hiddenNets}
                members={footprintFocus}
                projection={tagProjection}
                exploded={explosionActive}
                copperVisible={boardDisplay.copper}
                modelsVisible={modelsVisible}
              />
            )}
            {!readOnly && measuring && (
              <>
                <MeasurementReadout
                  measurement={measurement}
                  spatial
                  showAngles={false}
                  onClose={closeMeasurement}
                />
                <ModelMeasurementDrawing
                  measurement={measurement}
                  project={projectMeasurement}
                  redraw={redrawMeasurement}
                  unitsPerPixel={measurementScale}
                />
              </>
            )}
            {!readOnly && annotationsOpened && schematic && annotationProps && (
              <PCB3DAnnotations
                board={board}
                schematic={schematic}
                modelCad={modelCad}
                active={active && annotating && ready && !failed && !annotationProps.disabled}
                view={annotationView}
                {...annotationProps}
                pick={(point) => pickAnnotation.current(point)}
                onOrbit={(dx, dy) => orbitAnnotation.current(dx, dy)}
                onZoom={(event) => zoomAnnotation.current(event)}
                captureImage={(...args) => captureAnnotation.current(...args)}
                onExit={() => setAnnotating(false)}
                onSelection={selectAnnotation}
              />
            )}
            {!readOnly && (
              <CanvasContextMenu
                target={host}
                active={active && !pickingRuleTarget}
                identity={revision || board}
                onError={setExportStatus}
                actions={[
                  ...contextActions,
                  ...(!contextToolActive && !contextHasSelection
                    ? ([
                        {
                          id: 'fit',
                          group: 'view',
                          label: 'Fit 3D board',
                          icon: Maximize,
                          disabled: !ready || failed,
                          run: () => fit.current(),
                        },
                        {
                          id: 'actual-size',
                          group: 'view',
                          label: 'Actual size',
                          icon: Maximize,
                          disabled: !ready || failed,
                          run: () => zoom.current(null),
                        },
                        {
                          id: 'zoom-in',
                          group: 'view',
                          label: 'Zoom in',
                          icon: Plus,
                          disabled: !ready || failed,
                          run: () => zoom.current(1.2),
                        },
                        {
                          id: 'zoom-out',
                          group: 'view',
                          label: 'Zoom out',
                          icon: Minus,
                          disabled: !ready || failed,
                          run: () => zoom.current(1 / 1.2),
                        },
                        {
                          id: 'export',
                          group: 'export',
                          label: 'Export image',
                          icon: ImageDown,
                          disabled: !ready || exporting || failed,
                          run: async () => {
                            try {
                              await saveImage();
                            } catch (error) {
                              setExportStatus((error as Error).message);
                            }
                          },
                        },
                        {
                          id: 'isometric',
                          group: 'orientation',
                          label: 'Isometric view',
                          icon: Box,
                          disabled: !ready || failed,
                          run: () => orient.current('isometric'),
                        },
                        {
                          id: 'top',
                          group: 'orientation',
                          label: 'Top view',
                          icon: Box,
                          disabled: !ready || failed,
                          run: () => orient.current('top'),
                        },
                      ] satisfies CanvasMenuAction[])
                    : []),
                ]}
              />
            )}
            {ready && !failed && <ModelSpatialScale update={updateScale} read={readScale} />}
            {readOnly && !!modelCheckIssues.length && (
              <div className="model-canvas-controls">
                <details
                  className="pcb-model-issues"
                  onCompositionStart={() => {
                    issueComposition.current = true;
                  }}
                  onCompositionEnd={() => {
                    issueComposition.current = false;
                  }}
                  onKeyDown={(event) => {
                    if (
                      issueComposition.current ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                  onKeyUp={(event) => {
                    if (
                      issueComposition.current ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                >
                  <summary>
                    {modelErrorCount} {modelErrorCount === 1 ? 'error' : 'errors'} ·{' '}
                    {modelWarningCount} {modelWarningCount === 1 ? 'warning' : 'warnings'}
                  </summary>
                  <ul>
                    {modelCheckIssues.map((w, i) => (
                      <li key={i} data-severity={w.severity}>
                        {w.footprintId ? (
                          <button
                            type="button"
                            className="model-issue-locate"
                            aria-label={`Locate ${w.message}`}
                            disabled={
                              !active ||
                              issueNavigationBlocked ||
                              !board.footprints.some((f) => f.id === w.footprintId)
                            }
                            onClick={() => locateModelCheckIssue(w.footprintId!)}
                          >
                            {w.message}
                          </button>
                        ) : (
                          w.message
                        )}
                      </li>
                    ))}
                  </ul>
                  {readOnly && (
                    <button className="secondary" onClick={() => setRetry((n) => n + 1)}>
                      Retry component models
                    </button>
                  )}
                </details>
              </div>
            )}
            {(inlineStatus || loadingComponents) && !errorMessage && statusFeedback}
          </div>
          {!readOnly && rulePanel}
          {!readOnly &&
            statusBar &&
            cloneElement(statusBar, {
              center: errorMessage || loadingComponents ? null : statusFeedback,
              modeActions,
            })}
          {!statusBar && modeActions && (
            <EditorStatusBar
              mode={annotating ? 'Annotation mode' : 'Interaction mode'}
              modeActions={modeActions}
              status=""
            />
          )}
        </div>
        {!readOnly && (
          <InspectorResize
            target={propertiesDock}
            size={inspectorSize}
            onResize={setInspectorSize}
            label="assembly properties"
            axes={['width']}
            gutter
            hidden={!sidebarVisible}
            minWidth={280}
            bounds={() => editorDockResizeBounds(propertiesDock.current?.parentElement)}
          />
        )}
        {!readOnly && (
          <aside
            ref={propertiesDock}
            className="model-properties-dock editor-sidebar-sections"
            aria-label="Assembly sidebar"
            data-sketch-workspace={drawingSketch || undefined}
            data-feature-workspace={!!cad.sketchPhase || undefined}
            hidden={!sidebarVisible}
            style={{ width: inspectorSize.width }}
          >
            <EditorDisplayDrawer
              label="Properties"
              className="editor-properties-drawer"
              headerActions={
                cad.sketchPhase &&
                (cad.inspecting || boardSelected || (selectedFootprint && schematic)) ? (
                  <ModelPropertyReference />
                ) : undefined
              }
              open={propertiesExpanded}
              onOpenChange={setPropertiesExpanded}
            >
              {cad.panel}
              <section
                className="model-properties-content model-board-properties"
                aria-label="Board properties"
                hidden={!boardSelected || cad.inspecting}
                inert={!!cad.tool || undefined}
              >
                <AssemblyProperties>
                  <NumberField
                    label="Board thickness (mm)"
                    value={board.thickness}
                    min={0.1}
                    max={20}
                    active={boardPropertiesActive}
                    onRequestSave={onRequestSave}
                    disabled={!onBoardThicknessChange}
                    onCommit={(thickness) => onBoardThicknessChange?.(board, thickness) ?? false}
                  />
                  <SolderMaskColorField
                    value={maskColor}
                    defaultValue={defaultMaskColor}
                    disabled={!boardPropertiesActive}
                    onChange={(color) =>
                      setMaskOverride(color === defaultMaskColor ? undefined : color)
                    }
                  />
                </AssemblyProperties>
              </section>
              {!cad.inspecting && !boardSelected && (
                <section
                  className="model-properties-content"
                  aria-label={selectedFootprint ? 'Component properties' : 'Assembly properties'}
                  onCompositionStart={() => {
                    componentComposition.current = true;
                  }}
                  onCompositionEnd={() => {
                    componentComposition.current = false;
                  }}
                >
                  <div className="model-properties-body">
                    {selectedFootprint ? (
                      schematic ? (
                        <ComponentProperties
                          tabAction={componentDeleteAction}
                          locked={!!cad.tool}
                          footprint={selectedFootprint}
                          schematic={schematic}
                          active={active && !sourcePending && sidebarVisible && !explosionActive}
                          resetKey={active}
                          snap={(value) => value}
                          onFootprint={(footprint) =>
                            onFootprintChange?.(board, footprint) ?? false
                          }
                          onSavePartProperties={onSavePartProperties}
                          capabilityHost={capabilityHost}
                          fileId={fileId}
                          projectSource={projectSource}
                          getRevision={getRevision}
                          onPickRuleTarget={canPickRuleTarget ? onPickRuleTarget : undefined}
                          onRequestSave={onRequestSave}
                        />
                      ) : (
                        <>
                          <PropertyActionRow action={componentDeleteAction} />
                          <p>Component schematic is unavailable.</p>
                        </>
                      )
                    ) : drawingSketch ? (
                      <SketchHint sketch={cad.sketch} />
                    ) : (
                      <PropertiesEmptyState icon={AssemblyIcon}>
                        {selectionFilters.bodies || cad.tool
                          ? propertyHints.assembly
                          : !cadVisible
                            ? 'Show CAD solids in Objects to pick their geometry.'
                            : selectionFilters.edges
                              ? selectionFilters.faces
                                ? 'Pick a face, a straight edge or a curved edge.'
                                : 'Pick a straight edge, an arc or a circular rim.'
                              : selectionFilters.faces
                                ? 'Pick a face on a CAD solid.'
                                : 'Enable a type in Selection to pick geometry.'}
                      </PropertiesEmptyState>
                    )}
                    {componentDeleteError && <CadError message={componentDeleteError} />}
                  </div>
                </section>
              )}
            </EditorDisplayDrawer>
            {drawingSketch && cad.profileDock}
            {cad.profileWorkspace && (
              <SketchDisplayPanel
                visible={drawingSketch}
                grid={gridSettings}
                references={sketchReferences}
                onReferences={setSketchReferences}
              />
            )}
            <ModelDisplayPanel
              modeling={!!cad.sketchPhase}
              board={board}
              routes={routes}
              initialExplosion={explodedRef.current}
              onExplodedChange={changeExplosion}
              explodedDisabled={cad.selectionBlocked || Boolean(cad.tool)}
              ready={ready && !failed}
              orthographic={orthographic}
              onOrthographicChange={setOrthographic}
              renderEnabled={renderEnabled}
              renderLoading={renderLoading}
              renderDisabled={Boolean(cad.tool || cad.preview || cad.selectionBlocked)}
              onRenderChange={(enabled) => {
                setRenderError('');
                setExportStatus('');
                setRenderLoading(enabled);
                setRenderEnabled(enabled);
              }}
              cadVisible={cadVisible}
              cadColors={cadColors}
              onCadVisibleChange={(visible) => {
                setCadVisible(visible);
                if (!visible && !featureWorkspace) cad.clear();
              }}
              modelsVisible={modelsVisible}
              onModelsVisibleChange={setModelsVisible}
              boardDisplay={boardDisplay}
              maskColor={maskColor}
              onBoardDisplayChange={setBoardDisplay}
              referencePlaneVisible={referencePlaneVisible}
              onReferencePlaneVisibleChange={setReferencePlaneVisible}
              filters={selectionFilters}
              selectionDisabled={cad.selectionBlocked || featureWorkspace}
              onFiltersChange={changeModelFilters}
              onView={(view) => orient.current(view)}
            />
          </aside>
        )}
      </div>
    </section>
  );
  return (
    <OperationErrors.Provider value={operationErrors.publish}>{preview}</OperationErrors.Provider>
  );
}

export default memo(PCBModelPreview, (previous, next) => {
  const previouslyHidden = (previous.visible ?? previous.active ?? true) === false;
  const remainsHidden = (next.visible ?? next.active ?? true) === false;
  // The first hide still cancels tools and pauses the scene. Hidden editors have
  // no document/capability ownership; the next visible render receives all latest
  // props before editing resumes, including Source and expected-revision guards.
  if (
    previouslyHidden && remainsHidden && previous.active === next.active &&
    previous.preparing === next.preparing && (!next.preparing || previous.board === next.board)
  ) return true;
  const keys = Object.keys(previous) as (keyof typeof previous)[];
  return (
    keys.length === Object.keys(next).length &&
    keys.every((key) => Object.is(previous[key], next[key]))
  );
});
