import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  createProject,
  exportKiCad,
  importDocumentForAdmission,
  parseProject,
  projectFromNativeFiles,
  projectNativeFiles,
  replaceSchematic,
  serializeProject,
  validateProject,
} from '../../lib/project/model';
import {
  createPart,
  emptyCircuit,
  parseCircuit,
  pinPositions,
  snap,
  uid,
  type Point,
  type Wire,
} from '../../lib/circuit';
import { exampleProject } from '../../lib/project/example';
import { createBlankProject } from '../../lib/project/blank';
import { ProjectCore } from '../../core/project-core';
import { projectSchematicPages, serializeNativeProject } from '../../lib/kicad/project';
import { child, children, parseSExpr, writeSExpr } from '../../lib/kicad/sexpr';
import { isOwnedProjectNode } from '../../lib/project/immutable';
import {
  parseProject as parseHostProject,
  serializeNativeProject as hostSnapshot,
  validateProject as validateHostProject,
} from '../../server/generated/project-format.mjs';
import { schematicSheetBlocks, schematicSheetPorts } from '../../lib/schematic/hierarchy';
import { fieldId, objectPosition } from '../../lib/schematic/edit';
import { previewSchematicMove, previewSchematicSheetDrag } from '../../lib/schematic/move';
import { schematicPolylines } from '../../lib/schematic/text';
import {
  createSchematicSheetResizePreview,
  moveSchematicSheetPin,
  resizeSchematicSheet,
  schematicSheetPinPose,
} from '../../lib/schematic/sheet-resize';
import { planSheetExtraction } from '../../lib/schematic/sheet-extract';
import { routeSchematicSheetPinLead } from '../../lib/schematic/sheet-pin-route';
import { snapSchematicWireTarget } from '../../lib/schematic/wire-target';
import { schematicPCBNets } from '../../lib/pcb/sync';
import { schematicConnectivity } from '../../lib/schematic/connectivity';
import { onWire, orthogonalWiresOverlap, samePoint } from '../../lib/schematic/wiring';
import {
  buildSpiceDeck,
  defaultTransient,
  spiceCircuitForPages,
  spiceNets,
} from '../../plugins/spice-simulation/domain/spice';

function reachesByWire(wires: Wire[], from: Point, to: Point) {
  const found = new Set(wires.filter((wire) => onWire(from, wire)));
  for (const wire of found) {
    if (onWire(to, wire)) return true;
    for (const next of wires) {
      if (found.has(next)) continue;
      if ([wire.a, wire.b].some((point) => onWire(point, next)) ||
          [next.a, next.b].some((point) => onWire(point, wire))) found.add(next);
    }
  }
  return false;
}

function hierarchyFiles() {
  const directory = new URL('../fixtures/schematic-hierarchy/', import.meta.url);
  const entry = 'hierarchy.kicad_pro';
  const files = readdirSync(directory)
    .filter((name) => name === entry || name.endsWith('.kicad_sch'))
    .map((name) => ({ name, source: readFileSync(new URL(name, directory), 'utf8') }));
  return { entry, files };
}

test('private snapshots validate every child and admission keeps its own immutable sheets', () => {
  const packet = hierarchyFiles();
  const source = serializeNativeProject(packet);
  assert.equal(hostSnapshot(packet), source);
  assert.equal(serializeProject(projectFromNativeFiles(packet)), source);
  const admitted = importDocumentForAdmission(source);
  const pages = projectSchematicPages(admitted);
  assert.equal(pages.length, 4);
  for (const { circuit } of pages.slice(1)) {
    assert.ok(isOwnedProjectNode(circuit));
    assert.ok(Object.isFrozen(circuit.parts));
    assert.ok(Object.isFrozen(circuit.parts[0]));
  }

  const file = packet.files.find((item) => item.name === 'input-filter.kicad_sch')!;
  const tree = parseSExpr(file.source);
  const [first, second] = children(tree, 'symbol');
  child(second, 'uuid')![1] = child(first, 'uuid')![1];
  file.source = writeSExpr(tree);
  assert.throws(() => serializeNativeProject(packet), /duplicate UUID/);
  assert.throws(() => hostSnapshot(packet), /duplicate UUID/);
  const readers: [typeof parseProject, (value: unknown) => void][] = [
    [parseProject, validateProject],
    [parseHostProject, validateHostProject],
  ];
  for (const [read, validate] of readers) {
    const editable = read(source);
    const files = editable.nativeFiles!;
    const sheet = files.files.find((item) => item.name === file.name)!;
    const original = sheet.source;
    assert.ok(!Object.isFrozen(files) && !Object.isFrozen(files.files) && !Object.isFrozen(sheet));
    sheet.source = file.source;
    assert.throws(() => validate(editable), /duplicate UUID/);
    assert.throws(() => validate(editable), /duplicate UUID/);
    const fresh = read(source).nativeFiles!.files.find((item) => item.name === file.name)!;
    assert.equal(fresh.source, original);
    assert.notEqual(fresh, sheet);
    sheet.source = original;
    assert.equal(serializeProject(editable), source);
  }
  assert.equal(serializeProject(admitted), source);
});

test('deleting one sheet pin removes its paired port and leads while preserving the shared trunk', () => {
  const core = new ProjectCore(projectFromNativeFiles(hierarchyFiles()));
  const initial = core.getSnapshot().project!;
  const originalFiles = projectNativeFiles(initial);
  const [filter, load] = schematicSheetBlocks(initial.schematic);
  const ground = filter.pins.find(({ name }) => name === 'PGND')!;
  const loadGround = load.pins.find(({ name }) => name === 'PGND')!;
  const originalChild = projectSchematicPages(initial).find(({ blockId }) => blockId === filter.id)!.circuit;
  const originalPorts = schematicSheetPorts(originalChild);
  const port = originalPorts.find(({ name }) => name === ground.name)!;
  const trunk = { x: 22.86, y: 50.8 };
  assert.ok(reachesByWire(initial.schematic.wires, trunk, ground));
  assert.ok(originalChild.wires.some((wire) => onWire(port, wire)));

  core.execute('schematic.delete', { schematicId: initial.schematic.id, ids: [ground.id] });
  const edited = core.getSnapshot().project!;
  const editedChild = projectSchematicPages(edited).find(({ blockId }) => blockId === filter.id)!.circuit;
  assert.deepEqual(schematicSheetBlocks(edited.schematic), [
    { ...filter, pins: filter.pins.filter(({ id }) => id !== ground.id) },
    load,
  ]);
  assert.deepEqual(schematicSheetPorts(editedChild), originalPorts.filter(({ id }) => id !== port.id));
  assert.deepEqual(editedChild.parts.map(({ id }) => id), originalChild.parts.map(({ id }) => id));
  assert.ok(!editedChild.wires.some((wire) => onWire(port, wire)));
  assert.ok(!edited.schematic.wires.some((wire) => onWire(ground, wire)));
  assert.ok(reachesByWire(edited.schematic.wires, trunk, loadGround));
  const unaffected = ({ name }: { name: string }) =>
    name !== 'hierarchy.kicad_sch' && name !== 'input-filter.kicad_sch';
  const editedFiles = projectNativeFiles(edited);
  assert.deepEqual(editedFiles.files.filter(unaffected), originalFiles.files.filter(unaffected));
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.ok(core.undo());
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalFiles);
  assert.ok(core.redo());
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), editedFiles);
});

test('native admission rejects an unrelated schematic and leaves the packet untouched', () => {
  const files = projectNativeFiles(exampleProject());
  const second = exportKiCad(createProject(), 'schematic');
  files.files.push({ name: 'Other.kicad_sch', source: second });
  const before = structuredClone(files);
  assert.throws(() => projectFromNativeFiles(files), /unreferenced schematic/);
  assert.deepEqual(files, before);
  files.files.pop();
  assert.doesNotThrow(() => projectFromNativeFiles(files));
});

