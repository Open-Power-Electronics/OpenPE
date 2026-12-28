import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ProjectCore } from '../../core/project-core';
import {
  createPart,
  emptyCircuit,
  parseCircuit,
  pinPositions,
  serializeCircuit,
  uid,
} from '../../lib/circuit';
import { ownProject, isOwnedProject } from '../../lib/project/immutable';
import {
  createProject,
  parseProject,
  serializeProject,
  validateProject,
  type Project,
} from '../../lib/project/model';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  projectSchematicSymbols,
} from '../../lib/kicad/project';
import { displayPartValue, partFields } from '../../lib/library/catalog';
import { PCBProjectSync, schematicPCBSourceFingerprint } from '../../lib/pcb/project-sync';
import { schematicPCBNets, updatePCBFromSchematic } from '../../lib/pcb/sync';
import { saveAnnotation } from '../../lib/schematic/edit';
import { child, children, parseSExpr, val } from '../../lib/kicad/sexpr';
import { runSchematicERC } from '../../lib/schematic/erc';
import { schematicSheetBlocks, schematicSheetPorts } from '../../lib/schematic/hierarchy';
import { spiceCircuitForPages, spiceNets } from '../../plugins/spice-simulation/domain/spice';

test('hierarchical PCB synchronization joins sheet ports, isolates local labels and retains child paths through Save and undo', () => {
  const initial = fixture(true);
  const sync = new PCBProjectSync(initial);
  sync.sources.set(detail.id, detail);
  const core = new ProjectCore(initial, {
    prepare: (next, previous) => sync.prepare(next, previous)?.project ?? next,
  });
  const makeChild = (schematicId: string, name: string) =>
    core.execute('schematic.sheet.create', {
      schematicId,
      name,
      fileName: `${name}.kicad_sch`,
      position: { x: name === 'Sibling' ? 100 : 50, y: 50 },
      pins: [{ name: 'PORT', shape: 'passive' }],
    }) as { schematicId: string; blockId: string };
  const rootId = initial.schematic.id;
  const parent = makeChild(rootId, 'Parent');
  const leaf = makeChild(parent.schematicId, 'Leaf');
  const other = makeChild(rootId, 'Sibling');
  const current = () => core.getSnapshot().project!;
  const sheet = (id: string) =>
    projectSchematicPages(current()).find(({ circuit }) => circuit.id === id)!.circuit;
  const link = (parentId: string, childBlock: string, start: { x: number; y: number }) => {
    const circuit = sheet(parentId);
    const { x, y } = schematicSheetBlocks(circuit).find(({ id }) => id === childBlock)!.pins[0];
    const end = { x, y };
    const corner = { x: end.x, y: start.y };
    core.replaceSchematic({
      ...circuit,
      wires: [
        ...circuit.wires,
        { id: uid(), a: { x: start.x, y: start.y }, b: corner },
        { id: uid(), a: corner, b: end },
      ],
    });
  };
  const root = { ...sheet(rootId), libraries: { ...sheet(rootId).libraries } };
  const ground = createPart(root, 'GND', 25.4, 25.4);
  core.replaceSchematic({ ...root, parts: [...root.parts, ground] });
  link(rootId, parent.blockId, root.labels[0]);
  link(parent.schematicId, leaf.blockId, schematicSheetPorts(sheet(parent.schematicId))[0]);
  const addResistor = (id: string, ref: string) => {
    const circuit = { ...sheet(id), libraries: { ...sheet(id).libraries } };
    const part = createPart(circuit, 'R', 25.4, 25.4);
    part.ref = ref;
    part.fields = { Footprint: detail.id };
    const [a, b] = pinPositions(part, circuit.libraries[part.libId]);
    const port = schematicSheetPorts(circuit)[0];
    const corner = { x: a.x, y: port.y };
    core.replaceSchematic({
      ...circuit,
      parts: [...circuit.parts, part],
      wires: [
        { id: uid(), a, b: corner },
        { id: uid(), a: corner, b: { x: port.x, y: port.y } },
      ],
      labels: [{ ...b, id: uid(), text: 'SENSE' }],
    });
    return part;
  };
  const r2 = addResistor(leaf.schematicId, 'R2');
  const r3 = addResistor(other.schematicId, 'R3');
  const board = current().pcb!;
  const footprint = (id: string) => board.footprints.find(({ symbolId }) => symbolId === id)!;
  const net = (id: string, number: string) =>
    footprint(id).pads.find((p) => p.number === number)?.netId;
  assert.equal(net(initial.schematic.parts[0].id, '1'), net(r2.id, '1'));
  assert.ok(net(r2.id, '2'));
  assert.ok(net(r3.id, '2'));
  assert.notEqual(net(r2.id, '2'), net(r3.id, '2'));
  const spice = spiceNets(spiceCircuitForPages(projectSchematicPages(current())));
  assert.equal(spice.node(root.parts[0], '1'), spice.node(r2, '1'));
  assert.notEqual(spice.node(r2, '2'), spice.node(r3, '2'));
  const packet = projectNativeFiles(parseProject(serializeProject(current())), 'Renamed.kicad_pro');
  const nativeBoard = parseSExpr(
    packet.files.find(({ name }) => name.endsWith('.kicad_pcb'))!.source,
  );
  const nativeR2 = children(nativeBoard, 'footprint').find(
    (node) => val(child(node, 'uuid')) === footprint(r2.id).id,
  )!;
  assert.equal(
    val(child(nativeR2, 'path')),
    `/${rootId}/${parent.blockId}/${leaf.blockId}/${r2.id}`,
  );
  const reopened = projectFromNativeFiles(packet);
  assert.equal(
    reopened.pcb!.footprints.find(({ id }) => id === footprint(r2.id).id)!.symbolId,
    r2.id,
  );
  assert.equal(projectSchematicSymbols(reopened).parts.length, 4);
  const nativePath = `/${rootId}/${parent.blockId}/${leaf.blockId}/${r2.id}`;
  const relative = {
    ...packet,
    files: packet.files.map((file) =>
      file.name.endsWith('.kicad_pcb')
        ? { ...file, source: file.source.replace(nativePath, nativePath.slice(rootId.length + 1)) }
        : file,
    ),
  };
  const relativeBoard = projectFromNativeFiles(relative);
  assert.equal(
    relativeBoard.pcb!.footprints.find(({ id }) => id === footprint(r2.id).id)?.symbolId,
    r2.id,
  );
  assert.deepEqual(projectNativeFiles(relativeBoard).files, relative.files);
  core.execute('part.section', {
    schematicId: leaf.schematicId,
    partId: r2.id,
    section: 'simulation',
  });
  assert.ok(current().pcb!.footprints.every(({ symbolId }) => symbolId !== r2.id));
  assert.ok(core.undo());
  assert.equal(current().pcb, board);
});

