import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { preparePCBFillPreview } from '../../components/layout/pcb-fill-preview';
import { createPCBFillWorkerProcessor } from '../../components/layout/pcb-fill-worker-protocol';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { uid } from '../../lib/circuit';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import type { PCB } from '../../lib/pcb/board';
import { pcbFillRuleContext } from '../../lib/pcb/clearance-sources';
import { calculatePCBFillContours } from '../../lib/pcb/fill/preparation';
import { fillCopperZones, planCopperFill, solveCopperFill } from '../../lib/pcb/fill/solve';
import { filledCopperPolygons } from '../../lib/pcb/polygons';
import {
  preparePCBTeardrops,
  preparePCBTeardropsAsync,
  refreshTeardropAttachments,
  sharedTeardropSettings,
  teardropInventory,
} from '../../lib/pcb/teardrop-edit';
import { ownProjectData } from '../../lib/project/immutable';
import { createBlankProject } from '../../lib/project/blank';
import { contains, copperBoard, rectangle } from '../fixtures/copper-fill';

function fixture() {
  const p = createBlankProject();
  const b = copperBoard();
  const netId = b.nets[1].id;
  b.tracks[0].width = 0.25;
  b.footprints = [
    {
      id: uid(),
      libraryId: 'Local:Contact',
      reference: 'J1',
      value: 'Contact',
      side: 'front',
      symbolId: null,
      rotation: 0,
      x: 5,
      y: 10,
      graphics: [],
      pads: [
        {
          id: uid(),
          number: '1',
          x: 0,
          y: 0,
          rotation: 0,
          size: { x: 2, y: 2 },
          type: 'thru_hole',
          shape: 'circle',
          drill: 0.6,
          netId,
        },
      ],
    },
  ];
  b.vias = [{ id: uid(), x: 25, y: 10, diameter: 1.6, drill: 0.4, netId }];
  return { ...p, pcb: fillCopperZones(b) };
}
const boardOf = (core: ProjectCore) => core.getSnapshot().project!.pcb!;
const drops = (b: PCB) => b.zones.filter((z) => z.teardrop);
const add = { action: 'add' } as const;

test('Teardrops applies the same new native copper as the Agent, clears foreign pours and undoes once', async () => {
  const p = fixture();
  const gui = new ProjectCore(p);
  let clips = 0;
  const agent = new ProjectCore(p, {
    calculateCopper: async (plan) => {
      clips++;
      return calculatePCBFillContours(plan);
    },
  });
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, agent);
  try {
    const before = agent.getNativeFiles(),
      current = gui.getSnapshot().project!;
    const board = current.pcb!,
      plane = board.zones[0].id;
    const args = { boardId: board.id, ...add };
    const preview = await preparePCBTeardropsAsync(
      board,
      add,
      pcbFillRuleContext(current),
      async (plan) => calculatePCBFillContours(plan),
      new AbortController().signal,
    );
    assert.equal(boardOf(gui), board);
    assert.deepEqual(preview.counts, {
      created: 2,
      removed: 0,
      enabled: 2,
      covered: 0,
      blocked: 0,
      byTarget: { pth: 1, via: 1, smd: 0, track_end: 0 },
    });
    assert.ok(gui.replaceBoard(preview.board));
    const result = await host.execute('layout.teardrops', args, {
      actor: 'agent',
      expectedRevision: '0',
    });
    assert.deepEqual(result, { revision: String(agent.getSnapshot().revision), ...preview.counts });
    assert.ok(clips >= 2);
    const after = agent.getNativeFiles();
    assert.deepEqual(after, gui.getNativeFiles());
    assert.equal(agent.getSnapshot().undoDepth, 1);
    const currentBoard = boardOf(gui);
    const saved = projectFromNativeFiles(after).pcb!;
    // KiCad assigns net identity from its name when reopening a new board.
    assert.deepEqual(
      drops(saved),
      drops(preview.board).map((z) => ({ ...z, netId: saved.tracks[0].netId })),
    );
    assert.deepEqual(saved.vias[0].teardrops, currentBoard.vias[0].teardrops);
    assert.deepEqual(
      saved.footprints[0].pads[0].teardrops,
      currentBoard.footprints[0].pads[0].teardrops,
    );
    assert.equal(teardropInventory(saved).owners, 2);
    assert.ok(
      drops(saved).every(
        (z) => z.teardrop === 'padvia' && z.outline.length === 19 && z.filledPolygons?.length === 1,
      ),
    );
    assert.ok(contains(filledCopperPolygons(board).get(plane)!, 6.45, 10.48));
    assert.ok(!contains(filledCopperPolygons(saved).get(plane)!, 6.45, 10.48));
    assert.deepEqual(drops(solveCopperFill(planCopperFill(saved, plane))), drops(saved));
    assert.deepEqual(drops(fillCopperZones(saved)), drops(saved));
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), before);
    assert.ok(agent.redo());
    assert.deepEqual(agent.getNativeFiles(), after);
    await assert.rejects(host.execute('layout.teardrops', args, { actor: 'agent' }), /already has/);
    await assert.rejects(
      host.execute('layout.teardrops', args, { actor: 'agent', expectedRevision: '-1' }),
      /changed/,
    );
    agent.updateSource(agent.getSnapshot().source + '\n');
    await assert.rejects(host.execute('layout.teardrops', args, { actor: 'agent' }), /Source/);
    agent.discardSource();
    agent.setEditingBlocked('This project is closing.');
    await assert.rejects(host.execute('layout.teardrops', args, { actor: 'agent' }), /closing/);
  } finally {
    dispose();
    host.dispose();
  }
});

