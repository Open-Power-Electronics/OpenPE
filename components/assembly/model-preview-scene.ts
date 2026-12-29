import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createModelPreviewSurface, prepareModelPreviewSurface } from './model-preview-surface';
import { modelMeshGroup, disposeModelGroup, type MeshData } from './model-mesh';
import type { FootprintModel } from '@/lib/pcb/board';

function place(group: THREE.Group, model?: FootprintModel) {
  group.position.set(model?.offset.x ?? 0, model?.offset.y ?? 0, model?.offset.z ?? 0);
  group.scale.set(model?.scale.x ?? 1, model?.scale.y ?? 1, model?.scale.z ?? 1);
  group.rotation.set(
    -THREE.MathUtils.degToRad(model?.rotation.x ?? 0),
    -THREE.MathUtils.degToRad(model?.rotation.y ?? 0),
    -THREE.MathUtils.degToRad(model?.rotation.z ?? 0),
    'ZYX',
  );
  group.visible = !model?.hidden;
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      material.opacity = model?.opacity ?? 1;
      material.transparent = material.opacity < 1;
      material.depthWrite = material.opacity === 1;
    }
  });
}

export async function prepareModelPreview(signal: AbortSignal) {
  signal.throwIfAborted();
  const surface = prepareModelPreviewSurface(document.createElement('canvas'), signal);
  await surface.opening;
  return createModelPreviewScene.bind(null, surface);
}

function createModelPreviewScene(
  surface: ReturnType<typeof prepareModelPreviewSurface>,
  el: HTMLDivElement,
  meshes: MeshData[],
  initialModel: FootprintModel | undefined,
  callbacks: { ready: () => void; failed: (message: string) => void },
) {
  const { canvas } = surface;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Rotate and zoom 3D preview');
  const scene = new THREE.Scene(),
    group = modelMeshGroup(meshes);
  place(group, initialModel);
  scene.add(group);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 3));
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(1, -1, 2);
  scene.add(light);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.001, 10000);
  camera.up.set(0, 0, 1);
  el.appendChild(canvas);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  let damping = false;
  const renderer = createModelPreviewSurface(surface, scene, camera, {
    update: () => {
      if (!damping) return;
      damping = false;
      orbit.update();
    },
    ready: callbacks.ready,
    failed: (message) => {
      orbit.enabled = false;
      callbacks.failed(message);
    },
  });
  orbit.addEventListener('change', () => {
    damping = true;
    renderer.render();
  });
  const stopMomentum = () => {
    orbit.saveState();
    orbit.enableDamping = false;
    orbit.update();
    orbit.reset();
    orbit.enableDamping = true;
    damping = false;
  };
  const fit = () => {
    const bounds = new THREE.Box3().setFromObject(group);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3()).length() || 1;
    camera.near = size / 1000;
    camera.far = size * 100;
    camera.position.copy(center).add(new THREE.Vector3(size, -size, size * 0.8));
    orbit.target.copy(center);
    camera.updateProjectionMatrix();
    stopMomentum();
  };
  fit();
  const resize = () => {
    const width = el.clientWidth,
      height = el.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  return {
    fit,
    setModel(model?: FootprintModel) {
      place(group, model);
      renderer.render();
    },
    setActive(visible: boolean) {
      orbit.enabled = visible;
      if (visible) resize();
      else stopMomentum();
      renderer.setActive(visible);
    },
    dispose() {
      observer.disconnect();
      orbit.dispose();
      disposeModelGroup(group);
      renderer.dispose();
      canvas.remove();
    },
  };
}

export type ModelPreviewScene = ReturnType<typeof createModelPreviewScene>;
