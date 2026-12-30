import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createDrawingController } from './controller';
import type { DrawingBatch } from './batch';
import type { PlanePaint, PlanePass } from './geometry';

export const DrawingSurface = createContext<ReturnType<typeof createDrawingController> | null>(
  null,
);

/** Change selected paint without rebuilding a retained board or any of its
 * footprint trees. Only the small plane components consume this context. */
export const DrawingPasses = createContext<ReadonlyMap<string, PlanePass> | null>(null);

/** A split changes the viewport itself. A dock only covers part of that viewport. */
export function drawingResizeAnchor(element: Element | null) {
  const surface = element?.closest<HTMLElement>('.file-editor-surface');
  const pane = () => (surface?.closest('.editor[data-split]') ? surface.offsetWidth : null);
  let paneWidth = pane();
  let side = surface?.dataset.pane;
  let width = window.innerWidth;
  let height = window.innerHeight;
  return () => {
    const next = pane();
    // Swapping equal-width panes may not notify ResizeObserver until a later reveal.
    const center =
      side !== surface?.dataset.pane ||
      next !== paneWidth ||
      width !== window.innerWidth ||
      height !== window.innerHeight;
    side = surface?.dataset.pane;
    paneWidth = next;
    width = window.innerWidth;
    height = window.innerHeight;
    return center ? 'center' : 'screen';
  };
}

export function useDrawingSurface(svg: RefObject<SVGSVGElement | null>, active: boolean) {
  const [surface] = useState(createDrawingController);
  useLayoutEffect(() => {
    if (active && svg.current) return surface.mount(svg.current);
  }, [active, surface, svg]);
  return surface;
}

/** The foreignObject occupies the original paint pass in the SVG stack. Each
 * pass shares the surface backend and retains its exact vector hit/export tree. */
export function DrawingPlane({
  name,
  paint,
  zoomOnly = false,
  children,
}: {
  name: string;
  paint?: PlanePaint;
  zoomOnly?: boolean;
  children: ReactNode;
}) {
  const surface = useContext(DrawingSurface);
  const passes = useContext(DrawingPasses);
  const render = paint ?? passes?.get(name);
  const target = useRef<SVGForeignObjectElement>(null);
  useLayoutEffect(() => {
    const node = target.current;
    if (node && surface) return () => surface.remove(node);
  }, [surface]);
  useLayoutEffect(() => {
    const node = target.current;
    if (!node || !surface) return;
    if (typeof render === 'function') surface.update(node, render, undefined, zoomOnly);
    else if (render) surface.update(node, render.paint, render.mask, zoomOnly);
    else surface.remove(node);
  }, [render, surface, zoomOnly]);
  return (
    <g data-vector-plane={name}>
      <foreignObject
        ref={target}
        data-export-exclude
        data-vector-target
        aria-hidden="true"
        pointerEvents="none"
      />
      {zoomOnly ? (
        <g data-vector-ink data-vector-zoom>
          {children}
        </g>
      ) : (
        children
      )}
    </g>
  );
}

export function DrawingGrid({
  spacing,
  layout = false,
  children,
}: {
  spacing: number;
  layout?: boolean;
  children: ReactNode;
}) {
  const paint = useCallback(
    (batch: DrawingBatch) => {
      batch.grid(spacing, batch.color('var(--grid-dot)'), layout);
    },
    [spacing, layout],
  );
  return (
    <DrawingPlane name="grid" paint={spacing > 0 ? paint : undefined}>
      {children}
    </DrawingPlane>
  );
}
