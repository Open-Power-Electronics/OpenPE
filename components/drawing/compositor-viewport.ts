import { isRestingCameraMatrix, readLayoutCameraStyle } from '../layout/layout-camera-styles';

export const attribute = (node: Element, name: string, value: string | number) => {
  const text = String(value);
  if (node.getAttribute(name) !== text) node.setAttribute(name, text);
};

export function applyCameraFrameBounds(frames: Element[], bounds: readonly number[]) {
  for (const rect of frames) {
    attribute(rect, 'x', bounds[0]);
    attribute(rect, 'y', bounds[1]);
    attribute(rect, 'width', bounds[2]);
    attribute(rect, 'height', bounds[3]);
  }
}

const cameraRebaseDelayMs = 120;
const maxZoomRebaseDelayMs = 300;

/** Transient camera motion stays in the compositor. The native viewBox remains
 * the exact settled camera before picking, document commits and captures. */
export function createCompositorViewport(
  svg: SVGSVGElement,
  viewport: { width: number; height: number },
  {
    reserveFrames = null,
    onNative,
    promote = false,
  }: {
    reserveFrames?: Element[] | null;
    onNative?: (verifyBeforePaint?: boolean) => void;
    promote?: boolean;
  } = {},
) {
  const host = svg.parentElement;
  // Both editor roots fill their stationary clipping wrapper. A standalone
  // drawing must clip its own reserved frame at the native pose.
  const nativeClip = host && svg.matches('.canvas-wrap > svg') ? host : svg;
  let base = '';
  let desired = '';
  let metadata = '';
  let transform = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idleFrame: number | undefined;
  let lastZoomAt: number | undefined;
  let disposed = false;
  let frameCover: number[] | null = null;
  let reserveViewportValid = true;
  let reserveInitialized = false;
  let nativeViewportProof: string | null = null;
  let verifyBeforePaint: ResizeObserver | undefined;
  let deferredMatrix: string | null = null;
  let nativeCheck: ResizeObserver | undefined;
  const stopVerification = () => {
    if (deferredMatrix !== null) verifyBeforePaint?.disconnect();
    deferredMatrix = null;
    nativeCheck?.disconnect();
    nativeCheck = undefined;
  };
  const cancelIdle = () => {
    clearTimeout(timer);
    timer = undefined;
    if (idleFrame !== undefined) cancelAnimationFrame(idleFrame);
    idleFrame = undefined;
  };
  const ownedStyles = new Map<
    HTMLElement | SVGSVGElement,
    Map<
      string,
      {
        value: string;
        priority: string;
        owned: string;
        ownedPriority: string;
      }
    >
  >();
  const missingStyle = new Set<HTMLElement | SVGSVGElement>();
  let strokes: {
    node: SVGElement;
    values: { name: string; original: string; numbers: number[]; owned: string }[];
  }[] = [];
  let strokesCaptured = false;
  let strokeScale = 1;
  const ownStyle = (node: HTMLElement | SVGSVGElement, name: string, value: string) => {
    let values = ownedStyles.get(node);
    if (!values) {
      if (!node.hasAttribute('style')) missingStyle.add(node);
      ownedStyles.set(node, (values = new Map()));
    }
    if (!values.has(name))
      values.set(name, {
        value: node.style.getPropertyValue(name),
        priority: node.style.getPropertyPriority(name),
        owned: value,
        ownedPriority: '',
      });
    node.style.setProperty(name, value);
    values.get(name)!.owned = node.style.getPropertyValue(name);
    values.get(name)!.ownedPriority = node.style.getPropertyPriority(name);
    return values.get(name)!.owned;
  };
  const restore = () => {
    for (const { node, values } of strokes)
      for (const { name, original, owned } of values)
        if (node.getAttribute(name) === owned) node.setAttribute(name, original);
    strokes = [];
    strokesCaptured = false;
    strokeScale = 1;
    for (const [node, values] of ownedStyles)
      for (const [name, value] of values)
        if (
          node.style.getPropertyValue(name) === value.owned &&
          node.style.getPropertyPriority(name) === value.ownedPriority
        ) {
          if (value.value) node.style.setProperty(name, value.value, value.priority);
          else node.style.removeProperty(name);
        }
    ownedStyles.clear();
    // Synchronize lazy CSSOM serialization before removing the empty attribute.
    // A later clone for PNG export must not materialize style="" on the source.
    for (const node of missingStyle)
      if (!node.style.length && node.hasAttribute('style')) node.removeAttribute('style');
    missingStyle.clear();
    transform = '';
    if (svg.getAttribute('data-layout-camera-view') === metadata)
      svg.removeAttribute('data-layout-camera-view');
    if (reserveFrames && svg.hasAttribute('data-layout-camera-downscaled'))
      svg.removeAttribute('data-layout-camera-downscaled');
    metadata = '';
  };
  const settleNative = (reserve?: { measuredViewport?: boolean }, idle = false) => {
    stopVerification();
    cancelIdle();
    if (!idle) lastZoomAt = undefined;
    if (transform) {
      attribute(svg, 'viewBox', desired);
      base = desired;
      restore();
    } else if (reserveFrames && desired) attribute(svg, 'viewBox', desired);
    // The verified viewport already fits. Let the browser lay out the native
    // SVG, its picking geometry and the new GPU crops together. Reading even
    // computedStyleMap here would force a second full board layout at idle.
    if (
      idle &&
      reserve?.measuredViewport &&
      frameCover &&
      reserveFrames &&
      typeof ResizeObserver === 'function'
    ) {
      applyCameraFrameBounds(reserveFrames, frameCover);
      onNative?.(true);
      const check = new ResizeObserver(() => {
        if (nativeCheck !== check || disposed) return;
        stopVerification();
        settleFrameCover();
        onNative?.();
      });
      nativeCheck = check;
      check.observe(svg);
      return;
    }
    // Measure the settled framing before the hit padding writes. Both checks
    // then share an unchanged layout and painting sees the final hit geometry.
    if (reserve) settleFrameCover(reserve.measuredViewport);
    onNative?.();
  };
  const flush = (measureBeforeNative = true) => {
    if (disposed) return;
    nativeViewportProof = null;
    const measuredViewport = measureBeforeNative ? measureReserveBeforeNative() : undefined;
    settleNative({ measuredViewport });
  };
  const matchesTransform = (value: string) => {
    try {
      const expected = new DOMMatrixReadOnly(transform);
      const actual = new DOMMatrixReadOnly(value === 'none' ? undefined : value);
      return (
        actual.is2D &&
        Math.abs(actual.a - expected.a) * viewport.width +
          Math.abs(actual.c - expected.c) * viewport.height +
          Math.abs(actual.e - expected.e) <
          0.01 &&
        Math.abs(actual.b - expected.b) * viewport.width +
          Math.abs(actual.d - expected.d) * viewport.height +
          Math.abs(actual.f - expected.f) <
          0.01
      );
    } catch {
      return false;
    }
  };
  const computedTransform = () => readLayoutCameraStyle(svg)('transform');
  const untransformed = () => {
    for (let element: Element | null = svg; element; element = element.parentElement) {
      const style = readLayoutCameraStyle(element);
      for (const name of ['transform', 'translate', 'rotate', 'scale', 'perspective']) {
        if (
          element === svg &&
          name === 'transform' &&
          transform &&
          svg.style.getPropertyValue('transform') === transform &&
          svg.style.getPropertyPriority('transform') === '' &&
          matchesTransform(style('transform'))
        )
          continue;
        const value = style(name);
        if (element === svg && name === 'transform' && !transform && isRestingCameraMatrix(value))
          continue;
        if (value && value !== 'none') return false;
      }
      if (!['', 'normal', '1'].includes(style('zoom'))) return false;
    }
    return true;
  };
  const parsedView = (value: string) => value.split(' ').map(Number);
  const clipped = (node: Element) => {
    const style = readLayoutCameraStyle(node);
    return (
      ['hidden', 'clip'].includes(style('overflow-x')) &&
      ['hidden', 'clip'].includes(style('overflow-y'))
    );
  };
  const reserveEligible = (size: { width: number; height: number }, eligible: boolean) =>
    Boolean(
      reserveFrames?.length &&
      reserveViewportValid &&
      eligible &&
      host &&
      Math.abs(viewport.width - size.width) < 0.000001 &&
      Math.abs(viewport.height - size.height) < 0.000001 &&
      clipped(transform ? host : nativeClip),
    );
  const coverIncludes = (cover: readonly number[], view: readonly number[]) =>
    view.every(Number.isFinite) &&
    view[2] > 0 &&
    view[3] > 0 &&
    view[0] >= cover[0] &&
    view[1] >= cover[1] &&
    view[0] + view[2] <= cover[0] + cover[2] &&
    view[1] + view[3] <= cover[1] + cover[3] &&
    cover[2] <= view[2] * 4 &&
    cover[3] <= view[3] * 4;
  const coverMatches = (value: string) =>
    Boolean(
      frameCover &&
      coverIncludes(frameCover, parsedView(value)) &&
      coverIncludes(frameCover, parsedView(base)),
    );
  const resizedFrameCover = (
    value: string,
    size: { width: number; height: number },
    native = base,
  ) => {
    const previous = parsedView(native),
      next = parsedView(value);
    const margin = Math.max(previous[2], next[2]) / size.width;
    const ratio = size.width / size.height;
    const minX = Math.min(previous[0], next[0]),
      minY = Math.min(previous[1], next[1]),
      maxX = Math.max(previous[0] + previous[2], next[0] + next[2]),
      maxY = Math.max(previous[1] + previous[3], next[1] + next[3]);
    // A zoom-out exposes more space at each wheel step. Leave room on
    // both sides so a reversal can reuse these three SVG rectangles. Keep
    // a pixel inside the four-view bound for rounding at fractional sizes.
    const reserve =
      next[2] > previous[2]
        ? Math.min(next[2] * 2, Math.min(previous[2], previous[3] * ratio) * 4 - margin)
        : 0;
    const width = Math.max(maxX - minX + margin * 2, (maxY - minY + margin * 2) * ratio, reserve);
    const height = width / ratio;
    const cover = [
      minX + (maxX - minX - width) / 2,
      minY + (maxY - minY - height) / 2,
      width,
      height,
    ];
    return margin > 0 &&
      ratio > 0 &&
      [...cover, margin, ratio, cover[0] + width, cover[1] + height].every(Number.isFinite) &&
      coverIncludes(cover, previous) &&
      coverIncludes(cover, next)
      ? cover
      : null;
  };
  const viewportMatches = (bounds: { width: number; height: number }, scale = 1) =>
    Math.abs(bounds.width / scale - viewport.width) < 0.000001 &&
    Math.abs(bounds.height / scale - viewport.height) < 0.000001;
  // Fractional display scaling can round ResizeObserver sizes differently
  // from DOMRects. Pair the readings once against an unscaled rectangle.
  // A real observer size change still invalidates the entire pose.
  let observedViewport: { width: number; height: number } | undefined;
  let measureAtRest: ResizeObserver | undefined;
  if (reserveFrames?.length && typeof ResizeObserver === 'function') {
    const initial = new ResizeObserver((entries) => {
      if (measureAtRest !== initial) return;
      initial.disconnect();
      measureAtRest = undefined;
      const box = entries.find((entry) => entry.target === svg)?.contentRect;
      if (!box || !(box.width > 0 && box.height > 0)) return;
      // The first wheel can run before the first size delivery. The fixed
      // wrapper is still at rest, but can stand in only if the two observed
      // content boxes agree and its client rectangle is the original size.
      if (transform) {
        const wrapper = entries.find((entry) => entry.target === host)?.contentRect;
        if (!wrapper || wrapper.width !== box.width || wrapper.height !== box.height) return;
      }
      if (viewportMatches((transform ? nativeClip : svg).getBoundingClientRect()))
        observedViewport = { width: box.width, height: box.height };
    });
    measureAtRest = initial;
    initial.observe(svg);
    if (nativeClip !== svg) initial.observe(nativeClip);
  }
  const observedViewportMatches = (box: DOMRectReadOnly) =>
    observedViewport
      ? box.width === observedViewport.width && box.height === observedViewport.height
      : viewportMatches(box);
  const checkReserveViewport = () => {
    // A public flush can precede ResizeObserver and the next measured-size
    // application. Read the settled root, never its scaled transient bounds.
    const bounds = svg.getBoundingClientRect();
    reserveViewportValid = viewportMatches(bounds);
    return reserveViewportValid;
  };
  const measureReserveBeforeNative = (verifyBeforePaint = false) => {
    if (!frameCover || !reserveViewportValid || !transform || !untransformed()) return;
    // Verify the matrix is still ours before interpreting transformed bounds.
    // A release must not dirty the complete SVG with native camera writes and
    // then synchronously lay it out just to measure its unchanged CSS viewport.
    if (
      svg.style.getPropertyValue('transform') !== transform ||
      svg.style.getPropertyPriority('transform') !== ''
    )
      return;
    let scale: number;
    try {
      const value = computedTransform();
      if (!matchesTransform(value)) return;
      const matrix = new DOMMatrixReadOnly(value);
      if (
        !matrix.is2D ||
        !(matrix.a > 0) ||
        matrix.a !== matrix.d ||
        matrix.b !== 0 ||
        matrix.c !== 0
      )
        return;
      scale = matrix.a;
    } catch {
      // Unsupported matrix readings retain the original native measurement.
      return;
    }
    const bounds = svg.getBoundingClientRect();
    // Scaled DOMRects and the serialized matrix may round differently. A
    // subpixel discrepancy can wait for the full check of the unscaled root
    // before paint. Explicit consumers still require exactness.
    if (viewportMatches(bounds, scale)) return true;
    if (
      verifyBeforePaint &&
      Math.abs(bounds.width - viewport.width * scale) < 0.01 &&
      Math.abs(bounds.height - viewport.height * scale) < 0.01
    )
      return true;
  };
  const dropFrameCover = () => {
    if (!frameCover) return;
    frameCover = null;
    if (reserveFrames && desired) applyCameraFrameBounds(reserveFrames, parsedView(desired));
  };
  const settleFrameCover = (measuredViewport?: boolean) => {
    if (!frameCover) return;
    if (
      !reserveEligible(viewport, untransformed()) ||
      !(measuredViewport ?? checkReserveViewport()) ||
      !coverMatches(desired)
    )
      dropFrameCover();
    else if (reserveFrames) applyCameraFrameBounds(reserveFrames, frameCover);
  };
  const settleForApplication = (value: string, settleCover = false) => {
    // Reserve escape changes the native viewBox before retainFrames runs.
    // Restore owned presentation before measuring the exact physical box;
    // transformed DOMRects cannot establish its size without rounding loss.
    // The old native viewBox stays intact until after this read. Uncertain
    // ownership retains the ordinary settled measurement instead.
    let measuredViewport: boolean | undefined;
    if (reserveFrames && reserveInitialized && reserveViewportValid && untransformed()) {
      if (transform) restore();
      measuredViewport = checkReserveViewport();
    }
    settleNative(settleCover ? { measuredViewport } : undefined);
    nativeViewportProof = measuredViewport === true ? value : null;
  };
  const retainFrames = (
    value: string,
    size: { width: number; height: number },
    eligible: boolean,
  ) => {
    if (deferredMatrix === value && frameCover)
      return { x: frameCover[0], y: frameCover[1], width: frameCover[2] };
    const measuredViewport = nativeViewportProof === value;
    nativeViewportProof = null;
    if (!reserveFrames) return;
    // The first committed application reuses the binding's measured viewport.
    // Native replays must also notice a physical resize not yet delivered to React.
    if (reserveInitialized && !transform && !measuredViewport) checkReserveViewport();
    reserveInitialized = true;
    if (!reserveEligible(size, eligible)) {
      dropFrameCover();
      return;
    }
    if (!coverMatches(value)) {
      // Rebase before preparing a different finite cover. It stays clipped at
      // the native pose until the next bounded compositor application.
      desired = value;
      settleNative();
      attribute(svg, 'viewBox', value);
      base = value;
      frameCover = null;
      if (!reserveEligible(size, untransformed())) return;
      const next = parsedView(value);
      const width = next[2] * 2,
        height = width / (size.width / size.height);
      const cover = [next[0] - next[2] / 2, next[1] - next[3] / 2, width, height];
      if (
        ![...cover, cover[0] + width, cover[1] + height].every(Number.isFinite) ||
        !(
          cover[0] < next[0] &&
          cover[1] < next[1] &&
          cover[0] + width > next[0] + next[2] &&
          cover[1] + height > next[1] + next[3]
        ) ||
        !coverIncludes(cover, next)
      )
        return;
      frameCover = cover;
    }
    return frameCover ? { x: frameCover[0], y: frameCover[1], width: frameCover[2] } : undefined;
  };
  return {
    isTransient: () => Boolean(transform),
    cancelIdle,
    canReplayNative(value: string, size: { width: number; height: number }) {
      return (
        !disposed &&
        !transform &&
        !nativeCheck &&
        timer === undefined &&
        !ownedStyles.size &&
        !strokes.length &&
        base === value &&
        desired === value &&
        svg.getAttribute('viewBox') === base &&
        Math.abs(viewport.width - size.width) < 0.000001 &&
        Math.abs(viewport.height - size.height) < 0.000001
      );
    },
    supportsFixedTargets: untransformed,
    retainFrames,
    apply(
      value: string,
      size: { width: number; height: number },
      untransformed: boolean,
      heldPan = false,
      scheduled = false,
    ) {
      if (disposed) return false;
      stopVerification();
      nativeViewportProof = null;
      desired = value;
      const sameSize =
        Math.abs(viewport.width - size.width) < 0.000001 &&
        Math.abs(viewport.height - size.height) < 0.000001;
      if (!sameSize) reserveViewportValid = false;
      if (!base || !sameSize || !host || !untransformed) {
        flush();
        attribute(svg, 'viewBox', value);
        base = value;
        return false;
      }
      if (frameCover) {
        const eligible = reserveEligible(size, untransformed);
        if (!eligible || !coverMatches(value)) {
          // Resize only the three clipped frame rectangles while their union
          // can cover both poses within the existing four-viewport bound.
          // This avoids rebasing all board geometry at half the native width.
          let cover = eligible ? resizedFrameCover(value, size) : null;
          // A continuous zoom can cross the four-viewport limit. Use the
          // preceding visible pose as the next native origin so a reversal
          // can reach the old scale. Keep compositor styles and deferred hits
          // throughout, avoiding a native layout between the two poses.
          if (
            !cover &&
            eligible &&
            scheduled &&
            !heldPan &&
            lastZoomAt !== undefined &&
            metadata &&
            svg.getAttribute('viewBox') === base &&
            svg.getAttribute('data-layout-camera-view') === metadata &&
            typeof ResizeObserver === 'function' &&
            measureReserveBeforeNative(true)
          ) {
            const ratio = parsedView(metadata)[2] / parsedView(value)[2];
            if (ratio !== 1 && ratio >= 0.5 && ratio <= 2)
              cover = resizedFrameCover(value, size, metadata);
            if (cover) {
              base = metadata;
              attribute(svg, 'viewBox', base);
            }
          }
          if (cover) {
            frameCover = cover;
            applyCameraFrameBounds(reserveFrames!, cover);
          } else {
            settleForApplication(value);
            attribute(svg, 'viewBox', value);
            base = value;
            dropFrameCover();
            return false;
          }
        }
      }
      if (value === base && !transform) {
        attribute(svg, 'viewBox', value);
        return true;
      }
      const previous = base.split(' ').map(Number),
        next = value.split(' ').map(Number);
      const scale = previous[2] / next[2];
      const x = ((previous[0] - next[0]) * size.width) / next[2];
      const y = ((previous[1] - next[1]) * size.width) / next[2];
      // Bound raster extents without changing the accepted native camera range.
      if (
        scale < 0.25 ||
        scale > 4 ||
        Math.abs(x) > size.width * 3 ||
        Math.abs(y) > size.height * 3
      ) {
        settleForApplication(value, true);
        attribute(svg, 'viewBox', value);
        base = value;
        return false;
      }
      // Translation leaves every non-scaling stroke exact. Defer this board
      // traversal until the camera actually scales, including pan-to-zoom.
      if (scale !== 1 && !strokesCaptured) {
        strokes = Array.from(
          svg.querySelectorAll<SVGElement>(
            '[vector-effect="non-scaling-stroke"][stroke-width]:not([data-layout-track-target], [data-layout-body-bounds], [stroke="transparent"], [data-layout-graphic-target], [data-layout-graphic-target] *)',
          ),
        ).map((node) => ({
          node,
          values: ['stroke-width', 'stroke-dasharray', 'stroke-dashoffset']
            .filter((name) => node.hasAttribute(name))
            .map((name) => {
              const original = node.getAttribute(name)!;
              return {
                name,
                original,
                numbers: original.trim().split(/[ ,]+/).map(Number),
                owned: '',
              };
            }),
        }));
        if (
          strokes.some((stroke) =>
            stroke.values.some((value) => value.numbers.some((number) => !Number.isFinite(number))),
          )
        ) {
          strokes = [];
          settleNative();
          attribute(svg, 'viewBox', value);
          base = value;
          return false;
        }
        strokesCaptured = true;
      }
      if (!transform) {
        const bounds = svg.getBoundingClientRect();
        if (
          Math.abs(bounds.width - size.width) >= 0.000001 ||
          Math.abs(bounds.height - size.height) >= 0.000001
        ) {
          reserveViewportValid = false;
          restore();
          attribute(svg, 'viewBox', value);
          base = value;
          return false;
        }
        reserveViewportValid = true;
        // A text-heavy sheet can reuse one composited image for a wheel burst.
        // Layout promotes its WebGPU root only during camera motion so
        // settled geometry returns to native SVG antialiasing.
        if (promote) ownStyle(svg, 'will-change', 'transform');
        ownStyle(svg, 'transform-origin', '0px 0px');
        ownStyle(svg, 'overflow-x', 'visible');
        ownStyle(svg, 'overflow-y', 'visible');
        ownStyle(host, 'overflow-x', 'hidden');
        ownStyle(host, 'overflow-y', 'hidden');
      }
      // Repeated wheel steps can pay for a native layout and a new transient
      // frame at every tick. Cap the scheduling slack instead of dropping
      // back to the short delay while the next step can still reuse the pose.
      let delay = cameraRebaseDelayMs;
      const zoom = reserveFrames && scheduled && !heldPan && scale !== strokeScale;
      if (zoom) {
        const now = performance.now();
        const interval = lastZoomAt === undefined ? Infinity : now - lastZoomAt;
        if (interval <= maxZoomRebaseDelayMs)
          delay = Math.min(maxZoomRebaseDelayMs, Math.max(delay, Math.ceil(interval + delay / 2)));
        lastZoomAt = now;
      } else lastZoomAt = undefined;
      // Do not pin the SVG raster at its larger native scale while shrinking.
      // Newly exposed tiles (including drill voids) can lag the GPU planes.
      // Ignore subpixel differences when a reversal returns to the base pose.
      if (reserveFrames) {
        if (scale * size.width + 1 < size.width)
          attribute(svg, 'data-layout-camera-downscaled', '');
        else if (svg.hasAttribute('data-layout-camera-downscaled'))
          svg.removeAttribute('data-layout-camera-downscaled');
      }
      // CSS scales the rasterized non-scaling strokes too. Compensate them so
      // visible airwires and handles remain exact. Transparent hit geometry is
      // restored by the native rebase before every actual pick.
      if (scale !== strokeScale) {
        for (const stroke of strokes) {
          for (const metric of stroke.values) {
            metric.owned = metric.numbers.map((number) => number / scale).join(' ');
            attribute(stroke.node, metric.name, metric.owned);
          }
        }
        strokeScale = scale;
      }
      transform = ownStyle(svg, 'transform', `matrix(${scale}, 0, 0, ${scale}, ${x}, ${y})`);
      // Reading even Typed OM immediately after a transform write can lay out
      // the entire retained SVG. For a scheduled, covered frame verify the
      // actual matrix and clip in the browser's pre-paint layout delivery.
      // Explicit flushes, replacement and disposal consume the pose directly.
      if (scheduled && (frameCover || promote) && typeof ResizeObserver === 'function') {
        verifyBeforePaint ??= new ResizeObserver((entries) => {
          if (disposed || deferredMatrix === null) return;
          stopVerification();
          const box = entries?.[0]?.contentRect;
          if (
            (frameCover && box && !observedViewportMatches(box)) ||
            !matchesTransform(computedTransform()) ||
            !clipped(host)
          )
            flush(false);
        });
        deferredMatrix = value;
        verifyBeforePaint.observe(svg);
      } else if (!matchesTransform(computedTransform())) {
        flush();
        return false;
      }
      attribute(svg, 'data-layout-camera-view', value);
      metadata = value;
      cancelIdle();
      // Pure translation can remain exact while a captured pan pauses. Zoom
      // and all ordinary camera updates keep the bounded idle native rebase.
      if (!heldPan || scale !== 1) {
        const rebase = () => {
          if (timer !== idle || disposed) return;
          idleFrame = undefined;
          nativeViewportProof = null;
          const measuredViewport = measureReserveBeforeNative(typeof ResizeObserver === 'function');
          settleNative({ measuredViewport }, true);
        };
        const idle = setTimeout(() => {
          if (timer !== idle || disposed) return;
          // A wheel packet can already be waiting for this frame. Let the
          // browser deliver it before committing a full native board layout.
          if (zoom) idleFrame = requestAnimationFrame(rebase);
          else rebase();
        }, delay);
        timer = idle;
      }
      return true;
    },
    flush,
    dispose() {
      measureAtRest?.disconnect();
      measureAtRest = undefined;
      nativeViewportProof = null;
      settleNative();
      dropFrameCover();
      disposed = true;
    },
  };
}
