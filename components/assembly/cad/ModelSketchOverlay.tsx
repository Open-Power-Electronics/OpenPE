'use client';

import { useMemo, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { Camera, Vector2, Vector3 } from 'three';
import type { Point } from '@/lib/circuit';
import { rotateCutPoint } from '@/lib/assembly/cad/cut-layout';
import { modelCadSketchOutlines, modelCadSketchContourOutline } from '@/lib/assembly/cad/sketch';
import type { ModelCadSketch } from './ModelCadSketchPanel';
import { modelCadSketchFrame, projectExtrusion } from './model-cad-sketch-scene';
import type { DepthProjection } from './model-cad-extrusion';
import type { SketchPointer, SketchTargets } from './model-cad-sketch-snaps';
import styles from './ModelSketchOverlay.module.css';

export type SketchOutline = {
  points: readonly Point[];
  targets: SketchTargets;
  row: number;
  dimension: SketchDimension;
  role: 'stock' | 'cut' | 'selected' | 'reference';
};
export type SketchMeasurement = {
  dimension?: SketchDimension;
  points?: readonly Point[];
  editable?: boolean;
  cursor: SketchPointer | null;
  start?: Point;
  end?: Point;
};

export type SketchDimension = {
  position: Point;
  size: Point;
  angle?: number;
  diameter?: boolean;
  horizontalLabel?: string;
  verticalLabel?: string;
  root?: number;
  corner?: { index?: number; kind: 'chamfer' | 'fillet'; distance: number; editable?: boolean };
  driven?: 'width' | 'height';
};
export type DimensionKey = 'width' | 'height' | 'distance';
type EditDimension = (key: DimensionKey) => void;

/** Reuse the tool's quantity field, including its selected unit, draft and IME handling. */
export function focusDimension(root: HTMLElement | null, key: DimensionKey) {
  const field = root?.querySelector<HTMLInputElement>(`input[data-sketch-dimension="${key}"]`);
  if (!field || field.disabled) return;
  field.focus();
  field.select();
}

type Projection = {
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

function unchanged<T extends object>(before: T | null, after: T | null) {
  return (
    before === after ||
    (before && after && (Object.keys(after) as (keyof T)[]).every((k) => before[k] === after[k]))
  );
}

/** Publish CSS pixels only to the drafting overlays. No Workbench updates on pan or zoom. */
export function createSketchProjection() {
  let current: Projection | null = null;
  let depth: DepthProjection | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe(callback: () => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    snapshot: () => current,
    depthSnapshot: () => depth,
    update(camera: Camera, size: Vector2, sketch: ModelCadSketch | null) {
      const nextDepth =
        sketch?.phase === 'extrude' && sketch.extrusion
          ? projectExtrusion(camera, size, sketch, sketch.extrusion)
          : null;
      let next: Projection | null = null;
      if (sketch?.phase === 'sketch' && size.x && size.y && 'isOrthographicCamera' in camera) {
        const { center, u, v } = modelCadSketchFrame(sketch.plane, sketch.origin, sketch.placement);
        const pixel = (p: Vector3) => {
          p.project(camera);
          return { x: ((1 + p.x) * size.x) / 2, y: ((1 - p.y) * size.y) / 2 };
        };
        const a = pixel(u.add(center));
        const b = pixel(v.add(center));
        const { x, y } = pixel(center);
        const frame = {
          x,
          y,
          ux: a.x - x,
          uy: a.y - y,
          vx: b.x - x,
          vy: b.y - y,
          width: size.x,
          height: size.y,
        };
        if (
          Object.values(frame).every(Number.isFinite) &&
          Math.abs(frame.ux * frame.vy - frame.uy * frame.vx) > 1e-8
        )
          next = frame;
      }
      if (unchanged(current, next) && unchanged(depth, nextDepth)) return;
      current = next;
      depth = nextDepth;
      listeners.forEach((callback) => callback());
    },
  };
}

function screen(view: Projection, point: Point) {
  return {
    x: view.x + view.ux * point.x + view.vx * point.y,
    y: view.y + view.uy * point.x + view.vy * point.y,
  };
}

const format = (mm: number) => String(Number(mm.toFixed(3)));
function Dimensions({
  view,
  dimension,
  neighbours,
  edit,
}: {
  view: Projection;
  dimension: SketchDimension;
  neighbours: Point[][];
  edit?: EditDimension;
}) {
  const { size, position, diameter, corner, root } = dimension;
  function action(key: DimensionKey, label: string) {
    if (!edit || key === dimension.driven) return {};
    return {
      role: 'button',
      'aria-label': 'Edit ' + label + ' dimension',
      tabIndex: 0,
      onClick: () => edit(key),
      onKeyDown: (event: KeyboardEvent<SVGTextElement>) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.stopPropagation();
        event.preventDefault();
        if (!event.repeat && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
          edit(key);
      },
    };
  }
  if (!size.x || !size.y || Math.abs(view.uy) + Math.abs(view.vx) > 0.001) return null;
  const { x, y } = screen(view, root ? { ...position, y: position.y + root / 2 } : position);
  const w = Math.abs(view.ux * size.x) / 2,
    h = Math.abs(view.vy * (size.y - (root ?? 0))) / 2;
  const left = x - w,
    right = x + w,
    top = y - h,
    bottom = y + h;
  const angle = (dimension.angle ?? 0) * Math.sign(view.ux * view.vy);
  const extent = Math.hypot(w, h);
  if (x + extent < 0 || x - extent > view.width || y + extent < 0 || y - extent > view.height)
    return null;
  if (diameter) {
    const sign = right + 110 < view.width ? 1 : -1;
    const dy = top < 95 ? 1 : -1;
    const ax = x + (sign * w) / Math.SQRT2,
      ay = y + (dy * h) / Math.SQRT2;
    const tx = ax + sign * 21,
      ty = ay + dy * 21;
    return (
      <g className={styles.dimension}>
        <path d={`M${x - 4} ${y}h8M${x} ${y - 4}v8M${ax} ${ay}L${tx} ${ty}h${sign * 9}`} />
        <text
          {...action('width', 'diameter')}
          x={tx + sign * 14}
          y={ty}
          textAnchor={sign > 0 ? 'start' : 'end'}
        >
          Ø{format(size.x)} mm
        </text>
      </g>
    );
  }
  // Keep the witness lines off adjacent vents and bores. Only edges compete
  // for space, since a dimension can sit inside the larger stock outline.
  function aroundCenter(point: Point, turn: number) {
    const p = rotateCutPoint({ x: point.x - x, y: point.y - y }, turn);
    return { x: x + p.x, y: y + p.y };
  }
  const obstacles = angle
    ? neighbours.map((path) => path.map((p) => aroundCenter(p, -angle)))
    : neighbours;
  function occupied(x1: number, y1: number, x2: number, y2: number) {
    return obstacles.some((path) =>
      path.some((p, i) => {
        const q = path[(i + 1) % path.length];
        return (
          Math.max(p.x, q.x) >= x1 &&
          Math.min(p.x, q.x) <= x2 &&
          Math.max(p.y, q.y) >= y1 &&
          Math.min(p.y, q.y) <= y2
        );
      }),
    );
  }
  // Try both sides before extending past a bank of closely spaced slots.
  // Keep the first on-screen candidate for a completely crowded drawing.
  function baseline(horizontal: boolean) {
    const min = horizontal ? top : left;
    const max = horizontal ? bottom : right;
    const limit = horizontal ? view.height : view.width;
    const mid = horizontal ? x : y;
    const half = horizontal ? w : h;
    const reach = Math.max(half + 4, 38);
    let first: number | undefined;
    for (let gap = 24; gap <= 104; gap += 16) {
      for (const sign of horizontal ? [-1, 1] : [1, -1]) {
        const line = sign < 0 ? min - gap : max + gap;
        const label = line + (half < 40 ? sign * 12 : 0);
        const point = aroundCenter(horizontal ? { x, y: label } : { x: label, y }, angle);
        if (point.x < 12 || point.x > view.width - 12 || point.y < 12 || point.y > view.height - 12)
          continue;
        first ??= line;
        const a = Math.min(line, label) - 11;
        const b = Math.max(line, label) + 11;
        const hit = horizontal
          ? occupied(mid - reach, a, mid + reach, b)
          : occupied(a, mid - reach, b, mid + reach);
        if (!hit) return line;
      }
    }
    return first ?? (min > limit - max ? min - 24 : max + 24);
  }
  const ty = baseline(true);
  const tx = baseline(false);
  const extY = ty < top ? top - 4 : bottom + 4;
  const extX = tx > right ? right + 4 : left - 4;
  const tick = (a: number, b: number) => `M${a - 3} ${b + 3}l6 -6`;
  function cornerLeader() {
    if (corner?.index === undefined && !root) return null;
    const r = corner?.distance ?? root!;
    const bevel = corner?.kind === 'chamfer';
    const sx = corner && (corner.index === 1 || corner.index === 2) ? 1 : -1;
    const sy = (corner?.index ?? 0) >= 2 ? 1 : -1;
    const dx = Math.sign(view.ux) * sx,
      dy = Math.sign(view.vy) * sy;
    const inset = r * (bevel ? 0.5 : 1 - 1 / Math.SQRT2);
    const anchorX = x + dx * (w - inset * Math.abs(view.ux));
    const anchorY = y + dy * (h + (root ?? 0) * Math.abs(view.vy) - inset * Math.abs(view.vy));
    const leaderX = anchorX + dx * 18,
      leaderY = anchorY + dy * 18;
    const labelX = leaderX + dx * 12;
    const reverse = flip(angle);
    return (
      <>
        <path d={`M${anchorX} ${anchorY}L${leaderX} ${leaderY}h${dx * 8}`} />
        <text
          {...(corner?.editable ? action('distance', bevel ? 'chamfer' : 'radius') : {})}
          x={labelX}
          y={leaderY}
          transform={reverse ? `rotate(180 ${labelX} ${leaderY})` : undefined}
          textAnchor={dx > 0 !== reverse ? 'start' : 'end'}
        >
          {bevel ? 'C' : 'R'}
          {format(r)}
        </text>
      </>
    );
  }
  const labelY = ty + (w < 40 ? (ty < top ? -12 : 12) : 0);
  const flip = (degrees: number) => Math.cos((degrees * Math.PI) / 180) < -1e-10;
  return (
    <g className={styles.dimension} transform={angle ? `rotate(${angle} ${x} ${y})` : undefined}>
      <path
        d={`M${left} ${extY}V${ty}H${right}V${extY}${tick(left, ty)}${tick(right, ty)}M${extX} ${top}H${tx}V${bottom}H${extX}${tick(tx, top)}${tick(tx, bottom)}`}
      />
      {cornerLeader()}
      <text
        {...action('width', 'horizontal')}
        x={x}
        y={labelY}
        transform={flip(angle) ? `rotate(180 ${x} ${labelY})` : undefined}
        textAnchor="middle"
      >
        {format(size.x)} mm
      </text>
      <text
        {...action('height', 'vertical')}
        transform={`translate(${tx + (h < 40 ? (tx > right ? 12 : -12) : 0)} ${y}) rotate(${flip(angle - 90) ? 90 : -90})`}
        textAnchor="middle"
      >
        {format(size.y - (root ?? 0))} mm
      </text>
    </g>
  );
}

export default function ModelSketchOverlay({
  projection,
  sketch,
  measurement,
  onEditDimension,
}: {
  projection: ReturnType<typeof createSketchProjection>;
  sketch: ModelCadSketch;
  measurement: SketchMeasurement | null;
  onEditDimension?: EditDimension;
}) {
  const view = useSyncExternalStore(projection.subscribe, projection.snapshot, () => null);
  const contours = useMemo(() => modelCadSketchOutlines(sketch.contours), [sketch.contours]);
  // The result paths can merge or disappear after a Boolean operation.
  // Highlight the original input by index, never a path from the result.
  const selecting = sketch.selectedContour !== undefined && !measurement;
  const inputs = useMemo(
    () =>
      selecting ? sketch.contours.map((contour) => modelCadSketchContourOutline(contour)) : [],
    [selecting, sketch.contours],
  );
  const selected =
    sketch.selectedContour === undefined ? undefined : inputs[sketch.selectedContour];
  const inspected = useMemo(() => {
    const row = sketch.inspectedProfile;
    if (row === undefined) return [];
    if (sketch.outlines) return sketch.outlines.filter((o) => o.row === row).map((o) => o.points);
    if (inputs[row]) return [inputs[row]];
    const contour = sketch.contours[row];
    return contour ? [modelCadSketchContourOutline(contour)] : [];
  }, [sketch.inspectedProfile, sketch.outlines, sketch.contours, inputs]);
  const dimension = measurement?.dimension;
  const neighbours = useMemo(() => {
    if (!view || !dimension || dimension.diameter) return [];
    const paths = sketch.outlines
      ? sketch.outlines.filter((o) => o.dimension !== dimension).map((o) => o.points)
      : contours;
    return paths.map((points) => points.map((p) => screen(view, p)));
  }, [view, dimension, sketch.outlines, contours]);
  if (!view) return null;
  const a = measurement?.start && screen(view, measurement.start);
  const b = measurement?.end && screen(view, measurement.end);
  const cursor = measurement ? measurement.cursor : sketch.cursor;
  const transform = `matrix(${view.ux} ${view.uy} ${view.vx} ${view.vy} ${view.x} ${view.y})`;
  const pointer = cursor && screen(view, cursor);
  const last =
    !measurement && sketch.shape === 'polygon' && !sketch.closed ? sketch.points.at(-1) : undefined;
  const anchor = last && screen(view, last);
  const path = (points: readonly Point[]) => points.map(({ x, y }) => x + ',' + y).join(' ');
  return (
    <svg className={styles.overlay} aria-label="Sketch dimensions and references" role="group">
      <g transform={transform}>
        {sketch.outlines?.map(({ points, role }, i) => (
          <polygon key={i} points={path(points)} data-outline={role} />
        ))}
        {inputs.map((points, i) =>
          i === sketch.selectedContour ? null : (
            <polygon key={i} points={path(points)} data-outline="reference" />
          ),
        )}
        {contours.map((points, i) => (
          <polygon
            key={i}
            points={path(points)}
            data-outline="profile"
            data-muted={selected ? true : undefined}
          />
        ))}
        {selected && <polygon points={path(selected)} data-outline="selected" />}
        {!measurement &&
          inspected.map((points, i) => (
            <polygon key={i} points={path(points)} data-outline="inspected" />
          ))}
        {measurement?.points && (
          <polygon points={path(measurement.points)} data-outline="measured" />
        )}
      </g>
      {anchor && pointer && (
        <line
          data-sketch-segment="live"
          x1={anchor.x}
          y1={anchor.y}
          x2={pointer.x}
          y2={pointer.y}
          stroke="var(--profile-accent)"
          strokeWidth={1.75}
        />
      )}
      {pointer && (
        <path
          className={styles.cursor}
          d={`M0 ${pointer.y}H${view.width}M${pointer.x} 0V${view.height}`}
        />
      )}
      {dimension && (
        <Dimensions
          view={view}
          dimension={dimension}
          neighbours={neighbours}
          edit={measurement?.editable ? onEditDimension : undefined}
        />
      )}
      {a && (
        <g className={styles.dimension} data-measurement="distance">
          {b && measurement?.end && measurement.start && (
            <>
              <path d={`M${a.x} ${a.y}H${b.x}V${b.y}`} strokeDasharray="4 4" />
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="var(--profile-accent)"
                strokeWidth={2}
              />
              <circle
                cx={b.x}
                cy={b.y}
                r={4}
                fill="var(--profile-accent)"
                stroke="var(--canvas)"
                strokeWidth={1.5}
              />
              <text
                x={Math.max(46, Math.min(view.width - 46, (a.x + b.x) / 2))}
                y={(a.y + b.y) / 2 + (a.y + b.y < 48 ? 14 : -14)}
                textAnchor="middle"
              >
                {format(
                  Math.hypot(
                    measurement.end.x - measurement.start.x,
                    measurement.end.y - measurement.start.y,
                  ),
                )}{' '}
                mm
              </text>
            </>
          )}
          <circle
            cx={a.x}
            cy={a.y}
            r={4}
            fill="var(--profile-accent)"
            stroke="var(--canvas)"
            strokeWidth={1.5}
          />
        </g>
      )}
      {pointer && cursor?.snapLabel && (
        <g className={styles.dimension}>
          <circle
            cx={pointer.x}
            cy={pointer.y}
            r={8}
            stroke="var(--profile-accent)"
            strokeWidth={2}
          />
          <text
            x={Math.max(50, Math.min(view.width - 50, pointer.x))}
            y={pointer.y + (pointer.y > view.height - 36 ? -22 : 22)}
            textAnchor="middle"
          >
            {cursor.snapLabel}
          </text>
        </g>
      )}
    </svg>
  );
}
