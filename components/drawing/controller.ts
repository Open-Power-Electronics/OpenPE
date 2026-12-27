import type { DrawingBackend, DrawingTarget } from './backend';
import { createLabelAtlas, outsideLabelView, visibleLabels } from './labels';
import {
  coversTransientPan,
  coversTransientZoom,
  drawingCamera,
  drawingViewport,
  instanceFloats,
  triangleFloats,
  panViewport,
  planeViewport,
  retainZoomCanvases,
  sameRasterSize,
  zoomCanvasPixels,
  zoomViewport,
  type DrawingData,
  type DrawingMask,
  type DrawingViewport,
  type Ink,
  type Palette,
  type PlanePaint,
} from './geometry';
import type { Point } from '@/lib/circuit';

type Plane = {
  paint: PlanePaint;
  mask?: DrawingMask;
  zoomOnly: boolean;
  dirty: boolean;
  origin?: Point;
  grid?: DrawingData['grid'];
  bounds?: DrawingData['bounds'];
  bodies: number;
  labelBands: DrawingData['labelBands'];
  labelBounds?: DrawingData['labelBounds'];
  clipped?: Set<Element>;
  labels: number;
  lettering: number;
  paintedBands: number[];
  surface?: Surface;
  viewport?: DrawingViewport;
};

// Only palette entries go through the CSS colour parser, never drawing pixels.
// This also handles theme overrides, color-mix(), HSL and wide-gamut inputs.
function drawingPalette(root: SVGSVGElement): Palette {
  const values = new Map<string, Ink>();
  // Snapshot theme variables before any plane changes the SVG subtree.
  // A live style read between uploads can force a full layout on every layer.
  const styles = getComputedStyle(root);
  const variables = new Map<string, string>();
  for (const name of Array.from(styles))
    if (name.startsWith('--')) variables.set(name, styles.getPropertyValue(name).trim());
  const swatch = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  if (!swatch) throw new Error('Drawing colours are unavailable.');
  return (css) => {
    const cached = values.get(css);
    if (cached) return cached;
    const value = css.replace(/var\((--[\w-]+)\)/g, (_, key) => variables.get(key) ?? '');
    if (!value || !CSS.supports('color', value)) throw new Error('Unresolved drawing colour.');
    swatch.clearRect(0, 0, 1, 1);
    swatch.fillStyle = value;
    swatch.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data;
    const ink: Ink = [r / 255, g / 255, b / 255, a / 255];
    values.set(css, ink);
    return ink;
  };
}

// SVG label groups own no pointer targets. Cull only native text during a
// zoom, using the full raster cover so a reused frame can pan in either
// direction. Both lines of one pad share a single conservative envelope.
function clearLabelClip(plane: Plane) {
  if (!plane.clipped) return;
  for (const label of plane.clipped) label.removeAttribute('data-vector-outside');
  plane.clipped = undefined;
}

function clipNativeLabels(
  node: SVGForeignObjectElement,
  plane: Plane,
  view: DrawingViewport['view'],
) {
  const parent = node.parentElement;
  if (!parent || !plane.labelBounds) return;
  const clipped = (plane.clipped ??= new Set<Element>());
  for (const label of parent.querySelectorAll('[data-vector-label]')) {
    const id = label.parentElement?.getAttribute('data-pad-id');
    const box = id && plane.labelBounds.get(id);
    if (box && outsideLabelView(box, view)) {
      if (!clipped.has(label)) {
        label.setAttribute('data-vector-outside', '');
        clipped.add(label);
      }
    } else if (clipped.delete(label)) label.removeAttribute('data-vector-outside');
  }
}

// A single space-separated attribute makes every text on the layer a style
// invalidation candidate, even when only one pad crosses a density boundary.
function showLabelBands(node: SVGForeignObjectElement, plane: Plane, active: number[]) {
  const parent = node.parentElement;
  if (!parent) return;
  for (const index of plane.paintedBands)
    if (!active.includes(index)) parent.removeAttribute('data-vector-band-' + index);
  for (const index of active)
    if (!plane.paintedBands.includes(index)) parent.setAttribute('data-vector-band-' + index, '');
  plane.paintedBands = active;
}

