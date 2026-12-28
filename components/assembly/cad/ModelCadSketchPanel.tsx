'use client';
import ModelCadTreatment, { type Treatment } from './ModelCadTreatment';
import ModelCadAction from './ModelCadAction';
import {
  booleanOperations,
  hexagonContours,
  regularHexagon,
  replaceSketch,
  geometryAt,
  sketchPlacement,
  type SolidSketch,
} from './model-cad-parameters';
import QuantityInput from '../../QuantityInput';

import { CadError } from '../../OperationNotice';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Eraser, RotateCcw } from 'lucide-react';
import { ExtrudeIcon } from '../../EditorIcons';
import {
  BooleanProfileIcon,
  CornersIcon,
  PlaneIcon,
  profileIcons,
  SketchIcon,
  SketchSelectIcon,
} from './ModelSketchIcons';
import ModelSketchHeader, { sketchPlanes } from './ModelSketchHeader';
import {
  ModelCadDraftHistory,
  useModelCadDraftHistory,
  type DraftHistoryTarget,
} from './ModelCadDraftHistory';
import { createPortal } from 'react-dom';
import type { Point } from '@/lib/circuit';
import type { ModelCadObject, ModelCadBooleanOperation } from '@/lib/assembly/cad/geometry';
import {
  extrudeModelCadSketch,
  modelCadSketchOutlines,
  prepareModelCadSketchContour,
  prepareModelCadSketchCorners,
  modelCadSketchVertices,
  pickModelCadSketchContour,
  type ModelCadSketchContour,
  type ModelCadSketchExtrusion,
} from '@/lib/assembly/cad/sketch';
import type { PCB } from '@/lib/pcb/board';
import Select from '../../Select';
import { parseNumericInput } from '../../numeric-input';
import type { ModelCadFeatureAction } from './ModelCadFeaturePanel';
import { focusDimension, type DimensionKey, type SketchOutline } from './ModelSketchOverlay';
import ModelCadProfileList, { contourEntries } from './ModelCadProfileList';
import { useDepthDrag, type DepthInput } from './ModelExtrusionHandle';
import { sketchExtrusion, type ExtrusionHandle } from './model-cad-extrusion';
import { sketchPoint as snapPoint, type SketchPointer } from './model-cad-sketch-snaps';
import styles from './ModelCadFeaturePanel.module.css';

export type ModelCadSketchPlane = 'XY' | 'XZ' | 'YZ';
export type ModelCadSketchPhase = 'plane' | 'sketch' | 'profile' | 'extrude';
type DrawingShape = 'rectangle' | 'circle' | 'polygon';
export type ModelCadSketch = {
  placement?: readonly Pick<ModelCadObject, 'position' | 'rotation'>[];
  outlines?: readonly SketchOutline[];
  canFinish?: boolean;
  guides?: readonly ModelCadObject['position'][];
  extrusion?: ExtrusionHandle;
  span?: Point;
  focus?: Point;
  reverseView?: boolean;
  phase: ModelCadSketchPhase;
  plane: ModelCadSketchPlane;
  origin: { x: number; y: number; z: number };
  shape: DrawingShape | 'select';
  points: readonly Point[];
  cursor: SketchPointer | null;
  snapDrills?: boolean;
  closed: boolean;
  contours: readonly ModelCadSketchContour[];
  canAdjust?: boolean;
  editing?: SketchEdit;
  selectedContour?: number;
  cornerTarget?: number;
  inspectedProfile?: number;
  savedFeatureRow?: number;
  selectedCorners?: readonly number[];
};
export type SketchView = Pick<
  ModelCadSketch,
  'plane' | 'origin' | 'placement' | 'span' | 'focus' | 'reverseView'
>;
type SketchEdit = 'adjust' | Treatment;
type SketchCommand = SketchEdit | 'corners';
export type ModelCadSketchInput = {
  down: (point: SketchPointer | null, tolerance?: number) => void;
  move: (point: SketchPointer | null) => void;
  up: (point: SketchPointer | null) => void;
  cancelPointer: () => void;
  closeProfile?: () => void;
  keyDown: (key: string) => boolean;
  finish: () => void;
  exit: () => void;
  draw?: (shape: DrawingShape) => void;
  modify?: (kind: SketchCommand) => void;
  editDimension?: (key: DimensionKey) => void;
  composing?: () => boolean;
};
const contourFields = (contour: ModelCadSketchContour) => ({
  x: String(contour.position.x),
  y: String(contour.position.y),
  width: String(contour.size.x),
  height: String(contour.size.y),
});
type ContourFields = ReturnType<typeof contourFields>;

function adjustContour(
  target: ModelCadSketchContour,
  fields: ContourFields,
): ModelCadSketchContour {
  const position = {
    x: parseNumericInput(fields.x, 'Center position'),
    y: parseNumericInput(fields.y, 'Center position'),
  };
  const circle = target.profile.kind === 'circle';
  const width = parseNumericInput(fields.width, circle ? 'Diameter' : 'Width');
  const size = { x: width, y: circle ? width : parseNumericInput(fields.height, 'Height') };
  const hex =
    regularHexagon(target) && size.y !== target.size.y ? hexagonContours(size.y)[0] : null;
  const profile = hex
    ? hex.profile
    : target.profile.kind === 'polygon' && (size.x !== target.size.x || size.y !== target.size.y)
      ? {
          kind: 'polygon' as const,
          points: target.profile.points.map((point) => ({
            x: size.x === target.size.x ? point.x : (point.x / target.size.x) * size.x,
            y: size.y === target.size.y ? point.y : (point.y / target.size.y) * size.y,
          })),
        }
      : target.profile;
  if (hex) size.x = hex.size.x;
  if (Math.abs(position.x) > 100000 || Math.abs(position.y) > 100000)
    throw new Error('Sketch center must be within ±100000 mm.');
  return prepareModelCadSketchCorners(
    { ...target, position, size, profile },
    target.cornerTreatment ?? null,
  );
}

