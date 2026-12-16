'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, Plus, Trash2, X } from 'lucide-react';
import { modelCadSelectableEdges, type ModelCadObject, type ModelCadVector } from '@/lib/model-cad';
import {
  machineModelCadSolid,
  updateMachinedSolid,
  machiningShape,
  type MachiningShape,
  type MachiningPart,
  type MachiningCut,
} from '@/lib/model-cad-machining';
import QuantityInput from './QuantityInput';
import Select from './Select';
import { parseNumericInput } from './numeric-input';
import styles from './ModelCadTools.module.css';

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
  initial,
  existing,
  disabled,
  onPreview,
  onApply,
  onClose,
}: {
  initial: MachiningPart;
  existing: ModelCadObject | null;
  disabled: boolean;
  onPreview: (body: ModelCadObject | null) => void;
  onApply: (part: MachiningPart) => Promise<void>;
  onClose: () => void;
}) {
  const editing = !!existing;
  const [rows, setRows] = useState(() => [
    draftFor({ ...initial.stock, rotation: initial.rotation }),
    ...initial.cuts.map(draftFor),
  ]);
  const [index, setIndex] = useState(0);
  const [origin, setOrigin] = useState(() => vector(initial.origin));
  const [name, setName] = useState(initial.name);
  const [material, setMaterial] = useState(initial.material);
  const [opacity, setOpacity] = useState(String(initial.opacity * 100));
  const [color, setColor] = useState(initial.color ?? '');
  const composing = useRef(false);
  const restore = useRef<() => void>(() => {});
  const row = rows[index];
  const edit = (change: Partial<Draft>) =>
    setRows((previous) => previous.map((item, i) => (i === index ? { ...item, ...change } : item)));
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
      const part: MachiningPart = {
        ...(initial.footprintId && { footprintId: initial.footprintId }),
        id: initial.id,
        name,
        material,
        opacity: parseNumericInput(opacity, 'Opacity') / 100,
        ...(color ? { color } : {}),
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
  }, [name, material, color, opacity, origin, rows, initial.id, initial.footprintId, existing]);
  // Revoke the previous pose immediately. Avoid starting a kernel job for
  // every keystroke in a multi-cut draft.
  useLayoutEffect(() => {
    onPreview(null);
    if (!parsed.body) return;
    const timer = setTimeout(() => onPreview(parsed.body), 300);
    return () => {
      clearTimeout(timer);
      onPreview(null);
    };
  }, [onPreview, parsed.body]);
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
      <label key={label}>
        {text}
        <QuantityInput
          aria-label={label}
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
      <div className={styles.coordinates}>
        {axes.map((axis) =>
          number(
            label + ' ' + axis.toUpperCase(),
            value[axis],
            (next) => set({ ...value, [axis]: next }),
            unit,
            axis.toUpperCase(),
          ),
        )}
      </div>
    );
  }
  function append(copy: boolean) {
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
  return (
    <aside
      className={styles.machining+' model-tool-popup editor-tool-sheet'}
      aria-label="Machine solid"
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
        if (event.key === 'Escape' && !disabled) {
          event.preventDefault();
          if (event.target instanceof HTMLInputElement) restore.current();
          else onClose();
        }
      }}
    >
      <header>
        <strong>{editing ? 'Edit machining' : 'Machine solid'}</strong>
        <button
          className="icon-button"
          aria-label="Cancel machining"
          title="Close"
          type="button"
          disabled={disabled}
          onClick={() => {
            if (!composing.current) onClose();
          }}
        >
          <X size={15} />
        </button>
      </header>
      <div className={styles.operation}>
        <Select
          label="Stock and cuts"
          value={String(index)}
          disabled={disabled}
          options={rows.map((item, i) => ({
            value: String(i),
            label:
              (i ? 'Cut ' + i : 'Stock') + ' · ' + kinds.find((k) => k.value === item.kind)!.label,
            description: [item.center.x, item.center.y, item.center.z].join(', ') + ' mm',
          }))}
          onChange={(value) => setIndex(Number(value))}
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
            setRows(rows.filter((_, i) => i !== index));
            setIndex(index - 1);
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
      <div key={index} className={styles.form}>
        {!index && (
          <>
            <label>
              Name
              <input
                aria-label="Machined solid name"
                value={name}
                disabled={disabled}
                maxLength={80}
                onFocus={() => {
                  restore.current = () => setName(name);
                }}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <span>Drawing origin on PCB</span>
            {coordinates('Origin', origin, setOrigin)}
          </>
        )}
        <Select
          label="Feature shape"
          value={row.kind}
          options={kinds}
          disabled={disabled}
          onChange={(value) => edit({ kind: value as Draft['kind'], edges: [], treatment: 'none' })}
        />
        <div className={styles.dimensions}>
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
        </div>
        <span>Center from drawing origin</span>
        {coordinates('Center', row.center, (center) => edit({ center }))}
        <span>{index ? 'Cutter rotation' : 'Finished part rotation'}</span>
        {coordinates('Rotation', row.rotation, (rotation) => edit({ rotation }), '°')}
        <Select
          label="Edge treatment"
          disabled={disabled}
          value={row.treatment}
          options={[
            { value: 'none', label: 'Sharp edges' },
            { value: 'fillet', label: 'Fillet' },
            { value: 'chamfer', label: 'Chamfer' },
          ]}
          onChange={(value) => edit({ treatment: value as Draft['treatment'] })}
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
        {!index && (
          <>
            <Select
              label="Machining material"
              disabled={disabled}
              value={material}
              options={[
                { value: 'aluminium', label: 'Aluminium' },
                { value: 'pmma', label: 'PMMA' },
                { value: 'plastic', label: 'Plastic' },
              ]}
              onChange={(next) => setMaterial(next as typeof material)}
            />
            <div className={styles.dimensions}>
              {number('Opacity', opacity, setOpacity, '%')}
              <label>
                Color (optional)
                <input
                  aria-label="Machining color"
                  placeholder="#RRGGBB"
                  value={color}
                  maxLength={7}
                  disabled={disabled}
                  onFocus={() => {
                    restore.current = () => setColor(color);
                  }}
                  onChange={(e) => setColor(e.target.value)}
                />
              </label>
            </div>
          </>
        )}
      </div>
      <footer>
        {parsed.error && <p role="alert">{parsed.error}</p>}
        <button
          type="button"
          className="dialog-button primary"
          disabled={disabled || !parsed.part}
          onClick={() => {
            if (!disabled && !composing.current && parsed.part)
              void onApply(parsed.part).catch(() => {});
          }}
        >
          {editing ? 'Apply machining' : 'Create solid'} · {rows.length - 1}{' '}
          {rows.length === 2 ? 'cut' : 'cuts'}
        </button>
      </footer>
    </aside>
  );
}
