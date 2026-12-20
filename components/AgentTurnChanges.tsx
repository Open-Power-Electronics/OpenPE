'use client';

import { memo, useRef, useState } from 'react';
import { ChevronRight, Crosshair, ListChecks } from 'lucide-react';
import type { AgentDesignChange, ChangeTarget } from '@/lib/agent-design-change';

export type LocateChange = (
  target: ChangeTarget,
  sessionId: string,
  report: (text?: string) => void,
) => Promise<void>;

export default memo(function AgentTurnChanges({
  changes,
  active,
  sessionId,
  onLocate,
}: {
  changes: AgentDesignChange[];
  active: boolean;
  sessionId: string;
  onLocate: LocateChange;
}) {
  const [notice, setNotice] = useState<{ index: number; text: string }>();
  const request = useRef(0);
  // Later approvals append rows without folding a list the user is reading.
  const [initiallyOpen] = useState(changes.length <= 5);
  const [visited, setVisited] = useState(initiallyOpen);
  return (
    <details
      className="agent-turn-changes"
      open={initiallyOpen}
      onToggle={(event) => {
        if (event.currentTarget.open) setVisited(true);
      }}
    >
      <summary
        className="agent-disclosure-row"
        onClick={(event) => {
          if (!active) event.preventDefault();
          else if (!event.defaultPrevented) setVisited(true);
        }}
      >
        <ListChecks size={16} aria-hidden="true" />
        <span>
          {changes.length} {changes.length === 1 ? 'change' : 'changes'} applied this turn
        </span>
        <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
      </summary>
      {visited && (
        <ol>
          {changes.map(({ operation, label, target }, index) => (
            <li key={index}>
              <button
                type="button"
                aria-label={`Locate ${label}, ${operation}`}
                onClick={async (event) => {
                  if (!active || !event.currentTarget.getClientRects().length) return;
                  const attempt = ++request.current;
                  setNotice(undefined);
                  await onLocate(target, sessionId, (text) => {
                    if (request.current === attempt) setNotice(text ? { index, text } : undefined);
                  });
                }}
              >
                <span>{operation}</span>
                <strong>{label}</strong>
                <Crosshair size={14} aria-hidden="true" />
              </button>
              {notice?.index === index && <div role="status">Last attempt · {notice.text}</div>}
            </li>
          ))}
        </ol>
      )}
    </details>
  );
});
