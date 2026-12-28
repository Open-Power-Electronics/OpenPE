import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { uid } from '../../lib/circuit';
import { ownProjectData } from '../../lib/project/immutable';
import { calculateDisplay, createCopperTriangles } from '../../components/drawing/copper';
import {
  createPCBPresentationAnalysis,
  prepareCalculatedDisplay,
  preparePCBTrackCandidate,
} from '../../components/layout/pcb-presentation-analysis';
import { createEmptyPCB, setPCBTrackProperties } from '../../lib/pcb/layout';
import { fillCopperZones, planCopperFill, type PCBFillPlan } from '../../lib/pcb/fill/solve';
import {
  type PCBFillSolver,
  applyPCBFillContours,
  calculatePCBFillContours,
} from '../../lib/pcb/fill/preparation';
import { createProject } from '../../lib/project/model';
import { rectangle } from '../fixtures/copper-fill';

function sample() {
  const project = createProject();
  const board = createEmptyPCB();
  const gnd = uid(),
    netId = uid();
  board.nets = [
    { id: gnd, name: 'GND' },
    { id: netId, name: 'SW' },
  ];
  const box = rectangle(0, 0, 30, 20);
  board.graphics = box.map((start, i) => ({
    id: uid(),
    layer: 'Edge.Cuts' as const,
    width: 0.1,
    start,
    end: box[(i + 1) % box.length],
  }));
  board.tracks = [
    { id: uid(), layer: 'F.Cu', start: { x: 4, y: 5 }, end: { x: 26, y: 5 }, netId, width: 0.4 },
  ];
  board.zones = (['F.Cu', 'B.Cu'] as const).map((layer) => ({
    id: uid(),
    netId: gnd,
    layer,
    outline: box,
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.3,
  }));
  project.pcb = fillCopperZones(board);
  return project;
}

function start(core: ProjectCore, signal = new AbortController().signal) {
  const pcb = core.getSnapshot().project!.pcb!;
  const candidate = { ...pcb, tracks: pcb.tracks.map((track) => ({ ...track, width: 0.8 })) };
  const pending = core.replaceBoardWithFill(candidate, undefined, 'edit', signal);
  return { pending, candidate };
}

function deferred() {
  let release!: () => void;
  let observed!: AbortSignal;
  let input!: PCBFillPlan;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calculateCopper: PCBFillSolver = async (plan, signal) => {
    input = plan;
    observed = signal;
    await gate;
    // Simulate a reply already queued when the Worker is cancelled.
    return calculatePCBFillContours(structuredClone(plan));
  };
  return {
    release,
    calculateCopper,
    get observed() {
      return observed;
    },
    get input() {
      return input;
    },
  };
}

test('a lock-only track edit stays synchronous and retains accepted contours', () => {
  const core = new ProjectCore(sample(), {
    scheduleBoardSource: async () => assert.fail('Unexpected scheduled source'),
    calculateCopper: async () => assert.fail('Unexpected copper calculation'),
  });
  const pcb = core.getSnapshot().project!.pcb!;
  const next = { ...pcb, tracks: pcb.tracks.map((t) => ({ ...t, locked: true as const })) };
  const result = core.replaceBoardWithFill(next, undefined, 'edit', new AbortController().signal);
  assert.equal(result, true);
  const edited = core.getSnapshot().project!.pcb!;
  assert.equal(edited.tracks[0].locked, true);
  assert.equal(edited.zones, pcb.zones);
  core.undo();
  assert.deepEqual(core.getSnapshot().project!.pcb, pcb);
});

test('official copper work retains the exact candidate, other layer, native bytes and one undo', async () => {
  const job = deferred();
  const project = sample();
  const core = new ProjectCore(project, { calculateCopper: job.calculateCopper });
  const sync = new ProjectCore(project);
  const original = core.getSnapshot();
  const old = core.getNativeFiles();
  const { pending, candidate } = start(core);
  assert.ok(pending instanceof Promise);
  assert.deepEqual([...job.input.affectedLayers!], ['F.Cu']);
  assert.ok(Object.isFrozen(job.input.board));
  sync.replaceBoard(candidate);
  candidate.tracks[0].width = 6;
  assert.equal(core.getSnapshot(), original);
  assert.deepEqual(core.getNativeFiles(), old);
  job.release();
  assert.equal(await pending, true);
  const accepted = core.getSnapshot();
  assert.equal(accepted.undoDepth, 1);
  assert.equal(accepted.revision, original.revision + 1);
  assert.equal(accepted.project!.pcb!.tracks[0].width, 0.8);
  assert.equal(accepted.project!.pcb!.zones[1], original.project!.pcb!.zones[1]);
  assert.deepEqual(core.getNativeFiles(), sync.getNativeFiles());
  assert.equal(accepted.source, sync.getSnapshot().source);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), old);
  assert.ok(core.redo());
  assert.deepEqual(core.getNativeFiles(), sync.getNativeFiles());
});

