import * as THREE from 'three';
import type { Point } from '../../lib/circuit';
import type { Polygon } from '../../lib/pcb/polygons';
import { displayTriangleIndices } from '../drawing/triangulation';

export type BoardMesh = {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index?: Uint16Array | Uint32Array;
  groups: THREE.BufferGeometry['groups'];
};

export function restoreBoardMesh(mesh: BoardMesh) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
  if (mesh.index) geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  geometry.groups = mesh.groups;
  return geometry;
}

// Only straight, clipped board contours enter these paths. Three evaluates
// the first endpoint at t = 0 and takes the remaining points verbatim.
function path(points: readonly Point[]) {
  const vertex = (i: number) => new THREE.Vector2(points[i].x, -points[i].y);
  const ring: THREE.Vector2[] = [];
  if (points.length < 2) return ring;
  ring.push(new THREE.LineCurve(vertex(0), vertex(1)).getPoint(0));
  for (let i = 1; i < points.length; i++) {
    const next = vertex(i);
    if (!next.equals(ring[ring.length - 1])) ring.push(next);
  }
  return ring;
}

// ExtrudeGeometry coalesces adjacent points at a relative tolerance, including
// the edge back to the first point. Plane meshes only drop a repeated endpoint.
function coalesce(ring: THREE.Vector2[]) {
  const near = (a: THREE.Vector2, b: THREE.Vector2) => {
    const scale = Math.max(Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y));
    return a.distanceToSquared(b) <= 1e-10 * 1e-10 * scale * scale;
  };
  if (!ring.length) return;
  let kept = 1;
  for (let i = 1; i < ring.length; i++) if (!near(ring[kept - 1], ring[i])) ring[kept++] = ring[i];
  ring.length = kept;
  if (near(ring[kept - 1], ring[0])) ring.shift();
}

function face(polygon: Polygon, substrate: boolean) {
  const outer = path(polygon.outer);
  const holes = polygon.holes.map(path);
  const reverse = !THREE.ShapeUtils.isClockWise(outer);
  if (reverse) outer.reverse();
  if (reverse || !substrate)
    for (const hole of holes) if (THREE.ShapeUtils.isClockWise(hole)) hole.reverse();
  const xy: number[] = [];
  const offsets: number[] = [];
  for (const ring of [outer, ...holes]) {
    if (substrate) coalesce(ring);
    if (ring.length > 2 && ring[0].equals(ring[ring.length - 1])) ring.pop();
    if (ring !== outer) offsets.push(xy.length / 2);
    for (const p of ring) xy.push(p.x, p.y);
  }
  const indices = displayTriangleIndices(xy, offsets);
  return { xy, offsets, indices };
}

// Pack all rings once. Repeatedly concatenating an outer contour with the
// holes of a large via field copies the preceding vertices for every hole.
export function planeMesh(polygons: Polygon[]): BoardMesh {
  const faces = polygons.map((p) => face(p, false));
  const vertices = faces.reduce((n, f) => n + f.xy.length / 2, 0);
  const length = faces.reduce((n, f) => n + f.indices.length, 0);
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const groups: BoardMesh['groups'] = [];
  // Index 65535 is reserved for primitive restart.
  let base = 0;
  let wide = false;
  if (vertices > 65535)
    for (const { xy, indices } of faces) {
      if (base + xy.length / 2 > 65535 && indices.some((i) => base + i >= 65535)) {
        wide = true;
        break;
      }
      base += xy.length / 2;
    }
  const index = wide ? new Uint32Array(length) : new Uint16Array(length);
  let at = 0;
  base = 0;
  for (const [materialIndex, { xy, indices }] of faces.entries()) {
    groups.push({ start: at, count: indices.length, materialIndex });
    for (const i of indices) index[at++] = base + i;
    uv.set(xy, base * 2);
    for (let i = 0; i < xy.length; i += 2) {
      position[3 * base] = xy[i];
      position[3 * base + 1] = xy[i + 1];
      normal[3 * base + 2] = 1;
      base++;
    }
  }
  return { position, normal, uv, index, groups };
}

// Flat, unbevelled laminate only. Match Three's cap order, wall winding,
// projection axis and world UVs. Picking depends on the unindexed draw groups.
export function laminateMesh(polygons: Polygon[], depth: number): BoardMesh {
  const faces = polygons.map((p) => face(p, true));
  const vertices = faces.reduce((n, f) => n + 2 * f.indices.length + 3 * f.xy.length, 0);
  const position = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const groups: BoardMesh['groups'] = [];
  let at = 0;
  for (const { xy, offsets, indices } of faces) {
    const vertex = (i: number, z: number, wall?: number) => {
      const x = xy[2 * i],
        y = xy[2 * i + 1];
      position[3 * at] = x;
      position[3 * at + 1] = y;
      position[3 * at + 2] = z;
      uv[2 * at] = wall === undefined ? x : xy[2 * i + wall];
      uv[2 * at + 1] = wall === undefined ? y : 1 - z;
      at++;
    };
    groups.push({ start: at, count: 2 * indices.length, materialIndex: 0 });
    for (let i = 0; i < indices.length; i += 3) {
      vertex(indices[i + 2], 0);
      vertex(indices[i + 1], 0);
      vertex(indices[i], 0);
    }
    for (const i of indices) vertex(i, depth);
    groups.push({ start: at, count: 3 * xy.length, materialIndex: 1 });
    let start = 0;
    for (const end of [...offsets, xy.length / 2]) {
      for (let a = end - 1; a >= start; a--) {
        const b = a === start ? end - 1 : a - 1;
        const axis =
          Math.abs(xy[2 * a] - xy[2 * b]) > Math.abs(xy[2 * a + 1] - xy[2 * b + 1]) ? 0 : 1;
        vertex(a, 0, axis);
        vertex(b, 0, axis);
        vertex(a, depth, axis);
        vertex(b, 0, axis);
        vertex(b, depth, axis);
        vertex(a, depth, axis);
      }
      start = end;
    }
  }
  const geometry = new THREE.BufferGeometry();
  const normal = new Float32Array(position.length);
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.computeVertexNormals();
  return { position, normal, uv, index: undefined, groups };
}
