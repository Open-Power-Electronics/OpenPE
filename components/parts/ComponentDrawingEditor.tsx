'use client';

import { PadDrillGraphic } from '../layout/PadDrillGraphic';
import {
  lazy,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import {
  RectangleHorizontal,
  Circle,
  Spline,
  Minus,
  Square,
  X,
  Plus,
  Save,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import { pinPositions, type Circuit, type Point } from '@/lib/circuit';
import type { Project } from '@/lib/project/model';
import { projectSchematicPages, projectSchematicSymbols } from '@/lib/kicad/project';
import type { BoardLine, CopperLayer, Footprint } from '@/lib/pcb/board';
import type { FootprintSource } from '@/lib/pcb/sync';
import { footprintModels } from '@/lib/pcb/models';
import { pcbLayerColor, pcbPadBodyLayers, pcbPadSilkscreenDisplayLayers } from '@/lib/pcb/display';
import { symbolRole, symbolRoles } from '@/lib/schematic/symbol-role';
import { loadLibraryFootprint } from '@/lib/library/package';
import { projectFootprintSource } from '@/lib/library/project-assets';
import { pcbPadPath } from '@/lib/pcb/geometry';
import {
  readLibrarySymbolDrawing,
  readSymbolDrawing,
  symbolPinShapes,
  symbolPinTypes,
  type SymbolDrawing,
  type SymbolDrawingGraphic,
} from '@/lib/schematic/symbol-drawing';
import {
  readLibraryFootprintDrawing,
  readFootprintDrawing,
  validFootprintArc,
  type FootprintDrawing,
  type FootprintDrawingInput,
} from '@/lib/footprint-drawing';
import { layoutGridMetrics } from '@/lib/drawing-grid';
import {
  DrawingHistoryTools,
  DrawingVisibilityRows,
  DrawingVisualizationTabs,
  DrawingWorkspace,
  drawingPrecision,
  type DrawingDockSizing,
} from './DrawingChrome';
import GridDensityControl, { type GridDensitySettings, type GridView } from '../GridDensityControl';
import Select from '../Select';
import DeferredDialog from '../DeferredDialog';
import Dialog, { DialogSummary } from '../Dialog';
import FooterAction from '../FooterAction';
import { ProjectFootprintPreview } from './FootprintIdentity';
import type { FootprintDetail } from '../library/LibraryChooser';
import SymbolPreview from '../library/SymbolPreview';
import QuantityInput from '../QuantityInput';
import { PropertyGrid } from '../layout/LayoutPropertyFields';
import PCBGraphic from '../layout/PCBGraphic';
import SidebarToggle, { SplitEditorIcon } from '../SidebarToggle';
import WorkspaceDivider from '../WorkspaceDivider';
import { guardButtonActivation } from '../button-activation';
import { editorShortcutKeys } from '../editor-shortcuts';
import { initialEditorPanes, selectEditor, setEditorSidebar, sidebarShown, type EditorPane } from '../editor-panes';
import CanvasCoordinates, { createCanvasCoordinates } from '../CanvasCoordinates';
import CanvasPlanarScale from '../CanvasPlanarScale';
import { pointerGuideStroke } from '../pointer-guide-stroke';
import { PinStroke } from '../schematic/SymbolGraphic';
import {
  FootprintIcon,
  ImportDrawingIcon,
  ModelIcon,
  PlaceDrawingIcon,
  PlacementOriginIcon,
  SymbolIcon,
  SymbolPinIcon,
} from '../EditorIcons';
import { drawingModes, drawingTabForView, type DrawingTab } from './component-drawing-modes';
import type { EditorView } from '../EditorViewSwitch';
import {
  defaultDrawingPresentation,
  footprintLayers,
  footprintObjects,
  symbolVisibility,
  type DrawingPresentation,
} from './component-drawing-presentation';
import { useComponentStepDrawing } from './useComponentStepDrawing';
import {
  drawingBounds,
  repeatedTerminals,
  translateDrawingSelection,
} from './component-drawing-geometry';
import styles from './ComponentDrawingEditor.module.css';
import { isCommandModifier, projectSaveShortcut } from '@/lib/command-modifier';
import {
  catalogSource,
  onlineFootprintLibrary,
  partFootprint,
  propertyValue,
  type SymbolDetail,
} from '@/lib/library/catalog';

const LibraryChooser = lazy(() => import('../library/LibraryChooser'));
const referenceOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
type Tab = 'symbol' | 'footprint';
type CatalogDrawing = { label: string; name: string } & (
  | { kind: 'symbol'; drawing: SymbolDrawing; referencePrefix: string }
  | { kind: 'footprint'; drawing: FootprintDrawing }
);
type ImportedFootprint = {
  source: FootprintSource;
  referencePoints: FootprintDrawingInput['referencePoints'];
};
type DrawingTool = 'rectangle' | 'circle' | 'arc' | 'line' | 'pin' | 'pad';
type Tool = 'select' | DrawingTool;
type Selection = { kind: 'graphic' | 'pin' | 'pad'; index: number } | null;
type Drawings = { symbol: SymbolDrawing; footprint: FootprintDrawing };
const emptyDrawings = (): Drawings => ({
  symbol: { graphics: [], pins: [] },
  footprint: { pads: [], graphics: [] },
});
const fieldLabels: Record<string, string> = {
  'Pin number': 'Number',
  'Pin name': 'Name',
  'Pin X': 'X',
  'Pin Y': 'Y',
  'Pin length': 'Length',
  'Pin direction (°)': 'Direction',
  'Electrical type': 'Type',
  'Pin shape': 'Shape',
  'Pin visibility': 'Visibility',
  'Pad number': 'Number',
  'Pad X': 'X',
  'Pad Y': 'Y',
  'Pad rotation': 'Rotation',
  'Pad type': 'Type',
  'Pad shape': 'Shape',
  'Stroke width': 'Stroke',
  'Arc midpoint X': 'Mid X',
  'Arc midpoint Y': 'Mid Y',
  'Anchor diameter': 'Diameter',
  'Drill offset X': 'Offset X',
  'Drill offset Y': 'Offset Y',
};
const optionNames: Record<string, string> = {
  smd: 'SMD',
  thru_hole: 'Through-hole',
  np_thru_hole: 'Non-plated hole',
  rect: 'Rectangle',
  roundrect: 'Rounded rectangle',
  tri_state: 'Tri-state',
  non_logic: 'Non-logic',
};
function displayOption(label: string, value: string) {
  if (label === 'Pin direction (°)') return value + '°';
  if (label === 'Layer') return value;
  return optionNames[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
}
const toolIcons = {
  rectangle: RectangleHorizontal,
  circle: Circle,
  arc: Spline,
  line: Minus,
  pin: SymbolPinIcon,
  pad: Square,
};
const toolHints: Record<DrawingTool, string> = {
  rectangle: 'Drag a rectangle or click two corners',
  circle: 'Drag a radius or click center and edge',
  arc: 'Click start, a point on the arc, then end',
  line: 'Drag a line or click two endpoints',
  pin: 'Click to place a pin',
  pad: 'Click to place a pad',
};
const arrayStep = (tab: Tab) => (tab === 'symbol' ? { x: 0, y: 2.54 } : { x: 2.54, y: 0 });
const fineGridOptions = [0.01, 0.05, 0.1, 0.25];
type DrawingBasis = { project: Project; schematic: Circuit; revision: string };
type DrawingAction = 'save' | 'place';
type SavedDrawing = {
  kind: DrawingTab;
  id: string;
  revision: string;
  modelIndex?: number;
  modelPath?: string;
  companionId?: string;
};
type PlanarBaseline = {
  drawing: Drawings[Tab];
  name: string;
  position: Point;
};
type PlanarDraft = {
  baseline: PlanarBaseline;
  position: Point;
  tool: Tool;
  picked: Selection;
  extent: number;
  center: Point;
  history: Drawings[];
  future: Drawings[];
  invalid: Record<string, string>;
  copies: number;
  spacing: Point;
};

const blankComponentName = { value: '', edited: false };

function nextComponentNumber(project: Project) {
  let highest = 0n;
  function include(match: RegExpMatchArray | null) {
    if (!match) return;
    const number = BigInt(match[1]);
    if (number > highest) highest = number;
  }
  for (const { circuit } of projectSchematicPages(project))
    for (const id of Object.keys(circuit.libraries))
      include(id.match(/^OpenPE:Comp([1-9]\d*)_[0-9a-f-]{36}$/i));
  for (const footprint of project.pcb?.footprints ?? []) {
    include(footprint.libraryId.match(/^OpenPE:Comp([1-9]\d*)$/i));
    for (const model of footprint.models ?? [])
      include(model.path.match(/^\$\{KIPRJMOD\}\/models\/Comp([1-9]\d*)-[0-9a-f]{64}\.step$/i));
  }
  return highest + 1n;
}

function componentFileStem(name: string) {
  return name.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[^A-Za-z0-9]+/, '');
}
const initialPlanarDraft = (tab: Tab): PlanarDraft => {
  const position = { x: 50, y: 50 };
  return {
    baseline: {
      drawing: emptyDrawings()[tab],
      name: '',
      position,
    },
    position,
    tool: 'select',
    picked: null,
    extent: 20,
    center: { x: 0, y: 0 },
    history: [],
    future: [],
    invalid: {},
    copies: 1,
    spacing: arrayStep(tab),
  };
};

export type ComponentDrawingHandle = {
  toggleSidebar: () => void;
  toggleSplit: () => void;
  switchToProjectView: () => void;
  draftRevision: () => number | null;
  prepareProjectSave: (signal?: AbortSignal) => Promise<void>;
};

type DrawingProps = {
  ref?: Ref<ComponentDrawingHandle>;
  project: Project;
  schematic: Circuit;
  fileId?: string;
  capabilityHost: CapabilityHost;
  revision: string;
  initialTab: DrawingTab;
  onTabChange?: (tab: DrawingTab) => void;
  gridSettings: Record<GridView, GridDensitySettings>;
  presentationRef?: RefObject<DrawingPresentation>;
  visible?: boolean;
  savedRevision?: string;
  onPendingChange?: (pending: boolean) => void;
  onSaveProject: (saveAs?: boolean) => Promise<unknown>;
  onRevertProject?: () => void;
  canRevertProject?: boolean;
  sidebar?: {
    visible: boolean;
    onToggle: () => void;
    sizing: DrawingDockSizing;
  };
  drawingToggle: ReactNode;
  onClose: (view?: EditorView) => void;
  onApplied: (kind: DrawingTab, id?: string) => void;
};

// Both panes edit the same component. Only the focused pane handles project commands.
function useDrawingSession({
  project, schematic, revision, initialTab, onTabChange, sidebar, presentationRef,
  fileId, visible = true, gridSettings, onPendingChange,
}: DrawingProps) {
  const [panes, setPanes] = useState(() => initialEditorPanes(drawingModes[initialTab].editor));
  useLayoutEffect(() => onTabChange?.(drawingTabForView[panes.view]), [panes.view, onTabChange]);
  function propertiesShown(kind: DrawingTab) {
    if (!panes.right && sidebar) return sidebar.visible;
    return sidebarShown(panes, drawingModes[kind].editor);
  }
  function toggleProperties(kind: DrawingTab) {
    if (!panes.right && sidebar) return sidebar.onToggle();
    const mode = drawingModes[kind].editor;
    setPanes((current) => setEditorSidebar(current, mode, !sidebarShown(current, mode)));
  }
  const [bases, setBases] = useState(() => {
    const basis = { project, schematic, revision };
    return { symbol: basis, footprint: basis, step: basis };
  });
  const [saved, setSaved] = useState<Partial<Record<DrawingTab, string>>>({});
  const [accepted, setAccepted] = useState<SavedDrawing[]>([]);
  const [drawings, setDrawings] = useState(emptyDrawings);
  const [targets, setTargets] = useState({ symbol: '', footprint: '' });
  const [catalogSources, setCatalogSources] = useState({ symbol: '', footprint: '' });
  const [importedFootprint, setImportedFootprint] = useState<ImportedFootprint>();
  const [pairedFootprint, setPairedFootprint] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [componentName, setComponentName] = useState(blankComponentName);
  const [componentNumber, setComponentNumber] = useState(() => nextComponentNumber(project));
  const [prefix, setPrefix] = useState('U');
  const [savedModelName, setSavedModelName] = useState('');
  const [confirmNew, setConfirmNew] = useState(false);
  const [projectSaving, setProjectSaving] = useState(false);
  const [planar, setPlanar] = useState(() => ({
    symbol: initialPlanarDraft('symbol'),
    footprint: initialPlanarDraft('footprint'),
  }));
  const [presentation, setPresentation] = useState(
    () => presentationRef?.current ?? defaultDrawingPresentation,
  );
  const [fineGrid, setFineGrid] = useState<Partial<Record<DrawingTab, number>>>({});
  const [errors, setErrors] = useState<Partial<Record<DrawingTab, string>>>({});
  const [pendingAction, setPendingAction] = useState<DrawingAction | null>(null);
  const busy = pendingAction !== null;
  const [composing, setComposing] = useState(false);
  const gesture = useRef<null | {
    id: number;
    tab: Tab;
    kind: 'pan' | 'shape' | 'move';
    client: Point;
    point: Point;
    center: Point;
    scale: number;
    drawings: Drawings;
    selection: Selection;
    moved: boolean;
    newAnchor: boolean;
  }>(null);
  const request = useRef<AbortController | null>(null);
  const draftSequence = useRef(0);
  const importRequest = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    importRequest.current?.abort();
  }, []);

  function drawingGridFor(activeTab: DrawingTab, resetCursor?: () => void): GridDensitySettings {
    const baseGrid = gridSettings[drawingModes[activeTab].editor];
    return {
      ...baseGrid,
      spacing: fineGrid[activeTab] ?? baseGrid.spacing,
      options:
        activeTab === 'symbol'
          ? baseGrid.options
          : [...new Set([...fineGridOptions, ...baseGrid.options])].sort((a, b) => a - b),
      onChange(value) {
        if (gesture.current) return;
        resetCursor?.();
        const fine = value !== null && !baseGrid.options.includes(value);
        if (value !== null && activeTab !== 'symbol') {
          setFineGrid((current) => ({ ...current, [activeTab]: fine ? value : undefined }));
        }
        if (!fine) baseGrid.onChange(value);
        else if (!baseGrid.visible) baseGrid.onChange(baseGrid.spacing);
      },
    };
  }
  function noticeFor(kind: DrawingTab) {
    const error = errors[kind];
    return error && (
      <div role="alert" className={`${styles.error} ${styles.notice}`}>
        <span>{error}</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss error"
          title="Dismiss error"
          onClick={() => setErrors((current) => ({ ...current, [kind]: '' }))}
        >
          <X size={16} />
        </button>
      </div>
    );
  }
  function changePresentation<K extends DrawingTab>(mode: K, options: DrawingPresentation[K]) {
    const next = { ...presentation, [mode]: options };
    if (presentationRef) presentationRef.current = next;
    setPresentation(next);
  }
  const defaultComponentName = `Comp${componentNumber}`;
  const displayName = componentName.value.trim() || defaultComponentName;
  const footprintName = componentFileStem(displayName).slice(0, 80) || defaultComponentName;
  const stepName = footprintName.replaceAll('.', '_').slice(0, 48);
  const draftPackage = useMemo(() => {
    if (!importedFootprint && !drawings.footprint.pads.length && !drawings.footprint.graphics.length)
      return undefined;
    const source = importedFootprint?.source;
    const id = source?.id ?? `OpenPE:${footprintName}`;
    const footprint: Footprint = {
      id,
      libraryId: id,
      symbolId: null,
      x: 0,
      y: 0,
      rotation: 0,
      side: 'front',
      pads: drawings.footprint.pads.map((pad, index) => ({
        ...pad,
        id: pad.id ?? String(index),
        netId: null,
      })),
      graphics: [],
      models: source ? footprintModels(source.footprint) : undefined,
    };
    return { footprint, libraryId: id, projectAssets: source?.projectAssets };
  }, [drawings.footprint, importedFootprint, footprintName]);
  const step = useComponentStepDrawing({
    notice: noticeFor('step'),
    stepName,
    project: bases.step.project,
    fileId,
    draftPackage,
    active: visible && (panes.left === '3d' || panes.right === '3d'),
    sidebarVisible: propertiesShown('step'),
    onShowSidebar: () => {
      if (!propertiesShown('step')) toggleProperties('step');
    },
    gridSettings: drawingGridFor('step'),
    presentation: presentation.step,
    onPresentationChange: (options) => changePresentation('step', options),
    busy,
    composing,
    setError: (message) => setErrors((current) => ({ ...current, step: message })),
  });
  function planarDirty(kind: Tab) {
    const { baseline, position } = planar[kind];
    return (
      !!catalogSources[kind] ||
      (kind === 'symbol' && pairedFootprint) ||
      (kind === 'symbol' && !!targets.symbol && componentName.edited && displayName !== baseline.name) ||
      JSON.stringify(drawings[kind]) !== JSON.stringify(baseline.drawing) ||
      (!targets[kind] &&
        (position.x !== baseline.position.x || position.y !== baseline.position.y))
    );
  }
  const modelDirty = step.dirty || (step.hasBodies && componentName.edited && stepName !== savedModelName);
  const symbolDirty = planarDirty('symbol');
  const footprintDirty = planarDirty('footprint');
  const pending = symbolDirty || footprintDirty || modelDirty ||
    Object.keys(planar.symbol.invalid).length > 0 || Object.keys(planar.footprint.invalid).length > 0;
  useLayoutEffect(() => onPendingChange?.(pending), [onPendingChange, pending]);
  useLayoutEffect(() => {
    draftSequence.current++;
  }, [drawings, componentName, planar.symbol.position, planar.footprint.position,
    planar.symbol.invalid, planar.footprint.invalid, step.input.bodies, step.invalidFields, step.target]);

  return {
    panes, setPanes, propertiesShown, toggleProperties, drawingGridFor, noticeFor,
    bases, setBases, saved, setSaved, accepted, setAccepted, drawings, setDrawings,
    targets, setTargets, catalogSources, setCatalogSources, importedFootprint, setImportedFootprint,
    pairedFootprint, setPairedFootprint, setupOpen, setSetupOpen, componentName, setComponentName,
    setComponentNumber, prefix, setPrefix, setSavedModelName, confirmNew, setConfirmNew,
    projectSaving, setProjectSaving, planar, setPlanar, presentation, changePresentation,
    setErrors, pendingAction, setPendingAction, busy, composing, setComposing,
    gesture, request, draftSequence, importRequest, defaultComponentName, displayName,
    footprintName, stepName, draftPackage, step, planarDirty, modelDirty, symbolDirty,
    footprintDirty, pending,
  };
}

