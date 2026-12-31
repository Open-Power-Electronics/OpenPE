/// <reference types="@webgpu/types" />

import * as THREE from 'three';
import {
  createModelPipelines,
  modelDepthFormat,
  modelSampleCount,
  type ModelRasterPass,
} from './model-gpu-pipelines';
import { createModelGPUResources, modelMipmaps, modelMipPipeline } from './model-gpu-resources';
import { modelFrameWords, modelPaintWords } from './model-gpu-shader';
import { modelScreenPass, modelScreenPipeline } from './model-gpu-present';
import { modelDraws, modelLighting, modelShadowSize, writeModelPaint } from './model-gpu-scene';

export async function createModelRaster(
  device: GPUDevice,
  format: GPUTextureFormat,
  canvas: HTMLCanvasElement,
  opening = false,
) {
  const pipelines = createModelPipelines(device, format);
  // A speculative failure is evicted and retried by the real scene under
  // its normal timeout. Do not delay the viewport for unused variants.
  if (opening) void pipelines.prepareEditor().catch(() => undefined);
  const [mip, srgbMip, outline, resolve] = await Promise.all([
    modelMipPipeline(device, 'rgba8unorm'),
    modelMipPipeline(device, 'rgba8unorm-srgb'),
    modelScreenPipeline(device, format, true),
    modelScreenPipeline(device, format, false),
  ]);
  const resources = createModelGPUResources(device, mip, srgbMip, pipelines.maps);
  function uniform(label: string, size: number) {
    return device.createBuffer({
      label,
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }
  const cameraData = uniform('Assembly camera', modelFrameWords * 4);
  const outputSize = uniform('Assembly output', 16);
  const radius = uniform('Assembly edge width', 16);
  const normalMatrix = new THREE.Matrix3();
  let slots: GPUBuffer | undefined;
  let slotData = new Float32Array(0);
  let frameGroup: GPUBindGroup;
  let dpr = 1;
  let width = 0,
    height = 0;
  let depth: GPUTexture | undefined;
  let colour: GPUTexture | undefined;
  let maskMS: GPUTexture | undefined;
  let mask: GPUTexture | undefined;
  let shadowDepth: GPUTexture | undefined;
  let coverage: GPUTexture | undefined;
  let lightGroup: GPUBindGroup | undefined;
  function reset() {
    depth?.destroy();
    colour?.destroy();
    mask?.destroy();
    maskMS?.destroy();
    depth = colour = mask = maskMS = undefined;
  }
  function releaseLight() {
    shadowDepth?.destroy();
    coverage?.destroy();
    coverage = shadowDepth = lightGroup = undefined;
  }
  function attachment(label: string, type: GPUTextureFormat, multisample = true) {
    return device.createTexture({
      label,
      size: [width, height],
      format: type,
      sampleCount: multisample ? modelSampleCount : 1,
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT | (multisample ? 0 : GPUTextureUsage.TEXTURE_BINDING),
    });
  }
  function resize(scale: number) {
    dpr = scale;
    if (width === canvas.width && height === canvas.height) return;
    if (Math.max(canvas.width, canvas.height) > device.limits.maxTextureDimension2D)
      throw new Error('Assembly viewport exceeds the WebGPU texture limit.');
    reset();
    width = canvas.width;
    height = canvas.height;
  }
  function lights() {
    if (lightGroup) return;
    const size: [number, number] = [modelShadowSize, modelShadowSize];
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    shadowDepth = device.createTexture({
      label: 'Assembly shadow map',
      size,
      format: modelDepthFormat,
      usage,
    });
    coverage = device.createTexture({
      label: 'Assembly contact shadows',
      size,
      format: 'rgba8unorm',
      mipLevelCount: 7,
      usage,
    });
    lightGroup = device.createBindGroup({
      layout: pipelines.shadows,
      entries: [
        { binding: 0, resource: shadowDepth.createView() },
        { binding: 1, resource: coverage.createView() },
      ],
    });
  }
  function reserve(count: number) {
    if (slots && count * modelPaintWords <= slotData.length) return;
    const limit = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
    const bytes = Math.max(1, count) * modelPaintWords * 4;
    if (bytes > limit) throw new Error('Assembly paint table exceeds device storage.');
    const size = Math.min(limit, Math.max(16384, 2 ** Math.ceil(Math.log2(bytes))));
    slots?.destroy();
    slotData = new Float32Array(size / 4);
    slots = device.createBuffer({
      label: 'Assembly paints',
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    frameGroup = device.createBindGroup({
      layout: pipelines.records,
      entries: [
        { binding: 0, resource: { buffer: cameraData } },
        { binding: 1, resource: { buffer: slots } },
      ],
    });
  }

  function draw(
    kind: ModelRasterPass,
    scene: THREE.Scene,
    camera: THREE.Camera,
    target?: GPUTextureView,
    bounds?: THREE.Box3,
    selected?: readonly THREE.Object3D[],
    hidden?: readonly THREE.Object3D[],
  ) {
    scene.updateMatrixWorld();
    if (!camera.parent) camera.updateMatrixWorld();
    const items = modelDraws(scene, camera, kind, selected, hidden);
    reserve(items.length);
    device.queue.writeBuffer(
      cameraData,
      0,
      modelLighting(scene, camera, width, height, dpr, bounds),
    );
    const encoder = device.createCommandEncoder({ label: 'Assembly ' + kind });
    const shadow = kind === 'shadow';
    const selection = kind === 'selection';
    if (shadow) lights();
    else {
      depth ??= attachment('Assembly depth', modelDepthFormat);
      if (selection) {
        maskMS ??= attachment('Assembly selection MSAA', 'rgba8unorm');
        mask ??= attachment('Assembly selection', 'rgba8unorm', false);
      } else colour ??= attachment('Assembly colour', format);
    }
    const attachmentTexture = shadow ? coverage! : selection ? maskMS! : colour!;
    const background =
      (kind === 'live' || kind === 'edit') && scene.background instanceof THREE.Color
        ? scene.background.clone().convertLinearToSRGB()
        : undefined;
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: attachmentTexture.createView({ mipLevelCount: 1 }),
          resolveTarget: shadow ? undefined : selection ? mask!.createView() : target,
          loadOp: 'clear',
          storeOp: shadow ? 'store' : 'discard',
          clearValue: background ? [background.r, background.g, background.b, 1] : [0, 0, 0, 0],
        },
      ],
      depthStencilAttachment: {
        view: (shadow ? shadowDepth! : depth!).createView(),
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: shadow ? 'store' : 'discard',
      },
    });
    pass.setBindGroup(0, frameGroup);
    if (kind === 'live') pass.setBindGroup(2, lightGroup!);
    let currentPipeline: GPURenderPipeline | undefined;
    let currentMap: GPUBindGroup | undefined;
    let currentGeometry: ReturnType<typeof resources.mesh> | undefined;
    let currentIndex: GPUBuffer | undefined;
    let triangles = 0,
      calls = 0,
      first = 0;
    // The vertex shader indexes the ordered paint table by instance. Points
    // already use instancing for their billboards and keep one draw per range.
    const flush = (end: number) => {
      if (first === end) return;
      const { primitive, start, count } = items[first];
      if (primitive === 'points') pass.draw(6, count, first * 6, start);
      else if (currentIndex) pass.drawIndexed(count, end - first, start, 0, first);
      else pass.draw(count, end - first, start, first);
      calls++;
      first = end;
    };
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const { object, material, primitive, start, count } = item;
      writeModelPaint(slotData, i * modelPaintWords, item, normalMatrix);
      if (primitive === 'triangles') triangles += Math.floor(count / 3);
      const head = items[first];
      const sameRange =
        first !== i &&
        primitive !== 'points' &&
        primitive === head.primitive &&
        start === head.start &&
        count === head.count;
      const loop = object instanceof THREE.LineLoop;
      if (
        sameRange &&
        object.geometry === head.object.geometry &&
        loop === (head.object instanceof THREE.LineLoop) &&
        material === head.material &&
        item.mirrored === head.mirrored
      )
        continue;
      const pipeline = pipelines.get(kind, primitive, material, item.mirrored);
      const geometry = resources.mesh(object.geometry);
      const indices = primitive === 'wireframe' ? geometry.wireframe() : geometry.indices(loop);
      const maps = resources.maps(
        material.map,
        kind === 'live' && material instanceof THREE.MeshStandardMaterial
          ? material.normalMap
          : null,
      );
      // Different colours or transforms can share bindings. Never reorder
      // transparent draws or cross a change of pipeline, range or buffers.
      if (
        sameRange &&
        currentPipeline === pipeline &&
        currentGeometry === geometry &&
        currentIndex === indices &&
        currentMap === maps
      )
        continue;
      flush(i);
      if (currentPipeline !== pipeline) pass.setPipeline((currentPipeline = pipeline));
      if (currentMap !== maps) pass.setBindGroup(1, (currentMap = maps));
      if (currentGeometry !== geometry) {
        currentGeometry = geometry;
        pass.setVertexBuffer(0, geometry.vertex);
      }
      if (indices && indices !== currentIndex) pass.setIndexBuffer(indices, 'uint32');
      currentIndex = indices;
    }
    flush(items.length);
    pass.end();
    if (items.length)
      device.queue.writeBuffer(slots!, 0, slotData, 0, items.length * modelPaintWords);
    if (shadow) modelMipmaps(device, encoder, coverage!, mip, resources.sampler);
    if (selection) {
      device.queue.writeBuffer(radius, 0, new Float32Array([Math.max(1, dpr)]));
      modelScreenPass(encoder, device, target!, outline, true, [
        mask!.createView(),
        { buffer: radius },
      ]);
    }
    device.queue.submit([encoder.finish()]);
    return { calls, triangles };
  }
  return {
    resize,
    draw,
    releaseLight,
    prepare: pipelines.prepare,
    // Fit, frustum tests and the first draw all need these same immutable
    // buffers. Upload without a swap-chain texture or a hidden render pass.
    prepareGeometry(root: THREE.Object3D) {
      root.traverseVisible((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points))
          return;
        const geometry = object.geometry;
        if (!geometry.attributes.position?.count) return;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (!geometry.boundingSphere) geometry.computeBoundingSphere();
        resources.mesh(geometry);
      });
    },
    prepareStudio: pipelines.prepareStudio,
    resolve(target: GPUTextureView, buffer: GPUBuffer, w: number, h: number) {
      const encoder = device.createCommandEncoder({ label: 'Assembly presentation' });
      device.queue.writeBuffer(outputSize, 0, new Float32Array([w, h, width, height]));
      modelScreenPass(encoder, device, target, resolve, false, [
        { buffer: outputSize },
        { buffer },
      ]);
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      releaseLight();
      reset();
      cameraData.destroy();
      outputSize.destroy();
      radius.destroy();
      slots?.destroy();
      resources.dispose();
    },
  };
}
