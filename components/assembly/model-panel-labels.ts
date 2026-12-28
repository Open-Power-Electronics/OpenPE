import * as THREE from 'three';
import { panelLegend } from '@/lib/assembly/panel-labels';
import type { ModelCadObject } from '@/lib/assembly/cad/geometry';

// Two batches per panel. Printed strokes use the same local millimetres as
// the panel, including native +Y down. They have no selectable CAD topology.
export function panelPrinting(body: ModelCadObject) {
  const group = new THREE.Group();
  group.name = 'Terminal labels';
  const backing: number[] = [],
    ink: number[] = [];
  const top = body.size.z / 2;
  for (const label of body.labels ?? []) {
    const { x, y, width, height, stroke, paths } = panelLegend(label);
    const l = x - width / 2,
      r = x + width / 2;
    const t = -y + height / 2,
      b = -y - height / 2;
    const z = top + 0.015;
    backing.push(l, b, z, r, b, z, r, t, z, l, b, z, r, t, z, l, t, z);
    for (const line of paths) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          c = line[i];
        const dx = c.x - a.x,
          dy = a.y - c.y,
          len = Math.hypot(dx, dy);
        if (!len) continue;
        const u = (stroke * dx) / (2 * len),
          v = (stroke * dy) / (2 * len);
        const ax = a.x - u,
          ay = -a.y - v,
          bx = c.x + u,
          by = -c.y + v,
          h = z + 0.015;
        ink.push(
          ax + v,
          ay - u,
          h,
          bx + v,
          by - u,
          h,
          bx - v,
          by + u,
          h,
          ax + v,
          ay - u,
          h,
          bx - v,
          by + u,
          h,
          ax - v,
          ay + u,
          h,
        );
      }
    }
  }
  for (const [points, color] of [
    [backing, 0x112139],
    [ink, 0xf3fffb],
  ] as const) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color, roughness: 0.85 }),
    );
    mesh.raycast = () => {};
    group.add(mesh);
  }
  return group;
}
