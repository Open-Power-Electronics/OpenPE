import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  describeModelGeometry,
  packStudioGeometry,
} from '../../components/assembly/render/model-render-geometry';
import { prepareStudioTriangles } from '../../components/assembly/render/model-render-job';
import {
  packStudioTriangles,
  threadStudioNodes,
} from '../../components/assembly/render/model-render-triangles';
import { studioTree } from '../../components/assembly/render/model-render-tree';
import { studioBatch, studioTraceGrid } from '../../components/assembly/render/model-render-webgpu';
import { traceColumns, traceRows } from '../../components/assembly/render/model-render-kernel';
import {
  frameWords,
  packStudioMaterials,
  poseStudioFrame,
} from '../../components/assembly/render/model-render-uploads';
import { copyRenderCamera } from '../../components/assembly/model-studio-renderer';

function source() {
  const scene = new THREE.Scene();
  const texture = new THREE.DataTexture(new Uint8Array([0, 72, 65, 255]), 1, 1);
  const a = new THREE.MeshPhysicalMaterial({ color: 0xaa0000, map: texture });
  const b = new THREE.MeshPhysicalMaterial({ color: 0x00aa00 });
  const body = new THREE.BoxGeometry(2, 2, 2);
  const count = body.getAttribute('position').count;
  body.setAttribute(
    'color',
    new THREE.BufferAttribute(new Uint8Array(count * 3).fill(180), 3, true),
  );
  const uv = body.getAttribute('uv');
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) data.set([0, uv.getX(i), uv.getY(i), 1], i * 4);
  body.setAttribute(
    'uv',
    new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(data, 4), 2, 1),
  );
  for (const [i, paint] of [a, b, a].entries()) {
    const mesh = new THREE.Mesh(body, paint);
    mesh.position.x = i * 4;
    mesh.rotation.z = i * 0.1;
    mesh.scale.z = i === 1 ? -2 : 1;
    scene.add(mesh);
  }
  scene.add(new THREE.RectAreaLight());
  scene.updateMatrixWorld(true);
  return scene;
}

test('off-thread baking preserves pinned geometry, material slots, normals, texture ownership and ray hits', () => {
  const scene = source();
  const packet = describeModelGeometry(scene);
  assert.equal(packet.instances[0].geometry, packet.instances[1].geometry);
  assert.equal(packet.lights.length, 1);
  assert.equal(packet.materials.length, 2);
  assert.ok((packet.materials[0] as THREE.MeshPhysicalMaterial).map instanceof THREE.DataTexture);
  const baked = packStudioGeometry(structuredClone(packet.instances));
  const result = packStudioTriangles(structuredClone(packet.instances));
  const transferred = structuredClone(result, {
    transfer: [result.triangles.buffer, result.vertices.buffer, result.nodes.buffer],
  });
  assert.equal(result.vertices.byteLength, 0);
  assert.deepEqual(transferred.vertices, baked.vertices);
  const positions = new THREE.BufferAttribute(baked.positions, 3);
  const slots = new Uint32Array(baked.vertices.buffer);
  for (let model = 0; model < 3; model++) {
    const mesh = scene.children[model] as THREE.Mesh;
    const source = mesh.geometry;
    const first = model * source.attributes.position.count;
    const normals = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < source.attributes.position.count; i++) {
      const expected = new THREE.Vector3()
        .fromBufferAttribute(source.attributes.position, i)
        .applyMatrix4(mesh.matrixWorld);
      const actual = new THREE.Vector3().fromBufferAttribute(positions, first + i);
      assert.ok(actual.distanceTo(expected) < 1e-6);
      const at = (first + i) * 12;
      const normal = new THREE.Vector3()
        .fromBufferAttribute(source.attributes.normal, i)
        .applyNormalMatrix(normals);
      assert.ok(new THREE.Vector3().fromArray(baked.vertices, at).distanceTo(normal) < 1e-6);
      assert.equal(packet.materials[slots[at + 3]], mesh.material);
      assert.equal(baked.vertices[at + 4], Math.fround(180 / 255));
      assert.equal(baked.vertices[at + 8], source.attributes.uv.getX(i));
      assert.equal(baked.vertices[at + 9], source.attributes.uv.getY(i));
    }
    const ray = new THREE.Raycaster(
      new THREE.Vector3(model * 4 + 0.12, 0.07, 8),
      new THREE.Vector3(0, 0, -1),
    );
    const native = ray.intersectObject(mesh)[0];
    const hit = new THREE.Vector3();
    let hits = 0;
    for (let i = 0; i < source.index!.count; i += 3) {
      const start = model * source.index!.count + i;
      const vertices = [0, 1, 2].map((k) =>
        new THREE.Vector3().fromBufferAttribute(positions, baked.index[start + k]),
      );
      const face = THREE.Triangle.getNormal(
        vertices[0],
        vertices[1],
        vertices[2],
        new THREE.Vector3(),
      );
      assert.ok(
        face.dot(new THREE.Vector3().fromArray(baked.vertices, baked.index[start] * 12)) > 0.99999,
      );
      if (ray.ray.intersectTriangle(vertices[0], vertices[1], vertices[2], true, hit)) {
        assert.ok(hit.distanceTo(native.point) < 1e-6);
        hits++;
      }
    }
    assert.equal(hits, 1);
  }
});

