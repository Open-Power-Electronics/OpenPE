// SPDX-License-Identifier: CERN-OHL-S-2.0
// OpenPE envelope for C22396880. The component face points down to match the sockets.
// The board outline and pin locations follow the DKX datasheet, page 3.
// Origin is the centre of the module at the socket seating plane, +Y towards USB.
import { styleSolids } from './example-step-style';

export const moduleName = 'DKX_F103_2x20_Inverted.step';

// The supplied writer runs Gmsh with OpenCASCADE on the generated .geo source
// and returns the bytes of enclosure.step. No physical solver is involved.
export async function pfcModuleStep(runModelCadStep: (source: string) => Promise<Buffer>) {
  const blue = '14377F',
    black = '232733',
    tin = 'BCC5CE',
    gold = 'D9AF54',
    white = 'E5E9F1';
  const geo = ['SetFactory("OpenCASCADE");', 'Geometry.OCCAutoFix = 1;'];
  const colors: string[] = [];
  function block(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    t: number,
    angle = 0,
  ) {
    const n = colors.push(color);
    geo.push(`Box(${n})={${x - w / 2},${y - h / 2},${z - t / 2},${w},${h},${t}};`);
    if (angle) geo.push(`Rotate {{0,0,1},{${x},${y},0},${angle}*Pi/180}{ Volume{${n}}; }`);
    return n;
  }
  function post(color: string, x: number, y: number, z: number, d: number, h: number) {
    const n = colors.push(color);
    geo.push(`Cylinder(${n})={${x},${y},${z - h / 2},0,0,${h},${d / 2}};`);
  }
  const pcb = block(blue, 0, 0, 3.34, 22.86, 53.34, 1.6);
  // Drill both rows in the board before inserting the header pins.
  const holes: number[] = [];
  for (const x of [-7.62, 7.62])
    for (let i = 0; i < 20; i++) {
      const n = 1000 + holes.length;
      holes.push(n);
      geo.push(`Cylinder(${n})={${x},${24.13 - 2.54 * i},2,0,0,3,0.5};`);
    }
  geo.push(`BooleanDifference{Volume{${pcb}};Delete;}{Volume{${holes.join(',')}};Delete;}`);
  for (const x of [-7.62, 7.62]) {
    const strip = block(black, x, 0, 1.27, 2.54, 50.8, 2.54);
    const cuts: number[] = [];
    for (let i = 0; i < 20; i++) {
      const y = 24.13 - 2.54 * i;
      cuts.push(2000 + i);
      geo.push(`Box(${2000 + i})={${x - 0.32},${y - 0.32},-1,0.64,0.64,5};`);
    }
    geo.push(`BooleanDifference{Volume{${strip}};Delete;}{Volume{${cuts.join(',')}};Delete;}`);
    for (let i = 0; i < 20; i++) {
      const y = 24.13 - 2.54 * i;
      block(gold, x, y, -0.43, 0.64, 0.64, 9.14);
      post(tin, x, y, 4.32, 1.68, 0.36);
      block(white, x * 1.262, y, 4.155, i === 0 ? 1.65 : 0.83, 0.24, 0.03);
    }
  }
  // LQFP48, exposed leads and pin-one mark.
  block(black, 0, 0, 1.74, 7, 7, 1.4, 45);
  post('697280', -4, 0, 1.02, 0.42, 0.04);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 12; j++) {
      const angle = i * 90 + 45,
        a = (angle * Math.PI) / 180,
        u = (j - 5.5) * 0.5;
      block(
        tin,
        4 * Math.cos(a) - u * Math.sin(a),
        4 * Math.sin(a) + u * Math.cos(a),
        2.37,
        1,
        0.23,
        0.34,
        angle,
      );
    }
  // USB-C shell, two boot jumpers, reset key and the pair of crystals.
  for (const z of [-0.56, 2.44]) block(tin, 0, 23.95, z, 8.9, 7.2, 0.2);
  for (const x of [-4.35, 4.35]) block(tin, x, 23.95, 0.94, 0.2, 7.2, 2.8);
  block(black, 0, 21.3, 0.94, 8.5, 1.9, 2.8);
  block(black, 0, 24.7, 0.94, 6.7, 4.9, 0.7);
  for (const x of [-3.1, -0.56]) {
    block(black, x, 11.55, 1.27, 2.54, 7.62, 2.54);
    block('393844', x, 12.82, -2.62, 2.38, 5.08, 5.24);
    block(gold, x, 9.01, -2.5, 0.64, 0.64, 5);
  }
  block(tin, 2.85, 11.55, 1.74, 3.7, 6.3, 1.6);
  block(white, 2.85, 11.55, 0.54, 1.7, 3.2, 0.8);
  block(tin, -2.7, -12.4, 1.91, 3.2, 2.5, 1.26);
  block(tin, 2.35, -12.4, 1.82, 3.5, 1.9, 1.44);
  for (const x of [-3.05, 3.05]) block(white, x, -17.45, 2, 2.8, 1.4, 1.08);
  // Four unpopulated SWD holes are represented by their lands only. The
  // optional right-angle debug header must stay disconnected on this carrier.
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    post(tin, x, -21.59, 2.49, 1.76, 0.1);
    post(tin, x, -21.59, 4.19, 1.76, 0.1);
  }
  // The reverse-side passives and linear regulator are approximate envelopes.
  block(black, 0, 0, 5.04, 4.5, 6.5, 1.8);
  for (const y of [-15, -12, 7, 11, 15, 19])
    for (const x of [-3.5, 3.5]) {
      block(y === 7 || y === 15 ? black : 'BE926C', x, y, 4.54, 1.5, 1.2, 0.8);
      for (const side of [-1, 1]) block(tin, x + side * 1.0, y, 4.54, 0.5, 1.2, 0.8);
    }
  block(white, 0, 19, 4.155, 1.9, 0.45, 0.03);
  geo.push('Save "enclosure.step";', '');
  const bytes = await runModelCadStep(geo.join('\n'));
  return styleSolids(
    bytes,
    colors,
    'OpenPE contributors 2026 | CERN-OHL-S-2.0 | DKX STM32F103 fit model | See NOTICE.txt',
  );
}
