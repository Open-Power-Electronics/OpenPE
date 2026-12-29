// Dispatch whole groups across the scene, keeping neighbouring rays in a
// single 32-invocation group even when several submissions share a sample.
export const traceColumns = 4;
export const traceRows = 8;

// Linear-light, offscreen compute integrator. Storage layouts match the pinned
// worker packet in model-render-triangles.ts and the material upload below.
export const studioComputeShader = /* wgsl */ `
struct Panel {
  center: vec4f,
  right: vec4f,
  up: vec4f,
  emission: vec4f,
}
struct Frame {
  world: mat4x4f,
  inverseProjection: mat4x4f,
  size: vec4u,
  batch: vec4u,
  background: vec4f,
  floorFrame: vec4f,
  floorPaint: vec4f,
  lights: array<Panel,3>,
}
struct Node { low:vec3f, linkA:u32, high:vec3f, linkB:u32 }
struct Triangle { base:vec3f, a:u32, u:vec3f, b:u32, v:vec3f, c:u32 }
struct Vertex { normal:vec3f, material:u32, tint:vec4f, uv:vec2f, blockerSide:f32, acrylic:f32 }
struct Material {
  base:vec4f,
  finish:vec4f,
  optics:vec4f,
  flags:vec4f,
  emission:vec4f,
  specular:vec4f,
  colorU:vec4f, colorV:vec4f,
  normalU:vec4f, normalV:vec4f,
}
struct Ray { origin:vec3f, direction:vec3f }
struct Hit { distance:f32, index:u32, uv:vec2f }
const PI=3.14159265359;
const miss=0xffffffffu;
const blocked=0xfffffffeu;
const distant=1e20;

@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<storage,read> nodes:array<Node>;
@group(0) @binding(2) var<storage,read> triangles:array<Triangle>;
@group(0) @binding(3) var<storage,read> vertices:array<Vertex>;
@group(0) @binding(4) var<storage,read> materials:array<Material>;
@group(0) @binding(5) var smoothFilter:sampler;
@group(0) @binding(6) var paintMaps:texture_2d_array<f32>;
@group(0) @binding(7) var reliefMaps:texture_2d_array<f32>;
@group(0) @binding(8) var studioSky:texture_2d<f32>;
@group(0) @binding(9) var<storage,read_write> mean:array<vec4f>;
@group(0) @binding(10) var<storage,read_write> pixels:array<vec2u>;

fn hash(raw:u32)->u32 {
  var h=raw;
  h=(h^(h>>16u))*0x7feb352du;
  h=(h^(h>>15u))*0x846ca68bu;
  return h^(h>>16u);
}
fn random(seed:u32)->f32 {
  return f32(hash(seed)>>8u)*(1.0/16777216.0);
}
// A Cranley-Patterson rotation per pixel and dimension keeps the sample
// sequences decorrelated across neighbouring fragments and successive bounces.
fn pair(seed:u32, sampleId:u32)->vec2f{
  return fract(vec2f(random(seed),random(seed+1u))+f32(sampleId)*vec2f(0.754877666,0.569840296));
}
// A digitally shifted 2D Sobol net. The six-bit Pascal transform gives
// the second coordinate for a 64-sample block. Every power-of-two prefix
// covers both axes evenly, including the first eight samples of thin ink.
fn cameraJitter(seed:u32,sequence:u32)->vec2f{
  let x=sequence&63u;
  var y=x^((x>>1u)&0x15u);
  y^=(y>>2u)&0x33u;
  y^=y>>4u;
  // Odd multiplication permutes every low-bit prefix before reversal,
  // breaking up diagonal alignments without losing the strata.
  let bits=reverseBits(vec2u(x*5u,y))^vec2u(hash(seed+31u),hash(seed+32u));
  return vec2f(bits>>vec2u(8u))*(1.0/16777216.0);
}
fn unit(v:vec3f)->vec3f { return v*inverseSqrt(max(1e-28,dot(v,v))); }
fn epsilon(p:vec3f)->f32 {
  return 0.00004+max(max(abs(p.x),abs(p.y)),abs(p.z))*0.00000032;
}

fn intersect(ray:Ray,maximum:f32,shadow:bool)->Hit{
  let d=ray.direction;
  let inv=vec3f(1.0)/select(d,vec3f(1e-20),abs(d)<vec3f(1e-20));
  var best=Hit(maximum,miss,vec2f(0.0));
  var nearest=distant;
  var cutoff=maximum;
  // The tree partitions low centres first. Approach the higher parts of
  // the board first on downward rays. Keep shadows in forward order.
  let backwards=!shadow && d.z<0.0;
  var i=0u;
  let total=arrayLength(&nodes);
  while (i<total) {
    let node=nodes[i];
    let a=(node.low-ray.origin)*inv;
    let b=(node.high-ray.origin)*inv;
    let hi=max(a,b);
    let lo=min(a,b);
    let enter=max(0.0,max(lo.x,max(lo.y,lo.z)));
    let leave=min(cutoff,min(hi.x,min(hi.y,hi.z)));
    let within=leave>=enter;
    // See threadStudioNodes. Each branch carries the forward escape, the
    // right child and the reverse escape without enlarging the 32-byte node.
    let branch=node.linkA>node.linkB;
    let first=node.linkA>>11u;
    let second=node.linkB>>11u;
    let back=(node.linkA&0x7ffu)|((node.linkB&0x7ffu)<<11u);
    let forward=select(i+1u,i+1u+2u*first,branch && !within);
    let reverse=select(back,i+2u+2u*second,branch && within);
    i=select(forward,reverse,backwards);
    if(!within || branch){continue;}
    let start=first|((second&0x30000u)<<4u);
    let count=second&0xffffu;
    for(var j=start;j<start+count;j++){
      let tri=triangles[j];
      let p=cross(d,tri.v);
      let det=dot(tri.u,p);
      let delta=ray.origin-tri.base;
      let q=cross(delta,tri.u);
      // Share a guarded reciprocal and reject all three coordinates
      // together so adjacent rays can traverse the leaf in lockstep.
      let valid=abs(det)>=1e-14;
      let reciprocal=1.0/select(1.0,det,valid);
      let u=dot(delta,p)*reciprocal;
      let v=dot(d,q)*reciprocal;
      let t=dot(tri.v,q)*reciprocal;
      if(!valid || u< -1e-6 || u>1.000001 || v< -1e-6 || u+v>1.000001 ||
         t<=0.000001 || t>=maximum || t>nearest || (shadow && t==nearest)){continue;}
      // Only a guaranteed opaque blocker can terminate a visibility ray.
      // Cutouts and painted or transmitting layers still need ordered hits.
      if(shadow && frontAllowed(vertices[tri.a].blockerSide,dot(faceNormal(tri),d)<0.0)){
        return Hit(t,blocked,vec2f(0.0));
      }
      // The next origin offset would step through a frame or screw sitting
      // flush against a PMMA exit. Give the backing precedence within that
      // offset, including in other BVH leaves. Never move the actual hit.
      var rank=t;
      if(det<0.0 && vertices[tri.a].acrylic!=0.0){
        rank+=epsilon(surfacePoint(tri,vec2f(u,v)));
      }
      // Equal distances keep the original triangle order in either walk.
      if(rank<nearest || (rank==nearest && j<best.index)){
        best=Hit(t,j,vec2f(u,v));
        nearest=rank;
        // Slab and triangle distances round differently on grazing rays.
        // Relax only the box cutoff. Never move a hit or extend the ray.
        cutoff=min(maximum,rank*1.0001+0.0001);
      }
    }
  }
  return best;
}
// Reconstruct from the surface, even when the camera is far from a thin
// transmissive layer. origin + t * direction can land outside that layer
// again, causing a second entry refraction on an otherwise planar face.
fn surfacePoint(tri:Triangle,uv:vec2f)->vec3f{
  return tri.base+(tri.u*uv.x+tri.v*uv.y);
}
fn bary(uv:vec2f)->vec3f {return vec3f(1.0-uv.x-uv.y,uv);}
fn materialUv(h:Hit)->vec2f{
  let tri=triangles[h.index];
  let b=bary(h.uv);
  return vertices[tri.a].uv*b.x+vertices[tri.b].uv*b.y+vertices[tri.c].uv*b.z;
}
fn layerUv(uv:vec3f,u:vec4f,v:vec4f,extent:vec2u)->vec2f{
  let actual=vec2f(floor(v.w/4096.0),v.w%4096.0);
  let mapped=vec2f(dot(u.xyz,uv),dot(v.xyz,uv));
  return clamp(mapped*actual,vec2f(0.5),actual-vec2f(0.5))/vec2f(extent);
}
fn paint(h:Hit,id:u32)->vec4f{
  var color=materials[id].base;
  if(materials[id].flags.y>0.5){
    let t=triangles[h.index];
    let b=bary(h.uv);
    color*=vertices[t.a].tint*b.x+vertices[t.b].tint*b.y+vertices[t.c].tint*b.z;
  }
  let u=materials[id].colorU;
  if(u.w>=0.0){
    let uv=vec3f(materialUv(h),1.0);
    color*=textureSampleLevel(paintMaps,smoothFilter,layerUv(uv,u,materials[id].colorV,textureDimensions(paintMaps)),i32(u.w),0.0);
  }
  return color;
}
fn faceNormal(t:Triangle)->vec3f {return unit(cross(t.u,t.v));}
fn normalAt(h:Hit,id:u32,face:vec3f)->vec3f {
  let t=triangles[h.index];
  let a=vertices[t.a];
  let b=vertices[t.b];
  let c=vertices[t.c];
  let w=bary(h.uv);
  var n=unit(w.x*a.normal+w.y*b.normal+w.z*c.normal);
  if(materials[id].flags.z>0.5 || dot(n,face)<0.001){n=face;}
  let u=materials[id].normalU;
  if(u.w>=0.0){
    let v=materials[id].normalV;
    let uv=vec3f(materialUv(h),1.0);
    let delta=textureSampleLevel(reliefMaps,smoothFilter,layerUv(uv,u,v,textureDimensions(reliefMaps)),i32(u.w),0.0).xyz*2.0-1.0;
    let du=b.uv-a.uv;
    let dv=c.uv-a.uv;
    let signUV=sign(du.x*dv.y-du.y*dv.x);
    let tangent=unit(t.u*dv.y-t.v*du.y)*signUV;
    let bitangent=cross(n,tangent)*signUV;
    n=unit(n*delta.z+tangent*delta.x*materials[id].emission.w+bitangent*delta.y*materials[id].specular.w);
  }
  return n;
}

fn frontAllowed(side:f32,front:bool)->bool {
  return side==2.0 || (front && side==0.0) || (!front && side==1.0);
}
fn visibility(origin:vec3f,direction:vec3f,distance:f32)->vec3f{
  var ray=Ray(origin,direction);
  var travel=distance;
  var tint=vec3f(1.0);
  for(var layer=0u;layer<4u;layer++){
    let hit=intersect(ray,travel,true);
    if(hit.index==miss){return tint;}
    if(hit.index==blocked){return vec3f(0.0);}
    let tri=triangles[hit.index];
    let id=vertices[tri.a].material;
    let outward=faceNormal(tri);
    let front=dot(outward,direction)<0.0;
    if(frontAllowed(materials[id].flags.x,front)){
      let surface=paint(hit,id);
      if(surface.a>=materials[id].optics.w){
        let t=materials[id].optics.x*(1.0-materials[id].finish.y);
        tint*=mix(vec3f(1.0),surface.rgb*t,clamp(surface.a,0.0,1.0));
        if(max(tint.r,max(tint.g,tint.b))<0.001){return vec3f(0.0);}
      }
    }
    let point=surfacePoint(tri,hit.uv);
    let eps=epsilon(point);
    ray.origin=point+select(outward,-outward,front)*eps;
    travel-=hit.distance+eps;
    if(travel<=0.0){return tint;}
  }
  return vec3f(0.0);
}
fn panelNormal(light:Panel)->vec3f{return unit(cross(light.right.xyz,light.up.xyz));}
fn panelPdf(index:u32,light:Panel,direction:vec3f,dist2:f32)->f32{
  // Both sides of the MIS estimate use the probability of choosing the
  // emitter as well as the area-to-solid-angle Jacobian.
  let probability=select(0.25,0.5,index==0u);
  return probability*dist2/max(1e-10,light.emission.w*dot(panelNormal(light),direction));
}
fn power(a:f32,b:f32)->f32{
  return (a*a)/max(1e-15,a*a+b*b);
}
fn visibleEmission(ray:Ray,maximum:f32,bsdfPdf:f32,spread:f32)->vec3f{
  var result=vec3f(0.0);
  for(var i=0u;i<3u;i++){
    let light=frame.lights[i];
    let norm=panelNormal(light);
    let facing=dot(norm,ray.direction);
    if(facing<=0.0){continue;}
    let t=dot(light.center.xyz-ray.origin,norm)/facing;
    if(t<=0.0||t>=maximum){continue;}
    let p=ray.origin+t*ray.direction-light.center.xyz;
    let u=light.right.xyz;
    let v=light.up.xyz;
    if(spread>0.0){
      // Approximate the angular footprint of the reflected softbox on
      // polished acrylic. It grows with distance and the squared roughness.
      let size=vec2f(length(u),length(v));
      let edge=abs(vec2f(dot(p,u),dot(p,v)))/size-0.5*size;
      let radius=max(1e-6,spread*t);
      let panelCoverage=vec2f(1.0)-smoothstep(vec2f(-radius),vec2f(radius),edge);
      result+=light.emission.rgb*panelCoverage.x*panelCoverage.y;
    }else if(abs(dot(p,u))<0.5*dot(u,u) && abs(dot(p,v))<0.5*dot(v,v)){
      result+=light.emission.xyz*power(bsdfPdf,panelPdf(i,light,ray.direction,t*t));
    }
  }
  return result;
}
fn sky(direction:vec3f)->vec3f{
  let uv=vec2f(atan2(direction.z,direction.x)/(2.0*PI)+0.5,1.0-acos(clamp(direction.y,-1.0,1.0))/PI);
  return textureSampleLevel(studioSky,smoothFilter,uv,0.0).rgb*frame.background.w;
}
fn fresnel(cosine:f32)->f32{
  let t=1.0-clamp(cosine,0.0,1.0);
  return t*t*t*t*t;
}
fn distribution(nh:f32,alpha:f32)->f32{
  let a2=alpha*alpha;
  let denom=nh*nh*(a2-1.0)+1.0;
  return a2/max(1e-12,PI*denom*denom);
}
fn smith(nv:f32,nl:f32,a:f32)->f32{
  let a2=a*a;
  let v=nl*sqrt(nv*nv*(1.0-a2)+a2);
  let l=nv*sqrt(nl*nl*(1.0-a2)+a2);
  return 0.5/max(0.00001,v+l);
}
struct Surface {
  n:vec3f, alpha:f32,
  pigment:vec3f, specChance:f32,
  specular:vec3f, coat:f32,
  topAlpha:f32,
}
// Cosine-weighted evaluation and the matching mixture PDF. Only the optional
// clearcoat uses a second microfacet lobe; its contribution shares visibility.
fn evaluate(s:Surface,v:vec3f,l:vec3f)->vec4f{
  let h=unit(l+v);
  let nh=max(0.0,dot(s.n,h));
  let nl=max(0.0,dot(s.n,l));
  let nv=max(0.0001,dot(s.n,v));
  let vh=max(0.0001,dot(v,h));
  let d=distribution(nh,s.alpha);
  let a2=s.alpha*s.alpha;
  let visiblePdf=d/(2.0*(nv+sqrt(nv*nv*(1.0-a2)+a2)));
  let pdf=mix(nl/PI,visiblePdf,s.specChance);
  let f=mix(s.specular,vec3f(1.0),fresnel(vh));
  var color=(vec3f(1.0)-f)*s.pigment/PI+f*d*smith(nv,nl,s.alpha);
  if(s.coat>0.0){
    let clear=s.coat*(0.04+0.96*fresnel(vh));
    color=color*(1.0-clear)+vec3f(clear*distribution(nh,s.topAlpha)*smith(nv,nl,s.topAlpha));
  }
  return vec4f(color*nl,pdf);
}
fn sampleDirection(n:vec3f,v:vec3f,alpha:f32,specular:bool,randoms:vec2f)->vec3f{
  let reference=select(vec3f(0.0,0.0,1.0),vec3f(1.0,0.0,0.0),abs(n.z)>0.995);
  let t=unit(cross(reference,n));
  let b=cross(n,t);
  let angle=randoms.x*(2.0*PI);
  let disk=sqrt(randoms.y)*vec2f(cos(angle),sin(angle));
  if(!specular){
    return t*disk.x+b*disk.y+n*sqrt(max(0.0,1.0-randoms.y));
  }
  // Sample visible GGX normals in stretched view space (Heitz). The
  // reflection PDF above includes view masking, particularly at grazing angles.
  let localView=unit(vec3f(alpha*dot(t,v),alpha*dot(b,v),dot(n,v)));
  let tangent=select(vec3f(1.0,0.0,0.0),unit(vec3f(-localView.y,localView.x,0.0)),dot(localView.xy,localView.xy)>1e-12);
  let vertical=cross(localView,tangent);
  let y=mix(sqrt(max(0.0,1.0-disk.x*disk.x)),disk.y,0.5+0.5*localView.z);
  let z=sqrt(max(0.0,1.0-disk.x*disk.x-y*y));
  let h=tangent*disk.x+vertical*y+localView*z;
  let halfVector=unit(t*(alpha*h.x)+b*(alpha*h.y)+n*max(0.0,h.z));
  return reflect(-v,halfVector);
}
// One shifted Hammersley set per emitter. The odd stride visits every slot
// and spreads the first four key and two fill/rim points over both axes.
fn panelPoint(panel:u32,seed:u32,sequence:u32)->vec2f{
  let key=panel==0u;
  let slot=select(sequence/4u,sequence/2u,key);
  let index=(slot*25u)&select(15u,31u,key);
  let step=select(1.0/16.0,1.0/32.0,key);
  let point=vec2f(f32(index)*step,f32(reverseBits(index))*(1.0/4294967296.0));
  let offset=seed+panel*2u+1u;
  return fract(point+vec2f(random(offset),random(offset+1u)))-vec2f(0.5);
}
fn direct(s:Surface,v:vec3f,point:vec3f,face:vec3f,seed:u32,sequence:u32,stepId:u32,receiver:bool)->vec3f{
  // Neighbouring shadow rays aim at the same panel, with independent
  // positions. Rotate the order at each bounce and every four samples.
  let order=(sequence+sequence/4u+stepId)&3u;
  let panelIndex=select(1u+order/2u,0u,(order&1u)==0u);
  let light=frame.lights[panelIndex];
  if(all(light.emission.rgb==vec3f(0.0))){return vec3f(0.0);}
  let uv=panelPoint(panelIndex,seed,sequence);
  let delta=light.center.xyz+light.right.xyz*uv.x+light.up.xyz*uv.y-point;
  let length2=dot(delta,delta);
  let l=unit(delta);
  if(dot(l,face)<=0.0||dot(panelNormal(light),l)<=0.0){return vec3f(0.0);}
  let lightPdf=panelPdf(panelIndex,light,l,length2);
  let shadow=visibility(point,l,sqrt(length2));
  if(receiver){
    return shadow*light.emission.rgb*frame.floorPaint.rgb*l.z/(PI*lightPdf);
  }
  let brdf=evaluate(s,v,l);
  return shadow*light.emission.rgb*brdf.rgb*(power(lightPdf,brdf.w)/lightPdf);
}

fn floorDistance(ray:Ray)->f32{
  if(ray.direction.z< -1e-7 && ray.origin.z>frame.floorFrame.z){
    return (frame.floorFrame.z-ray.origin.z)/ray.direction.z;
  }
  return distant;
}

fn path(start:Ray,pixelSeed:u32,sequence:u32)->vec3f{
  var ray=start;
  var radiance=vec3f(0.0);
  var through=vec3f(1.0);
  var bounces=0u;
  var passes=0u;
  var redirects=0u;
  var medium=miss;
  var bsdfPdf=0.0;
  var spread=0.0;
  let up=vec3f(0.0,0.0,1.0);
  // Three surface bounces plus three passes. Total internal reflection in
  // a closed plate redirects the same ray without spending a surface bounce.
  for(var stepId=0u;stepId<6u+redirects;stepId++){
    if(bounces>=3u){break;}
    let seed=pixelSeed+stepId*41u;
    let limit=floorDistance(ray);
    let h=intersect(ray,limit,false);
    if(bsdfPdf>0.0){radiance+=through*visibleEmission(ray,h.distance,bsdfPdf,spread);}
    spread=0.0;
    if(h.index==miss){
      if(limit<distant){
        let point=ray.origin+limit*ray.direction;
        let offset=(point.xy-frame.floorFrame.xy)*frame.floorFrame.w;
        let fade=smoothstep(1.0,9.0,dot(offset,offset));
        var ground=frame.background.rgb;
        if(fade<1.0){
          var floorSurface:Surface;
          let lit=direct(floorSurface,-ray.direction,point+up*epsilon(point),up,seed+21u,sequence,stepId,true);
          let ambient=frame.floorPaint.rgb*vec3f(0.18,0.195,0.215)*frame.background.w;
          ground=mix(lit+ambient,frame.background.rgb,fade);
        }
        radiance+=through*ground;
      }else if(bounces==0u){
        radiance+=through*frame.background.rgb;
      }else{
        radiance+=through*sky(ray.direction);
      }
      break;
    }

    let tri=triangles[h.index];
    let point=surfacePoint(tri,h.uv);
    let id=vertices[tri.a].material;
    let outward=faceNormal(tri);
    let front=dot(outward,ray.direction)<0.0;
    let face=select(-outward,outward,front);
    let flags=materials[id].flags;
    let optical=materials[id].optics;
    let finish=materials[id].finish;
    let base=paint(h,id);
    let eps=epsilon(point);
    let acrylic=flags.w==2.0;
    let exiting=acrylic && medium==id && !front;
    let alphaPick=fract(random(seed+3u)+f32(sequence)*0.73205080757);
    if((!exiting && !frontAllowed(flags.x,front))||base.a<optical.w||base.a<=0.0||(!acrylic && alphaPick>=base.a)){
      ray.origin=point-face*eps;
      bsdfPdf=0.0;
      passes++;
      if(passes>3u){break;}
      continue;
    }
    let v= -ray.direction;
    let signedNormal=normalAt(h,id,outward)*select(-1.0,1.0,front);
    let n=select(face,signedNormal,dot(signedNormal,v)>0.0001);
    let ior=optical.y;
    let dielectric=(ior-1.0)/(ior+1.0);
    let f0=dielectric*dielectric*optical.z;
    let metal=finish.y;
    // Closed CAD acrylic refracts on both sides. Alpha controls the
    // pigment and scattering strength, never independent holes in the two
    // interfaces. Ordinary translucent components keep coverage alpha.
    let density=select(1.0,base.a,acrylic);
    let transmission=mix(1.0,optical.x*(1.0-metal),density);
    // Independent odd strides visit every optical stratum once in 64 samples.
    let opticalPick=fract(random(seed+5u)+f32(sequence)*(27.0/64.0));
    if(exiting || (opticalPick<transmission && passes<3u)){
      let ratio=select(ior,1.0/ior,front);
      let refraction=select(refract(ray.direction,n,ratio),ray.direction,flags.w==1.0);
      let reflectance=f0+(1.0-f0)*fresnel(dot(v,n));
      let reflection=fract(random(seed+6u)+f32(sequence)*(15.0/64.0));
      // The zero-thickness mask's clearcoat is already evaluated by its
      // surface lobe. Its transmitted rays see the immediate copper below.
      let internal=dot(refraction,refraction)<0.001;
      if(internal||(flags.w!=1.0 && reflection<reflectance)){
        ray=Ray(point+face*eps,reflect(ray.direction,n));
        if(internal && exiting){
          // A ray entering a cut edge can cross the thickness many times.
          // Bound trapped paths independently of ordinary scattering.
          if(redirects>=16u){break;}
          // Use the surface finish at each reflection. Discard a microfacet
          // direction that would put this internal ray outside the solid.
          let rough=sampleDirection(n,v,finish.x*finish.x,true,pair(seed+11u,sequence));
          if(dot(rough,face)>0.0001){ray.direction=rough;}
          redirects++;
          bsdfPdf=0.0;
          continue;
        }
        if(acrylic){
          if(!internal){
            let surfaceF0=f0*density;
            through*=(surfaceF0+(1.0-surfaceF0)*fresnel(dot(v,n)))/max(1e-5,reflectance);
          }
          spread=2.0*finish.x*finish.x;
        }
        bounces++;
        bsdfPdf=1e8;
      }else{
        if(front){through*=mix(vec3f(1.0),base.rgb,density);}
        if(acrylic){
          // Keep the full Fresnel sampling probability but weight both
          // outcomes by authored coverage to reduce high-energy glints.
          through*=(1.0-f0*density)/max(1e-5,1.0-f0);
          medium=select(miss,id,front);
        }
        ray=Ray(point-face*eps,refraction);
        passes++;
        bsdfPdf=0.0;
      }
      continue;
    }

    var s:Surface;
    s.n=n;
    s.pigment=base.rgb*(1.0-metal);
    s.specular=mix(materials[id].specular.rgb*f0,base.rgb,metal);
    s.alpha=max(select(0.012,0.07,bounces>0u),finish.x*finish.x);
    s.coat=finish.z;
    s.topAlpha=max(0.025,finish.w*finish.w);
    s.specChance=clamp(0.17+metal*0.75+0.12*s.coat,0.1,0.95);
    let startPoint=point+face*eps;
    radiance+=through*(materials[id].emission.rgb+direct(s,v,startPoint,face,seed+21u,sequence,stepId,false));
    bounces++;
    if(bounces>=3u){break;}
    let choice=fract(random(seed+8u)+f32(sequence)*0.31662479036);
    let next=sampleDirection(n,v,s.alpha,choice<s.specChance,pair(seed+11u,sequence));
    if(dot(next,face)<=0.0){break;}
    let outgoing=evaluate(s,v,next);
    if(outgoing.w<=1e-8){break;}
    bsdfPdf=outgoing.w;
    through*=outgoing.rgb/outgoing.w;
    // Russian roulette after direct lighting. Keep bright paths intact
    // and compensate surviving dim paths by their survival probability.
    let survival=select(clamp(max(through.x,max(through.y,through.z)),0.35,1.0),1.0,metal>0.5);
    if(fract(random(seed+15u)+f32(sequence)*0.27182818285)>=survival){break;}
    through/=survival;
    ray=Ray(startPoint,next);
  }
  return radiance;
}
fn cameraRay(xy:vec2u,jitter:vec2f)->Ray{
  let ndc=(vec2f(xy)+jitter)*2.0/vec2f(frame.size.xy)-vec2f(1.0);
  let cameraPoint=frame.inverseProjection*vec4f(ndc,-1.0,1.0);
  let origin=(frame.world*vec4f(cameraPoint.xyz/cameraPoint.w,1.0)).xyz;
  // Rotate a camera-space direction directly. Subtracting the world-space
  // eye from a nearby origin loses angular precision on distant close-ups.
  let perspective=(frame.world*vec4f(cameraPoint.xyz,0.0)).xyz;
  let direction=unit(select(perspective,-frame.world[2].xyz,frame.batch.z==1u));
  return Ray(origin,direction);
}

// Compute centre-ray guides once per camera. Use the same geometry, material
// UVs and paired acrylic interfaces as the integrator. Keep linear view
// depth so close surfaces far from a perspective eye remain distinct.
fn guidePoint(index:u32,p:vec3f,n:vec3f,paintValue:vec4f) {
  let rotation=transpose(mat3x3f(frame.world[0].xyz,frame.world[1].xyz,frame.world[2].xyz));
  let depth=dot(frame.world[3].xyz-p,frame.world[2].xyz);
  mean[index]=vec4f(unit(rotation*n),depth);
  pixels[index]=vec2u(pack2x16float(paintValue.rg),pack2x16float(paintValue.ba));
}
@compute @workgroup_size(8,8)
fn guideFrame(@builtin(global_invocation_id) gid:vec3u){
  let xy=gid.xy;
  if(any(xy>=frame.size.xy)){return;}
  let index=xy.y*frame.size.x+xy.x;
  var ray=cameraRay(xy,vec2f(0.5));
  var medium=miss;
  for(var layer=0u;layer<6u;layer++){
    let limit=floorDistance(ray);
    let h=intersect(ray,limit,false);
    if(h.index==miss){
      if(limit<distant){
        let point=ray.origin+limit*ray.direction;
        guidePoint(index,point,vec3f(0.0,0.0,1.0),frame.floorPaint);
        return;
      }
      break;
    }
    let tri=triangles[h.index];
    let point=surfacePoint(tri,h.uv);
    let id=vertices[tri.a].material;
    let outward=faceNormal(tri);
    let front=dot(outward,ray.direction)<0.0;
    let signN=select(-1.0,1.0,front);
    let face=signN*outward;
    let offset=face*epsilon(point);
    let flags=materials[id].flags;
    let optical=materials[id].optics;
    let base=paint(h,id);
    if((!frontAllowed(flags.x,front) && id!=medium)||base.a<optical.w||base.a<=0.0){
      ray.origin=point-offset;
      continue;
    }
    let n=normalAt(h,id,outward)*signN;
    if(flags.w==2.0){
      let ratio=select(optical.y,1.0/optical.y,front);
      let bent=refract(ray.direction,n,ratio);
      if(dot(bent,bent)>0.001){
        ray=Ray(point-offset,bent);
        medium=select(miss,id,front);
        continue;
      }
    }
    guidePoint(index,point,n,vec4f(base.rgb,max(optical.x,1.0-base.a)));
    return;
  }
  mean[index]=vec4f(0.0,0.0,0.0,1.0);
  pixels[index]=vec2u(0u);
}

@compute @workgroup_size(${traceColumns},${traceRows})
fn integrate(@builtin(global_invocation_id) gid:vec3u){
  let tile=gid.y/${traceRows}u*frame.batch.y+frame.size.w;
  let xy=vec2u(gid.x,tile*${traceRows}u+gid.y%${traceRows}u);
  if(any(xy>=frame.size.xy)){return;}
  let index=xy.y*frame.size.x+xy.x;
  var sum=vec3f(0.0);
  if(frame.size.z>0u){sum=mean[index].rgb*f32(frame.size.z);}
  for(var s=0u;s<frame.batch.x;s++){
    let sequence=frame.size.z+s;
    // Shift the 64-sample light and optical strata independently for each further block.
    let seed=hash(index+(sequence>>6u)*0x9e3779b9u);
    let jitter=cameraJitter(seed,sequence);
    sum+=path(cameraRay(xy,jitter),seed,sequence);
  }
  mean[index]=vec4f(sum/f32(frame.size.z+frame.batch.x),1.0);
}
`;