const detail = {
  id: 'Test:TwoPin',
  footprint: parseSExpr(`(footprint "TwoPin" (layer "F.Cu")
    (pad "1" thru_hole rect (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask"))
    (pad "2" thru_hole circle (at 2.54 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask")))`),
};

function fixture(withBoard = false) {
  const circuit = emptyCircuit();
  const part = createPart(circuit, 'R', 10.16, 10.16);
  part.fields = { Footprint: detail.id };
  circuit.parts.push(part);
  circuit.labels = pinPositions(part, circuit.libraries[part.libId]).map((pin, index) => ({
    ...pin,
    id: uid(),
    text: index ? 'OUT' : 'IN',
  }));
  const project = createProject(circuit);
  if (withBoard)
    project.pcb = updatePCBFromSchematic(circuit, undefined, new Map([[detail.id, detail]])).board;
  return project;
}

test('numbered mechanical slots stay independent of same-number electrical pads through sync and replacement', () => {
  const project = fixture();
  const footprint = [
    ...detail.footprint.slice(0, 3),
    parseSExpr(
      '(pad "1" np_thru_hole oval (at 5 3 90) (size 1 2) (drill oval 1 1.5) (layers "*.Mask"))',
    ),
    parseSExpr(
      '(pad "MH2" np_thru_hole oval (at 5 9) (size 1 2) (drill oval 1 2) (layers "*.Mask"))',
    ),
    ...detail.footprint.slice(3),
  ];
  const sources = new Map([[detail.id, { ...detail, footprint }]]);
  project.pcb = updatePCBFromSchematic(project.schematic, undefined, sources).board;
  validateProject(project);
  const [mechanical, second, pin] = project.pcb.footprints[0].pads;
  assert.equal(mechanical.number, pin.number);
  assert.equal(mechanical.netId, null);
  assert.equal(second.number, 'MH2');
  assert.ok(pin.netId);

  project.schematic.labels[0].text = 'VIN';
  const id = 'Test:Replacement';
  const replacement = [...footprint.slice(0, 3), ...footprint.slice(3).reverse()];
  replacement[1] = '"Replacement"';
  sources.set(id, { id, footprint: replacement });
  project.schematic.parts[0].fields!.Footprint = id;
  project.pcb = updatePCBFromSchematic(project.schematic, project.pcb, sources).board;
  validateProject(project);
  const pads = project.pcb.footprints[0].pads;
  assert.deepEqual(
    pads.find((pad) => pad.id === mechanical.id),
    mechanical,
  );
  assert.deepEqual(
    pads.find((pad) => pad.id === second.id),
    second,
  );
  assert.equal(pads.find((pad) => pad.id === pin.id)?.netId, pin.netId);
  assert.equal(project.pcb.nets.find((net) => net.id === pin.netId)?.name, 'VIN');
  const invalid = structuredClone(project);
  invalid.pcb!.footprints[0].pads.find((pad) => pad.id === mechanical.id)!.netId = pin.netId;
  assert.throws(() => validateProject(invalid), /mechanical pads cannot carry an electrical net/);
});

