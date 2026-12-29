import { readExampleProject } from '../../scripts/read-example-project';
import { nativeDesignFiles } from '../fixtures/power-examples';
import {
  exampleModelPath,
  modelReferenceKey,
  portableExampleModelSource,
  resolveExampleModelRelative,
} from '../../lib/example-model-paths';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import manifest from '../../resources/example-catalog/manifest.json';
import {
  homeExampleCatalog,
  homeExampleNativePath,
  homeExamples,
  homeReferences,
} from '../../lib/home-examples';
import assets from '../../resources/example-catalog/footprints/manifest.json';
import emcAssets from '../../resources/example-catalog/emc-flyback-assets.json';
import { projectNativeFiles } from '../../lib/project/model';
import { child, children, parseSExpr, val } from '../../lib/kicad/sexpr';
import {
  exampleFootprintDetail,
  exampleModelBytes,
  prepareExampleFootprints,
} from '../../server/example-footprints.mjs';
import { createLibraryService } from '../../server/library/service.mjs';

const root = 'resources/example-catalog/footprints';
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const exampleDirectoryEntries = (directory: string) =>
  readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.name !== '.DS_Store');
test('example roots retain the curated projects and pinned assets', async () => {
  assert.equal(existsSync('project'), false);
  assert.equal(existsSync('recent'), false);
  assert.equal(existsSync('examples/project'), false);
  const stems = manifest.examples.map((entry) => entry.file).sort();
  const rootEntries = exampleDirectoryEntries('examples');
  assert.deepEqual(
    rootEntries.map((entry) => entry.name).sort(),
    [...homeExamples.map((entry) => entry.directory), 'references'].sort(),
  );
  assert.ok(rootEntries.every((entry) => entry.isDirectory()));
  const references = exampleDirectoryEntries('examples/references');
  assert.ok(references.every((entry) => entry.isDirectory()));
  assert.deepEqual(
    references.map((entry) => 'references/' + entry.name).sort(),
    homeReferences.map((entry) => entry.directory).sort(),
  );
  // The other power boards have separate STEP inventories in their own asset checks.
  for (const entry of homeExampleCatalog.filter(
    (item) => item.bench && (item.file === 'emc-flyback' || item.id.startsWith('reference-')),
  )) {
    const directory = path.dirname(homeExampleNativePath(entry.id));
    assert.ok(existsSync(directory));
    assert.deepEqual(
      readdirSync(directory)
        .filter((file) => /\.kicad_(?:pro|sch|pcb)$/.test(file))
        .sort(),
      nativeDesignFiles(entry.file),
    );
    assert.ok(JSON.parse(readFileSync(`${directory}/${entry.file}.kicad_pro`, 'utf8')).meta);
    const board = parseSExpr(readFileSync(`${directory}/${entry.file}.kicad_pcb`, 'utf8'));
    let linkedModels = 0;
    for (const footprint of children(board, 'footprint'))
      for (const model of children(footprint, 'model')) {
        const reference = val(model);
        assert.match(reference, /^\$\{KIPRJMOD\}\/models\/[^/]+\.step$/, entry.file);
        const pinnedHash = modelReferenceKey(reference);
        assert.match(pinnedHash, /^[a-f0-9]{64}$/, reference);
        assert.equal(
          digest(readFileSync(`${directory}/${reference.slice('${KIPRJMOD}/'.length)}`)),
          pinnedHash,
          `${entry.file}: native STEP reference retains pinned bytes`,
        );
        linkedModels++;
      }
    assert.ok(linkedModels > 0, `${entry.file}: actual native board retains model assignments`);
  }
  for (const stem of stems)
    assert.equal(existsSync(`examples/references/${stem}/datasheets/parameters.json`), false);
  const sourceFolders = homeExampleCatalog.map(({ id, file }) =>
    id === 'emc-flyback-demo' || id.startsWith('reference-') ? file : id,
  );
  for (const source of sourceFolders)
    assert.ok(readdirSync(`resources/example-catalog/sources/${source}`).length > 0);
  assert.deepEqual(
    readdirSync('resources/example-catalog/sources').sort(),
    sourceFolders.sort(),
  );
  const exampleFiles = homeExampleCatalog.map((entry) => entry.file + '.kicad_pro');
  assert.ok(exampleFiles.every((file) => !file.includes('reference')));
  assert.equal(exampleFiles.length, 18);
  assert.equal(assets.footprints.length, 46);
  assert.equal(Object.keys(assets.models).length, 46);
  for (const model of Object.values(assets.models)) {
    const bytes = readFileSync(`${root}/${model.file}`);
    assert.equal(digest(bytes), model.sha256, model.file);
    assert.match(bytes.subarray(0, 100).toString(), /ISO-10303-21/);
  }
  for (const entry of manifest.examples) {
    const project = readExampleProject(entry.id);
    for (const footprint of project.pcb!.footprints) {
      const asset = assets.footprints.find((item) => item.id === footprint.libraryId);
      assert.ok(asset, footprint.libraryId);
      assert.ok(footprint.models?.length, footprint.libraryId);
      for (const model of footprint.models) {
        const relative = resolveExampleModelRelative(asset.models, model.path)!;
        assert.ok(asset.models.includes(relative));
        assert.ok(await exampleModelBytes(footprint.libraryId, relative));
      }
    }
  }
  assert.equal(await exampleModelBytes('Unknown:Part', '../secret.step'), null);
  assert.equal(await exampleFootprintDetail('../secret'), null);
});

