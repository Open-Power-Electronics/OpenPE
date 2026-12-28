import * as THREE from 'three';
import {
  createModelGPUFilter,
  modelFilterWGSL,
} from '../../../components/assembly/gpu/model-gpu-filter';
import { studioEnvironment } from '../../../components/assembly/render/model-render-images';
import { modelRenderFloorName } from '../../../components/assembly/render/model-render-floor';
import { createComputeRenderer } from '../../../components/assembly/render/model-render-webgpu';
import { requestModelGPUViewport } from '../../../components/assembly/gpu/model-gpu-viewport';

async function requireGPUViewport() {
  return requestModelGPUViewport(new AbortController().signal, (error) => {
    throw error;
  });
}

async function traceSamples(tracer, samples) {
  const start = performance.now();
  while (tracer.samples < samples) {
    if (performance.now() - start > 30000) throw new Error('WebGPU sampling timed out.');
    tracer.renderSample();
    await new Promise(requestAnimationFrame);
  }
}

// An oblique camera far from a thin, closed cover makes reconstructing the
// entrance by subtracting two long camera-space distances lose precision.
// Read the actual guide buffers on the test device. The rear plane encodes
// millimetres in linear vertex colour so both entry and exit can be checked.
export async function checkAcrylicGuides(gap, backingFirst = false) {
  const width = 257;
  const height = 127;
  const ior = 1.49;
  const thickness = 1.8;
  const renderer = await requireGPUViewport();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff);
  scene.environment = studioEnvironment({
    pixels: new Float32Array([1, 1, 1, 1]),
    width: 1,
    height: 1,
  });
  for (let i = 0; i < 3; i++) {
    const light = new THREE.RectAreaLight(0xffffff, 1, 5, 5);
    light.position.set(i * 10, 0, 50);
    scene.add(light);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial());
  floor.name = modelRenderFloorName;
  floor.position.z = -5;
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(256, 256, thickness),
    new THREE.MeshPhysicalMaterial({ transmission: 0.92, opacity: 0.3, ior }),
  );
  plate.position.z = gap === undefined ? 17 : gap + thickness / 2;
  plate.material.userData.modelRenderAcrylic = true;
  const target = new THREE.Mesh(
    new THREE.PlaneGeometry(256, 256, 7, 5),
    new THREE.MeshPhysicalMaterial({ vertexColors: true }),
  );
  const positions = target.geometry.getAttribute('position');
  const paint = new THREE.BufferAttribute(new Float32Array(positions.count * 3), 3);
  for (let i = 0; i < positions.count; i++) {
    paint.setXYZ(i, positions.getX(i) / 256 + 0.5, positions.getY(i) / 256 + 0.5, 0.25);
  }
  target.geometry.setAttribute('color', paint);
  scene.add(floor, ...(backingFirst ? [target, plate] : [plate, target]));
  const camera = new THREE.OrthographicCamera(-48, 48, 30, -30, 0.5, 3000);
  camera.position.set(1600, 0, 1200);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  let tracer;
  let normalDepth, albedo;
  try {
    tracer = createComputeRenderer(renderer, scene, [], 1, 30000);
    tracer.setScene(scene, camera);
    tracer.resize(width, height);
    await traceSamples(tracer, 1);
    normalDepth = new Float32Array(await window.modelGPUProbe.read('Assembly guide normals'));
    albedo = new Uint16Array(await window.modelGPUProbe.read('Assembly guide colours'));
    // Snell's law across two parallel interfaces. The ray direction after
    // leaving the material is unchanged, with a lateral offset along X.
    const sinT = 0.8 / ior;
    const shift = thickness * (0.8 / 0.6 - sinT / Math.sqrt(1 - sinT * sinT));
    let maxPositionError = 0,
      maxNormalError = 0,
      maxDepthError = 0,
      maxBlueError = 0,
      maxOpacityError = 0,
      wrongSurface = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const n = (y * width + x) * 4;
        const expectedX = (30 - ((y + 0.5) * 60) / height) / 0.6 + shift;
        const expectedY = ((x + 0.5) * 96) / width - 48;
        const depth = (2000 - 0.8 * expectedX - camera.near) / (camera.far - camera.near);
        const measured = (axis) => (THREE.DataUtils.fromHalfFloat(albedo[n + axis]) - 0.5) * 256;
        const blueError = Math.abs(THREE.DataUtils.fromHalfFloat(albedo[n + 2]) - 0.25);
        const opacityError = Math.abs(THREE.DataUtils.fromHalfFloat(albedo[n + 3]));
        maxBlueError = Math.max(maxBlueError, blueError);
        maxOpacityError = Math.max(maxOpacityError, opacityError);
        // Blue varies by at most one half-float step and the interpolated
        // unit opacity by one float step before half-float packing.
        if (blueError > 2 ** -12 || opacityError > 2 ** -23) wrongSurface++;
        maxPositionError = Math.max(
          maxPositionError,
          Math.abs(measured(0) - expectedX),
          Math.abs(measured(1) - expectedY),
        );
        maxNormalError = Math.max(
          maxNormalError,
          Math.abs(normalDepth[n]),
          Math.abs(normalDepth[n + 1] - 0.8),
          Math.abs(normalDepth[n + 2] - 0.6),
        );
        maxDepthError = Math.max(maxDepthError, Math.abs(normalDepth[n + 3] - depth));
      }
    return {
      pixels: width * height,
      shift,
      maxPositionError,
      maxNormalError,
      maxDepthError,
      maxRayErrorMm: (maxDepthError * (camera.far - camera.near)) / 0.8,
      wrongSurface,
      maxOpacityError,
      maxBlueError,
    };
  } finally {
    tracer?.dispose();
    for (const object of [floor, plate, target]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    scene.environment.dispose();
    renderer.dispose();
  }
}

