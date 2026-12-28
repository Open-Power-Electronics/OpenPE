import type * as THREE from 'three';
import { prepareModelShaders } from './gpu/model-shader-warmup';
import {
  ModelDeviceLost,
  requestModelGPUViewport,
  type ModelGPUViewport,
} from './gpu/model-gpu-viewport';

export function modelViewportError(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason);
  return message.includes('WebGPU') ? message : 'WebGPU 3D preview failed. ' + message;
}

/** One automatic retry only for loss. Reconfigure the same canvas so camera,
 * pointer capture, listeners, drafts and scene objects stay with their owner. */
export function createModelViewportSession(
  signal: AbortSignal,
  onFailure: (reason: unknown) => void,
  request = requestModelGPUViewport,
) {
  let retried = false;
  function canRetry(reason: unknown) {
    if (signal.aborted || retried || !(reason instanceof ModelDeviceLost)) return false;
    retried = true;
    return true;
  }
  async function open(canvas?: HTMLCanvasElement) {
    try {
      return await request(signal, onFailure, undefined, canvas);
    } catch (reason) {
      if (!canRetry(reason)) throw reason;
      return request(signal, onFailure, undefined, canvas);
    }
  }
  return {
    open,
    async recover(previous: ModelGPUViewport, reason: unknown) {
      if (!canRetry(reason)) throw reason;
      previous.dispose();
      return open(previous.domElement);
    },
    compile(viewport: ModelGPUViewport, scene: THREE.Scene) {
      return prepareModelShaders({
        compile: () => viewport.compileAsync(scene),
        dispose: viewport.dispose,
        signal,
      });
    },
  };
}
