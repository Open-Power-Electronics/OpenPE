'use client';
import { Children, isValidElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, CircleCheck, Layers3, TriangleAlert } from 'lucide-react';
import type { ToolIssues } from './AgentToolIssues';
import AgentToolStatusIcon from './AgentToolStatusIcon';

export default function AgentToolList({
  children,
  latestCallId,
  live = false,
  pending = false,
  animateEntry = false,
  issues,
  succeeded,
}: {
  children: ReactNode;
  latestCallId?: string;
  live?: boolean;
  pending?: boolean;
  animateEntry?: boolean;
  issues?: ToolIssues;
  succeeded?: boolean;
}) {
  const items = Children.toArray(children);
  const last = items.at(-1);
  const batchKey = `${isValidElement(last) ? last.key : ''}:${items.length}`;
  const [visited, setVisited] = useState(false);
  const history = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    const element = history.current;
    if (!element || live) return;
    if (element.contains(document.activeElement)) {
      element.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true });
    }
    element.open = false;
  }, [live, batchKey, latestCallId]);
  if (!items.length) return null;
  const status = pending ? 'Running…' : (issues?.label ?? (succeeded ? 'Completed' : undefined));
  return (
    <div
      className="agent-tool-list"
      aria-label="OpenPE tool activity"
      data-tool-count={items.length}
      data-live={live || undefined}
    >
      <details
        ref={history}
        className="agent-tool-history"
        onToggle={(event) => {
          if (event.target === event.currentTarget && event.currentTarget.open) setVisited(true);
        }}
      >
        <summary
          className="agent-disclosure-row"
          onClick={(event) => {
            if (!event.defaultPrevented) setVisited(true);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        >
          <Layers3 size={15} aria-hidden="true" />
          <span className="tool-identity">
            {items.length} {items.length === 1 ? 'tool call' : 'tool calls'}
          </span>
          <span
            className="tool-state"
            role={status ? (issues && !pending ? 'img' : 'status') : undefined}
            aria-label={status}
            title={status}
            data-success={(succeeded && !issues) || undefined}
          >
            <AgentToolStatusIcon key={batchKey} pending={pending} animateEntry={animateEntry}>
              {issues ? <TriangleAlert size={13} /> : succeeded ? <CircleCheck size={13} /> : null}
            </AgentToolStatusIcon>
          </span>
          <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
        </summary>
        {visited && (
          <div className="agent-tool-history-body" role="region" aria-label="Tool call history">
            {items}
          </div>
        )}
      </details>
    </div>
  );
}
