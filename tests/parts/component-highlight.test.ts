import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlankProject } from '../../lib/project/blank';
import { createPart, emptyCircuit, uid } from '../../lib/circuit';
import { ProjectCore } from '../../core/project-core';
import { projectNativeFiles } from '../../lib/project/model';
import type { PCB } from '../../lib/pcb/board';
import { resolveComponentHighlight } from '../../components/parts/component-highlight';
import { locateSourceRecord, sourceMembers, sourceRecords } from '../../components/project/source-highlight';

function fixture() {
  const project = createBlankProject();
  const part = createPart(project.schematic, 'R', 12.7, 25.4);
  part.ref = 'R42';
  project.schematic.parts.push(part);
  const footprint = {
    id: 'package',
    symbolId: part.id as string | null,
    libraryId: 'Resistor_SMD:R_0603',
    reference: part.ref,
    value: part.value,
    x: 30,
    y: 40,
    rotation: 0,
    side: 'front' as const,
    pads: [],
    graphics: [],
  };
  project.pcb!.footprints.push(footprint);
  return { project, part, footprint };
}

test('component highlighting resolves all six directions from the native symbol association', () => {
  const { project, part, footprint } = fixture();
  const before = JSON.stringify(project);
  const schematic = { view: 'canvas' as const, sheetId: project.schematic.id, id: part.id };
  for (const view of ['layout', '3d'] as const) {
    const target = resolveComponentHighlight(project, schematic, view);
    assert.deepEqual(target, {
      view,
      board: project.pcb,
      footprintId: footprint.id,
      location: { x: 30, y: 40 },
    });
    assert.equal(target.board, project.pcb);
  }
  for (const originView of ['layout', '3d'] as const) {
    const origin = { view: originView, id: footprint.id };
    assert.deepEqual(resolveComponentHighlight(project, origin, 'canvas'), {
      view: 'canvas',
      sheetId: project.schematic.id,
      partId: part.id,
      location: { x: 12.7, y: 25.4 },
    });
    const view = originView === 'layout' ? '3d' : 'layout';
    assert.deepEqual(resolveComponentHighlight(project, origin, view), {
      view,
      board: project.pcb,
      footprintId: footprint.id,
      location: { x: 30, y: 40 },
    });
  }
  assert.equal(
    JSON.stringify(project),
    before,
    'Highlighting changes no native data, placement or model assignments.',
  );
});

test('missing or removed footprints never fall back to a matching reference', () => {
  const { project, part, footprint } = fixture();
  const origin = { view: 'canvas' as const, sheetId: project.schematic.id, id: part.id };
  footprint.symbolId = null;
  assert.throws(
    () => resolveComponentHighlight(project, origin, 'layout'),
    /no linked PCB footprint/,
  );
  assert.throws(
    () => resolveComponentHighlight(project, { view: 'layout', id: footprint.id }, 'canvas'),
    /no linked schematic component/,
  );
  assert.equal(
    resolveComponentHighlight(project, { view: 'layout', id: footprint.id }, '3d').view,
    '3d',
    'A board-only footprint can be highlighted in Model.',
  );
  project.pcb = null;
  assert.throws(() => resolveComponentHighlight(project, origin, '3d'), /no linked PCB footprint/);
  assert.throws(
    () => resolveComponentHighlight(project, { view: '3d', id: footprint.id }, 'layout'),
    /no longer available/,
  );
});

test('stale schematic identities and ambiguous native links cannot highlight an unrelated footprint', () => {
  const { project, part, footprint } = fixture();
  const extra = emptyCircuit();
  assert.throws(
    () =>
      resolveComponentHighlight(
        project,
        { view: 'canvas', sheetId: extra.id, id: part.id },
        'layout',
      ),
    /no longer available/,
  );
  project.pcb!.footprints.push({ ...footprint, id: 'duplicate-link' });
  assert.throws(
    () =>
      resolveComponentHighlight(
        project,
        { view: 'canvas', sheetId: project.schematic.id, id: part.id },
        '3d',
      ),
    /more than one linked footprint/,
  );
});

test('navigation re-resolves current identities and rejects stale selections', () => {
  const { project, part, footprint } = fixture();
  const origin = { view: 'canvas' as const, sheetId: project.schematic.id, id: part.id };
  footprint.x = 99;
  const located = resolveComponentHighlight(project, origin, 'layout');
  assert.equal(located.view, 'layout');
  assert.equal(located.location.x, 99);
  assert.throws(() => resolveComponentHighlight(project, origin, 'canvas'), /already in this mode/);
  project.schematic.parts = [];
  assert.throws(() => resolveComponentHighlight(project, origin, 'layout'), /no longer available/);
  assert.throws(
    () => resolveComponentHighlight(project, { view: '3d', id: footprint.id }, 'canvas'),
    /no linked schematic component/,
  );
});

