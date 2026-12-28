import assert from 'node:assert/strict';
import * as THREE from 'three';
import { defaultModelBoardDisplay } from '../../../components/assembly/model-board-display.ts';
import { createModelBoardDisplayGroups } from '../../../components/assembly/model-board-surfaces.ts';
import { disposeModelGroup, modelMeshGroup } from '../../../components/assembly/model-mesh.ts';
import { modelRenderFloorName } from '../../../components/assembly/render/model-render-floor.ts';
import {
  describeModelGeometry,
  packStudioGeometry,
} from '../../../components/assembly/render/model-render-geometry.ts';
import { createModelRenderScene } from '../../../components/assembly/render/model-render-scene.ts';
import { createModelExplodedView } from '../../../components/assembly/model-exploded-view.ts';
import { studioTree } from '../../../components/assembly/render/model-render-tree.ts';
import { packStudioTriangles } from '../../../components/assembly/render/model-render-triangles.ts';
import { createEmptyPCB } from '../../../lib/pcb/layout.ts';

// Scoped imports load separate Three.js classes. Build the objects in the
// graph that will identify Mesh and BufferAttribute instances, using the
// same numeric STEP data, placement and material partition in both graphs.
export function createAssemblyScene(previews) {
  const pcb = createEmptyPCB();
  const root = new THREE.Group();
  const components = new THREE.Group();
  root.add(components);
  const layers = createModelBoardDisplayGroups(root, defaultModelBoardDisplay());
  for (const [i, meshes] of previews.entries()) {
    const model = modelMeshGroup(meshes);
    for (const side of ['front', 'back']) {
      const instance = model.clone();
      const direction = side === 'front' ? 1 : -1;
      const id = 'part-' + i + '-' + side;
      instance.userData.footprintId = id;
      instance.rotation.z = (i * Math.PI) / 11;
      instance.scale.y = direction;
      instance.position.set(45 * (i % 4), 45 * Math.floor(i / 4), direction * 0.8);
      pcb.footprints.push({
        id,
        symbolId: null,
        libraryId: 'Bench:STEP',
        side,
        x: instance.position.x,
        y: -instance.position.y,
        rotation: 0,
        pads: [],
        graphics: [],
      });
      components.add(instance);
    }
  }
  const studio = createModelRenderScene(root);
  studio.sync(new THREE.Box3().setFromObject(root), false);
  const floor = studio.scene.getObjectByName(modelRenderFloorName);
  assert.ok(floor);
  const { instances } = describeModelGeometry(studio.scene, floor);
  const poses = () => components.children.map((part) => part.position.toArray());
  const { positions, index } = packStudioGeometry(instances);
  return {
    positions,
    index,
    components: pcb.footprints.length,
    surfaces: instances.length,
    poses,
    tree: () => studioTree(positions, index),
    renderPacket: () => packStudioTriangles(instances),
    explodeAndRestore() {
      // A fresh view measures each transformed mesh on every pass.
      const view = createModelExplodedView(pcb, components, layers);
      view.apply({ distance: 2 });
      const moved = poses();
      view.apply({ distance: 0 });
      return moved;
    },
    dispose() {
      studio.dispose();
      disposeModelGroup(root);
    },
  };
}
