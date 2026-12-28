import test from 'node:test';
import assert from 'node:assert/strict';
import { createPart, emptyCircuit, pinPositions, uid } from '../../lib/circuit';
import { ownProjectData } from '../../lib/project/immutable';
import { projectNetGroups } from '../../lib/project/net-groups';
import { schematicConnectivity } from '../../lib/schematic/connectivity';

test('long and local wires meet only at anchors and trace each contact in sheet order', () => {
  const circuit = emptyCircuit();
  circuit.wires = [
    { id: 'horizontal', a: { x: -3000, y: 0 }, b: { x: 3000, y: 0 } },
    { id: 'vertical', a: { x: 0, y: -2 }, b: { x: 0, y: 2 } },
    { id: 'diagonal', a: { x: -250, y: 250 }, b: { x: 250, y: -250 } },
  ];
  assert.equal(projectNetGroups(circuit).length, 3);
  circuit.junctions = [{ id: 'J', x: 0, y: 0 }];
  circuit.labels = [{ id: 'L', text: 'N', x: 0, y: 0 }];
  assert.deepEqual(projectNetGroups(circuit), [
    { wires: [0, 1, 2], junctions: [0], labels: [0], pins: [] },
  ]);
  const hits: string[] = [];
  schematicConnectivity([{ circuit, name: 'Root' }], undefined, {
    link() {},
    coincident() {},
    contact(wire, index) {
      if (index >= 2 * circuit.wires.length) hits.push(wire.id);
    },
  });
  const ids = circuit.wires.map((wire) => wire.id);
  assert.deepEqual(hits, [...ids, ...ids]);
});

function fixture() {
  const circuit = emptyCircuit();
  const part = createPart(circuit, 'R', 10.16, 10.16);
  circuit.parts.push(part);
  const pins = pinPositions(part, circuit.libraries[part.libId]);
  circuit.wires = [{ id: uid(), a: pins[0], b: pins[1] }];
  circuit.labels = [{ id: uid(), ...pins[0], text: 'NET' }];
  circuit.junctions = [{ id: uid(), ...pins[1] }];
  return circuit;
}

test('owned grouping reuses exact circuit geometry without exposing mutable cache containers', () => {
  const circuit = ownProjectData(fixture());
  const expected = projectNetGroups(structuredClone(circuit));
  const groups = projectNetGroups(circuit);
  assert.deepEqual(groups, expected);
  for (const group of groups) {
    group.wires.push(999);
    group.junctions.length = 0;
    group.labels.reverse();
    group.pins.push('poison');
  }
  groups.length = 0;
  assert.deepEqual(projectNetGroups(circuit), expected);

  const moved = ownProjectData({
    ...circuit,
    parts: circuit.parts.map((part) => ({ ...part, x: part.x + 100 })),
  });
  assert.equal(moved.wires, circuit.wires);
  assert.equal(moved.junctions, circuit.junctions);
  assert.deepEqual(projectNetGroups(moved), projectNetGroups(structuredClone(moved)));
  assert.notDeepEqual(projectNetGroups(moved), expected);
  assert.deepEqual(projectNetGroups(circuit), expected);
});

test('caller freezing never certifies mutable grouping geometry or embedded pin definitions', () => {
  const circuit = fixture();
  Object.freeze(circuit);
  const before = projectNetGroups(circuit);
  circuit.parts[0].x += 100;
  assert.notDeepEqual(projectNetGroups(circuit), before);
  assert.deepEqual(projectNetGroups(circuit), projectNetGroups(structuredClone(circuit)));
  circuit.labels[0].text = 'OTHER';
  assert.deepEqual(projectNetGroups(circuit), projectNetGroups(structuredClone(circuit)));
});
