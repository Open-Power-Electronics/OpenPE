'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';

export default function LayoutToolSheet({
  id,
  tool,
  label,
  active,
  onClose,
  children,
  action,
}: {
  id: string;
  tool: string;
  label: string;
  active: boolean;
  onClose: () => void;
  children: ReactNode;
  action?: ReactNode;
}) {
  const composing = useRef(false);
  function guard(event: KeyboardEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest('button')) {
      guardButtonActivation(event, composing.current);
      return;
    }
    if (!composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
      return;
    if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
    event.stopPropagation();
  }
  return (
    <aside
      id={id}
      className="layout-tool-settings editor-tool-sheet"
      data-tool={tool}
      aria-label={label}
      inert={!active}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDownCapture={guard}
      onKeyUpCapture={guard}
      onClickCapture={(event) => {
        if (composing.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        if (!active || event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="layout-tool-settings-content">{children}</div>
      {action}
      <button
        type="button"
        className="layout-tool-settings-close"
        aria-label="Close tool settings"
        title="Close"
        onClick={onClose}
      >
        <X size={15} />
      </button>
    </aside>
  );
}
