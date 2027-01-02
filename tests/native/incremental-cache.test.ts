import { readExampleFiles, readExampleProject } from '../../scripts/read-example-project';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectCore } from '../../core/project-core';
import { createPart, emptyCircuit, serializeCircuit, uid } from '../../lib/circuit';
import { ownProject } from '../../lib/project/immutable';
import {
  prepareCleanBoardSource,
  projectFromNativeFiles,
  serializeNativeProject,
} from '../../lib/kicad/project';
import {
  createProject,
  importDocument,
  importDocumentForAdmission,
  projectNativeFiles,
  serializeProject,
  type Project,
} from '../../lib/project/model';
import { child, children, parseSExpr, quote, val, writeSExpr } from '../../lib/kicad/sexpr';
import { materializedPCBTree, serializePCB, type BoardZone } from '../../lib/pcb/board';
import { homeExampleCatalog } from '../../lib/home-examples';
import { nativeProjectDirty } from '../../lib/project/native-dirty';

function schematicFixture() {
  const circuit = emptyCircuit();
  circuit.parts.push(createPart(circuit, 'R', 0, 0));
  circuit.wires.push({ id: uid(), a: { x: 10, y: 0 }, b: { x: 20, y: 0 } });
  circuit.original = parseSExpr(serializeCircuit(circuit));
  const textId = uid();
  circuit.original.push([
    'text',
    '"Retained note"',
    ['at', '0', '20', '0'],
    ['effects', ['font', ['size', '1', '1']]],
    ['uuid', `"${textId}"`],
  ]);
  return { project: ownProject(createProject(circuit)), textId };
}

test('owned clean Source preparation preserves imported bytes, state, history and dirty baselines', () => {
  const caller = readExampleProject('emc-flyback-demo');
  const source = serializeProject(caller);
  const native = projectNativeFiles(caller);
  const managed = projectNativeFiles(caller, 'project.kicad_pro');
  const callerBefore = JSON.stringify(caller);
  const core = new ProjectCore(caller, { nativeEntryName: 'project.kicad_pro' });
  const snapshot = core.getSnapshot();
  const pending = prepareCleanBoardSource(snapshot.project!);
  assert.equal(pending.next().done, false);
  pending.return(undefined);
  assert.deepEqual([...prepareCleanBoardSource(caller)], [], 'Caller-owned inputs stay detached.');
  assert.equal(snapshot.source, source);
  assert.equal(snapshot.revision, 0);
  assert.equal(snapshot.undoDepth, 0);
  assert.equal(snapshot.redoDepth, 0);
  assert.equal(snapshot.sourceDraft, null);
  assert.equal(snapshot.sourceError, '');
  assert.deepEqual(projectNativeFiles(snapshot.project!), native);
  assert.deepEqual(core.getNativeFiles(), managed);
  assert.equal(nativeProjectDirty(snapshot.project, source, 'project.kicad_pro'), false);
  const escaped = core.getNativeFiles();
  escaped.files[0].source = 'Caller poisoned';
  escaped.files.length = 0;
  assert.deepEqual(core.getNativeFiles(), managed);
  assert.equal(serializeProject(snapshot.project!), source);
  assert.equal(core.getSnapshot(), snapshot, 'Pure preparation never publishes a revision.');
  assert.equal(JSON.stringify(caller), callerBefore);
  const board = snapshot.project!.pcb!;
  const footprints = board.footprints.slice();
  footprints[0] = { ...footprints[0], x: footprints[0].x + 1.27 };
  core.replaceBoard({ ...board, footprints });
  assert.deepEqual(core.getNativeFiles(), projectNativeFiles(structuredClone(core.getSnapshot().project!), 'project.kicad_pro'));
  core.undo();
  assert.equal(core.getSnapshot().source, source);
  assert.deepEqual(core.getNativeFiles(), managed);
});

