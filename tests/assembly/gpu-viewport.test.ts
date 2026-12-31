import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  ModelDeviceLost,
  requestModelGPUViewport,
  type ModelGPUViewport,
} from '../../components/assembly/gpu/model-gpu-viewport';
import {
  createModelGPUResources,
  modelGeometryPacket,
  modelWireframeIndices,
} from '../../components/assembly/gpu/model-gpu-resources';
import { createModelPipelines } from '../../components/assembly/gpu/model-gpu-pipelines';
import {
  modelDraws,
  modelViewportPaint,
  writeModelPaint,
} from '../../components/assembly/gpu/model-gpu-scene';
import { modelPaintWords } from '../../components/assembly/gpu/model-gpu-shader';
import {
  createModelViewportSession,
  modelViewportError,
  prepareOpeningViewport,
} from '../../components/assembly/model-viewport';

test('Opening transfers the pending viewport to one scene, including failure and cancellation', async () => {
  const opening = new AbortController();
  const scene = new AbortController();
  const ready = Promise.withResolvers<ModelGPUViewport>();
  const events: string[] = [];
  let lost!: (error: unknown) => void;
  const prepared = prepareOpeningViewport(opening.signal, undefined, (signal, fail) => {
    events.push('device');
    signal.addEventListener('abort', () => events.push('disposed'));
    lost = fail;
    return ready.promise;
  });
  assert.deepEqual(events, ['device']);
  const session = createModelViewportSession(
    scene.signal,
    () => events.push('loss'),
    async () => assert.fail('duplicate viewport'),
  );
  const pending = session.open(undefined, prepared);
  opening.abort();
  const expected = {} as ModelGPUViewport;
  ready.resolve(expected);
  assert.equal(await pending, expected);
  lost(new ModelDeviceLost());
  scene.abort();
  assert.deepEqual(events, ['device', 'loss', 'disposed']);
});

test('Cancelling an unclaimed viewport releases it and failed speculation leaves the normal open usable', async () => {
  const opening = new AbortController();
  let stopped = 0;
  prepareOpeningViewport(opening.signal, undefined, async (signal) => {
    signal.addEventListener('abort', () => stopped++);
    return {} as ModelGPUViewport;
  });
  opening.abort();
  assert.equal(stopped, 1);
  const scene = new AbortController();
  const failed = prepareOpeningViewport(scene.signal, undefined, async () => {
    throw new Error('device unavailable');
  });
  const expected = {} as ModelGPUViewport;
  const session = createModelViewportSession(
    scene.signal,
    () => assert.fail(),
    async () => expected,
  );
  assert.equal(await session.open(undefined, failed), expected);
  scene.abort();
});

test('device loss reuses the 3D canvas once and never retries a storage or material error', async () => {
  const events: string[] = [];
  const canvas = {} as HTMLCanvasElement;
  const ctrl = new AbortController();
  const session = createModelViewportSession(
    ctrl.signal,
    () => assert.fail('failure'),
    async (_signal, _notify, _gpu, surface) => {
      assert.equal(surface, canvas);
      events.push('open');
      return {
        domElement: canvas,
        dispose: () => events.push('dispose'),
      } as unknown as ModelGPUViewport;
    },
  );
  const a = await session.open(canvas);
  await assert.rejects(session.recover(a, new Error('device storage')), /device storage/);
  const b = await session.recover(a, new ModelDeviceLost());
  assert.equal(b.domElement, canvas);
  await assert.rejects(
    session.recover(b, new ModelDeviceLost('again')),
    /WebGPU device lost.*again/,
  );
  assert.deepEqual(events, ['open', 'dispose', 'open']);
  assert.match(
    modelViewportError(new Error('unsupported material')),
    /WebGPU.*unsupported material/,
  );
});

test('missing adapters and a second early device loss surface a retryable error', async () => {
  const ctrl = new AbortController();
  await assert.rejects(
    requestModelGPUViewport(ctrl.signal, () => {}, {
      requestAdapter: async () => null,
    } as unknown as GPU),
    /No WebGPU adapter/,
  );
  let attempts = 0;
  const session = createModelViewportSession(
    ctrl.signal,
    () => {},
    async () => {
      attempts++;
      throw new ModelDeviceLost();
    },
  );
  await assert.rejects(session.open(), ModelDeviceLost);
  assert.equal(attempts, 2);
});

test('a cancelled device request releases the eventual device without calling a stale owner', async () => {
  const ctrl = new AbortController();
  const ready = Promise.withResolvers<GPUDevice>();
  const requested = Promise.withResolvers<void>();
  let released = 0;
  const result = requestModelGPUViewport(ctrl.signal, () => assert.fail('stale device loss'), {
    requestAdapter: async () => ({
      requestDevice() {
        requested.resolve();
        return ready.promise;
      },
    }),
  } as unknown as GPU);
  await requested.promise;
  ctrl.abort();
  ready.resolve({
    destroy() {
      released++;
    },
  } as unknown as GPUDevice);
  await assert.rejects(result, /cancelled/);
  await Promise.resolve();
  assert.equal(released, 1);
});