test('creating a sheet places native pins and matching child ports in one undo edit', async () => {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  const rootId = project.schematic.id;
  const before = projectNativeFiles(project);
  const created = core.execute('schematic.sheet.create', {
    schematicId: rootId,
    name: 'Buck Stage',
    fileName: 'buck-stage.kicad_sch',
    position: { x: 25.4, y: 38.1 },
    pins: [
      { name: 'VIN', shape: 'input' },
      { name: 'VOUT', shape: 'output' },
    ],
  }) as { schematicId: string; blockId: string; revision: string };
  assert.equal(created.revision, '1');
  const withSheet = core.getSnapshot().project!;
  const pages = projectSchematicPages(withSheet);
  const block = schematicSheetBlocks(withSheet.schematic)[0];
  assert.equal(block.id, created.blockId);
  assert.equal(block.name, 'Buck Stage');
  assert.equal(block.file, 'sheets/buck-stage.kicad_sch');
  assert.ok(Math.abs(block.namePosition!.x - (block.x + block.width / 2)) < 1e-5);
  assert.ok(block.namePosition!.y < block.y);
  assert.equal(block.nameAlignment, undefined);
  assert.equal(pages[1].circuit.id, created.schematicId);
  assert.equal(pages[1].parentId, rootId);
  assert.deepEqual(
    schematicSheetPorts(pages[1].circuit).map(({ name, shape }) => ({ name, shape })),
    [
      { name: 'VIN', shape: 'input' },
      { name: 'VOUT', shape: 'output' },
    ],
  );
  const pin = block.pins[0];
  assert.deepEqual(
    snapSchematicWireTarget(
      withSheet.schematic,
      new Set([pin.id]),
      { x: pin.x + 0.1, y: pin.y },
      0.3,
    ),
    { x: pin.x, y: pin.y },
  );
  assert.deepEqual(core.query('schematic.list'), [
    { id: rootId, primary: true, name: withSheet.schematic.title },
    {
      id: created.schematicId,
      primary: false,
      name: 'Buck Stage',
      parentId: rootId,
      blockId: created.blockId,
    },
  ]);
  const report = await core.query('schematic.erc', { schematicId: rootId }) as { kind: string; complete: boolean };
  assert.equal(report.kind, 'erc');
  assert.equal(report.complete, true);
  const saved = projectNativeFiles(withSheet);
  assert.equal(
    saved.files.find(({ name }) => name.endsWith('.kicad_pcb'))?.source,
    before.files.find(({ name }) => name.endsWith('.kicad_pcb'))?.source,
  );
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
  assert.equal(core.getSnapshot().canUndo, false);
  assert.equal(core.redo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), saved);
});

test('single-component extraction creates a compact block near the original pose', () => {
  for (const obstructed of [false, true]) {
    const project = createBlankProject();
    const circuit = project.schematic;
    const part = createPart(circuit, 'R', 38.1, 25.4);
    circuit.parts.push(part);
    if (obstructed)
      circuit.wires.push({
        id: uid(),
        a: { x: 25.4, y: part.y },
        b: { x: 50.8, y: part.y },
      });
    const core = new ProjectCore(project);
    core.execute('schematic.sheet.extract', { schematicId: circuit.id, ids: [part.id] });
    const block = schematicSheetBlocks(core.getSnapshot().project!.schematic)[0];
    assert.ok(block.width <= 7.62 && block.height <= 12.7);
    assert.ok(Math.abs(block.x + block.width / 2 - part.x) <= 1.27);
    assert.ok(Math.abs(block.y + block.height / 2 - part.y) <= 7.62);
    if (obstructed) assert.ok(block.y > part.y || block.y + block.height < part.y);
  }
});

test('upstream EMC Flyback gate resistors extract inside their original polyline outline', () => {
  const schematicSource=readFileSync('resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_sch','utf8');
  const core = new ProjectCore(createProject(parseCircuit(schematicSource)));
  const before = core.getNativeFiles();
  const project = core.getSnapshot().project!;
  const { schematic } = project;
  const outlines = schematicPolylines(schematic.original);
  const references = ['R5', 'R6', 'R7'];
  const ids = schematic.parts.filter(({ ref }) => references.includes(ref)).map(({ id }) => id);
  const plan = planSheetExtraction(projectSchematicPages(project), schematic.id, ids);
  const parentLength = plan.parentRoutes.reduce((sum, route) =>
    sum + route.slice(1).reduce((length, point, index) =>
      length + Math.hypot(point.x - route[index].x, point.y - route[index].y), 0), 0);
  assert.ok(parentLength < 61, 'Short connections avoid returning to distant or obstructed cuts.');
  assert.ok(plan.childRoutes.every((route) => route.length === 2), 'Aligned child leads need one native segment.');
  core.execute('schematic.sheet.extract', { schematicId: schematic.id, ids });

  const reopened = projectFromNativeFiles(core.getNativeFiles());
  const [block] = schematicSheetBlocks(reopened.schematic);
  const pages = projectSchematicPages(reopened);
  assert.match(block.file, /^sheets\/subsheet-1-[0-9a-f]{12}\.kicad_sch$/);
  const outline = outlines.find(({ id }) => id === '8a7019e2-c857-454c-b3ad-403b80149493')!;
  const [topLeft, , bottomRight] = outline.points;
  assert.ok(block.x > topLeft.x && block.x + block.width < bottomRight.x);
  assert.ok(block.y > topLeft.y && block.y + block.height < bottomRight.y);
  assert.deepEqual(schematicPolylines(reopened.schematic.original), outlines);
  assert.deepEqual(pages[1].circuit.parts.map(({ ref }) => ref).sort(), references);
  assert.equal(block.pins.length, 4);
  assert.deepEqual(schematicPCBNets(reopened.schematic, pages), schematicPCBNets(schematic));
  assert.equal(core.getSnapshot().undoDepth, 1);
  const extractedFiles = core.getNativeFiles();
  const childAndBoard = (files: typeof extractedFiles) => files.files.filter(({ name }) =>
    name === block.file || name.endsWith('.kicad_pcb'));
  const geometry = (drawing: typeof schematic) => drawing.wires.map(({ a, b }) => [a, b]);
  for (const delta of [{ x: -1.27, y: 0 }, { x: 0, y: 3.81 }]) {
    const source = core.getSnapshot().project!.schematic;
    const target = { x: snap(block.x + delta.x), y: snap(block.y + delta.y) };
    const preview = previewSchematicMove(source, [block.id], block, target, [], true);
    assert.deepEqual(core.getNativeFiles(), extractedFiles);
    assert.equal(core.replaceSchematic(preview), true);
    const moved = projectFromNativeFiles(core.getNativeFiles());
    assert.ok(samePoint(schematicSheetBlocks(moved.schematic)[0], target));
    assert.deepEqual(schematicPCBNets(moved.schematic, projectSchematicPages(moved)), schematicPCBNets(schematic));
    assert.deepEqual(childAndBoard(core.getNativeFiles()), childAndBoard(extractedFiles));
    assert.equal(core.getSnapshot().undoDepth, 2);
    assert.equal(core.undo(), true);
    assert.deepEqual(core.getNativeFiles(), extractedFiles);

    core.execute('schematic.drag', { schematicId: schematic.id, ids: [block.id], delta });
    assert.deepEqual(geometry(core.getSnapshot().project!.schematic), geometry(moved.schematic));
    assert.equal(core.undo(), true);
    assert.deepEqual(core.getNativeFiles(), extractedFiles);
  }
  assert.throws(() => core.execute('schematic.drag', {
    schematicId: schematic.id, ids: [block.id], delta: { x: 20.32, y: -2.54 },
  }), /would join another net/);
  assert.deepEqual(core.getNativeFiles(), extractedFiles);
  const source = core.getSnapshot().project!.schematic;
  const requested = { x: snap(block.x + 20.32), y: snap(block.y - 2.54) };
  const nearest = { x: snap(requested.x - 1.27), y: requested.y };
  const held = previewSchematicSheetDrag(source, [block.id], block, requested, []);
  assert.equal(held.blocked, true);
  assert.deepEqual(held.position, nearest);
  assert.ok(samePoint(schematicSheetBlocks(held.preview)[0], nearest));
  assert.deepEqual(geometry(held.preview), geometry(previewSchematicMove(source, [block.id], block, nearest, [], true)));
  assert.deepEqual(core.getNativeFiles(), extractedFiles);
  assert.equal(core.undo(), true);
  assert.deepEqual(core.getNativeFiles(), before);
});

