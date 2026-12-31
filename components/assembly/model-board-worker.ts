import { configureOpenPEKernel } from '../openpe-kernel';

// Keep worker creation independent of Three.js and the local tessellator.
export function startSurfaceWorker() {
  if (typeof Worker !== 'function' || !import.meta.url) return;
  try {
    return configureOpenPEKernel(
      new Worker(new URL('./model-board-geometry.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE Assembly board',
      }),
    );
  } catch {
    return;
  }
}
