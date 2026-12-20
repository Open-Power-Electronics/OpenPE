import { createContext, memo, useCallback, useContext, useMemo } from 'react';
import { fmt, type Circuit, type Label, type Part, type Point, type Wire } from '@/lib/circuit';
import type { SExpr } from '@/lib/sexpr';
import type { SchematicDisplayLayers } from '@/lib/schematic-layers';
import { defaultSchematicLabelText, fieldId, partTransform } from '@/lib/schematic-edit';
import {
  globalLabelPath,
  schematicJunctionRadius,
  schematicLabelPose,
  schematicWireWidth,
} from '@/lib/schematic-view';
import { useSchematicHighlight } from './SchematicVisualization';
import { inactiveNetOpacity } from './PCBSelectionPaint';
import { useTagColors } from './TagVisualization';
import { symbolBodyBounds } from '@/lib/symbol-bounds';
import { visibleSchematicPins } from '@/lib/schematic-wire-target';
import SymbolGraphic from './SymbolGraphic';
import { DrawingPlane } from './drawing/DrawingPlane';
import type { DrawingBatch } from './drawing/batch';
import { fade } from './drawing/geometry';
import { paintSymbol, symbolArtwork } from './drawing/symbols';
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
  onPointerDown: PointerDown;
};

const SchematicSymbol = memo(SymbolGraphic);
const HitPadding = createContext(0.5);

const wireHighlight = schematicSelectionTone('var(--wire)');
const wireEndpointMarker = 0.44;
function contextAlpha(focus: ReturnType<typeof useSchematicHighlight>, hasTags = false) {
  return focus?.net !== undefined ? inactiveNetOpacity : focus || hasTags ? 0.25 : 1;
}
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
  return bounds && (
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
  );
});

const DrawingWire = memo(function DrawingWire({
  object: wire,
  dx,
  dy,
  onPointerDown,
}: Omit<ObjectProps<Wire>, 'selected'>) {
  const focus = useSchematicHighlight();
  const onNet = focus?.net !== undefined && focus.wires.has(wire.id);
  const coordinates = {
    x1: wire.a.x + dx,
    y1: wire.a.y + dy,
    x2: wire.b.x + dx,
    y2: wire.b.y + dy,
  };
  return (
    <g
      data-selection-id={wire.id}
      opacity={onNet ? 1 : contextAlpha(focus)}
      data-export-opacity={focus ? 1 : undefined}
      onPointerDown={(event) => onPointerDown(event, wire.id)}
    >
      <line
        data-export-exclude
        {...coordinates}
        stroke="transparent"
        strokeWidth="2.5"
      />
      <g data-vector-ink pointerEvents="none">
        <line
          data-schematic-path={onNet ? wire.id : undefined}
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
  dx,
  dy,
  onPointerDown,
}: Offsets & ObjectPoint & { selected: boolean; onPointerDown: PointerDown }) {
  const focus = useSchematicHighlight();
  const member = focus?.markers.has(id);
  const color = member ? focus?.color : undefined;
  return (
    <SchematicSelectionPaint selected={selected} tagColor={color}>
      <circle
        data-vector-ink
        data-selection-id={id}
        opacity={member || selected ? 1 : contextAlpha(focus)}
        data-export-opacity={focus ? 1 : undefined}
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
  dx,
  dy,
  onPointerDown,
}: ObjectProps<Label>) {
  const pose = schematicLabelPose(label);
  const focus = useSchematicHighlight();
  const member = focus?.markers.has(label.id);
  const color = member ? focus?.color : undefined;
  return (
    <g
      data-testid={`label-${label.text}`}
      data-selection-id={label.id}
      opacity={member || selected ? 1 : contextAlpha(focus)}
      data-export-opacity={focus ? 1 : undefined}
      className={`net-annotation${selected ? ' is-selected' : ''}`}
      transform={`translate(${label.x + dx} ${label.y + dy}) rotate(${pose.rotation})`}
      onPointerDown={(event) => onPointerDown(event, label.id)}
    >
      <SchematicSelectionPaint selected={selected} tagColor={color}>
        {labelArtwork(label, pose)}
      </SchematicSelectionPaint>
    </g>
  );
});

