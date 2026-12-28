import * as THREE from 'three';
import type { ModelCadObject } from '@/lib/assembly/cad/geometry';
import { modelCadRequiresPreparation } from '@/lib/assembly/cad/geometry';
import { modelEdgeColors, componentModelEstimateColor } from '../assembly/model-board-display';
import type { Footprint, FootprintModel } from '@/lib/pcb/board';
import { footprintPoint } from '@/lib/pcb/layout';
import type { SketchView } from '../assembly/cad/ModelCadSketchPanel';
import type { SketchReferences } from '../assembly/cad/ModelFeatureWorkspace';
import type { createSketchProjection } from '../assembly/cad/ModelSketchOverlay';
import type { useModelCadTools } from '../assembly/cad/useModelCadTools';
import { componentStepPlacement } from './component-step-scene';
import { createModelCadScene } from '../assembly/cad/model-cad-scene';
import {
  createModelCadSketchScene,
  modelCadSketchFrame,
} from '../assembly/cad/model-cad-sketch-scene';
import { snapDrill, type SketchPointer } from '../assembly/cad/model-cad-sketch-snaps';
import {
  createModelCadEdgeHighlight,
  disposeModelCadEdgeHighlight,
  pickModelCadEdge,
} from '../assembly/cad/model-cad-edges';

export type ComponentCadSettings = {
  cad: ReturnType<typeof useModelCadTools>;
  objects: readonly ModelCadObject[];
  ids: readonly string[];
  sketchRefs: SketchReferences;
};

/** CAD paint reflects the PCB's downward Y. Undo that reflection once before
 * KiCad's local model scale, rotation and offset. STEP data always stays Y up. */
export function componentCadFrame(model?: FootprintModel) {
  const frame = componentStepPlacement(model);
  frame.scale.y *= -1;
  frame.updateMatrixWorld(true);
  return frame;
}

export type ComponentCamera = THREE.OrthographicCamera | THREE.PerspectiveCamera;

export function componentViewSpan(camera: ComponentCamera, target: THREE.Vector3) {
  return camera instanceof THREE.OrthographicCamera
    ? (camera.top - camera.bottom) / camera.zoom
    : 2 *
        camera.position.distanceTo(target) *
        Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2));
}

/** Match the scale through the orbit target when changing projection. */
export function setComponentViewSpan(
  camera: ComponentCamera,
  target: THREE.Vector3,
  height: number,
) {
  if (camera instanceof THREE.OrthographicCamera) {
    camera.zoom = (camera.top - camera.bottom) / height;
  } else {
    const distance =
      height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2)));
    camera.position.sub(target).setLength(distance).add(target);
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

/** Keep all sketch projection, grid and snap math in the shared CAD frame,
 * including a nonuniformly scaled package in an existing model slot. */
export function componentSketchCamera(
  camera: ComponentCamera,
  frame: THREE.Group,
  local: THREE.OrthographicCamera,
) {
  camera.updateMatrixWorld(true);
  // Three cameras remove scale (including reflections) from the view matrix.
  // Keep the eye and ray direction rigid, and include the remaining affine
  // transform in the projection so project() and unproject() stay reciprocal.
  const inverse = frame.matrixWorld.clone().invert();
  const direction = camera.getWorldDirection(new THREE.Vector3()).transformDirection(inverse);
  local.position.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
  local.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), direction);
  local.near = camera.near;
  local.far = camera.far;
  local.updateMatrixWorld(true);
  local.projectionMatrix
    .copy(camera.projectionMatrix)
    .multiply(camera.matrixWorldInverse)
    .multiply(frame.matrixWorld)
    .multiply(local.matrixWorld);
  local.projectionMatrixInverse.copy(local.projectionMatrix).invert();
  return local;
}

export function componentWorkplane(frame: THREE.Group, view: SketchView) {
  const { center, u, v } = modelCadSketchFrame(view.plane, view.origin, view.placement);
  if (view.focus) center.addScaledVector(u, view.focus.x).addScaledVector(v, view.focus.y);
  center.applyMatrix4(frame.matrixWorld);
  const linear = new THREE.Matrix3().setFromMatrix4(frame.matrixWorld);
  u.applyMatrix3(linear);
  v.applyMatrix3(linear);
  const direction = u.clone().cross(v).normalize();
  if (view.reverseView && view.plane === 'YZ') direction.negate();
  return { center, direction, u, v };
}