test('non-indexed meshes get normals without mutating their source and invalid corners cannot reach the tree', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.PlaneGeometry().toNonIndexed();
  geometry.deleteAttribute('normal');
  const uv = new THREE.Float16BufferAttribute(
    Array.from(geometry.attributes.uv.array).map((value) => THREE.DataUtils.toHalfFloat(value)),
    2,
  );
  geometry.setAttribute('uv', uv);
  const mesh = new THREE.Mesh(geometry);
  mesh.scale.x = -1;
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  const { instances } = describeModelGeometry(scene);
  const { vertices, index } = packStudioGeometry(instances);
  assert.deepEqual([...index], [2, 1, 0, 5, 4, 3]);
  assert.equal(vertices[2], 1);
  assert.equal(vertices[9], uv.getY(0));
  assert.equal(geometry.hasAttribute('normal'), false);
  assert.equal(geometry.index, null);
  geometry.setIndex([0, 1, 6]);
  assert.throws(() => packStudioTriangles(describeModelGeometry(scene).instances), /vertex index/);
  geometry.setIndex([0, 1]);
  assert.throws(
    () => packStudioTriangles(describeModelGeometry(scene).instances),
    /triangle range/,
  );
});

test('guide timing sizes the first sample within safe tile limits', () => {
  const first = (guideMs: number) => studioBatch(1920, 1440, { guideMs });
  assert.deepEqual(first(0), { rows: 3, count: 1 });
  assert.deepEqual(first(10), { rows: 5, count: 1 });
  assert.deepEqual(first(1000), studioBatch(1920, 1440));
  assert.deepEqual(studioBatch(1, 1, { guideMs: 0 }), { rows: 1, count: 1 });
});

test('sample timing keeps early submissions short and batches fast full frames', () => {
  const next = (rows: number, count: number, durationMs: number, completed = 1) =>
    studioBatch(1920, 1440, { rows, count, durationMs, completed });
  assert.deepEqual(next(3, 1, 48), { rows: 4, count: 1 });
  assert.deepEqual(next(3, 1, 48, 6), { rows: 2, count: 1 });
  assert.deepEqual(next(3, 1, 900), { rows: 6, count: 1 });
  assert.deepEqual(next(12, 1, 1), { rows: 6, count: 1 });
  assert.deepEqual(next(1, 1, 9), { rows: 1, count: 2 });
  assert.deepEqual(next(1, 2, 15), { rows: 1, count: 4 });
  assert.deepEqual(next(1, 4, 15), { rows: 1, count: 4 });
  assert.deepEqual(next(1, 4, 24), { rows: 1, count: 4 });
  assert.deepEqual(next(1, 4, 48), { rows: 1, count: 2 });
});

