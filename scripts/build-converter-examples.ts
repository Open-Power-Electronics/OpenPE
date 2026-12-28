import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { child, children, parseSExpr, quote, type SExpr, val } from '../lib/kicad/sexpr';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  setProjectComponentTags,
} from '../lib/kicad/project';
import { nativeIdentity } from '../lib/kicad/project-identity';
import { homeExamples } from '../lib/home-examples';
import { withModelCad } from '../lib/assembly/cad/geometry';
import { exampleKiCad, print, ref, uuid } from './examples/shared/kicad';
import { prepareBoardRoutes } from './examples/shared/board-routes';
import { organizeDrawing } from './examples/power/sheet-layout';
import { featuredFinish } from './examples/shared/finishes';
import { localPackages } from './examples/shared/local-libraries';
import { writeExampleFile, writeHomeExampleNativeFiles } from './examples/shared/native-files';
import { stableUpgrade } from './examples/power/design';
import { assignPowerParts } from './examples/power/sourcing';
import { bindPowerModels } from './examples/power/spice-bindings';
import { sepicSheet, sepicSettings } from './examples/converters/sepic';
import { finishSheet, groups, prepareCircuit } from './examples/converters/design';
import { linkPackages, bareSite } from './examples/converters/packages';
import { converterCase } from './examples/converters/enclosure';
import { publish } from './examples/converters/guides';
import modelLock from '../resources/power-models-lock.json';
import buck from '../resources/example-catalog/sources/lm5116-buck/manifest.json';
import acf from '../resources/example-catalog/sources/adp1074-forward/manifest.json';
import sepic from '../resources/example-catalog/sources/lt8710-sepic/manifest.json';

