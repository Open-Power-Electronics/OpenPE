import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  MODEL_RENDER_MAX_DIMENSION,
  MODEL_RENDER_MAX_PIXELS,
} from '../../components/assembly/render/model-render-filter';
import {
  createModelStudioRenderer,
  modelRenderWorkingSize,
  type ModelPathTracer,
  type ModelStudioRendererDependencies,
} from '../../components/assembly/model-studio-renderer';
import { studioPresentationInterval } from '../../components/assembly/render/model-render-webgpu';
import {
  defaultRenderSettings,
  isModelRenderSettings,
  renderSampleCounts,
  renderScales,
} from '../../components/assembly/render/model-render-settings';

function fixture(settings = defaultRenderSettings) {
  const state = {
    drawing: new THREE.Vector2(800, 600),
    css: new THREE.Vector2(800, 600),
    previews: [] as THREE.Scene[],
    device: {} as GPUDevice,
    present() {
      assert.fail('Only the tracer presents converged samples.');
    },
    ready: true,
    linked: true,
    images: true,
    yieldScene: false,
    getDrawingBufferSize(value: THREE.Vector2) {
      return value.copy(this.drawing);
    },
    getSize(value: THREE.Vector2) {
      return value.copy(this.css);
    },
    createLivePreview() {
      return {
        get ready() {
          return state.ready;
        },
        warm: () => state.linked,
        render(scene: THREE.Scene) {
          state.previews.push(scene);
          state.ready = true;
        },
        invalidate() {
          calls.invalidations++;
        },
        invalidateShadows() {
          state.ready = false;
          calls.shadowInvalidations++;
        },
        dispose() {
          calls.previewDisposed++;
        },
      };
    },
  };
  const original = new THREE.Scene(),
    content = new THREE.Group(),
    physical = new THREE.Scene();
  original.add(content);
  let changed = true,
    compiling = false,
    samples = 0;
  const calls = {
    scenes: 0,
    cameras: [] as THREE.Camera[],
    updates: 0,
    targets: [] as number[],
    lighting: [] as number[],
    uniforms: 0,
    shadowInvalidations: 0,
    keptGuides: 0,
    sizes: [] as number[][],
    resets: 0,
    samples: 0,
    presentedAt: [] as number[],
    presents: 0,
    disposed: 0,
    sceneDisposed: 0,
    sync: 0,
    invalidations: 0,
    pauses: 0,
    cancelled: 0,
    previewDisposed: 0,
    selections: [] as THREE.Object3D[][],
  };
  const tracer: ModelPathTracer = {
    get samples() {
      return samples;
    },
    get compiling() {
      return compiling;
    },
    setScene(scene, camera) {
      assert.equal(scene, physical);
      calls.scenes++;
      calls.cameras.push(camera);
      samples = 0;
    },
    updateCamera(camera) {
      calls.updates++;
      calls.cameras.push(camera);
      samples = 0;
    },
    setSampleTarget(target) {
      calls.targets.push(target);
    },
    updateLighting() {
      calls.uniforms++;
    },
    resize(width, height) {
      calls.sizes.push([width, height]);
      samples = 0;
    },
    reset(keepGuides) {
      calls.resets++;
      if (keepGuides) calls.keptGuides++;
      samples = 0;
    },
    pause() {
      calls.pauses++;
    },
    renderSample() {
      calls.samples++;
      if (!compiling) samples += 0.25;
    },
    present(_camera, selected) {
      calls.selections.push(selected);
      calls.presentedAt.push(samples);
      calls.presents++;
    },
    dispose() {
      calls.disposed++;
    },
  };
  const dependencies: ModelStudioRendererDependencies = {
    createScene(source, _start, input) {
      assert.equal(source, content);
      assert.equal(input, settings);
      return {
        scene: physical,
        updateLighting(next) {
          calls.lighting.push(next.rotation);
        },
        prepareImages: () => state.images,
        cancelSync() {
          calls.cancelled++;
        },
        sync() {
          calls.sync++;
          if (state.yieldScene) return undefined;
          const result = changed;
          changed = false;
          return result;
        },
        dispose() {
          calls.sceneDisposed++;
        },
      };
    },
    createTracer(_renderer, _scene, _helpers, target) {
      assert.equal(target, settings.samples);
      return tracer;
    },
  };
  const studio = createModelStudioRenderer(state, original, content, [], settings, dependencies);
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 0.1, 1000);
  camera.position.set(50, -60, 70);
  camera.lookAt(0, 0, 0);
  const options = {
    dark: false,
    bounds: new THREE.Box3(new THREE.Vector3(-20, -20, -3), new THREE.Vector3(20, 20, 15)),
  };
  return {
    studio,
    state,
    original,
    physical,
    calls,
    tracer,
    dependencies,
    camera,
    options,
    setChanged() {
      changed = true;
    },
    setCompiling(value: boolean) {
      compiling = value;
    },
  };
}

