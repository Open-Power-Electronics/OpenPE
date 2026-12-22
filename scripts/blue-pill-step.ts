// SPDX-License-Identifier: CERN-OHL-S-2.0
// Original OpenPE fit model. The PCB face points down to match the socket rows.
// Origin is the centre of the module at the socket seating plane, +Y towards USB.
import assert from 'node:assert/strict';

export const moduleName = 'Blue_Pill_F103_2x20_Inverted.step';

// The supplied writer runs Gmsh with OpenCASCADE on the generated .geo source
// and returns the bytes of enclosure.step. No physical solver is involved.
export async function bluePillStep(runModelCadStep: (source: string) => Promise<Buffer>) {
  const blue = '1655A6',
    black = '232733',
    tin = 'BCC5CE',
    gold = 'D9AF54',
    yellow = 'F8C839',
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
  const pcb = block(blue, 0, 0, 3.34, 22.5, 53, 1.6);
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
  // Micro-B receptacle: shell, liner and contact tongue.
  for (const z of [-0.16, 2.44]) block(tin, 0, 24.5, z, 7.7, 6, 0.2);
  for (const x of [-3.75, 3.75]) block(tin, x, 24.5, 1.14, 0.2, 6, 2.4);
  block(black, 0, 22.4, 1.14, 7.3, 1.8, 2.4);
  block(black, 0, 25.15, 1.38, 5.8, 3.7, 0.68);
  for (let i = -2; i <= 2; i++) block(gold, i * 0.65, 25.15, 1.01, 0.29, 3.5, 0.06);
  for (const x of [-4.6, 4.6]) block(tin, x, 23.5, 2.24, 1.5, 3.5, 0.6);
  // Reset, jumpers, oscillator, regulator and indicator pair.
  block(tin, 2.8, 11.4, 1.74, 4.6, 4.6, 1.6);
  post(gold, 2.8, 11.4, 0.49, 2.6, 0.9);
  block(yellow, -3, 13.2, 1.27, 5.08, 7.62, 2.54);
  for (const x of [-4.27, -1.73]) {
    block('E8AD1B', x, 14.47, -2.62, 2.38, 5.08, 5.24);
    block(gold, x, 10.66, -2.5, 0.64, 0.64, 5);
  }
  block(tin, 0, -9, 0.54, 6.6, 4.5, 4);
  for (const x of [-3.3, 3.3]) post(tin, x, -9, 0.54, 4.5, 4);
  block(black, 0, -14.5, 1.54, 7, 3.5, 2);
  for (const x of [-2.4, 0, 2.4]) block(tin, x, -17, 2.34, 1, 1.5, 0.4);
  for (const [x, color] of [
    [-4, 'D13D27'],
    [4, '6BBA58'],
  ] as const) {
    block(color, x, -18.95, 2.04, 2.4, 1.4, 1);
  }
  block(black, 0, -23.9, 1.27, 10.16, 2.54, 2.54);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    block(gold, x, -26.35, 1.27, 0.64, 10.7, 0.64);
    block(tin, x, -21.32, 3.02, 0.64, 0.64, 2.86);
    post(tin, x, -21.32, 4.32, 1.5, 0.36);
  }
  // Underside RTC crystal, passives and pin-one stripe.
  block(tin, 0, -8, 4.94, 1.9, 6.4, 1.6);
  for (const y of [-15, -12, 7, 11, 15, 19])
    for (const x of [-3.5, 3.5]) {
      block(y === 7 || y === 15 ? black : 'BE926C', x, y, 4.54, 1.5, 1.2, 0.8);
      for (const side of [-1, 1]) block(tin, x + side * 1.0, y, 4.54, 0.5, 1.2, 0.8);
    }
  block(white, 0, 19, 4.155, 1.9, 0.45, 0.03);
  geo.push('Save "enclosure.step";', '');
  const bytes = await runModelCadStep(geo.join('\n'));
  return styleSolids(bytes, colors);
}

// AP214 appearance is separate from the OCC volumes. Fail closed if OCC changes
// the representation layout rather than assigning a material to the wrong part.
function styleSolids(raw: Buffer, colors: string[]) {
  const source = raw
    .toString('ascii')
    .replaceAll('\r\n', '\n')
    .replace(/'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d'/, "'2026-12-22T00:00:00'");
  const items = [
    ...source.matchAll(/ADVANCED_BREP_SHAPE_REPRESENTATION\('',\(#\d+,(#\d+)\),(#\d+)\);/g),
  ];
  assert.equal(items.length, colors.length);
  let next = Number([...source.matchAll(/^#(\d+) = /gm)].at(-1)![1]);
  const lines: string[] = [];
  const emit = (s: string) => {
    lines.push('#' + ++next + ' = ' + s + ';');
    return '#' + next;
  };
  const styles = new Map<string, string>();
  for (const [i, [, solid, context]] of items.entries()) {
    const hex = colors[i];
    if (!styles.has(hex)) {
      const rgb = hex.match(/../g)!.map((x) => (parseInt(x, 16) / 255).toFixed(6));
      const c = emit("COLOUR_RGB(''," + rgb.join(',') + ')');
      const fill = emit("FILL_AREA_STYLE_COLOUR(''," + c + ')');
      const area = emit("FILL_AREA_STYLE('',(" + fill + '))');
      const surface = emit('SURFACE_STYLE_FILL_AREA(' + area + ')');
      const side = emit("SURFACE_SIDE_STYLE('',(" + surface + '))');
      const usage = emit('SURFACE_STYLE_USAGE(.BOTH.,' + side + ')');
      styles.set(hex, emit('PRESENTATION_STYLE_ASSIGNMENT((' + usage + '))'));
    }
    const item = emit("STYLED_ITEM('',(" + styles.get(hex) + '),' + solid + ')');
    emit(
      "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(" + item + '),' + context + ')',
    );
  }
  return Buffer.from(
    source
      .replace(
        'ISO-10303-21;',
        'ISO-10303-21;\n/* OpenPE contributors 2026 | CERN-OHL-S-2.0 | STM32 Blue Pill fit model | See NOTICE.txt */',
      )
      .replace('ENDSEC;\nEND-ISO', lines.join('\n') + '\nENDSEC;\nEND-ISO'),
  );
}
