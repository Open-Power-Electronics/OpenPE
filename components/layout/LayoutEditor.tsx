'use client';
import { flushSync } from 'react-dom';
import { OperationNotice } from '../OperationNotice';
import CanvasModeSwitch, { CanvasHistory, type CanvasModes } from '../CanvasModeSwitch';
import PropertyDeleteButton from '../PropertyDeleteButton';
import usePanelFindCanvas, { panelFindCanvasView } from '../usePanelFindCanvas';
import { highlightedDrawingView } from '../drawing/highlight-view';
import { layoutWheelScale, resizeDrawingView } from '@/lib/drawing-viewport';
import { pointBounds } from '@/lib/point-bounds';
import { loadLibraryFootprint } from '@/lib/library/package';
import { componentPinCount, onlineFootprintLibrary } from '@/lib/library/catalog';
import type { FootprintSource } from '@/lib/pcb/sync';

import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction,
  type RefObject,
  type ComponentProps,
  type CSSProperties,
} from 'react';
import {
  CircuitBoard,
  CopyPlus,
  Cpu,
  Droplet,
  ImageDown,
  FlipHorizontal2,
  LockKeyhole,
  LockKeyholeOpen,
  Maximize,
  Minus,
  Move,
  PaintBucket,
  Plus,
  RotateCw,
  Route,
  Ruler,
  Radius,
  Square,
  Trash2,
  Type,
  Pentagon,
  Scan,
  X,
} from 'lucide-react';
import CanvasContextMenu, { type CanvasMenuAction } from '../CanvasContextMenu';
import CanvasPlanarScale from '../CanvasPlanarScale';
import { pointerGuideStroke } from '../pointer-guide-stroke';
import { FootprintIcon, ThroughViaIcon, TrackIcon } from '../EditorIcons';
import { bindToolbarWheel } from '../toolbar-scroll';
import { guardButtonActivation } from '../button-activation';
import LayoutRegionFilletDialog from './LayoutRegionFilletDialog';
import LayoutTeardropSettings from './LayoutTeardropSettings';
import LayoutToolSheet from './LayoutToolSheet';
import type { PCBRegionTarget } from '@/lib/pcb/region-fillet';
import { MeasurementDrawing, MeasurementReadout } from '../CanvasMeasurement';
import { createCanvasMeasurement } from '@/lib/canvas-measurement';
import { pcbLockObject, setPCBLocked } from '@/lib/pcb/lock';
import { nearestMeasurementAnchor, pcbMeasurementAnchors } from '@/lib/pcb/measurement';
import PropertiesEmptyState, { propertyHints } from '../PropertiesEmptyState';
import { type Circuit, type Point, uid } from '@/lib/circuit';
import { defaultLayoutGridSpacing } from '@/lib/layout-grid';
import {
  defaultLeftButtonDrag,
  footprintPressCanDrag,
  pointerDragsObject,
  type LeftButtonDrag,
} from '@/lib/selection-drag';
import { layoutGridMetrics } from '@/lib/drawing-grid';
import { flushLayoutCamera } from '@/lib/layout-camera-presentation';
import { createLayoutCameraTrackTargets } from './layout-camera-targets';
import {
  choosePCBPointCandidate,
  pcbFootprintDragTarget,
  defaultPCBSelectionFilters,
  mergePCBSelection,
  pcbGraphicSelectionEligible,
  pcbSelectionEligible,
  pcbZoneSelectionEligible,
  selectPCBPadPoint,
  selectPCBPoint,
  selectPCBTrackPoint,
  selectPCBRectangle,
  type PCBSelectionFilters,
  type PCBSelectionMode,
} from '@/lib/pcb/selection';
import { expandPCBTrackSelection } from '@/lib/pcb/track-selection';
import {
  previewConstrainedPCBTrackDrag,
  type PCBTrackDragPreview,
} from '@/lib/pcb/routing/track-drag';
import { createPCBTrackJointDrag } from '@/lib/pcb/routing/track-joint-drag';
import { connectedPCBDragKind, createPCBInteractiveDrag } from '@/lib/pcb/routing/interactive-drag';
import { suggestPCBPlacement } from '@/lib/pcb/placement-suggestion';
import {
  findPCBRectangle,
  pcbRectangleDragBounds,
  resizePCBRectangle,
  type PCBRectangle,
  type PCBRectangleHandle,
} from '@/lib/pcb/outline-resize';
import {
  invalidatePCBFill,
  resolvePCBGraphic,
  type PCB,
  type Footprint,
  hasNativePCBPadPruning,
  hasNativePCBTeardrops,
  hasPCBTrackMask,
  hasNativePCBPadMachining,
  type CopperLayer,
  type BoardLayer,
} from '@/lib/pcb/board';
import { padCopperLayers, type Airwire } from '@/lib/pcb/connectivity';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from '@/lib/project/immutable';
import { MAX_NATIVE_PCB_NODES, MAX_PROJECT_BYTES } from '@/lib/project/size-limits';
import { createPCBRouter } from '@/lib/pcb/routing/router';
import { pcbRouteIssue, preparePCBRoute } from '@/lib/pcb/routing/route-edit';
import { createPCBViaValidator } from '@/lib/pcb/routing/via-routing';
import { pcbViaCopperLayers } from '@/lib/pcb/native-via';
import { insidePolygon } from '@/lib/pcb/collision';
import {
  createPCBRouteAnchorResolver,
  type PCBRouteAnchorResult,
} from '@/lib/pcb/routing/route-anchor';
import {
  defaultPCBDisplay,
  pcbActiveLayerPaintOrder,
  pcbDisplayBounds,
  pcbDisplayLayers,
  pcbFootprintBodyBounds,
  pcbLayerColor,
  pcbPadDisplayLayers,
  pcbDisplayLayerPaintOrder,
  type PCBDisplay,
} from '@/lib/pcb/display';
import { padReach } from '@/lib/pcb/custom-pad';
import { pcbReferenceImages } from '@/lib/pcb/reference-image';
import { pcbBarcodes } from '@/lib/pcb/barcode';
import LayoutBarcode from './LayoutBarcode';
import { pcbTableDrawings } from '@/lib/kicad/pcb';
import PCBGraphic from './PCBGraphic';
import { captureLayoutPNG, saveDrawingPNG } from '@/lib/drawing-export';
import { useDrawingImageExport } from '../useDrawingImageExport';
import { preparePCBFillPreview } from './pcb-fill-preview';
import { usePCBFillWorker } from './usePCBFillWorker';
import type { PCBFillRuleContext } from '@/lib/pcb/clearance-sources';
import {
  boardPolygons,
  pcbSavedZoneDisplayPath,
  polygonPath,
  worldZones,
  type Polygon,
} from '@/lib/pcb/polygons';
import { defaultCopperFillClearance } from '@/lib/pcb/fill/rules';
import { fillCopperZone, fillCopperZones } from '@/lib/pcb/fill/solve';
import {
  LayoutTrackDrawing,
  LayoutArcTrackDrawing,
  LayoutTrackMaskDrawing,
  LayoutViaDrawing,
  LayoutViaDrillDrawing,
  LayoutZoneFillDrawing,
  LayoutZoneOutlineDrawing,
  LayoutGraphicDrawing,
} from './LayoutBoardDrawing';
import {
  LayoutFootprintGraphic,
  LayoutFootprintCaptions,
  LayoutFootprintDrills,
} from './LayoutFootprint';
import type { RuleCheckFocus } from '@/lib/design-rule-checks';
import RuleCheckMarker from '../rules/RuleCheckMarker';
import {
  createEmptyPCB,
  createPCBFootprint,
  assertPCBSelectionUnlocked,
  deletePCBSelection,
  findPCBGraphic,
  flipPCBFootprint,
  flipPCBSelection,
  footprintPoint,
  movePCBSelection,
  padPosition,
  pcbBounds,
  pcbSelectionRotationPivot,
  type PCBSelection,
  projectPointToTrack,
  rotatePCBSelection,
  setPCBTrackProperties,
} from '@/lib/pcb/layout';
import type { AgentAnnotation } from '@/lib/agent/annotations';
import { annotationSelectionBounds } from '../drawing/annotation-screenshot';
import CanvasAnnotations, {
  type AnnotationMode,
  type CanvasAnnotationsHandle,
} from '../CanvasAnnotations';
import LibraryChooser, { type FootprintDetail } from '../library/LibraryChooser';
import Select from '../Select';
import { NumberField } from './LayoutPropertyFields';
import LayoutProperties from './LayoutProperties';
import type {
  ComponentRuleTargetPicker,
  StartComponentRuleTargetPick,
} from '../parts/component-rule-target';
import EditorStatusBar from '../EditorStatusBar';
import { padLabel, viaLabel } from '../../plugins/layout-parasitics/domain/terminal-labels';
import ThermalComponentOutlines from '../../plugins/layout-thermal/renderer/ThermalComponentOutlines';
import PowerIntegrityOverlay from '../../plugins/power-integrity/renderer/PowerIntegrityOverlay';
import {
  PowerIntegrityFieldOverlay,
  usePowerIntegrityFieldView,
} from '../../plugins/power-integrity/renderer/PowerIntegrityFieldView';
import type { PowerIntegrityResult } from '../../plugins/power-integrity/domain/dc';
import CanvasCoordinates, { createCanvasCoordinates } from '../CanvasCoordinates';
import {
  createLayoutCamera,
  createLayoutCameraApplicator,
  layoutZoomWidth,
  zoomLayoutView,
  LayoutCameraRender,
  LayoutCameraScaleRender,
  LayoutMotionViewport,
  layoutCanvasPoint,
  rebaseLayoutCameraPoint,
  type LayoutCameraPanLease,
} from './LayoutCamera';
import { createLayoutSelection } from './layout-selection';
import { createLayoutNetEdges, type LayoutNetEdges } from './layout-net-edges';
import useRetainedElements from '../useRetainedElements';
import {
  layoutFootprintInk,
  layoutFootprintLayerPasses,
  layoutMotionTracks,
  layoutPickupInk,
  layoutTrackLayerPasses,
} from './layout-layer-passes';
import {
  DrawingGrid,
  DrawingPasses,
  DrawingPlane,
  DrawingSurface,
  drawingResizeAnchor,
  useDrawingSurface,
} from '../drawing/DrawingPlane';
import { vectorFillLayers, viaPasses } from '../drawing/layout';
import { trackFillMasks } from '../drawing/fill-mask';
import { boardCaptionRuns } from '../drawing/layout-zoom';
import { useLayoutDrawingPasses } from '../drawing/useLayoutDrawingPasses';
import useRetainedElementBatches from '../useRetainedElementBatches';
import {
  createPCBPresentationAnalysis,
  copperDisplayKey,
  displayedCopperPath,
  exceedsCopperDisplayLimit,
  preparePCBTrackCandidate,
  preparePCBTrackPresentation,
  preparePCBZoneOutlinePaths,
  canPrepareFootprintPickup,
  preparePickupAirwires,
  preparePickupContours,
} from './pcb-presentation-analysis';
import { useNetHighlight, useTagColors, useTagHighlight } from '../tags/TagVisualization';
import { inactiveNetOpacity } from './PCBSelectionPaint';
import { LayoutTagDrawing } from './LayoutTagPaths';
import { LayoutHighlightBody } from './LayoutHighlightBody';
import { useLayoutTagAnalysis, useLayoutTagPaths } from './LayoutTagAnalysis';
import LayoutAppearancePanel, { type LayoutAppearanceTab } from './LayoutAppearancePanel';
import useEditorSidebarSections from '../useEditorSidebarSections';
import EditorDisplayDrawer from '../EditorDisplayDrawer';
import InspectorResize, {
  editorDockResizeBounds,
  type InspectorSize,
  type InspectorSizing,
} from '../InspectorResize';
import { hasOpenOverlay } from '../Dialog';
import type { CapabilityHost } from '@/api/capabilities';
import { isCommandModifier } from '@/lib/command-modifier';
const pixelsPerMM = 96 / 25.4;
const outlineWidth = 0.05;
const regionMinThickness = 0.2;
const RetainedLayoutProperties = memo(
  function RetainedLayoutProperties({
    children,
  }: {
    visible: boolean;
    shown: boolean;
    children: () => ReactNode;
  }) {
    return children();
  },
  // The first hidden render deactivates fields and portals. Later hidden
  // previews retain that tree; revealing always renders the latest document.
  (previous, next) => !previous.visible && !next.visible && previous.shown === next.shown,
);

type Selection = PCBSelection;
type SelectionCandidate = {
  id: string;
  directFootprintText?: boolean;
  fillNetIds?: string[];
} & ({ selection: Selection; padId?: never } | { padId: string; selection?: never });
type AnalysisNetSelection = { board: PCB; netId: string };
export type LayoutAnalysisTerminal = {
  id: string;
  netId: string;
  label: string;
  kind: 'pad' | 'via';
  point: Point;
  layers: readonly CopperLayer[];
};
type CopperPickChoice = { basis: PCB; position: Point } & (
  { mode: 'net'; ids: string[] } | { mode: 'terminal'; terminals: LayoutAnalysisTerminal[] }
);
function analysisTerminalMarker(terminal: LayoutAnalysisTerminal, index: number, scale: number) {
  const { x, y } = terminal.point;
  const markerX = x + 14 * scale;
  const markerY = y - 14 * scale;
  return (
    <g
      key={terminal.id}
      data-layout-terminal-marker={index + 1}
      data-layout-terminal-id={terminal.id}
      data-annotation-overlay
      aria-hidden="true"
      pointerEvents="none"
    >
      <line
        x1={x}
        y1={y}
        x2={markerX}
        y2={markerY}
        stroke="var(--selection-edge)"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={markerX}
        cy={markerY}
        r={8 * scale}
        fill="var(--canvas)"
        stroke="var(--selection-edge)"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <text
        x={markerX}
        y={markerY}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={10 * scale}
        fontWeight={600}
        fill="var(--text-strong)"
      >
        {index + 1}
      </text>
    </g>
  );
}
type LayoutSelectionChoice = {
  candidates: SelectionCandidate[];
  mode: PCBSelectionMode;
  basis: PCB;
};
function selectedCopperNet(
  board: PCB,
  selection: readonly Selection[],
  inspectedNet?: string | null,
) {
  const nets = new Set<string>();
  if (inspectedNet) nets.add(inspectedNet);
  for (const { kind, id } of selection) {
    const netId =
      kind === 'track'
        ? board.tracks.find((track) => track.id === id)?.netId
        : kind === 'via'
          ? board.vias.find((via) => via.id === id)?.netId
          : kind === 'zone'
            ? board.zones.find((zone) => zone.id === id && !zone.keepout)?.netId
            : undefined;
    if (netId) nets.add(netId);
    if (nets.size > 1) return;
  }
  const [netId] = nets;
  return board.nets.some((net) => net.id === netId) ? netId : undefined;
}
function mergeSelectionMode(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
  return isCommandModifier(e)
    ? e.shiftKey
      ? ('subtract' as const)
      : ('toggle' as const)
    : e.shiftKey
      ? ('add' as const)
      : ('replace' as const);
}
type Tool =
  | 'select'
  | 'hand'
  | 'place'
  | 'route'
  | 'via'
  | 'outline'
  | 'zone'
  | 'teardrops'
  | 'annotate'
  | 'measure';
type View = { x: number; y: number; width: number };
type RouteLeg = {
  points: Point[];
  layer: CopperLayer;
  via: PCB['vias'][number];
  previous: { points: Point[]; waypoints: number[] };
};
type Props = {
  getComponentActions?: (id: string) => CanvasMenuAction[];
  analysisLocateRef?: RefObject<((footprintId: string) => boolean) | null>;
  analysisObjectLocateRef?: RefObject<((objectId: string) => boolean) | null>;
  ruleFocus?: (RuleCheckFocus & { component?: true; netId?: string; report?: (text?: string) => void }) | null;
  changeBlockRef?: RefObject<(() => string | undefined) | null>;
  showRuleMarker?: boolean;
  capabilityHost?: CapabilityHost;
  board?: PCB;
  schematic: Circuit;
  active?: boolean;
  visible?: boolean;
  canvasModes?: CanvasModes;
  sidebarVisible?: boolean;
  sidebarSizing?: InspectorSizing;
  onShowSidebar?: () => void;
  onPreparePosition?: (board: PCB, canRun: () => boolean) => () => void;
  onCommit: (
    board: PCB,
    source: FootprintSource | undefined,
    edit: 'footprint-position' | undefined,
    signal: AbortSignal,
  ) => boolean | Promise<boolean>;
  fileId?: string;
  projectSource?: string;
  fillRules?: PCBFillRuleContext;
  getRevision?: () => number;
  onPickRuleTarget?: StartComponentRuleTargetPick;
  ruleTargetPicker?: ComponentRuleTargetPicker;
  onSavePartProperties?: ComponentProps<typeof LayoutProperties>['onSavePartProperties'];
  onEditFootprintText?: ComponentProps<typeof LayoutProperties>['onEditFootprintText'];
  onRequestSave?: (saveAs: boolean) => void;
  syncStatus?: { pending: boolean; error: string; warnings: string[] };
  annotations: AgentAnnotation[];
  annotationSessionId: string;
  onAnnotationsChange: (annotations: AgentAnnotation[]) => void;
  onAnnotationAdd?: () => void;
  annotationDisabled?: boolean;
  analysisAction?: ReactNode;
  analysisDrawing?: ReactNode;
  analysisOutlineSurface?: 'front' | 'back';
  analysisComponentSurface?: 'front' | 'back';
  analysisComponentDetail?: (footprint: Footprint, layers: PCBDisplay, scale: number) => ReactNode;
  analysisMarkers?: (scale: number) => ReactNode;
  onAnalysisComponentChange?: (footprint: Footprint | null) => void;
  analysisReadout?: ReactNode;
  analysisPanel?: ReactNode;
  analysisPanelMode?: string | null;
  onAnalysisProbe?: (point: Point | null) => void;
  analysisComposing?: RefObject<boolean>;
  analysisNetId?: string;
  analysisNetSelectionRef?: RefObject<(() => AnalysisNetSelection | null) | null>;
  onAnalysisNetSelection?: (selection: { board: PCB; netId?: string }) => void;
  analysisTerminals?: readonly LayoutAnalysisTerminal[];
  onAnalysisTerminalSelection?: (selection: {
    board: PCB;
    terminal?: LayoutAnalysisTerminal;
  }) => void;
  analysisImportBlockRef?: RefObject<(() => string | undefined) | null>;
  powerIntegrityResult?: PowerIntegrityResult;
  undoAction?: ReactNode;
  grid?: boolean;
  gridSpacing?: number;
  placementSuggestionRevision?: number;
  leftButtonDrag?: LeftButtonDrag;
  showScaleBar?: boolean;
  gridControl?: ReactNode;
  ruleStatus?: ReactNode;
  rulePanel?: ReactNode;
  draftStatus?: string;
  imageExportBlocked?: boolean;
  agentContextRef?: RefObject<Record<string, unknown> | null>;
};

const same = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 0.0001;
const layerColor = pcbLayerColor;
const pointString = (points: Point[]) => points.map((p) => `${p.x},${p.y}`).join(' ');
function fittedView(
  board: PCB,
  width: number,
  height: number,
  mode: 'board' | 'all',
  layers: PCBDisplay,
): View {
  const b = pcbDisplayBounds(board, mode, layers);
  const worldWidth = Math.max(8, b.maxX - b.minX + 8, ((b.maxY - b.minY + 8) * width) / height);
  return {
    x: (b.minX + b.maxX - worldWidth) / 2,
    y: (b.minY + b.maxY - (worldWidth * height) / width) / 2,
    width: worldWidth,
  };
}

// Dismiss this result only. Sync and saved-copper failures remain authoritative
// until recomputed, and a later attempt can report the same message again.
function useLayoutNotice(result?: { error: string }) {
  const [dismissed, dismiss] = useState<typeof result>();
  return result?.error && result !== dismissed
    ? { message: result.error, onDismiss: () => dismiss(result) }
    : undefined;
}

