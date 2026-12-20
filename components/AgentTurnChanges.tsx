'use client';

import { useState } from 'react';
import { ChevronRight, Crosshair, ListChecks } from 'lucide-react';
import type { AgentDesignChange, ChangeTarget } from '@/lib/agent-design-change';

export default function AgentTurnChanges({
  changes,
  active,
  onLocate,
}: {
  changes: AgentDesignChange[];
  active: boolean;
  onLocate: (target: ChangeTarget) => Promise<string | undefined>;
}) {
  const [notice, setNotice] = useState<{ index: number; text: string }>();
  // Later approvals append rows without folding a list the user is reading.
  const [initiallyOpen] = useState(changes.length <= 5);
  return (
    <details className="agent-turn-changes" open={initiallyOpen}>
      <summary
        className="agent-disclosure-row"
        onClick={(event) => {
          if (!active) event.preventDefault();
        }}
      >
        <ListChecks size={16} aria-hidden="true" />
        <span>
          {changes.length} {changes.length === 1 ? 'change' : 'changes'} applied this turn
        </span>
        <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
      </summary>
      <ol>
        {changes.map(({ operation, label, target }, index) => (
          <li key={index}>
            <button
              type="button"
              aria-label={`Locate ${label}, ${operation}`}
              onClick={async (event) => {
                if (!active || !event.currentTarget.getClientRects().length) return;
                const text = await onLocate(target);
                setNotice(text ? { index, text } : undefined);
              }}
            >
              <span>{operation}</span>
              <strong>{label}</strong>
              <Crosshair size={14} aria-hidden="true" />
            </button>
            {notice?.index === index && <div role="status">{notice.text}</div>}
          </li>
        ))}
      </ol>
    </details>
  );
}