test('a first title edit retains the same native bytes across interrupted board preparation', () => {
  const native = readExampleFiles('reference-lm2596-to220-5-buck');
  const source = serializeNativeProject(native);
  // Both readers start with the same snapshot ordering of native fields.
  const original = importDocument(source);
  const title = 'Board Ω · 5 V';
  const edited = { ...original, schematic: { ...original.schematic, title } };
  const expected = projectNativeFiles(edited, native.entry);
  const expectedSource = serializeProject(edited);
  for (const steps of [0, 3, Infinity]) {
    const project = importDocumentForAdmission(source);
    const core = new ProjectCore(project, { nativeEntryName: native.entry });
    const preparation = prepareCleanBoardSource(core.getSnapshot().project!);
    let completed = 0;
    while (completed < steps && !preparation.next().done) completed++;
    if (steps === Infinity) assert.ok(completed > 3, 'The interrupted run stops before completion.');
    else assert.equal(completed, steps);
    preparation.return(undefined);
    assert.equal(core.getSnapshot().source, source);
    core.replaceSchematic({ ...project.schematic, title });
    assert.equal(core.getSnapshot().source, expectedSource);
    assert.deepEqual(core.getNativeFiles(), expected);
    assert.equal(core.getSnapshot().undoDepth, 1);
    assert.ok(core.undo());
    assert.equal(core.getSnapshot().source, source);
    assert.deepEqual(core.getNativeFiles(), projectNativeFiles(original, native.entry));
    assert.ok(core.redo());
    assert.deepEqual(core.getNativeFiles(), expected);
  }
});

test('owned schematic validation rechecks its complete UUID ledger against every new project', () => {
  const { project, textId } = schematicFixture();
  const source = serializeProject(project);
  for (const id of [
    project.schematic.id,
    project.schematic.parts[0].id,
    project.schematic.wires[0].id,
    textId,
  ])
    assert.throws(() => serializeProject(ownProject({ ...project, id })), /duplicate UUID/i);
  const changed = ownProject({ ...project, extensions: { 'example.org': { changed: true } } });
  assert.equal(changed.schematic, project.schematic);
  assert.equal(serializeProject(changed), serializeProject(structuredClone(changed)));
  assert.equal(serializeProject(project), source);
});

test('changed and caller-frozen sheets cannot reuse local semantic acceptance', () => {
  const { project } = schematicFixture();
  serializeProject(project);
  const changed = ownProject({
    ...project,
    schematic: {
      ...project.schematic,
      parts: project.schematic.parts.map((part) => ({ ...part, libId: 'Missing:Library' })),
    },
  });
  for (let index = 0; index < 2; index++)
    assert.throws(
      () => serializeProject(ownProject({ ...changed, name: `Attempt ${index}` })),
      /missing embedded symbol/i,
    );
  const caller = structuredClone(project);
  Object.freeze(caller.schematic);
  serializeProject(caller);
  caller.schematic.parts[0].libId = 'Missing:Caller';
  assert.throws(() => serializeProject(caller), /missing embedded symbol/i);
});

