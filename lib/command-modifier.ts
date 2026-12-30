/** Control on Windows or Command on macOS. Either key is the command modifier. */
export function isCommandModifier(event: { ctrlKey?: boolean; metaKey?: boolean }): boolean {
  return Boolean(event.ctrlKey) || Boolean(event.metaKey);
}

export type ShortcutKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

// Fields that must commit before saving use the same chords as the workspace.
export function projectSaveShortcut(event: ShortcutKey) {
  if (event.altKey || event.shiftKey) return null;
  if (isCommandModifier(event)) return event.key.toLowerCase() === 's' ? 'save' : null;
  return event.key === 'F12' ? 'saveAs' : null;
}
