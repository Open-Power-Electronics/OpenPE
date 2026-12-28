'use client';
import { CadError } from '../../OperationNotice';
import ModelCadAction from './ModelCadAction';
import { createPortal } from 'react-dom';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, Palette, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { ModelIcon } from '../../EditorIcons';
import { PropertyTab, PropertyTabs } from '../../PropertyTabs';
import { PropertyGrid, PropertySelect } from '../../layout/LayoutPropertyFields';
import { SolidIdentity, SolidAppearance } from './ModelCadPropertyFields';
import { parseHexColor } from '../../ColorField';
import inspector from './ModelCadPanel.module.css';
import { ModelCadDraftHistory, useModelCadDraftHistory } from './ModelCadDraftHistory';
import {
  modelCadBoardBounds,
  modelCadColor,
  modelCadSelectableEdges,
  type ModelCadObject,
  type ModelCadVector,
} from '@/lib/assembly/cad/geometry';
import type { PCB } from '@/lib/pcb/board';
import ModelCadMachiningSketch, {
  newSketchCut,
  type MachiningSketchControls,
} from './ModelCadMachiningSketch';
import {
  changeProfilePlane,
  profileGroups,
  profileInspection,
  type ProfileGroup,
} from './model-cad-machining-sketch';
import ModelCadProfileList, { machiningEntries } from './ModelCadProfileList';
import {
  machineModelCadSolid,
  updateMachinedSolid,
  machiningShape,
  type MachiningShape,
  type MachiningPart,
  type MachiningCut,
} from '@/lib/assembly/cad/machining';
import QuantityInput from '../../QuantityInput';
import Select from '../../Select';
import { parseNumericInput } from '../../numeric-input';
import styles from './ModelCadTools.module.css';
import { FoldToolSettings } from './ModelSketchHeader';

const zero = { x: 0, y: 0, z: 0 };
const axes = ['x', 'y', 'z'] as const;
const kinds = [
  { value: 'box', label: 'Box' },
  { value: 'cylinder', label: 'Cylinder' },
  { value: 'hexagon', label: 'Hexagonal prism' },
];
function vector(v: ModelCadVector) {
  return { x: String(v.x), y: String(v.y), z: String(v.z) };
}
type Coordinates = ReturnType<typeof vector>;
const readVector = (v: Coordinates, label: string) => ({
  x: parseNumericInput(v.x, label + ' X'),
  y: parseNumericInput(v.y, label + ' Y'),
  z: parseNumericInput(v.z, label + ' Z'),
});
function draftFor({ shape, center, rotation }: MachiningCut) {
  return {
    kind: shape.kind,
    center: vector(center),
    rotation: vector(rotation),
    length: String(shape.kind === 'box' ? shape.size.x : 10),
    width: String(shape.kind === 'box' ? shape.size.y : 10),
    height: String(shape.kind === 'box' ? shape.size.z : shape.heightMm),
    diameter: String(shape.kind === 'cylinder' ? shape.diameterMm : 5),
    top:
      shape.kind === 'cylinder' && shape.topDiameterMm !== undefined
        ? String(shape.topDiameterMm)
        : '',
    flats: String(shape.kind === 'hexagon' ? shape.acrossFlatsMm : 6),
    treatment: shape.edgeTreatment?.kind ?? ('none' as 'none' | 'fillet' | 'chamfer'),
    distance: String(shape.edgeTreatment?.distanceMm ?? 1),
    edges: shape.edgeTreatment?.edges ?? [],
  };
}
type Draft = ReturnType<typeof draftFor>;
function shapeFor(row: Draft): MachiningShape {
  const heightMm = parseNumericInput(row.height, 'Height');
  const edge =
    row.treatment === 'none'
      ? {}
      : {
          edgeTreatment: {
            kind: row.treatment,
            distanceMm: parseNumericInput(row.distance, 'Edge distance'),
            edges: row.edges,
          },
        };
  if (row.kind === 'box')
    return {
      kind: 'box',
      size: {
        x: parseNumericInput(row.length, 'Length'),
        y: parseNumericInput(row.width, 'Width'),
        z: heightMm,
      },
      ...edge,
    };
  if (row.kind === 'hexagon')
    return {
      kind: 'hexagon',
      acrossFlatsMm: parseNumericInput(row.flats, 'Across flats'),
      heightMm,
      ...edge,
    };
  return {
    kind: 'cylinder',
    diameterMm: parseNumericInput(row.diameter, 'Diameter'),
    heightMm,
    ...(row.top.trim() ? { topDiameterMm: parseNumericInput(row.top, 'Top diameter') } : {}),
    ...edge,
  };
}

