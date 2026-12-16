/** Use a plain mouse wheel on the strip without intercepting trackpad or zoom gestures. */
export function bindToolbarWheel(strip: HTMLDivElement | null) {
  if (!strip) return;
  const wheel = (event: WheelEvent) => {
    if (
      !event.cancelable ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      event.deltaX ||
      !event.deltaY ||
      strip.scrollWidth <= strip.clientWidth
    )
      return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
    const left = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * unit;
    if (strip.scrollLeft !== left) event.preventDefault();
  };
  strip.addEventListener('wheel', wheel, { passive: false });
  return () => strip.removeEventListener('wheel', wheel);
}
