'use client';

import { CircuitBoard, Code2 } from 'lucide-react';
import { AssemblyIcon, SchematicIcon } from './EditorIcons';
import RevealButton from './RevealButton';
import type { EditorPane } from './editor-panes';
import { editorShortcutKeys } from './editor-shortcuts';

export type EditorView = 'canvas' | 'layout' | '3d' | 'source';

export const editorViewIcons = {
  canvas: SchematicIcon,
  layout: CircuitBoard,
  '3d': AssemblyIcon,
  source: Code2,
};

export const editorViewLabels: Record<EditorView, string> = {
  canvas: 'Schematic',
  layout: 'Layout',
  '3d': 'Assembly',
  source: 'Source',
};

export default function EditorViewSwitch({
  view,
  pane,
  active = true,
  onChange,
}: {
  view: EditorView;
  pane?: EditorPane;
  active?: boolean;
  onChange: (view: EditorView, pane?: EditorPane) => boolean | Promise<boolean>;
}) {
  return (
    <div
      className="editor-view-switch"
      role="group"
      aria-label={
        pane === 'left'
          ? 'Left editor view'
          : pane === 'right'
            ? 'Right editor view'
            : 'Editor view'
      }
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <RevealButton
        icon={editorViewIcons.canvas}
        label={editorViewLabels.canvas}
        keyShortcuts={active ? editorShortcutKeys('canvas') : undefined}
        active={view === 'canvas'}
        onClick={() => onChange('canvas', pane)}
      />
      <RevealButton
        icon={editorViewIcons.layout}
        label={editorViewLabels.layout}
        keyShortcuts={active ? editorShortcutKeys('layout') : undefined}
        active={view === 'layout'}
        onClick={() => onChange('layout', pane)}
      />
      <RevealButton
        icon={editorViewIcons['3d']}
        label={editorViewLabels['3d']}
        keyShortcuts={active ? editorShortcutKeys('3d') : undefined}
        active={view === '3d'}
        onClick={() => onChange('3d', pane)}
      />
      <RevealButton
        icon={editorViewIcons.source}
        label={editorViewLabels.source}
        keyShortcuts={active ? editorShortcutKeys('source') : undefined}
        active={view === 'source'}
        onClick={() => onChange('source', pane)}
      />
    </div>
  );
}
