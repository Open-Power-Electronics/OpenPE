import assert from 'node:assert/strict';
import test from 'node:test';
import type { Point } from '../../lib/circuit';
import {
  prepareModelCadSketchContour,
  prepareModelCadSketchCorners,
  modelCadSketchOutlines,
  type ModelCadSketchExtrusion,
} from '../../lib/assembly/cad/sketch';
import * as THREE from 'three';
import {
  createModelCadSketchScene,
  modelCadSketchFrame,
  projectExtrusion,
  withSketchReferences,
} from '../../components/assembly/cad/model-cad-sketch-scene';
import type { ModelCadSketch } from '../../components/assembly/cad/ModelCadSketchPanel';
import { modelDraws } from '../../components/assembly/gpu/model-gpu-scene';
import { draggedDepth, sketchExtrusion } from '../../components/assembly/cad/model-cad-extrusion';

test('sketch references inherit layer visibility and restore the installed view even on a failed draw', () => {
  const board = {
    substrate: new THREE.Group(),
    copper: new THREE.Group(),
    mask: new THREE.Group(),
    silkscreen: new THREE.Group(),
  };
  const components = new THREE.Group(),
    solids = new THREE.Group();
  const refs = { board: true, components: true, solids: false, opacity: 52, drills: true };
  const view = () => [...Object.values(board), components, solids].map((g) => g.visible);
  components.visible = false;
  board.copper.visible = false;
  const original = view();
  assert.throws(
    () =>
      withSketchReferences(refs, board, components, solids, () => {
        assert.deepEqual(view(), [true, false, true, true, true, false]);
        throw new Error('test draw');
      }),
    /test draw/,
  );
  assert.deepEqual(view(), original);
  withSketchReferences({ ...refs, opacity: 0 }, board, components, solids, () => {
    assert.ok(view().every((v) => !v));
  });
  assert.deepEqual(view(), original);
  Object.values(board).forEach((g) => {
    g.visible = false;
  });
  withSketchReferences(refs, board, components, solids, () => {
    assert.deepEqual(view(), [true, true, true, true, true, false]);
  });
  assert.deepEqual(view(), [false, false, false, false, false, true]);
});

const sketch = {
  phase: 'sketch',
  contours: [],
  plane: 'XZ',
  origin: { x: 12, y: 18, z: 4 },
  shape: 'polygon',
  points: [
    { x: 0, y: 0 },
    { x: 8, y: 0 },
    { x: 8, y: 6 },
  ],
  cursor: { x: 4, y: 9 },
  closed: false,
} satisfies ModelCadSketch;

test('sketch modification highlights the selected rounded contour and original indexed corners only while drawing', () => {
  const root = new THREE.Group(),
    scene = createModelCadSketchScene(root, 100);
  const contour = prepareModelCadSketchCorners(
    prepareModelCadSketchContour('rectangle', [
      { x: 0, y: 0 },
      { x: 20, y: 16 },
    ]),
    { kind: 'fillet', distanceMm: 2, corners: [0, 1, 2, 3] },
  );
  const selected = { ...sketch, points: [], contours: [contour], selectedContour: 0 };
  try {
    const accent = '#f97316';
    scene.update(selected, false, undefined, accent);
    const highlights = root.children.filter((node) => node.userData.modelCadSketchSelection);
    assert.equal(highlights.length, 2);
    const line = highlights.find((node) => node instanceof THREE.Line) as THREE.Line<
      THREE.BufferGeometry,
      THREE.LineBasicMaterial
    >;
    const corners = highlights.find((node) => node instanceof THREE.Points) as THREE.Points;
    const colors = corners.geometry.getAttribute('color');
    assert.equal(line.material.color.getHexString(), 'f97316');
    assert.equal(new THREE.Color().fromBufferAttribute(colors, 0).getHexString(), 'f97316');
    assert.ok(line.geometry.getAttribute('position').count > 40);
    assert.deepEqual(new THREE.Raycaster().intersectObjects(highlights, true), []);
    scene.update({ ...selected, phase: 'profile' }, true);
    assert.equal(
      root.children.some((node) => node.userData.modelCadSketchSelection),
      false,
    );
  } finally {
    scene.dispose();
  }
});

