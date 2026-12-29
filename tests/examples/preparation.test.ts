import powerModels from '../../resources/power-models-lock.json';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  homeExampleCatalog,
  homeExampleNativePath,
  homeExamples,
  homeReferences,
} from '../../lib/home-examples';
import { projectFromNativeFiles } from '../../lib/project/model';
import { projectSchematicPages, projectSchematicSymbols } from '../../lib/kicad/project';
import { pcbPinKey, schematicPCBPhysicalNets } from '../../lib/pcb/sync';
import { schematicInterfaceAnchors } from '../../lib/schematic/hierarchy';
import { samePoint } from '../../lib/schematic/wiring';
import { discoverExamples } from '../../server/example-discovery.mjs';
import { catalogSteps, packagedStepFiles } from '../../scripts/pack-libraries.mjs';
import previewLock from '../../server/step-preview-lock.json';
import { checkPackagedExamples } from '../../scripts/check-packaged-modules.mjs';
import { checkInstalledExamples, packExamples } from '../../scripts/pack-examples.mjs';
import { sha256 } from '../../scripts/standard-examples.mjs';
import { powerGuides, hardwareLicense } from '../../scripts/examples/power/project-guides';
import { variantSymbols } from '../../scripts/examples/shared/local-libraries';
import {
  prepareExampleFootprints,
  verifyExampleFootprints,
} from '../../server/example-footprints.mjs';
import powerAssets from '../../resources/example-catalog/power-assets.json';
import footprintManifest from '../../resources/example-catalog/footprints/manifest.json';
const { readNativeProject, nativeName } = createRequire(import.meta.url)(
  '../../electron/native-project.cjs',
);

function includes(filter: string[], file: string) {
  return filter.reduce((included, pattern) => {
    const exclude = pattern.startsWith('!');
    return path.matchesGlob(file, exclude ? pattern.slice(1) : pattern) ? !exclude : included;
  }, false);
}

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-prepared-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('all eighteen original examples retain their actual native filenames and parse as current projects', async () => {
  assert.equal(homeExampleCatalog.length, 18);
  for (const entry of homeExampleCatalog) {
    const native = await readNativeProject(path.resolve(homeExampleNativePath(entry.id)));
    assert.equal(native.entry, `${entry.file}.kicad_pro`);
    const project = projectFromNativeFiles(native);
    assert.equal(project.nativeFiles!.entry, native.entry);
    assert.ok(
      native.files.some((file: { name: string }) => file.name === `${entry.file}.kicad_sch`),
    );
    assert.ok(
      native.files.some((file: { name: string }) => file.name === `${entry.file}.kicad_pcb`),
    );
    assert.ok(
      native.files.every(
        (file: { name: string }) => !file.name.endsWith('.scad') && !file.name.endsWith('.pdf'),
      ),
    );
  }
  await assert.rejects(readFile('examples/emc-flyback/emc-flyback.scad'), {
    code: 'ENOENT',
  });
  const [reference] = homeReferences;
  await assert.rejects(readFile(`examples/${reference.directory}/datasheets/parameters.json`), {
    code: 'ENOENT',
  });
});