test('warm owned PCB native merges remain byte-identical through geometry, captions, nets, locks, backing metadata and destinations', () => {
  const core = new ProjectCore(readExampleProject('emc-flyback-demo'), {
    nativeEntryName: 'project.kicad_pro',
  });
  const initial = core.getSnapshot();
  assert.ok([...prepareCleanBoardSource(initial.project!)].length > 0);
  assert.deepEqual([...prepareCleanBoardSource(initial.project!)], []);
  assert.equal(core.getSnapshot(), initial);
  const verify = (project: Project, destination?: string) => {
    const actual = projectNativeFiles(project, destination);
    const detached = structuredClone(project);
    // Recompute the cold oracle for every accepted pose and distinct destination.
    // Repeated owned reads below still exercise cache reuse and wrapper isolation.
    const expected = projectNativeFiles(detached, destination);
    const managedExpected =
      destination === 'project.kicad_pro'
        ? expected
        : projectNativeFiles(detached, 'project.kicad_pro');
    assert.deepEqual(actual, expected);
    assert.equal(serializeProject(project), serializeProject(detached));
    assert.deepEqual(core.getNativeFiles(), managedExpected);
    const first = actual.files.find((file) => file.name.endsWith('.kicad_pcb'))!;
    first.source += '\nPoisoned public wrapper';
    assert.deepEqual(projectNativeFiles(project, destination), expected);
  };
  const shift = () => {
    const board = core.getSnapshot().project!.pcb!;
    core.replaceBoard({
      ...board,
      footprints: board.footprints.map((footprint, index) =>
        index ? footprint : { ...footprint, x: footprint.x + 1.27 },
      ),
    });
  };
  shift();
  shift();
  verify(core.getSnapshot().project!);
  const renamed = core.getSnapshot().project!;
  core.replaceSchematic({
    ...renamed.schematic,
    parts: renamed.schematic.parts.map((part) =>
      part.ref === 'R1' ? { ...part, value: '9.1k' } : part,
    ),
  });
  verify(core.getSnapshot().project!);
  const board = core.getSnapshot().project!.pcb!;
  core.replaceBoard({
    ...board,
    nets: board.nets.map((net, index) => (index ? net : { ...net, name: 'CACHE_RENAMED' })),
    tracks: board.tracks.map((track, index) => {
      if (index) return track;
      const { locked, ...unlocked } = track;
      return locked ? unlocked : { ...track, locked: true };
    }),
  });
  verify(core.getSnapshot().project!);
  const stack = core.getSnapshot().project!.pcb!;
  core.replaceBoard({ ...stack, layers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] });
  verify(core.getSnapshot().project!);
  const beforeMetadata = core.getSnapshot().project!;
  assert.ok(beforeMetadata.nativeFiles);
  const files = beforeMetadata.nativeFiles.files.map((file) =>
    file.name.endsWith('.kicad_pcb')
      ? { ...file, source: file.source.replace('(descr "', '(descr "cache metadata ') }
      : file,
  );
  assert.notDeepEqual(files, beforeMetadata.nativeFiles.files);
  core.commitProject({ ...beforeMetadata, nativeFiles: { ...beforeMetadata.nativeFiles, files } });
  const metadata = core.getSnapshot().project!;
  verify(metadata);
  assert.match(
    projectNativeFiles(metadata).files.find((file) => file.name.endsWith('.kicad_pcb'))!.source,
    /cache metadata/,
  );
  verify(metadata, 'Renamed.kicad_pro');
  core.undo();
  verify(core.getSnapshot().project!);
  core.redo();
  verify(core.getSnapshot().project!);
});