test('extraction retains connections, moves internal wires and supports later sheet properties', () => {
  const project = createBlankProject();
  const circuit = project.schematic;
  for (const x of [25.4, 50.8, 76.2]) circuit.parts.push(createPart(circuit, 'R', x, 25.4));
  const [first, second, third] = circuit.parts;
  const [firstPins, secondPins, thirdPins] = circuit.parts.map((part) =>
    pinPositions(part, circuit.libraries[part.libId]),
  );
  const internal = { id: uid(), a: firstPins[1], b: secondPins[1] };
  const external = { id: uid(), a: secondPins[0], b: thirdPins[0] };
  circuit.wires.push(internal, external);
  circuit.labels.push({ id: uid(), ...thirdPins[0], text: 'SIGNAL' });
  const marker = { id: uid(), ...firstPins[0] };
  circuit.noConnects = [marker];
  const core = new ProjectCore(project);
  const before = projectNativeFiles(core.getSnapshot().project!);
  const nets = schematicPCBNets(circuit);
  const created = core.execute('schematic.sheet.extract', {
    schematicId: circuit.id,
    ids: [first.id, second.id],
  }) as { schematicId: string; blockId: string };
  const extracted = core.getSnapshot().project!;
  const pages = projectSchematicPages(extracted);
  const block = schematicSheetBlocks(extracted.schematic)[0];
  assert.ok(block.x + block.width / 2 >= first.x && block.x + block.width / 2 <= second.x);
  assert.ok(block.width > block.height, 'The frame follows the horizontal selection.');
  const port = schematicSheetPorts(pages[1].circuit)[0];
  assert.deepEqual(
    extracted.schematic.parts.map(({ id }) => id),
    [third.id],
  );
  assert.deepEqual(
    pages[1].circuit.parts.map(({ id }) => id),
    [first.id, second.id],
  );
  assert.ok(pages[1].circuit.wires.some(({ id, a, b }) => id === internal.id &&
    samePoint(a, internal.a) && samePoint(b, internal.b)));
  assert.ok(reachesByWire(pages[1].circuit.wires, port, secondPins[0]));
  assert.ok(!samePoint(port, secondPins[0]));
  assert.ok(reachesByWire(extracted.schematic.wires, block.pins[0], thirdPins[0]));
  assert.deepEqual(extracted.schematic.labels.map(({ id }) => id), [circuit.labels[0].id]);
  assert.deepEqual(
    pages[1].circuit.noConnects?.map(({ id }) => id),
    [marker.id],
  );
  assert.ok(extracted.schematic.wires.some(({ id }) => id === external.id));
  assert.deepEqual(
    block.pins.map(({ name }) => name),
    ['Pin 1'],
  );
  assert.equal(port.name, 'Pin 1');
  assert.deepEqual(pages[1].circuit.labels, []);
  assert.deepEqual(schematicPCBNets(extracted.schematic, pages), nets);
  assert.equal(core.getSnapshot().undoDepth, 1);

  core.execute('schematic.sheet.update', {
    schematicId: circuit.id,
    blockId: created.blockId,
    name: 'Power stage',
    pins: [
      { id: block.pins[0].id, name: 'OUT', shape: 'output' },
      { name: 'Spare', shape: 'input' },
    ],
  });
  const changed = core.getSnapshot().project!;
  const reloaded = projectFromNativeFiles(projectNativeFiles(changed));
  const changedPages = projectSchematicPages(reloaded);
  const updated = schematicSheetBlocks(reloaded.schematic)[0];
  assert.equal(updated.name, 'Power stage');
  assert.deepEqual(
    updated.pins.map(({ name }) => name),
    ['OUT', 'Spare'],
  );
  assert.deepEqual(updated.pins[0], { ...block.pins[0], name: 'OUT', shape: 'output' });
  assert.deepEqual(schematicSheetPorts(changedPages[1].circuit)[0], {
    ...port,
    name: 'OUT',
    shape: 'output',
  });
  assert.deepEqual(schematicPCBNets(reloaded.schematic, changedPages), nets);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), projectNativeFiles(extracted));
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
});

