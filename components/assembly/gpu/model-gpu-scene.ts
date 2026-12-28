import * as THREE from 'three';
import { modelRenderFloorName, modelRenderFloorScale } from '../render/model-render-floor';
import { modelPrimitive, type ModelRasterPass } from './model-gpu-pipelines';
import { modelFrameWords } from './model-gpu-shader';

export const modelShadowSize = 1536;
type Paint =
  | THREE.MeshBasicMaterial
  | THREE.MeshStandardMaterial
  | THREE.LineBasicMaterial
  | THREE.PointsMaterial;

export function modelViewportPaint(m: THREE.Material): Paint {
  if (
    !(
      m instanceof THREE.MeshBasicMaterial ||
      m instanceof THREE.MeshStandardMaterial ||
      m instanceof THREE.LineBasicMaterial ||
      m instanceof THREE.PointsMaterial
    ) ||
    (m.blending !== THREE.NormalBlending &&
      !(m.blending === THREE.MultiplyBlending && m.premultipliedAlpha)) ||
    (m instanceof THREE.PointsMaterial && (m.sizeAttenuation || m.map)) ||
    (m instanceof THREE.LineBasicMaterial && (m.map || m instanceof THREE.LineDashedMaterial)) ||
    ('alphaMap' in m && m.alphaMap) ||
    ('wireframe' in m &&
      m.wireframe &&
      (!(m instanceof THREE.MeshBasicMaterial) || m.wireframeLinewidth !== 1 || m.map)) ||
    ('aoMap' in m && (m.aoMap || m.lightMap || m.envMap)) ||
    (m instanceof THREE.MeshStandardMaterial &&
      (m.roughnessMap ||
        m.metalnessMap ||
        m.bumpMap ||
        m.emissiveMap ||
        m.displacementMap ||
        m.normalMapType !== THREE.TangentSpaceNormalMap)) ||
    (m instanceof THREE.MeshPhysicalMaterial &&
      (m.clearcoatMap ||
        m.clearcoatRoughnessMap ||
        m.transmissionMap ||
        m.thicknessMap ||
        m.thickness !== 0 ||
        Number.isFinite(m.attenuationDistance) ||
        (m.clearcoatNormalMap && m.clearcoatNormalMap !== m.normalMap))) ||
    m.clippingPlanes?.length ||
    m.depthFunc !== THREE.LessEqualDepth ||
    m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile
  )
    throw new Error('Unsupported Assembly viewport material.');
  return m;
}

export type ModelDraw = {
  object: THREE.Mesh | THREE.Line | THREE.Points;
  material: Paint;
  start: number;
  count: number;
  selected: boolean;
  group: number;
  z: number;
  mirrored: boolean;
  primitive: ReturnType<typeof modelPrimitive>;
};
function order(a: ModelDraw, b: ModelDraw) {
  return a.group - b.group || a.object.renderOrder - b.object.renderOrder;
}

/** Preserve native material groups and their index ranges, including gaps.
 * Sort transparent layers back to front within the authored group order. */
