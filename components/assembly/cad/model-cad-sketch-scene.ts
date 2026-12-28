import * as THREE from 'three';
import type { ModelCadSketch, ModelCadSketchPlane } from './ModelCadSketchPanel';
import type { SketchReferences } from './ModelFeatureWorkspace';
import type { ModelBoardDisplayGroups } from '../model-board-display';
import { createModelGridScene } from '../model-grid-scene';
import { setModelCadPose } from './model-cad-mesh';
import { normalSign, type DepthProjection, type ExtrusionHandle } from './model-cad-extrusion';
import { openpeGreen } from '@/lib/openpe-palette';
import {
  modelCadSketchOutlines,
  modelCadSketchContourOutline,
  modelCadSketchVertices,
} from '@/lib/assembly/cad/sketch';

/** Apply local sketch visibility for one render pass. Never change the saved Assembly view. */
export function withSketchReferences(
  refs: Pick<SketchReferences, 'board' | 'components' | 'solids' | 'opacity'>,
  board: ModelBoardDisplayGroups,
  components: THREE.Group,
  solids: THREE.Group,
  draw: () => void,
) {
  const layers = Object.values(board);
  const original = layers.map((g) => g.visible);
  const allHidden = !original.some(Boolean);
  const showParts = components.visible;
  const showSolids = solids.visible;
  const visible = refs.opacity > 0;
  try {
    // Keep individual layer choices. Explicitly enabling an entirely hidden board
    // shows its full stack while the drawing is open.
    layers.forEach((g, i) => {
      g.visible = visible && refs.board && (allHidden || original[i]);
    });
    components.visible = visible && refs.components;
    solids.visible = visible && refs.solids;
    draw();
  } finally {
    layers.forEach((g, i) => {
      g.visible = original[i];
    });
    components.visible = showParts;
    solids.visible = showSolids;
  }
}

/** Workplanes use native PCB axes; the Model renderer reflects native Y. */
export function modelCadSketchFrame(
  plane: ModelCadSketchPlane,
  origin: ModelCadSketch['origin'],
  placement?: ModelCadSketch['placement'],
) {
  const center = new THREE.Vector3(origin.x, -origin.y, origin.z);
  const u = plane === 'YZ' ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(1, 0, 0);
  const v = plane === 'XY' ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0, 0, 1);
  const normal =
    plane === 'XY'
      ? new THREE.Vector3(0, 0, 1)
      : plane === 'XZ'
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
  if (placement?.length) {
    const pose = new THREE.Object3D();
    for (let i = placement.length - 1; i >= 0; i--) {
      setModelCadPose(pose, placement[i]);
      pose.updateMatrix();
      center.applyMatrix4(pose.matrix);
      for (const axis of [u, v, normal]) axis.transformDirection(pose.matrix);
    }
  }
  return { center, u, v, normal };
}

function toolInset(surface: HTMLElement) {
  const sheet = surface.parentElement?.querySelector<HTMLElement>(':scope > .model-tool-popup');
  // Measure the settled layout even during the sheet's unfolding animation.
  return sheet ? sheet.offsetTop + sheet.offsetHeight : 0;
}

/** Refit an existing section on resize until the user pans or zooms. */
export function createSketchFit(
  camera: THREE.OrthographicCamera,
  target: THREE.Vector3,
  span: { x: number; y: number },
) {
  const center = target.clone();
  const fitted = target.clone();
  let zoom = camera.zoom;
  let lastWidth = 0;
  let lastHeight = 0;
  return (surface: HTMLElement) => {
    if (camera.zoom !== zoom || !target.equals(fitted)) return false;
    const { clientWidth: width, clientHeight: height } = surface;
    // Resuming a hidden view also calls resize. A different tool (such as
    // Measure) can be open without the user having changed the viewport.
    if (width === lastWidth && height === lastHeight) return true;
    const inset = toolInset(surface);
    if (!width || height <= inset) return true;
    lastWidth = width;
    lastHeight = height;
    const units = Math.max(span.x / (0.76 * width), span.y / (0.88 * (height - inset)));
    fitted.copy(center).addScaledVector(camera.up, (inset * units) / 2);
    camera.position.add(fitted.clone().sub(target));
    target.copy(fitted);
    camera.zoom = zoom = (camera.top - camera.bottom) / (units * height);
    camera.updateMatrixWorld(true);
    return true;
  };
}

