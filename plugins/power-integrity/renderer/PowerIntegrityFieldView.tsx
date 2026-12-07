import { memo, useId, useMemo, useState, useSyncExternalStore } from 'react';
import Select, { type SelectOption } from '../../../components/Select';
import { formatFixedQuantity } from '../../../components/quantity-units';
import type { Point } from '../../../lib/circuit';
import type { BoardLayer, CopperLayer, PCB } from '../../../lib/pcb';
import type { Polygon } from '../../../lib/pcb-polygons';
import type { PowerIntegrityField } from '../domain/field';
import { createFieldProbe, fieldProbeDrills } from './field-probe';
import { formatQuantity } from './format-quantity';
import styles from './PowerIntegrityFieldView.module.css';

type FieldMode = 'voltage' | 'density' | 'conductors';
type FieldCell = PowerIntegrityField['cells'][number];
type FieldTrack = PowerIntegrityField['tracks'][number];
type FieldDrawing = {
  layer: CopperLayer;
  mode: Exclude<FieldMode, 'conductors'>;
  cells: { path: string; polygon: Polygon; value: number }[];
  tracks: { segment: FieldTrack; start: number; end: number }[];
  min: number;
  max: number;
  probeAt: ReturnType<typeof createFieldProbe>;
};

function createProbePosition() {
  let point: Point | null = null;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => point,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(next: Point | null) {
      if (point?.x === next?.x && point?.y === next?.y) return;
      point = next;
      for (const listener of listeners) listener();
    },
  };
}

const fieldOptions: SelectOption[] = [
  { value: 'voltage', label: 'Voltage drop / rise' },
  { value: 'density', label: 'Current density' },
  { value: 'conductors', label: 'Conductor current' },
];

const colorStops = [
  [42, 44, 112],
  [26, 105, 166],
  [31, 169, 167],
  [149, 204, 102],
  [249, 218, 68],
  [243, 145, 52],
  [180, 51, 53],
];

function fieldColor(fraction: number) {
  const position = Math.max(0, Math.min(1, fraction)) * (colorStops.length - 1);
  const index = Math.min(colorStops.length - 2, Math.floor(position));
  const mix = position - index;
  return `rgb(${colorStops[index]
    .map((channel, i) => Math.round(channel + mix * (colorStops[index + 1][i] - channel)))
    .join(', ')})`;
}

const palette = colorStops.map((stop, index) => ({
  fraction: index / (colorStops.length - 1),
  color: `rgb(${stop.join(', ')})`,
}));
const colorScale = `linear-gradient(to right, ${palette.map(({ color }) => color).join(', ')})`;

function trackColorStops(startFraction: number, endFraction: number) {
  const interior = palette.flatMap(({ fraction, color }) => {
    const offset = (fraction - startFraction) / (endFraction - startFraction);
    return offset > 0 && offset < 1 ? [{ offset, color }] : [];
  });
  if (endFraction < startFraction) interior.reverse();
  return [
    { offset: 0, color: fieldColor(startFraction) },
    ...interior,
    { offset: 1, color: fieldColor(endFraction) },
  ];
}

function fieldByLayer(field: PowerIntegrityField | undefined) {
  const layers = new Map<CopperLayer, { cells: FieldCell[]; tracks: FieldTrack[] }>();
  const layerAt = (layer: CopperLayer) => {
    let data = layers.get(layer);
    if (!data) {
      data = { cells: [], tracks: [] };
      layers.set(layer, data);
    }
    return data;
  };
  field?.cells.forEach((cell) => layerAt(cell.layer).cells.push(cell));
  field?.tracks.forEach((track) => layerAt(track.layer).tracks.push(track));
  return layers;
}

