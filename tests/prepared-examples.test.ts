import powerModels from '../resources/power-models-lock.json';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  homeExampleCatalog,
  homeExampleNativePath,
  homeExamples,
  homeReferences,
} from '../lib/home-examples';
import { projectFromNativeFiles } from '../lib/project';
import { projectSchematicPages, projectSchematicSymbols } from '../lib/kicad-project';
import { pcbPinKey, schematicPCBPhysicalNets } from '../lib/pcb-sync';
import { schematicInterfaceAnchors } from '../lib/schematic-hierarchy';
import { samePoint } from '../lib/wiring';
import { discoverExamples } from '../server/example-discovery.mjs';
import {
  prepareExampleFootprints,
  verifyExampleFootprints,
} from '../server/example-footprints.mjs';
import powerAssets from '../resources/example-catalog/power-assets.json';
import footprintManifest from '../resources/example-catalog/footprints/manifest.json';
const { readNativeProject, nativeName } = createRequire(import.meta.url)(
  '../electron/native-project.cjs',
);

async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-prepared-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('all sixteen original examples retain their actual native filenames and parse as current projects', async () => {
  assert.equal(homeExampleCatalog.length, 16);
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
  await assert.rejects(readFile(`examples/${reference.file}/datasheets/parameters.json`), {
    code: 'ENOENT',
  });
});

