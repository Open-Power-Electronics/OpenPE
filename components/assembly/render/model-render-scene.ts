import * as THREE from 'three';
import {
  defaultRenderSettings,
  studioColors,
  studioLamps,
  type ModelRenderSettings,
} from './model-render-settings';
import { createModelCopperRelief } from '../model-copper-relief';
import { acrylicOptics } from '../cad/model-cad-mesh';
import {
  bakeRenderImages,
  describeRenderImages,
  studioEnvironment,
  type ModelImagesResult,
} from './model-render-images';
import { prepareRenderTask } from './model-render-task';
import { modelRenderFloorName, modelRenderFloorScale } from './model-render-floor';

type SurfaceRole = 'substrate' | 'copper' | 'mask' | 'silkscreen' | 'component';
type CadMaterial = 'pmma' | 'aluminium' | 'abs' | null;
type SourceMesh = THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>;

const textureKeys = [
  'map',
  'alphaMap',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'transmissionMap',
  'thicknessMap',
] as const;
const materialKeys = [
  'roughness',
  'metalness',
  'opacity',
  'transparent',
  'alphaTest',
  'side',
  'visible',
  'vertexColors',
  'normalMapType',
  'bumpScale',
  'aoMapIntensity',
  'emissiveIntensity',
  'clearcoat',
  'clearcoatRoughness',
  'ior',
  'transmission',
  'thickness',
  'attenuationDistance',
  'specularIntensity',
  'reflectivity',
  'flatShading',
] as const;

function surfaceRole(object: THREE.Object3D): SurfaceRole {
  if (object.userData.modelSolderMask) return 'mask';
  for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent)
    if (
      parent.userData.modelBoard &&
      ['substrate', 'copper', 'mask', 'silkscreen'].includes(parent.name)
    )
      return parent.name as SurfaceRole;
  return 'component';
}

function cadMaterial(object: THREE.Object3D): CadMaterial {
  for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent) {
    const material = parent.userData.modelCadMaterial;
    if (material === 'pmma' || material === 'aluminium' || material === 'abs') return material;
  }
  return null;
}

function physicalSurface(object: THREE.Object3D): object is SourceMesh {
  if (!(object instanceof THREE.Mesh)) return false;
  // Match the editing viewport. An empty index draws nothing even when
  // the mesh retains vertices. Nonempty inputs still undergo full validation.
  const geometry: THREE.BufferGeometry = object.geometry;
  if ((geometry.index?.count ?? geometry.attributes.position?.count ?? 0) === 0) return false;
  for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent)
    if (parent.userData.modelMeasurementExcluded || parent.userData.modelSolderMaskBacking)
      return false;
  return true;
}

function materialSignature(material: THREE.Material) {
  const record = material as unknown as Record<string, unknown>;
  return [
    material.uuid,
    // Three increments material.version while drawing both sides of a
    // transparent surface. Only the actual copied paint inputs affect Render.
    ...materialKeys.map((key) => record[key]),
    ...[
      'color',
      'emissive',
      'attenuationColor',
      'specularColor',
      'normalScale',
      'clearcoatNormalScale',
    ].map((key) => {
      const value = record[key];
      return value instanceof THREE.Color || value instanceof THREE.Vector2
        ? value.toArray()
        : null;
    }),
    ...textureKeys.map((key) => {
      const texture = record[key];
      return texture instanceof THREE.Texture
        ? [
            texture.uuid,
            texture.version,
            texture.colorSpace,
            texture.channel,
            texture.wrapS,
            texture.wrapT,
            texture.flipY,
            texture.matrixAutoUpdate ? null : texture.matrix.toArray(),
            texture.offset.toArray(),
            texture.repeat.toArray(),
            texture.center.toArray(),
            texture.rotation,
          ]
        : null;
    }),
  ];
}

/** Tracer preparation mutates texture transforms; only immutable image bytes are shared. */
function cloneRenderTexture(source: THREE.Texture) {
  // Texture.clone/copy marks its Source dirty. Detach that Source before cloning
  // so even the initial copy cannot advance the native preview's source version.
  const detached = Object.create(source) as THREE.Texture;
  detached.source = new THREE.TextureSource(source.image);
  detached.source.dataReady = source.source.dataReady;
  return detached.clone();
}