test('owned loaded boards reuse preparation while board and project-name edits stay authoritative', () => {
  const initial = fixture(true);
  const project = ownProject(initial);
  const sync = new PCBProjectSync(project);
  const first = sync.prepare(project)!;
  assert.equal(first.project, project);
  assert.equal(sync.prepare(project), first);
  assert.throws(() => first.warnings.push('poisoned'), TypeError);

  const boardEdit = structuredClone(project);
  boardEdit.pcb!.footprints[0].x += 1.27;
  boardEdit.name = 'Renamed project';
  const next = ownProject(boardEdit, project);
  assert.equal(next.schematic, project.schematic);
  const prepared = sync.prepare(next)!;
  assert.equal(prepared.project, next);
  assert.equal(prepared.project.pcb, next.pcb);
  assert.equal(sync.prepare(next), prepared);
  assert.equal(sync.sources.size, 0);
});

test('mutable and shallow-frozen projects cannot reuse a stale board-source fingerprint', () => {
  const project = fixture(true);
  const sync = new PCBProjectSync(project);
  assert.equal(sync.prepare(project)!.project, project);
  Object.freeze(project);
  project.schematic.labels[0].text = 'VIN';
  const prepared = sync.prepare(project)!;
  assert.ok(prepared.project.pcb!.nets.some((net) => net.name === 'VIN'));
  assert.ok(project.pcb!.nets.some((net) => net.name === 'IN'));
  project.schematic.parts[0].x = NaN;
  assert.throws(() => sync.prepare(project), /invalid|finite|number/i);
});

test('missing footprint sources retry and materialized cached results cannot be mutated', () => {
  const project = ownProject(fixture());
  const sync = new PCBProjectSync();
  assert.equal(sync.prepare(project), null);
  sync.sources.set(detail.id, detail);
  const prepared = sync.prepare(project)!;
  assert.ok(prepared.project.pcb);
  assert.ok(isOwnedProject(prepared.project));
  assert.equal(sync.prepare(project), prepared);
  assert.equal(sync.prepare(prepared.project), prepared);
  const before = serializeProject(prepared.project);
  assert.throws(() => {
    prepared.project.pcb!.footprints[0].x = 999;
  }, TypeError);
  assert.throws(() => prepared.warnings.push('poisoned'), TypeError);
  assert.equal(sync.prepare(structuredClone(project)), prepared);
  assert.equal(serializeProject(sync.prepare(project)!.project), before);
});

test('owned participation changes preserve a loaded board and package aliases', () => {
  const initial = fixture(true);
  initial.pcb!.footprints[0].libraryId = 'OriginalEmbeddedPackage';
  initial.schematic.parts[0].fields!.Footprint = 'SourceLibrary:OriginalPackage';
  const project = ownProject(initial);
  const sync = new PCBProjectSync(project);
  const changed = structuredClone(project);
  changed.schematic.parts[0].excludeFromSimulation = true;
  const next = ownProject(changed, project);
  const prepared = sync.prepare(next)!;
  assert.equal(prepared.project, next);
  assert.equal(prepared.project.pcb, project.pcb);
  assert.equal(sync.sources.size, 0);
});

