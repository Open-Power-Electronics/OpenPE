import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { ProjectCore } from '../core/project-core';
import { projectFromNativeFiles } from '../lib/kicad-project';
import { ownProjectData } from '../lib/immutable-project';
import {
  createIncrementalPCBRoutingPartition,
  partitionPCBRoutingCopper,
} from '../lib/pcb-connectivity';
import { createPCBInteractiveDrag } from '../lib/pcb-interactive-drag';
import { movePCBSelection } from '../lib/pcb-layout';
import { preparePCBTrackAnchors } from '../lib/pcb-track-anchors';
import { createDynamicPCBRouter, createPCBRouter, createPCBRouterSession } from '../lib/pcb-routing';
import { previewConstrainedPCBTrackDrag } from '../lib/pcb-track-drag';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function classes(partition: Map<string, string>) {
  const groups = new Map<string, string[]>();
  for (const [id, root] of partition) {
    const list = groups.get(root) ?? [];
    list.push(id);
    groups.set(root, list);
  }
  return [...groups.values()].map((ids) => ids.sort().join('\0')).sort();
}

function geometry(
  board: { tracks: { id: string; start: { x: number; y: number }; end: { x: number; y: number } }[] },
  known: ReadonlySet<string>,
) {
  return board.tracks.map((track) => [
    known.has(track.id) ? track.id : '*',
    track.start.x,
    track.start.y,
    track.end.x,
    track.end.y,
  ]);
}

test('moving an owned group retains only stationary arrays and checks every package lock', async () => {
  const project = await projectFromNativeFiles(
    await readNativeProject('examples/project/emc-flyback/emc-flyback.kicad_pro'),
  );
  const board = ownProjectData(project.pcb!);
  const selected = board.footprints
    .filter((f, index) => !f.locked && index % 2 === 0)
    .map(({ id }) => ({ kind: 'footprint' as const, id }));
  assert.ok(selected.length > 10);
  const delta = { x: 1.125, y: -0.5 };
  const moved = movePCBSelection(board, selected, delta);
  const caller = Object.freeze({ ...board });
  const expected = movePCBSelection(caller, selected, delta);
  assert.deepEqual(moved, expected);
  for (const key of ['tracks', 'vias', 'graphics', 'zones'] as const) {
    assert.equal(moved[key], board[key]);
    assert.notEqual(expected[key], caller[key]);
  }
  for (const [i, f] of board.footprints.entries()) {
    assert.equal(moved.footprints[i] === f, !selected.some((s) => s.id === f.id));
    assert.equal(moved.footprints[i].pads, f.pads);
  }
  const locked = ownProjectData({
    ...board,
    footprints: board.footprints.map((f) =>
      f.id === selected.at(-1)!.id ? { ...f, locked: true as const } : f,
    ),
  });
  assert.throws(() => movePCBSelection(locked, selected, delta), /Unlock selected footprints/);
  const track = board.tracks.find((t) => !t.locked)!;
  const mixed = [...selected, { kind: 'track' as const, id: track.id }];
  assert.deepEqual(movePCBSelection(board, mixed, delta), movePCBSelection(caller, mixed, delta));
});

