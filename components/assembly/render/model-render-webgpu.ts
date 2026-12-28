/// <reference types="@webgpu/types" />

import * as THREE from 'three';
import type { ModelPathTracer } from '../model-studio-renderer';
import { modelRenderFloorName } from './model-render-floor';
import { prepareStudioTriangles } from './model-render-job';
import type { ModelGPUViewport } from '../gpu/model-gpu-viewport';
import { createModelGPUFilter, modelFilterWGSL } from '../gpu/model-gpu-filter';
import { studioComputeShader, traceColumns, traceRows } from './model-render-kernel';
import {
  frameWords,
  packStudioMaterials,
  poseStudioFrame,
  studioFrame,
  uploadEnvironment,
  uploadStudioMaps,
} from './model-render-uploads';

type Pipelines = {
  device: GPUDevice;
  trace: GPUComputePipeline;
  resolve: GPUComputePipeline;
  guide: GPUComputePipeline;
  filter: GPUComputePipeline;
};
type Owned = { destroy(): void };
type Lifetime = ReturnType<typeof resources>;
function resources() {
  const retained: Owned[] = [];
  return {
    keep<T extends Owned>(value: T) {
      retained.push(value);
      return value;
    },
    release() {
      for (const item of retained) item.destroy();
      retained.length = 0;
    },
  };
}

// Compiled programs depend only on this module and device. Keep only successful
// links, never scene buffers, bindings or in-flight work from a previous view.
const linkedPrograms = new WeakMap<GPUDevice, Pipelines>();
async function studioPipelines(device: GPUDevice, signal: AbortSignal): Promise<Pipelines> {
  let ready = linkedPrograms.get(device);
  if (!ready) {
    ready = await startPipelines(device, signal);
    linkedPrograms.set(device, ready);
  }
  return ready;
}

async function startPipelines(device: GPUDevice, signal: AbortSignal): Promise<Pipelines> {
  const shader = device.createShaderModule({
    label: 'Assembly path tracing',
    code: studioComputeShader,
  });
  const create = (entryPoint: string) =>
    device.createComputePipelineAsync({
      label: 'Assembly ' + entryPoint,
      layout: 'auto',
      compute: { module: shader, entryPoint },
    });
  const [trace, resolve, guide, filter] = await Promise.all([
    create('integrate'),
    create('resolveFrame'),
    create('guideFrame'),
    device.createComputePipelineAsync({
      label: 'Assembly guided reconstruction',
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ label: 'Assembly filter', code: modelFilterWGSL }),
        entryPoint: 'filterSurface',
      },
    }),
  ]);
  signal.throwIfAborted();
  return { device, trace, resolve, guide, filter };
}

function storage(
  device: GPUDevice,
  owner: Lifetime,
  label: string,
  data: Float32Array<ArrayBuffer>,
) {
  if (
    !data.byteLength ||
    data.byteLength >
      Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)
  )
    throw new Error(label + ' buffer exceeds the device storage limit.');
  const buffer = owner.keep(
    device.createBuffer({
      label,
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }),
  );
  device.queue.writeBuffer(buffer, 0, data);
  return { buffer };
}

type Prepared = { entries: GPUBindGroupEntry[]; packet: Float32Array<ArrayBuffer> };

function uploadScene(
  device: GPUDevice,
  owner: Lifetime,
  scene: THREE.Scene,
  job: ReturnType<typeof prepareStudioTriangles>,
  floor: THREE.Mesh,
): Prepared | undefined {
  const packed = job.take();
  if (!packed) return;
  const { records, colors, normals } = packStudioMaterials(job.materials);
  const packet = studioFrame(scene, floor, job.lights);
  const maps = (bank: THREE.Texture[], color: boolean) =>
    owner.keep(uploadStudioMaps(device, bank, color)).createView({ dimension: '2d-array' });
  const entries: GPUBindGroupEntry[] = [
    { binding: 1, resource: storage(device, owner, 'Assembly BVH', packed.nodes) },
    { binding: 2, resource: storage(device, owner, 'Assembly triangles', packed.triangles) },
    { binding: 3, resource: storage(device, owner, 'Assembly vertices', packed.vertices) },
    { binding: 4, resource: storage(device, owner, 'Assembly materials', records) },
    { binding: 5, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) },
    { binding: 6, resource: maps(colors, true) },
    { binding: 7, resource: maps(normals, false) },
    { binding: 8, resource: owner.keep(uploadEnvironment(device, scene)).createView() },
  ];
  return { entries, packet };
}