function nativeLM2596() {
  const stem = 'lm2596-to220-5-buck';
  return projectFromNativeFiles({
    entry: stem + '.kicad_pro',
    files: ['kicad_pro', 'kicad_sch', 'kicad_pcb'].map((extension) => ({
      name: stem + '.' + extension,
      source: readFileSync(
        new URL(`../../examples/references/${stem}/${stem}.${extension}`, import.meta.url),
        'utf8',
      ),
    })),
  });
}

test('native custom symbol properties survive reopening without changing ERC or PCB connectivity', () => {
  const initial = fixture(true);
  const baseline = projectFromNativeFiles(new ProjectCore(initial).getNativeFiles());
  const field = 'OpenPE.Parasitics.Connection';
  initial.schematic.parts[0].fields![field] = 'series';
  const core = new ProjectCore(initial);
  const bytes = core.getNativeFiles();
  const reopened = projectFromNativeFiles(bytes);
  assert.equal(partFields(reopened.schematic.parts[0])[field], 'series');
  assert.deepEqual(runSchematicERC(reopened.schematic), runSchematicERC(baseline.schematic));
  const updated = updatePCBFromSchematic(reopened.schematic, reopened.pcb!, new Map());
  assert.equal(updated.changed, false);
  assert.deepEqual(updated.board.nets, baseline.pcb!.nets);
  assert.deepEqual(new ProjectCore(reopened).getNativeFiles(), bytes);
});

function withVirtualIsland(project: Project): Project {
  let island = emptyCircuit();
  for (const id of ['Device:R', 'Device:L'])
    if (project.schematic.libraries[id]) island.libraries[id] = project.schematic.libraries[id];
  const resistor = createPart(island, 'R', 508, 508);
  resistor.ref = 'R99';
  const inductor = createPart(island, 'L', 533.4, 508);
  inductor.ref = 'L99';
  island.parts.push(resistor, inductor);
  const [a, b] = pinPositions(resistor, island.libraries[resistor.libId]);
  const [c, d] = pinPositions(inductor, island.libraries[inductor.libId]);
  island.wires.push({ id: uid(), a: b, b: c });
  island.labels.push(
    { id: uid(), ...a, text: 'VIRTUAL_TEST_1' },
    { id: uid(), ...d, text: 'VIRTUAL_TEST_2' },
  );
  island = parseCircuit(serializeCircuit(island));
  for (const part of island.parts) child(part.raw!, 'on_board')![1] = 'no';
  const original = project.schematic;
  const schematic = saveAnnotation(
    {
      ...original,
      parts: [...original.parts, ...island.parts],
      wires: [...original.wires, ...island.wires],
      labels: [...original.labels, ...island.labels],
      libraries: { ...island.libraries, ...original.libraries },
    },
    'Simulation-only circuit',
    { x: 508, y: 533.4 },
  ).circuit;
  return { ...project, schematic };
}

test('same-sheet isolated virtual components preserve a loaded native board through Core and undo', async () => {
  const project = nativeLM2596();
  const sync = new PCBProjectSync(project);
  const core = new ProjectCore(project, {
    prepare: (next) => sync.prepare(next)?.project ?? next,
  });
  const before = core.getSnapshot();
  const original = core.getNativeFiles();
  const next = withVirtualIsland(before.project!);
  assert.notEqual(
    schematicPCBSourceFingerprint(next),
    schematicPCBSourceFingerprint(before.project!),
  );
  assert.ok(schematicPCBNets(next.schematic).some((net) => net.name === 'VIRTUAL_TEST_1'));
  assert.equal(core.commitProject(next), true);
  const after = core.getSnapshot();
  assert.equal(after.undoDepth, 1);
  assert.equal(after.project!.schematic.id, before.project!.schematic.id);
  assert.equal(after.project!.pcb, before.project!.pcb);
  assert.equal(sync.sources.size, 0);
  assert.equal(
    core.getNativeFiles().files.find((file) => file.name.endsWith('.kicad_pcb'))!.source,
    original.files.find((file) => file.name.endsWith('.kicad_pcb'))!.source,
  );
  let loads = 0;
  assert.equal(
    (
      await sync.resolve(
        after.project!,
        async () => {
          loads++;
          return detail;
        },
        new AbortController().signal,
      )
    ).project,
    after.project,
  );
  assert.equal(loads, 0);
  core.undo();
  assert.deepEqual(core.getNativeFiles(), original);
  core.redo();
  assert.equal(core.getSnapshot().project!.pcb, before.project!.pcb);
});

