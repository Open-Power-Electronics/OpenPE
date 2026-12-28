import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFile, mkdir } from 'node:fs/promises';
import { child, children, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { runModelCadStep } from '../../../server/model-cad-kernel.mjs';
import { styleSolids } from '../../example-step-style';
import { writeExampleFile } from '../shared/native-files';
import { ref } from '../shared/kicad';
import { portableModelName } from '../shared/model-name';
import { forwardTransformerSolids } from './forward-transformer';

export const bareSite = (fp: SExpr) =>
  /^(TP|MB|LOGO|H)\d+$/.test(ref(fp)) || child(fp, 'attr')?.includes('dnp') === true;
type Package = [
  width: number,
  depth: number,
  height: number,
  color: string,
  x?: number,
  y?: number,
];
const black = '272D34',
  ferrite = '484C50',
  silver = 'AEBAC4';
const fit: Record<string, Record<string, Package>> = {
  BUCK: {
    D1: [4.5, 3.55, 2.4, black],
    D2: [4.5, 3.55, 2.4, black],
    F1: [6.1, 2.6, 2.4, 'F0EAD3'],
    Q3: [5.1, 6, 1, black],
    Q1: [6, 5.1, 1, black],
    L1: [22, 22, 12, ferrite],
    J1: [10, 8, 10, '287D60', 2.5],
    J2: [10, 8, 10, '287D60', 2.5],
  },
  ACF: {
    U1: [8, 4, 0.9, black],
    J1: [5.5, 3.2, 3.5, black],
    J2: [5.5, 3.2, 3.5, black],
    Q1: [6, 5, 1, black],
    Q4: [6, 5, 1, black],
    Q2: [6, 5, 1, black],
    Q3: [2.9, 2.85, 1.3, black],
    L1: [2.5, 1.8, 1.7, ferrite],
    L2: [7, 7, 5, ferrite],
  },
  SEPIC: {
    L1: [18, 18, 13, black],
    RV1: [5, 5, 3, 'D9CEAA'],
    RV3: [5, 5, 3, 'D9CEAA'],
    F1: [24, 7, 6, '663E2B'],
    J1: [10, 9, 10, '263335', 2.5],
    J2: [10, 9, 10, '263335', 2.5],
  },
};
function envelope(fp: SExpr, code: string) {
  const geo = ['SetFactory("OpenCASCADE");'],
    colors: string[] = [];
  function solid(tint: string, type: string, ...dims: number[]) {
    colors.push(tint);
    geo.push(
      type + '(' + colors.length + ') = {' + dims.map((n) => +n.toFixed(5)).join(',') + '};',
    );
  }
  const box = (tint: string, cx: number, cy: number, z: number, a: number, b: number, c: number) =>
    solid(tint, 'Box', cx - a / 2, cy - b / 2, z, a, b, c);
  const cap = (tint: string, cx: number, cy: number, z: number, r: number, dz: number) =>
    solid(tint, 'Cylinder', cx, cy, z, 0, 0, dz, r);
  const name = ref(fp);
  if (code === 'ACF' && name === 'T1') {
    forwardTransformerSolids(fp, solid);
  } else {
    const shape = fit[code][name];
    assert.ok(shape, code + ' ' + name);
    const [w, d, h, color, x = 0, y = 0] = shape;
    for (const pad of children(fp, 'pad')) {
      const at = child(pad, 'at'),
        size = child(pad, 'size');
      if (!val(pad) || !val(child(pad, 'net'))) continue;
      const a = num(at),
        b = -num(at, 2);
      if (child(pad, 'drill')) cap(silver, a, b, -2.8, 0.33, 3.3);
      else {
        const rot = (num(at, 3) - num(child(fp, 'at'), 3)) % 180;
        box(
          silver,
          a,
          b,
          0,
          Math.min(2.4, num(size, rot ? 2 : 1) * 0.82),
          Math.min(2.4, num(size, rot ? 1 : 2) * 0.82),
          0.2,
        );
      }
    }
    if (name === 'F1' && w > 20) {
      box(color, x, y, 0.22, w, d, 1.5);
      solid('B5C9CB', 'Cylinder', x - 8, y, 4.5, 16, 0, 0, 2.5);
      for (const sign of [-1, 1])
        solid(silver, 'Cylinder', x + 8 * sign, y, 4.5, 3 * sign, 0, 0, 2.6);
    } else {
      box(color, x, y, 0.2, w, d, h);
      if (name.startsWith('J') && w === 10) {
        for (const a of [0, 5]) {
          cap(silver, a, y, h + 0.2, 1.68, 0.12);
          box(black, a, y, h + 0.32, 2.7, 0.3, 0.05);
          box('11191C', a, -d / 2 - 0.05, 2.6, 3.2, 0.1, 3.8);
        }
      } else if (name.startsWith('J')) {
        for (const a of [-1.905, -0.635, 0.635, 1.905])
          for (const b of [-0.635, 0.635]) box('B79949', a, b, h + 0.2, 0.55, 0.55, 0.04);
      } else if (name.startsWith('RV')) {
        cap('B69458', x, y, h + 0.2, 1.75, 0.6);
        box(black, x, y, h + 0.8, 2.7, 0.35, 0.05);
      } else if (/^[LUQD]/.test(name) && w > 2)
        cap('C8CED0', x - 0.34 * w, y + 0.3 * d, h + 0.2, Math.min(0.5, w / 14), 0.03);
    }
  }
  geo.push('Save "enclosure.step";', '');
  const source = geo.join('\n');
  const notice = 'OpenPE | Apache-2.0 | Illustrative fit body | ' + name;
  return { source, colors, notice };
}
const folder = 'resources/example-catalog/footprints/models/';
type Asset = { file: string; sha256: string };
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export async function linkPackages(
  code: string,
  board: SExpr,
  assets: Record<string, Asset>,
  models: Record<string, Asset>,
  sources: Map<string, string>,
  preparing: boolean,
) {
  const linked = new Map<string, string>();
  for (const fp of children(board, 'footprint').sort((a, b) =>
    ref(a).localeCompare(ref(b), 'en', { numeric: true }),
  )) {
    for (const model of children(fp, 'model')) fp.splice(fp.indexOf(model), 1);
    if (bareSite(fp)) continue;
    const id = val(fp),
      name = ref(fp);
    let portable = linked.get(id);
    if (!portable) {
      let asset = assets[id];
      if (!asset) {
        const { source, colors, notice } = envelope(fp, code);
        const file = code + '_' + name + '.step';
        const bytes = preparing
          ? styleSolids(await runModelCadStep(source), colors, notice)
          : await readFile(folder + file);
        if (preparing) {
          await mkdir(folder, { recursive: true });
          await writeExampleFile(folder + file, bytes);
        }
        sources.set('sources/' + code + '_' + name + '.geo', source);
        asset = { file, sha256: hash(bytes) };
      }
      assert.equal(hash(await readFile(folder + asset.file)), asset.sha256, asset.file);
      portable = portableModelName(asset.file, asset.sha256);
      if (models[portable]) assert.equal(models[portable].sha256, asset.sha256, portable);
      models[portable] = { file: 'footprints/models/' + asset.file, sha256: asset.sha256 };
      linked.set(id, portable);
    }
    fp.push([
      'model',
      quote('${KIPRJMOD}/models/' + path.basename(portable)),
      ['offset', ['xyz', '0', '0', '0']],
      ['scale', ['xyz', '1', '1', '1']],
      ['rotate', ['xyz', '0', '0', '0']],
    ]);
  }
}
