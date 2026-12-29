import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { RotateCw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import ModelCadOverlay from '../assembly/cad/ModelCadOverlay';
import { hasModelCadPreview } from '../assembly/cad/model-cad-scene';
import { createSketchFit, fitModelFeature } from '../assembly/cad/model-cad-sketch-scene';
import { createModelCadOperandGhosts } from '../assembly/cad/model-cad-operand-ghosts';
import { MeasurementReadout, ModelMeasurementDrawing } from '../CanvasMeasurement';
import type { CanvasMeasurement, MeasurementPoint } from '@/lib/canvas-measurement';
import { pickSurfacePoint, projectSurfacePoint } from '../assembly/model-surface-measurement';
import { createSketchProjection } from '../assembly/cad/ModelSketchOverlay';
import type { SketchView } from '../assembly/cad/ModelCadSketchPanel';
import {
  createComponentCadView,
  componentWorkplane,
  componentViewSpan,
  setComponentViewSpan,
  type ComponentCamera,
  type ComponentCadSettings,
} from './component-cad-view';
import { modelCadRequiresPreparation } from '@/lib/assembly/cad/geometry';
import { createModelPreviewSurface, prepareModelPreviewSurface } from '../assembly/model-preview-surface';
import type { ComponentStepBody } from '@/lib/assembly/component-step';
import type { Footprint, FootprintModel } from '@/lib/pcb/board';
import {
  componentPadGuides,
  componentRingGeometry,
  componentStepPlacement,
  setComponentStepPose,
  stepDragPoint,
  stepDragPosition,
  stepNudge,
  type StepAxis,
} from './component-step-scene';
import type { ModelSketchPointer } from '../assembly/cad/ModelSketchCoordinates';
import ModelSpatialScale, { modelScaleAxes } from '../assembly/ModelSpatialScale';
import type { DrawingPresentation } from './component-drawing-presentation';
import { createModelReferencePlane } from '../assembly/model-ground-scene';
import { disposeModelGroup, modelMeshGroup, type MeshData } from '../assembly/model-mesh';
import {
  componentModelEstimateColor,
  modelBoardDisplayColors,
  modelEdgeColors,
} from '../assembly/model-board-display';
import useCanvasBrightness from '../useCanvasBrightness';
import styles from './ComponentDrawingEditor.module.css';

type ViewDirection = readonly [number, number, number];
export type ComponentStepPreviewHandle = {
  view: (direction: ViewDirection) => void;
  fit: (id?: string) => void;
  align: (view: SketchView) => void;
  leave: () => void;
  focus: () => void;
  pressing: () => boolean;
};
export type ComponentModelReference = { model: FootprintModel; meshes: MeshData[] };

type Props = ComponentCadSettings & {
  ref?: Ref<ComponentStepPreviewHandle>;
  footprint?: Footprint;
  model?: FootprintModel;
  references: readonly ComponentModelReference[];
  bodies: ComponentStepBody[];
  selected: number;
  measurement: CanvasMeasurement | null;
  snap: number;
  gridVisible: boolean;
  orthographic: boolean;
  visible: DrawingPresentation['step']['visible'];
  disabled: boolean;
  onReadyChange: (ready: boolean) => void;
  onSelect: (index: number) => void;
  onMove: (index: number, x: number, y: number, z: number) => void;
  onGesture: (active: boolean) => void;
  onCoordinates: (pointer: ModelSketchPointer) => void;
};

type SceneSettings = Props & { dark: boolean };

const coordinatePlanes = { x: 'YZ', y: 'XZ', z: 'XY' } as const;

function createPreview(
  canvas: HTMLCanvasElement,
  latest: { current: SceneSettings },
  onScaleChange: () => void,
  onFailure: (message: string) => void,
  projection: ReturnType<typeof createSketchProjection>,
  onCadError: (message: string) => void,
) {
  const { footprint } = latest.current;
  const vertices = footprint ? componentPadGuides(footprint) : [];
  const placement = footprint ? latest.current.model : undefined;
  const scene = new THREE.Scene();
  const solids = componentStepPlacement(placement);
  const guides = componentStepPlacement(placement);
  const references = new THREE.Group();
  const primitiveGhosts = new THREE.Group();
  const featureGhosts = new THREE.Group();
  const operandGhosts = [primitiveGhosts, featureGhosts].map(createModelCadOperandGhosts);
  references.userData.modelReference = true;
  const planeGroup = new THREE.Group();
  planeGroup.position.z = -0.05;
  const referencePlane = createModelReferencePlane(planeGroup);
  const orthographic = new THREE.OrthographicCamera();
  const perspective = new THREE.PerspectiveCamera(40, 1, 0.001, 1000);
  let camera: ComponentCamera = orthographic;
  camera.up.set(0, 0, 1).applyQuaternion(solids.quaternion);
  const orbit = new OrbitControls<ComponentCamera>(camera, canvas);
  orbit.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  orbit.zoomToCursor = true;
  orbit.minZoom = 0.01;
  orbit.maxZoom = 200;
  orbit.cursorStyle = 'grab';
  const light = new THREE.DirectionalLight(0xffffff, 2.2);
  light.position.set(4, -6, 8);
  const grid = new THREE.GridHelper(128, 128, 0x74878f, 0x87959c);
  grid.material.transparent = true;
  grid.material.opacity = 0.18;
  grid.material.depthWrite = false;
  const pads = vertices.length
    ? new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute(
          'position',
          new THREE.Float32BufferAttribute(vertices, 3),
        ),
        new THREE.LineBasicMaterial({ color: modelBoardDisplayColors.copper }),
      )
    : undefined;
  guides.add(planeGroup, grid);
  scene.add(
    light,
    new THREE.HemisphereLight(0xffffff, 0x858b9b, 2),
    guides,
    solids,
    references,
    primitiveGhosts,
    featureGhosts,
  );
  if (pads) scene.add(pads);
  // Share unit geometry across all solids and all edits. The cylinder's native axis is Y.
  const shapes = {
    box: new THREE.BoxGeometry(),
    cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 96).rotateX(Math.PI / 2),
  };
  const edges = {
    box: new THREE.EdgesGeometry(shapes.box),
    cylinder: new THREE.EdgesGeometry(shapes.cylinder, 10),
  };
  const rings = new Map<number, { shape: THREE.BufferGeometry; edge: THREE.EdgesGeometry }>();
  const normal = new THREE.MeshStandardMaterial({ color: componentModelEstimateColor, roughness: 0.8 });
  const selected = new THREE.MeshStandardMaterial({ color: 0x639fda, roughness: 0.5 });
  const line = new THREE.LineBasicMaterial({ color: modelEdgeColors.light });
  const highlight = new THREE.LineBasicMaterial({ color: 0x154c91 });
  let fixed: StepAxis = 'z';
  let planeSize = 4;
  const surface = prepareModelPreviewSurface(canvas);
  const renderer = createModelPreviewSurface(surface, scene, camera, {
    ready: () => latest.current.onReadyChange(true),
    failed: (message) => {
      events.abort();
      finish();
      orbit.enabled = false;
      latest.current.onReadyChange(false);
      onFailure(message);
    },
  });
  const render = () => {
    const direction = camera.position
      .clone()
      .sub(orbit.target)
      .normalize()
      .applyQuaternion(solids.quaternion.clone().invert());
    // Keep the mounting plane during orbit until it is nearly edge-on.
    const nextAxis =
      Math.abs(direction.z) > 0.05
        ? 'z'
        : Math.abs(direction.x) > Math.abs(direction.y)
          ? 'x'
          : 'y';
    const { cad, sketchRefs } = latest.current;
    const drawing = cad.sketchPhase === 'sketch';
    if (drawing && cad.sketch)
      latest.current.onCoordinates({
        plane: cad.sketch.plane,
        cursor: cad.ruler.overlay ? cad.ruler.overlay.cursor : cad.sketch.cursor,
      });
    else if (fixed !== nextAxis)
      latest.current.onCoordinates({
        plane: coordinatePlanes[nextAxis],
        cursor: null,
      });
    fixed = nextAxis;
    const { snap, gridVisible, visible, dark } = latest.current;
    line.color.set(dark ? modelEdgeColors.dark : modelEdgeColors.light);
    grid.visible = !drawing && gridVisible && fixed !== 'z';
    solids.visible = drawing ? sketchRefs.solids && sketchRefs.opacity > 0 : visible.solids;
    references.visible = drawing
      ? sketchRefs.components && sketchRefs.opacity > 0
      : visible.references;
    if (pads)
      pads.visible = drawing ? sketchRefs.board && sketchRefs.opacity > 0 : visible.footprint;
    const replaced =
      cad.preview && hasModelCadPreview(cadView.preview) ? cad.previewReplacedIds : [];
    for (const mesh of solids.children) mesh.visible = !replaced.includes(mesh.userData.modelCadId);
    cadView.render(latest.current, visible.solids, replaced);
    if (
      cad.tool === 'boolean' ||
      primitiveGhosts.children.length ||
      featureGhosts.children.length
    ) {
      const operands = cad.tool === 'boolean' && visible.solids ? replaced : [];
      operandGhosts[0].update(solids, operands, dark);
      operandGhosts[1].update(cadView.solids, operands, dark);
    }
    const span = componentViewSpan(camera, orbit.target);
    referencePlane.update({
      size: planeSize,
      spacing: snap,
      unitsPerPixel: span / (canvas.clientHeight * Math.min(guides.scale.x, guides.scale.y)),
      dark,
      visible: !drawing && visible.referencePlane,
      gridVisible,
    });
    if (grid.visible) {
      // Side editing keeps its own snap guide when the mounting plane is edge-on.
      grid.rotation.set(0, 0, fixed === 'x' ? Math.PI / 2 : 0);
      const scale = Math.min(guides.scale.x, guides.scale.y, guides.scale.z);
      const rows = Math.max(1, canvas.clientHeight / 18);
      const step = snap * Math.max(1, 2 ** Math.ceil(Math.log2(span / (rows * scale * snap))));
      grid.scale.setScalar(step);
      const center = guides.worldToLocal(orbit.target.clone());
      grid.position.copy(center.divideScalar(step).round().multiplyScalar(step));
      grid.position[fixed] = 0;
    }
    renderer.render();
    onScaleChange();
  };
  let deferredFit: { id?: string } | undefined;
  const cadView = createComponentCadView(
    scene,
    () => camera,
    canvas,
    projection,
    footprint,
    placement,
    () => {
      if (deferredFit && !beforeSketch && !drag) fit(deferredFit.id);
      else render();
    },
    onCadError,
  );
  orbit.addEventListener('start', () => {
    deferredFit = undefined;
  });
  orbit.addEventListener('change', render);

  let viewSize = 10;
  function setProjection(flat: boolean) {
    const next = flat ? orthographic : perspective;
    if (camera === next) return;
    const span = componentViewSpan(camera, orbit.target);
    next.position.copy(camera.position);
    next.up.copy(camera.up);
    next.quaternion.copy(camera.quaternion);
    next.near = camera.near;
    next.far = camera.far;
    camera = next;
    orbit.object = camera;
    renderer.setCamera(camera);
    setComponentViewSpan(camera, orbit.target, span);
    orbit.update();
  }
  let fittedSketch: ReturnType<typeof createSketchFit> | null = null;
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const units = viewSize / Math.min(width, height);
    orthographic.right = (width * units) / 2;
    orthographic.left = -orthographic.right;
    orthographic.top = (height * units) / 2;
    orthographic.bottom = -orthographic.top;
    if (fittedSketch && !fittedSketch(canvas)) fittedSketch = null;
    orthographic.updateProjectionMatrix();
    perspective.aspect = width / height;
    perspective.updateProjectionMatrix();
    const distance = orthographic.top / Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2));
    orbit.minDistance = distance / orbit.maxZoom;
    orbit.maxDistance = distance / orbit.minZoom;
    if (camera === perspective) perspective.far = Math.max(perspective.far, orbit.maxDistance * 2);
    renderer.setSize(width, height, false);
    render();
  }
  function view(direction: ViewDirection) {
    if (drag) return;
    const [x, y, z] = direction;
    const top = !x && !y;
    camera.up.set(0, top ? 1 : 0, top ? 0 : 1).applyQuaternion(solids.quaternion);
    const distance = camera.position.distanceTo(orbit.target);
    camera.position
      .set(x, y, z)
      .normalize()
      .applyQuaternion(solids.quaternion)
      .multiplyScalar(distance)
      .add(orbit.target);
    orbit.update();
    render();
  }
  function zoom(factor: number) {
    if (drag) return;
    deferredFit = undefined;
    const baseSpan = orthographic.top - orthographic.bottom;
    const span = THREE.MathUtils.clamp(
      componentViewSpan(camera, orbit.target) / factor,
      baseSpan / orbit.maxZoom,
      baseSpan / orbit.minZoom,
    );
    setComponentViewSpan(camera, orbit.target, span);
    orbit.update();
    render();
  }
  function fit(id?: string) {
    if (drag) return;
    const { cad } = latest.current;
    if (beforeSketch && cad.sketchPhase === 'sketch' && cad.sketch) {
      align(cad.sketch);
      return;
    }
    deferredFit = undefined;
    const focusPreview = !id && (cad.sketchPhase === 'profile' || cad.sketchPhase === 'extrude');
    const feature = focusPreview ? fitModelFeature(cadView.sketch, camera, canvas) : null;
    const box = feature?.bounds ?? new THREE.Box3();
    for (const parent of [solids, cadView.solids, cadView.preview]) {
      parent.updateWorldMatrix(true, true);
      if (focusPreview || (!id && parent === cadView.preview && !cad.preview)) continue;
      if (!parent.visible) continue;
      for (const node of parent.children) {
        if (!node.visible || (id && node.userData.modelCadId !== id)) continue;
        if (node instanceof THREE.Group && !node.children.length) deferredFit = { id };
        else box.expandByObject(node);
      }
    }
    if (!id && !focusPreview) {
      if (references.children.length && references.visible) box.expandByObject(references);
      if (pads?.visible) box.expandByObject(pads);
    }
    if (box.isEmpty() && (id || focusPreview)) return;
    const center = feature?.target ?? box.getCenter(new THREE.Vector3());
    viewSize = feature
      ? feature.span * Math.min(1, canvas.clientWidth / canvas.clientHeight)
      : (box.getSize(new THREE.Vector3()).length() || 8) * 1.2;
    // Fit the draft first. Size the reference around its local origin without feeding it back into Fit.
    guides.updateWorldMatrix(true, false);
    const localBounds = box.clone().applyMatrix4(guides.matrixWorld.clone().invert());
    const extent = localBounds.isEmpty()
      ? 0
      : Math.max(-localBounds.min.x, localBounds.max.x, -localBounds.min.y, localBounds.max.y);
    planeSize = Math.max(
      (viewSize * 0.45) / Math.max(guides.scale.x, guides.scale.y),
      extent * 1.35,
    );
    camera.zoom = 1;
    camera.near = 0.001;
    camera.far = viewSize * 100;
    const direction = camera.position.clone().sub(orbit.target).normalize();
    if (!direction.lengthSq())
      direction.set(1, -1, 1).normalize().applyQuaternion(solids.quaternion);
    camera.position
      .copy(direction)
      .multiplyScalar(
        camera === perspective
          ? (viewSize * Math.max(1, canvas.clientHeight / (canvas.clientWidth || 1))) /
              (2 * Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2)))
          : 4 * viewSize,
      )
      .add(center);
    orbit.target.copy(center);
    orbit.minDistance = 0;
    orbit.maxDistance = Infinity;
    orbit.update();
    resize();
  }

  let beforeSketch:
    | {
        position: THREE.Vector3;
        up: THREE.Vector3;
        target: THREE.Vector3;
        quaternion: THREE.Quaternion;
        zoom: number;
        viewSize: number;
        near: number;
        far: number;
      }
    | undefined;
  function align(current: SketchView) {
    if (drag) return;
    beforeSketch ??= {
      position: camera.position.clone(),
      up: camera.up.clone(),
      target: orbit.target.clone(),
      quaternion: camera.quaternion.clone(),
      zoom: camera.zoom,
      viewSize,
      near: camera.near,
      far: camera.far,
    };
    deferredFit = undefined;
    setProjection(true);
    const { center, u, v, direction } = componentWorkplane(cadView.frame, current);
    orbit.enableRotate = false;
    orbit.target.copy(center);
    fittedSketch = null;
    if (current.span) {
      const span = { x: current.span.x * u.length(), y: current.span.y * v.length() };
      viewSize = 1.35 * Math.max(span.x, span.y, 0.5);
      camera.zoom = 1;
      fittedSketch = createSketchFit(orthographic, orbit.target, span);
    }
    camera.far = Math.max(camera.far, 4 * (center.length() + 2000));
    camera.up.copy(v).normalize();
    camera.position.copy(center).addScaledVector(direction, camera.far / 2);
    orbit.update();
    resize();
  }
  function leave() {
    if (!beforeSketch) return;
    const saved = beforeSketch;
    beforeSketch = undefined;
    fittedSketch = null;
    orbit.enableRotate = true;
    setProjection(latest.current.orthographic);
    orbit.target.copy(saved.target);
    camera.up.copy(saved.up);
    camera.position.copy(saved.position);
    camera.quaternion.copy(saved.quaternion);
    camera.zoom = saved.zoom;
    camera.near = saved.near;
    camera.far = saved.far;
    viewSize = saved.viewSize;
    orbit.minDistance = 0;
    orbit.maxDistance = Infinity;
    orbit.update();
    resize();
    latest.current.onCoordinates({ plane: coordinatePlanes[fixed], cursor: null });
  }
  const caster = new THREE.Raycaster();
  const previewInverse = new THREE.Matrix4();
  function aim(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    caster.setFromCamera(
      new THREE.Vector2(
        ((e.clientX - rect.left) * 2) / rect.width - 1,
        1 - ((e.clientY - rect.top) * 2) / rect.height,
      ),
      camera,
    );
  }
  const measureRay = new THREE.Raycaster();
  function projectMeasurement(point: MeasurementPoint) {
    return projectSurfacePoint(
      solids.localToWorld(new THREE.Vector3(point.x, point.y, point.z)),
      camera,
      canvas,
    );
  }
  function measurePoint(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    camera.updateMatrixWorld(true);
    const hit = pickSurfacePoint(
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
      !event.altKey,
      (at) => {
        measureRay.setFromCamera(
          new THREE.Vector2((2 * at.x) / rect.width - 1, 1 - (2 * at.y) / rect.height),
          camera,
        );
        return measureRay.intersectObjects([solids, cadView.solids, references], true);
      },
      (at) => projectSurfacePoint(new THREE.Vector3(at.x, -at.y, at.z), camera, canvas),
    );
    if (!hit) return null;
    // The shared picker speaks PCB coordinates. Read back the source STEP
    // coordinates even if the package slot has its own rotation and scale.
    const { x, y, z } = solids.worldToLocal(new THREE.Vector3(hit.x, -hit.y, hit.z));
    return { ...hit, x, y, z };
  }
  let sketchPress: number | null = null;
  function cancelSketchPointer() {
    if (sketchPress === null) return;
    const id = sketchPress;
    sketchPress = null;
    const { cad } = latest.current;
    (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.cancelPointer();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  let drag: {
    id: number;
    index: number;
    mesh: THREE.Object3D;
    inverse: THREE.Matrix4;
    start: THREE.Vector3;
    original: THREE.Vector3;
    fixed: StepAxis;
    clientX: number;
    clientY: number;
    reflected: boolean;
  } | null = null;
  function down(e: PointerEvent) {
    if (drag) {
      e.stopImmediatePropagation();
      return;
    }
    const { disabled, visible, bodies, selected, onSelect, ids, cad, snap } = latest.current;
    if (!e.isPrimary || e.button !== 0) return;
    canvas.focus({ preventScroll: true });
    if (latest.current.measurement && !cad.tool) {
      e.stopImmediatePropagation();
      if (!disabled) latest.current.measurement.place(measurePoint(e));
      return;
    }
    aim(e);
    if (cad.sketchPhase === 'sketch') {
      e.stopImmediatePropagation();
      if (disabled || !cad.sketch) return;
      const { point, tolerance } = cadView.point(caster.ray, latest.current, snap, e.altKey);
      if (!point) return;
      sketchPress = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
      (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.down(point, tolerance);
      return;
    }
    if (disabled || cad.selectionBlocked || !visible.solids || cad.profileWorkspace) return;
    if (cad.tool === 'edges') {
      e.stopImmediatePropagation();
      cadView.pickEdge(latest.current, e.clientX, e.clientY);
      return;
    }
    const hit = caster
      .intersectObjects(
        [
          ...solids.children,
          ...cadView.solids.children,
          ...primitiveGhosts.children,
          ...featureGhosts.children,
        ],
        true,
      )
      .find(
        ({ object }) => object instanceof THREE.Mesh && object.visible && object.parent?.visible,
      );
    if (!hit) return;
    if (cad.tool === 'boolean') {
      e.stopImmediatePropagation();
      const objectId = hit.object.userData.modelCadId ?? hit.object.parent?.userData.modelCadId;
      if (latest.current.objects.some((object) => object.id === objectId))
        cad.selectGeometry({ kind: 'body', objectId }, true);
      return;
    }
    const reflected = hit.object.parent !== solids;
    const mesh = reflected ? hit.object.parent! : hit.object;
    const index = ids.indexOf(mesh.userData.modelCadId);
    if (!bodies[index]) return;
    const inverse = mesh.parent!.matrixWorld.clone().invert();
    const start = stepDragPoint(caster.ray, inverse, mesh.position[fixed], fixed);
    e.stopImmediatePropagation();
    if (index !== selected) {
      onSelect(index);
      return;
    }
    if (!start) return;
    canvas.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      reflected,
      index,
      mesh,
      inverse,
      start,
      original: mesh.position.clone(),
      fixed,
      clientX: e.clientX,
      clientY: e.clientY,
    };
    orbit.enabled = false;
    canvas.style.cursor = 'move';
    latest.current.onGesture(true);
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary || (drag && drag.id !== e.pointerId)) return;
    if (latest.current.measurement && !latest.current.cad.tool) {
      if (!latest.current.disabled && !e.buttons) latest.current.measurement.move(measurePoint(e));
      return;
    }
    aim(e);
    const { cad } = latest.current;
    if (cad.sketchPhase === 'sketch') {
      if (!latest.current.disabled) {
        const { point } = cadView.point(caster.ray, latest.current, latest.current.snap, e.altKey);
        (cad.ruler.mode ? cad.ruler : cad.sketchInput.current)?.move(point);
      }
      return;
    }
    const axis = drag?.fixed ?? fixed;
    const inverse = drag?.inverse ?? previewInverse.copy(solids.matrixWorld).invert();
    const point = stepDragPoint(caster.ray, inverse, drag?.original[axis] ?? 0, axis);
    const { snap, onCoordinates } = latest.current;
    const snapped = (value: number) => Math.round(value / snap) * snap;
    onCoordinates({
      plane: coordinatePlanes[axis],
      cursor: point
        ? {
            x: snapped(axis === 'x' ? point.y : point.x),
            y: snapped(axis === 'z' ? point.y : point.z),
          }
        : null,
    });
    if (!drag) return;
    const { mesh, start, original } = drag;
    mesh.position.copy(original);
    if (point && Math.hypot(e.clientX - drag.clientX, e.clientY - drag.clientY) >= 3) {
      mesh.position.copy(stepDragPosition(original, point.sub(start), axis, snap));
    }
    render();
  }
  function finish(commit = false) {
    if (!drag) return;
    const { mesh, original, id, index, reflected } = drag;
    drag = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    orbit.enabled = true;
    canvas.style.cursor = 'grab';
    const { x, y, z } = mesh.position;
    mesh.position.copy(original);
    render();
    latest.current.onGesture(false);
    if (
      commit &&
      !latest.current.disabled &&
      (x !== original.x || y !== original.y || z !== original.z)
    )
      latest.current.onMove(index, x, reflected ? -y : y, z);
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    if (sketchPress !== null) {
      if (e.key === 'Escape') cancelSketchPointer();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (drag) {
      if (e.key === 'Escape') finish();
      e.preventDefault();
      e.stopPropagation();
    } else if (
      (e.key === 'Home' || e.key === ' ') &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey
    ) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) fit();
    } else if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === '+' || e.key === '=' || e.key === '-') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) zoom(e.key === '-' ? 1 / 1.5 : 1.5);
        return;
      }
      if (
        latest.current.disabled ||
        latest.current.measurement ||
        latest.current.cad.tool ||
        latest.current.cad.selectionBlocked
      )
        return;
      const { bodies, selected, snap, onMove } = latest.current;
      const body = bodies[selected];
      const next = body && stepNudge(body.position, e.key, fixed, snap);
      if (next) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) onMove(selected, next.x, next.y, next.z);
      }
    }
  }
  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener('pointerdown', down, { capture: true, signal });
  canvas.addEventListener('pointermove', move, { signal });
  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (sketchPress === e.pointerId) {
        sketchPress = null;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        const { cad, disabled, snap } = latest.current;
        const input = cad.ruler.mode ? cad.ruler : cad.sketchInput.current;
        if (disabled || e.button !== 0) input?.cancelPointer();
        else {
          aim(e);
          input?.up(cadView.point(caster.ray, latest.current, snap, e.altKey).point);
        }
        return;
      }
      if (drag?.id !== e.pointerId) return;
      move(e);
      finish(e.button === 0);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointercancel',
    (e) => {
      if (sketchPress === e.pointerId) cancelSketchPointer();
      if (drag?.id === e.pointerId) {
        e.stopImmediatePropagation();
        finish();
      }
    },
    { capture: true, signal },
  );
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      if (sketchPress === e.pointerId) cancelSketchPointer();
      if (drag?.id === e.pointerId) finish();
    },
    { signal },
  );
  canvas.addEventListener('pointerleave', () => latest.current.measurement?.move(null), { signal });
  canvas.addEventListener('keydown', key, { signal });
  canvas.addEventListener(
    'blur',
    () => {
      finish();
      cancelSketchPointer();
    },
    { signal },
  );
  canvas.addEventListener(
    'dblclick',
    () => {
      const { cad } = latest.current;
      if (cad.sketchPhase === 'sketch' && !cad.ruler.mode)
        cad.sketchInput.current?.closeProfile?.();
    },
    { signal },
  );
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (drag) e.preventDefault();
    },
    { passive: false, signal },
  );
  const observer = new ResizeObserver(() => {
    finish();
    resize();
  });
  observer.observe(canvas);
  let first = true;
  let previous: Props | undefined;
  let shownReferences: readonly ComponentModelReference[] | undefined;
  return {
    view,
    align,
    leave,
    fit,
    projectMeasurement,
    pressing: () => sketchPress !== null || !!drag,
    retryCad: cadView.retry,
    readScale: () => ({
      spacing: componentViewSpan(camera, orbit.target) / canvas.clientHeight,
      axes: modelScaleAxes(camera, solids.quaternion),
    }),
    update(settings: SceneSettings) {
      const { bodies, selected: index, visible, references: modelReferences, cad } = settings;
      const pointing = !!settings.measurement || cad.sketchPhase === 'sketch';
      if (!drag) {
        orbit.cursorStyle = pointing ? 'auto' : 'grab';
        canvas.style.cursor = pointing ? 'crosshair' : 'grab';
      }
      const frame = first || (!previous?.bodies.length && bodies.length > 0);
      first = false;
      cadView.update(settings, visible.edges, settings.dark, settings.gridVisible, settings.snap);
      if (cad.sketchPhase !== 'sketch') cancelSketchPointer();
      const changed =
        !previous ||
        previous.bodies !== bodies ||
        previous.selected !== index ||
        previous.visible !== visible ||
        previous.cad.selectedBodyIds !== cad.selectedBodyIds;
      previous = settings;
      if (changed) {
        finish();
        solids.clear();
        const used = new Set<number>();
        bodies.forEach((body, i) => {
          if (modelCadRequiresPreparation(body)) return;
          if (body.kind !== 'box' && body.kind !== 'cylinder')
            throw new Error('Unsupported primitive.');
          let shape: THREE.BufferGeometry = shapes[body.kind],
            edge: THREE.EdgesGeometry = edges[body.kind];
          if (body.bore) {
            const ratio = body.bore / body.size.x;
            used.add(ratio);
            let ring = rings.get(ratio);
            if (!ring) {
              const geometry = componentRingGeometry(ratio);
              ring = { shape: geometry, edge: new THREE.EdgesGeometry(geometry, 10) };
              rings.set(ratio, ring);
            }
            ({ shape, edge } = ring);
          }
          const active =
            cad.tool === 'boolean' ? cad.selectedBodyIds.includes(settings.ids[i]) : i === index;
          const mesh = new THREE.Mesh(shape, active ? selected : normal);
          mesh.userData.modelCadId = settings.ids[i];
          const outline = new THREE.LineSegments(edge, active ? highlight : line);
          outline.raycast = () => {};
          outline.visible = visible.edges;
          mesh.add(outline);
          setComponentStepPose(mesh, body);
          solids.add(mesh);
        });
        for (const [ratio, { shape, edge }] of rings) {
          if (used.has(ratio)) continue;
          shape.dispose();
          edge.dispose();
          rings.delete(ratio);
        }
      }
      const changedReferences = shownReferences !== modelReferences;
      if (changedReferences) {
        shownReferences = modelReferences;
        disposeModelGroup(references);
        references.clear();
        for (const { model, meshes } of shownReferences) {
          if (model.hidden || model.opacity === 0) continue;
          const instance = componentStepPlacement(model);
          const mesh = modelMeshGroup(meshes);
          if (model.opacity !== undefined && model.opacity < 1) {
            const opacity = model.opacity;
            mesh.traverse((node) => {
              if (!(node instanceof THREE.Mesh)) return;
              for (const material of Array.isArray(node.material)
                ? node.material
                : [node.material]) {
                material.opacity = opacity;
                material.transparent = true;
                material.depthWrite = false;
              }
            });
          }
          instance.add(mesh);
          references.add(instance);
        }
      }
      references.visible = visible.references;
      solids.visible = cadView.solids.visible = visible.solids;
      if (pads) pads.visible = visible.footprint;
      if (
        !beforeSketch &&
        (frame || (changedReferences && references.visible && references.children.length))
      )
        fit();
      else render();
      if (!beforeSketch) setProjection(settings.orthographic);
    },
    dispose() {
      cancelSketchPointer();
      finish();
      operandGhosts.forEach((ghosts) => ghosts.dispose());
      cadView.dispose();
      events.abort();
      observer.disconnect();
      orbit.dispose();
      referencePlane.dispose();
      grid.dispose();
      pads?.geometry.dispose();
      pads?.material.dispose();
      disposeModelGroup(references);
      for (const resource of [
        ...Object.values(shapes),
        ...Object.values(edges),
        ...Array.from(rings.values()).flatMap(({ shape, edge }) => [shape, edge]),
        normal,
        selected,
        line,
        highlight,
      ])
        resource.dispose();
      renderer.dispose();
    },
  };
}