// The first inward step already has to paint every zoom-only pass. Retain
// covered high-density ink for up to two steps instead of resizing the
// entire board at once. Exclude grid, changed geometry and label crossings.
function enteringZoom(
  planes: Iterable<Plane>,
  viewport: DrawingViewport,
  visible: DrawingViewport['view'],
  count: number,
  pixel: number,
  secondStep: boolean,
) {
  const candidates: HTMLCanvasElement[] = [];
  let transitioning = false;
  for (const plane of planes) {
    const previous = plane.viewport;
    if (
      plane.grid ||
      plane.zoomOnly ||
      !previous ||
      !plane.surface ||
      sameRasterSize(previous, viewport)
    )
      continue;
    transitioning = true;
    if (plane.labels && visibleLabels(plane.labelBands, pixel).count !== plane.lettering) continue;
    if (coversTransientZoom(previous, viewport, visible, true))
      candidates.push(plane.surface.canvas);
  }
  if (transitioning) return retainZoomCanvases(candidates, viewport.pixels, count, secondStep);
}

type Surface = {
  canvas: HTMLCanvasElement;
  layer: HTMLDivElement;
  target: DrawingTarget;
  anchor?: DrawingViewport;
};

function mountSurface(node: SVGForeignObjectElement, backend: DrawingBackend): Surface {
  const canvas = document.createElement('canvas');
  canvas.style.cssText =
    'display:block;width:100%;height:100%;transform-origin:0 0;pointer-events:none';
  canvas.width = canvas.height = 1;
  const target = backend.target(canvas);
  // A canvas resize changes its intrinsic dimensions. Stop that layout at
  // an HTML boundary inside this pass instead of invalidating the board.
  const layer = document.createElement('div');
  layer.style.cssText = 'width:100%;height:100%;contain:size layout style;pointer-events:none';
  layer.appendChild(canvas);
  node.appendChild(layer);
  return { canvas, layer, target };
}

function resetSurfacePose(surface: Surface) {
  const { style } = surface.canvas;
  if (!style.transform) return;
  style.removeProperty('transform');
  style.width = style.height = '100%';
}

function positionSurface(
  node: SVGForeignObjectElement,
  surface: Surface,
  frame: DrawingViewport,
  moving: boolean,
) {
  const { view, scaleX, scaleY, css } = frame;
  const { anchor, canvas } = surface;
  if (moving && anchor) {
    // Keep the SVG viewport stationary. Map each crop directly from board
    // coordinates into the last native canvas, never from a previous delta.
    // Match the native CSS dimensions before applying the relative scale.
    // Stretching the previous CSS box would carry its rounded edges forward.
    canvas.style.width = css.width + 'px';
    canvas.style.height = css.height + 'px';
    const dx = (view.x - anchor.view.x) / anchor.scaleX;
    const dy = (view.y - anchor.view.y) / anchor.scaleY;
    const sx = scaleX / anchor.scaleX;
    const sy = scaleY / anchor.scaleY;
    canvas.style.transform = `matrix(${sx},0,0,${sy},${dx},${dy})`;
    return;
  }
  resetSurfacePose(surface);
  surface.anchor = frame;
  const transform = `translate(${view.x} ${view.y}) scale(${scaleX} ${scaleY})`;
  if (node.getAttribute('width') !== String(css.width))
    node.setAttribute('width', String(css.width));
  if (node.getAttribute('height') !== String(css.height))
    node.setAttribute('height', String(css.height));
  if (node.getAttribute('transform') !== transform) node.setAttribute('transform', transform);
}

// Resizing a foreignObject can relayout the entire SVG. Keep a stable
// mount for zoom passes and only hide the bitmap inside the HTML boundary.
// An ordinary offscreen crop still releases its placement.
function park(node: SVGForeignObjectElement, surface: Surface, anchor?: DrawingViewport) {
  const { canvas } = surface;
  if (anchor) {
    if (surface.anchor !== anchor || canvas.style.transform)
      positionSurface(node, surface, anchor, false);
  } else {
    resetSurfacePose(surface);
    surface.anchor = undefined;
    if (node.getAttribute('width') !== '0') node.setAttribute('width', '0');
  }
  if (canvas.style.display !== 'none') canvas.style.display = 'none';
  if (canvas.width !== 1) canvas.width = 1;
  if (canvas.height !== 1) canvas.height = 1;
}

type Underlay = { target: DrawingTarget; origin: Point; bodies: number };