test('replacing identical native teardrops preserves their order, revision and undo history', () => {
  const initial = new ProjectCore(fixture());
  initial.execute('layout.teardrops', { boardId: boardOf(initial).id, ...add });
  const reopened = projectFromNativeFiles(initial.getNativeFiles());
  const preset = sharedTeardropSettings(reopened.pcb!);
  assert.ok(preset);
  assert.deepEqual({ ...preset, enabled: true }, reopened.pcb!.vias[0].teardrops);
  const incomplete = {
    ...reopened.pcb!,
    vias: reopened.pcb!.vias.map((v) => ({ ...v, teardrops: { enabled: true } })),
  };
  assert.equal(sharedTeardropSettings(incomplete), undefined);
  const mixed = {
    ...reopened.pcb!,
    vias: reopened.pcb!.vias.map((v) => ({ ...v, teardrops: { ...v.teardrops, maxWidth: 0.6 } })),
  };
  assert.equal(sharedTeardropSettings(mixed), undefined);
  const original = reopened.pcb!,
    boardId = original.id;
  const board = { ...original, zones: [...original.zones].reverse() };
  const core = new ProjectCore({ ...reopened, pcb: board });
  const before = core.getSnapshot(),
    files = core.getNativeFiles();
  const input = { action: 'replace' } as const;
  assert.equal(
    preparePCBTeardrops(boardOf(core), input, pcbFillRuleContext(before.project!)).board,
    boardOf(core),
  );
  core.execute('layout.teardrops', { boardId, ...input });
  assert.equal(core.getSnapshot(), before);
  assert.deepEqual(core.getNativeFiles(), files);
  const locked = new ProjectCore({
    ...reopened,
    pcb: {
      ...board,
      zones: board.zones.map((z) => (z.teardrop ? { ...z, locked: true as const } : z)),
    },
  });
  for (const action of ['replace', 'remove'])
    assert.throws(
      () => locked.execute('layout.teardrops', { boardId, action }),
      /Unlock the teardrops/,
    );
  assert.equal(locked.getSnapshot().undoDepth, 0);
});

test('synchronization cannot apply reviewed teardrops to different native clearance rules', () => {
  const core = new ProjectCore(fixture(), {
    prepare: (p) => {
      const nativeFiles = p.nativeFiles!;
      return {
        ...p,
        nativeFiles: {
          ...nativeFiles,
          files: nativeFiles.files.map((f) => {
            if (!f.name.endsWith('.kicad_pro')) return f;
            const src = JSON.parse(f.source);
            return {
              ...f,
              source: JSON.stringify({
                ...src,
                board: { ...src.board, design_settings: { rules: { min_clearance: 0.6 } } },
              }),
            };
          }),
        },
      };
    },
  });
  const before = core.getSnapshot();
  assert.throws(
    () => core.execute('layout.teardrops', { boardId: boardOf(core).id, ...add }),
    /rules changed/,
  );
  assert.equal(core.getSnapshot(), before);
});

