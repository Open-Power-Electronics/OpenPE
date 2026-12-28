import { useLayoutEffect, type RefObject } from 'react';
import { literalPanelMatches, panelFindLimit } from '../panel-find';

export type ModelFindTarget = {
  kind: 'footprint' | 'solid';
  id: string;
  label: string;
  details?: readonly string[];
};
const queryEvent = 'openpe:model-find-query';
const locateEvent = 'openpe:model-find-locate';
export const modelFindChangedEvent = 'openpe:model-find-changed';
type ModelFindResult = { matches: ModelFindTarget[]; truncated: boolean };

export function modelPanelMatches(
  targets: readonly ModelFindTarget[],
  query: string,
): ModelFindResult {
  if (!query) return { matches: [], truncated: false };
  // A named solid such as FreeCAD's "Cut" must be reachable even if a
  // component's part number also contains CUT. Keep scene order within each
  // group, and reserve room for full names encountered after the result cap.
  const exact: ModelFindTarget[] = [];
  const partial: ModelFindTarget[] = [];
  let count = 0;
  for (const target of targets) {
    const text = target.details
      ? [target.label, ...target.details].filter(Boolean).join(' · ')
      : target.label;
    const match = literalPanelMatches([text], query, 1).matches[0];
    if (!match) continue;
    count++;
    if (exact.length === panelFindLimit) break;
    if (match.from === 0 && match.to === target.label.length) {
      exact.push({ ...target });
      if (exact.length + partial.length > panelFindLimit) partial.pop();
    } else if (count <= panelFindLimit) partial.push({ ...target });
  }
  return { matches: [...exact, ...partial], truncated: count > panelFindLimit };
}

export function queryModelPanel(root: Element, query: string): ModelFindResult {
  const request = { query, result: { matches: [], truncated: false } as ModelFindResult };
  root.dispatchEvent(new CustomEvent(queryEvent, { detail: request }));
  return request.result;
}

export function locateModelPanel(root: Element, target: ModelFindTarget) {
  root.dispatchEvent(new CustomEvent(locateEvent, { detail: target }));
}

/** One active scene's bounded metadata and existing selection/camera adapters. */
export function useModelPanelFind(
  root: RefObject<HTMLDivElement | null>,
  targets: () => ModelFindTarget[],
  locate: (target: ModelFindTarget) => void,
) {
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const query = (event: Event) => {
      const request = (event as CustomEvent<{ query: string; result: ModelFindResult }>).detail;
      if (!request || typeof request.query !== 'string') return;
      request.result = modelPanelMatches(targets(), request.query);
    };
    const reveal = (event: Event) => {
      const target = (event as CustomEvent<ModelFindTarget>).detail;
      if (!target || typeof target.id !== 'string') return;
      // Re-resolve eligibility against the current scene, never a cached result.
      const current = targets().find((item) => item.kind === target.kind && item.id === target.id);
      if (current) locate(current);
    };
    element.addEventListener(queryEvent, query);
    element.addEventListener(locateEvent, reveal);
    element.dispatchEvent(new Event(modelFindChangedEvent));
    return () => {
      element.removeEventListener(queryEvent, query);
      element.removeEventListener(locateEvent, reveal);
    };
  });
}
