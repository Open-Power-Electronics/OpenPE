import { modelGPUOutput } from './model-gpu-present';
import { modelRenderFloorScale } from '../render/model-render-floor';

// The editable and physical views use the same vertex format and the same
// camera. Projection matrices remain Three's OpenGL matrices for picking.
export const modelFrameWords = 96;
export const modelPaintWords = 68;
export const modelRasterWGSL = /* wgsl */ `
${modelGPUOutput}
const pi = 3.14159265359;
struct Frame {
  viewProjection: mat4x4f,
  eye: vec4f,
  viewAxis: vec4f,
  viewport: vec4f,
  light: vec4f,
  sky: vec4f,
  ground: vec4f,
  lightSpace: mat4x4f,
  center: vec4f,
  receiver: vec4f,
  floorPaint: vec4f,
  paper: vec4f,
  boxes: array<vec4f,3>,
  energy: array<vec4f,3>,
}
struct Paint {
  world: mat4x4f,
  normal: mat3x3f,
  tint: vec4f,
  emission: vec4f,
  finish: vec4f,
  optics: vec4f,
  flags: vec4f,
  maps: vec4f,
  mapU: vec4f,
  mapV: vec4f,
  detailU: vec4f,
  detailV: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> paints: array<Paint>;
@group(1) @binding(0) var linearSampler: sampler;
@group(1) @binding(1) var colorMap: texture_2d<f32>;
@group(1) @binding(2) var reliefMap: texture_2d<f32>;
@group(2) @binding(0) var occluders: texture_depth_2d;
@group(2) @binding(1) var coverage: texture_2d<f32>;

struct Vertex {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec4f,
}
struct Fragment {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) tint: vec4f,
  @location(4) @interpolate(flat) slot: u32,
}
fn project(v: Vertex, slot: u32, matrix: mat4x4f) -> Fragment {
  let obj=paints[slot];
  let world=obj.world*vec4f(v.position,1.0);
  let clip=matrix*world;
  let p=vec4f(clip.xy,(clip.z+clip.w)*0.5,clip.w);
  let tint=select(vec4f(1.0),v.color,obj.flags.z>0.0);
  return Fragment(p,world.xyz,obj.normal*v.normal,v.uv,tint,slot);
}
@vertex
fn vertex(v: Vertex,@builtin(instance_index) slot: u32) -> Fragment {
  return project(v,slot,frame.viewProjection);
}
@vertex
fn point(v: Vertex,@builtin(vertex_index) id: u32) -> Fragment {
  let offsets=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),
                             vec2f(-1,-1),vec2f(1,1),vec2f(-1,1));
  let slot=id/6u;
  var f=project(v,slot,frame.viewProjection);
  let scale=paints[slot].optics.w*frame.viewport.z*f.clip.w/frame.viewport.xy;
  f.clip+=vec4f(offsets[id%6u]*scale,0.0,0.0);
  return f;
}
@vertex
fn lightVertex(v: Vertex,@builtin(instance_index) slot: u32) -> Fragment {
  return project(v,slot,frame.lightSpace);
}
fn paintColor(v: Fragment) -> vec4f {
  let paint=paints[v.slot];
  let p=vec3f(v.uv,1.0);
  let uv=vec2f(dot(paint.mapU.xyz,p),dot(paint.mapV.xyz,p));
  let t=textureSample(colorMap,linearSampler,uv);
  return paint.tint*v.tint*select(vec4f(1.0),t,paint.maps.x>0.0);
}
fn eyeDirection(p: vec3f) -> vec3f {
  return select(normalize(frame.eye.xyz-p),frame.viewAxis.xyz,frame.viewport.w>0.5);
}
fn face(v: Fragment, front: bool) -> vec3f {
  let flatN=cross(dpdy(v.world),dpdx(v.world));
  if (paints[v.slot].flags.y>0.0 || dot(v.normal,v.normal)<1e-12) {
    return normalize(flatN);
  }
  return normalize(v.normal)*select(-1.0,1.0,front);
}
fn materialNormal(v: Fragment, front: bool) -> vec3f {
  let m=paints[v.slot];
  let n=face(v,front);
  let uv=vec3f(v.uv,1.0);
  let q=vec2f(dot(m.detailU.xyz,uv),dot(m.detailV.xyz,uv));
  let a=dpdx(q);
  let b=dpdy(q);
  let u=cross(dpdy(v.world),n);
  let w=cross(n,dpdx(v.world));
  let offset=textureSample(reliefMap,linearSampler,q).xyz*2.0-1.0;
  if (m.maps.y==0.0) {return n;}
  let t=u*a.x+w*b.x;
  let bitangent=u*a.y+w*b.y;
  let scale=-inverseSqrt(max(1e-16,max(dot(t,t),dot(bitangent,bitangent))));
  return normalize(n*offset.z+(t*offset.x*m.maps.z+bitangent*offset.y*m.maps.w)*scale);
}
@fragment
fn selection(v: Fragment) -> @location(0) vec4f {
  let base=paintColor(v);
  if (base.a<=0.0 || base.a<paints[v.slot].optics.z) {discard;}
  return vec4f(paints[v.slot].emission.w,0.0,0.0,1.0);
}
// Direct GGX and the editor's hemisphere. Unlit ink, axes, sketch controls,
// highlighted faces and points all retain the authored sRGB display colour.
@fragment
fn edit(v: Fragment,@builtin(front_facing) front: bool) -> @location(0) vec4f {
  let base=paintColor(v);
  let m=paints[v.slot];
  let n=face(v,front);
  if (base.a<m.optics.z || base.a<=0.0) {discard;}
  var color=base.rgb;
  var alpha=select(1.0,base.a,m.finish.w>0.0);
  if (m.flags.x==0.0) {
    let l=frame.light.xyz;
    let eye=eyeDirection(v.world);
    let halfDir=normalize(l+eye);
    let nv=clamp(dot(n,eye),0.0001,1.0);
    let nl=clamp(dot(n,l),0.0,1.0);
    let nh=clamp(dot(n,halfDir),0.0,1.0);
    let vh=clamp(dot(eye,halfDir),0.0,1.0);
    let rough=clamp(m.finish.x,0.0525,1.0);
    let a2=rough*rough*rough*rough;
    let d=nh*nh*(a2-1.0)+1.0;
    let distribution=a2/max(1e-8,pi*d*d);
    let vis=0.5/max(1e-6,nl*sqrt(nv*nv*(1.0-a2)+a2)+nv*sqrt(nl*nl*(1.0-a2)+a2));
    let f0=mix(vec3f(0.04),base.rgb,m.finish.y);
    let f=f0+(1.0-f0)*pow(1.0-vh,5.0);
    let sky=mix(frame.ground.xyz,frame.sky.xyz,0.5+0.5*n.y);
    let direct=frame.light.w*nl;
    color=base.rgb*(1.0-m.finish.y)*(sky+direct)/pi+direct*distribution*vis*f+m.emission.xyz;
    // Approximate clear acrylic in the editor without sampling the framebuffer.
    // Transmit more detail face-on and keep the reflected rim at glancing angles.
    if (m.optics.y>0.0 && alpha<1.0) {
      let fresnel=m.optics.x+(1.0-m.optics.x)*pow(1.0-nv,5.0);
      let clear=m.optics.y*(1.0-alpha);
      alpha*=1.0-clear*(1.0-fresnel);
      let reflected=reflect(-eye,n);
      let room=mix(frame.ground.xyz,frame.sky.xyz,0.5+0.5*reflected.y);
      color=mix(color,base.rgb*room/pi,clear*fresnel);
    }
  }
  let rgb=displayColor(color)*select(1.0,alpha,m.finish.w>1.0);
  return vec4f(rgb,alpha);
}

@fragment
fn shadow(v: Fragment) -> @location(0) vec4f {
  let alpha=paintColor(v).a;
  if(alpha<paints[v.slot].optics.z || alpha<=0.0) {discard;}
  let h=max(0.0,(v.world.z-frame.receiver.x)/frame.center.w);
  let contact=1.0-smoothstep(0.001,0.023,h);
  let high=smoothstep(0.033,0.12,h);
  return vec4f(contact,1.0-contact-high,high,1.0);
}
fn floorVisibility(uv: vec2f) -> f32 {
  var shade=textureSampleLevel(coverage,linearSampler,uv,2.25).r+
            textureSampleLevel(coverage,linearSampler,uv,4.35).g;
  let d=vec2f(0.012);
  let a=vec2f(d.x,-d.y);
  shade+=0.25*(textureSampleLevel(coverage,linearSampler,uv+d,5.9).b+
               textureSampleLevel(coverage,linearSampler,uv-d,5.9).b+
               textureSampleLevel(coverage,linearSampler,uv+a,5.9).b+
               textureSampleLevel(coverage,linearSampler,uv-a,5.9).b);
  return 1.0-clamp(shade,0.0,1.0);
}
fn floorFade(q:vec2f) -> f32 {
  return smoothstep(1.0,9.0,dot(q,q));
}
fn floorReflection(world:vec3f,ray:vec3f,rough:f32) -> vec3f {
  let distanceToFloor=(world.z-frame.receiver.x)/max(-ray.z,0.001);
  let p=world+ray*distanceToFloor;
  let side=abs(p.xy-frame.center.xy)-frame.receiver.yz;
  let width=max(frame.center.w*0.012,rough*distanceToFloor);
  let exposed=smoothstep(-width,width,max(side.x,side.y));
  let uv=(frame.lightSpace*vec4f(p,1.0)).xy*vec2f(0.5,-0.5)+0.5;
  var visible=1.0;
  if (all(uv>vec2f(0.0)) && all(uv<vec2f(1.0))) {visible=floorVisibility(uv);}
  var lit=vec3f(0.18,0.195,0.215)*frame.paper.w;
  for(var i=0u;i<3u;i++){
    let box=frame.boxes[i];
    let energy=frame.energy[i];
    let delta=box.xyz-p;
    let l=normalize(delta);
    let area=box.w*energy.w;
    let solid=area/(dot(delta,delta)+area*0.38)*max(dot(l,normalize(box.xyz-frame.center.xyz)),0.0);
    lit+=energy.rgb*(solid*max(l.z,0.0)*select(1.0,visible,i==0u)/pi);
  }
  let paint=mix(lit*frame.floorPaint.rgb,frame.paper.rgb,floorFade((p.xy-frame.center.xy)/frame.center.w));
  return mix(vec3f(0.06,0.067,0.075),paint,exposed);
}
fn lightDepth(uv:vec2f)->f32{
  let size=vec2i(textureDimensions(occluders));
  return textureLoad(occluders,clamp(vec2i(uv*vec2f(size)),vec2i(0),size-1),0);
}
fn keyVisibility(p:vec3f,incidence:f32,receiver:bool)->f32 {
  let uvw=(frame.lightSpace*vec4f(p,1.0)).xyz*vec3f(0.5,-0.5,0.5)+0.5;
  let a=dpdx(uvw);
  let b=dpdy(uvw);
  let det=a.x*b.y-a.y*b.x;
  var slope=vec2f(0.0);
  if(abs(det)>1e-10){slope=vec2f(a.z*b.y-b.z*a.y,a.x*b.z-b.x*a.z)/det;}
  if (any(uvw<vec3f(0.0))||any(uvw>vec3f(1.0))||incidence<0.035) {return 1.0;}
  if(receiver){return floorVisibility(uvw.xy);}
  let stepSize=frame.receiver.w;
  let depth=uvw.z-stepSize*(0.65+1.6*(1.0-incidence));
  var gap=0.0;
  var weight=0.0;
  var axis=vec2f(1.0,0.0);
  let turn=mat2x2f(-0.73737,0.67549,-0.67549,-0.73737);
  for (var i=0;i<8;i++){
    let d=axis*(stepSize*f32(i)*1.6);
    let z=lightDepth(uvw.xy+d);
    let testDepth=depth+dot(slope,d);
    if(z<testDepth){gap+=testDepth-z;weight+=1.0;}
    axis=turn*axis;
  }
  if(weight==0.0){return 1.0;}
  let radius=clamp(0.36*gap/weight,1.25*stepSize,0.033);
  var visible=0.0;
  for (var i=0;i<16;i++){
    let d=axis*(radius*sqrt((f32(i)+0.5)/16.0));
    visible+=step(depth+dot(slope,d),lightDepth(uvw.xy+d));
    axis=turn*axis;
  }
  return visible/16.0;
}
@fragment
fn live(v:Fragment,@builtin(front_facing) front:bool) -> @location(0) vec4f {
  let m=paints[v.slot];
  let base=paintColor(v);
  let n=materialNormal(v,front);
  let receiver=m.flags.w>0.0;
  let key=keyVisibility(v.world,dot(n,normalize(frame.boxes[0].xyz-v.world)),receiver);
  if (base.a<m.optics.z||base.a<=0.0){discard;}
  let eye=eyeDirection(v.world);
  let r=reflect(-eye,n);
  let nv=clamp(dot(n,eye),0.0,1.0);
  let rough=clamp(m.finish.x,0.05,1.0);
  let metal=m.finish.y;
  let f0=mix(vec3f(m.optics.x),base.rgb,metal);
  let f=f0+(1.0-f0)*pow(1.0-nv,5.0);
  let matte=base.rgb*(1.0-metal)*(1.0-f0);
  let bounce=(vec3f(0.19,0.21,0.24)+vec3f(0.12,0.12,0.13)*max(n.z,0.0))*frame.paper.w;
  var room=mix(vec3f(0.22,0.21,0.20),vec3f(0.38,0.43,0.50),0.5+r.z*0.5)*frame.paper.w;
  if (metal>0.0 && r.z<0.0 && v.world.z>frame.receiver.x) {
    let w=smoothstep(0.0,0.5,metal)*smoothstep(0.0,0.2,-r.z);
    room=mix(room,floorReflection(v.world,r,rough),w);
  }
  var color=matte*bounce+f*room;
  for (var i=0u;i<3u;i++){
    let box=frame.boxes[i];
    let energy=frame.energy[i];
    let delta=box.xyz-v.world;
    let l=normalize(delta);
    let nl=max(dot(n,l),0.0);
    let shadowAmount=select(mix(0.64,1.0,key),key,i==0u);
    let axis=normalize(box.xyz-frame.center.xyz);
    let right=normalize(cross(axis,vec3f(0.0,0.0,1.0)));
    let up=cross(right,axis);
    let halfSize=vec2f(box.w,energy.w)*0.5;
    let area=box.w*energy.w;
    let solid=area/(dot(delta,delta)+area*0.38)*max(dot(l,axis),0.0);
    let wrap=clamp((dot(n,l)+0.125)/1.125,0.0,1.0);
    color+=matte*energy.rgb*(solid*wrap*shadowAmount/pi);
    let facing=dot(axis,r);
    let offset=r*(dot(delta,axis)/max(facing,0.001))-delta;
    let edge=abs(vec2f(dot(offset,right),dot(offset,up)))-halfSize;
    let dist=max(edge.x,edge.y)/frame.center.w;
    let softness=0.035+rough*rough*1.35;
    let reflection=1.0-smoothstep(-softness,softness,dist);
    let coat=1.0-smoothstep(-0.13,0.13,dist);
    let specular=f*reflection/(1.0+rough*rough*9.0)+0.04*m.finish.z*coat;
    color+=energy.rgb*specular*shadowAmount*smoothstep(0.01,0.2,facing)*smoothstep(0.0,0.15,nl);
  }
  if(receiver){color=mix(color,frame.paper.rgb,floorFade((v.uv-0.5)*${modelRenderFloorScale}.0));}
  let alpha=base.a*(1.0-min(0.65,m.optics.y)*(1.0-pow(1.0-nv,5.0)));
  return vec4f(studioColor(color+m.emission.rgb),alpha);
}
`;