// Look into the cut edge of a 2 mm plate. Snell's law gives about 13 mm of
// vertical travel across 30 mm, so the green source at the far end is visible
// only after at least six total internal reflections. The surroundings are black.
export async function checkAcrylicEdge(roughness) {
  const renderer = await requireGPUViewport();
  const scene = new THREE.Scene();
  const size = 16;
  renderer.setSize(size, size, false);
  scene.background = new THREE.Color(0);
  scene.environment = studioEnvironment({
    pixels: new Float32Array([0, 0, 0, 1]),
    width: 1,
    height: 1,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial());
  floor.name = modelRenderFloorName;
  floor.position.z = -5;
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(30, 10, 2),
    new THREE.MeshPhysicalMaterial({ transmission: 0.92, opacity: 0.28, ior: 1.49, roughness }),
  );
  plate.material.userData.modelRenderAcrylic = true;
  const target = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshPhysicalMaterial({ emissive: 0x00ff00 }),
  );
  target.rotation.y = -Math.PI / 2;
  target.position.x = 16;
  scene.add(floor, plate, target);
  for (let i = 0; i < 3; i++) {
    const light = new THREE.RectAreaLight(0xffffff, 0, 5, 5);
    light.position.z = 20;
    scene.add(light);
  }
  const camera = new THREE.OrthographicCamera(-1, 1, 0.25, -0.25, 0.1, 100);
  camera.position.set(-31, 0, 12);
  camera.up.set(0, 0, 1);
  camera.lookAt(-15, 0, 0);
  camera.updateMatrixWorld();
  let tracer;
  try {
    tracer = createComputeRenderer(renderer, scene, [], 64, 30000);
    tracer.setScene(scene, camera);
    tracer.resize(size, size);
    await traceSamples(tracer, 64);
    tracer.present(camera, []);
    const pixels = new Uint16Array(await window.modelGPUProbe.read('Assembly resolve'));
    if (pixels.length !== size * size * 4) throw new Error('Missing acrylic edge image.');
    let minGreen = Infinity,
      maxGreen = 0;
    for (let i = 1; i < pixels.length; i += 4) {
      const green = THREE.DataUtils.fromHalfFloat(pixels[i]);
      minGreen = Math.min(minGreen, green);
      maxGreen = Math.max(maxGreen, green);
    }
    return { minGreen, maxGreen };
  } finally {
    tracer?.dispose();
    for (const mesh of [plate, target, floor]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    scene.environment.dispose();
    renderer.dispose();
  }
}

