import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProjectCore } from '../../core/project-core';
import { createPart, emptyCircuit, uid } from '../../lib/circuit';
import { createBlankProject } from '../../lib/project/blank';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
  projectSchematicSymbols,
  type KiCadProjectFiles,
} from '../../lib/kicad/project';
import { createProject, parseProject, serializeProject } from '../../lib/project/model';
import { schematicConnectivity } from '../../lib/schematic/connectivity';
import { schematicSheetBlocks, schematicSheetPorts } from '../../lib/schematic/hierarchy';
import { exportSchematicNetlist } from '../../lib/schematic/netlist-export';
import { updatePCBFromSchematic } from '../../lib/pcb/sync';
import { child, children, parseSExpr, quote, val, writeSExpr } from '../../lib/kicad/sexpr';

function sharedDrawing() {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  const root = project.schematic.id;
  for (const [index, name] of ['Left', 'Right'].entries())
    core.execute('schematic.sheet.create', {
      schematicId: root, name, fileName: name + '.kicad_sch',
      position: { x: 80 * index, y: 0 }, pins: [{ name: 'IN', shape: 'input' }],
    });
  const files = projectNativeFiles(core.getSnapshot().project!);
  const [a, b] = schematicSheetBlocks(core.getSnapshot().project!.schematic);
  const drawing = emptyCircuit();
  const part = createPart(drawing, 'R', 10.16, 20.32);
  part.fields = { Footprint: 'Test:TwoPin' };
  drawing.parts.push(part);
  const source = projectNativeFiles(createProject(drawing)).files.find((f) => f.name.endsWith('_sch'))!;
  const tree = parseSExpr(source.source);
  const symbol = child(tree, 'symbol')!;
  const instances = child(symbol, 'instances')!;
  instances.splice(1, instances.length - 1, ['project', quote(files.entry.replace('.kicad_pro', '')),
    ...[a, b].map((block, i) => ['path', quote('/' + root + '/' + block.id),
      ['reference', quote('R' + (i + 1))], ['unit', '1']])]);
  const left = files.files.find((f) => f.name === a.file)!;
  tree.push(...children(parseSExpr(left.source), 'hierarchical_label'));
  left.source = writeSExpr(tree);
  files.files = files.files.filter((file) => file.name !== b.file);
  const top = files.files.find((f) => f.name.endsWith('_sch') && f.name !== a.file)!;
  top.source = top.source.replace(b.file, a.file);
  return { files, a, b, root, part };
}

test('one child file retains distinct instance annotations, contacts, PCB paths and XML stamps', () => {
  const { files, a, b, root, part } = sharedDrawing();
  const project = projectFromNativeFiles(files);
  assert.deepEqual(projectNativeFiles(project), files);
  const pages = projectSchematicPages(project);
  assert.equal(pages.length, 3);
  const [, left, right] = pages;
  const symbols = projectSchematicSymbols(project);
  const { anchors, root: group } = schematicConnectivity(pages);
  for (const [index, page] of [left, right].entries()) {
    const block = [a, b][index];
    const symbol = page.circuit.parts[0];
    assert.equal(symbol.ref, 'R' + (index + 1));
    assert.equal(symbols.symbolPath!(symbol.id), `/${root}/${block.id}/${part.id}`);
    const [port] = schematicSheetPorts(page.circuit);
    assert.equal(group(anchors.get(port.id)!), group(anchors.get(block.pins[0].id)!));
  }
  assert.notEqual(group(anchors.get(a.pins[0].id)!), group(anchors.get(b.pins[0].id)!));
  const xml = exportSchematicNetlist(project);
  assert.equal(xml.split(`<source>${a.file}</source>`).length - 1, 2);
  assert.equal(xml.split(`<tstamps>${part.id}</tstamps>`).length - 1, 2);
  const core = new ProjectCore(project);
  core.execute('schematic.label', {
    schematicId: right.circuit.id, text: 'LOCAL', position: { x: 15.24, y: 0 },
  });
  const snapshot = parseProject(serializeProject(core.getSnapshot().project!));
  const renamed = projectNativeFiles(snapshot, 'Stereo.kicad_pro');
  const saved = renamed.files.filter((file) => file.name === a.file);
  assert.equal(saved.length, 1);
  const raw = child(parseSExpr(saved[0].source), 'symbol')!;
  assert.equal(val(child(raw, 'uuid')), part.id);
  assert.equal(val(children(raw, 'property').find((field) => val(field) === 'Reference'), 2), 'R1');
  const owner = child(child(raw, 'instances')!, 'project')!;
  assert.equal(val(owner), 'Stereo');
  assert.equal(children(owner, 'path').length, 2);
  const reopened = projectSchematicPages(projectFromNativeFiles(renamed)).slice(1);
  assert.deepEqual(reopened.map((p) => p.circuit.parts[0].ref), ['R1', 'R2']);
  assert.deepEqual(reopened.map((p) => p.circuit.labels[0].text), ['LOCAL', 'LOCAL']);
  assert.notEqual(reopened[0].circuit.labels[0].id, reopened[1].circuit.labels[0].id);
  assert.ok(core.undo());
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), files);
  core.execute('schematic.delete', { schematicId: root, ids: [a.id] });
  const remaining = projectSchematicPages(core.getSnapshot().project!);
  assert.equal(remaining.length, 2);
  assert.equal(remaining[1].circuit.id, right.circuit.id);
  assert.equal(remaining[1].circuit.parts[0].ref, 'R2');
});

