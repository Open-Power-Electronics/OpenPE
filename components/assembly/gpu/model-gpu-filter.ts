/// <reference types="@webgpu/types" />

import type * as THREE from 'three';
import { modelRenderFilter } from '../render/model-render-filter';

const filterColumns = 32;
const filterRows = 4;

// Normals, depth and the running mean stay float32. Albedo and filtered
// radiance are packed half pairs in the integrator's bottom-up coordinates.
export const modelFilterWGSL = /* wgsl */ `
struct Settings {
  inverseProjection: mat4x4f,
  size: vec2f,
  stride: f32,
  colorSigma: f32,
  opticalSigma: f32,
  refinement: f32,
}
@group(0) @binding(0) var<uniform> cfg: Settings;
@group(0) @binding(1) var<storage, read> surface: array<vec4f>;
@group(0) @binding(2) var<storage, read> albedo: array<vec2u>;
@group(0) @binding(3) var<storage, read> mean: array<vec4f>;
@group(0) @binding(4) var<storage, read> source: array<vec2u>;
@group(0) @binding(5) var<storage, read_write> outputImage: array<vec2u>;

fn unpackPixel(p: vec2u) -> vec4f {
  return vec4f(unpack2x16float(p.x), unpack2x16float(p.y));
}
fn readPixel(i: u32) -> vec4f {
  // Match the precision of the other passes without a separate image copy.
  if (cfg.stride==1.0) {return quantizeToF16(mean[i]);}
  return unpackPixel(source[i]);
}
fn at(p: vec2i) -> u32 {
  let q = clamp(p, vec2i(0), vec2i(cfg.size)-1);
  return u32(q.x + q.y*i32(cfg.size.x));
}
// In perspective, moving one pixel at depth d moves d*pitch in the
// view plane. Moving along the centre ray adds slope*deltaDepth.
// Orthographic rays have zero slope and a constant pixel pitch.
struct Footprint { pitch: vec2f, slope: vec2f, depth: f32, perspective: bool }
fn displacement(f: Footprint, offset: vec2i, depth: f32) -> vec3f {
  let dz = depth-f.depth;
  let span = f.pitch*select(1.0,depth,f.perspective);
  return vec3f(vec2f(offset)*span+f.slope*dz,-dz);
}
fn perceptual(radiance: vec3f) -> vec3f {
  let c = max(radiance,vec3f(0.0));
  return c/(1.0+c);
}
fn value(p: vec2i) -> vec3f {
  return perceptual(readPixel(at(p)).rgb);
}
fn kernel(x: i32) -> f32 {
  return select(select(1.0,4.0,abs(x)==1),6.0,x==0);
}
fn edge(p: vec2i, center: vec4f, n: vec3f, paint: vec3f) -> vec4f {
  // A centre ray cannot represent the subpixel coverage of a thin lead.
  // Stop wider passes here and use the original integral for the dense pass.
  if (cfg.stride != 1.0) {return center;}
  let referenceColor = perceptual(center.rgb);
  var weight = mix(1.25,2.0,cfg.refinement);
  let precisionScale = mix(4.0,110.0,cfg.refinement*cfg.refinement);
  var sum = center.rgb*weight;
  for (var j = -1; j<=1; j++) {
    for (var i = -1; i<=1; i++) {
      if (i==0 && j==0) {continue;}
      let k = at(p+vec2i(i,j));
      let c = readPixel(k).rgb;
      let d = perceptual(c)-referenceColor;
      let delta = unpackPixel(albedo[k]).rgb-paint;
      let scale = select(4.0,1.0,dot(n,surface[k].xyz)>0.95 && dot(delta,delta)<0.01);
      let w = exp(-dot(d,d)*precisionScale*scale)*select(0.6,1.0,i==0 || j==0);
      sum += w*c;
      weight += w;
    }
  }
  return vec4f(sum/weight, center.a);
}
fn coherentEdge(p: vec2i, dx: vec3f, dy: vec3f) -> bool {
  let tl = value(p-vec2i(1));
  let br = value(p+vec2i(1));
  let tr = value(p+vec2i(1,-1));
  let bl = value(p+vec2i(-1,1));
  let agreement = 0.5*(dot(dx,tr-tl+br-bl)+dot(dy,br-tr+bl-tl));
  return agreement*cfg.refinement*cfg.refinement>0.015;
}
fn reconstruct(p: vec2i, index: u32) -> vec4f {
  let center = readPixel(index);
  let guide = surface[index];
  if (dot(guide.xyz,guide.xyz)<0.5) {return center;}
  let n = guide.xyz;
  let paint = unpackPixel(albedo[index]);
  let m = cfg.inverseProjection;
  let perspective = m[2].w!=0.0;
  let extent = vec2f(m[0].x,m[1].y);
  let pitch = 2.0*extent/cfg.size;
  let slope = select(vec2f(0.0),(vec2f(p)+0.5)*pitch-extent+m[3].xy,perspective);
  let footprint = Footprint(pitch,slope,guide.w,perspective);
  let pixelSpan = max(abs(pitch.x),abs(pitch.y))*select(1.0,guide.w,perspective);
  let tolerance = max(pixelSpan*mix(1.5,0.6,cfg.refinement),0.00001);
  let crossOffsets = array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
  var local = vec3f(0.0);
  var dx = vec3f(0.0);
  var dy = vec3f(0.0);
  var moment = 0.0;
  for (var i=0u; i<4u; i++) {
    let offset = crossOffsets[i];
    let q = p+offset;
    let k = at(q);
    let g = surface[k];
    let d = unpackPixel(albedo[k]).rgb-paint.rgb;
    if (dot(n,g.xyz)<0.8 ||
        abs(dot(n,displacement(footprint,offset,g.w)))>tolerance ||
        dot(d,d)>mix(0.01,0.004,cfg.refinement)) {
      return edge(p,center,n,paint.rgb);
    }
    let c = value(q);
    dx += f32(offset.x)*c;
    dy += f32(offset.y)*c;
    local += c*0.25;
    moment += dot(c,c)*0.25;
  }
  let variance = max(0.0,moment-dot(local,local));
  if (variance*cfg.refinement*cfg.refinement>0.0025) {
    if ((cfg.stride==1.0 && coherentEdge(p,dx,dy)) ||
        (cfg.stride>1.0 && variance>0.09*dot(local,local))) {
      return edge(p,center,n,paint.rgb);
    }
  }
  let c = perceptual(center.rgb);
  let outlier = smoothstep(2.0,6.0,dot(c-local,c-local)/(variance+0.001));
  let referenceColor = mix(c,local,outlier*(1.0-0.5*cfg.refinement));
  var sum = vec3f(0.0);
  var total = 0.0;
  for (var y = -2; y<=2; y++) {
    for (var x = -2; x<=2; x++) {
      let offset = vec2i(x,y)*i32(cfg.stride);
      let q = p + offset;
      if (any(q<vec2i(0)) || any(q>=vec2i(cfg.size))) {continue;}
      let k = u32(q.x + q.y*i32(cfg.size.x));
      let g = surface[k];
      let other = g.xyz;
      let alignment = dot(n,other);
      if (alignment<0.8) {continue;}
      let disp = displacement(footprint,offset,g.w);
      let z = max(abs(dot(n,disp)),abs(dot(other,disp)))/tolerance;
      let material = unpackPixel(albedo[k]);
      let d = material.rgb-paint.rgb;
      let neighbour = readPixel(k).rgb;
      let delta = perceptual(neighbour)-referenceColor;
      let sigma = mix(cfg.colorSigma,cfg.opticalSigma,max(paint.a,material.a));
      let w = kernel(x)*kernel(y)*pow(alignment,32.0)*
              exp(-z*z-200.0*dot(d,d)-dot(delta,delta)/(2.0*sigma*sigma));
      sum += neighbour*w;
      total += w;
    }
  }
  if (total<=0.0) {return center;}
  return vec4f(sum/total,center.a);
}
@compute @workgroup_size(${filterColumns},${filterRows})
fn filterSurface(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy>=vec2u(cfg.size))) {return;}
  let index = id.y*u32(cfg.size.x)+id.x;
  let c = reconstruct(vec2i(id.xy),index);
  outputImage[index] = vec2u(pack2x16float(c.rg),pack2x16float(c.ba));
}
`;