test('ordered native merges retain metadata across mixed cached records and reordered footprint children', () => {
  const caller = readExampleProject('emc-flyback-demo');
  const localZones: BoardZone[] = [0, 3].map((x) => ({
    id: uid(),
    netId: null,
    layer: 'F.Cu',
    outline: [
      { x, y: 0 },
      { x: x + 1, y: 0 },
      { x: x + 1, y: 1 },
      { x, y: 1 },
    ],
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.3,
    keepout: { tracks: true, vias: true, pads: false, copperpour: true, footprints: false },
  }));
  caller.pcb = {
    ...caller.pcb!,
    footprints: caller.pcb!.footprints.map((footprint, index, all) =>
      index === all.length - 1 ? { ...footprint, zones: localZones } : footprint,
    ),
  };
  const native = projectNativeFiles(caller);
  const boardFile = native.files.find((file) => file.name.endsWith('.kicad_pcb'))!;
  const original = parseSExpr(boardFile.source);
  const uuid = (node: ReturnType<typeof parseSExpr>) => val(child(node, 'uuid'));
  const descriptions = new Map<string, string>();
  const zoneNames = new Map<string, string>();
  for (const footprint of children(original, 'footprint')) {
    const marker = `Retained metadata ${uuid(footprint)}`;
    descriptions.set(uuid(footprint), marker);
    const description = child(footprint, 'descr');
    if (description) description[1] = quote(marker);
    else footprint.push(['descr', quote(marker)]);
    for (const zone of children(footprint, 'zone')) {
      const name = `Local rule area ${uuid(zone)}`;
      zoneNames.set(uuid(zone), name);
      zone.push(['name', quote(name)]);
    }
  }
  assert.equal(zoneNames.size, 2);
  boardFile.source = writeSExpr(original) + '\n';
  let project = ownProject({ ...caller, nativeFiles: native });
  serializeProject(project);
  for (let revision = 0; revision < 2; revision++) {
    const board = project.pcb!;
    project = ownProject(
      {
        ...project,
        pcb: {
          ...board,
          tracks: board.tracks
            .slice()
            .reverse()
            .map((track, index) =>
              index === revision ? { ...track, width: track.width + 0.01 } : track,
            ),
          vias: board.vias.slice().reverse(),
          footprints: board.footprints
            .slice()
            .reverse()
            .map((footprint, index) =>
              index
                ? footprint
                : {
                    ...footprint,
                    x: footprint.x + 0.1,
                    pads: footprint.pads.slice().reverse(),
                    graphics: footprint.graphics.slice().reverse(),
                    ...(footprint.zones ? { zones: footprint.zones.slice().reverse() } : {}),
                  },
            ),
        },
      },
      project,
    );
    const files = projectNativeFiles(project);
    assert.deepEqual(files, projectNativeFiles(structuredClone(project)));
    assert.equal(serializeProject(project), serializeProject(structuredClone(project)));
    const root = parseSExpr(files.files.find((file) => file.name.endsWith('.kicad_pcb'))!.source);
    for (const [tag, records] of [
      ['segment', project.pcb!.tracks],
      ['via', project.pcb!.vias],
      ['footprint', project.pcb!.footprints],
    ] as const)
      assert.deepEqual(
        children(root, tag).map(uuid),
        records.map((record) => record.id),
      );
    const footprints = new Map(children(root, 'footprint').map((node) => [uuid(node), node]));
    for (const footprint of project.pcb!.footprints) {
      const node = footprints.get(footprint.id)!;
      assert.equal(val(child(node, 'descr')), descriptions.get(footprint.id));
      assert.deepEqual(
        children(node, 'pad').map(uuid),
        footprint.pads.map((pad) => pad.id),
      );
      assert.deepEqual(
        children(node, 'zone').map(uuid),
        (footprint.zones ?? []).map((zone) => zone.id),
      );
      for (const zone of children(node, 'zone'))
        assert.equal(val(child(zone, 'name')), zoneNames.get(uuid(zone)));
      const graphicIds = footprint.graphics.map((graphic) => graphic.id);
      const expectedGraphics = new Set(graphicIds);
      assert.deepEqual(
        node
          .filter(Array.isArray)
          .map(uuid)
          .filter((id) => expectedGraphics.has(id)),
        graphicIds,
      );
    }
  }
});

for (const [id, file, childName] of [
  ['emc-flyback-demo', 'emc-flyback', null],
  ['usb-c-buck-boost', 'usb-c-buck-boost', 'sheets/usb-input.kicad_sch'],
] as const) {
  test(
    file +
      ' Source and a managed destination share PCB bytes but retain their own settings and schematic instances',
    () => {
      const core = new ProjectCore(readExampleProject(id), {
        nativeEntryName: 'project.kicad_pro',
      });
      const board = core.getSnapshot().project!.pcb!;
      core.replaceBoard({
        ...board,
        footprints: board.footprints.map((footprint, index) =>
          index ? footprint : { ...footprint, x: footprint.x + 1.27 },
        ),
      });
      const project = core.getSnapshot().project!;
      const source = serializeProject(project);
      const original = projectNativeFiles(project);
      const managed = core.getNativeFiles();
      assert.equal(original.entry, file + '.kicad_pro');
      assert.equal(managed.entry, 'project.kicad_pro');
      const native = (files: typeof managed, suffix: string) =>
        files.files.find((file) => file.name.endsWith(suffix))!;
      assert.equal(native(original, '.kicad_pcb').name, file + '.kicad_pcb');
      assert.equal(native(managed, '.kicad_pcb').name, 'project.kicad_pcb');
      assert.equal(native(managed, '.kicad_pcb').source, native(original, '.kicad_pcb').source);
      assert.equal(
        JSON.parse(native(managed, '.kicad_pro').source).meta.filename,
        'project.kicad_pro',
      );
      const originalSchematic = native(original, '.kicad_sch');
      const managedSchematic = native(managed, '.kicad_sch');
      assert.equal(originalSchematic.name, file + '.kicad_sch');
      assert.equal(managedSchematic.name, 'project.kicad_sch');
      assert.notEqual(originalSchematic.source, managedSchematic.source);
      const blocks = children(parseSExpr(managedSchematic.source), 'sheet');
      let drawing = managedSchematic;
      if (childName) {
        assert.equal(blocks.length, 6);
        for (const block of blocks)
          assert.ok(
            children(child(block, 'instances')!, 'project').some((node) => val(node) === 'project'),
          );
        drawing = native(managed, childName);
        assert.notEqual(drawing.source, native(original, childName).source);
      } else {
        assert.equal(blocks.length, 0);
      }
      const symbol = children(parseSExpr(drawing.source), 'symbol')[0];
      assert.ok(
        children(child(symbol, 'instances')!, 'project').some((node) => val(node) === 'project'),
      );
      native(managed, '.kicad_pcb').source += '\nPoisoned public destination';
      managed.files.length = 0;
      assert.deepEqual(
        core.getNativeFiles(),
        projectNativeFiles(structuredClone(project), managed.entry),
      );
      assert.equal(serializeProject(project), source);
    },
  );
}

