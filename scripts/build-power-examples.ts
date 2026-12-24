import { routePanel } from './example-routing';
import { nodes } from './power-drawings';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ProjectCore } from '../core/project-core';
import type { RuleCheckResult } from '../lib/design-rule-checks';
import { homeExampleCatalog } from '../lib/home-examples';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  setProjectComponentTags,
  type KiCadProjectFiles,
} from '../lib/kicad-project';
import { nativeIdentity } from '../lib/kicad-project-identity';
import { withModelCad } from '../lib/model-cad';
import {
  alignBalanceOptions,
  spaceCellFuses,
  spaceSupplyInputs,
  spaceThermistorInputs,
} from './battery-balancer-sheets';
import { powerEnclosure } from './power-enclosures';
import { assignLLCDriver, fitLLCProtection, llcPinPartitions } from './llc-converter-driver';
import { publishPowerGuides } from './power-project-guides';
import { preparePowerDesign } from './power-overviews';
import { prepareLLCBoard } from './llc-converter-layout';
import { llcPackages } from './llc-converter-packages';
import { llc, llcSymbolLibrary, prepareLLCSheets, rectifier } from './llc-converter-sheets';
import { writeExampleFile, writeHomeExampleNativeFiles } from './example-native-files';
import { publishNotices } from './power-example-notices';
import { child, children, parseSExpr, quote, val } from '../lib/sexpr';
import {
  customPackage,
  exampleKiCad,
  placePowerAnnotations,
  print,
  ref,
  uuid,
} from './example-kicad';
import { manifests, PowerModelCatalog, readPinned } from './power-example-models';
import {
  adaptLoad,
  adaptMount,
  fitDatamateContacts,
  balancerLibrary,
  balancerPackages,
  guides,
  prepareSheet,
  preserveVariants,
  projectLibrary,
  restoreLoadUnits,
  stableUpgrade,
  titleBlock,
} from './power-example-design';

