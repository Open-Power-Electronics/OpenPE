/// <reference types="@webgpu/types" />

import { DrawingBatch } from './batch';
import { changedRange, instanceFloats, maskRows, type DrawingData } from './geometry';
import { atlasHeight, atlasLevels, atlasWidth, type LabelUpload } from './labels';
import { vectorWGSL } from './shaders';

type Floats = Float32Array<ArrayBuffer>;
type DrawingLayer = (pass: GPURenderPassEncoder) => void;
export type DrawingTarget = {
  /** Return true when the draw count or the retained instance bytes changed. */
  upload: (drawing: DrawingData) => boolean;
  layer: (camera: Floats, count: number) => DrawingLayer;
  draw: (camera: Floats, count: number, mask?: Floats, underlays?: DrawingLayer[]) => void;
  dispose: () => void;
};
export type DrawingBackend = {
  Batch: typeof DrawingBatch;
  maxSize: number;
  uploadLabels: LabelUpload;
  target: (canvas: HTMLCanvasElement) => DrawingTarget;
  submit: () => void;
  dispose: () => void;
};
const stride = instanceFloats * Float32Array.BYTES_PER_ELEMENT;
const clearMask = new Float32Array(4);

/** One device, shader pipeline and queue per visible drawing, including all
 * physical layer passes. No adapter preferences or unsafe feature switches. */
export async function openWebGPU(fail: (deviceLost: boolean) => void): Promise<DrawingBackend> {
  const gpu = navigator.gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter.');
  const device = await adapter.requestDevice({ label: 'OpenPE 2D' });
  let encoder: GPUCommandEncoder | undefined;
  let disposed = false;
  const dispose = () => {
    disposed = true;
    device.destroy();
  };
  try {
    const format = gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: vectorWGSL });
    const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vertex',
        buffers: [
          {
            arrayStride: stride,
            stepMode: 'instance',
            attributes: [0, 1, 2].map((shaderLocation) => ({
              shaderLocation,
              offset: shaderLocation * 16,
              format: 'float32x4' as const,
            })),
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fragment',
        targets: [{ format, blend: { color: blend, alpha: blend } }],
      },
      primitive: { topology: 'triangle-strip' },
    });
    // The shared pipeline needs a binding even for drawings with no GPU text.
    const labelTexture = (full: boolean) =>
      device.createTexture({
        size: full ? [atlasWidth, atlasHeight] : [1, 1],
        mipLevelCount: full ? atlasLevels : 1,
        format: 'r8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    let labels: GPUTexture | undefined;
    let labelView = labelTexture(false).createView();
    const labelFilter = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
    });
    device.lost.then(() => {
      if (!disposed) fail(true);
    });
    device.addEventListener('uncapturederror', (event) => {
      event.preventDefault();
      if (!disposed) fail(false);
    });
    return {
      Batch: DrawingBatch,
      maxSize: device.limits.maxTextureDimension2D,
      dispose,
      uploadLabels(level, x, y, width, height, pixels) {
        if (!labels) {
          labels = labelTexture(true);
          labelView = labels.createView();
        }
        device.queue.writeTexture(
          { texture: labels, mipLevel: level, origin: [x, y] },
          pixels,
          { bytesPerRow: width },
          [width, height],
        );
      },
      submit() {
        if (!encoder) return;
        device.queue.submit([encoder.finish()]);
        encoder = undefined;
      },
      target(canvas) {
        const context = canvas.getContext('webgpu');
        if (!context) throw new Error('WebGPU presentation is unavailable.');
        context.configure({ device, format, alphaMode: 'premultiplied' });
        const camera = device.createBuffer({
          size: 32 + maskRows * 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        let boundView: GPUTextureView | undefined;
        let group: GPUBindGroup;
        let buffer: GPUBuffer | undefined;
        let previous: DrawingData | undefined;
        let masked = false;
        // A shared pass still uses each layer's own local origin and buffers.
        const layer = (pose: Floats, count: number, mask?: Floats): DrawingLayer => {
          if (!buffer || !previous?.instances.length) throw new Error('Missing drawing batch.');
          const { verticesPerInstance } = previous;
          const vertices = buffer;
          device.queue.writeBuffer(camera, 0, pose);
          if (mask || masked) device.queue.writeBuffer(camera, 32, mask ?? clearMask);
          masked = !!mask;
          return (pass) => {
            if (boundView !== labelView) {
              group = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [
                  { binding: 0, resource: { buffer: camera } },
                  { binding: 1, resource: labelView },
                  { binding: 2, resource: labelFilter },
                ],
              });
              boundView = labelView;
            }
            pass.setBindGroup(0, group);
            pass.setVertexBuffer(0, vertices);
            pass.draw(verticesPerInstance, count);
          };
        };
        return {
          layer,
          upload(drawing) {
            const data = drawing.instances;
            const limit = device.limits.maxBufferSize;
            if (data.byteLength > limit)
              throw new Error('Drawing exceeds the WebGPU vertex buffer limit.');
            if (!buffer || buffer.size < data.byteLength) {
              // Keep static layers tight. Leave bounded room for repeated appends.
              const spare = buffer ? Math.min(data.byteLength / 4, 64 * 1024) : 0;
              buffer?.destroy();
              buffer = device.createBuffer({
                size: Math.min(limit, Math.max(256, data.byteLength + spare)),
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
              });
              previous = undefined;
            }
            const { start, end } = changedRange(previous?.instances, data);
            if (end > start) device.queue.writeBuffer(buffer, start * 4, data, start, end - start);
            const changed = end > start || previous?.instances.length !== data.length;
            previous = drawing;
            return changed;
          },
          draw(pose, count, mask, underlays) {
            const paint = layer(pose, count, mask);
            encoder ??= device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
              colorAttachments: [
                {
                  view: context.getCurrentTexture().createView(),
                  clearValue: [0, 0, 0, 0],
                  loadOp: 'clear',
                  storeOp: 'store',
                },
              ],
            });
            pass.setPipeline(pipeline);
            if (underlays) for (const draw of underlays) draw(pass);
            paint(pass);
            pass.end();
          },
          dispose() {
            previous = undefined;
            buffer?.destroy();
            camera.destroy();
            context.unconfigure();
          },
        };
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
