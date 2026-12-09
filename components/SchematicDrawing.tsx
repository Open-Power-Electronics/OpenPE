import { createContext, memo, useContext, useMemo } from 'react';
import { fmt, type Circuit, type Label, type Part, type Point, type Wire } from '@/lib/circuit';
import type { SExpr } from '@/lib/sexpr';
import type { SchematicLayers } from '@/lib/schematic-layers';
import { defaultSchematicLabelText, fieldId, partTransform } from '@/lib/schematic-edit';
import {
  globalLabelPath,
  schematicJunctionRadius,
  schematicLabelPose,
  schematicWireWidth,
} from '@/lib/schematic-view';
import { symbolBodyBounds } from '@/lib/symbol-bounds';
import { visibleSchematicPins } from '@/lib/schematic-wire-target';
import SymbolGraphic from './SymbolGraphic';
import SchematicSelectionPaint, { schematicSelectionTone } from './SchematicSelectionPaint';
import SchematicPartAnnotations from './SchematicPartAnnotations';
import SchematicText, { SchematicOutlineHits } from './SchematicText';
import useRetainedElements from './useRetainedElements';

type ObjectPoint = Point & { id: string };
type PointerDown = (event: React.PointerEvent, id: string) => void;
type PinPointerDown = (event: React.PointerEvent, id: string, point: Point) => void;
type Offsets = { dx: number; dy: number };
type ObjectProps<T> = Offsets & {
  object: T;
  selected: boolean;
  dimmed: boolean;
  onPointerDown: PointerDown;
};

const SchematicSymbol = memo(SymbolGraphic);
const HitPadding = createContext(0.5);

const wireHighlight = schematicSelectionTone('var(--wire)');
const wireEndpointMarker = 0.44;
const pointKey = (x: number, y: number) => `${fmt(x)},${fmt(y)}`;

const DrawingPartHitTarget = memo(function DrawingPartHitTarget({
  part,
  library,
}: {
  part: Part;
  library: SExpr;
}) {
  const hitPadding = useContext(HitPadding);
  const bounds = useMemo(() => symbolBodyBounds(library, part.unit), [library, part.unit]);
  return (
    bounds && (
      <rect
        data-export-exclude
        data-testid={`symbol-hit-${part.ref}`}
        transform={partTransform(part)}
        x={bounds.x - hitPadding}
        y={bounds.y - hitPadding}
        width={bounds.width + hitPadding * 2}
        height={bounds.height + hitPadding * 2}
        fill="transparent"
      />
    )
  );
});

const DrawingWire = memo(function DrawingWire({
  object: wire,
  dimmed,
  dx,
  dy,
  onPointerDown,
}: Omit<ObjectProps<Wire>, 'selected'>) {
  const coordinates = {
    x1: wire.a.x + dx,
    y1: wire.a.y + dy,
    x2: wire.b.x + dx,
    y2: wire.b.y + dy,
  };
  return (
    <g
      data-selection-id={wire.id}
      opacity={dimmed ? 0.25 : 1}
      onPointerDown={(event) => onPointerDown(event, wire.id)}
    >
      <line
        data-export-exclude
        {...coordinates}
        stroke="transparent"
        strokeWidth="2.5"
      />
      <g pointerEvents="none">
        <line
          {...coordinates}
          stroke="var(--wire)"
          strokeWidth={schematicWireWidth}
          strokeLinecap="square"
        />
      </g>
    </g>
  );
});

const DrawingJunction = memo(function DrawingJunction({
  id,
  x,
  y,
  selected,
  dimmed,
  dx,
  dy,
  onPointerDown,
}: Offsets & ObjectPoint & { selected: boolean; dimmed: boolean; onPointerDown: PointerDown }) {
  return (
    <SchematicSelectionPaint selected={selected}>
      <circle
        data-selection-id={id}
        opacity={dimmed ? 0.25 : 1}
        cx={x + dx}
        cy={y + dy}
        r={schematicJunctionRadius}
        fill="var(--wire)"
        onPointerDown={(event) => onPointerDown(event, id)}
      />
    </SchematicSelectionPaint>
  );
});

