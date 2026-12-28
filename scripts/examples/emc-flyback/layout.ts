// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import path from 'node:path';
import { child, children, num, parseSExpr, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { exampleModelPath } from '../../../lib/example-model-paths';
import { customPackage, field, print, ref } from '../shared/kicad';
import assets from '../../../resources/example-catalog/emc-flyback-assets.json';
import layout from './layout-data.json';

const jack = 'Jack_4mm_RA_Cliff_FCR7350';
const series = 'emc-flyback';
const folder = 'footprints/' + series + '.pretty/';

// Leave both front and rear mounting pegs clear of ink. The corner gaps
// also clear the screw ring beside J2. Port pads and courtyards stay fixed.
function jackOutline(fp: SExpr) {
  const lines = children(fp, 'fp_line').filter((t) => val(child(t, 'layer')) === 'F.SilkS');
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const points = [child(line, 'start')!, child(line, 'end')!];
    const upright = num(points[0]) === num(points[1]);
    for (const point of points) {
      assert.equal(Math.abs(num(point, 2)), 6.12);
      if (!upright && num(point) > 0) point[1] = '4.1';
      point[2] = String(Math.sign(num(point, 2)) * (upright ? 5.05 : 6.45));
    }
  }
}

export function flybackLegends(board: SExpr) {
  const positions: Record<string, number[]> = layout.legends;
  const used = new Set<string>();
  const place = (name: string, text: SExpr) => {
    if (!Object.hasOwn(positions, name)) return;
    assert.equal(val(child(text, 'layer')), 'F.SilkS');
    const [x, y, a, size] = positions[name];
    child(text, 'at')!.splice(1, 3, ...[x, y, a].map(String));
    const font = child(child(text, 'effects')!, 'font')!;
    child(font, 'size')!.splice(1, 2, String(size), String(size));
    used.add(name);
  };
  for (const t of children(board, 'gr_text')) place(val(t), t);
  for (const fp of children(board, 'footprint')) {
    place(ref(fp), field(fp, 'Reference'));
    if (val(fp) === 'EMC_Demo:' + jack) jackOutline(fp);
  }
  assert.equal(used.size, Object.keys(positions).length);
}

export const flybackPackageId = (id: string) =>
  layout.localPackages.includes(id) ? 'EMC_Demo:' + id.split(':')[1] : id;

// KiCad 10 library revisions differ from the plated, routed board. Keep the
// installed copper, package drawings and exact STEP transforms as native
// project packages. The catalog only references previously pinned STEP bytes.
export function flybackPackages(board: SExpr, data: Map<string, string>) {
  const sheet = series + '.kicad_sch';
  const drawing = parseSExpr(data.get(sheet)!);
  const jackKey = folder + jack + '.kicad_mod';
  const socket = parseSExpr(data.get(jackKey)!);
  jackOutline(socket);
  data.set(jackKey, print(socket));
  const parts = new Map(children(drawing, 'symbol').map((t) => [ref(t), t]));
  const installed = new Set<string>();
  const models: Record<string, { file: string; sha256: string }> = {};
  const footprints = [];
  for (const fp of children(board, 'footprint')) {
    const old = val(fp),
      id = flybackPackageId(old);
    if (id === old) continue;
    fp[1] = quote(id);
    const part = parts.get(ref(fp))!;
    const link = field(part, 'Footprint');
    assert.equal(val(link, 2), old, ref(fp));
    link[2] = quote(id);
    const entry = assets.footprints.find((x) => x.id === old)!;
    assert.ok(
      entry.models.some((model) => val(child(fp, 'model')) === model.path),
      id,
    );
    if (installed.has(id)) continue;
    installed.add(id);
    const pkg = folder + id.split(':')[1] + '.kicad_mod';
    assert.ok(!data.has(pkg), pkg);
    customPackage(data, series, fp);
    for (const model of entry.models) {
      const name = path.posix.basename(model.path);
      const matched = Object.entries(assets.models).filter(
        ([relative]) => exampleModelPath(relative) === 'models/' + name,
      );
      assert.equal(matched.length, 1, id);
      const [[relative, asset]] = matched;
      assert.equal(asset.file, 'design/EMC_Demo.3dshapes/' + path.posix.basename(relative), id);
      models[name] = { file: 'sources/' + series + '/' + asset.file, sha256: asset.sha256 };
    }
    footprints.push({ id, footprint: data.get(pkg)!, models: entry.models });
  }
  data.set(sheet, print(drawing));
  assert.equal(footprints.length, layout.localPackages.length);
  return JSON.stringify({ footprints, models }, null, 2) + '\n';
}