test('sketch workplanes use the exact native origin and reflected native Y', () => {
  for (const [plane, u, v, normal] of [
    ['XY', [1, 0, 0], [0, -1, 0], [0, 0, 1]],
    ['XZ', [1, 0, 0], [0, 0, 1], [0, 1, 0]],
    ['YZ', [0, -1, 0], [0, 0, 1], [1, 0, 0]],
  ] as const) {
    const frame = modelCadSketchFrame(plane, sketch.origin);
    assert.deepEqual(frame.center.toArray(), [12, -18, 4]);
    assert.deepEqual(frame.u.toArray(), u);
    assert.deepEqual(frame.v.toArray(), v);
    assert.deepEqual(frame.normal.toArray(), normal);
  }
});

test('a reopened sketch follows the parent solid and the nested operand without changing its local coordinates', () => {
  const placement = [
    { position: { x: 100, y: 88, z: 4 }, rotation: { x: 0, y: 0, z: 90 } },
    { position: { x: 5, y: -10, z: 2 }, rotation: { x: 0, y: 90, z: 0 } },
  ];
  const origin = { x: 1, y: 2, z: 3 };
  const { center, u, v, normal } = modelCadSketchFrame('XY', origin, placement);
  const near = (actual: THREE.Vector3, expected: number[]) =>
    assert.ok(
      actual.distanceTo(new THREE.Vector3(...expected)) < 1e-8,
      actual.toArray().join(', '),
    );
  near(center, [108, -96, 5]);
  near(u, [0, 0, -1]);
  near(v, [-1, 0, 0]);
  near(normal, [0, -1, 0]);
  const delta = new THREE.Vector3(110, -96, 1).sub(center);
  assert.ok(Math.abs(delta.dot(u) - 4) < 1e-8 && Math.abs(delta.dot(v) + 2) < 1e-8);
  assert.deepEqual(origin, { x: 1, y: 2, z: 3 });
});

test('reference opacity composites below the grid and stroke even after zooming or moving the view', () => {
  const scene = new THREE.Scene();
  const assembly = new THREE.Group();
  assembly.renderOrder = 3;
  const cover = new THREE.Mesh(
    new THREE.BoxGeometry(15, 20, 1),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 }),
  );
  const group = new THREE.Group();
  const draft = createModelCadSketchScene(group, 100);
  scene.add(assembly.add(cover), group);
  const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 1000);
  camera.position.z = 100;
  camera.updateMatrixWorld(true);
  let releases = 0;
  try {
    draft.update({ ...sketch, plane: 'XY', origin: { x: 0, y: 0, z: 0 } }, false);
    draft.setReferenceOpacity(10);
    draft.updateView({ camera, width: 800, height: 600 });
    scene.updateMatrixWorld(true);
    const fade = group.getObjectByName('model-sketch-reference-fade');
    assert.ok(fade instanceof THREE.Mesh);
    fade.geometry.addEventListener('dispose', () => releases++);
    fade.material.addEventListener('dispose', () => releases++);
    assert.equal(fade.material.opacity, 0.9);
    assert.equal(fade.material.depthWrite, false);
    assert.equal(fade.material.depthTest, false);
    assert.deepEqual(new THREE.Raycaster().intersectObject(fade), []);
    const order = modelDraws(scene, camera, 'edit').map(({ object }) => object);
    assert.equal(order[0], cover);
    assert.equal(order[1], fade);
    assert.equal(order[2].userData.modelCadSketchGrid, true);
    assert.ok(order.slice(3).some((o) => o.userData.modelCadSketch));
    const checkCoverage = () => {
      for (const sign of [-1, 1]) {
        const corner = new THREE.Vector3(sign * 0.5, sign * 0.5, 0)
          .applyMatrix4(fade.matrixWorld)
          .project(camera);
        assert.ok(sign * corner.x >= 1 && -sign * corner.y >= 1);
      }
    };
    checkCoverage();
    camera.position.set(123, -201, 100);
    camera.zoom = 6;
    camera.updateProjectionMatrix();
    draft.updateView({ camera, width: 800, height: 600 });
    scene.updateMatrixWorld(true);
    checkCoverage();
    for (const percent of [0, 100]) {
      draft.setReferenceOpacity(percent);
      assert.equal(fade.visible, false);
    }
    draft.update({ ...sketch, phase: 'profile' }, true);
    assert.equal(fade.parent, null);
    assert.equal(releases, 0);
  } finally {
    draft.dispose();
    cover.geometry.dispose();
    cover.material.dispose();
  }
  assert.equal(releases, 2);
});