function labelArtwork(
  label: Pick<Label, 'scope' | 'text' | 'shape'>,
  pose: ReturnType<typeof schematicLabelPose>,
) {
  const global = label.scope === 'global';
  return [
    global && (
      <path
        key="outline"
        d={globalLabelPath(label)}
        fill="var(--canvas)"
        stroke="var(--wire)"
        strokeWidth="0.25"
      />
    ),
    <text
      key="name"
      x={pose.x}
      y={pose.y}
      textAnchor={pose.anchor}
      className={global ? 'net-label global-net-label' : 'net-label'}
    >
      {label.text}
    </text>,
    <circle key="anchor" cx={0} cy={0} r="0.5" fill="var(--wire)" />,
  ];
}

const noConnectPath = (x: number, y: number) =>
  `M ${x - 0.65} ${y - 0.65} l 1.3 1.3 M ${x - 0.65} ${y + 0.65} l 1.3 -1.3`;
const noConnectStroke = { stroke: 'var(--symbol)', strokeWidth: 0.3 };

export function SchematicMarkerPreview({
  kind,
  position,
}: {
  kind: 'label' | 'global-label' | 'no-connect';
  position: Point;
}) {
  const label = {
    text: defaultSchematicLabelText,
    scope: kind === 'global-label' ? 'global' as const : undefined,
  };
  return (
    <g
      data-testid="schematic-marker-preview"
      data-export-exclude
      aria-hidden="true"
      opacity="0.55"
      pointerEvents="none"
      transform={`translate(${position.x} ${position.y})`}
    >
      {kind === 'no-connect'
        ? <path d={noConnectPath(0, 0)} {...noConnectStroke} />
        : labelArtwork(label, schematicLabelPose(label))}
    </g>
  );
}

const DrawingLabel = memo(function DrawingLabel({
  object: label,
  selected,
  dimmed,
  dx,
  dy,
  onPointerDown,
}: ObjectProps<Label>) {
  const pose = schematicLabelPose(label);
  return (
    <g
      data-testid={`label-${label.text}`}
      data-selection-id={label.id}
      opacity={dimmed ? 0.25 : 1}
      className={`net-annotation${selected ? ' is-selected' : ''}`}
      transform={`translate(${label.x + dx} ${label.y + dy}) rotate(${pose.rotation})`}
      onPointerDown={(event) => onPointerDown(event, label.id)}
    >
      <SchematicSelectionPaint selected={selected}>
        {labelArtwork(label, pose)}
      </SchematicSelectionPaint>
    </g>
  );
});

const DrawingNoConnect = memo(function DrawingNoConnect({
  object,
  selected,
  dimmed,
  dx,
  dy,
  onPointerDown,
}: ObjectProps<ObjectPoint>) {
  const x = object.x + dx,
    y = object.y + dy;
  return (
    <SchematicSelectionPaint selected={selected}>
      <path
        data-testid={`no-connect-${object.id}`}
        data-selection-id={object.id}
        opacity={dimmed ? 0.25 : 1}
        d={noConnectPath(x, y)}
        {...noConnectStroke}
        onPointerDown={(event) => onPointerDown(event, object.id)}
      />
    </SchematicSelectionPaint>
  );
});

const DrawingPartPins = memo(function DrawingPartPins({
  object: original,
  library,
  dx,
  dy,
  onPinPointerDown,
}: Offsets & {
  object: Part;
  library: SExpr;
  onPinPointerDown: PinPointerDown;
}) {
  const pins = useMemo(() => visibleSchematicPins(original, library), [original, library]);
  const pinTargets = useMemo(
    () =>
      pins.map(({ point, index }) => {
        const pin = dx || dy ? { x: point.x + dx, y: point.y + dy } : point;
        return (
          <circle
            key={index}
            data-export-exclude
            data-probe-part={original.id}
            data-probe-pin={index}
            cx={pin.x}
            cy={pin.y}
            r="0.65"
            fill="transparent"
            stroke="none"
            strokeWidth="0.2"
            pointerEvents="all"
            onPointerDown={(event) => onPinPointerDown(event, original.id, pin)}
          />
        );
      }),
    [pins, original.id, dx, dy, onPinPointerDown],
  );
  return pinTargets;
});

