import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
  assemblyDocument,
  assemblyModel,
  readAssemblyArchive,
} from '../../lib/assembly/freecad/document';
import { createBlankProject } from '../../lib/project/blank';
import { exportAssemblyZip } from '../../lib/export/zip';
import { freeCadModel, type FreeCadNode } from '../../lib/assembly/freecad/model';
import { quaternion, rotationMatrix, xyz } from '../../lib/assembly/freecad/placement';
import { newModelCadObject, type ModelCadObject } from '../../lib/assembly/cad/geometry';
import { modelCadMachining } from '../../lib/assembly/cad/machining';
import { freeCadMembers, freeCadXml } from '../../server/assembly/freecad/archive.mjs';
import { freeCadEdgesOf } from '../../server/assembly/freecad/edges.mjs';
import {
  importAssemblyArchive,
  readFreeCadDocument,
} from '../../server/assembly/freecad/reader.mjs';
import { createAssemblyArchive } from '../../server/model-cad-kernel.mjs';

const model = (...objects: ModelCadObject[]) => ({ version: 1 as const, objects });
const xml = (...objects: ModelCadObject[]) => assemblyDocument(model(...objects));
function start() {
  const project = createBlankProject();
  const lid = { ...newModelCadObject(project.pcb!, 'box'), name: 'Lid' };
  const foot = { ...newModelCadObject(project.pcb!, 'cylinder'), name: 'Foot' };
  const thicker = { ...lid, size: { ...lid.size, z: 12 } };
  return { project, lid, foot, thicker };
}

test('placements round trip at both gimbal orientations, without dirtying equivalent angles', () => {
  for (const y of [20, 90, -90, 105]) {
    const rotation = { x: 83, y, z: -37 };
    const q = quaternion({ rotation });
    const back = xyz(q);
    assert.deepEqual(xyz({ x: -q.x, y: -q.y, z: -q.z, w: -q.w }, rotation), rotation);
    const expected = rotationMatrix(q).flat();
    rotationMatrix(quaternion({ rotation: back }))
      .flat()
      .forEach((a, i) => assert.ok(Math.abs(a - expected[i]) < 1e-10));
  }
  assert.throws(() => xyz({ x: 1, y: 0, z: 0, w: 1 }), /unit quaternion/);
});

const example = 'examples/emc-flyback/emc-flyback.FCStd';

// Compress just the XML, maintaining the ZIP directory offsets. FreeCAD
// uses DEFLATE, whereas the distributor writes deterministic stored files.
function resave(bytes: Uint8Array, transform: (text: string) => string) {
  const entries: Map<string, Buffer> = freeCadMembers(bytes);
  const document = Buffer.from(transform(entries.get('Document.xml')!.toString()));
  entries.set('Document.xml', document);
  const buffer = Buffer.from(
    exportAssemblyZip(Array.from(entries, ([name, bytes]) => ({ name, bytes }))),
  );
  const compressed = deflateRawSync(document);
  const end = buffer.length - 22;
  const start = buffer.readUInt32LE(end + 16);
  const delta = compressed.length - document.length;
  buffer.writeUInt16LE(8, 8);
  buffer.writeUInt32LE(compressed.length, 18);
  buffer.writeUInt16LE(8, start + 10);
  buffer.writeUInt32LE(compressed.length, start + 20);
  buffer.writeUInt32LE(start + delta, end + 16);
  for (let offset = start; offset < end; offset += 46 + buffer.readUInt16LE(offset + 28)) {
    if (offset !== start)
      buffer.writeUInt32LE(buffer.readUInt32LE(offset + 42) + delta, offset + 42);
  }
  const header = 30 + buffer.readUInt16LE(26);
  return Buffer.concat([
    buffer.subarray(0, header),
    compressed,
    buffer.subarray(header + document.length),
  ]);
}
const edited = (text: string) =>
  text.replace('<!-- OpenPE Assembly -->', '<!-- Saved by FreeCAD -->');

