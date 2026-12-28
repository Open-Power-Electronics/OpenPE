import type * as THREE from 'three';
import { configureOpenPEKernel } from '../../openpe-kernel';
import { describeModelGeometry } from './model-render-geometry';
import { prepareRenderTask } from './model-render-task';
import { packStudioTriangles, type StudioTriangles } from './model-render-triangles';

function startGeometryWorker() {
  return typeof Worker === 'function' && import.meta.url
    ? new Worker(new URL('./model-render-geometry.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE Assembly geometry',
      })
    : undefined;
}

// A job belongs to one exact physical scene. A camera change can keep it alive,
// but replacement, failure and disposal must release all in-flight CPU buffers.
export function prepareStudioTriangles(
  scene: THREE.Scene,
  floor: THREE.Object3D,
  start = startGeometryWorker,
) {
  const { instances, materials, lights } = describeModelGeometry(scene, floor);
  const worker = start();
  if (worker) configureOpenPEKernel(worker);
  const task = prepareRenderTask<StudioTriangles>(worker, instances, () =>
    packStudioTriangles(instances),
  );
  return { materials, lights, ...task };
}
