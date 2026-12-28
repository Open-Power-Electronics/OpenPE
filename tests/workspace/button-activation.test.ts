import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KeyboardEvent } from 'react';
import { guardButtonActivation } from '../../components/button-activation';

function blocked(key: string, options: KeyboardEventInit = {}, composing = false) {
  let prevented = false;
  let stopped = false;
  guardButtonActivation(
    {
      key,
      repeat: Boolean(options.repeat),
      nativeEvent: options,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    } as KeyboardEvent<HTMLElement>,
    composing,
  );
  assert.equal(prevented, stopped);
  return prevented;
}

test('moving focus between actions requires a fresh activation but allows repeated navigation', () => {
  for (const key of ['Enter', ' ']) {
    assert.equal(blocked(key), false);
    assert.equal(blocked(key, { repeat: true }), true);
    assert.equal(blocked(key), false);
  }
  for (const key of ['ArrowDown', 'ArrowUp', 'Tab', 'Escape'])
    assert.equal(blocked(key, { repeat: true }), false);
});

test('button actions respect native, legacy and locally tracked input composition', () => {
  for (const key of ['Enter', ' ', 'Escape']) {
    assert.equal(blocked(key, { isComposing: true }), true);
    assert.equal(blocked(key, { keyCode: 229 }), true);
    assert.equal(blocked(key, {}, true), true);
  }
});
