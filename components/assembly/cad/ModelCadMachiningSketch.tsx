'use client';
import ModelCadAction from './ModelCadAction';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Trash2 } from 'lucide-react';
import { ExtrudeIcon } from '../../EditorIcons';
import { profileIcons, SketchIcon, SketchCutIcon, SketchSelectIcon } from './ModelSketchIcons';
import ModelSketchHeader from './ModelSketchHeader';
import type { Point } from '@/lib/circuit';
import type { ModelCadObject } from '@/lib/assembly/cad/geometry';
import { rotateCutPoint } from '@/lib/assembly/cad/cut-layout';
import {
  machineModelCadSolid,
  machiningShape,
  updateMachinedSolid,
  type MachiningPart,
} from '@/lib/assembly/cad/machining';
import {
  canRotateCut,
  profileAxes,
  profileGroups,
  withMachiningProfile,
  changeProfilePlane,
  machiningOutlines,
  planeVector,
  pickProfile,
  profileGuides,
  finishedSectionGuides,
  stockPlacement,
  profileCutCount,
  type MachiningProfile,
  type ProfileGroup,
} from './model-cad-machining-sketch';
import type { ModelCadSketch, ModelCadSketchInput, SketchView } from './ModelCadSketchPanel';
import QuantityInput from '../../QuantityInput';
import ModelCadProfileList, {
  profileNames as names,
  machiningEntries,
} from './ModelCadProfileList';
import { sketchPoint as snap, type SketchPointer } from './model-cad-sketch-snaps';
import { CadError } from '../../OperationNotice';
import Select from '../../Select';
import {
  copiesFor,
  cornerChoices,
  featureUnit,
  fieldNames,
  fieldsFor,
  profileFor,
  type Fields,
  type NumericField,
} from './model-cad-machining-fields';
import { focusDimension } from './ModelSketchOverlay';
import { useDepthDrag, type DepthInput } from './ModelExtrusionHandle';
import {
  ModelCadDraftHistory,
  useModelCadDraftHistory,
  type DraftHistoryTarget,
} from './ModelCadDraftHistory';
import styles from './ModelCadFeaturePanel.module.css';

type Kind = MachiningProfile['kind'];
const emptyPath = [] as const;

export function newSketchCut(part: MachiningPart, profile?: MachiningProfile): ProfileGroup {
  if (profile && part.cuts.length + profileCutCount(profile.kind) > 31) profile = undefined;
  const size = machiningShape(part.stock.shape).size;
  const { x, y, z } = part.stock.center;
  return {
    row: part.cuts.length + 1,
    count: 0,
    profile: profile ?? {
      kind: 'circle',
      plane: 'XY',
      u: x,
      v: y,
      offset: z,
      width: 4,
      height: 4,
      depth: Math.min(1000, size.z + 2),
    },
  };
}

export type MachiningSketchControls = {
  stale: boolean;
  draftHistory: DraftHistoryTarget;
  depthInput: DepthInput;
  profileDock: HTMLDivElement | null;
  featureToolbar: HTMLDivElement | null;
  onSketchChange: (sketch: ModelCadSketch | null) => void;
  onInput: (input: ModelCadSketchInput | null) => void;
  onHideSettings: () => void;
  onAlignView: (view: SketchView) => void;
  onLeaveView: () => void;
  onReturnCanvasFocus?: () => void;
};

