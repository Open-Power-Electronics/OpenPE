import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { HistorySession, reviewBoundary } from '../../components/project/history-session';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { calculatePCBFillContours } from '../../lib/pcb/fill/preparation';
import { compareLayoutVersions } from '../../lib/pcb/version-diff';
import { compareModelCadVersions } from '../../lib/assembly/cad/version-diff';
import { newModelCadObject, withModelCad } from '../../lib/assembly/cad/geometry';
import { exampleProject } from '../../lib/project/example';
import { projectNativeFiles, serializeProject } from '../../lib/project/model';
import { uid } from '../../lib/circuit';

test('record only accepted changes, keeping the actual command view across undo and redo', () => {
  const project = exampleProject();
  const core = new ProjectCore(project);
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, '3d'));
  core.recordSaveBaseline();
  core.execute('project.replace', { source: core.getSnapshot().source });
  core.updateSource('unfinished');
  assert.equal(core.applySource(), null);
  core.discardSource();
  assert.throws(() => core.execute('project.rename', { name: 'Stale' }, { expectedRevision: -1 }));
  assert.deepEqual(history.getSnapshot().frames, []);
  core.execute(
    'part.properties',
    {
      schematicId: project.schematic.id,
      partId: project.schematic.parts[0].id,
      value: '10k',
    },
    { actor: 'agent' },
  );
  assert.equal(core.undo(), true);
  assert.equal(core.redo('agent'), true);
  assert.deepEqual(
    history
      .getSnapshot()
      .frames.slice(1)
      .map(({ mark }) => [mark.action, mark.mode, mark.actor]),
    [
      ['edit', 'canvas', 'agent'],
      ['undo', 'canvas', 'human'],
      ['redo', 'canvas', 'agent'],
    ],
  );
  assert.ok(history.getSnapshot().frames.every((item) => !('message' in item)));
  const current = core.getSnapshot().project!;
  assert.ok(core.materialize(current, { ...current, name: 'Materialized' }));
  assert.equal(history.getSnapshot().frames.length, 4);
  assert.equal(history.getSnapshot().frames.at(-1)?.project, core.getSnapshot().project);
  core.revertToSaveBaseline();
  assert.equal(history.getSnapshot().frames.at(-1)?.mark.action, 'revert');
  core.load(exampleProject());
  assert.equal(history.getSnapshot().frames.length, 0);
});

test('a deferred fill keeps its Agent and Layout attribution only after acceptance', async (t) => {
  const project = exampleProject();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const core = new ProjectCore(project, {
    calculateCopper: async (plan) => {
      started.resolve();
      await release.promise;
      return calculatePCBFillContours(plan);
    },
  });
  const history = new HistorySession(core);
  const host = createCapabilityHost();
  t.after(registerProjectCapabilities(host, core));
  t.after(core.subscribe((event) => history.observe(event, '3d')));
  const fill = (signal: AbortSignal) =>
    host.execute('layout.fill', { boardId: project.pcb!.id }, { actor: 'agent', signal });
  const control = new AbortController();
  const pending = fill(control.signal);
  await started.promise;
  assert.equal(history.getSnapshot().frames.length, 0);
  control.abort();
  release.resolve();
  await assert.rejects(pending, /abort/i);
  assert.equal(history.getSnapshot().frames.length, 0);
  await fill(new AbortController().signal);
  const { frames } = history.getSnapshot();
  assert.equal(frames.length, 2);
  assert.equal(frames[1].mark.actor, 'agent');
  assert.equal(frames[1].mark.mode, 'layout');
  assert.equal(frames[1].mark.action, 'edit');
});

test('undo modes follow commands through Commit, Save, Revert and a replacement branch', () => {
  const project = exampleProject();
  const core = new ProjectCore(project);
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'layout'));
  const latest = () => history.getSnapshot().frames.at(-1)!;
  core.execute(
    'part.properties',
    { schematicId: project.schematic.id, partId: project.schematic.parts[0].id, value: '12k' },
    { actor: 'agent' },
  );
  const edited = core.getSnapshot();
  history.committed(edited.revision);
  const current = edited.project!;
  assert.ok(core.materialize(current, { ...current, nativeFiles: projectNativeFiles(current) }));
  core.recordSaveBaseline();
  assert.equal(history.getSnapshot().frames.length, 0);
  core.execute('project.rename', { name: 'Board' });
  core.revertToSaveBaseline();
  assert.ok(core.undo());
  assert.equal(latest().mark.mode, 'layout');
  assert.ok(core.undo());
  assert.equal(latest().mark.mode, 'source');
  assert.ok(core.undo());
  assert.equal(latest().mark.actor, 'human');
  assert.equal(latest().mark.mode, 'canvas');
  assert.equal(latest().mark.action, 'undo');
  assert.ok(core.redo('agent'));
  assert.equal(latest().mark.mode, 'canvas');
  assert.equal(latest().mark.action, 'redo');
  assert.equal(latest().mark.actor, 'agent');
  core.execute('part.properties', {
    schematicId: project.schematic.id,
    partId: project.schematic.parts[0].id,
    value: '15k',
  });
  assert.equal(core.redo(), false);
  assert.ok(core.undo());
  assert.equal(latest().mark.mode, 'canvas');
  assert.equal(latest().project.schematic.parts[0].value, '12k');
});