test('shadow shortcuts keep exact sidedness and exclude coverage, transmission and acrylic', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.PlaneGeometry();
  const paints = [
    new THREE.MeshPhysicalMaterial({ side: THREE.FrontSide }),
    new THREE.MeshPhysicalMaterial({ side: THREE.BackSide }),
    new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide }),
    new THREE.MeshPhysicalMaterial({ vertexColors: true }),
    new THREE.MeshPhysicalMaterial({ map: new THREE.Texture() }),
    new THREE.MeshPhysicalMaterial({ opacity: 0.99 }),
    new THREE.MeshPhysicalMaterial({ transmission: 0.26 }),
    new THREE.MeshPhysicalMaterial({ transmission: 0.92 }),
  ];
  paints.at(-1)!.userData.modelRenderAcrylic = true;
  for (const paint of paints) scene.add(new THREE.Mesh(geometry, paint));
  const { instances } = describeModelGeometry(scene);
  const { vertices } = packStudioTriangles(structuredClone(instances));
  for (let i = 0; i < paints.length; i++) {
    for (let corner = 0; corner < 4; corner++) {
      const offset = (4 * i + corner) * 12;
      assert.equal(vertices[offset + 10], i < 3 ? paints[i].side : -1);
      assert.equal(vertices[offset + 11], Number(i === paints.length - 1));
    }
  }
});

test('ordered and reversed unpainted, RGB and RGBA parts retain exact vertex coverage', () => {
  const scene = new THREE.Scene();
  const paints = [null, [64, 128, 255], [128, 32, 220, 96]];
  for (const [index, color] of paints.entries()) {
    const body = new THREE.PlaneGeometry(1, 1);
    if (color)
      body.setAttribute(
        'color',
        new THREE.BufferAttribute(new Uint8Array(Array(4).fill(color).flat()), color.length, true),
      );
    const mesh = new THREE.Mesh(body, new THREE.MeshPhysicalMaterial({ vertexColors: !!color }));
    mesh.position.x = index * 4;
    scene.add(mesh);
  }
  scene.updateMatrixWorld(true);
  const originals = [...scene.children];
  for (const order of [
    [0, 1, 2],
    [1, 2, 0],
    [2, 1, 0],
  ]) {
    scene.children = order.map((index) => originals[index]);
    const { instances, materials } = describeModelGeometry(scene);
    const gpu = packStudioTriangles(instances);
    const slot = new Uint32Array(gpu.vertices.buffer);
    for (let i = 0; i < 12; i++) {
      const part = order[Math.floor(i / 4)];
      assert.equal(materials[slot[i * 12 + 3]], (originals[part] as THREE.Mesh).material);
      const expected = [...(paints[part] ?? [255, 255, 255]), 255]
        .slice(0, 4)
        .map((n) => Math.fround(n / 255));
      assert.deepEqual([...gpu.vertices.slice(i * 12 + 4, i * 12 + 8)], expected);
    }
  }
});

