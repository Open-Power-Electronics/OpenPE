'use client';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  Pencil,
  Folder,
  FolderOpen,
  FolderOutput,
  FolderSearch,
  FolderX,
  MessageSquarePlus,
  MessagesSquare,
  Pin,
  PinOff,
  Save,
  SaveAll,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { SessionAction } from '@/lib/agent/chat-sessions';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import { pinConversationList, useAgentSettings } from '../agent/AgentSettings';
import ConversationList, { visibleSessions } from '../agent/ConversationList';
import NavigationButton from '../NavigationButton';
import DockNamePopup, { type DockNameTarget } from '../DockNamePopup';
import ContextMenuGroups from '../ContextMenuGroups';
import {
  emptyWorkspaceProjects,
  useWorkspaceProjects,
  WorkspacePresentationContext,
} from '../WorkspacePresentation';

// Each mounted editor has its own rail. Transfer only the visible poses,
// never a detached editor or its DOM, across switches in the same workspace.
const visibleFolder = new WeakMap<object, { id: string; poses: Map<string, string> }>();

function useFolderMotion(active: boolean, activeId?: string) {
  const rail = useRef<HTMLDivElement>(null);
  const workspace = useContext(WorkspacePresentationContext) ?? rail;
  useLayoutEffect(() => {
    if (!active) return;
    if (!activeId) {
      visibleFolder.delete(workspace);
      return;
    }
    const previous = visibleFolder.get(workspace);
    const poses = new Map<string, string>();
    visibleFolder.set(workspace, { id: activeId, poses });
    if (!rail.current || !previous || previous.id === activeId) return;
    const motion = document.documentElement.dataset.motion;
    if (
      motion === 'reduced' ||
      (motion !== 'full' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    )
      return;

    const moving = new Map<string, SVGPathElement>();
    for (const group of rail.current.querySelectorAll<HTMLElement>('[data-project-id]')) {
      const id = group.dataset.projectId;
      if (!id || (id !== previous.id && id !== activeId && !previous.poses.has(id))) continue;
      const path = group.querySelector<SVGPathElement>('.project-folder path');
      if (!path) continue;
      const start = id === previous.id ? 'var(--folder-open)' : 'var(--folder-closed)';
      path.style.setProperty('--folder-from', previous.poses.get(id) ?? start);
      path.style.animationName = 'project-folder-switch';
      moving.set(id, path);
    }
    return () => {
      // When interrupted, reverse from the current frame instead of snapping.
      for (const [id, path] of moving) {
        if (path.getAnimations().length) poses.set(id, getComputedStyle(path).d);
      }
      for (const path of moving.values()) {
        path.style.removeProperty('--folder-from');
        path.style.removeProperty('animation-name');
      }
    };
  }, [active, activeId, workspace]);
  return rail;
}

// Passing over the rail shows names only. A rest on a folder opens its list, and
// the grace period covers the gap between them.
const listDelay = 400;
const listGrace = 250;
// 44 px rail, 224 px list, 328 px conversation, 8 px divider, 560 px editor and
// its 12 px margin. A collapsed conversation keeps the same threshold, so hiding
// it never brings the list in.
const listRoom = '(min-width: 1176px)';
function subscribeRoom(notify: () => void) {
  const room = window.matchMedia(listRoom);
  room.addEventListener('change', notify);
  return () => room.removeEventListener('change', notify);
}
const hasRoom = () => window.matchMedia(listRoom).matches;

export type ProjectNavigationItem = {
  id: string;
  title: string;
  unsaved: boolean;
  pinned?: true;
  /** Whether a project folder is chosen. Absent until the project has a saved location. */
  folder?: 'available' | 'chosen';
  sessions?: readonly { id: string; title: string; pinned?: true; archived?: true }[];
};

export type ProjectFileAction = 'rename' | 'save' | 'save-as' | 'reveal' | 'close';
export type ProjectFolderAction = 'choose-folder' | 'show-folder' | 'clear-folder';
export type ProjectAction = ProjectFileAction | ProjectFolderAction | 'pin' | 'unpin';
const projectFileActions = [
  { id: 'rename', group: 'organize', label: 'Rename', icon: Pencil },
  { id: 'save', group: 'file', label: 'Save', icon: Save },
  { id: 'save-as', group: 'file', label: 'Save as', icon: SaveAll },
  { id: 'reveal', group: 'file', label: 'Show in File Explorer', icon: FolderSearch },
  { id: 'choose-folder', group: 'folder', label: 'Choose project folder…', icon: FolderOpen },
  { id: 'show-folder', group: 'folder', label: 'Show project folder', icon: FolderOutput },
  { id: 'clear-folder', group: 'folder', label: 'Stop using project folder', icon: FolderX },
  { id: 'close', group: 'close', label: 'Close project', icon: X },
] as const;
type ProjectMenuAction = {
  id: string;
  group: string;
  label: string;
  icon: LucideIcon;
  destructive?: boolean;
  requiresDesktop?: boolean;
  hint?: string;
  run: () => void;
};
export default function ProjectNavigation({
  projects: fallbackProjects = emptyWorkspaceProjects,
  active = true,
  activeId,
  dock,
  onSelect,
  onNewSession,
  onAction,
  activeSessionId,
  onSelectSession,
  onSessionAction,
}: {
  projects?: readonly ProjectNavigationItem[];
  active?: boolean;
  activeId?: string;
  /** Host beside the rail for the pinned list. Only the editor has one. */
  dock?: HTMLElement | null;
  activeSessionId?: string;
  onSelectSession?: (projectId: string, sessionId: string) => void;
  onSessionAction?: (projectId: string, sessionId: string, action: SessionAction) => void;
  onSelect: (id: string, sessionId?: string) => void;
  onNewSession: (id: string) => void;
  onAction: (id: string, action: ProjectAction) => void;
}) {
  const projects = useWorkspaceProjects(fallbackProjects, active);
  const rail = useFolderMotion(active, activeId);
  const [menu, setMenu] = useState<{ id: string; sessionId?: string; x: number; y: number } | null>(
    null,
  );
  const popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const [namePopup, setNamePopup] = useState<DockNameTarget | null>(null);
  const pinned = useAgentSettings().settings.conversationListPinned === true;
  const room = useSyncExternalStore(subscribeRoom, hasRoom, () => false);
  const docked =
    active && dock && pinned && room
      ? projects.find((project) => project.id === activeId)
      : undefined;
  // The folder or open list under the pointer, and the rest that opens its list.
  const [hovered, setHovered] = useState<{ id: string; rest: number } | null>(null);
  // A list opened from the menu holds focus and ignores the pointer.
  const [list, setList] = useState<{ id: string; held: boolean } | null>(null);
  const listElement = useRef<HTMLDivElement>(null);
  const listProject =
    active && list && list.id !== docked?.id
      ? projects.find((project) => project.id === list.id)
      : undefined;
  const group = (id: string) =>
    rail.current?.querySelector(`[data-project-id="${CSS.escape(id)}"]`);
  const folderButton = (id: string) =>
    group(id)?.querySelector<HTMLElement>('.project-folder button');
  const railButton = (id: string, sessionId: string) =>
    group(id)?.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(sessionId)}"]`) ??
    folderButton(id);
  function closeList(restoreFocus = false) {
    setList(null);
    setHovered(null);
    setNamePopup(null);
    if (restoreFocus && list) folderButton(list.id)?.focus({ preventScroll: true });
  }
  function hover(id: string) {
    if (!active) return;
    // Moving straight from an open list, another folder answers as that list closes.
    const rest = list ? listGrace : listDelay;
    setHovered((current) => (current?.id === id ? current : { id, rest }));
  }
  const paused = !active || Boolean(menu || list?.held);
  const left = Boolean(list && hovered?.id !== list.id);
  useEffect(() => {
    if (paused || !hovered || hovered.id === docked?.id) return;
    const { id, rest } = hovered;
    const timer = setTimeout(() => {
      setNamePopup(null);
      setList((current) => (current?.id === id ? current : { id, held: false }));
    }, rest);
    return () => clearTimeout(timer);
  }, [paused, hovered, docked?.id]);
  useEffect(() => {
    if (paused || !left) return;
    const close = () => setList((current) => (current === list ? null : current));
    const timer = setTimeout(close, listGrace);
    return () => clearTimeout(timer);
  }, [paused, left, list]);
  useLayoutEffect(() => {
    // A detached rail, a closed project or the pinned list retires the popup.
    if (active && (!list || listProject)) return;
    setList(null);
    setHovered(null);
  }, [active, list, listProject]);
  useLayoutEffect(() => {
    const element = listElement.current;
    const bounds = listProject && folderButton(listProject.id)?.getBoundingClientRect();
    if (!element || !bounds) return;
    const titlebar = getComputedStyle(element).getPropertyValue('--desktop-titlebar-height');
    const minimum = (parseFloat(titlebar) || 0) + 8;
    const maximum = window.innerHeight - element.offsetHeight - 8;
    element.style.left = `${bounds.right + 10}px`;
    // Line up the project name with its folder.
    element.style.top = `${Math.max(minimum, Math.min(bounds.top - 9, maximum))}px`;
  });
  useLayoutEffect(() => {
    if (list?.held) enterList(listElement.current);
  }, [list]);
  useEffect(() => {
    if (!list || !listProject) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!listElement.current?.contains(target) && !popup.current?.contains(target)) closeList();
    };
    const escape = (event: KeyboardEvent) => {
      // The action menu and dialogs close first. The list closes before Escape reaches Stop.
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      if (popup.current || document.querySelector('dialog:modal')) return;
      event.preventDefault();
      event.stopPropagation();
      closeList(list.held);
    };
    const hide = () => closeList();
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, folderButton(list.id) ?? null)) hide();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [list, listProject]);
  function enterList(host?: HTMLElement | null) {
    host
      ?.querySelector<HTMLElement>('.conversation-row:not([tabindex="-1"])')
      ?.focus({ preventScroll: true });
  }
  function togglePin(keyboard: boolean) {
    flushSync(() => pinConversationList(!pinned));
    // Keep keyboard focus on the moved control, or return it to the folder.
    if (!keyboard || document.activeElement !== document.body || !activeId) return;
    (dock?.querySelector<HTMLElement>('.conversation-list-pin') ?? folderButton(activeId))?.focus({
      preventScroll: true,
    });
  }
  function showName(title: string, element: HTMLElement) {
    if (!active || menu) return;
    const bounds = element.getBoundingClientRect();
    setNamePopup({
      title,
      x: bounds.right + 10,
      y: Math.max(32, Math.min(window.innerHeight - 32, bounds.top + bounds.height / 2)),
    });
  }
  useEffect(() => {
    if (!namePopup) return;
    const hide = () => setNamePopup(null);
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', key);
    };
  }, [namePopup]);
  function dismiss(restoreFocus = false) {
    setMenu(null);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }
  function show(id: string, element: HTMLElement, x?: number, y?: number, sessionId?: string) {
    if (!active) return;
    setNamePopup(null);
    const button = element instanceof HTMLButtonElement ? element : element.querySelector('button');
    if (!button) return;
    const row = listElement.current?.contains(button);
    if (!row) closeList();
    anchor.current = button;
    // A list opened by the pointer never keeps focus. Return to the matching ring.
    trigger.current =
      row && sessionId && !list?.held ? (railButton(id, sessionId) ?? button) : button;
    const bounds = button.getBoundingClientRect();
    setMenu({ id, sessionId, x: x ?? bounds.right + 6, y: y ?? bounds.top });
  }
  const menuProject = projects.find((project) => project.id === menu?.id);
  const menuSession = menuProject?.sessions?.find((session) => session.id === menu?.sessionId);
  const menuActive = Boolean(active && menuProject && (!menu?.sessionId || menuSession));
  useLayoutEffect(() => {
    if (menu && !menuActive) setMenu(null);
  }, [menu, menuActive]);
  useLayoutEffect(() => {
    if (!menu || !menuActive || !popup.current) return;
    const bounds = popup.current.getBoundingClientRect();
    popup.current.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8))}px`;
    popup.current.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8))}px`;
    popup.current.querySelector('button')?.focus({ preventScroll: true });
  }, [menu, menuActive]);
  useEffect(() => {
    if (!menu || !menuActive) return;
    const outside = (event: PointerEvent) => {
      if (!popup.current?.contains(event.target as Node)) setMenu(null);
    };
    const hide = () => setMenu(null);
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, anchor.current)) hide();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [menu, menuActive]);
  if (!projects.length) return null;
  const menuActions: ProjectMenuAction[] = [];
  if (menu && menuProject && menuActive) {
    if (menuSession && onSessionAction) {
      const actions = [
        { id: 'rename', group: 'organize', label: 'Rename', icon: Pencil },
        {
          id: menuSession.pinned ? 'unpin' : 'pin',
          group: 'organize',
          label: menuSession.pinned ? 'Unpin' : 'Pin',
          icon: menuSession.pinned ? PinOff : Pin,
        },
        { id: 'archive', group: 'lifecycle', label: 'Archive', icon: Archive },
        { id: 'delete', group: 'lifecycle', label: 'Delete conversation', icon: Trash2 },
      ] as const;
      menuActions.push(
        ...actions.map((action) => ({
          ...action,
          destructive: action.id === 'delete',
          run: () => {
            // The dialog covers the list and later returns focus to the rail.
            if (action.id === 'rename') closeList(list?.held);
            onSessionAction(menu.id, menuSession.id, action.id);
          },
        })),
      );
    } else {
      const actions = [
        { id: 'new-session', group: 'conversation', label: 'New session', icon: MessageSquarePlus },
        {
          id: 'show-conversations',
          group: 'conversation',
          label: 'Show conversations',
          icon: MessagesSquare,
        },
        {
          id: menuProject.pinned ? 'unpin' : 'pin',
          group: 'organize',
          label: menuProject.pinned ? 'Unpin' : 'Pin',
          icon: menuProject.pinned ? PinOff : Pin,
        },
        ...projectFileActions.filter(
          ({ id }) =>
            (id !== 'show-folder' && id !== 'clear-folder') || menuProject.folder === 'chosen',
        ),
      ] as const;
      menuActions.push(
        ...actions.map((action) => ({
          ...action,
          destructive: action.id === 'close',
          requiresDesktop: action.id === 'reveal' || action.id === 'choose-folder',
          hint:
            action.id === 'choose-folder' && !menuProject.folder
              ? 'Save this project first.'
              : undefined,
          run: () => {
            if (!active || !projects.some((project) => project.id === menu.id)) return;
            if (action.id === 'new-session') onNewSession(menu.id);
            else if (action.id === 'show-conversations') {
              if (docked?.id === menu.id) enterList(dock);
              else setList({ id: menu.id, held: true });
            } else onAction(menu.id, action.id);
          },
        })),
      );
      if (!menuSession && onSessionAction)
        for (const session of menuProject.sessions ?? []) {
          if (!session.archived) continue;
          menuActions.push({
            id: session.id,
            group: 'archived',
            label: `Restore ${session.title}`,
            icon: ArchiveRestore,
            run: () => onSessionAction(menu.id, session.id, 'restore'),
          });
        }
    }
  }
  const selectSession = onSelectSession ?? onSelect;
  const listProps = (project: ProjectNavigationItem) => ({
    project,
    currentId: project.id === activeId ? activeSessionId : undefined,
    menuId: menu?.id === project.id ? menu.sessionId : undefined,
    pinned,
    onPin: togglePin,
    onMenu: (sessionId: string, row: HTMLElement, x?: number, y?: number) => {
      if (onSessionAction) show(project.id, row, x, y, sessionId);
    },
  });
  return (
    <>
      <div ref={rail} className="project-navigation" role="group" aria-label="Open projects">
        {projects
          .toSorted((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
          .map((project, index) => (
            <span
              key={project.id}
              className="project-session-group"
              data-active={project.id === activeId || undefined}
              data-pinned={project.pinned}
              data-list-open={project === listProject || undefined}
              data-project-id={project.id}
              data-agent-private={project.id !== activeId || undefined}
              onContextMenu={(event) => {
                event.preventDefault();
                show(
                  project.id,
                  event.currentTarget,
                  event.clientX || undefined,
                  event.clientY || undefined,
                );
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) {
                  event.preventDefault();
                  return;
                }
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault();
                  event.stopPropagation();
                  show(project.id, event.currentTarget);
                }
              }}
            >
              <span
                className="project-folder"
                data-pinned={project.pinned}
                onPointerEnter={(event) => showName(project.title, event.currentTarget)}
                // Movement starts the wait, so a folder that arrives under a
                // resting pointer after a click never opens its list.
                onPointerMove={(event) => {
                  if (!event.buttons) hover(project.id);
                }}
                onPointerDown={() => setHovered(null)}
                onPointerLeave={(event) => {
                  setHovered(null);
                  if (!event.currentTarget.contains(document.activeElement)) setNamePopup(null);
                }}
                onFocus={(event) => showName(project.title, event.currentTarget)}
                onBlur={() => setNamePopup(null)}
              >
                <NavigationButton
                  compact
                  nativeTitle={false}
                  icon={Folder}
                  label={project.title}
                  active={project.id === activeId}
                  unsaved={project.unsaved}
                  accessibleLabel={`${project.title}, Project ${index + 1}${project.pinned ? ', Pinned project' : ''}${project.unsaved ? ', Unsaved changes' : ''}`}
                  onClick={() => {
                    if (active)
                      onSelect(
                        project.id,
                        project.sessions?.findLast((session) => !session.archived)?.id,
                      );
                  }}
                  hasMenu
                  menuOpen={menu?.id === project.id}
                />
              </span>
              {project.sessions && onSelectSession && (
                <div
                  className="project-session-list"
                  role="group"
                  aria-label={project.title + ' conversations'}
                >
                  {visibleSessions(project).map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      className="project-session"
                      data-session-id={session.id}
                      data-pinned={session.pinned}
                      aria-label={session.title}
                      aria-description={session.pinned ? 'Pinned conversation.' : undefined}
                      aria-haspopup="menu"
                      aria-expanded={menu?.sessionId === session.id}
                      onPointerEnter={(event) => showName(session.title, event.currentTarget)}
                      onPointerLeave={(event) => {
                        if (!event.currentTarget.contains(document.activeElement))
                          setNamePopup(null);
                      }}
                      onFocus={(event) => showName(session.title, event.currentTarget)}
                      onBlur={() => setNamePopup(null)}
                      aria-current={
                        project.id === activeId && session.id === activeSessionId
                          ? 'true'
                          : undefined
                      }
                      onClick={() => {
                        if (active) onSelectSession?.(project.id, session.id);
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        show(
                          project.id,
                          event.currentTarget,
                          event.clientX || undefined,
                          event.clientY || undefined,
                          session.id,
                        );
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) {
                          event.preventDefault();
                          return;
                        }
                        if (
                          event.key === 'ContextMenu' ||
                          (event.shiftKey && event.key === 'F10')
                        ) {
                          event.preventDefault();
                          event.stopPropagation();
                          show(project.id, event.currentTarget, undefined, undefined, session.id);
                        }
                      }}
                    >
                      <span className="project-session-dot" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </span>
          ))}
      </div>
      <DockNamePopup target={namePopup} enabled={active && !menu && !listProject} />
      {listProject &&
        createPortal(
          <ConversationList
            {...listProps(listProject)}
            ref={listElement}
            role="dialog"
            className="conversation-popup"
            onPointerEnter={() => hover(listProject.id)}
            onPointerLeave={() => setHovered(null)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key !== 'Tab') return;
              event.preventDefault();
              closeList(true);
            }}
            onSelect={(sessionId, keyboard) => {
              closeList();
              if (keyboard) railButton(listProject.id, sessionId)?.focus({ preventScroll: true });
              selectSession(listProject.id, sessionId);
            }}
            onNewSession={(keyboard) => {
              closeList(keyboard);
              onNewSession(listProject.id);
            }}
          />,
          document.body,
        )}
      {docked &&
        dock &&
        createPortal(
          <ConversationList
            {...listProps(docked)}
            role="region"
            className="conversation-column"
            onSelect={(sessionId) => selectSession(docked.id, sessionId)}
            onNewSession={() => onNewSession(docked.id)}
          />,
          dock,
        )}
      {menu &&
        menuActive &&
        createPortal(
          <div
            ref={popup}
            role="menu"
            aria-label={menuSession ? 'Conversation actions' : 'Project file actions'}
            className="select-popup project-context-menu"
            style={{ left: menu.x, top: menu.y }}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || event.keyCode === 229) {
                event.preventDefault();
                return;
              }
              const buttons = Array.from(
                popup.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
              );
              const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? buttons.length - 1
                      : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
                        buttons.length;
                buttons[next]?.focus();
              } else if (event.key === 'Escape' || event.key === 'Tab') {
                event.preventDefault();
                dismiss(true);
              }
            }}
          >
            <ContextMenuGroups
              items={menuActions}
              renderItem={({ id, label, icon: Icon, destructive, requiresDesktop, hint, run }) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  className="select-option"
                  data-destructive={destructive || undefined}
                  disabled={requiresDesktop && (!window.openpe || Boolean(hint))}
                  aria-description={
                    requiresDesktop && !window.openpe ? 'Requires the desktop app.' : undefined
                  }
                  onClick={() => {
                    dismiss(true);
                    run();
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span title={label}>
                    {label}
                    {hint && window.openpe && <small>{hint}</small>}
                  </span>
                </button>
              )}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