const DrawingPart = memo(function DrawingPart({
  object: original,
  library,
  selected,
  dimmed,
  dx,
  dy,
  pinNames,
  pinNumbers,
  onPointerDown,
  onPinPointerDown,
}: ObjectProps<Part> & {
  library: SExpr;
  pinNames: boolean;
  pinNumbers: boolean;
  onPinPointerDown: PinPointerDown;
}) {
  const part = useMemo(
    () => (dx || dy ? { ...original, x: original.x + dx, y: original.y + dy } : original),
    [original, dx, dy],
  );
  return (
    <g
      data-selection-id={part.id}
      data-testid={`part-${part.ref}`}
      opacity={dimmed ? 0.25 : 1}
      className={`part${selected ? ' is-selected' : ''}`}
      onPointerDown={(event) => onPointerDown(event, part.id)}
    >
      <DrawingPartHitTarget part={part} library={library} />
      <g transform={partTransform(part)} color="var(--symbol)">
        <SchematicSymbol
          library={library}
          part={part}
          unit={part.unit}
          orientation={part}
          selected={selected}
          showPinNames={pinNames}
          showPinNumbers={pinNumbers}
        />
      </g>
      <DrawingPartPins
        object={original}
        library={library}
        dx={dx}
        dy={dy}
        onPinPointerDown={onPinPointerDown}
      />
    </g>
  );
});

type DrawingProps = {
  drawing: Circuit;
  libraries: Circuit['libraries'];
  junctions: Circuit['junctions'];
  selection: string[];
  layers: SchematicLayers;
  /** Objects outside the primary section remain displayed at reduced opacity. */
  sectionIds?: ReadonlySet<string>;
  hitPadding: number;
  outlineHits?: boolean;
  offset: (id: string) => Point;
  onPointerDown: PointerDown;
  onPinPointerDown: PinPointerDown;
};