test('only drawing shows the grid and fixed vertices, leaving cursor motion to the overlay', () => {
  const root = new THREE.Group();
  const scene = createModelCadSketchScene(root, 100);
  const outline = () =>
    root.children.find(
      (object): object is THREE.Line =>
        object instanceof THREE.Line && Boolean(object.userData.modelCadSketch),
    );
  const positions = () => Array.from(outline()!.geometry.getAttribute('position').array);
  const grid = () => {
    let result: THREE.LineSegments | undefined;
    root.traverse((object) => {
      if (object instanceof THREE.LineSegments && object.userData.modelCadSketchGrid)
        result = object;
    });
    return result;
  };
  const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 1000);
  camera.position.set(12, 82, 4);
  camera.up.set(0, 0, 1);
  camera.lookAt(12, -18, 4);
  camera.updateMatrixWorld(true);
  const updateGrid = () => scene.updateView({ camera, width: 800, height: 600 });
  try {
    scene.update({ ...sketch, phase: 'plane', points: [], cursor: null }, false);
    updateGrid();
    assert.equal(grid(), undefined);
    assert.ok(root.children.some((object) => object.userData.modelCadSketchPlane));
    assert.equal(
      root.children.some((object) => object instanceof THREE.Points),
      false,
    );
    assert.equal(outline(), undefined);

    scene.update(sketch, false);
    updateGrid();
    assert.equal(grid()?.visible, true);
    assert.ok(root.children.some((object) => object instanceof THREE.Points));
    assert.deepEqual(positions(), [12, -18, 4, 20, -18, 4, 20, -18, 10]);

    const contour = positions();
    scene.update(sketch, false, { visible: false, spacing: 2 });
    updateGrid();
    assert.equal(grid()?.visible, false);
    assert.deepEqual(positions(), contour);
    assert.ok(root.children.some((object) => object.userData.modelCadSketchPlane));

    for (const phase of ['profile', 'extrude'] as const) {
      scene.update(
        {
          ...sketch,
          phase,
          closed: true,
          contours: [prepareModelCadSketchContour(sketch.shape, sketch.points)],
        },
        true,
      );
      updateGrid();
      assert.equal(grid(), undefined);
      assert.equal(root.children.length, 1);
      assert.deepEqual(positions(), [12, -18, 4, 20, -18, 4, 20, -18, 10, 12, -18, 4]);
      assert.equal(
        root.children.some((object) => object instanceof THREE.Points),
        false,
      );
    }
    scene.update(null, false);
    assert.equal(root.children.length, 0);
  } finally {
    scene.dispose();
  }
});

test('both end sections and depth drags follow the same installed axis in orthographic and perspective views', () => {
  const contours = [
    prepareModelCadSketchContour('rectangle', [
      { x: -10, y: -8 },
      { x: 10, y: 8 },
    ]),
    prepareModelCadSketchContour(
      'circle',
      [
        { x: 2, y: 1 },
        { x: 4, y: 1 },
      ],
      'difference',
    ),
  ];
  const paths = modelCadSketchOutlines(contours);
  const size = new THREE.Vector2(800, 600);
  const placement = [
    { position: { x: 1, y: 5, z: 2 }, rotation: { x: 20, y: 30, z: 12 } },
    { position: { x: 2, y: 4, z: -7 }, rotation: { x: -10, y: 11, z: 5 } },
  ];
  for (const plane of ['XY', 'XZ', 'YZ'] as const) {
    const frame = { ...sketch, plane, placement };
    const { center, normal } = modelCadSketchFrame(plane, sketch.origin, placement);
    for (const direction of ['positive', 'negative', 'symmetric'] as const) {
      const input: ModelCadSketchExtrusion = {
        id: 'draft',
        name: 'Bracket',
        material: 'aluminium',
        opacity: 1,
        origin: sketch.origin,
        plane,
        direction,
        contours,
        distance: 8,
      };
      const { guides, extrusion } = sketchExtrusion(input, paths, input.distance);
      const sign = plane === 'XZ' ? -1 : 1;
      const limits =
        direction === 'symmetric'
          ? [-4 * sign, 4 * sign]
          : [0, (direction === 'positive' ? 8 : -8) * sign];
      assert.deepEqual(new Set(guides.map((p) => p.z)), new Set(limits));
      assert.ok(guides.length > 24, 'The bore has a guide on both ends.');
      for (const camera of [
        new THREE.OrthographicCamera(-80, 80, 60, -60, 0.01, 500),
        new THREE.PerspectiveCamera(45, 4 / 3, 0.01, 500),
      ]) {
        camera.position.set(82, -61, 116);
        camera.lookAt(center);
        camera.updateMatrixWorld(true);
        const view = projectExtrusion(camera, size, frame, extrusion);
        assert.ok(view);
        const expected = center
          .clone()
          .addScaledVector(normal, limits[1] * sign)
          .project(camera);
        assert.ok(Math.abs((1 + expected.x) * 400 - view.x) < 1e-8);
        assert.ok(Math.abs((1 - expected.y) * 300 - view.y) < 1e-8);
        for (const depth of [2.4, 28.7]) {
          const end = projectExtrusion(camera, size, frame, { ...extrusion, depth });
          assert.ok(end);
          const move: Point = { x: end.x - view.x, y: end.y - view.y };
          assert.equal(draggedDepth(view, 8, move, true), depth);
          assert.equal(draggedDepth(view, 8, move, false), Math.round(depth * 2) / 2);
        }
      }
    }
  }
});