export default function ComponentStepPreview(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dark = useCanvasBrightness(canvas);
  const latest = useRef<SceneSettings>({ ...props, dark });
  const preview = useRef<ReturnType<typeof createPreview> | null>(null);
  const updateScale = useRef(() => {});
  const redrawMeasurement = useRef(() => {});
  const projectMeasurement = useRef(
    (point: MeasurementPoint) => preview.current?.projectMeasurement(point) ?? null,
  );
  const measurementScale = useRef(() => preview.current?.readScale().spacing ?? 1);
  const readScale = useRef(() => preview.current?.readScale());
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [cadError, setCadError] = useState('');
  const [projection] = useState(createSketchProjection);
  const { onReadyChange } = props;
  useImperativeHandle(
    props.ref,
    () => ({
      view: (direction) => preview.current?.view(direction),
      align: (view) => preview.current?.align(view),
      leave: () => preview.current?.leave(),
      fit: (id) => preview.current?.fit(id),
      pressing: () => preview.current?.pressing() ?? false,
      focus: () => canvas.current?.focus({ preventScroll: true }),
    }),
    [],
  );
  useLayoutEffect(() => {
    latest.current = { ...props, dark };
  });
  useLayoutEffect(() => {
    try {
      preview.current = createPreview(
        canvas.current!,
        latest,
        () => {
          updateScale.current();
          redrawMeasurement.current();
        },
        setError,
        projection,
        setCadError,
      );
      setCadError('');
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    return () => {
      preview.current?.dispose();
      preview.current = null;
      onReadyChange(false);
    };
  }, [props.footprint, props.model, retry, onReadyChange, projection]);
  useLayoutEffect(() => {
    preview.current?.update(latest.current);
  }, [
    props.footprint,
    props.model,
    props.references,
    props.cad,
    props.sketchRefs,
    props.objects,
    props.bodies,
    props.selected,
    props.measurement,
    props.disabled,
    props.snap,
    props.gridVisible,
    props.orthographic,
    props.visible,
    dark,
    retry,
  ]);
  return (
    <>
      <ModelCadOverlay cad={props.cad} projection={projection} active={!props.disabled} />
      <canvas
        ref={canvas}
        data-cad-tool={props.measurement ? 'measure' : props.cad.activeTool}
        className={styles.canvas}
        tabIndex={0}
        aria-label="3D model preview"
        aria-description={`Drag or nudge the selected solid with arrows in ${props.snap} mm steps. Page Up and Page Down move along Z. Press Delete to remove the selected solid. Drag empty space to orbit. Use the wheel or plus and minus keys to zoom. Press Home or Space to fit the model.`}
      />
      {!error && props.measurement && (
        <>
          <MeasurementReadout measurement={props.measurement} spatial />
          <ModelMeasurementDrawing
            measurement={props.measurement}
            project={projectMeasurement}
            redraw={redrawMeasurement}
            unitsPerPixel={measurementScale}
          />
        </>
      )}
      {!error && <ModelSpatialScale update={updateScale} read={readScale} />}
      {!error && cadError && (
        <div className="model-preview-status" role="alert">
          <span>{cadError}</span>
          <button
            type="button"
            className="dialog-button secondary"
            onClick={() => preview.current?.retryCad()}
          >
            Retry
          </button>
        </div>
      )}
      {error && (
        <div className="model-preview-status" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="dialog-button secondary"
            onClick={() => setRetry((v) => v + 1)}
          >
            <RotateCw size={14} />
            Retry preview
          </button>
        </div>
      )}
    </>
  );
}
