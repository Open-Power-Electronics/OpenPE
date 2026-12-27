/// <reference types="@webgpu/types" />

import * as THREE from 'three';

export const modelVertexSize = 12;
const levels = (width: number, height: number) =>
  1 + Math.floor(Math.log2(Math.max(width, height)));

const mipsWGSL = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}
@vertex
fn vertex(@builtin(vertex_index) id: u32) -> Vertex {
  let p = vec2f(f32((id<<1u)&2u),f32(id&2u));
  return Vertex(vec4f(p*2.0-1.0,0.0,1.0),vec2f(p.x,1.0-p.y));
}
@fragment
fn pixel(v: Vertex) -> @location(0) vec4f {
  return textureSample(source,linear,v.uv);
}
`;

export function modelMipPipeline(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ label: 'Assembly mipmaps', code: mipsWGSL });
  return device.createRenderPipelineAsync({
    label: 'Assembly mipmaps',
    layout: 'auto',
    vertex: { module, entryPoint: 'vertex' },
    fragment: { module, entryPoint: 'pixel', targets: [{ format }] },
  });
}

export function modelMipmaps(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  texture: GPUTexture,
  pipeline: GPURenderPipeline,
  sampler: GPUSampler,
) {
  let previous = texture.createView({ mipLevelCount: 1 });
  for (let i = 1; i < texture.mipLevelCount; i++) {
    const view = texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: previous },
          { binding: 1, resource: sampler },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
    previous = view;
  }
}

export function modelGeometryPacket(geometry: THREE.BufferGeometry) {
  const { position, normal, uv, color } = geometry.attributes;
  if (
    !position ||
    position.itemSize !== 3 ||
    (normal && (normal.count !== position.count || normal.itemSize !== 3)) ||
    (uv && (uv.count !== position.count || uv.itemSize !== 2)) ||
    (color && (color.count !== position.count || ![3, 4].includes(color.itemSize)))
  )
    throw new Error('Unsupported Assembly mesh attributes.');
  const vertices = new Float32Array(position.count * modelVertexSize);
  for (let i = 0, j = 0; i < position.count; i++, j += modelVertexSize) {
    vertices[j] = position.getX(i);
    vertices[j + 1] = position.getY(i);
    vertices[j + 2] = position.getZ(i);
    if (normal) {
      vertices[j + 3] = normal.getX(i);
      vertices[j + 4] = normal.getY(i);
      vertices[j + 5] = normal.getZ(i);
    }
    if (uv) {
      vertices[j + 6] = uv.getX(i);
      vertices[j + 7] = uv.getY(i);
    }
    vertices[j + 8] = color ? color.getX(i) : 1;
    vertices[j + 9] = color ? color.getY(i) : 1;
    vertices[j + 10] = color ? color.getZ(i) : 1;
    vertices[j + 11] = color?.itemSize === 4 ? color.getW(i) : 1;
  }
  return vertices;
}

// A Boolean operand shares its source's vertices. Preserve all three edges
// of every triangle so draw ranges still refer to the same part of the mesh.
export function modelWireframeIndices(geometry: THREE.BufferGeometry, limit: number) {
  const index = geometry.index;
  const count = index?.count ?? geometry.attributes.position.count;
  if (!count || count % 3 || (index && (index.itemSize !== 1 || index.normalized)))
    throw new Error('Unsupported Assembly wireframe indices.');
  if (count * 2 * Uint32Array.BYTES_PER_ELEMENT > limit)
    throw new Error('Assembly wireframe exceeds WebGPU buffer limits.');
  const data = new Uint32Array(count * 2);
  for (let i = 0, j = 0; i < count; i += 3, j += 6) {
    const a = index ? index.array[i] : i;
    const b = index ? index.array[i + 1] : i + 1;
    const c = index ? index.array[i + 2] : i + 2;
    data[j] = data[j + 5] = a;
    data[j + 1] = data[j + 2] = b;
    data[j + 3] = data[j + 4] = c;
  }
  return data;
}

function uploadIndices(device: GPUDevice, data: Uint32Array<ArrayBuffer>, label: string) {
  const buffer = device.createBuffer({
    label,
    size: data.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  try {
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  } catch (error) {
    buffer.destroy();
    throw error;
  }
}

function uploadGeometry(device: GPUDevice, geometry: THREE.BufferGeometry) {
  const { position, normal, uv, color } = geometry.attributes;
  const index = geometry.index;
  const count = index?.count ?? position.count;
  const size = position.count * modelVertexSize * 4;
  if (!size || size > device.limits.maxBufferSize)
    throw new Error('Assembly mesh exceeds WebGPU buffer limits.');
  const packet = modelGeometryPacket(geometry);
  const vertex = device.createBuffer({
    label: 'Assembly vertices',
    size,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  let indices: GPUBuffer | undefined;
  let closed: GPUBuffer | undefined;
  let wire: GPUBuffer | undefined;
  function indexBuffer(loop: boolean) {
    const length = count + Number(loop);
    if (length * 4 > device.limits.maxBufferSize)
      throw new Error('Assembly mesh exceeds WebGPU buffer limits.');
    const ids = new Uint32Array(length);
    if (index) ids.set(index.array);
    else for (let i = 0; i < count; i++) ids[i] = i;
    if (loop) ids[count] = ids[0];
    return uploadIndices(device, ids, loop ? 'Assembly loop' : 'Assembly indices');
  }
  try {
    device.queue.writeBuffer(vertex, 0, packet);
    const records = [position, normal, uv, color, index].map(
      (a) => a && ('data' in a ? a.data.version : a.version),
    );
    return {
      vertex,
      // One pass may bind the same vertices as both an open strip and a
      // closed loop. Neither may retire the other's buffers before submit.
      indices(loop: boolean) {
        if (loop) return (closed ??= indexBuffer(true));
        if (index) return (indices ??= indexBuffer(false));
      },
      wireframe() {
        return (wire ??= uploadIndices(
          device,
          modelWireframeIndices(geometry, device.limits.maxBufferSize),
          'Assembly wireframe',
        ));
      },
      current() {
        const a = geometry.attributes;
        const version = (
          attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null | undefined,
        ) => attr && ('data' in attr ? attr.data.version : attr.version);
        return (
          position === a.position &&
          normal === a.normal &&
          uv === a.uv &&
          color === a.color &&
          index === geometry.index &&
          records[0] === version(position) &&
          records[1] === version(normal) &&
          records[2] === version(uv) &&
          records[3] === version(color) &&
          records[4] === version(index)
        );
      },
      destroy() {
        vertex.destroy();
        indices?.destroy();
        closed?.destroy();
        wire?.destroy();
      },
    };
  } catch (error) {
    vertex.destroy();
    throw error;
  }
}

export type ModelGPUGeometry = ReturnType<typeof uploadGeometry>;

/** Caches follow Three's resource lifetime, not camera state. A CAD edit can
 * dispose of one mesh while other objects still reuse their original buffers. */
export function createModelGPUResources(
  device: GPUDevice,
  mip: GPURenderPipeline,
  srgbMip: GPURenderPipeline,
  mapsLayout: GPUBindGroupLayout,
) {
  const meshes = new Map<THREE.BufferGeometry, ModelGPUGeometry>();
  const images = new Map<
    THREE.Texture,
    { texture: GPUTexture; version: number; view: GPUTextureView }
  >();
  const pairs = new WeakMap<GPUTextureView, WeakMap<GPUTextureView, GPUBindGroup>>();
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
  });
  const blank = device.createTexture({
    size: [1, 1],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  device.queue.writeTexture({ texture: blank }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
  const white = blank.createView();
  function dropMesh({ target }: { target: THREE.BufferGeometry }) {
    target.removeEventListener('dispose', dropMesh);
    meshes.get(target)?.destroy();
    meshes.delete(target);
  }
  function dropImage({ target }: { target: THREE.Texture }) {
    target.removeEventListener('dispose', dropImage);
    images.get(target)?.texture.destroy();
    images.delete(target);
  }
  function image(entry: THREE.Texture | null, colour: boolean): GPUTextureView {
    if (!entry) return white;
    const cached = images.get(entry);
    if (cached?.version === entry.version) return cached.view;
    if (cached) dropImage({ target: entry });
    const data = entry instanceof THREE.DataTexture;
    const source = entry.image as HTMLCanvasElement;
    if (
      !source ||
      !(data || entry instanceof THREE.CanvasTexture) ||
      entry.channel !== 0 ||
      entry.format !== THREE.RGBAFormat ||
      entry.type !== THREE.UnsignedByteType ||
      entry.wrapS !== THREE.ClampToEdgeWrapping ||
      entry.wrapT !== THREE.ClampToEdgeWrapping ||
      entry.mapping !== THREE.UVMapping ||
      entry.colorSpace !== (colour ? THREE.SRGBColorSpace : THREE.NoColorSpace) ||
      (data && (entry.flipY || !(entry.image.data instanceof Uint8Array)))
    )
      throw new Error('Unsupported WebGPU viewport map.');
    const { width, height } = source;
    if (!width || !height || Math.max(width, height) > device.limits.maxTextureDimension2D)
      throw new Error('Assembly texture exceeds WebGPU device limits.');
    const texture = device.createTexture({
      label: colour ? 'Assembly artwork' : 'Assembly relief',
      size: [width, height],
      format: colour ? 'rgba8unorm-srgb' : 'rgba8unorm',
      mipLevelCount: entry.generateMipmaps ? levels(width, height) : 1,
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    });
    try {
      if (data) {
        const pixels = entry.image.data as Uint8Array;
        if (!(pixels.buffer instanceof ArrayBuffer))
          throw new Error('Unsupported Assembly texture storage.');
        device.queue.writeTexture(
          { texture },
          new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
          { bytesPerRow: width * 4 },
          [width, height],
        );
      } else {
        device.queue.copyExternalImageToTexture({ source, flipY: entry.flipY }, { texture }, [
          width,
          height,
        ]);
      }
      if (texture.mipLevelCount > 1) {
        const encoder = device.createCommandEncoder();
        modelMipmaps(device, encoder, texture, colour ? srgbMip : mip, sampler);
        device.queue.submit([encoder.finish()]);
      }
      const view = texture.createView();
      images.set(entry, { texture, version: entry.version, view });
      entry.addEventListener('dispose', dropImage);
      return view;
    } catch (error) {
      texture.destroy();
      throw error;
    }
  }
  return {
    sampler,
    mesh(geometry: THREE.BufferGeometry) {
      const cached = meshes.get(geometry);
      if (cached?.current()) return cached;
      if (cached) dropMesh({ target: geometry });
      const uploaded = uploadGeometry(device, geometry);
      meshes.set(geometry, uploaded);
      geometry.addEventListener('dispose', dropMesh);
      return uploaded;
    },
    maps(map: THREE.Texture | null, detail: THREE.Texture | null) {
      const base = image(map, true),
        normal = image(detail, false);
      let lookup = pairs.get(base);
      if (!lookup) pairs.set(base, (lookup = new WeakMap()));
      let pair = lookup.get(normal);
      if (!pair) {
        pair = device.createBindGroup({
          layout: mapsLayout,
          entries: [
            { binding: 0, resource: sampler },
            { binding: 1, resource: base },
            { binding: 2, resource: normal },
          ],
        });
        lookup.set(normal, pair);
      }
      return pair;
    },
    dispose() {
      for (const target of meshes.keys()) dropMesh({ target });
      for (const target of images.keys()) dropImage({ target });
      blank.destroy();
    },
  };
}