export default function ModelCadMachiningSketch({
  draftHistory,
  depthInput,
  featureToolbar,
  profileDock,
  part,
  profileName,
  existing,
  initial,
  stale,
  disabled,
  onCancel,
  onHideSettings,
  onApplyFeature,
  onKeep,
  onPreview,
  boardBounds,
  onInput,
  onSketchChange,
  onAlignView,
  onLeaveView,
  onReturnCanvasFocus,
}: MachiningSketchControls & {
  part: MachiningPart;
  profileName: string;
  existing: ModelCadObject | null;
  initial: ProfileGroup;
  disabled: boolean;
  boardBounds: { minX: number; maxX: number; minY: number; maxY: number } | null;
  onPreview: (body: ModelCadObject | null) => void;
  onCancel: () => void;
  onApplyFeature?: (part: MachiningPart, body: ModelCadObject) => Promise<void>;
  onKeep: (part: MachiningPart, row: number, next?: ProfileGroup) => void;
}) {
  const [active, setActive] = useState(initial);
  const [inspectedProfile, setInspectedProfile] = useState<number>();
  const [fields, setFields] = useState(() => fieldsFor(initial.profile));
  const [drawing, setDrawing] = useState(!initial.count || (!existing && !initial.row));
  const [phase, setPhase] = useState<'sketch' | 'profile' | 'extrude'>('sketch');
  const extrude = phase === 'extrude';
  const sketching = phase === 'sketch';
  const history = useModelCadDraftHistory({ active, fields, drawing, phase });
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState<SketchPointer | null>(null);
  const composing = useRef(false);
  const dragDepth = useDepthDrag(depthInput, extrude && !disabled, composing, (value) => {
    history.remember();
    setFields({ ...fields, depth: String(value) });
    setError('');
  });
  const sheet = useRef<HTMLElement>(null);
  const focus = useRef(fields);
  const drag = useRef<{ start: Point; fields: Fields; move: boolean; turn: number } | null>(null);
  const groups = useMemo(() => profileGroups(part), [part]);
  const original = groups.find((g) => g.row === active.row);
  // Only a direct edit still has the installed solid's cutter order. A local
  // multi-step machining draft may have inserted or removed several cuts.
  const savedFeatureRow = existing && onApplyFeature ? original?.row : undefined;
  const { plane, kind } = active.profile;
  const stock = active.row === 0;
  const creating = active.count === 0;
  const [a, b] = profileAxes[plane];
  const changed = useMemo(() => {
    if (
      original &&
      active.profile.plane !== original.profile.plane &&
      active.profile.kind !== 'rectangle'
    )
      return true;
    if (original && active.profile.kind !== original.profile.kind) return true;
    const basis = original?.profile ?? active.profile;
    const initialFields = fieldsFor(
      basis.kind === 'rectangle' ? changeProfilePlane(basis, active.profile.plane) : basis,
    );
    return (Object.keys(fields) as (keyof Fields)[]).some((k) => fields[k] !== initialFields[k]);
  }, [active, fields, original]);
  const preview = useMemo(() => {
    function validate(profile: MachiningProfile) {
      const copies = copiesFor(profile, fields);
      const next = withMachiningProfile(part, original ?? active, profile, copies);
      const body = existing ? updateMachinedSolid(existing, next) : machineModelCadSolid(next);
      return { next, body, copies };
    }
    try {
      const p = changed ? profileFor(active.profile, fields) : active.profile;
      const { next, body, copies } = validate(p);
      const outlines = machiningOutlines(groups, { ...active, profile: p }, true, copies);
      return { p, next, body, copies, outlines, error: '', section: p };
    } catch (e) {
      // A broken depth/taper is still an editable 2D section. Keep those raw
      // values for the extrusion sheet and never preview a substitute solid.
      let section: MachiningProfile | null = null;
      let copies: MachiningProfile[] = [];
      try {
        const base = active.profile;
        const { u, v, width, height, angle, edge, distance } = fields;
        const draft = profileFor(base, {
          ...fieldsFor(base),
          u,
          v,
          width,
          height,
          angle,
          edge,
          distance,
          taper: '',
        });
        const planar = draft.kind === 'countersink' ? { ...draft, kind: 'circle' as const } : draft;
        // Check the section against the same stock and coordinate limits.
        // Only its 2D outline may survive an invalid extrusion.
        copies = validate(planar).copies;
        section = planar;
      } catch {
        // Keep the invalid field and the other outlines visible for correction.
      }
      return {
        p: null,
        next: null,
        body: null,
        copies,
        outlines: section
          ? machiningOutlines(groups, { ...active, profile: section }, true, copies)
          : machiningOutlines(groups, active, false),
        error: (e as Error).message,
        section,
      };
    }
  }, [active, changed, fields, part, existing, groups, original]);
  const initialBody = useMemo(
    () => (existing ? updateMachinedSolid(existing, part) : machineModelCadSolid(part)),
    [existing, part],
  );
  const workplane = useMemo<SketchView>(() => {
    const size = machiningShape(part.stock.shape).size;
    const c = part.stock.center;
    const span = { x: size[a], y: size[b] };
    const focus = { x: c[a], y: c[b] };
    if (
      !existing &&
      stock &&
      !part.cuts.length &&
      boardBounds &&
      !Object.values(part.rotation).some(Boolean)
    ) {
      // The drawing datum may be at a case corner, well away from the board
      // centre. Frame both the blank and the PCB before the first drag.
      const { minX, minY, maxX, maxY } = boardBounds;
      const low = { x: minX, y: minY, z: 0 };
      const high = { x: maxX, y: maxY, z: 0 };
      for (const [key, axis] of [
        ['x', a],
        ['y', b],
      ] as const) {
        const min = Math.min(c[axis] - size[axis] / 2, low[axis] - part.origin[axis]);
        const max = Math.max(c[axis] + size[axis] / 2, high[axis] - part.origin[axis]);
        span[key] = (max - min) * 1.12;
        focus[key] = (min + max) / 2;
      }
    }
    return {
      plane,
      origin: planeVector(plane, 0, 0, active.profile.offset),
      span,
      focus,
      reverseView: plane === 'XZ' || (plane === 'YZ' && active.profile.offset < c.x),
      placement: stockPlacement(part, initialBody),
    };
  }, [part, initialBody, stock, existing, a, b, boardBounds, plane, active.profile.offset]);
  useLayoutEffect(() => {
    if (sketching && !stale) onAlignView(workplane);
    else onLeaveView();
  }, [sketching, stale, onAlignView, onLeaveView, workplane]);
  useLayoutEffect(
    () => () => {
      onLeaveView();
      onSketchChange(null);
      onPreview(null);
    },
    [onLeaveView, onSketchChange, onPreview],
  );
  // Drawing uses the installed assembly plus the complete set of staged
  // sections. Do not start a fresh kernel job for each pointer move.
  const solidPreview = extrude && dragDepth === null ? preview.body : null;
  useLayoutEffect(() => {
    onPreview(null);
    if (disabled || !solidPreview) return;
    const timer = setTimeout(() => onPreview(solidPreview), 300);
    return () => clearTimeout(timer);
  }, [disabled, solidPreview, onPreview]);
  useLayoutEffect(() => {
    const p = extrude && preview.p ? { ...preview.p, depth: dragDepth ?? preview.p.depth } : null;
    // A hidden canvas still owns its workplane and ruler reading. Withdraw
    // both when the accepted project changes under the open draft.
    onSketchChange(
      stale
        ? null
        : {
            ...workplane,
            placement:
              extrude && preview.next && preview.body
                ? stockPlacement(preview.next, preview.body)
                : workplane.placement,
            phase,
            snapDrills:
              drawing && (kind === 'circle' || kind === 'countersink' || kind === 'hexagon'),
            cursor,
            contours: emptyPath,
            shape: 'rectangle',
            points: emptyPath,
            closed: true,
            outlines: preview.outlines,
            inspectedProfile,
            savedFeatureRow,
            canFinish: !!preview.section,
            guides: p
              ? [p, ...preview.copies].flatMap((profile) =>
                  profileGuides({ ...profile, depth: p.depth }, active.profile.offset),
                )
              : phase === 'profile'
                ? finishedSectionGuides(preview.outlines)
                : undefined,
            extrusion: p
              ? {
                  center: { x: p.u, y: p.v },
                  offset: p.offset - active.profile.offset,
                  factor: 0.5,
                  depth: p.depth,
                }
              : undefined,
          },
    );
  }, [
    phase,
    extrude,
    dragDepth,
    stale,
    preview,
    inspectedProfile,
    savedFeatureRow,
    cursor,
    workplane,
    onSketchChange,
    drawing,
    kind,
    active.profile.offset,
  ]);

  function restoreStep(redo: boolean) {
    if (disabled || composing.current || drag.current || dragDepth !== null) return;
    const restored = history.step(redo);
    if (!restored) return;
    setActive(restored.active);
    setFields(restored.fields);
    setDrawing(restored.drawing);
    setPhase(restored.phase);
    setError('');
    setCursor(null);
    onReturnCanvasFocus?.();
  }
  function select(group: ProfileGroup, draw = false) {
    if (composing.current || disabled || drag.current) return;
    if ((changed || creating) && group.row !== active.row) {
      setError('Finish or cancel this profile before selecting another.');
      return;
    }
    if (group.row !== active.row) history.reset();
    else if (
      active.profile.kind !== group.profile.kind ||
      active.profile.plane !== group.profile.plane
    )
      history.remember();
    setError('');
    setActive(group);
    setFields(fieldsFor(group.profile));
    setDrawing(draw);
    setCursor(null);
    onReturnCanvasFocus?.();
  }
  function changeKind(next: Kind) {
    if (!preview.p || next === kind) return;
    const nextPlane =
      next === 'notch'
        ? 'YZ'
        : next === 'slot' || next === 'countersink' || (stock && next !== 'rectangle')
          ? 'XY'
          : plane;
    const { u, v, offset } = changeProfilePlane(preview.p, nextPlane);
    const p: MachiningProfile = {
      kind: next,
      plane: nextPlane,
      u,
      v,
      offset,
      width: next === 'slot' ? 16 : next === 'rectangle' ? 20 : next === 'notch' ? 10 : 4,
      height:
        next === 'slot'
          ? 4
          : next === 'rectangle'
            ? 12
            : next === 'notch'
              ? 10
              : next === 'hexagon'
                ? 6
                : 4,
      depth: preview.p.depth,
      ...(next === 'countersink' && { cone: { base: 8, top: 2, depth: 3, offset } }),
    };
    select({ ...active, profile: p }, true);
  }
  function finish(again = false) {
    if (disabled || composing.current || drag.current || dragDepth !== null || !preview.section)
      return;
    if (!extrude) {
      setError('');
      setCursor(null);
      history.endField();
      setPhase(sketching ? 'profile' : 'extrude');
      onReturnCanvasFocus?.();
      return;
    }
    if (!preview.next || !preview.p || !preview.body) return;
    if (!again && onApplyFeature) {
      if (preview.next === part) onCancel();
      else void onApplyFeature(preview.next, preview.body).catch(() => {});
      return;
    }
    onKeep(
      preview.next,
      active.row,
      again ? newSketchCut(preview.next, stock ? undefined : preview.p) : undefined,
    );
  }
  function cancel() {
    if (composing.current) return;
    if (drag.current) {
      setFields(drag.current.fields);
      drag.current = null;
      return;
    }
    if (extrude) {
      setPhase('profile');
      onReturnCanvasFocus?.();
    } else onCancel();
  }
  function move(raw: SketchPointer | null) {
    if (!sketching || disabled || composing.current) return;
    const point = raw && snap(raw);
    setCursor((prev) =>
      prev?.x === point?.x && prev?.y === point?.y && prev?.snapLabel === raw?.snapLabel
        ? prev
        : raw?.snapLabel
          ? raw
          : point,
    );
    const gesture = drag.current;
    if (!gesture || !point) return;
    const { start, fields: before } = gesture;
    const dx = point.x - start.x,
      dy = point.y - start.y;
    const next = { ...before };
    if (gesture.move) {
      // Map a grabbed copy's displacement back to the seed about the fixed pivot.
      const delta = rotateCutPoint({ x: dx, y: dy }, -gesture.turn);
      next.u = delta.x ? String(Number(before.u) + delta.x) : before.u;
      next.v = delta.y ? String(Number(before.v) + delta.y) : before.v;
    } else {
      next.u = String(start.x);
      next.v = String(start.y);
      if (kind === 'rectangle' || kind === 'slot') {
        const local = rotateCutPoint({ x: dx, y: dy }, -Number(before.angle));
        if (Math.abs(local.x) > 1e-9 && Math.abs(local.y) > 1e-9) {
          next.u = String((point.x + start.x) / 2);
          next.v = String((point.y + start.y) / 2);
          next.width = String(Math.abs(local.x));
          next.height = String(Math.abs(local.y));
        }
      } else if (kind === 'notch') {
        if (dx) next.width = String(2 * Math.abs(dx));
        if (dy > 0) next.height = String(dy);
      } else if (kind === 'hexagon') {
        const distance = plane === 'YZ' ? dx : dy;
        if (distance) next.height = String(2 * Math.abs(distance));
      } else if (dx || dy) next.width = String(2 * Math.hypot(dx, dy));
    }
    setFields(next);
    setError('');
    return next;
  }
  useLayoutEffect(() => {
    onInput({
      down: (raw, tolerance = 0.75) => {
        if (!sketching || !raw || disabled || composing.current || !preview.section) return;
        let turn = 0;
        if (!drawing) {
          const hit = pickProfile(preview.outlines, raw, tolerance);
          if (!hit) return;
          if (hit.row !== active.row) {
            const target = groups.find((g) => g.row === hit.row);
            if (target) select(target);
            return;
          }
          if (hit.copyIndex && fields.pattern === 'circular')
            turn = (360 * hit.copyIndex) / (preview.copies.length + 1);
        }
        drag.current = { start: snap(raw), fields, move: !drawing, turn };
        move(raw);
      },
      move,
      up: (raw) => {
        if (!drag.current) return;
        if (disabled || composing.current || !raw) setFields(drag.current.fields);
        else {
          const before = drag.current.fields;
          const after = move(raw);
          if (after && (Object.keys(after) as (keyof Fields)[]).some((k) => after[k] !== before[k]))
            history.record({ active, fields: before, drawing, phase });
        }
        drag.current = null;
      },
      cancelPointer: () => {
        if (drag.current) cancel();
      },
      finish: () => finish(),
      exit: onCancel,
      composing: () => composing.current || !!drag.current,
      editDimension: (key) => {
        if (!disabled && sketching && !drag.current && !composing.current)
          focusDimension(sheet.current, kind === 'hexagon' ? 'height' : key);
      },
      keyDown: (key) => {
        if (composing.current) return true;
        if (key === 'Escape') {
          cancel();
          return true;
        }
        if (key === 'Enter') {
          finish();
          return true;
        }
        return false;
      },
    });
    return () => onInput(null);
  });

  const labels = fieldNames(active.profile, fields.edge);
  function field(key: NumericField) {
    const label = labels[key];
    const unit = featureUnit(key);
    return (
      <label
        key={key}
        className={key === 'count' ? 'layout-field' : undefined}
        data-axis={key === 'u' || key === 'v' || undefined}
      >
        <span title={label}>
          {key === 'u' || key === 'v' ? label.replace(/^Center /, '') : label}
        </span>
        <QuantityInput
          aria-label={'Feature ' + label + (unit ? ' (' + unit + ')' : '')}
          data-sketch-dimension={key}
          unit={unit}
          inputMode={key === 'count' ? 'numeric' : 'decimal'}
          precision={10}
          value={key === 'depth' && dragDepth !== null ? String(dragDepth) : fields[key]}
          disabled={disabled}
          onFocus={() => {
            history.endField();
            focus.current = fields;
          }}
          onValueChange={(value) => {
            if (drag.current) return;
            if (value !== fields[key]) history.remember(key);
            setError('');
            setFields((current) => ({ ...current, [key]: value }));
          }}
        />
      </label>
    );
  }
  const problem = stale
    ? 'The project changed. Cancel and restart the sketch.'
    : error || (extrude || !preview.section ? preview.error : '');
  const canFinish =
    !disabled && dragDepth === null && (extrude ? !!preview.next : !!preview.section);
  const allowed: Kind[] = stock
    ? ['rectangle', 'circle', 'hexagon']
    : ['rectangle', 'circle', 'hexagon', 'slot', 'notch', 'countersink'];
  const repeating = fields.pattern !== 'none';
  const angled = !stock && canRotateCut(active.profile);
  const patternMenu = sketching && !stock && (
    <label key="pattern">
      <span>Pattern</span>
      <Select
        label="Cut pattern"
        value={fields.pattern}
        disabled={disabled}
        popupMatchWidth="content"
        options={[
          { value: 'none', label: 'Single' },
          { value: 'linear', label: 'Linear' },
          { value: 'circular', label: 'Circular' },
        ]}
        onChange={(pattern) => {
          if (composing.current || drag.current || pattern === fields.pattern) return;
          if (pattern !== 'none' && pattern !== 'linear' && pattern !== 'circular') return;
          history.remember();
          setError('');
          setFields((previous) => ({ ...previous, pattern }));
        }}
      />
    </label>
  );
  const canChangePlane =
    !repeating &&
    ((kind === 'rectangle' && !preview.p?.angle) ||
      (!stock && (kind === 'circle' || kind === 'hexagon')));
  const canChooseShape = creating || (!part.cuts.length && stock && !existing);
  const entries = machiningEntries(
    [...groups, ...(creating ? [active] : [])].map((group) =>
      group.row === active.row ? { ...active, profile: preview.p ?? active.profile } : group,
    ),
    'sketch',
  );
  const ActiveIcon = profileIcons[kind];
  return (
    <aside
      ref={sheet}
      className={styles.settings}
      data-cad-strip={extrude ? 'operation' : sketching ? 'dimensions' : undefined}
      aria-label={sketching ? 'Feature sketch' : extrude ? 'Feature extrusion' : 'Feature profile'}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.defaultPrevented) return;
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
          return;
        }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          finish();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          if (event.target instanceof HTMLInputElement) {
            setFields(focus.current);
            setError('');
          } else cancel();
        }
      }}
    >
      <ModelSketchHeader
        icon={extrude ? ExtrudeIcon : ActiveIcon}
        collapsible={phase !== 'profile'}
        title={
          sketching
            ? names[kind]
            : extrude
              ? stock
                ? 'Extrude'
                : 'Extrude cut'
              : stock
                ? 'Base profile'
                : 'Cut profile'
        }
        plane={plane}
        disabled={disabled || !preview.p}
        onPlane={
          sketching && canChangePlane
            ? (next) => {
                if (preview.p && next !== plane)
                  select({ ...active, profile: changeProfilePlane(preview.p, next) }, drawing);
              }
            : undefined
        }
        closeLabel={
          sketching && !stale
            ? 'Close sketch settings'
            : extrude && !stale
              ? 'Cancel extrusion'
              : 'Cancel feature'
        }
        onClose={() => {
          if (composing.current) return;
          if (!stale && sketching) onHideSettings();
          else if (!stale && extrude) cancel();
          else onCancel();
        }}
      />
      <ModelCadProfileList
        target={sketching ? profileDock : null}
        name={profileName}
        current={active.row}
        onInspect={setInspectedProfile}
        items={entries.map((entry) =>
          entry.index === active.row && !preview.p
            ? {
                ...entry,
                size: preview.section ? 'Check extrusion settings' : 'Check profile dimensions',
              }
            : entry,
        )}
        onSelect={
          disabled || !sketching || creating || changed
            ? undefined
            : (row) => select(groups.find((g) => g.row === row)!)
        }
      />
      {featureToolbar &&
        createPortal(
          <>
            {!sketching ? (
              <>
                <button
                  type="button"
                  className="tool-button"
                  aria-label="Edit feature sketch"
                  title="Edit sketch"
                  disabled={disabled || dragDepth !== null}
                  onClick={() => {
                    if (!composing.current) {
                      history.endField();
                      setPhase('sketch');
                      onReturnCanvasFocus?.();
                    }
                  }}
                >
                  <SketchIcon size={17} aria-hidden />
                </button>
                {extrude && (
                  <ModelCadAction
                    className="secondary layout-owner-action"
                    disabled={!canFinish || !preview.next || preview.next.cuts.length >= 31}
                    onClick={() => finish(true)}
                    label="Keep and sketch another cut"
                  >
                    + Cut
                  </ModelCadAction>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={drawing ? 'tool-button' : 'tool-button active'}
                  title="Select or move a profile"
                  aria-label="Select machining profile"
                  aria-pressed={!drawing}
                  disabled={disabled}
                  onClick={() => {
                    if (!composing.current) setDrawing(false);
                  }}
                >
                  <SketchSelectIcon size={17} aria-hidden />
                </button>
                {canChooseShape ? (
                  allowed.map((value) => {
                    const Icon = profileIcons[value];
                    return (
                      <button
                        type="button"
                        key={value}
                        className={'tool-button' + (value === kind && drawing ? ' active' : '')}
                        aria-label={'Sketch ' + names[value].toLowerCase()}
                        title={'Sketch ' + names[value].toLowerCase()}
                        aria-pressed={value === kind && drawing}
                        disabled={
                          disabled ||
                          !preview.p ||
                          repeating ||
                          (!stock && part.cuts.length + profileCutCount(value) > 31)
                        }
                        onClick={() => {
                          if (composing.current) return;
                          if (value !== kind) changeKind(value);
                          else setDrawing(true);
                        }}
                      >
                        <Icon size={17} aria-hidden />
                      </button>
                    );
                  })
                ) : (
                  <button
                    type="button"
                    className={drawing ? 'tool-button active' : 'tool-button'}
                    aria-pressed={drawing}
                    aria-label="Draw machining profile"
                    title={'Redraw ' + names[kind].toLowerCase()}
                    disabled={disabled}
                    onClick={() => {
                      if (!composing.current) setDrawing(true);
                    }}
                  >
                    <ActiveIcon size={17} aria-hidden />
                  </button>
                )}
                {!creating && (existing || !stock || part.cuts.length > 0) && (
                  <button
                    type="button"
                    className="tool-button"
                    aria-label="Sketch new cut"
                    title="Sketch new cut"
                    disabled={disabled || changed || part.cuts.length >= 31}
                    onClick={() => select(newSketchCut(part), true)}
                  >
                    <SketchCutIcon size={17} aria-hidden />
                  </button>
                )}
                {!creating && !stock && (
                  <>
                    <button
                      type="button"
                      className="tool-button"
                      aria-label="Duplicate profile"
                      title="Duplicate profile"
                      disabled={disabled || changed || part.cuts.length + active.count > 31}
                      onClick={() => select(newSketchCut(part, active.profile), true)}
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      type="button"
                      className="tool-button"
                      aria-label="Remove profile"
                      title="Remove profile"
                      disabled={disabled || changed}
                      onClick={() => {
                        if (composing.current) return;
                        const cuts = part.cuts.slice();
                        cuts.splice(active.row - 1, active.count);
                        onKeep({ ...part, cuts }, 0);
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </>
            )}
            {phase !== 'profile' && (
              <ModelCadDraftHistory
                target={draftHistory}
                label={extrude ? 'extrusion edit' : 'sketch edit'}
                canUndo={!disabled && dragDepth === null && history.canUndo}
                canRedo={!disabled && dragDepth === null && history.canRedo}
                onStep={restoreStep}
              />
            )}
          </>,
          featureToolbar,
        )}
      {phase !== 'profile' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            finish();
          }}
        >
          {(extrude || kind === 'rectangle') && (
            <div className={styles.fields}>
              {extrude ? (
                <>
                  {field('depth')}
                  {field('offset')}
                  {kind === 'circle' && field('taper')}
                </>
              ) : (
                <label>
                  <span>Corners</span>
                  <Select
                    label="Profile corners"
                    value={fields.edge}
                    disabled={disabled}
                    options={cornerChoices(active.profile)}
                    onChange={(edge) => {
                      if (!composing.current && edge !== fields.edge) {
                        history.remember();
                        setFields((prev) => ({ ...prev, edge }));
                      }
                    }}
                  />
                </label>
              )}
              {sketching && kind === 'rectangle' && fields.edge !== 'none' && field('distance')}
            </div>
          )}
          {extrude && stock && kind === 'circle' && (
            <div className={styles.fields}>
              <label>
                <span>Rim</span>
                <Select
                  label="Rim finish"
                  value={fields.edge}
                  disabled={disabled || !!fields.taper.trim()}
                  options={[
                    { value: 'none', label: 'Sharp' },
                    { value: 'fillet', label: 'Fillet' },
                    { value: 'chamfer', label: 'Chamfer' },
                  ]}
                  onChange={(edge) => {
                    if (!composing.current && edge !== fields.edge) {
                      history.remember();
                      setFields((previous) => ({ ...previous, edge }));
                    }
                  }}
                />
              </label>
              {fields.edge !== 'none' && field('distance')}
            </div>
          )}
          {sketching && (
            <div className={styles.inputRow}>
              {field('u')}
              {field('v')}
              {kind !== 'hexagon' && field('width')}
              {kind !== 'circle' && kind !== 'countersink' && field('height')}
              {angled && repeating && field('angle')}
              {!angled && patternMenu}
            </div>
          )}
          {sketching && !stock && (angled || repeating) && (
            <div className={styles.inputRow}>
              {angled && !repeating && field('angle')}
              {angled && patternMenu}
              {repeating && field('count')}
              {fields.pattern === 'linear' && field('stepU')}
              {fields.pattern === 'linear' && field('stepV')}
              {fields.pattern === 'circular' && field('pivotU')}
              {fields.pattern === 'circular' && field('pivotV')}
            </div>
          )}
          {extrude && kind === 'countersink' && (
            <div className={styles.inputRow}>
              {field('base')}
              {field('top')}
              {field('coneDepth')}
              {field('coneOffset')}
            </div>
          )}
          {extrude && (
            <footer className={styles.footer}>
              <ModelCadAction
                type="submit"
                className="dialog-button primary"
                disabled={!canFinish}
                label={
                  onApplyFeature
                    ? creating
                      ? 'Apply cut'
                      : 'Update solid'
                    : stock
                      ? 'Set extrusion'
                      : creating
                        ? 'Set cut'
                        : 'Update cut'
                }
              >
                {onApplyFeature
                  ? creating
                    ? 'Apply'
                    : 'Update'
                  : stock || creating
                    ? 'Set'
                    : 'Update'}
              </ModelCadAction>
            </footer>
          )}
        </form>
      )}
      <CadError message={problem} />
    </aside>
  );
}