export function modelDraws(
  scene: THREE.Scene,
  camera: THREE.Camera,
  kind: ModelRasterPass,
  selected: readonly THREE.Object3D[] = [],
  hidden: readonly THREE.Object3D[] = [],
) {
  const opaque: ModelDraw[] = [],
    transparent: ModelDraw[] = [];
  const point = new THREE.Vector3();
  const projection = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const frustum = new THREE.Frustum().setFromProjectionMatrix(projection);
  const shadow = kind === 'shadow';
  function visit(o: THREE.Object3D, group: number, highlight: boolean) {
    if (!o.visible || hidden.includes(o)) return;
    if (!highlight) highlight = selected.includes(o);
    if (o.layers.test(camera.layers)) {
      if (o instanceof THREE.Group) group = o.renderOrder;
      if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points) {
        if (
          o instanceof THREE.InstancedMesh ||
          o instanceof THREE.SkinnedMesh ||
          o.morphTargetInfluences?.length
        )
          throw new Error('Unsupported Assembly viewport geometry.');
        const g = o.geometry as THREE.BufferGeometry;
        const total = g.index?.count ?? g.attributes.position?.count ?? 0;
        if (total && (shadow || !o.frustumCulled || frustum.intersectsObject(o))) {
          if (!g.boundingSphere) g.computeBoundingSphere();
          point.copy(g.boundingSphere!.center).applyMatrix4(o.matrixWorld).applyMatrix4(projection);
          const mirrored = o.matrixWorld.determinant() < 0;
          const begin = g.drawRange.start,
            end = Math.min(total, begin + g.drawRange.count);
          const add = (m: THREE.Material, start: number, count: number) => {
            if (!m?.visible) return;
            const material = modelViewportPaint(m);
            const primitive = modelPrimitive(o, material);
            const transmission = m instanceof THREE.MeshPhysicalMaterial ? m.transmission : 0;
            if (
              shadow &&
              (o.name === modelRenderFloorName || transmission >= 0.5 || m.opacity < 0.5)
            )
              return;
            const from = Math.max(start, begin),
              to = Math.min(start + count, end);
            if (from >= to) return;
            if (
              (o instanceof THREE.LineLoop && (from !== 0 || to !== total)) ||
              (primitive === 'points' && g.index) ||
              (primitive === 'wireframe' && (from % 3 || to % 3))
            )
              throw new Error('Unsupported sketch draw range.');
            const draws =
              !shadow && kind !== 'selection' && (m.transparent || transmission > 0)
                ? transparent
                : opaque;
            draws.push({
              object: o,
              material,
              start: primitive === 'wireframe' ? from * 2 : from,
              count:
                primitive === 'wireframe'
                  ? (to - from) * 2
                  : to - from + Number(o instanceof THREE.LineLoop),
              group,
              z: point.z,
              mirrored,
              primitive,
              selected: highlight,
            });
          };
          const materials = o.material;
          if (Array.isArray(materials)) {
            for (const batch of g.groups)
              add(materials[batch.materialIndex ?? 0], batch.start, batch.count);
          } else add(materials, 0, total);
        }
      } else if (o instanceof THREE.Sprite) throw new Error('Unsupported Assembly sprite.');
    }
    for (const child of o.children) visit(child, group, highlight);
  }
  visit(scene, 0, false);
  // Three assigns a non-enumerable numeric id at construction. Preserve its
  // opaque tie break for coincident coplanar board features.
  const materialId = (m: Paint) => (m as Paint & { readonly id: number }).id;
  opaque.sort(
    (a, b) =>
      order(a, b) ||
      materialId(a.material) - materialId(b.material) ||
      a.z - b.z ||
      a.object.id - b.object.id,
  );
  transparent.sort((a, b) => order(a, b) || b.z - a.z || a.object.id - b.object.id);
  return opaque.concat(transparent);
}

function writeUV(packet: Float32Array, at: number, t: THREE.Texture | null) {
  if (!t) return;
  if (t.matrixAutoUpdate) t.updateMatrix();
  const v = t.matrix.elements;
  packet[at] = v[0];
  packet[at + 1] = v[3];
  packet[at + 2] = v[6];
  packet[at + 4] = v[1];
  packet[at + 5] = v[4];
  packet[at + 6] = v[7];
}
export function writeModelPaint(
  packet: Float32Array,
  at: number,
  item: ModelDraw,
  normalMatrix: THREE.Matrix3,
) {
  const { object, material: m } = item;
  const lit = m instanceof THREE.MeshStandardMaterial ? m : null;
  const physical = m instanceof THREE.MeshPhysicalMaterial ? m : null;
  const ior = physical?.ior ?? 1.5;
  object.matrixWorld.toArray(packet, at);
  const normals = normalMatrix.getNormalMatrix(object.matrixWorld).elements;
  for (let i = 0; i < 3; i++) {
    packet[at + 16 + i * 4] = normals[i * 3];
    packet[at + 17 + i * 4] = normals[i * 3 + 1];
    packet[at + 18 + i * 4] = normals[i * 3 + 2];
  }
  m.color.toArray(packet, at + 28);
  packet[at + 31] = m.opacity;
  packet[at + 32] = lit ? lit.emissive.r * lit.emissiveIntensity : 0;
  packet[at + 33] = lit ? lit.emissive.g * lit.emissiveIntensity : 0;
  packet[at + 34] = lit ? lit.emissive.b * lit.emissiveIntensity : 0;
  packet[at + 35] = Number(item.selected);
  packet[at + 36] = lit?.roughness ?? 1;
  packet[at + 37] = lit?.metalness ?? 0;
  packet[at + 38] = physical?.clearcoat ?? 0;
  packet[at + 39] = m.blending === THREE.MultiplyBlending ? 2 : Number(m.transparent);
  packet[at + 40] = ((ior - 1) / (ior + 1)) ** 2 * (physical?.specularIntensity ?? 1);
  packet[at + 41] = physical?.transmission ?? 0;
  packet[at + 42] = m.alphaTest;
  packet[at + 43] = m instanceof THREE.PointsMaterial ? m.size : 1;
  packet[at + 44] = Number(!lit);
  packet[at + 45] = Number(lit?.flatShading ?? false);
  packet[at + 46] = Number(m.vertexColors);
  packet[at + 47] = Number(object.name === modelRenderFloorName);
  packet[at + 48] = Number(!!m.map);
  packet[at + 49] = Number(!!lit?.normalMap);
  packet[at + 50] = lit?.normalScale.x ?? 1;
  packet[at + 51] = lit?.normalScale.y ?? 1;
  writeUV(packet, at + 52, m.map);
  writeUV(packet, at + 60, lit?.normalMap ?? null);
}