test('a session preserves every step until publication, keeping concurrent edits on their own baseline', () => {
  const core = new ProjectCore(exampleProject());
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'canvas'));
  for (let i = 0; i < 63; i++) core.execute('project.rename', { name: 'Trial ' + i });
  const state = history.getSnapshot();
  assert.equal(state.frames.length, 64);
  assert.equal(state.frames[0].mark.action, 'start');
  assert.equal(state.frames[0].mark.actor, 'system');
  history.committed(state.frames[61].revision);
  const retained = history.getSnapshot().frames;
  assert.deepEqual(
    retained.map((item) => item.project.name),
    ['Trial 60', 'Trial 61', 'Trial 62'],
  );
  assert.equal(retained[0].mark.action, 'start');
  history.committed(core.getSnapshot().revision);
  assert.equal(history.getSnapshot().frames.length, 0);
  core.execute('project.rename', { name: 'Another design' });
  assert.equal(history.getSnapshot().frames[0].project.name, 'Trial 62');
  history.reset();
  assert.deepEqual(history.getSnapshot(), { frames: [] });
});

test('Review restores exact native state and its undo branch, dropping later edits and redo', () => {
  const project = exampleProject();
  const core = new ProjectCore(project);
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'layout'));
  const edit = (value: string) => core.execute('part.properties', {
    schematicId: project.schematic.id,
    partId: project.schematic.parts[0].id,
    value,
  });
  const original = core.getSnapshot().source;
  edit('17k');
  const saved = core.getSnapshot();
  core.execute('project.rename', { name: 'Later' });
  core.recordSaveBaseline();
  const baseline = core.getSaveBaselineSource();
  core.undo();
  core.undo();
  core.execute('project.rename', { name: 'Other branch' });
  const { frames } = history.getSnapshot();
  const revision = core.getSnapshot().revision;
  history.rewind(frames, frames[1], revision);
  assert.equal(core.getSnapshot().revision, revision + 1);
  assert.equal(core.getSnapshot().project, saved.project);
  assert.equal(core.getSnapshot().source, saved.source);
  assert.deepEqual(projectNativeFiles(core.getSnapshot().project!), projectNativeFiles(saved.project!));
  assert.equal(core.getSaveBaselineSource(), baseline);
  assert.deepEqual(history.getSnapshot().frames, frames.slice(0, 2));
  assert.equal(core.redo(), false);
  assert.ok(core.undo());
  assert.equal(core.getSnapshot().source, original);
  assert.equal(history.getSnapshot().frames.at(-1)?.mark.mode, 'canvas');
  assert.ok(core.redo());
  assert.equal(core.getSnapshot().source, saved.source);
  assert.equal(core.redo(), false);
  edit('22k');
  const branch = history.getSnapshot().frames;
  assert.equal(branch.length, 5);
  history.rewind(branch, branch[0], core.getSnapshot().revision);
  assert.equal(core.getSnapshot().source, original);
  assert.equal(core.undo(), false);
  assert.equal(core.redo(), false);
  assert.equal(history.getSnapshot().frames.length, 0);
});

test('Review chooses complete transactions at the start, between edits and after hidden Source changes', () => {
  const core = new ProjectCore(exampleProject());
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'layout'));
  const edit = (name: string, command: string) =>
    core.commitProject({ ...core.getSnapshot().project!, name }, { command, actor: 'human' });
  edit('First', 'layout.edit');
  edit('Second', 'source.apply');
  edit('Third', 'modelCad.edit');
  const { frames } = history.getSnapshot();
  assert.equal(reviewBoundary(frames, frames[1], 0)?.target, frames[0]);
  assert.equal(reviewBoundary(frames, frames[1], 1)?.count, 2);
  assert.equal(reviewBoundary(frames, frames[3], 1), undefined);
  const boundary = reviewBoundary(frames, frames[3], 0.6)!;
  assert.equal(boundary.position, 'Before step 2');
  assert.equal(boundary.count, 1);
  assert.equal(boundary.target, frames[2]);
  history.rewind(frames, boundary.target, core.getSnapshot().revision);
  assert.equal(core.getSnapshot().project?.name, 'Second');
  assert.equal(core.redo(), false);
  assert.ok(core.undo());
  assert.equal(history.getSnapshot().frames.at(-1)?.mark.mode, 'source');
});

