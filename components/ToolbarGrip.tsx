'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { GripVertical } from 'lucide-react';

export default function ToolbarGrip({
  bar,
  active,
  label,
  composing,
}: {
  bar: RefObject<HTMLDivElement | null>;
  active: boolean;
  label: string;
  composing?: RefObject<boolean>;
}) {
  const drag = useRef<{ id: number; left: number; top: number; x: number; y: number } | null>(null);

  // The toolbar may have grown or hit a canvas edge since the previous move.
  // Read its visible position once. CSS keeps it in bounds during the drag.
  function offset() {
    const node = bar.current!;
    const bounds = node.getBoundingClientRect();
    const parent = node.parentElement!.getBoundingClientRect();
    return {
      x: bounds.left - parent.left + (bounds.width - parent.width) / 2,
      y: bounds.bottom - parent.bottom + (parseFloat(getComputedStyle(node).bottom) || 0),
    };
  }
  function move(x: number, y: number) {
    bar.current?.style.setProperty('--toolbar-x', x + 'px');
    bar.current?.style.setProperty('--toolbar-y', y + 'px');
  }
  function reset() {
    bar.current?.style.removeProperty('--toolbar-x');
    bar.current?.style.removeProperty('--toolbar-y');
  }
  function cancel() {
    const start = drag.current;
    drag.current = null;
    if (start) move(start.x, start.y);
  }
  useLayoutEffect(() => {
    if (!active) {
      drag.current = null;
      reset();
    }
  }, [active, bar]);
  return (
    <button
      type="button"
      className="toolbar-grip"
      title="Drag to move · Double-click to reset"
      aria-label={label}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
      onPointerDown={(event) => {
        if (event.defaultPrevented || composing?.current || event.button !== 0 || drag.current)
          return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          left: event.clientX,
          top: event.clientY,
          ...offset(),
        };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.id === event.pointerId)
          move(start.x + event.clientX - start.left, start.y + event.clientY - start.top);
      }}
      onPointerUp={(event) => {
        if (drag.current?.id === event.pointerId) drag.current = null;
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => {
        if (!composing?.current) reset();
      }}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          composing?.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        )
          return;
        if (drag.current && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.releasePointerCapture(drag.current.id);
          cancel();
          return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key))
          return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Home') return reset();
        const { x, y } = offset();
        move(
          x + (event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0),
          y + (event.key === 'ArrowUp' ? -16 : event.key === 'ArrowDown' ? 16 : 0),
        );
      }}
    >
      <GripVertical size={16} aria-hidden />
    </button>
  );
}
