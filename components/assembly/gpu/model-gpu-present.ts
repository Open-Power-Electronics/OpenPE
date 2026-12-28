/// <reference types="@webgpu/types" />
import { MODEL_RENDER_MAX_DIMENSION, modelRenderExposure } from '../render/model-render-filter';

export const modelGPUOutput = /* wgsl */ `
fn displayColor(linear: vec3f) -> vec3f {
  let c = max(linear,vec3f(0.0));
  return select(1.055*pow(c,vec3f(1.0/2.4))-0.055,12.92*c,c<=vec3f(0.0031308));
}
// Apply Khronos PBR Neutral only to studio output.
fn studioColor(linear: vec3f) -> vec3f {
  let exposed = max(linear,vec3f(0.0))*${modelRenderExposure};
  let x = min(exposed.r,min(exposed.g,exposed.b));
  let c = exposed-select(0.04,x*(1.0-6.25*x),x<0.08);
  let peak = max(c.r,max(c.g,c.b));
  if(peak < 0.76){return displayColor(c);}
  let white = 1.0-0.0576/(peak-0.52);
  let saturation = 1.0/(0.15*(peak-white)+1.0);
  return displayColor(mix(vec3f(white),c*(white/peak),saturation));
}
`;
const triangle = /* wgsl */ `
@vertex
fn screen(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((id<<1u)&2u),f32(id&2u));
  return vec4f(p*2.0-1.0,0.0,1.0);
}
`;

// The compute camera has a bottom-left image origin. Do the one vertical
// inversion here, after the last operation in scene-linear coordinates.
export const modelPresentWGSL = /* wgsl */ `
${triangle}
${modelGPUOutput}
@group(0) @binding(0) var<uniform> size: vec4f;
@group(0) @binding(1) var<storage, read> image: array<vec2u>;

fn readPixel(p: vec2i) -> vec3f {
  let q = clamp(p,vec2i(0),vec2i(size.xy)-1);
  let c = image[u32(q.x+q.y*i32(size.x))];
  return vec3f(unpack2x16float(c.x),unpack2x16float(c.y).x);
}
fn cubic(t: f32) -> vec4f {
  let s = t*t;
  return vec4f(-0.5*t+s-0.5*t*s,1.0-2.5*s+1.5*t*s,
               0.5*t+2.0*s-1.5*t*s,-0.5*s+0.5*t*s);
}
fn magnify(p: vec2f) -> vec3f {
  let origin = vec2i(floor(p));
  let u = cubic(fract(p.x));
  let v = cubic(fract(p.y));
  var low = vec3f(65504.0);
  var high = vec3f(0.0);
  var color = vec3f(0.0);
  for(var j=0; j<4; j++){
    for(var i=0; i<4; i++){
      let c = readPixel(origin+vec2i(i,j)-1);
      if (i>0 && i<3 && j>0 && j<3) {
        low = min(low,c);
        high = max(high,c);
      }
      color += c*u[i]*v[j];
    }
  }
  return clamp(color,low,high);
}
fn area(p: vec2f, footprint: vec2f) -> vec3f {
  let start = (p-0.5)*footprint;
  let end = start+footprint;
  // Fractional footprints above 2x can straddle four texels on either axis.
  let first = floor(start);
  let taps = vec2i(ceil(end)-first);
  var sum = vec3f(0.0);
  for(var y=0; y<taps.y; y++){
    for(var x=0; x<taps.x; x++){
      let cell = first+vec2f(f32(x),f32(y));
      let overlap = max(vec2f(0.0),min(end,cell+1.0)-max(start,cell));
      sum += readPixel(vec2i(cell))*overlap.x*overlap.y;
    }
  }
  return sum/(footprint.x*footprint.y);
}
@fragment
fn resolveColor(@builtin(position) point: vec4f) -> @location(0) vec4f {
  let footprint = size.xy/size.zw;
  let p = vec2f(point.x,size.w-point.y);
  var linear: vec3f;
  if (all(size.xy==size.zw)) {
    linear = readPixel(vec2i(p));
  } else if (any(footprint<vec2f(1.0))) {
    let source = p*footprint-0.5;
    if (max(size.z,size.w) > ${MODEL_RENDER_MAX_DIMENSION}.0) {
      // Keep very large native viewports on a bounded four-tap reconstruction.
      let q = vec2i(floor(source));
      let f = fract(source);
      linear = mix(mix(readPixel(q),readPixel(q+vec2i(1,0)),f.x),
                   mix(readPixel(q+vec2i(0,1)),readPixel(q+vec2i(1)),f.x),f.y);
    } else {
      linear = magnify(source);
    }
  } else {
    linear = area(p,footprint);
  }
  return vec4f(studioColor(linear),1.0);
}
`;

export const modelOutlineWGSL = /* wgsl */ `
${triangle}
@group(0) @binding(0) var mask: texture_2d<f32>;
@group(0) @binding(1) var<uniform> radius: f32;

fn readMask(p: vec2i) -> f32 {
  return textureLoad(mask,clamp(p,vec2i(0),vec2i(textureDimensions(mask))-1),0).r;
}
@fragment
fn outline(@builtin(position) point: vec4f) -> @location(0) vec4f {
  let p = vec2i(point.xy);
  let center = readMask(p);
  var edge = 0.0;
  let width = i32(ceil(radius));
  for (var y = -width; y<=width; y++) {
    for (var x = -width; x<=width; x++) {
      let d = vec2i(x,y);
      let coverage = clamp(radius+0.6-length(vec2f(d)),0.0,1.0);
      edge = max(edge,abs(readMask(p+d)-center)*coverage);
    }
  }
  return vec4f(vec3f(82.0,139.0,255.0)/255.0,edge);
}
`;

export const modelGPUAlpha: GPUBlendState = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
};

export function modelScreenPipeline(device: GPUDevice, format: GPUTextureFormat, outline: boolean) {
  const label = outline ? 'Assembly visible selection' : 'Assembly linear resolve';
  const module = device.createShaderModule({
    label,
    code: outline ? modelOutlineWGSL : modelPresentWGSL,
  });
  return device.createRenderPipelineAsync({
    label,
    layout: 'auto',
    vertex: { module, entryPoint: 'screen' },
    fragment: {
      module,
      entryPoint: outline ? 'outline' : 'resolveColor',
      targets: [{ format, blend: outline ? modelGPUAlpha : undefined }],
    },
  });
}

export function modelScreenPass(
  encoder: GPUCommandEncoder,
  device: GPUDevice,
  target: GPUTextureView,
  pipeline: GPURenderPipeline,
  overlay: boolean,
  resources: GPUBindingResource[],
) {
  const pass = encoder.beginRenderPass({
    label: overlay ? 'Assembly annotation' : 'Assembly image',
    colorAttachments: [{ view: target, loadOp: overlay ? 'load' : 'clear', storeOp: 'store' }],
  });
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: resources.map((resource, binding) => ({ binding, resource })),
    }),
  );
  pass.draw(3);
  pass.end();
}