test('editor and studio warmup share pending programs and retry only missing or failed variants', async (t) => {
  const stages = Object.getOwnPropertyDescriptor(globalThis, 'GPUShaderStage');
  if (!stages) {
    Object.defineProperty(globalThis, 'GPUShaderStage', {
      value: { VERTEX: 1, FRAGMENT: 2 },
      configurable: true,
    });
    t.after(() => {
      Reflect.deleteProperty(globalThis, 'GPUShaderStage');
    });
  }
  const requested: string[] = [];
  const device = {
    createShaderModule: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    async createRenderPipelineAsync(d: GPURenderPipelineDescriptor) {
      requested.push(d.label!);
      if (requested.length === 1) throw Error('interrupted');
      return {};
    },
  } as unknown as GPUDevice;
  const pipelines = createModelPipelines(device, 'bgra8unorm');
  const first = pipelines.prepareStudio();
  const concurrent = pipelines.prepareStudio();
  await Promise.all([
    assert.rejects(first, /interrupted/),
    assert.rejects(concurrent, /interrupted/),
  ]);
  assert.equal(new Set(requested).size, 5);
  assert.equal(requested.length, 5);
  const scene = new THREE.Scene();
  const paint = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, transmission: 1 });
  const surface = new THREE.Mesh(new THREE.BoxGeometry(), paint);
  scene.add(surface);
  await pipelines.prepare(scene, 'shadow');
  await pipelines.prepare(scene, 'live');
  assert.equal(requested.length, 6);
  assert.equal(requested[5], requested[0]);
  surface.scale.x = -1;
  await pipelines.prepare(scene, 'live');
  assert.equal(requested.length, 7);
  assert.notEqual(requested[6], requested[4]);
  surface.scale.x = 1;
  paint.depthWrite = false;
  await Promise.all([pipelines.prepareEditor(), pipelines.prepare(scene, 'edit')]);
  const warmed = requested.length;
  assert.equal(warmed, 14);
  paint.blending = THREE.MultiplyBlending;
  await pipelines.prepare(scene, 'edit');
  assert.equal(requested.length, warmed);
  surface.scale.x = -1;
  await pipelines.prepare(scene, 'edit');
  assert.equal(requested.length, warmed + 1);
  surface.geometry.dispose();
  paint.dispose();
});

test('geometry packets retain UVs, normalized RGBA, normals and fresh vertex values', () => {
  const g = new THREE.BufferGeometry();
  const positions = new THREE.Float32BufferAttribute([1, 2, 3], 3);
  g.setAttribute('position', positions);
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0.25, 0.75], 2));
  g.setAttribute('color', new THREE.Uint8BufferAttribute([255, 0, 0, 255], 4, true));
  const packet = modelGeometryPacket(g);
  assert.deepEqual(Array.from(packet), [1, 2, 3, 0, 1, 0, 0.25, 0.75, 1, 0, 0, 1]);
  positions.setX(0, -2);
  assert.equal(packet[0], 1);
  assert.equal(modelGeometryPacket(g)[0], -2);
  g.setAttribute('color', new THREE.Float32BufferAttribute([1, 0], 2));
  assert.throws(() => modelGeometryPacket(g), /attributes/);
});

test('scene packets preserve group ranges, selection, clipping, transparent order and visibility', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-3, 3, 3, -3, 0.01, 200);
  camera.position.z = 10;
  camera.updateMatrixWorld();
  const root = new THREE.Group();
  scene.add(root);
  const g = new THREE.BoxGeometry();
  g.clearGroups();
  g.addGroup(0, 6, 0);
  g.addGroup(12, 6, 1);
  g.setDrawRange(3, 12);
  const a = new THREE.MeshStandardMaterial({ color: 0xff0000 });
  const b = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.6 });
  const mesh = new THREE.Mesh(g, [a, b]);
  mesh.scale.x = -1;
  root.add(mesh);
  const cover = new THREE.Mesh(new THREE.PlaneGeometry(), b);
  cover.position.z = -3;
  const helper = cover.clone();
  helper.visible = false;
  scene.add(cover, helper);
  scene.updateMatrixWorld();
  const items = modelDraws(scene, camera, 'edit', [root]);
  assert.deepEqual(
    items.map((i) => [i.start, i.count, i.selected, i.mirrored]),
    [
      [3, 3, true, true],
      [0, 6, false, false],
      [12, 3, true, true],
    ],
  );
  assert.equal(modelDraws(scene, camera, 'selection', [root], [root]).length, 1);
  const packet = new Float32Array(modelPaintWords);
  writeModelPaint(packet, 0, items[0], new THREE.Matrix3());
  assert.equal(packet[35], 1);
  assert.deepEqual([...packet.slice(28, 32)], [1, 0, 0, 1]);
  assert.equal(packet[16], -1);
  cover.position.x = 30;
  scene.updateMatrixWorld();
  assert.equal(modelDraws(scene, camera, 'edit').length, 2);
  assert.equal(g.groups[1].start, 12);
  assert.equal(g.drawRange.start, 3);
});

