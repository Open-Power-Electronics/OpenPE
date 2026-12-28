import { assemblyKernel } from '../../../lib/kernel/runtime';
import {
  assemblyBindingBytes,
  maxAssemblyElements,
  minKernelTriangles,
} from '../../../lib/kernel/assembly';

// Build the exact flat layout consumed by the WebGPU ray loop. Keeping this
// private to the geometry job avoids allocating a second tree of JS objects,
// serializing it and then translating a dependency's internal node format.
const largeBins = 16;
const smallBins = 6;
const boxStride = 6;
const binStride = 7;

function triangleBounds(position: Float32Array, index: Uint16Array | Uint32Array) {
  const count = index.length / 3;
  const boxes = new Float32Array(count * boxStride);
  for (let i = 0; i < count; i++) {
    const a = index[3 * i] * 3,
      b = index[3 * i + 1] * 3,
      c = index[3 * i + 2] * 3;
    for (let axis = 0; axis < 3; axis++) {
      const x = position[a + axis],
        y = position[b + axis],
        z = position[c + axis];
      const low = Math.min(x, y, z),
        high = Math.max(x, y, z);
      // Enclose both the uploaded vertices and the point reconstructed from
      // the rounded base and edges, including planar or zero-width boxes.
      const margin = (Math.max(Math.abs(low), Math.abs(high)) + 1) * 2 ** -22;
      const at = i * boxStride + axis;
      boxes[at] = low - margin;
      boxes[at + 3] = high + margin;
      if (!Number.isFinite(boxes[at]) || !Number.isFinite(boxes[at + 3]))
        throw new Error('Invalid Assembly triangle bounds.');
    }
  }
  return boxes;
}

// Compare the surface area times triangle count on either side of every cut.
// The right-to-left pass stores suffix costs. The other accumulates prefixes.
function chooseCut(bins: Float64Array, costs: Float64Array, count: number, best: number) {
  let cut = 0;
  for (let pass = 0; pass < 2; pass++) {
    let x = Infinity,
      y = Infinity,
      z = Infinity;
    let u = -Infinity,
      v = -Infinity,
      w = -Infinity,
      weight = 0;
    for (let k = 0; k < count - 1; k++) {
      const id = pass ? k : count - k - 1;
      const at = id * binStride;
      x = Math.min(x, bins[at]);
      y = Math.min(y, bins[at + 1]);
      z = Math.min(z, bins[at + 2]);
      u = Math.max(u, bins[at + 3]);
      v = Math.max(v, bins[at + 4]);
      w = Math.max(w, bins[at + 5]);
      weight += bins[at + 6];
      const cost = weight * ((u - x) * (v - y) + (u - x + v - y) * (w - z));
      if (!pass) costs[id] = cost;
      else if (cost + costs[id + 1] < best) {
        best = cost + costs[id + 1];
        cut = id + 1;
      }
    }
  }
  costs[0] = best;
  return cut;
}

export function checkStudioCapacity(vertices: number, triangles: number) {
  if (Math.max(vertices, triangles) > maxAssemblyElements)
    throw new Error('Assembly input exceeds the WebGPU storage binding budget.');
}

