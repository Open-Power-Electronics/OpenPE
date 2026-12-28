import { memo, useId } from 'react';
import type { CopperStep } from '@/lib/pcb/copper-path';
import type { Point } from '@/lib/circuit';
import type { CopperLayer, Footprint, Pad, PCB } from '@/lib/pcb/board';
import { pcbLayerColor, type PCBDisplay } from '@/lib/pcb/display';
import { padDrillSize } from '@/lib/pcb/drill';
import { pcbCopperLayers } from '@/lib/pcb/layer-stack';
import { pcbPadOnLayer } from '@/lib/pcb/padstack';
import { displayPadPolygons, offsetPolygons, polygonPath, type Polygon } from '@/lib/pcb/polygons';
import type { PCBTagPaths } from '@/lib/pcb/tag-paths';
import type { TagConnection } from '../layout/LayoutTagAnalysis';

export const line = (a: Point, b: Point) => `M${a.x} ${a.y}L${b.x} ${b.y}`;
export const tagOpacity = 0.6;
const edgeFraction = 0.13;

/** Both views draw the full land with the trace bases, then tint their interiors
 * together. Keep the rim inside the pad and leave room for a plated slot. */
export function tagPadPaths(f: Footprint, pad: Pad, layer: CopperLayer, color: string) {
  const p = pcbPadOnLayer(pad, layer);
  const polygons = displayPadPolygons(f, p);
  const drill = padDrillSize(p);
  const inset = Math.max(
    0,
    Math.min(
      0.15,
      Math.min(p.size.x, p.size.y) * edgeFraction,
      (p.size.x - drill.x - 2 * Math.abs(p.drillOffset?.x ?? 0)) / 4,
      (p.size.y - drill.y - 2 * Math.abs(p.drillOffset?.y ?? 0)) / 4,
    ),
  );
  return {
    id: p.id,
    color,
    outer: polygonPath(polygons),
    inner: polygonPath(offsetPolygons(polygons, -inset)),
  };
}

export type TagLand = ReturnType<typeof tagPadPaths>;

export function TagLands({ lands, layer }: { lands: TagLand[]; layer?: CopperLayer }) {
  return lands.map(({ id, color, outer, inner }) => (
    <path
      key={id}
      data-tag-pad-base={layer ? id : undefined}
      data-tag-pad={layer ? undefined : id}
      fill={layer ? pcbLayerColor(layer) : color}
      stroke="none"
      fillRule="evenodd"
      d={layer ? outer : inner}
    />
  ));
}

export function tagRoutes(
  board: PCB,
  paths: PCBTagPaths | undefined,
  {
    focus,
    layers,
    hiddenNets,
  }: {
    focus?: TagConnection;
    layers?: PCBDisplay;
    hiddenNets?: ReadonlySet<string>;
  } = {},
) {
  const contacts = new Map<string, string>();
  const terminals = new Map<string, Set<CopperLayer>>();
  function terminal(id: string, layer?: CopperLayer) {
    const used = terminals.get(id) ?? new Set<CopperLayer>();
    if (layer) used.add(layer);
    terminals.set(id, used);
  }
  const viaColors = new Map<string, string>();
  const byLayer = new Map(
    board.layers.map((layer) => [
      layer,
      [] as { key: string; name: string; color?: string; steps: CopperStep[] }[],
    ]),
  );
  const connections =
    paths?.nets.map((n) => {
      const ink = n.color ?? 'currentColor';
      const copper = focus ? n.copper.filter((pair) => pair === focus) : n.copper;
      const grouped = new Map<CopperStep['layer'], CopperStep[]>();
      for (const pair of copper)
        for (const step of pair.steps) {
          if (layers && (!layers[step.layer] || (step.trackId === undefined && !layers.copper)))
            continue;
          const steps = grouped.get(step.layer) ?? [];
          steps.push(step);
          grouped.set(step.layer, steps);
        }
      for (const [layer, steps] of grouped)
        byLayer.get(layer)?.push({ key: n.netId, name: n.name, color: n.color, steps });
      for (const path of copper) {
        terminal(path.startPadId, path.steps[0]?.layer);
        terminal(path.endPadId, path.steps.at(-1)?.layer);
        for (const id of path.throughPads) contacts.set(id, ink);
        for (const { id } of path.vias) viaColors.set(id, ink);
      }
      const wires =
        layers?.airwires !== false && !hiddenNets?.has(n.netId)
          ? n.airwires.filter((pair) => !focus || pair === focus)
          : [];
      for (const pair of [...copper, ...wires]) {
        contacts.set(pair.startPadId, ink);
        contacts.set(pair.endPadId, ink);
      }

      return { net: n, wires };
    }) ?? [];
  return { contacts, terminals, viaColors, byLayer, connections };
}

// Paint each connected island once beneath the paths that use it.
export function TagPlanes({
  nets,
  layer,
}: {
  nets: { color?: string; steps: CopperStep[] }[];
  layer: CopperLayer;
}) {
  const islands = new Map<Polygon, string | undefined>();
  for (const { color, steps } of nets)
    for (const { plane } of steps) if (plane) islands.set(plane, color);
  return Array.from(islands, ([plane, color], i) => (
    <TagPlaneArea key={i} plane={plane} color={color} layer={layer} />
  ));
}

const TagPlaneArea = memo(function TagPlaneArea({
  plane,
  color,
  layer,
}: {
  plane: Polygon;
  color?: string;
  layer: CopperLayer;
}) {
  const id = useId();
  const ink = color ?? 'currentColor';
  const accent = color ? pcbLayerColor(layer) : ink;
  const angle =
    layer === 'F.Cu' ? 40 : layer === 'B.Cu' ? -40 : (pcbCopperLayers.indexOf(layer) * 67) % 180;
  return (
    <g data-tag-pour="" stroke="none">
      <defs>
        <pattern
          id={id}
          patternUnits="userSpaceOnUse"
          width={1.6}
          height={1.6}
          patternTransform={`rotate(${angle})`}
        >
          <rect width={1.6} height={1.6} fill={ink} fillOpacity={color ? 0.36 : 0.065} />
          <path
            d="M0.8 0V1.6"
            stroke={accent}
            strokeWidth={color ? 0.075 : 0.055}
            strokeOpacity={color ? 0.72 : 0.26}
            strokeLinecap="butt"
          />
        </pattern>
      </defs>
      <path
        d={polygonPath([plane])}
        fill={`url(#${id})`}
        fillRule="evenodd"
        stroke={accent}
        strokeWidth={color ? 0.11 : 0.085}
        strokeOpacity={color ? 1 : 0.36}
      />
    </g>
  );
});

/** Keep the layer-colored edges inside the native width of a tagged trace. */
export function TagTraceStrokes({
  steps,
  pass,
}: {
  steps: CopperStep[];
  pass: 'layer' | 'tag' | 'net';
}) {
  const base = pass === 'layer';
  return steps.map((step, i) =>
    step.trackId !== undefined ? (
      <path
        key={i}
        data-tag-copper={base ? step.trackId : undefined}
        data-tag-layer={base ? step.layer : undefined}
        data-tag-track={base ? undefined : step.trackId}
        d={line(step.start, step.end)}
        strokeWidth={pass === 'tag' ? step.width * (1 - 2 * edgeFraction) : step.width}
      />
    ) : null,
  );
}
