import assert from 'node:assert/strict';
import { child, children, num, type SExpr, val } from '../../../lib/kicad/sexpr';
import { ref } from '../shared/kicad';

// Coilcraft PL160, document 1072-2. The land pattern uses the package
// centre, with different offsets for the primary and secondary contacts.
export const pl160 = { width: 23.37, depth: 20.83, height: 9.14 };

export function forwardTransformerOutline(board: SExpr) {
  const transformer = children(board, 'footprint').find((fp) => ref(fp) === 'T1')!;
  assert.ok(val(transformer).endsWith(':PL160X9-102L'));
  for (const [layer, margin] of [
    ['F.Fab', 0],
    ['F.CrtYd', 0.25],
  ] as const) {
    const rect = children(transformer, 'fp_rect').find((r) => val(child(r, 'layer')) === layer)!;
    for (const [key, sign] of [
      ['start', -1],
      ['end', 1],
    ] as const) {
      const point = child(rect, key)!;
      assert.deepEqual(point.slice(1).map(Number), [sign * 12, sign * 10.75]);
      point[1] = String(sign * (pl160.width / 2 + margin));
      point[2] = String(sign * (pl160.depth / 2 + margin));
    }
  }
}

// A mechanical fit model. Only the envelope, contacts and seating plane
// follow the drawing. The lamination detail and core split are illustrative.
export function forwardTransformerSolids(
  fp: SExpr,
  solid: (tint: string, type: string, ...dimensions: number[]) => void,
) {
  const { width, depth, height } = pl160;
  const core = 14.8;
  const ledge = (width - core) / 2;
  const level = 1.25;
  const top = 6.5;
  const pin = 'BDC4C9';
  const pads = children(fp, 'pad');
  assert.equal(pads.length, 11);
  for (const pad of pads) {
    const at = child(pad, 'at');
    const x = num(at),
      y = -num(at, 2);
    const primary = Number(val(pad)) <= 6;
    assert.equal(x, primary ? -10.41 : 9.91);
    const r = (primary ? 1.27 : 2.03) / 2;
    solid(pin, 'Cylinder', x, y, 0, 0, 0, level, r);
    solid(pin, 'Cylinder', x, y, top, 0, 0, 0.22, r);
  }
  // The carrier stops at the ferrite on both sides. No winding volume
  // crosses the core and the exposed end faces never coincide.
  for (const x of [-width / 2, core / 2]) {
    for (const [z, end, tint] of [
      [level, 2.05, 'A77924'],
      [2.05, 2.25, 'D6A74C'],
      [2.25, 5.55, '795626'],
      [5.55, 5.75, 'D6A74C'],
      [5.75, top, 'AF8428'],
    ] as const)
      solid(tint, 'Box', x, -9.35, z, ledge, 18.7, end - z);
  }
  solid('33383D', 'Box', -core / 2, -depth / 2, 0.25, core, depth, 4.25);
  solid('25292D', 'Box', -core / 2, -depth / 2, 4.5, core, depth, height - 4.56);
  solid('EEE6CC', 'Cylinder', -5.3, 8.25, height - 0.06, 0, 0, 0.06, 0.56);
}