export default function ModelCadMachiningPanel({
  board,
  footprints,
  startProfile,
  startPlane,
  startRow,
  parameterDock,
  initial,
  existing,
  busy,
  disabled,
  onPreview,
  onApply,
  onClose,
  ...sketchControls
}: MachiningSketchControls & {
  board: PCB | null;
  footprints: { value: string; label: string; description?: string }[];
  startProfile: 'stock' | 'cut' | null;
  startPlane?: ProfileGroup['profile']['plane'];
  startRow: number;
  parameterDock: HTMLDivElement | null;
  initial: MachiningPart;
  existing: ModelCadObject | null;
  busy: boolean;
  disabled: boolean;
  onPreview: (body: ModelCadObject | null) => void;
  onApply: (part: MachiningPart, body: ModelCadObject) => Promise<void>;
  onClose: () => void;
}) {
  const editing = !!existing;
  const [session, setSession] = useState<{
    group: ProfileGroup;
    step: number;
    direct?: boolean;
    firstProfile?: boolean;
  } | null>(() => {
    if (!startProfile) return null;
    const group = startProfile === 'cut' ? newSketchCut(initial) : profileGroups(initial)[0];
    if (startPlane) group.profile = changeProfilePlane(group.profile, startPlane);
    return { group, step: 0, direct: editing, firstProfile: !!startPlane };
  });
  const [profileList, setProfileList] = useState<HTMLDivElement | null>(null);
  const creating = !!board && !editing;
  const docked = editing && !startProfile;
  const [section, setSection] = useState('Geometry');
  const [showParameters, setParameters] = useState(false);
  const parameters = docked || showParameters;
  const boardBounds = useMemo(() => {
    try {
      return board ? modelCadBoardBounds(board) : null;
    } catch {
      return null;
    }
  }, [board]);
  const [rows, setRows] = useState(() => [
    draftFor({ ...initial.stock, rotation: initial.rotation }),
    ...initial.cuts.map(draftFor),
  ]);
  const [index, setIndex] = useState(startRow);
  const history = useModelCadDraftHistory({ rows, index });
  const { remember } = history;
  const [origin, setOrigin] = useState(() => vector(initial.origin));
  const [name, setName] = useState(initial.name);
  const [footprintId, setFootprintId] = useState(initial.footprintId ?? '');
  const [material, setMaterial] = useState(initial.material);
  const [opacity, setOpacity] = useState(String(initial.opacity * 100));
  const [color, setColor] = useState(initial.color);
  const [colorText, setColorText] = useState<string>();
  const composing = useRef(false);
  const restore = useRef<() => void>(() => {});
  const row = rows[index];
  function restoreStep(redo: boolean) {
    if (composing.current || disabled) return;
    const target = history.step(redo);
    if (!target) return;
    setRows(target.rows);
    setIndex(target.index);
  }
  function edit(change: Partial<Draft>) {
    const field = Object.keys(change)[0];
    remember(field === 'edges' ? undefined : field);
    setRows((previous) => previous.map((item, i) => (i === index ? { ...item, ...change } : item)));
  }
  const parsed = useMemo(() => {
    let at = 0;
    try {
      const parts = rows.map((entry, i) => {
        at = i;
        return {
          shape: shapeFor(entry),
          center: readVector(entry.center, 'Center'),
          rotation: readVector(entry.rotation, 'Rotation'),
        };
      });
      const [base, ...cuts] = parts;
      at = 0;
      const chosenColor = colorText === undefined ? color : parseHexColor(colorText);
      if (chosenColor === null) throw new Error('Enter a six-digit HEX color.');
      const part: MachiningPart = {
        ...(footprintId && { footprintId }),
        ...(initial.labels && { labels: initial.labels }),
        id: initial.id,
        name,
        material,
        opacity: parseNumericInput(opacity, 'Opacity') / 100,
        ...(chosenColor ? { color: chosenColor } : {}),
        origin: readVector(origin, 'Origin'),
        rotation: base.rotation,
        stock: { shape: base.shape, center: base.center },
        cuts,
      };
      const body = existing ? updateMachinedSolid(existing, part) : machineModelCadSolid(part);
      return { part, body, error: '' };
    } catch (cause) {
      return {
        part: null,
        body: null,
        error: (at ? 'Cut ' + at + ' · ' : '') + (cause as Error).message,
      };
    }
  }, [
    name,
    material,
    color,
    colorText,
    opacity,
    origin,
    rows,
    initial.id,
    initial.labels,
    footprintId,
    existing,
  ]);
  // Revoke the previous pose immediately. Avoid starting a kernel job for
  // every keystroke in a multi-cut draft.
  useLayoutEffect(() => {
    if (session) return;
    onPreview(null);
    if (disabled || !parsed.body) return;
    const timer = setTimeout(() => onPreview(parsed.body), 300);
    return () => {
      clearTimeout(timer);
      onPreview(null);
    };
  }, [onPreview, parsed.body, session, disabled]);
  const edges = useMemo(() => {
    try {
      return modelCadSelectableEdges(machiningShape(shapeFor({ ...row, treatment: 'none' })));
    } catch {
      return [];
    }
  }, [row]);
  function number(
    label: string,
    value: string,
    set: (next: string) => void,
    unit = 'mm',
    text = label,
  ) {
    return (
      <label key={label} className="layout-field">
        <span>{text}</span>
        <QuantityInput
          aria-label={label}
          precision={10}
          decimalPlaces={2}
          unit={unit}
          value={value}
          disabled={disabled}
          onFocus={() => {
            restore.current = () => set(value);
          }}
          onValueChange={set}
        />
      </label>
    );
  }
  function coordinates(
    label: string,
    value: Coordinates,
    set: (v: Coordinates) => void,
    unit = 'mm',
  ) {
    return (
      <PropertyGrid columns={3}>
        {axes.map((axis) =>
          number(
            label + ' ' + axis.toUpperCase(),
            value[axis],
            (next) => set({ ...value, [axis]: next }),
            unit,
            axis.toUpperCase(),
          ),
        )}
      </PropertyGrid>
    );
  }
  function append(copy: boolean) {
    if (composing.current) return;
    remember();
    setParameters(true);
    const next = copy
      ? structuredClone(row)
      : draftFor({
          shape: { kind: 'cylinder', diameterMm: 4, heightMm: 10 },
          rotation: zero,
          center: zero,
        });
    if (!copy) next.center = { ...rows[0].center };
    setRows([...rows, next]);
    setIndex(rows.length);
  }
  const part = parsed.part;
  const profileName = creating ? part?.name || 'Extrusion' : 'Profiles';
  const [inspected, setInspected] = useState<number>();
  const groups = useMemo(() => (part ? profileGroups(part) : []), [part]);
  const { onSketchChange } = sketchControls;
  useLayoutEffect(() => {
    if (session || disabled || !part || !parsed.body || inspected === undefined) return;
    const p = groups.find((g) => g.row === inspected)?.profile;
    if (!p) return;
    onSketchChange(profileInspection(part, parsed.body, p));
    return () => onSketchChange(null);
  }, [inspected, session, disabled, part, parsed.body, groups, onSketchChange]);
  if (session && part)
    return (
      <ModelCadMachiningSketch
        {...sketchControls}
        key={session.step}
        initial={session.group}
        disabled={disabled}
        part={part}
        profileName={profileName}
        existing={existing}
        boardBounds={boardBounds}
        onPreview={onPreview}
        onApplyFeature={session.direct ? onApply : undefined}
        onCancel={() =>
          session.direct || session.firstProfile || sketchControls.stale
            ? onClose()
            : setSession(null)
        }
        onKeep={(next, row, nextGroup) => {
          if (disabled || composing.current) return;
          if (next !== part) remember();
          const stock =
            next.stock === part.stock
              ? rows[0]
              : draftFor({ ...next.stock, rotation: next.rotation });
          const cuts = next.cuts.map((cut) => {
            const i = part.cuts.indexOf(cut);
            return i < 0 ? draftFor(cut) : rows[i + 1];
          });
          setRows([stock, ...cuts]);
          setIndex(row);
          setParameters(false);
          setSession(nextGroup ? { group: nextGroup, step: session.step + 1 } : null);
        }}
      />
    );
  const selectedGroup = groups.find((g) => g.row <= index && g.row + g.count > index);
  const geometry = (
    <>
      {parameters && (
        <div className={styles.operation}>
          <Select
            label="Stock and cuts"
            value={String(index)}
            disabled={disabled}
            options={rows.map((item, i) => ({
              value: String(i),
              label:
                (i ? 'Cut ' + i : 'Stock') +
                ' · ' +
                kinds.find((k) => k.value === item.kind)!.label,
              description: [item.center.x, item.center.y, item.center.z].join(', ') + ' mm',
            }))}
            onChange={(value) => {
              if (!composing.current) setIndex(Number(value));
            }}
            popupMaxOptions={7}
          />
          <button
            type="button"
            className="icon-button"
            title="Add cut"
            aria-label="Add cut"
            disabled={disabled || rows.length >= 32}
            onClick={() => append(false)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Duplicate cut"
            aria-label="Duplicate cut"
            disabled={disabled || !index || rows.length >= 32}
            onClick={() => append(true)}
          >
            <Copy size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Remove cut"
            aria-label="Remove cut"
            disabled={disabled || !index}
            onClick={() => {
              if (composing.current) return;
              remember();
              setRows(rows.filter((_, i) => i !== index));
              setIndex(index - 1);
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}
      <div className={styles.stockTools} role="group" aria-label="Machining profiles">
        {(parameters || groups.length <= 1) && selectedGroup && (
          <ModelCadAction
            className="secondary layout-owner-action"
            disabled={disabled}
            onClick={() => {
              if (selectedGroup && !composing.current)
                setSession({ group: selectedGroup, step: 0 });
            }}
            label={index || creating ? 'Edit profile' : 'Sketch stock'}
          >
            {index || creating ? 'Edit' : 'Stock'}
          </ModelCadAction>
        )}
        <ModelCadAction
          className="secondary layout-owner-action"
          disabled={disabled || !part || rows.length >= 32}
          onClick={() => {
            if (part && !composing.current) setSession({ group: newSketchCut(part), step: 0 });
          }}
          label="Sketch cut"
        >
          Cut
        </ModelCadAction>
        <ModelCadDraftHistory
          target={sketchControls.draftHistory}
          label="profile edit"
          canUndo={!disabled && history.canUndo}
          canRedo={!disabled && history.canRedo}
          onStep={restoreStep}
        />
      </div>
      {!parameters && <div className={styles.stockProfiles} ref={setProfileList} />}
      {!parameters && part && (
        <ModelCadProfileList
          target={profileList}
          name={creating ? 'Profiles' : profileName}
          items={machiningEntries(groups)}
          onInspect={setInspected}
          current={selectedGroup?.row}
          onSelect={
            disabled
              ? undefined
              : (row) => {
                  const group = groups.find((g) => g.row === row);
                  if (group && !composing.current) setSession({ group, step: 0 });
                }
          }
        />
      )}
      <div key={index} className={styles.form} hidden={!parameters}>
        {!index && !creating && (
          <section className="layout-property-section">
            <h3>{board ? 'Drawing origin' : 'Local origin'}</h3>
            {coordinates('Origin', origin, setOrigin)}
          </section>
        )}
        <PropertySelect
          displayLabel="Shape"
          label="Feature shape"
          value={row.kind}
          options={kinds}
          disabled={disabled}
          onChange={(value) => {
            if (!composing.current)
              edit({ kind: value as Draft['kind'], edges: [], treatment: 'none' });
          }}
        />
        <PropertyGrid columns={row.kind === 'hexagon' ? 2 : 3}>
          {row.kind === 'box' ? (
            <>
              {number('Length', row.length, (length) => edit({ length }))}
              {number('Width', row.width, (width) => edit({ width }))}
            </>
          ) : row.kind === 'hexagon' ? (
            number('Across flats', row.flats, (flats) => edit({ flats }))
          ) : (
            <>
              {number('Diameter', row.diameter, (diameter) => edit({ diameter }))}
              {number('Top diameter', row.top, (top) => edit({ top }), 'mm', 'Top Ø (optional)')}
            </>
          )}
          {number('Height', row.height, (height) => edit({ height }))}
        </PropertyGrid>
        <section className="layout-property-section">
          <h3>Center from origin</h3>
          {coordinates('Center', row.center, (center) => edit({ center }))}
        </section>
        {((!creating && !docked) || index > 0) && (
          <section className="layout-property-section">
            <h3>{index ? 'Cutter rotation' : 'Rotation'}</h3>
            {coordinates('Rotation', row.rotation, (rotation) => edit({ rotation }), '°')}
          </section>
        )}
        <PropertySelect
          displayLabel="Edges"
          label="Edge treatment"
          disabled={disabled}
          value={row.treatment}
          options={[
            { value: 'none', label: 'Sharp edges' },
            { value: 'fillet', label: 'Fillet' },
            { value: 'chamfer', label: 'Chamfer' },
          ]}
          onChange={(value) => {
            if (!composing.current) edit({ treatment: value as Draft['treatment'] });
          }}
        />
        {row.treatment !== 'none' && (
          <>
            {number(
              'Edge distance',
              row.distance,
              (distance) => edit({ distance }),
              'mm',
              row.treatment === 'fillet' ? 'Radius' : 'Distance',
            )}
            <div className={styles.edgeList}>
              {edges.map(({ id, label }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={row.edges.includes(id)}
                    disabled={disabled}
                    onChange={(e) =>
                      edit({
                        edges: e.target.checked
                          ? [...row.edges, id]
                          : row.edges.filter((item) => item !== id),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
  const panel = (
    <aside
      className={
        creating
          ? `model-properties-body ${inspector.inspector} ${styles.creating}`
          : styles.machining
      }
      data-docked={docked || undefined}
      aria-label={creating ? 'Sketch features' : 'Stock and cuts'}
      data-parameters={parameters}
      onFocusCapture={history.endField}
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
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          if (event.target instanceof HTMLInputElement) restore.current();
          else onClose();
        }
      }}
    >
      {creating ? (
        <PropertyTabs
          control={{
            value: section,
            select: (label) => {
              if (composing.current || busy) return false;
              setSection(label);
              return true;
            },
          }}
        >
          <PropertyTab label="General" icon={SlidersHorizontal}>
            <SolidIdentity
              disabled={disabled}
              footprints={footprints}
              footprintId={footprintId}
              onLink={(id) => {
                if (!composing.current) setFootprintId(id);
              }}
              name={
                <label className="layout-field">
                  <span>Name</span>
                  <input
                    aria-label="Solid name"
                    value={name}
                    disabled={disabled}
                    maxLength={80}
                    onFocus={() => {
                      restore.current = () => setName(name);
                    }}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
              }
            />
            <section className="layout-property-section">
              <h3>Drawing origin</h3>
              {coordinates('Origin', origin, setOrigin)}
            </section>
            <section className="layout-property-section">
              <h3>Rotation</h3>
              {coordinates(
                'Rotation',
                rows[0].rotation,
                (rotation) => {
                  remember();
                  setRows([{ ...rows[0], rotation }, ...rows.slice(1)]);
                },
                '°',
              )}
            </section>
          </PropertyTab>
          <PropertyTab label="Geometry" icon={ModelIcon}>
            <section className="layout-property-section">
              <h3>{profileName}</h3>
            </section>
            {geometry}
          </PropertyTab>
          <PropertyTab label="Appearance" icon={Palette}>
            <SolidAppearance
              material={material}
              onMaterial={setMaterial}
              opacity={number('Opacity', opacity, setOpacity, '%')}
              disabled={disabled}
              color={{
                value: '#' + modelCadColor({ material, color }).toString(16).padStart(6, '0'),
                text: colorText,
                composing,
                resetDisabled: color === undefined && colorText === undefined,
                onReset: () => {
                  setColor(undefined);
                  setColorText(undefined);
                },
                onEdit: setColorText,
                onChange: (value) => {
                  setColor(
                    colorText &&
                      /^#[\da-f]{6}$/i.test(colorText) &&
                      colorText.toLowerCase() === value
                      ? colorText
                      : value,
                  );
                  setColorText(undefined);
                },
                onCancel: () => setColorText(undefined),
              }}
            />
          </PropertyTab>
        </PropertyTabs>
      ) : (
        <>
          {!docked && (
            <header className="editor-dock-header">
              <strong>{editing ? 'Machining' : 'Stock and cuts'}</strong>
              <button
                type="button"
                className={'tool-button' + (parameters ? ' active' : '')}
                aria-expanded={parameters}
                aria-label="Machining parameters"
                onClick={() => {
                  if (!composing.current) setParameters(!parameters);
                }}
              >
                Parameters
              </button>
              <FoldToolSettings key={String(parameters)} />
              <button
                className="icon-button"
                aria-label="Cancel machining"
                title="Close"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!composing.current) onClose();
                }}
              >
                <X size={15} />
              </button>
            </header>
          )}

          {geometry}
        </>
      )}
      <footer>
        <CadError
          message={sketchControls.stale ? 'The project changed. Restart the sketch.' : parsed.error}
        />
        {(docked || creating) && (
          <ModelCadAction
            className="dialog-button secondary"
            label="Cancel machining"
            disabled={busy}
            onClick={() => {
              if (!composing.current) onClose();
            }}
          >
            Cancel
          </ModelCadAction>
        )}
        <ModelCadAction
          className="dialog-button primary"
          disabled={disabled || !parsed.part}
          onClick={() => {
            if (!disabled && !composing.current && parsed.part && parsed.body)
              void onApply(parsed.part, parsed.body).catch(() => {});
          }}
          label={editing ? 'Apply machining' : 'Create solid'}
        >
          {editing ? 'Apply' : 'Create'}
        </ModelCadAction>
      </footer>
    </aside>
  );
  // Keep the draft and history here when a cutter temporarily opens its sketch.
  if (!docked && !creating) return panel;
  return parameterDock ? createPortal(panel, parameterDock) : null;
}
