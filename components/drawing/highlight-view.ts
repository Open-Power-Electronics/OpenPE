import { emptyBounds, includePoint } from '@/lib/point-bounds';

/** Measure only on explicit Fit. The SVG retains offscreen ink in drawing coordinates. */
export function highlightedDrawingView(
  canvas: SVGSVGElement,
  selector: string,
  matches: (node: SVGGraphicsElement) => boolean,
  minimumSpan: number,
) {
  const inverse = canvas.getScreenCTM()?.inverse();
  const { width, height } = canvas.viewBox.baseVal;
  if (!inverse || width <= 0 || height <= 0) return null;
  const bounds = emptyBounds();
  for (const node of canvas.querySelectorAll<SVGGraphicsElement>(selector)) {
    if (!matches(node)) continue;
    const box = node.getBoundingClientRect();
    if (!box.width && !box.height) continue;
    includePoint(bounds, new DOMPoint(box.left, box.top).matrixTransform(inverse));
    includePoint(bounds, new DOMPoint(box.right, box.bottom).matrixTransform(inverse));
  }
  const { minX, minY, maxX, maxY } = bounds;
  if (!Number.isFinite(minX)) return null;
  const ratio = height / width;
  // Keep small highlights readable without magnifying a single pad to fill the screen.
  const span = Math.max(
    minimumSpan,
    minimumSpan / ratio,
    (maxX - minX) * 1.3,
    ((maxY - minY) * 1.3) / ratio,
  );
  return {
    x: (minX + maxX - span) / 2,
    y: (minY + maxY - span * ratio) / 2,
    width: span,
  };
}

/** Pointer users can press Space immediately. Keyboard activation stays on the list. */
export function focusHighlightedCanvas(button: HTMLButtonElement) {
  button
    .closest('.file-editor-surface')
    ?.querySelector<SVGSVGElement | HTMLElement>('.canvas-wrap > svg[tabindex], .pcb-model-canvas')
    ?.focus({ preventScroll: true });
}