test('Render accepts complete bounded settings and converges exactly at the chosen target', () => {
  assert.equal(defaultRenderSettings.samples, 64);
  assert.equal(defaultRenderSettings.scale, 2);
  assert.equal(renderSampleCounts.at(-1), 1024);
  assert.ok(isModelRenderSettings({ ...defaultRenderSettings, scale: 3, rotation: 345 }));
  for (const samples of renderSampleCounts) {
    const settings = { ...defaultRenderSettings, samples, scale: 0.75 };
    assert.ok(isModelRenderSettings(settings));
    const f = fixture(settings);
    for (let n = 0; n <= samples * 4; n++)
      assert.equal(f.studio.render(f.camera, f.options).complete, n === samples * 4);
    assert.deepEqual(f.calls.sizes, [[600, 450]]);
    f.studio.render(f.camera, f.options);
    assert.equal(f.calls.samples, samples * 4);
    f.studio.dispose();
  }
  for (const patch of [
    { key: -1 },
    { fill: 201 },
    { rim: NaN },
    { scale: 4 },
    { samples: 2048 },
    { samples: 0 },
    { rotation: 17 },
    { environment: 1.5 },
    { keyColor: null },
    { floor: '#abc' },
    { background: 'url(x)' },
    { extra: true },
  ])
    assert.equal(isModelRenderSettings({ ...defaultRenderSettings, ...patch }), false);
  assert.equal(isModelRenderSettings({ samples: 32 }), false);
});

test('a reached lower target or a changed working size discards accumulated samples', () => {
  const settings = { ...defaultRenderSettings, samples: 8 };
  const f = fixture(settings);
  const draw = () => f.studio.render(f.camera, { ...f.options, continuation: true });
  for (let i = 0; i < 32; i++) draw();
  assert.equal(draw().complete, true);
  f.studio.updateSettings({ ...settings, samples: 16 });
  assert.deepEqual(draw(), { samples: 8.25, complete: false });
  f.studio.updateSettings({ ...settings, samples: 32 });
  assert.equal(draw().samples, 8.5);
  f.studio.updateSettings({ ...settings, samples: 16 });
  assert.equal(draw().samples, 8.75);
  assert.equal(f.calls.resets, 0);
  f.studio.updateSettings(settings);
  assert.equal(draw().samples, 0.25);
  f.studio.updateSettings({ ...settings, scale: 1 });
  assert.equal(draw().samples, 0.25);
  assert.deepEqual(f.calls.sizes, [
    [1600, 1200],
    [800, 600],
  ]);
  assert.equal(f.calls.resets, 2);
  assert.equal(f.calls.keptGuides, 1);
  assert.deepEqual(f.calls.targets, [16, 32, 16, 8, 8]);
  assert.equal(f.calls.uniforms, 0);
  assert.equal(f.calls.scenes, 1);
  assert.equal(f.calls.sync, 1);
  f.studio.dispose();
});

test('scale settings at the same cap retain a finished image and partial samples', () => {
  const settings = { ...defaultRenderSettings, samples: 8 };
  const f = fixture(settings);
  f.state.css.set(1920, 1080);
  f.state.drawing.set(3840, 2160);
  const draw = () => f.studio.render(f.camera, { ...f.options, continuation: true });
  for (let i = 0; i < 32; i++) draw();
  assert.equal(draw().complete, true);
  f.studio.updateSettings({ ...settings, scale: 3 });
  assert.deepEqual(draw(), { samples: 8, complete: true });
  f.studio.updateSettings({ ...settings, samples: 16, scale: 2.5 });
  assert.equal(draw().samples, 8.25);
  f.studio.updateSettings({ ...settings, samples: 16, scale: 1.5 });
  assert.equal(draw().samples, 8.5);
  assert.equal(f.calls.resets, 0);
  assert.deepEqual(f.calls.sizes, [[2560, 1440]]);
  f.state.css.set(960, 540);
  f.state.drawing.set(1920, 1080);
  assert.equal(draw().samples, 0.25);
  assert.deepEqual(f.calls.sizes.at(-1), [1440, 810]);
  f.studio.dispose();
});

