const selector = 'dialog[open], [role="listbox"], [role="menu"], [data-project-opening]';
const registryKey = Symbol.for('openpe.overlay-query.v1');
type OverlayState = { dirty: boolean; open: boolean; observer: MutationObserver };
type Registry = WeakMap<Document, OverlayState>;

function registry(): Registry {
  // Development refresh can replace this module while the document survives.
  // Retain one observer per document across those replacements.
  const shared = globalThis as typeof globalThis & { [key: symbol]: unknown };
  let value = shared[registryKey] as Registry | undefined;
  if (!value) shared[registryKey] = value = new WeakMap();
  return value;
}

// All selectors depend only on the matching element. With no existing overlay,
// removals and changed drawing text cannot create a match. Inspect only the
// changed element or an inserted subtree before invalidating the open check.
function invalidate(state: OverlayState, records: MutationRecord[]) {
  if (state.dirty || !records.length) return;
  if (state.open) {
    state.dirty = true;
    return;
  }
  for (const record of records) {
    if (record.type === 'attributes') {
      if ((record.target as Element).matches(selector)) {
        state.dirty = true;
        return;
      }
      continue;
    }
    for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      if (element.matches(selector) || (element.childElementCount && element.querySelector(selector))) {
        state.dirty = true;
        return;
      }
    }
  }
}

/** Recheck the whole document for opening and closing, including coexistence,
 * moves between documents and changes in the current synchronous turn. */
export function hasOpenOverlay(root: Document = document): boolean {
  const states = registry();
  let state = states.get(root);
  if (!state) {
    const next = { dirty: true, open: false } as OverlayState;
    next.observer = new MutationObserver((records) => invalidate(next, records));
    next.observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['role', 'open', 'data-project-opening'],
    });
    states.set(root, (state = next));
  }
  invalidate(state, state.observer.takeRecords());
  if (state.dirty) {
    state.open = Boolean(root.querySelector(selector));
    state.dirty = false;
  }
  return state.open;
}