test('Fly-Buck divider extraction numbers the ports and preserves PCB and SPICE connections without new labels', () => {
  const stem = 'lm25017-wson8-flybuck';
  const files = ['pro', 'sch', 'pcb'].map((extension) => {
    const name = `${stem}.kicad_${extension}`;
    const url = new URL(`../../examples/references/${stem}/${name}`, import.meta.url);
    return { name, source: readFileSync(url, 'utf8') };
  });
  const project = projectFromNativeFiles({ entry: files[0].name, files });
  const schematic = project.schematic;
  const originalNative = projectNativeFiles(project);
  const pcbNets = schematicPCBNets(schematic);
  assert.ok(pcbNets.some(({ name }) => name === 'Net-(R1-Pad1)'));
  const withDividerPortName = (portName: string) => pcbNets
    .map((net) => net.name === 'Net-(R1-Pad1)' ? { ...net, name: `/Subsheet 1/${portName}` } : net)
    .sort((a, b) => a.name.localeCompare(b.name));
  const simulation = spiceCircuitForPages(projectSchematicPages(project));
  const settings = defaultTransient(simulation);
  const references = ['R1', 'R2'];
  const divider = schematic.parts.filter(({ ref }) => references.includes(ref));
  const core = new ProjectCore(project);
  core.execute('schematic.sheet.extract', { schematicId: schematic.id, ids: divider.map(({ id }) => id) });
  const extracted = core.getSnapshot().project!;
  const reopened = projectFromNativeFiles(projectNativeFiles(extracted));
  const pages = projectSchematicPages(reopened);
  const child = pages[1].circuit;
  const ports = schematicSheetPorts(child);
  const [block] = schematicSheetBlocks(reopened.schematic);
  const [upperPart, lowerPart] = divider;
  assert.ok(block.height > block.width);
  assert.ok(Math.abs(block.x + block.width / 2 - upperPart.x) <= 1.27);
  assert.ok(block.y < upperPart.y && block.y + block.height > lowerPart.y);
  assert.deepEqual(block.pins.map(({ name }) => name), ['Pin 1', 'Pin 2', 'Pin 3']);
  const [dividerPin, vin, ground] = block.pins;
  assert.throws(
    () => moveSchematicSheetPin(reopened.schematic, block.id, vin.id, ground),
    /already occupies/,
  );
  assert.equal(vin.angle, 90);
  assert.equal(ground.angle, 270);
  assert.equal(dividerPin.angle, 0);
  assert.equal(vin.x, upperPart.x);
  assert.equal(ground.x, lowerPart.x);
  const vinBranch = schematic.junctions.find(({ x, y }) => x === upperPart.x && y < upperPart.y)!;
  const groundSymbol = schematic.parts.find(({ ref }) => ref === '#PWR04')!;
  const [groundContact] = pinPositions(groundSymbol, schematic.libraries[groundSymbol.libId]);
  const directLead = (a: Point, b: Point) => reopened.schematic.wires.some((wire) =>
    (samePoint(wire.a, a) && samePoint(wire.b, b)) || (samePoint(wire.a, b) && samePoint(wire.b, a)),
  );
  assert.ok(directLead(vin, vinBranch), 'VIN meets the original junction with a straight lead.');
  assert.ok(directLead(ground, groundContact), 'GND still reaches the local ground symbol directly.');
  const dividerJunction = schematic.junctions.find(({ x, y }) =>
    x === upperPart.x && y > upperPart.y && y < lowerPart.y)!;
  const branch = schematic.wires.find(({ a, b }) =>
    samePoint(a, dividerJunction) && b.y === a.y && b.x > a.x)!;
  const retainedBranch = reopened.schematic.wires.find(({ id }) => id === branch.id)!;
  assert.ok(samePoint(retainedBranch.a, dividerPin) && samePoint(retainedBranch.b, branch.b));
  assert.equal(dividerPin.y, dividerJunction.y);
  assert.ok(child.junctions.some(({ id }) => id === dividerJunction.id));
  for (const pin of block.pins) {
    if (pin === ground) continue;
    const existing = reopened.schematic.wires.filter(({ id }) => schematic.wires.some((wire) => wire.id === id));
    assert.ok(existing.some(({ a }) => reachesByWire(reopened.schematic.wires, pin, a)), pin.name);
  }
  const expected = new Map<string, readonly (readonly [string, number])[]>([
    [vin.name, [['R1', 1]] as const],
    [ground.name, [['R2', 0]] as const],
    ['Pin 1', [['R1', 0], ['R2', 1]] as const],
  ]);
  for (const port of ports) {
    for (const [ref, index] of expected.get(port.name)!) {
      const part = child.parts.find((part) => part.ref === ref)!;
      const terminal = pinPositions(part, child.libraries[part.libId])[index];
      assert.ok(Math.hypot(terminal.x - port.x, terminal.y - port.y) >= 5.08 - 0.0001);
      assert.ok(reachesByWire(child.wires, port, terminal), `${port.name} → ${ref}`);
    }
    for (const other of ports)
      if (other !== port && other.angle === port.angle) assert.ok(Math.abs(other.y - port.y) >= 3.8);
  }
  assert.equal(ports.length, 3);
  assert.deepEqual(child.labels, []);
  assert.deepEqual(reopened.schematic.labels, schematic.labels);
  assert.deepEqual(schematicPCBNets(reopened.schematic, pages), withDividerPortName(dividerPin.name));
  assert.deepEqual(reopened.pcb, project.pcb);
  const extractedSimulation = spiceCircuitForPages(pages);
  const netMembers = (drawing: typeof simulation, pages: ReturnType<typeof projectSchematicPages>) => {
    const { node } = spiceNets(drawing);
    const groups = new Map<string, string[]>();
    for (const { part, number } of schematicConnectivity(pages).pins) {
      const key = node(part, number);
      const group = groups.get(key) ?? [];
      group.push(`${part.ref}:${number}`);
      groups.set(key, group);
    }
    return [...groups.values()].map((group) => group.sort().join(',')).sort();
  };
  assert.deepEqual(netMembers(extractedSimulation, pages), netMembers(simulation, projectSchematicPages(project)));
  const netlist = buildSpiceDeck(extractedSimulation, settings).netlist;
  const upper = netlist.match(/^R\d+\s+(\S+)\s+(\S+)\s+127000$/m);
  const lower = netlist.match(/^R\d+\s+(\S+)\s+(\S+)\s+11800$/m);
  assert.ok(upper && lower);
  assert.equal(upper[1], lower[2], 'The compiled resistor divider shares a junction.');
  assert.equal(lower[1], '0');
  core.execute('schematic.sheet.update', {
    schematicId: schematic.id,
    blockId: block.id,
    name: block.name,
    pins: block.pins.map((pin) => ({
      id: pin.id,
      name: pin.id === dividerPin.id ? 'UVLO Sense' : pin.name,
      shape: pin.shape,
    })),
  });
  const resized = core.getSnapshot().project!;
  const [wideBlock] = schematicSheetBlocks(resized.schematic);
  assert.ok(wideBlock.width > block.width, 'The free left edge grows to fit the longer pin name.');
  assert.ok(wideBlock.x < block.x);
  assert.deepEqual(wideBlock.pins.map(({ id, x, y }) => ({ id, x, y })),
    block.pins.map(({ id, x, y }) => ({ id, x, y })));
  assert.deepEqual(resized.schematic.wires, reopened.schematic.wires);
  assert.deepEqual(schematicPCBNets(resized.schematic, projectSchematicPages(resized)),
    withDividerPortName('UVLO Sense'));
  assert.deepEqual(resized.pcb, project.pcb);
  assert.equal(core.undo(), true);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalNative);
});

test('schematic arrangement rejects net joins and commits a valid group move once', () => {
  const project = createBlankProject();
  const circuit = project.schematic;
  const first = createPart(circuit, 'R', 25.4, 25.4);
  circuit.parts.push(first);
  const second = createPart(circuit, 'R', 50.8, 25.4);
  circuit.parts.push(second);
  const core = new ProjectCore(project);
  const arrange = (ids: string[], delta: Point) => core.execute('schematic.organize', {
    schematicId: circuit.id,
    moves: [{ ids, delta }],
  });
  const before = projectNativeFiles(core.getSnapshot().project!);
  assert.throws(() => arrange([first.id], { x: 25.4, y: 0 }), /disconnect or join existing nets/);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
  assert.equal(core.getSnapshot().undoDepth, 0);
  arrange([first.id, second.id], { x: 0, y: 2.54 });
  assert.deepEqual(core.getSnapshot().project!.schematic.parts.map(({ y }) => y), [27.94, 27.94]);
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
});

test('Boost arrangements route multiple symbol groups in one edit while retaining native nets', () => {
  for (const stem of ['lm5001-soic8-boost', 'tps61046-bga6-boost']) {
    const files = ['pro', 'sch', 'pcb'].map((extension) => {
      const name = `${stem}.kicad_${extension}`;
      const url = new URL(`../../examples/references/${stem}/${name}`, import.meta.url);
      return { name, source: readFileSync(url, 'utf8') };
    });
    const project = projectFromNativeFiles({ entry: files[0].name, files });
    const core = new ProjectCore(project);
    const before = core.getSnapshot().project!;
    const moved = new Set(before.schematic.parts.filter(({ ref }) => !ref.startsWith('#')).map(({ id }) => id));
    core.execute('schematic.organize', {
      schematicId: before.schematic.id,
      moves: [...moved].map((id) => ({ ids: [id], delta: { x: 1.27, y: 0 } })),
      simplify: true,
    });
    const after = core.getSnapshot().project!;
    assert.equal(core.getSnapshot().undoDepth, 1, stem);
    assert.deepEqual(schematicPCBNets(after.schematic), schematicPCBNets(before.schematic), stem);
    assert.deepEqual(after.pcb, before.pcb, stem);
    assert.deepEqual(after.schematic.parts.map(({ id, x, y }) => ({ id, x, y })),
      before.schematic.parts.map(({ id, x, y }) => ({
        id, x: moved.has(id) ? Number((x + 1.27).toFixed(4)) : x, y,
      })), stem);
    assert.equal(core.undo(), true);
    assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), projectNativeFiles(before));
  }
});