// Only a complete, explicitly grouped fill / outline / track sequence may share
// one canvas. DOM order is authoritative even when React remounts a single pass.
function zoomStacks(svg: SVGSVGElement, planes: Map<SVGForeignObjectElement, Plane>) {
  const stacks = new Map<Plane, Underlay[] | null>();
  for (const group of svg.querySelectorAll('[data-vector-zoom-stack]')) {
    if (group.childElementCount !== 3) continue;
    const members = [];
    for (const child of group.children) {
      const node = child.firstElementChild;
      if (!(node instanceof SVGForeignObjectElement)) break;
      const plane = planes.get(node);
      if (
        !plane?.surface ||
        !plane.origin ||
        !plane.bodies ||
        plane.grid ||
        plane.labels ||
        plane.mask ||
        plane.zoomOnly !== (members.length === 1)
      )
        break;
      members.push({ node, plane, surface: plane.surface, origin: plane.origin });
    }
    if (members.length !== 3) continue;
    const owner = members[2].plane;
    owner.viewport = undefined;
    const underlays: Underlay[] = [];
    for (const { node, plane, surface, origin } of members.slice(0, 2)) {
      park(node, surface, surface.anchor);
      plane.viewport = undefined;
      node.parentElement?.setAttribute('data-vector-painted', 'webgpu');
      stacks.set(plane, null);
      underlays.push({ target: surface.target, origin, bodies: plane.bodies });
    }
    stacks.set(owner, underlays);
  }
  return stacks;
}

function release(node: SVGForeignObjectElement, plane: Plane) {
  clearLabelClip(plane);
  plane.labelBounds = undefined;
  node.parentElement?.removeAttribute('data-vector-painted');
  node.parentElement?.removeAttribute('data-vector-lettering');
  showLabelBands(node, plane, []);
  node.removeAttribute('data-instances');
  node.removeAttribute('data-track-mask');
  if (plane.surface) {
    resetSurfacePose(plane.surface);
    plane.surface.layer.remove();
    plane.surface.target.dispose();
    plane.surface = undefined;
  }
  plane.viewport = undefined;
  plane.dirty = true;
}

/** The numerical camera and the committed scene are the only inputs. SVG layers
 * own pointer geometry, text, and export. A plane is switched over only after a
 * successful submission, and is never a document or connectivity authority. */