test('a rounded channel has a guide connecting each corner even with two dense fillet arcs', () => {
  const contour = prepareModelCadSketchCorners(
    prepareModelCadSketchContour('rectangle', [
      { x: -56, y: -16.5 },
      { x: 56, y: 16.5 },
    ]),
    { kind: 'fillet', distanceMm: 6, corners: [0, 1] },
  );
  const { guides } = sketchExtrusion(
    {
      id: 'draft',
      name: 'Channel',
      material: 'aluminium',
      opacity: 1,
      origin: sketch.origin,
      plane: 'XZ',
      direction: 'symmetric',
      contours: [contour],
      distance: 94,
    },
    modelCadSketchOutlines([contour]),
    94,
  );
  const connections = guides.filter((point, i) => !(i % 2) && point.z !== guides[i + 1].z);
  assert.equal(connections.length, 4);
  assert.equal(
    new Set(connections.map(({ x, y }) => [Math.sign(x), Math.sign(y)].join(','))).size,
    4,
  );
});

test('end-on extrusion has no ambiguous handle and depth drags respect valid limits', () => {
  const camera = new THREE.OrthographicCamera(-40, 40, 40, -40, 0.01, 500);
  camera.position.set(12, -18, 100);
  camera.updateMatrixWorld(true);
  const size = new THREE.Vector2(800, 800);
  const handle = { center: { x: 0, y: 0 }, offset: 0, factor: 0.5, depth: 5 };
  assert.equal(projectExtrusion(camera, size, { ...sketch, plane: 'XY' }, handle), null);
  const v = projectExtrusion(camera, size, sketch, handle);
  assert.ok(v);
  // In top view the positive Y end of a centered XZ cutter points down.
  assert.ok(v.dy > 0);
  assert.equal(draggedDepth(v, 5, { x: 0, y: -500 }, false), 0.5);
  assert.equal(draggedDepth(v, 5, { x: 0, y: 8000 }, false), 1000);
});

test('guide contrast shares one buffer and keeps subpixel offsets through perspective and zoom', () => {
  const root = new THREE.Group();
  const scene = createModelCadSketchScene(root, 100);
  const guides = [
    { x: 2, y: 3, z: -2 },
    { x: 2, y: 3, z: 2 },
  ];
  try {
    scene.update({ ...sketch, phase: 'extrude', guides }, false);
    const guide = root.children[0] as THREE.LineSegments;
    const line = guide.children[0] as THREE.LineSegments;
    assert.equal(line.geometry, guide.geometry);
    assert.ok(line.renderOrder < guide.renderOrder);
    for (const camera of [
      new THREE.OrthographicCamera(-40, 40, 30, -30, 0.01, 500),
      new THREE.PerspectiveCamera(54, 4 / 3, 0.01, 500),
    ]) {
      camera.position.set(44, -50, 64);
      camera.lookAt(12, -18, 4);
      for (const zoom of [1, 3]) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
        scene.updateView({ camera, width: 800, height: 600 });
        root.updateMatrixWorld(true);
        for (const z of [-2, 2]) {
          const point = new THREE.Vector3(14, -18 - z, 7);
          const delta = point
            .clone()
            .applyMatrix4(line.matrixWorld)
            .project(camera)
            .sub(point.project(camera));
          assert.ok(Math.abs(delta.x * 400 + 0.75) < 1e-6);
          assert.ok(Math.abs(delta.y * 300 + 0.75) < 1e-6);
          assert.ok(Math.abs(delta.z) < 1e-7);
        }
      }
    }
  } finally {
    scene.dispose();
  }
});