for (const mode of ['cancel', 'Source', 'close', 'replacement', 'undo'] as const)
  test('a late fill cannot publish after ' + mode, async () => {
    const job = deferred(),
      core = new ProjectCore(sample(), { calculateCopper: job.calculateCopper });
    if (mode === 'undo') core.execute('project.rename', { name: 'Before calculation' });
    const control = new AbortController();
    const { pending } = start(core, control.signal);
    if (mode === 'cancel') control.abort();
    if (mode === 'Source') core.updateSource(core.getSnapshot().source + '\n');
    if (mode === 'close') {
      core.setEditingBlocked('Closing');
      core.setEditingBlocked(null);
    }
    if (mode === 'replacement') core.execute('project.rename', { name: 'Another edit' });
    if (mode === 'undo') core.undo();
    assert.ok(job.observed.aborted);
    const retained = core.getSnapshot();
    job.release();
    await assert.rejects(Promise.resolve(pending), /changed|abort/i);
    assert.equal(core.getSnapshot(), retained);
  });

test('bad copper data, missing targets and calculation errors are atomic and retryable', async () => {
  let failed = true;
  const core = new ProjectCore(sample(), {
    calculateCopper: async (plan) => {
      if (failed) throw new Error('Rejected calculation');
      return calculatePCBFillContours(plan);
    },
  });
  const before = core.getSnapshot();
  await assert.rejects(Promise.resolve(start(core).pending), /Rejected calculation/);
  assert.equal(core.getSnapshot(), before);
  failed = false;
  await start(core).pending;
  const ready = core.getSnapshot().project!.pcb!;
  const plan = planCopperFill(ready);
  const contours = calculatePCBFillContours(plan);
  const decoded = applyPCBFillContours(plan, contours);
  assert.deepEqual(decoded, fillCopperZones(ready));
  const points = decoded.zones[0].filledPolygons![0].points;
  assert.ok(Object.isFrozen(points) && Object.isFrozen(points[0]));
  const x = points[0].x;
  contours[0].data[1] += 1;
  assert.equal(points[0].x, x);
  contours[0].data[1] = x;
  for (const bad of [
    [],
    [...contours].reverse(),
    [...contours, ...contours],
    [{ id: uid(), data: new Float64Array() }],
    ...[[4, 1, 1], [3, 0, 1, 2, 3, 4, NaN], [400001], [2, 1, 2, 3, 4]].map((data) => [
      { id: contours[0].id, data: new Float64Array(data) },
      contours[1],
    ]),
  ])
    assert.throws(() => applyPCBFillContours(plan, bad), /contours/);
});

test('Agent and GUI use identical checked automatic and explicit fill operations', async () => {
  const original = sample();
  let solved = 0;
  const core = new ProjectCore(original, {
    calculateCopper: async (plan) => {
      solved++;
      return calculatePCBFillContours(structuredClone(plan));
    },
  });
  const sync = new ProjectCore(original);
  const properties = new ProjectCore(original, {
    calculateCopper: async (plan) => calculatePCBFillContours(structuredClone(plan)),
  });
  const board = original.pcb!;
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, core);
  for (const [id, args] of [
    ['layout.track.properties', { boardId: board.id, trackId: board.tracks[0].id, width: 0.75 }],
    ['layout.fill', { boardId: board.id, zoneId: board.zones[1].id, clearance: 0.31 }],
    ['layout.fill', { boardId: board.id }],
  ] as const) {
    const count = solved;
    const result = await host.execute(id, args, { actor: 'agent' });
    const expected = sync.execute(id, args);
    assert.ok(solved > count);
    assert.deepEqual(result, expected);
    assert.deepEqual(core.getNativeFiles(), sync.getNativeFiles());
    assert.equal(core.getSnapshot().undoDepth, sync.getSnapshot().undoDepth);
    if (id === 'layout.track.properties') {
      const basis = properties.getSnapshot().project!.pcb!;
      const draft = setPCBTrackProperties(basis, args.trackId, { width: args.width });
      const candidate = preparePCBTrackCandidate(basis, draft);
      assert.equal(candidate.zones[0].filledPolygons, undefined);
      assert.equal(
        await properties.replaceBoardWithFill(
          candidate,
          undefined,
          'edit',
          new AbortController().signal,
        ),
        true,
      );
      assert.equal(properties.getSnapshot().project!.pcb!.zones[1], basis.zones[1]);
      assert.deepEqual(properties.getNativeFiles(), core.getNativeFiles());
      assert.equal(properties.getSnapshot().undoDepth, 1);
      assert.ok(properties.undo());
      assert.deepEqual(properties.getSnapshot().project!.pcb, basis);
    }
  }
  dispose();
});

