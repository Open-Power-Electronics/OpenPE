// Opt-in offline CPU measurements. No renderer, GPU, CAD parser or solver.
// node --import tsx scripts/benchmarks/assembly.mjs [--boards]
import assert from 'node:assert/strict';
import { defaultModelPreviewBudget } from '../../components/assembly/model-preview-limits.ts';
import { homeExampleCatalog } from '../../lib/home-examples.ts';
import { pcbSilkscreen } from '../../lib/pcb/silkscreen.ts';
import { readPreparedStep, stepPreviewLock } from '../../server/step-previews.mjs';
import { readExampleProject } from '../read-example-project.ts';
import {
  compareKernel,
  measurementOrder,
  medianMs,
  prepareKernelBenchmark,
} from './support/kernel.mjs';

async function measureScene(benchmark) {
  const { assets } = await stepPreviewLock();
  const entries = Object.values(assets)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12);
  assert.equal(entries.length, 12);
  const previews = [];
  for (const entry of entries) {
    const meshes = await readPreparedStep(entry);
    assert.ok(meshes, 'Prepare the locked STEP previews before running this benchmark.');
    previews.push(meshes);
  }
  const typescript = benchmark.typescript.createAssemblyScene(previews);
  let rust;
  try {
    rust = benchmark.rust.createAssemblyScene(previews);
    const scenes = { typescript, rust };
    const { positions, index, components, surfaces } = typescript;
    const initial = typescript.poses();
    assert.equal(rust.components, components);
    assert.equal(rust.surfaces, surfaces);
    assert.deepEqual(rust.poses(), initial);
    assert.deepEqual(
      bytes({ positions: rust.positions, index: rust.index }),
      bytes({ positions, index }),
    );
    const tree = compareKernel(scenes, 'assembly_tree', (scene) => scene.tree(), bytes);
    const renderPacket = compareKernel(
      scenes,
      'assembly_tree',
      (scene) => scene.renderPacket(),
      bytes,
    );
    const explodeAndRestore = compareKernel(
      scenes,
      'assembly_surface',
      (scene) => scene.explodeAndRestore(),
      (moved) => {
        assert.notDeepEqual(moved, initial);
        assert.deepEqual(typescript.poses(), initial);
        assert.deepEqual(rust.poses(), initial);
        return moved;
      },
    );
    return {
      components,
      surfaces,
      triangles: index.length / 3,
      medianMs: { tree, renderPacket, explodeAndRestore },
    };
  } finally {
    rust?.dispose();
    typescript.dispose();
  }
}

function bytes(attributes) {
  return Object.entries(attributes).map(([name, array]) => [
    name,
    array.constructor.name,
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
  ]);
}

async function measureBoard(id, { typescript, rust, calls }) {
  const { pcb: board, schematic } = readExampleProject(id);
  const request = {
    board,
    silkGraphics: pcbSilkscreen(board, schematic),
    surfaceVertices: defaultModelPreviewBudget.surfaceVertices,
  };
  let checkpoints = 0;
  const expected = await typescript.buildModelBoard(structuredClone(request), async () => {
    checkpoints++;
  });
  const tests = { typescript: typescript.buildModelBoard, wasmWithPacking: rust.buildModelBoard };
  const times = { typescript: [], wasmWithPacking: [] };
  let triangulations;
  for (const { key, run, timed } of measurementOrder(tests)) {
    // A fresh worker request cannot hit a previously owned board cache.
    const copy = structuredClone(request);
    let visits = 0;
    const checkpoint = async () => {
      visits++;
    };
    const before = calls.layout_triangulate ?? 0;
    const start = performance.now();
    const result = await run(copy, checkpoint);
    const elapsed = performance.now() - start;
    const completed = (calls.layout_triangulate ?? 0) - before;
    if (key === 'wasmWithPacking') triangulations ??= completed;
    assert.equal(completed, key === 'typescript' ? 0 : triangulations, id + ' triangulations');
    assert.equal(visits, checkpoints, id + ' checkpoints');
    assert.deepEqual(result, expected, id + ' surface geometry');
    assert.deepEqual(copy, request, id + ' input');
    if (timed) times[key].push(elapsed);
  }
  return {
    id,
    surfaces: expected.surfaces.length,
    triangulations,
    issues: expected.issues.length,
    medianMs: {
      typescript: medianMs(times.typescript),
      wasmWithPacking: medianMs(times.wasmWithPacking),
    },
  };
}

const withBoards = process.argv[2] === '--boards';
assert.equal(
  process.argv.length,
  withBoards ? 3 : 2,
  'Usage: node --import tsx scripts/benchmarks/assembly.mjs [--boards]',
);
const benchmark = await prepareKernelBenchmark([
  'assembly_tree',
  'assembly_surface',
  'layout_triangulate',
]);
const scene = await measureScene(benchmark);
const boards = [];
if (withBoards) {
  for (const { id } of homeExampleCatalog) boards.push(await measureBoard(id, benchmark));
  assert.ok(boards.some((board) => board.triangulations > 0));
}
console.log(JSON.stringify({ scene, boards }, null, 2));