test('packaging admits only reviewed originals and the pinned model sidecars', async (t) => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(configuration.build.afterPack, 'build/after-pack.cjs');
  for (const target of [
    configuration.build,
    configuration.build.win,
    configuration.build.mac,
    configuration.build.linux,
  ]) {
    for (const entry of target.extraResources) {
      assert.doesNotMatch(entry.from, /^examples(?:[/\\]|$)/);
      assert.doesNotMatch(entry.to, /^examples-native(?:[/\\]|$)/);
    }
  }
  const root = await temporary(t);
  const output = path.join(root, 'examples-native');
  assert.equal(await packExamples(root), 784);
  checkPackagedExamples(output);
  const discovered = await discoverExamples(output, nativeName);
  assert.deepEqual(discovered.warnings, []);
  assert.deepEqual(
    discovered.projects.map(({ directory }) => directory).sort(),
    homeExampleCatalog.map(({ directory }) => directory).sort(),
  );
  for (const { id, file, directory } of homeExampleCatalog) {
    const installed = path.join(output, directory);
    const original = path.dirname(homeExampleNativePath(id));
    for (const name of [file + '.kicad_pro', file + '.kicad_sch', file + '.kicad_pcb'])
      assert.deepEqual(
        await readFile(path.join(installed, name)),
        await readFile(path.join(original, name)),
      );
  }
  for (const { directory, file } of homeExamples) {
    const installed = path.join(output, directory);
    for (const name of [
      'LICENSES/' + hardwareLicense(file),
      'LICENSES/NOTICE.txt',
      file + '.FCStd',
      'sym-lib-table',
      'fp-lib-table',
      'symbols/' + file + '.kicad_sym',
      'docs/README.md',
      'docs/manifest.json',
      'docs/SOURCING.csv',
    ])
      assert.deepEqual(
        await readFile(path.join(installed, name)),
        await readFile(path.join('examples', directory, name)),
      );
    const packages = await readdir(path.join(installed, 'footprints', file + '.pretty'));
    assert.ok(
      packages.some((name) => name.endsWith('.kicad_mod')),
      file,
    );
    const mainFiles = (await readdir(installed, { withFileTypes: true }))
      .filter((item) => item.isFile())
      .map((item) => item.name)
      .sort();
    const expected = [
      file + '.kicad_pro',
      file + '.kicad_sch',
      file + '.kicad_pcb',
      file + '.FCStd',
      'fp-lib-table',
      'sym-lib-table',
    ];
    if (['emc-flyback', 'battery-balancer', 'llc-converter'].includes(file))
      expected.push(file + '.kicad_dru');
    assert.deepEqual(mainFiles, expected.sort(), directory);
    const native = await readNativeProject(path.join(installed, file + '.kicad_pro'));
    const project = projectFromNativeFiles(native);
    for (const [name, text] of await powerGuides(project, file))
      assert.equal(
        await readFile(path.join(installed, name), 'utf8'),
        text,
        directory + '/' + name,
      );
    if (file === 'emc-flyback') continue;
    const manifest = JSON.parse(await readFile(path.join(installed, 'docs/manifest.json'), 'utf8'));
    const assets = [...Object.values(manifest.models), manifest.spice];
    assert.deepEqual(
      assets.map((asset) => asset.file).sort(),
      (await readdir(path.join(installed, 'models'))).map((name) => 'models/' + name).sort(),
    );
    for (const asset of assets) {
      assert.equal(
        sha256(await readFile(path.join(installed, asset.file))),
        asset.sha256,
        asset.file,
      );
      if (asset.source?.startsWith('sources/')) await readFile(path.join(installed, asset.source));
    }
    if (file === 'usb-c-buck-boost' || file === 'bldc-inverter') {
      const data = new Map(project.nativeFiles!.files.map(({ name, source }) => [name, source]));
      variantSymbols(file, data);
      for (const name of ['sym-lib-table', 'symbols/' + file + '.kicad_sym'])
        assert.equal(data.get(name), await readFile(path.join(installed, name), 'utf8'));
    }
  }
  const extra = path.join(output, 'emc-flyback', 'personal-notes.txt');
  await writeFile(extra, 'private');
  assert.throws(() => checkInstalledExamples(output), /differ from the reviewed example/);
  await rm(extra);
  await writeFile(path.join(output, 'emc-flyback', 'emc-flyback.kicad_sch'), 'local edit');
  assert.throws(() => checkInstalledExamples(output), /differ from the reviewed example/);
  assert.equal(
    configuration.build.extraResources.some(
      (entry: { from: string }) => entry.from === 'resources/examples/1',
    ),
    false,
  );
  assert.ok(configuration.build.files.includes('resources/example-catalog/manifest.json'));
  assert.ok(configuration.build.files.includes('server/**/*'));
  assert.equal(
    configuration.build.extraResources.some(
      (entry: { from: string; to: string }) =>
        entry.from === 'resources/example-catalog/simulation/models' ||
        entry.to.startsWith('simulation-examples/'),
    ),
    false,
  );
});

test('packaged libraries match the nine featured projects and reject extra or altered bytes', async (t) => {
  const directory = await temporary(t);
  assert.deepEqual(
    Object.keys(powerModels.projects).sort(),
    homeExamples.map((e) => e.file).sort(),
  );
  for (const [stem, { id, file }] of Object.entries(powerModels.projects)) {
    assert.match(id, /^openpe-[a-z]+$/);
    assert.equal(file, 'models/OpenPE_' + id.slice(7).toUpperCase() + '.lib');
    const target = path.join(directory, stem, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, await readFile(path.join('examples', stem, file)));
  }
  checkPackagedExamples(directory);
  for (const [file, error] of [
    ['other.LIB', /Unexpected packaged reference asset/],
    ['references/lm2596-to220-5-buck/models/LM2596-5.lib', /Unexpected packaged reference asset/],
    ['battery-balancer/OpenPE_BMS.lib', /Unexpected packaged reference asset/],
    ['emc-flyback/datasheets/controller.pdf', /Unexpected packaged reference asset/],
    ['emc-flyback/~emc-flyback.kicad_pro.lck', /local editor file/],
  ] as const) {
    const extra = path.join(directory, file);
    await mkdir(path.dirname(extra), { recursive: true });
    await writeFile(extra, 'unapproved');
    assert.throws(() => checkPackagedExamples(directory), error);
    await rm(extra);
  }
  const library = path.join(directory, 'emc-flyback/models/OpenPE_EMC.lib');
  await writeFile(library, 'altered');
  assert.throws(() => checkPackagedExamples(directory), /does not match its lock/);
  await rm(library);
  assert.throws(() => checkPackagedExamples(directory), /Missing bundled models/);
});

