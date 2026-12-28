import { parentPort, workerData } from 'node:worker_threads';
import occtImport from 'occt-import-js';

// Never execute a supplied shape in the native kernel. The independent,
// short-lived WASM reader only compares saved solids to regenerated geometry.
// Different OCC versions can split a face or triangulate a circle differently.
function measure(occt, bytes) {
  const result = occt.ReadBrepFile(bytes, {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.01,
    angularDeflection: 0.1,
  });
  if (!result.success || !result.meshes?.length || result.meshes.length > 128)
    throw new Error('FreeCAD did not save a usable solid.');
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  let total = 0;
  for (const mesh of result.meshes) {
    const xyz = mesh.attributes.position.array;
    total += xyz.length + mesh.index.array.length;
    if (total > 6000000 || xyz.length % 3 || mesh.index.array.length % 3)
      throw new Error('The saved FreeCAD shape is too complex.');
    for (let i = 0; i < xyz.length; i++) {
      low[i % 3] = Math.min(low[i % 3], xyz[i]);
      high[i % 3] = Math.max(high[i % 3], xyz[i]);
    }
  }
  // Integrate near the local bounding box, even at large PCB coordinates.
  let area = 0,
    volume = 0;
  const moments = Array(6).fill(0);
  for (const mesh of result.meshes) {
    const xyz = mesh.attributes.position.array,
      indices = mesh.index.array;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      const x = xyz[a] - low[0],
        y = xyz[a + 1] - low[1],
        z = xyz[a + 2] - low[2];
      const bx = xyz[b] - xyz[a],
        by = xyz[b + 1] - xyz[a + 1],
        bz = xyz[b + 2] - xyz[a + 2];
      const cx = xyz[c] - xyz[a],
        cy = xyz[c + 1] - xyz[a + 1],
        cz = xyz[c + 2] - xyz[a + 2];
      const nx = by * cz - bz * cy,
        ny = bz * cx - bx * cz,
        nz = bx * cy - by * cx;
      const triangle = Math.hypot(nx, ny, nz) / 2;
      area += triangle;
      volume += (x * nx + y * ny + z * nz) / 6;
      for (let j = 0; j < 3; j++) {
        const u = xyz[a + j] - low[j],
          v = xyz[b + j] - low[j],
          w = xyz[c + j] - low[j];
        moments[j] += (triangle * (u + v + w)) / 3;
        moments[j + 3] += (triangle * (u * u + v * v + w * w + u * v + u * w + v * w)) / 6;
      }
    }
  }
  if (!(area > 0 && volume > 0 && Number.isFinite(volume + area)))
    throw new Error('FreeCAD did not save a valid closed solid.');
  const centroid = moments.map((v, j) => low[j % 3] + (j < 3 ? v / area : Math.sqrt(v / area)));
  return { bounds: [...low, ...high], area, volume, centroid, count: result.meshes.length };
}

try {
  const occt = await occtImport();
  const same = (a, b, tolerance) => a.every((n, i) => Math.abs(n - b[i]) <= tolerance);
  for (const [i, raw] of workerData.saved.entries()) {
    const a = measure(occt, raw),
      b = measure(occt, workerData.rebuilt[i]);
    if (
      a.count !== b.count ||
      !same(a.bounds, b.bounds, 0.025) ||
      !same(a.centroid, b.centroid, 0.025) ||
      Math.abs(a.volume - b.volume) > Math.max(0.00005, b.volume * 0.00015) ||
      Math.abs(a.area - b.area) > Math.max(0.00005, b.area * 0.00015)
    ) {
      parentPort.postMessage({ mismatch: i, differentCount: a.count !== b.count });
      break;
    }
    if (i === workerData.saved.length - 1) parentPort.postMessage({ ok: true });
  }
} catch {
  parentPort.postMessage({ ok: false });
}