test('packaging keeps original designs and excludes local state, results and vendor assets', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  const examples = configuration.build.extraResources.find(
    (entry: { from: string; to: string }) =>
      entry.from === 'examples' && entry.to === 'examples-native',
  );
  assert.ok(
    examples,
    'Desktop packaging includes the same examples directory used in development.',
  );
  const models = configuration.build.extraResources.find(
    (entry: { from: string; to: string }) =>
      entry.from === 'examples/emc-flyback/models' &&
      entry.to === 'examples-native/emc-flyback/models',
  );
  assert.deepEqual(models.filter, [
    'EMC_ES2D.lib',
    'EMC_flyback_control.lib',
    'EMC_IRF520N.lib',
    'EMC_SS510C.lib',
    'EMC_board.lib',
  ]);
  for (const [stem, model] of Object.entries(powerModels.projects)) {
    const library = configuration.build.extraResources.find(
      (entry: { from: string }) => entry.from === 'examples/' + stem + '/models',
    );
    assert.equal(library.to, 'examples-native/' + stem + '/models');
    assert.deepEqual(library.filter, [model.file.slice('models/'.length)]);
  }
  const includes = (filter: string[], file: string) =>
    filter
      .filter((pattern: string) => !pattern.startsWith('!'))
      .some((pattern: string) => path.matchesGlob(file, pattern)) &&
    !filter
      .filter((pattern: string) => pattern.startsWith('!'))
      .some((pattern: string) => path.matchesGlob(file, pattern.slice(1)));
  for (const file of [
    'lm2596-to220-5-buck/datasheets/controller.pdf',
    'lm2596-to220-5-buck/models/LM2596.lib',
    'lm2596-to220-5-buck/models/ti/hash/controller.lib',
    'lm2596-to220-5-buck/attachments/LM2596-5.lib',
  ])
    assert.equal(includes(examples.filter, file), false, file);
  assert.equal(includes(examples.filter, 'emc-flyback/datasheets/controller.pdf'), false);
  assert.equal(includes(examples.filter, 'emc-flyback/models/ti/hash/controller.lib'), false);
  for (const { directory, file } of homeExamples)
    for (const name of ['LICENSE.txt', 'NOTICE.txt', file + '.FCStd', file + '.kicad_pro']) {
      const relative = directory + '/' + name;
      assert.ok(includes(examples.filter, relative), relative);
    }
  for (const file of [
    'emc-flyback/emc-flyback.kicad_pro',
    'emc-flyback/emc-flyback.FCStd',
    'emc-flyback/emc-flyback.kicad_sch',
    'emc-flyback/emc-flyback.kicad_pcb',
    'emc-flyback/emc-flyback.kicad_dru',
    'emc-flyback/footprints/EMC_Demo.pretty/device.kicad_mod',
    'emc-flyback/models/device.step',
    'pfc-boost-stm32/pfc-boost-stm32.kicad_pro',
    'pfc-boost-stm32/models/Inductor_NEE-30-15-15.step',
    'pfc-boost-stm32/NOTICE.txt',
    'battery-balancer/LICENSES/CERN-OHL-P-2.0.txt',
    'battery-balancer/LICENSES/KICAD-LIBRARY-EXCEPTION.txt',
    'battery-balancer/UPSTREAM-NOTICE.md',
    'llc-converter/UPSTREAM-BUILD-NOTES.md',
    'llc-converter/models/ETD39 Transformer v9-3.step',
    'llc-converter/sources/LLC_MicroFit_3.geo',
    'usb-c-buck-boost/GPL-3.0-only.txt',
  ]) {
    assert.ok(includes(examples.filter, file), file);
  }
  for (const file of [
    'schematic-spice/circuit.raw',
    'spice-simulation/circuit.raw',
    'layout-thermal/circuit.vtu',
    'power-simulation/circuit.manifest.json',
    'schematic-spice/circuit.example-model-0.lib',
    'schematic-spice/other-results/circuit.cir',
    '.git/config',
    '.history/.git/config',
    '.cache/previous.kicad_sch',
    'history.git/config',
    'circuit.kicad_prl',
    'driver/_autosave-gate.kicad_sch',
    '_autosave-circuit.kicad_pcb',
    'circuit.20261218-075424.FCBak',
    'mechanical/cover.fcbak',
    '~circuit.kicad_pro.lck',
    'driver/~gate.kicad_sch.lck',
    '~circuit.kicad_pcb.LCK',
  ]) {
    assert.equal(includes(examples.filter, `emc-flyback/${file}`), false, file);
    assert.equal(includes(examples.filter, `lm2596-to220-5-buck/${file}`), false, file);
  }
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

test('packaging keeps pinned manufacturer models and notices beside their shared catalog sources', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  const bundled = configuration.build.files as string[];
  assert.ok(bundled.includes('resources/example-catalog/power-assets.json'));
  for (const { file } of Object.values(powerAssets.models)) {
    const source = 'resources/example-catalog/' + file;
    assert.ok(
      bundled.some((pattern) => path.matchesGlob(source, pattern)),
      source,
    );
  }
  const footprintResources = 'resources/example-catalog/footprints/**/*';
  assert.ok(configuration.build.files.includes(footprintResources));
  const manufacturerRoot = 'resources/example-catalog/footprints/emc-flyback';
  const supplements: { models: Record<string, { file: string }>; licenses: { file: string }[] } =
    JSON.parse(await readFile(`${manufacturerRoot}/manifest.json`, 'utf8'));
  assert.ok(Object.keys(supplements.models).length > 0);
  assert.ok(supplements.licenses.length > 0);
  for (const file of [
    'manifest.json',
    ...Object.values(supplements.models).map((model) => model.file),
    ...supplements.licenses.map((notice) => notice.file),
  ])
    assert.ok(path.matchesGlob(path.posix.join(manufacturerRoot, file), footprintResources), file);
  assert.ok(
    configuration.build.files.includes(
      'resources/example-catalog/sources/emc-flyback/design/EMC_Demo.pretty/**/*',
    ),
  );
});

test('packaging includes KiCad symbols, footprints and only the three starter STEP files', async () => {
  const configuration = JSON.parse(await readFile('package.json', 'utf8'));
  const { filter } = configuration.build.extraResources.find(
    (entry: { from: string }) => entry.from === 'resources/kicad/10.0.0',
  );
  const includes = (file: string) =>
    filter.some((pattern: string) => !pattern.startsWith('!') && path.matchesGlob(file, pattern));
  for (const file of [
    'library-index.json',
    'symbols/Device.kicad_sym',
    'footprints/Resistor_SMD.pretty/R_0805_2012Metric.kicad_mod',
    'models/LICENSE.md',
    'models/Resistor_SMD.3dshapes/R_0805_2012Metric.step',
    'models/Capacitor_SMD.3dshapes/C_0805_2012Metric.step',
    'models/Package_TO_SOT_SMD.3dshapes/SOT-23.step',
  ])
    assert.ok(includes(file), file);
  assert.equal(includes('models/Package_SO.3dshapes/SOIC-8.step'), false);
  assert.equal(includes('models/openpe-source.json'), false);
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