test('a courtyard rename rechecks distant obstacles under the same native clearance rule', () => {
  const project = fixture(),
    board = project.pcb;
  board.footprints[0].graphics.push({
    id: uid(),
    layer: 'F.CrtYd',
    kind: 'polygon',
    start: { x: -2, y: -3 },
    end: { x: -2, y: 3 },
    points: [
      { x: 2, y: -3 },
      { x: 2, y: 3 },
    ],
    width: 0.05,
  });
  board.tracks.push({
    ...board.tracks[0],
    id: uid(),
    netId: board.nets[0].id,
    width: 0.2,
    start: { x: 6.7, y: 12 },
    end: { x: 6.7, y: 14 },
  });
  const rulesSource = `(version 1)(rule "taper" (condition "A.Type == 'Zone' && B.Type == 'Track' && B.intersectsCourtyard('J2')") (constraint clearance (min 2.2mm)))`;
  project.nativeFiles!.files.push({ name: 'untitled.kicad_dru', source: rulesSource });
  const core = new ProjectCore(project);
  core.execute('layout.teardrops', { boardId: board.id, ...add });
  const prior = core.getSnapshot(),
    b = boardOf(core);
  assert.equal(drops(b).length, 2);
  const changed = { ...b, footprints: b.footprints.map((f) => ({ ...f, reference: 'J2' })) };
  assert.throws(() => core.replaceBoard(changed), /blocks a teardrop/);
  assert.equal(core.getSnapshot(), prior);
  const preview = preparePCBTeardrops(
    changed,
    { action: 'replace', allowPartial: true },
    { rulesSource },
  );
  assert.equal(preview.counts.blocked, 1);
  assert.equal(preview.counts.byTarget.pth, 0);
  assert.equal(preview.counts.byTarget.via, 1);
});

test('scoped replace and removal change only selected teardrops and refill the restored gap', () => {
  const p = fixture();
  const b = p.pcb;
  const track = b.tracks[0],
    via = b.vias[0];
  const other = uid();
  b.nets.push({ id: other, name: 'Other' });
  b.tracks.push({ ...track, id: uid(), netId: other, start: { x: 5, y: 5 }, end: { x: 20, y: 5 } });
  b.vias.push({ ...via, id: uid(), netId: other, x: 20, y: 5 });
  const core = new ProjectCore({ ...p, pcb: fillCopperZones(b) });
  const run = (args: object) => core.execute('layout.teardrops', { boardId: b.id, ...args });
  run(add);
  const original = boardOf(core);
  assert.equal(drops(original).length, 3);
  const netId = track.netId;
  const untouched = drops(original).filter((z) => z.netId === other);
  run({
    action: 'replace',
    netId,
    targets: ['via'],
    settings: { curvedEdges: false, maxLength: 0.35, maxWidth: 0.7 },
  });
  const replaced = boardOf(core);
  assert.deepEqual(
    drops(replaced).filter((z) => z.netId === other),
    untouched,
  );
  assert.equal(replaced.footprints[0].pads[0].teardrops?.enabled, false);
  assert.equal(replaced.vias[0].teardrops?.enabled, true);
  const [z] = drops(replaced).filter((z) => z.netId === netId);
  assert.equal(z.outline.length, 5);
  assert.equal(z.id, drops(original).find((d) => d.netId === netId && d.outline[0].x > 20)!.id);
  assert.ok(z.outline.every(({ x, y }) => x >= 23.84999 && Math.abs(y - 10) <= 0.350001));
  const prior = core.getNativeFiles();
  run({ action: 'remove', netId });
  const removed = boardOf(core);
  assert.deepEqual(drops(removed), untouched);
  assert.equal(removed.vias[0].teardrops?.enabled, false);
  assert.equal(removed.vias[1].teardrops?.enabled, true);
  assert.ok(contains(filledCopperPolygons(removed).get(b.zones[0].id)!, 6.45, 10.48));
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), prior);
  run({ action: 'remove' });
  assert.deepEqual(teardropInventory(boardOf(core)), { zones: 0, owners: 0 });
  assert.deepEqual(teardropInventory(projectFromNativeFiles(core.getNativeFiles()).pcb!), {
    zones: 0,
    owners: 0,
  });
});