test('physical updates ignore isolated no-board nets before and after a physical rail rename', () => {
  const original = fixture(true);
  const next = withVirtualIsland(original);
  const first = updatePCBFromSchematic(next.schematic, original.pcb!, new Map());
  assert.equal(first.changed, false);
  assert.equal(first.board, original.pcb);
  next.schematic.labels.find((label) => label.text === 'IN')!.text = 'VIN';
  const second = updatePCBFromSchematic(next.schematic, first.board, new Map());
  assert.ok(second.board.nets.some((net) => net.name === 'VIN'));
  assert.ok(!second.board.nets.some((net) => net.name.startsWith('VIRTUAL_TEST_')));
  const third = updatePCBFromSchematic(next.schematic, second.board, new Map());
  assert.equal(third.changed, false);
  assert.equal(third.board, second.board);
});

test('a no-board terminal label connected to a physical pin still synchronizes its rail name', () => {
  const project = withVirtualIsland(fixture());
  const physical = project.schematic.parts[0];
  const virtual = project.schematic.parts.find((part) => part.ref === 'R99')!;
  const physicalPin = pinPositions(physical, project.schematic.libraries[physical.libId])[0];
  const virtualPin = pinPositions(virtual, project.schematic.libraries[virtual.libId])[0];
  project.schematic.labels = project.schematic.labels.filter((label) => label.text !== 'IN');
  project.schematic.wires.push({ id: uid(), a: physicalPin, b: virtualPin });
  project.pcb = updatePCBFromSchematic(
    project.schematic,
    undefined,
    new Map([[detail.id, detail]]),
  ).board;
  assert.ok(project.pcb.nets.some((net) => net.name === 'VIRTUAL_TEST_1'));
  const sync = new PCBProjectSync(project);
  const changed = structuredClone(project);
  changed.schematic.labels.find((label) => label.text === 'VIRTUAL_TEST_1')!.text = 'VIN';
  const result = sync.prepare(ownProject(changed))!;
  assert.notEqual(result.project.pcb, project.pcb);
  assert.ok(result.project.pcb!.nets.some((net) => net.name === 'VIN'));
  assert.ok(!result.project.pcb!.nets.some((net) => net.name === 'VIRTUAL_TEST_2'));
});

test('physical equivalence never hides package, geometry or pin-library changes', () => {
  const project = ownProject(fixture(true));
  const changed = withVirtualIsland(project);
  const sync = new PCBProjectSync(project);
  assert.equal(sync.prepare(ownProject(changed))!.project.pcb, project.pcb);
  const assignment = structuredClone(changed);
  assignment.schematic.parts[0].fields!.Footprint = 'Test:Other';
  assert.equal(sync.prepare(ownProject(assignment)), null);
  const geometry = structuredClone(changed);
  geometry.schematic.parts[0].x += 1.27;
  assert.notEqual(sync.prepare(ownProject(geometry))!.project.pcb, project.pcb);
  const library = structuredClone(changed);
  const unit = children(library.schematic.libraries['Device:R'], 'symbol').find(
    (symbol) => children(symbol, 'pin').length,
  )!;
  child(children(unit, 'pin')[0], 'at')![1] = '1.27';
  assert.notEqual(sync.prepare(ownProject(library))!.project.pcb, project.pcb);
});

test('a loaded board remains viewable when its unchanged schematic cannot compile physical nets', () => {
  const project = fixture(true);
  project.schematic.labels.push({ ...project.schematic.labels[0], id: uid(), text: 'CONFLICT' });
  assert.throws(() => schematicPCBNets(project.schematic), /conflicting names/);
  const sync = new PCBProjectSync(project);
  assert.equal(sync.prepare(project)!.project, project);
});

