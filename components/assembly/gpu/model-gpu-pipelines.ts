/// <reference types="@webgpu/types" />
import * as THREE from 'three';
import { modelGPUAlpha } from './model-gpu-present';
import { modelVertexSize } from './model-gpu-resources';
import { modelRasterWGSL } from './model-gpu-shader';

export type ModelRasterPass = 'edit' | 'live' | 'shadow' | 'selection';
export type ModelPrimitive = 'triangles' | 'wireframe' | 'lines' | 'strip' | 'points';
export const modelSampleCount = 4;
export const modelDepthFormat = 'depth24plus';
const multiply: GPUBlendState = {
  color: { srcFactor: 'dst', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'zero', dstFactor: 'one' },
};

export function modelPrimitive(object: THREE.Object3D, material: THREE.Material): ModelPrimitive {
  if (object instanceof THREE.Points) return 'points';
  if (object instanceof THREE.LineSegments) return 'lines';
  if (object instanceof THREE.Line) return 'strip';
  if (material instanceof THREE.MeshBasicMaterial && material.wireframe) return 'wireframe';
  return 'triangles';
}

/** Keep variants independent of CAD ids and paint colours. Only fixed
 * pipeline state can create a new entry. Object transforms live in storage. */
export function createModelPipelines(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ label: 'Assembly viewport', code: modelRasterWGSL });
  const all = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const fragment = GPUShaderStage.FRAGMENT;
  const records = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: all, buffer: { type: 'uniform' } },
      { binding: 1, visibility: all, buffer: { type: 'read-only-storage' } },
    ],
  });
  const maps = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: fragment, sampler: {} },
      { binding: 1, visibility: fragment, texture: {} },
      { binding: 2, visibility: fragment, texture: {} },
    ],
  });
  const shadows = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: fragment, texture: { sampleType: 'depth' } },
      { binding: 1, visibility: fragment, texture: {} },
    ],
  });
  const basicLayout = device.createPipelineLayout({ bindGroupLayouts: [records, maps] });
  const liveLayout = device.createPipelineLayout({ bindGroupLayouts: [records, maps, shadows] });
  const variants = new Map<string, GPURenderPipeline>();
  const pending = new Map<string, Promise<void>>();
  function select(
    kind: ModelRasterPass,
    primitive: ModelPrimitive,
    m: THREE.Material,
    mirrored: boolean,
    compile: boolean,
  ) {
    if (primitive === 'wireframe') primitive = 'lines';
    const triangles = primitive === 'triangles';
    const shadow = kind === 'shadow';
    const mask = kind === 'selection';
    const physical = m instanceof THREE.MeshPhysicalMaterial;
    const transparent = m.transparent || (physical && m.transmission > 0);
    const blend =
      shadow || mask || !transparent
        ? undefined
        : m.blending === THREE.MultiplyBlending
          ? multiply
          : modelGPUAlpha;
    const depth = shadow || mask || m.depthTest;
    const write = shadow || mask || (kind === 'live' ? !transparent : m.depthWrite && depth);
    const side = shadow || !triangles ? THREE.DoubleSide : m.side;
    const bias = triangles && !shadow && m.polygonOffset;
    const slope = bias ? m.polygonOffsetFactor : 0;
    const offset = bias ? Math.round(m.polygonOffsetUnits) : 0;
    const flip = triangles && !shadow && mirrored;
    const key =
      kind +
      primitive +
      Number(flip) +
      side +
      Number(depth) +
      Number(write) +
      (blend === multiply ? 'm' : blend ? 'a' : 'o') +
      slope +
      ':' +
      offset;
    const ready = variants.get(key);
    if (ready) return ready;
    const warming = pending.get(key);
    if (compile && warming) return warming;
    const point = primitive === 'points';
    const desc: GPURenderPipelineDescriptor = {
      label: 'Assembly ' + key,
      layout: kind === 'live' ? liveLayout : basicLayout,
      vertex: {
        module,
        entryPoint: point ? 'point' : shadow ? 'lightVertex' : 'vertex',
        buffers: [
          {
            arrayStride: modelVertexSize * 4,
            stepMode: point ? 'instance' : 'vertex',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x2' },
              { shaderLocation: 3, offset: 32, format: 'float32x4' },
            ],
          },
        ],
      },
      primitive: {
        topology:
          primitive === 'lines'
            ? 'line-list'
            : primitive === 'strip'
              ? 'line-strip'
              : 'triangle-list',
        stripIndexFormat: primitive === 'strip' ? 'uint32' : undefined,
        cullMode: side === THREE.DoubleSide ? 'none' : side === THREE.BackSide ? 'front' : 'back',
        frontFace: flip ? 'cw' : 'ccw',
      },
      fragment: {
        module,
        entryPoint: kind,
        targets: [{ format: shadow || mask ? 'rgba8unorm' : format, blend }],
      },
      multisample: { count: shadow ? 1 : modelSampleCount },
      depthStencil: {
        format: modelDepthFormat,
        depthWriteEnabled: write,
        depthCompare: depth ? 'less-equal' : 'always',
        depthBias: offset,
        depthBiasSlopeScale: slope,
      },
    };
    if (compile) {
      const job = device
        .createRenderPipelineAsync(desc)
        .then((p) => {
          variants.set(key, p);
        })
        .finally(() => {
          pending.delete(key);
        });
      pending.set(key, job);
      return job;
    }
    const pipeline = device.createRenderPipeline(desc);
    variants.set(key, pipeline);
    return pipeline;
  }
  return {
    records,
    maps,
    shadows,
    // PCB faces, package bodies, mask, print and line work use these edit
    // states. Link them while the worker computes the actual board. The
    // ordinary scene traversal still checks every material before drawing.
    async prepareEditor() {
      const state = new THREE.MeshBasicMaterial();
      const triangles = () => select('edit', 'triangles', state, false, true);
      try {
        const jobs = [triangles()];
        state.transparent = true;
        jobs.push(triangles());
        state.side = THREE.DoubleSide;
        state.transparent = false;
        jobs.push(triangles());
        state.transparent = true;
        state.depthWrite = false;
        jobs.push(triangles(), select('edit', 'lines', state, false, true));
        state.blending = THREE.MultiplyBlending;
        jobs.push(triangles());
        state.blending = THREE.NormalBlending;
        state.polygonOffset = true;
        state.polygonOffsetFactor = state.polygonOffsetUnits = -1;
        jobs.push(triangles());
        await Promise.all(jobs);
      } finally {
        state.dispose();
      }
    },
    // Link the common studio states without retaining meshes, compiling a
    // tracer or allocating shadow maps. Unusual sides, winding and offsets
    // still go through the actual physical scene's prepare() call.
    async prepareStudio() {
      const state = new THREE.MeshStandardMaterial();
      try {
        const jobs = [select('shadow', 'triangles', state, false, true)];
        for (const side of [THREE.FrontSide, THREE.DoubleSide] as const) {
          state.side = side;
          for (const alpha of [false, true]) {
            state.transparent = alpha;
            jobs.push(select('live', 'triangles', state, false, true));
          }
        }
        await Promise.all(jobs);
      } finally {
        state.dispose();
      }
    },
    prepare(scene: THREE.Scene, kind: ModelRasterPass) {
      const jobs = new Set<Promise<void>>();
      scene.updateMatrixWorld();
      scene.traverseVisible((object) => {
        if (!(
          object instanceof THREE.Mesh ||
          object instanceof THREE.Points ||
          object instanceof THREE.Line
        ))
          return;
        const mirrored = object.matrixWorld.determinant() < 0;
        for (const m of Array.isArray(object.material) ? object.material : [object.material]) {
          const p = select(kind, modelPrimitive(object, m), m, mirrored, true);
          if (p instanceof Promise) jobs.add(p);
        }
      });
      return Promise.all(jobs);
    },
    get(kind: ModelRasterPass, primitive: ModelPrimitive, m: THREE.Material, mirrored: boolean) {
      return select(kind, primitive, m, mirrored, false) as GPURenderPipeline;
    },
  };
}
