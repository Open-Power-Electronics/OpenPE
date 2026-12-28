import { modelCadBoundary } from '@/lib/assembly/cad/boundary';
import { Box3, Vector3 } from 'three';
import type {
  ModelCadBoundary,
  ModelCadSelectableEdge,
  ModelCadVector,
} from '@/lib/assembly/cad/geometry';
import type { MeshData } from '../model-mesh';

// OCC tessellates each face with its own indices. A boundary must be used
// once on each of two different faces. This excludes triangle diagonals,
// parameter seams of a single surface and open mesh fragments.
export type ModelCadSurface = {
  id: string;
  kind: 'surface';
  label: string;
  mesh: MeshData;
  meshIndex: number;
  first: number;
  last: number;
  areaMm2: number;
  edgeIds: string[];
  normal?: ModelCadVector;
};

type FacePath = {
  path: Vector3[];
  adjacent: ModelCadSurface[];
  id: string;
};

// For a planar face the outer wire encloses every hole and slot. The two
// independent end rims of a curved wall are both exterior boundaries.
function perimeter(face: ModelCadSurface, paths: FacePath[]) {
  if (!face.normal) return paths;
  const links = new Map<Vector3, FacePath[]>();
  const ends = ({ path }: FacePath) => [path[0], path[path.length - 1]];
  for (const edge of paths) {
    for (const end of ends(edge)) {
      let list = links.get(end);
      if (!list) links.set(end, (list = []));
      list.push(edge);
    }
  }
  // Never apply a partial face finish to an open or branching contour.
  for (const list of links.values()) if (list.length !== 2) return [];
  let outside: FacePath[] = [];
  let extent = 0;
  const seen = new Set<FacePath>();
  for (const edge of paths) {
    if (seen.has(edge)) continue;
    const loop = [edge];
    seen.add(edge);
    const box = new Box3();
    for (const item of loop) {
      for (const p of item.path) box.expandByPoint(p);
      for (const end of ends(item)) {
        for (const next of links.get(end)!) {
          if (seen.has(next)) continue;
          seen.add(next);
          loop.push(next);
        }
      }
    }
    const size = box.min.distanceToSquared(box.max);
    if (size > extent) {
      outside = loop;
      extent = size;
    }
  }
  return outside;
}

function boundaries(mesh: MeshData, meshIndex: number, faces: ModelCadSurface[]) {
  const vertices = mesh.attributes.position.array;
  const count = vertices.length / 3;
  const triangles = mesh.index.array;
  const parents = Int32Array.from({ length: count }, (_, i) => i);
  function face(i: number) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  }
  const sides = new Set<number>();
  function visit(a: number, b: number) {
    if (a === b) return;
    const key = Math.min(a, b) * count + Math.max(a, b);
    if (!sides.delete(key)) sides.add(key);
    parents[face(a)] = face(b);
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i],
      b = triangles[i + 1],
      c = triangles[i + 2];
    visit(a, b);
    visit(b, c);
    visit(c, a);
    if (sides.size > 262144) return [];
  }
  // OCCT writes a contiguous triangle run per face. Keep that run so a
  // ray hit and its highlight refer to exactly the same trimmed surface.
  const owners = new Map<number, ModelCadSurface>();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  for (let first = 0; first < triangles.length;) {
    if (faces.length >= 65536) return [];
    const owner = face(triangles[first]);
    let end = first;
    let areaMm2 = 0;
    let normal: Vector3 | undefined;
    let planar = true;
    do {
      a.fromArray(vertices, triangles[end] * 3);
      b.fromArray(vertices, triangles[end + 1] * 3).sub(a);
      c.fromArray(vertices, triangles[end + 2] * 3).sub(a);
      b.cross(c);
      areaMm2 += b.length() / 2;
      if (planar && b.lengthSq() > 1e-18) {
        b.normalize();
        if (!normal) normal = b.clone();
        else if (normal.dot(b) < 1 - 1e-8) planar = false;
      }
      end += 3;
    } while (end < triangles.length && face(triangles[end]) === owner);
    faces.push({
      mesh,
      meshIndex,
      first: first / 3,
      last: end / 3 - 1,
      id: 'surface:' + faces.length,
      kind: 'surface',
      label: (planar ? 'Planar face ' : 'Curved face ') + (faces.length + 1),
      areaMm2,
      normal: planar ? normal : undefined,
      edgeIds: [],
    });
    owners.set(owner, faces[faces.length - 1]);
    first = end;
  }
  const positions = new Map<string, number>();
  const points: Vector3[] = [];
  function point(index: number) {
    const p = new Vector3().fromArray(vertices, index * 3);
    const key = p
      .toArray()
      .map((n) => Math.round(n * 1e6))
      .join(',');
    let id = positions.get(key);
    if (id === undefined) {
      id = points.length;
      points.push(p);
      positions.set(key, id);
    }
    return id;
  }
  const adjacent = new Map<number, number>();
  const pairs = new Map<number, [number, number][]>();
  for (const side of sides) {
    const start = Math.floor(side / count);
    const a = point(start),
      b = point(side % count);
    if (a === b) continue;
    const key = Math.min(a, b) * count + Math.max(a, b);
    const here = face(start);
    const other = adjacent.get(key);
    if (other === undefined) {
      adjacent.set(key, here);
    } else {
      adjacent.delete(key);
      if (other === here) continue;
      const pair = Math.min(here, other) * count + Math.max(here, other);
      let segments = pairs.get(pair);
      if (!segments) pairs.set(pair, (segments = []));
      segments.push([a, b]);
    }
  }
  const paths: FacePath[] = [];
  for (const [pair, segments] of pairs) {
    const neighbors = [owners.get(Math.floor(pair / count))!, owners.get(pair % count)!];
    const links = new Map<number, Set<number>>();
    function link(a: number, b: number) {
      let neighbors = links.get(a);
      if (!neighbors) links.set(a, (neighbors = new Set()));
      neighbors.add(b);
    }
    for (const [a, b] of segments) {
      link(a, b);
      link(b, a);
    }
    function trace(start: number) {
      const path = [points[start]];
      let id = start;
      while (links.get(id)?.size) {
        const next = links.get(id)!.values().next().value!;
        links.get(id)!.delete(next);
        links.get(next)!.delete(id);
        id = next;
        path.push(points[id]);
        if (id === start || links.get(id)!.size !== 1) break;
      }
      if (path.length > 1) paths.push({ path, adjacent: neighbors, id: '' });
    }
    for (const [id, neighbors] of links) if (neighbors.size === 1) trace(id);
    for (const [id, neighbors] of links) if (neighbors.size) trace(id);
    if (paths.length > 8192) return [];
  }
  return paths;
}