export default function ModelCadSketchPanel({
  draftHistory,
  depthInput,
  profileDock,
  headerTools,
  featureToolbar,
  board,
  seed,
  source,
  disabled,
  revision,
  baseRevision,
  onClose,
  onHideSettings,
  onPreview,
  onApply,
  onSketchChange,
  onInput,
  onAlignView,
  onLeaveView,
  onReturnCanvasFocus,
  phase,
  onPhaseChange,
  onStartProfiles,
}: {
  board: PCB | null;
  seed: ModelCadObject;
  source?: SolidSketch | null;
  draftHistory: DraftHistoryTarget;
  depthInput: DepthInput;
  profileDock: HTMLDivElement | null;
  headerTools: ReactNode;
  featureToolbar: HTMLDivElement | null;
  disabled: boolean;
  revision: string;
  baseRevision: string;
  onClose: () => void;
  onHideSettings: () => void;
  onPreview: (object: ModelCadObject | null) => void;
  onApply: (action: ModelCadFeatureAction) => Promise<void>;
  onSketchChange: (sketch: ModelCadSketch | null) => void;
  onInput: (input: ModelCadSketchInput | null) => void;
  onAlignView: (view: SketchView) => void;
  onLeaveView: () => void;
  onReturnCanvasFocus?: () => void;
  phase: ModelCadSketchPhase;
  onPhaseChange: (phase: ModelCadSketchPhase) => void;
  onStartProfiles?: (view: Pick<SketchView, 'origin' | 'plane'>) => void;
}) {
  const [shape, setShape] = useState<ModelCadSketch['shape']>(source ? 'select' : 'rectangle');
  const [plane, setPlane] = useState<ModelCadSketchPlane>('XY');
  const [preset, setPreset] = useState('draw');
  const [dimensions, setDimensions] = useState({
    flats: '5.5',
    bore: '2.5',
    X: String(seed.position.x),
    Y: String(seed.position.y),
    Z: String((board?.thickness ?? 0) / 2),
  });
  const profiles = !!onStartProfiles && preset === 'profiles';
  const focusDimensions = useRef(dimensions);
  const presetFace = useMemo(() => {
    if (phase !== 'plane' || (preset !== 'hexagon' && preset !== 'bored')) return null;
    try {
      return {
        contours: hexagonContours(
          parseNumericInput(dimensions.flats, 'Across flats'),
          preset === 'bored' ? parseNumericInput(dimensions.bore, 'Bore diameter') : undefined,
        ),
        error: '',
      };
    } catch (cause) {
      return { contours: null, error: (cause as Error).message };
    }
  }, [phase, preset, dimensions]);
  const [offsets, setOffsets] = useState({
    XY: '0',
    XZ: '0',
    YZ: '0',
  });
  const [points, setPoints] = useState<Point[]>([]);
  const [contours, setContours] = useState<ModelCadSketchContour[]>(() => source?.contours ?? []);
  const history = useModelCadDraftHistory(contours);
  const [editing, setEditing] = useState<SketchEdit | null>(null);
  const [selectedContour, setSelectedContour] = useState(Math.max(0, contours.length - 1));
  const [inspectedProfile, setInspectedProfile] = useState<number>();
  const [adjustment, setAdjustment] = useState<ContourFields | null>(null);
  const [cornerSelection, setCornerSelection] = useState('all');
  const [cornerDistance, setCornerDistance] = useState('1');
  const [contourOperation, setContourOperation] = useState<ModelCadBooleanOperation>('union');
  const [operation, setOperation] = useState<ModelCadBooleanOperation>('union');
  const [cursor, setCursor] = useState<SketchPointer | null>(null);
  const [closed, setClosed] = useState(false);
  const [depth, setDepth] = useState(String(source?.size.z ?? seed.size.z));
  const [direction, setDirection] = useState<'positive' | 'negative' | 'symmetric'>(
    source ? 'symmetric' : 'positive',
  );
  const depthHistory = useModelCadDraftHistory({ depth, direction });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const drag = useRef<Point | null>(null);
  const adjustDrag = useRef<{ start: Point; fields: ContourFields; center: Point } | null>(null);
  const composition = useRef(false);
  const sheet = useRef<HTMLElement>(null);
  const pendingDimension = useRef<DimensionKey | null>(null);
  const focusDepth = useRef(depth);
  const focusOffset = useRef(offsets[plane]);
  const focusCornerDistance = useRef(cornerDistance);
  const focusAdjustment = useRef<ContourFields | null>(null);
  const leaveView = useRef(onLeaveView);
  leaveView.current = onLeaveView;
  // Release the plane before the next profile installs its view and picking
  // handlers on the same canvas in this commit.
  useLayoutEffect(() => () => leaveView.current(), []);
  const stale = revision !== baseRevision;
  const blocked = disabled || busy || stale;
  const dragDepth = useDepthDrag(
    depthInput,
    phase === 'extrude' && !blocked,
    composition,
    (value) => {
      depthHistory.remember();
      setDepth(String(value));
      setError('');
    },
  );
  const workplane = useMemo(() => {
    if (source) return { origin: { x: 0, y: 0, z: 0 }, error: '' };
    try {
      const offset = parseNumericInput(offsets[plane], 'Plane offset');
      if (Math.abs(offset) > 100000) throw new Error('Plane offset must be within ±100000 mm.');
      function coordinate(axis: 'X' | 'Y' | 'Z', fallback: number) {
        if (!profiles) return fallback;
        const value = parseNumericInput(dimensions[axis], 'Origin ' + axis);
        if (Math.abs(value) > 100000) throw new Error('Origin must be within ±100000 mm.');
        return value;
      }
      return {
        origin: {
          x: plane === 'YZ' ? offset : coordinate('X', seed.position.x),
          y: plane === 'XZ' ? offset : coordinate('Y', seed.position.y),
          z: plane === 'XY' ? offset : coordinate('Z', (board?.thickness ?? 0) / 2),
        },
        error: '',
      };
    } catch (cause) {
      return { origin: null, error: (cause as Error).message };
    }
  }, [
    plane,
    offsets,
    seed.position.x,
    seed.position.y,
    board?.thickness,
    source,
    dimensions,
    profiles,
  ]);
  const origin = workplane.origin;
  const span = source?.size;
  const placement = useMemo(
    () => (source ? sketchPlacement(seed, source.path) : undefined),
    [seed, source],
  );
  useLayoutEffect(() => {
    if (stale) onLeaveView();
    else if (source && origin && phase === 'sketch')
      onAlignView({ plane, origin, span, placement });
  }, [stale, source, origin, plane, phase, span, placement, onAlignView, onLeaveView]);
  const currentContour = useMemo(() => {
    if (shape === 'select' || !points.length) return { contour: null, error: '' };
    try {
      return {
        contour: prepareModelCadSketchContour(shape, points, contours.length ? operation : 'union'),
        error: '',
      };
    } catch (cause) {
      return { contour: null, error: (cause as Error).message };
    }
  }, [shape, points, contours.length, operation]);
  const acceptedContours = useMemo(
    () => [...contours, ...(currentContour.contour ? [currentContour.contour] : [])],
    [contours, currentContour.contour],
  );
  const selected = contours[selectedContour];
  const adjusting = editing === 'adjust';
  const original = adjusting && selected ? contourFields(selected) : null;
  const adjustmentChanged =
    adjustment &&
    original &&
    (adjustment.x !== original.x ||
      adjustment.y !== original.y ||
      adjustment.width !== original.width ||
      adjustment.height !== original.height);
  const editingResult = useMemo(() => {
    if (!editing) return { contours: acceptedContours, error: '' };
    try {
      const target = contours[selectedContour];
      if (!target) throw new Error('Draw a closed contour before modifying the sketch.');
      if (selectedContour === 0 && contourOperation !== 'union')
        throw new Error('The first sketch contour must use Union.');
      const next =
        editing === 'adjust'
          ? adjustContour(
              { ...target, operation: contourOperation },
              adjustment ?? contourFields(target),
            )
          : prepareModelCadSketchCorners(target, {
              kind: editing,
              distanceMm: parseNumericInput(
                cornerDistance,
                editing === 'fillet' ? 'Fillet radius' : 'Chamfer distance',
              ),
              corners:
                cornerSelection === 'all'
                  ? modelCadSketchVertices(target).map((_, index) => index)
                  : cornerSelection.split(',').map(Number),
            });
      return {
        contours: contours.map((contour, index) => (index === selectedContour ? next : contour)),
        error: '',
      };
    } catch (cause) {
      return { contours: null, error: (cause as Error).message };
    }
  }, [
    editing,
    adjustment,
    acceptedContours,
    contours,
    selectedContour,
    cornerSelection,
    cornerDistance,
    contourOperation,
  ]);
  const combined = presetFace?.contours ?? editingResult.contours ?? acceptedContours;
  const pendingContour =
    points.length > 0 && (!currentContour.contour || (!closed && shape !== 'polygon'));
  const canAdjust =
    !editing && !pendingContour && (!points.length || closed) && acceptedContours.length > 0;
  useLayoutEffect(() => {
    const key = pendingDimension.current;
    pendingDimension.current = null;
    if (adjusting && key) focusDimension(sheet.current, key);
  }, [adjusting]);
  const parameters = useMemo<ModelCadSketchExtrusion | null>(
    () =>
      origin && combined.length
        ? ({
            id: seed.id,
            name: 'Extrusion',
            plane,
            origin,
            contours: combined,
            distance: 1,
            direction: 'symmetric',
            material: seed.material,
            opacity: seed.opacity,
            ...(seed.color === undefined ? {} : { color: seed.color }),
          } satisfies ModelCadSketchExtrusion)
        : null,
    [origin, combined, plane, seed],
  );
  const profileResult = useMemo(() => {
    try {
      if (editingResult.error) throw new Error(editingResult.error);
      if (!parameters) throw new Error(workplane.error || 'Draw a closed sketch contour.');
      if (pendingContour)
        throw new Error(currentContour.error || 'Close the current sketch contour.');
      return { object: extrudeModelCadSketch(parameters), error: '' };
    } catch (cause) {
      return { object: null, error: (cause as Error).message };
    }
  }, [parameters, workplane.error, pendingContour, currentContour.error, editingResult.error]);
  const parsed = useMemo(() => {
    try {
      if (!parameters || !profileResult.object) throw new Error(profileResult.error);
      const input: ModelCadSketchExtrusion = {
        ...parameters,
        distance: parseNumericInput(depth, 'Extrusion distance'),
        direction,
      };
      const extrusion = extrudeModelCadSketch(input);
      return {
        object: source ? replaceSketch(seed, source, extrusion) : extrusion,
        input,
        error: '',
      };
    } catch (cause) {
      return { object: null, input: null, error: (cause as Error).message };
    }
  }, [parameters, profileResult, depth, direction, source, seed]);
  const ready = Boolean(profileResult.object && !pendingContour);
  const paths = useMemo(
    () => (phase === 'extrude' ? modelCadSketchOutlines(combined) : []),
    [phase, combined],
  );
  const limits = useMemo(
    () =>
      phase === 'extrude' && !blocked && parsed.input && paths.length
        ? sketchExtrusion(
            parsed.input,
            paths,
            dragDepth ?? parsed.input.distance,
            source ? geometryAt(seed, source.path).shape.topDiameterMm : undefined,
          )
        : undefined,
    [phase, blocked, parsed.input, paths, dragDepth, source, seed],
  );
  const selectedCorners = useMemo(() => {
    if (editing !== 'fillet' && editing !== 'chamfer') return undefined;
    return cornerSelection === 'all'
      ? modelCadSketchVertices(selected).map((_, index) => index)
      : cornerSelection.split(',').map(Number);
  }, [editing, cornerSelection, selected]);
  const canFinish = editing ? !!editingResult.contours && !!profileResult.object : ready;
  const currentIndex =
    editing || (shape === 'select' && combined[selectedContour])
      ? selectedContour
      : combined.length - 1;
  const cornerTarget =
    acceptedContours[currentIndex]?.profile.kind === 'circle'
      ? acceptedContours.findLastIndex((item) => item.profile.kind !== 'circle')
      : currentIndex;
  const sketch = useMemo<ModelCadSketch | null>(
    () =>
      !stale && origin
        ? {
            phase,
            ...limits,
            placement,
            span,
            plane,
            origin,
            shape,
            points,
            cursor,
            snapDrills: shape === 'circle' && !editing && (!points.length || closed),
            closed,
            contours: combined,
            inspectedProfile,
            canAdjust,
            canFinish,
            editing: editing ?? undefined,
            selectedContour: editing || shape === 'select' ? currentIndex : undefined,
            cornerTarget: cornerTarget >= 0 ? cornerTarget : undefined,
            selectedCorners,
          }
        : null,
    [
      phase,
      limits,
      placement,
      span,
      stale,
      plane,
      origin,
      shape,
      points,
      cursor,
      closed,
      combined,
      inspectedProfile,
      canAdjust,
      canFinish,
      editing,
      currentIndex,
      cornerTarget,
      selectedCorners,
    ],
  );
  useLayoutEffect(() => {
    onSketchChange(sketch);
  }, [sketch, onSketchChange]);
  useLayoutEffect(() => () => onSketchChange(null), [onSketchChange]);
  useLayoutEffect(() => {
    onPreview(phase === 'extrude' && !blocked && dragDepth === null ? parsed.object : null);
  }, [phase, blocked, parsed.object, dragDepth, onPreview]);
  useLayoutEffect(() => () => onPreview(null), [onPreview]);
  function clearCurrent() {
    drag.current = null;
    setPoints([]);
    setClosed(false);
    setCursor(null);
    setError('');
  }
  const completedStroke = closed && currentContour.contour ? acceptedContours : undefined;
  function clearSketch() {
    if (blocked || editing || composition.current || drag.current) return;
    if (contours.length || completedStroke) {
      // The newest closed stroke may not have been transferred to contours yet.
      if (completedStroke) history.record(contours, completedStroke);
      else history.remember();
      setContours([]);
    }
    if (shape === 'select') setShape('rectangle');
    setOperation('union');
    clearCurrent();
  }
  function replaceContours(next: ModelCadSketchContour[]) {
    history.remember();
    setContours(next);
  }
  function retainCurrent() {
    if (blocked || composition.current || editing || drag.current) return false;
    if (pendingContour) {
      setError('Finish this contour or press Escape before changing tools.');
      return false;
    }
    if (currentContour.contour && (closed || shape === 'polygon'))
      replaceContours([...contours, currentContour.contour]);
    setEditing(null);
    clearCurrent();
    return true;
  }
  const cornerTool = useRef<Treatment | undefined>(undefined);
  function beginModify(kind: SketchCommand, index?: number) {
    if (blocked || composition.current || editing || drag.current) return;
    if (kind === 'adjust' && !canAdjust) return;
    if (pendingContour) {
      setError('Close the current sketch contour before modifying it.');
      return;
    }
    const targetIndex = kind === 'adjust' ? (index ?? currentIndex) : cornerTarget;
    const target = acceptedContours[targetIndex];
    if (!target) {
      setError('Draw a closed contour before modifying the sketch.');
      return;
    }
    retainCurrent();
    setSelectedContour(targetIndex);
    if (kind === 'adjust') setAdjustment(contourFields(target));
    setCornerSelection(target.cornerTreatment?.corners.join(',') ?? 'all');
    setCornerDistance(String(target.cornerTreatment?.distanceMm ?? 1));
    setContourOperation(target.operation);
    cornerTool.current = kind === 'corners' || kind === 'adjust' ? undefined : kind;
    setEditing(kind === 'corners' ? (target.cornerTreatment?.kind ?? 'fillet') : kind);
  }
  function applySketchEdit() {
    if (
      blocked ||
      composition.current ||
      adjustDrag.current ||
      !editing ||
      !editingResult.contours ||
      !profileResult.object
    )
      return;
    const next = editingResult.contours[selectedContour];
    if (
      !adjusting ||
      next.operation !== selected.operation ||
      next.position.x !== selected.position.x ||
      next.position.y !== selected.position.y ||
      next.size.x !== selected.size.x ||
      next.size.y !== selected.size.y
    )
      replaceContours(editingResult.contours);
    cancelSketchEdit();
  }
  function cancelSketchEdit() {
    if (composition.current) return;
    adjustDrag.current = null;
    setEditing(null);
    setError('');
    onReturnCanvasFocus?.();
  }
  function selectContour(index: number, corner?: number): boolean {
    if (blocked || composition.current || adjustDrag.current) return false;
    const target = contours[index];
    if (!target) return false;
    if (!adjusting && target.profile.kind === 'circle') {
      setError('Pick a rectangle or polygon to edit its corners.');
      return false;
    }
    if (index === selectedContour && corner === undefined) return true;
    if (
      index !== selectedContour &&
      selected &&
      !adjusting &&
      (editing !== (cornerTool.current ?? selected.cornerTreatment?.kind ?? 'fillet') ||
        cornerDistance !== String(selected.cornerTreatment?.distanceMm ?? 1) ||
        cornerSelection !== (selected.cornerTreatment?.corners.join(',') ?? 'all'))
    ) {
      setError('Apply or cancel the current edit before selecting another contour.');
      return false;
    }
    if (adjusting) {
      if (index === selectedContour) return true;
      if (adjustmentChanged || contourOperation !== selected.operation) {
        setError('Apply or cancel the adjustment before selecting another contour.');
        return false;
      }
      setAdjustment(contourFields(target));
    }
    if (index !== selectedContour && !adjusting) {
      setEditing(cornerTool.current ?? target.cornerTreatment?.kind ?? 'fillet');
      setCornerDistance(String(target.cornerTreatment?.distanceMm ?? 1));
    }
    setSelectedContour(index);
    setCornerSelection(
      corner === undefined ? (target.cornerTreatment?.corners.join(',') ?? 'all') : String(corner),
    );
    setContourOperation(target.operation);
    setError('');
    return true;
  }
  function moveAdjustment(raw: SketchPointer) {
    const gesture = adjustDrag.current;
    if (!gesture) return;
    const delta = snapPoint({
      x: raw.x - gesture.start.x,
      y: raw.y - gesture.start.y,
      gridStep: raw.gridStep,
    });
    const x = delta.x ? String(gesture.center.x + delta.x) : gesture.fields.x;
    const y = delta.y ? String(gesture.center.y + delta.y) : gesture.fields.y;
    setAdjustment((previous) =>
      previous?.x === x && previous.y === y ? previous : { ...gesture.fields, x, y },
    );
    setError('');
  }
  function cancelAdjustmentDrag() {
    if (!adjustDrag.current) return;
    setAdjustment(adjustDrag.current.fields);
    adjustDrag.current = null;
  }
  function restoreSketch(redo: boolean) {
    if (blocked || editing || composition.current || drag.current) return;
    if (points.length) {
      if (redo) return;
      if (completedStroke) history.undoPending(completedStroke);
    } else {
      const restored = history.step(redo);
      if (!restored) return;
      setContours(restored);
      if (!restored.length && shape === 'select') setShape('rectangle');
      setOperation(restored.at(-1)?.operation ?? 'union');
    }
    clearCurrent();
    onReturnCanvasFocus?.();
  }
  function enterSketch() {
    if (blocked || !origin || composition.current) return;
    setError('');
    if (profiles && phase === 'plane') {
      onStartProfiles({ plane, origin });
      return;
    }
    if (presetFace) {
      if (!presetFace.contours || !ready) return;
      setContours(presetFace.contours);
      setClosed(true);
      onPhaseChange('profile');
      onReturnCanvasFocus?.();
      return;
    }
    if (phase !== 'plane') {
      if (!retainCurrent()) return;
      setSelectedContour(currentIndex);
      setShape('select');
    }
    onPhaseChange('sketch');
    if (!source) onAlignView({ plane, origin });
    onReturnCanvasFocus?.();
  }
  function finishSketch() {
    if (blocked || !ready || editing || composition.current || drag.current) return;
    setClosed(true);
    setCursor(null);
    setError('');
    onLeaveView();
    onPhaseChange('profile');
    onReturnCanvasFocus?.();
  }
  useLayoutEffect(() => {
    onInput(
      phase !== 'sketch'
        ? null
        : {
            down: (raw, tolerance = 0.75) => {
              if (blocked || composition.current) return;
              if (editing || shape === 'select') {
                if (raw) {
                  const hit = pickModelCadSketchContour(
                    adjusting ? combined : contours,
                    raw,
                    tolerance,
                  );
                  if (!hit) return;
                  if (!editing) {
                    if (!canAdjust) return;
                    beginModify('adjust', hit.contour);
                  } else if (!selectContour(hit.contour, hit.corner)) return;
                  if ((!editing || adjusting) && editingResult.contours) {
                    const target = editingResult.contours[hit.contour];
                    adjustDrag.current = {
                      start: raw,
                      fields:
                        adjusting && adjustment && hit.contour === selectedContour
                          ? adjustment
                          : contourFields(target),
                      center: target.position,
                    };
                  }
                }
                return;
              }
              if (contours.length >= 6) {
                setError('A sketch supports up to six contours. Undo a contour to continue.');
                return;
              }
              if (!raw) {
                setError('The sketch plane is edge-on. Align the view to draw.');
                return;
              }
              if (closed && currentContour.contour) {
                if (contours.length >= 5) {
                  setError('A sketch supports up to six contours. Undo a contour to continue.');
                  return;
                }
                replaceContours([...contours, currentContour.contour]);
              }
              const point = snapPoint(raw);
              setCursor(raw.snapLabel ? raw : point);
              if (shape === 'polygon') {
                if (
                  !closed &&
                  points.length >= 3 &&
                  point.x === points[0].x &&
                  point.y === points[0].y
                )
                  setClosed(true);
                else if (!closed && points.length >= 128) {
                  setError('A polyline supports up to 128 vertices. Close the profile to finish.');
                  return;
                } else {
                  setPoints((previous) =>
                    closed
                      ? [point]
                      : previous.length &&
                          previous.at(-1)!.x === point.x &&
                          previous.at(-1)!.y === point.y
                        ? previous
                        : [...previous, point],
                  );
                  setClosed(false);
                }
              } else {
                const anchor = !closed && points.length === 2 ? points[0] : point;
                drag.current = anchor;
                setPoints([anchor, point]);
                setClosed(false);
              }
              setError('');
            },
            move: (raw) => {
              if (blocked || composition.current) return;
              if (!raw) {
                setCursor(null);
                return;
              }
              if (adjusting) {
                moveAdjustment(raw);
                return;
              }
              if (editing) return;
              const point = snapPoint(raw);
              setCursor((previous) =>
                previous?.x === point.x &&
                previous?.y === point.y &&
                previous?.snapLabel === raw.snapLabel
                  ? previous
                  : raw.snapLabel
                    ? raw
                    : point,
              );
              const anchor =
                drag.current ??
                (shape !== 'polygon' && !closed && points.length === 2 ? points[0] : null);
              if (anchor) setPoints([anchor, point]);
            },
            up: (raw) => {
              if (adjustDrag.current) {
                if (blocked || composition.current || !raw) cancelAdjustmentDrag();
                else moveAdjustment(raw);
                adjustDrag.current = null;
                return;
              }
              if (!drag.current) return;
              if (!blocked && raw) {
                const point = snapPoint(raw);
                const dx = Math.abs(point.x - drag.current.x);
                const dy = Math.abs(point.y - drag.current.y);
                setPoints([drag.current, point]);
                setClosed(shape === 'circle' ? dx > 0 || dy > 0 : dx > 0 && dy > 0);
              }
              drag.current = null;
            },
            cancelPointer: () => {
              cancelAdjustmentDrag();
              if (drag.current) clearCurrent();
            },
            closeProfile: () => {
              if (
                !blocked &&
                !editing &&
                !composition.current &&
                shape === 'polygon' &&
                points.length >= 3
              )
                setClosed(true);
            },
            keyDown: (key) => {
              if (composition.current) return true;
              if (blocked) return false;
              if (key === 'Escape') {
                if (editing) {
                  if (adjustDrag.current) cancelAdjustmentDrag();
                  else cancelSketchEdit();
                  return true;
                }
                if (drag.current || (!closed && points.length)) clearCurrent();
                setCursor(null);
                return true;
              }
              if (key === 'Enter') {
                if (editing) {
                  applySketchEdit();
                  return true;
                }
                finishSketch();
                return true;
              }
              if (key === 'Backspace' && shape === 'polygon' && !editing) {
                setPoints((previous) => previous.slice(0, -1));
                setClosed(false);
                return true;
              }
              return false;
            },
            finish: editing ? applySketchEdit : finishSketch,
            exit: onClose,
            composing: () => composition.current || !!drag.current || !!adjustDrag.current,
            editDimension: (key) => {
              if (blocked || drag.current || adjustDrag.current || composition.current) return;
              if (adjusting) focusDimension(sheet.current, key);
              else if (canAdjust) {
                pendingDimension.current = key;
                beginModify('adjust');
              }
            },
            draw: (next) => {
              if (retainCurrent()) setShape(next);
            },
            modify: beginModify,
          },
    );
    return () => onInput(null);
  });
  async function apply() {
    if (
      blocked ||
      dragDepth !== null ||
      !parsed.object ||
      composition.current ||
      phase !== 'extrude'
    )
      return;
    setBusy(true);
    setError('');
    try {
      if (!parsed.input) return;
      if (source) await onApply({ kind: 'solid', object: parsed.object });
      else await onApply({ kind: 'sketch', sketch: parsed.input, object: parsed.object });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const errorText = stale
    ? 'The project changed. Start the sketch again.'
    : error ||
      editingResult.error ||
      (phase === 'plane'
        ? workplane.error || presetFace?.error || (presetFace && profileResult.error)
        : phase === 'extrude'
          ? parsed.error
          : closed ||
              (shape === 'polygon' && points.length >= 3) ||
              (!points.length && contours.length)
            ? profileResult.error
            : '');
  const title =
    phase === 'plane'
      ? 'Sketch plane'
      : phase === 'sketch'
        ? 'Sketch'
        : phase === 'profile'
          ? 'Sketch profile'
          : 'Extrude';
  const drawingTool = editing
    ? adjusting
      ? { name: 'Edit contour', icon: SketchSelectIcon }
      : { name: 'Corners', icon: CornersIcon }
    : shape === 'select'
      ? { name: 'Select profile', icon: SketchSelectIcon }
      : {
          name: { rectangle: 'Rectangle', circle: 'Circle', polygon: 'Polyline' }[shape],
          icon: profileIcons[shape],
        };
  const cancelExtrusion = () => {
    if (busy || composition.current) return;
    setError('');
    onPhaseChange('profile');
    onReturnCanvasFocus?.();
  };
  const close = () => {
    if (busy || composition.current) return;
    if (!stale && editing) cancelSketchEdit();
    else if (!stale && phase === 'sketch') onHideSettings();
    else if (!stale && phase === 'extrude') cancelExtrusion();
    else onClose();
  };
  const normalAxis = plane === 'XY' ? 'Z' : plane === 'XZ' ? 'Y' : 'X';
  const positionAxes: ('X' | 'Y' | 'Z')[] =
    plane === 'XY' ? ['X', 'Y'] : plane === 'XZ' ? ['X', 'Z'] : ['Y', 'Z'];
  const circle = selected?.profile.kind === 'circle';
  const adjustmentFields: { key: keyof ContourFields; label: string }[] = [
    { key: 'x', label: `Center ${positionAxes[0]}` },
    { key: 'y', label: `Center ${positionAxes[1]}` },
  ];
  if (selected && regularHexagon(selected))
    adjustmentFields.push({ key: 'height', label: 'Across flats' });
  else {
    adjustmentFields.push({ key: 'width', label: circle ? 'Diameter' : 'Width' });
    if (!circle) adjustmentFields.push({ key: 'height', label: 'Height' });
  }
  const hasSettings = phase !== 'sketch' || !!editing || (shape !== 'select' && !!combined.length);
  return (
    <aside
      ref={sheet}
      className={styles.settings}
      data-cad-strip={
        phase === 'sketch' && editing
          ? adjusting
            ? 'dimensions'
            : 'corners'
          : phase === 'plane' || phase === 'extrude'
            ? 'operation'
            : undefined
      }
      aria-label={phase === 'profile' ? title : `${title} settings`}
      onCompositionStart={() => {
        composition.current = true;
      }}
      onCompositionEnd={() => {
        composition.current = false;
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.defaultPrevented) return;
        if (
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229 ||
          composition.current
        ) {
          if (event.key === 'Enter') event.preventDefault();
          return;
        }
        if (event.key === 'Enter' && editing && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (!event.repeat) applySketchEdit();
          return;
        }
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          if (event.target instanceof HTMLInputElement) {
            if (adjusting) {
              setAdjustment(focusAdjustment.current);
              setError('');
            } else if (editing) setCornerDistance(focusCornerDistance.current);
            else if (phase === 'plane' && event.target.closest('[data-profile-dimension]'))
              setDimensions(focusDimensions.current);
            else if (phase === 'plane')
              setOffsets((previous) => ({ ...previous, [plane]: focusOffset.current }));
            else setDepth(focusDepth.current);
            return;
          }
          if (editing) cancelSketchEdit();
          else if (phase !== 'sketch') close();
        }
      }}
    >
      <ModelSketchHeader
        tools={headerTools}
        title={phase === 'sketch' ? drawingTool.name : title}
        icon={
          phase === 'extrude' ? ExtrudeIcon : phase === 'sketch' ? drawingTool.icon : SketchIcon
        }
        plane={phase === 'plane' ? undefined : plane}
        collapsible={phase !== 'profile' && hasSettings && !(phase === 'plane' && headerTools)}
        closeLabel={
          !stale && editing
            ? 'Cancel sketch operation'
            : !stale && phase === 'sketch'
              ? 'Close sketch settings'
              : phase === 'profile'
                ? 'Discard sketch'
                : 'Cancel'
        }
        closeDisabled={busy}
        onClose={close}
      />
      {featureToolbar &&
        createPortal(
          phase === 'plane' ? (
            <>
              {sketchPlanes.map((axis) => (
                <button
                  type="button"
                  key={axis}
                  className={styles.planeTool + ' tool-button ' + (axis === plane ? 'active' : '')}
                  aria-label={axis + ' plane'}
                  aria-pressed={axis === plane}
                  disabled={blocked}
                  onClick={() => {
                    if (!composition.current) {
                      setPlane(axis);
                      setError('');
                    }
                  }}
                >
                  <PlaneIcon plane={axis} size={19} />
                  {axis}
                </button>
              ))}
            </>
          ) : phase === 'sketch' ? (
            !editing && (
              <>
                <ModelCadDraftHistory
                  target={draftHistory}
                  label="sketch edit"
                  canUndo={!blocked && (!!points.length || history.canUndo)}
                  canRedo={!blocked && !points.length && history.canRedo}
                  onStep={restoreSketch}
                />
                <button
                  type="button"
                  className="tool-button"
                  aria-label="Clear sketch"
                  title="Clear sketch"
                  disabled={blocked}
                  onClick={clearSketch}
                >
                  <Eraser size={17} aria-hidden />
                </button>
              </>
            )
          ) : (
            <>
              <button
                type="button"
                className="tool-button"
                disabled={blocked || dragDepth !== null}
                onClick={enterSketch}
                title="Edit sketch"
                aria-label="Edit sketch"
              >
                <SketchIcon size={17} aria-hidden />
              </button>
              {phase === 'extrude' && (
                <ModelCadDraftHistory
                  target={draftHistory}
                  label="extrusion edit"
                  canUndo={!blocked && dragDepth === null && depthHistory.canUndo}
                  canRedo={!blocked && dragDepth === null && depthHistory.canRedo}
                  onStep={(redo) => {
                    if (composition.current) return;
                    const step = depthHistory.step(redo);
                    if (!step) return;
                    setDepth(step.depth);
                    setDirection(step.direction);
                    setError('');
                  }}
                />
              )}
            </>
          ),
          featureToolbar,
        )}
      <ModelCadProfileList
        target={phase === 'sketch' ? profileDock : null}
        name="Profiles"
        items={contourEntries(combined)}
        onInspect={setInspectedProfile}
        current={currentIndex}
        onSelect={
          phase !== 'sketch' || blocked || (!canAdjust && !editing)
            ? undefined
            : (index) => {
                if (editing) selectContour(index);
                else beginModify('adjust', index);
              }
        }
      />
      {phase !== 'profile' && hasSettings && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (phase === 'plane') enterSketch();
            else if (phase === 'sketch' && editing) applySketchEdit();
            else if (phase === 'extrude') void apply();
          }}
        >
          <div
            className={styles.properties}
            key={editing && !adjusting ? 'corners' : editing || phase}
          >
            {phase === 'plane' ? (
              <div className={styles.fields}>
                <label>
                  <span>{profiles ? 'Origin ' + normalAxis : 'Offset'}</span>
                  <QuantityInput
                    unit={'mm'}
                    aria-label="Sketch plane offset (mm)"
                    inputMode="decimal"
                    value={offsets[plane]}
                    disabled={blocked}
                    onFocus={() => {
                      focusOffset.current = offsets[plane];
                    }}
                    onValueChange={(inputValue) => {
                      setOffsets((previous) => ({ ...previous, [plane]: inputValue }));
                      setError('');
                    }}
                  />
                </label>
                <label>
                  <span>Profile</span>
                  <Select
                    label="Sketch profile"
                    value={preset}
                    disabled={blocked}
                    options={[
                      { value: 'draw', label: 'Draw on plane' },
                      ...(onStartProfiles ? [{ value: 'profiles', label: 'Extrude and cut' }] : []),
                      { value: 'hexagon', label: 'Hexagon' },
                      { value: 'bored', label: 'Hexagon with bore' },
                    ]}
                    onChange={(value) => {
                      if (!composition.current) setPreset(value);
                    }}
                  />
                </label>
                {profiles &&
                  positionAxes.map((axis) => (
                    <label key={axis} data-profile-dimension>
                      <span>Origin {axis}</span>
                      <QuantityInput
                        unit="mm"
                        aria-label={'Sketch origin ' + axis + ' (mm)'}
                        value={dimensions[axis]}
                        disabled={blocked}
                        onFocus={() => {
                          focusDimensions.current = dimensions;
                        }}
                        onValueChange={(value) =>
                          setDimensions((previous) => ({ ...previous, [axis]: value }))
                        }
                      />
                    </label>
                  ))}
                {presetFace && (
                  <>
                    {(['flats', 'bore'] as const).map((key) => {
                      if (key === 'bore' && preset !== 'bored') return null;
                      const label = key === 'flats' ? 'Across flats' : 'Bore diameter';
                      return (
                        <label key={key} data-profile-dimension>
                          <span>{label}</span>
                          <QuantityInput
                            unit="mm"
                            aria-label={label + ' (mm)'}
                            inputMode="decimal"
                            value={dimensions[key]}
                            disabled={blocked}
                            onFocus={() => {
                              focusDimensions.current = dimensions;
                            }}
                            onValueChange={(value) =>
                              setDimensions((previous) => ({ ...previous, [key]: value }))
                            }
                          />
                        </label>
                      );
                    })}
                  </>
                )}
              </div>
            ) : phase === 'sketch' && editing ? (
              <div className={styles.fields}>
                {adjusting && adjustment ? (
                  <>
                    {selectedContour > 0 && (
                      <label>
                        <span>Operation</span>
                        <Select
                          label="Contour Boolean operation"
                          icon={<BooleanProfileIcon size={15} aria-hidden />}
                          value={contourOperation}
                          disabled={blocked}
                          options={booleanOperations}
                          onChange={(value) => {
                            if (composition.current || adjustDrag.current) return;
                            setContourOperation(value as ModelCadBooleanOperation);
                            setError('');
                          }}
                        />
                      </label>
                    )}
                    <div className={styles.inputRow}>
                      {adjustmentFields.map(({ key, label }) => (
                        <label key={key} data-axis={key === 'x' || key === 'y' || undefined}>
                          <span title={label}>{label.replace(/^Center /, '')}</span>
                          <QuantityInput
                            unit="mm"
                            aria-label={`Sketch ${label.toLowerCase()} (mm)`}
                            data-sketch-dimension={key}
                            value={adjustment[key]}
                            disabled={blocked}
                            onFocus={() => {
                              focusAdjustment.current = adjustment;
                            }}
                            onValueChange={(value) => {
                              if (adjustDrag.current) return;
                              setAdjustment(
                                (previous) => previous && { ...previous, [key]: value },
                              );
                              setError('');
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </>
                ) : !adjusting ? (
                  <>
                    <ModelCadTreatment
                      label="Sketch corner treatment"
                      value={editing}
                      disabled={blocked}
                      onChange={(kind) => {
                        if (composition.current) return;
                        setEditing(kind);
                        setError('');
                      }}
                    />
                    <label>
                      <span>Scope</span>
                      <Select
                        label="Sketch corners"
                        value={cornerSelection}
                        disabled={blocked}
                        options={[
                          { value: 'all', label: 'All corners' },
                          ...(cornerSelection.includes(',')
                            ? [{ value: cornerSelection, label: 'Selected corners' }]
                            : []),
                          ...modelCadSketchVertices(contours[selectedContour]).map((_, index) => ({
                            value: String(index),
                            label: `Corner ${index + 1}`,
                          })),
                        ]}
                        onChange={(value) => {
                          if (!composition.current) {
                            setCornerSelection(value);
                            setError('');
                          }
                        }}
                      />
                    </label>
                    <label>
                      <span>{editing === 'fillet' ? 'Radius' : 'Distance'}</span>
                      <QuantityInput
                        unit="mm"
                        aria-label={
                          editing === 'fillet'
                            ? 'Sketch fillet radius (mm)'
                            : 'Sketch chamfer distance (mm)'
                        }
                        inputMode="decimal"
                        value={cornerDistance}
                        disabled={blocked}
                        onFocus={() => {
                          focusCornerDistance.current = cornerDistance;
                        }}
                        onValueChange={(value) => {
                          setCornerDistance(value);
                          setError('');
                        }}
                      />
                    </label>
                    {contours[selectedContour]?.cornerTreatment && (
                      <button
                        type="button"
                        className="tool-button"
                        aria-label="Remove sketch corner treatment"
                        title="Remove corner treatment"
                        disabled={blocked}
                        onClick={() => {
                          if (composition.current) return;
                          const next = prepareModelCadSketchCorners(
                            contours[selectedContour],
                            null,
                          );
                          replaceContours(
                            contours.map((contour, index) =>
                              index === selectedContour ? next : contour,
                            ),
                          );
                          setEditing(null);
                          setError('');
                          onReturnCanvasFocus?.();
                        }}
                      >
                        <RotateCcw size={17} aria-hidden />
                      </button>
                    )}
                  </>
                ) : null}
              </div>
            ) : phase === 'sketch' ? (
              <div className={styles.fields}>
                {shape !== 'select' && !!combined.length && !source && (
                  <span>{normalAxis + ' = ' + Number(offsets[plane]).toFixed(2) + ' mm'}</span>
                )}
                {shape !== 'select' && !!combined.length && (
                  <label>
                    <span>Next</span>
                    <Select
                      label="Sketch Boolean operation"
                      icon={<BooleanProfileIcon size={15} aria-hidden />}
                      value={operation}
                      options={booleanOperations}
                      disabled={blocked}
                      onChange={(value) => {
                        if (!retainCurrent()) return;
                        setOperation(value as ModelCadBooleanOperation);
                      }}
                    />
                  </label>
                )}
              </div>
            ) : phase === 'extrude' ? (
              <div className={styles.fields}>
                <label>
                  <span>Distance</span>
                  <QuantityInput
                    unit={'mm'}
                    aria-label="Extrusion distance (mm)"
                    inputMode="decimal"
                    value={dragDepth === null ? depth : String(dragDepth)}
                    disabled={blocked}
                    onFocus={() => {
                      depthHistory.endField();
                      focusDepth.current = depth;
                    }}
                    onValueChange={(inputValue) => {
                      if (inputValue !== depth) depthHistory.remember('depth');
                      setDepth(inputValue);
                      setError('');
                    }}
                  />
                </label>
                {!source && (
                  <label>
                    <span>Direction</span>
                    <Select
                      label="Extrusion direction"
                      value={direction}
                      options={[
                        { value: 'positive', label: 'Positive' },
                        { value: 'negative', label: 'Negative' },
                        { value: 'symmetric', label: 'Symmetric' },
                      ]}
                      disabled={blocked}
                      onChange={(value) => {
                        if (value !== direction) depthHistory.remember();
                        setDirection(value as typeof direction);
                        setError('');
                      }}
                    />
                  </label>
                )}
              </div>
            ) : null}
          </div>
          {phase !== 'sketch' && (
            <footer className={styles.footer}>
              {phase === 'plane' ? (
                <ModelCadAction
                  type="submit"
                  className="dialog-button primary"
                  disabled={blocked || !origin || Boolean(presetFace && !ready)}
                  label={presetFace ? 'Use profile' : 'Start sketch'}
                >
                  {presetFace ? 'Use' : 'Start'}
                </ModelCadAction>
              ) : (
                <ModelCadAction
                  type="submit"
                  className="dialog-button primary"
                  aria-busy={busy}
                  disabled={blocked || dragDepth !== null || !parsed.object}
                  label={source ? 'Update solid' : 'Create solid'}
                >
                  {source ? 'Update' : 'Create'}
                </ModelCadAction>
              )}
            </footer>
          )}
        </form>
      )}
      {errorText && <CadError message={errorText} />}
    </aside>
  );
}
