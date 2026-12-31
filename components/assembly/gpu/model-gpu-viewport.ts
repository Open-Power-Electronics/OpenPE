/// <reference types="@webgpu/types" />
import * as THREE from 'three';
import { prepareModelShaders } from './model-shader-warmup';
import { createModelRaster } from './model-gpu-raster';

export type ModelGPUViewport = Awaited<ReturnType<typeof requestModelGPUViewport>>;

export class ModelDeviceLost extends Error {
  constructor(message = '') {
    super(`WebGPU device lost.${message ? ' ' + message : ''}`);
  }
}

/** Negotiate one device per 3D canvas. The camera, all
 * raster passes, compute kernels and swap chain share the same GPU device. */
export async function requestModelGPUViewport(
  signal: AbortSignal,
  onFailure: (error: unknown) => void,
  gpu: GPU | undefined = navigator.gpu,
  surface?: HTMLCanvasElement,
  openingAdapter?: Promise<GPUAdapter | null>,
) {
  signal.throwIfAborted();
  if (!gpu) throw new Error('WebGPU is unavailable. A WebGPU device is required for 3D.');
  let canvas!: HTMLCanvasElement;
  const owner = new AbortController();
  let context: GPUCanvasContext | null = null;
  let device: GPUDevice | undefined;
  let raster: Awaited<ReturnType<typeof createModelRaster>> | undefined;
  let initialized = false;
  let failure: unknown;
  function fail(error: unknown) {
    if (signal.aborted || owner.signal.aborted || failure) return;
    failure = error ?? new Error('WebGPU failed to draw this view.');
    if (initialized) onFailure(failure);
  }
  function dispose() {
    if (owner.signal.aborted) return;
    owner.abort();
    signal.removeEventListener('abort', dispose);
    raster?.dispose();
    context?.unconfigure();
    device?.destroy();
  }
  signal.addEventListener('abort', dispose, { once: true });
  try {
    await prepareModelShaders({
      signal,
      dispose,
      compile: async () => {
        const adapter = await (openingAdapter ?? gpu.requestAdapter());
        owner.signal.throwIfAborted();
        if (!adapter) throw new Error('No WebGPU adapter is available for 3D.');
        const current = await adapter.requestDevice({ label: 'OpenPE 3D' });
        if (owner.signal.aborted) {
          current.destroy();
          owner.signal.throwIfAborted();
        }
        device = current;
        current.lost.then((info) => fail(new ModelDeviceLost(info.message)));
        current.addEventListener('uncapturederror', (event) => {
          event.preventDefault();
          fail(event.error);
        });
        canvas = surface ?? document.createElement('canvas');
        context = canvas.getContext('webgpu');
        if (!context) throw new Error('WebGPU canvas is unavailable.');
        const format = gpu.getPreferredCanvasFormat();
        context.configure({ device: current, format, alphaMode: 'premultiplied' });
        raster = await createModelRaster(current, format, canvas, !!openingAdapter);
        if (owner.signal.aborted) raster.dispose();
        owner.signal.throwIfAborted();
      },
    });
    signal.throwIfAborted();
    if (failure) throw failure;
  } catch (error) {
    dispose();
    throw failure ?? error;
  }
  initialized = true;
  const drawing = raster!;
  const size = new THREE.Vector2(canvas.width, canvas.height);
  const info = { render: { calls: 0, triangles: 0 } };
  let dpr = 1;
  function target() {
    if (failure) throw failure;
    owner.signal.throwIfAborted();
    return context!.getCurrentTexture().createView();
  }
  function outline(
    output: GPUTextureView,
    original: THREE.Scene,
    camera: THREE.Camera,
    selected: THREE.Object3D[],
    helpers?: THREE.Object3D[],
  ) {
    if (selected.length)
      drawing.draw('selection', original, camera, output, undefined, selected, helpers);
  }
  function createLivePreview(original: THREE.Scene, helpers: THREE.Object3D[]) {
    let warming: AbortController | undefined;
    let linkFailure: unknown;
    let linked = false,
      shadowed = false,
      painted = false;
    const invalidate = () => {
      warming?.abort();
      warming = undefined;
      linkFailure = undefined;
      linked = shadowed = painted = false;
    };
    return {
      get ready() {
        return painted;
      },
      invalidate,
      invalidateShadows() {
        // Moving the key light does not change any material pipelines.
        shadowed = painted = false;
      },
      warm(scene: THREE.Scene, camera: THREE.Camera, bounds: THREE.Box3) {
        if (failure) throw failure;
        if (linkFailure) throw linkFailure;
        if (!linked) {
          if (!warming) {
            const task = (warming = new AbortController());
            prepareModelShaders({
              compile: () =>
                Promise.all([drawing.prepare(scene, 'shadow'), drawing.prepare(scene, 'live')]),
              dispose: () => {},
              signal: task.signal,
            }).then(
              () => {
                if (task === warming) linked = true;
              },
              (error) => {
                if (task === warming && !task.signal.aborted) linkFailure = error;
              },
            );
          }
          return false;
        }
        if (!shadowed) {
          drawing.draw('shadow', scene, camera, undefined, bounds);
          shadowed = true;
          return false;
        }
        return true;
      },
      render(
        scene: THREE.Scene,
        camera: THREE.Camera,
        bounds: THREE.Box3,
        selected: THREE.Object3D[] = [],
      ) {
        const view = target();
        drawing.draw('live', scene, camera, view, bounds);
        outline(view, original, camera, selected, helpers);
        painted = true;
      },
      dispose() {
        invalidate();
        drawing.releaseLight();
      },
    };
  }
  return {
    kind: 'webgpu' as const,
    device: device!,
    domElement: canvas,
    info,
    dispose,
    createLivePreview,
    prepareStudio: drawing.prepareStudio,
    prepareGeometry: drawing.prepareGeometry,
    setPixelRatio(value: number) {
      dpr = value;
    },
    getSize(out: THREE.Vector2) {
      return out.copy(size);
    },
    getDrawingBufferSize(out: THREE.Vector2) {
      return out.set(canvas.width, canvas.height);
    },
    setSize(w: number, h: number, updateStyle = true) {
      if (failure || owner.signal.aborted) return;
      size.set(w, h);
      const width = Math.max(1, Math.floor(w * dpr)),
        height = Math.max(1, Math.floor(h * dpr));
      if (Math.max(width, height) > device!.limits.maxTextureDimension2D) {
        fail(new Error('3D viewport exceeds the WebGPU texture limit.'));
        return;
      }
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (updateStyle) {
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
      }
      drawing.resize(dpr);
    },
    compileAsync(scene: THREE.Scene) {
      drawing.resize(dpr);
      return drawing.prepare(scene, 'edit');
    },
    render(scene: THREE.Scene, camera: THREE.Camera, selected: THREE.Object3D[] = []) {
      const view = target();
      info.render = drawing.draw('edit', scene, camera, view);
      outline(view, scene, camera, selected);
    },
    present(
      buffer: GPUBuffer,
      w: number,
      h: number,
      scene: THREE.Scene,
      camera: THREE.Camera,
      selected: THREE.Object3D[],
      helpers: THREE.Object3D[],
    ) {
      const view = target();
      drawing.resolve(view, buffer, w, h);
      outline(view, scene, camera, selected, helpers);
    },
  };
}