export function createDrawingController() {
  const planes = new Map<SVGForeignObjectElement, Plane>();
  let invalidate: (() => void) | undefined;

  function mount(svg: SVGSVGElement) {
    let backend: DrawingBackend | undefined;
    let pending = false;
    let disposed = false;
    let generation = 0;
    let width = 0,
      height = 0;
    let palette: Palette | undefined;
    let atlas = createLabelAtlas(svg);
    let viewport: DrawingViewport | undefined;
    let inwardFrames = 0;
    let stacks: ReturnType<typeof zoomStacks> | undefined;

    function resetStacks() {
      if (!stacks) return;
      // The owner now contains borrowed ink. Redraw it even when its own
      // data and the final native camera have not changed.
      for (const plane of stacks.keys()) plane.viewport = undefined;
      stacks = undefined;
    }

    function clear() {
      resetStacks();
      svg.removeAttribute('data-drawing-backend');
      for (const [node, plane] of planes) release(node, plane);
      backend?.dispose();
      backend = undefined;
      viewport = undefined;
      inwardFrames = 0;
      atlas = createLabelAtlas(svg);
    }

    // A failed pass exposes the retained SVG immediately. A device loss
    // gets one fresh device per mount, with the current camera and paint.
    async function start(retry: boolean) {
      if (disposed) return;
      const request = ++generation;
      const fail = (deviceLost: boolean) => {
        if (disposed || generation !== request) return;
        generation++;
        clear();
        if (deviceLost && retry) void start(false);
      };
      try {
        const { openWebGPU } = await import('./backend');
        if (disposed || generation !== request) return;
        const next = await openWebGPU(fail);
        if (disposed || generation !== request) return next.dispose();
        backend = next;
        schedule();
      } catch {
        fail(false);
      }
    }

    function prepare(node: SVGForeignObjectElement, plane: Plane, backend: DrawingBackend) {
      resetStacks();
      let drawing;
      try {
        const batch = new backend.Batch(
          (palette ??= drawingPalette(svg)),
          plane.zoomOnly ? atlas.caption : atlas.lookup,
          plane.surface?.target.previous,
        );
        plane.paint(batch);
        drawing = batch.finish();
      } catch {
        // Unsupported or excessive display geometry retains its exact
        // vector paint. It may be retried on the next scene change.
      }
      if (!drawing?.instances.length) {
        release(node, plane);
        plane.dirty = false;
        return;
      }
      plane.surface ??= mountSurface(node, backend);
      const changed = plane.surface.target.upload(drawing);
      if (
        changed ||
        plane.origin?.x !== drawing.origin.x ||
        plane.origin.y !== drawing.origin.y ||
        plane.grid?.layout !== drawing.grid?.layout
      )
        plane.viewport = undefined;
      const stride = drawing.fill ? triangleFloats : instanceFloats;
      plane.bodies = drawing.instances.length / stride - drawing.labels;
      if (plane.clipped) {
        clearLabelClip(plane);
        plane.viewport = undefined;
      }
      plane.labels = drawing.labels;
      plane.labelBounds = drawing.labelBounds;
      plane.labelBands = drawing.labelBands;
      const instances = String(plane.bodies);
      if (node.getAttribute('data-instances') !== instances)
        node.setAttribute('data-instances', instances);
      plane.origin = drawing.origin;
      plane.grid = drawing.grid;
      plane.bounds = drawing.bounds;
      plane.dirty = false;
    }

    function present() {
      pending = false;
      if (!backend || disposed || !svg.isConnected || !(width > 0 && height > 0)) return;
      const transient = svg.getAttribute('data-layout-camera-view');
      const camera = transient ?? svg.getAttribute('viewBox');
      if (!camera) return;
      const [x, y, w, h] = camera.trim().split(/[ ,]+/).map(Number);
      if (![x, y, w, h].every(Number.isFinite) || !(w > 0 && h > 0)) return;
      const visible = { x, y, width: w, height: h };
      // A reversal can cross the exact native width mid-burst. Compare
      // the previous scale too, so that single step does not tear down
      // and immediately recreate every zoom pass. SVGAnimatedRect rounds
      // to float32, so use the authored width for fractional-scale pans.
      const previous = viewport;
      const zooming =
        transient !== null &&
        (Number(svg.getAttribute('viewBox')?.trim().split(/[ ,]+/, 3)[2]) !== w ||
          (previous !== undefined && previous.scaleX !== w / width));
      // Park the shared captions, drills and outlines during a package
      // gesture. Their vectors can hide individual originals while the
      // moving viewport presents the replacements, even during zoom.
      const zoomDetails = zooming && !svg.hasAttribute('data-layout-motion-active');
      try {
        // Prepare the ordinary passes first so zoom captions never claim the
        // initial label atlas space needed by pad numbers and net names.
        let count = planes.size;
        let parked = 0;
        for (const [node, plane] of planes)
          if (plane.dirty && !plane.zoomOnly) prepare(node, plane, backend);
        for (const [node, plane] of planes) {
          if (!plane.zoomOnly) continue;
          if (plane.dirty) prepare(node, plane, backend);
          if (!plane.surface) count--;
          else if (!zoomDetails) parked++;
        }
        viewport = drawingViewport(
          visible,
          { width, height },
          window.devicePixelRatio || 1,
          backend.maxSize,
          count,
          viewport,
          parked,
        );
        const panning =
          transient !== null &&
          !zooming &&
          previous?.scaleX === viewport.scaleX &&
          previous.scaleY === viewport.scaleY;
        const motion = zooming
          ? zoomViewport(previous, viewport)
          : panning
            ? panViewport(viewport, visible)
            : viewport;
        if (!zooming) inwardFrames = 0;
        else if (previous !== viewport)
          inwardFrames =
            previous && viewport.scaleX < previous.scaleX && sameRasterSize(previous, viewport)
              ? inwardFrames + 1
              : 0;
        // With no margin, split the layers into thirds from the first two
        // steps. Padded views can usually start with just the grid, then
        // spread refreshes on steps two and four. Coverage always wins.
        const noMargin =
          zooming &&
          viewport.view.width === visible.width &&
          viewport.view.height === visible.height;
        if (noMargin && zoomDetails) stacks ??= zoomStacks(svg, planes);
        else resetStacks();
        const spread =
          previous !== viewport &&
          (noMargin
            ? inwardFrames === 1 || inwardFrames === 2
            : inwardFrames === 2 || inwardFrames === 4);
        const pixel = Math.min(
          viewport.view.width / viewport.pixels.width,
          viewport.view.height / viewport.pixels.height,
        );
        // A budget-limited zoom would otherwise ask Chromium to rasterize
        // small bands through many SVG layers. Allow up to 2x during motion.
        const padPixel = noMargin ? pixel * 2 : pixel;
        const transition =
          noMargin && previous && viewport.scaleX < previous.scaleX && inwardFrames <= 2
            ? enteringZoom(
                planes.values(),
                viewport,
                visible,
                count,
                padPixel,
                sameRasterSize(previous, viewport),
              )
            : undefined;
        let layer = 0;
        let painted = false;
        for (const [node, plane] of planes) {
          const { surface } = plane;
          if (!surface || !plane.origin) continue;
          const { canvas, target } = surface;
          // All captions on one layer switch together. Bound temporary
          // magnification to three times the source em, then use SVG.
          if (
            plane.zoomOnly &&
            (!zoomDetails || (plane.labels && pixel * 3 < plane.labelBands[0].scale))
          ) {
            park(node, surface, transient === null ? viewport : (surface.anchor ?? viewport));
            plane.viewport = undefined;
            plane.lettering = 0;
            node.parentElement?.removeAttribute('data-vector-painted');
            node.parentElement?.removeAttribute('data-vector-lettering');
            continue;
          }
          painted = true;
          const index = plane.grid ? -1 : layer++;
          const underlays = stacks?.get(plane);
          if (underlays === null || transition?.has(canvas)) continue;
          const refresh =
            spread &&
            !transition &&
            index >= 0 &&
            (noMargin
              ? index % 3 === inwardFrames - 1
              : inwardFrames === 2
                ? index % 4 < 2
                : index % 3 === 2);
          if (!zooming) clearLabelClip(plane);
          if (
            plane.viewport === viewport &&
            (transient !== null || !canvas.style.transform) &&
            (!plane.labels ||
              zooming ||
              plane.lettering === visibleLabels(plane.labelBands, pixel).count)
          ) {
            // A pan can finish exactly at the last transient pose. Retaining
            // extra pixels there would change the crop's rounded CSS scale.
            if (transient !== null || !plane.bounds) continue;
            const tight = planeViewport(viewport, plane.bounds);
            if (!tight) {
              if (surface.anchor) park(node, surface);
              continue;
            }
            if (tight.pixels.width === canvas.width && tight.pixels.height === canvas.height)
              continue;
          }
          // Cross the glyph density boundary on the exact step. Waiting for
          // the backing surface to expire can switch an entire label band
          // on the same frame as a native camera rebase.
          const { count: lettering, active } = plane.zoomOnly
            ? { count: plane.labels, active: [] }
            : plane.labels
              ? visibleLabels(plane.labelBands, padPixel)
              : { count: 0, active: [] };
          if (
            (zooming || panning) &&
            !plane.grid &&
            !refresh &&
            lettering === plane.lettering &&
            plane.viewport &&
            (zooming
              ? coversTransientZoom(plane.viewport, viewport, visible)
              : coversTransientPan(plane.viewport, viewport, visible, plane.bounds) ||
                (motion !== viewport &&
                  coversTransientPan(plane.viewport, motion, visible, plane.bounds)))
          )
            continue;
          const raster = plane.grid ? viewport : motion;
          const frame = planeViewport(
            raster,
            underlays ? undefined : plane.bounds,
            zooming || panning ? canvas : undefined,
          );
          if (frame) {
            const { view, css } = frame;
            // Keep grid and text sampling exact. Only a full-view geometry
            // pass can stretch its old attachment without moving crop edges.
            const pixels =
              noMargin && plane.bounds && frame === raster && !plane.grid && !plane.labels
                ? zoomCanvasPixels(frame.pixels, canvas)
                : frame.pixels;
            if (canvas.width !== pixels.width) canvas.width = pixels.width;
            if (canvas.height !== pixels.height) canvas.height = pixels.height;
            positionSurface(node, surface, frame, transient !== null);
            if (canvas.style.display === 'none') canvas.style.display = 'block';
            if (lettering) atlas.upload(backend.uploadLabels);
            target.draw(
              drawingCamera(view, plane.origin, pixels.width, pixels.height, css.width, plane.grid),
              plane.bodies + lettering,
              plane.mask?.(plane.origin),
              underlays?.map(({ target, origin, bodies }) =>
                target.layer(
                  drawingCamera(view, origin, pixels.width, pixels.height, css.width),
                  bodies,
                ),
              ),
            );
          } else {
            park(node, surface, zooming ? surface.anchor : undefined);
          }
          if (zooming && lettering < plane.labels) clipNativeLabels(node, plane, raster.view);
          plane.lettering = lettering;
          plane.viewport = raster;
          if (plane.mask) {
            if (!node.hasAttribute('data-track-mask')) node.setAttribute('data-track-mask', '');
          } else node.removeAttribute('data-track-mask');
          if (active.length || plane.paintedBands.length) showLabelBands(node, plane, active);
          if (lettering) {
            if (node.parentElement?.getAttribute('data-vector-lettering') !== String(lettering))
              node.parentElement?.setAttribute('data-vector-lettering', String(lettering));
          } else node.parentElement?.removeAttribute('data-vector-lettering');
          if (node.parentElement?.getAttribute('data-vector-painted') !== 'webgpu')
            node.parentElement?.setAttribute('data-vector-painted', 'webgpu');
        }
        backend.submit();
        if (painted) {
          if (svg.getAttribute('data-drawing-backend') !== 'webgpu')
            svg.setAttribute('data-drawing-backend', 'webgpu');
        } else svg.removeAttribute('data-drawing-backend');
      } catch {
        generation++;
        clear();
      }
    }

    function schedule() {
      if (disposed || pending || !backend) return;
      pending = true;
      queueMicrotask(present);
    }

    invalidate = () => {
      resetStacks();
      schedule();
    };
    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      schedule();
    });
    resize.observe(svg);
    const camera = new MutationObserver(schedule);
    camera.observe(svg, {
      attributes: true,
      attributeFilter: ['viewBox', 'data-layout-camera-view', 'data-layout-motion-active'],
    });
    const theme = new MutationObserver(() => {
      palette = undefined;
      for (const plane of planes.values()) plane.dirty = true;
      schedule();
    });
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style'],
    });
    // The camera temporarily owns host overflow. It never invalidates colours.
    const paletteRoot = svg.closest('[data-schematic-theme], [data-pcb-theme]');
    if (paletteRoot)
      theme.observe(paletteRoot, {
        attributes: true,
        attributeFilter: ['data-pcb-theme', 'data-schematic-theme'],
      });
    window.addEventListener('resize', schedule);
    const refreshFonts = () => {
      atlas = createLabelAtlas(svg);
      for (const plane of planes.values()) {
        if (!plane.labelBands.length) continue;
        plane.dirty = true;
        plane.viewport = undefined;
      }
      schedule();
    };
    document.fonts.addEventListener('loadingdone', refreshFonts);
    void start(true);
    return () => {
      disposed = true;
      invalidate = undefined;
      resize.disconnect();
      camera.disconnect();
      theme.disconnect();
      window.removeEventListener('resize', schedule);
      document.fonts.removeEventListener('loadingdone', refreshFonts);
      clear();
    };
  }
  return {
    mount,
    update(node: SVGForeignObjectElement, paint: PlanePaint, mask?: DrawingMask, zoomOnly = false) {
      const current = planes.get(node);
      if (current?.paint === paint && current.mask === mask && current.zoomOnly === zoomOnly)
        return;
      if (current) {
        if (current.mask !== mask || current.zoomOnly !== zoomOnly) current.viewport = undefined;
        if (current.paint !== paint || current.zoomOnly !== zoomOnly) current.dirty = true;
        current.zoomOnly = zoomOnly;
        current.paint = paint;
        current.mask = mask;
      } else
        planes.set(node, {
          paint,
          mask,
          zoomOnly,
          dirty: true,
          bodies: 0,
          labels: 0,
          lettering: 0,
          paintedBands: [],
          labelBands: [],
        });
      invalidate?.();
    },
    remove(node: SVGForeignObjectElement) {
      const plane = planes.get(node);
      if (plane) release(node, plane);
      planes.delete(node);
      invalidate?.();
    },
  };
}