test('flat STEP filenames retain pinned identities and disambiguate different bytes with the same basename', () => {
  const seen = new Map<string, string>();
  for (const [relative, entry] of [
    ...Object.entries(assets.models),
    ...Object.entries(emcAssets.models),
  ]) {
    const file = exampleModelPath(relative);
    assert.match(file, /^models\/[^/]+\.step$/);
    assert.equal(seen.get(file) ?? entry.sha256, entry.sha256);
    seen.set(file, entry.sha256);
    assert.equal(modelReferenceKey('${KIPRJMOD}/' + file), entry.sha256);
    for (const prefix of ['models/', 'footprints/models/'])
      assert.equal(modelReferenceKey('${KIPRJMOD}/' + prefix + relative), entry.sha256);
    assert.equal(resolveExampleModelRelative([relative], '${KIPRJMOD}/' + file), relative);
  }
  const name = 'SOIC-8_3.9x4.9mm_P1.27mm.step';
  assert.notEqual(
    exampleModelPath('Package_SO.3dshapes/' + name),
    exampleModelPath('emc-flyback-demo/' + name),
  );
  assert.equal(
    resolveExampleModelRelative(Object.keys(assets.models), '../secret.step'),
    undefined,
  );
  assert.throws(() => exampleModelPath('../secret.step'));
});

test('build-only model relocation normalizes exact pinned aliases while retaining unknown references and transforms', () => {
  const relative = 'Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step';
  const portable = exampleModelPath(relative);
  const preserved =
    '(offset (xyz 1.25 -2.5 3.75)) (scale (xyz 1 2 3)) (rotate (xyz 90 0 180)) hide';
  for (const alias of ['models/' + relative, 'footprints/models/' + relative, portable])
    assert.equal(
      portableExampleModelSource(`(model "\${KIPRJMOD}/${alias}" ${preserved})`),
      `(model "\${KIPRJMOD}/${portable}" ${preserved})`,
    );
  for (const unknown of [
    '(model "${KIPRJMOD}/footprints/personal.step" (offset (xyz 1 2 3)))',
    `(model "\${KIPRJMOD}/3D/${portable.slice('models/'.length)}")`,
  ])
    assert.equal(portableExampleModelSource(unknown), unknown);
});

test('custom WE-DD package retains its four physical terminals and loads from the fixed asset registry', async () => {
  const id = 'Inductor_SMD_Wurth:L_Wurth_WE-DD-7345straight';
  const detail = await exampleFootprintDetail(id);
  assert.ok(detail);
  assert.deepEqual(detail.pads.sort(), ['1', '2', '3', '4']);
  assert.equal(val(child(detail.footprint, 'descr')).includes('7.3x7.3x4.5mm'), true);
  assert.ok(
    children(detail.footprint, 'pad').every(
      (pad: Parameters<typeof child>[0]) => !child(pad, 'net'),
    ),
  );
  assert.equal(detail.models.length, 1);
  assert.equal(detail.models[0].path, '${KIPRJMOD}/models/L_Wurth_WE-DD-7345straight.step');
});

