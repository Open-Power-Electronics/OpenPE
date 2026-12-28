import { createPart, pinPositions, uid, type Circuit, type Point } from '../../lib/circuit';

export function wire(d: Circuit, a: Point, b: Point) {
  const next = { id: uid(), a, b };
  d.wires.push(next);
  return next;
}

/** Place the electrical pin at the requested coordinate regardless of the symbol origin. */
export function portAt(d: Circuit, point: Point) {
  const part = createPart(d, 'Port', point.x, point.y);
  const pin = pinPositions(part, d.libraries[part.libId])[0];
  part.x += point.x - pin.x;
  part.y += point.y - pin.y;
  d.parts.push(part);
  return part;
}
