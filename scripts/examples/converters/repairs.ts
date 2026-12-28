import assert from 'node:assert/strict';
import { child, children, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { field, ref, uuid } from '../shared/kicad';

export function repairBuck(board: SExpr) {
  // VIN doubled back along an existing segment. The SW via ended in empty
  // space on B.Cu. Its front pad and tail were entirely inside the SW pour.
  for (const id of [
    '6bb71e96-eb23-4a49-bc8e-a4f5ce150ac3',
    'f4c900bf-35a6-4112-9771-33faf683660d',
  ]) {
    const item = board.filter(Array.isArray).find((t) => uuid(t) === id);
    assert.ok(item);
    board.splice(board.indexOf(item), 1);
  }
  const marking = children(board, 'gr_text').find((t) => val(t).trim() === '120W')!;
  marking[1] = quote('12 V');
  // Q3 has a mask-only comb. The 4.41 x 3.75 mm window and four
  // 0.6 x 0.8 mm fingers exactly tile its outline. Copper is unchanged.
  const q3 = children(board, 'footprint').find((t) => ref(t) === 'Q3')!;
  const mask = children(q3, 'pad').find((p) => p[3] === 'custom')!;
  assert.deepEqual(child(mask, 'layers'), ['layers', quote('F.Mask')]);
  const windows = [
    [0, -0.65, 4.41, 3.75],
    ...[-1.905, -0.635, 0.635, 1.905].map((x) => [x, -2.925, 0.6, 0.8]),
  ];
  q3.splice(
    q3.indexOf(mask),
    1,
    ...windows.map(([x, y, w, h], i) => [
      'pad',
      '""',
      'smd',
      'rect',
      ['at', String(x), String(y)],
      ['size', String(w), String(h)],
      ['layers', quote('F.Mask')],
      ['uuid', quote(nativeIdentity('lm5116-buck:Q3-mask:' + i))],
    ]),
  );
  // Stitch the C7/R3 return island to the back ground plane.
  board.push([
    'via',
    ['at', '136', '69.5'],
    ['size', '0.6'],
    ['drill', '0.3'],
    ['layers', quote('F.Cu'), quote('B.Cu')],
    ['net', quote('GND')],
    ['uuid', quote(nativeIdentity('lm5116-buck:C7-return'))],
  ]);
  for (const zone of children(board, 'zone'))
    if (val(child(zone, 'net')) === 'GND')
      child(child(zone, 'fill')!, 'island_removal_mode')![1] = '0';
  for (const f of children(board, 'footprint'))
    if (['D1', 'D2'].includes(ref(f))) {
      const size = child(child(child(field(f, 'Reference'), 'effects')!, 'font')!, 'size')!;
      size[1] = size[2] = '0.8';
    }
}

export function repairSepic(board: SExpr) {
  // Refill the legacy zones from their declared polygon vertices.
  for (const zone of children(board, 'zone')) {
    const fill = child(zone, 'fill');
    if (!fill || !child(fill, 'smoothing')) continue;
    assert.equal(val(child(fill, 'radius')), '0.1');
    for (const key of ['smoothing', 'radius']) fill.splice(fill.indexOf(child(fill, key)!), 1);
  }
  for (const f of children(board, 'footprint')) {
    const name = ref(f);
    if (name === 'RV3') child(field(f, 'Value'), 'layer')![1] = quote('F.Fab');
    for (const line of children(f, 'fp_line')) {
      const layer = val(child(line, 'layer'));
      const a = child(line, 'start')!,
        b = child(line, 'end')!;
      if (name === 'F1' && layer === 'F.CrtYd') {
        // Enclose the full 6 mm square pads as well as the fuse clips.
        for (const p of [a, b]) {
          p[1] = String(Math.sign(num(p)) * 12.25);
          if (Math.abs(num(p, 2)) === 1.95) p[2] = '0';
        }
      }
      if ((name === 'R3' || name === 'R4') && layer === 'F.SilkS') {
        a[1] = '-0.5';
        b[1] = '0.5';
      }
    }
  }
}