// Result indices are for inspection only. A finish stores independent
// geometric constraints and the kernel must resolve an unambiguous edge.
export type ModelCadDisplayEdge =
  | ModelCadSelectableEdge
  | {
      id: string;
      label: string;
      kind: 'arc';
      start: ModelCadVector;
      axis: ModelCadVector;
      center: ModelCadVector;
      radiusMm: number;
      sweep: number;
    }
  | {
      id: string;
      label: string;
      kind: 'curve';
      points: ModelCadVector[];
      lengthMm: number;
    };

function circularArc(path: Vector3[]) {
  // Three arbitrary points always fit a circle. Require independent samples
  // on the same plane and at the same radius before reporting a radius.
  if (path.length < 5) return;
  const start = path[0],
    end = path[path.length - 1];
  const closed = start === end;
  const step = Math.floor((path.length - 1) / (closed ? 3 : 2));
  const a = path[step].clone().sub(start);
  const b = (closed ? path[step * 2] : end).clone().sub(start);
  const normal = new Vector3().crossVectors(a, b);
  if (normal.lengthSq() <= 1e-14 * a.lengthSq() * b.lengthSq()) return;
  const center = new Vector3()
    .crossVectors(b, normal)
    .multiplyScalar(a.lengthSq())
    .addScaledVector(new Vector3().crossVectors(normal, a), b.lengthSq())
    .multiplyScalar(0.5 / normal.lengthSq())
    .add(start);
  const axis = normal.normalize();
  const radiusMm = center.distanceTo(start);
  if (!Number.isFinite(radiusMm) || radiusMm < 1e-7 || radiusMm > 1e6) return;
  let previous = start.clone().sub(center);
  let sweep = 0;
  for (let i = 1; i < path.length; i++) {
    const current = path[i].clone().sub(center);
    if (Math.abs(current.length() - radiusMm) > 1e-5 || Math.abs(axis.dot(current)) > 1e-5) return;
    const angle = Math.atan2(
      axis.dot(new Vector3().crossVectors(previous, current)),
      previous.dot(current),
    );
    if (angle <= 0) return;
    sweep += angle;
    previous = current;
  }
  if (sweep > 2 * Math.PI + 1e-6 || (closed && Math.abs(2 * Math.PI - sweep) > 1e-6)) return;
  return { start, center, axis, radiusMm, sweep: closed ? 2 * Math.PI : sweep };
}

export function modelCadTopology(meshes: readonly MeshData[]) {
  const faces: ModelCadSurface[] = [];
  const edges: ModelCadDisplayEdge[] = [];
  for (const [meshIndex, mesh] of meshes.entries()) {
    const paths = boundaries(mesh, meshIndex, faces);
    if (edges.length + paths.length > 8192) break;
    const contours = new Map<ModelCadSurface, FacePath[]>();
    for (const edge of paths) {
      const { path } = edge;
      const id = 'result:' + edges.length;
      edge.id = id;
      for (const face of edge.adjacent) {
        let contour = contours.get(face);
        if (!contour) contours.set(face, (contour = []));
        contour.push(edge);
      }
      const number = edges.length + 1;
      const start = path[0],
        end = path[path.length - 1];
      if (path.length === 2) {
        edges.push({ kind: 'line', id, label: 'Straight edge ' + number, start, end });
        continue;
      }
      const arc = circularArc(path);
      if (arc) {
        edges.push({
          kind: 'arc',
          id,
          label: (start === end ? 'Circular rim ' : 'Arc ') + number,
          ...arc,
        });
        continue;
      }
      const lengthMm = path.reduce(
        (total, p, i) => (i ? total + p.distanceTo(path[i - 1]) : total),
        0,
      );
      edges.push({ kind: 'curve', id, label: 'Curve ' + number, points: path, lengthMm });
    }
    for (const [face, contour] of contours) {
      face.edgeIds = perimeter(face, contour).map((e) => e.id);
    }
  }
  return { edges, faces };
}

export function edgeBoundary(edge: ModelCadDisplayEdge): ModelCadBoundary {
  if (edge.kind !== 'line' && edge.kind !== 'arc')
    throw new Error('Choose a straight or circular result edge.');
  return modelCadBoundary(edge);
}
