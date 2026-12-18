'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type RefObject,
} from 'react';
import { draggedDepth, type DepthProjection } from './model-cad-extrusion';
import type { createSketchProjection } from './ModelSketchOverlay';
import styles from './ModelSketchOverlay.module.css';

export type DepthChange = (millimeters: number | null, accept: boolean) => void;
export type DepthInput = RefObject<DepthChange | null>;

/** Only the released depth replaces a field and requests a fresh solid. */
export function useDepthDrag(
  input: DepthInput,
  enabled: boolean,
  composing: RefObject<boolean>,
  commit: (depth: number) => void,
) {
  const [dragDepth, setDragDepth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!enabled) {
      setDragDepth(null);
      return;
    }
    input.current = (value, accept) => {
      setDragDepth(accept || composing.current ? null : value);
      if (accept && value !== null && !composing.current) commit(value);
    };
    return () => {
      input.current = null;
    };
  });
  return dragDepth;
}

export default function ModelExtrusionHandle({
  projection,
  depth,
  input,
}: {
  projection: ReturnType<typeof createSketchProjection>;
  depth: number;
  input: DepthInput;
}) {
  const view = useSyncExternalStore(projection.subscribe, projection.depthSnapshot, () => null);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    start: number;
    view: DepthProjection;
    next: number | null;
  } | null>(null);
  // Keep the captured control mounted if the face leaves the view mid-drag.
  const [anchor, setAnchor] = useState<DepthProjection | null>(null);
  function finish(accept: boolean) {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setAnchor(null);
    if (current.next !== null)
      input.current?.(accept && current.next !== current.start ? current.next : null, accept);
  }
  useLayoutEffect(() => {
    const cancel = () => finish(false);
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, [input]);
  const position = view ?? anchor;
  if (!position) return null;
  const { x, y, dx, dy } = position;
  const length = Math.hypot(dx, dy);
  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) return;
    const delta = { x: event.clientX - current.x, y: event.clientY - current.y };
    if (current.next === null && Math.hypot(delta.x, delta.y) < 2) return;
    const next = draggedDepth(current.view, current.start, delta, event.altKey);
    if (current.next === next) return;
    current.next = next;
    input.current?.(next, false);
  }
  return (
    <button
      type="button"
      role="slider"
      aria-label="Extrusion depth"
      aria-valuemin={0.5}
      aria-valuemax={1000}
      aria-valuenow={depth}
      aria-valuetext={depth + ' mm'}
      title="Drag to change depth · Alt for 0.1 mm · Esc to cancel"
      className={styles.extrusion}
      style={{
        left: x + (24 * dx) / length,
        top: y + (24 * dy) / length,
        transform: 'translate(-50%, -50%) rotate(' + Math.atan2(dy, dx) + 'rad)',
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || !view || drag.current || !input.current)
          return;
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        setAnchor(view);
        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          start: depth,
          view,
          next: null,
        };
      }}
      onPointerMove={move}
      onPointerUp={(event) => {
        if (event.pointerId !== drag.current?.pointer) return;
        move(event);
        finish(true);
      }}
      onPointerCancel={() => finish(false)}
      onLostPointerCapture={() => finish(false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === 'Escape' && drag.current) {
          event.stopPropagation();
          event.preventDefault();
          finish(false);
          return;
        }
        if (event.ctrlKey || event.metaKey || drag.current) return;
        const sign =
          event.key === 'ArrowRight' || event.key === 'ArrowUp'
            ? 1
            : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
              ? -1
              : 0;
        if (!sign) return;
        event.preventDefault();
        event.stopPropagation();
        const next = Math.max(
          0.5,
          Math.min(1000, Number((depth + sign * (event.altKey ? 0.1 : 0.5)).toFixed(10))),
        );
        if (next !== depth) input.current?.(next, true);
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 48 28">
        <path d="M3 12h24V5l18 9-18 9v-7H3Z" />
        <circle cx="4" cy="14" r="3" />
      </svg>
    </button>
  );
}
