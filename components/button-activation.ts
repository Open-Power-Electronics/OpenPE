import type { KeyboardEvent } from 'react';

/** A held key can move with focus from one action to another, e.g. after removing a queue row. */
export function guardButtonActivation(event: KeyboardEvent<HTMLElement>, composing = false) {
  if (
    composing ||
    event.nativeEvent.isComposing ||
    event.nativeEvent.keyCode === 229 ||
    (event.repeat && (event.key === 'Enter' || event.key === ' '))
  ) {
    event.preventDefault();
    event.stopPropagation();
  }
}