test('operand wireframes draw triangle edges from the original indexed or unindexed spans', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 10);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  const solid = new THREE.MeshBasicMaterial();
  const wire = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.3 });
  const g = new THREE.PlaneGeometry();
  const original = [...g.index!.array];
  assert.deepEqual([...modelWireframeIndices(g, 48)], [0, 2, 2, 1, 1, 0, 2, 3, 3, 1, 1, 2]);
  assert.deepEqual(
    [...modelWireframeIndices(g.toNonIndexed(), 48)],
    [0, 1, 1, 2, 2, 0, 3, 4, 4, 5, 5, 3],
  );
  assert.throws(() => modelWireframeIndices(g, 47), /buffer limits/);
  g.addGroup(0, 3, 0);
  g.addGroup(3, 3, 1);
  scene.add(new THREE.Mesh(g, [solid, wire]));
  const draws = () =>
    modelDraws(scene, camera, 'edit').map(({ primitive, start, count }) => [
      primitive,
      start,
      count,
    ]);
  assert.deepEqual(draws(), [
    ['triangles', 0, 3],
    ['wireframe', 6, 6],
  ]);
  g.setDrawRange(3, 3);
  assert.deepEqual(draws(), [['wireframe', 6, 6]]);
  g.setDrawRange(4, 2);
  assert.throws(draws, /draw range/);
  assert.deepEqual([...g.index!.array], original);
});

test('ordinary, loop and wireframe indices share live vertices and expire with the geometry', (t) => {
  for (const key of ['GPUTextureUsage', 'GPUBufferUsage']) {
    if (key in globalThis) continue;
    Object.defineProperty(globalThis, key, {
      value: { COPY_DST: 1, TEXTURE_BINDING: 2, VERTEX: 4, INDEX: 8 },
      configurable: true,
    });
    t.after(() => {
      Reflect.deleteProperty(globalThis, key);
    });
  }
  const live = new Set<object>();
  const uploads = new Map<object, number[]>();
  const device = {
    limits: { maxBufferSize: 1024 },
    createSampler: () => ({}),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createBuffer() {
      const buffer = {
        destroy() {
          assert.ok(live.delete(buffer));
        },
      };
      live.add(buffer);
      return buffer;
    },
    queue: {
      writeTexture() {},
      writeBuffer(buffer: object, offset: number, data: Uint32Array) {
        assert.equal(offset, 0);
        if (data instanceof Uint32Array) uploads.set(buffer, [...data]);
      },
    },
  } as unknown as GPUDevice;
  const pipeline = {} as GPURenderPipeline;
  const resources = createModelGPUResources(device, pipeline, pipeline, {} as GPUBindGroupLayout);
  const g = new THREE.PlaneGeometry();
  const base = resources.mesh(g);
  assert.equal(live.size, 1);
  const indices = base.indices(false)!;
  assert.deepEqual(uploads.get(indices), [...g.index!.array]);
  assert.equal(live.size, 2);
  const loop = base.indices(true)!;
  assert.deepEqual(uploads.get(loop), [...g.index!.array, g.index!.array[0]]);
  assert.equal(resources.mesh(g).indices(true), loop);
  assert.equal(resources.mesh(g).indices(false), indices);
  const edges = base.wireframe();
  assert.equal(live.size, 4);
  assert.notEqual(edges, indices);
  assert.equal(resources.mesh(g).wireframe(), edges);
  assert.equal(resources.mesh(g).vertex, base.vertex);
  g.index!.needsUpdate = true;
  const updated = resources.mesh(g);
  for (const buffer of [base.vertex, indices, loop, edges]) assert.ok(!live.has(buffer));
  assert.equal(live.size, 1);
  assert.notEqual(updated.wireframe(), edges);
  g.dispose();
  assert.equal(live.size, 0);
  const strip = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
  ]);
  const open = resources.mesh(strip);
  assert.equal(open.indices(false), undefined);
  assert.deepEqual(uploads.get(open.indices(true)!), [0, 1, 2, 0]);
  assert.equal(resources.mesh(strip), open);
  assert.equal(open.indices(false), undefined);
  assert.equal(live.size, 2);
  resources.dispose();
  assert.equal(live.size, 0);
  strip.dispose();
});

test('unhandled colours, skinning shaders and optical maps require viewport fallback', () => {
  const unsupported = [
    new THREE.ShaderMaterial(),
    new THREE.MeshStandardMaterial({ wireframe: true }),
    new THREE.MeshBasicMaterial({ wireframe: true, wireframeLinewidth: 3 }),
    new THREE.MeshBasicMaterial({ alphaMap: new THREE.Texture() }),
    new THREE.MeshPhysicalMaterial({ thickness: 2 }),
    new THREE.MeshStandardMaterial({ roughnessMap: new THREE.Texture() }),
    new THREE.PointsMaterial({ sizeAttenuation: true }),
  ];
  for (const m of unsupported) assert.throws(() => modelViewportPaint(m), /Unsupported Assembly/);
  const m = new THREE.MeshStandardMaterial();
  assert.equal(modelViewportPaint(m), m);
  m.onBeforeCompile = () => {};
  assert.throws(() => modelViewportPaint(m), /Unsupported Assembly/);
});
