import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { pinPositions, uid } from '../../lib/circuit';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
} from '../../lib/kicad/project';
import { exampleProject } from '../../lib/project/example';
import { schematicNetIndex } from '../../lib/schematic/net-highlight';

const preview = 'project.net.delete.preview';
const remove = 'project.net.delete';
const schematic = { side: 'schematic', name: 'OUT' };
const pcb = { side: 'pcb', name: '/OUT' };
const names = (core: ProjectCore) =>
  schematicNetIndex(projectSchematicPages(projectFromNativeFiles(core.getNativeFiles()))).nets.map(
    (n) => n.name,
  );

test('Net deletion resolves linked pins in both directions and round-trips one undo for GUI and Agent', async () => {
  const project = projectFromNativeFiles(projectNativeFiles(exampleProject()));
  const gui = new ProjectCore(project);
  const agent = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  const before = gui.getNativeFiles();
  const original = gui.getSnapshot();
  try {
    const summary = gui.query(preview, schematic);
    assert.deepEqual(summary, {
      schematic: 'OUT',
      pcb: '/OUT',
      sheets: 1,
      wires: 2,
      labels: 1,
      powerLabels: 0,
      junctions: 0,
      tracks: 2,
      vias: 1,
      zones: 0,
      pads: 2,
    });
    assert.deepEqual(await host.query(preview, pcb, { actor: 'agent' }), summary);
    assert.equal(gui.getSnapshot(), original);
    assert.deepEqual(gui.getNativeFiles(), before);
    const result = gui.execute(remove, schematic);
    assert.deepEqual(await host.execute(remove, pcb, { actor: 'agent' }), result);
    const saved = gui.getNativeFiles();
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.equal(gui.getSnapshot().undoDepth, original.undoDepth + 1);
    const reopened = projectFromNativeFiles(saved);
    const board = reopened.pcb!;
    assert.deepEqual(names(gui), ['GND', 'IN']);
    assert.deepEqual(
      reopened.schematic.parts.map((p) => p.id),
      project.schematic.parts.map((p) => p.id),
    );
    assert.deepEqual(
      board.footprints.map((f) => f.id),
      project.pcb!.footprints.map((f) => f.id),
    );
    assert.deepEqual(board.nets.map((n) => n.name).sort(), ['/IN', 'GND']);
    assert.equal(board.tracks.length, 0);
    assert.equal(board.vias.length, 0);
    assert.equal(board.zones.length, 1);
    assert.deepEqual(
      board.footprints.flatMap((f) => f.pads.map((p) => !!p.netId)),
      [true, false, false, true],
    );
    assert.throws(() => gui.execute(remove, schematic), /no longer/);
    for (const core of [gui, agent]) {
      assert.ok(core.undo());
      assert.deepEqual(core.getNativeFiles(), before);
      assert.throws(
        () => core.execute(remove, pcb, { expectedRevision: original.revision }),
        /changed/,
      );
      assert.ok(core.redo());
      assert.deepEqual(core.getNativeFiles(), saved);
    }
  } finally {
    dispose();
  }
});

test('Ground deletion includes net-naming power symbols and zones, leaving other copper intact', () => {
  const core = new ProjectCore(exampleProject());
  const before = core.getNativeFiles();
  const target = { side: 'pcb', name: 'GND' };
  assert.deepEqual(core.query(preview, target), {
    schematic: 'GND',
    pcb: 'GND',
    sheets: 1,
    wires: 1,
    labels: 0,
    powerLabels: 1,
    junctions: 0,
    tracks: 0,
    vias: 0,
    zones: 1,
    pads: 1,
  });
  core.execute(remove, target);
  const board = projectFromNativeFiles(core.getNativeFiles()).pcb!;
  assert.deepEqual(names(core), ['IN', 'OUT']);
  assert.equal(board.zones.length, 0);
  assert.equal(board.tracks.length, 2);
  assert.equal(board.vias.length, 1);
  core.undo();
  assert.deepEqual(core.getNativeFiles(), before);
});

