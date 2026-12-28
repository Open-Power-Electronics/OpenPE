import { readExampleProject } from './read-example-project';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { assemblyFeatures,freeCadEdges } from '../lib/assembly/freecad/features';
import { uid } from '../lib/circuit';
import { machineModelCadSolid } from '../lib/assembly/cad/machining';
import { flybackMachiningSteps } from './emc-flyback-model-cad';
import {
  modelCadFromProject,
  withModelCad,
  type ModelCadObject,
  type ModelCadVector,
} from '../lib/assembly/cad/geometry';
import { projectFromNativeFiles } from '../lib/project/model';
import { createEnclosureStep } from '../server/assembly/enclosure-step.mjs';

// Explicit offline OpenCASCADE export/import verification. No Electron or solver.
const require = createRequire(import.meta.url);
const { readNativeProject } = require('../electron/native-project.cjs');
const nativePath = path.resolve('examples/emc-flyback/emc-flyback.kicad_pro');
const nativeFiles = await readNativeProject(nativePath);
const example = projectFromNativeFiles(nativeFiles);
assert.deepEqual(
  modelCadFromProject(example),
  modelCadFromProject(readExampleProject('emc-flyback-demo')),
  'The actual native EMC settings must agree with the generated CAD fixture.',
);
const project = withModelCad(example, null);
const objects: ModelCadObject[] = [
  {
    id: uid(),
    name: 'Rotated mounting block',
    kind: 'box',
    position: { x: 10, y: 20, z: 30 },
    rotation: { x: 17, y: 31, z: 43 },
    size: { x: 12, y: 8, z: 6 },
    material: 'aluminium',
    opacity: 1,
  },
  {
    id: uid(),
    name: 'Overlapping cylindrical mount',
    kind: 'cylinder',
    position: { x: 14, y: 20, z: 30 },
    rotation: { x: 90, y: 0, z: 0 },
    size: { x: 8, y: 8, z: 10 },
    material: 'plastic',
    opacity: 1,
  },
];
const target = withModelCad(project, { version: 1, objects }),
  before = JSON.stringify(project.pcb),
  bytes = await createEnclosureStep(target),
  text = bytes.toString('ascii'),
  brepSolids = (text.match(/MANIFOLD_SOLID_BREP\(/g) || []).length,
  cylindricalSurfaces = (text.match(/CYLINDRICAL_SURFACE\(/g) || []).length;
assert.equal(
  brepSolids,
  2,
  'Overlapping independently editable objects must remain two manifold solids.',
);
assert.equal(
  cylindricalSurfaces,
  1,
  'The uncut cylindrical mount must retain one analytical cylindrical exterior.',
);
assert.equal(JSON.stringify(project.pcb), before);

const occt = await require('occt-import-js')();
const imported = occt.ReadStepFile(bytes, {
  linearUnit: 'millimeter',
  linearDeflectionType: 'absolute_value',
  linearDeflection: 0.01,
  angularDeflection: 0.1,
});
assert.equal(
  imported.success,
  true,
  'An independent OpenCASCADE importer must read the exported STEP.',
);
assert.equal(imported.meshes.length, 2);
const bounds = (points: ModelCadVector[]) => ({
  min: {
    x: Math.min(...points.map((p) => p.x)),
    y: Math.min(...points.map((p) => p.y)),
    z: Math.min(...points.map((p) => p.z)),
  },
  max: {
    x: Math.max(...points.map((p) => p.x)),
    y: Math.max(...points.map((p) => p.y)),
    z: Math.max(...points.map((p) => p.z)),
  },
});
type ImportedMesh = {
  attributes: { position: { array: number[] } };
  index: { array: number[] };
};
const importedMeshPoints = (mesh: ImportedMesh) => {
  const vertices = mesh.attributes.position.array;
  const points: ModelCadVector[] = [];
  for (let i = 0; i < vertices.length; i += 3)
    points.push({ x: vertices[i], y: vertices[i + 1], z: vertices[i + 2] });
  return points;
};
const importedMeshBounds = (mesh: ImportedMesh) => bounds(importedMeshPoints(mesh));
// Signed tetrahedra independently measure the imported closed shell. Bounds alone
// cannot distinguish drilled panels from solid rectangles with the same envelope.
const importedMeshVolume = (mesh: ImportedMesh) => {
  const points = importedMeshPoints(mesh),
    indices = mesh.index.array;
  let signed = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]];
    signed +=
      (a.x * (b.y * c.z - b.z * c.y) +
        a.y * (b.z * c.x - b.x * c.z) +
        a.z * (b.x * c.y - b.y * c.x)) /
      6;
  }
  return Math.abs(signed);
};
const matchingBounds = (actual: ReturnType<typeof bounds>, wanted: ReturnType<typeof bounds>) =>
  (['min', 'max'] as const).every((edge) =>
    (['x', 'y', 'z'] as const).every(
      (axis) => Math.abs(actual[edge][axis] - wanted[edge][axis]) < 0.011,
    ),
  );