test('sheet blocks support resize, move, connected drag, transforms and subtree deletion', () => {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  const schematicId = project.schematic.id;
  const addSheet = (parent: string, name: string) =>
    core.execute('schematic.sheet.create', {
      schematicId: parent,
      name,
      fileName: `${name}.kicad_sch`,
      position: { x: 25.4, y: 38.1 },
      pins: [{ name: 'OUT', shape: 'output' }],
    }) as { schematicId: string; blockId: string };
  const stage = addSheet(schematicId, 'Stage');
  addSheet(stage.schematicId, 'Nested');
  const current = () => core.getSnapshot().project!;
  const block = () => schematicSheetBlocks(current().schematic)[0];
  const original = block();
  assert.equal(original.file, 'sheets/Stage.kicad_sch');
  const nested = schematicSheetBlocks(projectSchematicPages(current())[1].circuit)[0];
  assert.equal(nested.file, 'Nested.kicad_sch');
  const pin = original.pins[0];
  const end = { x: Number((pin.x + 12.7).toFixed(4)), y: pin.y };
  const root = { ...current().schematic, libraries: { ...current().schematic.libraries } };
  const resistor = createPart(root, 'R', end.x, end.y);
  const terminal = pinPositions(resistor, root.libraries[resistor.libId])[0];
  resistor.x = Number((resistor.x + end.x - terminal.x).toFixed(4));
  resistor.y = Number((resistor.y + end.y - terminal.y).toFixed(4));
  core.replaceSchematic({ ...root, parts: [resistor] });
  core.execute('schematic.wire', { schematicId, points: [{ x: pin.x, y: pin.y }, end] });
  const before = projectNativeFiles(current());
  const wires = current().schematic.wires;
  const ids = [stage.blockId];
  const delta = { x: 0, y: 5.08 };
  const children = () => projectNativeFiles(current()).files.filter(({ name }) =>
    name === 'sheets/Stage.kicad_sch' || name === 'sheets/Nested.kicad_sch');
  const childSources = children();
  assert.equal(childSources.length, 2);

  const pinMove = { schematicId, blockId: stage.blockId, pinId: pin.id, position: {
    x: original.x + original.width - 2.54,
    y: original.y - 1.27,
  } };
  const pinPreview = moveSchematicSheetPin(current().schematic, stage.blockId, pin.id, pinMove.position);
  core.replaceSchematic(pinPreview);
  const repositionedPin = { ...pin, x: pinMove.position.x, y: original.y, angle: 90 };
  assert.deepEqual(block(), { ...original, pins: [repositionedPin] });
  const wirePose = ({ id, a, b }: Wire) => ({ id, a, b });
  assert.deepEqual(current().schematic.wires.map(wirePose), pinPreview.wires.map(wirePose));
  assert.ok(reachesByWire(current().schematic.wires, repositionedPin, end));
  assert.ok(current().schematic.wires.some(({ id }) => id === wires[0].id));
  assert.deepEqual(children(), childSources);
  const movedPinFiles = projectNativeFiles(current());
  assert.deepEqual(schematicSheetBlocks(projectFromNativeFiles(movedPinFiles).schematic)[0], block());
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(current()), before);
  core.execute('schematic.sheet.pin.move', pinMove);
  assert.deepEqual(block(), { ...original, pins: [repositionedPin] });
  assert.deepEqual(
    current().schematic.wires.map(({ a, b }) => [a, b]),
    pinPreview.wires.map(({ a, b }) => [a, b]),
  );
  assert.equal(core.undo(), true);

  const nameId = fieldId(stage.blockId, 'Sheetname');
  const nameAt = objectPosition(current().schematic, nameId)!;
  const nameTarget = { x: 63.5, y: 30.48 };
  assert.throws(
    () => previewSchematicMove(current().schematic, [nameId], nameAt, { ...nameTarget, x: 1e6 + 1 }),
    /sheet coordinates/,
  );
  const namePose = previewSchematicMove(current().schematic, [nameId], nameAt, nameTarget);
  assert.deepEqual(objectPosition(current().schematic, nameId), nameAt);
  core.replaceSchematic(namePose);
  assert.deepEqual(block(), { ...original, namePosition: nameTarget });
  assert.deepEqual(current().schematic.wires, wires);
  assert.deepEqual(children(), childSources);
  const withMovedName = projectNativeFiles(current());
  const reopened = projectFromNativeFiles(withMovedName);
  assert.deepEqual(objectPosition(reopened.schematic, nameId), nameTarget);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(current()), before);
  core.execute('schematic.text.position', { schematicId, id: nameId, position: nameTarget });
  assert.deepEqual(projectNativeFiles(current()), withMovedName);
  assert.equal(core.undo(), true);

  const width = Number((original.width + 3.81).toFixed(4));
  const height = Number((original.height + 2.54).toFixed(4));
  const resizing = { schematicId, blockId: stage.blockId, width, height };
  const previewBasis = core.getSnapshot().revision;
  assert.throws(
    () => core.execute('schematic.sheet.resize', { ...resizing, height: 0.1 }),
    /permitted bounds/,
  );
  assert.equal(core.getSnapshot().revision, previewBasis);
  core.execute('schematic.sheet.resize', resizing);
  const resized = block();
  assert.deepEqual(
    [resized.x, resized.y, resized.width, resized.height],
    [original.x, original.y, width, height],
  );
  const resizedPin = { ...pin, x: Number((original.x + width).toFixed(4)) };
  assert.deepEqual(resized.pins, [resizedPin]);
  assert.ok(reachesByWire(current().schematic.wires, resizedPin, end));
  assert.ok(current().schematic.wires.some(({ id }) => id === wires[0].id));
  assert.deepEqual(children(), childSources);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(current()), before);

  for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const) {
    const horizontal = handle.includes('e') || handle.includes('w');
    const vertical = handle.includes('n') || handle.includes('s');
    core.execute('schematic.sheet.resize', {
      ...resizing,
      handle,
      width: horizontal ? width : original.width,
      height: vertical ? height : original.height,
    });
    const posed = block();
    assert.equal(posed.width, horizontal ? width : original.width);
    assert.equal(posed.height, vertical ? height : original.height);
    assert.equal(posed.x, handle.includes('w') ? Number((original.x - 3.81).toFixed(4)) : original.x);
    assert.equal(posed.y, handle.includes('n') ? Number((original.y - 2.54).toFixed(4)) : original.y);
    assert.deepEqual(posed.pins, [handle.includes('e') ? resizedPin : pin]);
    assert.ok(reachesByWire(current().schematic.wires, posed.pins[0], end));
    assert.deepEqual(children(), childSources);
    assert.equal(core.undo(), true);
    assert.deepEqual(projectNativeFiles(current()), before);
  }

  core.execute('schematic.move', { schematicId, ids, delta });
  const movedPin = { ...pin, y: Number((pin.y + delta.y).toFixed(4)) };
  assert.deepEqual(block().pins, [movedPin]);
  assert.deepEqual(current().schematic.wires, wires);
  assert.deepEqual(children(), childSources);
  assert.equal(core.undo(), true);

  core.execute('schematic.drag', { schematicId, ids, delta });
  assert.deepEqual(block().pins, [movedPin]);
  const endpoints = current().schematic.wires.flatMap(({ a, b }) => [a, b]);
  assert.ok(endpoints.some(({ x, y }) => x === movedPin.x && y === movedPin.y));
  assert.ok(endpoints.some(({ x, y }) => x === end.x && y === end.y), JSON.stringify(endpoints));
  assert.deepEqual(children(), childSources);
  assert.equal(core.undo(), true);

  for (const [operation, angle] of [['rotate', 90], ['mirrorY', 180], ['mirrorX', 0]] as const) {
    core.execute('schematic.transform', { schematicId, ids, operation });
    const transformed = block();
    assert.equal(transformed.id, stage.blockId);
    assert.equal(transformed.pins[0].id, pin.id);
    assert.equal(transformed.pins[0].angle, angle);
    if (operation === 'rotate') {
      assert.equal(transformed.width, original.height);
      assert.equal(transformed.height, original.width);
      assert.equal(transformed.pins[0].y, transformed.y);
    }
    assert.deepEqual(children(), childSources);
    assert.equal(core.undo(), true);
  }

  core.execute('schematic.delete', { schematicId, ids });
  assert.equal(projectSchematicPages(current()).length, 1);
  assert.deepEqual(children(), []);
  assert.deepEqual(current().schematic.wires, []);
  assert.equal(projectSchematicPages(projectFromNativeFiles(projectNativeFiles(current()))).length, 1);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(current()), before);
});