/** Fit the finished profile or extrusion below the tool sheet. Only include
 * the model lines. Their pixel-wide contrast strokes depend on the last zoom. */
export function fitModelFeature(root: THREE.Group, camera: THREE.Camera, surface: HTMLElement) {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  root.updateWorldMatrix(true, true);
  for (const child of root.children) {
    if (!(child instanceof THREE.Line)) continue;
    const positions = child.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++)
      bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(child.matrixWorld));
  }
  const diameter = bounds.getSize(point).length();
  const { clientWidth: width, clientHeight: height } = surface;
  const inset = toolInset(surface);
  const space = Math.min(width, height - inset);
  if (space <= 0 || !diameter) return null;
  // The depth handle extends 48 CSS pixels beyond the extrusion face.
  const padding = Math.max(space / 10, Math.min(54, space / 5));
  const span = (diameter * height) / (space - 2 * padding);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const target = bounds
    .getCenter(new THREE.Vector3())
    .addScaledVector(up, (span * inset) / (2 * height));
  return { target, span, bounds };
}

/** Project the end face and its screen displacement per mm of full depth. */
export function projectExtrusion(
  camera: THREE.Camera,
  size: THREE.Vector2,
  sketch: Pick<ModelCadSketch, 'origin' | 'plane' | 'placement'>,
  handle: ExtrusionHandle,
): DepthProjection | null {
  const { center, u, v, normal } = modelCadSketchFrame(
    sketch.plane,
    sketch.origin,
    sketch.placement,
  );
  normal.multiplyScalar(normalSign(sketch.plane));
  center
    .addScaledVector(u, handle.center.x)
    .addScaledVector(v, handle.center.y)
    .addScaledVector(normal, handle.offset + handle.factor * handle.depth);
  const clip = (point: THREE.Vector3, w: number) =>
    new THREE.Vector4(point.x, point.y, point.z, w)
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix);
  const p = clip(center, 1);
  const d = clip(normal.multiplyScalar(handle.factor), 0);
  if (p.w <= 0 || Math.abs(p.x) > p.w || Math.abs(p.y) > p.w) return null;
  const perspective = d.w / p.w;
  const dx = ((d.x - p.x * perspective) * size.x) / (2 * p.w);
  const dy = (-(d.y - p.y * perspective) * size.y) / (2 * p.w);
  // An end-on view has no reliable screen direction. The numeric field remains available.
  if (!(Math.hypot(dx, dy) >= 0.1)) return null;
  return {
    x: ((1 + p.x / p.w) * size.x) / 2,
    y: ((1 - p.y / p.w) * size.y) / 2,
    dx,
    dy,
    perspective,
  };
}

