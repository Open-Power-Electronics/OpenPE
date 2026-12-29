import { createHomeExample } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { ProjectCore } from '../../core/project-core';
import type { RuleCheckResult } from '../../lib/design-rule-checks';
import {
  projectComponentTags,
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  projectSchematicSymbols,
  type KiCadProjectFiles,
} from '../../lib/kicad/project';
import { child, children, parseSExpr, val } from '../../lib/kicad/sexpr';
import { pcbPinKey, schematicPCBPhysicalNets } from '../../lib/pcb/sync';
import manifest from '../../resources/example-catalog/sources/pfc-boost-stm32/manifest.json';
import { createComponentModelStore } from '../../server/assembly/component-models.mjs';
import { discoverExamples } from '../../server/example-discovery.mjs';
import { createStepParserPool } from '../../server/library/service.mjs';
import { prepareExampleFootprints } from '../../server/example-footprints.mjs';
import { moduleHash } from '../../scripts/examples/pfc-boost-stm32/models';
import { fitPfcParts, pfcModels } from '../../scripts/examples/pfc-boost-stm32/layout';
import { prepareBoardRoutes } from '../../scripts/examples/shared/board-routes';
import { scopeNets } from '../../scripts/examples/power/overviews';
import pfcAssets from '../../resources/example-catalog/pfc-boost-stm32-assets.json';
import { moduleName } from '../../scripts/pfc-module-step';
import { schematicSheetBlocks } from '../../lib/schematic/hierarchy';
import { modelCadFromProject } from '../../lib/assembly/cad/geometry';
import { createEnclosureStep } from '../../server/assembly/enclosure-step.mjs';
import { pfcEnclosure } from '../../scripts/examples/pfc-boost-stm32/model-cad';
import { ref } from '../../scripts/examples/shared/kicad';
import { nativeIdentity } from '../../lib/kicad/project-identity';

const { readNativeProject, nativeName } = createRequire(import.meta.url)(
  '../../electron/native-project.cjs',
);
const id = 'pfc-boost-stm32';
const stem = 'boost-pfc';
const source = path.resolve('resources/example-catalog/sources', id);
const folder = path.resolve('examples', stem);
const entry = stem + '.kicad_pro';
const projectFile = path.join(folder, entry);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const portableName = (file: string) => {
  const name = path.basename(file);
  return name === 'SOT-23.step' ? 'SOT-23-dd5d1711.step' : name;
};
const open = async (): Promise<KiCadProjectFiles> => readNativeProject(projectFile);

test('PFC native project discovery, links, Core checks and lossless import', async () => {
  const { projects } = await discoverExamples(path.dirname(folder), nativeName);
  assert.deepEqual(
    projects
      .filter((p: { directory: string }) => p.directory === stem)
      .map((p: { filename: string }) => p.filename),
    [entry],
  );
  const native = await open();
  const p = projectFromNativeFiles(native);
  const parts = projectSchematicSymbols(p).parts;
  const board = p.pcb!;
  const pages = projectSchematicPages(p);
  assert.equal(pages.length, 1);
  assert.deepEqual(schematicSheetBlocks(p.schematic), []);
  const drawing = p.schematic.original!;
  const labels = children(drawing, 'text').map((t) => val(t));
  for (const name of [
    '1. AC INPUT AND BIAS',
    '2. INPUT RECTIFIER',
    '3. BOOST POWER',
    '4. SENSING AND DRIVE',
    '5. CONTROLLER',
    '6. PERIPHERALS',
    'SIMULATION TESTBENCH (virtual)',
  ])
    assert.ok(labels.includes(name), name);
  const frames = children(drawing, 'rectangle');
  assert.equal(frames.length, 7);
  for (const frame of frames) assert.equal(val(child(child(frame, 'stroke')!, 'type')), 'dash');
  assert.equal(children(drawing, 'polyline').length, 0);
  assert.equal(children(drawing, 'hierarchical_label').length, 0);
  assert.equal(board.footprints.length, 89);
  assert.equal(new Set(board.footprints.map((fp) => fp.symbolId)).size, 89);
  for (const fp of board.footprints)
    assert.ok(
      parts.some((s) => s.id === fp.symbolId),
      fp.libraryId,
    );
  assert.equal(
    parts.some((s) => s.ref === 'J15'),
    false,
  );
  assert.equal(projectComponentTags(native).length, 3);
  const nets = schematicPCBPhysicalNets(projectSchematicSymbols(p), projectSchematicPages(p));
  const padGroups = new Map<string, Set<string>>();
  for (const fp of board.footprints) {
    const ref = parts.find((part) => part.id === fp.symbolId)!.ref;
    for (const pad of fp.pads) {
      if (!pad.netId || !pad.number) continue;
      const pins = padGroups.get(pad.netId) ?? new Set<string>();
      pins.add(pcbPinKey(ref, pad.number));
      padGroups.set(pad.netId, pins);
    }
  }
  const groups = [...padGroups.values()].filter((pins) => pins.size > 1);
  assert.equal(groups.length, 57);
  assert.deepEqual(
    groups.map((pins) => [...pins].sort().join(',')).sort(),
    nets.map((n) => [...n.pins].sort().join(',')).sort(),
  );
  const core = new ProjectCore(p);
  for (const report of [
    await core.query('schematic.erc', { schematicId: p.schematic.id }),
    await core.query('layout.drc', { boardId: board.id }),
  ] as RuleCheckResult[]) {
    assert.equal(report.complete, true);
    assert.deepEqual(report.issues, []);
  }
  const texts = (bundle: KiCadProjectFiles) =>
    Object.fromEntries(bundle.files.map((f) => [f.name, f.source]));
  assert.deepEqual(texts(projectNativeFiles(p)), texts(native));
  const copy = projectNativeFiles(p, 'Renamed.kicad_pro');
  const reopened = projectFromNativeFiles(copy);
  assert.deepEqual(projectComponentTags(copy), projectComponentTags(native));
  assert.equal(projectSchematicPages(reopened).length, 1);
  assert.ok(texts(copy)['Renamed.FCStd']);
  assert.deepEqual(modelCadFromProject(reopened), modelCadFromProject(p));
  assert.ok(texts(copy)['symbols/Renamed.kicad_sym']);
  for (const name of pfcModels)
    assert.ok(texts(copy)['footprints/Renamed.pretty/' + name + '.kicad_mod'], name);
  assert.deepEqual(
    reopened.pcb!.footprints.map((f) => f.models),
    board.footprints.map((f) => f.models),
  );
});