test('lighting reuses the meshes, and only moving the lights refreshes the shadow map', () => {
  const f = fixture();
  const draw = () => f.studio.render(f.camera, f.options);
  draw();
  f.studio.updateSettings({ ...defaultRenderSettings, rotation: 45 });
  f.studio.updateSettings({ ...defaultRenderSettings, rotation: 90 });
  assert.equal(f.studio.samples, 0);
  assert.equal(draw().samples, 0);
  assert.equal(draw().samples, 0.25);
  assert.deepEqual(f.calls.lighting, [90]);
  assert.equal(f.calls.uniforms, 1);
  assert.equal(f.calls.invalidations, 1);
  assert.equal(f.calls.shadowInvalidations, 2);
  assert.equal(draw().samples, 0.5);
  assert.equal(f.calls.uniforms, 1);
  f.studio.updateSettings({ ...defaultRenderSettings, rotation: 90, key: 0 });
  assert.equal(draw().samples, 0.25);
  assert.equal(f.calls.shadowInvalidations, 2);
  assert.equal(f.calls.keptGuides, 3);
  f.studio.updateSettings({ ...defaultRenderSettings, rotation: 90, floor: '#111111' });
  assert.equal(draw().samples, 0.25);
  assert.equal(f.calls.keptGuides, 3, 'The receiver albedo belongs to the guides.');
  assert.equal(f.calls.scenes, 1);
  assert.equal(f.calls.sync, 1);
  f.studio.dispose();
});

test('a projection change during a shadow refresh reaches the original tracer', () => {
  const f = fixture();
  f.studio.render(f.camera, f.options);
  f.studio.updateSettings({ ...defaultRenderSettings, rotation: 45 });
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  const draw = () => f.studio.render(camera, f.options);
  f.state.linked = false;
  assert.equal(draw().preparing, true);
  f.state.linked = true;
  assert.equal(draw().samples, 0);
  assert.equal(draw().samples, 0.25);
  assert.equal(f.calls.updates, 1);
  assert.ok(f.calls.cameras.at(-1) instanceof THREE.OrthographicCamera);
  assert.equal(f.calls.scenes, 1);
  f.studio.dispose();
});

test('present only finished reconstructions and repaint selection or capture without new work', () => {
  const f = fixture();
  const next = () => f.studio.render(f.camera, { ...f.options, continuation: true });
  assert.equal(f.studio.backend, undefined);
  const first = f.studio.render(f.camera, f.options);
  assert.equal(f.studio.backend, 'webgpu');
  assert.equal(first.complete, false);
  assert.equal(f.state.previews.length, 1);
  assert.equal(f.calls.scenes, 1);
  assert.notEqual(f.calls.cameras[0], f.camera);
  for (let n = 1; n <= defaultRenderSettings.samples * 4; n++) {
    const progress = next();
    assert.equal(progress.complete, n === defaultRenderSettings.samples * 4);
    assert.equal(f.calls.presents, Math.floor(n / (4 * studioPresentationInterval)));
  }
  assert.deepEqual(f.calls.presentedAt, [8, 16, 24, 32, 40, 48, 56, 64]);
  assert.equal(f.state.previews.length, 1);
  assert.equal(f.studio.samples, defaultRenderSettings.samples);
  const { presents, samples } = f.calls;
  next();
  assert.equal(f.calls.presents, presents);
  const selected = [new THREE.Mesh()];
  for (const object of [selected[0], selected[0], new THREE.Mesh()]) {
    f.studio.render(f.camera, { ...f.options, selected: [object], continuation: true });
  }
  assert.equal(f.calls.presents, presents + 2);
  assert.equal(f.calls.selections.at(-2)?.[0], selected[0]);
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.presents, presents + 3);
  assert.equal(f.calls.samples, samples);
  assert.equal(f.calls.sync, 1);
  f.studio.dispose();
  f.studio.dispose();
  assert.equal(f.calls.disposed, 1);
  assert.equal(f.calls.sceneDisposed, 1);
  assert.equal(f.calls.previewDisposed, 1);
  assert.throws(() => f.studio.render(f.camera, f.options), /disposed/);
});

