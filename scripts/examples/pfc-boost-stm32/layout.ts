// SPDX-License-Identifier: CERN-OHL-S-2.0
import assert from 'node:assert/strict';
import { child, children, copySExpr, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { customPackage, field, ref, uuid } from '../shared/kicad';
import { coord, identity, mm, stroke, type XY } from '../power/drawings';

const relay = 'Songle_SRD-12VDC-SL-C';
export const relaySheet =
  'https://s3.amazonaws.com/snapeda/datasheet/SRD-12VDC-SL-C_Songle_Relay.pdf';
const film = 'ECWFA2J105J_26x11.1mm_P22.50mm';
const coil = '1422514C_D31.1mm_P28.70mm';
const resistor = 'AC05_D7.5x18mm_P25.40mm';
export const pfcPackages: Record<string, string> = {
  C11: film,
  C12: film,
  L1: coil,
  R1: resistor,
  K1: relay,
  K2: relay,
};
export const pfcModels = [film, coil, resistor, relay];
export const pfcLibrary = 'OpenPE_PFC';

function fitRelay(fp: SExpr) {
  // Dimensions from the SRD Form C bottom view, reflected to F.Cu.
  // The existing fan-outs land within 0.071 mm of the new drill centres.
  const points: Record<string, XY> = {
    '1': [0, 0],
    '2': [2, 6],
    '3': [14.2, 6],
    '4': [14.2, -6],
    '5': [2, -6],
  };
  assert.equal(val(fp), 'Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C');
  fp[1] = quote(pfcLibrary + ':' + relay);
  child(fp, 'descr')![1] = quote('Songle SRD, 12 V DC coil, Form C');
  child(fp, 'tags')![1] = quote('Songle relay SRD SPDT');
  const pads = children(fp, 'pad');
  assert.equal(pads.length, 5);
  for (const pad of pads) {
    const [x, y] = points[val(pad)];
    const at = child(pad, 'at')!;
    assert.ok(Math.hypot(num(at) - x, num(at, 2) - y) < 0.071);
    at.splice(1, 2, mm(x), mm(y));
    child(pad, 'drill')![1] = '1.3';
  }
  for (const line of children(fp, 'fp_line')) {
    const layer = val(child(line, 'layer'));
    const [left, right, h] =
      layer === 'F.SilkS'
        ? [-1.75, 17.75, 7.95]
        : layer === 'F.CrtYd'
          ? [-1.9, 17.9, 8.1]
          : [-1.6, 17.6, 7.8];
    for (const kind of ['start', 'end']) {
      const point = child(line, kind)!;
      const [x, y] = coord(point);
      if (x <= -1.3) point[1] = mm(left);
      if (x >= 18.3) point[1] = mm(right);
      if (Math.abs(y) >= 7.7) point[2] = mm(Math.sign(y) * h);
    }
  }
  child(fp, 'model')![1] = quote('${KIPRJMOD}/models/' + relay + '.step');
}

function fitFootprint(fp: SExpr, name: string) {
  if (name === relay) return fitRelay(fp);
  const key = uuid(fp);
  const inductive = name === coil,
    axial = name === resistor;
  const center = inductive ? 0 : axial ? 12.7 : 11.25;
  const size: XY = inductive ? [31.1, 31.1] : axial ? [18, 7.5] : [26, 11.1];
  const point = (item: SExpr, x: number, y: number, angle?: number) => {
    const pos = child(item, 'at')!;
    pos.splice(1, 2, mm(x), mm(y));
    if (angle !== undefined) pos[3] = mm(angle);
  };
  fp[1] = quote(pfcLibrary + ':' + name);
  if (inductive) point(fp, 130.6, 61.975);
  else if (axial) point(fp, 151.25, 107.215);
  else point(fp, 200.01223, num(child(fp, 'at'), 2));
  for (const k of ['fp_text', 'fp_rect', 'fp_line', 'descr', 'tags'])
    for (const item of children(fp, k)) fp.splice(fp.indexOf(item), 1);
  const spec = inductive
    ? 'Murata 1422514C radial bobbin inductor'
    : axial
      ? 'Vishay AC05 wirewound resistor'
      : 'Panasonic ECWFA2J105J radial film capacitor';
  fp.splice(fp.indexOf(child(fp, 'at')!) + 1, 0, ['descr', quote(spec)]);
  point(field(fp, 'Reference'), center, 0, axial ? 90 : 0);
  point(field(fp, 'Value'), center, 2, axial ? 90 : 0);
  const [p, q] = children(fp, 'pad');
  assert.equal(val(p), '1');
  assert.equal(val(q), '2');
  point(p, inductive ? -14.35 : 0, 0);
  point(q, inductive ? 14.35 : axial ? 25.4 : 22.5, 0);
  if (inductive) for (const pad of [p, q]) child(pad, 'drill')![1] = '1.3';
  for (const [suffix, margin, width] of [
    ['Fab', 0, 0.1],
    ['CrtYd', 0.25, 0.05],
    ['SilkS', 0.11, 0.12],
  ] as const) {
    const edge =
      inductive && suffix === 'CrtYd'
        ? 16.15
        : axial && suffix === 'CrtYd'
          ? 14.2
          : size[0] / 2 + margin;
    const y = size[1] / 2 + margin;
    const styles: SExpr = [
      stroke(width),
      ['fill', 'no'],
      ['layer', quote('F.' + suffix)],
      identity(key + ':' + suffix),
    ];
    if (inductive && suffix !== 'CrtYd') {
      // Break the silkscreen at the two lead exits.
      if (suffix === 'Fab')
        fp.push(['fp_circle', ['center', '0', '0'], ['end', mm(edge), '0'], ...styles]);
      else
        for (const side of [1, -1]) {
          const x = +Math.sqrt(edge ** 2 - 2.54 ** 2).toFixed(6);
          fp.push([
            'fp_arc',
            ['start', mm(-x), mm(side * 2.54)],
            ['mid', '0', mm(side * edge)],
            ['end', mm(x), mm(side * 2.54)],
            stroke(width),
            ['layer', quote('F.SilkS')],
            identity(key + ':arc:' + side),
          ]);
        }
    } else
      fp.push([
        'fp_rect',
        ['start', mm(center - edge), mm(-y)],
        ['end', mm(center + edge), mm(y)],
        ...styles,
      ]);
  }
  const model = child(fp, 'model')!;
  model[1] = quote('${KIPRJMOD}/models/' + name + '.step');
  for (const k of ['offset', 'rotate']) child(child(model, k)!, 'xyz')!.splice(1, 3, '0', '0', '0');
}

// Reroute only the old pad fan-outs. Identify every segment by both original
// endpoints before replacing it. The first leg retains its upstream UUID.
function leads(board: SExpr) {
  const byStart = new Map<string, SExpr[]>();
  const key = (a: XY, b: XY) => [...a, ...b].join(',');
  for (const s of children(board, 'segment')) {
    const k = key(coord(child(s, 'start')!), coord(child(s, 'end')!));
    byStart.set(k, [...(byStart.get(k) ?? []), s]);
  }
  function change(a: XY, b: XY, ...path: XY[]) {
    const items = byStart.get(key(a, b));
    assert.equal(items?.length, 1, key(a, b));
    const original = items![0];
    byStart.delete(key(a, b));
    board.splice(board.indexOf(original), 1);
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1],
        [u, v] = path[i];
      assert.ok(
        (x !== u || y !== v) && (x === u || y === v || mm(Math.abs(u - x)) === mm(Math.abs(v - y))),
        key(a, b),
      );
      const segment = copySExpr(original);
      child(segment, 'start')!.splice(1, 2, mm(x), mm(y));
      child(segment, 'end')!.splice(1, 2, mm(u), mm(v));
      if (i > 1)
        segment.splice(
          segment.indexOf(child(segment, 'uuid')!),
          1,
          identity(uuid(original) + ':lead:' + i),
        );
      board.push(segment);
    }
  }
  // The new inductor has a diametric lead pair. Keep the 2 mm path to Q3.
  change([145.6, 71.8], [145.6, 66.2375]);
  change([145.6, 66.2375], [149.8625, 61.975], [144.95, 61.975], [149.8625, 61.975]);
  change(
    [141.95, 64.65],
    [147.6125, 58.9875],
    [141.95, 60.65],
    [143.6125, 58.9875],
    [147.6125, 58.9875],
  );
  change([141.95, 74.35], [141.95, 64.65], [141.95, 74.35], [141.95, 60.65]);
  change([137.95, 59.45], [145.6, 51.8], [137.95, 59.45], [130.3, 51.8]);
  change([145.6, 51.8], [124.7, 51.8], [130.3, 51.8], [124.7, 51.8]);
  change([123.2, 53.3], [109.7, 53.3], [123.2, 53.3], [116.25, 53.3], [109.7, 53.3]);
  const tap = children(board, 'segment').find(
    (s) => coord(child(s, 'start')!).join() === '116.25,53.3',
  )!;
  const branch = copySExpr(tap);
  child(branch, 'end')!.splice(1, 2, '116.25', '61.975');
  branch.splice(branch.indexOf(child(branch, 'uuid')!), 1, identity(uuid(tap) + ':winding'));
  board.push(branch);
  // Keep the rectifier-side pad fixed, moving the relay-side landing upward.
  change([151.25, 127.535], [151.25, 118.05]);
  change(
    [151.25, 118.05],
    [137.95, 104.75],
    [151.25, 107.215],
    [149.25, 109.215],
    [142.415, 109.215],
    [137.95, 104.75],
  );

  // The two DC-link capacitors share a centreline. Retain the original
  // attachment to the C17 pads and the sensor taps on both copper layers.
  const x = 200.01223,
    p = 177.51223,
    y = 52.823676,
    h = 64.577299;
  change(
    [201.23723, 73.823676],
    [201.23723, 52.848676],
    [201.23723, 73.823676],
    [x, 72.598676],
    [x, h],
    [x, y],
  );
  change([201.23723, 52.848676], [201.26223, y]);
  change([201.26223, y], [198.138554, 49.7], [x, y], [196.888554, 49.7]);
  change([198.138554, 49.7], [175.6, 49.7], [196.888554, 49.7], [175.6, 49.7]);
  change([201.039529, 64.8], [201.26223, h], [199.789529, 64.8], [x, h]);
  change([192.6, 64.8], [201.039529, 64.8], [192.6, 64.8], [199.789529, 64.8]);
  change(
    [198.276323, 55.365417],
    [200.334583, 55.365417],
    [198.276323, 55.365417],
    [x, 53.62951],
    [x, y],
  );
  change([200.334583, 55.365417], [201.26223, 54.43777]);
  change([201.26223, 54.43777], [201.26223, y]);
  change([176.26223, y], [176.26223, 58.8], [p, y], [p, 58.8]);
  change([176.26223, 58.8], [176.26223, h], [p, 58.8], [p, h]);
  change([176.877299, h], [176.26223, h]);
  change(
    [186.123676, 73.823676],
    [176.877299, h],
    [186.23723, 73.823676],
    [186.23723, 73.302299],
    [p, h],
  );
  change([186.23723, 73.823676], [186.123676, 73.823676]);
  change([175.71223, 58.25], [176.26223, 58.8], [176.96223, 58.25], [p, 58.8]);
  change([165.6625, 58.25], [175.71223, 58.25], [165.6625, 58.25], [176.96223, 58.25]);
  change([172.7, 68.3], [176.26223, 64.73777], [172.7, 68.3], [173.789529, 68.3], [p, h]);
  change([176.26223, 64.73777], [176.26223, h]);
  change([176.26223, 54.26223], [177.365417, 55.365417]);
  change([177.365417, 55.365417], [178.576323, 55.365417]);
  change([176.26223, y], [176.26223, 54.26223], [p, y], [p, 54.301324], [178.576323, 55.365417]);
  // Tie the socket reference and D3 return directly across the refilled
  // zone. The stitching via clears both SMD solder lands.
  const copper = (key: string, layer: string, a: XY, b: XY): SExpr => [
    'segment',
    ['start', ...a.map(mm)],
    ['end', ...b.map(mm)],
    ['width', '0.5'],
    ['layer', quote(layer)],
    ['net', quote('GND_311V')],
    identity('PFC:return:' + key),
  ];
  const via: XY = [158.8, 80.25];
  board.push(
    copper('D3', 'B.Cu', [160.0625, 80.25], via),
    copper('J5a', 'F.Cu', [160.56, 79.245], [159.805, 79.245]),
    copper('J5b', 'F.Cu', [159.805, 79.245], via),
    [
      'via',
      ['at', ...via.map(mm)],
      ['size', '0.7'],
      ['drill', '0.35'],
      ['layers', quote('F.Cu'), quote('B.Cu')],
      ['net', quote('GND_311V')],
      identity('PFC:return:via'),
    ],
  );
}

export function fitPfcParts(board: SExpr, data: Map<string, string>) {
  for (const fp of children(board, 'footprint')) {
    const id = ref(fp),
      name = pfcPackages[id];
    if (!name) continue;
    fitFootprint(fp, name);
    if (id !== 'C12' && id !== 'K2') customPackage(data, 'pfc-boost-stm32', fp);
  }
  leads(board);
}