test('discovery lists a wired nested schematic fixture as one project', async () => {
  const fixtures = path.resolve('tests/fixtures');
  const { projects } = await discoverExamples(fixtures, nativeName);
  const matches = projects.filter(({ directory }) => directory === 'schematic-hierarchy');
  assert.deepEqual(
    matches.map(({ filename }) => filename),
    ['hierarchy.kicad_pro'],
  );
  const files = await readNativeProject(
    path.join(fixtures, matches[0].directory, matches[0].filename),
  );
  const project = projectFromNativeFiles(files);
  const pages = projectSchematicPages(project);
  assert.deepEqual(
    pages.map(({ name }) => name),
    ['Hierarchy', 'Input Filter', 'Load Stage', 'Sense Divider'],
  );
  assert.equal(pages[3].parentId, pages[2].circuit.id);
  const nets = schematicPCBPhysicalNets(projectSchematicSymbols(project), pages);
  const bus = nets.find(({ pins }) => pins.includes(pcbPinKey('R1', '2')));
  assert.deepEqual(bus?.pins, [
    pcbPinKey('C1', '1'),
    pcbPinKey('R1', '2'),
    pcbPinKey('R2', '1'),
    pcbPinKey('R3', '1'),
  ]);
  assert.equal(nets.find(({ pins }) => pins.includes(pcbPinKey('R4', '1')))?.name, 'VSENSE');
  for (const { circuit } of pages) {
    for (const anchor of schematicInterfaceAnchors(circuit)) {
      assert.ok(
        circuit.wires.some(({ a, b }) => samePoint(anchor, a) || samePoint(anchor, b)),
        `${circuit.title} has an unwired ${anchor.name} interface.`,
      );
    }
  }
});

test('packaging selects only pinned STEP sources and display meshes with the catalog notices', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  const bundled = configuration.build.files as string[];
  assert.ok(includes(bundled, 'resources/example-catalog/power-assets.json'));
  assert.ok(includes(bundled, 'resources/example-catalog/converter-assets.json'));
  const pins = catalogSteps();
  const hashes = new Set(pins.map((entry) => entry.sha256));
  const [steps, previews] = await packagedStepFiles();
  assert.equal(steps.from, 'resources/catalog-steps');
  assert.equal(steps.to, steps.from);
  assert.equal(steps.filter.length, hashes.size);
  const retired = '0'.repeat(64) + '.br';
  assert.equal(includes(bundled, steps.from + '/' + retired), false);
  assert.equal(includes(steps.filter, retired), false);
  assert.equal(previews.from, 'resources/assembly-previews');
  assert.equal(previews.to, previews.from);
  const expected = new Set(Object.values(previewLock.assets).map(({ sha256 }) => sha256 + '.br'));
  assert.deepEqual([...previews.filter].sort(), [...expected].sort());
  assert.equal(includes(bundled, previews.from + '/' + retired), false);
  assert.equal(includes(previews.filter, retired), false);
  for (const { sha256 } of Object.values(powerAssets.models)) assert.ok(hashes.has(sha256));
  for (const { file, sha256 } of pins) {
    assert.ok(includes(steps.filter, sha256 + '.br'), file);
    assert.equal(includes(bundled, 'resources/example-catalog/' + file), false, file);
  }
  const manufacturerRoot = 'resources/example-catalog/footprints/emc-flyback';
  const supplements: { models: Record<string, { sha256: string }>; licenses: { file: string }[] } =
    JSON.parse(await readFile(`${manufacturerRoot}/manifest.json`, 'utf8'));
  assert.ok(Object.keys(supplements.models).length > 0);
  assert.ok(supplements.licenses.length > 0);
  for (const { sha256 } of Object.values(supplements.models)) assert.ok(hashes.has(sha256));
  for (const file of ['manifest.json', ...supplements.licenses.map((notice) => notice.file)])
    assert.ok(includes(bundled, path.posix.join(manufacturerRoot, file)), file);
  assert.ok(
    configuration.build.files.includes(
      'resources/example-catalog/sources/emc-flyback/design/EMC_Demo.pretty/**/*',
    ),
  );
});

