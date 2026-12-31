'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SVGProps,
} from 'react';
import type { EditorPane } from '../editor-panes';
import type { Point } from '@/lib/circuit';
import type { Project } from '@/lib/project/model';
import type { HistoryMotion } from './history-playback';

export type ComparisonProps = {
  active: boolean;
  split: boolean;
  before: Project;
  after: Project;
  beforeLabel: string;
  afterLabel: string;
  motion?: HistoryMotion;
  onReady?: (ready: boolean) => void;
};

// The pair shares one camera and diff. Workbench supplies the editor chrome
// around each drawing only while the project is in split view.
export const ComparisonFrame = createContext<
  ((side: EditorPane, drawing: ReactNode) => ReactNode) | null
>(null);

export function ComparisonPane({ side, children }: { side: EditorPane; children: ReactNode }) {
  const frame = useContext(ComparisonFrame);
  return frame ? frame(side, children) : children;
}

type View = { x: number; y: number; width: number; height: number };

export function useComparisonView({
  active,
  split,
  before,
  after,
  initialView,
  emptyView,
  padding,
  drawingId,
  focusOnPointerDown = false,
  stopArrowPropagation = false,
}: {
  active: boolean;
  split: boolean;
  before: object | undefined;
  after: object | undefined;
  initialView: View;
  emptyView: View;
  padding: number;
  drawingId?: string;
  focusOnPointerDown?: boolean;
  stopArrowPropagation?: boolean;
}) {
  const leftRef = useRef<SVGGElement>(null),
    rightRef = useRef<SVGGElement>(null);
  const [view, setView] = useState(initialView);
  const fittedView = useRef(initialView);
  const fittedPair = useRef<{
    before?: object;
    after?: object;
    split: boolean;
    drawingId?: string;
  } | null>(null);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    scale: number;
    view: View;
    target: SVGSVGElement;
  } | null>(null);
  const cancelDrag = useCallback(() => {
    const current = drag.current;
    drag.current = null;
    if (current?.target.hasPointerCapture(current.id))
      current.target.releasePointerCapture(current.id);
  }, []);

  // Only entering a different drawing changes the camera. Fit always uses the latest extents.
  useEffect(() => {
    cancelDrag();
    const pair = fittedPair.current;
    const same =
      pair && pair.drawingId === drawingId && pair.before === before && pair.after === after;
    if (!active || (same && pair.split === split)) return;
    const boxes = [leftRef.current, rightRef.current]
      .filter((group) => group?.childElementCount)
      .map((group) => group!.getBBox());
    let next = emptyView;
    if (boxes.length) {
      const x = Math.min(...boxes.map((box) => box.x)) - padding;
      const y = Math.min(...boxes.map((box) => box.y)) - padding;
      next = {
        x,
        y,
        width: Math.max(20, Math.max(...boxes.map((box) => box.x + box.width)) - x + padding),
        height: Math.max(20, Math.max(...boxes.map((box) => box.y + box.height)) - y + padding),
      };
    }
    fittedView.current = next;
    fittedPair.current = { before, after, split, drawingId };
    if (!pair || pair.drawingId !== drawingId) setView(next);
    return cancelDrag;
  }, [active, split, before, after, cancelDrag, emptyView, padding, drawingId]);

  const zoom = useCallback(
    (factor: number, anchor?: Point) => {
      cancelDrag();
      setView((current) => {
        const ratio = (current.width / fittedView.current.width) * factor;
        if (ratio < 0.02 || ratio > 20) return current;
        return {
          x: current.x + (anchor ? anchor.x - current.x : current.width / 2) * (1 - factor),
          y: current.y + (anchor ? anchor.y - current.y : current.height / 2) * (1 - factor),
          width: current.width * factor,
          height: current.height * factor,
        };
      });
    },
    [cancelDrag],
  );

  useEffect(() => {
    if (!active) return;
    const surfaces = [leftRef.current, rightRef.current]
      .map((group) => group?.ownerSVGElement)
      .filter((svg): svg is SVGSVGElement => Boolean(svg));
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const matrix = (event.currentTarget as SVGSVGElement).getScreenCTM();
      if (!event.deltaY || !matrix?.a) return;
      const anchor = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      zoom(event.deltaY < 0 ? 0.8 : 1.25, anchor);
    };
    const observer = new ResizeObserver(cancelDrag);
    for (const svg of surfaces) {
      svg.addEventListener('wheel', wheel, { passive: false });
      observer.observe(svg);
    }
    return () => {
      observer.disconnect();
      for (const svg of surfaces) svg.removeEventListener('wheel', wheel);
      cancelDrag();
    };
  }, [active, split, before, after, zoom, cancelDrag]);

  const svgProps: SVGProps<SVGSVGElement> = {
    viewBox: `${view.x} ${view.y} ${view.width} ${view.height}`,
    'aria-keyshortcuts': 'Space Home Plus -',
    onKeyDown(event) {
      if (
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      )
        return;
      if ([' ', 'Home', '+', '=', '-'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === ' ' || event.key === 'Home') {
          cancelDrag();
          setView(fittedView.current);
        } else zoom(event.key === '-' ? 1.25 : 0.8);
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (stopArrowPropagation) event.stopPropagation();
      cancelDrag();
      setView((current) => ({
        ...current,
        x:
          current.x +
          ((event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0) * current.width) /
            10,
        y:
          current.y +
          ((event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0) * current.height) /
            10,
      }));
    },
    onPointerDown(event) {
      if (event.button !== 0 && event.button !== 1) return;
      if (event.button === 1) event.preventDefault();
      const matrix = event.currentTarget.getScreenCTM();
      if (!matrix) return;
      if (focusOnPointerDown) event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        view,
        scale: matrix.a,
        target: event.currentTarget,
      };
    },
    onPointerMove(event) {
      const current = drag.current;
      if (current && current.id === event.pointerId)
        setView({
          ...current.view,
          x: current.view.x - (event.clientX - current.x) / current.scale,
          y: current.view.y - (event.clientY - current.y) / current.scale,
        });
    },
    onPointerUp: cancelDrag,
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  };
  return { leftRef, rightRef, svgProps };
}
