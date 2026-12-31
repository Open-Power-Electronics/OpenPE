'use client';

import { MessageSquareText, MousePointer2 } from 'lucide-react';
import { createContext, useContext, useMemo, useState } from 'react';
import { guardButtonActivation } from './button-activation';
import { ReviewModeIcon } from './EditorIcons';

/** Each Workbench owns one switch and one choice. Drawing tools stay local. */
export function useCanvasModes() {
  const [annotating, setAnnotating] = useState(false);
  return useMemo(() => ({ annotating, setAnnotating }), [annotating]);
}

export type CanvasModes = ReturnType<typeof useCanvasModes>;
type Drawing = 'canvas' | 'layout' | '3d';
export const CanvasHistory = createContext<{
  active?: Drawing;
  open: (mode: Drawing) => void;
  exit: (annotate: boolean) => void;
} | null>(null);

export default function CanvasModeSwitch({
  interacting,
  annotating,
  interactionDisabled,
  annotationDisabled,
  onInteraction,
  onAnnotation,
  drawing,
  historyDisabled,
}: {
  interacting: boolean;
  annotating: boolean;
  interactionDisabled?: boolean;
  annotationDisabled?: boolean;
  onInteraction: () => void;
  onAnnotation: () => void;
  drawing: Drawing;
  historyDisabled?: boolean;
}) {
  const git = useContext(CanvasHistory);
  const history = git?.active === drawing;
  return (
    <div
      className="canvas-mode-switch"
      role="group"
      aria-label="Canvas modes"
      onKeyDown={guardButtonActivation}
      onKeyUp={guardButtonActivation}
    >
      <button
        type="button"
        className="tool-button"
        aria-label="Interaction mode"
        title="Interaction mode"
        aria-pressed={!history && interacting}
        disabled={interactionDisabled}
        onClick={history ? () => git.exit(false) : onInteraction}
      >
        <MousePointer2 size={15} aria-hidden />
      </button>
      <button
        type="button"
        className="tool-button"
        aria-label="Annotation mode"
        title="Annotation mode"
        aria-pressed={!history && annotating}
        disabled={annotationDisabled}
        onClick={history ? () => git.exit(true) : onAnnotation}
      >
        <MessageSquareText size={15} aria-hidden />
      </button>
      {git && (
        <button
          type="button"
          className="tool-button"
          aria-label="Review mode"
          aria-keyshortcuts="Control+6 Meta+6"
          title="Review mode"
          aria-pressed={history}
          disabled={historyDisabled}
          onClick={() => (history ? git.exit(false) : git.open(drawing))}
        >
          <ReviewModeIcon size={15} aria-hidden />
        </button>
      )}
    </div>
  );
}