test('rotated SMD lands require a matching copper layer, net, shape filter and unlocked route', () => {
  const board = fixture().pcb;
  const fp = board.footprints[0],
    pad = fp.pads[0];
  const { drill: _drill, ...smd } = pad;
  fp.pads = [{ ...smd, type: 'smd', shape: 'rect', size: { x: 2, y: 1.55 }, rotation: 30 }];
  const settings = { ...add, targets: ['smd' as const] };
  const single = () => preparePCBTeardrops(board, settings);
  const skip = () => assert.throws(single, /No eligible/);
  assert.equal(single().counts.byTarget.smd, 1);
  assert.throws(() => preparePCBTeardrops(board, { ...settings, roundOnly: true }), /No eligible/);
  fp.locked = true;
  skip();
  delete fp.locked;
  fp.pads[0].netId = board.nets[0].id;
  skip();
  fp.pads[0].netId = pad.netId;
  fp.side = 'back';
  skip();
  const track = board.tracks[0];
  track.layer = 'B.Cu';
  assert.equal(drops(single().board)[0].layer, 'B.Cu');
  track.locked = true;
  skip();
  delete track.locked;
  track.width = 1.5;
  skip();
});

test('a width transition uses a single matching joint and persists without enabling a pad or via', () => {
  const b = copperBoard();
  const track = b.tracks[0];
  track.width = 0.25;
  track.start = { x: 10, y: 10 };
  const wide = { ...track, id: uid(), width: 1, start: { x: 3, y: 10 }, end: track.start };
  b.tracks.push(wide);
  const core = new ProjectCore({ ...createBlankProject(), pcb: b });
  const args = { ...add, targets: ['track_end' as const] };
  core.execute('layout.teardrops', { boardId: b.id, ...args });
  const saved = projectFromNativeFiles(core.getNativeFiles()).pcb!;
  assert.equal(drops(saved)[0].teardrop, 'track_end');
  assert.deepEqual(teardropInventory(saved), { zones: 1, owners: 0 });
  const skip = () => assert.throws(() => preparePCBTeardrops(b, args), /No eligible/);
  wide.layer = 'B.Cu';
  skip();
  wide.layer = 'F.Cu';
  wide.end = { x: 10.0000001, y: 10 };
  skip();
  wide.end = track.start;
  b.tracks.push({ ...track, id: uid(), end: { x: 10, y: 15 } });
  skip();
});

test('a rotated right-angle width transition survives subtraction roundoff but an inward exit is skipped', () => {
  const board = copperBoard();
  const track = board.tracks[0];
  track.width = 0.25;
  track.start = { x: 15, y: 10 };
  track.end = { x: 18.535534, y: 6.464466 };
  const wide = {
    ...track,
    id: uid(),
    start: { x: 11.464466, y: 6.464466 },
    end: track.start,
    width: 1,
  };
  board.tracks.push(wide);
  const prepare = () => preparePCBTeardrops(board, { ...add, targets: ['track_end'] });
  assert.equal(prepare().counts.byTarget.track_end, 1);
  track.end = { ...track.end, x: 18.535533 };
  assert.throws(prepare, /No eligible/);
});

test('two-track extension needs an unbranched collinear exit with matching width and cannot duplicate a buried end', () => {
  const board = fixture().pcb;
  const track = board.tracks[0];
  track.end = { x: 6.15, y: 10 };
  const next = { ...track, id: uid(), start: track.end, end: { x: 10, y: 10 } };
  board.tracks.push(next);
  const extent = (allowTwoSegments: boolean) => {
    const { board: b } = preparePCBTeardrops(board, { ...add, settings: { allowTwoSegments } });
    assert.equal(drops(b).length, 1);
    return Math.max(...drops(b)[0].outline.map((pt) => pt.x));
  };
  assert.equal(extent(false), 6.15);
  assert.ok(extent(true) > 6.9);
  next.width = 0.3;
  assert.equal(extent(true), 6.15);
  next.width = track.width;
  next.end = { x: 7, y: 12 };
  assert.equal(extent(true), 6.15);
  next.end = { x: 10, y: 10 };
  next.start = track.end = { x: 5.7, y: 10 };
  assert.ok(extent(true) > 6.9);
});