export default function ComponentDrawingEditor(props: DrawingProps) {
  const session = useDrawingSession(props);
  const { panes, busy } = session;
  const dockSizing = props.sidebar?.sizing;
  const dockStyle = dockSizing && ({
    '--drawing-preferred-dock-width': dockSizing.size.width === undefined
      ? undefined
      : `${dockSizing.size.width}px`,
    '--drawing-sidebar-min-width': `${dockSizing.minWidth}px`,
  } as CSSProperties);
  return (
    <section
      className={styles.panel}
      style={dockStyle}
      data-shared-properties={dockSizing ? true : undefined}
      data-drawing-split={panes.right ? true : undefined}
      aria-label="Draw component"
      aria-busy={busy}
    >
      <DrawingPane options={props} session={session} side="left" activeTab={drawingTabForView[panes.left]} />
      {panes.right && (
        <>
          <WorkspaceDivider editors active={props.visible} />
          <DrawingPane options={props} session={session} side="right" activeTab={drawingTabForView[panes.right]} />
        </>
      )}
    </section>
  );
}

function DrawingPane({ options, session, side, activeTab }: {
  options: DrawingProps;
  session: ReturnType<typeof useDrawingSession>;
  side: EditorPane;
  activeTab: DrawingTab;
}) {
  const {
    ref, project, schematic, revision, capabilityHost, sidebar, visible = true,
    savedRevision, onSaveProject, onRevertProject, canRevertProject, drawingToggle, onClose, onApplied,
  } = options;
  const {
    panes, setPanes, propertiesShown, toggleProperties, drawingGridFor, noticeFor,
    bases, setBases, saved, setSaved, accepted, setAccepted, drawings, setDrawings,
    targets, setTargets, catalogSources, setCatalogSources, importedFootprint, setImportedFootprint,
    pairedFootprint, setPairedFootprint, setupOpen, setSetupOpen, componentName, setComponentName,
    setComponentNumber, prefix, setPrefix, setSavedModelName, confirmNew, setConfirmNew,
    projectSaving, setProjectSaving, planar, setPlanar, presentation, changePresentation,
    setErrors, pendingAction, setPendingAction, busy, composing, setComposing,
    gesture, request, draftSequence, importRequest, defaultComponentName, displayName,
    footprintName, stepName, draftPackage, step, planarDirty, modelDirty, symbolDirty,
    footprintDirty, pending,
  } = session;
  const active = panes.view === drawingModes[activeTab].editor;
  const split = panes.right !== null;
  const propertiesVisible = propertiesShown(activeTab);
  const basis = bases[activeTab];
  const notice = noticeFor(activeTab);
  const stepMode = activeTab === 'step';
  const tab: Tab = activeTab === 'symbol' ? 'symbol' : 'footprint';
  const { position, tool, picked, extent, center, history, future, invalid, copies, spacing } =
    planar[tab];
  function updatePlanar(
    change: Partial<PlanarDraft> | ((draft: PlanarDraft) => Partial<PlanarDraft>),
    kind = tab,
  ) {
    setPlanar((current) => ({
      ...current,
      [kind]: {
        ...current[kind],
        ...(typeof change === 'function' ? change(current[kind]) : change),
      },
    }));
  }
  const setSelection = (picked: Selection) => updatePlanar({ picked });
  const setTool = (tool: Tool) => updatePlanar({ tool });
  const [anchor, setAnchor] = useState<Point | null>(null);
  const [arcMid, setArcMid] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [coordinates] = useState(createCanvasCoordinates);
  const [canvasSize, setCanvasSize] = useState({ width: 1, height: 1 });
  const setError = (error: string) => setErrors((current) => ({ ...current, [activeTab]: error }));
  const svg = useRef<SVGSVGElement>(null);
  const skipClick = useRef(false);
  const focusValues = useRef<Record<string, string | number>>({});
  const focusGeometry = useRef<Record<string, unknown> | undefined>(undefined);
  const nameOnFocus = useRef(blankComponentName);
  const drawingGrid = drawingGridFor(activeTab, () => setCursor(null));
  const gridId = useId();
  const symbolHasGeometry = drawings.symbol.graphics.length + drawings.symbol.pins.length > 0;
  const footprintHasGeometry = drawings.footprint.graphics.length + drawings.footprint.pads.length > 0;
  const hasPairedFootprint = pairedFootprint ||
    (!targets.symbol && !targets.footprint && symbolHasGeometry && footprintHasGeometry);
  const stale = revision !== basis.revision || hasPairedFootprint &&
    (bases.symbol.revision !== revision || bases.footprint.revision !== revision);
  const board = basis.project.pcb;
  const footprintTarget = board?.footprints.find((footprint) => footprint.id === targets.footprint);
  const footprintBoard = board ?? { layers: ['F.Cu', 'B.Cu'] as CopperLayer[] };
  const footprintLayerRows = footprintLayers.filter(
    ({ id }) => !id.endsWith('.Cu') || footprintBoard.layers.includes(id as CopperLayer),
  );
  const projectSymbols = useMemo(
    () =>
      basis.schematic.parts.map((part) => ({
        id: part.id,
        name: part.ref,
        description: part.value,
        keywords: '',
        library: part.libId.startsWith('OpenPE:')
          ? part.libId.replace(/_[0-9a-f-]{36}$/i, '')
          : part.libId,
      })).sort((a, b) => referenceOrder.compare(a.name, b.name)),
    [basis.schematic],
  );
  const footprintOptions = useMemo(() => {
    const references = new Map(projectSchematicSymbols(basis.project).parts.map(({ id, ref }) => [id, ref]));
    return (board?.footprints ?? []).map((footprint) => {
      const reference =
        footprint.reference || (footprint.symbolId && references.get(footprint.symbolId)) || '—';
      return {
        value: footprint.id,
        label: `${reference} · ${footprint.libraryId}`,
        reference,
        name: footprint.libraryId,
        detail: footprint.value ?? '',
        disabled: !!footprint.locked,
      };
    });
  }, [basis.project, board]);
  const projectFootprints = useMemo(
    () => footprintOptions.map(({ value, reference, name, detail }) => ({
      id: value,
      name: reference,
      description: name,
      keywords: detail,
      library: name,
    })).sort((a, b) => referenceOrder.compare(a.name, b.name)),
    [footprintOptions],
  );
  function visiblePadLayer(pad: FootprintDrawing['pads'][number], settings = presentation.footprint) {
    const side = footprintTarget?.side ?? 'front';
    const nativePad = pad.id && footprintTarget?.pads.find((candidate) => candidate.id === pad.id);
    const displayPad = nativePad ? { ...nativePad, ...pad } : pad;
    const layers = pcbPadBodyLayers(footprintBoard, { side }, displayPad);
    return [...layers, ...pcbPadSilkscreenDisplayLayers(displayPad)].find(
      (layer) => settings.visible[layer],
    );
  }
  function canSelect(object: NonNullable<Selection>, settings = presentation) {
    if (tab === 'symbol') {
      if (object.kind === 'graphic')
        return settings.symbol.visible.graphics;
      return object.kind === 'pin' && settings.symbol.visible.pins;
    }
    if (object.kind === 'pad') {
      const pad = drawings.footprint.pads[object.index];
      return (
        !!pad &&
        settings.footprint.visible.pads &&
        !!visiblePadLayer(pad, settings.footprint)
      );
    }
    const graphic = drawings.footprint.graphics[object.index];
    return (
      object.kind === 'graphic' &&
      !!graphic &&
      settings.footprint.visible[graphic.layer]
    );
  }
  const selection = picked && canSelect(picked) ? picked : null;
  function changePlanarVisibility<K extends Tab>(mode: K, options: DrawingPresentation[K]) {
    if (busy || fieldsInvalid || composing) return;
    cancelGesture();
    if (picked && (!selection || !canSelect(picked, { ...presentation, [mode]: options })))
      setSelection(null);
    changePresentation(mode, options);
  }
  const currentTarget = stepMode ? step.target : targets[tab];
  const fieldsInvalid = !stepMode && Object.keys(invalid).length > 0;
  const symbolDisplay = presentation.symbol;
  const footprintDisplay = presentation.footprint;
  const displayDisabled = busy || fieldsInvalid || composing;
  const dirty = stepMode ? modelDirty : planarDirty(tab);
  const saveImportedFromModel = stepMode && !step.target && !!importedFootprint && !modelDirty;
  const pairedDrawing = (!stepMode || saveImportedFromModel) && hasPairedFootprint;
  const saveKind = pairedDrawing ? 'symbol' : saveImportedFromModel ? 'footprint' : activeTab;
  const modelFootprint = board?.footprints.find(({ id }) => id === step.target);
  const symbolTarget = basis.schematic.parts.find((part) => part.id === targets.symbol);
  const draftSymbolRole = symbolTarget
    ? symbolRole(basis.schematic.libraries[symbolTarget.libId], symbolTarget)
    : pairedDrawing
      ? 'physical'
      : 'virtual';
  const symbolInk = `var(${symbolRoles[draftSymbolRole].color})`;
  const drawingStroke = tab === 'symbol' ? symbolInk : pcbLayerColor('F.SilkS');
  const hasGeometry = tab === 'symbol' ? symbolHasGeometry : footprintHasGeometry;
  const actionsBlocked = busy || projectSaving || accepted.length > 0 || stale || composing;
  const canSave =
    !actionsBlocked &&
    !setupOpen &&
    (!pairedDrawing || (
      Object.keys(planar.symbol.invalid).length === 0 &&
      Object.keys(planar.footprint.invalid).length === 0 &&
      !!(drawings.symbol.pins.length + drawings.symbol.graphics.length) &&
      !!(drawings.footprint.pads.length + drawings.footprint.graphics.length)
    )) &&
    (stepMode
      ? (step.canSave && modelDirty && !!modelFootprint && !modelFootprint.locked) ||
        (saveImportedFromModel && hasGeometry && !step.gesture)
      : !fieldsInvalid && !anchor && hasGeometry &&
        (dirty || (pairedDrawing && planarDirty('footprint'))));
  const canPlace =
    canSave ||
    (!actionsBlocked && !setupOpen && !dirty && !!saved[activeTab] &&
      (stepMode ? !step.gesture : !fieldsInvalid && !anchor));
  const setupBlocked =
    actionsBlocked || fieldsInvalid || !!anchor || step.gesture ||
    (stepMode && step.invalidFields);
  const importBasis = useRef({ revision, activeTab, setupOpen, setupBlocked });
  useLayoutEffect(() => {
    importBasis.current = { revision, activeTab, setupOpen, setupBlocked };
  }, [revision, activeTab, setupOpen, setupBlocked]);
  const shortSide = Math.min(canvasSize.width, canvasSize.height);
  const widthRatio = canvasSize.width / shortSide;
  const heightRatio = canvasSize.height / shortSide;
  const halfWidth = extent * widthRatio;
  const halfHeight = extent * heightRatio;
  const unitsPerPixel = (2 * extent) / shortSide;
  const snapStep = tab === 'symbol' ? 1.27 : drawingGrid.spacing;
  const grid = layoutGridMetrics(drawingGrid.spacing, unitsPerPixel);
  useLayoutEffect(() => {
    const element = svg.current;
    if (!element) return;
    let previous: { width: number; height: number } | null = null;
    const resize = ({ width, height }: { width: number; height: number }) => {
      if (!(width > 0 && height > 0) || ![width, height].every(Number.isFinite)) return;
      if (previous?.width === width && previous.height === height) return;
      cancelGesture();
      if (previous) {
        const ratio = Math.min(width, height) / Math.min(previous.width, previous.height);
        updatePlanar(({ extent }) => ({ extent: extent * ratio }));
      }
      previous = { width, height };
      setCanvasSize(previous);
    };
    resize(element.getBoundingClientRect());
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect));
    observer.observe(element);
    return () => observer.disconnect();
  }, [activeTab]);
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      if (gesture.current) return;
      const at = rawPoint(event.clientX, event.clientY);
      if (at) zoom(Math.exp(Math.max(-100, Math.min(100, event.deltaY)) * 0.002), at);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [activeTab, extent, center.x, center.y]);
  function close() {
    if (!busy && !projectSaving && !accepted.length && !composing && !setupOpen && !confirmNew) onClose();
  }
  function toggleSidebar() {
    if (gesture.current || step.dragging || composing) return;
    toggleProperties(activeTab);
  }
  useImperativeHandle(active ? ref : null, () => ({
    toggleSidebar,
    toggleSplit,
    switchToProjectView() {
      if (!busy && !projectSaving && !accepted.length && !composing && !setupOpen && !confirmNew)
        onClose(drawingModes[activeTab].editor);
    },
    draftRevision: () => (pending ? draftSequence.current : null),
    prepareProjectSave: (signal) => apply('save', signal),
  }));
  const activeTabButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (visible && active) activeTabButton.current?.focus({ preventScroll: true });
  }, [visible, split]);
  const previousTab = useRef(activeTab);
  const [tabChanged, setTabChanged] = useState(false);
  useLayoutEffect(() => {
    if (previousTab.current !== activeTab) setTabChanged(true);
    previousTab.current = activeTab;
  }, [activeTab]);
  useLayoutEffect(() => {
    if (!active) {
      clearStroke();
      setCursor(null);
    }
  }, [active, activeTab]);
  function edit(next: Drawings) {
    if (JSON.stringify(next) === JSON.stringify(drawings)) return;
    updatePlanar(({ history }) => ({ history: [...history.slice(-31), drawings], future: [] }));
    setDrawings(next);
    setError('');
  }
  function clearStroke() {
    setAnchor(null);
    setArcMid(null);
    if (tool === 'arc') setError('');
  }
  function loadTarget(
    id: string,
    kind: Tab,
    { catalog, committed, adoptName = true }: {
      catalog?: CatalogDrawing;
      committed?: DrawingBasis;
      adoptName?: boolean;
    } = {},
  ) {
    const source = committed ?? basis;
    let nextDrawings = drawings,
      nextName = '',
      nextPrefix = 'U',
      nextPosition = { x: 50, y: 50 };
    if (kind === 'symbol') {
      const read = id ? readSymbolDrawing(source.schematic, id) : null;
      nextDrawings = { ...drawings, symbol: read?.drawing ?? emptyDrawings().symbol };
      nextName = read?.name ?? '';
      nextPrefix = read?.referencePrefix ?? 'U';
      nextPosition = read?.position ?? nextPosition;
    } else {
      const selected = source.project.pcb?.footprints.find((item) => item.id === id);
      if (id && !selected) throw new Error('The selected footprint is no longer available.');
      if (id && selected?.locked) throw new Error('Unlock the footprint before editing.');
      let drawing = emptyDrawings().footprint;
      if (selected) drawing = readFootprintDrawing(selected);
      nextDrawings = { ...drawings, footprint: drawing };
      nextName = selected?.libraryId.split(':').at(-1) ?? '';
      nextPosition = selected ? { x: selected.x, y: selected.y } : nextPosition;
    }
    if (catalog) {
      nextDrawings = { ...nextDrawings, [catalog.kind]: catalog.drawing };
      if (catalog.kind === 'symbol') nextPrefix = catalog.referencePrefix;
      const base =
        (kind === 'symbol'
          ? catalog.name.replace(/[:\x00-\x1f]/g, '_').trim()
          : componentFileStem(catalog.name)) || defaultComponentName;
      let copyName = `${base.slice(0, 75)}_Copy`;
      if (kind === 'footprint') {
        const namesInUse = new Set(board?.footprints.map((footprint) => footprint.libraryId));
        for (let index = 2; namesInUse.has(`OpenPE:${copyName}`); index++) {
          const suffix = `_Copy_${index}`;
          copyName = base.slice(0, 80 - suffix.length) + suffix;
        }
      }
      nextName = copyName;
      const bounds = drawingBounds(kind, nextDrawings[kind]);
      const clearance = bounds ? Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
      const offset = Math.max(10.16, clearance + 5.08);
      let x = nextPosition.x + (nextPosition.x + offset < 100000 ? offset : -offset);
      if (kind === 'symbol' && bounds) {
        const { parts, libraries, wires, labels, junctions, noConnects } = basis.schematic;
        const anchors = [
          ...parts.flatMap((part) => pinPositions(part, libraries[part.libId])),
          ...wires.flatMap(({ a, b }) => [a, b]),
          ...labels,
          ...junctions,
          ...(noConnects ?? []),
        ];
        const right = anchors.reduce((edge, point) => Math.max(edge, point.x), nextPosition.x);
        const left = anchors.reduce((edge, point) => Math.min(edge, point.x), nextPosition.x);
        const after = right - bounds.minX + 5.08;
        const before = left - bounds.maxX - 5.08;
        if (after < 99999) x = after;
        else if (before > -99999) x = before;
      }
      nextPosition = {
        x: Number(Math.max(-100000, Math.min(100000, x)).toFixed(4)),
        y: nextPosition.y,
      };
    }
    setDrawings((current) => ({ ...current, [kind]: nextDrawings[kind] }));
    if (!committed && adoptName) {
      setComponentName((current) => current.edited && !(kind === 'symbol' && id)
        ? current
        : { value: nextName, edited: false });
    }
    if (kind === 'symbol') setPrefix(nextPrefix);
    updatePlanar({
      baseline: {
        drawing: nextDrawings[kind],
        name: nextName,
        position: nextPosition,
      },
      position: nextPosition,
      copies: 1,
      spacing: arrayStep(kind),
      tool: 'select',
      picked: null,
      history: [],
      future: [],
      invalid: {},
    }, kind);
    setTargets((current) => ({ ...current, [kind]: id }));
    setCatalogSources((current) => ({ ...current, [kind]: catalog?.label ?? '' }));
    if (!committed) {
      clearStroke();
      setError('');
      fit(kind, nextDrawings);
    }
  }
  const tabSwitchBlocked = busy || projectSaving || !!accepted.length || composing || setupOpen || confirmNew || step.gesture;
  function changeTab(next: DrawingTab) {
    if (tabSwitchBlocked || gesture.current) return;
    focusValues.current = {};
    focusGeometry.current = undefined;
    clearStroke();
    setCursor(null);
    setPanes((current) => selectEditor(current, drawingModes[next].editor, side));
  }
  function activate() {
    if (!active && !tabSwitchBlocked && !gesture.current)
      setPanes((current) => selectEditor(current, drawingModes[activeTab].editor));
  }
  function toggleSplit() {
    if (!project.pcb || tabSwitchBlocked || gesture.current) return;
    clearStroke();
    setCursor(null);
    setPanes((current) => {
      if (!current.right)
        return selectEditor(current, current.left === 'canvas' ? 'layout' : 'canvas', 'right');
      return selectEditor(current, side === 'left' ? current.right : current.left, 'single');
    });
  }
  function undoDrawing(redo = false) {
    if (busy || composing || fieldsInvalid || gesture.current) return;
    if (anchor) {
      clearStroke();
      return;
    }
    const stack = redo ? future : history;
    if (!stack.length) return;
    updatePlanar(({ history, future }) => ({
      history: redo ? [...history.slice(-31), drawings] : stack.slice(0, -1),
      future: redo ? stack.slice(0, -1) : [...future.slice(-31), drawings],
      picked: null,
    }));
    setDrawings({ ...drawings, [tab]: stack.at(-1)![tab] });
    setError('');
  }
  function fit(kind = tab, data = drawings) {
    if (gesture.current) return;
    const bounds = drawingBounds(kind, data[kind]);
    const nextCenter = bounds
      ? { x: bounds.minX / 2 + bounds.maxX / 2, y: bounds.minY / 2 + bounds.maxY / 2 }
      : { x: 0, y: 0 };
    const nextExtent = bounds
      ? Math.max(
          3,
          Math.max(
            (bounds.maxX - bounds.minX) / widthRatio,
            (bounds.maxY - bounds.minY) / heightRatio,
          ) * 0.7,
        )
      : 20;
    const nextHalfWidth = nextExtent * widthRatio;
    const nextHalfHeight = nextExtent * heightRatio;
    if (
      ![
        nextCenter.x - nextHalfWidth,
        nextCenter.x + nextHalfWidth,
        nextCenter.y - nextHalfHeight,
        nextCenter.y + nextHalfHeight,
        nextHalfWidth * 2,
        nextHalfHeight * 2,
      ].every(Number.isFinite)
    ) {
      setError('The drawing is too large to fit. Reduce its dimensions and try again.');
      return;
    }
    updatePlanar({ center: nextCenter, extent: nextExtent }, kind);
  }
  function zoom(factor: number, at = center) {
    if (gesture.current) return;
    // Resize and Fit can place the camera beyond these limits; never reverse a zoom.
    const next = Math.max(Math.min(1, extent), Math.min(Math.max(100000, extent), extent * factor)),
      ratio = next / extent;
    if (next === extent) return;
    updatePlanar({ extent: next, center: { x: at.x + (center.x - at.x) * ratio, y: at.y + (center.y - at.y) * ratio } });
  }
  function verifyBasis(kind: DrawingTab, previous: DrawingBasis, next: DrawingBasis) {
    if (kind === 'symbol') {
      if (previous.schematic.id !== next.schematic.id)
        throw new Error('The active schematic changed. Return to the original sheet to retry.');
      if (
        targets.symbol &&
        JSON.stringify(readSymbolDrawing(previous.schematic, targets.symbol)) !==
          JSON.stringify(readSymbolDrawing(next.schematic, targets.symbol))
      )
        throw new Error(
          'The target symbol changed. Retain this draft for reference or cancel and review the current symbol.',
        );
      return;
    }
    const target = kind === 'step' ? step.target : targets.footprint;
    const before = previous.project.pcb;
    const after = next.project.pcb;
    if (before?.id !== after?.id)
      throw new Error('The PCB layout changed. Return to the original board to retry.');
    if (
      target &&
      JSON.stringify(before?.footprints.find((item) => item.id === target)) !==
        JSON.stringify(after?.footprints.find((item) => item.id === target))
    )
      throw new Error(
        'The target footprint changed. Retain this draft for reference or cancel and review the current footprint.',
      );
  }
  function refreshRevision() {
    if (busy || composing) return;
    try {
      const next = { project, schematic, revision };
      const current = { ...bases };
      for (const kind of ['symbol', 'footprint', 'step'] as const) {
        if (kind === activeTab || (kind === 'symbol' && symbolDirty) ||
            (kind === 'footprint' && footprintDirty) || (kind === 'step' && modelDirty)) {
          verifyBasis(kind, bases[kind], next);
          current[kind] = next;
        }
      }
      setBases(current);
      if (!componentName.value.trim()) {
        const available = nextComponentNumber(project);
        setComponentNumber((number) => (available > number ? available : number));
      }
      setError('');
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function rawPoint(clientX: number, clientY: number): Point | null {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const raw = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: raw.x, y: raw.y };
  }
  function point(clientX: number, clientY: number): Point | null {
    const raw = rawPoint(clientX, clientY);
    if (!raw) return null;
    return {
      x: Number((Math.round(raw.x / snapStep) * snapStep).toFixed(4)),
      y: Number((Math.round(raw.y / snapStep) * snapStep).toFixed(4)),
    };
  }
  function movedDrawing(session: NonNullable<typeof gesture.current>, at: Point): Drawings {
    if (!session.selection) return session.drawings;
    return {
      ...session.drawings,
      [tab]: translateDrawingSelection(tab, session.drawings[tab], session.selection, {
        x: at.x - session.point.x,
        y: at.y - session.point.y,
      }),
    };
  }
  function cancelGesture() {
    const session = gesture.current;
    if (!session || session.tab !== tab || stepMode) return;
    gesture.current = null;
    skipClick.current = true;
    if (session.kind === 'move') setDrawings(session.drawings);
    if (session.kind === 'shape' && session.newAnchor) setAnchor(null);
    if (session.kind === 'pan') updatePlanar({ center: session.center });
    if (svg.current?.hasPointerCapture(session.id)) svg.current.releasePointerCapture(session.id);
  }
  function arcAt(at: Point) {
    if (!anchor || !arcMid) return null;
    const graphic = {
      kind: 'arc',
      start: anchor,
      mid: arcMid,
      end: at,
      width: 0.12,
      layer: 'F.SilkS',
    } as const;
    return validFootprintArc(graphic) ? graphic : null;
  }
  function draw(at: Point) {
    if (tool === 'select') {
      setSelection(null);
      return;
    }
    if (tool === 'pin' && tab === 'symbol') {
      const used = new Set(drawings.symbol.pins.map((pin) => pin.number));
      let number = 1;
      while (used.has(String(number))) number++;
      edit({
        ...drawings,
        symbol: {
          ...drawings.symbol,
          pins: [
            ...drawings.symbol.pins,
            {
              ...at,
              number: String(number),
              name: `Pin_${number}`,
              rotation: 0,
              length: 2.54,
              type: 'passive',
            },
          ],
        },
      });
      setSelection({ kind: 'pin', index: drawings.symbol.pins.length });
      return;
    }
    if (tool === 'pad' && tab === 'footprint') {
      const used = new Set(drawings.footprint.pads.map((pad) => pad.number));
      let number = 1;
      while (used.has(String(number))) number++;
      edit({
        ...drawings,
        footprint: {
          ...drawings.footprint,
          pads: [
            ...drawings.footprint.pads,
            {
              ...at,
              number: String(number),
              rotation: 0,
              type: 'smd',
              shape: 'rect',
              size: { x: 1.5, y: 1.5 },
            },
          ],
        },
      });
      setSelection({ kind: 'pad', index: drawings.footprint.pads.length });
      return;
    }
    if (!anchor) {
      setAnchor(at);
      setCursor(at);
      return;
    }
    if (at.x === anchor.x && at.y === anchor.y) return;
    if (tool === 'arc' && !arcMid) {
      setArcMid(at);
      setCursor(at);
      return;
    }
    if (tool === 'rectangle' && (at.x === anchor.x || at.y === anchor.y)) return;
    if (tab === 'symbol') {
      const graphic: SymbolDrawingGraphic =
        tool === 'circle'
          ? {
              type: 'circle',
              center: anchor,
              radius: Number(Math.hypot(at.x - anchor.x, at.y - anchor.y).toFixed(4)),
            }
          : tool === 'rectangle'
            ? { type: 'rectangle', start: anchor, end: at }
            : { type: 'polyline', points: [anchor, at] };
      edit({
        ...drawings,
        symbol: { ...drawings.symbol, graphics: [...drawings.symbol.graphics, graphic] },
      });
      setSelection({ kind: 'graphic', index: drawings.symbol.graphics.length });
    } else if (tab === 'footprint') {
      const graphic = (start: Point, end: Point): FootprintDrawing['graphics'][number] => ({
        start,
        end,
        width: 0.12,
        layer: 'F.SilkS',
      });
      const arc = tool === 'arc' ? arcAt(at) : null;
      if (tool === 'arc' && !arc) {
        setError(
          'Choose a distinct endpoint off the line through the first two points, within the drawing bounds.',
        );
        return;
      }
      const created = arc
        ? [arc]
        : tool === 'rectangle'
          ? [
              graphic(anchor, { x: at.x, y: anchor.y }),
              graphic({ x: at.x, y: anchor.y }, at),
              graphic(at, { x: anchor.x, y: at.y }),
              graphic({ x: anchor.x, y: at.y }, anchor),
            ]
          : [{ ...graphic(anchor, at), ...(tool === 'circle' ? { kind: 'circle' as const } : {}) }];
      edit({
        ...drawings,
        footprint: {
          ...drawings.footprint,
          graphics: [...drawings.footprint.graphics, ...created],
        },
      });
      setSelection({ kind: 'graphic', index: drawings.footprint.graphics.length });
    }
    clearStroke();
  }
  const terminal =
    selection?.kind === 'pin'
      ? drawings.symbol.pins[selection.index]
      : selection?.kind === 'pad'
        ? drawings.footprint.pads[selection.index]
        : null;
  const canTransform = !busy && !composing && !fieldsInvalid && !anchor;
  function rotateTerminal() {
    if (!terminal || !canTransform || gesture.current) return;
    updateSelected({ rotation: Number(((terminal.rotation + 450) % 360).toFixed(6)) });
    svg.current?.focus();
  }
  function copyTerminals(count: number) {
    if (!selection || !terminal || !canTransform || gesture.current) return;
    try {
      if (selection.kind === 'pin') {
        const pins = drawings.symbol.pins;
        const added = repeatedTerminals(pins, selection.index, count, spacing);
        edit({ ...drawings, symbol: { ...drawings.symbol, pins: [...pins, ...added] } });
        setSelection({ kind: 'pin', index: pins.length + count - 1 });
      } else {
        const pads = drawings.footprint.pads;
        const added = repeatedTerminals(pads, selection.index, count, spacing);
        edit({ ...drawings, footprint: { ...drawings.footprint, pads: [...pads, ...added] } });
        setSelection({ kind: 'pad', index: pads.length + count - 1 });
      }
      setTool('select');
      svg.current?.focus();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function remove() {
    if (!selection || !canTransform || gesture.current) return;
    if (tab === 'symbol')
      edit({
        ...drawings,
        symbol: {
          ...drawings.symbol,
          [selection.kind === 'pin' ? 'pins' : 'graphics']: (selection.kind === 'pin'
            ? drawings.symbol.pins
            : drawings.symbol.graphics
          ).filter((_, i) => i !== selection.index),
        },
      });
    else if (tab === 'footprint')
      edit({
        ...drawings,
        footprint: {
          ...drawings.footprint,
          [selection.kind === 'pad' ? 'pads' : 'graphics']: (selection.kind === 'pad'
            ? drawings.footprint.pads
            : drawings.footprint.graphics
          ).filter((_, i) => i !== selection.index),
        },
      });
    setSelection(null);
    updatePlanar({ invalid: {} });
  }
  function updateSelected(change: Record<string, unknown>) {
    if (!selection || busy) return;
    const key =
      selection.kind === 'graphic' ? 'graphics' : selection.kind === 'pin' ? 'pins' : 'pads';
    const drawing = drawings[tab];
    const items =
      key === 'graphics'
        ? drawing.graphics
        : key === 'pins'
          ? drawings.symbol.pins
          : drawings.footprint.pads;
    edit({
      ...drawings,
      [tab]: {
        ...drawing,
        [key]: items.map((item, i) => (i === selection.index ? { ...item, ...change } : item)),
      },
    });
  }
  function number(
    label: string,
    value: number,
    change: (value: number) => void,
    unit = 'mm',
    decimalPlaces = 2,
    valid: (value: number) => boolean = Number.isFinite,
    restoreGeometry?: Record<string, unknown>,
  ) {
    const places = decimalPlaces === 2 ? drawingPrecision(value) : decimalPlaces;
    return (
      <label className={styles.field} key={label}>
        {fieldLabels[label] ?? label}
        <QuantityInput
          aria-label={label}
          disabled={busy}
          unit={unit || undefined}
          decimalPlaces={places}
          value={invalid[label] ?? value}
          aria-invalid={Object.hasOwn(invalid, label)}
          onFocus={() => {
            focusValues.current[label] = value;
            focusGeometry.current = restoreGeometry;
          }}
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' ||
              composing ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            updatePlanar(({ invalid }) => {
              const next = { ...invalid };
              delete next[label];
              return { invalid: next };
            });
            if (focusGeometry.current) updateSelected(focusGeometry.current);
            else change(Number(focusValues.current[label] ?? value));
          }}
          onValueChange={(text) => {
            if (!text.trim() || !valid(Number(text))) updatePlanar({ invalid: { ...invalid, [label]: text } });
            else {
              const next = { ...invalid };
              delete next[label];
              updatePlanar({ invalid: next });
              change(Number(text));
            }
          }}
        />
      </label>
    );
  }
  function text(label: string, value: string, change: (value: string) => void, disabled = false) {
    return (
      <label className={styles.field}>
        {fieldLabels[label] ?? label}
        <input
          aria-label={label}
          value={value}
          disabled={disabled || busy}
          onFocus={() => {
            focusValues.current[label] = value;
          }}
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' ||
              composing ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            change(String(focusValues.current[label] ?? value));
          }}
          onChange={(event) => change(event.target.value)}
        />
      </label>
    );
  }
  function select(label: string, value: string, values: string[], change: (value: string) => void) {
    return (
      <div className={styles.field}>
        {fieldLabels[label] ?? label}
        <Select
          label={label}
          value={value}
          disabled={busy || fieldsInvalid || composing}
          popupMatchWidth="content"
          options={values.map((v) => ({ value: v, label: displayOption(label, v) }))}
          onChange={change}
        />
      </div>
    );
  }
  function xy(label: string, value: Point, change: (value: Point) => void) {
    return (
      <PropertyGrid key={label}>
        {number(`${label} X`, value.x, (x) => change({ ...value, x }))}
        {number(`${label} Y`, value.y, (y) => change({ ...value, y }))}
      </PropertyGrid>
    );
  }
  let properties: ReactNode = null;
  if (selection && tab === 'symbol') {
    if (selection.kind === 'pin') {
      const pin = drawings.symbol.pins[selection.index];
      if (pin)
        properties = (
          <>
            {text('Pin number', pin.number, (number) => updateSelected({ number }))}
            {text('Pin name', pin.name, (name) => updateSelected({ name }))}
            {xy('Pin', pin, (p) => updateSelected(p))}
            {number('Pin length', pin.length, (length) => updateSelected({ length }))}
            {select(
              'Pin direction (°)',
              String(pin.rotation),
              ['0', '90', '180', '270'],
              (rotation) => updateSelected({ rotation: Number(rotation) }),
            )}
            {select('Electrical type', pin.type ?? 'passive', [...symbolPinTypes], (type) =>
              updateSelected({ type }),
            )}
            {select('Pin shape', pin.shape ?? 'line', [...symbolPinShapes], (shape) =>
              updateSelected({ shape }),
            )}
            {select(
              'Pin visibility',
              pin.hidden ? 'Hidden' : 'Visible',
              ['Visible', 'Hidden'],
              (value) => updateSelected({ hidden: value === 'Hidden' || undefined }),
            )}
          </>
        );
    } else {
      const graphic = drawings.symbol.graphics[selection.index];
      if (graphic)
        properties = (
          <>
            {graphic.type === 'rectangle' ? (
              <>
                {xy('Start', graphic.start, (start) => updateSelected({ start }))}
                {xy('End', graphic.end, (end) => updateSelected({ end }))}
              </>
            ) : graphic.type === 'circle' ? (
              <>
                {xy('Center', graphic.center, (center) => updateSelected({ center }))}
                {number('Radius', graphic.radius, (radius) => updateSelected({ radius }))}
              </>
            ) : (
              graphic.points.map((point, index) =>
                xy(`Point ${index + 1}`, point, (next) =>
                  updateSelected({
                    points: graphic.points.map((value, i) => (i === index ? next : value)),
                  }),
                ),
              )
            )}
            {number('Stroke width', graphic.width ?? 0.254, (width) => updateSelected({ width }))}
            {select('Fill', graphic.fill ?? 'none', ['none', 'background', 'outline'], (fill) =>
              updateSelected({ fill }),
            )}
          </>
        );
    }
  } else if (selection && tab === 'footprint') {
    if (selection.kind === 'pad') {
      const pad = drawings.footprint.pads[selection.index];
      if (pad)
        properties = (
          <>
            {text('Pad number', pad.number, (number) => updateSelected({ number }))}
            {xy('Pad', pad, (p) => updateSelected(p))}
            {pad.customAnchor === 'circle' || pad.shape === 'circle'
              ? number(
                  pad.outline ? 'Anchor diameter' : 'Diameter',
                  pad.size.x,
                  (diameter) => updateSelected({ size: { x: diameter, y: diameter } }),
                  'mm',
                  pad.outline ? 6 : 2,
                )
              : xy(pad.outline ? 'Anchor size' : 'Size', pad.size, (size) =>
                  updateSelected({ size }),
                )}
            {number('Pad rotation', pad.rotation, (rotation) => updateSelected({ rotation }), '°')}
            {select(
              'Pad type',
              pad.type,
              pad.outline ? ['smd', 'thru_hole'] : ['smd', 'thru_hole', 'np_thru_hole'],
              (type) =>
                updateSelected(
                  type === 'smd'
                    ? { type, drill: undefined, drillOffset: undefined, drillSlot: undefined }
                    : { type, drill: pad.drill ?? 0.8 },
                ),
            )}
            {pad.outline ? (
              <div>Custom polygon</div>
            ) : (
              select(
                'Pad shape',
                pad.shape,
                ['rect', 'circle', 'oval', 'roundrect', 'trapezoid'],
                (shape) =>
                  updateSelected({
                    shape,
                    ...(shape === 'circle' ? { size: { x: pad.size.x, y: pad.size.x } } : {}),
                    ...(shape === 'trapezoid' ? {} : { trapezoidDelta: undefined }),
                    ...(shape === 'roundrect'
                      ? { roundrectRatio: pad.roundrectRatio ?? 0.25 }
                      : { roundrectRatio: undefined, chamferRatio: undefined, chamfer: undefined }),
                  }),
              )
            )}
            {pad.shape === 'trapezoid' &&
              xy('Delta', pad.trapezoidDelta ?? { x: 0, y: 0 }, (trapezoidDelta) =>
                updateSelected({ trapezoidDelta }),
              )}
            {pad.type !== 'smd' &&
              select(
                'Drill shape',
                pad.drillSlot ? 'Slot' : 'Round',
                ['Round', 'Slot'],
                (shape) => {
                  const axis = pad.size.x >= pad.size.y ? 'x' : 'y';
                  const drill = pad.drill ?? 0.8;
                  const length = Number(((drill + pad.size[axis]) / 2).toFixed(6));
                  updateSelected({ drillSlot: shape === 'Round' ? undefined : { length, axis } });
                },
              )}
            {pad.type !== 'smd' &&
              number(pad.drillSlot ? 'Slot width' : 'Drill', pad.drill ?? 0.8, (drill) =>
                updateSelected({ drill }),
              )}
            {pad.drillSlot && (
              <>
                {number('Slot length', pad.drillSlot.length, (length) =>
                  updateSelected({ drillSlot: { ...pad.drillSlot!, length } }),
                )}
                {select('Slot axis', pad.drillSlot.axis, ['x', 'y'], (axis) =>
                  updateSelected({ drillSlot: { ...pad.drillSlot!, axis } }),
                )}
              </>
            )}
            {pad.type !== 'smd' &&
              xy('Drill offset', pad.drillOffset ?? { x: 0, y: 0 }, (offset) =>
                updateSelected({ drillOffset: offset.x || offset.y ? offset : undefined }),
              )}
            {pad.shape === 'roundrect' &&
              number(
                'Corner ratio',
                pad.roundrectRatio ?? 0.25,
                (roundrectRatio) => updateSelected({ roundrectRatio }),
                '',
              )}
          </>
        );
    } else {
      const graphic = drawings.footprint.graphics[selection.index];
      if (graphic)
        properties = (
          <>
            {graphic.kind === 'circle' ? (
              <>
                {xy('Center', graphic.start, (start) =>
                  updateSelected({
                    start,
                    end: {
                      x: Number((graphic.end.x + start.x - graphic.start.x).toFixed(6)),
                      y: Number((graphic.end.y + start.y - graphic.start.y).toFixed(6)),
                    },
                  }),
                )}
                {number(
                  'Radius',
                  Math.hypot(graphic.end.x - graphic.start.x, graphic.end.y - graphic.start.y),
                  (radius) =>
                    updateSelected({
                      end: {
                        x: Number((graphic.start.x + radius).toFixed(6)),
                        y: graphic.start.y,
                      },
                    }),
                  'mm',
                  2,
                  (radius) =>
                    Number.isFinite(radius) && radius > 0 && Number(radius.toFixed(6)) === radius,
                  { end: graphic.end },
                )}
              </>
            ) : (
              <>
                {xy('Start', graphic.start, (start) => updateSelected({ start }))}
                {xy('End', graphic.end, (end) => updateSelected({ end }))}
              </>
            )}
            {graphic.mid && xy('Arc midpoint', graphic.mid, (mid) => updateSelected({ mid }))}
            {graphic.kind === 'curve' &&
              graphic.points?.map((p, index) =>
                xy(`Control ${index + 1}`, p, (point) =>
                  updateSelected({
                    points: graphic.points!.map((value, i) => (i === index ? point : value)),
                  }),
                ),
              )}
            {number('Stroke width', graphic.width, (width) => updateSelected({ width }))}
            {(graphic.kind === 'circle' || graphic.kind === 'polygon') &&
              !graphic.nativeNoStroke &&
              select('Fill', graphic.fill ? 'Solid' : 'None', ['None', 'Solid'], (fill) =>
                updateSelected({ fill: fill === 'Solid' }),
              )}
            {select(
              'Layer',
              graphic.layer,
              footprintLayerRows.map(({ id }) => id),
              (layer) => updateSelected({ layer }),
            )}
            {graphic.kind === 'text' &&
              text('Text', graphic.text?.value ?? '', (value) =>
                updateSelected({ text: { ...graphic.text, value } }),
              )}
          </>
        );
    }
  }
  // Reload accepted drawings using their committed native identities.
  useLayoutEffect(() => {
    if (!active) return;
    const last = accepted.at(-1);
    if (!last || Number(revision) < Number(last.revision)) return;
    const next = { project, schematic, revision };
    const nextBases = { ...bases };
    const nextSaved = { ...saved };
    try {
      if (!componentName.value.trim())
        setComponentName({ value: defaultComponentName, edited: componentName.edited });
      for (const edit of accepted) {
        if (edit.kind === 'step') {
          const owner = project.pcb?.footprints.find(({ id }) => id === edit.id);
          if (edit.modelIndex === undefined || !edit.modelPath ||
              owner?.models?.[edit.modelIndex]?.path !== edit.modelPath)
            throw new Error('The saved model changed. Review the current footprint before editing it.');
          step.markSaved(edit.id, edit.modelIndex);
          setSavedModelName(stepName);
        } else {
          loadTarget(edit.id, edit.kind, { committed: next });
        }
        nextBases[edit.kind] = next;
        nextSaved[edit.kind] = edit.id;
        if (edit.companionId) {
          loadTarget(edit.companionId, 'footprint', { committed: next });
          nextBases.footprint = next;
          nextSaved.footprint = edit.companionId;
          setPairedFootprint(false);
        }
        const packageId = edit.companionId ?? (edit.kind === 'footprint' ? edit.id : undefined);
        if (packageId) {
          setImportedFootprint(undefined);
          if (!step.target && last.kind !== 'step') {
            step.link(packageId);
            nextBases.step = next;
            if (project.pcb?.footprints.find(({ id }) => id === packageId)?.models?.length)
              nextSaved.step = packageId;
          }
        }
      }
      for (const kind of ['symbol', 'footprint', 'step'] as const) {
        if (nextBases[kind] === next || bases[kind].revision !== basis.revision) continue;
        try {
          verifyBasis(kind, bases[kind], next);
          nextBases[kind] = next;
        } catch {
          // A related target changed. Keep that draft on its original revision.
        }
      }
      setBases(nextBases);
      setSaved(nextSaved);
    } catch (cause) {
      setError((cause as Error).message);
    }
    setAccepted([]);
  }, [accepted, project, schematic, revision]);

  useLayoutEffect(() => {
    if (!active || savedRevision !== revision || accepted.length) return;
    const next = { project, schematic, revision };
    const updated = { ...bases };
    let changed = false;
    for (const kind of ['symbol', 'footprint', 'step'] as const) {
      if (updated[kind].revision === revision) continue;
      try {
        verifyBasis(kind, updated[kind], next);
        updated[kind] = next;
        changed = true;
      } catch {
        // A changed target still needs an explicit refresh or replacement.
      }
    }
    if (changed) setBases(updated);
  }, [savedRevision, revision, accepted]);

  function place() {
    void apply('place').catch((cause) => setError((cause as Error).message));
  }

  async function saveProject(saveAs = false) {
    if (busy || projectSaving || composing || accepted.length || setupOpen || confirmNew) return;
    setProjectSaving(true);
    try {
      await onSaveProject(saveAs);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setProjectSaving(false);
    }
  }

  function startNewDrawing() {
    const next = { project, schematic, revision };
    setBases({ symbol: next, footprint: next, step: next });
    setDrawings(emptyDrawings());
    setPlanar({ symbol: initialPlanarDraft('symbol'), footprint: initialPlanarDraft('footprint') });
    setTargets({ symbol: '', footprint: '' });
    setCatalogSources({ symbol: '', footprint: '' });
    setComponentName(blankComponentName);
    const available = nextComponentNumber(project);
    setComponentNumber((number) => (available > number ? available : number + 1n));
    setPrefix('U');
    setSavedModelName('');
    setSaved({});
    setImportedFootprint(undefined);
    setPairedFootprint(false);
    step.reset();
    clearStroke();
    setCursor(null);
    focusValues.current = {};
    focusGeometry.current = undefined;
    setErrors({});
    setConfirmNew(false);
  }

  async function apply(action: DrawingAction, signal?: AbortSignal) {
    const placing = action === 'place';
    if (placing && !canPlace) return;
    if (!placing && !pending && !request.current) return;
    if (request.current || gesture.current || step.gesture || anchor || composing || setupOpen || confirmNew || accepted.length)
      throw new Error('Finish the current drawing action before saving.');
    if (placing && !dirty && saved[activeTab]) {
      onApplied(activeTab, saved[activeTab]);
      return;
    }
    const paired = placing ? pairedDrawing : hasPairedFootprint;
    const plan: DrawingTab[] = placing ? [saveKind] : [];
    if (!placing) {
      if (symbolDirty) plan.push('symbol');
      if (footprintDirty && !paired) plan.push('footprint');
      if (modelDirty) plan.push('step');
      if (Object.keys(planar.symbol.invalid).length || Object.keys(planar.footprint.invalid).length)
        throw new Error('Correct the invalid drawing fields before saving the project.');
    }
    const savesFootprint = plan.includes('footprint') || paired;
    if (plan.some((kind) => bases[kind].revision !== revision) ||
        (paired && bases.footprint.revision !== revision))
      throw new Error('Open Draw and refresh its revision before saving the drawing.');
    if ((plan.includes('symbol') && !symbolHasGeometry) || (savesFootprint && !footprintHasGeometry))
      throw new Error('Complete the symbol and footprint geometry before saving.');
    if (plan.includes('step')) {
      if (step.requestError) throw new Error(step.requestError);
      if (!step.canSave) throw new Error('Complete the model drawing in the desktop app before saving.');
      if (step.target ? !modelFootprint || modelFootprint.locked : !savesFootprint)
        throw new Error('Load an unlocked project footprint in Model or draw a footprint to save with it.');
    }
    const controller = new AbortController();
    const operationSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    request.current = controller;
    setPendingAction(action);
    setError('');
    const committed: SavedDrawing[] = [];
    let nextRevision = revision;
    let modelOwner = step.target;
    try {
      let models;
      if (importedFootprint && savesFootprint) {
        const { source } = importedFootprint;
        const declaredModels = footprintModels(source.footprint);
        if (declaredModels.length && onlineFootprintLibrary(source.id) && !source.projectAssets) {
          const prepared = await loadLibraryFootprint(source.id, operationSignal);
          const preparedModels = footprintModels(prepared.footprint);
          if (preparedModels.length !== declaredModels.length)
            throw new Error('Some of the imported STEP models are unavailable. The drawing has been retained.');
          models = declaredModels.map((model, index) => ({ ...model, path: preparedModels[index].path }));
        } else {
          models = declaredModels;
        }
      }
      const footprintInput = {
        boardId: board?.id,
        name: footprintName,
        position: planar.footprint.position,
        drawing: drawings.footprint,
        models,
        referencePoints: importedFootprint?.referencePoints,
      };
      for (const kind of plan) {
        let command: string, input: Record<string, unknown>;
        if (kind === 'step') {
          command = 'layout.model.draw';
          input = {
            ...step.input,
            name: stepName,
            footprintId: modelOwner,
            ...(step.slot === '' ? {} : { index: Number(step.slot) }),
          };
        } else if (kind === 'symbol') {
          command = 'schematic.symbol.draw';
          input = {
            schematicId: bases.symbol.schematic.id,
            ...(targets.symbol ? { partId: targets.symbol } : { position: planar.symbol.position }),
            name: targets.symbol && !componentName.edited ? planar.symbol.baseline.name : displayName,
            referencePrefix: prefix,
            drawing: drawings.symbol,
            ...(paired ? { footprint: footprintInput } : {}),
          };
        } else {
          if (!board) throw new Error('This project has no PCB layout.');
          command = 'layout.footprint.draw';
          input = { ...footprintInput, ...(targets.footprint ? { footprintId: targets.footprint } : {}) };
        }
        const result = (await capabilityHost.execute(command, JSON.parse(JSON.stringify(input)), {
          actor: 'human',
          expectedRevision: nextRevision,
          signal: operationSignal,
        })) as {
          revision: string;
          selection?: string[];
          footprintId?: string;
          index?: number;
          models?: { path: string }[];
        };
        const id = result.selection?.[0] ?? result.footprintId;
        if (!id) throw new Error('The drawing did not return a project identity.');
        nextRevision = result.revision;
        const companionId = kind === 'symbol' && paired ? result.footprintId : undefined;
        modelOwner ||= companionId ?? (kind === 'footprint' ? id : '');
        committed.push({
          kind,
          id,
          revision: nextRevision,
          companionId,
          modelIndex: result.index,
          modelPath: result.index === undefined ? undefined : result.models?.[result.index]?.path,
        });
      }
      if (placing) {
        const edit = committed[0];
        onApplied(activeTab, (activeTab !== 'symbol' ? edit.companionId : undefined) ?? edit.id);
      }
    } finally {
      setAccepted(committed);
      request.current = null;
      setPendingAction(null);
    }
  }
  const tools: DrawingTool[] =
    tab === 'symbol'
      ? ['rectangle', 'circle', 'line', 'pin']
      : ['rectangle', 'circle', 'arc', 'line', 'pad'];
  const arcPreview = tool === 'arc' && cursor ? arcAt(cursor) : null;
  const selected = (kind: NonNullable<Selection>['kind'], index: number) =>
    selection?.kind === kind && selection.index === index;
  const pick = (event: React.MouseEvent, kind: NonNullable<Selection>['kind'], index: number) => {
    if (tool === 'select' && !busy) {
      event.stopPropagation();
      if (!fieldsInvalid && canSelect({ kind, index })) setSelection({ kind, index });
    }
  };
  function symbolGraphic(graphic: SymbolDrawingGraphic, index: number) {
    const fill =
      graphic.fill === 'outline'
        ? 'currentColor'
        : graphic.fill === 'background'
          ? 'var(--canvas)'
          : 'none';
    return (
      <g
        key={index}
        color={symbolInk}
        data-drawing-kind="graphic"
        data-drawing-index={index}
        pointerEvents={
          tool === 'select' && !canSelect({ kind: 'graphic', index }) ? 'none' : undefined
        }
        onClick={(event) => pick(event, 'graphic', index)}
        stroke={
          selected('graphic', index) ? 'var(--selection-edge)' : 'currentColor'
        }
        strokeWidth={graphic.width ?? 0.254}
        fill={fill}
        style={{ cursor: tool === 'select' ? 'pointer' : 'crosshair' }}
      >
        {graphic.type === 'rectangle' ? (
          <rect
            x={Math.min(graphic.start.x, graphic.end.x)}
            y={Math.min(graphic.start.y, graphic.end.y)}
            width={Math.abs(graphic.end.x - graphic.start.x)}
            height={Math.abs(graphic.end.y - graphic.start.y)}
          />
        ) : graphic.type === 'circle' ? (
          <circle cx={graphic.center.x} cy={graphic.center.y} r={graphic.radius} />
        ) : (
          <polyline points={graphic.points.map((p) => `${p.x},${p.y}`).join(' ')} />
        )}
      </g>
    );
  }
  const drawingEvents = {
    onCompositionStartCapture: () => setComposing(true),
    onCompositionEndCapture: () => setComposing(false),
    onKeyDownCapture(event) {
      if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
        if (
          ['Enter', 'Escape'].includes(event.key) ||
          (event.key === ' ' && event.target instanceof Element && event.target.closest('button'))
        )
          event.preventDefault();
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          '[role="combobox"],[role="listbox"],footer,.editor-visualization-drawer,.editor-filters-drawer',
        )
      )
        return;
      if (stepMode) {
        if (
          !step.measuring &&
          event.target instanceof HTMLCanvasElement &&
          event.key === 'Enter' &&
          !event.repeat &&
          canPlace
        ) {
          event.preventDefault();
          event.stopPropagation();
          place();
        } else step.keyDown(event);
        return;
      }
      const editing =
        event.target instanceof Element &&
        event.target.closest('input,textarea,select,[contenteditable="true"],[role="listbox"]');
      if (editing || busy) return;
      if (event.repeat) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (event.key === 'Escape' && anchor) {
        event.preventDefault();
        event.stopPropagation();
        clearStroke();
        cancelGesture();
        return;
      }
      if (event.key === 'Escape' && (gesture.current || tool !== 'select' || selection)) {
        event.preventDefault();
        event.stopPropagation();
        if (gesture.current) cancelGesture();
        else if (tool !== 'select') setTool('select');
        else if (!fieldsInvalid) setSelection(null);
      }
      if (isCommandModifier(event) && ['z', 'y'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopPropagation();
        undoDrawing(event.key.toLowerCase() === 'y' || event.shiftKey);
      }
    },
  } satisfies HTMLAttributes<HTMLDivElement>;
  const chromeEvents = {
    onCompositionStartCapture: () => setComposing(true),
    onCompositionEndCapture: () => setComposing(false),
    onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
      if (
        (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) &&
        ['Enter', 'Escape', ' '].includes(event.key)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  } satisfies HTMLAttributes<HTMLDivElement>;
  const staleNotice = stale && !busy && !accepted.length && (
    <div role="alert" className={styles.error}>
      <p>Your draft is retained. Refresh to check the updated project.</p>
      <button
        className="icon-button"
        aria-label="Refresh revision"
        title="Refresh revision"
        disabled={busy || composing}
        onClick={refreshRevision}
      >
        <RefreshCw size={16} aria-hidden="true" />
      </button>
    </div>
  );
  const statusActions = (
    <div
      className={styles.statusActions}
      role="group"
      aria-label="Drawing actions"
      {...chromeEvents}
    >
      {stepMode &&
        typeof window !== 'undefined' &&
        (!window.openpe || (modelDirty && !step.target)) && (
          <span
            className={styles.desktopNote}
            title={
              !window.openpe
                ? 'Save models in the desktop app'
                : draftPackage
                  ? 'Project Save includes the footprint and model'
                  : 'Load a project footprint or draw one for this model'
            }
          >
            {!window.openpe ? 'Preview only' : draftPackage ? 'With footprint' : 'Link a footprint'}
          </span>
        )}
      {!stepMode && !currentTarget && hasGeometry && (
        <details
          className={styles.placement}
          onKeyDown={(event) => {
            if (
              event.key === 'Escape' &&
              !composing &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              event.currentTarget.open
            ) {
              event.preventDefault();
              event.stopPropagation();
              if (!Object.keys(invalid).some((key) => key.startsWith('Placement '))) {
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }
            }
          }}
          onToggle={(event) => {
            if (Object.keys(invalid).some((key) => key.startsWith('Placement ')))
              event.currentTarget.open = true;
          }}
        >
          <summary
            aria-label="Placement"
            title="Placement"
            onClick={(event) => {
              if (busy || composing || gesture.current) event.preventDefault();
            }}
          >
            <PlacementOriginIcon size={18} aria-hidden="true" />
          </summary>
          <div className={styles.placementFields}>{xy('Placement', position, (position) => updatePlanar({ position }))}</div>
        </details>
      )}
    </div>
  );
  const DrawingIcon = tab === 'symbol' ? SymbolIcon : FootprintIcon;
  const projectEntries = tab === 'symbol' ? projectSymbols : projectFootprints;
  const sourceEntry = projectEntries.find((entry) => entry.id === targets[tab]);
  const drawingSource = sourceEntry
    ? `Edit · ${sourceEntry.name} · ${sourceEntry.description}`
    : catalogSources[tab];
  const sourceTitle = `Choose ${stepMode ? 'model' : tab} source`;
  const nameField = (
    <div className={styles.drawingName}>
      <input
        aria-label="Component name"
        placeholder={defaultComponentName}
        value={componentName.value}
        maxLength={80}
        disabled={busy || projectSaving}
        onFocus={() => { nameOnFocus.current = componentName; }}
        onChange={(event) => setComponentName({ value: event.currentTarget.value, edited: true })}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) setComponentName(nameOnFocus.current);
        }}
      />
    </div>
  );
  function openSetup() {
    if (!setupBlocked && !gesture.current) setSetupOpen(true);
  }
  function closeDrawingSource() {
    importRequest.current?.abort();
    setSetupOpen(false);
  }
  function previewProjectDrawing(id: string) {
    if (tab === 'symbol') {
      readSymbolDrawing(basis.schematic, id);
      const part = basis.schematic.parts.find((item) => item.id === id)!;
      return <SymbolPreview key={id} library={basis.schematic.libraries[part.libId]} part={part} interactive />;
    }
    const footprint = board?.footprints.find((item) => item.id === id);
    if (!footprint) throw new Error('The selected footprint is no longer available.');
    if (footprint.locked) throw new Error('Unlock the footprint before editing.');
    return <ProjectFootprintPreview key={id} footprint={footprint} interactive />;
  }
  async function importDrawing(prepare: (signal: AbortSignal) => Promise<() => void>) {
    if (setupBlocked || gesture.current) throw new Error('The drawing is no longer ready to load.');
    const control = new AbortController();
    importRequest.current?.abort();
    importRequest.current = control;
    try {
      const accept = await prepare(control.signal);
      control.signal.throwIfAborted();
      const current = importBasis.current;
      if (!current.setupOpen || current.setupBlocked || current.activeTab !== activeTab ||
          current.revision !== basis.revision || gesture.current)
        throw new Error('The project changed while loading the drawing. Refresh and retry.');
      accept();
      setSetupOpen(false);
    } finally {
      if (importRequest.current === control) importRequest.current = null;
    }
  }
  function prepareCatalogFootprint(source: FootprintSource, name: string) {
    const { drawing, referencePoints } = readLibraryFootprintDrawing(source);
    const catalog: CatalogDrawing = {
      kind: 'footprint',
      name,
      label: `${catalogSource(source.id.split(':')[0])} · ${name}`,
      drawing,
    };
    return (paired: boolean) => {
      loadTarget('', 'footprint', { catalog, adoptName: !paired });
      setImportedFootprint({ source, referencePoints });
      setPairedFootprint(paired);
      setBases((current) => ({ ...current, footprint: basis, step: basis }));
      setSaved((current) => ({ ...current, footprint: undefined, step: undefined }));
      step.link('');
    };
  }
  async function linkedCatalogFootprint(id: string, signal: AbortSignal) {
    const local = projectFootprintSource(basis.project, id);
    if (local) return prepareCatalogFootprint(local, id.slice(id.indexOf(':') + 1));
    const detail = await capabilityHost.query('library.detail', { kind: 'footprints', id }, { signal }) as FootprintDetail;
    if (detail.id !== id || !Array.isArray(detail.footprint))
      throw new Error('The linked footprint is unavailable.');
    return prepareCatalogFootprint(detail, detail.name);
  }
  async function acceptProjectDrawing(id: string) {
    await importDrawing(async (signal) => {
      if (stepMode) {
        const owner = board?.footprints.find((footprint) => footprint.id === id);
        if (!owner || owner.locked) throw new Error('Choose an unlocked footprint for the model.');
        return () => {
          step.link(id);
          setBases((current) => ({ ...current, step: basis }));
          setSaved((current) => ({ ...current, step: undefined }));
        };
      }
      const part = tab === 'symbol' ? basis.schematic.parts.find((part) => part.id === id) : undefined;
      const footprint = board?.footprints.find((footprint) =>
        tab === 'footprint' ? footprint.id === id : footprint.symbolId === part?.id);
      const assigned = part && partFootprint(part);
      const stage = !footprint && assigned && await linkedCatalogFootprint(assigned, signal);
      if (footprint?.locked) throw new Error('Unlock the linked footprint before editing its drawing.');
      return () => {
        if (targets[tab] !== id) {
          loadTarget(id, tab);
          setSaved((current) => ({ ...current, [tab]: undefined }));
        }
        if (footprint) {
          if (targets.footprint !== footprint.id && tab !== 'footprint')
            loadTarget(footprint.id, 'footprint', { adoptName: false });
          setImportedFootprint(undefined);
          setPairedFootprint(false);
          setBases((current) => ({ ...current, footprint: basis, step: basis }));
          setSaved((current) => ({ ...current, footprint: undefined, step: undefined }));
          step.link(footprint.id);
        } else if (stage) stage(true);
        else setPairedFootprint(false);
      };
    });
  }
  async function acceptCatalogDrawing(detail: SymbolDetail | FootprintDetail) {
    await importDrawing(async (signal) => {
      const name = detail.name;
      if ('symbol' in detail && tab === 'symbol') {
        const catalog: CatalogDrawing = {
          ...readLibrarySymbolDrawing(detail.symbol),
          kind: 'symbol',
          label: `${catalogSource(detail.library)} · ${name}`,
          name,
        };
        const identity = (detail.footprint || propertyValue(detail.symbol, 'Footprint')).trim();
        const stage = identity && await linkedCatalogFootprint(identity, signal);
        return () => {
          loadTarget('', 'symbol', { catalog });
          setSaved((current) => ({ ...current, symbol: undefined }));
          if (stage) stage(true);
          else setPairedFootprint(false);
        };
      }
      if (!('symbol' in detail) && tab === 'footprint') {
        const stage = prepareCatalogFootprint(detail, name);
        return () => stage(pairedFootprint);
      }
      throw new Error('This resource does not match the active drawing.');
    });
  }
  const footprintReferencePoints = importedFootprint?.referencePoints ?? footprintTarget?.referencePoints;
  const revertAction = onRevertProject && (
    <button
      type="button"
      className={styles.toolButton}
      aria-label="Revert project to last save"
      title="Revert project to last save"
      aria-haspopup="dialog"
      disabled={!canRevertProject || busy || projectSaving || composing || setupOpen || step.gesture}
      onKeyDown={chromeEvents.onKeyDownCapture}
      onKeyUp={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          event.preventDefault();
      }}
      onClick={() => {
        if (!gesture.current) onRevertProject();
      }}
    >
      <RotateCcw size={17} aria-hidden="true" />
    </button>
  );
  const actions = (
    <>
      {nameField}
      <button
        type="button"
        className="tool-button"
        aria-label="New drawing"
        title="New component"
        aria-haspopup={pending ? 'dialog' : undefined}
        disabled={busy || projectSaving || composing || !!accepted.length || setupOpen || step.gesture}
        onClick={() => {
          if (gesture.current) return;
          if (pending) setConfirmNew(true);
          else startNewDrawing();
        }}
      >
        <Plus size={17} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="tool-button"
        aria-label="Save project"
        title="Save project"
        aria-busy={projectSaving || pendingAction === 'save'}
        disabled={busy || projectSaving || composing || !!accepted.length || setupOpen}
        onClick={() => void saveProject()}
      >
        <Save size={17} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="tool-button"
        aria-label="Place drawing"
        title="Place drawing"
        aria-busy={pendingAction === 'place'}
        disabled={!canPlace}
        onClick={place}
      >
        <PlaceDrawingIcon size={19} aria-hidden="true" />
      </button>
      {drawingToggle}
    </>
  );
  return (
    <div
      className={styles.pane}
      data-side={side}
      data-active={active || undefined}
      inert={!active && tabSwitchBlocked}
      onFocusCapture={activate}
      onPointerDownCapture={activate}
      onKeyDown={(event) => {
        event.stopPropagation();
        const shortcut = projectSaveShortcut(event);
        if (shortcut) {
          event.preventDefault();
          if (!event.repeat && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
            void saveProject(shortcut === 'saveAs');
          return;
        }
        if (event.defaultPrevented || event.key !== 'Escape') return;
        if (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        close();
      }}
      onKeyUp={(event) => {
        if (
          (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) &&
          event.target instanceof Element &&
          event.target.closest('button')
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {split && active && (
        <div className={`editor-mode-actions ${styles.sharedActions}`} {...chromeEvents}>
          {actions}
        </div>
      )}
      <header
        className={`editor-mode-bar ${styles.header}`}
        data-pane={side}
        data-active={active || undefined}
      >
        <div
          className={`editor-view-switch ${styles.tabs}`}
          {...drawingEvents}
          role="tablist"
          aria-label="Component drawing type"
          onKeyDown={(event) => {
            if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              if (['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (tabSwitchBlocked || event.repeat || gesture.current) return;
            const available: DrawingTab[] = project.pcb ? ['symbol', 'footprint', 'step'] : ['symbol'];
            const direction = event.key === 'ArrowLeft' ? -1 : 1;
            const next =
              event.key === 'Home'
                ? available[0]
                : event.key === 'End'
                  ? available.at(-1)!
                  : available[
                      (available.indexOf(activeTab) + direction + available.length) %
                        available.length
                    ];
            if (next !== activeTab) changeTab(next);
            event.currentTarget
              .querySelector<HTMLButtonElement>(`[data-drawing-tab="${next}"]`)
              ?.focus();
          }}
        >
          {(['symbol', 'footprint', 'step'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className={`reveal-button${activeTab === kind ? ' active' : ''}`}
              role="tab"
              ref={activeTab === kind ? activeTabButton : undefined}
              aria-label={drawingModes[kind].label}
              id={`${gridId}-${kind}-tab`}
              aria-controls={`${gridId}-panel`}
              aria-selected={activeTab === kind}
              tabIndex={activeTab === kind ? 0 : -1}
              data-drawing-tab={kind}
              disabled={tabSwitchBlocked || (kind !== 'symbol' && !project.pcb)}
              onClick={() => {
                if (kind !== activeTab) changeTab(kind);
              }}
            >
              {kind === 'symbol' ? (
                <SymbolIcon size={16} aria-hidden="true" />
              ) : kind === 'step' ? (
                <ModelIcon size={16} aria-hidden="true" />
              ) : (
                <FootprintIcon size={16} aria-hidden="true" />
              )}
              <span className="reveal-button-label" aria-hidden="true">
                <span>{drawingModes[kind].label}</span>
              </span>
            </button>
          ))}
        </div>
        <div className={`editor-mode-actions ${styles.modeActions}`} {...chromeEvents}>
          {!split && (
            <>
              {actions}
              <button
                type="button"
                className="tool-button editor-split-button"
                aria-label="Split editor"
                title="Split editor"
                aria-keyshortcuts={editorShortcutKeys('split')}
                disabled={!project.pcb || tabSwitchBlocked}
                onKeyDown={guardButtonActivation}
                onKeyUp={guardButtonActivation}
                onClick={toggleSplit}
              >
                <SplitEditorIcon />
              </button>
            </>
          )}
          <SidebarToggle
            className="editor-sidebar-toggle"
            visible={propertiesVisible}
            shortcut={active ? 'rightPanel' : undefined}
            onToggle={toggleSidebar}
          />
          {split && (
            <button
              type="button"
              className="tool-button editor-pane-close"
              aria-label={side === 'left' ? 'Close left pane' : 'Close right pane'}
              title={side === 'left' ? 'Close left pane' : 'Close right pane'}
              aria-keyshortcuts={active ? editorShortcutKeys('split') : undefined}
              disabled={tabSwitchBlocked}
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
              onClick={toggleSplit}
            >
              <X size={17} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
      <div className={styles.editor} {...drawingEvents}>
        <div
          className={styles.body}
          role="tabpanel"
          id={`${gridId}-panel`}
          aria-labelledby={`${gridId}-${activeTab}-tab`}
        >
          {stepMode ? (
            step.renderPanel(
              staleNotice,
              statusActions,
              propertiesVisible,
              <button
                type="button"
                className={styles.toolButton}
                aria-label="Import drawing"
                title="Import drawing"
                aria-haspopup="dialog"
                disabled={setupBlocked}
                onClick={openSetup}
                onKeyDown={chromeEvents.onKeyDownCapture}
              >
                <ImportDrawingIcon size={17} aria-hidden="true" />
              </button>,
              revertAction,
              sidebar?.sizing,
            )
          ) : (
            <DrawingWorkspace
              toolbarNotice={staleNotice}
              toolbar={
                <div className={styles.tools} role="group" aria-label="Drawing tools">
                  <div className={`${styles.toolGroup} ${styles.importGroup}`}>
                    <button
                      type="button"
                      className={styles.toolButton}
                      aria-label="Import drawing"
                      title="Import drawing"
                      aria-description={drawingSource || 'Blank drawing'}
                      aria-haspopup="dialog"
                      disabled={setupBlocked}
                      onClick={openSetup}
                      onKeyDown={chromeEvents.onKeyDownCapture}
                    >
                      <ImportDrawingIcon size={17} aria-hidden="true" />
                    </button>
                  </div>
                  <div className={styles.toolGroup}>
                    {tools.map((next) => (
                      <button
                        key={next}
                        className={styles.toolButton}
                        aria-label={next[0].toUpperCase() + next.slice(1)}
                        title={next[0].toUpperCase() + next.slice(1)}
                        aria-description={`${toolHints[next]}. Activate again to return to selection.`}
                        aria-pressed={tool === next}
                        disabled={busy || composing || fieldsInvalid}
                        onClick={() => {
                          setTool(tool === next ? 'select' : next);
                          clearStroke();
                          setSelection(null);
                          svg.current?.focus();
                        }}
                      >
                        {(() => {
                          const Icon = toolIcons[next];
                          return <Icon size={16} aria-hidden="true" />;
                        })()}
                      </button>
                    ))}
                  </div>

                  <DrawingHistoryTools
                    revertAction={revertAction}
                    onUndo={
                      (!history.length && !anchor) || busy || composing || fieldsInvalid
                        ? undefined
                        : () => undoDrawing()
                    }
                    onRedo={
                      !future.length || busy || composing || fieldsInvalid
                        ? undefined
                        : () => undoDrawing(true)
                    }
                  />
                </div>
              }
              notice={notice}
              label="Drawing properties"
              emptyIcon={DrawingIcon}
              propertiesVisible={propertiesVisible}
              dockSizing={sidebar?.sizing}
              drawers={presentation[tab].drawers}
              onDrawerChange={(drawer, open) =>
                changePresentation(tab, {
                  ...presentation[tab],
                  drawers: { ...presentation[tab].drawers, [drawer]: open },
                })
              }
              visualization={
                tab === 'symbol' ? (
                  <DrawingVisibilityRows
                    rows={symbolVisibility.map((row) =>
                      row.id === 'graphics' || row.id === 'pins' ? { ...row, color: symbolInk } : row,
                    )}
                    values={symbolDisplay.visible}
                    disabled={displayDisabled}
                    onChange={(visible) =>
                      changePlanarVisibility('symbol', { ...symbolDisplay, visible })
                    }
                  />
                ) : (
                  <DrawingVisualizationTabs
                    label="Footprint visualization"
                    tabs={['Layers', 'Objects']}
                    active={footprintDisplay.visualizationTab}
                    onChange={(visualizationTab) =>
                      changePresentation('footprint', { ...footprintDisplay, visualizationTab })
                    }
                  >
                    <DrawingVisibilityRows
                      rows={
                        footprintDisplay.visualizationTab === 'Layers'
                          ? footprintLayerRows
                          : footprintObjects
                      }
                      values={footprintDisplay.visible}
                      disabled={displayDisabled}
                      onChange={(visible) =>
                        changePlanarVisibility('footprint', { ...footprintDisplay, visible })
                      }
                    />
                  </DrawingVisualizationTabs>
                )
              }
              actions={statusActions}
              coordinates={<CanvasCoordinates coordinates={coordinates} />}
              grid={
                <GridDensityControl
                  {...drawingGrid}
                  label={`${drawingModes[tab].label} grid`}
                  disabled={drawingGrid.disabled || busy || composing || !!anchor}
                />
              }
              inspector={
                selection && (
                  <div key={selection.kind + '/' + selection.index} className={styles.properties}>
                    {properties}
                    {terminal && (
                      <button
                        type="button"
                        className="dialog-button"
                        disabled={!canTransform}
                        onClick={rotateTerminal}
                      >
                        Rotate 90°
                      </button>
                    )}
                    {terminal && (
                      <section className={styles.array}>
                        <h3>Linear array</h3>
                        <div className={styles.arrayFields}>
                          {number(
                            'Copies',
                            copies,
                            (copies) => updatePlanar({ copies }),
                            '',
                            0,
                            (value: number) => Number.isInteger(value) && value > 0,
                          )}
                          {xy('Spacing', spacing, (spacing) => updatePlanar({ spacing }))}
                          <button
                            type="button"
                            className="dialog-button"
                            disabled={!canTransform}
                            onClick={() => copyTerminals(copies)}
                          >
                            Add copies
                          </button>
                        </div>
                      </section>
                    )}
                  </div>
                )
              }
            >
              <svg
                ref={svg}
                className={styles.canvas}
                viewBox={`${center.x - halfWidth} ${center.y - halfHeight} ${halfWidth * 2} ${halfHeight * 2}`}
                preserveAspectRatio="xMidYMid meet"
                style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
                aria-label={`${drawingModes[tab].label} drawing canvas`}
                aria-description="Click to select or drag to move an object. Press Delete to remove the selection. Use the wheel or plus and minus keys to zoom. Press Home or Space to fit the drawing."
                tabIndex={0}
                onContextMenu={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  if (gesture.current) return;
                  skipClick.current = false;
                  const at = point(event.clientX, event.clientY),
                    scale = svg.current?.getScreenCTM()?.a;
                  if (!at || !scale) return;
                  const pan = event.button === 1 || event.button === 2;
                  if (!pan && (event.button !== 0 || busy || composing || fieldsInvalid)) return;
                  const target = (event.target as Element).closest('[data-drawing-kind]');
                  const object = target
                    ? {
                        kind: target.getAttribute(
                          'data-drawing-kind',
                        ) as NonNullable<Selection>['kind'],
                        index: Number(target.getAttribute('data-drawing-index')),
                      }
                    : null;
                  const picked = object && canSelect(object) ? object : null;
                  const kind = pan
                    ? 'pan'
                    : tool === 'select' && picked
                      ? 'move'
                      : ['rectangle', 'circle', 'line'].includes(tool)
                        ? 'shape'
                        : null;
                  svg.current?.focus();
                  if (!kind) return;
                  event.preventDefault();
                  gesture.current = {
                    id: event.pointerId,
                    tab,
                    kind,
                    client: { x: event.clientX, y: event.clientY },
                    point: at,
                    center,
                    scale,
                    drawings,
                    selection: picked,
                    moved: false,
                    newAnchor: !anchor,
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                  if (kind === 'shape' && !anchor) {
                    setAnchor(at);
                    setCursor(at);
                  }
                }}
                onPointerMove={(event) => {
                  const at = point(event.clientX, event.clientY),
                    session = gesture.current;
                  if (at) coordinates.update(at);
                  setCursor(at);
                  if (!session || session.tab !== tab || session.id !== event.pointerId) return;
                  if (
                    Math.hypot(
                      event.clientX - session.client.x,
                      event.clientY - session.client.y,
                    ) >= 4
                  )
                    session.moved = true;
                  if (!session.moved) return;
                  if (session.kind === 'pan')
                    updatePlanar({
                      center: {
                        x: session.center.x - (event.clientX - session.client.x) / session.scale,
                        y: session.center.y - (event.clientY - session.client.y) / session.scale,
                      },
                    });
                  else if (session.kind === 'move' && at) setDrawings(movedDrawing(session, at));
                }}
                onPointerUp={(event) => {
                  const session = gesture.current;
                  if (!session || session.tab !== tab || session.id !== event.pointerId) return;
                  gesture.current = null;
                  const at = point(event.clientX, event.clientY);
                  if (session.moved && session.kind !== 'pan') {
                    skipClick.current = true;
                    if (at && session.kind === 'shape') draw(at);
                    if (session.kind === 'move') {
                      const next = at ? movedDrawing(session, at) : session.drawings;
                      setDrawings(next);
                      if (JSON.stringify(next) !== JSON.stringify(session.drawings)) {
                        updatePlanar(({ history }) => ({ history: [...history.slice(-31), session.drawings], future: [] }));
                        setError('');
                      }
                    }
                  } else if (session.kind === 'move') {
                    skipClick.current = true;
                  }
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  if (session.kind === 'move') setSelection(session.selection);
                }}
                onPointerCancel={cancelGesture}
                onLostPointerCapture={cancelGesture}
                onPointerLeave={() => setCursor(null)}
                onClickCapture={(event) => {
                  if (skipClick.current) {
                    skipClick.current = false;
                    event.stopPropagation();
                  }
                }}
                onClick={(event) => {
                  if (busy || composing || fieldsInvalid) return;
                  svg.current?.focus();
                  const at = point(event.clientX, event.clientY);
                  if (at) draw(at);
                }}
                onKeyDown={(event) => {
                  if (
                    composing ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    gesture.current
                  )
                    return;
                  if (event.key === 'Delete' || event.key === 'Backspace') {
                    event.preventDefault();
                    if (!event.repeat) remove();
                    return;
                  }
                  if (
                    isCommandModifier(event) &&
                    !event.altKey &&
                    !event.shiftKey &&
                    event.key.toLowerCase() === 'd' &&
                    terminal
                  ) {
                    event.preventDefault();
                    if (!event.repeat) copyTerminals(1);
                    return;
                  }
                  if (isCommandModifier(event) || event.altKey || event.repeat) return;
                  if (selection && canTransform && !event.shiftKey) {
                    if (terminal && event.key.toLowerCase() === 'r') {
                      event.preventDefault();
                      rotateTerminal();
                    }
                    const delta = (
                      {
                        ArrowLeft: { x: -snapStep, y: 0 },
                        ArrowRight: { x: snapStep, y: 0 },
                        ArrowUp: { x: 0, y: -snapStep },
                        ArrowDown: { x: 0, y: snapStep },
                      } as Record<string, Point>
                    )[event.key];
                    if (delta) {
                      event.preventDefault();
                      edit({
                        ...drawings,
                        [tab]: translateDrawingSelection(tab, drawings[tab], selection, delta),
                      });
                    }
                  }
                  if (event.key === 'Home' || event.key === ' ') {
                    event.preventDefault();
                    fit();
                  }
                  if (event.key === '+' || event.key === '=') {
                    event.preventDefault();
                    zoom(1 / 1.5);
                  }
                  if (event.key === '-') {
                    event.preventDefault();
                    zoom(1.5);
                  }
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (anchor && cursor && !fieldsInvalid) draw(cursor);
                    else if (canPlace) place();
                  }
                }}
              >
                <defs>
                  <pattern
                    id={gridId}
                    data-drawing-grid
                    x={-grid.spacing / 2}
                    y={-grid.spacing / 2}
                    width={grid.spacing}
                    height={grid.spacing}
                    patternUnits="userSpaceOnUse"
                  >
                    <circle
                      cx={grid.spacing / 2}
                      cy={grid.spacing / 2}
                      r={Math.min(grid.radius, unitsPerPixel * 0.75)}
                      fill="var(--soft)"
                    />
                  </pattern>
                </defs>
                <rect
                  data-drawing-background
                  x={center.x - halfWidth}
                  y={center.y - halfHeight}
                  width={halfWidth * 2}
                  height={halfHeight * 2}
                  fill={drawingGrid.visible ? `url(#${gridId})` : 'transparent'}
                />
                {presentation[tab].visible.origin && (
                  <path
                    data-drawing-origin
                    d={`M ${center.x - halfWidth} 0 H ${center.x + halfWidth} M 0 ${center.y - halfHeight} V ${center.y + halfHeight}`}
                    stroke="var(--line)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {tab === 'symbol' ? (
                  <>
                    {symbolDisplay.visible.graphics && drawings.symbol.graphics.map(symbolGraphic)}
                    {symbolDisplay.visible.pins &&
                      drawings.symbol.pins.map((pin, index) => {
                        const vertical = pin.rotation === 90 || pin.rotation === 270;
                        const reverse = pin.rotation === 180 || pin.rotation === 270;
                        const displace = reverse ? -1 : 1;
                        return (
                          <g
                            key={index}
                            data-drawing-kind="pin"
                            data-drawing-index={index}
                            onClick={(event) => pick(event, 'pin', index)}
                            stroke={
                              selected('pin', index) ? 'var(--selection-edge)' : symbolInk
                            }
                            strokeWidth={0.2}
                            opacity={pin.hidden ? 0.4 : 1}
                          >
                            <g
                              transform={`translate(${pin.x} ${pin.y}) rotate(${-pin.rotation})`}
                              fill="none"
                            >
                              <PinStroke length={pin.length} shape={pin.shape ?? 'line'} />
                              <circle r={0.25} fill="var(--canvas)" />
                            </g>
                            <g
                              transform={`translate(${pin.x} ${pin.y}) rotate(${vertical ? -90 : 0})`}
                            >
                              {symbolDisplay.visible.pinNumbers && (
                                <text
                                  data-drawing-pin-number
                                  x={(displace * pin.length) / 2}
                                  y={-0.5}
                                  textAnchor="middle"
                                  fontSize={0.9}
                                  stroke="none"
                                  fill="var(--schematic-pin-number)"
                                >
                                  {pin.number}
                                </text>
                              )}
                              {symbolDisplay.visible.pinNames && (
                                <text
                                  data-drawing-pin-name
                                  x={displace * (pin.length + 0.7)}
                                  textAnchor={reverse ? 'end' : 'start'}
                                  dominantBaseline="central"
                                  fontSize={0.9}
                                  stroke="none"
                                  fill="var(--schematic-pin-name)"
                                >
                                  {pin.name === '~' ? '' : pin.name}
                                </text>
                              )}
                            </g>
                          </g>
                        );
                      })}
                  </>
                ) : (
                  <>
                    <g pointerEvents="none">
                      {footprintReferencePoints?.map((point, index) => {
                        if (!footprintDisplay.visible[point.layer]) return null;
                        const id = `reference-point-${index}`;
                        return (
                          <PCBGraphic
                            key={id}
                            graphic={{
                              id,
                              kind: 'point',
                              start: point,
                              end: point,
                              width: point.size,
                              layer: point.layer,
                            }}
                            color={pcbLayerColor(point.layer)}
                          />
                        );
                      })}
                    </g>
                    {drawings.footprint.graphics.map((graphic, index) => {
                      if (!footprintDisplay.visible[graphic.layer]) return null;
                      return (
                        <g
                          key={graphic.id ?? index}
                          data-drawing-kind="graphic"
                          data-drawing-index={index}
                          onClick={(event) => pick(event, 'graphic', index)}
                        >
                          <PCBGraphic
                            graphic={graphic as BoardLine}
                            color={
                              selected('graphic', index)
                                ? 'var(--pcb-selected)'
                                : pcbLayerColor(graphic.layer)
                            }
                          />
                        </g>
                      );
                    })}
                    {footprintDisplay.visible.pads &&
                      drawings.footprint.pads.map((pad, index) => {
                        const layer = visiblePadLayer(pad);
                        if (!layer) return null;
                        const mechanical = pad.type === 'np_thru_hole';
                        const fill = mechanical
                          ? 'var(--canvas)'
                          : pad.type === 'thru_hole' && !layer.endsWith('.SilkS')
                            ? 'var(--pcb-through)'
                            : pcbLayerColor(layer);
                        return (
                          <g
                            key={pad.id ?? index}
                            data-drawing-kind="pad"
                            data-drawing-index={index}
                            transform={`translate(${pad.x} ${pad.y}) rotate(${-pad.rotation})`}
                            onClick={(event) => pick(event, 'pad', index)}
                            fill={selected('pad', index) && !mechanical ? 'var(--pcb-selected)' : fill}
                          >
                            {pad.shape === 'circle' ? (
                              <circle r={pad.size.x / 2} />
                            ) : pad.shape === 'roundrect' ||
                              pad.shape === 'trapezoid' ||
                              pad.outline ? (
                              <path d={pcbPadPath(pad)} />
                            ) : (
                              <rect
                                x={-pad.size.x / 2}
                                y={-pad.size.y / 2}
                                width={pad.size.x}
                                height={pad.size.y}
                                rx={pad.shape === 'oval' ? Math.min(pad.size.x, pad.size.y) / 2 : 0}
                              />
                            )}
                            {footprintDisplay.visible.drills && pad.drill && !layer.endsWith('.SilkS') && (
                              <PadDrillGraphic
                                pad={pad}
                                fill="var(--pcb-hole)"
                                stroke={mechanical ? 'var(--pcb-outline)' : undefined}
                                strokeWidth={0.08}
                              />
                            )}
                            {footprintDisplay.visible.padNumbers && (
                              <text
                                data-drawing-pad-number
                                y={0.3}
                                textAnchor="middle"
                                fontSize={0.8}
                                fill="var(--pcb-pad-label)"
                              >
                                {pad.number}
                              </text>
                            )}
                          </g>
                        );
                      })}
                  </>
                )}
                {anchor &&
                  cursor &&
                  (tool === 'arc' ? (
                    <g
                      data-drawing-arc-preview=""
                      pointerEvents="none"
                      stroke={drawingStroke}
                      fill="none"
                    >
                      {arcPreview ? (
                        <PCBGraphic
                          graphic={arcPreview as BoardLine}
                          color={drawingStroke}
                        />
                      ) : (
                        <polyline
                          points={[anchor, ...(arcMid ? [arcMid] : []), cursor]
                            .map((p) => `${p.x},${p.y}`)
                            .join(' ')}
                          {...pointerGuideStroke}
                        />
                      )}
                      {[anchor, ...(arcMid ? [arcMid] : []), cursor].map((p, index) => (
                        <circle
                          key={index}
                          cx={p.x}
                          cy={p.y}
                          r={unitsPerPixel * 3}
                          fill="var(--canvas)"
                          strokeWidth={unitsPerPixel * 1.5}
                        />
                      ))}
                    </g>
                  ) : tool === 'rectangle' ? (
                    <rect
                      x={Math.min(anchor.x, cursor.x)}
                      y={Math.min(anchor.y, cursor.y)}
                      width={Math.abs(cursor.x - anchor.x)}
                      height={Math.abs(cursor.y - anchor.y)}
                      stroke={drawingStroke}
                      strokeWidth={0.12}
                      fill="none"
                    />
                  ) : tool === 'circle' ? (
                    <circle
                      cx={anchor.x}
                      cy={anchor.y}
                      r={Math.hypot(cursor.x - anchor.x, cursor.y - anchor.y)}
                      stroke={drawingStroke}
                      strokeWidth={0.12}
                      fill="none"
                    />
                  ) : (
                    <line
                      x1={anchor.x}
                      y1={anchor.y}
                      x2={cursor.x}
                      y2={cursor.y}
                      stroke={drawingStroke}
                      strokeWidth={0.12}
                    />
                  ))}
              </svg>
              <CanvasPlanarScale
                unitsPerPixel={unitsPerPixel}
                label={`${drawingModes[tab].label} scale`}
              />
            </DrawingWorkspace>
          )}
          {tabChanged && (
            <div
              key={activeTab}
              className={styles.tabFade}
              data-drawing-tab-fade
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      {active && setupOpen && (
        <DeferredDialog title={sourceTitle} onClose={closeDrawingSource}>
          <LibraryChooser
            kind={tab === 'symbol' ? 'symbols' : 'footprints'}
            title={sourceTitle}
            label={sourceTitle}
            actionLabel={dirty || step.dirty || ((stepMode || tab === 'symbol') && planarDirty('footprint'))
              ? 'Replace draft'
              : 'Load drawing'}
            capabilityHost={capabilityHost}
            canChoose={!setupBlocked}
            onClose={closeDrawingSource}
            onChoose={acceptCatalogDrawing}
            requireModel={stepMode}
            targetCount={
              !stepMode && tab === 'footprint'
                ? new Set(drawings.symbol.pins.map((pin) => pin.number).filter(Boolean)).size
                : undefined
            }
            projectDrawings={{
              entries: projectEntries,
              preview: previewProjectDrawing,
              open: acceptProjectDrawing,
            }}
          />
        </DeferredDialog>
      )}
      {active && confirmNew && (
        <Dialog
          compact
          title="Start a new drawing?"
          onClose={() => setConfirmNew(false)}
          footer={
            <>
              <FooterAction label="Cancel" variant="secondary" data-autofocus onClick={() => setConfirmNew(false)} />
              <FooterAction label="New drawing" onClick={startNewDrawing} />
            </>
          }
        >
          <DialogSummary>Discard symbol, footprint and model drafts.</DialogSummary>
        </Dialog>
      )}
    </div>
  );
}