function prepareFieldDrawing(
  layer: CopperLayer,
  mode: FieldDrawing['mode'],
  data: { cells: FieldCell[]; tracks: FieldTrack[] },
  hiddenNets: ReadonlySet<string>,
  board: PCB,
): FieldDrawing | null {
  let min = Infinity;
  let max = 0;
  const cells: FieldDrawing['cells'] = [];
  for (const cell of data.cells) {
    if (hiddenNets.has(cell.netId)) continue;
    const value = mode === 'voltage' ? cell.deviationV : cell.currentDensityAmm2;
    if (value === null) continue;
    const path = cell.rings
      .map((ring) => `M${ring.map(({ x, y }) => `${x} ${y}`).join('L')}Z`)
      .join('');
    min = Math.min(min, value);
    max = Math.max(max, value);
    const [outer, ...holes] = cell.rings;
    cells.push({ path, polygon: { outer, holes }, value });
  }
  const tracks: FieldDrawing['tracks'] = [];
  for (const segment of data.tracks) {
    if (hiddenNets.has(segment.netId)) continue;
    const start = mode === 'voltage' ? segment.startDeviationV : segment.currentDensityAmm2;
    const end = mode === 'voltage' ? segment.endDeviationV : segment.currentDensityAmm2;
    min = Math.min(min, start, end);
    max = Math.max(max, start, end);
    tracks.push({ segment, start, end });
  }
  return cells.length || tracks.length
    ? {
        layer,
        mode,
        cells,
        tracks,
        min,
        max,
        probeAt: createFieldProbe(
          cells,
          tracks,
          tracks.length ? fieldProbeDrills(board, layer) : [],
        ),
      }
    : null;
}

export function usePowerIntegrityFieldView(
  board: PCB,
  field: PowerIntegrityField | undefined,
  copperLayers: readonly CopperLayer[],
  visibleLayers: readonly BoardLayer[],
  activeLayer: BoardLayer,
  hiddenNets: ReadonlySet<string>,
  copperShown: boolean,
) {
  const [mode, setMode] = useState<FieldMode>('voltage');
  const [selectedLayer, setSelectedLayer] = useState<CopperLayer>();
  const [probe] = useState(createProbePosition);
  const byLayer = useMemo(() => fieldByLayer(field), [field]);
  const fieldLayers = copperLayers.filter((layer) => byLayer.has(layer));
  const layerIsVisible = (value: BoardLayer) => copperShown && visibleLayers.includes(value);
  const layer =
    fieldLayers.find((value) => value === selectedLayer) ??
    fieldLayers.find((value) => value === activeLayer && layerIsVisible(value)) ??
    fieldLayers.find(layerIsVisible) ??
    fieldLayers[0];
  const data = layer === undefined ? undefined : byLayer.get(layer);
  const drawLayer = layer !== undefined && layerIsVisible(layer) ? layer : undefined;
  const drawing = useMemo(
    () =>
      drawLayer !== undefined && data && mode !== 'conductors'
        ? prepareFieldDrawing(drawLayer, mode, data, hiddenNets, board)
        : null,
    [board, data, drawLayer, hiddenNets, mode],
  );
  return {
    drawing,
    setProbePosition: probe.update,
    showConductors: fieldLayers.length === 0 || mode === 'conductors',
    legend: fieldLayers.length > 0 && (
      <FieldLegend
        mode={mode}
        layer={layer}
        layers={fieldLayers.map((value) => ({
          value,
          label: value,
          disabled: !layerIsVisible(value),
        }))}
        drawing={drawing}
        probe={probe}
        onModeChange={(value) => setMode(value as FieldMode)}
        onLayerChange={(value) => setSelectedLayer(value as CopperLayer)}
      />
    ),
  };
}

