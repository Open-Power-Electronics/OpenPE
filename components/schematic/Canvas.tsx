'use client';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isOwnedCircuit } from '@/lib/project/immutable';
import { boundsRect, pointBounds } from '@/lib/point-bounds';
import { flushLayoutCamera } from '@/lib/layout-camera-presentation';
import { schematicViewportBounds, useSchematicViewport } from '../drawing/useSchematicViewport';
import type { RuleCheckFocus } from '@/lib/design-rule-checks';
import RuleCheckMarker from '../rules/RuleCheckMarker';
import CanvasContextMenu, { type CanvasMenuAction } from '../CanvasContextMenu';
import CanvasPlanarScale from '../CanvasPlanarScale';
import {
  FilePlus2,
  FlipHorizontal2,
  FlipVertical2,
  ImageDown,
  Maximize,
  Minus,
  Plus,
  Move,
  RotateCw,
  Scan,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import CanvasAnnotations, {
  type AnnotationMode,
  type CanvasAnnotationsHandle,
} from '../CanvasAnnotations';
import type { AgentAnnotation } from '@/lib/agent/annotations';
import type { ProbeTarget } from '@/plugins/spice-simulation/domain/spice';
import { annotationSelectionBounds } from '../drawing/annotation-screenshot';
import {
  type Circuit,
  type Kind,
  type Point,
  createPart,
  catalog,
  libraries,
  pinPositions,
  snap,
  circuitFingerprint,
} from '@/lib/circuit';
import SymbolGraphic from './SymbolGraphic';
import SchematicDrawing, { SchematicMarkerPreview } from './SchematicDrawing';
import { DrawingGrid, DrawingSurface, drawingResizeAnchor, useDrawingSurface } from '../drawing/DrawingPlane';
import useCanvasBrightness from '../useCanvasBrightness';
import { pointerGuideStroke } from '../pointer-guide-stroke';
import type { SchematicDisplayLayers } from '@/lib/schematic/layers';
import { prepareSchematicSection } from '@/lib/schematic/section';
import { resizeDrawingView, type CanvasBounds } from '@/lib/drawing-viewport';
import {
  fieldDragLinks,
  visibleSchematicIds,
  visibleSchematicWireTargetIds,
  visibleJunctions,
} from '@/lib/schematic/view';
import { schematicTexts, schematicPolylines, schematicNoteBoxCorners } from '@/lib/schematic/text';
import { schematicImageCorners } from '@/lib/schematic/image';
import { type SExpr } from '@/lib/kicad/sexpr';
import { createLibraryPart, symbolAnnotation } from '@/lib/library/catalog';
import { commitWireRoute, onWire, samePoint } from '@/lib/schematic/wiring';
import {
  fieldId,
  selectedField,
  objectPosition,
  moveSelection,
  transformSelection,
  simplifyWires,
  saveLabel,
  placeNoConnect,
} from '@/lib/schematic/edit';
import { SchematicConnectionConflict } from '@/lib/schematic/connectivity';
import { hasOpenOverlay } from '../Dialog';
import {
  defaultLeftButtonDrag,
  pointerDragsObject,
  type LeftButtonDrag,
} from '@/lib/selection-drag';
import {
  applySelection,
  schematicIdsInRectangle,
  selectionMode,
  type SchematicSelectionBounds,
  type SelectionMode,
} from '@/lib/schematic/selection';
import { captureSchematicPNG, saveDrawingPNG } from '@/lib/drawing-export';
import type { CapabilityHost } from '@/api/capabilities';
import { useDrawingImageExport } from '../useDrawingImageExport';
import {
  previewSchematicMove,
  previewSchematicSheetDrag,
  type SchematicMoveOperation,
} from '@/lib/schematic/move';
import {
  createSchematicWireDraft,
  extendSchematicWireDraft,
  toggleSchematicWirePosture,
  backtrackSchematicWireDraft,
  previewSchematicWireDraft,
  type SchematicWireDraft,
} from '@/lib/schematic/wire-draft';
import {
  createSchematicPinPlacementResolver,
  createSchematicWireTargetResolver,
  visibleSchematicPins,
} from '@/lib/schematic/wire-target';
import {
  defaultSchematicSelectionFilters,
  selectableSchematicIds,
  selectableSchematicOutlineIds,
  type SchematicSelectionFilters,
} from '@/lib/schematic/selection-filters';
import { isCommandModifier } from '@/lib/command-modifier';
import usePanelFindCanvas, { panelFindCanvasView } from '../usePanelFindCanvas';
import { highlightedDrawingView } from '../drawing/highlight-view';
import { useTagColors } from '../tags/TagVisualization';
import { useSchematicHighlight } from './SchematicVisualization';
import type { ComponentRuleTargetPicker } from '../parts/component-rule-target';
import {
  maxSchematicPages,
  schematicSheetBlocks,
  schematicSheetCorners,
  schematicSheetPorts,
  type SheetBlock,
  type SheetPin,
  type SheetPage,
} from '@/lib/schematic/hierarchy';
import {
  createSchematicSheetResizePreview,
  moveSchematicSheetPin,
  schematicSheetPinPose,
  type SchematicSheetResizeHandle,
} from '@/lib/schematic/sheet-resize';
import { SchematicPageDrawing } from './SchematicThumbnail';
import { schematicSheetDimensions } from '@/lib/kicad/project';
import { SchematicSheetCaptions, SchematicSheetPinHits, SchematicSheetPinMarks } from './SchematicSheetDrawing';
import SchematicSheetResizeHandles from './SchematicSheetResizeHandles';

export type SchematicMoveRequest = { id: number; schematicId: string; connected: boolean };
export type SchematicNavigationRequest = {
  id: number;
  basis: Circuit;
  tool: Tool;
  partId?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  cancelPending?: boolean;
};
type SheetPinTarget = { block: SheetBlock; pin: SheetPin };
type Pickup = {
  basis: Circuit;
  ids: string[];
  anchor: Point;
  target: Point;
  operations: SchematicMoveOperation[];
  connected: boolean;
  axis: 'x' | 'y' | null;
  sheetPin?: SheetPinTarget;
  preview: Circuit;
  appliedTarget?: Point;
  blocked?: boolean;
};
type PointerDrag = {
  basis: Circuit;
  id: string;
  origin: Point;
  start: Point;
  current: Point;
  ids: string[];
  screen: Point;
  moved: boolean;
  connected: boolean;
  pinOffsets: Point[];
  axis: 'x' | 'y' | null;
  preview: Circuit | null;
  appliedTarget?: Point;
  blocked?: boolean;
  error: string | null;
};
type SheetGeometryEdit =
  | { kind: 'resize'; handle: SchematicSheetResizeHandle }
  | { kind: 'pin'; pin: SheetPin };
type SheetGeometryGesture = {
  basis: Circuit;
  revision: number | undefined;
  block: SheetBlock;
  edit:
    | { kind: 'resize'; resize: ReturnType<typeof createSchematicSheetResizePreview> }
    | { kind: 'pin'; pin: SheetPin };
  tool: Tool;
  start: Point;
  unitsPerPixel: number;
  target: string;
  preview: Circuit | null;
  error?: string;
};
export type Tool =
  | 'select'
  | 'hand'
  | 'annotate'
  | 'wire'
  | 'place'
  | 'place-sheet'
  | 'label'
  | 'global-label'
  | 'no-connect'
  | 'drag';
export type CanvasViewport = {
  view: { x: number; y: number; width: number };
  ratio: number;
  canvasWidth: number;
  zoomBaseWidth: number;
};
type Props = {
  capabilityHost?: CapabilityHost;
  ruleFocus?: RuleCheckFocus | null;
  ruleTargetPicker?: ComponentRuleTargetPicker;
  showRuleMarker?: boolean;
  onViewportChange?: (viewport: CanvasViewport) => void;
  initialViewport?: CanvasViewport;
  onOpenSheet?: (blockId: string) => void;
  onCreateSubsheet?: (ids: string[]) => void;
  onPlaceSheet?: (position: Point) => boolean;
  agentActions?: CanvasMenuAction[];
  organizationMotion?: { from: Circuit; to: Circuit };
  active?: boolean;
  visible?: boolean;
  editingBlocked?: boolean;
  moveRequest?: SchematicMoveRequest | null;
  onMoveRequestHandled?: (id: number) => void;
  onMoveStateChange?: (mode: 'move' | 'drag' | null) => void;
  navigationRequest?: SchematicNavigationRequest | null;
  onNavigationRequestHandled?: (id: number) => void;
  doc: Circuit;
  pages?: readonly SheetPage[];
  showSubsheetPreviews?: boolean;
  reservedReferences?: readonly string[];
  selection: string[];
  onSelection: (ids: string[]) => void;
  onSelect: (id: string | null) => void;
  tool: Tool;
  probing?: boolean;
  onProbe?: (target: ProbeTarget) => void;
  kind: Kind;
  placement?: { symbol: SExpr; unit: number };
  onProperties?: (id: string) => void;
  getComponentActions?: (id: string) => CanvasMenuAction[];
  onDelete?: (ids: string[]) => void;
  annotations: AgentAnnotation[];
  annotationSessionId: string;
  onAnnotationsChange: (annotations: AgentAnnotation[]) => void;
  onAnnotationAdd?: () => void;
  onCommit: (d: Circuit) => boolean;
  onCommitMotion?: (pose: Circuit, settled: () => void) => void;
  getRevision?: () => number;
  onPlacePart?: (d: Circuit, id: string) => boolean;
  setTool: (t: Tool) => void;
  fitKey: number;
  onPosition: (p: Point) => void;
  grid: boolean;
  gridSpacing: number;
  layers: SchematicDisplayLayers;
  selectionFilters?: SchematicSelectionFilters;
  leftButtonDrag?: LeftButtonDrag;
  onError?: (message: string) => void;
};
function sheetBlockAt(node: Element) {
  const sheet = node.closest<SVGElement>('[data-schematic-sheet-block], [data-schematic-sheet-caption-owner]');
  return sheet?.dataset.schematicSheetBlock ?? sheet?.dataset.schematicSheetCaptionOwner;
}

const emptySheetSize = schematicSheetDimensions('Subsheet', []);

export default function Canvas({
  capabilityHost,
  ruleFocus,
  ruleTargetPicker,
  showRuleMarker = true,
  onViewportChange,
  initialViewport,
  onOpenSheet,
  onCreateSubsheet,
  onPlaceSheet,
  agentActions,
  organizationMotion,
  active = true,
  visible = active,
  editingBlocked = false,
  moveRequest,
  onMoveRequestHandled,
  onMoveStateChange,
  navigationRequest,
  onNavigationRequestHandled,
  doc,
  pages,
  showSubsheetPreviews = true,
  reservedReferences,
  selection,
  onSelection,
  onSelect,
  tool,
  probing = false,
  onProbe,
  kind,
  placement,
  onProperties,
  getComponentActions,
  onDelete,
  annotations,
  annotationSessionId,
  onAnnotationsChange,
  onAnnotationAdd,
  onCommit,
  onCommitMotion,
  getRevision,
  onPlacePart,
  setTool,
  fitKey,
  onPosition,
  grid,
  gridSpacing,
  layers,
  selectionFilters = defaultSchematicSelectionFilters,
  leftButtonDrag = defaultLeftButtonDrag,
  onError,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drawingSurface = useDrawingSurface(svg, visible);
  const highlight = useSchematicHighlight();
  const taggedSymbols = useTagColors();
  const [organizing, setOrganizing] = useState(false);
  const animatedOrganization = useRef<typeof organizationMotion>(undefined);
  useLayoutEffect(() => {
    const surface = svg.current;
    if (!surface || organizationMotion?.to !== doc || animatedOrganization.current === organizationMotion)
      return;
    animatedOrganization.current = organizationMotion;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const previous = organizationMotion.from;
    const positions = new Map(
      [...previous.parts, ...schematicSheetBlocks(previous)].map((item) => [item.id, item]),
    );
    const timing = { duration: 280, easing: 'cubic-bezier(.2,.7,.25,1)' };
    const animations: Animation[] = [];
    for (const { id, x, y } of [...doc.parts, ...schematicSheetBlocks(doc)]) {
      const start = positions.get(id);
      if (!start || (start.x === x && start.y === y)) continue;
      const selector = `[data-selection-id="${CSS.escape(id)}"]:not([data-schematic-sheet-preview] *)`;
      for (const element of surface.querySelectorAll(selector))
        animations.push(element.animate(
          [{ translate: `${start.x - x}px ${start.y - y}px` }, { translate: '0px 0px' }],
          timing,
        ));
    }
    const oldWires = new Map(previous.wires.map((wire) => [wire.id, wire]));
    const changedWires = doc.wires.filter(({ id, a, b }) => {
      const old = oldWires.get(id);
      return !old || !samePoint(a, old.a) || !samePoint(b, old.b);
    });
    for (const { id } of changedWires.slice(0, 128)) {
      const element = surface.querySelector(`[data-selection-id="${CSS.escape(id)}"]:not([data-schematic-sheet-preview] *)`);
      if (element) {
        const opacity = Number(getComputedStyle(element).opacity);
        animations.push(element.animate([{ opacity: opacity * 0.35 }, { opacity }], timing));
      }
    }
    if (!animations.length) return;
    setOrganizing(true);
    let cancelled = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setOrganizing(false);
    });
    return () => {
      cancelled = true;
      animations.forEach((animation) => animation.cancel());
      setOrganizing(false);
    };
  }, [doc, organizationMotion]);
  const surface = useRef<HTMLDivElement>(null);
  const darkCanvas = useCanvasBrightness(surface);
  const [exporting, setExporting] = useState(false);
  const [contextMenuOnBlank, setContextMenuOnBlank] = useState(false);
  const annotationController = useRef<CanvasAnnotationsHandle>(null);
  const [annotationMode, setAnnotationMode] = useState<AnnotationMode>('element');
  const [probeHover, setProbeHover] = useState<ProbeTarget | null>(null);
  const canProbe = !ruleTargetPicker && probing && (tool === 'select' || tool === 'annotate');
  const ruleTargetPress = useRef<{
    picker: ComponentRuleTargetPicker;
    circuit: Circuit;
    pointerId: number;
    position: Point;
    partId?: string;
  } | null>(null);
  const probeClick = useRef<{
    pointerId: number;
    x: number;
    y: number;
    target: ProbeTarget;
  } | null>(null);
  const [annotationGesture, setAnnotationGesture] = useState<{
    start: Point;
    end: Point;
    id?: string;
    points: Point[];
  } | null>(null);
  const canvasId = useId();
  const gridId = `${canvasId}-grid`;
  const [view, setView] = useState(initialViewport?.view ?? { x: 0, y: 14, width: 185 });
  const [ratio, setRatio] = useState(initialViewport?.ratio ?? 0.75);
  // The first ResizeObserver pass runs before paint. Mount a new drawing
  // at its real scale once, avoiding a full SVG layout at the default size.
  const [measured, setMeasured] = useState(!visible || !!initialViewport);
  const [canvasWidth, setCanvasWidth] = useState(initialViewport?.canvasWidth ?? 800);
  const [zoomBaseWidth, setZoomBaseWidth] = useState(initialViewport?.zoomBaseWidth ?? 800);
  const sheetBlocks = useMemo(() => schematicSheetBlocks(doc), [doc]);
  const sheetPorts = useMemo(() => schematicSheetPorts(doc), [doc]);
  const sheetPortIds = useMemo(() => new Set(sheetPorts.map(({ id }) => id)), [sheetPorts]);
  useEffect(() => {
    onViewportChange?.({ view, ratio, canvasWidth, zoomBaseWidth });
  }, [view, ratio, canvasWidth, zoomBaseWidth, onViewportChange]);
  const zoomScale = canvasWidth / zoomBaseWidth;
  const hitPadding = Math.min(0.5, (view.width / canvasWidth) * 3);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [wireDraft, setWireDraftState] = useState<SchematicWireDraft | null>(null);
  const wireDraftRef = useRef<SchematicWireDraft | null>(null);
  const wireDraftRedo = useRef<SchematicWireDraft[]>([]);
  const [vertical, setVertical] = useState(false);
  function updateWireDraft(next: SchematicWireDraft | null, preserveRedo = false) {
    if (!preserveRedo) wireDraftRedo.current = [];
    wireDraftRef.current = next;
    setWireDraftState(next);
  }
  const wirePreview = useMemo(() => {
    if (!wireDraft) return [];
    try {
      return previewSchematicWireDraft(wireDraft, cursor);
    } catch {
      return [...wireDraft.points];
    }
  }, [wireDraft, cursor]);
  const [placementRotation, setPlacementRotation] = useState(0);
  const placementLibId = catalog.find((entry) => entry.kind === kind)!.libId;
  const placementLibrary =
    placement?.symbol ?? doc.libraries[placementLibId] ?? libraries[placementLibId];
  const pendingWire = useRef<Point | null>(null);
  const pointerPosition = useRef<{ clientX: number; clientY: number } | null>(null);
  const pointerInside = useRef(false);
  const pickupRef = useRef<Pickup | null>(null);
  const pickupRejected = useRef<string | null>(null);
  const gestureGeneration = useRef(0);
  const [pickup, setPickup] = useState<Pickup | null>(null);
  const pickupMode = pickup ? (pickup.connected ? 'drag' : 'move') : null;
  useEffect(() => {
    onMoveStateChange?.(pickupMode);
    return () => onMoveStateChange?.(null);
  }, [pickupMode, onMoveStateChange]);
  const [drag, setDrag] = useState<PointerDrag | null>(null);
  const dragRef = useRef<PointerDrag | null>(null);
  function storeDrag(next: PointerDrag | null) {
    dragRef.current = next;
    setDrag(next);
  }
  const [sheetGesture, setSheetGesture] = useState<SheetGeometryGesture | null>(null);
  const sheetGestureRef = useRef<SheetGeometryGesture | null>(null);
  function storeSheetGesture(next: SheetGeometryGesture | null) {
    sheetGestureRef.current = next;
    setSheetGesture(next);
  }
  const [box, setBox] = useState<{
    start: Point;
    end: Point;
    screen: Point;
    previous: string[];
    mode: SelectionMode;
    clickId?: string;
  } | null>(null);
  const visibleIds = useMemo(
    () => visibleSchematicIds(doc, layers),
    [doc, layers],
  );
  const wireTargetIds = useMemo(
    () => visibleSchematicWireTargetIds(doc, layers),
    [
      doc.parts,
      doc.libraries,
      doc.wires,
      doc.labels,
      doc.junctions,
      doc.original,
      layers.symbols,
      layers.wires,
      layers.labels,
      layers.hiddenConnections,
    ],
  );
  const resolveWireTarget = useMemo(
    () => createSchematicWireTargetResolver(doc, wireTargetIds),
    [doc.parts, doc.libraries, doc.wires, doc.labels, doc.junctions, wireTargetIds],
  );
  const componentPinTargets = useMemo(
    () =>
      layers.symbols
        ? doc.parts
            .filter((part) => wireTargetIds.has(part.id))
            .flatMap((part) =>
              visibleSchematicPins(part, doc.libraries[part.libId]).map((pin) => ({
                id: part.id,
                point: pin.point,
              })),
            )
        : [],
    [doc.parts, doc.libraries, layers.symbols, wireTargetIds],
  );
  const pinTargets = useMemo(
    () => [
      ...componentPinTargets,
      ...[...sheetBlocks.flatMap((block) => block.pins), ...sheetPorts]
        .filter((pin) => wireTargetIds.has(pin.id))
        .map((pin) => ({ id: pin.id, point: pin })),
    ],
    [componentPinTargets, sheetBlocks, sheetPorts, wireTargetIds],
  );
  const resolvePinPlacement = useMemo(
    () => createSchematicPinPlacementResolver(pinTargets),
    [pinTargets],
  );
  const snapTargets = useMemo(
    () => [
      ...pinTargets,
      ...(layers.wires
        ? doc.wires
            .filter((wire) => wireTargetIds.has(wire.id))
            .flatMap((wire) => [
              { id: wire.id, point: wire.a },
              { id: wire.id, point: wire.b },
            ])
        : []),
    ],
    [pinTargets, doc.wires, layers.wires, wireTargetIds],
  );
  const editable = tool === 'select' || tool === 'drag';
  const placingMarker = tool === 'label' || tool === 'global-label' || tool === 'no-connect';
  const markerPreviewAt =
    placingMarker && active && !editingBlocked && cursor && pointerInside.current
      ? tool === 'no-connect'
        ? noConnectTarget(cursor)
        : { x: snap(cursor.x), y: snap(cursor.y) }
      : null;
  const outlineIds = useMemo(
    () =>
      editable ? selectableSchematicOutlineIds(doc, layers, selectionFilters) : new Set<string>(),
    [doc, layers, selectionFilters, editable],
  );
  const selectableIds = useMemo(() => {
    const ids = selectableSchematicIds(doc, layers, selectionFilters);
    for (const id of outlineIds) ids.add(id);
    return ids;
  }, [doc, layers, selectionFilters, outlineIds]);
  const canAdjustSheets =
    active && !editingBlocked && !ruleTargetPicker && editable && !pickup && !drag;
  const canResizeSheets = canAdjustSheets && tool === 'select';
  const selectablePinBlocks = useMemo(
    () => new Set(layers.symbols && selectionFilters.labels ? sheetBlocks.map(({ id }) => id) : []),
    [layers.symbols, selectionFilters.labels, sheetBlocks],
  );
  const selectableSheetPins = useMemo(
    () => new Map(
      sheetBlocks.filter(({ id }) => selectablePinBlocks.has(id)).flatMap((block) =>
        block.pins.map((pin) => [pin.id, { block, pin }] as const),
      ),
    ),
    [sheetBlocks, selectablePinBlocks],
  );
  const selectedSheetPin = selection.length === 1 ? selectableSheetPins.get(selection[0]) : undefined;
  const dragDrawing =
    drag?.moved &&
    (drag.connected || drag.ids.some((id) => selectedField(id)?.field === 'Sheetname'))
      ? drag.preview
      : null;
  const [submitted, setSubmitted] = useState<{ basis: Circuit; pose: Circuit } | null>(null);
  const motion = submitted?.basis === doc ? submitted.pose : null;
  function submitMotion(pose: Circuit) {
    if (!onCommitMotion) {
      onCommit(pose);
      return;
    }
    const request = { basis: doc, pose };
    setSubmitted(request);
    onCommitMotion(pose, () => setSubmitted((old) => old === request ? null : old));
  }
  const drawing = sheetGesture?.preview ?? pickup?.preview ?? dragDrawing ?? motion ?? doc;
  const drawingSheetBlocks = drawing === doc ? sheetBlocks : schematicSheetBlocks(drawing);
  const drawingSheetPorts = useMemo(
    () => drawing === doc ? sheetPorts : schematicSheetPorts(drawing),
    [drawing, doc, sheetPorts],
  );
  const resizeHandleScale = view.width / canvasWidth;
  // Geometry depends on document/preview replacements, not selection or camera state.
  const drawingJunctions = useMemo(
    () => (layers.wires ? visibleJunctions(drawing) : []),
    [drawing.parts, drawing.libraries, drawing.wires, drawing.junctions, layers.wires],
  );
  const drawingIsDocument = drawing === doc;
  const presentationDrag =
    drawingIsDocument &&
    drag &&
    !drag.connected &&
    (drag.current.x !== drag.origin.x || drag.current.y !== drag.origin.y)
      ? drag
      : null;
  const offset = useCallback(
    (id: string): Point =>
      presentationDrag?.ids.includes(id) &&
      !(selectedField(id) && presentationDrag.ids.includes(selectedField(id)!.id))
        ? {
            x: presentationDrag.current.x - presentationDrag.origin.x,
            y: presentationDrag.current.y - presentationDrag.origin.y,
          }
        : { x: 0, y: 0 },
    [presentationDrag],
  );
  const beginHandler = useRef(begin);
  beginHandler.current = begin;
  const beginRetained = useCallback(
    (event: React.PointerEvent, id: string) => beginHandler.current(event, id),
    [],
  );
  const sheetGeometryStart = useRef(startSheetGeometry);
  sheetGeometryStart.current = startSheetGeometry;
  const resizeBlockedId = sheetGesture?.error ? sheetGesture.block.id : undefined;
  const renderResizeHandles = useCallback(
    (block: SheetBlock) =>
      canResizeSheets && selectableIds.has(block.id) && (
        <SchematicSheetResizeHandles
          block={block}
          unitsPerPixel={resizeHandleScale}
          blocked={resizeBlockedId === block.id}
          onStart={(event, handle) => sheetGeometryStart.current(event, block, {
            kind: 'resize',
            handle,
          })}
        />
      ),
    [canResizeSheets, selectableIds, resizeHandleScale, resizeBlockedId],
  );
  const pinHandler = useRef(pinPointerDown);
  pinHandler.current = pinPointerDown;
  const pinPointerDownRetained = useCallback(
    (event: React.PointerEvent, id: string, point: Point) => pinHandler.current(event, id, point),
    [],
  );
  function pinPointerDown(event: React.PointerEvent, id: string, pin: Point) {
    if (!visibleIds.has(id)) return;
    if (canProbe) return;
    if (event.button !== 0 || !['select', 'wire'].includes(tool)) return;
    if (tool === 'select' && selectionMode(event) !== 'replace') {
      begin(event, id);
      return;
    }
    event.stopPropagation();
    if (tool === 'select') {
      pendingWire.current = pin;
      setTool('wire');
    } else addWire(event.shiftKey ? wirePoint(event) : pin);
  }
  function begin(e: React.PointerEvent, id: string) {
    if (
      !active ||
      !selectableIds.has(id) ||
      (!editable && tool !== 'annotate') ||
      e.button !== 0 ||
      pointerId.current !== null
    )
      return;
    if (editingBlocked || pickupRef.current) return;
    e.stopPropagation();
    if (tool === 'annotate') {
      startAnnotation(e, id);
      return;
    }
    const mode = selectionMode(e);
    if (
      !canMove(id) ||
      (tool === 'select' && !pointerDragsObject(leftButtonDrag, selection.includes(id)))
    ) {
      setBox({
        start: point(e, false),
        end: point(e, false),
        screen: { x: e.clientX, y: e.clientY },
        previous: selection,
        mode,
        clickId: id,
      });
      capturePointer(e.pointerId);
      return;
    }
    if (mode !== 'replace') {
      onSelection(applySelection(selection, [id], mode));
      return;
    }
    const selectedIds = selection.includes(id)
      ? selection.filter((selectedId) => selectableIds.has(selectedId))
      : [id];
    onSelection(selectedIds);
    const ids = selectedIds.filter(canMove);
    const wire = doc.wires.find((w) => w.id === id);
    let origin = objectPosition(doc, id) || wire?.a;
    if (!origin) return;
    if (sheetBlocks.some((block) => block.id === id))
      origin = { x: snap(origin.x), y: snap(origin.y) };
    const part = doc.parts.find((part) => part.id === id);
    storeDrag({
      basis: doc,
      id,
      ids,
      origin,
      start: point(e, false),
      current: origin,
      screen: { x: e.clientX, y: e.clientY },
      moved: false,
      pinOffsets: part
        ? visibleSchematicPins(part, doc.libraries[part.libId]).map(({ point }) => ({
            x: point.x - origin.x,
            y: point.y - origin.y,
          }))
        : sheetPortIds.has(id)
          ? [{ x: 0, y: 0 }]
          : [],
      connected: tool === 'drag' || movesWithConnections(ids),
      preview: doc,
      error: null,
      // A single straight segment slides across its axis, stretching its neighbours.
      axis:
        wire && ids.length === 1
          ? wire.a.y === wire.b.y
            ? 'y'
            : wire.a.x === wire.b.x
              ? 'x'
              : null
          : null,
    });
    capturePointer(e.pointerId);
  }
  const pan = useRef<{ x: number; y: number; view: typeof view } | null>(null);
  const pointerId = useRef<number | null>(null);
  const [panning, setPanning] = useState(false);
  const [pointerFocused, setPointerFocused] = useState(false);
  const viewport = useSchematicViewport(
    svg,
    view,
    canvasWidth,
    ratio,
    active && tool === 'select' && !panning && !pickup && !drag && !motion &&
      !box && !sheetGesture && !editingBlocked && !organizing && !ruleTargetPicker && !canProbe,
    doc,
  );
  function cancelGesture() {
    gestureGeneration.current++;
    pickupRef.current = null;
    pickupRejected.current = null;
    setPickup(null);
    probeClick.current = null;
    ruleTargetPress.current = null;
    pan.current = null;
    setPanning(false);
    storeDrag(null);
    storeSheetGesture(null);
    setBox(null);
    setAnnotationGesture(null);
    const id = pointerId.current;
    pointerId.current = null;
    if (id !== null && svg.current?.hasPointerCapture(id)) svg.current.releasePointerCapture(id);
  }
  function capturePointer(id: number) {
    pointerId.current = id;
    svg.current?.setPointerCapture(id);
  }
  function startSheetGeometry(
    e: React.PointerEvent,
    block: SheetBlock,
    edit: SheetGeometryEdit,
  ): boolean {
    if (
      !canAdjustSheets ||
      (edit.kind === 'resize'
        ? !canResizeSheets || !selectableIds.has(block.id)
        : !selectableSheetPins.has(edit.pin.id)) ||
      e.button !== 0 ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      pointerId.current !== null ||
      pickupRef.current
    )
      return false;
    e.preventDefault();
    e.stopPropagation();
    probeClick.current = null;
    const id = edit.kind === 'pin' ? edit.pin.id : block.id;
    if (selection.length !== 1 || selection[0] !== id) onSelection([id]);
    const gesture: SheetGeometryGesture = {
      basis: doc,
      revision: getRevision?.(),
      block,
      edit: edit.kind === 'resize'
        ? { kind: 'resize', resize: createSchematicSheetResizePreview(doc, block, edit.handle) }
        : edit,
      tool,
      start: point(e, false),
      unitsPerPixel: resizeHandleScale,
      target: '',
      preview: doc,
    };
    gesture.target = sheetGeometryTarget(gesture, gesture.start).key;
    storeSheetGesture(gesture);
    capturePointer(e.pointerId);
    return true;
  }
  function currentSheetGesture(gesture: SheetGeometryGesture) {
    return (
      canAdjustSheets &&
      gesture.tool === tool &&
      (gesture.edit.kind === 'pin'
        ? selectableSheetPins.has(gesture.edit.pin.id)
        : selectableIds.has(gesture.block.id)) &&
      selection.length === 1 &&
      selection[0] === (gesture.edit.kind === 'pin' ? gesture.edit.pin.id : gesture.block.id) &&
      gesture.basis === doc &&
      gesture.revision === getRevision?.() &&
      !hasOpenOverlay()
    );
  }
  function sheetGeometryTarget(gesture: SheetGeometryGesture, to: Point) {
    const { basis, block, edit, start, unitsPerPixel } = gesture;
    const dx = to.x - start.x;
    const dy = to.y - start.y;
    if (edit.kind === 'pin') {
      const { pin } = edit;
      const target = Math.hypot(dx, dy) < unitsPerPixel * 4
        ? pin
        : { x: pin.x + dx, y: pin.y + dy };
      const pose = schematicSheetPinPose(block, pin, target);
      return {
        key: `${pose.x},${pose.y},${pose.angle}`,
        prepare: () => moveSchematicSheetPin(basis, block.id, pin.id, target),
      };
    }
    const size = edit.resize.target({ x: dx, y: dy });
    return {
      key: `${size.width},${size.height}`,
      prepare: () => edit.resize.preview(size),
    };
  }
  useLayoutEffect(() => {
    const gesture = sheetGestureRef.current;
    if (gesture && !currentSheetGesture(gesture)) cancelGesture();
  }, [canAdjustSheets, tool, selectableIds, selectableSheetPins, selection, doc, getRevision]);
  useEffect(() => {
    cancelGesture();
    if (!active) pointerInside.current = false;
    pendingWire.current = null;
    updateWireDraft(null);
  }, [doc, layers, active, editingBlocked]);
  useEffect(() => {
    cancelGesture();
  }, [selectionFilters, leftButtonDrag]);
  useEffect(() => {
    if (ruleTargetPress.current && ruleTargetPress.current.picker !== ruleTargetPicker)
      cancelGesture();
  }, [ruleTargetPicker]);
  useLayoutEffect(() => {
    if (!ruleTargetPicker) return;
    const element = surface.current;
    return () => {
      element?.style.removeProperty('--rule-target-cursor');
    };
  }, [ruleTargetPicker]);
  useEffect(() => {
    if (tool !== 'annotate') return;
    const next = selection.filter((id) => selectableIds.has(id));
    if (next.length !== selection.length) onSelection(next);
  }, [tool, selection, selectableIds, onSelection]);
  function hovered() {
    if (!pointerInside.current) return null;
    const pointer = pointerPosition.current;
    const node = pointer ? document.elementFromPoint(pointer.clientX, pointer.clientY) : null;
    if (!node || !svg.current?.contains(node)) return null;
    const id = node.closest<SVGElement>('[data-selection-id]')?.dataset.selectionId;
    return id && (selectableIds.has(id) || selectableSheetPins.has(id)) ? { id, node } : null;
  }
  function canMove(id: string) {
    return !outlineIds.has(id);
  }
  function canTransform(id: string) {
    return canMove(id) && !sheetPortIds.has(id);
  }
  function movesWithConnections(ids: string[]) {
    return [...doc.parts, ...doc.wires, ...doc.labels, ...sheetBlocks, ...sheetPorts].some(
      ({ id }) => ids.includes(id),
    );
  }
  function actionSelection(accept = canTransform) {
    const ids = selection.filter((id) => selectableIds.has(id));
    const hit = hovered();
    const targets = ids.length || selectedSheetPin
      ? ids
      : hit && selectableIds.has(hit.id) ? [hit.id] : [];
    return applySelection([], targets.filter(accept), 'replace');
  }
  function movesSheetBlock(move: Pick<Pickup, 'connected' | 'ids'>) {
    return move.connected && sheetBlocks.some(({ id }) => move.ids.includes(id));
  }
  function blockedSheetMove(error: unknown, move: Pick<Pickup, 'connected' | 'ids'>) {
    return error instanceof SchematicConnectionConflict && movesSheetBlock(move);
  }
  function updatePickup(next: Omit<Pickup, 'preview' | 'appliedTarget' | 'blocked'>) {
    try {
      const { sheetPin } = next;
      const current = pickupRef.current;
      const guide = current?.basis === next.basis && current.operations === next.operations
        ? current.appliedTarget : undefined;
      const sheetPose = movesSheetBlock(next)
        ? previewSchematicSheetDrag(next.basis, next.ids, next.anchor, next.target, next.operations, guide)
        : undefined;
      const value = {
        ...next,
        blocked: sheetPose?.blocked ?? false,
        appliedTarget: sheetPose?.position,
        preview: sheetPose?.preview ?? (sheetPin
          ? moveSchematicSheetPin(next.basis, sheetPin.block.id, sheetPin.pin.id, next.target)
          : previewSchematicMove(
              next.basis, next.ids, next.anchor, next.target, next.operations, next.connected,
            )),
      };
      pickupRef.current = value;
      pickupRejected.current = null;
      setPickup(value);
      return true;
    } catch (error) {
      pickupRejected.current = (error as Error).message;
      const blocked = blockedSheetMove(error, next);
      const current = pickupRef.current;
      if (current && Boolean(current.blocked) !== blocked) {
        const value = { ...current, blocked };
        pickupRef.current = value;
        setPickup(value);
      }
      if (!blocked) onError?.(pickupRejected.current);
      return false;
    }
  }
  function beginPickup(connected: boolean, pointerTarget = true, menuIds?: string[]) {
    if (!active || editingBlocked || !editable || pointerId.current !== null || hasOpenOverlay())
      return;
    const current = pickupRef.current;
    if (current) {
      if (current.sheetPin || current.ids.some((id) => sheetPortIds.has(id))) return;
      const wire =
        current.ids.length === 1
          ? current.preview.wires.find((wire) => wire.id === current.ids[0])
          : null;
      updatePickup({
        ...current,
        connected,
        axis:
          connected && wire
            ? wire.a.y === wire.b.y
              ? 'y'
              : wire.a.x === wire.b.x
                ? 'x'
                : null
            : null,
      });
      return;
    }
    const hit = pointerTarget ? hovered() : null;
    const candidates = menuIds ?? selection;
    const pinId = candidates.length === 1
      ? candidates[0]
      : candidates.length === 0 && !menuIds ? hit?.id : undefined;
    const sheetPin = pinId ? selectableSheetPins.get(pinId) : undefined;
    if (sheetPin) {
      const { pin } = sheetPin;
      if (updatePickup({
        basis: doc, ids: [pin.id], anchor: pin, target: pin, operations: [],
        connected: true, axis: null, sheetPin,
      })) {
        probeClick.current = null;
        setProbeHover(null);
        onSelection([pin.id]);
      }
      return;
    }
    const ids = menuIds ?? actionSelection(canMove);
    if (!ids.length) return;
    const wire = ids.length === 1 ? doc.wires.find((wire) => wire.id === ids[0]) : null;
    let origin = ids.length === 1 ? objectPosition(doc, ids[0]) : null;
    if (origin && sheetBlocks.some(({ id }) => id === ids[0]))
      origin = { x: snap(origin.x), y: snap(origin.y) };
    const pin = hit?.id === ids[0] ? hit.node.closest<SVGElement>('[data-probe-pin]') : null;
    const part = pin ? doc.parts.find((part) => part.id === pin.dataset.probePart) : null;
    const pinAnchor = part
      ? pinPositions(part, doc.libraries[part.libId])[Number(pin!.dataset.probePin)]
      : null;
    const at =
      pointerTarget && pointerInside.current && pointerPosition.current
        ? point(pointerPosition.current)
        : (origin ??
          wire?.a ?? { x: view.x + view.width / 2, y: view.y + (view.width * ratio) / 2 });
    const anchor = pinAnchor ?? origin ?? at;
    if (
      updatePickup({
        basis: doc,
        ids,
        anchor,
        target: at,
        operations: [],
        connected: connected || ids.some((id) => sheetPortIds.has(id)),
        axis:
          connected && wire
            ? wire.a.y === wire.b.y
              ? 'y'
              : wire.a.x === wire.b.x
                ? 'x'
                : null
            : null,
      })
    ) {
      probeClick.current = null;
      setProbeHover(null);
      onSelection(ids.filter((id) => selectableIds.has(id)));
    }
  }
  function pickupTarget(at: Point, current: Pickup) {
    return {
      x: current.axis === 'y' ? current.target.x : at.x,
      y: current.axis === 'x' ? current.target.y : at.y,
    };
  }
  function pointerDragTarget(drag: PointerDrag, raw: Point) {
    const position = {
      x: drag.origin.x + raw.x - drag.start.x,
      y: drag.origin.y + raw.y - drag.start.y,
    };
    return resolvePinPlacement(position, drag.pinOffsets, (view.width / canvasWidth) * 9, drag.ids) ?? {
      x: drag.axis === 'y' ? drag.origin.x : snap(position.x),
      y: drag.axis === 'x' ? drag.origin.y : snap(position.y),
    };
  }
  function finishPickup(at?: Point) {
    const current = pickupRef.current;
    if (!current) return;
    if (at && movesSheetBlock(current) && !samePoint(pickupTarget(at, current), current.target))
      return;
    if (pickupRejected.current) {
      if (!current.blocked) onError?.(pickupRejected.current);
      return;
    }
    if (!active || editingBlocked || current.basis !== doc ||
      (current.sheetPin && selectedSheetPin?.pin.id !== current.sheetPin.pin.id)) {
      cancelGesture();
      return;
    }
    if (
      (current.sheetPin
        ? current.preview !== doc
        : circuitFingerprint(current.preview) !== circuitFingerprint(doc)) &&
      !onCommit(current.preview)
    )
      return;
    cancelGesture();
  }
  const handledMoveRequest = useRef<number | null>(null);
  const moveContext = useRef({
    active,
    editingBlocked,
    doc,
    layers,
    tool,
    beginPickup,
  });
  moveContext.current = { active, editingBlocked, doc, layers, tool, beginPickup };
  useEffect(() => {
    let previous: CanvasBounds | null = null;
    const resizeAnchor = drawingResizeAnchor(svg.current);
    const observer = new ResizeObserver(() => {
      flushLayoutCamera(svg.current);
      const b = svg.current?.getBoundingClientRect();
      if (!b?.width || !b.height) return;
      const before = previous;
      previous = b;
      const anchor = resizeAnchor();
      // ResizeObserver runs before paint. Commit the SVG viewBox and scale together
      // now, so a changed sidebar cannot paint one frame with the old viewport.
      flushSync(() => {
        if (before) {
          setView((current) => resizeDrawingView(current, before, b, anchor));
        } else {
          setZoomBaseWidth(b.width);
          setMeasured(true);
        }
        setRatio(b.height / b.width);
        setCanvasWidth(b.width);
      });
    });
    if (svg.current) observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);
  const saveImage = useDrawingImageExport(
    capabilityHost,
    'Schematic',
    doc,
    active && !editingBlocked,
    setExporting,
    async (check) => {
      if (!svg.current) throw new Error('The schematic drawing is not ready.');
      flushSync(() => cancelGesture());
      const image = await captureSchematicPNG(svg.current);
      check();
      return saveDrawingPNG(image, doc.title);
    },
  );
  async function exportImage() {
    try {
      await saveImage();
    } catch (error) {
      onError?.((error as Error).message);
    }
  }
  function fit() {
    cancelGesture();
    viewport.flush();
    // Accumulate in drawing coordinates. Large sheets can have more points
    // than a single Math.min/Math.max argument list can hold.
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    function include({ x, y }: Point) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }

    // Measure rotated text through the full viewport transform. Transient
    // placement, highlight copies and clipped child previews have no extent
    // of their own on the parent drawing.
    const canvas = svg.current;
    const canvasMatrix = canvas?.getScreenCTM();
    if (canvas && canvasMatrix) {
      const inverse = canvasMatrix.inverse();
      for (const text of canvas.querySelectorAll<SVGTextElement>(
        'text:not([data-export-exclude], [data-export-exclude] *)',
      )) {
        if (getComputedStyle(text).display === 'none') continue;
        const matrix = text.getScreenCTM();
        if (!matrix) continue;
        const box = text.getBBox();
        const transform = inverse.multiply(matrix);
        for (const x of [box.x, box.x + box.width])
          for (const y of [box.y, box.y + box.height])
            include(new DOMPoint(x, y).matrixTransform(transform));
      }
    }

    for (const part of doc.parts) {
      const library = doc.libraries[part.libId];
      if (layers.symbols && visibleIds.has(part.id)) {
        include(part);
        for (const pin of visibleSchematicPins(part, library)) include(pin.point);
      }
      for (const field of ['Reference', 'Value'] as const) {
        if (!visibleIds.has(fieldId(part.id, field))) continue;
        const annotation = symbolAnnotation(part, library, field);
        if (annotation) include(annotation);
      }
    }
    if (layers.symbols) for (const corner of schematicSheetCorners(sheetBlocks)) include(corner);
    if (layers.wires) {
      for (const wire of doc.wires) {
        if (!visibleIds.has(wire.id)) continue;
        include(wire.a);
        include(wire.b);
      }
      for (const junction of doc.junctions) if (visibleIds.has(junction.id)) include(junction);
    }
    if (layers.labels) {
      for (const label of doc.labels) if (visibleIds.has(label.id)) include(label);
      for (const port of sheetPorts) include(port);
    }
    if (layers.noConnects)
      for (const point of doc.noConnects ?? []) if (visibleIds.has(point.id)) include(point);
    if (layers.notes) {
      for (const text of schematicTexts(doc.original)) if (visibleIds.has(text.id)) include(text);
      for (const line of schematicPolylines(doc.original))
        for (const point of line.points) include(point);
      for (const corner of schematicNoteBoxCorners(doc.original)) include(corner);
      for (const corner of schematicImageCorners(doc.original)) include(corner);
    }
    if (minX === Infinity) {
      setView({ x: 0, y: 0, width: 185 });
      return;
    }
    minX -= 17;
    maxX += 24;
    minY -= 22;
    maxY += 24;
    const width = Math.max(maxX - minX, (maxY - minY) / ratio);
    setView({ x: (minX + maxX - width) / 2, y: (minY + maxY - width * ratio) / 2, width });
  }
  const fittedKey = useRef<number | null>(initialViewport ? fitKey : null);
  usePanelFindCanvas(svg, (matchedId, range) => {
    if (!active || editingBlocked || hasOpenOverlay() || tool !== 'select') return false;
    const owner = selectableSheetPins.get(matchedId)?.block.id ?? selectedField(matchedId)?.id ?? matchedId;
    const id = selectableIds.has(owner) ? owner : matchedId;
    if (!selectableIds.has(id) || !svg.current) return false;
    viewport.flush();
    const target = panelFindCanvasView(svg.current, id, range);
    if (!target) return false;
    cancelGesture();
    fittedKey.current = fitKey;
    onSelection([id]);
    setView(target);
    return true;
  });
  useEffect(() => {
    if (!active || !measured || !fitKey || fittedKey.current === fitKey) return;
    const timer = setTimeout(() => {
      if (fittedKey.current === fitKey) return;
      fit();
      fittedKey.current = fitKey;
    }, 60);
    return () => clearTimeout(timer);
  }, [active, measured, fitKey, ratio]);
  const handledRuleFocus = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!active || !ruleFocus || handledRuleFocus.current === ruleFocus.request)
      return;
    handledRuleFocus.current = ruleFocus.request;
    cancelGesture();
    if (ruleFocus.location) {
      // Explicit navigation wins over the delayed initial whole-sheet Fit.
      fittedKey.current = fitKey;
      const { x, y } = ruleFocus.location;
      setView((current) => {
        const width = Math.max(20, Math.min(current.width, 80));
        const pixels = Math.max(1, svg.current ? schematicViewportBounds(svg.current).width : canvasWidth);
        const occluded = Math.min(
          Math.max(0, ruleFocus.occludedWidth ?? 0),
          Math.max(0, pixels - 16),
        );
        return {
          x: x - (width * (pixels + occluded)) / pixels / 2,
          y: y - (width * ratio) / 2,
          width,
        };
      });
    }
  }, [active, ruleFocus, ratio, canvasWidth, fitKey]);
  useEffect(() => {
    const start = tool === 'wire' ? pendingWire.current : null;
    cancelGesture();
    pendingWire.current = null;
    updateWireDraft(start ? createSchematicWireDraft(start, vertical) : null);
    setCursor(
      placingMarker && pointerInside.current && pointerPosition.current
        ? point(pointerPosition.current)
        : start,
    );
  }, [tool]);
  useEffect(() => {
    if (!moveRequest || handledMoveRequest.current === moveRequest.id) return;
    const generation = gestureGeneration.current;
    const frame = requestAnimationFrame(() => {
      handledMoveRequest.current = moveRequest.id;
      onMoveRequestHandled?.(moveRequest.id);
      const live = moveContext.current;
      if (
        generation !== gestureGeneration.current ||
        !live.active ||
        live.editingBlocked ||
        live.doc !== doc ||
        live.layers !== layers ||
        live.tool !== tool ||
        moveRequest.schematicId !== live.doc.id ||
        hasOpenOverlay()
      )
        return;
      svg.current?.focus({ preventScroll: true });
      // Menu interaction is outside the drawing or over a popup. Retain the
      // selection's original pose until the pointer returns to the canvas.
      live.beginPickup(moveRequest.connected, false);
    });
    return () => cancelAnimationFrame(frame);
  }, [moveRequest]);
  const handledNavigationRequest = useRef<number | null>(null);
  const navigationContext = useRef({
    active,
    editingBlocked,
    doc,
    tool,
    visibleIds,
    navigationRequest,
  });
  navigationContext.current = {
    active,
    editingBlocked,
    doc,
    tool,
    visibleIds,
    navigationRequest,
  };
  useEffect(() => {
    if (!navigationRequest || handledNavigationRequest.current === navigationRequest.id) return;
    const frame = requestAnimationFrame(() => {
      handledNavigationRequest.current = navigationRequest.id;
      onNavigationRequestHandled?.(navigationRequest.id);
      const live = navigationContext.current;
      const canvas = svg.current;
      if (
        !canvas ||
        !canvas.isConnected ||
        !live.active ||
        live.editingBlocked ||
        live.navigationRequest !== navigationRequest ||
        live.doc !== navigationRequest.basis ||
        live.tool !== navigationRequest.tool ||
        pointerId.current !== null ||
        hasOpenOverlay()
      )
        return;
      flushLayoutCamera(canvas);
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      if (navigationRequest.cancelPending) {
        cancelGesture();
        pendingWire.current = null;
        updateWireDraft(null);
      }
      if (navigationRequest.bounds) {
        const target = navigationRequest.bounds;
        const aspect = bounds.height / bounds.width;
        const width = Math.max(8, target.width + 8, (target.height + 8) / aspect);
        cancelGesture();
        pendingWire.current = null;
        updateWireDraft(null);
        fittedKey.current = fitKey;
        setView({
          x: target.x + target.width / 2 - width / 2,
          y: target.y + target.height / 2 - (width * aspect) / 2,
          width,
        });
      } else if (navigationRequest.partId) {
        const part = live.doc.parts.find((part) => part.id === navigationRequest.partId);
        if (!part || !live.visibleIds.has(part.id)) return;
        let target: ReturnType<typeof annotationSelectionBounds>;
        try {
          target = annotationSelectionBounds(canvas, [part.id]);
        } catch {
          return;
        }
        const aspect = bounds.height / bounds.width;
        const minimumWidth = Math.max(
          8,
          2 *
            (Math.max(Math.abs(target.x - part.x), Math.abs(target.x + target.width - part.x)) + 2),
          (2 *
            (Math.max(Math.abs(target.y - part.y), Math.abs(target.y + target.height - part.y)) +
              2)) /
            aspect,
        );
        cancelGesture();
        pendingWire.current = null;
        updateWireDraft(null);
        fittedKey.current = fitKey;
        // Preserve an already readable close view; reveal distant targets at a
        // bounded scale, widening only enough to contain the complete symbol.
        setView((current) => {
          const width = Math.max(minimumWidth, Math.min(current.width, 80));
          return { x: part.x - width / 2, y: part.y - (width * aspect) / 2, width };
        });
      }
      canvas.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [navigationRequest]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (!active || e.defaultPrevented || e.isComposing || e.keyCode === 229 || hasOpenOverlay())
        return;
      if (e.key === 'Escape') {
        updateWireDraft(null);
        cancelGesture();
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [active]);
  function point(e: { clientX: number; clientY: number }, snapped = true, bounds?: DOMRect) {
    const b = bounds ?? schematicViewportBounds(svg.current!);
    const raw = {
      x: view.x + ((e.clientX - b.left) / b.width) * view.width,
      y: view.y + ((e.clientY - b.top) / b.width) * view.width,
    };
    if (!snapped) return raw;
    let near: Point | undefined;
    let distance = (view.width / b.width) * 9;
    // Preserve nearest-target/tie order without rebuilding pin geometry or
    // sorting every anchor on each pointer event. Pickup exclusions stay live.
    for (const target of snapTargets) {
      if (pickupRef.current?.ids.includes(target.id)) continue;
      const candidate = Math.hypot(raw.x - target.point.x, raw.y - target.point.y);
      if (candidate < distance) {
        near = target.point;
        distance = candidate;
      }
    }
    return near || { x: snap(raw.x), y: snap(raw.y) };
  }
  function noConnectTarget(point: Point) {
    const position = { x: snap(point.x), y: snap(point.y) };
    return samePoint(point, position) &&
      componentPinTargets.some(({ point: pin }) => samePoint(pin, position))
      ? position : null;
  }
  function addWire(p: Point) {
    if (!active || editingBlocked) return;
    try {
      const current = wireDraftRef.current;
      if (!current) {
        updateWireDraft(createSchematicWireDraft(p, vertical));
        setCursor(p);
        return;
      }
      const next = extendSchematicWireDraft(current, p);
      if (next === current) return;
      if (isWireConnection(p)) {
        if (onCommit(commitWireRoute(doc, [...next.points]))) updateWireDraft(null);
      } else updateWireDraft(next);
    } catch (error) {
      onError?.((error as Error).message);
    }
  }
  function wirePoint(
    e: { clientX: number; clientY: number; shiftKey?: boolean },
    raw = point(e, false),
  ) {
    return resolveWireTarget(raw, (view.width / canvasWidth) * 9, !e.shiftKey);
  }
  function placementPoint(
    e: { clientX: number; clientY: number },
    rotation = placementRotation,
    bounds?: DOMRect,
  ) {
    const pins = visibleSchematicPins(
      { x: 0, y: 0, rotation, unit: placement?.unit },
      placementLibrary,
    );
    const raw = point(e, false, bounds);
    const contact = resolvePinPlacement(
      raw,
      pins.map(({ point }) => point),
      (view.width / canvasWidth) * 9,
    );
    if (contact) return contact;
    const fallback = point(e, true, bounds);
    return { x: snap(fallback.x), y: snap(fallback.y) };
  }
  function refreshWireCursor(shiftKey: boolean) {
    if (
      !active ||
      editingBlocked ||
      tool !== 'wire' ||
      pan.current ||
      !pointerInside.current ||
      !pointerPosition.current
    )
      return;
    const next = wirePoint({ ...pointerPosition.current, shiftKey });
    onPosition(next);
    setCursor((current) => (current?.x === next.x && current?.y === next.y ? current : next));
  }
  function isWireConnection(point: Point) {
    return (
      doc.wires.some((wire) => visibleIds.has(wire.id) && onWire(point, wire)) ||
      doc.parts.some(
        (part) =>
          visibleIds.has(part.id) &&
          visibleSchematicPins(part, doc.libraries[part.libId]).some((pin) =>
            samePoint(pin.point, point),
          ),
      ) ||
      [...doc.labels, ...doc.junctions].some(
        (anchor) => visibleIds.has(anchor.id) && samePoint(anchor, point),
      )
    );
  }
  function finishWire(head: Point | null, cancelEmpty = false) {
    const current = wireDraftRef.current;
    if (!current || !active || editingBlocked) return;
    try {
      const next = previewSchematicWireDraft(current, head);
      if (next.length < 2) {
        if (cancelEmpty) updateWireDraft(null);
        return;
      }
      if (onCommit(commitWireRoute(doc, next))) updateWireDraft(null);
    } catch (error) {
      onError?.((error as Error).message);
    }
  }
  function backtrackWire() {
    const current = wireDraftRef.current;
    if (!current) return;
    try {
      const previous = backtrackSchematicWireDraft(current);
      wireDraftRedo.current = [...wireDraftRedo.current, current].slice(-64);
      updateWireDraft(previous, true);
      setCursor(previous?.points.at(-1) ?? null);
      if (previous) setVertical(previous.vertical);
    } catch (error) {
      onError?.((error as Error).message);
    }
  }
  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (!active || hasOpenOverlay()) return;
    if (editingBlocked && e.button === 0) return;
    if (pointerId.current !== null) return;
    if (e.button === 2 || e.button === 1 || (e.button === 0 && tool === 'hand')) {
      e.preventDefault();
      pan.current = { x: e.clientX, y: e.clientY, view };
      setPanning(true);
      capturePointer(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (tool === 'place-sheet') {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const { x, y } = point(e, false);
      try {
        if (onPlaceSheet?.({ x: snap(x), y: snap(y) })) setTool('select');
      } catch (error) {
        onError?.((error as Error).message);
      }
      return;
    }
    const hit = e.target as Element;
    const pinId = hit.closest<SVGElement>('[data-schematic-sheet-pin]')?.dataset.schematicSheetPin;
    const pinTarget = pinId ? selectableSheetPins.get(pinId) : undefined;
    if (pinTarget && startSheetGeometry(e, pinTarget.block, { kind: 'pin', pin: pinTarget.pin }))
      return;
    const portId = hit.closest<SVGElement>('[data-schematic-sheet-port]')?.dataset.selectionId;
    if ((editable || tool === 'annotate') && portId && selectableIds.has(portId)) {
      begin(e, portId);
      return;
    }
    const sheetId = (hit as SVGElement).dataset.schematicSheetPinOwner ?? sheetBlockAt(hit);
    if ((editable || tool === 'annotate') && sheetId && selectableIds.has(sheetId)) {
      // The block's tab stop opens the child from the keyboard. Pointer
      // selection keeps focus on the canvas until the gesture is complete.
      e.preventDefault();
      const field = hit.closest<SVGElement>('[data-selection-id]')?.dataset.selectionId;
      begin(e, field && selectableIds.has(field) ? field : sheetId);
      return;
    }
    if (tool === 'annotate') {
      startAnnotation(e);
      return;
    }
    const p = tool === 'wire' ? wirePoint(e) : tool === 'place' ? placementPoint(e) : point(e);
    if (tool === 'place') {
      const d = structuredClone(doc);
      const part = placement
        ? createLibraryPart(d, placement.symbol, p.x, p.y, placement.unit, reservedReferences)
        : createPart(d, kind, p.x, p.y, reservedReferences);
      if (placement) d.libraries[part.libId] = structuredClone(placement.symbol);
      // The exact magnetic position may lie off the regular component grid.
      part.x = p.x;
      part.y = p.y;
      part.rotation = placementRotation;
      d.parts.push(part);
      const prepared = prepareSchematicSection(d, [part.id], 'hardware');
      if (onPlacePart) {
        if (!onPlacePart(prepared, part.id)) return;
      } else {
        if (!onCommit(prepared)) return;
        onSelect(part.id);
      }
      setTool('select');
    } else if (tool === 'wire') addWire(p);
    else if (tool === 'label' || tool === 'global-label') {
      const result = saveLabel(doc, {
        position: p,
        ...(tool === 'global-label' ? { scope: 'global' as const } : {}),
      });
      if (!onCommit(result.circuit)) return;
      onSelect(result.id);
      setTool('select');
    } else if (tool === 'no-connect') {
      const position = noConnectTarget(p);
      if (!position) return;
      const result = placeNoConnect(doc, position);
      if (result.circuit === doc) {
        onSelect(result.id);
        return;
      }
      if (onCommit(result.circuit)) {
        onSelect(result.id);
        setTool('select');
      }
    } else {
      setBox({
        start: point(e, false),
        end: point(e, false),
        screen: { x: e.clientX, y: e.clientY },
        previous: selection,
        mode: selectionMode(e),
      });
      capturePointer(e.pointerId);
    }
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    if (!active) return;
    if (pointerId.current !== null && pointerId.current !== e.pointerId) return;
    // Capture loss can share a React batch with the next move. The ref changes
    // immediately; stale rendered gesture state must not resurrect the preview.
    if (pointerId.current === null && (drag || box || annotationGesture || sheetGesture)) return;
    pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
    pointerInside.current = true;
    const bounds = schematicViewportBounds(svg.current!);
    if (pan.current) {
      const start = pan.current;
      const next = {
        ...start.view,
        x: start.view.x - ((e.clientX - start.x) * start.view.width) / bounds.width,
        y: start.view.y - ((e.clientY - start.y) * start.view.width) / bounds.width,
      };
      setView((current) =>
        current.x === next.x && current.y === next.y && current.width === next.width
          ? current
          : next,
      );
      // Navigation keeps the held world-space preview. Only the grid readout
      // follows the new viewport; pin magnetism cannot affect this camera pose.
      onPosition({
        x: snap(next.x + ((e.clientX - bounds.left) / bounds.width) * next.width),
        y: snap(next.y + ((e.clientY - bounds.top) / bounds.width) * next.width),
      });
      return;
    }
    const raw = point(e, false, bounds);
    const sheetEdit = sheetGestureRef.current;
    if (sheetEdit) {
      if (!currentSheetGesture(sheetEdit)) {
        cancelGesture();
        return;
      }
      onPosition({ x: snap(raw.x), y: snap(raw.y) });
      const { key, prepare } = sheetGeometryTarget(sheetEdit, raw);
      if (key === sheetEdit.target) return;
      try {
        storeSheetGesture({ ...sheetEdit, target: key, preview: prepare(), error: undefined });
      } catch (error) {
        const message = (error as Error).message;
        storeSheetGesture({ ...sheetEdit, target: key, preview: null, error: message });
        if (message !== sheetEdit.error) onError?.(message);
      }
      return;
    }
    if (ruleTargetPicker) {
      updateRuleTargetCursor(e);
      const press = ruleTargetPress.current;
      if (press && Math.hypot(e.clientX - press.position.x, e.clientY - press.position.y) > 3)
        press.partId = undefined;
      onPosition({ x: snap(raw.x), y: snap(raw.y) });
      return;
    }
    const pointerDragging = !!dragRef.current && !pickupRef.current;
    // Pointer drag resolves its placement separately from the cursor readout.
    const p =
      tool === 'wire'
        ? wirePoint(e, raw)
        : tool === 'place'
          ? placementPoint(e, placementRotation, bounds)
          : pointerDragging || tool === 'place-sheet'
            ? { x: snap(raw.x), y: snap(raw.y) }
            : point(e, true, bounds);
    onPosition(p);
    if (placingMarker || tool === 'place' || tool === 'place-sheet' || tool === 'wire')
      setCursor((current) => (current?.x === p.x && current?.y === p.y ? current : p));
    const currentPickup = pickupRef.current;
    if (currentPickup) {
      if (!pan.current) {
        const target = pickupTarget(currentPickup.sheetPin ? raw : p, currentPickup);
        const { sheetPin } = currentPickup;
        if (sheetPin && !pickupRejected.current) {
          const previous = schematicSheetPinPose(sheetPin.block, sheetPin.pin, currentPickup.target);
          const next = schematicSheetPinPose(sheetPin.block, sheetPin.pin, target);
          if (samePoint(previous, next) && previous.angle === next.angle) return;
        }
        // A floating move follows snapped poses, not every screen pixel. Retain
        // the exact validated preview and its generated IDs within the same pose.
        // Retry a rejected pose so returning to the last valid target clears it.
        if (
          target.x !== currentPickup.target.x ||
          target.y !== currentPickup.target.y ||
          pickupRejected.current
        )
          updatePickup({ ...currentPickup, target });
        return;
      }
    }
    if (canProbe && !pan.current) {
      const target = probeTarget(e);
      setProbeHover((current) =>
        current?.kind === target?.kind && current?.id === target?.id && current?.pin === target?.pin
          ? current
          : target,
      );
    }
    if (
      probeClick.current &&
      Math.hypot(e.clientX - probeClick.current.x, e.clientY - probeClick.current.y) > 3
    )
      probeClick.current = null;
    if (box) setBox({ ...box, end: raw });
    if (annotationGesture) {
      const end = raw;
      const points = annotationGesture.points;
      const last = points.at(-1)!;
      const next =
        Math.hypot(end.x - last.x, end.y - last.y) > (view.width / canvasWidth) * 2
          ? [...points, end]
          : points;
      // Keep long strokes bounded without losing their final endpoint.
      setAnnotationGesture({
        ...annotationGesture,
        end,
        points:
          next.length > 512 ? next.filter((_, i) => i % 2 === 0 || i === next.length - 1) : next,
      });
    }
    const currentDrag = dragRef.current;
    if (
      currentDrag &&
      (currentDrag.moved ||
        Math.hypot(e.clientX - currentDrag.screen.x, e.clientY - currentDrag.screen.y) > 3)
    ) {
      probeClick.current = null;
      const target = pointerDragTarget(currentDrag, raw);
      if (target.x === currentDrag.current.x && target.y === currentDrag.current.y) return;
      try {
        const sheetPose = movesSheetBlock(currentDrag)
          ? previewSchematicSheetDrag(
              currentDrag.basis, currentDrag.ids, currentDrag.origin, target, [], currentDrag.appliedTarget,
            )
          : undefined;
        storeDrag({
          ...currentDrag,
          moved: true,
          current: target,
          blocked: sheetPose?.blocked ?? false,
          appliedTarget: sheetPose?.position,
          preview: sheetPose?.preview ?? previewSchematicMove(
            currentDrag.basis,
            currentDrag.ids,
            currentDrag.origin,
            target,
            [],
            currentDrag.connected,
          ),
          error: null,
        });
      } catch (error) {
        const message = (error as Error).message;
        const blocked = blockedSheetMove(error, currentDrag);
        storeDrag({
          ...currentDrag, moved: true, current: target, preview: null, error: message, blocked,
        });
        if (!blocked && message !== currentDrag.error) onError?.(message);
      }
    }
  }
  function probeTarget(e: React.PointerEvent): ProbeTarget | null {
    const hit = e.target as Element;
    const pin = hit.closest<SVGElement>('[data-probe-pin]');
    if (pin && layers.symbols && visibleIds.has(pin.dataset.probePart!))
      return { kind: 'voltage', id: pin.dataset.probePart!, pin: Number(pin.dataset.probePin) };
    const id = hit.closest<SVGElement>('[data-selection-id]')?.dataset.selectionId;
    if (!id || !visibleIds.has(id)) return null;
    const part = doc.parts.find((p) => p.id === id);
    if (part)
      return {
        kind:
          part.libId === 'power:GND' ||
          (part.libId === 'Connector_Generic:Conn_01x01' && !/^VIN\b|^PWM\b/i.test(part.value))
            ? 'voltage'
            : 'current',
        id,
        ...(part.libId === 'power:GND' ||
        (part.libId === 'Connector_Generic:Conn_01x01' && !/^VIN\b|^PWM\b/i.test(part.value))
          ? { pin: 0 }
          : {}),
      };
    if (
      doc.wires.some((w) => w.id === id) ||
      doc.labels.some((l) => l.id === id) ||
      doc.junctions.some((j) => j.id === id)
    )
      return { kind: 'voltage', id };
    return null;
  }
  function ruleTargetAt(hit: Element | null) {
    const id = hit?.closest<SVGElement>('[data-selection-id]')?.dataset.selectionId;
    if (!id || !selectableIds.has(id) || !svg.current?.contains(hit)) return;
    const partId = selectedField(id)?.id ?? id;
    if (selectableIds.has(partId) && ruleTargetPicker?.accepts(partId)) return partId;
  }
  function updateRuleTargetCursor(e: React.PointerEvent<SVGSVGElement>) {
    const style = surface.current?.style;
    if (!ruleTargetPicker || !style) return;
    const hit = e.target instanceof Element ? e.target : null;
    const canPick = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && ruleTargetAt(hit);
    const cursor = canPick ? 'pointer' : 'default';
    if (style.getPropertyValue('--rule-target-cursor') !== cursor)
      style.setProperty('--rule-target-cursor', cursor);
  }
  function up(e: React.PointerEvent<SVGSVGElement>) {
    if (!active || editingBlocked) {
      cancelGesture();
      return;
    }
    if (pointerId.current !== e.pointerId) return;
    const sheetEdit = sheetGestureRef.current;
    if (sheetEdit) {
      const accepted =
        currentSheetGesture(sheetEdit) &&
        sheetGeometryTarget(sheetEdit, point(e, false)).key === sheetEdit.target &&
        sheetEdit.preview;
      cancelGesture();
      if (accepted && accepted !== sheetEdit.basis) onCommit(accepted);
      return;
    }
    if (pan.current && pickupRef.current) {
      pan.current = null;
      setPanning(false);
      pointerId.current = null;
      if (svg.current?.hasPointerCapture(e.pointerId))
        svg.current.releasePointerCapture(e.pointerId);
      return;
    }
    if (annotationGesture) {
      const { start, end, id, points } = annotationGesture;
      const moved = Math.hypot(end.x - start.x, end.y - start.y) > (view.width / canvasWidth) * 4;
      if (annotationMode === 'element' && !moved) {
        if (id && selectableIds.has(id)) annotationController.current?.select([id]);
      } else if (moved || (annotationMode === 'freehand' && points.length > 2)) {
        const xs = annotationMode === 'freehand' ? points.map((p) => p.x) : [start.x, end.x];
        const ys = annotationMode === 'freehand' ? points.map((p) => p.y) : [start.y, end.y];
        const bounds = {
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(0.5, Math.max(...xs) - Math.min(...xs)),
          height: Math.max(0.5, Math.max(...ys) - Math.min(...ys)),
        };
        const ids = annotationIdsInBounds(bounds);
        if (annotationMode === 'element') {
          if (ids.length) annotationController.current?.select(ids);
        } else {
          const markup =
            annotationMode === 'freehand'
              ? { kind: 'freehand' as const, points: points.length > 1 ? points : [start, end] }
              : { kind: 'rectangle' as const, bounds };
          annotationController.current?.select(ids, markup);
        }
      }
    }
    const currentDrag = dragRef.current;
    const currentPose = currentDrag?.moved && currentDrag.basis === doc && (
      !movesSheetBlock(currentDrag) ||
      samePoint(currentDrag.current, pointerDragTarget(currentDrag, point(e, false)))
    );
    const appliedTarget = currentDrag?.appliedTarget ?? currentDrag?.current;
    const commitPreview =
      currentPose &&
      currentDrag.preview &&
      (appliedTarget?.x !== currentDrag.origin.x || appliedTarget?.y !== currentDrag.origin.y)
        ? currentDrag.preview
        : null;
    if (box) {
      const moved = Math.hypot(e.clientX - box.screen.x, e.clientY - box.screen.y) > 3;
      const ids = moved
        ? schematicIdsInRectangle(
            doc,
            selectableIds,
            box.start,
            point(e, false),
            { ...measuredSelectionBounds(), outlineIds },
          )
        : box.clickId
          ? [box.clickId]
          : [];
      onSelection(
        applySelection(box.previous, ids, box.mode).filter((id) => selectableIds.has(id)),
      );
    }
    // Core publication can synchronously render a new document. Clear the
    // completed gesture first so that render cannot retain the old preview and
    // then render again solely to release it. Submit the captured exact pose.
    cancelGesture();
    if (commitPreview) submitMotion(commitPreview);
  }
  function startAnnotation(e: React.PointerEvent, id?: string) {
    const start = point(e, false);
    setAnnotationGesture({
      start,
      end: start,
      id: id && selectableIds.has(id) ? id : undefined,
      points: [start],
    });
    capturePointer(e.pointerId);
  }
  function measuredSelectionBounds() {
    const text = new Map<string, SchematicSelectionBounds>();
    const sheetCaptions = new Map<string, SchematicSelectionBounds[]>();
    const inverse = svg.current?.getScreenCTM()?.inverse();
    if (!inverse || !svg.current) return { text, sheetCaptions };
    for (const node of svg.current.querySelectorAll<SVGGraphicsElement>(
      ':is([data-selection-id], [data-schematic-sheet-caption]):not([data-schematic-sheet-preview] *)',
    )) {
      const sheetId = node.hasAttribute('data-schematic-sheet-caption')
        ? sheetBlockAt(node)
        : undefined;
      const id = sheetId ?? node.dataset.selectionId;
      // Symbols and outlines use native geometry instead of measured bounds.
      if (!id || !selectableIds.has(id) ||
        node.matches('.part, .part-annotations, .schematic-sheet-heading, [data-schematic-sheet-block]')) continue;
      const matrix = node.getScreenCTM();
      if (!matrix || getComputedStyle(node).display === 'none') continue;
      const box = node.getBBox();
      const transform = inverse.multiply(matrix);
      const corners = [
        new DOMPoint(box.x, box.y),
        new DOMPoint(box.x + box.width, box.y),
        new DOMPoint(box.x, box.y + box.height),
        new DOMPoint(box.x + box.width, box.y + box.height),
      ].map((point) => point.matrixTransform(transform));
      const bounds = boundsRect(pointBounds(corners));
      if (sheetId) {
        const captions = sheetCaptions.get(sheetId) ?? [];
        captions.push(bounds);
        sheetCaptions.set(sheetId, captions);
      } else text.set(id, bounds);
    }
    return { text, sheetCaptions };
  }
  function annotationIdsInBounds(bounds: { x: number; y: number; width: number; height: number }) {
    const inverse = svg.current?.getScreenCTM()?.inverse();
    if (!inverse || !svg.current) return [];
    const ids = [...svg.current.querySelectorAll<SVGGraphicsElement>(
      '[data-selection-id]:not([data-schematic-sheet-preview] *)',
    )]
      .filter((node) => {
        if (!selectableIds.has(node.dataset.selectionId!)) return false;
        const box = node.getBoundingClientRect();
        const a = new DOMPoint(box.left, box.top).matrixTransform(inverse);
        const b = new DOMPoint(box.right, box.bottom).matrixTransform(inverse);
        return (
          b.x >= bounds.x &&
          a.x <= bounds.x + bounds.width &&
          b.y >= bounds.y &&
          a.y <= bounds.y + bounds.height
        );
      })
      .map((node) => node.dataset.selectionId!);
    return [...new Set(ids)].filter((id) => {
      const field = selectedField(id);
      return !field || !ids.includes(field.id);
    });
  }
  function zoomed(v: typeof view, factor: number, anchor?: Point) {
    const width = Math.max(35 * zoomScale, Math.min(700 * zoomScale, v.width * factor));
    const f = width / v.width;
    const p = anchor || { x: v.x + v.width / 2, y: v.y + (v.width * ratio) / 2 };
    return { width, x: p.x - (p.x - v.x) * f, y: p.y - (p.y - v.y) * f };
  }
  function zoom(factor: number) {
    setView((current) => zoomed(current, factor));
  }
  const menuSelection = selection.filter((id) => selectableIds.has(id));
  const moveMenuSelection = menuSelection.filter(canMove);
  const mutableMenuSelection = menuSelection.filter(canTransform);
  const menuIdle = tool === 'select' && !pickup && !drag && !wireDraft;
  const menuActions: CanvasMenuAction[] = [];
  if (menuIdle && editable && contextMenuOnBlank && agentActions)
    for (const action of agentActions) menuActions.push({ ...action, disabled: editingBlocked });
  if (menuIdle && selectedSheetPin) {
    menuActions.push({
      id: 'move',
      group: 'transform',
      label: 'Move',
      icon: Move,
      disabled: editingBlocked,
      run: () => beginPickup(true, false, [selectedSheetPin.pin.id]),
    });
  } else if (menuIdle && editable && menuSelection.length) {
    const selectedIds = new Set(menuSelection);
    const componentSelected = doc.parts.some(({ id }) => selectedIds.has(id));
    const sheetSelected = sheetBlocks.some(({ id }) => selectedIds.has(id));
    const electricalSelection =
      sheetSelected || componentSelected ||
      menuSelection.some((id) => sheetPortIds.has(id)) ||
      [doc.wires, doc.labels, doc.junctions].some((items) =>
        items.some(({ id }) => selectedIds.has(id)),
      );
    if (menuSelection.length === 1 && getComponentActions) {
      const id = selectedField(menuSelection[0])?.id ?? menuSelection[0];
      if (sheetSelected || doc.parts.some((part) => part.id === id))
        menuActions.push(...getComponentActions(id));
    }
    if (onCreateSubsheet && componentSelected && !sheetSelected)
      menuActions.push({
        id: 'create-subsheet',
        group: 'hierarchy',
        label: 'Create subsheet',
        icon: FilePlus2,
        disabled: editingBlocked || (pages?.length ?? 0) >= maxSchematicPages,
        run: () => onCreateSubsheet(menuSelection),
      });
    if (moveMenuSelection.length)
      menuActions.push({
        id: 'move',
        group: 'transform',
        label: 'Move',
        icon: Move,
        disabled: editingBlocked,
        run: () => beginPickup(false, false, moveMenuSelection),
      });
    if (electricalSelection)
      menuActions.push({
        id: 'drag',
        group: 'transform',
        label: 'Drag with connections',
        icon: Move,
        disabled: editingBlocked,
        run: () => beginPickup(true, false, moveMenuSelection),
      });
    if (
      sheetSelected || mutableMenuSelection.length > 1 ||
      [...doc.parts, ...doc.wires, ...doc.labels].some((item) =>
        mutableMenuSelection.includes(item.id),
      )
    )
      menuActions.push(
        {
          id: 'rotate',
          group: 'transform',
          label: 'Rotate selection',
          icon: RotateCw,
          disabled: editingBlocked,
          run: () => {
            onCommit(transformSelection(doc, mutableMenuSelection, 'rotate'));
          },
        },
        {
          id: 'mirror-horizontal',
          group: 'transform',
          label: 'Mirror horizontally',
          icon: FlipHorizontal2,
          disabled: editingBlocked,
          run: () => {
            onCommit(transformSelection(doc, mutableMenuSelection, 'mirrorY'));
          },
        },
        {
          id: 'mirror-vertical',
          group: 'transform',
          label: 'Mirror vertically',
          icon: FlipVertical2,
          disabled: editingBlocked,
          run: () => {
            onCommit(transformSelection(doc, mutableMenuSelection, 'mirrorX'));
          },
        },
      );
    if (onDelete && mutableMenuSelection.some((id) => selectedField(id)?.field !== 'Sheetname'))
      menuActions.push({
        id: 'delete',
        group: 'remove',
        label: 'Delete selection',
        icon: Trash2,
        destructive: true,
        disabled: editingBlocked,
        run: () => onDelete(mutableMenuSelection),
      });
  }
  if (!menuIdle)
    menuActions.push({
      id: 'cancel',
      group: 'tool',
      label: 'Cancel tool',
      icon: X,
      run: () => {
        cancelGesture();
        updateWireDraft(null);
        pendingWire.current = null;
        setTool('select');
      },
    });
  if (menuIdle && !menuSelection.length && !selectedSheetPin)
    menuActions.push(
      ...(editable
        ? ([
            {
              id: 'drag-mode',
              group: 'geometry',
              label: 'Drag with connections',
              icon: Move,
              disabled: editingBlocked,
              run: () => setTool('drag'),
            },
            {
              id: 'simplify-wires',
              group: 'geometry',
              label: 'Simplify wires',
              icon: Scan,
              disabled: editingBlocked,
              run: () => {
                onCommit(simplifyWires(doc));
              },
            },
          ] satisfies CanvasMenuAction[])
        : []),
      { id: 'fit', group: 'view', label: 'Fit to canvas', icon: Maximize, run: fit },
      { id: 'zoom-in', group: 'view', label: 'Zoom in', icon: Plus, run: () => zoom(0.8) },
      { id: 'zoom-out', group: 'view', label: 'Zoom out', icon: Minus, run: () => zoom(1.2) },
      {
        id: 'export',
        group: 'export',
        label: 'Export image',
        icon: ImageDown,
        disabled: exporting,
        run: exportImage,
      },
      {
        id: 'select-all',
        group: 'selection',
        label: 'Select all',
        icon: Scan,
        disabled: !editable || editingBlocked || !selectableIds.size,
        run: () => onSelection([...selectableIds]),
      },
    );
  return (
    <div
      ref={surface}
      className={`canvas-wrap tool-${ruleTargetPicker ? 'rule-target' : tool}${panning ? ' is-panning' : ''}`}
      data-schematic-theme={darkCanvas ? 'dark' : 'light'}
      style={
        {
          '--schematic-selection-tone': darkCanvas ? '#ffffff' : '#000000',
          '--schematic-selection-ink': darkCanvas ? '#66b3ff' : '#1d4ed8',
          cursor: !panning && (drag?.blocked || pickup?.blocked) ? 'not-allowed' :
            ruleTargetPicker && !panning ? 'var(--rule-target-cursor, default)' : undefined,
        } as React.CSSProperties
      }
      data-probe-kind={canProbe && !panning ? probeHover?.kind : undefined}
    >
      <svg
        ref={svg}
        data-testid="schematic-canvas"
        data-motion-pending={motion ? true : undefined}
        data-wire-undo={tool === 'wire' && wireDraft ? true : undefined}
        data-wire-redo={tool === 'wire' && wireDraftRedo.current.length ? true : undefined}
        data-pointer-focus={pointerFocused || undefined}
        data-rule-target-pick={ruleTargetPicker ? true : undefined}
        data-move-preview={pickup ? (pickup.connected ? 'drag' : 'move') : undefined}
        aria-label="Schematic canvas"
        tabIndex={0}
        viewBox={viewport.initial}
        onPointerDownCapture={(e) => {
          viewport.flush();
          if (!active || hasOpenOverlay()) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          setPointerFocused(true);
          e.currentTarget.focus({ preventScroll: true });
          pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
          pointerInside.current = true;
          if (editingBlocked && e.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (ruleTargetPicker && e.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            if (pointerId.current !== null || !e.isPrimary) return;
            ruleTargetPress.current = {
              picker: ruleTargetPicker,
              circuit: doc,
              pointerId: e.pointerId,
              position: { x: e.clientX, y: e.clientY },
              partId:
                e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(e.target instanceof Element)
                  ? undefined
                  : ruleTargetAt(e.target),
            };
            capturePointer(e.pointerId);
            return;
          }
          if (pickupRef.current && e.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            probeClick.current = null;
            finishPickup(movesSheetBlock(pickupRef.current) ? point(e) : undefined);
            return;
          }
          const target = canProbe && e.button === 0 ? probeTarget(e) : null;
          probeClick.current =
            target && pointerId.current === null
              ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, target }
              : null;
        }}
        onPointerUpCapture={(e) => {
          const press = ruleTargetPress.current;
          if (press?.pointerId === e.pointerId && e.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            cancelGesture();
            if (
              active &&
              !editingBlocked &&
              !hasOpenOverlay() &&
              ruleTargetPicker === press.picker &&
              doc === press.circuit &&
              press.partId &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.shiftKey &&
              !e.altKey &&
              Math.hypot(e.clientX - press.position.x, e.clientY - press.position.y) <= 3 &&
              ruleTargetAt(document.elementFromPoint(e.clientX, e.clientY)) === press.partId
            )
              ruleTargetPicker.select(press.partId);
            return;
          }
          const click = probeClick.current;
          probeClick.current = null;
          if (
            canProbe &&
            click?.pointerId === e.pointerId &&
            Math.hypot(e.clientX - click.x, e.clientY - click.y) <= 3
          )
            onProbe?.(click.target);
        }}
        onPointerDown={down}
        onDoubleClick={(e) => {
          if (!active || ruleTargetPicker || hasOpenOverlay()) return;
          if (tool === 'wire') {
            finishWire(wirePoint(e), true);
            return;
          }
          if (
            !editable ||
            editingBlocked ||
            pickupRef.current ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.shiftKey
          )
            return;
          // Pointer capture can deliver the double-click to the canvas.
          const hit = document.elementFromPoint(e.clientX, e.clientY);
          if (hit?.closest('[data-schematic-sheet-pin]')) return;
          const sheetId = hit && svg.current?.contains(hit) ? sheetBlockAt(hit) : undefined;
          if (tool === 'select' && sheetId) {
            onOpenSheet?.(sheetId);
            return;
          }
          const id =
            (e.target as Element).closest<SVGElement>('[data-selection-id]')?.dataset.selectionId ??
            hovered()?.id;
          if (id && selectableIds.has(id)) onProperties?.(id);
        }}
        onKeyDown={(e) => {
          if (
            !active ||
            hasOpenOverlay() ||
            e.nativeEvent.isComposing ||
            e.nativeEvent.keyCode === 229
          )
            return;
          viewport.flush();
          const key = e.key.toLowerCase();
          if (ruleTargetPicker) {
            if (
              (!e.altKey && !e.ctrlKey && !e.metaKey && ['a', 'v'].includes(key)) ||
              (isCommandModifier(e) && ['a', 'c', 'd', 'v', 'x', 'y', 'z'].includes(key))
            ) {
              e.preventDefault();
              e.stopPropagation();
            }
            return;
          }
          const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
          const currentPickup = pickupRef.current;
          if (
            e.key === 'Escape' &&
            (currentPickup || drag || box || pan.current || annotationGesture || sheetGestureRef.current)
          ) {
            e.preventDefault();
            e.stopPropagation();
            cancelGesture();
            return;
          }
          // A held pointer owns its preview until release or cancellation.
          if (dragRef.current || sheetGestureRef.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            (highlight || taggedSymbols.size) &&
            plain &&
            !e.shiftKey &&
            !e.repeat &&
            !e.defaultPrevented &&
            (e.code === 'Space' || key === ' ')
          ) {
            const symbols = highlight?.symbols ?? taggedSymbols;
            const target = highlightedDrawingView(
              e.currentTarget,
              '[data-selection-id], [data-schematic-path]',
              (node) => {
                const id = node.dataset.selectionId;
                const member = id && (symbols.has(id) || highlight?.markers.has(id));
                if (!member && node.dataset.schematicPath === undefined) return false;
                return !node.closest('[data-schematic-sheet-preview]');
              },
              32,
            );
            if (target) {
              e.preventDefault();
              e.stopPropagation();
              fittedKey.current = fitKey;
              setView(target);
              return;
            }
          }
          if (e.key === 'Shift' && tool === 'wire') {
            if (!e.repeat) refreshWireCursor(true);
            return;
          }
          if (editable && plain && !e.shiftKey && (key === 'm' || key === 'g')) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) beginPickup(key === 'g');
            return;
          }
          if (currentPickup) {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) finishPickup();
              return;
            }
            if (plain && ['r', 'x', 'y'].includes(key)) {
              e.preventDefault();
              e.stopPropagation();
              if (
                !e.repeat && !currentPickup.sheetPin &&
                !currentPickup.ids.some((id) => sheetPortIds.has(id))
              )
                updatePickup({
                  ...currentPickup,
                  operations: [
                    ...currentPickup.operations,
                    key === 'r'
                      ? e.shiftKey
                        ? 'rotateReverse'
                        : 'rotate'
                      : key === 'x'
                        ? 'mirrorY'
                        : 'mirrorX',
                  ],
                  axis:
                    key === 'r'
                      ? currentPickup.axis === 'x'
                        ? 'y'
                        : currentPickup.axis === 'y'
                          ? 'x'
                          : null
                      : currentPickup.axis,
                });
              return;
            }
            if (plain && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
              e.preventDefault();
              e.stopPropagation();
              updatePickup({
                ...currentPickup,
                target: pickupTarget(
                  {
                    x:
                      currentPickup.target.x +
                      (e.key === 'ArrowLeft' ? -1.27 : e.key === 'ArrowRight' ? 1.27 : 0),
                    y:
                      currentPickup.target.y +
                      (e.key === 'ArrowUp' ? -1.27 : e.key === 'ArrowDown' ? 1.27 : 0),
                  },
                  currentPickup,
                ),
              });
              return;
            }
            if (['v', 'h', 'w', 'a', 'e', 'delete', 'backspace'].includes(key)) cancelGesture();
            if (isCommandModifier(e) && ['a', 'c', 'd', 'v', 'x'].includes(key)) cancelGesture();
            if (isCommandModifier(e) && (key === 'z' || key === 'y')) {
              e.preventDefault();
              e.stopPropagation();
              cancelGesture();
              return;
            }
          }
          if (e.key === 'Escape' && tool === 'wire') {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            const drawingWire = wireDraftRef.current !== null;
            updateWireDraft(null);
            pendingWire.current = null;
            if (!drawingWire) setTool('select');
            return;
          }
          if (
            isCommandModifier(e) &&
            !e.altKey &&
            (key === 'z' || (key === 'y' && !e.shiftKey)) &&
            tool === 'wire' &&
            (wireDraftRef.current || wireDraftRedo.current.length)
          ) {
            e.preventDefault();
            e.stopPropagation();
            if (editingBlocked || e.repeat) return;
            if (e.shiftKey || key === 'y') {
              const next = wireDraftRedo.current.pop();
              if (next) {
                updateWireDraft(next, true);
                setVertical(next.vertical);
                setCursor(next.points.at(-1) ?? null);
              }
            } else backtrackWire();
            return;
          }
          if (plain && !e.shiftKey && key === 'w') {
            e.preventDefault();
            e.stopPropagation();
            if (editingBlocked || e.repeat || (tool === 'wire' && wireDraftRef.current)) return;
            try {
              cancelGesture();
              const start =
                pointerInside.current && pointerPosition.current
                  ? wirePoint(pointerPosition.current)
                  : null;
              if (start) createSchematicWireDraft(start, vertical);
              if (tool === 'wire') {
                updateWireDraft(start ? createSchematicWireDraft(start, vertical) : null);
                setCursor(start);
              } else {
                pendingWire.current = start;
                setTool('wire');
              }
            } catch (error) {
              onError?.((error as Error).message);
            }
            return;
          }
          if (tool === 'wire' && (e.key === 'Backspace' || e.key === 'Delete')) {
            e.preventDefault();
            e.stopPropagation();
            if (!plain || e.shiftKey || editingBlocked || e.repeat) return;
            backtrackWire();
            return;
          }
          if (
            isCommandModifier(e) &&
            !e.altKey &&
            e.key.toLowerCase() === 'a' &&
            (editable || tool === 'annotate')
          ) {
            e.preventDefault();
            e.stopPropagation();
            onSelection(applySelection([], [...selectableIds], 'replace'));
            return;
          }
          if (e.key === 'Enter' && tool === 'annotate' && selection.length) {
            e.preventDefault();
            annotationController.current?.select(selection.filter((id) => selectableIds.has(id)));
          }
          if (
            editable &&
            plain &&
            !editingBlocked &&
            selection.length &&
            selection.every((id) => selectableIds.has(id)) &&
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
          ) {
            e.preventDefault();
            e.stopPropagation();
            const ids = selection.filter(canMove);
            if (!ids.length) return;
            const connected = tool === 'drag' || movesWithConnections(ids);
            try {
              submitMotion(
                moveSelection(
                  doc,
                  ids,
                  {
                    x: e.key === 'ArrowLeft' ? -1.27 : e.key === 'ArrowRight' ? 1.27 : 0,
                    y: e.key === 'ArrowUp' ? -1.27 : e.key === 'ArrowDown' ? 1.27 : 0,
                  },
                  connected,
                  isOwnedCircuit(doc),
                ),
              );
            } catch (error) {
              if (!blockedSheetMove(error, { ids, connected })) onError?.((error as Error).message);
            }
          }
          if (plain && !e.shiftKey && e.key === '/' && tool === 'wire') {
            e.preventDefault();
            e.stopPropagation();
            if (!editingBlocked && !e.repeat) {
              const current = wireDraftRef.current;
              if (current) {
                const next = toggleSchematicWirePosture(current);
                updateWireDraft(next);
                setVertical(next.vertical);
              } else setVertical((v) => !v);
            }
            return;
          }
          if (plain && key === 'r' && tool === 'place') {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) {
              const rotation = (placementRotation + (e.shiftKey ? 270 : 90)) % 360;
              setPlacementRotation(rotation);
              if (pointerInside.current && pointerPosition.current && !pan.current) {
                const next = placementPoint(pointerPosition.current, rotation);
                setCursor(next);
                onPosition(next);
              }
            }
          }
          if (editable && plain && ['r', 'x', 'y'].includes(key) && !currentPickup) {
            e.preventDefault();
            e.stopPropagation();
            const ids = actionSelection();
            if (!editingBlocked && ids.length && !e.repeat) {
              onSelection(ids);
              onCommit(
                transformSelection(
                  doc,
                  ids,
                  key === 'r'
                    ? e.shiftKey
                      ? 'rotateReverse'
                      : 'rotate'
                    : key === 'x'
                      ? 'mirrorY'
                      : 'mirrorX',
                ),
              );
            }
            return;
          }
          if (editable && plain && !e.shiftKey && key === 'e') {
            e.preventDefault();
            e.stopPropagation();
            const ids = selectedSheetPin ? [selectedSheetPin.pin.id] : actionSelection(() => true);
            if (!editingBlocked && ids.length && !e.repeat) onProperties?.(ids.at(-1)!);
            return;
          }
          if (editable && plain && !e.shiftKey && (e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault();
            e.stopPropagation();
            const ids = actionSelection();
            if (!editingBlocked && ids.length && !e.repeat) onDelete?.(ids);
            return;
          }
          if (plain && e.key === 'Enter' && tool === 'wire') {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) finishWire(cursor);
            return;
          }
        }}
        onKeyUp={(e) => {
          if (e.key === 'Shift' && !hasOpenOverlay() && !e.nativeEvent.isComposing)
            refreshWireCursor(e.shiftKey);
        }}
        onPointerMove={move}
        onPointerEnter={(e) => {
          pointerInside.current = true;
          pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
          if (placingMarker) setCursor(point(e));
          updateRuleTargetCursor(e);
        }}
        onPointerLeave={(e) => {
          pointerInside.current = false;
          pointerPosition.current = { clientX: e.clientX, clientY: e.clientY };
          surface.current?.style.removeProperty('--rule-target-cursor');
          setProbeHover(null);
          if (placingMarker || tool === 'place-sheet') setCursor(null);
        }}
        onPointerUp={up}
        onPointerCancel={cancelGesture}
        onLostPointerCapture={(e) => {
          if (pointerId.current === e.pointerId) cancelGesture();
        }}
        onBlur={(event) => {
          setPointerFocused(false);
          // The canvas menu temporarily owns focus during a pickup. Its
          // cancellation action, rather than opening the menu, ends the tool.
          if (!(
            event.relatedTarget instanceof Element &&
            event.relatedTarget.closest('.canvas-context-menu')
          ))
            cancelGesture();
        }}
        onWheel={(e) => {
          if (sheetGestureRef.current || e.deltaY === 0) return;
          // A second wheel event can arrive before a deferred React commit.
          // Publish the exact viewport before mapping its next pointer anchor.
          const next = zoomed(view, e.deltaY > 0 ? 1.1 : 0.9, point(e, false));
          viewport.zoom(next);
          flushSync(() => setView(next));
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          {/* Center each dot inside its tile so the pattern does not clip it. */}
          <pattern
            id={gridId}
            x={-gridSpacing / 2}
            y={-gridSpacing / 2}
            width={gridSpacing}
            height={gridSpacing}
            patternUnits="userSpaceOnUse"
          >
            <circle
              cx={gridSpacing / 2}
              cy={gridSpacing / 2}
              r={Math.min(0.14, gridSpacing * 0.08)}
              fill="var(--grid-dot)"
            />
          </pattern>
        </defs>
        <DrawingSurface.Provider value={drawingSurface}>
          <DrawingGrid spacing={grid ? gridSpacing : 0}>
            <rect
              data-schematic-background
              data-vector-ink
              x={view.x}
              y={view.y}
              width={view.width}
              height={view.width * ratio}
              fill={grid ? `url(#${gridId})` : 'var(--canvas)'}
            />
          </DrawingGrid>
        </DrawingSurface.Provider>
        {(highlight || taggedSymbols.size > 0) && (
          <rect
            data-export-exclude
            data-highlight-dimming=""
            x={view.x}
            y={view.y}
            width={view.width}
            height={view.width * ratio}
            fill="#101820"
            opacity={0.06}
            pointerEvents="none"
          />
        )}
        {layers.symbols && drawingSheetBlocks.length > 0 && (
          <SchematicPageDrawing
            parentId={doc.id}
            pages={showSubsheetPreviews ? pages : undefined}
            blocks={drawingSheetBlocks}
            pixelsPerUnit={canvasWidth / view.width}
            selection={selection}
            renderResizeHandles={renderResizeHandles}
            onOpen={active && !editingBlocked && tool === 'select' ? onOpenSheet : undefined}
          />
        )}
        <DrawingSurface.Provider value={organizing ? null : drawingSurface}>
          {measured && (
            <SchematicDrawing
              drawing={drawing}
              libraries={doc.libraries}
              junctions={drawingJunctions}
              selection={selection}
              layers={layers}
              hitPadding={hitPadding}
              outlineHits={outlineIds.size > 0}
              offset={offset}
              onPointerDown={beginRetained}
              onPinPointerDown={pinPointerDownRetained}
            />
          )}
        </DrawingSurface.Provider>
        {layers.symbols && (
          <SchematicSheetPinMarks blocks={drawingSheetBlocks} selectedPinId={selectedSheetPin?.pin.id} />
        )}
        <SchematicSheetCaptions
          blocks={layers.symbols ? drawingSheetBlocks : []}
          ports={layers.labels ? drawingSheetPorts : []}
          selection={selection}
          selectedPinId={selectedSheetPin?.pin.id}
          pinMoveBlocks={canAdjustSheets ? selectablePinBlocks : undefined}
          selectablePorts={editable || tool === 'annotate' ? selectableIds : undefined}
          nameGuideIds={pickup?.ids ?? (dragDrawing ? drag?.ids : undefined)}
        />
        {canAdjustSheets && !sheetGesture && (
          <SchematicSheetPinHits blocks={sheetBlocks} selectableIds={selectablePinBlocks} />
        )}
        {(drag?.moved || pickup) &&
          fieldDragLinks(
            drawing,
            (pickup?.ids ?? drag?.ids ?? []).filter((id) => selectableIds.has(id)),
            offset,
          ).map((link) => (
            <line
              key={link.id}
              data-export-exclude
              data-testid="field-owner-guide"
              x1={link.from.x}
              y1={link.from.y}
              x2={link.to.x}
              y2={link.to.y}
              stroke="var(--schematic-guide)"
              {...pointerGuideStroke}
              pointerEvents="none"
            />
          ))}
        <RuleCheckMarker
          location={showRuleMarker ? ruleFocus?.location : undefined}
          radius={(view.width / canvasWidth) * 8}
        />
        {box && (
          <rect
            data-export-exclude
            data-testid="schematic-selection-box"
            data-crossing={box.end.x < box.start.x}
            x={Math.min(box.start.x, box.end.x)}
            y={Math.min(box.start.y, box.end.y)}
            width={Math.abs(box.end.x - box.start.x)}
            height={Math.abs(box.end.y - box.start.y)}
            fill="var(--selection-area)"
            stroke="var(--selection-edge)"
            {...pointerGuideStroke}
            pointerEvents="none"
          />
        )}
        {wireDraft && (
          <path
            data-export-exclude
            data-testid="schematic-wire-preview"
            data-wire-start={`${wireDraft.points[0].x},${wireDraft.points[0].y}`}
            data-wire-waypoints={wireDraft.checkpoints.length}
            d={wirePreview.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')}
            fill="none"
            stroke="var(--accent)"
            {...pointerGuideStroke}
            strokeLinecap="butt"
            strokeLinejoin="miter"
          />
        )}
        {tool === 'place' && cursor && (
          <g
            data-export-exclude
            opacity="0.55"
            transform={`translate(${cursor.x} ${cursor.y}) rotate(${-placementRotation})`}
            color="var(--symbol)"
          >
            <SymbolGraphic library={placementLibrary} unit={placement?.unit} />
          </g>
        )}
        {tool === 'place-sheet' && cursor && (
          <g data-export-exclude className="schematic-sheets" opacity="0.55" pointerEvents="none">
            <rect
              data-testid="schematic-sheet-placement-preview"
              className="schematic-sheet-frame"
              x={cursor.x}
              y={cursor.y}
              {...emptySheetSize}
            />
          </g>
        )}
        {placingMarker && markerPreviewAt && (
          <SchematicMarkerPreview kind={tool} position={markerPreviewAt} />
        )}
        {cursor && !markerPreviewAt && (placingMarker || tool === 'place' || tool === 'wire') && (
          <g data-export-exclude stroke="var(--accent)" strokeWidth="0.12">
            <path d={`M ${cursor.x - 2} ${cursor.y} h 4 M ${cursor.x} ${cursor.y - 2} v 4`} />
          </g>
        )}
        {annotationGesture && (
          <g
            data-annotation-overlay="true"
            className={annotationMode === 'element' ? undefined : 'annotation-gesture'}
            pointerEvents="none"
          >
            {annotationMode === 'element' ? (
              <rect
                data-export-exclude
                data-testid="schematic-annotation-selection-box"
                data-crossing={annotationGesture.end.x < annotationGesture.start.x}
                x={Math.min(annotationGesture.start.x, annotationGesture.end.x)}
                y={Math.min(annotationGesture.start.y, annotationGesture.end.y)}
                width={Math.abs(annotationGesture.end.x - annotationGesture.start.x)}
                height={Math.abs(annotationGesture.end.y - annotationGesture.start.y)}
                fill="var(--selection-area)"
                stroke="var(--selection-edge)"
                {...pointerGuideStroke}
                pointerEvents="none"
              />
            ) : annotationMode === 'freehand' ? (
              <polyline points={annotationGesture.points.map((p) => p.x + ',' + p.y).join(' ')} />
            ) : (
              <rect
                x={Math.min(annotationGesture.start.x, annotationGesture.end.x)}
                y={Math.min(annotationGesture.start.y, annotationGesture.end.y)}
                width={Math.abs(annotationGesture.end.x - annotationGesture.start.x)}
                height={Math.abs(annotationGesture.end.y - annotationGesture.start.y)}
              />
            )}
          </g>
        )}
      </svg>
      <CanvasPlanarScale unitsPerPixel={view.width / canvasWidth} label="Schematic scale" />
      <CanvasAnnotations
        ref={annotationController}
        svg={svg}
        doc={doc}
        active={active && !editingBlocked && tool === 'annotate'}
        sessionId={annotationSessionId}
        annotations={annotations}
        onChange={onAnnotationsChange}
        onAdd={onAnnotationAdd}
        onSelection={onSelection}
        selectionIds={selection}
        selectableIds={selectableIds}
        view={view}
        ratio={ratio}
        mode={annotationMode}
        onMode={setAnnotationMode}
        onExit={() => setTool('select')}
      />
      <CanvasContextMenu
        target={svg}
        promptSubmenu={{
          group: 'agent',
          label: 'Agent',
          icon: Sparkles,
          maxLength: 1600,
        }}
        active={active && !ruleTargetPicker && !sheetGesture}
        identity={doc}
        onError={(message) => onError?.(message)}
        onOpen={(target, position) => {
          const element = target instanceof Element ? target : null;
          setContextMenuOnBlank(position
            ? element === svg.current || !!element?.closest('[data-schematic-background]')
            : selection.length === 0);
          if (
            !editable ||
            editingBlocked ||
            pickupRef.current ||
            dragRef.current ||
            wireDraftRef.current
          )
            return;
          const id = element?.closest<SVGElement>('[data-selection-id]')?.dataset.selectionId;
          if (id && (selectableIds.has(id) || selectableSheetPins.has(id)) && !selection.includes(id))
            onSelection([id]);
        }}
        actions={menuActions}
      />
    </div>
  );
}