test('Source addresses the native record in both directions, including parts without links', () => {
  const { project, part, footprint } = fixture();
  const pages = [{ name: 'Root', circuit: project.schematic }];
  const origins = [
    { view: 'canvas', id: part.id, sheetId: project.schematic.id },
    { view: 'layout', id: footprint.id },
    { view: '3d', id: footprint.id },
  ] as const;
  for (const origin of origins) {
    const source = resolveComponentHighlight(project, origin, 'source');
    assert.equal(source.view, 'source');
    assert.equal(source.id, origin.id);
    const file = origin.view === 'canvas' ? 'test.kicad_sch' : 'test.kicad_pcb';
    const record = sourceMembers(file, pages, project.pcb).get(source.id)!.origin!;
    for (const view of ['canvas', 'layout', '3d'] as const) {
      const target = resolveComponentHighlight(project, { view: 'source', record }, view);
      assert.equal(target.view, view);
      assert.equal(target.view === 'canvas' ? target.partId : target.footprintId,
        view === 'canvas' ? part.id : footprint.id);
    }
  }
  footprint.symbolId = null;
  for (const origin of origins)
    assert.equal(resolveComponentHighlight(project, origin, 'source').view, 'source');
});

test('Source ignores library symbols, nested IDs and quoted lookalikes, and uses editor offsets', () => {
  const name = 'nested/power.kicad_sch';
  const source = [
    '(kicad_sch (lib_symbols (symbol "R" (uuid "wanted")))',
    '  (symbol (property "Reference" "R7") (uuid "other") (pin "1" (uuid "wanted")))',
    '  (symbol (property "Note" "🌍 ) \\"(uuid hidden)\\"") (uuid wanted)',
    '    (property "Reference" "R7")))',
  ].join('\r\n');
  const target = { view: 'source', kind: 'symbol', id: 'wanted', fileName: name } as const;
  const files = [{ name, source }, { name: 'main.kicad_sch', source }];
  const { record, file } = locateSourceRecord(files, target);
  const normalized = source.replaceAll('\r\n', '\n');
  assert.equal(file, name);
  assert.equal(record.label.from, normalized.lastIndexOf('"R7"'));
  assert.equal(normalized.slice(record.from, record.to), normalized.slice(normalized.lastIndexOf('(symbol'), -1));
  assert.throws(() => locateSourceRecord(files, { ...target, id: 'missing' }), /missing/);
  assert.throws(() => locateSourceRecord(files, { ...target, fileName: undefined }), /ambiguous/);
  assert.equal(sourceRecords('(kicad_pcb (footprint "R" (pad "1" (uuid "pad"))))').length, 0);
  assert.equal(sourceRecords('(kicad_pcb (footprint "R" (uuid "a") (pad "1" (uuid "b"))))')[0].id, 'a');
});

test('Repeated drawings associate tags with the native record without guessing the return instance', () => {
  const a = fixture(), b = fixture();
  const pages = [a, b].map(({ project, part }) => ({
    name: 'Repeated', fileName: 'sub.kicad_sch', circuit: project.schematic,
    nativeIds: new Map([[part.id, 'drawn']]),
  }));
  const members = sourceMembers('sub.kicad_sch', pages);
  assert.deepEqual(members.get('drawn')?.symbols, [a.part.id, b.part.id]);
  assert.equal(members.get('drawn')?.origin, undefined);
  assert.equal(sourceMembers('other.kicad_sch', pages).size, 0);
});

test('a subsheet highlights its linked packages and deletion removes those packages in one undo edit', () => {
  const { project, part, footprint: sample } = fixture();
  const footprint: PCB['footprints'][number] = { ...sample, id: uid() };
  delete footprint.reference;
  delete footprint.value;
  project.pcb!.footprints = [footprint];
  const second = createPart(project.schematic, 'R', 25.4, 25.4);
  second.ref = 'R43';
  const unrelated = createPart(project.schematic, 'R', 50.8, 25.4);
  unrelated.ref = 'R44';
  project.schematic.parts.push(second, unrelated);
  const secondFootprint = { ...footprint, id: uid(), symbolId: second.id, x: 65 };
  const unrelatedFootprint = { ...footprint, id: uid(), symbolId: unrelated.id, x: 90 };
  project.pcb!.footprints.push(secondFootprint, unrelatedFootprint);
  const core = new ProjectCore(project);
  const schematicId = project.schematic.id;
  const { blockId } = core.execute('schematic.sheet.extract', {
    schematicId,
    ids: [part.id, second.id],
  }) as { blockId: string };
  const current = () => core.getSnapshot().project!;
  const before = projectNativeFiles(current());
  const origin = { view: 'canvas' as const, sheetId: schematicId, id: blockId };
  const source = resolveComponentHighlight(current(), origin, 'source');
  assert.equal(source.view, 'source');
  assert.equal(locateSourceRecord(before.files, source).record.kind, 'sheet');
  for (const view of ['layout', '3d'] as const) {
    const target = resolveComponentHighlight(current(), origin, view);
    assert.equal(target.view, view);
    assert.deepEqual(target.footprintIds, [footprint.id, secondFootprint.id]);
    assert.ok(target.bounds!.minX <= footprint.x && target.bounds!.maxX >= secondFootprint.x);
  }
  assert.deepEqual(projectNativeFiles(current()), before);

  core.execute('schematic.delete', { schematicId, ids: [blockId] });
  assert.deepEqual(current().pcb!.footprints.map(({ id }) => id), [unrelatedFootprint.id]);
  assert.equal(core.undo(), true);
  assert.deepEqual(projectNativeFiles(current()), before);
});