test('native LM2596 Value edits retain source net aliases, copper, fills and packages in one undo', () => {
  const project = nativeLM2596();
  const sync = new PCBProjectSync(project);
  const core = new ProjectCore(project, {
    prepare: (next) => sync.prepare(next)?.project ?? next,
  });
  const before = core.getSnapshot();
  const original = core.getNativeFiles();
  const board = before.project!.pcb!;
  const part = before.project!.schematic.parts.find((part) => part.ref === 'R1')!;
  const footprint = board.footprints.find((footprint) => footprint.symbolId === part.id)!;
  assert.ok(board.nets.some((net) => net.name === '/VIN'));
  assert.ok(board.nets.some((net) => net.name === 'Net-(U1-FB)'));
  assert.ok(board.zones.some((zone) => zone.filledPolygons?.length));

  core.execute('part.properties', {
    schematicId: before.project!.schematic.id,
    partId: part.id,
    value: '22k',
  });
  const after = core.getSnapshot();
  assert.equal(after.project!.pcb, board, 'A caption edit retains the entire authoritative board.');
  assert.equal(after.undoDepth, 1);
  const changed = core.getNativeFiles();
  const boardRoot = (bundle: typeof original) =>
    parseSExpr(bundle.files.find((file) => file.name.endsWith('.kicad_pcb'))!.source);
  const originalBoard = boardRoot(original);
  const editedBoard = boardRoot(changed);
  for (const kind of ['net', 'segment', 'via'])
    assert.deepEqual(children(editedBoard, kind), children(originalBoard, kind), kind);
  const editedFootprint = children(editedBoard, 'footprint').find(
    (node) => val(child(node, 'uuid')) === footprint.id,
  )!;
  assert.equal(
    val(
      children(editedFootprint, 'property').find((node) => val(node) === 'Value'),
      2,
    ),
    '22k',
    'Native PCB captions still follow the accepted schematic Value.',
  );
  const reopened = projectFromNativeFiles(changed).pcb!;
  const originalReopened = projectFromNativeFiles(original).pcb!;
  for (const key of ['nets', 'tracks', 'vias', 'zones'] as const)
    assert.deepEqual(reopened[key], originalReopened[key], key);
  assert.deepEqual(
    reopened.footprints.map((footprint) => footprint.id),
    board.footprints.map((footprint) => footprint.id),
  );
  core.undo();
  assert.deepEqual(core.getNativeFiles(), original);
  assert.equal(core.getSnapshot().canUndo, false);
});

test('linked Sim.Params Value and metadata edits retain a loaded native board', () => {
  const project = nativeLM2596();
  const part = project.schematic.parts.find((part) => part.ref === 'R1')!;
  part.value = '${SIM.PARAMS}';
  part.fields = { ...partFields(part), 'Sim.Params': 'r=10k', Description: 'Original resistor' };
  const sync = new PCBProjectSync(project);
  const core = new ProjectCore(project, {
    prepare: (next) => sync.prepare(next)?.project ?? next,
  });
  const before = core.getSnapshot();
  const original = core.getNativeFiles();
  const ownedPart = before.project!.schematic.parts.find((item) => item.id === part.id)!;
  core.execute('part.properties', {
    schematicId: before.project!.schematic.id,
    partId: part.id,
    value: '22k',
    fields: Object.entries(partFields(ownedPart)).map(([name, value]) => ({
      name,
      value: name === 'Description' ? 'Updated resistor' : value,
    })),
  });
  const after = core.getSnapshot();
  const edited = after.project!.schematic.parts.find((item) => item.id === part.id)!;
  assert.equal(displayPartValue(edited), '22k');
  assert.equal(partFields(edited)['Sim.Params'], 'r=22k');
  assert.equal(partFields(edited).Description, 'Updated resistor');
  assert.equal(after.project!.pcb, before.project!.pcb);
  assert.equal(after.undoDepth, 1);
  assert.equal(sync.sources.size, 0);
  core.undo();
  assert.deepEqual(core.getNativeFiles(), original);
});