const DrawingNoConnect = memo(function DrawingNoConnect({
  object,
  selected,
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
  const colors = useTagColors();
  const focus = useSchematicHighlight();
  const member = (focus?.symbols ?? colors).has(part.id);
  const tagColor = focus ? (member ? focus.color : undefined) : colors.get(part.id);
  const inspecting = !!focus || colors.size > 0;
  return (
    <g
      data-selection-id={part.id}
      data-testid={`part-${part.ref}`}
      data-component-tag={!focus?.net && colors.has(part.id) ? part.id : undefined}
      data-tag-color={tagColor}
      opacity={member || selected ? 1 : contextAlpha(focus, inspecting)}
      data-export-opacity={inspecting ? 1 : undefined}
      className={`part${selected ? ' is-selected' : ''}`}
      onPointerDown={(event) => onPointerDown(event, part.id)}
    >
      <DrawingPartHitTarget part={part} library={library} />
      <g transform={partTransform(part)} color="var(--symbol)">
        <SchematicSymbol
          library={library}
          tagColor={tagColor}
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
  layers: SchematicDisplayLayers;
  hitPadding: number;
  outlineHits?: boolean;
  offset: (id: string) => Point;
  onPointerDown: PointerDown;
  onPinPointerDown: PinPointerDown;
};

/** Retain document SVG trees independently of camera, overlays and unrelated objects. */
export default memo(function SchematicDrawing({
  drawing: source,
  libraries,
  junctions: sourceJunctions,
  selection,
  layers,
  hitPadding,
  outlineHits = false,
  offset,
  onPointerDown,
  onPinPointerDown,
}: DrawingProps) {
  const hidden = layers.hiddenConnections;
  const drawing = useMemo(() => hidden?.size ? {
    ...source,
    wires: source.wires.filter(({ id }) => !hidden.has(id)),
    labels: source.labels.filter(({ id }) => !hidden.has(id)),
  } : source, [source, hidden]);
  const junctions = useMemo(() =>
    hidden?.size ? sourceJunctions.filter(({ id }) => !hidden.has(id)) : sourceJunctions,
    [sourceJunctions, hidden],
  );
  const focus = useSchematicHighlight();
  const colors = useTagColors();
  const members = focus?.symbols ?? colors;
  const contextOpacity = contextAlpha(focus, colors.size > 0);
  const presentationInputs = [
    drawing,
    junctions,
    libraries,
    selection,
    layers,
    offset,
    onPointerDown,
    onPinPointerDown,
    members,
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
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingWire key={key} {...props} />,
        );
      }),
    [drawing.wires, layers.wires, offset, onPointerDown],
  );
  // Parametric spans follow transient wire moves without re-running connectivity.
  const paths = useMemo(() => {
    if (!layers.wires || !focus?.color) return [];
    const lines = [];
    for (const { id, a, b } of drawing.wires) {
      const segments = focus.wires.get(id);
      if (!segments) continue;
      const { x, y } = offset(id);
      const point = (t: number) => ({
        x: a.x + x + (b.x - a.x) * t,
        y: a.y + y + (b.y - a.y) * t,
      });
      for (const [start, end] of segments)
        lines.push({ id, a: point(start), b: point(end) });
    }
    return lines;
  }, [drawing.wires, layers.wires, focus, offset]);
  const wireSelection = useMemo(() => {
    const endpoints = new Map<string, Point>();
    const strokes = [];
    const highlights: { a: Point; b: Point }[] = [];
    if (layers.wires && selection.length) {
      const selected = new Set(selection);
      for (const wire of drawing.wires) {
        if (!selected.has(wire.id)) continue;
        const { x: dx, y: dy } = offset(wire.id);
        const a = { x: wire.a.x + dx, y: wire.a.y + dy };
        const b = { x: wire.b.x + dx, y: wire.b.y + dy };
        highlights.push({ a, b });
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
    return { endpoints, strokes, highlights };
  }, [drawing.wires, layers.wires, selection, offset]);
  const paint = useCallback(
    (batch: DrawingBatch) => {
      const selected = new Set(selection);
      const opacity = (id: string, member: boolean) =>
        member || selected.has(id) ? 1 : contextOpacity;
      if (layers.wires) {
        const ink = batch.color('var(--wire)');
        for (const { id, a, b } of drawing.wires) {
          const { x, y } = offset(id);
          batch.segment(
            { x: a.x + x, y: a.y + y },
            { x: b.x + x, y: b.y + y },
            schematicWireWidth,
            fade(ink, opacity(id, focus?.net !== undefined && focus.wires.has(id))),
            'square',
          );
        }
        if (focus?.color) {
          const color = batch.color(focus.color);
          for (const { a, b } of paths)
            batch.segment(a, b, schematicWireWidth, color, 'square');
        }
        if (wireSelection.highlights.length) {
          const highlight = batch.color(wireHighlight);
          for (const { a, b } of wireSelection.highlights)
            batch.segment(a, b, schematicWireWidth, highlight);
          for (const point of wireSelection.endpoints.values())
            batch.box(point, wireEndpointMarker, wireEndpointMarker, 0.08, highlight);
        }
        for (const { id, x, y } of junctions) {
          const delta = offset(id);
          const point = { x: x + delta.x, y: y + delta.y };
          const marked =
            selected.has(id) || wireSelection.endpoints.has(pointKey(point.x, point.y));
          const member = focus?.markers.has(id);
          const color = member ? focus?.color : undefined;
          const tone = marked ? batch.color(wireHighlight) : color ? batch.color(color) : ink;
          batch.disk(point, schematicJunctionRadius, fade(tone, opacity(id, marked || !!member)));
        }
      }
      if (layers.symbols) {
        const shapes = new Map<SExpr, Map<number, ReturnType<typeof symbolArtwork>>>();
        for (const original of drawing.parts) {
          const delta = offset(original.id);
          const part =
            delta.x || delta.y
              ? { ...original, x: original.x + delta.x, y: original.y + delta.y }
              : original;
          const library = libraries[part.libId];
          let units = shapes.get(library);
          if (!units) shapes.set(library, (units = new Map()));
          const unit = part.unit ?? 1;
          let artwork = units.get(unit);
          if (!artwork) units.set(unit, (artwork = symbolArtwork(library, unit)));
          const member = members.has(part.id);
          const color = focus ? (member ? focus.color : undefined) : colors.get(part.id);
          paintSymbol(batch, part, library, artwork, selected.has(part.id), opacity(part.id, member), color);
        }
      }
    },
    [
      drawing.parts,
      drawing.wires,
      junctions,
      layers.wires,
      layers.symbols,
      libraries,
      offset,
      selection,
      wireSelection,
      paths,
      focus,
      members,
      colors,
      contextOpacity,
    ],
  );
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
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingJunction key={key} {...props} />,
        );
      }),
    [junctions, layers.wires, selection, offset, onPointerDown, wireSelection.endpoints],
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
            tagDimmed: contextOpacity < 1 && !members.has(part.id) && !selection.includes(part.id),
            referenceSelected: selection.includes(fieldId(part.id, 'Reference')),
            valueSelected: selection.includes(fieldId(part.id, 'Value')),
            parameterSelected: selection.includes(fieldId(part.id, 'Sim.Params')),
            references: layers.references,
            values: layers.values,
            fields: layers.fields,
            offset,
            onPointerDown,
          },
          ({ key, tagDimmed, ...props }) => (
            <g key={key} opacity={tagDimmed ? contextOpacity : 1}
              data-export-opacity={tagDimmed ? 1 : undefined}>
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
      members,
      contextOpacity,
      offset,
      onPointerDown,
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
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingLabel key={key} {...props} />,
        );
      }),
    [drawing.labels, layers.labels, selection, offset, onPointerDown],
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
            dx: delta.x,
            dy: delta.y,
            onPointerDown,
          },
          ({ key, ...props }) => <DrawingNoConnect key={key} {...props} />,
        );
      }),
    [drawing.noConnects, layers.noConnects, selection, offset, onPointerDown],
  );
  return (
    <HitPadding.Provider value={hitPadding}>
      <DrawingPlane name="schematic" paint={paint}>
        {/* Transparent outline hits stay below all wire/part hits. Keeping them
            after the non-interactive canvas avoids splitting the GPU surfaces. */}
        {layers.notes && outlineHits && (
          <SchematicOutlineHits
            original={drawing.original}
            hitPadding={hitPadding}
            onPointerDown={onPointerDown}
          />
        )}
        <g opacity={focus ? 1 : contextOpacity} data-export-opacity={1}>{wires}</g>
        {!!paths.length && (
          <g
            data-vector-ink
            data-export-exclude
            aria-hidden="true"
            pointerEvents="none"
            stroke={focus?.color}
            strokeWidth={schematicWireWidth}
            strokeLinecap="square"
          >
            {paths.map(({ id, a, b }, i) => (
              <line
                key={i}
                data-schematic-path={id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
              />
            ))}
          </g>
        )}
        {wireSelection.strokes.length > 0 && (
          <g data-vector-ink data-selection-only aria-hidden="true" pointerEvents="none">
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
      </DrawingPlane>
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
      <g opacity={contextOpacity} data-export-opacity={1}>{noConnects}</g>
    </HitPadding.Provider>
  );
});
