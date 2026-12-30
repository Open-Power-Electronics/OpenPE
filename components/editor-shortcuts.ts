import { isCommandModifier, type ShortcutKey } from '@/lib/command-modifier';

// The number keys follow the four views and three project actions in display order.
const chords = {
  leftPanel: 'Shift+S',
  rightPanel: 'Shift+B',
  sourceFiles: 'Shift+E',
  split: '\\',
  canvas: '1',
  layout: '2',
  '3d': '3',
  source: '4',
  parts: '5',
  history: '6',
  rules: '7',
} as const;

export type EditorShortcut = keyof typeof chords;

export function editorShortcutKeys(action: EditorShortcut) {
  const chord = chords[action];
  return `Control+${chord} Meta+${chord}`;
}

const actions = Object.keys(chords) as EditorShortcut[];

export function editorShortcut(event: ShortcutKey) {
  if (!isCommandModifier(event) || event.altKey) return;
  const chord = (event.shiftKey ? 'Shift+' : '') + event.key.toUpperCase();
  return actions.find((action) => chords[action] === chord);
}