test('LM2596 Buck sheet resize stops before its divider and ground contacts', () => {
  const stem = 'lm2596-to220-5-buck';
  const entry = stem + '.kicad_pro';
  const files = ['pro', 'sch', 'pcb'].map((type) => {
    const name = `${stem}.kicad_${type}`;
    const url = new URL(`../../examples/references/${stem}/${name}`, import.meta.url);
    return { name, source: readFileSync(url, 'utf8') };
  });
  const core = new ProjectCore(projectFromNativeFiles({ entry, files }));
  const root = core.getSnapshot().project!.schematic;
  core.execute('schematic.sheet.extract', {
    schematicId: root.id,
    ids: root.parts.filter(({ ref }) => ref === 'L1' || ref === 'D1').map(({ id }) => id),
  });
  const extracted = core.getSnapshot().project!;
  const before = projectNativeFiles(extracted);
  const sheet = extracted.schematic;
  const [block] = schematicSheetBlocks(sheet);
  const top = createSchematicSheetResizePreview(sheet, block, 'n');
  const topLimit = top.target({ x: 0, y: 25.4 });
  assert.deepEqual(topLimit, { width: block.width, height: 13.335 });
  const [shrunken] = schematicSheetBlocks(top.preview(topLimit));
  assert.equal(shrunken.y, 46.355);
  assert.deepEqual(shrunken.pins, block.pins);
  assert.throws(
    () => resizeSchematicSheet(sheet, block.id, { width: block.width, height: 12.065 }, 'n'),
    /permitted bounds/,
  );
  assert.throws(
    () => resizeSchematicSheet(sheet, block.id, { width: block.width, height: block.height + 1.27 }, 's'),
    /would remove a schematic connection/,
  );
  const resize = createSchematicSheetResizePreview(sheet, block, 'se');
  const limited = resize.target({ x: 25.4, y: 25.4 });
  assert.deepEqual(limited, { width: 17.78, height: 15.24 });
  assert.deepEqual(resize.target({ x: 50.8, y: 50.8 }), limited);
  assert.deepEqual(resize.target({ x: 2.54, y: 25.4 }), { width: 16.51, height: 15.24 });
  const shown = resize.preview(limited);
  const [posed] = schematicSheetBlocks(shown);
  assert.deepEqual([posed.x, posed.y, posed.width, posed.height],
    [block.x, block.y, limited.width, limited.height]);
  assert.deepEqual(schematicPCBNets(shown), schematicPCBNets(sheet));
  const undoDepth = core.getSnapshot().undoDepth;
  assert.ok(core.replaceSchematic(shown));
  assert.equal(core.getSnapshot().undoDepth, undoDepth + 1);
  assert.ok(core.undo());
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
});

test('dragging a child-sheet port previews and commits its connected lead', () => {
  const core = new ProjectCore(projectFromNativeFiles(hierarchyFiles()));
  const initial = core.getSnapshot().project!;
  const originalFiles = projectNativeFiles(initial);
  const filter = schematicSheetBlocks(initial.schematic)[0];
  const childPage = (project: typeof initial) =>
    projectSchematicPages(project).find(({ blockId }) => blockId === filter.id)!.circuit;
  const source = childPage(initial);
  const port = schematicSheetPorts(source).find(({ name }) => name === 'VIN')!;
  const contact = { x: 49.53, y: 31.75 };
  const target = { x: 29.21, y: 38.1 };
  const preview = previewSchematicMove(source, [port.id], port, target, [], true);
  const assertPose = (pose: typeof source) => {
    assert.deepEqual(schematicSheetPorts(pose).find(({ id }) => id === port.id), { ...port, ...target });
    assert.ok(reachesByWire(pose.wires, target, contact));
    assert.ok(!pose.wires.some((wire) => onWire(port, wire)));
    assert.deepEqual(pose.parts, source.parts);
  };
  assert.ok(reachesByWire(source.wires, port, contact));
  assertPose(preview);
  const unaffected = ({ name }: { name: string }) => name !== 'input-filter.kicad_sch';
  core.replaceSchematic(preview);
  const accepted = core.getSnapshot().project!;
  const wireGeometry = (wires: Wire[]) => wires.map(({ id, a, b }) => ({ id, a, b }));
  assert.deepEqual(wireGeometry(childPage(accepted).wires), wireGeometry(preview.wires));
  assert.deepEqual(
    projectNativeFiles(accepted).files.filter(unaffected),
    originalFiles.files.filter(unaffected),
  );
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.ok(core.undo());
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), originalFiles);

  core.execute('schematic.drag', {
    schematicId: source.id,
    ids: [port.id],
    delta: { x: target.x - port.x, y: target.y - port.y },
  });
  assertPose(childPage(core.getSnapshot().project!));
});

for (const withJog of [false, true]) test(`moving a sheet pin along its edge ${withJog ? 'collapses an aligned jog' : 'slides the free bend'}`, () => {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  const schematicId = project.schematic.id;
  const { blockId } = core.execute('schematic.sheet.create', {
    schematicId,
    name: 'Stage',
    fileName: 'stage.kicad_sch',
    position: { x: 25.4, y: 38.1 },
    pins: [{ name: 'OUT', shape: 'output' }],
  }) as { blockId: string };
  const [frame] = schematicSheetBlocks(core.getSnapshot().project!.schematic);
  const [pin] = frame.pins;
  const elbow = { x: snap(pin.x + 7.62), y: withJog ? snap(pin.y + 2.54) : pin.y };
  const lead: Point[] = [elbow];
  if (withJog) {
    const jogX = snap(pin.x + 1.27);
    lead.push({ x: jogX, y: elbow.y }, { x: jogX, y: pin.y });
  }
  lead.push({ x: pin.x, y: pin.y });
  const contact = { x: elbow.x, y: snap(frame.y - 7.62) };
  const end = { x: snap(contact.x + 10.16), y: contact.y };
  core.execute('schematic.wires', {
    schematicId,
    routes: [[end, contact, ...lead], [contact, { x: contact.x, y: snap(contact.y - 5.08) }]],
  });
  const source = core.getSnapshot().project!.schematic;
  const before = core.getNativeFiles();
  const undoDepth = core.getSnapshot().undoDepth;
  const position = { x: pin.x, y: withJog ? elbow.y : snap(pin.y - 2.54) };
  const geometry = (drawing: typeof source) => drawing.wires.map(({ id, a, b }) => ({ id, a, b }));
  const advance = (point: Point) => lead.some((vertex) => samePoint(point, vertex))
    ? { x: point.x, y: position.y }
    : point;
  const expected = geometry(source).flatMap((wire) => {
    if (!withJog) return [{ ...wire, a: advance(wire.a), b: advance(wire.b) }];
    if (samePoint(wire.a, lead[1]) || samePoint(wire.a, lead[2])) return [];
    return [samePoint(wire.b, lead[1]) ? { ...wire, b: position } : wire];
  });
  const preview = moveSchematicSheetPin(source, blockId, pin.id, position);
  assert.deepEqual(geometry(preview), expected);
  assert.deepEqual(core.getNativeFiles(), before);
  assert.equal(core.replaceSchematic(preview), true);
  const committed = core.getNativeFiles();
  assert.deepEqual(geometry(projectFromNativeFiles(committed).schematic), expected);
  assert.equal(core.getSnapshot().undoDepth, undoDepth + 1);
  assert.equal(core.undo(), true);
  assert.deepEqual(core.getNativeFiles(), before);

  core.execute('schematic.sheet.pin.move', { schematicId, blockId, pinId: pin.id, position });
  assert.deepEqual(core.getNativeFiles(), committed);

  if (!withJog) {
    const obstructed = structuredClone(source);
    const obstruction = {
      id: uid(),
      a: { x: snap(pin.x + 2.54), y: position.y },
      b: { x: snap(elbow.x + 2.54), y: position.y },
    };
    obstructed.wires.push(obstruction);
    const detour = moveSchematicSheetPin(obstructed, blockId, pin.id, position);
    assert.deepEqual(detour.wires.find(({ id }) => id === obstruction.id), obstruction);
    assert.ok(reachesByWire(detour.wires, position, end));
    assert.ok(!reachesByWire(detour.wires, position, obstruction.a));
  }
});

