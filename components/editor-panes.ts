import type { EditorView } from './EditorViewSwitch';

export type EditorPane = 'left' | 'right';
export type EditorTarget = EditorPane | 'single';

// Each editor has one retained surface. Moving it only changes its grid column.
export type EditorPanes = {
  left: EditorView;
  right: EditorView | null;
  view: EditorView;
  sidebar: boolean;
  splitSidebars: Partial<Record<EditorView, boolean>>;
};

export function initialEditorPanes(view: EditorView): EditorPanes {
  return { left: view, right: null, view, sidebar: true, splitSidebars: {} };
}

export function selectEditor(
  panes: EditorPanes,
  view: EditorView,
  target?: EditorTarget,
): EditorPanes {
  if (target === 'single') return { ...panes, left: view, right: null, view };
  // Menu, history and cross-probing requests reuse a visible view in place.
  if (!target && (panes.left === view || panes.right === view))
    return panes.view === view ? panes : { ...panes, view };
  const side = target ?? (panes.view === panes.left ? 'left' : 'right');
  if (side === 'right') {
    const left = panes.left === view ? panes.right : panes.left;
    return left ? { ...panes, left, right: view, view } : panes;
  }
  return { ...panes, left: view, right: panes.right === view ? panes.left : panes.right, view };
}

export function sidebarShown(panes: EditorPanes, view = panes.view) {
  return panes.right ? Boolean(panes.splitSidebars[view]) : panes.sidebar;
}

export function setEditorSidebar(
  panes: EditorPanes,
  view: EditorView,
  shown: boolean,
): EditorPanes {
  if (sidebarShown(panes, view) === shown) return panes;
  return panes.right
    ? { ...panes, splitSidebars: { ...panes.splitSidebars, [view]: shown } }
    : { ...panes, sidebar: shown };
}