const models: Record<string, { file: string; sha256: string }> = {};
const packages = new Map<string, { id: string; footprint: string; models: object[] }>();
const preparing = process.argv.includes('--prepare-models');
for (const source of [buck, acf, sepic]) {
  const stem = source.id;
  if (!preparing && process.argv.length > 2 && !process.argv.slice(2).includes(stem)) continue;
  const title = homeExamples.find((t) => t.id === stem)!.title;
  const model = modelLock.projects[stem as keyof typeof modelLock.projects];
  const code = model.id.slice(7).toUpperCase();
  const base = path.basename(source.source);
  const folder = path.resolve('resources/example-catalog/sources', stem);
  const scratch = path.resolve('test-results', stem, 'build');
  const { stage, cli, partitions, configure } = exampleKiCad(scratch);
  const data = new Map<string, string>(),
    extras = new Map<string, string>();
  const entry = stem + '.kicad_pro',
    sch = stem + '.kicad_sch',
    pcb = stem + '.kicad_pcb';
  const stable = (name: string) => nativeIdentity(stem + ':' + name);
  const pinned = new Map<string, string>();
  console.log('Preparing', stem);
  await mkdir(path.join(scratch, 'upgrade'), { recursive: true });
  for (const [file, sha] of Object.entries(source.files)) {
    const bytes = await readFile(path.join(folder, file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, file);
    pinned.set(file, bytes.toString());
    await writeFile(path.join(scratch, 'upgrade', file), bytes);
  }
  async function upgrade(kind: 'sch' | 'pcb') {
    const file = base + '.kicad_' + kind,
      original = pinned.get(file)!;
    const name = 'upgrade/' + file;
    assert.equal(cli('version'), '10.0.1');
    cli(kind, 'upgrade', '--force', name);
    let text = stableUpgrade(
      original,
      await readFile(path.join(scratch, name), 'utf8'),
      file,
      stem,
    );
    if (code === 'SEPIC') {
      // Legacy timestamps repeat even within one footprint. No source groups
      // refer to these child IDs. Assign unique IDs before creating native links.
      // KiCad assigns fresh UUIDs to legacy tracks and uses them as sorting
      // keys. Canonicalize copper geometry before assigning persistent IDs.
      const board = parseSExpr(text);
      const copper = board
        .filter(Array.isArray)
        .filter((t) => ['segment', 'via', 'zone'].includes(String(t[0])));
      const sorted = copper
        .map((item) => ({ item, geometry: print(item).replace(/\(uuid "[0-9a-f-]+"\)/g, '') }))
        .sort((a, b) => (a.geometry < b.geometry ? -1 : a.geometry > b.geometry ? 1 : 0));
      let index = 0,
        order = 0;
      const tracks = new Set(copper);
      text = print(
        board.map((t) => (Array.isArray(t) && tracks.has(t) ? sorted[order++].item : t)),
      ).replace(/\(uuid "[0-9a-f-]+"\)/g, () => '(uuid "' + stable('pcb:' + index++) + '")');
    }
    return parseSExpr(text);
  }
  const b = await upgrade('pcb');
  const s =
    code === 'SEPIC'
      ? sepicSheet(pinned.get('sepic.sch')!, pinned.get('sepic-cache.lib')!, stem)
      : await upgrade('sch');
  prepareCircuit(s, b, stem, code, title);
  const assets: Record<string, { file: string; sha256: string }> = { ...source.models };
  await linkPackages(code, b, assets, models, extras, preparing);
  localPackages(stem, 'OpenPE_' + code, bareSite, b, [s], data);
  const fps = children(b, 'footprint');
  for (const fp of fps) {
    const id = val(fp);
    if (!packages.has(id))
      packages.set(id, {
        id,
        footprint: data.get('footprints/' + stem + '.pretty/' + id.split(':')[1] + '.kicad_mod')!,
        models: children(fp, 'model').map((t) => ({
          path: val(t),
          offset: child(t, 'offset'),
          scale: child(t, 'scale'),
          rotate: child(t, 'rotate'),
        })),
      });
  }
  if (preparing) continue;
  const reviewed = JSON.parse(
    await readFile('resources/example-catalog/converter-assets.json', 'utf8'),
  );
  for (const [name, model] of Object.entries(models))
    assert.deepEqual(model, reviewed.models[name], name);
  finishSheet(s, stem, code, title, data);
  const settings =
    code === 'SEPIC'
      ? sepicSettings(pinned.get('sepic.pro')!)
      : JSON.parse(pinned.get(base + '.kicad_pro')!);
  settings.meta.filename = entry;
  settings.text_variables = {
    OPENPE_PROJECT_NAME: title,
    OPENPE_ASSEMBLY_MASK_COLOR: featuredFinish(stem).mask,
  };
  settings.sheets = [[uuid(s), stem]];
  settings.schematic.top_level_sheets = [{ filename: sch, name: stem, uuid: uuid(s) }];
  settings.schematic.plot_directory = '';
  settings.schematic.bom_export_filename = stem + '.csv';
  if (settings.pcbnew?.last_paths)
    for (const key of Object.keys(settings.pcbnew.last_paths)) settings.pcbnew.last_paths[key] = '';
  prepareBoardRoutes(b, stem);
  organizeDrawing(stem, title, s);
  const pages = [{ title, drawing: s }];
  const inventory = assignPowerParts(stem, pages, b);
  bindPowerModels(stem, pages, b, settings);
  data.set(sch, print(s));
  if (code === 'SEPIC') {
    // KiCad 5 allowed two same-net return zones to overlap at priority 0.
    const returns = children(b, 'zone').filter(
      (z) => val(child(z, 'net')) === 'GND' && val(child(z, 'layer')) === 'B.Cu',
    );
    assert.equal(returns.length, 2);
    const local = returns.find(
      (z) => val(child(child(child(z, 'polygon')!, 'pts')!, 'xy')) === '152.4',
    )!;
    assert.ok(local && !child(local, 'priority'));
    local.push(['priority', '1']);
  }
  data.set(pcb, print(b));
  data.set(entry, JSON.stringify(settings, null, 2) + '\n');
  await configure(data, pcb);
  await stage(data);
  if (code === 'ACF') {
    // KiCad tessellates curved obstacles. Offset the fill tool by 5 µm
    // on the power planes, retaining the actual 8 mil design constraint.
    const work = structuredClone(b);
    for (const zone of children(work, 'zone')) {
      const gap = child(child(zone, 'connect_pads')!, 'clearance');
      if (
        val(gap) === '0.2032' &&
        (child(zone, 'layers') || val(child(zone, 'layer')) === 'In1.Cu')
      )
        gap![1] = '0.2082';
    }
    await stage(new Map([[pcb, print(work)]]));
  }
  cli('pcb', 'drc', '--refill-zones', '--save-board', '--format', 'json', '-o', 'refill.json', pcb);
  const filled = parseSExpr(await readFile(path.join(scratch, pcb), 'utf8'));
  // A teardrop and the adjacent plane must come from the same refill.
  // These generated zones lack UUIDs. Sort by geometry to remove CLI order.
  const drops = children(filled, 'zone')
    .filter((z) => child(child(z, 'attr') ?? [], 'teardrop'))
    .sort((a, b) => print(a).localeCompare(print(b), 'en'));
  for (const zone of children(b, 'zone')) {
    if (child(child(zone, 'attr') ?? [], 'teardrop')) {
      const drop = drops.shift();
      assert.ok(drop);
      b[b.indexOf(zone)] = drop;
      continue;
    }
    assert.ok(uuid(zone));
    const updated = children(filled, 'zone').find((t) => uuid(t) === uuid(zone));
    assert.ok(updated);
    for (const polygon of children(zone, 'filled_polygon')) zone.splice(zone.indexOf(polygon), 1);
    const polygons = children(updated, 'filled_polygon');
    if (children(zone, 'polygon').length && val(child(zone, 'net')))
      assert.ok(polygons.length, uuid(zone));
    zone.push(...polygons);
  }
  assert.equal(drops.length, 0);
  data.set(pcb, print(b));
  await stage(new Map([[pcb, print(b)]]));
  const nets = await partitions(sch, 'converted.net');
  // Compare electrical connectivity by physical pin, independent of KiCad net names.
  const pads = new Map<string, Set<string>>();
  for (const fp of fps)
    for (const pad of children(fp, 'pad')) {
      const net = val(child(pad, 'net'));
      if (!val(pad) || !net) continue;
      if (!pads.has(net)) pads.set(net, new Set());
      pads.get(net)!.add(ref(fp) + '.' + val(pad));
    }
  assert.deepEqual(
    nets,
    Array.from(pads.values(), (p) => [...p].sort().join(',')).sort(),
    stem + ' schematic/PCB partition mismatch',
  );
  // Rename legacy auto-nets only after proving one-to-one pin partitions.
  // Change the whole connected net, including routed segments and pours.
  const converted = parseSExpr(await readFile(path.join(scratch, 'converted.net'), 'utf8'));
  const byPin = new Map<string, string>();
  for (const net of children(child(converted, 'nets')!, 'net')) {
    for (const node of children(net, 'node'))
      byPin.set(val(child(node, 'ref')) + '.' + val(child(node, 'pin')), val(child(net, 'name')));
  }
  const names = new Map<string, string>();
  for (const [name, set] of pads) {
    const rename = new Set([...set].map((p) => byPin.get(p)));
    assert.equal(rename.size, 1);
    const target = [...rename][0];
    assert.ok(target);
    names.set(name, target);
  }
  assert.equal(new Set(names.values()).size, names.size);
  function align(node: SExpr) {
    if (node[0] === 'net' && names.has(val(node))) node[1] = quote(names.get(val(node))!);
    for (const item of node.filter(Array.isArray)) align(item);
  }
  align(b);
  data.set(pcb, print(b));
  await stage(new Map([[pcb, print(b)]]));
  cli('sch', 'erc', '--format', 'json', '-o', 'sch.json', sch);
  cli(
    'pcb',
    'drc',
    '--schematic-parity',
    '--all-track-errors',
    '--format',
    'json',
    '-o',
    'pcb.json',
    pcb,
  );
  const erc = JSON.parse(await readFile(path.join(scratch, 'sch.json'), 'utf8'));
  const drc = JSON.parse(await readFile(path.join(scratch, 'pcb.json'), 'utf8'));
  for (const sheet of erc.sheets) assert.deepEqual(sheet.violations, [], stem + ' ERC');
  for (const key of ['violations', 'unconnected_items', 'schematic_parity'])
    assert.deepEqual(drc[key], [], stem + ' ' + key);
  console.log('KiCad', nets.length, 'net groups, ERC, DRC and schematic parity verified');
  const project = projectFromNativeFiles({
    entry,
    files: [...data].map(([name, source]) => ({ name, source })),
  });
  const tagged = setProjectComponentTags(
    project,
    groups[code].map(([name, refs], index) => ({
      id: stem + '-' + (index + 1),
      name,
      color: ['#ffac35', '#60a5fa', '#34d399', '#d89aff'][index],
      componentIds: refs.split(' ').map((r) => {
        const part = project.schematic.parts.find((p) => p.ref === r);
        assert.ok(part, r);
        return part.id;
      }),
    })),
  );
  const finished = withModelCad(tagged, converterCase(tagged, stem, code, stable));
  projectFromNativeFiles(projectNativeFiles(finished));
  await writeHomeExampleNativeFiles(finished, stem);
  await publish(source, title, pinned, extras, inventory);
  console.log('Published', stem);
}
if (preparing)
  await writeExampleFile(
    'resources/example-catalog/converter-assets.json',
    JSON.stringify({ footprints: [...packages.values()], models }, null, 2) + '\n',
  );