/** All content changes pass through the project transaction owner. */
function LayoutEditor({
  getComponentActions,
  analysisLocateRef,
  analysisObjectLocateRef,
  ruleFocus,
  changeBlockRef,
  showRuleMarker = true,
  board,
  schematic,
  active = true,
  visible = true,
  canvasModes,
  sidebarVisible = true,
  sidebarSizing,
  onShowSidebar,
  onPreparePosition,
  onCommit,
  fileId,
  projectSource,
  fillRules,
  getRevision,
  onPickRuleTarget,
  ruleTargetPicker,
  onSavePartProperties,
  onEditFootprintText,
  onRequestSave,
  syncStatus,
  annotations,
  annotationSessionId,
  onAnnotationsChange,
  onAnnotationAdd,
  annotationDisabled = false,
  analysisAction,
  analysisDrawing,
  analysisOutlineSurface,
  analysisComponentSurface,
  analysisComponentDetail,
  analysisMarkers,
  onAnalysisComponentChange,
  analysisReadout,
  analysisPanel,
  analysisPanelMode = null,
  onAnalysisProbe,
  analysisComposing,
  analysisNetId,
  analysisNetSelectionRef,
  onAnalysisNetSelection,
  analysisTerminals,
  onAnalysisTerminalSelection,
  analysisImportBlockRef,
  powerIntegrityResult,
  undoAction,
  grid = true,
  gridSpacing = defaultLayoutGridSpacing,
  placementSuggestionRevision,
  leftButtonDrag = defaultLeftButtonDrag,
  showScaleBar = true,
  gridControl,
  ruleStatus,
  rulePanel,
  draftStatus,
  imageExportBlocked = false,
  agentContextRef,
  capabilityHost,
}: Props) {
  // Production React does not call Profiler onRender. This mark covers the
  // render through layout effects only while the frame harness sets the flag.
  if ((globalThis as { __openpeMeasureDrag?: boolean }).__openpeMeasureDrag)
    performance.mark('openpe-layout-render-start');
  const empty = useMemo(() => createEmptyPCB(), [schematic.id]);
  const pcb = board ?? empty;
  const tagAnalysis = useLayoutTagAnalysis();
  const analysisPickMode = tagAnalysis
    ? 'tags'
    : onAnalysisTerminalSelection
      ? 'terminal'
      : onAnalysisNetSelection
        ? 'net'
        : undefined;
  const analysisPicking = Boolean(analysisPickMode);
  const copperLayers: readonly CopperLayer[] = pcb.layers;
  const svg = useRef<SVGSVGElement>(null);
  const drawingSurface = useDrawingSurface(svg, visible);
  const focusCanvas = useCallback(() => svg.current?.focus({ preventScroll: true }), []);
  const snap = useCallback(
    (value: number) => Number((Math.round(value / gridSpacing) * gridSpacing).toFixed(4)),
    [gridSpacing],
  );
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<CanvasAnnotationsHandle>(null);
  const pattern = useId().replaceAll(':', '');
  const toolSettingsId = useId();
  const reviewing = useContext(CanvasHistory)?.active === 'layout';
  const [layoutTool, setLayoutTool] = useState<Exclude<Tool, 'annotate'>>('select');
  const annotating = !!canvasModes?.annotating && !analysisPicking && !annotationDisabled;
  const tool: Tool = annotating ? 'annotate' : layoutTool;
  const [teardropNet, setTeardropNet] = useState<string>();
  const pickingTeardrops = tool === 'teardrops' && !analysisPicking;
  const pickMode = pickingTeardrops ? 'net' : analysisPickMode;
  const pickedNet = pickingTeardrops ? teardropNet : analysisNetId;
  function setTool(next: Tool) {
    if (visible && active) canvasModes?.setAnnotating(next === 'annotate');
    setLayoutTool(next === 'annotate' ? 'select' : next);
  }
  useLayoutEffect(() => {
    if (annotating) setLayoutTool('select');
  }, [annotating]);
  const [trackDrag, setTrackDrag] = useState<{
    mode: 'connected' | 'corner';
    pointer?: boolean;
    prepared?: ReturnType<typeof createPCBInteractiveDrag>;
    start: Point;
    current: Point;
    pickup: Point;
    endpointTolerance: number;
    ids: Selection[];
    basis: PCB;
  } | null>(null);
  const footprintDrag = trackDrag?.ids[0]?.kind === 'footprint';
  const pendingTrackDragPoint = useRef<Point | null>(null);
  const trackDragFrame = useRef<number | null>(null);
  const trackDragEpoch = useRef(0);
  function cancelTrackDragFrame() {
    trackDragEpoch.current += 1;
    pendingTrackDragPoint.current = null;
    if (trackDragFrame.current !== null) cancelAnimationFrame(trackDragFrame.current);
    trackDragFrame.current = null;
  }
  function publishTrackDragPoint(point: Point) {
    pendingTrackDragPoint.current = point;
    if (trackDragFrame.current !== null) return;
    const epoch = trackDragEpoch.current;
    setTrackDrag((current) =>
      current && (current.current.x !== point.x || current.current.y !== point.y)
        ? { ...current, current: point }
        : current,
    );
    trackDragFrame.current = requestAnimationFrame(() => {
      trackDragFrame.current = null;
      if (epoch !== trackDragEpoch.current) return;
      const next = pendingTrackDragPoint.current;
      pendingTrackDragPoint.current = null;
      if (!next || (next.x === point.x && next.y === point.y)) return;
      setTrackDrag((current) =>
        current && (current.current.x !== next.x || current.current.y !== next.y)
          ? { ...current, current: next }
          : current,
      );
    });
  }
  useEffect(
    () => () => {
      if (trackDragFrame.current !== null) cancelAnimationFrame(trackDragFrame.current);
    },
    [],
  );
  const drawing = tool === 'outline' || tool === 'zone';
  const toolSettings = tool === 'route' || tool === 'via' || drawing || tool === 'teardrops';
  const [selection, writeSelection] = useState<Selection[]>([]);
  const [selectionPaint] = useState(createLayoutSelection);
  const setSelection = useCallback((input: SetStateAction<Selection[]>) => {
    writeSelection((previous) => {
      const next = typeof input === 'function' ? input(previous) : input;
      return previous.length === next.length &&
        previous.every(
          (item, index) => item.kind === next[index].kind && item.id === next[index].id,
        )
        ? previous
        : next;
    });
  }, []);
  const [canvasFocusRequest, setCanvasFocusRequest] = useState(0);
  const [annotationIds, setAnnotationIds] = useState<string[]>([]);
  const [annotationMode, setAnnotationMode] = useState<AnnotationMode>('element');
  const [camera] = useState(() => createLayoutCamera({ x: -15, y: -15, width: 130 }));
  const committedCameraApply = useRef<(() => void) | null>(null);
  const committedCameraBinding = useRef<ReturnType<typeof createLayoutCameraApplicator> | null>(
    null,
  );
  const [cameraTrackTargets] = useState(createLayoutCameraTrackTargets);
  const { view, setView } = camera;
  const [size, setSize] = useState({ width: 800, height: 550 });
  const ratio = size.width / Math.max(1, size.height);
  // Only the camera binding writes frame, grid and viewBox after mount. Keep
  // their React props stable across edits so a pickup after zoom cannot replace
  // the retained cover and synchronously measure the entire board to restore it.
  const [initialCamera] = useState(camera.getSnapshot);
  const frame = visible ? initialCamera : camera.getSnapshot();
  const renderedGrid = layoutGridMetrics(gridSpacing, frame.width / size.width);
  const [darkBoard, setDarkBoard] = useState(false);
  const [layers, setLayers] = useState(defaultPCBDisplay);
  const [layer, setLayer] = useState<CopperLayer>('F.Cu');
  const [priorityLayer, setPriorityLayer] = useState<BoardLayer | null>(null);
  const activeLayer = priorityLayer ?? layer;
  const referenceImages = useMemo(
    () => pcbReferenceImages(pcb.referenceImages),
    [pcb.referenceImages],
  );
  const nativeTables = useMemo(() => pcbTableDrawings(pcb.nativeTables), [pcb.nativeTables]);
  const barcodes = useMemo(() => pcbBarcodes(pcb.barcodes), [pcb.barcodes]);
  const analysisProbing = Boolean(onAnalysisProbe);
  const analysisPanelVisible = Boolean(analysisPanelMode && sidebarVisible);
  const [appearanceTab, setAppearanceTab] = useState<LayoutAppearanceTab>('layers');
  const [
    {
      properties: propertiesExpanded,
      visualization: visualizationExpanded,
      selection: selectionFiltersOpen,
    },
    setSidebarSectionOpen,
  ] = useEditorSidebarSections(analysisPanelMode);
  const [localSidebarSize, setLocalSidebarSize] = useState<InspectorSize>({});
  const { size: sidebarSize, onResize: setSidebarSize } = sidebarSizing ?? {
    size: localSidebarSize,
    onResize: setLocalSidebarSize,
  };
  const sidebarDock = useRef<HTMLElement>(null);
  const appearancePanel = useRef<HTMLElement>(null);
  const [hiddenNets, setHiddenNets] = useState<Set<string>>(new Set());
  const [manualHighlightNets, writeHighlightNets] = useNetHighlight<Set<string>>();
  const analysisFocusNet =
    analysisPickMode === 'terminal'
      ? analysisTerminals?.[0]?.netId
      : tagAnalysis
        ? undefined
        : analysisNetId;
  const focusNet = pickingTeardrops ? teardropNet : analysisFocusNet;
  const highlightNets = useMemo(
    () =>
      pickMode
        ? new Set(focusNet ? [focusNet] : [])
        : (manualHighlightNets ?? new Set<string>()),
    [pickMode, focusNet, manualHighlightNets],
  );
  const setHighlightNets = useCallback(
    (next: Set<string>) => {
      if (
        manualHighlightNets?.size === next.size &&
        [...next].every((id) => manualHighlightNets.has(id))
      )
        return;
      writeHighlightNets(next.size ? next : undefined);
    },
    [manualHighlightNets, writeHighlightNets],
  );
  const expandedSelection = useRef<{ board: PCB; key: string } | null>(null);
  const [netSearch, setNetSearch] = useState('');
  const [filters, setFilters] = useState<PCBSelectionFilters>(defaultPCBSelectionFilters);
  const partsById = useMemo(
    () => new Map(schematic.parts.map((part) => [part.id, part])),
    [schematic.parts],
  );
  const footprintTextValues = useMemo(() => {
    const values = new Map<string, string>();
    for (const owner of pcb.footprints) {
      const part = partsById.get(owner.symbolId ?? '');
      for (const graphic of owner.graphics)
        if (graphic.kind === 'text' && graphic.text)
          values.set(
            graphic.id,
            resolvePCBGraphic(
              graphic,
              part?.ref ?? owner.reference ?? '',
              part?.value ?? owner.value ?? '',
            ).text!.value,
          );
    }
    return values;
  }, [pcb.footprints, partsById]);
  const annotationSelectableIds = useMemo(
    () =>
      active && visible && tool === 'annotate'
        ? new Set(allVisibleSelections(true, layers).map((item) => item.id))
        : undefined,
    [active && visible && tool === 'annotate', pcb, layers, filters, footprintTextValues],
  );
  const [inspectedPadId, setInspectedPadId] = useState('');
  const paintedPadId = pickMode ? '' : inspectedPadId;
  const [exporting, setExporting] = useState(false);
  const [imageStatus, setImageStatus] = useState('');
  const [inspector, writeInspector] = useState(false);
  const [inspectorMounted, setInspectorMounted] = useState(false);
  const setInspector = useCallback((next: boolean) => {
    if (next) setInspectorMounted(true);
    writeInspector(next);
  }, []);
  // A connected placement still shows the motion drawing until acceptance.
  // Revealing the old inspector for its pending frame forces two layouts.
  const propertiesShown = inspector && !footprintDrag && tool !== 'annotate';
  const propertiesActive =
    propertiesShown && propertiesExpanded && sidebarVisible && visible && active;
  const propertiesPanel = useRef<HTMLElement>(null);
  const propertiesDraftPending = () =>
    !!propertiesPanel.current?.querySelector('[data-pending-edit="true"]');
  function changeBlock() {
    if (pendingCommit.current)
      return 'Wait for the Layout edit to finish or cancel it before locating this change.';
    if (propertiesDraftPending())
      return 'Apply or discard Layout Properties edits before locating this change.';
    if (analysisPicking) return 'Finish the Layout analysis selection before locating this change.';
  }
  useImperativeHandle(changeBlockRef, () => changeBlock);
  const [inspectorFocus, setInspectorFocus] = useState(0);
  const focusedInspectorRequest = useRef(0);
  const outlineLayer = activeLayer;
  const [regionNet, setRegionNet] = useState('');
  const regionNetId = pcb.nets.some((item) => item.id === regionNet) ? regionNet : '';
  const [net, setNet] = useState('');
  const [width, setWidth] = useState(0.4);
  const [viaDiameter, setViaDiameter] = useState(0.8);
  const [viaDrill, setViaDrill] = useState(0.4);
  const routeMode = '45';
  const routeObstacleMode = 'walk-around';
  const routeClearance = 0.25;
  const dragObstacleMode = 'shove';
  const mouseDragTracks = 'connected';
  const [routePosture, setRoutePosture] = useState(false);
  const [route, setRoute] = useState<{
    points: Point[];
    waypoints: number[];
    netId: string;
    layer: CopperLayer;
    basis: PCB;
    legs: RouteLeg[];
  } | null>(null);
  const [viaTarget, setViaTarget] = useState<CopperLayer | null>(null);
  const [outline, writeOutline] = useState<Point | null>(null);
  const outlineShape = tool === 'outline' ? 'rectangle' : 'polygon';
  const [outlinePoints, setOutlinePoints] = useState<Point[]>([]);
  const outlineBasis = useRef<PCB | null>(null);
  const outlineLayerBasis = useRef<BoardLayer | null>(null);
  const [manualFill, setFillBusy] = useState(false);
  const pendingCommit = useRef<AbortController | null>(null);
  const [pendingPose, setPendingPose] = useState<{
    basis: PCB;
    board: PCB;
    positioning: boolean;
    moveIds?: Selection[];
    track?: PCBTrackDragPreview;
  } | null>(null);
  const committing = pendingPose?.basis === pcb;
  const positioning = committing && pendingPose.positioning;
  const fillBusy = manualFill || committing;
  function cancelBoardCommit() {
    if (!pendingCommit.current) return;
    pendingCommit.current.abort();
    pendingCommit.current = null;
    delete (globalThis as { __openpeFootprintRelease?: number }).__openpeFootprintRelease;
    setPendingPose(null);
  }
  useLayoutEffect(() => {
    if (!active || !visible || imageExportBlocked) cancelBoardCommit();
  }, [active, visible, imageExportBlocked]);
  useLayoutEffect(() => () => pendingCommit.current?.abort(), []);
  useLayoutEffect(() => {
    if (!active || !visible || !committing) return;
    // Let disabling a submitted field release focus at the next layout.
    // Forcing blur inside Enter would synchronously lay out the old board.
    // Guard the brief interval before focus reaches the document as well.
    function cancel(event: KeyboardEvent) {
      const target = event.target;
      if (
        (target !== document.body &&
          !(
            (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
            target.disabled &&
            propertiesPanel.current?.contains(target)
          )) ||
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        hasOpenOverlay()
      )
        return;
      event.preventDefault();
      cancelBoardCommit();
      setError('');
    }
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [active, visible, committing]);
  const [filletTarget, setFilletTarget] = useState<PCBRegionTarget | null>(null);
  useEffect(() => {
    if (!active || !visible) setFilletTarget(null);
  }, [active, visible]);
  const [cursor, setCursor] = useState<Point>({ x: 0, y: 0 });
  const cursorPosition = useRef(cursor);
  const [coordinates] = useState(createCanvasCoordinates);
  const [measurement] = useState(createCanvasMeasurement);
  useEffect(() => {
    measurement.clear();
    if (!active || !visible) setLayoutTool((current) => (current === 'measure' ? 'select' : current));
  }, [active, visible, pcb, layers, measurement]);
  const [routePointer, setRoutePointer] = useState<{
    raw: Point;
    gridDisabled: boolean;
    objectSnap: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  usePanelFindCanvas(svg, (matchedId, range) => {
    if (
      !active ||
      !visible ||
      analysisPicking ||
      annotationDisabled ||
      hasOpenOverlay() ||
      syncStatus?.pending ||
      syncStatus?.error ||
      tool !== 'select' ||
      !svg.current
    )
      return false;
    const owner = pcb.footprints.find((footprint) =>
      footprint.graphics.some((graphic) => graphic.id === matchedId),
    );
    const target =
      owner && pcbFootprintBodyBounds(pcb, owner, layers)
        ? { kind: 'footprint' as const, id: owner.id }
        : objectSelection(pcb, matchedId);
    if (!target || !pcbSelectionEligible(pcb, target, filters)) return false;
    const view = panelFindCanvasView(svg.current, target.id, range);
    if (!view) return false;
    cancelGesture();
    setInspector(false);
    setInspectedPadId('');
    setSelection([target]);
    setView(view);
    return true;
  });
  const handledRuleFocus = useRef<number | undefined>(undefined);
  const revealedNet = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (
      !active ||
      !ruleFocus?.netId ||
      revealedNet.current === ruleFocus.request ||
      !sidebarVisible ||
      !visualizationExpanded ||
      appearanceTab !== 'nets' ||
      !highlightNets.has(ruleFocus.netId)
    )
      return;
    const row = appearancePanel.current?.querySelector('.layout-net-row[data-active="true"]');
    if (!row) return;
    revealedNet.current = ruleFocus.request;
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, ruleFocus, sidebarVisible, visualizationExpanded, appearanceTab, highlightNets]);
  useEffect(() => {
    if (!active || !ruleFocus || handledRuleFocus.current === ruleFocus.request) return;
    handledRuleFocus.current = ruleFocus.request;
    const blocked = ruleFocus.report && changeBlock();
    if (blocked) return ruleFocus.report?.(blocked);
    cancelGesture();
    setTool('select');
    setRoute(null);
    setTrackDrag(null);
    setViaTarget(null);

    setOutline(null);
    setInspector(false);
    setInspectedPadId('');
    if (ruleFocus.netId) {
      setSelection([]);
      setHighlightNets(new Set([ruleFocus.netId]));
      setNetSearch('');
      setAppearanceTab('nets');
      setSidebarSectionOpen('visualization', true);
      onShowSidebar?.();
    } else if (ruleFocus.report) {
      // The turn link resolves one surviving object, including text inside a visible footprint.
      const [id] = ruleFocus.objectIds;
      if (eligiblePadId(id)) selectCandidate({ id: `pad:${id}`, padId: id }, 'replace');
      else {
        const target = allVisibleSelections(true, layers).find((item) => item.id === id);
        setSelection(target ? [target] : []);
        if (ruleFocus.location && !target)
          ruleFocus.report(
            'Centered the object. Check visibility and selection filters to select it.',
          );
      }
    } else {
      const bounds = pcbBounds(pcb);
      const eligible = new Set(
        selectPCBRectangle(
          pcb,
          layers,
          filters,
          { x: bounds.maxX + 1, y: bounds.minY - 1 },
          { x: bounds.minX - 1, y: bounds.maxY + 1 },
        ).map((target) => `${target.kind}:${target.id}`),
      );
      const selected = mergePCBSelection(
        [],
        ruleFocus.objectIds
          .flatMap((id) => {
            const target = objectSelection(pcb, id);
            if (target) return [target];
            const owner = pcb.footprints.find((footprint) =>
              footprint.pads.some((pad) => pad.id === id),
            );
            const pad = owner?.pads.find((pad) => pad.id === id);
            const visiblePad =
              pad &&
              owner &&
              layers.footprints &&
              pcbPadDisplayLayers(pcb, owner, pad).some((layer) => layers[layer]);
            return visiblePad ? [{ kind: 'footprint' as const, id: owner.id }] : [];
          })
          .filter((target) => eligible.has(`${target.kind}:${target.id}`)),
      );
      setSelection(selected);
    }
    if (ruleFocus.location) {
      const { x, y } = ruleFocus.location;
      setView((current) => {
        const pixels = Math.max(1, host.current?.getBoundingClientRect().width ?? size.width);
        const occluded = Math.min(
          Math.max(0, ruleFocus.occludedWidth ?? 0),
          Math.max(0, pixels - 16),
        );
        const area = ruleFocus.bounds;
        const width = area
          ? Math.max(
              8,
              ((area.maxX - area.minX + 8) * pixels) / Math.max(1, pixels - occluded),
              (area.maxY - area.minY + 8) * ratio,
            )
          : Math.max(8, Math.min(current.width, 50));
        return {
          x: x - (width * (pixels + occluded)) / pixels / 2,
          y: y - width / ratio / 2,
          width,
        };
      });
    } else if (ruleFocus.objectIds.includes(pcb.id)) {
      const available = Math.max(16, size.width - Math.max(0, ruleFocus.occludedWidth ?? 0));
      let fitted: View;
      try {
        fitted = fittedView(pcb, available, size.height, 'board', layers);
      } catch {
        // Missing/invalid outlines are themselves board-wide DRC findings.
        fitted = fittedView(pcb, available, size.height, 'all', layers);
      }
      const width = (fitted.width * size.width) / available;
      setView({ ...fitted, x: fitted.x - (width - fitted.width), width });
    }
  }, [active, ruleFocus, pcb, ratio, layers, filters, size.width, size.height]);
  const [partId, setPartId] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [placement, setPlacement] = useState<Footprint | null>(null);
  const placementSource = useRef<{ id: string; source: FootprintSource } | null>(null);
  const packageRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    return () => packageRequest.current?.abort();
  }, [active, visible, pcb, schematic, annotationDisabled, partId, tool, choosing]);
  const [drag, setDrag] = useState<{
    start: Point;
    pickup?: Point;
    current: Point;
    ids: Selection[];
    basis: PCB;
    preview: PCB;
    mode: 'pointer' | 'move';
  } | null>(null);
  const pointerTrackDrag = drag?.mode === 'pointer' && connectedPCBDragKind(drag.ids) === 'track';
  const [outlineResize, setOutlineResize] = useState<{
    basis: PCB;
    rectangle: PCBRectangle;
    handle: PCBRectangleHandle;
    start: Point;
    current: Point;
    step: number;
  } | null>(null);
  const [marquee, setMarquee] = useState<{
    start: Point;
    end: Point;
    selection: Selection[];
    mode: 'replace' | 'add' | 'toggle' | 'subtract';
    basis: PCB;
    revision: number | undefined;
    clickCandidate?: SelectionCandidate;
    clickChoices?: SelectionCandidate[];
  } | null>(null);
  const [placementSuggestion, setPlacementSuggestion] = useState<{
    basis: PCB;
    revision: number | undefined;
    selection: Selection[];
    spacing: number;
    preview: NonNullable<ReturnType<typeof suggestPCBPlacement>>;
  } | null>(null);
  const canSuggestPlacement =
    placementSuggestionRevision !== undefined &&
    active &&
    visible &&
    tool === 'select' &&
    !analysisPanelVisible &&
    !analysisProbing &&
    !annotationDisabled &&
    !fillBusy &&
    !drag &&
    !outlineResize;
  const suggestion =
    canSuggestPlacement &&
    placementSuggestion?.basis === pcb &&
    placementSuggestion.revision === placementSuggestionRevision &&
    placementSuggestion.selection.length === selection.length &&
    placementSuggestion.selection.every(
      (item, index) => item.kind === selection[index].kind && item.id === selection[index].id,
    ) &&
    placementSuggestion.spacing === gridSpacing
      ? placementSuggestion.preview
      : null;
  useLayoutEffect(() => {
    if (placementSuggestion && !suggestion) setPlacementSuggestion(null);
  }, [placementSuggestion, suggestion]);
  const [contextMenuOnBlank, setContextMenuOnBlank] = useState(false);
  const [selectionChoice, setSelectionChoice] = useState<
    (LayoutSelectionChoice & { position: { x: number; y: number } }) | null
  >(null);
  const [copperChoice, setCopperChoice] = useState<CopperPickChoice | null>(null);
  const [gesture, setGesture] = useState<{
    start: Point;
    end: Point;
    points: Point[];
    id?: string;
  } | null>(null);
  const pointer = useRef<number | null>(null);
  const ruleTargetPress = useRef<{ picker: ComponentRuleTargetPicker; board: PCB } | null>(null);
  const pointerStart = useRef<Point | null>(null);
  const pointerMoved = useRef(false);
  const pointerSelection = useRef<{
    selection: Selection;
    basis: PCB;
    choices?: SelectionCandidate[];
    clickCandidate?: SelectionCandidate;
  } | null>(null);
  const pointerPosition = useRef<{ clientX: number; clientY: number } | null>(null);
  const lastCanvasPoint = useRef<Point | null>(null);
  const pan = useRef<{
    x: number;
    y: number;
    view: View;
    button: number;
    cameraLease: LayoutCameraPanLease | null;
  } | null>(null);
  const previousBoard = useRef(pcb);
  const [measured, setMeasured] = useState(false);
  // Build a retained, hidden SVG during project open. Camera binding, GPU
  // allocation and Fit still need the first real measurement of this pane.
  const [prepareDrawing] = useState(!visible);
  const latestBoard = useRef(pcb);
  const canPickRuleTarget =
    active &&
    visible &&
    tool === 'select' &&
    !annotationDisabled &&
    !analysisPicking &&
    !analysisProbing &&
    !analysisComponentDetail &&
    !drag &&
    !trackDrag &&
    !marquee &&
    !outlineResize &&
    !gesture &&
    !fillBusy &&
    !syncStatus?.pending &&
    !syncStatus?.error;
  const pickingRuleTarget = canPickRuleTarget && !!ruleTargetPicker;
  const ruleTargetFootprints = useMemo(() => {
    const byObject = new Map<string, Footprint>();
    if (pickingRuleTarget) {
      for (const footprint of pcb.footprints) {
        byObject.set(footprint.id, footprint);
        for (const { id } of footprint.pads) byObject.set(id, footprint);
        for (const { id } of footprint.graphics) byObject.set(id, footprint);
      }
    }
    return byObject;
  }, [pcb.footprints, pickingRuleTarget]);
  useLayoutEffect(() => {
    if (!canPickRuleTarget) ruleTargetPicker?.cancel();
    updateRuleTargetCursor('');
  }, [canPickRuleTarget, ruleTargetPicker]);
  latestBoard.current = pcb;
  const selected = selection.length === 1 ? selection[0] : null;
  const selectedFootprint =
    selected?.kind === 'footprint' ? pcb.footprints.find((f) => f.id === selected.id) : undefined;
  const selectedTrack =
    selected?.kind === 'track' ? pcb.tracks.find((t) => t.id === selected.id) : undefined;
  const selectedVia =
    selected?.kind === 'via' ? pcb.vias.find((v) => v.id === selected.id) : undefined;
  const graphicSelection =
    selected?.kind === 'graphic' ? findPCBGraphic(pcb, selected.id) : undefined;
  const selectedGraphic = graphicSelection?.graphic;
  const selectedRectangle = useMemo(() => findPCBRectangle(pcb, selection), [pcb, selection]);
  const outlineResizePreview = useMemo(() => {
    if (!outlineResize || outlineResize.basis !== pcb) return null;
    try {
      const bounds = pcbRectangleDragBounds(
        outlineResize.rectangle,
        outlineResize.handle,
        {
          x: outlineResize.current.x - outlineResize.start.x,
          y: outlineResize.current.y - outlineResize.start.y,
        },
        outlineResize.step,
      );
      return { board: resizePCBRectangle(pcb, outlineResize.rectangle, bounds), bounds, error: '' };
    } catch (error) {
      return {
        board: pcb,
        bounds: outlineResize.rectangle.bounds,
        error: (error as Error).message,
      };
    }
  }, [pcb, outlineResize]);
  const selectedZone =
    selected?.kind === 'zone' ? pcb.zones.find((z) => z.id === selected.id) : undefined;
  const inspectedFootprint = inspectedPadId
    ? pcb.footprints.find((f) => f.pads.some((p) => p.id === inspectedPadId))
    : undefined;
  const inspectedPad = inspectedFootprint?.pads.find((p) => p.id === inspectedPadId);
  const propertiesSubject = inspectedPad
    ? `pad:${inspectedPad.id}`
    : selected
      ? `${selected.kind}:${selected.id}`
      : selection.length
        ? JSON.stringify(selection)
        : 'board';
  const unplaced = useMemo(() => {
    const parts = new Map(schematic.parts.map((part) => [part.id, part]));
    const placedIds = new Set(pcb.footprints.map((footprint) => footprint.symbolId));
    const placedRefs = new Set(
      pcb.footprints.map((footprint) => parts.get(footprint.symbolId ?? '')?.ref),
    );
    const references = new Set<string>();
    return schematic.parts.filter((part) => {
      if (references.has(part.ref)) return false;
      references.add(part.ref);
      return !placedIds.has(part.id) && !placedRefs.has(part.ref) && !part.ref.startsWith('#');
    });
  }, [schematic.parts, pcb.footprints]);
  // A held pointer still means "select" until it crosses the drag threshold.
  // Share preparation with that first move without starting a preview on click.
  const armedPointer = useMemo(() => {
    if (!pointerTrackDrag || !drag || drag.basis !== pcb || drag.ids.length !== 1) return null;
    return {
      basis: pcb,
      ids: drag.ids,
      mode: mouseDragTracks,
      pickup: trackDragPickup(drag.ids, drag.pickup ?? drag.start),
      endpointTolerance: (view.width / size.width) * 6,
    } as const;
  }, [pointerTrackDrag, drag, pcb, view.width, size.width]);
  const dragSetup = trackDrag ?? armedPointer;
  const prepareDrag = useMemo(() => {
    if (!dragSetup || dragSetup.basis !== pcb) return null;
    let prepared = trackDrag?.prepared;
    return () =>
      (prepared ??= createPCBInteractiveDrag(pcb, dragSetup.ids, {
        mode: dragSetup.mode,
        clearance: routeClearance,
        endpointTolerance: dragSetup.endpointTolerance,
        obstacleMode: footprintDrag ? undefined : dragObstacleMode,
        footprintPlacement: footprintDrag ? 'free' : undefined,
        pickup: dragSetup.pickup,
      }));
  }, [
    pcb,
    dragSetup?.ids,
    dragSetup?.basis,
    dragSetup?.mode,
    dragSetup?.pickup,
    dragSetup?.endpointTolerance,
    trackDrag?.prepared,
    routeClearance,
    dragObstacleMode,
    footprintDrag,
  ]);
  const draggingTrack = !!trackDrag;
  const armedTrack = !!dragSetup;
  const selectedPackage =
    !drag && !committing && !selectedFootprint?.locked ? selectedFootprint : undefined;
  const preparedPackage = useRef<{
    basis: PCB;
    footprint: Footprint;
    clearance: number;
    engine: ReturnType<typeof createPCBInteractiveDrag>;
  } | null>(null);
  useEffect(() => {
    const root = svg.current;
    const hoverTrack = filters.track && dragObstacleMode === 'shove';
    if (
      !active ||
      !visible ||
      !measured ||
      !root ||
      !isOwnedPCB(pcb) ||
      tool !== 'select' ||
      armedTrack ||
      fillBusy ||
      (!selectedPackage && !hoverTrack)
    )
      return;
    const prepare = (kind: 'move' | 'shove') => {
      const work = preparePickupContours(pcb, kind);
      function defer(minimum: number, run: () => void, attempts = 4) {
        idle = window.requestIdleCallback((deadline) => {
          if (root?.hasAttribute('data-layout-camera-view')) return;
          if (deadline.timeRemaining() < minimum) {
            if (attempts > 1) defer(minimum, run, attempts - 1);
            return;
          }
          try {
            run();
          } catch {
            // An idle failure must never block a checked gesture.
          }
        });
      }
      function preparePackage() {
        if (!selectedPackage || !canPrepareFootprintPickup(pcb)) return;
        // Only the next matching connected gesture may take this engine.
        // Footprint drag does not depend on a track pickup or endpoint tolerance.
        const engine = createPCBInteractiveDrag(
          pcb,
          [{ kind: 'footprint', id: selectedPackage.id }],
          { mode: 'connected', clearance: routeClearance, footprintPlacement: 'free' },
        );
        if ('leadIds' in engine && engine.leadIds)
          preparedPackage.current = {
            basis: pcb,
            footprint: selectedPackage,
            clearance: routeClearance,
            engine,
          };
        defer(16, () => preparePickupAirwires(pcb));
      }
      function step(deadline: IdleDeadline) {
        if (root?.hasAttribute('data-layout-camera-view')) return;
        try {
          const end = performance.now() + 3;
          while (deadline.timeRemaining() > 1 && performance.now() < end)
            if (work.next().done) {
              if (kind === 'move') defer(12, preparePackage);
              return;
            }
          idle = window.requestIdleCallback(step);
        } catch {
          // Speculation cannot reject a subsequent checked gesture.
        }
      }
      let idle = window.requestIdleCallback(step);
      return () => window.cancelIdleCallback(idle);
    };
    let cancel = selectedPackage ? prepare('move') : undefined;
    const hover = (event: PointerEvent) => {
      if (event.buttons || !(event.target instanceof Element)) return;
      const owner = event.target.closest('[data-selection-id]');
      if (!owner?.querySelector('[data-layout-track-target]')) return;
      root.removeEventListener('pointerover', hover);
      cancel?.();
      cancel = prepare('shove');
    };
    if (hoverTrack) root.addEventListener('pointerover', hover);
    return () => {
      root.removeEventListener('pointerover', hover);
      cancel?.();
      preparedPackage.current = null;
    };
  }, [
    active,
    visible,
    measured,
    pcb,
    tool,
    filters.track,
    armedTrack,
    fillBusy,
    dragObstacleMode,
    selectedPackage,
    routeClearance,
  ]);
  const trackDragEngine = useMemo(() => {
    if (!draggingTrack || !prepareDrag) return { engine: null, error: '' };
    try {
      return { engine: prepareDrag(), error: '' };
    } catch (error) {
      return { engine: null, error: (error as Error).message };
    }
  }, [prepareDrag, draggingTrack]);
  const atPickup =
    !!armedPointer ||
    (trackDrag?.mode === 'connected' &&
      !footprintDrag &&
      trackDrag.current.x === trackDrag.start.x &&
      trackDrag.current.y === trackDrag.start.y);
  useEffect(() => {
    if (!active || !visible || !atPickup || !prepareDrag || committing || !isOwnedPCB(pcb)) return;
    let idle = window.requestIdleCallback(() => {
      try {
        const engine = prepareDrag();
        if ('prepareObstacles' in engine) engine.prepareObstacles?.();
      } catch {
        // A real movement must exercise the normal error and retry path.
        return;
      }
      idle = window.requestIdleCallback(() => {
        try {
          preparePickupAirwires(pcb);
        } catch {
          // A speculative partition cannot reject a gesture.
        }
      });
    });
    return () => window.cancelIdleCallback(idle);
  }, [active, visible, atPickup, prepareDrag, committing, pcb]);
  const acceptedTrackDrag = useRef<{
    engine: NonNullable<typeof trackDragEngine.engine>;
    pickup: Point;
    posture: boolean;
    delta: Point;
    requested: Point;
    constraint: PCBTrackDragPreview['constraint'];
  } | null>(null);
  function interactiveTrackDragPreview(delta: Point): PCBTrackDragPreview {
    const engine = trackDragEngine.engine;
    if (!engine) return { board: pcb, error: trackDragEngine.error, changedIds: [] };
    if (footprintDrag) return engine.preview(delta, routePosture);
    const accepted = acceptedTrackDrag.current;
    const previous =
      accepted &&
      accepted.engine === engine &&
      accepted.pickup === trackDrag?.pickup &&
      accepted.posture === routePosture
        ? accepted
        : undefined;
    if (
      previous?.constraint &&
      delta.x === previous.requested.x &&
      delta.y === previous.requested.y
    ) {
      // Rejected host commits and unrelated renders retain the displayed
      // boundary exactly, after rechecking it with this gesture's engine.
      const repeated = engine.preview(previous.delta, routePosture);
      if (!repeated.error) return { ...repeated, constraint: previous.constraint };
    }
    return previewConstrainedPCBTrackDrag(engine, pcb, delta, routePosture, previous?.delta);
  }
  const trackDragPreview = useMemo<PCBTrackDragPreview | null>(() => {
    if (!trackDrag || trackDrag.basis !== pcb) return null;
    if (pendingPose?.basis === pcb && pendingPose.track) return pendingPose.track;
    try {
      const delta = {
        x: trackDrag.current.x - trackDrag.start.x,
        y: trackDrag.current.y - trackDrag.start.y,
      };
      const preview = interactiveTrackDragPreview(delta);
      return footprintDrag ? preview : preparePCBTrackPresentation(pcb, preview);
    } catch (error) {
      return { board: pcb, error: (error as Error).message, changedIds: [] };
    }
  }, [pcb, trackDrag, trackDragEngine, routePosture, footprintDrag, pendingPose]);
  useLayoutEffect(() => {
    if (!(globalThis as { __openpeMeasureDrag?: boolean }).__openpeMeasureDrag) return;
    const starts = performance.getEntriesByName('openpe-layout-render-start');
    const start = starts[starts.length - 1];
    performance.clearMarks('openpe-layout-render-start');
    const bucket = (
      globalThis as {
        __openpeLayoutCommits?: { phase: string; actualDuration: number; at: number }[];
      }
    ).__openpeLayoutCommits;
    if (start && bucket)
      bucket.push({
        phase: 'commit',
        actualDuration: performance.now() - start.startTime,
        at: performance.now(),
      });
    const release = (globalThis as { __openpeFootprintRelease?: number }).__openpeFootprintRelease;
    if (release === undefined || committing) return;
    delete (globalThis as { __openpeFootprintRelease?: number }).__openpeFootprintRelease;
    performance.mark('openpe-footprint-committed');
    (globalThis as { __openpeFootprintCommitMs?: number }).__openpeFootprintCommitMs =
      performance.now() - release;
  });
  useLayoutEffect(() => {
    if (!trackDrag || footprintDrag || !trackDragEngine.engine || trackDrag.basis !== pcb) {
      acceptedTrackDrag.current = null;
    } else if (trackDragPreview && !trackDragPreview.error) {
      acceptedTrackDrag.current = {
        engine: trackDragEngine.engine,
        pickup: trackDrag.pickup,
        posture: routePosture,
        requested: {
          x: trackDrag.current.x - trackDrag.start.x,
          y: trackDrag.current.y - trackDrag.start.y,
        },
        constraint: trackDragPreview.constraint,
        delta: trackDragPreview.constraint?.appliedDelta ?? {
          x: trackDrag.current.x - trackDrag.start.x,
          y: trackDrag.current.y - trackDrag.start.y,
        },
      };
    }
  }, [pcb, trackDrag, trackDragEngine, trackDragPreview, routePosture, footprintDrag]);
  const trackDragChangedIds = useMemo(
    () => new Set(trackDragPreview?.changedIds),
    [trackDragPreview],
  );
  const routeAnchorResolver = useMemo(
    () =>
      tool === 'route' || tool === 'measure' ? createPCBRouteAnchorResolver(pcb, layers) : null,
    [pcb, layers, tool],
  );
  const measurementAnchors = useMemo(
    () => (tool === 'measure' ? pcbMeasurementAnchors(pcb, layers) : []),
    [pcb, layers, tool],
  );
  const routeAnchor = useMemo<PCBRouteAnchorResult>(
    () =>
      tool === 'route' && !viaTarget && routePointer
        ? resolveRouteAnchor(routePointer)
        : { point: cursor, error: '' },
    [
      routeAnchorResolver,
      tool,
      viaTarget,
      routePointer,
      route?.layer,
      route?.netId,
      layer,
      gridSpacing,
      view.width,
      size.width,
      cursor,
    ],
  );
  const routeHead = routeAnchor.point;
  const proposalBoard = useMemo(
    () =>
      pendingPose?.basis === pcb
        ? pendingPose.board
        : outlineResizePreview
          ? outlineResizePreview.board
          : trackDragPreview
            ? trackDragPreview.board
            : drag && drag.basis === pcb
              ? movePCBSelection(drag.preview, drag.ids, {
                  x: drag.current.x - drag.start.x,
                  y: drag.current.y - drag.start.y,
                })
              : pcb,
    [pcb, drag, trackDragPreview, outlineResizePreview, pendingPose],
  );
  // A plain Move translates the same package graphics as connected Drag but
  // leaves tracks fixed. Rotations, flips, mixed selections and packages with
  // local zones or board edges keep their full drawing and outline calculation.
  const moveIds = useMemo(() => {
    if (positioning) return pendingPose?.moveIds;
    if (
      drag?.basis !== pcb ||
      drag.preview !== pcb ||
      connectedPCBDragKind(drag.ids) !== 'footprint'
    )
      return;
    const ids = new Set(drag.ids.map(({ id }) => id));
    if (
      pcb.footprints.some(
        (fp) =>
          ids.has(fp.id) && (fp.zones?.length || fp.graphics.some((g) => g.layer === 'Edge.Cuts')),
      )
    )
      return;
    return drag.ids;
  }, [pcb, drag?.basis, drag?.preview, drag?.ids, positioning, pendingPose?.moveIds]);
  // Speculation is limited to ordinary-size documents. Use the same detached
  // board for drawing and clicking, even if preparation only ran one step.
  const preparePosition =
    active &&
    visible &&
    !committing &&
    !analysisPicking &&
    (footprintDrag || !!moveIds) &&
    !trackDragPreview?.error &&
    (projectSource?.length ?? 0) <= MAX_PROJECT_BYTES &&
    isOwnedPCB(pcb)
      ? onPreparePosition
      : undefined;
  const placed = useMemo(() => {
    if (!preparePosition || proposalBoard === pcb) return proposalBoard;
    try {
      return ownProjectData(proposalBoard, pcb, MAX_NATIVE_PCB_NODES);
    } catch {
      // Keep invalid poses retryable. Commit will report the exact error.
      return proposalBoard;
    }
  }, [proposalBoard, pcb, preparePosition]);
  const poseRevision = getRevision?.();
  useLayoutEffect(() => {
    if (!preparePosition || placed === pcb || !isOwnedPCB(placed)) return;
    return preparePosition(
      placed,
      () =>
        latestBoard.current === pcb &&
        !pendingCommit.current &&
        !!svg.current &&
        !svg.current.hasAttribute('data-layout-camera-view'),
    );
  }, [preparePosition, placed, pcb, poseRevision]);
  // D and M have an explicit pickup. Split the drawing once when the tool
  // starts, including at the original position. A mouse press still has to
  // cross the selection threshold before it can move anything.
  const showFootprintMotion = footprintDrag
    ? !!trackDragPreview && !trackDragPreview.error
    : !!moveIds && (drag?.mode === 'move' || placed !== pcb);
  const motionBoard = showFootprintMotion ? pcb : placed;
  const footprintPositionEdit =
    positioning || footprintDrag || drag?.ids.some(({ kind }) => kind === 'footprint')
      ? 'footprint-position'
      : undefined;
  const attachedCopper = useMemo(() => hasNativePCBTeardrops(pcb), [pcb]);
  // The tool already checked this candidate. Do not treat the pending
  // replacement as an unreviewed route drag while waiting for the refill.
  const fillMotionBoard =
    tool === 'teardrops' && committing
      ? pcb
      : footprintPositionEdit
        ? attachedCopper
          ? placed
          : pcb
        : motionBoard;
  const footprintMotionIds = useMemo(() => {
    const ids = footprintDrag ? trackDrag?.ids : moveIds;
    if (!ids) return null;
    const engine = footprintDrag && trackDragEngine.engine;
    const leads =
      engine && 'leadIds' in engine && Array.isArray(engine.leadIds) ? engine.leadIds : [];
    const padOwners = new Map<string, Footprint>();
    const footprints = new Set(ids.map(({ id }) => id));
    for (const footprint of pcb.footprints)
      if (footprints.has(footprint.id))
        for (const pad of footprint.pads) padOwners.set(pad.id, footprint);
    return { footprints, leads: new Set(leads), padOwners };
  }, [footprintDrag, trackDrag?.ids, moveIds, trackDragEngine.engine, pcb.footprints]);
  useLayoutEffect(() => {
    if (!showFootprintMotion || !footprintMotionIds) return;
    return selectionPaint.hide(footprintMotionIds.footprints, footprintMotionIds.leads);
  }, [selectionPaint, showFootprintMotion, footprintMotionIds]);
  const displayBoard = useMemo(
    () =>
      placement && !committing
        ? { ...motionBoard, footprints: [...motionBoard.footprints, { ...placement, ...cursor }] }
        : motionBoard,
    [motionBoard, placement, cursor, committing],
  );
  // Free positioning retains saved pours unless an attachment needs a refill.
  // Move can detach the old tracks. Keep its exact airwires on every pose.
  const connectivityBoard = moveIds ? placed : motionBoard;
  // Detach stale fills only for airwires. Replayed analysis of this exact
  // pose can share its owned input. Placement keeps the saved copper.
  const presentation = useMemo(() => {
    try {
      const board = invalidatePCBFill(pcb, connectivityBoard);
      return {
        board:
          moveIds && board !== pcb && isOwnedPCB(pcb)
            ? ownProjectData(board, pcb, MAX_NATIVE_PCB_NODES)
            : board,
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [pcb, connectivityBoard, moveIds]);
  const acceptedFillPreview = useMemo(() => {
    try {
      return { ...preparePCBFillPreview(pcb, fillMotionBoard, fillRules), error: '' };
    } catch (error) {
      return { zones: [], changed: true, error: (error as Error).message };
    }
  }, [pcb, fillMotionBoard, fillRules]);
  const backgroundFill = usePCBFillWorker(
    pcb,
    fillMotionBoard,
    active &&
      visible &&
      !committing &&
      !annotationDisabled &&
      layers.copper &&
      acceptedFillPreview.changed &&
      !acceptedFillPreview.error &&
      !outlineResizePreview?.error &&
      !trackDragPreview?.error,
    getRevision?.(),
    fillRules,
  );
  const fillPreview = useMemo(() => {
    const completed = backgroundFill.completed;
    if (!completed || completed.error !== undefined) return acceptedFillPreview;
    try {
      return {
        ...preparePCBFillPreview(pcb, fillMotionBoard, fillRules, completed),
        error: '',
      };
    } catch (error) {
      return { zones: [], changed: true, error: (error as Error).message };
    }
  }, [acceptedFillPreview, backgroundFill.completed, fillMotionBoard, fillRules, pcb]);
  const fillPreviewZones = useMemo(
    () => new Map(fillPreview.zones.map((zone) => [zone.id, zone])),
    [fillPreview.zones],
  );
  const [presentationAnalysis] = useState(createPCBPresentationAnalysis);
  // Keep the original board's expensive fill/connectivity results independently
  // of the current preview so crossing the pickup or cancelling reuses them.
  const baselineConnectivity = useMemo(() => {
    try {
      return { ...presentationAnalysis.connectivity(pcb), error: '' };
    } catch (e) {
      return { edges: [], padCount: 0, warnings: [], error: (e as Error).message };
    }
  }, [pcb]);
  const connectivity = useMemo(() => {
    if (presentation.board === pcb) return baselineConnectivity;
    if (!presentation.board)
      return { edges: [], padCount: 0, warnings: [], error: presentation.error };
    try {
      return { ...presentationAnalysis.connectivity(presentation.board), error: '' };
    } catch (e) {
      return { edges: [], padCount: 0, warnings: [], error: (e as Error).message };
    }
  }, [presentation, pcb, baselineConnectivity]);
  const boardRegions = useMemo(() => {
    try {
      return boardPolygons(motionBoard);
    } catch {
      return null;
    }
  }, [motionBoard.graphics, motionBoard.footprints]);
  const boardSurface = useMemo(
    () => (boardRegions ? polygonPath(boardRegions) : ''),
    [boardRegions],
  );
  const validNet = pcb.nets.some((n) => n.id === net) ? net : (pcb.nets[0]?.id ?? '');
  const netOptions = useMemo(
    () => pcb.nets.map((n) => ({ value: n.id, label: n.name })),
    [pcb.nets],
  );
  const routers = useMemo(
    () =>
      new Map<CopperLayer, { engine: ReturnType<typeof createPCBRouter> | null; error: string }>(
        pcb.layers.map((copperLayer) => {
          if (!route) return [copperLayer, { engine: null, error: '' }] as const;
          try {
            return [
              copperLayer,
              {
                engine: createPCBRouter(pcb, {
                  layer: copperLayer,
                  netId: route.netId,
                  width,
                  clearance: routeClearance,
                  walkAround: true,
                }),
                error: '',
              },
            ] as const;
          } catch (error) {
            return [copperLayer, { engine: null, error: (error as Error).message }] as const;
          }
        }),
      ),
    [pcb, route?.netId, Boolean(route), width, routeClearance],
  );
  const router = routers.get(route?.layer ?? layer) ?? { engine: null, error: '' };
  const viaObstacleBoard = useMemo(
    () =>
      route?.legs.length
        ? {
            ...pcb,
            vias: [...pcb.vias, ...route.legs.map((leg) => leg.via)],
          }
        : pcb,
    [pcb, route?.legs],
  );
  const viaValidator = useMemo(
    () =>
      tool !== 'via' && !route
        ? { validate: () => '' }
        : createPCBViaValidator(viaObstacleBoard, {
            netId: route?.netId ?? validNet,
            diameter: viaDiameter,
            drill: viaDrill,
            clearance: routeClearance,
          }),
    [
      viaObstacleBoard,
      route?.netId,
      Boolean(route),
      tool,
      validNet,
      viaDiameter,
      viaDrill,
      routeClearance,
    ],
  );
  const lockedViaValidators = useMemo(
    () =>
      route?.legs.map((leg) =>
        createPCBViaValidator(
          {
            ...pcb,
            vias: [
              ...pcb.vias,
              ...route.legs.filter((other) => other !== leg).map((other) => other.via),
            ],
          },
          {
            netId: route.netId,
            diameter: leg.via.diameter,
            drill: leg.via.drill,
            clearance: routeClearance,
          },
        ),
      ) ?? [],
    [pcb, route?.legs, route?.netId, routeClearance],
  );
  const routeValidators = useMemo(
    () => ({
      track(copperLayer: CopperLayer, points: Point[], spend: () => void) {
        const entry = routers.get(copperLayer);
        return (
          entry?.error ||
          entry?.engine?.validate(points, spend) ||
          (entry?.engine ? '' : 'Routing geometry is unavailable. Restart the route.')
        );
      },
      via(index: number, at: Point, spend: () => void) {
        return lockedViaValidators[index].validate(at, spend);
      },
    }),
    [routers, lockedViaValidators],
  );
  const netNames = useMemo(() => new Map(pcb.nets.map((n) => [n.id, n.name])), [pcb.nets]);
  // Keep the display maps and the GPU batch itself when only a package
  // without local copper moves. The selection and editing model uses pcb.
  const copperKey = useMemo(() => copperDisplayKey(pcb), [pcb]);
  const nativeZones = useMemo(() => worldZones(pcb), [copperKey]);
  const exceedsFillAnalysis = useMemo(() => exceedsCopperDisplayLimit(nativeZones), [nativeZones]);
  const [emptyCopper] = useState(() => ({ fills: new Map<string, Polygon[]>(), error: '' }));
  const baselineCopper = useMemo(() => {
    if (!layers.copper || exceedsFillAnalysis) return emptyCopper;
    try {
      const fills = presentationAnalysis.copper(pcb);
      return fills.size ? { fills, error: '' } : emptyCopper;
    } catch (e) {
      return { fills: new Map<string, Polygon[]>(), error: (e as Error).message };
    }
  }, [copperKey, layers.copper, emptyCopper, exceedsFillAnalysis]);
  const baselineCopperPaths = useMemo(
    () =>
      exceedsFillAnalysis
        ? new Map(
            nativeZones
              .filter((zone) => zone.layer.endsWith('.Cu') && zone.filledPolygons?.length)
              .map((zone) => [zone.id, pcbSavedZoneDisplayPath(zone)]),
          )
        : new Map(
            [...baselineCopper.fills].map(([id, polygons]) => [id, displayedCopperPath(polygons)]),
          ),
    [baselineCopper.fills, exceedsFillAnalysis, nativeZones],
  );
  const copper = baselineCopper;
  const syncNotice = useLayoutNotice(syncStatus);
  const copperNotice = useLayoutNotice(copper);
  const notice = error
    ? { message: error, onDismiss: () => setError('') }
    : syncNotice ?? copperNotice;
  const copperPaths = useMemo(
    () =>
      backgroundFill.completed?.paths
        ? new Map(backgroundFill.completed.paths)
        : baselineCopperPaths,
    [backgroundFill.completed, baselineCopperPaths],
  );
  const technicalZoneDrawing = useMemo(
    () =>
      nativeZones
        .filter(
          (zone) =>
            (zone.layer.endsWith('.Mask') || zone.layer === 'Edge.Cuts') &&
            zone.filledPolygons?.length,
        )
        .map((zone) => ({ id: zone.id, layer: zone.layer, path: pcbSavedZoneDisplayPath(zone) })),
    [nativeZones],
  );
  const selectionZones = useMemo(
    () => new Map(nativeZones.map((zone) => [zone.id, zone])),
    [nativeZones],
  );
  const footprintGraphics = useMemo(
    () =>
      new Map(
        pcb.footprints.flatMap((footprint) =>
          footprint.graphics.map((graphic) => [graphic.id, graphic] as const),
        ),
      ),
    [pcb.footprints],
  );
  const copperZones = useMemo(
    () => (layers.copper ? (fillPreview.changed ? fillPreview.zones : nativeZones) : []),
    [nativeZones, layers.copper, fillPreview],
  );
  const vectorFills = useMemo(
    () =>
      layers.copper && (fillPreview.changed || copperPaths !== baselineCopperPaths)
        ? vectorFillLayers(nativeZones, copperZones, baselineCopperPaths, copperPaths)
        : undefined,
    [
      layers.copper,
      fillPreview.changed,
      nativeZones,
      copperZones,
      baselineCopperPaths,
      copperPaths,
    ],
  );
  const trackMasks = useMemo(
    () =>
      vectorFills?.size &&
      boardRegions &&
      copperPaths === baselineCopperPaths &&
      !exceedsFillAnalysis
        ? trackFillMasks(
            vectorFills,
            nativeZones,
            fillPreview.zones,
            baselineCopperPaths,
            boardRegions,
          )
        : undefined,
    [
      vectorFills,
      boardRegions,
      copperPaths,
      baselineCopperPaths,
      exceedsFillAnalysis,
      nativeZones,
      fillPreview.zones,
    ],
  );
  const committedDisplayLayers = useRef<BoardLayer[]>([]);
  const displayLayers = useMemo(() => {
    const next = pcbDisplayLayers(pcb);
    const previous = committedDisplayLayers.current;
    return previous.length === next.length &&
      previous.every((layer, index) => layer === next[index])
      ? previous
      : next;
  }, [
    pcb.layers,
    pcb.graphics,
    pcb.zones,
    pcb.footprints,
    pcb.referenceImages,
    pcb.barcodes,
    pcb.nativeTables,
  ]);
  useLayoutEffect(() => {
    committedDisplayLayers.current = displayLayers;
  }, [displayLayers]);
  const physicalLayerOrder = useMemo(
    () => pcbDisplayLayerPaintOrder(layers, copperLayers),
    [layers, copperLayers],
  );
  const paintLayerOrder = useMemo(
    () =>
      priorityLayer
        ? pcbActiveLayerPaintOrder(physicalLayerOrder, priorityLayer)
        : physicalLayerOrder,
    [physicalLayerOrder, priorityLayer],
  );
  const powerIntegrityField = usePowerIntegrityFieldView(
    pcb,
    powerIntegrityResult?.field,
    copperLayers,
    paintLayerOrder,
    activeLayer,
    hiddenNets,
    layers.copper,
  );
  const setPowerIntegrityProbe = powerIntegrityField.setProbePosition;
  useEffect(() => {
    const copperLayer = copperLayers.includes(layer) ? layer : copperLayers[0];
    if (copperLayer !== layer) setLayer(copperLayer);
    if (priorityLayer !== null && !displayLayers.includes(priorityLayer)) setPriorityLayer(null);
  }, [displayLayers, copperLayers, layer, priorityLayer]);
  const appearanceBoard = useMemo(
    () => ({ layers: pcb.layers, nets: pcb.nets }),
    [pcb.layers, pcb.nets],
  );
  const [emptyNetEdges] = useState<readonly { netId: string }[]>([]);
  const [netEdgePresentation] = useState(createLayoutNetEdges);
  const committedNetEdges = useRef<LayoutNetEdges | null>(null);
  const appearanceEdges =
    appearanceTab === 'nets'
      ? netEdgePresentation.prepare(connectivity.edges, committedNetEdges.current)
      : emptyNetEdges;
  useLayoutEffect(() => {
    if (appearanceTab === 'nets') committedNetEdges.current = appearanceEdges;
  }, [appearanceTab, appearanceEdges]);
  // React owns each keyed body's transform. The camera owns the local padding,
  // so a translation must not dispose its binding or measure the entire SVG.
  const committedBodies = useRef<Map<string, ReturnType<typeof pcbFootprintBodyBounds>> | null>(
    null,
  );
  const footprintBounds = useMemo(() => {
    const previous = committedBodies.current;
    const bounds = new Map(
      displayBoard.footprints.map((footprint) => [
        footprint.id,
        pcbFootprintBodyBounds({ layers: pcb.layers }, footprint, layers),
      ]),
    );
    if (!previous || previous.size !== bounds.size) return bounds;
    for (const [id, next] of bounds) {
      const old = previous.get(id);
      if (next === old) continue;
      if (
        !old ||
        !next ||
        old.minX !== next.minX ||
        old.minY !== next.minY ||
        old.maxX !== next.maxX ||
        old.maxY !== next.maxY
      )
        return bounds;
    }
    return previous;
  }, [pcb.layers, displayBoard.footprints, layers]);
  useLayoutEffect(() => {
    committedBodies.current = footprintBounds;
  }, [footprintBounds]);
  const bodyTargetsInteractive = tool === 'annotate' || (tool === 'select' && filters.footprint);
  const inspectedAnalysisFootprint =
    analysisComponentDetail &&
    active &&
    visible &&
    !annotationDisabled &&
    selectedFootprint &&
    selectedFootprint.side === analysisComponentSurface &&
    footprintBounds.get(selectedFootprint.id) &&
    pcbSelectionEligible(pcb, { kind: 'footprint', id: selectedFootprint.id }, filters)
      ? selectedFootprint
      : null;
  useLayoutEffect(() => {
    onAnalysisComponentChange?.(inspectedAnalysisFootprint);
    return () => onAnalysisComponentChange?.(null);
  }, [onAnalysisComponentChange, inspectedAnalysisFootprint]);
  const zoneFootprints = useMemo(
    () => (motionBoard.footprints.some((f) => f.zones?.length) ? motionBoard.footprints : null),
    [motionBoard.footprints],
  );
  const { zoneOwners, lockedFootprintZones } = useMemo(() => {
    const zoneOwners = new Map<string, string>();
    const lockedFootprintZones = new Set<string>();
    for (const owner of zoneFootprints ?? [])
      for (const zone of owner.zones ?? []) {
        zoneOwners.set(zone.id, owner.id);
        if (owner.locked) lockedFootprintZones.add(zone.id);
      }
    return { zoneOwners, lockedFootprintZones };
  }, [zoneFootprints]);
  const committedZonePaths = useRef<ReturnType<typeof preparePCBZoneOutlinePaths>['cache']>(
    new Map(),
  );
  const committedZoneDrawingPaths = useRef<ReturnType<typeof preparePCBZoneOutlinePaths>['paths']>(
    new Map(),
  );
  const ownedZonePaths = useMemo(
    () =>
      isOwnedProjectNode(motionBoard.zones)
        ? preparePCBZoneOutlinePaths(motionBoard.zones, committedZonePaths.current)
        : null,
    [motionBoard.zones],
  );
  const zonePaths =
    ownedZonePaths ?? preparePCBZoneOutlinePaths(motionBoard.zones, committedZonePaths.current);
  const previousZoneDrawingPaths = committedZoneDrawingPaths.current;
  let zoneOutlinePaths = zonePaths.paths;
  // Track-only previews retain this private map. Compare entries only when
  // outline preparation actually supplied another map, preserving its order.
  if (
    zoneOutlinePaths !== previousZoneDrawingPaths &&
    zoneOutlinePaths.size === previousZoneDrawingPaths.size
  ) {
    const previousZoneDrawingEntries = [...previousZoneDrawingPaths];
    if (
      [...zoneOutlinePaths].every(([id, drawing], index) => {
        const previous = previousZoneDrawingEntries[index];
        return (
          previous?.[0] === id &&
          previous[1].path === drawing.path &&
          previous[1].target === drawing.target
        );
      })
    )
      zoneOutlinePaths = previousZoneDrawingPaths;
  }
  useLayoutEffect(() => {
    committedZonePaths.current = zonePaths.cache;
    committedZoneDrawingPaths.current = zoneOutlinePaths;
  }, [zonePaths, zoneOutlinePaths]);
  useLayoutEffect(() => {
    coordinates.update(tool === 'route' && !viaTarget ? routeHead : cursorPosition.current);
  }, [coordinates, tool, viaTarget, routeHead]);
  const selectedIds = useMemo(
    () =>
      new Set(pickMode ? [] : tool === 'annotate' ? annotationIds : selection.map(({ id }) => id)),
    [pickMode, tool === 'annotate', tool === 'annotate' ? annotationIds : selection],
  );
  const pickupInk = useMemo(() => {
    if (
      tool !== 'select' ||
      !selectedFootprint ||
      selectedFootprint.locked ||
      !selectedIds.has(selectedFootprint.id)
    )
      return null;
    const bounds = footprintBounds.get(selectedFootprint.id);
    return bounds ? layoutPickupInk(selectedFootprint, bounds, pcb.tracks) : null;
  }, [tool, selectedFootprint, selectedIds, footprintBounds, pcb.tracks]);
  // During package translation every changed ID belongs to the moving
  // overlay. Its own selection paint still follows the exact preview. Passing
  // a new Set to the stationary GPU layers would repaint them on every pose.
  const drawingSelection = useMemo(
    () =>
      !showFootprintMotion && trackDragChangedIds.size
        ? new Set([...selectedIds, ...trackDragChangedIds])
        : selectedIds,
    [selectedIds, trackDragChangedIds, showFootprintMotion],
  );
  // Publish only committed selection state. Abandoned/concurrent renders cannot
  // change the retained drawing, and layout effects update paint before display.
  useLayoutEffect(() => {
    selectionPaint.update(drawingSelection, pickupInk?.vectors);
  }, [selectionPaint, drawingSelection, pickupInk]);
  useLayoutEffect(() => {
    if (!analysisNetSelectionRef) return;
    const readSelection = () => {
      const netId = visible ? selectedCopperNet(pcb, selection, inspectedPad?.netId) : undefined;
      return netId ? { board: pcb, netId } : null;
    };
    analysisNetSelectionRef.current = readSelection;
    return () => {
      if (analysisNetSelectionRef.current === readSelection) analysisNetSelectionRef.current = null;
    };
  }, [analysisNetSelectionRef, pcb, selection, inspectedPad?.netId, visible]);
  useLayoutEffect(() => {
    if (!agentContextRef) return;
    if (!visible) {
      agentContextRef.current = null;
      return;
    }
    const context = {
      boardId: pcb.id,
      tool,
      selection: pickMode ? [] : selection,
      annotationIds,
      annotationMode,
      viewport: { ...view, height: view.width / ratio },
      layers,
      filters,
      hiddenNets: [...hiddenNets],
      highlightNets: [...highlightNets],
      layer,
      priorityLayer,
      net: validNet,
      inspectedPadId: paintedPadId,
      inspector,
      visualizationOpen: sidebarVisible && visualizationExpanded,
      appearanceTab,
      selectionFiltersOpen: sidebarVisible && selectionFiltersOpen,
      mouseDragTrackBehavior: mouseDragTracks,
      error,
      previewError:
        outlineResizePreview?.error ||
        trackDragPreview?.error ||
        fillPreview.error ||
        backgroundFill.error ||
        routingIssue,
      boardOutlineResize:
        outlineResize && !outlineResize.rectangle.zoneId
          ? {
              graphicIds: [...outlineResize.rectangle.ids],
              handle: outlineResize.handle,
              bounds: outlineResizePreview ? { ...outlineResizePreview.bounds } : undefined,
              blocked: Boolean(
                outlineResizePreview?.error || fillPreview.error || backgroundFill.error,
              ),
            }
          : null,
      zoneResize: outlineResize?.rectangle.zoneId
        ? {
            zoneId: outlineResize.rectangle.zoneId,
            handle: outlineResize.handle,
            bounds: outlineResizePreview ? { ...outlineResizePreview.bounds } : undefined,
            blocked: Boolean(
              outlineResizePreview?.error || fillPreview.error || backgroundFill.error,
            ),
          }
        : null,
      connectedTrackDrag:
        trackDrag && !footprintDrag
          ? {
              mode: trackDrag.mode,
              trackIds: trackDrag.ids.map((item) => item.id),
              pickup: trackDrag.pickup ? { ...trackDrag.pickup } : undefined,
              endpointTolerance:
                trackDrag.mode === 'corner' ? trackDrag.endpointTolerance : undefined,
              posture: trackDrag.mode === 'connected' ? routePosture : undefined,
              delta: {
                x: trackDrag.current.x - trackDrag.start.x,
                y: trackDrag.current.y - trackDrag.start.y,
              },
              clearance: routeClearance,
              obstacleMode: trackDrag.mode === 'connected' ? dragObstacleMode : undefined,
              blocked: Boolean(trackDragPreview?.error),
              constrained: Boolean(trackDragPreview?.constraint),
              appliedDelta: trackDragPreview?.constraint?.appliedDelta,
            }
          : null,
      routing: {
        width,
        clearance: routeClearance,
        angle: routeMode,
        obstacleMode: routeObstacleMode,
        useExistingTrackWidth: false,
        activeLayer: route?.layer ?? layer,
        viaTarget,
        lockedLegCount: route?.legs.length ?? 0,
        viaDiameter,
        viaDrill,
        head: routeHead,
        snapTarget: routeAnchor.target
          ? { kind: routeAnchor.target.kind, id: routeAnchor.target.id }
          : null,
      },
    };
    agentContextRef.current = context;
    return () => {
      if (agentContextRef.current === context) agentContextRef.current = null;
    };
  });
  // Coordinates update existing line nodes. Track metadata refreshes only
  // their hit targets; viewport and non-track tree changes replace the binding.
  useLayoutEffect(() => {
    const target = svg.current;
    if (!visible || !target || !measured) return;
    const applyCamera = createLayoutCameraApplicator(target, {
      fixedTargets: true,
      compositor: true,
      frameReserve: true,
      frameScheduled: true,
      trackTargets: cameraTrackTargets,
      onPresented: camera.present,
    });
    let previousScale = Number.NaN;
    const apply = (immediate = false) => {
      if (svg.current !== target) return;
      const current = camera.getSnapshot();
      const scale = current.width / size.width;
      if (immediate) applyCamera.applyNow(current, size, scale !== previousScale);
      else applyCamera(current, size, scale !== previousScale);
      previousScale = scale;
      if (agentContextRef?.current)
        agentContextRef.current.viewport = { ...current, height: current.width / ratio };
    };
    const replay = () => {
      const current = camera.getSnapshot();
      const presented = applyCamera.getPresentedView();
      // Re-reading computed transforms after every React commit forces layout
      // across the board. A settled binding with the same snapshot and exact
      // native viewBox has no camera work. New targets, transient poses and
      // stale concurrent writes still pass through the full native boundary.
      if (
        presented?.x === current.x &&
        presented.y === current.y &&
        presented.width === current.width &&
        !target.hasAttribute('data-layout-camera-view') &&
        target.getAttribute('viewBox') ===
          `${current.x} ${current.y} ${current.width} ${current.width / ratio}`
      )
        return;
      flushLayoutCamera(target);
      apply(true);
    };
    committedCameraApply.current = replay;
    committedCameraBinding.current = applyCamera;
    if (pan.current) pan.current.cameraLease = applyCamera.beginPan();
    const unsubscribe = camera.subscribe(apply);
    return () => {
      unsubscribe();
      applyCamera.dispose();
      if (committedCameraApply.current === replay) committedCameraApply.current = null;
      if (committedCameraBinding.current === applyCamera) committedCameraBinding.current = null;
    };
  }, [
    camera,
    cameraTrackTargets,
    visible,
    measured,
    size.width,
    size.height,
    ratio,
    agentContextRef,
    motionBoard.vias,
    motionBoard.graphics,
    footprintBounds,
    layers,
    grid,
    gridSpacing,
    copperLayers,
    layer,
    priorityLayer,
    layers,
  ]);
  useLayoutEffect(() => {
    const binding = committedCameraBinding.current;
    if (!binding || !cameraTrackTargets.hasAdditions) return;
    binding.refreshTracks({ gesture: Boolean(trackDrag || pendingPose) });
  });
  useLayoutEffect(() => {
    // An unrelated concurrent render may have captured older viewport props.
    // Reapply the current camera after that DOM commit, retaining the bound
    // targets and their scale state instead of querying the board again.
    committedCameraApply.current?.();
  });
  useEffect(() => {
    cancelGesture();
    setSelection((current) => {
      if (!current.length) return current;
      const eligible = new Set(
        allVisibleSelections(true, layers).map((item) => `${item.kind}:${item.id}`),
      );
      const next = current.filter((item) => eligible.has(`${item.kind}:${item.id}`));
      return next.length === current.length ? current : next;
    });
    if (inspectedPadId && !eligiblePadId(inspectedPadId)) setInspector(false);
    setInspectedPadId(eligiblePadId);
  }, [layers, filters, leftButtonDrag]);
  useEffect(() => {
    if (!annotationSelectableIds) return;
    setAnnotationIds((current) => {
      const next = current.filter((id) => annotationSelectableIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [annotationSelectableIds]);

  useEffect(() => {
    if (previousBoard.current === pcb) return;
    previousBoard.current = pcb;
    cancelTrackDragFrame();
    setOutlineResize(null);
    setDrag(null);
    setTrackDrag(null);
    setMarquee(null);
    setSelectionChoice(null);
    setRoute(null);
    setRoutePointer(null);
    lastCanvasPoint.current = null;
    setViaTarget(null);
    setOutline(null);

    setPlacement(null);
    setGesture(null);
    releasePointer();
    setSelection((current) => {
      // Locking an inspected object keeps it available for immediate unlocking.
      // New picks and explicit filter changes still enforce Locked items.
      const next = current.filter((s) => pcbLockObject(pcb, s));
      return next.length === current.length ? current : next;
    });
    if (manualHighlightNets) {
      const retained = [...manualHighlightNets].filter((id) => pcb.nets.some((n) => n.id === id));
      setHighlightNets(new Set(retained));
    }
  }, [pcb]);
  useEffect(() => {
    if (active) return;
    cancelGesture();
    pointerPosition.current = null;
    lastCanvasPoint.current = null;
    setRoutePointer((current) =>
      current ? { ...current, gridDisabled: false, objectSnap: true } : current,
    );
  }, [active]);
  useLayoutEffect(() => {
    setSelectionChoice(null);
    if (analysisProbing) activate('select', true);
  }, [analysisProbing]);
  useEffect(() => {
    if (visible) return;
    setSelectionChoice(null);
    if (pan.current) releasePointer();
    // Leaving this view cancels unfinished drawing transactions. Temporary
    // modal input suspension keeps them, along with retained tool settings.
    setRoute(null);
    setRoutePointer(null);
    setViaTarget(null);
    setOutline(null);

    setPlacement(null);
    setChoosing(false);
    setError('');
  }, [visible]);
  useEffect(() => {
    if (!active || !visible) return;
    const releasePan = () => {
      if (pan.current) releasePointer();
    };
    window.addEventListener('blur', releasePan);
    return () => window.removeEventListener('blur', releasePan);
  }, [active, visible]);
  useEffect(() => {
    if (!active || tool !== 'route') return;
    const released = (event: KeyboardEvent) => routingModifiers(event);
    const reset = () =>
      setRoutePointer((current) =>
        current ? { ...current, gridDisabled: false, objectSnap: true } : current,
      );
    document.addEventListener('keydown', released, true);
    document.addEventListener('keyup', released, true);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('keydown', released, true);
      document.removeEventListener('keyup', released, true);
      window.removeEventListener('blur', reset);
    };
  }, [active, tool]);
  useEffect(() => {
    if (active && tool === 'place' && placement && !choosing)
      svg.current?.focus({ preventScroll: true });
  }, [active, tool, placement, choosing]);
  useEffect(() => {
    if (active && drag?.mode === 'move') svg.current?.focus({ preventScroll: true });
  }, [active, drag?.mode]);
  useEffect(() => {
    if (active && trackDrag) svg.current?.focus({ preventScroll: true });
  }, [active, Boolean(trackDrag)]);
  useEffect(() => {
    if (active && visible && canvasFocusRequest && !hasOpenOverlay()) focusCanvas();
  }, [canvasFocusRequest]);
  useEffect(() => {
    if (active && viaTarget) svg.current?.focus({ preventScroll: true });
  }, [active, viaTarget]);
  useEffect(() => {
    if (!propertiesActive || inspectorFocus === focusedInspectorRequest.current) return;
    focusedInspectorRequest.current = inspectorFocus;
    const control =
      propertiesPanel.current?.querySelector<HTMLElement>(
        '.layout-inspector-content input:not([disabled]), .layout-inspector-content [role="combobox"], .layout-inspector-content button:not([disabled])',
      ) ?? propertiesPanel.current?.querySelector<HTMLElement>('button');
    control?.focus({ preventScroll: true });
  }, [propertiesActive, inspectorFocus]);
  useLayoutEffect(() => {
    if (!host.current) return;
    let previous: DOMRect | undefined;
    const resizeAnchor = drawingResizeAnchor(host.current);
    // Reading computed style on the hidden editor would force a style pass
    // over the entire newly mounted schematic. Read it with the first real
    // viewport measurement, before the board can paint.
    const palette = () => {
      if (!host.current) return;
      const rgb = getComputedStyle(host.current)
        .backgroundColor.match(/[\d.]+/g)
        ?.slice(0, 3)
        .map(Number);
      if (rgb?.length === 3)
        setDarkBoard((rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) / 255 < 0.5);
    };
    const theme = new MutationObserver(palette);
    const update = () => {
      const next = host.current?.getBoundingClientRect();
      if (!next || next.width < 1 || next.height < 1) return;
      const before = previous;
      const anchor = resizeAnchor();
      setSize({ width: next.width, height: next.height });
      if (!before) {
        palette();
        theme.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['style', 'data-theme'],
        });
        setMeasured(true);
        if (camera.getSnapshot() === initialCamera)
          setView(
            fittedView(latestBoard.current, next.width, next.height, 'all', defaultPCBDisplay()),
          );
      } else setView((current) => resizeDrawingView(current, before, next, anchor));
      previous = next;
    };
    // Measure a visible shell before binding the camera and fitting the board.
    // Keep the board and its overlay at the same screen coordinates during
    // a dock drag. Each new viewBox must be committed before paint.
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width && entry.contentRect.height) flushSync(update);
    });
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      theme.disconnect();
    };
  }, []);

  function placementPackage(next: PCB) {
    const prepared = placementSource.current;
    return prepared &&
      !pcb.footprints.some((fp) => fp.id === prepared.id) &&
      next.footprints.some((fp) => fp.id === prepared.id)
      ? prepared.source
      : undefined;
  }
  function commit(next: PCB) {
    if (!active || analysisPicking || pendingCommit.current || next === pcb) return false;
    try {
      // Reuse the exact unchanged subtrees for both the pending pose and Core.
      // Comparing two serialized boards would also visit every saved pour.
      if (isOwnedPCB(pcb)) return placeBoard(ownProjectData(next, pcb, MAX_NATIVE_PCB_NODES));
      return JSON.stringify(next) !== JSON.stringify(pcb) && placeBoard(next);
    } catch (error) {
      setError((error as Error).message);
      return false;
    }
  }
  // Keep the exact pose visible until Core accepts the matching contours.
  // Failed explicit gestures are retryable. Cancellation never replays them.
  function placeBoard(
    next: PCB,
    options: {
      edit?: 'footprint-position';
      track?: PCBTrackDragPreview;
      waiting?: () => void;
      accepted?: () => void;
      rejected?: () => void;
    } = {},
  ) {
    if (!active || analysisPicking || pendingCommit.current || next === pcb) return false;
    const control = new AbortController();
    const complete = (accepted: boolean, error?: unknown) => {
      if (control.signal.aborted) return false;
      if (pendingCommit.current === control) {
        pendingCommit.current = null;
        setPendingPose(null);
      }
      if (accepted) {
        setError('');
        options.accepted?.();
      } else if (latestBoard.current === pcb) {
        if (error) setError(error instanceof Error ? error.message : String(error));
        options.rejected?.();
      }
      return accepted;
    };
    try {
      const source = placementPackage(next);
      const accepted = onCommit(next, source, options.edit, control.signal);
      if (!(accepted instanceof Promise)) return complete(accepted);
      pendingCommit.current = control;
      setPendingPose({
        basis: pcb,
        board: next,
        positioning: options.edit === 'footprint-position',
        moveIds: options.edit === 'footprint-position' ? moveIds : undefined,
        track: options.track,
      });
      options.waiting?.();
      return accepted.then(
        (ok) => complete(ok),
        (error) => complete(false, error),
      );
    } catch (error) {
      return complete(false, error);
    }
  }
  function containsTeardrops(ids: Selection[]) {
    return ids.some(
      (item) => item.kind === 'zone' && pcb.zones.some((z) => z.id === item.id && z.teardrop),
    );
  }
  function editableSelection(ids: Selection[]) {
    try {
      if (containsTeardrops(ids))
        throw new Error('Use Teardrops to replace or remove generated copper.');
      assertPCBSelectionUnlocked(pcb, ids);
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    }
  }
  function updateTrack(changes: Parameters<typeof setPCBTrackProperties>[2]) {
    if (!selectedTrack) return false;
    try {
      const next = setPCBTrackProperties(pcb, selectedTrack.id, changes);
      return commit(preparePCBTrackCandidate(pcb, next));
    } catch (error) {
      setError((error as Error).message);
      return false;
    }
  }
  function activate(next: Tool, retainAnalysisProbe = false) {
    if (analysisPicking && next !== 'select') return false;
    if (
      (next === 'route' || next === 'via') &&
      (pcb.arcTracks?.length || pcb.tuningPatterns?.length)
    ) {
      const feature = pcb.arcTracks?.length ? 'imported arc tracks' : 'native tuning patterns';
      setError(`This board contains ${feature}. Use Source to edit copper.`);
      return false;
    }
    measurement.clear();
    if (!retainAnalysisProbe) onAnalysisProbe?.(null);
    cancelGesture();
    setTool(next);
    setCursor(cursorPosition.current);
    setChoosing(false);
    setRoute(null);
    setRoutePointer(null);
    setViaTarget(null);
    setOutline(null);

    setPlacement(null);
    setGesture(null);
    setError('');
    if (next === 'outline' || next === 'zone')
      setLayers((current) =>
        current[outlineLayer] ? current : { ...current, [outlineLayer]: true },
      );
    if (next !== 'annotate') setAnnotationIds((current) => (current.length ? [] : current));
    if (!reviewing) focusCanvas();
    return true;
  }
  // Review can also open from the keyboard. Leave the tool only after entry succeeds.
  useLayoutEffect(() => {
    if (reviewing && toolSettings) activate('select');
  }, [reviewing, toolSettings]);
  useLayoutEffect(() => {
    if (analysisPicking) activate('select');
  }, [analysisPicking]);
  useLayoutEffect(() => {
    releasePointer();
    setCopperChoice(null);
  }, [pickMode]);
  useLayoutEffect(() => {
    if (!analysisLocateRef) return;
    const locate = (id: string) => {
      if (
        !active ||
        !visible ||
        annotationDisabled ||
        latestBoard.current !== pcb ||
        hasOpenOverlay()
      )
        return false;
      const footprint = pcb.footprints.find((item) => item.id === id);
      if (!footprint || !pcbSelectionEligible(pcb, { kind: 'footprint', id }, filters))
        return false;
      const bounds = pcbFootprintBodyBounds(pcb, footprint, layers);
      if (!bounds) return false;
      activate('select');
      setInspector(false);
      setInspectedPadId('');
      setSelection([{ kind: 'footprint', id }]);
      const diameter =
        2 *
          Math.hypot(
            Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxX)),
            Math.max(Math.abs(bounds.minY), Math.abs(bounds.maxY)),
          ) +
        4;
      setView((current) => {
        const width = Math.max(8, diameter, diameter * ratio, Math.min(current.width, 50));
        return { x: footprint.x - width / 2, y: footprint.y - width / ratio / 2, width };
      });
      return true;
    };
    analysisLocateRef.current = locate;
    return () => {
      if (analysisLocateRef.current === locate) analysisLocateRef.current = null;
    };
  });
  useLayoutEffect(() => {
    if (!analysisImportBlockRef) return;
    const getBlock = () => {
      if (!active || !visible || latestBoard.current !== pcb || annotationDisabled)
        return 'Return to the current Layout before importing.';
      if (
        tool !== 'select' ||
        outlineResize ||
        drag ||
        trackDrag ||
        marquee ||
        pointer.current !== null
      )
        return 'Finish the current Layout tool or gesture before importing.';
      if (hasOpenOverlay()) return 'Close the current Layout menu or dialog before importing.';
      if (fillBusy || syncStatus?.pending || syncStatus?.error)
        return 'Resolve the pending Layout operation before importing.';
      if (propertiesDraftPending())
        return 'Apply or discard the Layout Properties edits before importing.';
    };
    analysisImportBlockRef.current = getBlock;
    return () => {
      if (analysisImportBlockRef.current === getBlock) analysisImportBlockRef.current = null;
    };
  });
  useLayoutEffect(() => {
    if (!analysisObjectLocateRef) return;
    const locate = (id: string) => {
      if (
        !active ||
        !visible ||
        annotationDisabled ||
        latestBoard.current !== pcb ||
        hasOpenOverlay() ||
        syncStatus?.pending ||
        syncStatus?.error ||
        propertiesDraftPending()
      )
        return false;
      const track = pcb.tracks.find((item) => item.id === id);
      const via = pcb.vias.find((item) => item.id === id);
      const footprint = pcb.footprints.find((item) => item.id === id);
      const padOwner =
        !track && !via && !footprint
          ? pcb.footprints.find((item) => item.pads.some((pad) => pad.id === id))
          : undefined;
      const pad = padOwner?.pads.find((item) => item.id === id);
      let target: Selection;
      let points: Point[];
      let padding = 8;
      if (track) {
        if (!layers[track.layer]) return false;
        target = { kind: 'track', id };
        points = [track.start, track.end];
        padding += track.width;
      } else if (via) {
        if (!copperLayers.some((layer) => layers[layer])) return false;
        target = { kind: 'via', id };
        points = [via];
        padding += via.diameter;
      } else if (pad && padOwner) {
        if (
          filters.pad === false ||
          (pad.locked && filters.locked === false) ||
          !layers.footprints ||
          !pcbPadDisplayLayers(pcb, padOwner, pad).some((layer) => layers[layer])
        )
          return false;
        target = { kind: 'footprint', id: padOwner.id };
        points = [padPosition(padOwner, pad)];
        padding += 2 * padReach(pad);
      } else if (footprint) {
        const bounds = pcbFootprintBodyBounds(pcb, footprint, layers);
        if (!bounds) return false;
        target = { kind: 'footprint', id };
        points = [
          { x: bounds.minX, y: bounds.minY },
          { x: bounds.minX, y: bounds.maxY },
          { x: bounds.maxX, y: bounds.minY },
          { x: bounds.maxX, y: bounds.maxY },
        ].map((point) => footprintPoint(footprint, point));
      } else return false;
      if (!pcbSelectionEligible(pcb, target, filters)) return false;
      const { minX, minY, maxX, maxY } = pointBounds(points);
      // Retained hidden Properties keep their draft markers. Locating changes
      // only the existing selection and camera after those drafts are clear.
      activate('select');
      setInspector(false);
      setInspectedPadId(pad?.id ?? '');
      setSelection([target]);
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      const spanX = maxX - minX + padding;
      const spanY = maxY - minY + padding;
      setView((current) => {
        const width = Math.max(8, spanX, spanY * ratio, Math.min(current.width, 50));
        return { x: centerX - width / 2, y: centerY - width / ratio / 2, width };
      });
      return true;
    };
    analysisObjectLocateRef.current = locate;
    return () => {
      if (analysisObjectLocateRef.current === locate) analysisObjectLocateRef.current = null;
    };
  });
  function releasePointer() {
    const id = pointer.current;
    const panning = pan.current;
    pointer.current = null;
    pointerStart.current = null;
    pointerMoved.current = false;
    pointerSelection.current = null;
    ruleTargetPress.current = null;
    pan.current = null;
    host.current?.classList.remove('is-panning');
    panning?.cameraLease?.release();
    if (id !== null && svg.current?.hasPointerCapture(id)) svg.current.releasePointerCapture(id);
  }
  function cancelGesture() {
    cancelBoardCommit();
    setPowerIntegrityProbe(null);
    flushLayoutCamera(svg.current);
    expandedSelection.current = null;
    releasePointer();
    cancelTrackDragFrame();
    setDrag(null);
    setTrackDrag(null);
    setMarquee(null);
    setPlacementSuggestion(null);
    setSelectionChoice(null);
    setCopperChoice(null);
    setGesture(null);
    setOutlineResize(null);
  }
  function beginOutlineResize(e: React.PointerEvent<SVGRectElement>, handle: PCBRectangleHandle) {
    if (
      !active ||
      pickingRuleTarget ||
      analysisPicking ||
      tool !== 'select' ||
      !selectedRectangle ||
      drag ||
      trackDrag ||
      hasOpenOverlay()
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    cancelGesture();
    focusCanvas();
    const start = canvasPoint(e, false);
    pointer.current = e.pointerId;
    pointerStart.current = { x: e.clientX, y: e.clientY };
    svg.current?.setPointerCapture(e.pointerId);
    setOutlineResize({
      basis: pcb,
      rectangle: selectedRectangle,
      handle,
      start,
      current: start,
      step: isCommandModifier(e) ? 0 : gridSpacing,
    });
    setError('');
  }
  function updateRectangle(bounds: PCBRectangle['bounds']) {
    if (!selectedRectangle) return false;
    try {
      return commit(resizePCBRectangle(pcb, selectedRectangle, bounds));
    } catch (error) {
      setError((error as Error).message);
      return false;
    }
  }
  function restoreDefaultLayerView() {
    if (priorityLayer === null) return;
    if (drawing && activeLayer !== layer) setOutline(null);
    cancelGesture();
    setPriorityLayer(null);
  }
  function changePriorityLayer(next: BoardLayer) {
    if (next === activeLayer) {
      if (priorityLayer === null) setPriorityLayer(next);
      return;
    }
    if (drawing) setOutline(null);
    cancelGesture();
    setRoute(null);
    setRoutePointer(null);
    setViaTarget(null);

    setError('');
    setPriorityLayer(next);
    const copperLayer = copperLayers.some((layer) => layer === next);
    if (copperLayer) setLayer(next as CopperLayer);
    if (!copperLayer && ['route', 'via'].includes(tool)) {
      setTool('select');
      setOutline(null);
      setOutlinePoints([]);
    }
  }
  function highlightedView(canvas: SVGSVGElement) {
    if (tagDrawing) {
      const members = new Set(
        pcb.footprints.filter((f) => located?.has(f.id) || (f.symbolId && tagColors.has(f.symbolId))).map((f) => f.id),
      );
      return highlightedDrawingView(
        canvas,
        '[data-tag-drawing], .layout-footprint',
        (node) => node.dataset.tagDrawing !== undefined || members.has(node.dataset.selectionId!),
        16,
      );
    }
    if (!highlightNets.size) return null;
    return highlightedDrawingView(
      canvas,
      '[data-net-id], [data-airwire]',
      (node) => {
        const net = node.dataset.netId ?? (!route ? node.dataset.airwire : undefined);
        return !!net && highlightNets.has(net);
      },
      16,
    );
  }
  function fit(mode: 'board' | 'all' | 'highlight') {
    try {
      const target = mode === 'highlight' && svg.current ? highlightedView(svg.current) : null;
      const fallback = mode === 'all' ? 'all' : 'board';
      setView(target ?? fittedView(pcb, size.width, size.height, fallback, layers));
      flushLayoutCamera(svg.current);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const saveImage = useDrawingImageExport(
    capabilityHost,
    'Layout',
    pcb,
    active && visible && Boolean(board) && !imageExportBlocked,
    setExporting,
    async (check) => {
      if (!svg.current) throw new Error('The Layout drawing is not ready.');
      setImageStatus('');
      const image = await captureLayoutPNG(svg.current, pcbDisplayBounds(pcb, 'board', layers));
      check();
      return saveDrawingPNG(image, schematic.title);
    },
  );
  async function exportImage() {
    try {
      const { name } = await saveImage();
      if (name) setImageStatus(`Exported ${name}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function zoom(factor: number, at?: Point) {
    setView((v) => zoomLayoutView(v, factor, ratio, at));
  }
  function canvasPoint(
    e: { clientX: number; clientY: number },
    snapped = true,
    transform = svg.current!.getScreenCTM(),
  ): Point {
    return layoutCanvasPoint(
      e,
      transform,
      cursorPosition.current,
      committedCameraBinding.current?.getPresentedView(),
      camera.getSnapshot(),
      snapped ? snap : undefined,
    );
  }
  function measurementPoint(e: { clientX: number; clientY: number; altKey?: boolean }) {
    const raw = canvasPoint(e, false);
    if (e.altKey) return { ...raw, z: 0 };
    const gridPoint = { x: snap(raw.x), y: snap(raw.y) };
    const anchor = routeAnchorResolver?.resolve(raw, {
      layer,
      tolerance: (view.width / size.width) * 8,
      gridPoint,
    });
    const drawing = nearestMeasurementAnchor(
      measurementAnchors,
      raw,
      (view.width / size.width) * 8,
    );
    if (
      drawing &&
      (!anchor?.target ||
        Math.hypot(drawing.x - raw.x, drawing.y - raw.y) <=
          Math.hypot(anchor.point.x - raw.x, anchor.point.y - raw.y))
    )
      return { ...drawing, z: 0, snapped: true as const };
    return {
      ...(anchor?.point ?? gridPoint),
      z: 0,
      ...(anchor?.target ? { snapped: true as const } : {}),
    };
  }
  function updateCursor(next: Point, preview = true) {
    cursorPosition.current = next;
    coordinates.update(next);
    if (preview)
      setCursor((previous) => (previous.x === next.x && previous.y === next.y ? previous : next));
  }
  function routeFreePoint(point: Point): Point {
    return { x: Number(point.x.toFixed(6)), y: Number(point.y.toFixed(6)) };
  }
  function routePointerAt(e: {
    clientX: number;
    clientY: number;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) {
    return {
      raw: canvasPoint(e, false),
      gridDisabled: isCommandModifier(e),
      objectSnap: !e.shiftKey,
    };
  }
  function resolveRouteAnchor(at: NonNullable<typeof routePointer>): PCBRouteAnchorResult {
    const gridPoint = at.gridDisabled
      ? routeFreePoint(at.raw)
      : { x: snap(at.raw.x), y: snap(at.raw.y) };
    // Keyboard routing can start before the Route tool's first render. Prepare
    // its visible copper on demand while leaving ordinary hover inexpensive.
    const resolver = routeAnchorResolver ?? createPCBRouteAnchorResolver(pcb, layers);
    return resolver.resolve(at.raw, {
      layer: route?.layer ?? layer,
      netId: route?.netId,
      tolerance: (view.width / size.width) * 8,
      gridPoint,
      objectSnap: at.objectSnap,
    });
  }
  function routingModifiers(e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
  }) {
    if (tool !== 'route' || !['Control', 'Meta', 'Shift'].includes(e.key)) return;
    setRoutePointer(
      (current) =>
        current && {
          ...current,
          gridDisabled: isCommandModifier(e),
          objectSnap: !e.shiftKey,
        },
    );
  }
  function objectSelection(b: PCB, id: string): Selection | null {
    if (b.footprints.some((f) => f.id === id)) return { kind: 'footprint', id };
    if (b.tracks.some((t) => t.id === id)) return { kind: 'track', id };
    if (b.vias.some((v) => v.id === id)) return { kind: 'via', id };
    if (findPCBGraphic(b, id)) return { kind: 'graphic', id };
    if (b.zones.some((z) => z.id === id)) return { kind: 'zone', id };
    return null;
  }
  function allVisibleSelections(includeOwnedText = false, display = layers) {
    const bounds = pcbBounds(pcb);
    return selectPCBRectangle(
      pcb,
      display,
      filters,
      { x: bounds.maxX + 1, y: bounds.minY - 1 },
      { x: bounds.minX - 1, y: bounds.maxY + 1 },
      undefined,
      footprintTextValues,
      includeOwnedText,
    );
  }
  function eligiblePadId(id: string) {
    if (!id || !filters.pad || !layers.footprints) return '';
    const owner = pcb.footprints.find((footprint) => footprint.pads.some((pad) => pad.id === id));
    const pad = owner?.pads.find((item) => item.id === id);
    if (!owner || !pad || ((owner.locked || pad.locked) && filters.locked === false)) return '';
    return pcbPadDisplayLayers(pcb, owner, pad).some((name) => layers[name]) ? id : '';
  }
  function hit(e: { target: EventTarget | null }) {
    const element = e.target as Element;
    const owner = element.closest('[data-selection-id], [data-footprint-body]');
    const id =
      owner?.getAttribute('data-selection-id') ?? owner?.getAttribute('data-footprint-body');
    const graphicId = element
      .closest('[data-footprint-graphic]')
      ?.getAttribute('data-footprint-graphic');
    const graphic = graphicId ? footprintGraphics.get(graphicId) : null;
    const zoneId =
      element.closest('[data-pcb-zone-id], [data-copper-fill]')?.getAttribute('data-pcb-zone-id') ??
      element.closest('[data-copper-fill]')?.getAttribute('data-copper-fill');
    const zone = zoneId ? selectionZones.get(zoneId) : null;
    const eligible =
      (!graphic || pcbGraphicSelectionEligible(graphic, filters)) &&
      (!zone || pcbZoneSelectionEligible(zone, filters));
    return { id, eligible };
  }
  function openPlacement() {
    if (tool === 'place' && placement) {
      setPartId(placement.symbolId ?? '');
      setChoosing(true);
      return;
    }
    activate('place');
    setSelection([]);
    setInspectedPadId('');
    setInspector(false);
    setPartId(unplaced[0]?.id ?? '');
    setChoosing(true);
  }
  async function chooseFootprint(detail: FootprintDetail) {
    if (!active || !visible || tool !== 'place') return;
    if (!unplaced.some((part) => part.id === partId)) {
      setPlacement(null);
      setChoosing(false);
      setError('The selected component is no longer available for footprint placement.');
      setCanvasFocusRequest((value) => value + 1);
      return;
    }
    packageRequest.current?.abort();
    const control = new AbortController();
    packageRequest.current = control;
    const revision = getRevision?.();
    try {
      const resolved = onlineFootprintLibrary(detail.id)
        ? await loadLibraryFootprint(detail.id, control.signal)
        : detail;
      control.signal.throwIfAborted();
      if (revision !== getRevision?.())
        throw new Error('The project changed while loading. Try again.');
      const footprint = createPCBFootprint(resolved, schematic, partId, cursorPosition.current);
      placementSource.current = { id: footprint.id, source: resolved };
      setPlacement(footprint);
      setChoosing(false);
      setTool('place');
      setError('');
      svg.current?.focus({ preventScroll: true });
    } catch (e) {
      if (control.signal.aborted) return;
      setChoosing(false);
      setError((e as Error).message);
    }
  }
  function actionSelection(
    onChoose: (candidate: SelectionCandidate, pickup: Point, padId?: string) => void,
    kinds?: Selection['kind'][],
    includePads = false,
  ) {
    if (selection.length)
      return selection.filter((item) => pcbSelectionEligible(pcb, item, filters));
    const at = pointerPosition.current;
    if (!at) return [];
    try {
      const pickup = canvasPoint(at, false);
      const available = selectionCandidates(at, {
        tracksOnly: kinds?.length === 1 && kinds[0] === 'track',
      });
      const padIds = new Set(
        available.flatMap((candidate) => (candidate.padId ? [candidate.padId] : [])),
      );
      const padOwners = new Set(
        filters.pad
          ? pcb.footprints
              .filter((footprint) => footprint.pads.some((pad) => padIds.has(pad.id)))
              .map((footprint) => footprint.id)
          : [],
      );
      const candidates = available.filter((candidate) =>
        candidate.selection
          ? (!kinds || kinds.includes(candidate.selection.kind)) &&
            !(
              filters.pad &&
              !includePads &&
              candidate.selection.kind === 'footprint' &&
              padOwners.has(candidate.selection.id)
            )
          : includePads,
      );
      const candidate = pointCandidate(at, candidates, kinds?.length === 1 && kinds[0] === 'track');
      if (candidate) {
        onChoose(candidate, pickup);
        return null;
      }
    } catch (error) {
      setError((error as Error).message);
    }
    return [];
  }
  function expandTracks(targets?: Selection[]) {
    if (tool !== 'select' || drag || trackDrag || marquee) return;
    const seeds =
      (
        targets ??
        actionSelection((candidate) => expandTracks([candidate.selection!]), ['track', 'via'])
      )?.filter((s) => s.kind === 'track' || s.kind === 'via') ?? [];
    if (!seeds.length) return;
    const keyOf = (items: Selection[]) =>
      items
        .map((s) => `${s.kind}:${s.id}`)
        .sort()
        .join('|');
    const previous = expandedSelection.current;
    const mode =
      previous?.board === pcb && previous.key === keyOf(selection) ? 'connected' : 'chain';
    try {
      const expanded = expandPCBTrackSelection(pcb, seeds, layers, filters, mode);
      const next = mergePCBSelection(selection, expanded, 'add');
      expandedSelection.current = { board: pcb, key: keyOf(next) };
      setSelection(next);
      setInspectedPadId('');
      setInspector(true);
      setError('');
      setCanvasFocusRequest((value) => value + 1);
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function highlightSelectionNet(targets?: Selection[], padId?: string) {
    if (tool !== 'select' || drag || trackDrag || marquee) return;
    if (
      targets === undefined &&
      inspectedPad?.netId &&
      !selection.some((item) => ['track', 'via', 'zone'].includes(item.kind))
    ) {
      setHighlightNets(new Set([inspectedPad.netId]));
      setCanvasFocusRequest((value) => value + 1);
      return;
    }
    const ids =
      targets ??
      actionSelection(
        (candidate) =>
          highlightSelectionNet(candidate.selection ? [candidate.selection] : [], candidate.padId),
        ['track', 'via', 'zone'],
        true,
      );
    if (!ids) return;
    const nets = ids.flatMap((item) => {
      const netId =
        item.kind === 'track'
          ? pcb.tracks.find((t) => t.id === item.id)?.netId
          : item.kind === 'via'
            ? pcb.vias.find((v) => v.id === item.id)?.netId
            : item.kind === 'zone'
              ? pcb.zones.find((z) => z.id === item.id)?.netId
              : null;
      return netId ? [netId] : [];
    });
    const pad = padId
      ? pcb.footprints.flatMap((footprint) => footprint.pads).find((pad) => pad.id === padId)
      : inspectedPad;
    if (!nets.length && pad?.netId) nets.push(pad.netId);
    setHighlightNets(new Set(nets));
    setCanvasFocusRequest((value) => value + 1);
  }
  function selectCandidate(candidate: SelectionCandidate, mode: PCBSelectionMode) {
    if (analysisPicking) return;
    if (candidate.selection && !pcbSelectionEligible(pcb, candidate.selection, filters)) return;
    if (!candidate.selection && !filters.pad) return;
    expandedSelection.current = null;
    if (!candidate.selection) {
      const clear =
        mode === 'subtract' || (mode === 'toggle' && inspectedPadId === candidate.padId);
      setInspectedPadId(clear ? '' : candidate.padId);
      setSelection([]);
    } else {
      setInspectedPadId('');
      setSelection((current) => mergePCBSelection(current, [candidate.selection], mode));
    }
    setInspector(true);
  }
  function selectionChoiceAction(
    candidate: SelectionCandidate,
    mode: LayoutSelectionChoice['mode'],
  ): CanvasMenuAction {
    let label = 'Via';
    let icon = ThroughViaIcon;
    if (!candidate.selection) {
      const owner = pcb.footprints.find((item) =>
        item.pads.some((pad) => pad.id === candidate.padId),
      );
      const pad = owner?.pads.find((item) => item.id === candidate.padId);
      const reference = partsById.get(owner?.symbolId ?? '')?.ref ?? owner?.reference;
      label = [`Pad ${pad?.number || '—'}`, reference].filter(Boolean).join(' · ');
      icon = Square;
    } else if (candidate.selection.kind === 'track') {
      const track = pcb.tracks.find((item) => item.id === candidate.selection.id);
      label = ['Track', track?.layer, track && netNames.get(track.netId), track?.locked && 'Locked']
        .filter(Boolean)
        .join(' · ');
      icon = TrackIcon;
    } else if (candidate.selection.kind === 'graphic') {
      const graphic = findPCBGraphic(pcb, candidate.selection.id)?.graphic;
      const value = footprintTextValues.get(candidate.selection.id) ?? graphic?.text?.value;
      label = [
        value?.trim() || (graphic?.kind === 'dimension' ? 'Dimension' : 'Graphic'),
        graphic?.layer,
      ]
        .filter(Boolean)
        .join(' · ');
      icon = graphic?.kind === 'text' ? Type : Pentagon;
    } else if (candidate.selection.kind === 'footprint') {
      const { id } = candidate.selection;
      const footprint = pcb.footprints.find((item) => item.id === id);
      label = ['Footprint', footprint?.reference, footprint?.side === 'back' ? 'B.Cu' : 'F.Cu']
        .filter(Boolean)
        .join(' · ');
      icon = Cpu;
    } else if (candidate.selection.kind === 'zone') {
      const { id } = candidate.selection;
      const zone = pcb.zones.find((item) => item.id === id);
      label = [zone?.keepout ? 'Rule area' : 'Zone', zone?.layer].filter(Boolean).join(' · ');
      icon = Pentagon;
    }
    return {
      id: candidate.id,
      group: 'candidate',
      label,
      icon,
      run: () => selectCandidate(candidate, mode),
    };
  }
  function selectionCandidates(
    e: { clientX: number; clientY: number },
    { includeFills = false, tracksOnly = false, excludeOutlineInteriors = false } = {},
  ) {
    flushLayoutCamera(svg.current);
    const raw = canvasPoint(e, false);
    const margin = (view.width / size.width) * 3;
    // D/G rank only physical track surfaces within this same tolerance. DOM
    // caption/body/fill targets cannot contribute another winning track.
    if (tracksOnly)
      return selectPCBTrackPoint(pcb, layers, filters, raw, margin).map(
        (selection): SelectionCandidate => ({
          id: `${selection.kind}:${selection.id}`,
          selection,
        }),
      );
    const objects: Selection[] = [];
    const directText = new Set<string>();
    const directFillNets = new Map<string, Set<string>>();
    for (const element of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!svg.current?.contains(element)) continue;
      const hitLayer = element.closest('[data-layout-layer]')?.getAttribute('data-layout-layer');
      if (hitLayer && !layers[hitLayer as BoardLayer]) continue;
      if (!includeFills && element.closest('[data-copper-fill]')) continue;
      const target = hit({ target: element });
      const object = target.id ? objectSelection(pcb, target.id) : null;
      if (
        target.eligible &&
        object &&
        pcbSelectionEligible(pcb, object, filters) &&
        (object.kind !== 'footprint' || layers.footprints)
      ) {
        objects.push(object);
        if (object.kind === 'graphic' && element.closest('[data-footprint-text]'))
          directText.add(object.id);
        if (pickMode === 'net' && object.kind === 'footprint' && placed === pcb) {
          const zoneId = element.closest('[data-copper-fill]')?.getAttribute('data-copper-fill');
          const zone = zoneId ? selectionZones.get(zoneId) : undefined;
          if (
            zone?.netId &&
            !zone.keepout &&
            filters.zone &&
            (!zone.locked || filters.locked !== false) &&
            zone.fillEnabled !== false &&
            zone.filledPolygons?.length
          ) {
            const nets = directFillNets.get(object.id) ?? new Set<string>();
            nets.add(zone.netId);
            directFillNets.set(object.id, nets);
          }
        }
      }
    }
    const candidates: SelectionCandidate[] = selectPCBPadPoint(
      pcb,
      layers,
      filters,
      raw,
      margin,
    ).map((id) => ({
      id: `pad:${id}`,
      padId: id,
    }));
    const uniqueObjects = selectPCBPoint(pcb, layers, filters, raw, margin, {
      preparedFills: placed === pcb && !exceedsFillAnalysis ? copper.fills : undefined,
      includeFills,
      includeRegionInteriors: tool === 'select' && !analysisPicking,
      excludeOutlineInteriors,
      preciseCandidates: objects,
      footprintTextValues,
      hasPrecisePad: candidates.length > 0,
    });
    for (const object of uniqueObjects) {
      const directNets = directFillNets.get(object.id);
      candidates.push({
        id: `${object.kind}:${object.id}`,
        selection: object,
        ...(directText.has(object.id) ? { directFootprintText: true } : {}),
        ...(directNets?.size ? { fillNetIds: [...directNets] } : {}),
      });
    }
    return candidates;
  }
  function pointCandidate<T extends SelectionCandidate>(
    at: { clientX: number; clientY: number },
    candidates: T[],
    trackPickup = false,
    onAmbiguous?: (candidates: T[]) => void,
  ) {
    return choosePCBPointCandidate(pcb, layers, candidates, canvasPoint(at, false), {
      tolerance: (view.width / size.width) * 3,
      tieTolerance: (view.width / size.width) * 0.1,
      priorityLayer: priorityLayer ?? undefined,
      trackPickup,
      onAmbiguous,
      includeLockedOverlaps: tool === 'select' && !analysisPicking,
      layerOrder: paintLayerOrder,
      filters,
      preparedFills: placed === pcb && !exceedsFillAnalysis ? copper.fills : undefined,
      includeRegionInteriors: tool === 'select' && !analysisPicking,
      footprintTextValues,
    });
  }
  function ruleTargetAt(e: React.PointerEvent<SVGSVGElement>, picker: ComponentRuleTargetPicker) {
    if (!layers.footprints) return;
    const hits = selectionCandidates(e, { excludeOutlineInteriors: true });
    const pads = hits.filter(
      ({ padId }) => padId && (picker.kind === 'pad' || picker.accepts(padId)),
    );
    if (pads.length) {
      const pad = pointCandidate(e, pads);
      return pad?.padId && picker.accepts(pad.padId)
        ? { id: pad.padId, cursor: 'crosshair' as const }
        : undefined;
    }
    if (!filters.footprint) return;
    const candidates = hits.flatMap((hit) => {
      const footprint = ruleTargetFootprints.get(hit.selection?.id ?? hit.padId ?? '');
      if (
        !footprint ||
        !pcbSelectionEligible(pcb, { kind: 'footprint', id: footprint.id }, filters)
      )
        return [];
      return [{ ...hit, targetId: picker.kind === 'pad' ? footprint.id : footprint.symbolId }];
    });
    const target = pointCandidate(e, candidates);
    if (target?.targetId && picker.accepts(target.targetId))
      return { id: target.targetId, cursor: 'pointer' as const };
  }
  function updateRuleTargetCursor(cursor: '' | 'crosshair' | 'pointer') {
    const canvas = svg.current;
    if (canvas && canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }
  function copperPickCurrent() {
    return (
      active &&
      visible &&
      !annotationDisabled &&
      !analysisComposing?.current &&
      latestBoard.current === pcb
    );
  }
  function chooseCopperNet(netId?: string) {
    if (!copperPickCurrent()) return;
    if (pickingTeardrops) {
      if (pendingCommit.current || syncStatus?.pending || syncStatus?.error) return;
      setTeardropNet(netId);
    } else onAnalysisNetSelection?.({ board: pcb, netId });
    setError('');
  }
  function chooseAnalysisTerminal(terminal?: LayoutAnalysisTerminal) {
    if (!copperPickCurrent()) return;
    onAnalysisTerminalSelection?.({ board: pcb, terminal });
    setError('');
  }
  function pickCopperNet(e: React.PointerEvent<SVGSVGElement>) {
    const hits = selectionCandidates(e, { includeFills: true });
    // Only a blank click can broaden a net edit to the entire board.
    if (pickingTeardrops && !hits.length) return chooseCopperNet();
    const candidates = hits.flatMap((candidate) => {
      const padNet = candidate.padId
        ? pcb.footprints
            .find(({ pads }) => pads.some(({ id }) => id === candidate.padId))
            ?.pads.find(({ id }) => id === candidate.padId)?.netId
        : undefined;
      const netId = selectedCopperNet(
        pcb,
        candidate.selection ? [candidate.selection] : [],
        padNet,
      );
      const netIds = (candidate.fillNetIds ?? (netId ? [netId] : [])).filter(
        (id) => netNames.has(id) && (pickingTeardrops || !hiddenNets.has(id)),
      );
      return netIds.length ? [{ ...candidate, netIds }] : [];
    });
    let tied: typeof candidates | undefined;
    const candidate = pointCandidate(e, candidates, false, (items) => {
      tied = items;
    });
    const ids = [
      ...new Set((tied ?? (candidate ? [candidate] : [])).flatMap(({ netIds }) => netIds)),
    ];
    if (ids.length === 1) chooseCopperNet(ids[0]);
    else if (ids.length > 1)
      setCopperChoice({ mode: 'net', ids, basis: pcb, position: { x: e.clientX, y: e.clientY } });
  }
  function resolveAnalysisTerminal(
    candidate: SelectionCandidate,
  ): LayoutAnalysisTerminal | undefined {
    const assigned = (netId: string | null | undefined): netId is string =>
      !!netId && netNames.has(netId) && !hiddenNets.has(netId);
    if (candidate.padId) {
      const owner = pcb.footprints.find(({ pads }) =>
        pads.some(({ id }) => id === candidate.padId),
      );
      const pad = owner?.pads.find(({ id }) => id === candidate.padId);
      if (!owner || !pad || !assigned(pad.netId)) return;
      const terminalLayers = padCopperLayers(pcb, owner, pad);
      if (!terminalLayers.some((layer) => layers[layer])) return;
      const reference =
        partsById.get(owner.symbolId ?? '')?.ref ?? owner.reference ?? owner.libraryId;
      return {
        id: pad.id,
        netId: pad.netId,
        label: padLabel(reference, pad.number),
        kind: 'pad',
        point: padPosition(owner, pad),
        layers: terminalLayers,
      };
    }
    if (candidate.selection?.kind === 'via') {
      const via = pcb.vias.find(({ id }) => id === candidate.selection?.id);
      if (!via || !assigned(via.netId)) return;
      const terminalLayers = pcbViaCopperLayers(pcb.layers, via);
      if (!terminalLayers.some((layer) => layers[layer])) return;
      return {
        id: via.id,
        netId: via.netId,
        label: viaLabel(via),
        kind: 'via',
        point: { x: via.x, y: via.y },
        layers: terminalLayers,
      };
    }
  }
  function pickAnalysisTerminal(e: React.PointerEvent<SVGSVGElement>) {
    const candidates = selectionCandidates(e).flatMap((candidate) => {
      const terminal = resolveAnalysisTerminal(candidate);
      return terminal ? [{ ...candidate, terminal }] : [];
    });
    let tied: typeof candidates | undefined;
    const candidate = pointCandidate(e, candidates, false, (items) => {
      tied = items;
    });
    if (tied)
      setCopperChoice({
        mode: 'terminal',
        terminals: tied.map(({ terminal }) => terminal),
        basis: pcb,
        position: { x: e.clientX, y: e.clientY },
      });
    else if (candidate) chooseAnalysisTerminal(candidate.terminal);
  }
  function beginMove(targets?: Selection[], pickup?: Point, padId?: string) {
    if (tool !== 'select' || drag || trackDrag || marquee || pointer.current !== null) return;
    const ids =
      targets ??
      actionSelection((candidate, pickup, padId) =>
        beginMove([candidate.selection!], pickup, padId),
      );
    if (!ids?.length || !editableSelection(ids)) return;
    const footprint =
      ids.length === 1 && ids[0].kind === 'footprint'
        ? pcb.footprints.find((f) => f.id === ids[0].id)
        : null;
    const rawPickup =
      pickup ?? (pointerPosition.current ? canvasPoint(pointerPosition.current, false) : undefined);
    const at = rawPickup ? { x: snap(rawPickup.x), y: snap(rawPickup.y) } : cursorPosition.current;
    const pickupPadId =
      padId ??
      (footprint && rawPickup
        ? choosePCBPointCandidate(
            pcb,
            layers,
            footprint.pads.map((pad) => ({ padId: pad.id })),
            rawPickup,
            {
              tolerance: 0,
              filters: { ...filters, pad: true },
              priorityLayer: priorityLayer ?? undefined,
              layerOrder: paintLayerOrder,
            },
          )?.padId
        : undefined);
    const pickupPad = footprint?.pads.find((pad) => pad.id === pickupPadId);
    const graphic =
      ids.length === 1 && ids[0].kind === 'graphic' ? findPCBGraphic(pcb, ids[0].id) : undefined;
    const anchor = footprint
      ? pickupPad
        ? padPosition(footprint, pickupPad)
        : { x: footprint.x, y: footprint.y }
      : graphic?.owner
        ? footprintPoint(graphic.owner, graphic.graphic.start)
        : at;
    setSelection(ids);
    setInspectedPadId('');
    setInspector(true);
    setDrag({ start: anchor, current: at, ids, basis: pcb, preview: pcb, mode: 'move' });
    setError('');
  }
  function trackDragPickup(ids: Selection[], point: Point) {
    const tracks = ids.flatMap((item) =>
      item.kind === 'track' ? pcb.tracks.filter((track) => track.id === item.id) : [],
    );
    const distance = (track: PCB['tracks'][number]) => {
      const at = projectPointToTrack(track, point);
      return (at.x - point.x) ** 2 + (at.y - point.y) ** 2;
    };
    const nearest = tracks.reduce<PCB['tracks'][number] | undefined>(
      (best, track) => (!best || distance(track) < distance(best) ? track : best),
      undefined,
    );
    return nearest ? projectPointToTrack(nearest, point) : point;
  }
  function beginTrackDrag(
    mode: 'connected' | 'corner' = 'connected',
    targets?: Selection[],
    pickupOverride?: Point,
  ) {
    if (tool !== 'select' || drag || trackDrag || marquee || pointer.current !== null) return;
    const choose = (candidate: SelectionCandidate, pickup: Point) =>
      beginTrackDrag(mode, [candidate.selection!], pickup);
    let ids = targets ?? actionSelection(choose, ['track']);
    if (!targets && mode === 'connected' && ids?.length === 0 && selection.length === 0)
      ids = actionSelection(choose, ['footprint']);
    if (!ids?.length) return;
    cancelTrackDragFrame();
    const kind = connectedPCBDragKind(ids);
    if (!kind || (mode === 'corner' && kind !== 'track')) {
      setError(
        mode === 'corner'
          ? 'Choose only tracks for corner drag.'
          : 'Choose only footprints or only tracks for connected drag.',
      );
      return;
    }
    if (!editableSelection(ids)) return;
    cancelGesture();
    const rawPickup =
      pickupOverride ??
      (pointerPosition.current
        ? canvasPoint(pointerPosition.current, false)
        : (lastCanvasPoint.current ?? cursorPosition.current));
    const pickup =
      mode === 'connected' && kind === 'track' ? trackDragPickup(ids, rawPickup) : rawPickup;
    const endpointTolerance = (view.width / size.width) * 6;
    let at = pickup;
    if (mode === 'corner') {
      const distance = (id: string) => {
        const track = pcb.tracks.find((item) => item.id === id)!;
        const projected = projectPointToTrack(track, pickup);
        return (projected.x - pickup.x) ** 2 + (projected.y - pickup.y) ** 2;
      };
      ids = [
        ids.reduce((nearest, item) => (distance(item.id) < distance(nearest.id) ? item : nearest)),
      ];
      const engine = createPCBTrackJointDrag(pcb, ids[0].id, pickup, {
        clearance: routeClearance,
        endpointTolerance,
      });
      const issue = engine.preview({ x: 0, y: 0 }).error;
      if (issue) {
        setError(issue);
        return;
      }
      at = engine.anchor;
    }
    setSelection(ids);
    setInspectedPadId('');
    setInspector(false);
    const ready = preparedPackage.current;
    preparedPackage.current = null;
    setTrackDrag({
      mode,
      prepared:
        ready?.basis === pcb &&
        ready.clearance === routeClearance &&
        kind === 'footprint' &&
        ids.length === 1 &&
        ids[0].id === ready.footprint.id
          ? ready.engine
          : undefined,
      start: at,
      current: at,
      pickup,
      endpointTolerance,
      ids,
      basis: pcb,
    });
    setError('');
  }
  function finishTrackDrag(at = trackDrag?.current) {
    cancelTrackDragFrame();
    if (!trackDrag || trackDrag.basis !== latestBoard.current || !trackDragPreview) {
      setTrackDrag(null);
      return;
    }
    const current = at ?? trackDrag.current;
    const previousDraft = {
      ...trackDrag,
      current,
    };
    const requestedDelta = {
      x: (at ?? trackDrag.current).x - trackDrag.start.x,
      y: (at ?? trackDrag.current).y - trackDrag.start.y,
    };
    const preview =
      at && !same(at, trackDrag.current)
        ? interactiveTrackDragPreview(requestedDelta)
        : trackDragPreview;
    const proposal =
      footprintDrag && preview === trackDragPreview && placed !== preview.board
        ? { ...preview, board: placed }
        : footprintDrag || preview === trackDragPreview
          ? preview
          : preparePCBTrackPresentation(pcb, preview);
    if (!proposal || proposal.error) {
      setError(proposal?.error || trackDragEngine.error);
      if (trackDrag.pointer) setTrackDrag(null);
      else setTrackDrag(previousDraft);
      return;
    }
    const constraint = proposal.constraint;
    if (
      constraint &&
      (constraint.basis !== pcb ||
        constraint.requestedDelta.x !== requestedDelta.x ||
        constraint.requestedDelta.y !== requestedDelta.y ||
        constraint.posture !== routePosture)
    ) {
      setError('Track preview changed. Move the pointer and try again.');
      if (trackDrag.pointer) setTrackDrag(null);
      else setTrackDrag(previousDraft);
      return;
    }
    // This local engine returns the basis for no-ops and identifies every changed
    // span. Core still validates the complete candidate before publishing it.
    const changed = proposal.board !== pcb && proposal.changedIds.length > 0;
    setTrackDrag(null);
    setInspector(true);
    // A synchronous Core publication must render the new board without its old
    // gesture. Rejected explicit placement restores the exact retryable draft.
    if (
      changed &&
      footprintDrag &&
      (globalThis as { __openpeMeasureDrag?: boolean }).__openpeMeasureDrag
    ) {
      performance.mark('openpe-footprint-release');
      (globalThis as { __openpeFootprintRelease?: number }).__openpeFootprintRelease =
        performance.now();
    }
    if (changed)
      placeBoard(proposal.board, {
        edit: footprintPositionEdit,
        track: proposal,
        waiting: () => setTrackDrag(previousDraft),
        accepted: () => setTrackDrag(null),
        rejected: () => {
          delete (globalThis as { __openpeFootprintRelease?: number }).__openpeFootprintRelease;
          setInspector(inspector);
          setTrackDrag(previousDraft.pointer ? null : previousDraft);
        },
      });
  }
  function finishMove(at = drag?.current) {
    if (!drag || !at) return;
    if (drag.basis === latestBoard.current) {
      const next =
        at.x === drag.current.x && at.y === drag.current.y
          ? placed
          : movePCBSelection(drag.preview, drag.ids, {
              x: at.x - drag.start.x,
              y: at.y - drag.start.y,
            });
      // The immutable owner already compares the validated native snapshot.
      // A zero move returns its input and needs no serialization here.
      const changed =
        next !== pcb && (isOwnedPCB(pcb) || JSON.stringify(next) !== JSON.stringify(pcb));
      const previousDraft = { ...drag, current: at };
      setDrag(null);
      if (changed)
        placeBoard(next, {
          edit: footprintPositionEdit,
          rejected: () => {
            if (previousDraft.mode !== 'pointer') setDrag(previousDraft);
          },
        });
      return;
    }
    setDrag(null);
  }
  function remove(targets?: Selection[]) {
    if (tool !== 'select') return;
    if (drag || trackDrag || marquee) return;
    const ids = targets ?? actionSelection((candidate) => remove([candidate.selection!]));
    if (ids?.length && editableSelection(ids))
      placeBoard(deletePCBSelection(pcb, ids), { accepted: () => setSelection([]) });
  }
  async function duplicate() {
    if (!capabilityHost || !contextIdle || contextEditingBlocked || !canDuplicateSelection) return;
    if (!editableSelection(selection) || latestBoard.current !== pcb) return;
    const revision = getRevision?.();
    try {
      const result = (await capabilityHost.execute(
        'layout.duplicate',
        { boardId: pcb.id, selection, delta: { x: 5, y: 5 } },
        revision === undefined ? undefined : { expectedRevision: String(revision) },
      )) as { revision: string; selection: Selection[] };
      if (getRevision && result.revision !== String(getRevision())) return;
      if (result.selection.length) setSelection(result.selection);
      setError('');
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function rotate(degrees = 90, targets?: Selection[]) {
    if (trackDrag) return;
    if (tool !== 'select' && !placement) return;
    if (placement) {
      setPlacement({ ...placement, rotation: (placement.rotation + degrees + 360) % 360 });
      return;
    }
    if (drag) {
      setDrag({
        ...drag,
        preview: rotatePCBSelection(drag.preview, drag.ids, degrees, drag.start),
      });
      return;
    }
    const ids = targets ?? actionSelection((candidate) => rotate(degrees, [candidate.selection!]));
    if (!ids?.length || !editableSelection(ids)) return;
    const pivot = pcbSelectionRotationPivot(pcb, ids);
    if (ids.length)
      placeBoard(rotatePCBSelection(pcb, ids, degrees, pivot), {
        accepted: () => setSelection(ids),
      });
  }
  function flip(targets?: Selection[]) {
    if (trackDrag) return;
    if (tool !== 'select' && !placement) return;
    if (placement) {
      setPlacement(flipPCBFootprint(placement));
      return;
    }
    const ids =
      drag?.ids ??
      targets ??
      actionSelection((candidate) => flip([candidate.selection!]), ['footprint']);
    if (!ids?.length) return;
    const basis = drag?.preview ?? pcb;
    const next = flipPCBSelection(basis, ids, drag?.start);
    if (drag) setDrag({ ...drag, preview: next });
    else placeBoard(next, { accepted: () => setSelection(ids) });
  }
  function revealInspector() {
    onShowSidebar?.();
    setSidebarSectionOpen('properties', true);
    setInspector(true);
  }
  function inspect(targets?: Selection[], padId?: string) {
    if (tool !== 'select' || drag || trackDrag || marquee) return;
    if (padId) {
      setInspectedPadId(padId);
      setSelection([]);
      revealInspector();
      setInspectorFocus((value) => value + 1);
      return;
    }
    const ids =
      targets ??
      actionSelection(
        (candidate) => inspect(candidate.selection ? [candidate.selection] : [], candidate.padId),
        undefined,
        true,
      );
    if (ids?.length) {
      setSelection(ids);
      setInspectedPadId('');
      revealInspector();
      setInspectorFocus((value) => value + 1);
    }
  }
  function beginRoute(destination: PCBRouteAnchorResult) {
    const routeNet = destination.target?.netId ?? validNet;
    if (destination.error) {
      setError(destination.error);
      return;
    }
    if (!routeNet) {
      setError('Add a net before routing.');
      setInspector(true);
      return;
    }
    const routeLayer = destination.target?.layer ?? layer;
    try {
      const issue = createPCBRouter(pcb, {
        layer: routeLayer,
        netId: routeNet,
        width,
        clearance: routeClearance,
      }).validate([destination.point]);
      if (issue) {
        setError(issue);
        return;
      }
    } catch (error) {
      setError((error as Error).message);
      return;
    }
    setNet(routeNet);
    setLayer(routeLayer);
    setPriorityLayer(routeLayer);
    updateCursor(destination.point);
    setRoute({
      points: [destination.point],
      waypoints: [],
      netId: routeNet,
      layer: routeLayer,
      basis: pcb,
      legs: [],
    });
    setError('');
  }
  function finishRoute(points?: Point[], destination: PCBRouteAnchorResult = routeAnchor) {
    if (viaTarget && route) {
      lockRouteVia(cursor);
      return;
    }
    if (route && destination.error) {
      setError(destination.error);
      return;
    }
    if (route && !points) {
      const result = router.engine?.route(
        route.points.at(-1)!,
        destination.point,
        routeMode,
        routePosture,
      );
      if (!result || result.blocked) {
        setError(router.error || result?.message || 'Routing geometry is unavailable.');
        return;
      }
      points = [...route.points, ...result.points.slice(1)];
    }
    if (!route || route.basis !== latestBoard.current || !points) {
      setRoute(null);
      setViaTarget(null);
      return;
    }
    try {
      const proposal = preparePCBRoute(
        pcb,
        { netId: route.netId, width, clearance: routeClearance },
        [...route.legs, { points, layer: route.layer }],
        routeValidators,
      );
      const finish = () => {
        setRoute(null);
        setViaTarget(null);
      };
      if (proposal.board === pcb) finish();
      else placeBoard(proposal.board, { accepted: finish });
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function validateRoute(points: Point[]) {
    if (!route || route.basis !== latestBoard.current)
      return 'The board changed. Restart the route.';
    return pcbRouteIssue([...route.legs, { points, layer: route.layer }], routeValidators);
  }
  function requestVia(target?: CopperLayer) {
    if (!route || tool !== 'route') return;
    const next =
      target ??
      (route.layer === 'F.Cu'
        ? 'B.Cu'
        : route.layer === 'B.Cu'
          ? 'F.Cu'
          : copperLayers[(copperLayers.indexOf(route.layer) + 1) % copperLayers.length]);
    if (!copperLayers.includes(next)) return;
    setViaTarget(next === route.layer || (!target && viaTarget) ? null : next);
    setError('');
    svg.current?.focus({ preventScroll: true });
  }
  function lockRouteVia(at: Point) {
    if (!route || !viaTarget || route.basis !== latestBoard.current) return;
    if (route.legs.length >= 64) {
      setError('This route has reached 64 layer transitions. Finish it before continuing.');
      return;
    }
    const result = router.engine?.route(route.points.at(-1)!, at, routeMode, routePosture);
    const points = [...route.points, ...(result?.points.slice(1) ?? [])];
    const issue =
      !result || result.blocked
        ? router.error || result?.message || 'Routing geometry is unavailable.'
        : validateRoute(points) || viaValidator.validate(at) || routers.get(viaTarget)?.error;
    if (issue) {
      setError(issue);
      return;
    }
    const via = { id: uid(), ...at, diameter: viaDiameter, drill: viaDrill, netId: route.netId };
    setRoute({
      ...route,
      layer: viaTarget,
      points: [at],
      waypoints: [],
      legs: [
        ...route.legs,
        {
          points,
          layer: route.layer,
          via,
          previous: { points: route.points, waypoints: route.waypoints },
        },
      ],
    });
    setLayer(viaTarget);
    setPriorityLayer(viaTarget);
    setViaTarget(null);
    updateCursor(at);
    setError('');
  }
  function updateFootprint(next: Footprint) {
    if (JSON.stringify(next) === JSON.stringify(selectedFootprint)) return true;
    return commit({ ...pcb, footprints: pcb.footprints.map((f) => (f.id === next.id ? next : f)) });
  }
  // Property edits target the committed component, never the transient Move
  // pose. Capture a new handler when its document, gate or host changes.
  const editFootprint = useCallback(updateFootprint, [
    pcb,
    selectedFootprint,
    active,
    analysisPicking,
    onCommit,
  ]);
  function setOutline(point: Point | null) {
    writeOutline(point);
    outlineBasis.current = point ? pcb : null;
    outlineLayerBasis.current = point ? outlineLayer : null;
    if (!point) {
      setOutlinePoints((current) => (current.length ? [] : current));
    }
  }
  function outlinePoint(event: {
    clientX: number;
    clientY: number;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  }) {
    const raw = canvasPoint(event, false);
    const snapped = isCommandModifier(event)
      ? { x: raw.x, y: raw.y }
      : { x: snap(raw.x), y: snap(raw.y) };
    if (event.shiftKey) return snapped;
    const radius = (view.width / size.width) * 8;
    let distance = radius;
    let result = snapped;
    const attract = (point: Point) => {
      const next = Math.hypot(point.x - raw.x, point.y - raw.y);
      if (next < distance) {
        distance = next;
        result = point;
      }
    };
    for (const graphic of pcb.graphics) {
      if (
        graphic.layer !== outlineLayer ||
        !layers[graphic.layer] ||
        graphic.kind === 'text' ||
        graphic.kind === 'dimension'
      )
        continue;
      attract(graphic.start);
      if (graphic.kind !== 'circle') attract(graphic.end);
      if (graphic.kind === 'polygon') graphic.points?.forEach(attract);
    }
    outlinePoints.forEach(attract);
    return result;
  }
  function finishShape(head = cursorPosition.current) {
    if (!outline) return;
    if (outlineBasis.current !== pcb || outlineLayerBasis.current !== outlineLayer) {
      setOutline(null);
      return;
    }
    if (!layers[outlineLayer]) {
      setError('Show the selected layer before drawing a region.');
      return;
    }
    const points =
      outlineShape === 'rectangle'
        ? [outline, { x: head.x, y: outline.y }, head, { x: outline.x, y: head.y }]
        : outlinePoints;
    if (outlineShape === 'rectangle' && (outline.x === head.x || outline.y === head.y)) {
      setError('Choose an opposite corner with nonzero width and height.');
      return;
    }
    if (points.length < 3) {
      setError('Choose at least three corners for the region.');
      return;
    }
    const id = uid();
    const copperLayer = copperLayers.find((item) => item === outlineLayer);
    const next: PCB = copperLayer
      ? {
          ...pcb,
          zones: [
            ...pcb.zones,
            {
              id,
              netId: regionNetId || null,
              layer: copperLayer,
              outline: points,
              clearance: defaultCopperFillClearance,
              minThickness: regionMinThickness,
              thermalGap: 0.3,
              thermalBridge: 0.3,
              fillEnabled: false,
            },
          ],
        }
      : {
          ...pcb,
          graphics: [
            ...pcb.graphics,
            {
              id,
              kind: 'polygon',
              start: points[0],
              points: points.slice(1, -1),
              end: points.at(-1)!,
              width: outlineWidth,
              layer: outlineLayer,
              fill: false,
            },
          ],
        };
    placeBoard(next, {
      accepted: () => {
        setOutline(null);
        setTool('select');
        setSelection([{ kind: copperLayer ? 'zone' : 'graphic', id }]);
        setInspector(true);
        focusCanvas();
      },
    });
  }
  function updateZone(next: PCB['zones'][number]) {
    return commit({ ...pcb, zones: pcb.zones.map((z) => (z.id === next.id ? next : z)) });
  }
  async function fillZone(zoneId?: string) {
    if (!active || fillBusy) return;
    setFillBusy(true);
    try {
      if (capabilityHost) {
        await capabilityHost.execute('layout.fill', {
          boardId: pcb.id,
          ...(zoneId ? { zoneId } : {}),
        });
      } else {
        const next = zoneId
          ? fillCopperZone(pcb, zoneId, undefined, fillRules)
          : fillCopperZones(pcb, undefined, fillRules);
        if (!(await placeBoard(next))) return;
      }
      setLayers((current) => ({ ...current, copper: true }));
      setError('');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setFillBusy(false);
    }
  }
  function start(e: React.PointerEvent<SVGSVGElement>) {
    if (!active || hasOpenOverlay() || ![0, 1, 2].includes(e.button)) return;
    if (pendingCommit.current && e.button !== 1) {
      e.preventDefault();
      return;
    }
    setPowerIntegrityProbe(null);
    if (e.button === 0 && analysisComposing?.current) {
      e.preventDefault();
      return;
    }
    flushLayoutCamera(svg.current);
    if (outlineResize) {
      e.preventDefault();
      return;
    }
    const changedPointer =
      pointerPosition.current?.clientX !== e.clientX ||
      pointerPosition.current?.clientY !== e.clientY;
    svg.current?.focus({ preventScroll: true });
    e.preventDefault();
    lastCanvasPoint.current = canvasPoint(e, false);
    if (tool === 'select') expandedSelection.current = null;
    pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
    pointer.current = e.pointerId;
    pointerStart.current = { x: e.clientX, y: e.clientY };
    pointerMoved.current = false;
    svg.current?.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || tool === 'hand') {
      if (pickingRuleTarget) updateRuleTargetCursor('');
      pan.current = {
        x: e.clientX,
        y: e.clientY,
        view: { ...view },
        button: e.button,
        cameraLease: committedCameraBinding.current?.beginPan() ?? null,
      };
      host.current?.classList.add('is-panning');
      return;
    }
    if (canPickRuleTarget && ruleTargetPicker) {
      ruleTargetPress.current = { picker: ruleTargetPicker, board: pcb };
      return;
    }
    if (pickMode) return;
    setPlacementSuggestion(null);
    if (tool === 'measure') return;
    if (analysisProbing || (analysisComponentDetail && tool === 'select' && !annotationDisabled))
      return;
    const p =
      (tool === 'route' || trackDrag) && isCommandModifier(e)
        ? routeFreePoint(canvasPoint(e, false))
        : canvasPoint(e);
    if (trackDrag) {
      const at = changedPointer ? p : trackDrag.current;
      updateCursor(at);
      finishTrackDrag(at);
      return;
    }
    if (drag?.mode === 'move') {
      const at = changedPointer ? p : drag.current;
      updateCursor(at);
      finishMove(at);
      return;
    }
    updateCursor(p);
    if (tool === 'annotate') {
      const raw = canvasPoint(e, false);
      let id: string | undefined;
      if (annotationMode === 'element') {
        try {
          id = pointCandidate(
            e,
            selectionCandidates(e, { includeFills: e.altKey }).filter(
              (candidate) => candidate.selection,
            ),
          )?.selection?.id;
        } catch (error) {
          releasePointer();
          setError((error as Error).message);
          return;
        }
      }
      setGesture({
        start: raw,
        end: raw,
        points: [raw],
        id: id && annotationSelectableIds?.has(id) ? id : undefined,
      });
      return;
    }
    if (tool === 'place') {
      if (!placement) return;
      const next = { ...placement, ...p };
      placeBoard(
        { ...pcb, footprints: [...pcb.footprints, next] },
        {
          accepted: () => {
            setPlacement(null);
            setTool('select');
            setSelection([{ kind: 'footprint', id: next.id }]);
            setInspector(true);
          },
        },
      );
      return;
    }
    if (tool === 'route') {
      if (route && viaTarget) {
        setRoutePointer(routePointerAt(e));
        lockRouteVia(p);
        return;
      }
      const at = routePointerAt(e);
      setRoutePointer(at);
      const destination = resolveRouteAnchor(at);
      const anchor = destination.point;
      const routeTarget = destination.target;
      updateCursor(anchor);
      if (destination.error) {
        setError(destination.error);
        return;
      }
      if (!route) {
        beginRoute(destination);
      } else {
        if (route.basis !== latestBoard.current) {
          setRoute(null);
          setViaTarget(null);
          return;
        }
        const result = router.engine?.route(
          route.points[route.points.length - 1],
          anchor,
          routeMode,
          routePosture,
        );
        if (!result || result.blocked) {
          setError(router.error || result?.message || 'Routing geometry is unavailable.');
          return;
        }
        const points = [...route.points, ...result.points.slice(1)];
        const issue = validateRoute(points);
        if (issue) {
          setError(issue);
          return;
        }
        updateCursor(anchor);
        setError('');
        if (routeTarget) finishRoute(points, destination);
        else if (points.length > route.points.length)
          setRoute({ ...route, points, waypoints: [...route.waypoints, route.points.length] });
      }
      return;
    }
    if (tool === 'via') {
      if (!validNet) {
        setError('Add a net before placing a via.');
        setInspector(true);
        return;
      }
      if (viaDrill >= viaDiameter) {
        setError('Via drill must be smaller than its diameter.');
        return;
      }
      const via = { id: uid(), ...p, diameter: viaDiameter, drill: viaDrill, netId: validNet };
      const issue = viaValidator.validate(p);
      if (issue) {
        setError(issue);
        return;
      }
      placeBoard(
        { ...pcb, vias: [...pcb.vias, via] },
        { accepted: () => setSelection([{ kind: 'via', id: via.id }]) },
      );
      return;
    }
    if (drawing) {
      const corner = outlinePoint(e);
      updateCursor(corner);
      if (!outline) {
        setOutline(corner);
        setOutlinePoints([corner]);
      } else if (outlineShape === 'rectangle') finishShape(corner);
      else if (outlinePoints.length >= 3 && same(corner, outlinePoints[0])) finishShape();
      else if (outlinePoints.length >= 128) setError('A new region supports at most 128 corners.');
      else if (!same(corner, outlinePoints.at(-1)!)) setOutlinePoints([...outlinePoints, corner]);
      return;
    }
    const mode = mergeSelectionMode(e);
    let candidate: SelectionCandidate | undefined;
    let choices: SelectionCandidate[] | undefined;
    let eligible: SelectionCandidate[] = [];
    try {
      const candidates = selectionCandidates(e, { includeFills: e.altKey });
      eligible =
        mode === 'subtract'
          ? candidates.filter((item) =>
              item.selection
                ? selection.some((selected) => selected.id === item.selection!.id)
                : item.padId === inspectedPadId,
            )
          : candidates;
      candidate = pointCandidate(e, eligible, false, (items) => {
        choices = items;
      });
    } catch (error) {
      releasePointer();
      setError((error as Error).message);
      return;
    }
    const selectedForDrag = (item: SelectionCandidate) =>
      selection.some(
        (selected) => selected.kind === item.selection?.kind && selected.id === item.selection.id,
      );
    const pickedForDrag =
      mode === 'replace'
        ? (choices?.find(selectedForDrag) ??
          (candidate && selectedForDrag(candidate) ? candidate : undefined))
        : undefined;
    if (pickedForDrag) candidate = pickedForDrag;
    const footprintId =
      mode === 'replace' && footprintPressCanDrag(leftButtonDrag)
        ? pcbFootprintDragTarget(
            pcb,
            eligible,
            candidate?.selection?.kind === 'footprint' ? candidate.selection.id : undefined,
          )
        : undefined;
    if (
      footprintId &&
      !pcbLockObject(pcb, { kind: 'footprint', id: footprintId })?.locked &&
      pickedForDrag?.selection?.kind !== 'track' &&
      pickedForDrag?.selection?.kind !== 'via'
    ) {
      const object = { kind: 'footprint' as const, id: footprintId };
      pointerSelection.current = {
        selection: object,
        basis: pcb,
        choices,
        clickCandidate: candidate,
      };
      const ids = selection.some((item) => item.kind === 'footprint' && item.id === footprintId)
        ? selection
        : [object];
      if (!ids.some((item) => pcbLockObject(pcb, item)?.locked))
        setDrag({ start: p, current: p, ids, basis: pcb, preview: pcb, mode: 'pointer' });
      return;
    }
    if (
      candidate &&
      ((choices && !pickedForDrag) ||
        !pointerDragsObject(leftButtonDrag, selectedForDrag(candidate)))
    ) {
      setMarquee({
        start: canvasPoint(e, false),
        end: canvasPoint(e, false),
        selection,
        mode,
        basis: pcb,
        revision: placementSuggestionRevision,
        clickCandidate: candidate,
        clickChoices: choices,
      });
      return;
    }
    if (candidate && !candidate.selection) {
      selectCandidate(candidate, mode);
      return;
    }
    setInspectedPadId('');
    const object = candidate?.selection;
    if (object) {
      if (mode === 'replace') pointerSelection.current = { selection: object, basis: pcb, choices };
      const ids =
        mode === 'replace'
          ? selection.some((s) => s.id === object.id)
            ? selection
            : [object]
          : mergePCBSelection(selection, [object], mode);
      setSelection(ids);
      setInspector(true);
      if (mode === 'replace' && !ids.some((item) => pcbLockObject(pcb, item)?.locked))
        setDrag({
          start: p,
          current: p,
          ids,
          basis: pcb,
          preview: pcb,
          mode: 'pointer',
          pickup: canvasPoint(e, false),
        });
    } else {
      setMarquee({
        start: canvasPoint(e, false),
        end: canvasPoint(e, false),
        selection,
        mode,
        basis: pcb,
        revision: placementSuggestionRevision,
      });
    }
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    if (!active) return;
    pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
    if (pan.current && pointer.current === e.pointerId) {
      setPowerIntegrityProbe(null);
      const origin = pan.current;
      const before = camera.getSnapshot();
      // Include any navigation queued since the displayed frame, then rebase
      // this event to its new numerical pose without forcing a camera draw.
      const transform = svg.current!.getScreenCTM();
      const mapped = canvasPoint(e, false, transform);
      pointerMoved.current ||= Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 4;
      if (origin.button !== 2 || pointerMoved.current) {
        const update = () =>
          setView({
            ...origin.view,
            x: origin.view.x - ((e.clientX - origin.x) * origin.view.width) / size.width,
            y: origin.view.y - ((e.clientY - origin.y) * origin.view.width) / size.width,
          });
        if (origin.cameraLease) origin.cameraLease.update(update);
        else update();
      }
      const point = transform
        ? rebaseLayoutCameraPoint(mapped, before, camera.getSnapshot())
        : mapped;
      lastCanvasPoint.current = point;
      updateCursor({ x: snap(point.x), y: snap(point.y) }, false);
      return;
    }
    if (pendingCommit.current) return;
    const raw = canvasPoint(e, false);
    lastCanvasPoint.current = raw;
    const p = drawing
      ? outlinePoint(e)
      : (tool === 'route' || trackDrag || pointerTrackDrag) && isCommandModifier(e)
        ? routeFreePoint(raw)
        : { x: snap(raw.x), y: snap(raw.y) };
    const overlayOpen = hasOpenOverlay();
    setPowerIntegrityProbe(
      powerIntegrityProbeReady && !overlayOpen && e.pointerType === 'mouse' && e.buttons === 0
        ? raw
        : null,
    );
    if (tool === 'measure') {
      const point = measurementPoint(e);
      updateCursor(point, false);
      if (!overlayOpen) measurement.move(point);
      if (pointer.current === e.pointerId && pointerStart.current)
        pointerMoved.current ||=
          Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4;
      return;
    }
    // Idle pointer motion only updates the coordinate subscriber. Tools keep
    // their live cursor preview without rebuilding the entire board on hover.
    updateCursor(
      p,
      !overlayOpen &&
        !pickingTeardrops &&
        tool !== 'select' &&
        tool !== 'hand' &&
        tool !== 'annotate',
    );
    if (pickingRuleTarget && ruleTargetPicker) {
      const target =
        !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ruleTargetAt(e, ruleTargetPicker);
      updateRuleTargetCursor(target ? target.cursor : '');
      if (pointer.current === e.pointerId && pointerStart.current)
        pointerMoved.current ||=
          Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4;
      return;
    }
    if (
      pickMode ||
      analysisProbing ||
      (analysisComponentDetail && tool === 'select' && !annotationDisabled)
    ) {
      if (pointer.current === e.pointerId && pointerStart.current)
        pointerMoved.current ||=
          Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4;
      return;
    }
    if (gesture && pointer.current === e.pointerId) {
      const raw = canvasPoint(e, false);
      setGesture({
        ...gesture,
        end: raw,
        points: [
          ...(gesture.points.length >= 512
            ? gesture.points.filter((_, i) => i % 2 === 0)
            : gesture.points),
          raw,
        ],
      });
      return;
    }
    if (overlayOpen) return;
    if (outlineResize && pointer.current === e.pointerId) {
      pointerMoved.current ||= Boolean(
        pointerStart.current &&
        Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4,
      );
      if (!pointerMoved.current) return;
      setOutlineResize({
        ...outlineResize,
        current: canvasPoint(e, false),
        step: isCommandModifier(e) ? 0 : gridSpacing,
      });
      return;
    }
    if (pointer.current === e.pointerId && pointerStart.current) {
      pointerMoved.current ||=
        Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4;
    }
    if (tool === 'route' && !pan.current) setRoutePointer(routePointerAt(e));
    if (
      trackDrag &&
      !pan.current &&
      (!trackDrag.pointer || pointer.current === e.pointerId) &&
      ((pendingTrackDragPoint.current ?? trackDrag.current).x !== p.x ||
        (pendingTrackDragPoint.current ?? trackDrag.current).y !== p.y)
    )
      publishTrackDragPoint(p);
    if (marquee && pointer.current === e.pointerId)
      setMarquee({ ...marquee, end: canvasPoint(e, false) });
    if (
      drag &&
      (drag.mode === 'move' || pointer.current === e.pointerId) &&
      (drag.current.x !== p.x || drag.current.y !== p.y)
    ) {
      if (drag.mode === 'pointer' && !pointerMoved.current) return;
      if (pointerTrackDrag) {
        const endpointTolerance = (view.width / size.width) * 6;
        const pickup = armedPointer?.pickup ?? trackDragPickup(drag.ids, drag.pickup ?? drag.start);
        setTrackDrag({
          mode: mouseDragTracks,
          pointer: true,
          start: pickup,
          current: p,
          pickup,
          endpointTolerance,
          ids: drag.ids,
          basis: drag.basis,
        });
        setDrag(null);
        setInspector(false);
        setError('');
      } else {
        if (drag.mode === 'pointer' && drag.current === drag.start) {
          setSelection(drag.ids);
          setInspectedPadId('');
          setError('');
        }
        setDrag({ ...drag, current: p });
      }
    }
  }
  function inspectAnalysisComponent(point: Point) {
    if (annotationDisabled || latestBoard.current !== pcb) return;
    const candidates = pcb.footprints
      .flatMap((footprint) => {
        if (
          footprint.side !== analysisComponentSurface ||
          !pcbSelectionEligible(pcb, { kind: 'footprint', id: footprint.id }, filters)
        )
          return [];
        const bounds = footprintBounds.get(footprint.id);
        if (!bounds) return [];
        const angle = (footprint.rotation * Math.PI) / 180;
        const dx = point.x - footprint.x,
          dy = point.y - footprint.y;
        const x = dx * Math.cos(angle) - dy * Math.sin(angle);
        const y = dx * Math.sin(angle) + dy * Math.cos(angle);
        return x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY
          ? [{ footprint, area: (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY) }]
          : [];
      })
      .sort((a, b) => a.area - b.area);
    setSelection(candidates.length ? [{ kind: 'footprint', id: candidates[0].footprint.id }] : []);
    setInspectedPadId('');
    setInspector(false);
  }
  function end(e: React.PointerEvent<SVGSVGElement>) {
    if (pointer.current !== e.pointerId) return;
    const moved =
      pointerMoved.current ||
      Boolean(
        pointerStart.current &&
        Math.hypot(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y) > 4,
      );
    const panning = pan.current;
    const picked = pointerSelection.current;
    const rulePress = ruleTargetPress.current;
    releasePointer();
    if (panning) return;
    if (rulePress) {
      if (
        canPickRuleTarget &&
        rulePress.picker === ruleTargetPicker &&
        rulePress.board === latestBoard.current &&
        !hasOpenOverlay() &&
        !analysisComposing?.current &&
        !moved &&
        e.button === 0 &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        try {
          const target = ruleTargetAt(e, rulePress.picker);
          if (target) rulePress.picker.select(target.id);
        } catch (error) {
          setError((error as Error).message);
        }
      }
      return;
    }
    if (!active || hasOpenOverlay()) {
      setOutlineResize(null);
      setDrag(null);
      if (trackDrag?.pointer) {
        cancelTrackDragFrame();
        setTrackDrag(null);
      }
      setMarquee(null);
      setGesture(null);
      return;
    }
    if (pickMode) {
      if (
        !moved &&
        e.button === 0 &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !annotationDisabled &&
        !analysisComposing?.current &&
        latestBoard.current === pcb
      ) {
        try {
          if (analysisPickMode === 'terminal') pickAnalysisTerminal(e);
          else if (pickMode === 'net') pickCopperNet(e);
        } catch (error) {
          setError((error as Error).message);
        }
      }
      return;
    }
    if (tool === 'measure') {
      if (!moved && e.button === 0) {
        const point = measurementPoint(e);
        updateCursor(point, false);
        measurement.place(point);
      }
      return;
    }
    if (outlineResize) {
      setOutlineResize(null);
      if (!moved || outlineResize.basis !== latestBoard.current) return;
      const at = canvasPoint(e, false);
      try {
        const bounds = pcbRectangleDragBounds(
          outlineResize.rectangle,
          outlineResize.handle,
          { x: at.x - outlineResize.start.x, y: at.y - outlineResize.start.y },
          isCommandModifier(e) ? 0 : gridSpacing,
        );
        const next = resizePCBRectangle(pcb, outlineResize.rectangle, bounds);
        if (next !== pcb)
          placeBoard(
            outlineResizePreview &&
              JSON.stringify(bounds) === JSON.stringify(outlineResizePreview.bounds)
              ? placed
              : next,
          );
      } catch (error) {
        setError((error as Error).message);
      }
      return;
    }
    if (onAnalysisProbe) {
      if (!moved) {
        if (analysisComponentDetail) inspectAnalysisComponent(canvasPoint(e, false));
        onAnalysisProbe(canvasPoint(e, false));
      }
      return;
    }
    if (analysisComponentDetail && tool === 'select' && !annotationDisabled) {
      if (!moved) inspectAnalysisComponent(canvasPoint(e, false));
      return;
    }
    if (!moved && picked?.basis === latestBoard.current) {
      if (picked.choices)
        setSelectionChoice({
          candidates: picked.choices,
          mode: 'replace',
          basis: pcb,
          position: { x: e.clientX, y: e.clientY },
        });
      else
        selectCandidate(
          picked.clickCandidate ?? {
            id: `${picked.selection.kind}:${picked.selection.id}`,
            selection: picked.selection,
          },
          'replace',
        );
    }
    if (trackDrag?.pointer)
      finishTrackDrag(
        isCommandModifier(e) ? routeFreePoint(canvasPoint(e, false)) : canvasPoint(e),
      );
    if (drag?.mode === 'pointer') {
      if (!moved || pointerTrackDrag) setDrag(null);
      else {
        if (drag.basis === latestBoard.current) {
          setSelection(drag.ids);
          setInspectedPadId('');
        }
        finishMove(canvasPoint(e));
      }
    }
    if (marquee && marquee.basis === latestBoard.current) {
      const end = canvasPoint(e, false);
      const moved =
        Math.hypot(end.x - marquee.start.x, end.y - marquee.start.y) >
        (view.width / size.width) * 4;
      const ids = moved
        ? selectPCBRectangle(
            pcb,
            layers,
            filters,
            marquee.start,
            end,
            placed === pcb && !exceedsFillAnalysis ? copper.fills : undefined,
            footprintTextValues,
          )
        : [];
      if (!moved && marquee.clickChoices)
        setSelectionChoice({
          candidates: marquee.clickChoices,
          mode: marquee.mode,
          basis: pcb,
          position: { x: e.clientX, y: e.clientY },
        });
      else if (!moved && marquee.clickCandidate)
        selectCandidate(marquee.clickCandidate, marquee.mode);
      else {
        const next = mergePCBSelection(marquee.selection, ids, marquee.mode);
        setSelection(next);
        if (next.length) setInspector(true);
        if (
          moved &&
          canSuggestPlacement &&
          !baselineConnectivity.error &&
          marquee.revision === placementSuggestionRevision &&
          marquee.revision === getRevision?.()
        ) {
          const preview = suggestPCBPlacement(pcb, next, baselineConnectivity.edges, gridSpacing);
          if (preview)
            setPlacementSuggestion({
              basis: pcb,
              revision: marquee.revision,
              selection: next,
              spacing: gridSpacing,
              preview,
            });
        }
      }
    }
    setMarquee(null);
    if (gesture) {
      const moved =
        Math.hypot(gesture.end.x - gesture.start.x, gesture.end.y - gesture.start.y) >
        (view.width / size.width) * 4;
      if (!moved && annotationMode === 'element') {
        if (gesture.id && annotationSelectableIds?.has(gesture.id))
          controller.current?.select([gesture.id]);
      } else if (moved || (annotationMode === 'freehand' && gesture.points.length > 2)) {
        const points =
          annotationMode === 'freehand' ? gesture.points : [gesture.start, gesture.end];
        const xs = points.map((p) => p.x),
          ys = points.map((p) => p.y);
        const bounds = {
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(0.5, Math.max(...xs) - Math.min(...xs)),
          height: Math.max(0.5, Math.max(...ys) - Math.min(...ys)),
        };
        const ids =
          annotationMode === 'element'
            ? selectPCBRectangle(
                pcb,
                layers,
                filters,
                gesture.start,
                gesture.end,
                placed === pcb && !exceedsFillAnalysis ? copper.fills : undefined,
                footprintTextValues,
              ).map((item) => item.id)
            : [];
        if (annotationMode !== 'element') {
          for (const id of new Set(
            [...svg.current!.querySelectorAll<SVGElement>('[data-selection-id]')].map(
              (el) => el.dataset.selectionId!,
            ),
          )) {
            if (!annotationSelectableIds?.has(id)) continue;
            try {
              const b = annotationSelectionBounds(svg.current!, [id]);
              if (
                b.x <= bounds.x + bounds.width &&
                b.x + b.width >= bounds.x &&
                b.y <= bounds.y + bounds.height &&
                b.y + b.height >= bounds.y
              )
                ids.push(id);
            } catch {
              /* Hidden layers do not contribute to the annotation selection. */
            }
          }
        }
        if (annotationMode !== 'element' || ids.length)
          controller.current?.select(
            ids,
            annotationMode === 'element'
              ? undefined
              : annotationMode === 'freehand'
                ? { kind: 'freehand', points }
                : { kind: 'rectangle', bounds },
          );
      }
      setGesture(null);
    }
  }
  function key(e: React.KeyboardEvent<SVGSVGElement>) {
    if (
      !active ||
      hasOpenOverlay() ||
      analysisComposing?.current ||
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229 ||
      e.repeat ||
      e.altKey
    )
      return;
    flushLayoutCamera(svg.current);
    const key = e.key.toLowerCase();
    const fitMode = key === ' ' && !e.shiftKey ? 'highlight' : 'board';
    if (pendingCommit.current) {
      if (key === 'escape') {
        cancelGesture();
        setError('');
      }
      if (key === 'escape' || !isCommandModifier(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (pickingRuleTarget) return;
    if (tool === 'teardrops' && key === 'escape') {
      e.preventDefault();
      e.stopPropagation();
      activate('select');
      return;
    }
    const layerKey = ['pageup', 'pagedown', '+', '-'].includes(key);
    const layerFromKey = (current: CopperLayer) =>
      key === 'pageup'
        ? 'F.Cu'
        : key === 'pagedown'
          ? 'B.Cu'
          : copperLayers[
              (copperLayers.indexOf(current) + (key === '+' ? 1 : copperLayers.length - 1)) %
                copperLayers.length
            ];
    if (pickMode) {
      const command = isCommandModifier(e);
      if (
        (key === 'escape' && !command) ||
        key === 'home' ||
        (key === ' ' && !command) ||
        (layerKey && !command)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (key === 'escape') {
          if (analysisPickMode === 'terminal') chooseAnalysisTerminal();
          else if (tagAnalysis && copperPickCurrent()) tagAnalysis.select('');
          else if (analysisPickMode === 'net') chooseCopperNet();
        } else if (layerKey) changePriorityLayer(layerFromKey(layer));
        else fit(command ? 'all' : fitMode);
      } else if (command && key === 'a') {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (
      key === 'tab' &&
      suggestion &&
      placementSuggestion?.revision === getRevision?.() &&
      e.target === e.currentTarget &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !trackDrag &&
      !marquee &&
      pointer.current === null
    ) {
      e.preventDefault();
      e.stopPropagation();
      placeBoard(suggestion.board, { accepted: () => setPlacementSuggestion(null) });
      return;
    }
    if (tool === 'measure' && key !== ' ' && key !== 'home') {
      if (key === 'escape') {
        e.preventDefault();
        e.stopPropagation();
        if (measurement.getSnapshot().start) measurement.clear();
        else activate('select');
      } else if (key === 'enter') {
        e.preventDefault();
        e.stopPropagation();
        measurement.confirm();
      }
      return;
    }
    if (outlineResize) {
      e.preventDefault();
      e.stopPropagation();
      if (key === 'escape') {
        cancelGesture();
        setError('');
      }
      if (layerKey) {
        changePriorityLayer(layerFromKey(layer));
      }
      return;
    }
    if (analysisProbing) {
      if (key === 'escape' || key === 'home' || key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (key === 'escape') onAnalysisProbe?.(null);
        else if (key === 'home') fit(isCommandModifier(e) ? 'all' : 'board');
        else if (!e.ctrlKey && !e.metaKey) fit(fitMode);
      }
      return;
    }
    if (isCommandModifier(e)) {
      if (key === 'a' && tool === 'select') {
        e.preventDefault();
        e.stopPropagation();
        selectAll();
        return;
      }
      if (key === 'd' && !e.shiftKey && contextIdle && capabilityHost) {
        e.preventDefault();
        e.stopPropagation();
        void duplicate();
        return;
      }
      if (key === 'home') {
        e.preventDefault();
        e.stopPropagation();
        fit('all');
        return;
      }
      if (!((tool === 'route' || trackDrag) && key === 'enter')) return;
    }
    if (
      ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key) &&
      tool === 'select' &&
      selection.length
    ) {
      e.preventDefault();
      e.stopPropagation();
      const step = gridSpacing * (e.shiftKey ? 10 : 1);
      if (trackDrag) {
        cancelTrackDragFrame();
        const current = {
          x: trackDrag.current.x + (key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0),
          y: trackDrag.current.y + (key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0),
        };
        setTrackDrag({
          ...trackDrag,
          current,
        });
        updateCursor(current);
        return;
      }
      if (drag) {
        setDrag({
          ...drag,
          current: {
            x: drag.current.x + (key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0),
            y: drag.current.y + (key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0),
          },
        });
        return;
      }
      if (!editableSelection(selection)) return;
      placeBoard(
        movePCBSelection(pcb, selection, {
          x: key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
          y: key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0,
        }),
      );
      return;
    }
    if (
      ![
        'v',
        'h',
        'x',
        'm',
        'd',
        'g',
        'u',
        '`',
        '~',
        'r',
        'f',
        'e',
        'a',
        'delete',
        'backspace',
        'escape',
        ' ',
        'home',
        'enter',
        'pageup',
        'pagedown',
        '+',
        '-',
        '/',
      ].includes(key)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (layerKey) {
      const current = viaTarget ?? route?.layer ?? layer;
      const target = layerFromKey(current);
      if (route) requestVia(target);
      else changePriorityLayer(target);
      return;
    }
    if (key === 'v') {
      if (route) requestVia();
      else activate('select');
    }
    if (key === 'h') activate('hand');
    if (key === 'x' && !route) {
      if (tool !== 'route' && !activate('route')) return;
      const at = pointerPosition.current
        ? routePointerAt({
            ...pointerPosition.current,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          })
        : null;
      if (at) {
        const destination = resolveRouteAnchor(at);
        setRoutePointer(at);
        updateCursor(destination.point);
        // Empty space selects the tool; only visible assigned copper supplies
        // an implicit starting net. Pointer clicks retain free starts.
        if (destination.target) beginRoute(destination);
        else if (destination.error) setError(destination.error);
      }
    }
    // Keep read-only pad inspection from redirecting edit keys to nearby copper.
    if (
      tool === 'select' &&
      inspectedPad &&
      !selection.length &&
      ['m', 'd', 'g', 'r', 'f', 'delete', 'backspace'].includes(key)
    )
      return;
    if (key === 'a') openPlacement();
    if (key === 'm') beginMove();
    if (key === 'd') beginTrackDrag();
    if (key === 'g') beginTrackDrag('corner');
    if (key === 'u') expandTracks();
    if (key === '`') highlightSelectionNet();
    if (key === '~') setHighlightNets(new Set());
    if (key === 'r') rotate(e.shiftKey ? -90 : 90);
    if (key === 'f') flip();
    if (key === 'e') inspect();
    if (key === 'backspace' && route) {
      if (viaTarget) {
        setViaTarget(null);
        setError('');
        return;
      }
      const count = route.waypoints.at(-1);
      if (count)
        setRoute({
          ...route,
          points: route.points.slice(0, count),
          waypoints: route.waypoints.slice(0, -1),
        });
      else if (route.legs.length) {
        const previous = route.legs.at(-1)!;
        setRoute({
          ...route,
          ...previous.previous,
          layer: previous.layer,
          legs: route.legs.slice(0, -1),
        });
        setLayer(previous.layer);
        setPriorityLayer(previous.layer);
        setError('');
      } else {
        setRoute(null);
        setViaTarget(null);
      }
    } else if (key === 'backspace' && drawing) {
      if (outlinePoints.length <= 1) setOutline(null);
      else setOutlinePoints((points) => points.slice(0, -1));
    } else if (key === 'delete' || key === 'backspace') remove();
    if (key === '/' && (route || trackDrag?.mode === 'connected'))
      setRoutePosture((current) => !current);
    if (key === ' ' || key === 'home') fit(fitMode);
    if (key === 'enter' && route) finishRoute();
    if (key === 'enter' && drawing) finishShape();
    if (key === 'enter' && drag?.mode === 'move') finishMove();
    if (key === 'enter' && trackDrag) finishTrackDrag();
    if (key === 'escape') {
      if (drawing && outline) {
        setOutline(null);
        setError('');
        return;
      }
      setHighlightNets(new Set());
      const moving = Boolean(drag || trackDrag || marquee);
      activate('select');
      if (!moving) setSelection([]);
      setInspectedPadId('');
    }
  }
  function selectAll() {
    cancelGesture();
    const targets = allVisibleSelections();
    setSelection((current) => mergePCBSelection(current, targets, 'add'));
    setInspectedPadId('');
    if (targets.length) setInspector(true);
  }
  const fixedRouteIssue = useMemo(
    () => (route ? validateRoute(route.points) : ''),
    [route?.points, route?.legs, route?.basis, routeValidators, pcb],
  );
  const liveRouteHead = viaTarget ? cursor : routeHead;
  const routePreview = useMemo(
    () =>
      route && router.engine && !fixedRouteIssue
        ? router.engine.route(
            route.points[route.points.length - 1],
            liveRouteHead,
            routeMode,
            routePosture,
          )
        : null,
    // Raw pointer movement must still resolve magnetic targets, but a retained
    // grid point or pad centre needs no new obstacle search. Keep errors and
    // target feedback live independently of this geometry-only preview.
    [route, router, liveRouteHead.x, liveRouteHead.y, routeMode, routePosture, fixedRouteIssue],
  );
  const previewRoute = route ? [...route.points, ...(routePreview?.points.slice(1) ?? [])] : [];
  const viaIssue = useMemo(
    () => (viaTarget || tool === 'via' ? viaValidator.validate(cursor) : ''),
    [viaTarget, tool, viaValidator, cursor],
  );
  const viaPreviewVisible =
    !committing &&
    (tool === 'via' || viaTarget) &&
    (!boardRegions || boardRegions.some((region) => insidePolygon(cursor, region)));
  const routingIssue = route
    ? router.error ||
      fixedRouteIssue ||
      (!viaTarget ? routeAnchor.error : '') ||
      (routePreview?.blocked ? routePreview.message : '') ||
      (viaTarget ? viaIssue : '')
    : tool === 'via'
      ? viaIssue
      : tool === 'route'
        ? routeAnchor.error
        : '';
  const committedAirwires = useRef<{
    shown: boolean;
    hiddenNets: Set<string>;
    wires: readonly Airwire[];
  } | null>(null);
  const airwirePresentation = useMemo(() => {
    const next = layers.airwires
      ? connectivity.edges.filter((edge) => !hiddenNets.has(edge.netId))
      : [];
    const previous = committedAirwires.current;
    const sameAnchor = (a: Point, b: Point) =>
      a.x === b.x &&
      a.y === b.y &&
      (a as Point & { id?: string }).id === (b as Point & { id?: string }).id;
    if (
      previous?.shown === layers.airwires &&
      previous.hiddenNets === hiddenNets &&
      previous.wires.length === next.length &&
      previous.wires.every((wire, index) => {
        const candidate = next[index];
        return (
          wire.id === candidate.id &&
          wire.netId === candidate.netId &&
          wire.startPadId === candidate.startPadId &&
          wire.endPadId === candidate.endPadId &&
          sameAnchor(wire.start, candidate.start) &&
          sameAnchor(wire.end, candidate.end)
        );
      })
    )
      return previous;
    return {
      shown: layers.airwires,
      hiddenNets,
      // Keep a private immutable drawing packet, independent of the fresh
      // connectivity result. Every analysis above still runs and validates.
      wires: Object.freeze(
        next.map((wire) =>
          Object.freeze({
            ...wire,
            start: Object.freeze({ ...wire.start }),
            end: Object.freeze({ ...wire.end }),
          }),
        ),
      ),
    };
  }, [layers.airwires, connectivity.edges, hiddenNets]);
  useLayoutEffect(() => {
    committedAirwires.current = airwirePresentation;
  }, [airwirePresentation]);
  const airwires = airwirePresentation.wires;
  const visibleLayer = (layer: string) => Boolean(layers[layer as BoardLayer]);
  function footprintBody(f: Footprint) {
    const bounds = footprintBounds.get(f.id);
    if (!bounds) return null;
    // Keep virtual coordinates stable after a zoom. The camera already
    // applied the current scale and refreshes changed bounds before paint.
    const margin = (frame.width / size.width) * 2;
    return (
      <rect
        key={f.id}
        ref={selectionPaint.attach}
        data-footprint-body={f.id}
        data-layout-body-bounds={`${bounds.minX} ${bounds.minY} ${bounds.maxX} ${bounds.maxY}`}
        transform={`translate(${f.x} ${f.y}) rotate(${-f.rotation})`}
        x={bounds.minX - margin}
        y={bounds.minY - margin}
        width={bounds.maxX - bounds.minX + margin * 2}
        height={bounds.maxY - bounds.minY + margin * 2}
        fill="transparent"
        pointerEvents={bodyTargetsInteractive ? 'all' : 'none'}
      />
    );
  }
  // Camera subscribers update these exact targets directly. Selection retains
  // their virtual attributes, avoiding a redundant replay of camera mutations.
  const bodyFootprints = displayBoard.footprints;
  const visualizationColors = useTagColors();
  const highlight = useTagHighlight();
  const tagPaths = useLayoutTagPaths(visible ? pcb : undefined, highlight);
  const tagColors = tagAnalysis?.colors ?? visualizationColors;
  const displayedPaths = tagAnalysis ? tagAnalysis.paths : tagPaths;
  const showTagDrawing = !!tagAnalysis || (!analysisPanelMode && !analysisPicking);
  const located = useMemo(() => {
    if (!ruleFocus?.component || tool !== 'select' || drag || tagAnalysis || highlightNets.size)
      return undefined;
    const ids = ruleFocus.objectIds.filter((id) => selectedIds.has(id) && footprintBounds.get(id));
    return ids.length ? new Set(ids) : undefined;
  }, [ruleFocus, tool, drag, tagAnalysis, highlightNets, selectedIds, footprintBounds]);
  const tagDrawing = useMemo(
    () =>
      (located || tagColors.size) && placed === pcb && showTagDrawing && layers.footprints ? (
        <LayoutTagDrawing
          board={pcb}
          paths={displayedPaths}
          focus={tagAnalysis?.focus}
          layers={layers}
          hiddenNets={hiddenNets}
          parts={partsById}
          colors={tagColors}
          located={located}
          bounds={footprintBounds}
        />
      ) : null,
    [
      placed,
      pcb,
      displayedPaths,
      layers,
      hiddenNets,
      partsById,
      tagColors,
      located,
      footprintBounds,
      tagAnalysis?.focus,
      showTagDrawing,
    ],
  );
  const netBodies = useMemo(() => {
    if (!layers.footprints || !highlightNets.size || tagDrawing || analysisPicking) return null;
    return bodyFootprints.map((f) => {
      const connected = f.pads.some(
        (p) =>
          p.netId &&
          highlightNets.has(p.netId) &&
          padCopperLayers(pcb, f, p).some((layer) => layers[layer]),
      );
      return connected ? <LayoutHighlightBody key={f.id} footprint={f} layers={layers} /> : null;
    });
  }, [bodyFootprints, pcb, layers, highlightNets, tagDrawing, analysisPicking]);
  const stationaryBodies = useMemo(
    () => bodyFootprints.map(footprintBody),
    [bodyFootprints, footprintBounds, bodyTargetsInteractive, frame.width, size.width],
  );
  const footprintBodyDrawing = useMemo(
    () =>
      moveIds && placed.footprints !== bodyFootprints
        ? placed.footprints.map((footprint, i) =>
            footprint === bodyFootprints[i] ? stationaryBodies[i] : footprintBody(footprint),
          )
        : stationaryBodies,
    [moveIds, placed.footprints, bodyFootprints, stationaryBodies],
  );
  // A preview changes a small subset of records. Retain their JSX as well as
  // memoized component drawings so unchanged objects do no reconciliation work.
  const copperFillInputs = [
    copperLayers,
    layers,
    copperZones,
    copperPaths,
    fillPreview,
    fillPreviewZones,
    boardSurface,
    zoneOwners,
    lockedFootprintZones,
    selectionZones,
    selectionPaint,
    highlightNets,
  ];
  const copperOutlineInputs = [
    copperLayers,
    layers,
    motionBoard.zones,
    zoneOutlinePaths,
    selectionPaint,
  ];
  const trackPasses = useMemo(
    () => layoutTrackLayerPasses(motionBoard),
    [motionBoard.tracks, motionBoard.arcTracks],
  );
  const copperInputs = [
    copperLayers,
    cameraTrackTargets,
    layers,
    selectionPaint,
    highlightNets,
    trackPasses,
    netNames,
  ];
  const footprintPasses = useMemo(
    () => layoutFootprintLayerPasses(displayBoard, layers, paintLayerOrder),
    [displayBoard.footprints, pcb.layers, layers, paintLayerOrder],
  );
  const footprintInputs = [
    copperLayers,
    footprintPasses.graphics,
    partsById,
    layers,
    selectionPaint,
    placement?.id,
    layer,
    paintLayerOrder,
    paintedPadId,
    netNames,
    highlightNets,
  ];
  const captionInputs = [
    footprintPasses.captions,
    partsById,
    layers,
    selectionPaint,
    placement?.id,
  ];
  const viaInputs = [
    copperLayers,
    motionBoard.vias,
    layer,
    layers,
    selectionPaint,
    highlightNets,
    netNames,
  ];
  const graphicInputs = [motionBoard.graphics, layers, selectionPaint];
  const committedDrills = useRef<Footprint[]>([]);
  const drillFootprints = useMemo(() => {
    const drills = displayBoard.footprints.filter((fp) => fp.pads.some((pad) => pad.drill));
    const previous = committedDrills.current;
    return previous.length === drills.length &&
      drills.every((fp, i) => fp === previous[i] && isOwnedProjectNode(fp))
      ? previous
      : drills;
  }, [displayBoard.footprints]);
  useLayoutEffect(() => {
    committedDrills.current = drillFootprints;
  }, [drillFootprints]);
  const drillInputs = [
    drillFootprints,
    copperLayers,
    layer,
    layers,
    selectionPaint,
    placement?.id,
    paintedPadId,
    highlightNets,
  ];
  const retainTrack = useRetainedElements(motionBoard.tracks, copperInputs);
  const retainTrackBatches = useRetainedElementBatches(copperInputs);
  const retainFill = useRetainedElements(copperZones, copperFillInputs);
  const retainOutline = useRetainedElements(motionBoard.zones, copperOutlineInputs);
  const retainVia = useRetainedElements(motionBoard.vias, viaInputs);
  const retainGraphic = useRetainedElements(motionBoard.graphics, graphicInputs);
  const retainFootprint = useRetainedElements(footprintPasses.graphics, footprintInputs);
  const retainCaption = useRetainedElements(footprintPasses.captions, captionInputs);
  const retainFootprintDrill = useRetainedElements(drillFootprints, drillInputs);
  const retainViaDrill = useRetainedElements(motionBoard.vias, viaInputs);
  // These ordered zone elements and their pending retention maps depend only
  // on zone presentation. Track-coordinate previews retain both preparations.
  // Conversely, worker fill frames keep the retained track batches intact.
  const copperFillDrawing = useMemo(() => {
    const drawings = new Map<BoardLayer, ReactNode[]>();
    if (layers.copper)
      for (const copperLayer of copperLayers.filter(visibleLayer))
        drawings.set(
          copperLayer,
          copperZones
            .filter(
              (zone) =>
                zone.layer === copperLayer &&
                (!fillPreview.changed || fillPreviewZones.has(zone.id)),
            )
            .map((zone) =>
              retainFill(
                {
                  key: zone.id,
                  zoneId: zone.id,
                  layer: zone.layer,
                  netId: zone.netId,
                  ownerId: zoneOwners.get(zone.id) ?? zone.id,
                  locked: selectionZones.get(zone.id)?.locked || lockedFootprintZones.has(zone.id),
                  path: copperPaths.get(zone.id) ?? '',
                  preview:
                    fillPreview.changed && fillPreviewZones.get(zone.id)?.needsMask
                      ? {
                          ...fillPreviewZones.get(zone.id)!,
                          id: `${pattern}-fill-preview-${zone.id}`,
                          boardOutline: boardSurface,
                        }
                      : undefined,
                  selection: selectionPaint,
                  highlightNets,
                },
                ({ key, ...props }) => <LayoutZoneFillDrawing key={key} {...props} />,
              ),
            ),
        );
    return drawings;
  }, copperFillInputs);
  const copperOutlineDrawing = useMemo(() => {
    const drawings = new Map<BoardLayer, ReactNode[]>();
    if (layers.zoneOutlines)
      for (const copperLayer of copperLayers.filter(visibleLayer))
        drawings.set(
          copperLayer,
          motionBoard.zones
            .filter((zone) => zone.layer === copperLayer)
            .map((zone) => {
              const drawing = zoneOutlinePaths.get(zone.id);
              return retainOutline(
                {
                  key: zone.id,
                  zoneId: zone.id,
                  hasNet: !zone.keepout && !!zone.netId,
                  layer: zone.layer,
                  locked: zone.locked,
                  path: drawing?.path ?? '',
                  target: drawing?.target,
                  selection: selectionPaint,
                },
                ({ key, ...props }) => <LayoutZoneOutlineDrawing key={key} {...props} />,
              );
            }),
        );
    return drawings;
  }, copperOutlineInputs);
  // Camera translation and tool previews retain the unchanged drawing tree.
  const trackDrawing = useMemo(() => {
    const result = new Map<BoardLayer, ReactNode>();
    for (const layer of copperLayers) {
      if (!visibleLayer(layer)) continue;
      const tracks = (trackPasses.straight.get(layer) ?? []).map((track) =>
        retainTrack(
          {
            key: track.id,
            track,
            targets: cameraTrackTargets,
            netName: netNames.get(track.netId),
            selection: selectionPaint,
            highlightNets,
          },
          ({ key, ...props }) => <LayoutTrackDrawing key={key} {...props} />,
        ),
      );
      result.set(
        layer,
        <DrawingPlane key={layer} name={layer}>
          {retainTrackBatches(layer, tracks)}
          {trackPasses.arcs?.get(layer)?.map((track) => (
            <LayoutArcTrackDrawing
              key={track.id}
              track={track}
              netName={netNames.get(track.netId)}
              highlightNets={highlightNets}
            />
          ))}
        </DrawingPlane>,
      );
    }
    for (const layer of ['F.Mask', 'B.Mask'] as const) {
      if (!visibleLayer(layer)) continue;
      const masked = motionBoard.tracks.filter((track) => track.maskLayer === layer);
      for (const arc of motionBoard.arcTracks ?? []) if (arc.maskLayer === layer) masked.push(arc);
      result.set(
        layer,
        masked.map((track) => (
          <LayoutTrackMaskDrawing key={track.id} track={track} selection={selectionPaint} />
        )),
      );
    }
    return result;
  }, copperInputs);
  const copperDrawing = useMemo(() => {
    const result = new Map(trackDrawing);
    for (const name of copperLayers) {
      const tracks = trackDrawing.get(name);
      if (!tracks) continue;
      result.set(
        name,
        <g key={name} data-copper-layer={name} data-vector-zoom-stack>
          <DrawingPlane name={`fill-${name}`}>{copperFillDrawing.get(name)}</DrawingPlane>
          {copperOutlineDrawing.get(name)?.length ? (
            <DrawingPlane name={`outlines-${name}`} zoomOnly>
              {copperOutlineDrawing.get(name)}
            </DrawingPlane>
          ) : null}
          {tracks}
        </g>,
      );
    }
    return result;
  }, [copperLayers, trackDrawing, copperFillDrawing, copperOutlineDrawing]);
  const footprintDrawing = useMemo(
    () =>
      layoutFootprintInk(footprintPasses.graphics, (pass) => {
        const { footprint } = pass;
        return retainFootprint(
          {
            key: pass.id,
            copperLayers: pcb.layers,
            footprint,
            reference: partsById.get(footprint.symbolId ?? '')?.ref,
            value: partsById.get(footprint.symbolId ?? '')?.value,
            layers,
            selection: selectionPaint,
            placement: footprint.id === placement?.id,
            layer,
            onlyLayer: pass.layer,
            padLayerOrder: paintLayerOrder,
            deferDrills: true,
            inspectedPadId:
              paintedPadId && footprint.pads.some((pad) => pad.id === paintedPadId)
                ? paintedPadId
                : '',
            netNames,
            highlightNets,
          },
          ({ key, ...props }) => <LayoutFootprintGraphic key={key} {...props} />,
        );
      }),
    footprintInputs,
  );
  const visibleVias = useMemo(
    () => viaPasses(motionBoard.vias, copperLayers, layer, layers),
    [motionBoard.vias, copperLayers, layer, layers],
  );
  const viaDrawing = useMemo(
    () => (
      <>
        {visibleVias.map(({ via, viaLayers, paintLayer }) =>
          retainVia(
            {
              key: via.id,
              via,
              netName: netNames.get(via.netId),
              copperLayers: viaLayers,
              paintLayer,
              selection: selectionPaint,
              highlightNets,
              deferDrills: true,
            },
            ({ key, ...props }) => <LayoutViaDrawing key={key} {...props} />,
          ),
        )}
      </>
    ),
    viaInputs,
  );
  const footprintDrillDrawing = useMemo(
    () =>
      drillFootprints.map((footprint) =>
        retainFootprintDrill(
          {
            key: footprint.id,
            copperLayers: pcb.layers,
            footprint,
            layer,
            layers,
            selection: selectionPaint,
            placement: footprint.id === placement?.id,
            inspectedPadId:
              paintedPadId && footprint.pads.some((pad) => pad.id === paintedPadId)
                ? paintedPadId
                : '',
            highlightNets,
          },
          ({ key, ...props }) => <LayoutFootprintDrills key={key} {...props} />,
        ),
      ),
    drillInputs,
  );
  const viaDrillDrawing = useMemo(
    () =>
      motionBoard.vias
        .filter((via) => pcbViaCopperLayers(copperLayers, via).some(visibleLayer))
        .map((via) =>
          retainViaDrill(
            { key: via.id, via, selection: selectionPaint, highlightNets },
            ({ key, ...props }) => <LayoutViaDrillDrawing key={key} {...props} />,
          ),
        ),
    viaInputs,
  );
  const { graphicDrawing, boardCaptions, boardCaptionDrawing } = useMemo(() => {
    const visible = motionBoard.graphics.filter((graphic) =>
      graphic.layer === 'Edge.Cuts'
        ? layers['Edge.Cuts']
        : layers.footprints && visibleLayer(graphic.layer),
    );
    const draw = (graphic: PCB['graphics'][number]) =>
      retainGraphic(
        { key: graphic.id, graphic, selection: selectionPaint },
        ({ key, ...props }) => <LayoutGraphicDrawing key={key} {...props} />,
      );
    const boardCaptions = boardCaptionRuns(visible, barcodes);
    const lettering = new Set<PCB['graphics'][number]>();
    const boardCaptionDrawing = new Map<BoardLayer, ReactNode[]>();
    for (const [layer, run] of boardCaptions) {
      for (const graphic of run) lettering.add(graphic);
      boardCaptionDrawing.set(layer, run.map(draw));
    }
    const graphicDrawing = new Map<BoardLayer, ReactNode[]>();
    for (const graphic of visible) {
      if (lettering.has(graphic)) continue;
      const drawing = draw(graphic);
      const current = graphicDrawing.get(graphic.layer);
      if (current) current.push(drawing);
      else graphicDrawing.set(graphic.layer, [drawing]);
    }
    return { graphicDrawing, boardCaptions, boardCaptionDrawing };
  }, [...graphicInputs, barcodes]);
  // Straight airwires retain their world geometry. Only coincident endpoints
  // need a camera subscription for their fixed-size circular marker.
  // Connected drag owns the moving endpoints from pickup through placement.
  // Move uses the exact connectivity of the current pose instead.
  const overlayPads = footprintDrag && showFootprintMotion ? footprintMotionIds?.padOwners : null;
  const airwireInputs = [
    camera,
    airwires,
    size.width,
    Boolean(route),
    route?.netId,
    highlightNets,
    netNames,
    overlayPads,
  ];
  const retainAirwire = useRetainedElements(airwires, airwireInputs);
  const airwireDrawing = useMemo(() => {
    const wires = overlayPads
      ? airwires.filter(
          (wire) => !overlayPads.has(wire.startPadId) && !overlayPads.has(wire.endPadId),
        )
      : airwires;
    return wires.map((wire) => {
      const focused = route ? route.netId === wire.netId : highlightNets.has(wire.netId);
      const paintAirwire = (path: string) => (
        <>
          <path
            d={path}
            stroke="var(--pcb-airwire-halo)"
            strokeWidth={focused ? 4 : 3.2}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={path}
            stroke={focused ? 'var(--pcb-selected)' : 'var(--pcb-airwire)'}
            strokeWidth={focused ? 1.8 : 1.25}
            vectorEffect="non-scaling-stroke"
          />
        </>
      );
      const dimmed = Boolean(route || highlightNets.size) && !focused;
      const name = netNames.get(wire.netId) ?? '';
      const draw = () => (
        <g
          key={wire.id}
          data-airwire={wire.netId}
          aria-label={`${name} · Unconnected copper`}
          fill="none"
          pointerEvents="none"
          opacity={dimmed ? 0.25 : 1}
        >
          {same(wire.start, wire.end) ? (
            <LayoutCameraScaleRender camera={camera}>
              {(view) => {
                const scale = view.width / size.width;
                // Keep both semicircles in a local frame so native coordinate
                // rounding cannot inflate the fixed-size ring during zoom.
                return (
                  <g transform={`translate(${wire.start.x} ${wire.start.y}) scale(${scale})`}>
                    {paintAirwire('M -4 0 a 4 4 0 1 0 8 0 a 4 4 0 1 0 -8 0')}
                  </g>
                );
              }}
            </LayoutCameraScaleRender>
          ) : (
            paintAirwire(`M ${wire.start.x} ${wire.start.y} L ${wire.end.x} ${wire.end.y}`)
          )}
        </g>
      );
      // Moving one pad can change just one edge. Reconcile the fresh solver
      // output by rendered values, including the scale used for a ring.
      return retainAirwire(
        {
          key: wire.id,
          net: wire.netId,
          name,
          x1: wire.start.x,
          y1: wire.start.y,
          x2: wire.end.x,
          y2: wire.end.y,
          focused,
          dimmed,
          camera,
          width: size.width,
        },
        draw,
      );
    });
  }, airwireInputs);
  // Empty overlays retain their mounted state without a camera subscription.
  const hasCameraOverlays = Boolean(
    analysisMarkers ||
    (analysisPickMode === 'terminal' && analysisTerminals?.length) ||
    tool === 'measure' ||
    (analysisComponentDetail && selectedFootprint) ||
    selectedRectangle ||
    trackDrag ||
    route ||
    (tool === 'route' && !viaTarget && routeAnchor.target) ||
    (outline && layers[outlineLayer]) ||
    viaPreviewVisible ||
    gesture ||
    (showRuleMarker && ruleFocus?.location) ||
    marquee,
  );
  // Artwork and captions share one pass per native layer, including fallback references.
  const captionDrawing = useMemo(
    () =>
      layoutFootprintInk(footprintPasses.captions, (pass) => {
        const { footprint } = pass;
        return retainCaption(
          {
            key: pass.id,
            footprint,
            reference: partsById.get(footprint.symbolId ?? '')?.ref,
            value: partsById.get(footprint.symbolId ?? '')?.value,
            layers,
            selection: selectionPaint,
            placement: footprint.id === placement?.id,
            onlyLayer: pass.layer,
          },
          ({ key, ...props }) => <LayoutFootprintCaptions key={key} {...props} />,
        );
      }),
    captionInputs,
  );
  const movingInk = useMemo(() => {
    if (!showFootprintMotion || !footprintMotionIds) return null;
    const ids = footprintMotionIds.footprints;
    return {
      graphics: footprintDrawing.moving(ids),
      captions: captionDrawing.moving(ids),
      drills: drillFootprints.flatMap((footprint, i) =>
        ids.has(footprint.id) ? [{ footprint, element: footprintDrillDrawing[i] }] : [],
      ),
    };
  }, [
    showFootprintMotion,
    footprintMotionIds,
    footprintDrawing,
    captionDrawing,
    drillFootprints,
    footprintDrillDrawing,
  ]);
  const footprintMotionDrawing = useMemo(() => {
    if (!movingInk || !footprintMotionIds) return null;
    const poses = new Map(placed.footprints.map((footprint) => [footprint.id, footprint]));
    const shifted = ({ footprint, element }: { footprint: Footprint; element: ReactNode }) => {
      const pose = poses.get(footprint.id)!;
      return (
        <g
          key={footprint.id}
          transform={`translate(${pose.x - footprint.x} ${pose.y - footprint.y})`}
        >
          {element}
        </g>
      );
    };
    const movedTracks = trackDragPreview
      ? layoutMotionTracks(
          trackDragPreview.board.tracks,
          trackDragPreview.board === pcb ? footprintMotionIds.leads : trackDragChangedIds,
          layers,
        )
      : null;
    const padDelta = (padId: string) => {
      const owner = footprintMotionIds.padOwners.get(padId);
      if (!owner) return;
      const pose = poses.get(owner.id)!;
      return { x: pose.x - owner.x, y: pose.y - owner.y };
    };
    return (
      <g data-footprint-motion pointerEvents="none">
        {paintLayerOrder.map((name) => {
          const tracks = movedTracks?.get(name);
          const graphics = movingInk.graphics.get(name);
          const captions = movingInk.captions.get(name);
          if (!tracks && !graphics && !captions) return null;
          return (
            <g key={name} data-layout-layer={name}>
              {tracks?.map((track) =>
                track.maskLayer === name ? (
                  <LayoutTrackMaskDrawing key={track.id} track={track} />
                ) : (
                  <LayoutTrackDrawing
                    key={track.id}
                    track={track}
                    preview={trackDragChangedIds.has(track.id)}
                    targets={cameraTrackTargets}
                    netName={netNames.get(track.netId)}
                    selection={selectionPaint}
                    highlightNets={highlightNets}
                  />
                ),
              )}
              {graphics?.map(shifted)}
              {captions?.map(shifted)}
            </g>
          );
        })}
        <g data-layout-drills pointerEvents="none">
          {movingInk.drills.map(shifted)}
        </g>
        {footprintDrag &&
          baselineConnectivity.edges.flatMap((wire) => {
            const start = padDelta(wire.startPadId);
            const end = padDelta(wire.endPadId);
            if (!start && !end) return [];
            if (hiddenNets.has(wire.netId) || !layers.airwires) return [];
            const from = start
              ? { x: wire.start.x + start.x, y: wire.start.y + start.y }
              : wire.start;
            const to = end ? { x: wire.end.x + end.x, y: wire.end.y + end.y } : wire.end;
            return [
              <g key={wire.id} data-airwire={wire.netId} fill="none" pointerEvents="none">
                <path
                  d={`M ${from.x} ${from.y} L ${to.x} ${to.y}`}
                  stroke="var(--pcb-airwire-halo)"
                  strokeWidth={3.2}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={`M ${from.x} ${from.y} L ${to.x} ${to.y}`}
                  stroke="var(--pcb-airwire)"
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              </g>,
            ];
          })}
      </g>
    );
  }, [
    movingInk,
    footprintMotionIds,
    cameraTrackTargets,
    trackDragPreview,
    trackDragChangedIds,
    placed.footprints,
    footprintDrag,
    pcb,
    paintLayerOrder,
    layers,
    selectionPaint,
    netNames,
    highlightNets,
    baselineConnectivity.edges,
    hiddenNets,
  ]);
  const viaLayer = paintLayerOrder.findLast((name) => copperLayers.includes(name as CopperLayer));
  const drawingPasses = useLayoutDrawingPasses({
    layers,
    copper: copperLayers,
    board: motionBoard,
    tracks: trackPasses,
    footprints: footprintPasses,
    boardCaptions,
    partsById,
    drillFootprints,
    zoneOutlinePaths,
    netNames,
    placementId: placement?.id,
    inspectedPadId: paintedPadId,
    viaLayer,
    vias: visibleVias,
    zones: nativeZones,
    owners: zoneOwners,
    locked: lockedFootprintZones,
    fills: baselineCopper.fills,
    paintFills: layers.copper && !exceedsFillAnalysis,
    vectorFills,
    trackMasks,
    selected: drawingSelection,
    highlighted: highlightNets,
    pickup: pickupInk,
    hidden: showFootprintMotion ? footprintMotionIds : null,
  });
  const movingAirwires = showFootprintMotion && moveIds ? airwireDrawing : null;
  const stationaryAirwires = movingAirwires ? null : airwireDrawing;
  // Airwires can switch viewports during pickup. Keep the stationary plane
  // tree intact across that handoff, including all WebGPU surface bindings.
  const detailDrawing = useMemo(
    () => (
      <>
        {paintLayerOrder.map((name) => (
          <g
            key={name}
            data-layout-layer={name}
            data-priority-layer={name === priorityLayer ? name : undefined}
          >
            {copperDrawing.get(name)}
            {copperLayers.includes(name as CopperLayer) ? (
              <>
                <DrawingPlane name={`pads-${name}`}>
                  {footprintDrawing.layers.get(name)}
                  {name === viaLayer && viaDrawing}
                </DrawingPlane>
                {graphicDrawing.get(name)}
              </>
            ) : (
              <DrawingPlane name={`art-${name}`}>
                {footprintDrawing.layers.get(name)}
                {graphicDrawing.get(name)}
              </DrawingPlane>
            )}
            {barcodes
              .filter((barcode) => barcode.layer === name)
              .map((barcode) => (
                <LayoutBarcode key={barcode.id} barcode={barcode} />
              ))}
            {technicalZoneDrawing
              .filter((zone) => zone.layer === name)
              .map(({ id, path }) => (
                <path
                  key={id}
                  data-layout-mask-zone={name.endsWith('.Mask') ? id : undefined}
                  data-layout-edge-zone={name === 'Edge.Cuts' ? id : undefined}
                  d={path}
                  fill={pcbLayerColor(name)}
                  fillRule="evenodd"
                />
              ))}
            {(captionDrawing.layers.has(name) || boardCaptionDrawing.has(name)) && (
              <DrawingPlane name={`captions-${name}`} zoomOnly>
                {boardCaptionDrawing.get(name)}
                {captionDrawing.layers.get(name)}
              </DrawingPlane>
            )}
          </g>
        ))}
        <g data-layout-drills pointerEvents="none">
          <DrawingPlane name="drills" zoomOnly>
            {footprintDrillDrawing}
            {viaDrillDrawing}
          </DrawingPlane>
        </g>
      </>
    ),
    [
      footprintDrawing,
      viaDrawing,
      graphicDrawing,
      boardCaptionDrawing,
      barcodes,
      technicalZoneDrawing,
      captionDrawing,
      priorityLayer,
      paintLayerOrder,
      viaLayer,
      copperLayers,
      copperDrawing,
      footprintDrillDrawing,
      viaDrillDrawing,
    ],
  );
  const appearancePanelContent = useMemo(
    () => (
      <LayoutAppearancePanel
        panelRef={appearancePanel}
        board={appearanceBoard}
        displayLayers={displayLayers}
        layers={layers}
        onLayersChange={setLayers}
        priorityLayer={priorityLayer}
        onPriorityLayerChange={(next) => {
          if (next === priorityLayer) restoreDefaultLayerView();
          else changePriorityLayer(next);
        }}
        tab={appearanceTab}
        onTabChange={setAppearanceTab}
        visualizationExpanded={visualizationExpanded}
        onVisualizationExpandedChange={(open) => setSidebarSectionOpen('visualization', open)}
        filters={filters}
        onFiltersChange={setFilters}
        filtersExpanded={selectionFiltersOpen}
        onFiltersExpandedChange={(open) => setSidebarSectionOpen('selection', open)}
        hiddenNets={hiddenNets}
        onHiddenNetsChange={setHiddenNets}
        highlightNets={highlightNets}
        onHighlightNetsChange={
          pickingTeardrops ? (nets) => chooseCopperNet([...nets][0]) : setHighlightNets
        }
        netSearch={netSearch}
        onNetSearchChange={setNetSearch}
        netEdges={appearanceEdges}
        connectivityError={connectivity.error}
        tagPaths={tagPaths}
      />
    ),
    [
      tool,
      appearanceBoard,
      displayLayers,
      layers,
      priorityLayer,
      appearanceTab,
      visualizationExpanded,
      setSidebarSectionOpen,
      filters,
      selectionFiltersOpen,
      hiddenNets,
      highlightNets,
      setHighlightNets,
      pickingTeardrops,
      active,
      visible,
      annotationDisabled,
      syncStatus,
      analysisComposing,
      pcb,
      netSearch,
      appearanceEdges,
      connectivity.error,
      tagPaths,
    ],
  );
  const contextIdle =
    !analysisPicking && tool === 'select' && !drag && !trackDrag && !marquee && !outlineResize;
  const contextEditingBlocked = Boolean(
    analysisProbing || fillBusy || syncStatus?.pending || syncStatus?.error,
  );
  const containsGeneratedCopper = containsTeardrops(selection);
  const contextLocked =
    containsGeneratedCopper || selection.some((item) => pcbLockObject(pcb, item)?.locked);
  const canDuplicateSelection =
    !containsGeneratedCopper &&
    selection.length > 0 &&
    !selection.some(
      ({ kind, id }) =>
        kind === 'footprint' && pcb.footprints.some((item) => item.id === id && item.symbolId),
    ) &&
    (selection.length !== 1 || !selectedGraphic?.text?.property);
  const contextLockTargets = inspectedPad
    ? [{ kind: 'pad' as const, id: inspectedPad.id }]
    : selection;
  const contextAllLocked =
    contextLockTargets.length > 0 &&
    contextLockTargets.every((item) => pcbLockObject(pcb, item)?.locked);
  const regionTarget: PCBRegionTarget | null =
    selectedZone && !selectedZone.teardrop
      ? { kind: 'zone', id: selectedZone.id }
      : selectedGraphic?.kind === 'polygon'
        ? { kind: 'graphic', id: selectedGraphic.id }
        : null;
  const contextIdentity = useMemo(
    () => ({ pcb, selection, inspectedPadId, tool, revision: getRevision?.() }),
    [pcb, selection, inspectedPadId, tool, getRevision?.()],
  );
  const copperPour = (zone: PCB['zones'][number]) =>
    !zone.keepout && !zone.teardrop && zone.layer.endsWith('.Cu');
  const teardropBlocked =
    (!contextIdle && !toolSettings) ||
    analysisPicking ||
    contextEditingBlocked ||
    annotationDisabled ||
    Boolean(route || outline);
  function showTeardrops() {
    if (!active || !visible || teardropBlocked || pendingCommit.current) return;
    setTeardropNet(undefined);
    activate('teardrops');
  }
  const enabledPour = (zone: PCB['zones'][number]) =>
    copperPour(zone) && zone.fillEnabled !== false;
  const contextFillAll: CanvasMenuAction[] =
    contextIdle &&
    contextMenuOnBlank &&
    (pcb.zones.some(enabledPour) || pcb.footprints.some((item) => item.zones?.some(enabledPour)))
      ? [
          {
            id: 'fill-all',
            group: 'copper',
            label: 'Fill all zones',
            icon: PaintBucket,
            disabled: contextEditingBlocked,
            run: () => fillZone(),
          },
        ]
      : [];
  const contextObjectActions: CanvasMenuAction[] = [];
  if (
    contextIdle &&
    selection.length === 1 &&
    selection[0].kind === 'footprint' &&
    getComponentActions
  )
    contextObjectActions.push(...getComponentActions(selection[0].id));
  if (contextIdle && (selection.length || inspectedPad)) {
    if (selection.length) {
      const dragKind = connectedPCBDragKind(selection);
      const footprintIds = dragKind === 'footprint' ? new Set(selection.map(({ id }) => id)) : null;
      const canDragWithTracks =
        footprintIds &&
        pcb.footprints.some(
          (footprint) =>
            footprintIds.has(footprint.id) &&
            footprint.pads.some((pad) => pad.netId && padCopperLayers(pcb, footprint, pad).length),
        );
      contextObjectActions.push({
        id: 'move',
        group: 'transform',
        label: 'Move',
        icon: Move,
        disabled: contextEditingBlocked || contextLocked,
        run: () => beginMove(selection),
      });
      if (dragKind === 'track') {
        contextObjectActions.push(
          {
            id: 'track-drag',
            group: 'transform',
            label: 'Drag tracks',
            icon: Move,
            disabled: contextEditingBlocked || contextLocked,
            run: () => beginTrackDrag('connected', selection),
          },
          {
            id: 'corner-drag',
            group: 'transform',
            label: 'Drag corner',
            icon: Route,
            disabled: contextEditingBlocked || contextLocked,
            run: () => beginTrackDrag('corner', selection),
          },
        );
      } else if (canDragWithTracks) {
        contextObjectActions.push({
          id: 'footprint-drag',
          group: 'transform',
          label: 'Drag',
          icon: Route,
          disabled: contextEditingBlocked || contextLocked,
          run: () => beginTrackDrag('connected', selection),
        });
      }
      if (selection.length > 1 || (!selectedVia && selectedGraphic?.kind !== 'circle')) {
        contextObjectActions.push({
          id: 'rotate',
          group: 'transform',
          label: 'Rotate',
          icon: RotateCw,
          disabled: contextEditingBlocked || contextLocked,
          run: () => rotate(90, selection),
        });
      }
      if (dragKind === 'footprint') {
        contextObjectActions.push({
          id: 'flip',
          group: 'transform',
          label: 'Flip',
          icon: FlipHorizontal2,
          disabled: contextEditingBlocked || contextLocked,
          run: () => flip(selection),
        });
      }
      if (capabilityHost && canDuplicateSelection) {
        contextObjectActions.push({
          id: 'duplicate',
          group: 'transform',
          label: 'Duplicate',
          icon: CopyPlus,
          disabled: contextEditingBlocked || contextLocked,
          run: () => void duplicate(),
        });
      }
      if (regionTarget) {
        contextObjectActions.push({
          id: 'fillet',
          group: 'geometry',
          label: 'Fillet corners',
          icon: Radius,
          disabled: contextEditingBlocked || contextLocked,
          run: () => setFilletTarget(regionTarget),
        });
      }
      if (selectedZone?.teardrop || selectedVia || selectedTrack) {
        contextObjectActions.push({
          id: 'teardrops',
          group: 'copper',
          label: 'Teardrops',
          icon: Droplet,
          disabled: teardropBlocked,
          run: showTeardrops,
        });
      }
      if (selectedZone && copperPour(selectedZone)) {
        contextObjectActions.push({
          id: 'fill',
          group: 'copper',
          label: selectedZone.filledPolygons === undefined ? 'Fill zone' : 'Refill zone',
          icon: PaintBucket,
          disabled: contextEditingBlocked || contextLocked,
          run: () => fillZone(selectedZone.id),
        });
      }
      if (selection.every((item) => item.kind === 'track' || item.kind === 'via')) {
        contextObjectActions.push({
          id: 'expand',
          group: 'nets',
          label: 'Select connected',
          icon: Scan,
          run: () => expandTracks(selection),
        });
      }
    }
    if (
      inspectedPad?.netId ||
      (selection.length > 0 &&
        selection.every((item) => {
          if (item.kind === 'track')
            return pcb.tracks.some((track) => track.id === item.id && track.netId);
          if (item.kind === 'via') return pcb.vias.some((via) => via.id === item.id && via.netId);
          if (item.kind === 'zone')
            return pcb.zones.some((zone) => zone.id === item.id && zone.netId && copperPour(zone));
          return false;
        }))
    ) {
      contextObjectActions.push({
        id: 'highlight',
        group: 'nets',
        label: 'Highlight nets',
        icon: CircuitBoard,
        run: () => highlightSelectionNet(selection, inspectedPad?.id),
      });
    }
    contextObjectActions.push(...contextFillAll, {
      id: 'lock',
      group: 'protection',
      label: contextAllLocked ? 'Unlock' : 'Lock',
      icon: contextAllLocked ? LockKeyholeOpen : LockKeyhole,
      disabled:
        contextEditingBlocked ||
        Boolean(inspectedFootprint?.locked) ||
        (containsGeneratedCopper && !contextAllLocked),
      run: () => {
        commit(setPCBLocked(pcb, contextLockTargets, !contextAllLocked));
      },
    });
    if (selection.length)
      contextObjectActions.push({
        id: 'delete',
        group: 'remove',
        label: 'Delete',
        icon: Trash2,
        destructive: true,
        disabled: contextEditingBlocked || contextLocked,
        run: () => remove(selection),
      });
  }
  const currentToolbarActions = {
    fillZone,
    remove,
    activate,
    openPlacement,
    connect(value: Tool) {
      if (value === 'teardrops') {
        if (tool === 'teardrops') activate('select');
        else showTeardrops();
      } else if (value === 'via' && route) requestVia();
      else if (value === 'route' && route) svg.current?.focus({ preventScroll: true });
      else activate(value);
    },
  };
  const toolbarActions = useRef(currentToolbarActions);
  useLayoutEffect(() => {
    toolbarActions.current = currentToolbarActions;
  });
  const modeToolGroup = useMemo(
    () => (
      <CanvasModeSwitch
        interacting={tool === 'select'}
        annotating={tool === 'annotate'}
        interactionDisabled={analysisPicking}
        annotationDisabled={analysisPicking || annotationDisabled}
        historyDisabled={analysisPicking}
        drawing="layout"
        onInteraction={() => toolbarActions.current.activate('select')}
        onAnnotation={() => toolbarActions.current.activate('annotate')}
      />
    ),
    [tool, analysisPicking, annotationDisabled],
  );
  const connectToolButtons = useMemo(
    () => (
      <>
        <button
          className={`tool-button${tool === 'place' ? ' active' : ''}`}
          aria-label="Place footprint"
          title="Place footprint"
          disabled={analysisPicking}
          aria-pressed={tool === 'place'}
          aria-haspopup="dialog"
          aria-expanded={choosing}
          onClick={() => toolbarActions.current.openPlacement()}
        >
          <FootprintIcon size={17} aria-hidden="true" />
        </button>
        {(
          [
            ['route', 'Route tracks', TrackIcon],
            ['via', 'Place through via', ThroughViaIcon],
            ['outline', 'Draw rectangle', Square],
            ['zone', 'Draw polygon', Pentagon],
            ['teardrops', 'Teardrops', Droplet],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={value}
            className={`tool-button${tool === value || (value === 'via' && viaTarget) ? ' active' : ''}`}
            aria-pressed={tool === value || (value === 'via' && Boolean(viaTarget))}
            aria-label={label}
            title={label}
            disabled={value === 'teardrops' && tool !== value ? teardropBlocked : analysisPicking}
            aria-expanded={tool === value}
            aria-controls={tool === value ? toolSettingsId : undefined}
            onKeyDown={(event) => guardButtonActivation(event)}
            onKeyUp={(event) => guardButtonActivation(event)}
            onClick={() => toolbarActions.current.connect(value)}
          >
            <Icon size={17} />
          </button>
        ))}
      </>
    ),
    [tool, viaTarget, toolSettingsId, choosing, analysisPicking, teardropBlocked],
  );
  const layoutToolbar = useMemo(
    () => (
      <div
        ref={bindToolbarWheel}
        className="editor-toolbar layout-toolbar"
        role="group"
        aria-label="Layout tools"
      >
        <div className="editor-primary-actions">
          <div className="editor-tool-group" role="group" aria-label="Place and connect">
            {connectToolButtons}
          </div>
          <div className="editor-tool-group" role="group" aria-label="Measurement">
            <button
              type="button"
              className={`tool-button${tool === 'measure' ? ' active' : ''}`}
              aria-label="Measure distance"
              title="Measure distance"
              aria-pressed={tool === 'measure'}
              disabled={analysisPicking}
              onClick={() =>
                toolbarActions.current.activate(tool === 'measure' ? 'select' : 'measure')
              }
            >
              <Ruler size={17} />
            </button>
          </div>
          <div
            className="editor-tool-group editor-history-actions"
            role="group"
            aria-label="History"
          >
            {undoAction}
          </div>
        </div>
        {analysisAction && (
          <div
            className="editor-tool-group editor-plugin-actions"
            role="group"
            aria-label="Plugins"
          >
            {analysisAction}
          </div>
        )}
      </div>
    ),
    [connectToolButtons, tool, analysisPicking, undoAction, analysisAction],
  );
  const moving = Boolean(
    outlineResize ||
    (drag &&
      (drag.mode === 'move' ||
        drag.start.x !== drag.current.x ||
        drag.start.y !== drag.current.y)) ||
    (trackDrag &&
      (!trackDrag.pointer ||
        trackDrag.start.x !== trackDrag.current.x ||
        trackDrag.start.y !== trackDrag.current.y)),
  );
  const showPowerIntegrity =
    powerIntegrityResult &&
    !drag &&
    !trackDrag &&
    !outlineResize &&
    !route &&
    !placement &&
    !outline &&
    !outlinePoints.length &&
    !viaTarget &&
    !suggestion;
  const powerIntegrityFieldDrawing = powerIntegrityField.drawing;
  const powerIntegrityProbeReady = Boolean(
    active &&
    visible &&
    showPowerIntegrity &&
    powerIntegrityFieldDrawing &&
    tool === 'select' &&
    !toolSettings &&
    !pickingRuleTarget &&
    !analysisPicking &&
    !analysisProbing &&
    !gesture &&
    !marquee,
  );
  useLayoutEffect(() => {
    if (!powerIntegrityProbeReady) {
      setPowerIntegrityProbe(null);
      return;
    }
    const clear = () => setPowerIntegrityProbe(null);
    const unsubscribe = camera.subscribe(clear);
    window.addEventListener('blur', clear);
    return () => {
      unsubscribe();
      window.removeEventListener('blur', clear);
      clear();
    };
  }, [camera, powerIntegrityProbeReady, setPowerIntegrityProbe]);
  const propertiesDisabled =
    !propertiesActive || fillBusy || tool !== 'select' || !!drag || !!trackDrag || !!marquee;
  const deleteDisabled =
    propertiesDisabled || selection.some((item) => pcbLockObject(pcb, item)?.locked);
  const pourId = selectedZone && copperPour(selectedZone) ? selectedZone.id : undefined;
  const pourLabel =
    selectedZone?.fillEnabled !== false && selectedZone?.filledPolygons !== undefined
      ? 'Refill zone'
      : 'Fill zone';
  const propertiesActions = useMemo(
    () =>
      !inspectedPad &&
      selection.length > 0 && (
        <>
          {pourId !== undefined && (
            <button
              type="button"
              className="tool-button property-fill-action"
              data-edit-action
              disabled={propertiesDisabled}
              aria-label={pourLabel}
              title={fillBusy ? 'Filling zone…' : pourLabel}
              aria-busy={fillBusy}
              onClick={() => toolbarActions.current.fillZone(pourId)}
            >
              <PaintBucket size={16} aria-hidden />
            </button>
          )}
          <PropertyDeleteButton
            disabled={deleteDisabled}
            onClick={() => toolbarActions.current.remove(selection)}
          />
        </>
      ),
    [inspectedPad, selection, pourId, pourLabel, propertiesDisabled, deleteDisabled, fillBusy],
  );
  return (
    <div className="layout-editor" data-layout-editor data-pcb-theme={darkBoard ? 'dark' : 'light'}>
      <div
        className="layout-main"
        style={
          {
            '--layout-sidebar-width':
              sidebarSize.width === undefined ? undefined : `${sidebarSize.width}px`,
          } as CSSProperties
        }
      >
        <div className="layout-drawing-region editor-drawing-region">
          {layoutToolbar}
          {pcb && hasNativePCBPadPruning(pcb) && (
            <div className="layout-sync-status" role="status">
              Connection-dependent pads show the rings confirmed by native settings. KiCad resolves
              additional rings through connectivity.
            </div>
          )}
          {pcb && hasPCBTrackMask(pcb) && (
            <div className="layout-sync-status" role="status">
              Track mask openings show explicit local margins. KiCad resolves inherited margins and
              project rules.
            </div>
          )}
          {pcb && hasNativePCBPadMachining(pcb) && (
            <div className="layout-sync-status" role="status">
              Layout shows machining openings on their entry surfaces. KiCad resolves depth cuts and
              press-fit fabrication.
            </div>
          )}
          {syncStatus?.pending && (
            <div className="layout-sync-status" role="status">
              Loading assigned footprints…
            </div>
          )}
          {!!syncStatus?.warnings.length && !syncStatus.error && (
            <details className="layout-sync-status">
              <summary>{syncStatus.warnings.length} layout notices</summary>
              <ul>
                {syncStatus.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
          <div
            ref={host}
            className={`canvas-wrap layout-canvas tool-${tool}${analysisProbing ? ' is-analysis-probing' : ''}${onAnalysisProbe ? ' is-point-probing' : ''}${pan.current ? ' is-panning' : ''}${moving ? ' is-moving' : ''}`}
          >
            <svg
              ref={svg}
              viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.width / ratio}`}
              preserveAspectRatio="xMinYMin meet"
              tabIndex={0}
              role="application"
              aria-label="PCB layout editor"
              data-testid="layout-canvas"
              data-copper-pending={(committing && !positioning) || undefined}
              data-motion-pending={positioning || undefined}
              data-layout-motion-active={showFootprintMotion || undefined}
              data-layout-active={active ? 'true' : 'false'}
              data-rule-target-pick={pickingRuleTarget || undefined}
              data-layout-net-pick={pickMode === 'net' ? 'true' : undefined}
              data-layout-selected-net={pickMode === 'net' ? pickedNet : undefined}
              data-layout-tag-pick={tagAnalysis ? 'true' : undefined}
              data-layout-terminal-pick={analysisPickMode === 'terminal' ? 'true' : undefined}
              data-layout-edit={
                tool === 'select' &&
                !pickingRuleTarget &&
                !analysisPicking &&
                !analysisProbing &&
                !drag &&
                !trackDrag &&
                !marquee
                  ? 'select'
                  : undefined
              }
              data-layout-selection-count={pickMode ? 0 : selection.length}
              onPointerDown={start}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={cancelGesture}
              onLostPointerCapture={(e) => {
                if (pointer.current === e.pointerId) cancelGesture();
              }}
              onPointerLeave={(event) => {
                // A transient SVG border box can shrink around a stationary
                // pointer. Hover belongs to the actual drawing viewport, while
                // tool panels, docks and real outside leaves still clear it.
                const viewport = host.current;
                const bounds = viewport?.getBoundingClientRect();
                const under = document.elementFromPoint(event.clientX, event.clientY);
                if (
                  !active ||
                  !document.hasFocus() ||
                  hasOpenOverlay() ||
                  !bounds ||
                  event.clientX < bounds.left ||
                  event.clientX > bounds.right ||
                  event.clientY < bounds.top ||
                  event.clientY > bounds.bottom ||
                  (under !== viewport && !(under && svg.current?.contains(under)))
                ) {
                  pointerPosition.current = null;
                  setPowerIntegrityProbe(null);
                  if (pickingRuleTarget) updateRuleTargetCursor('');
                  if (tool === 'measure') measurement.move(null);
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={key}
              onDoubleClick={(e) => {
                if (!active || pickingRuleTarget || hasOpenOverlay()) return;
                e.preventDefault();
                if (pickMode || analysisProbing) return;
                if (trackDrag || drag?.mode === 'move') return;
                if (route) finishRoute();
                else if (drawing) finishShape();
                else revealInspector();
              }}
              onWheel={(e) => {
                if (!visible || hasOpenOverlay() || e.deltaY === 0) return;
                setSelectionChoice(null);
                setCopperChoice(null);
                const factor = e.deltaY > 0 ? layoutWheelScale : 1 / layoutWheelScale;
                const width = camera.getSnapshot().width;
                if (layoutZoomWidth(width, factor) === width) zoom(factor);
                else zoom(factor, canvasPoint(e, false));
              }}
            >
              <defs>
                <pattern
                  id={`layout-grid-${pattern}`}
                  data-layout-grid-pattern
                  data-layout-grid-spacing={gridSpacing}
                  x={-renderedGrid.spacing / 2}
                  y={-renderedGrid.spacing / 2}
                  width={renderedGrid.spacing}
                  height={renderedGrid.spacing}
                  patternUnits="userSpaceOnUse"
                >
                  <circle
                    cx={renderedGrid.spacing / 2}
                    cy={renderedGrid.spacing / 2}
                    r={renderedGrid.radius}
                    fill="var(--grid-dot)"
                  />
                </pattern>
              </defs>
              <rect
                data-layout-background
                x={frame.x}
                y={frame.y}
                width={frame.width}
                height={frame.width / ratio}
                fill="var(--canvas)"
              />
              {boardSurface && (
                <path
                  data-board-surface
                  d={boardSurface}
                  fill="var(--pcb-substrate)"
                  fillRule="evenodd"
                  pointerEvents="none"
                />
              )}
              {referenceImages
                .filter((image) => layers[image.layer])
                .map(({ id, href, x, y, width, height }) => (
                  <image
                    key={id}
                    data-layout-reference-image={id}
                    href={href}
                    x={x}
                    y={y}
                    width={width}
                    height={height}

                    pointerEvents="none"
                    aria-hidden="true"
                  />
                ))}
              {grid && (
                <DrawingSurface.Provider value={drawingSurface}>
                  <DrawingGrid spacing={gridSpacing} layout>
                    <rect
                      data-layout-grid
                      data-vector-ink
                      x={frame.x}
                      y={frame.y}
                      width={frame.width}
                      height={frame.width / ratio}
                      fill={`url(#layout-grid-${pattern})`}
                      pointerEvents="none"
                    />
                  </DrawingGrid>
                </DrawingSurface.Provider>
              )}
              {(measured || prepareDrawing) && (
                <g
                  data-layout-drawing
                  opacity={tagDrawing ? inactiveNetOpacity : undefined}
                  data-export-opacity={tagDrawing ? 1 : undefined}
                >
                  {/* Body targets stay behind every footprint's visible artwork and pads. */}
                  {footprintBodyDrawing}
                  {netBodies && <g data-export-exclude>{netBodies}</g>}
                  <DrawingSurface.Provider value={drawingSurface}>
                    <DrawingPasses.Provider value={drawingPasses}>
                      <g>
                        {detailDrawing}
                        {stationaryAirwires}
                      </g>
                    </DrawingPasses.Provider>
                  </DrawingSurface.Provider>
                  {nativeTables
                    .filter((table) => layers[table.layer])
                    .map((table) => (
                      <g
                        key={table.id}
                        data-layout-native-table={table.id}

                        pointerEvents="none"
                        aria-hidden="true"
                      >
                        {table.graphics.map((graphic) => (
                          <PCBGraphic
                            key={graphic.id}
                            graphic={graphic}
                            color={layerColor(table.layer)}
                            nativeRenderCache
                          />
                        ))}
                      </g>
                    ))}
                  {footprintMotionDrawing && (
                    <LayoutMotionViewport camera={camera} size={size}>
                      {movingAirwires}
                      {footprintMotionDrawing}
                    </LayoutMotionViewport>
                  )}
                </g>
              )}
              {measured && tagDrawing && boardSurface && (
                <path
                  data-export-exclude
                  data-highlight-dimming=""
                  d={boardSurface}
                  fill="var(--pcb-hole)"
                  opacity={0.12}
                  fillRule="evenodd"
                  pointerEvents="none"
                />
              )}
              {measured && tagDrawing}
              {showPowerIntegrity &&
                (powerIntegrityFieldDrawing ? (
                  <PowerIntegrityFieldOverlay
                    drawing={powerIntegrityFieldDrawing}
                  />
                ) : powerIntegrityField.showConductors && layers.copper ? (
                  <PowerIntegrityOverlay
                    board={pcb}
                    conductors={powerIntegrityResult.conductors}
                    paintLayerOrder={paintLayerOrder}
                    hiddenNets={hiddenNets}
                  />
                ) : null)}
              {suggestion && (
                <g
                  data-layout-placement-suggestion
                  data-annotation-overlay
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  {suggestion.board.footprints.map((footprint) => {
                    const offset = suggestion.offsets.get(footprint.id);
                    if (!offset) return null;
                    return (
                      <g
                        key={footprint.id}
                        data-suggested-footprint={footprint.id}
                        data-suggested-rotation={footprint.rotation}
                      >
                        <line
                          x1={footprint.x - offset.x}
                          y1={footprint.y - offset.y}
                          x2={footprint.x}
                          y2={footprint.y}
                          stroke="var(--selection-shadow)"
                          {...pointerGuideStroke}
                        />
                        <g opacity={0.45}>
                          <LayoutFootprintGraphic
                            copperLayers={pcb.layers}
                            footprint={footprint}
                            reference={footprint.reference}
                            value={footprint.value}
                            layers={layers}
                            selection={selectionPaint}
                            placement={false}
                            layer={layer}
                            inspectedPadId=""
                            netNames={netNames}
                            highlightNets={highlightNets}
                          />
                        </g>
                      </g>
                    );
                  })}
                </g>
              )}
              {analysisDrawing && (
                <g data-annotation-overlay pointerEvents="none">
                  {analysisDrawing}
                  {analysisOutlineSurface && (
                    <ThermalComponentOutlines
                      footprints={pcb.footprints}
                      surface={analysisOutlineSurface}
                      layers={layers}
                    />
                  )}
                </g>
              )}
              <LayoutCameraScaleRender camera={camera} active={hasCameraOverlays}>
                {(view) => (
                  <>
                    {analysisMarkers?.(view.width / size.width)}
                    {analysisPickMode === 'terminal' &&
                      analysisTerminals?.map((terminal, index) =>
                        !hiddenNets.has(terminal.netId) &&
                        terminal.layers.some((layer) => layers[layer])
                          ? analysisTerminalMarker(terminal, index, view.width / size.width)
                          : null,
                      )}
                    {tool === 'measure' && (
                      <MeasurementDrawing
                        measurement={measurement}
                        scale={view.width / size.width}
                      />
                    )}
                    {analysisComponentDetail &&
                      selectedFootprint &&
                      selectedFootprint.side === analysisComponentSurface &&
                      pcbSelectionEligible(
                        pcb,
                        { kind: 'footprint', id: selectedFootprint.id },
                        filters,
                      ) &&
                      analysisComponentDetail(selectedFootprint, layers, view.width / size.width)}
                    {active &&
                      tool === 'select' &&
                      !analysisProbing &&
                      !analysisPicking &&
                      selectedRectangle &&
                      (selectedRectangle.zoneId
                        ? selectedZone &&
                          layers[selectedZone.layer] &&
                          pcbZoneSelectionEligible(selectedZone, filters) &&
                          (layers.zoneOutlines || layers.copper)
                        : layers['Edge.Cuts'] && filters.graphic) &&
                      !drag &&
                      !trackDrag &&
                      !marquee &&
                      (() => {
                        const b = outlineResizePreview?.bounds ?? selectedRectangle.bounds;
                        const handleSize = (view.width / size.width) * 8;
                        const midX = (b.minX + b.maxX) / 2,
                          midY = (b.minY + b.maxY) / 2;
                        return (
                          <g
                            data-annotation-overlay
                            data-board-outline-resize={selectedRectangle.zoneId ? undefined : ''}
                            data-zone-resize={selectedRectangle.zoneId}
                            data-layout-region-resize
                          >
                            <rect
                              x={b.minX}
                              y={b.minY}
                              width={b.maxX - b.minX}
                              height={b.maxY - b.minY}
                              fill="none"
                              stroke="var(--selection-edge)"
                              {...pointerGuideStroke}
                              pointerEvents="none"
                            />
                            {(
                              [
                                ['nw', b.minX, b.minY],
                                ['n', midX, b.minY],
                                ['ne', b.maxX, b.minY],
                                ['e', b.maxX, midY],
                                ['se', b.maxX, b.maxY],
                                ['s', midX, b.maxY],
                                ['sw', b.minX, b.maxY],
                                ['w', b.minX, midY],
                              ] as const
                            ).map(([handle, x, y]) => (
                              <rect
                                key={handle}
                                data-outline-resize-handle={
                                  selectedRectangle.zoneId ? undefined : handle
                                }
                                data-zone-resize-handle={
                                  selectedRectangle.zoneId ? handle : undefined
                                }
                                role="button"
                                aria-label={`Resize ${selectedRectangle.zoneId ? 'copper zone' : 'board outline'} ${handle}`}
                                x={x - handleSize / 2}
                                y={y - handleSize / 2}
                                width={handleSize}
                                height={handleSize}
                                rx={handleSize / 8}
                                fill="var(--canvas)"
                                stroke="var(--pcb-outline)"
                                strokeWidth={1}
                                vectorEffect="non-scaling-stroke"
                                style={{
                                  cursor: `${handle === 'n' || handle === 's' ? 'ns' : handle === 'e' || handle === 'w' ? 'ew' : handle === 'nw' || handle === 'se' ? 'nwse' : 'nesw'}-resize`,
                                }}
                                onPointerDown={(e) => beginOutlineResize(e, handle)}
                              />
                            ))}
                          </g>
                        );
                      })()}
                    {trackDrag && (
                      <g
                        data-annotation-overlay
                        data-track-drag-preview={!footprintDrag || undefined}
                        data-footprint-drag-preview={footprintDrag || undefined}
                        data-track-drag-blocked={Boolean(trackDragPreview?.error)}
                        data-track-drag-constrained={Boolean(trackDragPreview?.constraint)}
                        data-track-drag-mode={trackDrag.mode}
                        pointerEvents="none"
                      >
                        {(trackDragPreview?.error || trackDragPreview?.constraint) && (
                          <circle
                            cx={trackDrag.current.x}
                            cy={trackDrag.current.y}
                            r={(view.width / size.width) * 6}
                            fill="none"
                            stroke="var(--pcb-route-blocked)"
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </g>
                    )}
                    {!committing &&
                      route?.legs.map((leg) => (
                        <g key={leg.via.id} data-annotation-overlay pointerEvents="none">
                          <polyline
                            data-route-leg={leg.layer}
                            points={pointString(leg.points)}
                            fill="none"
                            stroke={
                              fixedRouteIssue ? 'var(--pcb-route-blocked)' : layerColor(leg.layer)
                            }
                            strokeWidth={width}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity="0.85"
                          />
                          <g data-route-locked-via>
                            <circle
                              cx={leg.via.x}
                              cy={leg.via.y}
                              r={leg.via.diameter / 2}
                              fill={
                                fixedRouteIssue ? 'var(--pcb-route-blocked)' : 'var(--pcb-through)'
                              }
                            />
                            <circle
                              cx={leg.via.x}
                              cy={leg.via.y}
                              r={leg.via.drill / 2}
                              fill="var(--canvas)"
                            />
                          </g>
                        </g>
                      ))}
                    {!committing && route && (
                      <polyline
                        data-annotation-overlay
                        data-route-preview
                        data-route-blocked={Boolean(routingIssue)}
                        points={pointString(previewRoute)}
                        fill="none"
                        stroke={routingIssue ? 'var(--pcb-route-blocked)' : layerColor(route.layer)}
                        strokeWidth={width}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity="0.85"
                        pointerEvents="none"
                      />
                    )}
                    {!committing && route && routingIssue && (!viaTarget || viaPreviewVisible) && (
                      <circle
                        data-route-obstacle
                        data-annotation-overlay
                        cx={(viaTarget ? cursor : routeHead).x}
                        cy={(viaTarget ? cursor : routeHead).y}
                        r={(view.width / size.width) * 6}
                        fill="none"
                        stroke="var(--pcb-route-blocked)"
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                        pointerEvents="none"
                      />
                    )}
                    {!committing && tool === 'route' && !viaTarget && routeAnchor.target && (
                      <rect
                        data-annotation-overlay
                        data-route-snap-target={routeAnchor.target.kind}
                        data-route-snap-id={routeAnchor.target.id}
                        x={routeHead.x - (view.width / size.width) * 3}
                        y={routeHead.y - (view.width / size.width) * 3}
                        width={(view.width / size.width) * 6}
                        height={(view.width / size.width) * 6}
                        fill="none"
                        stroke={
                          routeAnchor.error ? 'var(--pcb-route-blocked)' : 'var(--pcb-selected)'
                        }
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                        pointerEvents="none"
                      />
                    )}
                    {!committing &&
                      outline &&
                      layers[outlineLayer] &&
                      (outlineShape === 'rectangle' ? (
                        <rect
                          data-annotation-overlay
                          data-shape-preview="rectangle"
                          data-outline-layer={outlineLayer}
                          x={Math.min(outline.x, cursor.x)}
                          y={Math.min(outline.y, cursor.y)}
                          width={Math.abs(outline.x - cursor.x)}
                          height={Math.abs(outline.y - cursor.y)}
                          fill="none"
                          stroke={layerColor(outlineLayer)}
                          {...pointerGuideStroke}
                          pointerEvents="none"
                        />
                      ) : (
                        <polyline
                          data-annotation-overlay
                          data-shape-preview="polygon"
                          data-outline-layer={outlineLayer}
                          points={pointString([...outlinePoints, cursor, outlinePoints[0]])}
                          fill="none"
                          stroke={layerColor(outlineLayer)}
                          {...pointerGuideStroke}
                          pointerEvents="none"
                        />
                      ))}
                    {viaPreviewVisible && (
                      <g
                        data-annotation-overlay
                        data-via-preview
                        data-route-via-preview={viaTarget ? viaTarget : undefined}
                        data-route-blocked={Boolean(routingIssue)}
                        pointerEvents="none"
                        opacity="0.65"
                      >
                        <circle
                          cx={cursor.x}
                          cy={cursor.y}
                          r={viaDiameter / 2}
                          fill={routingIssue ? 'var(--pcb-route-blocked)' : 'var(--pcb-through)'}
                        />
                        <circle cx={cursor.x} cy={cursor.y} r={viaDrill / 2} fill="var(--canvas)" />
                      </g>
                    )}
                    {gesture && (
                      <g
                        data-annotation-overlay
                        pointerEvents="none"
                        fill={annotationMode === 'element' ? 'var(--pcb-selected)' : 'none'}
                        fillOpacity={annotationMode === 'element' ? 0.08 : undefined}
                        stroke={
                          annotationMode === 'element'
                            ? 'var(--pcb-selected)'
                            : 'var(--annotation-mark)'
                        }
                        strokeWidth={
                          annotationMode === 'element' ? undefined : (view.width / size.width) * 1.5
                        }
                      >
                        {annotationMode === 'freehand' ? (
                          <polyline points={pointString(gesture.points)} />
                        ) : (
                          <rect
                            data-selection-box={
                              annotationMode === 'element'
                                ? gesture.end.x < gesture.start.x
                                  ? 'crossing'
                                  : 'window'
                                : undefined
                            }
                            x={Math.min(gesture.start.x, gesture.end.x)}
                            y={Math.min(gesture.start.y, gesture.end.y)}
                            width={Math.abs(gesture.start.x - gesture.end.x)}
                            height={Math.abs(gesture.start.y - gesture.end.y)}
                            {...(annotationMode === 'element' && pointerGuideStroke)}
                          />
                        )}
                      </g>
                    )}
                    <RuleCheckMarker
                      location={showRuleMarker ? ruleFocus?.location : undefined}
                      radius={(view.width / size.width) * 8}
                    />
                    {marquee && (
                      <rect
                        data-annotation-overlay
                        data-selection-box={marquee.end.x < marquee.start.x ? 'crossing' : 'window'}
                        x={Math.min(marquee.start.x, marquee.end.x)}
                        y={Math.min(marquee.start.y, marquee.end.y)}
                        width={Math.abs(marquee.end.x - marquee.start.x)}
                        height={Math.abs(marquee.end.y - marquee.start.y)}
                        fill="var(--pcb-selected)"
                        fillOpacity="0.08"
                        stroke="var(--pcb-selected)"
                        {...pointerGuideStroke}
                        pointerEvents="none"
                      />
                    )}
                  </>
                )}
              </LayoutCameraScaleRender>
              <rect
                data-layout-interaction-surface
                data-annotation-overlay
                x={frame.x}
                y={frame.y}
                width={frame.width}
                height={frame.width / ratio}
                fill="transparent"
              />
            </svg>
            {analysisReadout}
            {showPowerIntegrity &&
              !toolSettings &&
              tool !== 'annotate' &&
              powerIntegrityField.legend}
            <LayoutCameraRender camera={camera}>
              {(view) => (
                <CanvasAnnotations
                  ref={controller}
                  svg={svg}
                  doc={schematic}
                  board={pcb}
                  active={active && !annotationDisabled && tool === 'annotate'}
                  sessionId={annotationSessionId}
                  annotations={annotations}
                  onChange={onAnnotationsChange}
                  onAdd={onAnnotationAdd}
                  onSelection={setAnnotationIds}
                  selectionIds={annotationIds}
                  selectableIds={annotationSelectableIds}
                  view={view}
                  ratio={1 / ratio}
                  mode={annotationMode}
                  onMode={setAnnotationMode}
                  onExit={() => activate('select')}
                />
              )}
            </LayoutCameraRender>
            {tool === 'measure' && <MeasurementReadout measurement={measurement} />}
            {tool === 'teardrops' && (
              <LayoutTeardropSettings
                id={toolSettingsId}
                board={pcb}
                rules={fillRules}
                netId={teardropNet}
                onNetChange={chooseCopperNet}
                sourcePending={annotationDisabled}
                active={active && visible}
                syncBlocked={Boolean(syncStatus?.pending || syncStatus?.error)}
                getRevision={getRevision}
                onCommit={async (board) => {
                  const ok = await commit(board);
                  if (ok) {
                    setLayers((current) => ({ ...current, copper: true }));
                    setSelection((items) =>
                      items.filter(
                        (item) => item.kind !== 'zone' || board.zones.some((z) => z.id === item.id),
                      ),
                    );
                  }
                  return ok;
                }}
                pending={committing}
                onClose={() => activate('select')}
              />
            )}
            {toolSettings && tool !== 'teardrops' && (
              <LayoutToolSheet
                id={toolSettingsId}
                tool={tool}
                label={
                  tool === 'route'
                    ? 'Routing settings'
                    : drawing
                      ? 'Region settings'
                      : 'Via settings'
                }
                active={active && visible}
                onClose={() => activate('select')}
              >
                {drawing && (
                  <>
                    <label className="layout-field">
                      <span>Net</span>
                      <Select
                        label="Region net"
                        active={active && visible}
                        disabled={!copperLayers.includes(outlineLayer as CopperLayer)}
                        onClosedEscape={active ? () => activate('select') : undefined}
                        value={regionNetId}
                        options={[{ value: '', label: 'Unassigned' }, ...netOptions]}
                        onChange={(value) => {
                          if (value === regionNetId) return;
                          setOutline(null);
                          setError('');
                          setRegionNet(value);
                        }}
                      />
                    </label>
                    <label className="layout-field">
                      <span>Layer</span>
                      <Select
                        label="Region layer"
                        active={active && visible}
                        onClosedEscape={active ? () => activate('select') : undefined}
                        value={outlineLayer}
                        options={displayLayers.map((value) => ({ value, label: value }))}
                        onChange={(value) => {
                          changePriorityLayer(value as BoardLayer);
                          setLayers((current) => ({ ...current, [value]: true }));
                        }}
                      />
                    </label>
                  </>
                )}
                {tool === 'via' && !trackDrag && (
                  <label className="layout-field">
                    <span>Net</span>
                    <Select
                      label="Via placement net"
                      onClosedEscape={active ? () => activate('select') : undefined}
                      value={validNet}
                      options={netOptions}
                      placeholder="Choose a net"
                      onChange={(v) => {
                        setRoute(null);
                        setViaTarget(null);
                        setError('');
                        setNet(v);
                      }}
                    />
                  </label>
                )}
                {tool === 'route' ? (
                  <>
                    <NumberField
                      label="Track width (mm)"
                      value={width}
                      min={0.05}
                      max={20}
                      onCommit={setWidth}
                      onCancel={focusCanvas}
                    />
                    <NumberField
                      label="Diameter (mm)"
                      accessibleLabel="Via diameter (mm)"
                      value={viaDiameter}
                      min={Math.max(0.2, viaDrill + 0.01)}
                      max={20}
                      onCommit={setViaDiameter}
                      onCancel={focusCanvas}
                    />
                    <NumberField
                      label="Drill (mm)"
                      accessibleLabel="Via drill (mm)"
                      value={viaDrill}
                      min={0.1}
                      max={viaDiameter - 0.01}
                      onCommit={setViaDrill}
                      onCancel={focusCanvas}
                    />
                  </>
                ) : tool === 'via' ? (
                  <div className="layout-two-fields">
                    <NumberField
                      label="Diameter (mm)"
                      value={viaDiameter}
                      min={Math.max(0.2, viaDrill + 0.01)}
                      max={20}
                      onCommit={setViaDiameter}
                      onCancel={focusCanvas}
                    />
                    <NumberField
                      label="Drill (mm)"
                      value={viaDrill}
                      min={0.1}
                      max={viaDiameter - 0.01}
                      onCommit={setViaDrill}
                      onCancel={focusCanvas}
                    />
                  </div>
                ) : null}
              </LayoutToolSheet>
            )}
            {notice && <OperationNotice {...notice} composing={analysisComposing} />}
            {showScaleBar && (
              <LayoutCameraScaleRender camera={camera}>
                {(view) => (
                  <div className="layout-scale-frame">
                    <CanvasPlanarScale unitsPerPixel={view.width / size.width} label="Layout scale" />
                  </div>
                )}
              </LayoutCameraScaleRender>
            )}
            {selectionChoice && selectionChoice.basis === pcb && contextIdle && visible && (
              <CanvasContextMenu
                target={svg}
                active={active}
                identity={contextIdentity}
                label="Choose layout object"
                initialPosition={selectionChoice.position}
                onDismiss={() => setSelectionChoice(null)}
                onError={setError}
                actions={selectionChoice.candidates.map((candidate) =>
                  selectionChoiceAction(candidate, selectionChoice.mode),
                )}
              />
            )}
            {copperChoice &&
              copperChoice.basis === pcb &&
              copperChoice.mode === pickMode &&
              visible && (
                <CanvasContextMenu
                  target={svg}
                  active={active}
                  identity={contextIdentity}
                  label={copperChoice.mode === 'net' ? 'Choose PCB net' : 'Choose terminal'}
                  initialPosition={copperChoice.position}
                  onDismiss={() => setCopperChoice(null)}
                  onError={setError}
                  actions={
                    copperChoice.mode === 'net'
                      ? copperChoice.ids.map((id) => ({
                          id,
                          group: 'candidate',
                          label: netNames.get(id) ?? id,
                          icon: CircuitBoard,
                          run: () => chooseCopperNet(id),
                        }))
                      : copperChoice.terminals.map((terminal) => ({
                          id: terminal.id,
                          group: 'candidate',
                          label: terminal.label,
                          icon: terminal.kind === 'pad' ? Square : ThroughViaIcon,
                          run: () => chooseAnalysisTerminal(terminal),
                        }))
                  }
                />
              )}
            <CanvasContextMenu
              target={svg}
              active={active && !selectionChoice && !pickMode && !pickingRuleTarget}
              identity={contextIdentity}
              onError={setError}
              onOpen={(_target, position) => {
                if (!contextIdle || !position) {
                  setContextMenuOnBlank(contextIdle && !selection.length && !inspectedPad);
                  return;
                }
                const at = { clientX: position.x, clientY: position.y };
                let choices: SelectionCandidate[] | undefined;
                let candidate = pointCandidate(
                  at,
                  selectionCandidates(at, { excludeOutlineInteriors: true }),
                  false,
                  (items) => {
                    choices = items;
                  },
                );
                setContextMenuOnBlank(!candidate && !choices);
                if (contextEditingBlocked) return;
                if (choices) {
                  candidate = choices.find((item) =>
                    item.selection
                      ? selection.some((selected) => selected.id === item.selection!.id)
                      : item.padId === inspectedPadId,
                  );
                  if (!candidate) {
                    setSelectionChoice({
                      candidates: choices,
                      basis: pcb,
                      mode: 'replace',
                      position,
                    });
                    return;
                  }
                }
                if (!candidate) return;
                if (
                  candidate.selection
                    ? !selection.some(
                        (item) =>
                          item.kind === candidate.selection!.kind &&
                          item.id === candidate.selection!.id,
                      )
                    : candidate.padId !== inspectedPadId
                )
                  selectCandidate(candidate, 'replace');
              }}
              actions={[
                ...contextObjectActions,
                ...(contextIdle && !selection.length && !inspectedPad
                  ? ([
                      {
                        id: 'fit-board',
                        group: 'view',
                        label: 'Fit board',
                        icon: Maximize,
                        run: () => fit('board'),
                      },
                      {
                        id: 'fit-all',
                        group: 'view',
                        label: 'Fit all objects',
                        icon: Maximize,
                        run: () => fit('all'),
                      },
                      {
                        id: 'actual-size',
                        group: 'view',
                        label: 'Actual size',
                        icon: Maximize,
                        run: () => zoom(size.width / (view.width * pixelsPerMM)),
                      },
                      {
                        id: 'zoom-in',
                        group: 'view',
                        label: 'Zoom in',
                        icon: Plus,
                        run: () => zoom(1 / 1.2),
                      },
                      {
                        id: 'zoom-out',
                        group: 'view',
                        label: 'Zoom out',
                        icon: Minus,
                        run: () => zoom(1.2),
                      },
                      {
                        id: 'export',
                        group: 'export',
                        label: 'Export image',
                        icon: ImageDown,
                        disabled: exporting,
                        run: exportImage,
                      },
                      ...contextFillAll,
                      {
                        id: 'select-all',
                        group: 'selection',
                        label: 'Select all',
                        icon: Scan,
                        disabled: tool !== 'select' || analysisProbing,
                        run: selectAll,
                      },
                    ] satisfies CanvasMenuAction[])
                  : []),
                ...(!contextIdle
                  ? ([
                      {
                        id: 'cancel',
                        group: 'tool',
                        label: 'Cancel tool',
                        icon: X,
                        run: () => {
                          activate('select');
                        },
                      },
                    ] satisfies CanvasMenuAction[])
                  : []),
              ]}
            />
          </div>
          {rulePanel}
          <EditorStatusBar
            className="layout-status"
            active={active && visible}
            ruleStatus={ruleStatus}
            modeActions={visible && canvasModes && modeToolGroup}
            center={suggestion ? <span role="status">Tab to apply placement</span> : undefined}
            centerCoordinates
            mode={
              analysisProbing
                ? 'Analysis probe'
                : trackDrag
                  ? trackDrag.mode === 'corner'
                    ? 'Dragging track corner'
                    : footprintDrag
                      ? 'Dragging footprints with tracks'
                      : 'Dragging connected tracks'
                  : drag
                    ? 'Moving selection'
                    : marquee
                      ? 'Selecting'
                      : tool === 'route'
                        ? route
                          ? 'Routing'
                          : 'Route tracks'
                        : drawing
                          ? outline
                            ? outlineShape === 'rectangle'
                              ? 'Choose opposite corner'
                              : 'Choose next corner'
                            : 'Choose first corner'
                          : tool === 'place'
                            ? 'Place footprint'
                            : tool === 'via'
                              ? 'Place through via'
                              : tool === 'annotate'
                                ? 'Annotation mode'
                                : tool === 'measure'
                                  ? 'Measure distance'
                                  : tool === 'teardrops'
                                    ? `Teardrops · ${teardropNet ? (netNames.get(teardropNet) ?? teardropNet) : 'All nets'}`
                                    : tool === 'hand'
                                      ? 'Pan'
                                      : 'Interaction mode'
            }
            coordinates={<CanvasCoordinates coordinates={coordinates} />}
            actions={gridControl}
            status={
              (positioning ? 'Placing footprint · Esc to cancel' : '') ||
              (committing ? 'Calculating copper · Esc to cancel' : '') ||
              outlineResizePreview?.error ||
              trackDragPreview?.error ||
              fillPreview.error ||
              backgroundFill.error ||
              (trackDragPreview?.constraint ? 'Stopped at obstacle' : '') ||
              imageStatus ||
              routingIssue ||
              (acceptedFillPreview.changed && backgroundFill.completed?.candidate !== placed
                ? 'Updating copper'
                : '') ||
              draftStatus
            }
          />
        </div>
        <InspectorResize
          target={sidebarDock}
          size={sidebarSize}
          onResize={setSidebarSize}
          label="layout sidebar"
          axes={['width']}
          gutter
          hidden={!sidebarVisible}
          minWidth={280}
          bounds={() => editorDockResizeBounds(sidebarDock.current?.parentElement)}
        />
        <aside
          ref={sidebarDock}
          className="layout-sidebar editor-sidebar-sections"
          aria-label="Layout sidebar"
          data-analysis-open={analysisPanelVisible || undefined}
          hidden={!sidebarVisible}
        >
          <div className="layout-analysis-dock editor-sidebar-plugin" hidden={!analysisPanelMode}>
            {analysisPanel}
          </div>
          <EditorDisplayDrawer
            label="Properties"
            className="editor-properties-drawer"
            open={propertiesExpanded}
            onOpenChange={(open) => setSidebarSectionOpen('properties', open)}
          >
            {inspectorMounted && (
              <RetainedLayoutProperties visible={propertiesActive} shown={propertiesShown}>
                {() => (
                  <aside
                    ref={propertiesPanel}
                    className={
                      'layout-inspector' +
                      (selectedFootprint && !inspectedPad ? ' layout-part-inspector' : '')
                    }
                    aria-label="Layout properties"
                    hidden={!propertiesActive}
                    inert={!propertiesActive}
                  >
                    <div className="layout-inspector-content" key={propertiesSubject}>
                      <LayoutProperties
                        actions={propertiesActions}
                        board={pcb}
                        schematic={schematic}
                        active={propertiesActive && !fillBusy}
                        resetKey={propertiesShown}
                        footprint={selectedFootprint}
                        track={selectedTrack}
                        via={selectedVia}
                        graphic={selectedGraphic}
                        graphicOwner={graphicSelection?.owner}
                        graphicDisplayText={
                          selectedGraphic && footprintTextValues.get(selectedGraphic.id)
                        }
                        zone={selectedZone}
                        pad={inspectedPad}
                        padOwner={inspectedFootprint}
                        rectangle={selectedRectangle}
                        selectionCount={selection.length}
                        lockTargets={
                          inspectedPad ? [{ kind: 'pad', id: inspectedPad.id }] : selection
                        }
                        onLock={(locked) => {
                          try {
                            commit(
                              setPCBLocked(
                                pcb,
                                inspectedPad ? [{ kind: 'pad', id: inspectedPad.id }] : selection,
                                locked,
                              ),
                            );
                          } catch (error) {
                            setError((error as Error).message);
                          }
                        }}
                        showEmptyState={tool === 'select' || tool === 'hand'}
                        snap={snap}
                        onCommit={commit}
                        onFootprint={
                          isOwnedPCB(pcb) && isOwnedProjectNode(schematic)
                            ? editFootprint
                            : updateFootprint
                        }
                        fileId={fileId}
                        projectSource={projectSource}
                        getRevision={getRevision}
                        onPickRuleTarget={canPickRuleTarget ? onPickRuleTarget : undefined}
                        onSavePartProperties={onSavePartProperties}
                        onEditFootprintText={onEditFootprintText}
                        onRequestSave={onRequestSave}
                        capabilityHost={capabilityHost}
                        onTrack={updateTrack}
                        onZone={updateZone}
                        onRectangle={updateRectangle}
                        onError={setError}
                        onInspectFootprint={(id) => {
                          setInspectedPadId('');
                          setSelection([{ kind: 'footprint', id }]);
                        }}
                      />
                    </div>
                  </aside>
                )}
              </RetainedLayoutProperties>
            )}
            {!propertiesShown && (
              <PropertiesEmptyState icon={CircuitBoard}>
                {tool === 'annotate' ? propertyHints.annotate : propertyHints.layout}
              </PropertiesEmptyState>
            )}
          </EditorDisplayDrawer>
          {appearancePanelContent}
        </aside>
      </div>

      {filletTarget && active && visible && (
        <LayoutRegionFilletDialog
          board={pcb}
          target={filletTarget}
          getRevision={getRevision}
          onCommit={commit}
          pending={committing}
          onClose={() => {
            cancelBoardCommit();
            setFilletTarget(null);
            focusCanvas();
          }}
        />
      )}
      {choosing && active && (
        <LibraryChooser
          key={partId}
          capabilityHost={capabilityHost}
          kind="footprints"
          targetCount={componentPinCount(
            schematic,
            unplaced.find((part) => part.id === partId),
          )}
          title="Place footprint"
          label="Footprint placement"
          actionLabel="Place"
          canChoose={unplaced.some((part) => part.id === partId)}
          header={
            <div className="layout-placement-target">
              {unplaced.length ? (
                <label className="layout-field">
                  <span>Component</span>
                  <Select
                    label="Schematic component"
                    value={partId}
                    options={unplaced.map((part) => ({
                      value: part.id,
                      label: `${part.ref} · ${part.value}`,
                    }))}
                    onChange={setPartId}
                  />
                </label>
              ) : (
                <p className="layout-placement-empty">No unplaced components in the schematic.</p>
              )}
            </div>
          }
          initialSearch={
            (placement?.symbolId === partId ? placement.libraryId : undefined) ??
            schematic.parts.find((p) => p.id === partId)?.fields?.Footprint ??
            ''
          }
          onClose={() => {
            setChoosing(false);
            if (!placement) activate('select');
          }}
          onChoose={(detail) => {
            if ('footprint' in detail && 'pads' in detail)
              chooseFootprint(detail as FootprintDetail);
          }}
        />
      )}
    </div>
  );
}

// Deactivation first cancels gestures. Hidden presentation then retains its
// inputs until reveal, which receives the latest complete project and callbacks.
const MemoLayoutEditor = memo(
  LayoutEditor,
  (previous, next) => previous.visible === false && next.visible === false,
);

export default MemoLayoutEditor;
