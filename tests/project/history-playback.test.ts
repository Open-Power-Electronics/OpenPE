import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HistoryPlayhead,
  historyTimeline,
  travel,
} from '../../components/project/history-playback';
import { planMotion } from '../../components/project/history-geometry';
import { exampleProject } from '../../lib/project/example';
import { compareLayoutVersions } from '../../lib/pcb/version-diff';
import { serializeProject } from '../../lib/project/model';

test('a scrub can stop halfway through an edit and resume without notifying a different drawing', () => {
  const { segments, total, locate } = historyTimeline([
    { mark: { mode: 'layout', action: 'edit', actor: 'human', time: 0 } },
    { mark: { mode: 'layout', action: 'edit', actor: 'agent', time: 0 } },
  ]);
  assert.equal(segments[0].end, segments[1].start);
  assert.deepEqual(locate(segments[1].start), { index: 1, progress: 0 });
  assert.deepEqual(locate(segments[1].start + segments[1].duration / 2), {
    index: 1,
    progress: 0.5,
  });
  assert.deepEqual(locate(total), { index: 1, progress: 1 });
  const clock = new HistoryPlayhead();
  clock.move('b', 0.25);
  const seen: number[] = [];
  const cancel = clock.watch('b', (p) => seen.push(p));
  clock.move('b', 0.5);
  clock.move('c', 0.75);
  cancel();
  clock.move('b', 1);
  assert.deepEqual(seen, [0.25, 0.5]);
});

test('a wire dwells at each bend and retracts in reverse', () => {
  const original = exampleProject();
  const saved = serializeProject(original);
  const before = original.schematic;
  const a = { x: 1, y: 3 },
    b = { x: 3, y: 3 },
    c = { x: 3, y: 9 };
  const after = {
    ...before,
    wires: [...before.wires, { id: 'leg1', a, b }, { id: 'leg2', a: c, b }],
  };
  const plan = planMotion(
    before,
    after,
    new Map([
      ['leg1', 'added'],
      ['leg2', 'added'],
    ]),
  )!;
  const first = plan.routes.get('leg1')!,
    second = plan.routes.get('leg2')!;
  assert.equal(plan.lineAt(first, 0), undefined);
  assert.equal(plan.lineAt(second, 0.2), undefined);
  assert.ok(first.end < second.start);
  const bend = (first.end + second.start) / 2;
  assert.equal(plan.phase(first.start), 'Drawing 1/2');
  assert.equal(plan.phase(bend), 'Next segment');
  assert.equal(plan.phase(second.start), 'Drawing 2/2');
  assert.deepEqual(plan.lineAt(first, bend)?.b, b);
  assert.equal(plan.lineAt(second, bend), undefined);
  const halfway = (second.start + second.end) / 2;
  assert.deepEqual(plan.lineAt(first, halfway)?.b, b);
  assert.deepEqual(plan.lineAt(second, halfway)?.a, b);
  assert.ok(Math.abs(plan.lineAt(second, halfway)!.b.y - (b.y + c.y) / 2) < 1e-8);
  assert.deepEqual(plan.lineAt(second, 1)?.b, c);
  const undo = planMotion(
    after,
    before,
    new Map([
      ['leg1', 'removed'],
      ['leg2', 'removed'],
    ]),
  )!;
  assert.deepEqual(undo.lineAt(undo.routes.get('leg2')!, 0)?.b, c);
  assert.equal(undo.phase(0.25), 'Removing 1/2');
  assert.equal(undo.lineAt(undo.routes.get('leg1')!, 1), undefined);
  assert.deepEqual(after.wires.at(-1), { id: 'leg2', a: c, b });
  assert.equal(serializeProject(original), saved);
});

test('separate runs have a pause without drawing a bridge', () => {
  const before = exampleProject().schematic;
  const a = { x: 1, y: 2 },
    b = { x: 4, y: 2 },
    c = { x: 10, y: 2 },
    d = { x: 11, y: 2 };
  const after = {
    ...before,
    wires: [...before.wires, { id: 'one', a, b }, { id: 'two', a: c, b: d }],
  };
  const plan = planMotion(
    before,
    after,
    new Map([
      ['one', 'added'],
      ['two', 'added'],
    ]),
  )!;
  const first = plan.routes.get('one')!,
    second = plan.routes.get('two')!;
  const p = (first.end + second.start) / 2;
  assert.deepEqual(plan.lineAt(first, p)?.b, b);
  assert.equal(plan.lineAt(second, p), undefined);
});

test('a package and its track endpoint move in step, including reversed seeks', () => {
  const project = exampleProject();
  const after = structuredClone(project);
  const before = project.pcb!,
    board = after.pcb!;
  const part = board.footprints[0],
    track = board.tracks[0];
  part.x += 3;
  track.start = { ...track.start, x: track.start.x + 3 };
  const plan = planMotion(before, board, compareLayoutVersions(project, after).changes)!;
  const move = plan.moves.get(part.id)!;
  assert.deepEqual([0.18, 0.51, 0.85, 1].map(plan.phase), [
    'Selecting',
    'Dragging',
    'Placing',
    'Done',
  ]);
  assert.equal(move.dx, -3);
  assert.equal(move.dy, 0);
  const lead = plan.routes.get(track.id)!;
  assert.equal(travel(0.18), 0);
  assert.equal(travel(0.51), 0.5);
  assert.equal(travel(0.85), 1);
  for (const progress of [0, 0.38, 1, 0.2, 0.5]) {
    const point = plan.lineAt(lead, progress)!;
    assert.equal(point.a.x, before.tracks[0].start.x + 3 * travel(progress));
    assert.deepEqual(point.b, track.end);
  }
  assert.equal(
    planMotion(
      before,
      board,
      new Map(Array.from({ length: 257 }, (_, i) => [String(i), 'changed'])),
    ),
    undefined,
  );
});
