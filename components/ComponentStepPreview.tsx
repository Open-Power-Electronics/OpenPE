import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { RotateCw } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createModelPreviewSurface } from './model-preview-surface';
import type { ComponentStepBody } from '@/lib/component-step';
import type { Footprint, FootprintModel } from '@/lib/pcb';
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
import type { ModelSketchPointer } from './ModelSketchCoordinates';
import ModelSpatialScale, { modelScaleAxes } from './ModelSpatialScale';
import type { DrawingPresentation } from './component-drawing-presentation';
import { createModelReferencePlane } from './model-ground-scene';
import { disposeModelGroup, modelMeshGroup, type MeshData } from '@/lib/model-mesh';
import { componentModelEstimateColor, modelBoardDisplayColors, modelEdgeColors } from '@/lib/model-board-display';
import useCanvasBrightness from './useCanvasBrightness';
import styles from './ComponentDrawingEditor.module.css';

type ViewDirection = readonly [number, number, number];
export type ComponentStepPreviewHandle = { view: (direction: ViewDirection) => void };
export type ComponentModelReference = { model: FootprintModel; meshes: MeshData[] };

type Props = {
  ref?: Ref<ComponentStepPreviewHandle>;
  footprint?: Footprint;
  model?: FootprintModel;
  references: readonly ComponentModelReference[];
  bodies: ComponentStepBody[];
  selected: number;
  snap: number;
  gridVisible: boolean;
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
) {
  const { footprint } = latest.current;
  const vertices = footprint ? componentPadGuides(footprint) : [];
  const placement = footprint ? latest.current.model : undefined;
  const scene = new THREE.Scene();
  const solids = componentStepPlacement(placement);
  const guides = componentStepPlacement(placement);
  const references = new THREE.Group();
  const planeGroup = new THREE.Group();
  planeGroup.position.z = -0.05;
  const referencePlane = createModelReferencePlane(planeGroup);
  const camera = new THREE.OrthographicCamera();
  camera.up.set(0, 0, 1).applyQuaternion(solids.quaternion);
  const orbit = new OrbitControls(camera, canvas);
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
  scene.add(light, new THREE.HemisphereLight(0xffffff, 0x858b9b, 2), guides, solids, references);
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
  const renderer = createModelPreviewSurface(canvas, scene, camera, {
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
    if (fixed !== nextAxis)
      latest.current.onCoordinates({
        plane: coordinatePlanes[nextAxis],
        cursor: null,
      });
    fixed = nextAxis;
    const { snap, gridVisible, visible, dark } = latest.current;
    line.color.set(dark ? modelEdgeColors.dark : modelEdgeColors.light);
    grid.visible = gridVisible && fixed !== 'z';
    solids.visible = visible.solids;
    if (pads) pads.visible = visible.footprint;
    const span = (camera.top - camera.bottom) / camera.zoom;
    referencePlane.update({
      size: planeSize,
      spacing: snap,
      unitsPerPixel: span / (canvas.clientHeight * Math.min(guides.scale.x, guides.scale.y)),
      dark,
      visible: visible.referencePlane,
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
  orbit.addEventListener('change', render);

  let viewSize = 10;
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const units = viewSize / Math.min(width, height);
    camera.right = (width * units) / 2;
    camera.left = -camera.right;
    camera.top = (height * units) / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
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
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, orbit.minZoom, orbit.maxZoom);
    camera.updateProjectionMatrix();
    render();
  }
  function fit() {
    if (drag) return;
    const box = new THREE.Box3().setFromObject(solids);
    if (references.children.length) box.expandByObject(references);
    if (pads) box.expandByObject(pads);
    const center = box.getCenter(new THREE.Vector3());
    viewSize = (box.getSize(new THREE.Vector3()).length() || 8) * 1.2;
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
      .multiplyScalar(4 * viewSize)
      .add(center);
    orbit.target.copy(center);
    orbit.update();
    resize();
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
  } | null = null;
  function down(e: PointerEvent) {
    if (drag) {
      e.stopImmediatePropagation();
      return;
    }
    const { disabled, visible, bodies, selected, onSelect } = latest.current;
    if (!e.isPrimary || e.button !== 0 || disabled || !visible.solids) return;
    canvas.focus({ preventScroll: true });
    aim(e);
    const hit = caster.intersectObjects(solids.children, false)[0];
    if (!hit) return;
    const mesh = hit.object;
    const index = solids.children.indexOf(mesh);
    if (!bodies[index]) return;
    const inverse = solids.matrixWorld.clone().invert();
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
    aim(e);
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
    const { mesh, original, id, index } = drag;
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
      latest.current.onMove(index, x, y, z);
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return;
    if (drag) {
      if (e.key === 'Escape') finish();
      e.preventDefault();
      e.stopPropagation();
    } else if (e.key === 'Home' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      fit();
    } else if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === '+' || e.key === '=' || e.key === '-') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) zoom(e.key === '-' ? 1 / 1.5 : 1.5);
        return;
      }
      if (latest.current.disabled) return;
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
      if (drag?.id !== e.pointerId) return;
      move(e);
      finish(e.button === 0);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointercancel',
    (e) => {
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
      if (drag?.id === e.pointerId) finish();
    },
    { signal },
  );
  canvas.addEventListener('keydown', key, { signal });
  canvas.addEventListener('blur', () => finish(), { signal });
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
  let shownReferences: readonly ComponentModelReference[] | undefined;
  return {
    view,
    readScale: () => ({
      spacing: (camera.top - camera.bottom) / (camera.zoom * canvas.clientHeight),
      axes: modelScaleAxes(camera, solids.quaternion),
    }),
    update({ bodies, selected: index, visible, references: modelReferences }: Props) {
      finish();
      const frame = first || (!solids.children.length && bodies.length > 0);
      first = false;
      solids.clear();
      const used = new Set<number>();
      bodies.forEach((body, i) => {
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
        const mesh = new THREE.Mesh(shape, i === index ? selected : normal);
        const outline = new THREE.LineSegments(edge, i === index ? highlight : line);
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
              for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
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
      references.visible = visible.solids;
      if (frame || (changedReferences && references.children.length)) fit();
      else render();
    },
    dispose() {
      finish();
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
  const readScale = useRef(() => preview.current?.readScale());
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { onReadyChange } = props;
  useImperativeHandle(
    props.ref,
    () => ({ view: (direction) => preview.current?.view(direction) }),
    [],
  );
  useLayoutEffect(() => {
    latest.current = { ...props, dark };
  });
  useLayoutEffect(() => {
    try {
      preview.current = createPreview(canvas.current!, latest, () => updateScale.current(), setError);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    return () => {
      preview.current?.dispose();
      preview.current = null;
      onReadyChange(false);
    };
  }, [props.footprint, props.model, retry, onReadyChange]);
  useLayoutEffect(() => {
    preview.current?.update(latest.current);
  }, [
    props.footprint,
    props.model,
    props.references,
    props.bodies,
    props.selected,
    props.disabled,
    props.snap,
    props.gridVisible,
    props.visible,
    dark,
    retry,
  ]);
  return (
    <>
      <canvas
        ref={canvas}
        className={styles.canvas}
        tabIndex={0}
        aria-label="3D model preview"
        aria-description={`Drag or nudge the selected solid with arrows in ${props.snap} mm steps. Page Up and Page Down move along Z. Press Delete to remove the selected solid. Drag empty space to orbit. Use the wheel or plus and minus keys to zoom. Press Home or Space to fit the model.`}
      />
      {!error && <ModelSpatialScale update={updateScale} read={readScale} />}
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