test('only the exact solved board reuses independent presentation results', async () => {
  const project = sample();
  let prepared: typeof project.pcb | undefined;
  const core = new ProjectCore(project, {
    calculateCopper: async (plan) => calculatePCBFillContours(structuredClone(plan)),
    prepareCopperDisplay(board) {
      prepared = board;
      const display = calculateDisplay(ownProjectData(structuredClone(board)));
      assert.ok(display.connectivity && display.copper);
      prepareCalculatedDisplay(board, structuredClone(display));
    },
  });
  const first = core.getSnapshot().project!.pcb!;
  await start(core).pending;
  const board = core.getSnapshot().project!.pcb!;
  assert.equal(prepared, board);
  assert.notEqual(board, first);
  const mount = () =>
    createPCBPresentationAnalysis({
      connectivity: () => {
        throw new Error('Unprepared board');
      },
      copper: () => {
        throw new Error('Unprepared board');
      },
    });
  const expected = calculateDisplay(board);
  // Suspense can abandon a render after analysis, before the first GPU upload.
  const discarded = mount();
  discarded.connectivity(board).edges.pop();
  discarded.copper(board).clear();
  const view = mount();
  assert.deepEqual(view.connectivity(board), expected.connectivity);
  assert.deepEqual(view.copper(board), expected.copper);
  const tessellate = createCopperTriangles();
  const otherEditor = createCopperTriangles();
  const uncached = createCopperTriangles(1);
  for (const [id, polygons] of view.copper(board)) {
    const triangles = tessellate(polygons);
    assert.ok(triangles);
    assert.deepEqual(triangles, expected.triangles!.get(id));
    if (!triangles.length) continue;
    assert.equal(tessellate(mount().copper(board).get(id)!), triangles);
    assert.notEqual(otherEditor(polygons), triangles);
    assert.notEqual(uncached(polygons), uncached(polygons));
    const external = Object.freeze(structuredClone(polygons));
    const first = tessellate(external as typeof polygons);
    external[0].outer[0].x += 0.001;
    assert.notDeepEqual(tessellate(external as typeof polygons), first);
  }
  view.connectivity(board).warnings.push('private');
  view.copper(board).clear();
  assert.deepEqual(view.connectivity(board), expected.connectivity);
  assert.deepEqual(view.copper(board), expected.copper);
  for (const other of [first, structuredClone(board), ownProjectData(structuredClone(board))]) {
    assert.throws(() => view.connectivity(other), /Unprepared/);
    assert.throws(() => view.copper(other), /Unprepared/);
  }
  const fallback = new ProjectCore(project, {
    calculateCopper: async (plan) => calculatePCBFillContours(plan),
    prepareCopperDisplay() {
      throw new Error('Unavailable display');
    },
  });
  await start(fallback).pending;
  assert.equal(fallback.getSnapshot().source, core.getSnapshot().source);
});

test('cancellation at either native preparation boundary leaves the exact original project', async () => {
  for (const phase of [1, 2]) {
    const control = new AbortController();
    let phases = 0;
    let solved = 0;
    const core = new ProjectCore(sample(), {
      calculateCopper: async (plan) => {
        solved++;
        return calculatePCBFillContours(plan);
      },
      scheduleBoardSource: async (advance, signal) => {
        phases++;
        assert.ok(!signal.aborted);
        assert.equal(advance(), false);
        if (phase === phases) {
          control.abort();
          assert.throws(advance, /abort/i);
          return;
        }
        while (!advance()) await Promise.resolve();
      },
    });
    const before = core.getSnapshot();
    const native = core.getNativeFiles();
    await assert.rejects(Promise.resolve(start(core, control.signal).pending), /abort/i);
    assert.equal(solved, phase - 1);
    assert.equal(core.getSnapshot(), before);
    assert.deepEqual(core.getNativeFiles(), native);
  }
});

test('manual refill yields after the solver and can be cancelled during native preparation', async () => {
  const ready = sample();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const core = new ProjectCore(ready, {
    calculateCopper: async (plan) => calculatePCBFillContours(plan),
    scheduleBoardSource: async (advance, signal) => {
      assert.equal(advance(), false);
      started.resolve();
      await gate.promise;
      signal.throwIfAborted();
      while (!advance()) await Promise.resolve();
    },
  });
  const control = new AbortController();
  const before = core.getSnapshot();
  const files = core.getNativeFiles();
  const pending = core.execute(
    'layout.fill',
    { boardId: ready.pcb!.id },
    { signal: control.signal },
  );
  await started.promise;
  assert.equal(core.getSnapshot(), before);
  control.abort();
  gate.resolve();
  await assert.rejects(Promise.resolve(pending), /abort/i);
  assert.equal(core.getSnapshot(), before);
  assert.deepEqual(core.getNativeFiles(), files);
});