/** Retain document SVG trees independently of camera, overlays and unrelated objects. */
export default memo(function SchematicDrawing({
  drawing,
  libraries,
  junctions,
  selection,
  layers,
  sectionIds,
  hitPadding,
  outlineHits = false,
  offset,
  onPointerDown,
  onPinPointerDown,
}: DrawingProps) {
  const presentationInputs = [
    drawing,
    junctions,
    libraries,
    selection,
    layers,
    offset,
    onPointerDown,
    onPinPointerDown,
    sectionIds,
  ];
  const retainWire = useRetainedElements(drawing.wires, presentationInputs);
  const retainPart = useRetainedElements(drawing.parts, presentationInputs);
  const retainAnnotation = useRetainedElements(drawing.parts, presentationInputs);
  const retainJunction = useRetainedElements(junctions, presentationInputs);
  const retainLabel = useRetainedElements(drawing.labels, presentationInputs);
  const retainNoConnect = useRetainedElements(drawing.noConnects || [], presentationInputs);
  const wires = useMemo(
    () =>
      layers.wires &&
      drawing.wires.map((wire) => {
        const delta = offset(wire.id);
        return retainWire(
          {
            key: wire.id,
            object: wire,
            dimmed: !!sectionIds && !sectionIds.has(wire.id),
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingWire key={key} {...props} />,
        );
      }),
    [drawing.wires, layers.wires, offset, onPointerDown, sectionIds],
  );
  const wireSelection = useMemo(() => {
    const endpoints = new Map<string, Point>();
    const strokes = [];
    if (layers.wires && selection.length) {
      const selected = new Set(selection);
      for (const wire of drawing.wires) {
        if (!selected.has(wire.id) || (sectionIds && !sectionIds.has(wire.id))) continue;
        const { x: dx, y: dy } = offset(wire.id);
        const a = { x: wire.a.x + dx, y: wire.a.y + dy };
        const b = { x: wire.b.x + dx, y: wire.b.y + dy };
        endpoints.set(pointKey(a.x, a.y), a);
        endpoints.set(pointKey(b.x, b.y), b);
        strokes.push(
          <line
            key={wire.id}
            data-schematic-wire-highlight={wire.id}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={wireHighlight}
            strokeWidth={schematicWireWidth}
            strokeLinecap="round"
          />,
        );
      }
    }
    return { endpoints, strokes };
  }, [drawing.wires, layers.wires, selection, offset, sectionIds]);
  const dots = useMemo(
    () =>
      layers.wires &&
      junctions.map((junction) => {
        const delta = offset(junction.id);
        return retainJunction(
          {
            key: junction.id,
            id: junction.id,
            x: junction.x,
            y: junction.y,
            selected:
              selection.includes(junction.id) ||
              (wireSelection.endpoints.size > 0 &&
                wireSelection.endpoints.has(pointKey(junction.x + delta.x, junction.y + delta.y))),
            dimmed: !!sectionIds && !sectionIds.has(junction.id),
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingJunction key={key} {...props} />,
        );
      }),
    [junctions, layers.wires, selection, offset, onPointerDown, sectionIds, wireSelection.endpoints],
  );
  const parts = useMemo(
    () =>
      layers.symbols &&
      drawing.parts.map((part) => {
        const delta = offset(part.id);
        return retainPart(
          {
            key: part.id,
            object: part,
            library: libraries[part.libId],
            selected: selection.includes(part.id),
            dimmed: !!sectionIds && !sectionIds.has(part.id),
            dx: delta.x,
            dy: delta.y,
            pinNames: layers.pinNames,
            pinNumbers: layers.pinNumbers,
            onPointerDown,
            onPinPointerDown,
          },
          ({ key, ...props }) => <DrawingPart key={key} {...props} />,
        );
      }),
    [
      drawing.parts,
      libraries,
      layers.symbols,
      layers.pinNames,
      layers.pinNumbers,
      selection,
      offset,
      onPointerDown,
      onPinPointerDown,
      sectionIds,
    ],
  );
  const annotations = useMemo(
    () =>
      drawing.parts.map((original) => {
        const delta = offset(original.id);
        const part =
          delta.x || delta.y
            ? { ...original, x: original.x + delta.x, y: original.y + delta.y }
            : original;
        return retainAnnotation(
          {
            key: part.id,
            part,
            library: libraries[part.libId],
            selected: selection.includes(part.id),
            dimmed: !!sectionIds && !sectionIds.has(part.id),
            referenceSelected: selection.includes(fieldId(part.id, 'Reference')),
            valueSelected: selection.includes(fieldId(part.id, 'Value')),
            parameterSelected: selection.includes(fieldId(part.id, 'Sim.Params')),
            references: layers.references,
            values: layers.values,
            fields: layers.fields,
            offset,
            onPointerDown,
          },
          ({ key, dimmed, ...props }) => (
            <g key={key} opacity={dimmed ? 0.25 : 1}>
              <SchematicPartAnnotations {...props} />
            </g>
          ),
        );
      }),
    [
      drawing.parts,
      libraries,
      selection,
      layers.references,
      layers.values,
      layers.fields,
      offset,
      onPointerDown,
      sectionIds,
    ],
  );
  const labels = useMemo(
    () =>
      layers.labels &&
      drawing.labels.map((label) => {
        const delta = offset(label.id);
        return retainLabel(
          {
            key: label.id,
            object: label,
            selected: selection.includes(label.id),
            dimmed: !!sectionIds && !sectionIds.has(label.id),
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingLabel key={key} {...props} />,
        );
      }),
    [drawing.labels, layers.labels, selection, offset, onPointerDown, sectionIds],
  );
  const noConnects = useMemo(
    () =>
      layers.noConnects &&
      drawing.noConnects?.map((point) => {
        const delta = offset(point.id);
        return retainNoConnect(
          {
            key: point.id,
            object: point,
            selected: selection.includes(point.id),
            dimmed: !!sectionIds && !sectionIds.has(point.id),
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingNoConnect key={key} {...props} />,
        );
      }),
    [drawing.noConnects, layers.noConnects, selection, offset, onPointerDown, sectionIds],
  );
  return (
    <HitPadding.Provider value={hitPadding}>
      {layers.notes && outlineHits && (
        <SchematicOutlineHits
          original={drawing.original}
          hitPadding={hitPadding}
          onPointerDown={onPointerDown}
        />
      )}
      {wires}
      {wireSelection.strokes.length > 0 && (
        <g data-selection-only aria-hidden="true" pointerEvents="none">
          {wireSelection.strokes}
          {[...wireSelection.endpoints].map(([key, { x, y }]) => (
            <rect
              key={key}
              data-schematic-wire-endpoint
              x={x - wireEndpointMarker / 2}
              y={y - wireEndpointMarker / 2}
              width={wireEndpointMarker}
              height={wireEndpointMarker}
              rx={0.08}
              fill={wireHighlight}
            />
          ))}
        </g>
      )}
      {dots}
      {parts}
      {annotations}
      {layers.notes && (
        <SchematicText
          original={drawing.original}
          selection={selection}
          offset={offset}
          onPointerDown={onPointerDown}
          onOutlinePointerDown={outlineHits ? onPointerDown : undefined}
        />
      )}
      {labels}
      {noConnects}
    </HitPadding.Provider>
  );
});