test('moving a sheet pin along its edge slides a T contact along its stationary trunk', () => {
  const core = new ProjectCore(createBlankProject());
  const sheet = () => core.getSnapshot().project!.schematic;
  const schematicId = sheet().id;
  const { blockId } = core.execute('schematic.sheet.create', {
    schematicId,
    name: 'Stage',
    fileName: 'stage.kicad_sch',
    position: { x: 25.4, y: 38.1 },
    pins: [{ name: 'OUT', shape: 'output' }],
  }) as { blockId: string };
  const [pin] = schematicSheetBlocks(sheet())[0].pins;
  const x = snap(pin.x + 7.62);
  core.execute('schematic.wires', {
    schematicId,
    routes: [
      [{ x, y: snap(pin.y - 7.62) }, { x, y: snap(pin.y + 7.62) }],
      [{ x: pin.x, y: pin.y }, { x, y: pin.y }],
    ],
  });
  const [junction] = sheet().junctions;
  const trunk = sheet().wires.filter(({ a, b }) => a.x === x && b.x === x);
  const lead = sheet().wires.find(({ a }) => samePoint(a, pin))!;
  const position = { x: pin.x, y: snap(pin.y - 2.54) };
  core.execute('schematic.sheet.pin.move', { schematicId, blockId, pinId: pin.id, position });
  const contact = { x, y: position.y };
  assert.deepEqual(sheet().junctions, [{ ...junction, ...contact }]);
  assert.deepEqual(sheet().wires.filter(({ id }) => trunk.some((wire) => wire.id === id)), trunk);
  const movedLead = sheet().wires.find(({ id }) => id === lead.id)!;
  assert.deepEqual([movedLead.a, movedLead.b], [position, contact]);
});

test('moving an exterior lead across adjacent grid positions keeps its detour lane', () => {
  const frame = { x: 25.4, y: 25.4, width: 25.4, height: 25.4 };
  const from = { x: 50.8, y: 38.1, angle: 0 };
  const contact = { x: 57.15, y: 38.1 };
  for (const x of [44.45, 45.72, 46.99]) {
    const to = { x, y: 25.4, angle: 90 };
    assert.deepEqual(routeSchematicSheetPinLead({ frame, from, to }, contact, () => true), [
      { x, y: 25.4 }, { x, y: 24.765 }, { x: contact.x, y: 24.765 }, contact,
    ]);
  }
});

test('moving a wired sheet pin through a corner keeps its edge stable and preserves fixed leads', () => {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  const schematicId = project.schematic.id;
  const { blockId } = core.execute('schematic.sheet.create', {
    schematicId,
    name: 'Stage',
    fileName: 'stage.kicad_sch',
    position: { x: 25.4, y: 38.1 },
    pins: [{ name: 'OUT', shape: 'output' }],
  }) as { blockId: string };
  const [frame] = schematicSheetBlocks(core.getSnapshot().project!.schematic);
  const [pin] = frame.pins;
  const right = Number((frame.x + frame.width).toFixed(4));
  const bottom = Number((frame.y + frame.height).toFixed(4));
  for (const offset of [0.1, 0.3])
    assert.deepEqual(
      schematicSheetPinPose(frame, pin, { x: right - offset, y: frame.y + 0.4 - offset }),
      { x: right, y: frame.y, angle: pin.angle },
    );
  const top = { x: snap(right - 1.27), y: frame.y };
  assert.deepEqual(schematicSheetPinPose(frame, pin, top), { ...top, angle: 90 });
  const elbow = { x: right + 5.08, y: pin.y };
  const branch = { x: elbow.x, y: frame.y - 7.62 };
  const end = { x: branch.x + 10.16, y: branch.y };
  core.execute('schematic.wires', {
    schematicId,
    routes: [[pin, elbow, branch, end], [branch, { x: branch.x, y: branch.y - 5.08 }]]
      .map((route) => route.map(({ x, y }) => ({ x, y }))),
  });
  // An imported junction can connect two wires without splitting their segments.
  const withJunction = structuredClone(core.getSnapshot().project!.schematic);
  const junction = { id: uid(), x: snap(right + 2.54), y: pin.y };
  withJunction.junctions.push(junction);
  const junctionTrunk = {
    id: uid(),
    a: { x: junction.x, y: snap(junction.y - 2.54) },
    b: { x: junction.x, y: snap(junction.y + 2.54) },
  };
  withJunction.wires.push(junctionTrunk);
  core.replaceSchematic(withJunction);
  const source = core.getSnapshot().project!;
  const original = projectNativeFiles(source);
  const untouched = source.schematic.wires.filter(({ a, b }) => !samePoint(a, pin) && !samePoint(b, pin));
  const poses = [
    { angle: 90, position: { x: snap(frame.x + 5.08), y: frame.y } },
    { angle: 180, position: { x: frame.x, y: pin.y } },
    { angle: 270, position: { x: snap(frame.x + 5.08), y: bottom } },
  ];
  for (const { angle, position } of poses) {
    if (angle === 90) {
      const preview = moveSchematicSheetPin(core.getSnapshot().project!.schematic, blockId, pin.id, position);
      for (const wire of preview.wires) {
        assert.deepEqual(Object.keys(wire.a).sort(), ['x', 'y']);
        assert.deepEqual(Object.keys(wire.b).sort(), ['x', 'y']);
      }
      core.replaceSchematic(preview);
    } else {
      core.execute('schematic.sheet.pin.move', { schematicId, blockId, pinId: pin.id, position });
    }
    const changed = core.getSnapshot().project!;
    const [moved] = schematicSheetBlocks(changed.schematic)[0].pins;
    assert.deepEqual(moved, { ...pin, ...position, angle });
    const { wires } = changed.schematic;
    assert.deepEqual(changed.schematic.junctions.find(({ id }) => id === junction.id), junction);
    const leads = wires.flatMap(({ a, b }) => samePoint(a, moved) ? [b] : samePoint(b, moved) ? [a] : []);
    assert.equal(leads.length, 1);
    const [lead] = leads;
    if (angle === 180) {
      assert.equal(lead.y, moved.y);
      assert.ok(lead.x < frame.x);
    } else {
      assert.equal(lead.x, moved.x);
      assert.ok(angle === 90 ? lead.y < frame.y : lead.y > bottom);
    }
    for (const { a, b } of wires) {
      // Check the physical outline as well as the frame interior.
      if (a.x === b.x && a.x >= frame.x && a.x <= right)
        assert.ok(Math.max(a.y, b.y) <= frame.y || Math.min(a.y, b.y) >= bottom);
      else if (a.y === b.y && a.y >= frame.y && a.y <= bottom)
        assert.ok(Math.max(a.x, b.x) <= frame.x || Math.min(a.x, b.x) >= right);
    }
    for (const wire of untouched) assert.deepEqual(wires.find(({ id }) => id === wire.id), wire);
    const horizontalLead = wires.filter(({ a, b }) => a.y === pin.y && b.y === pin.y);
    assert.ok(reachesByWire(horizontalLead, junction, elbow));
    assert.ok(wires.every((wire) => wire.id === junctionTrunk.id || !orthogonalWiresOverlap(wire, junctionTrunk)));
    assert.ok(reachesByWire(wires, moved, end));
    assert.deepEqual(
      projectNativeFiles(changed).files.find(({ name }) => name === 'sheets/stage.kicad_sch'),
      original.files.find(({ name }) => name === 'sheets/stage.kicad_sch'),
    );
    assert.equal(core.undo(), true);
    assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), original);
  }
});