/** The four passes occupy one command buffer. The accumulation and both
 * surface guides are read-only and never double as filter scratch space. */
export function createModelGPUFilter(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  width: number,
  height: number,
  normalDepth: GPUBuffer,
  albedo: GPUBuffer,
  mean: GPUBuffer,
  keep: (buffer: GPUBuffer) => GPUBuffer,
) {
  const intermediate = (label: string) =>
    keep(
      device.createBuffer({
        label,
        size: width * height * 8,
        usage: GPUBufferUsage.STORAGE,
      }),
    );
  const scratch = intermediate('Assembly reconstruction scratch');
  const filtered = intermediate('Assembly reconstruction');
  const steps = Array.from({ length: 4 }, (_, index) => {
    // The first pass reads only the mean. Later passes alternate the two
    // packed buffers, keeping the read and write bindings disjoint.
    const input = index % 2 === 0 ? filtered : scratch;
    const destination = index % 2 === 0 ? scratch : filtered;
    const uniforms = keep(
      device.createBuffer({
        label: 'Assembly filter settings',
        size: 96,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      }),
    );
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [uniforms, normalDepth, albedo, mean, input, destination].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    });
    return { group, uniforms };
  });
  const packet = new Float32Array(24);
  packet.set([width, height], 16);
  return {
    filtered,
    encode(encoder: GPUCommandEncoder, camera: THREE.Camera, samples: number) {
      packet.set(camera.projectionMatrixInverse.elements);
      for (const [index, step] of steps.entries()) {
        const { stride, colorSigma, opticalSigma, refinement } = modelRenderFilter(samples, index);
        packet.set([stride, colorSigma, opticalSigma, refinement], 18);
        device.queue.writeBuffer(step.uniforms, 0, packet);
        const pass = encoder.beginComputePass({ label: 'Assembly reconstruction ' + index });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, step.group);
        pass.dispatchWorkgroups(Math.ceil(width / filterColumns), Math.ceil(height / filterRows));
        pass.end();
      }
    },
  };
}
