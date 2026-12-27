import { labelHalfHeight } from './labels';
import { maskRows, zoneDashLength, zoneDashPeriod } from './geometry';

// Each strip draws a triangle or a quad with premultiplied sRGB. Pixel
// expansion is in the vertex shader so subpixel lines survive deep zoom-out.
// Local distances and stroke widths stay in mm at every display scale.
export const vectorWGSL = /* wgsl */ `
struct Camera {
  view: vec4f,
  pixel: vec4f,
  clips: array<vec4f, ${maskRows}>,
  inks: array<vec4f, ${maskRows}>,
}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var labels: texture_2d<f32>;
@group(0) @binding(2) var filterLabels: sampler;
fn trianglePoint(id: u32, bounds: vec4f, last: vec2f) -> vec2f {
  return select(select(bounds.xy,bounds.zw,id==1u),last,id>=2u);
}
fn clipPosition(point: vec2f) -> vec4f {
  let ndc = (point-camera.view.xy)/camera.view.zw * 2.0 - 1.0;
  return vec4f(ndc.x,-ndc.y,0,1);
}
// A stationary fill needs no interpolated attributes or per-fragment
// contour lookup. Track previews reuse its buffer with the masked entry.
@vertex fn solidVertex(
  @builtin(vertex_index) id: u32,
  @location(0) bounds: vec4f,
  @location(1) params: vec3f,
) -> @builtin(position) vec4f {
  return clipPosition(trianglePoint(id,bounds,params.xy));
}
@fragment fn solidFragment() -> @location(0) vec4f {
  let ink = camera.inks[0];
  return vec4f(ink.rgb,1) * ink.a;
}
struct Masked {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) slot: f32,
  @location(2) @interpolate(flat) ink: vec4f,
}
@vertex fn maskedVertex(
  @builtin(vertex_index) id: u32,
  @location(0) bounds: vec4f,
  @location(1) params: vec3f,
) -> Masked {
  let point = trianglePoint(id,bounds,params.xy);
  return Masked(clipPosition(point),point,params.z,camera.inks[u32(params.z)]);
}
@fragment fn maskedFragment(in: Masked) -> @location(0) vec4f {
  var coverage = 1.0;
  if (in.slot>0.0 && in.slot<=camera.clips[0].x) {
    coverage = copperMask(in.local,in.slot,max(camera.pixel.x,camera.pixel.y));
  }
  return vec4f(in.ink.rgb,1) * (coverage*in.ink.a);
}
struct Varyings {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) shape: vec4f,
  @location(2) @interpolate(flat) ink: vec4f,
}
@vertex fn vertex(
  @builtin(vertex_index) vertexId: u32,
  @location(0) bounds: vec4f,
  @location(1) params: vec4f,
  @location(2) ink: vec4f
) -> Varyings {
  var out: Varyings;
  let corner = vec2f(f32(vertexId&1u),f32(vertexId>>1u))*2.0-1.0;
  let view = camera.view;
  var point: vec2f;
  out.shape = vec4f(bounds.zw,params.zw);
  out.ink = ink;
  out.local = vec2f(0);
  if (params.w == -1) {
    // In a mixed batch the fourth vertex repeats the third, ending the strip.
    point = trianglePoint(vertexId,bounds,params.xy);
    out.local = point;
  } else if (params.w == -2) {
    point = view.xy + (corner*0.5 + 0.5)*view.zw;
    out.local = point;
    out.shape = vec4f(camera.pixel.zw,0,-2);
  } else if (params.w == -4) {
    let offset = corner * vec2f(params.z, ${labelHalfHeight});
    point = bounds.xy + mat2x2f(bounds.zw,vec2f(-bounds.w,bounds.z))*offset;
    // A negative atlas centre reverses U for rear-side lettering.
    out.local = abs(params.xy + offset) / vec2f(textureDimensions(labels, 0));
    out.shape.x = log2(max(camera.pixel.x,camera.pixel.y)/length(bounds.zw));
  } else {
    var extent = bounds.zw + max(0.0,params.w);
    var offset = vec2f(0);
    if (params.w == -3) {
      // Bound the sweep in bisector coordinates. A shallow bend should not
      // rasterize the entire disk that contains its supporting circle.
      let end = vec2f(cos(params.z),sin(params.z));
      let halfWidth = bounds.z * (1.0 - end.x) * 0.5;
      offset.x = bounds.z - halfWidth;
      extent = vec2f(halfWidth,bounds.z * select(1.0,end.y,end.x > 0.0)) + bounds.w;
      out.shape = vec4f(-bounds.z,end,bounds.w);
    }
    let local = offset + corner*(extent + max(camera.pixel.x,camera.pixel.y));
    out.local = local;
    point = bounds.xy + mat2x2f(params.xy,vec2f(-params.y,params.x))*local;
  }
  out.position = clipPosition(point);
  return out;
}

fn insideEdges(p: vec2f, first: f32, end: f32) -> bool {
  var inside = false;
  for (var i=u32(first); i<u32(end); i++) {
    let e = camera.clips[i];
    if ((e.y>p.y)!=(e.w>p.y) && p.x < (e.z-e.x)*(p.y-e.y)/(e.w-e.y)+e.x) {
      inside = !inside;
    }
  }
  return inside;
}
fn copperMask(p: vec2f, slot: f32, aa: f32) -> f32 {
  let board = camera.clips[0];
  if (slot>board.x) {return 1.0;}
  let zone = camera.clips[u32(slot)];
  if (zone.x==0.0) {return 1.0;}
  if (!insideEdges(p,board.y,board.z) || !insideEdges(p,zone.x,zone.y)) {return 0.0;}
  var coverage = 1.0;
  for (var i=u32(zone.y); i<u32(zone.z); i+=2u) {
    let line = camera.clips[i];
    let v = line.zw-line.xy;
    let u = p-line.xy;
    let t = clamp(dot(u,v)/max(dot(v,v),1e-20),0.0,1.0);
    let d = length(u-v*t)-camera.clips[i+1u].x;
    coverage = min(coverage,clamp(0.5+d/aa,0.0,1.0));
  }
  return coverage;
}
// Integral of the on/off pattern, including pixels spanning several dashes.
fn dashInk(x: f32) -> f32 {
  let cycles = floor(x / ${zoneDashPeriod});
  return cycles * ${zoneDashLength} + min(${zoneDashLength}, x - cycles * ${zoneDashPeriod});
}
@fragment fn fragment(in: Varyings) -> @location(0) vec4f {
  let s = in.shape;
  let aa = max(camera.pixel.x, camera.pixel.y);
  var coverage = 1.0;
  if (s.w == -1 && s.z>0.0) {
    coverage = copperMask(in.local,s.z,aa);
  } else if (s.w == -5) {
    let x = in.local.x + s.x;
    let phase = fract((x+s.z)/${zoneDashPeriod})*${zoneDashPeriod};
    let left = phase + max(-0.5*aa,-x);
    let right = phase + min(0.5*aa,2.0*s.x-x);
    let along = clamp((dashInk(right)-dashInk(left))/aa,0.0,1.0);
    let across = clamp(0.5+(s.y-abs(in.local.y))/aa,0.0,min(1.0,2.0*s.y/aa));
    coverage = along * across;
  } else if (s.w == -4) {
    coverage = textureSampleLevel(labels, filterLabels, in.local, s.x).r;
  } else if (s.w == -2) {
    let d = length((fract(in.local/s.x+0.5)-0.5)*s.x) - s.y;
    coverage = clamp(0.5 - d/aa, 0.0, min(1.0, 3.141593*s.y*s.y/(aa*aa)));
  } else if (s.w >= 0 && s.x < 0) {
    let p = vec2f(in.local.x,abs(in.local.y));
    let d = select(abs(length(p)+s.x),length(p+s.x*s.yz),p.y*s.y>p.x*s.z);
    coverage = clamp(0.5 - (d-s.w)/aa,0.0,min(1.0,2.0*s.w/aa));
  } else if (s.w >= 0) {
    let q = abs(in.local) - s.xy + s.z;
    let d = length(max(q,vec2f(0))) + min(max(q.x,q.y),0.0) - s.z;
    let distanceToEdge = select(d, abs(d)-s.w, s.w>0);
    let thickness = select(min(s.x,s.y),s.w,s.w>0);
    coverage = clamp(0.5 - distanceToEdge/aa, 0.0, min(1.0, 2.0*thickness/aa));
  }
  return vec4f(in.ink.rgb,1) * (coverage*in.ink.a);
}`;
