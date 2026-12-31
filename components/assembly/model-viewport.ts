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

// Start device setup on a detached canvas before mounting the Workbench.
// Cancellation belongs to the opening request until a scene takes ownership.
export function prepareOpeningViewport(
  opening: AbortSignal,
  adapter?: Promise<GPUAdapter | null>,
  request = requestModelGPUViewport,
) {
  const control = new AbortController();
  const cancel = () => control.abort();
  opening.addEventListener('abort', cancel, { once: true });
  let notify: (failure: unknown) => void = cancel;
  const pending = request(
    control.signal,
    (failure) => notify(failure),
    undefined,
    undefined,
    adapter,
  ).catch(() => undefined);
  return async (signal: AbortSignal, onFailure: (failure: unknown) => void) => {
    opening.removeEventListener('abort', cancel);
    if (signal.aborted) cancel();
    signal.throwIfAborted();
    notify = onFailure;
    signal.addEventListener('abort', cancel, { once: true });
    const viewport = await pending;
    signal.throwIfAborted();
    // A speculative failure cannot consume the scene's device-loss retry.
    return control.signal.aborted ? undefined : viewport;
  };
}
export type OpeningViewport = ReturnType<typeof prepareOpeningViewport>;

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
  async function open(canvas?: HTMLCanvasElement, initial?: OpeningViewport) {
    try {
      if (initial) {
        const prepared = await initial(signal, onFailure);
        if (prepared) return prepared;
      }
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