test('same-net solid connections are optional and other layers do not cover the joint', () => {
  const board = fixture().pcb;
  const zone = board.zones[0];
  zone.netId = board.tracks[0].netId;
  zone.padConnection = 'yes';
  zone.islandRemovalMode = 1;
  const filled = fillCopperZones(board);
  assert.throws(() => preparePCBTeardrops(filled, add), /No eligible|already covered/);
  const forced = preparePCBTeardrops(filled, {
    ...add,
    settings: { preferZoneConnections: false },
  });
  assert.equal(forced.counts.created, 2);
  zone.layer = 'B.Cu';
  assert.equal(preparePCBTeardrops(fillCopperZones(board), add).counts.created, 2);
});

test('a pour keepout blocks partial placement until explicit consent and cannot destroy an existing set', () => {
  const b = fixture().pcb;
  const rule = {
    ...b.zones[0],
    id: uid(),
    netId: null,
    outline: rectangle(5.5, 8, 2, 4),
    keepout: { tracks: false, vias: false, pads: false, copperpour: true, footprints: false },
  };
  delete rule.filledPolygons;
  b.zones.push(rule);
  const core = new ProjectCore({ ...createBlankProject(), pcb: fillCopperZones(b) });
  const before = core.getSnapshot();
  assert.throws(() => core.execute('layout.teardrops', { boardId: b.id, ...add }), /Allow partial/);
  assert.equal(core.getSnapshot(), before);
  const partial = preparePCBTeardrops(boardOf(core), { ...add, allowPartial: true });
  assert.equal(partial.counts.blocked, 1);
  assert.equal(drops(partial.board).length, 1);
  assert.ok(!partial.board.footprints[0].pads[0].teardrops?.enabled);
  assert.equal(partial.board.vias[0].teardrops?.enabled, true);
  assert.equal(core.getSnapshot(), before);
  const report = core.execute('layout.teardrops', { boardId: b.id, ...add, allowPartial: true });
  assert.deepEqual(report, {
    revision: String(core.getSnapshot().revision),
    created: 1,
    removed: 0,
    enabled: 1,
    covered: 0,
    blocked: 1,
    byTarget: { pth: 0, smd: 0, via: 1, track_end: 0 },
  });
  const done = core.getSnapshot();
  assert.throws(
    () =>
      core.execute('layout.teardrops', {
        boardId: b.id,
        action: 'replace',
        targets: ['pth'],
        allowPartial: true,
      }),
    /blocks every/,
  );
  assert.equal(core.getSnapshot(), done);
  assert.equal(teardropInventory(boardOf(core)).zones, 1);
});

test('clipped copper confined to the existing track and land does not count as a flare', () => {
  const board = fixture().pcb;
  const keepout = (y: number, h: number) => {
    const z = {
      ...board.zones[0],
      id: uid(),
      netId: null,
      clearance: 0,
      outline: rectangle(5.15, y, 3, h),
      keepout: { tracks: false, vias: false, pads: false, copperpour: true, footprints: false },
    };
    delete z.filledPolygons;
    return z;
  };
  const prepare = (half: number) =>
    preparePCBTeardrops(
      { ...board, zones: [...board.zones, keepout(8, 2 - half), keepout(10 + half, 2 - half)] },
      { ...add, allowPartial: true },
    );
  for (const half of [0.09, 0.125]) {
    const { counts, board: placed } = prepare(half);
    assert.equal(counts.blocked, 1);
    assert.equal(counts.created, 1);
    assert.equal(placed.footprints[0].pads[0].teardrops, undefined);
    assert.equal(placed.vias[0].teardrops?.enabled, true);
  }
  assert.equal(prepare(0.18).counts.created, 2);
});

