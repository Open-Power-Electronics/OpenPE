import type { ModelCadObject, ModelCadVector as V } from '../cad/geometry';

export type Pose = Pick<ModelCadObject, 'position' | 'rotation'>;
export type Quaternion = V & { w: number };
export const zero = (): V => ({ x: 0, y: 0, z: 0 });
export const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const minus = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const similar = (a: V, b: V) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-9;

export function quaternion({ rotation }: Pick<Pose, 'rotation'>) {
  // FreeCAD's quaternion is (x,y,z,w). Match the kernel's intrinsic Rx * Ry * Rz.
  const half = [rotation.x, rotation.y, rotation.z].map((a) => (a * Math.PI) / 360);
  const [sx, sy, sz] = half.map(Math.sin);
  const [cx, cy, cz] = half.map(Math.cos);
  const x = sx * cy * cz + cx * sy * sz;
  const y = cx * sy * cz - sx * cy * sz;
  const z = cx * cy * sz + sx * sy * cz;
  const w = cx * cy * cz - sx * sy * sz;
  return { x, y, z, w };
}
export function rotationMatrix({ x, y, z, w }: Quaternion) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}
export function xyz(q: Quaternion, original?: V): V {
  const norm = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-7)
    throw new Error('FreeCAD placement needs a unit quaternion.');
  const m = rotationMatrix({ x: q.x / norm, y: q.y / norm, z: q.z / norm, w: q.w / norm });
  // Equivalent quaternion signs and gimbal poses should not dirty a saved design.
  if (original) {
    const saved = rotationMatrix(quaternion({ rotation: original }));
    if (m.every((r, i) => r.every((value, j) => Math.abs(value - saved[i][j]) < 1e-11)))
      return original;
  }
  const cy = Math.hypot(m[0][0], m[0][1]);
  const deg = (a: number) => Number(((a * 180) / Math.PI).toFixed(12));
  return {
    x: deg(cy > 1e-10 ? Math.atan2(-m[1][2], m[2][2]) : Math.atan2(m[2][1], m[1][1])),
    y: deg(Math.atan2(m[0][2], cy)),
    z: cy > 1e-10 ? deg(Math.atan2(-m[0][1], m[0][0])) : 0,
  };
}
export function rotate(v: V, rotation: V, inverse = false): V {
  const q = quaternion({ rotation });
  const [x, y, z] = rotationMatrix(inverse ? { ...q, w: -q.w } : q).map(
    ([a, b, c]) => a * v.x + b * v.y + c * v.z,
  );
  return { x, y, z };
}
export function composePose(parent: Pose, local: Pose, inverse = false): Pose {
  const p = quaternion(parent),
    q = quaternion(local);
  if (inverse) p.w = -p.w;
  if (similar(parent.rotation, zero()))
    return {
      position: inverse
        ? minus(local.position, parent.position)
        : add(parent.position, local.position),
      rotation: local.rotation,
    };
  return {
    position: inverse
      ? rotate(minus(local.position, parent.position), parent.rotation, true)
      : add(parent.position, rotate(local.position, parent.rotation)),
    rotation: xyz({
      x: p.w * q.x + p.x * q.w + p.y * q.z - p.z * q.y,
      y: p.w * q.y - p.x * q.z + p.y * q.w + p.z * q.x,
      z: p.w * q.z + p.x * q.y - p.y * q.x + p.z * q.w,
      w: p.w * q.w - p.x * q.x - p.y * q.y - p.z * q.z,
    }),
  };
}
