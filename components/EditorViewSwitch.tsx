'use client';

import { CircuitBoard, Code2 } from 'lucide-react';
import { AssemblyIcon, SchematicIcon } from './EditorIcons';
import RevealButton from './RevealButton';

export type EditorView = 'canvas' | 'layout' | '3d' | 'source';

export const editorViewLabels: Record<EditorView, string> = {
  canvas: 'Schematic',
  layout: 'Layout',
  '3d': 'Assembly',
  source: 'Source',
};

export default function EditorViewSwitch({
  view,
  onChange,
}: {
  view: EditorView;
  onChange: (view: EditorView) => boolean | Promise<boolean>;
}) {
  return (
    <div
      className="editor-view-switch"
      role="group"
      aria-label="Editor view"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <RevealButton
        icon={SchematicIcon}
        label={editorViewLabels.canvas}
        active={view === 'canvas'}
        onClick={() => onChange('canvas')}
      />
      <RevealButton
        icon={CircuitBoard}
        label={editorViewLabels.layout}
        active={view === 'layout'}
        onClick={() => onChange('layout')}
      />
      <RevealButton
        icon={AssemblyIcon}
        label={editorViewLabels['3d']}
        active={view === '3d'}
        onClick={() => onChange('3d')}
      />
      <RevealButton
        icon={Code2}
        label={editorViewLabels.source}
        active={view === 'source'}
        onClick={() => onChange('source')}
      />
    </div>
  );
}