test('invalid input, a changed basis, invented copper and damaged worker contours cannot publish a teardrop', async () => {
  const core = new ProjectCore(fixture());
  const current = core.getSnapshot().project!;
  const b = current.pcb!,
    rules = pcbFillRuleContext(current);
  for (const args of [
    { action: 'bogus' },
    { ...add, allowPartial: 'false' },
    { ...add, targets: null },
    { ...add, roundOnly: 1 },
    { ...add, settings: [] },
    { ...add, targets: [] },
    { ...add, targets: ['via', 'via'] },
    { ...add, settings: { enabled: true } },
    { ...add, settings: { bestLengthRatio: 2.1 } },
    { ...add, settings: { maxLength: 0 } },
    { ...add, settings: { maxWidth: 1001 } },
    { ...add, settings: { filterRatio: 1.2 } },
    { ...add, netId: uid() },
    { action: 'remove', targets: ['smd'] },
  ])
    assert.throws(() => core.execute('layout.teardrops', { boardId: b.id, ...args }));
  const preview = preparePCBTeardrops(b, add, rules);
  const before = core.getSnapshot();
  const signal = new AbortController().signal;
  await assert.rejects(
    preparePCBTeardropsAsync(b, add, rules, async () => [], signal),
    /contours|result/i,
  );
  await assert.rejects(
    preparePCBTeardropsAsync(
      b,
      add,
      rules,
      async (plan) => {
        const contours = calculatePCBFillContours(plan);
        contours[0].data = new Float64Array([4, 1, 1, 29, 1, 29, 19, 1, 19]);
        return contours;
      },
      signal,
    ),
    /outside|invalid/i,
  );
  const cancel = new AbortController();
  await assert.rejects(
    preparePCBTeardropsAsync(
      b,
      add,
      rules,
      async (plan) => {
        cancel.abort();
        return calculatePCBFillContours(plan);
      },
      cancel.signal,
    ),
    { name: 'AbortError' },
  );
  assert.throws(() => core.replaceBoard({ ...preview.board, tracks: [] }), /teardrop/i);
  assert.equal(core.getSnapshot(), before);
  assert.ok(core.replaceBoard({ ...b, thickness: 1.55 }));
  assert.throws(() => core.replaceBoard(preview.board), /teardrop/i);
  assert.equal(core.getSnapshot().undoDepth, 1);
});

test('connection-dependent vias keep saved layers, clear bare drills and never acquire an extra annulus on refill', () => {
  const b = fixture().pcb;
  const via = b.vias[0],
    zone = b.zones[0];
  via.removeUnusedLayers = true;
  via.keepEndLayers = false;
  via.zoneLayerConnections = [];
  zone.netId = via.netId;
  zone.layer = 'B.Cu';
  zone.padConnection = 'yes';
  zone.islandRemovalMode = 1;
  const inside = () => {
    const filled = fillCopperZones(b);
    assert.deepEqual(filled.vias, b.vias);
    return contains(filledCopperPolygons(filled).get(zone.id)!, via.x, via.y);
  };
  assert.equal(inside(), false);
  via.zoneLayerConnections = ['B.Cu'];
  assert.equal(inside(), true);
  via.zoneLayerConnections = [];
  zone.layer = 'F.Cu';
  assert.equal(inside(), true);
});

