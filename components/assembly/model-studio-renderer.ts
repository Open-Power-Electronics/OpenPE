import * as THREE from 'three';
import { defaultRenderSettings, type ModelRenderSettings } from './render/model-render-settings';
import { createModelRenderScene } from './render/model-render-scene';
import { MODEL_RENDER_MAX_DIMENSION, MODEL_RENDER_MAX_PIXELS } from './render/model-render-filter';
import type { ModelGPUViewport } from './gpu/model-gpu-viewport';
import { createComputeRenderer, studioPresentationInterval } from './render/model-render-webgpu';

const MODEL_RENDER_COMPILE_TIMEOUT_MS = 120000;

export function modelRenderWorkingSize(
  drawing: Readonly<{ x: number; y: number }>,
  css: Readonly<{ x: number; y: number }>,
  scaleLimit = defaultRenderSettings.scale,
) {
  if (drawing.x <= 0 || drawing.y <= 0 || css.x <= 0 || css.y <= 0) return { width: 1, height: 1 };
  const scale = Math.min(
    scaleLimit,
    (scaleLimit * css.x) / drawing.x,
    (scaleLimit * css.y) / drawing.y,
    MODEL_RENDER_MAX_DIMENSION / Math.max(drawing.x, drawing.y),
    Math.sqrt(MODEL_RENDER_MAX_PIXELS / (drawing.x * drawing.y)),
  );
  return {
    width: Math.max(1, Math.floor(drawing.x * scale)),
    height: Math.max(1, Math.floor(drawing.y * scale)),
  };
}

type ModelStudioRenderOptions = {
  dark: boolean;
  bounds: THREE.Box3;
  moving?: boolean;
  selected?: THREE.Object3D[];
  /** An accumulation-only tick; explicit view updates and captures omit this. */
  continuation?: boolean;
};
type ModelRenderProgress = { samples: number; complete: boolean; preparing?: boolean };

/** Keep the clean studio view until a useful reconstruction is available. */
function modelRenderPresentationSample(samples: number, target: number): number {
  return samples >= target
    ? target
    : Math.floor(samples / studioPresentationInterval) * studioPresentationInterval;
}

export type ModelPathTracer = {
  readonly samples: number;
  readonly compiling: boolean;
  setScene(scene: THREE.Scene, camera: THREE.Camera): void;
  updateCamera(camera: THREE.Camera): void;
  setSampleTarget(samples: number): void;
  updateLighting(): void;
  resize(width: number, height: number): void;
  reset(keepGuides?: boolean): void;
  pause(): void;
  renderSample(): void;
  present(camera: THREE.Camera, selected: THREE.Object3D[]): void;
  dispose(): void;
};

export type ModelStudioRendererDependencies = {
  createScene: typeof createModelRenderScene;
  createTracer: typeof createComputeRenderer;
};

const defaults: ModelStudioRendererDependencies = {
  createScene: createModelRenderScene,
  createTracer: createComputeRenderer,
};

function cameraBasis(camera: THREE.Camera) {
  return JSON.stringify(
    [
      camera.type,
      ...camera.position.toArray(),
      ...camera.quaternion.toArray(),
      ...camera.scale.toArray(),
      ...camera.projectionMatrix.elements,
      ...(camera.parent ? camera.parent.matrixWorld.elements : []),
    ].map((value) => (typeof value === 'number' ? Math.round(value * 1e9) / 1e9 : value)),
  );
}
export function copyRenderCamera(
  camera: THREE.Camera,
  existing: THREE.Camera | undefined,
  bounds: THREE.Box3,
) {
  const copy = existing?.type === camera.type ? existing.copy(camera, false) : camera.clone();
  if (camera.parent) {
    copy.matrix.compose(camera.position, camera.quaternion, camera.scale);
    copy.matrix.premultiply(camera.parent.matrixWorld);
    copy.matrix.decompose(copy.position, copy.quaternion, copy.scale);
  }
  copy.updateMatrixWorld(true);
  // The editing frustum intentionally hugs the PCB. The private studio adds
  // a receiver below it, fading out at three scene diagonals. The guides,
  // primary rays and live view must see the same uninterrupted floor.
  if (
    !bounds.isEmpty() &&
    (copy instanceof THREE.OrthographicCamera || copy instanceof THREE.PerspectiveCamera)
  ) {
    const center = bounds.getCenter(new THREE.Vector3()).applyMatrix4(copy.matrixWorldInverse);
    const margin = Math.max(0.1, bounds.getSize(new THREE.Vector3()).length()) * 3.6;
    const nearest = -center.z - margin;
    let retreat = 0;
    if (copy instanceof THREE.OrthographicCamera) {
      retreat = Math.max(0, copy.near - nearest);
      copy.translateZ(retreat * copy.scale.z);
      copy.updateMatrixWorld(true);
    } else {
      copy.near = Math.min(copy.near, Math.max(0.001, -center.z * 0.04, nearest));
    }
    copy.far = Math.max(copy.far, -center.z + margin + retreat);
    copy.updateProjectionMatrix();
  }
  return copy;
}

