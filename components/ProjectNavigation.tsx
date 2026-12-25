'use client';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  Pin,
  PinOff,
  Save,
  SaveAll,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { SessionAction } from '@/lib/chat-sessions';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import NavigationButton from './NavigationButton';
import DockNamePopup, { type DockNameTarget } from './DockNamePopup';
import ContextMenuGroups from './ContextMenuGroups';
import {
  emptyWorkspaceProjects,
  useWorkspaceProjects,
  WorkspacePresentationContext,
} from './WorkspacePresentation';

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
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [namePopup, setNamePopup] = useState<DockNameTarget | null>(null);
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
    trigger.current = button;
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
      if (scrollMovesAnchor(event, trigger.current)) hide();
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
          run: () => onSessionAction(menu.id, menuSession.id, action.id),
        })),
      );
    } else {
      const actions = [
        { id: 'new-session', group: 'conversation', label: 'New session', icon: MessageSquarePlus },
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
            else onAction(menu.id, action.id);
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
              data-project-id={project.id}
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
                onPointerLeave={(event) => {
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
                  {project.sessions
                    .filter((session) => !session.archived)
                    .toReversed()
                    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
                    .map((session) => (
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
      <DockNamePopup target={namePopup} enabled={active && !menu} />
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
