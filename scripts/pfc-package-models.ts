// SPDX-License-Identifier: CERN-OHL-S-2.0
import assert from 'node:assert/strict';
import { runModelCadStep } from '../server/model-cad-kernel.mjs';
import { styleSolids } from './example-step-style';
import { pfcPackages } from './pfc-boost-stm32-layout';

// Original mechanical envelopes. Centre and lead spacing are also the PCB
// land-pattern datums. Bands and printing are illustrative.
export async function makePfcFit(name: string) {
  const colors: string[] = [],
    lines = ['SetFactory("OpenCASCADE");'];
  const add = (rgb: string, kind: 'Box' | 'Cylinder', ...values: number[]) => {
    colors.push(rgb);
    lines.push(
      kind + '(' + colors.length + ') = {' + values.map((t) => +t.toFixed(5)).join(',') + '};',
    );
  };
  const wire = (x: number, radius: number, height: number) =>
    add('A6B4BF', 'Cylinder', x, 0, -3.3, 0, 0, 3.3 + height, radius);
  if (name === pfcPackages.K1) {
    // The bottom of the case sits on the board. The nominal cover and
    // terminals follow the same datum as the PCB and the published outline.
    for (const [x, y] of [
      [0, 0],
      [14.2, 6],
      [14.2, -6],
    ])
      add('B3B7BD', 'Box', x - 0.55, y - 0.2, -3, 1.1, 0.4, 3);
    for (const y of [-6, 6]) add('B3B7BD', 'Cylinder', 2, y, -3, 0, 0, 3, 0.3);
    add('181A21', 'Box', -1.6, -7.8, 0, 19.2, 15.6, 0.8);
    add('205D9F', 'Box', -1.6, -7.8, 0.8, 19.2, 15.6, 14.6);
    add('2168AD', 'Box', -1.35, -7.55, 15.4, 18.7, 15.1, 0.4);
    add('E2E9F1', 'Cylinder', 0, 0, 15.8, 0, 0, 0.01, 0.5);
  } else if (name === pfcPackages.C11) {
    for (const x of [0, 22.5]) wire(x, 0.4, 0.25);
    add('7B2932', 'Box', -1.75, -5.55, 0.25, 26, 11.1, 15.65);
    add('943444', 'Box', -1.48, -5.28, 15.9, 25.46, 10.56, 0.3);
    for (const x of [0.45, 1.35]) add('F0D8BA', 'Box', x, -3.9, 16.2, 0.38, 7.8, 0.015);
  } else if (name === pfcPackages.L1) {
    for (const x of [-14.35, 14.35]) wire(x, 0.335, 0.2);
    add('303136', 'Cylinder', 0, 0, 0.2, 0, 0, 1.6, 15.55);
    add('252831', 'Cylinder', 0, 0, 1.8, 0, 0, 18.2, 14.9);
    add('303136', 'Cylinder', 0, 0, 20, 0, 0, 1.8, 15.55);
    add('3D4045', 'Cylinder', 0, 0, 21.8, 0, 0, 0.02, 13.4);
    add('D7D8D2', 'Cylinder', -10.5, 0, 21.82, 0, 0, 0.01, 0.86);
    for (let i = 0; i < 5; i++) add('B17A52', 'Cylinder', 0, 0, 2.1 + 3.68 * i, 0, 0, 0.13, 14.93);
  } else {
    assert.equal(name, pfcPackages.R1);
    for (const x of [0, 25.4]) wire(x, 0.4, 4.35);
    for (const x of [0, 21.7]) add('A6B4BF', 'Cylinder', x, 0, 4.35, 3.7, 0, 0, 0.4);
    add('777572', 'Cylinder', 3.7, 0, 4.35, 18, 0, 0, 3.75);
    for (const [x, rgb] of [
      [5.6, 'E79241'],
      [7.45, 'E79241'],
      [9.3, '70432C'],
      [18.4, 'CBA45D'],
    ] as const)
      add(rgb, 'Cylinder', x, 0, 4.35, 0.9, 0, 0, 3.76);
  }
  lines.push('Save "enclosure.step";', '');
  const geo = lines.join('\n');
  const notice =
    'OpenPE contributors 2026 | CERN-OHL-S-2.0 | ' + name + ' fit model | See NOTICE.txt';
  return {
    source: '// ' + notice + '\n' + geo,
    bytes: styleSolids(await runModelCadStep(geo), colors, notice),
  };
}
