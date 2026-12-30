import { useEffect, useLayoutEffect, useRef, type HTMLAttributes, type Ref } from 'react';
import { Folder, FolderOpen, MessageSquarePlus, Pin } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';
import type { ProjectNavigationItem } from '../project/ProjectNavigation';

/** Rail rings and list rows share this order: pinned first, then newest. */
export function visibleSessions({ sessions = [] }: ProjectNavigationItem) {
  return sessions
    .filter((session) => !session.archived)
    .toReversed()
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
}

/** One project's conversations by name, as a popup or as the pinned column. */
export default function ConversationList({
  project,
  currentId,
  menuId,
  pinned,
  onPin,
  onSelect,
  onNewSession,
  onMenu,
  className,
  onKeyDown,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> & {
  ref?: Ref<HTMLDivElement>;
  project: ProjectNavigationItem;
  /** The open conversation, when this is the open project. */
  currentId?: string;
  menuId?: string;
  pinned: boolean;
  onPin: (keyboard: boolean) => void;
  onSelect: (sessionId: string, keyboard: boolean) => void;
  onNewSession?: () => void;
  onMenu: (sessionId: string, row: HTMLElement, x?: number, y?: number) => void;
}) {
  const sessions = visibleSessions(project);
  // One Tab stop enters the rows. Arrow keys reach the rest.
  const entry = sessions.find(({ id }) => id === currentId) ?? sessions[0];
  const rows = useRef<HTMLDivElement>(null);
  const focused = useRef(-1);
  const buttons = () =>
    Array.from(rows.current?.parentElement?.querySelectorAll<HTMLElement>('button') ?? []);
  function reveal() {
    const row = rows.current?.querySelector('[aria-current]');
    if (row) row.scrollIntoView({ block: 'nearest' });
    else rows.current?.scrollTo(0, 0);
  }
  useLayoutEffect(reveal, [project.id, currentId]);
  // Switching projects attaches the editor after its layout effects.
  useEffect(reveal, [project.id, currentId]);
  useLayoutEffect(() => {
    // Archiving or deleting the focused row leaves focus on its neighbour.
    if (focused.current < 0 || document.activeElement !== document.body) return;
    buttons()[Math.min(focused.current, buttons().length - 1)]?.focus({ preventScroll: true });
  });
  const pinLabel = pinned ? 'Unpin list' : 'Pin list';
  const Icon = currentId ? FolderOpen : Folder;
  return (
    <div
      {...props}
      className={`conversation-list ${className}`}
      aria-label={project.title + ' conversations'}
      data-agent-private
      onContextMenu={(event) => event.preventDefault()}
      onFocus={(event) => {
        focused.current = buttons().indexOf(event.target);
      }}
      onBlur={() => {
        focused.current = -1;
      }}
      onKeyDown={(event) => {
        // Every control here is a button that already stops composing keys.
        const items = buttons();
        const target = event.target as HTMLElement;
        const index = items.indexOf(target);
        const next = {
          ArrowDown: index + 1,
          ArrowUp: index - 1,
          Home: 0,
          End: items.length - 1,
        }[event.key];
        if (next !== undefined) {
          event.preventDefault();
          event.stopPropagation();
          items.at(next % items.length)?.focus();
        } else if (
          target.dataset.conversationId &&
          (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
        ) {
          event.preventDefault();
          event.stopPropagation();
          onMenu(target.dataset.conversationId, target);
        } else onKeyDown?.(event);
      }}
    >
      <div className="conversation-list-header">
        <Icon size={16} aria-hidden="true" />
        <h2 title={project.title}>{project.title}</h2>
        <button
          type="button"
          className="icon-button conversation-list-pin"
          data-pinned={pinned || undefined}
          aria-label={pinLabel}
          title={pinLabel}
          // Pinning rearranges the window without interrupting a draft.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => onPin(event.detail === 0)}
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
        >
          <Pin size={15} aria-hidden="true" />
        </button>
      </div>
      <div ref={rows} className="conversation-list-rows">
        {sessions.map((session) => (
          <button
            key={session.id}
            type="button"
            className="conversation-row"
            data-conversation-id={session.id}
            data-pinned={session.pinned}
            tabIndex={session === entry ? 0 : -1}
            aria-current={session.id === currentId ? 'true' : undefined}
            aria-description={session.pinned ? 'Pinned conversation.' : undefined}
            aria-haspopup="menu"
            aria-expanded={menuId === session.id}
            onClick={(event) => onSelect(session.id, event.detail === 0)}
            onContextMenu={(event) => {
              event.stopPropagation();
              event.preventDefault();
              onMenu(
                session.id,
                event.currentTarget,
                event.clientX || undefined,
                event.clientY || undefined,
              );
            }}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            <span className="conversation-row-mark" aria-hidden="true">
              <span className="project-session-dot" />
            </span>
            <span className="conversation-row-name" title={session.title}>
              {session.title}
            </span>
          </button>
        ))}
      </div>
      {onNewSession && (
        <>
          <hr />
          <button
            type="button"
            className="conversation-row conversation-list-new"
            onClick={onNewSession}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            <MessageSquarePlus size={16} aria-hidden="true" />
            <span className="conversation-row-name">New session</span>
          </button>
        </>
      )}
    </div>
  );
}