test('Review can return beyond the undo limit and drop redo at an undo frame', () => {
  const core = new ProjectCore(exampleProject());
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'layout'));
  core.execute('project.rename', { name: 'Keep' });
  core.execute('project.rename', { name: 'Discard' });
  core.undo();
  for (let i = 0; i < 62; i++) core.execute('project.rename', { name: 'Edit ' + i });
  const { frames } = history.getSnapshot();
  history.rewind(frames, frames[3], core.getSnapshot().revision);
  assert.equal(core.getSnapshot().project?.name, 'Keep');
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.equal(core.redo(), false);
  assert.equal(core.undo(), true);
  assert.equal(core.getSnapshot().project, frames[0].project);
});

test('Review rejects stale, foreign, draft, closed, committed and latest points without mutation', () => {
  const core = new ProjectCore(exampleProject());
  const history = new HistorySession(core);
  core.subscribe((event) => history.observe(event, 'canvas'));
  core.execute('project.rename', { name: 'First' });
  const { frames } = history.getSnapshot();
  const { revision, source } = core.getSnapshot();
  const rewind = () => history.rewind(frames, frames[0], core.getSnapshot().revision);
  assert.throws(() => history.rewind(frames, frames[1], revision), /timeline changed/);
  assert.throws(() => core.rewindReview({ ...frames[0].point }, revision), /project changed/);
  core.updateSource('unfinished');
  assert.throws(rewind, /Source/);
  assert.equal(core.getSnapshot().sourceDraft, 'unfinished');
  core.discardSource();
  core.setEditingBlocked('Closing');
  assert.throws(rewind, /Closing/);
  core.setEditingBlocked(null);
  assert.throws(() => history.rewind(frames, frames[0], revision), /project changed/);
  assert.equal(core.getSnapshot().source, source);
  assert.equal(history.getSnapshot().frames, frames);
  core.execute('project.rename', { name: 'Second' });
  assert.throws(rewind, /timeline changed/);
  const current = history.getSnapshot().frames;
  history.committed(revision);
  const latest = core.getSnapshot();
  assert.throws(() => history.rewind(current, current[0], latest.revision), /timeline changed/);
  assert.equal(core.getSnapshot(), latest);
  core.load(exampleProject());
  assert.throws(() => core.rewindReview(frames[0].point, core.getSnapshot().revision), /project changed/);
});

test('layout playback compares native nets and linked captions, then counts copper and footprints once', () => {
  const project = exampleProject();
  const after = structuredClone(project);
  const board = after.pcb!;
  const replacements = new Map(board.nets.map((net) => [net.id, uid()]));
  for (const net of board.nets) net.id = replacements.get(net.id)!;
  for (const item of [
    ...board.tracks,
    ...board.zones,
    ...board.vias,
    ...board.footprints.flatMap((f) => f.pads),
  ])
    if (item.netId) item.netId = replacements.get(item.netId)!;
  assert.equal(compareLayoutVersions(project, after).changes.size, 0);
  board.footprints[0].x += 2;
  after.schematic.parts[0].value = '10k';
  after.schematic.parts[1].value = '220nF';
  board.tracks[0].width += 0.1;
  board.tracks[1].netId = board.nets[2].id;
  board.vias[0].diameter += 0.2;
  board.zones[0].outline[0].x += 1;
  const removed = board.graphics.pop()!;
  const added = { ...removed, id: uid() };
  board.graphics.push(added);
  const { counts, changes, references, nets } = compareLayoutVersions(project, after);
  assert.deepEqual(counts, { added: 1, removed: 1, changed: 6 });
  assert.deepEqual(references, ['R1', 'C1']);
  assert.deepEqual(nets, ['/OUT', 'GND']);
  assert.equal(changes.get(removed.id), 'removed');
  assert.equal(changes.get(added.id), 'added');
  assert.equal(changes.get(board.vias[0].id), 'changed');
  assert.deepEqual(compareLayoutVersions(project, project).counts, {
    added: 0,
    removed: 0,
    changed: 0,
  });
});

test('assembly playback names changed CAD bodies and single-axis motion without changing the model', () => {
  const project = exampleProject();
  const body = newModelCadObject(project.pcb!, 'box');
  const before = withModelCad(project, { version: 1, objects: [body] });
  const saved = serializeProject(before);
  const next = { ...body, position: { ...body.position, z: body.position.z + 5 } };
  const after = withModelCad(project, { version: 1, objects: [next] });
  assert.equal(compareModelCadVersions(before, project)[0].kind, 'removed');
  assert.equal(compareModelCadVersions(project, before)[0].kind, 'added');
  const changes = compareModelCadVersions(before, after);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].name, body.name);
  assert.match(changes[0].detail!, /^Z .* → .* mm$/);
  assert.equal(serializeProject(before), saved);
});