test('one-shot geometry jobs ignore late transfer after disposal and surface errors without poisoning retries', () => {
  let stops = 0;
  let active: Worker;
  const start = () =>
    (active = {
      postMessage() {},
      terminate() {
        stops++;
      },
    } as unknown as Worker);
  const scene = source();
  const cancelled = prepareStudioTriangles(scene, new THREE.Object3D(), start);
  const late = active!.onmessage!;
  assert.equal(cancelled.take(), undefined);
  cancelled.dispose();
  cancelled.dispose();
  late.call(active!, new MessageEvent('message', { data: { error: 'late' } }));
  assert.equal(cancelled.take(), undefined);
  assert.equal(stops, 1);
  const failed = prepareStudioTriangles(scene, new THREE.Object3D(), start);
  active!.onmessage!(new MessageEvent('message', { data: { error: 'bad geometry' } }));
  assert.throws(() => failed.take(), /bad geometry/);
  const retry = prepareStudioTriangles(scene, new THREE.Object3D(), start);
  active!.onmessage!(
    new MessageEvent('message', {
      data: packStudioTriangles(describeModelGeometry(scene).instances),
    }),
  );
  assert.equal(retry.take()?.vertices.length, 72 * 12);
  assert.equal(retry.take(), undefined);
  assert.equal(stops, 3);
  assert.throws(
    () =>
      prepareStudioTriangles(
        scene,
        new THREE.Object3D(),
        () =>
          ({
            postMessage() {
              throw new Error('transfer');
            },
            terminate() {
              stops++;
            },
          }) as unknown as Worker,
      ),
    /transfer/,
  );
  assert.equal(stops, 4);
});

test('private studio cameras include the matte receiver on both sides without moving a single design pixel', () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-40, -20, -2), new THREE.Vector3(40, 20, 12));
  for (const source of [
    new THREE.OrthographicCamera(-110, 110, 110, -110, 90, 210),
    new THREE.PerspectiveCamera(54, 1, 90, 210),
  ]) {
    source.position.set(80, -100, 80);
    source.up.set(0, 0, 1);
    source.lookAt(0, 0, 0);
    source.updateMatrixWorld();
    const before = source.toJSON();
    const copy = copyRenderCamera(source, undefined, bounds);
    for (const point of [bounds.min, bounds.max, new THREE.Vector3(5, 10, 9)]) {
      const a = point.clone().project(source),
        b = point.clone().project(copy);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-12);
    }
    for (const x of [-80, 80])
      for (const y of [-80, 80]) {
        const z = new THREE.Vector3(x, y, -3).project(copy).z;
        assert.ok(z >= -1 && z <= 1);
      }
    assert.deepEqual(before, source.toJSON());
    const pose = copy.toJSON();
    const next = copyRenderCamera(source, copy, bounds);
    assert.equal(next, copy);
    assert.deepEqual(next.toJSON(), pose);
  }
});

test('WebGPU threaded BVH skips entire missed branches and keeps every material and triangle', () => {
  const { instances } = describeModelGeometry(source());
  const baked = packStudioGeometry(structuredClone(instances));
  const packed = packStudioTriangles(instances);
  const { order, nodes } = studioTree(baked.positions, baked.index);
  const original = new Uint32Array(nodes.buffer);
  const nodeWords = new Uint32Array(packed.nodes.buffer);
  assert.equal(nodeWords.length, original.length);
  const corners = new Uint32Array(packed.triangles.buffer);
  const slots = new Uint32Array(packed.vertices.buffer);
  const indices = baked.index;
  assert.equal(packed.triangles.length, 36 * 12);
  assert.equal(packed.vertices.length, 72 * 12);
  const seen = new Set<number>();
  const check = (id: number, back: number): number => {
    const at = id * 8;
    const skip = original[at + 3];
    const count = original[at + 7];
    const a = nodeWords[at + 3];
    const b = nodeWords[at + 7];
    assert.equal(a > b, count === 0);
    assert.equal((a & 0x7ff) | ((b & 0x7ff) << 11), back);
    for (const k of [0, 1, 2, 4, 5, 6]) assert.equal(nodeWords[at + k], original[at + k]);
    if (!count) {
      const right = check(id + 1, back);
      assert.equal(id + 2 + 2 * (b >>> 11), right);
      const end = check(right, id + 1);
      assert.equal(id + 1 + 2 * (a >>> 11), end);
      assert.equal(skip, end);
      return end;
    }
    assert.equal((a >>> 11) | ((b >>> 7) & 0x300000), skip);
    assert.equal((b >>> 11) & 0xffff, count);
    for (let i = skip; i < skip + count; i++) {
      assert.ok(!seen.has(i));
      seen.add(i);
      for (let j = 0; j < 3; j++) {
        const vertex = corners[i * 12 + 3 + j * 4];
        const expected = indices[order[i] * 3 + j];
        assert.equal(vertex, expected);
        assert.equal(slots[vertex * 12 + 3], instances[Math.floor(vertex / 24)].material);
        for (let axis = 0; axis < 3; axis++) {
          const value =
            packed.triangles[i * 12 + axis] + (j ? packed.triangles[i * 12 + j * 4 + axis] : 0);
          assert.ok(Math.abs(value - baked.positions[vertex * 3 + axis]) < 1e-6);
          assert.ok(
            value >= packed.nodes[at + axis] - 1e-5 && value <= packed.nodes[at + 4 + axis] + 1e-5,
          );
        }
      }
    }
    return id + 1;
  };
  const total = packed.nodes.length / 8;
  assert.equal(check(0, total), total);
  assert.equal(seen.size, 36);
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    Array.from({ length: 36 }, (_, i) => i),
  );
});

