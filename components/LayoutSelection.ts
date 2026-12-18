'use client';

import { useCallback, useSyncExternalStore } from 'react';

const none: ReadonlySet<string> = new Set();
const normal = { selected: false, vector: false };
const marked = { selected: true, vector: false };
const vector = { selected: false, vector: true };
const markedVector = { selected: true, vector: true };

/** Selection is presentation-only. Parent commits publish after render; each
 * drawing record subscribes only to its own IDs, preserving the rest of the SVG. */
export function createLayoutSelection() {
  let selected = none;
  let vectors = none;
  const listeners = new Map<string, Set<() => void>>();
  const stationary = new Map<string, Set<SVGElement>>();
  let hidden = none;
  return {
    // Index committed records, including passes remounted by layer changes.
    // The preview reuses the same JSX but never owns stationary ink.
    attach(node: SVGElement | null) {
      if (!node || node.closest('[data-footprint-motion]')) return;
      const { selectionId, footprintDrills, footprintCaptions, footprintBody, layoutTrackMask } =
        node.dataset;
      const id =
        selectionId ?? footprintDrills ?? footprintCaptions ?? footprintBody ?? layoutTrackMask;
      if (!id) return;
      let entries = stationary.get(id);
      if (!entries) stationary.set(id, (entries = new Set()));
      entries.add(node);
      if (hidden.has(id)) node.setAttribute('data-footprint-motion-hidden', '');
      return () => {
        entries.delete(node);
        if (!entries.size) stationary.delete(id);
        node.removeAttribute('data-footprint-motion-hidden');
      };
    },
    hide(footprints: ReadonlySet<string>, leads: ReadonlySet<string>) {
      hidden = new Set([...footprints, ...leads]);
      for (const id of hidden)
        for (const node of stationary.get(id) ?? [])
          node.setAttribute('data-footprint-motion-hidden', '');
      return () => {
        for (const id of hidden)
          for (const node of stationary.get(id) ?? [])
            node.removeAttribute('data-footprint-motion-hidden');
        hidden = none;
      };
    },
    has: (id: string) => selected.has(id),
    ink: (id: string) =>
      vectors.has(id)
        ? selected.has(id)
          ? markedVector
          : vector
        : selected.has(id)
          ? marked
          : normal,
    subscribe: (id: string, listener: () => void) => {
      let entries = listeners.get(id);
      if (!entries) listeners.set(id, (entries = new Set()));
      entries.add(listener);
      return () => {
        entries.delete(listener);
        if (!entries.size && listeners.get(id) === entries) listeners.delete(id);
      };
    },
    update: (ids: ReadonlySet<string>, separate = none) => {
      const next = new Set(ids);
      const changed = [...selected].filter((id) => !next.has(id));
      for (const id of next) if (!selected.has(id)) changed.push(id);
      if (vectors !== separate) {
        for (const id of vectors) if (!separate.has(id)) changed.push(id);
        for (const id of separate) if (!vectors.has(id)) changed.push(id);
        vectors = separate;
      }
      selected = next;
      const notify = new Set<() => void>();
      for (const id of changed)
        for (const listener of listeners.get(id) ?? []) notify.add(listener);
      for (const listener of notify) listener();
    },
  };
}

export type LayoutSelection = ReturnType<typeof createLayoutSelection>;

export function useLayoutInk(selection: LayoutSelection, id: string) {
  const snapshot = useCallback(() => selection.ink(id), [selection, id]);
  const subscribe = useCallback(
    (listener: () => void) => selection.subscribe(id, listener),
    [selection, id],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useLayoutSelection(selection: LayoutSelection, id: string, ownerId?: string) {
  const snapshot = useCallback(
    () => selection.has(id) || Boolean(ownerId && selection.has(ownerId)),
    [selection, id, ownerId],
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribe = selection.subscribe(id, listener);
      const unsubscribeOwner =
        ownerId && ownerId !== id ? selection.subscribe(ownerId, listener) : undefined;
      return () => {
        unsubscribe();
        unsubscribeOwner?.();
      };
    },
    [selection, id, ownerId],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
