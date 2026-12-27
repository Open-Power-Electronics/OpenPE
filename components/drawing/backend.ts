/// <reference types="@webgpu/types" />

import { DrawingBatch } from './batch';
import {
  changedRange,
  instanceFloats,
  triangleFloats,
  maskRows,
  samplingFringe,
  type DrawingData,
} from './geometry';
import { atlasHeight, atlasLevels, atlasWidth, type LabelUpload } from './labels';
import { vectorWGSL } from './shaders';

type Floats = Float32Array<ArrayBuffer>;
type DrawingLayer = (pass: GPURenderPassEncoder) => void;
export type DrawingTarget = {
  readonly previous?: DrawingData;
  /** Return true when the draw count or the retained instance bytes changed. */
  upload: (drawing: DrawingData) => boolean;
  layer: (camera: Floats, count: number, mask?: Floats) => DrawingLayer;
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
const inkOffset = 32 + maskRows * 16;
// An ordinary artwork pass can also turn out to be all triangles. Copper
// arrives in its final layout and never needs this conversion.
function retainDrawing(drawing: DrawingData): DrawingData {
  const src = drawing.instances;
  if (drawing.fill || drawing.verticesPerInstance !== 3 || !src.length) return drawing;
  for (let i = 0; i < src.length; i += instanceFloats) {
    if (
      src[i + 6] !== 0 ||
      src[i + 8] !== src[8] ||
      src[i + 9] !== src[9] ||
      src[i + 10] !== src[10] ||
      src[i + 11] !== src[11]
    )
      return drawing;
  }
  const instances = new Float32Array((src.length / instanceFloats) * triangleFloats);
  for (let i = 0, j = 0; i < src.length; i += instanceFloats)
    for (let k = 0; k < triangleFloats; k++) instances[j++] = src[i + k];
  return { ...drawing, instances, fill: { colors: src.slice(8, 12), uniform: true } };
}

// Clip against the physical raster, including the pan margin and any shared
// zoom surface. Keep native order and mask indices. Small gaps cost less as
// invisible vertices than an extra command. At most four draws per layer.
function drawInstances(
  pass: GPURenderPassEncoder,
  drawing: DrawingData,
  pose: Floats,
  count: number,
) {
  const { bounds, origin, verticesPerInstance } = drawing;
  if (!bounds?.regionSize || !bounds.regions || !(pose[2] > 0 && pose[3] > 0)) {
    pass.draw(verticesPerInstance, count);
    return;
  }
  const { regions, regionSize } = bounds;
  // Cover subpixel expansion and float32 rounding far from the layer origin.
  const padding =
    samplingFringe(pose[4], pose[5]) +
    Math.max(Math.abs(pose[0]), Math.abs(pose[1]), pose[2], pose[3]) * 2 ** -21;
  const left = origin.x + pose[0] - padding;
  const top = origin.y + pose[1] - padding;
  const right = origin.x + pose[0] + pose[2] + padding;
  const bottom = origin.y + pose[1] + pose[3] + padding;
  if (
    bounds.x >= left &&
    bounds.y >= top &&
    bounds.x + bounds.width <= right &&
    bounds.y + bounds.height <= bottom
  ) {
    pass.draw(verticesPerInstance, count);
    return;
  }
  const gap = Math.max(128, count / 4);
  let start = -1;
  let end = 0;
  for (let i = 0, index = 0; i < regions.length && index < count; i += 4, index += regionSize) {
    if (
      regions[i] > right ||
      regions[i + 1] > bottom ||
      regions[i + 2] < left ||
      regions[i + 3] < top
    )
      continue;
    if (start < 0) start = index;
    else if (index - end >= gap) {
      pass.draw(verticesPerInstance, end - start, 0, start);
      start = index;
    }
    end = Math.min(count, index + regionSize);
  }
  if (start >= 0) pass.draw(verticesPerInstance, end - start, 0, start);
}

/** One device, shader module and queue per visible drawing, including all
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
    const createPipeline = (fill?: 'solid' | 'masked') =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: {
          module,
          entryPoint: fill ? `${fill}Vertex` : 'vertex',
          buffers: [
            {
              arrayStride: fill ? triangleFloats * 4 : stride,
              stepMode: 'instance',
              attributes: fill
                ? [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x3' },
                  ]
                : [0, 1, 2].map((shaderLocation) => ({
                    shaderLocation,
                    offset: shaderLocation * 16,
                    format: 'float32x4' as const,
                  })),
            },
          ],
        },
        fragment: {
          module,
          entryPoint: fill ? `${fill}Fragment` : 'fragment',
          targets: [{ format, blend: { color: blend, alpha: blend } }],
        },
        primitive: { topology: 'triangle-strip' },
      });
    const [pipeline, solidPipeline, maskedPipeline] = await Promise.all([
      createPipeline(),
      createPipeline('solid'),
      createPipeline('masked'),
    ]);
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
          size: inkOffset + maskRows * 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        let boundView: GPUTextureView | undefined;
        let group: GPUBindGroup;
        const fillGroups: { solid?: GPUBindGroup; masked?: GPUBindGroup } = {};
        let buffer: GPUBuffer | undefined;
        let previous: DrawingData | undefined;
        // Keep private copies. A caller may reuse a mutable view or preview
        // array, and a fresh array may contain exactly the last frame.
        let lastPose: Floats | undefined;
        let lastMask: Floats | undefined;
        const updateUniform = (at: number, saved: Floats | undefined, data: Floats) => {
          const { start, end } = changedRange(saved, data);
          if (start === end) return saved;
          device.queue.writeBuffer(camera, at + start * 4, data, start, end - start);
          if (!saved || saved.length < data.length) return data.slice();
          saved.set(data);
          return saved;
        };
        // A shared pass still uses each layer's own local origin and buffers.
        const layer = (pose: Floats, count: number, mask?: Floats): DrawingLayer => {
          if (!buffer || !previous?.instances.length) throw new Error('Missing drawing batch.');
          const drawing = previous;
          const vertices = buffer;
          lastPose = updateUniform(0, lastPose, pose);
          if (mask) lastMask = updateUniform(32, lastMask, mask);
          else if (lastMask) {
            device.queue.writeBuffer(camera, 32, clearMask);
            lastMask = undefined;
          }
          return (pass) => {
            if (drawing.fill) {
              const key = mask || !drawing.fill.uniform ? 'masked' : 'solid';
              const fill = key === 'masked' ? maskedPipeline : solidPipeline;
              fillGroups[key] ??= device.createBindGroup({
                layout: fill.getBindGroupLayout(0),
                entries: [{ binding: 0, resource: { buffer: camera } }],
              });
              pass.setPipeline(fill);
              pass.setBindGroup(0, fillGroups[key]);
            } else {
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
              pass.setPipeline(pipeline);
              pass.setBindGroup(0, group);
            }
            pass.setVertexBuffer(0, vertices);
            drawInstances(pass, drawing, pose, count);
          };
        };
        return {
          layer,
          get previous() {
            return previous;
          },
          upload(drawing) {
            const retained = retainDrawing(drawing);
            const data = retained.instances;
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
            const switched = !!retained.fill !== !!previous?.fill;
            const colors = retained.fill?.colors;
            let recolored = retained.fill?.uniform !== previous?.fill?.uniform;
            if (colors) {
              const { start, end } = changedRange(previous?.fill?.colors, colors);
              if (end > start) {
                device.queue.writeBuffer(camera, inkOffset + start * 4, colors, start, end - start);
                recolored = true;
              }
            }
            const { start, end } = changedRange(switched ? undefined : previous?.instances, data);
            if (end > start) device.queue.writeBuffer(buffer, start * 4, data, start, end - start);
            const changed = recolored || end > start || previous?.instances.length !== data.length;
            previous = retained;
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
