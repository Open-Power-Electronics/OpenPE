import test from 'node:test';
import assert from 'node:assert/strict';
import { createPart, emptyCircuit, parseCircuit, serializeCircuit } from '../lib/circuit';
import { symbolFieldTransform } from '../lib/library';
import { child, children, val } from '../lib/sexpr';

test('new symbol fields export upright; native fields use KiCad sheet orientation after rotation and mirroring', () => {
  const c = emptyCircuit();
  const p = createPart(c, 'R', 50.8, 50.8);
  c.parts.push(p);
  const at = { x: 12.7, y: 25.4 };
  for (const rotation of [0, 90, 180, 270]) {
    for (const mirror of [undefined, 'x', 'y'] as const) {
      p.rotation = rotation;
      p.mirror = mirror;
      const saved = parseCircuit(serializeCircuit(c)).parts[0];
      for (const name of ['Reference', 'Value'] as const) {
        assert.equal(symbolFieldTransform(p, name, at), undefined);
        assert.equal(symbolFieldTransform(saved, name, at), undefined);
        const property = children(saved.raw!, 'property').find((f) => val(f) === name)!;
        for (const angle of [0, 90]) {
          child(property, 'at')![3] = String(angle);
          const vertical = (angle + rotation) % 180 === 90;
          assert.equal(
            symbolFieldTransform(saved, name, at),
            vertical ? 'rotate(-90 12.7 25.4)' : undefined,
          );
        }
      }
    }
  }
});
