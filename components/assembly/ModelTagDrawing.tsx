import { memo, useId, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { Box3, Matrix4, Vector3, type Camera, type Group, type Object3D } from 'three';
import type { CopperLayer, PCB } from '@/lib/pcb/board';
import type { Part } from '@/lib/circuit';
import type { PCBNetFocus, PCBTagPaths } from '@/lib/pcb/tag-paths';
import type { ModelHighlight } from './model-selection';
import { modelBoardDisplayColors } from './model-board-display';
import { pcbLayerColor, pcbPadBodyLayers } from '@/lib/pcb/display';
import { pcbViaCopperLayers } from '@/lib/pcb/native-via';
import { pcbPadOnLayer, pcbViaDiameter } from '@/lib/pcb/padstack';
import { displayPadPolygons, padDrillPolygon, polygonPath } from '@/lib/pcb/polygons';
import { padDrillPosition, padPosition, pcbBounds } from '@/lib/pcb/layout';
import { TagLands, TagPlanes, TagTraceStrokes, tagPadPaths, tagRoutes } from '../tags/TagRoutes';
import { padTube, tubeProjector, viaTube } from './model-barrels';
import { modelVisibleBounds } from './model-visible-bounds';

export type TagScene = {
  view: Camera;
  size: Readonly<{ x: number; y: number }>;
  moving: boolean;
  copper: Group;
  components: Group;
  componentOffsets: ReadonlyMap<string, Readonly<Vector3>>;
};
export type TagProjection = {
  scene?: TagScene;
  redraw?: () => void;
  highlightBounds?: () => Box3;
};

// Map PCB millimetres onto the displayed copper plane. Keep homogeneous w
// for perspective. Flatten only clip-space depth, so the inspection overlay
// can show buried connections through the substrate and model bodies.
function planeTransform(viewport: Matrix4, z: number) {
  const m = viewport
    .clone()
    .multiply(new Matrix4().makeTranslation(0, 0, z))
    .scale(new Vector3(1, -1, 1));
  const e = m.elements;
  e[2] = e[6] = e[14] = e[8] = e[9] = e[11] = 0;
  e[10] = 1;
  return 'matrix3d(' + e.join(',') + ')';
}

export default memo(function ModelTagDrawing({
  board,
  parts,
  paths,
  whole,
  hiddenNets,
  members,
  projection,
  copperVisible,
  modelsVisible,
  exploded,
}: {
  board: PCB;
  parts?: Part[];
  paths?: PCBTagPaths;
  whole?: PCBNetFocus;
  hiddenNets: ReadonlySet<string>;
  members: ModelHighlight;
  projection: RefObject<TagProjection>;
  copperVisible: boolean;
  modelsVisible: boolean;
  exploded: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const clip = useId();
  const layers = board.layers;
  const { byLayer, pads, vias, viaColors, barrels, holesById, gaps, terminals, padLayers } =
    useMemo(() => {
      const { contacts, terminals, viaColors, byLayer, connections } = tagRoutes(board, paths, {
        hiddenNets,
      });
      const pads = board.footprints.flatMap((f) =>
        f.pads.flatMap((p) => {
          const color = whole && p.netId === whole.netId ? 'currentColor' : contacts.get(p.id);
          return color ? [{ f, p, color, layers: pcbPadBodyLayers(board, f, p) }] : [];
        }),
      );
      const vias = board.vias.filter((v) => viaColors.has(v.id));
      const padLayers = new Map(
        pads.map(({ f, p, layers }) => [
          p.id,
          layers.find((l) => l === (f.side === 'front' ? 'F.Cu' : 'B.Cu')) ?? layers[0],
        ]),
      );
      const gaps = connections.flatMap(({ net, wires }) =>
        wires.map((w) => ({
          ...w,
          color: net.color ?? 'var(--pcb-selected)',
          from: padLayers.get(w.startPadId),
          to: padLayers.get(w.endPadId),
        })),
      );
      // Build each contour once per highlight, including the aperture shared
      // by the lands on every layer. Never extrude an unplated drill.
      const barrels = [
        ...vias.map((v) => {
          const span = pcbViaCopperLayers(layers, v);
          return {
            id: v.id,
            tube: viaTube(v),
            from: span[0],
            to: span.at(-1),
            color: viaColors.get(v.id),
          };
        }),
        ...pads.flatMap(({ f, p, color, layers: span }) => {
          if (p.type !== 'thru_hole' || !p.drill || span.length < 2) return [];
          return [{ id: p.id, tube: padTube(f, p), from: span[0], to: span.at(-1), color }];
        }),
      ];
      const holesById = new Map(barrels.map(({ id, tube }) => [id, tube.bore]));
      return {
        byLayer,
        pads,
        vias,
        viaColors,
        barrels,
        holesById,
        gaps,
        terminals,
        padLayers,
      };
    }, [board, paths, whole, hiddenNets]);
  const pins =
    exploded && modelsVisible
      ? pads.flatMap(({ f, p, color }) => {
          const layer = padLayers.get(p.id);
          if (!layer || !terminals.has(p.id)) return [];
          return [
            {
              padId: p.id,
              footprintId: f.id,
              layer,
              color,
              surface: ((f.side === 'front' ? 1 : -1) * board.thickness) / 2,
              at: p.drill ? padDrillPosition(f, p) : padPosition(f, p),
            },
          ];
        })
      : [];
  const bounds = useMemo(() => pcbBounds(board), [board]);
  const frame = `M${bounds.minX} ${bounds.minY}H${bounds.maxX}V${bounds.maxY}H${bounds.minX}Z`;
  const refs: { id: string; reference: string }[] = [];
  if (modelsVisible && members.size <= 32) {
    const names = new Map(parts?.map((p) => [p.id, p.ref]));
    for (const f of board.footprints) {
      if (!members.has(f.id)) continue;
      const reference = names.get(f.symbolId ?? '') ?? f.reference;
      if (reference) refs.push({ id: f.id, reference });
    }
  }

  useLayoutEffect(() => {
    const target = projection.current;
    const container = root.current!;
    const planes = container.querySelectorAll<SVGSVGElement>('[data-tag-route-layer]');
    const wires = container.querySelectorAll<SVGLineElement>('[data-tag-airwire]');
    const tubes = Array.from(
      container.querySelectorAll<SVGGElement>('[data-tag-barrel]'),
      (group) => ({
        group,
        gradients: group.querySelectorAll('linearGradient'),
        inside: group.querySelector('[data-bore]')!,
        wall: group.querySelector('[data-wall]')!,
        rim: group.querySelector('[data-rim]')!,
      }),
    );
    const labels = container.querySelectorAll<SVGTextElement>('[data-tag-ref]');
    const guides = Array.from(
      container.querySelectorAll<SVGGElement>('[data-tag-pin]'),
      (group) => ({
        group,
        path: group.querySelector('path')!,
        dot: group.querySelector('circle')!,
      }),
    );
    let previousView: Matrix4 | undefined;
    let moving: boolean | undefined;
    let previousHeights = new Map<string, number>();
    let previousTop: boolean | undefined;
    // Viewport renders also happen for hover, selection and late STEP loads.
    // Inspect only highlighted roots. Orbiting never changes their world bounds.
    const instances = new Map<Object3D, Matrix4>();
    const visible = new Set<string>();
    const bodies = new Map<string, Box3>();
    function updateInstances(components: Group) {
      if (!labels.length && !guides.length) return false;
      const relevant = components.visible
        ? components.children.filter(
            (child) => child.visible && members.has(child.userData.footprintId),
          )
        : [];
      if (
        relevant.length === instances.size &&
        relevant.every((child) => instances.get(child)?.equals(child.matrixWorld))
      )
        return false;
      instances.clear();
      visible.clear();
      bodies.clear();
      for (const child of relevant) {
        const id = child.userData.footprintId;
        instances.set(child, child.matrixWorld.clone());
        visible.add(id);
        if (labels.length) {
          const box = bodies.get(id) ?? new Box3();
          bodies.set(id, box.expandByObject(child));
        }
      }
      return true;
    }
    const redraw = () => {
      if (!target.scene) return;
      const { view, size, copper, components, componentOffsets } = target.scene;
      if (moving !== target.scene.moving) {
        moving = target.scene.moving;
        planes.forEach((plane) => {
          plane.style.willChange = moving ? 'transform' : '';
        });
      }
      // Reuse the rasterizer's CSS viewport instead of forcing synchronous
      // layout after a camera, resolution or sidebar change.
      const w = size.x / 2,
        h = size.y / 2;
      if (!w || !h) return;
      const camera = new Matrix4().multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse);
      const viewport = new Matrix4()
        .set(w, 0, 0, w, 0, -h, 0, h, 0, 0, 1, 0, 0, 0, 0, 1)
        .multiply(camera);
      // The scene owns depth and explosion, including internal copper.
      const heights = new Map<string, number>();
      for (const mesh of copper.children) {
        const layer = mesh.userData.modelExplosionLayer;
        if (mesh.visible && !heights.has(layer)) heights.set(layer, mesh.position.z);
      }
      const top = view.matrixWorld.elements[10] >= 0;
      const moved = updateInstances(components);
      if (
        !moved &&
        previousView?.equals(viewport) &&
        top === previousTop &&
        layers.every((layer) => heights.get(layer) === previousHeights.get(layer))
      )
        return;
      previousView = viewport;
      previousHeights = heights;
      previousTop = top;
      planes.forEach((plane) => {
        const layer = plane.dataset.tagRouteLayer as CopperLayer;
        const z = heights.get(layer);
        plane.style.display = z === undefined ? 'none' : '';
        if (z === undefined) return;
        plane.style.transform = planeTransform(viewport, z);
        const rank = layers.indexOf(layer);
        plane.style.zIndex = String(top ? layers.length - rank : rank + 1);
      });
      const projectTube = tubeProjector(viewport);
      tubes.forEach(({ group, gradients, inside, wall, rim }, i) => {
        const { from, to, tube } = barrels[i];
        const a = heights.get(from),
          b = to && heights.get(to);
        const projected = a === undefined || b === undefined ? undefined : projectTube(tube, a, b);
        if (!projected) {
          group.style.display = 'none';
          return;
        }
        const { shape, dx, dy } = projected;
        if (
          shape.maxX + dx < -1 ||
          shape.minX + dx > size.x + 1 ||
          shape.maxY + dy < -1 ||
          shape.minY + dy > size.y + 1
        ) {
          group.style.display = 'none';
          return;
        }
        group.style.display = '';
        group.setAttribute('transform', 'translate(' + dx + ' ' + dy + ')');
        if (gradients[0].getAttribute('gradientTransform') !== shape.gradient)
          gradients.forEach((gradient) =>
            gradient.setAttribute('gradientTransform', shape.gradient),
          );
        inside.setAttribute('d', shape.inside);
        wall.setAttribute('d', shape.wall);
        if (rim.getAttribute('d') !== shape.rim) rim.setAttribute('d', shape.rim);
      });
      wires.forEach((wire, i) => {
        const gap = gaps[i];
        const a = heights.get(gap.from!);
        const b = heights.get(gap.to!);
        if (a === undefined || b === undefined) {
          wire.style.display = 'none';
          return;
        }
        const start = new Vector3(gap.start.x, -gap.start.y, a).applyMatrix4(viewport);
        const end = new Vector3(gap.end.x, -gap.end.y, b).applyMatrix4(viewport);
        wire.style.display = Math.abs(start.z) > 1 || Math.abs(end.z) > 1 ? 'none' : '';
        wire.setAttribute('x1', String(start.x));
        wire.setAttribute('y1', String(start.y));
        wire.setAttribute('x2', String(end.x));
        wire.setAttribute('y2', String(end.y));
      });
      if (guides.length) {
        guides.forEach(({ group: guide, path, dot }, i) => {
          const { footprintId, at, layer, surface } = pins[i];
          const delta = componentOffsets.get(footprintId);
          const z = heights.get(layer);
          if (!delta || !visible.has(footprintId) || z === undefined) {
            guide.style.display = 'none';
            return;
          }
          const land = new Vector3(at.x, -at.y, z).applyMatrix4(viewport);
          const body = new Vector3(at.x + delta.x, -at.y + delta.y, surface + delta.z).applyMatrix4(
            viewport,
          );
          if (Math.abs(land.z) > 1 || Math.abs(body.z) > 1) {
            guide.style.display = 'none';
            return;
          }
          if (
            Math.max(land.x, body.x) < -5 ||
            Math.min(land.x, body.x) > size.x + 5 ||
            Math.max(land.y, body.y) < -5 ||
            Math.min(land.y, body.y) > size.y + 5 ||
            Math.hypot(body.x - land.x, body.y - land.y) < 1
          ) {
            guide.style.display = 'none';
            return;
          }
          guide.style.display = '';
          path.setAttribute('d', 'M' + land.x + ' ' + land.y + 'L' + body.x + ' ' + body.y);
          dot.setAttribute('cx', String(body.x));
          dot.setAttribute('cy', String(body.y));
        });
      }
      if (!labels.length) return;
      const placed: { x: number; y: number; r: number }[] = [];
      labels.forEach((label) => {
        const box = bodies.get(label.dataset.tagRef!);
        if (!box || box.isEmpty()) {
          label.style.display = 'none';
          return;
        }
        const at = box.getCenter(new Vector3());
        at.z = top ? box.max.z : box.min.z;
        const { x, y, z } = at.applyMatrix4(viewport);
        const r = (label.textContent?.length ?? 0) * 4.5;
        if (
          Math.abs(z) > 1 ||
          x < r ||
          x > 2 * w - r ||
          y < 9 ||
          y > 2 * h - 9 ||
          placed.some((p) => Math.abs(p.x - x) < r + p.r + 4 && Math.abs(p.y - y) < 17)
        ) {
          label.style.display = 'none';
          return;
        }
        placed.push({ x, y, r });
        label.style.display = '';
        label.setAttribute('x', String(x));
        label.setAttribute('y', String(y));
      });
    };
    target.redraw = redraw;
    // Measure the unprojected copper on demand. The projected overlay clips offscreen
    // labels and barrels, so its screen rectangle cannot describe the whole route.
    target.highlightBounds = () => {
      const bounds = new Box3();
      if (!target.scene) return bounds;
      const { components } = target.scene;
      if (components.visible) {
        for (const child of components.children)
          if (child.visible && members.has(child.userData.footprintId))
            bounds.union(modelVisibleBounds(child));
      }
      if (!copperVisible) return bounds;
      for (const plane of planes) {
        const z = previousHeights.get(plane.dataset.tagRouteLayer!);
        if (z === undefined) continue;
        const box = plane.querySelector<SVGGElement>(':scope > g')?.getBBox();
        if (!box || (!box.width && !box.height)) continue;
        bounds.expandByPoint(new Vector3(box.x, -box.y, z));
        bounds.expandByPoint(new Vector3(box.x + box.width, -box.y - box.height, z));
      }
      for (const gap of gaps) {
        const a = previousHeights.get(gap.from!);
        const b = previousHeights.get(gap.to!);
        if (a === undefined || b === undefined) continue;
        bounds.expandByPoint(new Vector3(gap.start.x, -gap.start.y, a));
        bounds.expandByPoint(new Vector3(gap.end.x, -gap.end.y, b));
      }
      return bounds;
    };
    redraw();
    return () => {
      delete target.redraw;
      delete target.highlightBounds;
    };
  });
  return (
    <div
      ref={root}
      className="model-tag-drawing"
      style={{ color: '#' + modelBoardDisplayColors.copper.toString(16).padStart(6, '0') }}
      data-pcb-palette=""
      data-export-exclude
      aria-hidden
    >
      {copperVisible &&
        layers.map((layer, index) => {
          const nets = byLayer.get(layer)!;
          const lands = pads.filter((p) => p.layers.includes(layer));
          const rings = vias.filter(
            (v) => pcbViaCopperLayers(layers, v).includes(layer) && pcbViaDiameter(v, layer) > 0,
          );
          if (!nets.length && !lands.length && !rings.length) return null;
          const tagged = whole
            ? []
            : lands.map(({ f, p, color }) => tagPadPaths(f, p, layer, color));
          const holes = [
            ...lands
              .filter(({ p }) => p.drill)
              .map(({ f, p }) => holesById.get(p.id) ?? padDrillPolygon(f, p)),
            ...rings.map((v) => holesById.get(v.id)!),
          ];
          const id = clip + '-' + index;
          return (
            <svg
              key={layer}
              data-tag-route-layer={layer}
              width="1"
              height="1"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {holes.length > 0 && (
                <defs>
                  <clipPath id={id}>
                    <path
                      clipRule="evenodd"
                      d={frame + polygonPath(holes.map((outer) => ({ outer, holes: [] })))}
                    />
                  </clipPath>
                </defs>
              )}
              <g clipPath={holes.length ? 'url(#' + id + ')' : undefined}>
                <TagPlanes nets={nets} layer={layer} />
                {/* Fade each copper layer once, including the trace ends inside lands. */}
                <g data-tag-overlay="">
                  {!whole && (
                    <g stroke={pcbLayerColor(layer)}>
                      <TagLands lands={tagged} layer={layer} />
                      {nets.map(({ key, steps }) => (
                        <TagTraceStrokes key={key} steps={steps} pass="layer" />
                      ))}
                    </g>
                  )}
                  {nets.map(({ key, name, color, steps }) => (
                    <g
                      key={key}
                      data-tag-connection={name}
                      data-tag-color={color}
                      stroke={color ?? 'currentColor'}
                    >
                      <TagTraceStrokes steps={steps} pass={color ? 'tag' : 'net'} />
                    </g>
                  ))}
                  <TagLands lands={tagged} />
                  {whole &&
                    lands.map(({ f, p, color }) => (
                      <path
                        key={p.id}
                        data-tag-pad={p.id}
                        fill={color}
                        fillRule="evenodd"
                        d={polygonPath(displayPadPolygons(f, pcbPadOnLayer(p, layer)))}
                      />
                    ))}
                  {rings.map((v) => (
                    <circle
                      key={v.id}
                      data-tag-via={v.id}
                      cx={v.x}
                      cy={v.y}
                      r={pcbViaDiameter(v, layer) / 2}
                      fill={viaColors.get(v.id)}
                    />
                  ))}
                </g>
              </g>
            </svg>
          );
        })}
      {copperVisible && barrels.length > 0 && (
        <svg width="100%" height="100%" fillRule="evenodd" style={{ zIndex: layers.length - 1 }}>
          {barrels.map(({ id, color }, i) => {
            const gradient = clip + '-wall-' + i;
            return (
              // Composite the bore, wall and rim once, so their overlap stays translucent.
              <g key={id} data-tag-barrel={id} color={color}>
                <defs>
                  <linearGradient
                    id={gradient + '-inside'}
                    gradientUnits="userSpaceOnUse"
                    x1={0}
                    x2={1}
                    y1={0}
                    y2={0}
                  >
                    <stop stopColor="color-mix(in srgb, currentColor 32%, black)" />
                    <stop offset="0.35" stopColor="color-mix(in srgb, currentColor 16%, black)" />
                    <stop offset="0.82" stopColor="color-mix(in srgb, currentColor 63%, black)" />
                    <stop offset="1" stopColor="color-mix(in srgb, currentColor 32%, black)" />
                  </linearGradient>
                  <linearGradient
                    id={gradient}
                    gradientUnits="userSpaceOnUse"
                    x1={0}
                    x2={1}
                    y1={0}
                    y2={0}
                  >
                    <stop stopColor="color-mix(in srgb, currentColor 50%, black)" />
                    <stop offset="0.22" stopColor="currentColor" />
                    <stop offset="0.38" stopColor="color-mix(in srgb, currentColor 48%, white)" />
                    <stop offset="0.59" stopColor="currentColor" />
                    <stop offset="0.92" stopColor="color-mix(in srgb, currentColor 44%, black)" />
                    <stop offset="1" stopColor="currentColor" />
                  </linearGradient>
                </defs>
                <path data-bore="" fill={'url(#' + gradient + '-inside)'} />
                <path data-wall="" fill={'url(#' + gradient + ')'} />
                <path data-rim="" fill="color-mix(in srgb, currentColor 75%, white)" />
              </g>
            );
          })}
        </svg>
      )}
      <svg width="100%" height="100%" style={{ zIndex: layers.length + 2 }}>
        {copperVisible &&
          pins.map(({ padId, color }) => (
            <g key={padId} data-tag-pin={padId} fill={color}>
              <path stroke={color} strokeWidth={3.5} opacity={0.85} strokeLinecap="round" />
              <circle r={3.5} stroke="var(--pcb-hole)" strokeWidth={1} />
            </g>
          ))}
        {copperVisible &&
          gaps.map((gap, i) => (
            <line
              key={i}
              data-tag-airwire=""
              stroke={gap.color}
              strokeWidth={2.5}
              strokeDasharray="7 5"
            />
          ))}
        {refs.map((f) => (
          <text
            key={f.id}
            data-tag-ref={f.id}
            textAnchor="middle"
            dominantBaseline="central"
            fill="white"
            stroke="var(--pcb-hole)"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {f.reference}
          </text>
        ))}
      </svg>
    </div>
  );
});