test('incremental footprint clearance and partition match a full recompute on EMC Flyback', async () => {
  const project = ownProjectData(
    await projectFromNativeFiles(
      await readNativeProject('examples/project/emc-flyback/emc-flyback.kicad_pro'),
    ),
  );
  const board = project.pcb!;
  const known = new Set(board.tracks.map((track) => track.id));
  const candidates = board.footprints.filter(
    (footprint) =>
      !footprint.locked &&
      !footprint.graphics.some(
        (graphic) => graphic.layer.endsWith('.Cu') || graphic.layer === 'Edge.Cuts',
      ) &&
      !footprint.zones?.some((zone) => zone.keepout),
  );
  const roll = random(0x0e1c);
  const picked = candidates.filter(() => roll() < 0.12).slice(0, 6);
  assert.ok(picked.length >= 4, 'EMC Flyback exposes several draggable footprints.');
  for (const footprint of picked) {
    const selection = [{ kind: 'footprint' as const, id: footprint.id }];
    const engine = createPCBInteractiveDrag(board, selection, { clearance: 0.25 });
    const again = createPCBInteractiveDrag(board, selection, { clearance: 0.25 });
    for (let step = 0; step < 4; step += 1) {
      const delta = {
        x: Number(((roll() - 0.5) * 5).toFixed(3)),
        y: Number(((roll() - 0.5) * 5).toFixed(3)),
      };
      const posture = step % 2 === 0;
      const left = engine.preview(delta, posture);
      const right = again.preview(delta, posture);
      assert.equal(left.error, right.error);
      assert.deepEqual(geometry(left.board, known), geometry(right.board, known));
      const blocked = previewConstrainedPCBTrackDrag(engine, board, { x: 6, y: -4 }, posture, {
        x: 0.3,
        y: 0.1,
      });
      const repeated = previewConstrainedPCBTrackDrag(again, board, { x: 6, y: -4 }, posture, {
        x: 0.3,
        y: 0.1,
      });
      assert.equal(blocked.error, repeated.error);
      assert.deepEqual(blocked.constraint?.appliedDelta ?? null, repeated.constraint?.appliedDelta ?? null);
      assert.deepEqual(geometry(blocked.board, known), geometry(repeated.board, known));
    }
  }

  const pinned = board.footprints.find(
    (footprint) => footprint.id === 'b76c59b2-998d-4334-a859-2056b50232ca',
  );
  assert.ok(pinned, 'EMC Flyback still contains the pinned walk-around footprint.');
  const pinnedDrag = createPCBInteractiveDrag(
    board,
    [{ kind: 'footprint', id: pinned.id }],
    { clearance: 0.25 },
  );
  const pinnedPose = previewConstrainedPCBTrackDrag(
    pinnedDrag,
    board,
    { x: 8, y: 8 },
    false,
    { x: 0.5, y: 0 },
  );
  assert.deepEqual(pinnedPose.constraint?.appliedDelta, { x: 0.998047, y: 0.53125 });

  const spend = () => {};
  const anchors = preparePCBTrackAnchors(board, { limitMessage: 'limit' });
  const kept = anchors.filter((_, index) => index % 5 !== 0);
  const moved = anchors.filter((_, index) => index % 5 === 0);
  const index = createIncrementalPCBRoutingPartition(board.tracks.slice(0, 40), kept, spend);
  const full = partitionPCBRoutingCopper(
    board.tracks.slice(0, 40).concat(board.tracks.slice(40, 48)),
    kept.concat(moved),
    spend,
  );
  const incremental = index.apply(board.tracks.slice(40, 48), moved, spend);
  assert.deepEqual(classes(incremental), classes(full));

  const session = createPCBRouterSession();
  const options = {
    layer: 'F.Cu' as const,
    netId: board.nets[0].id,
    width: 0.4,
    clearance: 0.25,
  };
  const stationary = {
    ...board,
    footprints: board.footprints.slice(1),
    tracks: board.tracks.slice(0, 80),
  };
  createPCBRouter(stationary, options, session);
  const dynamic = createDynamicPCBRouter(
    { ...stationary, footprints: [board.footprints[0]], tracks: board.tracks.slice(80, 88), vias: [], graphics: [], zones: [] },
    options,
    session,
  );
  const merged = {
    ...board,
    footprints: [...board.footprints.slice(1), board.footprints[0]],
    tracks: [...board.tracks.slice(0, 80), ...board.tracks.slice(80, 88)],
  };
  const fresh = createPCBRouter(merged, options);
  const probe = [
    { x: board.footprints[0].x, y: board.footprints[0].y },
    { x: board.footprints[0].x + 2, y: board.footprints[0].y + 1 },
  ];
  assert.equal(dynamic.validate(probe), fresh.validate(probe));
  assert.deepEqual(dynamic.route(probe[0], probe[1], '45', false), fresh.route(probe[0], probe[1], '45', false));
});

async function checkScheduledPlacement(source: string, id: string) {
  const project = projectFromNativeFiles(await readNativeProject(source));
  let release = Promise.withResolvers<void>();
  const core = new ProjectCore(project, {
    calculateCopper: async () => assert.fail('Footprint positioning must retain saved copper.'),
    scheduleBoardSource: async (advance, signal, placement): Promise<void> => {
      assert.equal(advance(), false);
      assert.ok(placement && Object.isFrozen(placement));
      assert.equal(placement.zones, initial.project!.pcb!.zones);
      await release.promise;
      signal.throwIfAborted();
      while (!advance()) await Promise.resolve();
    },
  });
  const initial = core.getSnapshot();
  const pcb = initial.project!.pcb!;
  const before = core.getNativeFiles();
  const drag = createPCBInteractiveDrag(pcb, [{ kind: 'footprint', id }], {
    clearance: 0.25,
    footprintPlacement: 'free',
  });
  const propose = () => {
    const preview = drag.preview({ x: 0.5, y: 0 });
    assert.equal(preview.error, '');
    assert.notEqual(preview.board, pcb);
    release = Promise.withResolvers<void>();
    const control = new AbortController();
    const pending = core.replaceBoardWithFill(
      preview.board,
      undefined,
      'footprint-position',
      control.signal,
    );
    assert.ok(pending instanceof Promise);
    assert.equal(core.getSnapshot().project, initial.project);
    assert.equal(core.getSnapshot().undoDepth, 0);
    assert.deepEqual(core.getNativeFiles(), before);
    return { pending, control, candidate: preview.board };
  };
  for (const reason of ['cancel', 'source', 'close']) {
    const { pending, control } = propose();
    if (reason === 'cancel') control.abort();
    if (reason === 'source') core.updateSource('Unapplied input');
    if (reason === 'close') core.setEditingBlocked('Closing');
    release.resolve();
    await assert.rejects(pending, /changed|abort|closing/i);
    if (reason === 'source') core.discardSource();
    if (reason === 'close') core.setEditingBlocked(null);
    assert.equal(core.getSnapshot().project, initial.project);
    assert.deepEqual(core.getNativeFiles(), before);
  }
  const { pending, candidate } = propose();
  const direct = new ProjectCore(project);
  direct.replaceBoard(candidate, undefined, 'footprint-position');
  candidate.footprints.find((fp) => fp.id === id)!.x += 10;
  release.resolve();
  assert.equal(await pending, true);
  assert.deepEqual(core.getNativeFiles(), direct.getNativeFiles());
  assert.equal(core.getSnapshot().project!.pcb!.zones, pcb.zones);
  assert.equal(core.getSnapshot().undoDepth, 1);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), before);
}