export function modelLighting(
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  dpr: number,
  bounds?: THREE.Box3,
) {
  const values = new Float32Array(modelFrameWords);
  new THREE.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .toArray(values);
  const m = camera.matrixWorld.elements;
  values.set(
    [
      m[12],
      m[13],
      m[14],
      0,
      m[8],
      m[9],
      m[10],
      0,
      width,
      height,
      dpr,
      Number(camera instanceof THREE.OrthographicCamera),
    ],
    16,
  );
  if (!bounds) {
    for (const light of scene.children) {
      if (!light.visible) continue;
      if (light instanceof THREE.HemisphereLight) {
        light.color.clone().multiplyScalar(light.intensity).toArray(values, 32);
        light.groundColor.clone().multiplyScalar(light.intensity).toArray(values, 36);
      } else if (light instanceof THREE.DirectionalLight) {
        light.position.clone().sub(light.target.position).normalize().toArray(values, 28);
        values[31] = light.intensity;
      }
    }
    return values;
  }
  const floor = scene.children.find((o) => o.name === modelRenderFloorName);
  const boxes = scene.children.filter(
    (o): o is THREE.RectAreaLight => o instanceof THREE.RectAreaLight,
  );
  if (
    !(floor instanceof THREE.Mesh) ||
    !(floor.material instanceof THREE.MeshPhysicalMaterial) ||
    !(scene.background instanceof THREE.Color) ||
    boxes.length !== 3
  )
    throw new Error('The Assembly studio needs three panels, a receiver and background.');
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const span = floor.scale.x / modelRenderFloorScale;
  const eye = boxes[0].position;
  const distance = eye.distanceTo(center);
  const half = span * 0.68;
  const lamp = new THREE.OrthographicCamera(
    -half,
    half,
    half,
    -half,
    Math.max(0.001, distance - span * 0.75),
    distance + span * 0.9,
  );
  lamp.up.set(0, 0, 1);
  lamp.position.copy(eye);
  lamp.lookAt(center);
  lamp.updateMatrixWorld(true);
  new THREE.Matrix4()
    .multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse)
    .toArray(values, 40);
  center.toArray(values, 56);
  values.set([span, floor.position.z, size.x * 0.5, size.y * 0.5, 1 / modelShadowSize], 59);
  floor.material.color.toArray(values, 64);
  scene.background.toArray(values, 68);
  values[71] = scene.environmentIntensity;
  for (const [index, box] of boxes.entries()) {
    box.position.toArray(values, 72 + index * 4);
    values[75 + index * 4] = box.width;
    box.color
      .clone()
      .multiplyScalar(box.intensity)
      .toArray(values, 84 + index * 4);
    values[87 + index * 4] = box.height;
  }
  return values;
}
