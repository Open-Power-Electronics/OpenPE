import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPart,
  emptyCircuit,
  pinPositions,
  uid,
  type Circuit,
  type Part,
} from '../../lib/circuit';
import { componentTagGroups, taggedSymbolColors } from '../../lib/component-tags';
import { schematicNetIndex } from '../../lib/schematic/net-highlight';
import { schematicPCBNets } from '../../lib/pcb/sync';
import { defaultSchematicLayers } from '../../lib/schematic/layers';
import { visibleSchematicIds, visibleSchematicWireTargetIds } from '../../lib/schematic/view';
import { selectableSchematicIds } from '../../lib/schematic/selection-filters';

function terminal(circuit: Circuit, x: number, ref: string) {
  const part = createPart(circuit, 'R', x, 0);
  part.ref = ref;
  const [pin] = pinPositions(part, circuit.libraries[part.libId]);
  part.x += x - pin.x;
  part.y -= pin.y;
  circuit.parts.push(part);
  return part;
}

function tagged(index: ReturnType<typeof schematicNetIndex>, parts: Part[], members: Part[]) {
  const color = '#ff00cc';
  const groups = componentTagGroups(parts, [
    { id: 'group', name: 'Group', color, componentIds: members.map((part) => part.id) },
  ]);
  return index.tagged(taggedSymbolColors(groups, groups.tags[0]), groups.owners, color);
}

test('Schematic Nets follow real crossings, tags stop at the tee inside a longer wire', () => {
  const circuit = emptyCircuit();
  const left = terminal(circuit, 0, 'R1');
  const middle = terminal(circuit, 10, 'R2');
  const right = terminal(circuit, 20, 'R3');
  const main = { id: uid(), a: { x: 20, y: 0 }, b: { x: 0, y: 0 } };
  const branch = { id: uid(), a: { x: 10, y: 0 }, b: { x: 10, y: -10 } };
  const crossing = { id: uid(), a: { x: 5, y: -10 }, b: { x: 5, y: 10 } };
  circuit.wires.push(main, branch, crossing);
  circuit.junctions.push({ id: uid(), x: 10, y: 0 });
  circuit.labels.push({ id: uid(), text: 'SENSE', ...branch.b });
  const before = structuredClone(circuit);
  const pages = [{ name: 'Root', circuit }];
  const index = schematicNetIndex(pages);
  const net = index.whole(index.nets.find((n) => n.name === 'SENSE')!.id);
  assert.deepEqual([...net.wires], [main.id, branch.id]);
  assert.equal(net.color, undefined);
  assert.ok(net.markers.has(circuit.labels[0].id));
  assert.ok(net.symbols.has(right.id));
  const hiddenConnections = index.hiddenConnections(new Set([net.net!]));
  const display = { ...defaultSchematicLayers, hiddenConnections };
  for (const visible of [visibleSchematicIds, visibleSchematicWireTargetIds, selectableSchematicIds]) {
    const ids = visible(circuit, display);
    assert.ok(!ids.has(main.id) && !ids.has(branch.id));
    assert.ok(!ids.has(circuit.labels[0].id) && !ids.has(circuit.junctions[0].id));
    assert.ok(ids.has(crossing.id) && ids.has(right.id));
    assert.ok(visible(circuit, defaultSchematicLayers).has(main.id));
  }
  const result = tagged(index, circuit.parts, [left, middle]);
  assert.deepEqual([...result.wires.keys()], [main.id]);
  assert.deepEqual(result.wires.get(main.id)![0].slice().sort(), [0.5, 1]);
  assert.deepEqual([...result.markers], [circuit.junctions[0].id]);
  assert.equal(tagged(index, circuit.parts, [left]).wires.size, 0);
  assert.deepEqual(circuit, before);
  circuit.junctions.push({ id: uid(), x: 5, y: 0 });
  const joined = schematicNetIndex(pages);
  assert.equal(joined.nets.length, 1);
  assert.ok(joined.whole(joined.nets[0].id).wires.has(crossing.id));
});

test('Shared labels show only participating stubs, respecting sheet-local names', () => {
  const pages = [0, 1, 2].map((n) => {
    const circuit = emptyCircuit();
    terminal(circuit, 0, 'R' + n);
    circuit.wires.push({ id: uid(), a: { x: 0, y: 0 }, b: { x: 10, y: 0 } });
    circuit.labels.push({ id: uid(), text: 'DRV', x: 10, y: 0 });
    return { name: 'Sheet' + n, circuit };
  });
  const parts = pages.flatMap(({ circuit }) => circuit.parts);
  const members = [parts[0], parts[2]];
  const local = schematicNetIndex(pages);
  assert.equal(local.nets.length, 3);
  assert.equal(tagged(local, parts, members).wires.size, 0);
  for (const { circuit } of pages) circuit.labels[0].scope = 'global';
  const linked = schematicNetIndex(pages);
  assert.equal(linked.nets.length, 1);
  const all = linked.whole(linked.nets[0].id);
  assert.equal(all.wires.size, 3);
  const paths = tagged(linked, parts, members);
  assert.equal(paths.wires.size, 2);
  assert.equal(paths.markers.size, 2);
  assert.ok(!paths.wires.has(pages[1].circuit.wires[0].id));
  assert.ok(!paths.markers.has(pages[1].circuit.labels[0].id));
});

test('Unnamed schematic connections use the PCB sync name and isolated pins stay out', () => {
  const circuit = emptyCircuit();
  terminal(circuit, 0, 'R1');
  terminal(circuit, 10, 'R2');
  circuit.wires.push({ id: uid(), a: { x: 0, y: 0 }, b: { x: 10, y: 0 } });
  const index = schematicNetIndex([{ name: 'Root', circuit }]);
  assert.deepEqual(
    index.nets.map((n) => n.name),
    schematicPCBNets(circuit).map((n) => n.name),
  );
  assert.equal(index.nets.length, 1);
});

test('Repeated references do not make a virtual link between different symbols', () => {
  const circuit = emptyCircuit();
  terminal(circuit, 0, 'R1');
  terminal(circuit, 20, 'R1');
  for (const [x, text] of [
    [0, 'A'],
    [20, 'B'],
  ] as const) {
    circuit.labels.push({ id: uid(), text, x, y: 0 });
    circuit.wires.push({ id: uid(), a: { x, y: 0 }, b: { x, y: -4 } });
  }
  const index = schematicNetIndex([{ name: 'Root', circuit }]);
  assert.deepEqual(
    index.nets.map((n) => n.name),
    ['A', 'B'],
  );
  assert.equal(tagged(index, circuit.parts, circuit.parts).wires.size, 0);
});