// Three coincident panels with disjoint primaries should each contribute
// the same irradiance to a white Lambertian floor. Read the actual linear
// input to the first denoising pass, including the first display interval.
export async function checkPanelRadiance() {
  const renderer = await requireGPUViewport();
  const scene = new THREE.Scene();
  const size = 9;
  renderer.setSize(size, size, false);
  scene.background = new THREE.Color(0);
  scene.environment = studioEnvironment({
    pixels: new Float32Array([0, 0, 0, 1]),
    width: 1,
    height: 1,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial());
  floor.name = modelRenderFloorName;
  floor.scale.set(10, 10, 1);
  // A real, off-axis mesh keeps the production acceleration structure active.
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial());
  box.position.x = 5;
  scene.add(floor, box);
  for (const color of [0xff0000, 0x00ff00, 0x0000ff]) {
    const light = new THREE.RectAreaLight(color, 1600, 0.25, 0.25);
    light.position.z = 10;
    scene.add(light);
  }
  const camera = new THREE.OrthographicCamera(-0.02, 0.02, 0.02, -0.02, 0.1, 25);
  camera.position.z = 15;
  camera.updateMatrixWorld();
  let tracer;
  try {
    tracer = createComputeRenderer(renderer, scene, [], 64, 30000);
    tracer.setScene(scene, camera);
    tracer.resize(size, size);
    const results = [];
    for (const samples of [8, 64]) {
      await traceSamples(tracer, samples);
      tracer.present(camera, []);
      const pixels = new Uint16Array(await window.modelGPUProbe.read('Assembly resolve'));
      if (pixels?.length !== size * size * 4)
        throw new Error('No linear softbox image reached the presenter.');
      // At normal incidence the point approximation is 1600 * 0.25² / 10² / π.
      // Finite emitter extent and the half float readout contribute < 0.001.
      const expected = [0.18, 0.195, 0.215].map((value) => value + 1 / Math.PI);
      let maximumError = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        for (let c = 0; c < 3; c++)
          maximumError = Math.max(
            maximumError,
            Math.abs(THREE.DataUtils.fromHalfFloat(pixels[i + c]) - expected[c]),
          );
      }
      results.push({ samples: tracer.samples, maximumError });
    }
    return results;
  } finally {
    tracer?.dispose();
    for (const mesh of [box, floor]) {
      mesh.material.dispose();
      mesh.geometry.dispose();
    }
    scene.environment.dispose();
    renderer.dispose();
  }
}