function drawingTargets(
  pipelines: Pipelines,
  owner: Lifetime,
  prepared: Prepared,
  width: number,
  height: number,
) {
  const { device, trace, resolve } = pipelines;
  const buffer = (label: string, size: number, usage: GPUBufferUsageFlags) =>
    owner.keep(device.createBuffer({ label, size, usage }));
  const uniforms = buffer(
    'Assembly frame',
    frameWords * 4,
    GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  );
  const area = width * height;
  const storage = (label: string, bytes: number) => {
    if (bytes > device.limits.maxStorageBufferBindingSize || bytes > device.limits.maxBufferSize)
      throw new Error('Assembly image exceeds WebGPU storage limits.');
    return buffer(label, bytes, GPUBufferUsage.STORAGE);
  };
  const mean = storage('Assembly HDR', area * 16);
  const output = storage('Assembly resolve', area * 8);
  const normalDepth = storage('Assembly guide normals', area * 16);
  const albedo = storage('Assembly guide colours', area * 8);
  const filter = createModelGPUFilter(
    device,
    pipelines.filter,
    width,
    height,
    normalDepth,
    albedo,
    output,
    (b) => owner.keep(b),
  );
  const common = [
    { binding: 0, resource: { buffer: uniforms } },
    { binding: 9, resource: { buffer: mean } },
  ];
  const main = device.createBindGroup({
    layout: trace.getBindGroupLayout(0),
    entries: [...common, ...prepared.entries],
  });
  const display = device.createBindGroup({
    layout: resolve.getBindGroupLayout(0),
    entries: [...common, { binding: 10, resource: { buffer: output } }],
  });
  const guideGroup = device.createBindGroup({
    layout: pipelines.guide.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniforms } },
      ...prepared.entries.filter((entry) => entry.binding !== 8),
      { binding: 9, resource: { buffer: normalDepth } },
      { binding: 10, resource: { buffer: albedo } },
    ],
  });
  return { main, display, uniforms, guideGroup, filter };
}

function dispatch(
  encoder: GPUCommandEncoder,
  pipeline: GPUComputePipeline,
  group: GPUBindGroup,
  groupsX: number,
  groupsY: number,
) {
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(groupsX, groupsY);
  pass.end();
}

export const studioPresentationInterval = 8;
// Each submission owns complete workgroups, including the last partial tile.
// Contiguous rays share tree traversal and avoid splicing distant rows.
export function studioTraceGrid(width: number, height: number, row: number, rows: number) {
  const tiles = Math.ceil(height / traceRows);
  return [Math.ceil(width / traceColumns), Math.ceil((tiles - row) / rows)] as const;
}

// Interleaving tile rows distributes detailed PCB pixels across submissions.
// Adjust only at sample boundaries, never skip a pixel.
export function studioBatch(
  width: number,
  height: number,
  previous?: { rows: number; count: number; ms: number },
) {
  const tiles = Math.ceil(height / traceRows);
  const largest = Math.min(tiles, Math.max(1, Math.ceil((width * height) / 32000)));
  if (!previous) return { rows: Math.min(tiles, Math.ceil((width * height) / 160000)), count: 1 };
  const { rows, count, ms } = previous;
  if (ms > 38)
    return {
      rows: count > 1 ? 1 : Math.min(largest, rows * 2),
      count: Math.max(1, Math.floor(count / 2)),
    };
  if (ms < 16)
    return {
      rows: Math.max(1, Math.floor(rows / 2)),
      count: rows === 1 ? Math.min(4, count * 2) : 1,
    };
  return { rows, count };
}

