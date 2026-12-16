'use client';

import { MessageSquareText, MousePointer2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { guardButtonActivation } from './button-activation';

/** Each Workbench owns one switch and one choice. Drawing tools stay local. */
export function useCanvasModes() {
  const [annotating, setAnnotating] = useState(false);
  return useMemo(() => ({ annotating, setAnnotating }), [annotating]);
}

export type CanvasModes = ReturnType<typeof useCanvasModes>;

export default function CanvasModeSwitch({
  interacting,
  annotating,
  interactionDisabled,
  annotationDisabled,
  onInteraction,
  onAnnotation,
}: {
  interacting: boolean;
  annotating: boolean;
  interactionDisabled?: boolean;
  annotationDisabled?: boolean;
  onInteraction: () => void;
  onAnnotation: () => void;
}) {
  return (
    <div
      className="canvas-mode-switch"
      role="group"
      aria-label="Canvas modes"
      onKeyDown={(event) => guardButtonActivation(event)}
    >
      <button
        type="button"
        className="tool-button"
        aria-label="Interaction mode"
        title="Interaction mode"
        aria-pressed={interacting}
        disabled={interactionDisabled}
        onClick={onInteraction}
      >
        <MousePointer2 size={18} />
      </button>
      <button
        type="button"
        className="tool-button"
        aria-label="Annotation mode"
        title="Annotation mode"
        aria-pressed={annotating}
        disabled={annotationDisabled}
        onClick={onAnnotation}
      >
        <MessageSquareText size={18} />
      </button>
    </div>
  );
}