/** Live raster preview and progressive tracing share the viewport device. */
export function createModelStudioRenderer(
  renderer: Pick<
    ModelGPUViewport,
    'createLivePreview' | 'device' | 'present' | 'getSize' | 'getDrawingBufferSize'
  >,
  originalScene: THREE.Scene,
  content: THREE.Group,
  helpers: THREE.Object3D[],
  settings: ModelRenderSettings,
  dependencies: ModelStudioRendererDependencies = defaults,
) {
  let target = settings.samples;
  const physical = dependencies.createScene(content, undefined, settings);
  const preview = renderer.createLivePreview(originalScene, helpers);
  const createTracer = () =>
    dependencies.createTracer(
      renderer,
      originalScene,
      helpers,
      target,
      MODEL_RENDER_COMPILE_TIMEOUT_MS,
    );
  let retainedTracer: ModelPathTracer | undefined, camera: THREE.Camera | undefined;
  let retainedCameraBasis = '',
    retainedSceneBasis = '';
  let presentedSamples = -1;
  let presentedSelection: THREE.Object3D[] = [];
  const drawing = new THREE.Vector2();
  const css = new THREE.Vector2();
  const presentedDrawingSize = new THREE.Vector2();
  let needsSync = true,
    needsSceneUpload = true,
    needsLighting = false,
    moved = false,
    disposed = false,
    width = 0,
    height = 0;
  return {
    get backend() {
      return retainedTracer && 'webgpu';
    },
    get samples() {
      return retainedTracer?.samples ?? 0;
    },
    updateSettings(next: ModelRenderSettings) {
      if (next.rotation !== settings.rotation) preview.invalidateShadows();
      for (const key of Object.keys(settings) as (keyof ModelRenderSettings)[]) {
        if (key !== 'samples' && key !== 'scale' && settings[key] !== next[key]) {
          needsLighting = true;
          break;
        }
      }
      // Supported targets fall on presentation boundaries. No submitted
      // batch can overshoot a target that is still ahead of the current ray.
      const passedTarget = next.samples < target && (retainedTracer?.samples ?? 0) >= next.samples;
      // Several scale settings can reach the same pixel or dimension limit.
      // Compare against the last traced grid. The next draw also checks the
      // live viewport, including any resize while this view was hidden.
      const grid =
        next.scale !== settings.scale && modelRenderWorkingSize(drawing, css, next.scale);
      const resized = grid && (grid.width !== width || grid.height !== height);
      if (needsLighting || resized || passedTarget) {
        retainedTracer?.reset(!resized && next.floor === settings.floor);
        presentedSamples = -1;
      }
      settings = next;
      target = next.samples;
      retainedTracer?.setSampleTarget(target);
    },
    invalidate() {
      if (!disposed) {
        retainedTracer?.pause();
        physical.cancelSync();
        needsSync = true;
      }
    },
    pause() {
      retainedTracer?.pause();
    },
    render(sourceCamera: THREE.Camera, options: ModelStudioRenderOptions): ModelRenderProgress {
      if (disposed) throw new Error('The path tracer has been disposed.');
      const started = performance.now();
      // Link scene-independent programs while the physical scene is copied.
      // A moving first view still needs only the live preview.
      const tracer = options.moving ? undefined : (retainedTracer ??= createTracer());
      const sceneBasis = JSON.stringify([
        options.dark,
        ...options.bounds.min.toArray(),
        ...options.bounds.max.toArray(),
      ]);
      const boundsChanged = retainedSceneBasis !== sceneBasis;
      if (needsSync || boundsChanged) {
        const changed = physical.sync(options.bounds, options.dark, started + 7);
        if (changed === undefined) {
          needsSync = true;
          return { samples: 0, complete: false, preparing: true };
        }
        if (changed) {
          needsSceneUpload = true;
          presentedSamples = -1;
          preview.invalidate();
        }
        retainedSceneBasis = sceneBasis;
        needsSync = false;
        // Give the window a chance to process input between a large STEP
        // partition and compiling the preview materials. A tiny scene can
        // still finish both in one turn.
        if (changed && !preview.ready && performance.now() - started > 12) {
          retainedCameraBasis = '';
          return { samples: 0, complete: false, preparing: true };
        }
      }
      if (needsLighting) {
        physical.updateLighting(settings, options.bounds, options.dark);
        if (!needsSceneUpload) retainedTracer?.updateLighting();
        needsLighting = false;
      }
      const nextCameraBasis = cameraBasis(sourceCamera),
        changedCamera = boundsChanged || nextCameraBasis !== retainedCameraBasis;
      if (changedCamera || !camera) {
        camera = copyRenderCamera(sourceCamera, camera, options.bounds);
        retainedCameraBasis = nextCameraBasis;
        // A preview or shadow refresh can take several ticks. Carry a
        // projection change through them even when the new pose stays put.
        if (!preview.ready && !needsSceneUpload) moved = true;
      }
      if (!preview.ready && !preview.warm(physical.scene, camera!, options.bounds)) {
        // Give input a turn after preparing a large set of preview shaders.
        if (tracer && performance.now() - started < 12 && needsSceneUpload) {
          // The worker can bake the tree while the live shaders link.
          // Paint and environment uploads wait for prepareImages().
          tracer.setScene(physical.scene, camera!);
          needsSceneUpload = false;
          moved = true;
        }
        return { samples: 0, complete: false, preparing: true };
      }
      if (!tracer) {
        // Invalidate the accumulated samples once when motion starts.
        // Later changes to the pose only redraw the responsive preview.
        if (!moved) retainedTracer?.reset();
        moved = true;
        presentedSamples = -1;
        preview.render(physical.scene, camera!, options.bounds, options.selected);
        return { samples: 0, complete: false };
      }
      // Show the studio preview before starting the first trace batch.
      if (!preview.ready) {
        if (moved || needsSceneUpload) tracer.reset();
        preview.render(physical.scene, camera!, options.bounds, options.selected);
        presentedSamples = 0;
        renderer.getDrawingBufferSize(presentedDrawingSize);
        return { samples: 0, complete: false };
      }
      // Keep the live scene interactive until the copper and light maps are ready.
      if (!physical.prepareImages()) {
        if (changedCamera || !options.continuation) {
          preview.render(physical.scene, camera!, options.bounds, options.selected);
        }
        return { samples: 0, complete: false };
      }
      if (needsSceneUpload) {
        tracer.setScene(physical.scene, camera!);
        if (changedCamera || moved) presentedSamples = -1;
        needsSceneUpload = false;
        moved = false;
      } else if (changedCamera || moved) {
        tracer.updateCamera(camera!);
        // A camera uploaded during warmup may already be on screen.
        if (changedCamera) presentedSamples = -1;
        moved = false;
      }
      renderer.getDrawingBufferSize(drawing);
      renderer.getSize(css);
      const { width: nextWidth, height: nextHeight } = modelRenderWorkingSize(
        drawing,
        css,
        settings.scale,
      );
      if (nextWidth !== width || nextHeight !== height) {
        tracer.resize(nextWidth, nextHeight);
        if (!drawing.equals(presentedDrawingSize)) presentedSamples = -1;
        width = nextWidth;
        height = nextHeight;
      }
      const completed = modelRenderPresentationSample(tracer.samples, target);
      const selected = options.selected ?? [];
      if (
        !options.continuation ||
        completed !== presentedSamples ||
        !drawing.equals(presentedDrawingSize) ||
        selected.length !== presentedSelection.length ||
        selected.some((object, index) => object !== presentedSelection[index])
      ) {
        if (completed > 0) tracer.present(camera!, selected);
        else preview.render(physical.scene, camera!, options.bounds, options.selected);
        presentedSamples = completed;
        presentedDrawingSize.copy(drawing);
        presentedSelection = [...selected];
      }
      // Presentation and tracing share one ordered queue. Let a finished
      // image reach the canvas before submitting another batch of rays.
      if (tracer.samples < target) tracer.renderSample();
      return {
        samples: tracer.samples,
        complete: completed === target && !tracer.compiling,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        retainedTracer?.dispose();
      } finally {
        preview.dispose();
        physical.dispose();
      }
    },
  };
}