function FieldLegend({
  mode,
  layer,
  layers,
  drawing,
  probe,
  onModeChange,
  onLayerChange,
}: {
  mode: FieldMode;
  layer: CopperLayer;
  layers: SelectOption[];
  drawing: FieldDrawing | null;
  probe: ReturnType<typeof createProbePosition>;
  onModeChange: (value: string) => void;
  onLayerChange: (value: string) => void;
}) {
  const unit = drawing?.mode === 'density' ? 'A/mm²' : 'V';
  return (
    <section
      className={styles.legend}
      data-power-integrity-field-legend
      aria-label="Power Integrity field"
    >
      <div className={styles.field}>
        <span>Field</span>
        <Select
          label="Field"
          value={mode}
          options={fieldOptions}
          onChange={onModeChange}
          popupMatchWidth="content"
        />
      </div>
      {mode !== 'conductors' && (
        <>
          <div className={styles.field}>
            <span>Layer</span>
            <Select
              label="Layer"
              value={layer}
              options={layers}
              onChange={onLayerChange}
              disabled={layers.every(({ disabled }) => disabled)}
              popupMaxOptions={12}
            />
          </div>
          {drawing ? (
            <div className={styles.scale} role="group" aria-label="Field scale">
              <div
                className={styles.ramp}
                style={{ background: drawing.min === drawing.max ? fieldColor(0) : colorScale }}
                aria-hidden="true"
              />
              <div className={styles.range}>
                <span>{formatQuantity(drawing.min, unit, drawing.max)}</span>
                {drawing.min !== drawing.max && <span>{formatQuantity(drawing.max, unit)}</span>}
              </div>
            </div>
          ) : (
            <p className={styles.empty} role="status">
              No visible field data
            </p>
          )}
          {drawing && <FieldProbeReadout drawing={drawing} position={probe} unit={unit} />}
        </>
      )}
    </section>
  );
}

function FieldProbeReadout({
  drawing,
  position,
  unit,
}: {
  drawing: FieldDrawing;
  position: ReturnType<typeof createProbePosition>;
  unit: string;
}) {
  const point = useSyncExternalStore(position.subscribe, position.getSnapshot, () => null);
  if (!point) return null;
  const value = drawing.probeAt(point);
  if (value === undefined) return null;
  return (
    <div className={styles.probe} role="group" aria-label="Field probe" data-power-integrity-probe>
      <div>
        <span>{drawing.layer}</span>
        <span>
          X {formatFixedQuantity(point.x)} Y {formatFixedQuantity(point.y)} mm
        </span>
      </div>
      <div>
        <span>{drawing.mode === 'density' ? 'Current density' : 'Voltage drop / rise'}</span>
        <strong>{formatQuantity(value, unit, drawing.max)}</strong>
      </div>
    </div>
  );
}

export const PowerIntegrityFieldOverlay = memo(function PowerIntegrityFieldOverlay({
  drawing,
  dimmed,
}: {
  drawing: FieldDrawing;
  dimmed: boolean;
}) {
  const id = useId();
  const fraction = (value: number) =>
    drawing.max > drawing.min ? (value - drawing.min) / (drawing.max - drawing.min) : 0;
  const color = (value: number) => fieldColor(fraction(value));
  return (
    <g
      data-power-integrity-field={drawing.mode}
      data-power-integrity-layer={drawing.layer}
      data-annotation-overlay
      pointerEvents="none"
      aria-hidden="true"
      opacity={dimmed ? 0.24 : 0.86}
    >
      <defs>
        {drawing.tracks.map(
          ({ segment, start, end }, index) =>
            start !== end && (
              <linearGradient
                id={`${id}-${index}`}
                key={index}
                gradientUnits="userSpaceOnUse"
                x1={segment.start.x}
                y1={segment.start.y}
                x2={segment.end.x}
                y2={segment.end.y}
              >
                {trackColorStops(fraction(start), fraction(end)).map(({ offset, color }) => (
                  <stop key={offset} offset={offset} stopColor={color} />
                ))}
              </linearGradient>
            ),
        )}
      </defs>
      {drawing.cells.map(({ path, value }, index) => (
        <path
          key={index}
          data-power-integrity-field-cell
          d={path}
          fill={color(value)}
          fillRule="evenodd"
        />
      ))}
      {drawing.tracks.map(({ segment, start, end }, index) => (
        <line
          key={index}
          data-power-integrity-field-track
          x1={segment.start.x}
          y1={segment.start.y}
          x2={segment.end.x}
          y2={segment.end.y}
          strokeWidth={segment.widthMm}
          strokeLinecap="round"
          stroke={start === end ? color(start) : `url(#${id}-${index})`}
        />
      ))}
    </g>
  );
});
