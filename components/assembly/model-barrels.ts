import { Vector3, type Matrix4 } from 'three';
import type { Point } from '@/lib/circuit';
import type { Footprint, Pad, PCB } from '@/lib/pcb/board';
import { padDrillPosition } from '@/lib/pcb/layout';
import { circlePolygon, padDrillPolygon } from '@/lib/pcb/polygons';

// The drill defines the open bore. As in the thermal example, 25 µm is
// a display assumption, never a measurement or an edit to the pad stack.
const plating = 0.025;

export function viaTube(via: PCB['vias'][number]) {
  const radius = via.drill / 2;
  return {
    at: via,
    round: via.drill,
    bore: circlePolygon(via, radius),
    shell: circlePolygon(via, radius + plating),
  };
}

export function padTube(f: Footprint, p: Pad) {
  // Increasing slot width and overall length together leaves the centers of
  // both end arcs in place, including rotation, offset and back-side mirroring.
  const plated = {
    ...p,
    drill: p.drill! + 2 * plating,
    drillSlot: p.drillSlot && { ...p.drillSlot, length: p.drillSlot.length + 2 * plating },
  };
  return {
    at: padDrillPosition(f, p),
    round: p.drillSlot ? undefined : p.drill,
    bore: padDrillPolygon(f, p),
    shell: padDrillPolygon(f, plated),
  };
}

type Tube = { at: Point; round?: number; bore: Point[]; shell: Point[] };
// Absorb subtraction noise at half-hundredths so translating the same
// projected lip does not alternate between two path strings.
const hundredth = (v: number) => Math.round(v * 100 + 1e-7) / 100;
const xy = (p: Point) => hundredth(p.x) + ' ' + hundredth(p.y);
const ring = (points: Point[]) => 'M' + points.map(xy).join('L') + 'Z';

// A round or slotted drill is convex. Consecutive outward-facing facets
// form one visible strip. The opposite winding gives the inside of the
// bore. Join facets before painting to avoid seams and per-face DOM nodes.
function strip(a: Vector3[], b: Vector3[], outside: boolean) {
  const n = a.length;
  const faces = (i: number) => {
    const p = a[i],
      q = a[(i + 1) % n],
      r = b[i];
    const cross = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return outside ? cross < 0 : cross > 0;
  };
  let first = 0;
  while (first < n && faces(first)) first++;
  if (first === n) return ring(a) + ring(b);
  const end = first + n;
  while (first < end && !faces(first % n)) first++;
  if (first === end) return '';
  let last = first;
  let d = 'M' + xy(a[first % n]);
  while (last < end && faces(last % n)) d += 'L' + xy(a[++last % n]);
  for (let i = last; i >= first; i--) d += 'L' + xy(b[i % n]);
  return d + 'Z';
}

type TubeShape = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  inside: string;
  wall: string;
  rim: string;
  gradient: string;
};

// Equal round holes on the same pair of planes have identical silhouettes
// in an orthographic frame. Share the SVG contours and shading for that
// frame only. Each hole still owns its depth test.
export function tubeProjector(viewport: Matrix4) {
  const m = viewport.elements;
  const templates =
    m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1
      ? new Map<string, TubeShape>()
      : undefined;
  const project = (p: Point, z: number) => new Vector3(p.x, -p.y, z).applyMatrix4(viewport);
  return (tube: Tube, front: number, back: number) => {
    const a = project(tube.at, front),
      b = project(tube.at, back);
    if (
      ![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite) ||
      Math.abs(a.z) > 1 ||
      Math.abs(b.z) > 1
    )
      return;
    const key = templates && tube.round ? tube.round + ':' + front + ':' + back : undefined;
    const center = a.z <= b.z ? a : b;
    let shape = key ? templates?.get(key) : undefined;
    if (!shape) {
      shape = silhouette(tube, front, back, a, b, center, project);
      if (!shape) return;
      if (key) templates!.set(key, shape);
    }
    return {
      shape,
      dx: center.x,
      dy: center.y,
    };
  };
}

function silhouette(
  tube: Tube,
  front: number,
  back: number,
  a: Vector3,
  b: Vector3,
  center: Vector3,
  screen: (p: Point, z: number) => Vector3,
): TubeShape | undefined {
  // Keep the near rim at the local origin. During a vertical separation
  // only the two strips stretch. The lip and its shading stay unchanged.
  const project = (p: Point, z: number) => screen(p, z).sub(center);
  const length = Math.hypot(a.x - b.x, a.y - b.y);
  const x = length ? (a.y - b.y) / length : 1,
    y = length ? (b.x - a.x) / length : 0;
  const outerA = tube.shell.map((p) => project(p, front)),
    outerB = tube.shell.map((p) => project(p, back));
  // Both rims bound the full convex extrusion, even when the axis crosses
  // the viewport with both drill centers off screen.
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const rim of [outerA, outerB]) {
    for (const p of rim) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  const top = a.z <= b.z;
  const lip = top ? outerA : outerB;
  let lo = Infinity,
    hi = -Infinity;
  for (const p of lip) {
    const u = p.x * x + p.y * y;
    lo = Math.min(lo, u);
    hi = Math.max(hi, u);
  }
  if (!(hi - lo > 0.1) || !Number.isFinite(hi - lo)) return;
  const innerA = tube.bore.map((p) => project(p, front)),
    innerB = tube.bore.map((p) => project(p, back));
  return {
    minX,
    minY,
    maxX,
    maxY,
    inside: strip(innerA, innerB, false),
    wall: strip(outerA, outerB, true),
    rim: ring(lip) + ring(top ? innerA : innerB),
    gradient:
      'matrix(' +
      [x * (hi - lo), y * (hi - lo), -y, x, lo * x, lo * y]
        .map((v) => Math.round(v * 1e6) / 1e6)
        .join(' ') +
      ')',
  };
}