function padCenters(footprint: Footprint | undefined, model?: FootprintModel) {
  if (!footprint) return [];
  const slot = componentStepPlacement(model);
  slot.updateMatrixWorld(true);
  const inverse = slot.matrixWorld.clone().invert();
  const sign = footprint.side === 'front' ? -1 : 1;
  return footprint.pads.map((pad) => {
    const center = pad.drill && pad.drillOffset ? footprintPoint(pad, pad.drillOffset) : pad;
    const point = new THREE.Vector3(center.x, sign * center.y, 0).applyMatrix4(inverse);
    return { x: point.x, y: point.y, snapLabel: pad.number ? 'Pad ' + pad.number : 'Drill' };
  });
}

export function createComponentCadView(
  scene: THREE.Scene,
  activeCamera: () => ComponentCamera,
  canvas: HTMLCanvasElement,
  projection: ReturnType<typeof createSketchProjection>,
  footprint: Footprint | undefined,
  model: FootprintModel | undefined,
  redraw: () => void,
  onError: (message: string) => void,
) {
  const frame = componentCadFrame(model);
  const solids = new THREE.Group();
  const preview = new THREE.Group();
  const sketch = new THREE.Group();
  frame.add(solids, preview, sketch);
  scene.add(frame);
  const localCamera = new THREE.OrthographicCamera();
  const sketchScene = createModelCadSketchScene(sketch, 10);
  const size = new THREE.Vector2();
  const pads = padCenters(footprint, model);
  const outlines = new Map<THREE.Mesh, THREE.LineSegments>();
  const outline = new THREE.LineBasicMaterial();
  const selectedLine = new THREE.LineBasicMaterial({ color: 0x154c91 });
  let selectedIds: readonly string[] = [];
  let edgesVisible = true;
  let highlighted: THREE.Group | undefined;
  let highlightKey = '';
  let draftError = '';
  let solidError = '';
  let seenObjects: readonly ModelCadObject[] | undefined;
  let seenPreview: ModelCadObject | null = null;
  let seenSketch: ComponentCadSettings['cad']['sketch'] = null;
  let gridKey = '';
  function releaseOutlines() {
    for (const edge of outlines.values()) {
      edge.removeFromParent();
      edge.geometry.dispose();
    }
    outlines.clear();
  }
  function decorate() {
    solids.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const active = selectedIds.includes(node.userData.modelCadId);
      node.material.color.set(active ? 0x639fda : componentModelEstimateColor);
      let edge = outlines.get(node);
      if (!edge && edgesVisible) {
        edge = new THREE.LineSegments(new THREE.EdgesGeometry(node.geometry, 15), outline);
        edge.raycast = () => {};
        outlines.set(node, edge);
        node.add(edge);
      }
      if (edge) {
        edge.visible = edgesVisible;
        edge.material = active ? selectedLine : outline;
      }
    });
  }
  const retained = createModelCadScene(solids, releaseOutlines, false, {
    onChange: () => {
      decorate();
      redraw();
    },
    onError: (message) => {
      solidError = message;
      onError(draftError || solidError);
    },
  });
  const changing = createModelCadScene(preview, () => {}, true, {
    onChange: redraw,
    onError: (message) => {
      draftError = message;
      onError(draftError || solidError);
    },
  });
  return {
    frame,
    solids,
    preview,
    sketch,
    update(
      settings: ComponentCadSettings,
      edges: boolean,
      dark: boolean,
      grid: boolean,
      snap: number,
    ) {
      const { cad, objects, sketchRefs } = settings;
      if (objects !== seenObjects) {
        retained.update(objects.filter(modelCadRequiresPreparation));
        seenObjects = objects;
      }
      if (seenPreview !== cad.preview) {
        seenPreview = cad.preview;
        changing.update(cad.preview ? [cad.preview] : []);
      }
      selectedIds = cad.selectedBodyIds;
      edgesVisible = edges;
      outline.color.set(dark ? modelEdgeColors.dark : modelEdgeColors.light);
      decorate();
      const nextGrid = [dark, grid, snap].join('/');
      if (seenSketch !== cad.sketch || gridKey !== nextGrid) {
        seenSketch = cad.sketch;
        gridKey = nextGrid;
        sketchScene.update(cad.sketch, dark, { visible: grid, spacing: snap });
      }
      sketchScene.setReferenceOpacity(sketchRefs.opacity);
      const selection = cad.edgeSelection;
      const key = selection?.ids.length ? JSON.stringify(selection) : '';
      if (key !== highlightKey) {
        highlightKey = key;
        if (highlighted) {
          highlighted.removeFromParent();
          disposeModelCadEdgeHighlight(highlighted);
        }
        highlighted = undefined;
        if (key && selection) {
          highlighted = createModelCadEdgeHighlight(selection.object, selection.ids);
          frame.add(highlighted);
        }
      }
    },
    render(
      { cad, sketchRefs }: ComponentCadSettings,
      visible: boolean,
      replaced: readonly string[],
    ) {
      const drawing = cad.sketchPhase === 'sketch';
      solids.visible = drawing ? sketchRefs.solids && sketchRefs.opacity > 0 : visible;
      for (const node of solids.children)
        node.visible = !replaced.includes(node.userData.modelCadId);
      size.set(canvas.clientWidth, canvas.clientHeight);
      if (cad.sketch && size.x && size.y) {
        componentSketchCamera(activeCamera(), frame, localCamera);
        sketchScene.updateView({ camera: localCamera, width: size.x, height: size.y });
      }
      projection.update(localCamera, size, cad.sketch);
    },
    pickEdge({ cad }: ComponentCadSettings, x: number, y: number) {
      const selection = cad.edgeSelection;
      if (!selection) return;
      const rect = canvas.getBoundingClientRect();
      cad.toggleEdge(
        pickModelCadEdge({
          scene,
          object: selection.object,
          camera: activeCamera(),
          viewport: rect,
          frame: frame.matrixWorld,
          point: { x: x - rect.left, y: y - rect.top },
        }),
      );
    },
    point(
      ray: THREE.Ray,
      { cad, sketchRefs }: ComponentCadSettings,
      gridStep: number,
      alt: boolean,
    ): { point: SketchPointer | null; tolerance: number } {
      const current = cad.sketch;
      if (current?.phase !== 'sketch') return { point: null, tolerance: 0 };
      const axes = modelCadSketchFrame(current.plane, current.origin, current.placement);
      const { center, u, v, normal } = axes;
      const inFrame = ray.clone().applyMatrix4(frame.matrixWorld.clone().invert());
      const hit = inFrame.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center),
        new THREE.Vector3(),
      );
      if (!hit) return { point: null, tolerance: 0 };
      const view = projection.snapshot();
      const tolerance = view
        ? 8 / Math.max(Math.hypot(view.ux, view.uy), Math.hypot(view.vx, view.vy))
        : 0;
      if (
        !alt &&
        (cad.ruler.mode ? cad.ruler.mode === 'distance' : current.snapDrills) &&
        sketchRefs.board &&
        sketchRefs.opacity &&
        sketchRefs.drills
      ) {
        const pad = snapDrill(hit, axes, pads, tolerance);
        if (pad) return { point: pad, tolerance };
      }
      hit.sub(center);
      const point = { x: hit.dot(u), y: hit.dot(v) };
      if (cad.ruler.mode)
        return { point: alt ? point : cad.ruler.snap(point, tolerance), tolerance };
      if (!alt && current.shape === 'polygon' && !current.closed && current.points.length >= 3) {
        const first = current.points[0];
        if (Math.hypot(first.x - point.x, first.y - point.y) <= tolerance)
          return { point: { ...first, snapLabel: 'Close profile' }, tolerance };
      }
      return { point: { ...point, gridStep: sketchRefs.gridSnap ? gridStep : null }, tolerance };
    },
    retry() {
      retained.retry();
      changing.retry();
    },
    dispose() {
      retained.dispose();
      changing.dispose();
      sketchScene.dispose();
      if (highlighted) {
        highlighted.removeFromParent();
        disposeModelCadEdgeHighlight(highlighted);
      }
      outline.dispose();
      selectedLine.dispose();
      frame.removeFromParent();
    },
  };
}
