import { memo, useId } from 'react';
import type { CopperStep } from '@/lib/pcb-copper-path';
import type { Point } from '@/lib/circuit';
import type { PCB } from '@/lib/pcb';
import type { PCBDisplay } from '@/lib/pcb-display';
import { polygonPath, type Polygon } from '@/lib/pcb-polygons';
import type { PCBTagPaths } from '@/lib/pcb-tag-paths';
import type { TagConnection } from './LayoutTagAnalysis';

export const line = (a: Point, b: Point) => `M${a.x} ${a.y}L${b.x} ${b.y}`;
export const tagOpacity = 0.6;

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
  return { contacts, viaColors, byLayer, connections };
}

// Paint each connected island once beneath the paths that use it.
export function TagPlanes({
  nets,
  back,
}: {
  nets: { color?: string; steps: CopperStep[] }[];
  back: boolean;
}) {
  const islands = new Map<Polygon, string | undefined>();
  for (const { color, steps } of nets)
    for (const { plane } of steps) if (plane) islands.set(plane, color);
  return Array.from(islands, ([plane, color], i) => (
    <TagPlaneArea key={i} plane={plane} color={color} back={back} />
  ));
}

const TagPlaneArea = memo(function TagPlaneArea({
  plane,
  color,
  back,
}: {
  plane: Polygon;
  color?: string;
  back: boolean;
}) {
  const id = useId();
  const ink = color ?? 'currentColor';
  return (
    <g data-tag-pour="" stroke="none">
      <defs>
        <pattern
          id={id}
          patternUnits="userSpaceOnUse"
          width={1.6}
          height={1.6}
          patternTransform={back ? 'rotate(-40)' : 'rotate(40)'}
        >
          <rect width={1.6} height={1.6} fill={ink} fillOpacity={color ? 0.32 : 0.065} />
          <path
            d="M0.8 0V1.6"
            stroke={ink}
            strokeWidth={0.055}
            strokeOpacity={0.26}
            strokeLinecap="butt"
          />
        </pattern>
      </defs>
      <path
        d={polygonPath([plane])}
        fill={`url(#${id})`}
        fillRule="evenodd"
        stroke={ink}
        strokeWidth={0.085}
        strokeOpacity={color ? 0.65 : 0.36}
      />
    </g>
  );
});

/** Area steps are drawn once by TagPlanes, with no centerline in either pass. */
export function TagTraceStrokes({ steps, base = false }: { steps: CopperStep[]; base?: boolean }) {
  return steps.map((step, i) =>
    step.start ? (
      <path
        key={i}
        data-tag-copper={base ? step.trackId : undefined}
        data-tag-layer={base ? step.layer : undefined}
        data-tag-track={base ? undefined : step.trackId}
        d={line(step.start, step.end)}
        strokeWidth={step.trackId === undefined ? 0.4 : step.width}
      />
    ) : null,
  );
}