test('Net deletion follows hierarchy contacts across all native sheets and retains sheet interfaces', () => {
  const directory = 'tests/fixtures/schematic-hierarchy';
  const project = projectFromNativeFiles({
    entry: 'hierarchy.kicad_pro',
    files: readdirSync(directory)
      .filter((name) => /\.kicad_(pro|sch)$/.test(name))
      .map((name) => ({ name, source: readFileSync(directory + '/' + name, 'utf8') })),
  });
  const core = new ProjectCore(project);
  const before = core.getNativeFiles();
  const target = { side: 'schematic', name: '/Input Filter/VBUS' };
  assert.deepEqual(core.query(preview, target), {
    schematic: target.name,
    pcb: undefined,
    sheets: 4,
    wires: 9,
    labels: 0,
    powerLabels: 0,
    junctions: 2,
    tracks: 0,
    vias: 0,
    zones: 0,
    pads: 0,
  });
  core.execute(remove, target);
  assert.deepEqual(names(core), ['PGND', 'VIN', 'VSENSE']);
  assert.equal(projectSchematicPages(projectFromNativeFiles(core.getNativeFiles())).length, 4);
  core.undo();
  assert.deepEqual(core.getNativeFiles(), before);
});

test('Split or merged nets and locked copper or pads block the whole operation before editing', () => {
  for (const kind of ['split', 'track', 'pad', 'via', 'zone']) {
    const project = exampleProject();
    const board = project.pcb!;
    if (kind === 'split') board.footprints[1].pads[0].netId = board.nets[0].id;
    if (kind === 'track') board.tracks[0].locked = true;
    if (kind === 'pad') board.footprints[1].pads[0].locked = true;
    if (kind === 'via') board.vias[0].locked = true;
    if (kind === 'zone') board.zones[0].locked = true;
    const core = new ProjectCore(project);
    const original = core.getSnapshot();
    for (const select of [schematic, pcb]) {
      const target = kind === 'zone' ? { ...select, name: 'GND' } : select;
      const expected = kind === 'split' ? /multiple matches/ : /unlock/i;
      assert.throws(() => core.query(preview, target), expected);
      assert.throws(() => core.execute(remove, target), expected);
      assert.equal(core.getSnapshot(), original);
    }
  }
});

test('Net deletion validates the target, Source and close gates even after a successful preview', () => {
  const core = new ProjectCore(exampleProject());
  for (const invalid of [
    {},
    { ...pcb, name: '' },
    { ...pcb, side: 'all' },
    { ...pcb, color: 'red' },
  ]) {
    assert.throws(() => core.query(preview, invalid));
    assert.throws(() => core.execute(remove, invalid));
  }
  core.query(preview, pcb);
  core.updateNativeSource(core.getNativeFiles().entry, '{');
  assert.throws(() => core.execute(remove, pcb), /Source/);
  core.discardSource();
  core.query(preview, pcb);
  core.setEditingBlocked('Closing');
  assert.throws(() => core.execute(remove, pcb), /Closing/);
  assert.equal(core.getSnapshot().undoDepth, 0);
});

test('A board-only net does not match an automatically numbered schematic wire', () => {
  const project = exampleProject();
  const board = project.pcb!;
  const net = { id: uid(), name: 'Wire 1' };
  board.nets.push(net);
  project.schematic.wires.push({ id: uid(), a: { x: 10, y: 10 }, b: { x: 15, y: 10 } });
  const core = new ProjectCore(project);
  const prior = core.getNativeFiles();
  const target = { side: 'pcb', name: net.name };
  core.execute(remove, target);
  const saved = core.getNativeFiles();
  const sheets = (files: typeof saved) => files.files.filter((f) => f.name.endsWith('.kicad_sch'));
  assert.deepEqual(sheets(saved), sheets(prior));
  assert.ok(names(core).includes(net.name));
  assert.ok(!projectFromNativeFiles(saved).pcb!.nets.some((n) => n.name === net.name));
});

test('A net retained by direct pin contact cannot be partially deleted on the PCB', () => {
  const project = exampleProject();
  const circuit = project.schematic;
  const [r, c] = circuit.parts;
  const [, right] = pinPositions(r, circuit.libraries[r.libId]);
  const [top] = pinPositions(c, circuit.libraries[c.libId]);
  c.x += right.x - top.x;
  c.y += right.y - top.y;
  const core = new ProjectCore(project);
  const before = core.getSnapshot();
  assert.throws(() => core.execute(remove, pcb), /direct contact/);
  assert.equal(core.getSnapshot(), before);
});
