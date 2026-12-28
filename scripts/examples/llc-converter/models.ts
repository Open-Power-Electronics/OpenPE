// SPDX-License-Identifier: CERN-OHL-W-2.0
import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { runModelCadStep } from '../../../server/model-cad-kernel.mjs';
import { styleSolids } from '../../example-step-style';
import { ref } from '../shared/kicad';

// Original package studies based on the fitted v9-4 pad centres and fab
// outlines. Heights and details are illustrative. No vendor CAD is required.
const shapes: Record<string, string> = {
  C1: 'Film_P27.5',
  C4: 'VY1_D15_P10',
  D14: 'SODFL5226',
  F1: 'Fuse_Clips_6.35x32',
  F2: 'Fuse_Holder_0154',
  F3: 'Fuse_2410',
  J1: 'MicroFit_3',
  J3: 'MicroFit_2',
  L1: 'ASPI_4030S',
  L2: 'HCM_1411',
  L3: 'ASPI_4030S',
  Q3: 'TO220_Staggered',
  Q4: 'TO220_Staggered',
  Q8: 'TDSON_5x6',
  Q9: 'TDSON_5x6',
  U1: 'Isolated_SIP7',
  U5: 'WDFN8_2x2',
  U8: 'WDFN8_2x2',
  U11: 'PG-DSO-14_300mil',
};
export const llcShapes = new Set(Object.values(shapes));
export const llcModelName = (shape: string) => 'LLC_' + shape + '.step';

export function linkLLCPackage(fp: SExpr) {
  const models = children(fp, 'model'),
    name = ref(fp),
    shape = shapes[name];
  for (const model of models) fp.splice(fp.indexOf(model), 1);
  if (child(fp, 'attr')!.includes('dnp')) return;
  if (shape) {
    fp.push([
      'model',
      quote('${KIPRJMOD}/models/' + llcModelName(shape)),
      ['offset', ['xyz', '0', '0', '0']],
      ['scale', ['xyz', '1', '1', '1']],
      ['rotate', ['xyz', '0', '0', '0']],
    ]);
    return;
  }
  if (!models.length) return;
  // U3 contains two overlapping bodies. Its exposed land is 2.29 x 3 mm.
  const selected = models.filter(
    (model) =>
      !child(model, 'hide') && !(name === 'U3' && val(model).endsWith('EP2.35x2.35mm.wrl')),
  );
  assert.equal(selected.length, 1, name);
  const [model] = selected;
  model[1] = quote(
    val(model)
      .replace(/^\$\{KICAD[68]_3DMODEL_DIR\}/, '${KICAD10_3DMODEL_DIR}')
      .replace(/\.wrl$/, '.step'),
  );
  fp.push(model);
}