test('reverse escapes and triangle offsets span the high bits of the packed node', () => {
  // Use real preorder links with up to 65,535 triangles per leaf. Only the
  // two link words matter here, so no multi-million-face mesh is necessary.
  const leaves = 2048;
  const total = 2 * leaves - 1;
  const nodes = new Float32Array(8 * total);
  const words = new Uint32Array(nodes.buffer);
  const offsets: number[] = [];
  let i = 0,
    start = 0;
  function build(n: number) {
    const at = i++ * 8;
    if (n === 1) {
      offsets.push(start);
      words[at + 3] = start;
      words[at + 7] = offsets.length <= 40 ? 65535 : 1;
      start += words[at + 7];
    } else {
      build(n / 2);
      build(n / 2);
      words[at + 3] = i;
    }
  }
  build(leaves);
  threadStudioNodes(nodes);
  const hits: number[] = [];
  for (let id = 0, steps = 0; id < total; steps++) {
    assert.ok(steps < total);
    const a = words[id * 8 + 3],
      b = words[id * 8 + 7];
    if (a > b) {
      id += 2 + 2 * (b >>> 11);
    } else {
      const offset = (a >>> 11) | ((b >>> 7) & 0x300000);
      hits.push(offset);
      assert.equal((b >>> 11) & 0xffff, offset < 40 * 65535 ? 65535 : 1);
      id = (a & 0x7ff) | ((b & 0x7ff) << 11);
    }
  }
  assert.deepEqual(hits, offsets.reverse());
});

test('compute tree encloses every indexed corner on flat, mirrored and coincident surfaces', () => {
  const count = 2039;
  const positions = new Float32Array(9 * count);
  const indices = Uint16Array.from({ length: 3 * count }, (_, i) => i);
  for (let i = 0; i < count; i++) {
    const x = (((113 * i) % 91) - 45) * 7,
      y = (((131 * i) % 347) - 172) / 11;
    positions.set([x, y, -2, x + 0.125, y, -2, x, y + 0.125, -2], 9 * i);
  }
  const { order, nodes } = studioTree(positions, indices);
  const words = new Uint32Array(nodes.buffer);
  const seen = new Set<number>();
  const check = (id: number, parent?: number): number => {
    const at = id * 8,
      skip = words[at + 3],
      size = words[at + 7];
    if (parent !== undefined)
      for (let k = 0; k < 3; k++) {
        assert.ok(nodes[parent + k] <= nodes[at + k]);
        assert.ok(nodes[parent + 4 + k] >= nodes[at + 4 + k]);
      }
    if (!size) {
      const end = check(check(id + 1, at), at);
      assert.equal(end, skip);
      return end;
    }
    for (let i = skip; i < skip + size; i++) {
      const triangle = order[i];
      assert.ok(!seen.has(triangle));
      seen.add(triangle);
      for (let j = 0; j < 9; j++) {
        const point = positions[triangle * 9 + j];
        assert.ok(nodes[at + (j % 3)] <= point && nodes[at + 4 + (j % 3)] >= point);
      }
    }
    return id + 1;
  };
  assert.equal(check(0), nodes.length / 8);
  assert.equal(seen.size, count);
  positions.fill(0);
  const same = studioTree(positions, indices);
  assert.equal(same.nodes.length, 8);
  assert.equal(new Uint32Array(same.nodes.buffer)[7], count);
  assert.throws(() => studioTree(positions, indices.subarray(0, 4)), /triangle range/);
  assert.throws(() => studioTree(positions, new Uint16Array([0, 1, 65000])), /triangle bounds/);
  positions[0] = NaN;
  assert.throws(() => studioTree(positions, indices), /triangle bounds/);
});