export function createComputeRenderer(
  renderer: Pick<ModelGPUViewport, 'device' | 'present'>,
  original: THREE.Scene,
  helpers: THREE.Object3D[],
  target: number,
  timeoutMs: number,
): ModelPathTracer {
  const owner = new AbortController();
  const sceneMemory = resources(),
    imageMemory = resources();
  let pipelines: Pipelines | undefined;
  let geometry: ReturnType<typeof prepareStudioTriangles> | undefined;
  let prepared: Prepared | undefined;
  let image: ReturnType<typeof drawingTargets> | undefined;
  let scene: THREE.Scene, floor: THREE.Mesh, camera: THREE.Camera;
  let width = 1,
    height = 1;
  let version = 0,
    advancing = false,
    guided = false,
    submitted = false,
    complete = 0,
    displayed = 0,
    row = 0,
    duration = 0;
  let batch = studioBatch(1, 1);
  let failure: unknown;
  const fail = (reason: unknown) => {
    advancing = false;
    if (!owner.signal.aborted) failure = reason ?? new Error('Assembly compute failed.');
  };
  const timer = setTimeout(
    () => fail(new Error('Assembly compute initialization timed out.')),
    timeoutMs,
  );
  studioPipelines(renderer.device, owner.signal).then((value) => {
    clearTimeout(timer);
    if (!owner.signal.aborted) pipelines = value;
  }, fail);

  function reset() {
    advancing = guided = false;
    version++;
    complete = displayed = row = duration = 0;
    batch = studioBatch(width, height);
  }
  function releaseImage() {
    imageMemory.release();
    image = undefined;
  }
  function releaseScene() {
    geometry?.dispose();
    geometry = undefined;
    prepared = undefined;
    releaseImage();
    sceneMemory.release();
  }
  // Guides have their own storage. They survive progressive presentation,
  // and a pose change only schedules new rays on the same ordered queue.
  function prepareGuides(
    pipes: Pipelines,
    model: Prepared,
    out: ReturnType<typeof drawingTargets>,
  ) {
    const stamp = version;
    const { device, guide } = pipes;
    poseStudioFrame(model.packet, camera, width, height, 0, 0, 1, 1);
    device.queue.writeBuffer(out.uniforms, 0, model.packet);
    const encoder = device.createCommandEncoder({ label: 'Assembly surface guides' });
    dispatch(encoder, guide, out.guideGroup, Math.ceil(width / 8), Math.ceil(height / 8));
    device.queue.submit([encoder.finish()]);
    submitted = true;
    device.queue
      .onSubmittedWorkDone()
      .then(
        () => {
          if (stamp === version) guided = true;
        },
        (error) => {
          if (stamp === version) fail(error);
        },
      )
      .finally(() => {
        submitted = false;
      });
  }
  function submit(pipes: Pipelines, model: Prepared, out: ReturnType<typeof drawingTargets>) {
    const stamp = version;
    const { device, trace, resolve } = pipes;
    const { rows, count } = batch;
    const next = complete + count;
    const end = row + 1 === rows;
    const publish = end && (next % studioPresentationInterval === 0 || next === target);
    const start = performance.now();
    poseStudioFrame(model.packet, camera, width, height, complete, row, count, rows);
    device.queue.writeBuffer(out.uniforms, 0, model.packet);
    const encoder = device.createCommandEncoder({ label: 'Assembly sample' });
    dispatch(encoder, trace, out.main, ...studioTraceGrid(width, height, row, rows));
    if (publish) {
      dispatch(encoder, resolve, out.display, Math.ceil(width / 8), Math.ceil(height / 8));
      out.filter.encode(encoder, camera, next);
    }
    device.queue.submit([encoder.finish()]);
    submitted = true;
    device.queue
      .onSubmittedWorkDone()
      .then(() => {
        if (version !== stamp) return;
        if (publish) displayed = next;
        duration += performance.now() - start;
        if (end) {
          complete = next;
          const suggested = studioBatch(width, height, { rows, count, ms: duration / rows });
          const remaining = studioPresentationInterval - (complete % studioPresentationInterval);
          batch = {
            rows: suggested.rows,
            count: Math.min(suggested.count, remaining, target - complete),
          };
          row = duration = 0;
        } else row++;
      })
      .then(() => {
        submitted = false;
        // Keep only one bounded batch outstanding. A GPU completion can
        // start another batch without waiting for a display refresh. Stop
        // at each presentation so the view owns when to resume.
        if (version === stamp && advancing && !publish && !document.hidden)
          submit(pipes, model, out);
      })
      .catch((error) => {
        submitted = false;
        if (version === stamp) fail(error);
      });
  }
  return {
    get samples() {
      return complete + (row * batch.count) / batch.rows;
    },
    get compiling() {
      return !pipelines || !prepared;
    },
    setScene(next, view) {
      reset();
      releaseScene();
      scene = next;
      camera = view;
      scene.updateMatrixWorld(true);
      const receiver = scene.children.find((o) => o.name === modelRenderFloorName);
      if (!(receiver instanceof THREE.Mesh)) throw new Error('Missing Assembly receiver.');
      floor = receiver;
      geometry = prepareStudioTriangles(scene, floor);
    },
    updateCamera(view) {
      reset();
      camera = view;
    },
    resize(w, h) {
      width = w;
      height = h;
      reset();
      releaseImage();
    },
    reset,
    pause() {
      advancing = false;
    },
    renderSample() {
      if (failure) throw failure;
      advancing = true;
      if (!pipelines || submitted || complete >= target) return;
      if (!prepared && geometry) {
        prepared = uploadScene(pipelines.device, sceneMemory, scene, geometry, floor);
        if (prepared) geometry = undefined;
      }
      if (!prepared) return;
      image ??= drawingTargets(pipelines, imageMemory, prepared, width, height);
      if (!guided) prepareGuides(pipelines, prepared, image);
      else submit(pipelines, prepared, image);
    },
    present(view, selected) {
      if (!image || !displayed) throw new Error('The Assembly image is still accumulating.');
      renderer.present(image.filter.filtered, width, height, original, view, selected, helpers);
    },
    dispose() {
      if (owner.signal.aborted) return;
      version++;
      clearTimeout(timer);
      owner.abort();
      releaseScene();
    },
  };
}
