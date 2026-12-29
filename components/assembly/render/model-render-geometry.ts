import * as THREE from 'three';
import { checkStudioCapacity } from './model-render-tree';
import type { StudioTriangles } from './model-render-triangles';

import { packAttribute, unpackAttribute, type PackedAttribute } from './model-render-attributes';

// Only static, single-material meshes from the private physical scene cross this boundary.
// The worker never receives the scene, camera, textures, materials or editable documents.
type Geometry = { attributes: Record<string, PackedAttribute>; index?: PackedAttribute };
type Instance = {
  geometry: Geometry;
  matrix: number[];
  material: number;
  blockerSide: number;
  acrylic: boolean;
};
export type ModelGeometryInput = Instance[];

export type ModelGeometryReply = StudioTriangles | { error: string };

export function describeModelGeometry(scene: THREE.Object3D, skip?: THREE.Object3D) {
  const geometries = new Map<THREE.BufferGeometry, Geometry>();
  const materials: THREE.Material[] = [];
  const slots = new Map<THREE.Material, number>();
  const instances: Instance[] = [];
  const lights: THREE.RectAreaLight[] = [];
  scene.traverseVisible((object) => {
    if (object instanceof THREE.Light) {
      if (!(object instanceof THREE.RectAreaLight))
        throw new Error('The Model studio supports rectangular area lights only.');
      lights.push(object);
    }
    if (object === skip || !(object instanceof THREE.Mesh)) return;
    if (Array.isArray(object.material))
      throw new Error('Render requires one material per prepared surface.');
    const source: THREE.BufferGeometry = object.geometry;
    let geometry = geometries.get(source);
    if (!geometry) {
      const attributes: Record<string, PackedAttribute> = {};
      for (const key of ['position', 'normal', 'color', 'uv']) {
        const attribute = source.getAttribute(key);
        if (attribute) attributes[key] = packAttribute(attribute);
      }
      geometry = { attributes, index: source.index ? packAttribute(source.index) : undefined };
      geometries.set(source, geometry);
    }
    const paint: THREE.Material = object.material;
    let material = slots.get(paint);
    if (material === undefined) {
      material = materials.push(paint) - 1;
      slots.set(paint, material);
    }
    // An untextured, fully opaque side blocks a shadow ray regardless of
    // any closer layers. All other surfaces need ordered paint evaluation.
    const opaque =
      paint instanceof THREE.MeshPhysicalMaterial &&
      !paint.map &&
      !paint.vertexColors &&
      paint.opacity === 1 &&
      paint.alphaTest <= 1 &&
      paint.transmission === 0;
    instances.push({
      geometry,
      matrix: object.matrixWorld.toArray(),
      material,
      blockerSide: opaque ? paint.side : -1,
      acrylic: !!paint.userData.modelRenderAcrylic,
    });
  });
  if (!instances.length) throw new Error('Render requires a visible surface.');
  return { instances, materials, lights };
}

// Decode Three's normalized, half-float or interleaved attributes once per
// source. All world transforms and index writes target worker-owned arrays.
function readSurface({ attributes, index }: Geometry) {
  const position = unpackAttribute(attributes.position);
  const normal = attributes.normal && unpackAttribute(attributes.normal);
  const uv = attributes.uv && unpackAttribute(attributes.uv);
  const color = attributes.color && unpackAttribute(attributes.color);
  if (
    !Number.isSafeInteger(position.count) ||
    position.itemSize !== 3 ||
    (normal && (normal.count !== position.count || normal.itemSize !== 3)) ||
    (uv && (uv.count !== position.count || uv.itemSize !== 2)) ||
    (color && (color.count !== position.count || ![3, 4].includes(color.itemSize))) ||
    (index &&
      (index.size !== 1 ||
        index.normalized ||
        index.stride !== undefined ||
        !(
          index.array instanceof Uint16Array ||
          index.array instanceof Uint32Array ||
          index.array instanceof Uint8Array
        )))
  )
    throw new Error('Unsupported Assembly mesh attributes.');
  const indices = index?.array;
  const count = indices?.length ?? position.count;
  if (!count || count % 3) throw new Error('Invalid Assembly triangle range.');
  if (indices)
    for (let i = 0; i < count; i++)
      if (indices[i] >= position.count) throw new Error('Invalid Assembly vertex index.');
  if (normal) return { position, normal, uv, color, indices, count };
  const mesh = new THREE.BufferGeometry().setAttribute('position', position);
  if (indices) mesh.setIndex(new THREE.BufferAttribute(indices, 1));
  mesh.computeVertexNormals();
  return { position, normal: mesh.getAttribute('normal'), uv, color, indices, count };
}

export function packStudioGeometry(instances: ModelGeometryInput) {
  const sources = new Map<Geometry, ReturnType<typeof readSurface>>();
  let vertexCount = 0,
    indexCount = 0;
  for (const { geometry } of instances) {
    let source = sources.get(geometry);
    if (!source) {
      source = readSurface(geometry);
      sources.set(geometry, source);
    }
    vertexCount += source.position.count;
    indexCount += source.count;
  }
  checkStudioCapacity(vertexCount, indexCount / 3);
  const positions = new Float32Array(vertexCount * 3);
  const index = new Uint32Array(indexCount);
  const vertices = new Float32Array(vertexCount * 12);
  const slots = new Uint32Array(vertices.buffer);
  const world = new THREE.Matrix4(),
    normals = new THREE.Matrix3(),
    value = new THREE.Vector3();
  let first = 0,
    cursor = 0;
  for (const { matrix, geometry, material, blockerSide, acrylic } of instances) {
    const { position, normal, uv, color, indices, count } = sources.get(geometry)!;
    world.fromArray(matrix);
    normals.getNormalMatrix(world);
    const reverse = world.determinant() < 0;
    for (let i = 0; i < position.count; i++) {
      const at = (first + i) * 12;
      value
        .fromBufferAttribute(position, i)
        .applyMatrix4(world)
        .toArray(positions, (first + i) * 3);
      value.fromBufferAttribute(normal, i).applyNormalMatrix(normals).toArray(vertices, at);
      slots[at + 3] = material;
      vertices[at + 4] = color ? color.getX(i) : 1;
      vertices[at + 5] = color ? color.getY(i) : 1;
      vertices[at + 6] = color ? color.getZ(i) : 1;
      vertices[at + 7] = color?.itemSize === 4 ? color.getW(i) : 1;
      if (uv) {
        vertices[at + 8] = uv.getX(i);
        vertices[at + 9] = uv.getY(i);
      }
      // Fill the two spare words in the aligned 48-byte record. Traversal
      // can decide both cases without an indirect material buffer lookup.
      vertices[at + 10] = blockerSide;
      vertices[at + 11] = Number(acrylic);
    }
    // Reflecting a mesh reverses winding. Keep the vertex normals and
    // front-face convention aligned for acrylic entry and exit rays.
    for (let i = 0; i < count; i += 3) {
      const a = first + (indices ? indices[i] : i);
      const c = first + (indices ? indices[i + 2] : i + 2);
      index[cursor++] = reverse ? c : a;
      index[cursor++] = first + (indices ? indices[i + 1] : i + 1);
      index[cursor++] = reverse ? a : c;
    }
    first += position.count;
  }
  return { positions, index, vertices };
}