test('compute paint and camera packets preserve exact role data, optical slots and subrow coverage', () => {
  const mask = new THREE.MeshPhysicalMaterial({
    roughness: 0.3,
    clearcoat: 0.8,
    clearcoatRoughness: 0.2,
    transmission: 0.26,
    ior: 1.55,
  });
  mask.name = 'OpenPE Render mask';
  const map = new THREE.DataTexture(new Uint8Array(8), 2, 1);
  map.repeat.set(2, 3);
  map.offset.set(1, 2);
  mask.normalMap = mask.clearcoatNormalMap = map;
  const { records, normals } = packStudioMaterials([mask]);
  assert.equal(records.length, 40);
  assert.equal(records[8], Math.fround(0.26));
  assert.equal(records[9], Math.fround(1.55));
  assert.equal(records[15], 1);
  const [a, b, , c, d, , e, f] = map.matrix.elements;
  assert.deepEqual([...records.slice(32)], [a, c, e, 0, b, d, f, 8193]);
  assert.equal(normals[0], map);
  mask.roughnessMap = map;
  assert.throws(() => packStudioMaterials([mask]), /finish/);
  const packet = new Float32Array(frameWords);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 3);
  camera.position.set(1, 2, 3);
  camera.updateMatrixWorld(true);
  poseStudioFrame(packet, camera, 905, 1021, 8, 2, 1, 5);
  assert.deepEqual(
    [...new Uint32Array(packet.buffer).slice(32, 40)],
    [905, 1021, 8, 2, 1, 5, 1, 0],
  );
  assert.deepEqual([...packet.slice(12, 15)], [1, 2, 3]);
  for (const [width, height] of [
    [1, 1],
    [9, 1],
    [7, 8],
    [1920, 9],
    [205, 91],
    [905, 1021],
    [907, 1020],
    [1920, 1920],
    [2560, 1440],
    [1440, 2560],
  ]) {
    let batch = studioBatch(width, height);
    let completed = 0;
    for (const ms of [200, 200, 200, 5, 5, 5, 5, 5, 5, 1000, 25]) {
      const seen = new Set<number>();
      assert.ok(batch.rows >= 1 && batch.rows <= Math.ceil(height / traceRows));
      assert.ok(batch.count === 1 || batch.rows === 1);
      for (let i = 0; i < batch.rows; i++) {
        const [nx, ny] = studioTraceGrid(width, height, i, batch.rows);
        assert.ok(nx * traceColumns >= width && (nx - 1) * traceColumns < width);
        assert.ok(ny > 0);
        for (let row = 0; row < ny * traceRows; row++) {
          const block = Math.floor(row / traceRows) * batch.rows + i;
          const y = block * traceRows + (row % traceRows);
          if (y >= height) continue;
          assert.ok(!seen.has(y));
          seen.add(y);
        }
      }
      assert.equal(seen.size, height);
      completed += batch.count;
      batch = studioBatch(width, height, { ...batch, durationMs: ms * batch.rows, completed });
    }
  }
});