test('EMC Flyback placement schedules the private pose, keeps saved copper and has one native undo', () => {
  return checkScheduledPlacement(
    'examples/project/emc-flyback/emc-flyback.kicad_pro',
    'b76c59b2-998d-4334-a859-2056b50232ca',
  );
});

test('LMR12010 placement also yields before publishing and can be cancelled without a native edit', () => {
  return checkScheduledPlacement(
    'examples/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pro',
    '4f756ebc-02a2-48a3-a033-740355f5eeab',
  );
});

test('only an exact settled footprint pose can resume preparation, once, in the same revision', async () => {
  const project = projectFromNativeFiles(
    await readNativeProject('examples/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pro'),
  );
  let remaining = 0;
  const core = new ProjectCore(project, {
    calculateCopper: async () => assert.fail('Unexpected copper refresh.'),
    scheduleBoardSource: async (advance) => {
      remaining = 1;
      while (!advance()) remaining++;
    },
  });
  const initial = core.getSnapshot();
  const before = core.getNativeFiles();
  const pcb = initial.project!.pcb!;
  const selected = [{ kind: 'footprint' as const, id: '4f756ebc-02a2-48a3-a033-740355f5eeab' }];
  const moved = movePCBSelection(pcb, selected, { x: 0.5, y: 0 });
  const pose = ownProjectData(moved, pcb);
  const control = new AbortController();
  assert.equal(
    core.prepareFootprintPosition(Object.freeze({ ...moved }), control.signal),
    undefined,
  );
  const publish = async (target = pose, files = initial.project!.nativeFiles) => {
    const expected = new ProjectCore(project);
    expected.replaceBoard(target, files, 'footprint-position');
    const pending = core.replaceBoardWithFill(target, files, 'footprint-position', control.signal);
    assert.ok(pending instanceof Promise);
    assert.equal(core.getSnapshot().project, initial.project);
    assert.equal(core.getSnapshot().undoDepth, 0);
    assert.equal(await pending, true);
    assert.equal(core.getSnapshot().source, expected.getSnapshot().source);
    assert.deepEqual(core.getNativeFiles(), expected.getNativeFiles());
    assert.equal(core.getSnapshot().undoDepth, 1);
    assert.ok(core.undo());
    assert.deepEqual(core.getNativeFiles(), before);
    return remaining;
  };
  const full = await publish();
  assert.ok(full > 1);
  const partial = core.prepareFootprintPosition(pose, control.signal)!;
  assert.equal(partial(), false);
  assert.equal(await publish(), full - 1);
  assert.equal(partial(), true);
  function settle() {
    const life = new AbortController();
    const snapshot = core.getSnapshot();
    const advance = core.prepareFootprintPosition(pose, life.signal)!;
    while (!advance()) assert.equal(core.getSnapshot(), snapshot);
    assert.equal(core.getSnapshot(), snapshot);
    assert.deepEqual(core.getNativeFiles(), before);
    return life;
  }
  settle();
  assert.equal(await publish(), 1);
  assert.equal(await publish(), full);
  settle().abort();
  assert.equal(await publish(), full);
  settle();
  const other = ownProjectData(movePCBSelection(pcb, selected, { x: 1, y: 0 }), pcb);
  assert.equal(await publish(other), full);
  settle();
  assert.equal(await publish(pose, structuredClone(initial.project!.nativeFiles!)), full);
  settle();
  core.updateSource('Unapplied input');
  assert.throws(() => core.prepareFootprintPosition(pose, control.signal), /Source/);
  core.discardSource();
  assert.equal(await publish(), full);
  settle();
  core.setEditingBlocked('Closing');
  assert.throws(() => core.prepareFootprintPosition(pose, control.signal), /Closing/);
  core.setEditingBlocked(null);
  assert.equal(await publish(), full);
});