test('PFC retains the specified lead reroutes, stitching via, zone outlines, geometry, rules, DNP and notices', async () => {
  for (const [name, hash] of Object.entries(manifest.files))
    assert.equal(digest(await readFile(path.join(source, name))), hash, name);
  const original = async (ext: string) =>
    readFile(path.join(source, 'hardware', 'power-supply.kicad_' + ext), 'utf8');
  const converted = async (ext: string) =>
    readFile(path.join(folder, stem + '.kicad_' + ext), 'utf8');
  const before = JSON.parse(await original('pro')),
    after = JSON.parse(await converted('pro'));
  for (const key of ['board', 'net_settings', 'erc']) assert.deepEqual(after[key], before[key]);
  const raw = parseSExpr(await original('pcb')),
    pcb = parseSExpr(await converted('pcb'));
  const viaCount = children(raw, 'via').length;
  fitPfcParts(raw, new Map());
  prepareBoardRoutes(raw, stem);
  scopeNets(stem, raw, {});
  assert.equal(children(pcb, 'via').length, viaCount + 1);
  assert.equal(children(pcb, 'segment').length, 577);
  const outlines = (tree: typeof raw) =>
    children(tree, 'zone').map((zone) =>
      zone.filter((item) => !Array.isArray(item) || item[0] !== 'filled_polygon'),
    );
  assert.deepEqual(outlines(pcb), outlines(raw));
  assert.ok(children(pcb, 'zone').some((zone) => children(zone, 'filled_polygon').length));
  const root = parseSExpr(await converted('sch'));
  for (const key of ['setup', 'segment', 'via', 'arc', 'gr_arc', 'gr_line', 'layers'])
    assert.deepEqual(children(pcb, key), children(raw, key), key);
  const packages = children(raw, 'footprint');
  assert.equal(packages.length, 89);
  assert.equal(packages.filter((fp) => child(fp, 'attr')?.includes('dnp')).length, 8);
  for (const [i, fp] of children(pcb, 'footprint').entries()) {
    const src = packages[i];
    const pathBefore = val(child(src, 'path')).split('/');
    const pathAfter = val(child(fp, 'path')).split('/');
    assert.equal(pathAfter.length, 2);
    assert.equal(val(child(fp, 'sheetname')), '/');
    assert.equal(val(child(fp, 'sheetfile')), stem + '.kicad_sch');
    assert.equal(pathAfter.at(-1), pathBefore.at(-1));
    assert.ok(
      children(root, 'symbol').some((symbol) => val(child(symbol, 'uuid')) === pathAfter[1]),
    );
    const attr = child(src, 'attr');
    assert.deepEqual(child(fp, 'attr'), ref(src) === 'U7' ? [...attr!, 'dnp'] : attr);
    for (const key of ['uuid', 'at', 'layer']) assert.deepEqual(child(fp, key), child(src, key));
    assert.deepEqual(child(fp, 'model')!.slice(2), child(src, 'model')!.slice(2));
    assert.equal(path.basename(val(child(fp, 'model'))), portableName(val(child(src, 'model'))));
    const pads = children(src, 'pad');
    assert.equal(children(fp, 'pad').length, pads.length);
    for (const [j, pad] of children(fp, 'pad').entries()) {
      const geometry = (p: typeof pad) =>
        p.filter((n) => !Array.isArray(n) || !['net', 'pintype'].includes(String(n[0])));
      assert.deepEqual(geometry(pad), geometry(pads[j]));
      if (!val(child(pad, 'net')).startsWith('unconnected-')) assert.deepEqual(pad, pads[j]);
    }
  }
  assert.deepEqual(
    await readFile(path.join(folder, 'LICENSES', 'UPSTREAM-LICENSE.txt')),
    await readFile(path.join(source, 'LICENSE')),
  );
  for (const file of ['CERN-OHL-S-2.0.txt', 'GPL-3.0-only.txt', 'NOTICE.txt'])
    assert.deepEqual(
      await readFile(path.join(folder, 'LICENSES', file)),
      await readFile(path.join('public/licenses', id, file)),
    );
});