test('preparation and compilation keep an interactive preview before and between completed samples', () => {
  const f = fixture();
  f.state.ready = f.state.linked = f.state.images = false;
  f.state.yieldScene = true;
  const draw = (continuation = false) => f.studio.render(f.camera, { ...f.options, continuation });
  assert.equal(draw().preparing, true);
  assert.equal(f.studio.backend, 'webgpu', 'Link programs while the physical scene is prepared.');
  assert.equal(f.calls.scenes, 0);
  f.state.yieldScene = false;
  assert.equal(draw().preparing, true);
  assert.equal(f.calls.samples, 0);
  f.state.linked = true;
  assert.deepEqual(draw(), { samples: 0, complete: false });
  assert.equal(f.state.previews.at(-1), f.physical);
  assert.equal(f.calls.samples, 0);
  draw(true);
  assert.equal(f.state.previews.length, 1);
  f.state.images = true;
  f.setCompiling(true);
  draw(true);
  draw(true);
  assert.equal(f.studio.samples, 0);
  assert.equal(f.state.previews.length, 1);
  f.camera.position.x++;
  draw();
  assert.equal(f.state.previews.length, 2);
  f.setCompiling(false);
  assert.equal(draw(true).samples, 0.25);
  assert.equal(f.calls.scenes, 1);
  f.studio.pause();
  f.studio.invalidate();
  assert.equal(f.calls.pauses, 2);
  assert.equal(f.calls.cancelled, 1);
  draw();
  assert.equal(f.calls.scenes, 1);
  assert.equal(f.calls.invalidations, 1);
  f.studio.dispose();
});

test('a moving first frame does not start tracing or wait for texture preparation', () => {
  const f = fixture();
  f.state.ready = f.state.images = false;
  for (let i = 0; i < 5; i++) {
    f.camera.position.x++;
    f.studio.render(f.camera, { ...f.options, moving: true });
  }
  assert.equal(f.state.previews.length, 5);
  assert.equal(f.calls.scenes, 0);
  assert.equal(f.studio.backend, undefined);
  f.state.images = true;
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.scenes, 1);
  assert.equal(f.calls.samples, 1);
  f.studio.dispose();
});

test('movement and physical scene changes reset samples without needless geometry uploads', () => {
  const f = fixture();
  f.studio.render(f.camera, f.options);
  f.studio.invalidate();
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.scenes, 1, 'Invalidation checks for real physical changes.');
  const previewsBeforeMotion = f.state.previews.length;
  f.camera.position.x += 1;
  f.studio.render(f.camera, { ...f.options, moving: true });
  assert.equal(f.studio.samples, 0);
  assert.equal(f.state.previews.at(-1), f.physical);
  assert.equal(f.calls.scenes, 1);
  for (let index = 0; index < 24; index++) {
    f.camera.position.x += 1;
    f.studio.render(f.camera, { ...f.options, moving: true });
  }
  assert.equal(f.calls.resets, 1, 'Continuous motion clears accumulation targets only once.');
  assert.equal(
    f.state.previews.length - previewsBeforeMotion,
    25,
    'Every moving pose still redraws the current preview.',
  );
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.updates, 1);
  assert.equal(f.studio.samples, 0.25);
  f.setChanged();
  f.studio.invalidate();
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.scenes, 2);
  assert.equal(f.studio.samples, 0.25);
  f.studio.dispose();
});

test('path tracing scales the smaller of the drawing and CSS dimensions at each quality level', () => {
  const view = { x: 640, y: 480 };
  for (const scale of renderScales) {
    assert.ok(isModelRenderSettings({ ...defaultRenderSettings, scale }));
    assert.deepEqual(modelRenderWorkingSize(view, view, scale), {
      width: view.x * scale,
      height: view.y * scale,
    });
  }
  for (const ratio of [0.5, 1, 1.25, 2, 3]) {
    const css = new THREE.Vector2(960, 640);
    const drawing = css.clone().multiplyScalar(ratio);
    const expectedScale = 2 * Math.min(ratio, 1);
    assert.deepEqual(modelRenderWorkingSize(drawing, css), {
      width: 960 * expectedScale,
      height: 640 * expectedScale,
    });
    assert.deepEqual(css.toArray(), [960, 640]);
    assert.deepEqual(drawing.toArray(), [960 * ratio, 640 * ratio]);
  }
});

test('path tracing retains aspect ratio and its working-size bound for large and small views', () => {
  for (const [x, y] of [
    [7680, 4320],
    [4320, 7680],
  ]) {
    const size = modelRenderWorkingSize({ x, y }, { x: x / 2, y: y / 2 });
    assert.equal(Math.max(size.width, size.height), MODEL_RENDER_MAX_DIMENSION);
    assert.equal(size.width / size.height, x / y);
  }
  assert.deepEqual(modelRenderWorkingSize({ x: 2, y: 2 }, { x: 1, y: 1 }), {
    width: 2,
    height: 2,
  });
  assert.deepEqual(modelRenderWorkingSize({ x: 0, y: 0 }, { x: 0, y: 0 }), {
    width: 1,
    height: 1,
  });
  assert.deepEqual(modelRenderWorkingSize({ x: 2002, y: 1002 }, { x: 1001, y: 501 }), {
    width: 2002,
    height: 1002,
  });
});

