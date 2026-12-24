import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { child, children, parseSExpr, quote, val, type SExpr } from '../lib/sexpr';
import { portableModelName } from './example-model-name';
import { balancerLibrary } from './power-example-design';
import { bareAssemblyPackage } from '../lib/pcb-models';
import { makeFitModel, terminalName } from './power-fit-models';
import { linkLLCPackage, llcModelName, llcShapes, makeLLCFit } from './llc-converter-models';
import { writeExampleFile } from './example-native-files';
import buck from '../resources/example-catalog/sources/usb-c-buck-boost/manifest.json';
import inverter from '../resources/example-catalog/sources/bldc-inverter/manifest.json';
import balancer from '../resources/example-catalog/sources/battery-balancer/manifest.json';
import load from '../resources/example-catalog/sources/dc-electronic-load/manifest.json';
import converter from '../resources/example-catalog/sources/llc-converter/manifest.json';

export const manifests = [buck, inverter, balancer, converter, load];
type Manifest = (typeof manifests)[number];
const catalog = 'resources/example-catalog/';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function readPinned(manifest: Manifest) {
  const files = new Map<string, Buffer>();
  for (const [file, hash] of Object.entries(manifest.files)) {
    const bytes = await readFile(catalog + 'sources/' + manifest.id + '/' + file);
    assert.equal(digest(bytes), hash, file);
    files.set(file, bytes);
  }
  return files;
}

type ModelLink = { path: string; offset?: SExpr; scale?: SExpr; rotate?: SExpr };
type Package = { id: string; footprint?: string; models: ModelLink[] };

// During generation a portable model is admitted only by a pinned library
// path, a checked project asset or a reproducible fit model.
export class PowerModelCatalog {
  private models = new Map<string, { file: string; sha256: string }>();
  private packages = new Map<string, Package>();

  async prepare(manifest: Manifest, pinned: Map<string, Buffer>, assets: Map<string, Buffer>) {
    const links = new Map<string, string>();
    const add = (input: string, file: string, sha256: string) => {
      const name = portableModelName(file, sha256);
      const previous = this.models.get(name);
      if (previous) assert.equal(previous.sha256, sha256, name);
      this.models.set(name, { file, sha256 });
      links.set(input, '${KIPRJMOD}/models/' + name);
    };
    for (const [name, hash] of Object.entries(manifest.models)) {
      const file = 'footprints/models/' + name;
      assert.equal(digest(await readFile(catalog + file)), hash, file);
      if (
        manifest.id === converter.id &&
        [
          'Package_SO.3dshapes/SOIC-16W_7.5x10.3mm_P1.27mm.step',
          'Capacitor_THT.3dshapes/C_Disc_D12.5mm_W5.0mm_P10.00mm.step',
        ].includes(name)
      )
        continue;
      const link =
        manifest.id === load.id
          ? '${KICAD6_3DMODEL_DIR}/' + name.replace(/\.step$/, '.wrl')
          : '${KICAD10_3DMODEL_DIR}/' + name;
      add(link, file, hash);
    }
    const fit = async (name: string, original?: Buffer) => {
      const filename = name.replace(/\.wrl$/, '.step');
      const file = 'footprints/models/' + filename;
      const { source, bytes } = await makeFitModel(name, original);
      await writeExampleFile(catalog + file, bytes);
      assets.set('sources/' + filename.replace(/\.step$/, '.geo'), Buffer.from(source));
      if (original) assets.set('sources/' + name, original);
      add('${KIPRJMOD}/models/' + name, file, digest(bytes));
    };
    for (const [file, bytes] of pinned) {
      if (file.endsWith('.step')) {
        add(
          '${KIPRJMOD}/' + file.slice(path.dirname(manifest.source).length + 1),
          'sources/' + manifest.id + '/' + file,
          digest(bytes),
        );
        if (file.includes('/JST_XH_B20B-')) assets.set('models/' + path.basename(file), bytes);
      }
      if (file.endsWith('.wrl')) await fit(path.basename(file), bytes);
    }
    if (manifest.id === load.id) await fit(terminalName);
    if (manifest.id === converter.id) {
      for (const shape of llcShapes) {
        const name = llcModelName(shape);
        const file = 'footprints/models/' + name;
        const { source, bytes } = await makeLLCFit(shape);
        await writeExampleFile(catalog + file, bytes);
        assets.set('sources/' + name.replace(/\.step$/, '.geo'), Buffer.from(source));
        add('${KIPRJMOD}/models/' + name, file, digest(bytes));
      }
    }
    return (fp: SExpr) => {
      if (manifest.id === converter.id) linkLLCPackage(fp);
      if (val(fp) === 'Custom_Footprints:Lianzhe_LZ128_D-508_2')
        fp.push([
          'model',
          quote('${KIPRJMOD}/models/' + terminalName),
          ['offset', ['xyz', '0', '0', '0']],
          ['scale', ['xyz', '1', '1', '1']],
          ['rotate', ['xyz', '0', '0', '0']],
        ]);
      for (const model of children(fp, 'model')) {
        const name = links.get(val(model));
        assert.ok(name, val(model));
        model[1] = quote(name);
      }
    };
  }

  include(stem: string, board: SExpr, files: Map<string, string>) {
    const footprints = children(board, 'footprint');
    // J402 and J403 are off-board options. Their assigned library still
    // needs its own model but must not add copper to the fitted PCB.
    for (const [file, text] of files)
      if (file.includes('/JST_XH_B20B-') && file.endsWith('.kicad_mod')) {
        const fp = parseSExpr(text);
        fp[1] = quote(balancerLibrary + ':' + val(fp));
        footprints.push(fp);
      }
    for (const fp of footprints) {
      const id = val(fp);
      const footprint = files.get(
        'footprints/' + stem + '.pretty/' + id.split(':')[1] + '.kicad_mod',
      );
      const entry = this.packages.get(id) ?? { id, ...(footprint && { footprint }), models: [] };
      assert.equal(entry.footprint, footprint, id);
      for (const model of children(fp, 'model')) {
        const link = val(model);
        assert.ok(this.models.has(path.basename(link)), link);
        if (!entry.models.some((m) => m.path === link))
          entry.models.push({
            path: link,
            offset: child(model, 'offset'),
            scale: child(model, 'scale'),
            rotate: child(model, 'rotate'),
          });
      }
      const bare = footprint && bareAssemblyPackage(parseSExpr(footprint));
      assert.ok(entry.models.length || /MountingHole/.test(id) || bare, id);
      this.packages.set(id, entry);
    }
  }

  async write() {
    const footprints = [...this.packages.values()];
    const used = new Set(footprints.flatMap((e) => e.models.map((m) => path.basename(m.path))));
    assert.deepEqual(used, new Set(this.models.keys()));
    await writeExampleFile(
      catalog + 'power-assets.json',
      JSON.stringify({ footprints, models: Object.fromEntries(this.models) }, null, 2) + '\n',
    );
  }
}
