'use client';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { createLayoutGridApplicator } from '../../lib/drawing-grid';
import { registerLayoutCameraFlush } from '../../lib/layout-camera-presentation';
import type { LayoutCameraTrackTargets, LayoutTrackTarget } from './layout-camera-targets';
import { isRestingCameraMatrix } from './layout-camera-styles';
import {
  applyCameraFrameBounds,
  attribute,
  createCompositorViewport,
} from '../drawing/compositor-viewport';

export type LayoutView = { x: number; y: number; width: number };
export type LayoutCameraPanLease = { update: (run: () => void) => void; release: () => void };

export function layoutZoomWidth(width: number, factor: number) {
  return Math.min(2000, Math.max(8, width * factor));
}

/** Preserve the exact pointer anchor; clamped zooms retain the current pose. */
export function zoomLayoutView(
  view: LayoutView,
  factor: number,
  ratio: number,
  at?: { x: number; y: number },
): LayoutView {
  const width = layoutZoomWidth(view.width, factor);
  if (width === view.width) return view;
  const center = at ?? { x: view.x + view.width / 2, y: view.y + view.width / ratio / 2 };
  return {
    x: center.x - ((center.x - view.x) * width) / view.width,
    y: center.y - ((center.y - view.y) * width) / view.width,
    width,
  };
}

/** Rebase a mapped world point after a camera change without another layout
 * read. The unchanged viewport and any outer CSS affine transform cancel. */
export function rebaseLayoutCameraPoint(
  point: { x: number; y: number },
  before: LayoutView,
  after: LayoutView,
) {
  if (before.x === after.x && before.y === after.y && before.width === after.width) return point;
  const scale = after.width / before.width;
  return {
    x: after.x + (point.x - before.x) * scale,
    y: after.y + (point.y - before.y) * scale,
  };
}

/** Convert browser coordinates to plain 2D canvas data before gestures retain
 * them. DOMPoint's z/w and serialization hooks must not enter annotations. */
export function layoutCanvasPoint(
  event: { clientX: number; clientY: number },
  transform: DOMMatrix | null,
  fallback: { x: number; y: number },
  presented: LayoutView | null | undefined,
  current: LayoutView,
  snap?: (value: number) => number,
): { x: number; y: number } {
  const mapped = transform
    ? new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
    : fallback;
  // Navigation can be newer than its DOM presentation. Preserve its exact pose
  // without another layout read, including under an outer CSS affine transform.
  const point =
    transform && presented ? rebaseLayoutCameraPoint(mapped, presented, current) : mapped;
  return { x: snap ? snap(point.x) : point.x, y: snap ? snap(point.y) : point.y };
}

/** Camera state is presentation-only. Drawing events read the latest values;
 * only small overlays and readouts subscribe to camera changes. */