const meshBounds = imported.meshes.map(importedMeshBounds);
// Independent closed-form Rx * Ry * Rz point transform checks compound rotation,
// world translation, centre-based primitives, and the STEP's millimetre scale.
const box = objects[0],
  radians = (angle: number) => (angle * Math.PI) / 180,
  [sx, sy, sz] = [box.rotation.x, box.rotation.y, box.rotation.z].map((a) => Math.sin(radians(a))),
  [cx, cy, cz] = [box.rotation.x, box.rotation.y, box.rotation.z].map((a) => Math.cos(radians(a)));
const corners: ModelCadVector[] = [];
for (const x of [-box.size.x / 2, box.size.x / 2])
  for (const y of [-box.size.y / 2, box.size.y / 2])
    for (const z of [-box.size.z / 2, box.size.z / 2]) {
      const zx = cz * x - sz * y,
        zy = sz * x + cz * y,
        yx = cy * zx + sy * z,
        yz = -sy * zx + cy * z;
      corners.push({
        x: yx + box.position.x,
        y: cx * zy - sx * yz + box.position.y,
        z: sx * zy + cx * yz + box.position.z,
      });
    }
const expected = [
  bounds(corners),
  {
    min: { x: 10, y: 15, z: 26 },
    max: { x: 18, y: 25, z: 34 },
  },
];
for (const wanted of expected) {
  assert.equal(
    meshBounds.filter((actual: ReturnType<typeof bounds>) => matchingBounds(actual, wanted)).length,
    1,
    `Imported STEP geometry must match its independently transformed bounds: ${JSON.stringify(wanted)}`,
  );
}
// Export the Home example itself, including every independent panel
// and drilled feature, rather than replacing its CAD with the fixtures above.
assert.equal(Object.hasOwn(example.extensions, 'org.openpe.enclosure'), false);
const emcObjects = modelCadFromProject(example)!.objects;
assert.equal(emcObjects.length, 33);
const emcBefore = JSON.stringify(example.pcb);
const emcBytes = await createEnclosureStep(example);
const emcText = emcBytes.toString('ascii');
const emcBrepSolids = (emcText.match(/MANIFOLD_SOLID_BREP\(/g) || []).length;
assert.equal(emcBrepSolids, 33);
assert.equal(emcText.match(/CONICAL_SURFACE\(/g)?.length, 18);
assert.equal(emcText.match(/TOROIDAL_SURFACE\(/g)?.length, 9);
assert.equal(JSON.stringify(example.pcb), emcBefore);

function readMeshes(data: Buffer, format: 'step' | 'brep' = 'step'): ImportedMesh[] {
  const result = occt[format === 'step' ? 'ReadStepFile' : 'ReadBrepFile'](data, {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.01,
    angularDeflection: 0.1,
  });
  assert.equal(result.success, true);
  return result.meshes;
}
// The archived KiCad assembly is referenced to the PCB upper left on the
// front face. Reflect STEP Y and shift Z to the board mid-plane.
const reference: ImportedMesh[] = [];
for (const file of ['Case_UChannel_revD', 'Cover_PMMA_revD']) {
  const source = await readFile(
    'resources/example-catalog/sources/emc-flyback/design/EMC_Demo.3dshapes/' + file + '.step',
  );
  for (const mesh of readMeshes(source)) {
    const xyz = mesh.attributes.position.array;
    for (let i = 0; i < xyz.length; i += 3) {
      xyz[i] += 50;
      xyz[i + 1] = 50 - xyz[i + 1];
      xyz[i + 2] += 0.8;
    }
    reference.push(mesh);
  }
}
assert.equal(reference.length, 33);
const emcExpectedBounds = reference.map(importedMeshBounds);
const drawing = flybackMachiningSteps({ x: 100, y: 88 }, 1.6, 'rev-e', () => uid()).map(
  machineModelCadSolid,
);
const drawingBytes = await createEnclosureStep(
  withModelCad(project, { version: 1, objects: drawing }),
);

function verifyAssembly(meshes: ImportedMesh[], home: boolean) {
  assert.equal(meshes.length, reference.length);
  const measured = meshes.map(importedMeshBounds);
  const ordered = emcExpectedBounds.map((wanted, index) => {
    const matches = meshes.filter((_, i) => matchingBounds(measured[i], wanted));
    assert.equal(matches.length, 1, 'Missing or ambiguous source solid ' + index);
    return matches[0];
  });
  assert.equal(new Set(ordered).size, 33);
  const measurements = ordered.map((mesh, index) => {
    const volume = importedMeshVolume(mesh),
      expectedVolume = importedMeshVolume(reference[index]);
    // Allow differences in OCC curve tessellation and seam placement.
    const tolerance = Math.max(0.02, expectedVolume * 0.0002);
    assert.ok(
      Math.abs(volume - expectedVolume) < tolerance,
      'Solid ' + index + ': ' + volume + ' vs reference ' + expectedVolume,
    );
    return { index, volume, expectedVolume, tolerance };
  });
  const floor = importedMeshPoints(ordered[0]);
  const lid = importedMeshPoints(ordered[32]);
  function ring(points: ModelCadVector[], x: number, y: number, z: number, r: number) {
    assert.ok(
      points.filter(
        (p) => Math.abs(p.z - z) < 1e-4 && Math.abs(Math.hypot(p.x - x, p.y - y) - r) < 1e-4,
      ).length >= 16,
      'Missing circular profile at ' + [x, y, z] + ' R' + r,
    );
  }
  const coverMounts = [
    [55, 45.5],
    [145, 45.5],
    [55, 130.5],
    [145, 130.5],
  ];
  for (const [x, y] of [
    [53.8, 53.8],
    [146.2, 53.8],
    [53.8, 122.2],
    [146.2, 122.2],
    [74.5, 103.3],
    ...coverMounts,
  ]) {
    ring(floor, x, y, -11.8, 3.25);
    ring(floor, x, y, -10.25, 1.7);
    ring(floor, x, y, -8.8, 1.7);
  }
  for (const z of [-11.8, -8.8]) ring(floor, 69.74, 90.68, z, 1.25);
  for (const z of [21.2, 24.2]) {
    for (const [x, y] of coverMounts) ring(lid, x, y, z, 1.7);
    for (const [x1, x2, ys] of [
      [66.5, 83.5, [52.5, 57.5]],
      [111.5, 130.5, [66, 71, 76]],
    ] as const)
      for (const y of ys) for (const x of [x1, x2]) ring(lid, x, y, z, 1.5);
  }
  for (const [faces, ys] of [
    [
      [44, 47],
      [home ? 63.55 : 62.7, 81.75, 105.8],
    ],
    [
      [153, 156],
      [home ? 63.55 : 62.6, 79.6],
    ],
  ] as const)
    for (const x of faces)
      for (const y of ys) {
        const root = floor.filter(
          (p) =>
            Math.abs(p.x - x) < 1e-4 &&
            p.z <= 6.3001 &&
            Math.abs(Math.hypot(p.y - y, p.z - 6.3) - 6) < 1e-4,
        );
        assert.ok(root.length >= 16, 'Missing R6 socket root ' + [x, y]);
        for (const edge of [y - 6, y + 6])
          assert.ok(floor.some((p) => Math.hypot(p.x - x, p.y - edge, p.z - 21.2) < 1e-4));
      }
  for (const y of [41, 135])
    for (const x of [50, 150])
      for (const radius of [3, 6])
        assert.ok(
          floor.filter(
            (p) =>
              Math.abs(p.y - y) < 1e-4 && Math.abs(Math.hypot(p.x - x, p.z + 5.8) - radius) < 1e-4,
          ).length >= 10,
        );
  return { measurements, importedBounds: measured };
}
const homeCheck = verifyAssembly(readMeshes(emcBytes), true);
const drawingCheck = verifyAssembly(readMeshes(drawingBytes), false);

// readNativeProject checked the entire stored archive above. Read its actual
// BReps independently, without rebuilding the solids from the recipe.
const archive = await readFile(nativePath.replace(/\.kicad_pro$/, '.FCStd'));
const savedMeshes: ImportedMesh[] = [];
let offset = 0;
for (const name of [
  'Document.xml',
  ...assemblyFeatures({version:1,objects:emcObjects}).flatMap(feature=>{
    const edges=freeCadEdges(feature);
    return [feature.name+'.brp',...(edges?[edges.name]:[])];
  }),
  'GuiDocument.xml',
]) {
  assert.equal(archive.readUInt32LE(offset), 0x04034b50);
  assert.equal(archive.readUInt16LE(offset + 8), 0);
  const size = archive.readUInt32LE(offset + 18);
  const start = offset + 30 + archive.readUInt16LE(offset + 26);
  assert.equal(archive.toString('utf8', offset + 30, start), name);
  offset = start + size;
  if (/^Solid\d+\.brp$/.test(name)) {
    const meshes = readMeshes(archive.subarray(start, offset), 'brep');
    assert.equal(meshes.length, 1, name);
    savedMeshes.push(meshes[0]);
  }
}
assert.equal(archive.readUInt32LE(offset), 0x02014b50);
const savedCheck = verifyAssembly(savedMeshes, true);
// The workshop supplies individual parts in drawing coordinates. Keep the
// cover's installed height so that the standalone files also fit each other.
const parts = [];
const toDrawing = ({ x, y, z }: ModelCadVector) => ({ x: x - 47, y: y - 41, z: z + 8.8 });
for (const [file, body, index] of [
  ['emc-flyback-channel-openpe.step', emcObjects[0], 0],
  ['emc-flyback-channel-rev-e.step', drawing[0], 0],
  ['emc-flyback-cover.step', drawing[1], 32],
] as const) {
  const part = { ...body, position: toDrawing(body.position) };
  const data = await createEnclosureStep(withModelCad(project, { version: 1, objects: [part] }));
  const meshes = readMeshes(data);
  assert.equal(meshes.length, 1, file);
  const expected = bounds(importedMeshPoints(reference[index]).map(toDrawing));
  const actual = importedMeshBounds(meshes[0]);
  assert.ok(matchingBounds(actual, expected), file);
  const volume = importedMeshVolume(meshes[0]);
  const { expectedVolume, tolerance } = drawingCheck.measurements[index];
  assert.ok(Math.abs(volume - expectedVolume) < tolerance, file);
  parts.push({ file, data, bounds: actual, volume });
}
assert.deepEqual(
  await readNativeProject(nativePath),
  nativeFiles,
  'CAD verification preserves native files.',
);
// Publish only after every geometry check succeeds, in a fresh run directory.
// A failed rerun or write cannot replace earlier STEP files or summaries.
const evidenceRoot = 'test-results/model-cad';
await mkdir(evidenceRoot, { recursive: true });
const directory = await mkdtemp(path.join(evidenceRoot, 'run-'));
await writeFile(path.join(directory, 'model-cad.step'), bytes);
await writeFile(path.join(directory, 'emc-flyback-model-cad.step'), emcBytes);
await writeFile(path.join(directory, 'emc-flyback-rev-e.step'), drawingBytes);
for (const { file, data } of parts) await writeFile(path.join(directory, file), data);
const summary = {
  directory,
  source: path.relative(process.cwd(), nativePath),
  objects,
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  brepSolids,
  cylindricalSurfaces,
  expectedBounds: expected,
  importedBounds: meshBounds,
  emc: {
    bytes: emcBytes.length,
    sha256: createHash('sha256').update(emcBytes).digest('hex'),
    brepSolids: emcBrepSolids,
    expectedBounds: emcExpectedBounds,
    ...homeCheck,
    fcstd: {
      bytes: archive.length,
      sha256: createHash('sha256').update(archive).digest('hex'),
      brepSolids: savedMeshes.length,
      ...savedCheck,
    },
    revE: { sha256: createHash('sha256').update(drawingBytes).digest('hex'), ...drawingCheck },
    parts: parts.map(({ data, ...part }) => ({
      ...part,
      sha256: createHash('sha256').update(data).digest('hex'),
    })),
  },
  engine: 'Pinned Gmsh OpenCASCADE export and independent occt-import-js reimport; no simulation',
};
await writeFile(`${directory}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