test('one shared drawing edit updates sibling values and keeps independent PCB links and references', () => {
  const { files, part } = sharedDrawing();
  const project = projectFromNativeFiles(files);
  const footprint = parseSExpr(`(footprint "TwoPin" (layer "F.Cu")
    (pad "1" thru_hole rect (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask"))
    (pad "2" thru_hole circle (at 2.54 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask")))`);
  const id = 'Test:TwoPin';
  project.pcb = updatePCBFromSchematic(
    projectSchematicSymbols(project), undefined, new Map([[id, { id, footprint }]]),
    undefined, projectSchematicPages(project),
  ).board;
  const saved = projectNativeFiles(project);
  const board = parseSExpr(saved.files.find((file) => file.name.endsWith('_pcb'))!.source);
  const paths = children(board, 'footprint').map((item) => val(child(item, 'path')));
  assert.equal(new Set(paths).size, 2);
  assert.ok(paths.every((path) => path.endsWith('/' + part.id)));
  const core = new ProjectCore(projectFromNativeFiles(saved));
  const current = () => core.getSnapshot().project!;
  const [, left, right] = projectSchematicPages(current());
  const ids = [left, right].map((page) => page.circuit.parts[0].id);
  assert.deepEqual(current().pcb!.footprints.map((item) => item.symbolId), ids);
  core.replaceSchematic({
    ...right.circuit,
    parts: [{ ...right.circuit.parts[0], ref: 'R3', value: '470' }],
  });
  const reopened = projectFromNativeFiles(projectNativeFiles(current(), 'New.kicad_pro'));
  assert.deepEqual(projectSchematicSymbols(reopened).parts.map((p) => [p.ref, p.value]),
    [['R1', '470'], ['R3', '470']]);
  assert.deepEqual(reopened.pcb!.footprints.map((item) => item.symbolId), ids);
  core.execute('schematic.delete', { schematicId: right.circuit.id, ids: [ids[1]] });
  assert.equal(current().pcb!.footprints.length, 0);
  assert.ok(core.undo());
  assert.deepEqual(current().pcb!.footprints.map((item) => item.symbolId), ids);
});

test('new symbols get distinct annotations for siblings and stable identities after reload', () => {
  const { files } = sharedDrawing();
  const core = new ProjectCore(projectFromNativeFiles(files));
  const [, , right] = projectSchematicPages(core.getSnapshot().project!);
  const target = { ...right.circuit, libraries: { ...right.circuit.libraries } };
  const resistor = createPart(target, 'R', 40.64, 20.32);
  resistor.ref = 'R3';
  core.replaceSchematic({ ...target, parts: [...target.parts, resistor] });
  const saved = projectNativeFiles(core.getSnapshot().project!);
  const [, first, second] = projectSchematicPages(projectFromNativeFiles(saved));
  assert.deepEqual(first.circuit.parts.map((item) => item.ref), ['R1', 'R4']);
  assert.deepEqual(second.circuit.parts.map((item) => item.ref), ['R2', 'R3']);
  assert.equal(second.circuit.parts[1].id, resistor.id);
});

function hierarchy(depth: number, width: number, cycle = false): KiCadProjectFiles {
  return {
    entry: '0.kicad_sch',
    files: Array.from({ length: depth }, (_, i) => {
      const next = i + 1 < depth ? i + 1 : cycle ? 1 : undefined;
      const sheets = next === undefined ? [] : Array.from({ length: width }, (_, j) =>
        ['sheet', ['uuid', quote(uid())], ['at', String(j * 40), '0'], ['size', '25', '25'],
          ['property', '"Sheetname"', quote('Page ' + j)],
          ['property', '"Sheetfile"', quote(next + '.kicad_sch')]]);
      return {
        name: i + '.kicad_sch',
        source: writeSExpr(['kicad_sch', ['version', '20260306'], ['uuid', quote(uid())],
          ['lib_symbols'], ...sheets]),
      };
    }),
  };
}

test('nested reuse expands per path with bounded visits, depth and cycle detection', () => {
  const pages = projectSchematicPages(projectFromNativeFiles(hierarchy(4, 2)));
  assert.equal(new Set(pages.map((page) => page.circuit.id)).size, 15);
  for (const page of pages.slice(1)) {
    const parent = pages.find((candidate) => candidate.circuit.id === page.parentId)!;
    assert.ok(schematicSheetBlocks(parent.circuit).some(({ id }) => id === page.blockId));
  }
  assert.equal(projectSchematicPages(projectFromNativeFiles(hierarchy(32, 1))).length, 32);
  assert.throws(() => projectFromNativeFiles(hierarchy(33, 1)), /32 levels/);
  assert.throws(() => projectFromNativeFiles(hierarchy(10, 2)), /256 instances/);
  assert.throws(() => projectFromNativeFiles(hierarchy(4, 1, true)), /cycle/);
});

test('Core accepts larger sheet interfaces and projects over 32 pages', () => {
  const project = createBlankProject();
  const core = new ProjectCore(project);
  core.execute('schematic.sheet.create', {
    schematicId: project.schematic.id, name: 'Large', fileName: 'large.kicad_sch',
    position: { x: 0, y: 0 },
    pins: Array.from({ length: 129 }, (_, i) => ({ name: 'P' + i, shape: 'input' })),
  });
  const pages = projectSchematicPages(core.getSnapshot().project!);
  assert.equal(schematicSheetPorts(pages[1].circuit).length, 129);
  assert.equal(schematicSheetBlocks(pages[0].circuit)[0].pins.length, 129);
  assert.equal(projectSchematicPages(projectFromNativeFiles(hierarchy(2, 35))).length, 36);
});