export function createLayoutCamera(initial: LayoutView) {
  let snapshot = { ...initial };
  let displayed = snapshot;
  const listeners = new Set<() => void>();
  const overlays = new Set<() => void>();
  const view = Object.defineProperties({} as LayoutView, {
    x: { enumerable: true, get: () => snapshot.x },
    y: { enumerable: true, get: () => snapshot.y },
    width: { enumerable: true, get: () => snapshot.width },
  });
  return {
    view,
    getSnapshot: () => snapshot,
    // Measure the previous clean viewport before changing scale readouts,
    // rings or handles. They join the same frame as the presented camera.
    present() {
      if (displayed === snapshot) return;
      displayed = snapshot;
      for (const listener of overlays) listener();
    },
    getDisplayed: () => displayed,
    subscribeDisplay: (listener: () => void) => {
      overlays.add(listener);
      return () => {
        overlays.delete(listener);
      };
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setView: (value: LayoutView | ((previous: LayoutView) => LayoutView)) => {
      const next = typeof value === 'function' ? value(snapshot) : value;
      if (snapshot.x === next.x && snapshot.y === next.y && snapshot.width === next.width) return;
      snapshot = { x: next.x, y: next.y, width: next.width };
      for (const listener of listeners) listener();
    },
  };
}
type LayoutCamera = ReturnType<typeof createLayoutCamera>;

export function LayoutCameraRender({
  camera,
  children,
}: {
  camera: LayoutCamera;
  children: (view: LayoutView) => ReactNode;
}) {
  const view = useSyncExternalStore(
    camera.subscribeDisplay,
    camera.getDisplayed,
    camera.getDisplayed,
  );
  return children(view);
}

const inactiveCameraSubscription = () => () => {};

/** Translation does not change screen-space widths, radii or scale readouts.
 * Empty overlays keep their mounted state without subscribing to the camera. */
export function LayoutCameraScaleRender({
  camera,
  active = true,
  children,
}: {
  camera: LayoutCamera;
  active?: boolean;
  children: (view: Pick<LayoutView, 'width'>) => ReactNode;
}) {
  const snapshot = useCallback(() => camera.getDisplayed().width, [camera]);
  const width = useSyncExternalStore(
    active ? camera.subscribeDisplay : inactiveCameraSubscription,
    snapshot,
    snapshot,
  );
  return children({ width });
}

/** A gesture changes a few SVG paths, not the bounds of the board drawing.
 * The outer viewport maps CSS pixels to the world, the inner one reverses
 * that mapping so non-scaling strokes retain their on-screen widths. */
export function LayoutMotionViewport({
  camera,
  size,
  children,
}: {
  camera: LayoutCamera;
  size: { width: number; height: number };
  children: ReactNode;
}) {
  return (
    <LayoutCameraRender camera={camera}>
      {({ x, y, width }) => (
        <foreignObject
          data-layout-motion-viewport
          transform={`translate(${x} ${y}) scale(${width / size.width})`}
          width={size.width}
          height={size.height}
          overflow="visible"
          pointerEvents="none"
        >
          <svg
            width={size.width}
            height={size.height}
            viewBox={`${x} ${y} ${width} ${width / (size.width / size.height)}`}
            preserveAspectRatio="xMinYMin meet"
            style={{ display: 'block', overflow: 'visible', contain: 'layout style' }}
          >
            {children}
          </svg>
        </foreignObject>
      )}
    </LayoutCameraRender>
  );
}

function cameraTrackTargets(svg: SVGSVGElement) {
  return Array.from(svg.querySelectorAll<SVGLineElement>('[data-layout-track-target]'), (node) => ({
    node,
    width: Number(node.dataset.layoutTrackTarget),
  }));
}

function applyTrackCameraTargets(
  tracks: Iterable<LayoutTrackTarget>,
  scale: number,
  fixedTargets: boolean,
) {
  for (const { node, width } of tracks) {
    if (fixedTargets) {
      attribute(node, 'vector-effect', 'non-scaling-stroke');
      attribute(node, 'stroke-width', 7);
      attribute(node, 'data-layout-fixed-track', 'true');
    } else {
      if (node.getAttribute('data-layout-fixed-track') === 'true') {
        node.removeAttribute('vector-effect');
        node.removeAttribute('data-layout-fixed-track');
      }
      attribute(node, 'stroke-width', String(Math.max(width, scale * 7)));
    }
  }
}

function cameraTargets(svg: SVGSVGElement, hits = true, trackTargets?: LayoutCameraTrackTargets) {
  return {
    fixed: false,
    tracksFixed: false,
    grid: createLayoutGridApplicator(svg),
    frames: Array.from(
      svg.querySelectorAll(
        '[data-layout-background], [data-layout-grid], [data-layout-interaction-surface]',
      ),
    ),
    tracks: hits ? (trackTargets?.bind() ?? cameraTrackTargets(svg)) : [],
    vias: hits
      ? Array.from(svg.querySelectorAll<SVGCircleElement>('[data-layout-via-target]'), (node) => ({
          node,
          radius: Number(node.dataset.layoutViaTarget),
        }))
      : [],
    bodies: hits
      ? Array.from(svg.querySelectorAll<SVGRectElement>('[data-layout-body-bounds]'), (node) => ({
          node,
          bounds: node.dataset.layoutBodyBounds!.split(' ').map(Number),
        }))
      : [],
    graphics: hits
      ? Array.from(svg.querySelectorAll<SVGGElement>('[data-layout-graphic-target]'), (node) => ({
          width: Number(node.dataset.layoutGraphicTarget),
          nodes: Array.from(node.querySelectorAll('[stroke-width]')),
        }))
      : [],
  };
}

function applyCameraFrames(
  frames: Element[],
  view: LayoutView,
  size: { width: number; height: number },
) {
  applyCameraFrameBounds(frames, [
    view.x,
    view.y,
    view.width,
    view.width / (size.width / size.height),
  ]);
}

function applyCameraTargets(
  svg: SVGSVGElement,
  targets: ReturnType<typeof cameraTargets>,
  view: LayoutView,
  size: { width: number; height: number },
  hitTargets: boolean,
  fixedTargets = false,
  setViewport?: (value: string) => LayoutView | void,
  deferHitTargets?: () => boolean,
) {
  const height = view.width / (size.width / size.height);
  const viewport = `${view.x} ${view.y} ${view.width} ${height}`;
  const frameView = setViewport?.(viewport);
  if (!setViewport) attribute(svg, 'viewBox', viewport);
  applyCameraFrames(targets.frames, frameView || view, size);
  targets.grid(view.width / size.width);
  if (!hitTargets || deferHitTargets?.()) return false;
  applyCameraHitTargets(targets, view.width / size.width, fixedTargets);
  return true;
}

function applyCameraHitTargets(
  targets: ReturnType<typeof cameraTargets>,
  scale: number,
  fixedTargets: boolean,
) {
  if (!fixedTargets || !targets.tracksFixed)
    applyTrackCameraTargets(targets.tracks, scale, fixedTargets);
  targets.tracksFixed = fixedTargets;
  for (const { node, radius } of targets.vias)
    attribute(node, 'r', String(Math.max(radius, scale * 4)));
  if (!fixedTargets || !targets.fixed)
    for (const { node, bounds } of targets.bodies) {
      const [minX, minY, maxX, maxY] = bounds;
      // pointerEvents="all" on the original unstroked rect includes its implicit
      // one-world-unit stroke. Keep that half-unit expansion before adding the
      // two-screen-pixel margin with an explicit non-scaling miter stroke.
      const margin = fixedTargets ? 0.5 : scale * 2;
      if (fixedTargets) {
        attribute(node, 'stroke', 'transparent');
        attribute(node, 'stroke-width', 4);
        attribute(node, 'stroke-linejoin', 'miter');
        attribute(node, 'vector-effect', 'non-scaling-stroke');
        attribute(node, 'data-layout-fixed-body', 'true');
      } else if (node.getAttribute('data-layout-fixed-body') === 'true') {
        for (const name of [
          'stroke',
          'stroke-width',
          'stroke-linejoin',
          'vector-effect',
          'data-layout-fixed-body',
        ])
          node.removeAttribute(name);
      }
      attribute(node, 'x', String(minX - margin));
      attribute(node, 'y', String(minY - margin));
      attribute(node, 'width', String(maxX - minX + margin * 2));
      attribute(node, 'height', String(maxY - minY + margin * 2));
    }
  targets.fixed = fixedTargets;
  for (const target of targets.graphics) {
    const width = String(Math.max(target.width, scale * 6));
    for (const graphic of target.nodes) attribute(graphic, 'stroke-width', width);
  }
}

/** Keep the root SVG as the world-coordinate, picking and export boundary. */
export function applyLayoutCamera(
  svg: SVGSVGElement,
  view: LayoutView,
  size: { width: number; height: number },
  hitTargets = true,
) {
  applyCameraTargets(svg, cameraTargets(svg, hitTargets), view, size, hitTargets);
}

/** Bind only after a drawing commit; rebuild when geometry/display inputs
 * change. The closure owns DOM references and parsed target metadata for that
 * exact committed tree, without querying the complete board on every zoom. */
export function createLayoutCameraApplicator(
  svg: SVGSVGElement,
  {
    fixedTargets = false,
    compositor = false,
    frameScheduled = false,
    frameReserve = false,
    trackTargets,
    onPresented,
  }: {
    fixedTargets?: boolean;
    compositor?: boolean;
    frameScheduled?: boolean;
    frameReserve?: boolean;
    trackTargets?: LayoutCameraTrackTargets;
    onPresented?: () => void;
  } = {},
) {
  let presentation: ReturnType<typeof createCompositorViewport> | null = null;
  let presented: { view: LayoutView; size: { width: number; height: number } } | null = null;
  let pending: {
    view: LayoutView;
    size: { width: number; height: number };
    hitTargets: boolean;
    pan: object | null;
  } | null = null;
  let panLease: object | null = null;
  let panUpdate: object | null = null;
  let frame: number | undefined;
  let disposed = false;
  let deferredHits: { view: LayoutView; size: { width: number; height: number } } | null = null;
  let trackCheck: ResizeObserver | null = null;
  const stopTrackCheck = () => {
    trackCheck?.disconnect();
    trackCheck = null;
  };
  const cancelFrame = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
  const retire = () => {
    if (disposed) return;
    cancelFrame();
    stopTrackCheck();
    pending = null;
    panLease = null;
    panUpdate = null;
    disposed = true;
    presentation?.dispose();
    presented = null;
  };
  // Retire the previous owner before reading its viewport or capturing styles.
  // It drops queued work; an ordinary dispose instead consumes its final pose.
  const unregister = registerLayoutCameraFlush(svg, () => flush(), retire);
  const isCurrent = () => !disposed && unregister.isCurrent();
  const targets = cameraTargets(svg, true, trackTargets);
  // Compare the untransformed SVG viewport with the editor's measured viewport.
  // Ancestor CSS transforms use the original dynamic target path. This check
  // belongs to the committed binding, never the per-wheel hot path.
  let viewport: { width: number; height: number } | null = null;
  if (fixedTargets || compositor) {
    const bounds = svg.getBoundingClientRect();
    viewport = { width: bounds.width, height: bounds.height };
    for (let element: Element | null = svg; element; element = element.parentElement) {
      const current = getComputedStyle(element);
      if (
        ['transform', 'translate', 'rotate', 'scale', 'perspective'].some((name) => {
          const value = current.getPropertyValue(name);
          if (element === svg && name === 'transform' && isRestingCameraMatrix(value)) return false;
          return value && value !== 'none';
        }) ||
        !['', 'normal', '1'].includes(current.getPropertyValue('zoom'))
      ) {
        viewport = null;
        break;
      }
    }
  }
  presentation =
    compositor && viewport
      ? createCompositorViewport(svg, viewport, {
          reserveFrames: frameReserve ? targets.frames : null,
          onNative(verifyBeforePaint) {
            if (!deferredHits) return;
            const { view, size } = deferredHits;
            // Idle restoration can use the pre-checked scale immediately.
            // Keep the pose until the restored CSS has also been checked.
            if (!verifyBeforePaint) deferredHits = null;
            applyCameraHitTargets(
              targets,
              view.width / size.width,
              useFixedTargets(size, verifyBeforePaint || presentation!.supportsFixedTargets()),
            );
          },
        })
      : null;
  const useFixedTargets = (size: { width: number; height: number }, untransformed: boolean) =>
    Boolean(
      fixedTargets &&
      viewport &&
      Math.abs(viewport.width - size.width) < 0.000001 &&
      Math.abs(viewport.height - size.height) < 0.000001 &&
      untransformed,
    );
  const draw = (
    view: LayoutView,
    size: { width: number; height: number },
    hitTargets: boolean,
    pan: object | null,
    scheduled = false,
  ) => {
    if (trackCheck) {
      stopTrackCheck();
      hitTargets = true;
    }
    if (!hitTargets && presentation) {
      const value = `${view.x} ${view.y} ${view.width} ${view.width / (size.width / size.height)}`;
      if (presentation.canReplayNative(value, size)) {
        // A drawing commit can replay old frame/grid props without changing
        // the settled camera. Restore only those attributes; no CSS is owned
        // or changed on this path, and picking targets were not requested.
        applyCameraTargets(
          svg,
          targets,
          view,
          size,
          false,
          false,
          frameReserve
            ? (current) =>
                presentation!.retainFrames(current, size, presentation!.supportsFixedTargets())
            : undefined,
        );
        presented = { view: { ...view }, size: { ...size } };
        onPresented?.();
        return;
      }
    }
    const untransformed = !presentation || presentation.supportsFixedTargets();
    // Transparent picking geometry is not painted during compositor motion.
    // Retain only the latest scale, then restore exact targets at the same
    // native boundary used by picking, captures, idle and binding disposal.
    const updateHits = hitTargets || deferredHits !== null;
    const appliedHits = applyCameraTargets(
      svg,
      targets,
      view,
      size,
      updateHits,
      useFixedTargets(size, untransformed),
      presentation
        ? (value) => {
            presentation.apply(
              value,
              size,
              untransformed,
              pan !== null && pan === panLease,
              scheduled,
            );
            return frameReserve ? presentation.retainFrames(value, size, untransformed) : undefined;
          }
        : undefined,
      () => {
        if (!presentation?.isTransient()) return false;
        deferredHits = { view: { ...view }, size: { ...size } };
        return true;
      },
    );
    if (appliedHits) deferredHits = null;
    presented = { view: { ...view }, size: { ...size } };
    onPresented?.();
  };
  const drawNow = (
    view: LayoutView,
    size: { width: number; height: number },
    hitTargets: boolean,
    pan: object | null,
  ) => {
    if (!isCurrent()) return;
    const updateHits = hitTargets || Boolean(pending?.hitTargets);
    cancelFrame();
    pending = null;
    draw(view, size, updateHits, pan);
  };
  const applyNow = (view: LayoutView, size: { width: number; height: number }, hitTargets = true) =>
    drawNow(view, size, hitTargets, null);
  const consume = (scheduled = false) => {
    cancelFrame();
    const next = pending;
    pending = null;
    if (next && isCurrent()) draw(next.view, next.size, next.hitTargets, next.pan, scheduled);
  };
  const apply = (view: LayoutView, size: { width: number; height: number }, hitTargets = true) => {
    if (!isCurrent()) return;
    const pan = panUpdate !== null && panUpdate === panLease ? panUpdate : null;
    const sameSize =
      presented && presented.size.width === size.width && presented.size.height === size.height;
    // First application, viewport changes and explicit drawing replays must
    // match the committed tree before paint. Only navigation is coalesced.
    if (!frameScheduled || !sameSize) {
      drawNow(view, size, hitTargets, sameSize ? pan : null);
      return;
    }
    // A new numerical pose takes precedence even before its animation frame.
    presentation?.cancelIdle();
    pending = {
      view: { ...view },
      size: { ...size },
      hitTargets: hitTargets || Boolean(pending?.hitTargets),
      pan,
    };
    if (frame === undefined) {
      const scheduled = requestAnimationFrame(() => {
        if (!isCurrent() || frame !== scheduled) return;
        frame = undefined;
        consume(true);
      });
      frame = scheduled;
    }
  };
  const flush = () => {
    if (!isCurrent()) return;
    const hadPendingPose = pending !== null;
    consume();
    // A just-consumed pose has written a fresh matrix in this same call. Keep
    // its native check rather than laying it out only to remove that matrix.
    presentation?.flush(!hadPendingPose);
    if (trackCheck && presented && presentation) {
      stopTrackCheck();
      const { view, size } = presented;
      const fixed = useFixedTargets(size, presentation.supportsFixedTargets());
      if (fixed !== targets.fixed) applyCameraHitTargets(targets, view.width / size.width, fixed);
    }
  };
  return Object.assign(apply, {
    applyNow,
    beginPan(): LayoutCameraPanLease {
      if (panLease || frameReserve) flush();
      const lease = {};
      if (isCurrent()) {
        panLease = lease;
      }
      return {
        update(run) {
          if (!isCurrent() || panLease !== lease) return;
          // The numerical camera notifies synchronously. Capture this source
          // in the queued pose rather than inspecting held buttons at draw time.
          const previous = panUpdate;
          panUpdate = lease;
          try {
            run();
          } finally {
            panUpdate = previous;
          }
        },
        release() {
          if (!isCurrent() || panLease !== lease) return;
          panLease = null;
          flush();
        },
      };
    },
    refreshTracks({ gesture = false } = {}) {
      if (!isCurrent()) return;
      // Only the new track nodes need fresh padding. Preserve the existing
      // footprint, grid and camera bindings.
      const verifyAtPaint =
        gesture &&
        presented &&
        presentation &&
        !pending &&
        !panLease &&
        !presentation.isTransient() &&
        !deferredHits &&
        typeof ResizeObserver !== 'undefined';
      if (!verifyAtPaint) flush();
      // The editor's live registry already dropped unmounted spans. Standalone
      // SVG owners have no React refs, so capture their current DOM instead.
      if (!trackTargets) targets.tracks = cameraTrackTargets(svg);
      const additions = trackTargets?.takeAdditions() ?? targets.tracks;
      targets.tracksFixed = false;
      if (!presented) return;
      if (verifyAtPaint) {
        // A detour can insert spans on every pointer event. Give them the
        // current hit width immediately, then recheck ancestor transforms
        // after normal layout. Explicit flushes and new poses take priority.
        applyTrackCameraTargets(
          additions,
          presented.view.width / presented.size.width,
          targets.fixed,
        );
        targets.tracksFixed = targets.fixed;
        if (!trackCheck) {
          const check = new ResizeObserver(() => {
            if (trackCheck === check) flush();
          });
          trackCheck = check;
          check.observe(svg);
        }
        return;
      }
      const untransformed = !presentation || presentation.supportsFixedTargets();
      const fixed = useFixedTargets(presented.size, untransformed);
      if (fixed !== targets.fixed) {
        // A foreign transform can switch the established body-padding mode.
        // Reapply captured hit bindings together without collecting the tree.
        applyCameraTargets(svg, targets, presented.view, presented.size, true, fixed);
      } else {
        applyTrackCameraTargets(additions, presented.view.width / presented.size.width, fixed);
        targets.tracksFixed = fixed;
      }
    },
    getPresentedView: () => (isCurrent() && presented ? { ...presented.view } : null),
    flush,
    dispose() {
      if (disposed) return;
      // Retirement already restores exact native bounds. Revalidating the
      // unused frame reserve on a settled board forces layout of the editor
      // being revealed. Unfinished navigation and hit tests still flush.
      if (pending || panLease || trackCheck || deferredHits || presentation?.isTransient()) flush();
      retire();
      unregister();
    },
  });
}
