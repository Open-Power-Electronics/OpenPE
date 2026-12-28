import { bindKernel } from './bindings';

const signatures = {
  assembly_mesh: ['vertices', 'faces'],
  assembly_indices: [],
  assembly_tree: [],
  assembly_nodes: [],
  assembly_order: [],
  assembly_transform: [],
  assembly_surface: ['thickness', 'area', 'above', 'below'],
} as const;

type Indices = Uint16Array | Uint32Array;
type Areas = { area: number; above: number; below: number };

const invalid = () => new Error('Invalid Assembly mesh calculation.');
export const assemblyBindingBytes = 128 * 1024 * 1024;
export const minKernelTriangles = 128;
export const maxAssemblyElements = Math.floor(assemblyBindingBytes / 48);

export function createAssemblyKernel(exports: WebAssembly.Exports) {
  const wasm = bindKernel(exports, signatures);

  function mesh(positions: Float32Array, index?: Indices) {
    if (!positions.length || positions.length % 3 || (index && (!index.length || index.length % 3)))
      throw invalid();
    const address = wasm.assembly_mesh(positions.length / 3, index ? index.length / 3 : 0);
    if (!address) throw invalid();
    new Float32Array(wasm.memory.buffer, address, positions.length).set(positions);
    if (index) {
      const offset = wasm.assembly_indices();
      if (!offset) throw invalid();
      new Uint32Array(wasm.memory.buffer, offset, index.length).set(index);
    }
  }

  function tree(positions: Float32Array, index: Indices) {
    if (!positions.length) throw new Error('Invalid Assembly triangle bounds.');
    mesh(positions, index);
    const count = wasm.assembly_tree();
    if (count === -2) throw new Error('Invalid Assembly triangle bounds.');
    if (count === -3)
      throw new Error('Assembly acceleration tree exceeds the WebGPU storage binding budget.');
    if (count === -4) throw new Error('Assembly has too many coincident triangles.');
    const triangles = index.length / 3;
    if (count < 1 || count > 2 * triangles - 1 || count * 32 > assemblyBindingBytes)
      throw invalid();
    const nodes = wasm.assembly_nodes();
    const order = wasm.assembly_order();
    if (!nodes || !order) throw invalid();
    // The worker transfers the result and releases its module. Neither a
    // detached view nor the kernel's own memory may reach the scene.
    return {
      order: new Uint32Array(wasm.memory.buffer, order, triangles).slice(),
      nodes: new Float32Array(wasm.memory.buffer, nodes, count * 8).slice(),
    };
  }

  function surface(
    positions: Float32Array,
    index: Indices | undefined,
    matrix: readonly number[],
    thickness: number,
    sums: Areas,
  ) {
    if (matrix.length !== 16) throw invalid();
    mesh(positions, index);
    const transform = wasm.assembly_transform();
    if (!transform) throw invalid();
    new Float64Array(wasm.memory.buffer, transform, 16).set(matrix);
    // Accumulate in native triangle order across every mesh of a placement.
    const address = wasm.assembly_surface(thickness, sums.area, sums.above, sums.below);
    if (!address) throw invalid();
    const result = new Float64Array(wasm.memory.buffer, address, 3);
    if (!result.every(Number.isFinite)) throw invalid();
    sums.area = result[0];
    sums.above = result[1];
    sums.below = result[2];
  }

  return { tree, surface };
}
