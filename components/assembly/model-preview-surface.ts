import type * as THREE from 'three';
import type { ModelGPUViewport } from './gpu/model-gpu-viewport';
import { createModelViewportSession, modelViewportError } from './model-viewport';

/** A selected model can negotiate its device on a detached canvas while
 * the file is in flight. No scene, shaders or frame are submitted here. */
export function prepareModelPreviewSurface(canvas: HTMLCanvasElement, parent?: AbortSignal) {
  const owner = new AbortController();
  const signal = parent ? AbortSignal.any([owner.signal, parent]) : owner.signal;
  const state: { failure?: unknown; wake?: () => void } = {};
  const session = createModelViewportSession(signal, (error) => {
    state.failure = error;
    state.wake?.();
  });
  return { canvas, owner, signal, session, state, opening: session.open(canvas) };
}

/** The library and individual STEP editor own their controls and geometry.
 * Coalesce changes into a single draw and stop scheduling frames at rest. */
export function createModelPreviewSurface(
  surface: ReturnType<typeof prepareModelPreviewSurface>,
  scene: THREE.Scene,
  camera: THREE.Camera,
  callbacks: {
    ready: () => void;
    failed: (message: string) => void;
    update?: () => void;
  },
) {
  const { canvas, owner, signal, session, state, opening } = surface;
  let viewport: ModelGPUViewport | undefined;
  let starting = false,
    active = true,
    ready = false;
  let frame = 0,
    width = 0,
    height = 0,
    style = true;
  state.wake = schedule;
  const clear = () => {
    delete canvas.dataset.viewportBackend;
    delete canvas.dataset.presentationBackend;
    delete canvas.dataset.renderCount;
    ready = false;
  };
  function dispose() {
    state.wake = undefined;
    cancelAnimationFrame(frame);
    owner.abort();
    clear();
  }
  function stop(reason: unknown) {
    if (signal.aborted) return;
    dispose();
    callbacks.failed(modelViewportError(reason));
  }
  function schedule() {
    if (frame || !active || starting || signal.aborted || !viewport) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!active || signal.aborted || !viewport) return;
      if (state.failure) {
        void start(viewport).catch(stop);
        return;
      }
      if (!width || !height) return;
      try {
        callbacks.update?.();
        viewport.setSize(width, height, style);
        if (state.failure) return;
        viewport.render(scene, camera);
        canvas.dataset.viewportBackend = viewport.kind;
        canvas.dataset.presentationBackend = viewport.kind;
        canvas.dataset.renderCount = String(Number(canvas.dataset.renderCount ?? 0) + 1);
        if (!ready) {
          ready = true;
          callbacks.ready();
        }
      } catch (error) {
        if (!state.failure) stop(error);
      }
    });
  }
  async function start(previous?: ModelGPUViewport) {
    starting = true;
    clear();
    // Keep loss notifications that arrived before the mesh was attached.
    const reason = state.failure;
    if (previous) state.failure = undefined;
    const next = previous ? await session.recover(previous, reason) : await opening;
    if (signal.aborted) return;
    viewport = next;
    next.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    try {
      if (!state.failure) await session.compile(next, scene);
    } catch (error) {
      if (!state.failure) throw error;
    }
    if (signal.aborted) return;
    starting = false;
    schedule();
  }
  void start().catch(stop);
  return {
    render: schedule,
    setCamera(view: THREE.Camera) {
      camera = view;
      schedule();
    },
    setActive(value: boolean) {
      active = value;
      if (active) schedule();
    },
    setSize(w: number, h: number, updateStyle = true) {
      width = w;
      height = h;
      style = updateStyle;
      schedule();
    },
    dispose,
  };
}