test('native pad and via connections follow their own edited track after reopening and a detached terminal leaves no copper', async () => {
  const initial = new ProjectCore(fixture());
  initial.execute('layout.teardrops', { boardId: boardOf(initial).id, ...add });
  const original = initial.getNativeFiles();
  const core = new ProjectCore(projectFromNativeFiles(original), {
    calculateCopper: async (plan) => calculatePCBFillContours(plan),
  });
  const before = boardOf(core),
    tracks = before.tracks.map((t) => ({ ...t, width: 0.35 }));
  const changed = { ...before, tracks };
  const preview = preparePCBFillPreview(before, changed);
  assert.ok(preview.changed);
  assert.equal(preview.zones.length, 1);
  const worker = createPCBFillWorkerProcessor();
  worker({ type: 'basis', board: before, generation: 1 });
  const predicted = worker({ type: 'tracks', generation: 1, requestId: 1, tracks });
  assert.ok(predicted && predicted.error === undefined);
  const frame = {
    candidate: changed,
    filledZones: predicted.board.zones.filter((z) => z.filledPolygons).map((z) => z.id),
  };
  const following = { ...changed, tracks: tracks.map((t) => ({ ...t, width: 0.45 })) };
  const mask = preparePCBFillPreview(before, following, undefined, frame);
  assert.equal(mask.changed, true);
  assert.deepEqual(
    mask.zones.map((z) => z.id),
    before.zones.filter((z) => !z.teardrop).map((z) => z.id),
  );
  const forged = { ...following, zones: following.zones.filter((z) => !z.teardrop) };
  assert.throws(() => preparePCBFillPreview(before, forged, undefined, frame), /teardrop/i);
  assert.ok(
    await core.replaceBoardWithFill(changed, undefined, 'edit', new AbortController().signal),
  );
  const widened = boardOf(core);
  assert.deepEqual(drops(predicted.board), drops(widened));
  assert.equal(drops(widened)[0].id, drops(before)[0].id);
  assert.notDeepEqual(drops(widened)[0].outline, drops(before)[0].outline);
  assert.equal(drops(widened)[0].outline[9].y, 10.175);
  assert.ok(core.undo());
  assert.deepEqual(core.getNativeFiles(), original);
  assert.ok(core.redo());
  const placed = {
    ...widened,
    footprints: widened.footprints.map((fp) => ({ ...fp, x: 10, y: 15 })),
  };
  assert.ok(
    await core.replaceBoardWithFill(
      placed,
      undefined,
      'footprint-position',
      new AbortController().signal,
    ),
  );
  const detached = boardOf(core);
  assert.equal(detached.footprints[0].pads[0].teardrops?.enabled, false);
  assert.deepEqual(drops(detached), drops(widened).slice(1));
  assert.equal(core.getSnapshot().undoDepth, 2);
  assert.ok(core.replaceBoard({ ...detached, tracks: [] }));
  assert.deepEqual(teardropInventory(boardOf(core)), { zones: 0, owners: 0 });
  assert.deepEqual(teardropInventory(projectFromNativeFiles(core.getNativeFiles()).pcb!), {
    zones: 0,
    owners: 0,
  });
});

test('direct contour changes, owner changes and geometry blocking an existing joint cannot replace reviewed copper', () => {
  const core = new ProjectCore(fixture());
  core.execute('layout.teardrops', { boardId: boardOf(core).id, ...add });
  const before = core.getSnapshot(),
    b = boardOf(core);
  const bad = {
    ...b,
    zones: b.zones.map((z) =>
      z.teardrop ? { ...z, filledPolygons: [{ points: rectangle(1, 1, 25, 15) }] } : z,
    ),
  };
  assert.throws(() => core.replaceBoard(bad), /teardrop/i);
  assert.throws(
    () =>
      core.replaceBoard({
        ...b,
        vias: b.vias.map((v) => ({ ...v, teardrops: { ...v.teardrops, maxWidth: 60 } })),
      }),
    /teardrop/i,
  );
  assert.throws(
    () => core.replaceBoard({ ...b, zones: b.zones.filter((z) => !z.teardrop) }),
    /teardrop/i,
  );
  const other = {
    ...b.tracks[0],
    id: uid(),
    netId: b.nets[0].id,
    start: { x: 6.5, y: 2 },
    end: { x: 6.5, y: 18 },
  };
  assert.throws(
    () => core.replaceBoard({ ...b, tracks: [...b.tracks, other] }),
    /blocks a teardrop/i,
  );
  assert.equal(core.getSnapshot(), before);
  const notOriginal = new ProjectCore({ ...before.project!, pcb: bad });
  assert.throws(
    () => notOriginal.replaceBoard({ ...boardOf(notOriginal), tracks: [] }),
    /teardrop/i,
  );
  assert.equal(notOriginal.getSnapshot().undoDepth, 0);
});

test('a late calculation is never applied to a different project revision', async () => {
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let start!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  const core = new ProjectCore(fixture(), {
    calculateCopper: async (plan) => {
      start();
      await wait;
      return calculatePCBFillContours(plan);
    },
  });
  const board = boardOf(core);
  const pending = core.execute(
    'layout.teardrops',
    { boardId: board.id, ...add },
    { signal: new AbortController().signal },
  ) as Promise<unknown>;
  await ready;
  assert.ok(core.replaceBoard({ ...board, thickness: 1.55 }));
  const after = core.getSnapshot();
  finish();
  await assert.rejects(pending, /changed|abort/i);
  assert.equal(core.getSnapshot(), after);
  assert.equal(teardropInventory(boardOf(core)).zones, 0);
});