export async function makeLLCFit(shape: string) {
  const geo = ['SetFactory("OpenCASCADE");'],
    colors: string[] = [];
  const silver = 'B8C2C9',
    tin = '8997A3',
    black = '23282E',
    ink = '141C25',
    ceramic = 'F0EDE0',
    brass = 'D8AC57';
  const solid = (color: string, kind: 'Box' | 'Cylinder', ...args: number[]) => {
    colors.push(color);
    geo.push(
      kind + '(' + colors.length + ') = {' + args.map((x) => +x.toFixed(5)).join(',') + '};',
    );
  };
  const box = (color: string, ...dims: number[]) => solid(color, 'Box', ...dims);
  const cyl = (color: string, ...dims: number[]) => solid(color, 'Cylinder', ...dims);
  const pin = (x: number, y: number, d = 0.57, z = 0) =>
    box(silver, x - d / 2, y - d / 2, -3.15, d, d, z + 3.15);
  switch (shape) {
    case 'VY1_D15_P10':
      cyl('276AA0', 5, -2.5, 10, 0, 5, 0, 7.5);
      for (const x of [0, 10]) cyl(silver, x, 0, -3.15, 0, 0, 7.7, 0.3);
      break;
    case 'PG-DSO-14_300mil':
      box(black, -3.75, -5.15, 0.2, 7.5, 10.3, 2.25);
      box('303842', -3.54, -4.95, 2.45, 7.08, 9.9, 0.14);
      cyl('C1C1BB', -2.8, 4.2, 2.59, 0, 0, 0.03, 0.31);
      // The centre two positions of the output bank are intentionally empty.
      for (const side of [-1, 1])
        for (let i = 0; i < 8; i++) {
          if (side === 1 && (i === 3 || i === 4)) continue;
          const y = 4.445 - i * 1.27 - 0.205;
          box(silver, side > 0 ? 3.75 : -4.38, y, 1.14, 0.63, 0.41, 0.21);
          box(tin, side > 0 ? 4.17 : -4.38, y, 0.21, 0.21, 0.41, 0.93);
          box(silver, side > 0 ? 4.17 : -5.22, y, 0, 1.05, 0.41, 0.21);
        }
      break;
    case 'MicroFit_3':
    case 'MicroFit_2': {
      const three = shape === 'MicroFit_3',
        pitches = three ? [-6, -3, 0] : [0, 3],
        x = pitches[0] - 1.8;
      const span = pitches.length * 3 + 0.6;
      box(black, x, -2.47, 0, span, 5.57, 2.4);
      box(black, x, -2.47, 2.4, span, 0.53, 7.55);
      box(black, x, 2.61, 2.4, span, 0.49, 7.55);
      for (let i = 0; i <= pitches.length; i++) box(black, x + 3 * i, -1.94, 2.4, 0.6, 4.55, 7.55);
      for (const px of pitches) {
        pin(px, 0);
        box(brass, px - 0.31, -0.31, 2.4, 0.62, 0.62, 5.7);
      }
      for (const px of [pitches[0] - 3, pitches.at(-1)! + 3]) {
        box(black, px - 0.33, -2.47, 0, 0.66, 2.62, 3.8);
        box(black, px < 0 ? px + 0.33 : x + span, -2.47, 0, 0.87, 2.62, 3.8);
        cyl(tin, px, -1.96, -2.6, 0, 0, 2.6, 0.53);
      }
      box('39434D', x + span / 2 - 1.3, 3.1, 5.2, 2.6, 0.68, 1.3);
      break;
    }
    case 'TO220_Staggered':
      for (const x of [0, 2.54, 5.08]) pin(x, x === 2.54 ? 2 : 0, 0.74, 4.3);
      box(black, -2.46, -1.25, 4.3, 10, 3.3, 9.3);
      box(tin, -2.46, 2.05, 4.3, 10, 1.1, 15.1);
      cyl(ink, 2.54, 2.04, 16.33, 0, -0.04, 0, 1.78);
      box('656F78', -0.2, -1.29, 11.9, 5.48, 0.04, 0.29);
      break;
    case 'Fuse_Clips_6.35x32':
      for (const x of [0, 7.62, 26.6, 34.21]) pin(x, 0, 1, 1);
      for (const x of [3.81, 30.405]) {
        box(tin, x - 5.22, -3.39, 0.94, 10.44, 6.78, 0.52);
        for (const y of [-3.47, 3.18]) box(silver, x - 2.67, y, 1.46, 5.34, 0.29, 8.4);
      }
      for (const x of [1.105, 27.905]) cyl(silver, x, 0, 7, 5.2, 0, 0, 3.175);
      cyl(ceramic, 6.305, 0, 7, 21.6, 0, 0, 3.12);
      for (const x of [6.8, 27.08]) cyl('767F8E', x, 0, 7, 0.31, 0, 0, 3.14);
      break;
    case 'Film_P27.5':
      for (const x of [0, 27.5]) cyl(silver, x, 0, -3.4, 0, 0, 3.8, 0.42);
      box('23618D', -2.25, -4.5, 0.4, 32, 9, 16.8);
      box('418AB5', -1.95, -4.2, 17.2, 31.4, 8.4, 0.27);
      for (const x of [2.4, 3.35]) box('EAF6FF', x, -3.4, 17.47, 0.34, 6.8, 0.03);
      break;
    case 'Isolated_SIP7':
      for (const x of [0, 2.54, 10.16, 15.24]) pin(x, 1.27, 0.52, 0.7);
      box('253342', -2.42, -3.58, 0.7, 19.69, 6.2, 9.45);
      box('CBD1CE', -0.5, -3.23, 10.15, 1.1, 5.5, 0.04);
      box('356D87', 2, -3.23, 10.15, 11, 1.15, 0.04);
      break;
    case 'HCM_1411':
      for (const side of [-1, 1])
        box(silver, side * 5.7 - 1.18, -side * 2.75 - 2.52, 0, 2.36, 5.04, 0.52);
      box('535357', -7.25, -6.35, 0.52, 14.5, 12.7, 10.4);
      box('646265', -6.95, -6.05, 10.92, 13.9, 12.1, 0.18);
      cyl('C1C1BB', -5.4, 4.3, 11.1, 0, 0, 0.03, 0.69);
      break;
    case 'ASPI_4030S':
      for (const x of [-2, 1.05]) box(silver, x, -1.62, 0, 0.95, 3.24, 0.3);
      box('363E49', -2, -2, 0.3, 4, 4, 2.64);
      cyl('585D66', 0, 0, 2.94, 0, 0, 0.06, 1.83);
      break;
    case 'Fuse_Holder_0154':
      box('622E34', -5.12, -1.88, 0.5, 10.24, 3.76, 1.46);
      for (const x of [-5.12, 2.32]) box(silver, x, -1.88, 0, 2.8, 3.76, 0.5);
      for (const x of [-4.3, 2.68]) box(tin, x, -1.83, 1.96, 1.62, 3.66, 2.56);
      box(ceramic, -2.68, -1.28, 2.24, 5.36, 2.56, 2.3);
      break;
    case 'Fuse_2410':
    case 'SODFL5226': {
      const fuse = shape === 'Fuse_2410',
        end = fuse ? 3.15 : 2.4,
        w = fuse ? 3.2 : 1.55,
        h = fuse ? 2.45 : 0.84;
      for (const x of [-end, end - 0.8]) box(silver, x, -w / 2, 0, 0.8, w, h);
      box(fuse ? ceramic : black, -end + 0.8, -w / 2, 0.04, 2 * end - 1.6, w, h);
      box(fuse ? '258171' : 'CCCFD2', -end + 1, -w / 2, h + 0.04, 0.29, w, 0.03);
      break;
    }
    case 'TDSON_5x6':
    case 'WDFN8_2x2': {
      const big = shape === 'TDSON_5x6',
        x = big ? 2.575 : 1,
        y = big ? 2.95 : 1,
        h = big ? 0.91 : 0.64;
      box(black, -x, -y, 0.14, x * 2, y * 2, h);
      for (let i = -1.5; i < 2; i++)
        for (const side of [-1, 1]) {
          const pitch = big ? 1.27 : 0.5;
          if (big) box(silver, pitch * i - 0.27, 2.91 * side - 0.38, 0, 0.54, 0.76, 0.14);
          else box(silver, 0.76 * side - 0.38, pitch * i - 0.12, 0, 0.76, 0.24, 0.14);
        }
      cyl('737C83', -x * 0.72, (big ? -1 : 1) * y * 0.72, h + 0.14, 0, 0, 0.02, big ? 0.24 : 0.1);
      break;
    }
    default:
      throw new Error('Unknown LLC fit model ' + shape);
  }
  geo.push('Save "enclosure.step";', '');
  const source = geo.join('\n');
  const notice =
    'OpenPE contributors 2026 | CERN-OHL-W-2.0 | ' + shape + ' fit model | See NOTICE.txt';
  return {
    source: '// ' + notice + '\n' + source,
    bytes: styleSolids(await runModelCadStep(source), colors, notice),
  };
}