test('PFC resolves and tessellates every referenced STEP offline', async (t) => {
  const project = projectFromNativeFiles(await open());
  await prepareExampleFootprints(project, projectFile);
  const board = project.pcb!;
  const pool = createStepParserPool({ timeoutMs: 120000 });
  t.after(() => pool.close());
  const store = createComponentModelStore(folder, (bytes: Buffer) => pool.run(bytes));
  const pins = new Map(
    [
      ...Object.entries(manifest.models),
      ...Object.entries(manifest.files).filter(([f]) => f.endsWith('.step')),
    ].map(([file, hash]) => [portableName(file), hash]),
  );
  const copy = await mkdtemp(path.join(tmpdir(), 'openpe-pfc-models-'));
  t.after(() => rm(copy, { recursive: true, force: true }));
  const destination = path.join(copy, 'Personal.kicad_pro');
  await prepareExampleFootprints(project, destination);
  await store.prepare(project, destination, projectFile);
  pins.set(moduleName, moduleHash);
  for (const name of pfcModels) {
    const key = (name + '.step') as keyof typeof pfcAssets.models;
    pins.set(key, pfcAssets.models[key].sha256);
  }
  const paths = new Set<string>();
  for (const fp of board.footprints) {
    const ref = projectSchematicSymbols(project).parts.find((p) => p.id === fp.symbolId)!.ref;
    assert.equal(fp.models?.length, ref === 'J5' ? 2 : 1, ref);
    if (ref === 'J5') {
      const model = fp.models![1];
      assert.equal(path.basename(model.path), moduleName);
      assert.deepEqual(model.offset, { x: 7.62, y: 0, z: 7.4 });
    }
    for (const model of fp.models!) paths.add(model.path);
  }
  assert.equal(paths.size, 27);
  for (const reference of paths) {
    const name = path.basename(reference);
    assert.equal(reference, '${KIPRJMOD}/models/' + name);
    const bytes = await store.read(reference, projectFile);
    assert.equal(digest(bytes), pins.get(name), name);
    assert.deepEqual(await store.read(reference, destination), bytes, name);
    const { meshes } = await pool.run(bytes);
    assert.ok(meshes.length > 0, name);
  }
});

test('native enclosure and browser copies retain independent nested identities and editable geometry', async () => {
  const p = projectFromNativeFiles(await open());
  const model = modelCadFromProject(p)!;
  assert.equal(model.objects.length, 32);
  assert.deepEqual(
    model,
    pfcEnclosure(p, (name) => nativeIdentity(id + ':' + name)),
  );
  const copy = createHomeExample(id);
  const before = new Set(projectSchematicSymbols(p).parts.map((item) => item.id));
  const parts = projectSchematicSymbols(copy).parts;
  assert.ok(parts.every((item) => !before.has(item.id)));
  assert.ok(copy.pcb!.footprints.every((fp) => parts.some((item) => fp.symbolId === item.id)));
  assert.equal(modelCadFromProject(copy)?.objects.length, 32);
  const step = await createEnclosureStep(p);
  assert.equal(step.toString('ascii').match(/MANIFOLD_SOLID_BREP\(/g)?.length, 32);
});
