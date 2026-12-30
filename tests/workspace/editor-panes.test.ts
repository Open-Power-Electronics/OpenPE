import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initialEditorPanes,
  selectEditor,
  setEditorSidebar,
  sidebarShown,
} from '../../components/editor-panes';

test('pane tabs swap a retained editor while navigation focuses it in place', () => {
  const views = ['canvas', 'layout', '3d', 'source'] as const;
  for (const left of views) {
    for (const right of views) {
      if (left === right) continue;
      const split = selectEditor(initialEditorPanes(left), right, 'right');
      assert.deepEqual(selectEditor(split, left), { ...split, view: left });
      assert.deepEqual(selectEditor(split, right, 'left'), { ...split, left: right, right: left });
      assert.deepEqual(selectEditor(split, left, 'right'), {
        ...split,
        left: right,
        right: left,
        view: left,
      });
      for (const view of views) {
        if (view === left || view === right) continue;
        assert.deepEqual(selectEditor(split, view), { ...split, right: view, view });
        assert.deepEqual(selectEditor(split, view, 'left'), { ...split, left: view, view });
      }
    }
  }
});

test('split docks follow their views and leave the single editor preference alone', () => {
  const split = selectEditor(initialEditorPanes('canvas'), 'layout', 'right');
  assert.equal(sidebarShown(split), false);
  const withDock = setEditorSidebar(split, 'layout', true);
  const swapped = selectEditor(withDock, 'canvas', 'right');
  assert.equal(sidebarShown(swapped), false);
  assert.equal(sidebarShown(swapped, 'layout'), true);
  const single = selectEditor(swapped, 'canvas', 'single');
  assert.equal(single.right, null);
  assert.equal(sidebarShown(single), true);
  assert.equal(sidebarShown(split, 'layout'), false);
});