test('FreeCAD edge indices follow the cut body, including placements and shared edges', async () => {
  const members = freeCadMembers(await readFile(example));
  const stock = members.get('Solid1StockBox.brp')!;
  const base = members.get('Solid1.brp')!;
  assert.deepEqual(freeCadEdgesOf(stock, [1]), [
    { kind: 'line', start: { x: -56, y: -47, z: -16.5 }, end: { x: -56, y: -47, z: 16.5 } },
  ]);
  assert.deepEqual(freeCadEdgesOf(base, [2, 1]), [
    { kind: 'line', start: { x: 44, y: 41, z: 21.2 }, end: { x: 44, y: 57.55, z: 21.2 } },
    { kind: 'line', start: { x: 44, y: 41, z: -5.8 }, end: { x: 44, y: 41, z: 21.2 } },
  ]);
  assert.equal(freeCadEdgesOf(stock, [12]).length, 1);
  assert.throws(() => freeCadEdgesOf(stock, [13]));
  assert.throws(() => freeCadEdgesOf(base.subarray(0, base.length - 12), [1]));
});

test('FreeCAD feature links recover editable EMC stock, cutters, labels and stable part identity', async () => {
  const bytes = await readFile(example);
  const original = assemblyModel(readAssemblyArchive(bytes));
  const unchanged = resave(bytes, edited);
  assert.deepEqual(readFreeCadDocument(unchanged).model, original);
  const change = resave(bytes, (text) =>
    edited(text)
      .replace(/(<Object name="Solid2Stock">[\s\S]+?name="Height"[^>]+><Float value=")3"/, '$13.5"')
      .replace('value="Transparent cover"', 'value="Workshop cover"'),
  );
  const {
    model: { objects },
  } = readFreeCadDocument(change);
  const cover = objects[1];
  assert.equal(cover.id, original.objects[1].id);
  assert.equal(cover.name, 'Workshop cover');
  assert.equal(cover.size.z, 3.5);
  assert.equal(cover.position.z, original.objects[1].position.z + 0.25);
  // FreeCAD's box grows from its bottom plane. All tools stay in place
  // while the centre of the stock rises by half the increase in height.
  const tools = (body: ModelCadObject) =>
    modelCadMachining(body)!.cuts.map((cut) => ({
      ...cut,
      center: { ...cut.center, z: body.position.z + cut.center.z },
    }));
  assert.deepEqual(tools(cover), tools(original.objects[1]));
  assert.deepEqual(objects[0], original.objects[0]);
});

test('FreeCAD common preserves input order and distinguishes the two multi-part modes', () => {
  const { lid, project } = start();
  const placement = {
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
  };
  const box = (key: string, x: number, width: number): FreeCadNode => ({
    ...placement,
    key,
    label: key,
    id: newModelCadObject(project.pcb!, 'box').id,
    position: { x, y: 0, z: 0 },
    kind: 'primitive',
    shape: { kind: 'box', size: { x: width, y: 10, z: 2 } },
  });
  const common = (combineTools: boolean) =>
    freeCadModel([
      { ...box('A', 0, 10), original: lid },
      box('B', 0, 6),
      box('C', 4, 6),
      {
        ...placement,
        key: 'Common',
        label: 'Common',
        id: lid.id,
        kind: 'intersection',
        inputs: ['A', 'B', 'C'],
        combineTools,
      },
    ]).model.objects[0];
  const all = common(false);
  const first = common(true);
  assert.equal(all.id, lid.id);
  assert.equal(all.size.x, 2);
  assert.equal(all.boolean?.operands[0].shape.boolean?.operation, 'intersection');
  assert.equal(first.id, lid.id);
  assert.equal(first.size.x, 10);
  assert.equal(first.boolean?.operands[1].shape.boolean?.operation, 'union');
});

test('reject unsafe or ambiguous archives and feature graphs before starting the kernel', async () => {
  const bytes = await readFile(example);
  const badMode = resave(bytes, (text) =>
    edited(text)
      .replace('type="Part::MultiFuse"', 'type="Part::MultiCommon"')
      .replace(
        '<Object name="Solid1Tools">\n<Properties Count="5">',
        '<Object name="Solid1Tools">\n<Properties Count="6">\n' +
          '<Property name="Behavior" type="App::PropertyEnumeration"><Integer value="2"/></Property>',
      ),
  );
  assert.throws(() => readFreeCadDocument(badMode), /intersection mode/);
  assert.throws(() => freeCadXml(Buffer.from('<!DOCTYPE Document><Document/>')));
  assert.throws(() =>
    freeCadXml(
      Buffer.from('<Document>' + '<a>'.repeat(26) + '<b/>' + '</a>'.repeat(26) + '</Document>'),
    ),
  );
  const damaged = resave(bytes, edited);
  damaged[70] ^= 1;
  assert.throws(() => freeCadMembers(damaged));
  const link = Buffer.from(bytes);
  link.writeUInt32LE(0xa0000000, link.readUInt32LE(link.length - 6) + 38);
  assert.throws(() => freeCadMembers(link));
  for (const [from, to] of [
    ['type="Part::Box"', 'type="Part::FeaturePython"'],
    ['<Link value="Solid2Stock"/>', '<Link value="Solid1Stock"/>'],
    ['<Link value="Solid2Stock"/>', '<Link value="Solid2"/>'],
    ['Q3="1"', 'Q3="0"'],
    ['file="Solid1.brp"', 'file="../other.brp"'],
    ['name="Solid2Stock" id=', 'name="Solid1Stock" id='],
  ]) {
    const changed = resave(bytes, (text) => {
      assert.ok(text.includes(from), from);
      return edited(text).replace(from, to);
    });
    await assert.rejects(importAssemblyArchive(changed), Error);
  }
});

test(
  'rotated, dressed extrusions keep their sketch types and can be dimensioned in FreeCAD',
  { skip: process.env.OPENPE_TEST_MODEL_CAD !== '1' },
  async () => {
    const { lid, foot } = start();
    const rotation = { x: 15, y: 70, z: 20 };
    const plate: ModelCadObject = {
      ...lid,
      kind: 'extrusion',
      profile: { kind: 'rectangle' },
      size: { x: 24, y: 16, z: 4 },
      edgeTreatment: {
        kind: 'fillet',
        distanceMm: 1.5,
        edges: ['side:0', 'side:1', 'side:2', 'side:3'],
      },
      position: { x: 100, y: 85, z: 10 },
      rotation,
    };
    const post: ModelCadObject = {
      ...foot,
      kind: 'extrusion',
      profile: { kind: 'circle' },
      size: { x: 8, y: 8, z: 5 },
      position: { x: 126, y: 85, z: 10 },
      rotation,
    };
    const bytes = await createAssemblyArchive(model(plate, post));
    assert.deepEqual(readFreeCadDocument(resave(bytes, edited)).model, model(plate, post));
    const changed = resave(bytes, (text) =>
      edited(text)
        .replace(
          'name="Length" type="App::PropertyLength"><Float value="24"',
          'name="Length" type="App::PropertyLength"><Float value="26"',
        )
        .replace(
          'name="Radius" type="App::PropertyLength"><Float value="4"',
          'name="Radius" type="App::PropertyLength"><Float value="6"',
        ),
    );
    const [revised, larger] = readFreeCadDocument(changed).model.objects;
    assert.equal(revised.size.x, 26);
    assert.deepEqual(revised.profile, plate.profile);
    assert.deepEqual(revised.edgeTreatment, plate.edgeTreatment);
    assert.deepEqual(revised.rotation, plate.rotation);
    assert.deepEqual(larger, { ...post, size: { x: 12, y: 12, z: 5 } });
  },
);

test(
  'the native kernel accepts recomputed solids and rejects stale or replaced shape data',
  { skip: process.env.OPENPE_TEST_MODEL_CAD !== '1' },
  async () => {
    const { lid, thicker } = start();
    const bytes = await createAssemblyArchive(model(thicker));
    const saved = resave(bytes, edited);
    assert.equal(await importAssemblyArchive(saved), xml(thicker));
    const stale = resave(bytes, (text) =>
      edited(text).replace(
        'name="Height" type="App::PropertyLength"><Float value="12"',
        'name="Height" type="App::PropertyLength"><Float value="10"',
      ),
    );
    assert.equal(readFreeCadDocument(stale).model.objects[0].size.z, lid.size.z);
    await assert.rejects(importAssemblyArchive(stale), /differs/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(importAssemblyArchive(saved, controller.signal), /abort/i);
  },
);