test('teardrop refresh preserves saved copper on layers without a changed joint', () => {
  const p = fixture(),
    b = p.pcb;
  const untouched = {
    ...b.zones[0],
    id: uid(),
    layer: 'B.Cu' as const,
    filledPolygons: [{ points: rectangle(1, 1, 1, 1) }],
  };
  b.zones.push(untouched);
  const core = new ProjectCore(p);
  core.execute('layout.teardrops', { ...add, boardId: b.id });
  assert.deepEqual(boardOf(core).zones[1], untouched);
  core.execute('layout.teardrops', { action: 'remove', boardId: b.id });
  assert.deepEqual(boardOf(core).zones[1], untouched);
});

test('short facing contacts only share the exposed track and a bare drill cannot anchor a flare', () => {
  const board = fixture().pcb;
  const via = board.vias[0],
    track = board.tracks[0];
  via.x = track.end.x = 7.1;
  const { board: result } = preparePCBTeardrops(board, add);
  assert.equal(drops(result).length, 2);
  const [left, right] = drops(result).sort((a, b) => a.outline[0].x - b.outline[0].x);
  assert.ok(
    Math.max(...left.outline.map((p) => p.x)) <=
      Math.min(...right.outline.map((p) => p.x)) + 0.000001,
  );
  via.x = track.end.x = 25;
  track.layer = 'B.Cu';
  track.end.y = track.start.y = 10.45;
  via.removeUnusedLayers = true;
  via.keepEndLayers = false;
  via.zoneLayerConnections = [];
  const place = () => preparePCBTeardrops(board, { ...add, targets: ['via'] });
  assert.throws(place, /No eligible/);
  via.zoneLayerConnections = ['B.Cu'];
  assert.equal(place().counts.byTarget.via, 1);
});

test('local edits agree with a full reclip, including vacated clearances and an untouched joint', () => {
  const board = copperBoard();
  const track = board.tracks[0];
  board.zones = [];
  board.tracks = [];
  for (let i = 0; i < 42; i++) {
    const x = 2 + (i % 7) * 4,
      y = 2 + Math.floor(i / 7) * 3,
      netId = board.nets[i % 2].id;
    board.vias.push({ id: uid(), x, y, diameter: 1.2, drill: 0.35, netId });
    board.tracks.push({
      ...track,
      id: uid(),
      width: 0.2,
      netId,
      start: { x, y },
      end: { x: x + 2, y },
    });
  }
  const foreign = {
    ...track,
    id: uid(),
    width: 0.1,
    start: { x: 2.7, y: 2.47 },
    end: { x: 3.3, y: 2.47 },
  };
  board.tracks.push(foreign);
  const before = preparePCBTeardrops(ownProjectData(board), add).board;
  assert.equal(drops(before).length, 42);
  const changed = before.tracks.slice(0, -1);
  changed[20] = { ...changed[20], width: 0.3 };
  const raw = { ...before, tracks: changed };
  const local = refreshTeardropAttachments(before, ownProjectData(raw, before));
  assert.deepEqual(local, refreshTeardropAttachments(before, raw));
  assert.notDeepEqual(drops(local)[0].filledPolygons, drops(before)[0].filledPolygons);
  assert.equal(drops(local)[30], drops(before)[30]);
  assert.notDeepEqual(drops(local)[20].outline, drops(before)[20].outline);

  // The first saved flare survives both poses. Sharing that one object is
  // insufficient to transfer the checks for all other outlines or tracks.
  const second = ownProjectData(
    { ...before, tracks: before.tracks.map((t, i) => (i === 20 ? { ...t, width: 0.31 } : t)) },
    before,
  );
  const moved = refreshTeardropAttachments(before, second);
  assert.equal(drops(moved)[0], drops(before)[0]);
  assert.notDeepEqual(drops(moved)[20].outline, drops(before)[20].outline);
  const mismatched = ownProjectData({ ...before, zones: moved.zones }, before);
  assert.throws(() => refreshTeardropAttachments(mismatched, mismatched), /teardrop/i);
  assert.deepEqual(refreshTeardropAttachments(before, second), moved);
});