const catalog = new PowerModelCatalog();
const previews: Record<string, KiCadProjectFiles> = {};
for (const manifest of manifests) {
  const { id: stem, source } = manifest;
  const { title } = homeExampleCatalog.find((e) => e.id === stem)!;
  const load = stem === 'dc-electronic-load',
    converter = stem === llc,
    bms = stem === 'battery-balancer';
  const base = path.basename(source);
  const entry = stem + '.kicad_pro',
    schematic = stem + '.kicad_sch',
    board = stem + '.kicad_pcb';
  const scratch = path.resolve('test-results', stem, 'build');
  console.log('Preparing ' + title);
  const { cli, stage, configure, partitions } = exampleKiCad(scratch);
  const pinned = await readPinned(manifest);
  const assets = new Map<string, Buffer>();
  const data = new Map<string, string>();
  const linkModels = await catalog.prepare(manifest, pinned, assets);
  const original = path.join(scratch, 'original');
  await mkdir(original, { recursive: true });
  for (const [file, bytes] of pinned) {
    const name = path.basename(file);
    if (/\.kicad_(sch|pcb|pro)$/.test(file)) await writeFile(path.join(original, name), bytes);
    if (file.endsWith('.kicad_dru')) data.set(stem + '.kicad_dru', bytes.toString());
    if (file.endsWith('.kicad_sym') && !converter) {
      assert.ok(bms);
      const symbols = parseSExpr(bytes.toString());
      balancerPackages(symbols);
      data.set('symbols/' + stem + '.kicad_sym', print(symbols));
    }
    if (file.endsWith('.kicad_mod')) {
      const pkg = parseSExpr(bytes.toString());
      if (bms) fitDatamateContacts(pkg);
      linkModels(pkg);
      data.set('footprints/' + stem + '.pretty/' + name, print(pkg));
    }
  }
  if (bms) {
    data.set('fp-lib-table', projectLibrary('fp', balancerLibrary, stem));
    data.set('sym-lib-table', projectLibrary('sym', 'custom_symbols', stem));
  }
  const read = (suffix: string) => pinned.get(source + '.kicad_' + suffix)!.toString();
  const upgrade = async (kind: 'sch' | 'pcb', name = base + '.kicad_' + kind) => {
    const text = name === rectifier ? pinned.get('kicad/' + rectifier)!.toString() : read(kind);
    if (!load && !converter) return parseSExpr(text);
    const dir = path.join(scratch, 'upgrade');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await writeFile(file, text);
    await writeFile(path.join(dir, base + '.kicad_pro'), read('pro'));
    if (converter && name !== rectifier)
      await writeFile(path.join(dir, rectifier), pinned.get('kicad/' + rectifier)!);
    cli(kind, 'upgrade', '--force', file);
    return parseSExpr(
      stableUpgrade(text, await readFile(file, 'utf8'), converter ? name : kind, stem),
    );
  };
  const root = await upgrade('sch');
  if (load) restoreLoadUnits(root, read('sch'));
  const auxiliary = converter ? await upgrade('sch', rectifier) : undefined;
  if (auxiliary) prepareLLCSheets(root, auxiliary);
  prepareSheet(root, stem, title, true);
  placePowerAnnotations(root, stem, stem);
  for (const [file, bytes] of pinned)
    if (file.endsWith('.kicad_sch') && file !== source + '.kicad_sch') {
      const sheet =
        path.basename(file) === rectifier && auxiliary ? auxiliary : parseSExpr(bytes.toString());
      prepareSheet(sheet, stem, title, false);
      if (bms && path.basename(file) === 'cells.kicad_sch') spaceCellFuses(sheet);
      if (bms && path.basename(file) === 'bq79616.kicad_sch') spaceThermistorInputs(sheet);
      if (bms && path.basename(file) === 'batterypositive_to_8V8.kicad_sch')
        spaceSupplyInputs(sheet);
      placePowerAnnotations(sheet, stem, path.basename(file, '.kicad_sch'));
      if (bms && path.basename(file) === 'balance.kicad_sch') alignBalanceOptions(sheet);
      if (!converter) data.set(path.basename(file), print(sheet));
    }
  const settings = JSON.parse(read('pro'));
  settings.meta.filename = entry;
  settings.text_variables = { ...settings.text_variables, OPENPE_PROJECT_NAME: title };
  if (bms) settings.text_variables.BOARD_TITLE = title;
  if (converter) {
    const design = settings.board.design_settings;
    design.drc_exclusions = [];
    for (const key of [
      'courtyards_overlap',
      'lib_footprint_issues',
      'lib_footprint_mismatch',
      'silk_edge_clearance',
      'silk_overlap',
      'solder_mask_bridge',
      'text_height',
      'text_thickness',
      'via_dangling',
    ])
      design.rule_severities[key] = 'warning';
    design.rule_severities.clearance = 'error';
    design.rule_severities.hole_clearance = 'error';
    settings.erc.rule_severities.lib_symbol_issues = 'warning';
    settings.erc.rule_severities.power_pin_not_driven = 'error';
    for (const key of Object.keys(settings.pcbnew.last_paths)) settings.pcbnew.last_paths[key] = '';
    settings.schematic.plot_directory = '';
    settings.schematic.bom_export_filename = stem + '.csv';
  }
  settings.schematic.top_level_sheets = [{ filename: schematic, name: stem, uuid: uuid(root) }];
  settings.sheets = [[uuid(root), stem], ...settings.sheets.slice(1)];
  data.set(entry, JSON.stringify(settings, null, 2) + '\n');
  const pcb = await upgrade('pcb');
  if (bms) balancerPackages(pcb);
  titleBlock(pcb, title);
  if (load) adaptLoad(pcb, root);
  if (converter) {
    prepareLLCBoard(pcb);
    assignLLCDriver(root, pcb);
    fitLLCProtection(root, pcb);
  }
  for (const fp of children(pcb, 'footprint')) {
    const sheet = child(fp, 'sheetfile');
    if (sheet && val(sheet) === base + '.kicad_sch') sheet[1] = quote(schematic);
    if (bms) fitDatamateContacts(fp);
    if (bms && /^H[1-4]$/.test(ref(fp))) adaptMount(fp);
    linkModels(fp);
    if (bms && ref(fp) === 'H1') customPackage(data, stem, fp);
  }
  if (auxiliary) {
    llcPackages(pcb, [root, auxiliary], data);
    llcSymbolLibrary([root, auxiliary], data);
    data.set(rectifier, print(auxiliary));
  } else if (!bms) preserveVariants(stem, root, pcb, data);
  if (load) routePanel(stem, nodes(root));
  data.set(schematic, print(root));
  catalog.include(stem, pcb, data);
  if (process.argv.includes('--prepare-models')) continue;
  const sourcing = load ? null : preparePowerDesign(stem, title, data, pcb);
  data.set(board, print(pcb));
  await configure(data, board);
  await stage(data);
  if (load || bms || converter) {
    cli(
      'pcb',
      'drc',
      '--refill-zones',
      '--save-board',
      '--format',
      'json',
      '-o',
      'refill.json',
      board,
    );
    const filled = parseSExpr(await readFile(path.join(scratch, board), 'utf8'));
    for (const zone of children(pcb, 'zone')) {
      const updated = children(filled, 'zone').find((n) => uuid(n) === uuid(zone));
      assert.ok(updated);
      for (const fill of children(zone, 'filled_polygon')) zone.splice(zone.indexOf(fill), 1);
      zone.push(...children(updated, 'filled_polygon'));
    }
    data.set(board, print(pcb));
  }
  const native = () => ({ entry, files: [...data].map(([name, source]) => ({ name, source })) });
  const project = projectFromNativeFiles(native());
  const byRef = new Map(children(pcb, 'footprint').map((fp) => [ref(fp), uuid(fp)]));
  const stable = (key: string) => nativeIdentity(stem + ':' + key);
  const tagged = setProjectComponentTags(
    project,
    guides[stem].groups.map(([name, refs], index) => ({
      id: stem + '-' + (index + 1),
      name,
      color: ['#ffac35', '#60a5fa', '#34d399'][index],
      componentIds: refs.map((r) => {
        const fp = project.pcb!.footprints.find((f) => f.id === byRef.get(r));
        assert.ok(fp?.symbolId, r);
        return fp.symbolId;
      }),
    })),
  );
  data.set(entry, tagged.nativeFiles!.files.find((f) => f.name === entry)!.source);
  await stage(data);
  const before = await partitions('original/' + base + '.kicad_sch', 'original.net');
  const after = await partitions(schematic, 'converted.net');
  assert.deepEqual(after, converter ? llcPinPartitions(before) : before);
  console.log(title, after.length, 'pin partitions verified');
  cli('sch', 'erc', '--format', 'json', '-o', 'erc.json', schematic);
  cli('pcb', 'drc', '--schematic-parity', '--format', 'json', '-o', 'drc.json', board);
  for (const name of ['erc', 'drc']) {
    const report = JSON.parse(await readFile(path.join(scratch, name + '.json'), 'utf8'));
    const issues =
      report.sheets?.flatMap((s: { violations: unknown[] }) => s.violations) ?? report.violations;
    assert.deepEqual(issues, [], title + ' ' + name);
    if (name === 'drc') {
      assert.deepEqual(report.unconnected_items, []);
      assert.deepEqual(report.schematic_parity, []);
    }
  }
  const core = new ProjectCore(tagged);
  for (const result of [
    await core.query('schematic.erc', { schematicId: tagged.schematic.id }),
    await core.query('layout.drc', { boardId: tagged.pcb!.id }),
  ] as RuleCheckResult[]) {
    await writeFile(
      path.join(scratch, 'openpe-' + result.kind + '.json'),
      JSON.stringify(result, null, 2),
    );
    const coverage =
      result.kind === 'erc'
        ? []
        : converter
          ? ['pcb.unsupported-clearance-rule']
          : bms
            ? ['pcb.unsupported-clearance-rule', ...Array<string>(8).fill('pcb.unsupported-copper')]
            : stem === 'usb-c-buck-boost'
              ? Array<string>(4).fill('pcb.keepout-footprint')
              : [];
    assert.deepEqual(
      result.issues.filter((i) => i.severity === 'error'),
      [],
    );
    assert.equal(result.truncated, false);
    assert.deepEqual(result.issues.map((i) => i.ruleId).sort(), coverage);
    assert.equal(result.complete, coverage.length === 0);
    console.log(
      'OpenPE',
      result.kind,
      result.complete ? 'complete' : 'partial',
      result.issues.length,
      'issues',
    );
  }
  const finished = withModelCad(tagged, powerEnclosure(tagged, stem, title, byRef, stable));
  assert.equal(finished.name, title);
  const nativeFiles = projectNativeFiles(finished);
  projectFromNativeFiles(nativeFiles);
  await writeHomeExampleNativeFiles(finished, stem);
  if (sourcing) await publishPowerGuides(stem, sourcing);
  await publishNotices(manifest, title, pinned, assets);
  previews[stem] = nativeFiles;
  console.log('Generated examples/' + stem);
}
if (process.argv.includes('--prepare-models')) await catalog.write();
else await writeExampleFile('lib/power-examples.json', JSON.stringify(previews) + '\n');