test('owned PCB record chunks match complete text parsing through copper, caption, model and ordering changes', () => {
  let project = ownProject(readExampleProject('emc-flyback-demo'));
  const verify = () => {
    const board = project.pcb!;
    const source = serializePCB(board, project.schematic);
    assert.equal(source, serializePCB(structuredClone(board), structuredClone(project.schematic)));
    assert.deepEqual(materializedPCBTree(board, project.schematic), parseSExpr(source));
    assert.deepEqual(
      projectNativeFiles(project, 'project.kicad_pro'),
      projectNativeFiles(structuredClone(project), 'project.kicad_pro'),
    );
    assert.equal(serializeProject(project), serializeProject(structuredClone(project)));
  };
  verify();
  const board = project.pcb!;
  project = ownProject({
    ...project,
    pcb: {
      ...board,
      tracks: board.tracks.map((track, index) =>
        index ? track : { ...track, start: { ...track.start, x: track.start.x + 0.1 } },
      ),
      vias: board.vias.map((via, index) => (index ? via : { ...via, x: via.x + 0.2 })),
      zones: board.zones.map((zone, index) =>
        index ? zone : { ...zone, clearance: zone.clearance + 0.01 },
      ),
      graphics: board.graphics.map((graphic, index) =>
        index ? graphic : { ...graphic, width: graphic.width + 0.01 },
      ),
      footprints: board.footprints.map((footprint, index) =>
        index
          ? footprint
          : {
              ...footprint,
              models: footprint.models?.map((model) => ({ ...model, opacity: 0.75 })),
            },
      ),
    },
  });
  verify();
  const edited = project.pcb!;
  project = ownProject({
    ...project,
    pcb: {
      ...edited,
      nets: edited.nets.slice().reverse(),
      tracks: edited.tracks.slice().reverse(),
    },
    schematic: {
      ...project.schematic,
      title: 'Record cache title',
      parts: project.schematic.parts.map((part) =>
        part.ref === 'R1' ? { ...part, value: '8.2k' } : part,
      ),
    },
  });
  verify();
  const mutable = structuredClone(project.pcb!);
  Object.freeze(mutable);
  const first = materializedPCBTree(mutable, project.schematic);
  first.length = 0;
  mutable.tracks[0].start.x += 1;
  assert.deepEqual(
    materializedPCBTree(mutable, project.schematic),
    parseSExpr(serializePCB(mutable, project.schematic)),
  );
});

test('prepared Home PCB output has identical private tree and independent mutable text paths', () => {
  for (const { id } of homeExampleCatalog) {
    const project = ownProject(readExampleProject(id));
    assert.ok(project.pcb);
    const source = serializePCB(project.pcb, project.schematic);
    assert.deepEqual(materializedPCBTree(project.pcb, project.schematic), parseSExpr(source));
    assert.equal(source, serializePCB(structuredClone(project.pcb), project.schematic));
  }
});

function retainedSchematic() {
  const bundle = projectNativeFiles(schematicFixture().project, 'Filter.kicad_pro');
  const file = bundle.files.find((item) => item.name.endsWith('.kicad_sch'))!;
  file.source = file.source.replace('(kicad_sch', '(kicad_sch\n    ') + '\t\n';
  return { project: ownProject(projectFromNativeFiles(bundle)), original: file.source };
}

