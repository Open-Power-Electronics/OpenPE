'use client';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { PCB } from '@/lib/pcb/board';
import type { Circuit, Point } from '@/lib/circuit';
import type { AgentAnnotation, AnnotationBounds } from '@/lib/agent/annotations';
import type { ModelCAD } from '@/lib/assembly/cad/geometry';
import { markupBounds, type captureAnnotationImage } from '../drawing/annotation-screenshot';
import CanvasAnnotations, {
  type AnnotationMode,
  type CanvasAnnotationsHandle,
} from '../CanvasAnnotations';

export type ObjectAnnotationProps = {
  sessionId: string;
  annotations: AgentAnnotation[];
  onChange: (annotations: AgentAnnotation[]) => void;
  onAdd?: () => void;
  disabled?: boolean;
};
export type ObjectAnnotationView = {
  basis: string;
  ratio: number;
  elements: { id: string; bounds: AnnotationBounds; pointOnly?: true }[];
};

export default function PCB3DAnnotations({
  board,
  schematic,
  modelCad,
  active,
  view,
  captureImage,
  pick,
  onOrbit,
  onZoom,
  onExit,
  onSelection,
  disabled: _disabled,
  ...props
}: ObjectAnnotationProps & {
  board: PCB;
  schematic: Circuit;
  modelCad: ModelCAD | null;
  active: boolean;
  view: ObjectAnnotationView;
  captureImage: typeof captureAnnotationImage;
  pick: (point: Point) => string | null;
  onOrbit: (dx: number, dy: number) => void;
  onZoom: (event: WheelEvent) => void;
  onExit: () => void;
  onSelection: (ids: string[]) => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const controller = useRef<CanvasAnnotationsHandle>(null);
  const selectableIdsKey = JSON.stringify([...new Set(view.elements.map(({ id }) => id))].sort());
  const selectableIds = useMemo(
    () => new Set(JSON.parse(selectableIdsKey) as string[]),
    [selectableIdsKey],
  );
  const [mode, setMode] = useState<AnnotationMode>('element');
  const [orbitPointer, setOrbitPointer] = useState<number | null>(null);
  const orbitPoint = useRef<Point>({ x: 0, y: 0 });
  const [gesture, setGesture] = useState<{
    pointer: number;
    start: Point;
    end: Point;
    points: Point[];
  } | null>(null);
  useEffect(() => {
    setGesture(null);
    onSelection([]);
  }, [active, props.sessionId, view.basis, view.elements, board, onSelection]);
  // A new projection invalidates left-button geometry, but must not end the
  // right-button drag that produced it.
  useEffect(() => {
    setOrbitPointer(null);
  }, [active, props.sessionId, board]);
  useEffect(() => {
    if (orbitPointer === null) return;
    const canvas = svg.current;
    const stop = () => setOrbitPointer(null);
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('blur', stop);
      if (canvas?.hasPointerCapture(orbitPointer)) canvas.releasePointerCapture(orbitPointer);
    };
  }, [orbitPointer]);
  const zoomView = useEffectEvent((event: WheelEvent) => {
    // Let the comment editor, list and toolbar handle their own scrolling.
    const target = event.target;
    if (!active || !(target instanceof Element) || event.defaultPrevented) return;
    if (!svg.current?.contains(target) && !target.closest('.annotation-pin')) return;
    event.preventDefault();
    if (!gesture && orbitPointer === null && event.deltaY !== 0) onZoom(event);
  });
  useEffect(() => {
    const element = overlay.current;
    if (!element || !active) return;
    const wheel = (event: WheelEvent) => zoomView(event);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [active]);
  function cancelPointer(e: PointerEvent<SVGSVGElement>) {
    if (orbitPointer === e.pointerId) setOrbitPointer(null);
    if (gesture?.pointer === e.pointerId) setGesture(null);
  }
  function point(e: PointerEvent<SVGSVGElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000)),
      y: Math.max(0, Math.min(view.ratio * 1000, ((e.clientY - rect.top) / rect.width) * 1000)),
    };
  }
  return (
    <div ref={overlay} className="pcb-object-annotations" hidden={!active}>
      <svg
        ref={svg}
        className="pcb-object-annotation-canvas"
        tabIndex={0}
        aria-label="3D annotation canvas"
        aria-description="Right-drag to rotate the view. Scroll to zoom."
        data-rotating={orbitPointer !== null || undefined}
        viewBox={`0 0 1000 ${1000 * view.ratio}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (!active || gesture || orbitPointer !== null || (e.button !== 0 && e.button !== 2))
            return;
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          if (e.button === 2) {
            orbitPoint.current = { x: e.clientX, y: e.clientY };
            setOrbitPointer(e.pointerId);
            return;
          }
          const p = point(e);
          setGesture({ pointer: e.pointerId, start: p, end: p, points: [p] });
        }}
        onPointerMove={(e) => {
          if (orbitPointer === e.pointerId) {
            if (!active || !(e.buttons & 2)) {
              setOrbitPointer(null);
              return;
            }
            const last = orbitPoint.current;
            orbitPoint.current = { x: e.clientX, y: e.clientY };
            onOrbit(e.clientX - last.x, e.clientY - last.y);
            return;
          }
          if (!gesture || gesture.pointer !== e.pointerId) return;
          const p = point(e);
          setGesture({
            ...gesture,
            end: p,
            points: [
              ...(gesture.points.length >= 512
                ? gesture.points.filter((_, i) => i % 2 === 0)
                : gesture.points),
              p,
            ],
          });
        }}
        onPointerCancel={cancelPointer}
        onLostPointerCapture={cancelPointer}
        onPointerUp={(e) => {
          if (orbitPointer === e.pointerId) {
            setOrbitPointer(null);
            return;
          }
          if (!gesture || gesture.pointer !== e.pointerId) return;
          const end = point(e);
          const moved =
            Math.hypot(end.x - gesture.start.x, end.y - gesture.start.y) >
            (4 * 1000) / e.currentTarget.clientWidth;
          setGesture(null);
          e.currentTarget.releasePointerCapture(e.pointerId);
          if (!moved && mode === 'element') {
            const id = pick(end);
            if (id) controller.current?.select([id]);
            return;
          }
          if (!moved) return;
          const points =
            mode === 'freehand' ? [...gesture.points, end].slice(-512) : [gesture.start, end];
          const bounds = markupBounds({ kind: 'freehand', points });
          const ids = view.elements
            .filter(
              ({ bounds: b, pointOnly }) =>
                !pointOnly &&
                b.x <= bounds.x + bounds.width &&
                b.x + b.width >= bounds.x &&
                b.y <= bounds.y + bounds.height &&
                b.y + b.height >= bounds.y,
            )
            .map((e) => e.id);
          controller.current?.select(
            ids,
            mode === 'element'
              ? undefined
              : mode === 'freehand'
                ? { kind: 'freehand', points }
                : { kind: 'rectangle', bounds },
          );
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
            e.preventDefault();
            if (orbitPointer !== null) setOrbitPointer(null);
            else if (gesture) setGesture(null);
            else onExit();
          }
        }}
      >
        {view.elements.map(({ id, bounds }) => (
          <rect
            key={id}
            {...bounds}
            data-selection-id={id}
            fill="transparent"
            stroke="none"
            pointerEvents="none"
          />
        ))}
        <g className="annotation-gesture" pointerEvents="none">
          {gesture &&
            (mode === 'freehand' ? (
              <polyline points={gesture.points.map((p) => `${p.x},${p.y}`).join(' ')} />
            ) : (
              <rect {...markupBounds({ kind: 'freehand', points: [gesture.start, gesture.end] })} />
            ))}
        </g>
      </svg>
      <CanvasAnnotations
        ref={controller}
        svg={svg}
        doc={schematic}
        board={board}
        modelCad={modelCad}
        active={active}
        {...props}
        selectableIds={selectableIds}
        onSelection={onSelection}
        view={{ x: 0, y: 0, width: 1000 }}
        ratio={view.ratio}
        mode={mode}
        onMode={setMode}
        onExit={onExit}
        objectView={view.basis}
        captureImage={captureImage}
      />
    </div>
  );
}
