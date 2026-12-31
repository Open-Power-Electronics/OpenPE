import { useLayoutEffect, type RefObject } from 'react';
import { schematicWireWidth } from '@/lib/schematic/view';
import { pressAt, travel, type HistoryMotion } from './history-playback';
import type { planMotion } from './history-geometry';

const ns = 'http://www.w3.org/2000/svg';
type Plan = ReturnType<typeof planMotion>;

// Use the actual SVG artwork (including pads, drill and caption passes). A
// separate transient path displays each moving wire without rewriting React's
// accepted endpoints. Teardown always restores the untouched, exact drawing.
export function useDrawingMotion(
  root: RefObject<SVGGElement | null>,
  active: boolean,
  motion: HistoryMotion | undefined,
  plan: Plan,
  changes: ReadonlyMap<string, string>,
  onReady?: (ready: boolean) => void,
) {
  useLayoutEffect(() => {
    if (!active) return;
    onReady?.(true);
    if (!motion || !plan || !root.current) return;
    const surface = root.current;
    const { clock, id } = motion;
    const nodes = new Map<string, SVGElement[]>();
    const keys = [
      'compareId',
      'selectionId',
      'footprintCaptions',
      'footprintDrills',
      'viaDrill',
      'layoutTrackMask',
    ] as const;
    for (const node of surface.querySelectorAll<SVGElement>(
      '[data-compare-id],[data-selection-id],[data-footprint-captions],[data-footprint-drills],[data-via-drill],[data-layout-track-mask]',
    )) {
      const key = keys.map((name) => node.dataset[name]).find(Boolean);
      if (!key || !changes.has(key)) continue;
      const group = nodes.get(key) ?? [];
      group.push(node);
      nodes.set(key, group);
    }
    const overlay = document.createElementNS(ns, 'g');
    overlay.setAttribute('pointer-events', 'none');
    overlay.setAttribute('aria-hidden', 'true');
    const draw: ((p: number) => void)[] = [];
    const cleanup: (() => void)[] = [];
    for (const [key, elements] of nodes) {
      const move = plan.moves.get(key);
      const part = elements.find(
        (node) =>
          node.hasAttribute('data-compare-part') || node.classList.contains('layout-difference'),
      );
      if (part instanceof SVGGElement && (move || part.querySelector('[data-previous-value]'))) {
        const box = part.getBBox();
        const margin = part.hasAttribute('data-compare-part') ? 1.5 : 0.55;
        const cue = document.createElementNS(ns, 'rect');
        cue.setAttribute('x', String(box.x - margin));
        cue.setAttribute('y', String(box.y - margin));
        cue.setAttribute('width', String(box.width + margin * 2));
        cue.setAttribute('height', String(box.height + margin * 2));
        cue.setAttribute('rx', '1');
        cue.dataset.motionSelection = key;
        cue.setAttribute('stroke', 'var(--annotation-mark)');
        cue.setAttribute('stroke-width', '1.5');
        cue.setAttribute('vector-effect', 'non-scaling-stroke');
        cue.setAttribute('fill', 'var(--selection-area)');
        cue.setAttribute('aria-hidden', 'true');
        cue.setAttribute('pointer-events', 'none');
        if (part.hasAttribute('data-compare-part')) part.prepend(cue);
        else part.append(cue);
        draw.push((p) => {
          cue.style.opacity = String(
            travel(p, pressAt, pressAt + 0.035) * (1 - travel(p, 0.83, 0.94)),
          );
        });
        cleanup.push(() => cue.remove());
      }
      if (move) {
        draw.push((p) => {
          const remaining = 1 - travel(p);
          const offset = remaining ? move.dx * remaining + 'px ' + move.dy * remaining + 'px' : '';
          for (const node of elements) node.style.translate = offset;
        });
        cleanup.push(() => {
          for (const node of elements) node.style.translate = '';
        });
      } else if (changes.get(key) === 'added' && !plan.routes.has(key)) {
        draw.push((p) => {
          const opacity = p < 0.7 ? String(travel(p, 0.2, 0.7)) : '';
          for (const node of elements) node.style.opacity = opacity;
        });
        cleanup.push(() => {
          for (const node of elements) node.style.opacity = '';
        });
      }
    }

    for (const [key, route] of plan.routes) {
      const elements = nodes.get(key) ?? [];
      const width = (route.next ?? route.old!).width || schematicWireWidth;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('stroke', 'var(--profile-accent)');
      path.setAttribute('stroke-width', String(Math.max(width, 0.55)));
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('fill', 'none');
      path.dataset.motionLead = key;
      overlay.append(path);
      draw.push((progress) => {
        const temporary = progress < 0.9;
        for (const node of elements) node.style.visibility = temporary ? 'hidden' : '';
        const segment = temporary && plan.lineAt(route, progress);
        path.style.display = segment ? '' : 'none';
        if (!segment) return;
        const { a, b } = segment;
        path.setAttribute('d', 'M' + a.x + ' ' + a.y + 'L' + b.x + ' ' + b.y);
      });
      cleanup.push(() => {
        for (const node of elements) node.style.visibility = '';
      });
    }
    for (const value of surface.querySelectorAll<SVGTextElement>('[data-previous-value]')) {
      const previous = value.cloneNode(false) as SVGTextElement;
      previous.textContent = value.dataset.previousValue!;
      previous.removeAttribute('data-previous-value');
      previous.setAttribute('aria-hidden', 'true');
      value.after(previous);
      draw.push((p) => {
        const k = travel(p, 0.32, 0.6);
        previous.style.opacity = String(1 - k);
        value.style.opacity = k === 1 ? '' : String(k);
      });
      cleanup.push(() => {
        value.style.opacity = '';
        previous.remove();
      });
    }
    surface.append(overlay);
    const clearDetail = clock.describe(id, plan.phase);
    const stop = clock.watch(id, (progress) => {
      for (const apply of draw) apply(progress);
    });
    return () => {
      stop();
      clearDetail();
      for (const reset of cleanup) reset();
      overlay.remove();
    };
  }, [active, motion, plan, changes, root, onReady]);
}
