import * as THREE from 'three';
import { modelBoardDisplayColors, type ModelBoardDisplayGroups } from './model-board-display';
import { createModelSolderMaskSurface } from './model-board-surfaces';
import { pcbTextLineAdvance } from '@/lib/pcb/text';
import { copperFillOpacity } from '@/lib/pcb/display';
import type { BoardGeometry } from './model-board-geometry';
import { restoreBoardMesh } from './model-board-tessellation';

// Only the canvas owner creates materials, resolves the system font and
// retains text alpha for measurement. Stroke glyphs are ordinary mesh surfaces.
function boardLabels(
  { body, texts, layer, z }: Extract<BoardGeometry['surfaces'][number], { kind: 'labels' }>,
  { minX, minY, maxX, maxY }: BoardGeometry['frame'],
  textures: THREE.Texture[],
  host: HTMLElement,
) {
  const w = maxX - minX,
    h = maxY - minY,
    scale = Math.min(24, 4096 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * scale));
  canvas.height = Math.max(1, Math.ceil(h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const fontFamily = getComputedStyle(host).fontFamily;
  ctx.setTransform(
    canvas.width / w,
    0,
    0,
    canvas.height / h,
    (-minX * canvas.width) / w,
    (-minY * canvas.height) / h,
  );
  ctx.beginPath();
  for (const polygon of body)
    for (const ring of [polygon.outer, ...polygon.holes]) {
      ctx.moveTo(ring[0].x, ring[0].y);
      for (const point of ring.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
    }
  ctx.clip('evenodd');
  ctx.fillStyle = `#${modelBoardDisplayColors.silkscreen.toString(16).padStart(6, '0')}`;
  for (const g of texts) {
    const text = g.text!;
    ctx.save();
    ctx.translate(g.start.x, g.start.y);
    ctx.rotate((-text.rotation * Math.PI) / 180);
    ctx.scale(((text.justify?.includes('mirror') ? -1 : 1) * text.size.x) / text.size.y, 1);
    ctx.font = `${text.italic ? 'italic ' : ''}${text.bold ? 'bold ' : ''}${text.size.y}px ${fontFamily}`;
    ctx.textAlign = text.justify?.includes('left')
      ? 'left'
      : text.justify?.includes('right')
        ? 'right'
        : 'center';
    ctx.textBaseline = text.justify?.includes('top')
      ? 'top'
      : text.justify?.includes('bottom')
        ? 'alphabetic'
        : 'middle';
    text.value
      .split('\n')
      .forEach((line, i) => ctx.fillText(line, 0, i * pcbTextLineAdvance(text)));
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  textures.push(texture);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  mesh.userData.modelMeasurementVisibleAtUV = (uv?: THREE.Vector2) => {
    if (!uv || !Number.isFinite(uv.x) || !Number.isFinite(uv.y)) return false;
    const x = Math.max(0, Math.min(canvas.width - 1, Math.floor(uv.x * canvas.width)));
    const y = Math.max(0, Math.min(canvas.height - 1, Math.floor((1 - uv.y) * canvas.height)));
    return ctx.getImageData(x, y, 1, 1).data[3] > 0;
  };
  mesh.position.set((minX + maxX) / 2, -(minY + maxY) / 2, z);

  mesh.userData.modelExplosionLayer = layer;
  return mesh;
}

export function attachBoardSurfaces(
  { surfaces, frame }: BoardGeometry,
  groups: ModelBoardDisplayGroups,
  textures: THREE.Texture[],
  host: HTMLElement,
) {
  for (const surface of surfaces) {
    if (surface.kind === 'labels') {
      const labels = boardLabels(surface, frame, textures, host);
      if (labels) groups.silkscreen.add(labels);
      continue;
    }
    const geometry = restoreBoardMesh(surface.mesh);
    let mesh: THREE.Mesh;
    if (surface.kind === 'substrate') {
      mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: modelBoardDisplayColors.substrate,
          roughness: 0.8,
        }),
      );
    } else if (surface.kind === 'mask') {
      mesh = createModelSolderMaskSurface(geometry);
      // Lacquer follows translucent pours. The clipped apertures and drill holes stay open.
      mesh.renderOrder = 1;
    } else {
      mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: modelBoardDisplayColors[surface.kind],
          side: THREE.DoubleSide,
          roughness: 0.45,
          metalness: 0.35,
          ...(surface.pour
            ? { transparent: true, opacity: copperFillOpacity, depthWrite: false }
            : {}),
        }),
      );
    }
    mesh.position.z = surface.z;
    mesh.userData.modelBoard = true;
    if (surface.kind !== 'substrate') mesh.userData.modelExplosionLayer = surface.layer;
    groups[surface.kind].add(mesh);
  }
}