test('power Value changes still rename physical rails on a loaded board', () => {
  const initial = fixture();
  const pins = pinPositions(initial.schematic.parts[0], initial.schematic.libraries['Device:R']);
  initial.schematic.labels.shift();
  const power = createPart(initial.schematic, 'GND', pins[0].x, pins[0].y);
  initial.schematic.parts.push(power);
  initial.pcb = updatePCBFromSchematic(
    initial.schematic,
    undefined,
    new Map([[detail.id, detail]]),
  ).board;
  const project = ownProject(initial);
  assert.ok(project.pcb!.nets.some((net) => net.name === 'GND'));
  const sync = new PCBProjectSync(project);
  const changed = structuredClone(project);
  changed.schematic.parts.find((part) => part.id === power.id)!.value = 'PGND';
  const result = sync.prepare(ownProject(changed, project))!;
  assert.notEqual(result.project.pcb, project.pcb);
  assert.ok(result.project.pcb!.nets.some((net) => net.name === 'PGND'));
  assert.ok(!result.project.pcb!.nets.some((net) => net.name === 'GND'));
});

test('caption projection retains footprint, reference, electrical geometry and library guards', () => {
  const project = fixture(true);
  const original = schematicPCBSourceFingerprint(project);
  const changed = (mutate: (next: typeof project) => void) => {
    const next = structuredClone(project);
    mutate(next);
    return schematicPCBSourceFingerprint(next);
  };
  assert.notEqual(
    changed((next) => {
      next.schematic.parts[0].fields!.Footprint = 'Test:Other';
    }),
    original,
  );
  assert.notEqual(
    changed((next) => {
      next.schematic.parts[0].ref = 'R2';
    }),
    original,
  );
  assert.notEqual(
    changed((next) => {
      next.schematic.parts[0].x += 1.27;
    }),
    original,
  );
  assert.notEqual(
    changed((next) => {
      next.schematic.labels[0].text = 'VIN';
    }),
    original,
  );
  assert.notEqual(
    changed((next) => {
      next.schematic.libraries['Device:R'].push(['power']);
    }),
    original,
  );
  assert.equal(
    changed((next) => {
      next.schematic.parts[0].fields!.Footprint = '  Test:TwoPin  ';
    }),
    original,
  );
});

test('a repeated physical comparison keeps missing package resolution retryable', async () => {
  const project = ownProject(fixture(true));
  const sync = new PCBProjectSync(project);
  const changed = structuredClone(project);
  const replacement = structuredClone(detail);
  replacement.id = 'Test:Pending';
  replacement.footprint[1] = 'Pending';
  changed.schematic.parts[0].fields!.Footprint = replacement.id;
  const pending = ownProject(changed, project);
  const signal = new AbortController().signal;
  assert.equal(sync.prepare(pending, project), null);
  assert.equal(sync.prepare(pending), null);
  await assert.rejects(sync.resolve(pending, async () => {
    throw new Error('Pending library');
  }, signal), /Pending library/);
  assert.equal(sync.prepare(pending), null);
  const result = await sync.resolve(pending, async (id) => {
    assert.equal(id, replacement.id);
    return replacement;
  }, signal);
  assert.equal(result.project.pcb!.footprints[0].libraryId, replacement.id);
  assert.equal(sync.prepare(pending), result);
  assert.equal(sync.prepare(project)!.project, project);
  assert.equal(project.pcb!.footprints[0].libraryId, detail.id);
});

test('replacement notices survive the normalized follow-up snapshot', () => {
  const project = ownProject(fixture(true));
  const sync = new PCBProjectSync(project);
  const replacement = structuredClone(detail);
  replacement.id = 'Test:Replacement';
  replacement.footprint[1] = 'Replacement';
  child(children(replacement.footprint, 'pad')[1], 'at')![1] = '5.08';
  sync.sources.set(replacement.id, replacement);
  const changed = structuredClone(project);
  changed.schematic.parts[0].fields!.Footprint = replacement.id;
  const next = ownProject(changed, project);
  const prepared = sync.prepare(next)!;
  assert.ok(prepared.warnings.some((warning) => warning.includes('alignment')));
  assert.equal(sync.prepare(prepared.project), prepared);
  assert.equal(sync.prepare(structuredClone(prepared.project)), prepared);
});

test('cancelled immutable-source resolution cannot publish a footprint or prepared result', async () => {
  const project = ownProject(fixture());
  const source = serializeProject(project);
  const sync = new PCBProjectSync();
  const controller = new AbortController();
  await assert.rejects(
    sync.resolve(
      project,
      async () => {
        controller.abort();
        return detail;
      },
      controller.signal,
    ),
    /abort/i,
  );
  assert.equal(sync.sources.size, 0);
  assert.equal(sync.prepare(project), null);
  assert.equal(serializeProject(project), source);
});