test('machining guide segments map the depth into the native axes and release on a new pose', () => {
  const root = new THREE.Group();
  const scene = createModelCadSketchScene(root, 100);
  let releases = 0;
  try {
    const guides = [
      { x: 2, y: 3, z: -2 },
      { x: 2, y: 3, z: 2 },
    ];
    for (const [plane, expected] of [
      ['XY', [14, -21, 2, 14, -21, 6]],
      ['XZ', [14, -16, 7, 14, -20, 7]],
      ['YZ', [10, -20, 7, 14, -20, 7]],
    ] as const) {
      scene.update({ ...sketch, plane, phase: 'extrude', points: [], cursor: null, guides }, false);
      const line = root.children[0] as THREE.LineSegments;
      assert.equal(root.children.length, 1);
      assert.ok(line instanceof THREE.LineSegments);
      const camera = new THREE.OrthographicCamera(-100, 100, 100, -100, 0.01, 500);
      camera.position.set(0, 0, 100);
      camera.updateMatrixWorld(true);
      const range = scene.clippingRange(camera);
      assert.ok(
        range &&
          range.near < 100 - Math.max(expected[2], expected[5]) &&
          range.far > 100 - Math.min(expected[2], expected[5]),
      );
      line.geometry.addEventListener('dispose', () => releases++);
      const material = line.material as THREE.LineBasicMaterial;
      assert.equal(material.depthWrite, false);
      material.addEventListener('dispose', () => releases++);
      assert.deepEqual([...line.geometry.getAttribute('position').array], expected);
      const raycaster = new THREE.Raycaster(
        new THREE.Vector3(...expected.slice(0, 3)),
        new THREE.Vector3(0, 0, 1),
      );
      assert.deepEqual(raycaster.intersectObject(root, true), []);
    }
    scene.update(null, false);
    assert.equal(releases, 6);
  } finally {
    scene.dispose();
  }
});

test('plane setup shows an exact translucent surface and releases each replaced preview', () => {
  const root = new THREE.Group();
  const scene = createModelCadSketchScene(root, 100);
  let disposals = 0;
  try {
    for (const plane of ['XY', 'XZ', 'YZ'] as const) {
      const origin = { x: 45.5, y: 212, z: -7.25 };
      scene.update({ ...sketch, phase: 'plane', plane, origin, points: [], cursor: null }, false);
      const surface = root.children.find((node) => node instanceof THREE.Mesh) as THREE.Mesh;
      assert.ok(surface?.userData.modelCadSketchPlane);
      surface.geometry.addEventListener('dispose', () => disposals++);
      const material = surface.material as THREE.MeshBasicMaterial;
      assert.equal(material.transparent, true);
      assert.equal(material.side, THREE.DoubleSide);
      assert.equal(material.depthWrite, false);
      root.updateMatrixWorld(true);
      const center = surface.localToWorld(new THREE.Vector3());
      assert.deepEqual(center.toArray(), [45.5, -212, -7.25]);
      const frame = modelCadSketchFrame(plane, origin);
      const raycaster = new THREE.Raycaster(
        center.clone().add(frame.normal),
        frame.normal.clone().negate(),
      );
      assert.deepEqual(raycaster.intersectObject(root, true), []);
      const corner = surface.localToWorld(new THREE.Vector3(60, 60, 0));
      assert.ok(corner.sub(center).dot(frame.normal) === 0);
    }
    scene.update(null, false);
    assert.equal(root.children.length, 0);
    assert.equal(disposals, 3);
  } finally {
    scene.dispose();
  }
});

test('remote planes stay inside their finite clipping range independently of the drawing grid', () => {
  const root = new THREE.Group();
  const scene = createModelCadSketchScene(root, 100);
  const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 100);
  camera.position.set(12, 88, 4);
  camera.up.set(0, 0, 1);
  camera.lookAt(12, -212, 4);
  camera.updateMatrixWorld(true);
  const remote = { ...sketch, phase: 'plane' as const, origin: { x: 12, y: 212, z: 4 } };
  try {
    scene.update(remote, false);
    const clipping = scene.clippingRange(camera)!;
    assert.ok(clipping.near < 300 && clipping.far > 300);
    scene.update(remote, false, { visible: false, spacing: 10 });
    assert.deepEqual(scene.clippingRange(camera), clipping);
    scene.update({ ...remote, phase: 'sketch' }, false);
    assert.deepEqual(scene.clippingRange(camera), clipping);
    scene.update({ ...remote, phase: 'profile' }, false);
    assert.equal(scene.clippingRange(camera), null);
    scene.update(null, false);
    assert.equal(scene.clippingRange(camera), null);
  } finally {
    scene.dispose();
  }
});