export async function checkSurfaceFilter() {
  const renderer = await requireGPUViewport();
  const { device } = renderer;
  const probe = window.modelGPUProbe;
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: device.createShaderModule({ code: modelFilterWGSL }),
      entryPoint: 'filterSurface',
    },
  });
  const width = 256,
    height = 128;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 1, -1, 0.1, 10);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const paintPixels = new Uint8Array(width * height * 4);
  const sourcePixels = new Float32Array(width * height * 4);
  let seed = 0x4f50454e;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4,
        stripe = x >= 190 && x < 194;
      const contact = x >= 216 && x < 218;
      const paint = stripe ? 255 : contact ? 172 : 64;
      paintPixels.set([paint, paint, paint, 255], index);
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      // A broad noisy reflection and a narrow dark line share a uniform
      // surface. No guide boundary can distinguish the line from noise.
      const reflection = x >= 81 && x < 111 && y >= 20 && y < 108;
      const noise = ((seed / 4294967296) * 2 - 1) * (reflection ? 0.16 : 0.04);
      const value = (x < 128 ? 0.25 : stripe ? 1.2 : contact ? 0.16 : 0.08) + noise;
      const radiance = reflection && (x === 102 || x === 103) ? 0.025 : value;
      sourcePixels.set([radiance, radiance, radiance, 1], index);
    }
  const originalPixels = sourcePixels.slice();
  const paint = new THREE.DataTexture(paintPixels, width, height);
  paint.colorSpace = THREE.SRGBColorSpace;
  paint.needsUpdate = true;
  const cutoutPixels = new Uint8Array(4 * 4 * 4);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++)
      cutoutPixels.set(
        [204, 13, 5, x >= 1 && x <= 2 && y >= 1 && y <= 2 ? 0 : 255],
        (y * 4 + x) * 4,
      );
  const cutout = new THREE.DataTexture(cutoutPixels, 4, 4);
  cutout.colorSpace = THREE.SRGBColorSpace;
  cutout.needsUpdate = true;
  const baseMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: paint });
  const cutoutMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: cutout,
    alphaTest: 0.5,
  });
  const coverMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.7, 0.8, 0.9),
    opacity: 0.4,
    transparent: true,
    transmission: 0.25,
  });
  const base = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), baseMaterial);
  const mask = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), cutoutMaterial);
  mask.position.set(-1, 0, 0.5);
  const cover = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 0.04), coverMaterial);
  cover.position.set(1, 0, 0.48);
  scene.add(base, mask, cover);
  scene.background = new THREE.Color(0xffffff);
  scene.environment = studioEnvironment({
    pixels: new Float32Array([1, 1, 1, 1]),
    width: 1,
    height: 1,
  });
  for (let i = 0; i < 3; i++) {
    const light = new THREE.RectAreaLight(0xffffff, 1, 5, 5);
    light.position.set(i * 10, 0, 50);
    scene.add(light);
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshPhysicalMaterial());
  floor.name = modelRenderFloorName;
  floor.position.z = -5;
  scene.add(floor);
  const tracer = createComputeRenderer(renderer, scene, [], 1, 30000);
  const source = device.createBuffer({
    label: 'Test radiance',
    size: sourcePixels.length * 2,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const input = Uint16Array.from(sourcePixels, (n) => THREE.DataUtils.toHalfFloat(n));
  device.queue.writeBuffer(source, 0, input);
  const unpack = (data) =>
    Float32Array.from(new Uint16Array(data), (value) => THREE.DataUtils.fromHalfFloat(value));
  let sourceUnchanged = true;
  const reconstruct = async () => {
    tracer.setScene(scene, camera);
    tracer.resize(width, height);
    const start = performance.now();
    while (tracer.samples < 1) {
      if (performance.now() - start > 30000) throw Error('Missing guides.');
      tracer.renderSample();
      await new Promise(requestAnimationFrame);
    }
    const normalDepth = new Float32Array(await probe.read('Assembly guide normals'));
    const albedo = unpack(await probe.read('Assembly guide colours'));
    const locate = (name) => [...probe.buffers].find(([, label]) => label === name)?.[0];
    const resources = [];
    // A separate filter reads the real guide buffers and a deterministic noisy
    // input. Production rendering never requests these readback permissions.
    try {
      const reconstruction = createModelGPUFilter(
        device,
        pipeline,
        width,
        height,
        locate('Assembly guide normals'),
        locate('Assembly guide colours'),
        source,
        (buffer) => {
          resources.push(buffer);
          return buffer;
        },
      );
      const encoder = device.createCommandEncoder();
      reconstruction.encode(encoder, camera, 64);
      device.queue.submit([encoder.finish()]);
      const filtered = unpack(await probe.read('Assembly reconstruction'));
      const original = new Uint16Array(await probe.read('Test radiance'));
      sourceUnchanged &&= original.every((v, i) => v === input[i]);
      return { normalDepth, albedo, filtered };
    } finally {
      for (const buffer of resources) buffer.destroy();
    }
  };
  const read = (pixels, x, y) =>
    Array.from(pixels.slice((y * width + x) * 4, (y * width + x + 1) * 4));
  let report;
  try {
    const guide = await reconstruct();
    const solid = {
      normalDepth: read(guide.normalDepth, 32, 32),
      albedo: read(guide.albedo, 32, 32),
    };
    const hole = {
      normalDepth: read(guide.normalDepth, 64, 64),
      albedo: read(guide.albedo, 64, 64),
    };
    const optical = {
      normalDepth: read(guide.normalDepth, 191, 64),
      albedo: read(guide.albedo, 191, 64),
    };
    const opticalNeighbour = read(guide.albedo, 180, 64);
    const { filtered } = guide;
    // Reuse the same material object across an explicit CAD role change.
    // A generic transparent component retains its ordinary front guide.
    coverMaterial.userData.modelRenderAcrylic = true;
    const below = await reconstruct();
    const rear = {
      depth: read(below.normalDepth, 191, 64)[3],
      mark: read(below.albedo, 191, 64)[0],
      neighbour: read(below.albedo, 180, 64)[0],
    };
    const through = below.filtered;
    const stats = (pixels, left, right, bottom, top) => {
      let count = 0,
        sum = 0,
        squares = 0;
      for (let y = bottom; y < top; y++)
        for (let x = left; x < right; x++) {
          const value = pixels[(y * width + x) * 4];
          count++;
          sum += value;
          squares += value * value;
        }
      return { mean: sum / count, variance: squares / count - (sum / count) ** 2 };
    };
    report = {
      evidence:
        'Synthetic linear radiance reconstructed with production WebGPU guides and filters.',
      solid,
      hole,
      optical,
      opticalNeighbour,
      rear,
      contact: stats(through, 216, 218, 40, 88),
      besideContact: stats(through, 210, 214, 40, 88),
      inputFlat: stats(sourcePixels, 26, 42, 40, 88),
      outputFlat: stats(filtered, 26, 42, 40, 88),
      inputReflection: stats(sourcePixels, 86, 97, 32, 96),
      outputReflection: stats(filtered, 86, 97, 32, 96),
      outputLine: stats(filtered, 102, 104, 32, 96),
      inputMark: stats(sourcePixels, 190, 194, 40, 88),
      outputMark: stats(filtered, 190, 194, 40, 88),
      outputBesideMark: stats(filtered, 180, 184, 40, 88),
      sourceUnchanged:
        sourceUnchanged && sourcePixels.every((value, index) => value === originalPixels[index]),
      materialsRestored:
        base.material === baseMaterial &&
        mask.material === cutoutMaterial &&
        cover.material === coverMaterial,
      finiteOutput: filtered.every(Number.isFinite),
      opaqueOutput: filtered.every((value, index) => index % 4 !== 3 || Math.abs(value - 1) < 1e-6),
    };
  } finally {
    tracer.dispose();
    source.destroy();
    floor.material.dispose();
    floor.geometry.dispose();
    scene.environment.dispose();
    for (const object of [base, mask, cover]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    paint.dispose();
    cutout.dispose();
    renderer.dispose();
  }
  report.liveResources = { buffers: probe.buffers.size, textures: probe.textures.size };
  return report;
}