test('packaging includes one KiCad library pack, attribution and only the three starter STEP files', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(configuration.build.beforePack, './scripts/pack-libraries.mjs');
  const { filter } = configuration.build.extraResources.find(
    (entry: { from: string }) => entry.from === 'resources/kicad/10.0.0',
  );
  for (const file of [
    'library-index.jsonl.br',
    'library-blocks.bin',
    'symbols/LICENSE.md',
    'symbols/openpe-source.json',
    'footprints/LICENSE.md',
    'footprints/openpe-source.json',
    'models/LICENSE.md',
    'models/Resistor_SMD.3dshapes/R_0805_2012Metric.step',
    'models/Capacitor_SMD.3dshapes/C_0805_2012Metric.step',
    'models/Package_TO_SOT_SMD.3dshapes/SOT-23.step',
  ])
    assert.ok(includes(filter, file), file);
  for (const file of [
    'library-index.json',
    'symbols/Device.kicad_sym',
    'symbols/Device.kicad_symdir/R.kicad_sym',
    'footprints/Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod',
    'models/Package_SO.3dshapes/SOIC-8.step',
    'models/openpe-source.json',
  ])
    assert.equal(includes(filter, file), false, file);
});

test('Pulsim packaging pairs the host binary with its application lock, notices and Eigen sources', async () => {
  const { build } = JSON.parse(await readFile('package.json', 'utf8'));
  const files = (entries: { from: string; to: string; filter: string[] }[]) =>
    entries.find((entry) => entry.from === 'resources/pulsim/3.1.0' && entry.to === 'pulsim/3.1.0')
      ?.filter;
  assert.deepEqual(files(build.win.extraResources), ['openpe-pulsim.exe']);
  for (const target of [build.mac, build.linux])
    assert.deepEqual(files(target.extraResources), ['openpe-pulsim']);
  assert.deepEqual(files(build.extraResources), ['NOTICE.txt']);
  assert.ok(
    build.files.some((pattern: string) =>
      path.matchesGlob('plugins/power-simulation/host/pulsim-build.json', pattern),
    ),
  );
  assert.ok(
    build.extraResources.some(
      (entry: { to: string; filter?: string[] }) =>
        entry.to === 'third-party-source' && entry.filter?.includes('eigen-3.4.0.tar.gz'),
    ),
  );
});

test('ngspice packaging matches each platform lock and keeps Windows files on win', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  const lock = JSON.parse(await readFile('resources/ngspice-lock.json', 'utf8'));
  const ngspiceFilter = (entries: { from: string; to: string; filter: string[] }[]) =>
    entries.find((entry) => entry.from === 'resources/ngspice/47' && entry.to === 'ngspice/47')!
      .filter;
  assert.deepEqual(
    ngspiceFilter(configuration.build.win.extraResources),
    Object.keys(lock.platforms['win32-x64'].files),
  );
  assert.deepEqual(
    ngspiceFilter(configuration.build.mac.extraResources),
    Object.keys(lock.platforms['darwin-arm64'].files),
  );
  assert.deepEqual(
    ngspiceFilter(configuration.build.linux.extraResources),
    Object.keys(lock.platforms['linux-x64'].files),
  );
  assert.deepEqual(ngspiceFilter(configuration.build.extraResources), [
    'manifest.json',
    'SOURCE-NOTICE.txt',
  ]);
  assert.equal(
    configuration.build.extraResources.some((entry: { filter?: string[] }) =>
      entry.filter?.includes('Spice64/bin/ngspice_con.exe'),
    ),
    false,
  );
});

test('only an exact local package prepares the unplaced cell connector on a fresh checkout', async (t) => {
  const native = await readNativeProject(path.resolve(homeExampleNativePath('battery-balancer')));
  const project = projectFromNativeFiles(native);
  const name = 'JST_XH_B20B-XH-A_1x20_P2.50mm_Vertical';
  const model = `${name}.step` as const;
  const library = project.nativeFiles!.files.find((item) =>
    item.name.endsWith('/' + name + '.kicad_mod'),
  )!;
  assert.ok(library.source.includes(model));
  assert.ok(!project.pcb!.footprints.some((fp) => fp.libraryId === 'OpenPE_Balancer:' + name));
  const clean = await temporary(t);
  await prepareExampleFootprints(project, path.join(clean, native.entry));
  const pinned = powerAssets.models[model];
  assert.deepEqual(
    await readFile(path.join(clean, 'models', model)),
    await readFile(path.join('resources/example-catalog', pinned.file)),
  );
  const edited = structuredClone(project);
  edited.nativeFiles!.files.find((item) => item.name === library.name)!.source += '\n';
  const changed = await temporary(t);
  await prepareExampleFootprints(edited, path.join(changed, native.entry));
  await assert.rejects(readFile(path.join(changed, 'models', model)), { code: 'ENOENT' });
});

test('build verification requires every pinned footprint/model asset and matching hashes', async (t) => {
  assert.equal(await verifyExampleFootprints(), 50);
  const directory = await temporary(t);
  await assert.rejects(verifyExampleFootprints(directory), /ENOENT/);
  const first = footprintManifest.footprints.find((entry) => entry.file)!;
  const file = path.join(directory, first.file!);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, 'changed pinned package');
  await assert.rejects(verifyExampleFootprints(directory), /checksum mismatch/);
});
