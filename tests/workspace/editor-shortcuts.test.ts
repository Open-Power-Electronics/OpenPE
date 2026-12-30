import assert from 'node:assert/strict';
import test from 'node:test';
import { editorShortcut, editorShortcutKeys } from '../../components/editor-shortcuts';
import { projectSaveShortcut } from '../../lib/command-modifier';

const plain = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };

test('panel shortcuts cannot commit a focused property or request a project save', () => {
  for (const modifier of ['ctrlKey', 'metaKey'] as const) {
    const command = { ...plain, [modifier]: true };
    for (const key of ['s', 'S']) {
      const save = { ...command, key };
      assert.equal(projectSaveShortcut(save), 'save');
      assert.equal(editorShortcut(save), undefined);
      const panel = { ...save, shiftKey: true };
      assert.equal(editorShortcut(panel), 'leftPanel');
      assert.equal(projectSaveShortcut(panel), null);
      assert.equal(editorShortcut({ ...panel, altKey: true }), undefined);
    }
    assert.equal(projectSaveShortcut({ ...command, key: 'F12' }), null);
    assert.equal(projectSaveShortcut({ ...command, key: 's', altKey: true }), null);
  }
  assert.equal(projectSaveShortcut({ ...plain, key: 'F12' }), 'saveAs');
  assert.equal(projectSaveShortcut({ ...plain, key: 'F12', shiftKey: true }), null);
});

test('each advertised editor shortcut selects its own action with Control and Command', () => {
  for (const action of [
    'leftPanel', 'rightPanel', 'sourceFiles', 'split',
    'canvas', 'layout', '3d', 'source', 'parts', 'history', 'rules',
  ] as const) {
    for (const chord of editorShortcutKeys(action).split(' ')) {
      const keys = chord.split('+');
      const event = {
        key: keys.at(-1)!,
        ctrlKey: keys.includes('Control'),
        metaKey: keys.includes('Meta'),
        altKey: false,
        shiftKey: keys.includes('Shift'),
      };
      assert.equal(editorShortcut(event), action);
      assert.equal(projectSaveShortcut(event), null);
      assert.equal(editorShortcut({ ...plain, key: event.key }), undefined);
    }
  }
});
