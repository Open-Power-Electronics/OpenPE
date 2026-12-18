import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProject } from '../lib/project';
import { modelCadFromProject, type ModelCadObject } from '../lib/model-cad';
import { extrudeModelCadSketch } from '../lib/model-cad-sketch';
import {
  editedGeometry,
  geometryChoices,
  geometryDraft,
  geometryAt,
  hexagonContours,
  solidSketch,
  replaceSketch,
} from '../components/model-cad-parameters';

const sample = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
const bodies = modelCadFromProject(sample)!.objects;
const pillar = bodies.find((o) => o.name === 'Cover 3 pillar')!;
function extrusion(
  body: ModelCadObject,
  sketch: ReturnType<typeof solidSketch>,
  distance = sketch.size.z,
) {
  return extrudeModelCadSketch({
    id: body.id,
    name: body.name,
    material: body.material,
    opacity: body.opacity,
    plane: 'XY',
    direction: 'symmetric',
    distance,
    origin: { x: 0, y: 0, z: 0 },
    contours: sketch.contours,
  });
}

test('Every EMC solid and operand retains its exact native shape and pose through Properties and Sketch', () => {
  assert.equal(bodies.length, 33);
  for (const body of bodies) {
    const original = JSON.stringify(body);
    for (const { value: path } of geometryChoices(body)) {
      assert.deepEqual(editedGeometry(body, geometryDraft(body, path)), body);
      const sketch = solidSketch(body, path);
      const next = replaceSketch(body, sketch, extrusion(body, sketch));
      assert.equal(JSON.stringify(next), original, body.name + ' ' + path);
      assert.equal(JSON.stringify(body), original);
    }
  }
});

test('Cover 3 pillar reopens as a hexagonal face with a round bore and retains its through cut', () => {
  const sketch = solidSketch(pillar);
  assert.deepEqual(
    sketch.contours.map((c) => [c.operation, c.profile.kind, c.size.y]),
    [
      ['union', 'polygon', 5.5],
      ['difference', 'circle', 2.5],
    ],
  );
  const next = replaceSketch(pillar, sketch, extrusion(pillar, sketch, 40));
  assert.deepEqual(
    next.boolean!.operands.map((o) => o.shape.size.z),
    [40, 42],
  );
  const draft = geometryDraft(pillar);
  draft.values.height = '40';
  assert.deepEqual(editedGeometry(pillar, draft), next);
  assert.deepEqual(next.position, pillar.position);
  assert.equal(next.id, pillar.id);
  const blind = structuredClone(pillar);
  blind.boolean!.operands[1].shape.size.z = 20;
  assert.equal(solidSketch(blind).path, '0');
  assert.equal(solidSketch(blind).contours.length, 1);
});

test('Pillar dimensions in Geometry match a redrawn section and preserve cutter overrun', () => {
  const before = structuredClone(pillar);
  const sketch = solidSketch(pillar);
  const draft = geometryDraft(pillar);
  assert.equal(draft.values.bore, '2.5');
  draft.values.width = '6.5';
  draft.values.bore = '3.2';
  draft.values.height = '38';
  const revised = { ...sketch, contours: hexagonContours(6.5, 3.2) };
  const expected = replaceSketch(pillar, sketch, extrusion(pillar, revised, 38));
  const actual = editedGeometry(pillar, draft);
  assert.deepEqual(actual, expected);
  assert.equal(actual.boolean!.operands[1].shape.size.z, 40);
  assert.deepEqual(solidSketch(actual).contours, revised.contours);
  draft.values.bore = '6.5';
  assert.throws(() => editedGeometry(pillar, draft), /Bore diameter/);
  assert.deepEqual(pillar, before);
});

test('Rectangular and round sections resize their centered through bores with the stock', () => {
  for (const kind of ['rectangle', 'circle'] as const) {
    const sketch = solidSketch(pillar);
    sketch.contours[0] = {
      operation: 'union',
      position: { x: 0, y: 0 },
      profile: { kind },
      size: { x: 12, y: kind === 'circle' ? 12 : 8 },
    };
    const body = extrusion(pillar, sketch, 20);
    const draft = geometryDraft(body);
    draft.values.length = '14';
    draft.values.width = '7';
    draft.values.bore = '4';
    const next = editedGeometry(body, draft);
    assert.deepEqual(next.size, { x: 14, y: kind === 'circle' ? 14 : 7, z: 20 });
    assert.deepEqual(next.boolean!.operands[0].shape.size, next.size);
    assert.deepEqual(next.boolean!.operands[1].shape.size, { x: 4, y: 4, z: 20 });
    assert.equal(next.id, body.id);
  }
});

test('Native off-centre sketch cutouts reopen together with their original analytic profiles', () => {
  const source = solidSketch(pillar);
  source.contours[1].position.x = 0.25;
  const shape = extrusion(pillar, source);
  const reopened = solidSketch(shape);
  assert.equal(reopened.path, '');
  assert.deepEqual(reopened.contours, source.contours);
  const changed = replaceSketch(shape, reopened, extrusion(shape, reopened, 45));
  assert.deepEqual(
    changed.boolean!.operands.map((item) => item.shape.size.z),
    [45, 45],
  );
  assert.equal(changed.boolean!.operands[1].position.x, 0.25);
});

test('Local profile edits respect rotations and leave other Boolean operands intact', () => {
  const body = structuredClone(pillar);
  const tool = geometryAt(body, '1');
  tool.rotation.z = 90;
  const sketch = solidSketch(body, '1');
  sketch.contours[0].position.x = 1;
  const next = replaceSketch(body, sketch, extrusion(body, sketch));
  assert.deepEqual(geometryAt(next, '0'), geometryAt(body, '0'));
  assert.ok(Math.abs(geometryAt(next, '1').position.x) < 1e-8);
  assert.equal(geometryAt(next, '1').position.y, 1);
  assert.equal(geometryAt(body, '1').position.y, 0);
});
