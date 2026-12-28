import * as THREE from 'three';
import {
  modelCadGeometryKey,
  modelCadRequiresPreparation,
  type ModelCadObject,
} from '../../../lib/assembly/cad/geometry';
import { disposeModelGroup, type MeshData } from '../model-mesh';
import { prepareModelCadPreview } from './model-cad-preview';
import { modelCadUsesResultTopology } from './model-cad-selection';
import {
  modelCadTopology,
  type ModelCadDisplayEdge,
  type ModelCadSurface,
} from './model-cad-boundaries';
import { modelCadKernelMesh, modelCadMesh, setModelCadPose } from './model-cad-mesh';
import { panelPrinting } from '../model-panel-labels';

// Snapshot only the parameters that construct the mesh. Names, feature IDs and
// world poses do not change its local geometry or presentation material.
const meshKey = (body: ModelCadObject) =>
  JSON.stringify([modelCadGeometryKey(body), body.material, body.opacity, body.color]);

type Entry = {
  body: ModelCadObject;
  mesh: THREE.Object3D;
  key: string;
  control?: AbortController;
  failed?: string;
  topology?: ReturnType<typeof modelCadTopology>;
  pendingMeshes?: readonly MeshData[];
  printing?: THREE.Group;
  printKey?: string;
};
function updatePrinting(entry: Entry) {
  const key = JSON.stringify(entry.body.labels);
  if (entry.printKey === key || entry.mesh.userData.modelCadPending) return;
  if (entry.printing) {
    entry.printing.removeFromParent();
    disposeModelGroup(entry.printing);
  }
  entry.printKey = key;
  entry.printing = entry.body.labels && panelPrinting(entry.body);
  if (entry.printing) entry.mesh.add(entry.printing);
}
type Options = {
  active?: () => boolean;
  onChange?: () => void;
  onError?: (message: string) => void;
  loadAdvanced?: (body: ModelCadObject, signal: AbortSignal) => Promise<readonly MeshData[]>;
};

/** A pending or failed placeholder cannot stand in for the installed solid. */
export function hasModelCadPreview(group: THREE.Group) {
  return (
    group.visible && group.children.some((node) => node.visible && !node.userData.modelCadPending)
  );
}

/** Own one scene-local CAD group, never shared component templates or other previews. */
export function createModelCadScene(
  root: THREE.Group,
  restoreSelection: () => void,
  preview = false,
  options: Options = {},
) {
  const entries = new Map<string, Entry>();
  let order: string[] = [];
  let disposed = false;
  let reportedError = '';
  function reportErrors() {
    const message = [...entries.values()].find((entry) => entry.failed)?.failed ?? '';
    if (message === reportedError) return;
    reportedError = message;
    options.onError?.(message);
  }
  function reorder() {
    const ordered = order.map((id) => entries.get(id)?.mesh).filter((mesh) => !!mesh);
    if (root.children.some((child, index) => child !== ordered[index]))
      for (const mesh of ordered) root.add(mesh);
  }
  function publish(entry: Entry, meshes: readonly MeshData[]) {
    if (options.active?.() === false) {
      // A hidden view retains owned face data, without creating Three resources.
      entry.pendingMeshes = structuredClone(meshes);
      return;
    }
    const mesh = modelCadKernelMesh(entry.body, meshes, preview);
    if (!preview && modelCadUsesResultTopology(entry.body))
      entry.topology = modelCadTopology(meshes);
    restoreSelection();
    root.remove(entry.mesh);
    disposeModelGroup(entry.mesh);
    entry.mesh = mesh;
    updatePrinting(entry);
    root.add(mesh);
    reorder();
    options.onChange?.();
    reportErrors();
  }
  function failed(entry: Entry, error: unknown) {
    if (disposed || entry.control?.signal.aborted || entries.get(entry.body.id) !== entry) return;
    entry.failed = error instanceof Error ? error.message : 'CAD preview failed.';
    reportErrors();
  }
  function load(entry: Entry) {
    if (entry.failed || options.active?.() === false) return;
    if (entry.pendingMeshes) {
      const meshes = entry.pendingMeshes;
      entry.pendingMeshes = undefined;
      try {
        publish(entry, meshes);
      } catch (error) {
        failed(entry, error);
      }
      return;
    }
    if (entry.control) return;
    const control = new AbortController();
    entry.control = control;
    const request = options.loadAdvanced
      ? options.loadAdvanced(entry.body, control.signal)
      : prepareModelCadPreview(entry.body, control.signal).then((result) => result.meshes);
    void request
      .then((meshes) => {
        if (disposed || control.signal.aborted || entries.get(entry.body.id) !== entry) return;
        publish(entry, meshes);
      })
      .catch((error: unknown) => failed(entry, error));
  }
  function topology(body: ModelCadObject) {
    const entry = entries.get(body.id);
    // A replacement preview hides the source mesh. Its topology is still
    // needed for additive picks on the unchanged base during treatment.
    if (!entry?.topology || (entry.body !== body && entry.key !== meshKey(body))) return;
    return entry.topology;
  }
  return {
    faces(body: ModelCadObject): readonly ModelCadSurface[] {
      return topology(body)?.faces ?? [];
    },
    edges(body: ModelCadObject): readonly ModelCadDisplayEdge[] {
      return topology(body)?.edges ?? [];
    },
    update(objects: readonly ModelCadObject[]) {
      if (disposed) return;
      const next = objects.map((body) => ({ body, key: meshKey(body) }));
      const keys = new Map(next.map(({ body, key }) => [body.id, key]));
      const retired = [...entries].filter(([id, entry]) => keys.get(id) !== entry.key);
      // Selection retains its own material copies and detached mesh references.
      // Restore those before removing or disposing any source mesh.
      if (
        retired.length ||
        next.some(({ body }) => {
          const entry = entries.get(body.id);
          return entry?.printing && entry.printKey !== JSON.stringify(body.labels);
        })
      )
        restoreSelection();
      for (const [id, entry] of retired) {
        entry.control?.abort();
        entry.pendingMeshes = undefined;
        root.remove(entry.mesh);
        disposeModelGroup(entry.mesh);
        entries.delete(id);
      }
      order = objects.map((body) => body.id);
      for (const { body, key } of next) {
        let entry = entries.get(body.id);
        if (!entry) {
          entry = {
            body,
            mesh: modelCadRequiresPreparation(body)
              ? new THREE.Group()
              : modelCadMesh(body, preview),
            key,
          };
          entries.set(body.id, entry);
          if (modelCadRequiresPreparation(body)) {
            entry.mesh.userData.modelCadId = body.id;
            entry.mesh.userData.modelCadPending = true;
          }
          root.add(entry.mesh);
        }
        entry.body = body;
        setModelCadPose(entry.mesh, body);
        entry.mesh.name = body.name;
        updatePrinting(entry);
        if (modelCadRequiresPreparation(body)) load(entry);
      }
      // Preserve native order for equal-depth picks without detach/attach work
      // during the usual pose update or append-only creation.
      reorder();
      reportErrors();
    },
    retry() {
      for (const entry of entries.values()) {
        if (!entry.failed) continue;
        entry.failed = undefined;
        entry.control = undefined;
        load(entry);
      }
      reportErrors();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      restoreSelection();
      for (const entry of entries.values()) {
        entry.control?.abort();
        entry.pendingMeshes = undefined;
        root.remove(entry.mesh);
        disposeModelGroup(entry.mesh);
      }
      entries.clear();
    },
  };
}
