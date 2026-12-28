import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLayoutCameraTrackTargets } from '../../components/layout/layout-camera-targets';

const line = () => ({}) as SVGLineElement;

test('a zoom sees the live committed set while each drag visits just its additions', () => {
  const targets = createLayoutCameraTrackTargets();
  const first = line();
  const dropFirst = targets.attach(first, 0.4);
  const zoom = targets.bind();
  assert.equal(targets.hasAdditions, false);
  assert.deepEqual([...zoom], [{ node: first, width: 0.4 }]);
  const detour = line();
  const dropDetour = targets.attach(detour, 0.2);
  assert.equal(targets.hasAdditions, true);
  assert.deepEqual([...targets.takeAdditions()], [{ node: detour, width: 0.2 }]);
  assert.equal(targets.hasAdditions, false);
  assert.equal(zoom.size, 2);
  dropFirst();
  assert.deepEqual([...zoom], [{ node: detour, width: 0.2 }]);
  dropDetour();
  assert.equal(zoom.size, 0);
});

test('removed or superseded refs cannot supply stale nodes or widths at the next paint', () => {
  const targets = createLayoutCameraTrackTargets();
  const zoom = targets.bind();
  const node = line();
  const drop = targets.attach(node, 0.2);
  drop();
  assert.equal(targets.hasAdditions, false);
  targets.attach(node, 0.8);
  drop();
  const updated = [{ node, width: 0.8 }];
  assert.deepEqual([...targets.takeAdditions()], updated);
  assert.deepEqual([...zoom], updated);
});

test('duplicate drawing passes and separate editors own independent registrations', () => {
  const a = createLayoutCameraTrackTargets();
  const b = createLayoutCameraTrackTargets();
  const base = line();
  const priority = line();
  const other = line();
  const drop = a.attach(base, 0.4);
  a.attach(priority, 0.4);
  b.attach(other, 0.4);
  const aView = a.bind();
  assert.equal(aView.size, 2);
  assert.equal(b.hasAdditions, true);
  drop();
  assert.equal(aView.size, 1);
  assert.equal([...aView][0].node, priority);
  assert.equal([...b.bind()][0].node, other);
});

test('rebinding while hidden takes all remaining nodes without replaying old insertions', () => {
  const targets = createLayoutCameraTrackTargets();
  const obsolete = targets.attach(line(), 0.5);
  targets.bind();
  targets.attach(line(), 0.4);
  obsolete();
  const latest = targets.bind();
  assert.deepEqual(
    [...latest].map(({ width }) => width),
    [0.4],
  );
  assert.equal(targets.hasAdditions, false);
  assert.equal(targets.takeAdditions().size, 0);
});
