import * as THREE from 'three';
import {
  modelCadColor,
  modelCadRequiresPreparation,
  type ModelCadObject,
} from '@/lib/assembly/cad/geometry';
import type { MeshData } from '../model-mesh';
import { disposeModelGroup } from '../model-mesh';
import { modelEdgeColors } from '../model-board-display';

/** Apply the native-axis pose without rebuilding a solid's local geometry. */
export function setModelCadPose(
  mesh: THREE.Object3D,
  object: Pick<ModelCadObject, 'position' | 'rotation'>,
) {
  mesh.position.set(object.position.x, -object.position.y, object.position.z);
  mesh.rotation.set(
    (-object.rotation.x * Math.PI) / 180,
    (object.rotation.y * Math.PI) / 180,
    (-object.rotation.z * Math.PI) / 180,
    'XYZ',
  );
}

export const acrylicOptics = { transmission: 0.92, ior: 1.49 } as const;

type AcrylicMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
function transparentAcrylic(mesh: THREE.Object3D): mesh is AcrylicMesh {
  return (
    mesh instanceof THREE.Mesh &&
    mesh.material instanceof THREE.MeshPhysicalMaterial &&
    mesh.material.opacity > 0 &&
    mesh.material.opacity < 1
  );
}

/** Thin editor-only lines on real acrylic creases, including bore and vent rims. */
export function createModelCadAcrylicRims(...sources: THREE.Group[]) {
  const group = new THREE.Group();
  group.visible = false;
  group.renderOrder = 4;
  group.userData.modelMeasurementExcluded = true;
  type Rim = THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
  const entries = new Map<AcrylicMesh, Rim>();
  function release(mesh: AcrylicMesh, rim: Rim) {
    group.remove(rim);
    rim.geometry.dispose();
    rim.material.dispose();
    entries.delete(mesh);
  }
  return {
    group,
    sync() {
      const retained = new Set<AcrylicMesh>();
      for (const source of sources) {
        for (const body of source.children) {
          if (body.userData.modelCadMaterial !== 'pmma') continue;
          body.traverse((mesh) => {
            if (!transparentAcrylic(mesh)) return;
            retained.add(mesh);
            let rim = entries.get(mesh);
            if (!rim) {
              rim = new THREE.LineSegments(
                new THREE.EdgesGeometry(mesh.geometry, 30),
                new THREE.LineBasicMaterial({ transparent: true, depthWrite: false }),
              );
              rim.userData.modelCadAcrylicRim = true;
              rim.raycast = () => {};
              rim.matrixAutoUpdate = false;
              entries.set(mesh, rim);
              group.add(rim);
            }
            mesh.updateWorldMatrix(true, false);
            rim.matrix.copy(mesh.matrixWorld);
            rim.matrixWorldNeedsUpdate = true;
            rim.visible = source.visible && body.visible && mesh.visible;
          });
        }
      }
      for (const [mesh, rim] of entries) if (!retained.has(mesh)) release(mesh, rim);
    },
    draw(dark: boolean, selected: readonly string[], render: () => void) {
      for (const [mesh, rim] of entries) {
        const active = selected.includes(mesh.userData.modelCadId);
        rim.material.color.set(
          active
            ? dark
              ? 0xffffff
              : 0x202020
            : dark
              ? modelEdgeColors.dark
              : modelEdgeColors.light,
        );
        rim.material.opacity = Math.min(
          active ? 0.9 : 0.6,
          mesh.material.opacity * (active ? 3 : 2),
        );
      }
      group.visible = entries.size > 0;
      try {
        render();
      } finally {
        group.visible = false;
      }
    },
    dispose() {
      for (const [mesh, rim] of entries) release(mesh, rim);
      group.removeFromParent();
    },
  };
}

function cadMaterial(object: ModelCadObject, preview: boolean) {
  // A finished edge needs its actual surface shading to judge the size.
  const ghost = preview && !object.finishes && !object.edgeTreatment;
  const opacity = ghost ? Math.min(object.opacity, 0.45) : object.opacity;
  const acrylic = object.material === 'pmma';
  const surface = {
    color: modelCadColor(object),
    metalness: object.material === 'aluminium' ? 0.82 : acrylic ? 0 : 0.05,
    roughness: acrylic ? 0.16 : 0.34,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity === 1,
    // Both the primitive and kernel meshes include the entire outer shell.
    side: THREE.FrontSide,
  };
  return acrylic && surface.transparent
    ? new THREE.MeshPhysicalMaterial({ ...surface, ...acrylicOptics })
    : new THREE.MeshStandardMaterial(surface);
}

function primitiveGeometry(object: ModelCadObject) {
  const { size } = object;
  if (object.kind === 'cone') return new THREE.ConeGeometry(size.x / 2, size.z, 96).rotateX(Math.PI / 2);
  if (object.kind === 'sphere') return new THREE.SphereGeometry(size.x / 2, 96, 48);
  const outline = new THREE.Shape();
  if (object.kind === 'cylinder') outline.absarc(0, 0, size.x / 2, 0, 2 * Math.PI, false);
  else {
    outline.moveTo(-size.x / 2, -size.y / 2);
    outline.lineTo(size.x / 2, -size.y / 2);
    outline.lineTo(size.x / 2, size.y / 2);
    outline.lineTo(-size.x / 2, size.y / 2);
    outline.closePath();
  }

  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: size.z,
    bevelEnabled: false,
    curveSegments: 48,
  });
  return geometry.translate(0, 0, -size.z / 2);
}

/** Native PCB axes are reflected across Y for the existing Three scene. */
export function modelCadMesh(object: ModelCadObject, preview = false) {
  if (modelCadRequiresPreparation(object))
    throw new Error('Prepare this CAD feature with the geometry kernel before displaying it.');
  const mesh = new THREE.Mesh(primitiveGeometry(object), cadMaterial(object, preview));
  mesh.name = object.name;
  setModelCadPose(mesh, object);
  mesh.userData.modelCadId = object.id;
  mesh.userData.modelCadMaterial = object.material;
  mesh.userData.modelCadPreview = preview;
  return mesh;
}

/** The fixed kernel's local STEP faces, reflected into the same scene axes as primitives. */
export function modelCadKernelMesh(
  object: ModelCadObject,
  meshes: readonly MeshData[],
  preview = false,
): THREE.Group {
  const group = new THREE.Group();
  try {
    for (const [meshIndex,source] of meshes.entries()) {
      const positions = [...source.attributes.position.array];
      const normals = source.attributes.normal ? [...source.attributes.normal.array] : null;
      for (let i = 1; i < positions.length; i += 3) positions[i] = -positions[i];
      if (normals) for (let i = 1; i < normals.length; i += 3) normals[i] = -normals[i];
      const indices = [...source.index.array];
      for (let i = 0; i < indices.length; i += 3)
        [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(indices);
      if (normals) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      else geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, cadMaterial(object, preview));
      mesh.userData.modelCadId = object.id;
      mesh.userData.modelCadMeshIndex = meshIndex;
      mesh.userData.modelCadMaterial = object.material;
      mesh.userData.modelCadPreview = preview;
      group.add(mesh);
    }
    group.name = object.name;
    group.userData.modelCadId = object.id;
    group.userData.modelCadMaterial = object.material;
    group.userData.modelCadPreview = preview;
    setModelCadPose(group, object);
    return group;
  } catch (error) {
    disposeModelGroup(group);
    throw error;
  }
}
