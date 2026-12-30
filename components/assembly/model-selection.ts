import * as THREE from 'three';
import { defaultModelTransparency, type ModelTransparency } from './model-transparency';

type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;
type Paint = { original: Mesh['material']; selected: Mesh['material']; shared: boolean };
export type ModelHighlight = ReadonlySet<string> | ReadonlyMap<string, string>;

export function highlightOpacity(transparency: number) {
  return (100 - transparency) / 100;
}

function applyOpacity(material: THREE.Material, original: THREE.Material, factor: number) {
  material.opacity = original.opacity * factor;
  material.transparent = factor < 1 || original.transparent;
  material.depthWrite = factor === 1 && original.depthWrite;
}

function dimBackground(material: THREE.Material, original: THREE.Material, opacity: number) {
  applyOpacity(material, original, opacity);
  if (
    'color' in material &&
    material.color instanceof THREE.Color &&
    'color' in original &&
    original.color instanceof THREE.Color
  ) {
    // Always start from the authored linear colour, including on slider changes.
    material.color.copy(original.color).multiplyScalar(0.18 + 0.82 * opacity);
  }
}

/** Presentation-only material copies: cached templates and other instances stay untouched. */
export function createModelSelection(root: THREE.Group, identity = 'footprintId') {
  const paints = new Map<Mesh, Paint>();
  // Repeated component instances share their original materials. Keep one
  // translucent variant of each for this scene. Selection and tint always
  // use private copies so the shared background can never inherit a color.
  const backgrounds = new Map<THREE.Material, THREE.Material>();
  let contextOpacity = highlightOpacity(defaultModelTransparency.other);
  function background(original: THREE.Material) {
    let copy = backgrounds.get(original);
    if (!copy) {
      copy = original.clone();
      dimBackground(copy, original, contextOpacity);
      backgrounds.set(original, copy);
    }
    return copy;
  }
  const materials = (value: Mesh['material']) => (Array.isArray(value) ? value : [value]);
  const restore = (mesh: Mesh, paint: Paint) => {
    mesh.material = paint.original;
    if (!paint.shared) materials(paint.selected).forEach((material) => material.dispose());
    paints.delete(mesh);
  };
  const paintFor = (mesh: Mesh, shared: boolean) => {
    const existing = paints.get(mesh);
    if (existing?.shared === shared) {
      mesh.material = existing.selected;
      return existing;
    }
    if (existing) restore(mesh, existing);
    const original = mesh.material;
    const copy = shared ? background : (material: THREE.Material) => material.clone();
    const selected = Array.isArray(original) ? original.map(copy) : copy(original);
    const paint = { original, selected, shared };
    paints.set(mesh, paint);
    mesh.material = selected;
    return paint;
  };
  return {
    // Board copper is batched by layer. Fade the base meshes beneath the
    // projected net and restore them alongside component paint for export.
    setContextOpacity(groups: readonly THREE.Object3D[], factor: number) {
      for (const group of groups) {
        for (const mesh of group.children) {
          if (!(mesh instanceof THREE.Mesh)) continue;
          if (factor === 1) {
            const paint = paints.get(mesh);
            if (paint) restore(mesh, paint);
            continue;
          }
          const paint = paintFor(mesh, false);
          const originals = materials(paint.original);
          // Keep the board depth buffer so far-side silk cannot show through
          // backwards. The projected copper itself stays visible on both sides.
          materials(paint.selected).forEach((m, i) => {
            m.opacity = originals[i].opacity * factor;
            m.transparent = true;
          });
        }
      }
    },
    update(
      ids: ReadonlySet<string>,
      dark: boolean,
      focus?: ModelHighlight,
      instances: readonly THREE.Object3D[] = root.children,
      transparency: ModelTransparency = defaultModelTransparency,
    ) {
      const tone = new THREE.Color(dark ? 0xffffff : 0x000000);
      const inspecting = Boolean(focus?.size);
      const colors = focus && 'get' in focus ? focus : undefined;
      const focusOpacity = highlightOpacity(transparency.highlighted);
      const otherOpacity = highlightOpacity(transparency.other);
      if (otherOpacity !== contextOpacity) {
        contextOpacity = otherOpacity;
        for (const [original, copy] of backgrounds) dimBackground(copy, original, contextOpacity);
      }
      for (const object of instances) {
        const id = object.userData[identity];
        const selected = ids.has(id);
        const member = focus?.has(id);
        const tag = colors?.get(id);
        const tint = tag && new THREE.Color(tag).convertLinearToSRGB();
        const shared = inspecting && !member && !selected;
        const opacity = member ? focusOpacity : inspecting ? contextOpacity : 1;
        object.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const mesh = node as Mesh;
          if (!root.visible || !object.visible || (!selected && !inspecting)) {
            const paint = paints.get(mesh);
            if (paint) restore(mesh, paint);
            return;
          }
          const paint = paintFor(mesh, shared);
          if (shared) return;
          const originals = materials(paint.original);
          materials(paint.selected).forEach((material, index) => {
            const original = originals[index];
            applyOpacity(material, original, opacity);
            if (
              'color' in material &&
              material.color instanceof THREE.Color &&
              'color' in original &&
              original.color instanceof THREE.Color
            ) {
              material.color.copy(original.color);
              if (!tint && !selected) return;
              material.color.convertLinearToSRGB();
              // Keep model shading distinct from the brighter copper overlay.
              if (tint) material.color.lerp(tint, 0.8);
              if (selected) material.color.lerp(tone, member ? 0.14 : 0.55);
              material.color.convertSRGBToLinear();
            }
          });
        });
      }
    },
    withoutSelection<T>(capture: () => T): T {
      for (const [mesh, paint] of paints) mesh.material = paint.original;
      try {
        return capture();
      } finally {
        for (const [mesh, paint] of paints) mesh.material = paint.selected;
      }
    },
    dispose() {
      for (const [mesh, paint] of paints) restore(mesh, paint);
      for (const material of backgrounds.values()) material.dispose();
      backgrounds.clear();
    },
  };
}