export function studioTree(position: Float32Array, index: Uint16Array | Uint32Array) {
  if (index.length === 0 || index.length % 3 || position.length % 3)
    throw new Error('Invalid Assembly triangle range.');
  const size = index.length / 3;
  checkStudioCapacity(position.length / 3, size);
  if (assemblyKernel && size >= minKernelTriangles) return assemblyKernel.tree(position, index);
  const boxes = triangleBounds(position, index);
  const order = new Uint32Array(size);
  for (let i = 0; i < size; i++) order[i] = i;
  const nodes = new Float32Array(Math.min(2 * size - 1, assemblyBindingBytes / 32) * 8);
  const words = new Uint32Array(nodes.buffer);
  const bins = new Float64Array(binStride * largeBins);
  const costs = new Float64Array(largeBins);
  let used = 0;

  // A primitive can visit many ancestors. Keep the boxes contiguous in the
  // same order as their indices so the bucket scans have linear memory access.
  function partition(start: number, end: number, axis: number, cut: number) {
    let left = start,
      right = end;
    while (left < right) {
      const at = left * boxStride + axis;
      if (boxes[at] + boxes[at + 3] < cut) {
        left++;
        continue;
      }
      const id = order[left];
      order[left] = order[--right];
      order[right] = id;
      for (let j = 0; j < boxStride; j++) {
        const a = left * boxStride + j,
          b = right * boxStride + j;
        const value = boxes[a];
        boxes[a] = boxes[b];
        boxes[b] = value;
      }
    }
    return left;
  }

  function build(start: number, end: number, depth: number) {
    const node = used++ * 8;
    if (node >= nodes.length)
      throw new Error('Assembly acceleration tree exceeds the WebGPU storage binding budget.');
    let x = Infinity,
      y = Infinity,
      z = Infinity;
    let u = -Infinity,
      v = -Infinity,
      w = -Infinity;
    let cx = Infinity,
      cy = Infinity,
      cz = Infinity;
    let cu = -Infinity,
      cv = -Infinity,
      cw = -Infinity;
    // The centroid spans and split coordinates all use twice the box centre.
    for (let i = start * boxStride; i < end * boxStride; i += boxStride) {
      const a = boxes[i],
        b = boxes[i + 1],
        c = boxes[i + 2];
      const d = boxes[i + 3],
        e = boxes[i + 4],
        f = boxes[i + 5];
      x = Math.min(x, a);
      y = Math.min(y, b);
      z = Math.min(z, c);
      u = Math.max(u, d);
      v = Math.max(v, e);
      w = Math.max(w, f);
      cx = Math.min(cx, a + d);
      cy = Math.min(cy, b + e);
      cz = Math.min(cz, c + f);
      cu = Math.max(cu, a + d);
      cv = Math.max(cv, b + e);
      cw = Math.max(cw, c + f);
    }
    nodes[node] = x;
    nodes[node + 1] = y;
    nodes[node + 2] = z;
    nodes[node + 4] = u;
    nodes[node + 5] = v;
    nodes[node + 6] = w;
    const count = end - start;
    let cut = 0,
      axis = -1;
    if (count > 3 && depth < 48) {
      const binCount = count > 64 ? largeBins : smallBins;
      // Visiting a branch costs roughly 0.8 triangle tests. Keep a leaf
      // when no split repays that work, also for coincident centres.
      let best = ((u - x) * (v - y) + (u - x + v - y) * (w - z)) * (count - 0.8);
      for (let j = 0; j < 3; j++) {
        const min = j === 0 ? cx : j === 1 ? cy : cz;
        const span = (j === 0 ? cu : j === 1 ? cv : cw) - min;
        if (!span) continue;
        const scale = binCount / span;
        for (let p = 0; p < binCount * binStride; p += binStride) {
          bins[p] = bins[p + 1] = bins[p + 2] = Infinity;
          bins[p + 3] = bins[p + 4] = bins[p + 5] = -Infinity;
          bins[p + 6] = 0;
        }
        for (let i = start * boxStride; i < end * boxStride; i += boxStride) {
          const bucket = Math.min(
            binCount - 1,
            Math.floor((boxes[i + j] + boxes[i + j + 3] - min) * scale),
          );
          const p = bucket * binStride;
          bins[p] = Math.min(bins[p], boxes[i]);
          bins[p + 1] = Math.min(bins[p + 1], boxes[i + 1]);
          bins[p + 2] = Math.min(bins[p + 2], boxes[i + 2]);
          bins[p + 3] = Math.max(bins[p + 3], boxes[i + 3]);
          bins[p + 4] = Math.max(bins[p + 4], boxes[i + 4]);
          bins[p + 5] = Math.max(bins[p + 5], boxes[i + 5]);
          bins[p + 6]++;
        }
        const selected = chooseCut(bins, costs, binCount, best);
        if (selected) {
          best = costs[0];
          axis = j;
          cut = min + selected / scale;
        }
      }
    }
    if (axis !== -1) {
      const middle = partition(start, end, axis, cut);
      if (middle > start && middle < end) {
        build(start, middle, depth + 1);
        build(middle, end, depth + 1);
        // Preorder. On a miss skip the whole subtree without a shader stack.
        words[node + 3] = used;
        return;
      }
    }
    if (count > 0xffff) throw new Error('Assembly has too many coincident triangles.');
    words[node + 3] = start;
    words[node + 7] = count;
  }

  build(0, size, 0);
  return { order, nodes: nodes.slice(0, used * 8) };
}