test('a nested sheet edit round-trips through snapshots and Save as without rewriting its siblings', () => {
  const initial = createBlankProject();
  const core = new ProjectCore(initial);
  const root = initial.schematic.id;
  const add = (schematicId: string, name: string) =>
    core.execute('schematic.sheet.create', {
      schematicId,
      name,
      fileName: name + '.kicad_sch',
      position: { x: 0, y: 0 },
      pins: [],
    }) as { schematicId: string; blockId: string };
  const buck = add(root, 'Buck');
  const input = add(root, 'Filter');
  const power = add(buck.schematicId, 'Power');
  const before = projectNativeFiles(core.getSnapshot().project!);
  assert.throws(() => add(input.schematicId, 'POWER'), /already in the project/);
  for (const name of ['sheets/Other', '../Other', 'folder\\Other'])
    assert.throws(() => add(input.schematicId, name), /without a directory/);
  assert.deepEqual(core.getNativeFiles(), before);
  core.execute('schematic.label', {
    schematicId: power.schematicId,
    text: 'SW',
    position: { x: 12.7, y: 12.7 },
  });
  const live = core.getSnapshot().project!;
  const after = projectNativeFiles(live);
  assert.deepEqual(
    after.files.filter(({ name }) => name !== 'sheets/Power.kicad_sch'),
    before.files.filter(({ name }) => name !== 'sheets/Power.kicad_sch'),
  );
  const reopened = projectFromNativeFiles(
    projectNativeFiles(parseProject(serializeProject(live)), 'Converter.kicad_pro'),
  );
  const pages = projectSchematicPages(reopened);
  assert.deepEqual(
    pages.map(({ circuit }) => circuit.id),
    [root, buck.schematicId, power.schematicId, input.schematicId],
  );
  assert.equal(pages[2].circuit.labels[0].text, 'SW');
  assert.equal(pages[2].parentId, buck.schematicId);
  assert.equal(pages[2].blockId, power.blockId);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), before);
});

test('native hierarchy rejects missing or escaping children and reports mismatched ports in ERC', async () => {
  const initial = createBlankProject();
  const core = new ProjectCore(initial);
  core.execute('schematic.sheet.create', {
    schematicId: initial.schematic.id,
    name: 'Child',
    fileName: 'Child.kicad_sch',
    position: { x: 0, y: 0 },
    pins: [{ name: 'VIN', shape: 'input' }],
  });
  const packet = projectNativeFiles(core.getSnapshot().project!);
  const orphaned = JSON.parse(serializeProject(core.getSnapshot().project!));
  delete orphaned.nativeFiles;
  assert.throws(() => parseProject(JSON.stringify(orphaned)), /complete native project files/);
  assert.throws(
    () =>
      projectFromNativeFiles({
        ...packet,
        files: packet.files.filter(({ name }) => name !== 'sheets/Child.kicad_sch'),
      }),
    /missing schematic file/,
  );
  for (const [from, to, count] of [['"VIN"', '"VCC"', 2], ['(shape input)', '(shape output)', 1]] as const) {
    const changed = {
      ...packet,
      files: packet.files.map((file) => file.name === 'sheets/Child.kicad_sch'
        ? { ...file, source: file.source.replace(from, to) } : file),
    };
    const project = projectFromNativeFiles(changed);
    assert.deepEqual(projectNativeFiles(project), changed);
    const report = await new ProjectCore(project).query('schematic.erc', {
      schematicId: project.schematic.id,
    }) as import('../../lib/design-rule-checks').RuleCheckResult;
    const issues = report.issues.filter(({ ruleId }) => ruleId === 'erc.sheet-interface');
    assert.equal(issues.length, count);
    assert.ok(issues.every((issue) => issue.schematicId && issue.severity === 'error'));
  }
  for (const [file, match, replacement, error] of [
    [
      packet.entry.replace(/\.kicad_pro$/, '.kicad_sch'),
      '"sheets/Child.kicad_sch"',
      '"../Child.kicad_sch"',
      /contained relative/,
    ],
  ] as const) {
    assert.throws(
      () =>
        projectFromNativeFiles({
          ...packet,
          files: packet.files.map((entry) =>
            entry.name === file
              ? { ...entry, source: entry.source.replace(match, replacement) }
              : entry,
          ),
        }),
      error,
    );
  }
});

test('adding a child retains populated PCB links and removes deleted root packages in the same edit', () => {
  const project = exampleProject();
  const core = new ProjectCore(project);
  const savedBoard = () =>
    projectNativeFiles(core.getSnapshot().project!).files.find(({ name }) => name.endsWith('.kicad_pcb'))!
      .source;
  assert.ok(project.pcb?.footprints.some(({ symbolId }) => symbolId));
  const original = savedBoard();
  core.execute('schematic.sheet.create', {
    schematicId: project.schematic.id,
    name: 'Child',
    fileName: 'Child.kicad_sch',
    position: { x: 50, y: 50 },
    pins: [],
  });
  const current = core.getSnapshot().project!;
  assert.deepEqual(current.pcb?.footprints, project.pcb?.footprints);
  assert.equal(savedBoard(), original);
  const removed = project.pcb!.footprints.find(({ symbolId }) => symbolId)!.symbolId;
  core.replaceSchematic({
    ...current.schematic,
    parts: current.schematic.parts.filter(({ id }) => id !== removed),
  });
  assert.ok(core.getSnapshot().project?.pcb?.footprints.every(({ symbolId }) => symbolId !== removed));
  assert.notEqual(savedBoard(), original);
  assert.equal(core.undo(), true);
  assert.equal(savedBoard(), original);
  assert.equal(core.undo(), true);
  assert.ok(core.getSnapshot().project?.pcb?.footprints.some(({ symbolId }) => symbolId));
  assert.equal(savedBoard(), original);
});

test('private snapshots reject additional schematic data', () => {
  const snapshot = JSON.parse(serializeProject(exampleProject()));
  snapshot.additionalSchematics = [{ schematic: snapshot.schematic }];
  assert.throws(() => parseProject(JSON.stringify(snapshot)), /additionalSchematics/);
});

test('schematic edits and native exports address the current identity', () => {
  const original = exampleProject();
  const [part, ...remaining] = original.schematic.parts;
  const schematic = { ...original.schematic, parts: [{ ...part, value: '22k' }, ...remaining] };
  const edited = replaceSchematic(original, schematic);
  const restored = parseProject(serializeProject(edited));
  const exported = parseCircuit(exportKiCad(restored, 'schematic', schematic.id));
  assert.equal(exported.id, schematic.id);
  assert.equal(exported.parts[0].value, '22k');
  assert.equal(edited.pcb, original.pcb);
  assert.match(exportKiCad(restored, 'pcb'), /\(property "Value" "22k"/);
  assert.throws(() => exportKiCad(restored, 'schematic', crypto.randomUUID()), /no longer/);
  assert.throws(() => replaceSchematic(restored, emptyCircuit()), /no longer/);
});
