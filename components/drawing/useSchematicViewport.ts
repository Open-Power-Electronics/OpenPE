import { useLayoutEffect, useRef, type RefObject } from 'react';
import { registerLayoutCameraFlush } from '@/lib/layout-camera-presentation';
import { attribute, createCompositorViewport } from './compositor-viewport';

type View = { x: number; y: number; width: number };
const frame = (view: View, ratio: number) =>
  `${view.x} ${view.y} ${view.width} ${view.width * ratio}`;

// During a compositor zoom the SVG box itself scales about the wheel anchor.
// The clipping parent remains the original, unscaled pointer coordinate frame.
export function schematicViewportBounds(svg: SVGSVGElement) {
  return (
    svg.hasAttribute('data-layout-camera-view') && svg.parentElement ? svg.parentElement : svg
  ).getBoundingClientRect();
}

export function useSchematicViewport(
  ref: RefObject<SVGSVGElement | null>,
  view: View,
  width: number,
  ratio: number,
  enabled: boolean,
  sheet: object,
) {
  const viewBox = frame(view, ratio);
  const height = width * ratio;
  const initial = useRef(viewBox);
  const binding = useRef<ReturnType<typeof createCompositorViewport> | null>(null);

  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg || !enabled) return;
    const viewport = createCompositorViewport(svg, { width, height }, { promote: true });
    const unregister = registerLayoutCameraFlush(svg, () => viewport.flush(), viewport.dispose);
    binding.current = viewport;
    return () => {
      binding.current = null;
      if (unregister.isCurrent()) viewport.dispose();
      unregister();
    };
  }, [ref, width, height, enabled, sheet]);

  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const viewport = binding.current;
    if (!viewport) {
      attribute(svg, 'viewBox', viewBox);
      return;
    }
    if (viewport.isTransient() && svg.getAttribute('data-layout-camera-view') === viewBox) return;
    viewport.apply(viewBox, { width, height }, false);
  }, [ref, width, height, enabled, sheet, viewBox]);

  return {
    // Bootstrap the native camera on first mount. Afterwards the binding owns
    // this attribute so React cannot invalidate SVG text before every wheel step.
    initial: initial.current,
    zoom(next: View) {
      // Check transforms and dimensions against the clean, mounted viewport.
      // Reading them after React updates background bounds forces SVG layout.
      const viewport = binding.current;
      if (viewport?.supportsFixedTargets())
        viewport.apply(frame(next, ratio), { width, height }, true, false, true);
    },
    flush: () => binding.current?.flush(),
  };
}