/** Partition by material so each trace vertex always has a single paint slot. */
function* renderGeometry(
  source: THREE.BufferGeometry,
  materialIndex: number | null,
): Generator<void, THREE.BufferGeometry | null> {
  const total = source.index?.count ?? source.getAttribute('position').count;
  const start = Math.max(0, source.drawRange.start);
  const end = Math.min(total, start + source.drawRange.count);
  if (materialIndex === null && start === 0 && end === total) return source.clone();
  const groups =
    materialIndex === null
      ? [{ start, count: end - start }]
      : source.groups.filter((group) => (group.materialIndex ?? 0) === materialIndex);
  // Many STEP face groups reuse the same indexed vertices. A dense, one-based
  // remap avoids allocating a Map entry or growing a JS array for each corner.
  const ranges = groups.map((group) => {
    const first = Math.max(start, group.start);
    const last = Math.min(end, group.start + group.count);
    // Match drawElements. Incomplete trailing triangles have no coverage.
    return { first, count: Math.max(0, Math.floor((last - first) / 3) * 3) };
  });
  const count = ranges.reduce((sum, group) => sum + group.count, 0);
  if (!count) return null;
  const capacity = source.getAttribute('position').count;
  const byVertex = new Uint32Array(capacity);
  const vertices = new Uint32Array(Math.min(capacity, count));
  const indices = vertices.length <= 65535 ? new Uint16Array(count) : new Uint32Array(count);
  const sourceIndex = source.index?.array;
  let indexCount = 0,
    vertexCount = 0;
  for (const range of ranges) {
    for (let i = range.first; i < range.first + range.count; i++) {
      const vertex = sourceIndex ? sourceIndex[i] : i;
      let slot = byVertex[vertex];
      if (slot === undefined) throw new Error('Render surface index exceeds the vertex count.');
      if (slot === 0) {
        vertices[vertexCount] = vertex;
        slot = byVertex[vertex] = ++vertexCount;
      }
      indices[indexCount++] = slot - 1;
      if ((indexCount & 65535) === 0) yield;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.name = source.name;
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  for (const [name, attribute] of Object.entries(source.attributes)) {
    // Copy raw components to retain normalized integer colours and interleaved UVs.
    const values = attribute.array,
      size = attribute.itemSize;
    const array = values.slice(0, vertexCount * size);
    const interleaved = attribute instanceof THREE.InterleavedBufferAttribute;
    const stride = interleaved ? attribute.data.stride : attribute.itemSize;
    const offset = interleaved ? attribute.offset : 0;
    for (let index = 0, write = 0; index < vertexCount; index++) {
      const read = vertices[index] * stride + offset;
      for (let component = 0; component < size; component++)
        array[write++] = values[read + component];
      if ((index & 32767) === 32767) yield;
    }
    const copy =
      attribute instanceof THREE.Float16BufferAttribute
        ? new THREE.Float16BufferAttribute(array, attribute.itemSize, attribute.normalized)
        : new THREE.BufferAttribute(array, attribute.itemSize, attribute.normalized);
    copy.name = attribute.name;
    if (attribute instanceof THREE.BufferAttribute) {
      copy.setUsage(attribute.usage);
      copy.gpuType = attribute.gpuType;
    }
    geometry.setAttribute(name, copy);
  }
  return geometry;
}

/** All physical paint and texture state belong to this render scene. */
function renderMaterial(
  source: THREE.Material,
  role: SurfaceRole,
  copyTexture: (texture: THREE.Texture) => THREE.Texture,
  cad: CadMaterial,
): THREE.MeshPhysicalMaterial {
  if (!(source instanceof THREE.MeshStandardMaterial || source instanceof THREE.MeshBasicMaterial))
    throw new Error(`Render does not support the ${source.type} surface material.`);
  const standard = source instanceof THREE.MeshStandardMaterial ? source : null;
  const physical = source instanceof THREE.MeshPhysicalMaterial ? source : null;
  const parameters: THREE.MeshPhysicalMaterialParameters = {
    color: source.color,
    map: source.map,
    alphaMap: source.alphaMap,
    opacity: source.opacity,
    transparent: source.transparent,
    alphaTest: source.alphaTest,
    side: source.side,
    vertexColors: source.vertexColors,
    flatShading: standard?.flatShading ?? false,
    roughness: standard?.roughness ?? 0.58,
    metalness: standard?.metalness ?? 0,
    emissive: standard?.emissive,
    emissiveIntensity: standard?.emissiveIntensity,
    emissiveMap: standard?.emissiveMap,
    normalMap: standard?.normalMap,
    normalMapType: standard?.normalMapType,
    normalScale: standard?.normalScale.clone(),
    roughnessMap: standard?.roughnessMap,
    metalnessMap: standard?.metalnessMap,
    aoMap: source.aoMap,
    aoMapIntensity: source.aoMapIntensity,
    bumpMap: standard?.bumpMap,
    bumpScale: standard?.bumpScale,
    clearcoat: physical?.clearcoat ?? 0,
    clearcoatRoughness: physical?.clearcoatRoughness ?? 0,
    clearcoatMap: physical?.clearcoatMap,
    clearcoatRoughnessMap: physical?.clearcoatRoughnessMap,
    clearcoatNormalMap: physical?.clearcoatNormalMap,
    clearcoatNormalScale: physical?.clearcoatNormalScale.clone(),
    transmission: physical?.transmission ?? 0,
    transmissionMap: physical?.transmissionMap,
    thickness: physical?.thickness ?? 0,
    thicknessMap: physical?.thicknessMap,
    ior: physical?.ior ?? 1.5,
    attenuationColor: physical?.attenuationColor,
    attenuationDistance: physical?.attenuationDistance,
    specularColor: physical?.specularColor,
    specularIntensity: physical?.specularIntensity,
  };
  const material = new THREE.MeshPhysicalMaterial(
    Object.fromEntries(Object.entries(parameters).filter(([, value]) => value !== undefined)),
  );
  for (const key of textureKeys) {
    const texture = material[key];
    if (texture) material[key] = copyTexture(texture);
  }
  material.name = `OpenPE Render ${role}`;
  material.visible = source.visible;
  if (role === 'substrate') {
    material.roughness = 0.78;
    material.metalness = 0;
  } else if (role === 'copper') {
    material.roughness = 0.22;
    material.metalness = 0.95;
    // Zone alpha belongs to engineering display, not the physical metal finish.
    material.opacity = 1;
    material.transparent = false;
  } else if (role === 'mask') {
    // Replace the lighting-free multiply overlay with a thin pigmented dielectric.
    // Partial transmission shows coated surface copper; opaque FR4 still blocks
    // internal/bottom layers. Native apertures expose the original bare metal.
    material.color.multiplyScalar(0.48);
    material.opacity = 1;
    material.transparent = false;
    material.roughness = 0.3;
    material.metalness = 0;
    material.transmission = 0.26;
    material.ior = 1.55;
    material.thickness = 0;
    material.attenuationDistance = Infinity;
    material.clearcoat = 0.8;
    material.clearcoatRoughness = 0.2;
  } else if (role === 'silkscreen') {
    material.roughness = 0.62;
    material.metalness = 0;
    // Alpha-tested native text remains an aperture, not a translucent rectangle.
    if (material.map || material.alphaMap) material.alphaTest = Math.max(source.alphaTest, 0.02);
  } else if (cad === 'pmma') {
    // Only the explicit accepted CAD material identifies acrylic. Generic STEP
    // transparency remains authored alpha, without inferring an optical medium.
    material.transmission = acrylicOptics.transmission;
    material.metalness = 0;
    material.ior = acrylicOptics.ior;
    material.userData.modelRenderAcrylic = true;
  }
  return material;
}

function framing(bounds: THREE.Box3) {
  const valid =
    !bounds.isEmpty() && [...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite);
  const center = valid ? bounds.getCenter(new THREE.Vector3()) : new THREE.Vector3();
  const size = valid ? bounds.getSize(new THREE.Vector3()) : new THREE.Vector3(50, 0, 0);
  return {
    center,
    span: Math.max(0.1, Math.hypot(size.x, size.y, size.z)),
    minZ: valid ? bounds.min.z : 0,
  };
}

function startImagesWorker() {
  return typeof Worker === 'function' && import.meta.url
    ? new Worker(new URL('./model-render-images.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE Assembly surface textures',
      })
    : undefined;
}

/** A disposable physical scene, entirely independent of native geometry and editor paint. */
export function createModelRenderScene(
  content: THREE.Group,
  start = startImagesWorker,
  settings: ModelRenderSettings = defaultRenderSettings,
) {
  const scene = new THREE.Scene();
  const assembly = new THREE.Group();
  assembly.name = 'OpenPE Render assembly';
  let environment: THREE.DataTexture | undefined;
  let pending:
    | {
        job: ReturnType<typeof prepareRenderTask<ModelImagesResult>>;
        targets: THREE.MeshPhysicalMaterial[];
      }
    | undefined;
  const floorMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xc9ced3,
    roughness: 0.62,
    metalness: 0,
    side: THREE.FrontSide,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMaterial);
  floor.name = modelRenderFloorName;
  floor.userData.modelMeasurementExcluded = true;
  floor.raycast = () => {};
  const lights = studioLamps.map(() => new THREE.RectAreaLight());
  for (const light of lights) light.up.set(0, 0, 1);
  scene.add(assembly, floor, ...lights);
  let signature = '';
  let disposed = false;
  let geometries: THREE.BufferGeometry[] = [];
  let materials: THREE.Material[] = [];
  let textures: THREE.Texture[] = [];
  function prepareImages() {
    if (!pending) return true;
    const result = pending.job.take();
    if (!result) return false;
    const { targets } = pending;
    if (result.maps.length !== targets.length || (!environment && !result.sky))
      throw new Error('Incomplete studio surface textures.');
    if (result.sky) scene.environment = environment = studioEnvironment(result.sky);
    for (const [index, map] of result.maps.entries()) {
      if (!map) continue;
      const relief = createModelCopperRelief(map);
      const paint = targets[index];
      paint.normalMap = paint.clearcoatNormalMap = relief;
      textures.push(relief);
    }
    pending = undefined;
    return true;
  }
  const releaseAssembly = () => {
    pending?.job.dispose();
    pending = undefined;
    assembly.clear();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
    geometries = [];
    materials = [];
    textures = [];
  };
  // A conversion owns its uncommitted geometry across animation frames. A
  // camera-only change may continue it. An edit cancels it before the next tick.
  function* partition(bounds: THREE.Box3, dark: boolean): Generator<void, boolean> {
    content.updateWorldMatrix(true, true);
    const sources: SourceMesh[] = [];
    content.traverseVisible((object) => {
      if (physicalSurface(object)) sources.push(object);
    });
    const nextSignature = JSON.stringify([
      dark,
      bounds.min.toArray(),
      bounds.max.toArray(),
      sources.map((mesh) => [
        mesh.uuid,
        mesh.geometry.uuid,
        surfaceRole(mesh),
        mesh.userData.modelExplosionLayer,
        cadMaterial(mesh),
        mesh.matrixWorld.toArray(),
        Object.entries(mesh.geometry.attributes).map(([key, attribute]) => [
          key,
          attribute.count,
          attribute instanceof THREE.InterleavedBufferAttribute
            ? attribute.data.version
            : attribute.version,
        ]),
        mesh.geometry.index?.version,
        mesh.geometry.drawRange,
        mesh.geometry.groups.map((group) => [group.start, group.count, group.materialIndex]),
        (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map(materialSignature),
      ]),
    ]);
    if (signature === nextSignature) return false;
    yield;
    // Prepare everything first. A failed conversion preserves the last accepted render scene.
    const nextAssembly = new THREE.Group();
    const nextGeometries = new Map<string, THREE.BufferGeometry>();
    const nextMaterials = new Map<string, THREE.MeshPhysicalMaterial>();
    const nextTextures = new Map<THREE.Texture, THREE.Texture>();
    const masks: SourceMesh[] = [];
    const targets: THREE.MeshPhysicalMaterial[] = [];
    let images: typeof pending;
    const copperSurfaces = sources.filter((source) => surfaceRole(source) === 'copper');
    const copyTexture = (source: THREE.Texture) => {
      let texture = nextTextures.get(source);
      if (!texture) {
        texture = cloneRenderTexture(source);
        nextTextures.set(source, texture);
      }
      return texture;
    };
    let staged = false;
    try {
      for (const source of sources) {
        const role = surfaceRole(source);
        const cad = cadMaterial(source);
        const paint = (original: THREE.Material) => {
          const key = `${original.uuid}:${role}:${cad}${role === 'mask' ? `:${source.uuid}` : ''}`;
          let material = nextMaterials.get(key);
          if (!material) {
            material = renderMaterial(original, role, copyTexture, cad);
            if (role === 'mask' && !material.normalMap) {
              masks.push(source);
              targets.push(material);
            }
            nextMaterials.set(key, material);
          }
          return material;
        };
        const slots = Array.isArray(source.material)
          ? [...new Set(source.geometry.groups.map((group) => group.materialIndex ?? 0))]
          : [null];
        for (const slot of slots) {
          const original = Array.isArray(source.material)
            ? source.material[slot!]
            : source.material;
          if (!original?.visible) continue;
          const key = `${source.geometry.uuid}:${slot ?? 'all'}`;
          let geometry = nextGeometries.get(key);
          if (!geometry) {
            const prepared = yield* renderGeometry(source.geometry, slot);
            if (!prepared) continue;
            geometry = prepared;
            nextGeometries.set(key, geometry);
          }
          const mesh = new THREE.Mesh(geometry, paint(original));
          mesh.name = source.name;
          mesh.userData.modelRenderSource = source.uuid;
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(source.matrixWorld);
          nextAssembly.add(mesh);
          yield;
        }
      }
      if (!environment || masks.length) {
        const input = describeRenderImages(!environment, masks, copperSurfaces);
        images = {
          targets,
          job: prepareRenderTask(start(), input, () => bakeRenderImages(input)),
        };
      }
      staged = true;
    } finally {
      // A superseded or failed partition must not release the visible scene.
      if (!staged) {
        images?.job.dispose();
        for (const geometry of nextGeometries.values()) geometry.dispose();
        for (const material of nextMaterials.values()) material.dispose();
        for (const texture of nextTextures.values()) texture.dispose();
      }
    }
    releaseAssembly();
    if (nextAssembly.children.length) assembly.add(...nextAssembly.children);
    geometries = [...nextGeometries.values()];
    materials = [...nextMaterials.values()];
    textures = [...nextTextures.values()];
    pending = images;
    prepareImages();
    updateLighting(settings, bounds, dark);
    scene.updateMatrixWorld(true);
    signature = nextSignature;
    return true;
  }
  function updateLighting(next: ModelRenderSettings, bounds: THREE.Box3, dark: boolean) {
    settings = next;
    scene.environmentIntensity = settings.environment / 100;
    const { center, span, minZ } = framing(bounds);
    floor.position.set(center.x, center.y, minZ - Math.max(0.01, span * 0.001));
    floor.scale.set(span * modelRenderFloorScale, span * modelRenderFloorScale, 1);
    const colors = studioColors(settings, dark);
    floorMaterial.color.set(colors.floor);
    scene.background = new THREE.Color(colors.background);
    const positions = [
      [-1.3, -0.48, 1.4],
      [1.05, -0.55, 1.15],
      [0.3, 1.15, 0.8],
    ];
    const sizes = [
      [1.15, 1.05],
      [1.25, 1.45],
      [0.45, 1.45],
    ];
    const power = [13, 1.75, 4.8];
    const rotation = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(settings.rotation));
    lights.forEach((light, index) => {
      const lamp = studioLamps[index];
      light.color.set(settings[`${lamp}Color`]);
      light.intensity = power[index] * (settings[lamp] / 100);
      light.position
        .fromArray(positions[index])
        .applyMatrix4(rotation)
        .multiplyScalar(span)
        .add(center);
      light.width = sizes[index][0] * span;
      light.height = sizes[index][1] * span;
      light.lookAt(center);
      light.updateMatrixWorld(true);
    });
  }
  let building:
    | {
        bounds: THREE.Box3;
        dark: boolean;
        work: ReturnType<typeof partition>;
      }
    | undefined;
  function cancelSync() {
    const current = building;
    building = undefined;
    current?.work.return(false);
  }
  return {
    scene,
    updateLighting,
    prepareImages,
    cancelSync,
    sync(bounds: THREE.Box3, dark: boolean, until = Infinity) {
      if (disposed) throw new Error('The render scene has been disposed.');
      if (building && (!building.bounds.equals(bounds) || building.dark !== dark)) cancelSync();
      if (!building) {
        const requested = bounds.clone();
        building = { bounds: requested, dark, work: partition(requested, dark) };
      }
      try {
        do {
          const step = building.work.next();
          if (step.done) {
            building = undefined;
            return step.value;
          }
        } while (performance.now() < until);
      } catch (error) {
        cancelSync();
        throw error;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelSync();
      releaseAssembly();
      floor.geometry.dispose();
      floorMaterial.dispose();
      environment?.dispose();
      scene.clear();
      scene.environment = null;
    },
  };
}