/** Transient sketch lines share the PCB scene/camera and never enter design data. */
export function createModelCadSketchScene(root: THREE.Group, extent: number) {
  // Board paint and translucent assemblies occupy groups 0 through 3.
  // Fade them before drawing any grid, vertex or in-progress stroke.
  root.renderOrder = 5;
  const grid = createModelGridScene(root);
  grid.lines.removeFromParent();
  const fade = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  fade.name = 'model-sketch-reference-fade';
  fade.matrixAutoUpdate = false;
  fade.renderOrder = grid.lines.renderOrder - 1;
  fade.raycast = () => {};
  fade.visible = false;
  const span = Math.max(60, extent);
  let current: ModelCadSketch | null = null;
  let guideBounds: THREE.Sphere | null = null;
  const outlines: THREE.LineSegments[] = [];
  const contrast = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.66,
    depthTest: false,
    depthWrite: false,
  });
  let dark = false;
  let options = { visible: true, spacing: 0.5 };
  let view: { camera: THREE.Camera; width: number; height: number } | null = null;
  const raycaster = new THREE.Raycaster();
  // WebGPU line primitives are one pixel wide. A narrow outline keeps the
  // accent visible over both the solder mask and the surrounding canvas.
  const updateOutlines = () => {
    if (!view || !outlines.length) return;
    const { camera, width, height } = view;
    camera.updateMatrixWorld(true);
    const clip = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const world = clip.clone().invert();
    outlines.forEach((line, i) => {
      // Translate in clip space so the screen width also holds in perspective.
      line.matrix
        .makeTranslation((i & 1 ? 1.5 : -1.5) / width, (i & 2 ? 1.5 : -1.5) / height, 0)
        .multiply(clip)
        .premultiply(world);
      line.matrixWorldNeedsUpdate = true;
    });
  };
  const updateGrid = () => {
    if (current?.phase !== 'sketch') return;
    const { center, u, v, normal } = modelCadSketchFrame(
      current.plane,
      current.origin,
      current.placement,
    );
    grid.lines.matrixAutoUpdate = false;
    grid.lines.matrix.makeBasis(u, v, u.clone().cross(v)).setPosition(center);
    grid.lines.matrixWorldNeedsUpdate = true;
    let bounds = { minX: -span, maxX: span, minY: -span, maxY: span };
    let pixelsPerUnit = 1;
    const anchor = center.clone();
    if (view) {
      const { camera, width, height } = view;
      camera.updateMatrixWorld(true);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center);
      const corners: THREE.Vector2[] = [];
      for (const [x, y] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
        const point = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        if (!point) continue;
        point.sub(center);
        const local = new THREE.Vector2(point.dot(u), point.dot(v));
        if (Number.isFinite(local.x) && Number.isFinite(local.y) && local.length() <= 1e7)
          corners.push(local);
      }
      if (corners.length === 4)
        bounds = {
          minX: Math.min(...corners.map((point) => point.x)),
          maxX: Math.max(...corners.map((point) => point.x)),
          minY: Math.min(...corners.map((point) => point.y)),
          maxY: Math.max(...corners.map((point) => point.y)),
        };
      anchor
        .addScaledVector(u, (bounds.minX + bounds.maxX) / 2)
        .addScaledVector(v, (bounds.minY + bounds.maxY) / 2);
      const projected = anchor.clone().project(camera);
      const screenVector = (axis: THREE.Vector3) => {
        const point = anchor.clone().add(axis).project(camera).sub(projected);
        return new THREE.Vector2((point.x * width) / 2, (point.y * height) / 2);
      };
      const screenU = screenVector(u),
        screenV = screenVector(v);
      // Distance between the projected parallel lines, including plane foreshortening.
      pixelsPerUnit =
        Math.abs(screenU.cross(screenV)) / Math.max(screenU.length(), screenV.length());
    }
    fade.matrix
      .copy(grid.lines.matrix)
      .setPosition(anchor)
      .scale(
        new THREE.Vector3(
          (bounds.maxX - bounds.minX) * 1.01,
          (bounds.maxY - bounds.minY) * 1.01,
          1,
        ),
      );
    fade.matrixWorldNeedsUpdate = true;
    grid.update({ ...options, dark, pixelsPerUnit, bounds });
  };
  const clear = () => {
    // Outlines share the guide's one vertex buffer and the scene's paint.
    for (const outline of outlines) outline.removeFromParent();
    outlines.length = 0;
    root.traverse((object) => {
      if (object === grid.lines || object === fade) return;
      if (!(
        object instanceof THREE.Line ||
        object instanceof THREE.Points ||
        object instanceof THREE.Mesh
      ))
        return;
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        material.dispose();
    });
    root.clear();
  };
  return {
    setReferenceOpacity(percent: number) {
      fade.visible = percent > 0 && percent < 100;
      fade.material.opacity = 1 - percent / 100;
    },
    update(
      sketch: ModelCadSketch | null,
      nextDark: boolean,
      nextOptions = { visible: true, spacing: 0.5 },
      selectedColor: string = openpeGreen.outline,
    ) {
      clear();
      current = sketch;
      guideBounds = null;
      dark = nextDark;
      options = nextOptions;
      if (!sketch) return;
      const { center, u, v, normal } = modelCadSketchFrame(
        sketch.plane,
        sketch.origin,
        sketch.placement,
      );
      const world = (point: { x: number; y: number }) =>
        center.clone().addScaledVector(u, point.x).addScaledVector(v, point.y);
      const drawing = sketch.phase === 'sketch';
      if (sketch.guides?.length) {
        const vertices = sketch.guides.map((point) =>
          world(point).addScaledVector(normal, normalSign(sketch.plane) * point.z),
        );
        const edges = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(vertices),
          new THREE.LineBasicMaterial({
            color: selectedColor,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0.9,
          }),
        );
        if (dark) edges.material.color.lerp(new THREE.Color(0xffffff), 0.3);
        edges.geometry.computeBoundingSphere();
        guideBounds = edges.geometry.boundingSphere;
        edges.userData.modelCadSketch = true;
        edges.renderOrder = 23;
        edges.raycast = () => {};
        contrast.color.set(dark ? 0x202020 : 0xffffff);
        for (let i = 0; i < 4; i++) {
          const line = new THREE.LineSegments(edges.geometry, contrast);
          line.renderOrder = edges.renderOrder - 1;
          line.matrixAutoUpdate = false;
          line.raycast = () => {};
          outlines.push(line);
          edges.add(line);
        }
        updateOutlines();
        root.add(edges);
        return;
      }
      if (drawing) {
        fade.material.color.set(dark ? 0x202020 : 0xffffff);
        root.add(fade, grid.lines);
        updateGrid();
      }
      if (sketch.phase === 'plane' || drawing) {
        const boundarySpan = drawing ? span : Math.max(10, extent * 0.6);
        if (!drawing) {
          const plane = new THREE.Mesh(
            new THREE.PlaneGeometry(boundarySpan * 2, boundarySpan * 2),
            new THREE.MeshBasicMaterial({
              color: dark ? 0x82c1ff : 0x2684d9,
              transparent: true,
              opacity: 0.12,
              side: THREE.DoubleSide,
              depthTest: false,
              depthWrite: false,
            }),
          );
          plane.matrixAutoUpdate = false;
          plane.matrix.makeBasis(u, v, u.clone().cross(v)).setPosition(center);
          plane.matrixWorldNeedsUpdate = true;
          plane.renderOrder = 20;
          plane.userData.modelCadSketchPlane = true;
          plane.raycast = () => {};
          root.add(plane);
        }
        const boundary = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(
            [
              { x: -boundarySpan, y: -boundarySpan },
              { x: boundarySpan, y: -boundarySpan },
              { x: boundarySpan, y: -boundarySpan },
              { x: boundarySpan, y: boundarySpan },
              { x: boundarySpan, y: boundarySpan },
              { x: -boundarySpan, y: boundarySpan },
              { x: -boundarySpan, y: boundarySpan },
              { x: -boundarySpan, y: -boundarySpan },
              { x: -boundarySpan, y: 0 },
              { x: boundarySpan, y: 0 },
              { x: 0, y: -boundarySpan },
              { x: 0, y: boundarySpan },
            ].map(world),
          ),
          new THREE.LineBasicMaterial({
            color: dark ? 0x82c1ff : 0x2684d9,
            transparent: true,
            opacity: drawing ? 0.26 : 0.8,
            depthTest: false,
            depthWrite: false,
          }),
        );
        boundary.renderOrder = 21;
        boundary.userData.modelCadSketchPlane = true;
        boundary.raycast = () => {};
        root.add(boundary);
      }
      let points = [...sketch.points];
      if (sketch.shape === 'rectangle' && points.length === 2) {
        const [a, b] = points;
        points = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
      } else if (sketch.shape === 'circle' && points.length === 2) {
        const [a, b] = points,
          radius = Math.hypot(b.x - a.x, b.y - a.y);
        points = Array.from({ length: 97 }, (_, i) => ({
          x: a.x + radius * Math.cos((i * Math.PI) / 48),
          y: a.y + radius * Math.sin((i * Math.PI) / 48),
        }));
      } else if (sketch.shape === 'polygon') {
        if (sketch.closed && points.length > 2) points.push(points[0]);
      }
      const color = dark ? 0x82c1ff : 0x2684d9;
      for (const outline of modelCadSketchOutlines(sketch.contours)) {
        if (outline.length < 3) continue;
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([...outline, outline[0]].map(world)),
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        line.renderOrder = 22;
        line.userData.modelCadSketch = true;
        root.add(line);
      }
      const selectedContour =
        drawing && sketch.selectedContour !== undefined
          ? sketch.contours[sketch.selectedContour]
          : null;
      if (selectedContour) {
        const outline = modelCadSketchContourOutline(selectedContour);
        const highlight = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([...outline, outline[0]].map(world)),
          new THREE.LineBasicMaterial({
            color: selectedColor,
            toneMapped: false,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        highlight.renderOrder = 23;
        highlight.userData.modelCadSketchSelection = true;
        highlight.raycast = () => {};
        root.add(highlight);
        const corners = new THREE.Points(
          new THREE.BufferGeometry().setFromPoints(
            modelCadSketchVertices(selectedContour).map((point) =>
              world({
                x: point.x + selectedContour.position.x,
                y: point.y + selectedContour.position.y,
              }),
            ),
          ),
          new THREE.PointsMaterial({
            size: 7,
            sizeAttenuation: false,
            toneMapped: false,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        const vertices = modelCadSketchVertices(selectedContour);
        const selected = new Set(sketch.selectedCorners ?? vertices.map((_, index) => index));
        corners.geometry.setAttribute(
          'color',
          new THREE.Float32BufferAttribute(
            vertices.flatMap((_, index) => {
              const color = new THREE.Color(
                selected.has(index) ? selectedColor : dark ? 0x777f83 : 0xa0a7a3,
              );
              return color.toArray();
            }),
            3,
          ),
        );
        corners.material.vertexColors = true;
        corners.renderOrder = 24;
        corners.userData.modelCadSketchSelection = true;
        corners.raycast = () => {};
        root.add(corners);
      }
      if (points.length > 1 && !sketch.closed) {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points.map(world)),
          new THREE.LineBasicMaterial({
            color,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        line.renderOrder = 22;
        line.userData.modelCadSketch = true;
        root.add(line);
      }
      if (drawing && sketch.points.length) {
        const vertices = new THREE.Points(
          new THREE.BufferGeometry().setFromPoints(sketch.points.map(world)),
          new THREE.PointsMaterial({
            color,
            size: 6,
            sizeAttenuation: false,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        );
        vertices.renderOrder = 23;
        vertices.userData.modelCadSketch = true;
        root.add(vertices);
      }
    },
    clippingRange(camera: THREE.Camera) {
      if (guideBounds) {
        const depth = guideBounds.center
          .clone()
          .sub(camera.position)
          .dot(camera.getWorldDirection(new THREE.Vector3()));
        const radius = guideBounds.radius + 0.05;
        return depth + radius > 0
          ? { near: Math.max(0.001, depth - radius), far: depth + radius }
          : null;
      }
      if (!current || (current.phase !== 'plane' && current.phase !== 'sketch')) return null;
      const { center, u, v } = modelCadSketchFrame(
        current.plane,
        current.origin,
        current.placement,
      );
      const direction = camera.getWorldDirection(new THREE.Vector3());
      const halfSize = current.phase === 'plane' ? Math.max(10, extent * 0.6) : span;
      const radius = halfSize * (Math.abs(u.dot(direction)) + Math.abs(v.dot(direction)));
      const depth = center.sub(camera.position).dot(direction);
      if (depth + radius <= 0) return null;
      return { near: Math.max(0.001, depth - radius - 0.05), far: depth + radius + 0.05 };
    },
    updateView(nextView: { camera: THREE.Camera; width: number; height: number }) {
      view = nextView;
      updateGrid();
      updateOutlines();
    },
    dispose() {
      clear();
      grid.dispose();
      fade.geometry.dispose();
      fade.material.dispose();
      contrast.dispose();
    },
  };
}
