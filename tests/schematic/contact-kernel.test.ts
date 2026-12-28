import assert from 'node:assert/strict';
import test from 'node:test';
import { createPart, emptyCircuit, pinPositions, uid, type Point } from '../../lib/circuit';
import { installOpenPEKernel, schematicKernel } from '../../lib/kernel/runtime';
import { projectNetGroups, projectPhysicalNetGroups } from '../../lib/project/net-groups';
import { schematicConnectivity } from '../../lib/schematic/connectivity';
import { joinSchematicContacts } from '../../lib/schematic/contacts';
import { runSchematicERC } from '../../lib/schematic/erc';
import { schematicNetIndex } from '../../lib/schematic/net-highlight';
import { kernel } from '../fixtures/kernel';

const wire = (ax: number, ay: number, bx: number, by: number) => ({
  id: uid(),
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
});

function sheet(n: number) {
  const circuit = emptyCircuit();
  const part = createPart(circuit, 'R', 0, 0);
  part.ref = 'R' + n;
  circuit.parts.push(part);
  const [pin] = pinPositions(part, circuit.libraries[part.libId]);
  for (let i = 1; i <= 40; i++) circuit.wires.push(wire(20 * i, 50, 20 * i, 70));
  circuit.wires.push(
    wire(-4000, 0, 4000, 0),
    wire(3, -1, 3, 1),
    wire(-300, -300, 300, 300),
    wire(pin.x, pin.y, 0, 0),
    wire(0, 0, 0, 0),
  );
  circuit.labels.push(
    { id: uid(), text: 'SENSE', x: 3, y: 1 },
    { id: uid(), text: 'BUS', scope: 'global', x: 300, y: 300 },
  );
  if (n === 1) circuit.junctions.push({ id: uid(), x: 3, y: 0 });
  return { circuit, name: 'Page ' + n };
}

function observe(pages: ReturnType<typeof sheet>[], reenter?: () => void) {
  const trace: unknown[] = [];
  const topology = schematicConnectivity(pages, undefined, {
    coincident: (i, previous) => trace.push(['point', i, previous]),
    link: (a, b, name) => trace.push(['link', a, b, name]),
    contact(wire, i) {
      trace.push(['wire', wire.id, i]);
      reenter?.();
      reenter = undefined;
    },
  });
  const index = schematicNetIndex(pages);
  return {
    trace,
    roots: topology.points.map((_, i) => topology.root(i)),
    nets: index.nets.map(({ id }) => index.whole(id)),
    pins: index.pinNets(),
    grouped: pages.map(({ circuit }) => projectNetGroups(circuit)),
    physical: pages.map(({ circuit }) => projectPhysicalNetGroups(circuit)),
    erc: runSchematicERC(pages[0].circuit, {}, pages),
  };
}

function edges(unique: boolean, remaining: number) {
  const lines = [wire(-3000, 0, 3000, 0), wire(-1, 0, 1, 0), wire(-20, -20, 20, 20)];
  const firstPoint = unique ? 0 : 7;
  const points: Point[] = Array.from({ length: firstPoint }, () => ({ x: 0, y: 0 }));
  points.push(...lines.flatMap(({ a, b }) => [a, b]));
  for (const x of [0, -0, -1e-14, 0.00015, 0.0001, 0.03125, 0.0313, -0.03125, -0.0313, 10]) {
    for (const y of [0, 0.00005, -0.00005, 0.00004999999999999, 0.00015, 0, -0])
      points.push({ x, y });
  }
  const joins: number[][] = [];
  const budget = { remaining, message: 'Candidate limit' };
  try {
    joinSchematicContacts(
      lines,
      points,
      lines.map((_, i) => firstPoint + 2 * i),
      (a, b) => joins.push([a, b]),
      budget,
      unique ? 'unique' : { firstPoint },
    );
    return { joins, left: budget.remaining, stopped: false };
  } catch (error) {
    assert.equal((error as Error).message, budget.message);
    return { joins, left: budget.remaining, stopped: true };
  }
}

test('Rust keeps sheet-local contacts, ERC, grouping and nested trace calls in native order', (t) => {
  const pages = [sheet(1), sheet(2)];
  const original = structuredClone(pages);
  const expected = observe(pages);
  const cases = [true, false].flatMap((unique) => {
    const exact = 1000 - edges(unique, 1000).left;
    assert.ok(exact > 0);
    return [0, exact - 1, exact].map((limit) => {
      const expected = edges(unique, limit);
      assert.equal(expected.stopped, limit < exact);
      return { unique, limit, expected };
    });
  });
  installOpenPEKernel(kernel);
  const calls = t.mock.method(schematicKernel!, 'contacts');
  const nested = emptyCircuit();
  nested.wires = Array.from({ length: 2400 }, (_, i) => wire(i * 5, 0, i * 5 + 2, 0));
  assert.deepEqual(
    observe(pages, () => assert.equal(projectNetGroups(nested).length, 2400)),
    expected,
  );
  assert.deepEqual(pages, original);
  for (const { unique, limit, expected } of cases) assert.deepEqual(edges(unique, limit), expected);
  assert.ok(calls.mock.calls.length > cases.length);
  const rejected = calls.mock.calls.filter(({ error }) => error !== undefined);
  assert.equal(rejected.length, cases.filter(({ expected }) => expected.stopped).length);
  for (const { result, error } of calls.mock.calls) {
    if (error === undefined) assert.equal(result, true);
    else assert.ok(error instanceof Error && error.message === 'Candidate limit');
  }
});

test('excessive repeated contacts keep the first project or highlight limit', () => {
  installOpenPEKernel(kernel);
  const circuit = emptyCircuit();
  circuit.wires = Array.from({ length: 1600 }, () => wire(0, 0, 1, 0));
  const pages = [{ name: 'Root', circuit }];
  assert.equal(projectNetGroups(circuit).length, 1);
  assert.throws(() => schematicConnectivity(pages), /connectivity update limit/);
  assert.throws(() => schematicNetIndex(pages), /Too many wire contacts/);
});