test('high scales preserve the image buffer budget for wide, square and portrait views', () => {
  assert.equal(MODEL_RENDER_MAX_PIXELS, 1920 * 1920);
  for (const [x, y] of [
    [2560, 1440],
    [1440, 2560],
    [1920, 1920],
    [2560, 640],
  ]) {
    const view = { x, y };
    assert.deepEqual(modelRenderWorkingSize(view, view, 3), { width: x, height: y });
  }
  const view = { x: 2400, y: 1800 };
  const { width, height } = modelRenderWorkingSize(view, view, 3);
  assert.ok(width * height <= MODEL_RENDER_MAX_PIXELS);
  assert.ok(Math.abs(width - height * (4 / 3)) < 2);
});

test('path tracing bounds working resolution and restarts accumulation after resize', () => {
  const f = fixture();
  f.state.drawing.set(7680, 4320);
  f.state.css.set(1920, 1080);
  f.studio.render(f.camera, f.options);
  assert.deepEqual(f.calls.sizes.at(-1), [MODEL_RENDER_MAX_DIMENSION, 1440]);
  f.state.drawing.set(1000, 800);
  f.state.css.set(1000, 800);
  f.studio.render(f.camera, f.options);
  assert.deepEqual(f.calls.sizes.at(-1), [2000, 1600]);
  assert.deepEqual(f.state.drawing.toArray(), [1000, 800], 'The output canvas keeps its size.');
  assert.equal(f.studio.samples, 0.25);
  f.state.drawing.set(2000, 1600);
  f.studio.render(f.camera, f.options);
  assert.deepEqual(f.calls.sizes, [
    [2560, 1440],
    [2000, 1600],
  ]);
  assert.deepEqual(f.state.drawing.toArray(), [2000, 1600], 'High-density output keeps its size.');
  assert.equal(f.studio.samples, 0.5, 'A density change alone keeps the current accumulation.');
  f.studio.dispose();
});

test('failed GPU samples leave the source camera and scene retryable', () => {
  const f = fixture(),
    camera = f.camera.toJSON(),
    sample = f.tracer.renderSample;
  f.tracer.renderSample = () => {
    throw new Error('GPU sample failed');
  };
  assert.throws(() => f.studio.render(f.camera, f.options), /GPU sample failed/);
  assert.deepEqual(f.camera.toJSON(), camera);
  assert.equal(f.original.children.length, 1);
  f.tracer.renderSample = sample;
  assert.deepEqual(f.studio.render(f.camera, f.options), { samples: 0.25, complete: false });
  f.studio.dispose();
  assert.throws(() => f.studio.render(f.camera, f.options), /disposed/);
});

test('subnanometre drift preserves samples and projection changes update only the render camera', () => {
  const f = fixture();
  f.studio.render(f.camera, f.options);
  f.camera.position.x += 1e-13;
  f.studio.render(f.camera, f.options);
  assert.equal(f.calls.updates, 0);
  assert.equal(f.studio.samples, 0.5);
  const orthographic = new THREE.OrthographicCamera(-30, 30, 20, -20, 0.1, 1000);
  orthographic.position.copy(f.camera.position);
  orthographic.quaternion.copy(f.camera.quaternion);
  f.studio.render(orthographic, f.options);
  assert.equal(
    f.calls.scenes,
    1,
    'Projection changes retain uploaded geometry, textures and lights.',
  );
  assert.equal(f.calls.updates, 1);
  assert.ok(f.calls.cameras.at(-1) instanceof THREE.OrthographicCamera);
  assert.notEqual(f.calls.cameras.at(-1), orthographic);
  f.studio.render(f.camera, { ...f.options, moving: true });
  f.studio.render(orthographic, { ...f.options, moving: true });
  f.studio.render(orthographic, f.options);
  assert.equal(
    f.calls.scenes,
    1,
    'A projection change during motion also retains the physical scene.',
  );
  assert.equal(f.calls.updates, 2);
  assert.equal(f.studio.samples, 0.25, 'The new camera starts a fresh accumulation.');
  f.studio.dispose();
});

test('GPU initialization failure can retry without replacing the native scene', () => {
  const f = fixture();
  const create = f.dependencies.createTracer;
  f.dependencies.createTracer = () => {
    throw new Error('GPU initialization failed');
  };
  assert.throws(() => f.studio.render(f.camera, f.options), /GPU initialization failed/);
  assert.equal(f.original.children.length, 1);
  f.dependencies.createTracer = create;
  assert.deepEqual(f.studio.render(f.camera, f.options), { samples: 0.25, complete: false });
  assert.equal(f.calls.scenes, 1);
  f.studio.dispose();
});