test('KiCad searches official and pinned example footprints and STEP models together offline', async () => {
  const service = createLibraryService({ allowModelDownloads: false });
  try {
    const search = (query: string, library = '') =>
      service.request({ action: 'search', kind: 'footprints', query, library });
    const categories = await service.request({
      action: 'categories',
      kind: 'footprints',
      source: 'KiCad',
    });
    const pinned = [...assets.footprints, ...emcAssets.footprints];
    const namespaces = new Set(categories.categories.map(({ id }: { id: string }) => id));
    const wurth = pinned.filter(({ id }) => /wuerth|wurth/i.test(id));
    assert.equal(wurth.length, 7);
    assert.equal(
      (await search('T_EFD25_SMD.step')).entries[0]?.id,
      'EMC_Demo:Wurth_750311591_EFD25',
    );
    for (const entry of pinned.filter((entry) => 'file' in entry || wurth.includes(entry))) {
      const [library] = entry.id.split(':');
      assert.ok(namespaces.has(library), library);
      assert.equal((await search(entry.id)).entries[0]?.id, entry.id);
      assert.equal((await search(entry.id, library)).entries[0]?.id, entry.id);
    }
    const shared = 'Diode_SMD:D_SMA';
    assert.equal((await search(shared, 'Diode_SMD')).entries[0]?.id, shared);
    const snapshot = await service.request({ action: 'snapshot' });
    assert.ok(
      !snapshot.catalogs.footprints.some(({ id }: { id: string }) => id.startsWith('EMC_Demo:')),
    );
    const models = [
      ...assets.footprints.map(({ id, models }) => ({ id, paths: models })),
      ...emcAssets.footprints.map(({ id, models }) => ({
        id,
        paths: models.map(({ path }) => path),
      })),
    ];
    for (const { id, paths } of models) {
      const detail = await service.request({ action: 'detail', kind: 'footprints', id });
      for (const reference of paths) {
        const filename = reference.split('/').at(-1)!;
        const expectedHash = modelReferenceKey(reference);
        const matches = await search(filename, id.split(':')[0]);
        assert.equal(
          matches.entries.filter((entry: { id: string }) => entry.id === id).length,
          1,
          reference,
        );
        const index = detail.models.findIndex(
          ({ path }: { path: string }) => modelReferenceKey(path) === expectedHash,
        );
        assert.ok(index >= 0, `${id} should offer ${reference}.`);
        assert.equal(digest(await service.componentModelBytes(id, index)), expectedHash, reference);
      }
    }
    assert.equal((await search('MECH1')).total, 0);
  } finally {
    service.close();
  }
});

test('native example assets copy offline, remain idempotent and preserve invalid existing files', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-footprints-'));
  try {
    const project = readExampleProject('reference-lm25017-wson8-flybuck');
    const file = path.join(directory, 'project.kicad_pro');
    await prepareExampleFootprints(project, file);
    await prepareExampleFootprints(project, file);
    const native = projectNativeFiles(project, 'project.kicad_pro');
    assert.match(
      native.files.find((file) => file.name === 'fp-lib-table')!.source,
      /KIPRJMOD.*project\.pretty/,
    );
    assert.ok(native.files.some((file) => file.name.startsWith('footprints/project.pretty/')));
    await assert.rejects(readFile(path.join(directory, 'fp-lib-table')), { code: 'ENOENT' });
    const model = project.pcb!.footprints[0].models![0].path.replace('${KIPRJMOD}/', '');
    const target = path.join(directory, model);
    assert.match((await readFile(target)).subarray(0, 100).toString(), /ISO-10303-21/);
    await writeFile(target, 'keep invalid original');
    await assert.rejects(prepareExampleFootprints(project, file), /Preserved unchanged/);
    assert.equal(await readFile(target, 'utf8'), 'keep invalid original');
    const linked = path.join(directory, 'linked');
    await mkdir(linked);
    const linkedModelDirectory = model.split('/')[0];
    await symlink(
      path.join(directory, linkedModelDirectory),
      path.join(linked, linkedModelDirectory),
      'junction',
    );
    await assert.rejects(
      prepareExampleFootprints(project, path.join(linked, 'project.kicad_pro')),
      /real directory/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