test('schematic comparison preserves original whitespace at writer precision and checks other fields', () => {
  const { project, original } = retainedSchematic();
  const part = project.schematic.parts[0];
  const source = (edit: Partial<typeof part>) => {
    const next = ownProject({
      ...project,
      schematic: { ...project.schematic, parts: [{ ...part, ...edit }] },
    });
    const native = projectNativeFiles(next);
    assert.deepEqual(native, projectNativeFiles(structuredClone(next)));
    return native.files.find((file) => file.name.endsWith('.kicad_sch'))!.source;
  };
  assert.throws(() => source({ x: 0.00001 }), /multiple of 0.0001/);
  assert.equal(source({ x: Number.EPSILON, y: -Number.EPSILON }), original);
  assert.notEqual(source({ x: -0.0001 }), original);
  assert.notEqual(source({ y: 0.0001 }), original);
  assert.notEqual(source({ rotation: 90 }), original);
  assert.match(source({ x: Number.EPSILON, value: '38k' }), /"38k"/);
  assert.equal(source({}), original);
});

test('moved symbols still reject duplicate native fields and participation before export', () => {
  const { project, original } = retainedSchematic();
  const part = project.schematic.parts[0];
  const invalid = (simulation: boolean) => {
    const raw = structuredClone(part.raw!);
    if (simulation) raw.push(['exclude_from_sim', 'yes'], ['exclude_from_sim', 'no']);
    else raw.push(structuredClone(child(raw, 'property')!));
    return ownProject({
      ...project,
      schematic: { ...project.schematic, parts: [{ ...part, raw, x: part.x + 1.27 }] },
    });
  };
  for (const simulation of [false, true]) {
    const next = invalid(simulation);
    const error = simulation ? /duplicate simulation participation/i : /duplicate KiCad component/i;
    assert.throws(() => projectNativeFiles(next), error);
    assert.throws(() => projectNativeFiles(next, 'Other.kicad_pro'), error);
    assert.throws(() => serializeProject(next), error);
  }
  assert.equal(
    projectNativeFiles(project).files.find((file) => file.name.endsWith('.kicad_sch'))!.source,
    original,
  );
});

test('owned schematic instance reuse retains changed foreign roots, native backing, identity and component metadata', () => {
  const base = schematicFixture().project;
  let project = ownProject({
    ...base,
    nativeFiles: projectNativeFiles(base, 'Original.kicad_pro'),
  });
  const verify = () => {
    for (const entry of [undefined, 'project.kicad_pro', 'Personal.kicad_pro'])
      assert.deepEqual(
        projectNativeFiles(project, entry),
        projectNativeFiles(structuredClone(project), entry),
      );
  };
  verify();
  const files = project.nativeFiles!.files.map((file) => {
    if (!file.name.endsWith('.kicad_sch')) return file;
    const root = parseSExpr(file.source);
    child(children(root, 'symbol')[0], 'instances')!.push([
      'project',
      '"Foreign cache owner"',
      ['path', '"/foreign-cache-root"', ['reference', '"X42"'], ['unit', '1']],
    ]);
    return { ...file, source: writeSExpr(root) + '\n' };
  });
  project = ownProject({ ...project, nativeFiles: { ...project.nativeFiles!, files } });
  verify();
  assert.match(
    projectNativeFiles(project, 'project.kicad_pro').files.find((file) =>
      file.name.endsWith('.kicad_sch'),
    )!.source,
    /Foreign cache owner/,
  );
  const id = uid();
  project = ownProject({
    ...project,
    schematic: {
      ...project.schematic,
      id,
      title: 'Changed native identity',
      original: project.schematic.original!.map((node) =>
        Array.isArray(node) && node[0] === 'uuid' ? ['uuid', quote(id)] : node,
      ),
      parts: project.schematic.parts.map((part) => ({
        ...part,
        value: '6.8k',
        fields: { ...part.fields, 'Cache field': 'retained' },
      })),
    },
  });
  verify();
  assert.match(
    projectNativeFiles(project, 'project.kicad_pro').files.find((file) =>
      file.name.endsWith('.kicad_sch'),
    )!.source,
    /Cache field/,
  );
});
